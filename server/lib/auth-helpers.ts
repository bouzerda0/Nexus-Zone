import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import { decodeJwtExpSeconds, readSessionTokenFromCookieHeader } from "./session.js";

export const NEXUS_SESSION_COOKIE_NAME = "nexus_session";

let ephemeralSessionSigningSecret: string | null = null;

function getSessionSigningSecret(): string {
  const configured =
    process.env.JWT_SECRET?.trim() ||
    env.jwtSecret?.trim() ||
    process.env.CRON_SECRET?.trim();
  if (configured) return configured;
  if (!ephemeralSessionSigningSecret) {
    ephemeralSessionSigningSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralSessionSigningSecret;
}

function getSessionSigningKey(): Uint8Array {
  return new TextEncoder().encode(getSessionSigningSecret());
}

export function verifySecretToken(
  provided: string | undefined,
  expectedSecret: string
): boolean {
  if (!provided || !expectedSecret) return false;
  const trimmed = provided.trim();
  if (!trimmed) return false;

  const providedHash = crypto.createHash("sha256").update(trimmed).digest();
  const expectedHash = crypto.createHash("sha256").update(expectedSecret).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

export function verifyBearerSecret(
  authorizationHeader: string | undefined,
  expectedSecret: string
): boolean {
  if (!authorizationHeader || !expectedSecret) return false;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return verifySecretToken(match[1], expectedSecret);
}

export async function signNexusSessionCookie(params: {
  login: string;
  email?: string | null;
  intraId?: number | null;
}): Promise<string> {
  const cleanLogin = params.login.trim();
  const cleanEmail =
    typeof params.email === "string" && params.email.trim()
      ? params.email.trim().toLowerCase()
      : undefined;
  const cleanIntraId =
    typeof params.intraId === "number" && Number.isFinite(params.intraId) && params.intraId > 0
      ? params.intraId
      : undefined;
  return new SignJWT({
    login: cleanLogin,
    scope: "nexus-session",
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(cleanIntraId ? { intraId: cleanIntraId } : {}),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(cleanLogin)
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(getSessionSigningKey());
}

export async function verifyNexusSessionCookie(
  signedToken: string | undefined
): Promise<{ login: string; email?: string; intraId?: number } | null> {
  if (!signedToken) return null;
  try {
    const { payload } = await jwtVerify(signedToken, getSessionSigningKey(), {
      algorithms: ["HS256"],
    });
    if (payload.scope !== "nexus-session") return null;
    const login = typeof payload.login === "string" ? payload.login.trim() : "";
    if (!login) return null;
    const email =
      typeof payload.email === "string" && payload.email.trim()
        ? payload.email.trim().toLowerCase()
        : undefined;
    const intraId =
      typeof payload.intraId === "number" && Number.isFinite(payload.intraId) && payload.intraId > 0
        ? payload.intraId
        : undefined;
    return { login, email, intraId };
  } catch {
    return null;
  }
}

/**
 * Admin sessions only trust an explicitly configured JWT_SECRET. Unlike
 * getSessionSigningSecret() there is no default, CRON_SECRET or ephemeral
 * fallback: when it is missing, admin access fails closed.
 */
export function isAdminSessionSigningConfigured(): boolean {
  return Boolean(process.env.JWT_SECRET?.trim());
}

/**
 * Strictly verify the server-signed nexus_session cookie for admin access.
 * Reads the Cookie header only (never Authorization), so Zone01 tokens are
 * rejected. Returns null when missing, expired, malformed or wrongly signed.
 */
export async function verifyAdminSessionCookie(
  cookieHeader: string | null | undefined
): Promise<{ login: string; email: string | null } | null> {
  const secret = process.env.JWT_SECRET?.trim();
  const token = readSessionTokenFromCookieHeader(cookieHeader);
  if (!secret || !token) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      requiredClaims: ["exp"],
    });
    if (payload.scope !== "nexus-session") return null;
    const login = typeof payload.login === "string" ? payload.login.trim() : "";
    if (!login) return null;
    const email =
      typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    return { login, email: email || null };
  } catch {
    return null;
  }
}

const VERIFIED_JWT_CACHE_TTL_MS = 60_000;
const VERIFIED_JWT_CACHE_MAX_ENTRIES = 500;
const verifiedJwtCache = new Map<string, { login: string; expiresAtMs: number }>();

function pruneVerifiedJwtCache(nowMs: number): void {
  if (verifiedJwtCache.size < VERIFIED_JWT_CACHE_MAX_ENTRIES) return;
  for (const [key, entry] of verifiedJwtCache.entries()) {
    if (entry.expiresAtMs <= nowMs) {
      verifiedJwtCache.delete(key);
    }
  }
  while (verifiedJwtCache.size >= VERIFIED_JWT_CACHE_MAX_ENTRIES) {
    const oldestKey = verifiedJwtCache.keys().next().value;
    if (!oldestKey) break;
    verifiedJwtCache.delete(oldestKey);
  }
}

export async function verifyZone01IntraJwt(
  authorizationHeader: string | undefined,
  options?: { fetchImpl?: typeof fetch }
): Promise<{ login: string } | null> {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;

  const now = Date.now();
  const expSeconds = decodeJwtExpSeconds(token);
  const tokenExpMs = expSeconds !== null ? expSeconds * 1000 : null;
  if (tokenExpMs !== null && tokenExpMs <= now) {
    return null;
  }

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const cached = verifiedJwtCache.get(tokenHash);
  if (cached && cached.expiresAtMs > now && !options?.fetchImpl) {
    return { login: cached.login };
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const intraBase = (process.env.INTRA_DOMAIN || env.intraDomain).replace(/\/$/, "");

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const gqlRes = await fetchFn(`${intraBase}/api/graphql-engine/v1/graphql`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        query: "{ user { id login } }",
      }),
    }).finally(() => clearTimeout(timer));

    if (!gqlRes.ok) return null;
    const json = (await gqlRes.json()) as {
      data?: { user?: Array<{ id?: number; login?: string }> };
      errors?: unknown[];
    };
    if (json.errors?.length) return null;

    const userRow = json.data?.user?.[0];
    const login = typeof userRow?.login === "string" ? userRow.login.trim() : "";
    if (!login) return null;

    if (!options?.fetchImpl) {
      pruneVerifiedJwtCache(now);
      const maxCacheUntil = now + VERIFIED_JWT_CACHE_TTL_MS;
      const expiresAtMs =
        tokenExpMs !== null ? Math.min(maxCacheUntil, tokenExpMs) : maxCacheUntil;
      if (expiresAtMs > now) {
        verifiedJwtCache.set(tokenHash, { login, expiresAtMs });
      }
    }
    return { login };
  } catch {
    return null;
  }
}

