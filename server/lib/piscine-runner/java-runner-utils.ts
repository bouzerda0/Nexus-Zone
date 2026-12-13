import fs from "node:fs/promises";
import path from "node:path";

export interface JavaSourceFileEntry {
  relPath: string;
  content: string;
}

const SAFE_JAVA_FQCN_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

function stripJavaCommentsAndStrings(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

function extractPackageName(strippedSource: string): string | null {
  const pkgMatch = strippedSource.match(
    /\bpackage\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*;/
  );
  return pkgMatch ? pkgMatch[1] : null;
}

function hasJavaMainMethod(strippedSource: string): boolean {
  return /\b(?:public\s+static|static\s+public)\s+void\s+main\s*\(\s*(?:final\s+)?String\s*(?:\[\s*\]\s*\w+|\w+\s*\[\s*\]|\.\.\.\s*\w+)\s*\)/.test(
    strippedSource
  );
}

function extractMainClassCandidate(entry: JavaSourceFileEntry): {
  fqcn: string;
  isExerciseRunner: boolean;
} | null {
  const stripped = stripJavaCommentsAndStrings(entry.content);
  if (!hasJavaMainMethod(stripped)) {
    return null;
  }

  const fileBase = path.posix
    .basename(entry.relPath.replace(/\\/g, "/"))
    .replace(/\.java$/i, "");

  const pkg = extractPackageName(stripped);
  const publicClassMatch = stripped.match(/\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  const anyClassMatch = stripped.match(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  const className = publicClassMatch?.[1] || fileBase || anyClassMatch?.[1];
  if (!className) return null;

  const fqcn = pkg ? `${pkg}.${className}` : className;
  if (!SAFE_JAVA_FQCN_RE.test(fqcn)) return null;

  return {
    fqcn,
    isExerciseRunner: fileBase.toLowerCase() === "exerciserunner",
  };
}

export function detectJavaMainClass(
  files: JavaSourceFileEntry[],
  options?: { preferredClass?: string | null }
): string | null {
  const candidates: Array<{ fqcn: string; isExerciseRunner: boolean; relPath: string }> = [];

  for (const entry of files) {
    if (!entry.relPath.toLowerCase().endsWith(".java")) continue;
    const candidate = extractMainClassCandidate(entry);
    if (candidate) {
      candidates.push({ ...candidate, relPath: entry.relPath });
    }
  }

  if (candidates.length === 0) return null;

  if (options?.preferredClass) {
    const preferred = candidates.find(
      (c) =>
        c.fqcn === options.preferredClass ||
        c.fqcn.split(".").pop() === options.preferredClass
    );
    if (preferred) return preferred.fqcn;
  }

  // Prefer explicit student main class over unmodified default ExerciseRunner template
  const nonRunner = candidates.find((c) => !c.isExerciseRunner);
  const runner = candidates.find((c) => c.isExerciseRunner);

  if (runner) {
    const runnerEntry = files.find((f) => f.relPath === runner.relPath);
    const isDefaultStub =
      runnerEntry &&
      /\/\/ Call your .* classes\/methods here and click Run to see output\./.test(
        runnerEntry.content
      );
    if (!isDefaultStub || !nonRunner) {
      return runner.fqcn;
    }
  }

  return nonRunner ? nonRunner.fqcn : candidates[0].fqcn;
}

export async function collectJavaFilesFromDir(
  rootDir: string,
  currentDir = rootDir
): Promise<JavaSourceFileEntry[]> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true }).catch(() => []);
  const collected: JavaSourceFileEntry[] = [];

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectJavaFilesFromDir(rootDir, fullPath);
      collected.push(...nested);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".java")) {
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      const content = await fs.readFile(fullPath, "utf8");
      collected.push({ relPath, content });
    }
  }

  return collected;
}

export async function detectJavaMainClassInDir(
  workspaceDir: string,
  options?: { preferredClass?: string | null }
): Promise<string | null> {
  const files = await collectJavaFilesFromDir(workspaceDir);
  return detectJavaMainClass(files, options);
}

