import { eq } from "drizzle-orm";
import { projectSubjectsCache, systemConfig } from "../../db/schema.js";
import { ensureStartupSchema, getDb } from "../queries/connection.js";
import { env } from "./env.js";
import {
  DEFAULT_PROJECTS_URL_TEMPLATE,
  buildSlugCandidates,
  buildSubjectUrlForSlug,
  buildSubjectUrlVariantsForSlug,
  deriveCatalogBaseUrls,
  isPlaceholderTemplate,
  normalizeProjectSlug,
  toGithubWebUrl,
  validateProjectsUrlTemplate,
  type ProjectSourceConfigDto,
  type ProjectSubjectPayload,
} from "../../src/lib/projects.js";

export const PROJECTS_TEMPLATE_CONFIG_KEY = "PROJECTS_GITHUB_URL_TEMPLATE";
export const SUBJECT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CONFIG_MEMORY_TTL_MS = 60 * 1000;
const CATALOG_CACHE_TTL_MS = 15 * 60 * 1000;

export interface ProjectsCatalogEntry {
  slug: string;
  title?: string;
  track?: string;
  description?: string;
}

interface MemorySubjectEntry {
  slug: string;
  sourceUrl: string;
  content: string;
  fetchedAtMs: number;
}

let cachedTemplateEntry: {
  template: string;
  usingEnvFallback: boolean;
  updatedAt: string | null;
  expiresAtMs: number;
} | null = null;

let cachedCatalogEntry: {
  template: string;
  items: ProjectsCatalogEntry[];
  expiresAtMs: number;
} | null = null;

const memorySubjectCache = new Map<string, MemorySubjectEntry>();
let memoryConfigValue: { template: string; updatedAt: string } | null = null;

export function resetProjectsSourceStateForTesting(): void {
  cachedTemplateEntry = null;
  cachedCatalogEntry = null;
  memorySubjectCache.clear();
  memoryConfigValue = null;
}

function hasRealDatabase(): boolean {
  const url = (process.env.DATABASE_URL ?? env.databaseUrl ?? "").trim();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function buildGithubFetchHeaders(urlStr: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "text/plain, text/markdown, application/json;q=0.9, */*;q=0.8",
    "User-Agent": "Nexus-Zone-Projects",
  };
  try {
    const parsed = new URL(urlStr);
    const githubToken = process.env.GITHUB_TOKEN?.trim();
    if (githubToken && parsed.hostname === "api.github.com") {
      headers.Authorization = `Bearer ${githubToken}`;
      headers.Accept = "application/vnd.github.raw+json";
    }
  } catch {
    // Ignore invalid URL parse
  }
  return headers;
}

export async function getProjectsSourceConfig(options?: {
  bypassCache?: boolean;
}): Promise<ProjectSourceConfigDto> {
  const now = Date.now();
  const hasGithubToken = Boolean(process.env.GITHUB_TOKEN?.trim());

  if (!options?.bypassCache && cachedTemplateEntry && cachedTemplateEntry.expiresAtMs > now) {
    return {
      template: cachedTemplateEntry.template,
      isDefaultPlaceholder: isPlaceholderTemplate(cachedTemplateEntry.template),
      usingEnvFallback: cachedTemplateEntry.usingEnvFallback,
      hasGithubToken,
      updatedAt: cachedTemplateEntry.updatedAt,
    };
  }

  let dbTemplate: string | null = null;
  let dbUpdatedAt: string | null = null;

  if (hasRealDatabase()) {
    try {
      await ensureStartupSchema();
      const db = getDb();
      const rows = await db
        .select()
        .from(systemConfig)
        .where(eq(systemConfig.key, PROJECTS_TEMPLATE_CONFIG_KEY));
      const row = rows[0];
      if (row?.value?.trim()) {
        dbTemplate = row.value.trim();
        dbUpdatedAt = row.updatedAt ? new Date(row.updatedAt).toISOString() : null;
      }
    } catch {
      // Fallback gracefully to env/default
    }
  } else if (memoryConfigValue?.template) {
    dbTemplate = memoryConfigValue.template;
    dbUpdatedAt = memoryConfigValue.updatedAt;
  }

  const envTemplate = process.env.PROJECTS_GITHUB_URL_TEMPLATE?.trim() || "";
  const resolvedTemplate =
    dbTemplate || envTemplate || DEFAULT_PROJECTS_URL_TEMPLATE;
  const usingEnvFallback = !dbTemplate && Boolean(envTemplate);

  cachedTemplateEntry = {
    template: resolvedTemplate,
    usingEnvFallback,
    updatedAt: dbUpdatedAt,
    expiresAtMs: now + CONFIG_MEMORY_TTL_MS,
  };

  return {
    template: resolvedTemplate,
    isDefaultPlaceholder: isPlaceholderTemplate(resolvedTemplate),
    usingEnvFallback,
    hasGithubToken,
    updatedAt: dbUpdatedAt,
  };
}

