import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { decodeJwt } from "jose";
import {
  campusSeats,
  notifications,
  users,
  type AuditMemberDetail,
  type AuditNotificationMetadata,
} from "../../db/schema.js";
import { env } from "./env.js";
import {
  looksLikeZone01IntraJwt,
  sealIntraJwt,
  unsealIntraJwt,
} from "./intra-token.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";

export const AUDIT_SYNC_THROTTLE_MS = 30_000;
export const DEFAULT_NOTIFICATIONS_LIMIT = 30;

export type NotificationType =
  | "audit_assigned"
  | "audit_reminder"
  | "announcement"
  | "system"
  | string;

export interface IntraAuditGroupMemberUser {
  login?: string | null;
  avatarUrl?: string | null;
  attrs?: unknown;
}

export interface IntraAuditGroupMember {
  userLogin?: string | null;
  accepted?: boolean | null;
  user?: IntraAuditGroupMemberUser | null;
}

export interface IntraAuditNode {
  id: number | string;
  createdAt?: string | null;
  endAt?: string | null;
  grade?: number | null;
  closureType?: string | null;
  private?: {
    code?: string | number | null;
  } | null;
  group?: {
    id?: number | string | null;
    captainLogin?: string | null;
    path?: string | null;
    createdAt?: string | null;
    object?: {
      name?: string | null;
      type?: string | null;
    } | null;
    members?: IntraAuditGroupMember[] | null;
  } | null;
}

export type AuditDetailStatus = "pending" | "completed" | "expired";

export interface AuditDetailsDto {
  auditId: number;
  projectName: string;
  projectType: string | null;
  groupPath: string | null;
  groupCreatedAt: string | null;
  captainLogin: string;
  captainAvatar: string | null;
  members: AuditMemberDetail[];
  auditCode: string | null;
  createdAt: string | null;
  endAt: string | null;
  grade: number | null;
  status: AuditDetailStatus;
}

export interface NotificationDto {
  id: number;
  userId: number;
  login: string | null;
  type: NotificationType;
  title: string;
  message: string;
  link: string | null;
  externalId: string | null;
  metadata: AuditNotificationMetadata | Record<string, unknown> | null;
  isRead: boolean;
  createdAt: string;
}

export interface SyncPendingAuditsResult {
  ok: boolean;
  throttled: boolean;
  newlyCreated: number;
  tokenStale: boolean;
  hasIntraToken: boolean;
  error?: string;
}

interface MemoryUserState {
  id: number;
  intraId: number;
  login: string;
  intraJwtSealed: string | null;
  intraJwtStale: boolean;
  lastAuditSyncAt: Date | null;
}

let memoryNextUserId = 1;
let memoryNextNotifId = 1;
const memoryUsersByLogin = new Map<string, MemoryUserState>();
const memoryNotifications: Array<NotificationDto> = [];
const inFlightSyncByLogin = new Map<string, Promise<SyncPendingAuditsResult>>();
const backfilledUsersForProcess = new Set<string>();

export function shouldAutoBackfillAuditMetadata(
  login: string,
  items: NotificationDto[]
): boolean {
  if (!hasRealDatabase()) return false;
  const key = login.trim().toLowerCase();
  if (!key || backfilledUsersForProcess.has(key)) return false;
  const needsUpgrade = items.some((item) => {
    if (item.type !== "audit_assigned") return false;
    const meta = (item.metadata ?? null) as Partial<AuditNotificationMetadata> | null;
    if (!meta) return true;
    return meta.auditCode == null || meta.captainAvatar == null;
  });
  if (needsUpgrade) {
    backfilledUsersForProcess.add(key);
    return true;
  }
  return false;
}

export function resetNotificationMemoryStateForTesting(): void {
  memoryNextUserId = 1;
  memoryNextNotifId = 1;
  memoryUsersByLogin.clear();
  memoryNotifications.length = 0;
  inFlightSyncByLogin.clear();
  backfilledUsersForProcess.clear();
}

export function hasRealDatabase(): boolean {
  return (
    Boolean(env.databaseUrl) &&
    (env.databaseUrl.startsWith("postgres://") ||
      env.databaseUrl.startsWith("postgresql://"))
  );
}

const CLOSED_AUDIT_TYPES = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "canceled",
  "expired",
  "closed",
  "unused",
]);

export function isAuditPending(
  audit: IntraAuditNode | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!audit) return false;
  if (audit.id === null || audit.id === undefined || String(audit.id).trim() === "") {
    return false;
  }
  if (audit.grade !== null && audit.grade !== undefined) {
    return false;
  }
  if (audit.closureType) {
    const normalizedClosure = audit.closureType.trim().toLowerCase();
    if (CLOSED_AUDIT_TYPES.has(normalizedClosure)) {
      return false;
    }
  }
  if (audit.endAt) {
    const endMs = Date.parse(audit.endAt);
    if (Number.isFinite(endMs) && endMs <= nowMs) {
      return false;
    }
  }
  return true;
}

