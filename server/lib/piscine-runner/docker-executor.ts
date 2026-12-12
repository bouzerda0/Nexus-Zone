import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import { promisify } from "node:util";
import {
  JAVA_DIRECT_RUN_SCRIPT,
  JAVA_FAST_TEST_SCRIPT,
  validateJavaMainClass,
} from "./java-runner-utils.js";
import type {
  DockerRunInvocation,
  LanguageRuntimeSpec,
  RawProcessResult,
  RunnerLanguage,
} from "./types.js";

const execFileAsync = promisify(execFile);

const MAX_STREAM_BYTES = 128 * 1024;
const SAFE_ENV_VAL_RE = /^[a-zA-Z0-9._/,: -]{1,256}$/;
const DOCKER_PROBE_TTL_MS = 15_000;
const DOCKER_IMAGE_CACHE_TTL_MS = 60_000;

export interface DockerEnvironment {
  dockerHost: string | null;
  socketPath: string | null;
  isRootless: boolean;
  env: NodeJS.ProcessEnv;
}

export interface DockerAvailability {
  available: boolean;
  serverVersion: string | null;
  reason: string | null;
  isRootless?: boolean;
  selinuxEnforcing?: boolean;
  dockerHost?: string | null;
}

let cachedSelinux: boolean | null = null;
let cachedDockerProbe: { value: DockerAvailability; expiresAt: number } | null = null;
let pendingDockerProbe: Promise<DockerAvailability> | null = null;
const cachedLocalImages = new Map<string, { present: boolean; expiresAt: number }>();
const warmContainerLocks = new Map<string, Promise<boolean>>();

export function resetDockerCaches(): void {
  cachedDockerProbe = null;
  pendingDockerProbe = null;
  cachedLocalImages.clear();
}

export function resolveDockerEnvironment(
  baseEnv: NodeJS.ProcessEnv = process.env,
  uid: number | null = typeof process.getuid === "function" ? process.getuid() : null,
  existsSync: (p: string) => boolean = fsSync.existsSync
): DockerEnvironment {
  const explicitHost = (baseEnv.DOCKER_HOST || "").trim();
  if (explicitHost) {
    const isRootless =
      explicitHost.includes("/run/user/") || explicitHost.includes("rootless");
    const socketPath = explicitHost.startsWith("unix://")
      ? explicitHost.slice("unix://".length)
      : null;
    return {
      dockerHost: explicitHost,
      socketPath,
      isRootless,
      env: { ...baseEnv, DOCKER_HOST: explicitHost },
    };
  }

  const candidateSockets: Array<{ socket: string; rootless: boolean }> = [];
  if (uid !== null && uid > 0) {
    candidateSockets.push({ socket: `/run/user/${uid}/docker.sock`, rootless: true });
  }
  candidateSockets.push({ socket: "/var/run/docker.sock", rootless: false });

  for (const candidate of candidateSockets) {
    if (existsSync(candidate.socket)) {
      const dockerHost = `unix://${candidate.socket}`;
      return {
        dockerHost,
        socketPath: candidate.socket,
        isRootless: candidate.rootless,
        env: { ...baseEnv, DOCKER_HOST: dockerHost },
      };
    }
  }

  return {
    dockerHost: null,
    socketPath: null,
    isRootless: uid !== null && uid > 0,
    env: { ...baseEnv },
  };
}

export async function detectSelinuxEnforcing(): Promise<boolean> {
  if (cachedSelinux !== null) return cachedSelinux;
  if (process.platform !== "linux") {
    cachedSelinux = false;
    return false;
  }
  try {
    const { stdout } = await execFileAsync("getenforce", [], {
      shell: false,
      timeout: 1500,
    });
    const mode = stdout.trim().toLowerCase();
    cachedSelinux = mode === "enforcing" || mode === "permissive";
  } catch {
    cachedSelinux = false;
  }
  return cachedSelinux;
}

async function tryStartRootlessDockerDaemon(): Promise<boolean> {
  if (process.platform !== "linux") return false;
  if (typeof process.getuid === "function" && process.getuid() === 0) return false;
  try {
    await execFileAsync("systemctl", ["--user", "start", "docker"], {
      shell: false,
      timeout: 6000,
    });
    return true;
  } catch {
    return false;
  }
}

