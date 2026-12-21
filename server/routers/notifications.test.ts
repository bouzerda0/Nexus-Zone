import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { SignJWT } from "jose";
import { registerNotificationsHttpRoutes } from "./notifications.js";
import { resetNotificationMemoryStateForTesting } from "../lib/audit-notifications.js";
import {
  NEXUS_SESSION_COOKIE_NAME,
  signNexusSessionCookie,
} from "../lib/auth-helpers.js";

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
    .sign(new TextEncoder().encode("test-intra-secret-key"));
}

test("Notifications REST endpoints enforce auth, sync idempotently, and update read state", async () => {
  resetNotificationMemoryStateForTesting();
  const app = new Hono<{ Bindings: HttpBindings }>();
  registerNotificationsHttpRoutes(app);

  // 1. Unauthenticated requests return 401
  const unauthRes = await app.request("/api/notifications");
  assert.equal(unauthRes.status, 401);

  const abouzerdSession = await signNexusSessionCookie({ login: "abouzerd" });
  const otherSession = await signNexusSessionCookie({ login: "other_student" });
  const intraJwt = await makeFakeIntraJwt("abouzerd", 777);

  const originalFetch = globalThis.fetch;
  let graphqlCalls = 0;

  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("{ user { id login } }")) {
      return new Response(
        JSON.stringify({ data: { user: [{ id: 777, login: "abouzerd" }] } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (bodyText.includes("PeerPublicAvatars")) {
      return new Response(
        JSON.stringify({
          data: {
            event_user: [
              { userLogin: "amina", publicUser: { avatarUrl: "amina_av" } },
              { userLogin: "karim", publicUser: { avatarUrl: "/uploads/karim.png" } },
              { userLogin: "youssef", publicUser: { avatarUrl: "youssef_av" } },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    graphqlCalls += 1;
    return new Response(
      JSON.stringify({
        data: {
          user: [
            {
              id: 777,
              login: "abouzerd",
              audits: [
                {
                  id: 9001,
                  createdAt: "2026-12-13T10:00:00Z",
                  endAt: "2099-12-20T10:00:00Z",
                  grade: null,
                  closureType: null,
                  private: { code: "654321" },
                  group: {
                    id: 11,
                    captainLogin: "amina",
                    path: "/oujda/module/lem-in",
                    createdAt: "2026-12-11T09:00:00Z",
                    object: { name: "lem-in", type: "project" },
                    members: [
                      {
                        userLogin: "amina",
                        accepted: true,
                      },
                    ],
                  },
                },
                {
                  id: 9002,
                  createdAt: "2026-12-13T09:00:00Z",
                  endAt: "2099-12-20T10:00:00Z",
                  grade: null,
                  closureType: null,
                  private: { code: "112233" },
                  group: {
                    id: 12,
                    captainLogin: "karim",
                    path: "/oujda/module/forum",
                    createdAt: "2026-12-11T08:00:00Z",
                    object: { name: "forum", type: "project" },
                    members: [{ userLogin: "karim", accepted: true }],
                  },
                },
              ],
            },
          ],
          audit: [
            {
              id: 9001,
              createdAt: "2026-12-13T10:00:00Z",
              endAt: "2099-12-20T10:00:00Z",
              grade: null,
              closureType: null,
              private: { code: "654321" },
              group: {
                id: 11,
                captainLogin: "amina",
                path: "/oujda/module/lem-in",
                createdAt: "2026-12-11T09:00:00Z",
                object: { name: "lem-in", type: "project" },
                members: [
                  {
                    userLogin: "amina",
                    accepted: true,
                  },
                  { userLogin: "youssef", accepted: true },
                ],
              },
            },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    // 2. Manual sync creates 2 notifications with metadata
    const syncRes1 = await app.request("/api/notifications/sync-audits", {
      method: "POST",
      headers: {
        cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}`,
        "x-intra-token": intraJwt,
      },
    });
    assert.equal(syncRes1.status, 200);
    assert.match(syncRes1.headers.get("cache-control") ?? "", /no-store/);
    const syncJson1 = (await syncRes1.json()) as any;
    assert.equal(syncJson1.ok, true);
    assert.equal(syncJson1.newlyCreated, 2);
    assert.equal(syncJson1.unreadCount, 2);
    assert.equal(syncJson1.notifications.length, 2);
    const notif9001 = syncJson1.notifications.find(
      (n: any) => n.externalId === "audit-9001"
    );
    assert.equal(notif9001.link, "/audits/9001");
    assert.equal(notif9001.metadata.auditCode, "654321");
    assert.equal(
      notif9001.metadata.captainAvatar,
      "https://learn.zone01oujda.ma/git/avatars/amina_av"
    );

    // 3. Re-syncing identical audits creates 0 duplicates
    const syncRes2 = await app.request("/api/notifications/sync-audits", {
      method: "POST",
      headers: {
        cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}`,
      },
    });
    assert.equal(syncRes2.status, 200);
    const syncJson2 = (await syncRes2.json()) as any;
    assert.equal(syncJson2.newlyCreated, 0);
    assert.equal(syncJson2.unreadCount, 2);
    assert.equal(syncJson2.notifications.length, 2);
    assert.equal(graphqlCalls, 2);

    // 4. GET /api/notifications returns unread items and respects 30s throttle
    const listRes = await app.request("/api/notifications", {
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}` },
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as any;
    assert.equal(listJson.notifications.length, 2);
    assert.equal(listJson.unreadCount, 2);
    assert.equal(graphqlCalls, 2);

    const firstId = listJson.notifications[0].id;

    // 5. Invalid ID returns 400; another user's ID returns 404
    const badIdRes = await app.request("/api/notifications/not-a-number/read", {
      method: "PATCH",
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}` },
    });
    assert.equal(badIdRes.status, 400);

    const crossUserRes = await app.request(`/api/notifications/${firstId}/read`, {
      method: "PATCH",
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${otherSession}` },
    });
    assert.equal(crossUserRes.status, 404);

    // 6. Owner marks one read -> unreadCount drops from 2 to 1
    const readOneRes = await app.request(`/api/notifications/${firstId}/read`, {
      method: "PATCH",
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}` },
    });
    assert.equal(readOneRes.status, 200);
    const readOneJson = (await readOneRes.json()) as any;
    assert.equal(readOneJson.ok, true);
    assert.equal(readOneJson.unreadCount, 1);

    // 7. Owner marks all read -> unreadCount becomes 0
    const readAllRes = await app.request("/api/notifications/read-all", {
      method: "POST",
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}` },
    });
    assert.equal(readAllRes.status, 200);
    const readAllJson = (await readAllRes.json()) as any;
    assert.equal(readAllJson.ok, true);
    assert.equal(readAllJson.unreadCount, 0);

    // 8. GET /api/audits/:auditId enforces auth, validates ID, and returns enriched details
    const unauthAuditRes = await app.request("/api/audits/9001");
    assert.equal(unauthAuditRes.status, 401);

    const badAuditIdRes = await app.request("/api/audits/bad-id", {
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}` },
    });
    assert.equal(badAuditIdRes.status, 400);

    const otherUserAuditRes = await app.request("/api/audits/9001", {
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${otherSession}` },
    });
    assert.equal(otherUserAuditRes.status, 404);

    const auditDetailRes = await app.request("/api/audits/9001", {
      headers: { cookie: `${NEXUS_SESSION_COOKIE_NAME}=${abouzerdSession}` },
    });
    assert.equal(auditDetailRes.status, 200);
    assert.match(auditDetailRes.headers.get("cache-control") ?? "", /no-store/);
    const auditDetailJson = (await auditDetailRes.json()) as any;
    assert.equal(auditDetailJson.ok, true);
    assert.equal(auditDetailJson.audit.auditId, 9001);
    assert.equal(auditDetailJson.audit.projectName, "lem-in");
    assert.equal(auditDetailJson.audit.auditCode, "654321");
    assert.equal(auditDetailJson.audit.status, "pending");
    assert.equal(auditDetailJson.audit.members.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
