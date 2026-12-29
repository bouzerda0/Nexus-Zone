import { env } from "./env.js";
import {
  isIntraJwtErrorMessage,
  normalizeZone01AvatarUrl,
} from "./audit-notifications.js";
import {
  fetchZone01ContentMarkdown,
  fetchProjectsCatalogOptional,
  type ProjectsCatalogEntry,
} from "./projects-source.js";
import {
  STATUS_BUCKET_LABELS,
  buildSlugCandidates,
  classifyProjectStatusBucket,
  compactProjectKey,
  deriveAuditContentPathCandidates,
  deriveProgrammeFromPath,
  formatProjectTitle,
  normalizeProjectSlug,
  sortProjectsByRelevance,
  type ProjectAttemptItem,
  type ProjectAttrsMetadata,
  type ProjectAuditorItem,
  type ProjectDetailPayload,
  type ProjectGroupMemberItem,
  type ProjectPeerItem,
  type ProjectSummaryItem,
  type ProjectsDirectoryResponse,
  type StudentProgramme,
} from "../../src/lib/projects.js";

const INTROSPECT_TYPES = [
  "group",
  "audit",
  "progress",
  "latest_progress",
  "object",
  "event_user",
  "transaction",
  "user_public_view",
] as const;

const PROJECT_CATALOG_CACHE_TTL_MS = 3 * 60_000;
const PUBLIC_PROFILE_CACHE_TTL_MS = 2 * 60_000;
const PUBLIC_PROFILE_CACHE_MAX_ENTRIES = 1000;

interface CachedProjectCatalogItem {
  objectId: number;
  objectIds: number[];
  slug: string;
  rawName: string;
  title: string;
  compactName: string;
  programme: { key: string; label: string };
  description: string | null;
  metadata: ProjectAttrsMetadata;
}

interface CachedProjectCatalog {
  items: CachedProjectCatalogItem[];
  bySlug: Map<string, CachedProjectCatalogItem>;
  byCompactKey: Map<string, CachedProjectCatalogItem>;
  expiresAtMs: number;
}

const projectCatalogCache = new Map<string, CachedProjectCatalog>();
const publicProfileCache = new Map<
  string,
  { entry: PublicProfileEntry; expiresAtMs: number }
>();

function prunePublicProfileCache(nowMs: number): void {
  if (publicProfileCache.size < PUBLIC_PROFILE_CACHE_MAX_ENTRIES) return;
  for (const [key, val] of publicProfileCache.entries()) {
    if (val.expiresAtMs <= nowMs) publicProfileCache.delete(key);
  }
  while (publicProfileCache.size >= PUBLIC_PROFILE_CACHE_MAX_ENTRIES) {
    const oldestKey = publicProfileCache.keys().next().value;
    if (!oldestKey) break;
    publicProfileCache.delete(oldestKey);
  }
}

export function resetProjectsGraphqlCachesForTesting(): void {
  projectCatalogCache.clear();
  publicProfileCache.clear();
}

export type IntrospectedSchemaMap = Record<string, string[]>;

