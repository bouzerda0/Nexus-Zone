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
