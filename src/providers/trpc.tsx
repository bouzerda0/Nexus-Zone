/* eslint-disable react-refresh/only-export-components */
import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink } from "@trpc/client";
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
const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch: async (input, init) => {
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

        let isJwtAuthError = response.status === 401;
        if (!isJwtAuthError) {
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

        if (isJwtAuthError) {
          localStorage.removeItem("jwt");
          const path = window.location.pathname;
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
      },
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
