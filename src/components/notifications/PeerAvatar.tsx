import { useEffect, useState } from "react";
import { sanitizeSafeIntraHttpUrl } from "@/lib/audit-details";

interface PeerAvatarProps {
  login: string;
  avatarUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<PeerAvatarProps["size"]>, string> = {
  sm: "w-7 h-7 text-[10px]",
  md: "w-9 h-9 text-xs",
  lg: "w-11 h-11 text-sm",
};

export default function PeerAvatar({
  login,
  avatarUrl,
  size = "md",
  className = "",
}: PeerAvatarProps) {
  const safeUrl = sanitizeSafeIntraHttpUrl(avatarUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [safeUrl]);

  const cleanLogin = (login || "peer").trim();
  const initials = cleanLogin.slice(0, 2).toUpperCase() || "Z1";
  const sizeClass = SIZE_CLASSES[size];

  if (!safeUrl || failed) {
    return (
      <div
        aria-hidden="true"
        className={`${sizeClass} rounded-full bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center font-semibold text-slate-700 dark:text-slate-200 shrink-0 select-none ${className}`}
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={safeUrl}
      alt={`@${cleanLogin}`}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-full object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0 ${className}`}
    />
  );
}
