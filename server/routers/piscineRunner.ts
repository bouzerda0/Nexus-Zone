import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  authedQuery,
  createRouter,
  rateLimitedAuthedMutation,
  strictRateLimitedAuthedMutation,
} from "../middleware.js";
import {
  enqueueExerciseSubmission,
  executeExerciseSubmission,
  getExerciseRunnerDescriptor,
} from "../lib/piscine-runner/engine.js";
import { globalExecutionQueue, ExecutionQueueError } from "../lib/piscine-runner/queue.js";
import {
  MAX_SOURCE_CODE_BYTES,
  resolveExerciseTarget,
} from "../lib/piscine-runner/runtime-registry.js";
import {
  MAX_WORKSPACE_FILES,
  WorkspaceValidationError,
  validateWorkspaceFiles,
} from "../lib/piscine-runner/workspace.js";
import {
  deleteSavedWorkspace,
  getSavedWorkspace,
  listExecutionHistory,
  listSavedWorkspacesForSlugs,
  recordExecutionHistory,
  upsertSavedWorkspace,
} from "../lib/piscine-runner/workspace-store.js";
import { globalSuiteManager } from "../lib/piscine-runner/suite-runner.js";

const RunnerLanguageSchema = z.enum(["rust", "go", "javascript", "java"]);

function getUserKey(ctx: { user?: { id?: number; intraId?: number; login?: string } }): string {
  const u = ctx.user;
  if (u?.intraId && u.intraId > 0) return `intra:${u.intraId}`;
  if (u?.id && u.id > 0) return `user:${u.id}`;
  return `login:${u?.login || "anon"}`;
}