export function parseIntraAttrs(
  rawAttrs: unknown
): Record<string, unknown> | null {
  if (!rawAttrs) return null;
  if (typeof rawAttrs === "object" && !Array.isArray(rawAttrs)) {
    return rawAttrs as Record<string, unknown>;
  }
  if (typeof rawAttrs === "string") {
    try {
      const parsed = JSON.parse(rawAttrs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeZone01AvatarUrl(
  rawAvatar: unknown,
  intraDomain = "https://learn.zone01oujda.ma"
): string | null {
  if (typeof rawAvatar !== "string") return null;
  const trimmed = rawAvatar.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }
  const baseDomain = intraDomain.replace(/\/$/, "");
  if (trimmed.startsWith("/")) {
    return `${baseDomain}${trimmed}`;
  }
  if (/^(api|uploads|storage|git)\//i.test(trimmed)) {
    return `${baseDomain}/${trimmed}`;
  }
  const avatarHash = trimmed.includes("avatars/")
    ? trimmed.split("avatars/").pop() || ""
    : trimmed.replace(/^\/?(git\/avatars\/)?/, "");
  const cleanHash = avatarHash.replace(/^\/+/, "");
  return cleanHash ? `${baseDomain}/git/avatars/${cleanHash}` : null;
}

export function resolveIntraUserAvatarUrl(
  user?: IntraAuditGroupMemberUser | null,
  intraDomain = "https://learn.zone01oujda.ma"
): string | null {
  if (!user) return null;
  const parsedAttrs = parseIntraAttrs(user.attrs);
  const candidate =
    user.avatarUrl ??
    parsedAttrs?.avatarUrl ??
    parsedAttrs?.avatar ??
    parsedAttrs?.picture ??
    parsedAttrs?.image ??
    null;
  return normalizeZone01AvatarUrl(candidate, intraDomain);
}

async function lookupCachedAvatarsByLogins(
  logins: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!hasRealDatabase() || logins.length === 0) return map;
  const cleanLogins = Array.from(
    new Set(logins.map((l) => l.trim()).filter(Boolean))
  );
  if (cleanLogins.length === 0) return map;

  try {
    const db = getDb();
    const [userRows, seatRows] = await Promise.all([
      db
        .select({ login: users.login, avatarUrl: users.avatarUrl })
        .from(users)
        .where(inArray(users.login, cleanLogins)),
      db
        .select({ login: campusSeats.login, avatarUrl: campusSeats.avatarUrl })
        .from(campusSeats)
        .where(inArray(campusSeats.login, cleanLogins)),
    ]);

    for (const row of seatRows) {
      const normalized = normalizeZone01AvatarUrl(row.avatarUrl);
      if (row.login && normalized) {
        map.set(row.login.toLowerCase(), normalized);
      }
    }
    for (const row of userRows) {
      const normalized = normalizeZone01AvatarUrl(row.avatarUrl);
      if (row.login && normalized) {
        map.set(row.login.toLowerCase(), normalized);
      }
    }
  } catch {
    // Best-effort avatar enrichment
  }
  return map;
}

export function computeAuditStatus(
  params: {
    grade?: number | null;
    closureType?: string | null;
    endAt?: string | null;
  },
  nowMs = Date.now()
): AuditDetailStatus {
  if (params.grade !== null && params.grade !== undefined) {
    return "completed";
  }
  if (params.closureType) {
    const normalized = params.closureType.trim().toLowerCase();
    if (normalized === "succeeded" || normalized === "failed") {
      return "completed";
    }
    if (CLOSED_AUDIT_TYPES.has(normalized)) {
      return "expired";
    }
  }
  if (params.endAt) {
    const endMs = Date.parse(params.endAt);
    if (Number.isFinite(endMs) && endMs <= nowMs) {
      return "expired";
    }
  }
  return "pending";
}

export function buildAuditNotificationMetadata(
  audit: IntraAuditNode,
  cachedAvatars?: Map<string, string>,
  intraDomain = "https://learn.zone01oujda.ma"
): AuditNotificationMetadata {
  const numericAuditId = Number(audit.id);
  const auditId = Number.isFinite(numericAuditId) ? Math.trunc(numericAuditId) : 0;

  const groupPath = audit.group?.path?.trim() || null;
  const pathFallback = groupPath ? groupPath.split("/").filter(Boolean).pop() : null;
  const projectName =
    audit.group?.object?.name?.trim() || pathFallback || "Curriculum Project";
  const projectType = audit.group?.object?.type?.trim() || null;

  const rawMembers = Array.isArray(audit.group?.members)
    ? audit.group.members
    : [];
  const firstMemberLogin = rawMembers.find((m) => m?.userLogin?.trim())?.userLogin;
  const captainLogin =
    audit.group?.captainLogin?.trim() || firstMemberLogin?.trim() || "team";

  const memberDetailsMap = new Map<string, AuditMemberDetail>();
  for (const m of rawMembers) {
    const login = (m.userLogin || m.user?.login || "").trim();
    if (!login) continue;
    const key = login.toLowerCase();
    const resolvedAvatar =
      resolveIntraUserAvatarUrl(m.user, intraDomain) ||
      cachedAvatars?.get(key) ||
      null;
    const existing = memberDetailsMap.get(key);
    memberDetailsMap.set(key, {
      login,
      avatarUrl: resolvedAvatar ?? existing?.avatarUrl ?? null,
      accepted:
        typeof m.accepted === "boolean" ? m.accepted : existing?.accepted ?? true,
      isLeader: key === captainLogin.toLowerCase(),
    });
  }

  if (
    captainLogin &&
    captainLogin !== "team" &&
    !memberDetailsMap.has(captainLogin.toLowerCase())
  ) {
    const key = captainLogin.toLowerCase();
    memberDetailsMap.set(key, {
      login: captainLogin,
      avatarUrl: cachedAvatars?.get(key) ?? null,
      accepted: true,
      isLeader: true,
    });
  }

  const memberDetails = Array.from(memberDetailsMap.values()).sort((a, b) => {
    if (a.isLeader && !b.isLeader) return -1;
    if (!a.isLeader && b.isLeader) return 1;
    return a.login.localeCompare(b.login);
  });

  const captainAvatar =
    memberDetails.find((m) => m.login.toLowerCase() === captainLogin.toLowerCase())
      ?.avatarUrl ??
    cachedAvatars?.get(captainLogin.toLowerCase()) ??
    null;

  const rawCode = audit.private?.code;
  const auditCode =
    rawCode !== null && rawCode !== undefined && String(rawCode).trim() !== ""
      ? String(rawCode).trim()
      : null;

  const numericGroupId = Number(audit.group?.id);
  const groupId =
    audit.group?.id !== null &&
    audit.group?.id !== undefined &&
    Number.isFinite(numericGroupId)
      ? Math.trunc(numericGroupId)
      : null;

  return {
    auditId,
    projectName,
    projectType,
    groupId,
    groupPath,
    groupCreatedAt: audit.group?.createdAt ?? null,
    captainLogin,
    captainAvatar,
    members: memberDetails.map((m) => m.login),
    memberDetails,
    auditCode,
    createdAt: audit.createdAt ?? null,
    endAt: audit.endAt ?? null,
    grade: typeof audit.grade === "number" ? audit.grade : null,
  };
}

export function formatAuditNotificationContent(
  audit: IntraAuditNode,
  cachedAvatars?: Map<string, string>,
  intraDomain = "https://learn.zone01oujda.ma"
): {
  type: "audit_assigned";
  title: string;
  message: string;
  externalId: string;
  link: string;
  metadata: AuditNotificationMetadata;
} {
  const metadata = buildAuditNotificationMetadata(
    audit,
    cachedAvatars,
    intraDomain
  );
  const idStr = String(audit.id).trim();

  return {
    type: "audit_assigned",
    title: "New Audit Assigned",
    message: `You have a pending audit for ${metadata.projectName} (team: ${metadata.captainLogin})`,
    externalId: `audit-${idStr}`,
    link: `/audits/${idStr}`,
    metadata,
  };
}

export function isIntraJwtErrorMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("jwt") ||
    lower.includes("invalid-jwt") ||
    lower.includes("expired") ||
    lower.includes("unauthorized") ||
    lower.includes("jwk")
  );
}

