import {
  syncOnce,
  createPlaywrightHandle,
  loadWorkerConfigForServer,
  type PlaywrightBrowserHandle,
  type WorkerConfig,
} from "../../scripts/sync-map.js";

const SYNC_INTERVAL_MS = 15_000;

let started = false;
let timer: NodeJS.Timeout | null = null;
let playwrightHandle: PlaywrightBrowserHandle | null = null;

export function isBuiltinSyncEnabled(): boolean {
  return process.env.ENABLE_BUILTIN_SYNC === "true";
}

export async function startBuiltinMapSync(): Promise<void> {
  if (started || !isBuiltinSyncEnabled()) return;

  let config: WorkerConfig;
  try {
    config = loadWorkerConfigForServer();
  } catch (err) {
    console.error(
      "[map:sync:builtin] Cannot start, config invalid:",
      err instanceof Error ? err.message : err
    );
    return;
  }

  started = true;
  console.log(
    `[map:sync:builtin] Starting built-in sync worker | interval=${SYNC_INTERVAL_MS / 1000}s | target=${config.nexusSyncUrl}`
  );

  if (config.mode === "playwright") {
    try {
      playwrightHandle = await createPlaywrightHandle(config);
      console.log("[map:sync:builtin] Playwright browser session ready.");
    } catch (err) {
      console.error(
        "[map:sync:builtin] Playwright startup failed; continuing with fetch-only mode:",
        err instanceof Error ? err.message : err
      );
      playwrightHandle = null;
    }
  }

  const runCycle = async () => {
    try {
      await syncOnce(config, playwrightHandle);
    } catch (err) {
      console.error(
        "[map:sync:builtin] Cycle failed:",
        err instanceof Error ? err.message : err
      );
    }
  };

  void runCycle();
  timer = setInterval(() => void runCycle(), SYNC_INTERVAL_MS);

  const shutdown = async () => {
    if (timer) clearInterval(timer);
    timer = null;
    started = false;
    if (playwrightHandle) {
      await playwrightHandle.close().catch(() => undefined);
      playwrightHandle = null;
    }
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
