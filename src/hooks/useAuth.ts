import { trpc } from "@/providers/trpc";
import { useCallback, useEffect, useMemo } from "react";
import { useNavigate } from "react-router";
import { LOGIN_PATH } from "@/const";

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
  redirectPath?: string;
};

export function useAuth(options?: UseAuthOptions) {
  const { redirectOnUnauthenticated = false, redirectPath = LOGIN_PATH } =
    options ?? {};

  const navigate = useNavigate();

  const utils = trpc.useUtils();

  const isDemo = localStorage.getItem("is_demo_mode") === "true";

  const {
    data: fetchedUser,
    isLoading: isFetchingUser,
    error,
    refetch,
  } = trpc.auth.me.useQuery(undefined, {
    staleTime: 1000 * 60 * 5,
    retry: false,
    enabled: !isDemo,
  });

  const user = isDemo ? ({ id: -1, login: "demo_guest", avatarUrl: null } as any) : fetchedUser;
  const isLoading = isDemo ? false : isFetchingUser;

  const logoutMutation = trpc.auth.logout.useMutation();

  const logout = useCallback(async () => {
    const isDemo = localStorage.getItem("is_demo_mode") === "true";
    
    if (!isDemo) {
      try {
        await logoutMutation.mutateAsync();
      } catch (error) {
        console.error("Backend logout error:", error);
      }
    }

    // 1. Clear storage and invalidate queries
    localStorage.clear();
    sessionStorage.clear();
    await utils.invalidate();
    
    // 2. Redirect and prevent returning via the back button
    navigate(redirectPath, { replace: true });
  }, [logoutMutation, navigate, redirectPath, utils]);

  useEffect(() => {
    if (redirectOnUnauthenticated && !isLoading && !user) {
      const currentPath = window.location.pathname;
      if (currentPath !== redirectPath) {
        navigate(redirectPath, { replace: true });
      }
    }
  }, [redirectOnUnauthenticated, isLoading, user, navigate, redirectPath]);

  return useMemo(
    () => ({
      user: user ?? null,
      isAuthenticated: !!user,
      isLoading: isLoading || logoutMutation.isPending,
      error,
      logout,
      refresh: refetch,
    }),
    [user, isLoading, logoutMutation.isPending, error, logout, refetch],
  );
}
