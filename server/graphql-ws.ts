import "dotenv/config";
import http, { type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createPubSub, createSchema, createYoga } from "graphql-yoga";
import { useServer as initGraphqlWsServer } from "graphql-ws/use/ws";
import { WebSocketServer } from "ws";
import { decodeJwt } from "jose";
import {
  getLiveMapForBuilding,
  getMapHealthSummary,
  parseZone01MapPayload,
  subscribeToMapUpdates,
  syncCampusSeats,
  verifyBearerSecret,
} from "./lib/nexus-map.js";
import { isBuiltinSyncRunning } from "./lib/map-sync-worker.js";
import { env } from "./lib/env.js";
import type { BuildingNumber, LiveMapResponse } from "../contracts/nexus-map.js";

const typeDefs = /* GraphQL */ `
  type SeatPresence {
    seatId: String!
    building: Int!
    row: String!
    position: Int!
    login: String!
    fullName: String!
    avatarUrl: String!
    isAuditor: Boolean!
    updatedAt: String!
  }

  type LiveMapPayload {
    building: Int!
    seats: [SeatPresence!]!
    totalSeats: Int!
    onlineCount: Int!
    auditorCount: Int!
    lastSyncedAt: String
  }

  type Query {
    liveMap(building: Int!): LiveMapPayload!
  }

  type Subscription {
    liveMapUpdated(building: Int!): LiveMapPayload!
  }
`;

export const mapPubSub = createPubSub<{
  liveMapUpdated: [building: number, payload: { liveMapUpdated: LiveMapResponse }];
}>();

let bridgeRegistered = false;
function ensurePubSubBridge(): void {
  if (bridgeRegistered) return;
  bridgeRegistered = true;
  subscribeToMapUpdates((payload) => {
    mapPubSub.publish("liveMapUpdated", payload.building, {
      liveMapUpdated: payload,
    });
  });
}

ensurePubSubBridge();

function assertBuildingNumber(raw: number): BuildingNumber {
  if (raw !== 1 && raw !== 2) {
    throw new Error("Invalid building number: expected 1 or 2.");
  }
  return raw;
}

export const mapGraphqlSchema = createSchema({
  typeDefs,
  resolvers: {
    Query: {
      liveMap: async (_parent: unknown, args: { building: number }) => {
        const building = assertBuildingNumber(args.building);
        return getLiveMapForBuilding(building);
      },
    },
    Subscription: {
      liveMapUpdated: {
        subscribe: (_parent: unknown, args: { building: number }) => {
          const building = assertBuildingNumber(args.building);
          return mapPubSub.subscribe("liveMapUpdated", building);
        },
        resolve: (payload: { liveMapUpdated: LiveMapResponse }) =>
          payload.liveMapUpdated,
      },
    },
  },
});

const SUPABASE_LIKE_ORIGINS = ["https://www.nexus-01.xyz", "https://nexus-01.xyz"];

/**
 * Origin allowlist for the standalone map backend. Localhost on any port is
 * always allowed for dev; extra origins (e.g. Vercel previews) can be added
 * via the ALLOWED_ORIGINS env var (comma-separated).
 */
export function isAllowedOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") return true;
    if (SUPABASE_LIKE_ORIGINS.includes(parsed.origin)) return true;
    const domainEnv = (process.env.DOMAIN ?? env.domain).replace(/\/$/, "");
    if (domainEnv && domainEnv === parsed.origin) return true;
    const extra = (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    return extra.includes(parsed.origin);
  } catch {
    return false;
  }
}

export const mapYoga = createYoga({
  schema: mapGraphqlSchema,
  graphqlEndpoint: "/graphql",
  landingPage: false,
  logging: "warn",
  graphiql: {
    subscriptionsProtocol: "WS",
  },
  cors: (request) => {
    const origin = request.headers.get("origin");
    if (!isAllowedOrigin(origin)) return false;
    return {
      origin: origin as string,
      credentials: true,
      allowedHeaders: ["content-type", "authorization"],
      methods: ["GET", "POST", "OPTIONS"],
    };
  },
});

function extractTokenUser(token: unknown): { login: string } | null {
  if (typeof token !== "string" || !token.trim()) return null;
  const cleaned = token.replace(/^Bearer\s+/i, "").trim();
  if (!cleaned) return null;
  try {
    const payload = decodeJwt(cleaned) as Record<string, unknown>;
    const login =
      typeof payload.login === "string"
        ? payload.login
        : typeof payload.sub === "string"
        ? payload.sub
        : "user";
    return { login };
  } catch {
    return { login: "user" };
  }
}

const attachedServers: WeakSet<HttpServer> =
  ((globalThis as Record<string, unknown>).__nexusGraphqlWsAttachedServers as
    | WeakSet<HttpServer>
    | undefined) ?? new WeakSet<HttpServer>();
(globalThis as Record<string, unknown>).__nexusGraphqlWsAttachedServers =
  attachedServers;

