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
  parseCombinedZone01Payloads,
  parseZone01MapPayload,
  pullZone01CampusMap,
  signZone01SessionCookie,
  signMapSessionCookie,
  syncCampusSeats,
  syncZone01WithCookie,
  verifyBearerSecret,
  verifyMapSessionCookie,
  verifySecretToken,
  verifyZone01IntraCredentials,
  verifyZone01IntraJwt,
  verifyZone01SessionCookie,
  MAP_SESSION_COOKIE_NAME,
  ZONE01_SESSION_COOKIE_NAME,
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

async function attachZone01SessionCookie(
  c: Context,
  cookieHeader: string
): Promise<void> {
  if (!cookieHeader.trim()) return;
  const signedToken = await signZone01SessionCookie(cookieHeader);
  setCookie(c, ZONE01_SESSION_COOKIE_NAME, signedToken, {
    path: "/",
    httpOnly: true,
    secure: shouldUseSecureCookie(c),
    sameSite: "Lax",
    maxAge: 60 * 60 * 12,
  });
}

async function attachMapSessionCookie(
  c: Context,
  login: string
): Promise<void> {
  const signedToken = await signMapSessionCookie(login);
  setCookie(c, MAP_SESSION_COOKIE_NAME, signedToken, {
    path: "/",
    httpOnly: true,
    secure: shouldUseSecureCookie(c),
    sameSite: "Lax",
    maxAge: 60 * 60 * 12,
  });
}

async function hasMapSession(c: Context): Promise<{ login: string } | null> {
  const mapSession = await verifyMapSessionCookie(
    getCookie(c, MAP_SESSION_COOKIE_NAME)
  );
  if (mapSession) return mapSession;

  // Signed-in Nexus users (existing app auth) may read the map too
  const intraJwtUser = await verifyZone01IntraJwt(c.req.header("authorization"));
  return intraJwtUser;
}

export async function handleGetMapState(c: Context) {
  applyNoStoreHeaders(c);
  const buildingFilter = parseOptionalBuilding(c.req.query("building"));
  const forceRefresh = c.req.query("refresh") === "1";

  const session = await hasMapSession(c);
  if (!session) {
    return c.json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  }

  const rawSessionCookie = getCookie(c, ZONE01_SESSION_COOKIE_NAME);
  const sessionZone01Cookie = await verifyZone01SessionCookie(rawSessionCookie);
  const pullOutcome = await ensureOpportunisticMapPull({
    forceRefresh,
    zone01CookieOverride: sessionZone01Cookie ?? undefined,
  });

  if (pullOutcome.sessionExpired && rawSessionCookie) {
    deleteCookie(c, ZONE01_SESSION_COOKIE_NAME, { path: "/" });
  }

  const state = await getCampusMapState(buildingFilter);
  return c.json({ ...state, hasZone01Session: true }, 200);
}

export async function handleGetMapLive(c: Context) {
  applyNoStoreHeaders(c);
  const authHeader = c.req.header("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ") || !authHeader.slice(7).trim()) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const building: BuildingNumber = c.req.query("building") === "2" ? 2 : 1;
  const payload = await getLiveMapForBuilding(building);
  return c.json(payload, 200);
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
    const verifiedUser = await verifyZone01IntraJwt(c.req.header("authorization"));
    if (!verifiedUser) {
      return c.json(
        {
          error:
            "Unauthorized: sign in with a valid Zone01 Intra session or provide MAP_SYNC_SECRET.",
        },
        401
      );
    }
    importedBy = verifiedUser.login;
  }

  let rawBody = "";
  try {
    rawBody = await c.req.text();
  } catch {
    return c.json({ error: "Unable to read request body." }, 400);
  }

  if (!rawBody.trim()) {
    return c.json({ error: "Empty snapshot body." }, 400);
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
      { error: "No Zone01 map payload found in request body." },
      400
    );
  }

  try {
    const seats = parseCombinedZone01Payloads(candidates);
    const result = await syncCampusSeats(seats, buildingScope);
    return c.json({ ...result, importedBy }, 200);
  } catch (err) {
    return c.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not extract Zone01 campus seats from snapshot.",
      },
      400
    );
  }
}

