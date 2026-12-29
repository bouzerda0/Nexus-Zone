import fs from "node:fs";
import path from "node:path";
import type { Server as HttpServer } from "node:http";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getDb } from "./queries/connection.js";
import { users } from "../db/schema.js";
import { secureHeaders } from "hono/secure-headers";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router.js";
import { createContext } from "./context.js";
import { env } from "./lib/env.js";
import { checkDatabaseHealth, signNexusSessionCookie } from "./lib/auth-helpers.js";
import { saveUserIntraToken } from "./lib/audit-notifications.js";
import { scheduleProjectOutcomesSync } from "./lib/project-outcomes-cache.js";
import { recordLogin } from "./lib/analytics.js";
import { recordError } from "./lib/admin-log.js";
import { isLoginSuspended, isUserSuspended } from "./lib/app-status.js";
import { registerAppHttpRoutes } from "./routers/app.js";
import { registerAnnouncementsHttpRoutes } from "./routers/announcements.js";
import { registerPiscineWarmupRoutes } from "./routers/piscineWarmup.js";
import { registerNotificationsHttpRoutes } from "./routers/notifications.js";
import { registerHubHttpRoutes } from "./routers/hub.js";
import { registerCardProfileHttpRoutes } from "./routers/cardProfile.js";
import { registerProjectsHttpRoutes } from "./routers/projects.js";
import { registerPiscineOutcomesHttpRoutes } from "./routers/piscineOutcomes.js";
import {
  NEXUS_SESSION_COOKIE_NAME,
  cleanCookieToken,
  decodeJwtExpSeconds,
  decodeJwtPayload,
  getJwtRemainingMaxAgeSeconds,
  getSessionCookieOptionsForRequest,
  isJwtExpired,
  isProtectedPagePath,
  isSameOriginAllowed,
  isValidSessionCookieToken,
  readSessionTokenFromCookieHeader,
  serializeClearSessionCookie,
  serializeSessionCookie,
  validateSafeNextPath,
} from "./lib/session.js";

const entryScriptName =
  typeof process.argv[1] === "string" ? path.basename(process.argv[1]) : "";
const isBootCliEntry =
  !process.env.VERCEL &&
  (/^boot\.(js|ts|mjs|cjs)$/i.test(entryScriptName) ||
    (env.isProduction && !process.env.VITE));

if (isBootCliEntry) {
  process.on("uncaughtException", (err) => {
    console.error(
      "[boot] FATAL uncaughtException:",
      err instanceof Error ? err.stack ?? err.message : err
    );
    process.exit(1);
  });

  process.on("unhandledRejection", (reason) => {
    console.error(
      "[boot] Unhandled promise rejection:",
      reason instanceof Error ? reason.stack ?? reason.message : reason
    );
  });
}

const DEFAULT_ALLOWED_ORIGINS = ["https://www.nexus-01.xyz", "https://nexus-01.xyz"];

export function isConfiguredAppOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (DEFAULT_ALLOWED_ORIGINS.includes(parsed.origin)) return true;
    const domainEnv = (process.env.DOMAIN ?? env.domain).replace(/\/$/, "");
    if (domainEnv && domainEnv === parsed.origin) return true;
    const appUrlEnv = (process.env.APP_URL ?? "").replace(/\/$/, "");
    if (appUrlEnv && appUrlEnv === parsed.origin) return true;
    const sharedAppUrlEnv = (process.env.SHARED_APP_URL ?? "").replace(/\/$/, "");
    if (sharedAppUrlEnv && sharedAppUrlEnv === parsed.origin) return true;
    const extra = (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    return extra.includes(parsed.origin);
  } catch {
    return false;
  }
}

export function isAllowedOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") return true;
    return isConfiguredAppOrigin(origin);
  } catch {
    return false;
  }
}

const app = new Hono<{ Bindings: HttpBindings }>();

