import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  fetchZone01ContentMarkdown,
  getProjectsSourceConfig,
  resetProjectsSourceStateForTesting,
  updateProjectsSourceConfig,
} from "../lib/projects-source.js";
import {
  extractProjectAttrsMetadata,
  fetchProjectDetailFromIntra,
  fetchProjectsDirectoryFromIntra,
  pickAuthoritativeProjectObject,
} from "../lib/projects-graphql.js";
import { registerProjectsHttpRoutes } from "./projects.js";

test("pickAuthoritativeProjectObject prefers row with non-empty attrs.subject over legacy rows", () => {
  const legacy3364 = {
    id: 3364,
    name: "real-time-forum-typing-in-progress",
    attrs: null,
  };
  const legacy3345 = {
    id: 3345,
    name: "real-time-forum-typing-in-progress",
    attrs: { subject: "   " },
  };
  const authoritative101104 = {
    id: 101104,
    name: "real-time-forum-typing-in-progress",
    attrs: {
      subject:
        "/api/content/root/01-edu_module/content/real-time-forum-typing-in-progress/README.md",
      language: "JavaScript",
      requiredAuditRatio: 0.5,
      validations: [
        {
          form: "/api/content/root/01-edu_module/content/real-time-forum-typing-in-progress/audit/README.md",
          delay: 7200,
          preQuestions: ["Did everyone contribute?"],
          postQuestions: ["Rate code quality."],
        },
      ],
    },
  };

  const picked = pickAuthoritativeProjectObject([legacy3364, legacy3345, authoritative101104]);
  assert.equal(picked?.id, 101104);

  const higherIdWithoutSubject = {
    id: 999999,
    name: "real-time-forum-typing-in-progress",
    attrs: { language: "JavaScript" },
  };
  assert.equal(
    pickAuthoritativeProjectObject([higherIdWithoutSubject, authoritative101104])?.id,
    101104
  );

  const meta = extractProjectAttrsMetadata(authoritative101104.attrs);
  assert.equal(meta.language, "JavaScript");
  assert.equal(meta.requiredAuditRatio, 0.5);
  assert.equal(meta.auditDelaySeconds, 7200);
  assert.deepEqual(meta.preQuestions, ["Did everyone contribute?"]);
  assert.deepEqual(meta.postQuestions, ["Rate code quality."]);
});

test("fetchZone01ContentMarkdown enforces /api/content/, sends no-store, retries anonymously on 401, and never calls GitHub", async () => {
  const cfg = await getProjectsSourceConfig();
  assert.equal(cfg.isDefaultPlaceholder, false);
  assert.equal(cfg.hasGithubToken, false);
  assert.equal((await updateProjectsSourceConfig("https://github.com/a/b")).ok, false);

  const blocked = await fetchZone01ContentMarkdown({
    slug: "forum",
    contentPath: "https://raw.githubusercontent.com/01-edu/public/README.md",
    fetchImpl: (async () => {
      throw new Error("Should never fetch external host");
    }) as typeof fetch,
  });
  assert.equal(blocked.found, false);
  assert.match(blocked.error ?? "", /Refused/i);

  const seenCalls: Array<{ url: string; auth: string | null; cache?: RequestCache }> = [];
  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = new Headers(init?.headers);
    const auth = headers.get("authorization");
    seenCalls.push({ url, auth, cache: init?.cache });
    if (auth) {
      return new Response("Unauthorized", { status: 401, statusText: "Unauthorized" });
    }
    return new Response("# Real-Time Forum\n\nContent from Zone01.", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }) as typeof fetch;

  const okRes = await fetchZone01ContentMarkdown({
    slug: "real-time-forum-typing-in-progress",
    contentPath:
      "/api/content/root/01-edu_module/content/real-time-forum-typing-in-progress/README.md",
    intraJwt: "stale.intra.jwt",
    fetchImpl: mockFetch,
  });

  assert.equal(okRes.found, true);
  assert.equal(okRes.httpStatus, 200);
  assert.equal(okRes.contentType, "text/plain; charset=utf-8");
  assert.match(okRes.content ?? "", /Content from Zone01/);
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].cache, "no-store");
  assert.equal(seenCalls[1].auth, null);
  assert.ok(seenCalls[0].url.startsWith("https://learn.zone01oujda.ma/api/content/"));
});