const PENDING_AUDITS_QUERY_WITH_CLOSURE = `
  query PendingAssignedAudits {
    user {
      id
      login
      audits(
        where: { grade: { _is_null: true } }
        order_by: { createdAt: desc }
        limit: 50
      ) {
        id
        createdAt
        endAt
        grade
        closureType
        private {
          code
        }
        group {
          id
          captainLogin
          path
          createdAt
          object {
            name
            type
          }
          members {
            userLogin
            accepted
          }
        }
      }
    }
  }
`;

const PENDING_AUDITS_QUERY_NO_CLOSURE = `
  query PendingAssignedAuditsNoClosure {
    user {
      id
      login
      audits(
        where: { grade: { _is_null: true } }
        order_by: { createdAt: desc }
        limit: 50
      ) {
        id
        createdAt
        endAt
        grade
        private {
          code
        }
        group {
          id
          captainLogin
          path
          createdAt
          object {
            name
            type
          }
          members {
            userLogin
            accepted
          }
        }
      }
    }
  }
`;

const PENDING_AUDITS_QUERY_NO_ACCEPTED = `
  query PendingAssignedAuditsNoAccepted {
    user {
      id
      login
      audits(
        where: { grade: { _is_null: true } }
        order_by: { createdAt: desc }
        limit: 50
      ) {
        id
        createdAt
        endAt
        grade
        private {
          code
        }
        group {
          id
          captainLogin
          path
          createdAt
          object {
            name
            type
          }
          members {
            userLogin
          }
        }
      }
    }
  }
`;

const PENDING_AUDITS_QUERY_BASIC = `
  query PendingAssignedAuditsBasic {
    user {
      id
      login
      audits(
        where: { grade: { _is_null: true } }
        order_by: { createdAt: desc }
        limit: 50
      ) {
        id
        createdAt
        endAt
        grade
        group {
          id
          captainLogin
          path
          createdAt
          object {
            name
            type
          }
          members {
            userLogin
          }
        }
      }
    }
  }
`;

const AUDIT_DETAILS_QUERY_FULL = `
  query AuditDetailsById($id: Int!) {
    audit(where: { id: { _eq: $id } }, limit: 1) {
      id
      createdAt
      endAt
      grade
      closureType
      private {
        code
      }
      group {
        id
        captainLogin
        path
        createdAt
        object {
          name
          type
        }
        members {
          userLogin
          accepted
        }
      }
    }
  }
`;

const AUDIT_DETAILS_QUERY_NO_CLOSURE = `
  query AuditDetailsByIdNoClosure($id: Int!) {
    audit(where: { id: { _eq: $id } }, limit: 1) {
      id
      createdAt
      endAt
      grade
      private {
        code
      }
      group {
        id
        captainLogin
        path
        createdAt
        object {
          name
          type
        }
        members {
          userLogin
          accepted
        }
      }
    }
  }
`;

const AUDIT_DETAILS_QUERY_NO_ACCEPTED = `
  query AuditDetailsByIdNoAccepted($id: Int!) {
    audit(where: { id: { _eq: $id } }, limit: 1) {
      id
      createdAt
      endAt
      grade
      private {
        code
      }
      group {
        id
        captainLogin
        path
        createdAt
        object {
          name
          type
        }
        members {
          userLogin
        }
      }
    }
  }
`;

const AUDIT_DETAILS_QUERY_BASIC = `
  query AuditDetailsByIdBasic($id: Int!) {
    audit(where: { id: { _eq: $id } }, limit: 1) {
      id
      createdAt
      endAt
      grade
      group {
        id
        captainLogin
        path
        createdAt
        object {
          name
          type
        }
        members {
          userLogin
        }
      }
    }
  }
`;

const PEER_AVATARS_QUERY = `
  query PeerPublicAvatars($logins: [String!]!) {
    event_user(where: { userLogin: { _in: $logins } }) {
      userLogin
      publicUser {
        avatarUrl
      }
    }
  }
`;

function findLoginsMissingInlineAvatar(audits: IntraAuditNode[]): string[] {
  const inlineResolved = new Set<string>();
  const allLogins = new Set<string>();

  for (const audit of audits) {
    const captain = audit.group?.captainLogin?.trim();
    if (captain && captain !== "team") {
      allLogins.add(captain);
    }
    for (const member of audit.group?.members ?? []) {
      const login = (member.userLogin || member.user?.login || "").trim();
      if (!login) continue;
      allLogins.add(login);
      if (resolveIntraUserAvatarUrl(member.user)) {
        inlineResolved.add(login.toLowerCase());
      }
    }
  }

  return Array.from(allLogins).filter(
    (login) => !inlineResolved.has(login.toLowerCase())
  );
}

