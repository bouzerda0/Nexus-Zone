import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { users } from "../../db/schema.js";
import { asc } from "drizzle-orm";
import { z } from "zod";

export const TalentsRouter = createRouter({
  getAllPublicProfiles: authedQuery
    .input(z.object({
      search: z.string().optional(),
      cohort: z.string().optional().nullable()
    }).optional())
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
        .orderBy(asc(users.id));

      const mappedUsers = allUsers.map((u) => {
        // Mocking cohort deterministically for now based on user ID
        const cohortNumber = (u.id % 6) + 1;
        const cohortString = `Cohort ${cohortNumber}`;

        return {
          ...u,
          cohort: cohortString,
          avatarUrl: u.avatarUrl || null,
          skills: u.skills ? (() => { try { return JSON.parse(u.skills); } catch { return []; } })() : [],
        };
      });

      if (input?.cohort) {
        return mappedUsers.filter(u => u.cohort === input.cohort);
      }

      return mappedUsers;
    }),
});
