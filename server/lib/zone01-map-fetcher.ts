import { Agent, ProxyAgent, fetch as undiciFetch } from "undici";
import {
  extractClustersFromRscText,
  parseZone01MapPayload,
} from "../../src/lib/parseZone01MapPayload.js";
import type { BuildingNumber, SeatPresence } from "../../contracts/nexus-map.js";

export const ZONE01_PROFILE_BASE_URL = "https://profile.zone01oujda.ma";
export const ZONE01_MAP_URL = `${ZONE01_PROFILE_BASE_URL}/map`;
export const ZONE01_LOGIN_URL = `${ZONE01_PROFILE_BASE_URL}/login`;
export const DEFAULT_ZONE01_NEXT_ACTION = "7faf1d4d7905fd4eb07018460e5c94cddfd38d3846";
export const DEFAULT_ZONE01_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BROWSER_TLS_CIPHERS = [
  "TLS_AES_128_GCM_SHA256",
  "TLS_AES_256_GCM_SHA384",
  "TLS_CHACHA20_POLY1305_SHA256",
  "ECDHE-ECDSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES128-GCM-SHA256",
  "ECDHE-ECDSA-AES256-GCM-SHA384",
  "ECDHE-RSA-AES256-GCM-SHA384",
  "ECDHE-ECDSA-CHACHA20-POLY1305",
  "ECDHE-RSA-CHACHA20-POLY1305",
].join(":");

const BROWSER_TLS_OPTIONS = {
  minVersion: "TLSv1.2" as const,
  ciphers: BROWSER_TLS_CIPHERS,
  ecdhCurve: "X25519:P-256:P-384",
};

const nativeGlobalFetch = globalThis.fetch;
let directBrowserAgent: Agent | null = null;
const proxyAgentCache = new Map<string, ProxyAgent>();

function getDirectBrowserAgent(): Agent {
  if (!directBrowserAgent) {
    directBrowserAgent = new Agent({
      allowH2: true,
      connect: BROWSER_TLS_OPTIONS,
    });
  }
  return directBrowserAgent;
}

export function buildBrowserHeaders(options: {
  userAgent?: string;
  mode?: "navigate" | "cors";
  dest?: "document" | "empty" | "script";
  site?: "none" | "same-origin";
  referer?: string;
  includeOrigin?: boolean;
  extra?: Record<string, string>;
}): Record<string, string> {
  const userAgent = options.userAgent?.trim() || DEFAULT_ZONE01_USER_AGENT;
  const headers: Record<string, string> = {
    "user-agent": userAgent,
    "accept-language": "en-US,en;q=0.9",
    "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Linux"',
    "sec-fetch-site": options.site ?? "same-origin",
    "sec-fetch-mode": options.mode ?? "cors",
    "sec-fetch-dest": options.dest ?? "empty",
    priority: "u=1, i",
  };
  if (options.includeOrigin) {
    headers.origin = ZONE01_PROFILE_BASE_URL;
  }
  if (options.referer) {
    headers.referer = options.referer;
  }
  if (options.extra) {
    Object.assign(headers, options.extra);
  }
  return headers;
}

export class Zone01AuthError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "Zone01AuthError";
    this.status = status;
  }
}

export class CloudflareChallengeError extends Error {
  status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.name = "CloudflareChallengeError";
    this.status = status;
  }
}

export interface Zone01FetchConfig {
  zone01Cookie: string;
  zone01NextAction?: string;
  zone01UserAgent?: string;
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
  bearerToken?: string;
}

export function createZone01Fetch(options?: {
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
}): typeof fetch {
  if (options?.fetchImpl) {
    return options.fetchImpl;
  }

  const resolvedProxyUrl =
    options?.proxyUrl?.trim() || process.env.ZONE01_PROXY_URL?.trim() || "";
  if (!resolvedProxyUrl) {
    if (globalThis.fetch !== nativeGlobalFetch) {
      return globalThis.fetch;
    }
    const agent = getDirectBrowserAgent();
    return ((input: RequestInfo | URL, init?: RequestInit) => {
      const target = input instanceof Request ? input.url : input;
      return undiciFetch(
        target,
        {
          ...(init ?? {}),
          dispatcher: agent,
        } as Parameters<typeof undiciFetch>[1]
      ) as unknown as Promise<Response>;
    }) as typeof fetch;
  }

  let agent = proxyAgentCache.get(resolvedProxyUrl);
  if (!agent) {
    agent = new ProxyAgent({
      uri: resolvedProxyUrl,
      allowH2: true,
      requestTls: BROWSER_TLS_OPTIONS,
    });
    proxyAgentCache.set(resolvedProxyUrl, agent);
  }

  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const target = input instanceof Request ? input.url : input;
    return undiciFetch(
      target,
      {
        ...(init ?? {}),
        dispatcher: agent,
      } as Parameters<typeof undiciFetch>[1]
    ) as unknown as Promise<Response>;
  }) as typeof fetch;
}

