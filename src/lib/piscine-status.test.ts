import test from "node:test";
import assert from "node:assert/strict";
import {
  buildModuleLevelMap,
  buildModuleMembershipSet,
  countPiscineStatuses,
  findLaterAttemptEventId,
  findPiscinePassRule,
  getEditionTimeState,
  getPiscineStatusBadgeStyle,
  isRootPiscineVerdictRecord,
  normalizePiscineLogin,
  normalizePiscinePath,
  OUJDA_MODULE_EVENT_ID,
  parseVerifiedLevel,
  PISCINE_STATUS_CONFIG,
  resolveModuleEventId,
  resolvePiscineStatus,
} from "./piscine-status";

const NOW_MS = Date.parse("2026-12-23T00:00:00.000Z");
const RUST_PATH = "/oujda/module/piscine-rust";
const PAST_START = "2026-11-16T00:00:00.000Z";
const PAST_END = "2026-12-12T00:00:00.000Z";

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
  assert.equal(resolveModuleEventId([]), 41);
  assert.equal(normalizePiscinePath("  /Oujda/Module/Piscine-Rust/ "), RUST_PATH);
});

test("edition time state guard marks future editions upcoming and active editions in_progress", () => {
  assert.equal(
    getEditionTimeState({
      startDate: "2027-09-26T00:00:00.000Z",
      endDate: "2027-10-20T00:00:00.000Z",
      nowMs: NOW_MS,
    }),
    "upcoming"
  );

  const upcoming604 = resolvePiscineStatus({
    eventId: 604,
    path: RUST_PATH,
    startDate: "2027-09-26T00:00:00.000Z",
    endDate: "2027-10-20T00:00:00.000Z",
    moduleLevel: 35,
    hasModuleLevel: true,
    nowMs: NOW_MS,
  });
  assert.equal(upcoming604.status, "upcoming");
  assert.equal(upcoming604.source, "event");
  assert.equal(upcoming604.reason, "Upcoming edition (starts 2027-09-26)");

  const active = resolvePiscineStatus({
    eventId: 700,
    path: RUST_PATH,
    startDate: "2026-12-10T00:00:00.000Z",
    endDate: "2027-01-05T00:00:00.000Z",
    moduleLevel: 35,
    hasModuleLevel: true,
    nowMs: NOW_MS,
  });
  assert.equal(active.status, "in_progress");
  assert.equal(active.source, "event");
  assert.equal(active.reason, "Edition in progress (ends 2027-01-05)");
});

test("all completed Piscine Rust editions share moduleLevel rule >= 37 pass, <= 35 fail, 36 review", () => {
  const rustRule = PISCINE_STATUS_CONFIG.byPath[RUST_PATH];
  assert.equal(rustRule?.mode, "moduleLevel");
  assert.equal(rustRule?.minPassLevel, 37);
  assert.equal(rustRule?.failMaxLevel, 35);
  assert.equal(rustRule?.detectRetakesByLaterEdition, true);

  for (const eventId of [667, 387, 491, 379, 328, 297, 276, 239]) {
    const pass = resolvePiscineStatus({
      eventId,
      path: RUST_PATH,
      startDate: PAST_START,
      endDate: PAST_END,
      level: 25,
      hasLevel: true,
      moduleLevel: 38,
      hasModuleLevel: true,
      nowMs: NOW_MS,
    });
    assert.equal(pass.status, "passed");
    assert.equal(pass.reason, "Module level 38 ≥ 37 (event 41)");

    const fail = resolvePiscineStatus({
      eventId,
      path: RUST_PATH,
      startDate: PAST_START,
      endDate: PAST_END,
      level: 29,
      hasLevel: true,
      moduleLevel: 35,
      hasModuleLevel: true,
      nowMs: NOW_MS,
    });
    assert.equal(fail.status, "failed");
    assert.equal(fail.reason, "Module level 35 ≤ 35 (event 41)");

    const review = resolvePiscineStatus({
      eventId,
      path: RUST_PATH,
      startDate: PAST_START,
      endDate: PAST_END,
      level: 28,
      hasLevel: true,
      moduleLevel: 36,
      hasModuleLevel: true,
      nowMs: NOW_MS,
    });
    assert.equal(review.status, "review");
    assert.equal(review.reason, "Module level 36 needs review (35 < 36 < 37, event 41)");
  }
});

