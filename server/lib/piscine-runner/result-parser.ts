import type {
  ExecutionMode,
  ExecutionStatus,
  ExecutionSummary,
  RawProcessResult,
  RunnerLanguage,
  TestCaseResult,
} from "./types.js";

export interface ParsedExecutionOutput {
  status: ExecutionStatus;
  summary: ExecutionSummary;
  tests: TestCaseResult[];
  compilationError: string | null;
  runtimeError: string | null;
  internalMessage: string | null;
}

function emptySummary(): ExecutionSummary {
  return { total: 0, passed: 0, failed: 0, ignored: 0 };
}

function summarizeTests(tests: TestCaseResult[]): ExecutionSummary {
  let passed = 0;
  let failed = 0;
  let ignored = 0;
  for (const t of tests) {
    if (t.status === "passed") passed++;
    else if (t.status === "failed") failed++;
    else ignored++;
  }
  return {
    total: tests.length,
    passed,
    failed,
    ignored,
  };
}

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\u001b\[[0-9;]*m/g, "");
}

export function sanitizeRunnerStderr(stderr: string): string {
  if (!stderr) return "";
  const stripped = stderr.replace(
    /^Picked up (?:JAVA_TOOL_OPTIONS|_JAVA_OPTIONS):.*(?:\r?\n|$)/gm,
    ""
  );
  if (stripped === stderr) return stderr;
  return stripped.trim().length === 0 ? "" : stripped.replace(/^\r?\n+/, "");
}

function combineOutput(stdout: string, stderr: string): string {
  return [stripAnsi(stdout), stripAnsi(sanitizeRunnerStderr(stderr))]
    .filter(Boolean)
    .join("\n")
    .trim();
}

