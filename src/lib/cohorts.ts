export const UNKNOWN_COHORT = "Unknown Cohort";

/**
 * Verified historical Zone01 Oujda module intake months.
 * Any intake month NOT in this table (including Cohort 7+) MUST never
 * fall back into Cohort 6.
 */
export const VERIFIED_INTAKE_MONTH_TO_COHORT: Readonly<Record<string, string>> = {
  "2024-04": "Cohort 1",
  "2024-07": "Cohort 2",
  "2024-09": "Cohort 3",
  "2024-12": "Cohort 4",
  "2025-06": "Cohort 5",
  "2025-11": "Cohort 6",
};

const LAST_VERIFIED_INTAKE_MONTH = "2025-11";
const LAST_VERIFIED_COHORT_NUMBER = 6;
const MIN_POST_C6_CLUSTER_SIZE = 5;
const MIN_GO_EDITION_DURATION_MS = 24 * 60 * 60 * 1000;

export const GO_SELECTION_PATHS = [
  "/oujda/piscine-go",
  "/oujda/piscine-go-oujda",
] as const;

export interface GoSelectionEvent {
  id: number;
  path?: string | null;
  startAt?: string | null;
  endAt?: string | null;
}

export interface GoSelectionParticipant {
  eventId: number;
  userLogin?: string | null;
}

export function buildGoCohortEditionMap(
  events: Array<GoSelectionEvent | null | undefined>
): Map<number, { cohort: string; startAtMs: number }> {
  const validEvents: Array<{ id: number; startAtMs: number }> = [];
  const seenIds = new Set<number>();

  for (const ev of events) {
    if (!ev || typeof ev.id !== "number" || !Number.isFinite(ev.id)) continue;
    if (seenIds.has(ev.id)) continue;
    const rawPath = (ev.path ?? "").trim().toLowerCase();
    if (!GO_SELECTION_PATHS.some((p) => rawPath === p)) continue;

    const startAtMs = ev.startAt ? Date.parse(ev.startAt) : NaN;
    if (!Number.isFinite(startAtMs)) continue;

    if (ev.endAt) {
      const endAtMs = Date.parse(ev.endAt);
      if (Number.isFinite(endAtMs) && endAtMs - startAtMs < MIN_GO_EDITION_DURATION_MS) {
        continue;
      }
    }

    seenIds.add(ev.id);
    validEvents.push({ id: ev.id, startAtMs });
  }

  validEvents.sort((a, b) => {
    if (a.startAtMs !== b.startAtMs) return a.startAtMs - b.startAtMs;
    return a.id - b.id;
  });

  const map = new Map<number, { cohort: string; startAtMs: number }>();
  validEvents.forEach((ev, idx) => {
    const cohortNumber = idx <= 1 ? 1 : idx;
    map.set(ev.id, { cohort: `Cohort ${cohortNumber}`, startAtMs: ev.startAtMs });
  });
  return map;
}

export function resolveGoCohortByLogin(
  events: Array<GoSelectionEvent | null | undefined>,
  participants: Array<GoSelectionParticipant | null | undefined>,
  nowMs: number = Date.now()
): Map<string, string> {
  const editionMap = buildGoCohortEditionMap(events);
  const chosenByLogin = new Map<string, { cohort: string; startAtMs: number; eventId: number }>();

  for (const row of participants) {
    if (!row || typeof row.eventId !== "number") continue;
    const edition = editionMap.get(row.eventId);
    if (!edition) continue;
    // Never assign students based on future unstarted editions.
    if (edition.startAtMs > nowMs) continue;

    const key = normalizeTalentLogin(row.userLogin);
    if (!key) continue;

    const existing = chosenByLogin.get(key);
    // Deterministic retaker rule: assign to the latest started Go selection edition.
    if (
      !existing ||
      edition.startAtMs > existing.startAtMs ||
      (edition.startAtMs === existing.startAtMs && row.eventId > existing.eventId)
    ) {
      chosenByLogin.set(key, {
        cohort: edition.cohort,
        startAtMs: edition.startAtMs,
        eventId: row.eventId,
      });
    }
  }

  const result = new Map<string, string>();
  for (const [key, entry] of chosenByLogin.entries()) {
    result.set(key, entry.cohort);
  }
  return result;
}