export async function fetchPeerAvatarsFromIntra(params: {
  logins: string[];
  intraJwt: string;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<Map<string, string>> {
  const avatarMap = new Map<string, string>();
  const cleanLogins = Array.from(
    new Set(
      params.logins
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && l !== "team")
        .flatMap((l) => [l, l.toLowerCase()])
    )
  );
  if (cleanLogins.length === 0) return avatarMap;

  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const baseDomain = (
    params.intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  const endpoint = `${baseDomain}/api/graphql-engine/v1/graphql`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const onAbort = () => controller.abort();
  params.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const res = await fetchFn(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${params.intraJwt}`,
      },
      body: JSON.stringify({
        query: PEER_AVATARS_QUERY,
        variables: { logins: cleanLogins },
      }),
    });
    if (!res.ok) return avatarMap;
    const json = (await res.json()) as {
      data?: {
        event_user?: Array<{
          userLogin?: string | null;
          publicUser?: { avatarUrl?: string | null } | null;
        }>;
      };
    };
    const rows = Array.isArray(json?.data?.event_user)
      ? json.data.event_user
      : [];
    for (const row of rows) {
      const login = row?.userLogin?.trim();
      if (!login) continue;
      const normalized = normalizeZone01AvatarUrl(
        row.publicUser?.avatarUrl,
        baseDomain
      );
      if (normalized && !avatarMap.has(login.toLowerCase())) {
        avatarMap.set(login.toLowerCase(), normalized);
      }
    }
  } catch {
    // Best-effort avatar enrichment; never fail audit sync
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener("abort", onAbort);
  }
  return avatarMap;
}

export async function fetchPendingAuditsFromIntra(params: {
  intraJwt: string;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  nowMs?: number;
}): Promise<
  | { ok: true; audits: IntraAuditNode[]; peerAvatars: Map<string, string> }
  | { ok: false; stale: boolean; error: string }
> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const baseDomain = (
    params.intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  const endpoint = `${baseDomain}/api/graphql-engine/v1/graphql`;

  const runQuery = async (query: string, variables?: Record<string, unknown>) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${params.intraJwt}`,
        },
        body: JSON.stringify(variables ? { query, variables } : { query }),
      });

      if (res.status === 401 || res.status === 403) {
        return {
          status: res.status,
          json: null as Record<string, unknown> | null,
        };
      }

      if (!res.ok) {
        throw new Error(`Intra GraphQL returned HTTP ${res.status}`);
      }

      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
    }
  };

  try {
    let { status, json } = await runQuery(PENDING_AUDITS_QUERY_WITH_CLOSURE);
    if (status === 401 || status === 403) {
      return {
        ok: false,
        stale: true,
        error: "Intra session token expired or rejected.",
      };
    }

    let rawErrors = Array.isArray(json?.errors)
      ? (json.errors as Array<{ message?: string }>)
      : [];

    if (
      rawErrors.length > 0 &&
      rawErrors.some((e) =>
        String(e?.message || "")
          .toLowerCase()
          .includes("closuretype")
      )
    ) {
      const fallback = await runQuery(PENDING_AUDITS_QUERY_NO_CLOSURE);
      status = fallback.status;
      json = fallback.json;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          stale: true,
          error: "Intra session token expired or rejected.",
        };
      }
      rawErrors = Array.isArray(json?.errors)
        ? (json.errors as Array<{ message?: string }>)
        : [];
    }

    if (
      rawErrors.length > 0 &&
      rawErrors.some((e) => {
        const msg = String(e?.message || "").toLowerCase();
        return msg.includes("accepted") || msg.includes("not found in type");
      })
    ) {
      const fallbackNoAccepted = await runQuery(PENDING_AUDITS_QUERY_NO_ACCEPTED);
      status = fallbackNoAccepted.status;
      json = fallbackNoAccepted.json;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          stale: true,
          error: "Intra session token expired or rejected.",
        };
      }
      rawErrors = Array.isArray(json?.errors)
        ? (json.errors as Array<{ message?: string }>)
        : [];
    }

    if (
      rawErrors.length > 0 &&
      rawErrors.some((e) => {
        const msg = String(e?.message || "").toLowerCase();
        return msg.includes("private") || msg.includes("code");
      })
    ) {
      const fallbackBasic = await runQuery(PENDING_AUDITS_QUERY_BASIC);
      status = fallbackBasic.status;
      json = fallbackBasic.json;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          stale: true,
          error: "Intra session token expired or rejected.",
        };
      }
    }

    const errors = Array.isArray(json?.errors)
      ? (json.errors as Array<{ message?: string }>)
      : [];
    if (errors.length > 0) {
      const joinedMsg = errors
        .map((e) => e?.message || "GraphQL error")
        .join("; ");
      return {
        ok: false,
        stale: isIntraJwtErrorMessage(joinedMsg),
        error: joinedMsg,
      };
    }

    const dataObj = (json?.data ?? {}) as {
      user?: Array<{ audits?: IntraAuditNode[] }>;
      audit?: IntraAuditNode[];
    };
    const rawAudits = Array.isArray(dataObj.user?.[0]?.audits)
      ? dataObj.user[0].audits
      : Array.isArray(dataObj.audit)
      ? dataObj.audit
      : [];

    const nowMs = params.nowMs ?? Date.now();
    const pending = rawAudits.filter((a) => isAuditPending(a, nowMs));
    const missingAvatarLogins = findLoginsMissingInlineAvatar(pending);
    const peerAvatars =
      missingAvatarLogins.length > 0
        ? await fetchPeerAvatarsFromIntra({
            logins: missingAvatarLogins,
            intraJwt: params.intraJwt,
            intraDomain: baseDomain,
            fetchImpl: params.fetchImpl,
            signal: params.signal,
          })
        : new Map<string, string>();

    return { ok: true, audits: pending, peerAvatars };
  } catch (err) {
    return {
      ok: false,
      stale: false,
      error:
        err instanceof Error ? err.message : "Unable to reach Zone01 Intra.",
    };
  }
}

export async function fetchAuditByIdFromIntra(params: {
  auditId: number;
  intraJwt: string;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<
  | { ok: true; audit: IntraAuditNode | null; peerAvatars: Map<string, string> }
  | { ok: false; stale: boolean; error: string }
> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const baseDomain = (
    params.intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  const endpoint = `${baseDomain}/api/graphql-engine/v1/graphql`;

  const runQuery = async (query: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${params.intraJwt}`,
        },
        body: JSON.stringify({ query, variables: { id: params.auditId } }),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          status: res.status,
          json: null as Record<string, unknown> | null,
        };
      }
      if (!res.ok) {
        throw new Error(`Intra GraphQL returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
    }
  };

  try {
    let { status, json } = await runQuery(AUDIT_DETAILS_QUERY_FULL);
    if (status === 401 || status === 403) {
      return {
        ok: false,
        stale: true,
        error: "Intra session token expired or rejected.",
      };
    }

    let rawErrors = Array.isArray(json?.errors)
      ? (json.errors as Array<{ message?: string }>)
      : [];

    if (
      rawErrors.length > 0 &&
      rawErrors.some((e) =>
        String(e?.message || "")
          .toLowerCase()
          .includes("closuretype")
      )
    ) {
      const fallback = await runQuery(AUDIT_DETAILS_QUERY_NO_CLOSURE);
      status = fallback.status;
      json = fallback.json;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          stale: true,
          error: "Intra session token expired or rejected.",
        };
      }
      rawErrors = Array.isArray(json?.errors)
        ? (json.errors as Array<{ message?: string }>)
        : [];
    }

    if (
      rawErrors.length > 0 &&
      rawErrors.some((e) => {
        const msg = String(e?.message || "").toLowerCase();
        return msg.includes("accepted") || msg.includes("not found in type");
      })
    ) {
      const fallbackNoAccepted = await runQuery(AUDIT_DETAILS_QUERY_NO_ACCEPTED);
      status = fallbackNoAccepted.status;
      json = fallbackNoAccepted.json;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          stale: true,
          error: "Intra session token expired or rejected.",
        };
      }
      rawErrors = Array.isArray(json?.errors)
        ? (json.errors as Array<{ message?: string }>)
        : [];
    }

    if (
      rawErrors.length > 0 &&
      rawErrors.some((e) => {
        const msg = String(e?.message || "").toLowerCase();
        return msg.includes("private") || msg.includes("code");
      })
    ) {
      const fallbackBasic = await runQuery(AUDIT_DETAILS_QUERY_BASIC);
      status = fallbackBasic.status;
      json = fallbackBasic.json;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          stale: true,
          error: "Intra session token expired or rejected.",
        };
      }
    }

    const errors = Array.isArray(json?.errors)
      ? (json.errors as Array<{ message?: string }>)
      : [];
    if (errors.length > 0) {
      const joinedMsg = errors
        .map((e) => e?.message || "GraphQL error")
        .join("; ");
      return {
        ok: false,
        stale: isIntraJwtErrorMessage(joinedMsg),
        error: joinedMsg,
      };
    }

    const dataObj = (json?.data ?? {}) as {
      audit?: IntraAuditNode[];
    };
    const found = Array.isArray(dataObj.audit) ? dataObj.audit[0] ?? null : null;
    const missingAvatarLogins = found
      ? findLoginsMissingInlineAvatar([found])
      : [];
    const peerAvatars =
      missingAvatarLogins.length > 0
        ? await fetchPeerAvatarsFromIntra({
            logins: missingAvatarLogins,
            intraJwt: params.intraJwt,
            intraDomain: baseDomain,
            fetchImpl: params.fetchImpl,
            signal: params.signal,
          })
        : new Map<string, string>();

    return { ok: true, audit: found, peerAvatars };
  } catch (err) {
    return {
      ok: false,
      stale: false,
      error:
        err instanceof Error ? err.message : "Unable to reach Zone01 Intra.",
    };
  }
}

