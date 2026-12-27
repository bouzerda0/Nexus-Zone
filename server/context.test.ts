import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { SignJWT } from "jose";
import { createContext } from "./context.js";
import { signNexusSessionCookie } from "./lib/auth-helpers.js";
import { env } from "./lib/env.js";
import { appRouter } from "./router.js";

env.databaseUrl = "";
process.env.DATABASE_URL = "";
net.Socket.prototype.connect = () => {
  throw new Error("Network access is disabled in context tests");
};

const SECRET = "context-test-secret";
let zone01: () => Response | Promise<Response>;
let calls = 0;
globalThis.fetch = async () => {
  calls++;
  return zone01();
};
const belongsTo = (id: number, login: string) => () => Response.json({ data: { user: [{ id, login }] } });

beforeEach(() => {
  calls = 0;
  process.env.JWT_SECRET = SECRET;
  zone01 = () => Response.json({ errors: [{ message: "invalid signature" }] });
});

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
let serial = 0;
const zone01Token = (claims: object) =>
  `${b64({ alg: "HS256" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 600, n: serial++, ...claims })}.anVuaw`;
const me = (headers: Record<string, string>) =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    router: appRouter,
    createContext,
    req: new Request("http://localhost/api/trpc/auth.me", { headers }),
  });
const both = (token: string): Record<string, string>[] => [{ authorization: `Bearer ${token}` }, { cookie: `nexus_session=${token}` }];

test("tokens Zone01 rejects are not authenticated, including opaque ones", async () => {
  for (const token of [zone01Token({ sub: "5615", login: "abouzerd" }), "opaque-token"]) {
    for (const headers of both(token)) assert.equal((await me(headers)).status, 401);
  }
});

test("identity comes from Zone01, not from claims inside the token", async () => {
  zone01 = belongsTo(77, "real-student");
  const res = await me({ authorization: `Bearer ${zone01Token({ sub: "5615", login: "abouzerd" })}` });
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /real-student/);
  assert.doesNotMatch(body, /abouzerd|5615/);
});

test("parallel requests with one token ask Zone01 once", async () => {
  zone01 = belongsTo(78, "student");
  const headers = { authorization: `Bearer ${zone01Token({ sub: "78" })}` };
  const results = await Promise.all([me(headers), me(headers), me(headers)]);
  assert.deepEqual(results.map((res) => res.status), [200, 200, 200]);
  assert.equal(calls, 1);
});

test("a Zone01 outage returns 503 instead of logging the student out", async () => {
  const headers = { authorization: `Bearer ${zone01Token({ sub: "79" })}` };
  zone01 = () => new Response("", { status: 502 });
  assert.equal((await me(headers)).status, 503);
  zone01 = () => {
    throw new Error("offline");
  };
  assert.equal((await me(headers)).status, 503);
});

test("signed sessions work offline; the old public default secret does not", async () => {
  const signed = await signNexusSessionCookie({ login: "student", intraId: 80 });
  assert.equal((await me({ cookie: `nexus_session=${signed}` })).status, 200);
  assert.equal(calls, 0);
  delete process.env.JWT_SECRET;
  const forged = await new SignJWT({ login: "abouzerd", scope: "nexus-session" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode("super-secret-default-key-for-dev"));
  assert.equal((await me({ cookie: `nexus_session=${forged}` })).status, 401);
});

test("the passwordless auth.login procedure is gone", () => {
  assert.ok(!("auth.login" in appRouter._def.procedures));
});
