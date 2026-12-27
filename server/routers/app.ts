import type { Context, Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { z } from "zod";
import { recordVisit } from "../lib/analytics.js";
import type { ViewerAppStatus } from "../../contracts/app-modules.js";
import { blockedReason, getAppStatus, isLoginSuspended } from "../lib/app-status.js";
import {
  verifyAdminSessionCookie,
  verifyNexusBearerAuth,
  verifyNexusSessionCookie,
} from "../lib/auth-helpers.js";
import { getAdminEmails } from "../lib/env.js";
import { isSameOriginAllowed, readSessionTokenFromCookieHeader } from "../lib/session.js";

const visitSchema = z.object({
  path: z.string().startsWith("/").max(300),
  referrer: z.string().max(500).nullish(),
  heartbeat: z.boolean().optional(),
});

/** Paths that must keep working during maintenance (tRPC enforces its own check). */
const UNGUARDED_RE = /^\/api\/(auth|trpc|health|visits|app-status|hello)(\/|$)/;

async function resolveVerifiedLogin(c: Context): Promise<string | null> {
  const token = readSessionTokenFromCookieHeader(c.req.header("cookie"));
  if (!token) return null;
  const session = await verifyNexusSessionCookie(token);
  if (session) return session.login;
  return (await verifyNexusBearerAuth(`Bearer ${token}`))?.login ?? null;
}

export async function handlePostVisit(c: Context) {
  if (!isSameOriginAllowed(c.req.raw.headers, c.req.url)) return c.body(null, 403);
  const body = visitSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.body(null, 400);

  await recordVisit({
    ...body.data,
    ip:
      c.req.header("x-real-ip") ??
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
      "unknown",
    userAgent: c.req.header("user-agent"),
    host: c.req.header("x-forwarded-host") ?? c.req.header("host"),
    login: await resolveVerifiedLogin(c).catch(() => null),
  });
  return c.body(null, 204);
}

async function hasAdminSession(c: Context): Promise<boolean> {
  const session = await verifyAdminSessionCookie(c.req.header("cookie"));
  return Boolean(session?.email && getAdminEmails().includes(session.email));
}

async function isViewerSuspended(c: Context): Promise<boolean> {
  const login = await resolveVerifiedLogin(c).catch(() => null);
  return login ? isLoginSuspended(login) : false;
}

export function registerAppHttpRoutes(app: Hono<{ Bindings: HttpBindings }>): void {
  app.use("/api/*", async (c, next) => {
    if (UNGUARDED_RE.test(c.req.path)) return next();
    const reason = blockedReason(await getAppStatus(), { apiPath: c.req.path });
    if (reason && !(await hasAdminSession(c))) return c.json({ error: reason }, 503);
    if (c.req.method !== "GET" && (await isViewerSuspended(c))) {
      return c.json({ error: "This account is suspended." }, 403);
    }
    return next();
  });

  app.get("/api/app-status", async (c) => {
    const [status, isAdmin, suspended] = await Promise.all([
      getAppStatus(),
      hasAdminSession(c),
      isViewerSuspended(c),
    ]);
    c.header("Cache-Control", "no-store");
    return c.json({ ...status, isAdmin, suspended } satisfies ViewerAppStatus);
  });
  app.post("/api/visits", handlePostVisit);
}
