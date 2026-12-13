"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const fsSync = require("node:fs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const PORT = Number(process.env.PORT || 8080);
const RUNNER_SECRET = (
  process.env.RUNNER_SECRET ||
  process.env.CODE_RUNNER_SECRET ||
  process.env.JAVA_RUNNER_SECRET ||
  ""
).trim();
const MAX_BODY_BYTES = 512 * 1024;
const MAX_STREAM_BYTES = 128 * 1024;
const DEFAULT_TIMEOUT_MS = clampTimeoutMs(
  Number(process.env.JAVA_TIMEOUT_MS || 8000)
);
const RUST_CARGO_TIMEOUT_MS = 15_000;
const RUST_STANDALONE_TIMEOUT_MS = 10_000;
// Official piscine test crates compile both the student crate and the test
// harness, so allow a little more headroom than a plain `cargo run`.
const RUST_OFFICIAL_TEST_TIMEOUT_MS = clampRustTimeoutMs(
  Number(process.env.RUST_TEST_TIMEOUT_MS || 35_000),
  40_000
);
const RUST_TESTS_ROOT = (
  process.env.RUST_TESTS_ROOT || "/opt/rust-tests"
).trim();

const JAVAC_FLAGS = ["-encoding", "UTF-8", "-g:lines", "-Xlint:none"];
const JAVA_JVM_FLAGS = [
  // The runner containers are pre-built with a CDS archive (java -Xshare:dump)
  // so short-lived executions skip most class-loading work.
  "-Xshare:on",
  "-XX:+UseSerialGC",
  "-XX:+TieredCompilation",
  "-XX:TieredStopAtLevel=1",
  "-Xms16m",
  "-Xmx128m",
];

function clampTimeoutMs(raw) {
  if (!Number.isFinite(raw) || raw < 1000) return 8000;
  return Math.min(raw, 15_000);
}

function clampRustTimeoutMs(raw, fallback) {
  if (!Number.isFinite(raw) || raw < 1000) return fallback;
  return Math.min(raw, fallback);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function isAuthorized(req) {
  if (!RUNNER_SECRET) return true;
  const authHeader = String(req.headers.authorization || "");
  if (!authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice("Bearer ".length).trim();
  const expectedBuf = Buffer.from(RUNNER_SECRET, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function buildMinimalEnv(tmpDir, extraVars) {
  return {
    PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    HOME: tmpDir,
    TMPDIR: tmpDir,
    TEMP: tmpDir,
    TMP: tmpDir,
    ...(extraVars || {}),
  };
}

function spawnCapped(cmd, args, { cwd, env, timeoutMs }) {
  const started = Date.now();
  const stdoutChunks = [];
  const stderrChunks = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let timedOut = false;

  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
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
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      if (stdoutBytes < MAX_STREAM_BYTES) {
        const slice = chunk.subarray(0, MAX_STREAM_BYTES - stdoutBytes);
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
      }
    });

    child.stderr?.on("data", (chunk) => {
      if (stderrBytes < MAX_STREAM_BYTES) {
        const slice = chunk.subarray(0, MAX_STREAM_BYTES - stderrBytes);
        stderrChunks.push(slice);
        stderrBytes += slice.length;
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        timedOut,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: err.message || `Failed to spawn ${cmd}`,
        durationMs: Date.now() - started,
        spawnError: err.message || `Failed to spawn ${cmd}`,
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: typeof code === "number" ? code : timedOut ? 124 : 1,
        timedOut,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        durationMs: Date.now() - started,
      });
    });
  });
}

function sanitizeRelPath(rawPath, isAllowed) {
  if (typeof rawPath !== "string") return null;
  const normalized = rawPath.replace(/\\/g, "/").trim().replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0")) return null;
  const parts = normalized.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  if (!isAllowed(normalized)) return null;
  return normalized;
}

function sanitizeRelJavaPath(rawPath) {
  return sanitizeRelPath(rawPath, (p) => p.endsWith(".java"));
}

function sanitizeRelRustPath(rawPath) {
  return sanitizeRelPath(rawPath, (p) => {
    const base = path.posix.basename(p).toLowerCase();
    return p.endsWith(".rs") || base === "cargo.toml";
  });
}

function stripJavaComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, "");
}

function stripRustComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, "");
}

function detectMainClass(writtenFiles, explicitMainClass) {
  if (
    typeof explicitMainClass === "string" &&
    /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(explicitMainClass.trim())
  ) {
    return explicitMainClass.trim();
  }

  const ordered = [...writtenFiles].sort((a, b) => {
    const score = (rel) => {
      const base = path.posix.basename(rel);
      if (base === "Main.java") return 0;
      if (base === "ExerciseRunner.java") return 1;
      if (!rel.includes("/")) return 2;
      return 3;
    };
    return score(a.relPath) - score(b.relPath);
  });

  for (const file of ordered) {
    const clean = stripJavaComments(file.content);
    if (/\bpublic\s+static\s+void\s+main\s*\(\s*String(?:\s*\[\s*\]|\s*\.\.\.)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\)/.test(clean)) {
      const pkgMatch = clean.match(/^\s*package\s+([A-Za-z_$][A-Za-z0-9_$.]*)\s*;/m);
      const classBase = path.posix.basename(file.relPath, ".java");
      return pkgMatch ? `${pkgMatch[1]}.${classBase}` : classBase;
    }
  }

  const fallback = ordered[0];
  return fallback ? path.posix.basename(fallback.relPath, ".java") : "Main";
}

function collectIncomingFiles(body) {
  const fileMap = new Map();

  if (body.files && typeof body.files === "object" && !Array.isArray(body.files)) {
    for (const [rawName, content] of Object.entries(body.files)) {
      if (typeof content !== "string") continue;
      const safeRel = sanitizeRelJavaPath(rawName);
      if (!safeRel) {
        throw Object.assign(new Error(`Invalid Java file path: ${rawName}`), {
          statusCode: 400,
        });
      }
      fileMap.set(safeRel, content);
    }
  }

  if (typeof body.sourceCode === "string" && body.sourceCode.trim().length > 0) {
    const targetRel =
      sanitizeRelJavaPath(body.targetFile) ||
      (typeof body.exerciseSlug === "string" && /^[A-Za-z0-9_-]+$/.test(body.exerciseSlug)
        ? `${body.exerciseSlug}.java`
        : "Main.java");
    if (!fileMap.has(targetRel)) {
      fileMap.set(targetRel, body.sourceCode);
    }
  }

  if (typeof body.mainCode === "string" && body.mainCode.trim().length > 0) {
    const mainRel = sanitizeRelJavaPath(body.mainFile) || "ExerciseRunner.java";
    if (!fileMap.has(mainRel)) {
      fileMap.set(mainRel, body.mainCode);
    }
  }

  return Array.from(fileMap.entries()).map(([relPath, content]) => ({
    relPath,
    content,
  }));
}

function safeRustSlug(raw) {
  const slug = String(raw || "exercise")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  const resolved = slug || "exercise";
  return /^[0-9]/.test(resolved) ? `_${resolved}` : resolved;
}

