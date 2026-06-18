import { useState, useMemo } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { motion } from "framer-motion";
import { Search, Users, Github, Linkedin, Code2 } from "lucide-react";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const ACCENT = "#4c1d95";
const ALL_COHORTS = ["All", "Cohort 1", "Cohort 2", "Cohort 3", "Cohort 4", "Cohort 5", "Cohort 6"];
const getCohortLabel = (admissionDate: string | Date | null | undefined) => {
  if (!admissionDate) return "Unknown Cohort";
  const date = new Date(admissionDate);
  if (date < new Date('2024-05-01')) return "Cohort 1";
  if (date < new Date('2024-07-01')) return "Cohort 2";
  if (date < new Date('2024-11-01')) return "Cohort 3";
  if (date < new Date('2025-04-01')) return "Cohort 4";
  if (date < new Date('2025-09-01')) return "Cohort 5";
  return "Cohort 6";
};

export default function Talents() {
  return <ErrorBoundary><TalentsPage /></ErrorBoundary>;
}

function TalentsPage() {
  const [search, setSearch] = useState("");
  const [selectedCohort, setSelectedCohort] = useState("All");

  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: allProfiles, isLoading } = trpc.Talents.getAllPublicProfiles.useQuery(undefined, { enabled: !isDemo });

  console.log("Fetched users:", allProfiles);

  const filtered = useMemo(() => {
    if (!allProfiles) return [];

    let result = allProfiles;

    // 1. Search Filter First
    if (search?.trim()) {
      const searchStr = search.toLowerCase();
      result = result.filter((user) => {
        const loginStr = user.login || "";
        const firstNameStr = (user as any).firstName || "";
        const lastNameStr = (user as any).lastName || "";

        return (
          loginStr.toLowerCase().includes(searchStr) ||
          firstNameStr.toLowerCase().includes(searchStr) ||
          lastNameStr.toLowerCase().includes(searchStr) ||
          `${firstNameStr} ${lastNameStr}`.toLowerCase().includes(searchStr)
        );
      });
    }

    // 2. Cohort Filter Second
    if (selectedCohort !== "All") {
      result = result.filter(p => getCohortLabel((p as any).firstLevelTransactionDate || p.createdAt) === selectedCohort);
    }

    return result;
  }, [allProfiles, search, selectedCohort]);

  return (
    <div className="min-h-screen px-4 md:px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      {/* Breadcrumb */}
      <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
        <Link to="/hub" className="transition-colors hover:text-foreground" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
        <span className="mx-2">/</span><span>Talent</span>
      </div>

      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold pl-4 !text-[#4c1d95]" style={{ borderLeft: `4px solid ${ACCENT}` }}>
          Talent Directory
        </h1>
        <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Discover and connect with {allProfiles?.length || "fellow"} Zone 01 Oujda talents
        </p>
      </div>

      {/* Control Bar */}
      <div className="flex gap-2 overflow-x-auto pb-2 mb-6 hide-scrollbar">
        {ALL_COHORTS.map((c) => (
          <button
            key={c}
            onClick={() => setSelectedCohort(c)}
            className={`whitespace-nowrap px-4 py-1.5 rounded-full text-sm font-medium transition-all ${selectedCohort === c
              ? "!bg-[#4c1d95] text-white !border-[#4c1d95]"
              : "bg-white/40 dark:bg-slate-900/40 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:bg-white/60 dark:hover:bg-slate-800/60 backdrop-blur-xl"
              }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Search Bar */}
      <div className="sticky top-[68px] z-30 mb-8">
        <div className="relative">
          <Search
            size={18}
            className="absolute left-5 top-1/2 -translate-y-1/2"
            style={{ color: "hsl(var(--foreground) / 0.3)" }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, skill, or bio..."
            className="w-full bg-white/50 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-300 dark:border-slate-700 rounded-full py-3.5 pl-12 pr-6 text-sm text-foreground outline-none transition-all duration-300 focus:border-purple-500/60 dark:focus:border-purple-500/60 focus:shadow-[0_0_20px_rgba(162,155,254,0.15)] placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
          {search && (
            <span className="absolute right-5 top-1/2 -translate-y-1/2 text-xs px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-500 font-medium">
              {filtered.length} result{filtered.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      </div>

      {/* Grid */}
      {isDemo ? (
        <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Users} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <Skeleton key={i} className="h-[220px]" />
          ))}
        </div>
      ) : (filtered || []).length > 0 ? (
        <motion.div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
          initial="hidden"
          animate="visible"
          variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.04 } } }}
        >
          {(filtered || []).map((profile) => (
            <TalentCard key={profile?.id || "temp-" + profile?.login} profile={profile} />
          ))}
        </motion.div>
      ) : (
        <EmptyState
          title="No talents found"
          description={search ? `No talents match "${search}". Try a different search term.` : selectedCohort !== "All" ? "No talents found in this cohort." : "No talents registered yet."}
          icon={Users}
        />
      )}
    </div>
  );
}

function TalentCard({ profile }: { profile: any }) {
  if (!profile) return null;

  const avatarUrl = profile?.avatarUrl
    ? profile.avatarUrl.startsWith("http")
      ? profile.avatarUrl
      : `https://learn.zone01oujda.ma/git/avatars/${profile.avatarUrl}`
    : null;

  return (
    <motion.div
      variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}
    >
      <Link
        to={`/profile/${profile.login}`}
        className="block no-underline"
      >
        <div
          className="group relative flex flex-col items-center text-center p-4 bg-white/20 dark:bg-slate-800/20 backdrop-blur-xl border border-white/40 dark:border-slate-700/50 rounded-3xl hover:-translate-y-2 hover:shadow-2xl hover:bg-white/30 dark:hover:bg-slate-800/40 transition-all duration-300 h-full max-w-[260px] mx-auto w-full"
        >
          {/* Avatar */}
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={profile.login}
              className="w-14 h-14 rounded-full object-cover ring-2 ring-purple-500/30 group-hover:ring-purple-500 transition-all shadow-lg"
            />
          ) : (
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center text-2xl font-bold text-white ring-2 ring-purple-500/30 group-hover:ring-purple-500 transition-all shadow-lg"
              style={{ background: "linear-gradient(135deg, #6C5CE7, #A29BFE)" }}
            >
              {profile.login?.[0]?.toUpperCase() || "?"}
            </div>
          )}

          {/* Typography */}
          <h3 className="text-base font-bold text-slate-800 dark:text-white mt-3 truncate w-full group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
            {profile.login}
          </h3>
          <div className="text-[10px] font-semibold text-purple-700 bg-purple-100 dark:bg-purple-500/20 dark:text-purple-300 px-2.5 py-0.5 rounded-full mt-1.5 shadow-sm border border-purple-200 dark:border-purple-500/30">
            {getCohortLabel(profile.firstLevelTransactionDate || profile.createdAt)}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 max-w-[95%] leading-relaxed truncate w-full">
            Full stack developer | Zone 01 Oujda
          </p>

          {/* Footer Icons */}
          <div className="flex items-center justify-center gap-4 border-t border-slate-200/50 dark:border-slate-700/50 w-full mt-auto pt-3">
            <Code2 size={14} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            {profile.githubUrl && (
              <Github size={14} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            )}
            {profile.linkedinUrl && (
              <Linkedin size={14} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            )}
          </div>
        </div>
      </Link>
    </motion.div>
  );
}
