import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProfileLookup,
  buildSquadIntranetUrl,
  canShowSquadContact,
  countSquadsByStage,
  deduplicateSquadMembers,
  deriveSquadAuditSummary,
  expandLoginCaseVariants,
  findMissingProfileLogins,
  formatSquadGrade,
  getLifecycleRingMeta,
  getSquadOutcomeLabel,
  getSquadStageLabel,
  isSquadGroupOpenToJoin,
  isSquadMemberLeader,
  normalizeAuditOutcome,
  normalizeZone01Avatar,
  parseGroupMaxSize,
  parseSquadStageFilter,
  resolveAuditorPanelState,
  resolveCardLeaderLogin,
  resolveSquadCapacity,
  resolveSquadLeaderAndMembers,
  resolveSquadLifecycle,
} from "./squads";

test("resolveSquadLeaderAndMembers uses captainLogin even when not members[0]", () => {
  const profileMap = buildProfileLookup([
    { login: "alice", avatarUrl: "/git/avatars/alice.png" },
    { login: "Karim", avatarUrl: "karim-hash" },
  ]);

  const result = resolveSquadLeaderAndMembers(
    {
      id: 1,
      captainLogin: "  karim ",
      members: [
        { userLogin: "alice" },
        { userLogin: "KARIM" },
        { userLogin: "sara" },
      ],
    },
    profileMap
  );

  assert.equal(result.captainLogin, "Karim");
  assert.equal(
    result.captainAvatarUrl,
    "https://learn.zone01oujda.ma/git/avatars/karim-hash"
  );
  assert.deepEqual(
    result.members.map((m) => ({ login: m.login, isLeader: m.isLeader })),
    [
      { login: "Karim", isLeader: true },
      { login: "alice", isLeader: false },
      { login: "sara", isLeader: false },
    ]
  );
  assert.equal(result.members.filter((m) => m.isLeader).length, 1);
});

test("resolveSquadLeaderAndMembers never mislabels members[0] when captainLogin is null", () => {
  const profileMap = buildProfileLookup([
    { login: "alice", avatarUrl: "https://cdn.example.com/alice.png" },
  ]);

  const result = resolveSquadLeaderAndMembers(
    {
      id: 2,
      captainLogin: null,
      members: [{ userLogin: "alice" }, { userLogin: "bob" }],
    },
    profileMap
  );

  assert.equal(result.captainLogin, null);
  assert.equal(result.captainAvatarUrl, null);
  assert.equal(result.members.length, 2);
  assert.equal(result.members.every((m) => !m.isLeader), true);

  assert.equal(
    resolveCardLeaderLogin({
      authorId: 0,
      authorLogin: "",
      captainLogin: null,
      members: result.members,
    }),
    null
  );
  assert.equal(isSquadMemberLeader(result.members[0], null), false);
});

test("findMissingProfileLogins identifies captains missing from event_user batch", () => {
  const profileMap = buildProfileLookup([
    { login: "alice", avatarUrl: "/git/avatars/a.png" },
  ]);

  const missing = findMissingProfileLogins(
    [
      {
        id: 10,
        captainLogin: "MissingCap",
        members: [{ userLogin: "alice" }, { userLogin: "missingcap" }],
      },
      {
        id: 11,
        captainLogin: "alice",
        members: [{ userLogin: "alice" }, { userLogin: "newpeer" }],
      },
    ],
    profileMap
  );

  assert.deepEqual(missing, ["MissingCap", "newpeer"]);
});

test("normalizeZone01Avatar handles absolute, relative, hash, and empty inputs", () => {
  assert.equal(normalizeZone01Avatar(null), null);
  assert.equal(normalizeZone01Avatar("  "), null);
  assert.equal(
    normalizeZone01Avatar("https://example.com/a.png"),
    "https://example.com/a.png"
  );
  assert.equal(
    normalizeZone01Avatar("/git/avatars/abc"),
    "https://learn.zone01oujda.ma/git/avatars/abc"
  );
  assert.equal(
    normalizeZone01Avatar("hash123"),
    "https://learn.zone01oujda.ma/git/avatars/hash123"
  );
});

test("resolveCardLeaderLogin respects explicit captainLogin over members[0] and allows DB post authors", () => {
  assert.equal(
    resolveCardLeaderLogin({
      authorId: 0,
      authorLogin: "wrong",
      captainLogin: "realCaptain",
      members: [
        { login: "firstMember", isLeader: false },
        { login: "realCaptain", isLeader: true },
      ],
    }),
    "realCaptain"
  );

  assert.equal(
    resolveCardLeaderLogin({
      authorId: 42,
      authorLogin: "boardOwner",
      members: [{ login: "applicant" }],
    }),
    "boardOwner"
  );
});

