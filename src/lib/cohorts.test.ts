import test from "node:test";
import assert from "node:assert/strict";
import {
  UNKNOWN_COHORT,
  compareCohortNames,
  computeCohortSummaries,
  getSortedCohortNames,
  normalizeAndClassifyTalents,
  normalizeCohortLabel,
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
