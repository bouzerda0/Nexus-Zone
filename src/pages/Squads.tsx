import { useState, useMemo } from "react";
import { trpc } from "@/providers/trpc";
import { motion, AnimatePresence } from "framer-motion";
import type { Variants } from "framer-motion";
import {
  Users, Search, Loader2, Code2, Layers,
  Hexagon, Braces, Coffee, Globe, FolderCode
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

// ─── Types ────────────────────────────────────────────────────────────

type SquadLanguage = "Golang" | "JavaScript" | "Rust" | "Java" | "Other";

interface SquadMember {
  userLogin: string;
  avatarUrl: string | null;
}

interface ProjectSquad {
  id: number;
  projectName: string;
  path: string;
  language: SquadLanguage;
  status: "active" | "finished" | "working";
  createdAt: string;
  members: SquadMember[];
}

type TabFilter = "All" | SquadLanguage;

// ─── Language Config ──────────────────────────────────────────────────

const LANGUAGE_CONFIG: Record<SquadLanguage, {
  icon: typeof Code2;
  gradient: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  glowColor: string;
  accentHex: string;
}> = {
  Golang: {
    icon: Hexagon,
    gradient: "from-cyan-500 to-teal-500",
    badgeBg: "bg-cyan-500/10",
    badgeText: "text-cyan-400",
    badgeBorder: "border-cyan-500/20",
    glowColor: "rgba(6,182,212,0.15)",
    accentHex: "#06B6D4",
  },
  JavaScript: {
    icon: Braces,
    gradient: "from-amber-400 to-yellow-500",
    badgeBg: "bg-amber-500/10",
    badgeText: "text-amber-400",
    badgeBorder: "border-amber-500/20",
    glowColor: "rgba(245,158,11,0.15)",
    accentHex: "#F59E0B",
  },
  Rust: {
    icon: Coffee,
    gradient: "from-orange-500 to-red-500",
    badgeBg: "bg-orange-500/10",
    badgeText: "text-orange-400",
    badgeBorder: "border-orange-500/20",
    glowColor: "rgba(249,115,22,0.15)",
    accentHex: "#F97316",
  },
  Java: {
    icon: Coffee,
    gradient: "from-red-500 to-rose-600",
    badgeBg: "bg-red-500/10",
    badgeText: "text-red-400",
    badgeBorder: "border-red-500/20",
    glowColor: "rgba(239,68,68,0.15)",
    accentHex: "#EF4444",
  },
  Other: {
    icon: Globe,
    gradient: "from-violet-500 to-purple-500",
    badgeBg: "bg-violet-500/10",
    badgeText: "text-violet-400",
    badgeBorder: "border-violet-500/20",
    glowColor: "rgba(139,92,246,0.15)",
    accentHex: "#8B5CF6",
  },
};

const STATUS_CONFIG: Record<string, {
  label: string;
  dotColor: string;
  bg: string;
  text: string;
  border: string;
}> = {
  active: {
    label: "Active",
    dotColor: "bg-emerald-500",
    bg: "bg-emerald-500/10",
    text: "text-emerald-400",
    border: "border-emerald-500/20",
  },
  working: {
    label: "In Progress",
    dotColor: "bg-amber-500",
    bg: "bg-amber-500/10",
    text: "text-amber-400",
    border: "border-amber-500/20",
  },
  finished: {
    label: "Finished",
    dotColor: "bg-slate-400",
    bg: "bg-slate-500/10",
    text: "text-slate-400",
    border: "border-slate-500/20",
  },
};

const TAB_LIST: TabFilter[] = ["All", "Golang", "JavaScript", "Rust", "Java"];

// ─── Animations ───────────────────────────────────────────────────────

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.06, delayChildren: 0.1 },
  },
};

const cardVariants: Variants = {
  hidden: { opacity: 0, y: 24, scale: 0.96 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: "spring", stiffness: 300, damping: 24 },
  },
  exit: {
    opacity: 0,
    scale: 0.92,
    transition: { duration: 0.2 },
  },
};

// ─── Sub-components ───────────────────────────────────────────────────

