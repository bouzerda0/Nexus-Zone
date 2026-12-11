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
import { buildDockerRunInvocation } from "./docker-executor.js";
import {
  parseDirectRunOutput,
  parseGoOutput,
  parseJavaOutput,
  parseJsOutput,
  parseRustOutput,
} from "./result-parser.js";
import { ExecutionQueue, ExecutionQueueError } from "./queue.js";
import { executeExerciseSubmission } from "./engine.js";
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
    inv.args.some((a) => a === "type=bind,src=/tmp/nexus-piscine-exec/abc-123,dst=/jail/student,readonly")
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

