export interface OpenSquadItem {
  id: string;
  projectName: string;
  projectType: string | null;
  captainLogin: string;
  members: string[];
  createdAt: string;
}

export interface LiveAuditItem {
  id: string;
  auditorLogin: string;
  endAt: string;
  projectName: string;
  captainLogin: string;
}

export interface AuditRatioSummary {
  upXp: number;
  downXp: number;
  ratio: number | null;
}

export interface SquadAuditHubData {
  ok: true;
  fetchedAt: string;
  squads: OpenSquadItem[];
  liveAudits: LiveAuditItem[];
  ratioSummary: AuditRatioSummary;
}

export interface RatioSimulationResult {
  upXp: number;
  downXp: number;
  currentRatio: number | null;
  targetRatio: number;
  neededUpXp: number;
  projectedUpXp: number;
  projectedRatio: number | null;
  alreadyReached: boolean;
  progressPercent: number;
}

export interface RawHubGraphqlData {
  openSquads?: Array<{
    id?: number | string | null;
    captainLogin?: string | null;
    createdAt?: string | null;
    object?: { name?: string | null; type?: string | null } | null;
    members?: Array<{ userLogin?: string | null } | null> | null;
  }> | null;
  liveAudits?: Array<{
    id?: number | string | null;
    auditorLogin?: string | null;
    endAt?: string | null;
    grade?: number | null;
    group?: {
      captainLogin?: string | null;
      object?: { name?: string | null } | null;
    } | null;
  }> | null;
  upAgg?: { aggregate?: { sum?: { amount?: number | null } | null } | null } | null;
  downAgg?: { aggregate?: { sum?: { amount?: number | null } | null } | null } | null;
  user?: Array<{ totalUp?: number | null; totalDown?: number | null } | null> | null;
}

export const MIN_TARGET_RATIO = 1.0;
export const MAX_TARGET_RATIO = 1.5;

export function clampTargetRatio(value: number): number {
  if (!Number.isFinite(value)) return MIN_TARGET_RATIO;
  const clamped = Math.min(MAX_TARGET_RATIO, Math.max(MIN_TARGET_RATIO, value));
  return Math.round(clamped * 100) / 100;
}

export function computeAuditRatio(upXp: number, downXp: number): number | null {
  const safeUp = Number.isFinite(upXp) && upXp > 0 ? upXp : 0;
  const safeDown = Number.isFinite(downXp) && downXp > 0 ? downXp : 0;
  if (safeDown === 0) {
    return safeUp > 0 ? null : 0;
  }
  return safeUp / safeDown;
}

export function computeRatioSimulation(
  upXp: number,
  downXp: number,
  targetRatio = MIN_TARGET_RATIO
): RatioSimulationResult {
  const safeUp = Math.max(0, Number.isFinite(upXp) ? Math.round(upXp) : 0);
  const safeDown = Math.max(0, Number.isFinite(downXp) ? Math.round(downXp) : 0);
  const target = clampTargetRatio(targetRatio);
  const currentRatio = computeAuditRatio(safeUp, safeDown);

  if (safeDown === 0) {
    return {
      upXp: safeUp,
      downXp: safeDown,
      currentRatio,
      targetRatio: target,
      neededUpXp: 0,
      projectedUpXp: safeUp,
      projectedRatio: currentRatio,
      alreadyReached: true,
      progressPercent: 100,
    };
  }

  const requiredTotalUp = Math.ceil(target * safeDown);
  const neededUpXp = Math.max(0, requiredTotalUp - safeUp);
  const projectedUpXp = safeUp + neededUpXp;
  const alreadyReached = safeUp / safeDown >= target;
  const progressPercent = Math.min(
    100,
    Math.max(0, (safeUp / (target * safeDown)) * 100)
  );

  return {
    upXp: safeUp,
    downXp: safeDown,
    currentRatio,
    targetRatio: target,
    neededUpXp,
    projectedUpXp,
    projectedRatio: projectedUpXp / safeDown,
    alreadyReached,
    progressPercent,
  };
}

export function formatRatioValue(ratio: number | null): string {
  if (ratio === null) return "∞";
  if (!Number.isFinite(ratio)) return "0.00";
  return ratio.toFixed(2);
}

export function formatXp(xp: number): string {
  const safe = Math.max(0, Number.isFinite(xp) ? xp : 0);
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(2)} MB`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)} kB`;
  return `${Math.round(safe)} B`;
}

export function formatExactXp(xp: number): string {
  const safe = Math.max(0, Number.isFinite(xp) ? Math.round(xp) : 0);
  return `${safe.toLocaleString("en-US")} XP`;
}

