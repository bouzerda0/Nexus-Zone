import { z } from "zod";
import type { BuildingNumber, SeatPresence } from "@contracts/nexus-map";

const SeatPresenceSchema = z.object({
  seatId: z.string().min(3).max(64),
  building: z.union([z.literal(1), z.literal(2)]),
  row: z.string().min(1).max(16),
  position: z.number().int().min(1).max(200),
  login: z.string().min(1).max(120),
  fullName: z.string().min(1).max(160),
  avatarUrl: z.string().max(1024),
  isAuditor: z.boolean(),
  updatedAt: z.string().min(1).max(64),
});

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Restricts avatar URLs to http(s) or relative single-slash paths.
 * Blocks javascript:, data:, vbscript:, and protocol-relative // URLs.
 */
export function sanitizeAvatarUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    if (/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
      return `https://learn.zone01oujda.ma/git/avatars/${trimmed}`;
    }
  }

  return "";
}

function findClustersContainer(node: unknown, depth = 0): UnknownRecord | null {
  if (depth > 6) return null;
  if (isRecord(node)) {
    if ("clusters" in node && isRecord(node.clusters)) {
      return node;
    }
    for (const val of Object.values(node)) {
      const found = findClustersContainer(val, depth + 1);
      if (found) return found;
    }
  } else if (Array.isArray(node)) {
    for (const item of node) {
      const found = findClustersContainer(item, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Extracts Next.js App Router SSR Flight text chunks embedded inside
 * `<script>self.__next_f.push([1,"..."])</script>` blocks.
 */
export function extractFlightStreamFromNextHtml(html: string): string {
  const chunks: string[] = [];
  const pushMarker = "self.__next_f.push(";
  let searchFrom = 0;

  while (searchFrom < html.length) {
    const startIdx = html.indexOf(pushMarker, searchFrom);
    if (startIdx === -1) break;

    const openParenIdx = startIdx + pushMarker.length;
    const arrayStart = html.indexOf("[", openParenIdx);
    if (arrayStart === -1) break;

    let inString = false;
    let escaped = false;
    let depth = 0;
    let arrayEnd = -1;

    for (let i = arrayStart; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === "[") {
        depth += 1;
      } else if (ch === "]") {
        depth -= 1;
        if (depth === 0) {
          arrayEnd = i;
          break;
        }
      }
    }

    if (arrayEnd === -1) break;
    searchFrom = arrayEnd + 1;

    const literal = html.slice(arrayStart, arrayEnd + 1);
    try {
      const parsed = JSON.parse(literal) as unknown;
      if (Array.isArray(parsed) && typeof parsed[1] === "string") {
        chunks.push(parsed[1]);
      }
    } catch {
      // Ignore non-JSON push payloads
    }
  }

  return chunks.join("");
}

function parseFlightChunksMap(text: string): Map<string, unknown> {
  const chunkMap = new Map<string, unknown>();
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const lineTrimmed = line.trim();
    if (!lineTrimmed) continue;
    const colonIdx = lineTrimmed.indexOf(":");
    if (colonIdx <= 0) continue;

    const chunkId = lineTrimmed.slice(0, colonIdx).trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(chunkId)) continue;

    const payload = lineTrimmed.slice(colonIdx + 1).trim();
    if (!payload.startsWith("{") && !payload.startsWith("[")) continue;

    try {
      chunkMap.set(chunkId, JSON.parse(payload) as unknown);
    } catch {
      // Ignore non-JSON Flight lines (e.g. I[...] / HL[...])
    }
  }

  return chunkMap;
}

function resolveFlightRef(
  value: unknown,
  chunkMap: Map<string, unknown>,
  depth = 0
): unknown {
  if (depth > 8) return value;

  if (typeof value === "string") {
    const refMatch = value.match(/^\$@?([a-zA-Z0-9_-]+)$/);
    if (refMatch && chunkMap.has(refMatch[1])) {
      return resolveFlightRef(chunkMap.get(refMatch[1]), chunkMap, depth + 1);
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveFlightRef(item, chunkMap, depth + 1));
  }

  if (isRecord(value)) {
    const resolved: UnknownRecord = {};
    for (const [k, v] of Object.entries(value)) {
      resolved[k] = resolveFlightRef(v, chunkMap, depth + 1);
    }
    return resolved;
  }

  return value;
}

/**
 * Extracts the JSON object containing `clusters` from:
 * 1) Direct JSON (`{ clusters }` or nested JSON)
 * 2) Next.js RSC Flight `text/x-component` lines (including `$id` references)
 * 3) Next.js App Router SSR HTML (`self.__next_f.push([1,"..."])`)
 */
export function extractClustersFromRscText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Empty RSC response from Zone01 map endpoint.");
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const direct = JSON.parse(trimmed) as unknown;
      const found = findClustersContainer(direct);
      if (found) return found;
    } catch {
      // Fall through to line-by-line RSC Flight parsing
    }
  }

  const candidateStream = trimmed.includes("self.__next_f.push(")
    ? `${extractFlightStreamFromNextHtml(trimmed)}\n${trimmed}`
    : trimmed;

  const chunkMap = parseFlightChunksMap(candidateStream);

  for (const [, parsed] of chunkMap.entries()) {
    const directFound = findClustersContainer(parsed);
    if (directFound) return directFound;

    const resolved = resolveFlightRef(parsed, chunkMap);
    const resolvedFound = findClustersContainer(resolved);
    if (resolvedFound) return resolvedFound;
  }

  const lines = candidateStream.split(/\r?\n/);
  for (const line of lines) {
    const lineTrimmed = line.trim();
    if (!lineTrimmed || !lineTrimmed.includes('"clusters"')) continue;

    // Next.js Flight lines look like: `1:{"clusters":{...},"activeMachine":{...}}`
    const colonIdx = lineTrimmed.indexOf(":");
    const jsonCandidate =
      colonIdx > 0 && /^[a-zA-Z0-9_-]+$/.test(lineTrimmed.slice(0, colonIdx))
        ? lineTrimmed.slice(colonIdx + 1).trim()
        : lineTrimmed;

    if (!jsonCandidate.startsWith("{") && !jsonCandidate.startsWith("[")) continue;
    try {
      const parsed = JSON.parse(jsonCandidate) as unknown;
      const found = findClustersContainer(resolveFlightRef(parsed, chunkMap));
      if (found) return found;
    } catch {
      // Try next matching line
    }
  }

  throw new Error("No valid clusters JSON payload found in Zone01 RSC Flight response.");
}