export async function probeDockerEngine(opts?: {
  forceRefresh?: boolean;
}): Promise<DockerAvailability> {
  const now = Date.now();
  if (!opts?.forceRefresh && cachedDockerProbe && cachedDockerProbe.expiresAt > now) {
    return cachedDockerProbe.value;
  }
  if (!opts?.forceRefresh && pendingDockerProbe) {
    return pendingDockerProbe;
  }

  pendingDockerProbe = (async (): Promise<DockerAvailability> => {
    let dockerEnv = resolveDockerEnvironment();
    const selinuxEnforcing = await detectSelinuxEnforcing();

    const tryInfo = async (env: NodeJS.ProcessEnv) =>
      execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], {
        shell: false,
        timeout: 2500,
        env,
      });

    let result: DockerAvailability;
    try {
      const { stdout } = await tryInfo(dockerEnv.env);
      result = {
        available: true,
        serverVersion: stdout.trim() || "unknown",
        reason: null,
        isRootless: dockerEnv.isRootless,
        selinuxEnforcing,
        dockerHost: dockerEnv.dockerHost,
      };
    } catch (err: unknown) {
      const e = err as NodeJS.ErrnoException & { stderr?: string };
      if (e?.code === "ENOENT") {
        result = {
          available: false,
          serverVersion: null,
          isRootless: dockerEnv.isRootless,
          selinuxEnforcing,
          dockerHost: dockerEnv.dockerHost,
          reason:
            "Docker CLI is not installed in this runtime environment. Install Docker or set RUNNER_MODE=local with JDK installed.",
        };
      } else {
        let recovered = false;
        let recoveredVersion = "unknown";
        if (!dockerEnv.socketPath || dockerEnv.isRootless) {
          const started = await tryStartRootlessDockerDaemon();
          if (started) {
            dockerEnv = resolveDockerEnvironment();
            try {
              const { stdout } = await tryInfo(dockerEnv.env);
              recovered = true;
              recoveredVersion = stdout.trim() || "unknown";
            } catch {
              // Fall through to actionable error message
            }
          }
        }

        if (recovered) {
          result = {
            available: true,
            serverVersion: recoveredVersion,
            reason: null,
            isRootless: dockerEnv.isRootless,
            selinuxEnforcing,
            dockerHost: dockerEnv.dockerHost,
          };
        } else {
          const detail = (e?.stderr || e?.message || "Docker daemon unavailable")
            .split("\n")[0]
            .trim();
          const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
          const hint = dockerEnv.isRootless
            ? `Start rootless Docker with 'systemctl --user start docker' and ensure DOCKER_HOST=unix:///run/user/${uid}/docker.sock (or set RUNNER_MODE=local).`
            : "Start the Docker daemon, verify socket permissions, or set RUNNER_MODE=local.";

          result = {
            available: false,
            serverVersion: null,
            isRootless: dockerEnv.isRootless,
            selinuxEnforcing,
            dockerHost: dockerEnv.dockerHost,
            reason: `Docker daemon unavailable (${detail}). ${hint}`,
          };
        }
      }
    }

    cachedDockerProbe = {
      value: result,
      expiresAt: Date.now() + DOCKER_PROBE_TTL_MS,
    };
    return result;
  })().finally(() => {
    pendingDockerProbe = null;
  });

  return pendingDockerProbe;
}

export async function isDockerImageCachedLocally(
  image: string,
  env?: NodeJS.ProcessEnv
): Promise<boolean> {
  const now = Date.now();
  const cached = cachedLocalImages.get(image);
  if (cached && cached.expiresAt > now) {
    return cached.present;
  }
  const dockerEnv = env ? { env } : resolveDockerEnvironment();
  try {
    await execFileAsync("docker", ["image", "inspect", image], {
      shell: false,
      timeout: 2000,
      env: dockerEnv.env,
    });
    cachedLocalImages.set(image, { present: true, expiresAt: now + DOCKER_IMAGE_CACHE_TTL_MS });
    return true;
  } catch {
    cachedLocalImages.set(image, { present: false, expiresAt: now + 10_000 });
    return false;
  }
}

