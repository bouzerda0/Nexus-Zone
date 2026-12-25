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
