import { useState, useMemo } from "react";
import { MatchCard } from "@/components/MatchCard";
import { PostCard } from "@/components/Forum/PostCard";
import { trpc } from "@/providers/trpc";
import { useNavigate, Link } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { motion } from "framer-motion";
import { Car, Home, Utensils, MessageSquare, Activity, GraduationCap, Trophy, BarChart, Loader2, Calendar, CalendarDays, ChevronRight } from "lucide-react";



const modules = [
  {
    id: "forum",
    name: "Nexus Forum",
    description: "Post, polls & culture",
    icon: MessageSquare,
    accent: "#A29BFE",
    path: "/forum",
  },
  {
    id: "transit",
    name: "Nexus Transit",
    description: "Share rides to campus",
    icon: Car,
    accent: "#00CEC9",
    path: "/transit",
  },
  {
    id: "eats",
    name: "Nexus Eats",
    description: "Group orders & bill split",
    icon: Utensils,
    accent: "#F97316",
    path: "/eats",
  },
  {
    id: "habitat",
    name: "Nexus Habitat",
    description: "Find your perfect roommate",
    icon: Home,
    accent: "#FDCB6E",
    path: "/habitat",
  },
  {
    id: "spirit",
    name: "Nexus Spirit & Arena",
    description: "Prayer times & sports",
    icon: Activity,
    accent: "#55EFC4",
    path: "/spirit-arena",
  },
  {
    id: "zone01",
    name: "Zone 01 Profile",
    description: "Your XP stats & profile",
    icon: GraduationCap,
    accent: "#00B4D8",
    path: "/profile",
  },
];

