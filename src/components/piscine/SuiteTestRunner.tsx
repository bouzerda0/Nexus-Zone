import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Loader2,
  Play,
  Terminal,
  XCircle,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import { extractObjectMetadata, getProgramNodeRoute } from "@/lib/piscine-graphql";
import { formatNodeTitle } from "./piscine-format";
import {
  PISCINE_BTN_PRIMARY,
  PISCINE_SUBSURFACE,
  PiscineGlassCard,
} from "./PiscineUI";
import type { PiscineProgramNode } from "@/types/piscine";
import type {
  SuiteExecutionResult,
  SuiteExerciseOutcomeStatus,
  SuiteExerciseResult,
  SuiteScope,
} from "@contracts/piscine-runner";

interface SuiteTestRunnerProps {
  scope: SuiteScope;
  suiteName: string;
  trackKey: string;
  piscineSlug: string;
  parentObjectId: number;
  childrenNodes: PiscineProgramNode[];
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function SuiteStatusBadge({ status }: { status: SuiteExerciseOutcomeStatus }) {
  switch (status) {
    case "Passed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
          <CheckCircle2 size={13} aria-hidden="true" />
          <span>Passed</span>
        </span>
      );
    case "Failed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 shrink-0">
          <XCircle size={13} aria-hidden="true" />
          <span>Failed</span>
        </span>
      );
    case "Compilation Error":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 shrink-0">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>Compilation Error</span>
        </span>
      );
    case "Not Submitted":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
          <Clock size={13} aria-hidden="true" />
          <span>Not Submitted</span>
        </span>
      );
    case "Timeout":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 shrink-0">
          <Clock size={13} aria-hidden="true" />
          <span>Timeout</span>
        </span>
      );
    case "Internal Error":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 shrink-0">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>Internal Error</span>
        </span>
      );
    case "Running":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400 shrink-0">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          <span>Running...</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
          <Clock size={13} aria-hidden="true" />
          <span>{status}</span>
        </span>
      );
  }
}

