export type PiscineOutcomeStatus =
  | "passed"
  | "failed"
  | "in_progress"
  | "upcoming"
  | "review"
  | "unknown";

export type PiscineOutcomeSource = "graphql" | "level" | "cache" | "event" | "none";

export type PiscineRuleMode = "moduleLevel" | "moduleMembership" | "eventLevel";

export interface PiscineStatusResolution {
  status: PiscineOutcomeStatus;
  source: PiscineOutcomeSource;
  reason?: string;
}

export interface PiscineGraphqlVerdict {
  grade?: number | null;
  isDone?: boolean | null;
  passed?: boolean | null;
  label?: string | null;
}

export interface CachedPiscineOutcome {
  userLogin: string;
  piscineKey: string;
  eventId?: number | null;
  level?: number | null;
  status: PiscineOutcomeStatus;
  source?: string | null;
  updatedAt?: string | null;
}

export const OUJDA_MODULE_PATH = "/oujda/module";
export const OUJDA_MODULE_EVENT_ID = 41;

export interface PiscinePassRule {
  mode: PiscineRuleMode;
  sourceEventId?: number;
  sourceLabel?: string;
  minPassLevel?: number;
  failMaxLevel?: number;
  operator?: "gte" | "gt";
  detectRetakesByLaterEdition?: boolean;
  label?: string;
}

export const PISCINE_STATUS_CONFIG: {
  byPath: Readonly<Record<string, PiscinePassRule | null>>;
  byEventId: Readonly<Record<number, PiscinePassRule | null>>;
} = {
  byPath: {
    "/oujda/module/piscine-rust": {
      mode: "moduleLevel",
      sourceEventId: OUJDA_MODULE_EVENT_ID,
      sourceLabel: "Module",
      minPassLevel: 37,
      failMaxLevel: 35,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine Rust",
    },
    "/oujda/module/piscine-js": null,
    "/oujda/piscine-go": null,
    "/oujda/piscine-go-oujda": null,
  },
  byEventId: {},
};

export const PISCINE_PASS_LEVELS: Readonly<Record<number, PiscinePassRule | null>> =
  PISCINE_STATUS_CONFIG.byEventId;

export interface EditionSummaryInput {
  eventId: number;
  path: string;
  startDate?: string | null;
  endDate?: string | null;
}

export interface ResolvePiscineStatusInput {
  eventId?: number | null;
  path?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  level?: number | null;
  hasLevel?: boolean;
  moduleLevel?: number | null;
  hasModuleLevel?: boolean;
  hasModuleEntry?: boolean;
  moduleEventId?: number | null;
  supersededByEventId?: number | null;
  nowMs?: number;
  config?: {
    byPath?: Readonly<Record<string, PiscinePassRule | null>>;
    byEventId?: Readonly<Record<number, PiscinePassRule | null>>;
  };
}

export function normalizePiscineLogin(login: string): string {
  return login.trim().toLowerCase();
}

export function normalizePiscinePath(path: string | null | undefined): string {
  if (typeof path !== "string") return "";
  return path.trim().toLowerCase().replace(/\/+$/, "");
}

export function resolveModuleEventId(
  events: ReadonlyArray<{ id?: number | string | null; path?: string | null }> | null | undefined,
  fallbackId: number = OUJDA_MODULE_EVENT_ID
): number {
  if (!Array.isArray(events)) return fallbackId;
  for (const ev of events) {
    if (normalizePiscinePath(ev?.path) === OUJDA_MODULE_PATH) {
      const id = Number(ev?.id);
      if (Number.isInteger(id) && id > 0) return id;
    }
  }
  return fallbackId;
}

export function buildModuleLevelMap(
  moduleUsers: ReadonlyArray<{ userLogin?: string | null; level?: unknown }> | null | undefined
): Map<string, number> {
  const map = new Map<string, number>();
  if (!Array.isArray(moduleUsers)) return map;
  for (const row of moduleUsers) {
    if (!row?.userLogin) continue;
    const key = normalizePiscineLogin(row.userLogin);
    if (!key) continue;
    const parsed = parseVerifiedLevel(row.level);
    if (parsed === null) continue;
    const existing = map.get(key);
    if (existing === undefined || parsed > existing) {
      map.set(key, parsed);
    }
  }
  return map;
}