export function parseRustOutput(raw: RawProcessResult): ParsedExecutionOutput {
  if (raw.spawnError) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: raw.spawnError,
    };
  }

  if (raw.timedOut) {
    return {
      status: "Timeout",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: "Execution exceeded the maximum allowed time limit and was terminated.",
      internalMessage: null,
    };
  }

  const combined = combineOutput(raw.stdout, raw.stderr);

  if (combined.includes("No test file found for the exercise:")) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: combined,
    };
  }

  // Official test-rust entrypoint outputs "Solution did not compile." on `cargo test --no-run` failure
  const hasRustCompileError =
    combined.includes("Solution did not compile.") ||
    (/\berror(\[E\d+\])?:/m.test(combined) && !/^test\s+\S+\s+\.\.\.\s+(ok|FAILED|ignored)/m.test(combined));

  if (hasRustCompileError && raw.exitCode !== 0) {
    return {
      status: "Compilation Error",
      summary: emptySummary(),
      tests: [],
      compilationError: combined || "Rust compilation failed.",
      runtimeError: null,
      internalMessage: null,
    };
  }

  const tests: TestCaseResult[] = [];
  const lineRegex = /^test\s+([^\s]+)(?:\s+-\s+should panic(?:\s+with\s+`[^`]*`)?)?\s+\.\.\.\s+(ok|FAILED|ignored)\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = lineRegex.exec(combined)) !== null) {
    const [, name, outcome] = match;
    tests.push({
      name,
      status: outcome === "ok" ? "passed" : outcome === "FAILED" ? "failed" : "skipped",
    });
  }

  // Attach failure details if `failures:` block exists
  const failuresIdx = combined.indexOf("\nfailures:\n");
  if (failuresIdx !== -1 && tests.some((t) => t.status === "failed")) {
    const failureBlock = combined.slice(failuresIdx);
    for (const t of tests) {
      if (t.status === "failed") {
        const escaped = t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const detailMatch = failureBlock.match(
          new RegExp(`---- ${escaped} stdout ----\\n([\\s\\S]*?)(?=\\n---- |\\nfailures:|$)`)
        );
        if (detailMatch?.[1]) {
          t.message = detailMatch[1].trim();
        }
      }
    }
  }

  let summary = summarizeTests(tests);
  if (summary.total === 0) {
    const sumMatch = combined.match(
      /test result:\s+(?:ok|FAILED)\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;\s+(\d+)\s+ignored;/
    );
    if (sumMatch) {
      const passed = Number(sumMatch[1]);
      const failed = Number(sumMatch[2]);
      const ignored = Number(sumMatch[3]);
      summary = { total: passed + failed + ignored, passed, failed, ignored };
    }
  }

  if (raw.exitCode === 0) {
    return {
      status: "Passed",
      summary,
      tests,
      compilationError: null,
      runtimeError: null,
      internalMessage: null,
    };
  }

  const runtimeError =
    tests.length === 0
      ? combined || "Test execution failed."
      : combined.includes("Some tests weren't ran")
      ? "Some tests did not finish running (possible early process exit)."
      : null;

  return {
    status: "Failed",
    summary,
    tests,
    compilationError: null,
    runtimeError,
    internalMessage: null,
  };
}

export function parseGoOutput(raw: RawProcessResult): ParsedExecutionOutput {
  if (raw.spawnError) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: raw.spawnError,
    };
  }

  if (raw.timedOut) {
    return {
      status: "Timeout",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: "Execution exceeded the maximum allowed time limit and was terminated.",
      internalMessage: null,
    };
  }

  const combined = combineOutput(raw.stdout, raw.stderr);

  if (
    raw.exitCode !== 0 &&
    (/^# /m.test(combined) ||
      /syntax error:|undefined:|cannot use |too many arguments|not enough arguments|declared and not used|imported and not used|cannot find package/i.test(
        combined
      ))
  ) {
    return {
      status: "Compilation Error",
      summary: emptySummary(),
      tests: [],
      compilationError: combined,
      runtimeError: null,
      internalMessage: null,
    };
  }

  const tests: TestCaseResult[] = [];
  const goTestLine = /^--- (PASS|FAIL|SKIP):\s+([^\s(]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = goTestLine.exec(combined)) !== null) {
    tests.push({
      name: m[2],
      status: m[1] === "PASS" ? "passed" : m[1] === "FAIL" ? "failed" : "skipped",
    });
  }

  if (raw.exitCode === 0) {
    if (tests.length === 0) {
      tests.push({ name: "Official Go test suite", status: "passed" });
    }
    return {
      status: "Passed",
      summary: summarizeTests(tests),
      tests,
      compilationError: null,
      runtimeError: null,
      internalMessage: null,
    };
  }

  // `rc` restriction check or challenge.Fatalf failure
  if (tests.length === 0) {
    tests.push({
      name: "Official Go test suite",
      status: "failed",
      message: combined || "Go test run failed.",
    });
  }

  const isPanicOrConstraint =
    /panic:|Your Go files cannot use|Missing Go file|not allowed/i.test(combined);

  return {
    status: "Failed",
    summary: summarizeTests(tests),
    tests,
    compilationError: null,
    runtimeError: isPanicOrConstraint ? combined : null,
    internalMessage: null,
  };
}

export function parseJsOutput(raw: RawProcessResult): ParsedExecutionOutput {
  if (raw.spawnError) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: raw.spawnError,
    };
  }

  if (raw.timedOut) {
    return {
      status: "Timeout",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: "Execution exceeded the maximum allowed time limit and was terminated.",
      internalMessage: null,
    };
  }

  const combined = combineOutput(raw.stdout, raw.stderr);

  if (combined.includes("Missing test for ")) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: combined,
    };
  }

  if (raw.exitCode !== 0 && /\bSyntaxError:/m.test(combined)) {
    return {
      status: "Compilation Error",
      summary: emptySummary(),
      tests: [],
      compilationError: combined,
      runtimeError: null,
      internalMessage: null,
    };
  }

  const tests: TestCaseResult[] = [];
  // Inline JSON exercises emit: `<description>: PASS` or `<description>: FAIL`
  const inlineRegex = /^(.+?):\s+(PASS|FAIL)\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = inlineRegex.exec(combined)) !== null) {
    tests.push({
      name: m[1].trim(),
      status: m[2] === "PASS" ? "passed" : "failed",
    });
  }

  // Standard test.mjs emits: `<exercise> passed (<N> tests)`
  const passedAllMatch = combined.match(/^(.+?)\s+passed\s+\((\d+)\s+tests?\)/m);
  if (raw.exitCode === 0) {
    if (tests.length === 0 && passedAllMatch) {
      const count = Math.max(1, Number(passedAllMatch[2]));
      return {
        status: "Passed",
        summary: { total: count, passed: count, failed: 0, ignored: 0 },
        tests: [{ name: `${passedAllMatch[1]} (${count} checks)`, status: "passed" }],
        compilationError: null,
        runtimeError: null,
        internalMessage: null,
      };
    }
    if (tests.length === 0) {
      tests.push({ name: "Official JavaScript test suite", status: "passed" });
    }
    return {
      status: "Passed",
      summary: summarizeTests(tests),
      tests,
      compilationError: null,
      runtimeError: null,
      internalMessage: null,
    };
  }

  const failedNumMatch = combined.match(/test\s+#(\d+)\s+failed:/i);
  if (tests.length === 0) {
    tests.push({
      name: failedNumMatch ? `Test #${failedNumMatch[1]}` : "Official JavaScript test suite",
      status: "failed",
      message: combined || "JavaScript test run failed.",
    });
  }

  return {
    status: "Failed",
    summary: summarizeTests(tests),
    tests,
    compilationError: null,
    runtimeError: combined.includes("import keyword not allowed")
      ? "ES module `import` statements are disallowed by the official JavaScript runner."
      : failedNumMatch
      ? combined
      : null,
    internalMessage: null,
  };
}

