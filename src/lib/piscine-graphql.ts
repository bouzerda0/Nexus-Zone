import type {
  PiscineCatalogItem,
  PiscineDiscoveryResult,
  PiscineObjectAttempt,
  PiscineObjectDetail,
  PiscineObjectMetadata,
  PiscineObjectParentRef,
  PiscineParticipantRow,
  PiscineProgramData,
  PiscineProgramNode,
  PiscineSession,
  PiscineSessionDetails,
  PiscineSubEvent,
  PiscineTechKey,
  SchemaCapabilityReport,
} from "@/types/piscine";
import {
  buildModuleLevelMap,
  buildModuleMembershipSet,
  computeModuleDelta,
  detectWidestGap,
  findLaterAttemptEventId,
  findPiscinePassRule,
  findPostCheckpointGateException,
  getEditionTimeState,
  hasSignificantModuleOverlap,
  isBaselineShifted,
  isExcludedPiscineEvent,
  isGoSelectionPath,
  isModulePiscinePath,
  normalizePiscineLogin,
  OUJDA_MODULE_EVENT_ID,
  parseVerifiedLevel,
  resolveModuleEventId,
  resolvePiscineStatus,
  type PiscineResolutionMethod,
  type PiscineSnapshotBundle,
  type PiscineSnapshotState,
  type PiscineStatusCounts,
} from "@/lib/piscine-status";

const GQL_ENDPOINT = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";

// ── Auth & Raw GraphQL Helpers ────────────────────────────────────────

export class PiscineAuthError extends Error {
  constructor(message = "Authentication required") {
    super(message);
    this.name = "PiscineAuthError";
  }
}

function getToken(): string {
  const token = localStorage.getItem("jwt");
  if (!token) {
    throw new PiscineAuthError("Zone 01 session token missing. Please sign in again.");
  }
  return token;
}

export function getCurrentUserFromJwt(): { id: number | null; login: string | null } {
  try {
    const token = localStorage.getItem("jwt");
    if (!token) return { id: null, login: null };
    const payload = JSON.parse(atob(token.split(".")[1]));
    const rawId = payload.sub ?? payload.userId ?? payload["https://hasura.io/jwt/claims"]?.["x-hasura-user-id"];
    const numericId = rawId !== undefined && rawId !== null && !Number.isNaN(Number(rawId)) ? Number(rawId) : null;
    const login = payload.login || payload.preferred_username || null;
    return { id: numericId, login };
  } catch {
    return { id: null, login: null };
  }
}

interface GqlProbeResult<T> {
  data: T | null;
  errorMessage: string | null;
  isValidationOrPermissionError: boolean;
}

async function rawGqlRequest<T>(
  query: string,
  variables?: Record<string, unknown>,
  signal?: AbortSignal
): Promise<GqlProbeResult<T>> {
  const token = getToken();
  const res = await fetch(GQL_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
    signal,
  });

  if (res.status === 401 || res.status === 403) {
    throw new PiscineAuthError("Your Zone 01 session has expired. Please sign in again.");
  }

  if (!res.ok) {
    throw new Error(`GraphQL HTTP error (${res.status})`);
  }

  const json = await res.json();
  if (json.errors && Array.isArray(json.errors) && json.errors.length > 0) {
    const msg = json.errors.map((e: any) => e.message).join("; ");
    const lower = msg.toLowerCase();
    if (lower.includes("jwt") || lower.includes("could not verify") || lower.includes("invalidtoken")) {
      localStorage.removeItem("jwt");
      throw new PiscineAuthError("Your Zone 01 JWT token is invalid or expired.");
    }
    const isSchemaOrPerm =
      lower.includes("not found in type") ||
      lower.includes("validation-failed") ||
      lower.includes("permission") ||
      lower.includes("no such field") ||
      lower.includes("unexpected");
    return {
      data: null,
      errorMessage: msg,
      isValidationOrPermissionError: isSchemaOrPerm,
    };
  }

  return {
    data: json.data as T,
    errorMessage: null,
    isValidationOrPermissionError: false,
  };
}

async function fetchGateEventLevels(
  gateEventId: number,
  signal?: AbortSignal
): Promise<Map<string, number | null> | null> {
  try {
    const res = await rawGqlRequest<{
      event_user?: Array<{ userLogin?: string | null; level?: number | string | null }>;
    }>(
      `
      query PostCheckpointGateLevels($gateEventId: Int!) {
        event_user(where: { eventId: { _eq: $gateEventId } }) {
          userLogin
          level
        }
      }
      `,
      { gateEventId },
      signal
    );
    if (!Array.isArray(res.data?.event_user)) return null;

    const map = new Map<string, number | null>();
    for (const row of res.data.event_user) {
      if (typeof row?.userLogin !== "string" || !row.userLogin.trim()) continue;
      const login = normalizePiscineLogin(row.userLogin);
      const lvl = parseVerifiedLevel(row.level);
      if (!map.has(login)) {
        map.set(login, lvl);
      } else {
        const prev = map.get(login) ?? null;
        if (lvl !== null && (prev === null || lvl > prev)) {
          map.set(login, lvl);
        }
      }
    }
    return map;
  } catch (err) {
    if (err instanceof PiscineAuthError) throw err;
    return null;
  }
}

// ── Metadata & Classification Helpers ─────────────────────────────────

