import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  collectJavaFilesFromDir,
  detectJavaMainClass,
  FAST_JAVA_JVM_FLAGS,
  JAVAC_FAST_FLAGS,
  validateJavaMainClass,
} from "./java-runner-utils.js";
import type { ExecutionMode, LanguageRuntimeSpec, RawProcessResult } from "./types.js";

const execFileAsync = promisify(execFile);
const MAX_STREAM_BYTES = 128 * 1024;
const LOCAL_PROBE_TTL_MS = 20_000;
const JAVA_RUNTIME_JAR_FILTER = /junit|assertj|opentest4j|apiguardian|byte-buddy/;

export interface LocalJavaAvailability {
  available: boolean;
  javaVersion: string | null;
  javacVersion: string | null;
  reason: string | null;
}

let cachedLocalProbe: {
  key: string;
  value: LocalJavaAvailability;
  expiresAt: number;
} | null = null;
let cachedTestsUtilityJars: { root: string; jars: string[] } | null = null;
const localHarnessLocks = new Map<string, Promise<string | null>>();

function getLocalJavaEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const javaHome = (process.env.JAVA_HOME || "").trim();
  if (javaHome) {
    env.PATH = `${path.join(javaHome, "bin")}${path.delimiter}${env.PATH || ""}`;
  }
  return env;
}

export async function probeLocalJava(): Promise<LocalJavaAvailability> {
  const javaHomeKey = `${(process.env.JAVA_HOME || "").trim()}::${process.env.PATH || ""}`;
  const now = Date.now();
  if (cachedLocalProbe && cachedLocalProbe.key === javaHomeKey && cachedLocalProbe.expiresAt > now) {
    return cachedLocalProbe.value;
  }

  const env = getLocalJavaEnv();
  let result: LocalJavaAvailability;
  try {
    const [javacRes, javaRes] = await Promise.all([
      execFileAsync("javac", ["-version"], { shell: false, timeout: 2500, env }),
      execFileAsync("java", ["-version"], { shell: false, timeout: 2500, env }),
    ]);
    const javacVersion = (javacRes.stdout || javacRes.stderr || "").trim().split("\n")[0] || null;
    const javaVersion = (javaRes.stderr || javaRes.stdout || "").trim().split("\n")[0] || null;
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
      reason: `Local JDK (java/javac) is unavailable: ${detail}`,
    };
  }

  cachedLocalProbe = {
    key: javaHomeKey,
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

async function collectJarsRecursive(rootDir: string, out: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      await collectJarsRecursive(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".jar") && JAVA_RUNTIME_JAR_FILTER.test(entry.name)) {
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
    await fs.access(stopExt).then(() => srcs.push(stopExt)).catch(() => {});

    await fs.mkdir(harnessDir, { recursive: true, mode: 0o755 });
    const cp = extraClasspath.join(path.delimiter);
    const res = await spawnCapped(
      "javac",
      [...JAVAC_FAST_FLAGS, "-d", harnessDir, ...(cp ? ["-cp", cp] : []), ...srcs],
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

async function resolveLocalTestArtifacts(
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
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const javaFiles = entries
        .filter((e) => e.isFile() && e.name.endsWith(".java"))
        .map((e) => path.join(dir, e.name));
      if (javaFiles.length > 0) {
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
                await fs.access(stopExt).then(() => runnerSupportFiles.push(stopExt)).catch(() => {});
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
    } catch {
      // Directory not present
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
  const { runtime, workspaceDir, exerciseSlug, mode = "submit", runArgs = [], mainClass } = params;
  const started = Date.now();
  const env = getLocalJavaEnv();
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-java-out-"));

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
        [...JAVAC_FAST_FLAGS, "-d", outDir, ...sourcePaths],
        { cwd: workspaceDir, env, timeoutMs: runtime.timeoutMs }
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
        [...FAST_JAVA_JVM_FLAGS, "-cp", outDir, resolvedMain, ...runArgs],
        { cwd: workspaceDir, env, timeoutMs: runtime.timeoutMs }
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
    } = await resolveLocalTestArtifacts(exerciseSlug, env);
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
      ...JAVAC_FAST_FLAGS,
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
      timeoutMs: runtime.timeoutMs,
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
        [...FAST_JAVA_JVM_FLAGS, "-cp", cpFlag, "TestRunnerMain", "--select-class", testClassName],
        {
          cwd: outDir,
          env: { ...env, EXERCISE: exerciseSlug },
          timeoutMs: runtime.timeoutMs,
        }
      );
      return {
        ...execRes,
        exitCode: execRes.exitCode === passExitCode ? 0 : execRes.exitCode === 0 ? 1 : execRes.exitCode,
        durationMs: Date.now() - started,
      };
    }

    const runTestArgs = junitJar
      ? [
          ...FAST_JAVA_JVM_FLAGS,
          "-jar",
          junitJar,
          "--class-path",
          cpFlag,
          "--select-class",
          testClassName,
          "--disable-banner",
        ]
      : [...FAST_JAVA_JVM_FLAGS, "-cp", cpFlag, testClassName];

    const execRes = await spawnCapped("java", runTestArgs, {
      cwd: workspaceDir,
      env,
      timeoutMs: runtime.timeoutMs,
    });
    return {
      ...execRes,
      durationMs: Date.now() - started,
    };
  } finally {
    await fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
  }
}
