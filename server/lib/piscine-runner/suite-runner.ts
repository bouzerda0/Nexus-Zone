import crypto from "node:crypto";
import { resolveExerciseTarget } from "./runtime-registry.js";
import type {
  ExecutionStatus,
  ExerciseExecutionResult,
  RunnerLanguage,
  RunnerRuntimeMode,
  SuiteExecutionResult,
  SuiteExerciseResult,
  SuiteScope,
  WorkspaceSnapshot,
} from "./types.js";

export interface SuiteExerciseTargetInput {
  objectId?: number | null;
  exerciseName: string;
  expectedFiles?: string[];
  allowedFunctions?: string[];
  filesOverride?: Record<string, string>;
}

/**
 * Pure aggregation rule:
 * - A suite is NEVER marked "Passed" if any exercise is Not Submitted, Failed,
 *   Compilation Error, Timeout, or Internal Error.
 * - Any Internal Error bubbles to "Internal Error".
 */
export function aggregateSuiteOutcome(params: {
  exercises: SuiteExerciseResult[];
  runtimeUnavailable?: boolean;
}): {
  status: ExecutionStatus;
  passedExercises: number;
  failedExercises: number;
  notSubmittedExercises: number;
} {
  const { exercises, runtimeUnavailable = false } = params;
  let passedExercises = 0;
  let failedExercises = 0;
  let notSubmittedExercises = 0;
  let hasInternalError = runtimeUnavailable;
  let hasTimeoutOnly = false;

  for (const ex of exercises) {
    if (ex.status === "Passed") {
      passedExercises += 1;
    } else if (ex.status === "Not Submitted") {
      notSubmittedExercises += 1;
    } else if (ex.status === "Internal Error") {
      hasInternalError = true;
      failedExercises += 1;
    } else if (ex.status === "Timeout") {
      hasTimeoutOnly = true;
      failedExercises += 1;
    } else {
      failedExercises += 1;
    }
  }

  let status: ExecutionStatus = "Idle";
  if (hasInternalError) {
    status = "Internal Error";
  } else if (exercises.length === 0) {
    status = "Failed";
  } else if (passedExercises === exercises.length) {
    status = "Passed";
  } else if (hasTimeoutOnly && failedExercises === 1 && notSubmittedExercises === 0 && passedExercises === exercises.length - 1) {
    status = "Timeout";
  } else {
    status = "Failed";
  }

  return {
    status,
    passedExercises,
    failedExercises,
    notSubmittedExercises,
  };
}

export function extractSubmittableFilesForExercise(params: {
  savedFiles: Record<string, string>;
  targetFile: string;
  language: RunnerLanguage;
}): { hasSolution: boolean; sourceCode: string; files: Record<string, string> } {
  const entries = Object.entries(params.savedFiles || {}).filter(
    ([name, content]) =>
      typeof content === "string" &&
      content.trim().length > 0 &&
      name.toLowerCase() !== "exerciserunner.java"
  );

  if (entries.length === 0) {
    return { hasSolution: false, sourceCode: "", files: {} };
  }

  const files = Object.fromEntries(entries);
  const primary = files[params.targetFile] ?? entries[0][1];
  return {
    hasSolution: true,
    sourceCode: primary,
    files,
  };
}

export interface SuiteExecutionStoreJob {
  userKey: string;
  result: SuiteExecutionResult;
}

export class SuiteExecutionManager {
  private readonly jobs = new Map<string, SuiteExecutionStoreJob>();
  private readonly activeSuitesByUser = new Map<string, number>();