let cachedDiscoveredNextAction: string | null = null;

export function resetCachedNextActionForTesting(): void {
  cachedDiscoveredNextAction = null;
}

export function previewBody(rawText: string, maxLen = 240): string {
  const singleLine = rawText.replace(/\s+/g, " ").trim();
  if (!singleLine) return "<empty>";
  return singleLine.length > maxLen
    ? `${singleLine.slice(0, maxLen)}...`
    : singleLine;
}

export function isCloudflareChallengeBody(rawText: string): boolean {
  const lower = rawText.toLowerCase();
  return (
    lower.includes("cf-browser-verification") ||
    lower.includes("just a moment...") ||
    lower.includes("challenge-platform") ||
    lower.includes("cf-turnstile")
  );
}

export function isCloudflareBlockedResponse(
  status: number,
  headers: Headers,
  rawText: string
): boolean {
  if (status === 403) {
    if (
      headers.get("cf-mitigated") === "challenge" ||
      isCloudflareChallengeBody(rawText) ||
      /cloudflare|cf-ray/i.test(rawText)
    ) {
      return true;
    }
  }
  return isCloudflareChallengeBody(rawText);
}

export function isZone01LoginHtml(rawText: string): boolean {
  const lower = rawText.toLowerCase();
  return (
    (lower.includes("<!doctype") || lower.includes("<html")) &&
    (lower.includes('type="password"') ||
      lower.includes("type='password'") ||
      lower.includes('action="/login"') ||
      lower.includes("/login"))
  );
}

export function parseRscOrThrowAuth(
  rawText: string,
  clusterArg: "1" | "2",
  status: number,
  contentType = ""
): SeatPresence[] {
  if (isCloudflareChallengeBody(rawText)) {
    throw new CloudflareChallengeError(
      `Cloudflare challenge blocked cluster ${clusterArg} (HTTP ${status}, content-type=${contentType || "unknown"}). Preview: ${previewBody(rawText)}`,
      status
    );
  }

  const trimmed = rawText.trim().toLowerCase();
  if (trimmed.startsWith("<!doctype") || trimmed.startsWith("<html")) {
    try {
      const clustersObj = extractClustersFromRscText(rawText);
      return parseZone01MapPayload(clustersObj);
    } catch {
      throw new Zone01AuthError(
        `Zone01 returned HTML login/error page instead of RSC Flight text for cluster ${clusterArg} (HTTP ${status}, content-type=${contentType || "unknown"}; session expired). Preview: ${previewBody(rawText)}`,
        status
      );
    }
  }

  try {
    const clustersObj = extractClustersFromRscText(rawText);
    return parseZone01MapPayload(clustersObj);
  } catch (err) {
    throw new Error(
      `RSC parse failed for cluster ${clusterArg} (HTTP ${status}, content-type=${contentType || "unknown"}): ${
        err instanceof Error ? err.message : String(err)
      } | Preview: ${previewBody(rawText)}`
    );
  }
}

