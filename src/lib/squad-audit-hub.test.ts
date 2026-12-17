import test from "node:test";
import assert from "node:assert/strict";
import {
  clampTargetRatio,
  computeAuditRatio,
  computeRatioSimulation,
  extractProjectOptions,
  filterOpenSquads,
  formatAuditTimeRemaining,
  formatExactXp,
  formatRatioValue,
  formatRelativeTime,
  formatXp,
  normalizeHubGraphqlData,
} from "./squad-audit-hub";

test("computeAuditRatio handles nominal, zero, and infinite edge cases", () => {
  assert.equal(computeAuditRatio(1200, 1000), 1.2);
  assert.equal(computeAuditRatio(0, 0), 0);
  assert.equal(computeAuditRatio(0, 5000), 0);
  assert.equal(computeAuditRatio(5000, 0), null);
  assert.equal(formatRatioValue(1.234), "1.23");
  assert.equal(formatRatioValue(null), "∞");
});

test("clampTargetRatio constrains target between 1.0 and 1.5", () => {
  assert.equal(clampTargetRatio(0.4), 1.0);
  assert.equal(clampTargetRatio(1.25), 1.25);
  assert.equal(clampTargetRatio(2.2), 1.5);
  assert.equal(clampTargetRatio(Number.NaN), 1.0);
});

test("computeRatioSimulation computes exact up XP needed to reach target", () => {
  const belowTarget = computeRatioSimulation(45_000, 50_000, 1.0);
  assert.equal(belowTarget.alreadyReached, false);
  assert.equal(belowTarget.neededUpXp, 5_000);
  assert.equal(belowTarget.projectedUpXp, 50_000);
  assert.equal(belowTarget.projectedRatio, 1.0);

  const pushHigher = computeRatioSimulation(50_000, 50_000, 1.35);
  assert.equal(pushHigher.alreadyReached, false);
  assert.equal(pushHigher.neededUpXp, 17_500);
  assert.equal(pushHigher.projectedUpXp, 67_500);
  assert.equal(pushHigher.projectedRatio, 1.35);

  const alreadyAbove = computeRatioSimulation(90_000, 50_000, 1.5);
  assert.equal(alreadyAbove.alreadyReached, true);
  assert.equal(alreadyAbove.neededUpXp, 0);
  assert.equal(alreadyAbove.progressPercent, 100);
});

test("normalizeHubGraphqlData parses squads, filters expired audits, and computes ratio", () => {
  const nowMs = Date.parse("2026-12-15T12:00:00.000Z");
  const normalized = normalizeHubGraphqlData(
    {
      openSquads: [
        {
          id: 101,
          captainLogin: "ayman",
          createdAt: "2026-12-15T10:00:00.000Z",
          object: { name: "make-your-game", type: "project" },
          members: [{ userLogin: "sara" }, { userLogin: "ayman" }],
        },
        {
          id: 102,
          captainLogin: "yassine",
          createdAt: "2026-12-15T11:30:00.000Z",
          object: { name: "net-cat", type: "project" },
          members: [{ userLogin: "yassine" }],
        },
      ],
      liveAudits: [
        {
          id: 1,
          auditorLogin: "bilal",
          endAt: "2026-12-15T13:15:00.000Z",
          group: { captainLogin: "omar", object: { name: "lem-in" } },
        },
        {
          id: 2,
          auditorLogin: "expired-auditor",
          endAt: "2026-12-15T11:59:00.000Z",
          group: { captainLogin: "khalid", object: { name: "forum" } },
        },
        {
          id: 3,
          auditorLogin: "graded-auditor",
          grade: 1,
          endAt: "2026-12-15T14:00:00.000Z",
          group: { captainLogin: "nora", object: { name: "forum" } },
        },
      ],
      upAgg: { aggregate: { sum: { amount: 120_000 } } },
      downAgg: { aggregate: { sum: { amount: 100_000 } } },
    },
    nowMs
  );

  assert.equal(normalized.squads.length, 2);
  assert.equal(normalized.squads[0].id, "102");
  assert.deepEqual(normalized.squads[1].members, ["ayman", "sara"]);
  assert.equal(normalized.liveAudits.length, 1);
  assert.equal(normalized.liveAudits[0].auditorLogin, "bilal");
  assert.equal(normalized.ratioSummary.upXp, 120_000);
  assert.equal(normalized.ratioSummary.downXp, 100_000);
  assert.equal(normalized.ratioSummary.ratio, 1.2);
});

test("filterOpenSquads and extractProjectOptions filter by search and project", () => {
  const squads = normalizeHubGraphqlData({
    openSquads: [
      {
        id: 1,
        captainLogin: "ayman",
        createdAt: "2026-12-15T10:00:00.000Z",
        object: { name: "forum", type: "project" },
        members: [{ userLogin: "ayman" }, { userLogin: "salma" }],
      },
      {
        id: 2,
        captainLogin: "yassine",
        createdAt: "2026-12-15T09:00:00.000Z",
        object: { name: "groupie-tracker", type: "project" },
        members: [{ userLogin: "yassine" }],
      },
    ],
  }).squads;

  assert.deepEqual(extractProjectOptions(squads), [
    { name: "forum", count: 1 },
    { name: "groupie-tracker", count: 1 },
  ]);
  assert.equal(filterOpenSquads(squads, "salma", "all").length, 1);
  assert.equal(filterOpenSquads(squads, "", "groupie-tracker").length, 1);
  assert.equal(filterOpenSquads(squads, "nonexistent", "all").length, 0);
});

test("XP and time formatters render readable units and countdowns", () => {
  assert.equal(formatXp(850), "850 B");
  assert.equal(formatXp(12_500), "12.5 kB");
  assert.equal(formatXp(1_500_000), "1.50 MB");
  assert.equal(formatExactXp(12_450), "12,450 XP");

  const nowMs = Date.parse("2026-12-15T12:00:00.000Z");
  assert.equal(formatRelativeTime("2026-12-15T10:00:00.000Z", nowMs), "2h ago");
  const countdown = formatAuditTimeRemaining("2026-12-15T13:20:05.000Z", nowMs);
  assert.equal(countdown.label, "1h 20m left");
  assert.equal(countdown.isUrgent, true);
  assert.equal(countdown.isExpired, false);
});
