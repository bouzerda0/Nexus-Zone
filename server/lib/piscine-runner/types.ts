import type {
  ExecutionHistoryEntry,
  ExecutionMode,
  ExecutionSecurityProfile,
  ExecutionStatus,
  ExecutionSummary,
  ExerciseExecutionResult,
  ExerciseRunnerDescriptor,
  RunnerLanguage,
  RunnerRuntimeMode,
  SuiteExecutionResult,
  SuiteExerciseOutcomeStatus,
  SuiteExerciseResult,
  SuiteScope,
  TestCaseResult,
  WorkspaceSnapshot,
} from "../../../contracts/piscine-runner.js";

export type {
  ExecutionHistoryEntry,
  ExecutionMode,
  ExecutionSecurityProfile,
  ExecutionStatus,
  ExecutionSummary,
  ExerciseExecutionResult,
  ExerciseRunnerDescriptor,
  RunnerLanguage,
  RunnerRuntimeMode,
  SuiteExecutionResult,
  SuiteExerciseOutcomeStatus,
  SuiteExerciseResult,
  SuiteScope,
  TestCaseResult,
  WorkspaceSnapshot,
};

export interface LanguageRuntimeSpec {
  language: RunnerLanguage;
  label: string;
  dockerImage: string;
  ociRepo: string;
  entrypoint: string;
  ociBindDirs: string[];
  ociPath: string;
  workdir: string;
  studentMountTarget: string;
  jailSize: string;
  jailExec: boolean;
  tmpSize: string;
  cpus: string;
  memory: string;
  pidsLimit: number;
  timeoutMs: number;
  nonRootUser: string;
  env: Record<string, string>;
}

export interface ResolvedExerciseTarget {
  supported: boolean;
  language: RunnerLanguage | null;
  exerciseSlug: string;
  targetFile: string;
  isBinaryRust: boolean;
  isMainGoPackage: boolean;
  starterCode: string;
  starterFiles?: Record<string, string>;
  mainFile: string | null;
  mainStarterCode: string;
  supportsMultiFile?: boolean;
  runtime: LanguageRuntimeSpec | null;
}

export interface RunExecutionInput {
  userKey: string;
  exerciseName: string;
  exerciseSlug?: string;
  trackKey?: string;
  language: RunnerLanguage;
  mode?: ExecutionMode;
  sourceCode: string;
  files?: Record<string, string>;
  mainCode?: string;
  runArgs?: string[];
  expectedFiles?: string[];
  allowedFunctions?: string[];
}

export interface DockerRunInvocation {
  containerName: string;
  image: string;
  args: string[];
  timeoutMs: number;
}

export interface RawProcessResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  spawnError?: string;
}
