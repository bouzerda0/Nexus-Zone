import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../lib/env.js";
import * as schema from "../../db/schema.js";
import * as relations from "../../db/relations.js";

const fullSchema = { ...schema, ...relations };

type DbInstance = ReturnType<typeof drizzle<typeof fullSchema>>;

let instance: DbInstance | undefined;
let startupSchemaPromise: Promise<void> | null = null;
let startupSchemaDone = false;
let mockIdCounter = 1;

function createMockDb(): DbInstance {
  const createChain = (
    kind: "select" | "insert" | "update" | "delete",
    initialPayload?: Record<string, unknown>,
  ) => {
    let payload: Record<string, unknown> = initialPayload ?? {};
    let hasReturning = false;

    const resolveResult = () => {
      if ((kind === "insert" || kind === "update") && hasReturning) {
        return [
          {
            id: mockIdCounter++,
            ...payload,
            createdAt: payload.createdAt ?? new Date(),
            updatedAt: payload.updatedAt ?? new Date(),
          },
        ];
      }
      return [];
    };

    const chain: Record<string, unknown> = {
      then(onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(resolveResult()).then(onFulfilled, onRejected);
      },
      catch(onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(resolveResult()).catch(onRejected);
      },
      finally(onFinally?: () => void) {
        return Promise.resolve(resolveResult()).finally(onFinally);
      },
    };

    const passthrough = () => proxy;
    const proxy: unknown = new Proxy(chain, {
      get(target, prop) {
        if (prop in target) return target[prop as string];
        if (prop === "values" || prop === "set") {
          return (data: Record<string, unknown> | Array<Record<string, unknown>>) => {
            const first = Array.isArray(data) ? data[0] : data;
            if (first && typeof first === "object") {
              payload = { ...payload, ...first };
            }
            return proxy;
          };
        }
        if (prop === "returning") {
          return () => {
            hasReturning = true;
            return proxy;
          };
        }
        return passthrough;
      },
    });

    return proxy;
  };

  const noOpModel = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    create: async (d?: { data?: Record<string, unknown> }) => d?.data ?? {},
    update: async (d?: { data?: Record<string, unknown> }) => d?.data ?? {},
    delete: async () => ({}),
  };

  const mockDb: Record<string, unknown> = {
    select: () => createChain("select"),
    selectDistinct: () => createChain("select"),
    insert: () => createChain("insert"),
    update: () => createChain("update"),
    delete: () => createChain("delete"),
    execute: async () => [],
    transaction: async (fn: (tx: DbInstance) => Promise<unknown>) =>
      fn(mockDb as unknown as DbInstance),
    query: new Proxy({}, { get: () => noOpModel }),
  };

  return mockDb as unknown as DbInstance;
}

/**
 * Create a Drizzle ORM instance backed by postgres.js, falling back to an
 * in-memory stub when DATABASE_URL is unset or unreachable.
 */
