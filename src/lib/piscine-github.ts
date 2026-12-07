import type {
  GithubRepoConfig,
  GithubSubjectContent,
  GithubSubjectFile,
  GithubSubjectFileKind,
  GithubSubjectMatchResult,
  GithubSubjectsIndex,
  GithubTreeEntry,
  MarkdownHeading,
} from "@/types/piscine-github";

const envRecord =
  typeof import.meta !== "undefined" &&
  (import.meta as { env?: Record<string, string | undefined> }).env
    ? (import.meta as { env?: Record<string, string | undefined> }).env!
    : {};

export const GITHUB_CONFIG: GithubRepoConfig = {
  owner: "01-edu",
  repo: "public",
  branch: (envRecord.VITE_01EDU_GITHUB_BRANCH || "master").trim() || "master",
  subjectsRoot: "subjects",
};

export const GITHUB_SUBJECTS_WEB_URL = `https://github.com/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/tree/${GITHUB_CONFIG.branch}/${GITHUB_CONFIG.subjectsRoot}`;

const INDEX_STORAGE_KEY = `nexus_01edu_subjects_index_v1_${GITHUB_CONFIG.branch}`;
const INDEX_MEMORY_TTL_MS = 30 * 60 * 1000;
const INDEX_STORAGE_TTL_MS = 6 * 60 * 60 * 1000;
const CONTENT_MEMORY_TTL_MS = 15 * 60 * 1000;

export class GithubServiceError extends Error {
  kind: "rate_limit" | "not_found" | "forbidden" | "network" | "invalid";
  status?: number;
  resetAt?: number;

  constructor(
    message: string,
    kind: GithubServiceError["kind"],
    options?: { status?: number; resetAt?: number }
  ) {
    super(message);
    this.name = "GithubServiceError";
    this.kind = kind;
    this.status = options?.status;
    this.resetAt = options?.resetAt;
  }
}

// ── In-Memory Caches & Request Deduplication ─────────────────────────

let indexMemoryCache: GithubSubjectsIndex | null = null;
const dirFilesCache = new Map<string, { files: GithubSubjectFile[]; fetchedAt: number }>();
const fileTextCache = new Map<string, { content: string; fetchedAt: number }>();
const pendingRequests = new Map<string, Promise<unknown>>();

export function clearGithubSubjectCaches(): void {
  indexMemoryCache = null;
  dirFilesCache.clear();
  fileTextCache.clear();
  pendingRequests.clear();
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(INDEX_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

function dedupeAsync<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = pendingRequests.get(key);
  if (existing) return existing as Promise<T>;
  const promise = fn().finally(() => {
    pendingRequests.delete(key);
  });
  pendingRequests.set(key, promise);
  return promise;
}

// ── URL, Path & Markdown Security Utilities ──────────────────────────

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export function sanitizeSafeUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Strip control characters and whitespace before inspecting scheme
  // eslint-disable-next-line no-control-regex
  const controlStripped = trimmed.replace(/[\u0000-\u0020\u007F]+/g, "");

  if (controlStripped.startsWith("#")) {
    return trimmed;
  }

  // Relative paths without an explicit scheme are safe only if no scheme prefix exists
  const schemeMatch = controlStripped.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!schemeMatch) {
    if (controlStripped.startsWith("//")) {
      return `https:${trimmed}`;
    }
    return trimmed;
  }

  const protocol = `${schemeMatch[1].toLowerCase()}:`;
  if (!SAFE_URL_PROTOCOLS.has(protocol)) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeRepoPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, "/").trim();
  const segments = cleaned.split("/");
  const out: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (out.length > 0) out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join("/");
}

export function resolveGithubRelativePath(
  baseFileOrDir: string,
  relativeTarget: string,
  isFileBase = false
): string {
  const strippedTarget = relativeTarget.split("#")[0].split("?")[0].trim();
  if (!strippedTarget) return normalizeRepoPath(baseFileOrDir);
  if (strippedTarget.startsWith("/")) {
    return normalizeRepoPath(strippedTarget.slice(1));
  }
  const normalizedBase = normalizeRepoPath(baseFileOrDir);
  const baseDir = isFileBase
    ? normalizedBase.split("/").slice(0, -1).join("/")
    : normalizedBase;
  return normalizeRepoPath(baseDir ? `${baseDir}/${strippedTarget}` : strippedTarget);
}

