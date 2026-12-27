import { and, count, desc, eq, gte, ilike, is, or, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../../db/schema.js";
import { adminAuditLogs, errorLogs } from "../../../db/schema.js";
import { recordAudit } from "../../lib/admin-log.js";
import { pruneAnalytics, RAW_RETENTION_DAYS } from "../../lib/analytics.js";
import { getEnvChecklist } from "../../lib/env-checklist.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { getDb } from "../../queries/connection.js";
import { likePattern, PAGE_SIZE, pageInput, query } from "./shared.js";

const TABLES = Object.values(schema as Record<string, unknown>)
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => ({ name: getTableConfig(table).name, table }));

export async function listAudit(filter: {
  search: string;
  action?: string;
  limit: number;
  offset: number;
}) {
  const pattern = likePattern(filter.search);
  const where = and(
    filter.search
      ? or(
          ilike(adminAuditLogs.actorEmail, pattern),
          ilike(adminAuditLogs.action, pattern),
          ilike(adminAuditLogs.targetType, pattern),
          ilike(adminAuditLogs.targetId, pattern),
          ilike(sql`${adminAuditLogs.metadata}::text`, pattern)
        )
      : undefined,
    filter.action ? eq(adminAuditLogs.action, filter.action) : undefined
  );
  const [rows, [total]] = await Promise.all([
    getDb()
      .select()
      .from(adminAuditLogs)
      .where(where)
      .orderBy(desc(adminAuditLogs.id))
      .limit(filter.limit)
      .offset(filter.offset),
    getDb().select({ count: count() }).from(adminAuditLogs).where(where),
  ]);
  return { rows, total: total?.count ?? 0 };
}

export async function countRecentErrors(): Promise<number> {
  const [row] = await getDb()
    .select({ count: count() })
    .from(errorLogs)
    .where(gte(errorLogs.createdAt, new Date(Date.now() - 86_400_000)));
  return row?.count ?? 0;
}

export const systemRouter = createRouter({
  health: adminQuery.query(async () => {
    const startedMs = performance.now();
    await getDb().execute(sql`select 1`);
    const latencyMs = Math.round(performance.now() - startedMs);
    const [tables, [size]] = await Promise.all([
      query<{ name: string; count: number }>(
        sql`select name, count from (${sql.join(
          TABLES.map(({ name, table }) => sql`select ${name}::text as name, count(*)::int as count from ${table}`),
          sql` union all `
        )}) t order by count desc, name`
      ),
      query<{ size: string }>(sql`select pg_size_pretty(pg_database_size(current_database())) as size`),
    ]);
    return {
      latencyMs,
      databaseSize: size?.size ?? null,
      tables,
      retentionDays: RAW_RETENTION_DAYS,
      env: getEnvChecklist(),
    };
  }),

  errors: adminQuery.query(() =>
    getDb().select().from(errorLogs).orderBy(desc(errorLogs.id)).limit(50)
  ),

  audit: adminQuery
    .input(pageInput.extend({ action: z.string().max(64).optional() }))
    .query(async ({ input }) => {
      const [result, actions] = await Promise.all([
        listAudit({ ...input, limit: PAGE_SIZE, offset: (input.page - 1) * PAGE_SIZE }),
        getDb()
          .selectDistinct({ action: adminAuditLogs.action })
          .from(adminAuditLogs)
          .orderBy(adminAuditLogs.action),
      ]);
      return { ...result, pageSize: PAGE_SIZE, actions: actions.map((row) => row.action) };
    }),

  prune: adminQuery.mutation(async ({ ctx }) => {
    const { deleted } = await pruneAnalytics();
    await recordAudit({
      actorEmail: ctx.adminSession.email,
      action: "analytics.prune",
      targetType: "page_views",
      metadata: { deleted },
    });
    return { deleted };
  }),
});
