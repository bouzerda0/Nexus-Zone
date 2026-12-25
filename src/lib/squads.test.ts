import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProfileLookup,
  expandLoginCaseVariants,
  findMissingProfileLogins,
  isSquadMemberLeader,
  normalizeZone01Avatar,
  resolveCardLeaderLogin,
  resolveSquadLeaderAndMembers,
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

