import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { HttpBindings } from "@hono/node-server";
import { z } from "zod";
import { authedQuery, createRouter, publicQuery } from "../middleware.js";
import {
  checkMapDatabaseHealth,
  ensureOpportunisticMapPull,
  getCampusMapState,
  getLiveMapForBuilding,
  loginAndSyncZone01Map,
  MAP_SESSION_COOKIE_NAME,
  parseCombinedZone01Payloads,
  parseZone01MapPayload,
  pullZone01CampusMap,
  signMapSessionCookie,
  syncCampusSeats,
  syncZone01WithCookie,
  verifyBearerSecret,
  verifyMapSessionCookie,
  verifyNexusBearerAuth,
  verifySecretToken,
} from "../lib/nexus-map.js";
import { env } from "../lib/env.js";
import {
  MapSyncPayloadSchema,
  type BuildingNumber,
} from "../../contracts/nexus-map.js";

const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate, max-age=0";

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", NO_STORE_CACHE_CONTROL);
  c.header("Pragma", "no-cache");
}

function parseOptionalBuilding(raw: string | undefined): BuildingNumber | undefined {
  if (raw === "1") return 1;
  if (raw === "2") return 2;
  return undefined;
}

function isSecretAuthorized(c: Context, candidates: string[]): boolean {
  const authHeader = c.req.header("authorization");
  const customHeader = c.req.header("x-map-sync-secret");
  return candidates.some(
    (secret) =>
      Boolean(secret) &&
      (verifyBearerSecret(authHeader, secret) || verifySecretToken(customHeader, secret))
  );
}

function shouldUseSecureCookie(c: Context): boolean {
  if (process.env.NODE_ENV === "production") return true;
  if (c.req.header("x-forwarded-proto") === "https") return true;
  return c.req.url.startsWith("https://");
}

function buildMapSessionCookieOptions(c: Context) {
  const isSecure = shouldUseSecureCookie(c);
  return {
    path: "/",
    httpOnly: true,
    secure: isSecure,
    sameSite: (isSecure ? "None" : "Lax") as "None" | "Lax",
    ...(isSecure ? { partitioned: true } : {}),
  };
}

