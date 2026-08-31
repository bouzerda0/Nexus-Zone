import { useState, useEffect, useMemo } from "react";
import { Link } from "react-router";
import { motion } from "framer-motion";
import { Users, Code2, Github, Linkedin, Search } from "lucide-react";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const ACCENT = "#4c1d95";

const TALENTS_QUERY = `
query GetAcceptedTalentsStats {
  event_user(
    where: { 
      event: { path: { _eq: "/oujda/module" } }
      level: { _gt: 0 }
    }
    order_by: { level: desc }
    limit: 1000
  ) {
    userLogin
    level
    userAuditRatio
    createdAt
    publicUser {
      avatarUrl
    }
  }
}
`;

type Talent = {
  login: string;
  level: number;
  auditRatio: number;
  avatarUrl: string | null;
  createdAt: string;
};

const getTalentCohort = (dateString: string) => {
  if (!dateString) return "Unknown Cohort";
  const yyyyMm = dateString.substring(0, 7); // Extracts "YYYY-MM"
  switch (yyyyMm) {
    case "2024-04": return "Cohort 1";
    case "2024-07": return "Cohort 2";
    case "2024-09": return "Cohort 3";
    case "2024-12": return "Cohort 4";
    case "2025-06": return "Cohort 5";
    case "2025-11": return "Cohort 6";
    default: return "Cohort 6"; // Fallback for edge cases
  }
};

export default function Talents() {
  return <ErrorBoundary><TalentsPage /></ErrorBoundary>;
}

function TalentsPage() {
  const [talents, setTalents] = useState<Talent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const fetchTalents = async () => {
      setLoading(true);
      setError(null);
      try {
        const token = localStorage.getItem("jwt");
        if (!token) throw new Error("Authentication required");

        const res = await fetch("https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ query: TALENTS_QUERY }),
        });

        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);

        const json = await res.json();
        
        if (json.errors) {
          throw new Error(json.errors[0]?.message || "GraphQL Error");
        }

        const rawUsers = json.data?.event_user || [];
        
        // Deduplicate based on userLogin using reduce
        const uniqueTalentsMap = rawUsers.reduce((acc: Record<string, Talent>, current: any) => {
          if (!current.userLogin) return acc;
          const login = current.userLogin;
          const level = current.level || 0;
          const auditRatio = current.userAuditRatio || 0;
          const avatarUrl = current.publicUser?.avatarUrl || null;
          const createdAt = current.createdAt || "";
          
          if (!acc[login] || level > acc[login].level) {
            acc[login] = {
              login,
              level,
              auditRatio,
              avatarUrl,
              createdAt,
            };
          }
          return acc;
        }, {} as Record<string, Talent>);

        const parsedTalents = Object.values(uniqueTalentsMap) as Talent[];
        
        // Ensure sorted by level descending
        parsedTalents.sort((a, b) => b.level - a.level);

        setTalents(parsedTalents);
      } catch (err: any) {
        console.error("Fetch Talents Error:", err);
        setError(err.message || "An unexpected error occurred while fetching talents");
      } finally {
        setLoading(false);
      }
    };

    fetchTalents();
  }, []);

  const filteredTalents = useMemo(() => {
    if (!search.trim()) return talents;
    
    const searchStr = search.toLowerCase();
    return talents.filter(t => 
      t.login.toLowerCase().includes(searchStr)
    );
  }, [talents, search]);

  return (
    <div className="min-h-screen px-4 md:px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
        <Link to="/hub" className="transition-colors hover:text-foreground" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
        <span className="mx-2">/</span><span>Talent</span>
      </div>

      <div className="mb-8">
        <h1 className="text-4xl font-bold pl-4 !text-[#4c1d95]" style={{ borderLeft: `4px solid ${ACCENT}` }}>
          Talent Directory
        </h1>
        <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Discover and connect with {filteredTalents.length || "fellow"} Zone 01 Oujda talents
        </p>
      </div>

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
            placeholder="Search by username..."
            className="w-full bg-white/50 dark:bg-slate-900/50 backdrop-blur-xl border border-slate-300 dark:border-slate-700 rounded-full py-3.5 pl-12 pr-6 text-sm text-foreground outline-none transition-all duration-300 focus:border-purple-500/60 dark:focus:border-purple-500/60 focus:shadow-[0_0_20px_rgba(162,155,254,0.15)] placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
          {search && (
            <span className="absolute right-5 top-1/2 -translate-y-1/2 text-xs px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-500 font-medium">
              {filteredTalents.length} result{filteredTalents.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      </div>

      {error ? (
        <EmptyState title="Error Loading Talents" description={error} icon={Users} />
      ) : loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {[...Array(8)].map((_, i) => (
            <Skeleton key={i} className="h-[220px]" />
          ))}
        </div>
      ) : filteredTalents.length > 0 ? (
        <motion.div
          className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4"
          initial="hidden"
          animate="visible"
          variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.04 } } }}
        >
          {filteredTalents.map((talent) => (
            <TalentCard key={talent.login} talent={talent} />
          ))}
        </motion.div>
      ) : (
        <EmptyState
          title="No talents found"
          description={search ? `No talents match "${search}". Try a different search term.` : "No talents registered yet."}
          icon={Users}
        />
      )}
    </div>
  );
}

