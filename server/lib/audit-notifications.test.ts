import test from "node:test";
import assert from "node:assert/strict";
import { SignJWT } from "jose";
import {
  buildAuditNotificationMetadata,
  fetchPendingAuditsFromIntra,
  formatAuditNotificationContent,
  getAuditDetailsForUser,
  isAuditPending,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  resetNotificationMemoryStateForTesting,
  resolveIntraUserAvatarUrl,
  syncPendingAuditsForUser,
} from "./audit-notifications.js";
import { sealIntraJwt, unsealIntraJwt } from "./intra-token.js";

async function makeFakeIntraJwt(login = "abouzerd", sub = 42): Promise<string> {
  return new SignJWT({
    login,
    sub: String(sub),
    "https://hasura.io/jwt/claims": {
      "x-hasura-default-role": "user",
      "x-hasura-user-id": String(sub),
    },
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(new TextEncoder().encode("test-intra-secret-key-for-unit-tests"));
}

test("sealIntraJwt and unsealIntraJwt round-trip encrypted tokens and reject tampered values", () => {
  const original = "header.payload.signature";
  const sealed = sealIntraJwt(original);
  assert.notEqual(sealed, original);
  assert.ok(sealed.startsWith("v1."));
  assert.equal(unsealIntraJwt(sealed), original);
  assert.equal(unsealIntraJwt(sealed.slice(0, -2) + "xx"), null);
  assert.equal(unsealIntraJwt("not-valid"), null);
});

test("isAuditPending filters out graded, expired, and cancelled audits", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  assert.equal(
    isAuditPending(
      { id: 101, grade: null, endAt: "2026-12-14T12:00:00Z", closureType: null },
      now
    ),
    true
  );
  assert.equal(
    isAuditPending(
      { id: 102, grade: 1, endAt: "2026-12-14T12:00:00Z", closureType: null },
      now
    ),
    false
  );
  assert.equal(
    isAuditPending(
      { id: 103, grade: null, endAt: "2026-12-13T11:00:00Z", closureType: null },
      now
    ),
    false
  );
  assert.equal(
    isAuditPending(
      { id: 104, grade: null, endAt: "2026-12-14T12:00:00Z", closureType: "cancelled" },
      now
    ),
    false
  );
});

test("formatAuditNotificationContent creates expected message, externalId, /audits/:id link, and metadata", () => {
  const formatted = formatAuditNotificationContent({
    id: 9876,
    createdAt: "2026-12-13T09:00:00Z",
    endAt: "2026-12-15T18:00:00Z",
    private: { code: "948271" },
    group: {
      id: 55,
      captainLogin: "sara",
      path: "/oujda/div-01/smart-road",
      createdAt: "2026-12-10T10:00:00Z",
      object: { name: "smart-road", type: "project" },
      members: [
        {
          userLogin: "sara",
          accepted: true,
          user: { login: "sara", attrs: { avatarUrl: "sara_hash_1" } },
        },
        {
          userLogin: "walid",
          accepted: true,
          user: { login: "walid", attrs: JSON.stringify({ image: "/uploads/walid.png" }) },
        },
      ],
    },
  });
  assert.equal(formatted.type, "audit_assigned");
  assert.equal(formatted.title, "New Audit Assigned");
  assert.equal(
    formatted.message,
    "You have a pending audit for smart-road (team: sara)"
  );
  assert.equal(formatted.externalId, "audit-9876");
  assert.equal(formatted.link, "/audits/9876");
  assert.equal(formatted.metadata.auditId, 9876);
  assert.equal(formatted.metadata.auditCode, "948271");
  assert.equal(formatted.metadata.captainLogin, "sara");
  assert.equal(
    formatted.metadata.captainAvatar,
    "https://learn.zone01oujda.ma/git/avatars/sara_hash_1"
  );
  assert.deepEqual(formatted.metadata.members, ["sara", "walid"]);
  assert.equal(
    formatted.metadata.memberDetails?.[1]?.avatarUrl,
    "https://learn.zone01oujda.ma/uploads/walid.png"
  );
});

test("resolveIntraUserAvatarUrl normalizes relative paths, hashes, and blocks unsafe schemes", () => {
  assert.equal(
    resolveIntraUserAvatarUrl({ attrs: { avatarUrl: "abc123" } }),
    "https://learn.zone01oujda.ma/git/avatars/abc123"
  );
  assert.equal(
    resolveIntraUserAvatarUrl({ avatarUrl: "/git/avatars/xyz" }),
    "https://learn.zone01oujda.ma/git/avatars/xyz"
  );
  assert.equal(
    resolveIntraUserAvatarUrl({ avatarUrl: "https://cdn.example.com/a.png" }),
    "https://cdn.example.com/a.png"
  );
  assert.equal(
    resolveIntraUserAvatarUrl({ avatarUrl: "javascript:alert(1)" }),
    null
  );
});

test("syncPendingAuditsForUser is idempotent, resolves event_user avatars, enforces 30s throttle, and supports read mutations", async () => {
  resetNotificationMemoryStateForTesting();
  const intraJwt = await makeFakeIntraJwt("abouzerd", 777);

  let auditQueryCallCount = 0;
  const mockFetch: typeof fetch = async (_input, init) => {
    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("PeerPublicAvatars")) {
      return new Response(
        JSON.stringify({
          data: {
            event_user: [
              {
                userLogin: "yassine",
                publicUser: { avatarUrl: "yassine_avatar_hash" },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    auditQueryCallCount += 1;
    return new Response(
      JSON.stringify({
        data: {
          user: [
            {
              id: 777,
              login: "abouzerd",
              audits: [
                {
                  id: 5001,
                  createdAt: "2026-12-13T10:00:00Z",
                  endAt: "2099-12-20T10:00:00Z",
                  grade: null,
                  closureType: null,
                  private: { code: "778899" },
                  group: {
                    captainLogin: "yassine",
                    path: "/oujda/module/net-cat",
                    object: { name: "net-cat", type: "project" },
                    members: [{ userLogin: "yassine" }],
                  },
                },
                {
                  id: 5002,
                  createdAt: "2026-12-13T09:00:00Z",
                  endAt: "2020-01-01T00:00:00Z", // expired
                  grade: null,
                  closureType: null,
                  group: {
                    captainLogin: "expired_user",
                    object: { name: "old-proj", type: "project" },
                  },
                },
              ],
            },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  // First sync creates 1 notification with event_user avatar & audit code
  const first = await syncPendingAuditsForUser({
    login: "abouzerd",
    intraId: 777,
    intraJwtOverride: intraJwt,
    fetchImpl: mockFetch,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(first.ok, true);
  assert.equal(first.throttled, false);
  assert.equal(first.newlyCreated, 1);
  assert.equal(auditQueryCallCount, 1);

  // Sync within 30s without force is throttled (no GraphQL call)
  const throttled = await syncPendingAuditsForUser({
    login: "abouzerd",
    fetchImpl: mockFetch,
    nowMs: 1_700_000_010_000,
  });
  assert.equal(throttled.throttled, true);
  assert.equal(throttled.newlyCreated, 0);
  assert.equal(auditQueryCallCount, 1);

  // Forced sync with identical audit inserts 0 duplicates (idempotency!)
  const forced = await syncPendingAuditsForUser({
    login: "abouzerd",
    force: true,
    fetchImpl: mockFetch,
    nowMs: 1_700_000_015_000,
  });
  assert.equal(forced.throttled, false);
  assert.equal(forced.newlyCreated, 0);
  assert.equal(auditQueryCallCount, 2);

  const listed = await listUserNotifications({ login: "abouzerd" });
  assert.equal(listed.notifications.length, 1);
  assert.equal(listed.unreadCount, 1);
  assert.equal(listed.notifications[0].externalId, "audit-5001");
  assert.equal((listed.notifications[0].metadata as any)?.auditCode, "778899");
  assert.equal(
    (listed.notifications[0].metadata as any)?.captainAvatar,
    "https://learn.zone01oujda.ma/git/avatars/yassine_avatar_hash"
  );

  // Wrong user cannot mark abouzerd's notification read
  const wrongUserRead = await markNotificationRead({
    login: "otheruser",
    notificationId: listed.notifications[0].id,
  });
  assert.equal(wrongUserRead.found, false);

  // Owner marks it read
  const ownerRead = await markNotificationRead({
    login: "abouzerd",
    notificationId: listed.notifications[0].id,
  });
  assert.equal(ownerRead.found, true);
  assert.equal(ownerRead.unreadCount, 0);

  // markAllNotificationsRead clears remaining unread
  const allRead = await markAllNotificationsRead({ login: "abouzerd" });
  assert.equal(allRead.unreadCount, 0);
});

test("fetchPendingAuditsFromIntra preserves private.code when closureType or accepted fields fail", async () => {
  const queriesSeen: string[] = [];
  const res = await fetchPendingAuditsFromIntra({
    intraJwt: "valid-token",
    nowMs: Date.parse("2026-12-13T12:00:00Z"),
    fetchImpl: async (_input, init) => {
      const body = JSON.parse(String(init?.body || "{}"));
      const query = String(body.query || "");
      queriesSeen.push(query);

      if (query.includes("closureType")) {
        return new Response(
          JSON.stringify({ errors: [{ message: "field 'closureType' not found in type: 'audit'" }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (query.includes("accepted")) {
        return new Response(
          JSON.stringify({ errors: [{ message: "field 'accepted' not found in type: 'group_user'" }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (query.includes("PeerPublicAvatars")) {
        return new Response(
          JSON.stringify({
            data: {
              event_user: [{ userLogin: "salma", publicUser: { avatarUrl: "/uploads/salma.jpg" } }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      assert.ok(query.includes("private"), "Fallback query must still request private.code");
      return new Response(
        JSON.stringify({
          data: {
            user: [
              {
                id: 10,
                login: "tester",
                audits: [
                  {
                    id: 7777,
                    createdAt: "2026-12-13T10:00:00Z",
                    endAt: "2026-12-20T10:00:00Z",
                    grade: null,
                    private: { code: "314159" },
                    group: {
                      captainLogin: "salma",
                      path: "/oujda/module/tetris",
                      object: { name: "tetris", type: "project" },
                      members: [{ userLogin: "salma" }],
                    },
                  },
                ],
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.audits.length, 1);
    assert.equal(res.audits[0].private?.code, "314159");
    assert.equal(res.peerAvatars.get("salma"), "https://learn.zone01oujda.ma/uploads/salma.jpg");
  }
  assert.equal(queriesSeen.length, 4);
});

test("fetchPendingAuditsFromIntra marks token stale cleanly on 401/JWTExpired", async () => {
  const res401 = await fetchPendingAuditsFromIntra({
    intraJwt: "expired",
    fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
  });
  assert.equal(res401.ok, false);
  if (!res401.ok) assert.equal(res401.stale, true);

  const resGqlJwt = await fetchPendingAuditsFromIntra({
    intraJwt: "expired",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ errors: [{ message: "Could not verify JWT: JWTExpired" }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
  });
  assert.equal(resGqlJwt.ok, false);
  if (!resGqlJwt.ok) assert.equal(resGqlJwt.stale, true);
});

test("getAuditDetailsForUser merges cached metadata and live Intra audit details while enforcing ownership", async () => {
  resetNotificationMemoryStateForTesting();
  const intraJwt = await makeFakeIntraJwt("abouzerd", 777);

  await syncPendingAuditsForUser({
    login: "abouzerd",
    intraId: 777,
    intraJwtOverride: intraJwt,
    nowMs: 1_700_000_000_000,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          data: {
            user: [
              {
                id: 777,
                login: "abouzerd",
                audits: [
                  {
                    id: 12345,
                    createdAt: "2026-12-13T10:00:00Z",
                    endAt: "2099-12-20T18:00:00Z",
                    grade: null,
                    private: { code: "948271" },
                    group: {
                      id: 88,
                      captainLogin: "abouzerd",
                      path: "/oujda/div-01/ascii-art-web",
                      createdAt: "2026-12-10T08:00:00Z",
                      object: { name: "ascii-art-web", type: "project" },
                      members: [
                        {
                          userLogin: "abouzerd",
                          accepted: true,
                          user: { login: "abouzerd", attrs: { avatarUrl: "hash_a" } },
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
  });

  // Fresh Intra call enriches member list and updates audit details
  const detailRes = await getAuditDetailsForUser({
    login: "abouzerd",
    auditId: 12345,
    intraJwtOverride: intraJwt,
    nowMs: 1_700_000_010_000,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          data: {
            audit: [
              {
                id: 12345,
                createdAt: "2026-12-13T10:00:00Z",
                endAt: "2099-12-20T18:00:00Z",
                grade: null,
                private: { code: "948271" },
                group: {
                  id: 88,
                  captainLogin: "abouzerd",
                  path: "/oujda/div-01/ascii-art-web",
                  createdAt: "2026-12-10T08:00:00Z",
                  object: { name: "ascii-art-web", type: "project" },
                  members: [
                    {
                      userLogin: "abouzerd",
                      accepted: true,
                      user: { login: "abouzerd", attrs: { avatarUrl: "hash_a" } },
                    },
                    {
                      userLogin: "walid",
                      accepted: false,
                      user: { login: "walid", attrs: { avatarUrl: "hash_w" } },
                    },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      ),
  });

  assert.equal(detailRes.ok, true);
  if (detailRes.ok) {
    assert.equal(detailRes.audit.auditId, 12345);
    assert.equal(detailRes.audit.auditCode, "948271");
    assert.equal(detailRes.audit.status, "pending");
    assert.equal(detailRes.audit.members.length, 2);
    assert.equal(detailRes.audit.members[1].accepted, false);
    assert.equal(
      buildAuditNotificationMetadata({ id: 1 }).captainLogin,
      "team"
    );
  }

  // Another user without stored notification or Intra audit gets 404
  const unauthorizedUserRes = await getAuditDetailsForUser({
    login: "outsider",
    auditId: 12345,
  });
  assert.equal(unauthorizedUserRes.ok, false);
  if (!unauthorizedUserRes.ok) {
    assert.equal(unauthorizedUserRes.statusCode, 404);
  }
});