function inferIntraIdFromToken(token?: string | null): number | null {
  if (!token) return null;
  try {
    const payload = decodeJwt(token) as Record<string, unknown>;
    const candidate = Number(payload.sub ?? payload.userId ?? payload.id);
    if (Number.isFinite(candidate) && candidate > 0) {
      return Math.trunc(candidate);
    }
  } catch {
    // Ignore non-JWT tokens
  }
  return null;
}

function syntheticIntraIdForLogin(login: string): number {
  let hash = 0;
  for (let i = 0; i < login.length; i += 1) {
    hash = (hash * 31 + login.charCodeAt(i)) | 0;
  }
  return -(Math.abs(hash) + 1);
}

async function resolveOrCreateUser(params: {
  login: string;
  intraId?: number | null;
  intraJwt?: string | null;
}): Promise<{
  id: number;
  intraId: number;
  login: string;
  intraJwtSealed: string | null;
  intraJwtStale: boolean;
  lastAuditSyncAt: Date | null;
}> {
  const cleanLogin = params.login.trim();
  const normalizedKey = cleanLogin.toLowerCase();
  const inferredIntraId =
    (typeof params.intraId === "number" && Number.isFinite(params.intraId)
      ? Math.trunc(params.intraId)
      : null) ?? inferIntraIdFromToken(params.intraJwt);

  if (!hasRealDatabase()) {
    let memUser = memoryUsersByLogin.get(normalizedKey);
    if (!memUser) {
      memUser = {
        id: memoryNextUserId++,
        intraId: inferredIntraId ?? syntheticIntraIdForLogin(normalizedKey),
        login: cleanLogin,
        intraJwtSealed: null,
        intraJwtStale: false,
        lastAuditSyncAt: null,
      };
      memoryUsersByLogin.set(normalizedKey, memUser);
    }
    return memUser;
  }

  await ensureStartupSchema();
  const db = getDb();

  if (inferredIntraId && inferredIntraId > 0) {
    const [byIntra] = await db
      .select()
      .from(users)
      .where(eq(users.intraId, inferredIntraId))
      .limit(1);
    if (byIntra) {
      return {
        id: byIntra.id,
        intraId: byIntra.intraId,
        login: byIntra.login,
        intraJwtSealed: byIntra.intraJwtSealed ?? null,
        intraJwtStale: Boolean(byIntra.intraJwtStale),
        lastAuditSyncAt: byIntra.lastAuditSyncAt ?? null,
      };
    }
  }

  const [byLogin] = await db
    .select()
    .from(users)
    .where(eq(users.login, cleanLogin))
    .limit(1);
  if (byLogin) {
    return {
      id: byLogin.id,
      intraId: byLogin.intraId,
      login: byLogin.login,
      intraJwtSealed: byLogin.intraJwtSealed ?? null,
      intraJwtStale: Boolean(byLogin.intraJwtStale),
      lastAuditSyncAt: byLogin.lastAuditSyncAt ?? null,
    };
  }

  const targetIntraId = inferredIntraId ?? syntheticIntraIdForLogin(normalizedKey);
  const [inserted] = await db
    .insert(users)
    .values({
      intraId: targetIntraId,
      login: cleanLogin,
      email: `${cleanLogin}@local`,
    })
    .onConflictDoUpdate({
      target: users.login,
      set: { lastSignInAt: new Date() },
    })
    .returning();

  return {
    id: inserted.id,
    intraId: inserted.intraId,
    login: inserted.login,
    intraJwtSealed: inserted.intraJwtSealed ?? null,
    intraJwtStale: Boolean(inserted.intraJwtStale),
    lastAuditSyncAt: inserted.lastAuditSyncAt ?? null,
  };
}

export async function saveUserIntraToken(params: {
  login: string;
  intraJwt: string;
  intraId?: number | null;
}): Promise<void> {
  const cleanJwt = params.intraJwt.trim();
  if (!cleanJwt || !looksLikeZone01IntraJwt(cleanJwt)) return;

  const sealed = sealIntraJwt(cleanJwt);
  const userRecord = await resolveOrCreateUser({
    login: params.login,
    intraId: params.intraId,
    intraJwt: cleanJwt,
  });

  if (!hasRealDatabase()) {
    userRecord.intraJwtSealed = sealed;
    userRecord.intraJwtStale = false;
    return;
  }

  const db = getDb();
  await db
    .update(users)
    .set({
      intraJwtSealed: sealed,
      intraJwtStale: false,
    })
    .where(eq(users.id, userRecord.id));
}

async function markUserIntraTokenStale(
  userId: number,
  login: string,
  stale: boolean
): Promise<void> {
  if (!hasRealDatabase()) {
    const memUser = memoryUsersByLogin.get(login.trim().toLowerCase());
    if (memUser) memUser.intraJwtStale = stale;
    return;
  }
  const db = getDb();
  await db
    .update(users)
    .set({ intraJwtStale: stale })
    .where(eq(users.id, userId));
}

async function updateLastAuditSyncAt(
  userId: number,
  login: string,
  syncedAt: Date
): Promise<void> {
  if (!hasRealDatabase()) {
    const memUser = memoryUsersByLogin.get(login.trim().toLowerCase());
    if (memUser) memUser.lastAuditSyncAt = syncedAt;
    return;
  }
  const db = getDb();
  await db
    .update(users)
    .set({ lastAuditSyncAt: syncedAt })
    .where(eq(users.id, userId));
}

