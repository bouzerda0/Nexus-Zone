import { useCallback, useMemo, useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LOGIN_PATH } from "@/const";

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
  redirectPath?: string;
};

const USER_PROFILE_QUERY = `{
  user {
    login
    avatarUrl
    attrs
  }
}`;

export function useAuth(options?: UseAuthOptions) {
  const { redirectPath = LOGIN_PATH } = options ?? {};
  const queryClient = useQueryClient();

  const token = localStorage.getItem("jwt");
  const isAuthenticated = !!token;

  // Decode a minimal user from the JWT payload (no network call needed)
  const jwtUser = useMemo(() => {
    if (!token) return null;
    try {
      const payload = JSON.parse(atob(token.split(".")[1]));
      return {
        id: payload.sub || payload.userId || -1,
        login: payload.login || payload.sub || "user",
      };
    } catch {
      return null;
    }
  }, [token]);

  // Load cached profile from localStorage for instant display
  const [profile, setProfile] = useState<{
    avatarUrl: string | null;
    firstName: string;
    lastName: string;
    login?: string;
  } | null>(() => {
    try {
      const cached = localStorage.getItem("user_profile_cache");
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  // Fetch avatar and name from Zone01 GraphQL on mount
  useEffect(() => {
    if (!token || !jwtUser) return;

    const fetchUserProfile = async () => {
      try {
        const res = await fetch(
          "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + token,
            },
            body: JSON.stringify({ query: USER_PROFILE_QUERY }),
          }
        );
        const json = await res.json();
        if (json.errors || !json.data?.user?.[0]) return;

        const u = json.data.user[0];
        const firstName = u.attrs?.firstName || "";
        const lastName = u.attrs?.lastName || "";
        const login = u.login || "";
        
        const rawAvatar = u.avatarUrl || u.attrs?.avatarUrl || u.attrs?.image;
        let avatarUrl: string;
        if (!rawAvatar) {
          avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(firstName || u.login || "User")}&background=6C5CE7&color=fff`;
        } else if (typeof rawAvatar === "string" && (rawAvatar.startsWith("http://") || rawAvatar.startsWith("https://"))) {
          avatarUrl = rawAvatar;
        } else if (typeof rawAvatar === "string" && rawAvatar.startsWith("/")) {
          avatarUrl = `https://learn.zone01oujda.ma${rawAvatar}`;
        } else {
          avatarUrl = `https://learn.zone01oujda.ma/git/avatars/${rawAvatar}`;
        }

        const profileData = { avatarUrl, firstName, lastName, login };
        setProfile(profileData);
        localStorage.setItem("user_profile_cache", JSON.stringify(profileData));
      } catch {
        // Silently fail — fallback initials will show
      }
    };

    fetchUserProfile();
  }, [token, jwtUser]);

  const user = useMemo(() => {
    if (!jwtUser) return null;
    return {
      ...jwtUser,
      login: profile?.login || jwtUser.login,
      avatarUrl: profile?.avatarUrl || null,
      firstName: profile?.firstName || "",
      lastName: profile?.lastName || "",
    } as any;
  }, [jwtUser, profile]);

  const logout = useCallback(() => {
    localStorage.removeItem("jwt");
    localStorage.removeItem("is_demo_mode");
    localStorage.removeItem("auth_token");
    localStorage.removeItem("user_profile_cache");
    queryClient.clear();
    window.location.replace(redirectPath);
  }, [redirectPath, queryClient]);

  return useMemo(
    () => ({
      user,
      isAuthenticated,
      isLoading: false,
      error: null,
      logout,
      refresh: () => {},
    }),
    [user, isAuthenticated, logout],
  );
}