function rustTargetRel(body, sourceCode) {
  const explicit = sanitizeRelRustPath(body.targetFile);
  if (explicit && explicit.endsWith(".rs")) return explicit;
  const slug = safeRustSlug(body.exerciseSlug);
  const hasMain = /\bfn\s+main\s*\(/.test(stripRustComments(sourceCode || ""));
  return hasMain ? `${slug}/src/main.rs` : `${slug}/src/lib.rs`;
}

function pathHasEquivalent(keys, relPath) {
  return Array.from(keys).some(
    (key) =>
      key === relPath ||
      key.endsWith(`/${relPath}`) ||
      relPath.endsWith(`/${key}`)
  );
}

function cargoRootFromFiles(fileMap) {
  for (const relPath of fileMap.keys()) {
    if (path.posix.basename(relPath).toLowerCase() === "cargo.toml") {
      const root = path.posix.dirname(relPath);
      return root === "." ? "" : root;
    }
  }
  return null;
}

function placeRustFileUnderCargoRoot(cargoRoot, relPath) {
  const base = path.posix.basename(relPath);
  if (cargoRoot === "") {
    const srcIdx = relPath.lastIndexOf("/src/");
    if (srcIdx !== -1) return relPath.slice(srcIdx + 1);
    return base.startsWith("src/") ? base : `src/${base}`;
  }
  const prefix = `${cargoRoot}/`;
  if (relPath.startsWith(prefix)) return relPath;
  const srcIdx = relPath.lastIndexOf("/src/");
  if (srcIdx !== -1) return `${cargoRoot}/${relPath.slice(srcIdx + 1)}`;
  return `${cargoRoot}/src/${base}`;
}

function collectIncomingRustFiles(body) {
  const fileMap = new Map();

  if (body.files && typeof body.files === "object" && !Array.isArray(body.files)) {
    for (const [rawName, content] of Object.entries(body.files)) {
      if (typeof content !== "string") continue;
      const safeRel = sanitizeRelRustPath(rawName);
      if (!safeRel) {
        throw Object.assign(new Error(`Invalid Rust file path: ${rawName}`), {
          statusCode: 400,
        });
      }
      fileMap.set(safeRel, content);
    }
  }

  const cargoRoot = cargoRootFromFiles(fileMap);

  if (typeof body.sourceCode === "string" && body.sourceCode.trim().length > 0) {
    let targetRel = rustTargetRel(body, body.sourceCode);
    if (cargoRoot !== null) {
      targetRel = placeRustFileUnderCargoRoot(cargoRoot, targetRel);
    }
    if (!pathHasEquivalent(new Set(fileMap.keys()), targetRel)) {
      fileMap.set(targetRel, body.sourceCode);
    }
  }

  if (typeof body.mainCode === "string" && body.mainCode.trim().length > 0) {
    let mainRel = sanitizeRelRustPath(body.mainFile) || "src/main.rs";
    if (cargoRoot !== null) {
      mainRel = placeRustFileUnderCargoRoot(cargoRoot, mainRel);
    }
    if (!pathHasEquivalent(new Set(fileMap.keys()), mainRel)) {
      fileMap.set(mainRel, body.mainCode);
    }
  }

  return Array.from(fileMap.entries()).map(([relPath, content]) => ({
    relPath,
    content,
  }));
}

function buildCargoToml(packageName) {
  return `[package]\nname = "${packageName}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n`;
}

function planRustProject(files, body) {
  const cargoFile = files.find(
    (file) => path.posix.basename(file.relPath).toLowerCase() === "cargo.toml"
  );

  if (cargoFile) {
    const projectRootRel = path.posix.dirname(cargoFile.relPath);
    return {
      kind: "cargo",
      projectRootRel: projectRootRel === "." ? "" : projectRootRel,
      files,
    };
  }

  const mainCode =
    typeof body.mainCode === "string" ? body.mainCode.trim() : "";
  const libEntry = files.find(
    (file) => path.posix.basename(file.relPath).toLowerCase() === "lib.rs"
  );
  const mainEntry = files.find(
    (file) => path.posix.basename(file.relPath).toLowerCase() === "main.rs"
  );

  // A library submission with a scratch `main.rs` is materialized as a Cargo
  // project so `cargo run` can execute the user entrypoint.
  if (libEntry && mainCode) {
    return {
      kind: "cargo",
      projectRootRel: "",
      files: [
        { relPath: "Cargo.toml", content: buildCargoToml(safeRustSlug(body.exerciseSlug)) },
        { relPath: "src/lib.rs", content: libEntry.content },
        { relPath: "src/main.rs", content: mainCode },
      ],
    };
  }

  if (mainEntry) {
    return {
      kind: "standalone",
      entryRel: mainEntry.relPath,
      files,
    };
  }

  if (mainCode && files.length > 0) {
    return {
      kind: "cargo",
      projectRootRel: "",
      files: [
        { relPath: "Cargo.toml", content: buildCargoToml(safeRustSlug(body.exerciseSlug)) },
        { relPath: "src/lib.rs", content: files[0].content },
        { relPath: "src/main.rs", content: mainCode },
      ],
    };
  }

  const explicitEntry = sanitizeRelRustPath(body.targetFile);
  const entry =
    files.find((file) => file.relPath === explicitEntry) ||
    files.find((file) => file.relPath.endsWith(".rs")) ||
    files[0];

  return {
    kind: "standalone",
    entryRel: entry.relPath,
    files,
  };
}

async function writeExecFiles(execRoot, files) {
  for (const file of files) {
    const dest = path.resolve(execRoot, file.relPath);
    if (dest !== execRoot && !dest.startsWith(execRoot + path.sep)) {
      throw Object.assign(new Error("Invalid file path."), { statusCode: 400 });
    }
    await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
    await fs.writeFile(dest, file.content, "utf8");
  }
}

/**
 * Removes a per-execution directory without delaying the HTTP response. The
 * cleanup runs on the next tick so the response can be flushed first; Render
 * Free instances are CPU-starved and synchronous cleanup noticeably adds
 * latency to Run/Submit.
 */
function cleanupExecRoot(execRoot) {
  setImmediate(() => {
    fs.rm(execRoot, { recursive: true, force: true }).catch(() => {});
  });
}

async function handleRunJava(body) {
  const started = Date.now();
  const files = collectIncomingFiles(body);
  if (files.length === 0) {
    throw Object.assign(new Error("No .java files provided."), { statusCode: 400 });
  }

  const runArgs = Array.isArray(body.runArgs)
    ? body.runArgs.filter((a) => typeof a === "string").slice(0, 32)
    : [];
  const timeoutMs = clampTimeoutMs(
    typeof body.timeoutMs === "number" ? body.timeoutMs : DEFAULT_TIMEOUT_MS
  );

  const execRoot = path.join(os.tmpdir(), `exec-${crypto.randomUUID()}`);
  const srcDir = path.join(execRoot, "src");
  const outDir = path.join(execRoot, "out");
  const tmpDir = path.join(execRoot, "tmp");

  try {
    await Promise.all([
      fs.mkdir(srcDir, { recursive: true, mode: 0o700 }),
      fs.mkdir(outDir, { recursive: true, mode: 0o700 }),
      fs.mkdir(tmpDir, { recursive: true, mode: 0o700 }),
    ]);

    const sourcePaths = [];
    for (const file of files) {
      const dest = path.resolve(srcDir, file.relPath);
      if (!dest.startsWith(srcDir + path.sep)) {
        throw Object.assign(new Error("Invalid file path."), { statusCode: 400 });
      }
      await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
      await fs.writeFile(dest, file.content, "utf8");
      sourcePaths.push(dest);
    }

    const env = buildMinimalEnv(tmpDir);
    const compileRes = await spawnCapped(
      "javac",
      [...JAVAC_FLAGS, "-d", outDir, ...sourcePaths],
      { cwd: srcDir, env, timeoutMs }
    );

    if (compileRes.timedOut || compileRes.exitCode !== 0 || compileRes.spawnError) {
      return {
        ok: false,
        stdout: compileRes.stdout,
        stderr: compileRes.stderr,
        exitCode: compileRes.timedOut ? 124 : compileRes.exitCode ?? 1,
        durationMs: Date.now() - started,
        timedOut: compileRes.timedOut,
        phase: "compile",
      };
    }

    const mainClass = detectMainClass(files, body.mainClass);
    const execRes = await spawnCapped(
      "java",
      [
        ...JAVA_JVM_FLAGS,
        `-Djava.io.tmpdir=${tmpDir}`,
        "-cp",
        outDir,
        mainClass,
        ...runArgs,
      ],
      { cwd: srcDir, env, timeoutMs }
    );

    return {
      ok: !execRes.timedOut && execRes.exitCode === 0 && !execRes.spawnError,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      exitCode: execRes.timedOut ? 124 : execRes.exitCode ?? 1,
      durationMs: Date.now() - started,
      timedOut: execRes.timedOut,
      phase: "run",
    };
  } finally {
    cleanupExecRoot(execRoot);
  }
}

function resolveRustupHome() {
  if (process.env.RUSTUP_HOME) return process.env.RUSTUP_HOME;
  // When Rust is installed through rustup (developer machines), the rustup
  // shims need RUSTUP_HOME even though HOME is sandboxed to the exec dir.
  const candidate = path.join(os.homedir(), ".rustup");
  try {
    if (fsSync.statSync(candidate).isDirectory()) return candidate;
  } catch {
    // No rustup installation on this host.
  }
  return null;
}

function pickRustStudentSource(body, files) {
  if (typeof body.sourceCode === "string" && body.sourceCode.trim().length > 0) {
    return body.sourceCode;
  }
  const explicit = sanitizeRelRustPath(body.targetFile);
  const match = explicit
    ? files.find((file) => file.relPath === explicit)
    : undefined;
  if (match) return match.content;
  const rustFile = files.find((file) => file.relPath.endsWith(".rs"));
  return rustFile ? rustFile.content : null;
}

/**
 * The official piscine test suites are shipped inside the 01-edu runtime
 * images. The Dockerfile copies them to /opt/rust-tests, so Submit can run the
 * real `tests/<exercise>_test` crate instead of only inline #[cfg(test)] blocks.
 *
 * Layout expected by the official test crate:
 *   <root>/solutions/<exercise>/{Cargo.toml,src/lib.rs}
 *   <root>/tests/<exercise>_test/{Cargo.toml,src/lib.rs|main.rs}
 *   <root>/isolate.sh   (strict runner that fails if tests were skipped)
 */
async function prepareOfficialRustSubmission(execRoot, body, files) {
  const slug = safeRustSlug(body.exerciseSlug);
  if (!/^[a-z0-9_]+$/.test(slug)) return null;

  const testsSrc = path.join(RUST_TESTS_ROOT, "tests", `${slug}_test`);
  const isolateSrc = path.join(RUST_TESTS_ROOT, "isolate.sh");
  let testCargoToml;
  try {
    testCargoToml = await fs.readFile(path.join(testsSrc, "Cargo.toml"), "utf8");
    await fs.access(isolateSrc);
  } catch {
    return null;
  }

  const studentSource = pickRustStudentSource(body, files);
  if (!studentSource) return null;

  // Test crates either import the solution as a library (`use slug::*`) or
  // spawn it as a binary (`cargo run --manifest-path .../Cargo.toml`).
  const needsLib = testCargoToml.includes(`solutions/${slug}"`);
  const solutionDir = path.join(execRoot, "solutions", slug);
  const srcDir = path.join(solutionDir, "src");
  await fs.mkdir(srcDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(
    path.join(solutionDir, "Cargo.toml"),
    buildCargoToml(slug),
    "utf8"
  );
  await fs.writeFile(
    path.join(srcDir, needsLib ? "lib.rs" : "main.rs"),
    studentSource,
    "utf8"
  );

  // Some test crates also depend on other piscine exercises (e.g.
  // expected_variable_test -> edit_distance). Provide empty stubs so Cargo can
  // resolve the graph; only the current exercise's code is submitted.
  for (const match of testCargoToml.matchAll(
    /path\s*=\s*"\.\.\/\.\.\/solutions\/([A-Za-z0-9_]+)\/?"/g
  )) {
    const depSlug = match[1];
    if (depSlug === slug) continue;
    const depDir = path.join(execRoot, "solutions", depSlug);
    await fs.mkdir(path.join(depDir, "src"), { recursive: true, mode: 0o700 });
    await fs.writeFile(
      path.join(depDir, "Cargo.toml"),
      buildCargoToml(depSlug),
      "utf8"
    );
    await fs.writeFile(path.join(depDir, "src", "lib.rs"), "", "utf8");
  }

  const testsDest = path.join(execRoot, "tests", `${slug}_test`);
  await fs.mkdir(path.dirname(testsDest), { recursive: true, mode: 0o700 });
  await fs.cp(testsSrc, testsDest, { recursive: true });
  await fs.copyFile(isolateSrc, path.join(execRoot, "isolate.sh"));
  await fs.chmod(path.join(execRoot, "isolate.sh"), 0o755);

  return {
    slug,
    manifestPath: path.join("tests", `${slug}_test`, "Cargo.toml"),
    isolatePath: path.join(execRoot, "isolate.sh"),
  };
}

// isolate.sh appends "__RC__<code>" to stdout so it can capture the binary's
// real exit status; it is an implementation detail of the sandbox wrapper.
function stripIsolateMarker(text) {
  return text
    .replace(/^__RC__\d+\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n");
}

async function handleRunRust(body) {
  const started = Date.now();
  const files = collectIncomingRustFiles(body);
  if (files.length === 0) {
    throw Object.assign(new Error("No Rust source files provided."), { statusCode: 400 });
  }

  const mode = body.mode === "run" ? "run" : "submit";
  const runArgs = Array.isArray(body.runArgs)
    ? body.runArgs.filter((a) => typeof a === "string").slice(0, 32)
    : [];
  const requestedTimeout =
    typeof body.timeoutMs === "number" ? body.timeoutMs : undefined;
  const plan = planRustProject(files, body);

  const execRoot = path.join(os.tmpdir(), `exec-${crypto.randomUUID()}`);
  const tmpDir = path.join(execRoot, "tmp");

  try {
    await fs.mkdir(tmpDir, { recursive: true, mode: 0o700 });
    await writeExecFiles(execRoot, plan.files);

    const rustupHome = resolveRustupHome();
    const env = buildMinimalEnv(tmpDir, {
      // Reuse the warm registry baked into the image when present; otherwise
      // keep the cargo home scoped to this execution.
      CARGO_HOME: process.env.CARGO_HOME || path.join(tmpDir, ".cargo"),
      CARGO_TERM_COLOR: "never",
      CARGO_NET_OFFLINE: "true",
      RUST_BACKTRACE: "0",
      // Preserve rustup's toolchain resolution when the host installs Rust via
      // rustup (HOME is sandboxed to tmpDir, so these must be passed explicitly).
      ...(rustupHome ? { RUSTUP_HOME: rustupHome } : {}),
      ...(process.env.RUSTUP_TOOLCHAIN
        ? { RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN }
        : {}),
    });

    if (mode === "submit") {
      const official = await prepareOfficialRustSubmission(execRoot, body, files);
      if (official) {
        const timeoutMs = clampRustTimeoutMs(
          requestedTimeout,
          RUST_OFFICIAL_TEST_TIMEOUT_MS
        );
        const cargoRes = await spawnCapped(
          "cargo",
          [
            "--config",
            `target."cfg(all())".runner="${official.isolatePath}"`,
            "test",
            "--manifest-path",
            official.manifestPath,
          ],
          {
            cwd: execRoot,
            env: { ...env, EXERCISE: official.slug },
            timeoutMs,
          }
        );

        return {
          ok: !cargoRes.timedOut && cargoRes.exitCode === 0 && !cargoRes.spawnError,
          stdout: stripIsolateMarker(cargoRes.stdout),
          stderr: cargoRes.stderr,
          exitCode: cargoRes.timedOut ? 124 : cargoRes.exitCode ?? 1,
          durationMs: Date.now() - started,
          timedOut: cargoRes.timedOut,
          phase: "test",
          spawnError: cargoRes.spawnError,
        };
      }
    }

    if (plan.kind === "cargo") {
      const cargoCwd = path.resolve(execRoot, plan.projectRootRel || ".");
      if (cargoCwd !== execRoot && !cargoCwd.startsWith(execRoot + path.sep)) {
        throw Object.assign(new Error("Invalid Cargo project root."), {
          statusCode: 400,
        });
      }

      const timeoutMs = clampRustTimeoutMs(
        requestedTimeout,
        RUST_CARGO_TIMEOUT_MS
      );
      const cargoArgs =
        mode === "run"
          ? ["run", "--quiet", ...(runArgs.length > 0 ? ["--", ...runArgs] : [])]
          : ["test", "--", "--nocapture"];

      const cargoRes = await spawnCapped("cargo", cargoArgs, {
        cwd: cargoCwd,
        env,
        timeoutMs,
      });

      return {
        ok: !cargoRes.timedOut && cargoRes.exitCode === 0 && !cargoRes.spawnError,
        stdout: cargoRes.stdout,
        stderr: cargoRes.stderr,
        exitCode: cargoRes.timedOut ? 124 : cargoRes.exitCode ?? 1,
        durationMs: Date.now() - started,
        timedOut: cargoRes.timedOut,
        phase: mode === "run" ? "run" : "test",
        spawnError: cargoRes.spawnError,
      };
    }

    const entryAbs = path.resolve(execRoot, plan.entryRel);
    if (!entryAbs.startsWith(execRoot + path.sep)) {
      throw Object.assign(new Error("Invalid Rust entry file."), {
        statusCode: 400,
      });
    }

    const binPath = path.join(execRoot, "rust-executable");
    const compileTimeoutMs = clampRustTimeoutMs(
      requestedTimeout,
      RUST_STANDALONE_TIMEOUT_MS
    );
    const compileArgs =
      mode === "submit"
        ? ["--edition", "2021", "--test", entryAbs, "-o", binPath]
        : ["--edition", "2021", "-O", entryAbs, "-o", binPath];

    const compileRes = await spawnCapped("rustc", compileArgs, {
      cwd: execRoot,
      env,
      timeoutMs: compileTimeoutMs,
    });

    if (
      compileRes.timedOut ||
      compileRes.exitCode !== 0 ||
      compileRes.spawnError
    ) {
      return {
        ok: false,
        stdout: compileRes.stdout,
        stderr: compileRes.stderr,
        exitCode: compileRes.timedOut ? 124 : compileRes.exitCode ?? 1,
        durationMs: Date.now() - started,
        timedOut: compileRes.timedOut,
        phase: "compile",
        spawnError: compileRes.spawnError,
      };
    }

    const execTimeoutMs = clampRustTimeoutMs(
      requestedTimeout,
      RUST_STANDALONE_TIMEOUT_MS
    );
    const execArgs =
      mode === "submit" ? ["--nocapture", ...runArgs] : [...runArgs];
    const execRes = await spawnCapped(binPath, execArgs, {
      cwd: execRoot,
      env,
      timeoutMs: execTimeoutMs,
    });

    return {
      ok: !execRes.timedOut && execRes.exitCode === 0 && !execRes.spawnError,
      stdout: execRes.stdout,
      stderr: execRes.stderr,
      exitCode: execRes.timedOut ? 124 : execRes.exitCode ?? 1,
      durationMs: Date.now() - started,
      timedOut: execRes.timedOut,
      phase: mode === "run" ? "run" : "test",
      spawnError: execRes.spawnError,
    };
  } finally {
    cleanupExecRoot(execRoot);
  }
}

function handleExecute(body) {
  const language = String(body.language || "java").trim().toLowerCase();
  if (language === "rust") {
    return handleRunRust(body);
  }
  if (language === "java") {
    return handleRunJava(body);
  }
  throw Object.assign(
    new Error(`Unsupported language: ${language}. Supported: java, rust.`),
    { statusCode: 400 }
  );
}

// Remote execution details should not leak sandbox paths to the browser.
const EXEC_ROOT_PATTERN = /\/tmp\/exec-[0-9a-f-]+\//g;

function scrubExecPaths(value) {
  if (typeof value === "string") return value.replace(EXEC_ROOT_PATTERN, "");
  if (Array.isArray(value)) return value.map(scrubExecPaths);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, nested] of Object.entries(value)) {
      out[key] = scrubExecPaths(nested);
    }
    return out;
  }
  return value;
}

