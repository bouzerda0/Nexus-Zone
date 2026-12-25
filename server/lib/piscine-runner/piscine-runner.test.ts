import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  getRuntimeSpec,
  MAX_SOURCE_CODE_BYTES,
  normalizeExerciseSlug,
  normalizeJavaExerciseSlug,
  resolveExerciseTarget,
} from "./runtime-registry.js";
import {
  prepareIsolatedWorkspace,
  resolveSafeWorkspacePath,
  validateExerciseSlug,
  validateSourceCode,
  validateWorkspaceFiles,
  WorkspaceValidationError,
} from "./workspace.js";
import {
  buildDockerRunInvocation,
  buildWarmContainerStartArgs,
  getWarmContainerName,
  resolveDockerEnvironment,
} from "./docker-executor.js";
import {
  detectJavaMainClass,
  FAST_JAVA_JVM_FLAGS,
  JAVAC_FAST_FLAGS,
  JAVA_DIRECT_RUN_SCRIPT,
  JAVA_FAST_TEST_SCRIPT,
} from "./java-runner-utils.js";
import {
  parseDirectRunOutput,
  parseGoOutput,
  parseJavaOutput,
  parseJsOutput,
  parseRustOutput,
  sanitizeRunnerStderr,
} from "./result-parser.js";
import { ExecutionQueue, ExecutionQueueError } from "./queue.js";
import { executeExerciseSubmission } from "./engine.js";
import { buildSafeJavaEnv } from "./local-executor.js";
import {
  aggregateSuiteOutcome,
  extractSubmittableFilesForExercise,
  SuiteExecutionManager,
} from "./suite-runner.js";

test("resolveExerciseTarget resolves Rust library and binary exercises", () => {
  const libTarget = resolveExerciseTarget({
    exerciseName: "Adding",
    trackKey: "rust",
    expectedFiles: ["adding/src/lib.rs"],
  });
  assert.equal(libTarget.supported, true);
  assert.equal(libTarget.language, "rust");
  assert.equal(libTarget.exerciseSlug, "adding");
  assert.equal(libTarget.targetFile, "adding/src/lib.rs");
  assert.equal(libTarget.isBinaryRust, false);

  const binTarget = resolveExerciseTarget({
    exerciseName: "Acronym",
    trackKey: "rust",
    expectedFiles: ["acronym/src/main.rs"],
  });
  assert.equal(binTarget.targetFile, "acronym/src/main.rs");
  assert.equal(binTarget.isBinaryRust, true);
});

test("resolveExerciseTarget resolves Go and JavaScript targets accurately", () => {
  const goFunc = resolveExerciseTarget({
    exerciseName: "Abort",
    trackKey: "go",
    expectedFiles: ["abort.go"],
  });
  assert.equal(goFunc.language, "go");
  assert.equal(goFunc.targetFile, "abort.go");
  assert.equal(goFunc.isMainGoPackage, false);

  const goMain = resolveExerciseTarget({
    exerciseName: "Print Alphabet",
    trackKey: "go",
    expectedFiles: ["printalphabet/main.go"],
  });
  assert.equal(goMain.language, "go");
  assert.equal(goMain.targetFile, "print_alphabet/main.go");
  assert.equal(goMain.isMainGoPackage, true);

  const jsTarget = resolveExerciseTarget({
    exerciseName: "Hello There",
    trackKey: "javascript",
  });
  assert.equal(jsTarget.language, "javascript");
  assert.equal(jsTarget.exerciseSlug, "hello-there");
  assert.equal(jsTarget.targetFile, "hello-there.js");
});

test("normalizeExerciseSlug handles punctuation safely", () => {
  assert.equal(normalizeExerciseSlug("Hello There!", "javascript"), "hello-there");
  assert.equal(normalizeExerciseSlug("Division and Remainder", "rust"), "division_and_remainder");
});

test("workspace validation blocks traversal, null bytes, empty input, and oversize code", () => {
  const base = path.join(os.tmpdir(), "nexus-test-base");
  assert.throws(
    () => resolveSafeWorkspacePath(base, "../etc/passwd"),
    WorkspaceValidationError
  );
  assert.throws(
    () => resolveSafeWorkspacePath(base, "/etc/passwd"),
    WorkspaceValidationError
  );
  assert.throws(
    () => validateExerciseSlug("../../evil"),
    WorkspaceValidationError
  );
  assert.throws(
    () => validateSourceCode("fn main() {}\0"),
    WorkspaceValidationError
  );
  assert.throws(
    () => validateSourceCode("   \n  "),
    WorkspaceValidationError
  );
  assert.throws(
    () => validateSourceCode("a".repeat(MAX_SOURCE_CODE_BYTES + 1)),
    WorkspaceValidationError
  );
});

test("prepareIsolatedWorkspace creates expected files and cleans up completely", async () => {
  const target = resolveExerciseTarget({
    exerciseName: "adding",
    trackKey: "rust",
  });
  const ws = await prepareIsolatedWorkspace({
    target,
    sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 { move |y| x + y }",
  });

  const cargoToml = await fs.readFile(path.join(ws.workspaceDir, "adding/Cargo.toml"), "utf8");
  assert.match(cargoToml, /name = "adding"/);
  const libRs = await fs.readFile(path.join(ws.workspaceDir, "adding/src/lib.rs"), "utf8");
  assert.match(libRs, /pub fn add_curry/);

  await ws.cleanup();
  await assert.rejects(() => fs.stat(ws.workspaceDir));
});

test("buildDockerRunInvocation includes strict sandbox security flags and official image", () => {
  const runtime = getRuntimeSpec("rust");
  const inv = buildDockerRunInvocation({
    runtime,
    workspaceDir: "/tmp/nexus-piscine-exec/abc-123",
    exerciseSlug: "adding",
    targetFile: "adding/src/lib.rs",
    containerId: "abc-123",
  });

  assert.equal(inv.image, "ghcr.io/01-edu/test-rust:latest");
  assert.equal(inv.containerName, "nexus-exec-abc-123");
  assert.ok(inv.args.includes("--network=none"));
  assert.ok(inv.args.includes("--read-only"));
  assert.ok(inv.args.includes("--cap-drop=ALL"));
  assert.ok(inv.args.includes("--security-opt=no-new-privileges"));
  assert.ok(inv.args.includes("--rm"));
  assert.ok(inv.args.includes("1000:1000"));
  assert.ok(inv.args.includes("EXERCISE=adding"));
  assert.ok(
    inv.args.includes("/tmp/nexus-piscine-exec/abc-123:/jail/student:ro")
  );
});

test("buildDockerRunInvocation sanitizes Go allowedFunctions and blocks shell injection", () => {
  const runtime = getRuntimeSpec("go");
  const inv = buildDockerRunInvocation({
    runtime,
    workspaceDir: "/tmp/nexus-piscine-exec/go-1",
    exerciseSlug: "abort",
    targetFile: "abort.go",
    allowedFunctions: ["fmt.Println", "bad;rm -rf /", "len"],
    containerId: "go-1",
  });

  const allowedArg = inv.args.find((a) => a.startsWith("ALLOWED_FUNCTIONS="));
  assert.equal(allowedArg, "ALLOWED_FUNCTIONS=fmt.Println len");
});

test("parseRustOutput classifies compilation error, test pass/fail, and timeout", () => {
  const compiledFail = parseRustOutput({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "error[E0425]: cannot find value `x` in this scope\nSolution did not compile.",
    durationMs: 420,
  });
  assert.equal(compiledFail.status, "Compilation Error");
  assert.ok(compiledFail.compilationError?.includes("E0425"));

  const testFail = parseRustOutput({
    exitCode: 101,
    signal: null,
    timedOut: false,
    stdout: `running 2 tests
test tests::test_zero ... ok
test tests::test_negatives ... FAILED

failures:

---- tests::test_negatives stdout ----
assertion \`left == right\` failed
  left: 0
 right: -4

failures:
    tests::test_negatives

test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s`,
    stderr: "",
    durationMs: 850,
  });
  assert.equal(testFail.status, "Failed");
  assert.equal(testFail.summary.passed, 1);
  assert.equal(testFail.summary.failed, 1);
  assert.equal(testFail.tests[1].status, "failed");
  assert.match(testFail.tests[1].message || "", /left: 0/);

  const timeoutRes = parseRustOutput({
    exitCode: null,
    signal: "SIGKILL",
    timedOut: true,
    stdout: "",
    stderr: "",
    durationMs: 45000,
  });
  assert.equal(timeoutRes.status, "Timeout");
});

test("parseGoOutput and parseJsOutput classify compilation, pass, and failure cleanly", () => {
  const goCompileErr = parseGoOutput({
    exitCode: 2,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "# student\n./abort.go:4:2: undefined: missingVar",
    durationMs: 300,
  });
  assert.equal(goCompileErr.status, "Compilation Error");

  const jsPass = parseJsOutput({
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: "Log a number in the console: PASS\nLog a boolean in the console: PASS\n",
    stderr: "",
    durationMs: 180,
  });
  assert.equal(jsPass.status, "Passed");
  assert.equal(jsPass.summary.total, 2);
  assert.equal(jsPass.summary.passed, 2);

  const jsSyntaxErr = parseJsOutput({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "SyntaxError: Unexpected token '}'",
    durationMs: 90,
  });
  assert.equal(jsSyntaxErr.status, "Compilation Error");
});

