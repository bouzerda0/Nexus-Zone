import "dotenv/config";
import postgres from "postgres";

const CHANNEL_ID_RE = /^\d{5,32}$/;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

/**
 * Seeds the Neon PostgreSQL `system_config` table with Discord credentials from
 * the local environment so production can read them at runtime without Vercel
 * dashboard environment variables. Secrets are never printed in full.
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv("DATABASE_URL");
  const botToken = requireEnv("DISCORD_BOT_TOKEN");
  const channelId = requireEnv("DISCORD_CHANNEL_ID");
  if (!CHANNEL_ID_RE.test(channelId)) {
    throw new Error(
      "DISCORD_CHANNEL_ID must be a valid Discord snowflake ID (5-32 digits)."
    );
  }

  const sql = postgres(databaseUrl, {
    max: 1,
    connect_timeout: 15,
    onnotice: () => {},
  });

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS system_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `;

    const entries: Array<[string, string]> = [
      ["DISCORD_BOT_TOKEN", botToken],
      ["DISCORD_CHANNEL_ID", channelId],
    ];

    for (const [key, value] of entries) {
      await sql`
        INSERT INTO system_config (key, value, updated_at)
        VALUES (${key}, ${value}, NOW())
        ON CONFLICT (key)
        DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
    }

    const rows = await sql<Array<{ key: string; value: string }>>`
      SELECT key, value
      FROM system_config
      WHERE key IN ('DISCORD_BOT_TOKEN', 'DISCORD_CHANNEL_ID')
      ORDER BY key
    `;

    console.log(
      `[system_config] Upserted ${rows.length} keys: ${rows
        .map((row) => row.key)
        .join(", ")}`
    );
    for (const row of rows) {
      console.log(`  ${row.key}: <set (${row.value.length} chars)>`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(
    "[system_config] Seeding failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
