import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  CheckCircle2,
  AlertCircle,
  Moon,
  Trophy,
  MapPin,
  Clock,
  Users,
  Check,
  TrophyIcon,
  CircleDot,
  Loader2,
} from "lucide-react";
import { format } from "date-fns";
import { EmptyState } from "@/components/EmptyState";
import { WeatherWidget } from "@/components/WeatherWidget";

export default function SpiritArena() {

  const [showCreateMatch, setShowCreateMatch] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const [viewPlayersForMatch, setViewPlayersForMatch] = useState<any | null>(null);
  const [editingMatch, setEditingMatch] = useState<any | null>(null);
  const [showTeamSelectMatch, setShowTeamSelectMatch] = useState<any | null>(null);
 
   const utils = trpc.useUtils();
   const isDemo = localStorage.getItem("is_demo_mode") === "true";
   const { data: prayerTimes, isLoading: prayerLoading } = trpc.spirit.prayerTimes.useQuery(undefined, { enabled: !isDemo });
   const { data: todayMatch, isLoading: matchLoading } = trpc.spirit.matchToday.useQuery(undefined, { enabled: !isDemo });
   const { data: upcomingMatches } = trpc.spirit.matchUpcoming.useQuery(undefined, { enabled: !isDemo });
 
   const joinMutation = trpc.spirit.joinMatch.useMutation({
     onSuccess: (data) => {
       setToast({ message: data.message, type: "success" });
       setShowTeamSelectMatch(null);
       utils.spirit.matchToday.invalidate();
       utils.spirit.matchUpcoming.invalidate();
       setTimeout(() => setToast(null), 3000);
     },
     onError: (err) => {
       setToast({ message: err.message, type: "error" });
       setTimeout(() => setToast(null), 3000);
     },
   });
  const leaveMutation = trpc.spirit.leaveMatch.useMutation({
    onSuccess: () => {
      setToast({ message: "Left the match", type: "success" });
      utils.spirit.matchToday.invalidate();
      utils.spirit.matchUpcoming.invalidate();
      setTimeout(() => setToast(null), 3000);
    },
  });
  const cancelMutation = trpc.spirit.cancelMatch.useMutation({
    onSuccess: () => {
      setToast({ message: "Match cancelled", type: "success" });
      utils.spirit.matchToday.invalidate();
      utils.spirit.matchUpcoming.invalidate();
      setTimeout(() => setToast(null), 3000);
    },
  });

  const { user } = useAuth();

  const prayers = [
    { name: "Fajr", time: prayerTimes?.fajr, icon: Moon },
    { name: "Dhuhr", time: prayerTimes?.dhuhr, icon: CircleDot },
    { name: "Asr", time: prayerTimes?.asr, icon: CircleDot },
    { name: "Maghrib", time: prayerTimes?.maghrib, icon: Moon },
    { name: "Isha", time: prayerTimes?.isha, icon: Moon },
  ];

  const now = new Date();
  const currentHour = now.getHours() + now.getMinutes() / 60;
  const findCurrentPrayer = () => {
    if (!prayerTimes) return -1;
    const times = prayers.map((p) => {
      if (!p.time) return 0;
      const [h, m] = p.time.split(":").map(Number);
      return h + m / 60;
    });
    for (let i = times.length - 1; i >= 0; i--) {
      if (currentHour >= times[i]) return i;
    }
    return -1;
  };
  const currentPrayerIdx = findCurrentPrayer();
  const nextPrayerIdx = currentPrayerIdx + 1 < prayers.length ? currentPrayerIdx + 1 : 0;

  const allMatches = [...(todayMatch ? [todayMatch] : []), ...(upcomingMatches || [])];
  const matches = Array.from(new Map(allMatches.map(m => [m.id, m])).values());

  return (
    <div className="min-h-screen px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      <AnimatePresence>
        {toast && (
          <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 right-6 z-50 glass-card px-4 py-3 flex items-center gap-2"
            style={{ borderLeft: `3px solid ${toast.type === "success" ? "#55EFC4" : "#E17055"}` }}>
            {toast.type === "success" ? <CheckCircle2 size={16} color="#55EFC4" /> : <AlertCircle size={16} color="#E17055" />}
            <span className="text-sm text-foreground">{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mb-8">
        <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
          <Link to="/hub" className="hover:text-foreground transition-colors" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
          <span className="mx-2">/</span>
          <span>Spirit & Arena</span>
        </div>
        <div>
          <h1 className="text-4xl font-bold text-foreground module-header-border-spirit pl-4">Nexus Spirit & Arena</h1>
          <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>Stay grounded, stay active</p>
        </div>
      </div>

      {/* Two-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Left Column */}
        <div className="flex flex-col gap-6">
          {/* Prayer Times */}
          <div className="glass-card p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: "rgba(85,239,196,0.15)" }}>
              <Moon size={20} color="#55EFC4" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-foreground">Today's Prayer Times</h2>
              <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Oujda, Morocco · {prayerTimes?.date ? format(new Date(prayerTimes.date), "EEEE, MMM d") : format(new Date(), "EEEE, MMM d")}</p>
            </div>
          </div>

          {prayerLoading ? (
            <div className="flex flex-col gap-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-12 rounded-lg animate-pulse" style={{ background: "hsl(var(--foreground) / 0.03)" }} />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {prayers.map((prayer, idx) => {
                const isPassed = idx < currentPrayerIdx;
                const isCurrent = idx === nextPrayerIdx;
                const Icon = prayer.icon;

                return (
                  <div key={prayer.name}
                    className="flex items-center justify-between px-4 py-3 rounded-xl transition-all"
                    style={{
                      background: isCurrent ? "rgba(85,239,196,0.08)" : "transparent",
                      borderLeft: isCurrent ? "3px solid #55EFC4" : "3px solid transparent",
                    }}>
                    <div className="flex items-center gap-3">
                      <Icon size={16} style={{ color: isCurrent ? "#55EFC4" : isPassed ? "hsl(var(--foreground) / 0.3)" : "hsl(var(--foreground) / 0.5)" }} />
                      <span className="text-base" style={{ color: isPassed ? "hsl(var(--foreground) / 0.4)" : "hsl(var(--foreground))" }}>{prayer.name}</span>
                      {isPassed && <Check size={14} color="rgba(85,239,196,0.5)" />}
                    </div>
                    <span className="text-lg font-medium" style={{ color: isCurrent ? "#55EFC4" : isPassed ? "hsl(var(--foreground) / 0.4)" : "hsl(var(--foreground) / 0.8)" }}>
                      {prayer.time}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-xs mt-4" style={{ color: "hsl(var(--foreground) / 0.3)" }}>Times calculated for Oujda</p>
        </div>

        {/* Weather Widget */}
        <WeatherWidget />
      </div>

      {/* Arena - Week's Matches */}
        <div>
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: "rgba(85,239,196,0.15)" }}>
                <Trophy size={20} color="#55EFC4" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-foreground">Week's Matches</h2>
              </div>
            </div>
            <button onClick={() => setShowCreateMatch(true)}
              className="h-10 px-4 rounded-xl text-sm font-medium transition-all hover:shadow-lg"
              style={{ background: "#55EFC4", color: "#0A0A0F" }}>
              Create Match
            </button>
          </div>

          {isDemo ? (
            <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Trophy} className="mt-8" />
          ) : matchLoading ? (
            <div className="h-32 rounded-lg animate-pulse" style={{ background: "hsl(var(--foreground) / 0.03)" }} />
          ) : matches.length > 0 ? (
            <div className="flex flex-col gap-6">
               {matches.map((match) => {

                 const isMatchOwner = match.userId === user?.id;
 
                 const teamAPlayers = match.players?.filter((p: any) => p.team === "A") || [];
                 const teamBPlayers = match.players?.filter((p: any) => p.team === "B") || [];
                 const currentUserPlayer = match.players?.find((p: any) => p.userId === user?.id);
                 const userJoinedTeam = currentUserPlayer?.team;
 
                 return (
                   <div key={match.id} className="glass-card p-8">
                     <div className="flex flex-col gap-4">
                       <div className="flex items-center justify-between">
                         <span className="text-xs font-semibold uppercase px-3 py-1 rounded-md"
                           style={{
                             background: match.matchType === "football" ? "rgba(52,211,153,0.15)" : "rgba(108,92,231,0.15)",
                             color: match.matchType === "football" ? "#34d399" : "#A29BFE"
                           }}>
                           {match.matchType}
                         </span>
                         <span className="text-xs px-2 py-1 rounded-md" style={{ background: "rgba(52,211,153,0.1)", color: "#34d399" }}>Scheduled</span>
                       </div>
 
                       {/* VERSUS LAYOUT */}
                       <div className="flex justify-between items-center w-full py-6 px-2 md:px-6">
                         {/* Team A */}
                         <div className="flex flex-col items-center gap-3">
                           <div className="w-16 h-16 bg-slate-800 dark:bg-slate-900 rounded-full flex items-center justify-center border border-slate-700 shadow-lg text-2xl font-bold text-slate-300">
                             {match.teamA ? match.teamA.charAt(0).toUpperCase() : '?'}
                           </div>
                           <h3 className="text-lg font-bold text-slate-800 dark:text-white mt-3">{match.teamA || 'TBA'}</h3>
                         </div>
 
                         {/* VS Badge */}
                         <div className="bg-teal-500/10 dark:bg-teal-500/20 text-teal-600 dark:text-teal-400 border border-teal-500/30 rounded-full px-4 py-2 font-black text-xl italic shadow-sm dark:shadow-[0_0_15px_rgba(20,184,166,0.2)]">
                           VS
                         </div>
 
                         {/* Team B */}
                         <div className="flex flex-col items-center gap-3">
                           <div className="w-16 h-16 bg-slate-800 dark:bg-slate-900 rounded-full flex items-center justify-center border border-slate-700 shadow-lg text-2xl font-bold text-slate-300">
                             {match.teamB ? match.teamB.charAt(0).toUpperCase() : '?'}
                           </div>
                           <h3 className="text-lg font-bold text-slate-800 dark:text-white mt-3">{match.teamB || 'TBA'}</h3>
                         </div>
                       </div>
 
                       {/* TEAMS PARTICIPANTS SPLIT */}
                       <div className="grid grid-cols-1 md:grid-cols-2 gap-4 my-2">
                         {/* Team A Grid */}
                         <div className="p-4 rounded-2xl bg-indigo-500/5 border border-indigo-500/10 shadow-[0_0_15px_rgba(99,102,241,0.05)]">
                           <div className="flex justify-between items-center mb-3">
                             <span className="text-xs font-bold text-indigo-400 uppercase tracking-wider">{match.teamA || "Team A"}</span>
                             <span className="text-xs font-semibold text-slate-400">{teamAPlayers.length} / 6</span>
                           </div>
                           <div className="flex flex-wrap gap-2">
                             {Array.from({ length: 6 }).map((_, i) => {
                               const player = teamAPlayers[i];
                               if (player) {
                                 return player.user?.avatarUrl ? (
                                   <img key={i} src={player.user.avatarUrl} alt={player.user.login} className="w-8 h-8 rounded-full border border-indigo-500/30 object-cover" title={player.user.login} />
                                 ) : (
                                   <div key={i} className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[10px] font-bold text-white border border-indigo-500/30 shadow-md" title={player?.user?.login || "Player"}>
                                     {player?.user?.login?.[0]?.toUpperCase() || "?"}
                                   </div>
                                 );
                               }
                               return (
                                 <div key={i} className="w-8 h-8 rounded-full border border-dashed border-indigo-500/20 bg-indigo-500/5 flex items-center justify-center text-[10px] text-indigo-500/30 font-semibold select-none">
                                   +
                                 </div>
                               );
                             })}
                           </div>
                         </div>
 
                         {/* Team B Grid */}
                         <div className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/10 shadow-[0_0_15px_rgba(244,63,94,0.05)]">
                           <div className="flex justify-between items-center mb-3">
                             <span className="text-xs font-bold text-rose-400 uppercase tracking-wider">{match.teamB || "Team B"}</span>
                             <span className="text-xs font-semibold text-slate-400">{teamBPlayers.length} / 6</span>
                           </div>
                           <div className="flex flex-wrap gap-2">
                             {Array.from({ length: 6 }).map((_, i) => {
                               const player = teamBPlayers[i];
                               if (player) {
                                 return player.user?.avatarUrl ? (
                                   <img key={i} src={player.user.avatarUrl} alt={player.user.login} className="w-8 h-8 rounded-full border border-rose-500/30 object-cover" title={player.user.login} />
                                 ) : (
                                   <div key={i} className="w-8 h-8 rounded-full bg-gradient-to-br from-rose-500 to-orange-600 flex items-center justify-center text-[10px] font-bold text-white border border-rose-500/30 shadow-md" title={player?.user?.login || "Player"}>
                                     {player?.user?.login?.[0]?.toUpperCase() || "?"}
                                   </div>
                                 );
                               }
                               return (
                                 <div key={i} className="w-8 h-8 rounded-full border border-dashed border-rose-500/20 bg-rose-500/5 flex items-center justify-center text-[10px] text-rose-500/30 font-semibold select-none">
                                   +
                                 </div>
                               );
                             })}
                           </div>
                         </div>
                       </div>
 
                       {/* MATCH DETAILS ROW */}
                       <div className="flex flex-wrap items-center gap-4 md:gap-6 text-sm text-slate-600 dark:text-slate-400 justify-center bg-slate-100 dark:bg-slate-800/30 py-3 px-4 rounded-xl mt-2 border border-slate-200 dark:border-slate-700/50">
                         <div className="flex items-center gap-2"><MapPin size={16} className="text-slate-500" />{match.location}</div>
                         <div className="flex items-center gap-2 bg-white/50 dark:bg-slate-900/50 px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 shadow-sm">
                           <Clock size={16} className="text-teal-500" />
                           <span className="font-medium text-slate-700 dark:text-slate-300">{match.matchDay === "FRIDAY" ? "Friday" : "Saturday"}</span>
                           <span className="text-slate-300 dark:text-slate-600 mx-1">•</span>
                           <span className="font-bold text-slate-800 dark:text-white">{match.matchTime || "18:00"}</span>
                         </div>
                         <button type="button" onClick={() => setViewPlayersForMatch(match)} className="flex items-center gap-1.5 hover:bg-slate-200/50 dark:hover:bg-slate-700/50 p-1.5 -m-1.5 rounded-lg transition-colors cursor-pointer text-slate-600 dark:text-slate-400">
                           <Users size={16} className="text-slate-500" />
                           {match._count?.players ?? match.players?.length ?? 0}/{match.maxPlayers} players
                         </button>
                       </div>
 
                       {match.notes && (
                         <p className="text-xs italic text-center mt-2 text-slate-500 dark:text-slate-400">"{match.notes}"</p>
                       )}
 
                       {/* Actions */}
                       <div className="flex flex-col sm:flex-row gap-2 mt-4">
                         {currentUserPlayer ? (
                           <div className="flex flex-col gap-2 flex-1">
                             <div className="text-xs font-semibold text-center py-2 rounded-xl bg-slate-100 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 border border-slate-200/50 dark:border-slate-700/50">
                               Playing for Team {userJoinedTeam === "A" ? (match.teamA || "A") : (match.teamB || "B")}
                             </div>
                             <button onClick={() => leaveMutation.mutate({ matchId: match.id })}
                               className="w-full h-10 rounded-xl text-sm font-medium transition-all"
                               style={{ background: "rgba(239,68,68,0.15)", color: "#ef4444", border: "1px solid rgba(239,68,68,0.3)" }}>
                               Leave Match
                             </button>
                           </div>
                         ) : (
                           <button onClick={() => setShowTeamSelectMatch(match)}
                             disabled={joinMutation.isPending || (match._count?.players ?? match.players?.length ?? 0) >= match.maxPlayers}
                             className="flex-1 h-10 rounded-xl text-sm font-medium transition-all hover:shadow-lg disabled:opacity-40"
                             style={{ background: "#55EFC4", color: "#0A0A0F" }}>
                             {joinMutation.isPending ? "Joining..." : (match._count?.players ?? match.players?.length ?? 0) >= match.maxPlayers ? "Full" : "Join Match"}
                           </button>
                         )}
                         {isMatchOwner && (
                           <div className="flex gap-2">
                             <button onClick={() => setEditingMatch(match)}
                               className="h-10 px-5 rounded-xl text-sm font-bold transition-all border border-teal-500/30 text-teal-500 hover:bg-teal-500/10">
                               Edit
                             </button>
                             <button onClick={() => cancelMutation.mutate({ matchId: match.id })}
                               className="h-10 px-4 rounded-xl text-sm font-medium transition-all"
                               style={{ background: "rgba(239,68,68,0.1)", color: "#ef4444" }}>
                               Cancel
                             </button>
                           </div>
                         )}
                       </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="glass-card p-8 flex flex-col items-center py-8">
              <div className="w-20 h-20 rounded-full flex items-center justify-center mb-4" style={{ background: "rgba(85,239,196,0.08)" }}>
                <TrophyIcon size={40} color="rgba(85,239,196,0.3)" />
              </div>
              <h3 className="text-lg font-medium text-foreground mb-2">No match scheduled</h3>
              <p className="text-sm text-center mb-6" style={{ color: "hsl(var(--foreground) / 0.5)" }}>No match scheduled for today. Be the first to organize one!</p>
              <button onClick={() => setShowCreateMatch(true)}
                className="w-full h-10 rounded-xl text-sm font-medium transition-all hover:shadow-lg"
                style={{ background: "#55EFC4", color: "#0A0A0F" }}>
                Create Match
              </button>
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
         {showCreateMatch && <CreateMatchModal onClose={() => setShowCreateMatch(false)} setToast={setToast} />}
         {viewPlayersForMatch && <MatchPlayersModal match={viewPlayersForMatch} onClose={() => setViewPlayersForMatch(null)} />}
         {editingMatch && <EditMatchModal match={editingMatch} onClose={() => setEditingMatch(null)} setToast={setToast} />}
         {showTeamSelectMatch && (
           <TeamSelectModal
             match={showTeamSelectMatch}
             onClose={() => setShowTeamSelectMatch(null)}
             onConfirm={(team) => joinMutation.mutate({ matchId: showTeamSelectMatch.id, team })}
             isPending={joinMutation.isPending}
           />
         )}
       </AnimatePresence>
     </div>
   );
 }

function CreateMatchModal({ onClose, setToast }: { onClose: () => void; setToast: (t: { message: string; type: "success" | "error" }) => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState({
    matchType: "football" as "football" | "basketball",
    teamA: "",
    teamB: "",
    location: "",
    matchDay: "FRIDAY" as "FRIDAY" | "SATURDAY",
    matchTime: "18:00",
    maxPlayers: "10",
    notes: "",
  });
  const [selectedTeam, setSelectedTeam] = useState<'TEAM_A' | 'TEAM_B'>('TEAM_A');

  const createMutation = trpc.spirit.createMatch.useMutation({
    onSuccess: async () => {
      await utils.spirit.matchToday.invalidate();
      await utils.spirit.matchUpcoming.invalidate();
      onClose();
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.location || !form.matchDay || !form.teamA || !form.teamB || !form.matchTime) return;
    createMutation.mutate({
      matchType: form.matchType,
      location: form.location,
      matchDay: form.matchDay,
      matchTime: form.matchTime,
      maxPlayers: Number(form.maxPlayers) || 10,
      notes: form.notes || undefined,
      teamA: form.teamA,
      teamB: form.teamB,
      creatorTeam: selectedTeam,
    });
  };

  const inputClass = "w-full bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2.5 text-slate-900 dark:text-white focus:ring-2 focus:ring-teal-500 outline-none transition-all";

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="w-full max-w-md bg-white dark:bg-slate-900/90 dark:backdrop-blur-xl border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl p-5 sm:p-6 max-h-[90vh] overflow-y-auto custom-scrollbar" onClick={(e) => e.stopPropagation()}>

        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2">
            <Trophy className="w-5 h-5 text-teal-500" />
            <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">Create Match</h2>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {/* Match Type Selector */}
          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Match Type</label>
            <div className="flex p-1 gap-1 bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl">
              {(["football", "basketball"] as const).map((t) => (
                <button key={t} type="button" onClick={() => setForm({ ...form, matchType: t })}
                  className={`flex-1 h-11 rounded-lg text-sm font-medium transition-all ${form.matchType === t
                    ? "bg-white dark:bg-slate-700 shadow-sm text-teal-600 dark:text-teal-400 border border-slate-200 dark:border-slate-600"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 border border-transparent"
                    }`}>
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Team A Name</label>
              <input type="text" value={form.teamA} onChange={(e) => setForm({ ...form, teamA: e.target.value })} className={inputClass} placeholder="e.g. Red Team" />
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Team B Name</label>
              <input type="text" value={form.teamB} onChange={(e) => setForm({ ...form, teamB: e.target.value })} className={inputClass} placeholder="e.g. Blue Team" />
            </div>
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Location</label>
            <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputClass} placeholder="e.g. Campus Stadium" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Match Day</label>
              <div className="flex p-1 gap-1 bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl">
                {(["FRIDAY", "SATURDAY"] as const).map((day) => (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setForm({ ...form, matchDay: day })}
                    className={`flex-1 h-11 rounded-lg text-sm font-medium transition-all ${form.matchDay === day
                      ? "bg-white dark:bg-slate-700 shadow-sm text-teal-600 dark:text-teal-400 border border-slate-200 dark:border-slate-600"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 border border-transparent"
                      }`}
                  >
                    {day === "FRIDAY" ? "Friday" : "Saturday"}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Time</label>
                <input type="time" value={form.matchTime} onChange={(e) => setForm({ ...form, matchTime: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Max Players</label>
                <input type="number" value={form.maxPlayers} onChange={(e) => setForm({ ...form, maxPlayers: e.target.value })} className={inputClass} min={2} max={22} />
              </div>
            </div>
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Notes (optional)</label>
            <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${inputClass} h-24 resize-none`} placeholder="Any additional info..." />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Choose Your Team</label>
            <div className="flex p-1 mb-6 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl w-full">
              <button
                type="button"
                onClick={() => setSelectedTeam('TEAM_A')}
                className={selectedTeam === 'TEAM_A'
                  ? "w-1/2 py-3 text-sm font-bold rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)] transition-all duration-300"
                  : "w-1/2 py-3 text-sm font-medium rounded-lg text-slate-500 dark:text-gray-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/5 transition-all duration-300"
                }
              >
                Join {form.teamA || "Team A"}
              </button>
              <button
                type="button"
                onClick={() => setSelectedTeam('TEAM_B')}
                className={selectedTeam === 'TEAM_B'
                  ? "w-1/2 py-3 text-sm font-bold rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)] transition-all duration-300"
                  : "w-1/2 py-3 text-sm font-medium rounded-lg text-slate-500 dark:text-gray-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/5 transition-all duration-300"
                }
              >
                Join {form.teamB || "Team B"}
              </button>
            </div>
          </div>

          <button type="submit" disabled={createMutation.isPending || !form.location || !form.matchDay || !form.teamA || !form.teamB}
            className="w-full bg-teal-500 hover:bg-teal-600 text-white font-medium h-11 rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed mt-2">
            {createMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            {createMutation.isPending ? "Creating Match..." : "Create Match"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}

function MatchPlayersModal({ match, onClose }: { match: any; onClose: () => void }) {
  const players = match.players || [];
  
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/60 backdrop-blur-sm"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="w-full max-w-lg bg-white/90 dark:bg-slate-900/95 dark:backdrop-blur-xl border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl p-5 sm:p-7 max-h-[90vh] overflow-y-auto custom-scrollbar" onClick={(e) => e.stopPropagation()}>
        
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-teal-500" />
            <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">Match Players</h2>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium">
              {players.length}/{match.maxPlayers} Joined
            </span>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="max-h-[400px] overflow-y-auto pr-1 flex flex-col gap-6">
          {players.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {/* Team A column */}
              <div>
                <h3 className="text-sm font-bold text-indigo-400 uppercase tracking-wider mb-3 pb-1 border-b border-indigo-500/20">{match.teamA || "Team A"}</h3>
                <div className="flex flex-col gap-2">
                  {players.filter((p: any) => p.team === "A").map((player: any) => {
                    const userData = player.user || player;
                    const name = userData.username || userData.name || "Unknown Player";
                    const initial = name.charAt(0).toUpperCase();
                    return (
                      <div key={player.id} className="flex items-center gap-3 p-2 rounded-xl bg-indigo-500/5 border border-indigo-500/10">
                        <div className="w-8 h-8 rounded-full bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500 font-bold text-xs overflow-hidden">
                          {userData.image ? (
                            <img src={userData.image} alt={name} className="w-full h-full object-cover rounded-full" />
                          ) : (
                            initial
                          )}
                        </div>
                        <div className="truncate">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{name}</p>
                        </div>
                      </div>
                    );
                  })}
                  {players.filter((p: any) => p.team === "A").length === 0 && (
                    <p className="text-xs text-slate-500 italic py-2">No players joined yet</p>
                  )}
                </div>
              </div>
 
              {/* Team B column */}
              <div>
                <h3 className="text-sm font-bold text-rose-400 uppercase tracking-wider mb-3 pb-1 border-b border-rose-500/20">{match.teamB || "Team B"}</h3>
                <div className="flex flex-col gap-2">
                  {players.filter((p: any) => p.team === "B").map((player: any) => {
                    const userData = player.user || player;
                    const name = userData.username || userData.name || "Unknown Player";
                    const initial = name.charAt(0).toUpperCase();
                    return (
                      <div key={player.id} className="flex items-center gap-3 p-2 rounded-xl bg-rose-500/5 border border-rose-500/10">
                        <div className="w-8 h-8 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500 font-bold text-xs overflow-hidden">
                          {userData.image ? (
                            <img src={userData.image} alt={name} className="w-full h-full object-cover rounded-full" />
                          ) : (
                            initial
                          )}
                        </div>
                        <div className="truncate">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{name}</p>
                        </div>
                      </div>
                    );
                  })}
                  {players.filter((p: any) => p.team === "B").length === 0 && (
                    <p className="text-xs text-slate-500 italic py-2">No players joined yet</p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center py-8 text-center">
              <Users size={32} className="text-slate-300 dark:text-slate-700 mb-2" />
              <p className="text-sm text-slate-500 dark:text-slate-400">No players have joined yet</p>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

function EditMatchModal({ match, onClose, setToast }: { match: any; onClose: () => void; setToast: (t: { message: string; type: "success" | "error" }) => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState({
    matchType: (match.matchType || "football") as "football" | "basketball",
    teamA: match.teamA || "",
    teamB: match.teamB || "",
    location: match.location || "",
    matchDay: (match.matchDay || "FRIDAY") as "FRIDAY" | "SATURDAY",
    matchTime: match.matchTime || "18:00",
    maxPlayers: String(match.maxPlayers || "10"),
    notes: match.notes || "",
  });

  const updateMutation = trpc.spirit.updateMatch.useMutation({
    onSuccess: async () => {
      await utils.spirit.matchToday.invalidate();
      await utils.spirit.matchUpcoming.invalidate();
      setToast({ message: "Match updated successfully!", type: "success" });
      onClose();
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.location || !form.matchDay || !form.teamA || !form.teamB || !form.matchTime) return;
    updateMutation.mutate({
      matchId: match.id,
      matchType: form.matchType,
      location: form.location,
      matchDay: form.matchDay,
      matchTime: form.matchTime,
      maxPlayers: Number(form.maxPlayers) || 10,
      notes: form.notes || undefined,
      teamA: form.teamA,
      teamB: form.teamB,
    });
  };

  const inputClass = "w-full bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2.5 text-slate-900 dark:text-white focus:ring-2 focus:ring-teal-500 outline-none transition-all";

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="w-full max-w-md bg-white dark:bg-slate-900/90 dark:backdrop-blur-xl border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl p-5 sm:p-6 max-h-[90vh] overflow-y-auto custom-scrollbar" onClick={(e) => e.stopPropagation()}>

        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2">
            <Trophy className="w-5 h-5 text-teal-500" />
            <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">Edit Match</h2>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {/* Match Type Selector */}
          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Match Type</label>
            <div className="flex p-1 gap-1 bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl">
              {(["football", "basketball"] as const).map((t) => (
                <button key={t} type="button" onClick={() => setForm({ ...form, matchType: t })}
                  className={`flex-1 h-11 rounded-lg text-sm font-medium transition-all ${form.matchType === t
                    ? "bg-white dark:bg-slate-700 shadow-sm text-teal-600 dark:text-teal-400 border border-slate-200 dark:border-slate-600"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 border border-transparent"
                    }`}>
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Team A Name</label>
              <input type="text" value={form.teamA} onChange={(e) => setForm({ ...form, teamA: e.target.value })} className={inputClass} placeholder="e.g. Red Team" />
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Team B Name</label>
              <input type="text" value={form.teamB} onChange={(e) => setForm({ ...form, teamB: e.target.value })} className={inputClass} placeholder="e.g. Blue Team" />
            </div>
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Location</label>
            <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputClass} placeholder="e.g. Campus Stadium" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Match Day</label>
              <div className="flex p-1 gap-1 bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl">
                {(["FRIDAY", "SATURDAY"] as const).map((day) => (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setForm({ ...form, matchDay: day })}
                    className={`flex-1 h-11 rounded-lg text-sm font-medium transition-all ${form.matchDay === day
                      ? "bg-white dark:bg-slate-700 shadow-sm text-teal-600 dark:text-teal-400 border border-slate-200 dark:border-slate-600"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 border border-transparent"
                      }`}
                  >
                    {day === "FRIDAY" ? "Friday" : "Saturday"}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Time</label>
                <input type="time" value={form.matchTime} onChange={(e) => setForm({ ...form, matchTime: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Max Players</label>
                <input type="number" value={form.maxPlayers} onChange={(e) => setForm({ ...form, maxPlayers: e.target.value })} className={inputClass} min={2} max={22} />
              </div>
            </div>
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block text-slate-700 dark:text-slate-300">Notes (optional)</label>
            <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${inputClass} h-24 resize-none`} placeholder="Any additional info..." />
          </div>

          <button type="submit" disabled={updateMutation.isPending || !form.location || !form.matchDay || !form.teamA || !form.teamB}
            className="w-full bg-teal-500 hover:bg-teal-600 text-white font-medium h-11 rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed mt-2">
            {updateMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            {updateMutation.isPending ? "Saving Changes..." : "Save Changes"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}

function TeamSelectModal({
  match,
  onClose,
  onConfirm,
  isPending,
}: {
  match: any;
  onClose: () => void;
  onConfirm: (team: "A" | "B") => void;
  isPending: boolean;
}) {
  const [selectedTeam, setSelectedTeam] = useState<"A" | "B" | null>(null);

  const teamAPlayers = match.players?.filter((p: any) => p.team === "A") || [];
  const teamBPlayers = match.players?.filter((p: any) => p.team === "B") || [];

  const isTeamAFull = teamAPlayers.length >= 6;
  const isTeamBFull = teamBPlayers.length >= 6;

  const handleConfirm = () => {
    if (selectedTeam) {
      onConfirm(selectedTeam);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        className="w-full max-w-md bg-white dark:bg-slate-900/90 dark:backdrop-blur-xl border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Choose Your Team</h2>
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-6">
          {/* Team A Card Option */}
          <button
            type="button"
            disabled={isTeamAFull}
            onClick={() => setSelectedTeam("A")}
            className={`p-5 rounded-2xl border text-center flex flex-col items-center gap-3 transition-all ${
              isTeamAFull
                ? "opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-800"
                : selectedTeam === "A"
                ? "border-indigo-500 bg-indigo-500/10 shadow-[0_0_15px_rgba(99,102,241,0.25)] text-indigo-600 dark:text-indigo-400 font-bold"
                : "border-slate-200 dark:border-slate-800 hover:border-indigo-500/30 hover:bg-indigo-500/5 text-slate-700 dark:text-slate-300"
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-indigo-500/10 flex items-center justify-center text-indigo-500 font-black text-xl">
              A
            </div>
            <div>
              <div className="text-sm font-bold truncate max-w-[130px]">{match.teamA || "Team A"}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{teamAPlayers.length} / 6 players</div>
            </div>
          </button>

          {/* Team B Card Option */}
          <button
            type="button"
            disabled={isTeamBFull}
            onClick={() => setSelectedTeam("B")}
            className={`p-5 rounded-2xl border text-center flex flex-col items-center gap-3 transition-all ${
              isTeamBFull
                ? "opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-800"
                : selectedTeam === "B"
                ? "border-rose-500 bg-rose-500/10 shadow-[0_0_15px_rgba(244,63,94,0.25)] text-rose-600 dark:text-rose-400 font-bold"
                : "border-slate-200 dark:border-slate-800 hover:border-rose-500/30 hover:bg-rose-500/5 text-slate-700 dark:text-slate-300"
            }`}
          >
            <div className="w-12 h-12 rounded-full bg-rose-500/10 flex items-center justify-center text-rose-500 font-black text-xl">
              B
            </div>
            <div>
              <div className="text-sm font-bold truncate max-w-[130px]">{match.teamB || "Team B"}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{teamBPlayers.length} / 6 players</div>
            </div>
          </button>
        </div>

        <button
          type="button"
          disabled={!selectedTeam || isPending}
          onClick={handleConfirm}
          className="w-full bg-teal-500 hover:bg-teal-600 text-white font-medium h-11 rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isPending ? "Joining..." : "Confirm Team"}
        </button>
      </motion.div>
    </motion.div>
  );
}
