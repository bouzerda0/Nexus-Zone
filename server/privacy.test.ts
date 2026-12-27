import test, { after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import superjson from "superjson";
import * as relations from "../db/relations.js";
import * as schema from "../db/schema.js";
import type { TrpcContext } from "./context.js";
import { signNexusSessionCookie } from "./lib/auth-helpers.js";
import { env } from "./lib/env.js";
import { setDbForTesting } from "./queries/connection.js";

env.databaseUrl = "postgres://fake.invalid/db";
process.env.DATABASE_URL = env.databaseUrl;
process.env.JWT_SECRET = "privacy-test-secret";
net.Socket.prototype.connect = () => {
  throw new Error("Network access is disabled in privacy tests");
};

// Zone01 stub whose personal attributes must never be forwarded.
globalThis.fetch = async () =>
  Response.json({
    data: {
      user: [{ attrs: { firstName: "Peer", lastName: "Student", email: "attrs.email", phone: "attrs.phone" } }],
      group: [{ id: 1, captainLogin: "users.login", members: [], object: { name: "forum" } }],
    },
  });

// Fake Postgres driver: each query returns one row in which every text column holds
// its own "table.column" name, so any column that reaches a response is identifiable.
const tables = new Map<string, Map<string, PgColumn>>();
for (const value of Object.values(schema)) {
  if (!is(value, PgTable)) continue;
  const { name, columns } = getTableConfig(value);
  tables.set(name, new Map(columns.map((column) => [column.name, column])));
}

function cell(table: string, name: string): unknown {
  const column = tables.get(table)?.get(name);
  if (!column) return 1;
  if (column.enumValues?.length) return column.enumValues[0];
  if (column.dataType === "number") return 1;
  if (column.dataType === "boolean") return false;
  if (column.dataType === "json") return [];
  if (column.dataType === "date") return new Date().toISOString().replace("T", " ").replace("Z", "");
  if (column.getSQLType().startsWith("numeric")) return "1";
  return `${table}.${name}`;
}

function rowsFor(query: string): unknown[][] {
  const match =
    /^select (.+?) from "(\w+)"/is.exec(query) ??
    /^(?:insert into|update|delete from) "(\w+)".* returning (.+)$/is.exec(query);
  if (!match) return [];
  const [list, from] = /^select/i.test(query) ? [match[1], match[2]] : [match[2], match[1]];
  if (from === "user_activity") return [];
  return [
    list.split(/,(?![^(]*\))/).map((item) => {
      const column = /^\s*(?:"(\w+)"\.)?"(\w+)"\s*$/.exec(item);
      return column ? cell(column[1] ?? from, column[2]) : 1;
    }),
  ];
}

const client = {
  options: { parsers: {}, serializers: {} },
  unsafe: (query: string) =>
    Object.assign(Promise.resolve([]), { values: async () => rowsFor(query) }),
  begin: async (run: (tx: unknown) => unknown) => run(client),
};
setDbForTesting(
  drizzle(client as never, { schema: { ...schema, ...relations } }) as unknown as Parameters<
    typeof setDbForTesting
  >[0]
);
after(() => setDbForTesting(undefined));

const { appRouter } = await import("./router.js");
const { default: app } = await import("./boot.js");

const viewer = {
  id: 1,
  intraId: 1,
  login: "viewer",
  email: "viewer.email",
  role: "user",
  intraJwtSealed: "viewer.sealed",
} as TrpcContext["user"];

const PRIVATE_KEY =
  /^(email|phone|role|intraId|intraJwt.*|lastSignInAt|lastAuditSyncAt|password.*|token|sessionToken|p256dh|auth|endpoint)$/i;
const PRIVATE_VALUE = /attrs\.(email|phone)|viewer\.sealed|push_subscriptions\./;
const PUBLIC_COLUMNS = ["login", "avatar_url"];
const PROFILE_COLUMNS = [
  "bio", "github_url", "linkedin_url", "discord_username", "portfolio_url", "skills", "cohort",
];

function assertNoPrivateData(value: unknown, extraColumns: string[], path: string): void {
  if (typeof value === "string") {
    assert.doesNotMatch(value, PRIVATE_VALUE, path);
    const column = /^users\.(\w+)$/.exec(value)?.[1];
    if (column) {
      assert.ok([...PUBLIC_COLUMNS, ...extraColumns].includes(column), `${path} exposes users.${column}`);
    }
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      assert.doesNotMatch(key, PRIVATE_KEY, `${path}.${key}`);
      assertNoPrivateData(child, extraColumns, `${path}.${key}`);
    }
  }
}

