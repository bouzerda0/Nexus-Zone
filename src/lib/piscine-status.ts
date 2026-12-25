export type PiscineOutcomeStatus =
  | "passed"
  | "failed"
  | "in_progress"
  | "upcoming"
  | "review"
  | "unknown";

export type PiscineOutcomeSource = "graphql" | "level" | "cache" | "event" | "snapshot" | "none";

export type PiscineResolutionMethod =
  | "time_guard"
  | "retake"
  | "module_membership"
  | "module_delta"
  | "locked_baseline"
  | "baseline"
  | "auto_gap"
  | "unknown";

export type PiscineRuleMode = "moduleLevel" | "moduleMembership" | "piscineLevel";

export interface PiscineStatusResolution {
  status: PiscineOutcomeStatus;
  source: PiscineOutcomeSource;
  method?: PiscineResolutionMethod;
  reason?: string;
  delta?: number | null;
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

export type PiscineSnapshotPhase = "start" | "final";

export interface PiscineSnapshotRow {
  userLogin: string;
  moduleLevel: number | null;
  piscineLevel: number | null;
  capturedAt?: string | null;
}

export interface PiscineSnapshotState {
  eventId: number;
  startCapturedAt: string | null;
  finalUpdatedAt: string | null;
  isLocked: boolean;
}

export interface PiscineSnapshotBundle {
  state: PiscineSnapshotState | null;
  startByLogin: Record<string, PiscineSnapshotRow>;
  finalByLogin: Record<string, PiscineSnapshotRow>;
}

export interface GapBoundary {
  failMax: number;
  passMin: number;
  gapWidth: number;
}

export const OUJDA_MODULE_PATH = "/oujda/module";
export const OUJDA_MODULE_EVENT_ID = 41;
export const MIN_PISCINE_DURATION_MS = 24 * 60 * 60 * 1000;

export const GO_SELECTION_PATHS: ReadonlySet<string> = new Set([
  "/oujda/piscine-go",
  "/oujda/piscine-go-oujda",
]);

export interface PiscinePassRule {
  mode: PiscineRuleMode;
  familyKey?: string;
  sourceEventId?: number;
  sourceLabel?: string;
  minPassLevel?: number;
  failMaxLevel?: number;
  operator?: "gte" | "gt";
  detectRetakesByLaterEdition?: boolean;
  label?: string;
}

const GO_SELECTION_RULE: PiscinePassRule = {
  mode: "moduleMembership",
  familyKey: "go",
  sourceEventId: OUJDA_MODULE_EVENT_ID,
  sourceLabel: "Module",
  detectRetakesByLaterEdition: true,
  label: "Piscine Go",
};

export const PISCINE_RULES: {
  byPath: Readonly<Record<string, PiscinePassRule | null>>;
  byEventId: Readonly<Record<number, PiscinePassRule | null>>;
} = {
  byPath: {
    "/oujda/module/piscine-rust": {
      mode: "moduleLevel",
      familyKey: "rust",
      sourceEventId: OUJDA_MODULE_EVENT_ID,
      sourceLabel: "Module",
      minPassLevel: 37,
      failMaxLevel: 35,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine Rust",
    },
    "/oujda/module/piscine-js": {
      mode: "moduleLevel",
      familyKey: "js",
      sourceEventId: OUJDA_MODULE_EVENT_ID,
      sourceLabel: "Module",
      minPassLevel: 35,
      failMaxLevel: 22,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine JS",
    },
    "/oujda/module/piscine-java": {
      mode: "moduleLevel",
      familyKey: "java",
      sourceEventId: OUJDA_MODULE_EVENT_ID,
      sourceLabel: "Module",
      minPassLevel: 42,
      failMaxLevel: 41,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine Java",
    },
    "/oujda/module/ai-piscine": {
      mode: "piscineLevel",
      familyKey: "ai",
      sourceLabel: "Piscine",
      minPassLevel: 13,
      failMaxLevel: 6,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "AI Piscine",
    },
    "/oujda/module/piscine-flutter": {
      mode: "piscineLevel",
      familyKey: "flutter",
      sourceLabel: "Piscine",
      minPassLevel: 13,
      failMaxLevel: 5,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine Flutter",
    },
    "/oujda/module/piscine-blockchain": {
      mode: "piscineLevel",
      familyKey: "blockchain",
      sourceLabel: "Piscine",
      minPassLevel: 10,
      failMaxLevel: 2,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine Blockchain",
    },
    "/oujda/module/piscine-ux": {
      mode: "piscineLevel",
      familyKey: "ux",
      sourceLabel: "Piscine",
      minPassLevel: 3,
      failMaxLevel: 1,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine UX",
    },
    "/oujda/module/piscine-scripting": {
      mode: "piscineLevel",
      familyKey: "scripting",
      sourceLabel: "Piscine",
      minPassLevel: 15,
      failMaxLevel: 9,
      operator: "gte",
      detectRetakesByLaterEdition: true,
      label: "Piscine Scripting",
    },
    "/oujda/piscine-go": GO_SELECTION_RULE,
    "/oujda/piscine-go-oujda": GO_SELECTION_RULE,
  },
  byEventId: {},
};

export const PISCINE_STATUS_CONFIG = PISCINE_RULES;

export const PISCINE_PASS_LEVELS: Readonly<Record<number, PiscinePassRule | null>> =
  PISCINE_RULES.byEventId;

export interface EditionSummaryInput {
  eventId: number;
  path: string;
  startDate?: string | null;
  endDate?: string | null;
}

export type MissingGateBehavior = "keep_base_status" | "fail" | "pending";

export interface PostCheckpointGateException {
  gateEventId: number;
  minGateLevel: number;
  missingGateBehavior: MissingGateBehavior;
  note?: string;
}

/**
 * Scoped post-checkpoint gate exceptions keyed by piscine eventId.
 *
 * 402 (/oujda/module/piscine-java, 2026-08-23 -> 2026-09-18):
 *   - progress/result are RLS-restricted and exam check (599) has level 0 for all 24 students.
 *   - Parent event 598 (/oujda/java, 2026-09-17 -> 2026-10-15) exposes event_user.level (8/6/4/3/0).
 *   - Java retakers morida (598 level 3) and zbourazz (598 level 4) are banned/inactive, confirming level <= 4 fails.
 *   - Adjust minGateLevel (6 vs 8) or missingGateBehavior ("keep_base_status" | "fail" | "pending") here.
 */
export const PISCINE_POST_CHECKPOINT_GATE_EXCEPTIONS: Readonly<
  Record<number, PostCheckpointGateException>
> = {
  402: {
    gateEventId: 598,
    minGateLevel: 6, // SET TO 6 OR 8 AS NEEDED
    missingGateBehavior: "keep_base_status", // "keep_base_status" | "fail" | "pending"
    note: "Post-checkpoint parent event /oujda/java (598) exposes public event_user.level scores.",
  },
};

export function findPostCheckpointGateException(
  eventId?: number | null
): PostCheckpointGateException | null {
  if (typeof eventId !== "number" || !Number.isInteger(eventId) || eventId <= 0) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(PISCINE_POST_CHECKPOINT_GATE_EXCEPTIONS, eventId)
    ? PISCINE_POST_CHECKPOINT_GATE_EXCEPTIONS[eventId]
    : null;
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
  startSnapshot?: PiscineSnapshotRow | null;
  finalSnapshot?: PiscineSnapshotRow | null;
  isSnapshotLocked?: boolean;
  hasSignificantOverlap?: boolean;
  deltaGap?: GapBoundary | null;
  autoGap?: GapBoundary | null;
  useAutoGapOnShiftedBaseline?: boolean;
  gateLevel?: number | null;
  hasGateEntry?: boolean;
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

export function isGoSelectionPath(path: string | null | undefined): boolean {
  return GO_SELECTION_PATHS.has(normalizePiscinePath(path));
}

export function isModulePiscinePath(path: string | null | undefined): boolean {
  return normalizePiscinePath(path).startsWith(`${OUJDA_MODULE_PATH}/`);
}

export function isExcludedPiscineEvent(event: {
  id?: number | string | null;
  path?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  startAt?: string | null;
  endAt?: string | null;
}): boolean {
  const normPath = normalizePiscinePath(event?.path);
  if (!normPath) return true;

  if (normPath.startsWith("/discovery-track/") || normPath.includes("/discovery-track/")) {
    return true;
  }

  if (!isModulePiscinePath(normPath) && !isGoSelectionPath(normPath)) {
    return true;
  }

  const startRaw = event?.startDate ?? event?.startAt ?? null;
  const endRaw = event?.endDate ?? event?.endAt ?? null;
  if (startRaw && endRaw) {
    const startMs = Date.parse(startRaw);
    const endMs = Date.parse(endRaw);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs - startMs < MIN_PISCINE_DURATION_MS) {
      return true;
    }
  }

  return false;
}

export function getPiscineFamilyKey(path: string | null | undefined): string {
  const normPath = normalizePiscinePath(path);
  if (!normPath) return "";
  if (isGoSelectionPath(normPath)) return "go";
  return normPath;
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
  thresholds: Readonly<Record<number, PiscinePassRule | null>> = PISCINE_RULES.byEventId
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
  const byEventId = params.config?.byEventId ?? PISCINE_RULES.byEventId;
  const byPath = params.config?.byPath ?? PISCINE_RULES.byPath;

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
    } else if (isGoSelectionPath(normPath)) {
      rule = GO_SELECTION_RULE;
    }
  }

  if (!rule) return null;

  if (
    rule.mode !== "piscineLevel" &&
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

export function hasSignificantModuleOverlap(
  target: EditionSummaryInput,
  allEditions: ReadonlyArray<EditionSummaryInput>
): boolean {
  if (!isModulePiscinePath(target.path)) return false;
  const startMs = target.startDate ? Date.parse(target.startDate) : Number.NaN;
  const endMs = target.endDate ? Date.parse(target.endDate) : Number.NaN;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return false;
  }
  const targetDuration = endMs - startMs;

  for (const other of allEditions) {
    if (other.eventId === target.eventId) continue;
    if (isExcludedPiscineEvent({ id: other.eventId, path: other.path, startDate: other.startDate, endDate: other.endDate })) {
      continue;
    }
    if (!isModulePiscinePath(other.path)) continue;
    const oStart = other.startDate ? Date.parse(other.startDate) : Number.NaN;
    const oEnd = other.endDate ? Date.parse(other.endDate) : Number.NaN;
    if (!Number.isFinite(oStart) || !Number.isFinite(oEnd) || oEnd <= oStart) continue;

    const overlapStart = Math.max(startMs, oStart);
    const overlapEnd = Math.min(endMs, oEnd);
    const overlapMs = overlapEnd - overlapStart;
    if (overlapMs > 0 && overlapMs / targetDuration > 0.5) {
      return true;
    }
  }
  return false;
}

