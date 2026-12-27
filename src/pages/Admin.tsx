import React, { useState, useEffect, useCallback, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import {
  LayoutDashboard, Shield, Lock, Eye, EyeOff,
  Activity, Zap, Search, Trash2,
  ChevronLeft, ChevronRight, LogOut, Crown,
  MessageSquare, Car, Home, Swords, UtensilsCrossed, Loader2, ShieldAlert, TrendingUp,
  Users, RefreshCw, ExternalLink, BookOpen,
  Award, BarChart2, Star, X, Briefcase,
} from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, PieChart, Pie, Cell, Legend,
} from "recharts";

// ─── Config ───────────────────────────────────────────────────────
const ADMIN_SESSION_KEY = "Nexus_admin_auth";
const GQL_ENDPOINT = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";
const PLATFORM_DOMAIN = "learn.zone01oujda.ma";

// ─── GraphQL Fetcher ──────────────────────────────────────────────
async function gqlFetch<T = unknown>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const token = localStorage.getItem("jwt") || localStorage.getItem("auth_token");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token && token !== "demo-fake-token") {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(GQL_ENDPOINT, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) throw new Error(`GraphQL HTTP error: ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0]?.message || "GraphQL error");
  return json.data as T;
}

// ─── GraphQL Queries ──────────────────────────────────────────────
const PLATFORM_STATS_QUERY = `
  query PlatformStats {
    user_aggregate { aggregate { count } }
    transaction_aggregate(where: { type: { _eq: "xp" } }) {
      aggregate { sum { amount } count }
    }
    progress_aggregate { aggregate { count } }
    group_aggregate { aggregate { count } }
  }
`;

const RECENT_XP_QUERY = `
  query RecentXP($limit: Int!) {
    transaction(
      where: { type: { _eq: "xp" } }
      order_by: { createdAt: desc }
      limit: $limit
    ) {
      id
      amount
      path
      createdAt
      userId
      user { login }
    }
  }
`;

const TOP_STUDENTS_QUERY = `
  query TopStudents {
    user(limit: 10, order_by: { transactions_aggregate: { sum: { amount: desc } } }) {
      id
      login
      transactions_aggregate(where: { type: { _eq: "xp" } }) {
        aggregate { sum { amount } }
      }
    }
  }
`;

// ─── Types ────────────────────────────────────────────────────────

interface GQLTransaction {
  id: number;
  amount: number;
  path: string;
  createdAt: string;
  userId?: number;
  user?: { login: string };
}

interface PlatformStatsResponse {
  user_aggregate?: { aggregate?: { count?: number } };
  transaction_aggregate?: { aggregate?: { sum?: { amount?: number }, count?: number } };
  progress_aggregate?: { aggregate?: { count?: number } };
  group_aggregate?: { aggregate?: { count?: number } };
}

interface RecentXPResponse {
  transaction?: GQLTransaction[];
}

interface TopStudentsResponse {
  user?: Array<{
    id: number;
    login: string;
    email?: string;
    transactions_aggregate?: { aggregate?: { sum?: { amount?: number } } };
  }>;
}



// ─── Animations ───────────────────────────────────────────────────
const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } }
};

import type { Variants } from "framer-motion";
const itemVariants: Variants = {
  hidden: { opacity: 0, y: 15 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 300, damping: 24 } }
};

// ─── Auth Hook ────────────────────────────────────────────────────
function useAdminAuth() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    setIsAdmin(sessionStorage.getItem(ADMIN_SESSION_KEY) === "true");
  }, []);

  const adminLoginMutation = trpc.admin.login.useMutation();

  const login = async (user: string, pass: string): Promise<{ success: boolean; message?: string }> => {
    const cleanUser = user.trim();
    if (!cleanUser || !pass) {
      return { success: false, message: "Please enter both username and password" };
    }
    try {
      const res = await adminLoginMutation.mutateAsync({ identifier: cleanUser, password: pass });
      if (res.success) {
        if (res.token) {
          localStorage.setItem("jwt", res.token);
        }
        sessionStorage.setItem(ADMIN_SESSION_KEY, "true");
        setIsAdmin(true);
        return { success: true };
      }
      return { success: false, message: "Invalid credentials" };
    } catch (err: any) {
      return { success: false, message: err.message || "Invalid credentials" };
    }
  };

  const logout = () => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    setIsAdmin(false);
    void fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
  };

  return { isAdmin, isPending: adminLoginMutation.isPending, login, logout };
}

// ─── Custom Hook: GQL Data ────────────────────────────────────────
function useGQL<T>(query: string, variables?: Record<string, unknown>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stringifiedVariables = JSON.stringify(variables);
  const memoizedVariables = useMemo(() => {
    return stringifiedVariables ? JSON.parse(stringifiedVariables) : undefined;
  }, [stringifiedVariables]);

  const executeFetch = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await gqlFetch<T>(query, memoizedVariables);
      setData(result);
    } catch (e: any) {
      if (e instanceof Error) setError(e.message);
      else setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [query, memoizedVariables]);

  useEffect(() => {
    let ignore = false;
    async function doFetch() {
      try {
        setLoading(true);
        setError(null);
        const result = await gqlFetch<T>(query, memoizedVariables);
        if (!ignore) setData(result);
      } catch (e: any) {
        if (!ignore) {
          if (e instanceof Error) setError(e.message);
          else setError(String(e));
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    doFetch();
    return () => { ignore = true; };
  }, [query, memoizedVariables]);

  return { data, loading, error, refetch: executeFetch };
}

// ─── UI: Glass Card ───────────────────────────────────────────────
const GlassCard = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & import("framer-motion").HTMLMotionProps<"div">>(
  ({ children, className = "", ...props }, ref) => (
    <motion.div
      ref={ref}
      variants={itemVariants}
      className={`bg-white/40 dark:bg-slate-900/50 backdrop-blur-2xl border border-white/70 dark:border-slate-700/60 rounded-[1.5rem] p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.1)] relative overflow-hidden group ${className}`}
      {...props}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-white/40 to-transparent dark:from-white/5 dark:to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none" />
      <div className="relative z-10">{children}</div>
    </motion.div>
  )
);
GlassCard.displayName = "GlassCard";

// ─── UI: Badge ────────────────────────────────────────────────────
const Badge = ({ children, color = "purple" }: { children: React.ReactNode; color?: string }) => {
  const colors: Record<string, string> = {
    purple: "bg-purple-500/10 text-purple-500 border-purple-500/20",
    green: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
    red: "bg-red-500/10 text-red-500 border-red-500/20",
    blue: "bg-blue-500/10 text-blue-500 border-blue-500/20",
    amber: "bg-amber-500/10 text-amber-500 border-amber-500/20",
    orange: "bg-orange-500/10 text-orange-500 border-orange-500/20",
    rose: "bg-rose-500/10 text-rose-500 border-rose-500/20",
  };
  return (
    <span className={`text-xs font-bold px-2 py-0.5 rounded-md border ${colors[color] ?? colors.purple}`}>
      {children}
    </span>
  );
};

// ─── UI: Stat Card ────────────────────────────────────────────────
function StatCard({ label, value, icon: Icon, color, sub }: {
  label: string; value: string | number; icon: any; color: string; sub?: string;
}) {
  return (
    <GlassCard className="relative overflow-hidden group hover:scale-[1.01] transition-transform duration-200">
      <div className={`absolute -top-4 -right-4 w-20 h-20 rounded-full opacity-10 ${color.replace("text-", "bg-")} blur-2xl`} />
      <div className="flex items-center justify-between mb-3">
        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">{label}</span>
        <div className={`p-1.5 rounded-lg ${color.replace("text-", "bg-")}/10`}>
          <Icon size={14} className={color} />
        </div>
      </div>
      <p className={`text-2xl font-bold tracking-tight ${color}`}>
        {typeof value === "number" ? value.toLocaleString() : value}
      </p>
      {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
    </GlassCard>
  );
}

// ─── UI: Skeleton ─────────────────────────────────────────────────
const Skel = ({ className = "" }: { className?: string }) => (
  <div className={`relative overflow-hidden bg-slate-200/50 dark:bg-slate-800/40 rounded-xl ${className}`}>
    <motion.div 
      animate={{ x: ["-100%", "200%"] }}
      transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
      className="absolute inset-0 bg-gradient-to-r from-transparent via-white/50 dark:via-white/10 to-transparent skew-x-12" 
    />
  </div>
);

const TableSkeleton = () => (
  <GlassCard>
    <div className="flex items-center justify-between mb-6">
      <Skel className="h-6 w-32 rounded-lg" />
      <Skel className="h-10 w-64 rounded-xl" />
    </div>
    <div className="space-y-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <Skel key={i} className="h-14 w-full rounded-xl" />
      ))}
    </div>
  </GlassCard>
);

// ─── UI: Empty State ──────────────────────────────────────────────
const EmptyState = ({ icon: Icon, message }: { icon: any; message: string }) => (
  <motion.div variants={itemVariants} className="flex flex-col items-center justify-center py-20 text-center">
    <motion.div 
      animate={{ y: [0, -8, 0] }} 
      transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      className="w-20 h-20 rounded-3xl bg-gradient-to-br from-slate-100 to-slate-50 dark:from-slate-800 dark:to-slate-800/50 border border-white dark:border-slate-700 flex items-center justify-center mb-6 shadow-xl shadow-slate-200/50 dark:shadow-none"
    >
      <Icon className="w-10 h-10 text-slate-400" />
    </motion.div>
    <p className="text-sm font-medium text-slate-500 max-w-xs leading-relaxed">{message}</p>
  </motion.div>
);

// ─── UI: Error State ──────────────────────────────────────────────
const ErrorState = ({ error, onRetry }: { error: string; onRetry?: () => void }) => (
  <motion.div variants={itemVariants} className="flex flex-col items-center justify-center py-16 text-center gap-4">
    <motion.div 
      animate={{ y: [0, -6, 0] }} 
      transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
      className="w-16 h-16 rounded-[1.25rem] bg-red-500/10 border border-red-500/20 flex items-center justify-center shadow-lg shadow-red-500/10"
    >
      <ShieldAlert className="w-8 h-8 text-red-400" />
    </motion.div>
    <p className="text-sm font-medium text-slate-500 max-w-xs leading-relaxed">{error}</p>
    {onRetry && (
      <button
        onClick={onRetry}
        className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:scale-105 active:scale-95 transition-all shadow-sm"
      >
        <RefreshCw size={13} /> Retry Connection
      </button>
    )}
  </motion.div>
);

// ─── Admin Error State ────────────────────────────────────────────
const AdminErrorState = ({ error }: { error: any }) => {
  const utils = trpc.useUtils();
  const makeMeAdminMut = trpc.admin.makeMeAdmin.useMutation({
    onSuccess: () => {
      toast.success("You are now an Admin! Refreshing...");
      utils.admin.invalidate();
      setTimeout(() => window.location.reload(), 1000);
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <div className="flex flex-col items-center justify-center p-12 text-center max-w-md mx-auto">
      <div className="text-red-400 mb-4"><ShieldAlert className="w-12 h-12" /></div>
      <h2 className="text-xl font-bold text-slate-800 dark:text-white mb-2">Access Denied</h2>
      <p className="text-slate-500 dark:text-slate-400 text-sm mb-6">
        {((error as Error)?.message || (error as { message?: string })?.message) || "You do not have the required database admin role."}
      </p>
      <button
        type="button"
        onClick={() => {
          sessionStorage.removeItem(ADMIN_SESSION_KEY);
          void fetch("/api/auth/logout", { method: "POST", credentials: "include" })
            .catch(() => {})
            .finally(() => window.location.reload());
        }}
        className="px-4 py-2 mb-3 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer w-full"
      >
        <LogOut className="w-4 h-4" />
        Back to Admin Login
      </button>
      {import.meta.env.DEV && (
        <button
          onClick={() => makeMeAdminMut.mutate()}
          disabled={makeMeAdminMut.isPending}
          className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer w-full"
        >
          {makeMeAdminMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crown className="w-4 h-4" />}
          Developer Bypass: Make Me Admin
        </button>
      )}
    </div>
  );
};

// ─── Sidebar ──────────────────────────────────────────────────────
const sidebarItems = [
  { id: "dashboard", label: "Overview", icon: LayoutDashboard, color: "text-purple-500" },
  { id: "students", label: "Students", icon: Users, color: "text-blue-500" },
  { id: "posts", label: "Forum", icon: MessageSquare, color: "text-indigo-500" },
  { id: "matches", label: "Matches", icon: Swords, color: "text-rose-500" },
  { id: "transit", label: "Transit", icon: Car, color: "text-emerald-500" },
  { id: "listings", label: "Habitat", icon: Home, color: "text-amber-500" },
  { id: "eats", label: "Eats", icon: UtensilsCrossed, color: "text-orange-500" },
  { id: "squads", label: "Squads", icon: Briefcase, color: "text-cyan-500" },
];

function Sidebar({ active, onSelect, collapsed, onToggle }: {
  active: string; onSelect: (id: string) => void; collapsed: boolean; onToggle: () => void;
}) {
  return (
    <motion.aside
      animate={{ width: collapsed ? 64 : 220 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="fixed left-0 top-0 bottom-0 z-40 flex flex-col bg-white/50 dark:bg-slate-950/80 backdrop-blur-xl border-r border-white/40 dark:border-slate-800/60 overflow-hidden"
    >
      <div className="h-14 flex items-center px-4 border-b border-slate-100/50 dark:border-slate-800/50 shrink-0">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center shrink-0 shadow-md shadow-purple-500/30">
          <Shield size={14} className="text-white" />
        </div>
        {!collapsed && (
          <span className="ml-2.5 font-bold text-sm text-slate-800 dark:text-white whitespace-nowrap">
            Admin Panel
          </span>
        )}
      </div>

      <nav className="flex-1 py-4 px-2 flex flex-col gap-0.5 overflow-y-auto">
        {sidebarItems.map((item) => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              title={collapsed ? item.label : undefined}
              className={`flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer w-full ${isActive
                  ? "bg-purple-500/10 dark:bg-purple-500/15 text-purple-600 dark:text-purple-400"
                  : "text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
            >
              <item.icon size={16} className={isActive ? item.color : ""} />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="p-2 border-t border-slate-100/50 dark:border-slate-800/50 shrink-0">
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-center p-2 rounded-xl text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
        >
          {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
        </button>
      </div>
    </motion.aside>
  );
}

