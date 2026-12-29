export interface RawGroupMember {
  userLogin?: string | null;
  accepted?: boolean | null;
}

export interface RawGroupAudit {
  id?: number | string | null;
  auditorLogin?: string | null;
  grade?: number | null;
  closureType?: string | null;
  createdAt?: string | null;
  endAt?: string | null;
}

export interface RawSquadGroup {
  id?: number | string | null;
  captainLogin?: string | null;
  createdAt?: string | null;
  startedWorkingAt?: string | null;
  status?: string | null;
  path?: string | null;
  object?: {
    id?: number | string | null;
    name?: string | null;
    type?: string | null;
    attrs?:
      | string
      | {
          groupMax?: number | string | null;
          group_max?: number | string | null;
          maxUsers?: number | string | null;
          max_users?: number | string | null;
          maxMembers?: number | string | null;
          max_members?: number | string | null;
          groupMaxSize?: number | string | null;
          maxGroupSize?: number | string | null;
          language?: string | null;
          [key: string]: unknown;
        }
      | null;
  } | null;
  members?: Array<RawGroupMember | null> | null;
  audits?: Array<RawGroupAudit | null> | null;
}

export type SquadLifecycleStage =
  | "setup"
  | "working"
  | "submitted"
  | "validated"
  | "failed"
  | "unknown";

export type SquadAuditOutcome = "pending" | "passed" | "failed";

export type SquadStageFilter =
  | "all"
  | "setup"
  | "working"
  | "submitted"
  | "validated"
  | "failed";

export interface SquadAuditorEntry {
  auditId: number;
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
  outcome: SquadAuditOutcome;
  grade: number | null;
  endAt: string | null;
}

export interface SquadAuditSummary {
  auditsDone: number;
  auditsTotal: number;
  auditors: SquadAuditorEntry[];
  unavailable: boolean;
}

export interface SquadMemberEntry {
  login: string;
  avatarUrl: string | null;
  displayName?: string | null;
  isLeader: boolean;
  accepted?: boolean | null;
}

export interface ProfileLookupEntry {
  login: string;
  avatarUrl: string | null;
  displayName?: string | null;
}

export const ZONE01_BASE_URL = "https://learn.zone01oujda.ma";

export const SQUAD_LIFECYCLE_LABELS: Record<SquadLifecycleStage, string> = {
  setup: "Setup",
  working: "Working",
  submitted: "Submitted · In Audit",
  validated: "Validated",
  failed: "Failed",
  unknown: "Sync pending",
};

export const SQUAD_STAGE_FILTER_CHIPS: ReadonlyArray<{
  id: SquadStageFilter;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "setup", label: "Setup" },
  { id: "working", label: "Working" },
  { id: "submitted", label: "Submitted" },
  { id: "validated", label: "Validated" },
  { id: "failed", label: "Failed" },
];

const VOIDED_AUDIT_CLOSURES = new Set([
  "cancelled",
  "canceled",
  "expired",
  "unused",
  "closed",
]);

export function normalizeLogin(login: string | null | undefined): string {
  return typeof login === "string" ? login.trim().toLowerCase() : "";
}

export function expandLoginCaseVariants(
  logins: Array<string | null | undefined>
): string[] {
  const result = new Set<string>();
  for (const raw of logins) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    result.add(trimmed);
    result.add(trimmed.toLowerCase());
  }
  return Array.from(result);
}

export function normalizeZone01Avatar(
  rawAvatar: string | null | undefined,
  baseDomain = ZONE01_BASE_URL
): string | null {
  if (typeof rawAvatar !== "string") return null;
  const trimmed = rawAvatar.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanBase = baseDomain.replace(/\/$/, "");
  if (trimmed.startsWith("/")) return `${cleanBase}${trimmed}`;
  return `${cleanBase}/git/avatars/${trimmed}`;
}

