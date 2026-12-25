import type { Context } from "hono";
import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { invalidateRuntimeProbeCache } from "../lib/piscine-runner/engine.js";
import {
  classifyRemoteWorkerError,
  classifyRemoteWorkerHttpStatus,
  getRemoteRunnerProbeTarget,
  getRemoteWarmupTimeoutMs,
} from "../lib/piscine-runner/remote-worker.js";

/**
 * Pings the remote execution service so a sleeping instance starts booting
 * while the student reads the exercise. Sends configured auth headers for
 * workers that protect /health and never leaks credentials in responses.
 */
export async function handlePiscineWarmup(
  c: Context<{ Bindings: HttpBindings }>
) {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  c.header("Pragma", "no-cache");

  const target = getRemoteRunnerProbeTarget();
  if (!target.url) {
    return c.json(
      {
        ok: false,
        warming: false,
        reachable: false,
        errorCategory: "config",
        reason: target.error,
      },
      503
    );
  }

  const started = Date.now();
  let reachable = false;
  let warming = false;
  let errorCategory: string | null = null;
  let reason: string | null = null;

  try {
    const res = await fetch(`${target.url}/health`, {
      method: "GET",
      headers: target.headers,
      signal: AbortSignal.timeout(getRemoteWarmupTimeoutMs()),
    });
    if (res.ok) {
      reachable = true;
      invalidateRuntimeProbeCache();
    } else {
      const classified = classifyRemoteWorkerHttpStatus(res.status);
      errorCategory = classified.category;
      reason = classified.message;
      warming = classified.retryable;
    }
  } catch (err: unknown) {
    const classified = classifyRemoteWorkerError(err);
    errorCategory = classified.category;
    reason = classified.message;
    warming = classified.retryable;
  }

  const statusCode = reachable ? 200 : errorCategory === "auth" ? 502 : 202;
  return c.json(
    {
      ok: errorCategory !== "auth",
      warming,
      reachable,
      durationMs: Date.now() - started,
      ...(errorCategory ? { errorCategory, reason } : {}),
    },
    statusCode
  );
}

export function registerPiscineWarmupRoutes(
  app: Hono<{ Bindings: HttpBindings }>
): void {
  app.get("/api/piscine/warmup", handlePiscineWarmup);
  app.post("/api/piscine/warmup", handlePiscineWarmup);
}