function normalizeRowName(rawRow: string): string {
  const cleaned = rawRow.trim().toUpperCase();
  return cleaned.startsWith("R") ? cleaned : `R${cleaned}`;
}

function parseHostnameCoords(
  rawId: string,
  fallbackBuilding?: BuildingNumber,
  fallbackRow?: string,
  fallbackPos?: number
): { seatId: string; building: BuildingNumber; row: string; position: number } | null {
  const lower = rawId
    .trim()
    .toLowerCase()
    .split(".")[0]
    ?.replace(/\s+/g, "") ?? "";

  // Primary Zone01 hostname format: z1r19s6 / z2r4s12 (also accept legacy b1-r19-6)
  const hostMatch = lower.match(/^[zb]?([12])[-_]?r(\d{1,2})[-_]?[sp]?(\d{1,3})$/);
  if (hostMatch) {
    const building = Number(hostMatch[1]) as BuildingNumber;
    const rowNum = Number(hostMatch[2]);
    const position = Number(hostMatch[3]);
    if ((building === 1 || building === 2) && rowNum >= 1 && position >= 1) {
      const row = `R${rowNum}`;
      return {
        seatId: `z${building}r${rowNum}s${position}`,
        building,
        row,
        position,
      };
    }
  }

  const rowHostMatch = lower.match(/^r(\d{1,2})[-_]?[sp]?(\d{1,3})$/);
  if (
    rowHostMatch &&
    (fallbackBuilding === 1 || fallbackBuilding === 2)
  ) {
    const rowNum = Number(rowHostMatch[1]);
    const position = Number(rowHostMatch[2]);
    if (rowNum >= 1 && position >= 1) {
      return {
        seatId: `z${fallbackBuilding}r${rowNum}s${position}`,
        building: fallbackBuilding,
        row: `R${rowNum}`,
        position,
      };
    }
  }

  if (
    (fallbackBuilding === 1 || fallbackBuilding === 2) &&
    fallbackRow &&
    typeof fallbackPos === "number" &&
    Number.isInteger(fallbackPos) &&
    fallbackPos >= 1
  ) {
    const row = normalizeRowName(fallbackRow);
    const rowDigits = row.replace(/^R/i, "");
    if (/^\d+$/.test(rowDigits)) {
      return {
        seatId: `z${fallbackBuilding}r${Number(rowDigits)}s${fallbackPos}`,
        building: fallbackBuilding,
        row,
        position: fallbackPos,
      };
    }
  }

  return null;
}

function parseClusterBuildingKey(key: string): BuildingNumber | null {
  const match = key
    .trim()
    .toLowerCase()
    .match(/^(?:building|cluster|[zb])?[\s_-]*0?([12])$/);
  if (!match) return null;
  const num = Number(match[1]);
  return num === 1 || num === 2 ? num : null;
}