export async function fetchZone01ClusterSeats(
  clusterArg: "1" | "2",
  config: Zone01FetchConfig
): Promise<{ seats: SeatPresence[]; status: number }> {
  const fetchFn = createZone01Fetch({
    proxyUrl: config.proxyUrl,
    fetchImpl: config.fetchImpl,
  });
  const userAgent = config.zone01UserAgent?.trim() || DEFAULT_ZONE01_USER_AGENT;
  const nextAction =
    config.zone01NextAction?.trim() ||
    cachedDiscoveredNextAction ||
    DEFAULT_ZONE01_NEXT_ACTION;

  const headers = buildBrowserHeaders({
    userAgent,
    mode: "cors",
    dest: "empty",
    site: "same-origin",
    includeOrigin: true,
    referer: ZONE01_MAP_URL,
    extra: {
      accept: "text/x-component",
      "content-type": "text/plain;charset=UTF-8",
      "next-action": nextAction,
    },
  });
  if (config.zone01Cookie) headers.cookie = config.zone01Cookie;
  if (config.bearerToken) headers.authorization = `Bearer ${config.bearerToken}`;

  const response = await fetchFn(ZONE01_MAP_URL, {
    method: "POST",
    redirect: "manual",
    headers,
    body: JSON.stringify([clusterArg]),
  });

  const status = response.status;
  const contentType = response.headers.get("content-type") ?? "";
  const rawText = await response.text().catch(() => "");

  if (isCloudflareBlockedResponse(status, response.headers, rawText)) {
    throw new CloudflareChallengeError(
      `Cloudflare blocked plain fetch with HTTP ${status} for cluster ${clusterArg}. Configure ZONE01_PROXY_URL or refresh cf_clearance.`,
      status === 403 ? 403 : 502
    );
  }

  if (status === 401 || status === 403 || (status >= 300 && status < 400)) {
    const location = response.headers.get("location");
    throw new Zone01AuthError(
      `Zone01 session rejected or redirected (HTTP ${status}${location ? ` -> ${location}` : ""}) for cluster ${clusterArg}. Preview: ${previewBody(rawText)}`,
      status
    );
  }

  if (!response.ok) {
    throw new Error(
      `Zone01 map request failed for cluster ${clusterArg} (HTTP ${status}, content-type=${contentType || "unknown"}). Preview: ${previewBody(rawText)}`
    );
  }

  const seats = parseRscOrThrowAuth(rawText, clusterArg, status, contentType);
  return { seats, status };
}

function extractActionHashesFromText(text: string): string[] {
  const matches = text.match(/\b[0-9a-f]{40,42}\b/g) ?? [];
  return Array.from(new Set(matches));
}

function extractNextStaticScriptUrls(html: string): string[] {
  const urls = new Set<string>();
  const attrRegex = /src=["']([^"']*\/_next\/static\/[^"']+\.js[^"']*)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(html)) !== null) {
    const rawUrl = match[1];
    if (!rawUrl) continue;
    try {
      const resolved = new URL(rawUrl, ZONE01_PROFILE_BASE_URL).toString();
      urls.add(resolved);
    } catch {
      // Ignore malformed script src
    }
  }
  return Array.from(urls);
}

/**
 * Fetches Zone01 Building 01 + 02 seats via HTTP using `ZONE01_COOKIE`,
 * automatically falling back to `GET /map` SSR HTML + dynamic `next-action`
 * discovery from `/_next/static/` chunks if the configured action ID rotated.
 */