export interface RawCohortTalentRecord {
  userLogin?: string | null;
  userName?: string | null;
  level?: number | null;
  userAuditRatio?: number | null;
  createdAt?: string | null;
  cohortLabel?: string | null;
  event?: {
    path?: string | null;
    createdAt?: string | null;
    cohorts?: Array<{ labelName?: string | null; name?: string | null } | null> | null;
  } | null;
  publicUser?: {
    avatarUrl?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    canAccessPlatform?: boolean | null;
    isBanned?: boolean | null;
    banned?: boolean | null;
  } | null;
}

export interface TalentAccessRecord {
  login?: string | null;
  userLogin?: string | null;
  canAccessPlatform?: boolean | null;
  isBanned?: boolean | null;
  banned?: boolean | null;
}

export function isBannedTalentRecord(row: {
  publicUser?: {
    canAccessPlatform?: boolean | null;
    isBanned?: boolean | null;
    banned?: boolean | null;
  } | null;
} | null | undefined): boolean {
  const pub = row?.publicUser;
  if (!pub) return false;
  return pub.canAccessPlatform === false || pub.isBanned === true || pub.banned === true;
}

export function extractBannedTalentLogins(
  rows: Array<TalentAccessRecord | null | undefined>
): Set<string> {
  const banned = new Set<string>();
  for (const row of rows) {
    if (!row) continue;
    const isBanned =
      row.canAccessPlatform === false || row.isBanned === true || row.banned === true;
    if (!isBanned) continue;
    const key = normalizeTalentLogin(row.login ?? row.userLogin);
    if (key) {
      banned.add(key);
    }
  }
  return banned;
}

export interface NormalizedTalent {
  login: string;
  userName: string;
  firstName: string;
  lastName: string;
  level: number;
  auditRatio: number;
  avatarUrl: string | null;
  createdAt: string;
  cohort: string;
  cohortSource: "graphql" | "verified_date" | "intake_month" | "unknown";
  displayRank?: number;
}

export interface CohortSummary {
  name: string;
  memberCount: number;
  avgLevel: number;
  avgAuditRatio: number;
}

export function normalizeTalentLogin(login: string | null | undefined): string {
  return typeof login === "string" ? login.trim().toLowerCase() : "";
}

export function extractYearMonth(dateString: string | null | undefined): string | null {
  if (typeof dateString !== "string") return null;
  const trimmed = dateString.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})/);
  if (!match) return null;
  const month = Number(match[2]);
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  return `${match[1]}-${match[2]}`;
}

export function normalizeCohortLabel(rawLabel: string | null | undefined): string | null {
  if (typeof rawLabel !== "string") return null;
  const cleaned = rawLabel.trim();
  if (!cleaned) return null;

  const cohortMatch = cleaned.match(/\bcohort[\s_-]*(\d+)\b/i);
  if (cohortMatch) {
    return `Cohort ${Number(cohortMatch[1])}`;
  }

  const promoMatch = cleaned.match(/\bpromo[\s_-]*(\d+)\b/i);
  if (promoMatch) {
    return `Cohort ${Number(promoMatch[1])}`;
  }

  const oujdaNumMatch = cleaned.match(/^oujda[\s_-]*(\d+)$/i);
  if (oujdaNumMatch) {
    return `Cohort ${Number(oujdaNumMatch[1])}`;
  }

  if (/^\d+$/.test(cleaned)) {
    return `Cohort ${Number(cleaned)}`;
  }

  return cleaned;
}

