import { count, desc, eq, ilike, isNotNull, isNull, or, and, sql } from "drizzle-orm";
import { z } from "zod";
import {
  announcements,
  announcementsMeta,
  announcementSyncRuns,
  hiddenAnnouncements,
} from "../../../db/schema.js";
import { recordAudit } from "../../lib/admin-log.js";
import {
  getDiscordRetryAfterMs,
  resolveDiscordCredentials,
  syncDiscordAnnouncements,
} from "../../lib/discord-announcements.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { getDb } from "../../queries/connection.js";
import { likePattern, PAGE_SIZE, pageInput } from "./shared.js";

export async function discordStatus() {
  const [credentials, [meta], [lastRun]] = await Promise.all([
    resolveDiscordCredentials(),
    getDb().select().from(announcementsMeta).where(eq(announcementsMeta.id, 1)),
    getDb()
      .select()
      .from(announcementSyncRuns)
      .orderBy(desc(announcementSyncRuns.createdAt))
      .limit(1),
  ]);
  const storedWait = lastRun?.retryAfterMs
    ? lastRun.createdAt.getTime() + lastRun.retryAfterMs - Date.now()
    : 0;
  return {
    configured: Boolean(credentials.botToken && credentials.channelId),
    lastSyncedAt: meta?.lastSyncedAt ?? null,
    lastRun: lastRun ?? null,
    retryAfterMs: Math.max(0, storedWait, getDiscordRetryAfterMs()),
  };
}

export const announcementsAdminRouter = createRouter({
  status: adminQuery.query(discordStatus),

  runs: adminQuery.query(() =>
    getDb()
      .select()
      .from(announcementSyncRuns)
      .orderBy(desc(announcementSyncRuns.createdAt))
      .limit(25)
  ),

  list: adminQuery
    .input(pageInput.extend({ status: z.enum(["visible", "hidden"]).optional() }))
    .query(async ({ input }) => {
      const pattern = likePattern(input.search);
      const joined = eq(hiddenAnnouncements.discordMessageId, announcements.discordMessageId);
      const where = and(
        input.search
          ? or(
              ilike(announcements.content, pattern),
              ilike(announcements.authorName, pattern),
              ilike(announcements.discordMessageId, pattern)
            )
          : undefined,
        input.status === "hidden" ? isNotNull(hiddenAnnouncements.discordMessageId) : undefined,
        input.status === "visible" ? isNull(hiddenAnnouncements.discordMessageId) : undefined
      );
      const [rows, [total]] = await Promise.all([
        getDb()
          .select({
            id: announcements.id,
            discordMessageId: announcements.discordMessageId,
            authorName: announcements.authorName,
            preview: sql<string>`left(coalesce(nullif(${announcements.content}, ''), ${announcements.embeds}->0->>'title', 'Attachment only'), 200)`,
            publishedAt: announcements.publishedAt,
            syncedAt: announcements.createdAt,
            hidden: sql<boolean>`${hiddenAnnouncements.discordMessageId} is not null`,
          })
          .from(announcements)
          .leftJoin(hiddenAnnouncements, joined)
          .where(where)
          .orderBy(desc(announcements.publishedAt))
          .limit(PAGE_SIZE)
          .offset((input.page - 1) * PAGE_SIZE),
        getDb()
          .select({ count: count() })
          .from(announcements)
          .leftJoin(hiddenAnnouncements, joined)
          .where(where),
      ]);
      return { rows, total: total?.count ?? 0, pageSize: PAGE_SIZE };
    }),

  setHidden: adminQuery
    .input(
      z.object({
        discordMessageId: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(/^[\w.:-]+$/),
        hidden: z.boolean(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await getDb().transaction(async (tx) => {
        if (input.hidden) {
          await tx
            .insert(hiddenAnnouncements)
            .values({ discordMessageId: input.discordMessageId })
            .onConflictDoNothing();
        } else {
          await tx
            .delete(hiddenAnnouncements)
            .where(eq(hiddenAnnouncements.discordMessageId, input.discordMessageId));
        }
        await recordAudit(
          {
            actorEmail: ctx.adminSession.email,
            action: input.hidden ? "announcement.hide" : "announcement.show",
            targetType: "announcement",
            targetId: input.discordMessageId,
          },
          tx
        );
      });
      return { success: true };
    }),

  sync: adminQuery.mutation(async ({ ctx }) => {
    const result = await syncDiscordAnnouncements({ force: true, trigger: "admin" });
    await recordAudit({
      actorEmail: ctx.adminSession.email,
      action: "announcement.sync",
      targetType: "discord",
      metadata: {
        ok: result.ok && !result.error,
        inserted: result.newlyInsertedCount,
        updated: result.updatedCount ?? 0,
      },
    });
    return {
      ok: result.ok && !result.error,
      message: result.error ?? null,
      fetched: result.syncedCount,
      inserted: result.newlyInsertedCount,
      updated: result.updatedCount ?? 0,
      removed: result.removedCount ?? 0,
      retryAfterMs: result.retryAfterMs ?? 0,
    };
  }),
});
