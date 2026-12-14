import { desc, eq, inArray } from "drizzle-orm";
import {
  announcements,
  announcementsMeta,
  systemConfig,
  type AnnouncementAttachment,
  type AnnouncementEmbed,
} from "../../db/schema.js";
import { env } from "./env.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { insertAnnouncementNotificationsIdempotent } from "./audit-notifications.js";

export const DEFAULT_DISCORD_CHANNEL_ID = "1581790832657305824";
export const DISCORD_API_BASE = "https://discord.com/api/v10";
export const ANNOUNCEMENT_SYNC_THROTTLE_MS = 60_000;
export const DEFAULT_ANNOUNCEMENTS_LIMIT = 25;

export interface AnnouncementDto {
  id: number;
  discordMessageId: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  attachments: AnnouncementAttachment[];
  embeds: AnnouncementEmbed[];
  publishedAt: string;
  createdAt: string;
}

export interface DiscordRawAttachment {
  url?: string | null;
  proxy_url?: string | null;
  filename?: string | null;
  content_type?: string | null;
}

export interface DiscordRawEmbed {
  title?: string | null;
  description?: string | null;
  url?: string | null;
  image?: { url?: string | null; proxy_url?: string | null } | null;
  thumbnail?: { url?: string | null; proxy_url?: string | null } | null;
}

export interface DiscordRawMessageSnapshot {
  message?: {
    content?: string | null;
    attachments?: DiscordRawAttachment[] | null;
    embeds?: DiscordRawEmbed[] | null;
  } | null;
}

export interface DiscordRawMessage {
  id?: string | null;
  type?: number | null;
  content?: string | null;
  timestamp?: string | null;
  webhook_id?: string | null;
  author?: {
    id?: string | null;
    username?: string | null;
    global_name?: string | null;
    avatar?: string | null;
  } | null;
  attachments?: DiscordRawAttachment[] | null;
  embeds?: DiscordRawEmbed[] | null;
  message_snapshots?: DiscordRawMessageSnapshot[] | null;
}

export interface SyncDiscordAnnouncementsResult {
  ok: boolean;
  throttled: boolean;
  skipped: boolean;
  reason?: string;
  rateLimited?: boolean;
  retryAfterMs?: number;
  syncedCount: number;
  newlyInsertedCount: number;
  lastSyncedAt: string | null;
  error?: string;
}

let memoryNextId = 1;
const memoryAnnouncements = new Map<string, AnnouncementDto>();
let memoryLastSyncedAtMs = 0;
let rateLimitedUntilMs = 0;
let inFlightSyncPromise: Promise<SyncDiscordAnnouncementsResult> | null = null;

export function resetAnnouncementsMemoryStateForTesting(): void {
  memoryNextId = 1;
  memoryAnnouncements.clear();
  memoryLastSyncedAtMs = 0;
  rateLimitedUntilMs = 0;
  inFlightSyncPromise = null;
  systemConfigCache = null;
}

function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

const DISCORD_CONFIG_KEYS = ["DISCORD_BOT_TOKEN", "DISCORD_CHANNEL_ID"] as const;
const SYSTEM_CONFIG_CACHE_TTL_MS = 60_000;

interface SystemConfigCacheEntry {
  values: Map<string, string>;
  expiresAt: number;
}

let systemConfigCache: SystemConfigCacheEntry | null = null;

/**
 * Reads Discord credentials from the `system_config` key-value table, caching
 * successful reads for a minute so routine feed requests do not hit the
 * database unnecessarily. Missing values and read failures resolve to an
 * empty map so credential resolution can fall back gracefully.
 */
