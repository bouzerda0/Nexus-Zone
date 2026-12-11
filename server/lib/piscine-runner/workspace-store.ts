import { and, desc, eq, inArray } from "drizzle-orm";
import {
  piscineExecutionHistory,
  piscineWorkspaces,
} from "../../../db/schema.js";
import { env } from "../../lib/env.js";
import { ensureStartupSchema, getDb } from "../../queries/connection.js";
import type {
  ExecutionHistoryEntry,
  ExecutionStatus,
  RunnerLanguage,
  SuiteScope,
  WorkspaceSnapshot,
} from "./types.js";
import { validateExerciseSlug, validateWorkspaceFiles } from "./workspace.js";

const memoryWorkspaceStore = new Map<string, WorkspaceSnapshot>();
const memoryHistoryStore: Array<ExecutionHistoryEntry & { userKey: string }> = [];
let memoryHistoryId = 1;

function hasRealDatabase(): boolean {
  const url = (env.databaseUrl ?? "").trim();
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function makeMemoryKey(userKey: string, trackKey: RunnerLanguage, exerciseSlug: string): string {
  return `${userKey}::${trackKey}::${exerciseSlug}`;
}

export async function getSavedWorkspace(params: {
  userKey: string;
  trackKey: RunnerLanguage;
  exerciseSlug: string;
}): Promise<WorkspaceSnapshot | null> {
  const slug = validateExerciseSlug(params.exerciseSlug);
  if (!hasRealDatabase()) {
    return memoryWorkspaceStore.get(makeMemoryKey(params.userKey, params.trackKey, slug)) ?? null;
  }

  await ensureStartupSchema();
  const db = getDb();
  const [row] = await db
    .select()
    .from(piscineWorkspaces)
    .where(
      and(
        eq(piscineWorkspaces.userKey, params.userKey),
        eq(piscineWorkspaces.trackKey, params.trackKey),
        eq(piscineWorkspaces.exerciseSlug, slug)
      )
    )
    .limit(1);

  if (!row) return null;
  return {
    trackKey: params.trackKey,
    exerciseSlug: row.exerciseSlug,
    objectId: row.objectId ?? null,
    files: (row.files as Record<string, string>) || {},
    activeFile: row.activeFile,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function upsertSavedWorkspace(params: {
  userKey: string;
  trackKey: RunnerLanguage;
  exerciseSlug: string;
  objectId?: number | null;
  files: Record<string, string>;
  activeFile: string;
}): Promise<WorkspaceSnapshot> {
  const slug = validateExerciseSlug(params.exerciseSlug);
  const cleanFiles = validateWorkspaceFiles(params.files, false);
  const fileNames = Object.keys(cleanFiles);
  if (fileNames.length === 0) {
    throw new Error("Workspace must include at least one file.");
  }
  const activeFile = cleanFiles[params.activeFile] !== undefined
    ? params.activeFile
    : fileNames[0];

  if (!hasRealDatabase()) {
    const snap: WorkspaceSnapshot = {
      trackKey: params.trackKey,
      exerciseSlug: slug,
      objectId: params.objectId ?? null,
      files: cleanFiles,
      activeFile,
      updatedAt: new Date().toISOString(),
    };
    memoryWorkspaceStore.set(makeMemoryKey(params.userKey, params.trackKey, slug), snap);
    return snap;
  }

  await ensureStartupSchema();
  const db = getDb();
  const now = new Date();
  const [row] = await db
    .insert(piscineWorkspaces)
    .values({
      userKey: params.userKey,
      trackKey: params.trackKey,
      exerciseSlug: slug,
      objectId: params.objectId ?? null,
      files: cleanFiles,
      activeFile,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        piscineWorkspaces.userKey,
        piscineWorkspaces.trackKey,
        piscineWorkspaces.exerciseSlug,
      ],
      set: {
        objectId: params.objectId ?? null,
        files: cleanFiles,
        activeFile,
        updatedAt: now,
      },
    })
    .returning();

  return {
    trackKey: params.trackKey,
    exerciseSlug: row.exerciseSlug,
    objectId: row.objectId ?? null,
    files: (row.files as Record<string, string>) || cleanFiles,
    activeFile: row.activeFile,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteSavedWorkspace(params: {
  userKey: string;
  trackKey: RunnerLanguage;
  exerciseSlug: string;
}): Promise<void> {
  const slug = validateExerciseSlug(params.exerciseSlug);
  if (!hasRealDatabase()) {
    memoryWorkspaceStore.delete(makeMemoryKey(params.userKey, params.trackKey, slug));
    return;
  }

  await ensureStartupSchema();
  const db = getDb();
  await db
    .delete(piscineWorkspaces)
    .where(
      and(
        eq(piscineWorkspaces.userKey, params.userKey),
        eq(piscineWorkspaces.trackKey, params.trackKey),
        eq(piscineWorkspaces.exerciseSlug, slug)
      )
    );
}

export async function listSavedWorkspacesForSlugs(params: {
  userKey: string;
  trackKey: RunnerLanguage;
  exerciseSlugs: string[];
}): Promise<Map<string, WorkspaceSnapshot>> {
  const slugs = Array.from(
    new Set(params.exerciseSlugs.map((s) => validateExerciseSlug(s)))
  );
  const result = new Map<string, WorkspaceSnapshot>();
  if (slugs.length === 0) return result;

  if (!hasRealDatabase()) {
    for (const slug of slugs) {
      const snap = memoryWorkspaceStore.get(
        makeMemoryKey(params.userKey, params.trackKey, slug)
      );
      if (snap) result.set(slug, snap);
    }
    return result;
  }

  await ensureStartupSchema();
  const db = getDb();
  const rows = await db
    .select()
    .from(piscineWorkspaces)
    .where(
      and(
        eq(piscineWorkspaces.userKey, params.userKey),
        eq(piscineWorkspaces.trackKey, params.trackKey),
        inArray(piscineWorkspaces.exerciseSlug, slugs)
      )
    );

  for (const row of rows) {
    result.set(row.exerciseSlug, {
      trackKey: params.trackKey,
      exerciseSlug: row.exerciseSlug,
      objectId: row.objectId ?? null,
      files: (row.files as Record<string, string>) || {},
      activeFile: row.activeFile,
      updatedAt: row.updatedAt.toISOString(),
    });
  }
  return result;
}

export async function recordExecutionHistory(params: {
  userKey: string;
  trackKey: RunnerLanguage;
  exerciseSlug: string;
  scope?: "exercise" | SuiteScope;
  jobId: string;
  mode: string;
  status: ExecutionStatus;
  passedCount: number;
  failedCount: number;
  totalCount: number;
  durationMs: number | null;
  errorSummary?: string | null;
}): Promise<void> {
  const scope = params.scope ?? "exercise";
  const summary = params.errorSummary ? params.errorSummary.slice(0, 1200) : null;

  if (!hasRealDatabase()) {
    memoryHistoryStore.unshift({
      id: memoryHistoryId++,
      userKey: params.userKey,
      trackKey: params.trackKey,
      exerciseSlug: params.exerciseSlug,
      scope,
      jobId: params.jobId,
      mode: params.mode,
      status: params.status,
      passedCount: params.passedCount,
      failedCount: params.failedCount,
      totalCount: params.totalCount,
      durationMs: params.durationMs,
      errorSummary: summary,
      createdAt: new Date().toISOString(),
    });
    if (memoryHistoryStore.length > 200) {
      memoryHistoryStore.length = 200;
    }
    return;
  }

  await ensureStartupSchema();
  const db = getDb();
  await db.insert(piscineExecutionHistory).values({
    userKey: params.userKey,
    trackKey: params.trackKey,
    exerciseSlug: params.exerciseSlug,
    scope,
    jobId: params.jobId,
    mode: params.mode,
    status: params.status,
    passedCount: params.passedCount,
    failedCount: params.failedCount,
    totalCount: params.totalCount,
    durationMs: params.durationMs,
    errorSummary: summary,
  });
}

export async function listExecutionHistory(params: {
  userKey: string;
  trackKey?: RunnerLanguage;
  exerciseSlug?: string;
  limit?: number;
}): Promise<ExecutionHistoryEntry[]> {
  const limit = Math.min(50, Math.max(1, params.limit ?? 15));

  if (!hasRealDatabase()) {
    return memoryHistoryStore
      .filter(
        (item) =>
          item.userKey === params.userKey &&
          (!params.trackKey || item.trackKey === params.trackKey) &&
          (!params.exerciseSlug || item.exerciseSlug === params.exerciseSlug)
      )
      .slice(0, limit)
      .map(({ userKey: _u, ...rest }) => rest);
  }

  await ensureStartupSchema();
  const db = getDb();
  const conditions = [eq(piscineExecutionHistory.userKey, params.userKey)];
  if (params.trackKey) {
    conditions.push(eq(piscineExecutionHistory.trackKey, params.trackKey));
  }
  if (params.exerciseSlug) {
    conditions.push(eq(piscineExecutionHistory.exerciseSlug, params.exerciseSlug));
  }

  const rows = await db
    .select()
    .from(piscineExecutionHistory)
    .where(and(...conditions))
    .orderBy(desc(piscineExecutionHistory.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    trackKey: row.trackKey,
    exerciseSlug: row.exerciseSlug,
    scope: (row.scope as ExecutionHistoryEntry["scope"]) || "exercise",
    jobId: row.jobId,
    mode: row.mode,
    status: row.status as ExecutionStatus,
    passedCount: row.passedCount,
    failedCount: row.failedCount,
    totalCount: row.totalCount,
    durationMs: row.durationMs ?? null,
    errorSummary: row.errorSummary ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}