app.get("/api/auth/callback", async (c) => {
  try {
    const code = c.req.query("code");

    if (!code) {
      return c.redirect(`${env.domain}/login?error=no_code`);
    }

    const tokenRes = await fetch(`${env.intraDomain}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: env.appId,
        client_secret: env.appSecret,
        code,
        redirect_uri: `${env.domain}/api/auth/callback`,
      }),
    });
    const tokenData = (await tokenRes.json()) as any;

    if (!tokenData.access_token) throw new Error("Failed to retrieve access token");

    const gqlRes = await fetch(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `query { user { id login email attrs } }`,
      }),
    });

    const gqlData = (await gqlRes.json()) as any;
    const intraUser = gqlData?.data?.user?.[0];

    if (!intraUser) throw new Error("Invalid intra user");

    let parsedAttrs = intraUser.attrs;
    if (typeof parsedAttrs === "string") {
      try {
        parsedAttrs = JSON.parse(parsedAttrs);
      } catch {
        parsedAttrs = {};
      }
    }
    const rawAvatar =
      parsedAttrs?.avatarUrl || parsedAttrs?.avatar || parsedAttrs?.picture || null;
    const avatarHash = rawAvatar
      ? rawAvatar.includes("avatars/")
        ? rawAvatar.split("avatars/").pop()
        : rawAvatar.replace(/^\/(git\/avatars\/)?/, "")
      : null;
    const avatarUrl = avatarHash
      ? `https://learn.zone01oujda.ma/git/avatars/${avatarHash}`
      : null;

    const db = getDb();
    let [localUser] = await db
      .select()
      .from(users)
      .where(eq(users.intraId, intraUser.id));

    if (localUser) {
      await db
        .update(users)
        .set({
          login: intraUser.login,
          email: intraUser.email || localUser.email,
          avatarUrl,
          lastSignInAt: new Date(),
        })
        .where(eq(users.id, localUser.id));
    } else {
      [localUser] = await db
        .insert(users)
        .values({
          intraId: intraUser.id,
          login: intraUser.login,
          email: intraUser.email || "no-email@local",
          avatarUrl,
        })
        .returning();
    }

    try {
      await saveUserIntraToken({
        login: localUser.login,
        intraId: localUser.intraId,
        intraJwt: tokenData.access_token,
      });
    } catch {
      // Non-fatal: OAuth access token may not always be a GraphQL JWT
    }

    scheduleProjectOutcomesSync({
      intraJwt: tokenData.access_token,
      login: localUser.login,
      userId: localUser.intraId,
    });

    if (await isUserSuspended(localUser.id)) {
      return c.redirect(`${env.domain}/login?error=suspended`);
    }
    await recordLogin(localUser.login, "oauth", c.req.header("user-agent"));

    const token = await signNexusSessionCookie({
      login: localUser.login,
      intraId: localUser.intraId,
      expiresIn: "7d",
    });

    const cookieOpts = getSessionCookieOptionsForRequest(
      c.req.raw.headers,
      getJwtRemainingMaxAgeSeconds(token),
      c.req.url
    );
    c.header(
      "Set-Cookie",
      serializeSessionCookie(NEXUS_SESSION_COOKIE_NAME, token, cookieOpts)
    );
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return c.redirect(`${env.domain}/auth/callback?token=${token}`);
  } catch (err) {
    console.error("OAuth Callback Error:", err);
    return c.redirect(`${env.domain}/login?error=auth_failed`);
  }
});

// ─── Security & CORS ─────────────────────────────────────────────────
app.use(
  "*",
  secureHeaders({
    xFrameOptions: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
  })
);

const corsPolicy = cors({
  origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
  credentials: true,
  allowMethods: ["GET", "POST", "PUT", "PATCH", "OPTIONS"],
  allowHeaders: [
    "Content-Type",
    "Authorization",
    "x-intra-token",
  ],
});

app.use("/api/*", corsPolicy);
app.use("/health", corsPolicy);

const requestBodyLimit = bodyLimit({ maxSize: 50 * 1024 * 1024 });
app.use("*", async (c, next) => {
  const method = c.req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }
  const contentLength = c.req.header("content-length");
  const transferEncoding = c.req.header("transfer-encoding");
  if (!transferEncoding && (!contentLength || contentLength === "0")) {
    return next();
  }
  return requestBodyLimit(c, next);
});

