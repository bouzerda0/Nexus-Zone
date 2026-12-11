import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LanguageRuntimeSpec, RawProcessResult } from "./types.js";

const execFileAsync = promisify(execFile);

const MAX_STREAM_BYTES = 128 * 1024;
const SAFE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_ENV_PAIR_RE = /^[A-Z0-9_]+=[a-zA-Z0-9._/:, -]{1,512}$/;
const SAFE_MOUNT_ENTRY_RE = /^[a-zA-Z0-9._-]+$/;
const SAFE_MOUNT_FLAGS_RE = /^[a-z0-9,=_-]+$/;

export const OCI_CACHE_ROOT = path.join(os.tmpdir(), "nexus-oci-cache");
const OCI_SANDBOX_PARENT = path.join(os.tmpdir(), "nexus-oci-sandboxes");

export interface OciSandboxAvailability {
  available: boolean;
  reason: string | null;
}

const rootfsPullLocks = new Map<string, Promise<string>>();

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

mkdir -p "$SANDBOX_ROOT/tmp"
mount -t tmpfs -o "$NEXUS_TMP_FLAGS" tmpfs "$SANDBOX_ROOT/tmp"
chmod 1777 "$SANDBOX_ROOT/tmp"

mkdir -p "$SANDBOX_ROOT/jail"
mount -t tmpfs -o "$NEXUS_JAIL_FLAGS" tmpfs "$SANDBOX_ROOT/jail"
chmod 0777 "$SANDBOX_ROOT/jail"

mkdir -p "$SANDBOX_ROOT/jail/student"
mount --bind "$WORKSPACE_DIR" "$SANDBOX_ROOT/jail/student"
mount -o remount,ro,bind "$SANDBOX_ROOT/jail/student"

mkdir -p "$SANDBOX_ROOT/jail/.gotmp"
chmod 1777 "$SANDBOX_ROOT/jail/.gotmp"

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
    };
  }

  try {
    await execFileAsync(
      "unshare",
      ["--pid", "--fork", "--net", "--mount", "/bin/true"],
      { shell: false, timeout: 3000 }
    );
    await fs.access("/usr/sbin/chroot", fsSync.constants.X_OK);
    return { available: true, reason: null };
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    const detail = (e?.stderr || e?.message || "unshare namespace probe failed")
      .split("\n")[0]
      .trim();
    return {
      available: false,
      reason: `Isolated container sandbox is unavailable on this host: ${detail}`,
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
  } = params;

  const imageRoot = await ensureOciRootfs(runtime);
  const envPairs = buildValidatedSandboxEnvPairs({
    runtime,
    exerciseSlug,
    targetFile,
    mode,
    hasMainFile,
    allowedFunctions,
  });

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
      "/bin/sh",
      "-c",
      'cd "$1" && ep="$2" && shift 2 && exec "$ep" "$@"',
      "_",
      runtime.workdir,
      runtime.entrypoint,
      ...safeArgs,
    ];

    return await new Promise<RawProcessResult>((resolve) => {
      const child = spawn("unshare", args, {
        shell: false,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          NEXUS_IMAGE_ROOT: imageRoot,
          NEXUS_SANDBOX_ROOT: sandboxRoot,
          NEXUS_WORKSPACE_DIR: workspaceDir,
          NEXUS_BIND_DIRS: bindDirs.join(" "),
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
