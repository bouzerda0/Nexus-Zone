import { TRPCError } from "@trpc/server";
import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { users } from "../../../db/schema.js";
import { recordAudit } from "../../lib/admin-log.js";
import { ADMIN_MODULES, dependentRows, findAdminModule, type AdminModule } from "../../lib/admin-modules.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { getDb } from "../../queries/connection.js";
import { countRows, deleteRows, likePattern, PAGE_SIZE, pageInput, query, rowJson } from "./shared.js";

const moduleInput = z.object({
  module: z.string().refine((key) => findAdminModule(key) !== undefined, "Unknown module"),
});
const selectionInput = moduleInput.extend({
  ids: z.array(z.string().max(255)).min(1).max(100),
});

function getModule(key: string): AdminModule {
  const module = findAdminModule(key);
  if (!module) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown module" });
  return module;
}

const idIn = (module: AdminModule, ids: string[]) => inArray(sql`${module.id}::text`, ids);

export interface ContentFilter {
  search: string;
  status?: string;
  sort: "newest" | "oldest" | "title";
}

function contentWhere(module: AdminModule, { search, status }: ContentFilter): SQL | undefined {
  const pattern = likePattern(search);
  return and(
    search
      ? or(
          ...module.search.map((column) => ilike(column, pattern)),
          module.owner ? ilike(users.login, pattern) : undefined
        )
      : undefined,
    status && module.status ? eq(sql`${module.status.column}::text`, status) : undefined
  );
}

export async function listContent(module: AdminModule, filter: ContentFilter, limit: number, offset = 0) {
  const order = {
    newest: desc(module.createdAt),
    oldest: asc(module.createdAt),
    title: asc(module.title),
  }[filter.sort];
  return getDb()
    .select({
      id: sql<string>`${module.id}::text`,
      title: sql<string>`${module.title}`,
      summary: sql<string>`${module.summary}`,
      status: module.status ? sql<string | null>`${module.status.column}::text` : sql<string | null>`null`,
      owner: module.owner ? sql<string | null>`${users.login}` : sql<string | null>`null`,
      createdAt: sql<Date>`${module.createdAt}`.mapWith(
        (value: unknown) => module.createdAt.mapFromDriverValue(value) as Date
      ),
    })
    .from(module.table)
    .leftJoin(users, module.owner ?? sql`false`)
    .where(contentWhere(module, filter))
    .orderBy(order)
    .limit(limit)
    .offset(offset);
}

export const contentRouter = createRouter({
  modules: adminQuery.query(async () => {
    const counts = await countRows(
      ADMIN_MODULES.map(({ label, table }) => ({ label, table, where: sql`true` }))
    );
    const byLabel = new Map(counts.map((row) => [row.label, row.count]));
    return ADMIN_MODULES.map(({ key, label, group, status }) => ({
      key,
      label,
      group,
      statuses: status?.values ?? [],
      canArchive: Boolean(status?.archived),
      count: byLabel.get(label) ?? 0,
    }));
  }),

  list: adminQuery
    .input(
      moduleInput.merge(pageInput).extend({
        status: z.string().max(32).optional(),
        sort: z.enum(["newest", "oldest", "title"]).default("newest"),
      })
    )
    .query(async ({ input }) => {
      const module = getModule(input.module);
      const [rows, [total]] = await Promise.all([
        listContent(module, input, PAGE_SIZE, (input.page - 1) * PAGE_SIZE),
        getDb()
          .select({ count: count() })
          .from(module.table)
          .leftJoin(users, module.owner ?? sql`false`)
          .where(contentWhere(module, input)),
      ]);
      return { rows, total: total?.count ?? 0, pageSize: PAGE_SIZE };
    }),

  detail: adminQuery
    .input(moduleInput.extend({ id: z.string().max(255) }))
    .query(async ({ input }) => {
      const module = getModule(input.module);
      const where = idIn(module, [input.id]);
      const [[record], linked] = await Promise.all([
        query<{ row: Record<string, unknown> }>(
          sql`select ${rowJson(module.table)} as row from ${module.table} where ${where}`
        ),
        countRows(dependentRows(module, where), { sample: 25 }),
      ]);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "Record not found" });
      return { row: record.row, linked };
    }),

  impact: adminQuery.input(selectionInput).query(async ({ input }) => {
    const module = getModule(input.module);
    const where = idIn(module, input.ids);
    return countRows([
      { label: module.label, table: module.table, where },
      ...dependentRows(module, where),
    ]);
  }),

  archive: adminQuery.input(selectionInput).mutation(async ({ input, ctx }) => {
    const module = getModule(input.module);
    const { status } = module;
    if (!status?.archived) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${module.label} cannot be archived` });
    }
    const changed = await getDb().transaction(async (tx) => {
      const rows = await tx.execute(
        sql`update ${module.table} set ${sql.identifier(status.column.name)} = ${status.archived} where ${idIn(module, input.ids)} returning 1`
      );
      await recordAudit(
        {
          actorEmail: ctx.adminSession.email,
          action: "content.archive",
          targetType: module.key,
          targetId: input.ids.join(","),
          metadata: { rows: rows.length, status: status.archived },
        },
        tx
      );
      return rows.length;
    });
    return { changed };
  }),

  delete: adminQuery.input(selectionInput).mutation(async ({ input, ctx }) => {
    const module = getModule(input.module);
    const where = idIn(module, input.ids);
    return getDb().transaction(async (tx) => {
      const sets = [
        ...dependentRows(module, where),
        { label: module.label, table: module.table, where },
      ];
      const counts = await countRows(sets, { db: tx });
      await deleteRows(tx, sets);
      const deleted = Object.fromEntries(counts.map((row) => [row.label, row.count]));
      await recordAudit(
        {
          actorEmail: ctx.adminSession.email,
          action: "content.delete",
          targetType: module.key,
          targetId: input.ids.join(","),
          metadata: { deleted },
        },
        tx
      );
      return { deleted };
    });
  }),
});
