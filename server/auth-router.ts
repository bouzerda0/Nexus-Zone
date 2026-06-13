import * as cookie from "cookie";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { SignJWT } from "jose";
import { eq } from "drizzle-orm";
import { Session } from "../contracts/constants.js";
import { getSessionCookieOptions } from "./lib/cookies.js";
import { createRouter, authedQuery, publicQuery } from "./middleware.js";
import { env } from "./lib/env.js";
import { getDb } from "./queries/connection.js";
import { users } from "../db/schema.js";

// ─── helpers ────────────────────────────────────────────────────────────────

async function issueSessionCookie(
  userId: number,
  expiresIn: string,
  maxAge: number,
  reqHeaders: Headers,
  resHeaders: Headers,
  extra?: Record<string, unknown>,
) {
  const sessionToken = await new SignJWT({ userId, ...extra })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(new TextEncoder().encode(env.jwtSecret));

  const opts = getSessionCookieOptions(reqHeaders);
  resHeaders.append(
    "set-cookie",
    cookie.serialize(Session.cookieName, sessionToken, {
      httpOnly: opts.httpOnly,
      path: opts.path,
      sameSite: opts.sameSite?.toLowerCase() as "lax" | "none",
      secure: opts.secure,
      maxAge,
    }),
  );
}

// ─── router ─────────────────────────────────────────────────────────────────

