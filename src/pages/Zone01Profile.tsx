import { useState, useEffect, useRef } from "react";
import { motion, useSpring, useTransform, AnimatePresence } from "framer-motion";
import { trpc } from "@/providers/trpc";
import {
  TrendingUp,
  EyeOff,
  ArrowLeft,
  Loader2,
  Star,
  Trophy,
  Github,
  Linkedin,
  Globe,
  Edit,
  X,
  ChevronsUp,
} from "lucide-react";
import { Link, useParams, useNavigate } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { lazy, Suspense } from "react";
import { formatDistanceToNow } from "date-fns";
import SquadCard from "@/components/SquadCard";
const SkillRadar = lazy(() => import("@/components/SkillRadar"));

// ── XP level calculation ─────────────────────────────────────────────
// ── GraphQL Skills Mapping Helper ────────────────────────────────────
function mapIntraSkills(transactions: Array<{ type: string; amount: number }>) {
  if (!transactions || !Array.isArray(transactions)) return [];
  const skillsMap: Record<string, number> = {};
  transactions.forEach((tx) => {
    if (!tx.type) return;
    const name = tx.type.replace("skill_", "").toUpperCase();
    skillsMap[name] = Math.max(skillsMap[name] || 0, tx.amount);
  });
  return Object.entries(skillsMap).map(([subject, value]) => ({
    subject,
    value,
  }));
}

const getSkillBadge = (skillName: string) => {
  const lower = skillName.toLowerCase();
  if (lower.includes('go')) return { label: 'GO', color: 'text-cyan-400 border-cyan-400/30 bg-cyan-400/10' };
  if (lower.includes('js') || lower.includes('javascript')) return { label: 'JS', color: 'text-yellow-400 border-yellow-400/30 bg-yellow-400/10' };
  if (lower.includes('docker')) return { label: 'DOCKER', color: 'text-blue-400 border-blue-400/30 bg-blue-400/10' };
  if (lower.includes('git')) return { label: 'GIT', color: 'text-orange-400 border-orange-400/30 bg-orange-400/10' };
  if (lower.includes('html') || lower.includes('front-end')) return { label: skillName.replace('skill_', '').toUpperCase(), color: 'text-pink-400 border-pink-400/30 bg-pink-400/10' };
  if (lower.includes('back-end') || lower.includes('sql')) return { label: skillName.replace('skill_', '').toUpperCase(), color: 'text-emerald-400 border-emerald-400/30 bg-emerald-400/10' };
  return { label: skillName.replace('skill_', '').toUpperCase(), color: 'text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/50' }; // Fallback
};



