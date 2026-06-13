import type { CookieOptions } from "hono/utils/cookie";

/**
 * Detect localhost dev environment.
 * Checks x-forwarded-proto FIRST — if the request arrived over HTTPS via a
 * reverse proxy (nginx, Caddy, Railway, Render…) the host header will still
 * read "localhost:PORT", so we must look at the forwarded protocol instead.
 */
function isLocalhost(headers: Headers): boolean {
  const proto = headers.get("x-forwarded-proto");
  if (proto === "https") return false;   // definitely production behind a proxy
  if (proto === "http")  return true;    // dev proxy or plain HTTP

  // No forwarded header → direct connection, trust the host
  const host = headers.get("host") || "";
  return host.startsWith("localhost:") || host.startsWith("127.0.0.1:");
}

export function getSessionCookieOptions(headers: Headers): CookieOptions {
  const localhost = isLocalhost(headers);

  return {
    httpOnly: true,
    path: "/",
    // SameSite=None is required for cross-origin cookie delivery (prod).
    // Lax is fine for same-origin localhost dev.
    // SameSite=None MUST be paired with Secure=true (browsers enforce this).
    sameSite: localhost ? "Lax" : "None",
    secure: !localhost,
  };
}