app.onError(async (err, c) => {
  console.error("[api] Unhandled error:", err.message);
  await recordError(`${c.req.method} ${c.req.routePath}`, err);
  return c.json({ error: "Internal Server Error" }, 500);
});

app.get("/api/hello", (c) => c.json({ hello: "world", ts: Date.now() }));

registerAppHttpRoutes(app);

// ─── Session Auth Endpoints (HttpOnly nexus_session cookie) ───────────
app.post("/api/auth/login", async (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  if (!isSameOriginAllowed(c.req.raw.headers, c.req.url, isConfiguredAppOrigin)) {
    return c.json({ error: "Cross-origin request denied" }, 403);
  }

  let body: { username?: unknown; login?: unknown; password?: unknown; next?: unknown };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: "Invalid request payload" }, 400);
  }

  const rawUsername =
    typeof body.username === "string"
      ? body.username
      : typeof body.login === "string"
      ? body.login
      : "";
  const username = rawUsername.trim();
  const password = typeof body.password === "string" ? body.password : "";
  const safeNext = validateSafeNextPath(
    typeof body.next === "string" ? body.next : null,
    "/hub"
  );

  if (!username || !password) {
    return c.json({ error: "Username and password are required" }, 400);
  }

  const intraBase = (process.env.INTRA_DOMAIN || env.intraDomain).replace(/\/$/, "");
  const credentials = Buffer.from(`${username}:${password}`, "utf-8").toString("base64");

  let signinRes: Response;
  try {
    signinRes = await fetch(`${intraBase}/api/auth/signin`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return c.json({ error: "Unable to reach Zone01 authentication server" }, 502);
  }

  if (!signinRes.ok) {
    if (signinRes.status === 429 || signinRes.status >= 500) {
      return c.json(
        { error: "Zone01 authentication server is temporarily unavailable. Please try again." },
        503
      );
    }
    return c.json({ error: "Invalid username or password" }, 401);
  }

  const rawTokenText = (await signinRes.text()).trim();
  let candidateToken = rawTokenText;
  if (rawTokenText.startsWith("{")) {
    try {
      const parsedJson = JSON.parse(rawTokenText) as {
        token?: unknown;
        jwt?: unknown;
        access_token?: unknown;
      };
      const extracted = parsedJson.token ?? parsedJson.jwt ?? parsedJson.access_token;
      if (typeof extracted === "string") {
        candidateToken = extracted;
      }
    } catch {
      // Fall back to cleanCookieToken below.
    }
  }
  const token = cleanCookieToken(candidateToken);
  if (!token || isJwtExpired(token)) {
    return c.json({ error: "Received invalid or expired session token" }, 401);
  }

  const payload = decodeJwtPayload(token);
  let resolvedLogin = username;
  let resolvedIntraId: number | null = null;
  const subNum = Number(payload?.sub ?? payload?.userId ?? payload?.id);
  if (Number.isFinite(subNum) && subNum > 0) {
    resolvedIntraId = subNum;
  }

  // Best-effort profile lookup for canonical Zone01 login & DB token sealing.
  try {
    const gqlRes = await fetch(`${intraBase}/api/graphql-engine/v1/graphql`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "query { user { id login } }" }),
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (gqlRes.ok) {
      const gqlJson = (await gqlRes.json()) as {
        data?: { user?: Array<{ id?: number; login?: string }> };
      };
      const userRow = gqlJson.data?.user?.[0];
      if (userRow?.login) resolvedLogin = userRow.login.trim();
      if (typeof userRow?.id === "number" && Number.isFinite(userRow.id)) {
        resolvedIntraId = userRow.id;
      }
    }
  } catch {
    // Non-fatal: keep JWT-derived values.
  }

  try {
    await saveUserIntraToken({
      login: resolvedLogin,
      intraId: resolvedIntraId ?? 0,
      intraJwt: token,
    });
  } catch {
    // Non-fatal when DB is unavailable in dev/preview.
  }

  scheduleProjectOutcomesSync({
    intraJwt: token,
    login: resolvedLogin,
    userId: resolvedIntraId,
  });
  if (await isLoginSuspended(resolvedLogin)) {
    return c.json({ error: "This account is suspended" }, 403);
  }
  await recordLogin(resolvedLogin, "password", c.req.header("user-agent"));

  const maxAge = getJwtRemainingMaxAgeSeconds(token);
  const cookieOpts = getSessionCookieOptionsForRequest(
    c.req.raw.headers,
    maxAge,
    c.req.url
  );
  c.header(
    "Set-Cookie",
    serializeSessionCookie(NEXUS_SESSION_COOKIE_NAME, token, cookieOpts)
  );

  return c.json({
    ok: true,
    login: resolvedLogin,
    intraId: resolvedIntraId,
    next: safeNext,
    exp: decodeJwtExpSeconds(token),
    token,
  });
});

