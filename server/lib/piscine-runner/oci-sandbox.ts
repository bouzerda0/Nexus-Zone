import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  JAVA_DIRECT_RUN_SCRIPT,
  JAVA_FAST_TEST_SCRIPT,
  validateJavaMainClass,
} from "./java-runner-utils.js";
import type { LanguageRuntimeSpec, RawProcessResult } from "./types.js";

const execFileAsync = promisify(execFile);

const MAX_STREAM_BYTES = 128 * 1024;
const SAFE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_ENV_PAIR_RE = /^[A-Z0-9_]+=[a-zA-Z0-9._/:,= -]{1,512}$/;
const SAFE_MOUNT_ENTRY_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_MOUNT_FLAGS_RE = /^[a-z0-9,=_-]+$/;

export const OCI_CACHE_ROOT = path.join(os.tmpdir(), "nexus-oci-cache");
const OCI_SANDBOX_PARENT = path.join(os.tmpdir(), "nexus-oci-sandboxes");

export interface OciSandboxAvailability {
  available: boolean;
  reason: string | null;
  errorCode?: string | null;
  missingBinary?: boolean;
  blockedByKernel?: boolean;
}

export function isUnshareFailureMessage(message?: string | null): boolean {
  if (!message) return false;
  return /\bunshare\b|ENOENT|EPERM|EINVAL|Operation not permitted|Invalid argument|mount\s+--bind/i.test(
    message
  );
}

const rootfsPullLocks = new Map<string, Promise<string>>();
const javaHarnessLocks = new Map<string, Promise<{ harnessDir: string } | null>>();
let cachedUnshareBinary: string | null | undefined;

/**
 * Resolves the `unshare` executable without ever spawning a missing binary.
 * Serverless hosts (Vercel) do not ship util-linux `unshare`, so callers must
 * check this first and forward the submission to the remote runner instead.
 */
