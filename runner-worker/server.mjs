import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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
const SAFE_FQCN_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

const JAVA_DIRECT_RUN_SCRIPT = `set -eu
MAIN_CLASS="$1"
shift
WORK_DIR="\${NEXUS_RUN_DIR:-/jail}"
STUDENT_DIR="\${NEXUS_STUDENT_DIR:-$WORK_DIR/student}"
OUT_DIR="$WORK_DIR/out"
TMP_DIR="$WORK_DIR/.tmp"
mkdir -p "$OUT_DIR" "$TMP_DIR"
find "$STUDENT_DIR" -maxdepth 6 -type f -name '*.java' | sort > "$WORK_DIR/.sources"
if [ ! -s "$WORK_DIR/.sources" ]; then
  echo "No .java source files found in workspace." >&2
  exit 1
fi
javac -encoding UTF-8 -d "$OUT_DIR" @"$WORK_DIR/.sources"
exec java -XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m "-Djava.io.tmpdir=$TMP_DIR" -cp "$OUT_DIR" "$MAIN_CLASS" "$@" < /dev/null
`;

const JAVA_FAST_TEST_SCRIPT = `set -eu
EXERCISE="\${1:-\${EXERCISE:-}}"
HARNESS_DIR="\${2:-\${NEXUS_HARNESS_DIR:-/tmp/nexus-harness}}"
WORK_DIR="\${NEXUS_RUN_DIR:-/jail}"
STUDENT_DIR="\${NEXUS_STUDENT_DIR:-$WORK_DIR/student}"
OUT_DIR="$WORK_DIR/out"
TMP_DIR="$WORK_DIR/.tmp"
TEST_DIR="/app/tests/\${EXERCISE}_test"

if [ -z "$EXERCISE" ] || [ ! -d "$TEST_DIR" ]; then
  echo "cp: cannot stat '/app/tests/\${EXERCISE}_test/*': No such file or directory" >&2
  exit 1
fi

mkdir -p "$OUT_DIR" "$TMP_DIR"

if [ -s /tmp/nexus-jars.cp ]; then
  JARS_CP="$(cat /tmp/nexus-jars.cp)"
else
  JARS_CP="$(find /app/tests_utility -type f -name '*.jar' | grep -E 'junit|assertj|opentest4j|apiguardian|byte-buddy' | sort | tr '\\n' ':' || true)"
  JARS_CP="\${JARS_CP%:}"
  if [ -n "$JARS_CP" ]; then
    printf "%s" "$JARS_CP" > /tmp/nexus-jars.cp 2>/dev/null || true
  fi
fi

if [ ! -f "$HARNESS_DIR/TestRunnerMain.class" ]; then
  if mkdir -p "$HARNESS_DIR" 2>/dev/null && touch "$HARNESS_DIR/.wtest" 2>/dev/null; then
    rm -f "$HARNESS_DIR/.wtest"
    TARGET_HARNESS="$HARNESS_DIR"
  else
    TARGET_HARNESS="$WORK_DIR/harness"
    mkdir -p "$TARGET_HARNESS"
  fi
  if [ ! -f "$TARGET_HARNESS/TestRunnerMain.class" ]; then
    HARNESS_SRCS="/app/tests/TestRunnerMain.java"
    if [ -f /app/tests/StopAfterFailureExtension.java ]; then
      HARNESS_SRCS="$HARNESS_SRCS /app/tests/StopAfterFailureExtension.java"
    fi
    javac -encoding UTF-8 -d "$TARGET_HARNESS" \${JARS_CP:+-cp "$JARS_CP"} $HARNESS_SRCS
  fi
  HARNESS_DIR="$TARGET_HARNESS"
fi

SRC_TARGET="$STUDENT_DIR/$EXERCISE"
if [ ! -d "$SRC_TARGET" ]; then
  SRC_TARGET="$STUDENT_DIR"
fi

find "$SRC_TARGET" -maxdepth 6 -type f -name '*.java' | sort > "$WORK_DIR/.sources"
if [ ! -s "$WORK_DIR/.sources" ]; then
  echo "No .java source files found for $EXERCISE." >&2
  exit 1
fi
find "$TEST_DIR" -maxdepth 4 -type f -name '*.java' | sort >> "$WORK_DIR/.sources"

CP="$OUT_DIR:$HARNESS_DIR"
if [ -n "$JARS_CP" ]; then
  CP="$CP:$JARS_CP"
fi

javac -encoding UTF-8 -d "$OUT_DIR" -cp "$CP" @"$WORK_DIR/.sources"

EXIT_STATUS="142"
printf "%s" "$EXIT_STATUS" > "$WORK_DIR/.exit"
cd "$WORK_DIR"
set +e
EXERCISE="$EXERCISE" java -XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m "-Djava.io.tmpdir=$TMP_DIR" -cp "$CP" TestRunnerMain --select-class "\${EXERCISE}Test" < /dev/null
RC=$?
set -e
[ "$RC" -eq "$EXIT_STATUS" ] && exit 0
exit 1
`;

