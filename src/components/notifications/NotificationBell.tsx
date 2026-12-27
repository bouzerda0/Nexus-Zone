import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useNavigate } from "react-router";
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Copy,
  RefreshCw,
  AlertTriangle,
  ClipboardCheck,
  Megaphone,
} from "lucide-react";
import { toast } from "sonner";
import PeerAvatar from "./PeerAvatar";
import {
  formatShortDeadline,
  type AuditNotificationMetadataClient,
} from "@/lib/audit-details";
import {
  NOTIFICATION_PERMISSION_EVENT,
  readBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  sanitizeNotificationPath,
  showBrowserNotification,
  type BrowserNotificationPermission,
} from "@/lib/browser-notifications";

interface NotificationItem {
  id: number;
  userId: number;
  login: string | null;
  type: string;
  title: string;
  message: string;
  link: string | null;
  externalId: string | null;
  metadata?: AuditNotificationMetadataClient | null;
  isRead: boolean;
  createdAt: string;
}

interface NotificationsListResponse {
  ok?: boolean;
  notifications?: NotificationItem[];
  unreadCount?: number;
  tokenStale?: boolean;
  hasIntraToken?: boolean;
}

interface SyncAuditsResponse extends NotificationsListResponse {
  newlyCreated?: number;
  syncError?: string;
}

const POLL_INTERVAL_MS = 60_000;
const FOCUS_REFRESH_COOLDOWN_MS = 5_000;

function getNotificationAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const jwt = window.localStorage.getItem("jwt");
    if (jwt) {
      headers.Authorization = `Bearer ${jwt}`;
    }
  } catch {
    // Ignore storage access failures
  }
  return headers;
}

function hasAnyAuthCredential(): boolean {
  try {
    return Boolean(window.localStorage.getItem("jwt"));
  } catch {
    return false;
  }
}