function collectLoginsFromAudits(audits: IntraAuditNode[]): string[] {
  const logins: string[] = [];
  for (const audit of audits) {
    if (audit.group?.captainLogin) logins.push(audit.group.captainLogin);
    for (const member of audit.group?.members ?? []) {
      const l = member.userLogin || member.user?.login;
      if (l) logins.push(l);
    }
  }
  return logins;
}

export async function insertAuditNotificationsIdempotent(params: {
  userId: number;
  login: string;
  audits: IntraAuditNode[];
  peerAvatars?: Map<string, string>;
}): Promise<number> {
  if (params.audits.length === 0) return 0;

  const cachedAvatars = await lookupCachedAvatarsByLogins(
    collectLoginsFromAudits(params.audits)
  );
  if (params.peerAvatars) {
    for (const [loginKey, avatarUrl] of params.peerAvatars.entries()) {
      if (avatarUrl) {
        cachedAvatars.set(loginKey, avatarUrl);
      }
    }
  }

  if (!hasRealDatabase()) {
    let created = 0;
    for (const audit of params.audits) {
      const content = formatAuditNotificationContent(audit, cachedAvatars);
      const existing = memoryNotifications.find(
        (n) => n.userId === params.userId && n.externalId === content.externalId
      );
      if (existing) {
        existing.link = content.link;
        existing.metadata = content.metadata;
        continue;
      }
      memoryNotifications.push({
        id: memoryNextNotifId++,
        userId: params.userId,
        login: params.login,
        type: content.type,
        title: content.title,
        message: content.message,
        link: content.link,
        externalId: content.externalId,
        metadata: content.metadata,
        isRead: false,
        createdAt: new Date().toISOString(),
      });
      created += 1;
    }
    return created;
  }

  const db = getDb();
  const formattedRows = params.audits.map((audit) =>
    formatAuditNotificationContent(audit, cachedAvatars)
  );
  const rowsToInsert = formattedRows.map((content) => ({
    userId: params.userId,
    login: params.login,
    type: content.type,
    title: content.title,
    message: content.message,
    link: content.link,
    externalId: content.externalId,
    metadata: content.metadata,
    isRead: false,
  }));

  const inserted = await db
    .insert(notifications)
    .values(rowsToInsert)
    .onConflictDoNothing()
    .returning({ id: notifications.id, externalId: notifications.externalId });

  const insertedSet = new Set(inserted.map((r) => r.externalId));
  for (const content of formattedRows) {
    if (insertedSet.has(content.externalId)) continue;
    // Keep existing notification rows fresh (metadata + /audits/:id link) without altering isRead
    await db
      .update(notifications)
      .set({
        link: content.link,
        metadata: content.metadata,
      })
      .where(
        and(
          eq(notifications.userId, params.userId),
          eq(notifications.externalId, content.externalId)
        )
      );
  }

  return inserted.length;
}

export async function syncPendingAuditsForUser(params: {
  login: string;
  intraId?: number | null;
  intraJwtOverride?: string | null;
  force?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<SyncPendingAuditsResult> {
  const cleanLogin = params.login.trim();
  const dedupeKey = `${cleanLogin.toLowerCase()}:${params.force ? "force" : "auto"}`;
  const existingPromise = inFlightSyncByLogin.get(dedupeKey);
  if (existingPromise && !params.fetchImpl) {
    return existingPromise;
  }

  const runSync = async (): Promise<SyncPendingAuditsResult> => {
    const nowMs = params.nowMs ?? Date.now();
    const userRecord = await resolveOrCreateUser({
      login: cleanLogin,
      intraId: params.intraId,
      intraJwt: params.intraJwtOverride,
    });

    if (params.intraJwtOverride && looksLikeZone01IntraJwt(params.intraJwtOverride)) {
      await saveUserIntraToken({
        login: userRecord.login,
        intraId: userRecord.intraId,
        intraJwt: params.intraJwtOverride,
      });
      userRecord.intraJwtSealed = sealIntraJwt(params.intraJwtOverride);
      userRecord.intraJwtStale = false;
    }

    const effectiveIntraJwt =
      (params.intraJwtOverride && looksLikeZone01IntraJwt(params.intraJwtOverride)
        ? params.intraJwtOverride.trim()
        : null) ?? unsealIntraJwt(userRecord.intraJwtSealed);

    if (!effectiveIntraJwt) {
      return {
        ok: true,
        throttled: false,
        newlyCreated: 0,
        tokenStale: Boolean(userRecord.intraJwtStale),
        hasIntraToken: false,
      };
    }

    if (!params.force && userRecord.intraJwtStale) {
      return {
        ok: true,
        throttled: true,
        newlyCreated: 0,
        tokenStale: true,
        hasIntraToken: true,
      };
    }

    if (
      !params.force &&
      userRecord.lastAuditSyncAt &&
      nowMs - userRecord.lastAuditSyncAt.getTime() < AUDIT_SYNC_THROTTLE_MS
    ) {
      return {
        ok: true,
        throttled: true,
        newlyCreated: 0,
        tokenStale: Boolean(userRecord.intraJwtStale),
        hasIntraToken: true,
      };
    }

    const fetchRes = await fetchPendingAuditsFromIntra({
      intraJwt: effectiveIntraJwt,
      fetchImpl: params.fetchImpl,
      nowMs,
    });

    await updateLastAuditSyncAt(userRecord.id, userRecord.login, new Date(nowMs));

    if (!fetchRes.ok) {
      if (fetchRes.stale) {
        await markUserIntraTokenStale(userRecord.id, userRecord.login, true);
      }
      return {
        ok: false,
        throttled: false,
        newlyCreated: 0,
        tokenStale: fetchRes.stale,
        hasIntraToken: true,
        error: fetchRes.error,
      };
    }

    if (userRecord.intraJwtStale) {
      await markUserIntraTokenStale(userRecord.id, userRecord.login, false);
    }

    const newlyCreated = await insertAuditNotificationsIdempotent({
      userId: userRecord.id,
      login: userRecord.login,
      audits: fetchRes.audits,
      peerAvatars: fetchRes.peerAvatars,
    });

    return {
      ok: true,
      throttled: false,
      newlyCreated,
      tokenStale: false,
      hasIntraToken: true,
    };
  };

  const promise = runSync().finally(() => {
    inFlightSyncByLogin.delete(dedupeKey);
  });
  if (!params.fetchImpl) {
    inFlightSyncByLogin.set(dedupeKey, promise);
  }
  return promise;
}

export async function listUserNotifications(params: {
  login: string;
  intraId?: number | null;
  limit?: number;
}): Promise<{
  userId: number;
  notifications: NotificationDto[];
  unreadCount: number;
  tokenStale: boolean;
}> {
  const limit = Math.min(Math.max(1, params.limit ?? DEFAULT_NOTIFICATIONS_LIMIT), 50);
  const userRecord = await resolveOrCreateUser({
    login: params.login,
    intraId: params.intraId,
  });

  if (!hasRealDatabase()) {
    const userRows = memoryNotifications
      .filter((n) => n.userId === userRecord.id)
      .sort((a, b) => {
        const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        return diff !== 0 ? diff : b.id - a.id;
      });
    const unreadCount = userRows.filter((n) => !n.isRead).length;
    return {
      userId: userRecord.id,
      notifications: userRows.slice(0, limit),
      unreadCount,
      tokenStale: userRecord.intraJwtStale,
    };
  }

  const db = getDb();
  const [rows, countRows] = await Promise.all([
    db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        login: notifications.login,
        type: notifications.type,
        title: notifications.title,
        message: notifications.message,
        link: notifications.link,
        externalId: notifications.externalId,
        metadata: notifications.metadata,
        isRead: notifications.isRead,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(eq(notifications.userId, userRecord.id))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit),
    db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userRecord.id),
          eq(notifications.isRead, false)
        )
      ),
  ]);

  const unreadCount = Number(countRows[0]?.count ?? 0);
  const mapped: NotificationDto[] = rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    login: row.login ?? userRecord.login,
    type: row.type,
    title: row.title,
    message: row.message,
    link: row.link ?? null,
    externalId: row.externalId ?? null,
    metadata: (row.metadata as NotificationDto["metadata"]) ?? null,
    isRead: row.isRead,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
  }));

  const loginsNeedingAvatar = mapped
    .filter((n) => n.type === "audit_assigned")
    .flatMap((n) => {
      const meta = (n.metadata ?? {}) as Partial<AuditNotificationMetadata>;
      const list: string[] = [];
      if (!meta.captainAvatar && meta.captainLogin && meta.captainLogin !== "team") {
        list.push(meta.captainLogin);
      }
      return list;
    });

  if (loginsNeedingAvatar.length > 0) {
    const fallbackAvatars = await lookupCachedAvatarsByLogins(loginsNeedingAvatar);
    if (fallbackAvatars.size > 0) {
      for (const item of mapped) {
        if (item.type !== "audit_assigned" || !item.metadata) continue;
        const meta = item.metadata as Partial<AuditNotificationMetadata>;
        if (!meta.captainAvatar && meta.captainLogin) {
          const hit = fallbackAvatars.get(meta.captainLogin.toLowerCase());
          if (hit) {
            item.metadata = { ...meta, captainAvatar: hit };
          }
        }
      }
    }
  }

  return {
    userId: userRecord.id,
    notifications: mapped,
    unreadCount,
    tokenStale: userRecord.intraJwtStale,
  };
}