function isTrustedRequestOrigin(c: Context): boolean {
  const origin = c.req.header("origin");
  if (!origin) return true;
  if (c.req.header("sec-fetch-site") === "same-origin") return true;
  try {
    const parsedOrigin = new URL(origin);
    const requestHost =
      c.req.header("x-forwarded-host") || c.req.header("host") || "";
    if (requestHost && parsedOrigin.host === requestHost) return true;
    const hostname = parsedOrigin.hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0") {
      return true;
    }
    const domainEnv = (process.env.DOMAIN ?? env.domain).replace(/\/$/, "");
    if (domainEnv && parsedOrigin.origin === domainEnv) return true;
    const appUrlEnv = (process.env.APP_URL ?? "").replace(/\/$/, "");
    if (appUrlEnv) {
      if (parsedOrigin.origin === appUrlEnv) return true;
      const sharedSibling = appUrlEnv.replace("://ais-dev-", "://ais-pre-");
      if (parsedOrigin.origin === sharedSibling) return true;
    }
    const sharedAppUrlEnv = (process.env.SHARED_APP_URL ?? "").replace(/\/$/, "");
    if (sharedAppUrlEnv && parsedOrigin.origin === sharedAppUrlEnv) return true;
    if (
      parsedOrigin.origin === "https://www.nexus-01.xyz" ||
      parsedOrigin.origin === "https://nexus-01.xyz"
    ) {
      return true;
    }
    const extraOrigins = (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    return extraOrigins.includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}

async function resolveMapSessionUser(
  c: Context
): Promise<{ login: string; z01Cookie?: string; source: "map-session" | "nexus-auth" } | null> {
  const rawSessionCookie = getCookie(c, MAP_SESSION_COOKIE_NAME);
  const cookieUser = await verifyMapSessionCookie(rawSessionCookie);
  if (cookieUser) return { ...cookieUser, source: "map-session" };

  const headerSessionToken = c.req.header("x-map-session")?.trim();
  const headerUser = await verifyMapSessionCookie(headerSessionToken);
  if (headerUser) return { ...headerUser, source: "map-session" };

  const bearerUser = await verifyNexusBearerAuth(c.req.header("authorization"));
  if (bearerUser) return { ...bearerUser, source: "nexus-auth" };

  return null;
}

async function attachMapSessionCookie(
  c: Context,
  login: string,
  z01Cookie?: string
): Promise<string> {
  const signedToken = await signMapSessionCookie({ login, z01Cookie });
  setCookie(c, MAP_SESSION_COOKIE_NAME, signedToken, {
    ...buildMapSessionCookieOptions(c),
    maxAge: 60 * 60 * 12,
  });
  return signedToken;
}

export async function handleGetMapSession(c: Context) {
  applyNoStoreHeaders(c);
  const rawSessionCookie = getCookie(c, MAP_SESSION_COOKIE_NAME);
  const cookieUser = await verifyMapSessionCookie(rawSessionCookie);
  const headerSessionToken = c.req.header("x-map-session")?.trim();
  const headerUser = await verifyMapSessionCookie(headerSessionToken);
  const sessionUser = cookieUser ?? headerUser;

  if (!sessionUser) {
    return c.json({ ok: true, authenticated: false, user: null }, 200);
  }
  return c.json(
    { ok: true, authenticated: true, user: sessionUser.login },
    200
  );
}

export async function handleGetMapState(c: Context) {
  applyNoStoreHeaders(c);
  const sessionUser = await resolveMapSessionUser(c);
  if (!sessionUser) {
    return c.json(
      {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "Sign in with your Zone01 profile to view live campus occupancy.",
      },
      401
    );
  }

  const buildingFilter = parseOptionalBuilding(c.req.query("building"));
  const forceRefresh = c.req.query("refresh") === "1";
  const hasZone01Cookie = Boolean(sessionUser.z01Cookie || process.env.ZONE01_COOKIE?.trim());

  if (!hasZone01Cookie && sessionUser.source === "nexus-auth") {
    const existingState = await getCampusMapState(buildingFilter);
    if (!existingState.lastSyncedAt) {
      return c.json(
        {
          ok: false,
          code: "AUTH_REQUIRED",
          message: "Connect your Zone01 profile to sync the live campus map.",
        },
        401
      );
    }
  }

  const pullOutcome = await ensureOpportunisticMapPull({
    forceRefresh,
    timeoutMs: 4000,
    zone01CookieOverride: sessionUser.z01Cookie,
  });

  if (pullOutcome.sessionExpired && sessionUser.z01Cookie) {
    deleteCookie(c, MAP_SESSION_COOKIE_NAME, buildMapSessionCookieOptions(c));
    return c.json(
      {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "Your Zone01 profile session expired. Sign in again to refresh the live map.",
      },
      401
    );
  }

  const state = await getCampusMapState(buildingFilter);

  if (!state.lastSyncedAt && !hasZone01Cookie) {
    return c.json(
      {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "Connect your Zone01 profile to sync the live campus map.",
      },
      401
    );
  }

  return c.json(
    {
      ...state,
      authenticatedUser: sessionUser.login,
    },
    200
  );
}

export async function handleGetMapLive(c: Context) {
  applyNoStoreHeaders(c);
  const sessionUser = await resolveMapSessionUser(c);
  if (!sessionUser) {
    return c.json(
      {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "Authentication required.",
      },
      401
    );
  }
  const building: BuildingNumber = c.req.query("building") === "2" ? 2 : 1;
  const payload = await getLiveMapForBuilding(building);
  return c.json(payload, 200);
}

export async function handlePostZone01Login(c: Context) {
  applyNoStoreHeaders(c);
  if (!isTrustedRequestOrigin(c)) {
    return c.json({ ok: false, message: "Untrusted request origin." }, 403);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { ok: false, code: "INVALID_INPUT", message: "Invalid JSON request body." },
      400
    );
  }

  const parsed = z
    .object({
      username: z.string().trim().min(1, "Username is required."),
      password: z.string().min(1, "Password is required."),
    })
    .safeParse(body);

  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        code: "INVALID_INPUT",
        message: "Both username and password are required.",
      },
      400
    );
  }

  const result = await loginAndSyncZone01Map({
    username: parsed.data.username,
    password: parsed.data.password,
  });

  if (!result.ok) {
    return c.json(
      {
        ok: false,
        code: result.code,
        message: result.message,
      },
      result.status
    );
  }

  const mapSessionToken = await attachMapSessionCookie(
    c,
    result.login,
    result.cookieHeader
  );

  const mapState = await getCampusMapState();
  return c.json(
    {
      ok: true,
      user: result.login,
      synced: result.synced,
      updatedAt: result.updatedAt,
      source: result.source,
      mapSessionToken,
      mapState: {
        ...mapState,
        authenticatedUser: result.login,
      },
    },
    200
  );
}

