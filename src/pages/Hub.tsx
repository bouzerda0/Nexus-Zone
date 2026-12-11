import { MatchCard } from "@/components/MatchCard";
import { trpc } from "@/providers/trpc";
import { useNavigate, Link } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { motion } from "framer-motion";
import { Home, Activity, Loader2, Map as MapIcon, UserPlus, Users, Waves } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";

const modules = [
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

  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: activityFeed, isLoading: feedLoading } = trpc.hub.activityFeed.useQuery(undefined, { enabled: !isDemo });
  const combinedFeed = (activityFeed || []).filter((item) => item && item.user && item.feedType === "MATCH");

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="text-center mb-12"
      >
        <h1 className="text-3xl font-semibold mb-2" style={{ color: "hsl(var(--foreground))" }}>
          Welcome back, {user?.login || "Talent"}
        </h1>
        <p className="text-base" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Choose your Nexus module
        </p>
      </motion.div>

      <div className="flex flex-wrap justify-center gap-6 w-full max-w-[900px]">
        {modules.map((module, index) => {
          const Icon = module.icon;
          const isSquads = module.id === "squads";
          return (
            <motion.button
              key={module.id}
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: index * 0.08 }}
              whileHover={{ y: -8, scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                navigate(module.path);
              }}
              className={`glass-card flex flex-col items-center justify-start pt-11 pb-6 px-6 gap-5 cursor-pointer transition-all duration-300 group ${
                isSquads
                  ? "border border-red-500/20 hover:border-red-500 hover:shadow-[0_0_30px_rgba(239,68,68,0.3)]"
                  : ""
              }`}
              style={{
                width: "200px",
                height: "260px",
                borderColor: isSquads ? undefined : `${module.accent}20`,
              }}
              onMouseEnter={(e) => {
                if (isSquads) {
                  (e.currentTarget as HTMLElement).style.borderColor = "";
                  (e.currentTarget as HTMLElement).style.boxShadow = "";
                } else {
                  (e.currentTarget as HTMLElement).style.borderColor = `${module.accent}80`;
                  (e.currentTarget as HTMLElement).style.boxShadow = `0 12px 40px ${module.accent}33`;
                }
              }}
              onMouseLeave={(e) => {
                if (isSquads) {
                  (e.currentTarget as HTMLElement).style.borderColor = "";
                  (e.currentTarget as HTMLElement).style.boxShadow = "";
                } else {
                  (e.currentTarget as HTMLElement).style.borderColor = `${module.accent}20`;
                  (e.currentTarget as HTMLElement).style.boxShadow = "0 8px 32px rgba(0, 0, 0, 0.3)";
                }
              }}
            >
              <div
                className={`w-16 h-16 shrink-0 rounded-2xl flex items-center justify-center transition-colors ${
                  isSquads ? "bg-red-500/10" : ""
                }`}
                style={isSquads ? undefined : { background: `${module.accent}15` }}
              >
                {isSquads ? (
                  <Icon size={32} className="text-red-500 group-hover:text-red-400 transition-colors" strokeWidth={1.5} />
                ) : (
                  <Icon size={32} color={module.accent} strokeWidth={1.5} />
                )}
              </div>
              <div className="text-center">
                <h3
                  className={`text-lg font-semibold leading-snug mb-1.5 transition-colors ${
                    isSquads ? "text-foreground group-hover:text-red-400" : ""
                  }`}
                  style={isSquads ? undefined : { color: "hsl(var(--foreground))" }}
                >
                  {module.name}
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
                  {module.description}
                </p>
              </div>
              <div
                className={`absolute bottom-0 left-0 right-0 h-[3px] rounded-b-2xl ${
                  isSquads ? "bg-red-500" : ""
                }`}
                style={isSquads ? undefined : { background: module.accent }}
              />
            </motion.button>
          );
        })}
      </div>

      {isDemo ? (
        <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Activity} className="mt-12 max-w-[872px] w-full" />
      ) : (
      <div className="w-full max-w-[872px] mt-12">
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
      </div>
      )}
    </div>
  );
}