export function buildDockerRunInvocation(params: {
  runtime: LanguageRuntimeSpec;
  workspaceDir: string;
  exerciseSlug: string;
  targetFile: string;
  mode?: "run" | "submit";
  hasMainFile?: boolean;
  runArgs?: string[];
  allowedFunctions?: string[];
  containerId?: string;
  isRootless?: boolean;
  selinuxEnforcing?: boolean;
  javaMainClass?: string | null;
  pullNever?: boolean;
}): DockerRunInvocation {
  const {
    runtime,
    workspaceDir,
    exerciseSlug,
    targetFile,
    mode = "submit",
    hasMainFile = false,
    runArgs = [],
    allowedFunctions,
    isRootless = false,
    selinuxEnforcing = false,
    javaMainClass,
    pullNever = false,
  } = params;
  const idSuffix = (params.containerId || crypto.randomUUID())
    .replace(/[^a-zA-Z0-9-]/g, "")
    .slice(0, 36);
  const containerName = `nexus-exec-${idSuffix}`;

  const uidOpt = isRootless ? "" : ",uid=1000,gid=1000";
  const jailFlags = runtime.jailExec
    ? `rw,exec,nosuid,nodev,size=${runtime.jailSize}${uidOpt}`
    : `rw,noexec,nosuid,nodev,size=${runtime.jailSize}${uidOpt}`;

  const bindVolumeSpec = `${workspaceDir}:${runtime.studentMountTarget}:${selinuxEnforcing ? "ro,Z" : "ro"}`;

  const args: string[] = [
    "run",
    "--rm",
    "--init",
    ...(pullNever ? ["--pull=never"] : []),
    "--name",
    containerName,
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
  ];

  // In rootless Docker, host UID maps to container root (0); forcing --user 1000:1000 can break bind/tmpfs writes
  if (!isRootless) {
    args.push("--user", runtime.nonRootUser);
  }

  args.push(
    "--cpus",
    runtime.cpus,
    "--memory",
    runtime.memory,
    "--memory-swap",
    runtime.memory,
    "--pids-limit",
    String(runtime.pidsLimit),
    "--workdir",
    runtime.workdir,
    "--tmpfs",
    `/jail:${jailFlags}`,
    "--tmpfs",
    `/tmp:rw,noexec,nosuid,nodev,size=${runtime.tmpSize}${uidOpt}`,
    "-v",
    bindVolumeSpec,
    "--env",
    `EXERCISE=${exerciseSlug}`
  );

  for (const [k, v] of Object.entries(runtime.env)) {
    args.push("--env", `${k}=${v}`);
  }

  if (runtime.language === "java") {
    args.push("--env", "JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/jail/.tmp");
  }

  if (mode === "run") {
    args.push("--env", "CODE_EDITOR_RUN_ONLY=true");
    if (runtime.language === "go" && (hasMainFile || targetFile.endsWith("/main.go"))) {
      args.push("--env", `EDITOR_FILES=${exerciseSlug}/main.go`);
    }
  }

  if (runtime.language === "go") {
    if (SAFE_ENV_VAL_RE.test(targetFile)) {
      args.push("--env", `FILE=${targetFile}`);
    }
    if (allowedFunctions && allowedFunctions.length > 0) {
      const sanitized = allowedFunctions
        .map((fn) => fn.trim())
        .filter((fn) => /^[a-zA-Z0-9_.*-]+$/.test(fn))
        .slice(0, 32)
        .join(" ");
      if (sanitized && SAFE_ENV_VAL_RE.test(sanitized)) {
        args.push("--env", `ALLOWED_FUNCTIONS=${sanitized}`);
      }
    }
  }

  if (runtime.language === "java" && mode === "run") {
    const mainClass = validateJavaMainClass(javaMainClass);
    args.push(
      "--entrypoint",
      "/bin/sh",
      runtime.dockerImage,
      "-c",
      JAVA_DIRECT_RUN_SCRIPT,
      "nexus-java-run",
      mainClass,
      ...runArgs
    );
  } else if (runtime.language === "java" && mode === "submit") {
    args.push(
      "--entrypoint",
      "/bin/sh",
      runtime.dockerImage,
      "-c",
      JAVA_FAST_TEST_SCRIPT,
      "nexus-java-test",
      exerciseSlug,
      "/tmp/nexus-harness"
    );
  } else {
    args.push(runtime.dockerImage);
    if (mode === "run" && runArgs.length > 0) {
      args.push(...runArgs);
    }
  }

  return {
    containerName,
    image: runtime.dockerImage,
    args,
    timeoutMs: runtime.timeoutMs,
  };
}

export function getWarmContainerName(language: RunnerLanguage): string {
  return `nexus-warm-${language}`;
}