export function detectWidestGap(
  values: ReadonlyArray<number | null | undefined>,
  options?: { minGapWidth?: number }
): GapBoundary | null {
  const minGapWidth = options?.minGapWidth ?? 2;
  const unique = Array.from(
    new Set(
      values.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    )
  ).sort((a, b) => a - b);

  if (unique.length < 2) return null;

  let bestGap: GapBoundary | null = null;
  let tied = false;

  for (let i = 0; i < unique.length - 1; i += 1) {
    const prev = unique[i];
    const next = unique[i + 1];
    const width = next - prev;
    if (width < minGapWidth) continue;
    if (!bestGap || width > bestGap.gapWidth) {
      bestGap = { failMax: prev, passMin: next, gapWidth: width };
      tied = false;
    } else if (width === bestGap.gapWidth) {
      tied = true;
    }
  }

  if (!bestGap || tied) return null;
  return bestGap;
}

export function computeModuleDelta(
  startSnapshot: PiscineSnapshotRow | null | undefined,
  finalSnapshot: PiscineSnapshotRow | null | undefined
): number | null {
  const startLvl = parseVerifiedLevel(startSnapshot?.moduleLevel);
  const finalLvl = parseVerifiedLevel(finalSnapshot?.moduleLevel);
  if (startLvl === null || finalLvl === null) return null;
  return finalLvl - startLvl;
}

