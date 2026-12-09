export type BuildingNumber = 1 | 2;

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

export interface LiveMapResponse {
  building: BuildingNumber;
  seats: SeatPresence[];
  totalSeats: number;
  onlineCount: number;
  auditorCount: number;
  lastSyncedAt: string | null;
}

export interface SyncMapResponse {
  ok: boolean;
  synced: number;
  updatedAt: string;
  changedBuildings?: BuildingNumber[];
}