export function buildProfileLookup(
  entries: Array<{
    login?: string | null;
    avatarUrl?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    displayName?: string | null;
  }>
): Map<string, ProfileLookupEntry> {
  const map = new Map<string, ProfileLookupEntry>();
  for (const entry of entries) {
    const rawLogin = typeof entry.login === "string" ? entry.login.trim() : "";
    const key = normalizeLogin(rawLogin);
    if (!key) continue;
    const avatarUrl = normalizeZone01Avatar(entry.avatarUrl);
    const fullName =
      entry.displayName?.trim() ||
      [entry.firstName, entry.lastName]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ")
        .trim() ||
      null;

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        login: rawLogin,
        avatarUrl,
        displayName: fullName,
      });
    } else if (!existing.avatarUrl && avatarUrl) {
      map.set(key, {
        login: existing.login,
        avatarUrl,
        displayName: existing.displayName || fullName,
      });
    } else if (!existing.displayName && fullName) {
      map.set(key, {
        ...existing,
        displayName: fullName,
      });
    }
  }
  return map;
}

export function collectGroupLogins(groups: Array<RawSquadGroup | null | undefined>): string[] {
  const seen = new Map<string, string>();
  const register = (raw: string | null | undefined) => {
    const login = typeof raw === "string" ? raw.trim() : "";
    const key = normalizeLogin(login);
    if (key && !seen.has(key)) {
      seen.set(key, login);
    }
  };
  for (const group of groups) {
    if (!group) continue;
    register(group.captainLogin);
    if (Array.isArray(group.members)) {
      for (const member of group.members) {
        register(member?.userLogin);
      }
    }
    if (Array.isArray(group.audits)) {
      for (const audit of group.audits) {
        register(audit?.auditorLogin);
      }
    }
  }
  return Array.from(seen.values());
}

export function findMissingProfileLogins(
  groups: Array<RawSquadGroup | null | undefined>,
  profileMap: Map<string, ProfileLookupEntry>
): string[] {
  const missing = new Map<string, string>();
  for (const group of groups) {
    if (!group) continue;
    const captain = typeof group.captainLogin === "string" ? group.captainLogin.trim() : "";
    const captainKey = normalizeLogin(captain);
    if (captainKey) {
      const entry = profileMap.get(captainKey);
      if (!entry || !entry.avatarUrl) {
        missing.set(captainKey, captain);
      }
    }
    const rawMembers = Array.isArray(group.members) ? group.members : [];
    for (const member of rawMembers) {
      const login = typeof member?.userLogin === "string" ? member.userLogin.trim() : "";
      const key = normalizeLogin(login);
      if (key && !profileMap.has(key) && !missing.has(key)) {
        missing.set(key, login);
      }
    }
    const rawAudits = Array.isArray(group.audits) ? group.audits : [];
    for (const audit of rawAudits) {
      const login = typeof audit?.auditorLogin === "string" ? audit.auditorLogin.trim() : "";
      const key = normalizeLogin(login);
      if (key && !profileMap.has(key) && !missing.has(key)) {
        missing.set(key, login);
      }
    }
  }
  return Array.from(missing.values());
}

export function normalizeAuditOutcome(
  audit: RawGroupAudit | null | undefined
): SquadAuditOutcome {
  if (!audit) return "pending";
  if (typeof audit.grade === "number" && Number.isFinite(audit.grade)) {
    return audit.grade >= 1 ? "passed" : "failed";
  }
  const closure = (audit.closureType ?? "").trim().toLowerCase();
  if (closure === "succeeded") return "passed";
  if (closure === "failed") return "failed";
  return "pending";
}

function isCountableGroupAudit(audit: RawGroupAudit | null | undefined): boolean {
  if (!audit) return false;
  const login = typeof audit.auditorLogin === "string" ? audit.auditorLogin.trim() : "";
  if (!login) return false;
  if (typeof audit.grade === "number" && Number.isFinite(audit.grade)) return true;
  const closure = (audit.closureType ?? "").trim().toLowerCase();
  if (closure === "succeeded" || closure === "failed") return true;
  if (closure && VOIDED_AUDIT_CLOSURES.has(closure)) return false;
  return true;
}