function encodeRepoPathSegments(repoPath: string): string {
  return normalizeRepoPath(repoPath)
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function buildRawGithubUrl(
  repoPath: string,
  branch = GITHUB_CONFIG.branch
): string {
  const encoded = encodeRepoPathSegments(repoPath);
  return `https://raw.githubusercontent.com/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/${encodeURIComponent(branch)}/${encoded}`;
}

export function buildGithubTreeUrl(
  repoPath: string,
  branch = GITHUB_CONFIG.branch
): string {
  const encoded = encodeRepoPathSegments(repoPath);
  return `https://github.com/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/tree/${encodeURIComponent(branch)}/${encoded}`;
}

export function buildGithubBlobUrl(
  repoPath: string,
  branch = GITHUB_CONFIG.branch
): string {
  const encoded = encodeRepoPathSegments(repoPath);
  return `https://github.com/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/blob/${encodeURIComponent(branch)}/${encoded}`;
}

export function classifySubjectFileKind(filePath: string): GithubSubjectFileKind {
  const lower = filePath.toLowerCase();
  if (/\.(md|markdown|mdx)$/.test(lower)) return "markdown";
  if (/\.(png|jpe?g|gif|svg|webp|bmp|ico)$/.test(lower)) return "image";
  if (/\.pdf$/.test(lower)) return "pdf";
  if (
    /\.(rs|go|js|ts|jsx|tsx|py|java|c|cpp|h|hpp|sh|bash|css|html|toml|yaml|yml|mod|sum)$/.test(
      lower
    ) ||
    /(^|\/)(dockerfile|makefile|cargo\.toml)$/i.test(lower)
  ) {
    return "code";
  }
  if (/\.(csv|tsv|json|txt|data|names|xml|sql)$/.test(lower)) return "data";
  return "other";
}

export interface ResolvedMarkdownLink {
  kind: "anchor" | "markdown" | "external" | "blocked";
  href: string | null;
  repoPath?: string;
}

export function resolveMarkdownLink(
  rawHref: string | null | undefined,
  activeFilePath: string | null,
  subjectDir: string | null,
  branch = GITHUB_CONFIG.branch
): ResolvedMarkdownLink {
  const safe = sanitizeSafeUrl(rawHref);
  if (!safe) {
    return { kind: "blocked", href: null };
  }

  if (safe.startsWith("#")) {
    return { kind: "anchor", href: safe };
  }

  if (/^https?:\/\//i.test(safe) || /^mailto:/i.test(safe)) {
    return { kind: "external", href: safe };
  }

  // Relative repo link inside the subject directory
  const base = activeFilePath || subjectDir || GITHUB_CONFIG.subjectsRoot;
  const resolvedPath = resolveGithubRelativePath(base, safe, Boolean(activeFilePath));
  if (/\.md(#.*)?$/i.test(safe)) {
    return {
      kind: "markdown",
      href: buildGithubBlobUrl(resolvedPath, branch),
      repoPath: resolvedPath,
    };
  }

  return {
    kind: "external",
    href: buildRawGithubUrl(resolvedPath, branch),
    repoPath: resolvedPath,
  };
}

export function resolveMarkdownImageSrc(
  rawSrc: string | null | undefined,
  activeFilePath: string | null,
  subjectDir: string | null,
  branch = GITHUB_CONFIG.branch
): string | null {
  const safe = sanitizeSafeUrl(rawSrc);
  if (!safe) return null;

  if (/^https?:\/\//i.test(safe)) {
    // Rewrite GitHub blob URLs to raw URLs so <img> renders the image directly
    const blobMatch = safe.match(
      /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i
    );
    if (blobMatch) {
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}/${blobMatch[4]}`;
    }
    return safe;
  }

  const base = activeFilePath || subjectDir || GITHUB_CONFIG.subjectsRoot;
  const resolvedPath = resolveGithubRelativePath(base, safe, Boolean(activeFilePath));
  return buildRawGithubUrl(resolvedPath, branch);
}

// ── Markdown Heading Extraction (TOC) ────────────────────────────────

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "section";
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, "$1$2")
    .replace(/[*~]+/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  if (!markdown) return [];
  const lines = markdown.split(/\r?\n/);
  const headings: MarkdownHeading[] = [];
  const seenCounts = new Map<string, number>();
  let activeFence: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!activeFence) {
        activeFence = marker;
      } else if (activeFence === marker) {
        activeFence = null;
      }
      continue;
    }
    if (activeFence) continue;

    const match = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (!match) continue;
    const level = match[1].length;
    const text = stripInlineMarkdown(match[2]);
    if (!text) continue;

    const baseSlug = slugifyHeading(text);
    const prevCount = seenCounts.get(baseSlug) ?? 0;
    seenCounts.set(baseSlug, prevCount + 1);
    const id = prevCount === 0 ? baseSlug : `${baseSlug}-${prevCount}`;
    headings.push({ id, text, level });
  }

  return headings;
}

// ── GitHub REST & Raw API Fetchers ───────────────────────────────────

function parseRateLimitError(res: Response): GithubServiceError {
  const remaining = res.headers.get("x-ratelimit-remaining");
  const resetHeader = res.headers.get("x-ratelimit-reset");
  const resetAt = resetHeader ? Number(resetHeader) * 1000 : undefined;

  if (res.status === 429 || (res.status === 403 && remaining === "0")) {
    const resetText =
      resetAt && Number.isFinite(resetAt)
        ? ` Rate limit resets around ${new Date(resetAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}.`
        : "";
    return new GithubServiceError(
      `GitHub API rate limit reached while loading subjects.${resetText}`,
      "rate_limit",
      { status: res.status, resetAt }
    );
  }

  if (res.status === 403) {
    return new GithubServiceError(
      "Access to this GitHub resource is temporarily restricted.",
      "forbidden",
      { status: res.status }
    );
  }

  if (res.status === 404) {
    return new GithubServiceError("Subject resource not found on GitHub.", "not_found", {
      status: 404,
    });
  }

  return new GithubServiceError(
    `GitHub request failed (${res.status}).`,
    "network",
    { status: res.status }
  );
}

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(",");
  for (const part of parts) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/i);
    if (match) return match[1];
  }
  return null;
}

async function fetchGithubJson<T>(url: string, signal?: AbortSignal): Promise<{ data: T; nextUrl: string | null }> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
      },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new GithubServiceError(
      "Unable to connect to GitHub API. Check your network connection.",
      "network"
    );
  }

  if (!res.ok) {
    throw parseRateLimitError(res);
  }

  const data = (await res.json()) as T;
  const nextUrl = parseNextLinkHeader(res.headers.get("link"));
  return { data, nextUrl };
}

function buildIndexFromTreeEntries(
  entries: GithubTreeEntry[],
  branch: string,
  source: GithubSubjectsIndex["source"]
): GithubSubjectsIndex {
  const dirSet = new Set<string>();
  const filesByDirectory: Record<string, GithubTreeEntry[]> = {};
  const prefix = `${GITHUB_CONFIG.subjectsRoot}/`;

  for (const entry of entries) {
    if (!entry.path.startsWith(prefix)) continue;
    if (entry.type === "tree") {
      dirSet.add(entry.path);
    } else if (entry.type === "blob") {
      const parentDir = entry.path.split("/").slice(0, -1).join("/");
      if (parentDir && parentDir !== GITHUB_CONFIG.subjectsRoot) {
        dirSet.add(parentDir);
        // Also ensure ancestor subject directory knows about nested files (like audit/README.md or images/foo.png)
        const parts = parentDir.split("/");
        if (parts.length >= 2) {
          const directSubjectDir = parts.slice(0, 2).join("/");
          if (!filesByDirectory[directSubjectDir]) filesByDirectory[directSubjectDir] = [];
          filesByDirectory[directSubjectDir].push(entry);

          if (parts.length >= 3) {
            const nestedSubjectDir = parts.slice(0, 3).join("/");
            if (nestedSubjectDir !== directSubjectDir) {
              if (!filesByDirectory[nestedSubjectDir]) filesByDirectory[nestedSubjectDir] = [];
              filesByDirectory[nestedSubjectDir].push(entry);
            }
          }
          if (parts.length >= 4) {
            const deepSubjectDir = parts.slice(0, 4).join("/");
            if (!filesByDirectory[deepSubjectDir]) filesByDirectory[deepSubjectDir] = [];
            filesByDirectory[deepSubjectDir].push(entry);
          }
        }
      }
    }
  }

  return {
    branch,
    directories: Array.from(dirSet).sort(),
    filesByDirectory,
    fetchedAt: Date.now(),
    source,
  };
}

function readIndexFromStorage(): GithubSubjectsIndex | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(INDEX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GithubSubjectsIndex;
    if (
      !parsed ||
      !Array.isArray(parsed.directories) ||
      typeof parsed.fetchedAt !== "number" ||
      Date.now() - parsed.fetchedAt > INDEX_STORAGE_TTL_MS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeIndexToStorage(index: GithubSubjectsIndex): void {
  if (typeof localStorage === "undefined") return;
  try {
    // Store compact directory list + direct file mapping to stay well under localStorage quota
    localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(index));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Discovers all subject directories & file paths under `01-edu/public/subjects`.
 * Uses a single Git Trees API call (cached 30m in memory, 6h in localStorage),
 * falling back to paginated Contents API if needed.
 */
export async function discoverGithubSubjectsIndex(
  signal?: AbortSignal,
  forceRefresh = false
): Promise<GithubSubjectsIndex> {
  if (!forceRefresh && indexMemoryCache) {
    if (Date.now() - indexMemoryCache.fetchedAt < INDEX_MEMORY_TTL_MS) {
      return indexMemoryCache;
    }
  }

  if (!forceRefresh) {
    const stored = readIndexFromStorage();
    if (stored) {
      indexMemoryCache = stored;
      return stored;
    }
  }

  return dedupeAsync("subjects-index", async () => {
    const treeUrl = `https://api.github.com/repos/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/git/trees/${encodeURIComponent(
      GITHUB_CONFIG.branch
    )}?recursive=1`;

    try {
      const { data } = await fetchGithubJson<{
        truncated?: boolean;
        tree?: Array<{ path: string; type: "blob" | "tree"; size?: number }>;
      }>(treeUrl, signal);

      if (Array.isArray(data.tree) && data.tree.length > 0) {
        const index = buildIndexFromTreeEntries(
          data.tree.map((item) => ({
            path: item.path,
            type: item.type,
            size: item.size,
          })),
          GITHUB_CONFIG.branch,
          "git-tree"
        );
        indexMemoryCache = index;
        writeIndexToStorage(index);
        return index;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      // Fall through to Contents API pagination fallback if Git Trees failed cleanly
      if (err instanceof GithubServiceError && err.kind === "rate_limit") {
        throw err;
      }
    }

    // Fallback: Paginated Contents API on `/contents/subjects`
    const allDirs: GithubTreeEntry[] = [];
    let nextUrl: string | null = `https://api.github.com/repos/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/contents/${GITHUB_CONFIG.subjectsRoot}?ref=${encodeURIComponent(
      GITHUB_CONFIG.branch
    )}`;
    let pages = 0;
    while (nextUrl && pages < 10) {
      pages += 1;
      const pageRes: {
        data: Array<{ path: string; type: "dir" | "file"; size?: number }>;
        nextUrl: string | null;
      } = await fetchGithubJson(nextUrl, signal);
      for (const item of pageRes.data) {
        allDirs.push({
          path: item.path,
          type: item.type === "dir" ? "tree" : "blob",
          size: item.size,
        });
      }
      nextUrl = pageRes.nextUrl;
    }

    const fallbackIndex = buildIndexFromTreeEntries(
      allDirs,
      GITHUB_CONFIG.branch,
      "contents-api"
    );
    indexMemoryCache = fallbackIndex;
    writeIndexToStorage(fallbackIndex);
    return fallbackIndex;
  });
}

// ── Track-Aware Subject-to-Directory Mapping ─────────────────────────

const EXPLICIT_SUBJECT_MAP: Record<string, string> = {
  "how-2-js": "subjects/how-2-js",
  "how 2 js": "subjects/how-2-js",
  "more or less": "subjects/more-or-less",
  "concat str": "subjects/concat-str",
  "ascii art": "subjects/ascii-art",
  "ascii art web": "subjects/ascii-art-web",
  "go reloaded": "subjects/go-reloaded",
  "groupie tracker": "subjects/groupie-tracker",
  "make your game": "subjects/make-your-game",
  "real time forum": "subjects/real-time-forum",
  "social network": "subjects/social-network",
  "lem in": "subjects/lem-in",
  "tetris optimizer": "subjects/tetris-optimizer",
  "hello rust": "subjects/hello_rust",
};

const TRACK_SUBROOT_PREFERENCES: Record<string, string[]> = {
  java: ["subjects/java/piscine/", "subjects/java/checkpoints/", "subjects/java/raids/", "subjects/java/"],
  ai: ["subjects/ai/", "subjects/AI.GO/"],
  devops: ["subjects/devops/", "subjects/0-shell/"],
  blockchain: ["subjects/blockchain/"],
  cybersecurity: ["subjects/cybersecurity/"],
  ux: ["subjects/user-experience/"],
  mobile: ["subjects/mobile-dev/"],
};

const RESTRICTED_NESTED_SUBROOTS = [
  "subjects/mobile-dev/",
  "subjects/java/",
  "subjects/devops/",
  "subjects/ai/",
  "subjects/AI.GO/",
  "subjects/blockchain/",
  "subjects/cybersecurity/",
  "subjects/user-experience/",
  "subjects/0-shell/",
];

export function normalizeSlugToken(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function compactAlnumToken(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function extractSubjectsPathFromAttr(rawSubjectAttr: unknown): string | null {
  if (typeof rawSubjectAttr !== "string" || !rawSubjectAttr.trim()) return null;
  const raw = rawSubjectAttr.trim();
  const match = raw.match(/(?:^|\/)(subjects\/[^?#\s]+)/i);
  if (!match) return null;
  let extracted = normalizeRepoPath(match[1]);
  if (/\/README\.md$/i.test(extracted) || /\.md$/i.test(extracted)) {
    extracted = extracted.split("/").slice(0, -1).join("/");
  }
  if (!extracted || extracted === GITHUB_CONFIG.subjectsRoot) return null;
  return extracted;
}

function isDirAllowedForTrack(dirPath: string, trackKey: string): boolean {
  const normalizedTrack = (trackKey || "").toLowerCase();
  const trackPrefs = TRACK_SUBROOT_PREFERENCES[normalizedTrack] || [];

  // Allow any directory inside a track's own dedicated subroots
  if (trackPrefs.some((prefix) => dirPath.startsWith(prefix))) {
    return true;
  }

  // Block unrelated track-specific subtrees (e.g. never map Rust "Variables" -> "subjects/mobile-dev/variables")
  if (RESTRICTED_NESTED_SUBROOTS.some((prefix) => dirPath.startsWith(prefix))) {
    return false;
  }

  return true;
}

function isTopLevelSubjectDir(dirPath: string): boolean {
  const parts = dirPath.split("/");
  return parts.length === 2 && parts[0] === GITHUB_CONFIG.subjectsRoot;
}

export function resolveGithubSubject(params: {
  itemName: string;
  itemType: string;
  trackKey: string;
  nodePath?: string | null;
  attrs?: Record<string, unknown> | null;
  index: GithubSubjectsIndex;
}): GithubSubjectMatchResult {
  const { itemName, itemType, trackKey, nodePath, attrs, index } = params;
  const normalizedTrack = (trackKey || "").toLowerCase();
  const dirSet = new Set(index.directories);

  const triedCandidates: string[] = [];
  const rawCandidates = [
    itemName,
    typeof attrs?.displayedName === "string" ? attrs.displayedName : "",
    nodePath ? nodePath.split("/").filter(Boolean).pop() || "" : "",
  ]
    .map((s) => s.trim())
    .filter((s, i, arr) => s.length > 0 && arr.indexOf(s) === i);

  // Tier 1: Direct GraphQL `attrs.subject` / `attrs.githubPath` / `attrs.readme`
  const attrSources = [attrs?.subject, attrs?.githubPath, attrs?.readme];
  for (const src of attrSources) {
    const extracted = extractSubjectsPathFromAttr(src);
    if (extracted) {
      triedCandidates.push(`attr:${extracted}`);
      if (dirSet.has(extracted) || index.filesByDirectory[extracted]?.length) {
        return {
          matched: true,
          subjectDir: extracted,
          matchStrategy: "attrs-subject",
          confidence: "exact",
          debugInfo: {
            itemName,
            itemType,
            trackKey,
            triedCandidates,
            reason: `Matched via GraphQL subject attribute (${extracted}).`,
          },
        };
      }
      // If index came from paginated contents-api (top-level only), trust explicit attr path
      if (index.source === "contents-api") {
        return {
          matched: true,
          subjectDir: extracted,
          matchStrategy: "attrs-subject",
          confidence: "exact",
          debugInfo: {
            itemName,
            itemType,
            trackKey,
            triedCandidates,
            reason: `Resolved via GraphQL subject attribute (${extracted}).`,
          },
        };
      }
    }
  }

  // Tier 2: Explicit curated mapping
  for (const cand of rawCandidates) {
    const lower = cand.toLowerCase();
    const slug = normalizeSlugToken(cand);
    const mapped = EXPLICIT_SUBJECT_MAP[lower] || EXPLICIT_SUBJECT_MAP[slug];
    if (mapped) {
      triedCandidates.push(`explicit:${mapped}`);
      if (dirSet.has(mapped) && isDirAllowedForTrack(mapped, normalizedTrack)) {
        return {
          matched: true,
          subjectDir: mapped,
          matchStrategy: "explicit-map",
          confidence: "exact",
          debugInfo: {
            itemName,
            itemType,
            trackKey,
            triedCandidates,
            reason: `Matched via explicit mapping (${mapped}).`,
          },
        };
      }
    }
  }

  // Tier 3: Track-scoped exact and separator-normalized directory match
  const allowedDirs = index.directories.filter((d) =>
    isDirAllowedForTrack(d, normalizedTrack)
  );
  const trackPrefs = TRACK_SUBROOT_PREFERENCES[normalizedTrack] || [];

  const rankDir = (dirPath: string): number => {
    const prefIdx = trackPrefs.findIndex((p) => dirPath.startsWith(p));
    if (prefIdx !== -1) return prefIdx;
    if (isTopLevelSubjectDir(dirPath)) return 100;
    // Penalize audit/images/data internal subdirectories so they never win over subject root
    if (/\/(audit|images|data|resources|examples)$/i.test(dirPath)) return 999;
    return 200 + dirPath.split("/").length;
  };

  const sortedAllowedDirs = [...allowedDirs]
    .filter((d) => !/\/(audit|images|data|resources|examples)$/i.test(d))
    .sort((a, b) => rankDir(a) - rankDir(b));

  for (const cand of rawCandidates) {
    const lowerCand = cand.toLowerCase();
    const slugCand = normalizeSlugToken(cand);
    const compactCand = compactAlnumToken(cand);
    triedCandidates.push(cand, slugCand);

    // 3a: Exact leaf folder name (case-insensitive)
    const exactMatch = sortedAllowedDirs.find((dir) => {
      const leaf = (dir.split("/").pop() || "").toLowerCase();
      return leaf === lowerCand;
    });
    if (exactMatch) {
      return {
        matched: true,
        subjectDir: exactMatch,
        matchStrategy: "exact-normalized",
        confidence: "exact",
        debugInfo: {
          itemName,
          itemType,
          trackKey,
          triedCandidates,
          reason: `Exact folder match (${exactMatch}).`,
        },
      };
    }

    // 3b: Separator-normalized match (e.g. "Temperature Conv" -> "temperature_conv")
    if (slugCand) {
      const normMatch = sortedAllowedDirs.find((dir) => {
        const leaf = dir.split("/").pop() || "";
        return normalizeSlugToken(leaf) === slugCand;
      });
      if (normMatch) {
        return {
          matched: true,
          subjectDir: normMatch,
          matchStrategy: "exact-normalized",
          confidence: "normalized",
          debugInfo: {
            itemName,
            itemType,
            trackKey,
            triedCandidates,
            reason: `Normalized folder match (${normMatch}).`,
          },
        };
      }
    }

    // 3c: Compact alphanumeric match (only when unambiguous and length >= 4)
    if (compactCand.length >= 4) {
      const compactMatches = sortedAllowedDirs.filter((dir) => {
        const leaf = dir.split("/").pop() || "";
        return compactAlnumToken(leaf) === compactCand;
      });
      if (compactMatches.length === 1) {
        return {
          matched: true,
          subjectDir: compactMatches[0],
          matchStrategy: "exact-normalized",
          confidence: "normalized",
          debugInfo: {
            itemName,
            itemType,
            trackKey,
            triedCandidates,
            reason: `Compact identifier match (${compactMatches[0]}).`,
          },
        };
      }
    }
  }

  return {
    matched: false,
    subjectDir: null,
    matchStrategy: "unmatched",
    confidence: "none",
    debugInfo: {
      itemName,
      itemType,
      trackKey,
      triedCandidates: Array.from(new Set(triedCandidates)),
      reason: `No verified 01-edu/public directory matched "${itemName}" for track "${trackKey || "general"}".`,
    },
  };
}

// ── Subject Directory File Discovery & Content Fetching ──────────────

function toSubjectFiles(
  entries: GithubTreeEntry[],
  subjectDir: string,
  branch: string
): GithubSubjectFile[] {
  const prefix = `${subjectDir}/`;
  return entries
    .filter((e) => e.type === "blob" && e.path.startsWith(prefix))
    .map((entry) => {
      const relativePath = entry.path.slice(prefix.length);
      const name = entry.path.split("/").pop() || relativePath;
      return {
        name,
        path: entry.path,
        relativePath,
        size: entry.size ?? null,
        kind: classifySubjectFileKind(entry.path),
        rawUrl: buildRawGithubUrl(entry.path, branch),
        githubUrl: buildGithubBlobUrl(entry.path, branch),
        isAudit: /(^|\/)audit(\/|$)/i.test(relativePath),
      };
    })
    .sort((a, b) => {
      // Prioritize root README.md first, then root markdowns, then non-audit, then audit
      const aIsRootReadme = a.relativePath.toLowerCase() === "readme.md";
      const bIsRootReadme = b.relativePath.toLowerCase() === "readme.md";
      if (aIsRootReadme !== bIsRootReadme) return aIsRootReadme ? -1 : 1;
      if (a.isAudit !== b.isAudit) return a.isAudit ? 1 : -1;
      if (a.kind !== b.kind) {
        if (a.kind === "markdown") return -1;
        if (b.kind === "markdown") return 1;
      }
      return a.relativePath.localeCompare(b.relativePath);
    });
}

async function fetchDirectoryFilesViaContentsApi(
  subjectDir: string,
  branch: string,
  signal?: AbortSignal
): Promise<GithubSubjectFile[]> {
  const cached = dirFilesCache.get(subjectDir);
  if (cached && Date.now() - cached.fetchedAt < CONTENT_MEMORY_TTL_MS) {
    return cached.files;
  }

  return dedupeAsync(`dir:${subjectDir}`, async () => {
    const url = `https://api.github.com/repos/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/contents/${encodeRepoPathSegments(
      subjectDir
    )}?ref=${encodeURIComponent(branch)}`;

    const { data } = await fetchGithubJson<
      Array<{ name: string; path: string; type: "file" | "dir"; size?: number }>
    >(url, signal);

    const entries: GithubTreeEntry[] = [];
    const subdirs: string[] = [];
    for (const item of data) {
      if (item.type === "file") {
        entries.push({ path: item.path, type: "blob", size: item.size });
      } else if (item.type === "dir") {
        subdirs.push(item.path);
      }
    }

    // Inspect immediate subdirs (e.g. `audit/`, `images/`, `data/`) without unbounded recursion
    if (subdirs.length > 0) {
      const subResults = await Promise.allSettled(
        subdirs.slice(0, 6).map(async (subPath) => {
          const subUrl = `https://api.github.com/repos/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/contents/${encodeRepoPathSegments(
            subPath
          )}?ref=${encodeURIComponent(branch)}`;
          const res = await fetchGithubJson<
            Array<{ path: string; type: "file" | "dir"; size?: number }>
          >(subUrl, signal);
          return res.data;
        })
      );
      for (const r of subResults) {
        if (r.status === "fulfilled") {
          for (const subItem of r.value) {
            if (subItem.type === "file") {
              entries.push({ path: subItem.path, type: "blob", size: subItem.size });
            }
          }
        }
      }
    }

    const files = toSubjectFiles(entries, subjectDir, branch);
    dirFilesCache.set(subjectDir, { files, fetchedAt: Date.now() });
    return files;
  });
}

export async function fetchRawRepoFileText(
  repoPath: string,
  branch = GITHUB_CONFIG.branch,
  signal?: AbortSignal
): Promise<string> {
  const normalized = normalizeRepoPath(repoPath);
  const cacheKey = `${branch}:${normalized}`;
  const cached = fileTextCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CONTENT_MEMORY_TTL_MS) {
    return cached.content;
  }

  return dedupeAsync(`raw:${cacheKey}`, async () => {
    const rawUrl = buildRawGithubUrl(normalized, branch);
    let res: Response;
    try {
      res = await fetch(rawUrl, { signal });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      throw new GithubServiceError(
        "Network error while retrieving subject instructions from GitHub.",
        "network"
      );
    }

    if (res.status === 404) {
      throw new GithubServiceError(`File not found: ${normalized}`, "not_found", {
        status: 404,
      });
    }
    if (!res.ok) {
      throw parseRateLimitError(res);
    }

    const text = await res.text();
    fileTextCache.set(cacheKey, { content: text, fetchedAt: Date.now() });
    return text;
  });
}

/**
 * High-level resolver & loader for a Piscine curriculum item's official 01 EDU GitHub subject.
 */
export async function fetchGithubSubjectForItem(params: {
  itemName: string;
  itemType: string;
  trackKey: string;
  nodePath?: string | null;
  attrs?: Record<string, unknown> | null;
  requestedFilePath?: string | null;
  signal?: AbortSignal;
}): Promise<GithubSubjectContent> {
  const { itemName, itemType, trackKey, nodePath, attrs, requestedFilePath, signal } = params;

  let index: GithubSubjectsIndex | null = null;
  let match: GithubSubjectMatchResult;

  try {
    index = await discoverGithubSubjectsIndex(signal);
    match = resolveGithubSubject({
      itemName,
      itemType,
      trackKey,
      nodePath,
      attrs,
      index,
    });
  } catch (err) {
    // Graceful fallback if GitHub REST API rate-limited before index was cached,
    // AND GraphQL attrs.subject explicitly gives us a direct `subjects/...` path
    if (err instanceof GithubServiceError && err.kind === "rate_limit") {
      const explicitDir =
        extractSubjectsPathFromAttr(attrs?.subject) ||
        extractSubjectsPathFromAttr(attrs?.githubPath) ||
        extractSubjectsPathFromAttr(attrs?.readme);
      if (explicitDir) {
        const readmePath = `${explicitDir}/README.md`;
        const readmeText = await fetchRawRepoFileText(readmePath, GITHUB_CONFIG.branch, signal);
        const readmeFile: GithubSubjectFile = {
          name: "README.md",
          path: readmePath,
          relativePath: "README.md",
          size: readmeText.length,
          kind: "markdown",
          rawUrl: buildRawGithubUrl(readmePath),
          githubUrl: buildGithubBlobUrl(readmePath),
          isAudit: false,
        };
        return {
          match: {
            matched: true,
            subjectDir: explicitDir,
            matchStrategy: "attrs-subject",
            confidence: "exact",
            debugInfo: {
              itemName,
              itemType,
              trackKey,
              triedCandidates: [explicitDir],
              reason: "Loaded directly via raw.githubusercontent.com from GraphQL subject path.",
            },
          },
          subjectDir: explicitDir,
          branch: GITHUB_CONFIG.branch,
          githubDirectoryUrl: buildGithubTreeUrl(explicitDir),
          files: [readmeFile],
          readmeFile,
          markdownFiles: [readmeFile],
          assets: [],
          activeFilePath: readmePath,
          activeMarkdown: readmeText,
          headings: extractMarkdownHeadings(readmeText),
          fetchedAt: Date.now(),
        };
      }
    }
    throw err;
  }

  if (!match.matched || !match.subjectDir) {
    console.info("[Nexus Piscine][GitHub Subject Mapper]", match.debugInfo);
    return {
      match,
      subjectDir: null,
      branch: GITHUB_CONFIG.branch,
      githubDirectoryUrl: GITHUB_SUBJECTS_WEB_URL,
      files: [],
      readmeFile: null,
      markdownFiles: [],
      assets: [],
      activeFilePath: null,
      activeMarkdown: null,
      headings: [],
      fetchedAt: Date.now(),
    };
  }

  const subjectDir = match.subjectDir;
  const indexedEntries = index?.filesByDirectory[subjectDir];
  const files =
    indexedEntries && indexedEntries.length > 0
      ? toSubjectFiles(indexedEntries, subjectDir, GITHUB_CONFIG.branch)
      : await fetchDirectoryFilesViaContentsApi(subjectDir, GITHUB_CONFIG.branch, signal);

  const markdownFiles = files.filter((f) => f.kind === "markdown");
  const readmeFile =
    markdownFiles.find((f) => f.relativePath.toLowerCase() === "readme.md") ?? null;
  const assets = files.filter((f) => f.kind !== "markdown");

  // Choose which markdown file to render: requested relative/repo file -> README.md -> first non-audit markdown -> first markdown
  let targetFile: GithubSubjectFile | null = null;
  if (requestedFilePath) {
    const normReq = normalizeRepoPath(requestedFilePath);
    targetFile =
      markdownFiles.find((f) => f.path === normReq || f.relativePath === normReq) ?? null;
  }
  if (!targetFile) {
    targetFile =
      readmeFile ??
      markdownFiles.find((f) => !f.isAudit) ??
      markdownFiles[0] ??
      null;
  }

  let activeMarkdown: string | null = null;
  let activeFilePath: string | null = targetFile?.path ?? null;

  if (targetFile) {
    try {
      activeMarkdown = await fetchRawRepoFileText(
        targetFile.path,
        GITHUB_CONFIG.branch,
        signal
      );
    } catch (err) {
      if (err instanceof GithubServiceError && err.kind === "not_found") {
        activeMarkdown = null;
      } else {
        throw err;
      }
    }
  } else if (requestedFilePath) {
    // Allow loading a linked markdown file even if outside the pre-indexed depth
    const normReq = normalizeRepoPath(requestedFilePath);
    if (/\.md$/i.test(normReq) && normReq.startsWith(`${GITHUB_CONFIG.subjectsRoot}/`)) {
      try {
        activeMarkdown = await fetchRawRepoFileText(normReq, GITHUB_CONFIG.branch, signal);
        activeFilePath = normReq;
      } catch {
        activeMarkdown = null;
      }
    }
  }

  return {
    match,
    subjectDir,
    branch: GITHUB_CONFIG.branch,
    githubDirectoryUrl: buildGithubTreeUrl(subjectDir),
    files,
    readmeFile,
    markdownFiles,
    assets,
    activeFilePath,
    activeMarkdown,
    headings: activeMarkdown ? extractMarkdownHeadings(activeMarkdown) : [],
    fetchedAt: Date.now(),
  };
}