export function formatRelativeTime(isoDate: string, nowMs = Date.now()): string {
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return "Unknown";
  const diffMs = Math.max(0, nowMs - ts);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

export function formatAuditTimeRemaining(
  endAt: string,
  nowMs = Date.now()
): {
  label: string;
  isUrgent: boolean;
  isExpired: boolean;
  remainingMs: number;
} {
  const endMs = Date.parse(endAt);
  if (!Number.isFinite(endMs)) {
    return { label: "Unknown", isUrgent: false, isExpired: false, remainingMs: 0 };
  }
  const remainingMs = endMs - nowMs;
  if (remainingMs <= 0) {
    return { label: "Expired", isUrgent: true, isExpired: true, remainingMs: 0 };
  }

  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  let label: string;
  if (days > 0) {
    label = `${days}d ${hours}h left`;
  } else if (hours > 0) {
    label = `${hours}h ${pad(minutes)}m left`;
  } else {
    label = `${minutes}m ${pad(seconds)}s left`;
  }

  return {
    label,
    isUrgent: remainingMs < 2 * 60 * 60 * 1000,
    isExpired: false,
    remainingMs,
  };
}

export function extractProjectOptions(
  squads: OpenSquadItem[]
): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const squad of squads) {
    const name = squad.projectName.trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function filterOpenSquads(
  squads: OpenSquadItem[],
  searchQuery: string,
  projectFilter: string
): OpenSquadItem[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const activeProject = projectFilter.trim();

  return squads.filter((squad) => {
    if (activeProject && activeProject !== "all" && squad.projectName !== activeProject) {
      return false;
    }
    if (!normalizedQuery) return true;
    const haystack = [
      squad.projectName,
      squad.projectType ?? "",
      squad.captainLogin,
      ...squad.members,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

function toFiniteNonNegative(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.round(value));
}

export function normalizeHubGraphqlData(
  rawData: RawHubGraphqlData | null | undefined,
  nowMs = Date.now()
): SquadAuditHubData {
  const rawSquads = Array.isArray(rawData?.openSquads) ? rawData.openSquads : [];
  const squads: OpenSquadItem[] = [];
  const seenSquadIds = new Set<string>();

  for (const row of rawSquads) {
    if (!row || row.id === null || row.id === undefined) continue;
    const id = String(row.id).trim();
    if (!id || seenSquadIds.has(id)) continue;
    seenSquadIds.add(id);

    const rawMembers = Array.isArray(row.members) ? row.members : [];
    const memberMap = new Map<string, string>();
    for (const m of rawMembers) {
      const login = m?.userLogin?.trim();
      const key = login?.toLowerCase();
      if (login && key && !memberMap.has(key)) {
        memberMap.set(key, login);
      }
    }

    const captainLogin = row.captainLogin?.trim() || "";
    const captainKey = captainLogin.toLowerCase();
    if (!captainKey && memberMap.size === 0) continue;

    if (captainKey && !memberMap.has(captainKey)) {
      memberMap.set(captainKey, captainLogin);
    }

    const orderedMembers = captainKey
      ? [
          memberMap.get(captainKey) || captainLogin,
          ...Array.from(memberMap.entries())
            .filter(([key]) => key !== captainKey)
            .map(([, login]) => login),
        ]
      : Array.from(memberMap.values());

    const projectName = row.object?.name?.trim() || "Unknown Project";
    const projectType = row.object?.type?.trim() || null;
    const createdAt = row.createdAt?.trim() || new Date(nowMs).toISOString();

    squads.push({
      id,
      projectName,
      projectType,
      captainLogin: captainKey ? memberMap.get(captainKey) || captainLogin : "",
      members: orderedMembers,
      createdAt,
    });
  }

  squads.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const rawAudits = Array.isArray(rawData?.liveAudits) ? rawData.liveAudits : [];
  const liveAudits: LiveAuditItem[] = [];
  const seenAuditIds = new Set<string>();

  for (const audit of rawAudits) {
    if (!audit || audit.id === null || audit.id === undefined) continue;
    if (audit.grade !== null && audit.grade !== undefined) continue;
    const id = String(audit.id).trim();
    if (!id || seenAuditIds.has(id)) continue;

    const endAt = audit.endAt?.trim();
    if (!endAt) continue;
    const endMs = Date.parse(endAt);
    if (!Number.isFinite(endMs) || endMs <= nowMs) continue;

    const auditorLogin = audit.auditorLogin?.trim();
    if (!auditorLogin) continue;

    seenAuditIds.add(id);
    liveAudits.push({
      id,
      auditorLogin,
      endAt,
      projectName: audit.group?.object?.name?.trim() || "Curriculum Project",
      captainLogin: audit.group?.captainLogin?.trim() || "team",
    });
  }

  liveAudits.sort((a, b) => Date.parse(a.endAt) - Date.parse(b.endAt));

  const aggUp = toFiniteNonNegative(rawData?.upAgg?.aggregate?.sum?.amount);
  const aggDown = toFiniteNonNegative(rawData?.downAgg?.aggregate?.sum?.amount);
  const fallbackUp = toFiniteNonNegative(rawData?.user?.[0]?.totalUp) ?? 0;
  const fallbackDown = toFiniteNonNegative(rawData?.user?.[0]?.totalDown) ?? 0;

  const upXp = aggUp ?? fallbackUp;
  const downXp = aggDown ?? fallbackDown;

  return {
    ok: true,
    fetchedAt: new Date(nowMs).toISOString(),
    squads,
    liveAudits,
    ratioSummary: {
      upXp,
      downXp,
      ratio: computeAuditRatio(upXp, downXp),
    },
  };
}