export async function handlePostZone01Cookie(c: Context) {
  applyNoStoreHeaders(c);
  if (!isTrustedRequestOrigin(c)) {
    return c.json({ ok: false, message: "Untrusted request origin." }, 403);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { ok: false, code: "INVALID_INPUT", message: "Invalid JSON request body." },
      400
    );
  }

  const parsed = z
    .object({
      cookie: z.string().trim().min(1, "Cookie string is required."),
    })
    .safeParse(body);

  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        code: "INVALID_INPUT",
        message: "Provide a valid Zone01 profile cookie string.",
      },
      400
    );
  }

  const result = await syncZone01WithCookie({
    zone01Cookie: parsed.data.cookie,
  });

  if (!result.ok) {
    return c.json(
      {
        ok: false,
        code: result.code,
        message: result.message,
      },
      result.status
    );
  }

  const mapSessionToken = await attachMapSessionCookie(
    c,
    "profile-cookie",
    result.cookieHeader
  );

  const mapState = await getCampusMapState();
  return c.json(
    {
      ok: true,
      user: "profile-cookie",
      synced: result.synced,
      updatedAt: result.updatedAt,
      source: result.source,
      mapSessionToken,
      mapState: {
        ...mapState,
        authenticatedUser: "profile-cookie",
      },
    },
    200
  );
}

export async function handlePostMapRefresh(c: Context) {
  applyNoStoreHeaders(c);
  if (!isTrustedRequestOrigin(c)) {
    return c.json({ ok: false, message: "Untrusted request origin." }, 403);
  }

  const sessionUser = await resolveMapSessionUser(c);
  if (!sessionUser) {
    return c.json(
      {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "Authentication required.",
      },
      401
    );
  }

  const buildingFilter = parseOptionalBuilding(c.req.query("building"));
  let refreshedFromUpstream = false;
  let refreshWarning: string | undefined;

  if (sessionUser.z01Cookie || process.env.ZONE01_COOKIE?.trim()) {
    const pullOutcome = await pullZone01CampusMap({
      zone01CookieOverride: sessionUser.z01Cookie,
    });
    if (!pullOutcome.ok) {
      if (pullOutcome.reason === "auth_expired" && sessionUser.z01Cookie) {
        deleteCookie(c, MAP_SESSION_COOKIE_NAME, buildMapSessionCookieOptions(c));
        return c.json(
          {
            ok: false,
            code: "AUTH_REQUIRED",
            message: "Your Zone01 profile session expired. Sign in again.",
          },
          401
        );
      }
      refreshWarning = pullOutcome.message;
    } else {
      refreshedFromUpstream = true;
    }
  }

  const state = await getCampusMapState(buildingFilter);
  return c.json(
    {
      ok: true,
      refreshedFromUpstream,
      ...(refreshWarning ? { refreshWarning } : {}),
      ...state,
      authenticatedUser: sessionUser.login,
    },
    200
  );
}

