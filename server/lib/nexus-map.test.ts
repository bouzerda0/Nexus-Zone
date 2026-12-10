import test from "node:test";
import assert from "node:assert/strict";
import app from "../boot";
import {
  getTotalSeatsForBuilding,
  getAllBuildingSeatIds,
} from "../../src/config/campusLayout";
import {
  deriveMapConnectionStatus,
  MAP_STALE_THRESHOLD_MS,
} from "../../contracts/nexus-map";
import {
  extractClustersFromRscText,
  getCampusMapState,
  getLiveMapForBuilding,
  parseCombinedZone01Payloads,
  parseZone01MapPayload,
  resetMapMemoryStateForTesting,
  sanitizeAvatarUrl,
  signZone01SessionCookie,
  syncCampusSeats,
  verifyBearerSecret,
  verifyZone01IntraJwt,
  verifyZone01SessionCookie,
} from "./nexus-map";

const SAMPLE_ZONE01_RSC_FLIGHT = [
  '0:{"a":"$@1","f":"","q":"","i":false,"b":"N5lu35moona1sXh1s1Nhy"}',
  '1:{"clusters":{"z1":{"R19":{"6":{"login":"abouzerd","avatar":"https://learn.zone01oujda.ma/git/avatars/abouzerd.png","hostname":"z1r19s6"}},"R10":{"8":{"login":"ajabbour","avatar":"https://learn.zone01oujda.ma/git/avatars/ajabbour.png","hostname":"z1r10s8"}},"R1":{"10":{"login":"azraji","avatar":"https://learn.zone01oujda.ma/git/avatars/azraji.png","hostname":"z1r1s10"}},"R17":{"4":{"login":"yamazzal","avatar":"https://learn.zone01oujda.ma/git/avatars/yamazzal.png","hostname":"z1r17s4"},"18":{"login":"otalhaou","avatar":"https://learn.zone01oujda.ma/git/avatars/otalhaou.png","hostname":"z1r17s18"}},"R8":{"2":{"login":"yelasri","avatar":"https://learn.zone01oujda.ma/git/avatars/yelasri.png","hostname":"z1r8s2"},"6":{"login":"muboutoub","avatar":"https://learn.zone01oujda.ma/git/avatars/muboutoub.png","hostname":"z1r8s6"}},"R11":{"9":{"login":"wzouguag","avatar":"https://learn.zone01oujda.ma/git/avatars/wzouguag.png","hostname":"z1r11s9"}},"R2":{"10":{"login":"aelkhadi","avatar":"https://learn.zone01oujda.ma/git/avatars/aelkhadi.png","hostname":"z1r2s10"}}}},"activeMachine":{"z1":9}}',
].join("\n");

test("Building 01 & Building 02 layout config produces unique z{b}r{r}s{s} seat IDs and accurate totals", () => {
  const b1Seats = getAllBuildingSeatIds(1);
  const b2Seats = getAllBuildingSeatIds(2);

  assert.equal(getTotalSeatsForBuilding(1), 274);
  assert.equal(b1Seats.length, 274);
  assert.equal(new Set(b1Seats).size, 274);
  assert.ok(b1Seats.includes("z1r19s6"));
  assert.ok(b1Seats.includes("z1r19s14"));
  assert.ok(b1Seats.includes("z1r18s24"));
  assert.ok(b1Seats.includes("z1r17s18"));
  assert.ok(b1Seats.includes("z1r17s22"));
  assert.ok(b1Seats.includes("z1r10s8"));
  assert.ok(b1Seats.includes("z1r16s14"));

  assert.equal(getTotalSeatsForBuilding(2), 96);
  assert.equal(b2Seats.length, 96);
  assert.equal(new Set(b2Seats).size, 96);
  assert.ok(b2Seats.includes("z2r1s1"));
  assert.ok(b2Seats.includes("z2r8s12"));
});

