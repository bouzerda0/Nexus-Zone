import { Hono, type Context } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { publicUserColumns } from "../lib/public-user.js";
import { forumPosts, users, arenaMatches, transitPosts, eatsOrderSessions, forumPolls, forumPollOptions, forumPollVotes } from "../../db/schema.js";
import { eq, desc, inArray, or } from "drizzle-orm";
import { fetchSquadAuditHubFromIntra } from "../lib/squad-audit-hub.js";
import { looksLikeZone01IntraJwt } from "../lib/intra-token.js";

function extractHubIntraToken(c: Context): string | null {
  const xIntra = c.req.header("x-intra-token")?.trim();
  if (xIntra) return xIntra;
  const authHeader = c.req.header("authorization")?.trim();
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const bearer = match?.[1]?.trim();
  if (!bearer) return null;
  return bearer;
}

export interface HandleGetHubOptions {
  fetchImpl?: typeof fetch;
  intraDomain?: string;
  nowMs?: number;
}

export async function handleGetHub(
  c: Context,
  options?: HandleGetHubOptions
) {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  c.header("Pragma", "no-cache");

  const token = extractHubIntraToken(c);
  if (!token || (!looksLikeZone01IntraJwt(token) && !options?.fetchImpl)) {
    return c.json(
      { ok: false, error: "Zone01 authentication required." },
      401
    );
  }

  const result = await fetchSquadAuditHubFromIntra({
    intraJwt: token,
    intraDomain: options?.intraDomain,
    fetchImpl: options?.fetchImpl,
    nowMs: options?.nowMs,
  });

  if (!result.ok) {
    return c.json(
      { ok: false, stale: result.stale, error: result.error },
      result.status as 401 | 502
    );
  }

  return c.json(result.data, 200);
}

export function registerHubHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>
): void {
  app.get("/api/hub", (c) => handleGetHub(c));
}

export const hubRouter = createRouter({
  activityFeed: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    
    const [fPosts, matches, transit, eats] = await Promise.all([
      db
        .select()
        .from(forumPosts)
        .where(or(eq(forumPosts.postType, "EVENT"), eq(forumPosts.type, "poll")))
        .orderBy(desc(forumPosts.createdAt))
        .limit(30),
      db
        .select()
        .from(arenaMatches)
        .orderBy(desc(arenaMatches.createdAt))
        .limit(30),
      db
        .select()
        .from(transitPosts)
        .orderBy(desc(transitPosts.createdAt))
        .limit(30),
      db
        .select()
        .from(eatsOrderSessions)
        .orderBy(desc(eatsOrderSessions.createdAt))
        .limit(30),
    ]);

    const userIds = new Set<number>();
    const combined: any[] = [];

    fPosts.forEach((p) => {
      userIds.add(p.userId);
      combined.push({ ...p, feedType: p.postType === "EVENT" ? "EVENT" : "FORUM" });
    });

    matches.forEach((m) => {
      userIds.add(m.userId);
      combined.push({ ...m, feedType: "MATCH" });
    });

    transit.forEach((t) => {
      userIds.add(t.userId);
      combined.push({ ...t, feedType: "TRANSIT" });
    });

    eats.forEach((e) => {
      userIds.add(e.hostId);
      // normalize hostId to userId for easier mapping on frontend
      combined.push({ ...e, feedType: "EATS", userId: e.hostId });
    });

    // Sort combined by createdAt descending
    combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    // Only take top 40 for the feed
    const topFeed = combined.slice(0, 40);

    // Fetch users for the items in the top feed
    const finalUserIds = [...new Set(topFeed.map((i) => i.userId))];

    const pollPostIds = topFeed.filter(i => i.feedType === "FORUM" && i.type === "poll").map(i => i.id);
    const [feedUsers, polls] = await Promise.all([
      finalUserIds.length > 0
        ? db.select(publicUserColumns).from(users).where(inArray(users.id, finalUserIds))
        : Promise.resolve([]),
      pollPostIds.length > 0
        ? db.select().from(forumPolls).where(inArray(forumPolls.postId, pollPostIds))
        : Promise.resolve([]),
    ]);

    const userMap = new Map(feedUsers.map((u) => [u.id, u]));
    
    let pollOptions: any[] = [];
    let pollVotes: any[] = [];

    const pollIds = polls.map(p => p.id);
    if (pollIds.length > 0) {
      [pollOptions, pollVotes] = await Promise.all([
        db.select().from(forumPollOptions).where(inArray(forumPollOptions.pollId, pollIds)),
        db.select().from(forumPollVotes).where(inArray(forumPollVotes.pollId, pollIds)),
      ]);
    }

    return topFeed.map((item) => {
      const u = userMap.get(item.userId);
      let formattedPoll = null;

      if (item.feedType === "FORUM" && item.type === "poll") {
        const postPoll = polls.find(p => p.postId === item.id);
        if (postPoll) {
          const optionsForPoll = pollOptions.filter(o => o.pollId === postPoll.id);
          const votesForPoll = pollVotes.filter(v => v.pollId === postPoll.id);
          const hasVoted = votesForPoll.some(v => v.userId === ctx.user.id);
          const totalVotes = votesForPoll.length;

          formattedPoll = {
            ...postPoll,
            hasVoted,
            totalVotes,
            options: optionsForPoll.map(opt => {
              const optVotes = votesForPoll.filter(v => v.optionId === opt.id);
              return {
                ...opt,
                votes: optVotes,
                voteCount: optVotes.length,
              };
            }),
          };
        }
      }

      return {
        ...(item as any),
        user: u ? { ...(u as any), avatarUrl: (u as any).avatarUrl || null } : null,
        poll: formattedPoll,
      };
    });
  }),
});
