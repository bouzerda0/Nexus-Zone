import crypto from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { campusMapMeta, campusSeats, mapSnapshots, systemConfig, users } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import { getTotalSeatsForBuilding } from "../../src/config/campusLayout.js";
import {
  extractClustersFromRscText,
  parseZone01MapPayload,
  parseZone01MapSources,
  sanitizeAvatarUrl,
} from "../../src/lib/parseZone01MapPayload.js";
import {
  CloudflareChallengeError,
  fetchAllZone01SeatsViaCookie,
  loginToZone01ProfileHttp,
  Zone01AuthError,
} from "./zone01-map-fetcher.js";
import {
  MAP_STALE_THRESHOLD_MS,
  type BuildingMapMeta,
  type BuildingNumber,
  type CampusMapStateResponse,
  type HealthCheckResponse,
  type LiveMapResponse,
  type PullMapResponse,
  type SeatPresence,
  type SyncMapResponse,
} from "../../contracts/nexus-map.js";

export { extractClustersFromRscText, parseZone01MapPayload, sanitizeAvatarUrl };

/**
 * Constant-time secret verification for POST /api/map/sync.
 */
export function verifySecretToken(provided: string | undefined, expectedSecret: string): boolean {
  if (!provided || !expectedSecret) return false;
  const trimmed = provided.trim();
  if (!trimmed) return false;

  const providedHash = crypto.createHash("sha256").update(trimmed).digest();
  const expectedHash = crypto.createHash("sha256").update(expectedSecret).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

/**
 * Constant-time Bearer secret verification for POST /api/map/sync.
 */
export function verifyBearerSecret(
  authorizationHeader: string | undefined,
  expectedSecret: string
): boolean {
  if (!authorizationHeader || !expectedSecret) return false;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return verifySecretToken(match[1], expectedSecret);
}

// ─── Cache + Neon PostgreSQL Storage ─────────────────────────────────

const AUTO_PULL_FRESHNESS_MS = 60_000;
const AUTO_PULL_FAILURE_COOLDOWN_MS = 30_000;
const MANUAL_PULL_COOLDOWN_MS = 5_000;
const SYSTEM_CONFIG_CACHE_MS = 60_000;

let lastSyncedAtIso: string | null = null;
let lastSyncedBy: string | null = null;
const memorySeats = new Map<string, SeatPresence>();
let activePullPromise: Promise<PullMapResponse> | null = null;
let lastPullAttemptMs = 0;
let systemConfigCache: { values: Record<string, string>; expiresAt: number } | null = null;

function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

async function getSystemConfigValues(keys: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  if (systemConfigCache && systemConfigCache.expiresAt > now) {
    return systemConfigCache.values;
  }
  const values: Record<string, string> = {};
  if (!hasRealDatabase()) {
    systemConfigCache = { values, expiresAt: now + SYSTEM_CONFIG_CACHE_MS };
    return values;
  }
  try {
    await ensureStartupSchema();
    const rows = await getDb()
      .select({ key: systemConfig.key, value: systemConfig.value })
      .from(systemConfig)
      .where(inArray(systemConfig.key, keys));
    for (const row of rows) {
      const trimmed = row.value?.trim();
      if (row.key && trimmed) values[row.key] = trimmed;
    }
    systemConfigCache = { values, expiresAt: now + SYSTEM_CONFIG_CACHE_MS };
  } catch {
    // Fall back to process.env without caching transient DB errors
  }
  return values;
}

export async function getZone01SyncConfig(): Promise<{
  zone01Cookie: string;
  proxyUrl: string;
  zone01NextAction: string;
  zone01UserAgent: string;
}> {
  const cfg = await getSystemConfigValues([
    "ZONE01_COOKIE",
    "ZONE01_PROXY_URL",
    "ZONE01_NEXT_ACTION",
    "ZONE01_USER_AGENT",
  ]);
  return {
    zone01Cookie: (cfg.ZONE01_COOKIE || process.env.ZONE01_COOKIE || "").trim(),
    proxyUrl: (cfg.ZONE01_PROXY_URL || process.env.ZONE01_PROXY_URL || "").trim(),
    zone01NextAction: (cfg.ZONE01_NEXT_ACTION || process.env.ZONE01_NEXT_ACTION || "").trim(),
    zone01UserAgent: (cfg.ZONE01_USER_AGENT || process.env.ZONE01_USER_AGENT || "").trim(),
  };
}

export function resetMapMemoryStateForTesting(): void {
  lastSyncedAtIso = null;
  lastSyncedBy = null;
  memorySeats.clear();
  activePullPromise = null;
  lastPullAttemptMs = 0;
  systemConfigCache = null;
}

export function getMapHealthSummary(): {
  seatsCount: number;
  lastSyncedAt: string | null;
} {
  return {
    seatsCount: memorySeats.size,
    lastSyncedAt: lastSyncedAtIso,
  };
}

export const MAP_SESSION_COOKIE_NAME = "nexus_map_session";

let ephemeralMapSigningSecret: string | null = null;

function getMapSessionSecretString(): string {
  const configured =
    process.env.MAP_SYNC_SECRET?.trim() ||
    env.mapSyncSecret?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    env.jwtSecret?.trim();
  if (configured) return configured;
  if (!ephemeralMapSigningSecret) {
    ephemeralMapSigningSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralMapSigningSecret;
}

function getMapSessionSigningKey(): Uint8Array {
  return new TextEncoder().encode(getMapSessionSecretString());
}

function getMapCookieEncryptionKey(): Buffer {
  return crypto.createHash("sha256").update(getMapSessionSecretString()).digest();
}

function sealZone01Cookie(plaintextCookie: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getMapCookieEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintextCookie, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

function unsealZone01Cookie(sealed: string): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], "base64url");
    const authTag = Buffer.from(parts[1], "base64url");
    const ciphertext = Buffer.from(parts[2], "base64url");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getMapCookieEncryptionKey(),
      iv
    );
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    return decrypted.trim() || null;
  } catch {
    return null;
  }
}