function resolveDockerEnvironment() {
  const explicit = (process.env.DOCKER_HOST || "").trim();
  if (explicit) {
    return {
      isRootless: explicit.includes("/run/user/") || explicit.includes("rootless"),
      env: { ...process.env, DOCKER_HOST: explicit },
    };
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  const candidates = [];
  if (uid !== null && uid > 0) {
    candidates.push({ sock: `/run/user/${uid}/docker.sock`, rootless: true });
  }
  candidates.push({ sock: "/var/run/docker.sock", rootless: false });

  for (const c of candidates) {
    if (fsSync.existsSync(c.sock)) {
      return {
        isRootless: c.rootless,
        env: { ...process.env, DOCKER_HOST: `unix://${c.sock}` },
      };
    }
  }
  return {
    isRootless: uid !== null && uid > 0,
    env: { ...process.env },
  };
}

let cachedSelinux = null;
async function isSelinuxActive() {
  if (cachedSelinux !== null) return cachedSelinux;
  try {
    const { stdout } = await execFileAsync("getenforce", [], { shell: false, timeout: 1500 });
    const mode = stdout.trim().toLowerCase();
    cachedSelinux = mode === "enforcing" || mode === "permissive";
  } catch {
    cachedSelinux = false;
  }
  return cachedSelinux;
}

function detectJavaMainClass(entries) {
  for (const [relPath, content] of entries) {
    if (!relPath.toLowerCase().endsWith(".java")) continue;
    const stripped = content
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\/\/[^\n]*/g, " ")
      .replace(/"(?:\\.|[^"\\])*"/g, '""');
    if (!/\b(?:public\s+static|static\s+public)\s+void\s+main\s*\(/.test(stripped)) continue;
    const pkgMatch = stripped.match(/\bpackage\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*;/);
    const clsMatch = stripped.match(/\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    const base = path.posix.basename(relPath).replace(/\.java$/i, "");
    const cls = clsMatch?.[1] || base;
    const fqcn = pkgMatch ? `${pkgMatch[1]}.${cls}` : cls;
    if (SAFE_FQCN_RE.test(fqcn)) return fqcn;
  }
  return "ExerciseRunner";
}

function parseWorkerJavaOutcome(raw, mode) {
  if (raw.timedOut) {
    return {
      status: "Timeout",
      summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
      tests: [],
      compilationError: null,
      runtimeError: "Execution exceeded the maximum allowed time limit and was terminated.",
    };
  }
  const combined = [raw.stdout, raw.stderr].filter(Boolean).join("\n").trim();
  if (raw.exitCode === 0) {
    return {
      status: "Passed",
      summary: { total: 1, passed: 1, failed: 0, ignored: 0 },
      tests: mode === "submit" ? [{ name: "Official JUnit test suite", status: "passed" }] : [],
      compilationError: null,
      runtimeError: null,
    };
  }
  const isCompile =
    /COMPILATION ERROR|maven-compiler-plugin|Compilation failure|\.java:\[\d+,\d+\]|\.java:\d+:\s*error:|cannot find symbol/i.test(
      combined
    );
  if (isCompile) {
    return {
      status: "Compilation Error",
      summary: { total: 0, passed: 0, failed: 0, ignored: 0 },
      tests: [],
      compilationError: combined || "Compilation failed.",
      runtimeError: null,
    };
  }
  return {
    status: "Failed",
    summary: { total: 1, passed: 0, failed: 1, ignored: 0 },
    tests: [],
    compilationError: null,
    runtimeError: combined || `Execution failed with exit code ${raw.exitCode ?? "unknown"}.`,
  };
}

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

    const { language, exerciseSlug, mode = "submit", files = {}, sourceCode = "", mainCode = "", runArgs = [] } = body || {};
    if (!(language in ALLOWED_IMAGES) || !SAFE_SLUG_RE.test(String(exerciseSlug || ""))) {
      return sendJson(res, 400, { error: "Unsupported language or invalid exercise slug." });
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "nexus-worker-"));
    const containerName = `nexus-wk-${crypto.randomUUID().slice(0, 20)}`;
    const startedAt = new Date().toISOString();
    const startMs = Date.now();
    const dockerEnv = resolveDockerEnvironment();
    const selinux = await isSelinuxActive();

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
          if (mode === "run") {
            const runDst = path.join(workDir, rel);
            await fs.mkdir(path.dirname(runDst), { recursive: true, mode: 0o755 });
            await fs.writeFile(runDst, content, { encoding: "utf8", mode: 0o644 });
          } else if (!isRunner) {
            const dst = path.join(workDir, exerciseSlug, rel);
            await fs.mkdir(path.dirname(dst), { recursive: true, mode: 0o755 });
            await fs.writeFile(dst, content, { encoding: "utf8", mode: 0o644 });
          }
        }
      }

      const image = ALLOWED_IMAGES[language];
      const timeoutMs = Math.max(3000, Number(process.env.RUNNER_JAVA_TIMEOUT_MS || 15_000) || 15_000);
      let pullNever = false;
      try {
        await execFileAsync("docker", ["image", "inspect", image], {
          shell: false,
          timeout: 1500,
          env: dockerEnv.env,
        });
        pullNever = true;
      } catch {
        pullNever = false;
      }

      const uidOpt = dockerEnv.isRootless ? "" : ",uid=1000,gid=1000";
      const safeRunArgs = Array.isArray(runArgs) ? runArgs.map(String).slice(0, 16) : [];
      const args = [
        "run", "--rm", "--init",
        ...(pullNever ? ["--pull=never"] : []),
        "--name", containerName,
        "--network=none", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        ...(dockerEnv.isRootless ? [] : ["--user", "1000:1000"]),
        "--cpus", "1.0", "--memory", "1024m", "--memory-swap", "1024m", "--pids-limit", "128",
        "--workdir", "/jail",
        "--tmpfs", `/jail:rw,exec,nosuid,nodev,size=512m${uidOpt}`,
        "--tmpfs", `/tmp:rw,noexec,nosuid,nodev,size=128m${uidOpt}`,
        "-v", `${workDir}:/jail/student:${selinux ? "ro,Z" : "ro"}`,
        "--env", `EXERCISE=${exerciseSlug}`,
        "--env", "HOME=/jail",
        "--env", "JAVA_HOME=/opt/java/openjdk",
        "--env", "MAVEN_HOME=/usr/share/maven",
        "--env", "MAVEN_CONFIG=/jail/.m2",
        "--env", "JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/jail/.tmp",
      ];

      if (language === "java" && mode === "run") {
        const mainClass = detectJavaMainClass(Object.entries(writeEntries));
        args.push(
          "--entrypoint", "/bin/sh",
          image, "-c", JAVA_DIRECT_RUN_SCRIPT, "nexus-java-run", mainClass, ...safeRunArgs
        );
      } else if (language === "java" && mode === "submit") {
        args.push(
          "--entrypoint", "/bin/sh",
          image, "-c", JAVA_FAST_TEST_SCRIPT, "nexus-java-test", exerciseSlug, "/tmp/nexus-harness"
        );
      } else {
        args.push(image);
      }

      const raw = await new Promise((resolve) => {
        const child = spawn("docker", args, {
          shell: false,
          env: dockerEnv.env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const out = [];
        const err = [];
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, timeoutMs);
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
      const parsed = parseWorkerJavaOutcome(raw, mode);
      return sendJson(res, 200, {
        jobId: containerName,
        status: parsed.status,
        mode,
        runtimeMode: "remote-worker",
        language,
        exerciseSlug,
        targetFile: `${exerciseSlug}.java`,
        dockerImage: image,
        durationMs: Date.now() - startMs,
        queuePosition: null,
        summary: parsed.summary,
        tests: parsed.tests,
        compilationError: parsed.compilationError,
        runtimeError: parsed.runtimeError,
        stdout: raw.stdout,
        stderr: raw.stderr,
        internalMessage: null,
        createdAt: startedAt,
        startedAt,
        finishedAt,
        securityProfile: {
          networkDisabled: true,
          readOnlyRootfs: true,
          nonRootUser: dockerEnv.isRootless ? "rootless" : "1000:1000",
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