export async function fetchAllZone01SeatsViaCookie(
  config: Zone01FetchConfig
): Promise<{
  seats: SeatPresence[];
  buildingScope?: BuildingNumber;
  nextActionUsed: string;
  source: "rsc-action" | "ssr-html";
}> {
  const fetchFn = createZone01Fetch({
    proxyUrl: config.proxyUrl,
    fetchImpl: config.fetchImpl,
  });
  const userAgent = config.zone01UserAgent?.trim() || DEFAULT_ZONE01_USER_AGENT;
  const initialAction =
    cachedDiscoveredNextAction ||
    config.zone01NextAction?.trim() ||
    DEFAULT_ZONE01_NEXT_ACTION;

  const tryClusterPair = async (
    actionId: string
  ): Promise<{
    seats: SeatPresence[];
    buildingScope?: BuildingNumber;
    nextActionUsed: string;
  }> => {
    const res1 = await fetchZone01ClusterSeats("1", {
      ...config,
      zone01NextAction: actionId,
    });
    const b1Seats = res1.seats;
    let b2Seats: SeatPresence[] = [];
    let b2Succeeded = false;

    try {
      const res2 = await fetchZone01ClusterSeats("2", {
        ...config,
        zone01NextAction: actionId,
      });
      b2Seats = res2.seats;
      b2Succeeded = true;
    } catch {
      // Cluster 2 optional fallback
    }

    const bySeat = new Map<string, SeatPresence>();
    for (const s of [...b1Seats, ...b2Seats]) {
      bySeat.set(s.seatId.toLowerCase(), s);
    }
    const seats = Array.from(bySeat.values());
    const cluster1ReturnedB2 = b1Seats.some((s) => s.building === 2);
    const scopeToB1 = !b2Succeeded && !cluster1ReturnedB2;

    return {
      seats,
      buildingScope: scopeToB1 ? 1 : undefined,
      nextActionUsed: actionId,
    };
  };

  try {
    const result = await tryClusterPair(initialAction);
    cachedDiscoveredNextAction = result.nextActionUsed;
    return { ...result, source: "rsc-action" };
  } catch (err) {
    if (err instanceof CloudflareChallengeError || err instanceof Zone01AuthError) {
      throw err;
    }

    const htmlHeaders = buildBrowserHeaders({
      userAgent,
      mode: "navigate",
      dest: "document",
      site: "none",
      referer: ZONE01_PROFILE_BASE_URL,
      extra: {
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "upgrade-insecure-requests": "1",
      },
    });
    if (config.zone01Cookie) htmlHeaders.cookie = config.zone01Cookie;
    if (config.bearerToken) htmlHeaders.authorization = `Bearer ${config.bearerToken}`;
    const htmlRes = await fetchFn(ZONE01_MAP_URL, {
      method: "GET",
      redirect: "manual",
      headers: htmlHeaders,
    });

    const htmlStatus = htmlRes.status;
    const htmlBody = await htmlRes.text().catch(() => "");

    if (isCloudflareBlockedResponse(htmlStatus, htmlRes.headers, htmlBody)) {
      throw new CloudflareChallengeError(
        `Cloudflare blocked GET /map with HTTP ${htmlStatus}. Preview: ${previewBody(htmlBody)}`,
        htmlStatus === 403 ? 403 : 502
      );
    }

    if (
      htmlStatus === 401 ||
      htmlStatus === 403 ||
      (htmlStatus >= 300 && htmlStatus < 400) ||
      isZone01LoginHtml(htmlBody)
    ) {
      const loc = htmlRes.headers.get("location");
      throw new Zone01AuthError(
        `Zone01 cookie session expired on GET /map (HTTP ${htmlStatus}${loc ? ` -> ${loc}` : ""}).`,
        htmlStatus
      );
    }

    const candidateActions = new Set<string>(extractActionHashesFromText(htmlBody));
    const scriptUrls = extractNextStaticScriptUrls(htmlBody);
    await Promise.all(
      scriptUrls.slice(0, 10).map(async (scriptUrl) => {
        try {
          const jsHeaders = buildBrowserHeaders({
            userAgent,
            mode: "cors",
            dest: "script",
            site: "same-origin",
            referer: ZONE01_MAP_URL,
          });
          if (config.zone01Cookie) jsHeaders.cookie = config.zone01Cookie;
          if (config.bearerToken) jsHeaders.authorization = `Bearer ${config.bearerToken}`;
          const jsRes = await fetchFn(scriptUrl, {
            method: "GET",
            headers: jsHeaders,
          });
          if (!jsRes.ok) return;
          const jsText = await jsRes.text();
          if (!jsText.includes("clusters") && !jsText.includes("activeMachine")) return;
          for (const hash of extractActionHashesFromText(jsText)) {
            candidateActions.add(hash);
          }
        } catch {
          // Ignore individual script fetch failure
        }
      })
    );

    for (const candidate of candidateActions) {
      if (candidate === initialAction) continue;
      try {
        const retried = await tryClusterPair(candidate);
        cachedDiscoveredNextAction = retried.nextActionUsed;
        return { ...retried, source: "rsc-action" };
      } catch (retryErr) {
        if (
          retryErr instanceof CloudflareChallengeError ||
          retryErr instanceof Zone01AuthError
        ) {
          throw retryErr;
        }
      }
    }

    const ssrSeats = parseRscOrThrowAuth(
      htmlBody,
      "1",
      htmlStatus,
      htmlRes.headers.get("content-type") ?? ""
    );
    const hasB2 = ssrSeats.some((s) => s.building === 2);
    return {
      seats: ssrSeats,
      buildingScope: hasB2 ? undefined : 1,
      nextActionUsed: initialAction,
      source: "ssr-html",
    };
  }
}