function getIntraEndpoint(intraDomain?: string): { baseDomain: string; endpoint: string } {
  const baseDomain = (
    intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  return {
    baseDomain,
    endpoint: `${baseDomain}/api/graphql-engine/v1/graphql`,
  };
}

async function runIntraGql<T>(params: {
  endpoint: string;
  intraJwt: string;
  query: string;
  variables?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<{
  httpStatus: number;
  data: T | null;
  errors: Array<{ message?: string }>;
  unauthorized: boolean;
}> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 9000);
  const onAbort = () => controller.abort();
  params.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const res = await fetchFn(params.endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${params.intraJwt}`,
      },
      body: JSON.stringify({
        query: params.query,
        variables: params.variables,
      }),
    });

    if (res.status === 401 || res.status === 403) {
      return { httpStatus: res.status, data: null, errors: [], unauthorized: true };
    }

    if (!res.ok) {
      throw new Error(`Zone01 GraphQL returned HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      data?: T;
      errors?: Array<{ message?: string }>;
    };
    const errors = Array.isArray(json.errors) ? json.errors : [];
    const hasJwtError = errors.some((e) => isIntraJwtErrorMessage(String(e?.message || "")));
    return {
      httpStatus: res.status,
      data: json.data ?? null,
      errors,
      unauthorized: hasJwtError,
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener("abort", onAbort);
  }
}

export async function runIntraGqlSafe<T>(params: Parameters<typeof runIntraGql<T>>[0]): Promise<{
  data: T | null;
  errors: Array<{ message?: string }>;
  unauthorized: boolean;
}> {
  try {
    const res = await runIntraGql<T>(params);
    return {
      data: res.data,
      errors: res.errors,
      unauthorized: res.unauthorized,
    };
  } catch {
    return { data: null, errors: [], unauthorized: false };
  }
}

function buildProjectIlikePattern(slugOrName: string): string {
  const tokens = slugOrName
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (tokens.length === 0) return "%";
  return `%${tokens.join("%")}%`;
}

function matchesProjectObjectOrPath(params: {
  targetCompactKey: string;
  targetObjectId: number | null;
  targetObjectIds?: number[];
  objectId?: number | null;
  objectName?: string | null;
  path?: string | null;
}): boolean {
  if (typeof params.objectId === "number") {
    if (params.targetObjectId !== null && params.objectId === params.targetObjectId) {
      return true;
    }
    if (params.targetObjectIds && params.targetObjectIds.includes(params.objectId)) {
      return true;
    }
  }
  if (params.objectName && compactProjectKey(params.objectName) === params.targetCompactKey) {
    return true;
  }
  if (params.path) {
    const segments = params.path.split("/").filter(Boolean);
    const tail = segments[segments.length - 1];
    if (tail && compactProjectKey(tail) === params.targetCompactKey) {
      return true;
    }
  }
  return false;
}

export async function introspectZone01ProjectSchema(params: {
  intraJwt: string;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<IntrospectedSchemaMap> {
  const { endpoint } = getIntraEndpoint(params.intraDomain);
  const aliases = INTROSPECT_TYPES.map(
    (typeName) => `${typeName}: __type(name: "${typeName}") { name fields { name } }`
  ).join("\n");

  try {
    const res = await runIntraGql<
      Record<string, { name?: string; fields?: Array<{ name?: string }> } | null>
    >({
      endpoint,
      intraJwt: params.intraJwt,
      query: `query IntrospectProjectSchema { ${aliases} }`,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
      timeoutMs: 6000,
    });

    const out: IntrospectedSchemaMap = {};
    if (res.data) {
      for (const typeName of INTROSPECT_TYPES) {
        const fields = res.data[typeName]?.fields;
        if (Array.isArray(fields)) {
          out[typeName] = fields
            .map((f) => f?.name)
            .filter((name): name is string => typeof name === "string" && name.length > 0);
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

function parseAttrsObject(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

function hasNonEmptySubjectAttr(attrs: Record<string, unknown> | null): boolean {
  return typeof attrs?.subject === "string" && attrs.subject.trim().length > 0;
}

function findValidationWithForm(attrs: Record<string, unknown> | null): {
  primaryValidation: Record<string, unknown> | null;
  auditPath: string | null;
} {
  const validations = Array.isArray(attrs?.validations) ? attrs.validations : [];
  let firstObj: Record<string, unknown> | null = null;
  let formValidation: Record<string, unknown> | null = null;
  let auditPath: string | null = null;

  for (const entry of validations) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    if (!firstObj) firstObj = obj;
    if (!auditPath && typeof obj.form === "string" && obj.form.trim().length > 0) {
      auditPath = obj.form.trim();
      formValidation = obj;
    }
  }

  if (!auditPath && typeof attrs?.audit === "string" && attrs.audit.trim().length > 0) {
    auditPath = attrs.audit.trim();
  }

  return {
    primaryValidation: formValidation ?? firstObj,
    auditPath,
  };
}

function hasNonEmptyAuditAttr(attrs: Record<string, unknown> | null): boolean {
  return findValidationWithForm(attrs).auditPath !== null;
}

export function extractProjectAttrsMetadata(
  attrs: Record<string, unknown> | null
): ProjectAttrsMetadata {
  const language =
    typeof attrs?.language === "string" && attrs.language.trim().length > 0
      ? attrs.language.trim()
      : null;
  const subjectPath =
    typeof attrs?.subject === "string" && attrs.subject.trim().length > 0
      ? attrs.subject.trim()
      : null;
  const requiredAuditRatio =
    typeof attrs?.requiredAuditRatio === "number" && Number.isFinite(attrs.requiredAuditRatio)
      ? attrs.requiredAuditRatio
      : null;

  const { primaryValidation, auditPath } = findValidationWithForm(attrs);
  const auditDelaySeconds =
    typeof primaryValidation?.delay === "number" && Number.isFinite(primaryValidation.delay)
      ? primaryValidation.delay
      : null;

  const toStringList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim())
      : [];

  return {
    language,
    subjectPath,
    auditPath,
    requiredAuditRatio,
    auditDelaySeconds,
    preQuestions: toStringList(primaryValidation?.preQuestions),
    postQuestions: toStringList(primaryValidation?.postQuestions),
  };
}

/**
 * Zone01 Hasura frequently contains duplicate `object` rows for the same project
 * (e.g. legacy row `id: 3364` without `attrs.subject` alongside `id: 101104` with
 * the full subject and validations). Always prefer rows with a non-empty string
 * `attrs.subject` (and audit form path), tie-breaking by highest numeric `id`.
 */
export function pickAuthoritativeProjectObject<
  T extends { id?: number | null; name?: string | null; attrs?: unknown }
>(candidates: T[]): T | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    const aAttrs = parseAttrsObject(a.attrs);
    const bAttrs = parseAttrsObject(b.attrs);
    const aHasSubject = hasNonEmptySubjectAttr(aAttrs);
    const bHasSubject = hasNonEmptySubjectAttr(bAttrs);
    if (aHasSubject !== bHasSubject) {
      return aHasSubject ? -1 : 1;
    }
    const aHasAudit = hasNonEmptyAuditAttr(aAttrs);
    const bHasAudit = hasNonEmptyAuditAttr(bAttrs);
    if (aHasAudit !== bHasAudit) {
      return aHasAudit ? -1 : 1;
    }
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
  return sorted[0] ?? null;
}

function extractDescriptionFromAttrs(attrs: Record<string, unknown> | null): string | null {
  if (!attrs) return null;
  for (const key of ["description", "shortDescription", "summary"]) {
    const val = attrs[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim().slice(0, 180);
    }
  }
  return null;
}

function deriveProgrammeFromObjectParents(
  parents:
    | Array<{
        parentId?: number | null;
        parent?: { id?: number; name?: string | null; type?: string | null } | null;
      }>
    | null
    | undefined,
  attrs: Record<string, unknown> | null
): { key: string; label: string } {
  if (Array.isArray(parents)) {
    for (const rel of parents) {
      const pName = rel.parent?.name?.trim() || "";
      const pType = rel.parent?.type?.trim().toLowerCase() || "";
      if (!pName) continue;
      if (pType === "module" || pName.toLowerCase() === "module" || pName.toLowerCase().includes("div-01")) {
        return { key: "module", label: "Cursus Module" };
      }
      if (pType === "piscine" || pName.toLowerCase().includes("piscine")) {
        return {
          key: normalizeProjectSlug(pName) || "piscine",
          label: formatProjectTitle(pName),
        };
      }
    }
  }

  const lang = typeof attrs?.language === "string" ? attrs.language.trim() : "";
  if (lang) {
    return { key: "module", label: "Cursus Module" };
  }
  return { key: "module", label: "Cursus Module" };
}

export interface PublicProfileEntry {
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export async function fetchPublicProfilesByLogins(params: {
  logins: string[];
  intraJwt: string;
  endpoint: string;
  baseDomain: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<Map<string, PublicProfileEntry>> {
  const result = new Map<string, PublicProfileEntry>();
  const cleanLogins = Array.from(
    new Set(
      params.logins
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && l !== "team")
    )
  );
  if (cleanLogins.length === 0) return result;

  const useCache = !params.fetchImpl;
  const now = Date.now();
  const uncachedLogins: string[] = [];

  for (const login of cleanLogins) {
    const key = login.toLowerCase();
    const cached = useCache ? publicProfileCache.get(key) : undefined;
    if (cached && cached.expiresAtMs > now) {
      result.set(key, cached.entry);
    } else {
      uncachedLogins.push(login);
    }
  }

  if (uncachedLogins.length === 0) return result;

  const storeProfile = (entry: PublicProfileEntry) => {
    const key = entry.login.toLowerCase();
    result.set(key, entry);
    if (useCache) {
      prunePublicProfileCache(now);
      publicProfileCache.set(key, {
        entry,
        expiresAtMs: now + PUBLIC_PROFILE_CACHE_TTL_MS,
      });
    }
  };

  const publicViewQuery = `
    query ProjectPeerPublicView($logins: [String!]!) {
      user_public_view(where: { login: { _in: $logins } }) {
        login
        firstName
        lastName
        avatarUrl
      }
    }
  `;

  const pvRes = await runIntraGqlSafe<{
    user_public_view?: Array<{
      login?: string | null;
      firstName?: string | null;
      lastName?: string | null;
      avatarUrl?: string | null;
    }>;
  }>({
    endpoint: params.endpoint,
    intraJwt: params.intraJwt,
    query: publicViewQuery,
    variables: { logins: uncachedLogins },
    fetchImpl: params.fetchImpl,
    signal: params.signal,
    timeoutMs: 5000,
  });

  if (Array.isArray(pvRes.data?.user_public_view)) {
    for (const row of pvRes.data.user_public_view) {
      const login = row.login?.trim();
      if (!login) continue;
      const fullName = [row.firstName, row.lastName]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ")
        .trim();
      storeProfile({
        login,
        displayName: fullName || null,
        avatarUrl: normalizeZone01AvatarUrl(row.avatarUrl, params.baseDomain),
      });
    }
  }

  const missing = uncachedLogins.filter((l) => !result.has(l.toLowerCase()));
  if (missing.length === 0) return result;

  const eventUserQuery = `
    query ProjectPeerEventUsers($logins: [String!]!) {
      event_user(where: { userLogin: { _in: $logins } }) {
        userLogin
        userName
        publicUser {
          firstName
          lastName
          avatarUrl
        }
      }
    }
  `;

  const euRes = await runIntraGqlSafe<{
    event_user?: Array<{
      userLogin?: string | null;
      userName?: string | null;
      publicUser?: {
        firstName?: string | null;
        lastName?: string | null;
        avatarUrl?: string | null;
      } | null;
    }>;
  }>({
    endpoint: params.endpoint,
    intraJwt: params.intraJwt,
    query: eventUserQuery,
    variables: { logins: missing },
    fetchImpl: params.fetchImpl,
    signal: params.signal,
    timeoutMs: 5000,
  });

  if (Array.isArray(euRes.data?.event_user)) {
    for (const row of euRes.data.event_user) {
      const login = row.userLogin?.trim();
      if (!login || result.has(login.toLowerCase())) continue;
      const fullName = [row.publicUser?.firstName, row.publicUser?.lastName]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ")
        .trim();
      storeProfile({
        login,
        displayName: fullName || row.userName?.trim() || null,
        avatarUrl: normalizeZone01AvatarUrl(row.publicUser?.avatarUrl, params.baseDomain),
      });
    }
  }

  return result;
}

export async function fetchProjectsDirectoryFromIntra(params: {
  intraJwt: string;
  canManageConfig: boolean;
  knownLogin?: string;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<
  | { ok: true; data: ProjectsDirectoryResponse }
  | { ok: false; status: number; stale: boolean; error: string }
> {
  const token = params.intraJwt.trim();
  if (!token) {
    return { ok: false, status: 401, stale: true, error: "Zone01 authentication required." };
  }

  const { baseDomain, endpoint } = getIntraEndpoint(params.intraDomain);
  const useCatalogCache = !params.fetchImpl;
  const cachedCatalog = useCatalogCache ? projectCatalogCache.get(baseDomain) : undefined;
  const hasFreshCatalog = Boolean(cachedCatalog && cachedCatalog.expiresAtMs > Date.now());
  const prefetchLogin = params.knownLogin?.trim() || "";

  const coreUserOnlyQuery = `
    query ProjectsDirectoryUserAndEnrollments {
      me: user {
        id
        login
      }
      enrollments: event_user(order_by: { level: desc }, limit: 100) {
        eventId
        level
        createdAt
        event {
          id
          path
          createdAt
          endAt
          object {
            id
            name
            type
          }
        }
      }
    }
  `;

  const coreQuery = hasFreshCatalog ? coreUserOnlyQuery : `
    query ProjectsDirectoryCore {
      me: user {
        id
        login
      }
      enrollments: event_user(order_by: { level: desc }, limit: 100) {
        eventId
        level
        createdAt
        event {
          id
          path
          createdAt
          endAt
          object {
            id
            name
            type
          }
        }
      }
      projects: object(
        where: { type: { _eq: "project" } }
        order_by: { id: desc }
        limit: 1500
      ) {
        id
        name
        type
        attrs
        parents {
          parentId
          parent {
            id
            name
            type
          }
        }
      }
    }
  `;

  const coreNoParentsQuery = `
    query ProjectsDirectoryCoreNoParents {
      me: user {
        id
        login
      }
      enrollments: event_user(order_by: { level: desc }, limit: 100) {
        eventId
        level
        createdAt
        event {
          id
          path
          createdAt
          object {
            id
            name
            type
          }
        }
      }
      projects: object(
        where: { type: { _eq: "project" } }
        order_by: { id: desc }
        limit: 1500
      ) {
        id
        name
        type
        attrs
      }
    }
  `;

  const latestProgressQuery = `
    query StudentLatestProgress {
      latest_progress(where: { object: { type: { _eq: "project" } } }, limit: 1000) {
        id
        objectId
        userId
        userLogin
        grade
        isDone
        path
        updatedAt
        object {
          id
          name
        }
      }
    }
  `;

  const progressQuery = `
    query StudentProjectProgress {
      progress(
        where: { object: { type: { _eq: "project" } } }
        order_by: { updatedAt: desc }
        limit: 1200
      ) {
        id
        objectId
        userId
        userLogin
        grade
        isDone
        path
        createdAt
        updatedAt
        object {
          id
          name
        }
      }
    }
  `;

  const xpTransactionsQuery = `
    query StudentProjectXp {
      transaction(
        where: { type: { _eq: "xp" } }
        limit: 1500
      ) {
        amount
        objectId
        userId
        path
        object {
          id
          name
          type
        }
      }
    }
  `;

  const groupsQuery = `
    query StudentProjectGroups($login: String!) {
      group(
        where: {
          members: { userLogin: { _eq: $login } }
          object: { type: { _eq: "project" } }
        }
        order_by: { createdAt: desc }
        limit: 300
      ) {
        id
        status
        path
        createdAt
        captainLogin
        object {
          id
          name
          type
        }
        audits(order_by: { createdAt: desc }, limit: 10) {
          id
          grade
          endAt
          closureType
        }
      }
    }
  `;

  const groupsSimpleQuery = `
    query StudentProjectGroupsSimple($login: String!) {
      group(
        where: {
          members: { userLogin: { _eq: $login } }
          object: { type: { _eq: "project" } }
        }
        order_by: { createdAt: desc }
        limit: 300
      ) {
        id
        status
        path
        createdAt
        captainLogin
        object {
          id
          name
          type
        }
      }
    }
  `;

  try {
    const [coreInitial, latestProgRes, progRes, xpRes, prefetchedGroupsRes, catalogItems] = await Promise.all([
      runIntraGql<{
        me?: Array<{ id?: number; login?: string }>;
        enrollments?: Array<{
          eventId?: number;
          level?: number | null;
          event?: {
            id?: number;
            path?: string | null;
            endAt?: string | null;
            object?: { id?: number; name?: string | null; type?: string | null } | null;
          } | null;
        }>;
        projects?: Array<{
          id?: number;
          name?: string | null;
          type?: string | null;
          attrs?: unknown;
          parents?: Array<{
            parentId?: number | null;
            parent?: { id?: number; name?: string | null; type?: string | null } | null;
          }>;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: coreQuery,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      }),
      runIntraGqlSafe<{
        latest_progress?: Array<{
          objectId?: number;
          userId?: number;
          userLogin?: string | null;
          grade?: number | null;
          isDone?: boolean | null;
          path?: string | null;
          updatedAt?: string | null;
          object?: { id?: number; name?: string | null } | null;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: latestProgressQuery,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      }),
      runIntraGqlSafe<{
        progress?: Array<{
          objectId?: number;
          userId?: number;
          userLogin?: string | null;
          grade?: number | null;
          isDone?: boolean | null;
          path?: string | null;
          updatedAt?: string | null;
          object?: { id?: number; name?: string | null } | null;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: progressQuery,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      }),
      runIntraGqlSafe<{
        transaction?: Array<{
          amount?: number | null;
          objectId?: number | null;
          userId?: number | null;
          path?: string | null;
          object?: { id?: number; name?: string | null; type?: string | null } | null;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: xpTransactionsQuery,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      }),
      prefetchLogin
        ? runIntraGqlSafe<{
            group?: Array<{
              id?: number;
              status?: string | null;
              path?: string | null;
              createdAt?: string | null;
              captainLogin?: string | null;
              object?: { id?: number; name?: string | null; type?: string | null } | null;
              audits?: Array<{
                id?: number;
                grade?: number | null;
                endAt?: string | null;
                closureType?: string | null;
              }>;
            }>;
          }>({
            endpoint,
            intraJwt: token,
            query: groupsQuery,
            variables: { login: prefetchLogin },
            fetchImpl: params.fetchImpl,
            signal: params.signal,
          })
        : Promise.resolve(null),
      fetchProjectsCatalogOptional({ fetchImpl: params.fetchImpl }),
    ]);

    let coreRes = coreInitial;
    if (coreRes.unauthorized) {
      return {
        ok: false,
        status: 401,
        stale: true,
        error: "Zone01 session expired or unauthorized.",
      };
    }

    if (!coreRes.data?.me && coreRes.errors.length > 0) {
      coreRes = await runIntraGql({
        endpoint,
        intraJwt: token,
        query: coreNoParentsQuery,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      });
      if (coreRes.unauthorized) {
        return {
          ok: false,
          status: 401,
          stale: true,
          error: "Zone01 session expired or unauthorized.",
        };
      }
    }

    const meRow = coreRes.data?.me?.[0];
    const myLogin = meRow?.login?.trim() || "";
    const myId = typeof meRow?.id === "number" ? meRow.id : null;

    if (!myLogin) {
      return {
        ok: false,
        status: 401,
        stale: true,
        error: "Unable to identify logged-in Zone01 student.",
      };
    }

    let groupsRes =
      prefetchedGroupsRes &&
      prefetchLogin.toLowerCase() === myLogin.toLowerCase()
        ? prefetchedGroupsRes
        : await runIntraGqlSafe<{
            group?: Array<{
              id?: number;
              status?: string | null;
              path?: string | null;
              createdAt?: string | null;
              captainLogin?: string | null;
              object?: { id?: number; name?: string | null; type?: string | null } | null;
              audits?: Array<{
                id?: number;
                grade?: number | null;
                endAt?: string | null;
                closureType?: string | null;
              }>;
            }>;
          }>({
            endpoint,
            intraJwt: token,
            query: groupsQuery,
            variables: { login: myLogin },
            fetchImpl: params.fetchImpl,
            signal: params.signal,
          });

    if (!groupsRes.data?.group && groupsRes.errors.length > 0) {
      groupsRes = await runIntraGqlSafe({
        endpoint,
        intraJwt: token,
        query: groupsSimpleQuery,
        variables: { login: myLogin },
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      });
    }

    const programmesMap = new Map<string, StudentProgramme>();
    const enrolledKeys = new Set<string>();
    const myLoginLower = myLogin.toLowerCase();

    for (const row of coreRes.data?.enrollments ?? []) {
      const ev = row.event;
      if (!ev || !ev.id) continue;
      const prog = deriveProgrammeFromPath(ev.path, ev.object?.name);
      enrolledKeys.add(prog.key);
      if (!programmesMap.has(prog.key)) {
        const endMs = ev.endAt ? Date.parse(ev.endAt) : NaN;
        const isActive = Number.isNaN(endMs) || endMs > Date.now();
        programmesMap.set(prog.key, {
          eventId: Number(ev.id),
          path: ev.path || "",
          name: prog.label,
          level: typeof row.level === "number" ? row.level : null,
          isActive,
        });
      }
    }

    if (enrolledKeys.size === 0) {
      enrolledKeys.add("module");
    }

    const progressByObjectId = new Map<
      number,
      { grade: number | null; isDone: boolean; path: string | null; updatedAt: string | null }
    >();
    const progressByCompactKey = new Map<
      string,
      { grade: number | null; isDone: boolean; path: string | null; updatedAt: string | null }
    >();

    const allProgressRows = [
      ...(latestProgRes.data?.latest_progress ?? []),
      ...(progRes.data?.progress ?? []),
    ];

    for (const row of allProgressRows) {
      if (!row.objectId && !row.object?.name) continue;
      if (row.userLogin && row.userLogin.toLowerCase() !== myLoginLower) continue;
      if (myId !== null && typeof row.userId === "number" && row.userId !== myId) continue;

      const rowTime = row.updatedAt ? Date.parse(row.updatedAt) : 0;
      const record = {
        grade: typeof row.grade === "number" ? row.grade : null,
        isDone: Boolean(row.isDone),
        path: row.path ?? null,
        updatedAt: row.updatedAt ?? null,
      };

      const objectId = row.objectId ? Number(row.objectId) : null;
      if (objectId) {
        const existing = progressByObjectId.get(objectId);
        const existingTime = existing?.updatedAt ? Date.parse(existing.updatedAt) : -1;
        if (!existing || rowTime >= existingTime) {
          progressByObjectId.set(objectId, record);
        }
      }

      const compactName = row.object?.name ? compactProjectKey(row.object.name) : "";
      if (compactName) {
        const existing = progressByCompactKey.get(compactName);
        const existingTime = existing?.updatedAt ? Date.parse(existing.updatedAt) : -1;
        if (!existing || rowTime >= existingTime) {
          progressByCompactKey.set(compactName, record);
        }
      }
    }

    const groupByObjectId = new Map<
      number,
      {
        status: string | null;
        path: string | null;
        pendingAuditCount: number;
        updatedAt: string | null;
      }
    >();
    const groupByCompactKey = new Map<
      string,
      {
        status: string | null;
        path: string | null;
        pendingAuditCount: number;
        updatedAt: string | null;
      }
    >();

    for (const grp of groupsRes.data?.group ?? []) {
      const objectId = grp.object?.id ? Number(grp.object.id) : null;
      const compactName = grp.object?.name ? compactProjectKey(grp.object.name) : "";
      if (!objectId && !compactName) continue;

      const pendingAuditCount = (grp.audits ?? []).filter((a) => {
        if (a.grade !== null && a.grade !== undefined) return false;
        const closure = (a.closureType ?? "").trim().toLowerCase();
        if (closure === "expired" || closure === "cancelled" || closure === "unused") {
          return false;
        }
        return true;
      }).length;

      const entry = {
        status: grp.status ?? null,
        path: grp.path ?? null,
        pendingAuditCount,
        updatedAt: grp.createdAt ?? null,
      };
      if (objectId && !groupByObjectId.has(objectId)) {
        groupByObjectId.set(objectId, entry);
      }
      if (compactName && !groupByCompactKey.has(compactName)) {
        groupByCompactKey.set(compactName, entry);
      }
    }

    const xpByObjectId = new Map<number, number>();
    const xpByCompactKey = new Map<string, number>();
    for (const tx of xpRes.data?.transaction ?? []) {
      if (myId !== null && typeof tx.userId === "number" && tx.userId !== myId) continue;
      const objectId = tx.objectId ?? tx.object?.id;
      const amount = Number(tx.amount) || 0;
      if (amount <= 0) continue;
      if (objectId) {
        xpByObjectId.set(Number(objectId), (xpByObjectId.get(Number(objectId)) ?? 0) + amount);
      }
      const compactName = tx.object?.name ? compactProjectKey(tx.object.name) : "";
      if (compactName) {
        xpByCompactKey.set(compactName, (xpByCompactKey.get(compactName) ?? 0) + amount);
      }
    }

    const projectBySlug = new Map<string, ProjectSummaryItem>();
    let catalogList: CachedProjectCatalogItem[];

    if (hasFreshCatalog && cachedCatalog) {
      catalogList = cachedCatalog.items;
    } else {
      const rawObjectsBySlug = new Map<
        string,
        Array<{
          id?: number;
          name?: string | null;
          type?: string | null;
          attrs?: unknown;
          parents?: Array<{
            parentId?: number | null;
            parent?: { id?: number; name?: string | null; type?: string | null } | null;
          }>;
        }>
      >();

      for (const obj of coreRes.data?.projects ?? []) {
        const rawName = obj.name?.trim();
        if (!rawName || !obj.id) continue;
        const slug = normalizeProjectSlug(rawName) || rawName.toLowerCase();
        if (!slug) continue;
        const list = rawObjectsBySlug.get(slug) ?? [];
        list.push(obj);
        rawObjectsBySlug.set(slug, list);
      }

      catalogList = [];
      const bySlug = new Map<string, CachedProjectCatalogItem>();
      const byCompactKey = new Map<string, CachedProjectCatalogItem>();

      for (const [slug, candidates] of rawObjectsBySlug.entries()) {
        const obj = pickAuthoritativeProjectObject(candidates);
        const rawName = obj?.name?.trim();
        if (!obj || !rawName || !obj.id) continue;
        const objectId = Number(obj.id);
        const compactName = compactProjectKey(rawName);
        const attrs = parseAttrsObject(obj.attrs);
        const objectIds = Array.from(
          new Set(
            candidates
              .map((c) => Number(c.id))
              .filter((id) => Number.isFinite(id) && id > 0)
          )
        );
        const item: CachedProjectCatalogItem = {
          objectId,
          objectIds: objectIds.length > 0 ? objectIds : [objectId],
          slug,
          rawName,
          title: formatProjectTitle(rawName),
          compactName,
          programme: deriveProgrammeFromObjectParents(obj.parents, attrs),
          description: extractDescriptionFromAttrs(attrs),
          metadata: extractProjectAttrsMetadata(attrs),
        };
        catalogList.push(item);
        bySlug.set(slug, item);
        if (compactName) byCompactKey.set(compactName, item);
      }

      if (useCatalogCache && catalogList.length > 0) {
        projectCatalogCache.set(baseDomain, {
          items: catalogList,
          bySlug,
          byCompactKey,
          expiresAtMs: Date.now() + PROJECT_CATALOG_CACHE_TTL_MS,
        });
      }
    }

    for (const item of catalogList) {
      let prog = progressByObjectId.get(item.objectId);
      for (const altId of item.objectIds) {
        const candidateProg = progressByObjectId.get(altId);
        if (!candidateProg) continue;
        const curTs = prog?.updatedAt ? Date.parse(prog.updatedAt) : -1;
        const candTs = candidateProg.updatedAt ? Date.parse(candidateProg.updatedAt) : -1;
        if (!prog || candTs >= curTs) prog = candidateProg;
      }
      if (!prog && item.compactName) {
        prog = progressByCompactKey.get(item.compactName);
      }

      let grp = groupByObjectId.get(item.objectId);
      for (const altId of item.objectIds) {
        const candidateGrp = groupByObjectId.get(altId);
        if (!candidateGrp) continue;
        if (!grp || candidateGrp.pendingAuditCount > grp.pendingAuditCount) {
          grp = candidateGrp;
        }
      }
      if (!grp && item.compactName) {
        grp = groupByCompactKey.get(item.compactName);
      }

      let xpEarned = 0;
      let foundXpById = false;
      for (const altId of item.objectIds) {
        const val = xpByObjectId.get(altId);
        if (typeof val === "number") {
          xpEarned += val;
          foundXpById = true;
        }
      }
      if (!foundXpById && item.compactName) {
        xpEarned = xpByCompactKey.get(item.compactName) ?? 0;
      }

      const pathHint = grp?.path || prog?.path || null;
      const programme = pathHint ? deriveProgrammeFromPath(pathHint) : item.programme;

      const inStudentProgramme = enrolledKeys.has(programme.key);
      const bucket = classifyProjectStatusBucket({
        inStudentProgramme,
        groupStatus: grp?.status,
        pendingAuditCount: grp?.pendingAuditCount,
        isDone: prog?.isDone ?? (xpEarned > 0 ? true : null),
        grade: prog?.grade ?? null,
        hasProgress: Boolean(prog),
      });

      projectBySlug.set(item.slug, {
        objectId: item.objectId,
        slug: item.slug,
        title: item.title,
        programmeKey: programme.key,
        programmeLabel: programme.label,
        inStudentProgramme,
        bucket,
        statusLabel: STATUS_BUCKET_LABELS[bucket],
        grade: prog?.grade ?? null,
        isDone: prog?.isDone ?? (xpEarned > 0),
        xpEarned,
        groupStatus: grp?.status ?? null,
        pendingAuditCount: grp?.pendingAuditCount ?? 0,
        updatedAt: prog?.updatedAt || grp?.updatedAt || null,
        description: item.description,
      });
    }

    for (const cat of catalogItems as ProjectsCatalogEntry[]) {
      if (!cat.slug || projectBySlug.has(cat.slug)) continue;
      const programme = cat.track
        ? { key: normalizeProjectSlug(cat.track) || "module", label: cat.track }
        : { key: "module", label: "Cursus Module" };
      const inStudentProgramme = enrolledKeys.has(programme.key);
      const bucket = inStudentProgramme ? "next_in_programme" : "other_tracks";
      projectBySlug.set(cat.slug, {
        objectId: null,
        slug: cat.slug,
        title: cat.title ? formatProjectTitle(cat.title) : formatProjectTitle(cat.slug),
        programmeKey: programme.key,
        programmeLabel: programme.label,
        inStudentProgramme,
        bucket,
        statusLabel: STATUS_BUCKET_LABELS[bucket],
        grade: null,
        isDone: false,
        xpEarned: 0,
        groupStatus: null,
        pendingAuditCount: 0,
        updatedAt: null,
        description: cat.description ?? null,
        fromCatalogOnly: true,
      });
    }

    const sortedProjects = sortProjectsByRelevance(Array.from(projectBySlug.values()));

    const sourceStatus = await import("./projects-source.js").then((m) =>
      m.getProjectsSourceConfig()
    );

    return {
      ok: true,
      data: {
        ok: true,
        login: myLogin,
        programmes: Array.from(programmesMap.values()),
        projects: sortedProjects,
        sourceConfigured: !sourceStatus.isDefaultPlaceholder,
        canManageConfig: params.canManageConfig,
        fetchedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load projects from Zone01.";
    return {
      ok: false,
      status: isIntraJwtErrorMessage(msg) ? 401 : 502,
      stale: isIntraJwtErrorMessage(msg),
      error: msg,
    };
  }
}

export async function fetchProjectDetailFromIntra(params: {
  slug: string;
  intraJwt: string;
  canManageConfig: boolean;
  forceRefreshSubject?: boolean;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<
  | { ok: true; data: ProjectDetailPayload }
  | { ok: false; status: number; stale: boolean; error: string }
> {
  const token = params.intraJwt.trim();
  if (!token) {
    return { ok: false, status: 401, stale: true, error: "Zone01 authentication required." };
  }

  const { baseDomain, endpoint } = getIntraEndpoint(params.intraDomain);
  const canonicalSlug = normalizeProjectSlug(params.slug) || params.slug.trim().toLowerCase();
  const compactTarget = compactProjectKey(params.slug);
  const ilikePattern = buildProjectIlikePattern(params.slug);

  try {
    const useCatalogCache = !params.fetchImpl;
    const cachedCatalog = useCatalogCache ? projectCatalogCache.get(baseDomain) : undefined;
    const cachedHit =
      cachedCatalog && cachedCatalog.expiresAtMs > Date.now()
        ? cachedCatalog.bySlug.get(canonicalSlug) ??
          (compactTarget ? cachedCatalog.byCompactKey.get(compactTarget) : undefined)
        : undefined;

    let myLogin = "";
    let myId: number | null = null;
    let matchedObject: {
      id?: number;
      name?: string | null;
      type?: string | null;
      attrs?: unknown;
      parents?: Array<{
        parentId?: number | null;
        parent?: { id?: number; name?: string | null; type?: string | null } | null;
      }>;
    } | null = null;
    let objectId: number | null = null;
    let objectIds: number[] = [];
    let title = formatProjectTitle(params.slug);
    let metadata: ProjectAttrsMetadata = {
      language: null,
      subjectPath: null,
      auditPath: null,
      requiredAuditRatio: null,
      auditDelaySeconds: null,
      preQuestions: [],
      postQuestions: [],
    };
    let defaultProg = { key: "module", label: "Cursus Module" };

    if (cachedHit) {
      const meRes = await runIntraGql<{
        me?: Array<{ id?: number; login?: string }>;
      }>({
        endpoint,
        intraJwt: token,
        query: `query ProjectDetailMe { me: user { id login } }`,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      });
      if (meRes.unauthorized) {
        return {
          ok: false,
          status: 401,
          stale: true,
          error: "Zone01 session expired or unauthorized.",
        };
      }
      const meRow = meRes.data?.me?.[0];
      myLogin = meRow?.login?.trim() || "";
      myId = typeof meRow?.id === "number" ? meRow.id : null;
      objectId = cachedHit.objectId;
      objectIds =
        cachedHit.objectIds.length > 0 ? cachedHit.objectIds : [cachedHit.objectId];
      title = cachedHit.title;
      metadata = cachedHit.metadata;
      defaultProg = cachedHit.programme;
      matchedObject = { id: cachedHit.objectId, name: cachedHit.rawName };
    } else {
      const lookupRes = await runIntraGql<{
        me?: Array<{ id?: number; login?: string }>;
        projects?: Array<{
          id?: number;
          name?: string | null;
          type?: string | null;
          attrs?: unknown;
          parents?: Array<{
            parentId?: number | null;
            parent?: { id?: number; name?: string | null; type?: string | null } | null;
          }>;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: `
          query ProjectTargetedObjectLookup($pattern: String!) {
            me: user {
              id
              login
            }
            projects: object(
              where: { type: { _eq: "project" }, name: { _ilike: $pattern } }
              order_by: { id: desc }
              limit: 40
            ) {
              id
              name
              type
              attrs
              parents {
                parentId
                parent {
                  id
                  name
                  type
                }
              }
            }
          }
        `,
        variables: { pattern: ilikePattern },
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      });

      let meAndProjects = lookupRes;
      if (meAndProjects.unauthorized) {
        return {
          ok: false,
          status: 401,
          stale: true,
          error: "Zone01 session expired or unauthorized.",
        };
      }

      if (!meAndProjects.data?.me && meAndProjects.errors.length > 0) {
        meAndProjects = await runIntraGql({
          endpoint,
          intraJwt: token,
          query: `
            query ProjectTargetedObjectLookupSimple($pattern: String!) {
              me: user {
                id
                login
              }
              projects: object(
                where: { type: { _eq: "project" }, name: { _ilike: $pattern } }
                order_by: { id: desc }
                limit: 40
              ) {
                id
                name
                type
                attrs
              }
            }
          `,
          variables: { pattern: ilikePattern },
          fetchImpl: params.fetchImpl,
          signal: params.signal,
        });
        if (meAndProjects.unauthorized) {
          return {
            ok: false,
            status: 401,
            stale: true,
            error: "Zone01 session expired or unauthorized.",
          };
        }
      }

      const meRow = meAndProjects.data?.me?.[0];
      myLogin = meRow?.login?.trim() || "";
      myId = typeof meRow?.id === "number" ? meRow.id : null;

      const candidateSet = new Set(
        buildSlugCandidates(params.slug).map((c) => c.toLowerCase())
      );
      candidateSet.add(canonicalSlug);

      const matchingObjects = (meAndProjects.data?.projects ?? []).filter((obj) => {
        const name = obj.name?.trim() || "";
        if (!name) return false;
        const normalized = normalizeProjectSlug(name);
        const compactName = compactProjectKey(name);
        return (
          (compactTarget && compactName === compactTarget) ||
          normalized === canonicalSlug ||
          candidateSet.has(name.toLowerCase()) ||
          candidateSet.has(normalized)
        );
      });

      matchedObject = pickAuthoritativeProjectObject(matchingObjects);
      objectId = matchedObject?.id ? Number(matchedObject.id) : null;
      objectIds = Array.from(
        new Set(
          matchingObjects
            .map((obj) => Number(obj.id))
            .filter((id) => Number.isFinite(id) && id > 0)
        )
      );
      if (objectId !== null && !objectIds.includes(objectId)) {
        objectIds.unshift(objectId);
      }
      title = matchedObject?.name
        ? formatProjectTitle(matchedObject.name)
        : formatProjectTitle(params.slug);
      const attrs = parseAttrsObject(matchedObject?.attrs);
      metadata = extractProjectAttrsMetadata(attrs);
      defaultProg = deriveProgrammeFromObjectParents(matchedObject?.parents, attrs);
    }

    if (!myLogin) {
      return {
        ok: false,
        status: 401,
        stale: true,
        error: "Unable to identify logged-in Zone01 student.",
      };
    }

    const auditPathCandidates = deriveAuditContentPathCandidates(
      metadata.subjectPath,
      metadata.auditPath
    );
    const hasExplicitAuditPath = Boolean(metadata.auditPath);

    const resolveAuditDocument = async () => {
      if (auditPathCandidates.length === 0) {
        return { payload: null, resolvedPath: metadata.auditPath };
      }
      let firstFailure: Awaited<ReturnType<typeof fetchZone01ContentMarkdown>> | null = null;
      for (const candidatePath of auditPathCandidates) {
        const res = await fetchZone01ContentMarkdown({
          slug: params.slug,
          contentPath: candidatePath,
          label: "Audit",
          forceRefresh: params.forceRefreshSubject,
          intraJwt: token,
          intraDomain: baseDomain,
          fetchImpl: params.fetchImpl,
        });
        if (res.found && res.content) {
          return { payload: res, resolvedPath: candidatePath };
        }
        if (!firstFailure) {
          firstFailure = res;
        }
      }
      return {
        payload: hasExplicitAuditPath ? firstFailure : null,
        resolvedPath: metadata.auditPath,
      };
    };

    const contentPromises = Promise.all([
      fetchZone01ContentMarkdown({
        slug: params.slug,
        contentPath: metadata.subjectPath,
        label: "Subject",
        forceRefresh: params.forceRefreshSubject,
        intraJwt: token,
        intraDomain: baseDomain,
        fetchImpl: params.fetchImpl,
      }),
      resolveAuditDocument(),
    ]);

    interface DetailRaw {
      attempts?: Array<{
        id?: number;
        grade?: number | null;
        isDone?: boolean | null;
        path?: string | null;
        createdAt?: string | null;
        updatedAt?: string | null;
      }>;
      myGroup?: Array<{
        id?: number;
        captainLogin?: string | null;
        status?: string | null;
        path?: string | null;
        createdAt?: string | null;
        members?: Array<{ userLogin?: string | null; accepted?: boolean | null }>;
        audits?: Array<{
          id?: number;
          auditorLogin?: string | null;
          grade?: number | null;
          endAt?: string | null;
          createdAt?: string | null;
          closureType?: string | null;
        }>;
      }>;
      xpTx?: Array<{
        amount?: number | null;
        userId?: number | null;
        objectId?: number | null;
        path?: string | null;
        object?: { id?: number; name?: string | null } | null;
      }>;
      completedProgress?: Array<{
        userLogin?: string | null;
        grade?: number | null;
        updatedAt?: string | null;
      }>;
      workingProgress?: Array<{
        userLogin?: string | null;
        grade?: number | null;
        updatedAt?: string | null;
      }>;
      activePeerGroups?: Array<{
        status?: string | null;
        createdAt?: string | null;
        captainLogin?: string | null;
        members?: Array<{ userLogin?: string | null }>;
      }>;
    }

    const hasObjectIds = objectIds.length > 0;
    const detailDataQuery = hasObjectIds
      ? `
      query ProjectDetailStudentAndPeers($objectIds: [Int!]!, $login: String!) {
        attempts: progress(
          where: { objectId: { _in: $objectIds }, userLogin: { _eq: $login } }
          order_by: { updatedAt: desc }
          limit: 50
        ) {
          id
          grade
          isDone
          path
          createdAt
          updatedAt
        }
        myGroup: group(
          where: { objectId: { _in: $objectIds }, members: { userLogin: { _eq: $login } } }
          order_by: { createdAt: desc }
          limit: 10
        ) {
          id
          captainLogin
          status
          path
          createdAt
          members {
            userLogin
            accepted
          }
          audits(order_by: { createdAt: desc }, limit: 20) {
            id
            auditorLogin
            grade
            endAt
            createdAt
            closureType
          }
        }
        xpTx: transaction(
          where: { type: { _eq: "xp" }, objectId: { _in: $objectIds } }
          limit: 50
        ) {
          amount
          userId
        }
        completedProgress: progress(
          where: { objectId: { _in: $objectIds }, isDone: { _eq: true }, grade: { _gte: 1 } }
          order_by: { updatedAt: desc }
          limit: 30
        ) {
          userLogin
          grade
          updatedAt
        }
        workingProgress: progress(
          where: { objectId: { _in: $objectIds }, isDone: { _eq: false } }
          order_by: { updatedAt: desc }
          limit: 30
        ) {
          userLogin
          grade
          updatedAt
        }
        activePeerGroups: group(
          where: { objectId: { _in: $objectIds } }
          order_by: { createdAt: desc }
          limit: 40
        ) {
          status
          createdAt
          captainLogin
          members {
            userLogin
          }
        }
      }
    `
      : null;

    const latestProgressPeersQuery = hasObjectIds
      ? `
      query ProjectDetailLatestProgressById($objectIds: [Int!]!) {
        latest_progress(
          where: { objectId: { _in: $objectIds } }
          order_by: { updatedAt: desc }
          limit: 80
        ) {
          objectId
          userId
          userLogin
          grade
          isDone
          path
          updatedAt
          object {
            id
            name
          }
        }
      }
    `
      : `
      query ProjectDetailLatestProgressByName($pattern: String!) {
        latest_progress(
          where: { object: { name: { _ilike: $pattern } } }
          order_by: { updatedAt: desc }
          limit: 80
        ) {
          userId
          userLogin
          grade
          isDone
          path
          updatedAt
          object {
            id
            name
          }
        }
      }
    `;

    const [[subject, auditResult], detailRes, latestProgressRes] = await Promise.all([
      contentPromises,
      detailDataQuery
        ? runIntraGqlSafe<DetailRaw>({
            endpoint,
            intraJwt: token,
            query: detailDataQuery,
            variables: { objectIds, login: myLogin },
            fetchImpl: params.fetchImpl,
            signal: params.signal,
          })
        : Promise.resolve({ data: null, errors: [], unauthorized: false }),
      runIntraGqlSafe<{
        latest_progress?: Array<{
          objectId?: number | null;
          userId?: number | null;
          userLogin?: string | null;
          grade?: number | null;
          isDone?: boolean | null;
          path?: string | null;
          updatedAt?: string | null;
          object?: { id?: number; name?: string | null } | null;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: latestProgressPeersQuery,
        variables: hasObjectIds ? { objectIds } : { pattern: ilikePattern },
        fetchImpl: params.fetchImpl,
        signal: params.signal,
        timeoutMs: 6000,
      }),
    ]);

    let raw: DetailRaw = detailRes.data ?? {};

    const needsSplitFallback = !detailRes.data || detailRes.errors.length > 0 || !hasObjectIds;
    if (needsSplitFallback) {
      const [
        attemptsFallbackRes,
        myGroupFallbackRes,
        xpFallbackRes,
        peerProgressFallbackRes,
        peerGroupsFallbackRes,
      ] = await Promise.all([
        !raw.attempts
          ? runIntraGqlSafe<{
              progress?: Array<{
                id?: number;
                objectId?: number | null;
                userId?: number | null;
                userLogin?: string | null;
                grade?: number | null;
                isDone?: boolean | null;
                path?: string | null;
                createdAt?: string | null;
                updatedAt?: string | null;
                object?: { id?: number; name?: string | null } | null;
              }>;
            }>({
              endpoint,
              intraJwt: token,
              query: hasObjectIds
                ? `
                  query ProjectAttemptsById($objectIds: [Int!]!, $login: String!) {
                    progress(
                      where: { objectId: { _in: $objectIds }, userLogin: { _eq: $login } }
                      order_by: { updatedAt: desc }
                      limit: 50
                    ) {
                      id
                      objectId
                      grade
                      isDone
                      path
                      createdAt
                      updatedAt
                    }
                  }
                `
                : `
                  query ProjectAttemptsByName($pattern: String!, $login: String!) {
                    progress(
                      where: { userLogin: { _eq: $login }, object: { name: { _ilike: $pattern } } }
                      order_by: { updatedAt: desc }
                      limit: 50
                    ) {
                      id
                      objectId
                      grade
                      isDone
                      path
                      createdAt
                      updatedAt
                      object { id name }
                    }
                  }
                `,
              variables: hasObjectIds ? { objectIds, login: myLogin } : { pattern: ilikePattern, login: myLogin },
              fetchImpl: params.fetchImpl,
              signal: params.signal,
              timeoutMs: 5000,
            })
          : Promise.resolve(null),
        !raw.myGroup
          ? runIntraGqlSafe<{
              group?: Array<{
                id?: number;
                captainLogin?: string | null;
                status?: string | null;
                path?: string | null;
                createdAt?: string | null;
                object?: { id?: number; name?: string | null } | null;
                members?: Array<{ userLogin?: string | null }>;
              }>;
            }>({
              endpoint,
              intraJwt: token,
              query: hasObjectIds
                ? `
                  query ProjectMyGroupById($objectIds: [Int!]!, $login: String!) {
                    group(
                      where: { objectId: { _in: $objectIds }, members: { userLogin: { _eq: $login } } }
                      order_by: { createdAt: desc }
                      limit: 10
                    ) {
                      id
                      captainLogin
                      status
                      path
                      createdAt
                      object { id name }
                      members { userLogin }
                    }
                  }
                `
                : `
                  query ProjectMyGroupByName($pattern: String!, $login: String!) {
                    group(
                      where: { members: { userLogin: { _eq: $login } }, object: { name: { _ilike: $pattern } } }
                      order_by: { createdAt: desc }
                      limit: 15
                    ) {
                      id
                      captainLogin
                      status
                      path
                      createdAt
                      object { id name }
                      members { userLogin }
                    }
                  }
                `,
              variables: hasObjectIds ? { objectIds, login: myLogin } : { pattern: ilikePattern, login: myLogin },
              fetchImpl: params.fetchImpl,
              signal: params.signal,
              timeoutMs: 5000,
            })
          : Promise.resolve(null),
        !raw.xpTx
          ? runIntraGqlSafe<{
              transaction?: Array<{
                amount?: number | null;
                userId?: number | null;
                objectId?: number | null;
                path?: string | null;
                object?: { id?: number; name?: string | null } | null;
              }>;
            }>({
              endpoint,
              intraJwt: token,
              query: hasObjectIds
                ? `
                  query ProjectXpById($objectIds: [Int!]!) {
                    transaction(where: { type: { _eq: "xp" }, objectId: { _in: $objectIds } }, limit: 50) {
                      amount
                      userId
                      objectId
                      path
                      object { id name }
                    }
                  }
                `
                : `
                  query ProjectXpByName($pattern: String!) {
                    transaction(where: { type: { _eq: "xp" }, object: { name: { _ilike: $pattern } } }, limit: 50) {
                      amount
                      userId
                      objectId
                      path
                      object { id name }
                    }
                  }
                `,
              variables: hasObjectIds ? { objectIds } : { pattern: ilikePattern },
              fetchImpl: params.fetchImpl,
              signal: params.signal,
              timeoutMs: 5000,
            })
          : Promise.resolve(null),
        !raw.completedProgress && !raw.workingProgress
          ? runIntraGqlSafe<{
              progress?: Array<{
                userLogin?: string | null;
                grade?: number | null;
                isDone?: boolean | null;
                path?: string | null;
                updatedAt?: string | null;
                object?: { id?: number; name?: string | null } | null;
              }>;
            }>({
              endpoint,
              intraJwt: token,
              query: hasObjectIds
                ? `
                  query ProjectPeerProgressById($objectIds: [Int!]!) {
                    progress(
                      where: { objectId: { _in: $objectIds } }
                      order_by: { updatedAt: desc }
                      limit: 120
                    ) {
                      objectId
                      userLogin
                      grade
                      isDone
                      path
                      updatedAt
                      object { id name }
                    }
                  }
                `
                : `
                  query ProjectPeerProgressByName($pattern: String!) {
                    progress(
                      where: { object: { name: { _ilike: $pattern } } }
                      order_by: { updatedAt: desc }
                      limit: 120
                    ) {
                      userLogin
                      grade
                      isDone
                      path
                      updatedAt
                      object { id name }
                    }
                  }
                `,
              variables: hasObjectIds ? { objectIds } : { pattern: ilikePattern },
              fetchImpl: params.fetchImpl,
              signal: params.signal,
              timeoutMs: 5000,
            })
          : Promise.resolve(null),
        !raw.activePeerGroups
          ? runIntraGqlSafe<{
              group?: Array<{
                status?: string | null;
                createdAt?: string | null;
                captainLogin?: string | null;
                path?: string | null;
                object?: { id?: number; name?: string | null } | null;
                members?: Array<{ userLogin?: string | null }>;
              }>;
            }>({
              endpoint,
              intraJwt: token,
              query: hasObjectIds
                ? `
                  query ProjectPeerGroupsById($objectIds: [Int!]!) {
                    group(
                      where: { objectId: { _in: $objectIds } }
                      order_by: { createdAt: desc }
                      limit: 80
                    ) {
                      status
                      createdAt
                      captainLogin
                      path
                      object { id name }
                      members { userLogin }
                    }
                  }
                `
                : `
                  query ProjectPeerGroupsByName($pattern: String!) {
                    group(
                      where: { object: { name: { _ilike: $pattern } } }
                      order_by: { createdAt: desc }
                      limit: 80
                    ) {
                      status
                      createdAt
                      captainLogin
                      path
                      object { id name }
                      members { userLogin }
                    }
                  }
                `,
              variables: hasObjectIds ? { objectIds } : { pattern: ilikePattern },
              fetchImpl: params.fetchImpl,
              signal: params.signal,
              timeoutMs: 5000,
            })
          : Promise.resolve(null),
      ]);

      const filteredAttempts = (attemptsFallbackRes?.data?.progress ?? []).filter((row) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          targetObjectIds: objectIds,
          objectId: row.objectId,
          objectName: row.object?.name,
          path: row.path,
        })
      );
      const filteredMyGroups = (myGroupFallbackRes?.data?.group ?? []).filter((grp) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          targetObjectIds: objectIds,
          objectId: grp.object?.id,
          objectName: grp.object?.name,
          path: grp.path,
        })
      );
      const filteredXp = (xpFallbackRes?.data?.transaction ?? []).filter((tx) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          targetObjectIds: objectIds,
          objectId: tx.objectId ?? tx.object?.id,
          objectName: tx.object?.name,
          path: tx.path,
        })
      );
      const peerProgRows = (peerProgressFallbackRes?.data?.progress ?? []).filter((row) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          targetObjectIds: objectIds,
          objectId: (row as { objectId?: number | null }).objectId ?? row.object?.id,
          objectName: row.object?.name,
          path: row.path,
        })
      );
      const peerGrpRows = (peerGroupsFallbackRes?.data?.group ?? []).filter((grp) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          targetObjectIds: objectIds,
          objectId: grp.object?.id,
          objectName: grp.object?.name,
          path: grp.path,
        })
      );

      raw = {
        ...raw,
        attempts: raw.attempts ?? filteredAttempts,
        myGroup: raw.myGroup ?? filteredMyGroups,
        xpTx: raw.xpTx ?? filteredXp,
        completedProgress:
          raw.completedProgress ??
          peerProgRows
            .filter((r) => Boolean(r.isDone) && typeof r.grade === "number" && r.grade >= 1)
            .map((r) => ({ userLogin: r.userLogin, grade: r.grade, updatedAt: r.updatedAt })),
        workingProgress:
          raw.workingProgress ??
          peerProgRows
            .filter((r) => r.isDone === false)
            .map((r) => ({ userLogin: r.userLogin, grade: r.grade, updatedAt: r.updatedAt })),
        activePeerGroups: raw.activePeerGroups ?? peerGrpRows,
      };
    }

    if (!matchedObject && !subject.found && (raw.attempts?.length ?? 0) === 0 && (raw.myGroup?.length ?? 0) === 0 && (latestProgressRes.data?.latest_progress?.length ?? 0) === 0) {
      return {
        ok: false,
        status: 404,
        stale: false,
        error: `Project "${params.slug}" was not found.`,
      };
    }

    const attempts: ProjectAttemptItem[] = (raw.attempts ?? []).map((a) => ({
      id: Number(a.id) || 0,
      grade: typeof a.grade === "number" ? a.grade : null,
      isDone: Boolean(a.isDone),
      path: a.path ?? null,
      createdAt: a.createdAt ?? null,
      updatedAt: a.updatedAt ?? null,
    }));

    const activeGroup = raw.myGroup?.[0] ?? null;
    let rawAudits = activeGroup?.audits ?? [];

    if (activeGroup?.id && rawAudits.length === 0) {
      const auditRes = await runIntraGqlSafe<{
        audit?: Array<{
          id?: number;
          auditorLogin?: string | null;
          grade?: number | null;
          endAt?: string | null;
          createdAt?: string | null;
          closureType?: string | null;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: `
          query ProjectGroupAudits($groupId: Int!) {
            audit(where: { groupId: { _eq: $groupId } }, order_by: { createdAt: desc }, limit: 20) {
              id
              auditorLogin
              grade
              endAt
              createdAt
            }
          }
        `,
        variables: { groupId: Number(activeGroup.id) },
        fetchImpl: params.fetchImpl,
        signal: params.signal,
        timeoutMs: 5000,
      });
      if (Array.isArray(auditRes.data?.audit)) {
        rawAudits = auditRes.data.audit;
      }
    }

    const xpEarned = (raw.xpTx ?? []).reduce((sum, tx) => {
      if (myId !== null && typeof tx.userId === "number" && tx.userId !== myId) {
        return sum;
      }
      return sum + (Number(tx.amount) || 0);
    }, 0);

    const myLoginLower = myLogin.toLowerCase();
    const completedMap = new Map<string, { login: string; grade: number | null; updatedAt: string | null }>();
    const workingMap = new Map<string, { login: string; status: string; updatedAt: string | null }>();

    for (const lp of latestProgressRes.data?.latest_progress ?? []) {
      const matches = matchesProjectObjectOrPath({
        targetCompactKey: compactTarget,
        targetObjectId: objectId,
        targetObjectIds: objectIds,
        objectId: lp.objectId ?? lp.object?.id,
        objectName: lp.object?.name,
        path: lp.path,
      });
      if (!matches && (lp.objectId || lp.object?.name || lp.path)) continue;

      const login = lp.userLogin?.trim();
      if (!login) continue;

      if (login.toLowerCase() === myLoginLower && attempts.length === 0) {
        attempts.push({
          id: 0,
          grade: typeof lp.grade === "number" ? lp.grade : null,
          isDone: Boolean(lp.isDone),
          path: lp.path ?? null,
          createdAt: lp.updatedAt ?? null,
          updatedAt: lp.updatedAt ?? null,
        });
      }

      if (login.toLowerCase() === myLoginLower) continue;

      const key = login.toLowerCase();
      const grade = typeof lp.grade === "number" ? lp.grade : null;
      if (lp.isDone && (grade === null || grade >= 1)) {
        if (!completedMap.has(key)) {
          completedMap.set(key, {
            login,
            grade,
            updatedAt: lp.updatedAt ?? null,
          });
        }
      } else if (lp.isDone === false) {
        if (!completedMap.has(key) && !workingMap.has(key)) {
          workingMap.set(key, {
            login,
            status: "working",
            updatedAt: lp.updatedAt ?? null,
          });
        }
      }
    }

    for (const p of raw.completedProgress ?? []) {
      const login = p.userLogin?.trim();
      if (!login || login.toLowerCase() === myLoginLower || completedMap.has(login.toLowerCase())) continue;
      completedMap.set(login.toLowerCase(), {
        login,
        grade: typeof p.grade === "number" ? p.grade : null,
        updatedAt: p.updatedAt ?? null,
      });
    }

    for (const p of raw.workingProgress ?? []) {
      const login = p.userLogin?.trim();
      if (
        !login ||
        login.toLowerCase() === myLoginLower ||
        completedMap.has(login.toLowerCase()) ||
        workingMap.has(login.toLowerCase())
      ) {
        continue;
      }
      workingMap.set(login.toLowerCase(), {
        login,
        status: "working",
        updatedAt: p.updatedAt ?? null,
      });
    }

    for (const grp of raw.activePeerGroups ?? []) {
      const statusLower = (grp.status ?? "").trim().toLowerCase();
      const memberLogins = new Set<string>();
      for (const m of grp.members ?? []) {
        const l = m.userLogin?.trim();
        if (l) memberLogins.add(l);
      }
      if (grp.captainLogin?.trim()) {
        memberLogins.add(grp.captainLogin.trim());
      }

      for (const login of memberLogins) {
        const key = login.toLowerCase();
        if (key === myLoginLower) continue;
        if (statusLower === "finished") {
          workingMap.delete(key);
          if (!completedMap.has(key)) {
            completedMap.set(key, {
              login,
              grade: null,
              updatedAt: grp.createdAt ?? null,
            });
          }
        } else if (statusLower === "setup" || statusLower === "working" || statusLower === "audit") {
          if (!completedMap.has(key) && !workingMap.has(key)) {
            workingMap.set(key, {
              login,
              status: statusLower,
              updatedAt: grp.createdAt ?? null,
            });
          }
        }
      }
    }

    const allLoginsToResolve = [
      ...(activeGroup?.members ?? []).map((m) => m.userLogin || ""),
      ...rawAudits.map((a) => a.auditorLogin || ""),
      ...Array.from(completedMap.values()).map((c) => c.login),
      ...Array.from(workingMap.values()).map((w) => w.login),
    ].filter(Boolean);

    const profileMap = await fetchPublicProfilesByLogins({
      logins: allLoginsToResolve,
      intraJwt: token,
      endpoint,
      baseDomain,
      fetchImpl: params.fetchImpl,
      signal: params.signal,
    });

    const members: ProjectGroupMemberItem[] = (activeGroup?.members ?? [])
      .map((m) => {
        const login = m.userLogin?.trim() || "";
        if (!login) return null;
        const profile = profileMap.get(login.toLowerCase());
        return {
          login,
          displayName: profile?.displayName ?? null,
          avatarUrl: profile?.avatarUrl ?? null,
          isCaptain: activeGroup?.captainLogin?.toLowerCase() === login.toLowerCase(),
          accepted: typeof m.accepted === "boolean" ? m.accepted : null,
        };
      })
      .filter((m): m is ProjectGroupMemberItem => Boolean(m));

    const auditors: ProjectAuditorItem[] = rawAudits
      .map((a) => {
        const auditorLogin = a.auditorLogin?.trim() || "";
        if (!auditorLogin) return null;
        const profile = profileMap.get(auditorLogin.toLowerCase());
        const grade = typeof a.grade === "number" ? a.grade : null;
        let verdict: "passed" | "failed" | "pending" = "pending";
        if (grade !== null) {
          verdict = grade >= 1 ? "passed" : "failed";
        }
        return {
          auditId: Number(a.id) || 0,
          auditorLogin,
          displayName: profile?.displayName ?? null,
          avatarUrl: profile?.avatarUrl ?? null,
          grade,
          closureType: a.closureType ?? null,
          verdict,
          createdAt: a.createdAt ?? null,
          endAt: a.endAt ?? null,
        };
      })
      .filter((a): a is ProjectAuditorItem => Boolean(a));

    const pendingAuditCount = auditors.filter((a) => a.verdict === "pending").length;
    const latestAttempt = attempts[0] ?? null;
    const finalGrade =
      latestAttempt?.grade ??
      attempts.find((a) => typeof a.grade === "number")?.grade ??
      null;

    const bucket = classifyProjectStatusBucket({
      inStudentProgramme: true,
      groupStatus: activeGroup?.status,
      pendingAuditCount,
      isDone: latestAttempt?.isDone ?? (xpEarned > 0 ? true : null),
      grade: finalGrade,
      hasProgress: attempts.length > 0,
    });

    const hasStartedOrSubmitted =
      attempts.length > 0 || Boolean(activeGroup) || xpEarned > 0;

    const pathHint = activeGroup?.path || latestAttempt?.path || null;
    const programme = pathHint ? deriveProgrammeFromPath(pathHint) : defaultProg;

    const completedPeers: ProjectPeerItem[] = Array.from(completedMap.values())
      .slice(0, 18)
      .map((item) => {
        const profile = profileMap.get(item.login.toLowerCase());
        return {
          login: item.login,
          displayName: profile?.displayName ?? null,
          avatarUrl: profile?.avatarUrl ?? null,
          status: "completed",
          grade: item.grade,
          updatedAt: item.updatedAt,
        };
      });

    const workingPeers: ProjectPeerItem[] = Array.from(workingMap.values())
      .slice(0, 18)
      .map((item) => {
        const profile = profileMap.get(item.login.toLowerCase());
        return {
          login: item.login,
          displayName: profile?.displayName ?? null,
          avatarUrl: profile?.avatarUrl ?? null,
          status: item.status,
          grade: null,
          updatedAt: item.updatedAt,
        };
      });

    const audit = auditResult.payload;
    const responseMetadata: ProjectAttrsMetadata =
      auditResult.resolvedPath !== metadata.auditPath
        ? { ...metadata, auditPath: auditResult.resolvedPath }
        : metadata;

    return {
      ok: true,
      data: {
        ok: true,
        slug: canonicalSlug,
        title,
        objectId,
        programmeLabel: programme.label,
        bucket,
        statusLabel: STATUS_BUCKET_LABELS[bucket],
        hasStartedOrSubmitted,
        finalGrade,
        xpEarned,
        metadata: responseMetadata,
        group: activeGroup
          ? {
              id: Number(activeGroup.id) || 0,
              captainLogin: activeGroup.captainLogin || "",
              status: activeGroup.status || "setup",
              path: activeGroup.path ?? null,
              createdAt: activeGroup.createdAt ?? null,
              members,
            }
          : null,
        attempts,
        auditors,
        peers: {
          completed: completedPeers,
          working: workingPeers,
        },
        subject,
        audit,
        canManageConfig: params.canManageConfig,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load project details.";
    return {
      ok: false,
      status: isIntraJwtErrorMessage(msg) ? 401 : 502,
      stale: isIntraJwtErrorMessage(msg),
      error: msg,
    };
  }
}
