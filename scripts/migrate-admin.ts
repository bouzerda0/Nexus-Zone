import "dotenv/config";
import { readFile } from "node:fs/promises";
import postgres from "postgres";

/** Applies db/sql/admin_command_center.sql (additive, idempotent) to DATABASE_URL. */
async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");

  const file = new URL("../db/sql/admin_command_center.sql", import.meta.url);
  const sql = postgres(databaseUrl, {
    max: 1,
    connect_timeout: 15,
    onnotice: () => {},
  });
  try {
    await sql.unsafe(await readFile(file, "utf8"));
    console.log("Admin command center tables are ready.");
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
