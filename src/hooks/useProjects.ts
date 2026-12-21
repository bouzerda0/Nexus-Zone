import { useCallback, useEffect, useState } from "react";
import type {
  ProjectDetailPayload,
  ProjectSourceConfigDto,
  ProjectsDirectoryResponse,
} from "@/lib/projects";

function getBearerToken(): string | null {
  try {
    return window.localStorage.getItem("jwt");
  } catch {
    return null;
  }
}

export function useProjectsDirectory() {
  const [data, setData] = useState<ProjectsDirectoryResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (manual = false, signal?: AbortSignal) => {
    const token = getBearerToken();
    if (!token) {
      setError("Sign in with your Zone01 account to view projects.");
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }

    if (manual) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const res = await fetch("/api/projects", {
        method: "GET",
        signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => null)) as
        | ProjectsDirectoryResponse
        | { ok?: false; error?: string }
        | null;

      if (!res.ok || !json || !("ok" in json) || json.ok !== true) {
        setError(
          (json && "error" in json && json.error) ||
            (res.status === 401
              ? "Your Zone01 session has expired. Please sign in again."
              : "Unable to load projects.")
        );
        return;
      }

      setData(json);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError("Network error while loading projects.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(false, controller.signal);
    return () => controller.abort();
  }, [load]);

  return {
    data,
    isLoading,
    isRefreshing,
    error,
    refetch: () => load(true),
  };
}

export function useProjectDetail(slug: string | undefined) {
  const [data, setData] = useState<ProjectDetailPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (options?: { refreshSubject?: boolean; signal?: AbortSignal }) => {
      const cleanSlug = (slug ?? "").trim();
      if (!cleanSlug) {
        setError("Missing project identifier.");
        setIsLoading(false);
        return;
      }

      const token = getBearerToken();
      if (!token) {
        setError("Sign in with your Zone01 account to view project details.");
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }

      if (options?.refreshSubject) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const qs = options?.refreshSubject ? "?refresh=1" : "";
        const res = await fetch(`/api/projects/${encodeURIComponent(cleanSlug)}${qs}`, {
          method: "GET",
          signal: options?.signal,
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = (await res.json().catch(() => null)) as
          | ProjectDetailPayload
          | { ok?: false; error?: string }
          | null;

        if (!res.ok || !json || !("ok" in json) || json.ok !== true) {
          setError(
            (json && "error" in json && json.error) ||
              (res.status === 404
                ? "Project not found."
                : res.status === 401
                ? "Your Zone01 session has expired. Please sign in again."
                : "Unable to load project details.")
          );
          return;
        }

        setData(json);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Network error while loading project details.");
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load({ signal: controller.signal });
    return () => controller.abort();
  }, [load]);

  return {
    data,
    isLoading,
    isRefreshing,
    error,
    refreshSubject: () => load({ refreshSubject: true }),
    refetch: () => load(),
  };
}

export async function fetchProjectSourceConfig(): Promise<{
  ok: boolean;
  config?: ProjectSourceConfigDto;
  error?: string;
}> {
  const token = getBearerToken();
  if (!token) return { ok: false, error: "Authentication required." };

  try {
    const res = await fetch("/api/projects/config", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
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
  const token = getBearerToken();
  if (!token) return { ok: false, error: "Authentication required." };

  try {
    const res = await fetch("/api/projects/config", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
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
