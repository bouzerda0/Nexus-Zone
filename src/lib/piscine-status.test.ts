import test from "node:test";
import assert from "node:assert/strict";
import {
  buildModuleLevelMap,
  buildModuleMembershipSet,
  computeModuleDelta,
  countPiscineStatuses,
  detectWidestGap,
  findLaterAttemptEventId,
  findPiscinePassRule,
  findPostCheckpointGateException,
  getPiscineFamilyKey,
  getPiscineStatusBadgeStyle,
  hasSignificantModuleOverlap,
  isBaselineShifted,
  isExcludedPiscineEvent,
  isRootPiscineVerdictRecord,
  normalizePiscineLogin,
  normalizePiscinePath,
  OUJDA_MODULE_EVENT_ID,
  parseVerifiedLevel,
  PISCINE_POST_CHECKPOINT_GATE_EXCEPTIONS,
  PISCINE_RULES,
  resolveModuleEventId,
  resolvePiscineStatus,
} from "./piscine-status";

const NOW_MS = Date.parse("2026-12-23T00:00:00.000Z");
const RUST_PATH = "/oujda/module/piscine-rust";
const JS_PATH = "/oujda/module/piscine-js";
const JAVA_PATH = "/oujda/module/piscine-java";
const AI_PATH = "/oujda/module/ai-piscine";
const FLUTTER_PATH = "/oujda/module/piscine-flutter";
const BLOCKCHAIN_PATH = "/oujda/module/piscine-blockchain";
const UX_PATH = "/oujda/module/piscine-ux";
const SCRIPTING_PATH = "/oujda/module/piscine-scripting";
const GO_PATH = "/oujda/piscine-go";
const GO_OUJDA_PATH = "/oujda/piscine-go-oujda";
const PAST_START = "2026-11-16T00:00:00.000Z";
const PAST_END = "2026-12-12T00:00:00.000Z";

test("isExcludedPiscineEvent uses dynamic rules with zero hardcoded ID lists", () => {
  // /discovery-track/* excluded
  assert.equal(isExcludedPiscineEvent({ id: 901, path: "/discovery-track/ai" }), true);
  assert.equal(isExcludedPiscineEvent({ id: 681, path: "/oujda/discovery-track/ai" }), true);

  // Non-module paths outside Go selection excluded (e.g., 598 /oujda/java or future duplicates)
  assert.equal(isExcludedPiscineEvent({ id: 598, path: "/oujda/java" }), true);
  assert.equal(isExcludedPiscineEvent({ id: 999, path: "/oujda/rust-copy" }), true);

  // < 24h test/broken events excluded (e.g., 619 1-min duration or future test events)
  assert.equal(
    isExcludedPiscineEvent({
      id: 619,
      path: JAVA_PATH,
      startDate: "2026-11-01T10:00:00.000Z",
      endDate: "2026-11-01T10:01:00.000Z",
    }),
    true
  );
  assert.equal(
    isExcludedPiscineEvent({
      id: 1200,
      path: RUST_PATH,
      startDate: "2026-11-01T00:00:00.000Z",
      endDate: "2026-11-01T23:59:59.000Z",
    }),
    true
  );

  // Valid module and Go selection events allowed
  assert.equal(
    isExcludedPiscineEvent({ id: 667, path: RUST_PATH, startDate: PAST_START, endDate: PAST_END }),
    false
  );
  assert.equal(
    isExcludedPiscineEvent({ id: 570, path: GO_OUJDA_PATH, startDate: PAST_START, endDate: PAST_END }),
    false
  );
  assert.equal(
    isExcludedPiscineEvent({ id: 75, path: GO_PATH, startDate: PAST_START, endDate: PAST_END }),
    false
  );
});

test("resolveModuleEventId finds /oujda/module dynamically and falls back to 41", () => {
  assert.equal(OUJDA_MODULE_EVENT_ID, 41);
  assert.equal(
    resolveModuleEventId([
      { id: 99, path: "/oujda/module/" },
      { id: 667, path: RUST_PATH },
    ]),
    99
  );
  assert.equal(resolveModuleEventId([{ id: 667, path: RUST_PATH }]), 41);
  assert.equal(normalizePiscinePath("  /Oujda/Module/Piscine-Rust/ "), RUST_PATH);
});

