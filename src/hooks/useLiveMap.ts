import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getTotalSeatsForBuilding } from "@/config/campusLayout";
import {
  deriveMapConnectionStatus,
  MAP_STALE_THRESHOLD_MS,
  type BuildingNumber,
  type CampusMapStateResponse,
  type LiveMapConnectionStatus,
  type SeatPresence,
} from "@contracts/nexus-map";

export const MAP_POLL_INTERVAL_MS = 15_000;
export {
  deriveMapConnectionStatus,
  MAP_STALE_THRESHOLD_MS,
  type LiveMapConnectionStatus,
};

export function formatSecondsAgo(seconds: number | null, isLoading = false): string {
  if (seconds === null || seconds < 0) {
    return isLoading ? "Fetching map..." : "No sync yet";
  }
  if (seconds < 5) return "Synced just now";
  if (seconds < 60) return `Synced ${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `Synced ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return `Synced ${hours}h ago`;
}

export interface UseLiveMapOptions {
  pollIntervalMs?: number;
  staleThresholdMs?: number;
}

export function useLiveMap(
  building: BuildingNumber,
  options?: UseLiveMapOptions
) {
  const pollIntervalMs = options?.pollIntervalMs ?? MAP_POLL_INTERVAL_MS;
  const staleThresholdMs = options?.staleThresholdMs ?? MAP_STALE_THRESHOLD_MS;

  const [state, setState] = useState<CampusMapStateResponse | null>(null);
  const [hasFetchedOnce, setHasFetchedOnce] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const requestIdRef = useRef(0);
  const disposedRef = useRef(false);

  const fetchMapState = useCallback(async (manual = false) => {
    if (disposedRef.current) return;

    const requestId = ++requestIdRef.current;

    if (manual) {
      setIsRefreshing(true);
      setErrorMessage(null);
    }

    try {
      const response = await fetch("/api/map", {
        method: "GET",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        },
      });

      if (disposedRef.current || requestId !== requestIdRef.current) return;

      if (!response.ok) {
        let detail = "";
        try {
          const errPayload = (await response.json()) as { message?: string; error?: string };
          detail = errPayload.message || errPayload.error || "";
        } catch {
          // ignore parse errors
        }
        throw new Error(detail || `Map API returned HTTP ${response.status}`);
      }

      const payload = (await response.json()) as CampusMapStateResponse;
      if (disposedRef.current || requestId !== requestIdRef.current) return;

      setState(payload);
      setErrorMessage(null);
      setHasFetchedOnce(true);
      setIsLoading(false);
      setIsRefreshing(false);
      setNowMs(Date.now());
    } catch (err) {
      if (disposedRef.current || requestId !== requestIdRef.current) return;

      setErrorMessage(
        err instanceof Error ? err.message : "Unable to fetch campus map."
      );
      setHasFetchedOnce(true);
      setIsLoading(false);
      setIsRefreshing(false);
      setNowMs(Date.now());
    }
  }, []);

  const refresh = useCallback(() => {
    void fetchMapState(true);
  }, [fetchMapState]);

  useEffect(() => {
    disposedRef.current = false;
    let pollTimer: number | null = null;

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      stopPolling();
      pollTimer = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          void fetchMapState(false);
        }
      }, pollIntervalMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stopPolling();
        requestIdRef.current += 1;
      } else if (document.visibilityState === "visible") {
        void fetchMapState(false);
        startPolling();
      }
    };

    if (typeof document === "undefined" || document.visibilityState === "visible") {
      void fetchMapState(false);
      startPolling();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      disposedRef.current = true;
      requestIdRef.current += 1;
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [fetchMapState, pollIntervalMs]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const allSeats = state?.seats;
  const buildingSeats: SeatPresence[] = useMemo(() => {
    if (!allSeats) return [];
    return allSeats.filter((seat) => seat.building === building);
  }, [allSeats, building]);

  const fallbackTotal = getTotalSeatsForBuilding(building);
  const buildingMeta = state?.buildings?.[building];
  const totalSeats = buildingMeta?.totalSeats ?? fallbackTotal;
  const onlineCount = buildingMeta?.onlineCount ?? buildingSeats.length;
  const auditorCount =
    buildingMeta?.auditorCount ?? buildingSeats.filter((s) => s.isAuditor).length;

  const updatedAt = state?.updatedAt ?? state?.lastSyncedAt ?? null;
  const secondsAgo = useMemo(() => {
    if (!updatedAt) return null;
    const parsedTs = Date.parse(updatedAt);
    if (Number.isNaN(parsedTs)) return null;
    return Math.max(0, Math.floor((nowMs - parsedTs) / 1000));
  }, [updatedAt, nowMs]);

  const connectionStatus = deriveMapConnectionStatus({
    hasFetchedOnce,
    hasError: Boolean(errorMessage),
    updatedAt,
    nowMs,
    staleThresholdMs,
  });

  return {
    data: state,
    seats: buildingSeats,
    totalSeats,
    onlineCount,
    auditorCount,
    lastSyncedAt: updatedAt,
    updatedAt,
    syncedBy: state?.syncedBy ?? null,
    connectionStatus,
    isLoading,
    isRefreshing,
    isError: Boolean(errorMessage && !state),
    errorMessage,
    secondsAgo,
    lastUpdatedLabel: formatSecondsAgo(secondsAgo, isLoading),
    refresh,
  };
}