export function deriveSquadAuditSummary(
  rawAudits: Array<RawGroupAudit | null> | null | undefined,
  profileMap: Map<string, ProfileLookupEntry>,
  options?: { unavailable?: boolean }
): SquadAuditSummary {
  if (options?.unavailable) {
    return { auditsDone: 0, auditsTotal: 0, auditors: [], unavailable: true };
  }
  if (!Array.isArray(rawAudits) || rawAudits.length === 0) {
    return { auditsDone: 0, auditsTotal: 0, auditors: [], unavailable: false };
  }

  const byAuditor = new Map<string, { audit: RawGroupAudit; outcome: SquadAuditOutcome; timestamp: number }>();

  for (const audit of rawAudits) {
    if (!isCountableGroupAudit(audit) || !audit) continue;
    const rawLogin = audit.auditorLogin!.trim();
    const key = normalizeLogin(rawLogin);
    if (!key) continue;
    const outcome = normalizeAuditOutcome(audit);
    const ts = Date.parse(audit.createdAt || audit.endAt || "") || 0;
    const existing = byAuditor.get(key);
    if (!existing) {
      byAuditor.set(key, { audit, outcome, timestamp: ts });
    } else if (existing.outcome === "pending" && outcome !== "pending") {
      byAuditor.set(key, { audit, outcome, timestamp: ts });
    } else if (existing.outcome === outcome && ts > existing.timestamp) {
      byAuditor.set(key, { audit, outcome, timestamp: ts });
    }
  }

  const auditors: SquadAuditorEntry[] = Array.from(byAuditor.entries())
    .map(([key, { audit, outcome }]) => {
      const rawLogin = audit.auditorLogin!.trim();
      const profile = profileMap.get(key);
      const numericGrade =
        typeof audit.grade === "number" && Number.isFinite(audit.grade)
          ? audit.grade
          : null;
      return {
        auditId: Number(audit.id) || 0,
        login: profile?.login || rawLogin,
        displayName: profile?.displayName ?? null,
        avatarUrl: profile?.avatarUrl ?? null,
        outcome,
        grade: numericGrade,
        endAt: typeof audit.endAt === "string" && audit.endAt.trim() ? audit.endAt : null,
      };
    })
    .sort((a, b) => {
      const order: Record<SquadAuditOutcome, number> = { passed: 0, failed: 1, pending: 2 };
      const diff = order[a.outcome] - order[b.outcome];
      return diff !== 0 ? diff : a.login.localeCompare(b.login);
    });

  const auditsDone = auditors.filter((a) => a.outcome !== "pending").length;
  return {
    auditsDone,
    auditsTotal: auditors.length,
    auditors,
    unavailable: false,
  };
}

export function resolveSquadLifecycle(input: {
  groupStatus?: string | null;
  grade?: number | null;
  isDone?: boolean | null;
  auditors?: Array<{ outcome: SquadAuditOutcome }> | null;
}): SquadLifecycleStage {
  const raw = (input.groupStatus ?? "").trim().toLowerCase();
  const hasGrade = typeof input.grade === "number" && Number.isFinite(input.grade);
  const auditors = Array.isArray(input.auditors) ? input.auditors : [];
  const hasPendingAudit = auditors.some((a) => a.outcome === "pending");
  const completedAudits = auditors.filter((a) => a.outcome !== "pending");

  if (raw === "setup") return "setup";
  if (raw === "working" || raw === "in progress") return "working";
  if (raw === "audit" || raw === "submitted") return "submitted";

  if (raw === "finished" || raw === "complete" || raw === "done") {
    if (hasGrade) {
      return input.grade! >= 1 ? "validated" : "failed";
    }
    if (completedAudits.length > 0 && !hasPendingAudit) {
      if (completedAudits.every((a) => a.outcome === "passed")) return "validated";
      if (completedAudits.every((a) => a.outcome === "failed")) return "failed";
    }
    if (input.isDone === true) {
      return "validated";
    }
    return "unknown";
  }

  if (hasGrade && input.isDone !== false) {
    return input.grade! >= 1 ? "validated" : "failed";
  }
  if (hasPendingAudit) return "submitted";
  return "unknown";
}

