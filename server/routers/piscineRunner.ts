import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  authedQuery,
  createRouter,
  strictRateLimitedAuthedMutation,
} from "../middleware.js";
import {
  enqueueExerciseSubmission,
  getExerciseRunnerDescriptor,
} from "../lib/piscine-runner/engine.js";
import { globalExecutionQueue, ExecutionQueueError } from "../lib/piscine-runner/queue.js";
import { MAX_SOURCE_CODE_BYTES } from "../lib/piscine-runner/runtime-registry.js";
import { WorkspaceValidationError } from "../lib/piscine-runner/workspace.js";

const RunnerLanguageSchema = z.enum(["rust", "go", "javascript"]);

function getUserKey(ctx: { user?: { id?: number; intraId?: number; login?: string } }): string {
  const u = ctx.user;
  return `${u?.intraId ?? 0}:${u?.id ?? 0}:${u?.login || "anon"}`;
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
          .min(1, "Please enter code before running tests.")
          .max(MAX_SOURCE_CODE_BYTES, "Source code exceeds 64 KB limit."),
        mainCode: z.string().max(MAX_SOURCE_CODE_BYTES).optional(),
        runArgs: z.array(z.string().max(128)).max(16).optional(),
        expectedFiles: z.array(z.string().max(160)).max(20).optional(),
        allowedFunctions: z.array(z.string().max(64)).max(40).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        return enqueueExerciseSubmission({
          userKey: getUserKey(ctx),
          exerciseName: input.exerciseName,
          exerciseSlug: input.exerciseSlug,
          trackKey: input.trackKey,
          language: input.language,
          mode: input.mode,
          sourceCode: input.sourceCode,
          mainCode: input.mainCode,
          runArgs: input.runArgs,
          expectedFiles: input.expectedFiles,
          allowedFunctions: input.allowedFunctions,
        });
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
});