test("ExecutionQueue enforces concurrency, queue bounds, user limits, and ownership", async () => {
  const q = new ExecutionQueue({ maxConcurrent: 1, maxQueued: 2, maxActivePerUser: 2 });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((r) => {
    releaseFirst = r;
  });

  const baseInitial = {
    language: "javascript" as const,
    exerciseSlug: "hello-there",
    targetFile: "hello-there.js",
    dockerImage: "ghcr.io/01-edu/test-js:latest",
    durationMs: null,
    summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
    tests: [],
    compilationError: null,
    runtimeError: null,
    stdout: "",
    stderr: "",
    internalMessage: null,
    startedAt: null,
    finishedAt: null,
    securityProfile: {
      networkDisabled: true,
      readOnlyRootfs: true,
      nonRootUser: "1000:1000",
      dropAllCapabilities: true,
      noNewPrivileges: true,
      cpus: "1.0",
      memory: "256m",
      pidsLimit: 64,
      timeoutMs: 20000,
    },
  };

  const job1 = q.enqueue(baseInitial, "userA", async () => {
    await firstGate;
    return {
      ...baseInitial,
      jobId: "j1",
      status: "Passed",
      queuePosition: null,
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };
  });
  assert.equal(job1.status, "Queued");

  // User B cannot access User A's job
  assert.equal(q.getJob(job1.jobId, "userB"), null);

  // Let microtask start job1
  await Promise.resolve();
  assert.equal(q.getJob(job1.jobId, "userA")?.status, "Running");

  // Enqueue second job for userA (allowed, maxActivePerUser=2)
  const job2 = q.enqueue(baseInitial, "userA", async () => ({
    ...baseInitial,
    jobId: "j2",
    status: "Passed",
    queuePosition: null,
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  }));
  assert.equal(job2.status, "Queued");

  // Third active job for userA is rejected
  assert.throws(
    () =>
      q.enqueue(baseInitial, "userA", async () => ({
        ...baseInitial,
        jobId: "j3",
        status: "Passed",
        queuePosition: null,
        createdAt: new Date().toISOString(),
      })),
    ExecutionQueueError
  );

  releaseFirst();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(q.getJob(job1.jobId, "userA")?.status, "Passed");
  assert.equal(q.getJob(job2.jobId, "userA")?.status, "Passed");
});

test("executeExerciseSubmission returns honest Internal Error when both Docker and OCI sandbox are unavailable", async () => {
  const result = await executeExerciseSubmission(
    {
      userKey: "u1",
      exerciseName: "adding",
      trackKey: "rust",
      language: "rust",
      sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 { move |y| x + y }",
    },
    {
      probeDocker: async () => ({
        available: false,
        serverVersion: null,
        reason: "Docker CLI not installed",
      }),
      probeOci: async () => ({
        available: false,
        reason: "OCI sandbox disabled for test",
      }),
      isRemoteConfigured: () => false,
    }
  );

  assert.equal(result.status, "Internal Error");
  assert.equal(result.runtimeMode, "unavailable");
  assert.equal(result.internalMessage, "OCI sandbox disabled for test");
});

test("executeExerciseSubmission falls back cleanly to oci-sandbox when Docker is unavailable", async () => {
  let ociInvoked = false;
  const result = await executeExerciseSubmission(
    {
      userKey: "u1",
      exerciseName: "hello-there",
      trackKey: "javascript",
      language: "javascript",
      sourceCode: 'console.log("Hello There!")',
    },
    {
      probeDocker: async () => ({
        available: false,
        serverVersion: null,
        reason: "Docker CLI not installed",
      }),
      probeOci: async () => ({
        available: true,
        reason: null,
      }),
      runOci: async () => {
        ociInvoked = true;
        return {
          exitCode: 0,
          signal: null,
          timedOut: false,
          stdout: "Check 1: PASS\n",
          stderr: "",
          durationMs: 120,
        };
      },
      isRemoteConfigured: () => false,
    }
  );

  assert.equal(ociInvoked, true);
  assert.equal(result.runtimeMode, "oci-sandbox");
  assert.equal(result.status, "Passed");
  assert.equal(result.summary.passed, 1);
});

test("live OCI sandbox executes real official JavaScript tests (hello-there pass and fail)", async () => {
  const passRes = await executeExerciseSubmission({
    userKey: "live-js",
    exerciseName: "hello-there",
    trackKey: "javascript",
    language: "javascript",
    sourceCode: 'console.log("Hello There !", 42, true);',
  });
  assert.equal(passRes.runtimeMode, "oci-sandbox");
  assert.equal(passRes.status, "Passed");
  assert.ok(passRes.summary.passed >= 4);

  const failRes = await executeExerciseSubmission({
    userKey: "live-js",
    exerciseName: "hello-there",
    trackKey: "javascript",
    language: "javascript",
    sourceCode: 'console.log("Wrong output")',
  });
  assert.equal(failRes.status, "Failed");
});

test("live OCI sandbox executes real official Go tests (abort pass and compile error)", async () => {
  const passRes = await executeExerciseSubmission({
    userKey: "live-go",
    exerciseName: "abort",
    trackKey: "go",
    language: "go",
    expectedFiles: ["abort.go"],
    sourceCode: "package piscine\n\nfunc Abort(a, b, c, d, e int) int {\n\tarr := []int{a, b, c, d, e}\n\tfor i := 0; i < len(arr); i++ {\n\t\tfor j := i + 1; j < len(arr); j++ {\n\t\t\tif arr[j] < arr[i] {\n\t\t\t\tarr[i], arr[j] = arr[j], arr[i]\n\t\t\t}\n\t\t}\n\t}\n\treturn arr[2]\n}\n",
  });
  assert.equal(passRes.runtimeMode, "oci-sandbox");
  assert.equal(passRes.status, "Passed");

  const compileErrRes = await executeExerciseSubmission({
    userKey: "live-go",
    exerciseName: "abort",
    trackKey: "go",
    language: "go",
    expectedFiles: ["abort.go"],
    sourceCode: "package piscine\n\nfunc Abort(a, b, c, d, e int) int {\n\treturn missingSymbol\n}\n",
  });
  assert.equal(compileErrRes.status, "Compilation Error");
  assert.ok(compileErrRes.compilationError);
});

test("live OCI sandbox executes real official Rust tests (adding pass and fail)", async () => {
  const passRes = await executeExerciseSubmission({
    userKey: "live-rust",
    exerciseName: "adding",
    trackKey: "rust",
    language: "rust",
    expectedFiles: ["adding/src/lib.rs"],
    sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 {\n    move |y| x + y\n}\n",
  });
  assert.equal(passRes.runtimeMode, "oci-sandbox");
  assert.equal(passRes.status, "Passed");
  assert.equal(passRes.summary.passed, 5);
  assert.equal(passRes.summary.failed, 0);

  const failRes = await executeExerciseSubmission({
    userKey: "live-rust",
    exerciseName: "adding",
    trackKey: "rust",
    language: "rust",
    expectedFiles: ["adding/src/lib.rs"],
    sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 {\n    move |y| x + y + 1\n}\n",
  });
  assert.equal(failRes.status, "Failed");
  assert.ok(failRes.summary.failed >= 1);
});

test("resolveExerciseTarget generates mainFile for library/function exercises and omits for binaries", () => {
  const rustLib = resolveExerciseTarget({
    exerciseName: "adding",
    trackKey: "rust",
    expectedFiles: ["adding/src/lib.rs"],
  });
  assert.equal(rustLib.mainFile, "adding/src/main.rs");
  assert.match(rustLib.mainStarterCode, /fn main\(\)/);

  const rustBin = resolveExerciseTarget({
    exerciseName: "acronym",
    trackKey: "rust",
    expectedFiles: ["acronym/src/main.rs"],
  });
  assert.equal(rustBin.mainFile, null);

  const goFn = resolveExerciseTarget({
    exerciseName: "abort",
    trackKey: "go",
    expectedFiles: ["abort.go"],
  });
  assert.equal(goFn.mainFile, "abort/main.go");
  assert.match(goFn.mainStarterCode, /package main/);
});

test("prepareIsolatedWorkspace includes main file only in run mode", async () => {
  const target = resolveExerciseTarget({
    exerciseName: "adding",
    trackKey: "rust",
    expectedFiles: ["adding/src/lib.rs"],
  });

  const submitWs = await prepareIsolatedWorkspace({
    target,
    mode: "submit",
    sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 { move |y| x + y }",
    mainCode: 'fn main() { println!("hi"); }',
  });
  await assert.rejects(() => fs.stat(path.join(submitWs.workspaceDir, "adding/src/main.rs")));
  await submitWs.cleanup();

  const runWs = await prepareIsolatedWorkspace({
    target,
    mode: "run",
    sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 { move |y| x + y }",
    mainCode: 'fn main() { println!("hi"); }',
  });
  const mainRs = await fs.readFile(path.join(runWs.workspaceDir, "adding/src/main.rs"), "utf8");
  assert.match(mainRs, /println!\("hi"\)/);
  await runWs.cleanup();
});

test("live OCI sandbox Run mode executes Rust main.rs + Go main.go and captures stdout & CLI args", async () => {
  const rustRun = await executeExerciseSubmission({
    userKey: "run-rust",
    exerciseName: "adding",
    trackKey: "rust",
    language: "rust",
    mode: "run",
    expectedFiles: ["adding/src/lib.rs"],
    sourceCode: "pub fn add_curry(x: i32) -> impl Fn(i32) -> i32 {\n    move |y| x + y\n}\n",
    mainCode:
      'use adding::add_curry;\nfn main() {\n    let args: Vec<String> = std::env::args().skip(1).collect();\n    println!("sum={} args={}", add_curry(-10)(5), args.join(","));\n}\n',
    runArgs: ["alpha", "beta"],
  });
  assert.equal(rustRun.mode, "run");
  assert.equal(rustRun.status, "Passed");
  assert.match(rustRun.stdout, /sum=-5 args=alpha,beta/);

  const goRun = await executeExerciseSubmission({
    userKey: "run-go",
    exerciseName: "abort",
    trackKey: "go",
    language: "go",
    mode: "run",
    expectedFiles: ["abort.go"],
    sourceCode:
      "package piscine\n\nfunc Abort(a, b, c, d, e int) int {\n\treturn c\n}\n",
    mainCode:
      'package main\nimport (\n\t"fmt"\n\t"piscine"\n)\nfunc main() {\n\tfmt.Println("median:", piscine.Abort(1, 2, 3, 4, 5))\n}\n',
  });
  assert.equal(goRun.mode, "run");
  assert.equal(goRun.status, "Passed");
  assert.match(goRun.stdout, /median: 3/);
});