export async function signMapSessionCookie(params: {
  login: string;
  z01Cookie?: string;
}): Promise<string> {
  const cleanLogin = params.login.trim();
  const payload: Record<string, unknown> = {
    login: cleanLogin,
    scope: "nexus-map",
  };
  if (params.z01Cookie?.trim()) {
    payload.z01Sealed = sealZone01Cookie(params.z01Cookie.trim());
  }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(cleanLogin)
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(getMapSessionSigningKey());
}

export async function verifyMapSessionCookie(
  signedToken: string | undefined
): Promise<{ login: string; z01Cookie?: string } | null> {
  if (!signedToken) return null;
  try {
    const { payload } = await jwtVerify(signedToken, getMapSessionSigningKey(), {
      algorithms: ["HS256"],
    });
    if (payload.scope !== "nexus-map") return null;
    const login =
      typeof payload.login === "string" ? payload.login.trim() : "";
    if (!login) return null;
    const z01Cookie =
      typeof payload.z01Sealed === "string"
        ? unsealZone01Cookie(payload.z01Sealed) ?? undefined
        : undefined;
    return { login, z01Cookie };
  } catch {
    return null;
  }
}

async function getSharedSnapshotFreshness(): Promise<{
  isFresh: boolean;
  seatsCount: number;
  updatedAt: string | null;
}> {
  let updatedAt: string | null = lastSyncedAtIso;
  let seatsCount = memorySeats.size;

  if (hasRealDatabase()) {
    try {
      const snapshot = await readGlobalMapSnapshot();
      if (snapshot) {
        updatedAt = snapshot.lastSyncedAt;
        seatsCount = snapshot.seats.length;
      }
    } catch {
      // Fall back to in-memory snapshot timestamp
    }
  }

  if (!updatedAt) {
    return { isFresh: false, seatsCount: 0, updatedAt: null };
  }

  const parsedTs = Date.parse(updatedAt);
  const isFresh =
    !Number.isNaN(parsedTs) && Date.now() - parsedTs < MAP_STALE_THRESHOLD_MS;
  return { isFresh, seatsCount, updatedAt };
}

