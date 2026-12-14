import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FolderGit2,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import PeerAvatar from "@/components/notifications/PeerAvatar";
import {
  buildGiteaRepoUrl,
  computeAuditCountdown,
  formatExactLocalDateTime,
  formatProjectTypeLabel,
  type AuditDetailsClient,
  type AuditVisualState,
} from "@/lib/audit-details";

const MAP_SESSION_STORAGE_KEY = "nexus_map_session_token";

function getAuditAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const jwt = window.localStorage.getItem("jwt");
    if (jwt) {
      headers.Authorization = `Bearer ${jwt}`;
    }
    const mapSession = window.sessionStorage.getItem(MAP_SESSION_STORAGE_KEY);
    if (mapSession) {
      headers["X-Map-Session"] = mapSession;
    }
  } catch {
    // Ignore storage access failures
  }
  return headers;
}

function getStatusPresentation(state: AuditVisualState) {
  switch (state) {
    case "expiring_soon":
      return {
        label: "Expiring Soon",
        textClass: "text-amber-700 dark:text-amber-300",
        surfaceClass:
          "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/80",
        Icon: AlertTriangle,
      };
    case "expired":
      return {
        label: "Expired",
        textClass: "text-rose-700 dark:text-rose-300",
        surfaceClass:
          "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/80",
        Icon: ShieldAlert,
      };
    case "completed":
      return {
        label: "Completed",
        textClass: "text-cyan-700 dark:text-cyan-300",
        surfaceClass:
          "bg-cyan-50 dark:bg-cyan-950/50 border-cyan-200 dark:border-cyan-800/80",
        Icon: CheckCircle2,
      };
    case "active":
    default:
      return {
        label: "Active",
        textClass: "text-emerald-700 dark:text-emerald-300",
        surfaceClass:
          "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/80",
        Icon: CheckCircle2,
      };
  }
}

