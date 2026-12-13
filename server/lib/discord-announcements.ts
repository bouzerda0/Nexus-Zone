import { desc, sql } from "drizzle-orm";
import { getDb, ensureStartupSchema } from "../queries/connection.js";
import { env } from "./env.js";
import { announcements, notifications } from "../../db/schema.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";
const DEFAULT_CHANNEL_ID = "1581790831805730830";
const SYNC_THROTTLE_MS = 60_000;

export interface AnnouncementAttachment {
  url: string;
  filename: string;
  contentType?: string;
}

export interface AnnouncementEmbed {
  title?: string;
  description?: string;
  url?: string;
  imageUrl?: string;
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

interface DiscordAttachmentPayload {
  id?: string;
  url?: string;
  filename?: string;
  content_type?: string;
}

interface DiscordEmbedPayload {
  title?: string;
  description?: string;
  url?: string;
  image?: { url?: string };
  thumbnail?: { url?: string };
}

interface DiscordMessagePayload {
  id?: string;
  content?: string;
  timestamp?: string;
  webhook_id?: string;
  message_reference?: { guild_id?: string };
  author?: { id?: string; username?: string; bot?: boolean; avatar?: string | null };
  attachments?: DiscordAttachmentPayload[];
  embeds?: DiscordEmbedPayload[];
}

function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

export type SyncOutcome =
  | { ok: true; syncedCount: number; reason: "synced" | "throttled" | "skipped" }
  | { ok: false; reason: "missing_token" | "rate_limited" | "api_error" | "no_database"; message: string };

let lastSyncAttemptMs = 0;
let inFlightSync: Promise<SyncOutcome> | null = null;

export function resetDiscordSyncThrottleForTesting(): void {
  lastSyncAttemptMs = 0;
  inFlightSync = null;
}

/**
 * Strips cross-posted webhook display names like "Server #announcements" or
 * "Followed Channel #announcements" that Discord prepends to followed-channel
 * announcement authors.
 */
export function normalizeAuthorName(rawAuthor: DiscordMessagePayload["author"]): string {
  const raw = rawAuthor?.username?.trim() || "Announcements";
  const cleaned = raw
    .replace(/^(Server|Followed Channel|Announcements?)\s*#announcements?$/i, "Announcements")
    .replace(/\s*#\d+$/, "");
  return cleaned || "Announcements";
}

export function normalizeDiscordMessage(
  msg: DiscordMessagePayload
): InsertAnnouncementRecord | null {
  const messageId = typeof msg.id === "string" ? msg.id.trim() : "";
  if (!messageId) return null;

  const authorName = normalizeAuthorName(msg.author);
  const content = typeof msg.content === "string" ? msg.content : "";

  const attachments: AnnouncementAttachment[] = Array.isArray(msg.attachments)
    ? msg.attachments
        .filter((a) => typeof a?.url === "string" && a.url)
        .map((a) => ({
          url: a.url as string,
          filename: (typeof a?.filename === "string" && a.filename) || "file",
          contentType: typeof a?.content_type === "string" ? a.content_type : undefined,
        }))
    : [];

  const embeds: AnnouncementEmbed[] = Array.isArray(msg.embeds)
    ? msg.embeds.map((e) => ({
        title: typeof e?.title === "string" ? e.title : undefined,
        description: typeof e?.description === "string" ? e.description : undefined,
        url: typeof e?.url === "string" ? e.url : undefined,
        imageUrl: e?.image?.url ?? e?.thumbnail?.url ?? undefined,
      }))
    : [];

  const publishedIso = msg.timestamp && !Number.isNaN(Date.parse(msg.timestamp))
    ? new Date(msg.timestamp)
    : new Date();

  return {
    discordMessageId: messageId,
    authorName,
    authorAvatar: typeof msg.author?.avatar === "string" && msg.author.avatar
      ? `https://cdn.discordapp.com/avatars/${msg.author.id}/${msg.author.avatar}.png`
      : null,
    content,
    attachments,
    embeds,
    publishedAt: publishedIso,
  };
}

export async function fetchDiscordMessages(
  options?: { fetchImpl?: typeof fetch }
): Promise<
  | { ok: true; messages: DiscordMessagePayload[] }
  | { ok: false; reason: "missing_token" | "rate_limited" | "api_error"; message: string }
> {
  const botToken = process.env.DISCORD_BOT_TOKEN?.trim() ?? "";
  if (!botToken) {
    return { ok: false, reason: "missing_token", message: "DISCORD_BOT_TOKEN is not configured." };
  }

  const channelId = process.env.DISCORD_CHANNEL_ID?.trim() || DEFAULT_CHANNEL_ID;
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetchFn(
      `${DISCORD_API_BASE}/channels/${channelId}/messages?limit=25`,
      {
        signal: controller.signal,
        headers: {
          authorization: `Bot ${botToken}`,
        },
      }
    ).finally(() => clearTimeout(timer));

    if (res.status === 429) {
      return { ok: false, reason: "rate_limited", message: "Discord API rate limit hit." };
    }
    if (!res.ok) {
      return {
        ok: false,
        reason: "api_error",
        message: `Discord API returned HTTP ${res.status}.`,
      };
    }

    const payload = (await res.json()) as unknown;
    if (!Array.isArray(payload)) {
      return { ok: false, reason: "api_error", message: "Unexpected Discord payload shape." };
    }
    return { ok: true, messages: payload as DiscordMessagePayload[] };
  } catch (err) {
    return {
      ok: false,
      reason: "api_error",
      message: err instanceof Error ? err.message : "Network error reaching Discord.",
    };
  }
}

export async function syncDiscordAnnouncements(options?: {
  fetchImpl?: typeof fetch;
  force?: boolean;
}): Promise<SyncOutcome> {
  if (!hasRealDatabase()) {
    return { ok: false, reason: "no_database", message: "DATABASE_URL is not configured." };
  }

  const now = Date.now();
  if (!options?.force && now - lastSyncAttemptMs < SYNC_THROTTLE_MS) {
    return { ok: true, syncedCount: 0, reason: "throttled" };
  }

  if (inFlightSync) return inFlightSync;

  const execute = async (): Promise<SyncOutcome> => {
    lastSyncAttemptMs = now;
    const fetched = await fetchDiscordMessages({ fetchImpl: options?.fetchImpl });
    if (!fetched.ok) {
      if (fetched.reason === "rate_limited" || fetched.reason === "api_error") {
        console.warn("[DiscordAnnouncements]", fetched.message);
      }
      return { ok: false, reason: fetched.reason, message: fetched.message };
    }

    await ensureStartupSchema();
    const db = getDb();

    const normalized = fetched.messages
      .map(normalizeDiscordMessage)
      .filter((row): row is InsertAnnouncementRecord => row !== null);
    if (normalized.length === 0) {
      return { ok: true, syncedCount: 0, reason: "synced" };
    }

    let insertedRows: Array<{ id: number; discordMessageId: string }> = [];
    try {
      insertedRows = await db
        .insert(announcements)
        .values(normalized)
        .onConflictDoUpdate({
          target: announcements.discordMessageId,
          set: {
            authorName: sql`excluded.author_name`,
            authorAvatar: sql`excluded.author_avatar`,
            content: sql`excluded.content`,
            attachments: sql`excluded.attachments`,
            embeds: sql`excluded.embeds`,
            publishedAt: sql`excluded.published_at`,
          },
        })
        .returning({ id: announcements.id, discordMessageId: announcements.discordMessageId });
    } catch (err) {
      console.error("[DiscordAnnouncements] Upsert failed:", err);
      return { ok: false, reason: "api_error", message: "Failed to persist announcements." };
    }

    // Create notification-bell entries only for brand-new announcements
    const knownIds = new Set(insertedRows.map((r) => r.discordMessageId));
    const existingIds = new Set(
      (
        await db
          .select({ discordMessageId: announcements.discordMessageId })
          .from(announcements)
      ).map((r) => r.discordMessageId)
    );
    const newOnly = normalized.filter((n) => knownIds.has(n.discordMessageId) && !existingIds.has(n.discordMessageId));

    if (newOnly.length > 0) {
      try {
        await db
          .insert(notifications)
          .values(
            newOnly.map((n) => ({
              userId: 0,
              senderId: 0,
              type: "announcement",
              externalId: `discord-${n.discordMessageId}`,
            }))
          )
          .onConflictDoNothing();
      } catch {
        // notifications table has a rigid shape tied to users/squadPosts —
        // announcement bell integration is best-effort only.
      }
    }

    return { ok: true, syncedCount: insertedRows.length, reason: "synced" };
  };

  inFlightSync = execute().finally(() => {
    inFlightSync = null;
  });
  return inFlightSync;
}

export async function listAnnouncementsFromDb(limit = 50): Promise<{
  announcements: AnnouncementDto[];
  lastSyncedAt: string | null;
}> {
  await ensureStartupSchema();
  const db = getDb();
  const rows = await db
    .select()
    .from(announcements)
    .orderBy(desc(announcements.publishedAt))
    .limit(limit);

  const lastSyncedAt =
    rows.length > 0
      ? rows
          .map((r) => r.createdAt.toISOString())
          .reduce((latest, iso) => (iso > latest ? iso : latest))
      : null;

  return {
    announcements: rows.map((r) => ({
      id: r.id,
      discordMessageId: r.discordMessageId,
      authorName: r.authorName,
      authorAvatar: r.authorAvatar,
      content: r.content,
      attachments: r.attachments ?? [],
      embeds: r.embeds ?? [],
      publishedAt: r.publishedAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    })),
    lastSyncedAt,
  };
}

type InsertAnnouncementRecord = typeof announcements.$inferInsert;