test("time guards prevent premature evaluation and ignore upcoming editions for retakes", () => {
  const upcoming = resolvePiscineStatus({
    eventId: 700,
    path: RUST_PATH,
    startDate: "2027-09-26T00:00:00.000Z",
    endDate: "2027-10-20T00:00:00.000Z",
    moduleLevel: 30,
    nowMs: NOW_MS,
  });
  assert.equal(upcoming.status, "upcoming");
  assert.equal(upcoming.method, "time_guard");

  const inProgress = resolvePiscineStatus({
    eventId: 701,
    path: RUST_PATH,
    startDate: "2026-12-10T00:00:00.000Z",
    endDate: "2027-01-05T00:00:00.000Z",
    moduleLevel: 10,
    nowMs: NOW_MS,
  });
  assert.equal(inProgress.status, "in_progress");
  assert.equal(inProgress.method, "time_guard");

  const later = findLaterAttemptEventId({
    login: "student",
    currentEventId: 667,
    currentPath: RUST_PATH,
    allEditions: [
      { eventId: 667, path: RUST_PATH, startDate: PAST_START, endDate: PAST_END },
      { eventId: 604, path: RUST_PATH, startDate: "2027-09-26T00:00:00.000Z", endDate: "2027-10-20T00:00:00.000Z" },
    ],
    enrollmentsByEventId: { 667: ["student"], 604: ["student"] },
    nowMs: NOW_MS,
  });
  assert.equal(later, null);
});

test("hasSignificantModuleOverlap detects parallel >50% overlapping module tracks", () => {
  const julyTracks = [
    { eventId: 551, path: BLOCKCHAIN_PATH, startDate: "2026-07-01T00:00:00.000Z", endDate: "2026-07-28T00:00:00.000Z" },
    { eventId: 559, path: FLUTTER_PATH, startDate: "2026-07-01T00:00:00.000Z", endDate: "2026-07-28T00:00:00.000Z" },
    { eventId: 667, path: RUST_PATH, startDate: PAST_START, endDate: PAST_END },
  ];
  assert.equal(hasSignificantModuleOverlap(julyTracks[0], julyTracks), true);
  assert.equal(hasSignificantModuleOverlap(julyTracks[2], julyTracks), false);
});

test("moduleDelta uses start and final snapshots on non-overlapping module piscines", () => {
  assert.equal(
    computeModuleDelta(
      { userLogin: "a", moduleLevel: 35, piscineLevel: 0 },
      { userLogin: "a", moduleLevel: 38, piscineLevel: 29 }
    ),
    3
  );
  assert.equal(computeModuleDelta({ userLogin: "a", moduleLevel: null, piscineLevel: 0 }, { userLogin: "a", moduleLevel: 38, piscineLevel: 29 }), null);

  const passed = resolvePiscineStatus({
    eventId: 750,
    path: RUST_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    startSnapshot: { userLogin: "alice", moduleLevel: 35, piscineLevel: 0 },
    finalSnapshot: { userLogin: "alice", moduleLevel: 38, piscineLevel: 29 },
    hasSignificantOverlap: false,
    nowMs: NOW_MS,
  });
  assert.equal(passed.status, "passed");
  assert.equal(passed.method, "module_delta");
  assert.equal(passed.reason, "Module 35 → 38 (+3)");

  const failed = resolvePiscineStatus({
    eventId: 750,
    path: RUST_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    startSnapshot: { userLogin: "bob", moduleLevel: 35, piscineLevel: 0 },
    finalSnapshot: { userLogin: "bob", moduleLevel: 35, piscineLevel: 20 },
    hasSignificantOverlap: false,
    nowMs: NOW_MS,
  });
  assert.equal(failed.status, "failed");
  assert.equal(failed.reason, "Module 35 → 35 (+0)");

  const review = resolvePiscineStatus({
    eventId: 750,
    path: RUST_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    startSnapshot: { userLogin: "carol", moduleLevel: 35, piscineLevel: 0 },
    finalSnapshot: { userLogin: "carol", moduleLevel: 36, piscineLevel: 25 },
    hasSignificantOverlap: false,
    nowMs: NOW_MS,
  });
  assert.equal(review.status, "review");
  assert.equal(review.reason, "Module 35 → 36 (+1)");
});