async function loadSystemConfig(keys: readonly string[]): Promise<Map<string, string>> {
  const values = new Map<string, string>();
  if (keys.length === 0) return values;

  const now = Date.now();
  if (systemConfigCache && systemConfigCache.expiresAt > now) {
    for (const key of keys) {
      const cached = systemConfigCache.values.get(key);
      if (cached) values.set(key, cached);
    }
    return values;
  }

  if (!hasRealDatabase()) return values;

  try {
    await ensureStartupSchema();
    const db = getDb();
    const rows = await db
      .select({ key: systemConfig.key, value: systemConfig.value })
      .from(systemConfig)
      .where(inArray(systemConfig.key, [...keys]));

    for (const row of rows) {
      const value = row.value?.trim();
      if (value) values.set(row.key, value);
    }

    systemConfigCache = {
      values: new Map(values),
      expiresAt: now + SYSTEM_CONFIG_CACHE_TTL_MS,
    };
  } catch (err) {
    console.warn(
      "[DiscordAnnouncements] Unable to read credentials from system_config:",
      err instanceof Error ? err.message : err
    );
  }

  return values;
}

export interface DiscordCredentials {
  botToken: string;
  channelId: string;
  botTokenSource: "override" | "env" | "system_config" | "missing";
  channelIdSource: "override" | "env" | "system_config" | "default";
}

/**
 * Resolves Discord credentials with explicit overrides first, then the
 * `system_config` table in PostgreSQL, then host environment variables, and
 * finally the default announcements channel. This lets production read
 * credentials from the database without Vercel dashboard access, while DB
 * values take precedence over stale env vars.
 */
export async function resolveDiscordCredentials(overrides?: {
  botTokenOverride?: string;
  channelIdOverride?: string;
}): Promise<DiscordCredentials> {
  const envBotToken = process.env.DISCORD_BOT_TOKEN?.trim() ?? "";
  const envChannelId = process.env.DISCORD_CHANNEL_ID?.trim() ?? "";
  const hasBotTokenOverride = overrides?.botTokenOverride !== undefined;
  const overrideBotToken = overrides?.botTokenOverride?.trim() ?? "";
  const overrideChannelId = overrides?.channelIdOverride?.trim() ?? "";

  let botToken = "";
  let channelId = "";
  let botTokenSource: DiscordCredentials["botTokenSource"] = "missing";
  let channelIdSource: DiscordCredentials["channelIdSource"] = "default";

  if (hasBotTokenOverride) {
    botToken = overrideBotToken;
    botTokenSource = overrideBotToken ? "override" : "missing";
  }

  if (overrideChannelId) {
    channelId = overrideChannelId;
    channelIdSource = "override";
  }

  const needsBotToken = !hasBotTokenOverride;
  const needsChannelId = !overrideChannelId;

  if (needsBotToken || needsChannelId) {
    const stored = await loadSystemConfig(DISCORD_CONFIG_KEYS);

    if (needsBotToken) {
      const storedToken = stored.get("DISCORD_BOT_TOKEN") ?? "";
      if (storedToken) {
        botToken = storedToken;
        botTokenSource = "system_config";
      } else if (envBotToken) {
        botToken = envBotToken;
        botTokenSource = "env";
      }
    }

    if (needsChannelId) {
      const storedChannelId = stored.get("DISCORD_CHANNEL_ID") ?? "";
      if (storedChannelId) {
        channelId = storedChannelId;
        channelIdSource = "system_config";
      } else if (envChannelId) {
        channelId = envChannelId;
        channelIdSource = "env";
      }
    }
  }

  return {
    botToken,
    channelId: channelId || DEFAULT_DISCORD_CHANNEL_ID,
    botTokenSource,
    channelIdSource,
  };
}

export function sanitizeDiscordHttpUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeDiscordAuthorName(
  rawName: string | null | undefined
): string {
  const trimmed = (rawName ?? "").trim();
  if (!trimmed) return "Zone01 Announcements";

  // Remove trailing webhook badges like "[Webhook]" or "(Webhook)"
  let cleaned = trimmed
    .replace(/\s*(?:\[\s*webhook\s*\]|\(\s*webhook\s*\))\s*$/i, "")
    .replace(/\s+webhook$/i, "")
    .trim();

  // Strip followed-channel suffix like "Zone01 Oujda #announcements" -> "Zone01 Oujda"
  const hashMatch = cleaned.match(/^(.+?)\s+#[a-z0-9_-]{2,}$/i);
  if (hashMatch?.[1]?.trim()) {
    cleaned = hashMatch[1].trim();
  } else if (/^#[a-z0-9_-]+$/i.test(cleaned)) {
    return "Zone01 Announcements";
  }

  return cleaned || "Zone01 Announcements";
}

export function buildDiscordAvatarUrl(
  author: DiscordRawMessage["author"]
): string | null {
  const id = author?.id?.trim();
  const avatar = author?.avatar?.trim();
  if (!id || !avatar) return null;
  if (!/^\d{5,32}$/.test(id) || !/^[a-zA-Z0-9_-]{4,128}$/.test(avatar)) {
    return null;
  }
  const ext = avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${id}/${avatar}.${ext}?size=128`;
}

function normalizeDiscordTimestampTokens(text: string): string {
  // Replace Discord dynamic timestamps <t:1700000000:R> with readable UTC date/time
  return text.replace(/<t:(\d{9,12})(?::[tTdDfFR])?>/g, (_match, unixStr) => {
    const sec = Number(unixStr);
    if (!Number.isFinite(sec)) return "";
    const date = new Date(sec * 1000);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  });
}

export interface NormalizedAnnouncementInput {
  discordMessageId: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  attachments: AnnouncementAttachment[];
  embeds: AnnouncementEmbed[];
  publishedAt: Date;
}

export function normalizeDiscordMessage(
  raw: DiscordRawMessage | null | undefined
): NormalizedAnnouncementInput | null {
  if (!raw || typeof raw.id !== "string" || !/^\d+$/.test(raw.id.trim())) {
    return null;
  }

  const snapshotMsg = Array.isArray(raw.message_snapshots)
    ? raw.message_snapshots[0]?.message
    : undefined;

  const rawContent =
    (typeof raw.content === "string" && raw.content.trim()
      ? raw.content
      : typeof snapshotMsg?.content === "string"
      ? snapshotMsg.content
      : "") || "";
  const content = normalizeDiscordTimestampTokens(rawContent).trim();

  const rawAttachments =
    Array.isArray(raw.attachments) && raw.attachments.length > 0
      ? raw.attachments
      : Array.isArray(snapshotMsg?.attachments)
      ? snapshotMsg.attachments
      : [];

  const attachments: AnnouncementAttachment[] = [];
  for (const att of rawAttachments) {
    const safeUrl = sanitizeDiscordHttpUrl(att?.url || att?.proxy_url);
    if (!safeUrl) continue;
    attachments.push({
      url: safeUrl,
      filename: (att?.filename || "attachment").trim().slice(0, 200),
      contentType:
        typeof att?.content_type === "string" && att.content_type.trim()
          ? att.content_type.trim()
          : null,
    });
  }

  const rawEmbeds =
    Array.isArray(raw.embeds) && raw.embeds.length > 0
      ? raw.embeds
      : Array.isArray(snapshotMsg?.embeds)
      ? snapshotMsg.embeds
      : [];

  const embeds: AnnouncementEmbed[] = [];
  for (const emb of rawEmbeds) {
    const title =
      typeof emb?.title === "string" && emb.title.trim()
        ? emb.title.trim()
        : null;
    const description =
      typeof emb?.description === "string" && emb.description.trim()
        ? normalizeDiscordTimestampTokens(emb.description.trim())
        : null;
    const url = sanitizeDiscordHttpUrl(emb?.url);
    const imageUrl = sanitizeDiscordHttpUrl(
      emb?.image?.url ||
        emb?.image?.proxy_url ||
        emb?.thumbnail?.url ||
        emb?.thumbnail?.proxy_url
    );
    if (!title && !description && !url && !imageUrl) continue;
    embeds.push({ title, description, url, imageUrl });
  }

  // Skip pure system/empty messages that contain zero visible content
  if (!content && attachments.length === 0 && embeds.length === 0) {
    return null;
  }

  const rawAuthor = raw.author?.global_name || raw.author?.username;
  const authorName = normalizeDiscordAuthorName(rawAuthor);
  const authorAvatar = buildDiscordAvatarUrl(raw.author);

  const parsedTs = raw.timestamp ? Date.parse(raw.timestamp) : NaN;
  const publishedAt = Number.isFinite(parsedTs)
    ? new Date(parsedTs)
    : new Date();

  return {
    discordMessageId: raw.id.trim(),
    authorName,
    authorAvatar,
    content,
    attachments,
    embeds,
    publishedAt,
  };
}

export function formatAnnouncementNotificationPreview(
  item: NormalizedAnnouncementInput
): string {
  const rawText =
    item.content ||
    item.embeds.find((e) => e.title || e.description)?.title ||
    item.embeds.find((e) => e.description)?.description ||
    (item.attachments.length > 0
      ? `Shared ${item.attachments[0].filename}`
      : "New campus announcement posted.");

  const singleLine = rawText
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const clipped =
    singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
  return `${item.authorName}: ${clipped}`;
}

export async function fetchDiscordChannelMessages(params: {
  botToken: string;
  channelId: string;
  fetchImpl?: typeof fetch;
  limit?: number;
}): Promise<
  | { ok: true; messages: DiscordRawMessage[] }
  | {
      ok: false;
      rateLimited: boolean;
      retryAfterMs?: number;
      error: string;
    }
> {
  const cleanChannelId = params.channelId.trim();
  if (!/^\d{5,32}$/.test(cleanChannelId)) {
    return {
      ok: false,
      rateLimited: false,
      error: "Invalid Discord channel ID.",
    };
  }

  const limit = Math.min(Math.max(1, params.limit ?? 25), 50);
  const url = `${DISCORD_API_BASE}/channels/${cleanChannelId}/messages?limit=${limit}`;
  const fetchFn = params.fetchImpl ?? globalThis.fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);

  try {
    const res = await fetchFn(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Authorization: `Bot ${params.botToken}`,
        "User-Agent": "NexusZone/1.0",
      },
    });

    if (res.status === 429) {
      let retryAfterSec = Number(res.headers.get("retry-after") || "0");
      try {
        const body = (await res.json()) as { retry_after?: number };
        if (typeof body?.retry_after === "number" && body.retry_after > 0) {
          retryAfterSec = body.retry_after;
        }
      } catch {
        // Ignore parse failures on rate-limit body
      }
      const retryAfterMs = Math.max(
        5_000,
        Math.ceil((Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec : 60) * 1000)
      );
      return {
        ok: false,
        rateLimited: true,
        retryAfterMs,
        error: "Discord API rate limit reached. Retrying shortly.",
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        rateLimited: false,
        error: "Discord bot token lacks permission to read this channel.",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        rateLimited: false,
        error: `Discord API returned HTTP ${res.status}.`,
      };
    }

    const payload = (await res.json()) as unknown;
    if (!Array.isArray(payload)) {
      return {
        ok: false,
        rateLimited: false,
        error: "Unexpected Discord API response format.",
      };
    }

    return {
      ok: true,
      messages: payload as DiscordRawMessage[],
    };
  } catch (err) {
    return {
      ok: false,
      rateLimited: false,
      error:
        err instanceof Error ? err.message : "Unable to reach Discord API.",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getLastSyncedAtMs(): Promise<number> {
  if (!hasRealDatabase()) {
    return memoryLastSyncedAtMs;
  }
  try {
    await ensureStartupSchema();
    const db = getDb();
    const [meta] = await db
      .select({ lastSyncedAt: announcementsMeta.lastSyncedAt })
      .from(announcementsMeta)
      .where(eq(announcementsMeta.id, 1))
      .limit(1);
    const dbMs = meta?.lastSyncedAt ? meta.lastSyncedAt.getTime() : 0;
    return Math.max(memoryLastSyncedAtMs, dbMs);
  } catch {
    return memoryLastSyncedAtMs;
  }
}

async function setLastSyncedAtMs(syncedAtMs: number): Promise<void> {
  memoryLastSyncedAtMs = syncedAtMs;
  if (!hasRealDatabase()) return;
  try {
    const db = getDb();
    const syncedDate = new Date(syncedAtMs);
    await db
      .insert(announcementsMeta)
      .values({ id: 1, lastSyncedAt: syncedDate })
      .onConflictDoUpdate({
        target: announcementsMeta.id,
        set: { lastSyncedAt: syncedDate },
      });
  } catch {
    // Non-fatal: in-memory timestamp still protects this instance
  }
}

async function upsertNormalizedAnnouncements(
  items: NormalizedAnnouncementInput[]
): Promise<NormalizedAnnouncementInput[]> {
  if (items.length === 0) return [];

  if (!hasRealDatabase()) {
    const newlyInserted: NormalizedAnnouncementInput[] = [];
    for (const item of items) {
      const existing = memoryAnnouncements.get(item.discordMessageId);
      if (!existing) {
        newlyInserted.push(item);
      }
      memoryAnnouncements.set(item.discordMessageId, {
        id: existing ? existing.id : memoryNextId++,
        discordMessageId: item.discordMessageId,
        authorName: item.authorName,
        authorAvatar: item.authorAvatar,
        content: item.content,
        attachments: item.attachments,
        embeds: item.embeds,
        publishedAt: item.publishedAt.toISOString(),
        createdAt: existing ? existing.createdAt : new Date().toISOString(),
      });
    }
    return newlyInserted;
  }

  await ensureStartupSchema();
  const db = getDb();
  const messageIds = items.map((i) => i.discordMessageId);
  const existingRows = await db
    .select({ discordMessageId: announcements.discordMessageId })
    .from(announcements)
    .where(inArray(announcements.discordMessageId, messageIds));

  const existingSet = new Set(existingRows.map((r) => r.discordMessageId));
  const newlyInserted = items.filter(
    (item) => !existingSet.has(item.discordMessageId)
  );

  for (const item of items) {
    await db
      .insert(announcements)
      .values({
        discordMessageId: item.discordMessageId,
        authorName: item.authorName,
        authorAvatar: item.authorAvatar,
        content: item.content,
        attachments: item.attachments,
        embeds: item.embeds,
        publishedAt: item.publishedAt,
      })
      .onConflictDoUpdate({
        target: announcements.discordMessageId,
        set: {
          authorName: item.authorName,
          authorAvatar: item.authorAvatar,
          content: item.content,
          attachments: item.attachments,
          embeds: item.embeds,
          publishedAt: item.publishedAt,
        },
      });
  }

  return newlyInserted;
}

export async function syncDiscordAnnouncements(options?: {
  force?: boolean;
  fetchImpl?: typeof fetch;
  botTokenOverride?: string;
  channelIdOverride?: string;
  nowMs?: number;
}): Promise<SyncDiscordAnnouncementsResult> {
  if (inFlightSyncPromise && !options?.fetchImpl) {
    return inFlightSyncPromise;
  }

  const run = async (): Promise<SyncDiscordAnnouncementsResult> => {
    const nowMs = options?.nowMs ?? Date.now();
    const lastSyncMs = await getLastSyncedAtMs();
    const lastSyncedAtIso =
      lastSyncMs > 0 ? new Date(lastSyncMs).toISOString() : null;

    if (rateLimitedUntilMs > nowMs) {
      return {
        ok: false,
        throttled: true,
        skipped: true,
        rateLimited: true,
        retryAfterMs: rateLimitedUntilMs - nowMs,
        syncedCount: 0,
        newlyInsertedCount: 0,
        lastSyncedAt: lastSyncedAtIso,
        error: "Discord API rate limit cooldown active.",
      };
    }

    if (
      !options?.force &&
      lastSyncMs > 0 &&
      nowMs - lastSyncMs < ANNOUNCEMENT_SYNC_THROTTLE_MS
    ) {
      return {
        ok: true,
        throttled: true,
        skipped: false,
        syncedCount: 0,
        newlyInsertedCount: 0,
        lastSyncedAt: lastSyncedAtIso,
      };
    }

    const { botToken, channelId } = await resolveDiscordCredentials({
      botTokenOverride: options?.botTokenOverride,
      channelIdOverride: options?.channelIdOverride,
    });

    if (!botToken) {
      return {
        ok: true,
        throttled: false,
        skipped: true,
        reason: "missing_bot_token",
        syncedCount: 0,
        newlyInsertedCount: 0,
        lastSyncedAt: lastSyncedAtIso,
      };
    }

    const fetched = await fetchDiscordChannelMessages({
      botToken,
      channelId,
      fetchImpl: options?.fetchImpl,
      limit: DEFAULT_ANNOUNCEMENTS_LIMIT,
    });

    if (!fetched.ok) {
      if (fetched.rateLimited) {
        rateLimitedUntilMs = nowMs + (fetched.retryAfterMs ?? 60_000);
      }
      console.warn("[DiscordAnnouncements] Sync warning:", fetched.error);
      return {
        ok: false,
        throttled: false,
        skipped: false,
        rateLimited: fetched.rateLimited,
        retryAfterMs: fetched.retryAfterMs,
        syncedCount: 0,
        newlyInsertedCount: 0,
        lastSyncedAt: lastSyncedAtIso,
        error: fetched.error,
      };
    }

    const normalized = fetched.messages
      .map((msg) => normalizeDiscordMessage(msg))
      .filter((item): item is NormalizedAnnouncementInput => item !== null);

    const newlyInserted = await upsertNormalizedAnnouncements(normalized);
    await setLastSyncedAtMs(nowMs);

    if (newlyInserted.length > 0) {
      await insertAnnouncementNotificationsIdempotent(
        newlyInserted.map((item) => ({
          discordMessageId: item.discordMessageId,
          title: `Announcement · ${item.authorName}`,
          message: formatAnnouncementNotificationPreview(item),
          link: "/hub",
        }))
      );
    }

    return {
      ok: true,
      throttled: false,
      skipped: false,
      syncedCount: normalized.length,
      newlyInsertedCount: newlyInserted.length,
      lastSyncedAt: new Date(nowMs).toISOString(),
    };
  };

  const promise = run().finally(() => {
    if (!options?.fetchImpl) {
      inFlightSyncPromise = null;
    }
  });

  if (!options?.fetchImpl) {
    inFlightSyncPromise = promise;
  }
  return promise;
}

export async function listAnnouncements(options?: {
  limit?: number;
}): Promise<{
  announcements: AnnouncementDto[];
  lastSyncedAt: string | null;
}> {
  const limit = Math.min(
    Math.max(1, options?.limit ?? DEFAULT_ANNOUNCEMENTS_LIMIT),
    50
  );
  const lastSyncMs = await getLastSyncedAtMs();
  const lastSyncedAt =
    lastSyncMs > 0 ? new Date(lastSyncMs).toISOString() : null;

  if (!hasRealDatabase()) {
    const sorted = Array.from(memoryAnnouncements.values())
      .sort((a, b) => {
        const diff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
        return diff !== 0 ? diff : b.id - a.id;
      })
      .slice(0, limit);
    return {
      announcements: sorted,
      lastSyncedAt,
    };
  }

  await ensureStartupSchema();
  const db = getDb();
  const rows = await db
    .select()
    .from(announcements)
    .orderBy(desc(announcements.publishedAt), desc(announcements.id))
    .limit(limit);

  return {
    announcements: rows.map((r) => ({
      id: r.id,
      discordMessageId: r.discordMessageId,
      authorName: r.authorName,
      authorAvatar: sanitizeDiscordHttpUrl(r.authorAvatar),
      content: r.content,
      attachments: Array.isArray(r.attachments) ? r.attachments : [],
      embeds: Array.isArray(r.embeds) ? r.embeds : [],
      publishedAt:
        r.publishedAt instanceof Date
          ? r.publishedAt.toISOString()
          : String(r.publishedAt),
      createdAt:
        r.createdAt instanceof Date
          ? r.createdAt.toISOString()
          : String(r.createdAt),
    })),
    lastSyncedAt,
  };
}
