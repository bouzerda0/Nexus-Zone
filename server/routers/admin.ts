import { z } from "zod";
import { createRouter, adminQuery, rateLimitedPublicMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { users } from "../../db/schema.js";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { env, getAdminEmails } from "../lib/env.js";
import {
  NEXUS_SESSION_COOKIE_NAME,
  isAdminSessionSigningConfigured,
  signNexusSessionCookie,
} from "../lib/auth-helpers.js";
import { saveUserIntraToken } from "../lib/audit-notifications.js";
import {
  cleanCookieToken,
  getSessionCookieOptionsForRequest,
  isJwtExpired,
  serializeClearSessionCookie,
  serializeSessionCookie,
} from "../lib/session.js";
import { invalidateUserContextCache } from "../context.js";
import { recordLogin } from "../lib/analytics.js";
import { hasRealDatabase } from "../lib/discord-announcements.js";
import { analyticsRouter } from "./admin/analytics.js";
import { announcementsAdminRouter } from "./admin/announcements.js";
import { contentRouter } from "./admin/content.js";
import { operationsRouter } from "./admin/operations.js";
import { overviewRouter } from "./admin/overview.js";
import { systemRouter } from "./admin/system.js";
import { usersRouter } from "./admin/users.js";

// ─── Admin Router ─────────────────────────────────────────────────
// All procedures use `adminQuery` which enforces:
//   1. A valid server-signed nexus_session cookie (Zone01 tokens are ignored)
//   2. The email signed into that cookie is listed in ADMIN_EMAILS
// Requests failing (1) get UNAUTHORIZED; requests failing (2) get FORBIDDEN.

export const adminRouter = createRouter({
  // ── Admin Login Mutation ────────────────────────────────────────
  login: rateLimitedPublicMutation
    .input(z.object({ identifier: z.string(), password: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      let authenticatedUser: typeof users.$inferSelect | null = null;

      const cleanIdentifier = input.identifier.trim();
      if (!cleanIdentifier || !input.password) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Username and password are required",
        });
      }

      if (!isAdminSessionSigningConfigured()) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Admin access is not configured. Set JWT_SECRET in your environment.",
        });
      }

      // Guest demo login bypass is disallowed for admin console
      if (cleanIdentifier === "guest@demo.com" && input.password === "guest123") {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Guest user is not authorized as admin",
        });
      }

      // Dev-only login bypass for seeded users (useful for testing admin console)
      let isDevBypass = false;
      let jwt = "";
      if (process.env.NODE_ENV !== "production" && input.password === "testpassword123") {
        const [localUser] = await db.select().from(users).where(eq(users.login, cleanIdentifier));
        if (localUser) {
          authenticatedUser = localUser;
          isDevBypass = true;
        }
      }

      if (!isDevBypass) {
        const domain = (
          process.env.INTRA_DOMAIN ||
          process.env.VITE_INTRA_DOMAIN ||
          env.intraDomain
        )
          .trim()
          .replace(/\/$/, "");
        if (!domain) {
          console.error("Auth Error: INTRA_DOMAIN or VITE_INTRA_DOMAIN is missing in environment variables");
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Domain is missing in .env",
          });
        }

        const targetUrl = `${domain}/api/auth/signin`;
        const encodedCredentials = Buffer.from(`${cleanIdentifier}:${input.password}`, "utf-8").toString("base64");

        let signinRes: Response;
        try {
          signinRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Authorization": `Basic ${encodedCredentials}`,
              "User-Agent": "SuperApp-Zone01/1.0",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({}),
          });
        } catch (error) {
          console.error("Fetch crashed:", error);
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Network fetch failed. Check backend console.",
          });
        }

        if (!signinRes.ok) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Invalid credentials",
          });
        }

        try {
          const text = (await signinRes.text()).trim();
          let candidate = text;
          if (text.startsWith("{")) {
            const json = JSON.parse(text) as { jwt?: unknown; token?: unknown; access_token?: unknown };
            const extracted = json.jwt ?? json.token ?? json.access_token;
            if (typeof extracted === "string") {
              candidate = extracted;
            }
          }
          jwt = cleanCookieToken(candidate);
        } catch {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Failed to parse Intra token",
          });
        }

        if (!jwt || isJwtExpired(jwt)) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Received invalid or expired Intra token",
          });
        }

        // Fetch GraphQL profile
        const gqlRes = await fetch(`${domain}/api/graphql-engine/v1/graphql`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${jwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: `
              query {
                user {
                  id
                  login
                  attrs
                  email
                }
              }
            `
          })
        });

        if (!gqlRes.ok) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Failed to fetch user profile",
          });
        }

        const gqlData = await gqlRes.json() as any;
        const intraUser = gqlData?.data?.user?.[0] || gqlData?.data?.user;

        if (!intraUser || !intraUser.id) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Invalid GraphQL response from Intra",
          });
        }

        let parsedAttrs = intraUser.attrs;
        if (typeof parsedAttrs === "string") {
          try {
            parsedAttrs = JSON.parse(parsedAttrs);
          } catch {
            parsedAttrs = {};
          }
        }

        const rawAvatar = parsedAttrs?.avatarUrl || parsedAttrs?.avatar || parsedAttrs?.picture || parsedAttrs?.image || null;
        const avatarHash = rawAvatar 
          ? (rawAvatar.includes("avatars/") ? rawAvatar.split("avatars/").pop() : rawAvatar.replace(/^\/(git\/avatars\/)?/, "")) 
          : null;
        const avatarUrl = avatarHash ? `${domain}/git/avatars/${avatarHash}` : null;

        const resolvedIntraEmail = (
          (typeof intraUser.email === "string" ? intraUser.email : "") ||
          (typeof parsedAttrs?.email === "string" ? parsedAttrs.email : "") ||
          (typeof parsedAttrs?.mail === "string" ? parsedAttrs.mail : "")
        ).trim();

        // Upsert user
        const [localUser] = await db.select().from(users).where(eq(users.intraId, intraUser.id));

        if (localUser) {
          const updateData = {
            login: intraUser.login,
            email: resolvedIntraEmail || localUser.email,
            avatarUrl: avatarUrl,
            lastSignInAt: new Date(),
          };
          await db.update(users).set(updateData).where(eq(users.id, localUser.id));
          authenticatedUser = { ...localUser, ...updateData };
        } else {
          const [insertResult] = await db.insert(users).values({
            intraId: intraUser.id,
            login: intraUser.login,
            email: resolvedIntraEmail || "no-email@local",
            avatarUrl: avatarUrl,
          }).returning();
          authenticatedUser = insertResult;
        }
      }

      if (!authenticatedUser) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid credentials",
        });
      }

      const adminEmails = getAdminEmails();
      const userEmail = authenticatedUser.email?.trim().toLowerCase() ?? "";


      if (adminEmails.length === 0) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Admin access is not configured. Set ADMIN_EMAILS in your environment.",
        });
      }

      if (!userEmail || !adminEmails.includes(userEmail)) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Unauthorized: Access denied.",
        });
      }

      // Update role in DB
      if (authenticatedUser.role !== "admin") {
        await db.update(users).set({ role: "admin" }).where(eq(users.id, authenticatedUser.id));
        authenticatedUser.role = "admin";
      }

      // Persist sealed Intra token (best effort) and clear stale context cache entry
      if (jwt) {
        try {
          await saveUserIntraToken({
            login: authenticatedUser.login,
            intraId: authenticatedUser.intraId,
            intraJwt: jwt,
          });
        } catch {
          // Non-fatal when DB is unavailable
        }
      }
      invalidateUserContextCache(authenticatedUser.login);

      // Issue the standard HttpOnly nexus_session cookie (partitioned on HTTPS for iframe previews)
      const sessionToken = await signNexusSessionCookie({
        login: authenticatedUser.login,
        email: userEmail,
        intraId: authenticatedUser.intraId,
      });
      const cookieOpts = getSessionCookieOptionsForRequest(
        ctx.req.headers,
        12 * 60 * 60,
        ctx.req.url
      );
      ctx.resHeaders.append(
        "set-cookie",
        serializeSessionCookie(NEXUS_SESSION_COOKIE_NAME, sessionToken, cookieOpts)
      );

      await recordLogin(authenticatedUser.login, "admin", ctx.req.headers.get("user-agent"));

      return { success: true, token: jwt || undefined };
    }),

  session: adminQuery.query(({ ctx }) => ({
    ...ctx.adminSession,
    databaseConnected: hasRealDatabase(),
  })),

  logout: adminQuery.mutation(({ ctx }) => {
    ctx.resHeaders.append(
      "set-cookie",
      serializeClearSessionCookie(ctx.req.headers, ctx.req.url)
    );
    return { success: true };
  }),

  overview: overviewRouter,
  analytics: analyticsRouter,
  users: usersRouter,
  content: contentRouter,
  announcements: announcementsAdminRouter,
  operations: operationsRouter,
  system: systemRouter,
});