test("Java target resolution normalizes 109 canonical exercises to PascalCase and builds multi-file starters", () => {
  assert.equal(normalizeJavaExerciseSlug("hello-world"), "HelloWorld");
  assert.equal(normalizeJavaExerciseSlug("breakdown-url"), "BreakdownURL");
  assert.equal(normalizeJavaExerciseSlug("html-validator"), "HTMLValidator");
  assert.equal(normalizeExerciseSlug("Star Galaxy", "java"), "StarGalaxy");

  const javaTarget = resolveExerciseTarget({
    exerciseName: "Star Galaxy",
    trackKey: "piscine-java",
    expectedFiles: ["Star.java", "Planet.java", "Galaxy.java"],
  });
  assert.equal(javaTarget.supported, true);
  assert.equal(javaTarget.language, "java");
  assert.equal(javaTarget.exerciseSlug, "StarGalaxy");
  assert.equal(javaTarget.targetFile, "Star.java");
  assert.equal(javaTarget.mainFile, "ExerciseRunner.java");
  assert.equal(javaTarget.supportsMultiFile, true);
  assert.ok(javaTarget.starterFiles?.["Star.java"]);
  assert.ok(javaTarget.starterFiles?.["Planet.java"]);
  assert.ok(javaTarget.starterFiles?.["Galaxy.java"]);
  assert.ok(javaTarget.starterFiles?.["ExerciseRunner.java"]);
});

test("prepareIsolatedWorkspace arranges multi-file Java layouts accurately for submit and run modes", async () => {
  const target = resolveExerciseTarget({
    exerciseName: "StarGalaxy",
    trackKey: "java",
    expectedFiles: ["Planet.java", "Star.java"],
  });

  const files = {
    "Planet.java": "public class Planet {}\n",
    "Star.java": "public class Star {}\n",
    "ExerciseRunner.java": "public class ExerciseRunner { public static void main(String[] a) {} }\n",
  };

  const submitWs = await prepareIsolatedWorkspace({
    target,
    mode: "submit",
    sourceCode: files["Planet.java"],
    files,
  });
  assert.match(
    await fs.readFile(path.join(submitWs.workspaceDir, "StarGalaxy/Planet.java"), "utf8"),
    /class Planet/
  );
  assert.match(
    await fs.readFile(path.join(submitWs.workspaceDir, "StarGalaxy/Star.java"), "utf8"),
    /class Star/
  );
  // ExerciseRunner.java must NOT pollute submit directory
  await assert.rejects(() =>
    fs.stat(path.join(submitWs.workspaceDir, "StarGalaxy/ExerciseRunner.java"))
  );
  await submitWs.cleanup();

  const runWs = await prepareIsolatedWorkspace({
    target,
    mode: "run",
    sourceCode: files["Planet.java"],
    files,
  });
  assert.match(
    await fs.readFile(path.join(runWs.workspaceDir, "ExerciseRunner.java"), "utf8"),
    /class ExerciseRunner/
  );
  assert.match(
    await fs.readFile(path.join(runWs.workspaceDir, "Planet.java"), "utf8"),
    /class Planet/
  );
  await runWs.cleanup();

  assert.throws(
    () => validateWorkspaceFiles({ "../Escape.java": "class Escape {}" }, true),
    WorkspaceValidationError
  );
  assert.throws(
    () => validateWorkspaceFiles({ "Empty.java": "   \n  " }, true),
    WorkspaceValidationError
  );
});

test("parseJavaOutput and parseDirectRunOutput classify JUnit pass/fail, compilation errors, missing test dir, and timeout", () => {
  const junitPass = parseJavaOutput({
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: `== JUnit Platform Test Run ==
Test run finished after 84 ms
[         4 tests found           ]
[         0 tests skipped         ]
[         0 tests aborted         ]
[         4 tests successful      ]
[         0 tests failed          ]`,
    stderr: "",
    durationMs: 1120,
  });
  assert.equal(junitPass.status, "Passed");
  assert.equal(junitPass.summary.total, 4);
  assert.equal(junitPass.summary.passed, 4);

  const junitFail = parseJavaOutput({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: `== JUnit Platform Test Run ==
Test run finished after 91 ms
[         3 tests found           ]
[         0 tests skipped         ]
[         1 tests aborted         ]
[         1 tests successful      ]
[         1 tests failed          ]
Failures:
  1) helloWorld() -> AssertionFailedError: expected: <Hello World !> but was: <Wrong>`,
    stderr: "",
    durationMs: 950,
  });
  assert.equal(junitFail.status, "Failed");
  assert.equal(junitFail.summary.passed, 1);
  assert.equal(junitFail.summary.failed, 1);
  assert.equal(junitFail.summary.ignored, 1);
  assert.equal(junitFail.tests[0].name, "helloWorld");
  assert.match(junitFail.tests[0].message || "", /Hello World !/);

  const mavenCompileErr = parseJavaOutput({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "[ERROR] COMPILATION ERROR :\n[ERROR] /app/project/src/main/java/HelloWorld.java:[3,9] cannot find symbol",
    stderr: "",
    durationMs: 410,
  });
  assert.equal(mavenCompileErr.status, "Compilation Error");

  const javacRunErr = parseDirectRunOutput("java", {
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "ExerciseRunner.java:3: error: ';' expected\n1 error\n",
    durationMs: 140,
  });
  assert.equal(javacRunErr.status, "Compilation Error");

  const missingSuiteErr = parseJavaOutput({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "cp: cannot stat '/app/tests/UnknownEx_test/*': No such file or directory",
    durationMs: 80,
  });
  assert.equal(missingSuiteErr.status, "Internal Error");
});

test("executeExerciseSubmission routes to remote-worker when Docker is absent and remote worker is configured", async () => {
  let remoteCalled = false;
  const res = await executeExerciseSubmission(
    {
      userKey: "java-u1",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      sourceCode: 'public class HelloWorld { public static String helloWorld() { return "Hello World !"; } }',
    },
    {
      probeDocker: async () => ({ available: false, serverVersion: null, reason: "No local Docker" }),
      isRemoteConfigured: () => true,
      probeRemote: async () => ({ available: true, reason: null }),
      runRemote: async () => {
        remoteCalled = true;
        return {
          jobId: "remote-java-1",
          status: "Passed",
          mode: "submit",
          runtimeMode: "remote-worker",
          language: "java",
          exerciseSlug: "HelloWorld",
          targetFile: "HelloWorld.java",
          dockerImage: "ghcr.io/01-edu/test-java:latest",
          durationMs: 880,
          queuePosition: null,
          summary: { total: 1, passed: 1, failed: 0, ignored: 0 },
          tests: [{ name: "helloWorld", status: "passed" }],
          compilationError: null,
          runtimeError: null,
          stdout: "[1 tests successful]",
          stderr: "",
          internalMessage: null,
          createdAt: new Date().toISOString(),
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          securityProfile: {
            networkDisabled: true,
            readOnlyRootfs: true,
            nonRootUser: "1000:1000",
            dropAllCapabilities: true,
            noNewPrivileges: true,
            cpus: "1.0",
            memory: "1024m",
            pidsLimit: 128,
            timeoutMs: 60000,
          },
        };
      },
    }
  );

  assert.equal(remoteCalled, true);
  assert.equal(res.runtimeMode, "remote-worker");
  assert.equal(res.status, "Passed");
});

test("SuiteExecutionManager & aggregateSuiteOutcome never mark unsubmitted or failing suites as Passed", async () => {
  const partialAgg = aggregateSuiteOutcome({
    exercises: [
      {
        exerciseName: "HelloWorld",
        exerciseSlug: "HelloWorld",
        status: "Passed",
        durationMs: 100,
        summary: { total: 1, passed: 1, failed: 0, ignored: 0 },
        tests: [],
        compilationError: null,
        runtimeError: null,
        internalMessage: null,
        stdout: "",
        stderr: "",
      },
      {
        exerciseName: "IntOperations",
        exerciseSlug: "IntOperations",
        status: "Not Submitted",
        durationMs: 0,
        summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
        tests: [],
        compilationError: null,
        runtimeError: null,
        internalMessage: "Not saved",
        stdout: "",
        stderr: "",
      },
    ],
  });
  assert.equal(partialAgg.status, "Failed");
  assert.equal(partialAgg.passedExercises, 1);
  assert.equal(partialAgg.notSubmittedExercises, 1);

  const extracted = extractSubmittableFilesForExercise({
    savedFiles: {
      "ExerciseRunner.java": "public class ExerciseRunner {}",
      "HelloWorld.java": "public class HelloWorld {}",
    },
    targetFile: "HelloWorld.java",
    language: "java",
  });
  assert.equal(extracted.hasSolution, true);
  assert.equal("ExerciseRunner.java" in extracted.files, false);

  const mgr = new SuiteExecutionManager();
  const started = mgr.createAndStartSuite({
    userKey: "suite-user-1",
    scope: "quest",
    suiteName: "java-intro",
    trackKey: "java",
    language: "java",
    exercises: [
      { objectId: 1, exerciseName: "HelloWorld", expectedFiles: ["HelloWorld.java"] },
      { objectId: 2, exerciseName: "IntOperations", expectedFiles: ["IntOperations.java"] },
    ],
    loadSavedWorkspaces: async () =>
      new Map([
        [
          "HelloWorld",
          {
            trackKey: "java",
            exerciseSlug: "HelloWorld",
            objectId: 1,
            files: { "HelloWorld.java": "public class HelloWorld {}" },
            activeFile: "HelloWorld.java",
            updatedAt: new Date().toISOString(),
          },
        ],
      ]),
    executeExercise: async (opts) => ({
      jobId: `j-${opts.exerciseSlug}`,
      status: "Passed",
      mode: "submit",
      runtimeMode: "docker",
      language: "java",
      exerciseSlug: opts.exerciseSlug,
      targetFile: "HelloWorld.java",
      dockerImage: "ghcr.io/01-edu/test-java:latest",
      durationMs: 120,
      queuePosition: null,
      summary: { total: 1, passed: 1, failed: 0, ignored: 0 },
      tests: [{ name: "test", status: "passed" }],
      compilationError: null,
      runtimeError: null,
      stdout: "",
      stderr: "",
      internalMessage: null,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      securityProfile: {
        networkDisabled: true,
        readOnlyRootfs: true,
        nonRootUser: "1000:1000",
        dropAllCapabilities: true,
        noNewPrivileges: true,
        cpus: "1.0",
        memory: "1024m",
        pidsLimit: 128,
        timeoutMs: 60000,
      },
    }),
  });

  // Isolation check: another user cannot read this suite job
  assert.equal(mgr.getSuiteJob(started.suiteJobId, "other-user"), null);

  await new Promise((r) => setTimeout(r, 30));
  const finished = mgr.getSuiteJob(started.suiteJobId, "suite-user-1");
  assert.ok(finished);
  assert.equal(finished.status, "Failed");
  assert.equal(finished.passedExercises, 1);
  assert.equal(finished.notSubmittedExercises, 1);
  assert.equal(finished.exercises[0].status, "Passed");
  assert.equal(finished.exercises[1].status, "Not Submitted");
});