export function parseJavaOutput(raw: RawProcessResult): ParsedExecutionOutput {
  if (raw.spawnError) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: raw.spawnError,
    };
  }

  if (raw.timedOut) {
    return {
      status: "Timeout",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: "Execution exceeded the maximum allowed time limit and was terminated.",
      internalMessage: null,
    };
  }

  const combined = combineOutput(raw.stdout, raw.stderr);

  if (
    /\/app\/tests\/[^\s]+_test/.test(combined) &&
    /(No such file or directory|cannot stat)/i.test(combined)
  ) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: combined,
    };
  }

  const hasJUnitSummary = /Test run finished after|== JUnit Platform Test Run ==/.test(combined);
  const isCompileFailure =
    raw.exitCode !== 0 &&
    !hasJUnitSummary &&
    (/COMPILATION ERROR|maven-compiler-plugin|Compilation failure/i.test(combined) ||
      /\.java:\[\d+,\d+\]|\.java:\d+:\s*error:|cannot find symbol|should be declared in a file named/i.test(
        combined
      ) ||
      /^\d+\s+errors?$/m.test(combined));

  if (isCompileFailure) {
    return {
      status: "Compilation Error",
      summary: emptySummary(),
      tests: [],
      compilationError: combined || "Java compilation failed.",
      runtimeError: null,
      internalMessage: null,
    };
  }

  const readJUnitCount = (label: string): number => {
    const match = combined.match(new RegExp(`\\[\\s*(\\d+)\\s+${label}\\s*\\]`));
    return match ? Number(match[1]) : 0;
  };

  const found = readJUnitCount("tests found");
  const skipped = readJUnitCount("tests skipped");
  const aborted = readJUnitCount("tests aborted");
  const successful = readJUnitCount("tests successful");
  const failed = readJUnitCount("tests failed");

  const tests: TestCaseResult[] = [];
  const cleanStdout = stripAnsi(raw.stdout);
  const failuresSource = cleanStdout.includes("Failures:\n") ? cleanStdout : combined;
  const failuresIdx = failuresSource.indexOf("Failures:\n");
  if (failuresIdx !== -1) {
    const failuresBlock = failuresSource.slice(failuresIdx + "Failures:\n".length);
    const entryRegex = /^\s*\d+\)\s+([^\n]+?)\s+->\s+([\s\S]*?)(?=\n\s*\d+\)\s+|$(?!\n))/gm;
    let match: RegExpExecArray | null;
    while ((match = entryRegex.exec(failuresBlock)) !== null) {
      const testName = match[1].replace(/\(\)$/, "").trim();
      const detail = match[2].trim();
      tests.push({
        name: testName || "JUnit Test Case",
        status: "failed",
        message: detail,
      });
    }
  }

  const totalCount = found > 0 ? found : successful + failed + skipped + aborted;
  const ignoredCount = skipped + aborted;

  if (raw.exitCode === 0) {
    const passedCount = successful > 0 ? successful : Math.max(1, totalCount - failed - ignoredCount);
    if (tests.length === 0) {
      tests.push({
        name: `Official JUnit test suite (${passedCount} checks)`,
        status: "passed",
      });
    }
    return {
      status: "Passed",
      summary: {
        total: totalCount > 0 ? totalCount : passedCount,
        passed: passedCount,
        failed: 0,
        ignored: ignoredCount,
      },
      tests,
      compilationError: null,
      runtimeError: null,
      internalMessage: null,
    };
  }

  if (tests.length === 0) {
    tests.push({
      name: "Official JUnit test suite",
      status: "failed",
      message: combined || "Java test execution failed.",
    });
  }

  const resolvedFailed = Math.max(failed, tests.filter((t) => t.status === "failed").length);
  const resolvedTotal = Math.max(totalCount, successful + resolvedFailed + ignoredCount);

  return {
    status: "Failed",
    summary: {
      total: resolvedTotal,
      passed: successful,
      failed: resolvedFailed,
      ignored: ignoredCount,
    },
    tests,
    compilationError: null,
    runtimeError: !hasJUnitSummary && combined ? combined : null,
    internalMessage: null,
  };
}