function getSetCookieHeaders(headers: Headers): string[] {
  const maybeGetSetCookie = (headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  if (typeof maybeGetSetCookie === "function") {
    return maybeGetSetCookie.call(headers);
  }
  const combined = headers.get("set-cookie");
  if (!combined) return [];
  return combined.split(/,(?=[^;,=\s]+=[^;]+)/g);
}

export function mergeSetCookiesIntoJar(
  jar: Map<string, string>,
  headers: Headers
): void {
  for (const rawCookie of getSetCookieHeaders(headers)) {
    const firstSegment = rawCookie.split(";")[0]?.trim();
    if (!firstSegment) continue;
    const eqIdx = firstSegment.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = firstSegment.slice(0, eqIdx).trim();
    const value = firstSegment.slice(eqIdx + 1).trim();
    if (!name) continue;
    if (!value) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

export function serializeCookieJar(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function parseLoginHtmlMetadata(html: string): {
  formAction: string | null;
  hiddenInputs: Record<string, string>;
  usernameFieldName: string;
  passwordFieldName: string;
  actionHashes: string[];
  scriptUrls: string[];
} {
  const hiddenInputs: Record<string, string> = {};
  const formMatch = html.match(/<form[^>]*action=["']([^"']*)["'][^>]*>/i);
  const formAction = formMatch?.[1]?.trim() || null;

  let usernameFieldName = "username";
  let passwordFieldName = "password";

  const inputRegex = /<input\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = inputRegex.exec(html)) !== null) {
    const tag = m[0];
    const typeMatch = tag.match(/type=["']([^"']+)["']/i);
    const nameMatch = tag.match(/name=["']([^"']+)["']/i);
    const valueMatch = tag.match(/value=["']([^"']*)["']/i);
    const inputType = (typeMatch?.[1] || "text").toLowerCase();
    const inputName = nameMatch?.[1]?.trim();
    if (!inputName) continue;

    if (inputType === "hidden") {
      hiddenInputs[inputName] = valueMatch?.[1] ?? "";
    } else if (inputType === "password") {
      passwordFieldName = inputName;
    } else if (
      inputType === "text" ||
      inputType === "email"
    ) {
      if (
        /^(username|login|email|identifier)$/i.test(inputName) ||
        usernameFieldName === "username"
      ) {
        usernameFieldName = inputName;
      }
    }
  }

  return {
    formAction,
    hiddenInputs,
    usernameFieldName,
    passwordFieldName,
    actionHashes: extractActionHashesFromText(html),
    scriptUrls: extractNextStaticScriptUrls(html),
  };
}

function normalizeJwtToken(raw: string): string | null {
  const trimmed = raw.trim().replace(/^"+|"+$/g, "").trim();
  if (!trimmed) return null;
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return null;
  return trimmed;
}

function parseSigninJwt(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === "string") return normalizeJwtToken(parsed);
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      for (const key of ["jwt", "token", "accessToken", "access_token"]) {
        const val = obj[key];
        if (typeof val === "string") {
          const token = normalizeJwtToken(val);
          if (token) return token;
        }
      }
    }
  } catch {
    // not JSON
  }
  return normalizeJwtToken(trimmed);
}