export function buildModuleMembershipSet(
  moduleUsers: ReadonlyArray<{ userLogin?: string | null }> | null | undefined
): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(moduleUsers)) return set;
  for (const row of moduleUsers) {
    if (!row?.userLogin) continue;
    const key = normalizePiscineLogin(row.userLogin);
    if (key) set.add(key);
  }
  return set;
}

export function parseVerifiedLevel(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") {
    return null;
  }
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function findPiscinePassRuleByEventId(
  eventId: number | null | undefined,
  thresholds: Readonly<Record<number, PiscinePassRule | null>> = PISCINE_STATUS_CONFIG.byEventId
): PiscinePassRule | null {
  if (typeof eventId !== "number" || !Number.isInteger(eventId) || eventId <= 0) {
    return null;
  }
  return thresholds[eventId] ?? null;
}

export function findPiscinePassRule(params: {
  eventId?: number | null;
  path?: string | null;
  moduleEventIdOverride?: number | null;
  config?: {
    byPath?: Readonly<Record<string, PiscinePassRule | null>>;
    byEventId?: Readonly<Record<number, PiscinePassRule | null>>;
  };
}): PiscinePassRule | null {
  const byEventId = params.config?.byEventId ?? PISCINE_STATUS_CONFIG.byEventId;
  const byPath = params.config?.byPath ?? PISCINE_STATUS_CONFIG.byPath;

  let rule: PiscinePassRule | null = null;
  if (
    typeof params.eventId === "number" &&
    Number.isInteger(params.eventId) &&
    params.eventId > 0 &&
    Object.prototype.hasOwnProperty.call(byEventId, params.eventId)
  ) {
    rule = byEventId[params.eventId] ?? null;
  } else {
    const normPath = normalizePiscinePath(params.path);
    if (normPath && Object.prototype.hasOwnProperty.call(byPath, normPath)) {
      rule = byPath[normPath] ?? null;
    }
  }

  if (!rule) return null;

  if (
    rule.mode !== "eventLevel" &&
    typeof params.moduleEventIdOverride === "number" &&
    Number.isInteger(params.moduleEventIdOverride) &&
    params.moduleEventIdOverride > 0
  ) {
    return { ...rule, sourceEventId: params.moduleEventIdOverride };
  }

  return rule;
}

export type EditionTimeState = "upcoming" | "in_progress" | "completed" | "unknown";

function formatIsoDay(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  return new Date(ms).toISOString().slice(0, 10);
}

export function getEditionTimeState(params: {
  startDate?: string | null;
  endDate?: string | null;
  nowMs?: number;
}): EditionTimeState {
  const nowMs = params.nowMs ?? Date.now();
  const startMs = params.startDate ? Date.parse(params.startDate) : Number.NaN;
  const endMs = params.endDate ? Date.parse(params.endDate) : Number.NaN;

  if (Number.isFinite(startMs) && startMs > nowMs) {
    return "upcoming";
  }
  if (Number.isFinite(endMs)) {
    if (endMs >= nowMs) return "in_progress";
    return "completed";
  }
  if (Number.isFinite(startMs)) {
    const thirtyFiveDaysMs = 35 * 24 * 60 * 60 * 1000;
    return nowMs - startMs < thirtyFiveDaysMs ? "in_progress" : "completed";
  }
  return "unknown";
}

