export function getSeatInitials(fullName: string, login: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return login.slice(0, 2).toUpperCase() || "01";
}

export function getSeatAvatarGradient(login: string, isAuditor: boolean): string {
  if (isAuditor) {
    return "linear-gradient(135deg, #059669, #0891b2)";
  }
  const palettes = [
    "linear-gradient(135deg, #7c3aed, #6366f1)",
    "linear-gradient(135deg, #9333ea, #ec4899)",
    "linear-gradient(135deg, #4f46e5, #0ea5e9)",
    "linear-gradient(135deg, #be185d, #9333ea)",
  ];
  let hash = 0;
  for (let i = 0; i < login.length; i++) {
    hash = (hash * 31 + login.charCodeAt(i)) | 0;
  }
  return palettes[Math.abs(hash) % palettes.length];
}
