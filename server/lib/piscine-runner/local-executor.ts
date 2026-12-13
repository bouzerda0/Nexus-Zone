import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  collectJavaFilesFromDir,
  detectJavaMainClass,
  DIRECT_JAVA_JVM_FLAGS,
  DIRECT_JAVAC_FAST_FLAGS,
  validateJavaMainClass,
} from "./java-runner-utils.js";
import { ensureOciRootfs } from "./oci-sandbox.js";
import type { ExecutionMode, LanguageRuntimeSpec, RawProcessResult } from "./types.js";

const execFileAsync = promisify(execFile);
const MAX_STREAM_BYTES = 128 * 1024;
const LOCAL_PROBE_TTL_MS = 20_000;
const ROOTFS_FETCH_RETRY_COOLDOWN_MS = 60_000;
const JAVA_RUNTIME_JAR_FILTER = /junit|assertj|opentest4j|apiguardian|byte-buddy/;

export const JDK_MISSING_NOTICE =
  "JDK (javac/java) is not installed on this host environment. Install OpenJDK (e.g. openjdk-17-jdk-headless) or configure CODE_RUNNER_URL.";

export const RUST_TOOLCHAIN_MISSING_NOTICE =
  "Rust toolchain (rustc/cargo) is not installed on this host environment. Install rustc and cargo or configure CODE_RUNNER_URL.";

export interface LocalJavaAvailability {
  available: boolean;
  javaVersion: string | null;
  javacVersion: string | null;
  reason: string | null;
}

export interface LocalRustAvailability {
  available: boolean;
  rustcVersion: string | null;
  cargoVersion: string | null;
  reason: string | null;
}

/**
 * True when a child process failed because the host is missing the executable
 * needed to run an exercise (Vercel/serverless images ship neither `unshare`
 * nor the language toolchains). Callers use this to transparently forward the
 * submission to the remote runner instead of surfacing a spawn error.
 */
export function isMissingToolchainFailureMessage(message?: string | null): boolean {
  if (!message) return false;
  return (
    /spawn\s+(?:unshare|javac|java|rustc|cargo)\s+ENOENT/i.test(message) ||
    /ENOENT[^\n]*(?:unshare|javac|java|rustc|cargo)/i.test(message) ||
    /(?:unshare|javac|javac\.exe|rustc|cargo):\s*(?:command )?not found/i.test(message)
  );
}

let cachedLocalProbe: {
  key: string;
  value: LocalJavaAvailability;
  expiresAt: number;
} | null = null;
let cachedTestsUtilityJars: { root: string; jars: string[] } | null = null;
let lastRootfsFetchFailureAt = 0;
const localHarnessLocks = new Map<string, Promise<string | null>>();

/**
 * Constructs a strictly minimal environment for child `javac` / `java` processes.
 * Host secrets (DATABASE_URL, JWT_SECRET, API keys, etc.) are never forwarded.
 */
export function buildSafeJavaEnv(opts?: {
  tmpDir?: string;
  extraVars?: Record<string, string>;
}): NodeJS.ProcessEnv {
  const javaHome = (process.env.JAVA_HOME || "").trim();
  const basePath =
    process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
  const safePath = javaHome
    ? `${path.join(javaHome, "bin")}${path.delimiter}${basePath}`
    : basePath;
  const tmpDir = opts?.tmpDir || os.tmpdir();

  const env: NodeJS.ProcessEnv = {
    PATH: safePath,
    LANG: process.env.LANG || "C.UTF-8",
    LC_ALL: process.env.LC_ALL || "C.UTF-8",
    HOME: tmpDir,
    TMPDIR: tmpDir,
    TEMP: tmpDir,
    TMP: tmpDir,
  };

  if (javaHome) {
    env.JAVA_HOME = javaHome;
  }
  if (opts?.extraVars) {
    for (const [key, value] of Object.entries(opts.extraVars)) {
      env[key] = value;
    }
  }
  return env;
}

function getDirectTimeoutMs(runtime: LanguageRuntimeSpec): number {
  const configured = Number(process.env.DIRECT_JAVA_TIMEOUT_MS || 8000);
  const clamped = Number.isFinite(configured) && configured >= 3000 ? configured : 8000;
  return Math.min(runtime.timeoutMs, clamped);
}

