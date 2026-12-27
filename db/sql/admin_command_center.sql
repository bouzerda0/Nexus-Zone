-- Admin command center: analytics, audit log and operations tables.
-- Additive and idempotent: creates new tables only, never alters existing ones.

BEGIN;

CREATE TABLE IF NOT EXISTS "page_views" (
  "id" bigserial PRIMARY KEY,
  "visitor_hash" varchar(32) NOT NULL,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "path" varchar(160) NOT NULL,
  "module" varchar(32) NOT NULL,
  "referrer" varchar(120),
  "device" varchar(16) NOT NULL,
  "browser" varchar(24) NOT NULL,
  "os" varchar(24) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "page_views_created_at_idx" ON "page_views" ("created_at");
CREATE INDEX IF NOT EXISTS "page_views_user_created_idx" ON "page_views" ("user_id", "created_at");

CREATE TABLE IF NOT EXISTS "analytics_daily" (
  "day" date NOT NULL,
  "module" varchar(32) NOT NULL,
  "views" integer NOT NULL,
  "visitors" integer NOT NULL,
  PRIMARY KEY ("day", "module")
);

CREATE TABLE IF NOT EXISTS "user_activity" (
  "user_id" integer PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "last_seen_at" timestamptz,
  "login_count" integer NOT NULL DEFAULT 0,
  "suspended_at" timestamptz
);

CREATE TABLE IF NOT EXISTS "login_events" (
  "id" serial PRIMARY KEY,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "method" varchar(16) NOT NULL,
  "device" varchar(16) NOT NULL,
  "browser" varchar(24) NOT NULL,
  "os" varchar(24) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "login_events_created_at_idx" ON "login_events" ("created_at");
CREATE INDEX IF NOT EXISTS "login_events_user_created_idx" ON "login_events" ("user_id", "created_at");

CREATE TABLE IF NOT EXISTS "admin_audit_logs" (
  "id" serial PRIMARY KEY,
  "actor_email" varchar(320) NOT NULL,
  "action" varchar(64) NOT NULL,
  "target_type" varchar(64) NOT NULL,
  "target_id" varchar(255),
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "admin_audit_logs_created_at_idx" ON "admin_audit_logs" ("created_at");

CREATE OR REPLACE FUNCTION "admin_audit_logs_immutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "admin_audit_logs_no_change" ON "admin_audit_logs";
CREATE TRIGGER "admin_audit_logs_no_change"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "admin_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "admin_audit_logs_immutable"();

CREATE TABLE IF NOT EXISTS "announcement_sync_runs" (
  "id" serial PRIMARY KEY,
  "trigger" varchar(16) NOT NULL,
  "ok" boolean NOT NULL,
  "duration_ms" integer NOT NULL,
  "fetched" integer NOT NULL DEFAULT 0,
  "inserted" integer NOT NULL DEFAULT 0,
  "updated" integer NOT NULL DEFAULT 0,
  "removed" integer NOT NULL DEFAULT 0,
  "retry_after_ms" integer,
  "message" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "announcement_sync_runs_created_at_idx" ON "announcement_sync_runs" ("created_at");

CREATE TABLE IF NOT EXISTS "hidden_announcements" (
  "discord_message_id" varchar(64) PRIMARY KEY,
  "hidden_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "error_logs" (
  "id" serial PRIMARY KEY,
  "source" varchar(120) NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "error_logs_created_at_idx" ON "error_logs" ("created_at");

COMMIT;
