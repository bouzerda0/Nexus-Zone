import {
  Code2,
  Cpu,
  Terminal,
  Sparkles,
  Coffee,
  Boxes,
  Palette,
  Braces,
} from "lucide-react";
import type { PiscineTechKey } from "@/types/piscine";

export interface TechTheme {
  accent: string;
  textClass: string;
  surfaceTintClass: string;
  badgeClass: string;
  glowClass: string;
  Icon: typeof Code2;
}

export function getPiscineTechTheme(techKey: PiscineTechKey): TechTheme {
  switch (techKey) {
    case "go":
      return {
        accent: "#06B6D4",
        textClass: "text-cyan-600 dark:text-cyan-400",
        surfaceTintClass: "bg-cyan-500/10 border-cyan-500/20",
        badgeClass: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/25",
        glowClass: "hover:border-cyan-500/40",
        Icon: Terminal,
      };
    case "javascript":
      return {
        accent: "#F59E0B",
        textClass: "text-amber-600 dark:text-amber-400",
        surfaceTintClass: "bg-amber-500/10 border-amber-500/20",
        badgeClass: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25",
        glowClass: "hover:border-amber-500/40",
        Icon: Braces,
      };
    case "rust":
      return {
        accent: "#F97316",
        textClass: "text-orange-600 dark:text-orange-400",
        surfaceTintClass: "bg-orange-500/10 border-orange-500/20",
        badgeClass: "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/25",
        glowClass: "hover:border-orange-500/40",
        Icon: Cpu,
      };
    case "java":
      return {
        accent: "#EF4444",
        textClass: "text-red-600 dark:text-red-400",
        surfaceTintClass: "bg-red-500/10 border-red-500/20",
        badgeClass: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25",
        glowClass: "hover:border-red-500/40",
        Icon: Coffee,
      };
    case "python":
      return {
        accent: "#3B82F6",
        textClass: "text-blue-600 dark:text-blue-400",
        surfaceTintClass: "bg-blue-500/10 border-blue-500/20",
        badgeClass: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25",
        glowClass: "hover:border-blue-500/40",
        Icon: Code2,
      };
    case "ai":
      return {
        accent: "#10B981",
        textClass: "text-emerald-600 dark:text-emerald-400",
        surfaceTintClass: "bg-emerald-500/10 border-emerald-500/20",
        badgeClass: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
        glowClass: "hover:border-emerald-500/40",
        Icon: Sparkles,
      };
    case "ux":
      return {
        accent: "#EC4899",
        textClass: "text-pink-600 dark:text-pink-400",
        surfaceTintClass: "bg-pink-500/10 border-pink-500/20",
        badgeClass: "bg-pink-500/10 text-pink-600 dark:text-pink-400 border-pink-500/25",
        glowClass: "hover:border-pink-500/40",
        Icon: Palette,
      };
    default:
      return {
        accent: "#38BDF8",
        textClass: "text-sky-600 dark:text-sky-400",
        surfaceTintClass: "bg-sky-500/10 border-sky-500/20",
        badgeClass: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/25",
        glowClass: "hover:border-sky-500/40",
        Icon: Boxes,
      };
  }
}

export function formatPiscineXp(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)} kB`;
  return `${xp} B`;
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return "Unavailable";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unavailable";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function toInputDateValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}
