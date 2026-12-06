import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../lib/env.js";
import * as schema from "../../db/schema.js";
import * as relations from "../../db/relations.js";

const fullSchema = { ...schema, ...relations };

type DbInstance = ReturnType<typeof drizzle<typeof fullSchema>>;

let instance: DbInstance | undefined;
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
    if (!env.databaseUrl) {
      console.warn("[AI Studio] DATABASE_URL not configured — using in-memory database mock");
      instance = createMockDb();
      return instance;
    }

    try {
      const client = postgres(env.databaseUrl, {
        max: 1,
        idle_timeout: 20,
        connect_timeout: 10,
      });

      // Run missing migrations on startup
      (async () => {
        try {
          console.log("[DB Migration] Checking users table columns...");
          await client.unsafe(`
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "total_xp" integer DEFAULT 0;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "level" numeric(5, 2) DEFAULT '0';
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cohort" varchar(50);
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "skills_data" jsonb;
            ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "projects_data" jsonb;
          `);
          console.log("[DB Migration] Users table columns checked and updated successfully.");
        } catch (err) {
          console.warn("[DB Migration] Skipped startup migration:", err);
        }
      })();

      instance = drizzle(client, {
        schema: fullSchema,
      });
    } catch (err) {
      console.warn("[AI Studio] Database not connected — using in-memory database mock:", err);
      instance = createMockDb();
    }
  }
  return instance;
}