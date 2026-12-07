import type { LucideIcon } from "lucide-react";
import { Waves, Home, Activity, Users, UserPlus } from "lucide-react";

export interface NavItem {
  name: string;
  path: string;
  icon: LucideIcon;
  color: string;
}

export const DEFAULT_AUTH_REDIRECT = "/piscine";

export const NAV_ITEMS: NavItem[] = [
  { name: "Piscine", path: "/piscine", icon: Waves, color: "#00B4D8" },
  { name: "Habitat", path: "/habitat", icon: Home, color: "#FDCB6E" },
  { name: "Spirit", path: "/spirit-arena", icon: Activity, color: "#55EFC4" },
  { name: "Talents", path: "/Talents", icon: Users, color: "#4c1d95" },
  { name: "Squads", path: "/squads", icon: UserPlus, color: "#EF4444" },
];

export function isNavItemActive(pathname: string, itemPath: string): boolean {
  const current = pathname.toLowerCase();
  const target = itemPath.toLowerCase();
  return current === target || current.startsWith(`${target}/`);
}
