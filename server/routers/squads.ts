import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, authedQuery, rateLimitedAuthedMutation } from "../middleware.js";
import { getDb } from "../queries/connection.js";
import { squadPosts, squadRequests, users, notifications } from "../../db/schema.js";
import { eq, and, desc, sql } from "drizzle-orm";
import { env } from "../lib/env.js";
import {
  fetchPublicProfilesByLogins,
  pickAuthoritativeProjectObject,
  runIntraGqlSafe,
} from "../lib/projects-graphql.js";
import { publicUserColumns } from "../lib/public-user.js";
import {
  collectGroupLogins,
  deriveSquadAuditSummary,
  findMissingProfileLogins,
  normalizeLogin,
  normalizeProjectSlug,
  parseGroupMaxSize,
  parseSquadAttrs,
  resolveSquadLeaderAndMembers,
  resolveSquadLifecycle,
  type ProfileLookupEntry,
  type RawGroupAudit,
  type RawSquadGroup,
  type SquadAuditorEntry,
  type SquadLifecycleStage,
} from "../../src/lib/squads.js";
import {
  loadCachedAuditsForGroupIds,
  loadCachedOutcomesForGroups,
  resolveOutcomeFromCache,
  syncUserProjectOutcomesAndAudits,
  upsertGroupAuditCache,
} from "../lib/project-outcomes-cache.js";

// ─── Language Detection Constants ────────────────────────────────────

const GO_PROJECT_NAMES = new Set([
  "net-cat", "lem-in", "ascii-art", "ascii-art-web", "ascii-art-output",
  "ascii-art-color", "ascii-art-reverse", "ascii-art-fs", "math-skills",
  "go-reloaded", "groupie-tracker", "forum", "bomberman-dom", "smart-road",
  "road-intersection", "push-swap", "lem-in", "net-cat", "bomberman",
  "group-ie", "forum-advanced-features", "forum-authentication",
  "forum-image-upload", "forum-moderation", "forum-security",
  "ascii-art-justify", "my-ls", "tetris-optimizer", "guess-it-1",
  "guess-it-2", "linear-stats", "ascii-art-web-dockerize",
  "ascii-art-web-stylize", "ascii-art-web-export-file",
]);

const JS_PROJECT_NAMES = new Set([
  "graphql", "make-your-game", "mini-framework", "social-network",
  "real-time-forum", "real-time-forum-typing-in-progress",
  "mini-framework", "make-your-game-score-handling",
  "make-your-game-different-maps", "make-your-game-history",
  "graphql-project",
]);

const RUST_PROJECT_NAMES = new Set([
  "my-ls-1", "ownership", "copy", "borrow", "lifetimes",
  "loan", "shopping-mall", "rust-piscine",
]);

const JAVA_PROJECT_NAMES = new Set([
  "java-piscine", "java-checkpoint",
]);

const SHELL_PROJECT_NAMES = new Set([
  "0-shell", "mini-shell",
]);

type SquadLanguage = "Golang" | "JavaScript" | "Rust" | "Java" | "Shell" | "Other";

function detectLanguage(path: string, name: string): SquadLanguage {
  const lowerPath = (path || "").toLowerCase();
  const pathSlug = normalizeProjectSlug(lowerPath.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean).pop());
  const nameSlug = normalizeProjectSlug(name);

  if (lowerPath.includes("/golang/") || lowerPath.includes("/go/") || lowerPath.includes("/piscine-go/")) return "Golang";
  if (lowerPath.includes("/javascript/") || lowerPath.includes("/js/") || lowerPath.includes("/piscine-js/")) return "JavaScript";
  if (lowerPath.includes("/rust/") || lowerPath.includes("/piscine-rust/")) return "Rust";
  if (lowerPath.includes("/java/") || lowerPath.includes("/piscine-java/")) return "Java";

  const matches = (set: Set<string>) => set.has(pathSlug) || set.has(nameSlug);
  if (matches(SHELL_PROJECT_NAMES) || pathSlug.endsWith("-shell") || nameSlug.endsWith("-shell")) return "Shell";
  if (matches(GO_PROJECT_NAMES)) return "Golang";
  if (matches(JS_PROJECT_NAMES)) return "JavaScript";
  if (matches(RUST_PROJECT_NAMES)) return "Rust";
  if (matches(JAVA_PROJECT_NAMES)) return "Java";

  if (nameSlug.startsWith("go-")) return "Golang";
  if (nameSlug.startsWith("js-") || nameSlug.includes("javascript")) return "JavaScript";
  if (nameSlug.includes("rust")) return "Rust";
  if (nameSlug.includes("java")) return "Java";

  return "Other";
}

const JS_TRACK_PROJECTS = [
  { id: "make-your-game", name: "Make Your Game", maxMembers: 2 },
  { id: "mini-framework", name: "Mini Framework", maxMembers: 3 },
  { id: "social-network", name: "Social Network", maxMembers: 3 },
  { id: "real-time-forum", name: "Real-time Forum", maxMembers: 2 },
  { id: "graphql-project", name: "GraphQL Project", maxMembers: 2 }
];

const GO_TRACK_PROJECTS = [
  { id: "bomberman", name: "Bomberman", maxMembers: 4 },
  { id: "group-ie", name: "Group-ie", maxMembers: 3 },
  { id: "lem-in", name: "Lem-in", maxMembers: 2 },
  { id: "net-cat", name: "Net-cat", maxMembers: 3 },
  { id: "forum", name: "Forum", maxMembers: 3 }
];

const VERIFIED_PROJECT_MAX_SIZES: ReadonlyArray<{ id: string; name?: string; maxMembers: number }> = [
  { id: "0-shell", name: "0 Shell", maxMembers: 2 },
  { id: "bomberman-dom", name: "Bomberman DOM", maxMembers: 4 },
  { id: "groupie-tracker", name: "Groupie Tracker", maxMembers: 3 },
  { id: "ascii-art-web", name: "Ascii Art Web", maxMembers: 3 },
  { id: "smart-road", name: "Smart Road", maxMembers: 2 },
  { id: "road-intersection", name: "Road Intersection", maxMembers: 2 },
  { id: "push-swap", name: "Push Swap", maxMembers: 2 },
  { id: "tetris-optimizer", name: "Tetris Optimizer", maxMembers: 2 },
  { id: "my-ls", name: "My LS", maxMembers: 2 },
  { id: "graphql", name: "GraphQL", maxMembers: 2 },
];

const MOCK_GUEST_POSTS: any[] = [];
const MOCK_GUEST_REQUESTS: any[] = [];

const PROJECT_MAX_SIZE_FALLBACK = new Map<string, number>(
  [...JS_TRACK_PROJECTS, ...GO_TRACK_PROJECTS, ...VERIFIED_PROJECT_MAX_SIZES].flatMap((project) => {
    const entries: Array<readonly [string, number]> = [
      [normalizeProjectSlug(project.id), project.maxMembers] as const,
    ];
    if (project.name) {
      entries.push([normalizeProjectSlug(project.name), project.maxMembers] as const);
    }
    return entries;
  })
);