async function call(path: string, type: "query" | "mutation", input: unknown) {
  const encoded = JSON.stringify(superjson.serialize(input));
  const url = `http://localhost/api/trpc/${path}`;
  const res = await fetchRequestHandler({
    endpoint: "/api/trpc",
    router: appRouter,
    createContext: ({ req, resHeaders }) =>
      ({ req, resHeaders, user: viewer, intraToken: "viewer-token" }) as unknown as TrpcContext,
    req:
      type === "query"
        ? new Request(`${url}?input=${encodeURIComponent(encoded)}`)
        : new Request(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: encoded,
          }),
  });
  const body = (await res.json()) as { result?: { data: never }; error?: unknown };
  return { status: res.status, body, data: body.result && superjson.deserialize(body.result.data) };
}

const QUERIES: Record<string, { input?: unknown; columns?: string[]; showsPeer?: boolean }> = {
  "transit.list": { showsPeer: true },
  "transit.getById": { input: { id: 1 }, showsPeer: true },
  "habitat.list": { showsPeer: true },
  "habitat.getById": { input: { id: 1 }, showsPeer: true },
  "habitat.getListings": { showsPeer: true },
  "habitat.getProfiles": { showsPeer: true },
  "forum.list": { showsPeer: true },
  "forum.getById": { input: { id: 1 }, showsPeer: true },
  "forum.getUserPosts": { input: { userId: 1 } },
  "spirit.prayerTimes": {},
  "spirit.matchToday": { showsPeer: true },
  "spirit.matchUpcoming": { showsPeer: true },
  "zone01.getProfile": { input: { id: 1 }, columns: PROFILE_COLUMNS, showsPeer: true },
  "eats.getActiveSessions": { showsPeer: true },
  "eats.getSessionDetails": { input: { id: 1 }, showsPeer: true },
  "hub.activityFeed": { showsPeer: true },
  "notifications.getUnread": { showsPeer: true },
  "Talents.getAllPublicProfiles": { columns: PROFILE_COLUMNS, showsPeer: true },
  "squads.getAllSquads": { showsPeer: true },
  "squads.getAvailableProjects": {},
  "squads.getBoard": { showsPeer: true },
  "squads.getRequests": { input: { postId: 1 }, showsPeer: true },
  "squads.getUserSquadPosts": { input: { authorId: 1 }, showsPeer: true },
  "piscineRunner.getDescriptor": { input: { exerciseName: "hello" } },
  "piscineRunner.getWorkspace": { input: { language: "go", exerciseSlug: "hello" } },
  "piscineRunner.getExecutionHistory": { input: {} },
};
// Only ever return the caller's own data, or need a running job.
const OWN_DATA_QUERIES = ["ping", "auth.me", "piscineRunner.getJobStatus", "piscineRunner.getSuiteStatus"];

test("every non-admin query is covered by these privacy tests", () => {
  const procedures = appRouter._def.procedures as unknown as Record<string, { _def: { type: string } }>;
  const queries = Object.entries(procedures)
    .filter(([path, procedure]) => !path.startsWith("admin.") && procedure._def.type === "query")
    .map(([path]) => path);
  assert.deepEqual(queries.sort(), [...Object.keys(QUERIES), ...OWN_DATA_QUERIES].sort());
});

for (const [path, { input, columns = [], showsPeer }] of Object.entries(QUERIES)) {
  test(`${path} exposes only public student fields`, async () => {
    const { status, body, data } = await call(path, "query", input);
    assert.equal(status, 200, JSON.stringify(body));
    if (showsPeer) assert.match(JSON.stringify(data), /users\.login/);
    assertNoPrivateData(data, columns, path);
  });
}

test("mutations that return rows expose only public student fields", async () => {
  const mutations: Record<string, unknown> = {
    "forum.comment": { postId: 1, content: "hi" },
    "forum.votePoll": { pollId: 1, optionId: 1 },
    "squads.createPost": { projectId: "p", projectName: "p", maxMembers: 2 },
    "squads.updatePost": { postId: 1, maxMembers: 2 },
  };
  for (const [path, input] of Object.entries(mutations)) {
    const { status, body, data } = await call(path, "mutation", input);
    assert.equal(status, 200, JSON.stringify(body));
    if (path === "forum.comment") assert.match(JSON.stringify(data), /users\.login/);
    assertNoPrivateData(data, [], path);
  }
});

test("auth.me never returns the sealed Zone01 token", async () => {
  const { data } = await call("auth.me", "query", undefined);
  assert.equal((data as { login: string }).login, "viewer");
  assert.ok(!("intraJwtSealed" in (data as object)));
});

test("student REST routes expose only public student fields", async () => {
  const cookie = await signNexusSessionCookie({ login: "viewer", intraId: 1 });
  const headers = { cookie: `nexus_session=${cookie}`, authorization: `Bearer ${cookie}` };
  for (const path of [
    "/api/notifications",
    "/api/card-profile/peer",
    "/api/piscine/outcomes?piscineKey=go",
    "/api/piscine/snapshots?eventId=1",
    "/api/app-status",
  ]) {
    const res = await app.request(path, { headers });
    const body = await res.json();
    assert.equal(res.status, 200, `${path} ${JSON.stringify(body)}`);
    assertNoPrivateData(body, [], path);
  }
});
