import { useState, useEffect } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { LogOut, Home, Car, Utensils, Activity, Sun, Moon, MessageSquare, Fingerprint, Menu, X, Bell, Zap, Calendar, BarChart, BellRing, Users } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { motion, AnimatePresence } from "framer-motion";
import { useTheme } from "@/components/ThemeProvider";
import { trpc } from "@/providers/trpc";
import { formatDistanceToNow } from "date-fns";

export default function Header() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const location = useLocation();
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [pushPermission, setPushPermission] = useState<NotificationPermission>("default");

  useEffect(() => {
    if ("Notification" in window) {
      setPushPermission(Notification.permission);
    }
  }, []);

  const utils = trpc.useUtils();
  const { data: notifications } = trpc.notifications.getUnread.useQuery(undefined, { refetchInterval: 10000 });
  const markAsRead = trpc.notifications.markAsRead.useMutation({
    onSuccess: () => utils.notifications.getUnread.invalidate(),
  });
  const savePushSubscription = trpc.notifications.savePushSubscription.useMutation();

  const subscribeToPush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;

    try {
      const permission = await Notification.requestPermission();
      setPushPermission(permission);

      if (permission === 'granted') {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: import.meta.env.VITE_PUBLIC_VAPID_KEY
        });

        const subJson = subscription.toJSON();
        if (subJson.endpoint && subJson.keys) {
          savePushSubscription.mutate({
            endpoint: subJson.endpoint,
            keys: {
              p256dh: subJson.keys.p256dh as string,
              auth: subJson.keys.auth as string
            }
          });
        }
      }
    } catch (error) {
      console.error('Failed to subscribe to push notifications:', error);
    }
  };

  const initials = user?.login
    ? user.login.toUpperCase().slice(0, 2)
    : "?";

  const hash = user?.avatarUrl;
  const avatarUrl = typeof hash === "string" && hash
    ? (hash.startsWith("http") ? hash : `https://learn.zone01oujda.ma/git/avatars/${hash}`)
    : undefined;

  const navItems = [
    { name: "Forum", path: "/forum", icon: MessageSquare, color: "#A29BFE" },
    { name: "Transit", path: "/transit", icon: Car, color: "#00CEC9" },
    { name: "Eats", path: "/eats", icon: Utensils, color: "#F97316" },
    { name: "Habitat", path: "/habitat", icon: Home, color: "#FDCB6E" },
    { name: "Spirit", path: "/spirit-arena", icon: Activity, color: "#55EFC4" },
    { name: "Talents", path: "/Talents", icon: Users, color: "#4c1d95" },
  ];

  return (
    <>
      <header
        className="fixed top-0 left-0 right-0 z-50 h-16 grid grid-cols-2 md:grid-cols-[1fr_auto_1fr] items-center px-4 md:px-6 transition-colors duration-300 border-b"
        style={{
          background: "hsl(var(--background) / 0.7)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          borderColor: "hsl(var(--border) / 0.5)"
        }}
      >
        {/* LEFT SIDE: Brand/Logo */}
        <div className="flex items-center justify-self-start">
          <Link
            to="/hub"
            className="flex items-center gap-2 md:gap-2.5 cursor-pointer hover:opacity-80 transition-opacity no-underline group"
          >
            <div className="w-7 h-7 md:w-8 md:h-8 bg-gradient-to-br from-primary to-primary/70 text-primary-foreground rounded-xl flex items-center justify-center shadow-lg shadow-primary/30 ring-1 ring-foreground/10 group-hover:shadow-primary/50 transition-all duration-300">
              <Fingerprint className="w-4 h-4 md:w-5 md:h-5" />
            </div>
            <div className="flex items-center gap-2 md:gap-3">
              <h1 className="text-lg md:text-xl sm:text-2xl font-extrabold tracking-[0.2em] uppercase text-transparent bg-clip-text bg-gradient-to-br from-foreground to-foreground/50 drop-shadow-sm m-0">
                Nexus
              </h1>
              <span className="hidden sm:flex items-center px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold tracking-wider bg-purple-500/10 border border-purple-500/20 text-purple-400 shadow-[0_0_10px_-3px_rgba(168,85,247,0.3)] group-hover:bg-purple-500/20 group-hover:border-purple-500/30 transition-all duration-300 uppercase whitespace-nowrap">
                Zone 01 Oujda
              </span>
            </div>
          </Link>
        </div>

        {/* CENTER: Navigation Fix (Elevated with Framer Motion) */}
        <nav
          className="hidden md:flex items-center justify-center p-1.5 rounded-full transition-all duration-300 shadow-sm"
          style={{
            background: "hsl(var(--foreground) / 0.05)",
            border: "1px solid hsl(var(--foreground) / 0.1)"
          }}
          onMouseLeave={() => setHoveredPath(null)}
        >
          <ul className="flex items-center gap-1 sm:gap-2 m-0 p-0 list-none">
            {navItems.map((item) => {
              const isActive = location.pathname.toLowerCase().includes(item.path.toLowerCase());
              const isHovered = hoveredPath === item.path;
              const isTalents = item.name === "Talents";

              return (
                <li key={item.name} className="relative">
                  <Link
                    to={item.path}
                    onMouseEnter={() => setHoveredPath(item.path)}
                    className="relative flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full text-[10px] sm:text-sm font-medium transition-colors duration-300 z-10 no-underline"
                    style={{
                      color: isActive || isHovered ? (isTalents ? "#4c1d95" : "hsl(var(--foreground))") : "hsl(var(--foreground) / 0.5)",
                      textShadow: isActive ? `0 0 10px ${isTalents ? "#4c1d95" : item.color}44` : "none"
                    }}
                  >
                    <item.icon
                      size={isActive ? 16 : 14}
                      className={`sm:w-4 sm:h-4 transition-transform duration-300 ${isTalents && (isActive || isHovered) ? "text-[#4c1d95]" : ""}`}
                      style={{
                        color: isActive || isHovered ? (isTalents ? "#4c1d95" : item.color) : "hsl(var(--foreground) / 0.3)",
                        transform: isHovered ? "scale(1.1)" : "scale(1)"
                      }}
                    />
                    <span>{item.name}</span>
                  </Link>

                  <AnimatePresence>
                    {isActive && (
                      <motion.div
                        layoutId="nav-glow"
                        className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1/2 h-[2px] rounded-full z-20"
                        style={{ background: isTalents ? "#4c1d95" : item.color, boxShadow: `0 0 12px ${isTalents ? "#4c1d95" : item.color}` }}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                      />
                    )}
                  </AnimatePresence>

                  {isHovered && (
                    <motion.div
                      layoutId="nav-pill"
                      className="absolute inset-0 rounded-full w-full h-full -z-0"
                      style={{
                        background: "hsl(var(--foreground) / 0.1)",
                        border: "1px solid hsl(var(--foreground) / 0.15)"
                      }}
                      transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </nav>

        {/* RIGHT SIDE: User Avatar & Auth (Strictly Preserved + Theme Toggle) */}
        <div className="flex items-center gap-2 sm:gap-4 justify-self-end">
          <Link
            to="/hub"
            className="hidden md:flex items-center gap-1.5 text-sm transition-colors hover:text-foreground"
            style={{ color: "hsl(var(--foreground) / 0.5)" }}
          >
            <Home size={16} />
            <span className="hidden sm:inline">Hub</span>
          </Link>

          <motion.button
            id="theme-toggle"
            whileHover={{ scale: 1.1 }}
            whileTap={{ scale: 0.9 }}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="p-1.5 md:p-2 rounded-full transition-colors border shadow-sm"
            style={{
              background: "hsl(var(--foreground) / 0.05)",
              color: "hsl(var(--foreground) / 0.7)",
              borderColor: "hsl(var(--foreground) / 0.1)"
            }}
          >
            {theme === "dark" ? <Sun size={16} className="md:w-[18px] md:h-[18px]" /> : <Moon size={16} className="md:w-[18px] md:h-[18px]" />}
          </motion.button>

          {/* Notification Bell */}
          <div className="relative">
            <button
              onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
              className="relative p-2 rounded-full bg-white/40 dark:bg-slate-800/50 hover:bg-white/60 dark:hover:bg-slate-700/50 backdrop-blur-md border border-white/60 dark:border-slate-700/50 transition-all"
            >
              <Bell size={18} className="text-slate-700 dark:text-slate-300" />
              {notifications && notifications.length > 0 && (
                <>
                  <span className="absolute top-0 right-0 w-2 h-2 bg-red-500 rounded-full animate-ping" />
                  <span className="absolute top-0 right-0 w-2 h-2 bg-red-500 rounded-full" />
                </>
              )}
            </button>

            <AnimatePresence>
              {isNotificationsOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  className="fixed md:absolute top-16 md:top-auto left-4 md:left-auto right-4 md:right-0 mt-2 w-auto md:w-80 bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-slate-200/60 dark:border-slate-700/50 rounded-2xl shadow-2xl z-50 overflow-hidden"
                >
                  <div className="p-4 border-b border-slate-200/60 dark:border-slate-700/50 flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900 dark:text-white">Notifications</h3>
                    {notifications && notifications.length > 0 && (
                      <button
                        onClick={() => { markAsRead.mutate({}); setIsNotificationsOpen(false); }}
                        className="text-xs text-indigo-500 hover:text-indigo-600 dark:text-indigo-400 dark:hover:text-indigo-300 transition-colors"
                      >
                        Mark all as read
                      </button>
                    )}
                  </div>
                  <div className="max-h-[300px] overflow-y-auto custom-scrollbar">
                    {notifications && notifications.length > 0 ? (
                      notifications.map((notif: any) => {
                        const Icon = notif.type === "TRANSIT" ? Car : notif.type === "EAT" ? Utensils : notif.type === "MATCH" ? Zap : notif.type === "EVENT" ? Calendar : BarChart;
                        const iconColor = notif.type === "TRANSIT" ? "text-cyan-500" : notif.type === "EAT" ? "text-orange-500" : notif.type === "MATCH" ? "text-pink-500" : notif.type === "EVENT" ? "text-purple-500" : "text-blue-500";
                        const iconBg = notif.type === "TRANSIT" ? "bg-cyan-500/10" : notif.type === "EAT" ? "bg-orange-500/10" : notif.type === "MATCH" ? "bg-pink-500/10" : notif.type === "EVENT" ? "bg-purple-500/10" : "bg-blue-500/10";

                        return (
                          <div key={notif.id} className="p-3 border-b border-slate-200/40 dark:border-slate-700/30 hover:bg-slate-100/50 dark:hover:bg-slate-800/50 transition-colors flex gap-3 group">
                            <div className={`p-2 rounded-xl h-fit ${iconBg}`}>
                              <Icon size={16} className={iconColor} />
                            </div>
                            <div className="flex-1">
                              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mb-0.5">{notif.title}</p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mb-1 line-clamp-2">{notif.message}</p>
                              <span className="text-[10px] text-slate-400 dark:text-slate-500">
                                {formatDistanceToNow(new Date(notif.createdAt), { addSuffix: true })}
                              </span>
                            </div>
                            <button
                              onClick={() => markAsRead.mutate({ id: notif.id })}
                              className="opacity-0 group-hover:opacity-100 p-1.5 h-fit rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 transition-all text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        );
                      })
                    ) : (
                      <div className="p-8 text-center text-slate-500 dark:text-slate-400">
                        <Bell size={24} className="mx-auto mb-2 opacity-20" />
                        <p className="text-sm">You're all caught up!</p>
                      </div>
                    )}
                  </div>
                  {pushPermission !== 'granted' && 'Notification' in window && (
                    <div className="p-3 border-t border-slate-200/60 dark:border-slate-700/50 bg-slate-50/50 dark:bg-slate-800/30 flex justify-center">
                      <button
                        onClick={subscribeToPush}
                        className="flex items-center gap-2 text-xs font-medium px-4 py-2 rounded-xl transition-all"
                        style={{ background: "hsl(var(--primary) / 0.1)", color: "hsl(var(--primary))" }}
                      >
                        <BellRing size={14} />
                        Enable Desktop Alerts
                      </button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <Link
            to={`/profile/${user?.login}`}
            className="flex items-center gap-1.5 md:gap-2 px-1 md:px-2 py-1 md:py-1.5 rounded-lg transition-all hover:bg-foreground/5 cursor-pointer no-underline"
          >
            <Avatar className="w-6 h-6 md:w-8 md:h-8 border">
              <AvatarImage
                src={avatarUrl}
                alt={user?.login || "User"}
                className="object-cover"
              />
              <AvatarFallback
                className="text-[10px] md:text-xs font-semibold text-white"
                style={{ background: "linear-gradient(135deg, #6C5CE7, #A29BFE)" }}
              >
                {initials}
              </AvatarFallback>
            </Avatar>
            <span className="text-sm font-medium hidden sm:block transition-opacity hover:opacity-80" style={{ color: "hsl(var(--foreground) / 0.8)" }}>
              {user?.login || "User"}
            </span>
          </Link>

          <button
            onClick={logout}
            className="hidden md:flex items-center gap-1.5 text-sm transition-colors hover:text-foreground hover:bg-foreground/5 px-2 py-1 rounded-md"
            style={{ color: "hsl(var(--foreground) / 0.5)" }}
          >
            <LogOut size={16} />
            <span className="hidden sm:inline">Logout</span>
          </button>

          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="md:hidden p-1.5 rounded-full transition-colors border shadow-sm ml-1"
            style={{
              background: "hsl(var(--foreground) / 0.05)",
              color: "hsl(var(--foreground) / 0.7)",
              borderColor: "hsl(var(--foreground) / 0.1)"
            }}
          >
            {isMobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </header>

      {/* MOBILE MENU DROPDOWN (Strictly Mobile Only) */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="fixed top-16 left-0 right-0 z-40 border-b overflow-hidden md:hidden shadow-2xl"
            style={{
              background: "hsl(var(--background) / 0.95)",
              backdropFilter: "blur(20px)",
              WebkitBackdropFilter: "blur(20px)",
              borderColor: "hsl(var(--border) / 0.5)"
            }}
          >
            <div className="flex flex-col gap-2 p-4">
              {navItems.map((item) => {
                const isActive = location.pathname.toLowerCase().includes(item.path.toLowerCase());
                const isTalents = item.name === "Talents";
                return (
                  <Link
                    key={item.name}
                    to={item.path}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="flex items-center gap-3 px-4 py-3 rounded-xl transition-colors duration-300 no-underline"
                    style={{
                      background: isActive ? `${isTalents ? "#4c1d95" : item.color}22` : "hsl(var(--foreground) / 0.03)",
                      color: isActive ? (isTalents ? "#4c1d95" : item.color) : "hsl(var(--foreground) / 0.8)",
                      border: `1px solid ${isActive ? (isTalents ? "#4c1d95" : item.color) + '44' : 'transparent'}`
                    }}
                  >
                    <item.icon size={20} style={{ color: isActive ? (isTalents ? "#4c1d95" : item.color) : "inherit" }} />
                    <span className="font-semibold text-base">{item.name}</span>
                  </Link>
                );
              })}

              <Link
                to="/hub"
                onClick={() => setIsMobileMenuOpen(false)}
                className="flex items-center gap-3 px-4 py-3 rounded-xl transition-colors duration-300 no-underline"
                style={{ background: "hsl(var(--foreground) / 0.03)", color: "hsl(var(--foreground) / 0.8)", border: "1px solid transparent" }}
              >
                <Home size={20} />
                <span className="font-semibold text-base">Hub</span>
              </Link>

              <div className="h-[1px] w-full my-2" style={{ background: "hsl(var(--border) / 0.5)" }} />

              <button
                onClick={() => { setIsMobileMenuOpen(false); logout(); }}
                className="flex items-center gap-3 px-4 py-3 rounded-xl transition-colors duration-300 no-underline w-full text-left"
                style={{
                  background: "hsl(var(--destructive) / 0.1)",
                  color: "hsl(var(--destructive))",
                  border: "1px solid hsl(var(--destructive) / 0.2)"
                }}
              >
                <LogOut size={20} />
                <span className="font-semibold text-base">Logout</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