export async function handlePostMapRefresh(c: Context) {
  applyNoStoreHeaders(c);

  const session = await hasMapSession(c);
  if (!session) {
    return c.json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  }

  const rawSessionCookie = getCookie(c, ZONE01_SESSION_COOKIE_NAME);
  const sessionZone01Cookie = await verifyZone01SessionCookie(rawSessionCookie);
  const hasUpstreamAccess = Boolean(
    sessionZone01Cookie ||
      process.env.ZONE01_COOKIE?.trim() ||
      process.env.ZONE01_PROXY_URL?.trim()
  );

  if (hasUpstreamAccess) {
    const result = await pullZone01CampusMap({
      zone01CookieOverride: sessionZone01Cookie ?? undefined,
    });
    if (result.ok) {
      const state = await getCampusMapState();
      return c.json({ ok: true, ...state }, 200);
    }
    if (result.reason === "auth_expired" && rawSessionCookie) {
      deleteCookie(c, ZONE01_SESSION_COOKIE_NAME, { path: "/" });
    }
    // Fall through to cached snapshot on Cloudflare/network failures
  }

  const state = await getCampusMapState();
  return c.json({ ok: true, source: "cache", ...state }, 200);
}

export async function handlePostIntraLogin(c: Context) {
  applyNoStoreHeaders(c);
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

  // Credentials are verified against Intra and then discarded — never logged,
  // never persisted.
  const verified = await verifyZone01IntraCredentials(
    parsed.data.username,
    parsed.data.password
  );

  if (!verified) {
    return c.json(
      {
        ok: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid Zone01 Intra credentials.",
      },
      401
    );
  }

  await attachMapSessionCookie(c, verified.login);

  // Opportunistic seat sync when upstream Zone01 access is configured
  const rawSessionCookie = getCookie(c, ZONE01_SESSION_COOKIE_NAME);
  const sessionZone01Cookie = await verifyZone01SessionCookie(rawSessionCookie);
  if (sessionZone01Cookie || process.env.ZONE01_COOKIE?.trim()) {
    void pullZone01CampusMap({
      zone01CookieOverride: sessionZone01Cookie ?? undefined,
    }).catch(() => undefined);
  }

  const state = await getCampusMapState();

  return c.json({ ok: true, user: verified.login, ...state }, 200);
}

export async function handlePostZone01Cookie(c: Context) {
  applyNoStoreHeaders(c);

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
        message: "Provide a valid Zone01 cookie string.",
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

  await attachZone01SessionCookie(c, result.cookieHeader);

  return c.json(
    {
      ok: true,
      synced: result.synced,
      updatedAt: result.updatedAt,
      source: result.source,
    },
    200
  );
}

export async function handleGetHealth(c: Context) {
  applyNoStoreHeaders(c);
  const health = await checkMapDatabaseHealth();
  return c.json(health, health.ok ? 200 : 503);
}

export function registerMapHttpRoutes(app: Hono<{ Bindings: HttpBindings }>): void {
  app.get("/api/health", handleGetHealth);
  app.get("/health", handleGetHealth);
  app.get("/api/map", handleGetMapState);
  app.get("/api/map/state", handleGetMapState);
  app.get("/api/map/live", handleGetMapLive);
  app.post("/api/map/sync", handlePostMapSync);
  app.post("/api/map/pull", handlePostMapPull);
  app.post("/api/map/refresh", handlePostMapRefresh);
  app.post("/api/map/import", handlePostMapImport);
  app.post("/api/map/intra-login", handlePostIntraLogin);
  app.post("/api/map/zone01-cookie", handlePostZone01Cookie);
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
