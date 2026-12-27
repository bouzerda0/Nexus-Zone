import { useEffect } from "react";
import { useLocation } from "react-router";

const SETTLE_MS = 400;
const HEARTBEAT_MS = 2 * 60_000;

let referrerSent = false;

function send(path: string, heartbeat: boolean): void {
  const referrer = !heartbeat && !referrerSent ? document.referrer : null;
  if (!heartbeat) referrerSent = true;
  void fetch("/api/visits", {
    method: "POST",
    credentials: "include",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, referrer, heartbeat }),
  }).catch(() => {});
}

/** Reports page views; the delay drops redirects and StrictMode's double effect. */
export function usePageTracking(): void {
  const { pathname } = useLocation();

  useEffect(() => {
    if (pathname.startsWith("/admin")) return;
    const view = window.setTimeout(() => send(pathname, false), SETTLE_MS);
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === "visible") send(pathname, true);
    }, HEARTBEAT_MS);
    return () => {
      window.clearTimeout(view);
      window.clearInterval(heartbeat);
    };
  }, [pathname]);
}