export function isBaselineShifted(
  values: ReadonlyArray<number | null | undefined>,
  rule: PiscinePassRule
): boolean {
  if (typeof rule.minPassLevel !== "number") return false;
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (nums.length < 2) return false;
  const op = rule.operator ?? "gte";
  const allPass = nums.every((v) => (op === "gte" ? v >= rule.minPassLevel! : v > rule.minPassLevel!));
  const failBound = typeof rule.failMaxLevel === "number" ? rule.failMaxLevel : rule.minPassLevel - 1;
  const allFail = nums.every((v) => v <= failBound);
  return allPass || allFail;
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
  nowMs?: number;
}): number | null {
  const loginKey = normalizePiscineLogin(params.login);
  const targetFamily = getPiscineFamilyKey(params.currentPath);
  if (!loginKey || !targetFamily) return null;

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
    if (
      isExcludedPiscineEvent({
        id: ed.eventId,
        path: ed.path,
        startDate: ed.startDate,
        endDate: ed.endDate,
      })
    ) {
      continue;
    }
    if (getPiscineFamilyKey(ed.path) !== targetFamily) continue;

    const timeState = getEditionTimeState({
      startDate: ed.startDate,
      endDate: ed.endDate,
      nowMs: params.nowMs,
    });
    if (timeState === "upcoming") continue;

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

function applyPostCheckpointGateException(
  input: ResolvePiscineStatusInput,
  baseResolution: PiscineStatusResolution
): PiscineStatusResolution {
  const gateConfig = findPostCheckpointGateException(input.eventId);
  if (!gateConfig) return baseResolution;

  if (input.hasGateEntry === undefined && input.gateLevel === undefined) {
    return baseResolution;
  }

  const parsedGateLevel = parseVerifiedLevel(input.gateLevel);
  if ((input.hasGateEntry === true || input.hasGateEntry === undefined) && parsedGateLevel !== null) {
    const passed = parsedGateLevel >= gateConfig.minGateLevel;
    return {
      status: passed ? "passed" : "failed",
      source: "level",
      method: baseResolution.method ?? "baseline",
      reason: passed
        ? `Post-checkpoint gate passed: event ${gateConfig.gateEventId} level ${parsedGateLevel} ≥ ${gateConfig.minGateLevel}`
        : `Post-checkpoint gate failed: event ${gateConfig.gateEventId} level ${parsedGateLevel} < ${gateConfig.minGateLevel}`,
      delta: baseResolution.delta,
    };
  }

  if (gateConfig.missingGateBehavior === "fail") {
    return {
      status: "failed",
      source: "event",
      method: baseResolution.method ?? "baseline",
      reason: `Missing from post-checkpoint gate event ${gateConfig.gateEventId}`,
      delta: baseResolution.delta,
    };
  }

  if (gateConfig.missingGateBehavior === "pending") {
    return {
      status: "review",
      source: "event",
      method: baseResolution.method ?? "baseline",
      reason: `Pending post-checkpoint gate event ${gateConfig.gateEventId}`,
      delta: baseResolution.delta,
    };
  }

  return baseResolution;
}

function resolveBasePiscineStatus(input: ResolvePiscineStatusInput): PiscineStatusResolution {
  const isLocked = Boolean(input.isSnapshotLocked && input.finalSnapshot);
  const normPath = normalizePiscinePath(input.path);
  const effectiveModuleEventId = input.moduleEventId ?? OUJDA_MODULE_EVENT_ID;
  const rule = findPiscinePassRule({
    eventId: input.eventId,
    path: normPath,
    moduleEventIdOverride: effectiveModuleEventId,
    config: input.config,
  });

  // 3. Go selection piscines (outside /oujda/module/)
  if (isGoSelectionPath(normPath) || rule?.mode === "moduleMembership") {
    if (isLocked) {
      const enrolled =
        input.finalSnapshot?.moduleLevel !== null && input.finalSnapshot?.moduleLevel !== undefined;
      return {
        status: enrolled ? "passed" : "failed",
        source: "snapshot",
        method: "module_membership",
        reason: enrolled
          ? `Locked snapshot: enrolled in ${OUJDA_MODULE_PATH} (event ${effectiveModuleEventId})`
          : `Locked snapshot: not in ${OUJDA_MODULE_PATH} (event ${effectiveModuleEventId})`,
      };
    }

    if (input.hasModuleEntry === undefined && input.moduleLevel === undefined) {
      return {
        status: "unknown",
        source: "none",
        method: "module_membership",
        reason: `Module membership unavailable (event ${effectiveModuleEventId})`,
      };
    }
    const enrolled = Boolean(input.hasModuleEntry ?? parseVerifiedLevel(input.moduleLevel) !== null);
    return {
      status: enrolled ? "passed" : "failed",
      source: "level",
      method: "module_membership",
      reason: enrolled
        ? `Enrolled in ${OUJDA_MODULE_PATH} (event ${effectiveModuleEventId})`
        : `Not in ${OUJDA_MODULE_PATH} (event ${effectiveModuleEventId})`,
    };
  }

  // 4. In-module sequential piscines with BOTH start AND final snapshots (no >50% overlap)
  const delta = computeModuleDelta(input.startSnapshot, input.finalSnapshot);
  if (isModulePiscinePath(normPath) && !input.hasSignificantOverlap && delta !== null) {
    const startLvl = parseVerifiedLevel(input.startSnapshot?.moduleLevel)!;
    const finalLvl = parseVerifiedLevel(input.finalSnapshot?.moduleLevel)!;
    const signedDelta = delta >= 0 ? `+${delta}` : `${delta}`;
    const reason = `Module ${startLvl} → ${finalLvl} (${signedDelta})`;

    if (input.deltaGap) {
      if (delta <= input.deltaGap.failMax) {
        return { status: "failed", source: "snapshot", method: "module_delta", reason, delta };
      }
      if (delta >= input.deltaGap.passMin) {
        return { status: "passed", source: "snapshot", method: "module_delta", reason, delta };
      }
      return { status: "review", source: "snapshot", method: "module_delta", reason, delta };
    }

    if (delta <= 0) {
      return { status: "failed", source: "snapshot", method: "module_delta", reason, delta };
    }
    if (delta >= 2) {
      return { status: "passed", source: "snapshot", method: "module_delta", reason, delta };
    }
    return { status: "review", source: "snapshot", method: "module_delta", reason, delta };
  }

  // 5. Fallback: locked final snapshot if present, else live Hasura levels
  const preferredMode: PiscineRuleMode =
    rule?.mode ?? (input.hasSignificantOverlap ? "piscineLevel" : "moduleLevel");
  const usesModuleLevel = preferredMode === "moduleLevel";

  const snapshotLevel = usesModuleLevel
    ? parseVerifiedLevel(input.finalSnapshot?.moduleLevel)
    : parseVerifiedLevel(input.finalSnapshot?.piscineLevel);
  const liveLevel = usesModuleLevel
    ? parseVerifiedLevel(input.moduleLevel)
    : parseVerifiedLevel(input.level);
  const explicitFlag = usesModuleLevel ? input.hasModuleLevel : input.hasLevel;

  const hasLiveLevel =
    explicitFlag !== undefined ? explicitFlag && liveLevel !== null : liveLevel !== null;

  const verifiedLevel = isLocked ? snapshotLevel : hasLiveLevel ? liveLevel : null;
  const source: PiscineOutcomeSource = isLocked ? "snapshot" : "level";
  const shortLabel = usesModuleLevel ? "module" : "piscine";
  const levelLabel = usesModuleLevel ? "Module" : "Piscine";
  const effectiveEventId = usesModuleLevel ? effectiveModuleEventId : input.eventId ?? null;

  if (verifiedLevel === null) {
    return {
      status: "unknown",
      source: "none",
      method: "unknown",
      reason: effectiveEventId
        ? `${levelLabel} level unavailable for this student (event ${effectiveEventId})`
        : `${levelLabel} level unavailable for this student`,
      delta,
    };
  }

  const shouldUseAutoGap =
    Boolean(input.autoGap) && (!rule || Boolean(input.useAutoGapOnShiftedBaseline));

  if (shouldUseAutoGap && input.autoGap) {
    const gapLabel = `Auto-detected gap (levels ${input.autoGap.failMax}–${input.autoGap.passMin})`;
    const reason = isLocked ? `Locked snapshot: ${gapLabel}` : gapLabel;
    if (verifiedLevel <= input.autoGap.failMax) {
      return { status: "failed", source, method: "auto_gap", reason, delta };
    }
    if (verifiedLevel >= input.autoGap.passMin) {
      return { status: "passed", source, method: "auto_gap", reason, delta };
    }
    return { status: "review", source, method: "auto_gap", reason, delta };
  }

  if (!rule || typeof rule.minPassLevel !== "number") {
    return {
      status: "unknown",
      source: "none",
      method: "unknown",
      reason: input.eventId
        ? `No unambiguous threshold for event ${input.eventId}`
        : "No unambiguous threshold for this piscine",
      delta,
    };
  }

  const method: PiscineResolutionMethod = isLocked ? "locked_baseline" : "baseline";
  const op = rule.operator ?? "gte";
  const passed = op === "gte" ? verifiedLevel >= rule.minPassLevel : verifiedLevel > rule.minPassLevel;

  if (passed) {
    const cmp = op === "gte" ? "≥" : ">";
    const reason = isLocked
      ? `Locked snapshot: ${shortLabel} ${verifiedLevel} ${cmp} ${rule.minPassLevel}`
      : effectiveEventId
      ? `${levelLabel} level ${verifiedLevel} ${cmp} ${rule.minPassLevel} (event ${effectiveEventId})`
      : `${levelLabel} level ${verifiedLevel} ${cmp} ${rule.minPassLevel}`;
    return { status: "passed", source, method, reason, delta };
  }

  if (typeof rule.failMaxLevel === "number") {
    if (verifiedLevel <= rule.failMaxLevel) {
      const reason = isLocked
        ? `Locked snapshot: ${shortLabel} ${verifiedLevel} ≤ ${rule.failMaxLevel}`
        : effectiveEventId
        ? `${levelLabel} level ${verifiedLevel} ≤ ${rule.failMaxLevel} (event ${effectiveEventId})`
        : `${levelLabel} level ${verifiedLevel} ≤ ${rule.failMaxLevel}`;
      return { status: "failed", source, method, reason, delta };
    }
    const low = rule.failMaxLevel + 1;
    const high = op === "gte" ? rule.minPassLevel - 1 : rule.minPassLevel;
    const rangeLabel = low === high ? `${low}` : `${low}–${high}`;
    const reason = isLocked
      ? `Locked snapshot: ${shortLabel} ${verifiedLevel} in review range (${rangeLabel})`
      : `${levelLabel} level ${verifiedLevel} in review range (${rangeLabel})`;
    return { status: "review", source, method, reason, delta };
  }

  const cmp = op === "gte" ? "<" : "≤";
  const reason = isLocked
    ? `Locked snapshot: ${shortLabel} ${verifiedLevel} ${cmp} ${rule.minPassLevel}`
    : effectiveEventId
    ? `${levelLabel} level ${verifiedLevel} ${cmp} ${rule.minPassLevel} (event ${effectiveEventId})`
    : `${levelLabel} level ${verifiedLevel} ${cmp} ${rule.minPassLevel}`;
  return { status: "failed", source, method, reason, delta };
}

export function resolvePiscineStatus(input: ResolvePiscineStatusInput): PiscineStatusResolution {
  // 1. Time state guard
  const timeState = getEditionTimeState({
    startDate: input.startDate,
    endDate: input.endDate,
    nowMs: input.nowMs,
  });

  if (timeState === "upcoming") {
    return {
      status: "upcoming",
      source: "event",
      method: "time_guard",
      reason: input.startDate
        ? `Upcoming edition (starts ${formatIsoDay(input.startDate)})`
        : "Upcoming edition",
    };
  }

  if (timeState === "in_progress") {
    return {
      status: "in_progress",
      source: "event",
      method: "time_guard",
      reason: input.endDate
        ? `Edition in progress (ends ${formatIsoDay(input.endDate)})`
        : "Edition in progress",
    };
  }

  // 2. Cross-edition retake override
  if (
    typeof input.supersededByEventId === "number" &&
    Number.isInteger(input.supersededByEventId) &&
    input.supersededByEventId > 0 &&
    input.supersededByEventId !== input.eventId
  ) {
    return {
      status: "failed",
      source: "event",
      method: "retake",
      reason: `Retook in later edition (event ${input.supersededByEventId})`,
    };
  }

  const baseResolution = resolveBasePiscineStatus(input);
  return applyPostCheckpointGateException(input, baseResolution);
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
