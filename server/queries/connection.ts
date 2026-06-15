import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2";
import { env } from "../lib/env.js";
import * as schema from "../../db/schema.js"; // تأكد من عدد الـ ../
import * as relations from "../../db/relations.js";

const fullSchema = { ...schema, ...relations };

let instance: ReturnType<typeof drizzle<typeof fullSchema>>;

/**
 * Strip the `ssl-mode` query parameter from a MySQL connection URL and return
 * the cleaned URL plus the appropriate `ssl` config object for mysql2.
 *
 * Cloud providers (Aiven, PlanetScale, …) often add `?ssl-mode=REQUIRED` to
 * the connection string but mysql2 doesn't recognise that key — it expects the
 * `ssl` option to be passed separately as a config object.
 */
function parseDatabaseUrl(raw: string) {
  try {
    const url = new URL(raw);
    const sslMode = url.searchParams.get("ssl-mode");
    url.searchParams.delete("ssl-mode");

    // Determine ssl config from the ssl-mode value
    const needsSsl =
      sslMode && ["REQUIRED", "VERIFY_CA", "VERIFY_IDENTITY", "PREFERRED"].includes(sslMode.toUpperCase());

    return {
      cleanUrl: url.toString(),
      ssl: needsSsl ? { rejectUnauthorized: sslMode!.toUpperCase() !== "REQUIRED" } : undefined,
    };
  } catch {
    // If URL parsing fails, return as-is
    return { cleanUrl: raw, ssl: undefined };
  }
}

export function getDb() {
  if (!instance) {
    const { cleanUrl, ssl } = parseDatabaseUrl(env.databaseUrl);
    const pool = mysql.createPool({
      uri: cleanUrl,
      connectTimeout: 2000, // 2s connection timeout to prevent 504 timeouts
      ...(ssl ? { ssl } : {}),
    });
    instance = drizzle(pool, {
      mode: "default",
      schema: fullSchema,
    });
  }
  return instance;
}