export function parseDirectRunOutput(
  language: RunnerLanguage,
  raw: RawProcessResult
): ParsedExecutionOutput {
  if (raw.spawnError) {
    return {
      status: "Internal Error",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: raw.spawnError,
    };
  }

  if (raw.timedOut) {
    return {
      status: "Timeout",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: "Execution exceeded the maximum allowed time limit and was terminated.",
      internalMessage: null,
    };
  }

  if (raw.exitCode === 0) {
    return {
      status: "Passed",
      summary: emptySummary(),
      tests: [],
      compilationError: null,
      runtimeError: null,
      internalMessage: null,
    };
  }

  const combined = combineOutput(raw.stdout, raw.stderr);
  const isCompileErr =
    (language === "rust" && /\berror(\[E\d+\])?:|could not compile/i.test(combined)) ||
    (language === "go" &&
      (/^# /m.test(combined) ||
        /syntax error:|undefined:|cannot use |too many arguments|not enough arguments|declared and not used|imported and not used|cannot find package/i.test(
          combined
        ))) ||
    (language === "java" &&
      (/\.java:\d+:\s*error:|cannot find symbol|should be declared in a file named|COMPILATION ERROR/i.test(
        combined
      ) ||
        /^\d+\s+errors?$/m.test(combined))) ||
    (language === "javascript" && /\bSyntaxError:/m.test(combined));

  if (isCompileErr) {
    return {
      status: "Compilation Error",
      summary: emptySummary(),
      tests: [],
      compilationError: combined || "Compilation failed.",
      runtimeError: null,
      internalMessage: null,
    };
  }

  return {
    status: "Failed",
    summary: emptySummary(),
    tests: [],
    compilationError: null,
    runtimeError: combined || `Program exited with status ${raw.exitCode ?? "unknown"}.`,
    internalMessage: null,
  };
}

export function parseExecutionOutput(
  language: RunnerLanguage,
  raw: RawProcessResult,
  mode: ExecutionMode = "submit"
): ParsedExecutionOutput {
  if (mode === "run") {
    return parseDirectRunOutput(language, raw);
  }

  switch (language) {
    case "rust":
      return parseRustOutput(raw);
    case "go":
      return parseGoOutput(raw);
    case "javascript":
      return parseJsOutput(raw);
    case "java":
      return parseJavaOutput(raw);
    default: {
      const _exhaustive: never = language;
      return {
        status: "Internal Error",
        summary: emptySummary(),
        tests: [],
        compilationError: null,
        runtimeError: null,
        internalMessage: `Unsupported language: ${String(_exhaustive)}`,
      };
    }
  }
}
