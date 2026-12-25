import type { Hono, Context } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { and, eq } from "drizzle-orm";
import { piscineOutcomes } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "../lib/env.js";
import { verifyNexusBearerAuth, verifyZone01IntraJwt } from "../lib/auth-helpers.js";
import {
  findPiscinePassRule,
  findPostCheckpointGateException,
  isRootPiscineVerdictRecord,
  parseVerifiedLevel,
  resolvePiscineStatus,
  type CachedPiscineOutcome,
  type PiscineGraphqlVerdict,
  type PiscineOutcomeStatus,
  type PiscineSnapshotBundle,
  type PiscineSnapshotState,
} from "../../src/lib/piscine-status.js";
import {
  defaultSnapshotStore,
  runOpportunisticSnapshot,
  scheduleOpportunisticSnapshot,
  type IntraEventSnapshotData,
  type PiscineSnapshotStore,
  type SnapshotTriggerResult,
} from "../lib/piscine-snapshots.js";

const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate, max-age=0";
const PISCINE_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const LOGIN_RE = /^[a-zA-Z0-9._-]{1,64}$/;

const memoryPiscineOutcomes = new Map<string, CachedPiscineOutcome>();

function makeMemoryKey(userLogin: string, piscineKey: string): string {
  return `${userLogin.toLowerCase()}::${piscineKey.toLowerCase()}`;
}

