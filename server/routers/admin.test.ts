import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { SignJWT } from "jose";
import superjson from "superjson";
import { createContext } from "../context.js";
import { env } from "../lib/env.js";
import { getDb } from "../queries/connection.js";
import { appRouter } from "../router.js";

// ─── Isolation: no real database, no network ──────────────────────
// env.ts loads .env with override, so force the in-memory DB stub before the
// first getDb() call and make any socket connection a hard failure.
env.databaseUrl = "";
process.env.DATABASE_URL = "";
net.Socket.prototype.connect = () => {
  throw new Error("Network access is disabled in admin auth tests");
};

const SECRET = "admin-test-secret";
const ADMIN_EMAIL = "admin@example.test";
const ADMIN_ROW = {
  id: 1,
  intraId: 5615,
  login: "abouzerd",
  email: ADMIN_EMAIL,
  role: "admin",
  count: 3,
  title: "row",
  createdAt: new Date(),
};

let writes: string[] = [];
let inserted: Record<string, unknown>[] = [];
let selected: Record<string, unknown> = ADMIN_ROW;
let failure: Error | null = null;

function chain(rows: unknown[]): unknown {
  const promise = failure ? Promise.reject(failure) : Promise.resolve(rows);
  promise.catch(() => {});
  return new Proxy({}, {
    get: (_t, prop) =>
      prop === "then"
        ? promise.then.bind(promise)
        : (arg: unknown) => {
            if (prop === "values") inserted.push(arg as Record<string, unknown>);
            return chain(rows);
          },
  });
}
// Every lookup returns the admin's row, so a forged token for user 5615
// resolves to the real admin: only the cookie check can stop it.
const db = getDb() as unknown as Record<string, unknown>;
db.select = () => chain([selected]);
db.selectDistinct = () => chain([]);
db.execute = () => {
  writes.push("execute");
  return chain([{ label: "Forum posts", count: 1, rows: null }]);
};
db.transaction = (run: (tx: unknown) => unknown) => run(db);
for (const op of ["insert", "update", "delete"]) {
  db[op] = () => {
    writes.push(op);
    return chain([selected]);
  };
}

beforeEach(() => {
  writes = [];
  inserted = [];
  selected = ADMIN_ROW;
  failure = null;
  process.env.JWT_SECRET = SECRET;
  process.env.ADMIN_EMAILS = ADMIN_EMAIL;
  process.env.NODE_ENV = "test";
});

// Read from the router itself, so a new procedure is covered automatically.
const PROCEDURES = Object.entries(
  appRouter._def.procedures as unknown as Record<string, { _def: { type: string } }>
).filter(([path]) => path.startsWith("admin."));
const ALL = PROCEDURES.map(([path]) => path.slice("admin.".length)).filter((name) => name !== "login");
const isQuery = (name: string) =>
  PROCEDURES.some(([path, { _def }]) => path === `admin.${name}` && _def.type === "query");

function call(name: string, headers: Record<string, string>, input?: unknown) {
  const body = JSON.stringify(superjson.serialize(input));
  const query = isQuery(name);
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    router: appRouter,
    createContext,
    req: new Request(
      `http://localhost/api/trpc/admin.${name}${query ? `?input=${encodeURIComponent(body)}` : ""}`,
      {
        method: query ? "GET" : "POST",
        headers: { "content-type": "application/json", ...headers },
        body: query ? undefined : body,
      }
    ),
  });
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const forge = (claims: object, alg = "HS256") =>
  `${b64({ alg, typ: "JWT" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 600, ...claims })}.${
    alg === "none" ? "" : Buffer.from("junk-signature").toString("base64url")
  }`;
const adminClaims = { login: "abouzerd", email: ADMIN_EMAIL, scope: "nexus-session" };
function sign(claims: Record<string, unknown>, secret = SECRET, exp: string | null = "1h") {
  const jwt = new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setIssuedAt();
  if (exp) jwt.setExpirationTime(exp);
  return jwt.sign(new TextEncoder().encode(secret));
}
const cookie = (token: string) => ({ cookie: `nexus_session=${token}` });

async function assertAllRejected(headers: Record<string, string>, status: number, label: string) {
  for (const name of ALL) {
    const res = await call(name, headers);
    assert.equal(res.status, status, `${label}: ${name}`);
  }
  assert.deepEqual(writes, [], `${label}: must not write to the database`);
}

