export type BrowserNotificationPermission = NotificationPermission | "unsupported";

export const NOTIFICATION_PROMPT_STORAGE_KEY = "nexus-notification-prompt-dismissed-v1";
export const NOTIFICATION_PERMISSION_EVENT = "nexus:notification-permission-changed";

export interface BrowserNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export type NotificationPromptMode = "hidden" | "ask" | "blocked_iframe" | "blocked_browser";

export function shouldShowNotificationPrompt(params: {
  supported: boolean;
  permission: BrowserNotificationPermission;
  dismissed: boolean;
}): boolean {
  return params.supported && params.permission === "default" && !params.dismissed;
}

export function getNotificationPromptMode(params: {
  supported: boolean;
  permission: BrowserNotificationPermission;
  dismissed: boolean;
  insideIframe: boolean;
}): NotificationPromptMode {
  if (params.dismissed || params.permission === "granted") {
    return "hidden";
  }
  if (!params.supported) {
    return params.insideIframe ? "blocked_iframe" : "hidden";
  }
  if (params.permission === "default") {
    return "ask";
  }
  return params.insideIframe ? "blocked_iframe" : "blocked_browser";
}

export function sanitizeNotificationPath(rawLink: string | null | undefined): string {
  if (!rawLink || typeof rawLink !== "string") return "/hub";
  const trimmed = rawLink.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "/hub";
  }
  return trimmed;
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function readBrowserNotificationPermission(): BrowserNotificationPermission {
  if (!isBrowserNotificationSupported()) {
    return "unsupported";
  }
  return window.Notification.permission;
}

export function isNotificationPromptDismissed(): boolean {
  try {
    return window.localStorage.getItem(NOTIFICATION_PROMPT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markNotificationPromptDismissed(): void {
  try {
    window.localStorage.setItem(NOTIFICATION_PROMPT_STORAGE_KEY, "1");
  } catch {
    // Ignore storage access errors (private mode / blocked storage)
  }
}

export function emitNotificationPermissionChange(
  permission: BrowserNotificationPermission
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<BrowserNotificationPermission>(NOTIFICATION_PERMISSION_EVENT, {
      detail: permission,
    })
  );
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isBrowserNotificationSupported()) {
    return "unsupported";
  }
  try {
    const nextPermission = await window.Notification.requestPermission();
    markNotificationPromptDismissed();
    emitNotificationPermissionChange(nextPermission);
    return nextPermission;
  } catch {
    return readBrowserNotificationPermission();
  }
}

export async function showBrowserNotification(
  payload: BrowserNotificationPayload
): Promise<boolean> {
  if (readBrowserNotificationPermission() !== "granted") {
    return false;
  }

  const safeUrl = sanitizeNotificationPath(payload.url);
  const options: NotificationOptions = {
    body: payload.body,
    tag: payload.tag,
    icon: "/vite.svg",
    badge: "/vite.svg",
    data: { url: safeUrl },
  };

  // Prefer Service Worker notifications (works across desktop & mobile and triggers sw.js notificationclick).
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && typeof registration.showNotification === "function") {
        await registration.showNotification(payload.title, options);
        return true;
      }
    } catch {
      // Fall back to direct Notification constructor below
    }
  }

  try {
    const notification = new window.Notification(payload.title, options);
    notification.onclick = () => {
      try {
        window.focus();
        if (window.location.pathname + window.location.search !== safeUrl) {
          window.location.assign(safeUrl);
        }
      } catch {
        // Ignore navigation failures
      }
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}
