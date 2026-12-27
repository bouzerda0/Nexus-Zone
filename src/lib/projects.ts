export type ProjectStatusBucket =
  | "in_audit"
  | "in_progress"
  | "retry_failed"
  | "next_in_programme"
  | "completed"
  | "other_tracks";

export type ProjectFilterTab = "all" | "in_progress" | "next" | "submitted" | "failed";

export interface StudentProgramme {
  eventId: number;
  path: string;
  name: string;
  level: number | null;
  isActive: boolean;
}

export interface ProjectSummaryItem {
  objectId: number | null;
  slug: string;
  title: string;
  programmeKey: string;
  programmeLabel: string;
  inStudentProgramme: boolean;
  bucket: ProjectStatusBucket;
  statusLabel: string;
  grade: number | null;
  isDone: boolean;
  xpEarned: number;
  groupStatus: string | null;
  pendingAuditCount: number;
  updatedAt: string | null;
  description: string | null;
  fromCatalogOnly?: boolean;
}

export interface ProjectsDirectoryResponse {
  ok: true;
  login: string;
  programmes: StudentProgramme[];
  projects: ProjectSummaryItem[];
  sourceConfigured: boolean;
  canManageConfig: boolean;
  fetchedAt: string;
}

export interface ProjectAttemptItem {
  id: number;
  grade: number | null;
  isDone: boolean;
  path: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ProjectGroupMemberItem {
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
  isCaptain: boolean;
  accepted: boolean | null;
}

export interface ProjectAuditorItem {
  auditId: number;
  auditorLogin: string;
  displayName: string | null;
  avatarUrl: string | null;
  grade: number | null;
  closureType: string | null;
  verdict: "passed" | "failed" | "pending";
  createdAt: string | null;
  endAt: string | null;
}

export interface ProjectPeerItem {
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
  status: string;
  grade: number | null;
  updatedAt: string | null;
}

export interface ProjectSubjectPayload {
  configured: boolean;
  found: boolean;
  slug: string;
  matchedSlug: string | null;
  sourceUrl: string | null;
  rawUrl: string | null;
  attemptedUrl: string | null;
  content: string | null;
  contentType?: string | null;
  httpStatus?: number | null;
  fetchedAt: string | null;
  cached: boolean;
  error: string | null;
}

export interface ProjectAttrsMetadata {
  language: string | null;
  subjectPath: string | null;
  auditPath: string | null;
  requiredAuditRatio: number | null;
  auditDelaySeconds: number | null;
  preQuestions: string[];
  postQuestions: string[];
}

export interface ProjectDetailPayload {
  ok: true;
  slug: string;
  title: string;
  objectId: number | null;
  programmeLabel: string;
  bucket: ProjectStatusBucket;
  statusLabel: string;
  hasStartedOrSubmitted: boolean;
  finalGrade: number | null;
  xpEarned: number;
  metadata?: ProjectAttrsMetadata | null;
  group: {
    id: number;
    captainLogin: string;
    status: string;
    path: string | null;
    createdAt: string | null;
    members: ProjectGroupMemberItem[];
  } | null;
  attempts: ProjectAttemptItem[];
  auditors: ProjectAuditorItem[];
  peers: {
    completed: ProjectPeerItem[];
    working: ProjectPeerItem[];
  };
  subject: ProjectSubjectPayload;
  audit?: ProjectSubjectPayload | null;
  canManageConfig: boolean;
}

export interface ProjectSourceConfigDto {
  template: string;
  isDefaultPlaceholder: boolean;
  usingEnvFallback: boolean;
  hasGithubToken: boolean;
  updatedAt: string | null;
}

export const DEFAULT_PROJECTS_URL_TEMPLATE =
  "<PASTE_YOUR_GITHUB_LINK_HERE>/{slug}/README.md";

const LEGACY_PLACEHOLDER_TOKEN = "<PUT_YOUR_GITHUB_RAW_URL_HERE>";
const PLACEHOLDER_TOKEN = "<PASTE_YOUR_GITHUB_LINK_HERE>";

export const STATUS_PRIORITY_ORDER: Record<ProjectStatusBucket, number> = {
  in_audit: 1,
  in_progress: 2,
  retry_failed: 3,
  next_in_programme: 4,
  completed: 5,
  other_tracks: 6,
};

export const STATUS_BUCKET_LABELS: Record<ProjectStatusBucket, string> = {
  in_audit: "In Audit",
  in_progress: "In Progress",
  retry_failed: "Retry / Failed",
  next_in_programme: "Next in Programme",
  completed: "Completed",
  other_tracks: "Other Tracks",
};

export const PROJECT_FILTER_TABS: ReadonlyArray<{ id: ProjectFilterTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "in_progress", label: "In Progress" },
  { id: "next", label: "Next" },
  { id: "submitted", label: "Submitted" },
  { id: "failed", label: "Failed" },
];

