import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery } from "../middleware.js";
import { env } from "../lib/env.js";
import { getDb } from "../queries/connection.js";
import { publicUserColumns } from "../lib/public-user.js";
import { users } from "../../db/schema.js";
import { eq } from "drizzle-orm";
import { saveUserIntraToken } from "../lib/audit-notifications.js";

const PROFILE_AND_XP_QUERY = `
  query {
    user {
      id
      login
      attrs
      events(
        where: { event: { path: { _nlike: "%piscine%" } } }
        order_by: { level: desc }
        limit: 1
      ) {
        level
      }
      xp_transactions: transactions(
        where: {
          type: { _eq: "xp" }
          path: { _nlike: "%piscine%" }
        }
        order_by: { createdAt: desc }
        limit: 1000
      ) {
        amount
        path
        createdAt
      }
      skill_transactions: transactions(
        where: {
          type: { _like: "skill_%" }
        }
        limit: 1000
      ) {
        type
        amount
        createdAt
      }
      level_transactions: transactions(
        where: {
          type: { _eq: "level" }
          path: { _nlike: "%piscine%" }
        }
        order_by: { amount: desc }
        limit: 1
      ) {
        amount
      }
    }
  }
`;

const profileColumns = {
  ...publicUserColumns,
  bio: users.bio,
  githubUrl: users.githubUrl,
  linkedinUrl: users.linkedinUrl,
  discordUsername: users.discordUsername,
  portfolioUrl: users.portfolioUrl,
  skills: users.skills,
  cohort: users.cohort,
  level: users.level,
  totalXp: users.totalXp,
  skillsData: users.skillsData,
  projectsData: users.projectsData,
};