test("the rejection tests cover reads, analytics, exports, diagnostics and deletes", () => {
  for (const name of [
    "session", "overview.summary", "analytics.summary", "analytics.series", "users.delete",
    "content.delete", "announcements.sync", "operations.export", "operations.hygieneFix", "system.health",
    "system.audit",
  ]) {
    assert.ok(ALL.includes(name), name);
  }
});

test("forged Zone01 token for user 5615 is rejected on all admin routes", async () => {
  const token = forge({ sub: "5615" });
  await assertAllRejected({ authorization: `Bearer ${token}` }, 401, "bearer");
  await assertAllRejected(cookie(token), 401, "cookie");
});

test("missing, tampered, expired or mis-scoped sessions are rejected", async () => {
  await assertAllRejected({}, 401, "missing");
  await assertAllRejected(cookie(forge(adminClaims)), 401, "junk signature");
  await assertAllRejected(cookie(forge(adminClaims, "none")), 401, "alg none");
  await assertAllRejected(cookie(await sign(adminClaims, "other")), 401, "wrong secret");
  await assertAllRejected(cookie(await sign(adminClaims, SECRET, "-1m")), 401, "expired");
  await assertAllRejected(cookie(await sign(adminClaims, SECRET, null)), 401, "no expiry");
  await assertAllRejected(cookie(await sign({ ...adminClaims, scope: "x" })), 401, "scope");
  const valid = await sign(adminClaims);
  await assertAllRejected({ authorization: `Bearer ${valid}` }, 401, "session as bearer");
});

test("validly signed sessions without an allowed admin email get 403", async () => {
  const student = await sign({ ...adminClaims, email: "student@example.test" });
  await assertAllRejected(cookie(student), 403, "other email");
  await assertAllRejected(
    cookie(await sign({ login: "abouzerd", scope: "nexus-session" })), 403, "no email");
  process.env.ADMIN_EMAILS = "";
  await assertAllRejected(cookie(await sign(adminClaims)), 403, "empty ADMIN_EMAILS");
});

test("missing JWT_SECRET fails closed with no fallback secret", async () => {
  delete process.env.JWT_SECRET;
  process.env.CRON_SECRET = "cron";
  try {
    for (const secret of ["super-secret-default-key-for-dev", "cron"]) {
      await assertAllRejected(cookie(await sign(adminClaims, secret)), 401, "fallback secret");
    }
    const login = await call("login", {}, { identifier: "abouzerd", password: "pw" });
    assert.equal(login.status, 500);
    assert.equal(login.headers.get("set-cookie"), null);
  } finally {
    delete process.env.CRON_SECRET;
  }
});

test("admin login issues a hardened cookie that opens the dashboard", async (t) => {
  process.env.NODE_ENV = "production";
  const zone01Token = forge({ sub: "5615" });
  t.mock.method(globalThis, "fetch", async (url: string) =>
    String(url).endsWith("/api/auth/signin")
      ? new Response(JSON.stringify(zone01Token))
      : Response.json({ data: { user: [{ id: 5615, login: "abouzerd", email: ADMIN_EMAIL }] } })
  );

  const login = await call("login", {}, { identifier: "abouzerd", password: "pw" });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /^nexus_session=/);
  assert.match(setCookie, /; HttpOnly/);
  assert.match(setCookie, /; SameSite=None/);
  assert.match(setCookie, /; Secure/);
  assert.match(setCookie, /; Partitioned/);

  // The browser also sends the Zone01 bearer token; the cookie must still win.
  const headers = {
    cookie: setCookie.split(";")[0]!,
    authorization: `Bearer ${zone01Token}`,
  };
  const session = await call("session", headers);
  assert.equal(session.status, 200);
  assert.match(await session.text(), /admin@example\.test/);
  assert.equal((await call("system.errors", headers)).status, 200);
});

const adminHeaders = async () => cookie(await sign(adminClaims));
const audits = () => inserted.filter((row) => "actorEmail" in row);

test("analytics accept only the supported date ranges", async () => {
  const headers = await adminHeaders();
  for (const range of ["24h", "7d", "30d", "90d", "all"]) {
    assert.equal((await call("analytics.heatmap", headers, { range })).status, 200, range);
  }
  assert.equal((await call("analytics.heatmap", headers, { range: "1y" })).status, 400);
});

