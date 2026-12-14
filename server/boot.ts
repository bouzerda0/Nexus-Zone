import fs from "node:fs";
import path from "node:path";
import type { Server as HttpServer } from "node:http";
import { Hono } from "hono";
import { SignJWT } from "jose";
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
import { registerMapHttpRoutes } from "./routers/map.js";
import { registerAnnouncementsHttpRoutes } from "./routers/announcements.js";
import { registerPiscineWarmupRoutes } from "./routers/piscineWarmup.js";
import { registerNotificationsHttpRoutes } from "./routers/notifications.js";
import { registerAnnouncementsHttpRoutes } from "./routers/announcements.js";
import { saveUserIntraToken } from "./lib/audit-notifications.js";
import {
  isBuiltinSyncEnabled,
  startBuiltinMapSync,
} from "./lib/map-sync-worker.js";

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

export function isAllowedOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") return true;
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

    const token = await new SignJWT({ userId: localUser.id, login: localUser.login })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode(env.jwtSecret));

    return c.redirect(`${env.domain}/auth/callback?token=${token}`);
  } catch (err) {
    console.error("OAuth Callback Error:", err);
    return c.redirect(`${env.domain}/login?error=auth_failed`);
  }
});

// ─── Security & CORS ─────────────────────────────────────────────────
app.use("*", secureHeaders());

const importCorsPolicy = cors({
  origin: (origin) => {
    if (!origin) return null;
    if (origin === "https://profile.zone01oujda.ma") return origin;
    return isAllowedOrigin(origin) ? origin : null;
  },
  credentials: true,
  allowMethods: ["POST", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization", "x-map-sync-secret"],
});

const corsPolicy = cors({
  origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
  credentials: true,
  allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
  allowHeaders: [
    "Content-Type",
    "Authorization",
    "X-Map-Session",
    "x-map-sync-secret",
    "x-intra-token",
  ],
});

app.use("/api/map/import", importCorsPolicy);
app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/map/import") {
    return next();
  }
  return corsPolicy(c, next);
});
app.use("/health", corsPolicy);

app.use(bodyLimit({ maxSize: 50 * 1024 * 1024 }));
app.get("/api/hello", (c) => c.json({ hello: "world", ts: Date.now() }));

registerMapHttpRoutes(app);
registerAnnouncementsHttpRoutes(app);
registerPiscineWarmupRoutes(app);
registerNotificationsHttpRoutes(app);
registerAnnouncementsHttpRoutes(app);

app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

// Built-in sync worker stays disabled by default; only runs if explicitly opted in outside Vercel.
if (!isBootCliEntry && !env.isProduction && isBuiltinSyncEnabled()) {
  void startBuiltinMapSync().catch((err) => {
    console.warn(
      "[map:sync:builtin] Dev worker warning:",
      err instanceof Error ? err.message : err
    );
  });
}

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
    )} | hasMapSyncSecret=${Boolean(
      process.env.MAP_SYNC_SECRET?.trim()
    )} | builtinSync=${isBuiltinSyncEnabled()} | enableMapMock=${env.enableMapMock}`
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

  if (isBuiltinSyncEnabled()) {
    console.log("[boot] Launching asynchronous built-in map sync worker...");
    void startBuiltinMapSync().catch((err) => {
      console.warn(
        "[boot] Built-in sync worker startup warning (server remains online):",
        err instanceof Error ? err.stack ?? err.message : err
      );
    });
  } else {
    console.log("[boot] Built-in map sync disabled (ENABLE_BUILTIN_SYNC=false).");
  }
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