test("sanitizeAvatarUrl allows https/http/relative paths and blocks javascript/data URIs", () => {
  assert.equal(
    sanitizeAvatarUrl("https://learn.zone01oujda.ma/git/avatars/abc.png"),
    "https://learn.zone01oujda.ma/git/avatars/abc.png"
  );
  assert.equal(sanitizeAvatarUrl("/assets/avatar.png"), "/assets/avatar.png");
  assert.equal(sanitizeAvatarUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeAvatarUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(sanitizeAvatarUrl("//evil.example.com/a.png"), "");
});

test("extractClustersFromRscText & parseZone01MapPayload parse exact Zone01 RSC Flight format", () => {
  const extracted = extractClustersFromRscText(SAMPLE_ZONE01_RSC_FLIGHT);
  assert.equal(typeof extracted, "object");

  const seats = parseZone01MapPayload(SAMPLE_ZONE01_RSC_FLIGHT);
  assert.equal(seats.length, 9);

  const abouzerd = seats.find((s) => s.seatId === "z1r19s6");
  assert.ok(abouzerd);
  assert.equal(abouzerd.building, 1);
  assert.equal(abouzerd.row, "R19");
  assert.equal(abouzerd.position, 6);
  assert.equal(abouzerd.login, "abouzerd");
  assert.equal(abouzerd.fullName, "abouzerd");
  assert.equal(
    abouzerd.avatarUrl,
    "https://learn.zone01oujda.ma/git/avatars/abouzerd.png"
  );
  assert.equal(abouzerd.isAuditor, false);

  const otalhaou = seats.find((s) => s.seatId === "z1r17s18");
  assert.ok(otalhaou);
  assert.equal(otalhaou.row, "R17");
  assert.equal(otalhaou.position, 18);
  assert.equal(otalhaou.login, "otalhaou");

  const ajabbour = seats.find((s) => s.seatId === "z1r10s8");
  assert.ok(ajabbour);
  assert.equal(ajabbour.login, "ajabbour");
});

test("parseZone01MapPayload handles { seats } normalized JSON, raw { clusters }, deduplication, and XSS URL filtering", () => {
  const normalizedInput = {
    seats: [
      {
        seatId: "Z1R8S2",
        building: 1,
        row: "R8",
        position: 2,
        login: "yelasri",
        fullName: "Yassine El Asri",
        avatarUrl: "javascript:alert(1)",
        isAuditor: true,
        updatedAt: "2026-12-09T09:00:00.000Z",
      },
      {
        seatId: "z1r8s2",
        building: 1,
        row: "R8",
        position: 2,
        login: "yelasri",
        fullName: "Yassine El Asri",
        avatarUrl: "https://learn.zone01oujda.ma/git/avatars/yelasri.png",
        isAuditor: false,
        updatedAt: "2026-12-09T09:05:00.000Z",
      },
      {
        seatId: "z2r3s7",
        building: 2,
        row: "R3",
        position: 7,
        login: "selkhalifi",
        fullName: "selkhalifi",
        avatarUrl: "/assets/salma.png",
        isAuditor: false,
        updatedAt: "2026-12-09T09:05:00.000Z",
      },
    ],
  };

  const seats = parseZone01MapPayload(normalizedInput);
  assert.equal(seats.length, 2);

  const b1 = seats.find((s) => s.seatId === "z1r8s2");
  assert.ok(b1);
  assert.equal(
    b1.avatarUrl,
    "https://learn.zone01oujda.ma/git/avatars/yelasri.png"
  );
  assert.equal(b1.isAuditor, false);

  const b2 = seats.find((s) => s.seatId === "z2r3s7");
  assert.ok(b2);
  assert.equal(b2.building, 2);
});

test("verifyBearerSecret enforces constant-time exact token match", () => {
  assert.equal(verifyBearerSecret("Bearer super-secret", "super-secret"), true);
  assert.equal(verifyBearerSecret("Bearer wrong-secret", "super-secret"), false);
  assert.equal(verifyBearerSecret("Basic abc", "super-secret"), false);
  assert.equal(verifyBearerSecret(undefined, "super-secret"), false);
  assert.equal(verifyBearerSecret("Bearer anything", ""), false);
});

test("Zero-mock behavior: empty state returns 0 online users and syncCampusSeats replaces state atomically", async () => {
  resetMapMemoryStateForTesting();

  try {
    const emptyB1 = await getLiveMapForBuilding(1);
    assert.equal(emptyB1.onlineCount, 0);
    assert.equal(emptyB1.auditorCount, 0);
    assert.equal(emptyB1.seats.length, 0);
    assert.equal(emptyB1.totalSeats, 274);
    assert.equal(emptyB1.lastSyncedAt, null);

    const parsedRsc = parseZone01MapPayload(SAMPLE_ZONE01_RSC_FLIGHT);
    const syncRes = await syncCampusSeats(parsedRsc);
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.synced, 9);
    assert.ok(syncRes.updatedAt.length > 0);

    const fullState = await getCampusMapState();
    assert.equal(fullState.onlineCount, 9);
    assert.equal(fullState.totalSeats, 370);
    assert.equal(fullState.buildings[1].onlineCount, 9);
    assert.equal(fullState.buildings[2].onlineCount, 0);
    assert.equal(fullState.updatedAt, syncRes.updatedAt);

    const liveB1 = await getLiveMapForBuilding(1);
    assert.equal(liveB1.onlineCount, 9);
    assert.equal(liveB1.auditorCount, 0);
    assert.equal(liveB1.lastSyncedAt, syncRes.updatedAt);
    assert.ok(liveB1.seats.some((s) => s.seatId === "z1r19s6" && s.login === "abouzerd"));

    const liveB2 = await getLiveMapForBuilding(2);
    assert.equal(liveB2.onlineCount, 0);
    assert.equal(liveB2.totalSeats, 96);

    const clearRes = await syncCampusSeats([]);
    assert.equal(clearRes.ok, true);
    assert.equal(clearRes.synced, 0);

    const clearedB1 = await getLiveMapForBuilding(1);
    assert.equal(clearedB1.onlineCount, 0);
    assert.equal(clearedB1.seats.length, 0);
    assert.equal(clearedB1.lastSyncedAt, clearRes.updatedAt);
  } finally {
    resetMapMemoryStateForTesting();
  }
});