test("moduleDelta respects clean cohort deltaGap and skips delta on overlapping tracks", () => {
  const gap = detectWidestGap([0, 0, 2, 3, 4], { minGapWidth: 2 });
  assert.deepEqual(gap, { failMax: 0, passMin: 2, gapWidth: 2 });

  const overlapping = resolvePiscineStatus({
    eventId: 559,
    path: FLUTTER_PATH,
    startDate: "2026-07-01T00:00:00.000Z",
    endDate: "2026-07-28T00:00:00.000Z",
    level: 14,
    hasLevel: true,
    startSnapshot: { userLogin: "alice", moduleLevel: 30, piscineLevel: 0 },
    finalSnapshot: { userLogin: "alice", moduleLevel: 30, piscineLevel: 14 },
    hasSignificantOverlap: true,
    nowMs: NOW_MS,
  });
  assert.equal(overlapping.status, "passed");
  assert.equal(overlapping.method, "baseline");
});

test("all 8 verified baseline rules and locked final snapshot formatting work correctly", () => {
  assert.equal(PISCINE_RULES.byPath[RUST_PATH]?.minPassLevel, 37);
  assert.equal(PISCINE_RULES.byPath[JS_PATH]?.minPassLevel, 35);
  assert.equal(PISCINE_RULES.byPath[JAVA_PATH]?.minPassLevel, 42);
  assert.equal(PISCINE_RULES.byPath[AI_PATH]?.minPassLevel, 13);
  assert.equal(PISCINE_RULES.byPath[FLUTTER_PATH]?.minPassLevel, 13);
  assert.equal(PISCINE_RULES.byPath[BLOCKCHAIN_PATH]?.minPassLevel, 10);
  assert.equal(PISCINE_RULES.byPath[UX_PATH]?.minPassLevel, 3);
  assert.equal(PISCINE_RULES.byPath[SCRIPTING_PATH]?.minPassLevel, 15);

  const lockedRust = resolvePiscineStatus({
    eventId: 667,
    path: RUST_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    moduleLevel: 50, // live drifted higher — must NOT override locked snapshot
    hasModuleLevel: true,
    finalSnapshot: { userLogin: "melbouzi", moduleLevel: 35, piscineLevel: 29 },
    isSnapshotLocked: true,
    nowMs: NOW_MS,
  });
  assert.equal(lockedRust.status, "failed");
  assert.equal(lockedRust.method, "locked_baseline");
  assert.equal(lockedRust.reason, "Locked snapshot: module 35 ≤ 35");

  const lockedPass = resolvePiscineStatus({
    eventId: 667,
    path: RUST_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    moduleLevel: 10,
    hasModuleLevel: true,
    finalSnapshot: { userLogin: "oerraoui", moduleLevel: 39, piscineLevel: 25 },
    isSnapshotLocked: true,
    nowMs: NOW_MS,
  });
  assert.equal(lockedPass.status, "passed");
  assert.equal(lockedPass.reason, "Locked snapshot: module 39 ≥ 37");

  const aiPass = resolvePiscineStatus({
    eventId: 562,
    path: AI_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    level: 13,
    hasLevel: true,
    nowMs: NOW_MS,
  });
  assert.equal(aiPass.status, "passed");

  const aiFail = resolvePiscineStatus({
    eventId: 562,
    path: AI_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    level: 6,
    hasLevel: true,
    nowMs: NOW_MS,
  });
  assert.equal(aiFail.status, "failed");

  const scriptingReview = resolvePiscineStatus({
    eventId: 556,
    path: SCRIPTING_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    level: 12,
    hasLevel: true,
    nowMs: NOW_MS,
  });
  assert.equal(scriptingReview.status, "review");
});

test("auto-gap handles unknown future paths and shifted baseline cohorts", () => {
  const gap = detectWidestGap([2, 3, 4, 11, 12, 14]);
  assert.deepEqual(gap, { failMax: 4, passMin: 11, gapWidth: 7 });

  const ambiguous = detectWidestGap([1, 4, 7]);
  assert.equal(ambiguous, null);

  const unknownPass = resolvePiscineStatus({
    eventId: 990,
    path: "/oujda/module/piscine-zig",
    startDate: PAST_START,
    endDate: PAST_END,
    moduleLevel: 12,
    hasModuleLevel: true,
    autoGap: gap,
    nowMs: NOW_MS,
  });
  assert.equal(unknownPass.status, "passed");
  assert.equal(unknownPass.method, "auto_gap");
  assert.equal(unknownPass.reason, "Auto-detected gap (levels 4–11)");

  const unknownNoGap = resolvePiscineStatus({
    eventId: 991,
    path: "/oujda/module/piscine-zig",
    startDate: PAST_START,
    endDate: PAST_END,
    moduleLevel: 12,
    hasModuleLevel: true,
    autoGap: null,
    nowMs: NOW_MS,
  });
  assert.equal(unknownNoGap.status, "unknown");

  const rustRule = findPiscinePassRule({ path: RUST_PATH })!;
  assert.equal(isBaselineShifted([45, 46, 52, 53], rustRule), true);
  assert.equal(isBaselineShifted([35, 37, 38], rustRule), false);
});

