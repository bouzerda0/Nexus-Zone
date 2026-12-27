import { TRPCError } from "@trpc/server";
import { and, asc, count, desc, eq, ilike, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  habitatBookings,
  habitatListings,
  loginEvents,
  notifications,
  squadPosts,
  squadRequests,
  userActivity,
  users,
} from "../../../db/schema.js";
import { recordAudit } from "../../lib/admin-log.js";
import { userRows } from "../../lib/admin-modules.js";
import { resetAppStatusCache } from "../../lib/app-status.js";
import { getAdminEmails } from "../../lib/env.js";
import { invalidateUserContextCache } from "../../context.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { getDb } from "../../queries/connection.js";
import { countRows, deleteRows, likePattern, PAGE_SIZE, pageInput, query } from "./shared.js";

const userInput = z.object({ userId: z.number().int().positive() });

export interface UserFilter {
  search: string;
  role?: "user" | "admin";
  status?: "active" | "suspended";
  sort: "joined" | "lastSeen" | "login" | "xp";
}

function usersWhere({ search, role, status }: UserFilter): SQL | undefined {
  const pattern = likePattern(search);
  return and(
    search ? or(ilike(users.login, pattern), ilike(users.email, pattern)) : undefined,
    role ? eq(users.role, role) : undefined,
    status === "suspended" ? isNotNull(userActivity.suspendedAt) : undefined,
    status === "active" ? isNull(userActivity.suspendedAt) : undefined
  );
}

const lastSeen = sql`coalesce(${userActivity.lastSeenAt}, ${users.lastSignInAt} at time zone 'utc')`;

export async function listUsers(filter: UserFilter, limit: number, offset = 0) {
  const order = {
    joined: desc(users.createdAt),
    lastSeen: desc(lastSeen),
    login: asc(users.login),
    xp: sql`${users.totalXp} desc nulls last`,
  }[filter.sort];
  return getDb()
    .select({
      id: users.id,
      login: users.login,
      email: users.email,
      role: users.role,
      totalXp: users.totalXp,
      createdAt: users.createdAt,
      lastSeenAt: sql<Date>`${lastSeen}`.mapWith(userActivity.lastSeenAt),
      loginCount: sql<number>`coalesce(${userActivity.loginCount}, 0)`,
      suspended: sql<boolean>`${userActivity.suspendedAt} is not null`,
    })
    .from(users)
    .leftJoin(userActivity, eq(userActivity.userId, users.id))
    .where(usersWhere(filter))
    .orderBy(order)
    .limit(limit)
    .offset(offset);
}

/** Content each user created, per module. */
export const USER_CONTENT = sql.raw(`(
  select "userId" as user_id, 'posts' as kind, "createdAt" as at from forum_posts
  union all select "userId", 'comments', "createdAt" from forum_comments
  union all select "userId", 'rides', "createdAt" from transit_posts
  union all select "userId", 'rides', "createdAt" from transit_bookings
  union all select "userId", 'matches', "createdAt" from arena_matches
  union all select "userId", 'matches', "createdAt" from arena_match_players
  union all select "hostId", 'orders', "createdAt" from eats_order_sessions
  union all select "userId", 'orders', "createdAt" from eats_order_items
  union all select "hostId", 'housing', "createdAt" from habitat_listings
  union all select "userId", 'housing', "createdAt" from habitat_bookings
  union all select "userId", 'housing', "createdAt" from habitat_posts
  union all select "authorId", 'squads', "createdAt" from squad_posts
  union all select "applicantId", 'squads', "createdAt" from squad_requests
)`);

async function findTarget(userId: number) {
  const [target] = await getDb()
    .select({ id: users.id, login: users.login, email: users.email, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });
  return target;
}

/** Blocks changes that would lock out the acting admin or another ADMIN_EMAILS account. */
function assertManageable(
  target: { login: string; email: string | null },
  session: { login: string; email: string }
): void {
  const email = target.email?.trim().toLowerCase() ?? "";
  if (target.login === session.login || email === session.email) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You cannot do this to your own account." });
  }
  if (email && getAdminEmails().includes(email)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This account is a configured administrator." });
  }
}

