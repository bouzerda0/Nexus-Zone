import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { LogOut, Sun, Moon, Fingerprint, Menu, X, Bell, Search } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { motion, AnimatePresence } from "framer-motion";
import { useTheme } from "@/components/ThemeProvider";
import { NAV_ITEMS, isNavItemActive } from "@/lib/navigation";
import { openGlobalSearch } from "@/lib/global-search";

export default function Header() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const location = useLocation();
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  const username = user?.login || "User";
  const avatarUrl = user?.avatarUrl || "";

  // Notifications placeholder
  const notifications: any[] = [];

  const initials = username
    ? username.toUpperCase().slice(0, 2)
    : "?";

  const navItems = NAV_ITEMS;

  return (
    <>
      <header
        className="fixed top-0 left-0 right-0 z-50 h-16 flex items-center justify-between gap-3 px-4 md:px-6 transition-colors duration-300 border-b"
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
              <span className="hidden xl:flex items-center px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-semibold tracking-wider bg-purple-500/10 border border-purple-500/20 text-purple-400 shadow-[0_0_10px_-3px_rgba(168,85,247,0.3)] group-hover:bg-purple-500/20 group-hover:border-purple-500/30 transition-all duration-300 uppercase whitespace-nowrap">
                Zone 01 Oujda
              </span>
            </div>
          </Link>
        </div>

        {/* CENTER: Navigation */}
        <nav
          className="hidden md:flex items-center justify-center p-1.5 rounded-full transition-all duration-300 shadow-sm"
          style={{
            background: "hsl(var(--foreground) / 0.05)",
            border: "1px solid hsl(var(--foreground) / 0.1)"
          }}
          onMouseLeave={() => setHoveredPath(null)}
        >
          <ul className="flex items-center gap-0.5 lg:gap-1 m-0 p-0 list-none">
            {navItems.map((item) => {
              const isActive = isNavItemActive(location.pathname, item.path);
              const isHovered = hoveredPath === item.path;
              const isTalents = item.name === "Talents";

              return (
                <li key={item.name} className="relative">
                  <Link
                    to={item.path}
                    onMouseEnter={() => setHoveredPath(item.path)}
                    className="relative flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full text-xs lg:text-sm font-medium transition-colors duration-300 z-10 no-underline whitespace-nowrap"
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

        {/* RIGHT SIDE: Quick Search, Theme, Notifications & Auth */}
        <div className="flex items-center gap-2 sm:gap-3 justify-self-end shrink-0">
          <button
            type="button"
            data-testid="global-search-trigger"
            aria-label="Open global search (Cmd+K)"
            onClick={openGlobalSearch}
            className="inline-flex items-center gap-2 h-8 md:h-9 px-2.5 md:px-3 rounded-full border transition-colors cursor-pointer whitespace-nowrap shrink-0 text-xs"
            style={{
              background: "hsl(var(--foreground) / 0.05)",
              color: "hsl(var(--foreground) / 0.72)",
              borderColor: "hsl(var(--foreground) / 0.1)"
            }}
          >
            <Search size={14} aria-hidden="true" />
            <span className="hidden lg:inline">Search</span>
            <kbd className="hidden sm:inline-block font-mono text-[10px] opacity-70">⌘K</kbd>
          </button>

          <motion.button
            id="theme-toggle"
            aria-label="Toggle theme"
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
              aria-label="Notifications"
              onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
              className="relative p-2 rounded-full bg-white/40 dark:bg-slate-800/50 hover:bg-white/60 dark:hover:bg-slate-700/50 backdrop-blur-md border border-white/60 dark:border-slate-700/50 transition-all"
            >
              <Bell size={18} className="text-slate-700 dark:text-slate-300" />
              {notifications && notifications.length > 0 && (
                <span className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white ring-1 ring-background animate-pulse">
                  {notifications.length}
                </span>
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
                  </div>
                  <div className="max-h-[300px] overflow-y-auto custom-scrollbar">
                    <div className="p-8 text-center text-slate-500 dark:text-slate-400">
                      <Bell size={24} className="mx-auto mb-2 opacity-20" />
                      <p className="text-sm">You're all caught up!</p>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <Link
            to={`/profile/${username}`}
            className="flex items-center gap-1.5 md:gap-2 px-1 md:px-2 py-1 md:py-1.5 rounded-lg transition-all hover:bg-foreground/5 cursor-pointer no-underline"
          >
            <Avatar className="w-6 h-6 md:w-8 md:h-8 border">
              <AvatarImage
                src={avatarUrl}
                alt={username}
                className="object-cover"
                onError={(e: any) => {
                  e.target.src = `https://ui-avatars.com/api/?name=${username}&background=random`;
                }}
              />
              <AvatarFallback
                className="text-[10px] md:text-xs font-semibold text-white"
                style={{ background: "linear-gradient(135deg, #6C5CE7, #A29BFE)" }}
              >
                {initials}
              </AvatarFallback>
            </Avatar>
            <span className="text-sm font-medium hidden sm:block transition-opacity hover:opacity-80" style={{ color: "hsl(var(--foreground) / 0.8)" }}>
              {username}
            </span>
          </Link>

          <button
            onClick={logout}
            className="hidden md:flex items-center gap-1.5 text-sm transition-colors text-red-500 hover:text-red-600 hover:bg-red-500/10 px-2 py-1 rounded-md"
          >
            <LogOut size={16} />
            <span className="hidden sm:inline">Logout</span>
          </button>

          <button
            aria-label={isMobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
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

      {/* MOBILE MENU DROPDOWN */}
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
                const isActive = isNavItemActive(location.pathname, item.path);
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

              <div className="h-[1px] w-full my-2" style={{ background: "hsl(var(--border) / 0.5)" }} />

              <button
                type="button"
                onClick={() => { setIsMobileMenuOpen(false); openGlobalSearch(); }}
                className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl transition-colors duration-300 w-full text-left"
                style={{
                  background: "hsl(var(--foreground) / 0.04)",
                  color: "hsl(var(--foreground) / 0.85)",
                }}
              >
                <span className="flex items-center gap-3 font-semibold text-base">
                  <Search size={18} aria-hidden="true" />
                  <span>Quick Search</span>
                </span>
                <kbd className="font-mono text-xs opacity-65">⌘K</kbd>
              </button>

              <button
                onClick={() => { setIsMobileMenuOpen(false); logout(); }}
                className="flex items-center gap-3 px-4 py-3 rounded-xl transition-colors duration-300 no-underline w-full text-left text-red-500 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20"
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
