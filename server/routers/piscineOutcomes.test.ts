import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { registerPiscineOutcomesHttpRoutes } from "./piscineOutcomes.js";
import type { CachedPiscineOutcome } from "../../src/lib/piscine-status.js";

test("GET /api/piscine/outcomes requires auth and validates query parameters", async () => {
  const app = new Hono<{ Bindings: HttpBindings }>();
  registerPiscineOutcomesHttpRoutes(app, {
    verifyAuth: async (hdr) => (hdr === "Bearer good" ? { login: "ayman" } : null),
    listOutcomes: async () => [
      {
        userLogin: "salma",
        piscineKey: "piscine-rust",
        eventId: 42,
        level: 39,
        status: "passed",
        source: "level",
        updatedAt: "2026-12-23T00:00:00.000Z",
      },
    ],
  });

  const unauth = await app.request("/api/piscine/outcomes?piscineKey=piscine-rust");
  assert.equal(unauth.status, 401);

  const badKey = await app.request("/api/piscine/outcomes?piscineKey=bad/key!", {
    headers: { Authorization: "Bearer good" },
  });
  assert.equal(badKey.status, 400);

  const badEvent = await app.request("/api/piscine/outcomes?piscineKey=piscine-rust&eventId=abc", {
    headers: { Authorization: "Bearer good" },
  });
  assert.equal(badEvent.status, 400);

  const ok = await app.request("/api/piscine/outcomes?piscineKey=piscine-rust&eventId=42", {
    headers: { Authorization: "Bearer good" },
  });
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { ok: boolean; outcomes: CachedPiscineOutcome[] };
  assert.equal(body.ok, true);
  assert.equal(body.outcomes.length, 1);
  assert.equal(body.outcomes[0].userLogin, "salma");
});

test("POST /api/piscine/outcomes/sync verifies caller JWT, ignores spoofed body fields, and saves verified outcome", async () => {
  const savedRows: CachedPiscineOutcome[] = [];
  const app = new Hono<{ Bindings: HttpBindings }>();
  registerPiscineOutcomesHttpRoutes(app, {
    verifyIntraJwt: async (hdr) => (hdr === "Bearer intra-ok" ? { login: "ayman" } : null),
    fetchOwnSnapshot: async ({ userLogin, eventId }) => ({
      eventId,
      level: userLogin === "ayman" ? 25 : null,
      moduleLevel: userLogin === "ayman" ? 38 : null,
      graphqlVerdict: null,
      path: "/oujda/module/piscine-rust",
      objectId: 900,
      endDate: "2026-12-12T00:00:00.000Z",
    }),
    saveOutcome: async (input) => {
      const row: CachedPiscineOutcome = {
        ...input,
        updatedAt: "2026-12-23T00:00:00.000Z",
      };
      savedRows.push(row);
      return row;
    },
  });

  const unauth = await app.request("/api/piscine/outcomes/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ piscineKey: "piscine-rust", eventId: 667 }),
  });
  assert.equal(unauth.status, 401);

  const ok = await app.request("/api/piscine/outcomes/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer intra-ok",
    },
    body: JSON.stringify({
      piscineKey: "piscine-rust",
      eventId: 667,
      userLogin: "other-student",
      level: 99,
      status: "failed",
    }),
  });
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { ok: boolean; synced: boolean; outcome: CachedPiscineOutcome };
  assert.equal(body.ok, true);
  assert.equal(body.synced, true);
  assert.equal(body.outcome.userLogin, "ayman");
  assert.equal(body.outcome.level, 38);
  assert.equal(body.outcome.status, "passed");
  assert.equal(savedRows.length, 1);
  assert.equal("jwt" in body.outcome, false);
});
