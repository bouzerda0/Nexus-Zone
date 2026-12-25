export type ProjectsListViewState = "loading" | "error" | "empty" | "ready";
export type ProjectDetailViewState = "loading" | "error" | "ready";

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { name?: unknown }).name === "AbortError";
}

export function resolveProjectsListViewState(params: {
  hasLoadedOnce: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  hasValidData: boolean;
  error: string | null;
  itemCount: number;
}): ProjectsListViewState {
  if (
    !params.hasLoadedOnce ||
    params.isLoading ||
    (params.isRefreshing && !params.hasValidData)
  ) {
    return "loading";
  }

  if (params.error) {
    return "error";
  }

  if (params.itemCount === 0) {
    return "empty";
  }

  return "ready";
}

export function resolveProjectDetailViewState(params: {
  cleanSlug: string;
  loadedSlug: string;
  isLoading: boolean;
  isRefreshing: boolean;
  hasData: boolean;
  error: string | null;
}): ProjectDetailViewState {
  if (!params.cleanSlug) {
    return "error";
  }

  if (
    params.loadedSlug !== params.cleanSlug ||
    params.isLoading ||
    (params.isRefreshing && !params.hasData)
  ) {
    return "loading";
  }

  if (params.error || !params.hasData) {
    return "error";
  }

  return "ready";
}