export async function loginAndSyncZone01Map(params: {
  username: string;
  password: string;
  jwt?: string;
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | {
      ok: true;
      login: string;
      synced: number;
      updatedAt: string;
      cached?: boolean;
      source: "rsc-action" | "ssr-html" | "cache";
      cookieHeader: string;
      talentSessionToken: string;
    }
  | {
      ok: false;
      status: 401 | 502;
      code: "CLOUDFLARE_CHALLENGE" | "INVALID_CREDENTIALS" | "SYNC_FAILED";
      message: string;
    }
> {
  const cleanJwt = params.jwt?.trim();
  let verifiedLogin = params.username.trim();

  if (cleanJwt) {
    const verified = await verifyZone01IntraJwt(`Bearer ${cleanJwt}`, {
      fetchImpl: params.fetchImpl,
    });
    if (!verified) {
      return {
        ok: false,
        status: 401,
        code: "INVALID_CREDENTIALS",
        message: "Invalid Zone01 JWT or credentials.",
      };
    }
    verifiedLogin = verified.login;

    const freshness = await getSharedSnapshotFreshness();
    if (freshness.isFresh && freshness.updatedAt) {
      return {
        ok: true,
        login: verifiedLogin,
        synced: freshness.seatsCount,
        updatedAt: freshness.updatedAt,
        cached: true,
        source: "cache",
        cookieHeader: `hasura-jwt-token=${cleanJwt}`,
        talentSessionToken: "",
      };
    }
  }

  try {
    const cfg = await getZone01SyncConfig();
    const resolvedProxyUrl = params.proxyUrl ?? (cfg.proxyUrl || undefined);
    const resolvedNextAction = cfg.zone01NextAction || undefined;
    const resolvedUserAgent = cfg.zone01UserAgent || undefined;

    if (cleanJwt) {
      try {
        const jwtCookieHeader = `hasura-jwt-token=${cleanJwt}`;
        const fetched = await fetchAllZone01SeatsViaCookie({
          zone01Cookie: jwtCookieHeader,
          bearerToken: cleanJwt,
          proxyUrl: resolvedProxyUrl,
          zone01NextAction: resolvedNextAction,
          zone01UserAgent: resolvedUserAgent,
          fetchImpl: params.fetchImpl,
        });
        const synced = await syncCampusSeats(fetched.seats, fetched.buildingScope, {
          syncedBy: verifiedLogin,
        });
        return {
          ok: true,
          login: verifiedLogin,
          synced: synced.synced,
          updatedAt: synced.updatedAt,
          source: fetched.source,
          cookieHeader: jwtCookieHeader,
          talentSessionToken: "",
        };
      } catch (err) {
        if (!(err instanceof Zone01AuthError)) {
          throw err;
        }
      }
    }

    const authResult = await loginToZone01ProfileHttp({
      username: params.username,
      password: params.password,
      proxyUrl: resolvedProxyUrl,
      zone01NextAction: resolvedNextAction,
      zone01UserAgent: resolvedUserAgent,
      fetchImpl: params.fetchImpl,
    });

    const synced = await syncCampusSeats(authResult.seats, authResult.buildingScope, {
      syncedBy: verifiedLogin,
    });
    return {
      ok: true,
      login: verifiedLogin,
      synced: synced.synced,
      updatedAt: synced.updatedAt,
      source: authResult.source,
      cookieHeader: authResult.cookieHeader,
      talentSessionToken: authResult.talentSessionToken,
    };
  } catch (err) {
    if (err instanceof CloudflareChallengeError) {
      return {
        ok: false,
        status: 502,
        code: "CLOUDFLARE_CHALLENGE",
        message:
          "Cloudflare blocked direct access from this server IP to profile.zone01oujda.ma. Configure ZONE01_PROXY_URL in system_config or environment variables.",
      };
    }
    if (err instanceof Zone01AuthError) {
      return {
        ok: false,
        status: 401,
        code: "INVALID_CREDENTIALS",
        message: err.message || "Invalid Zone01 profile username or password.",
      };
    }
    return {
      ok: false,
      status: 502,
      code: "SYNC_FAILED",
      message:
        err instanceof Error
          ? err.message
          : "Unable to authenticate or fetch Zone01 seat map.",
    };
  }
}

export async function pullZone01CampusMap(options?: {
  fetchImpl?: typeof fetch;
  zone01CookieOverride?: string;
  proxyUrl?: string;
}): Promise<PullMapResponse> {
  const cfg = await getZone01SyncConfig();
  const zone01Cookie = options?.zone01CookieOverride?.trim() || cfg.zone01Cookie;
  if (!zone01Cookie) {
    return {
      ok: false,
      synced: 0,
      updatedAt: lastSyncedAtIso,
      reason: "missing_cookie",
      message: "No Zone01 session is configured for auto-sync. Use Sync Map to push a snapshot.",
    };
  }

  const useSharedFlight =
    !options?.fetchImpl && !options?.zone01CookieOverride && !options?.proxyUrl;
  if (activePullPromise && useSharedFlight) {
    return activePullPromise;
  }

  const execute = async (): Promise<PullMapResponse> => {
    lastPullAttemptMs = Date.now();
    try {
      const jwtMatch = zone01Cookie.match(/^hasura-jwt-token=([^\s;]+)/i);
      const bearerToken = jwtMatch?.[1]?.trim();
      const fetched = await fetchAllZone01SeatsViaCookie({
        zone01Cookie,
        bearerToken,
        zone01NextAction: cfg.zone01NextAction || undefined,
        zone01UserAgent: cfg.zone01UserAgent || undefined,
        proxyUrl: options?.proxyUrl ?? cfg.proxyUrl,
        fetchImpl: options?.fetchImpl,
      });
      const synced = await syncCampusSeats(fetched.seats, fetched.buildingScope, { syncedBy: "auto-sync" });
      return {
        ok: true,
        synced: synced.synced,
        updatedAt: synced.updatedAt,
        source: fetched.source,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof CloudflareChallengeError) {
        console.warn("[NexusMap] Upstream Cloudflare challenge:", msg);
        return {
          ok: false,
          synced: 0,
          updatedAt: lastSyncedAtIso,
          reason: "cloudflare_challenge",
          message: msg,
        };
      }
      if (err instanceof Zone01AuthError) {
        console.warn("[NexusMap] Upstream auth expired:", msg);
        return {
          ok: false,
          synced: 0,
          updatedAt: lastSyncedAtIso,
          reason: "auth_expired",
          message: msg,
        };
      }
      const reason = /parse|clusters|rsc/i.test(msg) ? "parse_error" : "network_error";
      console.warn("[NexusMap] Upstream pull warning:", msg);
      return {
        ok: false,
        synced: 0,
        updatedAt: lastSyncedAtIso,
        reason,
        message: msg,
      };
    }
  };

  if (!useSharedFlight) {
    return execute();
  }

  activePullPromise = execute().finally(() => {
    activePullPromise = null;
  });
  return activePullPromise;
}

export async function ensureOpportunisticMapPull(options?: {
  forceRefresh?: boolean;
  timeoutMs?: number;
  zone01CookieOverride?: string;
}): Promise<{ sessionExpired?: boolean }> {
  const cfg = await getZone01SyncConfig();
  const effectiveCookie = options?.zone01CookieOverride?.trim() || cfg.zone01Cookie;
  if (!effectiveCookie) return {};

  const now = Date.now();
  const minCooldown = options?.forceRefresh ? MANUAL_PULL_COOLDOWN_MS : AUTO_PULL_FAILURE_COOLDOWN_MS;
  if (now - lastPullAttemptMs < minCooldown) return {};

  if (!options?.forceRefresh && lastSyncedAtIso) {
    const syncedMs = Date.parse(lastSyncedAtIso);
    if (!Number.isNaN(syncedMs) && now - syncedMs < AUTO_PULL_FRESHNESS_MS) {
      return {};
    }
  }

  const run = pullZone01CampusMap({ zone01CookieOverride: options?.zone01CookieOverride });
  if (!options?.forceRefresh) {
    void run.catch(() => {});
    return {};
  }

  const timeoutMs = options?.timeoutMs ?? 5000;
  const pullResult = await Promise.race([
    run,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);

  if (pullResult && !pullResult.ok && pullResult.reason === "auth_expired") {
    return { sessionExpired: true };
  }
  return {};
}

const verifiedJwtCache = new Map<string, { login: string; expiresAtMs: number }>();

export async function verifyZone01IntraJwt(
  authorizationHeader: string | undefined,
  options?: { fetchImpl?: typeof fetch }
): Promise<{ login: string } | null> {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const now = Date.now();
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
      verifiedJwtCache.set(tokenHash, {
        login,
        expiresAtMs: now + 5 * 60_000,
      });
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
    process.env.MAP_SYNC_SECRET?.trim(),
    env.mapSyncSecret?.trim(),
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

export async function checkMapDatabaseHealth(): Promise<HealthCheckResponse> {
  if (!hasRealDatabase()) {
    return {
      ok: true,
      mode: "http-api",
      db: "memory",
    };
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
    return {
      ok: true,
      mode: "http-api",
      db: "connected",
    };
  } catch (err) {
    console.error("[NexusMap] Database health check failed:", err);
    return {
      ok: false,
      mode: "http-api",
      db: "disconnected",
    };
  }
}

async function upsertGlobalMapSnapshot(params: {
  seats: SeatPresence[];
  updatedAt: string;
  syncedBy?: string | null;
}): Promise<void> {
  if (!hasRealDatabase()) return;
  await ensureStartupSchema();
  const db = getDb();
  const syncedAt = new Date(params.updatedAt);
  await db
    .insert(mapSnapshots)
    .values({
      id: 1,
      payload: params.seats,
      syncedAt,
      syncedBy: params.syncedBy ?? null,
    })
    .onConflictDoUpdate({
      target: mapSnapshots.id,
      set: {
        payload: params.seats,
        syncedAt,
        syncedBy: params.syncedBy ?? null,
      },
    });
}

async function readGlobalMapSnapshot(): Promise<{
  seats: SeatPresence[];
  lastSyncedAt: string | null;
  syncedBy: string | null;
} | null> {
  if (!hasRealDatabase()) return null;
  await ensureStartupSchema();
  const db = getDb();
  const rows = await db
    .select()
    .from(mapSnapshots)
    .where(eq(mapSnapshots.id, 1))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const rawPayload = row.payload;
  const payloadItems = Array.isArray(rawPayload) ? rawPayload : [];
  const bySeat = new Map<string, SeatPresence>();
  for (const item of payloadItems) {
    try {
      const parsed = parseZone01MapPayload({ seats: [item] });
      for (const seat of parsed) bySeat.set(seat.seatId.toLowerCase(), seat);
    } catch {
      // Skip invalid legacy rows
    }
  }
  return {
    seats: Array.from(bySeat.values()),
    lastSyncedAt: row.syncedAt ? new Date(row.syncedAt).toISOString() : null,
    syncedBy: row.syncedBy ?? null,
  };
}

export async function syncCampusSeats(
  seats: SeatPresence[],
  buildingScope?: BuildingNumber,
  options?: { syncedBy?: string | null }
): Promise<SyncMapResponse> {
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();

  const normalizedSeats = seats.map((s) => ({
    ...s,
    seatId: s.seatId.toLowerCase(),
  }));

  const scopedSeats =
    buildingScope === 1 || buildingScope === 2
      ? normalizedSeats.filter((s) => s.building === buildingScope)
      : normalizedSeats;

  let mergedSeats: SeatPresence[] = scopedSeats;
  if (buildingScope === 1 || buildingScope === 2) {
    const existing = await readGlobalMapSnapshot();
    const kept = (existing?.seats ?? []).filter((s) => s.building !== buildingScope);
    mergedSeats = [...kept, ...scopedSeats];
  }

  const bySeat = new Map<string, SeatPresence>();
  for (const seat of mergedSeats) bySeat.set(seat.seatId.toLowerCase(), seat);
  const finalSeats = Array.from(bySeat.values());

  memorySeats.clear();
  for (const seat of finalSeats) memorySeats.set(seat.seatId, seat);
  lastSyncedAtIso = nowIso;
  if (options?.syncedBy !== undefined) {
    lastSyncedBy = options.syncedBy ?? null;
  }

  if (hasRealDatabase()) {
    await ensureStartupSchema();
    const db = getDb();
    await db.transaction(async (tx) => {
      if (buildingScope === 1 || buildingScope === 2) {
        await tx
          .delete(campusSeats)
          .where(eq(campusSeats.building, buildingScope));
      } else {
        await tx.delete(campusSeats);
      }

      if (scopedSeats.length > 0) {
        await tx.insert(campusSeats).values(
          scopedSeats.map((s) => ({
            seatId: s.seatId,
            building: s.building,
            row: s.row,
            position: s.position,
            login: s.login,
            fullName: s.fullName,
            avatarUrl: s.avatarUrl,
            isAuditor: s.isAuditor,
            updatedAt: new Date(s.updatedAt),
          }))
        );
      }

      await tx
        .insert(campusMapMeta)
        .values({ id: 1, lastSyncedAt: nowDate })
        .onConflictDoUpdate({
          target: campusMapMeta.id,
          set: { lastSyncedAt: nowDate },
        });
    });

    await upsertGlobalMapSnapshot({
      seats: finalSeats,
      updatedAt: nowIso,
      syncedBy: options?.syncedBy ?? null,
    });
  }

  return {
    ok: true,
    synced: scopedSeats.length,
    updatedAt: nowIso,
  };
}

async function enrichSeatsWithUsers(
  seats: SeatPresence[]
): Promise<SeatPresence[]> {
  if (!hasRealDatabase() || seats.length === 0) return seats;

  try {
    const logins = Array.from(new Set(seats.map((s) => s.login)));
    const db = getDb();
    const matchedUsers = await db
      .select({
        login: users.login,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(inArray(users.login, logins));

    if (matchedUsers.length === 0) return seats;

    const userByLogin = new Map(
      matchedUsers.map((u) => [u.login.toLowerCase(), u])
    );

    return seats.map((seat) => {
      const matched = userByLogin.get(seat.login.toLowerCase());
      if (!matched) return seat;
      const safeUserAvatar = sanitizeAvatarUrl(matched.avatarUrl);
      return {
        ...seat,
        avatarUrl: seat.avatarUrl || safeUserAvatar,
      };
    });
  } catch {
    // Non-fatal enrichment: always return raw synced seats cleanly
    return seats;
  }
}

export interface MapPushDebugCounts {
  domHtmlLength: number;
  htmlLength: number;
  domSeatsCount: number;
  htmlSeatsCount: number;
  combinedSeatsCount: number;
}

export class MapPushParseError extends Error {
  debug: MapPushDebugCounts;

  constructor(message: string, debug: MapPushDebugCounts) {
    super(message);
    this.name = "MapPushParseError";
    this.debug = debug;
  }
}

export async function pushZone01MapHtml(params: {
  html?: string;
  domHtml?: string;
  syncedBy?: string | null;
}): Promise<{ ok: true; onlineCount: number; syncedAt: string }> {
  const parsed = parseZone01MapSources({
    domHtml: params.domHtml,
    html: params.html,
  });

  if (parsed.seats.length === 0) {
    throw new MapPushParseError(
      `No active seats parsed from domHtml (${parsed.domHtmlLength} chars, ${parsed.domSeatsCount} seats) or html (${parsed.htmlLength} chars, ${parsed.htmlSeatsCount} seats).`,
      {
        domHtmlLength: parsed.domHtmlLength,
        htmlLength: parsed.htmlLength,
        domSeatsCount: parsed.domSeatsCount,
        htmlSeatsCount: parsed.htmlSeatsCount,
        combinedSeatsCount: 0,
      }
    );
  }

  const cleanSyncedBy = params.syncedBy?.trim().slice(0, 120) || "extension";
  const synced = await syncCampusSeats(parsed.seats, undefined, {
    syncedBy: cleanSyncedBy,
  });
  return {
    ok: true,
    onlineCount: synced.synced,
    syncedAt: synced.updatedAt,
  };
}

export async function getCampusMapState(
  buildingFilter?: BuildingNumber
): Promise<CampusMapStateResponse> {
  let allSeats: SeatPresence[] = [];
  let lastSyncedAt: string | null = lastSyncedAtIso;
  let syncedBy: string | null = lastSyncedBy;

  if (hasRealDatabase()) {
    await ensureStartupSchema();
    try {
      const snapshot = await readGlobalMapSnapshot();
      if (snapshot) {
        allSeats = snapshot.seats;
        lastSyncedAt = snapshot.lastSyncedAt;
        syncedBy = snapshot.syncedBy;
      } else {
        const db = getDb();
        const [rows, metaRows] = await Promise.all([
          db.select().from(campusSeats),
          db
            .select()
            .from(campusMapMeta)
            .where(eq(campusMapMeta.id, 1))
            .limit(1),
        ]);
        allSeats = rows.map((r) => ({
          seatId: r.seatId.toLowerCase(),
          building: (r.building === 2 ? 2 : 1) as BuildingNumber,
          row: r.row,
          position: r.position,
          login: r.login,
          fullName: r.fullName || r.login,
          avatarUrl: sanitizeAvatarUrl(r.avatarUrl),
          isAuditor: r.isAuditor,
          updatedAt: r.updatedAt.toISOString(),
        }));
        if (metaRows[0]?.lastSyncedAt) {
          lastSyncedAt = metaRows[0].lastSyncedAt.toISOString();
        }
      }

      if (lastSyncedAt && (!lastSyncedAtIso || lastSyncedAt > lastSyncedAtIso)) {
        lastSyncedAtIso = lastSyncedAt;
      }
      if (allSeats.length > 0) {
        memorySeats.clear();
        for (const seat of allSeats) memorySeats.set(seat.seatId.toLowerCase(), seat);
      }
    } catch (err) {
      console.error("[NexusMap] Database read fallback to memory:", err);
      allSeats = Array.from(memorySeats.values());
    }
  } else {
    allSeats = Array.from(memorySeats.values());
  }

  if (allSeats.length === 0 && memorySeats.size > 0) {
    allSeats = Array.from(memorySeats.values());
  }

  const enrichedAll = await enrichSeatsWithUsers(allSeats);

  const b1Seats = enrichedAll.filter((s) => s.building === 1);
  const b2Seats = enrichedAll.filter((s) => s.building === 2);

  const buildings: Record<BuildingNumber, BuildingMapMeta> = {
    1: {
      building: 1,
      totalSeats: getTotalSeatsForBuilding(1),
      onlineCount: b1Seats.length,
      auditorCount: b1Seats.filter((s) => s.isAuditor).length,
    },
    2: {
      building: 2,
      totalSeats: getTotalSeatsForBuilding(2),
      onlineCount: b2Seats.length,
      auditorCount: b2Seats.filter((s) => s.isAuditor).length,
    },
  };

  const scopedSeats =
    buildingFilter === 1
      ? b1Seats
      : buildingFilter === 2
      ? b2Seats
      : enrichedAll;

  const totalSeats =
    buildingFilter === 1
      ? buildings[1].totalSeats
      : buildingFilter === 2
      ? buildings[2].totalSeats
      : buildings[1].totalSeats + buildings[2].totalSeats;

  return {
    seats: scopedSeats,
    buildings,
    totalSeats,
    onlineCount: scopedSeats.length,
    auditorCount: scopedSeats.filter((s) => s.isAuditor).length,
    updatedAt: lastSyncedAt,
    lastSyncedAt,
    syncedBy,
  };
}

export async function getLiveMapForBuilding(
  building: BuildingNumber
): Promise<LiveMapResponse> {
  const state = await getCampusMapState(building);
  const meta = state.buildings[building];
  return {
    building,
    seats: state.seats,
    totalSeats: meta.totalSeats,
    onlineCount: meta.onlineCount,
    auditorCount: meta.auditorCount,
    lastSyncedAt: state.lastSyncedAt,
  };
}