function formatRelativeTime(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return "just now";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

function sanitizeInternalLink(rawLink: string | null | undefined): string | null {
  if (!rawLink || typeof rawLink !== "string") return null;
  const trimmed = rawLink.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

function resolveItemTargetLink(item: NotificationItem): string | null {
  if (item.type === "audit_assigned") {
    const metaAuditId = item.metadata?.auditId;
    if (typeof metaAuditId === "number" && Number.isSafeInteger(metaAuditId) && metaAuditId > 0) {
      return `/audits/${metaAuditId}`;
    }
    if (item.externalId?.startsWith("audit-")) {
      const parsedId = item.externalId.slice("audit-".length).trim();
      if (/^\d+$/.test(parsedId)) {
        return `/audits/${parsedId}`;
      }
    }
  }
  return sanitizeInternalLink(item.link);
}

export default function NotificationBell() {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [tokenStale, setTokenStale] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [permission, setPermission] = useState<BrowserNotificationPermission>(
    () => readBrowserNotificationPermission()
  );
  const [copiedNotifId, setCopiedNotifId] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const hasInitializedRef = useRef(false);
  const lastFetchAtRef = useRef(0);
  const copyResetTimerRef = useRef<number | null>(null);

  const notifyNewAuditItems = useCallback((items: NotificationItem[]) => {
    if (!hasInitializedRef.current) {
      for (const item of items) {
        seenIdsRef.current.add(item.id);
      }
      hasInitializedRef.current = true;
      return;
    }

    const newlyArrived = items.filter((item) => !seenIdsRef.current.has(item.id));
    for (const item of items) {
      seenIdsRef.current.add(item.id);
    }

    for (const item of newlyArrived) {
      if (item.isRead || (item.type !== "audit_assigned" && item.type !== "announcement")) continue;
      toast.info(item.title, {
        description: item.message,
      });
      const targetUrl = sanitizeNotificationPath(resolveItemTargetLink(item));
      void showBrowserNotification({
        title: item.title,
        body: item.message,
        tag: item.externalId || `nexus-notif-${item.id}`,
        url: targetUrl,
      });
    }
  }, []);

  const fetchNotifications = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!hasAnyAuthCredential()) return;

      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      lastFetchAtRef.current = Date.now();

      if (!options?.silent && !hasInitializedRef.current) {
        setIsLoading(true);
      }

      try {
        const res = await fetch("/api/notifications", {
          method: "GET",
          signal: controller.signal,
          credentials: "include",
          headers: getNotificationAuthHeaders(),
        });

        if (!res.ok) {
          return;
        }

        const data = (await res.json()) as NotificationsListResponse;
        const list = Array.isArray(data.notifications) ? data.notifications : [];
        const count =
          typeof data.unreadCount === "number"
            ? data.unreadCount
            : list.filter((n) => !n.isRead).length;

        setNotifications(list);
        setUnreadCount(count);
        setTokenStale(Boolean(data.tokenStale));
        notifyNewAuditItems(list);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      } finally {
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null;
        }
        setIsLoading(false);
      }
    },
    [notifyNewAuditItems]
  );

  useEffect(() => {
    const handlePermissionChange = (event: Event) => {
      const nextPerm = (event as CustomEvent<BrowserNotificationPermission>).detail;
      if (nextPerm) {
        setPermission(nextPerm);
      }
    };

    window.addEventListener(NOTIFICATION_PERMISSION_EVENT, handlePermissionChange);
    return () => {
      window.removeEventListener(NOTIFICATION_PERMISSION_EVENT, handlePermissionChange);
    };
  }, []);

  useEffect(() => {
    let intervalId: number | null = null;

    const shouldPollInBackground = () => readBrowserNotificationPermission() === "granted";

    const startInterval = () => {
      if (intervalId !== null) return;
      intervalId = window.setInterval(() => {
        if (document.visibilityState === "visible" || shouldPollInBackground()) {
          void fetchNotifications({ silent: true });
        }
      }, POLL_INTERVAL_MS);
    };

    const stopInterval = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const refreshIfStale = () => {
      if (Date.now() - lastFetchAtRef.current >= FOCUS_REFRESH_COOLDOWN_MS) {
        void fetchNotifications({ silent: true });
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshIfStale();
        startInterval();
      } else if (shouldPollInBackground()) {
        startInterval();
      } else {
        stopInterval();
      }
    };

    const handleFocus = () => {
      if (document.visibilityState === "visible") {
        refreshIfStale();
      }
    };

    if (document.visibilityState === "visible") {
      void fetchNotifications();
      startInterval();
    } else if (shouldPollInBackground()) {
      startInterval();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);
    return () => {
      stopInterval();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
      activeAbortRef.current?.abort();
    };
  }, [fetchNotifications, permission]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen]);

  const handleSyncNow = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await fetch("/api/notifications/sync-audits", {
        method: "POST",
        credentials: "include",
        headers: getNotificationAuthHeaders(),
      });
      if (!res.ok) {
        toast.error("Unable to sync audits right now.");
        return;
      }
      const data = (await res.json()) as SyncAuditsResponse;
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      const count =
        typeof data.unreadCount === "number"
          ? data.unreadCount
          : list.filter((n) => !n.isRead).length;

      setNotifications(list);
      setUnreadCount(count);
      setTokenStale(Boolean(data.tokenStale));
      notifyNewAuditItems(list);

      if (data.tokenStale) {
        toast.warning("Your Intra session expired. Sign in again to refresh audits.");
      } else if ((data.newlyCreated ?? 0) === 0) {
        toast.success("Audits are up to date.");
      }
    } catch {
      toast.error("Network error while checking Intra audits.");
    } finally {
      setIsSyncing(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (isMarkingAll || unreadCount === 0) return;
    setIsMarkingAll(true);
    const prevNotifications = notifications;
    const prevUnread = unreadCount;

    setNotifications((curr) => curr.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);

    try {
      const res = await fetch("/api/notifications/read-all", {
        method: "POST",
        credentials: "include",
        headers: getNotificationAuthHeaders(),
      });
      if (!res.ok) {
        setNotifications(prevNotifications);
        setUnreadCount(prevUnread);
        toast.error("Failed to mark notifications as read.");
      }
    } catch {
      setNotifications(prevNotifications);
      setUnreadCount(prevUnread);
      toast.error("Network error updating notifications.");
    } finally {
      setIsMarkingAll(false);
    }
  };

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const handleCopyAuditCode = async (
    event: ReactMouseEvent<HTMLButtonElement>,
    notificationId: number,
    code: string
  ) => {
    event.stopPropagation();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const tempInput = document.createElement("textarea");
        tempInput.value = code;
        tempInput.setAttribute("readonly", "");
        tempInput.style.position = "fixed";
        tempInput.style.opacity = "0";
        document.body.appendChild(tempInput);
        tempInput.select();
        document.execCommand("copy");
        document.body.removeChild(tempInput);
      }
      setCopiedNotifId(notificationId);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setCopiedNotifId((curr) => (curr === notificationId ? null : curr));
      }, 2000);
      toast.success(`Audit code ${code} copied`);
    } catch {
      toast.error("Unable to copy code to clipboard.");
    }
  };

  const handleNotificationClick = async (item: NotificationItem) => {
    if (!item.isRead) {
      setNotifications((curr) =>
        curr.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((curr) => Math.max(0, curr - 1));

      try {
        const res = await fetch(`/api/notifications/${item.id}/read`, {
          method: "PATCH",
          credentials: "include",
          headers: getNotificationAuthHeaders(),
        });
        if (res.ok) {
          const data = (await res.json()) as { unreadCount?: number };
          if (typeof data.unreadCount === "number") {
            setUnreadCount(data.unreadCount);
          }
        }
      } catch {
        // Optimistic update remains smooth; next poll reconciles
      }
    }

    const targetLink = resolveItemTargetLink(item);

    setIsOpen(false);
    if (targetLink) {
      navigate(targetLink);
    }
  };

  const handleEnableDesktopAlerts = async () => {
    const nextPerm = await requestBrowserNotificationPermission();
    setPermission(nextPerm);
    if (nextPerm === "granted") {
      toast.success("Desktop audit alerts enabled.");
      void showBrowserNotification({
        title: "Nexus notifications enabled",
        body: "You'll get alerts for new audits and announcements even in another tab.",
        tag: "nexus-notifications-enabled",
        url: "/hub",
      });
    } else if (nextPerm === "denied") {
      toast.info("Desktop notifications were blocked in browser settings.");
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="notification-bell-button"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-full border transition-colors cursor-pointer bg-slate-100/80 hover:bg-slate-200/80 dark:bg-slate-800/70 dark:hover:bg-slate-700/70 border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200"
      >
        <Bell size={16} className="md:w-[17px] md:h-[17px]" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -top-1 -right-1 flex min-w-[18px] h-[18px] px-1 items-center justify-center rounded-full bg-cyan-600 dark:bg-cyan-500 text-[10px] font-bold text-white tabular-nums ring-2 ring-background"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Audit notifications"
          data-testid="notification-popover"
          className="fixed md:absolute top-16 md:top-full left-4 md:left-auto right-4 md:right-0 md:mt-2 w-auto md:w-[410px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-none">
                Notifications
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="sync-audits-button"
                onClick={handleSyncNow}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw
                  size={12}
                  className={isSyncing ? "animate-spin" : ""}
                  aria-hidden="true"
                />
                <span>{isSyncing ? "Syncing" : "Sync Now"}</span>
              </button>

              {unreadCount > 0 && (
                <button
                  type="button"
                  data-testid="mark-all-read-button"
                  onClick={handleMarkAllRead}
                  disabled={isMarkingAll}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/50 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <CheckCheck size={13} aria-hidden="true" />
                  <span>Mark all read</span>
                </button>
              )}
            </div>
          </div>

          {permission === "default" && (
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <BellRing
                  size={14}
                  className="text-cyan-600 dark:text-cyan-400 shrink-0"
                  aria-hidden="true"
                />
                <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  Browser audit alerts
                </span>
              </div>
              <button
                type="button"
                data-testid="enable-desktop-alerts-button"
                onClick={handleEnableDesktopAlerts}
                className="shrink-0 text-xs font-semibold text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                Enable Desktop Alerts
              </button>
            </div>
          )}

          {tokenStale && (
            <div
              data-testid="intra-token-stale-banner"
              className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/50 flex items-start gap-2"
            >
              <AlertTriangle
                size={14}
                className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-xs text-amber-800 dark:text-amber-200 leading-snug">
                Intra session expired. Sign in again to keep syncing new peer audits.
              </p>
            </div>
          )}

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {isLoading && notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Checking Intra notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell
                  size={20}
                  className="mx-auto mb-2 text-slate-400 dark:text-slate-500"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  No audit notifications yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  New Zone01 peer audits will appear here automatically.
                </p>
              </div>
            ) : (
              notifications.map((item) => {
                const isAudit = item.type === "audit_assigned";
                const meta = item.metadata ?? null;
                const auditCode =
                  typeof meta?.auditCode === "string" && meta.auditCode.trim()
                    ? meta.auditCode.trim()
                    : null;
                const captainLogin = meta?.captainLogin?.trim() || "team";
                const projectName = meta?.projectName?.trim() || item.title;
                const memberCount = Array.isArray(meta?.members)
                  ? meta.members.length
                  : 0;
                const deadlineLabel = formatShortDeadline(meta?.endAt);
                const isCopied = copiedNotifId === item.id;

                if (isAudit) {
                  return (
                    <div
                      key={item.id}
                      className={`px-4 py-3 flex items-start justify-between gap-2.5 transition-colors ${
                        item.isRead
                          ? "bg-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                          : "bg-cyan-50/60 dark:bg-cyan-950/20 hover:bg-cyan-50 dark:hover:bg-cyan-950/35"
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`notification-item-${item.id}`}
                        onClick={() => void handleNotificationClick(item)}
                        className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer"
                      >
                        <div className="relative shrink-0 mt-0.5">
                          <PeerAvatar
                            login={captainLogin}
                            avatarUrl={meta?.captainAvatar ?? null}
                            size="md"
                          />
                          {!item.isRead && (
                            <span
                              aria-label="Unread"
                              className="absolute -top-0.5 -right-0.5 block w-2.5 h-2.5 rounded-full bg-cyan-600 dark:bg-cyan-400 ring-2 ring-white dark:ring-slate-900"
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-sm leading-snug truncate ${
                              item.isRead
                                ? "font-medium text-slate-700 dark:text-slate-200"
                                : "font-semibold text-slate-900 dark:text-white"
                            }`}
                          >
                            {projectName}
                          </p>

                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                            <span>@{captainLogin}</span>
                            {memberCount > 1 && (
                              <span> · {memberCount} members</span>
                            )}
                            {deadlineLabel && (
                              <span
                                className={
                                  deadlineLabel === "Expired"
                                    ? "text-rose-600 dark:text-rose-400"
                                    : ""
                                }
                              >
                                {" · "}
                                {deadlineLabel}
                              </span>
                            )}
                          </p>

                          <p className="text-[11px] text-cyan-700 dark:text-cyan-400 mt-1">
                            Peer Audit · View details
                          </p>
                        </div>
                      </button>

                      {auditCode ? (
                        <button
                          type="button"
                          data-testid={`copy-audit-code-${item.id}`}
                          aria-label={`Copy audit code ${auditCode}`}
                          title={`Click to copy audit code ${auditCode}`}
                          onClick={(e) => void handleCopyAuditCode(e, item.id, auditCode)}
                          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono font-semibold tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                            isCopied
                              ? "border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300"
                              : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700"
                          }`}
                        >
                          <span>{isCopied ? "Copied!" : auditCode}</span>
                          {isCopied ? (
                            <Check size={12} aria-hidden="true" />
                          ) : (
                            <Copy size={12} className="text-slate-400 dark:text-slate-400" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums pt-0.5">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      )}
                    </div>
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`notification-item-${item.id}`}
                    onClick={() => void handleNotificationClick(item)}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                      item.isRead
                        ? "bg-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        : "bg-cyan-50/60 dark:bg-cyan-950/20 hover:bg-cyan-50 dark:hover:bg-cyan-950/35"
                    }`}
                  >
                    <div className="mt-1 shrink-0">
                      {!item.isRead ? (
                        <span
                          aria-label="Unread"
                          className="block w-2 h-2 rounded-full bg-cyan-600 dark:bg-cyan-400"
                        />
                      ) : item.type === "announcement" ? (
                        <Megaphone
                          size={14}
                          className="text-slate-400 dark:text-slate-500"
                          aria-hidden="true"
                        />
                      ) : (
                        <ClipboardCheck
                          size={14}
                          className="text-slate-400 dark:text-slate-500"
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p
                          className={`text-sm leading-snug truncate ${
                            item.isRead
                              ? "font-medium text-slate-700 dark:text-slate-300"
                              : "font-semibold text-slate-900 dark:text-white"
                          }`}
                        >
                          {item.title}
                        </p>
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap tabular-nums">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                        {item.message}
                      </p>

                      <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                        {item.type === "announcement"
                          ? "Discord Announcement · Open Hub"
                          : item.type === "SQUAD_APPLY"
                          ? "Squad Request"
                          : "System Update"}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