export function extractGraphqlCohortLabel(row: {
  cohortLabel?: string | null;
  event?: {
    path?: string | null;
    cohorts?: Array<{ labelName?: string | null; name?: string | null } | null> | null;
  } | null;
}): string | null {
  const direct = normalizeCohortLabel(row.cohortLabel);
  if (direct) return direct;

  const eventCohorts = row.event?.cohorts;
  if (Array.isArray(eventCohorts)) {
    for (const c of eventCohorts) {
      const label = normalizeCohortLabel(c?.labelName ?? c?.name);
      if (label) return label;
    }
  }

  const path = row.event?.path || "";
  const pathCohortMatch = path.match(/cohort[\s_-]*(\d+)/i);
  if (pathCohortMatch) {
    return `Cohort ${Number(pathCohortMatch[1])}`;
  }

  return null;
}

function buildPostCohort6MonthMap(
  records: Array<{ createdAt: string; explicitCohort: string | null }>
): Map<string, string> {
  const monthCounts = new Map<string, number>();

  for (const rec of records) {
    if (rec.explicitCohort) continue;
    const ym = extractYearMonth(rec.createdAt);
    if (!ym || ym <= LAST_VERIFIED_INTAKE_MONTH) continue;
    monthCounts.set(ym, (monthCounts.get(ym) ?? 0) + 1);
  }

  const sortedMonths = Array.from(monthCounts.keys()).sort((a, b) => a.localeCompare(b));
  const map = new Map<string, string>();
  if (sortedMonths.length === 0) return map;

  const majorMonths = sortedMonths.filter(
    (ym) => (monthCounts.get(ym) ?? 0) >= MIN_POST_C6_CLUSTER_SIZE
  );
  const numberedMonths = majorMonths.length > 0 ? majorMonths : sortedMonths;

  numberedMonths.forEach((ym, idx) => {
    map.set(ym, `Cohort ${LAST_VERIFIED_COHORT_NUMBER + 1 + idx}`);
  });

  // Keep small outlier months strictly separate from both Cohort 6 and Cohort 7
  for (const ym of sortedMonths) {
    if (!map.has(ym)) {
      map.set(ym, `Intake ${ym}`);
    }
  }

  return map;
}

export function classifyTalentCohort(
  dateString: string | null | undefined,
  explicitLabel?: string | null,
  postC6MonthMap?: Map<string, string>
): { cohort: string; source: NormalizedTalent["cohortSource"] } {
  const normalizedExplicit = normalizeCohortLabel(explicitLabel);
  if (normalizedExplicit) {
    return { cohort: normalizedExplicit, source: "graphql" };
  }

  const ym = extractYearMonth(dateString);
  if (!ym) {
    return { cohort: UNKNOWN_COHORT, source: "unknown" };
  }

  const verified = VERIFIED_INTAKE_MONTH_TO_COHORT[ym];
  if (verified) {
    return { cohort: verified, source: "verified_date" };
  }

  if (ym > LAST_VERIFIED_INTAKE_MONTH) {
    const mapped = postC6MonthMap?.get(ym);
    if (mapped) {
      return { cohort: mapped, source: "intake_month" };
    }
    return { cohort: `Intake ${ym}`, source: "intake_month" };
  }

  return { cohort: `Intake ${ym}`, source: "intake_month" };
}

export function getCohortNumber(name: string): number | null {
  const match = name.match(/^Cohort\s+(\d+)$/i);
  return match ? Number(match[1]) : null;
}

export function compareCohortNames(a: string, b: string): number {
  if (a === b) return 0;
  if (a === UNKNOWN_COHORT) return 1;
  if (b === UNKNOWN_COHORT) return -1;

  const numA = getCohortNumber(a);
  const numB = getCohortNumber(b);
  if (numA !== null && numB !== null) return numA - numB;
  if (numA !== null) return -1;
  if (numB !== null) return 1;

  return a.localeCompare(b);
}

