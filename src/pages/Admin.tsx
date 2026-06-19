import React, { useState, useEffect, useCallback, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import {
  LayoutDashboard, FileText, Shield, Lock, Eye, EyeOff,
  Activity, Zap, Search, Trash2,
  ChevronLeft, ChevronRight, LogOut, Crown,
  MessageSquare, Car, Home, Swords, UtensilsCrossed, Loader2, ShieldAlert, TrendingUp,
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";

const ADMIN_SESSION_KEY = "Nexus_admin_auth";

// ─── Admin Auth Hook ──────────────────────────────────────────────
function useAdminAuth() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    setIsAdmin(sessionStorage.getItem(ADMIN_SESSION_KEY) === "true");
  }, []);

  const login = (user: string, pass: string): boolean => {
    if (user === process.env.NEXT_PUBLIC_ADMIN_USERNAME && pass === process.env.NEXT_PUBLIC_ADMIN_PASSWORD) {
      sessionStorage.setItem(ADMIN_SESSION_KEY, "true");
      setIsAdmin(true);
      return true;
    }
    return false;
  };
  const logout = () => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    setIsAdmin(false);
  };
  return { isAdmin, login, logout };
}

// ─── Glass Card ───────────────────────────────────────────────────
const GlassCard = ({ children, className = "", ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={`bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 rounded-3xl p-6 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl ${className}`} {...props}>
    {children}
  </div>
);

// ─── Sidebar ──────────────────────────────────────────────────────
const sidebarItems = [
  { id: "dashboard", label: "Overview", icon: LayoutDashboard },
  { id: "posts", label: "Forum Management", icon: FileText },
  { id: "matches", label: "Matches", icon: Swords },
  { id: "transit", label: "Transit", icon: Car },
  { id: "listings", label: "Listings", icon: Home },
  { id: "eats", label: "Eats Sessions", icon: UtensilsCrossed },
];

function Sidebar({ active, onSelect, collapsed, onToggle }: {
  active: string; onSelect: (id: string) => void; collapsed: boolean; onToggle: () => void;
}) {
  return (
    <motion.aside
      animate={{ width: collapsed ? 72 : 240 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="fixed left-0 top-16 bottom-0 z-40 flex flex-col bg-white/30 dark:bg-slate-900/60 backdrop-blur-xl border-r border-white/40 dark:border-slate-700/40"
    >
      <div className="flex-1 py-6 flex flex-col gap-1 px-3">
        {sidebarItems.map((item) => {
          const isActive = active === item.id;
          return (
            <button key={item.id} onClick={() => onSelect(item.id)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 cursor-pointer ${isActive ? "bg-purple-500/15 text-purple-600 dark:text-purple-400 shadow-sm" : "text-slate-600 dark:text-slate-400 hover:bg-slate-500/10"
                }`}>
              <item.icon size={18} className={isActive ? "text-purple-500" : ""} />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </div>
      <div className="p-3 border-t border-white/30 dark:border-slate-700/30">
        <button onClick={onToggle} className="w-full flex items-center justify-center p-2 rounded-xl text-slate-500 hover:bg-slate-500/10 transition-colors cursor-pointer">
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>
    </motion.aside>
  );
}

// ─── Skeletons ──────────────────────────────────────────────────────
const StatCardSkeleton = () => (
  <GlassCard className="relative overflow-hidden group h-24">
    <div className="flex items-center justify-between mb-2">
      <div className="h-3 w-16 bg-slate-200 dark:bg-slate-700/50 rounded animate-pulse" />
      <div className="h-4 w-4 bg-slate-200 dark:bg-slate-700/50 rounded-full animate-pulse" />
    </div>
    <div className="h-8 w-24 bg-slate-200 dark:bg-slate-700/50 rounded animate-pulse mt-1" />
  </GlassCard>
);

const TableSkeleton = () => (
  <GlassCard>
    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
      <div className="h-5 w-32 bg-slate-200 dark:bg-slate-700/50 rounded animate-pulse" />
      <div className="h-9 w-full sm:w-64 bg-slate-200 dark:bg-slate-700/50 rounded-xl animate-pulse" />
    </div>
    <div className="w-full space-y-3">
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-12 w-full bg-slate-100/50 dark:bg-slate-800/30 rounded-lg animate-pulse" />
      ))}
    </div>
  </GlassCard>
);

// ─── Stat Card ────────────────────────────────────────────────────
function StatCard({ label, value, trend, icon: Icon, color }: { label: string; value: number | string; trend?: number; icon: any; color: string }) {
  return (
    <GlassCard className="relative overflow-hidden group">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">{label}</span>
        <Icon size={14} className={color} />
      </div>
      <p className={`text-2xl font-bold tracking-tight ${color}`}>{typeof value === "number" ? value.toLocaleString() : value}</p>
      {trend !== undefined && (
        <div className="mt-2 flex items-center gap-1 text-[10px] font-semibold text-emerald-500 bg-emerald-500/10 px-1.5 py-0.5 rounded-md w-fit">
          <TrendingUp size={10} /> +{trend} this week
        </div>
      )}
    </GlassCard>
  );
}

// ─── Login Screen ─────────────────────────────────────────────────
function AdminLogin({ onLogin }: { onLogin: (u: string, p: string) => boolean }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onLogin(username, password)) {
      setError("Invalid credentials");
      setShake(true);
      setTimeout(() => setShake(false), 500);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center relative overflow-hidden">
      <div className="absolute top-1/3 left-1/3 w-96 h-96 bg-purple-500/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-1/3 right-1/3 w-80 h-80 bg-cyan-500/10 rounded-full blur-[100px] pointer-events-none" />
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0, x: shake ? [0, -8, 8, -8, 8, 0] : 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-sm px-4 relative z-10"
      >
        <GlassCard className="relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-purple-500/5 to-transparent pointer-events-none" />
          <div className="relative z-10 flex flex-col items-center text-center mb-8">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-purple-500/30 mb-4">
              <Shield className="w-7 h-7 text-white" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">Admin Access</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Restricted area — authorized personnel only</p>
          </div>
          <form onSubmit={handleSubmit} className="relative z-10 space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 ml-1 mb-1.5 block">Username</label>
              <input type="text" value={username} onChange={(e) => { setUsername(e.target.value); setError(""); }}
                autoComplete="off"
                className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors" placeholder="Enter username" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 ml-1 mb-1.5 block">Password</label>
              <div className="relative">
                <input type={showPw ? "text" : "password"} value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }}
                  autoComplete="new-password"
                  className="w-full text-sm rounded-xl px-3 py-2.5 pr-10 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors" placeholder="••••••••" />
                <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <AnimatePresence>
              {error && <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-xs text-red-500 text-center font-medium">{error}</motion.p>}
            </AnimatePresence>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-semibold shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 hover:scale-[1.02] active:scale-[0.98] transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer">
              <Lock size={14} /> Authenticate
            </button>
          </form>
        </GlassCard>
      </motion.div>
    </div>
  );
}



// ─── Empty State ────────────────────────────────────────────────────
const EmptyState = ({ icon: Icon, message }: { icon: any, message: string }) => (
  <GlassCard className="flex flex-col items-center justify-center py-16 text-center border-dashed border-2">
    <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-4 shadow-inner">
      <Icon className="w-8 h-8 text-slate-400 dark:text-slate-500" />
    </div>
    <h3 className="text-lg font-bold text-slate-700 dark:text-slate-300 mb-1">No Data Found</h3>
    <p className="text-sm text-slate-500 max-w-sm mx-auto">{message}</p>
  </GlassCard>
);

// ─── Admin Error State ─────────────────────────────────────────────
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
        {error?.message || "You do not have the required database admin role to view this data."}
      </p>
      {import.meta.env.DEV && (
        <button
          onClick={() => makeMeAdminMut.mutate()}
          disabled={makeMeAdminMut.isPending}
          className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:shadow-lg hover:shadow-purple-500/25 text-white rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer w-full"
        >
          {makeMeAdminMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crown className="w-4 h-4" />}
          Developer Bypass: Make Me Admin
        </button>
      )}
    </div>
  );
};

// ─── Dashboard Tab (Real Stats) ───────────────────────────────────
function DashboardTab() {
  const { data: statsData, isLoading, isError, error } = trpc.admin.getLocalStats.useQuery(undefined, { refetchOnWindowFocus: false });

  if (isLoading || !statsData) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[1, 2, 3, 4, 5].map((i) => <StatCardSkeleton key={i} />)}
      </div>
    );
  }

  if (isError) return <AdminErrorState error={error} />;

  const { metrics, chartData, recentActivityFeed } = statsData;

  const getIconForType = (type: string) => {
    switch (type) {
      case 'post': return <MessageSquare size={14} className="text-purple-500" />;
      case 'transit': return <Car size={14} className="text-emerald-500" />;
      case 'listing': return <Home size={14} className="text-amber-500" />;
      case 'match': return <Swords size={14} className="text-rose-500" />;
      case 'eats': return <UtensilsCrossed size={14} className="text-orange-500" />;
      default: return <Activity size={14} className="text-slate-500" />;
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Top Row: Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <StatCard label="Forum Posts" value={metrics.totalPosts.value} trend={metrics.totalPosts.trend} icon={MessageSquare} color="text-purple-500" />
        <StatCard label="Rides" value={metrics.totalRides.value} trend={metrics.totalRides.trend} icon={Car} color="text-emerald-500" />
        <StatCard label="Listings" value={metrics.totalListings.value} trend={metrics.totalListings.trend} icon={Home} color="text-amber-500" />
        <StatCard label="Matches" value={metrics.totalMatches.value} trend={metrics.totalMatches.trend} icon={Swords} color="text-rose-500" />
        <StatCard label="Eats Sessions" value={metrics.totalEatsSessions.value} trend={metrics.totalEatsSessions.trend} icon={UtensilsCrossed} color="text-orange-500" />
      </div>

      {/* Middle Row: Chart & Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Chart (Spans 2 columns) */}
        <GlassCard className="lg:col-span-2">
          <div className="flex items-center gap-2 mb-6">
            <Activity size={16} className="text-purple-500" />
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 tracking-wider">Activity Overview (Last 7 Days)</h3>
          </div>
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(255,255,255,0.1)" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#94a3b8' }} dy={10} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#94a3b8' }} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.05)' }} contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.9)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', fontSize: '12px' }} />
                <Bar dataKey="posts" name="Posts" fill="#a855f7" radius={[4, 4, 0, 0]} maxBarSize={40} />
                <Bar dataKey="rides" name="Rides" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={40} />
                <Bar dataKey="matches" name="Matches" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </GlassCard>

        {/* Activity Feed (Spans 1 column) */}
        <GlassCard className="lg:col-span-1 flex flex-col">
          <div className="flex items-center gap-2 mb-6">
            <Zap size={16} className="text-amber-500" />
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 tracking-wider">Recent Activity</h3>
          </div>
          
          <div className="flex-1 flex flex-col gap-4 overflow-y-auto pr-2">
            {recentActivityFeed.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center py-8">
                <Activity className="w-8 h-8 text-slate-400 dark:text-slate-600 mb-2" />
                <p className="text-xs text-slate-500">No recent activity found.</p>
              </div>
            ) : (
              recentActivityFeed.map((activity: any, index: number) => (
                <div key={index} className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-700/30">
                  <div className="mt-0.5 p-1.5 rounded-lg bg-white dark:bg-slate-900 shadow-sm border border-slate-100 dark:border-slate-800">
                    {getIconForType(activity.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{activity.title}</p>
                    <p className="text-[10px] text-slate-500 mt-0.5">{new Date(activity.createdAt).toLocaleString()}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

// ─── Posts Tab (Real CRUD) ────────────────────────────────────────
const PostTableRow = React.memo(({ post, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{post.title}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{post.login}</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-500 border border-indigo-500/20">{post.type}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(post.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Post"
          onClick={() => onDelete(post.id, post.title)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function PostsTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: posts, isLoading, isError, error } = trpc.admin.getAllPosts.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deletePostMut = trpc.admin.deletePost.useMutation({
    onSuccess: () => { toast.success("Post deleted"); utils.admin.getAllPosts.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeletePost = useCallback((postId: number, title: string) => {
    if (confirm(`Delete post "${title}"?`)) {
      deletePostMut.mutate({ postId });
    }
  }, [deletePostMut]);

  if (isLoading) return <TableSkeleton />;

  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <FileText size={14} className="text-purple-500" /> Forum Posts (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search posts..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors" />
        </div>
      </div>

      {posts && posts.length === 0 ? (
        <EmptyState icon={FileText} message="No forum posts yet. Once users start posting, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Title</th>
                <th className="pb-3">Author</th>
                <th className="pb-3">Type</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(posts || []).map((post) => (
                <PostTableRow key={post.id} post={post} onDelete={handleDeletePost} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {posts && posts.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!posts || posts.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}

// ─── Matches Tab ──────────────────────────────────────────────────
const MatchTableRow = React.memo(({ match, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{match.location}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{match.login}</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-500 border border-rose-500/20">{match.matchType}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(match.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Match"
          onClick={() => onDelete(match.id, match.location)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function MatchesTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: matches, isLoading, isError, error } = trpc.admin.getAllMatches.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deleteMatchMut = trpc.admin.deleteMatch.useMutation({
    onSuccess: () => { toast.success("Match deleted"); utils.admin.getAllMatches.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeleteMatch = useCallback((matchId: number, location: string) => {
    if (confirm(`Delete match at "${location}"?`)) {
      deleteMatchMut.mutate({ matchId });
    }
  }, [deleteMatchMut]);

  if (isLoading) return <TableSkeleton />;

  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <Swords size={14} className="text-rose-500" /> Arena Matches (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search matches..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-rose-500/50 transition-colors" />
        </div>
      </div>

      {matches && matches.length === 0 ? (
        <EmptyState icon={Swords} message="No arena matches yet. Once users create matches, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Location</th>
                <th className="pb-3">Creator</th>
                <th className="pb-3">Type</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(matches || []).map((match) => (
                <MatchTableRow key={match.id} match={match} onDelete={handleDeleteMatch} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {matches && matches.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!matches || matches.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}

// ─── Transit Tab ──────────────────────────────────────────────────
const RideTableRow = React.memo(({ ride, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{ride.fromLocation} → {ride.toLocation}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{ride.login}</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">{ride.direction}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(ride.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Ride"
          onClick={() => onDelete(ride.id, `${ride.fromLocation} to ${ride.toLocation}`)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function TransitTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: rides, isLoading, isError, error } = trpc.admin.getAllRides.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deleteRideMut = trpc.admin.deleteRide.useMutation({
    onSuccess: () => { toast.success("Ride deleted"); utils.admin.getAllRides.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeleteRide = useCallback((rideId: number, title: string) => {
    if (confirm(`Delete ride "${title}"?`)) {
      deleteRideMut.mutate({ rideId });
    }
  }, [deleteRideMut]);

  if (isLoading) return <TableSkeleton />;

  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <Car size={14} className="text-emerald-500" /> Transit Rides (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search rides..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-emerald-500/50 transition-colors" />
        </div>
      </div>

      {rides && rides.length === 0 ? (
        <EmptyState icon={Car} message="No transit rides yet. Once users offer or request rides, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Route</th>
                <th className="pb-3">Driver</th>
                <th className="pb-3">Direction</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(rides || []).map((ride) => (
                <RideTableRow key={ride.id} ride={ride} onDelete={handleDeleteRide} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rides && rides.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!rides || rides.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}

// ─── Listings Tab ──────────────────────────────────────────────────
const ListingTableRow = React.memo(({ listing, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{listing.title}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{listing.login}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{listing.price} DH</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/20">{listing.status}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(listing.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Listing"
          onClick={() => onDelete(listing.id, listing.title)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function ListingsTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: listings, isLoading, isError, error } = trpc.admin.getAllListings.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deleteListingMut = trpc.admin.deleteListing.useMutation({
    onSuccess: () => { toast.success("Listing deleted"); utils.admin.getAllListings.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeleteListing = useCallback((listingId: number, title: string) => {
    if (confirm(`Delete listing "${title}"?`)) {
      deleteListingMut.mutate({ listingId });
    }
  }, [deleteListingMut]);

  if (isLoading) return <TableSkeleton />;
  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <Home size={14} className="text-amber-500" /> Habitat Listings (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search listings..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-amber-500/50 transition-colors" />
        </div>
      </div>

      {listings && listings.length === 0 ? (
        <EmptyState icon={Home} message="No habitat listings yet. Once users post housing, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Title</th>
                <th className="pb-3">Host</th>
                <th className="pb-3">Price</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(listings || []).map((listing) => (
                <ListingTableRow key={listing.id} listing={listing} onDelete={handleDeleteListing} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {listings && listings.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!listings || listings.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}

// ─── Eats Tab ──────────────────────────────────────────────────
const EatsTableRow = React.memo(({ session, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{session.restaurantName}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{session.login}</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-orange-500/10 text-orange-500 border border-orange-500/20">{session.status}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(session.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Session"
          onClick={() => onDelete(session.id, session.restaurantName)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function EatsTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: sessions, isLoading, isError, error } = trpc.admin.getAllEatsSessions.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deleteEatsSessionMut = trpc.admin.deleteEatsSession.useMutation({
    onSuccess: () => { toast.success("Eats session deleted"); utils.admin.getAllEatsSessions.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeleteEatsSession = useCallback((sessionId: number, restaurantName: string) => {
    if (confirm(`Delete eats session for "${restaurantName}"?`)) {
      deleteEatsSessionMut.mutate({ sessionId });
    }
  }, [deleteEatsSessionMut]);

  if (isLoading) return <TableSkeleton />;
  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <UtensilsCrossed size={14} className="text-orange-500" /> Eats Sessions (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search sessions..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-orange-500/50 transition-colors" />
        </div>
      </div>

      {sessions && sessions.length === 0 ? (
        <EmptyState icon={UtensilsCrossed} message="No eats sessions yet. Once users host group orders, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Restaurant</th>
                <th className="pb-3">Host</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(sessions || []).map((session) => (
                <EatsTableRow key={session.id} session={session} onDelete={handleDeleteEatsSession} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sessions && sessions.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!sessions || sessions.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}

// ─── Main Admin Page ──────────────────────────────────────────────
export default function Admin() {
  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { isAdmin, login, logout } = useAdminAuth();
  const [activeTab, setActiveTab] = useState("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  if (isDemo) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <EmptyState icon={ShieldAlert} message="Admin panel is not available in Demo Mode. Please log in with a real account to access admin features." />
      </div>
    );
  }

  if (!isAdmin) return <AdminLogin onLogin={login} />;

  const renderTab = () => {
    switch (activeTab) {
      case "dashboard": return <DashboardTab />;
      case "posts": return <PostsTab />;
      case "matches": return <MatchesTab />;
      case "transit": return <TransitTab />;
      case "listings": return <ListingsTab />;
      case "eats": return <EatsTab />;
      default: return (
        <GlassCard className="text-center py-16">
          <Shield size={48} className="mx-auto mb-4 text-slate-400" />
          <p className="text-slate-500 dark:text-slate-400 text-sm">Settings panel coming soon.</p>
        </GlassCard>
      );
    }
  };

  return (
    <div className="min-h-screen">
      <Sidebar active={activeTab} onSelect={setActiveTab} collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />
      <motion.div
        animate={{ marginLeft: sidebarCollapsed ? 72 : 240 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="min-h-screen"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/20 dark:border-slate-700/30">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              {sidebarItems.find((i) => i.id === activeTab)?.label || "Dashboard"}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">Nexus-Zone Administration</p>
          </div>
          <button onClick={logout} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-red-500 hover:bg-red-500/10 border border-transparent hover:border-red-500/20 transition-all cursor-pointer">
            <LogOut size={16} /> Sign Out
          </button>
        </div>
        <div className="p-6 max-w-7xl mx-auto">{renderTab()}</div>
      </motion.div>
    </div>
  );
}