export function parseAttrs(raw: unknown): Record<string, any> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "object" && parsed !== null ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeAvatarUrl(rawAvatar: unknown, fallbackName: string): string | null {
  if (!rawAvatar || typeof rawAvatar !== "string") {
    return null;
  }
  if (rawAvatar.startsWith("http://") || rawAvatar.startsWith("https://")) {
    return rawAvatar;
  }
  if (rawAvatar.startsWith("/")) {
    return `https://learn.zone01oujda.ma${rawAvatar}`;
  }
  if (rawAvatar.trim()) {
    return `https://learn.zone01oujda.ma/git/avatars/${rawAvatar}`;
  }
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(fallbackName)}&background=random`;
}

export function detectPiscineTech(name: string, path: string, attrs?: Record<string, any> | null): {
  techKey: PiscineTechKey;
  techLabel: string;
  slug: string;
} {
  const combined = `${name} ${path} ${attrs?.language ?? ""}`.toLowerCase();

  if (/\bpiscine[-_ /]*go\b|\bgolang\b|\bpiscine go\b/.test(combined) || /\/piscine-go(\/|$)/i.test(path)) {
    return { techKey: "go", techLabel: "Go", slug: "piscine-go" };
  }
  if (
    /\bpiscine[-_ /]*(js|javascript)\b|\bjavascript\b/.test(combined) ||
    /\/piscine-js(\/|$)/i.test(path)
  ) {
    return { techKey: "javascript", techLabel: "JavaScript", slug: "piscine-js" };
  }
  if (/\bpiscine[-_ /]*rust\b|\brust\b/.test(combined) || /\/piscine-rust(\/|$)/i.test(path)) {
    return { techKey: "rust", techLabel: "Rust", slug: "piscine-rust" };
  }
  if (/\bpiscine[-_ /]*java\b|\bjava\b/.test(combined) || /\/piscine-java(\/|$)/i.test(path)) {
    return { techKey: "java", techLabel: "Java", slug: "piscine-java" };
  }
  if (/\bpiscine[-_ /]*python\b|\bpython\b/.test(combined) || /\/piscine-python(\/|$)/i.test(path)) {
    return { techKey: "python", techLabel: "Python", slug: "piscine-python" };
  }
  if (/\bpiscine[-_ /]*(c\+\+|cpp|c)\b/.test(combined) || /\/piscine-c(\/|$)/i.test(path)) {
    return { techKey: "c", techLabel: "C / C++", slug: "piscine-c" };
  }
  if (/\bpiscine[-_ /]*(ai|ml|data)\b/.test(combined)) {
    return { techKey: "ai", techLabel: "AI & Data", slug: "piscine-ai" };
  }
  if (/\bpiscine[-_ /]*(ux|ui|design)\b/.test(combined)) {
    return { techKey: "ux", techLabel: "UI / UX", slug: "piscine-ux" };
  }

  // Dynamic fallback for any other Piscine discovered in Hasura
  const pathTail = path.split("/").filter(Boolean).pop() || "";
  const rawLabel = (name || pathTail || "Piscine")
    .replace(/piscine[-_ ]*/gi, "")
    .trim();
  const cleanLabel = rawLabel ? rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1) : "Piscine";
  const slugBase = (pathTail || name || "piscine")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  return {
    techKey: slugBase || "other",
    techLabel: cleanLabel,
    slug: slugBase || "piscine",
  };
}

export function computeDuration(startIso: string | null, endIso: string | null): {
  durationDays: number | null;
  durationLabel: string | null;
} {
  if (!startIso || !endIso) return { durationDays: null, durationLabel: null };
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    return { durationDays: null, durationLabel: null };
  }
  const diffMs = end - start;
  const days = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));
  if (days >= 7 && days % 7 === 0) {
    const weeks = days / 7;
    return { durationDays: days, durationLabel: `${days} days (${weeks} wk${weeks > 1 ? "s" : ""})` };
  }
  return { durationDays: days, durationLabel: `${days} day${days > 1 ? "s" : ""}` };
}

export function inferSessionStatus(startIso: string | null, endIso: string | null): PiscineSession["status"] {
  const now = Date.now();
  const start = startIso ? new Date(startIso).getTime() : NaN;
  const end = endIso ? new Date(endIso).getTime() : NaN;
  if (!Number.isNaN(start) && start > now) return "upcoming";
  if (!Number.isNaN(end)) {
    return end >= now ? "active" : "completed";
  }
  if (!Number.isNaN(start)) {
    return "completed";
  }
  return "unknown";
}

function extractDescription(attrs: Record<string, any> | null): string | null {
  if (!attrs) return null;
  const candidates = [attrs.description, attrs.summary, attrs.about, attrs.shortDescription];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 0) {
      return c.trim();
    }
  }
  return null;
}

export function isRegularCursusEvent(ev: any): boolean {
  const path = (ev.path || "").toLowerCase();
  const objName = (ev.object?.name || "").toLowerCase();
  const objType = (ev.object?.type || "").toLowerCase();
  if (path.includes("piscine") || objName.includes("piscine") || objType.includes("piscine")) {
    return false;
  }
  return objName === "module" || objType === "module" || path.endsWith("/module") || path.endsWith("/div-01");
}

export function isPiscineRelatedEvent(ev: any): boolean {
  const path = (ev.path || "").toLowerCase();
  const objName = (ev.object?.name || "").toLowerCase();
  const objType = (ev.object?.type || "").toLowerCase();
  return path.includes("piscine") || objName.includes("piscine") || objType.includes("piscine");
}

export function isRootPiscineEvent(ev: any): boolean {
  const objType = typeof ev?.object?.type === "string" ? ev.object.type.trim().toLowerCase() : "";
  return objType === "piscine";
}

// ── Step 2/3: Shared Module Levels Cache & Dynamic Piscine Discovery ──

interface SharedModuleLevelsEntry {
  tokenKey: string;
  moduleEventId: number;
  levelsByLogin: Map<string, number>;
  memberLogins: Set<string>;
  fetchedAt: number;
}

const MODULE_LEVELS_CACHE_TTL_MS = 5 * 60_000;
let sharedModuleLevelsCache: SharedModuleLevelsEntry | null = null;
let sharedModuleLevelsInFlight: Promise<SharedModuleLevelsEntry> | null = null;

function getTokenCacheKey(): string {
  try {
    return localStorage.getItem("jwt")?.slice(-16) || "none";
  } catch {
    return "none";
  }
}

export function clearSharedModuleLevelsCache(): void {
  sharedModuleLevelsCache = null;
  sharedModuleLevelsInFlight = null;
}

function getApiAuthHeader(): string | null {
  try {
    const token = localStorage.getItem("jwt")?.trim();
    return token ? `Bearer ${token}` : null;
  } catch {
    return null;
  }
}

async function fetchSnapshotStates(
  eventIds: number[],
  signal?: AbortSignal
): Promise<Record<number, PiscineSnapshotState>> {
  const auth = getApiAuthHeader();
  if (!auth || eventIds.length === 0) return {};
  try {
    const res = await fetch(
      `/api/piscine/snapshots?eventIds=${encodeURIComponent(eventIds.slice(0, 120).join(","))}`,
      { headers: { Authorization: auth }, signal }
    );
    if (!res.ok) return {};
    const json = (await res.json()) as { ok?: boolean; states?: Record<number, PiscineSnapshotState> };
    return json.ok && json.states ? json.states : {};
  } catch {
    return {};
  }
}

async function fetchSnapshotBundle(
  eventId: number,
  signal?: AbortSignal
): Promise<PiscineSnapshotBundle | null> {
  const auth = getApiAuthHeader();
  if (!auth) return null;
  try {
    const res = await fetch(`/api/piscine/snapshots?eventId=${encodeURIComponent(String(eventId))}`, {
      headers: { Authorization: auth },
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean } & Partial<PiscineSnapshotBundle>;
    if (!json.ok) return null;
    return {
      state: json.state ?? null,
      startByLogin: json.startByLogin ?? {},
      finalByLogin: json.finalByLogin ?? {},
    };
  } catch {
    return null;
  }
}

const triggeredSnapshotEventsThisTab = new Set<number>();

function triggerOpportunisticSnapshots(eventIds: number[]): void {
  const auth = getApiAuthHeader();
  if (!auth) return;
  const freshIds = eventIds
    .filter((id) => Number.isInteger(id) && id > 0 && !triggeredSnapshotEventsThisTab.has(id))
    .slice(0, 12);
  if (freshIds.length === 0) return;
  for (const id of freshIds) triggeredSnapshotEventsThisTab.add(id);

  void fetch("/api/piscine/snapshots/trigger", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: auth,
    },
    body: JSON.stringify({ eventIds: freshIds }),
  }).catch(() => {
    for (const id of freshIds) triggeredSnapshotEventsThisTab.delete(id);
  });
}

async function fetchModuleEventUsersOnce(
  moduleEventId: number,
  signal?: AbortSignal
): Promise<SharedModuleLevelsEntry> {
  const tokenKey = getTokenCacheKey();
  const now = Date.now();
  if (
    sharedModuleLevelsCache &&
    sharedModuleLevelsCache.tokenKey === tokenKey &&
    sharedModuleLevelsCache.moduleEventId === moduleEventId &&
    now - sharedModuleLevelsCache.fetchedAt < MODULE_LEVELS_CACHE_TTL_MS
  ) {
    return sharedModuleLevelsCache;
  }

  if (sharedModuleLevelsInFlight) {
    return sharedModuleLevelsInFlight;
  }

  const req = rawGqlRequest<{ moduleUsers: any[] }>(
    `
    query GetModuleEventLevels($moduleEventId: Int!) {
      moduleUsers: event_user(
        where: { eventId: { _eq: $moduleEventId } }
      ) {
        userLogin
        level
      }
    }
    `,
    { moduleEventId },
    signal
  )
    .then((res) => {
      const moduleUsers = res.data?.moduleUsers ?? [];
      const levelsByLogin = buildModuleLevelMap(moduleUsers);
      const memberLogins = buildModuleMembershipSet(moduleUsers);
      const entry: SharedModuleLevelsEntry = {
        tokenKey,
        moduleEventId,
        levelsByLogin,
        memberLogins,
        fetchedAt: Date.now(),
      };
      if (memberLogins.size > 0 || !res.errorMessage) {
        sharedModuleLevelsCache = entry;
      }
      return entry;
    })
    .finally(() => {
      sharedModuleLevelsInFlight = null;
    });

  sharedModuleLevelsInFlight = req;
  return req;
}

export async function discoverPiscines(signal?: AbortSignal): Promise<PiscineDiscoveryResult> {
  const capabilities: SchemaCapabilityReport = {
    accessibleEntities: [],
    restrictedEntities: [],
    peerTransactionsAccessible: false,
    peerProgressAccessible: false,
    peerResultsAccessible: false,
    programHierarchyAccessible: false,
    availabilityAccessible: false,
    registrationAccessible: false,
    pathArchiveAccessible: false,
  };

  // 1. Fetch AllPiscineMeta (root piscines ordered by startAt desc + /oujda/module levels), cohorts, and cursus events in parallel
  const [
    allPiscineMetaRes,
    piscineEventsRes,
    extraEventRes,
    cohortsByNameRes,
    cohortsByLabelNameRes,
    cursusCountRes,
  ] = await Promise.all([
    rawGqlRequest<{ piscines: any[]; moduleUsers: any[] }>(
      `
      query AllPiscineMeta($moduleEventId: Int!) {
        piscines: event(
          where: { object: { type: { _eq: "piscine" } } }
          order_by: { startAt: desc }
        ) {
          id
          path
          startAt
          endAt
          object {
            name
            type
          }
        }
        moduleUsers: event_user(where: { eventId: { _eq: $moduleEventId } }) {
          userLogin
          level
        }
      }
      `,
      { moduleEventId: OUJDA_MODULE_EVENT_ID },
      signal
    ),
    rawGqlRequest<{ event: any[] }>(
      `
      query DiscoverPiscineRootEvents {
        event(
          where: { object: { type: { _eq: "piscine" } } }
          order_by: { createdAt: desc }
        ) {
          id
          path
          createdAt
          object {
            id
            name
            type
            attrs
          }
        }
      }
      `,
      undefined,
      signal
    ),
    rawGqlRequest<{ event: any[] }>(
      `
      query ProbePiscineEventTiming {
        event(
          where: { object: { type: { _eq: "piscine" } } }
          order_by: { createdAt: desc }
        ) {
          id
          endAt
          parentId
        }
      }
      `,
      undefined,
      signal
    ),
    rawGqlRequest<{ event: any[] }>(
      `
      query ProbePiscineEventCohortsName {
        event(
          where: { object: { type: { _eq: "piscine" } } }
          order_by: { createdAt: desc }
        ) {
          id
          cohorts {
            name
          }
        }
      }
      `,
      undefined,
      signal
    ),
    rawGqlRequest<{ event: any[] }>(
      `
      query ProbePiscineEventCohortsLabelName {
        event(
          where: { object: { type: { _eq: "piscine" } } }
          order_by: { createdAt: desc }
        ) {
          id
          cohorts {
            labelName
          }
        }
      }
      `,
      undefined,
      signal
    ),
    rawGqlRequest<{ event: any[] }>(
      `
      query ProbeRegularCursusEvents {
        event(
          where: {
            _or: [
              { path: { _eq: "/oujda/module" } }
              { object: { type: { _eq: "module" } } }
            ]
          }
          limit: 100
        ) {
          id
          path
          object {
            name
            type
          }
        }
      }
      `,
      undefined,
      signal
    ),
  ]);

  if (!piscineEventsRes.data?.event) {
    throw new Error(piscineEventsRes.errorMessage || "Unable to query Zone01 piscine events");
  }

  let rawEvents: any[] = piscineEventsRes.data.event
    .filter(isRootPiscineEvent)
    .filter((ev: any) => !isExcludedPiscineEvent({ id: Number(ev.id), path: ev.path }));
  capabilities.accessibleEntities.push("event(type=piscine)");

  const extraById = new Map<number, any>();
  if (extraEventRes.data?.event) {
    capabilities.accessibleEntities.push("event(endAt,parentId)");
    for (const row of extraEventRes.data.event) {
      extraById.set(Number(row.id), row);
    }
  } else if (extraEventRes.errorMessage) {
    capabilities.restrictedEntities.push({
      entity: "event(endAt/parentId)",
      reason: extraEventRes.errorMessage,
    });
  }

  const cohortsById = new Map<number, string[]>();
  const cohortSource = cohortsByNameRes.data?.event || cohortsByLabelNameRes.data?.event;
  if (cohortSource) {
    capabilities.accessibleEntities.push("event.cohorts");
    for (const row of cohortSource) {
      const labels = Array.isArray(row.cohorts)
        ? row.cohorts
            .map((c: any) => c?.name ?? c?.labelName)
            .filter((v: unknown): v is string => typeof v === "string" && v.trim().length > 0)
        : [];
      if (labels.length > 0) {
        cohortsById.set(Number(row.id), Array.from(new Set(labels)));
      }
    }
  }

  // Resolve /oujda/module dynamically (fallback 41) and cache moduleUsers once across all editions
  const resolvedModuleEventId = resolveModuleEventId(
    cursusCountRes.data?.event,
    OUJDA_MODULE_EVENT_ID
  );

  let moduleEntry: SharedModuleLevelsEntry;
  if (resolvedModuleEventId === OUJDA_MODULE_EVENT_ID && allPiscineMetaRes.data?.moduleUsers) {
    moduleEntry = {
      tokenKey: getTokenCacheKey(),
      moduleEventId: resolvedModuleEventId,
      levelsByLogin: buildModuleLevelMap(allPiscineMetaRes.data.moduleUsers),
      memberLogins: buildModuleMembershipSet(allPiscineMetaRes.data.moduleUsers),
      fetchedAt: Date.now(),
    };
    sharedModuleLevelsCache = moduleEntry;
  } else {
    moduleEntry = await fetchModuleEventUsersOnce(resolvedModuleEventId, signal);
  }
  if (moduleEntry.memberLogins.size > 0) {
    capabilities.accessibleEntities.push(`event_user(module:${moduleEntry.moduleEventId})`);
  }

  const metaById = new Map<number, any>();
  if (allPiscineMetaRes.data?.piscines) {
    capabilities.accessibleEntities.push("event(startAt)");
    for (const row of allPiscineMetaRes.data.piscines) {
      metaById.set(Number(row.id), row);
    }
  }

  rawEvents = rawEvents
    .map((ev) => {
      const id = Number(ev.id);
      const extra = extraById.get(id);
      const meta = metaById.get(id);
      const cohortLabels = cohortsById.get(id) || [];
      return {
        ...ev,
        startAt: meta?.startAt ?? null,
        endAt: meta?.endAt ?? extra?.endAt ?? null,
        parentId: extra?.parentId ?? null,
        cohorts: cohortLabels.map((lbl) => ({ labelName: lbl })),
      };
    })
    .filter((ev) =>
      !isExcludedPiscineEvent({
        id: Number(ev.id),
        path: ev.path,
        startDate: ev.startAt,
        endDate: ev.endAt,
      })
    );

  // 2. Keep strictly root piscine events keyed by exact eventId (never fall back to path _ilike or sub-events)
  const regularCursusEvents = (cursusCountRes.data?.event ?? []).filter(isRegularCursusEvent);
  const effectiveRoots = rawEvents;
  const subEvents: any[] = [];

  const eventIds = Array.from(
    new Set(effectiveRoots.map((e) => Number(e.id)).filter((id) => Number.isInteger(id) && id > 0))
  );

  // 3. Fetch registrations, event_user rows, and exact aggregate counts concurrently
  const aliasFields =
    eventIds.length > 0 && eventIds.length <= 60
      ? eventIds
          .map(
            (id) =>
              `e_${id}: event_user_aggregate(where: { eventId: { _eq: ${id} } }) { aggregate { count } }`
          )
          .join("\n")
      : "";

  const [regRes, myEventUserRes, aggRes] = await Promise.all([
    eventIds.length > 0
      ? rawGqlRequest<{ registration: any[] }>(
          `
          query ProbeRegistrations($ids: [Int!]!) {
            registration(where: { eventId: { _in: $ids } }, limit: 500) {
              id
              eventId
              startAt
              endAt
              path
              createdAt
            }
          }
          `,
          { ids: eventIds },
          signal
        )
      : Promise.resolve({ data: null, errorMessage: null, isValidationOrPermissionError: false }),
    eventIds.length > 0
      ? rawGqlRequest<{ event_user: any[] }>(
          `
          query FetchPiscineEventUsers($ids: [Int!]!) {
            event_user(
              where: { eventId: { _in: $ids } }
            ) {
              eventId
              userLogin
              level
              createdAt
            }
          }
          `,
          { ids: eventIds },
          signal
        )
      : Promise.resolve({ data: { event_user: [] }, errorMessage: null, isValidationOrPermissionError: false }),
    aliasFields
      ? rawGqlRequest<Record<string, { aggregate?: { count?: number } }>>(
          `query CountPiscineParticipants {\n${aliasFields}\n}`,
          undefined,
          signal
        )
      : Promise.resolve({ data: null, errorMessage: null, isValidationOrPermissionError: false }),
  ]);

  if (regRes.data?.registration) {
    capabilities.registrationAccessible = true;
    capabilities.accessibleEntities.push("registration");
  } else if (regRes.errorMessage) {
    capabilities.restrictedEntities.push({ entity: "registration", reason: regRes.errorMessage });
  }

  // Build participant counts + current user enrollment from event_user
  const currentUser = getCurrentUserFromJwt();
  const participantSetByEvent = new Map<number, Set<string>>();
  const currentUserLevelByEvent = new Map<number, number>();

  if (myEventUserRes.data?.event_user) {
    capabilities.accessibleEntities.push("event_user");
    for (const row of myEventUserRes.data.event_user) {
      const evId = Number(row.eventId);
      const login = row.userLogin ? normalizePiscineLogin(row.userLogin) : "";
      if (!evId || !login) continue;
      if (!participantSetByEvent.has(evId)) {
        participantSetByEvent.set(evId, new Set());
      }
      participantSetByEvent.get(evId)!.add(login);
      if (currentUser.login && login === normalizePiscineLogin(currentUser.login)) {
        const lvl = parseVerifiedLevel(row.level);
        if (lvl !== null) {
          const prev = currentUserLevelByEvent.get(evId) ?? -1;
          if (lvl > prev) currentUserLevelByEvent.set(evId, lvl);
        }
      }
    }
  } else if (myEventUserRes.errorMessage) {
    capabilities.restrictedEntities.push({ entity: "event_user", reason: myEventUserRes.errorMessage });
  }

  const exactCountOverrides = new Map<number, number>();
  // Use concurrent event_user_aggregate counts in case any session has > 5000 rows
  if (aggRes.data) {
    capabilities.accessibleEntities.push("event_user_aggregate");
    for (const id of eventIds) {
      const cnt = aggRes.data[`e_${id}`]?.aggregate?.count;
      if (typeof cnt === "number" && cnt > (participantSetByEvent.get(id)?.size ?? 0)) {
        exactCountOverrides.set(id, cnt);
      }
    }
  }

  const regByEventId = new Map<number, { startAt: string | null; endAt: string | null }>();
  if (regRes.data?.registration) {
    for (const r of regRes.data.registration) {
      if (r.eventId) {
        regByEventId.set(Number(r.eventId), {
          startAt: r.startAt || null,
          endAt: r.endAt || null,
        });
      }
    }
  }

  // Map sub-events to their parent root event
  const subEventsByRootId = new Map<number, PiscineSubEvent[]>();
  for (const sub of subEvents) {
    let matchedRoot = sub.parentId
      ? effectiveRoots.find((r) => Number(r.id) === Number(sub.parentId))
      : undefined;

    if (!matchedRoot && sub.path) {
      matchedRoot = effectiveRoots.find(
        (r) => r.path && sub.path.startsWith(r.path + "/")
      );
    }

    if (matchedRoot) {
      const rootId = Number(matchedRoot.id);
      if (!subEventsByRootId.has(rootId)) subEventsByRootId.set(rootId, []);
      subEventsByRootId.get(rootId)!.push({
        id: Number(sub.id),
        path: sub.path || "",
        createdAt: sub.createdAt || null,
        endAt: sub.endAt || null,
        parentId: sub.parentId ? Number(sub.parentId) : null,
        objectId: sub.object?.id ? Number(sub.object.id) : null,
        name: sub.object?.name || sub.path?.split("/").pop() || `Event #${sub.id}`,
        type: sub.object?.type || "sub-event",
        attrs: parseAttrs(sub.object?.attrs),
      });
    }
  }

  // Build normalized PiscineSession list
  const sessions: PiscineSession[] = effectiveRoots.map((ev) => {
    const id = Number(ev.id);
    const attrs = parseAttrs(ev.object?.attrs);
    const rawName = ev.object?.name || ev.path?.split("/").filter(Boolean).pop() || `Piscine #${id}`;
    const tech = detectPiscineTech(rawName, ev.path || "", attrs);
    const reg = regByEventId.get(id);
    const startDate = ev.startAt || ev.createdAt || reg?.startAt || null;
    const endDate = ev.endAt || reg?.endAt || null;
    const { durationDays, durationLabel } = computeDuration(startDate, endDate);
    const cohorts: string[] = Array.isArray(ev.cohorts)
      ? Array.from(
          new Set(
            ev.cohorts
              .map((c: any) => c?.labelName)
              .filter((lbl: unknown): lbl is string => typeof lbl === "string" && lbl.trim().length > 0)
          )
        )
      : [];

    const countFromSet = participantSetByEvent.get(id)?.size ?? 0;
    const participantCount = exactCountOverrides.get(id) ?? countFromSet;
    const timeState = getEditionTimeState({ startDate, endDate });
    const sessionStatus: PiscineSession["status"] =
      timeState === "upcoming"
        ? "upcoming"
        : timeState === "in_progress"
        ? "active"
        : timeState === "completed"
        ? "completed"
        : inferSessionStatus(startDate, endDate);

    return {
      eventId: id,
      slug: tech.slug,
      name: rawName,
      techKey: tech.techKey,
      techLabel: tech.techLabel,
      path: ev.path || "",
      description: extractDescription(attrs),
      startDate,
      endDate,
      durationLabel,
      durationDays,
      participantCount,
      cohorts,
      objectId: ev.object?.id ? Number(ev.object.id) : null,
      objectType: ev.object?.type || null,
      attrs,
      registrationStart: reg?.startAt || null,
      registrationEnd: reg?.endAt || null,
      subEvents: subEventsByRootId.get(id) || [],
      status: sessionStatus,
      currentUserEnrolled: currentUserLevelByEvent.has(id),
      currentUserLevel: currentUserLevelByEvent.get(id) ?? null,
    };
  });

  // Sort sessions newest first (by startDate desc, tie-breaking by eventId desc)
  sessions.sort((a, b) => {
    const ta = a.startDate ? new Date(a.startDate).getTime() : 0;
    const tb = b.startDate ? new Date(b.startDate).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return b.eventId - a.eventId;
  });

  // Build serializable module levels and enrollment index for reuse across all editions
  const moduleLevelsByLogin: Record<string, number> = {};
  for (const [k, v] of moduleEntry.levelsByLogin.entries()) {
    moduleLevelsByLogin[k] = v;
  }
  const enrollmentsByEventId: Record<number, string[]> = {};
  for (const [evId, loginSet] of participantSetByEvent.entries()) {
    enrollmentsByEventId[evId] = Array.from(loginSet);
  }

  // Fetch lightweight snapshot lock/capture states in parallel and trigger opportunistic captures
  const snapshotStatesByEventId = await fetchSnapshotStates(eventIds, signal);
  const snapshotTriggerCandidates = sessions
    .filter((s) => s.status !== "upcoming" && !snapshotStatesByEventId[s.eventId]?.isLocked)
    .map((s) => s.eventId);
  triggerOpportunisticSnapshots(snapshotTriggerCandidates);

  // Precompute per-edition summary counts using the single shared module level map + retake/overlap checks
  const allEditionsSummary = sessions.map((s) => ({
    eventId: s.eventId,
    path: s.path,
    startDate: s.startDate,
    endDate: s.endDate,
  }));
  const editionStatusCounts: Record<number, PiscineStatusCounts & { retakes: number }> = {};

  // Fetch post-checkpoint gate levels only for editions configured in PISCINE_POST_CHECKPOINT_GATE_EXCEPTIONS
  const neededGateEventIds = Array.from(
    new Set(
      sessions
        .map((s) => findPostCheckpointGateException(s.eventId)?.gateEventId ?? null)
        .filter((id): id is number => id !== null)
    )
  );
  const gateLevelsByEvent = new Map<number, Map<string, number | null>>();
  if (neededGateEventIds.length > 0) {
    const gateEntries = await Promise.all(
      neededGateEventIds.map(async (gateEventId) => [
        gateEventId,
        await fetchGateEventLevels(gateEventId, signal),
      ] as const)
    );
    for (const [gateEventId, map] of gateEntries) {
      if (map) gateLevelsByEvent.set(gateEventId, map);
    }
  }

  for (const session of sessions) {
    const gateConfig = findPostCheckpointGateException(session.eventId);
    const gateMap = gateConfig ? gateLevelsByEvent.get(gateConfig.gateEventId) ?? null : null;
    const logins = participantSetByEvent.get(session.eventId) ?? new Set<string>();
    const counts: PiscineStatusCounts & { retakes: number } = {
      all: logins.size,
      passed: 0,
      failed: 0,
      in_progress: 0,
      upcoming: 0,
      review: 0,
      unknown: 0,
      retakes: 0,
    };
    const rule = findPiscinePassRule({
      eventId: session.eventId,
      path: session.path,
      moduleEventIdOverride: moduleEntry.moduleEventId,
    });
    const timeState = getEditionTimeState({
      startDate: session.startDate,
      endDate: session.endDate,
    });
    const isOverlapping = hasSignificantModuleOverlap(
      {
        eventId: session.eventId,
        path: session.path,
        startDate: session.startDate,
        endDate: session.endDate,
      },
      allEditionsSummary
    );
    const shouldCheckRetake =
      timeState === "completed" &&
      (rule?.detectRetakesByLaterEdition ?? (isModulePiscinePath(session.path) || isGoSelectionPath(session.path)));
    const moduleLevelsForCohort: Array<number | null> = [];
    for (const login of logins) {
      moduleLevelsForCohort.push(moduleEntry.levelsByLogin.get(login) ?? null);
    }
    const autoGap = !isOverlapping ? detectWidestGap(moduleLevelsForCohort) : null;
    const useAutoGapOnShiftedBaseline = Boolean(
      rule &&
        rule.mode === "moduleLevel" &&
        autoGap &&
        isBaselineShifted(moduleLevelsForCohort, rule)
    );

    for (const login of logins) {
      const moduleLevel = moduleEntry.levelsByLogin.get(login) ?? null;
      const hasModuleEntry = moduleEntry.memberLogins.has(login);
      const supersededByEventId = shouldCheckRetake
        ? findLaterAttemptEventId({
            login,
            currentEventId: session.eventId,
            currentPath: session.path,
            currentStartDate: session.startDate,
            allEditions: allEditionsSummary,
            enrollmentsByEventId: participantSetByEvent,
          })
        : null;
      if (supersededByEventId !== null) {
        counts.retakes += 1;
      }
      const res = resolvePiscineStatus({
        eventId: session.eventId,
        path: session.path,
        startDate: session.startDate,
        endDate: session.endDate,
        moduleLevel,
        hasModuleLevel: moduleLevel !== null,
        hasModuleEntry,
        moduleEventId: moduleEntry.moduleEventId,
        supersededByEventId,
        hasSignificantOverlap: isOverlapping,
        autoGap,
        useAutoGapOnShiftedBaseline,
        ...(gateMap
          ? {
              hasGateEntry: gateMap.has(login),
              gateLevel: gateMap.get(login) ?? null,
            }
          : {}),
      });
      if (res.status === "passed") counts.passed += 1;
      else if (res.status === "failed") counts.failed += 1;
      else if (res.status === "in_progress") counts.in_progress += 1;
      else if (res.status === "upcoming") counts.upcoming += 1;
      else if (res.status === "review") counts.review += 1;
      else counts.unknown += 1;
    }
    editionStatusCounts[session.eventId] = counts;
  }

  // Group sessions into Catalog items by slug; latestSession MUST exclude future "upcoming" editions
  const catalogMap = new Map<string, PiscineCatalogItem>();
  for (const session of sessions) {
    const existing = catalogMap.get(session.slug);
    if (!existing) {
      catalogMap.set(session.slug, {
        slug: session.slug,
        name: session.name,
        techKey: session.techKey,
        techLabel: session.techLabel,
        description: session.description,
        sessions: [session],
        latestSession: session,
        totalParticipantsAllSessions: session.participantCount,
        allCohorts: [...session.cohorts],
      });
    } else {
      existing.sessions.push(session);
      existing.totalParticipantsAllSessions += session.participantCount;
      if (!existing.description && session.description) {
        existing.description = session.description;
      }
      for (const c of session.cohorts) {
        if (!existing.allCohorts.includes(c)) existing.allCohorts.push(c);
      }
    }
  }

  for (const item of catalogMap.values()) {
    const nonUpcoming = item.sessions.find((s) => s.status !== "upcoming");
    if (nonUpcoming) {
      item.latestSession = nonUpcoming;
    }
  }

  const catalog = Array.from(catalogMap.values()).sort(
    (a, b) => b.totalParticipantsAllSessions - a.totalParticipantsAllSessions
  );

  return {
    catalog,
    allSessions: sessions,
    regularCursusCount: regularCursusEvents.length,
    capabilities,
    moduleEventId: moduleEntry.moduleEventId,
    moduleLevelsByLogin,
    moduleMemberLogins: Array.from(moduleEntry.memberLogins),
    enrollmentsByEventId,
    editionStatusCounts,
    snapshotStatesByEventId,
  };
}

