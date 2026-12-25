import test from "node:test";
import assert from "node:assert/strict";
import {
  UNKNOWN_COHORT,
  buildGoCohortEditionMap,
  compareCohortNames,
  computeCohortSummaries,
  extractBannedTalentLogins,
  getSortedCohortNames,
  normalizeAndClassifyTalents,
  normalizeCohortLabel,
  resolveGoCohortByLogin,
} from "./cohorts";

test("normalizeCohortLabel parses GraphQL cohort strings consistently", () => {
  assert.equal(normalizeCohortLabel("cohort-7"), "Cohort 7");
  assert.equal(normalizeCohortLabel("Oujda Cohort 8"), "Cohort 8");
  assert.equal(normalizeCohortLabel("promo_6"), "Cohort 6");
  assert.equal(normalizeCohortLabel("7"), "Cohort 7");
  assert.equal(normalizeCohortLabel("   "), null);
});

test("normalizeAndClassifyTalents separates Cohort 6, Cohort 7, and Cohort 8+ without Cohort 6 fallback", () => {
  const talents = normalizeAndClassifyTalents([
    { userLogin: "c6_a", level: 10, userAuditRatio: 1.2, createdAt: "2025-11-05T10:00:00Z" },
    { userLogin: "c7_a", level: 5, userAuditRatio: 1.0, createdAt: "2026-04-02T10:00:00Z" },
    { userLogin: "c8_a", level: 2, userAuditRatio: 0.9, createdAt: "2026-10-01T10:00:00Z" },
    { userLogin: "no_date", level: 1, userAuditRatio: 0.5, createdAt: "" },
  ]);

  const byLogin = new Map(talents.map((t) => [t.login, t]));
  assert.equal(byLogin.get("c6_a")?.cohort, "Cohort 6");
  assert.equal(byLogin.get("c7_a")?.cohort, "Cohort 7");
  assert.equal(byLogin.get("c8_a")?.cohort, "Cohort 8");
  assert.equal(byLogin.get("no_date")?.cohort, UNKNOWN_COHORT);

  const cohort6 = talents.filter((t) => t.cohort === "Cohort 6");
  assert.deepEqual(
    cohort6.map((t) => t.login),
    ["c6_a"]
  );
  assert.deepEqual(getSortedCohortNames(talents), [
    "Cohort 6",
    "Cohort 7",
    "Cohort 8",
    UNKNOWN_COHORT,
  ]);
});

test("authoritative GraphQL cohort labels override createdAt month fallback", () => {
  const externalLabels = new Map<string, string>([["late_joiner", "Cohort 7"]]);

  const talents = normalizeAndClassifyTalents(
    [
      {
        userLogin: "Late_Joiner",
        level: 4,
        userAuditRatio: 1.1,
        createdAt: "2025-11-20T00:00:00Z",
      },
      {
        userLogin: "inline_c7",
        level: 3,
        userAuditRatio: 1.0,
        createdAt: "2025-11-21T00:00:00Z",
        event: { cohorts: [{ labelName: "Oujda Cohort 7" }] },
      },
      {
        userLogin: "real_c6",
        level: 9,
        userAuditRatio: 1.5,
        createdAt: "2025-11-01T00:00:00Z",
      },
    ],
    externalLabels
  );

  const byLogin = new Map(talents.map((t) => [t.login, t]));
  assert.equal(byLogin.get("Late_Joiner")?.cohort, "Cohort 7");
  assert.equal(byLogin.get("Late_Joiner")?.cohortSource, "graphql");
  assert.equal(byLogin.get("inline_c7")?.cohort, "Cohort 7");
  assert.equal(byLogin.get("real_c6")?.cohort, "Cohort 6");
});

test("small stray post-C6 month stays isolated and does not steal Cohort 7 label", () => {
  const records = [
    { userLogin: "c6_1", level: 10, userAuditRatio: 1.0, createdAt: "2025-11-01T00:00:00Z" },
    { userLogin: "stray", level: 8, userAuditRatio: 1.0, createdAt: "2025-12-15T00:00:00Z" },
    ...Array.from({ length: 6 }, (_, i) => ({
      userLogin: `c7_${i}`,
      level: 3,
      userAuditRatio: 1.1,
      createdAt: "2026-04-01T00:00:00Z",
    })),
  ];

  const talents = normalizeAndClassifyTalents(records);
  const byLogin = new Map(talents.map((t) => [t.login, t]));

  assert.equal(byLogin.get("c6_1")?.cohort, "Cohort 6");
  assert.equal(byLogin.get("stray")?.cohort, "Intake 2025-12");
  assert.equal(byLogin.get("c7_0")?.cohort, "Cohort 7");
  assert.equal(talents.filter((t) => t.cohort === "Cohort 6").length, 1);
  assert.equal(talents.filter((t) => t.cohort === "Cohort 7").length, 6);
});