test("Go selection uses moduleMembership and retake override groups both Go paths", () => {
  assert.equal(getPiscineFamilyKey(GO_PATH), "go");
  assert.equal(getPiscineFamilyKey(GO_OUJDA_PATH), "go");

  const members = buildModuleMembershipSet([{ userLogin: " Alice " }, { userLogin: "null_lvl" }]);
  assert.equal(
    resolvePiscineStatus({
      eventId: 570,
      path: GO_OUJDA_PATH,
      startDate: PAST_START,
      endDate: PAST_END,
      hasModuleEntry: members.has("alice"),
      nowMs: NOW_MS,
    }).reason,
    "Enrolled in /oujda/module (event 41)"
  );

  assert.equal(
    resolvePiscineStatus({
      eventId: 570,
      path: GO_OUJDA_PATH,
      startDate: PAST_START,
      endDate: PAST_END,
      hasModuleEntry: members.has("bob"),
      nowMs: NOW_MS,
    }).reason,
    "Not in /oujda/module (event 41)"
  );

  const lockedAbsent = resolvePiscineStatus({
    eventId: 261,
    path: GO_OUJDA_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    hasModuleEntry: true,
    finalSnapshot: { userLogin: "bob", moduleLevel: null, piscineLevel: 8 },
    isSnapshotLocked: true,
    nowMs: NOW_MS,
  });
  assert.equal(lockedAbsent.status, "failed");
  assert.equal(lockedAbsent.source, "snapshot");

  const retake = findLaterAttemptEventId({
    login: "bob",
    currentEventId: 75,
    currentPath: GO_PATH,
    allEditions: [
      { eventId: 75, path: GO_PATH, startDate: "2024-05-01T00:00:00.000Z", endDate: "2024-05-30T00:00:00.000Z" },
      { eventId: 261, path: GO_OUJDA_PATH, startDate: "2025-09-01T00:00:00.000Z", endDate: "2025-09-30T00:00:00.000Z" },
    ],
    enrollmentsByEventId: { 75: ["bob"], 261: ["bob"] },
    nowMs: NOW_MS,
  });
  assert.equal(retake, 261);

  assert.equal(
    resolvePiscineStatus({
      eventId: 75,
      path: GO_PATH,
      startDate: "2024-05-01T00:00:00.000Z",
      endDate: "2024-05-30T00:00:00.000Z",
      supersededByEventId: retake,
      nowMs: NOW_MS,
    }).reason,
    "Retook in later edition (event 261)"
  );
});

test("null-safety, verdict record helper, and badge styles/counts stay intact", () => {
  assert.equal(parseVerifiedLevel(null), null);
  assert.equal(parseVerifiedLevel(""), null);
  assert.equal(parseVerifiedLevel(0), 0);
  assert.equal(normalizePiscineLogin("  OErraoui "), "oerraoui");

  const map = buildModuleLevelMap([
    { userLogin: " OErraoui ", level: 39 },
    { userLogin: "melbouzi", level: "35" },
  ]);
  assert.equal(map.get("oerraoui"), 39);
  assert.equal(map.get("melbouzi"), 35);

  assert.equal(isRootPiscineVerdictRecord({ object: { type: "piscine" } }, { objectId: 1 }), true);
  assert.equal(getPiscineStatusBadgeStyle("passed").label, "Succès");
  assert.equal(getPiscineStatusBadgeStyle("review").label, "Review");
  assert.deepEqual(
    countPiscineStatuses([
      { piscineStatus: { status: "passed", source: "snapshot" } },
      { piscineStatus: { status: "failed", source: "snapshot" } },
      { piscineStatus: { status: "review", source: "snapshot" } },
      { piscineStatus: { status: "in_progress", source: "event" } },
      { piscineStatus: { status: "upcoming", source: "event" } },
      { piscineStatus: { status: "unknown", source: "none" } },
    ]),
    { all: 6, passed: 1, failed: 1, in_progress: 1, upcoming: 1, review: 1, unknown: 1 }
  );
});