app.post("/api/auth/logout", (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  if (!isSameOriginAllowed(c.req.raw.headers, c.req.url, isConfiguredAppOrigin)) {
    return c.json({ error: "Cross-origin request denied" }, 403);
  }
  c.header(
    "Set-Cookie",
    serializeClearSessionCookie(c.req.raw.headers, c.req.url)
  );
  return c.json({ ok: true });
});

app.get("/api/auth/me", (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const authHeader = c.req.header("authorization");
  let token = "";
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = cleanCookieToken(authHeader.slice(7));
  }
  if (!token) {
    token = readSessionTokenFromCookieHeader(c.req.header("cookie"));
  }

  if (!token || !isValidSessionCookieToken(token)) {
    c.header(
      "Set-Cookie",
      serializeClearSessionCookie(c.req.raw.headers, c.req.url)
    );
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }

  const payload = decodeJwtPayload(token);
  const login =
    typeof payload?.login === "string"
      ? payload.login
      : typeof payload?.username === "string"
      ? payload.username
      : typeof payload?.sub === "string"
      ? payload.sub
      : null;
  const rawId = Number(payload?.sub ?? payload?.userId ?? payload?.id);
  const intraId = Number.isFinite(rawId) && rawId > 0 ? rawId : null;

  return c.json({
    ok: true,
    login,
    intraId,
    exp: decodeJwtExpSeconds(token),
  });
});

const handleHealthCheck = async (c: import("hono").Context) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  c.header("Pragma", "no-cache");
  const status = await checkDatabaseHealth();
  return c.json(status, status.ok ? 200 : 503);
};

app.get("/api/health", handleHealthCheck);
app.get("/health", handleHealthCheck);

registerAnnouncementsHttpRoutes(app);
registerPiscineWarmupRoutes(app);
registerNotificationsHttpRoutes(app);
registerHubHttpRoutes(app);
registerCardProfileHttpRoutes(app);
registerProjectsHttpRoutes(app);
registerPiscineOutcomesHttpRoutes(app);

app.use("/api/trpc/*", async (c) => {
  const errorWrites: Promise<void>[] = [];
  const response = await fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
    onError: ({ error, path }) => {
      if (error.code === "INTERNAL_SERVER_ERROR") {
        errorWrites.push(recordError(`trpc ${path ?? "unknown"}`, error));
      }
    },
  });
  await Promise.all(errorWrites);
  return response;
});
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

