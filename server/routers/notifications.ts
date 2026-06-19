import { z } from "zod";
import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { notifications, users, squadPosts, pushSubscriptions } from "../../db/schema.js";
import { eq, and, desc } from "drizzle-orm";

export const notificationsRouter = createRouter({
  getUnread: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    
    const unreadNotifications = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        senderId: notifications.senderId,
        type: notifications.type,
        postId: notifications.postId,
        isRead: notifications.isRead,
        createdAt: notifications.createdAt,
        senderLogin: users.login,
        senderAvatarUrl: users.avatarUrl,
        projectName: squadPosts.projectName,
      })
      .from(notifications)
      .innerJoin(users, eq(notifications.senderId, users.id))
      .innerJoin(squadPosts, eq(notifications.postId, squadPosts.id))
      .where(
        and(
          eq(notifications.userId, ctx.user.id),
          eq(notifications.isRead, false)
        )
      )
      .orderBy(desc(notifications.createdAt));
      
    return unreadNotifications;
  }),

  markAsRead: authedQuery
    .input(z.object({ id: z.number().optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      if (input.id) {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(
            and(
              eq(notifications.id, input.id),
              eq(notifications.userId, ctx.user.id)
            )
          );
      } else {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(eq(notifications.userId, ctx.user.id));
      }
      return { success: true };
    }),

  savePushSubscription: authedQuery
    .input(z.object({
      endpoint: z.string(),
      keys: z.object({
        p256dh: z.string(),
        auth: z.string(),
      })
    }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      
      const existing = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, input.endpoint));

      if (existing.length === 0) {
        await db.insert(pushSubscriptions).values({
          userId: ctx.user.id,
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
        });
      } else if (existing[0].userId !== ctx.user.id) {
        await db.update(pushSubscriptions)
          .set({ userId: ctx.user.id })
          .where(eq(pushSubscriptions.endpoint, input.endpoint));
      }
      return { success: true };
    }),
});