test("live OCI sandbox executes real official Java JUnit tests and ExerciseRunner run mode", async () => {
  const passRes = await executeExerciseSubmission({
    userKey: "live-java",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "submit",
    sourceCode:
      'public class HelloWorld {\n    public static String helloWorld() {\n        return "Hello World !";\n    }\n}\n',
  });
  assert.equal(passRes.runtimeMode, "oci-sandbox");
  assert.equal(passRes.status, "Passed");
  assert.equal(passRes.summary.passed, 1);

  const failRes = await executeExerciseSubmission({
    userKey: "live-java",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "submit",
    sourceCode:
      'public class HelloWorld {\n    public static String helloWorld() {\n        return "Wrong";\n    }\n}\n',
  });
  assert.equal(failRes.status, "Failed");
  assert.equal(failRes.summary.failed, 1);
  assert.match(failRes.tests[0]?.message || "", /expected:\s*"Hello World !"[\s\S]*but was:\s*"Wrong"/);

  const compileErrRes = await executeExerciseSubmission({
    userKey: "live-java",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "submit",
    sourceCode:
      "public class HelloWorld {\n    public static String helloWorld() {\n        return missingSym;\n    }\n}\n",
  });
  assert.equal(compileErrRes.status, "Compilation Error");
  assert.ok(compileErrRes.compilationError);

  const runRes = await executeExerciseSubmission({
    userKey: "live-java-run",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "run",
    files: {
      "HelloWorld.java":
        'public class HelloWorld {\n    public static String helloWorld() {\n        return "Hello World !";\n    }\n}\n',
      "ExerciseRunner.java":
        'public class ExerciseRunner {\n    public static void main(String[] args) {\n        System.out.println("OUT:" + HelloWorld.helloWorld());\n    }\n}\n',
    },
    sourceCode: "",
  });
  assert.equal(runRes.status, "Passed");
  assert.match(runRes.stdout, /OUT:Hello World !/);
});

test("resolveDockerEnvironment auto-detects DOCKER_HOST, rootless socket, and root socket", () => {
  const explicit = resolveDockerEnvironment(
    { DOCKER_HOST: "unix:///run/user/1000/docker.sock" },
    1000,
    () => false
  );
  assert.equal(explicit.dockerHost, "unix:///run/user/1000/docker.sock");
  assert.equal(explicit.isRootless, true);

  const rootless = resolveDockerEnvironment(
    {},
    1000,
    (p) => p === "/run/user/1000/docker.sock"
  );
  assert.equal(rootless.dockerHost, "unix:///run/user/1000/docker.sock");
  assert.equal(rootless.isRootless, true);

  const rootful = resolveDockerEnvironment(
    {},
    1000,
    (p) => p === "/var/run/docker.sock"
  );
  assert.equal(rootful.dockerHost, "unix:///var/run/docker.sock");
  assert.equal(rootful.isRootless, false);
});

test("buildDockerRunInvocation supports paths with spaces, SELinux :Z, rootless userns, and Java run args", () => {
  const runtime = getRuntimeSpec("java");
  const inv = buildDockerRunInvocation({
    runtime,
    workspaceDir: "/tmp/my workspace/java ex",
    exerciseSlug: "HelloWorld",
    targetFile: "HelloWorld.java",
    mode: "run",
    runArgs: ["arg1", "arg 2"],
    isRootless: true,
    selinuxEnforcing: true,
    javaMainClass: "com.zone01.Main",
    containerId: "java-sp-1",
  });

  assert.ok(inv.args.includes("/tmp/my workspace/java ex:/jail/student:ro,Z"));
  assert.equal(inv.args.includes("--user"), false);
  assert.ok(inv.args.includes("--entrypoint"));
  assert.ok(inv.args.includes("com.zone01.Main"));
  assert.ok(inv.args.includes("arg1"));
  assert.ok(inv.args.includes("arg 2"));
});

test("detectJavaMainClass handles packages, ignores comments, and detects student main classes", () => {
  const withPkg = detectJavaMainClass([
    {
      relPath: "src/App.java",
      content:
        'package com.zone01.demo;\n// public static void main(String[] args)\npublic class App {\n  public static void main(String[] args) {\n    System.out.println("ok");\n  }\n}\n',
    },
  ]);
  assert.equal(withPkg, "com.zone01.demo.App");

  const withStubRunner = detectJavaMainClass([
    {
      relPath: "HelloWorld.java",
      content:
        'public class HelloWorld {\n  public static void main(String[] args) { System.out.println("direct"); }\n}\n',
    },
    {
      relPath: "ExerciseRunner.java",
      content:
        'public class ExerciseRunner {\n    public static void main(String[] args) {\n        // Call your HelloWorld classes/methods here and click Run to see output.\n        System.out.println("Running HelloWorld...");\n    }\n}\n',
    },
  ]);
  assert.equal(withStubRunner, "HelloWorld");
});

test("executeExerciseSubmission routes to RUNNER_MODE=local cleanly when host JDK is available", async () => {
  let localCalled = false;
  const res = await executeExerciseSubmission(
    {
      userKey: "local-u1",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "run",
      sourceCode:
        'public class HelloWorld { public static void main(String[] args) { System.out.println("local-ok"); } }',
    },
    {
      runnerModeOverride: "local",
      probeLocal: async () => ({
        available: true,
        javaVersion: 'openjdk version "21"',
        javacVersion: "javac 21",
        reason: null,
      }),
      runLocal: async () => {
        localCalled = true;
        return {
          exitCode: 0,
          signal: null,
          timedOut: false,
          stdout: "local-ok\n",
          stderr: "",
          durationMs: 95,
        };
      },
    }
  );
  assert.equal(localCalled, true);
  assert.equal(res.runtimeMode, "local");
  assert.equal(res.status, "Passed");
  assert.match(res.stdout, /local-ok/);
});

test("live OCI sandbox Java run mode supports packages, UTF-8, CLI runArgs, and compile errors", async () => {
  const pkgRun = await executeExerciseSubmission({
    userKey: "live-java-pkg",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "run",
    files: {
      "com/zone01/App.java":
        'package com.zone01;\npublic class App {\n    public static void main(String[] args) {\n        System.out.println("UTF8:éà:" + String.join(",", args));\n    }\n}\n',
    },
    sourceCode: "",
    runArgs: ["one", "two"],
  });
  assert.equal(pkgRun.runtimeMode, "oci-sandbox");
  assert.equal(pkgRun.status, "Passed");
  assert.match(pkgRun.stdout, /UTF8:.*one,two/);

  const compileErrRun = await executeExerciseSubmission({
    userKey: "live-java-run-err",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "run",
    sourceCode:
      "public class HelloWorld {\n    public static String helloWorld() {\n        return missing;\n    }\n    public static void main(String[] args) {\n        System.out.println(helloWorld());\n    }\n}\n",
  });
  assert.equal(compileErrRun.status, "Compilation Error");
  assert.ok(compileErrRun.compilationError);
});

