import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_SOURCE_CODE_BYTES } from "./runtime-registry.js";
import type { ExecutionMode, ResolvedExerciseTarget } from "./types.js";

const SAFE_EXERCISE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_RELATIVE_PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;

export class WorkspaceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceValidationError";
  }
}

export function validateSourceCode(sourceCode: string): void {
  if (typeof sourceCode !== "string") {
    throw new WorkspaceValidationError("Source code must be a string.");
  }
  if (sourceCode.includes("\0")) {
    throw new WorkspaceValidationError("Source code contains invalid null bytes.");
  }
  if (sourceCode.trim().length === 0) {
    throw new WorkspaceValidationError("Please enter code before running tests.");
  }
  const byteLength = Buffer.byteLength(sourceCode, "utf8");
  if (byteLength > MAX_SOURCE_CODE_BYTES) {
    throw new WorkspaceValidationError(
      `Source code exceeds maximum size of ${MAX_SOURCE_CODE_BYTES / 1024} KB.`
    );
  }
}

export function validateOptionalMainCode(mainCode?: string): void {
  if (mainCode === undefined) return;
  if (typeof mainCode !== "string") {
    throw new WorkspaceValidationError("Main file code must be a string.");
  }
  if (mainCode.includes("\0")) {
    throw new WorkspaceValidationError("Main file code contains invalid null bytes.");
  }
  if (Buffer.byteLength(mainCode, "utf8") > MAX_SOURCE_CODE_BYTES) {
    throw new WorkspaceValidationError(
      `Main file code exceeds maximum size of ${MAX_SOURCE_CODE_BYTES / 1024} KB.`
    );
  }
}

export function validateRunArgs(args?: string[]): string[] {
  if (!args || args.length === 0) return [];
  if (args.length > 16) {
    throw new WorkspaceValidationError("Too many CLI arguments (maximum 16).");
  }
  const clean: string[] = [];
  for (const arg of args) {
    if (typeof arg !== "string" || arg.includes("\0")) {
      throw new WorkspaceValidationError("Invalid CLI argument.");
    }
    if (Buffer.byteLength(arg, "utf8") > 128) {
      throw new WorkspaceValidationError("CLI argument exceeds 128 bytes.");
    }
    clean.push(arg);
  }
  return clean;
}

export function validateExerciseSlug(slug: string): string {
  if (!SAFE_EXERCISE_SLUG_RE.test(slug)) {
    throw new WorkspaceValidationError(
      "Invalid exercise identifier. Only lowercase letters, digits, '-' and '_' are allowed."
    );
  }
  return slug;
}

/**
 * Resolves a relative file path inside baseDir and enforces strict directory confinement
 * using a trailing path.sep boundary check to prevent path traversal.
 */
export function resolveSafeWorkspacePath(baseDir: string, relativePath: string): string {
  const cleaned = relativePath.trim();
  if (!SAFE_RELATIVE_PATH_RE.test(cleaned) || cleaned.includes("..")) {
    throw new WorkspaceValidationError("Invalid target file path.");
  }

  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, cleaned);

  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new WorkspaceValidationError("Resolved file path escapes isolated workspace.");
  }

  return resolved;
}

export interface PreparedWorkspace {
  workspaceDir: string;
  studentFiles: string[];
  cleanup: () => Promise<void>;
}

export async function prepareIsolatedWorkspace(params: {
  target: ResolvedExerciseTarget;
  sourceCode: string;
  mode?: ExecutionMode;
  mainCode?: string;
}): Promise<PreparedWorkspace> {
  const { target, sourceCode, mode = "submit", mainCode } = params;

  if (!target.supported || !target.language || !target.targetFile) {
    throw new WorkspaceValidationError("Unsupported exercise language or target.");
  }

  const safeSlug = validateExerciseSlug(target.exerciseSlug);
  validateSourceCode(sourceCode);
  validateOptionalMainCode(mainCode);

  const rootBase = path.join(os.tmpdir(), "nexus-piscine-exec");
  await fs.mkdir(rootBase, { recursive: true, mode: 0o755 });

  const workspaceId = crypto.randomUUID();
  const workspaceDir = path.join(rootBase, workspaceId);
  // 0755 allows non-root container UID to read the `:ro` bind mount
  await fs.mkdir(workspaceDir, { recursive: true, mode: 0o755 });

  const createdFiles: string[] = [];

  try {
    if (target.language === "rust") {
      // Official ghcr.io/01-edu/test-rust copies student/<exercise> -> solutions/<exercise>
      const cargoTomlPath = resolveSafeWorkspacePath(workspaceDir, `${safeSlug}/Cargo.toml`);
      await fs.mkdir(path.dirname(cargoTomlPath), { recursive: true, mode: 0o755 });
      const cargoToml = `[package]\nname = "${safeSlug}"\nversion = "0.1.0"\nedition = "2021"\n`;
      await fs.writeFile(cargoTomlPath, cargoToml, { encoding: "utf8", mode: 0o644 });
      createdFiles.push(`${safeSlug}/Cargo.toml`);

      const codePath = resolveSafeWorkspacePath(workspaceDir, target.targetFile);
      await fs.mkdir(path.dirname(codePath), { recursive: true, mode: 0o755 });
      await fs.writeFile(codePath, sourceCode, { encoding: "utf8", mode: 0o644 });
      createdFiles.push(target.targetFile);

      // In Run mode for library exercises, include src/main.rs so `cargo run` executes main()
      if (mode === "run" && target.mainFile && mainCode && mainCode.trim().length > 0) {
        const mainPath = resolveSafeWorkspacePath(workspaceDir, target.mainFile);
        await fs.mkdir(path.dirname(mainPath), { recursive: true, mode: 0o755 });
        await fs.writeFile(mainPath, mainCode, { encoding: "utf8", mode: 0o644 });
        createdFiles.push(target.mainFile);
      }
    } else if (target.language === "go") {
      // Official ghcr.io/01-edu/test-go with CODE_EDITOR_MODE=true initializes go.mod itself
      const codePath = resolveSafeWorkspacePath(workspaceDir, target.targetFile);
      await fs.mkdir(path.dirname(codePath), { recursive: true, mode: 0o755 });
      await fs.writeFile(codePath, sourceCode, { encoding: "utf8", mode: 0o644 });
      createdFiles.push(target.targetFile);

      if (mode === "run" && target.mainFile && mainCode && mainCode.trim().length > 0) {
        const mainPath = resolveSafeWorkspacePath(workspaceDir, target.mainFile);
        await fs.mkdir(path.dirname(mainPath), { recursive: true, mode: 0o755 });
        await fs.writeFile(mainPath, mainCode, { encoding: "utf8", mode: 0o644 });
        createdFiles.push(target.mainFile);
      }
    } else {
      // Official ghcr.io/01-edu/test-js reads /jail/student/<exercise>.js
      const combinedJs =
        mode === "run" && mainCode && mainCode.trim().length > 0
          ? `${sourceCode}\n\n${mainCode}`
          : sourceCode;
      const codePath = resolveSafeWorkspacePath(workspaceDir, target.targetFile);
      await fs.mkdir(path.dirname(codePath), { recursive: true, mode: 0o755 });
      await fs.writeFile(codePath, combinedJs, { encoding: "utf8", mode: 0o644 });
      createdFiles.push(target.targetFile);
    }
  } catch (err) {
    await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  return {
    workspaceDir,
    studentFiles: createdFiles,
    cleanup: async () => {
      await fs.rm(workspaceDir, { recursive: true, force: true });
    },
  };
}
