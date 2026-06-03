import { useState, useEffect, useRef } from "react";
import { motion, useSpring, useTransform, AnimatePresence } from "framer-motion";
import { trpc } from "@/providers/trpc";
import {
  TrendingUp,
  Zap,
  EyeOff,
  ArrowLeft,
  Loader2,
  Star,
  Trophy,
  CalendarDays,
  Github,
  Linkedin,
  MessageSquare,
  Globe,
  Edit,
  X,
} from "lucide-react";
import { Link, useParams } from "react-router";
import { useAuth } from "@/hooks/useAuth";

// ── XP level calculation ─────────────────────────────────────────────
function computeLevel(xp: number): { level: number; progress: number } {
  // Zone 01 uses a logarithmic level curve
  if (xp <= 0) return { level: 0, progress: 0 };
  const level = Math.floor(Math.log2(xp / 1000 + 1));
  const currentLevelXp = (Math.pow(2, level) - 1) * 1000;
  const nextLevelXp = (Math.pow(2, level + 1) - 1) * 1000;
  const progress = ((xp - currentLevelXp) / (nextLevelXp - currentLevelXp)) * 100;
  return { level, progress: Math.min(Math.max(progress, 0), 100) };
}

function formatXp(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)} kB`;
  return `${xp} B`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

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



// ── Bento Grid Cell wrapper ──────────────────────────────────────────
function BentoCell({
  children,
  className = "",
  delay = 0,
  glowColor = "rgba(0,180,216,0.08)",
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  glowColor?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 28 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
      className={`relative rounded-3xl overflow-hidden ${className}`}
      style={{
        background: "hsl(var(--foreground) / 0.04)",
        backdropFilter: "blur(24px)",
        WebkitBackdropFilter: "blur(24px)",
        border: "1px solid hsl(var(--foreground) / 0.07)",
        boxShadow: `0 8px 32px rgba(0,0,0,0.3), inset 0 1px 0 hsl(var(--foreground) / 0.04)`,
      }}
      whileHover={{
        borderColor: "rgba(0,180,216,0.25)",
        boxShadow: `0 12px 48px rgba(0,0,0,0.35), 0 0 60px ${glowColor}`,
      }}
    >
      {children}
    </motion.div>
  );
}

// ── Main Page Component ──────────────────────────────────────────────
export default function Zone01Profile() {
  const { login } = useParams<{ login: string }>();
  const [imgError, setImgError] = useState(false);
  const { user: currentUser } = useAuth();
  
  const [showEditModal, setShowEditModal] = useState(false);
  const [editBio, setEditBio] = useState("");
  const [editGithubUrl, setEditGithubUrl] = useState("");
  const [editLinkedinUrl, setEditLinkedinUrl] = useState("");
  const [editDiscordUsername, setEditDiscordUsername] = useState("");
  const [editPortfolioUrl, setEditPortfolioUrl] = useState("");
  const [editSkills, setEditSkills] = useState("");

  const { data: profileData, isLoading, error, refetch } = trpc.zone01.getProfile.useQuery(
    { login: login || "" },
    { enabled: !!login, retry: false }
  );

  useEffect(() => {
    if (profileData) {
      setEditBio(profileData.bio || "");
      setEditGithubUrl(profileData.githubUrl || "");
      setEditLinkedinUrl(profileData.linkedinUrl || "");
      setEditDiscordUsername(profileData.discordUsername || "");
      setEditPortfolioUrl(profileData.portfolioUrl || "");
      setEditSkills(profileData.skills || "");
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
      skills: editSkills,
    });
  };

  const level = profileData ? computeLevel(profileData.totalXp) : null;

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
            <h1 className="text-2xl font-bold text-foreground">Student Dashboard</h1>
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
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-5 auto-rows-min">
        {/* ── Profile Card (2×2) ──────────────────────────────── */}
        <BentoCell className="col-span-1 md:col-span-2 md:row-span-2 p-8" delay={0.05}>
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
            <div>
              <h2 className="text-2xl font-bold text-foreground mb-1">
                {profileData.firstName} {profileData.lastName}
              </h2>
              <p className="text-sm font-mono" style={{ color: "#00B4D8" }}>
                @{profileData.login}
              </p>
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
                Level {level?.level ?? 0}
              </span>
              <span
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full"
                style={{
                  background: "rgba(0,230,118,0.1)",
                  border: "1px solid rgba(0,230,118,0.2)",
                  color: "#00E676",
                }}
              >
                <Trophy size={12} />
                {profileData.recentTransactions.length}+ Projects
              </span>
            </div>

            {/* About & Socials Divider */}
            <div className="w-full h-px bg-slate-800/50 my-2" />

            {/* Bio Section */}
            {profileData.bio ? (
              <p className="text-sm text-slate-400 italic text-center px-4 line-clamp-2">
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
                  className="p-2 rounded-full bg-slate-800/30 text-slate-400 hover:bg-teal-500/10 hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300"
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
                  className="p-2 rounded-full bg-slate-800/30 text-slate-400 hover:bg-teal-500/10 hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300"
                  title="LinkedIn"
                >
                  <Linkedin size={18} />
                </a>
              )}
              {profileData.discordUsername && (
                <div
                  className="p-2 rounded-full bg-slate-800/30 text-slate-400 hover:bg-teal-500/10 hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300 relative group cursor-pointer"
                  onClick={() => {
                    navigator.clipboard.writeText(profileData.discordUsername || "");
                    alert("Discord username copied to clipboard!");
                  }}
                >
                  <MessageSquare size={18} />
                  <span className="absolute bottom-full mb-2 hidden group-hover:block bg-slate-900 border border-slate-700 text-xs px-2 py-1 rounded text-white whitespace-nowrap">
                    {profileData.discordUsername} (Click to copy)
                  </span>
                </div>
              )}
              {profileData.portfolioUrl && (
                <a
                  href={profileData.portfolioUrl.startsWith("http") ? profileData.portfolioUrl : `https://${profileData.portfolioUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-full bg-slate-800/30 text-slate-400 hover:bg-teal-500/10 hover:text-teal-400 border border-transparent hover:border-teal-500/30 transition-all duration-300"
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
            {profileData.skills && profileData.skills.trim() && (
              <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                {profileData.skills
                  .split(",")
                  .map((s: string) => s.trim())
                  .filter(Boolean)
                  .map((skill: string) => (
                    <span
                      key={skill}
                      className="px-3 py-1 text-xs font-medium bg-slate-800/50 text-slate-300 border border-slate-700/50 rounded-lg"
                    >
                      {skill}
                    </span>
                  ))}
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
        </BentoCell>

        {/* ── XP Total Card ──────────────────────────────────── */}
        <BentoCell className="col-span-1 p-6" delay={0.1} glowColor="rgba(0,230,118,0.08)">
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
        </BentoCell>

        {/* ── Level Card ─────────────────────────────────────── */}
        <BentoCell className="col-span-1 p-6" delay={0.15} glowColor="rgba(162,155,254,0.08)">
          <div className="flex flex-col h-full justify-between gap-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
                Current Level
              </span>
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(162,155,254,0.1)" }}
              >
                <Zap size={16} color="#A29BFE" />
              </div>
            </div>
            <div>
              <p className="text-4xl font-bold text-foreground tracking-tight">
                {level?.level ?? 0}
              </p>
              {/* Progress bar to next level */}
              <div className="mt-3">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px]" style={{ color: "hsl(var(--foreground) / 0.35)" }}>
                    Progress
                  </span>
                  <span className="text-[10px] font-mono" style={{ color: "#A29BFE" }}>
                    {(level?.progress ?? 0).toFixed(0)}%
                  </span>
                </div>
                <div
                  className="w-full h-1.5 rounded-full overflow-hidden"
                  style={{ background: "hsl(var(--foreground) / 0.06)" }}
                >
                  <motion.div
                    className="h-full rounded-full"
                    style={{
                      background: "linear-gradient(90deg, #A29BFE, #6C5CE7)",
                    }}
                    initial={{ width: 0 }}
                    animate={{ width: `${level?.progress ?? 0}%` }}
                    transition={{ duration: 1.2, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  />
                </div>
              </div>
            </div>
          </div>
        </BentoCell>

        {/* ── Recent XP Transactions (spans 2 cols) ──────────── */}
        <BentoCell className="col-span-1 md:col-span-2 lg:col-span-2 p-6" delay={0.2}>
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <CalendarDays size={16} style={{ color: "hsl(var(--foreground) / 0.4)" }} />
              <span className="text-sm font-semibold text-foreground">Recent XP Gains</span>
            </div>
            <span className="text-[10px] px-2 py-0.5 rounded-full" style={{
              background: "rgba(0,180,216,0.1)",
              color: "#00B4D8",
              border: "1px solid rgba(0,180,216,0.15)",
            }}>
              Last {profileData.recentTransactions.length} projects
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {profileData.recentTransactions.length === 0 ? (
              <p className="text-sm text-center py-6" style={{ color: "hsl(var(--foreground) / 0.3)" }}>
                No XP transactions found
              </p>
            ) : (
              profileData.recentTransactions.map((tx: any, i: number) => (
                <motion.div
                  key={`${tx.project}-${i}`}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.3 + i * 0.05 }}
                  className="flex items-center justify-between py-2.5 px-3 rounded-xl transition-colors duration-150"
                  style={{ background: "hsl(var(--foreground) / 0.02)" }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "hsl(var(--foreground) / 0.05)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "hsl(var(--foreground) / 0.02)";
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-7 h-7 rounded-lg flex-shrink-0 flex items-center justify-center text-[10px] font-bold"
                      style={{
                        background: "rgba(0,180,216,0.1)",
                        color: "#00B4D8",
                      }}
                    >
                      {i + 1}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">
                        {tx.project}
                      </p>
                      <p className="text-[10px]" style={{ color: "hsl(var(--foreground) / 0.3)" }}>
                        {formatDate(tx.createdAt)}
                      </p>
                    </div>
                  </div>
                  <span
                    className="text-xs font-mono font-semibold flex-shrink-0 ml-3"
                    style={{ color: "#00E676" }}
                  >
                    +{formatXp(tx.amount)}
                  </span>
                </motion.div>
              ))
            )}
          </div>
        </BentoCell>

        {/* ── XP Breakdown Mini Card ─────────────────────────── */}
        <BentoCell className="col-span-1 lg:col-span-2 p-6" delay={0.25} glowColor="rgba(253,203,110,0.08)">
          <div className="flex items-center gap-2 mb-4">
            <Zap size={14} style={{ color: "hsl(var(--foreground) / 0.4)" }} />
            <span className="text-sm font-semibold text-foreground">XP Breakdown</span>
          </div>

          {/* Visual bar chart of top 5 projects by XP */}
          <div className="flex flex-col gap-3">
            {profileData.recentTransactions.slice(0, 5).map((tx: any, i: number) => {
              const maxXp = Math.max(
                ...profileData.recentTransactions.slice(0, 5).map((t: any) => t.amount)
              );
              const barWidth = maxXp > 0 ? (tx.amount / maxXp) * 100 : 0;
              const barColors = [
                "#00B4D8",
                "#00E676",
                "#A29BFE",
                "#FDCB6E",
                "#E17055",
              ];

              return (
                <div key={`bar-${tx.project}-${i}`} className="flex items-center gap-3">
                  <span
                    className="text-[10px] w-20 truncate text-right flex-shrink-0"
                    style={{ color: "hsl(var(--foreground) / 0.5)" }}
                  >
                    {tx.project}
                  </span>
                  <div
                    className="flex-1 h-2 rounded-full overflow-hidden"
                    style={{ background: "hsl(var(--foreground) / 0.04)" }}
                  >
                    <motion.div
                      className="h-full rounded-full"
                      style={{ background: barColors[i % barColors.length] }}
                      initial={{ width: 0 }}
                      animate={{ width: `${barWidth}%` }}
                      transition={{
                        duration: 0.8,
                        delay: 0.5 + i * 0.1,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                    />
                  </div>
                  <span
                    className="text-[10px] font-mono flex-shrink-0 w-14 text-right"
                    style={{ color: barColors[i % barColors.length] }}
                  >
                    {formatXp(tx.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        </BentoCell>
      </div>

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

                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    Skills (Comma-separated)
                  </label>
                  <input
                    type="text"
                    value={editSkills}
                    onChange={(e) => setEditSkills(e.target.value)}
                    placeholder="React, TypeScript, Node.js"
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
    </div>
  );
}