// ─── Login Screen ─────────────────────────────────────────────────
function AdminLogin({ onLogin, isPending }: { onLogin: (u: string, p: string) => Promise<{ success: boolean; message?: string }>; isPending: boolean }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [shaking, setShaking] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    const res = await onLogin(username, password);
    if (!res.success) {
      setError(res.message || "Invalid credentials");
      setShaking(true);
      setTimeout(() => setShaking(false), 500);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center relative overflow-hidden bg-slate-50 dark:bg-slate-950">
      <div className="absolute top-1/4 left-1/3 w-96 h-96 bg-purple-500/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/3 w-80 h-80 bg-cyan-500/8 rounded-full blur-[100px] pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0, x: shaking ? [-8, 8, -8, 8, 0] : 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-sm px-4 relative z-10"
      >
        <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 rounded-2xl p-8 shadow-xl">
          <div className="flex flex-col items-center mb-8">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-purple-500/30 mb-4">
              <Shield size={22} className="text-white" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Admin Access</h2>
            <p className="text-xs text-slate-500 mt-1 text-center">Restricted — authorized personnel only</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-username" className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1.5">Username</label>
              <input
                id="admin-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => { setUsername(e.target.value); setError(""); }}
                disabled={isPending}
                className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/60 transition-colors disabled:opacity-50"
                placeholder="Enter username"
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1.5">Password</label>
              <div className="relative">
                <input
                  id="admin-password"
                  name="password"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(""); }}
                  disabled={isPending}
                  className="w-full text-sm rounded-xl px-3 py-2.5 pr-10 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/60 transition-colors disabled:opacity-50"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  disabled={isPending}
                  aria-label={showPw ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors disabled:opacity-50"
                >
                  {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <AnimatePresence>
              {error && (
                <motion.p
                  role="alert"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-500 text-center font-medium leading-snug"
                >
                  {error}
                </motion.p>
              )}
            </AnimatePresence>

            <button
              type="submit"
              disabled={isPending}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-semibold shadow-md hover:shadow-lg hover:shadow-purple-500/25 hover:scale-[1.02] active:scale-[0.98] transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer mt-2 disabled:opacity-50"
            >
              {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock size={13} />}
              {isPending ? "Authenticating..." : "Authenticate"}
            </button>
          </form>
        </div>
      </motion.div>
    </div>
  );
}

