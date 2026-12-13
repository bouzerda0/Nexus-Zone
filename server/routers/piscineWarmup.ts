import type { Context } from "hono";
import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { getRemoteRunnerUrl } from "../lib/piscine-runner/remote-worker.js";

const WARMUP_TIMEOUT_MS = 3_500;

/**
 * Pings the remote execution service so Render Free starts booting while the
 * student is still reading the exercise. The response is intentionally short:
 * a cold Render instance keeps waking even if this request is aborted, and the
 * frontend never blocks on it.
 */
export async function handlePiscineWarmup(
  c: Context<{ Bindings: HttpBindings }>
) {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  c.header("Pragma", "no-cache");

  const runnerUrl = getRemoteRunnerUrl();
  if (!runnerUrl) {
    return c.json(
      { ok: false, warming: false, reason: "Remote runner is not configured." },
      503
    );
  }

  const started = Date.now();
  let reachable = false;
  try {
    const res = await fetch(`${runnerUrl}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(WARMUP_TIMEOUT_MS),
    });
    reachable = res.ok;
  } catch {
    // A cold-start timeout/abort still kicked the instance awake.
  }

  return c.json(
    {
      ok: true,
      warming: !reachable,
      reachable,
      durationMs: Date.now() - started,
    },
    reachable ? 200 : 202
  );
}

export function registerPiscineWarmupRoutes(
  app: Hono<{ Bindings: HttpBindings }>
): void {
  app.get("/api/piscine/warmup", handlePiscineWarmup);
  app.post("/api/piscine/warmup", handlePiscineWarmup);
}
