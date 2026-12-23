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
  Settings,
  Users,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/Skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ProjectMarkdownViewer } from "@/components/projects/ProjectMarkdownViewer";
import { CopyButton } from "@/components/projects/CopyButton";
import { useProjectDetail } from "@/hooks/useProjects";
import {
  formatCountdownShort,
  formatProjectGrade,
  formatProjectXp,
} from "@/lib/projects";

type DetailTab = "subject" | "submission" | "peers";
type SubjectView = "subject" | "audit";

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
  return (
    <ErrorBoundary>
      <ProjectDetailView />
    </ErrorBoundary>
  );
}

function ProjectDetailView() {
  const { slug } = useParams<{ slug: string }>();
  const { data, isLoading, isRefreshing, error, refreshSubject, refetch } =
    useProjectDetail(slug);
  const [activeTab, setActiveTab] = useState<DetailTab>("subject");
  const [subjectView, setSubjectView] = useState<SubjectView>("subject");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setActiveTab("subject");
    setSubjectView("subject");
  }, [slug]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (isLoading) {
    return (
      <main className="max-w-5xl mx-auto px-4 md:px-6 py-8 space-y-6">
        <Skeleton className="h-4 w-36" />
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] p-6 space-y-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-4/6" />
        </div>
      </main>
    );
  }

  if (error || !data) {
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

  const effectiveTab: DetailTab =
    activeTab === "submission" && !data.hasStartedOrSubmitted ? "subject" : activeTab;

  return (
    <main className="max-w-5xl mx-auto px-4 md:px-6 py-8 space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center justify-between gap-4">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Projects</span>
        </Link>

        <div className="flex items-center gap-2">
          <CopyButton
            value={data.subject.content || ""}
            label="Copy Subject"
            size="md"
            className="rounded-xl"
          />
          <button
            type="button"
            onClick={() => void refreshSubject()}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
      <header className="space-y-3">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          {data.title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-200">{data.statusLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{data.programmeLabel}</span>
          {data.finalGrade !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Grade {formatProjectGrade(data.finalGrade)}</span>
            </>
          )}
          {data.xpEarned > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{formatProjectXp(data.xpEarned)} XP</span>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {[
            { label: "Project Name", value: data.title },
            { label: "Project Slug", value: data.slug },
            { label: "Object ID", value: data.objectId !== null ? String(data.objectId) : "—" },
            { label: "Programme", value: data.programmeLabel },
            { label: "Language", value: data.subjectMeta.language || "—" },
            { label: "Required Audit Ratio", value: data.subjectMeta.requiredAuditRatio !== null ? String(data.subjectMeta.requiredAuditRatio) : "—" },
            { label: "Audit Delay (s)", value: data.subjectMeta.auditDelaySeconds !== null ? String(data.subjectMeta.auditDelaySeconds) : "—" },
            { label: "Subject Path", value: data.subjectMeta.subjectPath || "—" },
            { label: "Audit Path", value: data.subjectMeta.auditPath || "—" },
          ].map((field) => (
            <div
              key={field.label}
              className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{field.label}</div>
                <div className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate" title={field.value}>
                  {field.value}
                </div>
              </div>
              <CopyButton value={field.value} label={`Copy ${field.label}`} />
            </div>
          ))}
        </div>

        {(data.subjectMeta.preQuestions.length > 0 || data.subjectMeta.postQuestions.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {[
              { label: "Pre-Questions", items: data.subjectMeta.preQuestions },
              { label: "Post-Questions", items: data.subjectMeta.postQuestions },
            ].map((group) => (
              <div key={group.label} className="rounded-xl border border-slate-200/70 dark:border-white/[0.08] p-3 bg-white/60 dark:bg-white/[0.02]">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200">{group.label}</h2>
                  <CopyButton value={group.items.join("\n")} label={`Copy ${group.label}`} />
                </div>
                {group.items.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">—</p>
                ) : (
                  <ul className="space-y-1.5 m-0 p-0 list-none">
                    {group.items.map((q, idx) => (
                      <li key={`${group.label}-${idx}`} className="flex items-start justify-between gap-2">
                        <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{q}</span>
                        <CopyButton value={q} label={`Copy ${group.label.slice(0, -1)} ${idx + 1}`} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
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
              ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          <BookOpen size={14} aria-hidden="true" />
          <span>Subject</span>
        </button>

        {data.hasStartedOrSubmitted && (
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "submission"}
            onClick={() => setActiveTab("submission")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              effectiveTab === "submission"
                ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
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
              ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          <Users size={14} aria-hidden="true" />
          <span>
            Peers ({data.peers.completed.length + data.peers.working.length})
          </span>
        </button>
      </div>

      {/* Tab Panel 1: Subject */}
      {effectiveTab === "subject" && (
        <section className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#0B1120]/85 p-5 md:p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-100/80 dark:bg-white/[0.04]">
              {([
                { id: "subject" as const, label: "Subject", available: true },
                { id: "audit" as const, label: "Audit", available: Boolean(data.audit) },
              ]).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => tab.available && setSubjectView(tab.id)}
                  disabled={!tab.available}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    subjectView === tab.id
                      ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                  aria-pressed={subjectView === tab.id}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {subjectView === "audit" && data.audit?.content && (
              <CopyButton value={data.audit.content} label="Copy Audit" size="md" className="rounded-xl" />
            )}
          </div>

          {(() => {
            const activeReadme = subjectView === "audit" ? data.audit : data.subject;
            const label = subjectView === "audit" ? "Audit README" : "Subject README";
            if (!activeReadme) {
              return (
                <div className="py-10 text-center space-y-2">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">No audit README</h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">This project has no audit README path in Zone01 attrs.</p>
                </div>
              );
            }

            if (activeReadme.found && activeReadme.content) {
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200/70 dark:border-white/[0.06] text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono truncate max-w-[52vw]" title={activeReadme.sourceUrl || activeReadme.attemptedUrl || ""}>
                        {activeReadme.sourceUrl || activeReadme.attemptedUrl || "—"}
                      </span>
                      {activeReadme.status ? <span className="font-mono">HTTP {activeReadme.status}</span> : null}
                      {activeReadme.contentType ? <span className="font-mono">{activeReadme.contentType.split(";")[0]}</span> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums">
                        {activeReadme.cached ? "Cached" : "Fresh"} · {formatShortTimestamp(activeReadme.fetchedAt)}
                        {activeReadme.authRequired ? " · auth" : ""}
                      </span>
                      <CopyButton value={activeReadme.content} label={`Copy ${label}`} />
                    </div>
                  </div>
                  <ProjectMarkdownViewer content={activeReadme.content} rawUrl={activeReadme.rawUrl} />
                </>
              );
            }

            return (
              <div className="py-10 text-center space-y-4 max-w-2xl mx-auto">
                <Layers size={28} className="mx-auto text-slate-400 dark:text-slate-500" aria-hidden="true" />
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">{label} unavailable</h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {activeReadme.error || "No README could be loaded from Zone01 content API."}
                  </p>
                </div>
                <div className="px-3.5 py-2.5 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-slate-900/70 text-left space-y-1">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Attempted Zone01 URL</div>
                  <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 [overflow-wrap:anywhere]">
                    {activeReadme.attemptedUrl || activeReadme.sourceUrl || "—"}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeReadme.status ? `HTTP ${activeReadme.status}` : "No HTTP response"}{activeReadme.contentType ? ` · ${activeReadme.contentType}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshSubject()}
                  disabled={isRefreshing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.09] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <RefreshCw size={13} className={isRefreshing ? "animate-spin" : ""} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            );
          })()}
        </section>
      )}

      {/* Tab Panel 2: Submission & Auditors */}
      {effectiveTab === "submission" && data.hasStartedOrSubmitted && (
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
