import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../queries/connection.js";
import type { RowSet } from "../../lib/admin-modules.js";

export const PAGE_SIZE = 25;
export const EXPORT_LIMIT = 5_000;
export const RANGES = ["24h", "7d", "30d", "90d", "all"] as const;
export type Range = (typeof RANGES)[number];

export const rangeInput = z.object({ range: z.enum(RANGES).default("30d") });
export const pageInput = z.object({
  page: z.number().int().min(1).max(10_000).default(1),
  search: z.string().trim().max(100).default(""),
});

export type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function query<T extends Record<string, unknown>>(
  statement: SQL,
  db: Pick<Db, "execute"> = getDb()
): Promise<T[]> {
  return [...(await db.execute(statement))] as T[];
}

export const likePattern = (search: string) => `%${search.replace(/[\\%_]/g, "\\$&")}%`;

/** Never returned to the browser: credentials, plus bulky blobs. */
const OMITTED_KEYS = sql.raw(
  "'{intra_jwt_sealed,endpoint,p256dh,auth,files,skills_data,projects_data}'::text[]"
);
export const rowJson = (table: RowSet["table"]) => sql`to_jsonb(${table}.*) - ${OMITTED_KEYS}`;

export type LinkedRows = { label: string; count: number; rows: Record<string, unknown>[] | null };

/** Counts each row set in one round trip, optionally with a sample of its rows. */
export async function countRows(
  sets: RowSet[],
  options: { sample?: number; db?: Pick<Db, "execute"> } = {}
): Promise<LinkedRows[]> {
  if (sets.length === 0) return [];
  const { sample = 0, db } = options;
  return query<LinkedRows>(
    sql.join(
      sets.map(
        ({ label, table, where }) => sql`(
          select ${label}::text as label,
            (select count(*)::int from ${table} where ${where}) as count,
            ${
              sample > 0
                ? sql`(select jsonb_agg(r.row) from (select ${rowJson(table)} as row from ${table} where ${where} limit ${sample}) r)`
                : sql`null::jsonb`
            } as rows
        )`
      ),
      sql` union all `
    ),
    db
  );
}

export async function deleteRows(tx: Tx, sets: RowSet[]): Promise<void> {
  for (const { table, where } of sets) {
    await tx.execute(sql`delete from ${table} where ${where}`);
  }
}
