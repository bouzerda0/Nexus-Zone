import { useEffect, useState } from "react";
import { BellRing, ExternalLink, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import {
  NOTIFICATION_PERMISSION_EVENT,
  getNotificationPromptMode,
  isBrowserNotificationSupported,
  isNotificationPromptDismissed,
  markNotificationPromptDismissed,
  readBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showBrowserNotification,
  type BrowserNotificationPermission,
  type NotificationPromptMode,
} from "@/lib/browser-notifications";

const PROMPT_DELAY_MS = 150;

function isInsideIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export default function NotificationPermissionPrompt() {
  const [mode, setMode] = useState<NotificationPromptMode>("hidden");
  const [isRequesting, setIsRequesting] = useState(false);

  useEffect(() => {
    const computeMode = () =>
      getNotificationPromptMode({
        supported: isBrowserNotificationSupported(),
        permission: readBrowserNotificationPermission(),
        dismissed: isNotificationPromptDismissed(),
        insideIframe: isInsideIframe(),
      });

    if (computeMode() === "hidden") return;

    const timer = window.setTimeout(() => {
      setMode(computeMode());
    }, PROMPT_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handlePermissionChange = (event: Event) => {
      const nextPerm = (event as CustomEvent<BrowserNotificationPermission>).detail;
      if (nextPerm === "granted") {
        setMode("hidden");
      } else if (nextPerm === "denied") {
        setMode(isInsideIframe() ? "blocked_iframe" : "blocked_browser");
      }
    };

    window.addEventListener(NOTIFICATION_PERMISSION_EVENT, handlePermissionChange);
    return () => {
      window.removeEventListener(NOTIFICATION_PERMISSION_EVENT, handlePermissionChange);
    };
  }, []);

  const handleDismiss = () => {
    markNotificationPromptDismissed();
    setMode("hidden");
  };

  const handleAllow = async () => {
    if (isRequesting) return;
    setIsRequesting(true);
    try {
      const nextPermission = await requestBrowserNotificationPermission();
      if (nextPermission === "granted") {
        setMode("hidden");
        await showBrowserNotification({
          title: "Nexus notifications enabled",
          body: "You'll get alerts for new audits and announcements even in another tab.",
          tag: "nexus-notifications-enabled",
          url: "/hub",
        });
      } else if (nextPermission === "denied") {
        setMode(isInsideIframe() ? "blocked_iframe" : "blocked_browser");
      } else {
        setMode("hidden");
      }
    } finally {
      setIsRequesting(false);
    }
  };

  const isBlocked = mode === "blocked_iframe" || mode === "blocked_browser";

  return (
    <AnimatePresence>
      {mode !== "hidden" && (
        <motion.aside
          role="region"
          aria-label="Enable browser notifications"
          data-testid="notification-permission-prompt"
          initial={{ opacity: 0, y: -14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.98 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className="fixed top-3 left-3 right-3 sm:top-20 sm:left-auto sm:right-5 sm:w-[360px] z-[60] rounded-2xl border border-slate-200/90 dark:border-white/15 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl shadow-slate-900/20 dark:shadow-black/60 p-4 motion-reduce:transition-none"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/10 dark:bg-cyan-400/15 border border-cyan-500/20 dark:border-cyan-400/25 flex items-center justify-center shrink-0">
              <BellRing
                className="w-[18px] h-[18px] text-cyan-600 dark:text-cyan-400"
                aria-hidden="true"
              />
            </div>

            <div className="min-w-0 flex-1 pr-5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                {isBlocked
                  ? "Notifications are blocked"
                  : "Enable browser notifications"}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                {mode === "blocked_iframe"
                  ? "This preview window blocks browser popups. Open Nexus in a new tab to enable alerts."
                  : mode === "blocked_browser"
                  ? "Allow notifications in your browser settings to get alerts in other tabs."
                  : "Get audit and announcement alerts even when you're in another tab."}
              </p>

              <div className="flex items-center gap-2 mt-3">
                {isBlocked ? (
                  <>
                    {mode === "blocked_iframe" && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 justify-center h-8 px-3 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-sm transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        Open in tab
                      </a>
                    )}
                    <button
                      type="button"
                      data-testid="notification-prompt-dismiss"
                      onClick={handleDismiss}
                      className="inline-flex items-center justify-center h-8 px-3.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                    >
                      Got it
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      data-testid="notification-prompt-allow"
                      onClick={() => void handleAllow()}
                      disabled={isRequesting}
                      className="inline-flex items-center justify-center h-8 px-3.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {isRequesting ? "Requesting..." : "Allow"}
                    </button>
                    <button
                      type="button"
                      data-testid="notification-prompt-dismiss"
                      onClick={handleDismiss}
                      disabled={isRequesting}
                      className="inline-flex items-center justify-center h-8 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      Not now
                    </button>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss notification prompt"
              className="absolute top-3 right-3 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
