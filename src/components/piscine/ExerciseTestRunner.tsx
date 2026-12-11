import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangle,
  Braces,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  FileCode2,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Send,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import {
  PISCINE_BTN_PRIMARY,
  PISCINE_BTN_SECONDARY,
  PISCINE_SUBSURFACE,
  PiscineGlassCard,
} from "./PiscineUI";
import { CodeEditorSurface } from "./CodeEditorSurface";
import { formatJavaCode } from "./code-highlight";
import type {
  ExecutionMode,
  ExecutionStatus,
  ExerciseExecutionResult,
  RunnerLanguage,
} from "@contracts/piscine-runner";

interface ExerciseTestRunnerProps {
  exerciseName: string;
  trackKey: string;
  expectedFiles: string[];
  allowedFunctions: string[];
  objectId?: number;
  className?: string;
}

type OutputTab = "output" | "tests" | "errors" | "stderr" | "history";
type EditorFileTab = "solution" | "main";

const EDITOR_SPLIT_STORAGE_KEY = "nexus_piscine_editor_split_v1";

const LANGUAGE_LABELS: Record<RunnerLanguage, string> = {
  rust: "Rust",
  go: "Go",
  javascript: "JavaScript",
  java: "Java",
};

interface LocalWorkspaceDraft {
  files: Record<string, string>;
  activeFile: string;
  updatedAt: number;
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatTimerClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatActiveHumanTime(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatSavedClock(date: Date | null): string {
  if (!date) return "Saved";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `Saved · ${hh}:${mm}`;
}

function formatHistoryTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getDraftKey(slug: string, language: RunnerLanguage, slot: EditorFileTab): string {
  return slot === "solution"
    ? `nexus_piscine_draft:${language}:${slug}`
    : `nexus_piscine_main_draft:${language}:${slug}`;
}

function getWorkspaceDraftKey(slug: string, language: RunnerLanguage): string {
  return `nexus_piscine_workspace:${language}:${slug}`;
}

function getTimerKey(slug: string, language: RunnerLanguage): string {
  return `nexus_piscine_timer:${language}:${slug}`;
}

function getShortFileName(targetFile: string): string {
  const parts = targetFile.split("/");
  return parts[parts.length - 1] || targetFile;
}

function parseCliArgs(input: string): string[] {
  const args: string[] = [];
  const regex = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    const val = match[1] ?? match[2] ?? match[3] ?? "";
    if (val) args.push(val);
    if (args.length >= 16) break;
  }
  return args;
}

function readLocalWorkspaceDraft(
  slug: string,
  language: RunnerLanguage
): LocalWorkspaceDraft | null {
  try {
    const raw = localStorage.getItem(getWorkspaceDraftKey(slug, language));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalWorkspaceDraft>;
    if (!parsed || typeof parsed.files !== "object" || parsed.files === null) {
      return null;
    }
    const cleanFiles: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.files)) {
      if (typeof v === "string") cleanFiles[k] = v;
    }
    if (Object.keys(cleanFiles).length === 0) return null;
    return {
      files: cleanFiles,
      activeFile: typeof parsed.activeFile === "string" ? parsed.activeFile : "",
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function writeLocalWorkspaceDraft(
  slug: string,
  language: RunnerLanguage,
  draft: LocalWorkspaceDraft
): void {
  try {
    localStorage.setItem(getWorkspaceDraftKey(slug, language), JSON.stringify(draft));
  } catch {
    // Ignore storage quota issues
  }
}

function normalizeNewJavaFileName(raw: string): { fileName: string; className: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withoutExt = trimmed.endsWith(".java") ? trimmed.slice(0, -5) : trimmed;
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(withoutExt)) {
    return null;
  }
  return {
    fileName: `${withoutExt}.java`,
    className: withoutExt,
  };
}

function StatusDisplay({
  status,
  mode,
  queuePosition,
}: {
  status: ExecutionStatus;
  mode: ExecutionMode | null;
  queuePosition: number | null;
}) {
  switch (status) {
    case "Idle":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
          <Code2 size={14} aria-hidden="true" />
          <span>Idle</span>
        </span>
      );
    case "Queued":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 tabular-nums">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>Queued{queuePosition ? ` (#${queuePosition})` : ""}</span>
        </span>
      );
    case "Running":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>{mode === "run" ? "Running..." : "Testing..."}</span>
        </span>
      );
    case "Passed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 size={14} aria-hidden="true" />
          <span>{mode === "run" ? "Completed" : "Passed"}</span>
        </span>
      );
    case "Failed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
          <XCircle size={14} aria-hidden="true" />
          <span>Failed</span>
        </span>
      );
    case "Compilation Error":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>Compilation Error</span>
        </span>
      );
    case "Timeout":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
          <Clock size={14} aria-hidden="true" />
          <span>Timeout</span>
        </span>
      );
    case "Internal Error":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>Internal Error</span>
        </span>
      );
  }
}