export interface EnrichedSquadDto {
  id: number;
  projectName: string;
  projectId: string;
  path: string;
  language: SquadLanguage;
  maxMembers: number | null;
  status: "active" | "finished" | "working";
  groupStatus?: string | null;
  startedWorkingAt?: string | null;
  lifecycleStage: SquadLifecycleStage;
  grade: number | null;
  validatedAt: string | null;
  createdAt: string;
  captainLogin: string | null;
  viewerIsMember: boolean;
  members: Array<{
    userLogin: string;
    avatarUrl: string | null;
    displayName: string | null;
    isLeader: boolean;
    accepted: boolean | null;
  }>;
  auditors: SquadAuditorEntry[];
  auditsDone: number;
  auditsTotal: number;
  auditsUnavailable: boolean;
  auditsFromCache?: boolean;
  outcomeSource?: "latest_progress" | "audit" | null;
  upstreamWarning: string | null;
}

interface RawProgressRow {
  objectId?: number | null;
  userLogin?: string | null;
  isDone?: boolean | null;
  grade?: number | null;
  updatedAt?: string | null;
  object?: { id?: number | string | null; name?: string | null } | null;
}

const SQUADS_CACHE_TTL_MS = 45_000;
const SQUADS_CACHE_MAX_ENTRIES = 100;
const squadsResponseCache = new Map<
  string,
  { data: EnrichedSquadDto[]; expiresAtMs: number }
>();

export function resetSquadsCacheForTesting(): void {
  squadsResponseCache.clear();
}

function pruneSquadsCache(nowMs: number): void {
  if (squadsResponseCache.size < SQUADS_CACHE_MAX_ENTRIES) return;
  for (const [key, value] of squadsResponseCache.entries()) {
    if (value.expiresAtMs <= nowMs) squadsResponseCache.delete(key);
  }
  while (squadsResponseCache.size >= SQUADS_CACHE_MAX_ENTRIES) {
    const oldest = squadsResponseCache.keys().next().value;
    if (!oldest) break;
    squadsResponseCache.delete(oldest);
  }
}

const SQUAD_GROUP_FIELDS_WITH_AUDITS = `
  id
  status
  createdAt
  startedWorkingAt
  captainLogin
  path
  object { id name attrs }
  members { userLogin accepted }
  audits(order_by: { createdAt: desc }, limit: 20) {
    id
    auditorLogin
    grade
    closureType
    createdAt
    endAt
  }
`;

const SQUAD_GROUP_FIELDS_WITH_AUDITS_NO_STARTED = `
  id
  status
  createdAt
  captainLogin
  path
  object { id name attrs }
  members { userLogin accepted }
  audits(order_by: { createdAt: desc }, limit: 20) {
    id
    auditorLogin
    grade
    closureType
    createdAt
    endAt
  }
`;

const SQUAD_GROUP_FIELDS_SIMPLE = `
  id
  status
  createdAt
  captainLogin
  path
  object { id name attrs }
  members { userLogin }
`;

function shouldRetryWithoutStartedWorkingAt(errors: Array<{ message?: string }>): boolean {
  return errors.some((err) => String(err?.message ?? "").toLowerCase().includes("startedworkingat"));
}

function shouldRetryWithoutAudits(errors: Array<{ message?: string }>): boolean {
  return errors.some((err) => {
    const msg = String(err?.message ?? "").toLowerCase();
    return (
      msg.includes("audit") ||
      msg.includes("accepted") ||
      msg.includes("closuretype") ||
      msg.includes("field")
    );
  });
}

function parseGroupMax(attrs: unknown, projectName: string, path: string): number | null {
  return parseGroupMaxSize(attrs, PROJECT_MAX_SIZE_FALLBACK, projectName, path);
}

function parseGroupLanguage(path: string, name: string, attrs: unknown): SquadLanguage {
  const parsed = parseSquadAttrs(attrs);
  const rawLang = parsed?.language;
  if (typeof rawLang === "string") {
    const normalized = rawLang.trim().toLowerCase();
    if (normalized === "go" || normalized === "golang") return "Golang";
    if (normalized === "js" || normalized === "javascript") return "JavaScript";
    if (normalized === "rust") return "Rust";
    if (normalized === "java") return "Java";
    if (normalized === "shell" || normalized === "bash" || normalized === "sh" || normalized === "unix") return "Shell";
  }
  return detectLanguage(path, name);
}

function resolveGroupProgress(
  group: RawSquadGroup,
  progressByObjectAndLogin: Map<string, RawProgressRow>,
  myProgressByProjectName: Map<string, RawProgressRow>,
  viewerLoginKey: string
): { grade: number | null; isDone: boolean | null; updatedAt: string | null } {
  const objectId = Number(group.object?.id);
  const hasObjectId = Number.isFinite(objectId) && objectId > 0;
  const candidateLogins = new Set<string>();
  const captainKey = normalizeLogin(group.captainLogin);
  if (captainKey) candidateLogins.add(captainKey);
  if (Array.isArray(group.members)) {
    for (const member of group.members) {
      const key = normalizeLogin(member?.userLogin);
      if (key) candidateLogins.add(key);
    }
  }

  let best: RawProgressRow | null = null;
  const consider = (row: RawProgressRow | undefined) => {
    if (!row) return;
    if (!best) {
      best = row;
      return;
    }
    const bestGrade = typeof best.grade === "number" && Number.isFinite(best.grade) ? best.grade : null;
    const rowGrade = typeof row.grade === "number" && Number.isFinite(row.grade) ? row.grade : null;
    if (rowGrade !== null && bestGrade === null) {
      best = row;
      return;
    }
    if (rowGrade !== null && bestGrade !== null && rowGrade > bestGrade) {
      best = row;
      return;
    }
    const bestTs = Date.parse(best.updatedAt || "") || 0;
    const rowTs = Date.parse(row.updatedAt || "") || 0;
    if (rowTs > bestTs && rowGrade === bestGrade) {
      best = row;
    }
  };

  if (hasObjectId) {
    for (const loginKey of candidateLogins) {
      consider(progressByObjectAndLogin.get(`${objectId}:${loginKey}`));
    }
  }

  if (viewerLoginKey && candidateLogins.has(viewerLoginKey)) {
    const projNameKey = (group.object?.name || "").trim().toLowerCase();
    if (projNameKey) {
      consider(myProgressByProjectName.get(projNameKey));
    }
  }

  if (!best) {
    return { grade: null, isDone: null, updatedAt: null };
  }
  const chosen: RawProgressRow = best;
  return {
    grade: typeof chosen.grade === "number" && Number.isFinite(chosen.grade) ? chosen.grade : null,
    isDone: typeof chosen.isDone === "boolean" ? chosen.isDone : null,
    updatedAt: typeof chosen.updatedAt === "string" && chosen.updatedAt.trim() ? chosen.updatedAt : null,
  };
}

function resolveValidatedAt(
  stage: SquadLifecycleStage,
  progressUpdatedAt: string | null,
  auditors: SquadAuditorEntry[]
): string | null {
  if (stage !== "validated" && stage !== "failed") return null;
  if (progressUpdatedAt) return progressUpdatedAt;
  let latestMs = 0;
  let latestIso: string | null = null;
  for (const audit of auditors) {
    if (audit.outcome === "pending" || !audit.endAt) continue;
    const ts = Date.parse(audit.endAt);
    if (Number.isFinite(ts) && ts > latestMs) {
      latestMs = ts;
      latestIso = audit.endAt;
    }
  }
  return latestIso;
}