export async function probeLocalJava(): Promise<LocalJavaAvailability> {
  const javaHomeKey = `${(process.env.JAVA_HOME || "").trim()}::${process.env.PATH || ""}`;
  const now = Date.now();
  if (
    cachedLocalProbe &&
    cachedLocalProbe.key === javaHomeKey &&
    cachedLocalProbe.expiresAt > now
  ) {
    return cachedLocalProbe.value;
  }

  const env = buildSafeJavaEnv();
  let result: LocalJavaAvailability;
  try {
    const [javacRes, javaRes] = await Promise.all([
      execFileAsync("javac", ["-version"], { shell: false, timeout: 2500, env }),
      execFileAsync("java", ["-version"], { shell: false, timeout: 2500, env }),
    ]);
    const javacVersion =
      (javacRes.stdout || javacRes.stderr || "").trim().split("\n")[0] || null;
    const javaVersion =
      (javaRes.stderr || javaRes.stdout || "").trim().split("\n")[0] || null;
    result = {
      available: true,
      javaVersion,
      javacVersion,
      reason: null,
    };
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    const detail = (e?.stderr || e?.message || "JDK not found").split("\n")[0].trim();
    result = {
      available: false,
      javaVersion: null,
      javacVersion: null,
      reason: detail.includes("ENOENT")
        ? JDK_MISSING_NOTICE
        : `${JDK_MISSING_NOTICE} (${detail})`,
    };
  }

  cachedLocalProbe = {
    key: javaHomeKey,
    value: result,
    expiresAt: Date.now() + LOCAL_PROBE_TTL_MS,
  };
  return result;
}

let cachedRustProbe: {
  key: string;
  value: LocalRustAvailability;
  expiresAt: number;
} | null = null;

export async function probeLocalRust(): Promise<LocalRustAvailability> {
  const envKey = `${process.env.CARGO_HOME || ""}::${process.env.RUSTUP_HOME || ""}::${process.env.PATH || ""}`;
  const now = Date.now();
  if (
    cachedRustProbe &&
    cachedRustProbe.key === envKey &&
    cachedRustProbe.expiresAt > now
  ) {
    return cachedRustProbe.value;
  }

  // rustup shims need RUSTUP_HOME even though HOME is sandboxed to a temp dir.
  let rustupHome = (process.env.RUSTUP_HOME || "").trim();
  if (!rustupHome) {
    const candidate = path.join(os.homedir(), ".rustup");
    try {
      await fs.access(candidate);
      rustupHome = candidate;
    } catch {
      // No rustup installation on this host.
    }
  }
  const env = buildSafeJavaEnv({
    extraVars: {
      ...(rustupHome ? { RUSTUP_HOME: rustupHome } : {}),
      ...(process.env.RUSTUP_TOOLCHAIN
        ? { RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN }
        : {}),
      ...(process.env.CARGO_HOME ? { CARGO_HOME: process.env.CARGO_HOME } : {}),
    },
  });
  let result: LocalRustAvailability;
  try {
    const [rustcRes, cargoRes] = await Promise.all([
      execFileAsync("rustc", ["--version"], { shell: false, timeout: 2500, env }),
      execFileAsync("cargo", ["--version"], { shell: false, timeout: 2500, env }),
    ]);
    result = {
      available: true,
      rustcVersion: (rustcRes.stdout || "").trim().split("\n")[0] || null,
      cargoVersion: (cargoRes.stdout || "").trim().split("\n")[0] || null,
      reason: null,
    };
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    const detail = (e?.stderr || e?.message || "Rust toolchain not found")
      .split("\n")[0]
      .trim();
    result = {
      available: false,
      rustcVersion: null,
      cargoVersion: null,
      reason: detail.includes("ENOENT")
        ? RUST_TOOLCHAIN_MISSING_NOTICE
        : `${RUST_TOOLCHAIN_MISSING_NOTICE} (${detail})`,
    };
  }

  cachedRustProbe = {
    key: envKey,
    value: result,
    expiresAt: Date.now() + LOCAL_PROBE_TTL_MS,
  };
  return result;
}

function spawnCapped(
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }
): Promise<RawProcessResult> {
  const started = Date.now();
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let timedOut = false;

  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env,
      shell: false,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      timedOut = true;
      if (typeof child.pid === "number") {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      } else {
        child.kill("SIGKILL");
      }
    }, opts.timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdoutBytes < MAX_STREAM_BYTES) {
        const slice = chunk.subarray(0, MAX_STREAM_BYTES - stdoutBytes);
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes < MAX_STREAM_BYTES) {
        const slice = chunk.subarray(0, MAX_STREAM_BYTES - stderrBytes);
        stderrChunks.push(slice);
        stderrBytes += slice.length;
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: null,
        signal: null,
        timedOut,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        durationMs: Date.now() - started,
        spawnError: err.message || `Failed to spawn ${cmd}`,
      });
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        signal: signal ? String(signal) : null,
        timedOut,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        durationMs: Date.now() - started,
      });
    });
  });
}