export function ExerciseTestRunner({
  exerciseName,
  trackKey,
  expectedFiles,
  allowedFunctions,
  objectId,
  className = "",
}: ExerciseTestRunnerProps) {
  const editorId = useId();
  const splitBodyRef = useRef<HTMLDivElement>(null);
  const verifiedShownForJobRef = useRef<string | null>(null);
  const hasUserEditedRef = useRef(false);
  const dbHydratedKeyRef = useRef<string | null>(null);

  const [sourceCode, setSourceCode] = useState("");
  const [mainCode, setMainCode] = useState("");
  const [filesMap, setFilesMap] = useState<Record<string, string>>({});
  const [activeFileName, setActiveFileName] = useState<string>("");
  const [activeFileTab, setActiveFileTab] = useState<EditorFileTab>("solution");
  const [cliArgsText, setCliArgsText] = useState("");
  const [initializedKey, setInitializedKey] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });

  // Multi-file creation & workspace save state
  const [addingFile, setAddingFile] = useState(false);
  const [newFileInput, setNewFileInput] = useState("");
  const [newFileError, setNewFileError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [lastTriggerMode, setLastTriggerMode] = useState<ExecutionMode | null>(null);
  const [latestResult, setLatestResult] = useState<ExerciseExecutionResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [activeOutputTab, setActiveOutputTab] = useState<OutputTab>("output");
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  // Focus-activated coding timer state
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isFocusedInside, setIsFocusedInside] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);

  // Exercise Verified celebration card state
  const [verifiedModalData, setVerifiedModalData] = useState<{
    activeSeconds: number;
    passed: number;
    total: number;
  } | null>(null);

  const [editorPct, setEditorPct] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(EDITOR_SPLIT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 25 && saved <= 85) return saved;
    } catch {
      // ignore
    }
    return 60;
  });

  const descriptorQuery = trpc.piscineRunner.getDescriptor.useQuery(
    {
      exerciseName,
      trackKey,
      expectedFiles,
    },
    {
      staleTime: 60_000,
      retry: 1,
    }
  );

  const descriptor = descriptorQuery.data;
  const trpcUtils = trpc.useUtils();

  const workspaceQuery = trpc.piscineRunner.getWorkspace.useQuery(
    {
      language: descriptor?.language ?? "rust",
      exerciseSlug: descriptor?.exerciseSlug ?? "init",
    },
    {
      enabled: Boolean(descriptor?.supported && descriptor.language && descriptor.exerciseSlug),
      staleTime: 15_000,
      retry: false,
    }
  );

  const historyQuery = trpc.piscineRunner.getExecutionHistory.useQuery(
    {
      language: descriptor?.language ?? undefined,
      exerciseSlug: descriptor?.exerciseSlug ?? undefined,
      limit: 15,
    },
    {
      enabled: Boolean(descriptor?.supported && descriptor.language && descriptor.exerciseSlug),
      staleTime: 10_000,
      retry: false,
    }
  );

  const saveWorkspaceMutation = trpc.piscineRunner.saveWorkspace.useMutation({
    onSuccess: (saved) => {
      setIsDirty(false);
      setSaveError(null);
      setLastSavedAt(saved?.updatedAt ? new Date(saved.updatedAt) : new Date());
    },
    onError: (err) => {
      setSaveError(err.message || "Could not sync workspace to cloud.");
    },
  });

  const resetWorkspaceMutation = trpc.piscineRunner.resetWorkspace.useMutation();

  const starterFilesMap = useMemo(() => {
    if (!descriptor?.supported || !descriptor.language) return {};
    if (descriptor.starterFiles && Object.keys(descriptor.starterFiles).length > 0) {
      return { ...descriptor.starterFiles };
    }
    const base: Record<string, string> = {
      [descriptor.targetFile]: descriptor.starterCode,
    };
    if (descriptor.mainFile) {
      base[descriptor.mainFile] = descriptor.mainStarterCode || "";
    }
    return base;
  }, [descriptor]);

  // Initialize editor & timer state when descriptor resolves for this exercise
  useEffect(() => {
    if (!descriptor?.supported || !descriptor.language) return;
    const key = getDraftKey(descriptor.exerciseSlug, descriptor.language, "solution");
    if (initializedKey === key) return;

    let savedSolution: string | null = null;
    let savedMain: string | null = null;
    let savedTimer = 0;
    const localWorkspace = readLocalWorkspaceDraft(
      descriptor.exerciseSlug,
      descriptor.language
    );

    try {
      savedSolution = localStorage.getItem(key);
      if (descriptor.mainFile) {
        savedMain = localStorage.getItem(
          getDraftKey(descriptor.exerciseSlug, descriptor.language, "main")
        );
      }
      const rawTimer = Number(
        localStorage.getItem(getTimerKey(descriptor.exerciseSlug, descriptor.language))
      );
      if (Number.isFinite(rawTimer) && rawTimer >= 0) {
        savedTimer = Math.floor(rawTimer);
      }
    } catch {
      savedSolution = null;
      savedMain = null;
    }

    const mergedFiles: Record<string, string> = {
      ...starterFilesMap,
      ...(localWorkspace?.files ?? {}),
    };
    if (!localWorkspace && savedSolution !== null) {
      mergedFiles[descriptor.targetFile] = savedSolution;
    }
    if (!localWorkspace && descriptor.mainFile && savedMain !== null) {
      mergedFiles[descriptor.mainFile] = savedMain;
    }

    const initialActive =
      localWorkspace?.activeFile && localWorkspace.activeFile in mergedFiles
        ? localWorkspace.activeFile
        : descriptor.targetFile;

    hasUserEditedRef.current = false;
    dbHydratedKeyRef.current = null;
    setFilesMap(mergedFiles);
    setActiveFileName(initialActive);
    setSourceCode(mergedFiles[descriptor.targetFile] ?? descriptor.starterCode);
    setMainCode(
      descriptor.mainFile
        ? mergedFiles[descriptor.mainFile] ?? descriptor.mainStarterCode ?? ""
        : ""
    );
    setActiveFileTab("solution");
    setAddingFile(false);
    setNewFileInput("");
    setNewFileError(null);
    setIsDirty(false);
    setSaveError(null);
    setLastSavedAt(
      localWorkspace?.updatedAt ? new Date(localWorkspace.updatedAt) : null
    );
    setElapsedSeconds(savedTimer);
    setManualPaused(false);
    setInitializedKey(key);
    setActiveJobId(null);
    setLastTriggerMode(null);
    setLatestResult(null);
    setSubmitError(null);
    setVerifiedModalData(null);
    verifiedShownForJobRef.current = null;
  }, [descriptor, initializedKey, starterFilesMap]);

  // Hydrate from persisted PostgreSQL workspace if newer than local draft & user hasn't typed yet
  useEffect(() => {
    if (!descriptor?.supported || !descriptor.language || !initializedKey) return;
    const key = getDraftKey(descriptor.exerciseSlug, descriptor.language, "solution");
    if (key !== initializedKey) return;
    if (dbHydratedKeyRef.current === key) return;
    if (!workspaceQuery.data || hasUserEditedRef.current) return;

    const remote = workspaceQuery.data;
    const localDraft = readLocalWorkspaceDraft(
      descriptor.exerciseSlug,
      descriptor.language
    );
    const remoteTs = remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
    const localTs = localDraft?.updatedAt ?? 0;

    if (!localDraft || remoteTs >= localTs) {
      const merged: Record<string, string> = {
        ...starterFilesMap,
        ...remote.files,
      };
      const nextActive =
        remote.activeFile && remote.activeFile in merged
          ? remote.activeFile
          : descriptor.targetFile;

      setFilesMap(merged);
      setActiveFileName(nextActive);
      setSourceCode(merged[descriptor.targetFile] ?? descriptor.starterCode);
      if (descriptor.mainFile) {
        setMainCode(merged[descriptor.mainFile] ?? descriptor.mainStarterCode ?? "");
      }
      setLastSavedAt(remoteTs > 0 ? new Date(remoteTs) : new Date());
      setIsDirty(false);
    }
    dbHydratedKeyRef.current = key;
  }, [descriptor, initializedKey, workspaceQuery.data, starterFilesMap]);

  // Persist user edits to localStorage (per-file workspace + legacy single/main keys)
  useEffect(() => {
    if (!descriptor?.supported || !descriptor.language || !initializedKey) return;
    const key = getDraftKey(descriptor.exerciseSlug, descriptor.language, "solution");
    if (key !== initializedKey) return;
    try {
      localStorage.setItem(key, sourceCode);
      if (descriptor.mainFile) {
        localStorage.setItem(
          getDraftKey(descriptor.exerciseSlug, descriptor.language, "main"),
          mainCode
        );
      }
      if (Object.keys(filesMap).length > 0 && hasUserEditedRef.current) {
        writeLocalWorkspaceDraft(descriptor.exerciseSlug, descriptor.language, {
          files: filesMap,
          activeFile: activeFileName || descriptor.targetFile,
          updatedAt: Date.now(),
        });
      }
    } catch {
      // Ignore storage quota issues
    }
  }, [sourceCode, mainCode, filesMap, activeFileName, descriptor, initializedKey]);

  // Debounced PostgreSQL autosave (1200ms after edit)
  useEffect(() => {
    if (
      !isDirty ||
      !descriptor?.supported ||
      !descriptor.language ||
      !initializedKey ||
      Object.keys(filesMap).length === 0
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      saveWorkspaceMutation.mutate({
        language: descriptor.language!,
        exerciseSlug: descriptor.exerciseSlug,
        objectId: objectId ?? null,
        files: filesMap,
        activeFile: activeFileName || descriptor.targetFile,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isDirty, filesMap, activeFileName, descriptor, initializedKey, objectId]);

  // Persist timer value cleanly
  useEffect(() => {
    if (!descriptor?.supported || !descriptor.language || !initializedKey) return;
    try {
      localStorage.setItem(
        getTimerKey(descriptor.exerciseSlug, descriptor.language),
        String(elapsedSeconds)
      );
    } catch {
      // ignore
    }
  }, [elapsedSeconds, descriptor, initializedKey]);

  // Active coding timer: ticks every second while focused inside this pane and not paused
  const isTimerTicking = isFocusedInside && !manualPaused && !verifiedModalData;

  useEffect(() => {
    if (!isTimerTicking) return;
    const interval = window.setInterval(() => {
      if (!document.hidden) {
        setElapsedSeconds((s) => s + 1);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isTimerTicking]);

  useEffect(() => {
    try {
      localStorage.setItem(EDITOR_SPLIT_STORAGE_KEY, String(editorPct));
    } catch {
      // ignore
    }
  }, [editorPct]);

  // Close Verified modal or Expanded Editor on Escape key
  useEffect(() => {
    if (!verifiedModalData && !isExpanded) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        if (verifiedModalData) setVerifiedModalData(null);
        else if (isExpanded) setIsExpanded(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [verifiedModalData, isExpanded]);

  const enqueueMutation = trpc.piscineRunner.enqueueRun.useMutation({
    onSuccess: (queuedJob) => {
      setSubmitError(null);
      setLatestResult(queuedJob);
      setActiveJobId(queuedJob.jobId);
      setDrawerCollapsed(false);
    },
    onError: (err) => {
      setSubmitError(err.message || "Unable to submit code for execution.");
      setDrawerCollapsed(false);
      setActiveOutputTab("errors");
    },
  });

  const isTerminal =
    latestResult?.status !== "Queued" && latestResult?.status !== "Running";

  const jobStatusQuery = trpc.piscineRunner.getJobStatus.useQuery(
    { jobId: activeJobId || "" },
    {
      enabled: Boolean(activeJobId) && !isTerminal,
      refetchInterval: (query) => {
        const st = query.state.data?.status;
        if (st && st !== "Queued" && st !== "Running") return false;
        return 400;
      },
      retry: 1,
    }
  );

  useEffect(() => {
    if (!jobStatusQuery.data) return;
    const next = jobStatusQuery.data;
    setLatestResult(next);

    const effectiveMode = next.mode ?? lastTriggerMode ?? "submit";
    if (
      next.status === "Compilation Error" ||
      next.status === "Internal Error" ||
      next.runtimeError
    ) {
      setActiveOutputTab("errors");
    } else if (effectiveMode === "run") {
      setActiveOutputTab("output");
    } else if (next.tests.length > 0) {
      setActiveOutputTab("tests");
    } else if (next.stdout) {
      setActiveOutputTab("output");
    } else if (next.stderr) {
      setActiveOutputTab("stderr");
    }

    if (next.status !== "Queued" && next.status !== "Running") {
      void trpcUtils.piscineRunner.getExecutionHistory.invalidate();
    }

    // Show Exercise Verified celebration card when Submit passes all official tests
    if (
      effectiveMode === "submit" &&
      next.status === "Passed" &&
      verifiedShownForJobRef.current !== next.jobId
    ) {
      verifiedShownForJobRef.current = next.jobId;
      const total = next.summary.total > 0 ? next.summary.total : Math.max(1, next.tests.length);
      const passed = next.summary.passed > 0 ? next.summary.passed : total;
      setVerifiedModalData({
        activeSeconds: elapsedSeconds,
        passed,
        total,
      });
    }
  }, [jobStatusQuery.data, lastTriggerMode, elapsedSeconds, trpcUtils]);

  const currentStatus: ExecutionStatus = enqueueMutation.isPending
    ? "Queued"
    : latestResult?.status ?? "Idle";

  const currentMode: ExecutionMode | null = latestResult?.mode ?? lastTriggerMode;

  const isBusy =
    enqueueMutation.isPending ||
    currentStatus === "Queued" ||
    currentStatus === "Running";

  const supportsMultiFile = Boolean(
    descriptor?.supportsMultiFile || descriptor?.language === "java"
  );

  const orderedFileNames = useMemo(() => {
    const keys = Object.keys(filesMap);
    if (keys.length === 0 && descriptor) {
      return [descriptor.targetFile];
    }
    const starterSet = new Set(Object.keys(starterFilesMap));
    return [...keys].sort((a, b) => {
      if (a === descriptor?.targetFile) return -1;
      if (b === descriptor?.targetFile) return 1;
      if (a === descriptor?.mainFile) return 1;
      if (b === descriptor?.mainFile) return -1;
      const aStarter = starterSet.has(a);
      const bStarter = starterSet.has(b);
      if (aStarter !== bStarter) return aStarter ? -1 : 1;
      return a.localeCompare(b);
    });
  }, [filesMap, starterFilesMap, descriptor]);

  const currentActiveFile = supportsMultiFile
    ? activeFileName && activeFileName in filesMap
      ? activeFileName
      : orderedFileNames[0] || descriptor?.targetFile || ""
    : activeFileTab === "main" && descriptor?.mainFile
    ? descriptor.mainFile
    : descriptor?.targetFile || "";

  const displayedCode = supportsMultiFile
    ? filesMap[currentActiveFile] ?? ""
    : activeFileTab === "main" && descriptor?.mainFile
    ? mainCode
    : sourceCode;

  const updateActiveFileCode = useCallback(
    (next: string) => {
      hasUserEditedRef.current = true;
      setIsDirty(true);
      setSaveError(null);
      if (supportsMultiFile && currentActiveFile) {
        setFilesMap((prev) => ({
          ...prev,
          [currentActiveFile]: next,
        }));
        if (currentActiveFile === descriptor?.targetFile) {
          setSourceCode(next);
        } else if (descriptor?.mainFile && currentActiveFile === descriptor.mainFile) {
          setMainCode(next);
        }
        return;
      }

      if (activeFileTab === "main" && descriptor?.mainFile) {
        setMainCode(next);
        setFilesMap((prev) => ({
          ...prev,
          [descriptor.mainFile!]: next,
        }));
      } else {
        setSourceCode(next);
        if (descriptor?.targetFile) {
          setFilesMap((prev) => ({
            ...prev,
            [descriptor.targetFile]: next,
          }));
        }
      }
    },
    [supportsMultiFile, currentActiveFile, activeFileTab, descriptor]
  );

  const lineCount = useMemo(
    () => Math.max(1, displayedCode.split("\n").length),
    [displayedCode]
  );

  const startVerticalSplitDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!splitBodyRef.current) return;
      e.preventDefault();
      const bodyRect = splitBodyRef.current.getBoundingClientRect();
      if (bodyRect.height <= 0) return;

      const startY = e.clientY;
      const startPct = editorPct;
      setIsDraggingSplit(true);

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";

      const handleMove = (ev: PointerEvent) => {
        const dyPct = ((ev.clientY - startY) / bodyRect.height) * 100;
        const nextPct = Math.min(84, Math.max(24, Number((startPct + dyPct).toFixed(1))));
        setEditorPct(nextPct);
        setDrawerCollapsed(false);
      };

      const handleUp = () => {
        setIsDraggingSplit(false);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
      };

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
    },
    [editorPct]
  );

  const handleCopyOutput = async () => {
    let text = "";
    if (activeOutputTab === "output") {
      text = [latestResult?.stdout, latestResult?.stderr].filter(Boolean).join("\n");
    } else if (activeOutputTab === "stderr") {
      text = latestResult?.stderr || "";
    } else if (activeOutputTab === "errors") {
      text = [
        submitError,
        latestResult?.compilationError,
        latestResult?.runtimeError,
        latestResult?.internalMessage,
      ]
        .filter(Boolean)
        .join("\n\n");
    } else if (activeOutputTab === "history" && historyQuery.data) {
      text = historyQuery.data
        .map(
          (h) =>
            `[${h.status}] ${h.mode.toUpperCase()} (${h.passedCount}/${h.totalCount}) - ${formatDuration(
              h.durationMs
            )}`
        )
        .join("\n");
    } else if (latestResult) {
      text = latestResult.tests
        .map((t) => `${t.status.toUpperCase()}: ${t.name}${t.message ? `\n${t.message}` : ""}`)
        .join("\n");
    }
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedOutput(true);
      window.setTimeout(() => setCopiedOutput(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  if (descriptorQuery.isLoading) {
    return (
      <PiscineGlassCard className={`p-5 sm:p-6 ${className}`}>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>Preparing exercise test environment...</span>
        </div>
      </PiscineGlassCard>
    );
  }

  // Only render on supported exercises (Rust, Go, JavaScript, Java)
  if (!descriptor?.supported || !descriptor.language) {
    return null;
  }

  const language = descriptor.language;
  const languageLabel = LANGUAGE_LABELS[language];
  const shortPrimaryName = getShortFileName(descriptor.targetFile);
  const shortMainName = descriptor.mainFile ? getShortFileName(descriptor.mainFile) : null;
  const activeFilePathLabel = currentActiveFile || descriptor.targetFile;
  const byteSize = new Blob([displayedCode]).size;

  const hasSubmittableCode = supportsMultiFile
    ? Object.values(filesMap).some((content) => content.trim().length > 0)
    : sourceCode.trim().length > 0;

  const handleSaveNow = () => {
    if (!descriptor.supported || !descriptor.language) return;
    const payloadFiles =
      Object.keys(filesMap).length > 0
        ? filesMap
        : {
            [descriptor.targetFile]: sourceCode,
            ...(descriptor.mainFile ? { [descriptor.mainFile]: mainCode } : {}),
          };
    writeLocalWorkspaceDraft(descriptor.exerciseSlug, language, {
      files: payloadFiles,
      activeFile: currentActiveFile || descriptor.targetFile,
      updatedAt: Date.now(),
    });
    saveWorkspaceMutation.mutate({
      language,
      exerciseSlug: descriptor.exerciseSlug,
      objectId: objectId ?? null,
      files: payloadFiles,
      activeFile: currentActiveFile || descriptor.targetFile,
    });
  };

  const handleFormatCode = () => {
    if (language !== "java") return;
    const formatted = formatJavaCode(displayedCode);
    if (formatted !== displayedCode) {
      updateActiveFileCode(formatted);
    }
  };

  const handleAddJavaFile = () => {
    const parsed = normalizeNewJavaFileName(newFileInput);
    if (!parsed) {
      setNewFileError("Use a valid Java class name (letters, digits, underscore).");
      return;
    }
    if (parsed.fileName in filesMap) {
      setNewFileError(`${parsed.fileName} already exists.`);
      return;
    }
    const stub = `public class ${parsed.className} {\n    \n}\n`;
    hasUserEditedRef.current = true;
    setIsDirty(true);
    setFilesMap((prev) => ({
      ...prev,
      [parsed.fileName]: stub,
    }));
    setActiveFileName(parsed.fileName);
    setAddingFile(false);
    setNewFileInput("");
    setNewFileError(null);
  };

  const handleDeleteJavaFile = (fileName: string) => {
    if (
      fileName === descriptor.targetFile ||
      fileName === descriptor.mainFile ||
      fileName in starterFilesMap
    ) {
      return;
    }
    hasUserEditedRef.current = true;
    setIsDirty(true);
    setFilesMap((prev) => {
      const next = { ...prev };
      delete next[fileName];
      return next;
    });
    if (currentActiveFile === fileName) {
      setActiveFileName(descriptor.targetFile);
    }
  };

  const triggerExecution = (mode: ExecutionMode) => {
    setSubmitError(null);
    setLastTriggerMode(mode);
    setDrawerCollapsed(false);
    setActiveOutputTab(mode === "run" ? "output" : "tests");

    const currentFilesPayload =
      Object.keys(filesMap).length > 0 ? filesMap : undefined;

    if (isDirty) {
      handleSaveNow();
    }

    enqueueMutation.mutate({
      exerciseName,
      exerciseSlug: descriptor.exerciseSlug,
      trackKey,
      language,
      mode,
      sourceCode:
        (currentFilesPayload && currentFilesPayload[descriptor.targetFile]) ||
        sourceCode,
      files: supportsMultiFile ? currentFilesPayload : undefined,
      mainCode: descriptor.mainFile
        ? (currentFilesPayload && currentFilesPayload[descriptor.mainFile]) ?? mainCode
        : undefined,
      runArgs: mode === "run" ? parseCliArgs(cliArgsText) : undefined,
      expectedFiles,
      allowedFunctions,
    });
  };

  const handleReset = () => {
    try {
      localStorage.removeItem(getDraftKey(descriptor.exerciseSlug, language, "solution"));
      localStorage.removeItem(getDraftKey(descriptor.exerciseSlug, language, "main"));
      localStorage.removeItem(getWorkspaceDraftKey(descriptor.exerciseSlug, language));
      localStorage.removeItem(getTimerKey(descriptor.exerciseSlug, language));
    } catch {
      // ignore
    }
    hasUserEditedRef.current = false;
    setIsDirty(false);
    setSaveError(null);
    setLastSavedAt(null);
    setFilesMap({ ...starterFilesMap });
    setActiveFileName(descriptor.targetFile);
    setActiveFileTab("solution");
    setSourceCode(descriptor.starterCode);
    setMainCode(descriptor.mainStarterCode || "");
    setAddingFile(false);
    setNewFileInput("");
    setNewFileError(null);
    setElapsedSeconds(0);
    setManualPaused(false);
    setActiveJobId(null);
    setLastTriggerMode(null);
    setLatestResult(null);
    setSubmitError(null);
    setVerifiedModalData(null);
    setActiveOutputTab("output");
    resetWorkspaceMutation.mutate({
      language,
      exerciseSlug: descriptor.exerciseSlug,
    });
  };

  const handleContainerFocus = () => {
    setIsFocusedInside(true);
  };

  const handleContainerBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsFocusedInside(false);
    }
  };

  const hasErrorsContent = Boolean(
    submitError ||
      latestResult?.compilationError ||
      latestResult?.runtimeError ||
      latestResult?.internalMessage
  );

  const runPrefix =
    language === "rust"
      ? "cargo run --"
      : language === "go"
      ? "go run --"
      : language === "java"
      ? "java ExerciseRunner --"
      : `node ${shortPrimaryName} --`;

  const ideContainerClass = isExpanded
    ? "fixed inset-3 sm:inset-5 z-50 flex flex-col overflow-hidden shadow-[0_24px_80px_rgba(2,6,23,0.65)]"
    : `overflow-hidden min-h-[540px] lg:flex-1 ${className}`;

  const ideCard = (
    <PiscineGlassCard
      className={ideContainerClass}
      index={2}
      data-testid="exercise-test-runner"
      onFocusCapture={handleContainerFocus}
      onBlurCapture={handleContainerBlur}
    >
      {/* Top IDE Action Toolbar */}
      <div className="px-3.5 py-2.5 border-b border-slate-200/70 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal
            size={14}
            className="text-cyan-600 dark:text-cyan-400 shrink-0"
            aria-hidden="true"
          />
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
            Code & Automated Tests
          </h2>

          {/* Focus-Activated Active Coding Timer */}
          <button
            type="button"
            data-testid="focus-timer"
            data-active={isTimerTicking ? "true" : "false"}
            onClick={() => {
              setIsFocusedInside(true);
              setManualPaused((p) => !p);
            }}
            title={
              isTimerTicking
                ? "Active coding timer running (click to pause)"
                : "Focus editor to run timer (click to resume)"
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono tabular-nums border transition-colors cursor-pointer shrink-0 ${
              isTimerTicking
                ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-700 dark:text-cyan-300"
                : "bg-white/50 dark:bg-slate-950/40 border-slate-200/80 dark:border-white/10 text-slate-500 dark:text-slate-400"
            }`}
          >
            <Clock size={12} aria-hidden="true" />
            <span>{formatTimerClock(elapsedSeconds)}</span>
            {isTimerTicking ? (
              <Pause size={10} aria-hidden="true" />
            ) : (
              <Play size={10} aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          {language === "java" && (
            <button
              type="button"
              onClick={handleFormatCode}
              disabled={isBusy}
              title="Format Java indentation"
              data-testid="format-code-btn"
              className={`${PISCINE_BTN_SECONDARY} py-1.5 px-2.5`}
            >
              <Braces size={12} aria-hidden="true" />
              <span className="hidden sm:inline">Format</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSaveNow}
            disabled={saveWorkspaceMutation.isPending || !isDirty}
            title="Save workspace (Ctrl+S)"
            data-testid="save-workspace-btn"
            className={`${PISCINE_BTN_SECONDARY} py-1.5 px-2.5`}
          >
            {saveWorkspaceMutation.isPending ? (
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            ) : (
              <Save size={12} aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {saveWorkspaceMutation.isPending ? "Saving..." : isDirty ? "Save" : "Saved"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleReset}
            disabled={isBusy}
            className={`${PISCINE_BTN_SECONDARY} py-1.5 px-2.5`}
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Reset</span>
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? "Exit expanded editor (Esc)" : "Expand editor"}
            aria-label={isExpanded ? "Collapse editor" : "Expand editor"}
            data-testid="expand-editor-btn"
            className={`${PISCINE_BTN_SECONDARY} py-1.5 px-2`}
          >
            {isExpanded ? (
              <Minimize2 size={12} aria-hidden="true" />
            ) : (
              <Maximize2 size={12} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => triggerExecution("run")}
            disabled={isBusy || !hasSubmittableCode}
            title="Run main output (Ctrl+Enter)"
            className={`${PISCINE_BTN_SECONDARY} py-1.5 px-3 border-cyan-500/35 text-cyan-700 dark:text-cyan-300 hover:border-cyan-500/60`}
          >
            {isBusy && lastTriggerMode === "run" ? (
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            ) : (
              <Play size={12} aria-hidden="true" />
            )}
            <span>{isBusy && lastTriggerMode === "run" ? "Running..." : "Run"}</span>
          </button>

          <button
            type="button"
            onClick={() => triggerExecution("submit")}
            disabled={isBusy || !hasSubmittableCode}
            title="Submit and run official automated tests (Ctrl+Shift+Enter)"
            className={`${PISCINE_BTN_PRIMARY} py-1.5 px-3 text-xs`}
          >
            {isBusy && lastTriggerMode !== "run" ? (
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            ) : (
              <Send size={12} aria-hidden="true" />
            )}
            <span>{isBusy && lastTriggerMode !== "run" ? "Testing..." : "Submit"}</span>
          </button>
        </div>
      </div>

      {/* Host Runtime Notice if neither Docker nor OCI Sandbox nor Remote Worker is available */}
      {(!descriptor.dockerAvailable || descriptor.runtimeMode === "unavailable") && (
        <div className="px-4 py-2 border-b border-amber-500/20 bg-amber-500/[0.06] text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2 shrink-0">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {descriptor.dockerStatusMessage ||
              "Isolated test runtime is unavailable on this host."}
          </span>
        </div>
      )}

      {/* Editor File Tabs Bar */}
      <div className="px-3.5 border-b border-slate-200/70 dark:border-white/[0.08] bg-slate-50/60 dark:bg-slate-950/45 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center min-w-0">
          {supportsMultiFile ? (
            <>
              {orderedFileNames.map((fileName) => {
                const isActive = fileName === currentActiveFile;
                const isMainRunner = fileName === descriptor.mainFile;
                const isPrimaryTarget = fileName === descriptor.targetFile;
                const isProtected =
                  isPrimaryTarget || isMainRunner || fileName in starterFilesMap;
                const testId = isPrimaryTarget
                  ? "editor-tab-solution"
                  : isMainRunner
                  ? "editor-tab-main"
                  : `editor-tab-file-${fileName}`;

                return (
                  <div key={fileName} className="inline-flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveFileName(fileName)}
                      data-testid={testId}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 text-xs font-mono font-medium transition-colors cursor-pointer min-w-0 shrink-0 ${
                        isActive
                          ? "border-cyan-500 text-slate-900 dark:text-slate-100 bg-white/50 dark:bg-white/[0.04]"
                          : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                      }`}
                    >
                      {isMainRunner ? (
                        <Terminal
                          size={12}
                          className={
                            isActive
                              ? "text-cyan-600 dark:text-cyan-400 shrink-0"
                              : "opacity-70 shrink-0"
                          }
                          aria-hidden="true"
                        />
                      ) : (
                        <FileCode2
                          size={13}
                          className={
                            isActive
                              ? "text-cyan-600 dark:text-cyan-400 shrink-0"
                              : "opacity-70 shrink-0"
                          }
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate" title={fileName}>
                        {getShortFileName(fileName)}
                      </span>
                    </button>
                    {!isProtected && (
                      <button
                        type="button"
                        onClick={() => handleDeleteJavaFile(fileName)}
                        aria-label={`Remove ${fileName}`}
                        title={`Remove ${fileName}`}
                        className="p-1 -ml-1 mr-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}

              {addingFile ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddJavaFile();
                  }}
                  className="inline-flex items-center gap-1 ml-1.5 py-1 shrink-0"
                >
                  <input
                    type="text"
                    value={newFileInput}
                    onChange={(e) => {
                      setNewFileInput(e.target.value);
                      setNewFileError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setAddingFile(false);
                        setNewFileInput("");
                        setNewFileError(null);
                      }
                    }}
                    placeholder="HelperClass.java"
                    aria-label="New Java class filename"
                    autoFocus
                    className="w-32 px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-cyan-500/40 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-2 py-0.5 rounded-md bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-medium cursor-pointer"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingFile(false);
                      setNewFileInput("");
                      setNewFileError(null);
                    }}
                    aria-label="Cancel new file"
                    className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAddingFile(true);
                    setNewFileError(null);
                  }}
                  data-testid="add-java-file-btn"
                  title="Add helper .java class file"
                  className="inline-flex items-center gap-1 ml-1.5 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                >
                  <Plus size={12} aria-hidden="true" />
                  <span>New File</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setActiveFileTab("solution")}
                data-testid="editor-tab-solution"
                className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 text-xs font-mono font-medium transition-colors cursor-pointer min-w-0 shrink-0 ${
                  activeFileTab === "solution"
                    ? "border-cyan-500 text-slate-900 dark:text-slate-100 bg-white/50 dark:bg-white/[0.04]"
                    : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                <FileCode2
                  size={13}
                  className={
                    activeFileTab === "solution"
                      ? "text-cyan-600 dark:text-cyan-400 shrink-0"
                      : "opacity-70 shrink-0"
                  }
                  aria-hidden="true"
                />
                <span className="truncate" title={descriptor.targetFile}>
                  {shortPrimaryName}
                </span>
              </button>

              {shortMainName && descriptor.mainFile && (
                <button
                  type="button"
                  onClick={() => setActiveFileTab("main")}
                  data-testid="editor-tab-main"
                  className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 text-xs font-mono font-medium transition-colors cursor-pointer min-w-0 shrink-0 ${
                    activeFileTab === "main"
                      ? "border-cyan-500 text-slate-900 dark:text-slate-100 bg-white/50 dark:bg-white/[0.04]"
                      : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <Terminal
                    size={12}
                    className={
                      activeFileTab === "main"
                        ? "text-cyan-600 dark:text-cyan-400 shrink-0"
                        : "opacity-70 shrink-0"
                    }
                    aria-hidden="true"
                  />
                  <span className="truncate" title={descriptor.mainFile}>
                    {shortMainName}
                  </span>
                </button>
              )}

              <span className="hidden lg:inline-block ml-2.5 font-mono text-[11px] text-slate-400 dark:text-slate-500 truncate">
                {activeFilePathLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          {saveWorkspaceMutation.isPending ? (
            <span className="text-cyan-600 dark:text-cyan-400 font-medium hidden sm:inline">
              Saving...
            </span>
          ) : saveError ? (
            <span
              className="text-amber-600 dark:text-amber-400 font-medium hidden sm:inline"
              title={saveError}
            >
              Local only
            </span>
          ) : isDirty ? (
            <span className="text-amber-600 dark:text-amber-400 font-medium hidden sm:inline">
              Unsaved
            </span>
          ) : (
            <span className="text-emerald-600 dark:text-emerald-400 font-medium hidden sm:inline">
              {formatSavedClock(lastSavedAt)}
            </span>
          )}
          <span className="hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span data-testid="editor-cursor-pos" className="hidden sm:inline font-mono">
            Ln {cursorPos.line}, Col {cursorPos.column}
          </span>
          <span className="hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span>{languageLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{lineCount} lines</span>
          <span className="hidden md:inline" aria-hidden="true">
            ·
          </span>
          <span className="hidden md:inline">{byteSize} B</span>
        </div>
      </div>

      {newFileError && (
        <div className="px-3.5 py-1.5 border-b border-rose-500/20 bg-rose-500/10 text-[11px] text-rose-700 dark:text-rose-300 shrink-0">
          {newFileError}
        </div>
      )}

      {/* Vertically Resizable IDE Split: Code Editor (Top) + Output Drawer (Bottom) */}
      <div
        ref={splitBodyRef}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        {/* Line-Numbered Colorized Code Editor */}
        <div
          style={
            drawerCollapsed
              ? { flex: "1 1 0%" }
              : { height: `${editorPct}%` }
          }
          className="min-h-[150px] flex bg-[#0b101b] text-slate-100 overflow-hidden"
        >
          <label htmlFor={editorId} className="sr-only">
            Source code for {activeFilePathLabel}
          </label>
          <CodeEditorSurface
            id={editorId}
            value={displayedCode}
            onChange={updateActiveFileCode}
            language={language}
            placeholder={`Write ${activeFilePathLabel} here...`}
            onFocusInside={() => setIsFocusedInside(true)}
            onCursorChange={setCursorPos}
            onSaveShortcut={handleSaveNow}
            onRunShortcut={() => {
              if (!isBusy && hasSubmittableCode) {
                triggerExecution("run");
              }
            }}
            onSubmitShortcut={() => {
              if (!isBusy && hasSubmittableCode) {
                triggerExecution("submit");
              }
            }}
          />
        </div>

        {/* Horizontal Resize Splitter (Editor <-> Output Drawer) */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize code editor and terminal output drawer"
          data-testid="splitter-editor-output"
          onPointerDown={startVerticalSplitDrag}
          onDoubleClick={() => {
            setEditorPct(60);
            setDrawerCollapsed(false);
          }}
          title="Drag to resize editor and output (double-click to reset)"
          className="h-2.5 shrink-0 cursor-row-resize border-y border-slate-200/70 dark:border-white/[0.08] bg-slate-100/70 dark:bg-slate-900/70 flex items-center justify-center group select-none"
        >
          <div
            className={`h-1 w-10 rounded-full transition-all ${
              isDraggingSplit
                ? "bg-cyan-400 w-14 shadow-[0_0_8px_rgba(6,182,212,0.5)]"
                : "bg-slate-300 dark:bg-white/20 group-hover:bg-cyan-400 group-hover:w-14"
            }`}
          />
        </div>

        {/* Bottom Output & Automated Tests Drawer */}
        <div
          style={
            drawerCollapsed
              ? undefined
              : { height: `${100 - editorPct}%` }
          }
          className={`flex flex-col min-h-[42px] bg-white/40 dark:bg-slate-950/45 overflow-hidden ${
            drawerCollapsed ? "shrink-0" : ""
          }`}
        >
          {/* Output Tab Bar + Actions */}
          <div className="px-3.5 border-b border-slate-200/70 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0 bg-white/45 dark:bg-slate-900/50">
            <div
              role="tablist"
              aria-label="Execution output"
              className="flex items-center gap-1 overflow-x-auto"
            >
              {(
                [
                  {
                    id: "output",
                    label: "Terminal Output",
                  },
                  {
                    id: "tests",
                    label: "Tests",
                    count: latestResult?.tests.length ?? 0,
                  },
                  {
                    id: "errors",
                    label: "Errors",
                    hasAlert: hasErrorsContent,
                  },
                  {
                    id: "stderr",
                    label: "Stderr",
                  },
                  {
                    id: "history",
                    label: "History",
                    count: historyQuery.data?.length ?? 0,
                  },
                ] as const
              ).map((tab) => {
                const active = !drawerCollapsed && activeOutputTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setActiveOutputTab(tab.id);
                      setDrawerCollapsed(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? "border-cyan-500 text-slate-900 dark:text-white"
                        : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    {tab.id === "history" && (
                      <History size={12} aria-hidden="true" className="opacity-75" />
                    )}
                    <span>{tab.label}</span>
                    {"count" in tab && tab.count > 0 && (
                      <span className="tabular-nums text-[11px] text-cyan-600 dark:text-cyan-400">
                        {tab.count}
                      </span>
                    )}
                    {"hasAlert" in tab && tab.hasAlert && (
                      <span className="text-[11px] font-semibold text-rose-500">!</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {(latestResult || activeOutputTab === "history") && (
                <button
                  type="button"
                  onClick={handleCopyOutput}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  {copiedOutput ? (
                    <>
                      <Check size={11} className="text-emerald-500" aria-hidden="true" />
                      <span className="text-emerald-500">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={11} aria-hidden="true" />
                      <span className="hidden sm:inline">Copy Output</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerCollapsed((c) => !c)}
                aria-label={drawerCollapsed ? "Show terminal drawer" : "Hide terminal drawer"}
                title={drawerCollapsed ? "Show Terminal" : "Hide Terminal"}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                {drawerCollapsed ? (
                  <>
                    <ChevronUp size={13} aria-hidden="true" />
                    <span className="hidden md:inline">Show Terminal</span>
                  </>
                ) : (
                  <>
                    <ChevronDown size={13} aria-hidden="true" />
                    <span className="hidden md:inline">Hide Terminal</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Status Strip */}
          <div
            className="px-3.5 py-2 border-b border-slate-200/60 dark:border-white/[0.07] bg-white/35 dark:bg-slate-950/35 flex flex-wrap items-center justify-between gap-2 shrink-0"
            data-testid="runner-status-bar"
            data-status={currentStatus}
          >
            <div className="flex items-center gap-2.5 flex-wrap">
              <StatusDisplay
                status={currentStatus}
                mode={currentMode}
                queuePosition={latestResult?.queuePosition ?? null}
              />
              {latestResult && latestResult.summary.total > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {latestResult.summary.passed} / {latestResult.summary.total} tests passed
                  </span>
                </>
              )}
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Duration: {formatDuration(latestResult?.durationMs ?? null)}
            </div>
          </div>

          {/* Scrollable Output Content */}
          {!drawerCollapsed && (
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5 text-xs">
              {activeOutputTab === "history" ? (
                <div>
                  {historyQuery.isLoading ? (
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      <span>Loading execution history...</span>
                    </div>
                  ) : historyQuery.data && historyQuery.data.length > 0 ? (
                    <ul className="divide-y divide-slate-200/60 dark:divide-white/[0.07]">
                      {historyQuery.data.map((entry) => (
                        <li
                          key={`${entry.id}-${entry.jobId}`}
                          className="py-2 first:pt-0 last:pb-0 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`font-semibold ${
                                  entry.status === "Passed"
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : entry.status === "Failed" ||
                                      entry.status === "Compilation Error"
                                    ? "text-rose-600 dark:text-rose-400"
                                    : "text-amber-600 dark:text-amber-400"
                                }`}
                              >
                                {entry.status}
                              </span>
                              <span className="text-slate-400 dark:text-slate-500 uppercase font-mono text-[10px]">
                                {entry.mode}
                              </span>
                              {entry.totalCount > 0 && (
                                <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                                  {entry.passedCount}/{entry.totalCount} passed
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              <span>{formatDuration(entry.durationMs)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatHistoryTimestamp(entry.createdAt)}</span>
                            </div>
                          </div>
                          {entry.errorSummary && (
                            <pre className="p-2 rounded-md bg-slate-950/90 text-rose-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap line-clamp-3">
                              {entry.errorSummary}
                            </pre>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-slate-500 dark:text-slate-400 italic">
                      No execution history recorded for this exercise yet.
                    </p>
                  )}
                </div>
              ) : !latestResult && !submitError ? (
                <p className="text-slate-500 dark:text-slate-400 italic">
                  {isBusy
                    ? currentMode === "run"
                      ? "Running your program..."
                      : "Running official container tests..."
                    : "Click Run (Ctrl+Enter) to see program output, or Submit (Ctrl+Shift+Enter) to verify official tests."}
                </p>
              ) : (
                <>
                  {activeOutputTab === "output" && (
                    <pre
                      data-testid="terminal-output-content"
                      className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[12px] leading-relaxed overflow-x-auto whitespace-pre-wrap min-h-[60px]"
                    >
                      {isBusy
                        ? "Executing inside isolated sandbox..."
                        : latestResult?.stdout ||
                          latestResult?.stderr ||
                          latestResult?.compilationError ||
                          latestResult?.runtimeError ||
                          latestResult?.internalMessage ||
                          "(program produced no output)"}
                    </pre>
                  )}

                  {activeOutputTab === "tests" && (
                    <div>
                      {latestResult && latestResult.tests.length > 0 ? (
                        <ul className="divide-y divide-slate-200/60 dark:divide-white/[0.07]">
                          {latestResult.tests.map((t, idx) => (
                            <li
                              key={`${t.name}-${idx}`}
                              className="py-2 first:pt-0 last:pb-0 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-slate-800 dark:text-slate-200 truncate">
                                  {t.name}
                                </span>
                                <span
                                  className={`font-medium shrink-0 ${
                                    t.status === "passed"
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : t.status === "failed"
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-slate-400"
                                  }`}
                                >
                                  {t.status === "passed"
                                    ? "PASS"
                                    : t.status === "failed"
                                    ? "FAIL"
                                    : "SKIP"}
                                </span>
                              </div>
                              {t.message && (
                                <pre className="mt-1 p-2.5 rounded-lg bg-slate-950/90 text-rose-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                                  {t.message}
                                </pre>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-slate-500 dark:text-slate-400">
                          {isBusy
                            ? "Waiting for test cases..."
                            : hasErrorsContent
                            ? "No test cases ran. Inspect the Errors tab for details."
                            : currentMode === "run"
                            ? "Program ran in Run mode. Click Submit to execute the official test suite."
                            : "No individual test lines reported."}
                        </p>
                      )}
                    </div>
                  )}

                  {activeOutputTab === "errors" && (
                    <div className="space-y-3">
                      {submitError && (
                        <pre className="p-3 rounded-lg bg-rose-950/60 text-rose-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                          {submitError}
                        </pre>
                      )}
                      {latestResult?.compilationError && (
                        <div className="space-y-1">
                          <p className="font-semibold text-rose-600 dark:text-rose-400">
                            Compilation Error
                          </p>
                          <pre className="p-3 rounded-lg bg-slate-950 text-rose-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                            {latestResult.compilationError}
                          </pre>
                        </div>
                      )}
                      {latestResult?.runtimeError && (
                        <div className="space-y-1">
                          <p className="font-semibold text-amber-600 dark:text-amber-400">
                            Runtime / Timeout Error
                          </p>
                          <pre className="p-3 rounded-lg bg-slate-950 text-amber-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                            {latestResult.runtimeError}
                          </pre>
                        </div>
                      )}
                      {latestResult?.internalMessage && (
                        <div className="space-y-1">
                          <p className="font-semibold text-amber-600 dark:text-amber-400">
                            Execution Environment Notice
                          </p>
                          <pre className="p-3 rounded-lg bg-slate-950 text-amber-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                            {latestResult.internalMessage}
                          </pre>
                        </div>
                      )}
                      {!hasErrorsContent && (
                        <p className="text-slate-500 dark:text-slate-400">
                          No compilation or runtime errors reported.
                        </p>
                      )}
                    </div>
                  )}

                  {activeOutputTab === "stderr" && (
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap min-h-[60px]">
                      {latestResult?.stderr || "(no standard error output)"}
                    </pre>
                  )}
                </>
              )}
            </div>
          )}

          {/* CLI Arguments Bar for Run Mode */}
          <div className="px-3.5 py-2 border-t border-slate-200/70 dark:border-white/[0.08] bg-white/40 dark:bg-slate-950/60 flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] font-medium text-cyan-700 dark:text-cyan-400 shrink-0">
              {runPrefix}
            </span>
            <input
              type="text"
              value={cliArgsText}
              onChange={(e) => setCliArgsText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isBusy && hasSubmittableCode) {
                  e.preventDefault();
                  triggerExecution("run");
                }
              }}
              aria-label="CLI arguments for Run mode"
              placeholder="Optional CLI arguments (e.g. 1 2 3 'foo bar')..."
              className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
            />
          </div>
        </div>
      </div>
    </PiscineGlassCard>
  );

  return (
    <>
      {isExpanded ? (
        <div
          className="fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-md"
          onClick={() => setIsExpanded(false)}
          aria-hidden="true"
        />
      ) : null}
      {ideCard}

      {/* Exercise Verified Celebration Card Modal (Nexus Hub Glass UI) */}
      {verifiedModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exercise-verified-title"
          data-testid="exercise-verified-modal"
          onClick={() => setVerifiedModalData(null)}
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-md flex items-center justify-center p-4"
        >
          <PiscineGlassCard
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md p-6 sm:p-8 text-center border-emerald-500/35 shadow-[0_24px_70px_rgba(16,185,129,0.2)]"
          >
            <div className="flex flex-col items-center">
              <div className="w-14 h-14 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-500 dark:text-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.22)]">
                <CheckCircle2 size={28} aria-hidden="true" />
              </div>

              <h3
                id="exercise-verified-title"
                className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white mt-4"
              >
                Exercise Verified
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                All official harness assertions passed successfully.
              </p>

              <div
                className={`w-full grid grid-cols-2 divide-x divide-slate-200/70 dark:divide-white/[0.08] ${PISCINE_SUBSURFACE} mt-6`}
              >
                <div className="px-4 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Active Time
                  </p>
                  <p className="text-base font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                    {formatActiveHumanTime(verifiedModalData.activeSeconds)}
                  </p>
                </div>
                <div className="px-4 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Harness Tests
                  </p>
                  <p className="text-base font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                    {verifiedModalData.passed} / {verifiedModalData.total} Passed
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setVerifiedModalData(null)}
                className={`${PISCINE_BTN_PRIMARY} mt-6 px-6`}
              >
                Continue Practice
              </button>
            </div>
          </PiscineGlassCard>
        </div>
      )}
    </>
  );
}
