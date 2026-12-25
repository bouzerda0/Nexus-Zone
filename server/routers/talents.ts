import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { users } from "../../db/schema.js";
import { asc } from "drizzle-orm";
import { z } from "zod";
import { classifyTalentCohort, normalizeCohortFilter, UNKNOWN_COHORT } from "../../src/lib/cohorts.js";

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
          cohort: users.cohort,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(asc(users.id));

      const mappedUsers = allUsers.map((u) => {
        const createdIso = u.createdAt instanceof Date
          ? u.createdAt.toISOString()
          : (typeof u.createdAt === "string" ? u.createdAt : "");
        const classified = classifyTalentCohort(createdIso, u.cohort);

        return {
          ...u,
          cohort: classified.cohort || UNKNOWN_COHORT,
          avatarUrl: u.avatarUrl || null,
          skills: u.skills ? (() => { try { return JSON.parse(u.skills); } catch { return []; } })() : [],
        };
      });

      const normalizedFilter = normalizeCohortFilter(input?.cohort);
      if (normalizedFilter !== "All") {
        return mappedUsers.filter((u) => u.cohort === normalizedFilter);
      }

      return mappedUsers;
    }),
});
