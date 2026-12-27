import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { RANGES, type Range } from "./format";

export type ParamPatch = Record<string, string | number | null | undefined>;

/** Dashboard state lives in the URL, so every view can be linked and survives reloads. */
export function useAdminParams() {
  const [params, setParams] = useSearchParams();

  /** Changing a filter returns to page 1 unless the patch sets a page. */
  const update = useCallback(
    (patch: ParamPatch) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (!("page" in patch) && !("open" in patch)) next.delete("page");
          for (const [key, value] of Object.entries(patch)) {
            if (value === null || value === undefined || value === "") next.delete(key);
            else next.set(key, String(value));
          }
          return next;
        },
        { replace: true }
      ),
    [setParams]
  );

  /** Switches section, keeping only the date range plus the given filters. */
  const goTo = useCallback(
    (tab: string, filters: Record<string, string> = {}) =>
      setParams((current) => {
        const range = current.get("range");
        return new URLSearchParams({ tab, ...(range ? { range } : {}), ...filters });
      }),
    [setParams]
  );

  return useMemo(
    () => ({
      tab: params.get("tab") ?? "overview",
      range: RANGES.find((range): range is Range => range === params.get("range")) ?? "30d",
      search: params.get("q") ?? "",
      page: Math.max(1, Math.trunc(Number(params.get("page"))) || 1),
      open: params.get("open"),
      get: (key: string) => params.get(key) ?? undefined,
      update,
      goTo,
    }),
    [params, update, goTo]
  );
}
