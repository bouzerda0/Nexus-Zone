import {
  Award,
  BookOpen,
  Code2,
  FolderKanban,
  Layers,
  Swords,
  type LucideIcon,
} from "lucide-react";

export function formatNodeTitle(rawName: string): string {
  return rawName
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatNodeTypeLabel(rawType: string): string {
  const lower = rawType.toLowerCase().trim();
  if (!lower) return "Module";
  if (lower.includes("checkpoint") || lower === "exam") return "Exam";
  if (lower === "quest") return "Quest";
  if (lower === "raid") return "Raid";
  if (lower === "project") return "Project";
  if (lower === "exercise" || lower.endsWith("-exercise")) return "Exercise";
  if (lower === "module") return "Track";
  return lower.replace(/[-_]+/g, " ");
}

export function isExerciseNodeType(rawType: string): boolean {
  const lower = rawType.toLowerCase().trim();
  return (
    lower === "exercise" ||
    lower.endsWith("-exercise") ||
    lower === "module-exercise"
  );
}

export function getRankTier(rank: number): "gold" | "silver" | "bronze" | "standard" {
  if (rank === 1) return "gold";
  if (rank === 2) return "silver";
  if (rank === 3) return "bronze";
  return "standard";
}

export function formatExerciseCount(count: number): string {
  if (count <= 0) return "";
  return `${count} ${count === 1 ? "exercise" : "exercises"}`;
}

export function getAvatarFallbackUrl(login: string): string {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(login)}&background=0F172A&color=94A3B8`;
}

export interface PiscineNodeTypeTheme {
  kind: "exam" | "raid" | "project" | "quest" | "exercise" | "module";
  label: string;
  Icon: LucideIcon;
  pillClass: string;
  iconBoxClass: string;
  cardAccentClass: string;
  hoverBorderClass: string;
  progressBarClass: string;
}

export function getPiscineNodeTypeTheme(type: string): PiscineNodeTypeTheme {
  const label = formatNodeTypeLabel(type);
  const lower = label.toLowerCase();

  if (lower === "exam") {
    return {
      kind: "exam",
      label,
      Icon: Award,
      pillClass:
        "text-amber-700 dark:text-amber-300 bg-amber-500/12 border-amber-500/30",
      iconBoxClass:
        "bg-amber-500/12 border-amber-500/25 text-amber-600 dark:text-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.12)]",
      cardAccentClass:
        "bg-gradient-to-br from-amber-500/[0.06] via-transparent to-transparent border-amber-500/25 dark:border-amber-400/20",
      hoverBorderClass:
        "hover:border-amber-400/50 dark:hover:border-amber-400/35",
      progressBarClass: "bg-amber-500",
    };
  }

  if (lower === "raid") {
    return {
      kind: "raid",
      label,
      Icon: Swords,
      pillClass:
        "text-purple-700 dark:text-purple-300 bg-purple-500/12 border-purple-500/30",
      iconBoxClass:
        "bg-purple-500/12 border-purple-500/25 text-purple-600 dark:text-purple-400 shadow-[0_0_20px_rgba(168,85,247,0.14)]",
      cardAccentClass:
        "bg-gradient-to-br from-purple-500/[0.06] via-transparent to-transparent border-purple-500/25 dark:border-purple-400/20",
      hoverBorderClass:
        "hover:border-purple-400/50 dark:hover:border-purple-400/35",
      progressBarClass: "bg-purple-500",
    };
  }

  if (lower === "project") {
    return {
      kind: "project",
      label,
      Icon: FolderKanban,
      pillClass:
        "text-cyan-700 dark:text-cyan-300 bg-cyan-500/12 border-cyan-500/30",
      iconBoxClass:
        "bg-cyan-500/12 border-cyan-500/25 text-cyan-600 dark:text-cyan-400 shadow-[0_0_20px_rgba(6,182,212,0.12)]",
      cardAccentClass:
        "bg-gradient-to-br from-cyan-500/[0.05] via-transparent to-transparent",
      hoverBorderClass:
        "hover:border-cyan-400/50 dark:hover:border-cyan-400/35",
      progressBarClass: "bg-cyan-500",
    };
  }

  if (lower === "quest") {
    return {
      kind: "quest",
      label,
      Icon: BookOpen,
      pillClass:
        "text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/25",
      iconBoxClass:
        "bg-sky-500/12 border-sky-500/25 text-sky-600 dark:text-sky-400",
      cardAccentClass: "",
      hoverBorderClass:
        "hover:border-sky-400/45 dark:hover:border-sky-400/30",
      progressBarClass: "bg-sky-500",
    };
  }

  if (lower === "exercise") {
    return {
      kind: "exercise",
      label,
      Icon: Code2,
      pillClass:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25",
      iconBoxClass:
        "bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400",
      cardAccentClass: "",
      hoverBorderClass:
        "hover:border-cyan-400/45 dark:hover:border-cyan-400/30",
      progressBarClass: "bg-emerald-500",
    };
  }

  return {
    kind: "module",
    label,
    Icon: Layers,
    pillClass:
      "text-slate-600 dark:text-slate-300 bg-slate-500/10 border-slate-500/20",
    iconBoxClass:
      "bg-slate-500/10 border-slate-500/20 text-slate-600 dark:text-slate-300",
    cardAccentClass: "",
    hoverBorderClass:
      "hover:border-slate-300/90 dark:hover:border-white/25",
    progressBarClass: "bg-cyan-500",
  };
}