export function isPlaceholderTemplate(template: string | null | undefined): boolean {
  const trimmed = (template ?? "").trim();
  return (
    !trimmed ||
    trimmed.includes(PLACEHOLDER_TOKEN) ||
    trimmed.includes(LEGACY_PLACEHOLDER_TOKEN)
  );
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return false;

  const [, a, b] = ipv4Match.map(Number);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function normalizeGithubSubjectTemplate(
  rawInput: string
):
  | { valid: true; template: string; autoConverted: boolean; isPlaceholder: boolean }
  | { valid: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed || isPlaceholderTemplate(trimmed)) {
    return {
      valid: true,
      template: DEFAULT_PROJECTS_URL_TEMPLATE,
      autoConverted: false,
      isPlaceholder: true,
    };
  }
  if (trimmed.length > 512) {
    return { valid: false, error: "URL template must be 512 characters or fewer." };
  }

  let candidate = trimmed;
  let autoConverted = false;

  const probeSource = candidate.replace(/\{slug\}/g, "sample-project");
  let parsedProbe: URL;
  try {
    parsedProbe = new URL(probeSource);
  } catch {
    return { valid: false, error: "Enter a valid HTTPS GitHub URL or template." };
  }

  if (parsedProbe.protocol !== "https:") {
    return { valid: false, error: "Endpoint URL must use https://." };
  }
  if (isBlockedHostname(parsedProbe.hostname)) {
    return { valid: false, error: "Private or local network hostnames are not allowed." };
  }

  const hostLower = parsedProbe.hostname.toLowerCase();
  if (hostLower === "github.com" || hostLower === "www.github.com") {
    const rawPath = candidate.replace(/^https:\/\/(?:www\.)?github\.com/i, "").split(/[?#]/)[0];
    const parts = rawPath.split("/").filter(Boolean);
    if (parts.length < 2) {
      return { valid: false, error: "GitHub URL must include owner and repository name." };
    }
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    let branch = "main";
    let folderParts: string[] = [];

    if (parts[2] === "tree" || parts[2] === "blob") {
      if (parts.length < 4) {
        return { valid: false, error: "GitHub branch path is incomplete." };
      }
      branch = parts[3];
      folderParts = parts.slice(4);
    } else if (parts.length > 2) {
      folderParts = parts.slice(2);
    }

    const cleanFolder = folderParts.join("/").replace(/\/+$/, "");
    if (cleanFolder.includes("{slug}")) {
      candidate = cleanFolder.toLowerCase().endsWith(".md")
        ? `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${cleanFolder}`
        : `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${cleanFolder}/README.md`;
    } else {
      const strippedReadme = cleanFolder.replace(/\/readme\.md$/i, "");
      const prefix = strippedReadme ? `${strippedReadme}/` : "";
      candidate = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${prefix}{slug}/README.md`;
    }
    autoConverted = true;
  } else if (!candidate.includes("{slug}")) {
    const cleanBase = candidate.replace(/\/+$/, "");
    candidate = `${cleanBase}/{slug}/README.md`;
    autoConverted = true;
  }

  const finalProbe = candidate.replace(/\{slug\}/g, "sample-project");
  try {
    const parsed = new URL(finalProbe);
    if (parsed.protocol !== "https:") {
      return { valid: false, error: "Endpoint URL must use https://." };
    }
    if (isBlockedHostname(parsed.hostname)) {
      return { valid: false, error: "Private or local network hostnames are not allowed." };
    }
    return { valid: true, template: candidate, autoConverted, isPlaceholder: false };
  } catch {
    return { valid: false, error: "Enter a valid HTTPS URL template." };
  }
}

export function validateProjectsUrlTemplate(
  rawTemplate: string
): { valid: true; template: string } | { valid: false; error: string } {
  const normalized = normalizeGithubSubjectTemplate(rawTemplate);
  if (!normalized.valid) {
    return normalized;
  }
  return { valid: true, template: normalized.template };
}

export function compactProjectKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function normalizeProjectSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatProjectTitle(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return "Untitled Project";
  if (/^[a-z0-9_-]+$/.test(trimmed)) {
    return trimmed
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
  return trimmed;
}

export function buildSlugCandidates(rawSlugOrName: string): string[] {
  const cleaned = rawSlugOrName.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned.includes("..")) return [];

  const exact = cleaned;
  const lower = cleaned.toLowerCase();
  const kebab = lower
    .replace(/[_\s/]+/g, "-")
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  const snake = lower
    .replace(/[-\s/]+/g, "_")
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  return Array.from(new Set([exact, lower, kebab, snake].filter((s) => s.length > 0)));
}

export function buildSubjectUrlForSlug(
  template: string,
  slugCandidate: string
): string | null {
  const normalized = normalizeGithubSubjectTemplate(template);
  if (!normalized.valid || normalized.isPlaceholder) return null;

  const safeCandidate = slugCandidate
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  if (!safeCandidate) return null;

  const resolved = normalized.template.includes("{slug}")
    ? normalized.template.replace(/\{slug\}/g, safeCandidate)
    : `${normalized.template.replace(/\/+$/, "")}/${safeCandidate}/README.md`;

  try {
    const parsed = new URL(resolved);
    if (parsed.protocol !== "https:" || isBlockedHostname(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildSubjectUrlVariantsForSlug(
  template: string,
  slugCandidate: string
): string[] {
  const primary = buildSubjectUrlForSlug(template, slugCandidate);
  if (!primary) return [];

  const variants: string[] = [primary];
  const addCasingVariant = (url: string) => {
    if (url.endsWith("/README.md")) {
      variants.push(`${url.slice(0, -"/README.md".length)}/readme.md`);
    } else if (url.endsWith("/readme.md")) {
      variants.push(`${url.slice(0, -"/readme.md".length)}/README.md`);
    }
  };
  addCasingVariant(primary);

  try {
    const parsed = new URL(primary);
    if (parsed.hostname.toLowerCase() === "raw.githubusercontent.com") {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 4 && parts[2] === "main") {
        const masterPath = [parts[0], parts[1], "master", ...parts.slice(3)].join("/");
        const masterUrl = `${parsed.origin}/${masterPath}${parsed.search}`;
        variants.push(masterUrl);
        addCasingVariant(masterUrl);
      }
    }
  } catch {
    // Ignore malformed fallback URL
  }

  return Array.from(new Set(variants));
}

export function deriveCatalogBaseUrls(template: string): string[] {
  const normalized = normalizeGithubSubjectTemplate(template);
  if (!normalized.valid || normalized.isPlaceholder) return [];

  const baseStr = normalized.template.includes("{slug}")
    ? normalized.template.split("{slug}")[0].replace(/\/+$/, "")
    : normalized.template.replace(/\/+$/, "");

  if (!baseStr) return [];
  try {
    const parsed = new URL(baseStr);
    if (parsed.protocol !== "https:" || isBlockedHostname(parsed.hostname)) {
      return [];
    }
    const cleanBase = parsed.toString().replace(/\/+$/, "");
    return [`${cleanBase}/catalog.json`, `${cleanBase}/index.json`];
  } catch {
    return [];
  }
}

export function toGithubWebUrl(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === "raw.githubusercontent.com") {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 4) {
        const [owner, repo, branch, ...rest] = parts;
        return `https://github.com/${owner}/${repo}/blob/${branch}/${rest.join("/")}`;
      }
    }
    if (parsed.hostname === "api.github.com") {
      const match = parsed.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/);
      if (match) {
        const ref = parsed.searchParams.get("ref") || "main";
        return `https://github.com/${match[1]}/${match[2]}/blob/${ref}/${match[3]}`;
      }
    }
    return rawUrl;
  } catch {
    return null;
  }
}