test("HTTP REST endpoints (/api/health, /api/map, /api/map/state, /api/map/sync) enforce auth, no-store headers, and return live state", async () => {
  resetMapMemoryStateForTesting();
  const prevSecret = process.env.MAP_SYNC_SECRET;
  process.env.MAP_SYNC_SECRET = "test-http-sync-secret";

  try {
    // 1. GET /api/health
    const healthRes = await app.request("/api/health");
    assert.equal(healthRes.status, 200);
    assert.match(healthRes.headers.get("cache-control") ?? "", /no-store/);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      mode: string;
      db: string;
    };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.mode, "http-api");
    assert.ok(["connected", "memory"].includes(healthJson.db));

    // 2. POST /api/map/sync unauthorized fails 401
    const unauthSync = await app.request("/api/map/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seats: [] }),
    });
    assert.equal(unauthSync.status, 401);

    // 3. POST /api/map/sync with valid secret & RSC payload succeeds
    const syncRes = await app.request("/api/map/sync", {
      method: "POST",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        authorization: "Bearer test-http-sync-secret",
      },
      body: SAMPLE_ZONE01_RSC_FLIGHT,
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      synced: number;
      updatedAt: string;
    };
    assert.equal(syncJson.ok, true);
    assert.equal(syncJson.synced, 9);

    // 4. GET /api/map without session returns 401 AUTH_REQUIRED
    const unauthMap = await app.request("/api/map");
    assert.equal(unauthMap.status, 401);
    const unauthMapJson = (await unauthMap.json()) as { code?: string };
    assert.equal(unauthMapJson.code, "AUTH_REQUIRED");

    // 5. GET /api/map with valid map session returns no-store snapshot
    const { signMapSessionCookie, MAP_SESSION_COOKIE_NAME } = await import(
      "./nexus-map"
    );
    const sessionToken = await signMapSessionCookie("abouzerd");
    const mapRes = await app.request("/api/map", {
      headers: { cookie: `${MAP_SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert.equal(mapRes.status, 200);
    assert.match(mapRes.headers.get("cache-control") ?? "", /no-store/);
    assert.match(mapRes.headers.get("cache-control") ?? "", /max-age=0/);
    const mapJson = (await mapRes.json()) as {
      seats: Array<{ seatId: string; login: string }>;
      buildings: { 1: { onlineCount: number }; 2: { onlineCount: number } };
      updatedAt: string | null;
    };
    assert.equal(mapJson.seats.length, 9);
    assert.equal(mapJson.buildings[1].onlineCount, 9);
    assert.equal(mapJson.buildings[2].onlineCount, 0);
    assert.equal(mapJson.updatedAt, syncJson.updatedAt);

    // 6. GET /api/map/state alias matches /api/map with session
    const stateRes = await app.request("/api/map/state", {
      headers: { cookie: `${MAP_SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert.equal(stateRes.status, 200);
    assert.match(stateRes.headers.get("cache-control") ?? "", /no-store/);
  } finally {
    if (prevSecret === undefined) {
      delete process.env.MAP_SYNC_SECRET;
    } else {
      process.env.MAP_SYNC_SECRET = prevSecret;
    }
    resetMapMemoryStateForTesting();
  }
});

test("deriveMapConnectionStatus classifies connecting, live, stale (>2m), and offline accurately", () => {
  const now = 1_700_000_000_000;
  const freshIso = new Date(now - 30_000).toISOString();
  const staleIso = new Date(now - MAP_STALE_THRESHOLD_MS - 1_000).toISOString();

  assert.equal(
    deriveMapConnectionStatus({
      hasFetchedOnce: false,
      hasError: false,
      updatedAt: null,
      nowMs: now,
    }),
    "connecting"
  );

  assert.equal(
    deriveMapConnectionStatus({
      hasFetchedOnce: true,
      hasError: false,
      updatedAt: freshIso,
      nowMs: now,
    }),
    "live"
  );

  assert.equal(
    deriveMapConnectionStatus({
      hasFetchedOnce: true,
      hasError: false,
      updatedAt: staleIso,
      nowMs: now,
    }),
    "stale"
  );

  assert.equal(
    deriveMapConnectionStatus({
      hasFetchedOnce: true,
      hasError: false,
      updatedAt: null,
      nowMs: now,
    }),
    "stale"
  );

  assert.equal(
    deriveMapConnectionStatus({
      hasFetchedOnce: true,
      hasError: true,
      updatedAt: freshIso,
      nowMs: now,
    }),
    "offline"
  );
});

test("parseZone01MapPayload supports nested RSC clusters and domain-suffixed hostnames", () => {
  const nestedRsc = [
    '0:{"a":"$@1"}',
    '1:{"data":{"clusters":{"z1":{"R8":{"2":{"login":"yelasri","avatar":"","hostname":"z1r8s2.zone01oujda.ma"}}}}}}',
  ].join("\n");

  const seats = parseZone01MapPayload(nestedRsc);
  assert.equal(seats.length, 1);
  assert.equal(seats[0]?.seatId, "z1r8s2");
  assert.equal(seats[0]?.building, 1);
  assert.equal(seats[0]?.row, "R8");
  assert.equal(seats[0]?.position, 2);
});

test("sync-map profile auth helpers detect login URLs and resolve ZONE01_PLAYWRIGHT_PROFILE paths", async () => {
  const { isProfileLoginUrl, resolvePlaywrightProfilePaths } = await import(
    "../../scripts/sync-map"
  );

  assert.equal(isProfileLoginUrl("https://profile.zone01oujda.ma/login"), true);
  assert.equal(isProfileLoginUrl("https://profile.zone01oujda.ma/login?next=%2Fmap"), true);
  assert.equal(isProfileLoginUrl("https://profile.zone01oujda.ma/signin"), true);
  assert.equal(isProfileLoginUrl("https://profile.zone01oujda.ma/map"), false);

  const dirPaths = resolvePlaywrightProfilePaths(".my-profile-dir");
  assert.ok(dirPaths.profileDir.endsWith(".my-profile-dir"));
  assert.ok(dirPaths.storageStatePath.endsWith(".my-profile-dir/storage-state.json"));

  const jsonPaths = resolvePlaywrightProfilePaths(".profiles/zone01-session.json");
  assert.ok(jsonPaths.profileDir.endsWith(".profiles"));
  assert.ok(jsonPaths.storageStatePath.endsWith(".profiles/zone01-session.json"));
});

test("extractClustersFromRscText parses Next.js SSR self.__next_f.push HTML and Flight $id chunk references", () => {
  const flightPayload = [
    '0:{"a":"$@1"}',
    '1:{"clusters":"$2"}',
    '2:{"Building 01":{"R19":{"6":{"login":"abouzerd","avatar":"https://learn.zone01oujda.ma/git/avatars/abouzerd.png","hostname":"z1r19s6"}}},"Building 02":{"R3":{"7":{"login":"selkhalifi","avatar":"","hostname":"z2r3s7"}}}}',
    "",
  ].join("\n");

  const ssrHtml = `<!doctype html><html><head></head><body><script>self.__next_f.push([1,${JSON.stringify(
    flightPayload
  )}])</script></body></html>`;

  const seats = parseZone01MapPayload(ssrHtml);
  assert.equal(seats.length, 2);
  assert.ok(seats.some((s) => s.seatId === "z1r19s6" && s.login === "abouzerd"));
  assert.ok(seats.some((s) => s.seatId === "z2r3s7" && s.building === 2));
});

test("fetchAllZone01SeatsViaCookie auto-discovers rotated next-action from _next/static chunk and parses SSR HTML fallback", async () => {
  const {
    CloudflareChallengeError,
    fetchAllZone01SeatsViaCookie,
    resetCachedNextActionForTesting,
    Zone01AuthError,
  } = await import("./zone01-map-fetcher");

  const newActionHash = "deadbeef0123456789abcdef0123456789abcdef01";
  resetCachedNextActionForTesting();

  // 1. Rotated next-action discovery via GET /map + /_next/static/chunks/map.js
  const mockFetchRotated: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    if (method === "POST" && url.includes("/map")) {
      const action = headers.get("next-action");
      if (action !== newActionHash) {
        return new Response("Action not found", { status: 404 });
      }
      return new Response(SAMPLE_ZONE01_RSC_FLIGHT, {
        status: 200,
        headers: { "content-type": "text/x-component" },
      });
    }
    if (method === "GET" && url.endsWith("/map")) {
      return new Response(
        '<!doctype html><html><body><script src="/_next/static/chunks/map-123.js"></script></body></html>',
        { status: 200, headers: { "content-type": "text/html" } }
      );
    }
    if (url.includes("/_next/static/chunks/map-123.js")) {
      return new Response(`/* clusters */ const id="${newActionHash}";`, {
        status: 200,
        headers: { "content-type": "application/javascript" },
      });
    }
    return new Response("Not Found", { status: 404 });
  };

  const discoveredRes = await fetchAllZone01SeatsViaCookie({
    zone01Cookie: "talent_session_token=abc",
    zone01NextAction: "0000000000000000000000000000000000000000",
    fetchImpl: mockFetchRotated,
  });
  assert.equal(discoveredRes.source, "rsc-action");
  assert.equal(discoveredRes.nextActionUsed, newActionHash);
  assert.equal(discoveredRes.seats.length, 9);

  resetCachedNextActionForTesting();

  // 2. Cloudflare 403 throws CloudflareChallengeError
  await assert.rejects(
    () =>
      fetchAllZone01SeatsViaCookie({
        zone01Cookie: "talent_session_token=abc",
        fetchImpl: async () =>
          new Response("<title>Just a moment...</title>", {
            status: 403,
            headers: { "cf-mitigated": "challenge" },
          }),
      }),
    CloudflareChallengeError
  );

  // 3. Expired session 302 redirect throws Zone01AuthError
  await assert.rejects(
    () =>
      fetchAllZone01SeatsViaCookie({
        zone01Cookie: "talent_session_token=expired",
        fetchImpl: async () =>
          new Response("", {
            status: 302,
            headers: { location: "/login" },
          }),
      }),
    Zone01AuthError
  );
});

