export type RunnerLanguage = "rust" | "go" | "javascript";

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

export type RunnerRuntimeMode = "docker" | "oci-sandbox" | "unavailable";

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
  mainFile: string | null;
  mainStarterCode: string;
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
