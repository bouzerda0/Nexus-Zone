import { motion } from "framer-motion";
import { Link } from "react-router";
import { BarChart3, Users, ArrowLeft, Star, Target, Zap, CheckCircle2 } from "lucide-react";
import { trpc } from "@/providers/trpc";

function formatXp(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)} kB`;
  return `${xp} B`;
}

export default function Analytics() {
  const { data, isLoading } = trpc.zone01.getAnalytics.useQuery();

  return (
    <div className="min-h-screen px-6 py-8 max-w-[1200px] mx-auto">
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
          <h1 className="text-2xl font-bold text-foreground">Global Analytics</h1>
          <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
            Zone 01 Cohort Insights & Benchmarks
          </p>
        </div>
      </motion.div>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <BarChart3 className="animate-pulse text-purple-500/50" size={48} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          
          {/* System Overview */}
          <div className="col-span-1 lg:col-span-12 grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div className="rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-slate-500">Total Users Tracked</span>
                <Users size={18} className="text-purple-500" />
              </div>
              <p className="text-3xl font-bold">{data?.systemTotalUsers || 0}</p>
            </div>
            
            <div className="rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-slate-500">System Total XP</span>
                <Zap size={18} className="text-teal-500" />
              </div>
              <p className="text-3xl font-bold text-teal-600 dark:text-teal-400">
                {formatXp(data?.systemTotalXp || 0)}
              </p>
            </div>
            
            <div className="rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] flex items-center justify-center">
               <p className="text-sm text-slate-500 italic text-center">
                 Data is securely aggregated from synced Nexus Hub profiles.
               </p>
            </div>
          </div>

          {/* Cohort Leaderboard & Benchmarks */}
          <div className="col-span-1 lg:col-span-12 mt-6">
             <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 mb-6 flex items-center gap-2">
               <Target size={20} className="text-indigo-500" />
               Cohort Benchmarks
             </h2>
             
             <div className="bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 rounded-3xl overflow-hidden shadow-[0_8px_32px_rgba(0,0,0,0.05)]">
               <div className="overflow-x-auto">
                 <table className="w-full text-left border-collapse">
                   <thead>
                     <tr className="border-b border-slate-200 dark:border-slate-800">
                       <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Cohort</th>
                       <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Members</th>
                       <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Avg XP</th>
                       <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Avg Level</th>
                       <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Avg Audit Ratio</th>
                     </tr>
                   </thead>
                   <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                     {data?.cohorts.map((cohort: any, idx: number) => (
                       <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
                         <td className="px-6 py-4 whitespace-nowrap font-bold text-indigo-600 dark:text-indigo-400">
                           {cohort.cohort.toUpperCase()}
                         </td>
                         <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-700 dark:text-slate-300">
                           {cohort.count}
                         </td>
                         <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-teal-600 dark:text-teal-400">
                           {formatXp(cohort.avgXp)}
                         </td>
                         <td className="px-6 py-4 whitespace-nowrap">
                           <div className="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-500">
                             <Star size={14} />
                             {cohort.avgLevel}
                           </div>
                         </td>
                         <td className="px-6 py-4 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-500">
                              <CheckCircle2 size={14} />
                              {cohort.avgAuditRatio}
                            </div>
                         </td>
                       </tr>
                     ))}
                     {(!data?.cohorts || data.cohorts.length === 0) && (
                       <tr>
                         <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                           No cohort data available yet.
                         </td>
                       </tr>
                     )}
                   </tbody>
                 </table>
               </div>
             </div>
          </div>
          
        </div>
      )}
    </div>
  );
}
