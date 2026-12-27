import { desc, sql } from "drizzle-orm";
import { squadRequests, users } from "../../../db/schema.js";
import { ADMIN_MODULES } from "../../lib/admin-modules.js";
import { getAppStatus } from "../../lib/app-status.js";
import { getEnvChecklist } from "../../lib/env-checklist.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { getDb } from "../../queries/connection.js";
import { trafficSummary } from "./analytics.js";
import { discordStatus } from "./announcements.js";
import { scanHygiene } from "./operations.js";
import { countRows, query, rangeInput } from "./shared.js";
import { countRecentErrors } from "./system.js";

const STALE_REQUEST_DAYS = 7;

export interface AdminAlert {
  level: "critical" | "warning" | "info";
  message: string;
  tab: string;
}

async function buildAlerts(): Promise<AdminAlert[]> {
  const [status, discord, hygiene, errors, [pending]] = await Promise.all([
    getAppStatus(),
    discordStatus(),
    scanHygiene(),
    countRecentErrors(),
    query<{ count: number }>(
      sql`select count(*)::int as count from ${squadRequests} where ${squadRequests.status} = 'pending' and ${squadRequests.createdAt} < (now() at time zone 'utc') - make_interval(days => ${STALE_REQUEST_DAYS}::int)`
    ),
  ]);
  const alerts: AdminAlert[] = [];
  const add = (level: AdminAlert["level"], tab: string, message: string) =>
    alerts.push({ level, tab, message });

  const missing = getEnvChecklist().filter((item) => item.required && item.status !== "configured");
  if (missing.length) {
    add("critical", "system", `Missing required config: ${missing.map((item) => item.name).join(", ")}`);
  }
  if (status.maintenance.enabled) add("warning", "controls", "Maintenance mode is on. Students cannot use the app.");
  if (status.disabledModules.length) {
    add("info", "controls", `Disabled modules: ${status.disabledModules.join(", ")}`);
  }
  if (!discord.configured) add("warning", "announcements", "Discord sync is not configured.");
  else if (discord.retryAfterMs > 0) add("warning", "announcements", "Discord sync is rate limited.");
  else if (discord.lastRun && !discord.lastRun.ok) {
    add("warning", "announcements", `Last logged Discord sync failed: ${discord.lastRun.message ?? "unknown error"}`);
  }
  if (errors) add("warning", "system", `${errors} backend ${errors === 1 ? "error" : "errors"} in the last 24 hours`);
  const dirty = hygiene.reduce((sum, row) => sum + row.count, 0);
  if (dirty) add("info", "hygiene", `${dirty} stale or orphaned ${dirty === 1 ? "record" : "records"} to review`);
  if (pending?.count) {
    add("info", "content", `${pending.count} squad ${pending.count === 1 ? "request" : "requests"} pending for over ${STALE_REQUEST_DAYS} days`);
  }
  return alerts;
}

export const overviewRouter = createRouter({
  summary: adminQuery.input(rangeInput).query(async ({ input }) => {
    const [traffic, distribution, [xp], topStudents] = await Promise.all([
      trafficSummary(input.range),
      countRows(ADMIN_MODULES.map(({ label, table }) => ({ label, table, where: sql`true` }))),
      query<{ total: string; synced: number }>(
        sql`select coalesce(sum(${users.totalXp}), 0)::text as total, count(*) filter (where ${users.totalXp} > 0)::int as synced from ${users}`
      ),
      getDb()
        .select({ id: users.id, login: users.login, cohort: users.cohort, totalXp: users.totalXp })
        .from(users)
        .where(sql`${users.totalXp} > 0`)
        .orderBy(desc(users.totalXp))
        .limit(5),
    ]);
    return {
      traffic,
      distribution: ADMIN_MODULES.map(({ key, label }) => ({
        key,
        label,
        count: distribution.find((row) => row.label === label)?.count ?? 0,
      })).sort((a, b) => b.count - a.count),
      xp: { total: Number(xp?.total ?? 0), syncedUsers: xp?.synced ?? 0 },
      topStudents,
    };
  }),

  alerts: adminQuery.query(buildAlerts),
});
