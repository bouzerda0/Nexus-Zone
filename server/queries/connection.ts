import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../lib/env.js";
import * as schema from "../../db/schema.js";
import * as relations from "../../db/relations.js";

const fullSchema = { ...schema, ...relations };

type DbInstance = ReturnType<typeof drizzle<typeof fullSchema>>;

let instance: DbInstance | undefined;
let startupSchemaPromise: Promise<void> | null = null;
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
      const client = postgres(env.databaseUrl, {
        max: 1,
        idle_timeout: 20,
        connect_timeout: 10,
      });

      // Run missing migrations on startup
      startupSchemaPromise = (async () => {
        try {
          await client.unsafe(`
            CREATE TABLE IF NOT EXISTS "campus_seats" (
              "seat_id" varchar(64) PRIMARY KEY,
              "building" integer NOT NULL,
              "row" varchar(16) NOT NULL,
              "position" integer NOT NULL,
              "login" varchar(255) NOT NULL,
              "full_name" varchar(255) NOT NULL,
              "avatar_url" text NOT NULL DEFAULT '',
              "is_auditor" boolean NOT NULL DEFAULT false,
              "updated_at" timestamp NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS "campus_map_meta" (
              "id" integer PRIMARY KEY DEFAULT 1,
              "last_synced_at" timestamp NOT NULL DEFAULT now()
            );
          `);
        } catch (err) {
          console.error("[DB] Startup campus_seats migration error:", err);
        }

        try {
          await client.unsafe(`
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "total_xp" integer DEFAULT 0;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "level" numeric(5, 2) DEFAULT '0';
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cohort" varchar(50);
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "skills_data" jsonb;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "projects_data" jsonb;
          `);
        } catch {
          // Ignore if users table has not been created yet
        }
      })();

      instance = drizzle(client, {
        schema: fullSchema,
      });
    } catch {
      instance = createMockDb();
    }
  }
  return instance;
}

export async function ensureStartupSchema(): Promise<void> {
  getDb();
  if (!startupSchemaPromise) return;
  await Promise.race([
    startupSchemaPromise,
    new Promise<void>((resolve) => setTimeout(resolve, 2500)),
  ]);
}