export function resolveUnshareBinary(): string | null {
  if (cachedUnshareBinary !== undefined) {
    return cachedUnshareBinary;
  }
  const pathEntries = (
    process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  ).split(path.delimiter);
  const candidates = [
    process.env.UNSHARE_BIN,
    ...pathEntries.map((entry) => (entry ? path.join(entry, "unshare") : "")),
    "/usr/bin/unshare",
    "/bin/unshare",
    "/usr/sbin/unshare",
    "/sbin/unshare",
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    try {
      fsSync.accessSync(candidate, fsSync.constants.X_OK);
      cachedUnshareBinary = candidate;
      return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  cachedUnshareBinary = null;
  return null;
}

/**
 * Static, zero-interpolation sandbox setup script executed inside an isolated
 * Linux namespace (`unshare --pid --fork --net --mount --ipc --uts`).
 * All dynamic parameters arrive exclusively via validated environment variables
 * and positional arguments (`"$@"`).
 */
const STATIC_SANDBOX_SCRIPT = `set -eu
IMAGE_ROOT="$NEXUS_IMAGE_ROOT"
SANDBOX_ROOT="$NEXUS_SANDBOX_ROOT"
WORKSPACE_DIR="$NEXUS_WORKSPACE_DIR"

mkdir -p "$SANDBOX_ROOT"

for entry in $NEXUS_BIND_DIRS; do
  SRC="$IMAGE_ROOT/$entry"
  DST="$SANDBOX_ROOT/$entry"
  if [ -d "$SRC" ]; then
    mkdir -p "$DST"
    mount --bind "$SRC" "$DST"
    mount -o remount,ro,bind "$DST"
  elif [ -f "$SRC" ]; then
    mkdir -p "$(dirname "$DST")"
    : > "$DST"
    mount --bind "$SRC" "$DST"
    mount -o remount,ro,bind "$DST"
  fi
done

if [ -n "\${NEXUS_HARNESS_DIR:-}" ] && [ -d "$NEXUS_HARNESS_DIR" ]; then
  mkdir -p "$SANDBOX_ROOT/nexus-harness"
  mount --bind "$NEXUS_HARNESS_DIR" "$SANDBOX_ROOT/nexus-harness"
  mount -o remount,ro,bind "$SANDBOX_ROOT/nexus-harness"
fi

mkdir -p "$SANDBOX_ROOT/tmp"
mount -t tmpfs -o "$NEXUS_TMP_FLAGS" tmpfs "$SANDBOX_ROOT/tmp"
chmod 1777 "$SANDBOX_ROOT/tmp"

mkdir -p "$SANDBOX_ROOT/jail"
mount -t tmpfs -o "$NEXUS_JAIL_FLAGS" tmpfs "$SANDBOX_ROOT/jail"
chmod 0777 "$SANDBOX_ROOT/jail"

mkdir -p "$SANDBOX_ROOT/jail/student"
mount --bind "$WORKSPACE_DIR" "$SANDBOX_ROOT/jail/student"
mount -o remount,ro,bind "$SANDBOX_ROOT/jail/student"

mkdir -p "$SANDBOX_ROOT/jail/.gotmp" "$SANDBOX_ROOT/jail/.tmp"
chmod 1777 "$SANDBOX_ROOT/jail/.gotmp" "$SANDBOX_ROOT/jail/.tmp"

mkdir -p "$SANDBOX_ROOT/proc"
mount -t proc proc "$SANDBOX_ROOT/proc"

mkdir -p "$SANDBOX_ROOT/dev"
chmod 0755 "$SANDBOX_ROOT/dev"
for devnode in null zero urandom; do
  if [ -e "/dev/$devnode" ]; then
    : > "$SANDBOX_ROOT/dev/$devnode"
    mount --bind "/dev/$devnode" "$SANDBOX_ROOT/dev/$devnode"
  fi
done
ln -sfn /proc/self/fd "$SANDBOX_ROOT/dev/fd"

ulimit -t "$NEXUS_CPU_LIMIT_S"
ulimit -f 131072

exec /usr/sbin/chroot --userspec=65534:65534 "$SANDBOX_ROOT" /usr/bin/env -i "$@"
`;

export async function probeOciSandbox(): Promise<OciSandboxAvailability> {
  if (process.platform !== "linux") {
    return {
      available: false,
      reason: "Isolated OCI namespace sandbox requires a Linux host.",
      errorCode: "UNSUPPORTED_PLATFORM",
      missingBinary: false,
      blockedByKernel: false,
    };
  }

  try {
    const unshareBin = resolveUnshareBinary();
    if (!unshareBin) {
      return {
        available: false,
        reason: "Isolated container sandbox is unavailable on this host: spawn unshare ENOENT",
        errorCode: "ENOENT",
        missingBinary: true,
        blockedByKernel: false,
      };
    }
    await execFileAsync(
      unshareBin,
      ["--pid", "--fork", "--net", "--mount", "/bin/true"],
      { shell: false, timeout: 3000 }
    );
    await fs.access("/usr/sbin/chroot", fsSync.constants.X_OK);
    return {
      available: true,
      reason: null,
      errorCode: null,
      missingBinary: false,
      blockedByKernel: false,
    };
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    const detail = (e?.stderr || e?.message || "unshare namespace probe failed")
      .split("\n")[0]
      .trim();
    const errorCode =
      typeof e?.code === "string"
        ? e.code
        : /Operation not permitted/i.test(detail)
          ? "EPERM"
          : /Invalid argument/i.test(detail)
            ? "EINVAL"
            : null;
    const missingBinary = errorCode === "ENOENT" || /\bENOENT\b/.test(detail);
    const blockedByKernel =
      errorCode === "EPERM" ||
      errorCode === "EINVAL" ||
      errorCode === "EACCES" ||
      /Operation not permitted|Invalid argument|user namespace/i.test(detail);
    return {
      available: false,
      reason: `Isolated container sandbox is unavailable on this host: ${detail}`,
      errorCode,
      missingBinary,
      blockedByKernel,
    };
  }
}

interface OciManifestDescriptor {
  mediaType?: string;
  digest: string;
  platform?: {
    os?: string;
    architecture?: string;
  };
}

interface OciManifest {
  manifests?: OciManifestDescriptor[];
  layers?: Array<{ digest: string; mediaType?: string }>;
}

async function fetchGhcrToken(repo: string): Promise<string> {
  const url = `https://ghcr.io/token?service=ghcr.io&scope=repository:01-edu/${encodeURIComponent(repo)}:pull`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`GHCR token request failed (${res.status}) for ${repo}`);
  }
  const data = (await res.json()) as { token?: string };
  if (!data.token) {
    throw new Error(`GHCR token response missing token for ${repo}`);
  }
  return data.token;
}