test("RUNNER_MODE=local executes Java run & test workflows (pass, fail, compile error) and CLI spaces path", async () => {
  const { probeLocalJava } = await import("./local-executor.js");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execFileAsync = promisify(execFile);

  const realHostProbe = await probeLocalJava();
  const prevJavaHome = process.env.JAVA_HOME;
  const prevRunnerMode = process.env.RUNNER_MODE;

  let shimRoot: string | null = null;
  let junitJarPath: string | null = null;

  if (!realHostProbe.available) {
    shimRoot = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-jdk-shim "));
    const binDir = path.join(shimRoot, "bin");
    await fs.mkdir(binDir, { recursive: true });
    junitJarPath = path.join(shimRoot, "junit-platform-console-standalone.jar");
    await fs.writeFile(junitJarPath, "shim-jar", "utf8");

    const javacShim = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.includes("-version")) {
  console.log("javac 21.0.5");
  process.exit(0);
}
if (!args.includes("-encoding") || args[args.indexOf("-encoding") + 1] !== "UTF-8") {
  console.error("missing -encoding UTF-8");
  process.exit(2);
}
const dIdx = args.indexOf("-d");
const outDir = dIdx >= 0 ? args[dIdx + 1] : ".";
let sources = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "-encoding" || args[i] === "-d" || args[i] === "-cp") { i++; continue; }
  if (args[i].startsWith("@")) {
    const list = fs.readFileSync(args[i].slice(1), "utf8").split(/\\r?\\n/).filter(Boolean);
    for (const item of list) sources.push(item.replace(/^"|"$/g, ""));
  } else if (args[i].endsWith(".java")) {
    sources.push(args[i]);
  }
}
for (const src of sources) {
  const content = fs.readFileSync(src, "utf8");
  if (content.includes("int x = ;") || content.includes("missing")) {
    console.error(path.basename(src) + ":1: error: cannot find symbol");
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, path.basename(src) + ".compiled"), content, "utf8");
}
`;
    const javaShim = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.includes("-version")) {
  console.error('openjdk version "21.0.5"');
  process.exit(0);
}
if (args.includes("-jar")) {
  const cpIdx = args.indexOf("--class-path");
  const cp = cpIdx >= 0 ? args[cpIdx + 1].split(path.delimiter)[0] : ".";
  const studentFiles = fs.readdirSync(cp).filter((f) => f.endsWith(".compiled") && !f.endsWith("_test.java.compiled") && !f.endsWith("Test.java.compiled"));
  const combined = studentFiles.map((f) => fs.readFileSync(path.join(cp, f), "utf8")).join("\\n");
  if (combined.includes("Hello World !")) {
    console.log("[         1 tests successful      ]");
    console.log("[         0 tests failed          ]");
    process.exit(0);
  }
  console.log("[         0 tests successful      ]");
  console.log("[         1 tests failed          ]");
  console.log("Failures:\\n  1) helloWorld() -> AssertionFailedError: expected: <Hello World !>");
  process.exit(1);
}
const cpIdx = args.indexOf("-cp");
const outDir = cpIdx >= 0 ? args[cpIdx + 1] : ".";
const mainClass = cpIdx >= 0 ? args[cpIdx + 2] : args[0];
const runArgs = cpIdx >= 0 ? args.slice(cpIdx + 3) : args.slice(1);
const compiled = fs.readdirSync(outDir).map((f) => fs.readFileSync(path.join(outDir, f), "utf8")).join("\\n");
if (compiled.includes("IllegalStateException")) {
  console.error('Exception in thread "main" java.lang.IllegalStateException: boom');
  process.exit(1);
}
if (mainClass === "com.demo.Greeting") {
  console.log("LOCAL:" + runArgs.join("|"));
  process.exit(0);
}
console.log("CLI:Hello World !:" + runArgs.join(","));
`;
    await fs.writeFile(path.join(binDir, "javac"), javacShim, { mode: 0o755 });
    await fs.writeFile(path.join(binDir, "java"), javaShim, { mode: 0o755 });
    process.env.JAVA_HOME = shimRoot;
    process.env.JUNIT_PLATFORM_CONSOLE_JAR = junitJarPath;
  }

  process.env.RUNNER_MODE = "local";

  try {
    const localRunPass = await executeExerciseSubmission({
      userKey: "live-local-java",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "run",
      files: {
        "com/demo/Greeting.java":
          'package com.demo;\npublic class Greeting {\n    public static void main(String[] args) {\n        System.out.println("LOCAL:" + String.join("|", args));\n    }\n}\n',
      },
      sourceCode: "",
      runArgs: ["alpha", "beta"],
    });
    assert.equal(localRunPass.runtimeMode, "local");
    assert.equal(localRunPass.status, "Passed");
    assert.match(localRunPass.stdout, /LOCAL:alpha\|beta/);

    const localRunErr = await executeExerciseSubmission({
      userKey: "live-local-java",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "run",
      sourceCode:
        'public class HelloWorld { public static void main(String[] a) { throw new IllegalStateException("boom"); } }',
    });
    assert.equal(localRunErr.runtimeMode, "local");
    assert.equal(localRunErr.status, "Failed");
    assert.match(localRunErr.stderr + localRunErr.stdout, /IllegalStateException: boom/);

    const localCompileErr = await executeExerciseSubmission({
      userKey: "live-local-java",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "run",
      sourceCode:
        "public class HelloWorld { public static void main(String[] a) { int x = ; } }",
    });
    assert.equal(localCompileErr.runtimeMode, "local");
    assert.equal(localCompileErr.status, "Compilation Error");

    const localTestPass = await executeExerciseSubmission({
      userKey: "live-local-java",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "submit",
      sourceCode:
        'public class HelloWorld { public static String helloWorld() { return "Hello World !"; } }',
    });
    assert.equal(localTestPass.runtimeMode, "local");
    assert.equal(localTestPass.status, "Passed");
    assert.equal(localTestPass.summary.passed, 1);

    const localTestFail = await executeExerciseSubmission({
      userKey: "live-local-java",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "submit",
      sourceCode:
        'public class HelloWorld { public static String helloWorld() { return "Bad"; } }',
    });
    assert.equal(localTestFail.runtimeMode, "local");
    assert.equal(localTestFail.status, "Failed");
    assert.equal(localTestFail.summary.failed, 1);

    const spaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "java space exercise "));
    try {
      const passFile = path.join(spaceRoot, "HelloWorld.java");
      await fs.writeFile(
        passFile,
        'public class HelloWorld {\n  public static String helloWorld() { return "Hello World !"; }\n  public static void main(String[] args) { System.out.println("CLI:" + helloWorld() + ":" + String.join(",", args)); }\n}\n',
        "utf8"
      );

      const cliRun = await execFileAsync(
        "bash",
        ["scripts/piscine-java.sh", "run", spaceRoot, "arg1", "arg 2"],
        { env: { ...process.env, RUNNER_MODE: "local" } }
      );
      assert.match(cliRun.stdout, /CLI:Hello World !:arg1,arg 2/);

      const cliTest = await execFileAsync(
        "bash",
        ["scripts/piscine-java.sh", "test", spaceRoot, "HelloWorld"],
        { env: { ...process.env, RUNNER_MODE: "local" } }
      );
      assert.match(cliTest.stdout, /1 tests successful/);

      await fs.writeFile(
        passFile,
        'public class HelloWorld { public static String helloWorld() { return "Wrong"; } }\n',
        "utf8"
      );
      await assert.rejects(() =>
        execFileAsync(
          "bash",
          ["scripts/piscine-java.sh", "test", spaceRoot, "HelloWorld"],
          { env: { ...process.env, RUNNER_MODE: "local" } }
        )
      );
    } finally {
      await fs.rm(spaceRoot, { recursive: true, force: true });
    }
  } finally {
    if (shimRoot) {
      await fs.rm(shimRoot, { recursive: true, force: true }).catch(() => {});
    }
    if (junitJarPath) {
      delete process.env.JUNIT_PLATFORM_CONSOLE_JAR;
    }
    if (prevJavaHome === undefined) {
      delete process.env.JAVA_HOME;
    } else {
      process.env.JAVA_HOME = prevJavaHome;
    }
    if (prevRunnerMode === undefined) {
      delete process.env.RUNNER_MODE;
    } else {
      process.env.RUNNER_MODE = prevRunnerMode;
    }
  }
});

test("Docker warm container and fast Java invocation flags are properly constructed", () => {
  const javaRuntime = getRuntimeSpec("java");
  assert.equal(getWarmContainerName("java"), "nexus-warm-java");
  assert.ok(javaRuntime.timeoutMs <= 20_000);

  const warmArgs = buildWarmContainerStartArgs({
    runtime: javaRuntime,
    isRootless: true,
    pullNever: true,
  });
  assert.ok(warmArgs.includes("--pull=never"));
  assert.ok(warmArgs.includes("--network=none"));
  assert.ok(warmArgs.includes("nexus-warm-java"));
  assert.ok(!warmArgs.includes("--user"));

  const submitInv = buildDockerRunInvocation({
    runtime: javaRuntime,
    workspaceDir: "/tmp/ws-test",
    exerciseSlug: "HelloWorld",
    targetFile: "HelloWorld/HelloWorld.java",
    mode: "submit",
    pullNever: true,
  });
  assert.ok(submitInv.args.includes("--pull=never"));
  assert.ok(submitInv.args.includes(JAVA_FAST_TEST_SCRIPT));
  assert.ok(JAVA_FAST_TEST_SCRIPT.includes("-XX:TieredStopAtLevel=1"));
  assert.ok(JAVA_DIRECT_RUN_SCRIPT.includes("< /dev/null"));
  assert.ok(FAST_JAVA_JVM_FLAGS.includes("-XX:TieredStopAtLevel=1"));
  assert.ok(JAVAC_FAST_FLAGS.includes("-J-XX:TieredStopAtLevel=1"));
});

test("parseJavaOutput classifies direct javac error summary as Compilation Error", () => {
  const parsed = parseJavaOutput({
    exitCode: 1,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "/jail/student/HelloWorld/HelloWorld.java:3: error: ';' expected\n  return \"Hello World !\"\n                         ^\n1 error\n",
    durationMs: 120,
  });
  assert.equal(parsed.status, "Compilation Error");
  assert.ok(parsed.compilationError);
});

test("SuiteExecutionManager runs exercises concurrently and preserves ordered results", async () => {
  const manager = new SuiteExecutionManager();
  let concurrentPeak = 0;
  let activeNow = 0;

  const initial = manager.createAndStartSuite({
    userKey: "suite-concurrency-user",
    scope: "quest",
    suiteName: "Java Quest 1",
    trackKey: "java",
    language: "java",
    exercises: [
      { objectId: 1, exerciseName: "HelloWorld", expectedFiles: ["HelloWorld/HelloWorld.java"] },
      { objectId: 2, exerciseName: "IntOperations", expectedFiles: ["IntOperations/IntOperations.java"] },
      { objectId: 3, exerciseName: "IsEven", expectedFiles: ["IsEven/IsEven.java"] },
      { objectId: 4, exerciseName: "StringConcat", expectedFiles: ["StringConcat/StringConcat.java"] },
    ],
    loadSavedWorkspaces: async () =>
      new Map([
        [
          "HelloWorld",
          {
            trackKey: "java",
            exerciseSlug: "helloworld",
            objectId: 1,
            files: { "HelloWorld.java": "class HelloWorld {}" } as Record<string, string>,
            activeFile: "HelloWorld.java",
            updatedAt: new Date().toISOString(),
          },
        ],
        [
          "IntOperations",
          {
            trackKey: "java",
            exerciseSlug: "intoperations",
            objectId: 2,
            files: { "IntOperations.java": "class IntOperations {}" } as Record<string, string>,
            activeFile: "IntOperations.java",
            updatedAt: new Date().toISOString(),
          },
        ],
        [
          "IsEven",
          {
            trackKey: "java",
            exerciseSlug: "iseven",
            objectId: 3,
            files: { "IsEven.java": "class IsEven {}" } as Record<string, string>,
            activeFile: "IsEven.java",
            updatedAt: new Date().toISOString(),
          },
        ],
      ]),
    executeExercise: async (opts) => {
      activeNow += 1;
      concurrentPeak = Math.max(concurrentPeak, activeNow);
      await new Promise((r) => setTimeout(r, 40));
      activeNow -= 1;
      const nowIso = new Date().toISOString();
      return {
        jobId: `j-${opts.exerciseSlug}`,
        exerciseName: opts.exerciseName,
        exerciseSlug: opts.exerciseSlug,
        targetFile: `${opts.exerciseName}.java`,
        dockerImage: "eclipse-temurin:17-jdk-alpine",
        language: "java",
        mode: "submit",
        runtimeMode: "oci-sandbox",
        status: "Passed",
        queuePosition: null,
        durationMs: 40,
        summary: { total: 1, passed: 1, failed: 0, ignored: 0 },
        tests: [{ name: `${opts.exerciseSlug}Test`, status: "passed" }],
        compilationError: null,
        runtimeError: null,
        internalMessage: null,
        stdout: "",
        stderr: "",
        createdAt: nowIso,
        startedAt: nowIso,
        finishedAt: nowIso,
        securityProfile: {
          networkDisabled: true,
          readOnlyRootfs: true,
          nonRootUser: "65534:65534",
          dropAllCapabilities: true,
          noNewPrivileges: true,
          cpus: "1.0",
          memory: "256m",
          pidsLimit: 64,
          timeoutMs: 8000,
        },
      };
    },
  });

  assert.equal(initial.status, "Running");

  let finalResult = initial;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 25));
    const cur = manager.getSuiteJob(initial.suiteJobId, "suite-concurrency-user");
    if (cur && cur.status !== "Running") {
      finalResult = cur;
      break;
    }
  }

  assert.ok(concurrentPeak >= 2, `Expected concurrent execution (>=2), got ${concurrentPeak}`);
  assert.equal(finalResult.status, "Failed");
  assert.equal(finalResult.completedExercises, 4);
  assert.equal(finalResult.passedExercises, 3);
  assert.equal(finalResult.notSubmittedExercises, 1);
  assert.deepEqual(
    finalResult.exercises.map((e) => e.exerciseSlug),
    ["HelloWorld", "IntOperations", "IsEven", "StringConcat"]
  );
  assert.equal(finalResult.exercises[3].status, "Not Submitted");
});

