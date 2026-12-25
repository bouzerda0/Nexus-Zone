import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ProjectDetailPayload,
  ProjectSourceConfigDto,
  ProjectsDirectoryResponse,
} from "@/lib/projects";
import { isAbortError } from "@/lib/projects-view-state";

function getBearerToken(): string | null {
  try {
    return window.localStorage.getItem("jwt");
  } catch {
    return null;
  }
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getBearerToken();
  return {
    ...(extra ?? {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function redirectToLoginOn401(): void {
  try {
    window.localStorage.removeItem("jwt");
  } catch {
    // Ignore storage error
  }
  const current = `${window.location.pathname}${window.location.search}`;
  if (window.location.pathname !== "/login") {
    window.location.assign(`/login?next=${encodeURIComponent(current)}`);
  }
}

const PROJECTS_STALE_TIME_MS = 3 * 60_000;
const MAX_DETAIL_CACHE_ENTRIES = 60;

interface CacheEntry<T> {
  scopeKey: string;
  data: T;
  expiresAt: number;
}

interface InFlightEntry<T> {
  scopeKey: string;
  promise: Promise<FetchResult<T>>;
}

type FetchResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "unauthorized"; error: string }
  | { kind: "error"; error: string };

let directoryCache: CacheEntry<ProjectsDirectoryResponse> | null = null;
let directoryInFlight: InFlightEntry<ProjectsDirectoryResponse> | null = null;
const detailCache = new Map<string, CacheEntry<ProjectDetailPayload>>();
const detailInFlight = new Map<string, InFlightEntry<ProjectDetailPayload>>();
let lastObservedScopeKey: string | null = null;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const parsed: unknown = JSON.parse(window.atob(padded));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function getSessionCacheScope(): { scopeKey: string; expired: boolean } {
  const token = getBearerToken();
  if (!token) {
    return { scopeKey: "cookie", expired: false };
  }
  const payload = decodeJwtPayload(token);
  if (!payload) {
    return { scopeKey: "bearer-unknown", expired: false };
  }
  const exp = typeof payload.exp === "number" ? payload.exp * 1000 : null;
  const expired = exp !== null && Number.isFinite(exp) && Date.now() >= exp;
  const hasuraClaims =
    payload["https://hasura.io/jwt/claims"] &&
    typeof payload["https://hasura.io/jwt/claims"] === "object"
      ? (payload["https://hasura.io/jwt/claims"] as Record<string, unknown>)
      : null;
  const userId =
    (typeof hasuraClaims?.["x-hasura-user-id"] === "string" &&
      hasuraClaims["x-hasura-user-id"]) ||
    (typeof payload.sub === "string" && payload.sub) ||
    (typeof payload.id === "string" || typeof payload.id === "number"
      ? String(payload.id)
      : "") ||
    (typeof payload.login === "string" && payload.login) ||
    "bearer-session";
  return { scopeKey: `user:${userId.toLowerCase()}`, expired };
}

export function clearProjectsClientCache(): void {
  directoryCache = null;
  directoryInFlight = null;
  detailCache.clear();
  detailInFlight.clear();
}

function syncScopeKey(): { scopeKey: string; expired: boolean } {
  const current = getSessionCacheScope();
  if (lastObservedScopeKey !== null && lastObservedScopeKey !== current.scopeKey) {
    clearProjectsClientCache();
  }
  lastObservedScopeKey = current.scopeKey;
  if (current.expired) {
    clearProjectsClientCache();
  }
  return current;
}

function getFreshDirectoryCache(): ProjectsDirectoryResponse | null {
  const { scopeKey, expired } = syncScopeKey();
  if (expired || !directoryCache) return null;
  if (directoryCache.scopeKey !== scopeKey || Date.now() >= directoryCache.expiresAt) {
    directoryCache = null;
    return null;
  }
  return directoryCache.data;
}

function getDetailCacheKey(scopeKey: string, slug: string): string {
  return `${scopeKey}:${slug}`;
}

function getFreshDetailCache(slug: string): ProjectDetailPayload | null {
  if (!slug) return null;
  const { scopeKey, expired } = syncScopeKey();
  if (expired) return null;
  const key = getDetailCacheKey(scopeKey, slug);
  const entry = detailCache.get(key);
  if (!entry) return null;
  if (entry.scopeKey !== scopeKey || Date.now() >= entry.expiresAt) {
    detailCache.delete(key);
    return null;
  }
  // Refresh insertion order for lightweight LRU eviction.
  detailCache.delete(key);
  detailCache.set(key, entry);
  return entry.data;
}

function setDetailCache(scopeKey: string, slug: string, data: ProjectDetailPayload): void {
  const key = getDetailCacheKey(scopeKey, slug);
  detailCache.delete(key);
  detailCache.set(key, {
    scopeKey,
    data,
    expiresAt: Date.now() + PROJECTS_STALE_TIME_MS,
  });
  while (detailCache.size > MAX_DETAIL_CACHE_ENTRIES) {
    const oldestKey = detailCache.keys().next().value;
    if (oldestKey === undefined) break;
    detailCache.delete(oldestKey);
  }
}

async function fetchProjectsDirectoryShared(
  forceRefresh: boolean
): Promise<FetchResult<ProjectsDirectoryResponse>> {
  const { scopeKey } = syncScopeKey();
  if (!forceRefresh) {
    const cached = getFreshDirectoryCache();
    if (cached) return { kind: "ok", data: cached };
    if (directoryInFlight && directoryInFlight.scopeKey === scopeKey) {
      return directoryInFlight.promise;
    }
  }

  let promise!: Promise<FetchResult<ProjectsDirectoryResponse>>;
  promise = (async (): Promise<FetchResult<ProjectsDirectoryResponse>> => {
    try {
      const qs = forceRefresh ? "?refresh=1" : "";
      const res = await fetch(`/api/projects${qs}`, {
        method: "GET",
        credentials: "include",
        headers: buildAuthHeaders(),
      });
      const json = (await res.json().catch(() => null)) as
        | ProjectsDirectoryResponse
        | { ok?: false; error?: string }
        | null;

      if (res.status === 401) {
        clearProjectsClientCache();
        return {
          kind: "unauthorized",
          error: "Your Zone01 session has expired. Please sign in again.",
        };
      }

      if (!res.ok || !json || !("ok" in json) || json.ok !== true) {
        return {
          kind: "error",
          error:
            (json && "error" in json && json.error) || "Unable to load projects.",
        };
      }

      const activeScope = getSessionCacheScope().scopeKey;
      if (activeScope === scopeKey) {
        directoryCache = {
          scopeKey,
          data: json,
          expiresAt: Date.now() + PROJECTS_STALE_TIME_MS,
        };
      }
      return { kind: "ok", data: json };
    } catch (err) {
      if (isAbortError(err)) {
        return { kind: "error", error: "Request cancelled." };
      }
      return { kind: "error", error: "Network error while loading projects." };
    } finally {
      if (directoryInFlight?.promise === promise) {
        directoryInFlight = null;
      }
    }
  })();

  if (!forceRefresh) {
    directoryInFlight = { scopeKey, promise };
  }
  return promise;
}

async function fetchProjectDetailShared(
  cleanSlug: string,
  forceRefresh: boolean
): Promise<FetchResult<ProjectDetailPayload>> {
  const { scopeKey } = syncScopeKey();
  const key = getDetailCacheKey(scopeKey, cleanSlug);

  if (!forceRefresh) {
    const cached = getFreshDetailCache(cleanSlug);
    if (cached) return { kind: "ok", data: cached };
    const existing = detailInFlight.get(key);
    if (existing && existing.scopeKey === scopeKey) {
      return existing.promise;
    }
  }

  let promise!: Promise<FetchResult<ProjectDetailPayload>>;
  promise = (async (): Promise<FetchResult<ProjectDetailPayload>> => {
    try {
      const qs = forceRefresh ? "?refresh=1" : "";
      const res = await fetch(
        `/api/projects/${encodeURIComponent(cleanSlug)}${qs}`,
        {
          method: "GET",
          credentials: "include",
          headers: buildAuthHeaders(),
        }
      );
      const json = (await res.json().catch(() => null)) as
        | ProjectDetailPayload
        | { ok?: false; error?: string }
        | null;

      if (res.status === 401) {
        clearProjectsClientCache();
        return {
          kind: "unauthorized",
          error: "Your Zone01 session has expired. Please sign in again.",
        };
      }

      if (!res.ok || !json || !("ok" in json) || json.ok !== true) {
        return {
          kind: "error",
          error:
            (json && "error" in json && json.error) ||
            (res.status === 404
              ? "Project not found."
              : "Unable to load project details."),
        };
      }

      const activeScope = getSessionCacheScope().scopeKey;
      if (activeScope === scopeKey) {
        setDetailCache(scopeKey, cleanSlug, json);
      }
      return { kind: "ok", data: json };
    } catch (err) {
      if (isAbortError(err)) {
        return { kind: "error", error: "Request cancelled." };
      }
      return { kind: "error", error: "Network error while loading project details." };
    } finally {
      if (detailInFlight.get(key)?.promise === promise) {
        detailInFlight.delete(key);
      }
    }
  })();

  if (!forceRefresh) {
    detailInFlight.set(key, { scopeKey, promise });
  }
  return promise;
}

export function prefetchProjectDetail(slug: string | undefined): void {
  const cleanSlug = (slug ?? "").trim();
  if (!cleanSlug || typeof window === "undefined") return;
  const { scopeKey, expired } = syncScopeKey();
  if (expired) return;
  if (getFreshDetailCache(cleanSlug)) return;
  const key = getDetailCacheKey(scopeKey, cleanSlug);
  if (detailInFlight.has(key)) return;
  void fetchProjectDetailShared(cleanSlug, false);
}

interface ProjectsDirectoryState {
  data: ProjectsDirectoryResponse | null;
  isLoading: boolean;
  isRefreshing: boolean;
  hasLoadedOnce: boolean;
  error: string | null;
}

export function useProjectsDirectory() {
  const [state, setState] = useState<ProjectsDirectoryState>(() => {
    const cached = getFreshDirectoryCache();
    return {
      data: cached,
      isLoading: cached === null,
      isRefreshing: false,
      hasLoadedOnce: cached !== null,
      error: null,
    };
  });
  const activeRequestIdRef = useRef(0);

  const load = useCallback(async (manual = false) => {
    const requestId = ++activeRequestIdRef.current;
    const isStale = () => requestId !== activeRequestIdRef.current;

    if (!manual) {
      const cached = getFreshDirectoryCache();
      if (cached) {
        setState({
          data: cached,
          isLoading: false,
          isRefreshing: false,
          hasLoadedOnce: true,
          error: null,
        });
        return;
      }
    }

    setState((prev) => ({
      ...prev,
      isLoading: !manual || !prev.hasLoadedOnce,
      isRefreshing: manual,
      error: null,
    }));

    const result = await fetchProjectsDirectoryShared(manual);
    if (isStale()) return;

    if (result.kind === "unauthorized") {
      redirectToLoginOn401();
      setState((prev) => ({
        ...prev,
        isLoading: false,
        isRefreshing: false,
        hasLoadedOnce: true,
        error: result.error,
      }));
      return;
    }

    if (result.kind === "error") {
      setState((prev) => ({
        ...prev,
        isLoading: false,
        isRefreshing: false,
        hasLoadedOnce: true,
        error: result.error,
      }));
      return;
    }

    setState({
      data: result.data,
      isLoading: false,
      isRefreshing: false,
      hasLoadedOnce: true,
      error: null,
    });
  }, []);

  useEffect(() => {
    void load(false);
    return () => {
      activeRequestIdRef.current += 1;
    };
  }, [load]);

  return {
    data: state.data,
    isLoading: state.isLoading,
    isRefreshing: state.isRefreshing,
    hasLoadedOnce: state.hasLoadedOnce,
    error: state.error,
    refetch: () => load(true),
  };
}

interface ProjectDetailState {
  slug: string;
  data: ProjectDetailPayload | null;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
}

export function useProjectDetail(slug: string | undefined) {
  const cleanSlug = (slug ?? "").trim();
  const [state, setState] = useState<ProjectDetailState>(() => {
    const cached = cleanSlug ? getFreshDetailCache(cleanSlug) : null;
    return {
      slug: cleanSlug,
      data: cached,
      isLoading: Boolean(cleanSlug) && cached === null,
      isRefreshing: false,
      error: cleanSlug ? null : "Missing project identifier.",
    };
  });
  const activeRequestIdRef = useRef(0);

  const load = useCallback(
    async (options?: { refreshSubject?: boolean }) => {
      if (!cleanSlug) {
        activeRequestIdRef.current += 1;
        setState({
          slug: "",
          data: null,
          isLoading: false,
          isRefreshing: false,
          error: "Missing project identifier.",
        });
        return;
      }

      const requestId = ++activeRequestIdRef.current;
      const isStale = () => requestId !== activeRequestIdRef.current;
      const isManualRefresh = Boolean(options?.refreshSubject);

      if (!isManualRefresh) {
        const cached = getFreshDetailCache(cleanSlug);
        if (cached) {
          setState({
            slug: cleanSlug,
            data: cached,
            isLoading: false,
            isRefreshing: false,
            error: null,
          });
          return;
        }
      }

      setState((prev) => {
        const sameSlug = prev.slug === cleanSlug;
        const refreshing = isManualRefresh && sameSlug;
        return {
          slug: cleanSlug,
          data: sameSlug ? prev.data : null,
          isLoading: !refreshing || !prev.data,
          isRefreshing: refreshing,
          error: null,
        };
      });

      const result = await fetchProjectDetailShared(cleanSlug, isManualRefresh);
      if (isStale()) return;

      if (result.kind === "unauthorized") {
        redirectToLoginOn401();
        setState({
          slug: cleanSlug,
          data: null,
          isLoading: false,
          isRefreshing: false,
          error: result.error,
        });
        return;
      }

      if (result.kind === "error") {
        setState((prev) => ({
          slug: cleanSlug,
          data: prev.slug === cleanSlug ? prev.data : null,
          isLoading: false,
          isRefreshing: false,
          error: result.error,
        }));
        return;
      }

      setState({
        slug: cleanSlug,
        data: result.data,
        isLoading: false,
        isRefreshing: false,
        error: null,
      });
    },
    [cleanSlug]
  );

  useEffect(() => {
    void load();
    return () => {
      activeRequestIdRef.current += 1;
    };
  }, [load]);

  const isCurrentSlug = state.slug === cleanSlug;
  const cachedFallback = !isCurrentSlug && cleanSlug ? getFreshDetailCache(cleanSlug) : null;

  return {
    cleanSlug,
    loadedSlug: isCurrentSlug ? state.slug : cachedFallback ? cleanSlug : state.slug,
    data: isCurrentSlug ? state.data : cachedFallback,
    isLoading: Boolean(cleanSlug) && !cachedFallback && (!isCurrentSlug || state.isLoading),
    isRefreshing: isCurrentSlug ? state.isRefreshing : false,
    error: !cleanSlug
      ? "Missing project identifier."
      : isCurrentSlug
        ? state.error
        : null,
    refreshSubject: () => load({ refreshSubject: true }),
    refetch: () => load(),
  };
}

export async function fetchProjectSourceConfig(): Promise<{
  ok: boolean;
  config?: ProjectSourceConfigDto;
  error?: string;
}> {
  try {
    const res = await fetch("/api/projects/config", {
      method: "GET",
      credentials: "include",
      headers: buildAuthHeaders(),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      config?: ProjectSourceConfigDto;
      error?: string;
    } | null;

    if (!res.ok || !json?.ok || !json.config) {
      return { ok: false, error: json?.error || "Unable to load source configuration." };
    }
    return { ok: true, config: json.config };
  } catch {
    return { ok: false, error: "Network error while loading source configuration." };
  }
}

export async function saveProjectSourceConfig(template: string): Promise<{
  ok: boolean;
  config?: ProjectSourceConfigDto;
  error?: string;
}> {
  try {
    const res = await fetch("/api/projects/config", {
      method: "PUT",
      credentials: "include",
      headers: buildAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ template }),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      config?: ProjectSourceConfigDto;
      error?: string;
    } | null;

    if (!res.ok || !json?.ok || !json.config) {
      return { ok: false, error: json?.error || "Unable to save source configuration." };
    }
    return { ok: true, config: json.config };
  } catch {
    return { ok: false, error: "Network error while saving source configuration." };
  }
}