function hasRealDatabase(): boolean {
  const url = (process.env.DATABASE_URL ?? env.databaseUrl ?? "").trim();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function applyNoStoreHeaders(c: Context): void {
  c.header("Cache-Control", NO_STORE_CACHE_CONTROL);
  c.header("Pragma", "no-cache");
}

function extractIntraBearerToken(c: Context): string | null {
  const xIntra = c.req.header("x-intra-token")?.trim();
  if (xIntra) return xIntra;
  const auth = c.req.header("authorization")?.trim();
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function normalizePiscineKey(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizeLogin(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizeOutcomeStatus(raw: string): PiscineOutcomeStatus {
  if (raw === "passed" || raw === "failed" || raw === "in_progress" || raw === "review") return raw;
  return "unknown";
}

export async function listPiscineOutcomes(
  piscineKey: string,
  eventId?: number | null
): Promise<CachedPiscineOutcome[]> {
  const cleanKey = normalizePiscineKey(piscineKey);
  if (!hasRealDatabase()) {
    const out: CachedPiscineOutcome[] = [];
    for (const row of memoryPiscineOutcomes.values()) {
      if (row.piscineKey !== cleanKey) continue;
      if (eventId && row.eventId && row.eventId !== eventId) continue;
      out.push(row);
    }
    return out;
  }

  await ensureStartupSchema();
  const db = getDb();
  const rows =
    typeof eventId === "number" && Number.isFinite(eventId)
      ? await db
          .select()
          .from(piscineOutcomes)
          .where(
            and(
              eq(piscineOutcomes.piscineKey, cleanKey),
              eq(piscineOutcomes.eventId, eventId)
            )
          )
      : await db
          .select()
          .from(piscineOutcomes)
          .where(eq(piscineOutcomes.piscineKey, cleanKey));

  return rows.map((r) => ({
    userLogin: r.userLogin,
    piscineKey: r.piscineKey,
    eventId: r.eventId ?? null,
    level: parseVerifiedLevel(r.level),
    status: normalizeOutcomeStatus(r.status),
    source: r.source,
    updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
  }));
}

export async function upsertPiscineOutcome(input: {
  userLogin: string;
  piscineKey: string;
  eventId: number | null;
  level: number | null;
  status: PiscineOutcomeStatus;
  source: string;
}): Promise<CachedPiscineOutcome> {
  const userLogin = normalizeLogin(input.userLogin);
  const piscineKey = normalizePiscineKey(input.piscineKey);
  const level = parseVerifiedLevel(input.level);
  const now = new Date();

  if (!hasRealDatabase()) {
    const saved: CachedPiscineOutcome = {
      userLogin,
      piscineKey,
      eventId: input.eventId,
      level,
      status: input.status,
      source: input.source,
      updatedAt: now.toISOString(),
    };
    memoryPiscineOutcomes.set(makeMemoryKey(userLogin, piscineKey), saved);
    return saved;
  }

  await ensureStartupSchema();
  const db = getDb();
  const [row] = await db
    .insert(piscineOutcomes)
    .values({
      userLogin,
      piscineKey,
      eventId: input.eventId,
      level,
      status: input.status,
      source: input.source,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [piscineOutcomes.userLogin, piscineOutcomes.piscineKey],
      set: {
        eventId: input.eventId,
        level,
        status: input.status,
        source: input.source,
        updatedAt: now,
      },
    })
    .returning();

  return {
    userLogin: row?.userLogin ?? userLogin,
    piscineKey: row?.piscineKey ?? piscineKey,
    eventId: row?.eventId ?? input.eventId,
    level: parseVerifiedLevel(row?.level ?? level),
    status: normalizeOutcomeStatus(row?.status ?? input.status),
    source: row?.source ?? input.source,
    updatedAt: (row?.updatedAt ?? now).toISOString(),
  };
}

export interface OwnPiscineSnapshot {
  eventId: number;
  level: number | null;
  moduleLevel?: number | null;
  gateLevel?: number | null;
  hasGateEntry?: boolean;
  graphqlVerdict: PiscineGraphqlVerdict | null;
  path: string | null;
  objectId: number | null;
  endDate: string | null;
}

async function fetchOwnGateEventLevel(params: {
  intraBase: string;
  intraJwt: string;
  gateEventId: number;
  userLogin: string;
  fetchFn: typeof fetch;
}): Promise<{ hasGateEntry?: boolean; gateLevel?: number | null }> {
  const gateQuery = `
    query OwnGateEventLevel($gateEventId: Int!, $login: String!) {
      event_user(
        where: { eventId: { _eq: $gateEventId }, userLogin: { _eq: $login } }
        order_by: { level: desc }
        limit: 5
      ) {
        level
        userLogin
      }
    }
  `;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await params
      .fetchFn(`${params.intraBase}/api/graphql-engine/v1/graphql`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${params.intraJwt}`,
        },
        body: JSON.stringify({
          query: gateQuery,
          variables: { gateEventId: params.gateEventId, login: params.userLogin },
        }),
      })
      .finally(() => clearTimeout(timer));

    if (!res.ok) return {};
    const json = (await res.json()) as {
      data?: {
        event_user?: Array<{ level?: number | string | null; userLogin?: string }>;
      };
      errors?: unknown[];
    };
    if (Array.isArray(json.errors) && json.errors.length > 0 && !json.data?.event_user) {
      return {};
    }
    if (!Array.isArray(json.data?.event_user)) {
      return {};
    }

    const targetLogin = params.userLogin.trim().toLowerCase();
    const matching = json.data.event_user.filter(
      (row) => !row.userLogin || row.userLogin.trim().toLowerCase() === targetLogin
    );
    if (matching.length === 0) {
      return { hasGateEntry: false, gateLevel: null };
    }

    let bestGateLevel: number | null = null;
    for (const row of matching) {
      const lvl = parseVerifiedLevel(row.level);
      if (lvl !== null && (bestGateLevel === null || lvl > bestGateLevel)) {
        bestGateLevel = lvl;
      }
    }
    return { hasGateEntry: true, gateLevel: bestGateLevel };
  } catch {
    return {};
  }
}

export async function fetchOwnPiscineSnapshotFromIntra(params: {
  intraJwt: string;
  userLogin: string;
  eventId: number;
  fetchImpl?: typeof fetch;
}): Promise<OwnPiscineSnapshot | null> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const intraBase = (process.env.INTRA_DOMAIN || env.intraDomain).replace(/\/$/, "");
  const rustFallbackPath =
    params.eventId === 667 ? "/oujda/module/piscine-rust" : null;
  const moduleEventId =
    findPiscinePassRule({ eventId: params.eventId, path: rustFallbackPath })?.sourceEventId ?? 41;
  const query = moduleEventId
    ? `
    query OwnPiscineSnapshot($eventId: Int!, $moduleEventId: Int!, $login: String!) {
      event(where: { id: { _eq: $eventId } }, limit: 1) {
        id
        path
        endAt
        object {
          id
          type
        }
      }
      event_user(
        where: { eventId: { _eq: $eventId }, userLogin: { _eq: $login } }
        order_by: { level: desc }
        limit: 5
      ) {
        level
        userLogin
      }
      moduleUsers: event_user(
        where: { eventId: { _eq: $moduleEventId }, userLogin: { _eq: $login } }
        order_by: { level: desc }
        limit: 5
      ) {
        level
        userLogin
      }
      progress(
        where: { eventId: { _eq: $eventId }, userLogin: { _eq: $login } }
        order_by: { updatedAt: desc }
        limit: 100
      ) {
        objectId
        grade
        isDone
        path
        updatedAt
        object {
          id
          type
        }
      }
      result(
        where: { eventId: { _eq: $eventId }, user: { login: { _eq: $login } } }
        order_by: { updatedAt: desc }
        limit: 100
      ) {
        objectId
        grade
        path
        updatedAt
        object {
          id
          type
        }
      }
    }
  `
    : `
    query OwnPiscineSnapshot($eventId: Int!, $login: String!) {
      event(where: { id: { _eq: $eventId } }, limit: 1) {
        id
        path
        endAt
        object {
          id
          type
        }
      }
      event_user(
        where: { eventId: { _eq: $eventId }, userLogin: { _eq: $login } }
        order_by: { level: desc }
        limit: 5
      ) {
        level
        userLogin
      }
      progress(
        where: { eventId: { _eq: $eventId }, userLogin: { _eq: $login } }
        order_by: { updatedAt: desc }
        limit: 100
      ) {
        objectId
        grade
        isDone
        path
        updatedAt
        object {
          id
          type
        }
      }
      result(
        where: { eventId: { _eq: $eventId }, user: { login: { _eq: $login } } }
        order_by: { updatedAt: desc }
        limit: 100
      ) {
        objectId
        grade
        path
        updatedAt
        object {
          id
          type
        }
      }
    }
  `;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const variables = moduleEventId
      ? { eventId: params.eventId, moduleEventId, login: params.userLogin }
      : { eventId: params.eventId, login: params.userLogin };
    const res = await fetchFn(`${intraBase}/api/graphql-engine/v1/graphql`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${params.intraJwt}`,
      },
      body: JSON.stringify({
        query,
        variables,
      }),
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        event?: Array<{ id?: number; path?: string; endAt?: string; object?: { id?: number; type?: string } }>;
        event_user?: Array<{ level?: number | string | null; userLogin?: string }>;
        moduleUsers?: Array<{ level?: number | string | null; userLogin?: string }>;
        progress?: Array<{
          objectId?: number | null;
          grade?: number | null;
          isDone?: boolean | null;
          path?: string | null;
          updatedAt?: string | null;
          object?: { id?: number | null; type?: string | null } | null;
        }>;
        result?: Array<{
          objectId?: number | null;
          grade?: number | null;
          path?: string | null;
          updatedAt?: string | null;
          object?: { id?: number | null; type?: string | null } | null;
        }>;
      };
      errors?: unknown[];
    };

    const eventRow = json.data?.event?.[0];
    const eventUsers = Array.isArray(json.data?.event_user) ? json.data!.event_user! : [];
    const moduleUsers = Array.isArray(json.data?.moduleUsers) ? json.data!.moduleUsers! : [];
    const progressRows = Array.isArray(json.data?.progress) ? json.data!.progress! : [];
    const resultRows = Array.isArray(json.data?.result) ? json.data!.result! : [];

    let bestLevel: number | null = null;
    for (const row of eventUsers) {
      if (row.userLogin && row.userLogin.trim().toLowerCase() !== params.userLogin.trim().toLowerCase()) continue;
      const lvl = parseVerifiedLevel(row.level);
      if (lvl !== null && (bestLevel === null || lvl > bestLevel)) {
        bestLevel = lvl;
      }
    }

    let bestModuleLevel: number | null = null;
    for (const row of moduleUsers) {
      if (row.userLogin && row.userLogin.trim().toLowerCase() !== params.userLogin.trim().toLowerCase()) continue;
      const lvl = parseVerifiedLevel(row.level);
      if (lvl !== null && (bestModuleLevel === null || lvl > bestModuleLevel)) {
        bestModuleLevel = lvl;
      }
    }

    const sessionRef = {
      objectId: typeof eventRow?.object?.id === "number" ? eventRow.object.id : null,
      path: eventRow?.path ?? null,
    };

    const verdictRef: { current: (PiscineGraphqlVerdict & { ts: number }) | null } = {
      current: null,
    };
    const considerVerdict = (rec: {
      objectId?: number | null;
      grade?: number | null;
      isDone?: boolean | null;
      path?: string | null;
      updatedAt?: string | null;
      object?: { id?: number | null; type?: string | null } | null;
    }) => {
      if (!isRootPiscineVerdictRecord(rec, sessionRef)) return;
      const ts = rec.updatedAt ? Date.parse(rec.updatedAt) : 0;
      const grade =
        typeof rec.grade === "number" && Number.isFinite(rec.grade) ? rec.grade : null;
      const isDone = Boolean(rec.isDone ?? (grade !== null && grade >= 1));
      const prev = verdictRef.current;
      if (!prev || ts >= prev.ts) {
        verdictRef.current = {
          grade: grade ?? prev?.grade ?? null,
          isDone: Boolean(prev?.isDone || isDone),
          ts: Number.isFinite(ts) ? ts : 0,
        };
      }
    };

    for (const p of progressRows) considerVerdict(p);
    for (const r of resultRows) considerVerdict(r);

    const gateConfig = findPostCheckpointGateException(params.eventId);
    const gateResult = gateConfig
      ? await fetchOwnGateEventLevel({
          intraBase,
          intraJwt: params.intraJwt,
          gateEventId: gateConfig.gateEventId,
          userLogin: params.userLogin,
          fetchFn,
        })
      : {};

    const verdict = verdictRef.current;
    if (bestLevel === null && bestModuleLevel === null && !verdict && !gateResult.hasGateEntry) {
      return null;
    }

    return {
      eventId: params.eventId,
      level: bestLevel,
      moduleLevel: bestModuleLevel,
      ...(gateResult.hasGateEntry !== undefined
        ? { hasGateEntry: gateResult.hasGateEntry, gateLevel: gateResult.gateLevel ?? null }
        : {}),
      graphqlVerdict: verdict
        ? { grade: verdict.grade, isDone: verdict.isDone }
        : null,
      path: eventRow?.path ?? null,
      objectId: sessionRef.objectId,
      endDate: eventRow?.endAt ?? null,
    };
  } catch {
    return null;
  }
}

export interface PiscineOutcomesRouteDeps {
  verifyAuth?: (authHeader: string | undefined) => Promise<{ login: string } | null>;
  verifyIntraJwt?: (authHeader: string | undefined) => Promise<{ login: string } | null>;
  fetchOwnSnapshot?: (params: {
    intraJwt: string;
    userLogin: string;
    eventId: number;
  }) => Promise<OwnPiscineSnapshot | null>;
  listOutcomes?: (piscineKey: string, eventId?: number | null) => Promise<CachedPiscineOutcome[]>;
  saveOutcome?: (input: {
    userLogin: string;
    piscineKey: string;
    eventId: number | null;
    level: number | null;
    status: PiscineOutcomeStatus;
    source: string;
  }) => Promise<CachedPiscineOutcome>;
  snapshotStore?: PiscineSnapshotStore;
  fetchSnapshotEventData?: (args: {
    intraJwt: string;
    eventId: number;
  }) => Promise<IntraEventSnapshotData | null>;
  awaitSnapshotTrigger?: boolean;
}

export async function handleGetPiscineOutcomes(
  c: Context,
  deps?: PiscineOutcomesRouteDeps
) {
  applyNoStoreHeaders(c);

  const auth = await (deps?.verifyAuth ?? verifyNexusBearerAuth)(c.req.header("authorization"));
  if (!auth?.login) {
    return c.json({ ok: false, error: "Authentication required." }, 401);
  }

  const rawKey = c.req.query("piscineKey")?.trim() ?? "";
  if (!PISCINE_KEY_RE.test(rawKey)) {
    return c.json({ ok: false, error: "Invalid piscineKey parameter." }, 400);
  }

  const rawEventId = c.req.query("eventId")?.trim();
  let eventId: number | null = null;
  if (rawEventId) {
    const parsed = Number(rawEventId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return c.json({ ok: false, error: "Invalid eventId parameter." }, 400);
    }
    eventId = parsed;
  }

  try {
    const outcomes = await (deps?.listOutcomes ?? listPiscineOutcomes)(rawKey, eventId);
    return c.json({ ok: true, outcomes }, 200);
  } catch (err) {
    console.error("[piscine-outcomes] GET failed:", err);
    return c.json({ ok: false, error: "Failed to load cached piscine outcomes." }, 500);
  }
}

export async function handleSyncOwnPiscineOutcome(
  c: Context,
  deps?: PiscineOutcomesRouteDeps
) {
  applyNoStoreHeaders(c);

  const intraToken = extractIntraBearerToken(c);
  if (!intraToken) {
    return c.json({ ok: false, error: "Zone01 bearer token required." }, 401);
  }

  const auth = await (deps?.verifyIntraJwt ?? verifyZone01IntraJwt)(`Bearer ${intraToken}`);
  if (!auth?.login || !LOGIN_RE.test(auth.login.trim())) {
    return c.json({ ok: false, error: "Invalid or expired Zone01 JWT." }, 401);
  }

  let body: { piscineKey?: unknown; eventId?: unknown; endDate?: unknown; techKey?: unknown } | null = null;
  try {
    body = (await c.req.json()) as {
      piscineKey?: unknown;
      eventId?: unknown;
      endDate?: unknown;
      techKey?: unknown;
    };
  } catch {
    return c.json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ ok: false, error: "Invalid request body." }, 400);
  }

  const rawKey = typeof body.piscineKey === "string" ? body.piscineKey.trim() : "";
  if (!PISCINE_KEY_RE.test(rawKey)) {
    return c.json({ ok: false, error: "Invalid piscineKey." }, 400);
  }

  const eventId = Number(body.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return c.json({ ok: false, error: "Invalid eventId." }, 400);
  }

  const snapshot = await (deps?.fetchOwnSnapshot ?? fetchOwnPiscineSnapshotFromIntra)({
    intraJwt: intraToken,
    userLogin: auth.login.trim(),
    eventId,
  });

  if (!snapshot) {
    return c.json({ ok: true, synced: false, outcome: null }, 200);
  }

  const hasModuleLevel = snapshot.moduleLevel !== undefined && snapshot.moduleLevel !== null;
  const resolved = resolvePiscineStatus({
    eventId,
    path: snapshot.path,
    level: snapshot.level,
    hasLevel: snapshot.level !== null,
    moduleLevel: snapshot.moduleLevel ?? null,
    hasModuleLevel,
    hasModuleEntry: hasModuleLevel ? true : undefined,
    gateLevel: snapshot.gateLevel,
    hasGateEntry: snapshot.hasGateEntry,
    endDate: snapshot.endDate ?? (typeof body.endDate === "string" ? body.endDate : null),
  });

  const savedLevel = hasModuleLevel ? snapshot.moduleLevel ?? null : snapshot.level;
  if (resolved.status === "unknown" && savedLevel === null) {
    return c.json({ ok: true, synced: false, outcome: null }, 200);
  }

  try {
    const saved = await (deps?.saveOutcome ?? upsertPiscineOutcome)({
      userLogin: auth.login.trim(),
      piscineKey: rawKey,
      eventId,
      level: savedLevel,
      status: resolved.status,
      source: resolved.source,
    });
    return c.json({ ok: true, synced: true, outcome: saved }, 200);
  } catch (err) {
    console.error("[piscine-outcomes] SYNC failed:", err);
    return c.json({ ok: false, error: "Failed to save piscine outcome." }, 500);
  }
}