// ── Step 3: Session Program + Leaderboard Loader ──────────────────────

export function buildValidationHint(attrs: Record<string, any> | null): string | null {
  if (!attrs) return null;
  const parts: string[] = [];
  if (typeof attrs.groupMin === "number" || typeof attrs.groupMax === "number") {
    const min = attrs.groupMin ?? 1;
    const max = attrs.groupMax ?? min;
    parts.push(min === max ? `Team: ${min}` : `Team: ${min}-${max}`);
  }
  if (typeof attrs.requiredAuditRatio === "number") {
    parts.push(`Min Audit Ratio: ${attrs.requiredAuditRatio}`);
  }
  if (typeof attrs.validations === "number") {
    parts.push(`Validations: ${attrs.validations}`);
  }
  if (typeof attrs.language === "string" && attrs.language) {
    parts.push(attrs.language.toUpperCase());
  }
  return parts.length > 0 ? parts.join(" • ") : null;
}

export interface SessionFetchFilters {
  session: PiscineSession;
  startDate?: string; // YYYY-MM-DD
  endDate?: string;   // YYYY-MM-DD
  cohort?: string;    // "All" or cohort label
  allSessions?: ReadonlyArray<PiscineSession>;
  moduleEventId?: number | null;
  moduleLevelsByLogin?: Readonly<Record<string, number>> | null;
  moduleMemberLogins?: ReadonlyArray<string> | null;
  enrollmentsByEventId?: Readonly<Record<number, ReadonlyArray<string>>> | null;
}

