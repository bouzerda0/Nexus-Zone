import { useEffect } from "react";
import { useNavigate, useLocation } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { motion, useReducedMotion } from "framer-motion";
import { FolderGit2, Home, Activity, UserPlus, Users, Waves } from "lucide-react";
import { HubFeatureCard, type HubModuleItem } from "@/components/HubFeatureCard";
import { HUB_EASE_OUT, hubContainerVariants } from "@/components/hub-motion";
import AnnouncementsFeed from "@/components/announcements/AnnouncementsFeed";

const modules: HubModuleItem[] = [
  {
    id: "projects",
    name: "Nexus Project",
    description: "Subjects, audits & peer status",
    icon: FolderGit2,
    accent: "#f97316",
    path: "/projects",
  },
  {
    id: "squads",
    name: "Nexus Squads",
    description: "Team matchmaking & slots",
    icon: UserPlus,
    accent: "#a855f7",
    path: "/squads",
  },
  {
    id: "talents",
    name: "Nexus Talents",
    description: "Directory, levels & profiles",
    icon: Users,
    accent: "#3b82f6",
    path: "/Talents",
  },
  {
    id: "piscine",
    name: "Nexus Piscines",
    description: "Cohorts, programs & rankings",
    icon: Waves,
    accent: "#06b6d4",
    path: "/piscine",
  },
  {
    id: "spirit",
    name: "Nexus Spirit",
    description: "Prayer times & sports",
    icon: Activity,
    accent: "#10b981",
    path: "/spirit-arena",
  },
  {
    id: "habitat",
    name: "Nexus Habitat",
    description: "Find your perfect roommate",
    icon: Home,
    accent: "#eab308",
    path: "/habitat",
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
        <motion.div
          id="announcements"
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.3, ease: HUB_EASE_OUT }}
          className="scroll-mt-20"
        >
          <AnnouncementsFeed />
        </motion.div>
      </div>
    </div>
  );
}
