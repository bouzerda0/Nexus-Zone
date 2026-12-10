import {
  syncOnce,
  createPlaywrightHandle,
  loadWorkerConfigForServer,
  type PlaywrightBrowserHandle,
  type WorkerConfig,
} from "../../scripts/sync-map.js";
import { syncCampusSeats } from "./nexus-map.js";

const SYNC_INTERVAL_MS = 15_000;

let started = false;
let cycleInFlight = false;
let timer: NodeJS.Timeout | null = null;
let playwrightHandle: PlaywrightBrowserHandle | null = null;
let shutdownRegistered = false;

export function isBuiltinSyncEnabled(): boolean {
  if (process.env.VERCEL) return false;
  return process.env.ENABLE_BUILTIN_SYNC === "true";
}

export function isBuiltinSyncRunning(): boolean {
  return started;
}

export async function startBuiltinMapSync(): Promise<void> {
  if (started || !isBuiltinSyncEnabled()) return;

  let config: WorkerConfig;
  try {
    config = loadWorkerConfigForServer({ allowMissingPushSecret: true });
  } catch (err) {
    console.warn(
      "[map:sync:builtin] Built-in sync paused (missing Zone01 credentials/cookie — server will stay online):",
      err instanceof Error ? err.message : err
    );
    return;
  }

  started = true;
  console.log(
    `[map:sync:builtin] Starting built-in sync worker | mode=${config.mode} | interval=${
      SYNC_INTERVAL_MS / 1000
    }s | target=in-process`
  );

  const ensurePlaywrightReady = async () => {
    if (config.mode !== "playwright" || playwrightHandle) return;
    try {
      playwrightHandle = await createPlaywrightHandle(config);
      console.log("[map:sync:builtin] Playwright browser session ready.");
    } catch (err) {
      console.warn(
        "[map:sync:builtin] Playwright startup warning (will retry next interval):",
        err instanceof Error ? err.message : err
      );
      playwrightHandle = null;
    }
  };

  await ensurePlaywrightReady();

  const runCycle = async () => {
    if (!started || cycleInFlight) return;
    cycleInFlight = true;
    try {
      if (config.mode === "playwright" && !playwrightHandle) {
        await ensurePlaywrightReady();
        if (!playwrightHandle) {
          return;
        }
      }

      await syncOnce(config, playwrightHandle, {
        onSeatsFetched: async ({ seats, buildingScope }) =>
          syncCampusSeats(seats, buildingScope),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn("[map:sync:builtin] Cycle warning (will retry next interval):", msg);

      // Reset Playwright browser handle if the browser/page/context closed unexpectedly
      if (
        playwrightHandle &&
        /closed|crashed|browser|target page|disposed/i.test(msg)
      ) {
        const stale = playwrightHandle;
        playwrightHandle = null;
        await stale.close().catch(() => undefined);
      }
    } finally {
      cycleInFlight = false;
    }
  };

  void runCycle();
  timer = setInterval(() => void runCycle(), SYNC_INTERVAL_MS);

  if (!shutdownRegistered) {
    shutdownRegistered = true;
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
}
