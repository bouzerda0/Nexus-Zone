import { createRouter, authedQuery } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { publicUserColumns } from "../lib/public-user.js";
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
          ...publicUserColumns,
          bio: users.bio,
          skills: users.skills,
          githubUrl: users.githubUrl,
          linkedinUrl: users.linkedinUrl,
          cohort: users.cohort,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(asc(users.id));

      const mappedUsers = allUsers.map(({ createdAt, ...u }) => {
        const createdIso = createdAt instanceof Date
          ? createdAt.toISOString()
          : (typeof createdAt === "string" ? createdAt : "");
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