function MemberAvatarStack({ members }: { members: SquadMember[] }) {
  const displayed = members.slice(0, 5);
  const overflow = members.length - 5;

  return (
    <div className="flex items-center -space-x-2.5">
      {displayed.map((member, idx) => {
        const initials = member.userLogin.toUpperCase().slice(0, 2);
        const avatarSrc = member.avatarUrl
          ? (member.avatarUrl.startsWith("http")
            ? member.avatarUrl
            : `https://learn.zone01oujda.ma/git/avatars/${member.avatarUrl}`)
          : undefined;

        return (
          <motion.div
            key={member.userLogin}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: idx * 0.05 }}
            className="relative group/avatar"
          >
            <Avatar className="w-8 h-8 rounded-full border-2 border-white dark:border-[#131521] shadow-md ring-1 ring-white/10 transition-transform duration-200 group-hover/avatar:scale-110 group-hover/avatar:z-10">
              <AvatarImage src={avatarSrc} alt={member.userLogin} className="object-cover" />
              <AvatarFallback className="bg-gradient-to-br from-slate-600 to-slate-700 text-[10px] text-white font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>

            {/* Tooltip */}
            <div className="absolute -top-9 left-1/2 -translate-x-1/2 px-2 py-1 bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[10px] font-semibold rounded-md opacity-0 group-hover/avatar:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap z-50 shadow-xl">
              {member.userLogin}
              <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-slate-900 dark:border-t-white" />
            </div>
          </motion.div>
        );
      })}

      {overflow > 0 && (
        <div className="relative w-8 h-8 rounded-full bg-slate-200/80 dark:bg-white/10 border-2 border-white dark:border-[#131521] flex items-center justify-center shadow-md">
          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
            +{overflow}
          </span>
        </div>
      )}
    </div>
  );
}

function SquadHubCard({ squad }: { squad: ProjectSquad }) {
  const langConfig = LANGUAGE_CONFIG[squad.language];
  const statusConf = STATUS_CONFIG[squad.status] || STATUS_CONFIG.active;
  const LangIcon = langConfig.icon;

  const dateStr = new Date(squad.createdAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  return (
    <motion.div
      variants={cardVariants}
      layout
      whileHover={{ y: -4, transition: { duration: 0.2 } }}
      className="group relative flex flex-col p-5 rounded-2xl backdrop-blur-xl border bg-white/80 dark:bg-slate-900/30 border-slate-200/50 dark:border-white/[0.06] hover:border-opacity-60 shadow-lg hover:shadow-2xl transition-all duration-300 h-full cursor-default overflow-hidden"
      style={{
        // @ts-expect-error css custom property
        "--squad-glow": langConfig.glowColor,
      }}
    >
      {/* Top accent line */}
      <div
        className={`absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r ${langConfig.gradient} opacity-60 group-hover:opacity-100 transition-opacity duration-300`}
      />

      {/* Hover glow effect */}
      <div
        className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none rounded-2xl"
        style={{
          background: `radial-gradient(ellipse at 50% 0%, ${langConfig.glowColor} 0%, transparent 70%)`,
        }}
      />

      {/* Header Row */}
      <div className="relative flex items-start justify-between gap-3 mb-4">
        {/* Language Icon */}
        <div className={`flex-shrink-0 p-2.5 rounded-xl ${langConfig.badgeBg} border ${langConfig.badgeBorder} transition-transform duration-300 group-hover:scale-110`}>
          <LangIcon className={`w-5 h-5 ${langConfig.badgeText}`} />
        </div>

        {/* Status Badge */}
        <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${statusConf.bg} border ${statusConf.border} ${statusConf.text}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${statusConf.dotColor} ${squad.status === "active" ? "animate-pulse" : ""}`} />
          {statusConf.label}
        </span>
      </div>

      {/* Project Name */}
      <h3 className="relative text-lg font-extrabold text-slate-800 dark:text-white mb-1 leading-tight tracking-tight line-clamp-2">
        {squad.projectName}
      </h3>

      {/* Language Pill */}
      <div className="flex items-center gap-2 mb-4">
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${langConfig.badgeBg} ${langConfig.badgeText} border ${langConfig.badgeBorder}`}>
          {squad.language}
        </span>
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          {dateStr}
        </span>
      </div>

      {/* Members Section */}
      <div className="relative mt-auto pt-4 border-t border-slate-100 dark:border-white/[0.04]">
        <div className="flex items-center justify-between">
          <MemberAvatarStack members={squad.members} />
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            {squad.members.length} {squad.members.length === 1 ? "member" : "members"}
          </span>
        </div>
      </div>
    </motion.div>
  );
}

