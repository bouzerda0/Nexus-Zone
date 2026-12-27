import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { User } from "../db/schema.js";
import { users } from "../db/schema.js";
import { getDb } from "./queries/connection.js";
import { eq } from "drizzle-orm";
import { decodeJwt } from "jose";
import {
  cleanCookieToken,
  isJwtExpired,
  readSessionTokenFromCookieHeader,
} from "./lib/session.js";
import { verifyNexusSessionCookie } from "./lib/auth-helpers.js";
import { unsealIntraJwt } from "./lib/intra-token.js";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  user?: User;
  intraToken?: string;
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

    // Standard Zone01 / JWT path: reject expired tokens immediately.
    if (payload && typeof payload.exp === "number" && isJwtExpired(token)) {
      return ctx;
    }

    if (!payload) {
      // Only treat opaque non-JWT tokens from explicit Bearer header as legacy fallback.
      if (fromBearer) {
        ctx.intraToken = token;
        ctx.user = buildFallbackUser(0, "user");
      }
      return ctx;
    }

    ctx.intraToken = token;

    // Zone01 JWTs use `sub` for user ID, but some may use other fields
    const userId = payload.sub || payload.userId || payload.id;
    const login =
      payload.login || payload.username || payload.name || payload.sub || "user";

    if (userId) {
      const numericId = Number(userId);
      const now = Date.now();
      const cacheKey = Number.isFinite(numericId) && numericId > 0
        ? `intra:${numericId}`
        : `login:${String(login).trim().toLowerCase()}`;
      const cached = userCtxCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        ctx.user = cached.user;
        return ctx;
      }

      try {
        const db = getDb();
        const dbQueryPromise =
          Number.isFinite(numericId) && numericId > 0
            ? db.select().from(users).where(eq(users.intraId, numericId))
            : db.select().from(users).where(eq(users.login, String(login)));
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Database connection timeout")), 2000)
        );
        const [user] = await Promise.race([dbQueryPromise, timeoutPromise]);
        if (user) {
          userCtxCache.set(cacheKey, {
            user,
            expiresAt: Date.now() + USER_CTX_CACHE_TTL_MS,
          });
          ctx.user = user;
        } else {
          ctx.user = buildFallbackUser(numericId, login);
        }
      } catch (dbError) {
        console.error("Database connection failed for user validation:", dbError);
        ctx.user = buildFallbackUser(numericId, login);
      }
    } else {
      ctx.user = buildFallbackUser(0, login);
    }

    // If Bearer Intra JWT lacked a DB-backed email, enrich from a verified HttpOnly nexus_session cookie.
    if (fromBearer && cookieToken && (!ctx.user?.email || ctx.user.id <= 0)) {
      const verifiedCookie = await verifyNexusSessionCookie(cookieToken);
      if (verifiedCookie?.email && ctx.user) {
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

