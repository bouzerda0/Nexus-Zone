import { eq } from "drizzle-orm";
import * as schema from "../../db/schema.js";
import type { InsertUser } from "../../db/schema.js";
import { getDb } from "./connection.js";
import { env } from "../lib/env.js";

export async function findUserByIntraId(intraId: number) {
  const rows = await getDb()
    .select()
    .from(schema.users)
    .where(eq(schema.users.intraId, intraId))
    .limit(1);
  return rows[0];
}

export async function upsertUser(data: InsertUser) {
  const values = { ...data };
  const updateSet: Partial<InsertUser> = {
    lastSignInAt: new Date(),
    ...data,
  };

  await getDb()
    .insert(schema.users)
    .values(values)
    .onConflictDoUpdate({
      target: schema.users.intraId,
      set: updateSet,
    });
}
