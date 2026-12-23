import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { piscineSnapshots, piscineSnapshotState } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import {
  buildModuleLevelMap,
  isExcludedPiscineEvent,
  normalizePiscineLogin,
  OUJDA_MODULE_EVENT_ID,
  OUJDA_MODULE_PATH,
  parseVerifiedLevel,
  type PiscineSnapshotBundle,
  type PiscineSnapshotPhase,
  type PiscineSnapshotRow,
  type PiscineSnapshotState,
} from "../../src/lib/piscine-status.js";

export const DEFAULT_SNAPSHOT_FINALIZE_DAYS = 7;
export const SNAPSHOT_FINAL_REFRESH_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getSnapshotFinalizeDays(): number {
  const raw = Number(process.env.SNAPSHOT_FINALIZE_DAYS);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 90) {
    return raw;
  }
  return DEFAULT_SNAPSHOT_FINALIZE_DAYS;
}

function hasRealDatabase(): boolean {
  const url = (process.env.DATABASE_URL ?? env.databaseUrl ?? "").trim();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function toSnapshotInt(raw: unknown): number | null {
  const parsed = parseVerifiedLevel(raw);
  if (parsed === null) return null;
  return Math.trunc(parsed);
}

export interface SnapshotWriteRow {
  userLogin: string;
  moduleLevel: number | null;
  piscineLevel: number | null;
}

export interface PiscineSnapshotStore {
  getState(eventId: number): Promise<PiscineSnapshotState | null>;
  listStates(eventIds: number[]): Promise<Record<number, PiscineSnapshotState>>;
  getBundle(eventId: number): Promise<PiscineSnapshotBundle>;
  saveStartSnapshot(eventId: number, rows: SnapshotWriteRow[], capturedAt: Date): Promise<boolean>;
  saveFinalSnapshot(
    eventId: number,
    rows: SnapshotWriteRow[],
    capturedAt: Date,
    lock: boolean
  ): Promise<{ written: boolean; locked: boolean }>;
}

const memoryStates = new Map<number, PiscineSnapshotState>();
const memorySnapshots = new Map<string, PiscineSnapshotRow & { eventId: number; phase: PiscineSnapshotPhase }>();

function makeMemKey(eventId: number, phase: PiscineSnapshotPhase, login: string): string {
  return `${eventId}::${phase}::${login}`;
}

export function createMemorySnapshotStore(): PiscineSnapshotStore {
  const states = new Map<number, PiscineSnapshotState>();
  const rows = new Map<string, PiscineSnapshotRow & { eventId: number; phase: PiscineSnapshotPhase }>();
  return buildMemoryStoreFromMaps(states, rows);
}

function buildMemoryStoreFromMaps(
  states: Map<number, PiscineSnapshotState>,
  rows: Map<string, PiscineSnapshotRow & { eventId: number; phase: PiscineSnapshotPhase }>
): PiscineSnapshotStore {
  return {
    async getState(eventId) {
      const s = states.get(eventId);
      return s ? { ...s } : null;
    },
    async listStates(eventIds) {
      const out: Record<number, PiscineSnapshotState> = {};
      for (const id of eventIds) {
        const s = states.get(id);
        if (s) out[id] = { ...s };
      }
      return out;
    },
    async getBundle(eventId) {
      const state = states.get(eventId) ?? null;
      const startByLogin: Record<string, PiscineSnapshotRow> = {};
      const finalByLogin: Record<string, PiscineSnapshotRow> = {};
      for (const entry of rows.values()) {
        if (entry.eventId !== eventId) continue;
        const clean: PiscineSnapshotRow = {
          userLogin: entry.userLogin,
          moduleLevel: entry.moduleLevel,
          piscineLevel: entry.piscineLevel,
          capturedAt: entry.capturedAt ?? null,
        };
        if (entry.phase === "start") startByLogin[entry.userLogin] = clean;
        else finalByLogin[entry.userLogin] = clean;
      }
      return { state: state ? { ...state } : null, startByLogin, finalByLogin };
    },
    async saveStartSnapshot(eventId, inputRows, capturedAt) {
      const existing = states.get(eventId);
      if (existing?.startCapturedAt) return false;
      const iso = capturedAt.toISOString();
      for (const r of inputRows) {
        const login = normalizePiscineLogin(r.userLogin);
        if (!login) continue;
        const key = makeMemKey(eventId, "start", login);
        if (!rows.has(key)) {
          rows.set(key, {
            eventId,
            phase: "start",
            userLogin: login,
            moduleLevel: r.moduleLevel,
            piscineLevel: r.piscineLevel,
            capturedAt: iso,
          });
        }
      }
      states.set(eventId, {
        eventId,
        startCapturedAt: iso,
        finalUpdatedAt: existing?.finalUpdatedAt ?? null,
        isLocked: existing?.isLocked ?? false,
      });
      return true;
    },
    async saveFinalSnapshot(eventId, inputRows, capturedAt, lock) {
      const existing = states.get(eventId);
      if (existing?.isLocked) return { written: false, locked: true };
      const iso = capturedAt.toISOString();
      for (const r of inputRows) {
        const login = normalizePiscineLogin(r.userLogin);
        if (!login) continue;
        const key = makeMemKey(eventId, "final", login);
        rows.set(key, {
          eventId,
          phase: "final",
          userLogin: login,
          moduleLevel: r.moduleLevel,
          piscineLevel: r.piscineLevel,
          capturedAt: iso,
        });
      }
      states.set(eventId, {
        eventId,
        startCapturedAt: existing?.startCapturedAt ?? null,
        finalUpdatedAt: iso,
        isLocked: lock,
      });
      return { written: true, locked: lock };
    },
  };
}

const fallbackMemoryStore = buildMemoryStoreFromMaps(memoryStates, memorySnapshots);

function mapStateRow(r: {
  eventId: number;
  startCapturedAt: Date | null;
  finalUpdatedAt: Date | null;
  isLocked: boolean;
}): PiscineSnapshotState {
  return {
    eventId: r.eventId,
    startCapturedAt: r.startCapturedAt ? r.startCapturedAt.toISOString() : null,
    finalUpdatedAt: r.finalUpdatedAt ? r.finalUpdatedAt.toISOString() : null,
    isLocked: Boolean(r.isLocked),
  };
}

export const defaultSnapshotStore: PiscineSnapshotStore = {
  async getState(eventId) {
    if (!hasRealDatabase()) return fallbackMemoryStore.getState(eventId);
    await ensureStartupSchema();
    const db = getDb();
    const [row] = await db
      .select()
      .from(piscineSnapshotState)
      .where(eq(piscineSnapshotState.eventId, eventId))
      .limit(1);
    return row ? mapStateRow(row) : null;
  },

  async listStates(eventIds) {
    if (eventIds.length === 0) return {};
    if (!hasRealDatabase()) return fallbackMemoryStore.listStates(eventIds);
    await ensureStartupSchema();
    const db = getDb();
    const rows = await db
      .select()
      .from(piscineSnapshotState)
      .where(inArray(piscineSnapshotState.eventId, eventIds));
    const out: Record<number, PiscineSnapshotState> = {};
    for (const r of rows) {
      out[r.eventId] = mapStateRow(r);
    }
    return out;
  },

  async getBundle(eventId) {
    if (!hasRealDatabase()) return fallbackMemoryStore.getBundle(eventId);
    await ensureStartupSchema();
    const db = getDb();
    const [[stateRow], snapRows] = await Promise.all([
      db
        .select()
        .from(piscineSnapshotState)
        .where(eq(piscineSnapshotState.eventId, eventId))
        .limit(1),
      db
        .select()
        .from(piscineSnapshots)
        .where(eq(piscineSnapshots.eventId, eventId)),
    ]);

    const startByLogin: Record<string, PiscineSnapshotRow> = {};
    const finalByLogin: Record<string, PiscineSnapshotRow> = {};
    for (const row of snapRows) {
      const login = normalizePiscineLogin(row.userLogin);
      const item: PiscineSnapshotRow = {
        userLogin: login,
        moduleLevel: row.moduleLevel ?? null,
        piscineLevel: row.piscineLevel ?? null,
        capturedAt: row.capturedAt ? row.capturedAt.toISOString() : null,
      };
      if (row.phase === "start") startByLogin[login] = item;
      else if (row.phase === "final") finalByLogin[login] = item;
    }

    return {
      state: stateRow ? mapStateRow(stateRow) : null,
      startByLogin,
      finalByLogin,
    };
  },

  async saveStartSnapshot(eventId, inputRows, capturedAt) {
    if (!hasRealDatabase()) return fallbackMemoryStore.saveStartSnapshot(eventId, inputRows, capturedAt);
    await ensureStartupSchema();
    const db = getDb();

    return db.transaction(async (tx) => {
      await tx
        .insert(piscineSnapshotState)
        .values({ eventId, startCapturedAt: null, finalUpdatedAt: null, isLocked: false })
        .onConflictDoNothing({ target: piscineSnapshotState.eventId });

      const claimed = await tx
        .update(piscineSnapshotState)
        .set({ startCapturedAt: capturedAt })
        .where(
          and(
            eq(piscineSnapshotState.eventId, eventId),
            isNull(piscineSnapshotState.startCapturedAt)
          )
        )
        .returning({ eventId: piscineSnapshotState.eventId });

      if (claimed.length === 0) return false;

      const values = inputRows
        .map((r) => ({
          eventId,
          phase: "start" as const,
          userLogin: normalizePiscineLogin(r.userLogin),
          moduleLevel: r.moduleLevel,
          piscineLevel: r.piscineLevel,
          capturedAt,
        }))
        .filter((r) => r.userLogin.length > 0);

      for (let i = 0; i < values.length; i += 250) {
        await tx
          .insert(piscineSnapshots)
          .values(values.slice(i, i + 250))
          .onConflictDoNothing({
            target: [piscineSnapshots.eventId, piscineSnapshots.phase, piscineSnapshots.userLogin],
          });
      }
      return true;
    });
  },

  async saveFinalSnapshot(eventId, inputRows, capturedAt, lock) {
    if (!hasRealDatabase()) {
      return fallbackMemoryStore.saveFinalSnapshot(eventId, inputRows, capturedAt, lock);
    }
    await ensureStartupSchema();
    const db = getDb();

    return db.transaction(async (tx) => {
      await tx
        .insert(piscineSnapshotState)
        .values({ eventId, startCapturedAt: null, finalUpdatedAt: null, isLocked: false })
        .onConflictDoNothing({ target: piscineSnapshotState.eventId });

      const claimed = await tx
        .update(piscineSnapshotState)
        .set({
          finalUpdatedAt: capturedAt,
          isLocked: lock,
        })
        .where(
          and(
            eq(piscineSnapshotState.eventId, eventId),
            eq(piscineSnapshotState.isLocked, false)
          )
        )
        .returning({ eventId: piscineSnapshotState.eventId });

      if (claimed.length === 0) return { written: false, locked: true };

      const values = inputRows
        .map((r) => ({
          eventId,
          phase: "final" as const,
          userLogin: normalizePiscineLogin(r.userLogin),
          moduleLevel: r.moduleLevel,
          piscineLevel: r.piscineLevel,
          capturedAt,
        }))
        .filter((r) => r.userLogin.length > 0);

      for (let i = 0; i < values.length; i += 250) {
        await tx
          .insert(piscineSnapshots)
          .values(values.slice(i, i + 250))
          .onConflictDoUpdate({
            target: [piscineSnapshots.eventId, piscineSnapshots.phase, piscineSnapshots.userLogin],
            set: {
              moduleLevel: sql`excluded.module_level`,
              piscineLevel: sql`excluded.piscine_level`,
              capturedAt: sql`excluded.captured_at`,
            },
          });
      }

      return { written: true, locked: lock };
    });
  },
};

export interface IntraEventSnapshotData {
  eventId: number;
  path: string;
  objectType: string | null;
  startAt: string | null;
  endAt: string | null;
  moduleEventId: number;
  rows: SnapshotWriteRow[];
}

export async function fetchEventSnapshotDataFromIntra(params: {
  intraJwt: string;
  eventId: number;
  fetchImpl?: typeof fetch;
}): Promise<IntraEventSnapshotData | null> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const intraBase = (process.env.INTRA_DOMAIN || env.intraDomain).replace(/\/$/, "");
  const gqlUrl = `${intraBase}/api/graphql-engine/v1/graphql`;

  const postGql = async <T>(query: string, variables: Record<string, unknown>): Promise<T | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetchFn(gqlUrl, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${params.intraJwt}`,
        },
        body: JSON.stringify({ query, variables }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: T; errors?: unknown[] };
      if (json.errors?.length || !json.data) return null;
      return json.data;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const primary = await postGql<{
    event?: Array<{
      id?: number;
      path?: string | null;
      startAt?: string | null;
      endAt?: string | null;
      object?: { type?: string | null } | null;
    }>;
    moduleEvent?: Array<{ id?: number | null }>;
    piscineUsers?: Array<{ userLogin?: string | null; level?: unknown }>;
    moduleUsers?: Array<{ userLogin?: string | null; level?: unknown }>;
  }>(
    `
    query CapturePiscineSnapshot($eventId: Int!, $moduleEventId: Int!, $modulePath: String!) {
      event(where: { id: { _eq: $eventId } }, limit: 1) {
        id
        path
        startAt
        endAt
        object {
          type
        }
      }
      moduleEvent: event(where: { path: { _eq: $modulePath } }, limit: 1) {
        id
      }
      piscineUsers: event_user(where: { eventId: { _eq: $eventId } }) {
        userLogin
        level
      }
      moduleUsers: event_user(where: { eventId: { _eq: $moduleEventId } }) {
        userLogin
        level
      }
    }
    `,
    {
      eventId: params.eventId,
      moduleEventId: OUJDA_MODULE_EVENT_ID,
      modulePath: OUJDA_MODULE_PATH,
    }
  );

  const eventRow = primary?.event?.[0];
  if (!eventRow || !eventRow.path) return null;
  const objType = eventRow.object?.type?.trim().toLowerCase() ?? null;
  if (objType !== "piscine") return null;

  const resolvedModuleEventId =
    typeof primary.moduleEvent?.[0]?.id === "number" && primary.moduleEvent[0].id > 0
      ? primary.moduleEvent[0].id
      : OUJDA_MODULE_EVENT_ID;

  let moduleUsersRaw = primary.moduleUsers ?? [];
  if (resolvedModuleEventId !== OUJDA_MODULE_EVENT_ID) {
    const modRes = await postGql<{
      moduleUsers?: Array<{ userLogin?: string | null; level?: unknown }>;
    }>(
      `
      query CaptureResolvedModuleUsers($moduleEventId: Int!) {
        moduleUsers: event_user(where: { eventId: { _eq: $moduleEventId } }) {
          userLogin
          level
        }
      }
      `,
      { moduleEventId: resolvedModuleEventId }
    );
    if (modRes?.moduleUsers) {
      moduleUsersRaw = modRes.moduleUsers;
    }
  }

  const moduleLevels = buildModuleLevelMap(moduleUsersRaw);
  const piscineByLogin = new Map<string, number | null>();

  for (const row of primary.piscineUsers ?? []) {
    if (!row?.userLogin) continue;
    const login = normalizePiscineLogin(row.userLogin);
    if (!login) continue;
    const lvl = toSnapshotInt(row.level);
    const existing = piscineByLogin.get(login);
    if (existing === undefined || (lvl !== null && (existing === null || lvl > existing))) {
      piscineByLogin.set(login, lvl);
    }
  }

  const rows: SnapshotWriteRow[] = [];
  for (const [login, piscineLevel] of piscineByLogin.entries()) {
    const modLvl = moduleLevels.get(login);
    rows.push({
      userLogin: login,
      moduleLevel: modLvl !== undefined ? Math.trunc(modLvl) : null,
      piscineLevel,
    });
  }

  return {
    eventId: params.eventId,
    path: eventRow.path,
    objectType: objType,
    startAt: eventRow.startAt ?? null,
    endAt: eventRow.endAt ?? null,
    moduleEventId: resolvedModuleEventId,
    rows,
  };
}

export type SnapshotTriggerAction =
  | "start_captured"
  | "final_captured"
  | "final_locked"
  | "locked_skip"
  | "fresh_skip"
  | "start_exists"
  | "upcoming_skip"
  | "excluded_skip"
  | "in_flight_skip"
  | "fetch_failed";

export interface SnapshotTriggerResult {
  eventId: number;
  action: SnapshotTriggerAction;
  rowCount: number;
  isLocked: boolean;
}

const inFlightSnapshots = new Map<number, Promise<SnapshotTriggerResult>>();

export async function runOpportunisticSnapshot(params: {
  eventId: number;
  intraJwt: string;
  nowMs?: number;
  finalizeDays?: number;
  store?: PiscineSnapshotStore;
  fetchEventData?: (args: {
    intraJwt: string;
    eventId: number;
  }) => Promise<IntraEventSnapshotData | null>;
}): Promise<SnapshotTriggerResult> {
  const { eventId, intraJwt } = params;
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return { eventId, action: "excluded_skip", rowCount: 0, isLocked: false };
  }

  const existingTask = inFlightSnapshots.get(eventId);
  if (existingTask) {
    return { eventId, action: "in_flight_skip", rowCount: 0, isLocked: false };
  }

  const store = params.store ?? defaultSnapshotStore;
  const fetchEventData = params.fetchEventData ?? fetchEventSnapshotDataFromIntra;
  const nowMs = params.nowMs ?? Date.now();
  const finalizeDays = params.finalizeDays ?? getSnapshotFinalizeDays();

  const task = (async (): Promise<SnapshotTriggerResult> => {
    const state = await store.getState(eventId);
    if (state?.isLocked) {
      return { eventId, action: "locked_skip", rowCount: 0, isLocked: true };
    }

    const data = await fetchEventData({ intraJwt, eventId });
    if (!data) {
      return { eventId, action: "fetch_failed", rowCount: 0, isLocked: false };
    }

    if (
      isExcludedPiscineEvent({
        id: data.eventId,
        path: data.path,
        startDate: data.startAt,
        endDate: data.endAt,
      })
    ) {
      return { eventId, action: "excluded_skip", rowCount: 0, isLocked: false };
    }

    const startMs = data.startAt ? Date.parse(data.startAt) : Number.NaN;
    const endMs = data.endAt ? Date.parse(data.endAt) : Number.NaN;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      return { eventId, action: "excluded_skip", rowCount: 0, isLocked: false };
    }

    if (nowMs < startMs) {
      return { eventId, action: "upcoming_skip", rowCount: 0, isLocked: false };
    }

    const nowDate = new Date(nowMs);

    if (nowMs >= startMs && nowMs <= endMs) {
      if (state?.startCapturedAt) {
        return { eventId, action: "start_exists", rowCount: 0, isLocked: false };
      }
      const saved = await store.saveStartSnapshot(eventId, data.rows, nowDate);
      return {
        eventId,
        action: saved ? "start_captured" : "start_exists",
        rowCount: saved ? data.rows.length : 0,
        isLocked: false,
      };
    }

    // Completed edition: nowMs > endMs && !state?.isLocked
    const shouldLock = nowMs > endMs + finalizeDays * DAY_MS;
    const finalUpdatedMs = state?.finalUpdatedAt ? Date.parse(state.finalUpdatedAt) : Number.NaN;
    const isFresh = Number.isFinite(finalUpdatedMs) && nowMs - finalUpdatedMs < SNAPSHOT_FINAL_REFRESH_MS;

    if (isFresh && !shouldLock) {
      return { eventId, action: "fresh_skip", rowCount: 0, isLocked: false };
    }

    const result = await store.saveFinalSnapshot(eventId, data.rows, nowDate, shouldLock);
    if (!result.written) {
      return { eventId, action: "locked_skip", rowCount: 0, isLocked: true };
    }
    return {
      eventId,
      action: result.locked ? "final_locked" : "final_captured",
      rowCount: data.rows.length,
      isLocked: result.locked,
    };
  })().finally(() => {
    inFlightSnapshots.delete(eventId);
  });

  inFlightSnapshots.set(eventId, task);
  return task;
}

export function scheduleOpportunisticSnapshot(params: {
  eventId: number;
  intraJwt: string;
  store?: PiscineSnapshotStore;
  fetchEventData?: (args: {
    intraJwt: string;
    eventId: number;
  }) => Promise<IntraEventSnapshotData | null>;
}): void {
  void runOpportunisticSnapshot(params).catch((err) => {
    console.error("[piscine-snapshots] Background capture failed:", err instanceof Error ? err.message : "unknown");
  });
}