export function attachGraphqlWs(
  httpServer: HttpServer,
  endpointPath = "/graphql"
): WebSocketServer | null {
  if (attachedServers.has(httpServer)) {
    return null;
  }
  attachedServers.add(httpServer);
  ensurePubSubBridge();

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (request, socket, head) => {
    try {
      const reqUrl = new URL(
        request.url || "/",
        `http://${request.headers.host || "localhost"}`
      );
      const normalizedPath = reqUrl.pathname.replace(/\/+$/, "") || "/";
      const normalizedEndpoint = endpointPath.replace(/\/+$/, "") || "/";
      // Non-graphql paths (Vite HMR @ /?token=... etc.) pass through untouched
      if (normalizedPath !== normalizedEndpoint) return;

      // Browser WS upgrades always include an Origin header; enforce the allowlist
      // whenever Origin is present (while permitting non-browser Node/CLI WS clients).
      const origin = request.headers.origin;
      const host = request.headers.host ?? "";
      const isSameHost =
        !!origin && new URL(origin, `http://${host}`).host === host;
      if (origin && !isAllowedOrigin(origin) && !isSameHost) {
        console.warn(
          `[graphql-ws] Rejected WS upgrade from disallowed origin: ${origin}`
        );
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  initGraphqlWsServer(
    {
      schema: mapGraphqlSchema,
      onConnect: async (ctx) => {
        const params = ctx.connectionParams as Record<string, unknown> | undefined;
        const user = extractTokenUser(params?.token ?? params?.authorization);
        return { user };
      },
      execute: (args) => {
        const execFn = mapYoga.getEnveloped().execute;
        return execFn(args);
      },
      subscribe: (args) => {
        const subFn = mapYoga.getEnveloped().subscribe;
        return subFn(args);
      },
      onSubscribe: async (ctx, _id, payload) => {
        const { schema, parse, validate, contextFactory } = mapYoga.getEnveloped({
          ...ctx,
          req: ctx.extra.request,
          socket: ctx.extra.socket,
          params: payload,
        });

        const args = {
          schema,
          operationName: payload.operationName,
          document: parse(payload.query),
          variableValues: payload.variables,
          contextValue: await contextFactory(),
        };

        const errors = validate(args.schema, args.document);
        if (errors.length) return errors;
        return args;
      },
    },
    wss
  );

  return wss;
}

async function readNodeRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function handleStandaloneHttp(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const origin = req.headers.origin;
  if (isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin as string);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization");
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/health") {
    const summary = getMapHealthSummary();
    writeJson(res, 200, {
      ok: true,
      seatsCount: summary.seatsCount,
      lastSyncedAt: summary.lastSyncedAt,
      syncRunning: isBuiltinSyncRunning(),
    });
    return;
  }

  if (
    req.method === "POST" &&
    (url.pathname === "/api/map/sync" || url.pathname === "/api/map/notify")
  ) {
    const expectedSecret = process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret;
    if (!expectedSecret) {
      writeJson(res, 500, { error: "MAP_SYNC_SECRET is not configured." });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!verifyBearerSecret(authHeader, expectedSecret)) {
      writeJson(res, 401, { error: "Unauthorized" });
      return;
    }

    const rawText = await readNodeRequestBody(req);
    const trimmed = rawText.trim();
    if (!trimmed) {
      writeJson(res, 400, { error: "Empty request body." });
      return;
    }

    let parsedPayload: unknown = rawText;
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        parsedPayload = JSON.parse(trimmed) as unknown;
      } catch {
        writeJson(res, 400, { error: "Invalid JSON payload." });
        return;
      }
    }

    let buildingScope: BuildingNumber | undefined;
    const queryBuilding = url.searchParams.get("building");
    if (queryBuilding === "1" || queryBuilding === "2") {
      buildingScope = Number(queryBuilding) as BuildingNumber;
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

    const forceNotify =
      url.pathname === "/api/map/notify" || url.searchParams.get("notify") === "1";

    try {
      const normalizedSeats = parseZone01MapPayload(parsedPayload);
      const result = await syncCampusSeats(normalizedSeats, buildingScope, {
        forceNotify,
      });
      console.log(
        `[graphql-ws] Synced ${result.synced} seats | changedBuildings=${JSON.stringify(
          result.changedBuildings ?? []
        )} | forceNotify=${forceNotify}`
      );
      writeJson(res, 200, result);
    } catch (err) {
      writeJson(res, 400, {
        error: err instanceof Error ? err.message : "Invalid map sync payload.",
      });
    }
    return;
  }

  // Forward /graphql (HTTP Query & GraphiQL) to Yoga
  await mapYoga(req, res);
}

const entryScriptName =
  typeof process.argv[1] === "string" ? path.basename(process.argv[1]) : "";
const isMainEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href &&
  /^graphql-ws\.(ts|js|mjs|cjs)$/i.test(entryScriptName);

if (isMainEntry) {
  const port = Number.parseInt(process.env.PORT || "8080", 10) || 8080;
  const server = http.createServer((req, res) => {
    void handleStandaloneHttp(req, res).catch((err) => {
      console.error("[graphql-ws] HTTP error:", err);
      if (!res.headersSent) {
        writeJson(res, 500, { error: "Internal server error" });
      }
    });
  });

  attachGraphqlWs(server, "/graphql");

  server.listen(port, "0.0.0.0", () => {
    console.log(
      `[graphql-ws] Nexus Map GraphQL HTTP & WS server listening on http://0.0.0.0:${port}/graphql`
    );
  });

  const shutdown = () => {
    console.log("\n[graphql-ws] Shutting down...");
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