export function normalizeAndClassifyTalents(
  rawUsers: Array<RawCohortTalentRecord | null | undefined>,
  externalCohortLabels?: Map<string, string>,
  goCohortLabels?: Map<string, string>,
  bannedLogins?: ReadonlySet<string>
): NormalizedTalent[] {
  const normalizedBanned = new Set<string>();
  if (bannedLogins) {
    for (const login of bannedLogins) {
      const key = normalizeTalentLogin(login);
      if (key) normalizedBanned.add(key);
    }
  }

  const deduped = new Map<
    string,
    {
      login: string;
      userName: string;
      firstName: string;
      lastName: string;
      level: number;
      auditRatio: number;
      avatarUrl: string | null;
      createdAt: string;
      explicitCohort: string | null;
    }
  >();

  for (const current of rawUsers) {
    if (!current || typeof current.userLogin !== "string") continue;
    const login = current.userLogin.trim();
    const key = normalizeTalentLogin(login);
    if (!key) continue;
    if (normalizedBanned.has(key) || isBannedTalentRecord(current)) continue;

    const level = Number(current.level) || 0;
    const auditRatio = Number(current.userAuditRatio) || 0;
    const avatarUrl = current.publicUser?.avatarUrl?.trim() || null;
    const createdAt = current.createdAt?.trim() || current.event?.createdAt?.trim() || "";
    const userName = current.userName?.trim() || "";
    const firstName = current.publicUser?.firstName?.trim() || "";
    const lastName = current.publicUser?.lastName?.trim() || "";
    const explicitCohort =
      extractGraphqlCohortLabel(current) ||
      normalizeCohortLabel(goCohortLabels?.get(key)) ||
      normalizeCohortLabel(externalCohortLabels?.get(key)) ||
      null;

    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, {
        login,
        userName,
        firstName,
        lastName,
        level,
        auditRatio,
        avatarUrl,
        createdAt,
        explicitCohort,
      });
    } else {
      const pickHigherLevel = level > existing.level;
      deduped.set(key, {
        login: pickHigherLevel ? login : existing.login,
        userName: (pickHigherLevel ? userName : existing.userName) || userName || existing.userName,
        firstName: existing.firstName || firstName,
        lastName: existing.lastName || lastName,
        level: Math.max(existing.level, level),
        auditRatio: pickHigherLevel ? auditRatio : existing.auditRatio,
        avatarUrl: existing.avatarUrl || avatarUrl,
        createdAt: existing.createdAt || createdAt,
        explicitCohort: existing.explicitCohort || explicitCohort,
      });
    }
  }

  const intermediate = Array.from(deduped.values());
  const postC6Map = buildPostCohort6MonthMap(intermediate);

  const result: NormalizedTalent[] = intermediate.map((t) => {
    const { cohort, source } = classifyTalentCohort(
      t.createdAt,
      t.explicitCohort,
      postC6Map
    );
    return {
      login: t.login,
      userName: t.userName,
      firstName: t.firstName,
      lastName: t.lastName,
      level: t.level,
      auditRatio: t.auditRatio,
      avatarUrl: t.avatarUrl,
      createdAt: t.createdAt,
      cohort,
      cohortSource: source,
    };
  });

  result.sort((a, b) => {
    if (b.level !== a.level) return b.level - a.level;
    return a.login.localeCompare(b.login);
  });

  return result;
}

export function computeCohortSummaries(talents: NormalizedTalent[]): CohortSummary[] {
  const buckets = new Map<string, { count: number; levelSum: number; ratioSum: number }>();

  for (const talent of talents) {
    const key = talent.cohort || UNKNOWN_COHORT;
    const prev = buckets.get(key) || { count: 0, levelSum: 0, ratioSum: 0 };
    prev.count += 1;
    prev.levelSum += Number(talent.level) || 0;
    prev.ratioSum += Number(talent.auditRatio) || 0;
    buckets.set(key, prev);
  }

  return Array.from(buckets.entries())
    .map(([name, agg]) => ({
      name,
      memberCount: agg.count,
      avgLevel: agg.count > 0 ? Math.round((agg.levelSum / agg.count) * 10) / 10 : 0,
      avgAuditRatio: agg.count > 0 ? Math.round((agg.ratioSum / agg.count) * 100) / 100 : 0,
    }))
    .sort((a, b) => compareCohortNames(a.name, b.name));
}