test("retake detection overrides earlier edition to Failed with tooltip pointing to later attempt", () => {
  const allEditions = [
    { eventId: 387, path: RUST_PATH, startDate: "2025-10-01T00:00:00.000Z", endDate: "2025-10-28T00:00:00.000Z" },
    { eventId: 667, path: RUST_PATH, startDate: "2026-11-16T00:00:00.000Z", endDate: "2026-12-12T00:00:00.000Z" },
    { eventId: 526, path: "/oujda/module/piscine-js", startDate: "2026-12-01T00:00:00.000Z", endDate: "2026-12-10T00:00:00.000Z" },
  ];
  const enrollments = {
    387: ["retaker", "firsttimer"],
    667: ["retaker"],
    526: ["firsttimer"],
  };

  const retakerLater = findLaterAttemptEventId({
    login: " Retaker ",
    currentEventId: 387,
    currentPath: RUST_PATH,
    allEditions,
    enrollmentsByEventId: enrollments,
  });
  assert.equal(retakerLater, 667);

  // Student in different piscine path (JS 526) does NOT count as a Rust retake
  assert.equal(
    findLaterAttemptEventId({
      login: "firsttimer",
      currentEventId: 387,
      currentPath: RUST_PATH,
      allEditions,
      enrollmentsByEventId: enrollments,
    }),
    null
  );

  // Latest edition has no later attempt
  assert.equal(
    findLaterAttemptEventId({
      login: "retaker",
      currentEventId: 667,
      currentPath: RUST_PATH,
      allEditions,
      enrollmentsByEventId: enrollments,
    }),
    null
  );

  const earlierAttempt = resolvePiscineStatus({
    eventId: 387,
    path: RUST_PATH,
    startDate: "2025-10-01T00:00:00.000Z",
    endDate: "2025-10-28T00:00:00.000Z",
    moduleLevel: 39,
    hasModuleLevel: true,
    supersededByEventId: retakerLater,
    nowMs: NOW_MS,
  });
  assert.equal(earlierAttempt.status, "failed");
  assert.equal(earlierAttempt.reason, "Retook in later edition (event 667)");
});

test("JS and Go editions stay explicitly unconfigured (unknown) until verified live", () => {
  for (const [eventId, path] of [
    [526, "/oujda/module/piscine-js"],
    [355, "/oujda/piscine-go-oujda"],
    [75, "/oujda/piscine-go"],
  ] as const) {
    assert.equal(findPiscinePassRule({ eventId, path }), null);
    const res = resolvePiscineStatus({
      eventId,
      path,
      startDate: PAST_START,
      endDate: PAST_END,
      level: 29,
      hasLevel: true,
      moduleLevel: 40,
      hasModuleLevel: true,
      hasModuleEntry: true,
      nowMs: NOW_MS,
    });
    assert.equal(res.status, "unknown");
    assert.equal(res.source, "none");
  }
});

test("moduleMembership mode classifies enrolled vs absent cleanly when configured", () => {
  const customConfig = {
    byPath: {
      "/oujda/piscine-go": {
        mode: "moduleMembership" as const,
        sourceEventId: 41,
        label: "Piscine Go",
      },
    },
    byEventId: {},
  };

  const membership = buildModuleMembershipSet([{ userLogin: " Alice " }, { userLogin: null }]);
  assert.equal(membership.has("alice"), true);
  assert.equal(membership.has("bob"), false);

  const enrolled = resolvePiscineStatus({
    eventId: 75,
    path: "/oujda/piscine-go",
    startDate: PAST_START,
    endDate: PAST_END,
    hasModuleEntry: membership.has("alice"),
    config: customConfig,
    nowMs: NOW_MS,
  });
  assert.equal(enrolled.status, "passed");
  assert.equal(enrolled.reason, "Enrolled in /oujda/module (event 41)");

  const absent = resolvePiscineStatus({
    eventId: 75,
    path: "/oujda/piscine-go",
    startDate: PAST_START,
    endDate: PAST_END,
    hasModuleEntry: membership.has("bob"),
    config: customConfig,
    nowMs: NOW_MS,
  });
  assert.equal(absent.status, "failed");
  assert.equal(absent.reason, "Not enrolled in /oujda/module (event 41)");
});