export const usersRouter = createRouter({
  list: adminQuery
    .input(
      pageInput.extend({
        role: z.enum(["user", "admin"]).optional(),
        status: z.enum(["active", "suspended"]).optional(),
        sort: z.enum(["joined", "lastSeen", "login", "xp"]).default("joined"),
      })
    )
    .query(async ({ input }) => {
      const [rows, [total]] = await Promise.all([
        listUsers(input, PAGE_SIZE, (input.page - 1) * PAGE_SIZE),
        getDb()
          .select({ count: count() })
          .from(users)
          .leftJoin(userActivity, eq(userActivity.userId, users.id))
          .where(usersWhere(input)),
      ]);
      const ids = rows.map((row) => row.id);
      const activity = ids.length
        ? await query<{ user_id: number; kind: string; count: number }>(sql`
            select user_id, kind, count(*)::int as count from ${USER_CONTENT} c
            where user_id in ${ids} group by user_id, kind order by count desc
          `)
        : [];
      return {
        rows: rows.map((row) => ({
          ...row,
          activity: activity
            .filter((a) => a.user_id === row.id)
            .map(({ kind, count: total }) => ({ kind, count: total })),
        })),
        total: total?.count ?? 0,
        pageSize: PAGE_SIZE,
      };
    }),

  detail: adminQuery.input(userInput).query(async ({ input, ctx }) => {
    const target = await findTarget(input.userId);
    const [[profile], linked, sessions] = await Promise.all([
      getDb()
        .select({
          id: users.id,
          intraId: users.intraId,
          login: users.login,
          email: users.email,
          avatarUrl: users.avatarUrl,
          role: users.role,
          cohort: users.cohort,
          level: users.level,
          totalXp: users.totalXp,
          createdAt: users.createdAt,
          lastSignInAt: users.lastSignInAt,
          lastSeenAt: userActivity.lastSeenAt,
          loginCount: userActivity.loginCount,
          suspendedAt: userActivity.suspendedAt,
        })
        .from(users)
        .leftJoin(userActivity, eq(userActivity.userId, users.id))
        .where(eq(users.id, input.userId)),
      countRows(userRows(input.userId), { sample: 20 }),
      getDb()
        .select()
        .from(loginEvents)
        .where(eq(loginEvents.userId, input.userId))
        .orderBy(desc(loginEvents.createdAt))
        .limit(10),
    ]);
    if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });
    let locked: string | null = null;
    try {
      assertManageable(target, ctx.adminSession);
    } catch (error) {
      locked = error instanceof TRPCError ? error.message : "Locked";
    }
    return { profile, linked, sessions, locked };
  }),

  setRole: adminQuery
    .input(userInput.extend({ role: z.enum(["user", "admin"]) }))
    .mutation(async ({ input, ctx }) => {
      const target = await findTarget(input.userId);
      assertManageable(target, ctx.adminSession);
      await getDb().transaction(async (tx) => {
        await tx.update(users).set({ role: input.role }).where(eq(users.id, target.id));
        await recordAudit(
          {
            actorEmail: ctx.adminSession.email,
            action: "user.role",
            targetType: "user",
            targetId: String(target.id),
            metadata: { login: target.login, from: target.role, to: input.role },
          },
          tx
        );
      });
      invalidateUserContextCache(target.login);
      return { success: true };
    }),

  setSuspended: adminQuery
    .input(userInput.extend({ suspended: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      const target = await findTarget(input.userId);
      assertManageable(target, ctx.adminSession);
      const suspendedAt = input.suspended ? new Date() : null;
      await getDb().transaction(async (tx) => {
        await tx
          .insert(userActivity)
          .values({ userId: target.id, suspendedAt })
          .onConflictDoUpdate({ target: userActivity.userId, set: { suspendedAt } });
        await recordAudit(
          {
            actorEmail: ctx.adminSession.email,
            action: input.suspended ? "user.suspend" : "user.reactivate",
            targetType: "user",
            targetId: String(target.id),
            metadata: { login: target.login },
          },
          tx
        );
      });
      resetAppStatusCache();
      return { success: true };
    }),

  delete: adminQuery
    .input(userInput.extend({ confirmLogin: z.string().max(255) }))
    .mutation(async ({ input, ctx }) => {
      const target = await findTarget(input.userId);
      assertManageable(target, ctx.adminSession);
      if (input.confirmLogin !== target.login) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "The typed login does not match." });
      }
      const deleted = await getDb().transaction(async (tx) => {
        const sets = userRows(target.id);
        const counts = await countRows(sets, { db: tx });
        // Free the places this user held, since those counters are stored on the parent row.
        await tx.execute(sql`
          update ${habitatListings} set "availableSpots" = least("totalSpots", "availableSpots" + 1),
            status = 'AVAILABLE', "filledAt" = null
          where id in (select ${habitatBookings.listingId} from ${habitatBookings} where ${habitatBookings.userId} = ${target.id})
        `);
        await tx.execute(sql`
          update ${squadPosts} set "currentMembers" = greatest(1, "currentMembers" - 1)
          where id in (select ${squadRequests.postId} from ${squadRequests} where ${squadRequests.applicantId} = ${target.id} and ${squadRequests.status} = 'accepted')
        `);
        await deleteRows(tx, sets);
        await tx.update(notifications).set({ senderId: null }).where(eq(notifications.senderId, target.id));
        await tx.delete(users).where(eq(users.id, target.id));
        const summary = Object.fromEntries(
          counts.filter((row) => row.count > 0).map((row) => [row.label, row.count])
        );
        await recordAudit(
          {
            actorEmail: ctx.adminSession.email,
            action: "user.delete",
            targetType: "user",
            targetId: String(target.id),
            metadata: { login: target.login, deleted: summary },
          },
          tx
        );
        return summary;
      });
      invalidateUserContextCache(target.login);
      return { deleted };
    }),
});