export const zone01Router = createRouter({
  getProfile: authedQuery
    .input(z.object({ id: z.number().optional(), login: z.string().optional() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      let user;

      if (input.id) {
        [user] = await db.select(profileColumns).from(users).where(eq(users.id, input.id));
      } else if (input.login) {
        [user] = await db.select(profileColumns).from(users).where(eq(users.login, input.login));
      } else {
        [user] = await db.select(profileColumns).from(users).where(eq(users.id, ctx.user.id));
      }

      if (!user) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "User not found in Nexus database",
        });
      }

      if (!ctx.intraToken) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Missing Intra token. Cannot fetch profile data.",
        });
      }

      const PUBLIC_PROFILE_QUERY = `
        query getPublicProfile($login: String!) {
          user(where: {login: {_eq: $login}}) {
            attrs
            events(
              where: { event: { path: { _nlike: "%piscine%" } } }
              order_by: { level: desc }
              limit: 1
            ) {
              level
            }
            all_transactions: transactions(limit: 1000) {
              path
            }
            xp_transactions: transactions(
              where: {
                type: { _eq: "xp" }
                path: { _nlike: "%piscine%" }
              }
              order_by: { createdAt: desc }
              limit: 1000
            ) {
              amount
              path
              createdAt
            }
            skill_transactions: transactions(
              where: {
                type: { _like: "skill_%" }
              }
              limit: 1000
            ) {
              type
              amount
              createdAt
            }
            level_transactions: transactions(
              where: {
                type: { _eq: "level" }
                path: { _nlike: "%piscine%" }
              }
              order_by: { amount: desc }
              limit: 1
            ) {
              amount
            }
          }
        }
      `;

      try {
        const fetchWithRetry = async (url: string, options: any, retries = 3) => {
          for (let i = 0; i < retries; i++) {
            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 10000);
              const res = await fetch(url, { ...options, signal: controller.signal });
              clearTimeout(timeoutId);
              return res;
            } catch (err: any) {
              if (i === retries - 1) throw err;
              await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)));
            }
          }
          throw new Error("Unreachable");
        };

        const gqlRes = await fetchWithRetry(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ctx.intraToken}`,
          },
          body: JSON.stringify({
            query: PUBLIC_PROFILE_QUERY,
            variables: { login: user.login },
          }),
        });

        if (!gqlRes.ok) {
          throw new Error("Failed to reach Zone01 API");
        }

        const gqlData = (await gqlRes.json()) as any;
        
        if (gqlData.errors) {
          throw new Error("GraphQL validation failed");
        }

        const zoneUser = gqlData.data?.user?.[0];
        
        if (!zoneUser) {
           return {
             id: user.id,
             login: user.login,
             firstName: "",
             lastName: "",
             avatarUrl: user.avatarUrl,
             totalXp: user.totalXp ?? 0,
             recentTransactions: [],
             projects: (user.projectsData as any) || [],
             skillsData: (user.skillsData as any) || [],
             bio: user.bio,
             githubUrl: user.githubUrl,
             linkedinUrl: user.linkedinUrl,
             discordUsername: user.discordUsername,
             portfolioUrl: user.portfolioUrl,
             skills: user.skills,
             cohort: user.cohort,
             cohortName: null as string | null,
             level: typeof user.level === 'string' ? parseFloat(user.level) : (user.level ?? 0),
           };
        }

        const totalXp = zoneUser.xp_transactions?.reduce(
          (sum: number, tx: any) => sum + (tx.amount || 0),
          0
        ) || 0;

        const recentTransactions = (zoneUser.xp_transactions || [])
          .slice(0, 10)
          .map((tx: any) => ({
            amount: tx.amount,
            project: tx.path.split("/").pop() || "unknown",
            createdAt: tx.createdAt,
          }));

        const projects = (zoneUser.xp_transactions || [])
          .filter((tx: any) => {
            const pathLower = tx.path.toLowerCase();
            return !pathLower.includes("checkpoint") &&
                   !pathLower.includes("exercise") &&
                   !pathLower.includes("exam") &&
                   !pathLower.includes("piscine");
          })
          .map((tx: any) => ({
            amount: tx.amount,
            name: tx.path.split("/").pop() || "unknown",
            path: tx.path,
            createdAt: tx.createdAt,
          }));

        projects.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        let parsedCohort: string | null = null;
        let rawCohortName: string | null = null;

        if (zoneUser.groups && Array.isArray(zoneUser.groups)) {
          const cohortGroup = zoneUser.groups.find((g: any) => 
            g.group?.path?.toLowerCase().includes("cohort")
          );
          if (cohortGroup && cohortGroup.group?.path) {
            rawCohortName = cohortGroup.group.path;
            const match = rawCohortName?.match(/cohort-(\d+)/i);
            parsedCohort = match ? match[1] : null;
          }
        }

        let admissionDateIso: string | null = null;
        if (zoneUser.xp_transactions && zoneUser.xp_transactions.length > 0) {
          const sortedTxs = [...zoneUser.xp_transactions].sort(
            (a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          );
          admissionDateIso = sortedTxs[0].createdAt;
        }

        if (!parsedCohort && zoneUser.attrs) {
          const rawCohort = zoneUser.attrs.cohort || zoneUser.attrs.promo || zoneUser.attrs.Promo;
          if (typeof rawCohort === "string") {
            const match = rawCohort.match(/cohort[ -_]?(\d+)/i) || rawCohort.match(/oujda-(\d+)/i) || rawCohort.match(/(\d+)/);
            parsedCohort = match ? match[1] : rawCohort;
            rawCohortName = rawCohortName || rawCohort;
          } else if (typeof rawCohort === "number") {
            parsedCohort = rawCohort.toString();
            rawCohortName = rawCohortName || rawCohort.toString();
          }
        }

        let finalTotalXp = totalXp;
        let finalLevel = zoneUser.events?.[0]?.level ?? zoneUser.level_transactions?.[0]?.amount ?? 0;
        let finalCohort = parsedCohort;
        let finalSkillsData = zoneUser.skill_transactions || [];
        let finalProjectsData = projects;
        
        if (finalTotalXp > 0) {
           await db.update(users).set({
             totalXp: finalTotalXp,
             level: finalLevel.toString(),
             cohort: finalCohort,
             skillsData: finalSkillsData,
             projectsData: finalProjectsData
           }).where(eq(users.id, user.id));
        } else if (finalTotalXp === 0) {
           if ((user.totalXp ?? 0) > 0) {
             finalTotalXp = user.totalXp ?? 0;
             finalLevel = typeof user.level === 'string' ? parseFloat(user.level) : (user.level ?? 0);
             finalCohort = user.cohort ?? finalCohort;
             finalSkillsData = (user.skillsData as any) || [];
             finalProjectsData = (user.projectsData as any) || [];
           }
        }

        return {
          id: user.id,
          login: user.login,
          firstName: zoneUser.attrs?.firstName || "",
          lastName: zoneUser.attrs?.lastName || "",
          avatarUrl: user.avatarUrl,
          totalXp: finalTotalXp,
          recentTransactions,
          projects: finalProjectsData,
          skillsData: finalSkillsData,
          bio: user.bio,
          githubUrl: user.githubUrl,
          linkedinUrl: user.linkedinUrl,
          discordUsername: user.discordUsername,
          portfolioUrl: user.portfolioUrl,
          skills: user.skills,
          cohort: finalCohort,
          cohortName: rawCohortName,
          admissionDate: admissionDateIso,
          level: finalLevel,
        };
      } catch (err: any) {
        return {
          id: user.id,
          login: user.login,
          firstName: "User",
          lastName: "",
          avatarUrl: user.avatarUrl,
          totalXp: user.totalXp ?? 0,
          recentTransactions: [],
          projects: (user.projectsData as any) || [],
          skillsData: (user.skillsData as any) || [],
          bio: user.bio || "",
          githubUrl: user.githubUrl,
          linkedinUrl: user.linkedinUrl,
          discordUsername: user.discordUsername,
          portfolioUrl: user.portfolioUrl,
          skills: user.skills,
          cohort: user.cohort || null,
          cohortName: null,
          admissionDate: null,
          level: typeof user.level === 'string' ? parseFloat(user.level) : (user.level ?? 0),
        };
      }
    }),

  fetchProfile: authedQuery
    .input(
      z.object({
        identifier: z.string().min(1, "Username is required"),
        password: z.string().min(1, "Password is required"),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const domain = env.intraDomain;

      if (!domain) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "INTRA_DOMAIN is not configured",
        });
      }

      const encodedCredentials = Buffer.from(
        `${input.identifier}:${input.password}`,
        "utf-8"
      ).toString("base64");

      let signinRes: Response;
      try {
        signinRes = await fetch(`${domain}/api/auth/signin`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${encodedCredentials}`,
            "Content-Type": "application/json",
            "User-Agent": "NexusZone/1.0",
          },
          body: JSON.stringify({}),
        });
      } catch (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to reach Zone 01 authentication server",
        });
      }

      if (!signinRes.ok) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid Zone 01 credentials",
        });
      }

      let jwt = "";
      try {
        const text = await signinRes.text();
        if (text.startsWith("{")) {
          const json = JSON.parse(text);
          jwt = json.jwt || json.token || text;
        } else {
          jwt = text.replace(/"/g, "");
        }
      } catch {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to parse Zone 01 token",
        });
      }

      let gqlRes: Response;
      try {
        gqlRes = await fetch(
          `${domain}/api/graphql-engine/v1/graphql`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${jwt}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ query: PROFILE_AND_XP_QUERY }),
          }
        );
      } catch (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to reach Zone 01 GraphQL endpoint",
        });
      }

      if (!gqlRes.ok) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Zone 01 GraphQL request failed",
        });
      }

      const gqlData = (await gqlRes.json()) as any;

      if (gqlData.errors) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Zone 01 GraphQL returned errors",
        });
      }

      const user = gqlData?.data?.user?.[0] ?? gqlData?.data?.user;

      if (!user) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "No user data returned from Zone 01",
        });
      }

      let attrs = user.attrs || {};
      if (typeof attrs === "string") {
        try { attrs = JSON.parse(attrs); } catch { attrs = {}; }
      }
      const login: string = user.login ?? "";
      const firstName: string =
        attrs.firstName || attrs.first_name || attrs.givenName || "";
      const lastName: string =
        attrs.lastName || attrs.last_name || attrs.familyName || "";

      const baseDomain = domain.replace(/\/$/, "");
      const rawAvatar: string | null =
        attrs.avatarUrl || attrs.avatar || attrs.image || attrs.picture || null;
      const avatarUrl = rawAvatar
        ? rawAvatar.startsWith("http")
          ? rawAvatar
          : `${baseDomain}${rawAvatar.startsWith("/") ? "" : "/"}${rawAvatar}`
        : null;

      if (avatarUrl && input.identifier === ctx.user?.login) {
        try {
          const db = getDb();
          await db.update(users).set({ avatarUrl }).where(eq(users.id, ctx.user.id));
        } catch (err) {}
      }

      if (
        ctx.user?.login &&
        login &&
        login.toLowerCase() === ctx.user.login.toLowerCase()
      ) {
        try {
          await saveUserIntraToken({
            login: ctx.user.login,
            intraId: typeof user.id === "number" ? user.id : null,
            intraJwt: jwt,
          });
        } catch {
          // Non-fatal: continue returning profile payload
        }
      }

      const xpTransactions: Array<{
        amount: number;
        path: string;
        createdAt: string;
      }> = user.xp_transactions || [];

      const totalXp = xpTransactions.reduce(
        (sum: number, t: { amount: number }) => sum + t.amount,
        0
      );

      const recentTransactions = xpTransactions.slice(0, 10).map((t) => ({
        amount: t.amount,
        project: t.path.split("/").filter(Boolean).pop() || t.path,
        createdAt: t.createdAt,
      }));
      
      const level = user.events?.[0]?.level ?? user.level_transactions?.[0]?.amount ?? 0;

      return {
        login,
        firstName,
        lastName,
        avatarUrl,
        totalXp,
        level,
        recentTransactions,
        skillsData: user.skill_transactions || [],
      };
    }),

  updateProfile: authedQuery
    .input(
      z.object({
        bio: z.string().nullable().optional(),
        githubUrl: z.string().nullable().optional(),
        linkedinUrl: z.string().nullable().optional(),
        discordUsername: z.string().nullable().optional(),
        portfolioUrl: z.string().nullable().optional(),
        skills: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      
      const updateData: Record<string, any> = {};
      if (input.bio !== undefined) updateData.bio = input.bio;
      if (input.githubUrl !== undefined) updateData.githubUrl = input.githubUrl;
      if (input.linkedinUrl !== undefined) updateData.linkedinUrl = input.linkedinUrl;
      if (input.discordUsername !== undefined) updateData.discordUsername = input.discordUsername;
      if (input.portfolioUrl !== undefined) updateData.portfolioUrl = input.portfolioUrl;
      if (input.skills !== undefined) updateData.skills = input.skills;

      await db.update(users).set(updateData).where(eq(users.id, ctx.user.id));
      return { success: true };
    }),
});