function TalentCard({ talent }: { talent: Talent }) {
  const joinedDate = talent.createdAt
    ? new Date(talent.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
    : 'Unknown Date';

  return (
    <motion.div
      variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}
    >
      <Link
        to={`/profile/${talent.login}`}
        className="block no-underline"
      >
        <div
          className="group relative flex flex-col items-center text-center p-4 bg-white/20 dark:bg-slate-800/20 backdrop-blur-xl border border-white/40 dark:border-slate-700/50 rounded-3xl hover:-translate-y-2 hover:shadow-2xl hover:bg-white/30 dark:hover:bg-slate-800/40 transition-all duration-300 h-full max-w-[260px] mx-auto w-full"
        >
          <img
            src={talent.avatarUrl || `https://ui-avatars.com/api/?name=${talent.login}&background=random`}
            onError={(e: any) => {
              e.target.src = `https://ui-avatars.com/api/?name=${talent.login}&background=random`;
            }}
            className="w-24 h-24 rounded-full object-cover mx-auto ring-2 ring-purple-500/30 group-hover:ring-purple-500 transition-all shadow-lg bg-white"
            alt={talent.login}
          />

          <h3 className="text-lg font-bold text-slate-800 dark:text-white mt-4 truncate w-full group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
            @{talent.login}
          </h3>
          
          <div className="flex flex-col items-center gap-1 mt-1 mb-3">
            <span className="text-xs font-semibold text-purple-600 dark:text-purple-400">
              {getTalentCohort(talent.createdAt)}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Joined: {joinedDate}
            </span>
          </div>
          
          <div className="flex flex-wrap justify-center items-center gap-2 mt-auto">
            <div className="text-[10px] font-semibold text-teal-700 bg-teal-100 dark:bg-teal-500/20 dark:text-teal-300 px-2.5 py-0.5 rounded-full shadow-sm border border-teal-200 dark:border-teal-500/30">
              Level: {talent.level}
            </div>
            <div className="text-[10px] font-semibold text-indigo-700 bg-indigo-100 dark:bg-indigo-500/20 dark:text-indigo-300 px-2.5 py-0.5 rounded-full shadow-sm border border-indigo-200 dark:border-indigo-500/30">
              Audit: {(talent.auditRatio ?? 0).toFixed(2)}
            </div>
          </div>

          <div className="flex items-center justify-center gap-4 border-t border-slate-200/50 dark:border-slate-700/50 w-full mt-4 pt-4">
            <Code2 size={16} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            <Github size={16} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
            <Linkedin size={16} className="text-slate-400 group-hover:text-purple-500 transition-colors" />
          </div>
        </div>
      </Link>
    </motion.div>
  );
}
