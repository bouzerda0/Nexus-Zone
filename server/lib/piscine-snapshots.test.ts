import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  createMemorySnapshotStore,
  runOpportunisticSnapshot,
  SNAPSHOT_FINAL_REFRESH_MS,
  type IntraEventSnapshotData,
} from "./piscine-snapshots.js";
import { registerPiscineOutcomesHttpRoutes } from "../routers/piscineOutcomes.js";

function makeEventData(overrides?: Partial<IntraEventSnapshotData>): IntraEventSnapshotData {
  return {
    eventId: 777,
    path: "/oujda/module/piscine-rust",
    objectType: "piscine",
    startAt: "2026-11-01T00:00:00.000Z",
    endAt: "2026-11-28T00:00:00.000Z",
    moduleEventId: 41,
    rows: [
      { userLogin: "alice", moduleLevel: 35, piscineLevel: 0 },
      { userLogin: "bob", moduleLevel: 35, piscineLevel: 0 },
    ],
    ...overrides,
  };
}

test("snapshot lifecycle captures start once, refreshes final after 6h, and locks after 7 days", async () => {
  const store = createMemorySnapshotStore();
  let fetchCount = 0;
  let currentData = makeEventData();

  const fetchEventData = async () => {
    fetchCount += 1;
    return currentData;
  };

  // 1. Upcoming edition skipped
  const upcomingRes = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: Date.parse("2026-10-20T00:00:00.000Z"),
    store,
    fetchEventData,
  });
  assert.equal(upcomingRes.action, "upcoming_skip");

  // 2. Active edition captures start snapshot once
  const startRes = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: Date.parse("2026-11-02T00:00:00.000Z"),
    store,
    fetchEventData,
  });
  assert.equal(startRes.action, "start_captured");
  assert.equal(startRes.rowCount, 2);

  // Second hit while active does NOT overwrite start snapshot
  currentData = makeEventData({
    rows: [{ userLogin: "alice", moduleLevel: 99, piscineLevel: 99 }],
  });
  const startDup = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: Date.parse("2026-11-03T00:00:00.000Z"),
    store,
    fetchEventData,
  });
  assert.equal(startDup.action, "start_exists");
  const bundleAfterStart = await store.getBundle(777);
  assert.equal(bundleAfterStart.startByLogin.alice?.moduleLevel, 35);

  // 3. Completed edition captures final snapshot
  currentData = makeEventData({
    rows: [
      { userLogin: "alice", moduleLevel: 38, piscineLevel: 29 },
      { userLogin: "bob", moduleLevel: 35, piscineLevel: 12 },
    ],
  });
  const endPlus1h = Date.parse("2026-11-28T01:00:00.000Z");
  const final1 = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: endPlus1h,
    store,
    fetchEventData,
  });
  assert.equal(final1.action, "final_captured");
  assert.equal(final1.isLocked, false);

  // Within 6h, final snapshot is skipped (fresh)
  const finalFresh = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: endPlus1h + 60_000,
    store,
    fetchEventData,
  });
  assert.equal(finalFresh.action, "fresh_skip");

  // After 6h (still within 7 days), final refreshes
  currentData = makeEventData({
    rows: [
      { userLogin: "alice", moduleLevel: 39, piscineLevel: 29 },
      { userLogin: "bob", moduleLevel: 35, piscineLevel: 15 },
    ],
  });
  const finalRefresh = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: endPlus1h + SNAPSHOT_FINAL_REFRESH_MS + 1000,
    store,
    fetchEventData,
  });
  assert.equal(finalRefresh.action, "final_captured");
  assert.equal((await store.getBundle(777)).finalByLogin.alice?.moduleLevel, 39);

  // After endAt + 7 days, final locks permanently
  const finalLock = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: Date.parse("2026-12-06T00:00:00.000Z"),
    store,
    fetchEventData,
  });
  assert.equal(finalLock.action, "final_locked");
  assert.equal(finalLock.isLocked, true);

  // Subsequent calls skip immediately without touching Hasura
  const callsBeforeLocked = fetchCount;
  const lockedSkip = await runOpportunisticSnapshot({
    eventId: 777,
    intraJwt: "tok",
    nowMs: Date.parse("2027-01-01T00:00:00.000Z"),
    store,
    fetchEventData,
  });
  assert.equal(lockedSkip.action, "locked_skip");
  assert.equal(fetchCount, callsBeforeLocked);
});

test("past editions without a start snapshot still capture and lock final", async () => {
  const store = createMemorySnapshotStore();
  const res = await runOpportunisticSnapshot({
    eventId: 667,
    intraJwt: "tok",
    nowMs: Date.parse("2026-12-23T00:00:00.000Z"),
    store,
    fetchEventData: async () =>
      makeEventData({
        eventId: 667,
        startAt: "2026-11-16T00:00:00.000Z",
        endAt: "2026-12-12T00:00:00.000Z",
      }),
  });
  assert.equal(res.action, "final_locked");
  const bundle = await store.getBundle(667);
  assert.equal(bundle.state?.startCapturedAt, null);
  assert.equal(bundle.state?.isLocked, true);
  assert.equal(bundle.finalByLogin.alice?.moduleLevel, 35);
});

test("snapshot HTTP routes enforce auth, ignore spoofed levels, and never return JWTs", async () => {
  const store = createMemorySnapshotStore();
  const app = new Hono<{ Bindings: HttpBindings }>();
  registerPiscineOutcomesHttpRoutes(app, {
    verifyAuth: async (hdr) => (hdr === "Bearer good" ? { login: "ayman" } : null),
    verifyIntraJwt: async (hdr) => (hdr === "Bearer intra-secret-jwt" ? { login: "ayman" } : null),
    snapshotStore: store,
    awaitSnapshotTrigger: true,
    fetchSnapshotEventData: async () =>
      makeEventData({
        eventId: 888,
        startAt: "2026-11-01T00:00:00.000Z",
        endAt: "2026-11-28T00:00:00.000Z",
        rows: [{ userLogin: "alice", moduleLevel: 38, piscineLevel: 27 }],
      }),
  });

  // Unauthenticated GET & POST blocked
  assert.equal((await app.request("/api/piscine/snapshots?eventId=888")).status, 401);
  assert.equal(
    (
      await app.request("/api/piscine/snapshots/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: 888 }),
      })
    ).status,
    401
  );

  // Trigger with spoofed levels in body — server ignores spoofed body and fetches from Hasura
  const triggerRes = await app.request("/api/piscine/snapshots/trigger", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer intra-secret-jwt",
    },
    body: JSON.stringify({
      eventId: 888,
      rows: [{ userLogin: "alice", moduleLevel: 999 }],
    }),
  });
  assert.equal(triggerRes.status, 200);
  const triggerText = await triggerRes.text();
  assert.equal(triggerText.includes("intra-secret-jwt"), false);

  const getRes = await app.request("/api/piscine/snapshots?eventId=888", {
    headers: { Authorization: "Bearer good" },
  });
  assert.equal(getRes.status, 200);
  const getText = await getRes.text();
  assert.equal(getText.includes("intra-secret-jwt"), false);
  const getBody = JSON.parse(getText) as {
    finalByLogin: Record<string, { moduleLevel: number | null }>;
  };
  assert.equal(getBody.finalByLogin.alice?.moduleLevel, 38);
});