// ─── Tab: Dashboard ───────────────────────────────────────────────
function DashboardTab() {
  const { data: localStats, isLoading: localLoading, isError: localError, error: localErr } =
    trpc.admin.getLocalStats.useQuery(undefined, { refetchOnWindowFocus: false });

  const { data: gqlStats, loading: gqlLoading, error: gqlError, refetch: gqlRefetch } =
    useGQL<PlatformStatsResponse>(PLATFORM_STATS_QUERY);

  const { data: recentXp, loading: xpLoading } =
    useGQL<RecentXPResponse>(RECENT_XP_QUERY, { limit: 8 });

  const { data: topStudents, loading: topLoading } =
    useGQL<TopStudentsResponse>(TOP_STUDENTS_QUERY);

  const formatXP = (xp: number) => {
    if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(1)}M`;
    if (xp >= 1_000) return `${(xp / 1_000).toFixed(0)}k`;
    return String(xp);
  };

  const pieData = useMemo(() => {
    if (!localStats) return [];
    return [
      { name: "Posts", value: localStats.metrics.totalPosts.value, color: "#a855f7" },
      { name: "Rides", value: localStats.metrics.totalRides.value, color: "#10b981" },
      { name: "Matches", value: localStats.metrics.totalMatches.value, color: "#f43f5e" },
      { name: "Eats", value: localStats.metrics.totalEatsSessions.value, color: "#f97316" },
      { name: "Listings", value: localStats.metrics.totalListings.value, color: "#f59e0b" },
    ].filter((d) => d.value > 0);
  }, [localStats]);

  if (localLoading || gqlLoading) {
    return (
      <motion.div variants={containerVariants} initial="hidden" animate="show" className="space-y-5">
        <motion.div variants={containerVariants} className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <GlassCard key={i}><Skel className="h-16 w-full" /></GlassCard>
          ))}
        </motion.div>
        <motion.div variants={containerVariants} className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <GlassCard className="lg:col-span-2"><Skel className="h-64 w-full" /></GlassCard>
          <GlassCard><Skel className="h-64 w-full" /></GlassCard>
        </motion.div>
      </motion.div>
    );
  }

  if (localError) return <AdminErrorState error={localErr} />;

  const totalUsers = gqlStats?.user_aggregate?.aggregate?.count ?? 0;
  const totalXP = gqlStats?.transaction_aggregate?.aggregate?.sum?.amount ?? 0;
  const totalGroups = gqlStats?.group_aggregate?.aggregate?.count ?? 0;
  const totalProgress = gqlStats?.progress_aggregate?.aggregate?.count ?? 0;

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="show" className="space-y-5">
      <div>
        <div className="flex items-center gap-2 mb-3">
          <div className="w-1 h-4 rounded bg-blue-500" />
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Platform Stats (Zone01)</span>
          {gqlError && (
            <span className="text-xs text-red-400 flex items-center gap-1">
              <X size={10} /> GraphQL unreachable
            </span>
          )}
          <button onClick={gqlRefetch} className="ml-auto text-slate-400 hover:text-slate-600 transition-colors">
            <RefreshCw size={13} />
          </button>
        </div>
        <motion.div variants={containerVariants} className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard label="Total Students" value={totalUsers} icon={Users} color="text-blue-500" sub="registered on platform" />
          <StatCard label="Total XP Earned" value={formatXP(totalXP)} icon={Award} color="text-purple-500" sub="across all students" />
          <StatCard label="Groups" value={totalGroups} icon={BookOpen} color="text-indigo-500" sub="active cohorts" />
          <StatCard label="Progress Records" value={totalProgress} icon={BarChart2} color="text-emerald-500" sub="exercises attempted" />
        </motion.div>
      </div>

      <div>
        <div className="flex items-center gap-2 mb-3">
          <div className="w-1 h-4 rounded bg-purple-500" />
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Nexus App Activity</span>
        </div>
        <motion.div variants={containerVariants} className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <StatCard label="Forum Posts" value={localStats?.metrics.totalPosts.value ?? 0} icon={MessageSquare} color="text-purple-500" />
          <StatCard label="Rides" value={localStats?.metrics.totalRides.value ?? 0} icon={Car} color="text-emerald-500" />
          <StatCard label="Listings" value={localStats?.metrics.totalListings.value ?? 0} icon={Home} color="text-amber-500" />
          <StatCard label="Matches" value={localStats?.metrics.totalMatches.value ?? 0} icon={Swords} color="text-rose-500" />
          <StatCard label="Eats" value={localStats?.metrics.totalEatsSessions.value ?? 0} icon={UtensilsCrossed} color="text-orange-500" />
        </motion.div>
      </div>

      <motion.div variants={containerVariants} className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <GlassCard className="lg:col-span-2">
          <div className="flex items-center gap-2 mb-5">
            <Activity size={15} className="text-purple-500" />
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">App Activity — Last 7 Days</span>
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={localStats?.chartData ?? []} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.1)" />
              <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#94a3b8" }} dy={8} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: "#94a3b8" }} />
              <Tooltip
                cursor={{ fill: "rgba(148,163,184,0.05)" }}
                contentStyle={{ backgroundColor: "rgba(15,23,42,0.6)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "12px", fontSize: "12px", boxShadow: "0 8px 32px rgba(0,0,0,0.1)" }}
                itemStyle={{ color: "#fff", fontWeight: 600 }}
              />
              <Bar dataKey="posts" name="Posts" fill="#a855f7" radius={[4, 4, 0, 0]} maxBarSize={32} />
              <Bar dataKey="rides" name="Rides" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={32} />
              <Bar dataKey="matches" name="Matches" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </GlassCard>

        <GlassCard>
          <div className="flex items-center gap-2 mb-5">
            <Zap size={15} className="text-amber-500" />
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Content Distribution</span>
          </div>
          {pieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={240}>
              <PieChart>
                <Pie data={pieData} cx="50%" cy="45%" innerRadius={55} outerRadius={80} paddingAngle={3} dataKey="value">
                  {pieData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: "rgba(15,23,42,0.6)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "12px", fontSize: "12px", boxShadow: "0 8px 32px rgba(0,0,0,0.1)" }} itemStyle={{ color: "#fff", fontWeight: 600 }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: "11px" }} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState icon={BarChart2} message="No app activity yet" />
          )}
        </GlassCard>
      </motion.div>

      <motion.div variants={containerVariants} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard>
          <div className="flex items-center gap-2 mb-4">
            <Star size={15} className="text-purple-500" />
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Recent XP (Platform)</span>
          </div>
          {xpLoading ? (
            <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skel key={i} className="h-10 w-full" />)}</div>
          ) : recentXp?.transaction && recentXp.transaction.length > 0 ? (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {recentXp.transaction.map((tx: GQLTransaction) => (
                <div key={tx.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-700/30">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {tx.user?.login ?? `User #${tx.userId}`}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate max-w-[160px]">{tx.path}</p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <Badge color="purple">+{tx.amount.toLocaleString()} XP</Badge>
                    <span className="text-[10px] text-slate-400">
                      {new Date(tx.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <ErrorState error={gqlError ?? "Could not load XP data"} onRetry={gqlRefetch} />
          )}
        </GlassCard>

        <GlassCard>
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp size={15} className="text-emerald-500" />
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Top Students by XP</span>
          </div>
          {topLoading ? (
            <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skel key={i} className="h-10 w-full" />)}</div>
          ) : topStudents?.user && topStudents.user.length > 0 ? (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {topStudents.user.map((u, idx) => {
                const xp = u.transactions_aggregate?.aggregate?.sum?.amount ?? 0;
                const medals = ["🥇", "🥈", "🥉"];
                return (
                  <div key={u.id} className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-700/30">
                    <span className="text-base w-5 text-center shrink-0">{medals[idx] ?? `${idx + 1}`}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{u.login}</p>
                      <p className="text-[10px] text-slate-400 truncate">{u.email}</p>
                    </div>
                    <Badge color="purple">{formatXP(xp)} XP</Badge>
                  </div>
                );
              })}
            </div>
          ) : (
            <ErrorState error={gqlError ?? "Could not load student data"} />
          )}
        </GlassCard>
      </motion.div>

      <GlassCard>
        <div className="flex items-center gap-2 mb-4">
          <Activity size={15} className="text-slate-500" />
          <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Recent App Activity</span>
        </div>
        {localStats?.recentActivityFeed && localStats.recentActivityFeed.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {localStats.recentActivityFeed.map((act: { type: string; title: string; createdAt: string | number | Date }, i: number) => (
              <div key={i} className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-700/30">
                <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 shrink-0">
                  {act.type === "post" && <MessageSquare size={13} className="text-purple-500" />}
                  {act.type === "transit" && <Car size={13} className="text-emerald-500" />}
                  {act.type === "listing" && <Home size={13} className="text-amber-500" />}
                  {act.type === "match" && <Swords size={13} className="text-rose-500" />}
                  {act.type === "eats" && <UtensilsCrossed size={13} className="text-orange-500" />}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{act.title}</p>
                  <p className="text-[10px] text-slate-400">{new Date(act.createdAt).toLocaleString()}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={Activity} message="No recent activity" />
        )}
      </GlassCard>
    </motion.div>
  );
}