export function findLaterAttemptEventId(params: {
  login: string;
  currentEventId: number;
  currentPath: string;
  currentStartDate?: string | null;
  allEditions: ReadonlyArray<EditionSummaryInput>;
  enrollmentsByEventId:
    | Readonly<Record<number, ReadonlyArray<string> | ReadonlySet<string>>>
    | ReadonlyMap<number, ReadonlySet<string>>;
}): number | null {
  const loginKey = normalizePiscineLogin(params.login);
  const targetPath = normalizePiscinePath(params.currentPath);
  if (!loginKey || !targetPath) return null;

  const currentEdition = params.allEditions.find((e) => e.eventId === params.currentEventId);
  const curStartRaw = params.currentStartDate ?? currentEdition?.startDate ?? null;
  const curStartMs = curStartRaw ? Date.parse(curStartRaw) : Number.NaN;

  const hasLogin = (eventId: number): boolean => {
    const entry =
      params.enrollmentsByEventId instanceof Map
        ? params.enrollmentsByEventId.get(eventId)
        : (params.enrollmentsByEventId as Readonly<Record<number, ReadonlyArray<string> | ReadonlySet<string>>>)[eventId];
    if (!entry) return false;
    if (entry instanceof Set) return entry.has(loginKey);
    return (entry as ReadonlyArray<string>).includes(loginKey);
  };

  let bestEventId: number | null = null;
  let bestStartMs = Number.NEGATIVE_INFINITY;

  for (const ed of params.allEditions) {
    if (ed.eventId === params.currentEventId) continue;
    if (normalizePiscinePath(ed.path) !== targetPath) continue;

    const edStartMs = ed.startDate ? Date.parse(ed.startDate) : Number.NaN;
    const isLater =
      Number.isFinite(edStartMs) && Number.isFinite(curStartMs)
        ? edStartMs > curStartMs || (edStartMs === curStartMs && ed.eventId > params.currentEventId)
        : ed.eventId > params.currentEventId;

    if (!isLater) continue;
    if (!hasLogin(ed.eventId)) continue;

    const cmpMs = Number.isFinite(edStartMs) ? edStartMs : Number.NEGATIVE_INFINITY;
    if (
      bestEventId === null ||
      cmpMs > bestStartMs ||
      (cmpMs === bestStartMs && ed.eventId > bestEventId)
    ) {
      bestEventId = ed.eventId;
      bestStartMs = cmpMs;
    }
  }

  return bestEventId;
}

export function isRootPiscineVerdictRecord(
  record: {
    objectId?: number | string | null;
    path?: string | null;
    object?: { id?: number | string | null; type?: string | null } | null;
  },
  session: {
    objectId?: number | null;
    path?: string | null;
  }
): boolean {
  const objType = typeof record.object?.type === "string" ? record.object.type.trim().toLowerCase() : "";
  if (objType === "piscine") return true;

  const recObjectId = Number(record.objectId ?? record.object?.id);
  if (
    typeof session.objectId === "number" &&
    Number.isFinite(session.objectId) &&
    Number.isFinite(recObjectId) &&
    recObjectId === session.objectId
  ) {
    return true;
  }

  const recPath = normalizePiscinePath(record.path);
  const sessionPath = normalizePiscinePath(session.path);
  if (recPath && sessionPath && recPath === sessionPath) {
    return true;
  }

  return false;
}

