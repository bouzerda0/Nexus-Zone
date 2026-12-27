import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Layers,
  RefreshCw,
  Users,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CopyButton } from "@/components/CopyButton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ProjectMarkdownViewer } from "@/components/projects/ProjectMarkdownViewer";
import { ProjectSubjectSkeleton } from "@/components/projects/ProjectsSkeletons";
import { useProjectDetail } from "@/hooks/useProjects";
import { resolveProjectDetailViewState } from "@/lib/projects-view-state";
import {
  formatAuditDelay,
  formatCountdownShort,
  formatProjectGrade,
  formatProjectXp,
  stripLeadingMarkdownTitle,
} from "@/lib/projects";

type DetailTab = "subject" | "submission" | "peers";
type DocView = "subject" | "audit";

function formatShortTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "—";
  return new Date(ts).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function ProjectDetail() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <ErrorBoundary>
      <ProjectDetailView key={(slug ?? "").trim()} slug={slug} />
    </ErrorBoundary>
  );
}

function ProjectDetailView({ slug }: { slug: string | undefined }) {
  const {
    cleanSlug,
    loadedSlug,
    data,
    isLoading,
    isRefreshing,
    error,
    refreshSubject,
    refetch,
  } = useProjectDetail(slug);
  const [activeTab, setActiveTab] = useState<DetailTab>("subject");
  const [docView, setDocView] = useState<DocView>("subject");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const viewState = resolveProjectDetailViewState({
    cleanSlug,
    loadedSlug,
    isLoading,
    isRefreshing,
    hasData: data !== null,
    error,
  });

  if (viewState === "loading") {
    return <ProjectSubjectSkeleton />;
  }

  if (viewState === "error" || !data) {
    return (
      <main className="max-w-4xl mx-auto px-4 md:px-6 py-10 space-y-6">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Projects</span>
        </Link>

        <div className="rounded-2xl border border-rose-200 dark:border-rose-500/20 bg-rose-50/70 dark:bg-rose-950/20 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-white">
                Unable to load project
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {error || "Project details could not be retrieved."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="px-4 py-2 rounded-xl text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 transition-colors shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  const canShowSubmissionTab =
    data.hasStartedOrSubmitted || data.auditors.length > 0;
  const effectiveTab: DetailTab =
    activeTab === "submission" && !canShowSubmissionTab ? "subject" : activeTab;
  const hasAuditContent = Boolean(data.audit?.found && data.audit?.content);
  const hasAuditDoc = Boolean(data.audit && (hasAuditContent || data.metadata?.auditPath));
  const isAuditView = docView === "audit" && hasAuditDoc;
  const activeDoc = isAuditView ? data.audit! : data.subject;
  const activeLabel = isAuditView ? "Audit" : "Subject";
  const activeRawUrl = activeDoc.sourceUrl || activeDoc.rawUrl || null;
  const displayedDocContent =
    activeDoc.content && isAuditView
      ? stripLeadingMarkdownTitle(activeDoc.content)
      : activeDoc.content;

  const auditMetadata = data.metadata ?? null;
  const auditMetaSpecCount = auditMetadata
    ? [
        auditMetadata.requiredAuditRatio !== null,
        auditMetadata.auditDelaySeconds !== null,
        Boolean(auditMetadata.language),
      ].filter(Boolean).length
    : 0;
  const hasAuditMetaSpecs = auditMetaSpecCount > 0;
  const auditMetaGridCols =
    auditMetaSpecCount === 1
      ? "grid-cols-1"
      : auditMetaSpecCount === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : "grid-cols-1 sm:grid-cols-3";
  const preQuestions = auditMetadata?.preQuestions ?? [];
  const postQuestions = auditMetadata?.postQuestions ?? [];
  const hasAuditorInfoSection = Boolean(
    hasAuditMetaSpecs ||
      preQuestions.length > 0 ||
      postQuestions.length > 0 ||
      data.auditors.length > 0
  );

  return (
    <main className="max-w-5xl mx-auto px-4 md:px-6 py-8 space-y-6">
      {/* Breadcrumb & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Projects</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {effectiveTab === "subject" && activeDoc.found && displayedDocContent && (
            <CopyButton
              value={displayedDocContent}
              label={`Copy ${activeLabel}`}
              text={`Copy ${activeLabel}`}
              size="sm"
              className="h-8 border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] rounded-xl"
            />
          )}
          {effectiveTab === "subject" && activeRawUrl && (
            <a
              href={activeRawUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 no-underline"
            >
              <span>Raw Source</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            onClick={() => void refreshSubject()}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              size={12}
              className={isRefreshing ? "animate-spin" : ""}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Header */}
      <header className="space-y-2">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          {data.title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-200">
            {data.statusLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span>{data.programmeLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{data.slug}</span>
          {data.finalGrade !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Grade {formatProjectGrade(data.finalGrade)}
              </span>
            </>
          )}
          {data.xpEarned > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatProjectXp(data.xpEarned)} XP
              </span>
            </>
          )}
        </div>
      </header>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Project sections"
        className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-100/80 dark:bg-white/[0.04] overflow-x-auto max-w-full"
      >
        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === "subject"}
          onClick={() => setActiveTab("subject")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            effectiveTab === "subject"
              ? "bg-white dark:bg-orange-500 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          <BookOpen size={14} aria-hidden="true" />
          <span>Subject</span>
        </button>

        {canShowSubmissionTab && (
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "submission"}
            onClick={() => setActiveTab("submission")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              effectiveTab === "submission"
                ? "bg-white dark:bg-orange-500 text-slate-900 dark:text-white shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <ClipboardCheck size={14} aria-hidden="true" />
            <span>Submission &amp; Auditors</span>
          </button>
        )}

        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === "peers"}
          onClick={() => setActiveTab("peers")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            effectiveTab === "peers"
              ? "bg-white dark:bg-orange-500 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          <Users size={14} aria-hidden="true" />
          <span>
            Peers ({data.peers.completed.length + data.peers.working.length})
          </span>
        </button>
      </div>

      {/* Tab Panel 1: Subject & Audit */}
      {effectiveTab === "subject" && (
        <section className="space-y-6">
            {/* Subject / Audit Document Card */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 md:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-5 border-b border-slate-200/70 dark:border-white/[0.06]">
                <div className="flex items-center gap-2.5">
                  {hasAuditDoc ? (
                    <div
                      role="tablist"
                      aria-label="Document view"
                      className="inline-flex items-center p-0.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-100/80 dark:bg-white/[0.04]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={docView === "subject"}
                        onClick={() => setDocView("subject")}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          docView === "subject"
                            ? "bg-white dark:bg-orange-500 text-slate-900 dark:text-white shadow-sm"
                            : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        Subject
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={docView === "audit"}
                        onClick={() => setDocView("audit")}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          docView === "audit"
                            ? "bg-white dark:bg-orange-500 text-slate-900 dark:text-white shadow-sm"
                            : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        Audit
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Zone01 Oujda ·{" "}
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        {data.slug}
                      </span>
                    </span>
                  )}
                </div>

                {activeDoc.found && displayedDocContent && (
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono tabular-nums">
                      Fresh fetch · {formatShortTimestamp(activeDoc.fetchedAt)}
                    </span>
                    <CopyButton
                      value={displayedDocContent}
                      label={`Copy ${activeLabel}`}
                      text={`Copy ${activeLabel}`}
                    />
                  </div>
                )}
              </div>

              {isRefreshing && (!activeDoc.found || !displayedDocContent) ? (
                <ProjectSubjectSkeleton embedded />
              ) : activeDoc.found && displayedDocContent ? (
                <ProjectMarkdownViewer
                  content={displayedDocContent}
                  rawUrl={activeDoc.rawUrl}
                />
              ) : (
                <div className="py-10 text-center space-y-4 max-w-lg mx-auto">
                  <Layers
                    size={28}
                    className="mx-auto text-slate-400 dark:text-slate-500"
                    aria-hidden="true"
                  />
                  <div className="space-y-1.5">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      {activeLabel} README unavailable
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {activeDoc.error ||
                        `No ${activeLabel.toLowerCase()} markdown could be loaded from Zone01 Oujda's content API.`}
                    </p>
                  </div>

                  {activeDoc.attemptedUrl && (
                    <div className="px-3.5 py-2.5 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-slate-900/70 text-left space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Attempted URL
                        </span>
                        <CopyButton value={activeDoc.attemptedUrl} label="Copy attempted URL" />
                      </div>
                      <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 [overflow-wrap:anywhere]">
                        {activeDoc.attemptedUrl}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void refreshSubject()}
                      disabled={isRefreshing}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.09] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <RefreshCw
                        size={13}
                        className={isRefreshing ? "animate-spin" : ""}
                        aria-hidden="true"
                      />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Auditor Information (shown only in Audit view) */}
            {isAuditView && hasAuditorInfoSection && (
              <div
                id="project-auditor-info"
                className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 md:p-6 space-y-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Auditor Information
                  </h2>
                  {data.auditors.length > 0 && (
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {data.auditors.length} assigned
                    </span>
                  )}
                </div>

                {hasAuditMetaSpecs && auditMetadata && (
                  <div className={`grid ${auditMetaGridCols} gap-px rounded-xl overflow-hidden border border-slate-200/80 dark:border-white/[0.08] bg-slate-200/80 dark:bg-white/[0.08]`}>
                    {auditMetadata.requiredAuditRatio !== null && (
                      <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Required Audit Ratio
                        </div>
                        <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                          {auditMetadata.requiredAuditRatio}
                        </div>
                      </div>
                    )}
                    {auditMetadata.auditDelaySeconds !== null && (
                      <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Audit Delay
                        </div>
                        <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                          {formatAuditDelay(auditMetadata.auditDelaySeconds)}
                        </div>
                      </div>
                    )}
                    {auditMetadata.language && (
                      <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Language
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                          {auditMetadata.language}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {preQuestions.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Pre-Audit Questions
                    </h3>
                    <ul className="pl-5 list-disc space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed m-0">
                      {preQuestions.map((q, idx) => (
                        <li key={`pre-${idx}`}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {postQuestions.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Post-Audit Questions
                    </h3>
                    <ul className="pl-5 list-disc space-y-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed m-0">
                      {postQuestions.map((q, idx) => (
                        <li key={`post-${idx}`}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {data.auditors.length > 0 && (
                  <div className="space-y-3 pt-1">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Assigned Auditors
                    </h3>
                    <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06] m-0 p-0 list-none">
                      {data.auditors.map((auditor) => {
                        const countdown =
                          auditor.verdict === "pending"
                            ? formatCountdownShort(auditor.endAt, nowMs)
                            : null;
                        return (
                          <li
                            key={`audit-view-${auditor.auditId}-${auditor.auditorLogin}`}
                            className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                          >
                            <Link
                              to={`/profile/${encodeURIComponent(auditor.auditorLogin)}`}
                              className="flex items-center gap-3 min-w-0 group no-underline"
                            >
                              <Avatar className="w-8 h-8 border border-slate-200 dark:border-white/10 shrink-0">
                                <AvatarImage
                                  src={auditor.avatarUrl ?? undefined}
                                  alt={auditor.auditorLogin}
                                />
                                <AvatarFallback className="text-xs font-semibold bg-indigo-600 text-white">
                                  {auditor.auditorLogin.slice(0, 2).toUpperCase()}
                                </AvatarFallback>
                              </Avatar>
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-900 dark:text-white group-hover:text-indigo-500 transition-colors truncate">
                                  {auditor.displayName || `@${auditor.auditorLogin}`}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                                  @{auditor.auditorLogin} · {formatShortTimestamp(auditor.createdAt)}
                                </div>
                              </div>
                            </Link>

                            <div className="text-right shrink-0">
                              {auditor.verdict === "passed" && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                                  <CheckCircle2 size={13} aria-hidden="true" />
                                  <span>Pass · {formatProjectGrade(auditor.grade)}</span>
                                </span>
                              )}
                              {auditor.verdict === "failed" && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                                  <AlertTriangle size={13} aria-hidden="true" />
                                  <span>Fail · {formatProjectGrade(auditor.grade)}</span>
                                </span>
                              )}
                              {auditor.verdict === "pending" && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                                  <Clock size={13} aria-hidden="true" />
                                  <span>{countdown || "Pending"}</span>
                                </span>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
        </section>
      )}

      {/* Tab Panel 2: Submission & Auditors */}
      {effectiveTab === "submission" && canShowSubmissionTab && (
        <section className="space-y-6">
          {/* Summary Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-xl overflow-hidden border border-slate-200/80 dark:border-white/[0.08] bg-slate-200/80 dark:bg-white/[0.08]">
            <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Status</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1">
                {data.statusLabel}
              </div>
            </div>
            <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Final Grade</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {formatProjectGrade(data.finalGrade)}
              </div>
            </div>
            <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">XP Earned</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                {formatProjectXp(data.xpEarned)}
              </div>
            </div>
            <div className="bg-white/90 dark:bg-[#0B1120]/90 px-4 py-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Team Captain</div>
              <div className="text-sm font-mono text-slate-900 dark:text-white mt-1 truncate">
                {data.group?.captainLogin ? `@${data.group.captainLogin}` : "Solo"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Auditors */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Auditors
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {data.auditors.length} assigned
                </span>
              </div>

              {data.auditors.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  No auditors assigned yet for this submission.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06] m-0 p-0 list-none">
                  {data.auditors.map((auditor) => {
                    const countdown =
                      auditor.verdict === "pending"
                        ? formatCountdownShort(auditor.endAt, nowMs)
                        : null;
                    return (
                      <li
                        key={`${auditor.auditId}-${auditor.auditorLogin}`}
                        className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                      >
                        <Link
                          to={`/profile/${encodeURIComponent(auditor.auditorLogin)}`}
                          className="flex items-center gap-3 min-w-0 group no-underline"
                        >
                          <Avatar className="w-8 h-8 border border-slate-200 dark:border-white/10 shrink-0">
                            <AvatarImage
                              src={auditor.avatarUrl ?? undefined}
                              alt={auditor.auditorLogin}
                            />
                            <AvatarFallback className="text-xs font-semibold bg-indigo-600 text-white">
                              {auditor.auditorLogin.slice(0, 2).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-white group-hover:text-indigo-500 transition-colors truncate">
                              {auditor.displayName || `@${auditor.auditorLogin}`}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                              @{auditor.auditorLogin} · {formatShortTimestamp(auditor.createdAt)}
                            </div>
                          </div>
                        </Link>

                        <div className="text-right shrink-0">
                          {auditor.verdict === "passed" && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                              <CheckCircle2 size={13} aria-hidden="true" />
                              <span>Pass · {formatProjectGrade(auditor.grade)}</span>
                            </span>
                          )}
                          {auditor.verdict === "failed" && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                              <AlertTriangle size={13} aria-hidden="true" />
                              <span>Fail · {formatProjectGrade(auditor.grade)}</span>
                            </span>
                          )}
                          {auditor.verdict === "pending" && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                              <Clock size={13} aria-hidden="true" />
                              <span>{countdown || "Pending"}</span>
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Team & Attempts */}
            <div className="space-y-6">
              {data.group && (
                <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Team Members
                    </h2>
                    <span className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                      Group {data.group.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    {data.group.members.map((member) => (
                      <Link
                        key={member.login}
                        to={`/profile/${encodeURIComponent(member.login)}`}
                        className="inline-flex items-center gap-2 pr-3 pl-1.5 py-1.5 rounded-xl border border-slate-200/80 dark:border-white/[0.08] hover:border-indigo-400/50 transition-colors no-underline"
                      >
                        <Avatar className="w-6 h-6">
                          <AvatarImage
                            src={member.avatarUrl ?? undefined}
                            alt={member.login}
                          />
                          <AvatarFallback className="text-[10px] font-semibold bg-slate-700 text-white">
                            {member.login.slice(0, 2).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {member.displayName || `@${member.login}`}
                        </span>
                        {member.isCaptain && (
                          <span className="text-[11px] text-indigo-500 dark:text-indigo-400 font-medium">
                            Captain
                          </span>
                        )}
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Attempts Timeline
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {data.attempts.length} total
                  </span>
                </div>

                {data.attempts.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    Group registered; no graded progress attempts recorded yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06] m-0 p-0 list-none">
                    {data.attempts.map((attempt) => {
                      const passed = attempt.grade !== null ? attempt.grade >= 1 : attempt.isDone;
                      const failed = attempt.grade !== null && attempt.grade < 1;
                      return (
                        <li
                          key={attempt.id}
                          className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            {passed ? (
                              <CheckCircle2 size={14} className="text-emerald-500 shrink-0" aria-hidden="true" />
                            ) : failed ? (
                              <AlertTriangle size={14} className="text-rose-500 shrink-0" aria-hidden="true" />
                            ) : (
                              <Clock size={14} className="text-sky-500 shrink-0" aria-hidden="true" />
                            )}
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {passed
                                ? "Validated"
                                : failed
                                ? "Needs Retry"
                                : "In Progress"}
                            </span>
                          </div>
                          <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {attempt.grade !== null && (
                              <span className="text-slate-800 dark:text-slate-200 mr-2">
                                {formatProjectGrade(attempt.grade)}
                              </span>
                            )}
                            <span>{formatShortTimestamp(attempt.updatedAt || attempt.createdAt)}</span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Tab Panel 3: Peers */}
      {effectiveTab === "peers" && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
          <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Completed by Peers
              </h2>
              <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {data.peers.completed.length}
              </span>
            </div>

            {data.peers.completed.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                No completed peer records visible for this project yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06] m-0 p-0 list-none">
                {data.peers.completed.map((peer) => (
                  <li key={peer.login} className="py-2.5 first:pt-0 last:pb-0">
                    <Link
                      to={`/profile/${encodeURIComponent(peer.login)}`}
                      className="flex items-center justify-between gap-3 group no-underline"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar className="w-7 h-7">
                          <AvatarImage src={peer.avatarUrl ?? undefined} alt={peer.login} />
                          <AvatarFallback className="text-[10px] font-semibold bg-emerald-700 text-white">
                            {peer.login.slice(0, 2).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-white group-hover:text-indigo-500 transition-colors truncate">
                            {peer.displayName || `@${peer.login}`}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            @{peer.login}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        {peer.grade !== null
                          ? `Grade ${formatProjectGrade(peer.grade)}`
                          : formatShortTimestamp(peer.updatedAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Currently Working
              </h2>
              <span className="text-xs font-mono tabular-nums text-sky-600 dark:text-sky-400">
                {data.peers.working.length}
              </span>
            </div>

            {data.peers.working.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                No active peers currently working on this project.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06] m-0 p-0 list-none">
                {data.peers.working.map((peer) => (
                  <li key={peer.login} className="py-2.5 first:pt-0 last:pb-0">
                    <Link
                      to={`/profile/${encodeURIComponent(peer.login)}`}
                      className="flex items-center justify-between gap-3 group no-underline"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar className="w-7 h-7">
                          <AvatarImage src={peer.avatarUrl ?? undefined} alt={peer.login} />
                          <AvatarFallback className="text-[10px] font-semibold bg-sky-700 text-white">
                            {peer.login.slice(0, 2).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-white group-hover:text-indigo-500 transition-colors truncate">
                            {peer.displayName || `@${peer.login}`}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            @{peer.login}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-sky-600 dark:text-sky-400 capitalize shrink-0">
                        {peer.status}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
