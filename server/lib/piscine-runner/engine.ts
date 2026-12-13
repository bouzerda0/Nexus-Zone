import {
  buildSecurityProfile,
  getSupportedLanguageList,
  resolveExerciseTarget,
} from "./runtime-registry.js";
import {
  prepareIsolatedWorkspace,
  validateExerciseSlug,
  validateOptionalMainCode,
  validateRunArgs,
  validateSourceCode,
} from "./workspace.js";
import {
  buildDockerRunInvocation,
  isDockerImageCachedLocally,
  probeDockerEngine,
  runDockerInvocation,
  runInWarmDockerContainer,
} from "./docker-executor.js";
import { detectJavaMainClassInDir } from "./java-runner-utils.js";
import {
  JDK_MISSING_NOTICE,
  probeLocalJava,
  runLocalJava,
} from "./local-executor.js";
import {
  isUnshareFailureMessage,
  probeOciSandbox,
  runInOciSandbox,
} from "./oci-sandbox.js";
import {
  isRemoteWorkerConfigured,
  probeRemoteWorker,
  runViaRemoteWorker,
} from "./remote-worker.js";
import { parseExecutionOutput, sanitizeRunnerStderr } from "./result-parser.js";
import { ExecutionQueue, globalExecutionQueue } from "./queue.js";
import type {
  ExecutionMode,
  ExerciseExecutionResult,
  ExerciseRunnerDescriptor,
  RawProcessResult,
  ResolvedExerciseTarget,
  RunExecutionInput,
  RunnerLanguage,
  RunnerRuntimeMode,
} from "./types.js";

export type SandboxMode = "auto" | "unshare" | "direct";

export interface EngineDependencies {
  queue?: ExecutionQueue;
  probeDocker?: typeof probeDockerEngine;
  runDocker?: typeof runDockerInvocation;
  probeOci?: typeof probeOciSandbox;
  runOci?: typeof runInOciSandbox;
  probeLocal?: typeof probeLocalJava;
  runLocal?: typeof runLocalJava;
  probeRemote?: typeof probeRemoteWorker;
  runRemote?: typeof runViaRemoteWorker;
  isRemoteConfigured?: typeof isRemoteWorkerConfigured;
  runnerModeOverride?: string;
  sandboxModeOverride?: string;
}

export interface HostRunnerCapabilities {
  sandboxMode: SandboxMode;
  runnerMode: string;
  docker: Awaited<ReturnType<typeof probeDockerEngine>>;
  unshare: Awaited<ReturnType<typeof probeOciSandbox>>;
  jdk: Awaited<ReturnType<typeof probeLocalJava>>;
  remoteJava: Awaited<ReturnType<typeof probeRemoteWorker>> | null;
}

interface ResolvedRuntimeInfo {
  runtimeMode: RunnerRuntimeMode;
  statusMessage: string | null;
  dockerIsRootless?: boolean;
  dockerSelinuxEnforcing?: boolean;
}

const RUNTIME_PROBE_CACHE_TTL_MS = 20_000;
const runtimeProbeCache = new Map<
  string,
  { value: ResolvedRuntimeInfo; expiresAt: number }
>();
const pendingRuntimeProbes = new Map<string, Promise<ResolvedRuntimeInfo>>();

export function normalizeSandboxMode(raw?: string | null): SandboxMode {
  const normalized = (raw ?? "auto").trim().toLowerCase();
  if (normalized === "unshare" || normalized === "direct") {
    return normalized;
  }
  return "auto";
}

export async function detectHostCapabilities(
  deps: EngineDependencies = {}
): Promise<HostRunnerCapabilities> {
  const probeDocker = deps.probeDocker ?? probeDockerEngine;
  const probeOci = deps.probeOci ?? probeOciSandbox;
  const probeLocal = deps.probeLocal ?? probeLocalJava;
  const probeRemote = deps.probeRemote ?? probeRemoteWorker;
  const checkRemoteConfigured = deps.isRemoteConfigured ?? isRemoteWorkerConfigured;

  const sandboxMode = normalizeSandboxMode(
    deps.sandboxModeOverride ?? process.env.SANDBOX_MODE
  );
  const runnerMode = (
    deps.runnerModeOverride ??
    process.env.RUNNER_MODE ??
    "auto"
  )
    .trim()
    .toLowerCase();

  const [docker, unshare, jdk, remoteJava] = await Promise.all([
    probeDocker(),
    probeOci(),
    probeLocal(),
    checkRemoteConfigured("java") ? probeRemote("java") : Promise.resolve(null),
  ]);

  return {
    sandboxMode,
    runnerMode,
    docker,
    unshare,
    jdk,
    remoteJava,
  };
}

