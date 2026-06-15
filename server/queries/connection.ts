import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2";
import { env } from "../lib/env.js";
import * as schema from "../../db/schema.js"; // تأكد من عدد الـ ../
import * as relations from "../../db/relations.js";

const fullSchema = { ...schema, ...relations };

let instance: ReturnType<typeof drizzle<typeof fullSchema>>;

/**
 * Known mysql2 connection options that are accepted as query‑string keys.
 * Anything NOT in this set is stripped from the URL before handing it to
 * mysql2, because unknown keys (e.g. `ssl-mode`, `channel_binding` added
 * by cloud providers like Aiven) cause warnings or outright failures.
 */
const KNOWN_MYSQL2_PARAMS = new Set([
  "charset",
  "timezone",
  "connectTimeout",
  "dateStrings",
  "debug",
  "flags",
  "multipleStatements",
  "typeCast",
  "supportBigNumbers",
  "bigNumberStrings",
  "decimalNumbers",
]);

/**
 * Strip query parameters from a MySQL connection URL that mysql2 does not
 * recognise and return the cleaned URL plus an `ssl` config object when the
 * original URL requested SSL.
 *
 * Cloud providers (Aiven, PlanetScale, …) commonly append keys such as
 * `ssl-mode=REQUIRED` or `channel_binding=…` which mysql2 rejects.
 */
function parseDatabaseUrl(raw: string) {
  try {
    const url = new URL(raw);

    // Capture ssl-mode before we wipe unknown params
    const sslMode = url.searchParams.get("ssl-mode");

    // Remove every query param that mysql2 doesn't understand
    for (const key of [...url.searchParams.keys()]) {
      if (!KNOWN_MYSQL2_PARAMS.has(key)) {
        url.searchParams.delete(key);
      }
    }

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
      connectTimeout: 5000, // 5s — Vercel serverless cold starts need a bit more time
      waitForConnections: true,
      connectionLimit: 1,   // serverless: keep pool tiny to avoid connection exhaustion
      ...(ssl ? { ssl } : {}),
    });
    instance = drizzle(pool, {
      mode: "default",
      schema: fullSchema,
    });
  }
  return instance;
}