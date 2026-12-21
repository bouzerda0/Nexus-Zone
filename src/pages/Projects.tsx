import { useMemo, useState } from "react";
import { Link } from "react-router";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Compass,
  FolderGit2,
  Layers,
  PlayCircle,
  RefreshCw,
  Search,
  Settings,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";
import { ProjectSourceSettingsModal } from "@/components/projects/ProjectSourceSettingsModal";
import { useProjectsDirectory } from "@/hooks/useProjects";
import {
  PROJECT_FILTER_TABS,
  filterProjectsList,
  formatProjectGrade,
  formatProjectXp,
  type ProjectFilterTab,
  type ProjectStatusBucket,
  type ProjectSummaryItem,
} from "@/lib/projects";

function getBucketVisuals(bucket: ProjectStatusBucket) {
  switch (bucket) {
    case "in_audit":
      return {
        textClass: "text-amber-600 dark:text-amber-400",
        Icon: Clock,
      };
    case "in_progress":
      return {
        textClass: "text-sky-600 dark:text-sky-400",
        Icon: PlayCircle,
      };
    case "retry_failed":
      return {
        textClass: "text-rose-600 dark:text-rose-400",
        Icon: AlertTriangle,
      };
    case "next_in_programme":
      return {
        textClass: "text-indigo-600 dark:text-indigo-400",
        Icon: Compass,
      };
    case "completed":
      return {
        textClass: "text-emerald-600 dark:text-emerald-400",
        Icon: CheckCircle2,
      };
    case "other_tracks":
    default:
      return {
        textClass: "text-slate-500 dark:text-slate-400",
        Icon: Layers,
      };
  }
}

export default function Projects() {
  return (
    <ErrorBoundary>
      <ProjectsDirectoryView />
    </ErrorBoundary>
  );
}

function ProjectsDirectoryView() {
  const { data, isLoading, isRefreshing, error, refetch } = useProjectsDirectory();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectFilterTab>("all");
  const [programmeFilter, setProgrammeFilter] = useState("all");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const projects = data?.projects ?? [];

  const programmeOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number; enrolled: boolean }>();
    for (const project of projects) {
      const existing = map.get(project.programmeKey);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(project.programmeKey, {
          key: project.programmeKey,
          label: project.programmeLabel,
          count: 1,
          enrolled: project.inStudentProgramme,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.enrolled !== b.enrolled) return a.enrolled ? -1 : 1;
      return b.count - a.count;
    });
  }, [projects]);

  const filteredProjects = useMemo(
    () =>
      filterProjectsList(projects, {
        searchQuery,
        statusFilter,
        programmeFilter,
      }),
    [projects, searchQuery, statusFilter, programmeFilter]
  );

  const counts = useMemo(() => {
    let activeCount = 0;
    let nextCount = 0;
    let completedCount = 0;
    let failedCount = 0;
    for (const p of projects) {
      if (p.bucket === "in_audit" || p.bucket === "in_progress") activeCount += 1;
      else if (p.bucket === "next_in_programme") nextCount += 1;
      else if (p.bucket === "completed") completedCount += 1;
      else if (p.bucket === "retry_failed") failedCount += 1;
    }
    return { total: projects.length, activeCount, nextCount, completedCount, failedCount };
  }, [projects]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 || statusFilter !== "all" || programmeFilter !== "all";

  return (
    <main className="max-w-7xl mx-auto px-4 md:px-6 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Projects
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Curriculum projects sorted by your active audits, progress, and enrolled track.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {data?.canManageConfig && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings size={14} aria-hidden="true" />
              <span>Source Settings</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isLoading || isRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              size={14}
              className={isRefreshing ? "animate-spin" : ""}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      {!isLoading && data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-xl overflow-hidden border border-slate-200/80 dark:border-white/[0.08] bg-slate-200/80 dark:bg-white/[0.08]">
          <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Active & In Audit</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
              {counts.activeCount}
            </div>
          </div>
          <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Next in Programme</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
              {counts.nextCount}
            </div>
          </div>
          <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Completed</div>
            <div className="text-xl font-semibold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
              {counts.completedCount}
            </div>
          </div>
          <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Indexed</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
              {counts.total}
            </div>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            size={15}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search projects or programmes..."
            aria-label="Search projects"
            className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white/85 dark:bg-[#0B1120]/85 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Filter projects by status"
            className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-100/80 dark:bg-white/[0.04] overflow-x-auto max-w-full"
          >
            {PROJECT_FILTER_TABS.map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <select
            value={programmeFilter}
            onChange={(e) => setProgrammeFilter(e.target.value)}
            aria-label="Filter by programme or track"
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white/85 dark:bg-[#0B1120]/85 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
          >
            <option value="all">All Programmes</option>
            {programmeOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label} ({opt.count})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Content States */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 9 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/70 dark:bg-[#0B1120]/70 p-4 space-y-3"
            >
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-500/20 bg-rose-50/70 dark:bg-rose-950/20 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Could not load projects
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="px-4 py-2 rounded-xl text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 transition-colors shrink-0 cursor-pointer"
          >
            Try Again
          </button>
        </div>
      ) : filteredProjects.length === 0 ? (
        <EmptyState
          title={hasActiveFilters ? "No matching projects" : "No projects available"}
          description={
            hasActiveFilters
              ? "Try clearing your search query or switching status and programme filters."
              : "No project records were returned from Zone01 for your account."
          }
          icon={FolderGit2}
        >
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("all");
                setProgrammeFilter("all");
              }}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-500 transition-colors cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProjects.map((project) => (
            <ProjectCard key={project.slug} project={project} />
          ))}
        </div>
      )}

      {data?.canManageConfig && (
        <ProjectSourceSettingsModal
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => void refetch()}
        />
      )}
    </main>
  );
}

function ProjectCard({ project }: { project: ProjectSummaryItem }) {
  const { textClass, Icon } = getBucketVisuals(project.bucket);

  return (
    <Link
      to={`/projects/${encodeURIComponent(project.slug)}`}
      className="group rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 hover:border-indigo-400/60 dark:hover:border-indigo-400/40 p-4 flex flex-col justify-between gap-4 transition-colors no-underline"
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors leading-snug">
            {project.title}
          </h2>
          <ArrowUpRight
            size={16}
            className="text-slate-400 group-hover:text-indigo-500 dark:group-hover:text-indigo-300 shrink-0 mt-0.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden="true"
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span>{project.programmeLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[11px]">{project.slug}</span>
        </div>

        {project.description && (
          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed pt-0.5">
            {project.description}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/70 dark:border-white/[0.06] text-xs">
        <span className={`inline-flex items-center gap-1.5 font-medium ${textClass}`}>
          <Icon size={14} aria-hidden="true" />
          <span>{project.statusLabel}</span>
        </span>

        <div className="flex items-center gap-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
          {project.grade !== null && (
            <span>Grade {formatProjectGrade(project.grade)}</span>
          )}
          {project.grade !== null && project.xpEarned > 0 && (
            <span aria-hidden="true" className="text-slate-400">
              ·
            </span>
          )}
          {project.xpEarned > 0 && <span>{formatProjectXp(project.xpEarned)}</span>}
        </div>
      </div>
    </Link>
  );
}
