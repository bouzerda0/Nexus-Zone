import type { LucideIcon } from "lucide-react";
import { Waves, FolderGit2, Home, Activity, Users, UserPlus } from "lucide-react";

export interface NavItem {
  name: string;
  path: string;
  icon: LucideIcon;
  color: string;
}

export const DEFAULT_AUTH_REDIRECT = "/hub";

export const NAV_ITEMS: NavItem[] = [
  { name: "Project", path: "/projects", icon: FolderGit2, color: "#f97316" },
  { name: "Squads", path: "/squads", icon: UserPlus, color: "#a855f7" },
  { name: "Talents", path: "/Talents", icon: Users, color: "#3b82f6" },
  { name: "Piscines", path: "/piscine", icon: Waves, color: "#06b6d4" },
  { name: "Spirit", path: "/spirit-arena", icon: Activity, color: "#10b981" },
  { name: "Habitat", path: "/habitat", icon: Home, color: "#eab308" },
];

export function isNavItemActive(pathname: string, itemPath: string): boolean {
  const current = pathname.toLowerCase();
  const target = itemPath.toLowerCase();
  if (current === target || current.startsWith(`${target}/`)) return true;
  if (target === "/projects" && (current === "/project" || current.startsWith("/project/"))) return true;
  if (target === "/piscine" && (current === "/piscines" || current.startsWith("/piscines/"))) return true;
  if (target === "/spirit-arena" && (current === "/spirit" || current.startsWith("/spirit/"))) return true;
  return false;
}

