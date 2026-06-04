import { z } from "zod";
import { createRouter, adminQuery } from "../middleware";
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
import { eq, desc, sql, count } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

// ─── Admin Router ─────────────────────────────────────────────────
// All procedures use `adminQuery` which enforces:
//   1. User is authenticated (session cookie)
//   2. User's role === "admin" in the database
// Unauthorized requests get an instant FORBIDDEN error.

export const adminRouter = createRouter({
  // ── Dashboard Stats ─────────────────────────────────────────────
  getStats: adminQuery.query(async () => {
    const db = getDb();

    const [userCount] = await db.select({ count: count() }).from(users);
    const [postCount] = await db.select({ count: count() }).from(forumPosts);
    const [transitCount] = await db.select({ count: count() }).from(transitPosts);
    const [listingCount] = await db.select({ count: count() }).from(habitatListings);
    const [matchCount] = await db.select({ count: count() }).from(arenaMatches);
    const [sessionCount] = await db.select({ count: count() }).from(eatsOrderSessions);

    return {
      totalUsers: userCount?.count ?? 0,
      totalPosts: postCount?.count ?? 0,
      totalRides: transitCount?.count ?? 0,
      totalListings: listingCount?.count ?? 0,
      totalMatches: matchCount?.count ?? 0,
      totalEatsSessions: sessionCount?.count ?? 0,
    };
  }),

  // ── Get All Users ───────────────────────────────────────────────
  getAllUsers: adminQuery.query(async () => {
    const db = getDb();
    const allUsers = await db
      .select({
        id: users.id,
        login: users.login,
        email: users.email,
        avatarUrl: users.avatarUrl,
        role: users.role,
        createdAt: users.createdAt,
        lastSignInAt: users.lastSignInAt,
      })
      .from(users)
      .orderBy(desc(users.lastSignInAt));

    return allUsers;
  }),

  // ── Update User Role ────────────────────────────────────────────
  updateUserRole: adminQuery
    .input(
      z.object({
        userId: z.number(),
        role: z.enum(["user", "admin"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const db = getDb();

      // Prevent admin from demoting themselves
      if (input.userId === ctx.user.id && input.role === "user") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot demote yourself.",
        });
      }

      await db
        .update(users)
        .set({ role: input.role })
        .where(eq(users.id, input.userId));

      return { success: true };
    }),

  // ── Delete User ─────────────────────────────────────────────────
  deleteUser: adminQuery
    .input(z.object({ userId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();

      // Prevent admin from deleting themselves
      if (input.userId === ctx.user.id) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot delete your own account.",
        });
      }

      await db.delete(users).where(eq(users.id, input.userId));
      return { success: true };
    }),

  // ── Get All Forum Posts ─────────────────────────────────────────
  getAllPosts: adminQuery.query(async () => {
    const db = getDb();
    const posts = await db
      .select({
        id: forumPosts.id,
        userId: forumPosts.userId,
        title: forumPosts.title,
        type: forumPosts.type,
        createdAt: forumPosts.createdAt,
      })
      .from(forumPosts)
      .orderBy(desc(forumPosts.createdAt))
      .limit(50);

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
});
