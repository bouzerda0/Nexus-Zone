CREATE TABLE IF NOT EXISTS announcements (
  id serial PRIMARY KEY,
  discord_message_id varchar(64) NOT NULL UNIQUE,
  author_name varchar(255) NOT NULL,
  author_avatar text,
  content text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  embeds jsonb NOT NULL DEFAULT '[]'::jsonb,
  published_at timestamp NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS announcements_discord_message_id_idx ON announcements (discord_message_id);
CREATE INDEX IF NOT EXISTS announcements_published_at_idx ON announcements (published_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON announcements TO authenticated;
GRANT SELECT ON announcements TO anon;
GRANT USAGE ON SEQUENCE announcements_id_seq TO authenticated, anon;