export const piscineRunnerRouter = createRouter({
  getDescriptor: authedQuery
    .input(
      z.object({
        exerciseName: z.string().min(1).max(120),
        exerciseSlug: z.string().min(1).max(120).optional(),
        trackKey: z.string().max(64).optional(),
        expectedFiles: z.array(z.string().max(160)).max(20).optional(),
        languageOverride: RunnerLanguageSchema.optional(),
      })
    )
    .query(async ({ input }) => {
      return getExerciseRunnerDescriptor({
        exerciseName: input.exerciseName,
        exerciseSlug: input.exerciseSlug,
        trackKey: input.trackKey,
        expectedFiles: input.expectedFiles,
        languageOverride: input.languageOverride,
      });
    }),

  getWorkspace: authedQuery
    .input(
      z.object({
        language: RunnerLanguageSchema,
        exerciseSlug: z.string().min(1).max(120),
      })
    )
    .query(async ({ input, ctx }) => {
      try {
        return await getSavedWorkspace({
          userKey: getUserKey(ctx),
          trackKey: input.language,
          exerciseSlug: input.exerciseSlug,
        });
      } catch (err: unknown) {
        if (err instanceof WorkspaceValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: err.message });
        }
        throw err;
      }
    }),

  saveWorkspace: rateLimitedAuthedMutation
    .input(
      z.object({
        language: RunnerLanguageSchema,
        exerciseSlug: z.string().min(1).max(120),
        objectId: z.number().int().positive().nullable().optional(),
        files: z.record(z.string().max(160), z.string().max(MAX_SOURCE_CODE_BYTES)),
        activeFile: z.string().min(1).max(160),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        validateWorkspaceFiles(input.files, false);
        return await upsertSavedWorkspace({
          userKey: getUserKey(ctx),
          trackKey: input.language,
          exerciseSlug: input.exerciseSlug,
          objectId: input.objectId ?? null,
          files: input.files,
          activeFile: input.activeFile,
        });
      } catch (err: unknown) {
        if (err instanceof WorkspaceValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: err.message });
        }
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "Failed to save workspace.",
        });
      }
    }),

  resetWorkspace: rateLimitedAuthedMutation
    .input(
      z.object({
        language: RunnerLanguageSchema,
        exerciseSlug: z.string().min(1).max(120),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        await deleteSavedWorkspace({
          userKey: getUserKey(ctx),
          trackKey: input.language,
          exerciseSlug: input.exerciseSlug,
        });
        return { ok: true };
      } catch (err: unknown) {
        if (err instanceof WorkspaceValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: err.message });
        }
        throw err;
      }
    }),

  getExecutionHistory: authedQuery
    .input(
      z.object({
        language: RunnerLanguageSchema.optional(),
        exerciseSlug: z.string().min(1).max(120).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      return listExecutionHistory({
        userKey: getUserKey(ctx),
        trackKey: input.language,
        exerciseSlug: input.exerciseSlug,
        limit: input.limit,
      });
    }),

  enqueueRun: strictRateLimitedAuthedMutation
    .input(
      z.object({
        exerciseName: z.string().min(1).max(120),
        exerciseSlug: z.string().min(1).max(120).optional(),
        trackKey: z.string().max(64).optional(),
        language: RunnerLanguageSchema,
        mode: z.enum(["run", "submit"]).optional(),
        sourceCode: z
          .string()
          .max(MAX_SOURCE_CODE_BYTES, "Source code exceeds 64 KB limit.")
          .default(""),
        files: z
          .record(z.string().max(160), z.string().max(MAX_SOURCE_CODE_BYTES))
          .optional(),
        mainCode: z.string().max(MAX_SOURCE_CODE_BYTES).optional(),
        runArgs: z.array(z.string().max(128)).max(16).optional(),
        expectedFiles: z.array(z.string().max(160)).max(20).optional(),
        allowedFunctions: z.array(z.string().max(64)).max(40).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const userKey = getUserKey(ctx);
      if (input.files && Object.keys(input.files).length > MAX_WORKSPACE_FILES) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Workspace cannot exceed ${MAX_WORKSPACE_FILES} files.`,
        });
      }
      if (!input.sourceCode.trim() && (!input.files || Object.keys(input.files).length === 0)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Please enter code before running tests.",
        });
      }
      try {
        return enqueueExerciseSubmission(
          {
            userKey,
            exerciseName: input.exerciseName,
            exerciseSlug: input.exerciseSlug,
            trackKey: input.trackKey,
            language: input.language,
            mode: input.mode,
            sourceCode: input.sourceCode,
            files: input.files,
            mainCode: input.mainCode,
            runArgs: input.runArgs,
            expectedFiles: input.expectedFiles,
            allowedFunctions: input.allowedFunctions,
          },
          {},
          async (result) => {
            await recordExecutionHistory({
              userKey,
              trackKey: result.language,
              exerciseSlug: result.exerciseSlug,
              scope: "exercise",
              jobId: result.jobId,
              mode: result.mode ?? input.mode ?? "submit",
              status: result.status,
              passedCount: result.summary.passed,
              failedCount: result.summary.failed,
              totalCount: result.summary.total,
              durationMs: result.durationMs,
              errorSummary:
                result.compilationError ||
                result.runtimeError ||
                result.internalMessage ||
                null,
            });
          }
        );
      } catch (err: unknown) {
        if (err instanceof WorkspaceValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: err.message });
        }
        if (err instanceof ExecutionQueueError) {
          throw new TRPCError({
            code: err.code === "QUEUE_FULL" ? "TOO_MANY_REQUESTS" : "CONFLICT",
            message: err.message,
          });
        }
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "Failed to queue exercise test run.",
        });
      }
    }),

  getJobStatus: authedQuery
    .input(z.object({ jobId: z.string().min(1).max(100) }))
    .query(({ input, ctx }) => {
      const job = globalExecutionQueue.getJob(input.jobId, getUserKey(ctx));
      if (!job) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Test execution job not found.",
        });
      }
      return job;
    }),

  enqueueSuiteRun: strictRateLimitedAuthedMutation
    .input(
      z.object({
        scope: z.enum(["checkpoint", "quest"]),
        suiteName: z.string().min(1).max(160),
        trackKey: z.string().min(1).max(64),
        language: RunnerLanguageSchema,
        exercises: z
          .array(
            z.object({
              objectId: z.number().int().positive().nullable().optional(),
              exerciseName: z.string().min(1).max(120),
              expectedFiles: z.array(z.string().max(160)).max(20).optional(),
              allowedFunctions: z.array(z.string().max(64)).max(40).optional(),
            })
          )
          .min(1, "No exercises provided for test suite.")
          .max(30, "A suite run supports at most 30 exercises at once."),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const userKey = getUserKey(ctx);
      try {
        return globalSuiteManager.createAndStartSuite({
          userKey,
          scope: input.scope,
          suiteName: input.suiteName,
          trackKey: input.trackKey,
          language: input.language,
          exercises: input.exercises,
          loadSavedWorkspaces: (slugs) =>
            listSavedWorkspacesForSlugs({
              userKey,
              trackKey: input.language,
              exerciseSlugs: slugs,
            }),
          executeExercise: (opts) =>
            executeExerciseSubmission({
              userKey,
              exerciseName: opts.exerciseName,
              exerciseSlug: opts.exerciseSlug,
              trackKey: opts.trackKey,
              language: opts.language,
              mode: "submit",
              sourceCode: opts.sourceCode,
              files: opts.files,
              expectedFiles: opts.expectedFiles,
              allowedFunctions: opts.allowedFunctions,
            }),
          onFinished: async (suiteResult) => {
            const suiteSlug = resolveExerciseTarget({
              exerciseName: input.suiteName,
              trackKey: input.trackKey,
              languageOverride: input.language,
            }).exerciseSlug || input.suiteName.slice(0, 80);

            await recordExecutionHistory({
              userKey,
              trackKey: suiteResult.language,
              exerciseSlug: suiteSlug,
              scope: suiteResult.scope,
              jobId: suiteResult.suiteJobId,
              mode: "submit",
              status: suiteResult.status,
              passedCount: suiteResult.passedExercises,
              failedCount:
                suiteResult.failedExercises + suiteResult.notSubmittedExercises,
              totalCount: suiteResult.totalExercises,
              durationMs: suiteResult.durationMs,
              errorSummary: suiteResult.internalMessage,
            }).catch(() => {});
          },
        });
      } catch (err: unknown) {
        throw new TRPCError({
          code: "CONFLICT",
          message: err instanceof Error ? err.message : "Failed to start suite execution.",
        });
      }
    }),

  getSuiteStatus: authedQuery
    .input(z.object({ suiteJobId: z.string().min(1).max(120) }))
    .query(({ input, ctx }) => {
      const suite = globalSuiteManager.getSuiteJob(input.suiteJobId, getUserKey(ctx));
      if (!suite) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Suite test execution job not found.",
        });
      }
      return suite;
    }),
});