function formatXp(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)} kB`;
  return `${xp} B`;
}



const getCohortLabel = (admissionDate: string | null | undefined) => {
  if (!admissionDate) return "Unknown Cohort";
  const date = new Date(admissionDate);
  if (date < new Date('2024-05-01')) return "Cohort 1";
  if (date < new Date('2024-07-01')) return "Cohort 2";
  if (date < new Date('2024-11-01')) return "Cohort 3";
  if (date < new Date('2025-04-01')) return "Cohort 4";
  if (date < new Date('2025-09-01')) return "Cohort 5";
  return "Cohort 6";
};

// ── Animated XP Counter ──────────────────────────────────────────────
function AnimatedXpCounter({ value }: { value: number }) {
  const spring = useSpring(0, { stiffness: 40, damping: 20 });
  const display = useTransform(spring, (v) => formatXp(Math.round(v)));
  const [text, setText] = useState(formatXp(0));
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    spring.set(value);
  }, [value, spring]);

  useEffect(() => {
    const unsub = display.on("change", (v) => setText(v));
    return unsub;
  }, [display]);

  return <span ref={ref}>{text}</span>;
}





// ── Main Page Component ──────────────────────────────────────────────
export default function Zone01Profile() {
  const { login } = useParams<{ login: string }>();
  const navigate = useNavigate();
  const [imgError, setImgError] = useState(false);
  const { user: currentUser } = useAuth();
  
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAllSkills, setShowAllSkills] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [editBio, setEditBio] = useState("");
  const [editGithubUrl, setEditGithubUrl] = useState("");
  const [editLinkedinUrl, setEditLinkedinUrl] = useState("");
  const [editDiscordUsername, setEditDiscordUsername] = useState("");
  const [editPortfolioUrl, setEditPortfolioUrl] = useState("");
  const { data: profileData, isLoading, error, refetch } = trpc.zone01.getProfile.useQuery(
    login ? { login } : {},
    { retry: false }
  );

  const { data: userPosts, isLoading: isLoadingPosts } = trpc.forum.getUserPosts.useQuery(
    { userId: profileData?.id || 0 },
    { enabled: !!profileData?.id }
  );

  const { data: userSquadPosts, isLoading: isLoadingSquadPosts } = trpc.squads.getUserSquadPosts.useQuery(
    { authorId: profileData?.id || 0 },
    { enabled: !!profileData?.id }
  );

  useEffect(() => {
    if (profileData) {
      setEditBio(profileData.bio || "");
      setEditGithubUrl(profileData.githubUrl || "");
      setEditLinkedinUrl(profileData.linkedinUrl || "");
      setEditDiscordUsername(profileData.discordUsername || "");
      setEditPortfolioUrl(profileData.portfolioUrl || "");
    }
  }, [profileData]);

  const updateMutation = trpc.zone01.updateProfile.useMutation({
    onSuccess: () => {
      refetch();
      setShowEditModal(false);
    },
  });

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateMutation.mutate({
      bio: editBio,
      githubUrl: editGithubUrl,
      linkedinUrl: editLinkedinUrl,
      discordUsername: editDiscordUsername,
      portfolioUrl: editPortfolioUrl,
    });
  };

  const realLevelFull = (profileData as any)?.level ?? 0;
  const displayLevel = Math.floor(realLevelFull);
  const displayProgress = Math.round((realLevelFull % 1) * 100) || 0;
  const rawSkills = profileData?.skillsData
    ? Array.from(
        new Map(
          [...profileData.skillsData]
            .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .map((item: any) => [item.type || item.name || item, item])
        ).values()
      )
    : [];
  const visibleSkills = rawSkills.slice(0, 6);
  const extraSkillsCount = rawSkills.length > 6 ? rawSkills.length - 6 : 0;

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
        <Loader2 size={48} className="animate-spin mb-4" style={{ color: "#00B4D8" }} />
        <p className="text-sm" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Loading profile...
        </p>
      </div>
    );
  }

  if (error || !profileData) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-10"
        >
          <div
            className="w-16 h-16 mx-auto mb-4 rounded-2xl flex items-center justify-center"
            style={{ background: "rgba(255,107,107,0.1)" }}
          >
            <EyeOff size={32} color="#FF6B6B" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Profile Not Found
          </h1>
          <p style={{ color: "hsl(var(--foreground) / 0.45)" }} className="text-sm max-w-sm mx-auto mb-6">
            {error?.message || "Could not locate this user in the Nexus database."}
          </p>
          <Link
            to="/hub"
            className="flex items-center justify-center gap-2 text-sm transition-colors hover:text-foreground mx-auto"
            style={{ color: "hsl(var(--foreground) / 0.4)" }}
          >
            <ArrowLeft size={14} />
            Back to Hub
          </Link>
        </motion.div>
      </div>
    );
  }

  // ── Data loaded → Bento Grid Dashboard ─────────────────────
  const initials =
    (profileData.firstName?.[0] || "") + (profileData.lastName?.[0] || profileData.login?.[0] || "");
  
  const admissionDateRaw = (profileData as any)?.admissionDate;
  const cohortLabel = getCohortLabel(admissionDateRaw);

  return (
    <div className="min-h-screen px-6 py-8 max-w-[1200px] mx-auto">
      {/* Page header */}
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center justify-between mb-8"
      >
        <div className="flex items-center gap-3">
          <Link
            to="/hub"
            className="flex items-center gap-1.5 text-sm transition-colors hover:text-foreground"
            style={{ color: "hsl(var(--foreground) / 0.4)" }}
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-foreground">Talent Dashboard</h1>
            <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
              Zone 01 Oujda — Intra Profile
            </p>
          </div>
        </div>
        <button
          onClick={() => refetch()}
          className="text-xs px-4 py-2 rounded-xl transition-all duration-200"
          style={{
            background: "hsl(var(--foreground) / 0.06)",
            border: "1px solid hsl(var(--foreground) / 0.08)",
            color: "hsl(var(--foreground) / 0.5)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = "rgba(0,180,216,0.4)";
            e.currentTarget.style.color = "#00B4D8";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = "";
            e.currentTarget.style.color = "";
          }}
        >
          Refresh Data
        </button>
      </motion.div>

      {/* ── Bento Grid ───────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 max-w-7xl mx-auto w-full">
        {/* ── Profile Card ──────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-12 lg:col-span-5 lg:row-span-2 flex flex-col relative overflow-hidden rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          {/* Decorative gradient orb */}
          <div
            className="absolute -bottom-24 -left-24 w-56 h-56 rounded-full pointer-events-none opacity-40"
            style={{
              background: "radial-gradient(circle, rgba(0,180,216,0.2), transparent 70%)",
            }}
          />

          <div className="relative z-10 flex flex-col items-center text-center gap-5 h-full justify-center">
            {/* Avatar */}
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.2, type: "spring", stiffness: 120 }}
              className="relative"
            >
              {profileData.avatarUrl && !imgError ? (
                <img
                  src={profileData.avatarUrl}
                  alt={profileData.login}
                  onError={() => setImgError(true)}
                  className="w-28 h-28 rounded-3xl object-cover"
                  style={{
                    border: "3px solid rgba(0,180,216,0.3)",
                    boxShadow: "0 8px 40px rgba(0,180,216,0.2)",
                  }}
                />
              ) : (
                <div
                  className="w-28 h-28 rounded-3xl flex items-center justify-center text-3xl font-bold text-white"
                  style={{
                    background: "linear-gradient(135deg, #00B4D8, #0077B6)",
                    boxShadow: "0 8px 40px rgba(0,180,216,0.25)",
                  }}
                >
                  {initials.toUpperCase()}
                </div>
              )}
              {/* Online indicator dot */}
              <div
                className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2"
                style={{
                  background: "#00E676",
                  borderColor: "#0A0A0F",
                  boxShadow: "0 0 12px rgba(0,230,118,0.4)",
                }}
              />
            </motion.div>

            {/* Name & Login */}
            <div className="flex flex-col items-center">
              <h2 className="text-2xl font-bold text-foreground mb-1">
                {profileData.firstName} {profileData.lastName}
              </h2>
              <div className="flex flex-col items-center mt-1">
                <span className="text-sm font-medium text-cyan-400">@{profileData.login}</span>
                <div className="flex items-center justify-center">
                  <div className="mt-2 inline-flex items-center px-4 py-1.5 bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 text-sm font-bold rounded-full border border-purple-200 dark:border-purple-500/30 shadow-sm">
                    {cohortLabel}
                  </div>
                </div>
              </div>
            </div>

            {/* Quick stats badges */}
            <div className="flex gap-3 flex-wrap justify-center">
              <span
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full"
                style={{
                  background: "rgba(0,180,216,0.1)",
                  border: "1px solid rgba(0,180,216,0.2)",
                  color: "#00B4D8",
                }}
              >
                <Star size={12} />
                Level {displayLevel}
              </span>
              <button
                onClick={() => setShowProjectsModal(true)}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full hover:scale-105 active:scale-95 transition-all duration-300 cursor-pointer"
                style={{
                  background: "rgba(0,230,118,0.1)",
                  border: "1px solid rgba(0,230,118,0.2)",
                  color: "#00E676",
                }}
              >
                <Trophy size={12} />
                {(profileData as any).projects?.length || 0} Projects
              </button>
            </div>

            {/* About & Socials Divider */}
            <div className="w-full h-px bg-slate-200 dark:bg-slate-800/50 my-2" />

            {/* Bio Section */}
            {profileData.bio ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 italic text-center px-4 line-clamp-2">
                "{profileData.bio}"
              </p>
            ) : (
              <p className="text-sm text-slate-500 italic text-center px-4">
                No bio shared yet.
              </p>
            )}

            {/* Social Links Row */}
            <div className="flex items-center justify-center gap-4 mt-2">
              {profileData.githubUrl && (
                <a
                  href={profileData.githubUrl.startsWith("http") ? profileData.githubUrl : `https://${profileData.githubUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-full bg-slate-100 dark:bg-slate-800/30 text-slate-500 dark:text-slate-400 hover:bg-teal-500/10 hover:text-teal-600 dark:hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300"
                  title="GitHub"
                >
                  <Github size={18} />
                </a>
              )}
              {profileData.linkedinUrl && (
                <a
                  href={profileData.linkedinUrl.startsWith("http") ? profileData.linkedinUrl : `https://${profileData.linkedinUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-full bg-slate-100 dark:bg-slate-800/30 text-slate-500 dark:text-slate-400 hover:bg-teal-500/10 hover:text-teal-600 dark:hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300"
                  title="LinkedIn"
                >
                  <Linkedin size={18} />
                </a>
              )}
              {profileData.discordUsername && (
                <div
                  className="p-2 rounded-full bg-slate-100 dark:bg-slate-800/30 text-slate-500 dark:text-slate-400 hover:bg-[#5865F2]/10 hover:text-[#5865F2] border border-transparent hover:border-[#5865F2]/30 transition-all duration-300 relative group cursor-pointer"
                  onClick={() => {
                    navigator.clipboard.writeText(profileData.discordUsername || "");
                    alert("Discord username copied to clipboard!");
                  }}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 127.14 96.36"
                    fill="currentColor"
                  >
                    <path d="M107.7,8.07A105.15,105.15,0,0,0,77.26,0a77.19,77.19,0,0,0-3.3,6.83A96.67,96.67,0,0,0,53.22,6.83,77.19,77.19,0,0,0,49.88,0,105.15,105.15,0,0,0,19.44,8.07C3.66,31.58-1.86,54.65,1,77.53A105.73,105.73,0,0,0,32,96.36a77.7,77.7,0,0,0,6.63-10.85,68.43,68.43,0,0,1-10.5-5c1-.73,2-1.5,2.92-2.3a75.6,75.6,0,0,0,72.15,0c.93.8,1.91,1.57,2.92,2.3a68.43,68.43,0,0,1-10.5,5,77.7,77.7,0,0,0,6.63,10.85,105.73,105.73,0,0,0,31-18.83C129.87,54.65,123.46,31.58,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53S36.18,40.36,42.45,40.36,53.83,46,53.83,53,48.72,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.24,60,73.24,53S78.41,40.36,84.69,40.36,96.07,46,96.07,53,91,65.69,84.69,65.69Z" />
                  </svg>
                  <span className="absolute bottom-full mb-2 hidden group-hover:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs px-2 py-1 rounded text-slate-800 dark:text-white whitespace-nowrap">
                    {profileData.discordUsername} (Click to copy)
                  </span>
                </div>
              )}
              {profileData.portfolioUrl && (
                <a
                  href={profileData.portfolioUrl.startsWith("http") ? profileData.portfolioUrl : `https://${profileData.portfolioUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-full bg-slate-100 dark:bg-slate-800/30 text-slate-500 dark:text-slate-400 hover:bg-teal-500/10 hover:text-teal-600 dark:hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300"
                  title="Portfolio"
                >
                  <Globe size={18} />
                </a>
              )}
              {!profileData.githubUrl && !profileData.linkedinUrl && !profileData.discordUsername && !profileData.portfolioUrl && (
                <span className="text-xs text-slate-500 italic">No social links shared.</span>
              )}
            </div>

            {/* Tech Stack / Skills */}
            {rawSkills.length > 0 && (
              <div className="mt-4 w-full">
                <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-500 text-center mb-2">
                  Skills
                </h4>
                <div className="flex flex-wrap items-center justify-center gap-2 max-w-[280px] mx-auto">
                  {visibleSkills.map((skillObj: any, idx: number) => {
                    const badge = getSkillBadge(skillObj.type || skillObj.name || skillObj);
                    return (
                      <span key={idx} className={`px-2.5 py-1 text-[10px] font-black tracking-widest border rounded-md shadow-sm uppercase flex items-center gap-1 transition-all hover:scale-105 ${badge.color}`}>
                        {badge.label}
                      </span>
                    );
                  })}
                  {extraSkillsCount > 0 && (
                    <button 
                      onClick={() => setShowAllSkills(true)} 
                      className="px-2 py-1 text-[10px] font-black bg-slate-200 dark:bg-slate-800/40 text-slate-600 dark:text-slate-500 border border-slate-300 dark:border-slate-700/30 rounded-md hover:bg-slate-300 dark:hover:bg-slate-700/60 transition-all cursor-pointer"
                    >
                      +{extraSkillsCount}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Edit Profile Button (Visible only to owner) */}
            {currentUser && profileData && currentUser.login === profileData.login && (
              <button
                onClick={() => setShowEditModal(true)}
                className="mt-4 flex items-center gap-1.5 text-xs px-4 py-2 rounded-xl transition-all duration-200"
                style={{
                  background: "hsl(var(--foreground) / 0.06)",
                  border: "1px solid hsl(var(--foreground) / 0.08)",
                  color: "hsl(var(--foreground) / 0.5)",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = "rgba(0,180,216,0.4)";
                  e.currentTarget.style.color = "#00B4D8";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = "";
                  e.currentTarget.style.color = "";
                }}
              >
                <Edit size={12} />
                Edit Profile
              </button>
            )}
          </div>
        </motion.div>

        {/* ── XP Total Card ──────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-6 lg:col-span-4 flex flex-col relative overflow-hidden rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          <div className="flex flex-col h-full justify-between gap-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
                Total XP
              </span>
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(0,230,118,0.1)" }}
              >
                <TrendingUp size={16} color="#00E676" />
              </div>
            </div>
            <div>
              <p className="text-3xl font-bold text-foreground tracking-tight">
                <AnimatedXpCounter value={profileData.totalXp} />
              </p>
              <p className="text-xs mt-1" style={{ color: "hsl(var(--foreground) / 0.35)" }}>
                {profileData.totalXp.toLocaleString()} bytes earned
              </p>
            </div>
          </div>
        </motion.div>

        {/* ── Current Level Card ─────────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-6 lg:col-span-3 flex items-center justify-center p-4 relative overflow-hidden rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          <div className="relative flex items-center justify-center w-48 h-48 group">
            {/* Dotted Outer Circle */}
            <svg
              className="absolute inset-0 w-full h-full text-slate-200 dark:text-slate-700/50 group-hover:text-purple-400 dark:group-hover:text-purple-500/50 transition-colors duration-500 transform group-hover:rotate-12"
              viewBox="0 0 100 100"
            >
              <circle
                cx="50"
                cy="50"
                r="47"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="2 6"
                fill="transparent"
              />
            </svg>

            {/* Circular Progress SVG */}
            <svg className="w-40 h-40 transform -rotate-90" viewBox="0 0 100 100">
              <defs>
                <linearGradient id="level-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#A29BFE" />
                  <stop offset="100%" stopColor="#6C5CE7" />
                </linearGradient>
                <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Background track circle */}
              <circle
                cx="50"
                cy="50"
                r="42"
                className="text-slate-200 dark:text-slate-800/50"
                stroke="currentColor"
                strokeWidth="6"
                fill="transparent"
              />

              {/* Glowing progress circle */}
              <motion.circle
                cx="50"
                cy="50"
                r="42"
                stroke="url(#level-gradient)"
                strokeWidth="6"
                strokeLinecap="round"
                fill="transparent"
                strokeDasharray="263.89"
                initial={{ strokeDashoffset: 263.89 }}
                animate={{ strokeDashoffset: 263.89 - (263.89 * displayProgress) / 100 }}
                transition={{ duration: 1.2, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
                filter="url(#glow)"
              />
            </svg>

            {/* Centered Level Text */}
            <div className="absolute flex flex-col items-center justify-center text-center">
              <ChevronsUp size={24} className="text-purple-400 animate-bounce mb-1" />
              <span 
                className="text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight"
                style={{ textShadow: "0 0 10px rgba(162,155,254,0.5)" }}
              >
                {displayLevel}
              </span>
              <span className="text-[10px] text-slate-500 uppercase tracking-widest mt-1">
                Level
              </span>
              <span className="text-[10px] font-mono text-purple-400 mt-0.5">
                {displayProgress}%
              </span>
            </div>
          </div>
        </motion.div>

        {/* ── Skill Radar Card ───────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-12 lg:col-span-7 flex flex-col relative overflow-hidden p-6 justify-center items-center rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          <Suspense fallback={<div className="h-[350px] flex items-center justify-center"><Loader2 className="animate-spin text-purple-500" size={24} /></div>}>
            <SkillRadar skillsData={mapIntraSkills(profileData.skillsData || [])} />
          </Suspense>
        </motion.div>
      </div>

      {/* ── Recent Activity / Latest Posts Section ────────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="mt-12 w-full"
      >
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
              Recent Activity
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Latest contributions and updates from this student across the platform.
            </p>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-slate-200/50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 font-medium">
            {(userPosts?.length || 0) + (userSquadPosts?.length || 0)} posts
          </span>
        </div>

        {isLoadingPosts || isLoadingSquadPosts ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[...Array(3)].map((_, i) => (
              <div
                key={i}
                className="h-48 rounded-2xl border border-slate-200/50 dark:border-white/10 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl animate-pulse"
              />
            ))}
          </div>
        ) : (userPosts && userPosts.length > 0) || (userSquadPosts && userSquadPosts.length > 0) ? (
          <div className="flex flex-col gap-8">
            {userSquadPosts && userSquadPosts.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {userSquadPosts.map((post) => (
                  <SquadCard
                    key={`squad-${post.id}`}
                    post={post}
                    currentUserId={currentUser?.id}
                    onEdit={(post) => navigate(`/squads?edit=${post.id}`)}
                    onManageRequests={(postId) => navigate(`/squads?manage=${postId}`)}
                  />
                ))}
              </div>
            )}
            
            {userPosts && userPosts.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {userPosts.map((post) => {
                  const isForum = post.module === "Forum";
                  const targetUrl = isForum ? `/forum/${post.id}` : `/transit/${post.id}`;
                  return (
                    <Link
                      key={`${post.module}-${post.id}`}
                      to={targetUrl}
                      className="no-underline text-inherit block cursor-pointer"
                      style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                      <div
                        className="group relative flex flex-col justify-between overflow-hidden rounded-2xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-slate-200/50 dark:border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.02)] dark:shadow-xl transition-all duration-300 hover:scale-[1.02] hover:shadow-xl cursor-pointer"
                      >
                        <div>
                          {/* Badge */}
                          <div className="flex items-center justify-between mb-4">
                            <span
                              className={`text-[10px] font-black tracking-wider border rounded-md px-2 py-0.5 uppercase ${
                                isForum
                                  ? "text-purple-600 dark:text-purple-400 border-purple-200 dark:border-purple-500/20 bg-purple-500/10"
                                  : "text-teal-600 dark:text-teal-400 border-teal-200 dark:border-teal-500/20 bg-teal-500/10"
                              }`}
                            >
                              {post.module}
                            </span>
                          </div>

                          {/* Title */}
                          <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 group-hover:text-teal-500 dark:group-hover:text-teal-400 transition-colors line-clamp-1">
                            {post.title}
                          </h3>

                          {/* Content */}
                          <p className="text-sm text-slate-500 dark:text-slate-400 line-clamp-3 mt-2 leading-relaxed">
                            {post.content}
                          </p>
                        </div>

                        {/* Relative Timestamp */}
                        <span className="text-xs text-slate-400 dark:text-slate-500 mt-4 block">
                          {formatDistanceToNow(new Date(post.createdAt), { addSuffix: true })}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl border border-slate-200/50 dark:border-white/10 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No recent activity found for this student.
            </p>
          </div>
        )}
      </motion.div>

      <AnimatePresence>
        {showEditModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
            onClick={() => setShowEditModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              className="w-full max-w-md bg-white dark:bg-slate-900/90 dark:backdrop-blur-xl border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl p-5 sm:p-6 max-h-[90vh] overflow-y-auto custom-scrollbar"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-slate-800 dark:text-white">Edit Profile Details</h3>
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleEditSubmit} className="flex flex-col gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    Bio
                  </label>
                  <textarea
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    placeholder="Tell us about yourself..."
                    maxLength={150}
                    rows={3}
                    className="w-full text-sm rounded-xl px-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-teal-500/50 resize-none transition-colors"
                  />
                  <div className="text-right text-[10px] text-slate-500 mt-0.5">
                    {editBio.length}/150
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    GitHub URL
                  </label>
                  <input
                    type="text"
                    value={editGithubUrl}
                    onChange={(e) => setEditGithubUrl(e.target.value)}
                    placeholder="github.com/username"
                    className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-teal-500/50 transition-colors"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    LinkedIn URL
                  </label>
                  <input
                    type="text"
                    value={editLinkedinUrl}
                    onChange={(e) => setEditLinkedinUrl(e.target.value)}
                    placeholder="linkedin.com/in/username"
                    className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-teal-500/50 transition-colors"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    Discord Username
                  </label>
                  <input
                    type="text"
                    value={editDiscordUsername}
                    onChange={(e) => setEditDiscordUsername(e.target.value)}
                    placeholder="username#1234 or username"
                    className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-teal-500/50 transition-colors"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    Portfolio URL
                  </label>
                  <input
                    type="text"
                    value={editPortfolioUrl}
                    onChange={(e) => setEditPortfolioUrl(e.target.value)}
                    placeholder="myportfolio.dev"
                    className="w-full text-sm rounded-xl px-3 py-2.5 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-teal-500/50 transition-colors"
                  />
                </div>

                <div className="flex gap-3 mt-2">
                  <button
                    type="button"
                    onClick={() => setShowEditModal(false)}
                    className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={updateMutation.isPending}
                    className="flex-1 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-600 text-slate-900 text-sm font-bold shadow-lg shadow-teal-500/20 disabled:opacity-50 transition-all flex items-center justify-center gap-1.5"
                  >
                    {updateMutation.isPending ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <span>Save Changes</span>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showAllSkills && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/20 dark:bg-slate-950/60 backdrop-blur-md animate-in fade-in duration-200" onClick={() => setShowAllSkills(false)}>
            <div 
              className="relative w-full max-w-lg p-6 shadow-2xl glass-modal rounded-3xl flex flex-col max-h-[80vh]" 
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6 shrink-0">
                <h3 className="text-sm font-black tracking-widest uppercase text-purple-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" />
                  Complete Skill Arsenal
                </h3>
                <button onClick={() => setShowAllSkills(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-200 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-300 dark:hover:bg-slate-700 transition-all">✕</button>
              </div>
              
              <div className="flex flex-wrap gap-2.5 overflow-y-auto pr-2 custom-scrollbar">
                {rawSkills.map((skillObj: any, idx: number) => {
                  const badge = getSkillBadge(skillObj.type || skillObj.name || skillObj);
                  return (
                    <span key={idx} className={`px-4 py-2 text-xs font-black tracking-widest border rounded-xl flex items-center gap-2 ${badge.color}`}>
                      {badge.label}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showProjectsModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/20 dark:bg-slate-950/60 backdrop-blur-md"
            onClick={() => setShowProjectsModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="relative w-full max-w-lg p-6 bg-[#0f172a]/90 backdrop-blur-xl border border-white/10 shadow-2xl rounded-2xl text-white flex flex-col max-h-[80vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6 shrink-0">
                <h3 className="text-sm font-black tracking-widest uppercase text-teal-400 flex items-center gap-2">
                  <Trophy size={16} className="text-teal-400" />
                  Completed Projects
                </h3>
                <button
                  onClick={() => setShowProjectsModal(false)}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-2.5 overflow-y-auto pr-2 custom-scrollbar">
                {(profileData as any).projects && (profileData as any).projects.length > 0 ? (
                  (profileData as any).projects.map((proj: any, idx: number) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-all duration-200 group"
                    >
                      <div className="flex flex-col min-w-0 pr-4">
                        <span className="text-sm font-semibold text-white tracking-wide truncate capitalize group-hover:text-teal-300 transition-colors">
                          {proj.name.replace(/-/g, " ")}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-1 truncate max-w-xs">
                          {proj.path}
                        </span>
                      </div>
                      <div className="flex flex-col items-end shrink-0">
                        <span className="text-xs font-bold text-teal-400">
                          +{formatXp(proj.amount)}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-1">
                          {new Date(proj.createdAt).toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center text-slate-400 py-8 text-sm">
                    No completed projects found.
                  </p>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
