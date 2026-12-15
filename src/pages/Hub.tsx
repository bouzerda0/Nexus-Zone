import { useEffect } from "react";
import { MatchCard } from "@/components/MatchCard";
import { trpc } from "@/providers/trpc";
import { useNavigate, Link, useLocation } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { motion, useReducedMotion } from "framer-motion";
import { Home, Activity, Loader2, Map as MapIcon, UserPlus, Users, Waves } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { HubFeatureCard, type HubModuleItem } from "@/components/HubFeatureCard";
import { HUB_EASE_OUT, hubContainerVariants } from "@/components/hub-motion";
import AnnouncementsFeed from "@/components/announcements/AnnouncementsFeed";
import SquadAuditHub from "@/components/hub/SquadAuditHub";

const modules: HubModuleItem[] = [
  {
    id: "piscine",
    name: "Nexus Piscine",
    description: "Cohorts, programs & rankings",
    icon: Waves,
    accent: "#00B4D8",
    path: "/piscine",
  },
  {
    id: "map",
    name: "Nexus Map",
    description: "Live campus seats & clusters",
    icon: MapIcon,
    accent: "#38BDF8",
    path: "/map",
  },
  {
    id: "talents",
    name: "Nexus Talent",
    description: "Directory, levels & profiles",
    icon: Users,
    accent: "#A29BFE",
    path: "/Talents",
  },
  {
    id: "squads",
    name: "Nexus Squads",
    description: "Team matchmaking & slots",
    icon: UserPlus,
    accent: "#EF4444",
    path: "/squads",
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
];

export default function Hub() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (location.hash === "#announcements") {
      const el = document.getElementById("announcements");
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [location.hash]);

  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: activityFeed, isLoading: feedLoading } = trpc.hub.activityFeed.useQuery(undefined, { enabled: !isDemo });
  const combinedFeed = (activityFeed || []).filter((item) => item && item.user && item.feedType === "MATCH");

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
      <motion.div
        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: HUB_EASE_OUT }}
        className="text-center mb-12"
      >
        <h1 className="text-3xl font-semibold mb-2" style={{ color: "hsl(var(--foreground))" }}>
          Welcome back, {user?.login || "Talent"}
        </h1>
        <p className="text-base" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Choose your Nexus module
        </p>
      </motion.div>

      <motion.div
        variants={hubContainerVariants}
        initial="hidden"
        animate="visible"
        className="flex flex-wrap justify-center gap-6 w-full max-w-[900px]"
      >
        {modules.map((module) => (
          <HubFeatureCard
            key={module.id}
            module={module}
            onSelect={(path) => navigate(path)}
          />
        ))}
      </motion.div>

      <div className="w-full max-w-[1120px] mt-12">
        <SquadAuditHub compactHeader fullPageLink="/squad-audit-hub" />
      </div>

      <div className="w-full max-w-[1120px] mt-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <motion.div
          id="announcements"
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.3, ease: HUB_EASE_OUT }}
          className="lg:col-span-7 scroll-mt-20"
        >
          <AnnouncementsFeed />
        </motion.div>

        <div className="lg:col-span-5">
          {isDemo ? (
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.35, ease: HUB_EASE_OUT }}
              className="w-full"
            >
              <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Activity} className="w-full" />
            </motion.div>
          ) : (
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.35, ease: HUB_EASE_OUT }}
              className="bg-white/60 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800 backdrop-blur-md rounded-2xl p-4 md:p-6"
            >
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 rounded-lg bg-foreground/10 text-foreground">
                  <Activity size={20} />
                </div>
                <h2 className="text-lg md:text-xl font-semibold text-slate-800 dark:text-white">
                  Latest Talent Activity
                </h2>
              </div>

              <div className="flex flex-col gap-1">
                {feedLoading && combinedFeed.length === 0 ? (
                  <div className="flex justify-center p-8">
                    <Loader2 className="w-8 h-8 animate-spin text-teal-500" />
                  </div>
                ) : combinedFeed.length === 0 ? (
                  <p className="text-center text-slate-500 py-8">No recent activity.</p>
                ) : (
                  combinedFeed.map((item) => (
                    <Link to="/spirit-arena" key={item.id} className="block mb-3 select-none hover:opacity-90 transition-opacity cursor-pointer">
                      <MatchCard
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
                    </Link>
                  ))
                )}
              </div>
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}
