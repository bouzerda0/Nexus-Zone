import { env } from "./env.js";
import {
  isIntraJwtErrorMessage,
  normalizeZone01AvatarUrl,
} from "./audit-notifications.js";
import {
  extractSubjectMeta,
  fetchZone01Readme,
  type Zone01SubjectMeta,
} from "./projects-source.js";
import {
  STATUS_BUCKET_LABELS,
  buildSlugCandidates,
  classifyProjectStatusBucket,
  compactProjectKey,
  deriveProgrammeFromPath,
  formatProjectTitle,
  normalizeProjectSlug,
  sortProjectsByRelevance,
  type ProjectAttemptItem,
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

async function runIntraGqlSafe<T>(params: Parameters<typeof runIntraGql<T>>[0]): Promise<{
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
  objectId?: number | null;
  objectName?: string | null;
  path?: string | null;
}): boolean {
  if (
    params.targetObjectId !== null &&
    typeof params.objectId === "number" &&
    params.objectId === params.targetObjectId
  ) {
    return true;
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

interface PublicProfileEntry {
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
}

async function fetchPublicProfilesByLogins(params: {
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

  const pvRes = await runIntraGql<{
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
    variables: { logins: cleanLogins },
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
      result.set(login.toLowerCase(), {
        login,
        displayName: fullName || null,
        avatarUrl: normalizeZone01AvatarUrl(row.avatarUrl, params.baseDomain),
      });
    }
  }

  const missing = cleanLogins.filter((l) => !result.has(l.toLowerCase()));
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

  const euRes = await runIntraGql<{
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
      result.set(login.toLowerCase(), {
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

  const coreQuery = `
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
        order_by: { id: asc }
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
        order_by: { id: asc }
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

  try {
    const [coreInitial, latestProgRes, progRes, xpRes, catalogItems] = await Promise.all([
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

    let groupsRes = await runIntraGqlSafe<{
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

    for (const obj of coreRes.data?.projects ?? []) {
      const rawName = obj.name?.trim();
      if (!rawName || !obj.id) continue;
      const objectId = Number(obj.id);
      const slug = normalizeProjectSlug(rawName) || rawName.toLowerCase();
      const compactName = compactProjectKey(rawName);
      if (!slug || projectBySlug.has(slug)) continue;

      const attrs = parseAttrsObject(obj.attrs);
      const prog =
        progressByObjectId.get(objectId) ??
        (compactName ? progressByCompactKey.get(compactName) : undefined);
      const grp =
        groupByObjectId.get(objectId) ??
        (compactName ? groupByCompactKey.get(compactName) : undefined);
      const xpEarned =
        xpByObjectId.get(objectId) ??
        (compactName ? xpByCompactKey.get(compactName) : undefined) ??
        0;

      const pathHint = grp?.path || prog?.path || null;
      const programme = pathHint
        ? deriveProgrammeFromPath(pathHint)
        : deriveProgrammeFromObjectParents(obj.parents, attrs);

      const inStudentProgramme = enrolledKeys.has(programme.key);
      const bucket = classifyProjectStatusBucket({
        inStudentProgramme,
        groupStatus: grp?.status,
        pendingAuditCount: grp?.pendingAuditCount,
        isDone: prog?.isDone ?? (xpEarned > 0 ? true : null),
        grade: prog?.grade ?? null,
        hasProgress: Boolean(prog),
      });

      projectBySlug.set(slug, {
        objectId,
        slug,
        title: formatProjectTitle(rawName),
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
        description: extractDescriptionFromAttrs(attrs),
      });
    }

    const sortedProjects = sortProjectsByRelevance(Array.from(projectBySlug.values()));

    return {
      ok: true,
      data: {
        ok: true,
        login: myLogin,
        programmes: Array.from(programmesMap.values()),
        projects: sortedProjects,
        sourceConfigured: true,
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
          query ProjectObjectLookup {
            me: user {
              id
              login
            }
            projects: object(
              where: { type: { _eq: "project" } }
              order_by: { id: asc }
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
        `,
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
          query ProjectObjectLookupSimple {
            me: user {
              id
              login
            }
            projects: object(
              where: { type: { _eq: "project" } }
              order_by: { id: asc }
              limit: 1500
            ) {
              id
              name
              type
              attrs
            }
          }
        `,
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

    const candidateSet = new Set(
      buildSlugCandidates(params.slug).map((c) => c.toLowerCase())
    );
    candidateSet.add(canonicalSlug);

    const matchedCandidates = (meAndProjects.data?.projects ?? []).filter((obj) => {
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

    const pickBestObject = (rows: typeof matchedCandidates) => {
      if (rows.length === 0) return null;
      const withSubject = rows.filter((row) => {
        const meta = extractSubjectMeta(parseAttrsObject(row.attrs));
        return Boolean(meta.subjectPath);
      });
      const pool = withSubject.length > 0 ? withSubject : rows;
      return [...pool].sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0))[0] ?? null;
    };

    let matchedObject = pickBestObject(matchedCandidates);

    if (!matchedObject && ilikePattern !== "%") {
      const nameFallbackRes = await runIntraGqlSafe<{
        object?: Array<{
          id?: number;
          name?: string | null;
          type?: string | null;
          attrs?: unknown;
        }>;
      }>({
        endpoint,
        intraJwt: token,
        query: `
          query ProjectObjectNameFallback($pattern: String!) {
            object(where: { name: { _ilike: $pattern } }, limit: 40) {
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
        timeoutMs: 5000,
      });

      const fallbackObjects = (nameFallbackRes.data?.object ?? []).filter((obj) => {
        const name = obj.name?.trim() || "";
        return Boolean(name && compactTarget && compactProjectKey(name) === compactTarget);
      });
      matchedObject = pickBestObject(fallbackObjects) ?? matchedObject;
    }

    const objectId = matchedObject?.id ? Number(matchedObject.id) : null;
    const title = matchedObject?.name
      ? formatProjectTitle(matchedObject.name)
      : formatProjectTitle(params.slug);
    const attrs = parseAttrsObject(matchedObject?.attrs);
    const defaultProg = deriveProgrammeFromObjectParents(matchedObject?.parents, attrs);
    const subjectMeta: Zone01SubjectMeta = extractSubjectMeta(attrs);

    const [subjectReadme, auditReadme] = await Promise.all([
      fetchZone01Readme({
        kind: "subject",
        slug: params.slug,
        contentPath: subjectMeta.subjectPath,
        intraJwt: token,
        forceRefresh: params.forceRefreshSubject,
        fetchImpl: params.fetchImpl,
      }),
      subjectMeta.auditPath
        ? fetchZone01Readme({
            kind: "audit",
            slug: params.slug,
            contentPath: subjectMeta.auditPath,
            intraJwt: token,
            forceRefresh: params.forceRefreshSubject,
            fetchImpl: params.fetchImpl,
          })
        : Promise.resolve(null),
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

    const detailDataQuery = objectId
      ? `
      query ProjectDetailStudentAndPeers($objectId: Int!, $login: String!) {
        attempts: progress(
          where: { objectId: { _eq: $objectId }, userLogin: { _eq: $login } }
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
          where: { objectId: { _eq: $objectId }, members: { userLogin: { _eq: $login } } }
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
          where: { type: { _eq: "xp" }, objectId: { _eq: $objectId } }
          limit: 50
        ) {
          amount
          userId
        }
        completedProgress: progress(
          where: { objectId: { _eq: $objectId }, isDone: { _eq: true }, grade: { _gte: 1 } }
          order_by: { updatedAt: desc }
          limit: 30
        ) {
          userLogin
          grade
          updatedAt
        }
        workingProgress: progress(
          where: { objectId: { _eq: $objectId }, isDone: { _eq: false } }
          order_by: { updatedAt: desc }
          limit: 30
        ) {
          userLogin
          grade
          updatedAt
        }
        activePeerGroups: group(
          where: { objectId: { _eq: $objectId } }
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

    const latestProgressPeersQuery = objectId
      ? `
      query ProjectDetailLatestProgressById($objectId: Int!) {
        latest_progress(
          where: { objectId: { _eq: $objectId } }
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

    const [detailRes, latestProgressRes] = await Promise.all([
      detailDataQuery
        ? runIntraGqlSafe<DetailRaw>({
            endpoint,
            intraJwt: token,
            query: detailDataQuery,
            variables: { objectId, login: myLogin },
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
        variables: objectId ? { objectId } : { pattern: ilikePattern },
        fetchImpl: params.fetchImpl,
        signal: params.signal,
        timeoutMs: 6000,
      }),
    ]);

    let raw: DetailRaw = detailRes.data ?? {};

    const needsSplitFallback = !detailRes.data || detailRes.errors.length > 0 || !objectId;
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
              query: objectId
                ? `
                  query ProjectAttemptsById($objectId: Int!, $login: String!) {
                    progress(
                      where: { objectId: { _eq: $objectId }, userLogin: { _eq: $login } }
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
              variables: objectId ? { objectId, login: myLogin } : { pattern: ilikePattern, login: myLogin },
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
              query: objectId
                ? `
                  query ProjectMyGroupById($objectId: Int!, $login: String!) {
                    group(
                      where: { objectId: { _eq: $objectId }, members: { userLogin: { _eq: $login } } }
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
              variables: objectId ? { objectId, login: myLogin } : { pattern: ilikePattern, login: myLogin },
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
              query: objectId
                ? `
                  query ProjectXpById($objectId: Int!) {
                    transaction(where: { type: { _eq: "xp" }, objectId: { _eq: $objectId } }, limit: 50) {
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
              variables: objectId ? { objectId } : { pattern: ilikePattern },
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
              query: objectId
                ? `
                  query ProjectPeerProgressById($objectId: Int!) {
                    progress(
                      where: { objectId: { _eq: $objectId } }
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
              variables: objectId ? { objectId } : { pattern: ilikePattern },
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
              query: objectId
                ? `
                  query ProjectPeerGroupsById($objectId: Int!) {
                    group(
                      where: { objectId: { _eq: $objectId } }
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
              variables: objectId ? { objectId } : { pattern: ilikePattern },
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
          objectId: row.objectId,
          objectName: row.object?.name,
          path: row.path,
        })
      );
      const filteredMyGroups = (myGroupFallbackRes?.data?.group ?? []).filter((grp) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          objectId: grp.object?.id,
          objectName: grp.object?.name,
          path: grp.path,
        })
      );
      const filteredXp = (xpFallbackRes?.data?.transaction ?? []).filter((tx) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          objectId: tx.objectId ?? tx.object?.id,
          objectName: tx.object?.name,
          path: tx.path,
        })
      );
      const peerProgRows = (peerProgressFallbackRes?.data?.progress ?? []).filter((row) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
          objectId: (row as { objectId?: number | null }).objectId ?? row.object?.id,
          objectName: row.object?.name,
          path: row.path,
        })
      );
      const peerGrpRows = (peerGroupsFallbackRes?.data?.group ?? []).filter((grp) =>
        matchesProjectObjectOrPath({
          targetCompactKey: compactTarget,
          targetObjectId: objectId,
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

    if (!matchedObject && !subjectReadme.found && (raw.attempts?.length ?? 0) === 0 && (raw.myGroup?.length ?? 0) === 0 && (latestProgressRes.data?.latest_progress?.length ?? 0) === 0) {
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
        subject: {
          configured: subjectReadme.configured,
          found: subjectReadme.found,
          kind: "subject",
          slug: canonicalSlug,
          matchedSlug: matchedObject?.name ? normalizeProjectSlug(matchedObject.name) : canonicalSlug,
          sourceUrl: subjectReadme.sourceUrl,
          rawUrl: subjectReadme.sourceUrl,
          attemptedUrl: subjectReadme.sourceUrl,
          content: subjectReadme.content,
          fetchedAt: subjectReadme.fetchedAt,
          cached: subjectReadme.cached,
          error: subjectReadme.error,
          status: subjectReadme.status,
          contentType: subjectReadme.contentType,
          authRequired: subjectReadme.authRequired,
        },
        audit: auditReadme
          ? {
              configured: auditReadme.configured,
              found: auditReadme.found,
              kind: "audit",
              slug: canonicalSlug,
              matchedSlug: matchedObject?.name ? normalizeProjectSlug(matchedObject.name) : canonicalSlug,
              sourceUrl: auditReadme.sourceUrl,
              rawUrl: auditReadme.sourceUrl,
              attemptedUrl: auditReadme.sourceUrl,
              content: auditReadme.content,
              fetchedAt: auditReadme.fetchedAt,
              cached: auditReadme.cached,
              error: auditReadme.error,
              status: auditReadme.status,
              contentType: auditReadme.contentType,
              authRequired: auditReadme.authRequired,
            }
          : null,
        subjectMeta: {
          subjectPath: subjectMeta.subjectPath,
          auditPath: subjectMeta.auditPath,
          language: subjectMeta.language,
          requiredAuditRatio: subjectMeta.requiredAuditRatio,
          auditDelaySeconds: subjectMeta.auditDelaySeconds,
          preQuestions: subjectMeta.preQuestions,
          postQuestions: subjectMeta.postQuestions,
        },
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