test("Live OCI sandbox Java fails fast on Scanner(System.in) without waiting for timeout", async (t) => {
  const probe = await import("./oci-sandbox.js").then((m) => m.probeOciSandbox());
  if (!probe.available) {
    t.skip("Live OCI Java sandbox not active in this environment");
    return;
  }

  const started = Date.now();
  const res = await executeExerciseSubmission({
    userKey: "live-scanner-fast-fail",
    exerciseName: "HelloWorld",
    trackKey: "java",
    language: "java",
    mode: "run",
    sourceCode:
      'import java.util.Scanner;\npublic class HelloWorld {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    System.out.println(sc.nextLine());\n  }\n}\n',
  });
  const elapsed = Date.now() - started;
  assert.equal(res.status, "Failed");
  assert.ok(elapsed < 5000, `Scanner should fail fast (<5s), took ${elapsed}ms`);
});

test("sanitizeRunnerStderr strips JVM JAVA_TOOL_OPTIONS boilerplate while preserving genuine stderr", () => {
  assert.equal(
    sanitizeRunnerStderr(
      "Picked up JAVA_TOOL_OPTIONS: -Djava.io.tmpdir=/jail/.tmp\nPicked up JAVA_TOOL_OPTIONS: -Djava.io.tmpdir=/jail/.tmp\n"
    ),
    ""
  );
  assert.equal(
    sanitizeRunnerStderr(
      "Picked up JAVA_TOOL_OPTIONS: -Djava.io.tmpdir=/jail/.tmp\nHelloWorld.java:4: error: ';' expected\n"
    ),
    "HelloWorld.java:4: error: ';' expected\n"
  );
});

test("buildSafeJavaEnv excludes host secrets and uses isolated temp directory", () => {
  const prevDb = process.env.DATABASE_URL;
  const prevJwt = process.env.JWT_SECRET;
  const prevAppSecret = process.env.APP_SECRET;
  process.env.DATABASE_URL = "postgres://secret-user:secret-pass@localhost/db";
  process.env.JWT_SECRET = "super-secret-jwt";
  process.env.APP_SECRET = "super-secret-app";

  try {
    const safeEnv = buildSafeJavaEnv({ tmpDir: "/tmp/java-exec-test-tmp" });
    assert.equal(safeEnv.DATABASE_URL, undefined);
    assert.equal(safeEnv.JWT_SECRET, undefined);
    assert.equal(safeEnv.APP_SECRET, undefined);
    assert.equal(safeEnv.TMPDIR, "/tmp/java-exec-test-tmp");
    assert.equal(safeEnv.HOME, "/tmp/java-exec-test-tmp");
    assert.ok(safeEnv.PATH);
  } finally {
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
    if (prevAppSecret === undefined) delete process.env.APP_SECRET;
    else process.env.APP_SECRET = prevAppSecret;
  }
});

test("SANDBOX_MODE=auto falls back to direct mode on unshare ENOENT/EPERM and surfaces clear JDK notice when javac is absent", async () => {
  const { DIRECT_JAVA_JVM_FLAGS } = await import("./java-runner-utils.js");
  assert.ok(DIRECT_JAVA_JVM_FLAGS.includes("-Xms16m"));
  assert.ok(DIRECT_JAVA_JVM_FLAGS.includes("-Xmx128m"));
  assert.ok(DIRECT_JAVA_JVM_FLAGS.includes("-XX:TieredStopAtLevel=1"));

  // 1. unshare blocked (EPERM) + JDK available -> automatically routes to "direct"
  let directCalled = false;
  const directPass = await executeExerciseSubmission(
    {
      userKey: "sandbox-auto-fallback",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "submit",
      sourceCode:
        'public class HelloWorld { public static String helloWorld() { return "Hello World !"; } }',
    },
    {
      sandboxModeOverride: "auto",
      isRemoteConfigured: () => false,
      probeDocker: async () => ({ available: false, serverVersion: null, reason: "No docker" }),
      probeOci: async () => ({
        available: false,
        reason: "Isolated container sandbox is unavailable on this host: spawn unshare ENOENT",
        errorCode: "ENOENT",
        missingBinary: true,
      }),
      probeLocal: async () => ({
        available: true,
        javaVersion: 'openjdk version "17.0.12"',
        javacVersion: "javac 17.0.12",
        reason: null,
      }),
      runLocal: async () => {
        directCalled = true;
        return {
          exitCode: 0,
          signal: null,
          timedOut: false,
          stdout: "[         1 tests successful      ]\n[         0 tests failed          ]\n",
          stderr: "",
          durationMs: 75,
        };
      },
    }
  );
  assert.equal(directCalled, true);
  assert.equal(directPass.runtimeMode, "direct");
  assert.equal(directPass.status, "Passed");

  // 2. Runtime unshare spawn error while SANDBOX_MODE=auto -> seamlessly retries in direct mode
  let runtimeFallbackCalled = false;
  const runtimeFallback = await executeExerciseSubmission(
    {
      userKey: "sandbox-runtime-fallback",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "run",
      sourceCode:
        'public class HelloWorld { public static void main(String[] a) { System.out.println("ok"); } }',
    },
    {
      sandboxModeOverride: "auto",
      isRemoteConfigured: () => false,
      probeDocker: async () => ({ available: false, serverVersion: null, reason: "No docker" }),
      probeOci: async () => ({ available: true, reason: null }),
      runOci: async () => ({
        exitCode: null,
        signal: null,
        timedOut: false,
        stdout: "",
        stderr: "",
        durationMs: 5,
        spawnError: "spawn unshare ENOENT",
      }),
      probeLocal: async () => ({
        available: true,
        javaVersion: 'openjdk version "17.0.12"',
        javacVersion: "javac 17.0.12",
        reason: null,
      }),
      runLocal: async () => {
        runtimeFallbackCalled = true;
        return {
          exitCode: 0,
          signal: null,
          timedOut: false,
          stdout: "ok\n",
          stderr: "",
          durationMs: 42,
        };
      },
    }
  );
  assert.equal(runtimeFallbackCalled, true);
  assert.equal(runtimeFallback.runtimeMode, "direct");
  assert.equal(runtimeFallback.status, "Passed");
  assert.match(runtimeFallback.stdout, /ok/);

  // 3. SANDBOX_MODE=unshare refuses fallback when unshare is blocked (EPERM)
  const strictUnshare = await executeExerciseSubmission(
    {
      userKey: "sandbox-strict-unshare",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "run",
      sourceCode: 'public class HelloWorld { public static void main(String[] a) {} }',
    },
    {
      sandboxModeOverride: "unshare",
      probeOci: async () => ({
        available: false,
        reason: "Isolated container sandbox is unavailable on this host: unshare failed: Operation not permitted",
        errorCode: "EPERM",
        blockedByKernel: true,
      }),
    }
  );
  assert.equal(strictUnshare.runtimeMode, "unavailable");
  assert.match(strictUnshare.internalMessage || "", /Operation not permitted/);

  // 4. Both unshare and javac missing -> surfaces actionable JDK notice, NOT unshare ENOENT
  const missingJdk = await executeExerciseSubmission(
    {
      userKey: "sandbox-missing-jdk",
      exerciseName: "HelloWorld",
      trackKey: "java",
      language: "java",
      mode: "submit",
      sourceCode: 'public class HelloWorld {}',
    },
    {
      sandboxModeOverride: "auto",
      isRemoteConfigured: () => false,
      probeDocker: async () => ({ available: false, serverVersion: null, reason: "No docker" }),
      probeOci: async () => ({
        available: false,
        reason: "Isolated container sandbox is unavailable on this host: spawn unshare ENOENT",
        errorCode: "ENOENT",
        missingBinary: true,
      }),
      probeLocal: async () => ({
        available: false,
        javaVersion: null,
        javacVersion: null,
        reason:
          "JDK (javac/java) is not installed on this host environment. Install OpenJDK (e.g. openjdk-17-jdk-headless) or configure JAVA_RUNNER_URL.",
      }),
    }
  );
  assert.equal(missingJdk.runtimeMode, "unavailable");
  assert.match(
    missingJdk.internalMessage || "",
    /JDK \(javac\/java\) is not installed on this host environment/
  );
});

