import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  AlertCircle,
  ArrowUpRight,
  Calculator,
  Check,
  Clock,
  Copy,
  MessageSquare,
  Radar,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  MAX_TARGET_RATIO,
  MIN_TARGET_RATIO,
  clampTargetRatio,
  computeRatioSimulation,
  extractProjectOptions,
  filterOpenSquads,
  formatAuditTimeRemaining,
  formatExactXp,
  formatRatioValue,
  formatRelativeTime,
  formatXp,
  type OpenSquadItem,
  type SquadAuditHubData,
} from "@/lib/squad-audit-hub";

interface SquadAuditHubProps {
  compactHeader?: boolean;
  fullPageLink?: string;
}

const TARGET_PRESETS = [1.0, 1.2, 1.5] as const;

function getRatioToneClasses(ratio: number | null): string {
  if (ratio === null || ratio >= 1.0) {
    return "text-emerald-600 dark:text-emerald-400";
  }
  if (ratio >= 0.8) {
    return "text-amber-600 dark:text-amber-400";
  }
  return "text-rose-600 dark:text-rose-400";
}

export default function SquadAuditHub({
  compactHeader = false,
  fullPageLink,
}: SquadAuditHubProps) {
  const [hubData, setHubData] = useState<SquadAuditHubData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("all");
  const [targetRatio, setTargetRatio] = useState(MIN_TARGET_RATIO);
  const [copiedSquadId, setCopiedSquadId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const copyTimeoutRef = useRef<number | null>(null);

  const loadHubData = useCallback(async (isManual = false, signal?: AbortSignal) => {
    const token = localStorage.getItem("jwt");
    if (!token) {
      setErrorMessage("Sign in with your Zone01 account to load live squads and audit metrics.");
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }

    if (isManual) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setErrorMessage(null);

    try {
      const res = await fetch("/api/hub", {
        method: "GET",
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const payload = (await res.json().catch(() => null)) as
        | SquadAuditHubData
        | { ok?: false; error?: string }
        | null;

      if (!res.ok || !payload || !("ok" in payload) || payload.ok !== true) {
        const message =
          (payload && "error" in payload && payload.error) ||
          (res.status === 401
            ? "Your Zone01 session has expired. Please sign in again."
            : "Unable to load Squad & Audit Hub data.");
        setErrorMessage(message);
        return;
      }

      setHubData(payload);
      setNowMs(Date.now());
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setErrorMessage("Network error while fetching Zone01 Squad & Audit data.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadHubData(false, controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadHubData]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const projectOptions = useMemo(
    () => extractProjectOptions(hubData?.squads ?? []),
    [hubData?.squads]
  );

  const filteredSquads = useMemo(
    () => filterOpenSquads(hubData?.squads ?? [], searchQuery, projectFilter),
    [hubData?.squads, searchQuery, projectFilter]
  );

  const simulation = useMemo(
    () =>
      computeRatioSimulation(
        hubData?.ratioSummary.upXp ?? 0,
        hubData?.ratioSummary.downXp ?? 0,
        targetRatio
      ),
    [hubData?.ratioSummary.upXp, hubData?.ratioSummary.downXp, targetRatio]
  );

  const activeLiveAudits = useMemo(
    () =>
      (hubData?.liveAudits ?? []).filter(
        (audit) => !formatAuditTimeRemaining(audit.endAt, nowMs).isExpired
      ),
    [hubData?.liveAudits, nowMs]
  );

  const handleMessageCaptain = async (squad: OpenSquadItem) => {
    const handle = squad.captainLogin.trim();
    if (!handle) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(handle);
      }
      setCopiedSquadId(squad.id);
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => {
        setCopiedSquadId(null);
      }, 2200);
      toast.success(`Copied @${handle} — message them on Discord or Intra for ${squad.projectName}.`);
    } catch {
      toast.error("Could not copy captain handle.");
    }
  };

  return (
    <section
      data-testid="squad-audit-hub"
      className="w-full space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2
            className={
              compactHeader
                ? "text-xl font-semibold tracking-tight text-slate-900 dark:text-white"
                : "text-2xl font-bold tracking-tight text-slate-900 dark:text-white"
            }
          >
            Squad &amp; Audit Hub
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            <span>{hubData ? `${hubData.squads.length} open squads` : "Open squads"}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{hubData ? `${activeLiveAudits.length} live audits` : "Live audit radar"}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>Ratio target simulator</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {fullPageLink && (
            <Link
              to={fullPageLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Full View</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          )}
          <button
            type="button"
            data-testid="hub-refresh-button"
            onClick={() => void loadHubData(true)}
            disabled={isRefreshing || isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {errorMessage && !hubData && !isLoading && (
        <div
          data-testid="hub-error-banner"
          className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Unable to load Zone01 Squad &amp; Audit data
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                {errorMessage}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadHubData(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN — OPEN SQUADS */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/65 backdrop-blur-md p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Users
                className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0"
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Open Squads
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                ({filteredSquads.length})
              </span>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Setup teams looking for members
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 mb-4">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                data-testid="squad-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search project, captain, or member..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
              />
            </div>

            <select
              data-testid="squad-project-filter"
              aria-label="Filter squads by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="sm:w-52 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            >
              <option value="all">All Projects ({hubData?.squads.length ?? 0})</option>
              {projectOptions.map((opt) => (
                <option key={opt.name} value={opt.name}>
                  {opt.name} ({opt.count})
                </option>
              ))}
            </select>
          </div>

          {isLoading ? (
            <div data-testid="squads-loading" className="space-y-3 animate-pulse">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-24 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-100/70 dark:bg-slate-800/40"
                />
              ))}
            </div>
          ) : filteredSquads.length === 0 ? (
            <div
              data-testid="squads-empty"
              className="py-12 px-4 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800"
            >
              <Users
                className="w-8 h-8 text-slate-400 mx-auto mb-2.5"
                aria-hidden="true"
              />
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                No matching open squads
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                {searchQuery || projectFilter !== "all"
                  ? "Adjust your search or project filter to see other teams in setup."
                  : "No Zone01 groups are currently in setup status."}
              </p>
              {(searchQuery || projectFilter !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setProjectFilter("all");
                  }}
                  className="mt-3 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <div
              data-testid="open-squads-list"
              className="divide-y divide-slate-200/80 dark:divide-slate-800/80"
            >
              {filteredSquads.map((squad) => {
                const isCopied = copiedSquadId === squad.id;
                return (
                  <article
                    key={squad.id}
                    data-testid={`open-squad-card-${squad.id}`}
                    className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {squad.projectName}
                        </h4>
                        {squad.projectType && (
                          <>
                            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                              {squad.projectType}
                            </span>
                          </>
                        )}
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {formatRelativeTime(squad.createdAt, nowMs)}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>
                          {squad.captainLogin ? (
                            <>
                              Captain{" "}
                              <Link
                                to={`/profile/${encodeURIComponent(squad.captainLogin)}`}
                                className="font-semibold text-slate-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                              >
                                @{squad.captainLogin}
                              </Link>
                            </>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">
                              Captain unassigned
                            </span>
                          )}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {squad.members.length}{" "}
                          {squad.members.length === 1 ? "member" : "members"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {squad.members.map((member) => {
                          const isCaptain = Boolean(
                            squad.captainLogin &&
                              member.trim().toLowerCase() ===
                                squad.captainLogin.trim().toLowerCase()
                          );
                          return (
                            <Link
                              key={member}
                              to={`/profile/${encodeURIComponent(member)}`}
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-mono transition-colors ${
                                isCaptain
                                  ? "border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-medium"
                                  : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                              }`}
                            >
                              @{member}
                            </Link>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid={`message-captain-${squad.id}`}
                        disabled={!squad.captainLogin}
                        onClick={() => void handleMessageCaptain(squad)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                          !squad.captainLogin
                            ? "border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-500 cursor-not-allowed"
                            : isCopied
                            ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 cursor-pointer"
                            : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                        }`}
                      >
                        {!squad.captainLogin ? (
                          <span>No Captain</span>
                        ) : isCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copied @{squad.captainLogin}</span>
                          </>
                        ) : (
                          <>
                            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Message Captain</span>
                            <Copy className="w-3 h-3 opacity-60" aria-hidden="true" />
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN — RATIO SIMULATOR + LIVE AUDITS */}
        <div className="lg:col-span-5 space-y-6">
          {/* TOP CARD — AUDIT RATIO SIMULATOR */}
          <section
            data-testid="audit-ratio-simulator"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/65 backdrop-blur-md p-5"
          >
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Calculator
                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Audit Ratio Simulator
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Target {simulation.targetRatio.toFixed(2)}
              </span>
            </div>

            {isLoading ? (
              <div className="space-y-3 animate-pulse">
                <div className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/50" />
                <div className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800/50" />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-4 pb-3 border-b border-slate-200/80 dark:border-slate-800/80">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Current Ratio
                    </p>
                    <p
                      data-testid="current-audit-ratio"
                      className={`text-3xl font-bold font-mono tabular-nums tracking-tight ${getRatioToneClasses(
                        simulation.currentRatio
                      )}`}
                    >
                      {formatRatioValue(simulation.currentRatio)}
                    </p>
                  </div>

                  <div className="text-right space-y-1">
                    <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                      <span className="text-slate-400 dark:text-slate-500 mr-1.5">Up</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatXp(simulation.upXp)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                      <span className="text-slate-400 dark:text-slate-500 mr-1.5">Down</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatXp(simulation.downXp)}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <label
                      htmlFor="target-ratio-slider"
                      className="font-medium text-slate-700 dark:text-slate-200"
                    >
                      Target Ratio
                    </label>
                    <div className="flex items-center gap-1">
                      {TARGET_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTargetRatio(preset)}
                          className={`px-2 py-0.5 rounded border text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                            Math.abs(simulation.targetRatio - preset) < 0.001
                              ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold"
                              : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          {preset.toFixed(1)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <input
                    id="target-ratio-slider"
                    data-testid="target-ratio-slider"
                    type="range"
                    min={MIN_TARGET_RATIO}
                    max={MAX_TARGET_RATIO}
                    step={0.05}
                    value={simulation.targetRatio}
                    onChange={(e) =>
                      setTargetRatio(clampTargetRatio(Number(e.target.value)))
                    }
                    className="w-full accent-emerald-600 cursor-pointer"
                  />

                  <div className="flex justify-between text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums mt-0.5">
                    <span>1.00</span>
                    <span>1.25</span>
                    <span>1.50</span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      Up XP needed for {simulation.targetRatio.toFixed(2)}
                    </span>
                    <span
                      data-testid="needed-up-xp"
                      className={`text-sm font-bold font-mono tabular-nums ${
                        simulation.alreadyReached
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-slate-900 dark:text-white"
                      }`}
                    >
                      {simulation.alreadyReached
                        ? "Target reached"
                        : `+${formatXp(simulation.neededUpXp)}`}
                    </span>
                  </div>

                  {!simulation.alreadyReached && (
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>Exact XP required</span>
                      <span data-testid="needed-up-xp-exact">
                        +{formatExactXp(simulation.neededUpXp)}
                      </span>
                    </div>
                  )}

                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        simulation.alreadyReached
                          ? "bg-emerald-600 dark:bg-emerald-500"
                          : "bg-sky-600 dark:bg-sky-500"
                      }`}
                      style={{ width: `${simulation.progressPercent}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* BOTTOM CARD — LIVE AUDITS */}
          <section
            data-testid="live-audits-radar"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/65 backdrop-blur-md p-5"
          >
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Radar
                  className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Live Audits
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  ({activeLiveAudits.length})
                </span>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Active evaluations
              </span>
            </div>

            {isLoading ? (
              <div data-testid="audits-loading" className="space-y-2.5 animate-pulse">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-14 rounded-lg bg-slate-100/70 dark:bg-slate-800/40"
                  />
                ))}
              </div>
            ) : activeLiveAudits.length === 0 ? (
              <div
                data-testid="audits-empty"
                className="py-8 px-4 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800"
              >
                <Clock
                  className="w-7 h-7 text-slate-400 mx-auto mb-2"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  No active audits right now
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Pending peer evaluations will appear here as soon as they are assigned.
                </p>
              </div>
            ) : (
              <ul
                data-testid="live-audits-list"
                className="divide-y divide-slate-200/80 dark:divide-slate-800/80 max-h-[380px] overflow-y-auto pr-1"
              >
                {activeLiveAudits.map((audit) => {
                  const timeLeft = formatAuditTimeRemaining(audit.endAt, nowMs);
                  return (
                    <li
                      key={audit.id}
                      data-testid={`live-audit-row-${audit.id}`}
                      className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {audit.projectName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          <Link
                            to={`/profile/${encodeURIComponent(audit.auditorLogin)}`}
                            className="font-medium text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                          >
                            @{audit.auditorLogin}
                          </Link>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>team @{audit.captainLogin}</span>
                        </p>
                      </div>

                      <span
                        className={`text-xs font-mono font-medium tabular-nums whitespace-nowrap shrink-0 ${
                          timeLeft.isUrgent
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }`}
                      >
                        {timeLeft.label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
