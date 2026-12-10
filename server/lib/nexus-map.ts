import crypto from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { campusMapMeta, campusSeats, users } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import { getTotalSeatsForBuilding } from "../../src/config/campusLayout.js";
import {
  extractClustersFromRscText,
  parseZone01MapPayload,
  sanitizeAvatarUrl,
} from "../../src/lib/parseZone01MapPayload.js";
import {
  CloudflareChallengeError,
  fetchAllZone01SeatsViaCookie,
  loginToZone01ProfileHttp,
  Zone01AuthError,
} from "./zone01-map-fetcher.js";
import type {
  BuildingMapMeta,
  BuildingNumber,
  CampusMapStateResponse,
  HealthCheckResponse,
  LiveMapResponse,
  PullMapResponse,
  SeatPresence,
  SyncMapResponse,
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

const AUTO_PULL_FRESHNESS_MS = 20_000;
const AUTO_PULL_FAILURE_COOLDOWN_MS = 30_000;
const MANUAL_PULL_COOLDOWN_MS = 5_000;

let lastSyncedAtIso: string | null = null;
const memorySeats = new Map<string, SeatPresence>();
let activePullPromise: Promise<PullMapResponse> | null = null;
let lastPullAttemptMs = 0;

function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

export function resetMapMemoryStateForTesting(): void {
  lastSyncedAtIso = null;
  memorySeats.clear();
  activePullPromise = null;
  lastPullAttemptMs = 0;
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

export const ZONE01_SESSION_COOKIE_NAME = "nexus_z01_session";
export const MAP_SESSION_COOKIE_NAME = "nexus_map_session";

function getSessionSigningKey(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim() || env.jwtSecret;
  return new TextEncoder().encode(secret);
}

export async function signZone01SessionCookie(zone01Cookie: string): Promise<string> {
  return new SignJWT({ z01Cookie: zone01Cookie })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(getSessionSigningKey());
}

export async function verifyZone01SessionCookie(
  signedToken: string | undefined
): Promise<string | null> {
  if (!signedToken) return null;
  try {
    const { payload } = await jwtVerify(signedToken, getSessionSigningKey());
    const cookieVal =
      typeof payload.z01Cookie === "string" ? payload.z01Cookie.trim() : "";
    return cookieVal || null;
  } catch {
    return null;
  }
}

export async function signMapSessionCookie(login: string): Promise<string> {
  return new SignJWT({ login })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(getSessionSigningKey());
}

export async function verifyMapSessionCookie(
  signedToken: string | undefined
): Promise<{ login: string } | null> {
  if (!signedToken) return null;
  try {
    const { payload } = await jwtVerify(signedToken, getSessionSigningKey());
    const login = typeof payload.login === "string" ? payload.login.trim() : "";
    return login ? { login } : null;
  } catch {
    return null;
  }
}

/**
 * Verifies username/password directly against the Zone01 Oujda Intra
 * (learn.zone01oujda.ma) Basic-auth signin endpoint. The raw password is never
 * logged or persisted — it is used once to build the Authorization header and
 * then discarded.
 */
export async function verifyZone01IntraCredentials(
  username: string,
  password: string,
  options?: { fetchImpl?: typeof fetch; intraBase?: string }
): Promise<{ login: string; token: string } | null> {
  const intraBase = (
    options?.intraBase ??
    (process.env.INTRA_DOMAIN || env.intraDomain)
  ).replace(/\/$/, "");
  const basicToken = Buffer.from(`${username}:${password}`).toString("base64");
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetchFn(`${intraBase}/api/auth/signin`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        authorization: `Basic ${basicToken}`,
      },
      body: undefined,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const rawBody = (await res.text()).trim();
    if (!rawBody) return null;

    let token = rawBody;
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      if (typeof parsed === "string") token = parsed.trim();
      else if (
        parsed &&
        typeof parsed === "object" &&
        typeof (parsed as { token?: unknown }).token === "string"
      ) {
        token = ((parsed as { token?: string }).token ?? "").trim();
      }
    } catch {
      // Raw body is the token itself (common Intra behavior)
    }

    const cleaned = token.replace(/^"|"$/g, "").trim();
    if (!cleaned || cleaned.split(".").length !== 3) return null;
    return { login: username.trim(), token: cleaned };
  } catch {
    return null;
  }
}

