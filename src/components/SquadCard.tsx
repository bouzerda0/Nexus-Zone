import React from "react";
import { 
  Pencil, Trash2, Users, Check, X, Clock, Plus,
  Code2, Layers, Hexagon, Braces, Coffee, FolderCode, Lock, Crown, MessageCircle, ExternalLink
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { trpc } from "@/providers/trpc";
import { toast } from "sonner";

export interface SquadPost {
  id: number;
  authorId: number;
  authorLogin: string;
  authorAvatarUrl: string | null;
  projectId: string;
  projectName: string;
  description: string | null;
  currentMembers: number;
  maxMembers: number;
  status: "open" | "closed";
  createdAt: string | Date;
  currentUserRequestStatus: "pending" | "accepted" | "rejected" | null;
  language?: string;
  members?: { login: string; avatarUrl: string | null }[];
}

export interface SquadCardProps {
  post: SquadPost;
  currentUserId?: number;
  onEdit?: (post: SquadPost) => void;
  onManageRequests?: (postId: number) => void;
}

// ─── Utilities ────────────────────────────────────────────────────────

const detectLanguage = (projectName: string, path: string): string => {
  const lowerName = (projectName + " " + path).toLowerCase();
  if (lowerName.includes("go")) return "Golang";
  if (lowerName.includes("js") || lowerName.includes("javascript") || lowerName.includes("react") || lowerName.includes("ts") || lowerName.includes("typescript")) return "JavaScript";
  if (lowerName.includes("rust")) return "Rust";
  if (lowerName.includes("c++") || lowerName.includes("cpp")) return "C++";
  if (lowerName.includes("python")) return "Python";
  return "Unknown";
};

const LANGUAGE_CONFIG: Record<
  string,
  {
    icon: React.ElementType;
    badgeBg: string;
    badgeText: string;
    badgeBorder: string;
    glowColor: string;
    gradient: string;
  }
> = {
  Golang: {
    icon: Code2,
    badgeBg: "bg-cyan-500/10 dark:bg-cyan-400/10",
    badgeText: "text-cyan-700 dark:text-cyan-400",
    badgeBorder: "border-cyan-200 dark:border-cyan-400/20",
    glowColor: "rgba(34, 211, 238, 0.15)",
    gradient: "from-cyan-500 to-blue-600",
  },
  Go: {
    icon: Code2,
    badgeBg: "bg-cyan-500/10 dark:bg-cyan-400/10",
    badgeText: "text-cyan-700 dark:text-cyan-400",
    badgeBorder: "border-cyan-200 dark:border-cyan-400/20",
    glowColor: "rgba(34, 211, 238, 0.15)",
    gradient: "from-cyan-500 to-blue-600",
  },
  JavaScript: {
    icon: Braces,
    badgeBg: "bg-yellow-500/10 dark:bg-yellow-400/10",
    badgeText: "text-yellow-700 dark:text-yellow-400",
    badgeBorder: "border-yellow-200 dark:border-yellow-400/20",
    glowColor: "rgba(250, 204, 21, 0.15)",
    gradient: "from-yellow-500 to-orange-600",
  },
  TypeScript: {
    icon: Braces,
    badgeBg: "bg-blue-500/10 dark:bg-blue-400/10",
    badgeText: "text-blue-700 dark:text-blue-400",
    badgeBorder: "border-blue-200 dark:border-blue-400/20",
    glowColor: "rgba(59, 130, 246, 0.15)",
    gradient: "from-blue-500 to-indigo-600",
  },
  Rust: {
    icon: Hexagon,
    badgeBg: "bg-orange-500/10 dark:bg-orange-400/10",
    badgeText: "text-orange-700 dark:text-orange-400",
    badgeBorder: "border-orange-200 dark:border-orange-400/20",
    glowColor: "rgba(249, 115, 22, 0.15)",
    gradient: "from-orange-500 to-red-600",
  },
  "C++": {
    icon: Layers,
    badgeBg: "bg-indigo-500/10 dark:bg-indigo-400/10",
    badgeText: "text-indigo-700 dark:text-indigo-400",
    badgeBorder: "border-indigo-200 dark:border-indigo-400/20",
    glowColor: "rgba(99, 102, 241, 0.15)",
    gradient: "from-indigo-500 to-purple-600",
  },
  C: {
    icon: Layers,
    badgeBg: "bg-blue-500/10 dark:bg-blue-400/10",
    badgeText: "text-blue-700 dark:text-blue-400",
    badgeBorder: "border-blue-200 dark:border-blue-400/20",
    glowColor: "rgba(59, 130, 246, 0.15)",
    gradient: "from-blue-500 to-indigo-600",
  },
  Python: {
    icon: Coffee,
    badgeBg: "bg-emerald-500/10 dark:bg-emerald-400/10",
    badgeText: "text-emerald-700 dark:text-emerald-400",
    badgeBorder: "border-emerald-200 dark:border-emerald-400/20",
    glowColor: "rgba(16, 185, 129, 0.15)",
    gradient: "from-emerald-500 to-teal-600",
  },
  Shell: {
    icon: Code2,
    badgeBg: "bg-green-500/10 dark:bg-green-400/10",
    badgeText: "text-green-700 dark:text-green-400",
    badgeBorder: "border-green-200 dark:border-green-400/20",
    glowColor: "rgba(34, 197, 94, 0.15)",
    gradient: "from-green-500 to-emerald-600",
  },
  HTML: {
    icon: Code2,
    badgeBg: "bg-rose-500/10 dark:bg-rose-400/10",
    badgeText: "text-rose-700 dark:text-rose-400",
    badgeBorder: "border-rose-200 dark:border-rose-400/20",
    glowColor: "rgba(244, 63, 94, 0.15)",
    gradient: "from-rose-500 to-red-600",
  },
  Java: {
    icon: Coffee,
    badgeBg: "bg-red-500/10 dark:bg-red-400/10",
    badgeText: "text-red-700 dark:text-red-400",
    badgeBorder: "border-red-200 dark:border-red-400/20",
    glowColor: "rgba(239, 68, 68, 0.15)",
    gradient: "from-red-500 to-rose-600",
  },
  SYS: {
    icon: Layers,
    badgeBg: "bg-violet-500/10 dark:bg-violet-400/10",
    badgeText: "text-violet-700 dark:text-violet-400",
    badgeBorder: "border-violet-200 dark:border-violet-400/20",
    glowColor: "rgba(139, 92, 246, 0.15)",
    gradient: "from-violet-500 to-purple-600",
  },
  AI: {
    icon: Hexagon,
    badgeBg: "bg-fuchsia-500/10 dark:bg-fuchsia-400/10",
    badgeText: "text-fuchsia-700 dark:text-fuchsia-400",
    badgeBorder: "border-fuchsia-200 dark:border-fuchsia-400/20",
    glowColor: "rgba(217, 70, 239, 0.15)",
    gradient: "from-fuchsia-500 to-pink-600",
  },
  DevOps: {
    icon: Layers,
    badgeBg: "bg-sky-500/10 dark:bg-sky-400/10",
    badgeText: "text-sky-700 dark:text-sky-400",
    badgeBorder: "border-sky-200 dark:border-sky-400/20",
    glowColor: "rgba(14, 165, 233, 0.15)",
    gradient: "from-sky-500 to-blue-600",
  },
  Web: {
    icon: Code2,
    badgeBg: "bg-teal-500/10 dark:bg-teal-400/10",
    badgeText: "text-teal-700 dark:text-teal-400",
    badgeBorder: "border-teal-200 dark:border-teal-400/20",
    glowColor: "rgba(20, 184, 166, 0.15)",
    gradient: "from-teal-500 to-emerald-600",
  },
  Mobile: {
    icon: Layers,
    badgeBg: "bg-blue-500/10 dark:bg-blue-400/10",
    badgeText: "text-blue-700 dark:text-blue-400",
    badgeBorder: "border-blue-200 dark:border-blue-400/20",
    glowColor: "rgba(59, 130, 246, 0.15)",
    gradient: "from-blue-500 to-indigo-600",
  },
  Gaming: {
    icon: Hexagon,
    badgeBg: "bg-purple-500/10 dark:bg-purple-400/10",
    badgeText: "text-purple-700 dark:text-purple-400",
    badgeBorder: "border-purple-200 dark:border-purple-400/20",
    glowColor: "rgba(168, 85, 247, 0.15)",
    gradient: "from-purple-500 to-indigo-600",
  },
  Ruby: {
    icon: Code2,
    badgeBg: "bg-rose-500/10 dark:bg-rose-400/10",
    badgeText: "text-rose-700 dark:text-rose-400",
    badgeBorder: "border-rose-200 dark:border-rose-400/20",
    glowColor: "rgba(244, 63, 94, 0.15)",
    gradient: "from-rose-500 to-red-600",
  },
  PHP: {
    icon: Code2,
    badgeBg: "bg-indigo-500/10 dark:bg-indigo-400/10",
    badgeText: "text-indigo-700 dark:text-indigo-400",
    badgeBorder: "border-indigo-200 dark:border-indigo-400/20",
    glowColor: "rgba(99, 102, 241, 0.15)",
    gradient: "from-indigo-500 to-blue-600",
  },
  Cybersecurity: {
    icon: Lock,
    badgeBg: "bg-yellow-500/10 dark:bg-yellow-400/10",
    badgeText: "text-yellow-700 dark:text-yellow-400",
    badgeBorder: "border-yellow-200 dark:border-yellow-400/20",
    glowColor: "rgba(234, 179, 8, 0.15)",
    gradient: "from-yellow-500 to-amber-600",
  },
  Dart: {
    icon: Code2,
    badgeBg: "bg-cyan-500/10 dark:bg-cyan-400/10",
    badgeText: "text-cyan-700 dark:text-cyan-400",
    badgeBorder: "border-cyan-200 dark:border-cyan-400/20",
    glowColor: "rgba(6, 182, 212, 0.15)",
    gradient: "from-cyan-500 to-blue-600",
  },
  Open: {
    icon: Code2,
    badgeBg: "bg-emerald-500/10 dark:bg-emerald-400/10",
    badgeText: "text-emerald-700 dark:text-emerald-400",
    badgeBorder: "border-emerald-200 dark:border-emerald-400/20",
    glowColor: "rgba(16, 185, 129, 0.15)",
    gradient: "from-emerald-500 to-teal-600",
  },
  General: {
    icon: FolderCode,
    badgeBg: "bg-slate-500/10 dark:bg-slate-400/10",
    badgeText: "text-slate-700 dark:text-slate-400",
    badgeBorder: "border-slate-200 dark:border-slate-400/20",
    glowColor: "rgba(148, 163, 184, 0.15)",
    gradient: "from-slate-600 to-gray-700",
  },
  Unknown: {
    icon: FolderCode,
    badgeBg: "bg-slate-500/10 dark:bg-slate-400/10",
    badgeText: "text-slate-700 dark:text-slate-400",
    badgeBorder: "border-slate-200 dark:border-slate-400/20",
    glowColor: "rgba(148, 163, 184, 0.15)",
    gradient: "from-slate-600 to-gray-700",
  },
};

export default function SquadCard({ post, currentUserId, onEdit, onManageRequests }: SquadCardProps) {
  const utils = trpc.useUtils();
  const [hasCopied, setHasCopied] = React.useState(false);
  const isAuthor = post.authorId === currentUserId;
  const isFull = post.currentMembers >= post.maxMembers;
  
  const cleanProjectName = post.projectName.replace(/\s+(Project|Group)$/i, '');
  const language = post.language || detectLanguage(post.projectName, post.projectId);
  
  // Case-insensitive lookup
  const matchedKey = Object.keys(LANGUAGE_CONFIG).find(
    (key) => key.toLowerCase() === language.toLowerCase()
  );
  const langConfig = LANGUAGE_CONFIG[matchedKey || "Unknown"] || LANGUAGE_CONFIG.Unknown;
  const LangIcon = langConfig.icon;

  // Author avatar fallback
  const initials = post.authorLogin.toUpperCase().slice(0, 2);
  const avatarSrc = post.authorAvatarUrl 
    ? (post.authorAvatarUrl.startsWith("http") ? post.authorAvatarUrl : `https://learn.zone01oujda.ma${post.authorAvatarUrl}`)
    : undefined;

  // Mutations
  const applyMutation = trpc.squads.toggleSquadApplication.useMutation({
    onSuccess: () => {
      toast.success("Application submitted successfully!");
      utils.squads.getBoard.invalidate();
      utils.squads.getUserSquadPosts.invalidate();
    },
    onError: (err: any) => {
      toast.error(err.message || "Failed to submit application.");
    }
  });

  const deletePostMutation = trpc.squads.deletePost.useMutation({
    onSuccess: () => {
      toast.success("Squad post deleted successfully!");
      utils.squads.getBoard.invalidate();
      utils.squads.getUserSquadPosts.invalidate();
    },
    onError: (err: any) => {
      toast.error(err.message || "Failed to delete squad post.");
    }
  });

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (window.confirm("Are you sure you want to delete this squad post?")) {
      deletePostMutation.mutate({ postId: post.id });
    }
  };

  const handleEditClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onEdit?.(post);
  };

  const handleManageClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onManageRequests?.(post.id);
  };

  return (
    <div className={`group relative flex flex-col justify-between rounded-2xl backdrop-blur-xl border bg-white/80 dark:bg-slate-900/40 border-slate-200 dark:border-white/5 hover:border-slate-300 dark:hover:border-slate-500/50 shadow-2xl transition-all duration-300 h-full text-slate-900 dark:text-white overflow-hidden`}
         style={{ boxShadow: `0 10px 40px ${langConfig.glowColor}` }}>
      
      {/* Top Section */}
      <div className="flex flex-col items-center p-6 pb-4">
        
        {/* Status and Edit Badges */}
        <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className={`px-3 py-1 text-xs font-bold rounded-full border shadow-sm transition-colors ${
              post.status === "Succeeded" 
                ? "bg-green-500/10 text-green-400 border-green-500/30 shadow-[0_0_10px_rgba(34,197,94,0.1)]" 
                : post.status === "Failed" 
                ? "bg-red-500/10 text-red-400 border-red-500/30 shadow-[0_0_10px_rgba(239,68,68,0.1)]" 
                : "bg-blue-500/10 text-blue-400 border-blue-500/30 shadow-[0_0_10px_rgba(59,130,246,0.1)]"
            }`}>
              {post.status}
            </div>
          </div>
          
          {isAuthor && (
            <div className="flex items-center gap-1.5 p-1.5 bg-white/90 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-white/5 z-10 shadow-sm">
              <button onClick={handleEditClick} title="Edit Squad Post" className="p-1 rounded hover:bg-slate-100 dark:hover:bg-white/10 transition-colors">
                <Pencil className="w-3.5 h-3.5 text-slate-500 hover:text-slate-900 dark:text-gray-400 dark:hover:text-white" />
              </button>
              <button onClick={handleDeleteClick} title="Delete Squad Post" className="p-1 rounded hover:bg-slate-100 dark:hover:bg-white/10 transition-colors">
                <Trash2 className="w-3.5 h-3.5 text-slate-500 hover:text-red-500 dark:text-gray-400 dark:hover:text-red-400" />
              </button>
            </div>
          )}
        </div>

        {/* Avatar Stack (Hero) */}
        <div className="flex flex-col items-center w-full mt-6">
          <div className="flex items-center justify-center -space-x-4 my-4">
            {/* 1. Render actual joined members */}
            {post.members?.map((member, index) => {
              const memberInitials = (member.login || "?").toUpperCase().slice(0, 2);
              const mAvatarSrc = member.avatarUrl 
                ? (member.avatarUrl.startsWith("http") ? member.avatarUrl : `https://learn.zone01oujda.ma${member.avatarUrl}`)
                : undefined;

              return (
                <div key={index} style={{ zIndex: 50 - index }} className="relative w-16 h-16 rounded-full border-[3px] border-white dark:border-[#131521] shadow-lg flex items-center justify-center hover:scale-110 transition-transform duration-300 hover:z-50 overflow-visible bg-slate-100 dark:bg-slate-800" title={member.login}>
                  {/* Existing Avatar Image/Initials Logic here */}
                  {mAvatarSrc ? (
                    <img src={mAvatarSrc} alt={member.login} className="w-full h-full rounded-full object-cover" />
                  ) : (
                    <div className="w-full h-full rounded-full flex items-center justify-center text-sm font-bold text-slate-700 dark:text-white bg-slate-200 dark:bg-slate-700">
                      {memberInitials}
                    </div>
                  )}

                  {/* NEW: Leader Crown Badge */}
                  {index === 0 && (
                    <div 
                      className="absolute -top-1.5 -right-1.5 bg-gradient-to-b from-yellow-300 via-amber-400 to-amber-600 border-[2.5px] border-[#131521] rounded-full p-[3px] shadow-[0_0_12px_rgba(251,191,36,0.8)] z-20 hover:rotate-12 transition-transform duration-300"
                      title="Team Leader"
                    >
                      <Crown className="w-3.5 h-3.5 text-[#3b2100] drop-shadow-sm" strokeWidth={3.5} />
                    </div>
                  )}
                </div>
              );
            })}

            {/* 2. Render empty placeholder slots */}
            {Array.from({ length: Math.max(0, post.maxMembers - (post.members?.length || 0)) }).map((_, index) => (
              <div 
                key={`empty-${index}`} 
                style={{ zIndex: 30 - index }}
                className="w-16 h-16 rounded-full border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/30 flex items-center justify-center relative hover:scale-110 transition-transform duration-300"
              >
                <Plus className="w-5 h-5 text-slate-400 dark:text-slate-500" />
              </div>
            ))}
          </div>
        </div>

        {/* Project Info */}
        <h3 className="text-xl font-bold text-slate-900 dark:text-white text-center mt-2 line-clamp-1">
          {cleanProjectName}
        </h3>
        
        {/* Language Pill */}
        <div className="mt-3">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider ${langConfig.badgeBg} ${langConfig.badgeText} border ${langConfig.badgeBorder}`}>
             <LangIcon className="w-3.5 h-3.5" /> {post.language || language}
          </span>
        </div>
      </div>

      {/* Description */}
      <div className="px-6 pb-2 flex-grow">
        <p className="text-sm text-slate-600 dark:text-gray-400 text-center line-clamp-2">
          {post.description || `Looking for dedicated talents to complete the ${cleanProjectName} project together.`}
        </p>
      </div>

      {/* Bottom Actions Area */}
      <div className="bg-slate-50/80 dark:bg-slate-950/50 p-5 mt-4 border-t border-slate-200 dark:border-white/5 flex flex-col gap-3">
        <div className="flex items-center justify-between px-2 mb-2">
           <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Team Size</span>
           <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
             {post.currentMembers} / {post.maxMembers} Members
           </span>
        </div>
        
        {isAuthor ? (
          <button
            onClick={handleManageClick}
            className={`flex justify-center items-center gap-2 w-full py-2.5 text-sm font-bold bg-gradient-to-r ${langConfig.gradient} opacity-90 hover:opacity-100 text-white rounded-xl transition-all active:scale-95 shadow-lg`}
          >
            <Users className="w-4 h-4" />
            Manage Requests
          </button>
        ) : post.currentUserRequestStatus ? (
          <div className="w-full">
            {post.currentUserRequestStatus === "accepted" ? (
              <span className="flex items-center justify-center w-full gap-2 py-2.5 text-sm font-bold rounded-xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-400">
                <Check className="w-4 h-4" />
                Accepted
              </span>
            ) : post.currentUserRequestStatus === "rejected" ? (
              <span className="flex items-center justify-center w-full gap-2 py-2.5 text-sm font-bold rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-400">
                <X className="w-4 h-4" />
                Declined
              </span>
            ) : (
              <span className="flex items-center justify-center w-full gap-2 py-2.5 text-sm font-bold rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-400">
                <Clock className="w-4 h-4" />
                Pending
              </span>
            )}
          </div>
        ) : isFull || post.status === "closed" ? (
          <button disabled className="flex justify-center items-center w-full py-2.5 text-sm font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500 rounded-xl cursor-not-allowed">
            {post.status === "closed" && !isFull ? "Closed" : "Full"}
          </button>
        ) : post.status === "Succeeded" ? (
          <button
            disabled
            className="w-full py-2.5 rounded-xl text-sm font-bold bg-slate-100/50 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 cursor-not-allowed border border-slate-200 dark:border-white/5 flex items-center justify-center gap-2 transition-all"
          >
            <Lock className="w-4 h-4" />
            Locked
          </button>
        ) : (
          <div className="flex gap-2 w-full">
            {/* Button 1: Contact Leader */}
            <button
              disabled={hasCopied}
              className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all duration-300 flex items-center justify-center gap-1.5 ${
                hasCopied
                  ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/50 shadow-[0_0_15px_rgba(16,185,129,0.2)] scale-95"
                  : "bg-blue-500/10 text-blue-400 border border-blue-500/30 hover:bg-blue-500 hover:text-white shadow-[0_0_10px_rgba(59,130,246,0.1)] hover:shadow-[0_0_15px_rgba(59,130,246,0.3)]"
              }`}
              onClick={(e) => {
                e.preventDefault();
                if (!hasCopied) {
                  const leaderLogin = post.members?.[0]?.login;
                  if (leaderLogin) {
                    navigator.clipboard.writeText(leaderLogin);
                    setHasCopied(true);
                    toast.success(`Copied leader username: @${leaderLogin}\nMessage them on Discord!`);
                    setTimeout(() => setHasCopied(false), 2500);
                  }
                }
              }}
              title="Copy Leader Username"
            >
              {hasCopied ? (
                <div className="flex items-center gap-1.5 animate-pulse">
                  <Check className="w-4 h-4" />
                  Copied!
                </div>
              ) : (
                <>
                  <MessageCircle className="w-4 h-4" />
                  Contact
                </>
              )}
            </button>

            {/* Button 2: Open in Intranet */}
            <button
              className="flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all duration-300 flex items-center justify-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500 hover:text-white shadow-[0_0_10px_rgba(16,185,129,0.1)] hover:shadow-[0_0_15px_rgba(16,185,129,0.3)]"
              onClick={(e) => {
                e.preventDefault();
                const formattedProjectName = post.projectName.toLowerCase();
                const intranetUrl = `https://learn.zone01oujda.ma/intra/oujda/module/${formattedProjectName}`;
                window.open(intranetUrl, "_blank", "noopener,noreferrer");
              }}
              title="Open in Zone 01 Intranet"
            >
              <ExternalLink className="w-4 h-4" />
              Intranet
            </button>
          </div>
        )}
      </div>
    </div>
  );
}