async function loginViaProfileSigninApi(params: {
  username: string;
  password: string;
  fetchFn: typeof fetch;
  userAgent: string;
}): Promise<{ jwt: string; cookieHeader: string; talentSessionToken: string } | null> {
  const basic = Buffer.from(`${params.username.trim()}:${params.password}`, "utf8").toString("base64");
  const res = await params.fetchFn(`${ZONE01_PROFILE_BASE_URL}/api/auth/signin`, {
    method: "POST",
    redirect: "manual",
    headers: buildBrowserHeaders({
      userAgent: params.userAgent,
      mode: "cors",
      dest: "empty",
      site: "same-origin",
      includeOrigin: true,
      referer: ZONE01_MAP_URL,
      extra: {
        authorization: `Basic ${basic}`,
        accept: "application/json, text/plain, */*",
        "content-type": "application/json",
      },
    }),
    body: JSON.stringify({}),
  });

  const body = await res.text().catch(() => "");
  const cookieJar = new Map<string, string>();
  mergeSetCookiesIntoJar(cookieJar, res.headers);

  if (isCloudflareBlockedResponse(res.status, res.headers, body)) {
    throw new CloudflareChallengeError(
      `Cloudflare blocked profile sign-in (HTTP ${res.status}). Configure ZONE01_PROXY_URL or use the fallback sync.`,
      res.status === 403 ? 403 : 502
    );
  }

  if (res.status === 404 || res.status === 405) {
    return null;
  }

  if (res.status === 401 || res.status === 400) {
    throw new Zone01AuthError("Invalid Zone01 profile username or password.", 401);
  }

  if (!res.ok) {
    throw new Zone01AuthError(
      `Zone01 profile sign-in failed (HTTP ${res.status}). ${previewBody(body, 160)}`,
      res.status
    );
  }

  const jwt = parseSigninJwt(body);
  if (!jwt) {
    throw new Zone01AuthError(
      `Zone01 profile sign-in returned an invalid token (HTTP ${res.status}).`,
      res.status
    );
  }

  // Some deployments also set session cookies; keep them if present.
  const cookieHeader = serializeCookieJar(cookieJar);
  const talentSessionToken = cookieJar.get("talent_session_token") ?? "";
  return { jwt, cookieHeader, talentSessionToken };
}

function responseIndicatesInvalidCredentials(status: number, body: string): boolean {
  if (status === 401 || status === 400) return true;
  return /invalid\s+(username|credentials|password|login)|incorrect\s+(username|password|credentials)|wrong\s+password|authentication\s+failed|unauthorized/i.test(
    body
  );
}

/**
 * Programmatically authenticates against `https://profile.zone01oujda.ma/login`,
 * collects the resulting `talent_session_token` / session cookies, and fetches
 * live Building 01 + Building 02 campus seat occupancy.
 *
 * Security: `password` is forwarded only in the outbound auth request and is
 * never logged, cached, or returned.
 */
