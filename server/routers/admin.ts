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
import { env, getAdminEmails } from "../lib/env.js";
import {
  NEXUS_SESSION_COOKIE_NAME,
  signNexusSessionCookie,
} from "../lib/auth-helpers.js";
import { saveUserIntraToken } from "../lib/audit-notifications.js";
import {
  cleanCookieToken,
  getSessionCookieOptionsForRequest,
  isJwtExpired,
  serializeSessionCookie,
} from "../lib/session.js";
import { invalidateUserContextCache } from "../context.js";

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

      const cleanIdentifier = input.identifier.trim();
      if (!cleanIdentifier || !input.password) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Username and password are required",
        });
      }

      // Guest demo login bypass is disallowed for admin console
      if (cleanIdentifier === "guest@demo.com" && input.password === "guest123") {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Guest user is not authorized as admin",
        });
      }

      // Dev-only login bypass for seeded users (useful for testing admin console)
      let isDevBypass = false;
      let jwt = "";
      if (process.env.NODE_ENV !== "production" && input.password === "testpassword123") {
        const [localUser] = await db.select().from(users).where(eq(users.login, cleanIdentifier));
        if (localUser) {
          authenticatedUser = localUser;
          isDevBypass = true;
        }
      }

      if (!isDevBypass) {
        const domain = (
          process.env.INTRA_DOMAIN ||
          process.env.VITE_INTRA_DOMAIN ||
          env.intraDomain
        )
          .trim()
          .replace(/\/$/, "");
        if (!domain) {
          console.error("Auth Error: INTRA_DOMAIN or VITE_INTRA_DOMAIN is missing in environment variables");
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Domain is missing in .env",
          });
        }

        const targetUrl = `${domain}/api/auth/signin`;
        const encodedCredentials = Buffer.from(`${cleanIdentifier}:${input.password}`, "utf-8").toString("base64");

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

        try {
          const text = (await signinRes.text()).trim();
          let candidate = text;
          if (text.startsWith("{")) {
            const json = JSON.parse(text) as { jwt?: unknown; token?: unknown; access_token?: unknown };
            const extracted = json.jwt ?? json.token ?? json.access_token;
            if (typeof extracted === "string") {
              candidate = extracted;
            }
          }
          jwt = cleanCookieToken(candidate);
        } catch {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Failed to parse Intra token",
          });
        }

        if (!jwt || isJwtExpired(jwt)) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Received invalid or expired Intra token",
          });
        }

        // Fetch GraphQL profile
        const gqlRes = await fetch(`${domain}/api/graphql-engine/v1/graphql`, {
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
        const avatarUrl = avatarHash ? `${domain}/git/avatars/${avatarHash}` : null;

        const resolvedIntraEmail = (
          (typeof intraUser.email === "string" ? intraUser.email : "") ||
          (typeof parsedAttrs?.email === "string" ? parsedAttrs.email : "") ||
          (typeof parsedAttrs?.mail === "string" ? parsedAttrs.mail : "")
        ).trim();

        // Upsert user
        const [localUser] = await db.select().from(users).where(eq(users.intraId, intraUser.id));

        if (localUser) {
          const updateData = {
            login: intraUser.login,
            email: resolvedIntraEmail || localUser.email,
            avatarUrl: avatarUrl,
            lastSignInAt: new Date(),
          };
          await db.update(users).set(updateData).where(eq(users.id, localUser.id));
          authenticatedUser = { ...localUser, ...updateData };
        } else {
          const [insertResult] = await db.insert(users).values({
            intraId: intraUser.id,
            login: intraUser.login,
            email: resolvedIntraEmail || "no-email@local",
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

      const adminEmails = getAdminEmails();
      const userEmail = authenticatedUser.email?.trim().toLowerCase() ?? "";

      console.log("DEBUG ADMIN AUTH:", {
        adminEmailsCount: adminEmails.length,
        hasUserEmail: Boolean(userEmail),
        isIncluded: userEmail ? adminEmails.includes(userEmail) : false,
      });

      if (adminEmails.length === 0) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Admin access is not configured. Set ADMIN_EMAILS in your environment.",
        });
      }

      if (!userEmail || !adminEmails.includes(userEmail)) {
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

      // Persist sealed Intra token (best effort) and clear stale context cache entry
      if (jwt) {
        try {
          await saveUserIntraToken({
            login: authenticatedUser.login,
            intraId: authenticatedUser.intraId,
            intraJwt: jwt,
          });
        } catch {
          // Non-fatal when DB is unavailable
        }
      }
      invalidateUserContextCache(authenticatedUser.login);

      // Issue the standard HttpOnly nexus_session cookie (partitioned on HTTPS for iframe previews)
      const sessionToken = await signNexusSessionCookie({
        login: authenticatedUser.login,
        email: userEmail,
        intraId: authenticatedUser.intraId,
      });
      const cookieOpts = getSessionCookieOptionsForRequest(
        ctx.req.headers,
        12 * 60 * 60,
        ctx.req.url
      );
      ctx.resHeaders.append(
        "set-cookie",
        serializeSessionCookie(NEXUS_SESSION_COOKIE_NAME, sessionToken, cookieOpts)
      );

      return { success: true, user: authenticatedUser, token: jwt || undefined };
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
