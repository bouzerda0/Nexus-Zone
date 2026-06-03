import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { eatsOrderSessions, eatsOrderItems, users } from "@db/schema";
import { eq, and, desc, sql, inArray, or } from "drizzle-orm";

export const eatsRouter = createRouter({
  // ─── Create a new group order session ──────────────────────────────
  createSession: authedQuery
    .input(
      z.object({
        restaurantName: z.string().min(1),
        menuUrl: z.string().url().optional(),
        deliveryFee: z.number().int().min(0).default(0),
        closesAt: z.string().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const db = getDb();

        const closesAtDate = new Date(input.closesAt);
        if (closesAtDate <= new Date()) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Closing time must be in the future",
          });
        }

        const result = await db.insert(eatsOrderSessions).values({
          hostId: ctx.user.id,
          restaurantName: input.restaurantName,
          menuUrl: input.menuUrl || null,
          deliveryFee: input.deliveryFee,
          closesAt: closesAtDate,
        });

        const insertedId = Number(result[0]?.insertId ?? 0);
        return { id: insertedId };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("Error in eats.createSession:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to create order session",
          cause: error,
        });
      }
    }),

  // ─── Get all active (OPEN or LOCKED) sessions ─────────────────────
  getActiveSessions: authedQuery.query(async () => {
    try {
      const db = getDb();

      const sessions = await db
        .select()
        .from(eatsOrderSessions)
        .where(
          or(
            eq(eatsOrderSessions.status, "OPEN"),
            eq(eatsOrderSessions.status, "LOCKED")
          )
        )
        .orderBy(desc(eatsOrderSessions.createdAt));

      if (sessions.length === 0) return [];

      const sessionIds = sessions.map((s) => s.id);
      const hostIds = [...new Set(sessions.map((s) => s.hostId))];

      // Fetch hosts
      const hosts = hostIds.length > 0
        ? await db.select().from(users).where(inArray(users.id, hostIds))
        : [];
      const hostMap = new Map(hosts.map((u) => [u.id, u]));

      // Count participants per session (distinct users who added items)
      const participantCounts = sessionIds.length > 0
        ? await db
            .select({
              sessionId: eatsOrderItems.sessionId,
              count: sql<number>`count(distinct ${eatsOrderItems.userId})`,
            })
            .from(eatsOrderItems)
            .where(inArray(eatsOrderItems.sessionId, sessionIds))
            .groupBy(eatsOrderItems.sessionId)
        : [];
      const countMap = new Map(
        participantCounts.map((pc) => [pc.sessionId, Number(pc.count)])
      );

      return sessions.map((session) => {
        const host = hostMap.get(session.hostId);
        return {
          ...session,
          host: host
            ? { ...host, avatarUrl: host.avatarUrl || null }
            : null,
          participantCount: countMap.get(session.id) ?? 0,
        };
      });
    } catch (error) {
      console.error("Error in eats.getActiveSessions:", error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch active sessions",
        cause: error,
      });
    }
  }),

  // ─── Add an item to an OPEN session ────────────────────────────────
  joinOrder: authedQuery
    .input(
      z.object({
        sessionId: z.number(),
        itemName: z.string().min(1),
        price: z.number().min(0),
        notes: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const db = getDb();

        // Verify session exists and is OPEN
        const [session] = await db
          .select()
          .from(eatsOrderSessions)
          .where(eq(eatsOrderSessions.id, input.sessionId));

        if (!session) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Order session not found",
          });
        }

        if (session.status !== "OPEN") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This order session is no longer accepting items",
          });
        }

        if (new Date(session.closesAt) < new Date()) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This order session has expired",
          });
        }

        const result = await db.insert(eatsOrderItems).values({
          sessionId: input.sessionId,
          userId: ctx.user.id,
          itemName: input.itemName,
          price: input.price.toFixed(2),
          notes: input.notes || null,
        });

        const insertedId = Number(result[0]?.insertId ?? 0);
        return { id: insertedId, message: "Item added to the order!" };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("Error in eats.joinOrder:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to add item to order",
          cause: error,
        });
      }
    }),

  // ─── Get full session details with all items and users ─────────────
  getSessionDetails: authedQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      try {
        const db = getDb();

        const [session] = await db
          .select()
          .from(eatsOrderSessions)
          .where(eq(eatsOrderSessions.id, input.id));

        if (!session) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Order session not found",
          });
        }

        // Fetch host
        const [host] = await db
          .select()
          .from(users)
          .where(eq(users.id, session.hostId));

        // Fetch all items for this session
        const items = await db
          .select()
          .from(eatsOrderItems)
          .where(eq(eatsOrderItems.sessionId, session.id))
          .orderBy(desc(eatsOrderItems.createdAt));

        // Fetch all users who added items
        const itemUserIds = [...new Set(items.map((i) => i.userId))];
        const itemUsers = itemUserIds.length > 0
          ? await db.select().from(users).where(inArray(users.id, itemUserIds))
          : [];
        const userMap = new Map(itemUsers.map((u) => [u.id, u]));

        // Calculate totals for bill splitting
        const itemsTotal = items.reduce(
          (sum, item) => sum + Number(item.price),
          0
        );
        const participantIds = [...new Set(items.map((i) => i.userId))];
        const participantCount = participantIds.length;
        const deliveryFeePerPerson =
          participantCount > 0
            ? Math.ceil(session.deliveryFee / participantCount)
            : session.deliveryFee;

        return {
          ...session,
          host: host
            ? { ...host, avatarUrl: host.avatarUrl || null }
            : null,
          items: items.map((item) => {
            const u = userMap.get(item.userId);
            return {
              ...item,
              price: Number(item.price),
              user: u ? { ...u, avatarUrl: u.avatarUrl || null } : null,
            };
          }),
          _summary: {
            itemsTotal,
            deliveryFee: session.deliveryFee,
            grandTotal: itemsTotal + session.deliveryFee,
            participantCount,
            deliveryFeePerPerson,
          },
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error("Error in eats.getSessionDetails:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to fetch session details",
          cause: error,
        });
      }
    }),

  // ─── Update a group order session (host only) ─────────────────────
  updateSession: authedQuery
    .input(
      z.object({
        id: z.number(),
        restaurantName: z.string().min(1).optional(),
        menuUrl: z.string().optional(),
        deliveryFee: z.number().int().min(0).optional(),
        closesAt: z.string().min(1).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const db = getDb();

        const [session] = await db
          .select()
          .from(eatsOrderSessions)
          .where(eq(eatsOrderSessions.id, input.id));

        if (!session) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Order session not found" });
        }
        if (session.hostId !== ctx.user.id) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Only the host can edit this session" });
        }

        const updateData: Record<string, any> = {};
        if (input.restaurantName !== undefined) updateData.restaurantName = input.restaurantName;
        if (input.menuUrl !== undefined) updateData.menuUrl = input.menuUrl || null;
        if (input.deliveryFee !== undefined) updateData.deliveryFee = input.deliveryFee;
        if (input.closesAt !== undefined) {
          const closesAtDate = new Date(input.closesAt);
          if (closesAtDate <= new Date()) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Closing time must be in the future" });
          }
          updateData.closesAt = closesAtDate;
        }

        await db.update(eatsOrderSessions).set(updateData).where(eq(eatsOrderSessions.id, input.id));

        return { success: true, message: "Session updated" };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to update session", cause: error });
      }
    }),
});