export function resolveSquadLeaderAndMembers(
  group: RawSquadGroup,
  profileMap: Map<string, ProfileLookupEntry>
): {
  captainLogin: string | null;
  captainAvatarUrl: string | null;
  members: SquadMemberEntry[];
} {
  const rawCaptain = typeof group.captainLogin === "string" ? group.captainLogin.trim() : "";
  const captainKey = normalizeLogin(rawCaptain);
  const captainLogin = captainKey ? rawCaptain : null;

  const memberByKey = new Map<string, { login: string; accepted: boolean | null }>();
  const rawMembers = Array.isArray(group.members) ? group.members : [];
  for (const member of rawMembers) {
    const login = typeof member?.userLogin === "string" ? member.userLogin.trim() : "";
    const key = normalizeLogin(login);
    if (!key) continue;
    const accepted = typeof member?.accepted === "boolean" ? member.accepted : null;
    if (!memberByKey.has(key)) {
      memberByKey.set(key, { login, accepted });
    }
  }

  if (captainKey && captainLogin && !memberByKey.has(captainKey)) {
    memberByKey.set(captainKey, { login: captainLogin, accepted: null });
  }

  const orderedEntries: Array<{ key: string; login: string; accepted: boolean | null }> = [];
  if (captainKey) {
    const cap = memberByKey.get(captainKey);
    orderedEntries.push({
      key: captainKey,
      login: cap?.login || captainLogin!,
      accepted: cap?.accepted ?? null,
    });
  }
  for (const [key, value] of memberByKey.entries()) {
    if (captainKey && key === captainKey) continue;
    orderedEntries.push({ key, login: value.login, accepted: value.accepted });
  }

  const members: SquadMemberEntry[] = orderedEntries.map(({ key, login, accepted }) => {
    const profile = profileMap.get(key);
    return {
      login: profile?.login || login,
      avatarUrl: profile?.avatarUrl ?? null,
      displayName: profile?.displayName ?? null,
      isLeader: Boolean(captainKey && key === captainKey),
      accepted,
    };
  });

  const resolvedCaptain = captainKey
    ? members.find((m) => m.isLeader) || null
    : null;

  return {
    captainLogin: resolvedCaptain?.login ?? captainLogin,
    captainAvatarUrl:
      resolvedCaptain?.avatarUrl ??
      (captainKey ? profileMap.get(captainKey)?.avatarUrl ?? null : null),
    members,
  };
}

export function resolveCardLeaderLogin(post: {
  captainLogin?: string | null;
  members?: Array<{ login: string; isLeader?: boolean }>;
  authorId?: number;
  authorLogin?: string;
}): string | null {
  if (post.captainLogin !== undefined) {
    const clean = typeof post.captainLogin === "string" ? post.captainLogin.trim() : "";
    return clean || null;
  }

  const flaggedLeader = post.members?.find((m) => m.isLeader === true)?.login?.trim();
  if (flaggedLeader) return flaggedLeader;

  if (typeof post.authorId === "number" && post.authorId > 0) {
    const author = post.authorLogin?.trim();
    return author || null;
  }

  return null;
}

export function isSquadMemberLeader(
  member: { login: string; isLeader?: boolean },
  resolvedLeaderLogin: string | null
): boolean {
  if (resolvedLeaderLogin) {
    return normalizeLogin(member.login) === normalizeLogin(resolvedLeaderLogin);
  }
  return false;
}

