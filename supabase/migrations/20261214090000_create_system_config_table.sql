CREATE TABLE IF NOT EXISTS system_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Stores runtime secrets (e.g. Discord credentials). Only server-side access
-- through the database connection is intended; deny PostgREST/anon access.
ALTER TABLE system_config ENABLE ROW LEVEL SECURITY;

-- Example: set Discord credentials used when the host environment does not
-- define DISCORD_BOT_TOKEN / DISCORD_CHANNEL_ID.
-- INSERT INTO system_config (key, value)
-- VALUES ('DISCORD_BOT_TOKEN', 'your-bot-token')
-- ON CONFLICT (key)
-- DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
