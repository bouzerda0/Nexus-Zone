import React from "react";
import {
  Pencil,
  Trash2,
  Users,
  Check,
  X,
  Clock,
  Plus,
  Code2,
  Layers,
  Hexagon,
  Braces,
  Coffee,
  FolderCode,
  Crown,
  MessageCircle,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import { toast } from "sonner";
import {
  formatSquadDate,
  formatSquadGrade,
  getLifecycleRingMeta,
  getSquadStageLabel,
  isSquadGroupOpenToJoin,
  normalizeZone01Avatar,
  resolveCardLeaderLogin,
  resolveSquadCapacity,
  type SquadAuditorEntry,
  type SquadLifecycleStage,
} from "@/lib/squads";

export interface SquadPost {
  id: number;
  authorId: number;
  authorLogin: string;
  authorAvatarUrl: string | null;
  captainLogin?: string | null;
  viewerIsMember?: boolean;
  rawStatus?: "active" | "finished" | "working";
  groupStatus?: string | null;
  startedWorkingAt?: string | null;
  projectId: string;
  projectName: string;
  description: string | null;
  currentMembers: number;
  maxMembers: number | null;
  status: "open" | "closed" | "In Progress" | "Succeeded" | "Failed";
  lifecycleStage?: SquadLifecycleStage;
  grade?: number | null;
  validatedAt?: string | null;
  createdAt: string | Date;
  currentUserRequestStatus: "pending" | "accepted" | "rejected" | null;
  language?: string;
  members?: { login: string; avatarUrl: string | null; isLeader?: boolean }[];
  auditors?: SquadAuditorEntry[];
  auditsDone?: number;
  auditsTotal?: number;
  auditsUnavailable?: boolean;
  auditsFromCache?: boolean;
  outcomeSource?: "latest_progress" | "audit" | null;
  upstreamWarning?: string | null;
}

export interface SquadCardProps {
  post: SquadPost;
  currentUserId?: number;
  onEdit?: (post: SquadPost) => void;
  onManageRequests?: (postId: number) => void;
}

const detectLanguage = (projectName: string, path: string): string => {
  const lowerName = `${projectName} ${path}`.toLowerCase();
  if (lowerName.includes("shell") || lowerName.includes("0-shell")) return "Shell";
  if (lowerName.includes("go")) return "Golang";
  if (
    lowerName.includes("js") ||
    lowerName.includes("javascript") ||
    lowerName.includes("react") ||
    lowerName.includes("ts") ||
    lowerName.includes("typescript")
  ) {
    return "JavaScript";
  }
  if (lowerName.includes("rust")) return "Rust";
  if (lowerName.includes("c++") || lowerName.includes("cpp")) return "C++";
  if (lowerName.includes("python")) return "Python";
  return "Unknown";
};

const LANGUAGE_CONFIG: Record<
  string,
  {
    icon: React.ComponentType<{ className?: string }>;
    text: string;
    dot: string;
    gradient: string;
  }
> = {
  Golang: {
    icon: Code2,
    text: "text-cyan-700 dark:text-cyan-300",
    dot: "bg-cyan-400",
    gradient: "from-cyan-500 to-blue-600",
  },
  Go: {
    icon: Code2,
    text: "text-cyan-700 dark:text-cyan-300",
    dot: "bg-cyan-400",
    gradient: "from-cyan-500 to-blue-600",
  },
  JavaScript: {
    icon: Braces,
    text: "text-amber-700 dark:text-yellow-300",
    dot: "bg-yellow-400",
    gradient: "from-yellow-500 to-orange-600",
  },
  TypeScript: {
    icon: Braces,
    text: "text-blue-700 dark:text-blue-300",
    dot: "bg-blue-400",
    gradient: "from-blue-500 to-indigo-600",
  },
  Rust: {
    icon: Hexagon,
    text: "text-orange-700 dark:text-orange-300",
    dot: "bg-orange-400",
    gradient: "from-orange-500 to-red-600",
  },
  "C++": {
    icon: Layers,
    text: "text-indigo-700 dark:text-indigo-300",
    dot: "bg-indigo-400",
    gradient: "from-indigo-500 to-purple-600",
  },
  Python: {
    icon: Coffee,
    text: "text-emerald-700 dark:text-emerald-300",
    dot: "bg-emerald-400",
    gradient: "from-emerald-500 to-teal-600",
  },
  Java: {
    icon: Coffee,
    text: "text-rose-700 dark:text-rose-300",
    dot: "bg-rose-400",
    gradient: "from-red-500 to-rose-600",
  },
  Shell: {
    icon: Code2,
    text: "text-teal-700 dark:text-teal-300",
    dot: "bg-teal-400",
    gradient: "from-teal-500 to-cyan-600",
  },
  General: {
    icon: FolderCode,
    text: "text-slate-600 dark:text-slate-400",
    dot: "bg-slate-400",
    gradient: "from-slate-600 to-slate-700",
  },
  Unknown: {
    icon: FolderCode,
    text: "text-slate-600 dark:text-slate-400",
    dot: "bg-slate-400",
    gradient: "from-slate-600 to-slate-700",
  },
};

function resolveStage(post: SquadPost): SquadLifecycleStage {
  if (post.lifecycleStage) return post.lifecycleStage;
  if (post.status === "Succeeded") return "validated";
  if (post.status === "Failed") return "failed";
  if (post.status === "In Progress") return "working";
  return "unknown";
}

function getStageTextClass(stage: SquadLifecycleStage): string {
  switch (stage) {
    case "validated":
      return "text-emerald-700 dark:text-emerald-400";
    case "failed":
      return "text-rose-700 dark:text-rose-400";
    case "submitted":
      return "text-amber-700 dark:text-amber-300";
    case "working":
      return "text-sky-700 dark:text-sky-300";
    case "setup":
      return "text-slate-700 dark:text-slate-200";
    case "unknown":
    default:
      return "text-slate-500 dark:text-slate-400";
  }
}

function getStageDotClass(stage: SquadLifecycleStage): string {
  switch (stage) {
    case "working":
      return "bg-sky-500 dark:bg-cyan-400";
    case "setup":
      return "bg-sky-400/80 dark:bg-sky-300/80";
    default:
      return "bg-slate-400 dark:bg-slate-500";
  }
}

function describeRingArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(rad(startDeg));
  const y1 = cy + r * Math.sin(rad(startDeg));
  const x2 = cx + r * Math.cos(rad(endDeg));
  const y2 = cy + r * Math.sin(rad(endDeg));
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

const RING_SEGMENTS = [
  describeRingArc(39, 39, 35, -81, -9),
  describeRingArc(39, 39, 35, 9, 81),
  describeRingArc(39, 39, 35, 99, 171),
  describeRingArc(39, 39, 35, 189, 261),
] as const;

function getSegmentStrokeClass(stage: SquadLifecycleStage, index: number, activeCount: number): string {
  if (index >= activeCount) {
    return "stroke-slate-300/60 dark:stroke-white/15";
  }
  if (stage === "validated") return "stroke-emerald-500 dark:stroke-emerald-400";
  if (stage === "failed") return "stroke-rose-500/85 dark:stroke-rose-400/85";
  if (stage === "submitted") return "stroke-amber-500 dark:stroke-amber-400";
  if (stage === "unknown") return "stroke-slate-400/70 dark:stroke-slate-500/70";
  return "stroke-sky-500 dark:stroke-cyan-400";
}

function getCardFrameClass(stage: SquadLifecycleStage): string {
  if (stage === "validated") {
    return "border-emerald-500/35 dark:border-emerald-400/30 hover:border-emerald-500/60 dark:hover:border-emerald-400/50 shadow-[0_12px_36px_-16px_rgba(16,185,129,0.28)] dark:shadow-[0_14px_40px_-14px_rgba(16,185,129,0.3)]";
  }
  if (stage === "failed") {
    return "border-rose-500/25 dark:border-rose-400/25 hover:border-rose-500/45 dark:hover:border-rose-400/40";
  }
  if (stage === "submitted") {
    return "border-amber-500/25 dark:border-amber-400/25 hover:border-amber-500/45 dark:hover:border-amber-400/40";
  }
  return "border-slate-200/85 dark:border-white/[0.09] hover:border-slate-300 dark:hover:border-white/[0.18]";
}

function CaptainLifecycleRing({
  stage,
  rawStatus,
  login,
  avatarSrc,
  isLeader,
}: {
  stage: SquadLifecycleStage;
  rawStatus?: string;
  login: string;
  avatarSrc?: string;
  isLeader: boolean;
}) {
  const meta = getLifecycleRingMeta(stage, rawStatus);
  const initials = (login || "?").toUpperCase().slice(0, 2);

  return (
    <div
      tabIndex={0}
      role="img"
      aria-label={`${isLeader ? `${login} (Captain), ` : `${login}, `}${meta.tooltip}`}
      title={meta.tooltip}
      className="group/ring relative w-[78px] h-[78px] shrink-0 flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
    >
      <svg
        viewBox="0 0 78 78"
        aria-hidden="true"
        className="w-[78px] h-[78px] overflow-visible pointer-events-none"
      >
        {RING_SEGMENTS.map((d, index) => (
          <path
            key={index}
            d={d}
            fill="none"
            strokeWidth={3.25}
            strokeLinecap="round"
            className={`transition-colors duration-200 ${getSegmentStrokeClass(
              stage,
              index,
              meta.activeCount
            )}`}
          />
        ))}
      </svg>

      <div className="absolute inset-0 flex items-center justify-center">
        <div className="w-[58px] h-[58px] rounded-full overflow-hidden ring-2 ring-white/90 dark:ring-slate-900 bg-slate-100 dark:bg-slate-800 flex items-center justify-center shadow-sm">
          {avatarSrc ? (
            <img src={avatarSrc} alt={login} className="w-full h-full object-cover" />
          ) : (
            <span className="text-sm font-bold text-slate-700 dark:text-slate-100">{initials}</span>
          )}
        </div>
      </div>

      {isLeader && (
        <div
          aria-hidden="true"
          className="absolute -top-2 left-1/2 -translate-x-1/2 bg-gradient-to-b from-yellow-300 via-amber-400 to-amber-600 border border-white dark:border-slate-900 rounded-full p-0.5 shadow-sm z-20"
        >
          <Crown className="w-2.5 h-2.5 text-[#3b2100]" strokeWidth={3} />
        </div>
      )}

      <div
        role="tooltip"
        className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 z-40 w-max max-w-[240px] text-center rounded-lg border border-slate-200/80 dark:border-white/15 bg-white/95 dark:bg-slate-950/92 backdrop-blur-md px-2.5 py-1 text-[10px] leading-tight font-medium text-slate-700 dark:text-slate-100 shadow-lg opacity-0 translate-y-1 transition-all duration-150 group-hover/ring:opacity-100 group-hover/ring:translate-y-0 group-focus/ring:opacity-100 group-focus/ring:translate-y-0"
      >
        {meta.tooltip}
      </div>
    </div>
  );
}

export default function SquadCard({
  post,
  currentUserId,
  onEdit,
  onManageRequests,
}: SquadCardProps) {
  const utils = trpc.useUtils();
  const [hasCopied, setHasCopied] = React.useState(false);

  const isAuthor = Boolean(currentUserId && post.authorId > 0 && post.authorId === currentUserId);
  const resolvedLeaderLogin = resolveCardLeaderLogin(post);
  const stage = resolveStage(post);
  const isValidated = stage === "validated";
  const isFailed = stage === "failed";
  const formattedGrade = formatSquadGrade(post.grade);
  const formattedDate = formatSquadDate(post.validatedAt);

  const capacity = resolveSquadCapacity({
    members: post.members,
    currentMembers: post.currentMembers,
    maxMembers: post.maxMembers,
    captainLogin: resolvedLeaderLogin,
  });
  const isOpenToJoin = isSquadGroupOpenToJoin({
    groupStatus: post.groupStatus,
    lifecycleStage: stage,
    startedWorkingAt: post.startedWorkingAt,
  });

  const leaderMemberIndex = capacity.uniqueMembers.findIndex((member) => member.isLeader);
  const ringMemberIndex = leaderMemberIndex >= 0 ? leaderMemberIndex : 0;
  const ringMember = capacity.uniqueMembers[ringMemberIndex];
  const otherMembers = capacity.uniqueMembers.filter((_, index) => index !== ringMemberIndex);
  const emptySlots =
    capacity.maxSize !== null ? Math.max(0, capacity.maxSize - capacity.uniqueCount) : 0;

  const cleanProjectName = post.projectName.replace(/\s+(Project|Group)$/i, "");
  const language = post.language || detectLanguage(post.projectName, post.projectId);
  const matchedKey = Object.keys(LANGUAGE_CONFIG).find(
    (key) => key.toLowerCase() === language.toLowerCase()
  );
  const langConfig = LANGUAGE_CONFIG[matchedKey || "Unknown"] || LANGUAGE_CONFIG.Unknown;
  const LangIcon = langConfig.icon;
  const showOutcomeMeta = (isValidated || isFailed) && Boolean(formattedGrade || formattedDate);

  const barToneClass = capacity.isFull
    ? "bg-rose-500/85 dark:bg-rose-400/85"
    : isValidated
    ? "bg-emerald-500 dark:bg-emerald-400"
    : isOpenToJoin
    ? "bg-sky-500 dark:bg-cyan-400"
    : "bg-slate-400/75 dark:bg-slate-500/75";

  const deletePostMutation = trpc.squads.deletePost.useMutation({
    onSuccess: () => {
      toast.success("Squad post deleted successfully!");
      utils.squads.getBoard.invalidate();
      utils.squads.getUserSquadPosts.invalidate();
    },
    onError: (err) => {
      toast.error(err.message || "Failed to delete squad post.");
    },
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

  const handleContactClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!hasCopied && resolvedLeaderLogin) {
      navigator.clipboard.writeText(resolvedLeaderLogin);
      setHasCopied(true);
      toast.success(
        `Copied leader username: @${resolvedLeaderLogin}\nMessage them on Discord!`
      );
      setTimeout(() => setHasCopied(false), 2500);
    }
  };

  return (
    <article
      className={`group relative flex flex-col justify-between min-h-[328px] rounded-2xl border bg-white/70 dark:bg-slate-900/50 backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 h-full text-slate-900 dark:text-white overflow-hidden shadow-[0_10px_30px_-14px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_34px_-12px_rgba(0,0,0,0.5)] ring-1 ring-inset ring-white/50 dark:ring-white/[0.04] ${getCardFrameClass(
        stage
      )}`}
    >
      <div className="p-6 flex flex-col gap-5 flex-1">
        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide ${getStageTextClass(
              stage
            )}`}
          >
            {isValidated ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : isFailed ? (
              <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : stage === "submitted" ? (
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${getStageDotClass(stage)}`}
                aria-hidden="true"
              />
            )}
            <span>{getSquadStageLabel(stage, post.rawStatus)}</span>
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.08em] ${langConfig.text}`}
            >
              <LangIcon className="w-3 h-3 shrink-0 opacity-90" aria-hidden="true" />
              <span>{post.language || language}</span>
            </span>

            {isAuthor && (
              <div className="flex items-center gap-0.5 pl-1 border-l border-slate-200/80 dark:border-white/10">
                <button
                  type="button"
                  onClick={handleEditClick}
                  title="Edit Squad Post"
                  aria-label="Edit squad post"
                  className="p-1 rounded-md hover:bg-slate-200/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white" />
                </button>
                <button
                  type="button"
                  onClick={handleDeleteClick}
                  title="Delete Squad Post"
                  aria-label="Delete squad post"
                  className="p-1 rounded-md hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-slate-500 hover:text-rose-500 dark:text-slate-400 dark:hover:text-rose-400" />
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center text-center py-4">
          <div className="flex items-center justify-center gap-2.5 mb-5">
            {ringMember ? (
              <CaptainLifecycleRing
                stage={stage}
                rawStatus={post.rawStatus}
                login={ringMember.login}
                avatarSrc={normalizeZone01Avatar(ringMember.avatarUrl) ?? undefined}
                isLeader={ringMember.isLeader}
              />
            ) : (
              <CaptainLifecycleRing
                stage={stage}
                rawStatus={post.rawStatus}
                login={resolvedLeaderLogin || "?"}
                avatarSrc={normalizeZone01Avatar(post.authorAvatarUrl) ?? undefined}
                isLeader={Boolean(resolvedLeaderLogin)}
              />
            )}

            {(otherMembers.length > 0 || emptySlots > 0) && (
              <div className="flex items-center -space-x-2.5">
                {otherMembers.map((member, index) => {
                  const memberInitials = (member.login || "?").toUpperCase().slice(0, 2);
                  const mAvatarSrc = normalizeZone01Avatar(member.avatarUrl) ?? undefined;
                  return (
                    <div
                      key={member.login.toLowerCase()}
                      style={{ zIndex: 30 - index }}
                      className="relative w-11 h-11 rounded-full ring-2 ring-white/90 dark:ring-slate-900 flex items-center justify-center bg-slate-100 dark:bg-slate-800 overflow-hidden shadow-sm transition-transform duration-150 hover:scale-105"
                      title={member.login}
                    >
                      {mAvatarSrc ? (
                        <img
                          src={mAvatarSrc}
                          alt={member.login}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-100">
                          {memberInitials}
                        </span>
                      )}
                    </div>
                  );
                })}

                {Array.from({ length: emptySlots }).map((_, index) => (
                  <div
                    key={`empty-${index}`}
                    style={{ zIndex: 15 - index }}
                    className="w-11 h-11 rounded-full border border-dashed border-slate-300/90 dark:border-white/20 bg-slate-100/50 dark:bg-white/[0.03] flex items-center justify-center relative"
                    aria-hidden="true"
                  >
                    <Plus className="w-4 h-4 text-slate-400 dark:text-slate-500" />
                  </div>
                ))}
              </div>
            )}
          </div>

          <h3 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white line-clamp-1 px-1">
            {cleanProjectName}
          </h3>

          {showOutcomeMeta && (
            <div
              className={`mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums ${
                isValidated
                  ? "text-emerald-700/90 dark:text-emerald-400/90"
                  : "text-rose-700/90 dark:text-rose-400/90"
              }`}
            >
              <span>
                {formattedGrade ? `Grade ${formattedGrade}` : isValidated ? "Passed" : "Not passed"}
              </span>
              {formattedDate && (
                <>
                  <span aria-hidden="true" className="opacity-45">
                    ·
                  </span>
                  <span className="font-mono text-[10px] opacity-80">{formattedDate}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="px-6 py-4 border-t border-slate-200/70 dark:border-white/[0.07] bg-slate-50/50 dark:bg-white/[0.02] flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5 min-w-[92px]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium text-slate-500 dark:text-slate-400 uppercase tracking-[0.08em] text-[10px]">
              Team
            </span>
            <span
              className={`font-mono font-semibold tabular-nums text-xs ${
                capacity.isFull
                  ? "text-rose-600 dark:text-rose-400"
                  : isOpenToJoin
                  ? "text-slate-900 dark:text-slate-100"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {capacity.maxSize !== null
                ? `${capacity.uniqueCount} / ${capacity.maxSize}`
                : `${capacity.uniqueCount} ${capacity.uniqueCount === 1 ? "member" : "members"}`}
            </span>
          </div>
          {capacity.hasKnownMax && (
            <div
              className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden"
              aria-hidden="true"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${barToneClass}`}
                style={{ width: `${capacity.fillPercent}%` }}
              />
            </div>
          )}
        </div>

        {isAuthor ? (
          <button
            type="button"
            onClick={handleManageClick}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-gradient-to-r ${langConfig.gradient} opacity-95 hover:opacity-100 text-white rounded-xl transition-opacity cursor-pointer shrink-0 shadow-sm`}
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            Manage
          </button>
        ) : post.currentUserRequestStatus ? (
          post.currentUserRequestStatus === "accepted" ? (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 shrink-0">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Accepted
            </span>
          ) : post.currentUserRequestStatus === "rejected" ? (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-rose-500/12 text-rose-700 dark:text-rose-400 shrink-0">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              Declined
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-amber-500/12 text-amber-700 dark:text-amber-300 shrink-0">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              Pending
            </span>
          )
        ) : capacity.isFull ? (
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="inline-flex items-center justify-center px-4 py-2 rounded-xl text-xs font-semibold border border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300 cursor-not-allowed select-none shrink-0"
          >
            Full
          </button>
        ) : !isOpenToJoin ? (
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="inline-flex items-center justify-center px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300/60 dark:border-white/[0.08] bg-slate-200/50 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 cursor-not-allowed select-none shrink-0"
          >
            Started
          </button>
        ) : (
          <button
            type="button"
            disabled={hasCopied || !resolvedLeaderLogin}
            onClick={handleContactClick}
            title={
              resolvedLeaderLogin
                ? `Copy Leader Username (@${resolvedLeaderLogin})`
                : "Leader unavailable"
            }
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition-all shrink-0 ${
              hasCopied
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
                : !resolvedLeaderLogin
                ? "bg-slate-100/70 dark:bg-white/[0.04] text-slate-400 border-slate-200 dark:border-white/[0.08] cursor-not-allowed"
                : "bg-slate-900 dark:bg-white text-white dark:text-slate-950 border-transparent hover:bg-slate-800 dark:hover:bg-slate-100 cursor-pointer shadow-sm"
            }`}
          >
            {hasCopied ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                Contact
              </>
            )}
          </button>
        )}
      </div>
    </article>
  );
}