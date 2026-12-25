import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  fetchOwnPiscineSnapshotFromIntra,
  registerPiscineOutcomesHttpRoutes,
} from "./piscineOutcomes.js";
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

test("POST /api/piscine/outcomes/sync applies event 598 gate exception only to eventId 402", async () => {
  const savedRows: CachedPiscineOutcome[] = [];
  const app = new Hono<{ Bindings: HttpBindings }>();
  registerPiscineOutcomesHttpRoutes(app, {
    verifyIntraJwt: async (hdr) =>
      hdr === "Bearer zbourazz-jwt"
        ? { login: "zbourazz" }
        : hdr === "Bearer faaaziz-jwt"
        ? { login: "faaaziz" }
        : null,
    fetchOwnSnapshot: async ({ userLogin, eventId }) => ({
      eventId,
      level: 18,
      moduleLevel: userLogin === "zbourazz" ? 44 : 40,
      hasGateEntry: true,
      gateLevel: userLogin === "zbourazz" ? 4 : 6,
      graphqlVerdict: null,
      path: "/oujda/module/piscine-java",
      objectId: 4020,
      endDate: "2026-09-18T00:00:00.000Z",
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

  const failedRes = await app.request("/api/piscine/outcomes/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer zbourazz-jwt",
    },
    body: JSON.stringify({ piscineKey: "piscine-java", eventId: 402 }),
  });
  assert.equal(failedRes.status, 200);
  const failedBody = (await failedRes.json()) as { ok: boolean; outcome: CachedPiscineOutcome };
  assert.equal(failedBody.outcome.status, "failed");
  assert.equal(failedBody.outcome.level, 44);

  const passedRes = await app.request("/api/piscine/outcomes/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer faaaziz-jwt",
    },
    body: JSON.stringify({ piscineKey: "piscine-java", eventId: 402 }),
  });
  assert.equal(passedRes.status, 200);
  const passedBody = (await passedRes.json()) as { ok: boolean; outcome: CachedPiscineOutcome };
  assert.equal(passedBody.outcome.status, "passed");
  assert.equal(passedBody.outcome.level, 40);
  assert.equal(savedRows.length, 2);
});

test("fetchOwnPiscineSnapshotFromIntra uses GraphQL variables for gateEventId 598 only on eventId 402", async () => {
  const calls: Array<{ query: string; variables: Record<string, unknown> }> = [];
  const makeFetch = (gateResponse: () => Response): typeof fetch =>
    (async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        query: string;
        variables: Record<string, unknown>;
      };
      calls.push(parsed);
      if (parsed.query.includes("OwnGateEventLevel")) {
        return gateResponse();
      }
      return new Response(
        JSON.stringify({
          data: {
            event: [
              {
                id: parsed.variables.eventId,
                path: "/oujda/module/piscine-java",
                endAt: "2026-09-18T00:00:00.000Z",
                object: { id: 100, type: "piscine" },
              },
            ],
            event_user: [{ userLogin: parsed.variables.login, level: 18 }],
            moduleUsers: [{ userLogin: parsed.variables.login, level: 43 }],
            progress: [],
            result: [],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

  // Present in gate event 598
  const snap402 = await fetchOwnPiscineSnapshotFromIntra({
    intraJwt: "fake-jwt",
    userLogin: "nchakrou",
    eventId: 402,
    fetchImpl: makeFetch(
      () =>
        new Response(
          JSON.stringify({
            data: { event_user: [{ userLogin: "nchakrou", level: 8 }] },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    ),
  });
  assert.equal(snap402?.hasGateEntry, true);
  assert.equal(snap402?.gateLevel, 8);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].variables, { gateEventId: 598, login: "nchakrou" });
  assert.equal(calls[1].query.includes("$gateEventId"), true);
  assert.equal(calls[1].query.includes("598"), false);

  // Absent from gate event 598 (e.g. fhosaily)
  calls.length = 0;
  const snapMissing = await fetchOwnPiscineSnapshotFromIntra({
    intraJwt: "fake-jwt",
    userLogin: "fhosaily",
    eventId: 402,
    fetchImpl: makeFetch(
      () =>
        new Response(JSON.stringify({ data: { event_user: [] } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
    ),
  });
  assert.equal(snapMissing?.hasGateEntry, false);
  assert.equal(snapMissing?.gateLevel, null);

  // Gate query failure leaves hasGateEntry undefined (keeps base status)
  calls.length = 0;
  const snapError = await fetchOwnPiscineSnapshotFromIntra({
    intraJwt: "fake-jwt",
    userLogin: "fhosaily",
    eventId: 402,
    fetchImpl: makeFetch(() => new Response("server error", { status: 500 })),
  });
  assert.equal(snapError?.hasGateEntry, undefined);

  // Other editions (e.g. 518) must NOT trigger gate query
  calls.length = 0;
  const snap518 = await fetchOwnPiscineSnapshotFromIntra({
    intraJwt: "fake-jwt",
    userLogin: "morida",
    eventId: 518,
    fetchImpl: makeFetch(() => new Response("should not be called", { status: 500 })),
  });
  assert.equal(snap518?.hasGateEntry, undefined);
  assert.equal(calls.length, 1);
});