test("Aug 2026 Piscine Java (eventId 402) applies post-checkpoint gate exception from event 598 only", () => {
  const JAVA_402_START = "2026-08-23T00:00:00.000Z";
  const JAVA_402_END = "2026-09-18T00:00:00.000Z";

  assert.deepEqual(Object.keys(PISCINE_POST_CHECKPOINT_GATE_EXCEPTIONS), ["402"]);
  const cfg = findPostCheckpointGateException(402);
  assert.ok(cfg);
  assert.equal(cfg.gateEventId, 598);
  assert.equal(cfg.minGateLevel, 6);
  assert.equal(cfg.missingGateBehavior, "keep_base_status");
  assert.equal(findPostCheckpointGateException(518), null);
  assert.equal(findPostCheckpointGateException(667), null);
  assert.equal(findPostCheckpointGateException(null), null);

  // level 8 and 6 pass (even if base module level is below 42 or unavailable)
  const lvl8 = resolvePiscineStatus({
    eventId: 402,
    path: JAVA_PATH,
    startDate: JAVA_402_START,
    endDate: JAVA_402_END,
    moduleLevel: 38,
    hasModuleLevel: true,
    hasGateEntry: true,
    gateLevel: 8,
    nowMs: NOW_MS,
  });
  assert.equal(lvl8.status, "passed");
  assert.equal(lvl8.reason, "Post-checkpoint gate passed: event 598 level 8 ≥ 6");

  const lvl6 = resolvePiscineStatus({
    eventId: 402,
    path: JAVA_PATH,
    startDate: JAVA_402_START,
    endDate: JAVA_402_END,
    moduleLevel: null,
    hasModuleLevel: false,
    hasGateEntry: true,
    gateLevel: 6,
    nowMs: NOW_MS,
  });
  assert.equal(lvl6.status, "passed");
  assert.equal(lvl6.reason, "Post-checkpoint gate passed: event 598 level 6 ≥ 6");

  // level 4, 3, 0 fail (even if base module level >= 42 or locked snapshot passed)
  for (const failingGateLevel of [4, 3, 0]) {
    const res = resolvePiscineStatus({
      eventId: 402,
      path: JAVA_PATH,
      startDate: JAVA_402_START,
      endDate: JAVA_402_END,
      moduleLevel: 45,
      hasModuleLevel: true,
      finalSnapshot: { userLogin: "zbourazz", moduleLevel: 45, piscineLevel: 20 },
      isSnapshotLocked: true,
      hasGateEntry: true,
      gateLevel: failingGateLevel,
      nowMs: NOW_MS,
    });
    assert.equal(res.status, "failed");
    assert.equal(res.reason, `Post-checkpoint gate failed: event 598 level ${failingGateLevel} < 6`);
  }

  // fhosaily (missing from 598) keeps base status under keep_base_status
  const missingKeepBase = resolvePiscineStatus({
    eventId: 402,
    path: JAVA_PATH,
    startDate: JAVA_402_START,
    endDate: JAVA_402_END,
    moduleLevel: 43,
    hasModuleLevel: true,
    hasGateEntry: false,
    gateLevel: null,
    nowMs: NOW_MS,
  });
  assert.equal(missingKeepBase.status, "passed");
  assert.equal(missingKeepBase.method, "baseline");

  // Gate query unavailable keeps base status (never falsely fails)
  const gateUnavailable = resolvePiscineStatus({
    eventId: 402,
    path: JAVA_PATH,
    startDate: JAVA_402_START,
    endDate: JAVA_402_END,
    moduleLevel: 43,
    hasModuleLevel: true,
    nowMs: NOW_MS,
  });
  assert.equal(gateUnavailable.status, "passed");

  // Retake override still takes precedence over gate score
  const retaker = resolvePiscineStatus({
    eventId: 402,
    path: JAVA_PATH,
    startDate: JAVA_402_START,
    endDate: JAVA_402_END,
    supersededByEventId: 700,
    hasGateEntry: true,
    gateLevel: 8,
    nowMs: NOW_MS,
  });
  assert.equal(retaker.status, "failed");
  assert.equal(retaker.method, "retake");

  // Other Java editions (e.g. April 518) are completely unaffected by gateLevel
  const otherJava = resolvePiscineStatus({
    eventId: 518,
    path: JAVA_PATH,
    startDate: "2026-04-01T00:00:00.000Z",
    endDate: "2026-04-28T00:00:00.000Z",
    moduleLevel: 44,
    hasModuleLevel: true,
    hasGateEntry: true,
    gateLevel: 0,
    nowMs: NOW_MS,
  });
  assert.equal(otherJava.status, "passed");
  assert.equal(otherJava.method, "baseline");
});