export function resolvePiscineStatus(input: ResolvePiscineStatusInput): PiscineStatusResolution {
  // 1. Time state guard before evaluating pass/fail on any edition
  const timeState = getEditionTimeState({
    startDate: input.startDate,
    endDate: input.endDate,
    nowMs: input.nowMs,
  });

  if (timeState === "upcoming") {
    return {
      status: "upcoming",
      source: "event",
      reason: input.startDate
        ? `Upcoming edition (starts ${formatIsoDay(input.startDate)})`
        : "Upcoming edition",
    };
  }

  if (timeState === "in_progress") {
    return {
      status: "in_progress",
      source: "event",
      reason: input.endDate
        ? `Edition in progress (ends ${formatIsoDay(input.endDate)})`
        : "Edition in progress",
    };
  }

  // 2. Per-edition / per-path rule lookup (unconfigured non-Rust piscines stay unknown)
  const rule = findPiscinePassRule({
    eventId: input.eventId,
    path: input.path,
    moduleEventIdOverride: input.moduleEventId,
    config: input.config,
  });

  if (!rule) {
    return {
      status: "unknown",
      source: "none",
      reason: input.eventId
        ? `No pass threshold configured for event ${input.eventId}`
        : "No pass threshold configured for this piscine",
    };
  }

  // 3. Retake override for earlier editions when student retook the exact same path later
  if (
    rule.detectRetakesByLaterEdition &&
    typeof input.supersededByEventId === "number" &&
    Number.isInteger(input.supersededByEventId) &&
    input.supersededByEventId > 0 &&
    input.supersededByEventId !== input.eventId
  ) {
    return {
      status: "failed",
      source: "event",
      reason: `Retook in later edition (event ${input.supersededByEventId})`,
    };
  }

  const effectiveEventId =
    rule.mode === "eventLevel"
      ? input.eventId
      : rule.sourceEventId ?? OUJDA_MODULE_EVENT_ID;
  const levelLabel = rule.mode === "eventLevel" ? "Piscine" : rule.sourceLabel ?? "Module";

  // 4. Module membership mode (used only when verified for a track)
  if (rule.mode === "moduleMembership") {
    if (input.hasModuleEntry === undefined && input.moduleLevel === undefined) {
      return {
        status: "unknown",
        source: "none",
        reason: `Module membership unavailable (event ${effectiveEventId})`,
      };
    }
    const enrolled = Boolean(input.hasModuleEntry ?? (parseVerifiedLevel(input.moduleLevel) !== null));
    return {
      status: enrolled ? "passed" : "failed",
      source: "level",
      reason: enrolled
        ? `Enrolled in ${OUJDA_MODULE_PATH} (event ${effectiveEventId})`
        : `Not enrolled in ${OUJDA_MODULE_PATH} (event ${effectiveEventId})`,
    };
  }

  // 5. Level threshold mode (moduleLevel or eventLevel)
  const usesExternalSource = rule.mode === "moduleLevel";
  const rawLevel = usesExternalSource ? input.moduleLevel : input.level;
  const explicitFlag = usesExternalSource ? input.hasModuleLevel : input.hasLevel;
  const verifiedLevel = parseVerifiedLevel(rawLevel);
  const hasRealLevel =
    explicitFlag !== undefined ? explicitFlag && verifiedLevel !== null : verifiedLevel !== null;

  if (!hasRealLevel || verifiedLevel === null) {
    return {
      status: "unknown",
      source: "none",
      reason: effectiveEventId
        ? `${levelLabel} level unavailable for this student (event ${effectiveEventId})`
        : `${levelLabel} level unavailable for this student`,
    };
  }

  if (typeof rule.minPassLevel !== "number") {
    return {
      status: "unknown",
      source: "none",
      reason: `No pass threshold configured for event ${effectiveEventId}`,
    };
  }

  const op = rule.operator ?? "gte";
  const passed = op === "gte" ? verifiedLevel >= rule.minPassLevel : verifiedLevel > rule.minPassLevel;
  if (passed) {
    const cmp = op === "gte" ? "≥" : ">";
    return {
      status: "passed",
      source: "level",
      reason: `${levelLabel} level ${verifiedLevel} ${cmp} ${rule.minPassLevel} (event ${effectiveEventId})`,
    };
  }

  if (typeof rule.failMaxLevel === "number") {
    if (verifiedLevel <= rule.failMaxLevel) {
      return {
        status: "failed",
        source: "level",
        reason: `${levelLabel} level ${verifiedLevel} ≤ ${rule.failMaxLevel} (event ${effectiveEventId})`,
      };
    }
    return {
      status: "review",
      source: "level",
      reason: `${levelLabel} level ${verifiedLevel} needs review (${rule.failMaxLevel} < ${verifiedLevel} < ${rule.minPassLevel}, event ${effectiveEventId})`,
    };
  }

  const cmp = op === "gte" ? "<" : "≤";
  return {
    status: "failed",
    source: "level",
    reason: `${levelLabel} level ${verifiedLevel} ${cmp} ${rule.minPassLevel} (event ${effectiveEventId})`,
  };
}