export function classifyProjectStatusBucket(input: {
  inStudentProgramme: boolean;
  groupStatus?: string | null;
  pendingAuditCount?: number;
  isDone?: boolean | null;
  grade?: number | null;
  hasProgress?: boolean;
}): ProjectStatusBucket {
  const normalizedGroupStatus = (input.groupStatus ?? "").trim().toLowerCase();
  const pendingAudits = input.pendingAuditCount ?? 0;

  if (pendingAudits > 0 || normalizedGroupStatus === "audit") {
    return "in_audit";
  }

  if (
    normalizedGroupStatus === "setup" ||
    normalizedGroupStatus === "working" ||
    (input.hasProgress && input.isDone === false)
  ) {
    return "in_progress";
  }

  if (input.isDone === true) {
    if (typeof input.grade === "number" && input.grade < 1) {
      return "retry_failed";
    }
    return "completed";
  }

  if (typeof input.grade === "number") {
    return input.grade < 1 ? "retry_failed" : "completed";
  }

  if (input.inStudentProgramme) {
    return "next_in_programme";
  }

  return "other_tracks";
}

export function sortProjectsByRelevance<T extends ProjectSummaryItem>(projects: T[]): T[] {
  return [...projects].sort((a, b) => {
    const rankDiff = STATUS_PRIORITY_ORDER[a.bucket] - STATUS_PRIORITY_ORDER[b.bucket];
    if (rankDiff !== 0) return rankDiff;

    if (a.inStudentProgramme !== b.inStudentProgramme) {
      return a.inStudentProgramme ? -1 : 1;
    }

    const aTime = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const bTime = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    if (aTime !== bTime && (a.bucket === "in_audit" || a.bucket === "in_progress" || a.bucket === "retry_failed" || a.bucket === "completed")) {
      return bTime - aTime;
    }

    return a.title.localeCompare(b.title);
  });
}

