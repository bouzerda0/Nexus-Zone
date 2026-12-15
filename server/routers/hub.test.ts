import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { handleGetHub } from "./hub.js";
import { fetchSquadAuditHubFromIntra } from "../lib/squad-audit-hub.js";

test("GET /api/hub returns 401 when auth token is absent", async () => {
  const app = new Hono<{ Bindings: HttpBindings }>();
  app.get("/api/hub", (c) => handleGetHub(c));

  const res = await app.request("/api/hub");
  assert.equal(res.status, 401);
  const body = (await res.json()) as { ok: boolean; error: string };
  assert.equal(body.ok, false);
});

test("GET /api/hub normalizes Zone01 open squads, live audits, and XP aggregates", async () => {
  const nowMs = Date.parse("2026-12-15T12:00:00.000Z");
  const app = new Hono<{ Bindings: HttpBindings }>();

  const mockFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
    assert.ok(body.query?.includes("status: { _eq: setup }"));
    return new Response(
      JSON.stringify({
        data: {
          openSquads: [
            {
              id: 55,
              captainLogin: "ayman",
              createdAt: "2026-12-15T11:00:00.000Z",
              object: { name: "make-your-game", type: "project" },
              members: [{ userLogin: "ayman" }, { userLogin: "sara" }],
            },
          ],
          liveAudits: [
            {
              id: 901,
              auditorLogin: "yassine",
              endAt: "2026-12-15T14:30:00.000Z",
              group: { captainLogin: "omar", object: { name: "forum" } },
            },
          ],
          upAgg: { aggregate: { sum: { amount: 80_000 } } },
          downAgg: { aggregate: { sum: { amount: 100_000 } } },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  app.get("/api/hub", (c) =>
    handleGetHub(c, { fetchImpl: mockFetch, nowMs })
  );

  const res = await app.request("/api/hub", {
    headers: { authorization: "Bearer test.jwt.token" },
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as {
    ok: boolean;
    squads: Array<{ id: string; projectName: string; captainLogin: string; members: string[] }>;
    liveAudits: Array<{ id: string; auditorLogin: string; projectName: string; captainLogin: string }>;
    ratioSummary: { upXp: number; downXp: number; ratio: number };
  };
  assert.equal(json.ok, true);
  assert.equal(json.squads.length, 1);
  assert.equal(json.squads[0].projectName, "make-your-game");
  assert.equal(json.liveAudits.length, 1);
  assert.equal(json.liveAudits[0].auditorLogin, "yassine");
  assert.equal(json.ratioSummary.upXp, 80_000);
  assert.equal(json.ratioSummary.downXp, 100_000);
  assert.equal(json.ratioSummary.ratio, 0.8);
});

test("fetchSquadAuditHubFromIntra falls back to quoted setup status and returns 401 on expired JWT", async () => {
  let calls = 0;
  const fallbackFetch: typeof fetch = async (_input, init) => {
    calls += 1;
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
    if (calls === 1) {
      assert.ok(body.query?.includes("status: { _eq: setup }"));
      return new Response(
        JSON.stringify({ errors: [{ message: "cannot compare enum with String for setup" }] }),
        { status: 200 }
      );
    }
    assert.ok(body.query?.includes('status: { _eq: "setup" }'));
    return new Response(
      JSON.stringify({
        data: {
          openSquads: [],
          liveAudits: [],
          upAgg: { aggregate: { sum: { amount: 50_000 } } },
          downAgg: { aggregate: { sum: { amount: 25_000 } } },
        },
      }),
      { status: 200 }
    );
  };

  const okRes = await fetchSquadAuditHubFromIntra({
    intraJwt: "valid.token.here",
    fetchImpl: fallbackFetch,
  });
  assert.equal(okRes.ok, true);
  assert.equal(calls, 2);

  const expiredFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({ errors: [{ message: "Could not verify JWT: JWTExpired" }] }),
      { status: 200 }
    );
  const expiredRes = await fetchSquadAuditHubFromIntra({
    intraJwt: "expired.token.here",
    fetchImpl: expiredFetch,
  });
  assert.equal(expiredRes.ok, false);
  if (!expiredRes.ok) {
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.stale, true);
  }
});
