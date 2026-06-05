import { z } from "zod";
import { createRouter, authedQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { notifications, pushSubscriptions } from "@db/schema";
import { eq, desc } from "drizzle-orm";
import webpush from "web-push";

const vapidPublicKey = process.env.VITE_PUBLIC_VAPID_KEY;
const vapidPrivateKey = process.env.PRIVATE_VAPID_KEY;
const vapidContact = process.env.CONTACT_EMAIL || "mailto:admin@nexus-zone.app";

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(vapidContact, vapidPublicKey, vapidPrivateKey);
}
import { eq, desc } from "drizzle-orm";

export const notificationsRouter = createRouter({
  getUnread: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const unreadNotifications = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, ctx.user.id))
      .where(eq(notifications.read, false))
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
          .set({ read: true })
          .where(eq(notifications.id, input.id))
          .where(eq(notifications.userId, ctx.user.id));
      } else {
        await db
          .update(notifications)
          .set({ read: true })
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

export async function triggerNotification(params: {
  userId: number;
  type: "POLL" | "EVENT" | "TRANSIT" | "EAT" | "MATCH";
  title: string;
  message: string;
  link?: string;
}) {
  const db = getDb();
  await db.insert(notifications).values({
    userId: params.userId,
    type: params.type,
    title: params.title,
    message: params.message,
    link: params.link,
  });

  try {
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, params.userId));

    if (subs.length > 0 && vapidPublicKey && vapidPrivateKey) {
      const payload = JSON.stringify({
        title: params.title,
        body: params.message,
        url: params.link || "/",
      });

      const pushPromises = subs.map((sub) => 
        webpush.sendNotification({
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth }
        }, payload).catch(async (error) => {
          if (error.statusCode === 410 || error.statusCode === 404) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          }
        })
      );
      
      await Promise.all(pushPromises);
    }
  } catch (error) {
    console.error("Failed to send push notifications:", error);
  }
}