export async function verifyNexusBearerAuth(
  authorizationHeader: string | undefined,
  options?: { fetchImpl?: typeof fetch }
): Promise<{ login: string } | null> {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;

  const appSecrets = [
    process.env.JWT_SECRET?.trim(),
    env.jwtSecret?.trim(),
  ].filter((s): s is string => Boolean(s));

  for (const secret of appSecrets) {
    try {
      const { payload } = await jwtVerify(
        token,
        new TextEncoder().encode(secret),
        { algorithms: ["HS256"] }
      );
      const login =
        typeof payload.login === "string"
          ? payload.login.trim()
          : typeof payload.sub === "string"
          ? payload.sub.trim()
          : "";
      if (login) return { login };
    } catch {
      // Try next secret or fall back to Intra GraphQL check
    }
  }

  return verifyZone01IntraJwt(authorizationHeader, options);
}

export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  mode: "http-api";
  db: "connected" | "memory" | "disconnected";
}> {
  const url = (process.env.DATABASE_URL ?? env.databaseUrl ?? "").trim();
  const hasDb = url.startsWith("postgres://") || url.startsWith("postgresql://");
  if (!hasDb) {
    return { ok: true, mode: "http-api", db: "memory" };
  }

  try {
    await ensureStartupSchema();
    const db = getDb();
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("DB health check timed out")), 3000)
      ),
    ]);
    return { ok: true, mode: "http-api", db: "connected" };
  } catch (err) {
    console.error("[Health] Database health check failed:", err);
    return { ok: false, mode: "http-api", db: "disconnected" };
  }
}
