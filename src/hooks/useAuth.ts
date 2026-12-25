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

type CachedProfile = {
  avatarUrl: string | null;
  firstName: string;
  lastName: string;
  login?: string;
};

const PROFILE_CACHE_TTL_MS = 60_000;
let profileMemoryCache: { token: string; data: CachedProfile; expiresAt: number } | null = null;
let profileInFlight: { token: string; promise: Promise<CachedProfile | null> } | null = null;

async function fetchUserProfileOnce(token: string): Promise<CachedProfile | null> {
  const now = Date.now();
  if (
    profileMemoryCache &&
    profileMemoryCache.token === token &&
    profileMemoryCache.expiresAt > now
  ) {
    return profileMemoryCache.data;
  }

  if (profileInFlight && profileInFlight.token === token) {
    return profileInFlight.promise;
  }

  const promise = (async (): Promise<CachedProfile | null> => {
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
      if (!res.ok) return null;
      const json = await res.json();
      if (json.errors || !json.data?.user?.[0]) return null;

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

      const profileData: CachedProfile = { avatarUrl, firstName, lastName, login };
      profileMemoryCache = { token, data: profileData, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS };
      try {
        localStorage.setItem("user_profile_cache", JSON.stringify(profileData));
      } catch {
        // Ignore storage errors
      }
      return profileData;
    } catch {
      return null;
    } finally {
      if (profileInFlight?.token === token) {
        profileInFlight = null;
      }
    }
  })();

  profileInFlight = { token, promise };
  return promise;
}

export function useAuth(options?: UseAuthOptions) {
  const { redirectPath = LOGIN_PATH } = options ?? {};
  const queryClient = useQueryClient();

  const token = localStorage.getItem("jwt");
  const [cookieUser, setCookieUser] = useState<{ id: number | string; login: string } | null>(null);
  const [checkingCookie, setCheckingCookie] = useState<boolean>(!token);

  useEffect(() => {
    if (token) {
      setCheckingCookie(false);
      return;
    }
    let cancelled = false;
    void fetch("/api/auth/me", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json()) as { login?: string; intraId?: number };
          setCookieUser({
            id: data.intraId ?? -1,
            login: data.login || "user",
          });
        } else {
          setCookieUser(null);
        }
      })
      .catch(() => {
        if (!cancelled) setCookieUser(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingCookie(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Decode a minimal user from the JWT payload (no network call needed)
  const jwtUser = useMemo(() => {
    if (!token) return cookieUser;
    try {
      const segment = token.split(".")[1] || "";
      const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
      const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
      const payload = JSON.parse(atob(padded));
      return {
        id: payload.sub || payload.userId || -1,
        login: payload.login || payload.sub || "user",
      };
    } catch {
      return cookieUser;
    }
  }, [token, cookieUser]);

  const isAuthenticated = Boolean(token || cookieUser);

  // Load cached profile from memory/localStorage for instant display
  const [profile, setProfile] = useState<CachedProfile | null>(() => {
    if (token && profileMemoryCache && profileMemoryCache.token === token) {
      return profileMemoryCache.data;
    }
    try {
      const cached = localStorage.getItem("user_profile_cache");
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  // Fetch avatar and name from Zone01 GraphQL (deduplicated & TTL-cached across all hook consumers)
  useEffect(() => {
    if (!token || !jwtUser) return;
    let cancelled = false;

    void fetchUserProfileOnce(token).then((data) => {
      if (!cancelled && data) {
        setProfile(data);
      }
    });

    return () => {
      cancelled = true;
    };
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
    profileMemoryCache = null;
    profileInFlight = null;
    localStorage.removeItem("jwt");
    localStorage.removeItem("is_demo_mode");
    localStorage.removeItem("auth_token");
    localStorage.removeItem("user_profile_cache");
    queryClient.clear();
    void fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    })
      .catch(() => {})
      .finally(() => {
        window.location.assign(redirectPath);
      });
  }, [redirectPath, queryClient]);

  return useMemo(
    () => ({
      user,
      isAuthenticated,
      isLoading: checkingCookie,
      error: null,
      logout,
      refresh: () => {},
    }),
    [user, isAuthenticated, checkingCookie, logout]
  );
}