async function collectJarsRecursive(
  rootDir: string,
  out: string[] = []
): Promise<string[]> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      await collectJarsRecursive(full, out);
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".jar") &&
      JAVA_RUNTIME_JAR_FILTER.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

async function ensureLocalCompiledHarness(params: {
  cachedAppRoot: string;
  extraClasspath: string[];
  env: NodeJS.ProcessEnv;
}): Promise<string | null> {
  const { cachedAppRoot, extraClasspath, env } = params;
  const harnessDir = path.join(os.tmpdir(), "nexus-local-java-harness");
  const marker = path.join(harnessDir, ".ready");
  const mainClassFile = path.join(harnessDir, "TestRunnerMain.class");

  try {
    await Promise.all([fs.access(marker), fs.access(mainClassFile)]);
    return harnessDir;
  } catch {
    // Needs compilation
  }

  const existing = localHarnessLocks.get(harnessDir);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const runnerMain = path.join(cachedAppRoot, "tests", "TestRunnerMain.java");
    const stopExt = path.join(cachedAppRoot, "tests", "StopAfterFailureExtension.java");
    try {
      await fs.access(runnerMain);
    } catch {
      return null;
    }

    const srcs = [runnerMain];
    await fs
      .access(stopExt)
      .then(() => srcs.push(stopExt))
      .catch(() => {});

    await fs.mkdir(harnessDir, { recursive: true, mode: 0o755 });
    const cp = extraClasspath.join(path.delimiter);
    const res = await spawnCapped(
      "javac",
      [...DIRECT_JAVAC_FAST_FLAGS, "-d", harnessDir, ...(cp ? ["-cp", cp] : []), ...srcs],
      { cwd: cachedAppRoot, env, timeoutMs: 15_000 }
    );
    if (res.exitCode !== 0 || res.timedOut || res.spawnError) {
      return null;
    }
    await fs.writeFile(marker, "v1\n", "utf8");
    return harnessDir;
  })().finally(() => {
    localHarnessLocks.delete(harnessDir);
  });

  localHarnessLocks.set(harnessDir, task);
  return task;
}

async function scanCandidateTestDir(
  dir: string,
  cachedAppRoot: string,
  baseExtraClasspath: string[],
  junitJar: string,
  env: NodeJS.ProcessEnv
) {
  const extraClasspath = [...baseExtraClasspath];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const javaFiles = entries
    .filter((e) => e.isFile() && e.name.endsWith(".java"))
    .map((e) => path.join(dir, e.name));
  if (javaFiles.length === 0) return null;

  const runnerSupportFiles: string[] = [];
  let precompiledHarnessDir: string | null = null;
  let usesTestRunnerMain = false;

  if (!junitJar && extraClasspath.length === 0) {
    const utilityRoot = path.join(cachedAppRoot, "tests_utility");
    let cachedJars: string[];
    if (cachedTestsUtilityJars && cachedTestsUtilityJars.root === utilityRoot) {
      cachedJars = cachedTestsUtilityJars.jars;
    } else {
      cachedJars = await collectJarsRecursive(utilityRoot);
      if (cachedJars.length > 0) {
        cachedTestsUtilityJars = { root: utilityRoot, jars: cachedJars };
      }
    }

    if (cachedJars.length > 0) {
      extraClasspath.push(...cachedJars);
      precompiledHarnessDir = await ensureLocalCompiledHarness({
        cachedAppRoot,
        extraClasspath,
        env,
      });
      if (precompiledHarnessDir) {
        usesTestRunnerMain = true;
      } else {
        const runnerMain = path.join(cachedAppRoot, "tests", "TestRunnerMain.java");
        const stopExt = path.join(cachedAppRoot, "tests", "StopAfterFailureExtension.java");
        try {
          await fs.access(runnerMain);
          runnerSupportFiles.push(runnerMain);
          usesTestRunnerMain = true;
          await fs
            .access(stopExt)
            .then(() => runnerSupportFiles.push(stopExt))
            .catch(() => {});
        } catch {
          // No TestRunnerMain present
        }
      }
    }
  }

  return {
    testFiles: javaFiles,
    extraClasspath,
    runnerSupportFiles,
    precompiledHarnessDir,
    usesTestRunnerMain,
  };
}

