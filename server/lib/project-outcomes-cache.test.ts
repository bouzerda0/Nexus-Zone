import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveOutcomeFromProgress,
  loadCachedAuditsForGroupIds,
  loadCachedOutcomesForGroups,
  resetProjectOutcomesCacheForTesting,
  resolveOutcomeFromCache,
  syncUserProjectOutcomesAndAudits,
  upsertProjectOutcomes,
} from "./project-outcomes-cache.js";

test("syncUserProjectOutcomesAndAudits resolves userId, syncs own latest_progress and visible audits, and keeps latest_progress precedence", async () => {
  resetProjectOutcomesCacheForTesting();

  const seenQueries: string[] = [];
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as {
      query?: string;
      variables?: Record<string, unknown>;
    };
    const query = body.query || "";
    seenQueries.push(query);

    if (query.includes("ResolvePublicUserId")) {
      return Response.json({
        data: {
          user_public_view: [{ id: 77, login: "Alice" }],
        },
      });
    }

    if (query.includes("SyncOwnLatestProgress")) {
      assert.match(query, /latest_progress\(args:\s*\{\s*userId:\s*\$userId\s*\}\)/);
      assert.equal(body.variables?.userId, 77);
      return Response.json({
        data: {
          latest_progress: [
            {
              userId: 77,
              path: "/oujda/module/forum",
              grade: 1.4,
              isDone: true,
              updatedAt: "2026-08-10T10:00:00Z",
            },
            {
              userId: 77,
              path: "/oujda/module/lem-in",
              grade: 0.4,
              isDone: true,
              updatedAt: "2026-08-09T10:00:00Z",
            },
          ],
        },
      });
    }

    if (query.includes("SyncVisibleAudits")) {
      return Response.json({
        data: {
          audit: [
            {
              id: 901,
              groupId: 501,
              auditorLogin: "Bob",
              grade: 0,
              endAt: "2026-08-11T10:00:00Z",
              group: {
                id: 501,
                path: "/oujda/module/forum",
                captainLogin: "Alice",
                members: [{ userLogin: "Alice" }, { userLogin: "Charlie" }],
              },
            },
            {
              id: 902,
              groupId: 502,
              auditorLogin: "Alice",
              grade: 1.15,
              endAt: "2026-08-12T10:00:00Z",
              group: {
                id: 502,
                path: "/oujda/module/net-cat",
                captainLogin: "Dana",
                members: [{ userLogin: "Dana" }],
              },
            },
          ],
        },
      });
    }

    return Response.json({ data: {} });
  }) as typeof fetch;

  const result = await syncUserProjectOutcomesAndAudits({
    intraJwt: "fake-jwt",
    login: "Alice",
    intraDomain: "https://intra.test",
    fetchImpl: mockFetch,
    nowMs: Date.parse("2026-08-12T12:00:00Z"),
  });

  assert.equal(result.ok, true);
  assert.equal(result.throttled, false);
  assert.ok(seenQueries.some((q) => q.includes("ResolvePublicUserId")));
  assert.ok(seenQueries.some((q) => q.includes("SyncOwnLatestProgress")));
  assert.ok(seenQueries.some((q) => q.includes("SyncVisibleAudits")));

  const outcomes = await loadCachedOutcomesForGroups([
    { path: "/oujda/module/forum" },
    { path: "/oujda/module/lem-in" },
    { path: "/oujda/module/net-cat" },
  ]);

  const aliceForum = resolveOutcomeFromCache({
    memberLogins: ["alice"],
    captainLogin: "alice",
    path: "/oujda/module/forum",
    outcomes,
  });
  assert.equal(aliceForum.outcome, "validated");
  assert.equal(aliceForum.grade, 1.4);
  assert.equal(aliceForum.source, "latest_progress");

  const charlieForum = resolveOutcomeFromCache({
    memberLogins: ["charlie"],
    path: "/oujda/module/forum",
    outcomes,
  });
  assert.equal(charlieForum.outcome, "failed");
  assert.equal(charlieForum.grade, 0);
  assert.equal(charlieForum.source, "audit");

  const danaNetCat = resolveOutcomeFromCache({
    memberLogins: ["dana"],
    path: "/oujda/module/net-cat",
    outcomes,
  });
  assert.equal(danaNetCat.outcome, "validated");
  assert.equal(danaNetCat.grade, 1.15);
  assert.equal(danaNetCat.source, "audit");

  const audits = await loadCachedAuditsForGroupIds([501, 502]);
  assert.equal(audits.length, 2);
  assert.equal(audits.find((a) => a.groupId === 501)?.auditorLogin, "bob");
  assert.equal(audits.find((a) => a.groupId === 502)?.auditorLogin, "alice");

  await upsertProjectOutcomes([
    {
      userLogin: "alice",
      userId: 77,
      path: "/oujda/module/forum",
      grade: 0,
      isDone: true,
      outcome: "failed",
      source: "audit",
    },
  ]);

  const afterAuditAttempt = await loadCachedOutcomesForGroups([{ path: "/oujda/module/forum" }]);
  const preserved = resolveOutcomeFromCache({
    memberLogins: ["alice"],
    path: "/oujda/module/forum",
    outcomes: afterAuditAttempt,
  });
  assert.equal(preserved.source, "latest_progress");
  assert.equal(preserved.outcome, "validated");
  assert.equal(preserved.grade, 1.4);
});

test("deriveOutcomeFromProgress and upstream failure handling are safe", async () => {
  resetProjectOutcomesCacheForTesting();

  assert.equal(deriveOutcomeFromProgress(1, false), "validated");
  assert.equal(deriveOutcomeFromProgress(0.8, true), "failed");
  assert.equal(deriveOutcomeFromProgress(null, true), "validated");
  assert.equal(deriveOutcomeFromProgress(null, false), "pending");

  const failingFetch = (async () => new Response("Boom", { status: 500 })) as typeof fetch;
  const res = await syncUserProjectOutcomesAndAudits({
    intraJwt: "fake-jwt",
    login: "alice",
    userId: 12,
    intraDomain: "https://intra.test",
    fetchImpl: failingFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.syncedOutcomes, 0);
  assert.equal(res.syncedAudits, 0);

  const throwingFetch = (async () => {
    throw new Error("Network down");
  }) as typeof fetch;
  const res2 = await syncUserProjectOutcomesAndAudits({
    intraJwt: "fake-jwt",
    login: "alice",
    userId: 12,
    intraDomain: "https://intra.test",
    fetchImpl: throwingFetch,
  });

  assert.equal(res2.ok, true);
  assert.equal(res2.syncedOutcomes, 0);
});
