import type { Context, Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { env } from "../lib/env.js";
import {
  listAnnouncements,
  resolveDiscordCredentials,
  syncDiscordAnnouncements,
} from "../lib/discord-announcements.js";
import { verifyBearerSecret } from "../lib/nexus-map.js";

const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate, max-age=0";
const MIN_MANUAL_SYNC_COOLDOWN_MS = 5_000;

let lastManualSyncRequestMs = 0;

export function resetAnnouncementsRouteStateForTesting(): void {
  lastManualSyncRequestMs = 0;
}

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", NO_STORE_CACHE_CONTROL);
  c.header("Pragma", "no-cache");
}

function isTrustedAnnouncementOrigin(c: Context): boolean {
  const origin = c.req.header("origin");
  if (!origin) return true;
  if (c.req.header("sec-fetch-site") === "same-origin") return true;
  try {
    const parsedOrigin = new URL(origin);
    const requestHost =
      c.req.header("x-forwarded-host") || c.req.header("host") || "";
    if (requestHost && parsedOrigin.host === requestHost) return true;
    const hostname = parsedOrigin.hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0") {
      return true;
    }
    const domainEnv = (process.env.DOMAIN ?? env.domain).replace(/\/$/, "");
    if (domainEnv && parsedOrigin.origin === domainEnv) return true;
    const appUrlEnv = (process.env.APP_URL ?? "").replace(/\/$/, "");
    if (appUrlEnv) {
      if (parsedOrigin.origin === appUrlEnv) return true;
      const sharedSibling = appUrlEnv.replace("://ais-dev-", "://ais-pre-");
      if (parsedOrigin.origin === sharedSibling) return true;
    }
    const sharedAppUrlEnv = (process.env.SHARED_APP_URL ?? "").replace(/\/$/, "");
    if (sharedAppUrlEnv && parsedOrigin.origin === sharedAppUrlEnv) return true;
    if (
      parsedOrigin.origin === "https://www.nexus-01.xyz" ||
      parsedOrigin.origin === "https://nexus-01.xyz"
    ) {
      return true;
    }
    const extraOrigins = (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    return extraOrigins.includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}

export async function handleGetAnnouncements(c: Context) {
  applyNoStoreHeaders(c);

  const syncRes = await syncDiscordAnnouncements({ force: false });
  const listRes = await listAnnouncements();
  const { botToken } = await resolveDiscordCredentials();
  const configured = Boolean(botToken);

  return c.json(
    {
      ok: true,
      announcements: listRes.announcements,
      lastSyncedAt: syncRes.lastSyncedAt ?? listRes.lastSyncedAt,
      configured,
      ...(syncRes.rateLimited ? { rateLimited: true } : {}),
      ...(syncRes.error ? { syncWarning: syncRes.error } : {}),
    },
    200
  );
}

export async function handlePostSyncAnnouncements(c: Context) {
  applyNoStoreHeaders(c);

  if (!isTrustedAnnouncementOrigin(c)) {
    return c.json({ ok: false, error: "Untrusted request origin." }, 403);
  }

  const authHeader = c.req.header("authorization");
  const cronSecret = process.env.CRON_SECRET?.trim() || "";
  const mapSyncSecret = (process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret)?.trim() || "";
  const isCronAuthorized =
    (cronSecret && verifyBearerSecret(authHeader, cronSecret)) ||
    (mapSyncSecret && verifyBearerSecret(authHeader, mapSyncSecret));

  const nowMs = Date.now();
  const withinCooldown =
    !isCronAuthorized &&
    lastManualSyncRequestMs > 0 &&
    nowMs - lastManualSyncRequestMs < MIN_MANUAL_SYNC_COOLDOWN_MS;

  if (withinCooldown) {
    const listRes = await listAnnouncements();
    const { botToken } = await resolveDiscordCredentials();
    return c.json(
      {
        ok: true,
        syncedCount: 0,
        newlyInsertedCount: 0,
        throttled: true,
        announcements: listRes.announcements,
        lastSyncedAt: listRes.lastSyncedAt,
        configured: Boolean(botToken),
      },
      200
    );
  }

  lastManualSyncRequestMs = nowMs;
  const syncRes = await syncDiscordAnnouncements({ force: true });
  const listRes = await listAnnouncements();
  const { botToken } = await resolveDiscordCredentials();
  const configured = Boolean(botToken);

  return c.json(
    {
      ok: true,
      syncedCount: syncRes.syncedCount,
      newlyInsertedCount: syncRes.newlyInsertedCount,
      announcements: listRes.announcements,
      lastSyncedAt: syncRes.lastSyncedAt ?? listRes.lastSyncedAt,
      configured,
      ...(syncRes.rateLimited ? { rateLimited: true } : {}),
      ...(syncRes.error ? { syncWarning: syncRes.error } : {}),
    },
    200
  );
}

export function registerAnnouncementsHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>
): void {
  app.get("/api/announcements", handleGetAnnouncements);
  app.post("/api/announcements/sync", handlePostSyncAnnouncements);
}
