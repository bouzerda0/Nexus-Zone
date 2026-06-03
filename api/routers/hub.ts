import { z } from "zod";
import { createRouter, authedQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { forumPosts, users } from "@db/schema";
import { eq, desc, inArray } from "drizzle-orm";

export const hubRouter = createRouter({
  activityFeed: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    
    // Pull recent Event posts sorted by date
    const events = await db
      .select()
      .from(forumPosts)
      .where(eq(forumPosts.postType, "EVENT"))
      .orderBy(desc(forumPosts.createdAt));

    if (events.length === 0) return [];

    const userIds = [...new Set(events.map((e) => e.userId))];
    const eventUsers = userIds.length > 0
      ? await db.select().from(users).where(inArray(users.id, userIds))
      : [];
    const userMap = new Map(eventUsers.map((u) => [u.id, u]));

    return events.map((event) => {
      const u = userMap.get(event.userId);
      return {
        ...event,
        user: u ? { ...u, avatarUrl: u.avatarUrl || null } : null,
      };
    });
  }),
});