export function matchesStatusFilter(
  project: Pick<ProjectSummaryItem, "bucket">,
  filter: ProjectFilterTab
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "in_progress":
      return project.bucket === "in_progress" || project.bucket === "in_audit";
    case "next":
      return project.bucket === "next_in_programme";
    case "submitted":
      return project.bucket === "in_audit" || project.bucket === "completed";
    case "failed":
      return project.bucket === "retry_failed";
    default:
      return true;
  }
}

export function filterProjectsList<T extends ProjectSummaryItem>(
  projects: T[],
  options: {
    searchQuery?: string;
    statusFilter?: ProjectFilterTab;
    programmeFilter?: string;
  }
): T[] {
  const query = (options.searchQuery ?? "").trim().toLowerCase();
  const statusFilter = options.statusFilter ?? "all";
  const programmeFilter = (options.programmeFilter ?? "all").trim();

  return projects.filter((project) => {
    if (!matchesStatusFilter(project, statusFilter)) return false;
    if (programmeFilter && programmeFilter !== "all" && project.programmeKey !== programmeFilter) {
      return false;
    }
    if (query) {
      const haystack = `${project.title} ${project.slug} ${project.programmeLabel} ${project.statusLabel}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export function formatProjectXp(xp: number): string {
  if (!Number.isFinite(xp) || xp <= 0) return "0 B";
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1000) return `${(xp / 1000).toFixed(1)} KB`;
  return `${Math.round(xp)} B`;
}

export function formatProjectGrade(grade: number | null): string {
  if (grade === null || !Number.isFinite(grade)) return "—";
  return Number.isInteger(grade) ? grade.toFixed(1) : grade.toFixed(2).replace(/0$/, "");
}

export function formatCountdownShort(endAtIso: string | null, nowMs = Date.now()): string | null {
  if (!endAtIso) return null;
  const endMs = Date.parse(endAtIso);
  if (Number.isNaN(endMs)) return null;
  const diffMs = endMs - nowMs;
  if (diffMs <= 0) return "Expired";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins}m left`;
  return `${Math.max(1, mins)}m left`;
}

export function deriveProgrammeFromPath(rawPath: string | null | undefined, fallbackName?: string | null): {
  key: string;
  label: string;
} {
  const path = (rawPath ?? "").trim();
  const cleanFallback = (fallbackName ?? "").trim();

  if (path) {
    const lower = path.toLowerCase();
    if (lower.includes("piscine-go")) return { key: "piscine-go", label: "Piscine Go" };
    if (lower.includes("piscine-rust")) return { key: "piscine-rust", label: "Piscine Rust" };
    if (lower.includes("piscine-js")) return { key: "piscine-js", label: "Piscine JS" };
    if (lower.includes("piscine-java")) return { key: "piscine-java", label: "Piscine Java" };
    if (lower.includes("/oujda/module") || lower.includes("/div-01")) {
      return { key: "module", label: "Cursus Module" };
    }
    const parts = path.split("/").filter(Boolean);
    const tail = parts[parts.length - 1];
    if (tail) {
      return {
        key: normalizeProjectSlug(tail) || "general",
        label: formatProjectTitle(tail),
      };
    }
  }

  if (cleanFallback) {
    return {
      key: normalizeProjectSlug(cleanFallback) || "general",
      label: formatProjectTitle(cleanFallback),
    };
  }

  return { key: "general", label: "General Curriculum" };
}

export const ZONE01_CONTENT_ORIGIN = "https://learn.zone01oujda.ma";

/**
 * Validates that a subject/audit path from Zone01 Hasura `attrs` is a safe
 * relative `/api/content/...` path (SSRF & traversal guard).
 */
export function buildSafeZone01ContentUrl(
  rawPath: string | null | undefined,
  baseOrigin = ZONE01_CONTENT_ORIGIN
): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("/api/content/")) return null;
  if (
    trimmed.includes("\\") ||
    [...trimmed].some((ch) => {
      const code = ch.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    })
  ) {
    return null;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(baseOrigin);
    if (originUrl.protocol !== "https:" && originUrl.protocol !== "http:") {
      return null;
    }
  } catch {
    return null;
  }

  try {
    const resolved = new URL(trimmed, originUrl.origin);
    if (resolved.origin !== originUrl.origin) return null;
    if (!resolved.pathname.startsWith("/api/content/")) return null;
    const rawSegments = trimmed.split("?")[0].split("#")[0].split("/");
    if (rawSegments.some((seg) => seg === "..")) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Builds ordered, traversal-safe `/api/content/...` audit README candidates
 * from an explicit `attrs.validations[].form` / `attrs.audit` path and sibling
 * paths derived from the project's `attrs.subject` directory (same content image).
 */
export function deriveAuditContentPathCandidates(
  subjectPath: string | null | undefined,
  explicitAuditPath: string | null | undefined
): string[] {
  const candidates: string[] = [];
  const addIfSafe = (raw: string | null | undefined) => {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (!buildSafeZone01ContentUrl(trimmed)) return;
    if (!candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  addIfSafe(explicitAuditPath);

  if (typeof subjectPath === "string") {
    const cleanSubject = subjectPath.trim().split(/[?#]/)[0];
    if (cleanSubject && buildSafeZone01ContentUrl(cleanSubject)) {
      const hasFileExt = /\/[^/]+\.[a-z0-9]+$/i.test(cleanSubject);
      const baseDir = hasFileExt
        ? cleanSubject.slice(0, cleanSubject.lastIndexOf("/"))
        : cleanSubject.replace(/\/+$/, "");

      const normalizedDir = baseDir.replace(/\/+$/, "");
      if (
        normalizedDir.startsWith("/api/content/") &&
        normalizedDir.length > "/api/content/".length &&
        !/\/audit$/i.test(normalizedDir)
      ) {
        addIfSafe(`${normalizedDir}/audit/README.md`);
        addIfSafe(`${normalizedDir}/audit/readme.md`);
      }
    }
  }

  return candidates;
}

export function resolveZone01RelativeUrl(
  target: string | undefined,
  baseRawUrl: string | null
): string | null {
  if (!target) return null;
  const trimmed = target.trim();
  if (!trimmed) return null;

  // eslint-disable-next-line no-control-regex
  const stripped = trimmed.replace(/[\u0000-\u0020\u007F]+/g, "");
  if (stripped.startsWith("#")) return trimmed;

  const explicitScheme = stripped.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (explicitScheme) {
    const scheme = explicitScheme[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https" && scheme !== "mailto") {
      return null;
    }
    try {
      return new URL(trimmed).toString();
    } catch {
      return null;
    }
  }

  if (!baseRawUrl) return null;
  try {
    return new URL(trimmed, baseRawUrl).toString();
  } catch {
    return null;
  }
}

export function formatAuditDelay(delaySeconds: number | null | undefined): string {
  if (typeof delaySeconds !== "number" || !Number.isFinite(delaySeconds) || delaySeconds <= 0) {
    return "—";
  }
  const totalMinutes = Math.round(delaySeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export interface MarkdownHeadingSection {
  level: number;
  headingText: string;
  startLine: number;
  rawMarkdown: string;
}

/**
 * Slices raw Markdown into heading sections (h2/h3) so each heading row can copy
 * its own heading + body up to the next heading of equal or higher level.
 */
export function extractMarkdownHeadingSections(markdown: string): MarkdownHeadingSection[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const sections: MarkdownHeadingSection[] = [];
  let inFence = false;
  let fenceChar = "";

  const headingMeta: Array<{ level: number; text: string; lineIdx: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) {
      headingMeta.push({
        level: match[1].length,
        text: match[2].trim(),
        lineIdx: i,
      });
    }
  }

  for (let i = 0; i < headingMeta.length; i++) {
    const current = headingMeta[i];
    if (current.level !== 2 && current.level !== 3) continue;

    let endLineIdx = lines.length;
    for (let j = i + 1; j < headingMeta.length; j++) {
      if (headingMeta[j].level <= current.level) {
        endLineIdx = headingMeta[j].lineIdx;
        break;
      }
    }

    sections.push({
      level: current.level,
      headingText: current.text,
      startLine: current.lineIdx + 1,
      rawMarkdown: lines.slice(current.lineIdx, endLineIdx).join("\n").trim(),
    });
  }

  return sections;
}

/**
 * Removes a single leading Markdown H1 title (ATX `# Title` or Setext `Title\n===`)
 * and immediately following blank lines so the Audit view shows content only.
 */
export function stripLeadingMarkdownTitle(markdown: string): string {
  if (!markdown) return "";
  const normalized = markdown.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  const trimmedStart = normalized.replace(/^\n+/, "");
  const match = trimmedStart.match(
    /^[ \t]*#[ \t]+[^\n]*(?:\n|$)|^[ \t]*[^\n]+\n[ \t]*=+[ \t]*(?:\n|$)/
  );
  if (!match) return markdown;
  const remainder = trimmedStart.slice(match[0].length).replace(/^\n+/, "");
  return remainder.trim() ? remainder : trimmedStart.trim();
}