test("SANDBOX_MODE=auto end-to-end Run & Submit (pass, fail, compile error) with real direct executor and JAVA_RUNNER_URL", async () => {
  const { isRemoteWorkerConfigured } = await import("./remote-worker.js");
  const prevJavaRunnerUrl = process.env.JAVA_RUNNER_URL;
  process.env.JAVA_RUNNER_URL = "https://java-runner.example.com";
  assert.equal(isRemoteWorkerConfigured("java"), true);
  assert.equal(isRemoteWorkerConfigured("rust"), true);
  if (prevJavaRunnerUrl === undefined) delete process.env.JAVA_RUNNER_URL;
  else process.env.JAVA_RUNNER_URL = prevJavaRunnerUrl;

  const { probeLocalJava, runLocalJava } = await import("./local-executor.js");
  const realJdk = await probeLocalJava();

  const prevJavaHome = process.env.JAVA_HOME;
  const prevJunitJar = process.env.JUNIT_PLATFORM_CONSOLE_JAR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgres://should-never-leak";

  let shimRoot: string | null = null;
  if (!realJdk.available) {
    shimRoot = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-direct-jdk "));
    const binDir = path.join(shimRoot, "bin");
    await fs.mkdir(binDir, { recursive: true });
    const junitJar = path.join(shimRoot, "junit.jar");
    await fs.writeFile(junitJar, "stub", "utf8");

    await fs.writeFile(
      path.join(binDir, "javac"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.includes("-version")) { console.log("javac 17.0.12"); process.exit(0); }
if (process.env.DATABASE_URL) { console.error("LEAKED SECRET"); process.exit(9); }
const outDir = args[args.indexOf("-d") + 1];
const srcs = args.filter((a) => a.endsWith(".java"));
for (const s of srcs) {
  const txt = fs.readFileSync(s, "utf8");
  if (txt.includes("syntax_err")) {
    console.error(path.basename(s) + ":2: error: ';' expected");
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, path.basename(s) + ".compiled"), txt, "utf8");
}
`,
      { mode: 0o755 }
    );
    await fs.writeFile(
      path.join(binDir, "java"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.includes("-version")) { console.error('openjdk version "17.0.12"'); process.exit(0); }
if (process.env.DATABASE_URL) { console.error("LEAKED SECRET"); process.exit(9); }
if (args.includes("-jar")) {
  const outDir = args[args.indexOf("--class-path") + 1].split(path.delimiter)[0];
  const code = fs.readFileSync(path.join(outDir, "HelloWorld.java.compiled"), "utf8");
  if (code.includes("Hello World !")) {
    console.log("[         1 tests successful      ]\\n[         0 tests failed          ]");
    process.exit(0);
  }
  console.log("[         0 tests successful      ]\\n[         1 tests failed          ]\\nFailures:\\n  1) helloWorld() -> AssertionFailedError: expected: <Hello World !> but was: <Wrong>");
  process.exit(1);
}
console.log("DIRECT_RUN_OK");
`,
      { mode: 0o755 }
    );

    process.env.JAVA_HOME = shimRoot;
    process.env.JUNIT_PLATFORM_CONSOLE_JAR = junitJar;
  }

  try {
    const blockedOciDeps = {
      sandboxModeOverride: "auto",
      isRemoteConfigured: () => false,
      probeDocker: async () => ({ available: false, serverVersion: null, reason: "No docker" }),
      probeOci: async () => ({
        available: false,
        reason: "Isolated container sandbox is unavailable on this host: spawn unshare ENOENT",
        errorCode: "ENOENT",
        missingBinary: true,
      }),
      probeLocal: probeLocalJava,
      runLocal: runLocalJava,
    };

    const runRes = await executeExerciseSubmission(
      {
        userKey: "e2e-direct",
        exerciseName: "HelloWorld",
        trackKey: "java",
        language: "java",
        mode: "run",
        sourceCode:
          'public class HelloWorld { public static void main(String[] args) { System.out.println("DIRECT_RUN_OK"); } }',
      },
      blockedOciDeps
    );
    assert.equal(runRes.runtimeMode, "direct");
    assert.equal(runRes.status, "Passed");
    assert.match(runRes.stdout, /DIRECT_RUN_OK/);

    const submitPass = await executeExerciseSubmission(
      {
        userKey: "e2e-direct",
        exerciseName: "HelloWorld",
        trackKey: "java",
        language: "java",
        mode: "submit",
        sourceCode:
          'public class HelloWorld { public static String helloWorld() { return "Hello World !"; } }',
      },
      blockedOciDeps
    );
    assert.equal(submitPass.runtimeMode, "direct");
    assert.equal(submitPass.status, "Passed");
    assert.equal(submitPass.summary.passed, 1);

    const submitFail = await executeExerciseSubmission(
      {
        userKey: "e2e-direct",
        exerciseName: "HelloWorld",
        trackKey: "java",
        language: "java",
        mode: "submit",
        sourceCode:
          'public class HelloWorld { public static String helloWorld() { return "Wrong"; } }',
      },
      blockedOciDeps
    );
    assert.equal(submitFail.runtimeMode, "direct");
    assert.equal(submitFail.status, "Failed");
    assert.equal(submitFail.summary.failed, 1);

    const compileErr = await executeExerciseSubmission(
      {
        userKey: "e2e-direct",
        exerciseName: "HelloWorld",
        trackKey: "java",
        language: "java",
        mode: "run",
        sourceCode:
          "public class HelloWorld { public static void main(String[] args) { syntax_err } }",
      },
      blockedOciDeps
    );
    assert.equal(compileErr.runtimeMode, "direct");
    assert.equal(compileErr.status, "Compilation Error");

    const leftovers = (await fs.readdir(os.tmpdir())).filter((name) =>
      name.startsWith("java-exec-")
    );
    assert.equal(leftovers.length, 0);
  } finally {
    if (shimRoot) await fs.rm(shimRoot, { recursive: true, force: true }).catch(() => {});
    if (prevJavaHome === undefined) delete process.env.JAVA_HOME;
    else process.env.JAVA_HOME = prevJavaHome;
    if (prevJunitJar === undefined) delete process.env.JUNIT_PLATFORM_CONSOLE_JAR;
    else process.env.JUNIT_PLATFORM_CONSOLE_JAR = prevJunitJar;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  }
});