export async function fetchPiscineSessionDetails(
  filters: SessionFetchFilters,
  signal?: AbortSignal
): Promise<PiscineSessionDetails> {
  const { session, startDate, endDate, cohort } = filters;
  const eventId = Number(session?.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    throw new Error("Invalid piscine eventId.");
  }
  const currentUser = getCurrentUserFromJwt();

  const capabilities: SchemaCapabilityReport = {
    accessibleEntities: ["event", "event_user"],
    restrictedEntities: [],
    peerTransactionsAccessible: false,
    peerProgressAccessible: false,
    peerResultsAccessible: false,
    programHierarchyAccessible: false,
    availabilityAccessible: false,
    registrationAccessible: Boolean(session.registrationStart || session.registrationEnd),
    pathArchiveAccessible: false,
    peerLevelsAccessible: false,
    cachedOutcomesCount: 0,
    crossUserViews: [],
    selfOnlyViews: [],
  };

  // Date window bounds (ISO timestamptz)
  const sinceIso = startDate ? `${startDate}T00:00:00.000Z` : undefined;
  const untilIso = endDate ? `${endDate}T23:59:59.999Z` : undefined;

  // Build dynamic transaction where clause
  const txCreatedAtFilter: Record<string, string> = {};
  if (sinceIso) txCreatedAtFilter._gte = sinceIso;
  if (untilIso) txCreatedAtFilter._lte = untilIso;

  const txWhere: Record<string, any> = {
    eventId: { _eq: eventId },
    type: { _eq: "xp" },
  };
  if (Object.keys(txCreatedAtFilter).length > 0) {
    txWhere.createdAt = txCreatedAtFilter;
  }

  const preferredModuleEventId =
    filters.moduleEventId && Number.isInteger(filters.moduleEventId) && filters.moduleEventId > 0
      ? filters.moduleEventId
      : OUJDA_MODULE_EVENT_ID;
  const statusRule = findPiscinePassRule({
    eventId,
    path: session.path,
    moduleEventIdOverride: preferredModuleEventId,
  });
  const moduleEventId =
    statusRule?.mode === "piscineLevel"
      ? null
      : isModulePiscinePath(session.path) || isGoSelectionPath(session.path)
      ? statusRule?.sourceEventId ?? preferredModuleEventId
      : null;

  const providedModuleLevels =
    filters.moduleLevelsByLogin && Object.keys(filters.moduleLevelsByLogin).length > 0
      ? new Map<string, number>(
          Object.entries(filters.moduleLevelsByLogin).map(([k, v]) => [normalizePiscineLogin(k), v])
        )
      : null;
  const providedMemberLogins =
    filters.moduleMemberLogins && filters.moduleMemberLogins.length > 0
      ? new Set<string>(filters.moduleMemberLogins.map(normalizePiscineLogin))
      : providedModuleLevels
      ? new Set<string>(providedModuleLevels.keys())
      : null;

  // Run core parallel queries cleanly separated so optional schema differences never break core data
  const [
    participantsRes,
    moduleEntryRes,
    snapshotBundle,
    txRes,
    progressRes,
    resultRes,
    objectHierarchyRes,
    availabilityRes,
    objectTypeRes,
  ] = await Promise.all([
    // A. Session Participants (exact piscine eventId; cross-user readable on Hasura)
    rawGqlRequest<{ event_user: any[] }>(
      `
      query GetSessionParticipants($eventId: Int!) {
        event_user(
          where: { eventId: { _eq: $eventId } }
          order_by: { level: desc }
        ) {
          userLogin
          userName
          level
          userAuditRatio
          createdAt
          eventId
          publicUser {
            avatarUrl
            firstName
            lastName
          }
        }
      }
      `,
      { eventId },
      signal
    ),

    // A2. Reuse shared cached /oujda/module levels map (fetch once if not yet cached)
    moduleEventId
      ? providedModuleLevels && providedMemberLogins
        ? Promise.resolve({
            moduleEventId,
            levelsByLogin: providedModuleLevels,
            memberLogins: providedMemberLogins,
          })
        : fetchModuleEventUsersOnce(moduleEventId, signal)
      : Promise.resolve(null),

    // A3. Persisted Neon snapshot bundle (start / final / isLocked)
    fetchSnapshotBundle(eventId, signal),

    // B. Session XP Transactions (strictly scoped to eventId + optional date range)
    rawGqlRequest<{ transaction: any[] }>(
      `
      query GetSessionTransactions($where: transaction_bool_exp!) {
        transaction(
          where: $where
          order_by: { createdAt: asc }
          limit: 5000
        ) {
          id
          amount
          objectId
          userId
          path
          createdAt
          user { login }
          object { id name type }
        }
      }
      `,
      { where: txWhere },
      signal
    ),

    // C. Session Progress records (strictly scoped to eventId or session path)
    rawGqlRequest<{ progress: any[] }>(
      `
      query GetSessionProgress($eventId: Int!) {
        progress(
          where: { eventId: { _eq: $eventId } }
          order_by: { updatedAt: desc }
          limit: 5000
        ) {
          id
          userId
          userLogin
          objectId
          grade
          isDone
          path
          createdAt
          updatedAt
          object { id name type }
        }
      }
      `,
      { eventId },
      signal
    ),

    // D. Session Results (probe independently)
    rawGqlRequest<{ result: any[] }>(
      `
      query GetSessionResults($eventId: Int!) {
        result(
          where: { eventId: { _eq: $eventId } }
          order_by: { updatedAt: desc }
          limit: 5000
        ) {
          id
          objectId
          userId
          grade
          type
          path
          createdAt
          updatedAt
          user { login }
          object { id name type }
        }
      }
      `,
      { eventId },
      signal
    ),

    // E. Program Object Hierarchy (via root objectId children 3 levels deep)
    session.objectId
      ? rawGqlRequest<{ object: any[] }>(
          `
          query GetPiscineProgram($objectId: Int!) {
            object(where: { id: { _eq: $objectId } }) {
              id
              name
              type
              attrs
              children(order_by: { index: asc }) {
                index
                attrs
                child {
                  id
                  name
                  type
                  attrs
                  children(order_by: { index: asc }) {
                    index
                    attrs
                    child {
                      id
                      name
                      type
                      attrs
                      children(order_by: { index: asc }) {
                        index
                        attrs
                        child {
                          id
                          name
                          type
                          attrs
                        }
                      }
                    }
                  }
                }
              }
            }
          }
          `,
          { objectId: session.objectId },
          signal
        )
      : Promise.resolve({ data: null, errorMessage: null, isValidationOrPermissionError: false }),

    // F. Object Availability probe
    rawGqlRequest<{ object_availability: any[] }>(
      `
      query ProbeObjectAvailability($eventId: Int!) {
        object_availability(where: { eventId: { _eq: $eventId } }, limit: 1000) {
          objectId
          availableAt
          endAt
        }
      }
      `,
      { eventId },
      signal
    ),

    // G. Object Types probe
    rawGqlRequest<{ object_type: any[] }>(
      `
      query ProbeObjectTypes {
        object_type(limit: 50) {
          type
        }
      }
      `,
      undefined,
      signal
    ),
  ]);

  if (participantsRes.errorMessage && !participantsRes.data) {
    throw new Error(participantsRes.errorMessage);
  }

  // Fallback for object.children without relation attrs or object_child table directly
  let rootObjectData: any = objectHierarchyRes.data?.object?.[0] ?? null;
  if (!rootObjectData && session.objectId) {
    const noRelAttrsRes = await rawGqlRequest<{ object: any[] }>(
      `
      query GetPiscineProgramNoRelAttrs($objectId: Int!) {
        object(where: { id: { _eq: $objectId } }) {
          id
          name
          type
          attrs
          children(order_by: { index: asc }) {
            index
            child {
              id
              name
              type
              attrs
              children(order_by: { index: asc }) {
                index
                child {
                  id
                  name
                  type
                  attrs
                  children(order_by: { index: asc }) {
                    index
                    child {
                      id
                      name
                      type
                      attrs
                    }
                  }
                }
              }
            }
          }
        }
      }
      `,
      { objectId: session.objectId },
      signal
    );
    if (noRelAttrsRes.data?.object?.[0]) {
      rootObjectData = noRelAttrsRes.data.object[0];
      capabilities.accessibleEntities.push("object.children");
    }
  }

  if (!rootObjectData && session.objectId) {
    const childTableRes = await rawGqlRequest<{ object_child: any[] }>(
      `
      query ProbeObjectChild($parentId: Int!) {
        object_child(where: { parentId: { _eq: $parentId } }, order_by: { index: asc }) {
          index
          child {
            id
            name
            type
            attrs
          }
        }
      }
      `,
      { parentId: session.objectId },
      signal
    );
    if (childTableRes.data?.object_child) {
      rootObjectData = {
        id: session.objectId,
        name: session.name,
        type: session.objectType || "piscine",
        attrs: session.attrs,
        children: childTableRes.data.object_child,
      };
      capabilities.accessibleEntities.push("object_child");
    } else if (objectHierarchyRes.errorMessage) {
      capabilities.restrictedEntities.push({
        entity: "object.children",
        reason: objectHierarchyRes.errorMessage,
      });
    }
  } else if (rootObjectData && !capabilities.accessibleEntities.includes("object.children")) {
    capabilities.programHierarchyAccessible = true;
    capabilities.accessibleEntities.push("object.children");
  }

  if (objectTypeRes.data?.object_type) {
    capabilities.accessibleEntities.push("object_type");
  } else if (objectTypeRes.errorMessage) {
    capabilities.restrictedEntities.push({ entity: "object_type", reason: objectTypeRes.errorMessage });
  }

  const availabilityByObjectId = new Map<number, { from: string | null; to: string | null }>();
  if (availabilityRes.data?.object_availability) {
    capabilities.availabilityAccessible = true;
    capabilities.accessibleEntities.push("object_availability");
    for (const av of availabilityRes.data.object_availability) {
      if (av.objectId) {
        availabilityByObjectId.set(Number(av.objectId), {
          from: av.availableAt || null,
          to: av.endAt || null,
        });
      }
    }
  } else if (availabilityRes.errorMessage) {
    capabilities.restrictedEntities.push({
      entity: "object_availability",
      reason: availabilityRes.errorMessage,
    });
  }

  // Fallback for progress if progress.eventId isn't filterable: filter by path prefix
  let rawProgress: any[] = progressRes.data?.progress ?? [];
  if (!progressRes.data && progressRes.errorMessage && session.path) {
    const fallbackProg = await rawGqlRequest<{ progress: any[] }>(
      `
      query GetSessionProgressByPath($pathPrefix: String!) {
        progress(
          where: { path: { _ilike: $pathPrefix } }
          order_by: { updatedAt: desc }
          limit: 5000
        ) {
          id
          userId
          userLogin
          objectId
          grade
          isDone
          path
          createdAt
          updatedAt
          object { id name type }
        }
      }
      `,
      { pathPrefix: `${session.path}%` },
      signal
    );
    if (fallbackProg.data?.progress) {
      rawProgress = fallbackProg.data.progress;
      capabilities.accessibleEntities.push("progress(by path)");
    } else {
      capabilities.restrictedEntities.push({
        entity: "progress",
        reason: fallbackProg.errorMessage || progressRes.errorMessage,
      });
    }
  } else if (progressRes.data) {
    capabilities.accessibleEntities.push("progress");
  }

  // Filter progress by date range if requested
  if (sinceIso || untilIso) {
    const minMs = sinceIso ? new Date(sinceIso).getTime() : -Infinity;
    const maxMs = untilIso ? new Date(untilIso).getTime() : Infinity;
    rawProgress = rawProgress.filter((p) => {
      const ts = new Date(p.updatedAt || p.createdAt || 0).getTime();
      return !Number.isNaN(ts) && ts >= minMs && ts <= maxMs;
    });
  }

  // Fallback for transaction if user { login } is restricted
  let rawTransactions: any[] = txRes.data?.transaction ?? [];
  if (!txRes.data && txRes.errorMessage) {
    const fallbackTx = await rawGqlRequest<{ transaction: any[] }>(
      `
      query GetSessionTransactionsMinimal($where: transaction_bool_exp!) {
        transaction(where: $where, order_by: { createdAt: asc }, limit: 5000) {
          id
          amount
          objectId
          userId
          path
          createdAt
          object { id name type }
        }
      }
      `,
      { where: txWhere },
      signal
    );
    if (fallbackTx.data?.transaction) {
      rawTransactions = fallbackTx.data.transaction;
      capabilities.accessibleEntities.push("transaction(self)");
    } else {
      capabilities.restrictedEntities.push({
        entity: "transaction",
        reason: fallbackTx.errorMessage || txRes.errorMessage,
      });
    }
  } else if (txRes.data) {
    capabilities.accessibleEntities.push("transaction");
  }

  let rawResults: any[] = resultRes.data?.result ?? [];
  if (resultRes.data?.result) {
    capabilities.accessibleEntities.push("result");
    if (sinceIso || untilIso) {
      const minMs = sinceIso ? new Date(sinceIso).getTime() : -Infinity;
      const maxMs = untilIso ? new Date(untilIso).getTime() : Infinity;
      rawResults = rawResults.filter((r) => {
        const ts = new Date(r.updatedAt || r.createdAt || 0).getTime();
        return !Number.isNaN(ts) && ts >= minMs && ts <= maxMs;
      });
    }
  } else if (resultRes.errorMessage) {
    capabilities.restrictedEntities.push({ entity: "result", reason: resultRes.errorMessage });
  }

  // Deduplicate transactions by id
  const uniqueTxMap = new Map<number, any>();
  for (const tx of rawTransactions) {
    if (tx.id !== undefined) uniqueTxMap.set(Number(tx.id), tx);
  }
  const uniqueTxs = Array.from(uniqueTxMap.values());

  // Determine whether transactions/progress/results return peer rows or only self (Hasura RLS)
  const txLogins = new Set<string>();
  const txUserIds = new Set<number>();
  for (const tx of uniqueTxs) {
    if (tx.user?.login) txLogins.add(tx.user.login.toLowerCase());
    if (typeof tx.userId === "number") txUserIds.add(tx.userId);
  }
  capabilities.peerTransactionsAccessible =
    txLogins.size > 1 ||
    txUserIds.size > 1 ||
    (currentUser.login !== null && txLogins.size === 1 && !txLogins.has(currentUser.login.toLowerCase()));

  const progLogins = new Set<string>();
  const progUserIds = new Set<number>();
  for (const p of rawProgress) {
    if (p.userLogin) progLogins.add(p.userLogin.toLowerCase());
    if (typeof p.userId === "number") progUserIds.add(p.userId);
  }
  capabilities.peerProgressAccessible =
    progLogins.size > 1 ||
    progUserIds.size > 1 ||
    (currentUser.login !== null && progLogins.size === 1 && !progLogins.has(currentUser.login.toLowerCase()));

  const resUserIds = new Set<number>();
  for (const r of rawResults) {
    if (typeof r.userId === "number") resUserIds.add(r.userId);
  }
  capabilities.peerResultsAccessible = resUserIds.size > 1;

  // Build current user's personal object progress & XP map (works even under Hasura RLS!)
  const myProgressByObjectId = new Map<
    number,
    { bestGrade: number | null; isDone: boolean; attempts: number; lastActivity: string | null }
  >();
  const myProgressByPath = new Map<
    string,
    { bestGrade: number | null; isDone: boolean; attempts: number; lastActivity: string | null }
  >();

  const recordUserProgressItem = (
    item: any,
    gradeVal: number | null,
    isDoneVal: boolean,
    ts: string | null
  ) => {
    const objId = item.objectId ? Number(item.objectId) : item.object?.id ? Number(item.object.id) : null;
    const itemPath = item.path ? String(item.path).toLowerCase() : null;
    const updateEntry = (
      existing: { bestGrade: number | null; isDone: boolean; attempts: number; lastActivity: string | null } | undefined
    ) => {
      const nextBest =
        gradeVal === null
          ? existing?.bestGrade ?? null
          : existing?.bestGrade === null || existing?.bestGrade === undefined
          ? gradeVal
          : Math.max(existing.bestGrade, gradeVal);
      const nextTs =
        ts && (!existing?.lastActivity || new Date(ts).getTime() > new Date(existing.lastActivity).getTime())
          ? ts
          : existing?.lastActivity ?? null;
      return {
        bestGrade: nextBest,
        isDone: Boolean(existing?.isDone || isDoneVal),
        attempts: (existing?.attempts ?? 0) + 1,
        lastActivity: nextTs,
      };
    };
    if (objId) myProgressByObjectId.set(objId, updateEntry(myProgressByObjectId.get(objId)));
    if (itemPath) myProgressByPath.set(itemPath, updateEntry(myProgressByPath.get(itemPath)));
  };

  for (const p of rawProgress) {
    const loginMatch =
      !currentUser.login ||
      !p.userLogin ||
      p.userLogin.toLowerCase() === currentUser.login.toLowerCase();
    const idMatch = !currentUser.id || !p.userId || Number(p.userId) === currentUser.id;
    if (loginMatch && idMatch) {
      const grade = p.grade !== null && p.grade !== undefined ? Number(p.grade) : null;
      recordUserProgressItem(p, grade, Boolean(p.isDone), p.updatedAt || p.createdAt || null);
    }
  }

  for (const r of rawResults) {
    const loginMatch =
      !currentUser.login ||
      !r.user?.login ||
      r.user.login.toLowerCase() === currentUser.login.toLowerCase();
    const idMatch = !currentUser.id || !r.userId || Number(r.userId) === currentUser.id;
    if (loginMatch && idMatch && !myProgressByObjectId.has(Number(r.objectId))) {
      const grade = r.grade !== null && r.grade !== undefined ? Number(r.grade) : null;
      recordUserProgressItem(r, grade, grade !== null && grade >= 1, r.updatedAt || r.createdAt || null);
    }
  }

  const myXpByObjectId = new Map<number, number>();
  for (const tx of uniqueTxs) {
    const loginMatch =
      !currentUser.login ||
      !tx.user?.login ||
      tx.user.login.toLowerCase() === currentUser.login.toLowerCase();
    const idMatch = !currentUser.id || !tx.userId || Number(tx.userId) === currentUser.id;
    if (loginMatch && idMatch && tx.objectId && tx.amount > 0) {
      const objId = Number(tx.objectId);
      myXpByObjectId.set(objId, (myXpByObjectId.get(objId) ?? 0) + Number(tx.amount));
    }
  }

  // ── Build Program Hierarchy from Real GraphQL Object Tree ───────────
  const programTypeCounts: Record<string, number> = {};
  let programFlatCount = 0;

  const transformObjectTree = (
    node: any,
    index: number,
    parentPath: string,
    relationAttrs: Record<string, any> | null = null
  ): PiscineProgramNode => {
    const objId = Number(node.id);
    const attrs = parseAttrs(node.attrs);
    const name = String(node.name || `Item #${objId}`);
    const type = String(node.type || "item").toLowerCase();
    const nodePath = `${parentPath}/${name.toLowerCase().replace(/\s+/g, "-")}`;

    const rawChildren = Array.isArray(node.children) ? node.children : [];
    const childNodes: PiscineProgramNode[] = rawChildren
      .filter((rel: any) => rel && rel.child)
      .sort((a: any, b: any) => (Number(a.index) || 0) - (Number(b.index) || 0))
      .map((rel: any, idx: number) => {
        const parsedIndex =
          rel.index !== null && rel.index !== undefined && Number.isFinite(Number(rel.index))
            ? Number(rel.index)
            : idx;
        return transformObjectTree(rel.child, parsedIndex, nodePath, parseAttrs(rel.attrs));
      });

    const availability = availabilityByObjectId.get(objId);
    const prog = myProgressByObjectId.get(objId) || myProgressByPath.get(nodePath.toLowerCase());

    let userStatus: PiscineProgramNode["userStatus"] = "not_attempted";
    if (!prog) {
      userStatus = capabilities.restrictedEntities.some((e) => e.entity === "progress")
        ? "unknown"
        : "not_attempted";
    } else if (prog.bestGrade !== null && prog.bestGrade >= 1) {
      userStatus = "validated";
    } else if (prog.isDone) {
      userStatus = "failed";
    } else {
      userStatus = "in_progress";
    }

    if (objId !== session.objectId) {
      programFlatCount += 1;
      programTypeCounts[type] = (programTypeCounts[type] ?? 0) + 1;
    }

    return {
      id: objId,
      key: `${objId}-${index}`,
      name,
      type,
      index,
      path: nodePath,
      description: extractDescription(attrs),
      attrs,
      relationAttrs,
      validationHint: buildValidationHint(attrs),
      availabilityFrom: availability?.from ?? null,
      availabilityTo: availability?.to ?? null,
      xpAmount: myXpByObjectId.get(objId) ?? (typeof attrs?.xp === "number" ? attrs.xp : null),
      userStatus,
      userGrade: prog?.bestGrade ?? null,
      userAttempts: prog?.attempts ?? 0,
      userLastActivity: prog?.lastActivity ?? null,
      children: childNodes,
    };
  };

  let programRoots: PiscineProgramNode[] = [];
  if (rootObjectData) {
    const builtRoot = transformObjectTree(rootObjectData, 0, session.path || "");
    programRoots = builtRoot.children.length > 0 ? builtRoot.children : [builtRoot];
    if (programRoots.length > 0) {
      capabilities.programHierarchyAccessible = true;
    }
  } else if (session.subEvents.length > 0) {
    // Fallback to real discovered sub-events for this session
    programRoots = session.subEvents.map((se, idx) => {
      programFlatCount += 1;
      const t = se.type.toLowerCase();
      programTypeCounts[t] = (programTypeCounts[t] ?? 0) + 1;
      const prog = se.objectId ? myProgressByObjectId.get(se.objectId) : undefined;
      return {
        id: se.objectId ?? se.id,
        key: `sub-${se.id}`,
        name: se.name,
        type: t,
        index: idx,
        path: se.path,
        description: extractDescription(se.attrs),
        attrs: se.attrs,
        relationAttrs: null,
        validationHint: buildValidationHint(se.attrs),
        availabilityFrom: se.createdAt,
        availabilityTo: se.endAt,
        xpAmount: se.objectId ? myXpByObjectId.get(se.objectId) ?? null : null,
        userStatus: prog
          ? prog.bestGrade !== null && prog.bestGrade >= 1
            ? "validated"
            : prog.isDone
            ? "failed"
            : "in_progress"
          : "not_attempted",
        userGrade: prog?.bestGrade ?? null,
        userAttempts: prog?.attempts ?? 0,
        userLastActivity: prog?.lastActivity ?? null,
        children: [],
      };
    });
  }

  // ── Build Per-User Session Aggregations (Transactions + Progress) ───
  const xpByLogin = new Map<string, { totalXp: number; lastTxAt: string | null }>();
  for (const tx of uniqueTxs) {
    const login =
      tx.user?.login?.toLowerCase() ||
      (currentUser.id && tx.userId === currentUser.id && currentUser.login ? currentUser.login.toLowerCase() : null);
    if (!login || Number(tx.amount) <= 0) continue;
    const prev = xpByLogin.get(login) || { totalXp: 0, lastTxAt: null };
    const ts = tx.createdAt || null;
    const nextTs =
      ts && (!prev.lastTxAt || new Date(ts).getTime() > new Date(prev.lastTxAt).getTime()) ? ts : prev.lastTxAt;
    xpByLogin.set(login, {
      totalXp: prev.totalXp + Number(tx.amount),
      lastTxAt: nextTs,
    });
  }

  // Deduplicate progress/results per user per object
  const progressByLogin = new Map<
    string,
    Map<string, { type: string; bestGrade: number; isDone: boolean; lastAt: string | null }>
  >();

  const registerStudentProgress = (login: string, item: any, bestGrade: number, isDone: boolean) => {
    const objKey = String(item.objectId || item.object?.id || item.path || item.id);
    const objType = String(item.object?.type || item.type || "exercise").toLowerCase();
    const ts = item.updatedAt || item.createdAt || null;
    if (!progressByLogin.has(login)) progressByLogin.set(login, new Map());
    const userMap = progressByLogin.get(login)!;
    const prev = userMap.get(objKey);
    const nextGrade = prev ? Math.max(prev.bestGrade, bestGrade) : bestGrade;
    const nextTs =
      ts && (!prev?.lastAt || new Date(ts).getTime() > new Date(prev.lastAt).getTime()) ? ts : prev?.lastAt ?? null;
    userMap.set(objKey, {
      type: prev?.type || objType,
      bestGrade: nextGrade,
      isDone: Boolean(prev?.isDone || isDone),
      lastAt: nextTs,
    });
  };

  for (const p of rawProgress) {
    const login =
      p.userLogin?.toLowerCase() ||
      (currentUser.id && p.userId === currentUser.id && currentUser.login ? currentUser.login.toLowerCase() : null);
    if (!login) continue;
    registerStudentProgress(login, p, Number(p.grade) || 0, Boolean(p.isDone));
  }

  for (const r of rawResults) {
    const login =
      r.user?.login?.toLowerCase() ||
      (currentUser.id && r.userId === currentUser.id && currentUser.login ? currentUser.login.toLowerCase() : null);
    if (!login) continue;
    const g = r.grade !== null && r.grade !== undefined ? Number(r.grade) : null;
    registerStudentProgress(login, r, g ?? 0, (g ?? 0) >= 1);
  }

  // Fallback to exact confirmed PiscineWithModuleLevels / PiscineStudents query if enriched publicUser fields ever fail
  let rawParticipants: any[] = participantsRes.data?.event_user ?? [];
  let moduleLevelByLogin: Map<string, number> = moduleEntryRes?.levelsByLogin
    ? new Map(moduleEntryRes.levelsByLogin)
    : new Map();
  let moduleMemberSet: Set<string> = moduleEntryRes?.memberLogins
    ? new Set(moduleEntryRes.memberLogins)
    : new Set(moduleLevelByLogin.keys());

  if (!participantsRes.data?.event_user && participantsRes.errorMessage) {
    if (moduleEventId && moduleMemberSet.size === 0) {
      const leanRes = await rawGqlRequest<{ piscineUsers: any[]; moduleUsers: any[] }>(
        `
        query PiscineWithModuleLevels($piscineEventId: Int!, $moduleEventId: Int!) {
          piscineUsers: event_user(
            where: { eventId: { _eq: $piscineEventId } }
            order_by: { level: desc }
          ) {
            userLogin
            level
            eventId
          }
          moduleUsers: event_user(
            where: { eventId: { _eq: $moduleEventId } }
          ) {
            userLogin
            level
          }
        }
        `,
        { piscineEventId: eventId, moduleEventId },
        signal
      );
      if (leanRes.data?.piscineUsers) {
        rawParticipants = leanRes.data.piscineUsers;
        capabilities.accessibleEntities.push("event_user(lean)");
      }
      if (leanRes.data?.moduleUsers) {
        moduleLevelByLogin = buildModuleLevelMap(leanRes.data.moduleUsers);
        moduleMemberSet = buildModuleMembershipSet(leanRes.data.moduleUsers);
        if (moduleMemberSet.size > 0) {
          sharedModuleLevelsCache = {
            tokenKey: getTokenCacheKey(),
            moduleEventId,
            levelsByLogin: moduleLevelByLogin,
            memberLogins: moduleMemberSet,
            fetchedAt: Date.now(),
          };
        }
      }
    } else {
      const leanRes = await rawGqlRequest<{ event_user: any[] }>(
        `
        query PiscineStudents($eventId: Int!) {
          event_user(
            where: { eventId: { _eq: $eventId } }
            order_by: { level: desc }
          ) {
            userLogin
            level
            eventId
          }
        }
        `,
        { eventId },
        signal
      );
      if (leanRes.data?.event_user) {
        rawParticipants = leanRes.data.event_user;
        capabilities.accessibleEntities.push("event_user(lean)");
      }
    }
  }

  if (moduleEventId && moduleLevelByLogin.size > 0) {
    capabilities.accessibleEntities.push(`event_user(module:${moduleEventId})`);
  }

  // Deduplicate session participants strictly for this exact eventId (never coerce null/missing levels to 0)
  const participantMap = new Map<
    string,
    {
      login: string;
      userName: string;
      firstName: string;
      lastName: string;
      avatarUrl: string | null;
      level: number | null;
      auditRatio: number;
      joinedAt: string | null;
    }
  >();

  for (const eu of rawParticipants) {
    if (!eu.userLogin) continue;
    if (eu.eventId !== undefined && eu.eventId !== null && Number(eu.eventId) !== eventId) {
      continue;
    }
    const key = eu.userLogin.toLowerCase();
    const existing = participantMap.get(key);
    const parsedLvl = parseVerifiedLevel(eu.level);
    const ratio = Number(eu.userAuditRatio) || 0;
    const shouldReplace =
      !existing ||
      (parsedLvl !== null && (existing.level === null || parsedLvl > existing.level));
    if (shouldReplace) {
      participantMap.set(key, {
        login: eu.userLogin,
        userName: eu.userName || existing?.userName || "",
        firstName: eu.publicUser?.firstName || existing?.firstName || "",
        lastName: eu.publicUser?.lastName || existing?.lastName || "",
        avatarUrl: normalizeAvatarUrl(eu.publicUser?.avatarUrl, eu.userLogin) || existing?.avatarUrl || null,
        level: parsedLvl ?? existing?.level ?? null,
        auditRatio: ratio || existing?.auditRatio || 0,
        joinedAt: eu.createdAt || existing?.joinedAt || null,
      });
    }
  }

  // event_user is confirmed cross-user readable on Zone01 Oujda Hasura with exact eventId filtering
  const meKeyLower = currentUser.login ? currentUser.login.toLowerCase() : null;
  const peerRows = Array.from(participantMap.values()).filter(
    (p) => !meKeyLower || p.login.toLowerCase() !== meKeyLower
  );
  const peersWithNonNullLevel = peerRows.filter((p) => p.level !== null);
  const eventUserPeerLevelsAccessible =
    peerRows.length === 0 ? true : peersWithNonNullLevel.length > 0;

  const crossUserViews: string[] = [];
  const selfOnlyViews: string[] = [];
  if (eventUserPeerLevelsAccessible) {
    crossUserViews.push("event_user(level)");
  } else if (peerRows.length > 0) {
    selfOnlyViews.push("event_user(level)");
  }
  if (capabilities.peerTransactionsAccessible) crossUserViews.push("transaction");
  else if (uniqueTxs.length > 0) selfOnlyViews.push("transaction");
  if (capabilities.peerProgressAccessible) crossUserViews.push("progress");
  else if (rawProgress.length > 0) selfOnlyViews.push("progress");
  if (capabilities.peerResultsAccessible) crossUserViews.push("result");
  else if (rawResults.length > 0) selfOnlyViews.push("result");

  capabilities.peerLevelsAccessible = eventUserPeerLevelsAccessible;
  capabilities.crossUserViews = crossUserViews;
  capabilities.selfOnlyViews = selfOnlyViews;
  capabilities.cachedOutcomesCount = 0;

  // Trigger opportunistic snapshot capture in background if edition has started and is not locked
  const snapshotState = snapshotBundle?.state ?? null;
  const isSnapshotLocked = Boolean(snapshotState?.isLocked);
  const sessionTimeState = getEditionTimeState({
    startDate: session.startDate,
    endDate: session.endDate,
  });
  if (sessionTimeState !== "upcoming" && !isSnapshotLocked) {
    triggerOpportunisticSnapshots([eventId]);
  }

  const allEditionsForChecks = filters.allSessions ?? [];
  const hasOverlap = hasSignificantModuleOverlap(
    {
      eventId,
      path: session.path,
      startDate: session.startDate,
      endDate: session.endDate,
    },
    allEditionsForChecks
  );
  const startByLogin = snapshotBundle?.startByLogin ?? {};
  const finalByLogin = snapshotBundle?.finalByLogin ?? {};

  const cohortDeltas: Array<number | null> = [];
  const cohortLevelsForGap: Array<number | null> = [];
  const preferredGapMode =
    statusRule?.mode ?? (hasOverlap ? "piscineLevel" : "moduleLevel");
  const gapUsesModuleLevel = preferredGapMode === "moduleLevel";

  for (const p of participantMap.values()) {
    const key = normalizePiscineLogin(p.login);
    const startSnap = startByLogin[key] ?? null;
    const finalSnap = finalByLogin[key] ?? null;
    cohortDeltas.push(computeModuleDelta(startSnap, finalSnap));
    const effectiveGapLvl = gapUsesModuleLevel
      ? isSnapshotLocked && finalSnap
        ? parseVerifiedLevel(finalSnap.moduleLevel)
        : moduleEventId
        ? moduleLevelByLogin.get(key) ?? null
        : null
      : isSnapshotLocked && finalSnap
      ? parseVerifiedLevel(finalSnap.piscineLevel)
      : p.level;
    cohortLevelsForGap.push(effectiveGapLvl);
  }

  const deltaGap = !hasOverlap ? detectWidestGap(cohortDeltas, { minGapWidth: 2 }) : null;
  const autoGap = detectWidestGap(cohortLevelsForGap, { minGapWidth: 2 });
  const useAutoGapOnShiftedBaseline = Boolean(
    statusRule &&
      statusRule.mode !== "moduleMembership" &&
      autoGap &&
      isBaselineShifted(cohortLevelsForGap, statusRule)
  );
  const shouldCheckRetake =
    sessionTimeState === "completed" &&
    (statusRule?.detectRetakesByLaterEdition ??
      (isModulePiscinePath(session.path) || isGoSelectionPath(session.path)));

  const gateConfig = findPostCheckpointGateException(eventId);
  const gateLevelsMap = gateConfig
    ? await fetchGateEventLevels(gateConfig.gateEventId, signal)
    : null;

  // Format participant rows with strict session-scoped metrics and safe null-aware status resolution
  let hasAnyModuleDelta = false;
  const methodCounts = new Map<PiscineResolutionMethod, number>();

  let participants: PiscineParticipantRow[] = Array.from(participantMap.values()).map((p) => {
    const key = p.login.toLowerCase();
    const isMe = Boolean(currentUser.login && key === currentUser.login.toLowerCase());
    const canSeeXp = capabilities.peerTransactionsAccessible || (isMe && xpByLogin.has(key));
    const canSeeProgress = capabilities.peerProgressAccessible || (isMe && progressByLogin.has(key));

    const xpEntry = canSeeXp ? xpByLogin.get(key) : undefined;
    const progMap = canSeeProgress ? progressByLogin.get(key) : undefined;

    let validatedExercises: number | null = canSeeProgress ? 0 : null;
    let completedProjects: number | null = canSeeProgress ? 0 : null;
    let latestProgAt: string | null = null;

    if (progMap) {
      let exCount = 0;
      let projCount = 0;
      for (const item of progMap.values()) {
        if (item.lastAt && (!latestProgAt || new Date(item.lastAt).getTime() > new Date(latestProgAt).getTime())) {
          latestProgAt = item.lastAt;
        }
        if (item.bestGrade >= 0.999) {
          if (item.type === "project" || item.type === "raid") {
            projCount += 1;
          } else {
            exCount += 1;
          }
        }
      }
      validatedExercises = exCount;
      completedProjects = projCount;
    }

    const totalValidated =
      validatedExercises !== null && completedProjects !== null
        ? validatedExercises + completedProjects
        : null;
    const completionPercent =
      totalValidated !== null && programFlatCount > 0
        ? Math.min(100, Math.round((totalValidated / programFlatCount) * 100))
        : null;

    const lastActivity =
      [xpEntry?.lastTxAt, latestProgAt, p.joinedAt]
        .filter((d): d is string => Boolean(d))
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;

    const fullName = [p.firstName, p.lastName].filter(Boolean).join(" ") || p.userName || p.login;
    const joinedCohort =
      session.cohorts.length === 1
        ? session.cohorts[0]
        : p.joinedAt
        ? new Date(p.joinedAt).toLocaleDateString(undefined, { month: "short", year: "numeric" })
        : null;

    const normalizedLogin = normalizePiscineLogin(p.login);
    const startSnap = startByLogin[normalizedLogin] ?? null;
    const finalSnap = finalByLogin[normalizedLogin] ?? null;
    const moduleDelta = !hasOverlap ? computeModuleDelta(startSnap, finalSnap) : null;
    if (moduleDelta !== null) hasAnyModuleDelta = true;

    const displayPiscineLevel =
      isSnapshotLocked && finalSnap?.piscineLevel !== undefined && finalSnap?.piscineLevel !== null
        ? finalSnap.piscineLevel
        : p.level;
    const hasDisplayLevel = displayPiscineLevel !== null;

    const hasModuleEntry = moduleEventId ? moduleMemberSet.has(normalizedLogin) : false;
    const liveModuleLevel = moduleEventId ? moduleLevelByLogin.get(normalizedLogin) ?? null : null;
    const displayModuleLevel =
      isSnapshotLocked && finalSnap?.moduleLevel !== undefined
        ? finalSnap.moduleLevel
        : liveModuleLevel;
    const hasDisplayModuleLevel = displayModuleLevel !== null;

    const supersededByEventId =
      shouldCheckRetake && filters.allSessions && filters.enrollmentsByEventId
        ? findLaterAttemptEventId({
            login: normalizedLogin,
            currentEventId: eventId,
            currentPath: session.path,
            currentStartDate: session.startDate,
            allEditions: filters.allSessions,
            enrollmentsByEventId: filters.enrollmentsByEventId,
          })
        : null;

    const piscineStatus = resolvePiscineStatus({
      eventId,
      path: session.path,
      startDate: session.startDate,
      endDate: session.endDate,
      level: p.level,
      hasLevel: p.level !== null,
      moduleLevel: liveModuleLevel,
      hasModuleLevel: liveModuleLevel !== null,
      hasModuleEntry,
      moduleEventId: moduleEventId ?? undefined,
      supersededByEventId,
      startSnapshot: startSnap,
      finalSnapshot: finalSnap,
      isSnapshotLocked,
      hasSignificantOverlap: hasOverlap,
      deltaGap,
      autoGap,
      useAutoGapOnShiftedBaseline,
      ...(gateLevelsMap
        ? {
            hasGateEntry: gateLevelsMap.has(normalizedLogin),
            gateLevel: gateLevelsMap.get(normalizedLogin) ?? null,
          }
        : {}),
    });

    if (piscineStatus.method && piscineStatus.method !== "retake") {
      methodCounts.set(piscineStatus.method, (methodCounts.get(piscineStatus.method) ?? 0) + 1);
    }

    return {
      login: p.login,
      userId: isMe ? currentUser.id : null,
      userName: p.userName,
      firstName: p.firstName,
      lastName: p.lastName,
      fullName,
      avatarUrl: p.avatarUrl,
      level: displayPiscineLevel,
      hasLevel: hasDisplayLevel,
      moduleLevel: hasDisplayModuleLevel ? displayModuleLevel : null,
      startModuleLevel: startSnap?.moduleLevel ?? null,
      moduleDelta,
      moduleEventId,
      retakeEventId: supersededByEventId,
      auditRatio: p.auditRatio,
      joinedAt: p.joinedAt,
      cohort: joinedCohort,
      sessionXp: canSeeXp ? xpEntry?.totalXp ?? 0 : null,
      validatedExercises,
      completedProjects,
      totalValidatedItems: totalValidated,
      completionPercent,
      lastActivity,
      rank: 0,
      isCurrentUser: isMe,
      xpDataRestricted: !canSeeXp,
      progressDataRestricted: !canSeeProgress,
      piscineStatus,
    };
  });

  // Derive primary resolution method and subtle UI data source indicator
  let primaryMethod: PiscineResolutionMethod = "unknown";
  let topMethodCount = 0;
  for (const [m, count] of methodCounts.entries()) {
    if (count > topMethodCount) {
      topMethodCount = count;
      primaryMethod = m;
    }
  }
  const dataSourceLabel: NonNullable<PiscineSessionDetails["dataSourceLabel"]> =
    primaryMethod === "module_delta"
      ? "Module Δ snapshot"
      : isSnapshotLocked
      ? "Locked snapshot"
      : primaryMethod === "auto_gap"
      ? "Auto-gap"
      : primaryMethod === "baseline"
      ? "Baseline"
      : "Live";

  // Optional cohort filter
  if (cohort && cohort !== "All") {
    if (!session.cohorts.includes(cohort)) {
      participants = participants.filter((p) => p.cohort === cohort);
    }
  }

  // Consistent ranking with tie-breaking (unknown levels sort below verified levels)
  participants.sort((a, b) => {
    if (capabilities.peerTransactionsAccessible) {
      const xpDiff = (b.sessionXp ?? -1) - (a.sessionXp ?? -1);
      if (xpDiff !== 0) return xpDiff;
    }
    const lvlDiff = (b.level ?? -1) - (a.level ?? -1);
    if (lvlDiff !== 0) return lvlDiff;
    if (capabilities.peerProgressAccessible) {
      const valDiff = (b.totalValidatedItems ?? -1) - (a.totalValidatedItems ?? -1);
      if (valDiff !== 0) return valDiff;
    }
    const ratioDiff = b.auditRatio - a.auditRatio;
    if (ratioDiff !== 0) return ratioDiff;
    return a.login.localeCompare(b.login);
  });

  participants = participants.map((p, idx) => ({ ...p, rank: idx + 1 }));

  // Build authenticated user's personal Piscine summary (strictly from this session)
  let userPersonalStats: PiscineSessionDetails["userPersonalStats"] = null;
  if (currentUser.login) {
    const meKey = currentUser.login.toLowerCase();
    const myParticipant = participants.find((p) => p.login.toLowerCase() === meKey);
    const myXpTxs = uniqueTxs
      .filter((tx) => {
        const loginMatch = !tx.user?.login || tx.user.login.toLowerCase() === meKey;
        const idMatch = !currentUser.id || !tx.userId || Number(tx.userId) === currentUser.id;
        return loginMatch && idMatch && Number(tx.amount) > 0;
      })
      .map((tx) => ({
        id: Number(tx.id),
        amount: Number(tx.amount),
        createdAt: String(tx.createdAt),
        path: String(tx.path || ""),
        name: tx.object?.name || String(tx.path || "").split("/").filter(Boolean).pop() || "Activity",
      }));

    const myProgMap = progressByLogin.get(meKey);
    let validatedEx = 0;
    let completedProj = 0;
    let failedAttempts = 0;
    if (myProgMap) {
      for (const item of myProgMap.values()) {
        if (item.bestGrade >= 0.999) {
          if (item.type === "project" || item.type === "raid") completedProj += 1;
          else validatedEx += 1;
        } else if (item.isDone) {
          failedAttempts += 1;
        }
      }
    }

    const totalXp = myXpTxs.reduce((sum, t) => sum + t.amount, 0);
    const totalValidated = validatedEx + completedProj;
    const enrolled = Boolean(myParticipant || myXpTxs.length > 0 || (myProgMap && myProgMap.size > 0));

    if (enrolled) {
      userPersonalStats = {
        enrolled: true,
        sessionXp: totalXp,
        level: myParticipant?.level ?? session.currentUserLevel ?? 0,
        auditRatio: myParticipant?.auditRatio ?? 0,
        validatedExercises: validatedEx,
        completedProjects: completedProj,
        failedAttempts,
        totalAttempts: myProgMap?.size ?? 0,
        completionPercent:
          programFlatCount > 0 ? Math.min(100, Math.round((totalValidated / programFlatCount) * 100)) : null,
        xpTimeline: myXpTxs,
      };
    }
  }

  return {
    session,
    programRoots,
    programFlatCount,
    programTypeCounts,
    participants,
    userPersonalStats,
    capabilities,
    snapshotState,
    dataSourceLabel,
    primaryMethod,
    hasModuleDelta: hasAnyModuleDelta,
    hasSignificantOverlap: hasOverlap,
  };
}