test("expandLoginCaseVariants deduplicates trimmed original and lowercase variants", () => {
  assert.deepEqual(
    expandLoginCaseVariants([" Karim ", "karim", "Alice", null, "  ", "BOB"]),
    ["Karim", "karim", "Alice", "alice", "BOB", "bob"]
  );
});

test("resolveSquadLifecycle maps all Zone 01 stages honestly", () => {
  assert.equal(resolveSquadLifecycle({ groupStatus: "setup" }), "setup");
  assert.equal(resolveSquadLifecycle({ groupStatus: "working" }), "working");
  assert.equal(
    resolveSquadLifecycle({
      groupStatus: "audit",
      auditors: [{ outcome: "passed" }, { outcome: "pending" }],
    }),
    "submitted"
  );
  assert.equal(
    resolveSquadLifecycle({ groupStatus: "finished", grade: 1.25 }),
    "validated"
  );
  assert.equal(
    resolveSquadLifecycle({ groupStatus: "finished", grade: 0.5 }),
    "failed"
  );
  assert.equal(
    resolveSquadLifecycle({
      groupStatus: "finished",
      grade: null,
      auditors: [{ outcome: "passed" }],
    }),
    "validated"
  );
  assert.equal(
    resolveSquadLifecycle({
      groupStatus: "finished",
      grade: null,
      auditors: [{ outcome: "failed" }],
    }),
    "failed"
  );
  assert.equal(
    resolveSquadLifecycle({ groupStatus: "finished", grade: null, isDone: null }),
    "unknown"
  );
  assert.equal(resolveSquadLifecycle({ groupStatus: null }), "unknown");
});

test("deriveSquadAuditSummary deduplicates auditors, ignores voided closures, and handles unavailable state", () => {
  assert.equal(normalizeAuditOutcome({ grade: 1 }), "passed");
  assert.equal(normalizeAuditOutcome({ grade: 0.8 }), "failed");
  assert.equal(normalizeAuditOutcome({ grade: null, closureType: "succeeded" }), "passed");
  assert.equal(normalizeAuditOutcome({ grade: null, closureType: "failed" }), "failed");
  assert.equal(normalizeAuditOutcome({ grade: null }), "pending");

  const profileMap = buildProfileLookup([
    { login: "aud1", avatarUrl: "hash-1", firstName: "Aud", lastName: "One" },
  ]);

  const summary = deriveSquadAuditSummary(
    [
      { id: 1, auditorLogin: "aud1", grade: null, createdAt: "2026-08-01T10:00:00Z" },
      { id: 2, auditorLogin: "AUD1", grade: 1.2, createdAt: "2026-08-02T10:00:00Z" },
      { id: 3, auditorLogin: "aud2", grade: null, createdAt: "2026-08-02T11:00:00Z" },
      { id: 4, auditorLogin: "aud3", grade: null, closureType: "cancelled" },
      { id: 5, auditorLogin: "aud4", grade: null, closureType: "unused" },
    ],
    profileMap
  );

  assert.equal(summary.unavailable, false);
  assert.equal(summary.auditsDone, 1);
  assert.equal(summary.auditsTotal, 2);
  assert.deepEqual(
    summary.auditors.map((a) => ({
      login: a.login,
      outcome: a.outcome,
      avatarUrl: a.avatarUrl,
    })),
    [
      {
        login: "aud1",
        outcome: "passed",
        avatarUrl: "https://learn.zone01oujda.ma/git/avatars/hash-1",
      },
      { login: "aud2", outcome: "pending", avatarUrl: null },
    ]
  );

  const unavailable = deriveSquadAuditSummary([], profileMap, { unavailable: true });
  assert.equal(unavailable.unavailable, true);
  assert.equal(unavailable.auditsTotal, 0);
});

test("stage filters, counts, and grade formatting work accurately", () => {
  assert.equal(parseSquadStageFilter("SUBMITTED"), "submitted");
  assert.equal(parseSquadStageFilter("bogus"), "all");
  assert.equal(formatSquadGrade(1), "1");
  assert.equal(formatSquadGrade(1.25), "1.25");
  assert.equal(formatSquadGrade(null), null);

  assert.deepEqual(
    countSquadsByStage([
      { lifecycleStage: "setup" },
      { lifecycleStage: "working" },
      { lifecycleStage: "submitted" },
      { lifecycleStage: "validated" },
      { lifecycleStage: "validated" },
      { lifecycleStage: "failed" },
      { lifecycleStage: "unknown" },
    ]),
    { all: 7, setup: 1, working: 1, submitted: 1, validated: 2, failed: 1 }
  );
});

