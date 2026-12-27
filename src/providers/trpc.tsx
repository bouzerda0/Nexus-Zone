/* eslint-disable react-refresh/only-export-components */
import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import superjson from "superjson";
import type { AppRouter } from "../../server/router";
import type { ReactNode } from "react";

export const trpc = createTRPCReact<AppRouter>();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,       // Data stays fresh for 60s — no refetch on remount
      gcTime: 5 * 60_000,      // Cache persists for 5 min after unmount
      refetchOnWindowFocus: false, // Prevent refetch spam on tab switch
      retry: 1,                // Single retry instead of default 3
    },
  },
});

const UNBATCHED_PATH_PREFIXES = [
  "piscineRunner.",
  "Talents.",
  "zone01.",
  "admin.",
];

function isSlowOrHeavyPath(path: string): boolean {
  return UNBATCHED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

async function trpcFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const token = localStorage.getItem("jwt");
  const headers = new Headers(init?.headers);

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await globalThis.fetch(input, {
    ...(init ?? {}),
    credentials: "include",
    headers,
  });

  // Backend rejects expired JWTs with 401 (or 207 inside a mixed tRPC batch,
  // and >= 400 on thrown errors). Avoid cloning/scanning normal 200 OK bodies.
  let isJwtAuthError = response.status === 401;
  if (!isJwtAuthError && (response.status === 207 || response.status >= 400)) {
    try {
      const cloneText = await response.clone().text();
      if (
        cloneText.includes("invalid-jwt") ||
        cloneText.includes("JWTExpired")
      ) {
        isJwtAuthError = true;
      }
    } catch {
      // ignore clone errors
    }
  }

  const requestUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
      ? input.href
      : input.url;
  const isAdminProcedure =
    requestUrl.includes("/api/trpc/admin.") ||
    requestUrl.includes("/api/trpc/admin%2E");
  const path = window.location.pathname;
  const isOnAdminPage = path === "/admin" || path.startsWith("/admin/");

  if (isJwtAuthError && !isAdminProcedure && !isOnAdminPage) {
    localStorage.removeItem("jwt");
    if (path !== "/login" && path !== "/auth/callback") {
      void globalThis
        .fetch("/api/auth/logout", { method: "POST", credentials: "include" })
        .catch(() => {})
        .finally(() => {
          const next = encodeURIComponent(
            `${window.location.pathname}${window.location.search}`
          );
          window.location.assign(`/login?next=${next}`);
        });
    }
  }

  return response;
}

const trpcClient = trpc.createClient({
  links: [
    splitLink({
      condition: (op) => isSlowOrHeavyPath(op.path),
      true: httpLink({
        url: "/api/trpc",
        transformer: superjson,
        fetch: trpcFetch,
      }),
      false: httpBatchLink({
        url: "/api/trpc",
        transformer: superjson,
        fetch: trpcFetch,
      }),
    }),
  ],
});

export function TRPCProvider({ children }: { children: ReactNode }) {
  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </trpc.Provider>
  );
}