function hasCustomProbeDeps(deps: EngineDependencies): boolean {
  return Boolean(
    deps.probeDocker ||
      deps.probeOci ||
      deps.probeLocal ||
      deps.probeRemote ||
      deps.isRemoteConfigured ||
      deps.runnerModeOverride ||
      deps.sandboxModeOverride
  );
}

async function resolveAvailableRuntimeUncached(
  deps: EngineDependencies = {},
  language?: RunnerLanguage | null
): Promise<ResolvedRuntimeInfo> {
  const probeDocker = deps.probeDocker ?? probeDockerEngine;
  const probeOci = deps.probeOci ?? probeOciSandbox;
  const probeLocal = deps.probeLocal ?? probeLocalJava;
  const probeRemote = deps.probeRemote ?? probeRemoteWorker;
  const checkRemoteConfigured = deps.isRemoteConfigured ?? isRemoteWorkerConfigured;

  const configuredMode = (
    deps.runnerModeOverride ??
    process.env.RUNNER_MODE ??
    "auto"
  )
    .trim()
    .toLowerCase();
  const sandboxMode = normalizeSandboxMode(
    deps.sandboxModeOverride ?? process.env.SANDBOX_MODE
  );

  if (configuredMode === "local") {
    if (!language || language === "java") {
      const local = await probeLocal();
      if (local.available) {
        return { runtimeMode: "local", statusMessage: null };
      }
      return {
        runtimeMode: "unavailable",
        statusMessage: local.reason || JDK_MISSING_NOTICE,
      };
    }
    return {
      runtimeMode: "unavailable",
      statusMessage: `RUNNER_MODE=local currently supports Java; ${language} requires Docker or OCI sandbox.`,
    };
  }

  if (configuredMode === "remote") {
    const remote = await probeRemote(language);
    if (remote.available) {
      return { runtimeMode: "remote-worker", statusMessage: null };
    }
    return {
      runtimeMode: "unavailable",
      statusMessage: remote.reason || "Remote runner worker unavailable.",
    };
  }

  if (configuredMode === "oci") {
    const oci = await probeOci();
    if (oci.available) {
      return { runtimeMode: "oci-sandbox", statusMessage: null };
    }
    return {
      runtimeMode: "unavailable",
      statusMessage: oci.reason || "OCI sandbox unavailable.",
    };
  }

  if (configuredMode === "docker") {
    const docker = await probeDocker();
    if (docker.available) {
      return {
        runtimeMode: "docker",
        statusMessage: null,
        dockerIsRootless: docker.isRootless,
        dockerSelinuxEnforcing: docker.selinuxEnforcing,
      };
    }
    return {
      runtimeMode: "unavailable",
      statusMessage: docker.reason || "Docker daemon is unavailable.",
    };
  }

  const remoteEnabled = checkRemoteConfigured(language);
  const canTryLocal = !language || language === "java";

  if (sandboxMode === "direct") {
    const [remote, local] = await Promise.all([
      remoteEnabled ? probeRemote(language) : Promise.resolve(null),
      canTryLocal ? probeLocal() : Promise.resolve(null),
    ]);

    if (local?.available) {
      return { runtimeMode: "direct", statusMessage: null };
    }
    if (remote?.available) {
      return { runtimeMode: "remote-worker", statusMessage: null };
    }
    if (!canTryLocal) {
      return {
        runtimeMode: "unavailable",
        statusMessage:
          remote?.reason ||
          `SANDBOX_MODE=direct only supports Java; ${language} requires Docker or OCI sandbox.`,
      };
    }
    return {
      runtimeMode: "unavailable",
      statusMessage: remote?.reason || local?.reason || JDK_MISSING_NOTICE,
    };
  }

  if (sandboxMode === "unshare") {
    const oci = await probeOci();
    if (oci.available) {
      return { runtimeMode: "oci-sandbox", statusMessage: null };
    }
    return {
      runtimeMode: "unavailable",
      statusMessage: oci.reason || "OCI sandbox unavailable.",
    };
  }

  const [docker, remote, oci, local] = await Promise.all([
    probeDocker(),
    remoteEnabled ? probeRemote(language) : Promise.resolve(null),
    probeOci(),
    canTryLocal ? probeLocal() : Promise.resolve(null),
  ]);

  if (docker.available) {
    return {
      runtimeMode: "docker",
      statusMessage: null,
      dockerIsRootless: docker.isRootless,
      dockerSelinuxEnforcing: docker.selinuxEnforcing,
    };
  }

  if (remote?.available) {
    return { runtimeMode: "remote-worker", statusMessage: null };
  }

  if (oci.available) {
    return { runtimeMode: "oci-sandbox", statusMessage: null };
  }

  if (local?.available) {
    return { runtimeMode: "direct", statusMessage: null };
  }

  return {
    runtimeMode: "unavailable",
    statusMessage: canTryLocal
      ? remote?.reason || local?.reason || oci.reason || docker.reason
      : remote?.reason || oci.reason || docker.reason,
  };
}