export async function fetchEnrichedSquadsFromIntra(params: {
  intraJwt: string;
  viewerLogin?: string | null;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  skipDbFallback?: boolean;
  useOutcomesCache?: boolean;
}): Promise<EnrichedSquadDto[]> {
  const baseDomain = (
    params.intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  const endpoint = `${baseDomain}/api/graphql-engine/v1/graphql`;
  const viewerLogin = (params.viewerLogin ?? "").trim();
  const viewerLoginKey = normalizeLogin(viewerLogin);
  const useCache = !params.fetchImpl;
  const cacheKey = `${baseDomain}:${viewerLoginKey || "anon"}`;
  const nowMs = Date.now();
  const cached = useCache ? squadsResponseCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.data;
  }

  const runGroupsQuery = (mode: "full" | "no_started" | "simple") =>
    runIntraGqlSafe<{ group?: RawSquadGroup[] }>({
      endpoint,
      intraJwt: params.intraJwt,
      query: `
        query GetProjectSquads {
          group(
            where: { object: { type: { _eq: "project" } } }
            limit: 100
            order_by: { createdAt: desc }
          ) {
            ${mode === "full" ? SQUAD_GROUP_FIELDS_WITH_AUDITS : mode === "no_started" ? SQUAD_GROUP_FIELDS_WITH_AUDITS_NO_STARTED : SQUAD_GROUP_FIELDS_SIMPLE}
          }
        }
      `,
      fetchImpl: params.fetchImpl,
      timeoutMs: 9000,
    });

  const runMineQuery = (mode: "full" | "no_started" | "simple") =>
    viewerLogin
      ? runIntraGqlSafe<{
          myGroups?: RawSquadGroup[];
          myProgress?: RawProgressRow[];
        }>({
          endpoint,
          intraJwt: params.intraJwt,
          query: `
            query GetMyProjectSquads($login: String!) {
              myGroups: group(
                where: {
                  object: { type: { _eq: "project" } }
                  members: { userLogin: { _eq: $login } }
                }
                limit: 50
                order_by: { createdAt: desc }
              ) {
                ${mode === "full" ? SQUAD_GROUP_FIELDS_WITH_AUDITS : mode === "no_started" ? SQUAD_GROUP_FIELDS_WITH_AUDITS_NO_STARTED : SQUAD_GROUP_FIELDS_SIMPLE}
              }
              myProgress: progress(
                where: {
                  object: { type: { _eq: "project" } }
                  userLogin: { _eq: $login }
                }
              ) {
                objectId
                userLogin
                isDone
                grade
                updatedAt
                object { id name }
              }
            }
          `,
          variables: { login: viewerLogin },
          fetchImpl: params.fetchImpl,
          timeoutMs: 7000,
        })
      : Promise.resolve({ data: null, errors: [], unauthorized: false });

  const runFinishedGroupsQuery = (mode: "full" | "no_started" | "simple") =>
    runIntraGqlSafe<{ finishedGroups?: RawSquadGroup[] }>({
      endpoint,
      intraJwt: params.intraJwt,
      query: `
        query GetFinishedProjectSquads {
          finishedGroups: group(
            where: {
              object: { type: { _eq: "project" } }
              status: { _eq: finished }
            }
            limit: 50
            order_by: { createdAt: desc }
          ) {
            ${mode === "full" ? SQUAD_GROUP_FIELDS_WITH_AUDITS : mode === "no_started" ? SQUAD_GROUP_FIELDS_WITH_AUDITS_NO_STARTED : SQUAD_GROUP_FIELDS_SIMPLE}
          }
        }
      `,
      fetchImpl: params.fetchImpl,
      timeoutMs: 8000,
    });

  let auditsUnavailable = false;
  const warnings: string[] = [];

  let [recentRes, finishedRes, mineRes] = await Promise.all([
    runGroupsQuery("full"),
    runFinishedGroupsQuery("full"),
    runMineQuery("full"),
  ]);

  if (recentRes.unauthorized) {
    if (cached) {
      return cached.data.map((item) => ({
        ...item,
        upstreamWarning: "Zone01 session expired; showing last synced squad state.",
      }));
    }
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Zone01 session expired or unauthorized.",
    });
  }

  if (recentRes.errors.length > 0 && shouldRetryWithoutStartedWorkingAt(recentRes.errors)) {
    [recentRes, finishedRes, mineRes] = await Promise.all([
      runGroupsQuery("no_started"),
      runFinishedGroupsQuery("no_started"),
      runMineQuery("no_started"),
    ]);
  }

  if (
    recentRes.errors.length > 0 &&
    shouldRetryWithoutAudits(recentRes.errors)
  ) {
    auditsUnavailable = true;
    warnings.push("Auditor details are temporarily unavailable from Zone01.");
    [recentRes, finishedRes, mineRes] = await Promise.all([
      runGroupsQuery("simple"),
      runFinishedGroupsQuery("simple"),
      runMineQuery("simple"),
    ]);
  } else {
    if (finishedRes.errors.length > 0 && shouldRetryWithoutStartedWorkingAt(finishedRes.errors)) {
      finishedRes = await runFinishedGroupsQuery("no_started");
    }
    if (finishedRes.errors.length > 0 && shouldRetryWithoutAudits(finishedRes.errors)) {
      finishedRes = await runFinishedGroupsQuery("simple");
    }
    if (mineRes.errors.length > 0 && shouldRetryWithoutStartedWorkingAt(mineRes.errors)) {
      mineRes = await runMineQuery("no_started");
    }
    if (mineRes.errors.length > 0 && shouldRetryWithoutAudits(mineRes.errors)) {
      mineRes = await runMineQuery("simple");
    }
  }

  if (!recentRes.data || !Array.isArray(recentRes.data.group)) {
    if (cached) {
      return cached.data.map((item) => ({
        ...item,
        upstreamWarning: "Zone01 is temporarily unreachable; showing last synced squad state.",
      }));
    }
    if (recentRes.errors.length > 0) {
      console.error("[getAllSquads] GraphQL errors:", recentRes.errors);
    }
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "Failed to fetch project squads from Zone01 API",
    });
  }

  const combinedGroups = [
    ...recentRes.data.group,
    ...(Array.isArray(finishedRes.data?.finishedGroups) ? finishedRes.data.finishedGroups : []),
    ...(Array.isArray(mineRes.data?.myGroups) ? mineRes.data.myGroups : []),
  ];

  const uniqueMap = new Map<number, RawSquadGroup>();
  for (const group of combinedGroups) {
    const id = Number(group?.id);
    if (!Number.isFinite(id) || id <= 0 || uniqueMap.has(id)) continue;
    const nameLower = (group.object?.name || "").toLowerCase();
    if (nameLower.includes("piscine") || nameLower.includes("quest-08-project")) continue;
    uniqueMap.set(id, group);
  }

  const groups = Array.from(uniqueMap.values()).sort(
    (a, b) => (Date.parse(b.createdAt || "") || 0) - (Date.parse(a.createdAt || "") || 0)
  );

  if (groups.length === 0) {
    return [];
  }

  const allLogins = collectGroupLogins(groups);

  const progressByObjectAndLogin = new Map<string, RawProgressRow>();
  const myProgressByProjectName = new Map<string, RawProgressRow>();

  for (const row of mineRes.data?.myProgress ?? []) {
    const oid = Number(row.objectId ?? row.object?.id);
    const loginKey = normalizeLogin(row.userLogin || viewerLogin);
    if (Number.isFinite(oid) && oid > 0 && loginKey) {
      progressByObjectAndLogin.set(`${oid}:${loginKey}`, row);
    }
    const nameKey = (row.object?.name || "").trim().toLowerCase();
    if (nameKey) {
      const existing = myProgressByProjectName.get(nameKey);
      const existingGrade = typeof existing?.grade === "number" ? existing.grade : -Infinity;
      const rowGrade = typeof row.grade === "number" ? row.grade : -Infinity;
      if (!existing || rowGrade >= existingGrade) {
        myProgressByProjectName.set(nameKey, row);
      }
    }
  }

  const readOutcomesCache = params.useOutcomesCache ?? !params.skipDbFallback;
  const groupIds = groups
    .map((g) => Number(g.id))
    .filter((id) => Number.isFinite(id) && id > 0);

  const [cachedOutcomes, cachedAudits] = readOutcomesCache
    ? await Promise.all([
        loadCachedOutcomesForGroups(
          groups.map((g) => ({ path: g.path, objectName: g.object?.name }))
        ),
        loadCachedAuditsForGroupIds(groupIds),
      ])
    : [[], []];

  const cachedAuditsByGroupId = new Map<number, RawGroupAudit[]>();
  for (const row of cachedAudits) {
    const bucket = cachedAuditsByGroupId.get(row.groupId) ?? [];
    bucket.push({
      id: row.auditId,
      auditorLogin: row.auditorLogin,
      grade: row.grade,
      endAt: row.endAt,
      createdAt: row.syncedAt,
    });
    cachedAuditsByGroupId.set(row.groupId, bucket);
  }

  const allProfileLogins = Array.from(
    new Set([
      ...allLogins,
      ...cachedAudits.map((a) => a.auditorLogin),
    ])
  );

  const projectNamesNeedingAttrs = Array.from(
    new Set(
      groups
        .filter((g) => parseGroupMaxSize(g.object?.attrs) === null)
        .map((g) => (g.object?.name ?? "").trim())
        .filter(Boolean)
    )
  );

  const authoritativeObjectsPromise =
    projectNamesNeedingAttrs.length > 0
      ? runIntraGqlSafe<{
          object?: Array<{ id?: number | null; name?: string | null; attrs?: unknown }>;
        }>({
          endpoint,
          intraJwt: params.intraJwt,
          query: `
            query GetAuthoritativeProjectObjects($names: [String!]!) {
              object(where: { type: { _eq: "project" }, name: { _in: $names } }) {
                id
                name
                attrs
              }
            }
          `,
          variables: { names: projectNamesNeedingAttrs },
          fetchImpl: params.fetchImpl,
          timeoutMs: 6000,
        })
      : Promise.resolve({ data: null, errors: [], unauthorized: false });

  const [publicProfiles, authObjectsRes] = await Promise.all([
    fetchPublicProfilesByLogins({
      logins: allProfileLogins,
      intraJwt: params.intraJwt,
      endpoint,
      baseDomain,
      fetchImpl: params.fetchImpl,
    }),
    authoritativeObjectsPromise,
  ]);

  const authAttrsBySlug = new Map<string, unknown>();
  if (Array.isArray(authObjectsRes.data?.object)) {
    const bySlug = new Map<string, Array<{ id?: number | null; name?: string | null; attrs?: unknown }>>();
    for (const obj of authObjectsRes.data.object) {
      const slug = normalizeProjectSlug(obj?.name);
      if (!slug) continue;
      const list = bySlug.get(slug) ?? [];
      list.push(obj);
      bySlug.set(slug, list);
    }
    for (const [slug, candidates] of bySlug.entries()) {
      const withMax = candidates.filter((c) => parseGroupMaxSize(c.attrs) !== null);
      const chosen = pickAuthoritativeProjectObject(withMax.length > 0 ? withMax : candidates);
      if (chosen?.attrs) {
        authAttrsBySlug.set(slug, chosen.attrs);
      }
    }
  }

  if (readOutcomesCache) {
    const liveAuditsToCache: Parameters<typeof upsertGroupAuditCache>[0] = [];
    for (const group of groups) {
      const gid = Number(group.id);
      if (!Number.isFinite(gid) || gid <= 0 || !Array.isArray(group.audits)) continue;
      for (const audit of group.audits) {
        const auditId = Number(audit?.id);
        const auditorLogin = normalizeLogin(audit?.auditorLogin);
        if (!Number.isFinite(auditId) || auditId <= 0 || !auditorLogin) continue;
        liveAuditsToCache.push({
          auditId: Math.trunc(auditId),
          groupId: Math.trunc(gid),
          path: group.path || "",
          auditorLogin,
          grade: typeof audit?.grade === "number" && Number.isFinite(audit.grade) ? audit.grade : null,
          endAt: audit?.endAt ?? null,
        });
      }
    }
    if (liveAuditsToCache.length > 0) {
      void upsertGroupAuditCache(liveAuditsToCache).catch(() => {});
    }
  }

  const profileMap = new Map<string, ProfileLookupEntry>();
  for (const [key, entry] of publicProfiles.entries()) {
    profileMap.set(key, entry);
  }

  if (!params.skipDbFallback) {
    const missingLogins = findMissingProfileLogins(groups, profileMap);
    if (missingLogins.length > 0) {
      try {
        const db = getDb();
        const lowerKeys = Array.from(
          new Set(missingLogins.map((l) => l.trim().toLowerCase()).filter(Boolean))
        );
        if (lowerKeys.length > 0) {
          const dbUsers = await db
            .select({
              login: publicUserColumns.login,
              avatarUrl: publicUserColumns.avatarUrl,
            })
            .from(users)
            .where(
              sql`lower(${users.login}) IN (${sql.join(
                lowerKeys.map((k) => sql`${k}`),
                sql`, `
              )})`
            );

          for (const u of dbUsers) {
            const key = normalizeLogin(u.login);
            if (!key) continue;
            const existing = profileMap.get(key);
            if (!existing) {
              profileMap.set(key, {
                login: u.login,
                avatarUrl: u.avatarUrl,
                displayName: null,
              });
            } else if (!existing.avatarUrl && u.avatarUrl) {
              profileMap.set(key, {
                ...existing,
                avatarUrl: u.avatarUrl,
              });
            }
          }
        }
      } catch (dbErr) {
        console.error("[getAllSquads] Failed to fetch user avatars from DB:", dbErr);
      }
    }
  }

  const upstreamWarning = warnings.length > 0 ? warnings.join(" ") : null;

  const squads: EnrichedSquadDto[] = groups.map((group) => {
    const groupIdNum = Number(group.id);
    const projectName = group.object?.name || "Unknown Project";
    const path = group.path || "";
    const authAttrs = authAttrsBySlug.get(normalizeProjectSlug(projectName));
    const language =
      parseGroupLanguage(path, projectName, group.object?.attrs) !== "Other"
        ? parseGroupLanguage(path, projectName, group.object?.attrs)
        : parseGroupLanguage(path, projectName, authAttrs);
    const maxMembers =
      parseGroupMaxSize(group.object?.attrs) ??
      parseGroupMaxSize(authAttrs) ??
      parseGroupMax(null, projectName, path);

    const { captainLogin, members } = resolveSquadLeaderAndMembers(group, profileMap);
    const viewerIsMember =
      Boolean(viewerLoginKey) &&
      (normalizeLogin(captainLogin) === viewerLoginKey ||
        members.some((m) => normalizeLogin(m.login) === viewerLoginKey));

    const liveAudits = Array.isArray(group.audits) ? group.audits : [];
    const fallbackCachedAudits = cachedAuditsByGroupId.get(groupIdNum) ?? [];
    const auditsFromCache = liveAudits.length === 0 && fallbackCachedAudits.length > 0;
    const effectiveRawAudits = liveAudits.length > 0 ? liveAudits : fallbackCachedAudits;

    const groupAuditsMissing =
      !auditsFromCache && (auditsUnavailable || !Array.isArray(group.audits));
    const auditSummary = deriveSquadAuditSummary(effectiveRawAudits, profileMap, {
      unavailable: groupAuditsMissing,
    });

    const ownProgress = resolveGroupProgress(
      group,
      progressByObjectAndLogin,
      myProgressByProjectName,
      viewerLoginKey
    );

    const cachedOutcome = resolveOutcomeFromCache({
      memberLogins: members.map((m) => m.login),
      captainLogin,
      path,
      projectName,
      outcomes: cachedOutcomes,
    });

    const resolvedGrade =
      ownProgress.grade !== null ? ownProgress.grade : cachedOutcome.grade;
    const resolvedIsDone =
      ownProgress.isDone !== null
        ? ownProgress.isDone
        : cachedOutcome.outcome === "validated" || cachedOutcome.outcome === "failed"
        ? true
        : null;
    const resolvedUpdatedAt = ownProgress.updatedAt ?? cachedOutcome.syncedAt;
    const outcomeSource =
      ownProgress.grade !== null
        ? "latest_progress"
        : cachedOutcome.source;

    const lifecycleStage = resolveSquadLifecycle({
      groupStatus: group.status,
      grade: resolvedGrade,
      isDone: resolvedIsDone,
      auditors: auditSummary.auditors,
    });

    const validatedAt = resolveValidatedAt(
      lifecycleStage,
      resolvedUpdatedAt,
      auditSummary.auditors
    );

    const rawGroupStatus = (group.status ?? "").trim().toLowerCase();
    const isFinishedGroup =
      rawGroupStatus === "finished" ||
      rawGroupStatus === "complete" ||
      rawGroupStatus === "done";

    let statusLabel: "active" | "finished" | "working" = "active";
    if (lifecycleStage === "validated" || lifecycleStage === "failed" || isFinishedGroup) {
      statusLabel = "finished";
    } else if (lifecycleStage === "working") {
      statusLabel = "working";
    }

    const showAuditors =
      lifecycleStage === "submitted" ||
      lifecycleStage === "validated" ||
      lifecycleStage === "failed" ||
      isFinishedGroup;
    const auditsRestrictedForViewer =
      showAuditors && !viewerIsMember && auditSummary.auditors.length === 0;

    const startedWorkingAt =
      typeof group.startedWorkingAt === "string" && group.startedWorkingAt.trim()
        ? group.startedWorkingAt.trim()
        : null;

    return {
      id: groupIdNum,
      projectName,
      projectId: String(group.object?.id ?? group.id ?? ""),
      path,
      language,
      maxMembers: maxMembers !== null ? Math.max(maxMembers, members.length || 1) : null,
      status: statusLabel,
      groupStatus: rawGroupStatus || null,
      startedWorkingAt,
      lifecycleStage,
      grade: resolvedGrade,
      validatedAt,
      createdAt: group.createdAt || new Date().toISOString(),
      captainLogin,
      viewerIsMember,
      members: members.map((m) => ({
        userLogin: m.login,
        avatarUrl: m.avatarUrl,
        displayName: m.displayName ?? null,
        isLeader: m.isLeader,
        accepted: m.accepted ?? null,
      })),
      auditors: showAuditors ? auditSummary.auditors : [],
      auditsDone: showAuditors ? auditSummary.auditsDone : 0,
      auditsTotal: showAuditors ? auditSummary.auditsTotal : 0,
      auditsUnavailable: showAuditors ? groupAuditsMissing || auditsRestrictedForViewer : false,
      auditsFromCache: showAuditors ? auditsFromCache : false,
      outcomeSource,
      upstreamWarning,
    };
  });

  if (useCache) {
    pruneSquadsCache(nowMs);
    squadsResponseCache.set(cacheKey, {
      data: squads,
      expiresAtMs: nowMs + SQUADS_CACHE_TTL_MS,
    });
  }

  return squads;
}