export async function updateProjectsSourceConfig(
  rawTemplate: string
): Promise<{ ok: true; config: ProjectSourceConfigDto } | { ok: false; error: string }> {
  const validated = validateProjectsUrlTemplate(rawTemplate);
  if (!validated.valid) {
    return { ok: false, error: validated.error };
  }

  const now = new Date();
  if (hasRealDatabase()) {
    try {
      await ensureStartupSchema();
      const db = getDb();
      await db
        .insert(systemConfig)
        .values({
          key: PROJECTS_TEMPLATE_CONFIG_KEY,
          value: validated.template,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: systemConfig.key,
          set: {
            value: validated.template,
            updatedAt: now,
          },
        });
      try {
        await db.delete(projectSubjectsCache);
      } catch {
        // Best-effort cache invalidation
      }
    } catch {
      return { ok: false, error: "Unable to persist source configuration right now." };
    }
  } else {
    memoryConfigValue = {
      template: validated.template,
      updatedAt: now.toISOString(),
    };
  }

  memorySubjectCache.clear();
  cachedCatalogEntry = null;
  cachedTemplateEntry = null;

  const config = await getProjectsSourceConfig({ bypassCache: true });
  return { ok: true, config };
}

async function readCachedSubject(
  cacheKey: string,
  expectedTemplate: string
): Promise<MemorySubjectEntry | null> {
  const now = Date.now();
  const minFetchedMs = now - SUBJECT_CACHE_TTL_MS;

  const mem = memorySubjectCache.get(cacheKey);
  if (mem && mem.fetchedAtMs >= minFetchedMs) {
    return mem;
  }

  if (!hasRealDatabase()) return null;

  try {
    await ensureStartupSchema();
    const db = getDb();
    const rows = await db
      .select()
      .from(projectSubjectsCache)
      .where(eq(projectSubjectsCache.slug, cacheKey));
    const row = rows[0];
    if (!row) return null;

    const fetchedAtMs = new Date(row.fetchedAt).getTime();
    if (Number.isNaN(fetchedAtMs) || fetchedAtMs < minFetchedMs) {
      return null;
    }

    const expectedPrefix = expectedTemplate.split("{slug}")[0].replace(/\/+$/, "");
    if (expectedPrefix && !row.sourceUrl.startsWith(expectedPrefix)) {
      return null;
    }

    const entry: MemorySubjectEntry = {
      slug: row.slug,
      sourceUrl: row.sourceUrl,
      content: row.content,
      fetchedAtMs,
    };
    memorySubjectCache.set(cacheKey, entry);
    return entry;
  } catch {
    return null;
  }
}

async function writeCachedSubject(entry: MemorySubjectEntry): Promise<void> {
  memorySubjectCache.set(entry.slug, entry);
  if (!hasRealDatabase()) return;

  try {
    await ensureStartupSchema();
    const db = getDb();
    const fetchedAt = new Date(entry.fetchedAtMs);
    await db
      .insert(projectSubjectsCache)
      .values({
        slug: entry.slug,
        sourceUrl: entry.sourceUrl,
        content: entry.content,
        fetchedAt,
      })
      .onConflictDoUpdate({
        target: projectSubjectsCache.slug,
        set: {
          sourceUrl: entry.sourceUrl,
          content: entry.content,
          fetchedAt,
        },
      });
  } catch {
    // Non-fatal cache write error
  }
}

