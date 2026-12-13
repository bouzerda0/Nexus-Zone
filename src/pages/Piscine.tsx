import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
  Waves,
  Search,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { usePiscineDiscovery } from "@/hooks/usePiscine";
import {
  formatShortDate,
  getPiscineTechTheme,
} from "@/components/piscine/PiscineTechBadge";
import {
  PISCINE_BTN_PRIMARY,
  PISCINE_BTN_SECONDARY,
  PISCINE_EASE,
  PISCINE_INPUT,
  PISCINE_SELECT,
  PiscineGlassCard,
  PiscinePageShell,
  PiscineSegmentedControl,
  PiscineStatStrip,
} from "@/components/piscine/PiscineUI";
import type { PiscineCatalogItem, PiscineSession } from "@/types/piscine";

export default function Piscine() {
  return (
    <ErrorBoundary>
      <PiscineOverviewPage />
    </ErrorBoundary>
  );
}

function PiscineOverviewPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { data, isLoading, error, refetch, isFetching } = usePiscineDiscovery();

  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || "");

  useEffect(() => {
    const qParam = searchParams.get("q");
    if (qParam !== null) {
      setSearchQuery(qParam);
    }
  }, [searchParams]);
  const [selectedTech, setSelectedTech] = useState<string>("All");
  const [statusFilter, setStatusFilter] = useState<string>("All");
  const [viewMode, setViewMode] = useState<"grouped" | "sessions">("grouped");
  const [selectedSessionBySlug, setSelectedSessionBySlug] = useState<Record<string, number>>({});

  const availableTechs = useMemo(() => {
    if (!data?.catalog) return [];
    const seen = new Map<string, string>();
    for (const item of data.catalog) {
      if (!seen.has(item.techKey)) seen.set(item.techKey, item.techLabel);
    }
    return Array.from(seen.entries()).map(([key, label]) => ({ key, label }));
  }, [data]);

  const filteredCatalog = useMemo(() => {
    if (!data?.catalog) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.catalog.filter((item) => {
      if (selectedTech !== "All" && item.techKey !== selectedTech) return false;
      if (statusFilter === "Enrolled" && !item.sessions.some((s) => s.currentUserEnrolled)) {
        return false;
      }
      if (statusFilter === "Active" && !item.sessions.some((s) => s.status === "active")) {
        return false;
      }
      if (statusFilter === "Completed" && !item.sessions.some((s) => s.status === "completed")) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.techLabel.toLowerCase().includes(q) ||
        item.slug.toLowerCase().includes(q) ||
        (item.description && item.description.toLowerCase().includes(q)) ||
        item.allCohorts.some((c) => c.toLowerCase().includes(q)) ||
        item.sessions.some((s) => s.path.toLowerCase().includes(q))
      );
    });
  }, [data, searchQuery, selectedTech, statusFilter]);

  const filteredSessions = useMemo(() => {
    if (!data?.allSessions) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.allSessions.filter((s) => {
      if (selectedTech !== "All" && s.techKey !== selectedTech) return false;
      if (statusFilter === "Enrolled" && !s.currentUserEnrolled) return false;
      if (statusFilter === "Active" && s.status !== "active") return false;
      if (statusFilter === "Completed" && s.status !== "completed") return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.techLabel.toLowerCase().includes(q) ||
        s.path.toLowerCase().includes(q) ||
        s.cohorts.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [data, searchQuery, selectedTech, statusFilter]);

  const enrolledCount = useMemo(
    () => (data?.allSessions ? data.allSessions.filter((s) => s.currentUserEnrolled).length : 0),
    [data]
  );

  const errorMessage = error instanceof Error ? error.message : error ? String(error) : null;

  return (
    <PiscinePageShell className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Piscines
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Explore Zone 01 tracks, cohort sessions, shared curriculums, and session rankings.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <PiscineSegmentedControl
            ariaLabel="Piscine view mode"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "grouped", label: "Tracks", count: data?.catalog.length ?? 0 },
              { value: "sessions", label: "All Sessions", count: data?.allSessions.length ?? 0 },
            ]}
          />
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            aria-label="Refresh Piscines"
            className={PISCINE_BTN_SECONDARY}
          >
            <RefreshCw size={13} className={isFetching ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Overview Stats Strip */}
      {!isLoading && data && (
        <PiscineStatStrip
          columnsClass="grid-cols-1 sm:grid-cols-3"
          items={[
            {
              label: "Available Tracks",
              value: String(data.catalog.length),
            },
            {
              label: "Cohort Sessions",
              value: String(data.allSessions.length),
            },
            {
              label: "Your Enrollments",
              value: String(enrolledCount),
            },
          ]}
        />
      )}

      {/* Search & Filter Toolbar */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="relative flex-1">
            <Search
              size={16}
              aria-hidden="true"
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by Piscine, technology, or cohort..."
              aria-label="Search Piscines"
              className={`${PISCINE_INPUT} py-2.5 pl-10 pr-4`}
            />
          </div>

          <PiscineSegmentedControl
            ariaLabel="Filter by participation status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "All", label: "All" },
              { value: "Enrolled", label: "Enrolled" },
              { value: "Active", label: "Active" },
              { value: "Completed", label: "Completed" },
            ]}
          />
        </div>

        {availableTechs.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <PiscineSegmentedControl
              ariaLabel="Filter by technology"
              value={selectedTech}
              onChange={setSelectedTech}
              options={[
                { value: "All", label: "All Technologies" },
                ...availableTechs.map((t) => ({ value: t.key, label: t.label })),
              ]}
            />
          </div>
        )}
      </div>

      {/* Content Area */}
      {errorMessage ? (
        <EmptyState
          title="Unable to Load Piscines"
          description={errorMessage}
          icon={AlertCircle}
        >
          <button
            type="button"
            onClick={() => refetch()}
            className={`${PISCINE_BTN_PRIMARY} mt-2`}
          >
            Try Again
          </button>
        </EmptyState>
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[...Array(6)].map((_, i) => (
            <Skeleton key={i} className="h-[268px] rounded-2xl" />
          ))}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          {viewMode === "grouped" ? (
            filteredCatalog.length > 0 ? (
              <motion.div
                key="grouped"
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: PISCINE_EASE }}
              >
                {filteredCatalog.map((item, idx) => {
                  const chosenEventId =
                    selectedSessionBySlug[item.slug] ?? item.latestSession.eventId;
                  const activeSession =
                    item.sessions.find((s) => s.eventId === chosenEventId) || item.latestSession;
                  return (
                    <CatalogPiscineCard
                      key={item.slug}
                      item={item}
                      index={idx}
                      activeSession={activeSession}
                      onSelectSession={(eventId) =>
                        setSelectedSessionBySlug((prev) => ({ ...prev, [item.slug]: eventId }))
                      }
                      onExplore={() => navigate(`/piscine/${item.slug}?eventId=${activeSession.eventId}`)}
                    />
                  );
                })}
              </motion.div>
            ) : (
              <EmptyState
                key="grouped-empty"
                title="No Piscines Found"
                description={
                  searchQuery
                    ? `No Piscines match "${searchQuery}". Try adjusting your search or filters.`
                    : "No Piscines are available for the selected filters."
                }
                icon={Waves}
              />
            )
          ) : filteredSessions.length > 0 ? (
            <motion.div
              key="sessions"
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: PISCINE_EASE }}
            >
              {filteredSessions.map((session, idx) => (
                <SessionCard
                  key={session.eventId}
                  session={session}
                  index={idx}
                  onExplore={() => navigate(`/piscine/${session.slug}?eventId=${session.eventId}`)}
                />
              ))}
            </motion.div>
          ) : (
            <EmptyState
              key="sessions-empty"
              title="No Sessions Found"
              description="Try adjusting your search or filter criteria."
              icon={Waves}
            />
          )}
        </AnimatePresence>
      )}
    </PiscinePageShell>
  );
}