export function validateJavaMainClass(mainClass: string | null | undefined): string {
  const candidate = (mainClass || "ExerciseRunner").trim();
  if (!SAFE_JAVA_FQCN_RE.test(candidate)) {
    throw new Error(`Unsafe Java main class identifier: ${candidate}`);
  }
  return candidate;
}

export const FAST_JAVA_JVM_FLAGS = [
  "-XX:+TieredCompilation",
  "-XX:TieredStopAtLevel=1",
  "-Xms32m",
  "-Xmx256m",
] as const;

export const JAVAC_FAST_FLAGS = [
  "-J-XX:+TieredCompilation",
  "-J-XX:TieredStopAtLevel=1",
  "-J-Xms32m",
  "-J-Xmx256m",
  "-encoding",
  "UTF-8",
] as const;

export const DIRECT_JAVA_JVM_FLAGS = [
  "-XX:+TieredCompilation",
  "-XX:TieredStopAtLevel=1",
  "-Xms16m",
  "-Xmx128m",
] as const;

export const DIRECT_JAVAC_FAST_FLAGS = [
  "-J-XX:+TieredCompilation",
  "-J-XX:TieredStopAtLevel=1",
  "-J-Xms16m",
  "-J-Xmx128m",
  "-encoding",
  "UTF-8",
] as const;

/**
 * Static, zero-interpolation POSIX sh runner executed inside Docker or OCI sandbox
 * for Java `run` mode. Receives `mainClass` as `$1` and forwards remaining `$@` args.
 */
export const JAVA_DIRECT_RUN_SCRIPT = `set -eu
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
javac -J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m -encoding UTF-8 -d "$OUT_DIR" @"$WORK_DIR/.sources"
exec java -XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m "-Djava.io.tmpdir=$TMP_DIR" -cp "$OUT_DIR" "$MAIN_CLASS" "$@" < /dev/null
`;

/**
 * Static, zero-interpolation POSIX sh runner for Java `submit` mode.
 * Compiles only the exercise's student + JUnit test sources against pre-cached
 * TestRunnerMain classes and JUnit/AssertJ jars instead of cold-booting Maven.
 * Receives `$1 = EXERCISE`, `$2 = HARNESS_DIR` (optional).
 */
export const JAVA_FAST_TEST_SCRIPT = `set -eu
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

JARS_CP=""
if [ -n "\${NEXUS_JARS_CP:-}" ]; then
  JARS_CP="$NEXUS_JARS_CP"
elif [ -n "\${NEXUS_JARS_CP_FILE:-}" ] && [ -s "$NEXUS_JARS_CP_FILE" ]; then
  JARS_CP="$(cat "$NEXUS_JARS_CP_FILE")"
elif [ -s /tmp/nexus-jars.cp ]; then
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
    javac -J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m -encoding UTF-8 -d "$TARGET_HARNESS" \${JARS_CP:+-cp "$JARS_CP"} $HARNESS_SRCS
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

javac -J-XX:+TieredCompilation -J-XX:TieredStopAtLevel=1 -J-Xms32m -J-Xmx256m -encoding UTF-8 -d "$OUT_DIR" -cp "$CP" @"$WORK_DIR/.sources"

EXIT_STATUS="142"
printf "%s" "$EXIT_STATUS" > "$WORK_DIR/.exit"
cd "$WORK_DIR"
set +e
EXERCISE="$EXERCISE" java -XX:+TieredCompilation -XX:TieredStopAtLevel=1 -Xms32m -Xmx256m "-Djava.io.tmpdir=$TMP_DIR" -cp "$CP" TestRunnerMain --select-class "\${EXERCISE}Test" < /dev/null
RC=$?
set -e
if [ "$RC" -eq "$EXIT_STATUS" ]; then
  exit 0
fi
exit 1
`;