export const squadsRouter = createRouter({
  syncOutcomes: rateLimitedAuthedMutation.mutation(async ({ ctx }) => {
    if (!ctx.intraToken) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Missing Intra token. Cannot sync project outcomes.",
      });
    }
    const result = await syncUserProjectOutcomesAndAudits({
      intraJwt: ctx.intraToken,
      login: ctx.user.login,
      userId: ctx.user.intraId,
      force: true,
    });
    squadsResponseCache.clear();
    return result;
  }),

  getAllSquads: authedQuery.query(async ({ ctx }): Promise<EnrichedSquadDto[]> => {
    if (!ctx.intraToken) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Missing Intra token. Cannot fetch squad data.",
      });
    }

    try {
      return await fetchEnrichedSquadsFromIntra({
        intraJwt: ctx.intraToken,
        viewerLogin: ctx.user.login,
      });
    } catch (err) {
      if (err instanceof TRPCError) throw err;
      console.error("[getAllSquads] Error fetching project squads:", err);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch project squads from Zone01 API",
      });
    }
  }),

  // 1. Fetch available active projects based on user's database track
  getAvailableProjects: authedQuery.query(async ({ ctx }) => {
  // 🛑 GUEST BYPASS: Return a mock list of all projects for demo purposes
    if (ctx.user.id === 999999) {
      return [
        { id: "go-reloaded", name: "Go Reloaded", status: "in_progress" },
        { id: "ascii-art", name: "Ascii-Art", status: "in_progress" },
        { id: "ascii-art-web", name: "Ascii-Art-Web", status: "in_progress" },
        { id: "graphql", name: "GraphQL", status: "in_progress" },
        { id: "make-your-game", name: "Make Your Game", status: "in_progress" },
        { id: "social-network", name: "Social Network", status: "in_progress" },
        { id: "forum", name: "Forum", status: "in_progress" }
      ];
    }

    let lastPiscine: "JS" | "Go" = "JS"; // default fallback

    try {
      // 1. Determine User's Active Language Track
      const db = getDb();
      const [dbUser] = await db
        .select({
          projectsData: users.projectsData,
          skillsData: users.skillsData,
        })
        .from(users)
        .where(eq(users.id, ctx.user.id));

      if (dbUser) {
        const projects = (dbUser.projectsData as any[]) || [];
        const skills = (dbUser.skillsData as any[]) || [];

        const hasGoProject = projects.some((p) => p.path?.toLowerCase().includes("go") || p.name?.toLowerCase().includes("go"));
        const hasJSProject = projects.some((p) => p.path?.toLowerCase().includes("js") || p.path?.toLowerCase().includes("javascript") || p.name?.toLowerCase().includes("js") || p.name?.toLowerCase().includes("javascript"));

        const goSkillTx = skills.filter((s) => s.type?.toLowerCase().includes("go") || s.type?.toLowerCase().includes("skill_go"));
        const jsSkillTx = skills.filter((s) => s.type?.toLowerCase().includes("js") || s.type?.toLowerCase().includes("skill_js"));

        let mostRecentGoDate = 0;
        let mostRecentJSDate = 0;

        if (goSkillTx.length > 0) {
          mostRecentGoDate = Math.max(...goSkillTx.map((s) => new Date(s.createdAt || s.created_at).getTime()));
        }
        if (jsSkillTx.length > 0) {
          mostRecentJSDate = Math.max(...jsSkillTx.map((s) => new Date(s.createdAt || s.created_at).getTime()));
        }

        if (mostRecentGoDate > 0 || mostRecentJSDate > 0) {
          lastPiscine = mostRecentGoDate > mostRecentJSDate ? "Go" : "JS";
        } else if (hasGoProject && !hasJSProject) {
          lastPiscine = "Go";
        } else if (hasJSProject && !hasGoProject) {
          lastPiscine = "JS";
        }
      }

      console.log(`[Squads Router] Detected User Track: ${lastPiscine}`);

      // 2. Fetch projects from Zone GraphQL API, querying event table to access 'path'
      const gqlRes = await fetch(`${env.intraDomain}/api/graphql-engine/v1/graphql`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ctx.intraToken}`,
        },
        body: JSON.stringify({
          query: `
            query {
              event(where: { object: { type: { _eq: "project" } } }, limit: 2000) {
                path
                object {
                  id
                  name
                }
              }
            }
          `
        })
      });

      if (gqlRes.ok) {
        const gqlData = (await gqlRes.json()) as any;

        if (gqlData?.data?.event && Array.isArray(gqlData.data.event)) {
          // Filter by active track path
          const trackKeyword = lastPiscine === "Go" ? "/go" : "/js";

          const filteredEvents = gqlData.data.event.filter((ev: any) => {
            const evPath = ev.path?.toLowerCase() || "";
            // Keep if path includes the track keyword, and ensure it's not a piscine exercise
            return evPath.includes(trackKeyword) && !evPath.includes("piscine");
          });

          // 3. Deduplicate Results using Map
          const uniqueProjectsMap = new Map();

          filteredEvents.forEach((ev: any) => {
            if (ev.object && ev.object.name) {
              const projectId = ev.object.name; // Deduplicate by name (e.g. multiple ascii-art-fs entries)
              if (!uniqueProjectsMap.has(projectId)) {
                uniqueProjectsMap.set(projectId, {
                  id: ev.object.id || projectId,
                  name: ev.object.name,
                  maxMembers: 5 // Default max members
                });
              }
            }
          });

          const fetchedProjects = Array.from(uniqueProjectsMap.values());

          // Sort alphabetically
          fetchedProjects.sort((a: any, b: any) => a.name.localeCompare(b.name));

          if (fetchedProjects.length > 0) {
            console.log(`[Squads Router] Successfully fetched, filtered, and deduplicated ${fetchedProjects.length} projects from Zone API`);
            return fetchedProjects;
          } else {
            console.log(`[Squads Router] Filtered projects resulted in 0 items. Falling back.`);
          }
        }
      }

      throw new Error("Invalid or empty response from Zone API, or no matching projects found.");
    } catch (err) {
      console.error("[Squads Router] Failed to fetch curriculum projects dynamically, using fallback:", err);
      // Fallback: Return the hardcoded lists based on detected track
      const fallbackProjects = lastPiscine === "Go" ? GO_TRACK_PROJECTS : JS_TRACK_PROJECTS;
      return [...fallbackProjects].sort((a, b) => a.name.localeCompare(b.name));
    }
  }),

  // 2. Create a squad post
  createPost: rateLimitedAuthedMutation
    .input(
      z.object({
        projectId: z.string().min(1),
        projectName: z.string().min(1),
        description: z.string().optional(),
        maxMembers: z.number().int().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === 999999) {
        const mockPost = {
          id: Math.floor(Math.random() * 100000) + 900000,
          authorId: 999999,
          projectId: input.projectId,
          projectName: input.projectName,
          description: input.description || null,
          currentMembers: 1,
          maxMembers: input.maxMembers,
          status: "open" as "open" | "closed",
          createdAt: new Date(),
          acceptedMembers: [] as { login: string; avatarUrl: string | null }[],
        };
        MOCK_GUEST_POSTS.push(mockPost);
        return mockPost;
      }

      const db = getDb();
      const [newPost] = await db
        .insert(squadPosts)
        .values({
          authorId: ctx.user.id,
          projectId: input.projectId,
          projectName: input.projectName,
          description: input.description || null,
          currentMembers: 1,
          maxMembers: input.maxMembers,
          status: "open",
        })
        .returning();

      return newPost;
    }),

  // 3. Fetch all squad posts on the board
  getBoard: authedQuery.query(async ({ ctx }) => {
    const db = getDb();

    let result: any[] = [];
    const requestMap = new Map<number, string>();
    
    try {
      // Fetch posts and authors details
      const posts = await db
        .select({
          id: squadPosts.id,
          authorId: squadPosts.authorId,
          authorLogin: users.login,
          authorAvatarUrl: users.avatarUrl,
          projectId: squadPosts.projectId,
          projectName: squadPosts.projectName,
          description: squadPosts.description,
          currentMembers: squadPosts.currentMembers,
          maxMembers: squadPosts.maxMembers,
          status: squadPosts.status,
          createdAt: squadPosts.createdAt,
        })
        .from(squadPosts)
        .innerJoin(users, eq(squadPosts.authorId, users.id))
        .orderBy(desc(squadPosts.createdAt));

      // Also get the list of request statuses for the current user so they can see if they applied
      const userRequests = await db
        .select({
          postId: squadRequests.postId,
          status: squadRequests.status,
        })
        .from(squadRequests)
        .where(eq(squadRequests.applicantId, ctx.user.id));

      userRequests.forEach((r) => requestMap.set(r.postId, r.status));

      const acceptedRequests = await db
        .select({
          postId: squadRequests.postId,
          login: users.login,
          avatarUrl: users.avatarUrl,
        })
        .from(squadRequests)
        .innerJoin(users, eq(squadRequests.applicantId, users.id))
        .where(eq(squadRequests.status, "accepted"));

      const acceptedMap = new Map<number, { login: string, avatarUrl: string | null }[]>();
      for (const req of acceptedRequests) {
        if (!acceptedMap.has(req.postId)) acceptedMap.set(req.postId, []);
        acceptedMap.get(req.postId)!.push({ login: req.login, avatarUrl: req.avatarUrl });
      }

      const pendingRequests = await db
        .select({
          postId: squadRequests.postId,
          count: sql<number>`cast(count(${squadRequests.id}) as int)`,
        })
        .from(squadRequests)
        .where(eq(squadRequests.status, "pending"))
        .groupBy(squadRequests.postId);

      const pendingCountMap = new Map<number, number>();
      for (const p of pendingRequests) {
        pendingCountMap.set(p.postId, p.count);
      }

      result = posts.map((post) => ({
        ...post,
        currentUserRequestStatus: requestMap.get(post.id) || null,
        acceptedMembers: acceptedMap.get(post.id) || [],
        pendingRequestsCount: pendingCountMap.get(post.id) || 0,
      }));
    } catch (err) {
      console.warn("[getBoard] Database query failed, falling back to mock data. Error:", err);
    }

    MOCK_GUEST_REQUESTS.filter(r => r.applicantId === ctx.user.id).forEach(r => {
      requestMap.set(r.postId, r.status);
    });

    const mockBoardPosts = MOCK_GUEST_POSTS.map(p => ({
      ...p,
      authorLogin: "Guest User",
      authorAvatarUrl: null,
      currentUserRequestStatus: MOCK_GUEST_REQUESTS.find(r => r.postId === p.id && r.applicantId === ctx.user.id)?.status || null,
      acceptedMembers: p.acceptedMembers || [],
      pendingRequestsCount: MOCK_GUEST_REQUESTS.filter(r => r.postId === p.id && r.status === "pending").length,
    }));
    result = [...mockBoardPosts, ...result];

    return result;
  }),

  // 4. Toggle application to a squad post
  toggleSquadApplication: rateLimitedAuthedMutation
    .input(z.object({ postId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const isMockPost = MOCK_GUEST_POSTS.some(p => p.id === input.postId);
      if (isMockPost || ctx.user.id === 999999) {
        const existingIdx = MOCK_GUEST_REQUESTS.findIndex(r => r.postId === input.postId && r.applicantId === ctx.user.id);
        if (existingIdx !== -1) {
          const req = MOCK_GUEST_REQUESTS[existingIdx];
          if (req.status === "pending") {
            MOCK_GUEST_REQUESTS.splice(existingIdx, 1);
            return { action: "cancelled" };
          }
          throw new TRPCError({ code: "BAD_REQUEST", message: "Cannot cancel a processed application" });
        }

        const db = getDb();
        let login = "Guest User";
        let avatarUrl = null;
        if (ctx.user.id !== 999999) {
          const [dbUser] = await db.select({ login: users.login, avatarUrl: users.avatarUrl }).from(users).where(eq(users.id, ctx.user.id));
          if (dbUser) {
            login = dbUser.login;
            avatarUrl = dbUser.avatarUrl;
          }
        }
        
        const mockReq = {
          id: Math.floor(Math.random() * 100000) + 900000,
          postId: input.postId,
          applicantId: ctx.user.id,
          status: "pending" as "pending" | "accepted" | "rejected",
          createdAt: new Date(),
          applicantLogin: login,
          applicantAvatarUrl: avatarUrl,
        };
        MOCK_GUEST_REQUESTS.push(mockReq);
        return { action: "applied", request: mockReq };
      }

      const db = getDb();

      // Check post exists
      const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, input.postId));
      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
      }

      // Check if user already applied
      const [existingRequest] = await db
        .select()
        .from(squadRequests)
        .where(
          and(
            eq(squadRequests.postId, input.postId),
            eq(squadRequests.applicantId, ctx.user.id)
          )
        );

      if (existingRequest) {
        if (existingRequest.status === "pending") {
          await db.delete(squadRequests).where(eq(squadRequests.id, existingRequest.id));
          return { action: "cancelled" };
        }
        throw new TRPCError({ code: "BAD_REQUEST", message: "Cannot cancel a processed application" });
      }

      if (post.status !== "open") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This squad is already closed" });
      }
      if (post.authorId === ctx.user.id) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot apply to your own squad" });
      }

      const [newRequest] = await db
        .insert(squadRequests)
        .values({
          postId: input.postId,
          applicantId: ctx.user.id,
          status: "pending",
        })
        .returning();

      if (ctx.user.id !== 999999) {
        await db.insert(notifications).values({
          userId: post.authorId,
          senderId: ctx.user.id,
          type: "SQUAD_APPLY",
          postId: input.postId,
          isRead: false,
        });
      }

      return { action: "applied", request: newRequest };
    }),

  // 5. Get incoming requests for a post (author only)
  getRequests: authedQuery
    .input(z.object({ postId: z.number() }))
    .query(async ({ ctx, input }) => {
      const mockPost = MOCK_GUEST_POSTS.find(p => p.id === input.postId);
      if (mockPost) {
        if (mockPost.authorId !== ctx.user.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can view requests" });
        }
        const mockReqsForThisPost = MOCK_GUEST_REQUESTS.filter(r => r.postId === input.postId);
        return mockReqsForThisPost.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }

      const db = getDb();

      // Verify post exists and user is the author
      const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, input.postId));
      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
      }
      if (post.authorId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can view requests" });
      }

      // Fetch requests joined with users
      const requests = await db
        .select({
          id: squadRequests.id,
          postId: squadRequests.postId,
          applicantId: squadRequests.applicantId,
          status: squadRequests.status,
          createdAt: squadRequests.createdAt,
          applicantLogin: users.login,
          applicantAvatarUrl: users.avatarUrl,
        })
        .from(squadRequests)
        .innerJoin(users, eq(squadRequests.applicantId, users.id))
        .where(eq(squadRequests.postId, input.postId))
        .orderBy(desc(squadRequests.createdAt));

      const mockReqsForThisPost = MOCK_GUEST_REQUESTS.filter(r => r.postId === input.postId);
      const combined = [...mockReqsForThisPost, ...requests];
      combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return combined;
    }),

  // 6. Accept or reject an application (author only)
  manageRequest: rateLimitedAuthedMutation
    .input(
      z.object({
        requestId: z.number(),
        action: z.enum(["accept", "reject"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const mockReqIdx = MOCK_GUEST_REQUESTS.findIndex(r => r.id === input.requestId);
      if (mockReqIdx !== -1) {
        const mockReq = MOCK_GUEST_REQUESTS[mockReqIdx];
        if (input.action === "reject") {
          mockReq.status = "rejected";
          return { success: true, action: "rejected" as "accept" | "reject" };
        } else {
          mockReq.status = "accepted";
          const mockPostIdx = MOCK_GUEST_POSTS.findIndex(p => p.id === mockReq.postId);
          let newMembers = 2;
          let newStatus = "open" as "open" | "closed";
          if (mockPostIdx !== -1) {
            MOCK_GUEST_POSTS[mockPostIdx].currentMembers += 1;
            if (!MOCK_GUEST_POSTS[mockPostIdx].acceptedMembers) MOCK_GUEST_POSTS[mockPostIdx].acceptedMembers = [];
            MOCK_GUEST_POSTS[mockPostIdx].acceptedMembers.push({
              login: mockReq.applicantLogin,
              avatarUrl: mockReq.applicantAvatarUrl
            });
            newMembers = MOCK_GUEST_POSTS[mockPostIdx].currentMembers;
            if (newMembers >= MOCK_GUEST_POSTS[mockPostIdx].maxMembers) {
              MOCK_GUEST_POSTS[mockPostIdx].status = "closed";
              newStatus = "closed";
              MOCK_GUEST_REQUESTS.forEach(r => {
                if (r.postId === mockReq.postId && r.status === "pending") r.status = "rejected";
              });
            }
          } else {
            const db = getDb();
            const [post] = await db.select().from(squadPosts).where(eq(squadPosts.id, mockReq.postId));
            if (post) {
              newMembers = post.currentMembers + 1;
              newStatus = newMembers >= post.maxMembers ? "closed" : "open";
              await db.update(squadPosts).set({ currentMembers: newMembers, status: newStatus }).where(eq(squadPosts.id, post.id));
              if (newStatus === "closed") {
                await db.update(squadRequests).set({ status: "rejected" }).where(and(eq(squadRequests.postId, post.id), eq(squadRequests.status, "pending")));
              }
            }
          }
          return { success: true, action: "accepted" as "accept" | "reject", newCurrentMembers: newMembers, newStatus };
        }
      }

      if (ctx.user.id === 999999) {
        if (input.action === "reject") {
          return { success: true, action: "rejected" as "accept" | "reject" };
        } else {
          return { success: true, action: "accepted" as "accept" | "reject", newCurrentMembers: 2, newStatus: "open" as "open" | "closed" };
        }
      }

      const db = getDb();

      return db.transaction(async (tx) => {
        // Fetch request
        const [request] = await tx
          .select()
          .from(squadRequests)
          .where(eq(squadRequests.id, input.requestId));

        if (!request) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Application request not found" });
        }
        if (request.status !== "pending") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Request has already been processed" });
        }

        // Fetch squad post
        const [post] = await tx
          .select()
          .from(squadPosts)
          .where(eq(squadPosts.id, request.postId));

        if (!post) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
        }

        // Verify authority
        if (post.authorId !== ctx.user.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only the author can manage applications" });
        }

        if (input.action === "reject") {
          // Reject request
          await tx
            .update(squadRequests)
            .set({ status: "rejected" })
            .where(eq(squadRequests.id, input.requestId));

          return { success: true, action: "rejected" };
        } else {
          // Check if squad is already full
          if (post.currentMembers >= post.maxMembers) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "This squad is already full" });
          }

          // Accept request
          await tx
            .update(squadRequests)
            .set({ status: "accepted" })
            .where(eq(squadRequests.id, input.requestId));

          // Increment members and update status if full
          const newCurrentMembers = post.currentMembers + 1;
          const newStatus = newCurrentMembers >= post.maxMembers ? "closed" : "open";

          await tx
            .update(squadPosts)
            .set({
              currentMembers: newCurrentMembers,
              status: newStatus,
            })
            .where(eq(squadPosts.id, post.id));

          // If squad is now closed/full, reject all remaining pending applications automatically
          if (newStatus === "closed") {
            await tx
              .update(squadRequests)
              .set({ status: "rejected" })
              .where(
                and(
                  eq(squadRequests.postId, post.id),
                  eq(squadRequests.status, "pending")
                )
              );
          }

          return { success: true, action: "accepted", newCurrentMembers, newStatus };
        }
      });
    }),

  // 7. Delete a squad post (author only)
  deletePost: rateLimitedAuthedMutation
    .input(z.object({ postId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === 999999) {
        const idx = MOCK_GUEST_POSTS.findIndex((p) => p.id === input.postId);
        if (idx !== -1) MOCK_GUEST_POSTS.splice(idx, 1);
        return { success: true };
      }

      const db = getDb();
      const [post] = await db
        .select()
        .from(squadPosts)
        .where(eq(squadPosts.id, input.postId));

      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
      }

      if (post.authorId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only the author can delete this squad post",
        });
      }

      await db.delete(squadPosts).where(eq(squadPosts.id, input.postId));
      return { success: true };
    }),

  // 8. Update a squad post (author only)
  updatePost: rateLimitedAuthedMutation
    .input(
      z.object({
        postId: z.number(),
        description: z.string().optional(),
        maxMembers: z.number().int().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === 999999) {
        const idx = MOCK_GUEST_POSTS.findIndex((p) => p.id === input.postId);
        if (idx !== -1) {
          MOCK_GUEST_POSTS[idx].description = input.description || null;
          MOCK_GUEST_POSTS[idx].maxMembers = input.maxMembers;
          MOCK_GUEST_POSTS[idx].status = MOCK_GUEST_POSTS[idx].currentMembers >= input.maxMembers ? "closed" : "open";
          return MOCK_GUEST_POSTS[idx];
        }
        return {
          id: input.postId,
          authorId: 999999,
          projectId: "demo-project",
          projectName: "Demo Project",
          description: input.description || null,
          currentMembers: 1,
          maxMembers: input.maxMembers,
          status: "open" as "open" | "closed",
          createdAt: new Date(),
        };
      }

      const db = getDb();
      return db.transaction(async (tx) => {
        const [post] = await tx
          .select()
          .from(squadPosts)
          .where(eq(squadPosts.id, input.postId));

        if (!post) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Squad post not found" });
        }

        if (post.authorId !== ctx.user.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the author can update this squad post",
          });
        }

        const newStatus = post.currentMembers >= input.maxMembers ? "closed" : "open";

        const [updatedPost] = await tx
          .update(squadPosts)
          .set({
            description: input.description || null,
            maxMembers: input.maxMembers,
            status: newStatus,
          })
          .where(eq(squadPosts.id, input.postId))
          .returning();

        if (newStatus === "closed") {
          await tx
            .update(squadRequests)
            .set({ status: "rejected" })
            .where(
              and(
                eq(squadRequests.postId, post.id),
                eq(squadRequests.status, "pending")
              )
            );
        }

        return updatedPost;
      });
    }),

  // 9. Fetch squad posts for a specific user
  getUserSquadPosts: authedQuery
    .input(z.object({ authorId: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = getDb();

      const posts = await db
        .select({
          id: squadPosts.id,
          authorId: squadPosts.authorId,
          authorLogin: users.login,
          authorAvatarUrl: users.avatarUrl,
          projectId: squadPosts.projectId,
          projectName: squadPosts.projectName,
          description: squadPosts.description,
          currentMembers: squadPosts.currentMembers,
          maxMembers: squadPosts.maxMembers,
          status: squadPosts.status,
          createdAt: squadPosts.createdAt,
        })
        .from(squadPosts)
        .innerJoin(users, eq(squadPosts.authorId, users.id))
        .where(eq(squadPosts.authorId, input.authorId))
        .orderBy(desc(squadPosts.createdAt));

      // Get status of requests by current logged-in user
      const userRequests = await db
        .select({
          postId: squadRequests.postId,
          status: squadRequests.status,
        })
        .from(squadRequests)
        .where(eq(squadRequests.applicantId, ctx.user.id));

      const requestMap = new Map(userRequests.map((r) => [r.postId, r.status]));
      MOCK_GUEST_REQUESTS.filter(r => r.applicantId === ctx.user.id).forEach(r => {
        requestMap.set(r.postId, r.status);
      });

      const acceptedRequests = await db
        .select({
          postId: squadRequests.postId,
          login: users.login,
          avatarUrl: users.avatarUrl,
        })
        .from(squadRequests)
        .innerJoin(users, eq(squadRequests.applicantId, users.id))
        .where(eq(squadRequests.status, "accepted"));

      const acceptedMap = new Map<number, { login: string, avatarUrl: string | null }[]>();
      for (const req of acceptedRequests) {
        if (!acceptedMap.has(req.postId)) acceptedMap.set(req.postId, []);
        acceptedMap.get(req.postId)!.push({ login: req.login, avatarUrl: req.avatarUrl });
      }

      const pendingRequests = await db
        .select({
          postId: squadRequests.postId,
          count: sql<number>`cast(count(${squadRequests.id}) as int)`,
        })
        .from(squadRequests)
        .where(eq(squadRequests.status, "pending"))
        .groupBy(squadRequests.postId);

      const pendingCountMap = new Map<number, number>();
      for (const p of pendingRequests) {
        pendingCountMap.set(p.postId, p.count);
      }

      let result = posts.map((post) => ({
        ...post,
        currentUserRequestStatus: requestMap.get(post.id) || null,
        acceptedMembers: acceptedMap.get(post.id) || [],
        pendingRequestsCount: pendingCountMap.get(post.id) || 0,
      }));

      if (input.authorId === 999999) {
        const mockBoardPosts = MOCK_GUEST_POSTS.map((p) => ({
          ...p,
          authorLogin: "Guest User",
          authorAvatarUrl: null,
          currentUserRequestStatus: MOCK_GUEST_REQUESTS.find(r => r.postId === p.id && r.applicantId === ctx.user.id)?.status || null,
          acceptedMembers: p.acceptedMembers || [],
          pendingRequestsCount: MOCK_GUEST_REQUESTS.filter(r => r.postId === p.id && r.status === "pending").length,
        }));
        result = [...mockBoardPosts, ...result];
      }

      return result;
    }),
});