export async function handlePostMapLogout(c: Context) {
  applyNoStoreHeaders(c);
  if (!isTrustedRequestOrigin(c)) {
    return c.json({ ok: false, message: "Untrusted request origin." }, 403);
  }

  deleteCookie(c, MAP_SESSION_COOKIE_NAME, buildMapSessionCookieOptions(c));
  return c.json({ ok: true }, 200);
}

export async function handlePostMapSync(c: Context) {
  applyNoStoreHeaders(c);

  const expectedSecret = process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret;
  if (!expectedSecret) {
    return c.json({ error: "MAP_SYNC_SECRET is not configured." }, 500);
  }

  if (!isSecretAuthorized(c, [expectedSecret])) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  let rawText = "";
  try {
    rawText = await c.req.text();
  } catch {
    return c.json({ error: "Unable to read request body." }, 400);
  }

  if (!rawText.trim()) {
    return c.json({ error: "Empty request body." }, 400);
  }

  let parsedPayload: unknown = rawText;
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      parsedPayload = JSON.parse(trimmed) as unknown;
    } catch {
      return c.json({ error: "Invalid JSON payload." }, 400);
    }

    const schemaResult = MapSyncPayloadSchema.safeParse(parsedPayload);
    if (!schemaResult.success) {
      return c.json(
        { error: "Payload failed Nexus Map contract validation." },
        400
      );
    }
  }

  let buildingScope = parseOptionalBuilding(c.req.query("building"));
  if (
    !buildingScope &&
    typeof parsedPayload === "object" &&
    parsedPayload !== null &&
    !Array.isArray(parsedPayload) &&
    "building" in parsedPayload
  ) {
    const bVal = (parsedPayload as { building?: unknown }).building;
    if (bVal === 1 || bVal === 2) {
      buildingScope = bVal;
    }
  }

  try {
    const normalizedSeats = parseZone01MapPayload(parsedPayload);
    const result = await syncCampusSeats(normalizedSeats, buildingScope);
    return c.json(result, 200);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "Invalid map sync payload." },
      400
    );
  }
}

export async function handlePostMapPull(c: Context) {
  applyNoStoreHeaders(c);

  const expectedSecret = process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret;
  if (!expectedSecret) {
    return c.json({ error: "MAP_SYNC_SECRET is not configured." }, 500);
  }

  if (!isSecretAuthorized(c, [expectedSecret])) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const result = await pullZone01CampusMap();
  if (!result.ok) {
    const status =
      result.reason === "missing_cookie"
        ? 400
        : result.reason === "auth_expired"
        ? 401
        : 502;
    return c.json(result, status);
  }
  return c.json(result, 200);
}

export async function handleCronMapSync(c: Context) {
  applyNoStoreHeaders(c);

  const cronSecret = process.env.CRON_SECRET?.trim() ?? "";
  const mapSyncSecret = (process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret)?.trim() ?? "";
  const configuredSecrets = [cronSecret, mapSyncSecret].filter(Boolean);

  if (configuredSecrets.length === 0) {
    return c.json({ error: "CRON_SECRET or MAP_SYNC_SECRET must be configured." }, 500);
  }

  if (!isSecretAuthorized(c, configuredSecrets)) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const result = await pullZone01CampusMap();
  if (!result.ok) {
    const status =
      result.reason === "missing_cookie"
        ? 400
        : result.reason === "auth_expired"
        ? 401
        : 502;
    return c.json(result, status);
  }
  return c.json(result, 200);
}