test("POST /api/map/pull and GET /api/cron/map-sync enforce secrets and handle missing ZONE01_COOKIE cleanly", async () => {
  resetMapMemoryStateForTesting();
  const prevSyncSecret = process.env.MAP_SYNC_SECRET;
  const prevCronSecret = process.env.CRON_SECRET;
  const prevCookie = process.env.ZONE01_COOKIE;
  process.env.MAP_SYNC_SECRET = "pull-secret-1";
  process.env.CRON_SECRET = "cron-secret-1";
  delete process.env.ZONE01_COOKIE;

  try {
    const unauthPull = await app.request("/api/map/pull", { method: "POST" });
    assert.equal(unauthPull.status, 401);

    const missingCookiePull = await app.request("/api/map/pull", {
      method: "POST",
      headers: { authorization: "Bearer pull-secret-1" },
    });
    assert.equal(missingCookiePull.status, 400);
    const pullJson = (await missingCookiePull.json()) as {
      ok: boolean;
      reason: string;
    };
    assert.equal(pullJson.ok, false);
    assert.equal(pullJson.reason, "missing_cookie");

    const unauthCron = await app.request("/api/cron/map-sync");
    assert.equal(unauthCron.status, 401);

    const missingCookieCron = await app.request("/api/cron/map-sync", {
      headers: { authorization: "Bearer cron-secret-1" },
    });
    assert.equal(missingCookieCron.status, 400);
  } finally {
    if (prevSyncSecret === undefined) delete process.env.MAP_SYNC_SECRET;
    else process.env.MAP_SYNC_SECRET = prevSyncSecret;
    if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCronSecret;
    if (prevCookie === undefined) delete process.env.ZONE01_COOKIE;
    else process.env.ZONE01_COOKIE = prevCookie;
    resetMapMemoryStateForTesting();
  }
});