test("deduplicates members case-insensitively and computes accurate cohort summaries", () => {
  const talents = normalizeAndClassifyTalents([
    { userLogin: "Alice", level: 5, userAuditRatio: 1.0, createdAt: "2025-11-01T00:00:00Z" },
    { userLogin: "alice", level: 11, userAuditRatio: 1.4, createdAt: "2025-11-01T00:00:00Z" },
    { userLogin: "bob", level: 7, userAuditRatio: 1.2, createdAt: "2026-04-01T00:00:00Z" },
    { userLogin: "carol", level: 3, userAuditRatio: 0.8, createdAt: "2026-04-01T00:00:00Z" },
  ]);

  assert.equal(talents.length, 3);
  const summaries = computeCohortSummaries(talents);
  assert.deepEqual(summaries, [
    { name: "Cohort 6", memberCount: 1, avgLevel: 11, avgAuditRatio: 1.4 },
    { name: "Cohort 7", memberCount: 2, avgLevel: 5, avgAuditRatio: 1 },
  ]);
  assert.ok(compareCohortNames("Cohort 6", "Cohort 7") < 0);
  assert.ok(compareCohortNames("Cohort 7", "Cohort 10") < 0);
  assert.ok(compareCohortNames("Cohort 10", UNKNOWN_COHORT) < 0);
});

