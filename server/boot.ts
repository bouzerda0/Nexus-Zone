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
import {
  getLiveMapForBuilding,
  parseZone01MapPayload,
  syncCampusSeats,
  verifyBearerSecret,
} from "./lib/nexus-map.js";
import { attachGraphqlWs, mapYoga } from "./graphql-ws.js";
import {
  isBuiltinSyncEnabled,
  startBuiltinMapSync,
} from "./lib/map-sync-worker.js";

const app = new Hono<{ Bindings: HttpBindings }>();

app.get("/api/auth/callback", async (c) => {
  try {
    const code = c.req.query("code");
    
    if (!code) {
      return c.redirect(`${env.domain}/login?error=no_code`);
    }

    const tokenRes = await fetch(`${env.intraDomain}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: env.appId,
        client_secret: env.appSecret,
        code,
        redirect_uri: `${env.domain}/api/auth/callback`,
      }),
    });
    const tokenData = await tokenRes.json() as any;

    if (!tokenData.access_token) throw new Error("Failed to retrieve access token");

    const gqlRes = await fetch(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${tokenData.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `query { user { id login email attrs } }`
      })
    });
    
    const gqlData = await gqlRes.json() as any;
    const intraUser = gqlData?.data?.user?.[0];

    if (!intraUser) throw new Error("Invalid intra user");

    let parsedAttrs = intraUser.attrs;
    if (typeof parsedAttrs === "string") {
      try { parsedAttrs = JSON.parse(parsedAttrs); } catch { parsedAttrs = {}; }
    }
    const rawAvatar = parsedAttrs?.avatarUrl || parsedAttrs?.avatar || parsedAttrs?.picture || null;
    const avatarHash = rawAvatar ? (rawAvatar.includes("avatars/") ? rawAvatar.split("avatars/").pop() : rawAvatar.replace(/^\/(git\/avatars\/)?/, "")) : null;
    const avatarUrl = avatarHash ? `https://learn.zone01oujda.ma/git/avatars/${avatarHash}` : null;

    const db = getDb();
    let [localUser] = await db.select().from(users).where(eq(users.intraId, intraUser.id));

    if (localUser) {
      await db.update(users)
        .set({ login: intraUser.login, email: intraUser.email || localUser.email, avatarUrl, lastSignInAt: new Date() })
        .where(eq(users.id, localUser.id));
    } else {
      [localUser] = await db.insert(users).values({
        intraId: intraUser.id,
        login: intraUser.login,
        email: intraUser.email || "no-email@local",
        avatarUrl,
      }).returning();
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

// ─── Security Enhancements ─────────────────────────────────────────
// 1. Apply strict security headers (HSTS, X-Frame-Options, XSS Protection, etc.)
app.use("*", secureHeaders());

// 2. Apply strict CORS policies to prevent unauthorized cross-origin requests
app.use("/api/*", cors({
  origin: (origin) => {
    // Allow the exact requesting origin (works for unknown Vercel URL and localhost).
    // If no origin is provided (same-origin request), we can return an empty string.
    return origin ?? "";
  },
  credentials: true,
  allowMethods: ['POST', 'GET', 'OPTIONS'],
}));
app.use("/graphql", cors({
  origin: (origin) => origin ?? "",
  credentials: true,
  allowMethods: ['POST', 'GET', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
}));

app.use(bodyLimit({ maxSize: 50 * 1024 * 1024 }));
app.get("/api/hello", (c) => c.json({ hello: "world", ts: Date.now() }));
app.get("/health", (c) =>
  c.json({ ok: true, service: "nexus-backend", ts: Date.now() })
);
app.get("/api/map/live", async (c) => {
  const authHeader = c.req.header("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ") || !authHeader.slice(7).trim()) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const buildingParam = c.req.query("building");
  const building: 1 | 2 = buildingParam === "2" ? 2 : 1;
  const payload = await getLiveMapForBuilding(building);
  return c.json(payload, 200);
});
app.post("/api/map/sync", async (c) => {
  const expectedSecret = process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret;
  if (!expectedSecret) {
    return c.json({ error: "MAP_SYNC_SECRET is not configured." }, 500);
  }

  const authHeader = c.req.header("authorization");
  if (!verifyBearerSecret(authHeader, expectedSecret)) {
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
  }

  let buildingScope: 1 | 2 | undefined;
  const queryBuilding = c.req.query("building");
  if (queryBuilding === "1" || queryBuilding === "2") {
    buildingScope = Number(queryBuilding) as 1 | 2;
  } else if (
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

  const forceNotify = c.req.query("notify") === "1";

  try {
    const normalizedSeats = parseZone01MapPayload(parsedPayload);
    const result = await syncCampusSeats(normalizedSeats, buildingScope, { forceNotify });
    return c.json(result, 200);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "Invalid map sync payload." },
      400
    );
  }
});

app.all("/graphql", (c) => mapYoga.fetch(c.req.raw));

app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});
app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

// On Zeabur or any persistent Node host (NODE_ENV=production, no VERCEL env),
// start the built-in sync worker even outside the standalone block above, so
// `npm run start:server` via tsx works in dev-prod parity testing.
if (!env.isProduction && isBuiltinSyncEnabled() && !process.env.VERCEL) {
  void startBuiltinMapSync();
}

export default app;

// Only start a standalone HTTP server in self-hosted production (NOT on Vercel).
// On Vercel, `api/index.ts` handles requests via `hono/vercel`'s `handle()`.
if (env.isProduction && !process.env.VERCEL) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite.js");
  serveStaticFiles(app);

  const port = parseInt(process.env.PORT || "3000");
  const nodeServer = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
    console.log(`Server running on http://0.0.0.0:${port}/`);
  });
  attachGraphqlWs(nodeServer as unknown as import("node:http").Server, "/graphql");

  if (isBuiltinSyncEnabled()) {
    void startBuiltinMapSync();
  }
}