// Zero-flash server-side 307 redirect guard for protected HTML pages and /login.
app.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    return next();
  }
  const url = new URL(c.req.url);
  const pathname = url.pathname;
  const accept = c.req.header("accept") ?? "";
  const isHtmlRequest =
    pathname === "/" || accept.includes("text/html") || accept === "*/*" || !accept;
  if (!isHtmlRequest) {
    return next();
  }

  const cookieToken = readSessionTokenFromCookieHeader(c.req.header("cookie"));
  const hasValidSession = Boolean(cookieToken && isValidSessionCookieToken(cookieToken));

  if (pathname === "/login") {
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    if (hasValidSession) {
      const safeNext = validateSafeNextPath(url.searchParams.get("next"), "/hub");
      return c.redirect(safeNext, 307);
    }
    return next();
  }

  if (isProtectedPagePath(pathname)) {
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    if (!hasValidSession) {
      if (cookieToken) {
        c.header(
          "Set-Cookie",
          serializeClearSessionCookie(c.req.raw.headers, c.req.url)
        );
      }
      const nextTarget = validateSafeNextPath(`${pathname}${url.search}`, "/hub");
      const redirectUrl =
        nextTarget === "/hub" && pathname === "/"
          ? "/login"
          : `/login?next=${encodeURIComponent(nextTarget)}`;
      return c.redirect(redirectUrl, 307);
    }
  }

  return next();
});

export default app;

async function main(): Promise<void> {
  const port = Number(process.env.PORT) || 8080;
  const backendOnlyFlag = process.env.BACKEND_ONLY === "true";
  const publicIndexPath = path.resolve(process.cwd(), "dist/public/index.html");
  const hasFrontendAssets = !backendOnlyFlag && fs.existsSync(publicIndexPath);

  console.log(
    `[boot] Starting Nexus Backend (HTTP API) | node=${process.version} | pid=${process.pid} | cwd=${process.cwd()} | port=${port} | nodeEnv=${
      process.env.NODE_ENV ?? "<unset>"
    } | backendOnly=${!hasFrontendAssets}`
  );
  console.log(
    `[boot] Env flags | hasDatabaseUrl=${Boolean(
      process.env.DATABASE_URL?.trim()
    )}`
  );

  if (hasFrontendAssets) {
    const { serveStaticFiles } = await import("./lib/vite.js");
    serveStaticFiles(app);
    console.log("[boot] Serving static frontend assets from dist/public.");
  } else {
    app.notFound((c) => c.json({ error: "Not Found" }, 404));
    console.log(
      "[boot] Pure backend-only mode active (serving /api/health and /api/*)."
    );
  }

  const { serve } = await import("@hono/node-server");
  const nodeServer = serve(
    { fetch: app.fetch, port, hostname: "0.0.0.0" },
    () => {
      console.log(`[boot] HTTP server listening on http://0.0.0.0:${port}`);
    }
  ) as unknown as HttpServer;

  const shutdown = (signal: string) => {
    console.log(`[boot] Received ${signal}, shutting down HTTP server...`);
    nodeServer.close(() => {
      process.exit(0);
    });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  void import("./lib/piscine-runner/engine.js")
    .then(({ detectHostCapabilities }) => detectHostCapabilities())
    .then((caps) => {
      console.log(
        `[boot] Runner capabilities | sandboxMode=${caps.sandboxMode} | docker=${caps.docker.available} | unshare=${caps.unshare.available}${caps.unshare.errorCode ? `(${caps.unshare.errorCode})` : ""} | jdk=${caps.jdk.available}${caps.jdk.javacVersion ? `(${caps.jdk.javacVersion})` : ""} | rust=${caps.rustToolchain.available}${caps.rustToolchain.rustcVersion ? `(${caps.rustToolchain.rustcVersion})` : ""} | remoteJava=${Boolean(caps.remoteJava?.available)} | remoteRust=${Boolean(caps.remoteRust?.available)}`
      );
    })
    .catch(() => {});
}

if (isBootCliEntry) {
  void main().catch((err) => {
    console.error(
      "[boot] FATAL startup failure:",
      err instanceof Error ? err.stack ?? err.message : err
    );
    process.exit(1);
  });
}
