import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";
import type {
  DockerRunInvocation,
  LanguageRuntimeSpec,
  RawProcessResult,
} from "./types.js";

const execFileAsync = promisify(execFile);

const MAX_STREAM_BYTES = 128 * 1024; // Cap stdout / stderr capture at 128 KB each
const SAFE_ENV_VAL_RE = /^[a-zA-Z0-9._/,: -]{1,256}$/;

export interface DockerAvailability {
  available: boolean;
  serverVersion: string | null;
  reason: string | null;
}

export async function probeDockerEngine(): Promise<DockerAvailability> {
  try {
    const { stdout } = await execFileAsync(
      "docker",
      ["info", "--format", "{{.ServerVersion}}"],
      { shell: false, timeout: 3000 }
    );
    const version = stdout.trim();
    return {
      available: true,
      serverVersion: version || "unknown",
      reason: null,
    };
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (e?.code === "ENOENT") {
      return {
        available: false,
        serverVersion: null,
        reason:
          "Docker CLI is not installed in this runtime environment. Attach a host with Docker daemon access to execute isolated container tests.",
      };
    }
    const detail = (e?.stderr || e?.message || "Docker daemon unavailable")
      .split("\n")[0]
      .trim();
    return {
      available: false,
      serverVersion: null,
      reason: `Docker daemon unavailable: ${detail}`,
    };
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
  } = params;
  const idSuffix = (params.containerId || crypto.randomUUID())
    .replace(/[^a-zA-Z0-9-]/g, "")
    .slice(0, 36);
  const containerName = `nexus-exec-${idSuffix}`;

  const jailFlags = runtime.jailExec
    ? `rw,exec,nosuid,nodev,size=${runtime.jailSize},uid=1000,gid=1000`
    : `rw,noexec,nosuid,nodev,size=${runtime.jailSize},uid=1000,gid=1000`;

  const args: string[] = [
    "run",
    "--rm",
    "--init",
    "--name",
    containerName,
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user",
    runtime.nonRootUser,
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
    `/tmp:rw,noexec,nosuid,nodev,size=${runtime.tmpSize},uid=1000,gid=1000`,
    "--mount",
    `type=bind,src=${workspaceDir},dst=${runtime.studentMountTarget},readonly`,
    "--env",
    `EXERCISE=${exerciseSlug}`,
  ];

  for (const [k, v] of Object.entries(runtime.env)) {
    args.push("--env", `${k}=${v}`);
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

  args.push(runtime.dockerImage);
  if (mode === "run" && runArgs.length > 0) {
    args.push(...runArgs);
  }

  return {
    containerName,
    image: runtime.dockerImage,
    args,
    timeoutMs: runtime.timeoutMs,
  };
}

async function forceRemoveContainer(containerName: string): Promise<void> {
  if (!/^nexus-exec-[a-zA-Z0-9-]+$/.test(containerName)) return;
  try {
    await execFileAsync("docker", ["rm", "-f", containerName], {
      shell: false,
      timeout: 5000,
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

export async function runDockerInvocation(
  invocation: DockerRunInvocation
): Promise<RawProcessResult> {
  const started = Date.now();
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
        stdio: ["ignore", "pipe", "pipe"],
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
        void forceRemoveContainer(invocation.containerName);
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
    await forceRemoveContainer(invocation.containerName);
  }
}
