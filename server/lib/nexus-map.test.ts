import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { createClient as createGraphqlWsClient } from "graphql-ws";
import { attachGraphqlWs, mapYoga } from "../graphql-ws";
import {
  getTotalSeatsForBuilding,
  getAllBuildingSeatIds,
} from "../../src/config/campusLayout";
import {
  extractClustersFromRscText,
  getLiveMapForBuilding,
  parseZone01MapPayload,
  resetMapMemoryStateForTesting,
  sanitizeAvatarUrl,
  subscribeToMapUpdates,
  syncCampusSeats,
  verifyBearerSecret,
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

    const liveB1 = await getLiveMapForBuilding(1);
    assert.equal(liveB1.onlineCount, 9);
    assert.equal(liveB1.auditorCount, 0);
    assert.equal(liveB1.lastSyncedAt, syncRes.updatedAt);
    assert.ok(liveB1.seats.some((s) => s.seatId === "z1r19s6" && s.login === "abouzerd"));

    const liveB2 = await getLiveMapForBuilding(2);
    assert.equal(liveB2.onlineCount, 0);
    assert.equal(liveB2.totalSeats, 96);

    // Syncing identical seats again produces no changedBuildings diff
    const unchangedRes = await syncCampusSeats(parsedRsc);
    assert.equal(unchangedRes.ok, true);
    assert.deepEqual(unchangedRes.changedBuildings, []);

    // Syncing 0 seats updates lastSyncedAt while clearing active occupants and emitting diff
    const events: number[] = [];
    const unsubscribe = subscribeToMapUpdates((payload) => {
      events.push(payload.building);
    });

    const clearRes = await syncCampusSeats([]);
    assert.equal(clearRes.ok, true);
    assert.equal(clearRes.synced, 0);
    assert.ok(clearRes.changedBuildings?.includes(1));
    assert.ok(events.includes(1));
    unsubscribe();

    const clearedB1 = await getLiveMapForBuilding(1);
    assert.equal(clearedB1.onlineCount, 0);
    assert.equal(clearedB1.seats.length, 0);
    assert.equal(clearedB1.lastSyncedAt, clearRes.updatedAt);
  } finally {
    resetMapMemoryStateForTesting();
  }
});

test("GraphQL WebSocket server delivers Query.liveMap and pushes Subscription.liveMapUpdated on seat diff", async () => {
  resetMapMemoryStateForTesting();
  const server = http.createServer((req, res) => {
    void mapYoga(req, res);
  });
  attachGraphqlWs(server, "/graphql");

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const wsUrl = `ws://127.0.0.1:${address.port}/graphql`;

  const client = createGraphqlWsClient({
    url: wsUrl,
    webSocketImpl: WebSocket,
    lazy: false,
  });

  try {
    // 1. Initial Query.liveMap over graphql-ws
    const initial = await new Promise<{ onlineCount: number; totalSeats: number }>(
      (resolve, reject) => {
        client.subscribe<{
          liveMap: { onlineCount: number; totalSeats: number };
        }>(
          {
            query: `query { liveMap(building: 1) { onlineCount totalSeats } }`,
          },
          {
            next: (res) => {
              if (res.data?.liveMap) resolve(res.data.liveMap);
            },
            error: reject,
            complete: () => undefined,
          }
        );
      }
    );

    assert.equal(initial.onlineCount, 0);
    assert.equal(initial.totalSeats, 274);

    // 2. Real-time Subscription.liveMapUpdated pushed immediately on sync diff
    const subPromise = new Promise<{
      onlineCount: number;
      seats: Array<{ seatId: string; login: string }>;
    }>((resolve, reject) => {
      const unsub = client.subscribe<{
        liveMapUpdated: {
          onlineCount: number;
          seats: Array<{ seatId: string; login: string }>;
        };
      }>(
        {
          query: `subscription { liveMapUpdated(building: 1) { onlineCount seats { seatId login } } }`,
        },
        {
          next: (res) => {
            if (res.data?.liveMapUpdated) {
              unsub();
              resolve(res.data.liveMapUpdated);
            }
          },
          error: reject,
          complete: () => undefined,
        }
      );
    });

    // Wait briefly for subscription registration over socket before triggering sync
    await new Promise((r) => setTimeout(r, 80));
    const parsedRsc = parseZone01MapPayload(SAMPLE_ZONE01_RSC_FLIGHT);
    await syncCampusSeats(parsedRsc);

    const pushed = await subPromise;
    assert.equal(pushed.onlineCount, 9);
    assert.ok(pushed.seats.some((s) => s.seatId === "z1r19s6" && s.login === "abouzerd"));
  } finally {
    await client.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetMapMemoryStateForTesting();
  }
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

test("syncCampusSeats with forceNotify always publishes to WebSocket subscribers", async () => {
  resetMapMemoryStateForTesting();
  const events: number[] = [];
  const unsubscribe = subscribeToMapUpdates((payload) => {
    events.push(payload.building);
  });

  try {
    const seats = parseZone01MapPayload(SAMPLE_ZONE01_RSC_FLIGHT);
    await syncCampusSeats(seats);
    assert.deepEqual(events, [1, 2]);

    // Without forceNotify, identical sync produces no broadcast
    await syncCampusSeats(seats);
    assert.deepEqual(events, [1, 2]);

    // With forceNotify (e.g. webhook from Vercel to WS host), broadcast fires again
    await syncCampusSeats(seats, undefined, { forceNotify: true });
    assert.deepEqual(events, [1, 2, 1, 2]);
  } finally {
    unsubscribe();
    resetMapMemoryStateForTesting();
  }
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