export function formatSquadGrade(grade: number | null | undefined): string | null {
  if (typeof grade !== "number" || !Number.isFinite(grade)) return null;
  return Number.isInteger(grade) ? grade.toFixed(0) : grade.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function formatSquadDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function parseSquadStageFilter(value: string | null | undefined): SquadStageFilter {
  switch ((value ?? "").trim().toLowerCase()) {
    case "setup":
      return "setup";
    case "working":
      return "working";
    case "submitted":
      return "submitted";
    case "validated":
      return "validated";
    case "failed":
      return "failed";
    default:
      return "all";
  }
}

export function countSquadsByStage(
  squads: Array<{ lifecycleStage?: SquadLifecycleStage | null }>
): Record<SquadStageFilter, number> {
  const counts: Record<SquadStageFilter, number> = {
    all: squads.length,
    setup: 0,
    working: 0,
    submitted: 0,
    validated: 0,
    failed: 0,
  };
  for (const squad of squads) {
    const stage = squad.lifecycleStage;
    if (
      stage === "setup" ||
      stage === "working" ||
      stage === "submitted" ||
      stage === "validated" ||
      stage === "failed"
    ) {
      counts[stage] += 1;
    }
  }
  return counts;
}

export function isSquadGroupOpenToJoin(input: {
  groupStatus?: string | null;
  lifecycleStage?: SquadLifecycleStage;
  startedWorkingAt?: string | null;
}): boolean {
  const started = typeof input.startedWorkingAt === "string" ? input.startedWorkingAt.trim() : "";
  if (started) return false;
  const rawStatus = typeof input.groupStatus === "string" ? input.groupStatus.trim().toLowerCase() : "";
  if (rawStatus) return rawStatus === "setup";
  return input.lifecycleStage === "setup";
}

export function canShowSquadContact(input: {
  lifecycleStage: SquadLifecycleStage;
  groupStatus?: string | null;
  startedWorkingAt?: string | null;
  currentMembers: number;
  maxMembers: number | null | undefined;
}): boolean {
  if (!isSquadGroupOpenToJoin(input)) {
    return false;
  }
  if (
    typeof input.currentMembers !== "number" ||
    !Number.isFinite(input.currentMembers) ||
    input.currentMembers < 0
  ) {
    return false;
  }
  if (input.maxMembers === null || input.maxMembers === undefined) {
    return true;
  }
  if (!Number.isFinite(input.maxMembers) || input.maxMembers <= 0) {
    return false;
  }
  return input.currentMembers < input.maxMembers;
}

export interface LifecycleRingMeta {
  activeCount: number;
  stageNumber: number | null;
  label: string;
  isFailed: boolean;
  segments: readonly [string, string, string, string];
  tooltip: string;
}

export function parseSquadAttrs(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeProjectSlug(value: string | null | undefined): string {
  return typeof value === "string"
    ? value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    : "";
}

function toPositiveInt(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.floor(parsed);
    }
  }
  return null;
}

function extractProjectSlugFromPath(path: string | null | undefined): string {
  if (typeof path !== "string") return "";
  const cleaned = path.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned) return "";
  const lastSegment = cleaned.split("/").filter(Boolean).pop() ?? "";
  return normalizeProjectSlug(lastSegment);
}

function lookupFallbackMaxSize(
  fallbackMaxBySlug: ReadonlyMap<string, number>,
  candidate: string
): number | null {
  if (!candidate) return null;
  const direct = fallbackMaxBySlug.get(candidate);
  if (typeof direct === "number" && Number.isFinite(direct) && direct >= 1) {
    return Math.floor(direct);
  }
  if (candidate.startsWith("o-")) {
    const zeroVariant = `0-${candidate.slice(2)}`;
    const hit = fallbackMaxBySlug.get(zeroVariant);
    if (typeof hit === "number" && Number.isFinite(hit) && hit >= 1) {
      return Math.floor(hit);
    }
  }
  return null;
}