export function buildWarmContainerStartArgs(params: {
  runtime: LanguageRuntimeSpec;
  isRootless?: boolean;
  pullNever?: boolean;
}): string[] {
  const { runtime, isRootless = false, pullNever = false } = params;
  const uidOpt = isRootless ? "" : ",uid=1000,gid=1000";
  const jailFlags = runtime.jailExec
    ? `rw,exec,nosuid,nodev,size=${runtime.jailSize}${uidOpt}`
    : `rw,noexec,nosuid,nodev,size=${runtime.jailSize}${uidOpt}`;

  const args: string[] = [
    "run",
    "-d",
    "--init",
    ...(pullNever ? ["--pull=never"] : []),
    "--name",
    getWarmContainerName(runtime.language),
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    ...(isRootless ? [] : ["--user", runtime.nonRootUser]),
    "--cpus",
    runtime.cpus,
    "--memory",
    runtime.memory,
    "--memory-swap",
    runtime.memory,
    "--pids-limit",
    String(runtime.pidsLimit),
    "--workdir",
    runtime.workdir,
    "--tmpfs",
    `/jail:${jailFlags}`,
    "--tmpfs",
    `/tmp:rw,noexec,nosuid,nodev,size=${runtime.tmpSize}${uidOpt}`,
  ];

  for (const [k, v] of Object.entries(runtime.env)) {
    args.push("--env", `${k}=${v}`);
  }

  args.push("--entrypoint", "/bin/sh", runtime.dockerImage, "-c", "while true; do sleep 3600; done");
  return args;
}

async function ensureWarmDockerContainer(
  runtime: LanguageRuntimeSpec,
  env: NodeJS.ProcessEnv,
  isRootless: boolean
): Promise<boolean> {
  const containerName = getWarmContainerName(runtime.language);
  const existingLock = warmContainerLocks.get(containerName);
  if (existingLock) return existingLock;

  const task = (async (): Promise<boolean> => {
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["inspect", "-f", "{{.State.Running}}", containerName],
        { shell: false, timeout: 1500, env }
      );
      if (stdout.trim() === "true") {
        return true;
      }
      await execFileAsync("docker", ["rm", "-f", containerName], {
        shell: false,
        timeout: 3000,
        env,
      }).catch(() => {});
    } catch {
      // Container does not exist yet
    }

    try {
      const pullNever = await isDockerImageCachedLocally(runtime.dockerImage, env);
      const startArgs = buildWarmContainerStartArgs({
        runtime,
        isRootless,
        pullNever,
      });
      await execFileAsync("docker", startArgs, {
        shell: false,
        timeout: 15_000,
        env,
      });
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    warmContainerLocks.delete(containerName);
  });

  warmContainerLocks.set(containerName, task);
  return task;
}