function normalizeFlatEntry(
  entry: unknown,
  buildingHint?: BuildingNumber,
  rowHint?: string,
  posHint?: number
): SeatPresence | null {
  if (!isRecord(entry)) return null;

  const rawHostname =
    (typeof entry.hostname === "string" && entry.hostname) ||
    (typeof entry.seatId === "string" && entry.seatId) ||
    (typeof entry.host === "string" && entry.host) ||
    (typeof entry.workstation === "string" && entry.workstation) ||
    "";

  const entryBuilding =
    typeof entry.building === "number" && (entry.building === 1 || entry.building === 2)
      ? (entry.building as BuildingNumber)
      : buildingHint;

  const entryRow =
    typeof entry.row === "string" && entry.row.trim()
      ? entry.row.trim()
      : rowHint;

  const entryPos =
    typeof entry.position === "number" && Number.isInteger(entry.position)
      ? entry.position
      : posHint;

  const coords = parseHostnameCoords(rawHostname, entryBuilding, entryRow, entryPos);
  if (!coords) return null;

  const rawLogin =
    (typeof entry.login === "string" && entry.login) ||
    (typeof entry.username === "string" && entry.username) ||
    "";
  const login = rawLogin.trim();
  if (!login) return null;

  const rawFullName =
    (typeof entry.fullName === "string" && entry.fullName.trim()) ||
    (typeof entry.name === "string" && entry.name.trim()) ||
    login;

  const rawAvatar = entry.avatarUrl ?? entry.avatar ?? entry.picture ?? "";
  const isAuditor = Boolean(entry.isAuditor ?? entry.auditor ?? false);

  const rawUpdatedAt =
    typeof entry.updatedAt === "string" && !Number.isNaN(Date.parse(entry.updatedAt))
      ? new Date(entry.updatedAt).toISOString()
      : new Date().toISOString();

  const candidate: SeatPresence = {
    seatId: coords.seatId.toLowerCase(),
    building: coords.building,
    row: coords.row,
    position: coords.position,
    login,
    fullName: rawFullName,
    avatarUrl: sanitizeAvatarUrl(rawAvatar),
    isAuditor,
    updatedAt: rawUpdatedAt,
  };

  const validated = SeatPresenceSchema.safeParse(candidate);
  return validated.success ? validated.data : null;
}

function parseClustersObject(clustersObj: unknown): SeatPresence[] {
  if (!isRecord(clustersObj)) {
    throw new Error("Invalid clusters structure in Zone01 map payload.");
  }

  const bySeat = new Map<string, SeatPresence>();

  for (const [clusterKey, rowsMap] of Object.entries(clustersObj)) {
    const clusterBuilding = parseClusterBuildingKey(clusterKey);
    if (!isRecord(rowsMap)) continue;

    for (const [rowKey, seatsMap] of Object.entries(rowsMap)) {
      if (!isRecord(seatsMap)) continue;

      for (const [seatKey, seatEntry] of Object.entries(seatsMap)) {
        const posNum = Number.parseInt(seatKey, 10);
        const normalized = normalizeFlatEntry(
          seatEntry,
          clusterBuilding ?? undefined,
          rowKey,
          Number.isInteger(posNum) && posNum > 0 ? posNum : undefined
        );
        if (normalized) {
          bySeat.set(normalized.seatId, normalized);
        }
      }
    }
  }

  return Array.from(bySeat.values());
}

/**
 * Normalizes:
 * 1) `{ seats: SeatPresence[] }` or `SeatPresence[]`
 * 2) Raw `{ clusters: { z1: { R19: { "6": { login, avatar, hostname } } } } }`
 * 3) Raw Next.js RSC Flight `text/x-component` strings
 */
export function parseZone01MapPayload(raw: unknown): SeatPresence[] {
  let target: unknown = raw;

  if (typeof target === "string") {
    target = extractClustersFromRscText(target);
  }

  if (isRecord(target) && "clusters" in target) {
    return parseClustersObject(target.clusters);
  }

  let items: unknown[];
  if (Array.isArray(target)) {
    items = target;
  } else if (isRecord(target) && Array.isArray(target.seats)) {
    items = target.seats;
  } else {
    throw new Error(
      "Invalid map payload: expected { seats }, { clusters }, or Zone01 RSC Flight text."
    );
  }

  const bySeat = new Map<string, SeatPresence>();
  for (const item of items) {
    const normalized = normalizeFlatEntry(item);
    if (normalized) {
      bySeat.set(normalized.seatId, normalized);
    }
  }

  return Array.from(bySeat.values());
}