test("buildGoCohortEditionMap & resolveGoCohortByLogin merge the first two Go waves into Cohort 1 and shift later cohorts cleanly", () => {
  const goEvents = [
    { id: 11, path: "/oujda/piscine-go", startAt: "2023-07-01T00:00:00Z", endAt: "2023-07-28T00:00:00Z" },
    { id: 29, path: "/oujda/piscine-go", startAt: "2023-09-01T00:00:00Z", endAt: "2023-09-28T00:00:00Z" },
    { id: 50, path: "/oujda/piscine-go", startAt: "2024-02-01T00:00:00Z", endAt: "2024-02-28T00:00:00Z" },
    { id: 75, path: "/oujda/piscine-go", startAt: "2024-06-01T00:00:00Z", endAt: "2024-06-28T00:00:00Z" },
    { id: 160, path: "/oujda/piscine-go-oujda", startAt: "2024-10-01T00:00:00Z", endAt: "2024-10-28T00:00:00Z" },
    { id: 261, path: "/oujda/piscine-go-oujda", startAt: "2025-09-01T00:00:00Z", endAt: "2025-09-28T00:00:00Z" },
    { id: 355, path: "/oujda/piscine-go-oujda", startAt: "2026-02-01T00:00:00Z", endAt: "2026-02-28T00:00:00Z" },
    { id: 570, path: "/oujda/piscine-go-oujda", startAt: "2026-08-01T00:00:00Z", endAt: "2026-08-28T00:00:00Z" },
    // Short test event (< 24h) must be ignored
    { id: 999, path: "/oujda/piscine-go-oujda", startAt: "2026-08-15T10:00:00Z", endAt: "2026-08-15T10:05:00Z" },
    // Future edition must not be used for assignment yet
    { id: 700, path: "/oujda/piscine-go-oujda", startAt: "2028-01-01T00:00:00Z", endAt: "2028-01-28T00:00:00Z" },
  ];

  const editionMap = buildGoCohortEditionMap(goEvents);
  assert.equal(editionMap.get(11)?.cohort, "Cohort 1");
  assert.equal(editionMap.get(29)?.cohort, "Cohort 1");
  assert.equal(editionMap.get(50)?.cohort, "Cohort 2");
  assert.equal(editionMap.get(75)?.cohort, "Cohort 3");
  assert.equal(editionMap.get(160)?.cohort, "Cohort 4");
  assert.equal(editionMap.get(261)?.cohort, "Cohort 5");
  assert.equal(editionMap.get(355)?.cohort, "Cohort 6");
  assert.equal(editionMap.get(570)?.cohort, "Cohort 7");
  assert.equal(editionMap.get(700)?.cohort, "Cohort 8");
  assert.equal(editionMap.has(999), false);

  const nowMs = Date.parse("2026-12-24T00:00:00Z");
  const goCohortMap = resolveGoCohortByLogin(
    goEvents,
    [
      { eventId: 11, userLogin: "wave1_student" },
      { eventId: 29, userLogin: "wave2_student" },
      { eventId: 11, userLogin: "both_waves" },
      { eventId: 29, userLogin: "both_waves" },
      { eventId: 261, userLogin: "student_c5" },
      { eventId: 355, userLogin: "student_c6" },
      // Retaker attended C5 and C6 -> assigned to latest started (C6)
      { eventId: 261, userLogin: "Retaker" },
      { eventId: 355, userLogin: "retaker" },
      // Registered for future edition -> stays in C6
      { eventId: 700, userLogin: "student_c6" },
    ],
    nowMs
  );

  assert.equal(goCohortMap.get("wave1_student"), "Cohort 1");
  assert.equal(goCohortMap.get("wave2_student"), "Cohort 1");
  assert.equal(goCohortMap.get("both_waves"), "Cohort 1");
  assert.equal(goCohortMap.get("student_c5"), "Cohort 5");
  assert.equal(goCohortMap.get("student_c6"), "Cohort 6");
  assert.equal(goCohortMap.get("retaker"), "Cohort 6");

  const classified = normalizeAndClassifyTalents(
    [
      { userLogin: "wave1_student", level: 15, createdAt: "2024-04-01T00:00:00Z" },
      { userLogin: "wave2_student", level: 14, createdAt: "2024-04-01T00:00:00Z" },
      { userLogin: "both_waves", level: 13, createdAt: "2024-04-01T00:00:00Z" },
      { userLogin: "student_c5", level: 12, createdAt: "2025-11-01T00:00:00Z" },
      { userLogin: "student_c6", level: 6, createdAt: "2025-11-01T00:00:00Z" },
      { userLogin: "retaker", level: 8, createdAt: "2025-11-01T00:00:00Z" },
    ],
    undefined,
    goCohortMap
  );
  const byLogin = new Map(classified.map((t) => [t.login, t]));
  assert.equal(byLogin.get("wave1_student")?.cohort, "Cohort 1");
  assert.equal(byLogin.get("wave2_student")?.cohort, "Cohort 1");
  assert.equal(byLogin.get("both_waves")?.cohort, "Cohort 1");
  assert.equal(byLogin.get("student_c5")?.cohort, "Cohort 5");
  assert.equal(byLogin.get("student_c6")?.cohort, "Cohort 6");
  assert.equal(byLogin.get("retaker")?.cohort, "Cohort 6");
  assert.equal(classified.filter((t) => t.cohort === "Cohort 1").length, 3);
});

test("excludes banned talents from normalized list and cohort summaries case-insensitively", () => {
  const bannedLogins = extractBannedTalentLogins([
    { login: "Banned_One", canAccessPlatform: false },
    { login: "active_user", canAccessPlatform: true },
    { login: "Flagged_Two", isBanned: true },
    { login: "Flagged_Three", banned: true },
  ]);

  assert.equal(bannedLogins.has("banned_one"), true);
  assert.equal(bannedLogins.has("flagged_two"), true);
  assert.equal(bannedLogins.has("flagged_three"), true);
  assert.equal(bannedLogins.has("active_user"), false);

  const talents = normalizeAndClassifyTalents(
    [
      { userLogin: "active_user", level: 10, userAuditRatio: 1.2, createdAt: "2024-04-01T00:00:00Z" },
      { userLogin: "banned_one", level: 15, userAuditRatio: 1.5, createdAt: "2024-04-01T00:00:00Z" },
      {
        userLogin: "inline_banned",
        level: 20,
        userAuditRatio: 2.0,
        createdAt: "2024-04-01T00:00:00Z",
        publicUser: { canAccessPlatform: false },
      },
      { userLogin: "flagged_two", level: 12, userAuditRatio: 1.0, createdAt: "2024-07-01T00:00:00Z" },
    ],
    undefined,
    undefined,
    bannedLogins
  );

  assert.deepEqual(
    talents.map((t) => t.login),
    ["active_user"]
  );
  assert.deepEqual(computeCohortSummaries(talents), [
    { name: "Cohort 1", memberCount: 1, avgLevel: 10, avgAuditRatio: 1.2 },
  ]);
});