export default function AuditDetail() {
  const { auditId } = useParams<{ auditId: string }>();
  const navigate = useNavigate();

  const [audit, setAudit] = useState<AuditDetailsClient | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const copyTimerRef = useRef<number | null>(null);

  const fetchAuditDetails = useCallback(
    async (signal?: AbortSignal) => {
      const cleanId = (auditId ?? "").trim();
      if (!/^\d+$/.test(cleanId)) {
        setErrorMessage("Invalid audit identifier.");
        setAudit(null);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setErrorMessage(null);

      try {
        const res = await fetch(`/api/audits/${encodeURIComponent(cleanId)}`, {
          method: "GET",
          signal,
          credentials: "include",
          headers: getAuditAuthHeaders(),
        });

        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          audit?: AuditDetailsClient;
          error?: string;
        } | null;

        if (!res.ok || !data?.ok || !data.audit) {
          setAudit(null);
          setErrorMessage(
            data?.error ||
              (res.status === 404
                ? "This audit could not be found or is no longer assigned to your account."
                : "Unable to load audit details right now.")
          );
          return;
        }

        setAudit(data.audit);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setAudit(null);
        setErrorMessage("Network error while loading audit details.");
      } finally {
        setIsLoading(false);
      }
    },
    [auditId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchAuditDetails(controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchAuditDetails]);

  useEffect(() => {
    if (!audit || audit.status !== "pending" || !audit.endAt) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [audit]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = async () => {
    const code = audit?.auditCode?.trim();
    if (!code) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const input = document.createElement("textarea");
        input.value = code;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        document.body.removeChild(input);
      }
      setCopiedCode(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedCode(false);
      }, 2000);
      toast.success(`Audit code ${code} copied`);
    } catch {
      toast.error("Failed to copy audit code.");
    }
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/hub");
    }
  };

  if (isLoading) {
    return (
      <main className="max-w-[1040px] mx-auto px-4 md:px-6 py-8">
        <div className="mb-6">
          <div className="h-9 w-28 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
        </div>
        <div
          data-testid="audit-detail-loading"
          className="space-y-6 animate-pulse"
        >
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/50 p-6">
            <div className="h-7 w-64 rounded bg-slate-200 dark:bg-slate-800 mb-3" />
            <div className="h-4 w-44 rounded bg-slate-200 dark:bg-slate-800 mb-6" />
            <div className="h-24 w-full rounded-xl bg-slate-100 dark:bg-slate-800/70" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="h-44 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/50" />
            <div className="h-44 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/50" />
          </div>
        </div>
      </main>
    );
  }

  if (errorMessage || !audit) {
    return (
      <main className="max-w-[1040px] mx-auto px-4 md:px-6 py-8">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer mb-6"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back</span>
        </button>

        <section
          data-testid="audit-detail-error"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md p-8 text-center"
        >
          <ShieldAlert
            size={28}
            className="mx-auto mb-3 text-rose-600 dark:text-rose-400"
            aria-hidden="true"
          />
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Audit Unavailable
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-md mx-auto">
            {errorMessage || "Unable to display this audit."}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void fetchAuditDetails()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/hub")}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer"
            >
              <span>Return to Hub</span>
            </button>
          </div>
        </section>
      </main>
    );
  }

  const countdown = computeAuditCountdown(
    audit.endAt,
    audit.grade,
    audit.status,
    nowMs
  );
  const statusMeta = getStatusPresentation(countdown.state);
  const StatusIcon = statusMeta.Icon;
  const giteaUrl = buildGiteaRepoUrl(
    audit.captainLogin,
    audit.groupPath,
    audit.projectName
  );
  const projectTypeLabel = formatProjectTypeLabel(audit.projectType);
  const teamLeader =
    audit.members.find(
      (m) => m.login.toLowerCase() === audit.captainLogin.toLowerCase()
    ) ?? {
      login: audit.captainLogin,
      avatarUrl: audit.captainAvatar,
      accepted: true,
      isLeader: true,
    };

  return (
    <main
      data-testid="audit-detail-page"
      className="max-w-[1040px] mx-auto px-4 md:px-6 py-8 space-y-6"
    >
      {/* Top Navigation & Quick External Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          data-testid="audit-back-button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back</span>
        </button>

        <a
          href="https://learn.zone01oujda.ma"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
        >
          <span>Open on Zone01 Intra</span>
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>

      {/* 1. Top Header & Audit Code Card */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md p-6">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-6">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mb-2">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {projectTypeLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Audit #{audit.auditId}
              </span>
              <span aria-hidden="true">·</span>
              <span
                data-testid="audit-status-badge"
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-xs font-medium ${statusMeta.surfaceClass} ${statusMeta.textClass}`}
              >
                <StatusIcon size={12} aria-hidden="true" />
                <span>{statusMeta.label}</span>
              </span>
            </div>

            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight break-words">
              {audit.projectName}
            </h1>

            <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">
              Peer review assigned for team{" "}
              <span className="font-medium text-slate-900 dark:text-white">
                @{audit.captainLogin}
              </span>
              {audit.members.length > 1 && (
                <span> ({audit.members.length} members total)</span>
              )}
              .
            </p>
          </div>

          {/* Audit Code Box */}
          <div className="md:min-w-[270px] rounded-xl bg-slate-100/90 dark:bg-slate-950/65 p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
              <KeyRound size={13} aria-hidden="true" />
              <span>Zone01 Audit Code</span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span
                data-testid="audit-secret-code"
                className="font-mono tabular-nums text-2xl font-bold tracking-widest text-slate-900 dark:text-white select-all"
              >
                {audit.auditCode || "—"}
              </span>

              {audit.auditCode && (
                <button
                  type="button"
                  data-testid="copy-detail-code-button"
                  onClick={() => void handleCopyCode()}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    copiedCode
                      ? "border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                      : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                  }`}
                >
                  {copiedCode ? (
                    <>
                      <Check size={13} aria-hidden="true" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy size={13} aria-hidden="true" />
                      <span>Copy Code</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
              {audit.auditCode
                ? "Enter this code on Zone01 Intra to unlock the evaluation."
                : "Audit code is unavailable or has already been finalized."}
            </p>
          </div>
        </div>
      </section>

      {/* 2. Expiration & Countdown + 3. Project Details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {/* Audit Expiration & Live Countdown Card */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-4">
              <Clock
                size={16}
                className="text-cyan-600 dark:text-cyan-400"
                aria-hidden="true"
              />
              <h2>Audit Expiration & Countdown</h2>
            </div>

            <div className="mb-5">
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                Time Remaining
              </p>
              <p
                data-testid="audit-countdown-timer"
                className={`text-xl md:text-2xl font-mono font-bold tabular-nums ${
                  countdown.state === "expired"
                    ? "text-rose-600 dark:text-rose-400"
                    : countdown.state === "expiring_soon"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {countdown.label}
              </p>
            </div>
          </div>

          <dl className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Expires At</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 tabular-nums text-right">
                {formatExactLocalDateTime(audit.endAt)}
              </dd>
            </div>
            <div className="pt-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Assigned At</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100 tabular-nums text-right">
                {formatExactLocalDateTime(audit.createdAt)}
              </dd>
            </div>
          </dl>
        </section>

        {/* Project Details Card */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-4">
              <FolderGit2
                size={16}
                className="text-cyan-600 dark:text-cyan-400"
                aria-hidden="true"
              />
              <h2>Project Details</h2>
            </div>

            <dl className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm">
              <div className="pb-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-4">
                <dt className="text-slate-500 dark:text-slate-400">Project</dt>
                <dd className="font-semibold text-slate-900 dark:text-white sm:text-right">
                  {audit.projectName}
                </dd>
              </div>
              <div className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-4">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                  Curriculum Path
                </dt>
                <dd className="font-mono text-xs text-slate-700 dark:text-slate-300 break-all sm:text-right">
                  {audit.groupPath || "Unavailable"}
                </dd>
              </div>
              <div className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-4">
                <dt className="text-slate-500 dark:text-slate-400">
                  Group Created
                </dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 tabular-nums sm:text-right">
                  {formatExactLocalDateTime(audit.groupCreatedAt)}
                </dd>
              </div>
            </dl>
          </div>

          {giteaUrl && (
            <div className="pt-4 mt-2 border-t border-slate-200/80 dark:border-slate-800/80">
              <a
                href={giteaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-sm font-medium text-cyan-700 dark:text-cyan-400 hover:underline"
              >
                <FolderGit2 size={14} aria-hidden="true" />
                <span>View Gitea Repository</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>
          )}
        </section>
      </div>

      {/* 4. Team & Members Section */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Users
              size={16}
              className="text-cyan-600 dark:text-cyan-400"
              aria-hidden="true"
            />
            <h2>Team & Members</h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {audit.members.length}{" "}
            {audit.members.length === 1 ? "member" : "members"}
          </span>
        </div>

        {/* Highlighted Team Leader */}
        <div className="pb-4 mb-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <PeerAvatar
              login={teamLeader.login}
              avatarUrl={teamLeader.avatarUrl ?? audit.captainAvatar}
              size="lg"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  @{teamLeader.login}
                </p>
              </div>
              <p className="text-xs text-cyan-700 dark:text-cyan-400 font-medium mt-0.5">
                Team Leader
              </p>
            </div>
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Primary Contact
          </span>
        </div>

        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
          All Team Members
        </p>

        {/* Full Team Member List */}
        {audit.members.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No member records reported by Intra yet.
          </p>
        ) : (
          <ul
            data-testid="audit-members-list"
            className="divide-y divide-slate-200/70 dark:divide-slate-800/70"
          >
            {audit.members.map((member) => {
              const isLeader =
                Boolean(member.isLeader) ||
                member.login.toLowerCase() === audit.captainLogin.toLowerCase();
              const isAccepted = member.accepted !== false;

              return (
                <li
                  key={member.login}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <PeerAvatar
                      login={member.login}
                      avatarUrl={member.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        @{member.login}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {isLeader ? "Team Leader" : "Team Member"}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                      isAccepted
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    <CalendarClock size={12} aria-hidden="true" />
                    <span>{isAccepted ? "Accepted" : "Pending"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
