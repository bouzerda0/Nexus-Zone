import { and, desc, eq, inArray, isNull, lte, gte } from "drizzle-orm";
import {
  announcements,
  announcementsMeta,
  announcementSyncRuns,
  hiddenAnnouncements,
  systemConfig,
  type AnnouncementAttachment,
  type AnnouncementEmbed,
} from "../../db/schema.js";
import { env } from "./env.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { insertAnnouncementNotificationsIdempotent } from "./audit-notifications.js";
import { ifMigrated } from "./pg-errors.js";

export const DISCORD_API_BASE = "https://discord.com/api/v10";
export const ANNOUNCEMENT_SYNC_THROTTLE_MS = 60_000;
export const DEFAULT_ANNOUNCEMENTS_LIMIT = 25;

const DISCORD_SNOWFLAKE_RE = /^\d{5,32}$/;
const DISCORD_CROSSPOSTED_FLAG = 1 << 3;
const DISCORD_IS_CROSSPOST_FLAG = 1 << 6;

/** Discord system message types that are never human/staff announcements. */
const DISCORD_SYSTEM_MESSAGE_TYPES = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 20, 22, 23, 24,
  25, 26, 27, 28, 29, 30, 31, 32, 33,
]);

/**
 * Trims and validates a Discord snowflake channel ID. Returns null for empty,
 * padded-only, or obviously malformed non-numeric values.
 */
export function normalizeDiscordChannelId(
  raw: string | null | undefined
): string | null {
  const trimmed = (raw ?? "").trim();
  return DISCORD_SNOWFLAKE_RE.test(trimmed) ? trimmed : null;
}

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
  guild_id?: string | null;
  channel_id?: string | null;
  webhook_id?: string | null;
  flags?: number | null;
  message_reference?: {
    message_id?: string | null;
    channel_id?: string | null;
    guild_id?: string | null;
  } | null;
  author?: {
    id?: string | null;
    username?: string | null;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean | null;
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
  /** Stored announcements whose Discord message was edited since the last sync. */
  updatedCount?: number;
  /** Stored announcements no longer present on Discord; reported, never deleted. */
  removedCount?: number;
  lastSyncedAt: string | null;
  error?: string;
}

let memoryNextId = 1;
const memoryAnnouncements = new Map<string, AnnouncementDto>();
let memoryLastSyncedAtMs = 0;
let rateLimitedUntilMs = 0;
let inFlightSyncPromise: Promise<SyncDiscordAnnouncementsResult> | null = null;
let activeBotToken: string | null = null;
let activeChannelId: string | null = null;
let lastSuccessfulSyncChannelId: string | null = null;

export function resetAnnouncementsMemoryStateForTesting(): void {
  memoryNextId = 1;
  memoryAnnouncements.clear();
  memoryLastSyncedAtMs = 0;
  rateLimitedUntilMs = 0;
  inFlightSyncPromise = null;
  activeBotToken = null;
  activeChannelId = null;
  lastSuccessfulSyncChannelId = null;
  systemConfigCache = null;
}

/**
 * Clears stale caches/cooldowns when the configured channel or bot token
 * changes so switching to a followed channel takes effect immediately.
 */
function applyCredentialChange(botToken: string, channelId: string): void {
  const channelChanged =
    activeChannelId !== null && activeChannelId !== channelId;
  const tokenChanged = activeBotToken !== null && activeBotToken !== botToken;
  if (!channelChanged && !tokenChanged) {
    activeBotToken = botToken;
    activeChannelId = channelId;
    return;
  }

  if (channelChanged) {
    // Do not keep serving the old channel's cached announcements.
    memoryAnnouncements.clear();
    memoryNextId = 1;
    memoryLastSyncedAtMs = 0;
    inFlightSyncPromise = null;
    lastSuccessfulSyncChannelId = null;
  }
  rateLimitedUntilMs = 0;
  systemConfigCache = null;
  activeBotToken = botToken;
  activeChannelId = channelId;
}

export function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

const DISCORD_CONFIG_KEYS = ["DISCORD_BOT_TOKEN", "DISCORD_CHANNEL_ID"] as const;
const SYSTEM_CONFIG_CACHE_TTL_MS = 60_000;

