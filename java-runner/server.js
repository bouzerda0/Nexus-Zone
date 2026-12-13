"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const PORT = Number(process.env.PORT || 8080);
const RUNNER_SECRET = (
  process.env.RUNNER_SECRET ||
  process.env.JAVA_RUNNER_SECRET ||
  ""
).trim();
const MAX_BODY_BYTES = 512 * 1024;
const MAX_STREAM_BYTES = 128 * 1024;
const DEFAULT_TIMEOUT_MS = clampTimeoutMs(
  Number(process.env.JAVA_TIMEOUT_MS || 8000)
);

const JAVAC_FLAGS = ["-encoding", "UTF-8", "-Xlint:none"];
const JAVA_JVM_FLAGS = [
  "-XX:+TieredCompilation",
  "-XX:TieredStopAtLevel=1",
  "-Xms16m",
  "-Xmx128m",
];

function clampTimeoutMs(raw) {
  if (!Number.isFinite(raw) || raw < 1000) return 8000;
  return Math.min(raw, 15_000);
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

function buildMinimalEnv(tmpDir) {
  return {
    PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    HOME: tmpDir,
    TMPDIR: tmpDir,
    TEMP: tmpDir,
    TMP: tmpDir,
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

function sanitizeRelJavaPath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const normalized = rawPath.replace(/\\/g, "/").trim().replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0")) return null;
  const parts = normalized.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return null;
  if (!normalized.endsWith(".java")) return null;
  return normalized;
}

function stripJavaComments(src) {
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
    await fs.rm(execRoot, { recursive: true, force: true }).catch(() => {});
  }
}

function createJavaRunnerServer() {
  return http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    if (req.method === "GET" && urlPath === "/health") {
      return sendJson(res, 200, { ok: true, java: true });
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
        const result = await handleRunJava(body);
        return sendJson(res, 200, result);
      } catch (err) {
        const statusCode =
          err && typeof err === "object" && "statusCode" in err
            ? Number(err.statusCode)
            : 500;
        const message = err instanceof Error ? err.message : "Execution failed";
        return sendJson(res, statusCode, {
          ok: false,
          stdout: "",
          stderr: message,
          exitCode: 1,
          durationMs: 0,
        });
      }
    }

    return sendJson(res, 404, { ok: false, error: "Not found" });
  });
}

if (require.main === module) {
  const server = createJavaRunnerServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[java-runner] listening on 0.0.0.0:${PORT}`);
  });
}

module.exports = { createJavaRunnerServer };
