import type {
  ExecutionMode,
  ExerciseExecutionResult,
  RawProcessResult,
  RunnerLanguage,
} from "./types.js";
import { parseExecutionOutput, sanitizeRunnerStderr } from "./result-parser.js";
import { buildSecurityProfile, getRuntimeSpec } from "./runtime-registry.js";

export const DEFAULT_REMOTE_RUNNER_URL = "https://nexus-zone.onrender.com";

export const DEFAULT_REMOTE_HEALTH_TIMEOUT_MS = 10_000;
export const DEFAULT_REMOTE_WARMUP_TIMEOUT_MS = 8_000;
export const DEFAULT_REMOTE_EXECUTE_EXTRA_TIMEOUT_MS = 15_000;
export const DEFAULT_REMOTE_RETRY_DELAY_MS = 1_000;
export const MAX_REMOTE_EXECUTE_TIMEOUT_MS = 60_000;

export type RemoteWorkerErrorCategory =
  | "config"
  | "auth"
  | "timeout"
  | "unreachable"
  | "server";

/**
 * Languages implemented by the remote execution service (java-runner). Keep
 * this in sync with java-runner/server.js so unsupported piscines are not
 * routed to a runner that would reject them.
 */
export const REMOTE_RUNNER_LANGUAGES: ReadonlySet<RunnerLanguage> = new Set([
  "java",
  "rust",
]);

export function isRemoteRunnerLanguage(
  language?: RunnerLanguage | null
): boolean {
  return !language || REMOTE_RUNNER_LANGUAGES.has(language);
}

export interface RemoteWorkerAvailability {
  available: boolean;
  reason: string | null;
  errorCategory?: RemoteWorkerErrorCategory | null;
  retryable?: boolean;
}

export interface RemoteWorkerRequestOptions {
  fetchImpl?: typeof fetch;
  healthTimeoutMs?: number;
  executeTimeoutMs?: number;
  retryDelayMs?: number;
}