  createAndStartSuite(params: {
    userKey: string;
    scope: SuiteScope;
    suiteName: string;
    trackKey: string;
    language: RunnerLanguage;
    exercises: SuiteExerciseTargetInput[];
    loadSavedWorkspaces: (slugs: string[]) => Promise<Map<string, WorkspaceSnapshot>>;
    executeExercise: (opts: {
      exerciseName: string;
      exerciseSlug: string;
      trackKey: string;
      language: RunnerLanguage;
      sourceCode: string;
      files: Record<string, string>;
      expectedFiles?: string[];
      allowedFunctions?: string[];
    }) => Promise<ExerciseExecutionResult>;
    onFinished?: (result: SuiteExecutionResult) => Promise<void> | void;
  }): SuiteExecutionResult {
    const activeForUser = this.activeSuitesByUser.get(params.userKey) ?? 0;
    if (activeForUser >= 1) {
      throw new Error("A suite test run is already in progress. Please wait for it to finish.");
    }

    const suiteJobId = `suite-${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();

    const resolvedTargets = params.exercises.map((item) => {
      const resolved = resolveExerciseTarget({
        exerciseName: item.exerciseName,
        trackKey: params.trackKey,
        expectedFiles: item.expectedFiles,
        languageOverride: params.language,
      });
      return {
        input: item,
        resolved,
      };
    });

    const initialExercises: SuiteExerciseResult[] = resolvedTargets.map(({ input, resolved }) => ({
      objectId: input.objectId ?? null,
      exerciseName: input.exerciseName,
      exerciseSlug: resolved.exerciseSlug,
      status: "Queued",
      durationMs: null,
      summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: null,
      stdout: "",
      stderr: "",
    }));

    const initialResult: SuiteExecutionResult = {
      suiteJobId,
      scope: params.scope,
      suiteName: params.suiteName,
      language: params.language,
      runtimeMode: "unavailable",
      status: "Running",
      totalExercises: initialExercises.length,
      completedExercises: 0,
      passedExercises: 0,
      failedExercises: 0,
      notSubmittedExercises: 0,
      durationMs: null,
      internalMessage: null,
      exercises: initialExercises,
      createdAt,
      finishedAt: null,
    };

    this.jobs.set(suiteJobId, {
      userKey: params.userKey,
      result: structuredClone(initialResult),
    });
    this.activeSuitesByUser.set(params.userKey, activeForUser + 1);

    void this.runSuiteTask(suiteJobId, resolvedTargets, params).finally(() => {
      const current = this.activeSuitesByUser.get(params.userKey) ?? 1;
      if (current <= 1) {
        this.activeSuitesByUser.delete(params.userKey);
      } else {
        this.activeSuitesByUser.set(params.userKey, current - 1);
      }
    });

    return structuredClone(initialResult);
  }

  private async runSuiteTask(
    suiteJobId: string,
    resolvedTargets: Array<{
      input: SuiteExerciseTargetInput;
      resolved: ReturnType<typeof resolveExerciseTarget>;
    }>,
    params: {
      userKey: string;
      scope: SuiteScope;
      suiteName: string;
      trackKey: string;
      language: RunnerLanguage;
      loadSavedWorkspaces: (slugs: string[]) => Promise<Map<string, WorkspaceSnapshot>>;
      executeExercise: (opts: {
        exerciseName: string;
        exerciseSlug: string;
        trackKey: string;
        language: RunnerLanguage;
        sourceCode: string;
        files: Record<string, string>;
        expectedFiles?: string[];
        allowedFunctions?: string[];
      }) => Promise<ExerciseExecutionResult>;
      onFinished?: (result: SuiteExecutionResult) => Promise<void> | void;
    }
  ): Promise<void> {
    const startedMs = Date.now();
    const jobEntry = this.jobs.get(suiteJobId);
    if (!jobEntry) return;

    try {
      const slugs = resolvedTargets
        .map((t) => t.resolved.exerciseSlug)
        .filter(Boolean);
      const savedMap = await params.loadSavedWorkspaces(slugs);

      let runtimeMode: RunnerRuntimeMode = "unavailable";
      let runtimeUnavailableMsg: string | null = null;
      let sawRuntimeUnavailable = false;
      let nextIndex = 0;
      let completedCount = 0;

      const updateRunningTotals = () => {
        const evaluated = jobEntry.result.exercises.filter(
          (ex) => ex.status !== "Queued" && ex.status !== "Running"
        );
        const agg = aggregateSuiteOutcome({
          exercises: evaluated,
          runtimeUnavailable: sawRuntimeUnavailable,
        });
        jobEntry.result.completedExercises = completedCount;
        jobEntry.result.passedExercises = agg.passedExercises;
        jobEntry.result.failedExercises = agg.failedExercises;
        jobEntry.result.notSubmittedExercises = agg.notSubmittedExercises;
        jobEntry.result.runtimeMode = runtimeMode;
      };

      const workerCount = Math.min(3, Math.max(1, resolvedTargets.length));
      const runWorker = async () => {
        while (true) {
          const i = nextIndex;
          nextIndex += 1;
          if (i >= resolvedTargets.length) return;

          const { input, resolved } = resolvedTargets[i];
          const saved = savedMap.get(resolved.exerciseSlug);
          const mergedFiles = input.filesOverride ?? saved?.files ?? {};

          const extracted = extractSubmittableFilesForExercise({
            savedFiles: mergedFiles,
            targetFile: resolved.targetFile,
            language: params.language,
          });

          if (!extracted.hasSolution) {
            jobEntry.result.exercises[i] = {
              objectId: input.objectId ?? null,
              exerciseName: input.exerciseName,
              exerciseSlug: resolved.exerciseSlug,
              status: "Not Submitted",
              durationMs: 0,
              summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
              tests: [],
              compilationError: null,
              runtimeError: null,
              internalMessage:
                "No saved code found for this exercise yet. Open it in the IDE and save your solution first.",
              stdout: "",
              stderr: "",
            };
          } else {
            jobEntry.result.exercises[i].status = "Running";
            const execRes = await params.executeExercise({
              exerciseName: input.exerciseName,
              exerciseSlug: resolved.exerciseSlug,
              trackKey: params.trackKey,
              language: params.language,
              sourceCode: extracted.sourceCode,
              files: extracted.files,
              expectedFiles: input.expectedFiles,
              allowedFunctions: input.allowedFunctions,
            });

            if (execRes.runtimeMode && execRes.runtimeMode !== "unavailable") {
              runtimeMode = execRes.runtimeMode;
            }
            if (execRes.runtimeMode === "unavailable") {
              sawRuntimeUnavailable = true;
              runtimeUnavailableMsg = execRes.internalMessage || runtimeUnavailableMsg;
            }

            jobEntry.result.exercises[i] = {
              objectId: input.objectId ?? null,
              exerciseName: input.exerciseName,
              exerciseSlug: resolved.exerciseSlug,
              status: execRes.status,
              durationMs: execRes.durationMs,
              summary: execRes.summary,
              tests: execRes.tests,
              compilationError: execRes.compilationError,
              runtimeError: execRes.runtimeError,
              internalMessage: execRes.internalMessage,
              stdout: execRes.stdout,
              stderr: execRes.stderr,
            };
          }

          completedCount += 1;
          updateRunningTotals();
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      const finalAgg = aggregateSuiteOutcome({
        exercises: jobEntry.result.exercises,
        runtimeUnavailable: sawRuntimeUnavailable,
      });

      jobEntry.result.status = finalAgg.status;
      jobEntry.result.passedExercises = finalAgg.passedExercises;
      jobEntry.result.failedExercises = finalAgg.failedExercises;
      jobEntry.result.notSubmittedExercises = finalAgg.notSubmittedExercises;
      jobEntry.result.runtimeMode = runtimeMode;
      jobEntry.result.internalMessage = runtimeUnavailableMsg;
      jobEntry.result.durationMs = Date.now() - startedMs;
      jobEntry.result.finishedAt = new Date().toISOString();

      await params.onFinished?.(structuredClone(jobEntry.result));
    } catch (err: unknown) {
      jobEntry.result.status = "Internal Error";
      jobEntry.result.internalMessage =
        err instanceof Error ? err.message : "Unexpected suite execution error.";
      jobEntry.result.durationMs = Date.now() - startedMs;
      jobEntry.result.finishedAt = new Date().toISOString();
    }
  }

  getSuiteJob(suiteJobId: string, userKey: string): SuiteExecutionResult | null {
    const entry = this.jobs.get(suiteJobId);
    if (!entry || entry.userKey !== userKey) return null;
    return structuredClone(entry.result);
  }
}

export const globalSuiteManager = new SuiteExecutionManager();
