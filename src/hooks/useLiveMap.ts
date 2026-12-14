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

const MAP_SESSION_STORAGE_KEY = "nexus_map_session_token";

function readStoredMapSessionToken(): string | null {
  try {
    return window.sessionStorage.getItem(MAP_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredMapSessionToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(MAP_SESSION_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(MAP_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function buildMapAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  const mapSessionToken = readStoredMapSessionToken();
  if (mapSessionToken) {
    headers["X-Map-Session"] = mapSessionToken;
  }
  try {
    const jwt = window.localStorage.getItem("jwt");
    if (jwt) {
      headers.Authorization = `Bearer ${jwt}`;
    }
  } catch {
    // Ignore localStorage access errors
  }
  return headers;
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
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticatedUser, setAuthenticatedUser] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const requestIdRef = useRef(0);
  const disposedRef = useRef(false);
  const authRequiredRef = useRef(false);

  const fetchMapState = useCallback(async (manual = false) => {
    if (disposedRef.current) return;

    const requestId = ++requestIdRef.current;

    if (manual) {
      setIsRefreshing(true);
      setErrorMessage(null);
    }

    try {
      const endpoint = manual ? "/api/map/refresh" : "/api/map";
      const response = await fetch(endpoint, {
        method: manual ? "POST" : "GET",
        cache: "no-store",
        credentials: "same-origin",
        headers: buildMapAuthHeaders(),
      });

      if (disposedRef.current || requestId !== requestIdRef.current) return;

      if (response.status === 401) {
        // Map is public now; 401 means a user-specific action failed, not that the map is blocked.
        writeStoredMapSessionToken(null);
        authRequiredRef.current = false;
        setAuthenticatedUser(null);
        setAuthRequired(false);
        setHasFetchedOnce(true);
        setIsLoading(false);
        setIsRefreshing(false);
        setErrorMessage("Session expired. You can still view the shared map.");
        return;
      }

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

      authRequiredRef.current = false;
      setState(payload);
      if (payload.authenticatedUser !== undefined) {
        setAuthenticatedUser(payload.authenticatedUser);
      }
      setAuthRequired(false);
      setErrorMessage(null);
      setHasFetchedOnce(true);
      setIsLoading(false);
      setIsRefreshing(false);
      const syncedAt = Date.now();
      setNowMs(syncedAt);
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

  const completeAuthentication = useCallback(
    (
      user: string,
      mapState?: CampusMapStateResponse,
      mapSessionToken?: string
    ) => {
      if (mapSessionToken) {
        writeStoredMapSessionToken(mapSessionToken);
      }
      authRequiredRef.current = false;
      setAuthenticatedUser(user || null);
      setAuthRequired(false);
      setErrorMessage(null);
      setHasFetchedOnce(true);
      setIsLoading(false);
      setIsRefreshing(false);

      if (mapState) {
        const syncedAt = Date.now();
        setState({
          ...mapState,
          authenticatedUser: mapState.authenticatedUser ?? user,
        });
        setNowMs(syncedAt);
      } else {
        void fetchMapState(true);
      }
    },
    [fetchMapState]
  );

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/map/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: buildMapAuthHeaders(),
      });
    } catch {
      // Clear local session state even if network logout fails
    } finally {
      writeStoredMapSessionToken(null);
      authRequiredRef.current = false;
      setAuthenticatedUser(null);
      setAuthRequired(false);
      setErrorMessage(null);
      void fetchMapState(false);
    }
  }, [fetchMapState]);

  const markAuthenticated = useCallback(() => {
    authRequiredRef.current = false;
    setAuthRequired(false);
    void fetchMapState(true);
  }, [fetchMapState]);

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
        if (document.visibilityState === "visible" && !authRequiredRef.current) {
          void fetchMapState(false);
        }
      }, pollIntervalMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stopPolling();
        requestIdRef.current += 1;
      } else if (document.visibilityState === "visible") {
        if (!authRequiredRef.current) {
          void fetchMapState(false);
        }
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

  // Keep relative sync timestamp and stale threshold badge updating every second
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

  const resolvedUser = authenticatedUser ?? state?.authenticatedUser ?? null;

  return {
    data: state,
    seats: buildingSeats,
    totalSeats,
    onlineCount,
    auditorCount,
    lastSyncedAt: updatedAt,
    updatedAt,
    connectionStatus,
    isLoading,
    isRefreshing,
    isError: Boolean(errorMessage && !state),
    errorMessage,
    secondsAgo,
    lastUpdatedLabel: formatSecondsAgo(secondsAgo, isLoading),
    hasZone01Session: Boolean(resolvedUser),
    authRequired,
    isAuthRequired: authRequired,
    authenticatedUser: resolvedUser,
    completeAuthentication,
    signOut,
    markAuthenticated,
    refresh,
  };
}
