import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import {
  registerAnnouncementsHttpRoutes,
  resetAnnouncementsRouteStateForTesting,
} from "./announcements.js";
import { resetAnnouncementsMemoryStateForTesting } from "../lib/discord-announcements.js";

const TEST_CHANNEL_ID = "222222222222222222";

test("Announcements REST endpoints sync, respect throttle/cooldown, and return no-store headers", async () => {
  resetAnnouncementsMemoryStateForTesting();
  resetAnnouncementsRouteStateForTesting();

  const app = new Hono<{ Bindings: HttpBindings }>();
  registerAnnouncementsHttpRoutes(app);

  const prevToken = process.env.DISCORD_BOT_TOKEN;
  const prevChannelId = process.env.DISCORD_CHANNEL_ID;
  const originalFetch = globalThis.fetch;
  process.env.DISCORD_BOT_TOKEN = "test-discord-bot-token";
  process.env.DISCORD_CHANNEL_ID = TEST_CHANNEL_ID;

  let discordCalls = 0;
  globalThis.fetch = (async () => {
    discordCalls += 1;
    return new Response(
      JSON.stringify([
        {
          id: "3001",
          content: "Older announcement",
          timestamp: "2026-12-13T10:00:00.000Z",
          author: { id: "101", username: "Zone01 #announcements" },
          attachments: [],
          embeds: [],
        },
        {
          id: "3002",
          content: "**Newest announcement** with [link](https://nexus-01.xyz)",
          timestamp: "2026-12-14T10:00:00.000Z",
          author: { id: "101", username: "Zone01 #announcements" },
          attachments: [],
          embeds: [],
        },
      ]),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    // 1. Untrusted cross-site POST origin is rejected
    const badOriginRes = await app.request("/api/announcements/sync", {
      method: "POST",
      headers: { origin: "https://evil.example.com" },
    });
    assert.equal(badOriginRes.status, 403);

    // 2. GET /api/announcements syncs and returns sorted announcements (newest first)
    const getRes1 = await app.request("/api/announcements");
    assert.equal(getRes1.status, 200);
    assert.match(getRes1.headers.get("cache-control") ?? "", /no-store/);
    const getJson1 = (await getRes1.json()) as any;
    assert.equal(getJson1.ok, true);
    assert.equal(getJson1.configured, true);
    assert.equal(getJson1.announcements.length, 2);
    assert.equal(getJson1.announcements[0].discordMessageId, "3002");
    assert.equal(getJson1.announcements[1].discordMessageId, "3001");
    assert.equal(discordCalls, 1);

    // 3. Immediate second GET within 60s uses cache (does not re-hit Discord)
    const getRes2 = await app.request("/api/announcements");
    assert.equal(getRes2.status, 200);
    assert.equal(discordCalls, 1);

    // 4. POST /api/announcements/sync forces an immediate sync
    const postRes1 = await app.request("/api/announcements/sync", {
      method: "POST",
    });
    assert.equal(postRes1.status, 200);
    const postJson1 = (await postRes1.json()) as any;
    assert.equal(postJson1.ok, true);
    assert.equal(postJson1.syncedCount, 2);
    assert.equal(discordCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevToken === undefined) {
      delete process.env.DISCORD_BOT_TOKEN;
    } else {
      process.env.DISCORD_BOT_TOKEN = prevToken;
    }
    if (prevChannelId === undefined) {
      delete process.env.DISCORD_CHANNEL_ID;
    } else {
      process.env.DISCORD_CHANNEL_ID = prevChannelId;
    }
    resetAnnouncementsMemoryStateForTesting();
  }
});

test("Announcements REST endpoint surfaces accurate 403 diagnostics without leaking the token", async () => {
  resetAnnouncementsMemoryStateForTesting();
  resetAnnouncementsRouteStateForTesting();

  const app = new Hono<{ Bindings: HttpBindings }>();
  registerAnnouncementsHttpRoutes(app);

  const prevToken = process.env.DISCORD_BOT_TOKEN;
  const prevChannelId = process.env.DISCORD_CHANNEL_ID;
  const originalFetch = globalThis.fetch;
  const testToken = "test-discord-bot-token";
  process.env.DISCORD_BOT_TOKEN = testToken;
  process.env.DISCORD_CHANNEL_ID = TEST_CHANNEL_ID;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ code: 50013, message: "Missing Permissions" }),
      { status: 403, headers: { "content-type": "application/json" } }
    )) as typeof fetch;

  try {
    const res = await app.request("/api/announcements/sync", { method: "POST" });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.match(body.syncWarning, /Read Message History/);
    assert.equal(JSON.stringify(body).includes(testToken), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevToken === undefined) {
      delete process.env.DISCORD_BOT_TOKEN;
    } else {
      process.env.DISCORD_BOT_TOKEN = prevToken;
    }
    if (prevChannelId === undefined) {
      delete process.env.DISCORD_CHANNEL_ID;
    } else {
      process.env.DISCORD_CHANNEL_ID = prevChannelId;
    }
    resetAnnouncementsMemoryStateForTesting();
  }
});