export async function handleGetPiscineSnapshots(
  c: Context,
  deps?: PiscineOutcomesRouteDeps
) {
  applyNoStoreHeaders(c);

  const auth = await (deps?.verifyAuth ?? verifyNexusBearerAuth)(c.req.header("authorization"));
  if (!auth?.login) {
    return c.json({ ok: false, error: "Authentication required." }, 401);
  }

  const store = deps?.snapshotStore ?? defaultSnapshotStore;
  const rawEventIds = c.req.query("eventIds")?.trim();
  if (rawEventIds) {
    const parsedIds = rawEventIds
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 120);
    try {
      const states: Record<number, PiscineSnapshotState> = await store.listStates(parsedIds);
      return c.json({ ok: true, states }, 200);
    } catch (err) {
      console.error("[piscine-snapshots] GET states failed:", err instanceof Error ? err.message : "unknown");
      return c.json({ ok: false, error: "Failed to load snapshot states." }, 500);
    }
  }

  const rawEventId = c.req.query("eventId")?.trim() ?? "";
  const eventId = Number(rawEventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return c.json({ ok: false, error: "Invalid eventId parameter." }, 400);
  }

  try {
    const bundle: PiscineSnapshotBundle = await store.getBundle(eventId);
    return c.json({ ok: true, ...bundle }, 200);
  } catch (err) {
    console.error("[piscine-snapshots] GET bundle failed:", err instanceof Error ? err.message : "unknown");
    return c.json({ ok: false, error: "Failed to load piscine snapshot." }, 500);
  }
}