export interface PiscineStatusBadgeStyle {
  label: string | null;
  cardBorderClass: string;
  cardHoverClass: string;
  cardTintClass: string;
  badgeClass: string;
}

export function getPiscineStatusBadgeStyle(status: PiscineOutcomeStatus): PiscineStatusBadgeStyle {
  switch (status) {
    case "passed":
      return {
        label: "Succès",
        cardBorderClass: "ring-1 ring-emerald-500/70 border border-emerald-500/60 dark:border-emerald-500/60",
        cardHoverClass:
          "hover:border-emerald-400/85 dark:hover:border-emerald-400/85 hover:ring-emerald-400/85 hover:shadow-[0_0_24px_rgba(16,185,129,0.22)]",
        cardTintClass: "bg-emerald-500/[0.03] dark:bg-emerald-500/[0.045]",
        badgeClass:
          "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35",
      };
    case "failed":
      return {
        label: "Failed",
        cardBorderClass: "ring-1 ring-rose-500/70 border border-rose-500/60 dark:border-rose-500/60",
        cardHoverClass:
          "hover:border-rose-400/85 dark:hover:border-rose-400/85 hover:ring-rose-400/85 hover:shadow-[0_0_24px_rgba(244,63,94,0.22)]",
        cardTintClass: "bg-rose-500/[0.03] dark:bg-rose-500/[0.045]",
        badgeClass:
          "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35",
      };
    case "in_progress":
      return {
        label: "In Progress",
        cardBorderClass: "ring-1 ring-amber-500/50 border border-amber-500/45 dark:border-amber-500/45",
        cardHoverClass:
          "hover:border-amber-400/75 dark:hover:border-amber-400/75 hover:ring-amber-400/70 hover:shadow-[0_0_22px_rgba(245,158,11,0.18)]",
        cardTintClass: "bg-amber-500/[0.025] dark:bg-amber-500/[0.035]",
        badgeClass:
          "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35",
      };
    case "upcoming":
      return {
        label: "Upcoming",
        cardBorderClass: "ring-1 ring-sky-500/45 border border-sky-500/40 dark:border-sky-500/40",
        cardHoverClass:
          "hover:border-sky-400/75 dark:hover:border-sky-400/75 hover:ring-sky-400/70 hover:shadow-[0_0_22px_rgba(14,165,233,0.18)]",
        cardTintClass: "bg-sky-500/[0.025] dark:bg-sky-500/[0.035]",
        badgeClass:
          "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35",
      };
    case "review":
      return {
        label: "Review",
        cardBorderClass: "ring-1 ring-violet-500/55 border border-violet-500/50 dark:border-violet-500/50",
        cardHoverClass:
          "hover:border-violet-400/80 dark:hover:border-violet-400/80 hover:ring-violet-400/75 hover:shadow-[0_0_22px_rgba(139,92,246,0.2)]",
        cardTintClass: "bg-violet-500/[0.03] dark:bg-violet-500/[0.04]",
        badgeClass:
          "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35",
      };
    default:
      return {
        label: null,
        cardBorderClass: "",
        cardHoverClass: "",
        cardTintClass: "",
        badgeClass:
          "bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-white/10",
      };
  }
}

export interface PiscineStatusCounts {
  all: number;
  passed: number;
  failed: number;
  in_progress: number;
  upcoming: number;
  review: number;
  unknown: number;
}

export function countPiscineStatuses(
  rows: Array<{ piscineStatus?: PiscineStatusResolution | null }>
): PiscineStatusCounts {
  let passed = 0;
  let failed = 0;
  let in_progress = 0;
  let upcoming = 0;
  let review = 0;
  let unknown = 0;

  for (const row of rows) {
    const status = row.piscineStatus?.status ?? "unknown";
    if (status === "passed") passed += 1;
    else if (status === "failed") failed += 1;
    else if (status === "in_progress") in_progress += 1;
    else if (status === "upcoming") upcoming += 1;
    else if (status === "review") review += 1;
    else unknown += 1;
  }

  return {
    all: rows.length,
    passed,
    failed,
    in_progress,
    upcoming,
    review,
    unknown,
  };
}
