import { useEffect, useState } from "react";
import { createClient, type Client } from "graphql-ws";
import { getTotalSeatsForBuilding } from "@/config/campusLayout";
import type { BuildingNumber, LiveMapResponse } from "@contracts/nexus-map";

export type LiveMapConnectionStatus = "connecting" | "live" | "reconnecting";

const LIVE_MAP_QUERY = /* GraphQL */ `
  query LiveMap($building: Int!) {
    liveMap(building: $building) {
      building
      totalSeats
      onlineCount
      auditorCount
      lastSyncedAt
      seats {
        seatId
        building
        row
        position
        login
        fullName
        avatarUrl
        isAuditor
        updatedAt
      }
    }
  }
`;

const LIVE_MAP_SUBSCRIPTION = /* GraphQL */ `
  subscription LiveMapUpdated($building: Int!) {
    liveMapUpdated(building: $building) {
      building
      totalSeats
      onlineCount
      auditorCount
      lastSyncedAt
      seats {
        seatId
        building
        row
        position
        login
        fullName
        avatarUrl
        isAuditor
        updatedAt
      }
    }
  }
`;

export function resolveGraphqlWsUrl(): string {
  const configured = import.meta.env.VITE_GRAPHQL_WS_URL?.trim();
  if (configured) {
    let wsCandidate = configured;
    if (wsCandidate.startsWith("https://")) {
      wsCandidate = `wss://${wsCandidate.slice("https://".length)}`;
    } else if (wsCandidate.startsWith("http://")) {
      wsCandidate = `ws://${wsCandidate.slice("http://".length)}`;
    }
    try {
      const parsed = new URL(wsCandidate);
      if (!parsed.pathname || parsed.pathname === "/") {
        parsed.pathname = "/graphql";
      }
      return parsed.toString();
    } catch {
      return wsCandidate;
    }
  }

  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    const isHostedFrontend =
      host.endsWith(".vercel.app") ||
      host === "nexus-01.xyz" ||
      host.endsWith(".nexus-01.xyz");
    if (isHostedFrontend && !import.meta.env.DEV) {
      // Vercel serverless cannot terminate WebSocket upgrades on same-origin;
      // without an explicit backend URL the client would loop on Reconnecting
      // forever, so surface a loud, actionable error instead.
      console.error(
        "[useLiveMap] VITE_GRAPHQL_WS_URL is not set. On Vercel, same-origin " +
          "WebSockets are not supported, so the live map cannot connect. Set " +
          "VITE_GRAPHQL_WS_URL=wss://nexus-zone.fly.dev/graphql in your Vercel " +
          "environment variables and redeploy."
      );
    }
    const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProtocol}//${window.location.host}/graphql`;
  }

  return "ws://localhost:4000/graphql";
}

export function resolveGraphqlHttpUrl(wsUrl: string): string {
  if (wsUrl.startsWith("wss://")) {
    return `https://${wsUrl.slice("wss://".length)}`;
  }
  if (wsUrl.startsWith("ws://")) {
    return `http://${wsUrl.slice("ws://".length)}`;
  }
  return wsUrl;
}

