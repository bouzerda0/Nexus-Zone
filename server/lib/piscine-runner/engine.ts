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
  probeDockerEngine,
  runDockerInvocation,
} from "./docker-executor.js";
import { probeOciSandbox, runInOciSandbox } from "./oci-sandbox.js";
import { parseExecutionOutput } from "./result-parser.js";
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

export interface EngineDependencies {
  queue?: ExecutionQueue;
  probeDocker?: typeof probeDockerEngine;
  runDocker?: typeof runDockerInvocation;
  probeOci?: typeof probeOciSandbox;
  runOci?: typeof runInOciSandbox;
}

export async function getExerciseRunnerDescriptor(params: {
  exerciseName: string;
  exerciseSlug?: string;
  trackKey?: string | null;
  expectedFiles?: string[];
  languageOverride?: RunnerLanguage | null;
}): Promise<ExerciseRunnerDescriptor> {
  const target = resolveExerciseTarget(params);
  const docker = await probeDockerEngine();
  let runtimeMode: RunnerRuntimeMode = docker.available ? "docker" : "unavailable";
  let statusMessage: string | null = docker.reason;

  if (!docker.available) {
    const oci = await probeOciSandbox();
    if (oci.available) {
      runtimeMode = "oci-sandbox";
      statusMessage = null;
    } else {
      statusMessage = oci.reason || docker.reason;
    }
  }

  return {
    supported: target.supported,
    runtimeMode,
    language: target.language,
    exerciseSlug: target.exerciseSlug,
    targetFile: target.targetFile,
    starterCode: target.starterCode,
    mainFile: target.mainFile,
    mainStarterCode: target.mainStarterCode,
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
  validateSourceCode(input.sourceCode);
  validateOptionalMainCode(input.mainCode);
  const safeRunArgs = validateRunArgs(input.runArgs);

  const probeDocker = deps.probeDocker ?? probeDockerEngine;
  const runDocker = deps.runDocker ?? runDockerInvocation;
  const probeOci = deps.probeOci ?? probeOciSandbox;
  const runOci = deps.runOci ?? runInOciSandbox;

  const dockerStatus = await probeDocker();
  let runtimeMode: RunnerRuntimeMode = dockerStatus.available ? "docker" : "unavailable";
  let unavailableReason: string | null = dockerStatus.reason;

  if (!dockerStatus.available) {
    const ociStatus = await probeOci();
    if (ociStatus.available) {
      runtimeMode = "oci-sandbox";
      unavailableReason = null;
    } else {
      unavailableReason = ociStatus.reason || dockerStatus.reason;
    }
  }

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

  let workspace: Awaited<ReturnType<typeof prepareIsolatedWorkspace>> | null = null;
  const startedAt = new Date().toISOString();
  const hasMainFile = Boolean(
    mode === "run" && target.mainFile && input.mainCode && input.mainCode.trim().length > 0
  );

  try {
    workspace = await prepareIsolatedWorkspace({
      target,
      sourceCode: input.sourceCode,
      mode,
      mainCode: input.mainCode,
    });

    let jobId: string;
    let raw: RawProcessResult;

    if (runtimeMode === "docker") {
      const invocation = buildDockerRunInvocation({
        runtime: target.runtime,
        workspaceDir: workspace.workspaceDir,
        exerciseSlug: target.exerciseSlug,
        targetFile: target.targetFile,
        mode,
        hasMainFile,
        runArgs: safeRunArgs,
        allowedFunctions: input.allowedFunctions,
      });
      jobId = invocation.containerName;
      raw = await runDocker(invocation);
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
      });
    }

    const parsed = parseExecutionOutput(target.language, raw, mode);

    return {
      jobId,
      status: parsed.status,
      mode,
      runtimeMode,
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
      stderr: raw.stderr,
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
  deps: EngineDependencies = {}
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
  validateSourceCode(input.sourceCode);
  validateOptionalMainCode(input.mainCode);
  validateRunArgs(input.runArgs);

  const initialTemplate = buildInitialResultTemplate(target, mode);

  return queue.enqueue(initialTemplate, input.userKey, () =>
    executeExerciseSubmission(input, deps)
  );
}