test("normalizeCohortFilter and buildTalentsByCohortMap handle rapid cohort switches consistently", async () => {
  const { normalizeCohortFilter, buildTalentsByCohortMap } = await import("./cohorts");

  assert.equal(normalizeCohortFilter(null), "All");
  assert.equal(normalizeCohortFilter("  all cohorts  "), "All");
  assert.equal(normalizeCohortFilter("cohort-7"), "Cohort 7");
  assert.equal(normalizeCohortFilter("6"), "Cohort 6");
  assert.equal(normalizeCohortFilter("Cohort 1"), "Cohort 1");

  const talents = normalizeAndClassifyTalents([
    { userLogin: "c1_top", level: 20, createdAt: "2024-04-01T00:00:00Z" },
    { userLogin: "c6_top", level: 12, createdAt: "2025-11-01T00:00:00Z" },
    { userLogin: "c6_second", level: 9, createdAt: "2025-11-02T00:00:00Z" },
    { userLogin: "c7_only", level: 5, createdAt: "2026-04-01T00:00:00Z" },
  ]);

  const byCohort = buildTalentsByCohortMap(talents);
  assert.deepEqual(
    byCohort.get("All")?.map((t) => [t.login, t.displayRank]),
    [
      ["c1_top", 1],
      ["c6_top", 2],
      ["c6_second", 3],
      ["c7_only", 4],
    ]
  );
  assert.deepEqual(
    byCohort.get(normalizeCohortFilter("cohort-6"))?.map((t) => [t.login, t.displayRank]),
    [
      ["c6_top", 1],
      ["c6_second", 2],
    ]
  );
  assert.deepEqual(
    byCohort.get(normalizeCohortFilter("7"))?.map((t) => [t.login, t.displayRank]),
    [["c7_only", 1]]
  );
  assert.deepEqual(
    byCohort.get(normalizeCohortFilter("Cohort 1"))?.map((t) => [t.login, t.displayRank]),
    [["c1_top", 1]]
  );
  // Switching back to Cohort 6 returns the exact same pre-ranked bucket.
  assert.equal(byCohort.get("Cohort 6")?.length, 2);
});

test("createTalentsLoader never caches failed or degraded responses and caches valid responses per token", async () => {
  const { createTalentsLoader } = await import("./cohorts");
  const loader = createTalentsLoader(60_000);
  const sampleTalents = normalizeAndClassifyTalents([
    { userLogin: "alice", level: 10, createdAt: "2025-11-01T00:00:00Z" },
  ]);

  // 1. Rejected fetch must propagate error and leave cache empty
  let callCount = 0;
  await assert.rejects(
    () =>
      loader.load("tok-1", async () => {
        callCount++;
        throw new Error("Hasura timeout");
      }),
    /Hasura timeout/
  );
  assert.equal(loader.getCached("tok-1"), null);

  // 2. Degraded partial response must return data but NEVER be cached
  const degradedRes = await loader.load("tok-1", async () => {
    callCount++;
    return { data: sampleTalents, degraded: true };
  });
  assert.equal(degradedRes.degraded, true);
  assert.equal(degradedRes.data.length, 1);
  assert.equal(loader.getCached("tok-1"), null);

  // 3. Complete response IS cached and reused within TTL without refetching
  const freshRes = await loader.load(
    "tok-1",
    async () => {
      callCount++;
      return { data: sampleTalents, degraded: false };
    },
    { nowMs: 1_000 }
  );
  assert.equal(freshRes.degraded, false);
  assert.equal(loader.getCached("tok-1", 2_000)?.length, 1);

  const cachedRes = await loader.load(
    "tok-1",
    async () => {
      callCount++;
      return { data: [], degraded: false };
    },
    { nowMs: 30_000 }
  );
  assert.equal(cachedRes.data.length, 1);
  assert.equal(callCount, 3);

  // 4. Different token does not reuse tok-1 cache
  assert.equal(loader.getCached("tok-2", 2_000), null);

  // 5. After TTL expires, loader refetches fresh data
  const expiredRes = await loader.load(
    "tok-1",
    async () => {
      callCount++;
      return { data: sampleTalents, degraded: false };
    },
    { nowMs: 62_000 }
  );
  assert.equal(expiredRes.data.length, 1);
  assert.equal(callCount, 4);
});


