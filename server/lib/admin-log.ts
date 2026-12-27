import { adminAuditLogs, errorLogs } from "../../db/schema.js";
import { getDb } from "../queries/connection.js";

const REDACTED = "[redacted]";

/** Removes credentials and personal tokens from text before it is stored or shown. */
export function sanitizeLogText(raw: string): string {
  return raw
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]*@[^\s"']*/gi, REDACTED)
    .replace(/\beyJ[\w-]+\.[\w-]+(\.[\w-]*)?/g, REDACTED)
    .replace(/\b(authorization|cookie|set-cookie)["']?\s*[:=][^\n]*/gi, `$1: ${REDACTED}`)
    .replace(/\b(bearer|basic|bot)\s+[\w.~+/=-]{8,}/gi, `$1 ${REDACTED}`)
    .replace(
      /\b([\w-]*(?:password|passwd|secret|token|api[_-]?key|session)[\w-]*)["']?\s*[:=]\s*["']?[^\s"',;}]+/gi,
      `$1=${REDACTED}`
    )
    .replace(/\b[\w-]{40,}\b/g, REDACTED)
    .replace(/\s*\bparams:[\s\S]*$/i, "")
    .slice(0, 500);
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return "Unknown error";
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
  return `${error.message}${cause}`;
}

/** Stores a sanitized backend error; never throws. */
export async function recordError(source: string, error: unknown): Promise<void> {
  try {
    await getDb()
      .insert(errorLogs)
      .values({ source: source.slice(0, 120), message: sanitizeLogText(errorText(error)) });
  } catch {
    // The database may be what is failing.
  }
}

export interface AuditEntry {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

type AuditWriter = Pick<ReturnType<typeof getDb>, "insert">;

/** Throws on failure, so an action run in the same transaction is rolled back if unaudited. */
export async function recordAudit(entry: AuditEntry, db: AuditWriter = getDb()): Promise<void> {
  await db.insert(adminAuditLogs).values({
    ...entry,
    targetId: entry.targetId?.slice(0, 255) ?? null,
    metadata: entry.metadata ?? {},
  });
}
