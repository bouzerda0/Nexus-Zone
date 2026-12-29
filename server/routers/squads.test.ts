import test from "node:test";
import assert from "node:assert/strict";
import { fetchEnrichedSquadsFromIntra, resetSquadsCacheForTesting } from "./squads.js";
import {
  resetProjectOutcomesCacheForTesting,
  seedProjectOutcomesCacheForTesting,
} from "../lib/project-outcomes-cache.js";

const PRIVATE_KEY =
  /^(email|phone|role|intraId|intraJwt.*|lastSignInAt|password.*|token|sessionToken)$/i;

function assertNoPrivateFields(value: unknown, path = "root"): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoPrivateFields(item, `${path}[${index}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    assert.doesNotMatch(key, PRIVATE_KEY, `${path}.${key}`);
    assertNoPrivateFields(child, `${path}.${key}`);
  }
}

test("fetchEnrichedSquadsFromIntra maps lifecycle stages, auditors, cached outcomes, and strips private data", async () => {
  resetSquadsCacheForTesting();
  resetProjectOutcomesCacheForTesting();

  seedProjectOutcomesCacheForTesting({
    outcomes: [
      {
        userLogin: "cap4",
        userId: 4,
        path: "/oujda/module/lem-in",
        objectName: "lem-in",
        grade: 1.25,
        isDone: true,
        outcome: "validated",
        source: "latest_progress",
        syncedAt: "2026-08-08T14:00:00Z",
      },
      {
        userLogin: "cap5",
        userId: 5,
        path: "/oujda/module/my-ls",
        objectName: "my-ls",
        grade: 0.4,
        isDone: true,
        outcome: "failed",
        source: "audit",
        syncedAt: "2026-08-07T14:00:00Z",
      },
    ],
  });

  const seenQueries: string[] = [];
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as { query?: string };
    const query = body.query || "";
    seenQueries.push(query);

    if (query.includes("query GetProjectSquads")) {
      return Response.json({
        data: {
          group: [
            {
              id: 101,
              status: "setup",
              createdAt: "2026-08-10T10:00:00Z",
              captainLogin: "cap1",
              path: "/oujda/module/forum",
              object: { id: 501, name: "forum", attrs: { groupMax: 3, language: "Go" } },
              members: [{ userLogin: "cap1", accepted: true }],
              audits: [],
            },
            {
              id: 102,
              status: "working",
              createdAt: "2026-08-09T10:00:00Z",
              captainLogin: "cap2",
              path: "/oujda/module/net-cat",
              object: { id: 502, name: "net-cat", attrs: { groupMax: 2 } },
              members: [{ userLogin: "cap2", accepted: true }],
              audits: [],
            },
            {
              id: 103,
              status: "audit",
              createdAt: "2026-08-08T10:00:00Z",
              captainLogin: "cap3",
              path: "/oujda/module/0-shell",
              object: { id: 503, name: "0-shell", attrs: { groupMax: 3 } },
              members: [
                { userLogin: "cap3", accepted: true },
                { userLogin: "peer3", accepted: true },
              ],
              audits: [
                { id: 1, auditorLogin: "aud1", grade: 1.2, createdAt: "2026-08-08T12:00:00Z", endAt: "2026-08-11T12:00:00Z" },
                { id: 2, auditorLogin: "aud2", grade: null, createdAt: "2026-08-08T13:00:00Z", endAt: "2026-08-12T13:00:00Z" },
              ],
            },
            {
              id: 104,
              status: "finished",
              createdAt: "2026-08-07T10:00:00Z",
              captainLogin: "cap4",
              path: "/oujda/module/lem-in",
              object: { id: 504, name: "lem-in", attrs: { groupMax: 2 } },
              members: [{ userLogin: "cap4", accepted: true }],
              audits: [],
            },
            {
              id: 105,
              status: "finished",
              createdAt: "2026-08-06T10:00:00Z",
              captainLogin: "cap5",
              path: "/oujda/module/my-ls",
              object: { id: 505, name: "my-ls", attrs: { groupMax: 2 } },
              members: [{ userLogin: "cap5", accepted: true }],
              audits: [],
            },
            {
              id: 106,
              status: "finished",
              createdAt: "2026-08-05T10:00:00Z",
              captainLogin: "cap6",
              path: "/oujda/module/mini-framework",
              object: { id: 506, name: "mini-framework", attrs: { groupMax: 3 } },
              members: [{ userLogin: "cap6", accepted: true }],
              audits: [],
            },
          ],
        },
      });
    }

    if (query.includes("query ProjectPeerPublicView")) {
      return Response.json({
        data: {
          user_public_view: [
            { login: "aud1", firstName: "Aud", lastName: "One", avatarUrl: "hash-a1", email: "secret@example.com" },
            { login: "cap4", firstName: "Cap", lastName: "Four", avatarUrl: "/git/avatars/c4", phone: "0600000000" },
          ],
        },
      });
    }

    return Response.json({ data: {} });
  }) as typeof fetch;

  const squads = await fetchEnrichedSquadsFromIntra({
    intraJwt: "fake-jwt",
    viewerLogin: "viewer",
    intraDomain: "https://intra.test",
    fetchImpl: mockFetch,
    skipDbFallback: true,
    useOutcomesCache: true,
  });

  assert.equal(seenQueries.some((q) => q.includes("SquadsLatestProgress")), false);
  assert.equal(seenQueries.some((q) => q.includes("SquadsFallbackProgress")), false);

  assert.equal(squads.length, 6);
  const byId = new Map(squads.map((s) => [s.id, s]));

  assert.equal(byId.get(101)?.lifecycleStage, "setup");
  assert.equal(byId.get(102)?.lifecycleStage, "working");

  const submitted = byId.get(103)!;
  assert.equal(submitted.lifecycleStage, "submitted");
  assert.equal(submitted.auditsDone, 1);
  assert.equal(submitted.auditsTotal, 2);
  assert.equal(submitted.auditors[0]?.login, "aud1");
  assert.equal(submitted.auditors[0]?.avatarUrl, "https://intra.test/git/avatars/hash-a1");
  assert.equal(submitted.auditors[0]?.outcome, "passed");
  assert.equal(submitted.auditors[1]?.outcome, "pending");

  const validated = byId.get(104)!;
  assert.equal(validated.lifecycleStage, "validated");
  assert.equal(validated.status, "finished");
  assert.equal(validated.grade, 1.25);
  assert.equal(validated.outcomeSource, "latest_progress");
  assert.equal(validated.validatedAt, "2026-08-08T14:00:00Z");

  const failed = byId.get(105)!;
  assert.equal(failed.lifecycleStage, "failed");
  assert.equal(failed.status, "finished");
  assert.equal(failed.grade, 0.4);
  assert.equal(failed.outcomeSource, "audit");

  const unknown = byId.get(106)!;
  assert.equal(unknown.lifecycleStage, "unknown");
  assert.equal(unknown.status, "finished");
  assert.equal(unknown.grade, null);
  assert.equal(unknown.auditsUnavailable, true);

  assertNoPrivateFields(squads);
});

test("fetchEnrichedSquadsFromIntra falls back cleanly when audits are unavailable", async () => {
  resetSquadsCacheForTesting();
  resetProjectOutcomesCacheForTesting();

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as { query?: string };
    const query = body.query || "";

    if (query.includes("query GetProjectSquads") && query.includes("audits(")) {
      return Response.json({
        errors: [{ message: "field 'audits' not found in type: 'group'" }],
      });
    }

    if (query.includes("query GetProjectSquads")) {
      return Response.json({
        data: {
          group: [
            {
              id: 201,
              status: "audit",
              createdAt: "2026-08-10T10:00:00Z",
              captainLogin: "capA",
              path: "/oujda/module/forum",
              object: { id: 601, name: "forum" },
              members: [{ userLogin: "capA" }],
            },
          ],
        },
      });
    }

    return Response.json({ data: {} });
  }) as typeof fetch;

  const squads = await fetchEnrichedSquadsFromIntra({
    intraJwt: "fake-jwt",
    intraDomain: "https://intra.test",
    fetchImpl: mockFetch,
    skipDbFallback: true,
    useOutcomesCache: true,
  });

  assert.equal(squads.length, 1);
  assert.equal(squads[0]?.lifecycleStage, "submitted");
  assert.equal(squads[0]?.auditsUnavailable, true);
  assert.equal(squads[0]?.auditsTotal, 0);
  assert.match(squads[0]?.upstreamWarning ?? "", /Auditor details/);
});

test("fetchEnrichedSquadsFromIntra throws UNAUTHORIZED when Zone 01 rejects token", async () => {
  resetSquadsCacheForTesting();
  resetProjectOutcomesCacheForTesting();

  const mockFetch = (async () => new Response("Unauthorized", { status: 401 })) as typeof fetch;

  await assert.rejects(
    () =>
      fetchEnrichedSquadsFromIntra({
        intraJwt: "expired-jwt",
        intraDomain: "https://intra.test",
        fetchImpl: mockFetch,
        skipDbFallback: true,
      }),
    (err: { code?: string }) => err.code === "UNAUTHORIZED"
  );
});

test("fetchEnrichedSquadsFromIntra parses stringified attrs, deduplicates members, and flags restricted empty audits", async () => {
  resetSquadsCacheForTesting();
  resetProjectOutcomesCacheForTesting();

  seedProjectOutcomesCacheForTesting({
    outcomes: [
      {
        userLogin: "otherCap",
        userId: 703,
        path: "/oujda/module/forum",
        objectName: "forum",
        grade: 1.1,
        isDone: true,
        outcome: "validated",
        source: "latest_progress",
        syncedAt: "2026-08-10T12:00:00Z",
      },
    ],
  });

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as { query?: string };
    const query = body.query || "";

    if (query.includes("query GetProjectSquads")) {
      return Response.json({
        data: {
          group: [
            {
              id: 301,
              status: "working",
              createdAt: "2026-08-12T10:00:00Z",
              captainLogin: "cap1",
              path: "/oujda/module/make-your-game",
              object: { id: 701, name: "make-your-game", attrs: '{"groupMax":2,"language":"js"}' },
              members: [
                { userLogin: "cap1", accepted: true },
                { userLogin: "CAP1", accepted: true },
              ],
              audits: [],
            },
            {
              id: 302,
              status: "working",
              createdAt: "2026-08-11T10:00:00Z",
              captainLogin: "cap2",
              path: "/oujda/module/real-time-forum",
              object: { id: 702, name: "Real-time Forum", attrs: null },
              members: [
                { userLogin: "cap2", accepted: true },
                { userLogin: "peer2", accepted: true },
                { userLogin: "PEER2", accepted: true },
              ],
              audits: [],
            },
            {
              id: 303,
              status: "finished",
              createdAt: "2026-08-10T10:00:00Z",
              captainLogin: "otherCap",
              path: "/oujda/module/forum",
              object: { id: 703, name: "forum", attrs: { groupMax: 3 } },
              members: [{ userLogin: "otherCap", accepted: true }],
              audits: [],
            },
            {
              id: 304,
              status: "audit",
              createdAt: "2026-08-09T10:00:00Z",
              captainLogin: "viewer",
              path: "/oujda/module/lem-in",
              object: { id: 704, name: "lem-in", attrs: { groupMax: 2 } },
              members: [{ userLogin: "viewer", accepted: true }],
              audits: [],
            },
          ],
        },
      });
    }

    return Response.json({ data: {} });
  }) as typeof fetch;

  const squads = await fetchEnrichedSquadsFromIntra({
    intraJwt: "fake-jwt",
    viewerLogin: "viewer",
    intraDomain: "https://intra.test",
    fetchImpl: mockFetch,
    skipDbFallback: true,
    useOutcomesCache: true,
  });

  const byId = new Map(squads.map((s) => [s.id, s]));

  const openFromJsonAttrs = byId.get(301)!;
  assert.equal(openFromJsonAttrs.maxMembers, 2);
  assert.equal(openFromJsonAttrs.members.length, 1);
  assert.equal(openFromJsonAttrs.language, "JavaScript");
  assert.equal(openFromJsonAttrs.auditsUnavailable, false);

  const fullFromFallback = byId.get(302)!;
  assert.equal(fullFromFallback.maxMembers, 2);
  assert.equal(fullFromFallback.members.length, 2);

  const otherFinishedRestricted = byId.get(303)!;
  assert.equal(otherFinishedRestricted.lifecycleStage, "validated");
  assert.equal(otherFinishedRestricted.viewerIsMember, false);
  assert.equal(otherFinishedRestricted.auditsUnavailable, true);

  const ownSubmittedEmpty = byId.get(304)!;
  assert.equal(ownSubmittedEmpty.lifecycleStage, "submitted");
  assert.equal(ownSubmittedEmpty.viewerIsMember, true);
  assert.equal(ownSubmittedEmpty.auditsUnavailable, false);
});

test("fetchEnrichedSquadsFromIntra fetches finished squads, uses cached auditors, and keeps uncached finished honest", async () => {
  resetSquadsCacheForTesting();
  resetProjectOutcomesCacheForTesting();

  seedProjectOutcomesCacheForTesting({
    audits: [
      {
        auditId: 888,
        groupId: 401,
        path: "/oujda/module/forum",
        auditorLogin: "cachedAud",
        grade: 1.5,
        endAt: "2026-08-02T10:00:00Z",
        syncedAt: "2026-08-02T12:00:00Z",
      },
    ],
  });

  let sawUnquotedFinishedEnum = false;
  let sawBlockedPeerProgress = false;

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as { query?: string };
    const query = body.query || "";

    if (query.includes("SquadsLatestProgress") || query.includes("SquadsFallbackProgress")) {
      sawBlockedPeerProgress = true;
    }

    if (query.includes("query GetProjectSquads")) {
      return Response.json({ data: { group: [] } });
    }

    if (query.includes("query GetFinishedProjectSquads")) {
      sawUnquotedFinishedEnum = query.includes("status: { _eq: finished }");
      return Response.json({
        data: {
          finishedGroups: [
            {
              id: 401,
              status: "finished",
              createdAt: "2026-08-01T10:00:00Z",
              captainLogin: "Winner",
              path: "/oujda/module/forum",
              object: { id: 801, name: "forum", attrs: { groupMax: 3 } },
              members: [{ userLogin: "Winner", accepted: true }],
              audits: [],
            },
            {
              id: 402,
              status: "finished",
              createdAt: "2026-08-01T09:00:00Z",
              captainLogin: "Mystery",
              path: "/oujda/module/net-cat",
              object: { id: 802, name: "net-cat", attrs: { groupMax: 2 } },
              members: [{ userLogin: "Mystery", accepted: true }],
              audits: [],
            },
          ],
        },
      });
    }

    return Response.json({ data: {} });
  }) as typeof fetch;

  const squads = await fetchEnrichedSquadsFromIntra({
    intraJwt: "fake-jwt",
    viewerLogin: "viewer",
    intraDomain: "https://intra.test",
    fetchImpl: mockFetch,
    skipDbFallback: true,
    useOutcomesCache: true,
  });

  assert.equal(sawUnquotedFinishedEnum, true);
  assert.equal(sawBlockedPeerProgress, false);
  assert.equal(squads.length, 2);

  const byId = new Map(squads.map((s) => [s.id, s]));
  const cachedSquad = byId.get(401)!;
  assert.equal(cachedSquad.lifecycleStage, "validated");
  assert.equal(cachedSquad.status, "finished");
  assert.equal(cachedSquad.auditsFromCache, true);
  assert.equal(cachedSquad.auditsUnavailable, false);
  assert.equal(cachedSquad.auditors[0]?.login, "cachedaud");
  assert.equal(cachedSquad.auditors[0]?.grade, 1.5);

  const uncachedSquad = byId.get(402)!;
  assert.equal(uncachedSquad.lifecycleStage, "unknown");
  assert.equal(uncachedSquad.status, "finished");
  assert.equal(uncachedSquad.auditsFromCache, false);
  assert.equal(uncachedSquad.auditsUnavailable, true);
});

test("fetchEnrichedSquadsFromIntra resolves 0-shell maxMembers=2 and Shell category, retries without startedWorkingAt, and leaves unknown max null", async () => {
  resetSquadsCacheForTesting();
  resetProjectOutcomesCacheForTesting();

  let sawStartedWorkingAt = false;
  let retriedWithoutStarted = false;

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as { query?: string };
    const query = body.query || "";

    if (query.includes("query GetProjectSquads")) {
      if (query.includes("startedWorkingAt")) {
        sawStartedWorkingAt = true;
        return Response.json({
          errors: [{ message: "field 'startedWorkingAt' not found in type: 'group'" }],
        });
      }
      retriedWithoutStarted = true;
      return Response.json({
        data: {
          group: [
            {
              id: 501,
              status: "setup",
              createdAt: "2026-08-12T10:00:00Z",
              captainLogin: "hamza",
              path: "/oujda/module/0-shell",
              object: { id: 3364, name: "0-shell", attrs: null },
              members: [
                { userLogin: "hamza", accepted: true },
                { userLogin: "HAMZA", accepted: true },
              ],
              audits: [],
            },
            {
              id: 502,
              status: "setup",
              createdAt: "2026-08-11T10:00:00Z",
              captainLogin: "omar",
              path: "/oujda/module/0-shell/",
              object: { id: 3364, name: "0-shell", attrs: null },
              members: [
                { userLogin: "omar", accepted: true },
                { userLogin: "ali", accepted: true },
              ],
              audits: [],
            },
            {
              id: 503,
              status: "working",
              createdAt: "2026-08-10T10:00:00Z",
              captainLogin: "sara",
              path: "/oujda/module/0-shell",
              object: { id: 3364, name: "0-shell", attrs: null },
              members: [{ userLogin: "sara", accepted: true }],
              audits: [],
            },
            {
              id: 504,
              status: "setup",
              createdAt: "2026-08-09T10:00:00Z",
              captainLogin: "youssef",
              path: "/oujda/module/brand-new-mystery-project",
              object: { id: 9999, name: "brand-new-mystery-project", attrs: null },
              members: [{ userLogin: "youssef", accepted: true }],
              audits: [],
            },
          ],
        },
      });
    }

    if (query.includes("query GetAuthoritativeProjectObjects")) {
      return Response.json({
        data: {
          object: [
            {
              id: 101104,
              name: "brand-new-mystery-project",
              attrs: {
                groupMax: 3,
                language: "go",
                subject: "/api/content/root/01-edu_module/content/brand-new-mystery-project/README.md",
              },
            },
          ],
        },
      });
    }

    return Response.json({ data: {} });
  }) as typeof fetch;

  const squads = await fetchEnrichedSquadsFromIntra({
    intraJwt: "fake-jwt",
    viewerLogin: "viewer",
    intraDomain: "https://intra.test",
    fetchImpl: mockFetch,
    skipDbFallback: true,
    useOutcomesCache: false,
  });

  assert.equal(sawStartedWorkingAt, true);
  assert.equal(retriedWithoutStarted, true);

  const byId = new Map(squads.map((s) => [s.id, s]));

  const oneMemberSetup = byId.get(501)!;
  assert.equal(oneMemberSetup.maxMembers, 2);
  assert.equal(oneMemberSetup.members.length, 1);
  assert.equal(oneMemberSetup.language, "Shell");
  assert.equal(oneMemberSetup.groupStatus, "setup");

  const twoMemberSetup = byId.get(502)!;
  assert.equal(twoMemberSetup.maxMembers, 2);
  assert.equal(twoMemberSetup.members.length, 2);
  assert.equal(twoMemberSetup.language, "Shell");
  assert.equal(twoMemberSetup.groupStatus, "setup");

  const oneMemberWorking = byId.get(503)!;
  assert.equal(oneMemberWorking.maxMembers, 2);
  assert.equal(oneMemberWorking.members.length, 1);
  assert.equal(oneMemberWorking.groupStatus, "working");

  const authoritativeRecovered = byId.get(504)!;
  assert.equal(authoritativeRecovered.maxMembers, 3);
  assert.equal(authoritativeRecovered.language, "Golang");
  assert.equal(authoritativeRecovered.members.length, 1);
});

