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
    instance = drizzle(client, {
      schema: fullSchema,
    });
  }
  return instance;
}