test("content deletion is audited with the exact counts, and rejects unknown modules", async () => {
  const headers = await adminHeaders();
  const input = { module: "forum-posts", ids: ["1"] };
  assert.equal((await call("content.delete", headers, input)).status, 200);
  assert.deepEqual(audits(), [
    {
      actorEmail: ADMIN_EMAIL,
      action: "content.delete",
      targetType: "forum-posts",
      targetId: "1",
      metadata: { deleted: { "Forum posts": 1 } },
    },
  ]);
  writes = [];
  assert.equal((await call("content.delete", headers, { module: "system_config", ids: ["1"] })).status, 400);
  assert.deepEqual(writes, []);
});

test("admins cannot delete, demote or suspend themselves or another configured admin", async () => {
  process.env.ADMIN_EMAILS = `${ADMIN_EMAIL},second@example.test`;
  const headers = await adminHeaders();
  for (const row of [ADMIN_ROW, { ...ADMIN_ROW, id: 2, login: "second", email: "Second@example.test" }]) {
    selected = row;
    for (const [name, input] of [
      ["users.delete", { userId: row.id, confirmLogin: row.login }],
      ["users.setRole", { userId: row.id, role: "user" }],
      ["users.setSuspended", { userId: row.id, suspended: true }],
    ] as const) {
      assert.equal((await call(name, headers, input)).status, 403, `${name}: ${row.login}`);
    }
  }
  assert.deepEqual(writes, []);
});

test("deleting a user needs the exact login and is audited", async () => {
  const headers = await adminHeaders();
  selected = { ...ADMIN_ROW, id: 9, login: "student", email: "student@example.test", role: "user" };
  const wrong = await call("users.delete", headers, { userId: 9, confirmLogin: "Student" });
  assert.equal(wrong.status, 400);
  assert.deepEqual(writes, []);
  assert.equal((await call("users.delete", headers, { userId: 9, confirmLogin: "student" })).status, 200);
  assert.equal(audits()[0]?.action, "user.delete");
});

test("exports are audited and neutralize spreadsheet formulas", async () => {
  selected = { id: "1", title: '=HYPERLINK("http://x")' };
  const res = await call("operations.export", await adminHeaders(), { dataset: "forum-posts", format: "csv" });
  assert.equal(res.status, 200);
  const { result } = (await res.json()) as { result: { data: { json: { body: string } } } };
  assert.ok(result.data.json.body.includes(`"'=HYPERLINK(""http://x"")"`));
  assert.equal(audits()[0]?.action, "data.export");
});

test("missing admin tables report the pending migration", async () => {
  failure = Object.assign(new Error("relation does not exist"), { code: "42P01" });
  const res = await call("system.errors", await adminHeaders());
  assert.equal(res.status, 412);
  assert.match(await res.text(), /db:migrate:admin/);
});

test("announcements.setHidden accepts valid stored message IDs and rejects invalid ones", async () => {
  const headers = await adminHeaders();
  for (const [discordMessageId, expected] of [
    ["1324567890123456789", "1324567890123456789"],
    ["3001", "3001"],
    ["legacy_msg-01", "legacy_msg-01"],
    ["  3002  ", "3002"],
    ["1".repeat(64), "1".repeat(64)],
  ] as const) {
    inserted = [];
    const hide = await call("announcements.setHidden", headers, { discordMessageId, hidden: true });
    assert.equal(hide.status, 200, discordMessageId);
    assert.equal(audits()[0]?.action, "announcement.hide");
    assert.equal(audits()[0]?.targetId, expected);
    assert.equal(inserted[0]?.discordMessageId, expected);

    const show = await call("announcements.setHidden", headers, { discordMessageId, hidden: false });
    assert.equal(show.status, 200, discordMessageId);
    assert.equal(audits()[1]?.action, "announcement.show");
    assert.equal(audits()[1]?.targetId, expected);
  }

  writes = [];
  for (const discordMessageId of ["", "   ", "1".repeat(65), "bad id", "<script>"]) {
    const res = await call("announcements.setHidden", headers, { discordMessageId, hidden: true });
    assert.equal(res.status, 400, discordMessageId);
  }
  assert.deepEqual(writes, []);
});