export function getSortedCohortNames(talents: NormalizedTalent[]): string[] {
  const names = new Set<string>();
  for (const t of talents) {
    names.add(t.cohort || UNKNOWN_COHORT);
  }
  return Array.from(names).sort(compareCohortNames);
}

/**
 * Normalizes a cohort filter value from URL params or UI controls so
 * variants like "all", "All Cohorts", "cohort-7", or "7" match consistently.
 */
export function normalizeCohortFilter(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "All";
  const cleaned = raw.trim();
  if (!cleaned) return "All";
  if (/^all(\s+cohorts)?$/i.test(cleaned)) return "All";
  return normalizeCohortLabel(cleaned) ?? cleaned;
}

/**
 * Pre-buckets sorted talents by cohort with stable displayRank values so
 * switching cohort pills in /talents is O(1) without cloning/re-ranking.
 */
export function buildTalentsByCohortMap(
  talents: NormalizedTalent[]
): Map<string, NormalizedTalent[]> {
  const byCohort = new Map<string, NormalizedTalent[]>();
  const allRanked: NormalizedTalent[] = new Array(talents.length);

  for (let i = 0; i < talents.length; i++) {
    const t = talents[i];
    allRanked[i] = { ...t, displayRank: i + 1 };

    const cohortKey = t.cohort || UNKNOWN_COHORT;
    let bucket = byCohort.get(cohortKey);
    if (!bucket) {
      bucket = [];
      byCohort.set(cohortKey, bucket);
    }
    bucket.push({ ...t, displayRank: bucket.length + 1 });
  }

  byCohort.set("All", allRanked);
  return byCohort;
}

export interface TalentsCacheEntry {
  tokenKey: string;
  data: NormalizedTalent[];
  expiresAt: number;
}

export interface TalentsLoadResult {
  data: NormalizedTalent[];
  degraded: boolean;
}

export function fingerprintAuthToken(token: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * TTL cache wrapper that NEVER caches rejected promises or degraded
 * partial cohort responses, and deduplicates concurrent in-flight loads
 * for the same token key.
 */
export function createTalentsLoader(ttlMs = 60_000) {
  let cache: TalentsCacheEntry | null = null;
  let inFlight: { tokenKey: string; promise: Promise<TalentsLoadResult> } | null = null;

  return {
    getCached(token: string, nowMs = Date.now()): NormalizedTalent[] | null {
      const tokenKey = fingerprintAuthToken(token);
      if (cache && cache.tokenKey === tokenKey && cache.expiresAt > nowMs) {
        return cache.data;
      }
      return null;
    },
    async load(
      token: string,
      fetcher: () => Promise<TalentsLoadResult>,
      options?: { forceRefresh?: boolean; nowMs?: number }
    ): Promise<TalentsLoadResult> {
      const nowMs = options?.nowMs ?? Date.now();
      const tokenKey = fingerprintAuthToken(token);

      if (!options?.forceRefresh && cache && cache.tokenKey === tokenKey && cache.expiresAt > nowMs) {
        return { data: cache.data, degraded: false };
      }

      if (!options?.forceRefresh && inFlight && inFlight.tokenKey === tokenKey) {
        return inFlight.promise;
      }

      let entry: { tokenKey: string; promise: Promise<TalentsLoadResult> } | null = null;
      const promise = (async () => {
        try {
          const result = await fetcher();
          // Only cache complete, non-degraded responses.
          if (!result.degraded) {
            cache = {
              tokenKey,
              data: result.data,
              expiresAt: (options?.nowMs ?? Date.now()) + ttlMs,
            };
          } else {
            cache = null;
          }
          return result;
        } finally {
          if (entry && inFlight === entry) {
            inFlight = null;
          }
        }
      })();

      entry = { tokenKey, promise };
      inFlight = entry;
      return promise;
    },
    clear() {
      cache = null;
      inFlight = null;
    },
  };
}

