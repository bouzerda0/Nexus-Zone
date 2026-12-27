import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { loginEvents, pageViews, userActivity, users } from "../../db/schema.js";
import { getDb } from "../queries/connection.js";

export const APP_TIME_ZONE = "Africa/Casablanca";
export const RAW_RETENTION_DAYS = 90;
const LAST_SEEN_THROTTLE_MS = 60_000;
const DUPLICATE_VIEW_WINDOW_MS = 3_000;
const MAX_VIEWS_PER_MINUTE = 60;

const BOT_RE =
  /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|uptime|curl|wget|python|axios|node-fetch|okhttp|go-http|java\/|facebookexternalhit|whatsapp|vercel-/i;

/** App routes mapped to a module and an ID-free path, so no slug or login is stored. */
const ROUTES: ReadonlyArray<[RegExp, string, string]> = [
  [/^\/hub$/, "hub", "/hub"],
  [/^\/login$/, "login", "/login"],
  [/^\/projects?$/, "projects", "/projects"],
  [/^\/projects?\/[^/]+$/, "projects", "/projects/:slug"],
  [/^\/squads$/, "squads", "/squads"],
  [/^\/squad-audit-hub$/, "squads", "/squad-audit-hub"],
  [/^\/audits\/[^/]+$/, "audits", "/audits/:id"],
  [/^\/piscines?$/, "piscine", "/piscine"],
  [/^\/piscines?\/[^/]+$/, "piscine", "/piscine/:slug"],
  [/^\/piscines?\/[^/]+\/subject\/[^/]+$/, "piscine", "/piscine/:slug/subject"],
  [/^\/piscines?\/[^/]+\/exercise\/[^/]+$/, "piscine", "/piscine/:slug/exercise"],
  [/^\/(talents|cohorts)$/, "talents", "/talents"],
  [/^\/spirit(-arena)?$/, "spirit", "/spirit-arena"],
  [/^\/habitat$/, "habitat", "/habitat"],
  [/^\/profile$/, "profile", "/profile"],
  [/^\/profile\/[^/]+$/, "profile", "/profile/:login"],
];

