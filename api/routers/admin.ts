import { z } from "zod";
import { createRouter, adminQuery, authedQuery } from "../middleware";
import { getDb } from "../queries/connection";
import {
  users,
  forumPosts,
  forumComments,
  transitPosts,
  habitatPosts,
  habitatListings,
  eatsOrderSessions,
  arenaMatches,
} from "@db/schema";
import { eq, desc, sql, count, ilike, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

// ─── Admin Router ─────────────────────────────────────────────────
// All procedures use `adminQuery` which enforces:
//   1. User is authenticated (session cookie)
//   2. User's role === "admin" in the database
// Unauthorized requests get an instant FORBIDDEN error.

export const adminRouter = createRouter({
  // ── Development Bypass ──────────────────────────────────────────
  makeMeAdmin: authedQuery.mutation(async ({ ctx }) => {
    if (process.env.NODE_ENV !== "development") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Only available in development." });
    }
    const db = getDb();
    await db.update(users).set({ role: "admin" }).where(eq(users.id, ctx.user.id));
    return { success: true };
  }),

  // ── Dashboard Stats ─────────────────────────────────────────────
  getLocalStats: adminQuery.query(async () => {
    const db = getDb();

    const [postCount] = await db.select({ count: count() }).from(forumPosts);
    const [transitCount] = await db.select({ count: count() }).from(transitPosts);
    const [listingCount] = await db.select({ count: count() }).from(habitatListings);
    const [matchCount] = await db.select({ count: count() }).from(arenaMatches);
    const [sessionCount] = await db.select({ count: count() }).from(eatsOrderSessions);

    return {
      totalPosts: postCount?.count ?? 0,
      totalRides: transitCount?.count ?? 0,
      totalListings: listingCount?.count ?? 0,
      totalMatches: matchCount?.count ?? 0,
      totalEatsSessions: sessionCount?.count ?? 0,
    };
  }),



  // ── Get All Forum Posts ─────────────────────────────────────────
  getAllPosts: adminQuery
    .input(z.object({
      page: z.number().default(1),
      limit: z.number().default(50),
      search: z.string().optional()
    }).optional().default({ page: 1, limit: 50 }))
    .query(async ({ input }) => {
      const db = getDb();
      const { page, limit, search } = input;
      const offset = (page - 1) * limit;

      const whereClause = search ? 
        or(
          ilike(forumPosts.title, `%${search}%`),
          sql`${forumPosts.userId} IN (SELECT id FROM users WHERE login ILIKE ${"%" + search + "%"})`
        ) : undefined;

      const posts = await db
        .select({
          id: forumPosts.id,
          userId: forumPosts.userId,
          title: forumPosts.title,
          type: forumPosts.type,
          createdAt: forumPosts.createdAt,
        })
        .from(forumPosts)
        .where(whereClause)
        .orderBy(desc(forumPosts.createdAt))
        .limit(limit)
        .offset(offset);

      // Attach usernames
      const userIds = [...new Set(posts.map((p) => p.userId))];
      let userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const postUsers = await db.select({ id: users.id, login: users.login }).from(users);
        userMap = new Map(postUsers.map((u) => [u.id, u.login]));
      }

      return posts.map((p) => ({
        ...p,
        login: userMap.get(p.userId) || "unknown",
      }));
    }),

  // ── Delete Forum Post ───────────────────────────────────────────
  deletePost: adminQuery
    .input(z.object({ postId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      // Delete comments first, then the post
      await db.delete(forumComments).where(eq(forumComments.postId, input.postId));
      await db.delete(forumPosts).where(eq(forumPosts.id, input.postId));
      return { success: true };
    }),

  // ── Get All Matches ─────────────────────────────────────────────
  getAllMatches: adminQuery
    .input(z.object({
      page: z.number().default(1),
      limit: z.number().default(50),
      search: z.string().optional()
    }).optional().default({ page: 1, limit: 50 }))
    .query(async ({ input }) => {
      const db = getDb();
      const { page, limit, search } = input;
      const offset = (page - 1) * limit;

      const whereClause = search ? 
        or(
          ilike(arenaMatches.location, `%${search}%`),
          sql`${arenaMatches.userId} IN (SELECT id FROM users WHERE login ILIKE ${"%" + search + "%"})`
        ) : undefined;

      const matches = await db
        .select({
          id: arenaMatches.id,
          userId: arenaMatches.userId,
          matchType: arenaMatches.matchType,
          location: arenaMatches.location,
          status: arenaMatches.status,
          createdAt: arenaMatches.createdAt,
        })
        .from(arenaMatches)
        .where(whereClause)
        .orderBy(desc(arenaMatches.createdAt))
        .limit(limit)
        .offset(offset);

      const userIds = [...new Set(matches.map((m) => m.userId))];
      let userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const matchUsers = await db.select({ id: users.id, login: users.login }).from(users);
        userMap = new Map(matchUsers.map((u) => [u.id, u.login]));
      }

      return matches.map((m) => ({
        ...m,
        login: userMap.get(m.userId) || "unknown",
      }));
    }),

  // ── Delete Match ────────────────────────────────────────────────
  deleteMatch: adminQuery
    .input(z.object({ matchId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db.delete(arenaMatches).where(eq(arenaMatches.id, input.matchId));
      return { success: true };
    }),

  // ── Get All Rides ───────────────────────────────────────────────
  getAllRides: adminQuery
    .input(z.object({
      page: z.number().default(1),
      limit: z.number().default(50),
      search: z.string().optional()
    }).optional().default({ page: 1, limit: 50 }))
    .query(async ({ input }) => {
      const db = getDb();
      const { page, limit, search } = input;
      const offset = (page - 1) * limit;

      const whereClause = search ? 
        or(
          ilike(transitPosts.fromLocation, `%${search}%`),
          ilike(transitPosts.toLocation, `%${search}%`),
          sql`${transitPosts.userId} IN (SELECT id FROM users WHERE login ILIKE ${"%" + search + "%"})`
        ) : undefined;

      const rides = await db
        .select({
          id: transitPosts.id,
          userId: transitPosts.userId,
          fromLocation: transitPosts.fromLocation,
          toLocation: transitPosts.toLocation,
          direction: transitPosts.direction,
          status: transitPosts.status,
          createdAt: transitPosts.createdAt,
        })
        .from(transitPosts)
        .where(whereClause)
        .orderBy(desc(transitPosts.createdAt))
        .limit(limit)
        .offset(offset);

      const userIds = [...new Set(rides.map((r) => r.userId))];
      let userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const rideUsers = await db.select({ id: users.id, login: users.login }).from(users);
        userMap = new Map(rideUsers.map((u) => [u.id, u.login]));
      }

      return rides.map((r) => ({
        ...r,
        login: userMap.get(r.userId) || "unknown",
      }));
    }),

  // ── Delete Ride ─────────────────────────────────────────────────
  deleteRide: adminQuery
    .input(z.object({ rideId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db.delete(transitPosts).where(eq(transitPosts.id, input.rideId));
      return { success: true };
    }),
});
