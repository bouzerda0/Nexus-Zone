import test from "node:test";
import assert from "node:assert/strict";
import {
  extractDiscordAnnouncementFallbackText,
  fetchDiscordChannelMessages,
  formatAnnouncementNotificationPreview,
  isFollowedOrCrosspostedDiscordMessage,
  normalizeDiscordAuthorName,
  normalizeDiscordChannelId,
  normalizeDiscordMessage,
  resetAnnouncementsMemoryStateForTesting,
  resolveDiscordCredentials,
  sanitizeDiscordHttpUrl,
  syncDiscordAnnouncements,
  listAnnouncements,
} from "./discord-announcements.js";
import {
  listUserNotifications,
  resetNotificationMemoryStateForTesting,
  saveUserIntraToken,
} from "./audit-notifications.js";

const OLD_CHANNEL_ID = "111111111111111111";
const NEW_CHANNEL_ID = "222222222222222222";

test("normalizeDiscordAuthorName cleans followed-channel webhook names", () => {
  assert.equal(
    normalizeDiscordAuthorName("Zone01 Oujda #announcements"),
    "Zone01 Oujda"
  );
  assert.equal(
    normalizeDiscordAuthorName("Nexus Staff [Webhook]"),
    "Nexus Staff"
  );
  assert.equal(normalizeDiscordAuthorName("Webhook"), "Zone01 Announcements");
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

test("normalizeDiscordChannelId trims and rejects malformed non-snowflake IDs", () => {
  assert.equal(normalizeDiscordChannelId(`  ${NEW_CHANNEL_ID} \n`), NEW_CHANNEL_ID);
  assert.equal(normalizeDiscordChannelId("   "), null);
  assert.equal(normalizeDiscordChannelId("not-a-channel"), null);
  assert.equal(normalizeDiscordChannelId("1234"), null);
  assert.equal(normalizeDiscordChannelId("1234567890;drop"), null);
});

test("normalizeDiscordMessage extracts attachments, embeds, and skips empty system messages", () => {
  assert.equal(normalizeDiscordMessage({ id: "100", content: "   " }), null);
  // Discord system messages (pin notices, joins, boosts) are not announcements
  assert.equal(
    normalizeDiscordMessage({
      id: "101",
      type: 6,
      content: "<@123> pinned a message to this channel.",
    }),
    null
  );
  assert.equal(
    normalizeDiscordMessage({ id: "102", type: 7, content: "<@123> joined." }),
    null
  );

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

test("normalizeDiscordMessage accepts followed-channel webhook/crossposted announcements", () => {
  const followed = {
    id: "200000000000000001",
    type: 0,
    content: "**Followed announcement** from the main room",
    timestamp: "2026-12-25T10:00:00.000Z",
    webhook_id: "999999999999999999",
    flags: 64,
    author: {
      id: "424242424242424242",
      username: "Zone01 Oujda #announcements",
      global_name: null,
      avatar: null,
      bot: true,
    },
    attachments: [],
    embeds: [],
  };

  assert.equal(isFollowedOrCrosspostedDiscordMessage(followed), true);
  const normalized = normalizeDiscordMessage(followed);
  assert.ok(normalized);
  assert.equal(normalized.discordMessageId, "200000000000000001");
  assert.equal(normalized.authorName, "Zone01 Oujda");
  assert.equal(normalized.authorAvatar, null);
  assert.equal(normalized.publishedAt.toISOString(), "2026-12-25T10:00:00.000Z");
  assert.equal(normalized.content, "**Followed announcement** from the main room");

  const crosspostOnly = normalizeDiscordMessage({
    id: "200000000000000002",
    type: 0,
    content: "",
    flags: 8,
    author: { username: "Webhook", bot: true },
    embeds: [
      {
        title: "Final schedule",
        description: "See you at 09:00 in B2",
        url: "https://nexus-01.xyz/hub",
      },
    ],
  });
  assert.ok(crosspostOnly);
  assert.equal(crosspostOnly.authorName, "Zone01 Announcements");
  assert.equal(crosspostOnly.embeds.length, 1);
  assert.equal(
    extractDiscordAnnouncementFallbackText(crosspostOnly),
    "Final schedule — See you at 09:00 in B2"
  );
  assert.equal(
    formatAnnouncementNotificationPreview(crosspostOnly),
    "Zone01 Announcements: Final schedule — See you at 09:00 in B2"
  );

  const attachmentOnly = normalizeDiscordMessage({
    id: "200000000000000003",
    webhook_id: "999999999999999999",
    author: { username: "Campus [Webhook]", bot: true },
    attachments: [
      {
        url: "https://cdn.discordapp.com/attachments/1/2/poster.pdf",
        filename: "poster.pdf",
      },
    ],
  });
  assert.ok(attachmentOnly);
  assert.equal(attachmentOnly.authorName, "Campus");
  assert.equal(
    extractDiscordAnnouncementFallbackText(attachmentOnly),
    "Shared poster.pdf"
  );
});

test("fetchDiscordChannelMessages maps Discord errors accurately without leaking the token", async () => {
  const token = "secret-test-token-should-never-appear";

  const invalid = await fetchDiscordChannelMessages({
    botToken: token,
    channelId: "  not-a-snowflake  ",
    fetchImpl: (async () => {
      throw new Error("fetch should not be called");
    }) as typeof fetch,
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.match(invalid.error, /Invalid Discord channel ID/);
  }

  const cases: Array<{
    status: number;
    body?: unknown;
    headers?: Record<string, string>;
    expected: RegExp;
    rateLimited?: boolean;
  }> = [
    { status: 401, body: { message: "Unauthorized" }, expected: /invalid or revoked.*401/i },
    {
      status: 403,
      body: { code: 50001, message: "Missing Access" },
      expected: /View Channel|not in the server/i,
    },
    {
      status: 403,
      body: { code: 50013, message: "Missing Permissions" },
      expected: /Read Message History/i,
    },
    { status: 404, body: { code: 10003, message: "Unknown Channel" }, expected: /channel ID not found/i },
    {
      status: 429,
      body: { retry_after: 12 },
      headers: { "retry-after": "12" },
      expected: /rate limit/i,
      rateLimited: true,
    },
    { status: 503, body: { message: "Unavailable" }, expected: /temporarily unavailable.*503/i },
  ];

  let requestedUrl = "";
  let authHeader = "";

  for (const testCase of cases) {
    const res = await fetchDiscordChannelMessages({
      botToken: token,
      channelId: NEW_CHANNEL_ID,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        requestedUrl = String(input);
        authHeader = new Headers(init?.headers).get("authorization") ?? "";
        return new Response(
          testCase.body === undefined ? "" : JSON.stringify(testCase.body),
          {
            status: testCase.status,
            headers: { "content-type": "application/json", ...testCase.headers },
          }
        );
      }) as typeof fetch,
    });
    assert.equal(res.ok, false);
    assert.equal(requestedUrl, `https://discord.com/api/v10/channels/${NEW_CHANNEL_ID}/messages?limit=25`);
    assert.equal(authHeader, `Bot ${token}`);
    if (!res.ok) {
      assert.match(res.error, testCase.expected);
      assert.equal(res.error.includes(token), false);
      assert.equal(res.rateLimited, Boolean(testCase.rateLimited));
    }
  }

  const timeoutRes = await fetchDiscordChannelMessages({
    botToken: token,
    channelId: NEW_CHANNEL_ID,
    fetchImpl: (async () => {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    }) as typeof fetch,
  });
  assert.equal(timeoutRes.ok, false);
  if (!timeoutRes.ok) {
    assert.match(timeoutRes.error, /timed out/i);
    assert.equal(timeoutRes.error.includes(token), false);
  }
});

test("syncDiscordAnnouncements resolves env channel IDs, throttles, upserts idempotently, and handles missing token / 429", async () => {
  resetAnnouncementsMemoryStateForTesting();
  resetNotificationMemoryStateForTesting();

  const prevChannelId = process.env.DISCORD_CHANNEL_ID;
  process.env.DISCORD_CHANNEL_ID = `  ${NEW_CHANNEL_ID}  `;

  try {
    const creds = await resolveDiscordCredentials();
    assert.equal(creds.channelId, NEW_CHANNEL_ID);
    assert.equal(creds.channelIdSource, "env");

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
    assert.match(noTokenRes.error ?? "", /DISCORD_BOT_TOKEN/);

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
  } finally {
    if (prevChannelId === undefined) {
      delete process.env.DISCORD_CHANNEL_ID;
    } else {
      process.env.DISCORD_CHANNEL_ID = prevChannelId;
    }
    resetAnnouncementsMemoryStateForTesting();
  }
});

test("switching channel IDs clears stale cache/cooldown and recovers from 403 errors", async () => {
  resetAnnouncementsMemoryStateForTesting();
  resetNotificationMemoryStateForTesting();

  const prevChannelId = process.env.DISCORD_CHANNEL_ID;
  process.env.DISCORD_CHANNEL_ID = OLD_CHANNEL_ID;

  try {
    await saveUserIntraToken({
      login: "abouzerd",
      intraId: 42,
      intraJwt: "eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbiI6ImFib3V6ZXJkIn0.sig",
    });

    // Old restricted channel returns 403/50001
    const forbidden = await syncDiscordAnnouncements({
      botTokenOverride: "bot-token-test",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ code: 50001, message: "Missing Access" }),
          { status: 403, headers: { "content-type": "application/json" } }
        ),
      nowMs: 1_700_000_000_000,
    });
    assert.equal(forbidden.ok, false);
    assert.match(forbidden.error ?? "", /View Channel/);

    // Switch env to the newly followed channel (with whitespace to test trimming)
    process.env.DISCORD_CHANNEL_ID = ` ${NEW_CHANNEL_ID} `;
    const followedFetch: typeof fetch = async (input) => {
      assert.match(String(input), new RegExp(`/channels/${NEW_CHANNEL_ID}/messages`));
      return new Response(
        JSON.stringify([
          {
            id: "3001",
            type: 0,
            webhook_id: "987654321098765432",
            flags: 64,
            content: "Welcome to the new followed announcements room!",
            timestamp: "2026-12-26T09:00:00.000Z",
            author: {
              id: "424242424242424242",
              username: "Zone01 Oujda #announcements",
              avatar: null,
              bot: true,
            },
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    // No throttle/cooldown should block recovery after channel switch
    const recovered = await syncDiscordAnnouncements({
      botTokenOverride: "bot-token-test",
      fetchImpl: followedFetch,
      nowMs: 1_700_000_001_000,
    });
    assert.equal(recovered.ok, true);
    assert.equal(recovered.newlyInsertedCount, 1);

    const listRes = await listAnnouncements();
    assert.equal(listRes.announcements.length, 1);
    assert.equal(listRes.announcements[0].discordMessageId, "3001");
    assert.equal(listRes.announcements[0].authorName, "Zone01 Oujda");

    const userNotifs = await listUserNotifications({ login: "abouzerd" });
    assert.equal(userNotifs.notifications.length, 1);
    assert.equal(userNotifs.notifications[0].externalId, "discord-3001");

    // Re-syncing the same followed message does not duplicate notifications
    const repeat = await syncDiscordAnnouncements({
      force: true,
      botTokenOverride: "bot-token-test",
      fetchImpl: followedFetch,
      nowMs: 1_700_000_002_000,
    });
    assert.equal(repeat.newlyInsertedCount, 0);
    assert.equal(
      (await listUserNotifications({ login: "abouzerd" })).notifications.length,
      1
    );
  } finally {
    if (prevChannelId === undefined) {
      delete process.env.DISCORD_CHANNEL_ID;
    } else {
      process.env.DISCORD_CHANNEL_ID = prevChannelId;
    }
    resetAnnouncementsMemoryStateForTesting();
  }
});

test("missing or invalid channel ID is rejected cleanly with no hardcoded fallback", async () => {
  resetAnnouncementsMemoryStateForTesting();
  const prevChannelId = process.env.DISCORD_CHANNEL_ID;
  delete process.env.DISCORD_CHANNEL_ID;

  try {
    const creds = await resolveDiscordCredentials({ botTokenOverride: "test-token" });
    assert.equal(creds.channelId, "");
    assert.equal(creds.channelIdSource, "missing");

    const synced = await syncDiscordAnnouncements({
      botTokenOverride: "test-token",
      fetchImpl: (async () => {
        throw new Error("fetch should not be called");
      }) as typeof fetch,
    });
    assert.equal(synced.ok, true);
    assert.equal(synced.skipped, true);
    assert.equal(synced.reason, "missing_channel_id");
    assert.match(synced.error ?? "", /DISCORD_CHANNEL_ID/);
  } finally {
    if (prevChannelId === undefined) {
      delete process.env.DISCORD_CHANNEL_ID;
    } else {
      process.env.DISCORD_CHANNEL_ID = prevChannelId;
    }
    resetAnnouncementsMemoryStateForTesting();
  }
});
