import { inArray, sql } from "drizzle-orm";
import { groupAuditCache, userProjectOutcomes } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import { runIntraGqlSafe } from "./projects-graphql.js";
import { normalizeLogin } from "../../src/lib/squads.js";

export type ProjectOutcomeStatus = "validated" | "failed" | "pending";
export type ProjectOutcomeSource = "latest_progress" | "audit";

export interface CachedProjectOutcomeRow {
  userLogin: string;
  userId: number;
  path: string;
  objectName: string;
  grade: number | null;
  isDone: boolean;
  outcome: ProjectOutcomeStatus;
  source: ProjectOutcomeSource;
  syncedAt: string;
}

export interface CachedGroupAuditRow {
  auditId: number;
  groupId: number;
  path: string;
  auditorLogin: string;
  grade: number | null;
  endAt: string | null;
  syncedAt: string;
}

export interface SyncProjectOutcomesResult {
  ok: boolean;
  throttled: boolean;
  syncedOutcomes: number;
  syncedAudits: number;
  error?: string;
}

const SYNC_THROTTLE_MS = 45_000;
const syncThrottleByLogin = new Map<string, number>();
const inFlightByLogin = new Map<string, Promise<SyncProjectOutcomesResult>>();

const memoryOutcomes = new Map<string, CachedProjectOutcomeRow>();
const memoryAudits = new Map<number, CachedGroupAuditRow>();

