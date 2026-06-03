import { useState, useMemo } from "react";
import { MatchCard } from "@/components/MatchCard";
import { PostCard } from "@/components/Forum/PostCard";
import { trpc } from "@/providers/trpc";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { motion } from "framer-motion";
import { Car, Home, Utensils, MessageSquare, Activity, GraduationCap, Trophy, BarChart, Loader2 } from "lucide-react";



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
        .filter(p => p.type === "poll" || p.type === "discussion")
        .map(p => ({
          ...p,
          feedType: "FORUM" as const,
          sortDate: new Date(p.createdAt),
        }));
      feed.push(...livePosts);
    }
    
    return feed.sort((a, b) => b.sortDate.getTime() - a.sortDate.getTime());
  }, [upcomingMatches, forumPosts]);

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
                
                return null;
              })
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
