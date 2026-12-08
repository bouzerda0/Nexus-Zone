import crypto from "node:crypto";
import type { ExerciseExecutionResult, ExecutionStatus } from "./types.js";

export class ExecutionQueueError extends Error {
  readonly code: "QUEUE_FULL" | "USER_LIMIT" | "NOT_FOUND";
  constructor(
    code: "QUEUE_FULL" | "USER_LIMIT" | "NOT_FOUND",
    message: string
  ) {
    super(message);
    this.name = "ExecutionQueueError";
    this.code = code;
  }
}

export interface ExecutionQueueOptions {
  maxConcurrent?: number;
  maxQueued?: number;
  maxActivePerUser?: number;
  retentionMs?: number;
}

interface StoredJob {
  userKey: string;
  result: ExerciseExecutionResult;
  task: () => Promise<ExerciseExecutionResult>;
}

export class ExecutionQueue {
  private readonly maxConcurrent: number;
  private readonly maxQueued: number;
  private readonly maxActivePerUser: number;
  private readonly retentionMs: number;

  private activeCount = 0;
  private readonly waitingIds: string[] = [];
  private readonly jobs = new Map<string, StoredJob>();

  constructor(opts: ExecutionQueueOptions = {}) {
    this.maxConcurrent = opts.maxConcurrent ?? 2;
    this.maxQueued = opts.maxQueued ?? 12;
    this.maxActivePerUser = opts.maxActivePerUser ?? 3;
    this.retentionMs = opts.retentionMs ?? 15 * 60_000;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [jobId, entry] of this.jobs.entries()) {
      const status = entry.result.status;
      if (status !== "Queued" && status !== "Running") {
        const finished = entry.result.finishedAt
          ? new Date(entry.result.finishedAt).getTime()
          : 0;
        if (finished > 0 && now - finished > this.retentionMs) {
          this.jobs.delete(jobId);
        }
      }
    }
  }

  private countUserActive(userKey: string): number {
    let count = 0;
    for (const entry of this.jobs.values()) {
      if (
        entry.userKey === userKey &&
        (entry.result.status === "Queued" || entry.result.status === "Running")
      ) {
        count++;
      }
    }
    return count;
  }

  private refreshQueuePositions(): void {
    this.waitingIds.forEach((id, idx) => {
      const entry = this.jobs.get(id);
      if (entry && entry.result.status === "Queued") {
        entry.result.queuePosition = idx + 1;
      }
    });
  }

  enqueue(
    initial: Omit<ExerciseExecutionResult, "jobId" | "status" | "queuePosition" | "createdAt">,
    userKey: string,
    task: () => Promise<ExerciseExecutionResult>
  ): ExerciseExecutionResult {
    this.pruneExpired();

    if (this.waitingIds.length >= this.maxQueued) {
      throw new ExecutionQueueError(
        "QUEUE_FULL",
        "The test execution queue is currently full. Please retry in a few seconds."
      );
    }

    if (this.countUserActive(userKey) >= this.maxActivePerUser) {
      throw new ExecutionQueueError(
        "USER_LIMIT",
        "You already have active test runs in progress. Wait for one to finish before submitting another."
      );
    }

    const jobId = crypto.randomUUID();
    const initialStatus: ExecutionStatus = "Queued";
    const result: ExerciseExecutionResult = {
      ...initial,
      jobId,
      status: initialStatus,
      queuePosition: this.waitingIds.length + 1,
      createdAt: new Date().toISOString(),
    };

    this.jobs.set(jobId, { userKey, result: { ...result }, task });
    this.waitingIds.push(jobId);
    this.refreshQueuePositions();

    // Schedule drain asynchronously on next microtask so callers observe Queued cleanly
    queueMicrotask(() => {
      this.drain();
    });

    return { ...this.jobs.get(jobId)!.result };
  }

  private drain(): void {
    while (this.activeCount < this.maxConcurrent && this.waitingIds.length > 0) {
      const nextId = this.waitingIds.shift()!;
      const entry = this.jobs.get(nextId);
      if (!entry) continue;

      this.activeCount++;
      entry.result = {
        ...entry.result,
        status: "Running",
        queuePosition: null,
        startedAt: new Date().toISOString(),
      };
      this.refreshQueuePositions();

      void this.executeEntry(nextId, entry);
    }
  }

  private async executeEntry(jobId: string, entry: StoredJob): Promise<void> {
    try {
      const finalResult = await entry.task();
      entry.result = {
        ...finalResult,
        jobId,
        queuePosition: null,
        createdAt: entry.result.createdAt,
        startedAt: entry.result.startedAt,
        finishedAt: finalResult.finishedAt || new Date().toISOString(),
      };
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Unexpected test runner error.";
      entry.result = {
        ...entry.result,
        status: "Internal Error",
        queuePosition: null,
        internalMessage: msg,
        finishedAt: new Date().toISOString(),
      };
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.drain();
    }
  }

  getJob(jobId: string, userKey: string): ExerciseExecutionResult | null {
    this.pruneExpired();
    const entry = this.jobs.get(jobId);
    if (!entry || entry.userKey !== userKey) {
      return null;
    }
    return { ...entry.result };
  }

  getStats() {
    return {
      activeCount: this.activeCount,
      queuedCount: this.waitingIds.length,
      maxConcurrent: this.maxConcurrent,
      maxQueued: this.maxQueued,
    };
  }
}

export const globalExecutionQueue = new ExecutionQueue();
