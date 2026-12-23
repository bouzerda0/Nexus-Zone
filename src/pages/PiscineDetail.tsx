import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  CircleDot,
  Database,
  Lock,
  Trophy,
  Search,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  AlertCircle,
  LayoutGrid,
  ListOrdered,
  Users,
  XCircle,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import {
  usePiscineDiscovery,
  usePiscineProgram,
  usePiscineSessionDetails,
} from "@/hooks/usePiscine";
import { getProgramNodeRoute } from "@/lib/piscine-graphql";
import {
  formatPiscineXp,
  formatShortDate,
  getPiscineTechTheme,
} from "@/components/piscine/PiscineTechBadge";
import {
  formatExerciseCount,
  formatNodeTitle,
  formatNodeTypeLabel,
  getAvatarFallbackUrl,
  getPiscineNodeTypeTheme,
  getRankTier,
  isExerciseNodeType,
} from "@/components/piscine/piscine-format";
import {
  isCheckpointNodeType,
  sliceCheckpointIntoLevels,
} from "@/components/piscine/checkpoint-levels";
import {
  PISCINE_BTN_PRIMARY,
  PISCINE_BTN_SECONDARY,
  PISCINE_EASE,
  PISCINE_INPUT,
  PISCINE_SELECT,
  PISCINE_SUBSURFACE,
  PiscineBreadcrumbs,
  PiscineGlassCard,
  PiscinePageShell,
  PiscineSegmentedControl,
  PiscineStatusIndicator,
  PiscineTypeLabel,
} from "@/components/piscine/PiscineUI";
import type { PiscineProgramNode, PiscineParticipantRow } from "@/types/piscine";
import {
  countPiscineStatuses,
  getPiscineStatusBadgeStyle,
  type PiscineStatusResolution,
} from "@/lib/piscine-status";

type ActiveTab = "program" | "leaderboard";
type OutcomeFilter = "All" | "passed" | "failed" | "in_progress" | "upcoming" | "review" | "unknown";
type SortField =
  | "rank"
  | "sessionXp"
  | "level"
  | "moduleLevel"
  | "validatedExercises"
  | "completedProjects"
  | "completionPercent"
  | "auditRatio"
  | "lastActivity";

export default function PiscineDetail() {
  return (
    <ErrorBoundary>
      <PiscineDetailPage />
    </ErrorBoundary>
  );
}

function PiscineDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const {
    data: discovery,
    isLoading: discoveryLoading,
    error: discoveryError,
  } = usePiscineDiscovery();

  const { catalogItem, activeSession } = useMemo(() => {
    if (!discovery) return { catalogItem: null, activeSession: null };
    const eventIdParam = Number(searchParams.get("eventId"));
    const numericSlug = slug && /^\d+$/.test(slug) ? Number(slug) : null;

    let item = discovery.catalog.find((c) => c.slug === slug) ?? null;
    if (!item && (eventIdParam || numericSlug)) {
      const targetId = eventIdParam || numericSlug;
      const foundSession = discovery.allSessions.find((s) => s.eventId === targetId);
      if (foundSession) {
        item = discovery.catalog.find((c) => c.slug === foundSession.slug) ?? null;
      }
    }

    if (!item) return { catalogItem: null, activeSession: null };

    const session =
      (eventIdParam && item.sessions.find((s) => s.eventId === eventIdParam)) ||
      (numericSlug && item.sessions.find((s) => s.eventId === numericSlug)) ||
      item.latestSession;

    return { catalogItem: item, activeSession: session };
  }, [discovery, slug, searchParams]);

  // Tab synced to URL (?tab=program | leaderboard)
  const activeTab: ActiveTab =
    searchParams.get("tab") === "program" ? "program" : "leaderboard";

  const handleTabChange = (tab: ActiveTab) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next);
  };

  // Filter states (strictly scoped to Leaderboard & Talents)
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [selectedCohort, setSelectedCohort] = useState<string>("All");
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>("All");

  useEffect(() => {
    setStartDate("");
    setEndDate("");
    setSelectedCohort("All");
    setOutcomeFilter("All");
  }, [activeSession?.eventId]);

  // Shared Program query — independent of session selection and date filters
  const {
    data: programData,
    isLoading: programLoading,
    error: programError,
  } = usePiscineProgram(catalogItem);

  const {
    data: details,
    isLoading: detailsLoading,
    error: detailsError,
    isFetching: detailsFetching,
  } = usePiscineSessionDetails({
    session: activeSession,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    cohort: selectedCohort,
    allSessions: discovery?.allSessions,
    moduleEventId: discovery?.moduleEventId ?? null,
    moduleLevelsByLogin: discovery?.moduleLevelsByLogin ?? null,
    moduleMemberLogins: discovery?.moduleMemberLogins ?? null,
    enrollmentsByEventId: discovery?.enrollmentsByEventId ?? null,
  });

  // Leaderboard UI controls
  const [studentSearch, setStudentSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortField>("rank");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("asc");
  const [leaderboardView, setLeaderboardView] = useState<"table" | "cards">("table");

  // Program UI controls
  const [programSearch, setProgramSearch] = useState(() => searchParams.get("q") || "");
  const [programTypeFilter, setProgramTypeFilter] = useState<string>("All");
  const [programStatusFilter, setProgramStatusFilter] = useState<string>("All");
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const qParam = searchParams.get("q");
    if (qParam !== null) {
      setProgramSearch(qParam);
    }
  }, [searchParams]);

  useEffect(() => {
    if (programData?.programRoots) {
      const next: Record<string, boolean> = {};
      programData.programRoots.slice(0, 6).forEach((n) => {
        next[n.key] = true;
      });
      setExpandedNodes(next);
    }
  }, [programData?.programRoots]);

  const availableCohorts = useMemo(() => {
    const set = new Set<string>();
    if (activeSession?.cohorts) {
      activeSession.cohorts.forEach((c) => set.add(c));
    }
    if (details?.participants) {
      details.participants.forEach((p) => {
        if (p.cohort) set.add(p.cohort);
      });
    }
    return ["All", ...Array.from(set)];
  }, [activeSession, details]);

  const statusCounts = useMemo(
    () => countPiscineStatuses(details?.participants ?? []),
    [details?.participants]
  );

  const filteredSortedParticipants = useMemo(() => {
    if (!details?.participants) return [];
    const q = studentSearch.trim().toLowerCase();
    const list = details.participants.filter((p) => {
      if (outcomeFilter !== "All" && p.piscineStatus.status !== outcomeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.login.toLowerCase().includes(q) ||
        p.fullName.toLowerCase().includes(q) ||
        p.firstName.toLowerCase().includes(q) ||
        p.lastName.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "rank") {
        return sortDir === "asc" ? a.rank - b.rank : b.rank - a.rank;
      }
      const getNumeric = (row: PiscineParticipantRow): number => {
        switch (sortBy) {
          case "sessionXp":
            return row.sessionXp ?? -1;
          case "level":
            return row.level ?? -1;
          case "moduleLevel":
            return row.moduleLevel ?? -1;
          case "validatedExercises":
            return row.validatedExercises ?? -1;
          case "completedProjects":
            return row.completedProjects ?? -1;
          case "completionPercent":
            return row.completionPercent ?? -1;
          case "auditRatio":
            return row.auditRatio;
          case "lastActivity":
            return row.lastActivity ? new Date(row.lastActivity).getTime() : 0;
          default:
            return row.rank;
        }
      };
      const av = getNumeric(a);
      const bv = getNumeric(b);
      if (av !== bv) {
        return sortDir === "desc" ? bv - av : av - bv;
      }
      return a.rank - b.rank;
    });

    return sorted;
  }, [details, studentSearch, outcomeFilter, sortBy, sortDir]);

  const filteredProgramRoots = useMemo(() => {
    if (!programData?.programRoots) return [];
    const q = programSearch.trim().toLowerCase();

    const filterNode = (node: PiscineProgramNode): PiscineProgramNode | null => {
      const filteredChildren = node.children
        .map(filterNode)
        .filter((c): c is PiscineProgramNode => c !== null);

      const matchesSearch =
        !q ||
        node.name.toLowerCase().includes(q) ||
        node.type.toLowerCase().includes(q) ||
        (node.description && node.description.toLowerCase().includes(q));
      const matchesType = programTypeFilter === "All" || node.type === programTypeFilter;
      const matchesStatus =
        programStatusFilter === "All" || node.userStatus === programStatusFilter;

      if ((matchesSearch && matchesType && matchesStatus) || filteredChildren.length > 0) {
        return {
          ...node,
          children: filteredChildren,
        };
      }
      return null;
    };

    return programData.programRoots
      .map(filterNode)
      .filter((n): n is PiscineProgramNode => n !== null);
  }, [programData, programSearch, programTypeFilter, programStatusFilter]);

  const handleSortChange = (field: SortField) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(field);
      setSortDir(field === "rank" ? "asc" : "desc");
    }
  };

  const handleSessionChange = (newEventId: number) => {
    const next = new URLSearchParams(searchParams);
    next.set("eventId", String(newEventId));
    setSearchParams(next);
  };

  const resetFilters = () => {
    setStartDate("");
    setEndDate("");
    setSelectedCohort("All");
  };

  if (discoveryLoading) {
    return (
      <PiscinePageShell className="space-y-5">
        <Skeleton className="h-5 w-60 rounded-md" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-10 w-72 rounded-lg" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </PiscinePageShell>
    );
  }

  if (discoveryError || !catalogItem || !activeSession) {
    const msg =
      discoveryError instanceof Error
        ? discoveryError.message
        : "This Piscine could not be found.";
    return (
      <PiscinePageShell className="py-12 max-w-[820px]">
        <EmptyState title="Piscine Not Found" description={msg} icon={AlertCircle}>
          <Link to="/piscine" className={`${PISCINE_BTN_PRIMARY} mt-2 no-underline`}>
            <ArrowLeft size={14} />
            Back to Piscines
          </Link>
        </EmptyState>
      </PiscinePageShell>
    );
  }

  const theme = getPiscineTechTheme(activeSession.techKey);
  const TechIcon = theme.Icon;
  const detailsErrMsg =
    detailsError instanceof Error ? detailsError.message : detailsError ? String(detailsError) : null;
  const programErrMsg =
    programError instanceof Error ? programError.message : programError ? String(programError) : null;

  const participantCount = details?.participants.length ?? activeSession.participantCount;

  return (
    <PiscinePageShell className="space-y-6">
      {/* Breadcrumb & Back */}
      <PiscineBreadcrumbs
        items={[
          { label: "Piscine", to: "/piscine" },
          { label: catalogItem.name },
          { label: activeTab === "program" ? "Program" : "Leaderboard" },
        ]}
        actions={
          <button
            type="button"
            onClick={() => navigate("/piscine")}
            className={PISCINE_BTN_SECONDARY}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>All Piscines</span>
          </button>
        }
      />

      {/* Compact Piscine Header */}
      <PiscineGlassCard className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <div
              className={`w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 ${theme.surfaceTintClass}`}
            >
              <TechIcon size={24} className={theme.textClass} />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                <span className={`font-medium ${theme.textClass}`}>{catalogItem.techLabel}</span>
                {activeTab === "leaderboard" ? (
                  <>
                    {activeSession.cohorts.length > 0 && (
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden="true">·</span>
                        <span>{activeSession.cohorts.join(", ")}</span>
                      </span>
                    )}
                    {activeSession.startDate && (
                      <span className="inline-flex items-center gap-2 tabular-nums">
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatShortDate(activeSession.startDate)}
                          {activeSession.endDate
                            ? ` – ${formatShortDate(activeSession.endDate)}`
                            : ""}
                        </span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span aria-hidden="true">·</span>
                      <span>Event #{activeSession.eventId}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      Shared across {catalogItem.sessions.length}{" "}
                      {catalogItem.sessions.length === 1 ? "session" : "sessions"}
                    </span>
                  </>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white mt-0.5">
                {catalogItem.name}
              </h1>

              {(catalogItem.description || activeSession.description) && (
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
                  {catalogItem.description || activeSession.description}
                </p>
              )}
            </div>
          </div>

          {/* Compact Hairline Summary Strip */}
          {activeTab === "program" ? (
            <div className={`grid grid-cols-3 divide-x divide-slate-200/70 dark:divide-white/[0.08] ${PISCINE_SUBSURFACE} shrink-0`}>
              <HeaderMetric
                label="Items"
                value={String(programData?.programFlatCount ?? 0)}
              />
              <HeaderMetric
                label="Sessions"
                value={String(catalogItem.sessions.length)}
              />
              <HeaderMetric
                label="Students"
                value={catalogItem.totalParticipantsAllSessions.toLocaleString()}
              />
            </div>
          ) : (
            <div className={`grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-white/[0.08] ${PISCINE_SUBSURFACE} shrink-0`}>
              <HeaderMetric
                label="Start"
                value={formatShortDate(activeSession.startDate)}
              />
              <HeaderMetric
                label="End"
                value={activeSession.endDate ? formatShortDate(activeSession.endDate) : "—"}
              />
              <HeaderMetric
                label="Duration"
                value={activeSession.durationLabel || "—"}
              />
              <HeaderMetric
                label="Participants"
                value={participantCount.toLocaleString()}
              />
            </div>
          )}
        </div>
      </PiscineGlassCard>

      {/* Section Tabs */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <PiscineSegmentedControl
          ariaLabel="Piscine sections"
          value={activeTab}
          onChange={handleTabChange}
          options={[
            {
              value: "leaderboard",
              label: "Leaderboard & Talents",
              count: participantCount,
              icon: <Trophy size={14} aria-hidden="true" />,
            },
            {
              value: "program",
              label: "Program",
              count: programData?.programFlatCount ?? 0,
              icon: <BookOpen size={14} aria-hidden="true" />,
            },
          ]}
        />
      </div>

      {/* Main Content */}
      <AnimatePresence mode="wait">
        {activeTab === "program" ? (
          <motion.div
            key="program-tab"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: PISCINE_EASE }}
          >
            {programLoading ? (
              <div className="space-y-4">
                <Skeleton className="h-12 w-full rounded-2xl" />
                <Skeleton className="h-80 w-full rounded-2xl" />
              </div>
            ) : programErrMsg ? (
              <EmptyState title="Unable to Load Program" description={programErrMsg} icon={AlertCircle} />
            ) : !programData ? null : (
              <ProgramSection
                slug={catalogItem.slug}
                roots={filteredProgramRoots}
                totalCount={programData.programFlatCount}
                typeCounts={programData.programTypeCounts}
                search={programSearch}
                onSearchChange={setProgramSearch}
                typeFilter={programTypeFilter}
                onTypeFilterChange={setProgramTypeFilter}
                statusFilter={programStatusFilter}
                onStatusFilterChange={setProgramStatusFilter}
                expandedNodes={expandedNodes}
                onToggleNode={(key) => setExpandedNodes((p) => ({ ...p, [key]: !p[key] }))}
                onExpandAll={() => {
                  const all: Record<string, boolean> = {};
                  const walk = (nodes: PiscineProgramNode[]) => {
                    nodes.forEach((n) => {
                      if (n.children.length > 0) {
                        all[n.key] = true;
                        walk(n.children);
                      }
                    });
                  };
                  walk(programData.programRoots);
                  setExpandedNodes(all);
                }}
                onCollapseAll={() => setExpandedNodes({})}
              />
            )}
          </motion.div>
        ) : (
          <motion.div
            key="leaderboard-tab"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: PISCINE_EASE }}
            className="space-y-5"
          >
            {/* Session & Date Filter Toolbar (Leaderboard & Talents only) */}
            <PiscineGlassCard className="p-4" index={1}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-4">
                <label
                  htmlFor="leaderboard-session-select"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Piscine Session
                </label>
                <select
                  id="leaderboard-session-select"
                  value={activeSession.eventId}
                  onChange={(e) => handleSessionChange(Number(e.target.value))}
                  className={`w-full px-3 py-2 ${PISCINE_SELECT}`}
                >
                  {catalogItem.sessions.map((s) => {
                    const edCounts = discovery?.editionStatusCounts?.[s.eventId];
                    const monthYear = s.startDate
                      ? new Date(s.startDate).toLocaleDateString(undefined, { month: "long", year: "numeric" })
                      : "Unknown date";
                    const isLocked = Boolean(discovery?.snapshotStatesByEventId?.[s.eventId]?.isLocked);
                    const stateTag =
                      s.status === "upcoming"
                        ? " · Upcoming"
                        : s.status === "active"
                        ? " · In Progress"
                        : edCounts && (edCounts.passed > 0 || edCounts.failed > 0)
                        ? ` · ${edCounts.passed}✓ / ${edCounts.failed}✗`
                        : "";
                    const lockTag = isLocked ? " · Locked" : "";
                    return (
                      <option key={s.eventId} value={s.eventId}>
                        {s.name} · {monthYear} · #{s.eventId} ({s.participantCount}){stateTag}{lockTag}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="lg:col-span-2">
                <label
                  htmlFor="leaderboard-start-date"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Filter Start Date
                </label>
                <input
                  id="leaderboard-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={`w-full px-3 py-2 ${PISCINE_SELECT}`}
                />
              </div>

              <div className="lg:col-span-2">
                <label
                  htmlFor="leaderboard-end-date"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Filter End Date
                </label>
                <input
                  id="leaderboard-end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={`w-full px-3 py-2 ${PISCINE_SELECT}`}
                />
              </div>

              <div className="lg:col-span-2">
                <label
                  htmlFor="leaderboard-cohort-select"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Cohort
                </label>
                <select
                  id="leaderboard-cohort-select"
                  value={selectedCohort}
                  onChange={(e) => setSelectedCohort(e.target.value)}
                  className={`w-full px-3 py-2 ${PISCINE_SELECT}`}
                >
                  {availableCohorts.map((c) => (
                    <option key={c} value={c}>
                      {c === "All" ? "All Cohorts" : c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2 flex justify-end">
                <button
                  type="button"
                  onClick={resetFilters}
                  disabled={!startDate && !endDate && selectedCohort === "All"}
                  className={`${PISCINE_BTN_SECONDARY} w-full py-2`}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>Reset</span>
                </button>
              </div>
              </div>

              {catalogItem.sessions.length > 1 && discovery?.editionStatusCounts && (
                <div className="mt-3 pt-3 border-t border-slate-200/70 dark:border-white/[0.08] flex items-center gap-2 overflow-x-auto pb-0.5">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                    Editions:
                  </span>
                  {catalogItem.sessions.map((s) => {
                    const c = discovery.editionStatusCounts?.[s.eventId];
                    const isSelected = s.eventId === activeSession.eventId;
                    const monthYear = s.startDate
                      ? new Date(s.startDate).toLocaleDateString(undefined, { month: "short", year: "numeric" })
                      : `#${s.eventId}`;
                    return (
                      <button
                        key={s.eventId}
                        type="button"
                        onClick={() => handleSessionChange(s.eventId)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border transition-colors cursor-pointer whitespace-nowrap tabular-nums shrink-0 ${
                          isSelected
                            ? "bg-slate-900 text-white border-slate-900 dark:bg-white/15 dark:text-white dark:border-white/30"
                            : "bg-white/50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/25"
                        }`}
                      >
                        <span className="font-medium">{monthYear}</span>
                        <span className="opacity-60 font-mono">#{s.eventId}</span>
                        {s.status === "upcoming" ? (
                          <span className="text-sky-600 dark:text-sky-300 font-medium">Upcoming</span>
                        ) : s.status === "active" ? (
                          <span className="text-amber-600 dark:text-amber-300 font-medium">In Progress</span>
                        ) : c && (c.passed > 0 || c.failed > 0 || c.review > 0) ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="text-emerald-600 dark:text-emerald-400">{c.passed}</span>
                            <span className="opacity-40">/</span>
                            <span className="text-rose-600 dark:text-rose-400">{c.failed}</span>
                            {c.retakes > 0 && (
                              <span className="opacity-60">({c.retakes}R)</span>
                            )}
                          </span>
                        ) : (
                          <span className="opacity-60">{s.participantCount}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </PiscineGlassCard>

            {/* Personal Performance Summary (only shown if authenticated user participated) */}
            {details?.userPersonalStats && (
              <PiscineGlassCard className="p-5" index={2}>
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  <div className="flex-1 space-y-3">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Your Performance in This Session
                    </h2>

                    <div className={`grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-white/[0.08] ${PISCINE_SUBSURFACE}`}>
                      <HeaderMetric
                        label="Session XP"
                        value={formatPiscineXp(details.userPersonalStats.sessionXp)}
                        className="col-span-2 sm:col-span-1"
                      />
                      <HeaderMetric
                        label="Level"
                        value={String(details.userPersonalStats.level)}
                      />
                      <HeaderMetric
                        label="Exercises Passed"
                        value={String(details.userPersonalStats.validatedExercises)}
                      />
                      <HeaderMetric
                        label="Projects Passed"
                        value={String(details.userPersonalStats.completedProjects)}
                      />
                      <HeaderMetric
                        label="Completion"
                        value={
                          details.userPersonalStats.completionPercent !== null
                            ? `${details.userPersonalStats.completionPercent}%`
                            : "—"
                        }
                      />
                    </div>
                  </div>

                  {details.userPersonalStats.xpTimeline.length > 0 && (
                    <div className="lg:w-[320px] shrink-0">
                      <MiniSessionXpSvg
                        timeline={details.userPersonalStats.xpTimeline}
                        accent={theme.accent}
                      />
                    </div>
                  )}
                </div>
              </PiscineGlassCard>
            )}

            {detailsLoading ? (
              <div className="space-y-4">
                <Skeleton className="h-12 w-full rounded-2xl" />
                <Skeleton className="h-80 w-full rounded-2xl" />
              </div>
            ) : detailsErrMsg ? (
              <EmptyState title="Unable to Load Leaderboard" description={detailsErrMsg} icon={AlertCircle} />
            ) : !details ? null : (
              <LeaderboardSection
                participants={filteredSortedParticipants}
                search={studentSearch}
                onSearchChange={setStudentSearch}
                outcomeFilter={outcomeFilter}
                onOutcomeFilterChange={setOutcomeFilter}
                statusCounts={statusCounts}
                sortBy={sortBy}
                sortDir={sortDir}
                onSortChange={handleSortChange}
                viewMode={leaderboardView}
                onViewModeChange={setLeaderboardView}
                isFetching={detailsFetching}
                peerLevelsRestricted={details.capabilities.peerLevelsAccessible === false}
                showModuleLevel={details.participants.some((p) => p.moduleEventId != null)}
                showModuleDelta={Boolean(details.hasModuleDelta)}
                dataSourceLabel={details.dataSourceLabel}
                isSnapshotLocked={Boolean(details.snapshotState?.isLocked)}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </PiscinePageShell>
  );
}

// ── Shared Sub-Components ──────────────────────────────────────────────

function HeaderMetric({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`px-3.5 py-2.5 min-w-[96px] ${className}`}>
      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
        {label}
      </p>
      <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums truncate">
        {value}
      </p>
    </div>
  );
}

function MiniSessionXpSvg({
  timeline,
  accent,
}: {
  timeline: Array<{ id: number; amount: number; createdAt: string; name: string }>;
  accent: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const points = useMemo(() => {
    const sorted = [...timeline].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    return sorted.reduce<Array<{ name: string; amount: number; total: number; date: string }>>(
      (acc, tx) => {
        const prev = acc.length > 0 ? acc[acc.length - 1].total : 0;
        acc.push({
          name: tx.name,
          amount: tx.amount,
          total: prev + tx.amount,
          date: tx.createdAt,
        });
        return acc;
      },
      []
    );
  }, [timeline]);

  if (points.length === 0) return null;

  const w = 320;
  const h = 76;
  const pad = 8;
  const maxY = Math.max(...points.map((p) => p.total), 1);
  const coords = points.map((p, i) => ({
    ...p,
    x: points.length === 1 ? w / 2 : pad + (i / (points.length - 1)) * (w - pad * 2),
    y: h - pad - (p.total / maxY) * (h - pad * 2),
  }));
  const d = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
  const active = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];

  return (
    <div className={`${PISCINE_SUBSURFACE} p-3`}>
      <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
        <span className="font-medium text-slate-600 dark:text-slate-300 truncate">
          {active.name}
        </span>
        <span className="font-semibold tabular-nums shrink-0" style={{ color: accent }}>
          {formatPiscineXp(active.total)} (+{formatPiscineXp(active.amount)})
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[64px] overflow-visible">
        <path d={d} fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" />
        {coords.map((c, idx) => (
          <circle
            key={idx}
            cx={c.x}
            cy={c.y}
            r={hoverIdx === idx ? 4 : 2.5}
            fill={accent}
            className="cursor-pointer"
            onMouseEnter={() => setHoverIdx(idx)}
            onMouseLeave={() => setHoverIdx(null)}
          />
        ))}
      </svg>
    </div>
  );
}

// ── Program Tab (Structured Learning Roadmap) ──────────────────────────

function ProgramSection({
  slug,
  roots,
  totalCount,
  typeCounts,
  search,
  onSearchChange,
  typeFilter,
  onTypeFilterChange,
  statusFilter,
  onStatusFilterChange,
  expandedNodes,
  onToggleNode,
  onExpandAll,
  onCollapseAll,
}: {
  slug: string;
  roots: PiscineProgramNode[];
  totalCount: number;
  typeCounts: Record<string, number>;
  search: string;
  onSearchChange: (v: string) => void;
  typeFilter: string;
  onTypeFilterChange: (v: string) => void;
  statusFilter: string;
  onStatusFilterChange: (v: string) => void;
  expandedNodes: Record<string, boolean>;
  onToggleNode: (key: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}) {
  const [programLayout, setProgramLayout] = useState<"cards" | "grid">("grid");
  const types = Object.keys(typeCounts);

  if (totalCount === 0 && roots.length === 0) {
    return (
      <EmptyState
        title="Program Unavailable"
        description="No curriculum items were found for this Piscine."
        icon={BookOpen}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Roadmap Controls */}
      <PiscineGlassCard className="p-3.5 sm:p-4" index={1}>
        <div className="space-y-3">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="relative flex-1">
              <Search
                size={15}
                aria-hidden="true"
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search quests, checkpoints, raids, exercises..."
                aria-label="Search program"
                className={`${PISCINE_INPUT} py-2 pl-9 pr-4`}
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Filter by completion status"
                value={statusFilter}
                onChange={(e) => onStatusFilterChange(e.target.value)}
                className={`px-3 py-2 ${PISCINE_SELECT}`}
              >
                <option value="All">All Statuses</option>
                <option value="validated">Validated</option>
                <option value="in_progress">In Progress</option>
                <option value="failed">Needs Retry</option>
                <option value="not_attempted">Not Attempted</option>
              </select>

              {programLayout === "cards" && (
                <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <button
                    type="button"
                    onClick={onExpandAll}
                    className="px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Expand all
                  </button>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={onCollapseAll}
                    className="px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Collapse all
                  </button>
                </div>
              )}

              <div className="inline-flex rounded-xl p-0.5 bg-slate-100/80 dark:bg-[#0A0F1A] border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setProgramLayout("grid")}
                  aria-label="Small cards view"
                  aria-pressed={programLayout === "grid"}
                  className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                    programLayout === "grid"
                      ? "bg-white dark:bg-white/10 text-cyan-600 dark:text-cyan-400 shadow-xs"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <LayoutGrid size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => setProgramLayout("cards")}
                  aria-label="Roadmap cards view"
                  aria-pressed={programLayout === "cards"}
                  className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                    programLayout === "cards"
                      ? "bg-white dark:bg-[#172033] text-cyan-600 dark:text-cyan-400 shadow-xs"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <ListOrdered size={15} />
                </button>
              </div>
            </div>
          </div>

          {types.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <PiscineSegmentedControl
                ariaLabel="Filter by curriculum type"
                value={typeFilter}
                onChange={onTypeFilterChange}
                options={[
                  { value: "All", label: "All", count: totalCount },
                  ...types.map((t) => ({
                    value: t,
                    label: formatNodeTypeLabel(t),
                    count: typeCounts[t],
                  })),
                ]}
              />
            </div>
          )}
        </div>
      </PiscineGlassCard>

      {/* Curriculum Cards & Exercise Bubbles */}
      {roots.length === 0 ? (
        <EmptyState
          title="No Matching Program Items"
          description="Try clearing your search or category filter."
          icon={BookOpen}
        />
      ) : programLayout === "grid" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {roots.map((node, idx) => (
            <ProgramModuleGridCard
              key={node.key}
              slug={slug}
              node={node}
              order={idx + 1}
              index={idx}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {roots.map((node, idx) => (
            <ProgramRoadmapCard
              key={node.key}
              slug={slug}
              node={node}
              order={idx + 1}
              index={idx}
              expandedNodes={expandedNodes}
              onToggleNode={onToggleNode}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function getChildCompletionStats(children: PiscineProgramNode[]) {
  const total = children.length;
  if (total === 0) return { total: 0, validated: 0, pct: 0 };
  const validated = children.filter((c) => c.userStatus === "validated").length;
  return {
    total,
    validated,
    pct: Math.round((validated / total) * 100),
  };
}

function ProgramModuleGridCard({
  slug,
  node,
  order,
  index,
}: {
  slug: string;
  node: PiscineProgramNode;
  order: number;
  index: number;
}) {
  const targetHref = getProgramNodeRoute(slug, node, null);
  const typeTheme = getPiscineNodeTypeTheme(node.type);
  const TypeIcon = typeTheme.Icon;
  const stats = getChildCompletionStats(node.children);
  const checkpointLevels =
    isCheckpointNodeType(node.type) && node.children.length > 0
      ? sliceCheckpointIntoLevels(node.children, node.attrs)
      : [];

  return (
    <PiscineGlassCard
      interactive
      index={index}
      hoverBorderClass={typeTheme.hoverBorderClass}
      className={`${typeTheme.cardAccentClass}`}
    >
      <Link
        to={targetHref}
        className="flex flex-col justify-between gap-2.5 p-3.5 h-full no-underline"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${typeTheme.iconBoxClass}`}
            >
              <TypeIcon size={15} aria-hidden="true" />
            </div>
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
              {String(order).padStart(2, "0")}
            </span>
            <PiscineTypeLabel type={node.type} showIcon={false} />
          </div>

          <span className="shrink-0">
            {node.userStatus === "validated" ? (
              <CheckCircle2 size={15} className="text-emerald-500" aria-label="Validated" />
            ) : node.userStatus === "failed" ? (
              <XCircle size={15} className="text-rose-500" aria-label="Needs retry" />
            ) : node.userStatus === "in_progress" ? (
              <CircleDot size={15} className="text-amber-500" aria-label="In progress" />
            ) : (
              <ArrowUpRight
                size={14}
                className="text-slate-400 dark:text-slate-500 group-hover:text-cyan-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                aria-hidden="true"
              />
            )}
          </span>
        </div>

        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white group-hover:text-cyan-600 dark:group-hover:text-cyan-300 transition-colors truncate capitalize">
            {formatNodeTitle(node.name)}
          </h3>
          {node.description && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
              {node.description}
            </p>
          )}
        </div>

        {stats.total > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums gap-2">
              <span className="truncate">
                {checkpointLevels.length > 0
                  ? `${checkpointLevels.length} ${
                      checkpointLevels.length === 1 ? "level" : "levels"
                    } · ${formatExerciseCount(stats.total)}`
                  : formatExerciseCount(stats.total)}
              </span>
              {stats.validated > 0 && (
                <span className="font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                  {stats.validated}/{stats.total}
                </span>
              )}
            </div>
            <div className="h-1 rounded-full bg-slate-200/80 dark:bg-white/[0.07] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${typeTheme.progressBarClass}`}
                style={{ width: `${stats.pct}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-white/[0.07] text-[11px] mt-auto">
          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            {node.xpAmount !== null && node.xpAmount > 0
              ? `+${formatPiscineXp(node.xpAmount)}`
              : typeTheme.label}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-cyan-600 dark:text-cyan-400">
            <span>Open</span>
            <ArrowUpRight size={12} aria-hidden="true" />
          </span>
        </div>
      </Link>
    </PiscineGlassCard>
  );
}

function ProgramRoadmapCard({
  slug,
  node,
  order,
  index,
  expandedNodes,
  onToggleNode,
}: {
  slug: string;
  node: PiscineProgramNode;
  order: number;
  index: number;
  expandedNodes: Record<string, boolean>;
  onToggleNode: (key: string) => void;
}) {
  const hasChildren = node.children.length > 0;
  const isExpanded = Boolean(expandedNodes[node.key]);
  const targetHref = getProgramNodeRoute(slug, node, null);
  const isExercise = isExerciseNodeType(node.type);
  const typeTheme = getPiscineNodeTypeTheme(node.type);
  const TypeIcon = typeTheme.Icon;
  const stats = getChildCompletionStats(node.children);
  const checkpointLevels =
    isCheckpointNodeType(node.type) && node.children.length > 0
      ? sliceCheckpointIntoLevels(node.children, node.attrs)
      : [];

  return (
    <PiscineGlassCard
      index={index}
      hoverBorderClass={typeTheme.hoverBorderClass}
      className={`overflow-hidden ${typeTheme.cardAccentClass}`}
    >
      {/* Compact Module / Quest / Checkpoint / Raid Header Row */}
      <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {hasChildren ? (
            <button
              type="button"
              aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
              aria-expanded={isExpanded}
              onClick={() => onToggleNode(node.key)}
              className="w-7 h-7 rounded-lg border border-slate-200/80 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-cyan-500/40 shrink-0 transition-all cursor-pointer"
            >
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span
              className="w-7 h-7 rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-white/40 dark:bg-white/[0.03] flex items-center justify-center text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0"
              aria-hidden="true"
            >
              {String(order).padStart(2, "0")}
            </span>
          )}

          <div
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${typeTheme.iconBoxClass}`}
          >
            <TypeIcon size={15} aria-hidden="true" />
          </div>

          <Link
            to={targetHref}
            className="group/title min-w-0 flex-1 no-underline"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white group-hover/title:text-cyan-600 dark:group-hover/title:text-cyan-400 transition-colors capitalize truncate">
                {formatNodeTitle(node.name)}
              </h3>
              <PiscineTypeLabel type={node.type} />
              {stats.total > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100/80 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-white/[0.08] tabular-nums">
                  {checkpointLevels.length > 0
                    ? `${checkpointLevels.length} ${
                        checkpointLevels.length === 1 ? "level" : "levels"
                      } · `
                    : ""}
                  {stats.validated > 0
                    ? `${stats.validated}/${stats.total}`
                    : formatExerciseCount(stats.total)}
                </span>
              )}
            </div>
          </Link>
        </div>

        {/* Right Status & Action Cluster */}
        <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center flex-wrap">
          {node.xpAmount !== null && node.xpAmount > 0 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/60 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 tabular-nums">
              +{formatPiscineXp(node.xpAmount)}
            </span>
          )}

          <PiscineStatusIndicator
            status={node.userStatus}
            grade={node.userGrade}
            attempts={node.userAttempts}
          />

          <Link
            to={targetHref}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/75 dark:bg-white/[0.07] hover:bg-cyan-500/15 dark:hover:bg-cyan-500/20 text-slate-700 dark:text-slate-200 hover:text-cyan-700 dark:hover:text-cyan-300 border border-slate-200/80 dark:border-white/10 hover:border-cyan-500/35 transition-all duration-150 no-underline"
          >
            <span>{isExercise ? "Open" : `View ${typeTheme.label}`}</span>
            <ArrowUpRight size={12} aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Nested Small Exercise Cards Grid (sliced into Levels for Checkpoints) */}
      <AnimatePresence initial={false}>
        {hasChildren && isExpanded && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: PISCINE_EASE }}
            className="px-3.5 sm:px-4 pb-3.5 pt-0.5 border-t border-slate-200/60 dark:border-white/[0.07] bg-slate-50/45 dark:bg-slate-950/25"
          >
            {checkpointLevels.length > 0 ? (
              <div className="space-y-2.5 pt-2.5">
                {checkpointLevels.map((lvl) => {
                  const levelToneClass =
                    lvl.status === "completed"
                      ? "border-emerald-500/35 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.05]"
                      : lvl.status === "in_progress"
                      ? "border-amber-500/30 bg-amber-500/[0.03] dark:bg-amber-500/[0.04]"
                      : "border-slate-200/75 dark:border-white/[0.08] bg-white/40 dark:bg-slate-900/35";
                  return (
                    <div
                      key={lvl.key}
                      className={`rounded-xl border p-2.5 space-y-2 ${levelToneClass}`}
                    >
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">
                            {lvl.label}
                          </span>
                          {lvl.difficulty !== null && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-slate-200/75 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 border border-slate-300/60 dark:border-white/[0.08] tabular-nums">
                              Diff {lvl.difficulty}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 tabular-nums">
                          <span className="text-[11px] font-mono font-medium text-slate-600 dark:text-slate-300">
                            {lvl.validatedCount}/{lvl.totalCount}
                          </span>
                          {lvl.status === "completed" ? (
                            <CheckCircle2
                              size={13}
                              className="text-emerald-500"
                              aria-label="Level completed"
                            />
                          ) : lvl.status === "in_progress" ? (
                            <CircleDot
                              size={13}
                              className="text-amber-500"
                              aria-label="Level in progress"
                            />
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2">
                        {lvl.exercises.map((child, idx) => (
                          <ExerciseBubbleCard
                            key={child.key}
                            slug={slug}
                            node={child}
                            parentId={node.id}
                            order={lvl.orderOffset + idx + 1}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2 pt-2.5">
                {node.children.map((child, idx) => (
                  <ExerciseBubbleCard
                    key={child.key}
                    slug={slug}
                    node={child}
                    parentId={node.id}
                    order={idx + 1}
                  />
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </PiscineGlassCard>
  );
}

function ExerciseBubbleCard({
  slug,
  node,
  parentId,
  order,
}: {
  slug: string;
  node: PiscineProgramNode;
  parentId: number | null;
  order: number;
}) {
  const targetHref = getProgramNodeRoute(slug, node, parentId);
  const typeTheme = getPiscineNodeTypeTheme(node.type);

  const statusBubbleStyle =
    node.userStatus === "validated"
      ? "bg-emerald-500/[0.07] dark:bg-emerald-500/[0.08] border-emerald-500/30 hover:border-emerald-400/55"
      : node.userStatus === "failed"
      ? "bg-rose-500/[0.06] dark:bg-rose-500/[0.08] border-rose-500/30 hover:border-rose-400/55"
      : node.userStatus === "in_progress"
      ? "bg-amber-500/[0.06] dark:bg-amber-500/[0.08] border-amber-500/30 hover:border-amber-400/55"
      : "bg-white/70 dark:bg-slate-900/55 border-slate-200/80 dark:border-white/[0.09] hover:border-cyan-400/45 dark:hover:border-cyan-400/35";

  return (
    <Link
      to={targetHref}
      className={`group/bubble relative flex flex-col justify-between gap-2 p-2.5 rounded-xl border backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_6px_18px_rgba(15,23,42,0.08)] dark:hover:shadow-[0_8px_22px_rgba(0,0,0,0.32)] no-underline ${statusBubbleStyle}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-5 h-5 rounded-full text-[10px] font-mono font-semibold flex items-center justify-center shrink-0 tabular-nums border ${
              node.userStatus === "validated"
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-300"
                : node.userStatus === "failed"
                ? "bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-300"
                : node.userStatus === "in_progress"
                ? "bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-300"
                : "bg-slate-100/90 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300"
            }`}
          >
            {String(order).padStart(2, "0")}
          </span>

          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover/bubble:text-cyan-600 dark:group-hover/bubble:text-cyan-300 transition-colors capitalize truncate">
            {formatNodeTitle(node.name)}
          </span>
        </div>

        <span className="shrink-0">
          {node.userStatus === "validated" ? (
            <CheckCircle2 size={13} className="text-emerald-500" aria-label="Validated" />
          ) : node.userStatus === "failed" ? (
            <XCircle size={13} className="text-rose-500" aria-label="Needs retry" />
          ) : node.userStatus === "in_progress" ? (
            <CircleDot size={13} className="text-amber-500" aria-label="In progress" />
          ) : (
            <ArrowUpRight
              size={12}
              className="text-slate-400 dark:text-slate-500 group-hover/bubble:text-cyan-500 transition-all"
              aria-hidden="true"
            />
          )}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums">
        <span className="text-slate-500 dark:text-slate-400">
          {typeTheme.label}
        </span>

        <div className="flex items-center gap-1.5">
          {node.userGrade !== null && node.userGrade !== undefined && (
            <span className="font-medium text-emerald-600 dark:text-emerald-400">
              {Math.round(node.userGrade * 100)}%
            </span>
          )}
          {node.xpAmount !== null && node.xpAmount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-white/70 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 font-medium">
              +{formatPiscineXp(node.xpAmount)}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

// ── Leaderboard & Talent Explorer Tab ─────────────────────────────────

function PiscineOutcomeBadge({ status }: { status: PiscineStatusResolution }) {
  const style = getPiscineStatusBadgeStyle(status.status);
  if (!style.label) {
    return (
      <span
        title={status.reason || "Not accessible with current JWT"}
        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap shrink-0 cursor-help ${style.badgeClass}`}
      >
        N/A
      </span>
    );
  }

  return (
    <span
      title={status.reason}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-help ${style.badgeClass}`}
    >
      {status.status === "passed" ? (
        <CheckCircle2 size={11} aria-hidden="true" />
      ) : status.status === "failed" ? (
        <XCircle size={11} aria-hidden="true" />
      ) : status.status === "upcoming" ? (
        <CalendarClock size={11} aria-hidden="true" />
      ) : status.status === "review" ? (
        <AlertCircle size={11} aria-hidden="true" />
      ) : (
        <CircleDot size={11} aria-hidden="true" />
      )}
      <span>{style.label}</span>
    </span>
  );
}

function LeaderboardSection({
  participants,
  search,
  onSearchChange,
  outcomeFilter,
  onOutcomeFilterChange,
  statusCounts,
  sortBy,
  sortDir,
  onSortChange,
  viewMode,
  onViewModeChange,
  isFetching,
  peerLevelsRestricted = false,
  showModuleLevel = false,
  showModuleDelta = false,
  dataSourceLabel,
  isSnapshotLocked = false,
}: {
  participants: PiscineParticipantRow[];
  search: string;
  onSearchChange: (v: string) => void;
  outcomeFilter: OutcomeFilter;
  onOutcomeFilterChange: (v: OutcomeFilter) => void;
  statusCounts: {
    all: number;
    passed: number;
    failed: number;
    in_progress: number;
    upcoming: number;
    review: number;
    unknown: number;
  };
  sortBy: SortField;
  sortDir: "asc" | "desc";
  onSortChange: (field: SortField) => void;
  viewMode: "table" | "cards";
  onViewModeChange: (v: "table" | "cards") => void;
  isFetching: boolean;
  peerLevelsRestricted?: boolean;
  showModuleLevel?: boolean;
  showModuleDelta?: boolean;
  dataSourceLabel?: "Locked snapshot" | "Module Δ snapshot" | "Auto-gap" | "Baseline" | "Live";
  isSnapshotLocked?: boolean;
}) {
  const hasKnownStatuses =
    statusCounts.passed > 0 ||
    statusCounts.failed > 0 ||
    statusCounts.in_progress > 0 ||
    statusCounts.upcoming > 0 ||
    statusCounts.review > 0;
  const showStatusFilters = hasKnownStatuses || (peerLevelsRestricted && statusCounts.unknown > 0);

  return (
    <div className="space-y-4">
      {/* Search, Status Filters, Sort & View Controls */}
      <PiscineGlassCard className="p-3.5 sm:p-4" index={3}>
        <div className="space-y-3">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="relative flex-1">
              <Search
                size={15}
                aria-hidden="true"
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search student by login or name..."
                aria-label="Search students"
                className={`${PISCINE_INPUT} py-2 pl-9 pr-4`}
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Sort leaderboard"
                value={sortBy}
                onChange={(e) => onSortChange(e.target.value as SortField)}
                className={`px-3 py-2 ${PISCINE_SELECT}`}
              >
                <option value="rank">Default Rank</option>
                {showModuleLevel && <option value="moduleLevel">Module Level</option>}
                <option value="level">{showModuleLevel ? "Piscine Level" : "Session Level"}</option>
                <option value="sessionXp">Piscine XP</option>
                <option value="validatedExercises">Validated Exercises</option>
                <option value="completedProjects">Completed Projects</option>
                <option value="completionPercent">Completion %</option>
                <option value="auditRatio">Audit Ratio</option>
                <option value="lastActivity">Last Activity</option>
              </select>

              <button
                type="button"
                onClick={() => onSortChange(sortBy)}
                className={`${PISCINE_BTN_SECONDARY} py-2`}
              >
                {sortDir === "desc" ? "Desc ↓" : "Asc ↑"}
              </button>

              <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-[#0A0F1A] border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onViewModeChange("table")}
                  aria-label="Table view"
                  aria-pressed={viewMode === "table"}
                  className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                    viewMode === "table"
                      ? "bg-white dark:bg-[#172033] text-cyan-600 dark:text-cyan-400 shadow-xs"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <ListOrdered size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => onViewModeChange("cards")}
                  aria-label="Card view"
                  aria-pressed={viewMode === "cards"}
                  className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                    viewMode === "cards"
                      ? "bg-white dark:bg-white/10 text-cyan-600 dark:text-cyan-400 shadow-xs"
                      : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <LayoutGrid size={15} />
                </button>
              </div>
            </div>
          </div>

          {showStatusFilters && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => onOutcomeFilterChange("All")}
                  aria-pressed={outcomeFilter === "All"}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    outcomeFilter === "All"
                      ? "bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white"
                      : "bg-white/60 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/25"
                  }`}
                >
                  <span>All</span>
                  <span className="opacity-75">{statusCounts.all}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOutcomeFilterChange("passed")}
                  aria-pressed={outcomeFilter === "passed"}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    outcomeFilter === "passed"
                      ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-200 border-emerald-500/60 ring-1 ring-emerald-500/50"
                      : "bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300 border-emerald-500/25 hover:border-emerald-500/55"
                  }`}
                >
                  <CheckCircle2 size={12} aria-hidden="true" />
                  <span>Succès</span>
                  <span className="opacity-80">{statusCounts.passed}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOutcomeFilterChange("failed")}
                  aria-pressed={outcomeFilter === "failed"}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    outcomeFilter === "failed"
                      ? "bg-rose-500/20 text-rose-700 dark:text-rose-200 border-rose-500/60 ring-1 ring-rose-500/50"
                      : "bg-rose-500/[0.06] text-rose-700 dark:text-rose-300 border-rose-500/25 hover:border-rose-500/55"
                  }`}
                >
                  <XCircle size={12} aria-hidden="true" />
                  <span>Failed</span>
                  <span className="opacity-80">{statusCounts.failed}</span>
                </button>

                {statusCounts.in_progress > 0 && (
                  <button
                    type="button"
                    onClick={() => onOutcomeFilterChange("in_progress")}
                    aria-pressed={outcomeFilter === "in_progress"}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      outcomeFilter === "in_progress"
                        ? "bg-amber-500/20 text-amber-700 dark:text-amber-200 border-amber-500/60 ring-1 ring-amber-500/50"
                        : "bg-amber-500/[0.06] text-amber-700 dark:text-amber-300 border-amber-500/25 hover:border-amber-500/55"
                    }`}
                  >
                    <CircleDot size={12} aria-hidden="true" />
                    <span>In Progress</span>
                    <span className="opacity-80">{statusCounts.in_progress}</span>
                  </button>
                )}

                {statusCounts.upcoming > 0 && (
                  <button
                    type="button"
                    onClick={() => onOutcomeFilterChange("upcoming")}
                    aria-pressed={outcomeFilter === "upcoming"}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      outcomeFilter === "upcoming"
                        ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 border-sky-500/60 ring-1 ring-sky-500/50"
                        : "bg-sky-500/[0.06] text-sky-700 dark:text-sky-300 border-sky-500/25 hover:border-sky-500/55"
                    }`}
                  >
                    <CalendarClock size={12} aria-hidden="true" />
                    <span>Upcoming</span>
                    <span className="opacity-80">{statusCounts.upcoming}</span>
                  </button>
                )}

                {statusCounts.review > 0 && (
                  <button
                    type="button"
                    onClick={() => onOutcomeFilterChange("review")}
                    aria-pressed={outcomeFilter === "review"}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      outcomeFilter === "review"
                        ? "bg-violet-500/20 text-violet-700 dark:text-violet-200 border-violet-500/60 ring-1 ring-violet-500/50"
                        : "bg-violet-500/[0.06] text-violet-700 dark:text-violet-300 border-violet-500/25 hover:border-violet-500/55"
                    }`}
                  >
                    <AlertCircle size={12} aria-hidden="true" />
                    <span>Review</span>
                    <span className="opacity-80">{statusCounts.review}</span>
                  </button>
                )}

                {statusCounts.unknown > 0 && (
                  <button
                    type="button"
                    onClick={() => onOutcomeFilterChange("unknown")}
                    aria-pressed={outcomeFilter === "unknown"}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      outcomeFilter === "unknown"
                        ? "bg-slate-600/20 text-slate-800 dark:text-slate-100 border-slate-400/60 ring-1 ring-slate-400/40"
                        : "bg-slate-500/[0.06] text-slate-600 dark:text-slate-400 border-slate-300/60 dark:border-white/10 hover:border-slate-400/60"
                    }`}
                  >
                    <span>N/A</span>
                    <span className="opacity-80">{statusCounts.unknown}</span>
                  </button>
                )}

                {dataSourceLabel && (
                  <span
                    title={
                      isSnapshotLocked
                        ? "Frozen final snapshot stored in Neon"
                        : `Classification source: ${dataSourceLabel}`
                    }
                    className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border border-slate-200/80 dark:border-white/10 bg-white/50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0"
                  >
                    {isSnapshotLocked ? (
                      <Lock size={11} aria-hidden="true" />
                    ) : (
                      <Database size={11} aria-hidden="true" />
                    )}
                    <span>{dataSourceLabel}</span>
                  </span>
                )}
              </div>

              {peerLevelsRestricted && statusCounts.unknown > 0 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Other students&apos; levels are restricted by Zone01 GraphQL under your current JWT; only verified or synced outcomes are graded.
                </p>
              )}
            </div>
          )}
        </div>
      </PiscineGlassCard>

      {participants.length === 0 ? (
        <EmptyState
          title="No Participants Found"
          description={
            search
              ? `No participants match "${search}" in this Piscine session.`
              : outcomeFilter !== "All"
              ? "No participants match the selected status filter."
              : "No participant records were found for this Piscine session."
          }
          icon={Users}
        />
      ) : (
        <AnimatePresence mode="wait">
          {viewMode === "table" ? (
            <motion.div
              key="table-view"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: PISCINE_EASE }}
            >
              <PiscineGlassCard className="overflow-hidden" index={4}>
                <div className={`overflow-x-auto transition-opacity ${isFetching ? "opacity-60" : ""}`}>
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/70 dark:border-white/[0.08] bg-white/40 dark:bg-slate-950/35 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-2.5 sm:px-4">Rank</th>
                  <th className="py-3 px-2.5 sm:px-4">Student</th>
                  {showStatusFilters && (
                    <th className="py-3 px-2.5 sm:px-4">Status</th>
                  )}
                  <th className="py-3 px-3 sm:px-4 hidden lg:table-cell">Cohort</th>
                  {showModuleLevel && (
                    <th
                      className="py-3 px-2.5 sm:px-4 text-right cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                      onClick={() => onSortChange("moduleLevel")}
                    >
                      Module Lvl
                    </th>
                  )}
                  {showModuleDelta && (
                    <th className="py-3 px-2.5 sm:px-3 text-right whitespace-nowrap">
                      Δ
                    </th>
                  )}
                  <th
                    className="py-3 px-2.5 sm:px-4 text-right cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    onClick={() => onSortChange("level")}
                  >
                    {showModuleLevel ? "Piscine Lvl" : "Level"}
                  </th>
                  <th
                    className="py-3 px-2.5 sm:px-4 text-right cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                    onClick={() => onSortChange("sessionXp")}
                  >
                    XP
                  </th>
                  <th
                    className="py-3 px-3 sm:px-4 text-right hidden md:table-cell cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                    onClick={() => onSortChange("validatedExercises")}
                  >
                    Exercises
                  </th>
                  <th
                    className="py-3 px-3 sm:px-4 text-right hidden xl:table-cell cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                    onClick={() => onSortChange("completedProjects")}
                  >
                    Projects
                  </th>
                  <th
                    className="py-3 px-3 sm:px-4 text-right hidden sm:table-cell cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                    onClick={() => onSortChange("auditRatio")}
                  >
                    Audit Ratio
                  </th>
                  <th className="py-3 px-3 sm:px-4 text-right hidden lg:table-cell">Last Active</th>
                  <th className="py-3 px-4 text-right hidden sm:table-cell">
                    <span className="sr-only">Profile</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {participants.map((row) => {
                  const tier = getRankTier(row.rank);
                  const rankClass =
                    tier === "gold"
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30"
                      : tier === "silver"
                      ? "bg-slate-400/15 text-slate-600 dark:text-slate-200 border-slate-400/30"
                      : tier === "bronze"
                      ? "bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/30"
                      : "border-transparent text-slate-500 dark:text-slate-400";

                  return (
                    <tr
                      key={row.login}
                      className={`transition-colors duration-100 hover:bg-slate-50 dark:hover:bg-[#121928] ${
                        row.isCurrentUser ? "bg-cyan-500/[0.04]" : ""
                      }`}
                    >
                      <td className="py-2.5 px-2.5 sm:px-4 whitespace-nowrap tabular-nums">
                        <span
                          className={`inline-flex items-center justify-center min-w-[2rem] sm:min-w-[2.25rem] px-1.5 sm:px-2 py-0.5 rounded-md border text-xs font-semibold ${rankClass}`}
                        >
                          #{row.rank}
                        </span>
                      </td>

                      <td className="py-2.5 px-2.5 sm:px-4">
                        <Link
                          to={`/profile/${row.login}`}
                          className="flex items-center gap-2.5 sm:gap-3 group no-underline min-w-0"
                        >
                          <img
                            src={row.avatarUrl || getAvatarFallbackUrl(row.login)}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).src = getAvatarFallbackUrl(
                                row.login
                              );
                            }}
                            alt={row.login}
                            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-cyan-600 dark:group-hover:text-cyan-400 transition-colors truncate max-w-[110px] sm:max-w-[210px]">
                                {row.fullName}
                              </span>
                              {row.isCurrentUser && (
                                <span className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 shrink-0">
                                  · You
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate block max-w-[120px] sm:max-w-none">
                              @{row.login}
                            </span>
                          </div>
                        </Link>
                      </td>

                      {showStatusFilters && (
                        <td className="py-2.5 px-2.5 sm:px-4 whitespace-nowrap">
                          <PiscineOutcomeBadge status={row.piscineStatus} />
                        </td>
                      )}

                      <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap hidden lg:table-cell">
                        {row.cohort || "—"}
                      </td>

                      {showModuleLevel && (
                        <td className="py-2.5 px-2.5 sm:px-4 text-right font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                          {row.moduleLevel !== null && row.moduleLevel !== undefined ? row.moduleLevel : "—"}
                        </td>
                      )}

                      {showModuleDelta && (
                        <td
                          title={
                            row.startModuleLevel !== null && row.startModuleLevel !== undefined && row.moduleLevel !== null && row.moduleLevel !== undefined
                              ? `Module ${row.startModuleLevel} → ${row.moduleLevel}`
                              : undefined
                          }
                          className={`py-2.5 px-2.5 sm:px-3 text-right font-semibold whitespace-nowrap tabular-nums ${
                            row.moduleDelta === null || row.moduleDelta === undefined
                              ? "text-slate-400 dark:text-slate-600"
                              : row.moduleDelta >= 2
                              ? "text-emerald-600 dark:text-emerald-400"
                              : row.moduleDelta <= 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-violet-600 dark:text-violet-400"
                          }`}
                        >
                          {row.moduleDelta !== null && row.moduleDelta !== undefined
                            ? row.moduleDelta >= 0
                              ? `+${row.moduleDelta}`
                              : `${row.moduleDelta}`
                            : "—"}
                        </td>
                      )}

                      <td className={`py-2.5 px-2.5 sm:px-4 text-right whitespace-nowrap tabular-nums ${showModuleLevel ? "font-medium text-slate-500 dark:text-slate-400" : "font-semibold text-slate-900 dark:text-slate-100"}`}>
                        {row.level !== null ? row.level : "—"}
                      </td>

                      <td className="py-2.5 px-2.5 sm:px-4 text-right font-medium whitespace-nowrap tabular-nums">
                        {row.sessionXp !== null ? (
                          <span className="text-cyan-600 dark:text-cyan-400">
                            {formatPiscineXp(row.sessionXp)}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap tabular-nums hidden md:table-cell text-slate-700 dark:text-slate-300">
                        {row.validatedExercises !== null ? (
                          <span>
                            {row.validatedExercises}
                            {row.completionPercent !== null && (
                              <span className="text-xs text-slate-400 dark:text-slate-500 ml-1">
                                ({row.completionPercent}%)
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap tabular-nums hidden xl:table-cell text-slate-700 dark:text-slate-300">
                        {row.completedProjects !== null ? (
                          row.completedProjects
                        ) : (
                          <span className="text-slate-400 dark:text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 sm:px-4 text-right whitespace-nowrap tabular-nums hidden sm:table-cell text-slate-700 dark:text-slate-300">
                        {row.auditRatio.toFixed(2)}
                      </td>

                      <td className="py-2.5 px-3 sm:px-4 text-right text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums hidden lg:table-cell">
                        {row.lastActivity ? formatShortDate(row.lastActivity) : "—"}
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap hidden sm:table-cell">
                        <Link
                          to={`/profile/${row.login}`}
                          aria-label={`View profile for ${row.login}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 no-underline transition-colors"
                        >
                          <span>Profile</span>
                          <ArrowUpRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
                </tbody>
                  </table>
                </div>
              </PiscineGlassCard>
            </motion.div>
          ) : (
            <motion.div
              key="cards-view"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: PISCINE_EASE }}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
            >
              {participants.map((row, idx) => {
                const tier = getRankTier(row.rank);
                const rankTextClass =
                  tier === "gold"
                    ? "text-amber-600 dark:text-amber-300"
                    : tier === "silver"
                    ? "text-slate-600 dark:text-slate-200"
                    : tier === "bronze"
                    ? "text-orange-600 dark:text-orange-300"
                    : "text-slate-500 dark:text-slate-400";
                const statusStyle = getPiscineStatusBadgeStyle(row.piscineStatus.status);
                const isKnownStatus = row.piscineStatus.status !== "unknown";

                return (
                  <PiscineGlassCard
                    key={row.login}
                    interactive
                    index={idx}
                    borderOverrideClass={
                      isKnownStatus
                        ? statusStyle.cardBorderClass
                        : row.isCurrentUser
                        ? "border border-cyan-500/45"
                        : undefined
                    }
                    hoverBorderClass={
                      isKnownStatus
                        ? statusStyle.cardHoverClass
                        : row.isCurrentUser
                        ? "hover:border-cyan-400/70"
                        : undefined
                    }
                    className={`p-4 ${isKnownStatus ? statusStyle.cardTintClass : ""}`}
                  >
                    <Link
                      to={`/profile/${row.login}`}
                      className="flex flex-col h-full no-underline"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs mb-3 min-h-[22px]">
                        <span className={`font-semibold tabular-nums shrink-0 ${rankTextClass}`}>
                          #{row.rank}
                        </span>
                        {isKnownStatus || peerLevelsRestricted ? (
                          <PiscineOutcomeBadge status={row.piscineStatus} />
                        ) : row.cohort ? (
                          <span className="text-slate-500 dark:text-slate-400 truncate max-w-[140px]">
                            {row.cohort}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3 mb-4">
                        <img
                          src={row.avatarUrl || getAvatarFallbackUrl(row.login)}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src = getAvatarFallbackUrl(row.login);
                          }}
                          alt={row.login}
                          className="w-10 h-10 rounded-full object-cover border border-slate-200/80 dark:border-white/15 shrink-0 transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate group-hover:text-cyan-600 dark:group-hover:text-cyan-400 transition-colors">
                            {row.fullName}
                          </p>
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            @{row.login}
                          </p>
                        </div>
                      </div>

                      <dl className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs mt-auto pt-3 border-t border-slate-200/70 dark:border-white/[0.08]">
                        {showModuleLevel ? (
                          <>
                            <div>
                              <dt className="text-slate-500 dark:text-slate-400">Module Level</dt>
                              <dd className="font-semibold text-slate-900 dark:text-white tabular-nums inline-flex items-center gap-1.5">
                                <span>
                                  {row.moduleLevel !== null && row.moduleLevel !== undefined ? row.moduleLevel : "—"}
                                </span>
                                {showModuleDelta && row.moduleDelta !== null && row.moduleDelta !== undefined && (
                                  <span
                                    title={
                                      row.startModuleLevel !== null && row.startModuleLevel !== undefined && row.moduleLevel !== null && row.moduleLevel !== undefined
                                        ? `Module ${row.startModuleLevel} → ${row.moduleLevel}`
                                        : undefined
                                    }
                                    className={`text-[11px] font-semibold ${
                                      row.moduleDelta >= 2
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : row.moduleDelta <= 0
                                        ? "text-rose-600 dark:text-rose-400"
                                        : "text-violet-600 dark:text-violet-400"
                                    }`}
                                  >
                                    ({row.moduleDelta >= 0 ? `+${row.moduleDelta}` : row.moduleDelta})
                                  </span>
                                )}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500 dark:text-slate-400">Piscine Level</dt>
                              <dd className="font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                                {row.level !== null ? row.level : "—"}
                              </dd>
                            </div>
                          </>
                        ) : (
                          <div>
                            <dt className="text-slate-500 dark:text-slate-400">Level</dt>
                            <dd className="font-semibold text-slate-900 dark:text-white tabular-nums">
                              {row.level !== null ? row.level : "—"}
                            </dd>
                          </div>
                        )}
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">Audit Ratio</dt>
                          <dd className="font-semibold text-slate-900 dark:text-white tabular-nums">
                            {row.auditRatio.toFixed(2)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">Session XP</dt>
                          <dd className="font-semibold text-cyan-600 dark:text-cyan-400 tabular-nums">
                            {row.sessionXp !== null ? formatPiscineXp(row.sessionXp) : "—"}
                          </dd>
                        </div>
                        <div className={showModuleLevel ? "col-span-2 flex items-center justify-between pt-2 border-t border-slate-200/50 dark:border-white/[0.06]" : ""}>
                          <dt className="text-slate-500 dark:text-slate-400">Last Active</dt>
                          <dd className="font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                            {row.lastActivity ? formatShortDate(row.lastActivity) : "—"}
                          </dd>
                        </div>
                      </dl>
                    </Link>
                  </PiscineGlassCard>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}