test("verifyZone01IntraJwt verifies Zone01 GraphQL login and rejects invalid/empty responses", async () => {
  const validUser = await verifyZone01IntraJwt("Bearer valid.jwt.token", {
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: { user: [{ id: 42, login: "abouzerd" }] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  assert.deepEqual(validUser, { login: "abouzerd" });

  assert.equal(
    await verifyZone01IntraJwt(undefined, {
      fetchImpl: async () => new Response("{}", { status: 200 }),
    }),
    null
  );

  assert.equal(
    await verifyZone01IntraJwt("Bearer bad.jwt", {
      fetchImpl: async () =>
        new Response(JSON.stringify({ errors: [{ message: "invalid-jwt" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    }),
    null
  );

  assert.equal(
    await verifyZone01IntraJwt("Bearer empty.user", {
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: { user: [] } }), { status: 200 }),
    }),
    null
  );
});

test("parseCombinedZone01Payloads merges multi-cluster payloads and POST /api/map/import + CORS work end-to-end", async () => {
  const b2Flight =
    '1:{"clusters":{"z2":{"R3":{"7":{"login":"selkhalifi","avatar":"https://learn.zone01oujda.ma/git/avatars/selkhalifi.png","hostname":"z2r3s7"}}}}}';

  const merged = parseCombinedZone01Payloads([SAMPLE_ZONE01_RSC_FLIGHT, b2Flight]);
  assert.equal(merged.length, 10);
  assert.ok(merged.some((s) => s.building === 1 && s.seatId === "z1r19s6"));
  assert.ok(merged.some((s) => s.building === 2 && s.seatId === "z2r3s7"));

  assert.throws(() => parseCombinedZone01Payloads(["", "not valid zone01 payload"]));

  resetMapMemoryStateForTesting();
  const prevSyncSecret = process.env.MAP_SYNC_SECRET;
  process.env.MAP_SYNC_SECRET = "import-secret-1";

  try {
    // 1. CORS preflight allows https://profile.zone01oujda.ma
    const allowedCors = await app.request("/api/map/import", {
      method: "OPTIONS",
      headers: {
        origin: "https://profile.zone01oujda.ma",
        "access-control-request-method": "POST",
      },
    });
    assert.equal(
      allowedCors.headers.get("access-control-allow-origin"),
      "https://profile.zone01oujda.ma"
    );

    // 2. CORS preflight blocks unknown origins
    const blockedCors = await app.request("/api/map/import", {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example.com",
        "access-control-request-method": "POST",
      },
    });
    assert.equal(blockedCors.headers.get("access-control-allow-origin"), null);

    // 3. Unauthorized POST /api/map/import is rejected with 401
    const unauthImport = await app.request("/api/map/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rawTexts: [SAMPLE_ZONE01_RSC_FLIGHT] }),
    });
    assert.equal(unauthImport.status, 401);

    // 4. Authorized POST /api/map/import merges rawTexts across Building 01 + Building 02
    const importRes = await app.request("/api/map/import", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer import-secret-1",
      },
      body: JSON.stringify({ rawTexts: [SAMPLE_ZONE01_RSC_FLIGHT, b2Flight] }),
    });
    assert.equal(importRes.status, 200);
    const importJson = (await importRes.json()) as {
      ok: boolean;
      synced: number;
      importedBy: string;
    };
    assert.equal(importJson.ok, true);
    assert.equal(importJson.synced, 10);
    assert.equal(importJson.importedBy, "sync-secret");

    const state = await getCampusMapState();
    assert.equal(state.buildings[1].onlineCount, 9);
    assert.equal(state.buildings[2].onlineCount, 1);
  } finally {
    if (prevSyncSecret === undefined) delete process.env.MAP_SYNC_SECRET;
    else process.env.MAP_SYNC_SECRET = prevSyncSecret;
    resetMapMemoryStateForTesting();
  }
});

test("signZone01SessionCookie & verifyZone01SessionCookie verify integrity and reject tampered tokens", async () => {
  const signed = await signZone01SessionCookie("talent_session_token=secret123");
  assert.ok(signed.length > 20);
  assert.equal(await verifyZone01SessionCookie(signed), "talent_session_token=secret123");
  assert.equal(await verifyZone01SessionCookie(`${signed}tampered`), null);
  assert.equal(await verifyZone01SessionCookie(undefined), null);
});

test("loginToZone01ProfileHttp handles login -> talent_session_token -> map fetch, invalid credentials, and Cloudflare 403", async () => {
  const {
    CloudflareChallengeError,
    loginToZone01ProfileHttp,
    resetCachedNextActionForTesting,
    Zone01AuthError,
  } = await import("./zone01-map-fetcher");

  resetCachedNextActionForTesting();
  const loginActionHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const mapActionHash = "7faf1d4d7905fd4eb07018460e5c94cddfd38d3846";

  const mockSuccessFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);

    if (method === "GET" && url.endsWith("/login")) {
      return new Response(
        `<!doctype html><html><body><form><input name="username" type="text"/><input name="password" type="password"/></form><script>self.__next_f=[1,"${loginActionHash}"]</script></body></html>`,
        {
          status: 200,
          headers: {
            "content-type": "text/html",
            "set-cookie": "csrf=abc123; Path=/; HttpOnly",
          },
        }
      );
    }

    if (method === "POST" && url.endsWith("/login")) {
      assert.equal(headers.get("next-action"), loginActionHash);
      const parsed = JSON.parse(String(init?.body)) as Array<{
        username: string;
        password: string;
      }>;
      if (parsed[0]?.username === "abouzerd" && parsed[0]?.password === "correct-pass") {
        return new Response("0:{}", {
          status: 200,
          headers: {
            "set-cookie": "talent_session_token=tok_live_999; Path=/; HttpOnly",
          },
        });
      }
      return new Response("Invalid username or password", { status: 401 });
    }

    if (method === "POST" && url.endsWith("/map")) {
      assert.match(headers.get("cookie") ?? "", /talent_session_token=tok_live_999/);
      if (headers.get("next-action") === mapActionHash) {
        return new Response(SAMPLE_ZONE01_RSC_FLIGHT, {
          status: 200,
          headers: { "content-type": "text/x-component" },
        });
      }
    }

    return new Response("Not found", { status: 404 });
  };

  const loginRes = await loginToZone01ProfileHttp({
    username: "abouzerd",
    password: "correct-pass",
    fetchImpl: mockSuccessFetch,
  });
  assert.equal(loginRes.talentSessionToken, "tok_live_999");
  assert.equal(loginRes.seats.length, 9);
  assert.equal(loginRes.source, "rsc-action");

  await assert.rejects(
    () =>
      loginToZone01ProfileHttp({
        username: "abouzerd",
        password: "wrong-password",
        fetchImpl: mockSuccessFetch,
      }),
    Zone01AuthError
  );

  await assert.rejects(
    () =>
      loginToZone01ProfileHttp({
        username: "abouzerd",
        password: "any",
        fetchImpl: async () =>
          new Response("<title>Just a moment...</title>", {
            status: 403,
            headers: { "cf-mitigated": "challenge" },
          }),
      }),
    CloudflareChallengeError
  );
});

