import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  fetchProjectSubject,
  getProjectsSourceConfig,
  resetProjectsSourceStateForTesting,
  updateProjectsSourceConfig,
} from "../lib/projects-source.js";
import { fetchProjectDetailFromIntra, fetchProjectsDirectoryFromIntra } from "../lib/projects-graphql.js";
import { registerProjectsHttpRoutes } from "./projects.js";

test("projects-source returns unconfigured state on placeholder and fetches with slug fallback + 24h cache", async () => {
  resetProjectsSourceStateForTesting();
  const prevTemplate = process.env.PROJECTS_GITHUB_URL_TEMPLATE;
  const prevGithubToken = process.env.GITHUB_TOKEN;
  delete process.env.PROJECTS_GITHUB_URL_TEMPLATE;
  delete process.env.GITHUB_TOKEN;

  try {
    const initialCfg = await getProjectsSourceConfig({ bypassCache: true });
    assert.equal(initialCfg.isDefaultPlaceholder, true);

    const unconfiguredSubject = await fetchProjectSubject({ slug: "lem-in" });
    assert.equal(unconfiguredSubject.configured, false);
    assert.equal(unconfiguredSubject.found, false);

    const updateInvalid = await updateProjectsSourceConfig("http://127.0.0.1/subjects/{slug}");
    assert.equal(updateInvalid.ok, false);

    const updateValid = await updateProjectsSourceConfig(
      "https://api.github.com/repos/01-edu/public/contents/subjects/{slug}/README.md"
    );
    assert.equal(updateValid.ok, true);
    process.env.GITHUB_TOKEN = "ghp_test_server_token";

    const requestedUrls: Array<{ url: string; authHeader: string | null }> = [];
    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      requestedUrls.push({
        url,
        authHeader: headers.get("authorization"),
      });

      if (url.endsWith("/real-time-forum/README.md")) {
        return new Response("# Real Time Forum\n\nBuild an interactive forum.", {
          status: 200,
          headers: { "content-type": "text/markdown" },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const fetched = await fetchProjectSubject({
      slug: "Real Time Forum",
      fetchImpl: mockFetch,
    });
    assert.equal(fetched.configured, true);
    assert.equal(fetched.found, true);
    assert.equal(fetched.matchedSlug, "real-time-forum");
    assert.equal(fetched.cached, false);
    assert.match(fetched.content ?? "", /Real Time Forum/);
    assert.equal(
      requestedUrls.some((r) => r.authHeader === "Bearer ghp_test_server_token"),
      true
    );

    const callsBeforeCacheRead = requestedUrls.length;
    const cachedHit = await fetchProjectSubject({
      slug: "Real Time Forum",
      fetchImpl: mockFetch,
    });
    assert.equal(cachedHit.cached, true);
    assert.equal(requestedUrls.length, callsBeforeCacheRead);
  } finally {
    if (prevTemplate !== undefined) process.env.PROJECTS_GITHUB_URL_TEMPLATE = prevTemplate;
    else delete process.env.PROJECTS_GITHUB_URL_TEMPLATE;
    if (prevGithubToken !== undefined) process.env.GITHUB_TOKEN = prevGithubToken;
    else delete process.env.GITHUB_TOKEN;
    resetProjectsSourceStateForTesting();
  }
});

test("fetchProjectsDirectoryFromIntra & fetchProjectDetailFromIntra normalize Hasura GraphQL responses", async () => {
  resetProjectsSourceStateForTesting();
  await updateProjectsSourceConfig(
    "https://raw.githubusercontent.com/01-edu/public/master/subjects/{slug}/README.md"
  );

  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("raw.githubusercontent.com")) {
      if (url.includes("lem-in/README.md")) {
        return new Response("# Lem-in\n\nFind optimal ant paths.", { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }

    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("ProjectsDirectoryCore")) {
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 42, login: "abouzerd" }],
            enrollments: [
              {
                eventId: 10,
                level: 7,
                event: {
                  id: 10,
                  path: "/oujda/module",
                  endAt: null,
                  object: { id: 1, name: "Module", type: "module" },
                },
              },
            ],
            projects: [
              {
                id: 101,
                name: "lem-in",
                type: "project",
                attrs: { description: "Digital ant farm solver" },
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
              },
              {
                id: 102,
                name: "go-reloaded",
                type: "project",
                attrs: null,
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (bodyText.includes("StudentLatestProgress")) {
      return new Response(
        JSON.stringify({
          data: {
            latest_progress: [
              {
                objectId: 102,
                userId: 42,
                userLogin: "abouzerd",
                grade: 1.15,
                isDone: true,
                path: "/oujda/module/go-reloaded",
                updatedAt: "2026-12-01T10:00:00Z",
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("StudentProjectProgress")) {
      return new Response(JSON.stringify({ data: { progress: [] } }), { status: 200 });
    }

    if (bodyText.includes("StudentProjectXp")) {
      return new Response(
        JSON.stringify({
          data: {
            transaction: [{ amount: 5000, objectId: 102, userId: 42, path: "/oujda/module/go-reloaded" }],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("StudentProjectGroups")) {
      return new Response(
        JSON.stringify({
          data: {
            group: [
              {
                id: 501,
                status: "audit",
                path: "/oujda/module/lem-in",
                createdAt: "2026-12-10T10:00:00Z",
                captainLogin: "abouzerd",
                object: { id: 101, name: "lem-in", type: "project" },
                audits: [{ id: 88, grade: null, endAt: "2099-01-01T00:00:00Z", closureType: null }],
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectObjectLookup")) {
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 42, login: "abouzerd" }],
            projects: [
              {
                id: 101,
                name: "lem-in",
                type: "project",
                attrs: null,
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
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
            attempts: [
              {
                id: 300,
                grade: null,
                isDone: false,
                path: "/oujda/module/lem-in",
                createdAt: "2026-12-10T10:00:00Z",
                updatedAt: "2026-12-10T12:00:00Z",
              },
            ],
            myGroup: [
              {
                id: 501,
                captainLogin: "abouzerd",
                status: "audit",
                path: "/oujda/module/lem-in",
                createdAt: "2026-12-10T10:00:00Z",
                members: [
                  { userLogin: "abouzerd", accepted: true },
                  { userLogin: "amina", accepted: true },
                ],
                audits: [
                  {
                    id: 88,
                    auditorLogin: "karim",
                    grade: null,
                    endAt: "2099-01-01T00:00:00Z",
                    createdAt: "2026-12-11T09:00:00Z",
                    closureType: null,
                  },
                ],
              },
            ],
            xpTx: [],
            completedProgress: [
              { userLogin: "salma", grade: 1.25, updatedAt: "2026-12-05T10:00:00Z" },
            ],
            workingProgress: [],
            activePeerGroups: [
              {
                status: "working",
                createdAt: "2026-12-12T08:00:00Z",
                members: [{ userLogin: "youssef" }],
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectPeerPublicView")) {
      return new Response(
        JSON.stringify({
          data: {
            user_public_view: [
              { login: "karim", firstName: "Karim", lastName: "Benali", avatarUrl: "karim_av" },
              { login: "amina", firstName: "Amina", lastName: "Z", avatarUrl: "/uploads/amina.png" },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectPeerEventUsers")) {
      return new Response(
        JSON.stringify({
          data: {
            event_user: [
              { userLogin: "salma", userName: "Salma", publicUser: { avatarUrl: "salma_av" } },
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
    canManageConfig: true,
    fetchImpl: mockFetch,
  });

  assert.equal(dirRes.ok, true);
  if (dirRes.ok) {
    assert.equal(dirRes.data.projects.length, 2);
    assert.equal(dirRes.data.projects[0].slug, "lem-in");
    assert.equal(dirRes.data.projects[0].bucket, "in_audit");
    assert.equal(dirRes.data.projects[1].slug, "go-reloaded");
    assert.equal(dirRes.data.projects[1].bucket, "completed");
    assert.equal(dirRes.data.projects[1].xpEarned, 5000);
  }

  const detailRes = await fetchProjectDetailFromIntra({
    slug: "lem-in",
    intraJwt: "fake.intra.jwt",
    canManageConfig: true,
    fetchImpl: mockFetch,
  });

  assert.equal(detailRes.ok, true);
  if (detailRes.ok) {
    assert.equal(detailRes.data.hasStartedOrSubmitted, true);
    assert.equal(detailRes.data.auditors.length, 1);
    assert.equal(detailRes.data.auditors[0].auditorLogin, "karim");
    assert.equal(detailRes.data.auditors[0].displayName, "Karim Benali");
    assert.equal(detailRes.data.auditors[0].verdict, "pending");
    assert.equal(detailRes.data.peers.completed[0].login, "salma");
    assert.equal(detailRes.data.peers.working[0].login, "youssef");
    assert.equal(detailRes.data.subject.found, true);
  }
  resetProjectsSourceStateForTesting();
});

test("Projects HTTP endpoints enforce auth and admin/owner gating on /api/projects/config", async () => {
  const app = new Hono<{ Bindings: HttpBindings }>();
  let savedTemplate = "https://raw.githubusercontent.com/01-edu/public/master/subjects/{slug}/README.md";

  registerProjectsHttpRoutes(app, {
    verifyAuth: async (header) => {
      if (header === "Bearer admin-token") return { login: "adminuser" };
      if (header === "Bearer student-token") return { login: "studentuser" };
      return null;
    },
    checkAdmin: async (login) => login === "adminuser",
    getSourceConfig: async () => ({
      template: savedTemplate,
      isDefaultPlaceholder: false,
      usingEnvFallback: false,
      hasGithubToken: false,
      updatedAt: null,
    }),
    updateSourceConfig: async (template) => {
      savedTemplate = template;
      return {
        ok: true,
        config: {
          template,
          isDefaultPlaceholder: false,
          usingEnvFallback: false,
          hasGithubToken: false,
          updatedAt: new Date().toISOString(),
        },
      };
    },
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

  const studentPutRes = await app.request("/api/projects/config", {
    method: "PUT",
    headers: {
      authorization: "Bearer student-token",
      "content-type": "application/json",
    },
    body: JSON.stringify({ template: "https://raw.githubusercontent.com/a/b/main/{slug}/README.md" }),
  });
  assert.equal(studentPutRes.status, 403);

  const adminPutRes = await app.request("/api/projects/config", {
    method: "PUT",
    headers: {
      authorization: "Bearer admin-token",
      "content-type": "application/json",
    },
    body: JSON.stringify({ template: "https://raw.githubusercontent.com/custom/repo/main/{slug}/README.md" }),
  });
  assert.equal(adminPutRes.status, 200);
  const putJson = (await adminPutRes.json()) as { ok: boolean; config: { template: string } };
  assert.equal(putJson.ok, true);
  assert.equal(putJson.config.template, "https://raw.githubusercontent.com/custom/repo/main/{slug}/README.md");

  const dirRes = await app.request("/api/projects", {
    headers: { authorization: "Bearer student-token" },
  });
  assert.equal(dirRes.status, 200);
  const dirJson = (await dirRes.json()) as { canManageConfig: boolean };
  assert.equal(dirJson.canManageConfig, false);
});

test("fetchProjectSubject reports attemptedUrl on 404 and matches readme.md / master fallbacks", async () => {
  resetProjectsSourceStateForTesting();
  await updateProjectsSourceConfig("https://github.com/01-edu/public");

  const mockFetchMissing: typeof fetch = (async () =>
    new Response("Not Found", { status: 404 })) as typeof fetch;

  const missingRes = await fetchProjectSubject({
    slug: "0-shell",
    fetchImpl: mockFetchMissing,
  });
  assert.equal(missingRes.configured, true);
  assert.equal(missingRes.found, false);
  assert.equal(
    missingRes.attemptedUrl,
    "https://raw.githubusercontent.com/01-edu/public/main/0-shell/README.md"
  );

  const mockFetchFallback: typeof fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/master/0-shell/readme.md")) {
      return new Response("# 0-Shell\n\nBuild a minimal Unix shell.", { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const foundRes = await fetchProjectSubject({
    slug: "0-shell",
    fetchImpl: mockFetchFallback,
  });
  assert.equal(foundRes.configured, true);
  assert.equal(foundRes.found, true);
  assert.equal(
    foundRes.rawUrl,
    "https://raw.githubusercontent.com/01-edu/public/master/0-shell/readme.md"
  );
  resetProjectsSourceStateForTesting();
});

test("fetchProjectDetailFromIntra matches 0-shell to '0 Shell' and populates peers via latest_progress and split fallback", async () => {
  resetProjectsSourceStateForTesting();
  await updateProjectsSourceConfig(
    "https://raw.githubusercontent.com/01-edu/public/master/subjects/{slug}/README.md"
  );

  const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("raw.githubusercontent.com")) {
      return new Response("# 0-Shell", { status: 200 });
    }

    const bodyText = typeof init?.body === "string" ? init.body : "";
    if (bodyText.includes("ProjectObjectLookup")) {
      return new Response(
        JSON.stringify({
          data: {
            me: [{ id: 42, login: "abouzerd" }],
            projects: [
              {
                id: 777,
                name: "0 Shell",
                type: "project",
                attrs: null,
                parents: [{ parentId: 1, parent: { id: 1, name: "Module", type: "module" } }],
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
          errors: [{ message: "field accepted not found in type group_user" }],
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectDetailLatestProgressById")) {
      return new Response(
        JSON.stringify({
          data: {
            latest_progress: [
              {
                objectId: 777,
                userId: 42,
                userLogin: "abouzerd",
                grade: 1.2,
                isDone: true,
                path: "/oujda/module/0-shell",
                updatedAt: "2026-12-10T10:00:00Z",
                object: { id: 777, name: "0 Shell" },
              },
              {
                objectId: 777,
                userId: 99,
                userLogin: "nadia",
                grade: 1.1,
                isDone: true,
                path: "/oujda/module/0-shell",
                updatedAt: "2026-12-09T10:00:00Z",
                object: { id: 777, name: "0 Shell" },
              },
              {
                objectId: 777,
                userId: 100,
                userLogin: "mehdi",
                grade: null,
                isDone: false,
                path: "/oujda/module/0-shell",
                updatedAt: "2026-12-11T10:00:00Z",
                object: { id: 777, name: "0 Shell" },
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (bodyText.includes("ProjectAttemptsById")) {
      return new Response(JSON.stringify({ data: { progress: [] } }), { status: 200 });
    }
    if (bodyText.includes("ProjectMyGroupById")) {
      return new Response(JSON.stringify({ data: { group: [] } }), { status: 200 });
    }
    if (bodyText.includes("ProjectXpById")) {
      return new Response(
        JSON.stringify({
          data: {
            transaction: [
              { amount: 15000, userId: 42, objectId: 777, path: "/oujda/module/0-shell", object: { id: 777, name: "0 Shell" } },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (bodyText.includes("ProjectPeerProgressById")) {
      return new Response(JSON.stringify({ data: { progress: [] } }), { status: 200 });
    }
    if (bodyText.includes("ProjectPeerGroupsById")) {
      return new Response(
        JSON.stringify({
          data: {
            group: [
              {
                status: "working",
                createdAt: "2026-12-12T10:00:00Z",
                captainLogin: "sara",
                path: "/oujda/module/0-shell",
                object: { id: 777, name: "0 Shell" },
                members: [{ userLogin: "sara" }],
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  }) as typeof fetch;

  const res = await fetchProjectDetailFromIntra({
    slug: "0-shell",
    intraJwt: "fake.intra.jwt",
    canManageConfig: true,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.objectId, 777);
    assert.equal(res.data.hasStartedOrSubmitted, true);
    assert.equal(res.data.xpEarned, 15000);
    assert.equal(res.data.peers.completed.length, 1);
    assert.equal(res.data.peers.completed[0].login, "nadia");
    assert.equal(res.data.peers.working.length, 2);
    assert.deepEqual(
      res.data.peers.working.map((p) => p.login).sort(),
      ["mehdi", "sara"]
    );
  }
  resetProjectsSourceStateForTesting();
});