export function parseGroupMaxSize(
  attrs: unknown,
  fallbackMaxBySlug?: ReadonlyMap<string, number>,
  projectName?: string | null,
  path?: string | null
): number | null {
  const parsed = parseSquadAttrs(attrs);
  if (parsed) {
    const direct = toPositiveInt(
      parsed.groupMax ??
        parsed.group_max ??
        parsed.maxUsers ??
        parsed.max_users ??
        parsed.maxMembers ??
        parsed.max_members ??
        parsed.groupMaxSize ??
        parsed.maxGroupSize
    );
    if (direct !== null) return direct;
  }
  if (fallbackMaxBySlug) {
    const pathHit = lookupFallbackMaxSize(fallbackMaxBySlug, extractProjectSlugFromPath(path));
    if (pathHit !== null) return pathHit;
    const nameHit = lookupFallbackMaxSize(fallbackMaxBySlug, normalizeProjectSlug(projectName));
    if (nameHit !== null) return nameHit;
  }
  return null;
}

export interface DeduplicatedSquadMember {
  login: string;
  avatarUrl: string | null;
  isLeader: boolean;
}

export function deduplicateSquadMembers(
  members: Array<{ login?: string | null; userLogin?: string | null; avatarUrl?: string | null; isLeader?: boolean }> | null | undefined,
  captainLogin?: string | null
): DeduplicatedSquadMember[] {
  const captainKey = normalizeLogin(captainLogin);
  const byKey = new Map<string, DeduplicatedSquadMember>();

  for (const member of members ?? []) {
    const rawLogin =
      typeof member?.login === "string" && member.login.trim()
        ? member.login.trim()
        : typeof member?.userLogin === "string" && member.userLogin.trim()
        ? member.userLogin.trim()
        : "";
    const key = normalizeLogin(rawLogin);
    if (!key) continue;
    const isLeader = captainKey ? key === captainKey : Boolean(member?.isLeader);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        login: rawLogin,
        avatarUrl: member?.avatarUrl ?? null,
        isLeader,
      });
    } else {
      byKey.set(key, {
        login: existing.login,
        avatarUrl: existing.avatarUrl ?? member?.avatarUrl ?? null,
        isLeader: existing.isLeader || isLeader,
      });
    }
  }

  if (captainKey && typeof captainLogin === "string" && captainLogin.trim() && !byKey.has(captainKey)) {
    byKey.set(captainKey, {
      login: captainLogin.trim(),
      avatarUrl: null,
      isLeader: true,
    });
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.isLeader && !b.isLeader) return -1;
    if (!a.isLeader && b.isLeader) return 1;
    return 0;
  });
}

export interface SquadCapacityState {
  uniqueMembers: DeduplicatedSquadMember[];
  uniqueCount: number;
  maxSize: number | null;
  hasKnownMax: boolean;
  isFull: boolean;
  ratioText: string;
  fillPercent: number;
}

export function resolveSquadCapacity(input: {
  members?: Array<{ login?: string | null; userLogin?: string | null; avatarUrl?: string | null; isLeader?: boolean }> | null;
  currentMembers?: number | null;
  maxMembers?: number | null;
  captainLogin?: string | null;
}): SquadCapacityState {
  const uniqueMembers = deduplicateSquadMembers(input.members, input.captainLogin);
  const rawCurrent =
    typeof input.currentMembers === "number" && Number.isFinite(input.currentMembers) && input.currentMembers >= 0
      ? Math.floor(input.currentMembers)
      : 0;
  const uniqueCount = uniqueMembers.length > 0 ? uniqueMembers.length : rawCurrent;
  const parsedMax =
    typeof input.maxMembers === "number" && Number.isFinite(input.maxMembers) && input.maxMembers >= 1
      ? Math.floor(input.maxMembers)
      : null;
  const maxSize = parsedMax !== null ? Math.max(parsedMax, uniqueCount) : null;
  const hasKnownMax = maxSize !== null;
  const isFull = maxSize !== null ? uniqueCount >= maxSize : false;
  const fillPercent =
    maxSize !== null && maxSize > 0 ? Math.min(100, Math.round((uniqueCount / maxSize) * 100)) : 0;

  return {
    uniqueMembers,
    uniqueCount,
    maxSize,
    hasKnownMax,
    isFull,
    ratioText: maxSize !== null ? `${uniqueCount}/${maxSize}` : `${uniqueCount}/?`,
    fillPercent,
  };
}