test("canShowSquadContact and isSquadGroupOpenToJoin enforce setup + !startedWorkingAt + open slots", () => {
  assert.equal(
    isSquadGroupOpenToJoin({ groupStatus: "setup", lifecycleStage: "setup", startedWorkingAt: null }),
    true
  );
  assert.equal(
    isSquadGroupOpenToJoin({ groupStatus: "setup", lifecycleStage: "setup", startedWorkingAt: "2026-08-10T10:00:00Z" }),
    false
  );
  assert.equal(
    isSquadGroupOpenToJoin({ groupStatus: "working", lifecycleStage: "working", startedWorkingAt: null }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "setup", groupStatus: "setup", currentMembers: 1, maxMembers: 2 }),
    true
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "setup", groupStatus: "setup", startedWorkingAt: "2026-08-10T12:00:00Z", currentMembers: 1, maxMembers: 2 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "setup", groupStatus: "setup", currentMembers: 2, maxMembers: 2 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "setup", groupStatus: "setup", currentMembers: 1, maxMembers: 1 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "setup", groupStatus: "setup", currentMembers: 1, maxMembers: null }),
    true
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "working", groupStatus: "working", currentMembers: 1, maxMembers: 3 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "submitted", groupStatus: "audit", currentMembers: 1, maxMembers: 3 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "validated", groupStatus: "finished", currentMembers: 2, maxMembers: 3 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "failed", groupStatus: "finished", currentMembers: 1, maxMembers: 2 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "unknown", currentMembers: 1, maxMembers: 3 }),
    false
  );
  assert.equal(
    canShowSquadContact({ lifecycleStage: "setup", groupStatus: "setup", currentMembers: 1, maxMembers: 0 }),
    false
  );
});

test("getLifecycleRingMeta and getSquadStageLabel return truthful Validé and Finished states", () => {
  const working = getLifecycleRingMeta("working");
  assert.equal(working.activeCount, 2);
  assert.equal(working.isFailed, false);
  assert.equal(working.tooltip, "Stage 2/4 · Working — Setup · Working · Submitted · Validé");

  const submitted = getLifecycleRingMeta("submitted");
  assert.equal(submitted.activeCount, 3);
  assert.equal(submitted.label, "Submitted");

  const validated = getLifecycleRingMeta("validated");
  assert.equal(validated.activeCount, 4);
  assert.equal(validated.label, "Validé");
  assert.equal(getSquadStageLabel("validated"), "Validé");

  const failed = getLifecycleRingMeta("failed");
  assert.equal(failed.activeCount, 4);
  assert.equal(failed.isFailed, true);
  assert.equal(failed.segments[3], "Failed");
  assert.equal(failed.tooltip, "Stage 4/4 · Failed — Setup · Working · Submitted · Failed");

  const finishedUnknown = getLifecycleRingMeta("unknown", "finished");
  assert.equal(finishedUnknown.activeCount, 4);
  assert.equal(finishedUnknown.label, "Finished");
  assert.equal(finishedUnknown.segments[3], "Finished");
  assert.equal(getSquadStageLabel("unknown", "finished"), "Finished");

  const unknown = getLifecycleRingMeta("unknown");
  assert.equal(unknown.activeCount, 0);
  assert.equal(unknown.stageNumber, null);
  assert.equal(getSquadStageLabel("unknown"), "Sync pending");
});

test("parseGroupMaxSize handles objects, JSON strings, numeric strings, maxUsers, and fallback slugs", () => {
  const fallback = new Map<string, number>([
    ["real-time-forum", 2],
    ["bomberman", 4],
    ["0-shell", 2],
  ]);

  assert.equal(parseGroupMaxSize({ groupMax: 2 }), 2);
  assert.equal(parseGroupMaxSize('{"groupMax":2,"language":"js"}'), 2);
  assert.equal(parseGroupMaxSize({ groupMax: "3" }), 3);
  assert.equal(parseGroupMaxSize({ group_max: 4 }), 4);
  assert.equal(parseGroupMaxSize({ maxUsers: 2 }), 2);
  assert.equal(parseGroupMaxSize({ max_users: "3" }), 3);
  assert.equal(parseGroupMaxSize("{bad json", fallback, "Real-time Forum"), 2);
  assert.equal(parseGroupMaxSize(null, fallback, "Unknown", "/oujda/module/bomberman"), 4);
  assert.equal(parseGroupMaxSize(null, fallback, "0-shell", "/oujda/module/0-shell/"), 2);
  assert.equal(parseGroupMaxSize(null, fallback, "o-shell", null), 2);
  assert.equal(parseGroupMaxSize(null, fallback, "solo-project"), null);
});