export async function loginToZone01ProfileHttp(params: {
  username: string;
  password: string;
  proxyUrl?: string;
  zone01NextAction?: string;
  zone01UserAgent?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  seats: SeatPresence[];
  buildingScope?: BuildingNumber;
  cookieHeader: string;
  talentSessionToken: string;
  source: "rsc-action" | "ssr-html";
}> {
  const fetchFn = createZone01Fetch({
    proxyUrl: params.proxyUrl,
    fetchImpl: params.fetchImpl,
  });
  const userAgent = params.zone01UserAgent?.trim() || DEFAULT_ZONE01_USER_AGENT;

  // 1. Primary auth: profile.zone01oujda.ma Basic auth endpoint (returns JWT)
  try {
    const signin = await loginViaProfileSigninApi({
      username: params.username,
      password: params.password,
      fetchFn,
      userAgent,
    });
    if (signin?.jwt) {
      const mapResult = await fetchAllZone01SeatsViaCookie({
        zone01Cookie: signin.cookieHeader || `hasura-jwt-token=${signin.jwt}`,
        bearerToken: signin.jwt,
        zone01NextAction: params.zone01NextAction,
        zone01UserAgent: userAgent,
        proxyUrl: params.proxyUrl,
        fetchImpl: params.fetchImpl,
      });
      return {
        seats: mapResult.seats,
        buildingScope: mapResult.buildingScope,
        cookieHeader: signin.cookieHeader || `hasura-jwt-token=${signin.jwt}`,
        talentSessionToken: signin.talentSessionToken,
        source: mapResult.source,
      };
    }
  } catch (err) {
    if (err instanceof CloudflareChallengeError || err instanceof Zone01AuthError) {
      throw err;
    }
    // Fall through to legacy profile UI auth when the signin endpoint is unavailable.
  }

  const cookieJar = new Map<string, string>();

  // 2. Legacy fallback: GET /login to collect initial cookies, hidden/CSRF inputs, and Next.js action hashes
  const loginPageRes = await fetchFn(ZONE01_LOGIN_URL, {
    method: "GET",
    redirect: "manual",
    headers: buildBrowserHeaders({
      userAgent,
      mode: "navigate",
      dest: "document",
      site: "none",
      extra: {
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "upgrade-insecure-requests": "1",
      },
    }),
  });

  mergeSetCookiesIntoJar(cookieJar, loginPageRes.headers);
  const loginHtml = await loginPageRes.text().catch(() => "");

  if (
    isCloudflareBlockedResponse(loginPageRes.status, loginPageRes.headers, loginHtml)
  ) {
    throw new CloudflareChallengeError(
      `Cloudflare Turnstile blocked ${ZONE01_LOGIN_URL} (HTTP ${loginPageRes.status}). Configure ZONE01_PROXY_URL or use the fallback sync.`,
      loginPageRes.status === 403 ? 403 : 502
    );
  }

  const meta = parseLoginHtmlMetadata(loginHtml);
  const candidateLoginActions = new Set<string>(meta.actionHashes);

  if (meta.scriptUrls.length > 0) {
    await Promise.all(
      meta.scriptUrls.slice(0, 10).map(async (scriptUrl) => {
        try {
          const jsRes = await fetchFn(scriptUrl, {
            method: "GET",
            headers: buildBrowserHeaders({
              userAgent,
              mode: "cors",
              dest: "script",
              site: "same-origin",
              referer: ZONE01_LOGIN_URL,
              extra: {
                cookie: serializeCookieJar(cookieJar),
              },
            }),
          });
          if (!jsRes.ok) return;
          const jsText = await jsRes.text();
          if (
            !jsText.includes("password") &&
            !jsText.includes("login") &&
            !jsText.includes("signin") &&
            !jsText.includes("talent_session")
          ) {
            return;
          }
          for (const hash of extractActionHashesFromText(jsText)) {
            candidateLoginActions.add(hash);
          }
        } catch {
          // Ignore individual script fetch failure
        }
      })
    );
  }

  const cookieCountBeforeSubmit = cookieJar.size;

  const hasAuthenticatedSession = (res: Response, body = ""): boolean => {
    if (cookieJar.has("talent_session_token")) return true;
    const rawRedirect =
      res.headers.get("x-action-redirect") ??
      res.headers.get("x-nextjs-redirect") ??
      res.headers.get("location") ??
      "";
    const cleanRedirect = rawRedirect.split(";")[0]?.trim().toLowerCase() ?? "";
    const redirectedOffLogin =
      Boolean(cleanRedirect) &&
      !cleanRedirect.includes("/login") &&
      !cleanRedirect.includes("/signin");

    const rscRedirectMatch =
      /NEXT_REDIRECT;[^;]*;([^;\s"']+)/i.exec(body)?.[1]?.toLowerCase() ?? "";
    const rscRedirectedOffLogin =
      Boolean(rscRedirectMatch) &&
      !rscRedirectMatch.includes("/login") &&
      !rscRedirectMatch.includes("/signin");

    const gotNewCookie = cookieJar.size > cookieCountBeforeSubmit || cookieJar.has("token") || cookieJar.has("session");
    return (redirectedOffLogin || rscRedirectedOffLogin) && (gotNewCookie || cookieJar.size > 0);
  };

  let authenticated = cookieJar.has("talent_session_token");

  const handleLoginResponse = async (res: Response): Promise<"authed" | "continue"> => {
    mergeSetCookiesIntoJar(cookieJar, res.headers);
    const body = await res.text().catch(() => "");

    if (isCloudflareBlockedResponse(res.status, res.headers, body)) {
      throw new CloudflareChallengeError(
        `Cloudflare Turnstile blocked ${ZONE01_LOGIN_URL} (HTTP ${res.status}). Configure ZONE01_PROXY_URL or use the fallback sync.`,
        res.status === 403 ? 403 : 502
      );
    }

    if (hasAuthenticatedSession(res, body)) {
      return "authed";
    }

    if (responseIndicatesInvalidCredentials(res.status, body)) {
      throw new Zone01AuthError("Invalid Zone01 profile username or password.", 401);
    }

    return "continue";
  };

  // 2. Try discovered Next.js Server Action hashes on POST /login (JSON and FormData)
  for (const actionHash of Array.from(candidateLoginActions).slice(0, 6)) {
    if (authenticated) break;
    const rscRes = await fetchFn(ZONE01_LOGIN_URL, {
      method: "POST",
      redirect: "manual",
      headers: buildBrowserHeaders({
        userAgent,
        mode: "cors",
        dest: "empty",
        site: "same-origin",
        includeOrigin: true,
        referer: ZONE01_LOGIN_URL,
        extra: {
          accept: "text/x-component",
          "content-type": "text/plain;charset=UTF-8",
          "next-action": actionHash,
          cookie: serializeCookieJar(cookieJar),
        },
      }),
      body: JSON.stringify([
        {
          [meta.usernameFieldName]: params.username,
          [meta.passwordFieldName]: params.password,
        },
      ]),
    });

    if ((await handleLoginResponse(rscRes)) === "authed") {
      authenticated = true;
      break;
    }

    const fd = new FormData();
    for (const [k, v] of Object.entries(meta.hiddenInputs)) {
      fd.set(k, v);
    }
    fd.set(meta.usernameFieldName, params.username);
    fd.set(meta.passwordFieldName, params.password);

    const formActionRes = await fetchFn(ZONE01_LOGIN_URL, {
      method: "POST",
      redirect: "manual",
      headers: buildBrowserHeaders({
        userAgent,
        mode: "cors",
        dest: "empty",
        site: "same-origin",
        includeOrigin: true,
        referer: ZONE01_LOGIN_URL,
        extra: {
          accept: "text/x-component",
          "next-action": actionHash,
          cookie: serializeCookieJar(cookieJar),
        },
      }),
      body: fd,
    });

    if ((await handleLoginResponse(formActionRes)) === "authed") {
      authenticated = true;
      break;
    }
  }

  // 3. Try HTML <form action="..."> URL-encoded POST if present
  if (!authenticated && meta.formAction !== null) {
    const targetUrl = meta.formAction
      ? new URL(meta.formAction, ZONE01_LOGIN_URL).toString()
      : ZONE01_LOGIN_URL;
    const formParams = new URLSearchParams();
    for (const [k, v] of Object.entries(meta.hiddenInputs)) {
      formParams.set(k, v);
    }
    formParams.set(meta.usernameFieldName, params.username);
    formParams.set(meta.passwordFieldName, params.password);

    const formRes = await fetchFn(targetUrl, {
      method: "POST",
      redirect: "manual",
      headers: buildBrowserHeaders({
        userAgent,
        mode: "navigate",
        dest: "document",
        site: "same-origin",
        includeOrigin: true,
        referer: ZONE01_LOGIN_URL,
        extra: {
          accept: "text/html,application/json,text/x-component",
          "content-type": "application/x-www-form-urlencoded",
          cookie: serializeCookieJar(cookieJar),
        },
      }),
      body: formParams.toString(),
    });

    if ((await handleLoginResponse(formRes)) === "authed") {
      authenticated = true;
    }
  }

  // 4. Fallback JSON API auth endpoints used by Next.js apps
  if (!authenticated) {
    for (const authPath of ["/api/auth/login", "/api/login"]) {
      const apiRes = await fetchFn(`${ZONE01_PROFILE_BASE_URL}${authPath}`, {
        method: "POST",
        redirect: "manual",
        headers: buildBrowserHeaders({
          userAgent,
          mode: "cors",
          dest: "empty",
          site: "same-origin",
          includeOrigin: true,
          referer: ZONE01_LOGIN_URL,
          extra: {
            accept: "application/json",
            "content-type": "application/json",
            cookie: serializeCookieJar(cookieJar),
          },
        }),
        body: JSON.stringify({
          username: params.username,
          password: params.password,
        }),
      });

      if (apiRes.status === 404 || apiRes.status === 405) {
        continue;
      }

      if ((await handleLoginResponse(apiRes)) === "authed") {
        authenticated = true;
        break;
      }
    }
  }

  if (!authenticated || cookieJar.size === 0) {
    throw new Zone01AuthError(
      "Authentication failed on profile.zone01oujda.ma. Verify your credentials or use the fallback sync.",
      401
    );
  }

  const cookieHeader = serializeCookieJar(cookieJar);
  const talentSessionToken = cookieJar.get("talent_session_token") ?? "";

  const mapResult = await fetchAllZone01SeatsViaCookie({
    zone01Cookie: cookieHeader,
    zone01NextAction: params.zone01NextAction,
    zone01UserAgent: userAgent,
    proxyUrl: params.proxyUrl,
    fetchImpl: params.fetchImpl,
  });

  return {
    seats: mapResult.seats,
    buildingScope: mapResult.buildingScope,
    cookieHeader,
    talentSessionToken,
    source: mapResult.source,
  };
}
