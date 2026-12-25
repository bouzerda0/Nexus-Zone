import {
  ZONE01_CONTENT_ORIGIN,
  buildSafeZone01ContentUrl,
  normalizeProjectSlug,
  type ProjectSourceConfigDto,
  type ProjectSubjectPayload,
} from "../../src/lib/projects.js";
import { env } from "./env.js";

export const PROJECTS_TEMPLATE_CONFIG_KEY = "PROJECTS_ZONE01_CONTENT_ORIGIN";

export interface ProjectsCatalogEntry {
  slug: string;
  title?: string;
  track?: string;
  description?: string;
}

const CONTENT_CACHE_TTL_MS = 3 * 60_000;
const CONTENT_CACHE_MAX_ENTRIES = 200;

interface CachedContentEntry {
  content: string;
  contentType: string | null;
  httpStatus: number;
  etag: string | null;
  lastModified: string | null;
  fetchedAt: string;
  expiresAtMs: number;
}

const contentMarkdownCache = new Map<string, CachedContentEntry>();

function pruneContentCache(nowMs: number): void {
  if (contentMarkdownCache.size < CONTENT_CACHE_MAX_ENTRIES) return;
  for (const [key, entry] of contentMarkdownCache.entries()) {
    if (entry.expiresAtMs <= nowMs) {
      contentMarkdownCache.delete(key);
    }
  }
  while (contentMarkdownCache.size >= CONTENT_CACHE_MAX_ENTRIES) {
    const oldestKey = contentMarkdownCache.keys().next().value;
    if (!oldestKey) break;
    contentMarkdownCache.delete(oldestKey);
  }
}

export function resetProjectsSourceStateForTesting(): void {
  contentMarkdownCache.clear();
}

function getZone01Origin(override?: string): string {
  const configured = (override || process.env.INTRA_DOMAIN || env.intraDomain || ZONE01_CONTENT_ORIGIN).trim();
  return configured.replace(/\/+$/, "") || ZONE01_CONTENT_ORIGIN;
}

export async function getProjectsSourceConfig(_options?: {
  bypassCache?: boolean;
}): Promise<ProjectSourceConfigDto> {
  return {
    template: `${getZone01Origin()}/api/content/...`,
    isDefaultPlaceholder: false,
    usingEnvFallback: false,
    hasGithubToken: false,
    updatedAt: null,
  };
}

export async function updateProjectsSourceConfig(
  _rawTemplate: string
): Promise<{ ok: true; config: ProjectSourceConfigDto } | { ok: false; error: string }> {
  return {
    ok: false,
    error: "Project subjects are loaded directly from Zone01 Oujda's content API.",
  };
}

/**
 * Fetches a Markdown document (Subject README or Audit README) directly from
 * Zone01 Oujda's `/api/content/...` endpoint strictly server-side with
 * `cache: "no-store"`. Never falls back to GitHub.
 */
