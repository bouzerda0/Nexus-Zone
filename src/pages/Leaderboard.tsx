import { useState } from "react";
import { motion } from "framer-motion";
import { Link } from "react-router";
import { Trophy, Search, ArrowLeft, Star } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";

function formatXp(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)} kB`;
  return `${xp} B`;
}

export default function Leaderboard() {
  const [search, setSearch] = useState("");
  const { user } = useAuth();
  
  const { data, isLoading } = trpc.zone01.getLeaderboard.useQuery({
    limit: 100,
    offset: 0,
  });

  const students = data?.students || [];
  
  const filteredStudents = students.filter(s => 
    s.login.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen px-6 py-8 max-w-[1000px] mx-auto">
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center gap-3 mb-8"
      >
        <Link
          to="/hub"
          className="flex items-center gap-1.5 text-sm transition-colors hover:text-foreground"
          style={{ color: "hsl(var(--foreground) / 0.4)" }}
        >
          <ArrowLeft size={16} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Global Leaderboard</h1>
          <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
            Zone 01 Oujda Top Talents
          </p>
        </div>
      </motion.div>

      <div className="mb-6 relative">
        <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-slate-400" size={18} />
        <input
          type="text"
          placeholder="Search talents by login..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full bg-slate-100 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 text-sm rounded-2xl py-3 pl-12 pr-4 focus:outline-none focus:ring-2 focus:ring-purple-500/50 transition-all"
        />
      </div>

      <div className="bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 rounded-3xl overflow-hidden shadow-xl">
        {isLoading ? (
          <div className="flex justify-center items-center py-20">
            <Trophy className="animate-pulse text-purple-500/50" size={48} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Rank</th>
                  <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Talent</th>
                  <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Level</th>
                  <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider text-right">XP Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                {filteredStudents.map((student) => (
                  <tr 
                    key={student.login} 
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors ${student.login === user?.login ? 'bg-purple-50 dark:bg-purple-500/10' : ''}`}
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center justify-center w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 font-bold text-sm text-slate-600 dark:text-slate-300">
                        {student.rank === 1 ? '🥇' : student.rank === 2 ? '🥈' : student.rank === 3 ? '🥉' : student.rank}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <Link to={`/profile/${student.login}`} className="flex items-center gap-3 group">
                        {student.avatarUrl ? (
                          <img src={student.avatarUrl} alt={student.login} className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 object-cover" />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-500 to-indigo-500 flex items-center justify-center text-white font-bold">
                            {student.login.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="flex flex-col">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 group-hover:text-purple-500 transition-colors">
                            {student.login}
                          </span>
                          <span className="text-[10px] text-slate-500 uppercase tracking-wider">
                            {student.cohort || 'Unknown Cohort'}
                          </span>
                        </div>
                      </Link>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-300">
                        <Star size={14} className="text-amber-400" />
                        {student.level}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right">
                      <div className="flex items-center justify-end gap-2">
                        <span className="text-sm font-bold text-teal-600 dark:text-teal-400">
                          {formatXp(student.totalXp || 0)}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredStudents.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-6 py-12 text-center text-slate-500">
                      No talents found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