export async function pullZone01CampusMap(options?: {
  fetchImpl?: typeof fetch;
  zone01CookieOverride?: string;
  proxyUrl?: string;
}): Promise<PullMapResponse> {
  const zone01Cookie =
    options?.zone01CookieOverride?.trim() || process.env.ZONE01_COOKIE?.trim() || "";
  if (!zone01Cookie) {
    return {
      ok: false,
      synced: 0,
      updatedAt: lastSyncedAtIso,
      reason: "missing_cookie",
      message: "ZONE01_COOKIE is not configured on the server.",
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
      const fetched = await fetchAllZone01SeatsViaCookie({
        zone01Cookie,
        zone01NextAction: process.env.ZONE01_NEXT_ACTION?.trim(),
        zone01UserAgent: process.env.ZONE01_USER_AGENT?.trim(),
        proxyUrl: options?.proxyUrl ?? process.env.ZONE01_PROXY_URL?.trim(),
        fetchImpl: options?.fetchImpl,
      });
      const synced = await syncCampusSeats(fetched.seats, fetched.buildingScope);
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

export async function loginAndSyncZone01Map(params: {
  username: string;
  password: string;
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | {
      ok: true;
      synced: number;
      updatedAt: string;
      source: "rsc-action" | "ssr-html";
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
  try {
    const authResult = await loginToZone01ProfileHttp({
      username: params.username,
      password: params.password,
      proxyUrl: params.proxyUrl ?? process.env.ZONE01_PROXY_URL?.trim(),
      zone01NextAction: process.env.ZONE01_NEXT_ACTION?.trim(),
      zone01UserAgent: process.env.ZONE01_USER_AGENT?.trim(),
      fetchImpl: params.fetchImpl,
    });

    const synced = await syncCampusSeats(authResult.seats, authResult.buildingScope);
    return {
      ok: true,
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
          "Cloudflare Turnstile blocked the server IP. Configure ZONE01_PROXY_URL or use the fallback sync.",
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

export async function syncZone01WithCookie(params: {
  zone01Cookie: string;
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | {
      ok: true;
      synced: number;
      updatedAt: string;
      source: "rsc-action" | "ssr-html";
      cookieHeader: string;
    }
  | {
      ok: false;
      status: 401 | 502;
      code: "CLOUDFLARE_CHALLENGE" | "SESSION_EXPIRED" | "SYNC_FAILED";
      message: string;
    }
> {
  const normalizedCookie = params.zone01Cookie.trim();
  const cookieHeader = normalizedCookie.includes("=")
    ? normalizedCookie
    : `talent_session_token=${normalizedCookie}`;

  try {
    const fetched = await fetchAllZone01SeatsViaCookie({
      zone01Cookie: cookieHeader,
      zone01NextAction: process.env.ZONE01_NEXT_ACTION?.trim(),
      zone01UserAgent: process.env.ZONE01_USER_AGENT?.trim(),
      proxyUrl: params.proxyUrl ?? process.env.ZONE01_PROXY_URL?.trim(),
      fetchImpl: params.fetchImpl,
    });
    const synced = await syncCampusSeats(fetched.seats, fetched.buildingScope);
    return {
      ok: true,
      synced: synced.synced,
      updatedAt: synced.updatedAt,
      source: fetched.source,
      cookieHeader,
    };
  } catch (err) {
    if (err instanceof CloudflareChallengeError) {
      return {
        ok: false,
        status: 502,
        code: "CLOUDFLARE_CHALLENGE",
        message:
          "Cloudflare Turnstile blocked the server IP. Configure ZONE01_PROXY_URL or use the fallback sync.",
      };
    }
    if (err instanceof Zone01AuthError) {
      return {
        ok: false,
        status: 401,
        code: "SESSION_EXPIRED",
        message: "Zone01 cookie was rejected or expired.",
      };
    }
    return {
      ok: false,
      status: 502,
      code: "SYNC_FAILED",
      message:
        err instanceof Error ? err.message : "Unable to sync Zone01 seat map with cookie.",
    };
  }
}

export async function ensureOpportunisticMapPull(options?: {
  forceRefresh?: boolean;
  timeoutMs?: number;
  zone01CookieOverride?: string;
}): Promise<{ sessionExpired?: boolean }> {
  const effectiveCookie =
    options?.zone01CookieOverride?.trim() || process.env.ZONE01_COOKIE?.trim() || "";
  if (!effectiveCookie) return {};

  const now = Date.now();
  const minCooldown = options?.forceRefresh
    ? MANUAL_PULL_COOLDOWN_MS
    : AUTO_PULL_FAILURE_COOLDOWN_MS;
  if (now - lastPullAttemptMs < minCooldown) return {};

  if (!options?.forceRefresh && lastSyncedAtIso) {
    const syncedMs = Date.parse(lastSyncedAtIso);
    if (!Number.isNaN(syncedMs) && now - syncedMs < AUTO_PULL_FRESHNESS_MS) {
      return {};
    }
  }

  const timeoutMs = options?.timeoutMs ?? 5000;
  const pullResult = await Promise.race([
    pullZone01CampusMap({
      zone01CookieOverride: options?.zone01CookieOverride,
    }),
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

export function parseCombinedZone01Payloads(inputs: unknown[]): SeatPresence[] {
  const bySeat = new Map<string, SeatPresence>();
  let lastError: unknown = null;
  let parsedAny = false;

  for (const item of inputs) {
    if (typeof item === "string" && !item.trim()) continue;
    try {
      const parsed = parseZone01MapPayload(item);
      parsedAny = true;
      for (const seat of parsed) {
        bySeat.set(seat.seatId.toLowerCase(), seat);
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (!parsedAny) {
    if (lastError instanceof Error) throw lastError;
    throw new Error(
      "Could not find valid Zone01 campus seat data in the submitted snapshot."
    );
  }

  return Array.from(bySeat.values());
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

export async function syncCampusSeats(
  seats: SeatPresence[],
  buildingScope?: BuildingNumber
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

  if (buildingScope === 1 || buildingScope === 2) {
    for (const [key, existing] of memorySeats.entries()) {
      if (existing.building === buildingScope) {
        memorySeats.delete(key);
      }
    }
  } else {
    memorySeats.clear();
  }

  for (const seat of scopedSeats) {
    memorySeats.set(seat.seatId, seat);
  }
  lastSyncedAtIso = nowIso;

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

export async function getCampusMapState(
  buildingFilter?: BuildingNumber
): Promise<CampusMapStateResponse> {
  let allSeats: SeatPresence[] = [];
  let lastSyncedAt: string | null = lastSyncedAtIso;

  if (hasRealDatabase()) {
    await ensureStartupSchema();
    try {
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
      } else if (rows.length > 0) {
        lastSyncedAt = rows.reduce((latest, r) => {
          const iso = r.updatedAt.toISOString();
          return iso > latest ? iso : latest;
        }, rows[0].updatedAt.toISOString());
      }
      if (lastSyncedAt && (!lastSyncedAtIso || lastSyncedAt > lastSyncedAtIso)) {
        lastSyncedAtIso = lastSyncedAt;
      }
    } catch (err) {
      console.error("[NexusMap] Database read fallback to memory:", err);
      allSeats = Array.from(memorySeats.values());
    }
  } else {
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