// ── Step 4: Shared Piscine Program & Subject/Exercise Details ─────────

export function getProgramNodeRoute(
  slug: string,
  node: { id: number; type: string },
  parentId?: number | null
): string {
  const safeSlug = encodeURIComponent(slug);
  const t = (node.type || "").toLowerCase();
  const isExercise = t === "exercise" || t.endsWith("-exercise") || t === "module-exercise";
  const base = isExercise
    ? `/piscine/${safeSlug}/exercise/${node.id}`
    : `/piscine/${safeSlug}/subject/${node.id}`;
  return parentId ? `${base}?parentId=${parentId}` : base;
}

function toStringList(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : typeof item === "number" ? String(item) : ""))
      .filter((s) => s.length > 0);
  }
  if (typeof value === "string" && value.trim()) {
    return value
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function extractObjectMetadata(attrs: Record<string, any> | null): PiscineObjectMetadata {
  if (!attrs) {
    return {
      description: null,
      instructions: null,
      subjectUrl: null,
      requirements: [],
      constraints: [],
      allowedFunctions: [],
      expectedFiles: [],
      technicalSpecs: [],
      extraAttributes: [],
    };
  }

  const description = extractDescription(attrs);

  const instructionCandidates = [
    attrs.instructions,
    attrs.guidelines,
    attrs.readme,
    attrs.content,
    attrs.body,
    attrs.objectives,
    attrs.notes,
  ];
  let instructions: string | null = null;
  for (const c of instructionCandidates) {
    if (typeof c === "string" && c.trim().length > 0) {
      instructions = c.trim();
      break;
    }
  }

  let subjectUrl: string | null = null;
  if (typeof attrs.subject === "string" && attrs.subject.trim().length > 0) {
    const rawSubj = attrs.subject.trim();
    if (rawSubj.startsWith("http://") || rawSubj.startsWith("https://")) {
      subjectUrl = rawSubj;
    } else if (rawSubj.startsWith("/")) {
      subjectUrl = `https://learn.zone01oujda.ma${rawSubj}`;
    } else if (!instructions) {
      instructions = rawSubj;
    }
  }

  const requirements = [
    ...toStringList(attrs.requirements),
    ...toStringList(attrs.rules),
  ];
  const constraints = toStringList(attrs.constraints);
  const allowedFunctions = toStringList(attrs.allowedFunctions);
  const expectedFiles = [
    ...toStringList(attrs.expectedFiles),
    ...toStringList(attrs.files),
  ];

  const technicalSpecs: Array<{ label: string; value: string }> = [];
  if (typeof attrs.language === "string" && attrs.language.trim()) {
    technicalSpecs.push({ label: "Language", value: attrs.language.toUpperCase() });
  }
  if (typeof attrs.groupMin === "number" || typeof attrs.groupMax === "number") {
    const min = attrs.groupMin ?? 1;
    const max = attrs.groupMax ?? min;
    technicalSpecs.push({
      label: "Team Size",
      value: min === max ? `${min} student${min > 1 ? "s" : ""}` : `${min}–${max} students`,
    });
  }
  if (typeof attrs.requiredAuditRatio === "number") {
    technicalSpecs.push({ label: "Min Audit Ratio", value: String(attrs.requiredAuditRatio) });
  }
  if (typeof attrs.validations === "number") {
    technicalSpecs.push({ label: "Required Validations", value: String(attrs.validations) });
  }
  if (typeof attrs.passGrade === "number" || typeof attrs.minScore === "number") {
    technicalSpecs.push({ label: "Passing Grade", value: String(attrs.passGrade ?? attrs.minScore) });
  }
  if (attrs.duration !== undefined && attrs.duration !== null && attrs.duration !== "") {
    technicalSpecs.push({ label: "Duration", value: String(attrs.duration) });
  } else if (attrs.examDuration !== undefined && attrs.examDuration !== null) {
    technicalSpecs.push({ label: "Exam Duration", value: String(attrs.examDuration) });
  }
  if (typeof attrs.difficulty === "string" || typeof attrs.difficulty === "number") {
    technicalSpecs.push({ label: "Difficulty", value: String(attrs.difficulty) });
  }
  if (typeof attrs.xp === "number") {
    technicalSpecs.push({ label: "Base XP", value: `${attrs.xp.toLocaleString()} B` });
  }
  if (typeof attrs.submissionType === "string" && attrs.submissionType.trim()) {
    technicalSpecs.push({ label: "Submission", value: attrs.submissionType });
  }

  const handledKeys = new Set([
    "description",
    "summary",
    "about",
    "shortDescription",
    "instructions",
    "guidelines",
    "readme",
    "content",
    "body",
    "objectives",
    "notes",
    "subject",
    "requirements",
    "rules",
    "constraints",
    "allowedFunctions",
    "expectedFiles",
    "files",
    "language",
    "groupMin",
    "groupMax",
    "requiredAuditRatio",
    "validations",
    "passGrade",
    "minScore",
    "duration",
    "examDuration",
    "difficulty",
    "xp",
    "submissionType",
    "displayedName",
  ]);

  const extraAttributes: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (handledKeys.has(k) || v === null || v === undefined || v === "") continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      extraAttributes.push({ key: k, value: String(v) });
    } else if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x !== "object")) {
      extraAttributes.push({ key: k, value: v.join(", ") });
    }
  }

  return {
    description,
    instructions,
    subjectUrl,
    requirements,
    constraints,
    allowedFunctions,
    expectedFiles,
    technicalSpecs,
    extraAttributes,
  };
}