// ─── Tab: Students (tRPC) ─────────────────────────────────────────
function StudentsTab() {
  return (
    <CRUDTab
      label="Students"
      icon={Users}
      color="text-blue-500"
      query={trpc.admin.getAllUsers.useQuery}
      deleteMutation={trpc.admin.deleteUser.useMutation}
      mutateArgBuilder={(id) => ({ userId: id })}
      searchPlaceholder="Search by login or email..."
      emptyMessage="No students found matching your search."
      columns={[
        { 
          key: "login", 
          label: "Student", 
          render: (r: { login: string }) => (
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xs font-bold shrink-0 shadow-sm">
                {r.login?.[0]?.toUpperCase() ?? "?"}
              </div>
              <span className="font-semibold text-slate-800 dark:text-slate-200 text-xs truncate max-w-[140px] block">{r.login}</span>
            </div>
          ) 
        },
        { key: "email", label: "Email", render: (r: { email: string | null }) => <span className="text-slate-500 dark:text-slate-400 text-xs truncate max-w-[180px] block">{r.email ?? "—"}</span> },
        { key: "createdAt", label: "Joined", render: (r: { createdAt: string | Date }) => <span className="text-slate-500 dark:text-slate-400 text-xs">{new Date(r.createdAt).toLocaleDateString()}</span> },
      ]}
    />
  );
}