async function streamWorkspaceIntoWarmContainer(params: {
  containerName: string;
  workspaceDir: string;
  runDir: string;
  env: NodeJS.ProcessEnv;
}): Promise<void> {
  const { containerName, workspaceDir, runDir, env } = params;
  await new Promise<void>((resolve, reject) => {
    const tarProc = spawn("tar", ["-C", workspaceDir, "-cf", "-", "."], {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const execProc = spawn(
      "docker",
      [
        "exec",
        "-i",
        containerName,
        "/bin/sh",
        "-c",
        'set -eu; mkdir -p "$1/student" && tar -xf - -C "$1/student"',
        "_",
        runDir,
      ],
      {
        shell: false,
        env,
        stdio: ["pipe", "ignore", "pipe"],
      }
    );

    const errChunks: Buffer[] = [];
    tarProc.stderr?.on("data", (c: Buffer) => errChunks.push(c));
    execProc.stderr?.on("data", (c: Buffer) => errChunks.push(c));

    tarProc.stdout?.pipe(execProc.stdin!);

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (err) {
        tarProc.kill("SIGKILL");
        execProc.kill("SIGKILL");
        reject(err);
      } else {
        resolve();
      }
    };

    tarProc.on("error", (e) => finish(e));
    execProc.on("error", (e) => finish(e));
    execProc.on("close", (code) => {
      if (code === 0) finish();
      else finish(new Error(Buffer.concat(errChunks).toString("utf8") || `docker tar copy failed (${code})`));
    });
  });
}

async function forceRemoveContainer(
  containerName: string,
  env: NodeJS.ProcessEnv
): Promise<void> {
  if (!/^nexus-exec-[a-zA-Z0-9-]+$/.test(containerName)) return;
  try {
    await execFileAsync("docker", ["rm", "-f", containerName], {
      shell: false,
      timeout: 5000,
      env,
    });
  } catch {
    // Expected when `--rm` already removed the exited container
  }
}

function appendCapped(
  chunks: Buffer[],
  currentBytes: { value: number },
  truncated: { value: boolean },
  chunk: Buffer
) {
  if (currentBytes.value >= MAX_STREAM_BYTES) {
    truncated.value = true;
    return;
  }
  const remaining = MAX_STREAM_BYTES - currentBytes.value;
  if (chunk.length > remaining) {
    chunks.push(chunk.subarray(0, remaining));
    currentBytes.value += remaining;
    truncated.value = true;
  } else {
    chunks.push(chunk);
    currentBytes.value += chunk.length;
  }
}

export async function runInWarmDockerContainer(params: {
  runtime: LanguageRuntimeSpec;
  workspaceDir: string;
  exerciseSlug: string;
  targetFile: string;
  mode?: "run" | "submit";
  hasMainFile?: boolean;
  runArgs?: string[];
  allowedFunctions?: string[];
  isRootless?: boolean;
  javaMainClass?: string | null;
}): Promise<RawProcessResult | null> {
  if (process.env.RUNNER_DOCKER_WARM_CONTAINER === "false") {
    return null;
  }

  const {
    runtime,
    workspaceDir,
    exerciseSlug,
    targetFile,
    mode = "submit",
    hasMainFile = false,
    runArgs = [],
    allowedFunctions,
    isRootless = false,
    javaMainClass,
  } = params;

  const dockerEnv = resolveDockerEnvironment();
  const containerName = getWarmContainerName(runtime.language);
  const ready = await ensureWarmDockerContainer(runtime, dockerEnv.env, isRootless);
  if (!ready) {
    return null;
  }

  const runId = crypto.randomUUID().slice(0, 16);
  const runDir = `/jail/runs/${runId}`;
  const started = Date.now();
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  const stdoutBytes = { value: 0 };
  const stderrBytes = { value: 0 };
  const stdoutTruncated = { value: false };
  const stderrTruncated = { value: false };
  let timedOut = false;

  const envArgs: string[] = [
    "-e",
    `EXERCISE=${exerciseSlug}`,
    "-e",
    `NEXUS_RUN_DIR=${runDir}`,
    "-e",
    `NEXUS_STUDENT_DIR=${runDir}/student`,
  ];

  if (runtime.language === "java") {
    envArgs.push("-e", `JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=${runDir}/.tmp`);
    envArgs.push("-e", "NEXUS_HARNESS_DIR=/tmp/nexus-harness");
  }

  if (mode === "run") {
    envArgs.push("-e", "CODE_EDITOR_RUN_ONLY=true");
    if (runtime.language === "go" && (hasMainFile || targetFile.endsWith("/main.go"))) {
      envArgs.push("-e", `EDITOR_FILES=${exerciseSlug}/main.go`);
    }
  }

  if (runtime.language === "go") {
    if (SAFE_ENV_VAL_RE.test(targetFile)) {
      envArgs.push("-e", `FILE=${targetFile}`);
    }
    if (allowedFunctions && allowedFunctions.length > 0) {
      const sanitized = allowedFunctions
        .map((fn) => fn.trim())
        .filter((fn) => /^[a-zA-Z0-9_.*-]+$/.test(fn))
        .slice(0, 32)
        .join(" ");
      if (sanitized && SAFE_ENV_VAL_RE.test(sanitized)) {
        envArgs.push("-e", `ALLOWED_FUNCTIONS=${sanitized}`);
      }
    }
  }

  try {
    await streamWorkspaceIntoWarmContainer({
      containerName,
      workspaceDir,
      runDir,
      env: dockerEnv.env,
    });

    const execCmdArgs: string[] = ["exec", ...envArgs, containerName];
    if (runtime.language === "java" && mode === "run") {
      const mainClass = validateJavaMainClass(javaMainClass);
      execCmdArgs.push("/bin/sh", "-c", JAVA_DIRECT_RUN_SCRIPT, "nexus-java-run", mainClass, ...runArgs);
    } else if (runtime.language === "java" && mode === "submit") {
      execCmdArgs.push(
        "/bin/sh",
        "-c",
        JAVA_FAST_TEST_SCRIPT,
        "nexus-java-test",
        exerciseSlug,
        "/tmp/nexus-harness"
      );
    } else if (runtime.language === "go" || runtime.language === "rust" || runtime.language === "javascript") {
      execCmdArgs.push(
        "/bin/sh",
        "-c",
        'set -eu; mkdir -p "$NEXUS_RUN_DIR/.tmp"; cd "$NEXUS_RUN_DIR"; ep="$1"; shift; exec "$ep" "$@" < /dev/null',
        "_",
        runtime.entrypoint,
        ...(mode === "run" ? runArgs : [])
      );
    } else {
      execCmdArgs.push(runtime.entrypoint);
    }

    const result = await new Promise<RawProcessResult>((resolve) => {
      const child = spawn("docker", execCmdArgs, {
        shell: false,
        env: dockerEnv.env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
        void execFileAsync(
          "docker",
          [
            "exec",
            containerName,
            "/bin/sh",
            "-c",
            `pkill -9 -f "${runId}" 2>/dev/null || true`,
          ],
          { shell: false, timeout: 2000, env: dockerEnv.env }
        ).catch(() => {});
      }, runtime.timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) =>
        appendCapped(stdoutChunks, stdoutBytes, stdoutTruncated, chunk)
      );
      child.stderr?.on("data", (chunk: Buffer) =>
        appendCapped(stderrChunks, stderrBytes, stderrTruncated, chunk)
      );

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({
          exitCode: null,
          signal: null,
          timedOut,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          durationMs: Date.now() - started,
          spawnError: err.message || "Failed to execute in warm Docker container.",
        });
      });

      child.on("close", (code, signal) => {
        clearTimeout(timer);
        let stdout = Buffer.concat(stdoutChunks).toString("utf8");
        let stderr = Buffer.concat(stderrChunks).toString("utf8");
        if (stdoutTruncated.value) stdout += "\n[stdout truncated at 128 KB]";
        if (stderrTruncated.value) stderr += "\n[stderr truncated at 128 KB]";
        resolve({
          exitCode: code,
          signal: signal ? String(signal) : null,
          timedOut,
          stdout,
          stderr,
          durationMs: Date.now() - started,
        });
      });
    });

    if (result.spawnError) {
      return null;
    }
    return result;
  } catch {
    return null;
  } finally {
    void execFileAsync(
      "docker",
      ["exec", containerName, "rm", "-rf", runDir],
      { shell: false, timeout: 3000, env: dockerEnv.env }
    ).catch(() => {});
  }
}

