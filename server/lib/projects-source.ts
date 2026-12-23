import { env } from "./env.js";

const SUBJECT_CACHE_TTL_MS = 60 * 1000;
const ZONE01_BASE = (process.env.INTRA_DOMAIN || env.intraDomain || "https://learn.zone01oujda.ma").replace(/\/$/, "");

type SubjectKind = "subject" | "audit";

export interface Zone01SubjectMeta {
  subjectPath: string | null;
  auditPath: string | null;
  language: string | null;
  requiredAuditRatio: number | null;
  auditDelaySeconds: number | null;
  preQuestions: string[];
  postQuestions: string[];
}

export interface Zone01ReadmePayload {
  configured: boolean;
  found: boolean;
  kind: SubjectKind;
  slug: string;
  path: string | null;
  sourceUrl: string | null;
  content: string | null;
  fetchedAt: string | null;
  cached: boolean;
  error: string | null;
  status: number | null;
  contentType: string | null;
  authRequired: boolean | null;
}

interface CacheEntry {
  key: string;
  sourceUrl: string;
  content: string;
  fetchedAtMs: number;
  contentType: string | null;
  authRequired: boolean;
}

const memoryCache = new Map<string, CacheEntry>();

export function resetProjectsSourceStateForTesting(): void {
  memoryCache.clear();
}

export async function getProjectsSourceConfig(): Promise<{
  template: string;
  isDefaultPlaceholder: boolean;
  usingEnvFallback: boolean;
  hasGithubToken: boolean;
  updatedAt: string | null;
}> {
  return {
    template: "zone01://content-api",
    isDefaultPlaceholder: false,
    usingEnvFallback: false,
    hasGithubToken: false,
    updatedAt: null,
  };
}

export async function updateProjectsSourceConfig(
  _rawTemplate: string
): Promise<{ ok: false; error: string }> {
  return {
    ok: false,
    error: "Project subjects are loaded directly from Zone01 content API. GitHub source configuration is disabled.",
  };
}


function normalizeZone01ContentPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("/api/content/")) return null;
  // prevent protocol-relative / traversal weirdness
  if (trimmed.includes("://") || trimmed.includes("..") || trimmed.includes("\\")) return null;
  return trimmed;
}

export function getZone01BaseDomain(): string {
  return ZONE01_BASE;
}

export function buildZone01ContentUrl(contentPath: string): string | null {
  const safePath = normalizeZone01ContentPath(contentPath);
  if (!safePath) return null;
  return `${ZONE01_BASE}${safePath}`;
}

function isProbablyMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdx|txt)$/i.test(path);
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
}

export function extractSubjectMeta(attrs: unknown): Zone01SubjectMeta {
  const obj = attrs && typeof attrs === "object" && !Array.isArray(attrs)
    ? (attrs as Record<string, unknown>)
    : null;

  const validations = Array.isArray(obj?.validations) ? obj.validations : [];
  const firstValidation = validations.find((v) => v && typeof v === "object" && !Array.isArray(v)) as
    | Record<string, unknown>
    | undefined;

  const subjectPath = normalizeZone01ContentPath(obj?.subject);
  const auditPath = normalizeZone01ContentPath(firstValidation?.form);

  const language = typeof obj?.language === "string" && obj.language.trim() ? obj.language.trim() : null;
  const requiredAuditRatio =
    typeof obj?.requiredAuditRatio === "number" && Number.isFinite(obj.requiredAuditRatio)
      ? obj.requiredAuditRatio
      : null;
  const auditDelaySeconds =
    typeof firstValidation?.delay === "number" && Number.isFinite(firstValidation.delay)
      ? Number(firstValidation.delay)
      : null;

  return {
    subjectPath,
    auditPath,
    language,
    requiredAuditRatio,
    auditDelaySeconds,
    preQuestions: extractStringArray(firstValidation?.preQuestions),
    postQuestions: extractStringArray(firstValidation?.postQuestions),
  };
}

function rewriteRelativeMarkdownUrls(markdown: string, sourceUrl: string): string {
  let base: URL;
  try {
    base = new URL(sourceUrl);
  } catch {
    return markdown;
  }

  // Ensure relative links resolve against the README directory, not the file itself.
  const baseDir = new URL(base.toString());
  if (!baseDir.pathname.endsWith("/")) {
    const idx = baseDir.pathname.lastIndexOf("/");
    baseDir.pathname = idx >= 0 ? `${baseDir.pathname.slice(0, idx + 1)}` : "/";
  }

  const resolve = (raw: string): string => {
    const value = raw.trim();
    if (!value) return raw;
    if (value.startsWith("#")) return raw;
    if (/^(https?:|mailto:|data:|tel:)/i.test(value)) return raw;
    if (value.startsWith("//")) return raw;
    try {
      return new URL(value, baseDir).toString();
    } catch {
      return raw;
    }
  };

  // Markdown links/images: [text](url "title") / ![alt](url)
  const rewritten = markdown.replace(
    /(!?\[[^\]]*\]\()(\s*<[^>]+>|\s*[^)\s]+)([^)]*\))/g,
    (_full, prefix: string, urlPart: string, suffix: string) => {
      const trimmed = urlPart.trim();
      if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
        const inner = trimmed.slice(1, -1);
        return `${prefix}<${resolve(inner)}>${suffix}`;
      }
      return `${prefix}${resolve(trimmed)}${suffix.startsWith(" ") ? suffix : suffix}`;
    }
  );

  // HTML src/href attributes for any embedded media/links in markdown.
  return rewritten.replace(
    /((?:src|href)\s*=\s*)(["'])([^"']+)(["'])/gi,
    (_m, lead: string, q1: string, url: string, q2: string) => `${lead}${q1}${resolve(url)}${q2}`
  );
}