// ─── Reusable CRUD Tab ────────────────────────────────────────────
interface CRUDTabConfig {
  label: string;
  icon: any;
  color: string;
  query: any;
  deleteMutation: any;
  mutateArgBuilder: (id: number) => unknown;
  columns: Array<{ key: string; label: string; render?: (row: any) => React.ReactNode }>;
  searchPlaceholder: string;
  emptyMessage: string;
}

function CRUDTab<T extends { id: number }>({
  label, icon: Icon, color, query, deleteMutation, mutateArgBuilder,
  columns, searchPlaceholder, emptyMessage,
}: CRUDTabConfig) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const LIMIT = 50;

  useEffect(() => {
    const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const utils = trpc.useUtils();
  const useQueryHook = query as (input: { page: number; limit: number; search?: string }, opts?: { refetchOnWindowFocus?: boolean }) => { data: T[] | undefined; isLoading: boolean; isError: boolean; error: { message: string } | null };
  const useDeleteMutHook = deleteMutation as (opts: { onSuccess: () => void; onError: (err: Error) => void }) => { mutate: (args: any) => void; isPending: boolean };

  const { data, isLoading, isError, error } = useQueryHook(
    useMemo(() => ({ page, limit: LIMIT, search: debouncedSearch || undefined }), [page, debouncedSearch]),
    { refetchOnWindowFocus: false }
  );

  const deleteMut = useDeleteMutHook({
    onSuccess: () => { toast.success(`${label.slice(0, -1)} deleted`); utils.admin.invalidate(); },
    onError: (err: Error) => toast.error(err.message),
  });

  const rows = Array.isArray(data) ? data : [];

  if (isLoading) return <TableSkeleton />;
  if (isError) return <AdminErrorState error={error} />;

  return (
    <div className="space-y-4">
      <GlassCard>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Icon size={15} className={color} />
            <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
              {label}
              <span className="ml-2 text-xs font-normal text-slate-500">(page {page})</span>
            </span>
          </div>
          <div className="relative w-full sm:w-64">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full text-sm rounded-xl pl-9 pr-9 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors"
            />
            {search && (
              <button onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </GlassCard>

      {rows.length === 0 ? (
        <GlassCard><EmptyState icon={Icon} message={emptyMessage} /></GlassCard>
      ) : (
        <GlassCard className="overflow-hidden p-0">
          <div className="overflow-x-auto max-h-[600px] custom-scrollbar">
            <table className="w-full text-sm relative">
              <thead className="bg-slate-50/90 dark:bg-slate-900/90 backdrop-blur-md sticky top-0 z-10 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-widest border-b border-slate-200/60 dark:border-slate-800">
                  {columns.map((col) => (
                    <th key={col.key} className="py-4 px-5 whitespace-nowrap">{col.label}</th>
                  ))}
                  <th className="py-4 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <motion.tbody variants={containerVariants} initial="hidden" animate="show" className="divide-y divide-slate-100 dark:divide-slate-800/50">
                {rows.map((row: T) => (
                  <motion.tr variants={itemVariants} key={row.id} className="hover:bg-purple-50/50 dark:hover:bg-slate-800/40 transition-colors group">
                    {columns.map((col) => (
                      <td key={col.key} className="py-3 px-5 text-xs">
                        {col.render ? col.render(row) : (
                          <span className="text-slate-600 dark:text-slate-300 max-w-[180px] truncate block font-medium group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                            {/* @ts-expect-error dynamic access */}
                            {row[col.key] ?? "—"}
                          </span>
                        )}
                      </td>
                    ))}
                    <td className="py-3 px-5 text-right">
                      <button
                        onClick={() => {
                          if (confirm(`Delete this ${label.slice(0, -1).toLowerCase()}?`)) {
                            deleteMut.mutate(mutateArgBuilder(row.id));
                          }
                        }}
                        disabled={deleteMut.isPending}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all disabled:opacity-50 cursor-pointer hover:scale-110 active:scale-90"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </motion.tr>
                ))}
              </motion.tbody>
            </table>
          </div>

          <div className="flex items-center justify-between px-5 py-3 border-t border-slate-100 dark:border-slate-800/50 bg-slate-50/50 dark:bg-slate-900/50">
            <span className="text-xs text-slate-500 font-medium">{rows.length} records shown</span>
            <div className="flex items-center gap-1">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors border border-slate-200 dark:border-slate-700 shadow-sm"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="text-xs text-slate-500 px-3 font-medium">Page {page}</span>
              <button
                disabled={rows.length < LIMIT}
                onClick={() => setPage((p) => p + 1)}
                className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors border border-slate-200 dark:border-slate-700 shadow-sm"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </GlassCard>
      )}
    </div>
  );
}

// ─── Tab: Squads (tRPC) ───────────────────────────────────────────
function SquadsTab() {
  return (
    <CRUDTab
      label="Squads"
      icon={Briefcase}
      color="text-cyan-500"
      query={trpc.admin.getAllSquads.useQuery}
      deleteMutation={trpc.admin.deleteSquad.useMutation}
      mutateArgBuilder={(id) => ({ squadId: id })}
      searchPlaceholder="Search by project name or author..."
      emptyMessage="No squad posts found."
      columns={[
        { key: "projectName", label: "Project", render: (r: { projectName: string }) => <span className="font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate block">{r.projectName}</span> },
        { key: "login", label: "Author" },
        { key: "members", label: "Members", render: (r: { currentMembers: number; maxMembers: number }) => <Badge color="cyan">{r.currentMembers} / {r.maxMembers}</Badge> },
        { key: "status", label: "Status", render: (r: { status: string }) => <Badge color={r.status === "open" ? "green" : "red"}>{r.status}</Badge> },
        { key: "createdAt", label: "Date", render: (r: { createdAt: string }) => new Date(r.createdAt).toLocaleDateString() },
      ]}
    />
  );
}

// ─── Main Admin Page ──────────────────────────────────────────────
export default function Admin() {
  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { isAdmin, isPending, login, logout } = useAdminAuth();
  const [activeTab, setActiveTab] = useState("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  if (isDemo) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
        <GlassCard className="text-center max-w-sm">
          <ShieldAlert className="w-12 h-12 text-slate-400 mx-auto mb-4" />
          <h2 className="text-lg font-bold text-slate-800 dark:text-white mb-2">Restricted Area</h2>
          <p className="text-sm text-slate-500">Admin panel is completely disabled during Demo Mode.</p>
        </GlassCard>
      </div>
    );
  }

  if (!isAdmin) return <AdminLogin onLogin={login} isPending={isPending} />;

  const sidebarW = sidebarCollapsed ? 64 : 220;
  const activeLabel = sidebarItems.find((i) => i.id === activeTab)?.label ?? "Dashboard";

  const renderTab = () => {
    switch (activeTab) {
      case "dashboard": return <DashboardTab />;
      case "students": return <StudentsTab />;
      case "squads": return <SquadsTab />;
      case "posts":
        return (
          <CRUDTab
            label="Posts"
            icon={MessageSquare}
            color="text-purple-500"
            query={trpc.admin.getAllPosts.useQuery}
            deleteMutation={trpc.admin.deletePost.useMutation}
            mutateArgBuilder={(id) => ({ postId: id })}
            searchPlaceholder="Search posts..."
            emptyMessage="No forum posts yet."
            columns={[
              { key: "title", label: "Title", render: (r: { title: string }) => <span className="font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate block">{r.title}</span> },
              { key: "login", label: "Author" },
              { key: "type", label: "Type", render: (r: { type: string }) => <Badge color="purple">{r.type}</Badge> },
              { key: "createdAt", label: "Date", render: (r: { createdAt: string }) => new Date(r.createdAt).toLocaleDateString() },
            ]}
          />
        );
      case "matches":
        return (
          <CRUDTab
            label="Matches"
            icon={Swords}
            color="text-rose-500"
            query={trpc.admin.getAllMatches.useQuery}
            deleteMutation={trpc.admin.deleteMatch.useMutation}
            mutateArgBuilder={(id) => ({ matchId: id })}
            searchPlaceholder="Search matches..."
            emptyMessage="No arena matches yet."
            columns={[
              { key: "location", label: "Location", render: (r: { location: string }) => <span className="font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate block">{r.location}</span> },
              { key: "login", label: "Creator" },
              { key: "matchType", label: "Type", render: (r: { matchType: string }) => <Badge color="rose">{r.matchType}</Badge> },
              { key: "createdAt", label: "Date", render: (r: { createdAt: string }) => new Date(r.createdAt).toLocaleDateString() },
            ]}
          />
        );
      case "transit":
        return (
          <CRUDTab
            label="Rides"
            icon={Car}
            color="text-emerald-500"
            query={trpc.admin.getAllRides.useQuery}
            deleteMutation={trpc.admin.deleteRide.useMutation}
            mutateArgBuilder={(id) => ({ rideId: id })}
            searchPlaceholder="Search rides..."
            emptyMessage="No transit rides yet."
            columns={[
              { key: "route", label: "Route", render: (r: { fromLocation: string; toLocation: string }) => <span className="font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate block">{r.fromLocation} → {r.toLocation}</span> },
              { key: "login", label: "Driver" },
              { key: "direction", label: "Direction", render: (r: { direction: string }) => <Badge color="green">{r.direction}</Badge> },
              { key: "createdAt", label: "Date", render: (r: { createdAt: string }) => new Date(r.createdAt).toLocaleDateString() },
            ]}
          />
        );
      case "listings":
        return (
          <CRUDTab
            label="Listings"
            icon={Home}
            color="text-amber-500"
            query={trpc.admin.getAllListings.useQuery}
            deleteMutation={trpc.admin.deleteListing.useMutation}
            mutateArgBuilder={(id) => ({ listingId: id })}
            searchPlaceholder="Search listings..."
            emptyMessage="No habitat listings yet."
            columns={[
              { key: "title", label: "Title", render: (r: { title: string }) => <span className="font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate block">{r.title}</span> },
              { key: "login", label: "Host" },
              { key: "price", label: "Price", render: (r: { price: number }) => <Badge color="amber">{r.price} DH</Badge> },
              { key: "status", label: "Status", render: (r: { status: string }) => <Badge color="amber">{r.status}</Badge> },
              { key: "createdAt", label: "Date", render: (r: { createdAt: string }) => new Date(r.createdAt).toLocaleDateString() },
            ]}
          /> 
        );
      case "eats":
        return (
          <CRUDTab
            label="Sessions"
            icon={UtensilsCrossed}
            color="text-orange-500"
            query={trpc.admin.getAllEatsSessions.useQuery}
            deleteMutation={trpc.admin.deleteEatsSession.useMutation}
            mutateArgBuilder={(id) => ({ sessionId: id })}
            searchPlaceholder="Search sessions..."
            emptyMessage="No eats sessions yet."
            columns={[
              { key: "restaurantName", label: "Restaurant", render: (r: { restaurantName: string }) => <span className="font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate block">{r.restaurantName}</span> },
              { key: "login", label: "Host" },
              { key: "status", label: "Status", render: (r: { status: string }) => <Badge color="orange">{r.status}</Badge> },
              { key: "createdAt", label: "Date", render: (r: { createdAt: string }) => new Date(r.createdAt).toLocaleDateString() },
            ]}
          />
        );
      default:
        return <DashboardTab />;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 font-sans selection:bg-purple-500/30">
      <Sidebar
        active={activeTab}
        onSelect={setActiveTab}
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
      />

      <motion.div
        animate={{ marginLeft: sidebarW }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="min-h-screen flex flex-col"
      >
        <header className="h-[60px] flex items-center justify-between px-6 border-b border-slate-200/60 dark:border-slate-800/60 bg-white/70 dark:bg-slate-950/70 backdrop-blur-2xl sticky top-0 z-30 shadow-sm">
          <div>
            <h1 className="text-[15px] font-extrabold text-slate-900 dark:text-white tracking-tight">{activeLabel}</h1>
            <p className="text-[10px] font-medium text-slate-500 uppercase tracking-widest">Nexus-Zone Admin Center</p>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={`https://${PLATFORM_DOMAIN}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold text-blue-500 bg-blue-500/10 hover:bg-blue-500/20 transition-colors border border-blue-500/20 shadow-sm hover:scale-105 active:scale-95"
            >
              <ExternalLink size={12} /> Zone01 Platform
            </a>
            <button
              onClick={logout}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold text-red-500 hover:bg-red-500/10 transition-colors border border-transparent hover:border-red-500/20 shadow-sm hover:scale-105 active:scale-95"
            >
              <LogOut size={12} /> Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-[1400px] w-full mx-auto relative">
          <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-purple-500/5 rounded-full blur-[120px] pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-blue-500/5 rounded-full blur-[120px] pointer-events-none" />
          
          <div className="relative z-10">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 15, filter: "blur(8px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: -15, filter: "blur(8px)" }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              >
                {renderTab()}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </motion.div>
    </div>
  );
}