export async function handlePostMapImport(c: Context) {
  applyNoStoreHeaders(c);

  const expectedSecret = (process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret)?.trim() ?? "";
  const hasSecretAuth = expectedSecret ? isSecretAuthorized(c, [expectedSecret]) : false;

  let importedBy = "sync-secret";
  if (!hasSecretAuth) {
    const sessionUser = await resolveMapSessionUser(c);
    if (!sessionUser) {
      return c.json(
        {
          ok: false,
          error:
            "Unauthorized: sign in with a valid Zone01 session or provide MAP_SYNC_SECRET.",
        },
        401
      );
    }
    importedBy = sessionUser.login;
  }

  let rawBody = "";
  try {
    rawBody = await c.req.text();
  } catch {
    return c.json({ ok: false, error: "Unable to read request body." }, 400);
  }

  if (!rawBody.trim()) {
    return c.json({ ok: false, error: "Empty snapshot body." }, 400);
  }

  let buildingScope = parseOptionalBuilding(c.req.query("building"));
  const trimmed = rawBody.trim();
  const candidates: unknown[] = [];

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        if (!buildingScope && (obj.building === 1 || obj.building === 2)) {
          buildingScope = obj.building;
        }
        if (Array.isArray(obj.rawTexts)) {
          candidates.push(...obj.rawTexts);
        }
        if (typeof obj.rawText === "string" && obj.rawText.trim()) {
          candidates.push(obj.rawText);
        }
        if ("clusters" in obj || "seats" in obj) {
          candidates.push(obj);
        }
      } else {
        candidates.push(parsed);
      }
    } catch {
      candidates.push(rawBody);
    }
  } else {
    candidates.push(rawBody);
  }

  if (candidates.length === 0) {
    return c.json(
      { ok: false, error: "No Zone01 map payload found in request body." },
      400
    );
  }

  try {
    const seats = parseCombinedZone01Payloads(candidates);
    const result = await syncCampusSeats(seats, buildingScope);
    const mapSessionToken = await attachMapSessionCookie(c, importedBy);
    const mapState = await getCampusMapState();
    return c.json(
      {
        ...result,
        user: importedBy,
        importedBy,
        mapSessionToken,
        mapState: {
          ...mapState,
          authenticatedUser: importedBy,
        },
      },
      200
    );
  } catch (err) {
    return c.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Could not extract Zone01 campus seats from snapshot.",
      },
      400
    );
  }
}

export async function handleGetHealth(c: Context) {
  applyNoStoreHeaders(c);
  const health = await checkMapDatabaseHealth();
  return c.json(health, health.ok ? 200 : 503);
}

export function registerMapHttpRoutes(app: Hono<{ Bindings: HttpBindings }>): void {
  app.get("/api/health", handleGetHealth);
  app.get("/health", handleGetHealth);
  app.get("/api/map/session", handleGetMapSession);
  app.get("/api/map", handleGetMapState);
  app.get("/api/map/state", handleGetMapState);
  app.get("/api/map/live", handleGetMapLive);
  app.post("/api/map/zone01-login", handlePostZone01Login);
  app.post("/api/map/profile-login", handlePostZone01Login);
  app.post("/api/map/zone01-cookie", handlePostZone01Cookie);
  app.post("/api/map/refresh", handlePostMapRefresh);
  app.post("/api/map/logout", handlePostMapLogout);
  app.post("/api/map/sync", handlePostMapSync);
  app.post("/api/map/pull", handlePostMapPull);
  app.post("/api/map/import", handlePostMapImport);
  app.get("/api/cron/map-sync", handleCronMapSync);
}

export const mapRouter = createRouter({
  getState: publicQuery
    .input(
      z
        .object({
          building: z.union([z.literal(1), z.literal(2)]).optional(),
        })
        .optional()
    )
    .query(async ({ input }) => {
      return getCampusMapState(input?.building as BuildingNumber | undefined);
    }),
  getLiveMap: authedQuery
    .input(
      z.object({
        building: z.union([z.literal(1), z.literal(2)]),
      })
    )
    .query(async ({ input }) => {
      return getLiveMapForBuilding(input.building as BuildingNumber);
    }),
});
