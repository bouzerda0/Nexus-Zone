import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import {
  LayoutDashboard, Users, FileText, Shield, Lock, Eye, EyeOff,
  Activity, Zap, Server, Search, Trash2,
  ChevronLeft, ChevronRight, LogOut, UserX, Crown,
  MessageSquare, Car, Home, Swords, UtensilsCrossed, Loader2, ShieldAlert,
} from "lucide-react";

// TODO: Move credentials to .env variables for production security
const ADMIN_USERNAME = "abouzerd";
const ADMIN_PASSWORD = "Urzaw_140062";
const ADMIN_SESSION_KEY = "nexos_admin_auth";

// ─── Admin Auth Hook ──────────────────────────────────────────────
function useAdminAuth() {
  const [isAdmin, setIsAdmin] = useState(() => sessionStorage.getItem(ADMIN_SESSION_KEY) === "true");
  const login = (user: string, pass: string): boolean => {
    if (user === ADMIN_USERNAME && pass === ADMIN_PASSWORD) {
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
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "users", label: "Users", icon: Users },
  { id: "posts", label: "Forum Posts", icon: FileText },
  { id: "settings", label: "Settings", icon: Shield },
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
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 cursor-pointer ${
                isActive ? "bg-purple-500/15 text-purple-600 dark:text-purple-400 shadow-sm" : "text-slate-600 dark:text-slate-400 hover:bg-slate-500/10"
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

// ─── Stat Card ────────────────────────────────────────────────────
function StatCard({ label, value, icon: Icon, color }: { label: string; value: number | string; icon: any; color: string }) {
  return (
    <GlassCard className="col-span-1 md:col-span-4 lg:col-span-2 relative overflow-hidden group">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">{label}</span>
        <Icon size={14} className={color} />
      </div>
      <p className={`text-2xl font-bold tracking-tight ${color}`}>{typeof value === "number" ? value.toLocaleString() : value}</p>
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
                className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors" placeholder="Enter username" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 ml-1 mb-1.5 block">Password</label>
              <div className="relative">
                <input type={showPw ? "text" : "password"} value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }}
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

// ─── Dashboard Tab (Real Stats) ───────────────────────────────────
function DashboardTab() {
  const { data: stats, isLoading, isError, error } = trpc.admin.getStats.useQuery();

  if (isLoading || !stats) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="animate-spin text-purple-500" size={32} /></div>;
  }

  if (isError) return (
    <div className="flex flex-col items-center justify-center p-12 text-center">
      <div className="text-red-400 mb-4"><ShieldAlert className="w-12 h-12"/></div>
      <h2 className="text-xl font-bold text-slate-800 dark:text-white mb-2">Access Denied or Fetch Error</h2>
      <p className="text-slate-500 dark:text-slate-400 text-sm">{error?.message || "You do not have the required database admin role to view this data."}</p>
    </div>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
      <StatCard label="Users" value={stats.totalUsers} icon={Users} color="text-cyan-500" />
      <StatCard label="Forum Posts" value={stats.totalPosts} icon={MessageSquare} color="text-purple-500" />
      <StatCard label="Rides" value={stats.totalRides} icon={Car} color="text-emerald-500" />
      <StatCard label="Listings" value={stats.totalListings} icon={Home} color="text-amber-500" />
      <StatCard label="Matches" value={stats.totalMatches} icon={Swords} color="text-rose-500" />
      <StatCard label="Eats Sessions" value={stats.totalEatsSessions} icon={UtensilsCrossed} color="text-orange-500" />
    </div>
  );
}

// ─── Users Tab (Real CRUD) ────────────────────────────────────────
function UsersTab() {
  const [search, setSearch] = useState("");
  const utils = trpc.useUtils();
  const { data: allUsers, isLoading, isError, error } = trpc.admin.getAllUsers.useQuery();

  const updateRoleMut = trpc.admin.updateUserRole.useMutation({
    onSuccess: () => { toast.success("Role updated"); utils.admin.getAllUsers.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const deleteUserMut = trpc.admin.deleteUser.useMutation({
    onSuccess: () => { toast.success("User deleted"); utils.admin.getAllUsers.invalidate(); utils.admin.getStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const filtered = (allUsers || []).filter((u) => u.login.toLowerCase().includes(search.toLowerCase()));

  if (isLoading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="animate-spin text-purple-500" size={32} /></div>;
  }

  if (isError) return (
    <div className="flex flex-col items-center justify-center p-12 text-center">
      <div className="text-red-400 mb-4"><ShieldAlert className="w-12 h-12"/></div>
      <h2 className="text-xl font-bold text-slate-800 dark:text-white mb-2">Access Denied or Fetch Error</h2>
      <p className="text-slate-500 dark:text-slate-400 text-sm">{error?.message || "You do not have the required database admin role to view this data."}</p>
    </div>
  );

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <Users size={14} className="text-cyan-500" /> All Users ({allUsers?.length ?? 0})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search users..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors" />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
              <th className="pb-3 pl-3">User</th>
              <th className="pb-3">Email</th>
              <th className="pb-3">Role</th>
              <th className="pb-3">Last Login</th>
              <th className="pb-3 text-right pr-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((user) => (
              <tr key={user.id} className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
                <td className="py-3 pl-3">
                  <div className="flex items-center gap-2">
                    {user.avatarUrl ? (
                      <img src={user.avatarUrl} className="w-7 h-7 rounded-lg object-cover" alt="" />
                    ) : (
                      <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center text-white text-xs font-bold">{user.login[0]?.toUpperCase()}</div>
                    )}
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{user.login}</span>
                  </div>
                </td>
                <td className="text-slate-500 dark:text-slate-400 text-xs">{user.email || "—"}</td>
                <td>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${user.role === "admin" ? "bg-purple-500/10 text-purple-500 border border-purple-500/20" : "bg-slate-500/10 text-slate-500 border border-slate-500/20"}`}>
                    {user.role}
                  </span>
                </td>
                <td className="text-slate-500 dark:text-slate-400 text-xs">
                  {user.lastSignInAt ? new Date(user.lastSignInAt).toLocaleDateString() : "—"}
                </td>
                <td className="py-3 pr-3">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      title={user.role === "admin" ? "Demote to User" : "Promote to Admin"}
                      onClick={() => updateRoleMut.mutate({ userId: user.id, role: user.role === "admin" ? "user" : "admin" })}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-amber-500 hover:bg-amber-500/10 transition-all cursor-pointer"
                    >
                      <Crown size={14} />
                    </button>
                    <button
                      title="Delete User"
                      onClick={() => {
                        if (confirm(`Permanently delete user "${user.login}"?`)) {
                          deleteUserMut.mutate({ userId: user.id });
                        }
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
                    >
                      <UserX size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}

// ─── Posts Tab (Real CRUD) ────────────────────────────────────────
function PostsTab() {
  const [search, setSearch] = useState("");
  const utils = trpc.useUtils();
  const { data: posts, isLoading, isError, error } = trpc.admin.getAllPosts.useQuery();

  const deletePostMut = trpc.admin.deletePost.useMutation({
    onSuccess: () => { toast.success("Post deleted"); utils.admin.getAllPosts.invalidate(); utils.admin.getStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const filtered = (posts || []).filter((p) => p.title.toLowerCase().includes(search.toLowerCase()) || p.login.toLowerCase().includes(search.toLowerCase()));

  if (isLoading) {
    return <div className="flex items-center justify-center py-20"><Loader2 className="animate-spin text-purple-500" size={32} /></div>;
  }

  if (isError) return (
    <div className="flex flex-col items-center justify-center p-12 text-center">
      <div className="text-red-400 mb-4"><ShieldAlert className="w-12 h-12"/></div>
      <h2 className="text-xl font-bold text-slate-800 dark:text-white mb-2">Access Denied or Fetch Error</h2>
      <p className="text-slate-500 dark:text-slate-400 text-sm">{error?.message || "You do not have the required database admin role to view this data."}</p>
    </div>
  );

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <FileText size={14} className="text-purple-500" /> Forum Posts ({posts?.length ?? 0})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search posts..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-purple-500/50 transition-colors" />
        </div>
      </div>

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
            {filtered.map((post) => (
              <tr key={post.id} className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
                <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{post.title}</td>
                <td className="text-slate-500 dark:text-slate-400 text-xs">{post.login}</td>
                <td>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-500 border border-indigo-500/20">{post.type}</span>
                </td>
                <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(post.createdAt).toLocaleDateString()}</td>
                <td className="py-3 pr-3 text-right">
                  <button
                    title="Delete Post"
                    onClick={() => {
                      if (confirm(`Delete post "${post.title}"?`)) {
                        deletePostMut.mutate({ postId: post.id });
                      }
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}

// ─── Main Admin Page ──────────────────────────────────────────────
export default function Admin() {
  const { isAdmin, login, logout } = useAdminAuth();
  const [activeTab, setActiveTab] = useState("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  if (!isAdmin) return <AdminLogin onLogin={login} />;

  const renderTab = () => {
    switch (activeTab) {
      case "dashboard": return <DashboardTab />;
      case "users": return <UsersTab />;
      case "posts": return <PostsTab />;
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
            <p className="text-xs text-slate-500 mt-0.5">Nexos-Zone Administration</p>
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
