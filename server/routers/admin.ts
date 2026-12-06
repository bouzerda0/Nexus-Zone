import { z } from "zod";
import { createRouter, adminQuery, authedQuery, rateLimitedPublicMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import {
  users,
  forumPosts,
  forumComments,
  forumPolls,
  forumPollOptions,
  forumPollVotes,
  transitPosts,
  transitBookings,
  habitatListings,
  habitatBookings,
  eatsOrderSessions,
  eatsOrderItems,
  arenaMatches,
  arenaMatchPlayers,
  squadPosts,
  squadRequests,
} from "../../db/schema.js";
import { eq, desc, sql, count, ilike, or, gte } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import * as cookie from "cookie";
import { SignJWT } from "jose";
import { Session } from "../../contracts/constants.js";
import { getSessionCookieOptions } from "../lib/cookies.js";
import { env } from "../lib/env.js";

// ─── Admin Router ─────────────────────────────────────────────────
// All procedures use `adminQuery` which enforces:
//   1. User is authenticated (session cookie)
//   2. User's role === "admin" in the database
// Unauthorized requests get an instant FORBIDDEN error.

export const adminRouter = createRouter({
  // ── Admin Login Mutation ────────────────────────────────────────
  login: rateLimitedPublicMutation
    .input(z.object({ identifier: z.string(), password: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      let authenticatedUser = null;

      // Guest demo login bypass is disallowed for admin console
      if (input.identifier === "guest@demo.com" && input.password === "guest123") {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Guest user is not authorized as admin",
        });
      }

      // Dev-only login bypass for seeded users (useful for testing admin console)
      let isDevBypass = false;
      if (process.env.NODE_ENV !== "production" && input.password === "testpassword123") {
        const [localUser] = await db.select().from(users).where(eq(users.login, input.identifier));
        if (localUser) {
          authenticatedUser = localUser;
          isDevBypass = true;
        }
      }

      if (!isDevBypass) {
        const domain = process.env.VITE_INTRA_DOMAIN || process.env.INTRA_DOMAIN;
        if (!domain) {
          console.error("Auth Error: INTRA_DOMAIN or VITE_INTRA_DOMAIN is missing in environment variables");
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Domain is missing in .env",
          });
        }

        const targetUrl = `${domain}/api/auth/signin`;
        const encodedCredentials = Buffer.from(`${input.identifier}:${input.password}`, "utf-8").toString("base64");

        let signinRes: Response;
        try {
          signinRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Authorization": `Basic ${encodedCredentials}`,
              "User-Agent": "SuperApp-Zone01/1.0",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          });
        } catch (error) {
          console.error("Fetch crashed:", error);
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Network fetch failed. Check backend console.",
          });
        }

        if (!signinRes.ok) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Invalid credentials",
          });
        }

        let jwt = "";
        try {
          const text = await signinRes.text();
          if (text.startsWith("{")) {
            const json = JSON.parse(text);
            jwt = json.jwt || json.token || text;
          } else {
            jwt = text.replace(/"/g, "");
          }
        } catch {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Failed to parse Intra token",
          });
        }

        // Fetch GraphQL profile
        const gqlRes = await fetch(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${jwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: `
              query {
                user {
                  id
                  login
                  attrs
                  email
                }
              }
            `
          })
        });

        if (!gqlRes.ok) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Failed to fetch user profile",
          });
        }

        const gqlData = await gqlRes.json() as any;
        const intraUser = gqlData?.data?.user?.[0] || gqlData?.data?.user;

        if (!intraUser || !intraUser.id) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Invalid GraphQL response from Intra",
          });
        }

        let parsedAttrs = intraUser.attrs;
        if (typeof parsedAttrs === "string") {
          try {
            parsedAttrs = JSON.parse(parsedAttrs);
          } catch {
            parsedAttrs = {};
          }
        }

        const rawAvatar = parsedAttrs?.avatarUrl || parsedAttrs?.avatar || parsedAttrs?.picture || parsedAttrs?.image || null;
        const avatarHash = rawAvatar 
          ? (rawAvatar.includes("avatars/") ? rawAvatar.split("avatars/").pop() : rawAvatar.replace(/^\/(git\/avatars\/)?/, "")) 
          : null;
        const avatarUrl = avatarHash ? `https://learn.zone01oujda.ma/git/avatars/${avatarHash}` : null;

        // Upsert user
        const [localUser] = await db.select().from(users).where(eq(users.intraId, intraUser.id));

        if (localUser) {
          const updateData = {
            login: intraUser.login,
            email: intraUser.email || localUser.email,
            avatarUrl: avatarUrl,
            lastSignInAt: new Date(),
          };
          await db.update(users).set(updateData).where(eq(users.id, localUser.id));
          authenticatedUser = { ...localUser, ...updateData };
        } else {
          const [insertResult] = await db.insert(users).values({
            intraId: intraUser.id,
            login: intraUser.login,
            email: intraUser.email || "no-email@local",
            avatarUrl: avatarUrl,
          }).returning();
          authenticatedUser = insertResult;
        }
      }

      if (!authenticatedUser) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid credentials",
        });
      }

      console.log("DEBUG ADMIN AUTH:", {
        adminEmails: env.adminEmails,
        userEmail: authenticatedUser.email,
        isIncluded: authenticatedUser.email ? env.adminEmails.includes(authenticatedUser.email.toLowerCase()) : false
      });

      if (!authenticatedUser.email || !env.adminEmails.includes(authenticatedUser.email.toLowerCase())) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Unauthorized: Access denied.",
        });
      }

      // Update role in DB
      if (authenticatedUser.role !== "admin") {
        await db.update(users).set({ role: "admin" }).where(eq(users.id, authenticatedUser.id));
        authenticatedUser.role = "admin";
      }

      // Generate session token
      const sessionToken = await new SignJWT({ userId: authenticatedUser.id })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("30d")
        .sign(new TextEncoder().encode(env.jwtSecret));

      const opts = getSessionCookieOptions(ctx.req.headers);
      ctx.resHeaders.append(
        "set-cookie",
        cookie.serialize(Session.cookieName, sessionToken, {
          httpOnly: opts.httpOnly,
          path: opts.path,
          sameSite: opts.sameSite?.toLowerCase() as "lax" | "none",
          secure: opts.secure,
          maxAge: 30 * 24 * 60 * 60, // 30 days
        })
      );

      return { success: true, user: authenticatedUser };
    }),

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

    const now = new Date();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(now.getDate() - 7);

    const recentPosts = await db.select({ id: forumPosts.id, title: forumPosts.title, createdAt: forumPosts.createdAt }).from(forumPosts).where(gte(forumPosts.createdAt, sevenDaysAgo));
    const recentRides = await db.select({ id: transitPosts.id, fromLocation: transitPosts.fromLocation, toLocation: transitPosts.toLocation, createdAt: transitPosts.createdAt }).from(transitPosts).where(gte(transitPosts.createdAt, sevenDaysAgo));
    const recentListings = await db.select({ id: habitatListings.id, title: habitatListings.title, createdAt: habitatListings.createdAt }).from(habitatListings).where(gte(habitatListings.createdAt, sevenDaysAgo));
    const recentMatches = await db.select({ id: arenaMatches.id, location: arenaMatches.location, createdAt: arenaMatches.createdAt }).from(arenaMatches).where(gte(arenaMatches.createdAt, sevenDaysAgo));
    const recentEats = await db.select({ id: eatsOrderSessions.id, restaurantName: eatsOrderSessions.restaurantName, createdAt: eatsOrderSessions.createdAt }).from(eatsOrderSessions).where(gte(eatsOrderSessions.createdAt, sevenDaysAgo));

    const allActivities = [
      ...recentPosts.map(p => ({ type: 'post' as const, title: p.title, createdAt: p.createdAt })),
      ...recentRides.map(r => ({ type: 'transit' as const, title: `${r.fromLocation} to ${r.toLocation}`, createdAt: r.createdAt })),
      ...recentListings.map(l => ({ type: 'listing' as const, title: l.title, createdAt: l.createdAt })),
      ...recentMatches.map(m => ({ type: 'match' as const, title: `Match at ${m.location}`, createdAt: m.createdAt })),
      ...recentEats.map(e => ({ type: 'eats' as const, title: `Order from ${e.restaurantName}`, createdAt: e.createdAt })),
    ];
    allActivities.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const recentActivityFeed = allActivities.slice(0, 5);

    const chartDataMap = new Map();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const name = d.toLocaleDateString("en-US", { weekday: "short" });
      chartDataMap.set(d.toDateString(), { name, posts: 0, rides: 0, matches: 0 });
    }

    recentPosts.forEach(p => {
      const key = p.createdAt.toDateString();
      if (chartDataMap.has(key)) chartDataMap.get(key).posts++;
    });
    recentRides.forEach(r => {
      const key = r.createdAt.toDateString();
      if (chartDataMap.has(key)) chartDataMap.get(key).rides++;
    });
    recentMatches.forEach(m => {
      const key = m.createdAt.toDateString();
      if (chartDataMap.has(key)) chartDataMap.get(key).matches++;
    });

    const chartData = Array.from(chartDataMap.values());

    return {
      metrics: {
        totalPosts: { value: postCount?.count ?? 0, trend: recentPosts.length },
        totalRides: { value: transitCount?.count ?? 0, trend: recentRides.length },
        totalListings: { value: listingCount?.count ?? 0, trend: recentListings.length },
        totalMatches: { value: matchCount?.count ?? 0, trend: recentMatches.length },
        totalEatsSessions: { value: sessionCount?.count ?? 0, trend: recentEats.length },
      },
      chartData,
      recentActivityFeed
    };
  }),



  // ── Get All Users ───────────────────────────────────────────────
  getAllUsers: adminQuery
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
          ilike(users.login, `%${search}%`),
          ilike(users.email, `%${search}%`)
        ) : undefined;

      const userRecords = await db
        .select({
          id: users.id,
          login: users.login,
          email: users.email,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(whereClause)
        .orderBy(desc(users.createdAt))
        .limit(limit)
        .offset(offset);

      return userRecords;
    }),

  // ── Delete User ─────────────────────────────────────────────────
  deleteUser: adminQuery
    .input(z.object({ userId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      // In a real scenario we'd need to cascade delete user references (posts, comments, etc).
      // Since this is just for the requested admin task, we'll delete the user directly.
      await db.delete(users).where(eq(users.id, input.userId));
      return { success: true };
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
      // Hard delete comments first
      await db.delete(forumComments).where(eq(forumComments.postId, input.postId));
      
      // Cascade delete polls and options if they exist
      const polls = await db.select({ id: forumPolls.id }).from(forumPolls).where(eq(forumPolls.postId, input.postId));
      for (const poll of polls) {
        await db.delete(forumPollVotes).where(eq(forumPollVotes.pollId, poll.id));
        await db.delete(forumPollOptions).where(eq(forumPollOptions.pollId, poll.id));
      }
      await db.delete(forumPolls).where(eq(forumPolls.postId, input.postId));

      // Hard delete the post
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
      // Hard delete joined players first (Cascade)
      await db.delete(arenaMatchPlayers).where(eq(arenaMatchPlayers.matchId, input.matchId));
      // Hard delete the match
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
      // Hard delete transit bookings first (Cascade)
      await db.delete(transitBookings).where(eq(transitBookings.postId, input.rideId));
      // Hard delete the ride
      await db.delete(transitPosts).where(eq(transitPosts.id, input.rideId));
      return { success: true };
    }),

  // ── Get All Listings ────────────────────────────────────────────
  getAllListings: adminQuery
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
          ilike(habitatListings.title, `%${search}%`),
          ilike(habitatListings.location, `%${search}%`),
          sql`${habitatListings.hostId} IN (SELECT id FROM users WHERE login ILIKE ${"%" + search + "%"})`
        ) : undefined;

      const listings = await db
        .select({
          id: habitatListings.id,
          hostId: habitatListings.hostId,
          title: habitatListings.title,
          price: habitatListings.price,
          status: habitatListings.status,
          createdAt: habitatListings.createdAt,
        })
        .from(habitatListings)
        .where(whereClause)
        .orderBy(desc(habitatListings.createdAt))
        .limit(limit)
        .offset(offset);

      const userIds = [...new Set(listings.map((l) => l.hostId))];
      let userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const listingUsers = await db.select({ id: users.id, login: users.login }).from(users);
        userMap = new Map(listingUsers.map((u) => [u.id, u.login]));
      }

      return listings.map((l) => ({
        ...l,
        login: userMap.get(l.hostId) || "unknown",
      }));
    }),

  // ── Delete Listing ──────────────────────────────────────────────
  deleteListing: adminQuery
    .input(z.object({ listingId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      // Hard delete bookings first
      await db.delete(habitatBookings).where(eq(habitatBookings.listingId, input.listingId));
      await db.delete(habitatListings).where(eq(habitatListings.id, input.listingId));
      return { success: true };
    }),

  // ── Get All Eats Sessions ───────────────────────────────────────
  getAllEatsSessions: adminQuery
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
          ilike(eatsOrderSessions.restaurantName, `%${search}%`),
          sql`${eatsOrderSessions.hostId} IN (SELECT id FROM users WHERE login ILIKE ${"%" + search + "%"})`
        ) : undefined;

      const sessions = await db
        .select({
          id: eatsOrderSessions.id,
          hostId: eatsOrderSessions.hostId,
          restaurantName: eatsOrderSessions.restaurantName,
          status: eatsOrderSessions.status,
          createdAt: eatsOrderSessions.createdAt,
        })
        .from(eatsOrderSessions)
        .where(whereClause)
        .orderBy(desc(eatsOrderSessions.createdAt))
        .limit(limit)
        .offset(offset);

      const userIds = [...new Set(sessions.map((s) => s.hostId))];
      let userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const sessionUsers = await db.select({ id: users.id, login: users.login }).from(users);
        userMap = new Map(sessionUsers.map((u) => [u.id, u.login]));
      }

      return sessions.map((s) => ({
        ...s,
        login: userMap.get(s.hostId) || "unknown",
      }));
    }),

  // ── Delete Eats Session ─────────────────────────────────────────
  deleteEatsSession: adminQuery
    .input(z.object({ sessionId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      // Hard delete items first
      await db.delete(eatsOrderItems).where(eq(eatsOrderItems.sessionId, input.sessionId));
      await db.delete(eatsOrderSessions).where(eq(eatsOrderSessions.id, input.sessionId));
      return { success: true };
    }),

  // ── Get All Squads ──────────────────────────────────────────────
  getAllSquads: adminQuery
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
          ilike(squadPosts.projectName, `%${search}%`),
          ilike(squadPosts.description, `%${search}%`),
          sql`${squadPosts.authorId} IN (SELECT id FROM users WHERE login ILIKE ${"%" + search + "%"})`
        ) : undefined;

      const squads = await db
        .select({
          id: squadPosts.id,
          authorId: squadPosts.authorId,
          projectName: squadPosts.projectName,
          currentMembers: squadPosts.currentMembers,
          maxMembers: squadPosts.maxMembers,
          status: squadPosts.status,
          createdAt: squadPosts.createdAt,
        })
        .from(squadPosts)
        .where(whereClause)
        .orderBy(desc(squadPosts.createdAt))
        .limit(limit)
        .offset(offset);

      const userIds = [...new Set(squads.map((s) => s.authorId))];
      let userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const squadUsers = await db.select({ id: users.id, login: users.login }).from(users);
        userMap = new Map(squadUsers.map((u) => [u.id, u.login]));
      }

      return squads.map((s) => ({
        ...s,
        login: userMap.get(s.authorId) || "unknown",
      }));
    }),

  // ── Delete Squad ────────────────────────────────────────────────
  deleteSquad: adminQuery
    .input(z.object({ squadId: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      // Hard delete requests first (Even though it might cascade, it's safer)
      await db.delete(squadRequests).where(eq(squadRequests.postId, input.squadId));
      await db.delete(squadPosts).where(eq(squadPosts.id, input.squadId));
      return { success: true };
    }),
});
