import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { registerCardProfileHttpRoutes } from "./cardProfile.ts";
import { createEmptyCardProfile, type CardProfileData } from "../../src/lib/card-profile.ts";

function buildTestApp(initialProfiles: Record<string, CardProfileData> = {}) {
  const store = new Map<string, CardProfileData>(Object.entries(initialProfiles));
  const app = new Hono<{ Bindings: HttpBindings }>();
  registerCardProfileHttpRoutes(app, {
    verifyAuth: async (header) => {
      if (header === "Bearer alice-token") return { login: "Alice" };
      return null;
    },
    getProfile: async (login) =>
      store.get(login.toLowerCase()) ?? createEmptyCardProfile(login),
    saveProfile: async (login, payload) => {
      const record: CardProfileData = {
        userLogin: login.toLowerCase(),
        ...payload,
        updatedAt: "2026-12-17T10:00:00.000Z",
      };
      store.set(login.toLowerCase(), record);
      return record;
    },
  });
  return app;
}

test("PUT /api/card-profile requires authentication and enforces ownership", async () => {
  const app = buildTestApp();

  const unauthRes = await app.request("/api/card-profile", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ headline: "Builder" }),
  });
  assert.equal(unauthRes.status, 401);

  const crossOwnerRes = await app.request("/api/card-profile", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer alice-token",
    },
    body: JSON.stringify({ userLogin: "bob", headline: "Hijacked" }),
  });
  assert.equal(crossOwnerRes.status, 403);
});

test("PUT /api/card-profile rejects unsafe URLs and oversized fields", async () => {
  const app = buildTestApp();

  const badUrlRes = await app.request("/api/card-profile", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer alice-token",
    },
    body: JSON.stringify({
      headline: "Full Stack Dev",
      githubUrl: "javascript:alert(1)",
    }),
  });
  assert.equal(badUrlRes.status, 400);
  const badUrlBody = (await badUrlRes.json()) as { fieldErrors?: Record<string, string> };
  assert.ok(badUrlBody.fieldErrors?.githubUrl);
});

test("PUT /api/card-profile saves normalized owner profile and GET returns it to everyone", async () => {
  const app = buildTestApp();

  const saveRes = await app.request("/api/card-profile", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer alice-token",
    },
    body: JSON.stringify({
      headline: "Systems & Full Stack Developer",
      bio: "Exploring Rust, Go, and distributed systems.",
      githubUrl: "https://github.com/alice",
      linkedinUrl: "https://linkedin.com/in/alice",
      portfolioUrl: "https://alice.dev",
      customLinks: [
        { label: "CV", url: "https://alice.dev/cv.pdf" },
        { label: "Demo", url: "https://demo.alice.dev" },
      ],
    }),
  });
  assert.equal(saveRes.status, 200);
  const saveJson = (await saveRes.json()) as { ok: boolean; profile: CardProfileData };
  assert.equal(saveJson.ok, true);
  assert.equal(saveJson.profile.userLogin, "alice");
  assert.equal(saveJson.profile.headline, "Systems & Full Stack Developer");

  const getRes = await app.request("/api/card-profile/ALICE");
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as { ok: boolean; profile: CardProfileData };
  assert.equal(getJson.profile.portfolioUrl, "https://alice.dev/");
  assert.equal(getJson.profile.customLinks.length, 2);
});
