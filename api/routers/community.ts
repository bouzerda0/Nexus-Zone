import { createRouter, authedQuery } from "../middleware";
import { getDb } from "../queries/connection";
import { users } from "@db/schema";
import { like, or, desc } from "drizzle-orm";
import { z } from "zod";

export const communityRouter = createRouter({
  getAllPublicProfiles: authedQuery
    .input(z.object({ search: z.string().optional() }).optional())
    .query(async ({ input }) => {
      const db = getDb();

      const allUsers = await db
        .select({
          id: users.id,
          login: users.login,
          avatarUrl: users.avatarUrl,
          bio: users.bio,
          skills: users.skills,
          githubUrl: users.githubUrl,
          linkedinUrl: users.linkedinUrl,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(desc(users.lastSignInAt));

      return allUsers.map((u) => ({
        ...u,
        avatarUrl: u.avatarUrl || null,
        skills: u.skills ? (() => { try { return JSON.parse(u.skills); } catch { return []; } })() : [],
      }));
    }),
});
