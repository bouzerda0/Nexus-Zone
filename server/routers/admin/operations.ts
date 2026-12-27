import { TRPCError } from "@trpc/server";
import { ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { users } from "../../../db/schema.js";
import { recordAudit } from "../../lib/admin-log.js";
import { ADMIN_MODULES, findAdminModule } from "../../lib/admin-modules.js";
import { appStatusSchema, getAppStatus, saveAppStatus } from "../../lib/app-status.js";
import { toCsv } from "../../lib/csv.js";
import { HYGIENE_CHECKS } from "../../lib/data-hygiene.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { getDb } from "../../queries/connection.js";
import { trafficSeries } from "./analytics.js";
import { listContent } from "./content.js";
import { countRows, EXPORT_LIMIT, likePattern, query, RANGES } from "./shared.js";
import { listAudit } from "./system.js";
import { listUsers } from "./users.js";

const hygieneKey = z.object({ key: z.string().max(64) });

function getCheck(key: string) {
  const check = HYGIENE_CHECKS.find((item) => item.key === key);
  if (!check) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown check" });
  return check;
}

export const scanHygiene = () => countRows([...HYGIENE_CHECKS]);

async function exportRows(dataset: string, range: (typeof RANGES)[number]) {
  if (dataset === "users") {
    return listUsers({ search: "", sort: "joined" }, EXPORT_LIMIT);
  }
  if (dataset === "traffic") return (await trafficSeries(range)).points;
  if (dataset === "audit") {
    return (await listAudit({ search: "", limit: EXPORT_LIMIT, offset: 0 })).rows;
  }
  const module = findAdminModule(dataset);
  if (!module) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown dataset" });
  return listContent(module, { search: "", sort: "newest" }, EXPORT_LIMIT);
}

export const operationsRouter = createRouter({
  appStatus: adminQuery.query(getAppStatus),

  setAppStatus: adminQuery.input(appStatusSchema).mutation(async ({ input, ctx }) => {
    await recordAudit({
      actorEmail: ctx.adminSession.email,
      action: "app.status",
      targetType: "app",
      metadata: {
        maintenance: input.maintenance.enabled,
        banner: input.banner?.message ?? null,
        disabledModules: input.disabledModules,
      },
    });
    await saveAppStatus(input);
    return { success: true };
  }),

  hygiene: adminQuery.query(async () => {
    const counts = await scanHygiene();
    return HYGIENE_CHECKS.map(({ key, label, description, fix }, index) => ({
      key,
      label,
      description,
      fix: fix.type,
      module: fix.type === "review" ? fix.module : null,
      count: counts[index]?.count ?? 0,
    }));
  }),

  hygienePreview: adminQuery.input(hygieneKey).query(async ({ input }) => {
    const [result] = await countRows([getCheck(input.key)], { sample: 10 });
    return { count: result?.count ?? 0, rows: result?.rows ?? [] };
  }),

  hygieneFix: adminQuery.input(hygieneKey).mutation(async ({ input, ctx }) => {
    const { key, table, where, fix } = getCheck(input.key);
    if (fix.type === "review") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "This check needs manual review" });
    }
    return getDb().transaction(async (tx) => {
      const rows = await tx.execute(
        fix.type === "delete"
          ? sql`delete from ${table} where ${where} returning 1`
          : sql`update ${table} set ${sql.identifier(fix.column.name)} = ${fix.value} where ${where} returning 1`
      );
      await recordAudit(
        {
          actorEmail: ctx.adminSession.email,
          action: `hygiene.${fix.type}`,
          targetType: "hygiene",
          targetId: key,
          metadata: { rows: rows.length },
        },
        tx
      );
      return { changed: rows.length };
    });
  }),

  search: adminQuery
    .input(z.object({ term: z.string().trim().min(2).max(100) }))
    .query(async ({ input }) => {
      const pattern = likePattern(input.term);
      const [people, content] = await Promise.all([
        getDb()
          .select({ id: users.id, login: users.login, email: users.email })
          .from(users)
          .where(or(ilike(users.login, pattern), ilike(users.email, pattern)))
          .limit(6),
        query<{ module: string; id: string; title: string }>(
          sql.join(
            ADMIN_MODULES.map(
              (module) => sql`(
                select ${module.key}::text as module, ${module.id}::text as id, (${module.title})::text as title
                from ${module.table}
                where ${or(...module.search.map((column) => ilike(column, pattern)))}
                order by ${module.createdAt} desc limit 3
              )`
            ),
            sql` union all `
          )
        ),
      ]);
      return { people, content };
    }),

  export: adminQuery
    .input(
      z.object({
        dataset: z.string().max(32),
        format: z.enum(["csv", "json"]),
        range: z.enum(RANGES).default("30d"),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const rows = await exportRows(input.dataset, input.range);
      await recordAudit({
        actorEmail: ctx.adminSession.email,
        action: "data.export",
        targetType: input.dataset,
        metadata: { format: input.format, rows: rows.length },
      });
      return {
        filename: `nexus-${input.dataset}-${new Date().toISOString().slice(0, 10)}.${input.format}`,
        body: input.format === "csv" ? toCsv(rows) : JSON.stringify(rows, null, 2),
        rows: rows.length,
        truncated: rows.length === EXPORT_LIMIT,
      };
    }),
});
