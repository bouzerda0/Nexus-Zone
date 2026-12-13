import type {
  ExecutionMode,
  ExerciseExecutionResult,
  RawProcessResult,
  RunnerLanguage,
} from "./types.js";
import { parseExecutionOutput, sanitizeRunnerStderr } from "./result-parser.js";
import { buildSecurityProfile, getRuntimeSpec } from "./runtime-registry.js";

export interface RemoteWorkerAvailability {
  available: boolean;
  reason: string | null;
}

function getRemoteWorkerConfig(
  language?: RunnerLanguage | null
): { url: string; secret: string } | null {
  const javaUrl =
    language === "java" ? (process.env.JAVA_RUNNER_URL ?? "").trim() : "";
  const rawUrl = (javaUrl || process.env.REMOTE_RUNNER_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const secret = (
      (language === "java" && javaUrl ? process.env.JAVA_RUNNER_SECRET : "") ||
      process.env.REMOTE_RUNNER_SECRET ||
      ""
    ).trim();
    return {
      url: parsed.toString().replace(/\/+$/, ""),
      secret,
    };
  } catch {
    return null;
  }
}

export function isRemoteWorkerConfigured(language?: RunnerLanguage | null): boolean {
  return getRemoteWorkerConfig(language) !== null;
}

export async function probeRemoteWorker(
  language?: RunnerLanguage | null
): Promise<RemoteWorkerAvailability> {
  const cfg = getRemoteWorkerConfig(language);
  if (!cfg) {
    return {
      available: false,
      reason:
        language === "java"
          ? "JAVA_RUNNER_URL / REMOTE_RUNNER_URL is not configured."
          : "Remote runner worker URL is not configured.",
    };
  }

  try {
    const headers: Record<string, string> = {};
    if (cfg.secret) {
      headers.Authorization = `Bearer ${cfg.secret}`;
    }
    const res = await fetch(`${cfg.url}/health`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return {
        available: false,
        reason: `Remote runner worker returned HTTP ${res.status}.`,
      };
    }
    return { available: true, reason: null };
  } catch (err: unknown) {
    return {
      available: false,
      reason: `Remote runner worker unreachable: ${err instanceof Error ? err.message : "connection failed"}`,
    };
  }
}

export async function runViaRemoteWorker(params: {
  language: RunnerLanguage;
  exerciseSlug: string;
  targetFile: string;
  mode: ExecutionMode;
  sourceCode: string;
  files?: Record<string, string>;
  mainCode?: string;
  runArgs?: string[];
  allowedFunctions?: string[];
}): Promise<ExerciseExecutionResult> {
  const cfg = getRemoteWorkerConfig(params.language);
  const runtime = getRuntimeSpec(params.language);
  const startedAt = new Date().toISOString();

  if (!cfg) {
    return {
      jobId: "unavailable",
      status: "Internal Error",
      mode: params.mode,
      runtimeMode: "unavailable",
      language: params.language,
      exerciseSlug: params.exerciseSlug,
      targetFile: params.targetFile,
      dockerImage: runtime.dockerImage,
      durationMs: 0,
      queuePosition: null,
      summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
      tests: [],
      compilationError: null,
      runtimeError: null,
      stdout: "",
      stderr: "",
      internalMessage: "Remote runner worker URL is not configured.",
      createdAt: startedAt,
      startedAt,
      finishedAt: new Date().toISOString(),
      securityProfile: buildSecurityProfile(runtime),
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (cfg.secret) {
    headers.Authorization = `Bearer ${cfg.secret}`;
  }

  const res = await fetch(`${cfg.url}/execute`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(runtime.timeoutMs + 10_000),
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    return {
      jobId: `remote-err-${Date.now().toString(36)}`,
      status: "Internal Error",
      mode: params.mode,
      runtimeMode: "remote-worker",
      language: params.language,
      exerciseSlug: params.exerciseSlug,
      targetFile: params.targetFile,
      dockerImage: runtime.dockerImage,
      durationMs: 0,
      queuePosition: null,
      summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
      tests: [],
      compilationError: null,
      runtimeError: null,
      stdout: "",
      stderr: "",
      internalMessage: `Remote runner worker error (${res.status}): ${bodyText.slice(0, 400)}`,
      createdAt: startedAt,
      startedAt,
      finishedAt: new Date().toISOString(),
      securityProfile: buildSecurityProfile(runtime),
    };
  }

  const payload = (await res.json()) as Partial<ExerciseExecutionResult> & {
    stdout?: string;
    stderr?: string;
    exitCode?: number | null;
    durationMs?: number | null;
    timedOut?: boolean;
    spawnError?: string;
  };

  if (payload.status && payload.summary && Array.isArray(payload.tests)) {
    return {
      ...(payload as ExerciseExecutionResult),
      runtimeMode: "remote-worker",
    };
  }

  const cleanStderr = sanitizeRunnerStderr(payload.stderr ?? "");
  const raw: RawProcessResult = {
    exitCode: typeof payload.exitCode === "number" ? payload.exitCode : null,
    signal: null,
    timedOut: Boolean(payload.timedOut),
    stdout: payload.stdout ?? "",
    stderr: cleanStderr,
    durationMs: typeof payload.durationMs === "number" ? payload.durationMs : 0,
    spawnError: payload.spawnError,
  };
  const parsed = parseExecutionOutput(params.language, raw, params.mode);

  return {
    jobId: `remote-${params.language}-${Date.now().toString(36)}`,
    status: parsed.status,
    mode: params.mode,
    runtimeMode: "remote-worker",
    language: params.language,
    exerciseSlug: params.exerciseSlug,
    targetFile: params.targetFile,
    dockerImage: runtime.dockerImage,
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
    securityProfile: buildSecurityProfile(runtime),
  };
}
