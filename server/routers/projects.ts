import type { Hono, Context } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { sql } from "drizzle-orm";
import { users } from "../../db/schema.js";
import { getDb } from "../queries/connection.js";
import { env } from "../lib/env.js";
import { getCookie } from "hono/cookie";
import { verifyNexusBearerAuth, verifyNexusSessionCookie, NEXUS_SESSION_COOKIE_NAME } from "../lib/auth-helpers.js";
import { looksLikeZone01IntraJwt, unsealIntraJwt } from "../lib/intra-token.js";
import { cleanCookieToken, isJwtExpired } from "../lib/session.js";
import {
  getProjectsSourceConfig,
  updateProjectsSourceConfig,
} from "../lib/projects-source.js";
import {
  fetchProjectDetailFromIntra,
  fetchProjectsDirectoryFromIntra,
} from "../lib/projects-graphql.js";
import type {
  ProjectDetailPayload,
  ProjectSourceConfigDto,
  ProjectsDirectoryResponse,
} from "../../src/lib/projects.js";

const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate, max-age=0";

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", NO_STORE_CACHE_CONTROL);
  c.header("Pragma", "no-cache");
}

function extractRawBearerOrIntraHeader(c: Context): string | null {
  const xIntra = c.req.header("x-intra-token")?.trim();
  if (xIntra) return xIntra;
  const auth = c.req.header("authorization")?.trim();
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function resolveProjectAuth(
  c: Context,
  deps?: ProjectsRouteDeps,
  options?: { allowCookieFallback?: boolean }
): Promise<{ login: string; intraJwt: string | null; isAdmin: boolean } | null> {
  const authHeader = c.req.header("authorization");
  const rawToken = extractRawBearerOrIntraHeader(c);
  const rawCookie = cleanCookieToken(getCookie(c, NEXUS_SESSION_COOKIE_NAME));

  let authUser: { login: string } | null = null;
  let intraJwt: string | null = null;

  let authHeaderAccepted = false;
  if (authHeader) {
    authUser = deps?.verifyAuth
      ? await deps.verifyAuth(authHeader)
      : await verifyNexusBearerAuth(authHeader);
    authHeaderAccepted = Boolean(authUser);
  }
  if (!authUser && rawCookie && (!authHeader || options?.allowCookieFallback)) {
    const cookieUser = await verifyNexusSessionCookie(rawCookie);
    if (cookieUser) {
      authUser = cookieUser;
      if (looksLikeZone01IntraJwt(rawCookie) && !isJwtExpired(rawCookie)) {
        intraJwt = rawCookie;
      }
    } else if (looksLikeZone01IntraJwt(rawCookie) && !isJwtExpired(rawCookie)) {
      authUser = deps?.verifyAuth
        ? await deps.verifyAuth(`Bearer ${rawCookie}`)
        : await verifyNexusBearerAuth(`Bearer ${rawCookie}`);
      if (authUser) {
        intraJwt = rawCookie;
      }
    }
  }

  if (!authUser) {
    return null;
  }

  const usableHeaderToken =
    c.req.header("x-intra-token")?.trim() || (authHeaderAccepted ? rawToken : null);

  if (!intraJwt) {
    if (
      usableHeaderToken &&
      (looksLikeZone01IntraJwt(usableHeaderToken) ||
        deps?.fetchProjectsDirectory ||
        deps?.fetchProjectDetail)
    ) {
      intraJwt = usableHeaderToken;
    } else if (!deps?.fetchProjectsDirectory && !deps?.fetchProjectDetail) {
      try {
        const db = getDb();
        const [userRow] = await db
          .select({ intraJwtSealed: users.intraJwtSealed })
          .from(users)
          .where(sql`lower(${users.login}) = ${authUser.login.trim().toLowerCase()}`);
        intraJwt = unsealIntraJwt(userRow?.intraJwtSealed);
      } catch {
        intraJwt = null;
      }
    }
  }

  const isAdmin = deps?.checkAdmin
    ? await deps.checkAdmin(authUser.login)
    : await checkAdminOrOwnerByLogin(authUser.login);

  return { login: authUser.login, intraJwt, isAdmin };
}

export async function checkAdminOrOwnerByLogin(login: string): Promise<boolean> {
  const cleanLogin = login.trim().toLowerCase();
  if (!cleanLogin) return false;

  const ownerUnion = process.env.OWNER_UNION_ID?.trim().toLowerCase();
  if (ownerUnion && cleanLogin === ownerUnion) {
    return true;
  }

  try {
    const db = getDb();
    const [row] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.login}) = ${cleanLogin}`);
    if (!row) return false;
    if (row.role === "admin") return true;
    if (row.email && env.adminEmails.includes(row.email.toLowerCase())) {
      return true;
    }
    if (ownerUnion && String(row.intraId).toLowerCase() === ownerUnion) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface ProjectsRouteDeps {
  verifyAuth?: (authHeader: string | undefined) => Promise<{ login: string } | null>;
  checkAdmin?: (login: string) => Promise<boolean>;
  getSourceConfig?: () => Promise<ProjectSourceConfigDto>;
  updateSourceConfig?: (
    template: string
  ) => Promise<{ ok: true; config: ProjectSourceConfigDto } | { ok: false; error: string }>;
  fetchProjectsDirectory?: (params: {
    intraJwt: string;
    canManageConfig: boolean;
    knownLogin?: string;
  }) => Promise<
    | { ok: true; data: ProjectsDirectoryResponse }
    | { ok: false; status: number; stale: boolean; error: string }
  >;
  fetchProjectDetail?: (params: {
    slug: string;
    intraJwt: string;
    canManageConfig: boolean;
    forceRefreshSubject: boolean;
  }) => Promise<
    | { ok: true; data: ProjectDetailPayload }
    | { ok: false; status: number; stale: boolean; error: string }
  >;
}

export function registerProjectsHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>,
  deps?: ProjectsRouteDeps
): void {
  app.get("/api/projects/config", async (c) => {
    applyNoStoreHeaders(c);
    const auth = await resolveProjectAuth(c, deps);
    if (!auth) {
      return c.json({ ok: false, error: "Authentication required." }, 401);
    }
    if (!auth.isAdmin) {
      return c.json({ ok: false, error: "Admin or owner access required." }, 403);
    }

    const config = deps?.getSourceConfig
      ? await deps.getSourceConfig()
      : await getProjectsSourceConfig();
    return c.json({ ok: true, config }, 200);
  });

  app.put("/api/projects/config", async (c) => {
    applyNoStoreHeaders(c);
    const auth = await resolveProjectAuth(c, deps);
    if (!auth) {
      return c.json({ ok: false, error: "Authentication required." }, 401);
    }
    if (!auth.isAdmin) {
      return c.json({ ok: false, error: "Admin or owner access required." }, 403);
    }

    let body: { template?: unknown } | null = null;
    try {
      body = (await c.req.json()) as { template?: unknown };
    } catch {
      return c.json({ ok: false, error: "Invalid JSON body." }, 400);
    }

    if (!body || typeof body.template !== "string") {
      return c.json({ ok: false, error: "Field `template` must be a string." }, 400);
    }

    const result = deps?.updateSourceConfig
      ? await deps.updateSourceConfig(body.template)
      : await updateProjectsSourceConfig(body.template);

    if (!result.ok) {
      return c.json({ ok: false, error: result.error }, 400);
    }

    return c.json({ ok: true, config: result.config }, 200);
  });

  app.get("/api/projects", async (c) => {
    applyNoStoreHeaders(c);
    const auth = await resolveProjectAuth(c, deps, { allowCookieFallback: true });
    if (!auth || !auth.intraJwt) {
      return c.json({ ok: false, error: "Zone01 authentication required." }, 401);
    }

    const result = deps?.fetchProjectsDirectory
      ? await deps.fetchProjectsDirectory({
          intraJwt: auth.intraJwt,
          canManageConfig: auth.isAdmin,
          knownLogin: auth.login,
        })
      : await fetchProjectsDirectoryFromIntra({
          intraJwt: auth.intraJwt,
          canManageConfig: auth.isAdmin,
          knownLogin: auth.login,
        });

    if (!result.ok) {
      const status = result.status === 401 ? 401 : 502;
      return c.json(
        { ok: false, stale: result.stale, error: result.error },
        status
      );
    }

    return c.json(result.data, 200);
  });

  app.get("/api/projects/:slug", async (c) => {
    applyNoStoreHeaders(c);
    const slug = (c.req.param("slug") ?? "").trim();
    if (!slug || slug.includes("..") || slug.length > 120) {
      return c.json({ ok: false, error: "Invalid project slug." }, 400);
    }

    const auth = await resolveProjectAuth(c, deps, { allowCookieFallback: true });
    if (!auth || !auth.intraJwt) {
      return c.json({ ok: false, error: "Zone01 authentication required." }, 401);
    }

    const refreshParam = (c.req.query("refresh") ?? "").trim().toLowerCase();
    const forceRefreshSubject = refreshParam === "1" || refreshParam === "true";

    const result = deps?.fetchProjectDetail
      ? await deps.fetchProjectDetail({
          slug,
          intraJwt: auth.intraJwt,
          canManageConfig: auth.isAdmin,
          forceRefreshSubject,
        })
      : await fetchProjectDetailFromIntra({
          slug,
          intraJwt: auth.intraJwt,
          canManageConfig: auth.isAdmin,
          forceRefreshSubject,
        });

    if (!result.ok) {
      const status =
        result.status === 401 ? 401 : result.status === 404 ? 404 : 502;
      return c.json(
        { ok: false, stale: result.stale, error: result.error },
        status
      );
    }

    return c.json(result.data, 200);
  });
}