test("java-runner microservice executes Java with RUNNER_SECRET auth and matches JAVA_RUNNER_URL + JAVA_RUNNER_SECRET contract", async () => {
  const { spawn } = await import("node:child_process");
  const { createServer } = await import("node:net");

  const freePort = await new Promise<number>((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not allocate ephemeral port"));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });

  const secret = "test-java-runner-secret-123";
  const child = spawn("node", [path.resolve("java-runner/server.js")], {
    env: {
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
      PORT: String(freePort),
      RUNNER_SECRET: secret,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const baseUrl = `http://127.0.0.1:${freePort}`;
  const prevUrl = process.env.JAVA_RUNNER_URL;
  const prevSecret = process.env.JAVA_RUNNER_SECRET;

  try {
    // Wait for java-runner to listen
    let ready = false;
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch(`${baseUrl}/health`);
        if (res.ok) {
          const json = (await res.json()) as { ok?: boolean; java?: boolean };
          assert.equal(json.ok, true);
          assert.equal(json.java, true);
          ready = true;
          break;
        }
      } catch {
        // Retry
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(ready, true, "java-runner should start and answer GET /health");

    // Unauthorized request must fail with 401
    const unauthRes = await fetch(`${baseUrl}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        files: { "Main.java": 'public class Main { public static void main(String[] a) { System.out.println("hi"); } }' },
      }),
    });
    assert.equal(unauthRes.status, 401);

    // Authorized POST / executes Java cleanly
    const rootRes = await fetch(`${baseUrl}/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({
        files: {
          "Main.java":
            'public class Main { public static void main(String[] args) { System.out.println("RUNNER_OK:" + String.join(",", args)); } }',
        },
        runArgs: ["one", "two"],
      }),
    });
    assert.equal(rootRes.status, 200);
    const rootJson = (await rootRes.json()) as {
      stdout: string;
      stderr: string;
      exitCode: number;
      durationMs: number;
    };
    assert.equal(rootJson.exitCode, 0);
    assert.match(rootJson.stdout, /RUNNER_OK:one,two/);
    assert.ok(typeof rootJson.durationMs === "number");

    // remote-worker.ts integration via JAVA_RUNNER_URL + JAVA_RUNNER_SECRET
    process.env.JAVA_RUNNER_URL = baseUrl;
    process.env.JAVA_RUNNER_SECRET = secret;
    const { probeRemoteWorker, runViaRemoteWorker } = await import("./remote-worker.js");

    const probe = await probeRemoteWorker("java");
    assert.equal(probe.available, true);

    const execResult = await runViaRemoteWorker({
      language: "java",
      exerciseSlug: "HelloWorld",
      targetFile: "HelloWorld.java",
      mode: "run",
      sourceCode:
        'public class HelloWorld { public static String helloWorld() { return "Hello World !"; } }',
      mainCode:
        'public class ExerciseRunner { public static void main(String[] args) { System.out.println(HelloWorld.helloWorld()); } }',
    });
    assert.equal(execResult.runtimeMode, "remote-worker");
    assert.equal(execResult.status, "Passed");
    assert.match(execResult.stdout, /Hello World !/);

    const leftovers = (await fs.readdir(os.tmpdir())).filter((name) =>
      name.startsWith("exec-")
    );
    assert.equal(leftovers.length, 0);
  } finally {
    child.kill("SIGKILL");
    if (prevUrl === undefined) delete process.env.JAVA_RUNNER_URL;
    else process.env.JAVA_RUNNER_URL = prevUrl;
    if (prevSecret === undefined) delete process.env.JAVA_RUNNER_SECRET;
    else process.env.JAVA_RUNNER_SECRET = prevSecret;
  }
});

test("normalizeRemoteRunnerUrl strips trailing slashes, preserves path prefix, and rejects invalid URLs", async () => {
  const { normalizeRemoteRunnerUrl } = await import("./remote-worker.js");

  assert.deepEqual(normalizeRemoteRunnerUrl("https://runner.example.com///"), {
    url: "https://runner.example.com",
    error: null,
  });
  assert.deepEqual(normalizeRemoteRunnerUrl("  https://runner.example.com/api/v1/  "), {
    url: "https://runner.example.com/api/v1",
    error: null,
  });
  assert.deepEqual(normalizeRemoteRunnerUrl("http://127.0.0.1:8090/"), {
    url: "http://127.0.0.1:8090",
    error: null,
  });

  for (const bad of ["", "   ", null, undefined]) {
    const res = normalizeRemoteRunnerUrl(bad);
    assert.equal(res.url, null);
    assert.match(res.error || "", /not configured/i);
  }

  assert.equal(normalizeRemoteRunnerUrl("ftp://runner.example.com").url, null);
  assert.match(
    normalizeRemoteRunnerUrl("ftp://runner.example.com").error || "",
    /http:\/\/ or https:\/\//
  );

  assert.equal(normalizeRemoteRunnerUrl("https://user:pass@runner.example.com").url, null);
  assert.match(
    normalizeRemoteRunnerUrl("https://user:pass@runner.example.com").error || "",
    /credentials/i
  );

  assert.equal(normalizeRemoteRunnerUrl("https://runner.example.com/bad path").url, null);
  assert.match(
    normalizeRemoteRunnerUrl("https://runner.example.com/bad path").error || "",
    /whitespace/i
  );

  assert.equal(normalizeRemoteRunnerUrl("not-a-valid-url").url, null);
  assert.match(normalizeRemoteRunnerUrl("not-a-valid-url").error || "", /malformed/i);
});

test("remote runner env resolution recognizes REMOTE_RUNNER_URL/SECRET and reports malformed explicit URL as config error", async () => {
  const {
    getRemoteRunnerProbeTarget,
    isRemoteWorkerConfigured,
    probeRemoteWorker,
  } = await import("./remote-worker.js");

  const saved = {
    CODE_RUNNER_URL: process.env.CODE_RUNNER_URL,
    REMOTE_RUNNER_URL: process.env.REMOTE_RUNNER_URL,
    JAVA_RUNNER_URL: process.env.JAVA_RUNNER_URL,
    CODE_RUNNER_SECRET: process.env.CODE_RUNNER_SECRET,
    REMOTE_RUNNER_SECRET: process.env.REMOTE_RUNNER_SECRET,
    JAVA_RUNNER_SECRET: process.env.JAVA_RUNNER_SECRET,
  };

  try {
    delete process.env.CODE_RUNNER_URL;
    delete process.env.JAVA_RUNNER_URL;
    delete process.env.CODE_RUNNER_SECRET;
    delete process.env.JAVA_RUNNER_SECRET;

    process.env.REMOTE_RUNNER_URL = "https://fly-worker.example.com/runner/";
    process.env.REMOTE_RUNNER_SECRET = "super-secret-value";

    const target = getRemoteRunnerProbeTarget();
    assert.equal(target.error, null);
    assert.equal(target.url, "https://fly-worker.example.com/runner");
    assert.equal(target.headers.Authorization, "Bearer super-secret-value");
    assert.equal(isRemoteWorkerConfigured("java"), true);

    // Explicit malformed CODE_RUNNER_URL must fail with a config error instead of falling back to Render
    process.env.CODE_RUNNER_URL = "://bad-url";
    const badTarget = getRemoteRunnerProbeTarget();
    assert.equal(badTarget.url, null);
    assert.match(badTarget.error || "", /malformed/i);

    let fetchCalled = false;
    const badProbe = await probeRemoteWorker("java", {
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response("ok", { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(fetchCalled, false);
    assert.equal(badProbe.available, false);
    assert.equal(badProbe.errorCategory, "config");
    assert.equal(badProbe.retryable, false);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("classifyRemoteWorkerError and classifyRemoteWorkerHttpStatus categorize failures and redact secrets", async () => {
  const { classifyRemoteWorkerError, classifyRemoteWorkerHttpStatus } = await import(
    "./remote-worker.js"
  );

  const secret = "tok_live_secret_987654";

  const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  const cTimeout = classifyRemoteWorkerError(timeoutErr, secret);
  assert.equal(cTimeout.category, "timeout");
  assert.equal(cTimeout.retryable, true);
  assert.match(cTimeout.message, /timed out/i);

  const leakErr = new Error(`connect failed using Authorization: Bearer ${secret} and ${secret}`);
  const cLeak = classifyRemoteWorkerError(leakErr, secret);
  assert.equal(cLeak.category, "unreachable");
  assert.equal(cLeak.retryable, false);
  assert.equal(cLeak.message.includes(secret), false);
  assert.match(cLeak.message, /\[REDACTED\]/);

  const cReset = classifyRemoteWorkerError(new Error("read ECONNRESET"), secret);
  assert.equal(cReset.category, "unreachable");
  assert.equal(cReset.retryable, true);

  const c401 = classifyRemoteWorkerHttpStatus(401, `bad Bearer ${secret}`, secret);
  assert.equal(c401.category, "auth");
  assert.equal(c401.retryable, false);
  assert.equal(c401.message.includes(secret), false);

  const c403 = classifyRemoteWorkerHttpStatus(403, "Forbidden", secret);
  assert.equal(c403.category, "auth");
  assert.equal(c403.retryable, false);

  for (const status of [502, 503]) {
    const c = classifyRemoteWorkerHttpStatus(status, "waking", secret);
    assert.equal(c.category, "server");
    assert.equal(c.retryable, true);
  }

  const c504 = classifyRemoteWorkerHttpStatus(504, "gateway timeout", secret);
  assert.equal(c504.category, "timeout");
  assert.equal(c504.retryable, true);
});

test("probeRemoteWorker forwards Bearer auth header and classifies timeout/auth cleanly", async () => {
  const { probeRemoteWorker } = await import("./remote-worker.js");

  const saved = {
    CODE_RUNNER_URL: process.env.CODE_RUNNER_URL,
    REMOTE_RUNNER_URL: process.env.REMOTE_RUNNER_URL,
    JAVA_RUNNER_URL: process.env.JAVA_RUNNER_URL,
    CODE_RUNNER_SECRET: process.env.CODE_RUNNER_SECRET,
    REMOTE_RUNNER_SECRET: process.env.REMOTE_RUNNER_SECRET,
    JAVA_RUNNER_SECRET: process.env.JAVA_RUNNER_SECRET,
  };

  try {
    delete process.env.CODE_RUNNER_URL;
    delete process.env.JAVA_RUNNER_URL;
    delete process.env.CODE_RUNNER_SECRET;
    delete process.env.JAVA_RUNNER_SECRET;
    process.env.REMOTE_RUNNER_URL = "https://worker.example.com/";
    process.env.REMOTE_RUNNER_SECRET = "probe-secret-abc";

    let capturedUrl = "";
    let capturedAuth = "";
    const okRes = await probeRemoteWorker("java", {
      healthTimeoutMs: 5_000,
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(input);
        const h = new Headers(init?.headers);
        capturedAuth = h.get("Authorization") || "";
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(okRes.available, true);
    assert.equal(capturedUrl, "https://worker.example.com/health");
    assert.equal(capturedAuth, "Bearer probe-secret-abc");

    const timeoutRes = await probeRemoteWorker("java", {
      healthTimeoutMs: 2_000,
      fetchImpl: (async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }) as typeof fetch,
    });
    assert.equal(timeoutRes.available, false);
    assert.equal(timeoutRes.errorCategory, "timeout");
    assert.equal(timeoutRes.retryable, true);

    const authRes = await probeRemoteWorker("java", {
      fetchImpl: (async () => new Response("Unauthorized", { status: 401 })) as typeof fetch,
    });
    assert.equal(authRes.available, false);
    assert.equal(authRes.errorCategory, "auth");
    assert.equal(authRes.retryable, false);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("runViaRemoteWorker performs at most 1 safe retry on transient timeout/502 and never retries 401/403", async () => {
  const { runViaRemoteWorker } = await import("./remote-worker.js");

  const saved = {
    CODE_RUNNER_URL: process.env.CODE_RUNNER_URL,
    REMOTE_RUNNER_URL: process.env.REMOTE_RUNNER_URL,
    JAVA_RUNNER_URL: process.env.JAVA_RUNNER_URL,
    CODE_RUNNER_SECRET: process.env.CODE_RUNNER_SECRET,
    REMOTE_RUNNER_SECRET: process.env.REMOTE_RUNNER_SECRET,
    JAVA_RUNNER_SECRET: process.env.JAVA_RUNNER_SECRET,
  };

  const baseParams = {
    language: "java" as const,
    exerciseSlug: "GoodbyeMars",
    targetFile: "GoodbyeMars.java",
    mode: "run" as const,
    sourceCode: 'public class GoodbyeMars { public static void main(String[] a) { System.out.println("bye"); } }',
  };

  try {
    delete process.env.CODE_RUNNER_URL;
    delete process.env.JAVA_RUNNER_URL;
    delete process.env.CODE_RUNNER_SECRET;
    delete process.env.JAVA_RUNNER_SECRET;
    process.env.REMOTE_RUNNER_URL = "https://worker.example.com";
    process.env.REMOTE_RUNNER_SECRET = "exec-secret-xyz";

    // 1. Timeout on attempt 1 -> succeeds on attempt 2
    let timeoutAttempts = 0;
    const timeoutRecover = await runViaRemoteWorker(baseParams, {
      retryDelayMs: 0,
      fetchImpl: (async () => {
        timeoutAttempts++;
        if (timeoutAttempts === 1) {
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        }
        return new Response(
          JSON.stringify({ exitCode: 0, stdout: "bye\n", stderr: "", durationMs: 42 }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch,
    });
    assert.equal(timeoutAttempts, 2);
    assert.equal(timeoutRecover.status, "Passed");
    assert.match(timeoutRecover.stdout, /bye/);

    // 2. Persistent timeout -> stops after 2 attempts
    let persistentAttempts = 0;
    const persistentTimeout = await runViaRemoteWorker(baseParams, {
      retryDelayMs: 0,
      fetchImpl: (async () => {
        persistentAttempts++;
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }) as typeof fetch,
    });
    assert.equal(persistentAttempts, 2);
    assert.equal(persistentTimeout.status, "Internal Error");
    assert.match(persistentTimeout.internalMessage || "", /timed out/i);

    // 3. HTTP 502 on attempt 1 -> recovers on attempt 2
    let badGatewayAttempts = 0;
    const badGatewayRecover = await runViaRemoteWorker(baseParams, {
      retryDelayMs: 0,
      fetchImpl: (async () => {
        badGatewayAttempts++;
        if (badGatewayAttempts === 1) {
          return new Response("Bad Gateway", { status: 502 });
        }
        return new Response(
          JSON.stringify({ exitCode: 0, stdout: "recovered\n", stderr: "", durationMs: 55 }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch,
    });
    assert.equal(badGatewayAttempts, 2);
    assert.equal(badGatewayRecover.status, "Passed");
    assert.match(badGatewayRecover.stdout, /recovered/);

    // 4. HTTP 401 -> 1 attempt only, never retries or hides auth failure
    let authAttempts = 0;
    const authFail = await runViaRemoteWorker(baseParams, {
      retryDelayMs: 0,
      fetchImpl: (async () => {
        authAttempts++;
        return new Response("Unauthorized", { status: 401 });
      }) as typeof fetch,
    });
    assert.equal(authAttempts, 1);
    assert.equal(authFail.status, "Internal Error");
    assert.match(authFail.internalMessage || "", /authentication failed \(HTTP 401\)/i);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