export async function runDockerInvocation(
  invocation: DockerRunInvocation
): Promise<RawProcessResult> {
  const started = Date.now();
  const dockerEnv = resolveDockerEnvironment();
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  const stdoutBytes = { value: 0 };
  const stderrBytes = { value: 0 };
  const stdoutTruncated = { value: false };
  const stderrTruncated = { value: false };

  let timedOut = false;

  try {
    const result = await new Promise<RawProcessResult>((resolve) => {
      const child = spawn("docker", invocation.args, {
        shell: false,
        env: dockerEnv.env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
        void forceRemoveContainer(invocation.containerName, dockerEnv.env);
      }, invocation.timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) =>
        appendCapped(stdoutChunks, stdoutBytes, stdoutTruncated, chunk)
      );
      child.stderr?.on("data", (chunk: Buffer) =>
        appendCapped(stderrChunks, stderrBytes, stderrTruncated, chunk)
      );

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({
          exitCode: null,
          signal: null,
          timedOut,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          durationMs: Date.now() - started,
          spawnError:
            err.message || "Failed to spawn Docker execution process.",
        });
      });

      child.on("close", (code, signal) => {
        clearTimeout(timer);
        let stdout = Buffer.concat(stdoutChunks).toString("utf8");
        let stderr = Buffer.concat(stderrChunks).toString("utf8");
        if (stdoutTruncated.value) stdout += "\n[stdout truncated at 128 KB]";
        if (stderrTruncated.value) stderr += "\n[stderr truncated at 128 KB]";
        resolve({
          exitCode: code,
          signal: signal ? String(signal) : null,
          timedOut,
          stdout,
          stderr,
          durationMs: Date.now() - started,
        });
      });
    });

    return result;
  } finally {
    await forceRemoveContainer(invocation.containerName, dockerEnv.env);
  }
}