export const authRouter = createRouter({
  // ── auth.me ───────────────────────────────────────────────────────────────
  me: authedQuery.query(async ({ ctx }) => {
    let finalAvatarUrl = ctx.user.avatarUrl;

    // Skip avatar fetch for the guest demo account
    const isGuest = ctx.user.id === 999999;

    if (!finalAvatarUrl && !isGuest) {
      try {
        const domain = env.intraDomain;
        const gqlRes = await fetch(
          `${domain}/api/graphql-engine/v1/graphql`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: `
                query {
                  user(where: {login: {_eq: "${ctx.user.login}"}}) {
                    attrs
                  }
                }
              `,
            }),
          },
        );

        if (gqlRes.ok) {
          const gqlData = (await gqlRes.json()) as any;
          const intraUser = gqlData?.data?.user?.[0];
          if (intraUser) {
            let parsedAttrs = intraUser.attrs;
            if (typeof parsedAttrs === "string") {
              try { parsedAttrs = JSON.parse(parsedAttrs); } catch { parsedAttrs = {}; }
            }
            const rawAvatar =
              parsedAttrs?.avatarUrl ||
              parsedAttrs?.avatar ||
              parsedAttrs?.picture ||
              parsedAttrs?.image ||
              null;

            if (rawAvatar) {
              const hash = rawAvatar.includes("avatars/")
                ? rawAvatar.split("avatars/").pop()
                : rawAvatar.replace(/^\/(git\/avatars\/)?/, "");
              finalAvatarUrl = `https://learn.zone01oujda.ma/git/avatars/${hash}`;

              const db = getDb();
              await db
                .update(users)
                .set({ avatarUrl: finalAvatarUrl })
                .where(eq(users.id, ctx.user.id));
            }
          }
        }
      } catch (err) {
        console.error("Failed to fetch attrs dynamically in auth.me:", err);
      }
    }

    // Promote legacy raw hashes that slipped into the DB before the full-URL fix
    const safeAvatarUrl = finalAvatarUrl
      ? finalAvatarUrl.startsWith("http")
        ? finalAvatarUrl
        : `https://learn.zone01oujda.ma/git/avatars/${finalAvatarUrl}`
      : null;

    return { ...ctx.user, avatarUrl: safeAvatarUrl };
  }),

  // ── auth.login ────────────────────────────────────────────────────────────
  login: publicQuery
    .input(z.object({ identifier: z.string(), password: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const domain = env.intraDomain;

      if (!domain) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Domain is missing in .env",
        });
      }

      // ── Step 1: Basic-auth against Zone01 Intra ──────────────────────────
      const targetUrl = `${domain}/api/auth/signin`;
      const encodedCredentials = Buffer.from(
        `${input.identifier}:${input.password}`,
        "utf-8",
      ).toString("base64");

      let signinRes: Response;
      try {
        signinRes = await fetch(targetUrl, {
          method: "POST",
          headers: {
            Authorization: `Basic ${encodedCredentials}`,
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
        const errorText = await signinRes.text();
        console.error("Zone01 API Error:", signinRes.status, errorText.slice(0, 500));
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials" });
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
          message: "Failed to parse Intra token",
        });
      }

      // ── Step 2: Fetch GraphQL profile ─────────────────────────────────────
      const gqlRes = await fetch(
        `${domain}/api/graphql-engine/v1/graphql`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${jwt}`,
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
            `,
          }),
        },
      );

      if (!gqlRes.ok) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Failed to fetch user profile" });
      }

      const gqlData = (await gqlRes.json()) as any;
      const intraUser = gqlData?.data?.user?.[0] || gqlData?.data?.user;

      if (!intraUser?.id) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Invalid GraphQL response from Intra",
        });
      }

      // ── Step 3: Parse attrs & build avatar URL ────────────────────────────
      let parsedAttrs = intraUser.attrs;
      if (typeof parsedAttrs === "string") {
        try { parsedAttrs = JSON.parse(parsedAttrs); } catch { parsedAttrs = {}; }
      }

      const rawAvatar =
        parsedAttrs?.avatarUrl ||
        parsedAttrs?.avatar ||
        parsedAttrs?.picture ||
        parsedAttrs?.image ||
        null;
      const avatarHash = rawAvatar
        ? rawAvatar.includes("avatars/")
          ? rawAvatar.split("avatars/").pop()
          : rawAvatar.replace(/^\/(git\/avatars\/)?/, "")
        : null;
      const avatarUrl = avatarHash
        ? `https://learn.zone01oujda.ma/git/avatars/${avatarHash}`
        : null;

      // ── Step 4: Upsert local user ──────────────────────────────────────────
      const db = getDb();
      let [localUser] = await db
        .select()
        .from(users)
        .where(eq(users.intraId, intraUser.id));

      if (localUser) {
        const updateData = {
          login: intraUser.login,
          email: intraUser.email || localUser.email,
          avatarUrl,
          lastSignInAt: new Date(),
        };
        await db.update(users).set(updateData).where(eq(users.id, localUser.id));
        localUser = { ...localUser, ...updateData };
      } else {
        const [insertResult] = await db.insert(users).values({
          intraId: intraUser.id,
          login: intraUser.login,
          email: intraUser.email || "no-email@local",
          avatarUrl,
        });
        const [newUser] = await db
          .select()
          .from(users)
          .where(eq(users.id, insertResult.insertId));
        localUser = newUser;
      }

      if (!localUser) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to create user in DB",
        });
      }

      // ── Step 5: Issue session cookie ───────────────────────────────────────
      await issueSessionCookie(
        localUser.id,
        "30d",
        30 * 24 * 60 * 60,
        ctx.req.headers,
        ctx.resHeaders,
      );

      // Also store the intra JWT so downstream routers can use it
      const opts = getSessionCookieOptions(ctx.req.headers);
      ctx.resHeaders.append(
        "set-cookie",
        cookie.serialize("intra_token", jwt, {
          httpOnly: opts.httpOnly,
          path: opts.path,
          sameSite: opts.sameSite?.toLowerCase() as "lax" | "none",
          secure: opts.secure,
          maxAge: 30 * 24 * 60 * 60,
        }),
      );

      return { success: true, user: localUser };
    }),

  // ── auth.loginDemo ────────────────────────────────────────────────────────
  loginDemo: publicQuery.mutation(async ({ ctx }) => {
    const db = getDb();
    const DEMO_LOGIN = "guest_demo";

    // Find or lazily create the shared guest account
    let [demoUser] = await db
      .select()
      .from(users)
      .where(eq(users.login, DEMO_LOGIN));

    if (!demoUser) {
      const [insertResult] = await db.insert(users).values({
        intraId: 0,           // 0 = not a real Zone01 account
        login: DEMO_LOGIN,
        email: "demo@nexus-01.xyz",
        avatarUrl: null,
      });
      const [created] = await db
        .select()
        .from(users)
        .where(eq(users.id, insertResult.insertId));
      demoUser = created;
    }

    if (!demoUser) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Could not initialise demo session",
      });
    }

    // 2-hour short-lived session for guests
    await issueSessionCookie(
      demoUser.id,
      "2h",
      2 * 60 * 60,
      ctx.req.headers,
      ctx.resHeaders,
      { role: "guest" },
    );

    return { success: true, user: demoUser };
  }),

  // ── auth.logout ───────────────────────────────────────────────────────────
  logout: authedQuery.mutation(async ({ ctx }) => {
    const opts = getSessionCookieOptions(ctx.req.headers);
    const clearCookie = (name: string) =>
      ctx.resHeaders.append(
        "set-cookie",
        cookie.serialize(name, "", {
          httpOnly: opts.httpOnly,
          path: opts.path,
          sameSite: opts.sameSite?.toLowerCase() as "lax" | "none",
          secure: opts.secure,
          maxAge: 0,
        }),
      );

    clearCookie(Session.cookieName);
    clearCookie("intra_token");

    return { success: true };
  }),
});