test("missing module level never falls back to piscine-internal level or coerces to 0/Failed", () => {
  assert.equal(parseVerifiedLevel(null), null);
  assert.equal(parseVerifiedLevel(undefined), null);
  assert.equal(parseVerifiedLevel(""), null);
  assert.equal(parseVerifiedLevel(false), null);
  assert.equal(parseVerifiedLevel(Number.NaN), null);
  assert.equal(parseVerifiedLevel(-1), null);
  assert.equal(parseVerifiedLevel(0), 0);
  assert.equal(parseVerifiedLevel("39"), 39);

  const missingModule = resolvePiscineStatus({
    eventId: 667,
    path: RUST_PATH,
    startDate: PAST_START,
    endDate: PAST_END,
    level: 29,
    hasLevel: true,
    moduleLevel: null,
    hasModuleLevel: false,
    nowMs: NOW_MS,
  });
  assert.equal(missingModule.status, "unknown");
  assert.equal(missingModule.source, "none");
  assert.equal(missingModule.reason, "Module level unavailable for this student (event 41)");
});

test("buildModuleLevelMap merges logins case-insensitively with trimming", () => {
  assert.equal(normalizePiscineLogin("  OErraoui "), "oerraoui");
  const map = buildModuleLevelMap([
    { userLogin: " OErraoui ", level: 39 },
    { userLogin: "melbouzi", level: "35" },
    { userLogin: "MELBOUZI", level: 30 },
    { userLogin: "invalid", level: null },
  ]);
  assert.equal(map.get("oerraoui"), 39);
  assert.equal(map.get("melbouzi"), 35);
  assert.equal(map.size, 2);
});

test("isRootPiscineVerdictRecord only matches root piscine records", () => {
  const session = { objectId: 900, path: "/oujda/piscine-rust" };
  assert.equal(isRootPiscineVerdictRecord({ object: { type: "piscine" } }, session), true);
  assert.equal(
    isRootPiscineVerdictRecord(
      { objectId: 901, path: "/oujda/piscine-rust/quest-01/ex-1", object: { type: "exercise" } },
      session
    ),
    false
  );
});

test("badge styles and counts cover passed, failed, in_progress, upcoming, review, and unknown", () => {
  assert.equal(getPiscineStatusBadgeStyle("passed").label, "Succès");
  assert.equal(getPiscineStatusBadgeStyle("failed").label, "Failed");
  assert.equal(getPiscineStatusBadgeStyle("in_progress").label, "In Progress");
  assert.equal(getPiscineStatusBadgeStyle("upcoming").label, "Upcoming");
  assert.equal(getPiscineStatusBadgeStyle("review").label, "Review");
  assert.equal(getPiscineStatusBadgeStyle("unknown").label, null);

  assert.deepEqual(
    countPiscineStatuses([
      { piscineStatus: { status: "passed", source: "level" } },
      { piscineStatus: { status: "failed", source: "level" } },
      { piscineStatus: { status: "in_progress", source: "event" } },
      { piscineStatus: { status: "upcoming", source: "event" } },
      { piscineStatus: { status: "review", source: "level" } },
      { piscineStatus: { status: "unknown", source: "none" } },
    ]),
    { all: 6, passed: 1, failed: 1, in_progress: 1, upcoming: 1, review: 1, unknown: 1 }
  );
});