interface SystemConfigCacheEntry {
  cacheKey: string;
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
  const cacheKey = [...keys].sort().join(",");
  if (
    systemConfigCache &&
    systemConfigCache.cacheKey === cacheKey &&
    systemConfigCache.expiresAt > now
  ) {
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
      cacheKey,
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
  channelIdSource: "override" | "env" | "system_config" | "missing";
}

/**
 * Resolves Discord credentials with explicit overrides first, then host
 * environment variables (Vercel/.env), then the `system_config` table in
 * PostgreSQL as a fallback. Host env values take precedence so updating
 * DISCORD_CHANNEL_ID in Vercel immediately switches to the followed channel
 * even if an older ID was stored in the database. No hardcoded channel ID
 * fallback is used.
 */
export async function resolveDiscordCredentials(overrides?: {
  botTokenOverride?: string;
  channelIdOverride?: string;
}): Promise<DiscordCredentials> {
  const hasBotTokenOverride = overrides?.botTokenOverride !== undefined;
  const overrideBotToken = overrides?.botTokenOverride?.trim() ?? "";
  const overrideChannelId = normalizeDiscordChannelId(
    overrides?.channelIdOverride
  );
  const envBotToken = process.env.DISCORD_BOT_TOKEN?.trim() ?? "";
  const envChannelId = normalizeDiscordChannelId(process.env.DISCORD_CHANNEL_ID);

  const needsStoredConfig =
    !hasBotTokenOverride &&
    ((!overrideBotToken && !envBotToken) ||
      (!overrideChannelId && !envChannelId));
  const stored = needsStoredConfig
    ? await loadSystemConfig(DISCORD_CONFIG_KEYS)
    : new Map<string, string>();

  const storedToken = stored.get("DISCORD_BOT_TOKEN")?.trim() ?? "";
  const storedChannelId = normalizeDiscordChannelId(
    stored.get("DISCORD_CHANNEL_ID")
  );

  let botToken = "";
  let botTokenSource: DiscordCredentials["botTokenSource"] = "missing";
  if (hasBotTokenOverride) {
    botToken = overrideBotToken;
    botTokenSource = overrideBotToken ? "override" : "missing";
  } else if (envBotToken) {
    botToken = envBotToken;
    botTokenSource = "env";
  } else if (storedToken) {
    botToken = storedToken;
    botTokenSource = "system_config";
  }

  let channelId = "";
  let channelIdSource: DiscordCredentials["channelIdSource"] = "missing";
  if (overrideChannelId) {
    channelId = overrideChannelId;
    channelIdSource = "override";
  } else if (envChannelId) {
    channelId = envChannelId;
    channelIdSource = "env";
  } else if (storedChannelId) {
    channelId = storedChannelId;
    channelIdSource = "system_config";
  }

  applyCredentialChange(botToken, channelId);

  return {
    botToken,
    channelId,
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
  if (!trimmed || /^webhook$/i.test(trimmed)) return "Zone01 Announcements";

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

/**
 * Detects legitimate announcements delivered by Discord's channel Follow
 * feature (webhook messages with `author.bot === true` and a `webhook_id`) or
 * flagged as crossposts. These MUST NOT be dropped by a generic `author.bot`
 * filter — that is how followed announcements arrive in the target room.
 */
export function isFollowedOrCrosspostedDiscordMessage(
  raw: DiscordRawMessage | null | undefined
): boolean {
  if (!raw) return false;
  if (typeof raw.webhook_id === "string" && raw.webhook_id.trim()) return true;
  const flags = typeof raw.flags === "number" ? raw.flags : 0;
  return (
    (flags & (DISCORD_CROSSPOSTED_FLAG | DISCORD_IS_CROSSPOST_FLAG)) !== 0
  );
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

  const followedCrosspost = isFollowedOrCrosspostedDiscordMessage(raw);

  // Skip Discord system noise (pin notices, joins, boosts, follow adds, etc.).
  // Normal messages, followed-channel webhook crossposts, and replies all use
  // type 0 (or 19 for replies) and are accepted regardless of `author.bot`.
  if (
    !followedCrosspost &&
    typeof raw.type === "number" &&
    DISCORD_SYSTEM_MESSAGE_TYPES.has(raw.type)
  ) {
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

  const rawAuthor = followedCrosspost
    ? raw.author?.username || raw.author?.global_name
    : raw.author?.global_name || raw.author?.username;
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

/**
 * Produces readable fallback text from embeds (title/description) or
 * attachment names when the message has no plain `content` — common for rich
 * announcements and crossposts delivered via followed channels.
 */
export function extractDiscordAnnouncementFallbackText(
  item: NormalizedAnnouncementInput
): string {
  if (item.content) return item.content;

  const embedText = item.embeds
    .map((e) => [e.title, e.description].filter(Boolean).join(" — "))
    .filter(Boolean)
    .join(" · ");
  if (embedText) return embedText;

  if (item.attachments.length > 0) {
    return item.attachments
      .map((att) => `Shared ${att.filename}`)
      .join(", ");
  }

  return "New campus announcement posted.";
}

export function formatAnnouncementNotificationPreview(
  item: NormalizedAnnouncementInput
): string {
  const rawText = extractDiscordAnnouncementFallbackText(item);

  const singleLine = rawText
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const clipped =
    singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
  return `${item.authorName}: ${clipped}`;
}

async function readDiscordErrorBody(
  res: Response
): Promise<{ code?: number; retry_after?: number } | null> {
  try {
    const body = (await res.json()) as unknown;
    if (body && typeof body === "object") {
      return body as { code?: number; retry_after?: number };
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  return null;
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
  const cleanChannelId = normalizeDiscordChannelId(params.channelId);
  if (!cleanChannelId) {
    return {
      ok: false,
      rateLimited: false,
      error: "Invalid Discord channel ID (expected a numeric snowflake).",
    };
  }
  const botToken = params.botToken?.trim() ?? "";
  if (!botToken) {
    return {
      ok: false,
      rateLimited: false,
      error: "Discord bot token is not configured.",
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
        Authorization: `Bot ${botToken}`,
        "User-Agent": "NexusZone/1.0",
      },
    });

    if (res.status === 429) {
      const body = await readDiscordErrorBody(res);
      const retryAfterHeader = Number(res.headers.get("retry-after") || "0");
      const retryAfterSec =
        typeof body?.retry_after === "number" && body.retry_after > 0
          ? body.retry_after
          : Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
          ? retryAfterHeader
          : 60;
      const retryAfterMs = Math.max(
        5_000,
        Math.ceil(retryAfterSec * 1000)
      );
      return {
        ok: false,
        rateLimited: true,
        retryAfterMs,
        error: "Discord API rate limit reached. Retrying shortly.",
      };
    }

    if (res.status === 401) {
      return {
        ok: false,
        rateLimited: false,
        error: "Discord bot token is invalid or revoked (401).",
      };
    }

    if (res.status === 403) {
      const body = await readDiscordErrorBody(res);
      const code = typeof body?.code === "number" ? body.code : null;
      return {
        ok: false,
        rateLimited: false,
        error:
          code === 50001
            ? "Discord bot lacks access to this channel (View Channel permission or bot not in the server)."
            : code === 50013
            ? "Discord bot lacks Read Message History permission on this channel."
            : "Discord bot lacks permission to read this channel (403).",
      };
    }

    if (res.status === 404) {
      return {
        ok: false,
        rateLimited: false,
        error: "Discord channel ID not found (wrong ID or deleted channel).",
      };
    }

    if (res.status >= 500) {
      return {
        ok: false,
        rateLimited: false,
        error: `Discord API is temporarily unavailable (HTTP ${res.status}).`,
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
    // Never surface raw fetch errors (which may include request headers/URLs).
    const timedOut = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      rateLimited: false,
      error: timedOut
        ? "Discord API request timed out."
        : "Unable to reach Discord API.",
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
): Promise<{ inserted: NormalizedAnnouncementInput[]; updatedCount: number }> {
  if (items.length === 0) return { inserted: [], updatedCount: 0 };

  if (!hasRealDatabase()) {
    const newlyInserted: NormalizedAnnouncementInput[] = [];
    let updatedCount = 0;
    for (const item of items) {
      const existing = memoryAnnouncements.get(item.discordMessageId);
      if (!existing) {
        newlyInserted.push(item);
      } else if (existing.content !== item.content) {
        updatedCount++;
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
    return { inserted: newlyInserted, updatedCount };
  }

  await ensureStartupSchema();
  const db = getDb();
  const messageIds = items.map((i) => i.discordMessageId);
  const existingRows = await db
    .select({
      discordMessageId: announcements.discordMessageId,
      content: announcements.content,
    })
    .from(announcements)
    .where(inArray(announcements.discordMessageId, messageIds));

  const existingSet = new Map(existingRows.map((r) => [r.discordMessageId, r.content]));
  const updatedCount = items.filter(
    (item) =>
      existingSet.has(item.discordMessageId) &&
      existingSet.get(item.discordMessageId) !== item.content
  ).length;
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

  return { inserted: newlyInserted, updatedCount };
}

/** Stored messages inside the fetched time window that Discord no longer returns. */
async function countRemovedFromDiscord(
  fetchedIds: string[],
  items: NormalizedAnnouncementInput[]
): Promise<number> {
  if (!hasRealDatabase() || items.length === 0) return 0;
  const times = items.map((item) => item.publishedAt.getTime());
  const rows = await getDb()
    .select({ id: announcements.discordMessageId })
    .from(announcements)
    .where(
      and(
        gte(announcements.publishedAt, new Date(Math.min(...times))),
        lte(announcements.publishedAt, new Date(Math.max(...times)))
      )
    );
  const present = new Set(fetchedIds);
  return rows.filter((row) => !present.has(row.id)).length;
}

export function getDiscordRetryAfterMs(nowMs = Date.now()): number {
  return Math.max(0, rateLimitedUntilMs - nowMs);
}

/** Logs a sync that did something notable; routine no-op refreshes are skipped. */
async function recordSyncRun(
  trigger: "admin" | "auto",
  startedMs: number,
  result: SyncDiscordAnnouncementsResult
): Promise<void> {
  if (!hasRealDatabase()) return;
  const notable = result.newlyInsertedCount > 0 || (result.updatedCount ?? 0) > 0;
  const freshFailure = Boolean(result.error) && !result.throttled && !result.skipped;
  if (trigger === "auto" && !notable && !freshFailure) return;
  try {
    await getDb().insert(announcementSyncRuns).values({
      trigger,
      ok: result.ok && !result.error,
      durationMs: Date.now() - startedMs,
      fetched: result.syncedCount,
      inserted: result.newlyInsertedCount,
      updated: result.updatedCount ?? 0,
      removed: result.removedCount ?? 0,
      retryAfterMs: result.retryAfterMs ?? null,
      message: result.error ?? null,
    });
  } catch {
    // Sync history is best-effort.
  }
}

export async function syncDiscordAnnouncements(
  options?: SyncDiscordAnnouncementsOptions
): Promise<SyncDiscordAnnouncementsResult> {
  const startedMs = Date.now();
  const joined = inFlightSyncPromise !== null && !options?.fetchImpl;
  const result = await runDiscordSync(options);
  if (!joined && !options?.fetchImpl) {
    await recordSyncRun(options?.trigger ?? "auto", startedMs, result);
  }
  return result;
}

export interface SyncDiscordAnnouncementsOptions {
  trigger?: "admin" | "auto";
  force?: boolean;
  fetchImpl?: typeof fetch;
  botTokenOverride?: string;
  channelIdOverride?: string;
  nowMs?: number;
}

async function runDiscordSync(
  options?: SyncDiscordAnnouncementsOptions
): Promise<SyncDiscordAnnouncementsResult> {
  if (inFlightSyncPromise && !options?.fetchImpl) {
    return inFlightSyncPromise;
  }

  const run = async (): Promise<SyncDiscordAnnouncementsResult> => {
    const nowMs = options?.nowMs ?? Date.now();
    const { botToken, channelId } = await resolveDiscordCredentials({
      botTokenOverride: options?.botTokenOverride,
      channelIdOverride: options?.channelIdOverride,
    });

    // When the configured channel changes, bypass any previous 60s throttle so
    // the new followed channel is fetched right away.
    const channelSwitched =
      lastSuccessfulSyncChannelId !== null &&
      lastSuccessfulSyncChannelId !== channelId;
    const lastSyncMs = channelSwitched ? 0 : await getLastSyncedAtMs();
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

    if (!botToken) {
      return {
        ok: true,
        throttled: false,
        skipped: true,
        reason: "missing_bot_token",
        error: "Discord bot token is not configured; set DISCORD_BOT_TOKEN.",
        syncedCount: 0,
        newlyInsertedCount: 0,
        lastSyncedAt: lastSyncedAtIso,
      };
    }

    if (!channelId) {
      return {
        ok: true,
        throttled: false,
        skipped: true,
        reason: "missing_channel_id",
        error:
          "Discord channel ID is missing or invalid; set DISCORD_CHANNEL_ID to the linked/followed announcements channel.",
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

    const { inserted: newlyInserted, updatedCount } =
      await upsertNormalizedAnnouncements(normalized);
    const removedCount = await countRemovedFromDiscord(
      fetched.messages.flatMap((msg) => (msg.id ? [msg.id.trim()] : [])),
      normalized
    );
    await setLastSyncedAtMs(nowMs);
    lastSuccessfulSyncChannelId = channelId;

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
      updatedCount,
      removedCount,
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
  const newest = [desc(announcements.publishedAt), desc(announcements.id)];
  const visible = await ifMigrated(
    db
      .select({ row: announcements })
      .from(announcements)
      .leftJoin(
        hiddenAnnouncements,
        eq(hiddenAnnouncements.discordMessageId, announcements.discordMessageId)
      )
      .where(isNull(hiddenAnnouncements.discordMessageId))
      .orderBy(...newest)
      .limit(limit),
    null
  );
  const rows = visible
    ? visible.map(({ row }) => row)
    : await db.select().from(announcements).orderBy(...newest).limit(limit);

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