test("fetchProjectsDirectoryFromIntra & fetchProjectDetailFromIntra load authoritative subject and audit from Zone01", async () => {
  const seenUrls: string[] = [];
  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    seenUrls.push(url);

    if (url.includes("/api/content/") && url.endsWith("/audit/README.md")) {
      return new Response("# Audit\n\nCheck typing indicator.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.includes("/api/content/") && url.endsWith("/README.md")) {
      return new Response("# Real-Time Forum\n\nBuild with WebSockets.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("ProjectsDirectoryCore")) {
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 42, login: "abouzerd" }],
            enrollments: [
              {
                eventId: 41,
                level: 10,
                event: {
                  id: 41,
                  path: "/oujda/module",
                  endAt: null,
                  object: { id: 1, name: "Module", type: "module" },
                },
              },
            ],
            projects: [
              {
                id: 3364,
                name: "real-time-forum-typing-in-progress",
                type: "project",
                attrs: null,
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
              },
              {
                id: 101104,
                name: "real-time-forum-typing-in-progress",
                type: "project",
                attrs: {
                  subject:
                    "/api/content/root/01-edu_module/content/real-time-forum-typing-in-progress/README.md",
                  language: "JavaScript",
                  requiredAuditRatio: 0.5,
                },
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (
      bodyText.includes("ProjectTargetedObjectLookup") ||
      bodyText.includes("ProjectObjectLookup")
    ) {
      assert.ok(bodyText.includes("limit: 40"));
      assert.ok(bodyText.includes("_ilike"));
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 42, login: "abouzerd" }],
            projects: [
              {
                id: 3364,
                name: "real-time-forum-typing-in-progress",
                type: "project",
                attrs: null,
              },
              {
                id: 101104,
                name: "real-time-forum-typing-in-progress",
                type: "project",
                attrs: {
                  subject:
                    "/api/content/root/01-edu_module/content/real-time-forum-typing-in-progress/README.md",
                  language: "JavaScript",
                  requiredAuditRatio: 0.5,
                  validations: [
                    {
                      form: "/api/content/root/01-edu_module/content/real-time-forum-typing-in-progress/audit/README.md",
                      delay: 7200,
                      preQuestions: ["Ready?"],
                      postQuestions: ["Thoughts?"],
                    },
                  ],
                },
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  }) as typeof fetch;

  const dirRes = await fetchProjectsDirectoryFromIntra({
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });
  assert.equal(dirRes.ok, true);
  if (dirRes.ok) {
    assert.equal(dirRes.data.projects.length, 1);
    assert.equal(dirRes.data.projects[0].objectId, 101104);
  }

  const detailRes = await fetchProjectDetailFromIntra({
    slug: "real-time-forum-typing-in-progress",
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });
  assert.equal(detailRes.ok, true);
  if (detailRes.ok) {
    assert.equal(detailRes.data.objectId, 101104);
    assert.equal(detailRes.data.subject.found, true);
    assert.equal(detailRes.data.audit?.found, true);
    assert.equal(detailRes.data.metadata?.language, "JavaScript");
    assert.equal(detailRes.data.metadata?.requiredAuditRatio, 0.5);
    assert.equal(detailRes.data.metadata?.auditDelaySeconds, 7200);
    assert.deepEqual(detailRes.data.metadata?.preQuestions, ["Ready?"]);
    assert.deepEqual(detailRes.data.metadata?.postQuestions, ["Thoughts?"]);
  }

  assert.equal(
    seenUrls.some((u) => u.includes("github")),
    false
  );
});

test("Projects HTTP endpoints enforce auth and admin/owner gating on /api/projects/config", async () => {
  const app = new Hono<{ Bindings: HttpBindings }>();

  registerProjectsHttpRoutes(app, {
    verifyAuth: async (header) => {
      if (header === "Bearer admin-token") return { login: "adminuser" };
      if (header === "Bearer student-token") return { login: "studentuser" };
      return null;
    },
    checkAdmin: async (login) => login === "adminuser",
    fetchProjectsDirectory: async ({ canManageConfig }) => ({
      ok: true,
      data: {
        ok: true,
        login: "studentuser",
        programmes: [],
        projects: [],
        sourceConfigured: true,
        canManageConfig,
        fetchedAt: new Date().toISOString(),
      },
    }),
  });

  const unauthRes = await app.request("/api/projects");
  assert.equal(unauthRes.status, 401);

  const studentConfigRes = await app.request("/api/projects/config", {
    headers: { authorization: "Bearer student-token" },
  });
  assert.equal(studentConfigRes.status, 403);

  const adminConfigRes = await app.request("/api/projects/config", {
    headers: { authorization: "Bearer admin-token" },
  });
  assert.equal(adminConfigRes.status, 200);
});

test("fetchZone01ContentMarkdown caches responses, supports 304 revalidation, and honors forceRefresh", async () => {
  resetProjectsSourceStateForTesting();
  const path = "/api/content/root/01-edu_module/content/cache-check-project/README.md";
  const seen: Array<{ ifNoneMatch: string | null; ifModifiedSince: string | null }> = [];
  let responseMode: "200" | "304" = "200";

  const mockFetch: typeof fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({
      ifNoneMatch: headers.get("if-none-match"),
      ifModifiedSince: headers.get("if-modified-since"),
    });
    if (responseMode === "304") {
      return new Response(null, { status: 304 });
    }
    return new Response("# Cached Subject\n\nFast path.", {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        etag: '"etag-v1"',
        "last-modified": "Mon, 01 Jan 2026 00:00:00 GMT",
      },
    });
  }) as typeof fetch;

  const first = await fetchZone01ContentMarkdown({
    slug: "cache-check-project",
    contentPath: path,
    useCache: true,
    fetchImpl: mockFetch,
  });
  assert.equal(first.found, true);
  assert.equal(first.cached, false);
  assert.equal(seen.length, 1);

  const second = await fetchZone01ContentMarkdown({
    slug: "cache-check-project",
    contentPath: path,
    useCache: true,
    fetchImpl: mockFetch,
  });
  assert.equal(second.found, true);
  assert.equal(second.cached, true);
  assert.equal(seen.length, 1);

  responseMode = "304";
  const refreshed = await fetchZone01ContentMarkdown({
    slug: "cache-check-project",
    contentPath: path,
    forceRefresh: true,
    useCache: true,
    fetchImpl: mockFetch,
  });
  assert.equal(refreshed.found, true);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].ifNoneMatch, '"etag-v1"');
  assert.equal(seen[1].ifModifiedSince, null);
  assert.match(refreshed.content ?? "", /Fast path/);

  resetProjectsSourceStateForTesting();
});