function EmptyTabState({ language }: { language: TabFilter }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4 }}
      className="col-span-full flex flex-col items-center justify-center py-20 px-8"
    >
      <div className="relative mb-6">
        <div className="absolute inset-0 bg-gradient-to-br from-slate-300/20 to-transparent dark:from-white/5 rounded-full blur-2xl scale-150" />
        <div className="relative p-6 rounded-2xl bg-white/60 dark:bg-slate-900/30 border border-slate-200/50 dark:border-white/5 backdrop-blur-xl">
          <FolderCode className="w-12 h-12 text-slate-300 dark:text-slate-600" />
        </div>
      </div>
      <h3 className="text-lg font-bold text-slate-700 dark:text-white mb-2">
        No {language === "All" ? "" : `${language} `}Squads Found
      </h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm text-center leading-relaxed">
        {language === "All"
          ? "There are no project squads available at the moment. Squads will appear here once teams start forming on the platform."
          : `No squads have been formed for ${language} projects yet. Check back later or explore other language categories.`
        }
      </p>
    </motion.div>
  );
}

// ─── Main Page Component ──────────────────────────────────────────────

export default function Squads() {
  const [activeTab, setActiveTab] = useState<TabFilter>("All");
  const [searchQuery, setSearchQuery] = useState("");

  const { data: squads, isLoading, error } = trpc.squads.getAllSquads.useQuery(undefined, {
    staleTime: 2 * 60_000,
    retry: 2,
  });

  // Filtered + searched squads
  const filteredSquads = useMemo(() => {
    if (!squads) return [];

    let result = [...squads] as ProjectSquad[];

    // Filter by language tab
    if (activeTab !== "All") {
      result = result.filter((s) => s.language === activeTab);
    }

    // Filter by search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter((s) =>
        s.projectName.toLowerCase().includes(q) ||
        s.members.some((m) => m.userLogin.toLowerCase().includes(q))
      );
    }

    return result;
  }, [squads, activeTab, searchQuery]);

  // Tab counts
  const tabCounts = useMemo(() => {
    if (!squads) return {} as Record<TabFilter, number>;
    const counts: Record<string, number> = { All: squads.length };
    for (const s of squads as ProjectSquad[]) {
      counts[s.language] = (counts[s.language] || 0) + 1;
    }
    return counts as Record<TabFilter, number>;
  }, [squads]);

  return (
    <div className="min-h-screen py-10 px-4 md:px-8 text-foreground bg-transparent">
      {/* ─── HEADER ──────────────────────────────────────────────── */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="max-w-7xl mx-auto mb-8"
      >
        <div className="flex items-center gap-2 mb-3">
          <span className="flex items-center px-3 py-1 rounded-full text-[10px] sm:text-xs font-semibold tracking-wider bg-violet-500/10 border border-violet-500/20 text-violet-400 shadow-[0_0_12px_-3px_rgba(139,92,246,0.3)]">
            <Layers className="w-3 h-3 mr-1.5" />
            CAMPUS SQUADS
          </span>
        </div>
        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-800 dark:text-white flex items-center gap-3">
          <Code2 className="w-9 h-9 text-violet-500" />
          Project Squads Hub
        </h1>
        <p className="text-sm md:text-base text-slate-600 dark:text-slate-400 mt-2 max-w-2xl">
          Browse all active and completed project squads across the campus, organized by programming language.
        </p>
      </motion.div>

      {/* ─── FILTER BAR ──────────────────────────────────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.1 }}
        className="max-w-7xl mx-auto mb-8 flex flex-col md:flex-row gap-4 items-center justify-between bg-white/80 dark:bg-slate-900/40 backdrop-blur-md p-3 md:p-4 rounded-2xl border border-slate-200/50 dark:border-white/5 shadow-xl"
      >
        {/* Tabs */}
        <div className="flex bg-slate-100/60 dark:bg-slate-950/50 p-1 rounded-xl border border-slate-200/50 dark:border-white/5 w-full md:w-auto overflow-x-auto gap-0.5 no-scrollbar">
          {TAB_LIST.map((tab) => {
            const isActive = activeTab === tab;
            const count = tabCounts[tab] || 0;
            const config = tab === "All" ? null : LANGUAGE_CONFIG[tab as SquadLanguage];

            return (
              <button
                key={tab}
                id={`tab-${tab.toLowerCase()}`}
                onClick={() => setActiveTab(tab)}
                className={`relative flex-shrink-0 flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all duration-300 ${
                  isActive
                    ? config
                      ? `${config.badgeBg} border ${config.badgeBorder} ${config.badgeText}`
                      : "bg-violet-500/10 border border-violet-500/20 text-violet-400"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white border border-transparent"
                }`}
              >
                {tab}
                {count > 0 && (
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] tabular-nums ${
                    isActive
                      ? config
                        ? `${config.badgeBg} ${config.badgeText}`
                        : "bg-violet-500/20 text-violet-300"
                      : "bg-slate-200/60 dark:bg-white/5 text-slate-500 dark:text-slate-400"
                  }`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div className="relative w-full md:w-72">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
          <input
            id="squad-search"
            type="text"
            placeholder="Search project or member..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-white/50 dark:bg-slate-950/40 rounded-xl border border-slate-200 dark:border-white/10 focus:border-violet-500 focus:ring-1 focus:ring-violet-500 focus:outline-none text-slate-800 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 transition-all duration-300"
          />
        </div>
      </motion.div>

      {/* ─── GRID ────────────────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto">
        {isLoading ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex flex-col items-center justify-center py-24 gap-4"
          >
            <div className="relative">
              <div className="absolute inset-0 bg-violet-500/20 rounded-full blur-xl animate-pulse" />
              <Loader2 className="relative w-10 h-10 animate-spin text-violet-500" />
            </div>
            <p className="text-sm text-slate-400 font-medium">Loading project squads...</p>
          </motion.div>
        ) : error ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="text-center py-20 bg-white/60 dark:bg-slate-900/25 backdrop-blur-md rounded-3xl border border-rose-200/50 dark:border-rose-500/10 p-8"
          >
            <div className="mx-auto w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mb-4">
              <Users className="w-8 h-8 text-rose-400" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-2">Failed to Load Squads</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Could not fetch project squads from the Zone01 API. Please ensure you are logged in with valid credentials and try again.
            </p>
          </motion.div>
        ) : filteredSquads.length === 0 ? (
          <EmptyTabState language={activeTab} />
        ) : (
          <motion.div
            key={activeTab}
            variants={containerVariants}
            initial="hidden"
            animate="show"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5"
          >
            <AnimatePresence mode="popLayout">
              {filteredSquads.map((squad) => (
                <SquadHubCard key={squad.id} squad={squad} />
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </div>

      {/* ─── FOOTER STATS ────────────────────────────────────────── */}
      {!isLoading && !error && squads && squads.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.3 }}
          className="max-w-7xl mx-auto mt-12 flex flex-wrap items-center justify-center gap-6 text-xs text-slate-400 dark:text-slate-500"
        >
          {TAB_LIST.filter(t => t !== "All").map((lang) => {
            const count = tabCounts[lang] || 0;
            if (count === 0) return null;
            const config = LANGUAGE_CONFIG[lang as SquadLanguage];
            return (
              <div key={lang} className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full bg-gradient-to-r ${config.gradient}`} />
                <span className="font-medium">
                  {count} {lang}
                </span>
              </div>
            );
          })}
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-gradient-to-r from-violet-500 to-purple-500" />
            <span className="font-medium">
              {squads.length} Total Squads
            </span>
          </div>
        </motion.div>
      )}
    </div>
  );
}