function CatalogPiscineCard({
  item,
  index,
  activeSession,
  onSelectSession,
  onExplore,
}: {
  item: PiscineCatalogItem;
  index: number;
  activeSession: PiscineSession;
  onSelectSession: (eventId: number) => void;
  onExplore: () => void;
}) {
  const theme = getPiscineTechTheme(item.techKey);
  const Icon = theme.Icon;
  const userEnrolledSession = item.sessions.find((s) => s.currentUserEnrolled);

  const dateRange = activeSession.startDate
    ? `${formatShortDate(activeSession.startDate)}${
        activeSession.endDate ? ` – ${formatShortDate(activeSession.endDate)}` : ""
      }`
    : "Dates unavailable";

  return (
    <PiscineGlassCard
      interactive
      index={index}
      className="p-5 justify-between"
    >
      <div className="flex-1 flex flex-col">
        {/* Card Header: Tech icon + unboxed metadata */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${theme.surfaceTintClass}`}
            >
              <Icon size={20} className={theme.textClass} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span className={`font-medium ${theme.textClass}`}>{item.techLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {item.sessions.length} {item.sessions.length === 1 ? "session" : "sessions"}
                </span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white truncate leading-snug">
                {item.name}
              </h2>
            </div>
          </div>

          {userEnrolledSession && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
              <CheckCircle2 size={13} aria-hidden="true" />
              <span>Enrolled</span>
            </span>
          )}
        </div>

        {item.description && (
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 line-clamp-2 mb-4 leading-relaxed">
            {item.description}
          </p>
        )}

        {/* Session picker when multiple sessions exist */}
        {item.sessions.length > 1 && (
          <div className="mb-4">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Session
            </label>
            <select
              value={activeSession.eventId}
              onChange={(e) => onSelectSession(Number(e.target.value))}
              className={`w-full px-3 py-2 ${PISCINE_SELECT}`}
            >
              {item.sessions.map((s) => (
                <option key={s.eventId} value={s.eventId}>
                  {formatShortDate(s.startDate)}
                  {s.cohorts.length > 0 ? ` · ${s.cohorts[0]}` : ""} ({s.participantCount} students)
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Key Metadata */}
        <dl className="mt-auto border-t border-slate-200/70 dark:border-white/[0.08] pt-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Dates</dt>
            <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums text-right">
              {dateRange}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Participants</dt>
            <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums text-right">
              {activeSession.participantCount.toLocaleString()}
              {item.sessions.length > 1 && (
                <span className="text-slate-400 dark:text-slate-500 ml-1">
                  ({item.totalParticipantsAllSessions.toLocaleString()} total)
                </span>
              )}
            </dd>
          </div>

          {activeSession.durationLabel && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Duration</dt>
              <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums text-right">
                {activeSession.durationLabel}
              </dd>
            </div>
          )}

          {activeSession.cohorts.length > 0 && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Cohort</dt>
              <dd className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[180px] text-right">
                {activeSession.cohorts.join(", ")}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <button
        type="button"
        onClick={onExplore}
        className={`mt-5 w-full ${PISCINE_BTN_PRIMARY}`}
      >
        <span>Explore Piscine</span>
        <ArrowRight
          size={14}
          aria-hidden="true"
          className="transition-transform duration-200 group-hover:translate-x-0.5"
        />
      </button>
    </PiscineGlassCard>
  );
}

function SessionCard({
  session,
  index,
  onExplore,
}: {
  session: PiscineSession;
  index: number;
  onExplore: () => void;
}) {
  const theme = getPiscineTechTheme(session.techKey);
  const Icon = theme.Icon;

  return (
    <PiscineGlassCard
      interactive
      index={index}
      className="p-5 justify-between"
    >
      <div className="flex-1 flex flex-col">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${theme.surfaceTintClass}`}
            >
              <Icon size={20} className={theme.textClass} />
            </div>
            <div className="min-w-0">
              <p className={`text-xs font-medium ${theme.textClass}`}>{session.techLabel}</p>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                {session.name}
              </h3>
            </div>
          </div>

          {session.currentUserEnrolled && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
              <CheckCircle2 size={13} aria-hidden="true" />
              <span>Enrolled</span>
            </span>
          )}
        </div>

        <dl className="mt-auto border-t border-slate-200/70 dark:border-white/[0.08] pt-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Start</dt>
            <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
              {formatShortDate(session.startDate)}
            </dd>
          </div>
          {session.endDate && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">End</dt>
              <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {formatShortDate(session.endDate)}
              </dd>
            </div>
          )}
          {session.durationLabel && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Duration</dt>
              <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                {session.durationLabel}
              </dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Participants</dt>
            <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
              {session.participantCount.toLocaleString()}
            </dd>
          </div>
          {session.cohorts.length > 0 && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Cohort</dt>
              <dd className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[180px]">
                {session.cohorts.join(", ")}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <button
        type="button"
        onClick={onExplore}
        className={`mt-5 w-full ${PISCINE_BTN_PRIMARY}`}
      >
        <span>Open Session</span>
        <ArrowRight
          size={14}
          aria-hidden="true"
          className="transition-transform duration-200 group-hover:translate-x-0.5"
        />
      </button>
    </PiscineGlassCard>
  );
}
