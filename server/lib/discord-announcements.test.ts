import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDiscordAuthorName,
  normalizeDiscordMessage,
  resetAnnouncementsMemoryStateForTesting,
  sanitizeDiscordHttpUrl,
  syncDiscordAnnouncements,
  listAnnouncements,
} from "./discord-announcements.js";
import {
  listUserNotifications,
  resetNotificationMemoryStateForTesting,
  saveUserIntraToken,
} from "./audit-notifications.js";

test("normalizeDiscordAuthorName cleans followed-channel webhook names", () => {
  assert.equal(
    normalizeDiscordAuthorName("Zone01 Oujda #announcements"),
    "Zone01 Oujda"
  );
  assert.equal(
    normalizeDiscordAuthorName("Nexus Staff [Webhook]"),
    "Nexus Staff"
  );
  assert.equal(
    normalizeDiscordAuthorName("#announcements"),
    "Zone01 Announcements"
  );
  assert.equal(normalizeDiscordAuthorName(""), "Zone01 Announcements");
});

test("sanitizeDiscordHttpUrl accepts http/https only and rejects dangerous schemes", () => {
  assert.equal(
    sanitizeDiscordHttpUrl("https://cdn.discordapp.com/attachments/1/2/img.png"),
    "https://cdn.discordapp.com/attachments/1/2/img.png"
  );
  assert.equal(sanitizeDiscordHttpUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeDiscordHttpUrl("data:text/html,hi"), null);
});

test("normalizeDiscordMessage extracts attachments, embeds, and skips empty system messages", () => {
  assert.equal(normalizeDiscordMessage({ id: "100", content: "   " }), null);

  const normalized = normalizeDiscordMessage({
    id: "1234567890",
    content: "**Pool Check-In** starts <t:1765699200:F>!",
    timestamp: "2026-12-14T08:00:00.000Z",
    author: {
      id: "999888777",
      username: "Zone01 #announcements",
      avatar: "abc123def",
    },
    attachments: [
      {
        url: "https://cdn.discordapp.com/attachments/1/2/banner.png",
        filename: "banner.png",
        content_type: "image/png",
      },
      {
        url: "javascript:alert(1)",
        filename: "evil.js",
        content_type: "text/javascript",
      },
    ],
    embeds: [
      {
        title: "Schedule Details",
        description: "Check room B2",
        url: "https://nexus-01.xyz/hub",
        image: { url: "https://cdn.discordapp.com/embed.jpg" },
      },
    ],
  });

  assert.ok(normalized);
  assert.equal(normalized.authorName, "Zone01");
  assert.equal(
    normalized.authorAvatar,
    "https://cdn.discordapp.com/avatars/999888777/abc123def.png?size=128"
  );
  assert.equal(normalized.attachments.length, 1);
  assert.equal(normalized.attachments[0].filename, "banner.png");
  assert.equal(normalized.embeds.length, 1);
  assert.equal(normalized.embeds[0].title, "Schedule Details");
});

test("syncDiscordAnnouncements throttles to 60s, upserts idempotently, creates notifications, and handles missing token / 429", async () => {
  resetAnnouncementsMemoryStateForTesting();
  resetNotificationMemoryStateForTesting();

  // Register a memory user to verify announcement notifications are created
  await saveUserIntraToken({
    login: "abouzerd",
    intraId: 42,
    intraJwt: "eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbiI6ImFib3V6ZXJkIn0.sig",
  });

  // 1. Missing bot token returns gracefully without throwing
  const noTokenRes = await syncDiscordAnnouncements({
    botTokenOverride: "",
    nowMs: 1_700_000_000_000,
  });
  assert.equal(noTokenRes.ok, true);
  assert.equal(noTokenRes.skipped, true);
  assert.equal(noTokenRes.reason, "missing_bot_token");

  // 2. Successful sync fetches messages, caches them, and creates 1 notification per new message
  let fetchCalls = 0;
  const mockFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify([
        {
          id: "2001",
          content: "**Hackathon Kickoff** tomorrow at 09:00!",
          timestamp: "2026-12-14T09:00:00.000Z",
          author: { id: "55555", username: "Campus #announcements" },
          attachments: [],
          embeds: [],
        },
      ]),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  const first = await syncDiscordAnnouncements({
    botTokenOverride: "bot-token-test",
    channelIdOverride: "1581790831805730830",
    fetchImpl: mockFetch,
    nowMs: 1_700_000_010_000,
  });
  assert.equal(first.ok, true);
  assert.equal(first.syncedCount, 1);
  assert.equal(first.newlyInsertedCount, 1);
  assert.equal(fetchCalls, 1);

  // 3. Call within 60s without force is throttled
  const throttled = await syncDiscordAnnouncements({
    botTokenOverride: "bot-token-test",
    fetchImpl: mockFetch,
    nowMs: 1_700_000_030_000,
  });
  assert.equal(throttled.throttled, true);
  assert.equal(fetchCalls, 1);

  // 4. Forced re-sync with same message does NOT duplicate announcement or notification
  const forced = await syncDiscordAnnouncements({
    force: true,
    botTokenOverride: "bot-token-test",
    fetchImpl: mockFetch,
    nowMs: 1_700_000_035_000,
  });
  assert.equal(forced.ok, true);
  assert.equal(forced.newlyInsertedCount, 0);
  assert.equal(fetchCalls, 2);

  const listRes = await listAnnouncements();
  assert.equal(listRes.announcements.length, 1);
  assert.equal(listRes.announcements[0].authorName, "Campus");

  const userNotifs = await listUserNotifications({ login: "abouzerd" });
  assert.equal(userNotifs.notifications.length, 1);
  assert.equal(userNotifs.notifications[0].type, "announcement");
  assert.equal(userNotifs.notifications[0].externalId, "discord-2001");

  // 5. 429 Rate limit is handled gracefully
  const rateLimited = await syncDiscordAnnouncements({
    force: true,
    botTokenOverride: "bot-token-test",
    fetchImpl: async () =>
      new Response(JSON.stringify({ retry_after: 15 }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "15" },
      }),
    nowMs: 1_700_000_040_000,
  });
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.rateLimited, true);
  assert.equal(rateLimited.retryAfterMs, 15_000);
});