export async function fetchZone01ContentMarkdown(params: {
  slug: string;
  contentPath: string | null | undefined;
  label?: "Subject" | "Audit";
  forceRefresh?: boolean;
  intraJwt?: string | null;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  useCache?: boolean;
}): Promise<ProjectSubjectPayload> {
  const canonicalSlug = normalizeProjectSlug(params.slug) || params.slug.trim().toLowerCase();
  const docLabel = params.label ?? "Subject";
  const rawPath = typeof params.contentPath === "string" ? params.contentPath.trim() : "";

  if (!rawPath) {
    return {
      configured: true,
      found: false,
      slug: canonicalSlug,
      matchedSlug: null,
      sourceUrl: null,
      rawUrl: null,
      attemptedUrl: null,
      content: null,
      contentType: null,
      httpStatus: null,
      fetchedAt: null,
      cached: false,
      error: `${docLabel} path is missing on Zone01's project record (attrs.${docLabel === "Audit" ? "validations[0].form" : "subject"}).`,
    };
  }

  const baseOrigin = getZone01Origin(params.intraDomain);
  const safeUrl = buildSafeZone01ContentUrl(rawPath, baseOrigin);
  if (!safeUrl) {
    return {
      configured: true,
      found: false,
      slug: canonicalSlug,
      matchedSlug: null,
      sourceUrl: null,
      rawUrl: null,
      attemptedUrl: null,
      content: null,
      contentType: null,
      httpStatus: null,
      fetchedAt: null,
      cached: false,
      error: `Refused to load invalid ${docLabel.toLowerCase()} path. Expected a relative /api/content/ path on Zone01 Oujda.`,
    };
  }

  const useCache = params.useCache ?? !params.fetchImpl;
  const now = Date.now();
  const cachedEntry = useCache ? contentMarkdownCache.get(safeUrl) : undefined;
  if (useCache && !params.forceRefresh && cachedEntry && cachedEntry.expiresAtMs > now) {
    return {
      configured: true,
      found: true,
      slug: canonicalSlug,
      matchedSlug: canonicalSlug,
      sourceUrl: safeUrl,
      rawUrl: safeUrl,
      attemptedUrl: safeUrl,
      content: cachedEntry.content,
      contentType: cachedEntry.contentType,
      httpStatus: cachedEntry.httpStatus,
      fetchedAt: cachedEntry.fetchedAt,
      cached: true,
      error: null,
    };
  }

  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const trimmedJwt = params.intraJwt?.trim() || "";

  const runFetch = async (includeBearer: boolean, includeValidators: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const headers: Record<string, string> = {
      Accept: "text/plain, text/markdown, */*;q=0.8",
    };
    if (includeBearer && trimmedJwt) {
      headers.Authorization = `Bearer ${trimmedJwt}`;
    }
    if (includeValidators && cachedEntry) {
      if (cachedEntry.etag) {
        headers["If-None-Match"] = cachedEntry.etag;
      } else if (cachedEntry.lastModified) {
        headers["If-Modified-Since"] = cachedEntry.lastModified;
      }
    }
    try {
      return await fetchFn(safeUrl, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
        headers,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await runFetch(Boolean(trimmedJwt), Boolean(useCache && cachedEntry));
    // If a stale or unneeded Bearer token triggers 401/403 on a public content file, retry anonymously.
    if (!res.ok && res.status !== 304 && trimmedJwt && (res.status === 401 || res.status === 403)) {
      const anonRes = await runFetch(false, Boolean(useCache && cachedEntry));
      if (anonRes.ok || anonRes.status === 304) {
        res = anonRes;
      }
    }

    if (res.status === 304 && cachedEntry) {
      const refreshedAt = new Date().toISOString();
      contentMarkdownCache.set(safeUrl, {
        ...cachedEntry,
        fetchedAt: refreshedAt,
        expiresAtMs: Date.now() + CONTENT_CACHE_TTL_MS,
      });
      return {
        configured: true,
        found: true,
        slug: canonicalSlug,
        matchedSlug: canonicalSlug,
        sourceUrl: safeUrl,
        rawUrl: safeUrl,
        attemptedUrl: safeUrl,
        content: cachedEntry.content,
        contentType: cachedEntry.contentType,
        httpStatus: 200,
        fetchedAt: refreshedAt,
        cached: true,
        error: null,
      };
    }

    const contentType = res.headers.get("content-type");
    if (!res.ok) {
      return {
        configured: true,
        found: false,
        slug: canonicalSlug,
        matchedSlug: null,
        sourceUrl: safeUrl,
        rawUrl: safeUrl,
        attemptedUrl: safeUrl,
        content: null,
        contentType,
        httpStatus: res.status,
        fetchedAt: null,
        cached: false,
        error: `Zone01 content API returned HTTP ${res.status} (${res.statusText || "Request failed"}) for ${docLabel.toLowerCase()}.`,
      };
    }

    const text = await res.text();
    if (!text.trim()) {
      return {
        configured: true,
        found: false,
        slug: canonicalSlug,
        matchedSlug: null,
        sourceUrl: safeUrl,
        rawUrl: safeUrl,
        attemptedUrl: safeUrl,
        content: null,
        contentType,
        httpStatus: res.status,
        fetchedAt: null,
        cached: false,
        error: `Zone01 returned an empty ${docLabel.toLowerCase()} document.`,
      };
    }

    const fetchedAt = new Date().toISOString();
    if (useCache) {
      pruneContentCache(Date.now());
      contentMarkdownCache.set(safeUrl, {
        content: text,
        contentType,
        httpStatus: res.status,
        etag: res.headers.get("etag"),
        lastModified: res.headers.get("last-modified"),
        fetchedAt,
        expiresAtMs: Date.now() + CONTENT_CACHE_TTL_MS,
      });
    }

    return {
      configured: true,
      found: true,
      slug: canonicalSlug,
      matchedSlug: canonicalSlug,
      sourceUrl: safeUrl,
      rawUrl: safeUrl,
      attemptedUrl: safeUrl,
      content: text,
      contentType,
      httpStatus: res.status,
      fetchedAt,
      cached: false,
      error: null,
    };
  } catch (err) {
    const reason =
      err instanceof Error
        ? err.name === "AbortError"
          ? "Request timed out after 9 seconds."
          : err.message
        : "Network error while contacting Zone01 content API.";
    return {
      configured: true,
      found: false,
      slug: canonicalSlug,
      matchedSlug: null,
      sourceUrl: safeUrl,
      rawUrl: safeUrl,
      attemptedUrl: safeUrl,
      content: null,
      contentType: null,
      httpStatus: null,
      fetchedAt: null,
      cached: false,
      error: `Failed to fetch ${docLabel.toLowerCase()} from Zone01 Oujda: ${reason}`,
    };
  }
}

export async function fetchProjectSubject(params: {
  slug: string;
  contentPath?: string | null;
  forceRefresh?: boolean;
  intraJwt?: string | null;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
}): Promise<ProjectSubjectPayload> {
  return fetchZone01ContentMarkdown({
    slug: params.slug,
    contentPath: params.contentPath,
    label: "Subject",
    forceRefresh: params.forceRefresh,
    intraJwt: params.intraJwt,
    intraDomain: params.intraDomain,
    fetchImpl: params.fetchImpl,
  });
}

export async function fetchProjectsCatalogOptional(_options?: {
  fetchImpl?: typeof fetch;
}): Promise<ProjectsCatalogEntry[]> {
  return [];
}