test("extractProjectAttrsMetadata and pickAuthoritativeProjectObject handle later validations and attrs.audit", () => {
  const withoutAudit = {
    id: 200000,
    name: "groupie-tracker",
    attrs: {
      subject: "/api/content/root/01-edu_module/content/groupie-tracker/README.md",
    },
  };
  const withAudit = {
    id: 150000,
    name: "groupie-tracker",
    attrs: {
      subject: "/api/content/root/01-edu_module/content/groupie-tracker/README.md",
      validations: [
        { delay: 3600 },
        {
          form: "/api/content/root/01-edu_module/content/groupie-tracker/audit/README.md",
          delay: 5400,
          preQuestions: ["Ready for audit?"],
          postQuestions: ["Final notes?"],
        },
      ],
    },
  };

  assert.equal(pickAuthoritativeProjectObject([withoutAudit, withAudit])?.id, 150000);
  const meta = extractProjectAttrsMetadata(withAudit.attrs);
  assert.equal(
    meta.auditPath,
    "/api/content/root/01-edu_module/content/groupie-tracker/audit/README.md"
  );
  assert.equal(meta.auditDelaySeconds, 5400);
  assert.deepEqual(meta.preQuestions, ["Ready for audit?"]);
  assert.deepEqual(meta.postQuestions, ["Final notes?"]);

  const attrsAuditMeta = extractProjectAttrsMetadata({
    subject: "/api/content/root/01-edu_module/content/lem-in/README.md",
    audit: "/api/content/root/01-edu_module/content/lem-in/audit/README.md",
  });
  assert.equal(
    attrsAuditMeta.auditPath,
    "/api/content/root/01-edu_module/content/lem-in/audit/README.md"
  );
});