async function fetchLiveMapViaHttp(
  building: BuildingNumber,
  wsUrl: string,
  signal?: AbortSignal
): Promise<LiveMapResponse | null> {
  const token =
    typeof localStorage !== "undefined" ? localStorage.getItem("jwt") || "" : "";
  const graphqlHttpUrl = resolveGraphqlHttpUrl(wsUrl);
  const sameOriginFallbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/map/live?building=${building}`
      : null;

  const tryGraphqlHttp = async (): Promise<LiveMapResponse | null> => {
    const res = await fetch(graphqlHttpUrl, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        query: LIVE_MAP_QUERY,
        variables: { building },
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { liveMap?: LiveMapResponse } };
    return json.data?.liveMap ?? null;
  };

  const trySameOriginRest = async (): Promise<LiveMapResponse | null> => {
    if (!sameOriginFallbackUrl || !token) return null;
    const res = await fetch(sameOriginFallbackUrl, {
      method: "GET",
      signal,
      headers: {
        authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as LiveMapResponse;
  };

  const [gqlPayload, restPayload] = await Promise.all([
    tryGraphqlHttp().catch(() => null),
    trySameOriginRest().catch(() => null),
  ]);

  if (gqlPayload && restPayload) {
    const gqlTs = gqlPayload.lastSyncedAt ? Date.parse(gqlPayload.lastSyncedAt) : 0;
    const restTs = restPayload.lastSyncedAt ? Date.parse(restPayload.lastSyncedAt) : 0;
    if (restPayload.onlineCount > 0 && gqlPayload.onlineCount === 0) return restPayload;
    if (gqlPayload.onlineCount > 0 && restPayload.onlineCount === 0) return gqlPayload;
    return restTs > gqlTs ? restPayload : gqlPayload;
  }

  return gqlPayload ?? restPayload;
}

export function formatSecondsAgo(seconds: number | null, isLoading = false): string {
  if (seconds === null || seconds < 0) {
    return isLoading ? "Connecting..." : "Awaiting first sync";
  }
  if (seconds < 5) return "Last synced just now";
  if (seconds < 60) return `Last synced ${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  return `Last synced ${mins}m ago`;
}

export function useLiveMap(building: BuildingNumber) {
  const [data, setData] = useState<LiveMapResponse | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<LiveMapConnectionStatus>("connecting");
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [secondsAgo, setSecondsAgo] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let client: Client | null = null;
    let unsubscribeQuery: (() => void) | null = null;
    let unsubscribeSub: (() => void) | null = null;
    let fallbackTimer: number | null = null;
    let isWsLive = false;

    setIsLoading(true);
    setErrorMessage(null);
    setConnectionStatus("connecting");

    const wsUrl = resolveGraphqlWsUrl();

    const hydrateViaHttp = async () => {
      if (disposed) return;
      const payload = await fetchLiveMapViaHttp(building, wsUrl);
      if (disposed || !payload) return;
      setData((prev) => {
        if (!prev) return payload;
        const prevTs = prev.lastSyncedAt ? Date.parse(prev.lastSyncedAt) : 0;
        const nextTs = payload.lastSyncedAt ? Date.parse(payload.lastSyncedAt) : 0;
        if (nextTs >= prevTs || payload.onlineCount !== prev.onlineCount) {
          return payload;
        }
        return prev;
      });
      setIsLoading(false);
      setErrorMessage(null);
    };

    // Immediately hydrate over HTTP so /map never gets stuck on skeleton or empty state if WS is slow or offline
    void hydrateViaHttp();

    // Keep lightweight HTTP sync only while WS is NOT live
    fallbackTimer = window.setInterval(() => {
      if (!isWsLive && !disposed) {
        void hydrateViaHttp();
      }
    }, 15_000);

    const runInitialQuery = () => {
      if (!client || disposed) return;
      unsubscribeQuery?.();
      unsubscribeQuery = client.subscribe<{ liveMap: LiveMapResponse }>(
        {
          query: LIVE_MAP_QUERY,
          variables: { building },
        },
        {
          next: (result) => {
            if (disposed) return;
            if (result.data?.liveMap) {
              setData(result.data.liveMap);
              setIsLoading(false);
              setErrorMessage(null);
            } else if (result.errors?.length) {
              setErrorMessage(result.errors[0]?.message || "GraphQL query failed.");
              setIsLoading(false);
            }
          },
          error: (err) => {
            if (disposed) return;
            setErrorMessage(
              err instanceof Error ? err.message : "Unable to fetch live map."
            );
            setIsLoading(false);
          },
          complete: () => {
            // Query stream completed cleanly
          },
        }
      );
    };

    client = createClient({
      url: wsUrl,
      lazy: false,
      retryAttempts: Infinity,
      shouldRetry: () => true,
      keepAlive: 15_000,
      onNonLazyError: () => {
        if (disposed) return;
        isWsLive = false;
        setConnectionStatus("reconnecting");
      },
      connectionParams: () => ({
        token:
          typeof localStorage !== "undefined"
            ? localStorage.getItem("jwt") || ""
            : "",
      }),
      on: {
        connecting: (isRetry) => {
          if (disposed) return;
          isWsLive = false;
          if (import.meta.env.DEV) {
            console.log(
              `[useLiveMap] WS ${isRetry ? "re" : ""}connecting -> ${wsUrl}`
            );
          }
          setConnectionStatus(isRetry ? "reconnecting" : "connecting");
        },
        connected: () => {
          if (disposed) return;
          isWsLive = true;
          setConnectionStatus("live");
          setErrorMessage(null);
          if (import.meta.env.DEV) {
            console.log(`[useLiveMap] WS connected -> ${wsUrl}`);
          }
          // Re-sync initial snapshot on every (re)connect
          runInitialQuery();
        },
        closed: (event: unknown) => {
          if (disposed) return;
          isWsLive = false;
          if (import.meta.env.DEV) {
            const closeInfo = event as { code?: number; reason?: string } | null;
            console.warn(
              `[useLiveMap] WS closed code=${closeInfo?.code ?? "?"} reason=${
                closeInfo?.reason || "<none>"
              }`
            );
          }
          setConnectionStatus("reconnecting");
        },
        error: (err: unknown) => {
          if (disposed) return;
          isWsLive = false;
          if (import.meta.env.DEV) {
            console.error("[useLiveMap] WS error:", err);
          }
          setConnectionStatus("reconnecting");
        },
      },
    });

    unsubscribeSub = client.subscribe<{ liveMapUpdated: LiveMapResponse }>(
      {
        query: LIVE_MAP_SUBSCRIPTION,
        variables: { building },
      },
      {
        next: (result) => {
          if (disposed) return;
          if (result.data?.liveMapUpdated) {
            setData(result.data.liveMapUpdated);
            setIsLoading(false);
            setErrorMessage(null);
          }
        },
        error: () => {
          if (disposed) return;
          isWsLive = false;
          setConnectionStatus("reconnecting");
        },
        complete: () => {
          // Subscription ended
        },
      }
    );

    return () => {
      disposed = true;
      isWsLive = false;
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
      }
      unsubscribeQuery?.();
      unsubscribeSub?.();
      void client?.dispose();
    };
  }, [building]);

  // Live "Last synced X seconds ago" clock based on real backend sync timestamp
  useEffect(() => {
    const computeSeconds = () => {
      const syncedIso = data?.lastSyncedAt;
      if (!syncedIso) {
        setSecondsAgo(null);
        return;
      }
      const refTs = Date.parse(syncedIso);
      if (!refTs || Number.isNaN(refTs)) {
        setSecondsAgo(null);
        return;
      }
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - refTs) / 1000)));
    };

    computeSeconds();
    const timer = window.setInterval(computeSeconds, 1000);
    return () => window.clearInterval(timer);
  }, [data?.lastSyncedAt]);

  const fallbackTotal = getTotalSeatsForBuilding(building);

  return {
    data,
    seats: data?.seats ?? [],
    totalSeats: data?.totalSeats ?? fallbackTotal,
    onlineCount: data?.onlineCount ?? 0,
    auditorCount: data?.auditorCount ?? 0,
    lastSyncedAt: data?.lastSyncedAt ?? null,
    connectionStatus,
    isLoading,
    isError: Boolean(errorMessage && !data),
    errorMessage,
    secondsAgo,
    lastUpdatedLabel: formatSecondsAgo(secondsAgo, isLoading),
  };
}
