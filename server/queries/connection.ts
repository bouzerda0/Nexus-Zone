import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../lib/env.js";
import * as schema from "../../db/schema.js";
import * as relations from "../../db/relations.js";

const fullSchema = { ...schema, ...relations };

let instance: ReturnType<typeof drizzle<typeof fullSchema>>;

/**
 * Create a Drizzle ORM instance backed by postgres.js.
 *
 * The `postgres` driver handles connection pooling, SSL, and query
 * pipelining natively — no manual URL parsing is required.
 *
 * For Neon serverless Postgres the connection string is all that's needed;
 * the driver negotiates SSL automatically when the host ends in `.neon.tech`.
 */
export function getDb() {
  if (!instance) {
    const client = postgres(env.databaseUrl, {
      max: 1,              // serverless: keep pool tiny
      idle_timeout: 20,    // close idle connections after 20s
      connect_timeout: 10, // 10s connection timeout
    });

    // Run missing migrations on startup
    (async () => {
      try {
        console.log("[DB Migration] Checking users table columns...");
        await client.unsafe(`
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "total_xp" integer DEFAULT 0;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "level" numeric(5, 2) DEFAULT '0';
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cohort" varchar(50);
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "skills_data" jsonb;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "projects_data" jsonb;
        `);
        console.log("[DB Migration] Users table columns checked and updated successfully.");
      } catch (err) {
        console.error("[DB Migration] Failed to add columns:", err);
      }
    })();

    instance = drizzle(client, {
      schema: fullSchema,
    });
  }
  return instance;
}