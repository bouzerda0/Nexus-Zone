import { useState, useMemo } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { motion } from "framer-motion";
import { Search, Users, Github, Linkedin, Code2 } from "lucide-react";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const ACCENT = "#A29BFE";

export default function Community() {
  return <ErrorBoundary><CommunityPage /></ErrorBoundary>;
}

function CommunityPage() {
  const [search, setSearch] = useState("");
  const { data: profiles, isLoading } = trpc.community.getAllPublicProfiles.useQuery();

  const filtered = useMemo(() => {
    if (!profiles) return [];
    if (!search?.trim()) return profiles || [];
    const q = search.toLowerCase();
    return (profiles || []).filter((p) => {
      if (p?.login?.toLowerCase()?.includes(q)) return true;
      if (p?.bio?.toLowerCase()?.includes(q)) return true;
      if (Array.isArray(p?.skills) && p.skills.some((s: string) => s?.toLowerCase()?.includes(q))) return true;
      return false;
    });
  }, [profiles, search]);

  return (
    <div className="min-h-screen px-4 md:px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      {/* Breadcrumb */}
      <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
        <Link to="/hub" className="transition-colors hover:text-foreground" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
        <span className="mx-2">/</span><span>Community</span>
      </div>

      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold pl-4" style={{ color: "hsl(var(--foreground))", borderLeft: `4px solid ${ACCENT}` }}>
          Student Directory
        </h1>
        <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Discover and connect with {profiles?.length || "fellow"} Zone 01 Oujda students
        </p>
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
      {isLoading ? (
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
            <StudentCard key={profile?.id || Math.random()} profile={profile} />
          ))}
        </motion.div>
      ) : (
        <EmptyState
          title="No students found"
          description={search ? `No students match "${search}". Try a different search term.` : "No students registered yet."}
          icon={Users}
        />
      )}
    </div>
  );
}

function StudentCard({ profile }: { profile: any }) {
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
        className="block no-underline group"
      >
        <div
          className="relative bg-white/60 dark:bg-slate-900/40 backdrop-blur-xl border border-slate-200 dark:border-slate-700/50 rounded-2xl p-5 transition-all duration-300 group-hover:border-purple-500/40 dark:group-hover:border-purple-500/30 group-hover:shadow-lg group-hover:shadow-purple-500/5 dark:group-hover:shadow-purple-500/10 group-hover:-translate-y-1 h-full flex flex-col"
        >
          {/* Avatar + Name */}
          <div className="flex items-center gap-3 mb-3">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={profile.login}
                className="w-12 h-12 rounded-full object-cover border-2 border-white dark:border-slate-700 shadow-sm group-hover:shadow-md transition-shadow"
              />
            ) : (
              <div
                className="w-12 h-12 rounded-full flex items-center justify-center text-lg font-bold text-white shadow-sm"
                style={{ background: "linear-gradient(135deg, #6C5CE7, #A29BFE)" }}
              >
                {profile.login?.[0]?.toUpperCase() || "?"}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                {profile.login}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Zone 01 Student
              </p>
            </div>
          </div>

          {/* Bio */}
          {profile.bio && (
            <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 mb-3 leading-relaxed">
              {profile.bio}
            </p>
          )}

          {/* Skills */}
          {profile.skills && profile.skills.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-auto">
              {profile.skills.slice(0, 3).map((skill: string, i: number) => (
                <span
                  key={i}
                  className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-purple-500/10 dark:bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/20 dark:border-purple-500/20"
                >
                  {skill}
                </span>
              ))}
              {profile.skills.length > 3 && (
                <span className="text-[10px] px-2 py-0.5 rounded-full text-slate-500 dark:text-slate-400">
                  +{profile.skills.length - 3}
                </span>
              )}
            </div>
          )}

          {/* Social icons */}
          <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-200/60 dark:border-slate-700/40">
            <Code2 size={12} className="text-slate-400 dark:text-slate-500" />
            {profile.githubUrl && (
              <Github size={12} className="text-slate-400 dark:text-slate-500" />
            )}
            {profile.linkedinUrl && (
              <Linkedin size={12} className="text-slate-400 dark:text-slate-500" />
            )}
            <span className="ml-auto text-[10px] text-slate-400 dark:text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity">
              View Profile →
            </span>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}