export async function handleTriggerPiscineSnapshots(
  c: Context,
  deps?: PiscineOutcomesRouteDeps
) {
  applyNoStoreHeaders(c);

  const intraToken = extractIntraBearerToken(c);
  if (!intraToken) {
    return c.json({ ok: false, error: "Zone01 bearer token required." }, 401);
  }

  const auth = await (deps?.verifyIntraJwt ?? verifyZone01IntraJwt)(`Bearer ${intraToken}`);
  if (!auth?.login || !LOGIN_RE.test(auth.login.trim())) {
    return c.json({ ok: false, error: "Invalid or expired Zone01 JWT." }, 401);
  }

  let body: { eventId?: unknown; eventIds?: unknown } | null = null;
  try {
    body = (await c.req.json()) as { eventId?: unknown; eventIds?: unknown };
  } catch {
    return c.json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ ok: false, error: "Invalid request body." }, 400);
  }

  const idSet = new Set<number>();
  if (body.eventId !== undefined) {
    const id = Number(body.eventId);
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: "Invalid eventId." }, 400);
    }
    idSet.add(id);
  }
  if (Array.isArray(body.eventIds)) {
    for (const raw of body.eventIds.slice(0, 12)) {
      const id = Number(raw);
      if (Number.isInteger(id) && id > 0) idSet.add(id);
    }
  }

  const eventIds = Array.from(idSet).slice(0, 12);
  if (eventIds.length === 0) {
    return c.json({ ok: false, error: "At least one valid eventId is required." }, 400);
  }

  const store = deps?.snapshotStore ?? defaultSnapshotStore;
  const fetchEventData = deps?.fetchSnapshotEventData;

  if (deps?.awaitSnapshotTrigger) {
    const results: SnapshotTriggerResult[] = [];
    for (const eventId of eventIds) {
      results.push(
        await runOpportunisticSnapshot({
          eventId,
          intraJwt: intraToken,
          store,
          fetchEventData,
        })
      );
    }
    return c.json({ ok: true, scheduled: eventIds, results }, 200);
  }

  for (const eventId of eventIds) {
    scheduleOpportunisticSnapshot({
      eventId,
      intraJwt: intraToken,
      store,
      fetchEventData,
    });
  }

  return c.json({ ok: true, scheduled: eventIds }, 202);
}

export function registerPiscineOutcomesHttpRoutes(
  app: Hono<{ Bindings: HttpBindings }>,
  deps?: PiscineOutcomesRouteDeps
): void {
  app.get("/api/piscine/outcomes", (c) => handleGetPiscineOutcomes(c, deps));
  app.post("/api/piscine/outcomes/sync", (c) => handleSyncOwnPiscineOutcome(c, deps));
  app.get("/api/piscine/snapshots", (c) => handleGetPiscineSnapshots(c, deps));
  app.post("/api/piscine/snapshots/trigger", (c) => handleTriggerPiscineSnapshots(c, deps));
}
