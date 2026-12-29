export const NEXUS_SESSION_COOKIE_NAME = "nexus_session";

const SESSION_COOKIE_MAX_AGE_FALLBACK_SEC = 60 * 60 * 24;

const PROTECTED_EXACT_PATHS = new Set<string>([
  "/",
  "/hub",
  "/project",
  "/projects",
  "/squads",
  "/talents",
  "/piscine",
  "/piscines",
  "/spirit",
  "/spirit-arena",
  "/habitat",
]);

const PROTECTED_PREFIXES = [
  "/hub/",
  "/project/",
  "/projects/",
  "/squads/",
  "/talents/",
  "/piscine/",
  "/piscines/",
  "/spirit/",
  "/spirit-arena/",
  "/habitat/",
];

const STATIC_EXTENSION_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|json|xml|txt|webmanifest)$/i;

export interface SessionCookieOptions {
  httpOnly: true;
  sameSite: "Lax" | "None";
  path: "/";
  secure: boolean;
  partitioned?: boolean;
  maxAge: number;
}

export function cleanCookieToken(raw: string | null | undefined): string {
  if (!raw) return "";
  let value = String(raw).trim();
  if (!value) return "";

  try {
    value = decodeURIComponent(value).trim();
  } catch {
    // Keep trimmed value when input is not valid percent-encoding.
  }

  // Strip surrounding single or double quotes (including repeated wrappers).
  while (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }

  return value;
}

function decodeBase64Url(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + "=".repeat(padLen);
    return Buffer.from(padded, "base64").toString("utf8");
  } catch {
    return null;
  }
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const cleaned = cleanCookieToken(token);
  if (!cleaned) return null;
  const parts = cleaned.split(".");
  if (parts.length !== 3) return null;
  if (!parts[0] || !parts[1] || !parts[2]) return null;

  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return null;

  try {
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function decodeJwtExpSeconds(token: string): number | null {
  const payload = decodeJwtPayload(token);
  if (!payload) return null;
  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= 0) {
    return null;
  }
  return Math.floor(exp);
}

export function isJwtExpired(
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  const payload = decodeJwtPayload(token);
  if (!payload) return true;
  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= 0) {
    return true;
  }
  return exp <= nowSeconds;
}

export function getJwtRemainingMaxAgeSeconds(
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): number {
  const exp = decodeJwtExpSeconds(token);
  if (exp === null) return SESSION_COOKIE_MAX_AGE_FALLBACK_SEC;
  return Math.max(0, exp - nowSeconds);
}

export function isValidSessionCookieToken(
  token: string | null | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  const cleaned = cleanCookieToken(token);
  if (!cleaned) return false;
  const payload = decodeJwtPayload(cleaned);
  if (!payload) return false;
  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= nowSeconds) {
    return false;
  }
  return true;
}

function getHeaderValue(
  headers: Headers | Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(lower) ?? (headers as Headers).get(name) ?? "";
  }
  const rec = headers as Record<string, string | string[] | undefined>;
  const direct = rec[name] ?? rec[lower];
  if (Array.isArray(direct)) return direct[0] ?? "";
  return direct ?? "";
}

export function isHttpsRequest(
  headers: Headers | Record<string, string | string[] | undefined>,
  requestUrl?: string
): boolean {
  const forwardedProto = getHeaderValue(headers, "x-forwarded-proto")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;

  const forwarded = getHeaderValue(headers, "forwarded");
  if (forwarded) {
    const match = /proto\s*=\s*"?(https|http)"?/i.exec(forwarded);
    if (match?.[1]) {
      return match[1].toLowerCase() === "https";
    }
  }

  if (requestUrl) {
    try {
      const parsed = new URL(requestUrl);
      if (parsed.protocol === "https:") return true;
      if (parsed.protocol === "http:") return false;
    } catch {
      // Fall through to origin/host inspection.
    }
  }

  const origin = getHeaderValue(headers, "origin").trim().toLowerCase();
  if (origin.startsWith("https://")) return true;
  if (origin.startsWith("http://")) return false;

  const referer = getHeaderValue(headers, "referer").trim().toLowerCase();
  if (referer.startsWith("https://")) return true;
  if (referer.startsWith("http://")) return false;

  return false;
}

export function getSessionCookieOptionsForRequest(
  headers: Headers | Record<string, string | string[] | undefined>,
  maxAgeSeconds: number = SESSION_COOKIE_MAX_AGE_FALLBACK_SEC,
  requestUrl?: string
): SessionCookieOptions {
  const secure = process.env.NODE_ENV === "production" || isHttpsRequest(headers, requestUrl);
  return {
    httpOnly: true,
    sameSite: secure ? "None" : "Lax",
    path: "/",
    secure,
    partitioned: secure,
    maxAge: Math.max(0, Math.floor(maxAgeSeconds)),
  };
}

export function serializeSessionCookie(
  name: string,
  value: string,
  options: SessionCookieOptions
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    `SameSite=${options.sameSite}`,
  ];
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.partitioned && options.secure) parts.push("Partitioned");
  return parts.join("; ");
}

