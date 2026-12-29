import { useState, useEffect, useRef, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import {
  UserPlus,
  Users,
  Check,
  X,
  Search,
  CheckCircle2,
  ShieldAlert,
  Loader2,
  ChevronDown,
  Code2,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import SquadCard, { type SquadPost } from "@/components/SquadCard";
import {
  SQUAD_STAGE_FILTER_CHIPS,
  countSquadsByStage,
  deduplicateSquadMembers,
  normalizeLogin,
  parseSquadStageFilter,
  type SquadStageFilter,
} from "@/lib/squads";

function SquadCardSkeleton() {
  return (
    <div className="flex flex-col justify-between min-h-[328px] rounded-2xl border border-slate-200/80 dark:border-white/[0.09] bg-white/70 dark:bg-slate-900/50 backdrop-blur-xl overflow-hidden animate-pulse">
      <div className="p-6 flex flex-col gap-5 flex-1">
        <div className="flex items-center justify-between">
          <div className="h-4 w-16 rounded bg-slate-200/80 dark:bg-white/[0.08]" />
          <div className="h-3.5 w-12 rounded bg-slate-200/70 dark:bg-white/[0.06]" />
        </div>
        <div className="flex-1 flex flex-col items-center justify-center gap-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="w-[78px] h-[78px] rounded-full bg-slate-200/80 dark:bg-white/[0.08]" />
            <div className="w-11 h-11 rounded-full bg-slate-200/60 dark:bg-white/[0.05]" />
          </div>
          <div className="h-5 w-32 rounded bg-slate-200/80 dark:bg-white/[0.08]" />
        </div>
      </div>
      <div className="px-6 py-4 border-t border-slate-200/70 dark:border-white/[0.07] bg-slate-50/50 dark:bg-white/[0.02] flex items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-[92px]">
          <div className="h-3 w-full rounded bg-slate-200/70 dark:bg-white/[0.06]" />
          <div className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08]" />
        </div>
        <div className="h-8 w-24 rounded-xl bg-slate-200/70 dark:bg-white/[0.07]" />
      </div>
    </div>
  );
}

function getChipActiveClass(stage: SquadStageFilter): string {
  switch (stage) {
    case "validated":
      return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/35";
    case "failed":
      return "bg-rose-500/12 text-rose-700 dark:text-rose-400 border-rose-500/35";
    case "submitted":
      return "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35";
    case "working":
      return "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/35";
    case "setup":
      return "bg-slate-500/15 text-slate-800 dark:text-slate-200 border-slate-400/35";
    case "all":
    default:
      return "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/35";
  }
}

export default function Squads() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [searchParams, setSearchParams] = useSearchParams();

  const searchQuery = searchParams.get("q") ?? "";
  const statusFilter = searchParams.get("scope") === "mine" ? "My Squads" : "All Squads";
  const stageFilter = parseSquadStageFilter(searchParams.get("stage"));
  const languageFilter = searchParams.get("lang") || "All";

  const [isLangOpen, setIsLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);
  const [managePostId, setManagePostId] = useState<number | null>(null);

  const updateParams = (updates: Record<string, string | null>) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(updates)) {
          if (!value || value === "all" || value === "All") {
            next.delete(key);
          } else {
            next.set(key, value);
          }
        }
        return next;
      },
      { replace: true }
    );
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(event.target as Node)) {
        setIsLangOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const currentUser = user?.login || user?.username || "";
  const normalizedCurrentUser = normalizeLogin(currentUser);

  const syncOutcomesMutation = trpc.squads.syncOutcomes.useMutation();

  const squadsQuery = trpc.squads.getAllSquads.useQuery(undefined, {
    staleTime: 45_000,
    retry: 1,
    enabled: Boolean(user),
  });

  const handleRefresh = async () => {
    try {
      await syncOutcomesMutation.mutateAsync();
    } catch {
    }
    await squadsQuery.refetch();
  };

  const squads = useMemo<SquadPost[]>(() => {
    const raw = squadsQuery.data ?? [];
    const seenMyProjects = new Set<string>();

    const deduped = raw.filter((group) => {
      const isMyGroup =
        Boolean(normalizedCurrentUser) &&
        (group.members.some((m) => normalizeLogin(m.userLogin) === normalizedCurrentUser) ||
          normalizeLogin(group.captainLogin) === normalizedCurrentUser);

      if (isMyGroup) {
        const key = group.projectName.trim().toLowerCase();
        if (key) {
          if (seenMyProjects.has(key)) return false;
          seenMyProjects.add(key);
        }
      }
      return true;
    });

    return deduped.map((group) => {
      const uniqueMembers = deduplicateSquadMembers(
        group.members.map((m) => ({
          login: m.userLogin,
          avatarUrl: m.avatarUrl,
          isLeader: m.isLeader,
        })),
        group.captainLogin
      );
      const uniqueCount = Math.max(uniqueMembers.length, 0);
      const realMax =
        typeof group.maxMembers === "number" && Number.isFinite(group.maxMembers) && group.maxMembers >= 1
          ? Math.floor(group.maxMembers)
          : null;

      return {
        id: group.id,
        authorId: 0,
        authorLogin: group.captainLogin || "",
        authorAvatarUrl:
          uniqueMembers.find((m) => m.isLeader)?.avatarUrl ??
          uniqueMembers[0]?.avatarUrl ??
          null,
        captainLogin: group.captainLogin,
        viewerIsMember: group.viewerIsMember,
        rawStatus: group.status,
        groupStatus: group.groupStatus ?? null,
        startedWorkingAt: group.startedWorkingAt ?? null,
        projectId: group.projectId,
        projectName: group.projectName,
        description: null,
        currentMembers: uniqueCount,
        maxMembers: realMax !== null ? Math.max(realMax, uniqueCount) : null,
        status:
          group.lifecycleStage === "validated"
            ? "Succeeded"
            : group.lifecycleStage === "failed"
            ? "Failed"
            : "In Progress",
        lifecycleStage: group.lifecycleStage,
        grade: group.grade,
        validatedAt: group.validatedAt,
        createdAt: group.createdAt,
        currentUserRequestStatus: null,
        language: group.language,
        members: uniqueMembers,
        auditors: group.auditors,
        auditsDone: group.auditsDone,
        auditsTotal: group.auditsTotal,
        auditsUnavailable: group.auditsUnavailable,
        auditsFromCache: group.auditsFromCache,
        outcomeSource: group.outcomeSource,
        upstreamWarning: group.upstreamWarning,
      };
    });
  }, [squadsQuery.data, normalizedCurrentUser]);

  useEffect(() => {
    const manageId = searchParams.get("manage");
    if (manageId && squads.length > 0) {
      const post = squads.find((p) => p.id === parseInt(manageId, 10));
      if (post && post.authorId === user?.id) {
        setManagePostId(post.id);
      }
      updateParams({ manage: null });
    }
  }, [searchParams, squads, user?.id]);

  const uniqueLanguages = useMemo(
    () => ["All", ...Array.from(new Set(squads.map((post) => post.language || "General")))].filter(Boolean),
    [squads]
  );

  const scopedSquads = useMemo(() => {
    const lowerSearch = searchQuery.trim().toLowerCase();
    return squads.filter((post) => {
      const matchesSearch =
        !lowerSearch ||
        post.projectName.toLowerCase().includes(lowerSearch) ||
        post.members?.some((m) => m.login.toLowerCase().includes(lowerSearch)) ||
        post.auditors?.some((a) => a.login.toLowerCase().includes(lowerSearch));

      const matchesScope =
        statusFilter !== "My Squads" ||
        (Boolean(normalizedCurrentUser) &&
          Boolean(
            post.members?.some((m) => normalizeLogin(m.login) === normalizedCurrentUser)
          ));

      const matchesLanguage =
        languageFilter === "All" || (post.language || "General") === languageFilter;

      return matchesSearch && matchesScope && matchesLanguage;
    });
  }, [squads, searchQuery, statusFilter, normalizedCurrentUser, languageFilter]);

  const stageCounts = useMemo(() => countSquadsByStage(scopedSquads), [scopedSquads]);

  const filteredPosts = useMemo(() => {
    if (stageFilter === "all") return scopedSquads;
    return scopedSquads.filter((post) => post.lifecycleStage === stageFilter);
  }, [scopedSquads, stageFilter]);

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    statusFilter === "My Squads" ||
    stageFilter !== "all" ||
    languageFilter !== "All";

  const clearFilters = () => {
    setSearchParams({}, { replace: true });
  };

  return (
    <div className="min-h-screen w-full py-10 px-4 sm:px-6 lg:px-10 text-foreground bg-transparent">
      <div className="w-full mb-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[10px] sm:text-xs font-semibold tracking-wider bg-purple-500/10 border border-purple-500/20 text-purple-600 dark:text-purple-300">
              TEAM LIFECYCLE
            </span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
            <UserPlus className="w-7 h-7 text-purple-500" />
            Nexus Squads
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Track where each squad stands from setup through audit assignment and validation.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={squadsQuery.isFetching || syncOutcomesMutation.isPending}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${squadsQuery.isFetching || syncOutcomesMutation.isPending ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link
            to="/squad-audit-hub"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Open Audit &amp; Squad Hub
          </Link>
        </div>
      </div>

      <div className="w-full mb-4 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
        <div className="relative w-full md:max-w-sm">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          </div>
          <input
            type="text"
            placeholder="Search projects, members, or auditors..."
            value={searchQuery}
            onChange={(e) => updateParams({ q: e.target.value || null })}
            className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-purple-500/50 focus:ring-1 focus:ring-purple-500/50 transition-all"
          />
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="flex items-center gap-1.5 p-1 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-100/80 dark:bg-white/[0.03]">
            {([
              { id: "All Squads", param: null },
              { id: "My Squads", param: "mine" },
            ] as const).map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => updateParams({ scope: option.param })}
                className={`whitespace-nowrap px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  statusFilter === option.id
                    ? "bg-white dark:bg-purple-500/20 text-slate-900 dark:text-purple-200 shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {option.id}
              </button>
            ))}
          </div>

          <div className="relative flex-shrink-0 w-full sm:w-44" ref={langRef}>
            <button
              type="button"
              onClick={() => setIsLangOpen(!isLangOpen)}
              className="w-full flex items-center justify-between px-3.5 py-2 bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Code2 className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                <span className="truncate">
                  {languageFilter === "All" ? "All Languages" : languageFilter}
                </span>
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform flex-shrink-0 ${
                  isLangOpen ? "rotate-180 text-purple-500" : "text-slate-400"
                }`}
              />
            </button>

            <AnimatePresence>
              {isLangOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 top-full mt-2 w-full sm:w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl shadow-xl overflow-hidden z-50 p-1.5"
                >
                  <div className="max-h-60 overflow-y-auto custom-scrollbar">
                    {uniqueLanguages.map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => {
                          updateParams({ lang: lang === "All" ? null : lang });
                          setIsLangOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          languageFilter === lang
                            ? "bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300"
                            : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        <span className="truncate">{lang === "All" ? "All Languages" : lang}</span>
                        {languageFilter === lang && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <div
        className="w-full mb-7 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide"
        role="tablist"
        aria-label="Filter squads by lifecycle stage"
      >
        {SQUAD_STAGE_FILTER_CHIPS.map((chip) => {
          const isActive = stageFilter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => updateParams({ stage: chip.id === "all" ? null : chip.id })}
              className={`inline-flex items-center gap-2 whitespace-nowrap px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                isActive
                  ? getChipActiveClass(chip.id)
                  : "bg-white/70 dark:bg-white/[0.03] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/[0.07] hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-white/[0.15]"
              }`}
            >
              <span>{chip.label}</span>
              <span className="font-mono tabular-nums text-[11px] opacity-80">
                {stageCounts[chip.id]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="w-full">
        {squadsQuery.isError ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 rounded-2xl border border-rose-500/20 bg-rose-500/[0.04] px-6 text-center">
            <ShieldAlert className="w-9 h-9 text-rose-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Could not load squads
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md">
              {squadsQuery.error?.message || "Zone 01 did not respond. Please try again."}
            </p>
            <button
              type="button"
              onClick={() => void squadsQuery.refetch()}
              className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white/10 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-white/15 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        ) : squadsQuery.isLoading && squads.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5">
            {Array.from({ length: 8 }).map((_, index) => (
              <SquadCardSkeleton key={index} />
            ))}
          </div>
        ) : squads.length === 0 || filteredPosts.length === 0 ? (
          <div className="text-center py-16 bg-slate-100/50 dark:bg-[#0B1120]/60 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] p-8">
            <Users className="w-10 h-10 mx-auto text-slate-400 dark:text-slate-600 mb-3 opacity-60" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
              No Squads Found
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              No squads match the current lifecycle stage or search filters.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.06] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <motion.div layout className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5">
            <AnimatePresence mode="popLayout">
              {filteredPosts.map((post) => (
                <motion.div
                  key={post.id}
                  layout
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ duration: 0.2 }}
                  className="h-full"
                >
                  <SquadCard
                    post={post}
                    currentUserId={user?.id}
                    onManageRequests={setManagePostId}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </div>

      <AnimatePresence>
        {managePostId !== null && (
          <ManageRequestsModal
            postId={managePostId}
            onClose={() => {
              setManagePostId(null);
              utils.squads.getBoard.invalidate();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function ManageRequestsModal({ postId, onClose }: { postId: number; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: requests, isLoading } = trpc.squads.getRequests.useQuery({ postId });

  const manageMutation = trpc.squads.manageRequest.useMutation({
    onSuccess: (data) => {
      if (data.action === "accepted") {
        toast.success("Applicant accepted into squad!");
      } else {
        toast.success("Application declined.");
      }
      utils.squads.getRequests.invalidate({ postId });
    },
    onError: (err) => {
      toast.error(err.message || "Failed to process request.");
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 dark:bg-slate-950/80 backdrop-blur-sm"
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-2xl border border-slate-200 dark:border-white/10 rounded-2xl overflow-hidden shadow-2xl p-6 text-slate-900 dark:text-white"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-6 border-b border-slate-200 dark:border-white/5 pb-4">
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 dark:text-red-400">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold">Manage Applications</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Accept or decline applicants looking to join your squad.
            </p>
          </div>
        </div>

        <div className="max-h-[350px] overflow-y-auto pr-1 space-y-3 custom-scrollbar">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2">
              <Loader2 className="w-8 h-8 animate-spin text-red-500" />
              <p className="text-xs text-slate-400">Fetching applicants...</p>
            </div>
          ) : !requests || requests.length === 0 ? (
            <div className="text-center py-12">
              <Users className="w-10 h-10 mx-auto text-slate-600 mb-2 opacity-30" />
              <p className="text-sm text-slate-400">No applicants yet.</p>
            </div>
          ) : (
            requests.map((req) => {
              const initials = req.applicantLogin.toUpperCase().slice(0, 2);
              const avatarSrc = req.applicantAvatarUrl
                ? req.applicantAvatarUrl.startsWith("http")
                  ? req.applicantAvatarUrl
                  : `https://learn.zone01oujda.ma/git/avatars/${req.applicantAvatarUrl}`
                : undefined;
              const dateStr = new Date(req.createdAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              });

              return (
                <div
                  key={req.id}
                  className="flex items-center justify-between p-4 rounded-xl bg-slate-950/40 border border-white/5 hover:border-white/10 transition-all"
                >
                  <div className="flex items-center gap-3">
                    <Avatar className="w-9 h-9 border border-white/10">
                      <AvatarImage src={avatarSrc} alt={req.applicantLogin} className="object-cover" />
                      <AvatarFallback className="bg-red-600 text-xs text-white font-bold">
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex flex-col">
                      <span className="text-sm font-bold text-white">{req.applicantLogin}</span>
                      <span className="text-[10px] text-slate-500">Applied {dateStr}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {req.status === "pending" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => manageMutation.mutate({ requestId: req.id, action: "reject" })}
                          disabled={manageMutation.isPending}
                          className="p-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition-colors cursor-pointer"
                          title="Decline"
                          aria-label={`Decline ${req.applicantLogin}`}
                        >
                          <X className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => manageMutation.mutate({ requestId: req.id, action: "accept" })}
                          disabled={manageMutation.isPending}
                          className="p-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 transition-colors cursor-pointer"
                          title="Accept"
                          aria-label={`Accept ${req.applicantLogin}`}
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      </>
                    ) : req.status === "accepted" ? (
                      <span className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Accepted
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Declined
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="mt-6 border-t border-white/5 pt-4 flex items-center justify-between text-xs text-slate-400">
          <span>Close this panel to sync modifications with the board.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white font-bold rounded-lg transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </motion.div>
    </div>
  );
}
