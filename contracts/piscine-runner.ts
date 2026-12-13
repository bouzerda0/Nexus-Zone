export type RunnerLanguage = "rust" | "go" | "javascript" | "java";

export type ExecutionMode = "run" | "submit";

export type ExecutionStatus =
  | "Idle"
  | "Queued"
  | "Running"
  | "Passed"
  | "Failed"
  | "Compilation Error"
  | "Timeout"
  | "Internal Error";

export interface TestCaseResult {
  name: string;
  status: "passed" | "failed" | "skipped";
  message?: string;
}

export interface ExecutionSummary {
  total: number;
  passed: number;
  failed: number;
  ignored: number;
}

export interface ExecutionSecurityProfile {
  networkDisabled: boolean;
  readOnlyRootfs: boolean;
  nonRootUser: string;
  dropAllCapabilities: boolean;
  noNewPrivileges: boolean;
  cpus: string;
  memory: string;
  pidsLimit: number;
  timeoutMs: number;
}

export type RunnerRuntimeMode =
  | "docker"
  | "oci-sandbox"
  | "remote-worker"
  | "local"
  | "direct"
  | "unavailable";

export interface ExerciseExecutionResult {
  jobId: string;
  status: ExecutionStatus;
  mode?: ExecutionMode;
  runtimeMode?: RunnerRuntimeMode;
  language: RunnerLanguage;
  exerciseSlug: string;
  targetFile: string;
  dockerImage: string;
  durationMs: number | null;
  queuePosition: number | null;
  summary: ExecutionSummary;
  tests: TestCaseResult[];
  compilationError: string | null;
  runtimeError: string | null;
  stdout: string;
  stderr: string;
  internalMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  securityProfile: ExecutionSecurityProfile;
}

export interface ExerciseRunnerDescriptor {
  supported: boolean;
  runtimeMode?: RunnerRuntimeMode;
  language: RunnerLanguage | null;
  exerciseSlug: string;
  targetFile: string;
  starterCode: string;
  starterFiles?: Record<string, string>;
  mainFile: string | null;
  mainStarterCode: string;
  supportsMultiFile?: boolean;
  dockerImage: string | null;
  timeoutMs: number | null;
  dockerAvailable: boolean;
  dockerStatusMessage: string | null;
  supportedLanguages: Array<{
    language: RunnerLanguage;
    label: string;
    dockerImage: string;
    timeoutMs: number;
  }>;
}

export interface WorkspaceSnapshot {
  trackKey: RunnerLanguage;
  exerciseSlug: string;
  objectId: number | null;
  files: Record<string, string>;
  activeFile: string;
  updatedAt: string;
}

export interface ExecutionHistoryEntry {
  id: number;
  trackKey: string;
  exerciseSlug: string;
  scope: "exercise" | "checkpoint" | "quest";
  jobId: string;
  mode: string;
  status: ExecutionStatus;
  passedCount: number;
  failedCount: number;
  totalCount: number;
  durationMs: number | null;
  errorSummary: string | null;
  createdAt: string;
}

export type SuiteScope = "checkpoint" | "quest";

export type SuiteExerciseOutcomeStatus =
  | ExecutionStatus
  | "Not Submitted";

export interface SuiteExerciseResult {
  objectId?: number | null;
  exerciseName: string;
  exerciseSlug: string;
  status: SuiteExerciseOutcomeStatus;
  durationMs: number | null;
  summary: ExecutionSummary;
  tests: TestCaseResult[];
  compilationError: string | null;
  runtimeError: string | null;
  internalMessage: string | null;
  stdout: string;
  stderr: string;
}

export interface SuiteExecutionResult {
  suiteJobId: string;
  scope: SuiteScope;
  suiteName: string;
  language: RunnerLanguage;
  runtimeMode: RunnerRuntimeMode;
  status: ExecutionStatus;
  totalExercises: number;
  completedExercises: number;
  passedExercises: number;
  failedExercises: number;
  notSubmittedExercises: number;
  durationMs: number | null;
  internalMessage: string | null;
  exercises: SuiteExerciseResult[];
  createdAt: string;
  finishedAt: string | null;
}

