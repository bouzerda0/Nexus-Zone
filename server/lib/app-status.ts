import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  APP_MODULE_KEYS,
  APP_MODULES,
  DEFAULT_APP_STATUS,
  type AppStatus,
} from "../../contracts/app-modules.js";
import { systemConfig, userActivity, users } from "../../db/schema.js";
import { getDb } from "../queries/connection.js";

const STATUS_KEY = "app:status";
const CACHE_TTL_MS = 15_000;

export const appStatusSchema = z.object({
  maintenance: z.object({ enabled: z.boolean(), message: z.string().trim().max(300) }),
  banner: z
    .object({
      message: z.string().trim().min(1).max(300),
      tone: z.enum(["info", "warning", "critical"]),
    })
    .nullable(),
  disabledModules: z.array(z.enum(APP_MODULE_KEYS)),
});

let statusCache: { value: AppStatus; expiresAt: number } | null = null;
const suspensionCache = new Map<number, { suspended: boolean; expiresAt: number }>();

export function resetAppStatusCache(): void {
  statusCache = null;
  suspensionCache.clear();
}

/** Current app status; falls back to "everything on" if the database is unavailable. */
export async function getAppStatus(): Promise<AppStatus> {
  if (statusCache && statusCache.expiresAt > Date.now()) return statusCache.value;
  let value = DEFAULT_APP_STATUS;
  try {
    const [row] = await getDb()
      .select({ value: systemConfig.value })
      .from(systemConfig)
      .where(eq(systemConfig.key, STATUS_KEY))
      .limit(1);
    if (row) {
      const parsed = appStatusSchema.safeParse(JSON.parse(row.value));
      if (parsed.success) value = parsed.data;
    }
  } catch {
    // Fail open: a config read error must not take the app down.
  }
  statusCache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

export async function saveAppStatus(status: AppStatus): Promise<void> {
  const value = JSON.stringify(status);
  const updatedAt = new Date();
  await getDb()
    .insert(systemConfig)
    .values({ key: STATUS_KEY, value, updatedAt })
    .onConflictDoUpdate({ target: systemConfig.key, set: { value, updatedAt } });
  statusCache = null;
}

export async function isUserSuspended(userId: number): Promise<boolean> {
  if (userId <= 0) return false;
  const cached = suspensionCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.suspended;
  let suspended = false;
  try {
    const [row] = await getDb()
      .select({ suspendedAt: userActivity.suspendedAt })
      .from(userActivity)
      .where(eq(userActivity.userId, userId))
      .limit(1);
    suspended = Boolean(row?.suspendedAt);
  } catch {
    // Fail open, e.g. before the admin migration has been applied.
  }
  if (suspensionCache.size > 5_000) suspensionCache.clear();
  suspensionCache.set(userId, { suspended, expiresAt: Date.now() + CACHE_TTL_MS });
  return suspended;
}

export async function isLoginSuspended(login: string): Promise<boolean> {
  try {
    const [row] = await getDb()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.login, login))
      .limit(1);
    return row ? await isUserSuspended(row.id) : false;
  } catch {
    return false;
  }
}

/** Why a request is blocked by maintenance mode or a module toggle, or null. */
export function blockedReason(
  status: AppStatus,
  target: { trpcPath: string } | { apiPath: string }
): string | null {
  if (status.maintenance.enabled) {
    return status.maintenance.message || "Nexus-Zone is under maintenance.";
  }
  const module = APP_MODULES.find((m) =>
    "trpcPath" in target
      ? m.trpc !== null && target.trpcPath.startsWith(`${m.trpc}.`)
      : m.api?.test(target.apiPath)
  );
  return module && status.disabledModules.includes(module.key)
    ? `${module.label} is temporarily disabled.`
    : null;
}