async function resolveAvailableRuntime(
  deps: EngineDependencies = {},
  language?: RunnerLanguage | null
): Promise<ResolvedRuntimeInfo> {
  if (hasCustomProbeDeps(deps)) {
    return resolveAvailableRuntimeUncached(deps, language);
  }

  const configuredMode = (process.env.RUNNER_MODE ?? "auto").trim().toLowerCase();
  const sandboxMode = normalizeSandboxMode(process.env.SANDBOX_MODE);
  const cacheKey = `${configuredMode}::${sandboxMode}::${language === "java" ? "java" : "other"}::${process.env.JAVA_HOME || ""}::${process.env.DOCKER_HOST || ""}::${process.env.JAVA_RUNNER_URL || ""}::${process.env.REMOTE_RUNNER_URL || ""}`;
  const now = Date.now();
  const cached = runtimeProbeCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const pending = pendingRuntimeProbes.get(cacheKey);
  if (pending) return pending;

  const task = resolveAvailableRuntimeUncached(deps, language)
    .then((res) => {
      runtimeProbeCache.set(cacheKey, {
        value: res,
        expiresAt: Date.now() + RUNTIME_PROBE_CACHE_TTL_MS,
      });
      return res;
    })
    .finally(() => {
      pendingRuntimeProbes.delete(cacheKey);
    });

  pendingRuntimeProbes.set(cacheKey, task);
  return task;
}

export async function getExerciseRunnerDescriptor(params: {
  exerciseName: string;
  exerciseSlug?: string;
  trackKey?: string | null;
  expectedFiles?: string[];
  languageOverride?: RunnerLanguage | null;
}): Promise<ExerciseRunnerDescriptor> {
  const target = resolveExerciseTarget(params);
  const { runtimeMode, statusMessage } = await resolveAvailableRuntime(
    {},
    target.language
  );

  return {
    supported: target.supported,
    runtimeMode,
    language: target.language,
    exerciseSlug: target.exerciseSlug,
    targetFile: target.targetFile,
    starterCode: target.starterCode,
    starterFiles: target.starterFiles,
    mainFile: target.mainFile,
    mainStarterCode: target.mainStarterCode,
    supportsMultiFile: target.supportsMultiFile ?? false,
    dockerImage: target.runtime?.dockerImage ?? null,
    timeoutMs: target.runtime?.timeoutMs ?? null,
    dockerAvailable: runtimeMode !== "unavailable",
    dockerStatusMessage: statusMessage,
    supportedLanguages: getSupportedLanguageList(),
  };
}

function buildInitialResultTemplate(
  target: ResolvedExerciseTarget,
  mode: ExecutionMode
): Omit<ExerciseExecutionResult, "jobId" | "status" | "queuePosition" | "createdAt"> {
  if (!target.runtime || !target.language) {
    throw new Error("Unsupported exercise target runtime.");
  }

  return {
    mode,
    language: target.language,
    exerciseSlug: target.exerciseSlug,
    targetFile: target.targetFile,
    dockerImage: target.runtime.dockerImage,
    durationMs: null,
    summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
    tests: [],
    compilationError: null,
    runtimeError: null,
    stdout: "",
    stderr: "",
    internalMessage: null,
    startedAt: null,
    finishedAt: null,
    securityProfile: buildSecurityProfile(target.runtime),
  };
}