function buildAuditDetailsFromMetadata(
  auditId: number,
  meta: Partial<AuditNotificationMetadata>,
  statusOverride?: AuditDetailStatus,
  nowMs = Date.now()
): AuditDetailsDto {
  const captainLogin = meta.captainLogin?.trim() || "team";
  const rawDetails = Array.isArray(meta.memberDetails) ? meta.memberDetails : [];
  const rawLogins = Array.isArray(meta.members) ? meta.members : [];

  const membersMap = new Map<string, AuditMemberDetail>();
  for (const m of rawDetails) {
    if (!m?.login) continue;
    membersMap.set(m.login.toLowerCase(), {
      login: m.login,
      avatarUrl: m.avatarUrl ?? null,
      accepted: m.accepted ?? true,
      isLeader:
        typeof m.isLeader === "boolean"
          ? m.isLeader
          : m.login.toLowerCase() === captainLogin.toLowerCase(),
    });
  }
  for (const login of rawLogins) {
    if (!login || membersMap.has(login.toLowerCase())) continue;
    membersMap.set(login.toLowerCase(), {
      login,
      avatarUrl:
        login.toLowerCase() === captainLogin.toLowerCase()
          ? meta.captainAvatar ?? null
          : null,
      accepted: true,
      isLeader: login.toLowerCase() === captainLogin.toLowerCase(),
    });
  }
  if (captainLogin !== "team" && !membersMap.has(captainLogin.toLowerCase())) {
    membersMap.set(captainLogin.toLowerCase(), {
      login: captainLogin,
      avatarUrl: meta.captainAvatar ?? null,
      accepted: true,
      isLeader: true,
    });
  }

  const members = Array.from(membersMap.values()).sort((a, b) => {
    if (a.isLeader && !b.isLeader) return -1;
    if (!a.isLeader && b.isLeader) return 1;
    return a.login.localeCompare(b.login);
  });

  const endAt = meta.endAt ?? null;
  const grade = typeof meta.grade === "number" ? meta.grade : null;
  const status =
    statusOverride ??
    computeAuditStatus({ grade, closureType: null, endAt }, nowMs);

  return {
    auditId,
    projectName: meta.projectName?.trim() || "Curriculum Project",
    projectType: meta.projectType ?? null,
    groupPath: meta.groupPath ?? null,
    groupCreatedAt: meta.groupCreatedAt ?? null,
    captainLogin,
    captainAvatar: meta.captainAvatar ?? null,
    members,
    auditCode: meta.auditCode ?? null,
    createdAt: meta.createdAt ?? null,
    endAt,
    grade,
    status,
  };
}

