import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { User } from "../db/schema.js";
import { users } from "../db/schema.js";
import { getDb } from "./queries/connection.js";
import { eq } from "drizzle-orm";
import { decodeJwt } from "jose";
import {
  cleanCookieToken,
  readSessionTokenFromCookieHeader,
} from "./lib/session.js";
import { checkZone01Token, verifyNexusSessionCookie } from "./lib/auth-helpers.js";
import { unsealIntraJwt } from "./lib/intra-token.js";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  user?: User;
  intraToken?: string;
  /** Zone01 could not be reached, so the token was neither accepted nor rejected. */
  authUnavailable?: boolean;
};

const USER_CTX_CACHE_TTL_MS = 30_000;
const userCtxCache = new Map<string, { user: User; expiresAt: number }>();

export function invalidateUserContextCache(login: string): void {
  const key = login.trim().toLowerCase();
  if (!key) return;
  userCtxCache.delete(`login:${key}`);
}

function buildFallbackUser(
  userId: number | string,
  login: unknown,
  email?: string,
): User {
  const numId = Number(userId);
  const safeId = Number.isFinite(numId) ? numId : 0;
  return {
    id: safeId > 0 ? -safeId : -1,
    intraId: safeId,
    login: String(login || "user"),
    email: email ? email.trim().toLowerCase() : null,
    role: "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignInAt: new Date(),
  } as User;
}

export async function createContext(
  opts: FetchCreateContextFnOptions
): Promise<TrpcContext> {
  const ctx: TrpcContext = { req: opts.req, resHeaders: opts.resHeaders };

  // Admin procedures only read the signed cookie, so skip the Zone01 round trip.
  if (new URL(opts.req.url).pathname.startsWith("/api/trpc/admin.")) return ctx;

  try {
    const authHeader = opts.req.headers.get("authorization");
    const cookieToken = readSessionTokenFromCookieHeader(opts.req.headers.get("cookie"));
    let token = "";
    let fromBearer = false;

    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = cleanCookieToken(authHeader.slice(7));
      fromBearer = Boolean(token);
    }
    if (!token) {
      token = cookieToken;
    }

    if (!token) {
      return ctx;
    }

    // Check signed Nexus session cookie first when token is a Nexus-scoped HS256 JWT.
    let payload: Record<string, unknown> | null = null;
    try {
      payload = decodeJwt(token) as Record<string, unknown>;
    } catch {
      payload = null;
    }

    if (payload && payload.scope === "nexus-session") {
      const verified = await verifyNexusSessionCookie(token);
      if (!verified) return ctx;
      const loginKey = verified.login.trim().toLowerCase();
      const cacheKey = `login:${loginKey}`;
      const cached = userCtxCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        ctx.user = cached.user;
      } else {
        try {
          const db = getDb();
          const [user] = await Promise.race([
            db.select().from(users).where(eq(users.login, verified.login)),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("Database connection timeout")), 2000)
            ),
          ]);
          const resolved = user ?? buildFallbackUser(verified.intraId ?? 0, verified.login, verified.email);
          userCtxCache.set(cacheKey, {
            user: resolved,
            expiresAt: Date.now() + USER_CTX_CACHE_TTL_MS,
          });
          ctx.user = resolved;
        } catch {
          ctx.user = buildFallbackUser(verified.intraId ?? 0, verified.login, verified.email);
        }
      }
      try {
        const sealed = ctx.user?.intraJwtSealed;
        if (sealed) {
          const unsealed = unsealIntraJwt(sealed);
          if (unsealed) ctx.intraToken = unsealed;
        }
      } catch {
        // Non-fatal
      }
      return ctx;
    }

    const zone01 = await checkZone01Token(token);
    if (zone01.status !== "valid") {
      ctx.authUnavailable = zone01.status === "unavailable";
      return ctx;
    }

    ctx.intraToken = token;
    const { login, intraId } = zone01;
    const cacheKey = intraId ? `intra:${intraId}` : `login:${login.toLowerCase()}`;
    const cached = userCtxCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      ctx.user = cached.user;
    } else {
      try {
        const [user] = await Promise.race([
          getDb()
            .select()
            .from(users)
            .where(intraId ? eq(users.intraId, intraId) : eq(users.login, login)),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Database connection timeout")), 2000)
          ),
        ]);
        if (user) {
          userCtxCache.set(cacheKey, { user, expiresAt: Date.now() + USER_CTX_CACHE_TTL_MS });
        }
        ctx.user = user ?? buildFallbackUser(intraId ?? 0, login);
      } catch (dbError) {
        console.error("Database connection failed for user validation:", dbError);
        ctx.user = buildFallbackUser(intraId ?? 0, login);
      }
    }

    // If Bearer Intra JWT lacked a DB-backed email, enrich from a verified HttpOnly nexus_session cookie.
    if (fromBearer && cookieToken && (!ctx.user?.email || ctx.user.id <= 0)) {
      const verifiedCookie = await verifyNexusSessionCookie(cookieToken);
      if (
        verifiedCookie?.email &&
        ctx.user &&
        verifiedCookie.login.toLowerCase() === login.toLowerCase()
      ) {
        ctx.user = {
          ...ctx.user,
          email: ctx.user.email || verifiedCookie.email,
        };
      }
    }
  } catch (err) {
    console.error("Context auth error:", err);
  }

  return ctx;
}