export function serializeClearSessionCookie(
  headers: Headers | Record<string, string | string[] | undefined>,
  requestUrl?: string,
  name: string = NEXUS_SESSION_COOKIE_NAME
): string {
  return serializeSessionCookie(
    name,
    "",
    getSessionCookieOptionsForRequest(headers, 0, requestUrl)
  );
}

export function parseCookieHeader(
  cookieHeader: string | null | undefined
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    cookies[key] = rawValue;
  }
  return cookies;
}

export function readSessionTokenFromCookieHeader(
  cookieHeader: string | null | undefined
): string {
  const cookies = parseCookieHeader(cookieHeader);
  return cleanCookieToken(cookies[NEXUS_SESSION_COOKIE_NAME]);
}

export function validateSafeNextPath(
  raw: string | null | undefined,
  fallback: string = "/hub"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const candidate = raw.trim();
  if (!candidate) return fallback;

  // Guard against percent-encoded slashes/backslashes/control chars.
  try {
    const decoded = decodeURIComponent(candidate);
    if (
      decoded.startsWith("//") ||
      decoded.includes("\\") ||
      /[\r\n\0]/.test(decoded) ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)
    ) {
      return fallback;
    }
  } catch {
    return fallback;
  }

  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    /[\r\n\0]/.test(candidate) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)
  ) {
    return fallback;
  }

  // Prevent redirect loops back to login, admin, or auth endpoints.
  if (candidate === "/login" || candidate.startsWith("/login?") || candidate.startsWith("/login/")) {
    return fallback;
  }
  if (candidate === "/admin" || candidate.startsWith("/admin?") || candidate.startsWith("/admin/")) {
    return fallback;
  }
  if (candidate.startsWith("/api/")) {
    return fallback;
  }

  return candidate;
}

export function isProtectedPagePath(pathname: string): boolean {
  if (!pathname) return false;
  const clean = (pathname.split("?")[0]?.split("#")[0] ?? "").toLowerCase();
  if (!clean.startsWith("/")) return false;

  // Explicit exclusions.
  if (
    clean === "/login" ||
    clean.startsWith("/login/") ||
    clean === "/auth/callback" ||
    clean.startsWith("/api/") ||
    clean.startsWith("/assets/") ||
    clean.startsWith("/@") ||
    clean.startsWith("/src/") ||
    clean.startsWith("/node_modules/") ||
    clean === "/favicon.ico" ||
    clean === "/robots.txt" ||
    clean === "/sitemap.xml" ||
    STATIC_EXTENSION_RE.test(clean)
  ) {
    return false;
  }

  if (PROTECTED_EXACT_PATHS.has(clean)) return true;
  if (PROTECTED_EXACT_PATHS.has(clean.replace(/\/+$/, "") || "/")) return true;
  return PROTECTED_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function isSameOriginAllowed(
  headers: Headers | Record<string, string | string[] | undefined>,
  requestUrl?: string,
  extraAllowedOriginCheck?: (origin: string) => boolean
): boolean {
  const origin = getHeaderValue(headers, "origin").trim();
  const referer = getHeaderValue(headers, "referer").trim();
  const source = origin || referer;

  // Non-browser / direct same-origin requests without Origin/Referer headers.
  if (!source) return true;

  let sourceUrl: URL;
  try {
    sourceUrl = new URL(source);
  } catch {
    return false;
  }

  const hostHeader = getHeaderValue(headers, "x-forwarded-host") || getHeaderValue(headers, "host");
  const expectedHosts = new Set<string>();
  if (hostHeader) {
    for (const part of hostHeader.split(",")) {
      const h = part.trim().toLowerCase();
      if (h) expectedHosts.add(h);
    }
  }
  const forwarded = getHeaderValue(headers, "forwarded");
  if (forwarded) {
    const match = /host\s*=\s*"?([^";,\s]+)"?/i.exec(forwarded);
    if (match?.[1]) {
      expectedHosts.add(match[1].trim().toLowerCase());
    }
  }
  if (requestUrl) {
    try {
      expectedHosts.add(new URL(requestUrl).host.toLowerCase());
    } catch {
      // ignore
    }
  }

  const sourceHost = sourceUrl.host.toLowerCase();
  if (expectedHosts.has(sourceHost)) return true;

  // Match explicitly configured app origins (handles reverse proxies rewriting Host without X-Forwarded-Host).
  if (extraAllowedOriginCheck && extraAllowedOriginCheck(sourceUrl.origin)) {
    return true;
  }

  const envOrigins = [
    process.env.APP_URL,
    process.env.SHARED_APP_URL,
    process.env.DOMAIN,
    process.env.VITE_DOMAIN,
    ...(process.env.ALLOWED_ORIGINS ?? "").split(","),
  ];
  for (const raw of envOrigins) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      if (new URL(trimmed).origin.toLowerCase() === sourceUrl.origin.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore invalid env URL
    }
  }

  // Permissive localhost/127.0.0.1 pairing for local dev and reverse proxies.
  const isLocal = (h: string) =>
    h === "localhost" || h.startsWith("localhost:") || h === "127.0.0.1" || h.startsWith("127.0.0.1:");
  if (isLocal(sourceHost)) {
    for (const expected of expectedHosts) {
      if (isLocal(expected)) return true;
    }
  }

  return false;
}