export async function getAuditDetailsForUser(params: {
  login: string;
  auditId: number;
  intraJwtOverride?: string | null;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<
  | { ok: true; audit: AuditDetailsDto }
  | { ok: false; statusCode: 404 | 502; error: string }
> {
  const nowMs = params.nowMs ?? Date.now();
  const userRecord = await resolveOrCreateUser({
    login: params.login,
    intraJwt: params.intraJwtOverride,
  });

  const externalId = `audit-${params.auditId}`;
  let existingRow: {
    id: number;
    metadata: AuditNotificationMetadata | Record<string, unknown> | null;
  } | null = null;

  if (!hasRealDatabase()) {
    const match = memoryNotifications.find(
      (n) => n.userId === userRecord.id && n.externalId === externalId
    );
    if (match) {
      existingRow = { id: match.id, metadata: match.metadata };
    }
  } else {
    const db = getDb();
    const [row] = await db
      .select({ id: notifications.id, metadata: notifications.metadata })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userRecord.id),
          eq(notifications.externalId, externalId)
        )
      )
      .limit(1);
    if (row) {
      existingRow = {
        id: row.id,
        metadata: (row.metadata as NotificationDto["metadata"]) ?? null,
      };
    }
  }

  const cachedMeta =
    existingRow?.metadata && typeof existingRow.metadata === "object"
      ? (existingRow.metadata as Partial<AuditNotificationMetadata>)
      : null;

  const effectiveIntraJwt =
    (params.intraJwtOverride && looksLikeZone01IntraJwt(params.intraJwtOverride)
      ? params.intraJwtOverride.trim()
      : null) ?? unsealIntraJwt(userRecord.intraJwtSealed);

  if (effectiveIntraJwt) {
    const freshRes = await fetchAuditByIdFromIntra({
      auditId: params.auditId,
      intraJwt: effectiveIntraJwt,
      fetchImpl: params.fetchImpl,
    });

    if (freshRes.ok && freshRes.audit) {
      const cachedAvatars = await lookupCachedAvatarsByLogins(
        collectLoginsFromAudits([freshRes.audit])
      );
      for (const [loginKey, avatarUrl] of freshRes.peerAvatars.entries()) {
        if (avatarUrl) {
          cachedAvatars.set(loginKey, avatarUrl);
        }
      }
      const freshMeta = buildAuditNotificationMetadata(
        freshRes.audit,
        cachedAvatars
      );

      const mergedMeta: AuditNotificationMetadata = {
        ...cachedMeta,
        ...freshMeta,
        auditCode: freshMeta.auditCode ?? cachedMeta?.auditCode ?? null,
        captainAvatar: freshMeta.captainAvatar ?? cachedMeta?.captainAvatar ?? null,
        groupPath: freshMeta.groupPath ?? cachedMeta?.groupPath ?? null,
        groupCreatedAt:
          freshMeta.groupCreatedAt ?? cachedMeta?.groupCreatedAt ?? null,
      };

      if (existingRow) {
        if (!hasRealDatabase()) {
          const match = memoryNotifications.find((n) => n.id === existingRow?.id);
          if (match) match.metadata = mergedMeta;
        } else {
          const db = getDb();
          await db
            .update(notifications)
            .set({ metadata: mergedMeta })
            .where(eq(notifications.id, existingRow.id));
        }
      }

      const status = computeAuditStatus(
        {
          grade: freshRes.audit.grade,
          closureType: freshRes.audit.closureType,
          endAt: mergedMeta.endAt,
        },
        nowMs
      );

      return {
        ok: true,
        audit: buildAuditDetailsFromMetadata(
          params.auditId,
          mergedMeta,
          status,
          nowMs
        ),
      };
    }

    if (!freshRes.ok && freshRes.stale) {
      await markUserIntraTokenStale(userRecord.id, userRecord.login, true);
    }
  }

  if (cachedMeta && (cachedMeta.projectName || cachedMeta.auditId)) {
    return {
      ok: true,
      audit: buildAuditDetailsFromMetadata(
        params.auditId,
        cachedMeta,
        undefined,
        nowMs
      ),
    };
  }

  return {
    ok: false,
    statusCode: 404,
    error: "Audit not found.",
  };
}

export async function markNotificationRead(params: {
  login: string;
  notificationId: number;
}): Promise<{ found: boolean; unreadCount: number }> {
  const userRecord = await resolveOrCreateUser({ login: params.login });

  if (!hasRealDatabase()) {
    const match = memoryNotifications.find(
      (n) => n.id === params.notificationId && n.userId === userRecord.id
    );
    if (!match) {
      const unreadCount = memoryNotifications.filter(
        (n) => n.userId === userRecord.id && !n.isRead
      ).length;
      return { found: false, unreadCount };
    }
    match.isRead = true;
    const unreadCount = memoryNotifications.filter(
      (n) => n.userId === userRecord.id && !n.isRead
    ).length;
    return { found: true, unreadCount };
  }

  const db = getDb();
  const updated = await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      and(
        eq(notifications.id, params.notificationId),
        eq(notifications.userId, userRecord.id)
      )
    )
    .returning({ id: notifications.id });

  const [countRow] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userRecord.id),
        eq(notifications.isRead, false)
      )
    );

  return {
    found: updated.length > 0,
    unreadCount: Number(countRow?.count ?? 0),
  };
}

export async function markAllNotificationsRead(params: {
  login: string;
}): Promise<{ unreadCount: number }> {
  const userRecord = await resolveOrCreateUser({ login: params.login });

  if (!hasRealDatabase()) {
    for (const item of memoryNotifications) {
      if (item.userId === userRecord.id) {
        item.isRead = true;
      }
    }
    return { unreadCount: 0 };
  }

  const db = getDb();
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      and(
        eq(notifications.userId, userRecord.id),
        eq(notifications.isRead, false)
      )
    );

  return { unreadCount: 0 };
}

export async function insertAnnouncementNotificationsIdempotent(items: Array<{
  discordMessageId: string;
  title: string;
  message: string;
  link?: string | null;
}>): Promise<number> {
  if (items.length === 0) return 0;

  if (!hasRealDatabase()) {
    let created = 0;
    for (const memUser of memoryUsersByLogin.values()) {
      for (const item of items) {
        const externalId = `discord-${item.discordMessageId}`;
        const duplicate = memoryNotifications.some(
          (n) => n.userId === memUser.id && n.externalId === externalId
        );
        if (duplicate) continue;
        memoryNotifications.push({
          id: memoryNextNotifId++,
          userId: memUser.id,
          login: memUser.login,
          type: "announcement",
          title: item.title,
          message: item.message,
          link: item.link ?? "/hub",
          externalId,
          metadata: null,
          isRead: false,
          createdAt: new Date().toISOString(),
        });
        created += 1;
      }
    }
    return created;
  }

  try {
    await ensureStartupSchema();
    const db = getDb();
    const userRows = await db
      .select({ id: users.id, login: users.login })
      .from(users);

    if (userRows.length === 0) return 0;

    const rowsToInsert = userRows.flatMap((u) =>
      items.map((item) => ({
        userId: u.id,
        login: u.login,
        type: "announcement",
        title: item.title,
        message: item.message,
        link: item.link ?? "/hub",
        externalId: `discord-${item.discordMessageId}`,
        isRead: false,
      }))
    );

    const inserted = await db
      .insert(notifications)
      .values(rowsToInsert)
      .onConflictDoNothing()
      .returning({ id: notifications.id });

    return inserted.length;
  } catch (err) {
    console.warn(
      "[DiscordAnnouncements] Skipping notification insert:",
      err instanceof Error ? err.message : String(err)
    );
    return 0;
  }
}