export default function Hub() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data: upcomingMatches, isLoading: matchesLoading } = trpc.spirit.matchUpcoming.useQuery();
  const { data: forumPosts, isLoading: postsLoading } = trpc.forum.list.useQuery();
  const { data: eventActivities, isLoading: eventsLoading } = trpc.hub.activityFeed.useQuery();

  const combinedFeed = useMemo(() => {
    const feed: any[] = [];
    
    if (upcomingMatches) {
      const liveMatches = upcomingMatches.map(m => ({
        ...m,
        id: m.id,
        feedType: "MATCH" as const,
        sortDate: new Date(m.createdAt),
        matchType: m.matchType,
        location: m.location,
        teamA: (m as any).teamA,
        teamB: (m as any).teamB,
        currentPlayers: m._count?.players ?? m.players?.length ?? 0,
        maxPlayers: m.maxPlayers,
        description: m.notes,
        matchDay: (m as any).matchDay,
      }));
      feed.push(...liveMatches);
    }
    
    if (forumPosts) {
      const livePosts = forumPosts
        .filter(p => (p.type === "poll" || p.type === "discussion") && p.postType !== "EVENT")
        .map(p => ({
          ...p,
          feedType: "FORUM" as const,
          sortDate: new Date(p.createdAt),
        }));
      feed.push(...livePosts);
    }

    if (eventActivities) {
      const liveEvents = eventActivities.map(e => ({
        ...e,
        feedType: "EVENT" as const,
        sortDate: new Date(e.createdAt),
      }));
      feed.push(...liveEvents);
    }
    
    return feed.sort((a, b) => b.sortDate.getTime() - a.sortDate.getTime());
  }, [upcomingMatches, forumPosts, eventActivities]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="text-center mb-12"
      >
        <h1 className="text-3xl font-semibold mb-2" style={{ color: "hsl(var(--foreground))" }}>
          Welcome back, {user?.login || "Student"}
        </h1>
        <p className="text-base" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Choose your Nexus module
        </p>
      </motion.div>

      <div className="flex flex-wrap justify-center gap-6 max-w-[1200px]">
        {modules.map((module, index) => {
          const Icon = module.icon;
          return (
            <motion.button
              key={module.id}
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: index * 0.08 }}
              whileHover={{ y: -8, scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                if (module.id === "zone01") {
                  navigate(`/profile/${user?.login || ""}`);
                } else {
                  navigate(module.path);
                }
              }}
              className="glass-card flex flex-col items-center justify-center gap-4 cursor-pointer transition-all duration-300"
              style={{
                width: "200px",
                height: "260px",
                padding: "24px",
                borderColor: `${module.accent}20`,
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLElement).style.borderColor = `${module.accent}80`;
                (e.currentTarget as HTMLElement).style.boxShadow = `0 12px 40px ${module.accent}33`;
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLElement).style.borderColor = `${module.accent}20`;
                (e.currentTarget as HTMLElement).style.boxShadow = "0 8px 32px rgba(0, 0, 0, 0.3)";
              }}
            >
              <div className="w-16 h-16 rounded-2xl flex items-center justify-center"
                style={{ background: `${module.accent}15` }}>
                <Icon size={32} color={module.accent} strokeWidth={1.5} />
              </div>
              <div className="text-center">
                <h3 className="text-lg font-semibold mb-1" style={{ color: "hsl(var(--foreground))" }}>
                  {module.name}
                </h3>
                <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
                  {module.description}
                </p>
              </div>
              <div className="absolute bottom-0 left-0 right-0 h-[3px] rounded-b-2xl"
                style={{ background: module.accent }} />
            </motion.button>
          );
        })}
      </div>

      {/* Unified Activity Feed Section */}
      <div className="w-full max-w-[800px] mt-12">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.2 }}
          className="bg-white/60 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800 backdrop-blur-md rounded-2xl p-4 md:p-6"
        >
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2 rounded-lg bg-foreground/10 text-foreground">
              <Activity size={20} />
            </div>
            <h2 className="text-lg md:text-xl font-semibold text-slate-800 dark:text-white">
              Latest Community Activity
            </h2>
          </div>

          <div className="flex flex-col gap-1">
            {matchesLoading && postsLoading && combinedFeed.length === 0 ? (
              <div className="flex justify-center p-8">
                <Loader2 className="w-8 h-8 animate-spin text-teal-500" />
              </div>
            ) : combinedFeed.length === 0 ? (
              <p className="text-center text-slate-500 py-8">No recent activity.</p>
            ) : (
              combinedFeed.map((item) => {
                if (item.feedType === "MATCH") {
                  return (
                    <MatchCard
                      key={item.id}
                      id={item.id}
                      matchType={item.matchType!}
                      matchDay={item.matchDay!}
                      location={item.location!}
                      teamA={item.teamA}
                      teamB={item.teamB}
                      currentPlayers={item.currentPlayers!}
                      maxPlayers={item.maxPlayers!}
                      description={item.description}
                    />
                  );
                }

                if (item.feedType === "FORUM") {
                  return <PostCard key={item.id} post={item} />;
                }

                if (item.feedType === "EVENT") {
                  return <HubEventActivityItem key={item.id} event={item} />;
                }
                
                return null;
              })
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}

function HubEventActivityItem({ event }: { event: any }) {
  const eventDateStr = event.eventDate 
    ? new Date(event.eventDate).toLocaleDateString(undefined, { 
        weekday: 'long', 
        month: 'short', 
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : "TBD";

  return (
    <Link to="/forum" className="block mb-3 select-none">
      <div className="bg-white/60 dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center gap-4 relative overflow-hidden transition-all hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:border-indigo-400 dark:hover:border-indigo-500/50 group cursor-pointer border-l-4 border-l-indigo-500">
        <div className="bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 p-3 rounded-xl shadow-[0_0_15px_rgba(99,102,241,0.1)]">
          <CalendarDays size={20} />
        </div>
        <div className="flex-1 flex flex-col min-w-0">
          <span className="text-xs text-indigo-600 dark:text-indigo-400 font-bold uppercase tracking-wider mb-1">
            New Event Shared
          </span>
          <h4 className="text-slate-900 dark:text-white font-bold text-base line-clamp-1">
            {event.title}
          </h4>
          <span className="text-slate-600 dark:text-slate-400 text-sm flex items-center gap-1.5 mt-1">
            <CalendarDays size={14} className="text-indigo-500/80 dark:text-indigo-400/80" />
            {eventDateStr}
          </span>
        </div>
        <ChevronRight size={18} className="text-slate-400 dark:text-slate-500 group-hover:text-slate-900 dark:group-hover:text-white group-hover:translate-x-1 transition-all shrink-0" />
      </div>
    </Link>
  );
}