export type AuditorPanelState = "list" | "pending_assignment" | "unavailable";

export function resolveAuditorPanelState(input: {
  stage: SquadLifecycleStage;
  rawStatus?: string | null;
  auditors?: Array<unknown> | null;
  auditsUnavailable?: boolean | null;
  viewerIsMember?: boolean | null;
}): AuditorPanelState {
  const list = Array.isArray(input.auditors) ? input.auditors : [];
  if (list.length > 0) return "list";
  if (input.stage === "setup" || input.stage === "working") {
    return "pending_assignment";
  }
  const isFinishedRaw = (input.rawStatus ?? "").trim().toLowerCase() === "finished";
  if (
    input.stage === "submitted" ||
    input.stage === "validated" ||
    input.stage === "failed" ||
    isFinishedRaw
  ) {
    if (input.auditsUnavailable || input.viewerIsMember === false) {
      return "unavailable";
    }
    return "pending_assignment";
  }
  return input.auditsUnavailable ? "unavailable" : "pending_assignment";
}

export function buildSquadIntranetUrl(projectName: string): string {
  const formatted = projectName.trim().toLowerCase().replace(/\s+/g, "-");
  return `${ZONE01_BASE_URL}/intra/oujda/module/${encodeURIComponent(formatted)}`;
}

export function getSquadStageLabel(stage: SquadLifecycleStage, rawStatus?: string | null): string {
  switch (stage) {
    case "setup":
      return "Setup";
    case "working":
      return "Working";
    case "submitted":
      return "Audit";
    case "validated":
      return "Validé";
    case "failed":
      return "Failed";
    case "unknown":
    default:
      return (rawStatus ?? "").trim().toLowerCase() === "finished"
        ? "Finished"
        : "Sync pending";
  }
}

export function getSquadOutcomeLabel(outcome: SquadAuditOutcome, grade: number | null): string {
  const formatted = formatSquadGrade(grade);
  if (outcome === "passed") {
    return formatted !== null ? formatted : "Pass";
  }
  if (outcome === "failed") {
    return formatted !== null ? formatted : "Fail";
  }
  return "Pending";
}

export function getLifecycleRingMeta(stage: SquadLifecycleStage, rawStatus?: string | null): LifecycleRingMeta {
  const isFailed = stage === "failed";
  const isFinishedUnknown =
    stage === "unknown" && (rawStatus ?? "").trim().toLowerCase() === "finished";
  const segments: readonly [string, string, string, string] = [
    "Setup",
    "Working",
    "Submitted",
    isFailed ? "Failed" : isFinishedUnknown ? "Finished" : "Validé",
  ];
  const label =
    stage === "validated"
      ? "Validé"
      : stage === "submitted"
      ? "Submitted"
      : stage === "unknown"
      ? isFinishedUnknown
        ? "Finished"
        : "Sync pending"
      : SQUAD_LIFECYCLE_LABELS[stage];
  const activeCount =
    stage === "setup"
      ? 1
      : stage === "working"
      ? 2
      : stage === "submitted"
      ? 3
      : stage === "validated" || stage === "failed" || isFinishedUnknown
      ? 4
      : 0;
  const stageNumber = activeCount > 0 ? activeCount : null;
  const prefix = stageNumber ? `Stage ${stageNumber}/4 · ${label}` : label;
  return {
    activeCount,
    stageNumber,
    label,
    isFailed,
    segments,
    tooltip: `${prefix} — ${segments.join(" · ")}`,
  };
}