export async function fetchProjectSubject(params: {
  slug: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<ProjectSubjectPayload> {
  const canonicalSlug = normalizeProjectSlug(params.slug) || params.slug.trim().toLowerCase();
  const config = await getProjectsSourceConfig();

  if (config.isDefaultPlaceholder) {
    return {
      configured: false,
      found: false,
      slug: canonicalSlug,
      matchedSlug: null,
      sourceUrl: null,
      rawUrl: null,
      attemptedUrl: null,
      content: null,
      fetchedAt: null,
      cached: false,
      error: "GitHub subject source endpoint is not configured yet.",
    };
  }

  const normalizedCheck = validateProjectsUrlTemplate(config.template);
  if (!normalizedCheck.valid || isPlaceholderTemplate(normalizedCheck.template)) {
    return {
      configured: false,
      found: false,
      slug: canonicalSlug,
      matchedSlug: null,
      sourceUrl: null,
      rawUrl: null,
      attemptedUrl: null,
      content: null,
      fetchedAt: null,
      cached: false,
      error: "Configured GitHub subject URL template is invalid.",
    };
  }

  const effectiveTemplate = normalizedCheck.template;

  if (!params.forceRefresh) {
    const cached = await readCachedSubject(canonicalSlug, effectiveTemplate);
    if (cached) {
      return {
        configured: true,
        found: true,
        slug: canonicalSlug,
        matchedSlug: canonicalSlug,
        sourceUrl: toGithubWebUrl(cached.sourceUrl),
        rawUrl: cached.sourceUrl,
        attemptedUrl: cached.sourceUrl,
        content: cached.content,
        fetchedAt: new Date(cached.fetchedAtMs).toISOString(),
        cached: true,
        error: null,
      };
    }
  }

  const candidates = buildSlugCandidates(params.slug);
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const primaryAttemptedUrl = buildSubjectUrlForSlug(
    effectiveTemplate,
    candidates[0] || canonicalSlug || params.slug
  );

  let lastStatus: number | null = null;
  let firstAttemptedUrl: string | null = primaryAttemptedUrl;

  for (const candidate of candidates) {
    const targetUrls = buildSubjectUrlVariantsForSlug(effectiveTemplate, candidate);
    for (const targetUrl of targetUrls) {
      if (!firstAttemptedUrl) firstAttemptedUrl = targetUrl;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetchFn(targetUrl, {
          method: "GET",
          signal: controller.signal,
          headers: buildGithubFetchHeaders(targetUrl),
        });

        if (res.ok) {
          const text = await res.text();
          if (text.trim().length > 0) {
            const fetchedAtMs = Date.now();
            await writeCachedSubject({
              slug: canonicalSlug,
              sourceUrl: targetUrl,
              content: text,
              fetchedAtMs,
            });
            return {
              configured: true,
              found: true,
              slug: canonicalSlug,
              matchedSlug: candidate,
              sourceUrl: toGithubWebUrl(targetUrl),
              rawUrl: targetUrl,
              attemptedUrl: targetUrl,
              content: text,
              fetchedAt: new Date(fetchedAtMs).toISOString(),
              cached: false,
              error: null,
            };
          }
        } else {
          lastStatus = res.status;
        }
      } catch {
        // Try next URL variant or slug fallback
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return {
    configured: true,
    found: false,
    slug: canonicalSlug,
    matchedSlug: null,
    sourceUrl: null,
    rawUrl: null,
    attemptedUrl: firstAttemptedUrl,
    content: null,
    fetchedAt: null,
    cached: false,
    error:
      lastStatus === 403 || lastStatus === 429
        ? "GitHub rate limit reached while loading subject. Configure raw.githubusercontent.com or GITHUB_TOKEN."
        : "Subject README was not found at the configured GitHub endpoint.",
  };
}

export async function fetchProjectsCatalogOptional(options?: {
  fetchImpl?: typeof fetch;
}): Promise<ProjectsCatalogEntry[]> {
  const config = await getProjectsSourceConfig();
  if (config.isDefaultPlaceholder) return [];

  const now = Date.now();
  if (
    cachedCatalogEntry &&
    cachedCatalogEntry.template === config.template &&
    cachedCatalogEntry.expiresAtMs > now
  ) {
    return cachedCatalogEntry.items;
  }

  const candidateUrls = deriveCatalogBaseUrls(config.template);
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

  for (const url of candidateUrls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetchFn(url, {
        method: "GET",
        signal: controller.signal,
        headers: buildGithubFetchHeaders(url),
      });
      if (!res.ok) continue;
      const json = (await res.json().catch(() => null)) as unknown;
      const rawList = Array.isArray(json)
        ? json
        : json && typeof json === "object" && Array.isArray((json as { projects?: unknown }).projects)
        ? (json as { projects: unknown[] }).projects
        : null;
      if (!rawList) continue;

      const items: ProjectsCatalogEntry[] = [];
      for (const entry of rawList) {
        if (typeof entry === "string" && entry.trim()) {
          items.push({ slug: normalizeProjectSlug(entry), title: entry.trim() });
        } else if (entry && typeof entry === "object") {
          const obj = entry as Record<string, unknown>;
          const rawSlug =
            typeof obj.slug === "string"
              ? obj.slug
              : typeof obj.name === "string"
              ? obj.name
              : "";
          const normalized = normalizeProjectSlug(rawSlug);
          if (!normalized) continue;
          items.push({
            slug: normalized,
            title: typeof obj.title === "string" ? obj.title : typeof obj.name === "string" ? obj.name : undefined,
            track: typeof obj.track === "string" ? obj.track : typeof obj.programme === "string" ? obj.programme : undefined,
            description: typeof obj.description === "string" ? obj.description : undefined,
          });
        }
      }

      cachedCatalogEntry = {
        template: config.template,
        items,
        expiresAtMs: now + CATALOG_CACHE_TTL_MS,
      };
      return items;
    } catch {
      // Optional catalog missing or unreachable; ignore cleanly
    } finally {
      clearTimeout(timer);
    }
  }

  cachedCatalogEntry = {
    template: config.template,
    items: [],
    expiresAtMs: now + 5 * 60 * 1000,
  };
  return [];
}
