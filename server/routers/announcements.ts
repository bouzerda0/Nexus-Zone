import { Hono, type Context } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  listAnnouncementsFromDb,
  resetDiscordSyncThrottleForTesting,
  syncDiscordAnnouncements,
} from "../lib/discord-announcements.js";

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  c.header("Pragma", "no-cache");
}

export async function handleGetAnnouncements(c: Context) {
  applyNoStoreHeaders(c);

  // Opportunistic throttled sync (max once per 60s across ALL concurrent
  // visitors — the in-process guard means Discord is never rate-limited).
  const syncOutcome = await syncDiscordAnnouncements();

  try {
    const { announcements, lastSyncedAt } = await listAnnouncementsFromDb();
    return c.json(
      {
        ok: true,
        announcements,
        lastSyncedAt,
        sync: syncOutcome.ok ? syncOutcome.reason : "skipped",
      },
      200
    );
  } catch (err) {
    console.error("[Announcements] Failed to load feed:", err);
    return c.json(
      { ok: false, message: "Unable to load announcements." },
      503
    );
  }
}

export async function handlePostAnnouncementsSync(c: Context) {
  applyNoStoreHeaders(c);

  const outcome = await syncDiscordAnnouncements({ force: true });
  if (!outcome.ok) {
    return c.json(
      { ok: false, reason: outcome.reason, message: outcome.message },
      outcome.reason === "missing_token" ? 500 : 502
    );
  }

  try {
    const { announcements } = await listAnnouncementsFromDb();
    return c.json(
      { ok: true, syncedCount: outcome.syncedCount, announcements },
      200
    );
  } catch (err) {
    console.error("[Announcements] Failed to load feed after sync:", err);
    return c.json({ ok: false, message: "Unable to load announcements." }, 503);
  }
}

// Exposed for test cleanup without leaking production behavior
export function resetAnnouncementsRouteStateForTesting(): void {
  resetDiscordSyncThrottleForTesting();
}

export function registerAnnouncementsHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>
): void {
  app.get("/api/announcements", handleGetAnnouncements);
  app.post("/api/announcements/sync", handlePostAnnouncementsSync);
}