async function resolveLocalTestArtifacts(
  runtime: LanguageRuntimeSpec,
  exerciseSlug: string,
  env: NodeJS.ProcessEnv
): Promise<{
  testFiles: string[];
  extraClasspath: string[];
  runnerSupportFiles: string[];
  precompiledHarnessDir: string | null;
  usesTestRunnerMain: boolean;
}> {
  const extraClasspath: string[] = [];
  const envCp = (process.env.JAVA_TEST_CLASSPATH || "").trim();
  if (envCp) {
    extraClasspath.push(...envCp.split(path.delimiter).filter(Boolean));
  }
  const junitJar = (process.env.JUNIT_PLATFORM_CONSOLE_JAR || "").trim();
  if (junitJar) {
    extraClasspath.push(junitJar);
  }

  const cachedAppRoot = path.join(os.tmpdir(), "nexus-oci-cache", "java", "rootfs", "app");
  const candidateTestRoots = [
    process.env.JAVA_TESTS_DIR,
    path.join(process.cwd(), "tests", `${exerciseSlug}_test`),
    path.join(cachedAppRoot, "tests", `${exerciseSlug}_test`),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const dir of candidateTestRoots) {
    try {
      const found = await scanCandidateTestDir(
        dir,
        cachedAppRoot,
        extraClasspath,
        junitJar,
        env
      );
      if (found) return found;
    } catch {
      // Directory not present
    }
  }

  // If unshare was blocked/unavailable on this host, ensureOciRootfs (pure fetch + tar)
  // can still stage the official Java JUnit suites + jars into OCI_CACHE_ROOT.
  const canAutoFetchTestRootfs =
    !junitJar &&
    !envCp &&
    !process.env.JAVA_TESTS_DIR &&
    process.env.NEXUS_SKIP_OCI_TEST_FETCH !== "1" &&
    Date.now() - lastRootfsFetchFailureAt > ROOTFS_FETCH_RETRY_COOLDOWN_MS;

  if (canAutoFetchTestRootfs) {
    try {
      await ensureOciRootfs(runtime);
      const cachedTestDir = path.join(cachedAppRoot, "tests", `${exerciseSlug}_test`);
      const found = await scanCandidateTestDir(
        cachedTestDir,
        cachedAppRoot,
        extraClasspath,
        junitJar,
        env
      );
      if (found) return found;
    } catch {
      lastRootfsFetchFailureAt = Date.now();
    }
  }

  return {
    testFiles: [],
    extraClasspath,
    runnerSupportFiles: [],
    precompiledHarnessDir: null,
    usesTestRunnerMain: false,
  };
}