export async function executeExerciseSubmission(
  input: RunExecutionInput,
  deps: EngineDependencies = {}
): Promise<ExerciseExecutionResult> {
  const mode: ExecutionMode = input.mode ?? "submit";
  const target = resolveExerciseTarget({
    exerciseName: input.exerciseName,
    exerciseSlug: input.exerciseSlug,
    trackKey: input.trackKey,
    expectedFiles: input.expectedFiles,
    languageOverride: input.language,
  });

  if (!target.supported || !target.runtime || !target.language) {
    throw new Error("This exercise does not match a supported test runtime.");
  }

  validateExerciseSlug(target.exerciseSlug);
  const hasMultiFiles =
    target.language === "java" &&
    input.files &&
    Object.keys(input.files).length > 0;
  if (!hasMultiFiles) {
    validateSourceCode(input.sourceCode);
  }
  validateOptionalMainCode(input.mainCode);
  const safeRunArgs = validateRunArgs(input.runArgs);

  const runDocker = deps.runDocker ?? runDockerInvocation;
  const runOci = deps.runOci ?? runInOciSandbox;
  const runLocal = deps.runLocal ?? runLocalJava;
  const runRemote = deps.runRemote ?? runViaRemoteWorker;

  const {
    runtimeMode,
    statusMessage: unavailableReason,
    dockerIsRootless,
    dockerSelinuxEnforcing,
  } = await resolveAvailableRuntime(deps, target.language);

  if (runtimeMode === "unavailable") {
    return {
      jobId: "unavailable",
      status: "Internal Error",
      mode,
      runtimeMode: "unavailable",
      language: target.language,
      exerciseSlug: target.exerciseSlug,
      targetFile: target.targetFile,
      dockerImage: target.runtime.dockerImage,
      durationMs: 0,
      queuePosition: null,
      summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
      tests: [],
      compilationError: null,
      runtimeError: null,
      stdout: "",
      stderr: "",
      internalMessage:
        unavailableReason ||
        "Container execution engine is not available on this server.",
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      securityProfile: buildSecurityProfile(target.runtime),
    };
  }

  if (runtimeMode === "remote-worker") {
    return runRemote({
      language: target.language,
      exerciseSlug: target.exerciseSlug,
      targetFile: target.targetFile,
      mode,
      sourceCode: input.sourceCode,
      files: input.files,
      mainCode: input.mainCode,
      runArgs: safeRunArgs,
      allowedFunctions: input.allowedFunctions,
    });
  }

  let workspace: Awaited<ReturnType<typeof prepareIsolatedWorkspace>> | null = null;
  const startedAt = new Date().toISOString();
  const hasMainFile = Boolean(
    mode === "run" && target.mainFile && input.mainCode && input.mainCode.trim().length > 0
  );

  try {
    workspace = await prepareIsolatedWorkspace({
      target,
      sourceCode: input.sourceCode,
      files: input.files,
      mode,
      mainCode: input.mainCode,
    });

    const javaMainClass =
      target.language === "java" && mode === "run"
        ? await detectJavaMainClassInDir(workspace.workspaceDir)
        : null;

    let effectiveRuntimeMode: RunnerRuntimeMode = runtimeMode;
    let jobId: string;
    let raw: RawProcessResult;

    if (runtimeMode === "docker") {
      const warmRes = !deps.runDocker
        ? await runInWarmDockerContainer({
            runtime: target.runtime,
            workspaceDir: workspace.workspaceDir,
            exerciseSlug: target.exerciseSlug,
            targetFile: target.targetFile,
            mode,
            hasMainFile,
            runArgs: safeRunArgs,
            allowedFunctions: input.allowedFunctions,
            isRootless: dockerIsRootless,
            javaMainClass,
          })
        : null;

      if (warmRes) {
        jobId = `nexus-warm-${target.language}-${Date.now().toString(36)}`;
        raw = warmRes;
      } else {
        const pullNever = !deps.runDocker
          ? await isDockerImageCachedLocally(target.runtime.dockerImage)
          : false;
        const invocation = buildDockerRunInvocation({
          runtime: target.runtime,
          workspaceDir: workspace.workspaceDir,
          exerciseSlug: target.exerciseSlug,
          targetFile: target.targetFile,
          mode,
          hasMainFile,
          runArgs: safeRunArgs,
          allowedFunctions: input.allowedFunctions,
          isRootless: dockerIsRootless,
          selinuxEnforcing: dockerSelinuxEnforcing,
          javaMainClass,
          pullNever,
        });
        jobId = invocation.containerName;
        raw = await runDocker(invocation);
      }
    } else if (runtimeMode === "local" || runtimeMode === "direct") {
      jobId = `nexus-${runtimeMode}-${target.language}-${Date.now().toString(36)}`;
      raw = await runLocal({
        runtime: target.runtime,
        workspaceDir: workspace.workspaceDir,
        exerciseSlug: target.exerciseSlug,
        mode,
        runArgs: safeRunArgs,
        mainClass: javaMainClass,
      });
    } else {
      jobId = `nexus-oci-${target.language}-${Date.now().toString(36)}`;
      raw = await runOci({
        runtime: target.runtime,
        workspaceDir: workspace.workspaceDir,
        exerciseSlug: target.exerciseSlug,
        targetFile: target.targetFile,
        mode,
        hasMainFile,
        runArgs: safeRunArgs,
        allowedFunctions: input.allowedFunctions,
        javaMainClass,
      });

      const sandboxMode = normalizeSandboxMode(
        deps.sandboxModeOverride ?? process.env.SANDBOX_MODE
      );
      const unshareFailed =
        Boolean(raw.spawnError && isUnshareFailureMessage(raw.spawnError)) ||
        (raw.exitCode !== 0 && isUnshareFailureMessage(raw.stderr));

      if (
        unshareFailed &&
        sandboxMode === "auto" &&
        target.language === "java" &&
        (deps.runnerModeOverride ?? process.env.RUNNER_MODE ?? "auto")
          .trim()
          .toLowerCase() === "auto"
      ) {
        const probeLocal = deps.probeLocal ?? probeLocalJava;
        const localAvail = await probeLocal();
        if (localAvail.available) {
          runtimeProbeCache.clear();
          effectiveRuntimeMode = "direct";
          jobId = `nexus-direct-${target.language}-${Date.now().toString(36)}`;
          raw = await runLocal({
            runtime: target.runtime,
            workspaceDir: workspace.workspaceDir,
            exerciseSlug: target.exerciseSlug,
            mode,
            runArgs: safeRunArgs,
            mainClass: javaMainClass,
          });
        }
      }
    }

    const cleanStderr = sanitizeRunnerStderr(raw.stderr);
    const parsed = parseExecutionOutput(
      target.language,
      { ...raw, stderr: cleanStderr },
      mode
    );

    return {
      jobId,
      status: parsed.status,
      mode,
      runtimeMode: effectiveRuntimeMode,
      language: target.language,
      exerciseSlug: target.exerciseSlug,
      targetFile: target.targetFile,
      dockerImage: target.runtime.dockerImage,
      durationMs: raw.durationMs,
      queuePosition: null,
      summary: parsed.summary,
      tests: parsed.tests,
      compilationError: parsed.compilationError,
      runtimeError: parsed.runtimeError,
      stdout: raw.stdout,
      stderr: cleanStderr,
      internalMessage: parsed.internalMessage,
      createdAt: startedAt,
      startedAt,
      finishedAt: new Date().toISOString(),
      securityProfile: buildSecurityProfile(target.runtime),
    };
  } finally {
    if (workspace) {
      await workspace.cleanup().catch(() => {});
    }
  }
}