async function fetchZone01ContentOnce(params: {
  url: string;
  intraJwt: string;
  includeAuth: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: number; contentType: string | null; text: string | null; error: string | null }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers: Record<string, string> = {
      Accept: "text/markdown, text/plain;q=0.9, */*;q=0.8",
    };
    if (params.includeAuth && params.intraJwt.trim()) {
      headers.Authorization = `Bearer ${params.intraJwt.trim()}`;
    }

    const res = await fetchFn(params.url, {
      method: "GET",
      headers,
      signal: controller.signal,
      cache: "no-store",
    });

    const contentType = res.headers.get("content-type");
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const snippet = body.trim().slice(0, 140);
      return {
        ok: false,
        status: res.status,
        contentType,
        text: null,
        error: snippet || `HTTP ${res.status}`,
      };
    }

    const text = await res.text();
    return { ok: true, status: res.status, contentType, text, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return { ok: false, status: 0, contentType: null, text: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchZone01Readme(params: {
  kind: SubjectKind;
  slug: string;
  contentPath: string | null;
  intraJwt: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<Zone01ReadmePayload> {
  const safePath = normalizeZone01ContentPath(params.contentPath);
  const base = {
    configured: Boolean(safePath),
    kind: params.kind,
    slug: params.slug,
    path: safePath,
    sourceUrl: safePath ? buildZone01ContentUrl(safePath) : null,
  };

  if (!safePath || !base.sourceUrl) {
    return {
      ...base,
      configured: false,
      found: false,
      content: null,
      fetchedAt: null,
      cached: false,
      error: params.kind === "audit"
        ? "Audit README path is missing from Zone01 object attrs."
        : "Subject README path is missing from Zone01 object attrs.",
      status: null,
      contentType: null,
      authRequired: null,
    };
  }

  const cacheKey = `${params.kind}:${safePath}`;
  const now = Date.now();
  const cached = memoryCache.get(cacheKey);
  if (!params.forceRefresh && cached && cached.fetchedAtMs >= now - SUBJECT_CACHE_TTL_MS) {
    return {
      ...base,
      found: true,
      content: cached.content,
      fetchedAt: new Date(cached.fetchedAtMs).toISOString(),
      cached: true,
      error: null,
      status: 200,
      contentType: cached.contentType,
      authRequired: cached.authRequired,
    };
  }

  // Try without auth first to detect whether auth is required; then retry with auth when needed.
  const noAuth = await fetchZone01ContentOnce({
    url: base.sourceUrl,
    intraJwt: params.intraJwt,
    includeAuth: false,
    fetchImpl: params.fetchImpl,
  });

  let chosen = noAuth;
  let authRequired = false;
  if (!noAuth.ok && (noAuth.status === 401 || noAuth.status === 403)) {
    const withAuth = await fetchZone01ContentOnce({
      url: base.sourceUrl,
      intraJwt: params.intraJwt,
      includeAuth: true,
      fetchImpl: params.fetchImpl,
    });
    chosen = withAuth;
    authRequired = true;
  } else if (noAuth.ok) {
    // Publicly accessible; still keep authRequired=false.
    authRequired = false;
  } else if (noAuth.status === 0) {
    // Network/unknown; try with auth as a fallback in case of edge behavior.
    const withAuth = await fetchZone01ContentOnce({
      url: base.sourceUrl,
      intraJwt: params.intraJwt,
      includeAuth: true,
      fetchImpl: params.fetchImpl,
    });
    if (withAuth.ok) {
      chosen = withAuth;
      authRequired = true;
    }
  }

  if (!chosen.ok || !chosen.text) {
    return {
      ...base,
      found: false,
      content: null,
      fetchedAt: null,
      cached: false,
      error: `Failed to fetch Zone01 README (${chosen.status || "network error"}): ${chosen.error || "unknown error"}`,
      status: chosen.status || null,
      contentType: chosen.contentType,
      authRequired,
    };
  }

  if (!isProbablyMarkdownPath(safePath) && !/text|markdown|json/i.test(chosen.contentType || "")) {
    // still allow, but it's unexpected
  }

  const content = rewriteRelativeMarkdownUrls(chosen.text, base.sourceUrl);
  const entry: CacheEntry = {
    key: cacheKey,
    sourceUrl: base.sourceUrl,
    content,
    fetchedAtMs: now,
    contentType: chosen.contentType,
    authRequired,
  };
  memoryCache.set(cacheKey, entry);

  return {
    ...base,
    found: true,
    content,
    fetchedAt: new Date(now).toISOString(),
    cached: false,
    error: null,
    status: chosen.status,
    contentType: chosen.contentType,
    authRequired,
  };
}