function createJavaRunnerServer() {
  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    if (req.method === "GET" && urlPath === "/health") {
      return sendJson(res, 200, { ok: true, java: true, rust: true });
    }

    if (
      req.method === "POST" &&
      (urlPath === "/" || urlPath === "/run" || urlPath === "/execute")
    ) {
      if (!isAuthorized(req)) {
        return sendJson(res, 401, { ok: false, error: "Unauthorized" });
      }

      try {
        const body = await readJsonBody(req);
        const result = await handleExecute(body);
        return sendJson(res, 200, scrubExecPaths(result));
      } catch (err) {
        const statusCode =
          err && typeof err === "object" && "statusCode" in err
            ? Number(err.statusCode)
            : 500;
        const message = err instanceof Error ? err.message : "Execution failed";
        return sendJson(res, statusCode, {
          ok: false,
          stdout: "",
          stderr: message.replace(EXEC_ROOT_PATTERN, ""),
          exitCode: 1,
          durationMs: 0,
        });
      }
    }

    return sendJson(res, 404, { ok: false, error: "Not found" });
  });

  // Vercel keeps a connection pool to the runner; keep idle sockets alive
  // longer than the platform's reuse window to avoid repeated TLS handshakes.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  return server;
}

if (require.main === module) {
  const server = createJavaRunnerServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[java-runner] listening on 0.0.0.0:${PORT} (java + rust)`);
  });
}

module.exports = { createJavaRunnerServer };