test("deduplicateSquadMembers and resolveSquadCapacity prevent 1/1 and duplicate inflation bugs", () => {
  const open = resolveSquadCapacity({
    captainLogin: "Alice",
    maxMembers: 2,
    members: [
      { login: "Alice", avatarUrl: null },
      { login: "alice", avatarUrl: "https://cdn.test/a.png" },
    ],
  });

  assert.equal(open.uniqueCount, 1);
  assert.equal(open.maxSize, 2);
  assert.equal(open.ratioText, "1/2");
  assert.equal(open.isFull, false);
  assert.equal(open.fillPercent, 50);
  assert.equal(open.uniqueMembers[0]?.isLeader, true);
  assert.equal(open.uniqueMembers[0]?.avatarUrl, "https://cdn.test/a.png");

  const full = resolveSquadCapacity({
    captainLogin: "Alice",
    maxMembers: 2,
    members: [
      { login: "bob", avatarUrl: null },
      { login: "Alice", avatarUrl: null },
      { login: "BOB", avatarUrl: null },
      { login: "alice", avatarUrl: null },
    ],
  });

  assert.equal(full.uniqueCount, 2);
  assert.equal(full.maxSize, 2);
  assert.equal(full.ratioText, "2/2");
  assert.equal(full.isFull, true);
  assert.equal(full.fillPercent, 100);
  assert.deepEqual(
    full.uniqueMembers.map((m) => m.login),
    ["Alice", "bob"]
  );

  const unknownMax = resolveSquadCapacity({
    captainLogin: "Hamza",
    maxMembers: null,
    members: [{ login: "Hamza", avatarUrl: null }],
  });
  assert.equal(unknownMax.uniqueCount, 1);
  assert.equal(unknownMax.maxSize, null);
  assert.equal(unknownMax.hasKnownMax, false);
  assert.equal(unknownMax.isFull, false);
  assert.equal(unknownMax.ratioText, "1/?");

  const dedupedWithoutMembers = deduplicateSquadMembers([], "SoloCap");
  assert.equal(dedupedWithoutMembers.length, 1);
  assert.equal(dedupedWithoutMembers[0]?.isLeader, true);
});

test("resolveAuditorPanelState, outcome badges, and intranet URL match Hasura rules", () => {
  assert.equal(
    resolveAuditorPanelState({
      stage: "validated",
      auditors: [{ login: "aud1" }],
      auditsUnavailable: false,
      viewerIsMember: true,
    }),
    "list"
  );
  assert.equal(
    resolveAuditorPanelState({
      stage: "setup",
      auditors: [],
      auditsUnavailable: false,
      viewerIsMember: false,
    }),
    "pending_assignment"
  );
  assert.equal(
    resolveAuditorPanelState({
      stage: "working",
      auditors: [],
      auditsUnavailable: false,
      viewerIsMember: false,
    }),
    "pending_assignment"
  );
  assert.equal(
    resolveAuditorPanelState({
      stage: "validated",
      auditors: [],
      auditsUnavailable: false,
      viewerIsMember: false,
    }),
    "unavailable"
  );
  assert.equal(
    resolveAuditorPanelState({
      stage: "submitted",
      auditors: [],
      auditsUnavailable: true,
      viewerIsMember: true,
    }),
    "unavailable"
  );
  assert.equal(
    resolveAuditorPanelState({
      stage: "submitted",
      auditors: [],
      auditsUnavailable: false,
      viewerIsMember: true,
    }),
    "pending_assignment"
  );

  assert.equal(
    resolveAuditorPanelState({
      stage: "unknown",
      rawStatus: "finished",
      auditors: [],
      auditsUnavailable: false,
      viewerIsMember: false,
    }),
    "unavailable"
  );

  assert.equal(getSquadOutcomeLabel("passed", 1.25), "1.25");
  assert.equal(getSquadOutcomeLabel("failed", 0), "0");
  assert.equal(getSquadOutcomeLabel("pending", null), "Pending");
  assert.equal(
    buildSquadIntranetUrl("Real-time Forum"),
    "https://learn.zone01oujda.ma/intra/oujda/module/real-time-forum"
  );
});


