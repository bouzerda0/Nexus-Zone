import { MatchCard } from "@/components/MatchCard";
import { PostCard } from "@/components/Forum/PostCard";
import { trpc } from "@/providers/trpc";
import { useNavigate, Link } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { motion } from "framer-motion";
import { Car, Home, Utensils, MessageSquare, Activity, Loader2, CalendarDays, ChevronRight, UserPlus } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";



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
    id: "squads",
    name: "Nexus Squads",
    description: "Team matchmaking & slots",
    icon: UserPlus,
    accent: "#EF4444",
    path: "/squads",
  },
];

export default function Hub() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: activityFeed, isLoading: feedLoading } = trpc.hub.activityFeed.useQuery(undefined, { enabled: !isDemo });
  const combinedFeed = activityFeed || [];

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

      <div className="flex flex-wrap justify-center gap-6 max-w-[1200px]">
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
              className={`glass-card flex flex-col items-center justify-center gap-4 cursor-pointer transition-all duration-300 group ${
                isSquads
                  ? "border border-red-500/20 hover:border-red-500 hover:shadow-[0_0_30px_rgba(239,68,68,0.3)]"
                  : ""
              }`}
              style={{
                width: "200px",
                height: "260px",
                padding: "24px",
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
                className={`w-16 h-16 rounded-2xl flex items-center justify-center transition-colors ${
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
                  className={`text-lg font-semibold mb-1 transition-colors ${
                    isSquads ? "text-foreground group-hover:text-red-400" : ""
                  }`}
                  style={isSquads ? undefined : { color: "hsl(var(--foreground))" }}
                >
                  {module.name}
                </h3>
                <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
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
        <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Activity} className="mt-12 max-w-[800px] w-full" />
      ) : (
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
              combinedFeed.filter(item => item && item.user).map((item) => {
                if (item.feedType === "MATCH") {
                  return (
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
                  );
                }

                if (item.feedType === "FORUM") {
                  return (
                    <div key={item.id} className="mb-3">
                      <PostCard post={item} />
                    </div>
                  );
                }

                if (item.feedType === "EVENT") {
                  return <HubEventActivityItem key={item.id} event={item} />;
                }

                if (item.feedType === "TRANSIT") {
                  return <HubTransitActivityItem key={`transit-${item.id}`} ride={item} />;
                }

                if (item.feedType === "EATS") {
                  return <HubEatsActivityItem key={`eats-${item.id}`} session={item} />;
                }

                return null;
              })
            )}
          </div>
        </motion.div>
      </div>
      )}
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

function HubTransitActivityItem({ ride }: { ride: any }) {
  return (
    <Link to="/transit" className="block mb-3 select-none">
      <div className="bg-white/60 dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center gap-4 relative overflow-hidden transition-all hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:border-cyan-400 dark:hover:border-cyan-500/50 group cursor-pointer border-l-4 border-l-cyan-500">
        <div className="bg-cyan-500/10 border border-cyan-500/20 text-cyan-600 dark:text-cyan-400 p-3 rounded-xl shadow-[0_0_15px_rgba(6,182,212,0.1)]">
          <Car size={20} />
        </div>
        <div className="flex-1 flex flex-col min-w-0">
          <span className="text-xs text-cyan-600 dark:text-cyan-400 font-bold uppercase tracking-wider mb-1">
            New Ride Offered
          </span>
          <h4 className="text-slate-900 dark:text-white font-bold text-base line-clamp-1">
            To: {ride.toLocation}
          </h4>
          <span className="text-slate-600 dark:text-slate-400 text-sm flex items-center gap-1.5 mt-1">
            {new Date(ride.departureTime).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} • {ride.seats} seats
          </span>
        </div>
        <ChevronRight size={18} className="text-slate-400 dark:text-slate-500 group-hover:text-slate-900 dark:group-hover:text-white group-hover:translate-x-1 transition-all shrink-0" />
      </div>
    </Link>
  );
}

function HubEatsActivityItem({ session }: { session: any }) {
  return (
    <Link to="/eats" className="block mb-3 select-none">
      <div className="bg-white/60 dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center gap-4 relative overflow-hidden transition-all hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:border-orange-400 dark:hover:border-orange-500/50 group cursor-pointer border-l-4 border-l-orange-500">
        <div className="bg-orange-500/10 border border-orange-500/20 text-orange-600 dark:text-orange-400 p-3 rounded-xl shadow-[0_0_15px_rgba(249,115,22,0.1)]">
          <Utensils size={20} />
        </div>
        <div className="flex-1 flex flex-col min-w-0">
          <span className="text-xs text-orange-600 dark:text-orange-400 font-bold uppercase tracking-wider mb-1">
            Group Order
          </span>
          <h4 className="text-slate-900 dark:text-white font-bold text-base line-clamp-1">
            {session.restaurantName}
          </h4>
          <span className="text-slate-600 dark:text-slate-400 text-sm flex items-center gap-1.5 mt-1">
            Closes at {new Date(session.closesAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>
        <ChevronRight size={18} className="text-slate-400 dark:text-slate-500 group-hover:text-slate-900 dark:group-hover:text-white group-hover:translate-x-1 transition-all shrink-0" />
      </div>
    </Link>
  );
}
