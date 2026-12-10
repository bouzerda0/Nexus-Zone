import crypto from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { campusMapMeta, campusSeats, users } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import { getTotalSeatsForBuilding } from "../../src/config/campusLayout.js";
import {
  extractClustersFromRscText,
  parseZone01MapPayload,
  sanitizeAvatarUrl,
} from "../../src/lib/parseZone01MapPayload.js";
import type {
  BuildingNumber,
  LiveMapResponse,
  SeatPresence,
  SyncMapResponse,
} from "../../contracts/nexus-map.js";

export { extractClustersFromRscText, parseZone01MapPayload, sanitizeAvatarUrl };

/**
 * Constant-time Bearer secret verification for POST /api/map/sync.
 */
export function verifyBearerSecret(
  authorizationHeader: string | undefined,
  expectedSecret: string
): boolean {
  if (!authorizationHeader || !expectedSecret) return false;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = match[1].trim();
  if (!provided) return false;

  const providedHash = crypto.createHash("sha256").update(provided).digest();
  const expectedHash = crypto.createHash("sha256").update(expectedSecret).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

// ─── Real-Time Cache + Drizzle Storage + Diff PubSub Bridge ──────────

let lastSyncedAtIso: string | null = null;
const memorySeats = new Map<string, SeatPresence>();
const lastBroadcastedByBuilding = new Map<BuildingNumber, string>();

type MapUpdateListener = (payload: LiveMapResponse) => void;
const updateListeners = new Set<MapUpdateListener>();

export function subscribeToMapUpdates(listener: MapUpdateListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

export function computeBuildingSignature(seats: SeatPresence[]): string {
  return seats
    .slice()
    .sort((a, b) => a.seatId.localeCompare(b.seatId))
    .map(
      (s) =>
        `${s.seatId}|${s.login}|${s.fullName}|${s.avatarUrl}|${s.isAuditor ? 1 : 0}`
    )
    .join(";");
}

function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

export function resetMapMemoryStateForTesting(): void {
  lastSyncedAtIso = null;
  memorySeats.clear();
  lastBroadcastedByBuilding.clear();
}

export function getMapHealthSummary(): {
  seatsCount: number;
  lastSyncedAt: string | null;
} {
  return {
    seatsCount: memorySeats.size,
    lastSyncedAt: lastSyncedAtIso,
  };
}

export async function syncCampusSeats(
  seats: SeatPresence[],
  buildingScope?: BuildingNumber,
  options?: { forceNotify?: boolean }
): Promise<SyncMapResponse> {
  const targetBuildings: BuildingNumber[] =
    buildingScope === 1 || buildingScope === 2 ? [buildingScope] : [1, 2];

  // Snapshot previous signatures (in-memory process broadcast state + DB fallback)
  const prevDbByBuilding = new Map<BuildingNumber, string>();
  const hadPriorSync = lastSyncedAtIso !== null;

  if (hasRealDatabase()) {
    await ensureStartupSchema();
    try {
      const db = getDb();
      const existingRows = await db.select().from(campusSeats);
      for (const b of targetBuildings) {
        const bSeats: SeatPresence[] = existingRows
          .filter((r) => r.building === b)
          .map((r) => ({
            seatId: r.seatId.toLowerCase(),
            building: b,
            row: r.row,
            position: r.position,
            login: r.login,
            fullName: r.fullName || r.login,
            avatarUrl: sanitizeAvatarUrl(r.avatarUrl),
            isAuditor: r.isAuditor,
            updatedAt: r.updatedAt.toISOString(),
          }));
        prevDbByBuilding.set(b, computeBuildingSignature(bSeats));
      }
    } catch {
      for (const b of targetBuildings) {
        const bSeats = Array.from(memorySeats.values()).filter((s) => s.building === b);
        prevDbByBuilding.set(b, computeBuildingSignature(bSeats));
      }
    }
  } else {
    for (const b of targetBuildings) {
      const bSeats = Array.from(memorySeats.values()).filter((s) => s.building === b);
      prevDbByBuilding.set(b, computeBuildingSignature(bSeats));
    }
  }

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();

  const normalizedSeats = seats.map((s) => ({
    ...s,
    seatId: s.seatId.toLowerCase(),
  }));

  const scopedSeats =
    buildingScope === 1 || buildingScope === 2
      ? normalizedSeats.filter((s) => s.building === buildingScope)
      : normalizedSeats;

  if (buildingScope === 1 || buildingScope === 2) {
    for (const [key, existing] of memorySeats.entries()) {
      if (existing.building === buildingScope) {
        memorySeats.delete(key);
      }
    }
  } else {
    memorySeats.clear();
  }

  for (const seat of scopedSeats) {
    memorySeats.set(seat.seatId, seat);
  }
  lastSyncedAtIso = nowIso;

  if (hasRealDatabase()) {
    const db = getDb();
    await db.transaction(async (tx) => {
      if (buildingScope === 1 || buildingScope === 2) {
        await tx
          .delete(campusSeats)
          .where(eq(campusSeats.building, buildingScope));
      } else {
        await tx.delete(campusSeats);
      }

      if (scopedSeats.length > 0) {
        await tx.insert(campusSeats).values(
          scopedSeats.map((s) => ({
            seatId: s.seatId,
            building: s.building,
            row: s.row,
            position: s.position,
            login: s.login,
            fullName: s.fullName,
            avatarUrl: s.avatarUrl,
            isAuditor: s.isAuditor,
            updatedAt: new Date(s.updatedAt),
          }))
        );
      }

      await tx
        .insert(campusMapMeta)
        .values({ id: 1, lastSyncedAt: nowDate })
        .onConflictDoUpdate({
          target: campusMapMeta.id,
          set: { lastSyncedAt: nowDate },
        });
    });
  }

  const changedBuildings: BuildingNumber[] = [];
  for (const b of targetBuildings) {
    const nextBSeats = scopedSeats.filter((s) => s.building === b);
    const nextSig = computeBuildingSignature(nextBSeats);
    const prevBroadcastSig = lastBroadcastedByBuilding.get(b);
    const prevDbSig = prevDbByBuilding.get(b) ?? "";
    const changedVsBroadcast =
      prevBroadcastSig !== undefined ? prevBroadcastSig !== nextSig : false;
    const changedVsDb = !hadPriorSync || prevDbSig !== nextSig;

    if (options?.forceNotify || changedVsBroadcast || changedVsDb) {
      changedBuildings.push(b);
    }
    lastBroadcastedByBuilding.set(b, nextSig);
  }

  if (changedBuildings.length > 0 && updateListeners.size > 0) {
    await Promise.all(
      changedBuildings.map(async (b) => {
        const livePayload = await getLiveMapForBuilding(b);
        for (const listener of updateListeners) {
          try {
            listener(livePayload);
          } catch (err) {
            console.error("[NexusMap] Map update listener error:", err);
          }
        }
      })
    );
  }

  // Optional webhook bridge when Vercel serverless receives /api/map/sync and forwards to persistent WS host
  const wsNotifyUrl = process.env.GRAPHQL_WS_NOTIFY_URL?.trim();
  const syncSecret = process.env.MAP_SYNC_SECRET ?? env.mapSyncSecret;
  if (wsNotifyUrl && syncSecret && changedBuildings.length > 0 && !options?.forceNotify) {
    const cleanNotifyUrl = wsNotifyUrl.replace(/\/+$/, "");
    const selfUrls = new Set([env.domain.replace(/\/+$/, "") + "/api/map/sync"]);
    if (!selfUrls.has(cleanNotifyUrl)) {
      try {
        const notifyTarget = cleanNotifyUrl.includes("?")
          ? `${cleanNotifyUrl}&notify=1`
          : `${cleanNotifyUrl}?notify=1`;
        await fetch(notifyTarget, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${syncSecret}`,
          },
          body: JSON.stringify({
            seats: scopedSeats,
            ...(buildingScope ? { building: buildingScope } : {}),
          }),
        });
      } catch (err) {
        console.warn(
          "[NexusMap] Non-fatal WS notify bridge warning:",
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  return {
    ok: true,
    synced: scopedSeats.length,
    updatedAt: nowIso,
    changedBuildings,
  };
}

async function enrichSeatsWithUsers(
  seats: SeatPresence[]
): Promise<SeatPresence[]> {
  if (!hasRealDatabase() || seats.length === 0) return seats;

  try {
    const logins = Array.from(new Set(seats.map((s) => s.login)));
    const db = getDb();
    const matchedUsers = await db
      .select({
        login: users.login,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(inArray(users.login, logins));

    if (matchedUsers.length === 0) return seats;

    const userByLogin = new Map(
      matchedUsers.map((u) => [u.login.toLowerCase(), u])
    );

    return seats.map((seat) => {
      const matched = userByLogin.get(seat.login.toLowerCase());
      if (!matched) return seat;
      const safeUserAvatar = sanitizeAvatarUrl(matched.avatarUrl);
      return {
        ...seat,
        avatarUrl: seat.avatarUrl || safeUserAvatar,
      };
    });
  } catch {
    // Non-fatal enrichment: always return raw synced seats cleanly
    return seats;
  }
}

export async function getLiveMapForBuilding(
  building: BuildingNumber
): Promise<LiveMapResponse> {
  const totalSeats = getTotalSeatsForBuilding(building);

  let seats: SeatPresence[] = [];
  let lastSyncedAt: string | null = lastSyncedAtIso;

  if (hasRealDatabase()) {
    await ensureStartupSchema();
    try {
      const db = getDb();
      const [rows, metaRows] = await Promise.all([
        db
          .select()
          .from(campusSeats)
          .where(eq(campusSeats.building, building)),
        db
          .select()
          .from(campusMapMeta)
          .where(eq(campusMapMeta.id, 1))
          .limit(1),
      ]);

      seats = rows.map((r) => ({
        seatId: r.seatId.toLowerCase(),
        building: (r.building === 2 ? 2 : 1) as BuildingNumber,
        row: r.row,
        position: r.position,
        login: r.login,
        fullName: r.fullName || r.login,
        avatarUrl: sanitizeAvatarUrl(r.avatarUrl),
        isAuditor: r.isAuditor,
        updatedAt: r.updatedAt.toISOString(),
      }));

      if (metaRows[0]?.lastSyncedAt) {
        lastSyncedAt = metaRows[0].lastSyncedAt.toISOString();
      } else if (rows.length > 0) {
        lastSyncedAt = rows.reduce((latest, r) => {
          const iso = r.updatedAt.toISOString();
          return iso > latest ? iso : latest;
        }, rows[0].updatedAt.toISOString());
      }
      if (lastSyncedAt && (!lastSyncedAtIso || lastSyncedAt > lastSyncedAtIso)) {
        lastSyncedAtIso = lastSyncedAt;
      }
    } catch (err) {
      console.error("[NexusMap] Database read fallback to memory:", err);
      seats = Array.from(memorySeats.values()).filter(
        (s) => s.building === building
      );
    }
  } else {
    seats = Array.from(memorySeats.values()).filter(
      (s) => s.building === building
    );
  }

  const enrichedSeats = await enrichSeatsWithUsers(seats);
  const onlineCount = enrichedSeats.length;
  const auditorCount = enrichedSeats.filter((s) => s.isAuditor).length;

  return {
    building,
    seats: enrichedSeats,
    totalSeats,
    onlineCount,
    auditorCount,
    lastSyncedAt,
  };
}
