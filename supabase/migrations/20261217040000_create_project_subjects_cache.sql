CREATE TABLE IF NOT EXISTS "project_subjects_cache" (
  "slug" text PRIMARY KEY,
  "source_url" text NOT NULL,
  "content" text NOT NULL,
  "fetched_at" timestamptz NOT NULL DEFAULT now()
);