function clampMs(raw: string | undefined, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function getRemoteHealthTimeoutMs(): number {
  return clampMs(
    process.env.REMOTE_RUNNER_HEALTH_TIMEOUT_MS,
    DEFAULT_REMOTE_HEALTH_TIMEOUT_MS,
    2_000,
    30_000
  );
}

export function getRemoteWarmupTimeoutMs(): number {
  return clampMs(
    process.env.REMOTE_RUNNER_WARMUP_TIMEOUT_MS,
    DEFAULT_REMOTE_WARMUP_TIMEOUT_MS,
    2_000,
    25_000
  );
}

export function getRemoteExecuteTimeoutMs(runtimeTimeoutMs: number): number {
  const override = Number(process.env.REMOTE_RUNNER_EXECUTE_TIMEOUT_MS);
  if (Number.isFinite(override) && override >= 5_000) {
    return Math.min(MAX_REMOTE_EXECUTE_TIMEOUT_MS, Math.round(override));
  }
  return Math.min(
    MAX_REMOTE_EXECUTE_TIMEOUT_MS,
    Math.max(10_000, runtimeTimeoutMs + DEFAULT_REMOTE_EXECUTE_EXTRA_TIMEOUT_MS)
  );
}

export function normalizeRemoteRunnerUrl(
  rawUrl: string | undefined | null
): { url: string | null; error: string | null } {
  if (typeof rawUrl !== "string") {
    return { url: null, error: "Remote runner worker URL is not configured." };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { url: null, error: "Remote runner worker URL is not configured." };
  }
  if (/[\s\u0000-\u001f]/.test(trimmed)) {
    return {
      url: null,
      error: "Remote runner worker URL is invalid (contains whitespace or control characters).",
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return {
        url: null,
        error: "Remote runner worker URL must use http:// or https://.",
      };
    }
    if (parsed.username || parsed.password) {
      return {
        url: null,
        error: "Remote runner worker URL must not embed credentials.",
      };
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    const normalized = `${parsed.origin}${cleanPath}`;
    return { url: normalized, error: null };
  } catch {
    return {
      url: null,
      error: "Remote runner worker URL is malformed.",
    };
  }
}

function redactSecrets(text: string, secret: string): string {
  let out = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  if (secret && secret.length >= 4) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

function resolveRemoteWorkerConfigWithError(
  _language?: RunnerLanguage | null
): { url: string; secret: string; error: null } | { url: null; secret: ""; error: string } {
  // Priority order: explicit CODE_RUNNER_URL -> REMOTE_RUNNER_URL -> legacy JAVA_RUNNER_URL
  // -> production default only when no env var is set at all.
  const explicitRaw = [
    process.env.CODE_RUNNER_URL,
    process.env.REMOTE_RUNNER_URL,
    process.env.JAVA_RUNNER_URL,
  ].find((value) => typeof value === "string" && value.trim().length > 0);

  const candidateRaw = explicitRaw ?? DEFAULT_REMOTE_RUNNER_URL;
  const normalized = normalizeRemoteRunnerUrl(candidateRaw);
  if (!normalized.url) {
    return {
      url: null,
      secret: "",
      error: normalized.error || "Remote runner worker URL is not configured.",
    };
  }

  const secret = (
    process.env.CODE_RUNNER_SECRET ||
    process.env.REMOTE_RUNNER_SECRET ||
    process.env.JAVA_RUNNER_SECRET ||
    ""
  ).trim();

  return {
    url: normalized.url,
    secret,
    error: null,
  };
}

function getRemoteWorkerConfig(
  language?: RunnerLanguage | null
): { url: string; secret: string } | null {
  const resolved = resolveRemoteWorkerConfigWithError(language);
  if (!resolved.url) return null;
  return { url: resolved.url, secret: resolved.secret };
}

export function buildRemoteWorkerHeaders(secret: string, isJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (isJson) {
    headers["Content-Type"] = "application/json";
  }
  if (secret) {
    headers.Authorization = `Bearer ${secret}`;
  }
  return headers;
}

export function getRemoteRunnerProbeTarget():
  | { url: string; headers: Record<string, string>; error: null }
  | { url: null; headers: Record<string, string>; error: string } {
  const resolved = resolveRemoteWorkerConfigWithError();
  if (!resolved.url) {
    return {
      url: null,
      headers: {},
      error: resolved.error || "Remote runner worker URL is not configured.",
    };
  }
  return {
    url: resolved.url,
    headers: buildRemoteWorkerHeaders(resolved.secret, false),
    error: null,
  };
}

export function classifyRemoteWorkerError(
  err: unknown,
  secret = ""
): { category: RemoteWorkerErrorCategory; message: string; retryable: boolean } {
  const name = err instanceof Error ? err.name : "";
  const rawMsg = err instanceof Error ? err.message : "connection failed";
  const safeMsg = redactSecrets(rawMsg, secret).slice(0, 240);
  const lower = `${name} ${rawMsg}`.toLowerCase();

  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    lower.includes("aborted due to timeout") ||
    lower.includes("timed out") ||
    lower.includes("timeout")
  ) {
    return {
      category: "timeout",
      message:
        "Remote runner worker timed out while waking up or responding. Please retry in a few seconds.",
      retryable: true,
    };
  }

  const isTransientReset =
    lower.includes("econnreset") ||
    lower.includes("etimedout") ||
    lower.includes("socket hang up") ||
    lower.includes("und_err_socket");

  return {
    category: "unreachable",
    message: `Remote runner worker unreachable: ${safeMsg || "connection failed"}`,
    retryable: isTransientReset,
  };
}

export function classifyRemoteWorkerHttpStatus(
  status: number,
  bodyText = "",
  secret = ""
): { category: RemoteWorkerErrorCategory; message: string; retryable: boolean } {
  const safeBody = redactSecrets(bodyText.trim(), secret).slice(0, 300);

  if (status === 401 || status === 403) {
    return {
      category: "auth",
      message: `Remote runner authentication failed (HTTP ${status}). Verify that backend and worker runner secrets match.`,
      retryable: false,
    };
  }
  if (status === 504) {
    return {
      category: "timeout",
      message: "Remote runner worker timed out (HTTP 504). The worker may be cold-starting; please retry.",
      retryable: true,
    };
  }
  if (status === 502 || status === 503) {
    return {
      category: "server",
      message: `Remote runner worker is unavailable or waking up (HTTP ${status}). Please retry shortly.`,
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      category: "server",
      message: safeBody
        ? `Remote runner worker error (HTTP ${status}): ${safeBody}`
        : `Remote runner worker error (HTTP ${status}).`,
      retryable: false,
    };
  }
  return {
    category: "server",
    message: safeBody
      ? `Remote runner worker rejected request (HTTP ${status}): ${safeBody}`
      : `Remote runner worker rejected request (HTTP ${status}).`,
    retryable: false,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRemoteWorkerConfigured(language?: RunnerLanguage | null): boolean {
  if (!isRemoteRunnerLanguage(language)) return false;
  return getRemoteWorkerConfig(language) !== null;
}

export function getRemoteRunnerUrl(): string | null {
  return getRemoteWorkerConfig()?.url ?? null;
}

export async function probeRemoteWorker(
  language?: RunnerLanguage | null,
  options?: RemoteWorkerRequestOptions
): Promise<RemoteWorkerAvailability> {
  if (!isRemoteRunnerLanguage(language)) {
    return {
      available: false,
      reason: `Remote runner does not support ${language} exercises.`,
      errorCategory: "config",
      retryable: false,
    };
  }
  const cfg = resolveRemoteWorkerConfigWithError(language);
  if (!cfg.url) {
    return {
      available: false,
      reason: cfg.error,
      errorCategory: "config",
      retryable: false,
    };
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.healthTimeoutMs ?? getRemoteHealthTimeoutMs();
  const headers = buildRemoteWorkerHeaders(cfg.secret, false);

  try {
    const res = await fetchFn(`${cfg.url}/health`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const classified = classifyRemoteWorkerHttpStatus(res.status, "", cfg.secret);
      return {
        available: false,
        reason: classified.message,
        errorCategory: classified.category,
        retryable: classified.retryable,
      };
    }
    return { available: true, reason: null, errorCategory: null, retryable: false };
  } catch (err: unknown) {
    const classified = classifyRemoteWorkerError(err, cfg.secret);
    return {
      available: false,
      reason: classified.message,
      errorCategory: classified.category,
      retryable: classified.retryable,
    };
  }
}

function buildUnavailableResult(params: {
  language: RunnerLanguage;
  exerciseSlug: string;
  targetFile: string;
  mode: ExecutionMode;
  startedAt: string;
  message: string;
}): ExerciseExecutionResult {
  const runtime = getRuntimeSpec(params.language);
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
    internalMessage: params.message,
    createdAt: params.startedAt,
    startedAt: params.startedAt,
    finishedAt: new Date().toISOString(),
    securityProfile: buildSecurityProfile(runtime),
  };
}

export async function runViaRemoteWorker(
  params: {
    language: RunnerLanguage;
    exerciseSlug: string;
    targetFile: string;
    mode: ExecutionMode;
    sourceCode: string;
    files?: Record<string, string>;
    mainCode?: string;
    runArgs?: string[];
    allowedFunctions?: string[];
  },
  options?: RemoteWorkerRequestOptions
): Promise<ExerciseExecutionResult> {
  const cfg = resolveRemoteWorkerConfigWithError(params.language);
  const runtime = getRuntimeSpec(params.language);
  const startedAt = new Date().toISOString();

  if (!cfg.url) {
    return buildUnavailableResult({
      language: params.language,
      exerciseSlug: params.exerciseSlug,
      targetFile: params.targetFile,
      mode: params.mode,
      startedAt,
      message: cfg.error || "Remote runner worker URL is not configured.",
    });
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.executeTimeoutMs ?? getRemoteExecuteTimeoutMs(runtime.timeoutMs);
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_REMOTE_RETRY_DELAY_MS;
  const headers = buildRemoteWorkerHeaders(cfg.secret, true);
  const bodyJson = JSON.stringify(params);

  let res: Response | null = null;
  let lastErrorMessage = "Remote runner worker unreachable.";

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const candidate = await fetchFn(`${cfg.url}/execute`, {
        method: "POST",
        headers,
        body: bodyJson,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (candidate.ok) {
        res = candidate;
        break;
      }

      const bodyText = await candidate.text().catch(() => "");
      const classified = classifyRemoteWorkerHttpStatus(candidate.status, bodyText, cfg.secret);
      lastErrorMessage = classified.message;

      if (classified.retryable && attempt === 0) {
        await sleep(retryDelayMs);
        continue;
      }

      return buildUnavailableResult({
        language: params.language,
        exerciseSlug: params.exerciseSlug,
        targetFile: params.targetFile,
        mode: params.mode,
        startedAt,
        message: classified.message,
      });
    } catch (err: unknown) {
      const classified = classifyRemoteWorkerError(err, cfg.secret);
      lastErrorMessage = classified.message;

      if (classified.retryable && attempt === 0) {
        await sleep(retryDelayMs);
        continue;
      }

      return buildUnavailableResult({
        language: params.language,
        exerciseSlug: params.exerciseSlug,
        targetFile: params.targetFile,
        mode: params.mode,
        startedAt,
        message: classified.message,
      });
    }
  }

  if (!res) {
    return buildUnavailableResult({
      language: params.language,
      exerciseSlug: params.exerciseSlug,
      targetFile: params.targetFile,
      mode: params.mode,
      startedAt,
      message: lastErrorMessage,
    });
  }

  const payload = (await res.json()) as Partial<ExerciseExecutionResult> & {
    ok?: boolean;
    error?: string;
    stdout?: string;
    stderr?: string;
    exitCode?: number | null;
    durationMs?: number | null;
    timedOut?: boolean;
    spawnError?: string;
    phase?: string;
  };

  if (payload.status && payload.summary && Array.isArray(payload.tests)) {
    return {
      ...(payload as ExerciseExecutionResult),
      runtimeMode: "remote-worker",
    };
  }

  const cleanStderr = sanitizeRunnerStderr(
    payload.stderr ?? payload.error ?? (payload.ok === false ? "Remote execution failed." : "")
  );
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