export function classifyPath(rawPath: string): { module: string; path: string } | null {
  const clean = (rawPath.split(/[?#]/)[0] ?? "").toLowerCase().replace(/\/+$/, "");
  const match = ROUTES.find(([pattern]) => pattern.test(clean));
  return match ? { module: match[1], path: match[2] } : null;
}

export function isBot(userAgent: string | null | undefined): boolean {
  return !userAgent || userAgent.length < 20 || BOT_RE.test(userAgent);
}

export function parseUserAgent(ua: string): { device: string; browser: string; os: string } {
  const os = /iphone|ipad|ipod/i.test(ua)
    ? "iOS"
    : /android/i.test(ua)
      ? "Android"
      : /windows/i.test(ua)
        ? "Windows"
        : /mac os/i.test(ua)
          ? "macOS"
          : /cros/i.test(ua)
            ? "ChromeOS"
            : /linux/i.test(ua)
              ? "Linux"
              : "Other";
  const browser = /edg(e|a|ios)?\//i.test(ua)
    ? "Edge"
    : /opr\/|opera/i.test(ua)
      ? "Opera"
      : /samsungbrowser/i.test(ua)
        ? "Samsung Internet"
        : /firefox|fxios/i.test(ua)
          ? "Firefox"
          : /chrome|crios/i.test(ua)
            ? "Chrome"
            : /safari/i.test(ua)
              ? "Safari"
              : "Other";
  const device =
    /ipad|tablet/i.test(ua) || (os === "Android" && !/mobile/i.test(ua))
      ? "Tablet"
      : /mobi|iphone|ipod/i.test(ua)
        ? "Mobile"
        : "Desktop";
  return { device, browser, os };
}

export function referrerDomain(
  raw: string | null | undefined,
  ownHost: string | null | undefined
): string | null {
  if (!raw) return null;
  try {
    const { hostname, protocol } = new URL(raw);
    if (protocol !== "https:" && protocol !== "http:") return null;
    const host = hostname.replace(/^www\./, "").toLowerCase();
    const own = (ownHost ?? "").split(":")[0]?.replace(/^www\./, "").toLowerCase();
    return host && host !== own ? host.slice(0, 120) : null;
  } catch {
    return null;
  }
}

/**
 * One-way visitor ID keyed by a per-day salt derived from JWT_SECRET, so the
 * same person cannot be linked across days. Null when no secret is configured.
 */
export function visitorHash(ip: string, userAgent: string, now = new Date()): string | null {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) return null;
  const salt = crypto
    .createHmac("sha256", secret)
    .update(`visitor-salt:${now.toISOString().slice(0, 10)}`)
    .digest();
  return crypto.createHmac("sha256", salt).update(`${ip}|${userAgent}`).digest("hex").slice(0, 32);
}

const recentViews = new Map<string, { path: string; at: number; windowStart: number; count: number }>();
const lastSeenWrites = new Map<number, number>();

export function resetAnalyticsStateForTesting(): void {
  recentViews.clear();
  lastSeenWrites.clear();
  lastPruneDay = "";
}

function shouldRecordView(hash: string, path: string, nowMs: number): boolean {
  if (recentViews.size > 5_000) recentViews.clear();
  const previous = recentViews.get(hash);
  if (previous?.path === path && nowMs - previous.at < DUPLICATE_VIEW_WINDOW_MS) return false;
  const sameWindow = previous !== undefined && nowMs - previous.windowStart < 60_000;
  const count = sameWindow ? previous.count + 1 : 1;
  recentViews.set(hash, {
    path,
    at: nowMs,
    windowStart: sameWindow ? previous.windowStart : nowMs,
    count,
  });
  return count <= MAX_VIEWS_PER_MINUTE;
}

async function touchLastSeen(userId: number, now: Date): Promise<void> {
  if (now.getTime() - (lastSeenWrites.get(userId) ?? 0) < LAST_SEEN_THROTTLE_MS) return;
  if (lastSeenWrites.size > 5_000) lastSeenWrites.clear();
  lastSeenWrites.set(userId, now.getTime());
  await getDb()
    .insert(userActivity)
    .values({ userId, lastSeenAt: now })
    .onConflictDoUpdate({ target: userActivity.userId, set: { lastSeenAt: now } });
}

async function findUserId(login: string | null | undefined): Promise<number | null> {
  if (!login) return null;
  const [row] = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(eq(users.login, login))
    .limit(1);
  return row?.id ?? null;
}

export interface VisitInput {
  path: string;
  referrer?: string | null;
  heartbeat?: boolean;
  ip: string;
  userAgent: string | null | undefined;
  host?: string | null;
  login?: string | null;
  now?: Date;
}

export type VisitResult = "recorded" | "heartbeat" | "ignored" | "failed";

/** Never throws: analytics must not affect the request that triggered it. */
export async function recordVisit(input: VisitInput): Promise<VisitResult> {
  try {
    const now = input.now ?? new Date();
    const route = classifyPath(input.path);
    const userAgent = input.userAgent ?? "";
    if (!route || isBot(userAgent)) return "ignored";
    const hash = visitorHash(input.ip, userAgent, now);
    if (!hash) return "ignored";

    if (!input.heartbeat && !shouldRecordView(hash, route.path, now.getTime())) return "ignored";
    const userId = await findUserId(input.login);
    if (userId) await touchLastSeen(userId, now);
    if (input.heartbeat) return "heartbeat";

    await getDb()
      .insert(pageViews)
      .values({
        visitorHash: hash,
        userId,
        ...route,
        referrer: referrerDomain(input.referrer, input.host),
        ...parseUserAgent(userAgent),
        createdAt: now,
      });
    await pruneOncePerDay(now);
    return "recorded";
  } catch (err) {
    console.warn("[Analytics] Visit not recorded:", err instanceof Error ? err.message : "unknown");
    return "failed";
  }
}

export async function recordLogin(
  login: string,
  method: "password" | "oauth" | "admin",
  userAgent: string | null | undefined
): Promise<void> {
  try {
    const userId = await findUserId(login);
    if (!userId) return;
    const now = new Date();
    const db = getDb();
    await db
      .insert(loginEvents)
      .values({ userId, method, ...parseUserAgent(userAgent ?? ""), createdAt: now });
    await db
      .insert(userActivity)
      .values({ userId, lastSeenAt: now, loginCount: 1 })
      .onConflictDoUpdate({
        target: userActivity.userId,
        set: { lastSeenAt: now, loginCount: sql`${userActivity.loginCount} + 1` },
      });
  } catch (err) {
    console.warn("[Analytics] Login not recorded:", err instanceof Error ? err.message : "unknown");
  }
}

let lastPruneDay = "";

async function pruneOncePerDay(now: Date): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  if (lastPruneDay === day) return;
  lastPruneDay = day;
  await pruneAnalytics();
}

/** Rolls raw views past the retention window into analytics_daily, then deletes them. */
export async function pruneAnalytics(): Promise<{ deleted: number }> {
  const cutoff = sql`(date_trunc('day', now() at time zone ${APP_TIME_ZONE}) - make_interval(days => ${RAW_RETENTION_DAYS})) at time zone ${APP_TIME_ZONE}`;
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`
      insert into analytics_daily (day, module, views, visitors)
      select (created_at at time zone ${sql.raw(`'${APP_TIME_ZONE}'`)})::date, coalesce(module, 'all'),
        count(*), count(distinct coalesce('u' || user_id, visitor_hash))
      from page_views
      where created_at < ${cutoff}
      group by grouping sets ((1, module), (1))
      on conflict (day, module) do nothing
    `);
    const deleted = await tx.execute(
      sql`delete from page_views where created_at < ${cutoff} returning 1`
    );
    return { deleted: deleted.length };
  });
}