export function getDb(): DbInstance {
  if (!instance) {
    const isValidPostgresUrl =
      !!env.databaseUrl &&
      (env.databaseUrl.startsWith("postgres://") || env.databaseUrl.startsWith("postgresql://"));

    if (!isValidPostgresUrl) {
      instance = createMockDb();
      return instance;
    }

    try {
      new URL(env.databaseUrl);
      const poolMax = Math.max(4, Number(process.env.PG_POOL_MAX || 10) || 10);
      const client = postgres(env.databaseUrl, {
        max: poolMax,
        idle_timeout: 20,
        connect_timeout: 10,
      });

      // Run missing migrations on startup
      startupSchemaPromise = (async () => {
        try {
          await client.unsafe(`
            CREATE TABLE IF NOT EXISTS "piscine_workspaces" (
              "id" serial PRIMARY KEY,
              "user_key" varchar(128) NOT NULL,
              "track_key" varchar(32) NOT NULL,
              "exercise_slug" varchar(128) NOT NULL,
              "object_id" integer,
              "files" jsonb NOT NULL,
              "active_file" varchar(160) NOT NULL,
              "created_at" timestamp NOT NULL DEFAULT now(),
              "updated_at" timestamp NOT NULL DEFAULT now()
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "piscine_workspace_user_track_ex_idx"
              ON "piscine_workspaces" ("user_key", "track_key", "exercise_slug");
            CREATE TABLE IF NOT EXISTS "piscine_execution_history" (
              "id" serial PRIMARY KEY,
              "user_key" varchar(128) NOT NULL,
              "track_key" varchar(32) NOT NULL,
              "exercise_slug" varchar(128) NOT NULL,
              "scope" varchar(24) NOT NULL DEFAULT 'exercise',
              "job_id" varchar(128) NOT NULL,
              "mode" varchar(16) NOT NULL,
              "status" varchar(32) NOT NULL,
              "passed_count" integer NOT NULL DEFAULT 0,
              "failed_count" integer NOT NULL DEFAULT 0,
              "total_count" integer NOT NULL DEFAULT 0,
              "duration_ms" integer,
              "error_summary" text,
              "created_at" timestamp NOT NULL DEFAULT now()
            );
          `);
        } catch (err) {
          console.error("[DB] Startup piscine_workspaces migration error:", err);
        }

        try {
          await client.unsafe(`
            CREATE TABLE IF NOT EXISTS "system_config" (
              "key" text PRIMARY KEY,
              "value" text NOT NULL,
              "updated_at" timestamptz DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS "user_card_profiles" (
              "user_login" varchar(128) PRIMARY KEY,
              "headline" varchar(60),
              "bio" varchar(160),
              "github_url" varchar(255),
              "linkedin_url" varchar(255),
              "portfolio_url" varchar(255),
              "custom_links" jsonb NOT NULL DEFAULT '[]'::jsonb,
              "updated_at" timestamptz NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS "project_subjects_cache" (
              "slug" text PRIMARY KEY,
              "source_url" text NOT NULL,
              "content" text NOT NULL,
              "fetched_at" timestamptz NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS "piscine_outcomes" (
              "user_login" text NOT NULL,
              "piscine_key" text NOT NULL,
              "event_id" integer,
              "level" real,
              "status" text NOT NULL,
              "source" text NOT NULL,
              "updated_at" timestamptz NOT NULL DEFAULT now(),
              PRIMARY KEY ("user_login", "piscine_key")
            );
            CREATE TABLE IF NOT EXISTS "piscine_snapshots" (
              "event_id" integer NOT NULL,
              "phase" text NOT NULL CHECK ("phase" IN ('start', 'final')),
              "user_login" text NOT NULL,
              "module_level" integer,
              "piscine_level" integer,
              "captured_at" timestamptz NOT NULL DEFAULT now(),
              PRIMARY KEY ("event_id", "phase", "user_login")
            );
            CREATE INDEX IF NOT EXISTS "piscine_snapshots_event_phase_idx"
              ON "piscine_snapshots" ("event_id", "phase");
            CREATE TABLE IF NOT EXISTS "piscine_snapshot_state" (
              "event_id" integer PRIMARY KEY,
              "start_captured_at" timestamptz,
              "final_updated_at" timestamptz,
              "is_locked" boolean NOT NULL DEFAULT false
            );
            CREATE TABLE IF NOT EXISTS "user_project_outcomes" (
              "user_login" text NOT NULL,
              "user_id" integer NOT NULL,
              "path" text NOT NULL,
              "object_name" text NOT NULL,
              "grade" real,
              "is_done" boolean NOT NULL DEFAULT false,
              "outcome" text NOT NULL CHECK ("outcome" IN ('validated', 'failed', 'pending')),
              "source" text NOT NULL CHECK ("source" IN ('latest_progress', 'audit')),
              "synced_at" timestamptz NOT NULL DEFAULT now(),
              PRIMARY KEY ("user_login", "path")
            );
            CREATE INDEX IF NOT EXISTS "user_project_outcomes_object_name_idx"
              ON "user_project_outcomes" ("object_name");
            CREATE TABLE IF NOT EXISTS "group_audit_cache" (
              "audit_id" integer PRIMARY KEY,
              "group_id" integer NOT NULL,
              "path" text NOT NULL,
              "auditor_login" text NOT NULL,
              "grade" real,
              "end_at" timestamptz,
              "synced_at" timestamptz NOT NULL DEFAULT now()
            );
            CREATE INDEX IF NOT EXISTS "group_audit_cache_group_id_idx"
              ON "group_audit_cache" ("group_id");
          `);
        } catch (err) {
          console.error("[DB] Startup system_config migration error:", err);
        }

        try {
          await client.unsafe(`
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "total_xp" integer DEFAULT 0;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "level" numeric(5, 2) DEFAULT '0';
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cohort" varchar(50);
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "skills_data" jsonb;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "projects_data" jsonb;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "intra_jwt_sealed" text;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "intra_jwt_stale" boolean NOT NULL DEFAULT false;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_audit_sync_at" timestamp;
          `);
        } catch {
          // Ignore if users table has not been created yet
        }

        try {
          await client.unsafe(`
            CREATE TABLE IF NOT EXISTS "notifications" (
              "id" serial PRIMARY KEY,
              "userId" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
              "login" varchar(255),
              "senderId" integer REFERENCES "users"("id") ON DELETE SET NULL,
              "type" varchar(64) NOT NULL,
              "title" varchar(255) NOT NULL DEFAULT 'Notification',
              "message" text NOT NULL DEFAULT '',
              "link" varchar(512),
              "external_id" varchar(255),
              "metadata" jsonb DEFAULT '{}'::jsonb,
              "postId" integer REFERENCES "squad_posts"("id") ON DELETE CASCADE,
              "isRead" boolean NOT NULL DEFAULT false,
              "createdAt" timestamp NOT NULL DEFAULT now()
            );
            ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "login" varchar(255);
            ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "title" varchar(255) NOT NULL DEFAULT 'Notification';
            ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "message" text NOT NULL DEFAULT '';
            ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "link" varchar(512);
            ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "external_id" varchar(255);
            ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
            ALTER TABLE "notifications" ALTER COLUMN "senderId" DROP NOT NULL;
            ALTER TABLE "notifications" ALTER COLUMN "postId" DROP NOT NULL;
            CREATE INDEX IF NOT EXISTS "notifications_user_id_idx" ON "notifications" ("userId");
            CREATE INDEX IF NOT EXISTS "notifications_login_idx" ON "notifications" ("login");
            CREATE UNIQUE INDEX IF NOT EXISTS "notifications_user_external_id_unique"
              ON "notifications" ("userId", "external_id")
              WHERE "external_id" IS NOT NULL;
          `);
        } catch (err) {
          console.error("[DB] Startup notifications migration error:", err);
        }

        try {
          await client.unsafe(`
            CREATE TABLE IF NOT EXISTS "announcements" (
              "id" serial PRIMARY KEY,
              "discord_message_id" varchar(64) NOT NULL UNIQUE,
              "author_name" varchar(255) NOT NULL,
              "author_avatar" text,
              "content" text NOT NULL DEFAULT '',
              "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb,
              "embeds" jsonb NOT NULL DEFAULT '[]'::jsonb,
              "published_at" timestamp NOT NULL,
              "created_at" timestamp NOT NULL DEFAULT now()
            );
            CREATE INDEX IF NOT EXISTS "announcements_published_at_idx"
              ON "announcements" ("published_at" DESC);
            CREATE TABLE IF NOT EXISTS "announcements_meta" (
              "id" integer PRIMARY KEY DEFAULT 1,
              "last_synced_at" timestamp NOT NULL DEFAULT now()
            );
          `);
        } catch (err) {
          console.error("[DB] Startup announcements migration error:", err);
        }
      })().finally(() => {
        startupSchemaDone = true;
      });

      instance = drizzle(client, {
        schema: fullSchema,
      });
    } catch {
      instance = createMockDb();
    }
  }
  return instance;
}

export function setDbForTesting(db: DbInstance | undefined): void {
  instance = db;
}

export async function ensureStartupSchema(): Promise<void> {
  if (startupSchemaDone) return;
  getDb();
  if (!startupSchemaPromise || startupSchemaDone) return;
  await Promise.race([
    startupSchemaPromise,
    new Promise<void>((resolve) => setTimeout(resolve, 2500)),
  ]);
}