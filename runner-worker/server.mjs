import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = Number(process.env.RUNNER_WORKER_PORT || process.env.PORT || 8090);
const SECRET = (process.env.REMOTE_RUNNER_SECRET || "").trim();

const ALLOWED_IMAGES = {
  java: "ghcr.io/01-edu/test-java:latest",
  rust: "ghcr.io/01-edu/test-rust:latest",
  go: "ghcr.io/01-edu/test-go:latest",
  javascript: "ghcr.io/01-edu/test-js:latest",
};

const SAFE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_REL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;

function isAuthorized(req) {
  if (!SECRET) return false;
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    if (SECRET && !isAuthorized(req)) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }
    return sendJson(res, 200, { ok: true, worker: "nexus-piscine-runner-worker" });
  }

  if (req.method === "POST" && req.url === "/execute") {
    if (!isAuthorized(req)) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err instanceof Error ? err.message : "Bad request" });
    }

    const { language, exerciseSlug, mode = "submit", files = {}, sourceCode = "", mainCode = "" } = body || {};
    if (!(language in ALLOWED_IMAGES) || !SAFE_SLUG_RE.test(String(exerciseSlug || ""))) {
      return sendJson(res, 400, { error: "Unsupported language or invalid exercise slug." });
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-worker-"));
    const containerName = `nexus-wk-${crypto.randomUUID().slice(0, 20)}`;
    const startedAt = new Date().toISOString();
    const startMs = Date.now();

    try {
      const writeEntries = { ...(files || {}) };
      if (Object.keys(writeEntries).length === 0 && sourceCode) {
        writeEntries[`${exerciseSlug}.java`] = sourceCode;
      }
      if (mainCode && !writeEntries["ExerciseRunner.java"]) {
        writeEntries["ExerciseRunner.java"] = mainCode;
      }

      for (const [rawRel, content] of Object.entries(writeEntries)) {
        const rel = String(rawRel).replace(/^\/+/, "");
        if (!SAFE_REL_RE.test(rel) || rel.includes("..") || typeof content !== "string") {
          return sendJson(res, 400, { error: "Invalid file entry." });
        }
        if (language === "java") {
          const isRunner = rel.toLowerCase() === "exerciserunner.java";
          if (!isRunner) {
            const dst = path.join(workDir, exerciseSlug, rel);
            await fs.mkdir(path.dirname(dst), { recursive: true, mode: 0o755 });
            await fs.writeFile(dst, content, { encoding: "utf8", mode: 0o644 });
          }
          if (mode === "run") {
            const runDst = path.join(workDir, rel);
            await fs.mkdir(path.dirname(runDst), { recursive: true, mode: 0o755 });
            await fs.writeFile(runDst, content, { encoding: "utf8", mode: 0o644 });
          }
        }
      }

      const image = ALLOWED_IMAGES[language];
      const args = [
        "run", "--rm", "--init", "--name", containerName,
        "--network=none", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges", "--user", "1000:1000",
        "--cpus", "1.0", "--memory", "1024m", "--memory-swap", "1024m", "--pids-limit", "128",
        "--workdir", "/jail",
        "--tmpfs", "/jail:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000",
        "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=128m,uid=1000,gid=1000",
        "--mount", `type=bind,src=${workDir},dst=/jail/student,readonly`,
        "--env", `EXERCISE=${exerciseSlug}`,
        "--env", "HOME=/jail",
        "--env", "JAVA_HOME=/opt/java/openjdk",
        "--env", "MAVEN_HOME=/usr/share/maven",
        "--env", "MAVEN_CONFIG=/jail/.m2",
      ];
      if (mode === "run") {
        args.push("--env", "CODE_EDITOR_RUN_ONLY=true");
      }
      args.push(image);

      const raw = await new Promise((resolve) => {
        const child = spawn("docker", args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
        const out = [];
        const err = [];
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, 60_000);
        child.stdout.on("data", (c) => out.push(c));
        child.stderr.on("data", (c) => err.push(c));
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({
            exitCode: code,
            timedOut,
            stdout: Buffer.concat(out).toString("utf8").slice(0, 128 * 1024),
            stderr: Buffer.concat(err).toString("utf8").slice(0, 128 * 1024),
          });
        });
      });

      const finishedAt = new Date().toISOString();
      const status = raw.timedOut ? "Timeout" : raw.exitCode === 0 ? "Passed" : "Failed";
      return sendJson(res, 200, {
        jobId: containerName,
        status,
        mode,
        runtimeMode: "remote-worker",
        language,
        exerciseSlug,
        targetFile: `${exerciseSlug}.java`,
        dockerImage: image,
        durationMs: Date.now() - startMs,
        queuePosition: null,
        summary: { total: 1, passed: status === "Passed" ? 1 : 0, failed: status === "Failed" ? 1 : 0, ignored: 0 },
        tests: [],
        compilationError: null,
        runtimeError: status === "Failed" ? raw.stderr || raw.stdout : null,
        stdout: raw.stdout,
        stderr: raw.stderr,
        internalMessage: null,
        createdAt: startedAt,
        startedAt,
        finishedAt,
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
      });
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  sendJson(res, 404, { error: "Not Found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[runner-worker] Listening on 0.0.0.0:${PORT}`);
});