test("fetchProjectDetailFromIntra falls back to sibling audit/README.md from same Zone01 content source when auditPath is missing", async () => {
  const seenUrls: string[] = [];
  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    seenUrls.push(url);

    if (url.endsWith("/content/fallback-audit-proj/audit/README.md")) {
      return new Response("# Audit\n\nVerify all functional checks.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (
      url.endsWith("/content/fallback-audit-proj/README.md") ||
      url.endsWith("/content/no-audit-proj/README.md")
    ) {
      return new Response("# Project\n\nSubject body.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.endsWith("/content/broken-audit-proj/audit/README.md")) {
      return new Response("# Recovered Audit\n\nFound via sibling path.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.endsWith("/content/broken-audit-proj/README.md")) {
      return new Response("# Broken Audit Proj\n\nSubject body.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    if (url.includes("/api/content/")) {
      return new Response("Not Found", { status: 404, statusText: "Not Found" });
    }

    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("ProjectTargetedObjectLookup")) {
      const isNoAudit = bodyText.includes("no%audit%proj");
      const isBrokenAudit = bodyText.includes("broken%audit%proj");
      const slug = isNoAudit
        ? "no-audit-proj"
        : isBrokenAudit
          ? "broken-audit-proj"
          : "fallback-audit-proj";
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 7, login: "abouzerd" }],
            projects: [
              {
                id: isNoAudit ? 9002 : isBrokenAudit ? 9003 : 9001,
                name: slug,
                type: "project",
                attrs: {
                  subject: `/api/content/root/01-edu_module/content/${slug}/README.md`,
                  ...(isBrokenAudit
                    ? {
                        validations: [
                          {
                            form: `/api/content/root/01-edu_module/content/${slug}/missing-audit.md`,
                          },
                        ],
                      }
                    : {}),
                },
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  }) as typeof fetch;

  const foundAudit = await fetchProjectDetailFromIntra({
    slug: "fallback-audit-proj",
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });
  assert.equal(foundAudit.ok, true);
  if (foundAudit.ok) {
    assert.equal(foundAudit.data.audit?.found, true);
    assert.match(foundAudit.data.audit?.content ?? "", /Verify all functional checks/);
    assert.equal(
      foundAudit.data.metadata?.auditPath,
      "/api/content/root/01-edu_module/content/fallback-audit-proj/audit/README.md"
    );
  }

  const missingAudit = await fetchProjectDetailFromIntra({
    slug: "no-audit-proj",
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });
  assert.equal(missingAudit.ok, true);
  if (missingAudit.ok) {
    assert.equal(missingAudit.data.subject.found, true);
    assert.equal(missingAudit.data.audit, null);
    assert.equal(missingAudit.data.metadata?.auditPath, null);
  }

  const recoveredAudit = await fetchProjectDetailFromIntra({
    slug: "broken-audit-proj",
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });
  assert.equal(recoveredAudit.ok, true);
  if (recoveredAudit.ok) {
    assert.equal(recoveredAudit.data.audit?.found, true);
    assert.match(recoveredAudit.data.audit?.content ?? "", /Found via sibling path/);
    assert.equal(
      recoveredAudit.data.metadata?.auditPath,
      "/api/content/root/01-edu_module/content/broken-audit-proj/audit/README.md"
    );
  }

  assert.equal(
    seenUrls.some((u) => u.includes("github")),
    false
  );
});

test("fetchProjectDetailFromIntra preserves peers and auditors when profile enrichment fails", async () => {
  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/content/")) {
      return new Response("# Forum\n\nSubject.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("ProjectTargetedObjectLookup")) {
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 10, login: "abouzerd" }],
            projects: [
              {
                id: 500,
                name: "peers-test-proj",
                type: "project",
                attrs: {
                  subject: "/api/content/root/01-edu_module/content/peers-test-proj/README.md",
                },
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectDetailStudentAndPeers")) {
      return new Response(
        JSON.stringify({
          data: {
            attempts: [{ id: 1, grade: null, isDone: false, updatedAt: "2026-12-20T00:00:00Z" }],
            myGroup: [
              {
                id: 77,
                captainLogin: "abouzerd",
                status: "audit",
                members: [{ userLogin: "abouzerd", accepted: true }],
                audits: [
                  {
                    id: 901,
                    auditorLogin: "auditor1",
                    grade: null,
                    createdAt: "2026-12-21T00:00:00Z",
                    endAt: "2026-12-30T00:00:00Z",
                  },
                ],
              },
            ],
            xpTx: [],
            completedProgress: [
              { userLogin: "peer_done", grade: 1.2, updatedAt: "2026-12-18T00:00:00Z" },
            ],
            workingProgress: [
              { userLogin: "peer_wip", grade: null, updatedAt: "2026-12-22T00:00:00Z" },
            ],
            activePeerGroups: [],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectPeerPublicView") || bodyText.includes("ProjectPeerEventUsers")) {
      return new Response("Internal Server Error", { status: 500 });
    }

    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  }) as typeof fetch;

  const res = await fetchProjectDetailFromIntra({
    slug: "peers-test-proj",
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.auditors.length, 1);
    assert.equal(res.data.auditors[0].auditorLogin, "auditor1");
    assert.equal(res.data.peers.completed.length, 1);
    assert.equal(res.data.peers.completed[0].login, "peer_done");
    assert.equal(res.data.peers.working.length, 1);
    assert.equal(res.data.peers.working[0].login, "peer_wip");
  }
});

test("student project read route falls back to valid session cookie while /api/projects/config rejects invalid Bearer", async () => {
  const payloadB64 = Buffer.from(
    JSON.stringify({ sub: "42", login: "studentuser", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  const validCookieJwt = `eyJhbGciOiJIUzI1NiJ9.${payloadB64}.sig`;

  const app = new Hono<{ Bindings: HttpBindings }>();
  registerProjectsHttpRoutes(app, {
    verifyAuth: async (header) => {
      if (header === `Bearer ${validCookieJwt}`) return { login: "studentuser" };
      return null;
    },
    checkAdmin: async () => false,
    fetchProjectsDirectory: async ({ intraJwt, knownLogin }) => ({
      ok: true,
      data: {
        ok: true,
        login: knownLogin ?? "",
        programmes: [],
        projects: [],
        sourceConfigured: true,
        canManageConfig: false,
        fetchedAt: intraJwt,
      },
    }),
  });

  const projectsRes = await app.request("/api/projects", {
    headers: {
      authorization: "Bearer stale-token",
      cookie: `nexus_session=${validCookieJwt}`,
    },
  });
  assert.equal(projectsRes.status, 200);
  const projectsBody = (await projectsRes.json()) as { login: string; fetchedAt: string };
  assert.equal(projectsBody.login, "studentuser");
  assert.equal(projectsBody.fetchedAt, validCookieJwt);

  const configRes = await app.request("/api/projects/config", {
    headers: {
      authorization: "Bearer stale-token",
      cookie: `nexus_session=${validCookieJwt}`,
    },
  });
  assert.equal(configRes.status, 401);
});

test("fetchProjectDetailFromIntra queries all duplicate objectIds via _in so real group, auditors, and peers are returned", async () => {
  const seenObjectIdsVars: number[][] = [];
  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/content/")) {
      return new Response("# 0 Shell\n\nBuild a Unix shell.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const parsed = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const query = String(parsed.query || "");
    const variables = (parsed.variables || {}) as Record<string, unknown>;

    if (query.includes("ProjectTargetedObjectLookup")) {
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 7, login: "abouzerd" }],
            projects: [
              { id: 3364, name: "0-shell", type: "project", attrs: null },
              {
                id: 101104,
                name: "0-shell",
                type: "project",
                attrs: {
                  subject: "/api/content/root/01-edu_module/content/0-shell/README.md",
                  validations: [
                    { form: "/api/content/root/01-edu_module/content/0-shell/audit/README.md" },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (query.includes("ProjectDetailStudentAndPeers")) {
      assert.ok(query.includes("_in: $objectIds"));
      const ids = Array.isArray(variables.objectIds) ? (variables.objectIds as number[]) : [];
      seenObjectIdsVars.push(ids);
      const hasLegacy3364 = ids.includes(3364);
      return new Response(
        JSON.stringify({
          data: {
            attempts: [],
            myGroup: hasLegacy3364
              ? [
                  {
                    id: 555,
                    captainLogin: "abouzerd",
                    status: "setup",
                    members: [
                      { userLogin: "msarar", accepted: true },
                      { userLogin: "abouzerd", accepted: true },
                    ],
                    audits: [],
                  },
                ]
              : [],
            xpTx: [],
            completedProgress: hasLegacy3364
              ? [{ userLogin: "melgamous", grade: 1.2, updatedAt: "2026-08-21T00:00:00Z" }]
              : [],
            workingProgress: hasLegacy3364
              ? [{ userLogin: "mbenboua", grade: null, updatedAt: "2026-08-20T00:00:00Z" }]
              : [],
            activePeerGroups: hasLegacy3364
              ? [{ status: "setup", captainLogin: "herrabba", members: [{ userLogin: "herrabba" }] }]
              : [],
          },
        }),
        { status: 200 }
      );
    }

    if (query.includes("ProjectDetailLatestProgressById")) {
      assert.ok(query.includes("_in: $objectIds"));
      return new Response(JSON.stringify({ data: { latest_progress: [] } }), { status: 200 });
    }

    if (query.includes("ProjectPeerPublicView")) {
      return new Response(JSON.stringify({ data: { user_public_view: [] } }), { status: 200 });
    }

    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  }) as typeof fetch;

  const res = await fetchProjectDetailFromIntra({
    slug: "0-shell",
    intraJwt: "fake.intra.jwt",
    canManageConfig: false,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(seenObjectIdsVars.length, 1);
  assert.deepEqual([...seenObjectIdsVars[0]].sort((a, b) => a - b), [3364, 101104]);
  if (res.ok) {
    assert.equal(res.data.hasStartedOrSubmitted, true);
    assert.equal(res.data.group?.captainLogin, "abouzerd");
    assert.equal(res.data.group?.members.length, 2);
    assert.equal(res.data.peers.completed.length, 1);
    assert.equal(res.data.peers.working.length, 2);
  }
});