async function fetchGhcrJson<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: [
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.docker.distribution.manifest.v2+json",
      ].join(", "),
    },
  });
  if (!res.ok) {
    throw new Error(`GHCR manifest request failed (${res.status}) at ${url}`);
  }
  return (await res.json()) as T;
}

async function applyOciWhiteoutsFromTar(tarPath: string, rootfsDir: string): Promise<void> {
  const { stdout } = await execFileAsync("tar", ["-tzf", tarPath], {
    shell: false,
    maxBuffer: 32 * 1024 * 1024,
  });

  const entries = stdout.split("\n").filter(Boolean);
  for (const rawEntry of entries) {
    const entry = rawEntry.replace(/^\.\//, "").replace(/\/$/, "");
    if (!entry) continue;
    const base = path.posix.basename(entry);
    const parent = path.posix.dirname(entry);

    if (base === ".wh..wh..opq") {
      const targetDir = path.resolve(rootfsDir, parent === "." ? "" : parent);
      if (!targetDir.startsWith(rootfsDir + path.sep) && targetDir !== rootfsDir) continue;
      const children = await fs.readdir(targetDir).catch(() => [] as string[]);
      for (const child of children) {
        await fs.rm(path.join(targetDir, child), { recursive: true, force: true });
      }
    } else if (base.startsWith(".wh.")) {
      const realName = base.slice(4);
      if (!realName || realName.includes("..")) continue;
      const targetPath = path.resolve(rootfsDir, parent === "." ? realName : path.posix.join(parent, realName));
      if (!targetPath.startsWith(rootfsDir + path.sep)) continue;
      await fs.rm(targetPath, { recursive: true, force: true });
    }
  }
}

async function pullAndExtractOciImage(runtime: LanguageRuntimeSpec): Promise<string> {
  const langDir = path.join(OCI_CACHE_ROOT, runtime.language);
  const rootfsDir = path.join(langDir, "rootfs");
  const readyMarker = path.join(langDir, ".ready");

  try {
    await fs.access(readyMarker);
    await fs.access(rootfsDir);
    return rootfsDir;
  } catch {
    // Needs initial pull
  }

  const stagingDir = path.join(OCI_CACHE_ROOT, `${runtime.language}.staging-${crypto.randomUUID()}`);
  const stagingRootfs = path.join(stagingDir, "rootfs");
  const layersDir = path.join(stagingDir, "layers");

  await fs.mkdir(stagingRootfs, { recursive: true, mode: 0o755 });
  await fs.mkdir(layersDir, { recursive: true, mode: 0o755 });

  try {
    const token = await fetchGhcrToken(runtime.ociRepo);
    const targetArch = process.arch === "arm64" ? "arm64" : "amd64";
    const baseManifestUrl = `https://ghcr.io/v2/01-edu/${runtime.ociRepo}/manifests/latest`;

    let manifest = await fetchGhcrJson<OciManifest>(baseManifestUrl, token);
    if (manifest.manifests && manifest.manifests.length > 0) {
      const chosen =
        manifest.manifests.find(
          (m) => m.platform?.os === "linux" && m.platform?.architecture === targetArch
        ) || manifest.manifests[0];
      manifest = await fetchGhcrJson<OciManifest>(
        `https://ghcr.io/v2/01-edu/${runtime.ociRepo}/manifests/${chosen.digest}`,
        token
      );
    }

    const layers = manifest.layers || [];
    if (layers.length === 0) {
      throw new Error(`No OCI layers found for ${runtime.dockerImage}`);
    }

    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      const tarPath = path.join(layersDir, `layer-${i}.tar.gz`);
      const blobRes = await fetch(
        `https://ghcr.io/v2/01-edu/${runtime.ociRepo}/blobs/${layer.digest}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!blobRes.ok) {
        throw new Error(`Failed downloading layer ${i} (${blobRes.status}) for ${runtime.dockerImage}`);
      }
      const buf = Buffer.from(await blobRes.arrayBuffer());
      await fs.writeFile(tarPath, buf);

      await applyOciWhiteoutsFromTar(tarPath, stagingRootfs);
      await execFileAsync(
        "tar",
        [
          "-xzf",
          tarPath,
          "-C",
          stagingRootfs,
          "--no-same-owner",
          "--exclude=.wh.*",
          "--exclude=*/.wh.*",
        ],
        { shell: false, maxBuffer: 16 * 1024 * 1024 }
      );
      await fs.rm(tarPath, { force: true });
    }

    await fs.rm(langDir, { recursive: true, force: true });
    await fs.mkdir(langDir, { recursive: true, mode: 0o755 });
    await fs.rename(stagingRootfs, rootfsDir);
    await fs.writeFile(readyMarker, `${runtime.dockerImage}\n`, "utf8");
    return rootfsDir;
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function ensureOciRootfs(runtime: LanguageRuntimeSpec): Promise<string> {
  const readyMarker = path.join(OCI_CACHE_ROOT, runtime.language, ".ready");
  const rootfsDir = path.join(OCI_CACHE_ROOT, runtime.language, "rootfs");
  try {
    await fs.access(readyMarker);
    await fs.access(rootfsDir);
    return rootfsDir;
  } catch {
    // Fall through to synchronized pull
  }

  const existing = rootfsPullLocks.get(runtime.language);
  if (existing) {
    return existing;
  }

  const pullPromise = pullAndExtractOciImage(runtime).finally(() => {
    rootfsPullLocks.delete(runtime.language);
  });
  rootfsPullLocks.set(runtime.language, pullPromise);
  return pullPromise;
}

const JAVA_RUNTIME_JAR_FILTER = /junit|assertj|opentest4j|apiguardian|byte-buddy/;

async function collectMatchingJars(
  dir: string,
  imageRoot: string,
  out: string[] = []
): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectMatchingJars(full, imageRoot, out);
    } else if (entry.isFile() && entry.name.endsWith(".jar") && JAVA_RUNTIME_JAR_FILTER.test(entry.name)) {
      const rel = path.relative(imageRoot, full).split(path.sep).join("/");
      out.push(`/${rel}`);
    }
  }
  return out;
}

async function buildJavaTestHarness(
  imageRoot: string,
  runtime: LanguageRuntimeSpec
): Promise<{ harnessDir: string } | null> {
  const harnessDir = path.join(path.dirname(imageRoot), "harness");
  const readyFile = path.join(harnessDir, ".ready");
  const runnerClass = path.join(harnessDir, "TestRunnerMain.class");
  const jarsCpFile = path.join(harnessDir, "jars.cp");

  try {
    await Promise.all([fs.access(readyFile), fs.access(runnerClass), fs.access(jarsCpFile)]);
    return { harnessDir };
  } catch {
    // Needs one-time compilation
  }

  const runnerSrc = path.join(imageRoot, "app", "tests", "TestRunnerMain.java");
  const stopSrc = path.join(imageRoot, "app", "tests", "StopAfterFailureExtension.java");
  try {
    await fs.access(runnerSrc);
  } catch {
    return null;
  }

  const hasStopExt = await fs
    .access(stopSrc)
    .then(() => true)
    .catch(() => false);

  const jars = await collectMatchingJars(
    path.join(imageRoot, "app", "tests_utility"),
    imageRoot
  );
  jars.sort();
  const jarsCp = jars.join(":");

  const stagingDir = path.join(
    path.dirname(imageRoot),
    `harness.staging-${crypto.randomUUID()}`
  );
  const emptyWorkspace = path.join(stagingDir, "empty-ws");
  const sandboxRoot = path.join(OCI_SANDBOX_PARENT, `harness-${crypto.randomUUID()}`);

  await fs.mkdir(emptyWorkspace, { recursive: true, mode: 0o755 });
  await fs.mkdir(OCI_SANDBOX_PARENT, { recursive: true, mode: 0o755 });
  await fs.mkdir(sandboxRoot, { recursive: true, mode: 0o755 });

  try {
    const bindDirs = runtime.ociBindDirs.filter((entry) => SAFE_MOUNT_ENTRY_RE.test(entry));
    const srcs = [
      "/app/tests/TestRunnerMain.java",
      ...(hasStopExt ? ["/app/tests/StopAfterFailureExtension.java"] : []),
    ];

    const tarBytes = await new Promise<Buffer>((resolve, reject) => {
      const args = [
        "--pid",
        "--fork",
        "--net",
        "--mount",
        "--ipc",
        "--uts",
        "sh",
        "-e",
        "-c",
        STATIC_SANDBOX_SCRIPT,
        "nexus-harness-build",
        `PATH=${runtime.ociPath}`,
        "JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/jail/.tmp",
        "/bin/sh",
        "-c",
        'set -eu; mkdir -p /jail/out /jail/.tmp; JARS="$1"; shift; javac -encoding UTF-8 -d /jail/out ${JARS:+-cp "$JARS"} "$@"; exec tar -C /jail/out -cf - .',
        "_",
        jarsCp,
        ...srcs,
      ];

      const unshareBin = resolveUnshareBinary();
      if (!unshareBin) {
        throw new Error("spawn unshare ENOENT");
      }

      const child = spawn(unshareBin, args, {
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          NEXUS_IMAGE_ROOT: imageRoot,
          NEXUS_SANDBOX_ROOT: sandboxRoot,
          NEXUS_WORKSPACE_DIR: emptyWorkspace,
          NEXUS_BIND_DIRS: bindDirs.join(" "),
          NEXUS_JAIL_FLAGS: "rw,exec,nosuid,nodev,size=256m",
          NEXUS_TMP_FLAGS: "rw,noexec,nosuid,nodev,size=64m",
          NEXUS_CPU_LIMIT_S: "15",
        },
      });

      const out: Buffer[] = [];
      const err: Buffer[] = [];
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("Timed out pre-compiling Java test harness"));
      }, 15_000);

      child.stdout?.on("data", (c: Buffer) => out.push(c));
      child.stderr?.on("data", (c: Buffer) => err.push(c));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(
            new Error(
              `Harness build failed (${code}): ${Buffer.concat(err).toString("utf8")}`
            )
          );
          return;
        }
        resolve(Buffer.concat(out));
      });
    });

    const extractedDir = path.join(stagingDir, "out");
    await fs.mkdir(extractedDir, { recursive: true, mode: 0o755 });
    await new Promise<void>((resolve, reject) => {
      const tarProc = spawn("tar", ["-xf", "-", "-C", extractedDir], {
        shell: false,
        stdio: ["pipe", "ignore", "pipe"],
      });
      const errChunks: Buffer[] = [];
      tarProc.stderr?.on("data", (c: Buffer) => errChunks.push(c));
      tarProc.on("error", reject);
      tarProc.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(Buffer.concat(errChunks).toString("utf8") || "tar extract failed"));
      });
      tarProc.stdin?.end(tarBytes);
    });

    await fs.writeFile(path.join(extractedDir, "jars.cp"), jarsCp, "utf8");
    await fs.writeFile(path.join(extractedDir, ".ready"), "v1\n", "utf8");
    await fs.rm(harnessDir, { recursive: true, force: true });
    await fs.rename(extractedDir, harnessDir);
    return { harnessDir };
  } catch (err) {
    console.warn("[oci-sandbox] Failed building Java harness cache, falling back:", err);
    return null;
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function ensureJavaTestHarness(
  imageRoot: string,
  runtime: LanguageRuntimeSpec
): Promise<{ harnessDir: string } | null> {
  const harnessDir = path.join(path.dirname(imageRoot), "harness");
  try {
    await Promise.all([
      fs.access(path.join(harnessDir, ".ready")),
      fs.access(path.join(harnessDir, "TestRunnerMain.class")),
      fs.access(path.join(harnessDir, "jars.cp")),
    ]);
    return { harnessDir };
  } catch {
    // Compile once
  }

  const existing = javaHarnessLocks.get(imageRoot);
  if (existing) return existing;

  const p = buildJavaTestHarness(imageRoot, runtime).finally(() => {
    javaHarnessLocks.delete(imageRoot);
  });
  javaHarnessLocks.set(imageRoot, p);
  return p;
}

function appendCapped(
  chunks: Buffer[],
  currentBytes: { value: number },
  truncated: { value: boolean },
  chunk: Buffer
) {
  if (currentBytes.value >= MAX_STREAM_BYTES) {
    truncated.value = true;
    return;
  }
  const remaining = MAX_STREAM_BYTES - currentBytes.value;
  if (chunk.length > remaining) {
    chunks.push(chunk.subarray(0, remaining));
    currentBytes.value += remaining;
    truncated.value = true;
  } else {
    chunks.push(chunk);
    currentBytes.value += chunk.length;
  }
}

function buildValidatedSandboxEnvPairs(params: {
  runtime: LanguageRuntimeSpec;
  exerciseSlug: string;
  targetFile: string;
  mode?: "run" | "submit";
  hasMainFile?: boolean;
  allowedFunctions?: string[];
}): string[] {
  const {
    runtime,
    exerciseSlug,
    targetFile,
    mode = "submit",
    hasMainFile = false,
    allowedFunctions,
  } = params;
  if (!SAFE_SLUG_RE.test(exerciseSlug)) {
    throw new Error("Invalid exercise identifier for sandbox execution.");
  }

  const pairs: string[] = [
    `PATH=${runtime.ociPath}`,
    `EXERCISE=${exerciseSlug}`,
  ];

  for (const [k, v] of Object.entries(runtime.env)) {
    const pair = `${k}=${v}`;
    if (SAFE_ENV_PAIR_RE.test(pair)) {
      pairs.push(pair);
    }
  }

  if (runtime.language === "java") {
    pairs.push("JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=/jail/.tmp");
  }

  if (mode === "run") {
    pairs.push("CODE_EDITOR_RUN_ONLY=true");
    if (runtime.language === "go" && (hasMainFile || targetFile.endsWith("/main.go"))) {
      pairs.push(`EDITOR_FILES=${exerciseSlug}/main.go`);
    }
  }

  if (runtime.language === "go") {
    const filePair = `FILE=${targetFile}`;
    if (SAFE_ENV_PAIR_RE.test(filePair)) {
      pairs.push(filePair);
    }
    if (allowedFunctions && allowedFunctions.length > 0) {
      const sanitized = allowedFunctions
        .map((fn) => fn.trim())
        .filter((fn) => /^[a-zA-Z0-9_.*-]+$/.test(fn))
        .slice(0, 32)
        .join(" ");
      if (sanitized) {
        const allowedPair = `ALLOWED_FUNCTIONS=${sanitized}`;
        if (SAFE_ENV_PAIR_RE.test(allowedPair)) {
          pairs.push(allowedPair);
        }
      }
    }
  }

  for (const p of pairs) {
    if (!SAFE_ENV_PAIR_RE.test(p)) {
      throw new Error(`Unsafe sandbox environment variable rejected: ${p.split("=")[0]}`);
    }
  }

  return pairs;
}

export async function runInOciSandbox(params: {
  runtime: LanguageRuntimeSpec;
  workspaceDir: string;
  exerciseSlug: string;
  targetFile: string;
  mode?: "run" | "submit";
  hasMainFile?: boolean;
  runArgs?: string[];
  allowedFunctions?: string[];
  javaMainClass?: string | null;
}): Promise<RawProcessResult> {
  const {
    runtime,
    workspaceDir,
    exerciseSlug,
    targetFile,
    mode = "submit",
    hasMainFile = false,
    runArgs = [],
    allowedFunctions,
    javaMainClass,
  } = params;

  const imageRoot = await ensureOciRootfs(runtime);
  const javaHarness =
    runtime.language === "java" && mode === "submit"
      ? await ensureJavaTestHarness(imageRoot, runtime)
      : null;

  const envPairs = buildValidatedSandboxEnvPairs({
    runtime,
    exerciseSlug,
    targetFile,
    mode,
    hasMainFile,
    allowedFunctions,
  });
  if (javaHarness) {
    envPairs.push("NEXUS_HARNESS_DIR=/nexus-harness");
    envPairs.push("NEXUS_JARS_CP_FILE=/nexus-harness/jars.cp");
  }

  const bindDirs = runtime.ociBindDirs.filter((entry) => SAFE_MOUNT_ENTRY_RE.test(entry));
  if (bindDirs.length === 0) {
    throw new Error("Sandbox runtime has no valid read-only bind directories.");
  }

  const jailFlags = runtime.jailExec
    ? `rw,exec,nosuid,nodev,size=${runtime.jailSize}`
    : `rw,noexec,nosuid,nodev,size=${runtime.jailSize}`;
  const tmpFlags = `rw,noexec,nosuid,nodev,size=${runtime.tmpSize}`;

  if (!SAFE_MOUNT_FLAGS_RE.test(jailFlags) || !SAFE_MOUNT_FLAGS_RE.test(tmpFlags)) {
    throw new Error("Invalid mount flags for sandbox.");
  }

  await fs.mkdir(OCI_SANDBOX_PARENT, { recursive: true, mode: 0o755 });
  const sandboxRoot = path.join(OCI_SANDBOX_PARENT, crypto.randomUUID());
  await fs.mkdir(sandboxRoot, { recursive: true, mode: 0o755 });

  const cpuLimitSeconds = Math.max(10, Math.ceil(runtime.timeoutMs / 1000) + 5);
  const started = Date.now();
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  const stdoutBytes = { value: 0 };
  const stderrBytes = { value: 0 };
  const stdoutTruncated = { value: false };
  const stderrTruncated = { value: false };
  let timedOut = false;

  try {
    const safeArgs = mode === "run" ? runArgs : [];
    const innerCommand =
      runtime.language === "java" && mode === "run"
        ? [
            "/bin/sh",
            "-c",
            JAVA_DIRECT_RUN_SCRIPT,
            "nexus-java-run",
            validateJavaMainClass(javaMainClass),
            ...safeArgs,
          ]
        : runtime.language === "java" && mode === "submit" && javaHarness
          ? [
              "/bin/sh",
              "-c",
              JAVA_FAST_TEST_SCRIPT,
              "nexus-java-test",
              exerciseSlug,
              "/nexus-harness",
            ]
        : runtime.language === "java" && mode === "submit"
          ? [
              "/bin/sh",
              "-c",
              'mkdir -p /jail/project/src/main/java && if [ -d "/jail/student/$1" ]; then cp -rf "/jail/student/$1/." /jail/project/src/main/java/; fi && cd "$2" && exec "$3"',
              "_",
              exerciseSlug,
              runtime.workdir,
              runtime.entrypoint,
            ]
          : [
              "/bin/sh",
              "-c",
              'cd "$1" && ep="$2" && shift 2 && exec "$ep" "$@"',
              "_",
              runtime.workdir,
              runtime.entrypoint,
              ...safeArgs,
            ];

    const args = [
      "--pid",
      "--fork",
      "--net",
      "--mount",
      "--ipc",
      "--uts",
      "sh",
      "-e",
      "-c",
      STATIC_SANDBOX_SCRIPT,
      "nexus-sandbox",
      ...envPairs,
      ...innerCommand,
    ];

    const unshareBin = resolveUnshareBinary();
    if (!unshareBin) {
      return {
        exitCode: null,
        signal: null,
        timedOut: false,
        stdout: "",
        stderr: "spawn unshare ENOENT",
        durationMs: Date.now() - started,
        spawnError: "spawn unshare ENOENT",
      };
    }

    return await new Promise<RawProcessResult>((resolve) => {
      const child = spawn(unshareBin, args, {
        shell: false,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          NEXUS_IMAGE_ROOT: imageRoot,
          NEXUS_SANDBOX_ROOT: sandboxRoot,
          NEXUS_WORKSPACE_DIR: workspaceDir,
          NEXUS_BIND_DIRS: bindDirs.join(" "),
          NEXUS_HARNESS_DIR: javaHarness?.harnessDir ?? "",
          NEXUS_JAIL_FLAGS: jailFlags,
          NEXUS_TMP_FLAGS: tmpFlags,
          NEXUS_WORKDIR: runtime.workdir,
          NEXUS_ENTRYPOINT: runtime.entrypoint,
          NEXUS_CPU_LIMIT_S: String(cpuLimitSeconds),
        },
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
      }, runtime.timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) =>
        appendCapped(stdoutChunks, stdoutBytes, stdoutTruncated, chunk)
      );
      child.stderr?.on("data", (chunk: Buffer) =>
        appendCapped(stderrChunks, stderrBytes, stderrTruncated, chunk)
      );

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({
          exitCode: null,
          signal: null,
          timedOut,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          durationMs: Date.now() - started,
          spawnError: err.message || "Failed to spawn isolated sandbox process.",
        });
      });

      child.on("close", (code, signal) => {
        clearTimeout(timer);
        let stdout = Buffer.concat(stdoutChunks).toString("utf8");
        let stderr = Buffer.concat(stderrChunks).toString("utf8");
        if (stdoutTruncated.value) stdout += "\n[stdout truncated at 128 KB]";
        if (stderrTruncated.value) stderr += "\n[stderr truncated at 128 KB]";
        resolve({
          exitCode: code,
          signal: signal ? String(signal) : null,
          timedOut,
          stdout,
          stderr,
          durationMs: Date.now() - started,
        });
      });
    });
  } finally {
    await fs.rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
  }
}