function hasRealDatabase(): boolean {
  const url = (process.env.DATABASE_URL ?? env.databaseUrl ?? "").trim();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function outcomeKey(userLogin: string, path: string): string {
  return `${normalizeLogin(userLogin)}::${normalizePath(path)}`;
}

export function normalizePath(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw.trim().toLowerCase().replace(/\/+$/, "");
}

export function extractObjectNameFromPath(path: string | null | undefined): string {
  const clean = normalizePath(path);
  if (!clean) return "";
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

export function deriveOutcomeFromProgress(
  grade: number | null | undefined,
  isDone: boolean | null | undefined
): ProjectOutcomeStatus {
  if (typeof grade === "number" && Number.isFinite(grade)) {
    return grade >= 1 ? "validated" : "failed";
  }
  if (isDone === true) return "validated";
  return "pending";
}

export function resetProjectOutcomesCacheForTesting(): void {
  memoryOutcomes.clear();
  memoryAudits.clear();
  syncThrottleByLogin.clear();
  inFlightByLogin.clear();
}

export function seedProjectOutcomesCacheForTesting(input: {
  outcomes?: CachedProjectOutcomeRow[];
  audits?: CachedGroupAuditRow[];
}): void {
  for (const row of input.outcomes ?? []) {
    const normalized: CachedProjectOutcomeRow = {
      ...row,
      userLogin: normalizeLogin(row.userLogin),
      path: normalizePath(row.path),
      objectName: normalizeObjectKey(row.objectName || extractObjectNameFromPath(row.path)),
    };
    memoryOutcomes.set(outcomeKey(normalized.userLogin, normalized.path), normalized);
  }
  for (const row of input.audits ?? []) {
    memoryAudits.set(row.auditId, {
      ...row,
      path: normalizePath(row.path),
      auditorLogin: normalizeLogin(row.auditorLogin),
    });
  }
}

function normalizeObjectKey(raw: string | null | undefined): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export async function upsertProjectOutcomes(
  rows: Array<{
    userLogin: string;
    userId: number;
    path: string;
    objectName?: string;
    grade: number | null;
    isDone: boolean;
    outcome: ProjectOutcomeStatus;
    source: ProjectOutcomeSource;
    syncedAt?: Date;
  }>
): Promise<number> {
  const cleaned = rows
    .map((r) => {
      const login = normalizeLogin(r.userLogin);
      const path = normalizePath(r.path);
      const objectName = normalizeObjectKey(r.objectName || extractObjectNameFromPath(path));
      if (!login || !path || !objectName) return null;
      return {
        userLogin: login,
        userId: Number.isFinite(r.userId) && r.userId > 0 ? Math.trunc(r.userId) : 0,
        path,
        objectName,
        grade: typeof r.grade === "number" && Number.isFinite(r.grade) ? r.grade : null,
        isDone: Boolean(r.isDone),
        outcome: r.outcome,
        source: r.source,
        syncedAt: r.syncedAt ?? new Date(),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (cleaned.length === 0) return 0;

  const deduped = new Map<string, (typeof cleaned)[number]>();
  for (const row of cleaned) {
    const key = outcomeKey(row.userLogin, row.path);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, row);
    } else if (existing.source === "audit" && row.source === "latest_progress") {
      deduped.set(key, row);
    } else if (existing.source === row.source && row.syncedAt >= existing.syncedAt) {
      deduped.set(key, row);
    }
  }
  const uniqueRows = Array.from(deduped.values());

  if (!hasRealDatabase()) {
    for (const row of uniqueRows) {
      const key = outcomeKey(row.userLogin, row.path);
      const existing = memoryOutcomes.get(key);
      if (existing && existing.source === "latest_progress" && row.source === "audit") {
        continue;
      }
      memoryOutcomes.set(key, {
        userLogin: row.userLogin,
        userId: row.userId || existing?.userId || 0,
        path: row.path,
        objectName: row.objectName,
        grade: row.grade,
        isDone: row.isDone,
        outcome: row.outcome,
        source: row.source,
        syncedAt: row.syncedAt.toISOString(),
      });
    }
    return uniqueRows.length;
  }

  await ensureStartupSchema();
  const db = getDb();
  const fromProgress = uniqueRows.filter((r) => r.source === "latest_progress");
  const fromAudit = uniqueRows.filter((r) => r.source === "audit");

  if (fromProgress.length > 0) {
    await db
      .insert(userProjectOutcomes)
      .values(fromProgress)
      .onConflictDoUpdate({
        target: [userProjectOutcomes.userLogin, userProjectOutcomes.path],
        set: {
          userId: sql`CASE WHEN excluded.user_id > 0 THEN excluded.user_id ELSE ${userProjectOutcomes.userId} END`,
          objectName: sql`excluded.object_name`,
          grade: sql`excluded.grade`,
          isDone: sql`excluded.is_done`,
          outcome: sql`excluded.outcome`,
          source: sql`excluded.source`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }

  if (fromAudit.length > 0) {
    await db
      .insert(userProjectOutcomes)
      .values(fromAudit)
      .onConflictDoUpdate({
        target: [userProjectOutcomes.userLogin, userProjectOutcomes.path],
        set: {
          userId: sql`CASE WHEN excluded.user_id > 0 THEN excluded.user_id ELSE ${userProjectOutcomes.userId} END`,
          objectName: sql`excluded.object_name`,
          grade: sql`excluded.grade`,
          isDone: sql`excluded.is_done`,
          outcome: sql`excluded.outcome`,
          source: sql`excluded.source`,
          syncedAt: sql`excluded.synced_at`,
        },
        setWhere: sql`${userProjectOutcomes.source} <> 'latest_progress'`,
      });
  }

  return uniqueRows.length;
}

export async function upsertGroupAuditCache(
  rows: Array<{
    auditId: number;
    groupId: number;
    path: string;
    auditorLogin: string;
    grade: number | null;
    endAt: string | Date | null;
    syncedAt?: Date;
  }>
): Promise<number> {
  const cleaned = rows
    .map((r) => {
      const auditId = Number(r.auditId);
      const groupId = Number(r.groupId);
      const auditorLogin = normalizeLogin(r.auditorLogin);
      if (!Number.isFinite(auditId) || auditId <= 0 || !Number.isFinite(groupId) || groupId <= 0 || !auditorLogin) {
        return null;
      }
      let endAtDate: Date | null = null;
      if (r.endAt instanceof Date && Number.isFinite(r.endAt.getTime())) {
        endAtDate = r.endAt;
      } else if (typeof r.endAt === "string" && r.endAt.trim()) {
        const parsed = Date.parse(r.endAt);
        if (Number.isFinite(parsed)) endAtDate = new Date(parsed);
      }
      return {
        auditId: Math.trunc(auditId),
        groupId: Math.trunc(groupId),
        path: normalizePath(r.path),
        auditorLogin,
        grade: typeof r.grade === "number" && Number.isFinite(r.grade) ? r.grade : null,
        endAt: endAtDate,
        syncedAt: r.syncedAt ?? new Date(),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (cleaned.length === 0) return 0;

  const deduped = new Map<number, (typeof cleaned)[number]>();
  for (const row of cleaned) {
    deduped.set(row.auditId, row);
  }
  const uniqueRows = Array.from(deduped.values());

  if (!hasRealDatabase()) {
    for (const row of uniqueRows) {
      memoryAudits.set(row.auditId, {
        auditId: row.auditId,
        groupId: row.groupId,
        path: row.path,
        auditorLogin: row.auditorLogin,
        grade: row.grade,
        endAt: row.endAt ? row.endAt.toISOString() : null,
        syncedAt: row.syncedAt.toISOString(),
      });
    }
    return uniqueRows.length;
  }

  await ensureStartupSchema();
  const db = getDb();
  await db
    .insert(groupAuditCache)
    .values(uniqueRows)
    .onConflictDoUpdate({
      target: groupAuditCache.auditId,
      set: {
        groupId: sql`excluded.group_id`,
        path: sql`CASE WHEN excluded.path <> '' THEN excluded.path ELSE ${groupAuditCache.path} END`,
        auditorLogin: sql`excluded.auditor_login`,
        grade: sql`COALESCE(excluded.grade, ${groupAuditCache.grade})`,
        endAt: sql`COALESCE(excluded.end_at, ${groupAuditCache.endAt})`,
        syncedAt: sql`excluded.synced_at`,
      },
    });

  return uniqueRows.length;
}

export async function loadCachedOutcomesForGroups(
  groups: Array<{ path?: string | null; objectName?: string | null }>
): Promise<CachedProjectOutcomeRow[]> {
  const objectNames = Array.from(
    new Set(
      groups
        .flatMap((g) => [
          extractObjectNameFromPath(g.path),
          normalizeObjectKey(g.objectName),
        ])
        .filter(Boolean)
    )
  );
  if (objectNames.length === 0) return [];
  const nameSet = new Set(objectNames);

  if (!hasRealDatabase()) {
    return Array.from(memoryOutcomes.values()).filter((row) =>
      nameSet.has(normalizeObjectKey(row.objectName))
    );
  }

  try {
    await ensureStartupSchema();
    const db = getDb();
    const rows = await db
      .select({
        userLogin: userProjectOutcomes.userLogin,
        userId: userProjectOutcomes.userId,
        path: userProjectOutcomes.path,
        objectName: userProjectOutcomes.objectName,
        grade: userProjectOutcomes.grade,
        isDone: userProjectOutcomes.isDone,
        outcome: userProjectOutcomes.outcome,
        source: userProjectOutcomes.source,
        syncedAt: userProjectOutcomes.syncedAt,
      })
      .from(userProjectOutcomes)
      .where(inArray(userProjectOutcomes.objectName, objectNames));

    return rows.map((r) => ({
      userLogin: r.userLogin,
      userId: r.userId,
      path: r.path,
      objectName: r.objectName,
      grade: typeof r.grade === "number" && Number.isFinite(r.grade) ? r.grade : null,
      isDone: Boolean(r.isDone),
      outcome:
        r.outcome === "validated" || r.outcome === "failed" ? r.outcome : "pending",
      source: r.source === "latest_progress" ? "latest_progress" : "audit",
      syncedAt: r.syncedAt ? r.syncedAt.toISOString() : new Date().toISOString(),
    }));
  } catch (err) {
    console.error("[project-outcomes-cache] Failed to load cached outcomes:", err);
    return [];
  }
}

export async function loadCachedAuditsForGroupIds(
  groupIds: number[]
): Promise<CachedGroupAuditRow[]> {
  const cleanIds = Array.from(
    new Set(
      groupIds
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0)
        .map((id) => Math.trunc(id))
    )
  );
  if (cleanIds.length === 0) return [];
  const idSet = new Set(cleanIds);

  if (!hasRealDatabase()) {
    return Array.from(memoryAudits.values()).filter((row) => idSet.has(row.groupId));
  }

  try {
    await ensureStartupSchema();
    const db = getDb();
    const rows = await db
      .select({
        auditId: groupAuditCache.auditId,
        groupId: groupAuditCache.groupId,
        path: groupAuditCache.path,
        auditorLogin: groupAuditCache.auditorLogin,
        grade: groupAuditCache.grade,
        endAt: groupAuditCache.endAt,
        syncedAt: groupAuditCache.syncedAt,
      })
      .from(groupAuditCache)
      .where(inArray(groupAuditCache.groupId, cleanIds));

    return rows.map((r) => ({
      auditId: r.auditId,
      groupId: r.groupId,
      path: r.path,
      auditorLogin: r.auditorLogin,
      grade: typeof r.grade === "number" && Number.isFinite(r.grade) ? r.grade : null,
      endAt: r.endAt ? r.endAt.toISOString() : null,
      syncedAt: r.syncedAt ? r.syncedAt.toISOString() : new Date().toISOString(),
    }));
  } catch (err) {
    console.error("[project-outcomes-cache] Failed to load cached audits:", err);
    return [];
  }
}

export function resolveOutcomeFromCache(input: {
  memberLogins: string[];
  captainLogin?: string | null;
  path?: string | null;
  projectName?: string | null;
  outcomes: CachedProjectOutcomeRow[];
}): {
  outcome: ProjectOutcomeStatus | null;
  grade: number | null;
  source: ProjectOutcomeSource | null;
  syncedAt: string | null;
} {
  const logins = new Set<string>();
  const capKey = normalizeLogin(input.captainLogin);
  if (capKey) logins.add(capKey);
  for (const login of input.memberLogins) {
    const key = normalizeLogin(login);
    if (key) logins.add(key);
  }
  if (logins.size === 0 || input.outcomes.length === 0) {
    return { outcome: null, grade: null, source: null, syncedAt: null };
  }

  const targetPath = normalizePath(input.path);
  const targetObject = extractObjectNameFromPath(input.path) || normalizeObjectKey(input.projectName);

  const candidates = input.outcomes.filter((row) => {
    if (!logins.has(normalizeLogin(row.userLogin))) return false;
    const rowPath = normalizePath(row.path);
    const rowObj = normalizeObjectKey(row.objectName || extractObjectNameFromPath(row.path));
    if (targetPath && rowPath && targetPath === rowPath) return true;
    return Boolean(targetObject && rowObj && targetObject === rowObj);
  });

  if (candidates.length === 0) {
    return { outcome: null, grade: null, source: null, syncedAt: null };
  }

  const rankOutcome: Record<ProjectOutcomeStatus, number> = {
    validated: 3,
    failed: 2,
    pending: 1,
  };

  candidates.sort((a, b) => {
    if (a.source !== b.source) {
      return a.source === "latest_progress" ? -1 : 1;
    }
    const diff = rankOutcome[b.outcome] - rankOutcome[a.outcome];
    if (diff !== 0) return diff;
    return (b.grade ?? -1) - (a.grade ?? -1);
  });

  const best = candidates[0]!;
  return {
    outcome: best.outcome,
    grade: best.grade,
    source: best.source,
    syncedAt: best.syncedAt,
  };
}

interface RawLatestProgressItem {
  userId?: number | null;
  path?: string | null;
  grade?: number | null;
  isDone?: boolean | null;
  updatedAt?: string | null;
  version?: string | number | null;
}

interface RawVisibleAuditItem {
  id?: number | string | null;
  groupId?: number | string | null;
  auditorLogin?: string | null;
  grade?: number | null;
  endAt?: string | null;
  group?: {
    id?: number | string | null;
    path?: string | null;
    captainLogin?: string | null;
    members?: Array<{ userLogin?: string | null } | null> | null;
  } | null;
}

export async function syncUserProjectOutcomesAndAudits(params: {
  intraJwt: string;
  login: string;
  userId?: number | null;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  force?: boolean;
}): Promise<SyncProjectOutcomesResult> {
  const cleanLogin = params.login.trim();
  const loginKey = normalizeLogin(cleanLogin);
  if (!loginKey || !params.intraJwt.trim()) {
    return { ok: false, throttled: false, syncedOutcomes: 0, syncedAudits: 0, error: "Missing login or token" };
  }

  const nowMs = params.nowMs ?? Date.now();
  const lastSync = syncThrottleByLogin.get(loginKey) ?? 0;
  if (!params.force && !params.fetchImpl && nowMs - lastSync < SYNC_THROTTLE_MS) {
    return { ok: true, throttled: true, syncedOutcomes: 0, syncedAudits: 0 };
  }

  const existing = inFlightByLogin.get(loginKey);
  if (existing && !params.fetchImpl) {
    return existing;
  }

  const baseDomain = (
    params.intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  const endpoint = `${baseDomain}/api/graphql-engine/v1/graphql`;

  const run = async (): Promise<SyncProjectOutcomesResult> => {
    try {
      let resolvedUserId =
        typeof params.userId === "number" && Number.isFinite(params.userId) && params.userId > 0
          ? Math.trunc(params.userId)
          : 0;

      if (resolvedUserId <= 0) {
        const publicRes = await runIntraGqlSafe<{
          user_public_view?: Array<{ id?: number | null; login?: string | null }>;
        }>({
          endpoint,
          intraJwt: params.intraJwt,
          query: `
            query ResolvePublicUserId($login: String!) {
              user_public_view(where: { login: { _eq: $login } }, limit: 1) {
                id
                login
              }
            }
          `,
          variables: { login: cleanLogin },
          fetchImpl: params.fetchImpl,
          timeoutMs: 5000,
        });
        const row = publicRes.data?.user_public_view?.[0];
        if (typeof row?.id === "number" && Number.isFinite(row.id) && row.id > 0) {
          resolvedUserId = Math.trunc(row.id);
        }
      }

      const selfProgressPromise =
        resolvedUserId > 0
          ? runIntraGqlSafe<{ latest_progress?: RawLatestProgressItem[] }>({
              endpoint,
              intraJwt: params.intraJwt,
              query: `
                query SyncOwnLatestProgress($userId: Int!) {
                  latest_progress(args: { userId: $userId }) {
                    userId
                    path
                    grade
                    isDone
                    updatedAt
                    version
                  }
                }
              `,
              variables: { userId: resolvedUserId },
              fetchImpl: params.fetchImpl,
              timeoutMs: 7000,
            })
          : Promise.resolve({ data: null, errors: [], unauthorized: false });

      const visibleAuditsPromise = runIntraGqlSafe<{ audit?: RawVisibleAuditItem[] }>({
        endpoint,
        intraJwt: params.intraJwt,
        query: `
          query SyncVisibleAudits($login: String!) {
            audit(
              where: {
                _or: [
                  { auditorLogin: { _eq: $login } }
                  { group: { members: { userLogin: { _eq: $login } } } }
                ]
              }
              order_by: { createdAt: desc }
              limit: 200
            ) {
              id
              groupId
              auditorLogin
              grade
              endAt
              group {
                id
                path
                captainLogin
                members { userLogin }
              }
            }
          }
        `,
        variables: { login: cleanLogin },
        fetchImpl: params.fetchImpl,
        timeoutMs: 8000,
      });

      const [selfRes, auditRes] = await Promise.all([
        selfProgressPromise,
        visibleAuditsPromise,
      ]);

      const nowDate = new Date(nowMs);
      const outcomeRows: Parameters<typeof upsertProjectOutcomes>[0] = [];
      const auditCacheRows: Parameters<typeof upsertGroupAuditCache>[0] = [];

      if (selfRes.data && Array.isArray(selfRes.data.latest_progress)) {
        for (const item of selfRes.data.latest_progress) {
          const path = typeof item?.path === "string" ? item.path.trim() : "";
          if (!path) continue;
          const grade =
            typeof item.grade === "number" && Number.isFinite(item.grade)
              ? item.grade
              : null;
          const isDone = Boolean(item.isDone);
          outcomeRows.push({
            userLogin: loginKey,
            userId:
              typeof item.userId === "number" && Number.isFinite(item.userId) && item.userId > 0
                ? Math.trunc(item.userId)
                : resolvedUserId,
            path,
            objectName: extractObjectNameFromPath(path),
            grade,
            isDone,
            outcome: deriveOutcomeFromProgress(grade, isDone),
            source: "latest_progress",
            syncedAt: nowDate,
          });
        }
      }

      if (auditRes.data && Array.isArray(auditRes.data.audit)) {
        for (const audit of auditRes.data.audit) {
          const auditId = Number(audit?.id);
          const groupId = Number(audit?.groupId ?? audit?.group?.id);
          const auditorLogin = normalizeLogin(audit?.auditorLogin);
          const path = typeof audit?.group?.path === "string" ? audit.group.path.trim() : "";
          const grade =
            typeof audit?.grade === "number" && Number.isFinite(audit.grade)
              ? audit.grade
              : null;

          if (Number.isFinite(auditId) && auditId > 0 && Number.isFinite(groupId) && groupId > 0 && auditorLogin) {
            auditCacheRows.push({
              auditId: Math.trunc(auditId),
              groupId: Math.trunc(groupId),
              path,
              auditorLogin,
              grade,
              endAt: audit?.endAt ?? null,
              syncedAt: nowDate,
            });
          }

          if (path && grade !== null) {
            const derivedOutcome = deriveOutcomeFromProgress(grade, true);
            const memberLogins = new Set<string>();
            const capKey = normalizeLogin(audit?.group?.captainLogin);
            if (capKey) memberLogins.add(capKey);
            for (const member of audit?.group?.members ?? []) {
              const mKey = normalizeLogin(member?.userLogin);
              if (mKey) memberLogins.add(mKey);
            }
            const objectName = extractObjectNameFromPath(path);
            for (const memberLogin of memberLogins) {
              outcomeRows.push({
                userLogin: memberLogin,
                userId: memberLogin === loginKey ? resolvedUserId : 0,
                path,
                objectName,
                grade,
                isDone: true,
                outcome: derivedOutcome,
                source: "audit",
                syncedAt: nowDate,
              });
            }
          }
        }
      }

      const [syncedOutcomes, syncedAudits] = await Promise.all([
        upsertProjectOutcomes(outcomeRows),
        upsertGroupAuditCache(auditCacheRows),
      ]);

      syncThrottleByLogin.set(loginKey, nowMs);
      return {
        ok: true,
        throttled: false,
        syncedOutcomes,
        syncedAudits,
      };
    } catch (err) {
      return {
        ok: false,
        throttled: false,
        syncedOutcomes: 0,
        syncedAudits: 0,
        error: err instanceof Error ? err.message : "Outcome sync failed",
      };
    }
  };

  const promise = run().finally(() => {
    inFlightByLogin.delete(loginKey);
  });
  if (!params.fetchImpl) {
    inFlightByLogin.set(loginKey, promise);
  }
  return promise;
}

export function scheduleProjectOutcomesSync(params: {
  intraJwt: string;
  login: string;
  userId?: number | null;
}): void {
  void syncUserProjectOutcomesAndAudits(params).catch(() => {});
}