test("POST /api/map/intra-login validates inputs, rejects bad credentials, and POST /api/map/zone01-cookie validates cookie", async () => {
  const emptyLogin = await app.request("/api/map/intra-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "", password: "" }),
  });
  assert.equal(emptyLogin.status, 400);

  const badLogin = await app.request("/api/map/intra-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "ghost", password: "wrong" }),
  });
  assert.equal(badLogin.status, 401);
  const badLoginJson = (await badLogin.json()) as { ok?: boolean; message?: string };
  assert.equal(badLoginJson.ok, false);
  assert.equal(badLoginJson.message, "Invalid Zone01 Intra credentials.");

  const emptyCookie = await app.request("/api/map/zone01-cookie", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cookie: "   " }),
  });
  assert.equal(emptyCookie.status, 400);

  // Valid cookie passed to syncZone01WithCookie syncs seats and verifies httpOnly session cookie detection
  const { syncZone01WithCookie } = await import("./nexus-map");
  resetMapMemoryStateForTesting();
  try {
    const syncOutcome = await syncZone01WithCookie({
      zone01Cookie: "tok_abc",
      fetchImpl: async () =>
        new Response(SAMPLE_ZONE01_RSC_FLIGHT, {
          status: 200,
          headers: { "content-type": "text/x-component" },
        }),
    });
    assert.equal(syncOutcome.ok, true);
    if (syncOutcome.ok) {
      assert.equal(syncOutcome.synced, 9);
      assert.equal(syncOutcome.cookieHeader, "talent_session_token=tok_abc");

      const signed = await signMapSessionCookie("abouzerd");
      const mapRes = await app.request("/api/map", {
        headers: { cookie: `nexus_map_session=${signed}` },
      });
      assert.equal(mapRes.status, 200);
      const mapJson = (await mapRes.json()) as {
        onlineCount: number;
        hasZone01Session?: boolean;
      };
      assert.equal(mapJson.onlineCount, 9);
      assert.equal(mapJson.hasZone01Session, true);
    }
  } finally {
    resetMapMemoryStateForTesting();
  }
});