export function SuiteTestRunner({
  scope,
  suiteName,
  trackKey,
  piscineSlug,
  parentObjectId,
  childrenNodes,
}: SuiteTestRunnerProps) {
  const [suiteJobId, setSuiteJobId] = useState<string | null>(null);
  const [latestSuite, setLatestSuite] = useState<SuiteExecutionResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const suiteLockRef = useRef(false);
  const suitePollCountRef = useRef(0);

  const suiteExercisesInput = useMemo(() => {
    return childrenNodes.slice(0, 30).map((child) => {
      const meta = extractObjectMetadata(child.attrs);
      return {
        objectId: child.id,
        exerciseName: child.name,
        expectedFiles: meta.expectedFiles,
        allowedFunctions: meta.allowedFunctions,
      };
    });
  }, [childrenNodes]);

  const childById = useMemo(() => {
    const map = new Map<number, PiscineProgramNode>();
    for (const child of childrenNodes) {
      map.set(child.id, child);
    }
    return map;
  }, [childrenNodes]);

  const enqueueSuiteMutation = trpc.piscineRunner.enqueueSuiteRun.useMutation({
    onSuccess: (initial) => {
      suiteLockRef.current = false;
      suitePollCountRef.current = 0;
      setSubmitError(null);
      setLatestSuite(initial);
      setSuiteJobId(initial.suiteJobId);
      setExpandedRows({});
    },
    onError: (err) => {
      suiteLockRef.current = false;
      setSubmitError(err.message || "Failed to start test suite.");
    },
  });

  const isTerminal =
    latestSuite?.status !== "Running" && latestSuite?.status !== "Queued";

  const suiteStatusQuery = trpc.piscineRunner.getSuiteStatus.useQuery(
    { suiteJobId: suiteJobId || "" },
    {
      enabled: Boolean(suiteJobId) && !isTerminal,
      refetchInterval: (query) => {
        const st = query.state.data?.status;
        if (st && st !== "Running" && st !== "Queued") return false;
        suitePollCountRef.current += 1;
        if (suitePollCountRef.current <= 12) return 150;
        if (suitePollCountRef.current <= 30) return 300;
        return 500;
      },
      retry: 1,
    }
  );

  const activeSuite = suiteStatusQuery.data ?? latestSuite;
  const isRunning =
    enqueueSuiteMutation.isPending ||
    activeSuite?.status === "Running" ||
    activeSuite?.status === "Queued";

  const handleRunSuite = () => {
    if (suiteExercisesInput.length === 0 || isRunning || suiteLockRef.current) return;
    suiteLockRef.current = true;
    suitePollCountRef.current = 0;
    setSubmitError(null);
    enqueueSuiteMutation.mutate({
      scope,
      suiteName: formatNodeTitle(suiteName),
      trackKey,
      language: "java",
      exercises: suiteExercisesInput,
    });
  };

  const titleLabel =
    scope === "checkpoint" ? "Checkpoint Test Suite" : "Quest Test Suite";
  const actionLabel =
    scope === "checkpoint" ? "Run Checkpoint Tests" : "Run Quest Tests";

  const progressPct =
    activeSuite && activeSuite.totalExercises > 0
      ? Math.round(
          (activeSuite.completedExercises / activeSuite.totalExercises) * 100
        )
      : 0;

  return (
    <PiscineGlassCard
      className="overflow-hidden"
      index={2}
      data-testid="suite-test-runner"
    >
      {/* Header Bar */}
      <div className="px-5 py-4 border-b border-slate-200/70 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl border border-cyan-500/25 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
            {scope === "checkpoint" ? (
              <Layers size={15} aria-hidden="true" />
            ) : (
              <Terminal size={15} aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">
              {titleLabel}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Runs official Java JUnit suites across {suiteExercisesInput.length}{" "}
              saved {suiteExercisesInput.length === 1 ? "exercise" : "exercises"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRunSuite}
          disabled={isRunning || suiteExercisesInput.length === 0}
          data-testid="run-suite-btn"
          className={PISCINE_BTN_PRIMARY}
        >
          {isRunning ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : (
            <Play size={14} aria-hidden="true" />
          )}
          <span>{isRunning ? "Running Suite..." : actionLabel}</span>
        </button>
      </div>

      {/* Inline submission error */}
      {submitError && (
        <div className="px-5 py-3 border-b border-rose-500/20 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{submitError}</span>
        </div>
      )}

      {/* Active / Completed Suite Summary */}
      {activeSuite && (
        <div className="p-5 space-y-4">
          {activeSuite.internalMessage && (
            <div className="px-3.5 py-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{activeSuite.internalMessage}</span>
            </div>
          )}

          <div
            className={`p-4 ${PISCINE_SUBSURFACE} space-y-3`}
            data-testid="suite-summary-bar"
            data-status={activeSuite.status}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 flex-wrap">
                <SuiteStatusBadge status={activeSuite.status} />
                <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {activeSuite.completedExercises} / {activeSuite.totalExercises}{" "}
                  evaluated
                </span>
              </div>

              <div className="flex items-center gap-3 text-xs tabular-nums flex-wrap">
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  Passed: {activeSuite.passedExercises}
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-medium">
                  Failed: {activeSuite.failedExercises}
                </span>
                <span className="text-slate-500 dark:text-slate-400 font-medium">
                  Not Submitted: {activeSuite.notSubmittedExercises}
                </span>
                {activeSuite.durationMs !== null && (
                  <span className="text-slate-500 dark:text-slate-400">
                    · {formatDuration(activeSuite.durationMs)}
                  </span>
                )}
              </div>
            </div>

            <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  activeSuite.status === "Passed"
                    ? "bg-emerald-500"
                    : activeSuite.status === "Internal Error"
                    ? "bg-amber-500"
                    : activeSuite.status === "Failed"
                    ? "bg-rose-500"
                    : "bg-cyan-500"
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Per-Exercise Results List */}
          <div className="divide-y divide-slate-200/70 dark:divide-white/[0.07] rounded-xl border border-slate-200/80 dark:border-white/[0.08] overflow-hidden bg-white/40 dark:bg-slate-950/30">
            {activeSuite.exercises.map((ex: SuiteExerciseResult, idx: number) => {
              const rowKey = `${ex.exerciseSlug}-${idx}`;
              const isOpen = Boolean(expandedRows[rowKey]);
              const matchedChild = ex.objectId ? childById.get(ex.objectId) : null;
              const exerciseHref = matchedChild
                ? getProgramNodeRoute(piscineSlug, matchedChild, parentObjectId)
                : null;
              const hasDetails = Boolean(
                ex.compilationError ||
                  ex.runtimeError ||
                  ex.internalMessage ||
                  ex.tests.length > 0 ||
                  ex.stderr
              );

              return (
                <div key={rowKey} className="px-4 py-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100 capitalize truncate">
                        {formatNodeTitle(ex.exerciseName)}
                      </span>
                      <span className="hidden sm:inline font-mono text-[11px] text-slate-400 dark:text-slate-500">
                        {ex.exerciseSlug}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {ex.summary.total > 0 && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {ex.summary.passed}/{ex.summary.total} tests
                        </span>
                      )}
                      {ex.durationMs !== null && ex.durationMs > 0 && (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          {formatDuration(ex.durationMs)}
                        </span>
                      )}
                      <SuiteStatusBadge status={ex.status} />
                      {hasDetails && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRows((prev) => ({
                              ...prev,
                              [rowKey]: !prev[rowKey],
                            }))
                          }
                          aria-expanded={isOpen}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <span>{isOpen ? "Hide" : "Details"}</span>
                          {isOpen ? (
                            <ChevronUp size={12} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={12} aria-hidden="true" />
                          )}
                        </button>
                      )}
                      {exerciseHref && (
                        <Link
                          to={exerciseHref}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400 hover:underline no-underline"
                        >
                          <span>Open</span>
                          <ArrowUpRight size={11} aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  </div>

                  {isOpen && hasDetails && (
                    <div className="pt-2 space-y-2">
                      {ex.compilationError && (
                        <pre className="p-2.5 rounded-lg bg-slate-950 text-rose-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                          {ex.compilationError}
                        </pre>
                      )}
                      {ex.runtimeError && (
                        <pre className="p-2.5 rounded-lg bg-slate-950 text-amber-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                          {ex.runtimeError}
                        </pre>
                      )}
                      {ex.internalMessage && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          {ex.internalMessage}
                        </p>
                      )}
                      {ex.tests.length > 0 && (
                        <ul className="space-y-1">
                          {ex.tests.map((t, tIdx) => (
                            <li
                              key={`${t.name}-${tIdx}`}
                              className="flex items-start justify-between gap-2 font-mono text-[11px]"
                            >
                              <span className="text-slate-700 dark:text-slate-300">
                                {t.name}
                                {t.message ? ` — ${t.message}` : ""}
                              </span>
                              <span
                                className={
                                  t.status === "passed"
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : t.status === "failed"
                                    ? "text-rose-600 dark:text-rose-400"
                                    : "text-slate-400"
                                }
                              >
                                {t.status.toUpperCase()}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </PiscineGlassCard>
  );
}