export async function runLocalJava(params: {
  runtime: LanguageRuntimeSpec;
  workspaceDir: string;
  exerciseSlug: string;
  mode?: ExecutionMode;
  runArgs?: string[];
  mainClass?: string | null;
}): Promise<RawProcessResult> {
  const {
    runtime,
    workspaceDir,
    exerciseSlug,
    mode = "submit",
    runArgs = [],
    mainClass,
  } = params;
  const started = Date.now();
  const execRoot = path.join(os.tmpdir(), `java-exec-${crypto.randomUUID()}`);
  const outDir = path.join(execRoot, "out");
  const tmpDir = path.join(execRoot, "tmp");
  await fs.mkdir(outDir, { recursive: true, mode: 0o700 });
  await fs.mkdir(tmpDir, { recursive: true, mode: 0o700 });

  const env = buildSafeJavaEnv({ tmpDir });
  const timeoutMs = getDirectTimeoutMs(runtime);

  try {
    if (mode === "run") {
      const allJava = await collectJavaFilesFromDir(workspaceDir);
      const runFiles = allJava.filter((f) => !f.relPath.startsWith(`${exerciseSlug}/`));
      const targetFiles = runFiles.length > 0 ? runFiles : allJava;
      if (targetFiles.length === 0) {
        return {
          exitCode: 1,
          signal: null,
          timedOut: false,
          stdout: "",
          stderr: "No .java source files found in workspace.",
          durationMs: Date.now() - started,
        };
      }

      const sourcePaths = targetFiles.map((f) => path.join(workspaceDir, f.relPath));
      const compileRes = await spawnCapped(
        "javac",
        [...DIRECT_JAVAC_FAST_FLAGS, "-d", outDir, ...sourcePaths],
        { cwd: workspaceDir, env, timeoutMs }
      );
      if (compileRes.timedOut || compileRes.spawnError || compileRes.exitCode !== 0) {
        return {
          ...compileRes,
          durationMs: Date.now() - started,
        };
      }

      const resolvedMain = validateJavaMainClass(
        mainClass || detectJavaMainClass(targetFiles)
      );
      const execRes = await spawnCapped(
        "java",
        [
          ...DIRECT_JAVA_JVM_FLAGS,
          `-Djava.io.tmpdir=${tmpDir}`,
          "-cp",
          outDir,
          resolvedMain,
          ...runArgs,
        ],
        { cwd: workspaceDir, env, timeoutMs }
      );
      return {
        ...execRes,
        durationMs: Date.now() - started,
      };
    }

    const studentDir = path.join(workspaceDir, exerciseSlug);
    const studentEntries = await collectJavaFilesFromDir(studentDir);
    if (studentEntries.length === 0) {
      return {
        exitCode: 1,
        signal: null,
        timedOut: false,
        stdout: "",
        stderr: `No .java source files found for ${exerciseSlug}.`,
        durationMs: Date.now() - started,
      };
    }

    const {
      testFiles,
      extraClasspath,
      runnerSupportFiles,
      precompiledHarnessDir,
      usesTestRunnerMain,
    } = await resolveLocalTestArtifacts(runtime, exerciseSlug, env);
    if (testFiles.length === 0) {
      return {
        exitCode: 1,
        signal: null,
        timedOut: false,
        stdout: "",
        stderr: "",
        durationMs: Date.now() - started,
        spawnError:
          `Local test harness not found for ${exerciseSlug}. Configure Docker, OCI sandbox, or JAVA_TESTS_DIR / JUNIT_PLATFORM_CONSOLE_JAR to execute official JUnit tests locally.`,
      };
    }

    const cpEntries = [
      outDir,
      ...(precompiledHarnessDir ? [precompiledHarnessDir] : []),
      ...extraClasspath,
    ];
    const cpFlag = cpEntries.join(path.delimiter);
    const studentPaths = studentEntries.map((f) => path.join(studentDir, f.relPath));

    const compileArgs = [
      ...DIRECT_JAVAC_FAST_FLAGS,
      "-d",
      outDir,
      ...(cpEntries.length > 1 ? ["-cp", cpFlag] : []),
      ...studentPaths,
      ...runnerSupportFiles,
      ...testFiles,
    ];
    const compileRes = await spawnCapped("javac", compileArgs, {
      cwd: workspaceDir,
      env,
      timeoutMs,
    });
    if (compileRes.timedOut || compileRes.spawnError || compileRes.exitCode !== 0) {
      return {
        ...compileRes,
        durationMs: Date.now() - started,
      };
    }

    const junitJar = (process.env.JUNIT_PLATFORM_CONSOLE_JAR || "").trim();
    const testClassName = `${exerciseSlug}Test`;

    if (usesTestRunnerMain) {
      const passExitCode = 142;
      await fs.writeFile(path.join(outDir, ".exit"), String(passExitCode), "utf8");
      const execRes = await spawnCapped(
        "java",
        [
          ...DIRECT_JAVA_JVM_FLAGS,
          `-Djava.io.tmpdir=${tmpDir}`,
          "-cp",
          cpFlag,
          "TestRunnerMain",
          "--select-class",
          testClassName,
        ],
        {
          cwd: outDir,
          env: buildSafeJavaEnv({ tmpDir, extraVars: { EXERCISE: exerciseSlug } }),
          timeoutMs,
        }
      );
      return {
        ...execRes,
        exitCode:
          execRes.exitCode === passExitCode
            ? 0
            : execRes.exitCode === 0
              ? 1
              : execRes.exitCode,
        durationMs: Date.now() - started,
      };
    }

    const runTestArgs = junitJar
      ? [
          ...DIRECT_JAVA_JVM_FLAGS,
          `-Djava.io.tmpdir=${tmpDir}`,
          "-jar",
          junitJar,
          "--class-path",
          cpFlag,
          "--select-class",
          testClassName,
          "--disable-banner",
        ]
      : [
          ...DIRECT_JAVA_JVM_FLAGS,
          `-Djava.io.tmpdir=${tmpDir}`,
          "-cp",
          cpFlag,
          testClassName,
        ];

    const execRes = await spawnCapped("java", runTestArgs, {
      cwd: workspaceDir,
      env,
      timeoutMs,
    });
    return {
      ...execRes,
      durationMs: Date.now() - started,
    };
  } finally {
    await fs.rm(execRoot, { recursive: true, force: true }).catch(() => {});
  }
}
