export interface AuditMemberInfo {
  login: string;
  avatarUrl: string | null;
  accepted?: boolean;
  isLeader?: boolean;
}

export interface AuditNotificationMetadataClient {
  auditId?: number;
  projectName?: string;
  projectType?: string | null;
  groupPath?: string | null;
  groupCreatedAt?: string | null;
  captainLogin?: string;
  captainAvatar?: string | null;
  members?: string[];
  memberDetails?: AuditMemberInfo[];
  auditCode?: string | null;
  createdAt?: string | null;
  endAt?: string | null;
  grade?: number | null;
}

export type AuditVisualState = "active" | "expiring_soon" | "expired" | "completed";

export interface AuditDetailsClient {
  auditId: number;
  projectName: string;
  projectType: string | null;
  groupPath: string | null;
  groupCreatedAt: string | null;
  captainLogin: string;
  captainAvatar: string | null;
  members: AuditMemberInfo[];
  auditCode: string | null;
  createdAt: string | null;
  endAt: string | null;
  grade: number | null;
  status: "pending" | "completed" | "expired";
}

export const EXPIRING_SOON_THRESHOLD_MS = 2 * 60 * 60 * 1000;

export function sanitizeSafeIntraHttpUrl(
  rawUrl: string | null | undefined,
  intraDomain = "https://learn.zone01oujda.ma"
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    return null;
  }
  const baseDomain = intraDomain.replace(/\/$/, "");
  if (trimmed.startsWith("/")) {
    return `${baseDomain}${trimmed}`;
  }
  if (/^(api|uploads|storage|git)\//i.test(trimmed)) {
    return `${baseDomain}/${trimmed}`;
  }
  const cleanHash = trimmed
    .replace(/^\/?(git\/avatars\/)?/, "")
    .replace(/^\/+/, "");
  return cleanHash ? `${baseDomain}/git/avatars/${cleanHash}` : null;
}

export function computeAuditCountdown(
  endAt: string | null | undefined,
  grade: number | null | undefined,
  statusHint?: "pending" | "completed" | "expired",
  nowMs = Date.now()
): {
  state: AuditVisualState;
  label: string;
  remainingMs: number;
} {
  if ((grade !== null && grade !== undefined) || statusHint === "completed") {
    return {
      state: "completed",
      label: "Completed",
      remainingMs: 0,
    };
  }

  if (statusHint === "expired") {
    return {
      state: "expired",
      label: "Expired",
      remainingMs: 0,
    };
  }

  if (!endAt) {
    return {
      state: "active",
      label: "Active",
      remainingMs: Number.POSITIVE_INFINITY,
    };
  }

  const endMs = Date.parse(endAt);
  if (!Number.isFinite(endMs)) {
    return {
      state: "active",
      label: "Active",
      remainingMs: Number.POSITIVE_INFINITY,
    };
  }

  const remainingMs = endMs - nowMs;
  if (remainingMs <= 0) {
    return {
      state: "expired",
      label: "Expired",
      remainingMs: 0,
    };
  }

  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, "0");
  const label =
    days > 0
      ? `${days}d ${hours}h ${pad(minutes)}m ${pad(seconds)}s remaining`
      : `${hours}h ${pad(minutes)}m ${pad(seconds)}s remaining`;

  return {
    state: remainingMs < EXPIRING_SOON_THRESHOLD_MS ? "expiring_soon" : "active",
    label,
    remainingMs,
  };
}

export function formatProjectTypeLabel(type: string | null | undefined): string {
  const clean = (type ?? "").trim();
  if (!clean) return "Project";
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function buildGiteaRepoUrl(
  captainLogin: string | null | undefined,
  groupPath: string | null | undefined,
  projectName?: string | null
): string | null {
  const cleanCaptain = (captainLogin ?? "").trim();
  if (!cleanCaptain || cleanCaptain === "team" || !/^[a-zA-Z0-9._-]+$/.test(cleanCaptain)) {
    return null;
  }

  const pathSlug = groupPath
    ? groupPath
        .split("/")
        .map((s) => s.trim())
        .filter(Boolean)
        .pop() ?? ""
    : "";
  const fallbackSlug = (projectName ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._-]/g, "");

  const slug = /^[a-zA-Z0-9._-]+$/.test(pathSlug) ? pathSlug : fallbackSlug;
  if (!slug) return null;

  return `https://learn.zone01oujda.ma/git/${encodeURIComponent(cleanCaptain)}/${encodeURIComponent(slug)}`;
}

export function formatExactLocalDateTime(isoDate: string | null | undefined): string {
  if (!isoDate) return "Unavailable";
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return "Unavailable";
  return new Date(ts).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortDeadline(
  endAt: string | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!endAt) return null;
  const endMs = Date.parse(endAt);
  if (!Number.isFinite(endMs)) return null;
  const diffMs = endMs - nowMs;
  if (diffMs <= 0) return "Expired";
  const totalMin = Math.floor(diffMs / 60_000);
  if (totalMin < 60) return `${Math.max(1, totalMin)}m left`;
  const totalHrs = Math.floor(totalMin / 60);
  if (totalHrs < 24) return `${totalHrs}h left`;
  const days = Math.floor(totalHrs / 24);
  return `${days}d left`;
}