export function enqueueExerciseSubmission(
  input: RunExecutionInput,
  deps: EngineDependencies = {},
  onCompleted?: (result: ExerciseExecutionResult) => Promise<void> | void
): ExerciseExecutionResult {
  const queue = deps.queue ?? globalExecutionQueue;
  const mode: ExecutionMode = input.mode ?? "submit";
  const target = resolveExerciseTarget({
    exerciseName: input.exerciseName,
    exerciseSlug: input.exerciseSlug,
    trackKey: input.trackKey,
    expectedFiles: input.expectedFiles,
    languageOverride: input.language,
  });

  if (!target.supported || !target.runtime || !target.language) {
    throw new Error("This exercise does not match a supported test runtime.");
  }

  validateExerciseSlug(target.exerciseSlug);
  const hasMultiFiles =
    target.language === "java" &&
    input.files &&
    Object.keys(input.files).length > 0;
  if (!hasMultiFiles) {
    validateSourceCode(input.sourceCode);
  }
  validateOptionalMainCode(input.mainCode);
  validateRunArgs(input.runArgs);

  const initialTemplate = buildInitialResultTemplate(target, mode);

  return queue.enqueue(initialTemplate, input.userKey, async () => {
    const res = await executeExerciseSubmission(input, deps);
    if (onCompleted) {
      await Promise.resolve(onCompleted(res)).catch((err) => {
        console.warn("[piscine-runner] History record hook error:", err);
      });
    }
    return res;
  });
}
