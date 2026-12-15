import { z } from "zod";

export type BuildingNumber = 1 | 2;

export const BuildingNumberSchema = z.union([z.literal(1), z.literal(2)]);

export const SeatPresenceSchema = z.object({
  seatId: z.string().min(3).max(64),
  building: BuildingNumberSchema,
  row: z.string().min(1).max(16),
  position: z.number().int().min(1).max(200),
  login: z.string().min(1).max(120),
  fullName: z.string().min(1).max(160),
  avatarUrl: z.string().max(1024),
  isAuditor: z.boolean(),
  updatedAt: z.string().min(1).max(64),
});

export interface SeatPresence {
  seatId: string;       // Always lowercase hostname, e.g. "z1r19s6"
  building: BuildingNumber;
  row: string;          // e.g. "R19"
  position: number;     // e.g. 6
  login: string;        // e.g. "abouzerd"
  fullName: string;     // Default to login if not enriched from users table
  avatarUrl: string;
  isAuditor: boolean;   // Default false
  updatedAt: string;    // ISO timestamp
}

export interface BuildingMapMeta {
  building: BuildingNumber;
  totalSeats: number;
  onlineCount: number;
  auditorCount: number;
}

export interface LiveMapResponse {
  building: BuildingNumber;
  seats: SeatPresence[];
  totalSeats: number;
  onlineCount: number;
  auditorCount: number;
  lastSyncedAt: string | null;
}

export interface CampusMapStateResponse {
  seats: SeatPresence[];
  buildings: Record<BuildingNumber, BuildingMapMeta>;
  totalSeats: number;
  onlineCount: number;
  auditorCount: number;
  updatedAt: string | null;
  lastSyncedAt: string | null;
  syncedBy?: string | null;
  authenticatedUser?: string | null;
}

export const MapSyncPayloadSchema = z.union([
  z.array(z.unknown()),
  z.object({
    seats: z.array(z.unknown()).optional(),
    clusters: z.record(z.string(), z.unknown()).optional(),
    building: BuildingNumberSchema.optional(),
  }),
]);

export interface SyncMapResponse {
  ok: boolean;
  synced: number;
  updatedAt: string;
}

export type ProfileLoginResponse =
  | {
      ok: true;
      user: string;
      synced: number;
      updatedAt: string;
      cached?: boolean;
      source?: "rsc-action" | "ssr-html" | "cache";
      mapSessionToken?: string;
      mapState: CampusMapStateResponse;
    }
  | {
      ok: false;
      code?: string;
      message: string;
    };

export type RefreshMapResponse =
  | ({
      ok: true;
      refreshedFromUpstream: boolean;
      refreshWarning?: string;
    } & CampusMapStateResponse)
  | {
      ok: false;
      code?: string;
      message: string;
    };

export interface PullMapResponse {
  ok: boolean;
  synced: number;
  updatedAt: string | null;
  source?: "rsc-action" | "ssr-html";
  reason?:
    | "missing_cookie"
    | "cloudflare_challenge"
    | "auth_expired"
    | "parse_error"
    | "network_error";
  message?: string;
}

export interface HealthCheckResponse {
  ok: boolean;
  mode: "http-api";
  db: "connected" | "disconnected" | "memory";
}

export type ExtensionPushMapResponse =
  | {
      ok: true;
      onlineCount: number;
      syncedAt: string;
    }
  | {
      ok: false;
      error: string;
    };

export const MAP_STALE_THRESHOLD_MS = 5 * 60 * 1000;

export type LiveMapConnectionStatus = "connecting" | "live" | "stale" | "offline";

export function deriveMapConnectionStatus(params: {
  hasFetchedOnce: boolean;
  hasError: boolean;
  updatedAt: string | null;
  nowMs?: number;
  staleThresholdMs?: number;
}): LiveMapConnectionStatus {
  const {
    hasFetchedOnce,
    hasError,
    updatedAt,
    nowMs = Date.now(),
    staleThresholdMs = MAP_STALE_THRESHOLD_MS,
  } = params;

  if (!hasFetchedOnce) return "connecting";
  if (hasError) return "offline";
  if (!updatedAt) return "stale";

  const parsedTs = Date.parse(updatedAt);
  if (Number.isNaN(parsedTs)) return "stale";

  if (nowMs - parsedTs > staleThresholdMs) {
    return "stale";
  }

  return "live";
}