export function collectObjectIdsFromTree(nodes: PiscineProgramNode[]): number[] {
  const ids = new Set<number>();
  const walk = (list: PiscineProgramNode[]) => {
    for (const n of list) {
      if (n.id && Number.isFinite(n.id)) ids.add(n.id);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return Array.from(ids);
}

export function dedupeSubEventsAcrossSessions(sessions: PiscineSession[]): PiscineSubEvent[] {
  const seen = new Map<string, PiscineSubEvent>();
  for (const session of sessions) {
    for (const se of session.subEvents) {
      const key = se.objectId ? `obj:${se.objectId}` : `path:${se.path.toLowerCase()}|name:${se.name.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.set(key, se);
      }
    }
  }
  return Array.from(seen.values());
}

async function fetchObjectTreeById(
  objectId: number,
  signal?: AbortSignal
): Promise<{ rootObject: any | null; accessible: string[]; restricted: Array<{ entity: string; reason: string }> }> {
  const accessible: string[] = [];
  const restricted: Array<{ entity: string; reason: string }> = [];

  const withRelAttrs = await rawGqlRequest<{ object: any[] }>(
    `
    query GetSharedObjectTree($objectId: Int!) {
      object(where: { id: { _eq: $objectId } }) {
        id
        name
        type
        attrs
        children(order_by: { index: asc }) {
          index
          attrs
          child {
            id
            name
            type
            attrs
            children(order_by: { index: asc }) {
              index
              attrs
              child {
                id
                name
                type
                attrs
                children(order_by: { index: asc }) {
                  index
                  attrs
                  child {
                    id
                    name
                    type
                    attrs
                  }
                }
              }
            }
          }
        }
      }
    }
    `,
    { objectId },
    signal
  );

  if (withRelAttrs.data?.object?.[0]) {
    accessible.push("object.children");
    return { rootObject: withRelAttrs.data.object[0], accessible, restricted };
  }

  const noRelAttrs = await rawGqlRequest<{ object: any[] }>(
    `
    query GetSharedObjectTreeNoRelAttrs($objectId: Int!) {
      object(where: { id: { _eq: $objectId } }) {
        id
        name
        type
        attrs
        children(order_by: { index: asc }) {
          index
          child {
            id
            name
            type
            attrs
            children(order_by: { index: asc }) {
              index
              child {
                id
                name
                type
                attrs
                children(order_by: { index: asc }) {
                  index
                  child {
                    id
                    name
                    type
                    attrs
                  }
                }
              }
            }
          }
        }
      }
    }
    `,
    { objectId },
    signal
  );

  if (noRelAttrs.data?.object?.[0]) {
    accessible.push("object.children");
    return { rootObject: noRelAttrs.data.object[0], accessible, restricted };
  }

  const [baseObjRes, childTableRes] = await Promise.all([
    rawGqlRequest<{ object: any[] }>(
      `
      query GetObjectFlat($objectId: Int!) {
        object(where: { id: { _eq: $objectId } }) {
          id
          name
          type
          attrs
        }
      }
      `,
      { objectId },
      signal
    ),
    rawGqlRequest<{ object_child: any[] }>(
      `
      query ProbeSharedObjectChild($parentId: Int!) {
        object_child(where: { parentId: { _eq: $parentId } }, order_by: { index: asc }) {
          index
          child {
            id
            name
            type
            attrs
          }
        }
      }
      `,
      { parentId: objectId },
      signal
    ),
  ]);

  const baseObj = baseObjRes.data?.object?.[0] ?? null;
  if (baseObj) {
    accessible.push("object");
  } else if (baseObjRes.errorMessage) {
    restricted.push({ entity: "object", reason: baseObjRes.errorMessage });
  }

  if (childTableRes.data?.object_child) {
    accessible.push("object_child");
  } else if (noRelAttrs.errorMessage || childTableRes.errorMessage) {
    restricted.push({
      entity: "object.children",
      reason: noRelAttrs.errorMessage || childTableRes.errorMessage || "Restricted",
    });
  }

  if (!baseObj) {
    return { rootObject: null, accessible, restricted };
  }

  return {
    rootObject: {
      ...baseObj,
      children: childTableRes.data?.object_child ?? [],
    },
    accessible,
    restricted,
  };
}

async function fetchAuthenticatedUserRecordsForIds(
  objectIds: number[],
  signal?: AbortSignal
): Promise<{
  progressByObjectId: Map<
    number,
    { bestGrade: number | null; isDone: boolean; attempts: number; lastActivity: string | null; history: PiscineObjectAttempt[] }
  >;
  xpByObjectId: Map<number, number>;
  accessible: string[];
  restricted: Array<{ entity: string; reason: string }>;
}> {
  const currentUser = getCurrentUserFromJwt();
  const progressByObjectId = new Map<
    number,
    { bestGrade: number | null; isDone: boolean; attempts: number; lastActivity: string | null; history: PiscineObjectAttempt[] }
  >();
  const xpByObjectId = new Map<number, number>();
  const accessible: string[] = [];
  const restricted: Array<{ entity: string; reason: string }> = [];

  if (objectIds.length === 0) {
    return { progressByObjectId, xpByObjectId, accessible, restricted };
  }

  const [progRes, resultRes, txRes] = await Promise.all([
    rawGqlRequest<{ progress: any[] }>(
      `
      query GetUserProgressForObjects($ids: [Int!]!) {
        progress(
          where: { objectId: { _in: $ids } }
          order_by: { updatedAt: desc }
          limit: 5000
        ) {
          id
          userId
          userLogin
          objectId
          grade
          isDone
          path
          createdAt
          updatedAt
        }
      }
      `,
      { ids: objectIds },
      signal
    ),
    rawGqlRequest<{ result: any[] }>(
      `
      query GetUserResultsForObjects($ids: [Int!]!) {
        result(
          where: { objectId: { _in: $ids } }
          order_by: { updatedAt: desc }
          limit: 5000
        ) {
          id
          userId
          objectId
          grade
          path
          createdAt
          updatedAt
          user { login }
        }
      }
      `,
      { ids: objectIds },
      signal
    ),
    rawGqlRequest<{ transaction: any[] }>(
      `
      query GetUserXpForObjects($ids: [Int!]!) {
        transaction(
          where: { objectId: { _in: $ids }, type: { _eq: "xp" } }
          order_by: { createdAt: desc }
          limit: 5000
        ) {
          id
          userId
          objectId
          amount
          createdAt
          user { login }
        }
      }
      `,
      { ids: objectIds },
      signal
    ),
  ]);

  if (progRes.data?.progress) {
    accessible.push("progress");
    for (const p of progRes.data.progress) {
      const loginMatch =
        !currentUser.login || !p.userLogin || p.userLogin.toLowerCase() === currentUser.login.toLowerCase();
      const idMatch = !currentUser.id || !p.userId || Number(p.userId) === currentUser.id;
      if (!loginMatch || !idMatch) continue;
      const objId = Number(p.objectId);
      if (!objId) continue;
      const grade = p.grade !== null && p.grade !== undefined ? Number(p.grade) : null;
      const ts = p.updatedAt || p.createdAt || null;
      const prev = progressByObjectId.get(objId);
      const nextBest =
        grade === null
          ? prev?.bestGrade ?? null
          : prev?.bestGrade === null || prev?.bestGrade === undefined
          ? grade
          : Math.max(prev.bestGrade, grade);
      const nextTs =
        ts && (!prev?.lastActivity || new Date(ts).getTime() > new Date(prev.lastActivity).getTime())
          ? ts
          : prev?.lastActivity ?? null;
      const historyItem: PiscineObjectAttempt = {
        id: Number(p.id),
        source: "progress",
        grade,
        isDone: Boolean(p.isDone),
        path: p.path || null,
        createdAt: p.createdAt || null,
        updatedAt: p.updatedAt || null,
      };
      progressByObjectId.set(objId, {
        bestGrade: nextBest,
        isDone: Boolean(prev?.isDone || p.isDone),
        attempts: (prev?.attempts ?? 0) + 1,
        lastActivity: nextTs,
        history: [...(prev?.history ?? []), historyItem],
      });
    }
  } else if (progRes.errorMessage) {
    restricted.push({ entity: "progress", reason: progRes.errorMessage });
  }

  if (resultRes.data?.result) {
    accessible.push("result");
    for (const r of resultRes.data.result) {
      const loginMatch =
        !currentUser.login || !r.user?.login || r.user.login.toLowerCase() === currentUser.login.toLowerCase();
      const idMatch = !currentUser.id || !r.userId || Number(r.userId) === currentUser.id;
      if (!loginMatch || !idMatch) continue;
      const objId = Number(r.objectId);
      if (!objId) continue;
      const grade = r.grade !== null && r.grade !== undefined ? Number(r.grade) : null;
      const ts = r.updatedAt || r.createdAt || null;
      const prev = progressByObjectId.get(objId);
      const nextBest =
        grade === null
          ? prev?.bestGrade ?? null
          : prev?.bestGrade === null || prev?.bestGrade === undefined
          ? grade
          : Math.max(prev.bestGrade, grade);
      const nextTs =
        ts && (!prev?.lastActivity || new Date(ts).getTime() > new Date(prev.lastActivity).getTime())
          ? ts
          : prev?.lastActivity ?? null;
      const historyItem: PiscineObjectAttempt = {
        id: Number(r.id),
        source: "result",
        grade,
        isDone: grade !== null && grade >= 1,
        path: r.path || null,
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || null,
      };
      progressByObjectId.set(objId, {
        bestGrade: nextBest,
        isDone: Boolean(prev?.isDone || (grade !== null && grade >= 1)),
        attempts: prev ? prev.attempts : 1,
        lastActivity: nextTs,
        history: [...(prev?.history ?? []), historyItem],
      });
    }
  } else if (resultRes.errorMessage) {
    restricted.push({ entity: "result", reason: resultRes.errorMessage });
  }

  if (txRes.data?.transaction) {
    accessible.push("transaction");
    const seenTx = new Set<number>();
    for (const tx of txRes.data.transaction) {
      if (tx.id && seenTx.has(Number(tx.id))) continue;
      if (tx.id) seenTx.add(Number(tx.id));
      const loginMatch =
        !currentUser.login || !tx.user?.login || tx.user.login.toLowerCase() === currentUser.login.toLowerCase();
      const idMatch = !currentUser.id || !tx.userId || Number(tx.userId) === currentUser.id;
      if (!loginMatch || !idMatch) continue;
      const objId = Number(tx.objectId);
      const amt = Number(tx.amount) || 0;
      if (objId && amt > 0) {
        xpByObjectId.set(objId, (xpByObjectId.get(objId) ?? 0) + amt);
      }
    }
  } else if (txRes.errorMessage) {
    restricted.push({ entity: "transaction", reason: txRes.errorMessage });
  }

  return { progressByObjectId, xpByObjectId, accessible, restricted };
}

function buildProgramNodesFromObject(
  node: any,
  index: number,
  parentPath: string,
  rootObjectId: number | null,
  progressByObjectId: Map<number, { bestGrade: number | null; isDone: boolean; attempts: number; lastActivity: string | null }>,
  xpByObjectId: Map<number, number>,
  progressRestricted: boolean,
  onCountNode?: (type: string) => void,
  relationAttrs: Record<string, any> | null = null
): PiscineProgramNode {
  const objId = Number(node.id);
  const attrs = parseAttrs(node.attrs);
  const name = String(node.name || `Item #${objId}`);
  const type = String(node.type || "item").toLowerCase();
  const nodePath = `${parentPath}/${name.toLowerCase().replace(/\s+/g, "-")}`;

  const rawChildren = Array.isArray(node.children) ? node.children : [];
  const childNodes: PiscineProgramNode[] = rawChildren
    .filter((rel: any) => rel && rel.child)
    .sort((a: any, b: any) => (Number(a.index) || 0) - (Number(b.index) || 0))
    .map((rel: any, idx: number) => {
      const parsedIndex =
        rel.index !== null && rel.index !== undefined && Number.isFinite(Number(rel.index))
          ? Number(rel.index)
          : idx;
      return buildProgramNodesFromObject(
        rel.child,
        parsedIndex,
        nodePath,
        rootObjectId,
        progressByObjectId,
        xpByObjectId,
        progressRestricted,
        onCountNode,
        parseAttrs(rel.attrs)
      );
    });

  const prog = progressByObjectId.get(objId);
  let userStatus: PiscineProgramNode["userStatus"] = "not_attempted";
  if (!prog) {
    userStatus = progressRestricted ? "unknown" : "not_attempted";
  } else if (prog.bestGrade !== null && prog.bestGrade >= 1) {
    userStatus = "validated";
  } else if (prog.isDone) {
    userStatus = "failed";
  } else {
    userStatus = "in_progress";
  }

  if (objId !== rootObjectId) {
    onCountNode?.(type);
  }

  return {
    id: objId,
    key: `${objId}-${index}`,
    name,
    type,
    index,
    path: nodePath,
    description: extractDescription(attrs),
    attrs,
    relationAttrs,
    validationHint: buildValidationHint(attrs),
    availabilityFrom: null,
    availabilityTo: null,
    xpAmount: xpByObjectId.get(objId) ?? (typeof attrs?.xp === "number" ? attrs.xp : null),
    userStatus,
    userGrade: prog?.bestGrade ?? null,
    userAttempts: prog?.attempts ?? 0,
    userLastActivity: prog?.lastActivity ?? null,
    children: childNodes,
  };
}

export async function fetchPiscineProgram(
  params: {
    slug: string;
    name: string;
    basePath: string;
    objectId: number | null;
    sessions: PiscineSession[];
  },
  signal?: AbortSignal
): Promise<PiscineProgramData> {
  const { slug, basePath, objectId, sessions } = params;
  const accessibleEntities: string[] = [];
  const restrictedEntities: Array<{ entity: string; reason: string }> = [];

  let rootObjectData: any = null;
  if (objectId) {
    const treeRes = await fetchObjectTreeById(objectId, signal);
    rootObjectData = treeRes.rootObject;
    accessibleEntities.push(...treeRes.accessible);
    restrictedEntities.push(...treeRes.restricted);
  }

  const dedupedSubEvents = dedupeSubEventsAcrossSessions(sessions);

  // Collect all object IDs from tree + sub-events so we can attach user's progress in a single batch
  const rawTreeIds = new Set<number>();
  const collectRawIds = (obj: any) => {
    if (!obj) return;
    if (obj.id) rawTreeIds.add(Number(obj.id));
    if (Array.isArray(obj.children)) {
      for (const rel of obj.children) {
        if (rel?.child) collectRawIds(rel.child);
      }
    }
  };
  if (rootObjectData) collectRawIds(rootObjectData);
  for (const se of dedupedSubEvents) {
    if (se.objectId) rawTreeIds.add(se.objectId);
  }

  const userRecs = await fetchAuthenticatedUserRecordsForIds(Array.from(rawTreeIds), signal);
  accessibleEntities.push(...userRecs.accessible);
  restrictedEntities.push(...userRecs.restricted);
  const progressRestricted = userRecs.restricted.some((r) => r.entity === "progress");

  const programTypeCounts: Record<string, number> = {};
  let programFlatCount = 0;
  const countNode = (type: string) => {
    programFlatCount += 1;
    programTypeCounts[type] = (programTypeCounts[type] ?? 0) + 1;
  };

  let programRoots: PiscineProgramNode[] = [];
  if (rootObjectData) {
    const builtRoot = buildProgramNodesFromObject(
      rootObjectData,
      0,
      basePath || "",
      objectId,
      userRecs.progressByObjectId,
      userRecs.xpByObjectId,
      progressRestricted,
      countNode
    );
    programRoots = builtRoot.children.length > 0 ? builtRoot.children : [builtRoot];
  }

  // Merge unique sub-events (such as Checkpoint / Exam events not already present in object.children)
  const existingIds = new Set<number>(collectObjectIdsFromTree(programRoots));
  for (let i = 0; i < dedupedSubEvents.length; i++) {
    const se = dedupedSubEvents[i];
    const targetId = se.objectId ?? se.id;
    if (existingIds.has(targetId)) continue;
    existingIds.add(targetId);

    const t = se.type.toLowerCase();
    countNode(t);
    const prog = se.objectId ? userRecs.progressByObjectId.get(se.objectId) : undefined;
    programRoots.push({
      id: targetId,
      key: `sub-${targetId}`,
      name: se.name,
      type: t,
      index: programRoots.length + i,
      path: se.path,
      description: extractDescription(se.attrs),
      attrs: se.attrs,
      relationAttrs: null,
      validationHint: buildValidationHint(se.attrs),
      availabilityFrom: null,
      availabilityTo: null,
      xpAmount: se.objectId ? userRecs.xpByObjectId.get(se.objectId) ?? null : null,
      userStatus: prog
        ? prog.bestGrade !== null && prog.bestGrade >= 1
          ? "validated"
          : prog.isDone
          ? "failed"
          : "in_progress"
        : progressRestricted
        ? "unknown"
        : "not_attempted",
      userGrade: prog?.bestGrade ?? null,
      userAttempts: prog?.attempts ?? 0,
      userLastActivity: prog?.lastActivity ?? null,
      children: [],
    });
  }

  return {
    slug,
    objectId,
    programRoots,
    programFlatCount,
    programTypeCounts,
    accessibleEntities: Array.from(new Set(accessibleEntities)),
    restrictedEntities,
  };
}

export async function fetchPiscineObjectDetail(
  params: { objectId: number; parentId?: number | null },
  signal?: AbortSignal
): Promise<PiscineObjectDetail> {
  const { objectId, parentId } = params;
  const accessibleEntities: string[] = [];
  const restrictedEntities: Array<{ entity: string; reason: string }> = [];

  // 1. Fetch main object + children, parents via object_child, and availability in parallel
  const [treeRes, parentsRes, availRes] = await Promise.all([
    fetchObjectTreeById(objectId, signal),
    rawGqlRequest<{ object_child: any[] }>(
      `
      query GetObjectParents($childId: Int!) {
        object_child(where: { childId: { _eq: $childId } }) {
          parentId
          parent {
            id
            name
            type
          }
        }
      }
      `,
      { childId: objectId },
      signal
    ),
    rawGqlRequest<{ object_availability: any[] }>(
      `
      query GetSingleObjectAvailability($objectId: Int!) {
        object_availability(where: { objectId: { _eq: $objectId } }, limit: 10) {
          availableAt
          endAt
        }
      }
      `,
      { objectId },
      signal
    ),
  ]);

  if (!treeRes.rootObject) {
    const errMsg =
      treeRes.restricted[0]?.reason || `Object #${objectId} could not be loaded from Zone 01 GraphQL.`;
    throw new Error(errMsg);
  }

  accessibleEntities.push(...treeRes.accessible);
  restrictedEntities.push(...treeRes.restricted);

  const parents: PiscineObjectParentRef[] = [];
  if (parentsRes.data?.object_child) {
    accessibleEntities.push("object_child(parents)");
    for (const row of parentsRes.data.object_child) {
      if (row.parent?.id) {
        parents.push({
          id: Number(row.parent.id),
          name: String(row.parent.name || `Subject #${row.parent.id}`),
          type: String(row.parent.type || "subject").toLowerCase(),
        });
      }
    }
  } else if (parentsRes.errorMessage) {
    restrictedEntities.push({ entity: "object_child(parents)", reason: parentsRes.errorMessage });
  }

  // Optional parent children fetch for sibling navigation (when viewing an exercise)
  const resolvedParentId =
    parentId && Number.isFinite(parentId)
      ? parentId
      : parents.find((p) => p.type !== "piscine" && p.type !== "module")?.id ?? parents[0]?.id ?? null;

  let siblingRawChildren: any[] = [];
  if (resolvedParentId && resolvedParentId !== objectId) {
    const parentTreeRes = await fetchObjectTreeById(resolvedParentId, signal);
    if (parentTreeRes.rootObject) {
      const parentAttrs = parseAttrs(parentTreeRes.rootObject.attrs);
      const existingParent = parents.find((p) => p.id === Number(parentTreeRes.rootObject.id));
      if (existingParent) {
        existingParent.attrs = parentAttrs;
      } else {
        parents.unshift({
          id: Number(parentTreeRes.rootObject.id),
          name: String(parentTreeRes.rootObject.name || `Subject #${resolvedParentId}`),
          type: String(parentTreeRes.rootObject.type || "subject").toLowerCase(),
          attrs: parentAttrs,
        });
      }
      if (Array.isArray(parentTreeRes.rootObject.children)) {
        siblingRawChildren = parentTreeRes.rootObject.children;
      }
    }
  }

  // Collect all related IDs (main object + children + siblings) for user progress/XP
  const allIds = new Set<number>([objectId]);
  const collectRaw = (obj: any) => {
    if (!obj) return;
    if (obj.id) allIds.add(Number(obj.id));
    if (Array.isArray(obj.children)) {
      for (const rel of obj.children) {
        if (rel?.child) collectRaw(rel.child);
      }
    }
  };
  collectRaw(treeRes.rootObject);
  for (const rel of siblingRawChildren) {
    if (rel?.child?.id) allIds.add(Number(rel.child.id));
  }

  const userRecs = await fetchAuthenticatedUserRecordsForIds(Array.from(allIds), signal);
  accessibleEntities.push(...userRecs.accessible);
  restrictedEntities.push(...userRecs.restricted);
  const progressRestricted = userRecs.restricted.some((r) => r.entity === "progress");

  const builtMain = buildProgramNodesFromObject(
    treeRes.rootObject,
    0,
    "",
    objectId,
    userRecs.progressByObjectId,
    userRecs.xpByObjectId,
    progressRestricted
  );

  const siblings: PiscineProgramNode[] = siblingRawChildren
    .filter((rel: any) => rel && rel.child)
    .sort((a: any, b: any) => (Number(a.index) || 0) - (Number(b.index) || 0))
    .map((rel: any, idx: number) => {
      const parsedIndex =
        rel.index !== null && rel.index !== undefined && Number.isFinite(Number(rel.index))
          ? Number(rel.index)
          : idx;
      return buildProgramNodesFromObject(
        rel.child,
        parsedIndex,
        "",
        resolvedParentId,
        userRecs.progressByObjectId,
        userRecs.xpByObjectId,
        progressRestricted,
        undefined,
        parseAttrs(rel.attrs)
      );
    });

  let availability: PiscineObjectDetail["availability"] = null;
  if (availRes.data?.object_availability?.[0]) {
    accessibleEntities.push("object_availability");
    const av = availRes.data.object_availability[0];
    availability = { from: av.availableAt || null, to: av.endAt || null };
  } else if (availRes.errorMessage) {
    restrictedEntities.push({ entity: "object_availability", reason: availRes.errorMessage });
  }

  const mainAttrs = parseAttrs(treeRes.rootObject.attrs);
  const myProg = userRecs.progressByObjectId.get(objectId);

  return {
    object: {
      id: Number(treeRes.rootObject.id),
      name: String(treeRes.rootObject.name || `Item #${objectId}`),
      type: String(treeRes.rootObject.type || "item").toLowerCase(),
      attrs: mainAttrs,
    },
    metadata: extractObjectMetadata(mainAttrs),
    parents,
    children: builtMain.children,
    siblings,
    availability,
    userProgress: {
      status: builtMain.userStatus,
      bestGrade: myProg?.bestGrade ?? null,
      attemptsCount: myProg?.attempts ?? 0,
      xpEarned: userRecs.xpByObjectId.get(objectId) ?? 0,
      lastActivity: myProg?.lastActivity ?? null,
      history: myProg?.history ?? [],
    },
    accessibleEntities: Array.from(new Set(accessibleEntities)),
    restrictedEntities,
  };
}

