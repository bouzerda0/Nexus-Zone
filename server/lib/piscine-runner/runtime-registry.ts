import type {
  ExecutionSecurityProfile,
  LanguageRuntimeSpec,
  ResolvedExerciseTarget,
  RunnerLanguage,
} from "./types.js";

export const MAX_SOURCE_CODE_BYTES = 64 * 1024; // 64 KB cap per submission

const RUST_RUNTIME: LanguageRuntimeSpec = {
  language: "rust",
  label: "Rust",
  dockerImage: "ghcr.io/01-edu/test-rust:latest",
  ociRepo: "test-rust",
  entrypoint: "/app/entrypoint.sh",
  ociBindDirs: ["bin", "lib", "lib64", "usr", "etc", "app", "sbin"],
  ociPath: "/usr/local/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  workdir: "/jail",
  studentMountTarget: "/jail/student",
  jailSize: "512m",
  jailExec: true, // Required to execute compiled `cargo test` test binaries inside tmpfs
  tmpSize: "128m",
  cpus: "1.0",
  memory: "512m",
  pidsLimit: 64,
  timeoutMs: 45_000,
  nonRootUser: "1000:1000",
  env: {
    HOME: "/jail",
    RUSTUP_HOME: "/usr/local/rustup",
    CARGO_HOME: "/jail/.cargo",
    CARGO_NET_OFFLINE: "true",
    RUST_BACKTRACE: "0",
  },
};

const GO_RUNTIME: LanguageRuntimeSpec = {
  language: "go",
  label: "Go",
  dockerImage: "ghcr.io/01-edu/test-go:latest",
  ociRepo: "test-go",
  entrypoint: "/usr/local/bin/entrypoint.sh",
  ociBindDirs: ["bin", "lib", "lib64", "usr", "etc", "go", "go-tests", "sbin"],
  ociPath: "/go/bin:/usr/local/go/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  workdir: "/jail",
  studentMountTarget: "/jail/student",
  jailSize: "384m",
  jailExec: true, // Required to execute compiled Go test binaries inside tmpfs
  tmpSize: "128m",
  cpus: "1.0",
  memory: "384m",
  pidsLimit: 64,
  timeoutMs: 30_000,
  nonRootUser: "1000:1000",
  env: {
    HOME: "/jail",
    GOTMPDIR: "/jail/.gotmp",
    GOCACHE: "/jail/.gocache",
    GOMODCACHE: "/go/pkg/mod",
    GOPROXY: "off",
    GOSUMDB: "off",
    CODE_EDITOR_MODE: "true",
  },
};

const JAVASCRIPT_RUNTIME: LanguageRuntimeSpec = {
  language: "javascript",
  label: "JavaScript",
  dockerImage: "ghcr.io/01-edu/test-js:latest",
  ociRepo: "test-js",
  entrypoint: "/app/entrypoint.sh",
  ociBindDirs: ["bin", "lib", "lib64", "usr", "etc", "app", "sbin", "node_modules", "package.json"],
  ociPath: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  workdir: "/app",
  studentMountTarget: "/jail/student",
  jailSize: "128m",
  jailExec: false,
  tmpSize: "64m",
  cpus: "1.0",
  memory: "256m",
  pidsLimit: 64,
  timeoutMs: 20_000,
  nonRootUser: "1000:1000",
  env: {
    HOME: "/tmp",
    NODE_ENV: "production",
  },
};

const JAVA_RUNTIME: LanguageRuntimeSpec = {
  language: "java",
  label: "Java",
  dockerImage: "ghcr.io/01-edu/test-java:latest",
  ociRepo: "test-java",
  entrypoint: "/app/entrypoint.sh",
  ociBindDirs: ["bin", "lib", "lib64", "usr", "etc", "app", "sbin", "opt", "var"],
  ociPath: "/opt/java/openjdk/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  workdir: "/jail",
  studentMountTarget: "/jail/student",
  jailSize: "512m",
  jailExec: true,
  tmpSize: "128m",
  cpus: "1.0",
  memory: "1024m",
  pidsLimit: 128,
  timeoutMs: Math.max(3000, Number(process.env.RUNNER_JAVA_TIMEOUT_MS || 15_000) || 15_000),
  nonRootUser: "1000:1000",
  env: {
    HOME: "/jail",
    JAVA_HOME: "/opt/java/openjdk",
    MAVEN_HOME: "/usr/share/maven",
    MAVEN_CONFIG: "/jail/.m2",
  },
};

export const LANGUAGE_RUNTIME_REGISTRY: Record<RunnerLanguage, LanguageRuntimeSpec> = {
  rust: RUST_RUNTIME,
  go: GO_RUNTIME,
  javascript: JAVASCRIPT_RUNTIME,
  java: JAVA_RUNTIME,
};

/**
 * Canonical exercise identifiers observed in ghcr.io/01-edu/test-java:latest (/app/tests/<EXERCISE>_test).
 */
const JAVA_CANONICAL_EXERCISES = [
  "AdventureAbstract", "AdventureCatch", "AdventureCharacter", "AdventureException",
  "AdventureInterface", "AdventureMonster", "AdventureSorcerer", "AdventureTemplar",
  "AdventureUtils", "AdventureWeapon", "AgeFinder", "AlmostPalindrome",
  "AreaCalculator", "ArmstrongNumber", "AverageCalc", "BreakdownURL",
  "BuilderBlueprint", "Builder", "Capitalize", "CatInFile", "Cat", "Chifoumi",
  "CircularLinkedList", "CleanExtract", "ComputeArray", "ConfigProtector",
  "CountChar", "DateFormatter", "DayOfWeek", "Decorator", "DifferenceBetweenDate",
  "Digitlen", "DistinctSubstringLength", "DoOp", "DoubleLinkedList",
  "FactorialMaster", "Factorial", "FactoryBlueprint", "Factory", "FileManager",
  "FileSearch", "FirstUnique", "Flexisort", "FloatOperations", "FormatDate",
  "GoodbyeMars", "HTMLValidator", "HarmoniousFusion", "HelloWorld",
  "IntOperations", "IsAnagram", "IsEven", "KeepTheChange", "ListContains",
  "ListEquals", "ListSearchIndex", "LongestCommonPrefix", "MapEquals",
  "MapInventory", "MaximalSquare", "MonthlyPeriod", "MultiplicationTable",
  "NextPrime", "Observer", "Palindrome", "ParseDate", "PerfectNumber",
  "RegexMatch", "RegexReplace", "ReverseArray", "RotateArray", "SetEquals",
  "SetOperations", "SingleLinkedList", "SingletonBlueprint", "Singleton",
  "SortArgs", "SortArray", "SortList", "SpiralMatrix", "StarConstructors",
  "StarGalaxy", "StarGetters", "StarInheritance", "StarMass", "StarOverride",
  "StarPlanet", "StarProperties", "StarStatic", "StarUtils", "SteadySequence",
  "Strategy", "StreamCollect", "StreamMap", "StreamReduce", "StringConcat",
  "StringContains", "StringLength", "StringReplace", "Strlen", "SystemLogger",
  "TimeTracker", "TodoList", "TopFrequents", "UnitConverter", "UniversalGreeting",
  "ValidSudoku", "WeddingComplex", "Wedding",
] as const;

const JAVA_CANONICAL_BY_FOLDED = new Map<string, string>(
  JAVA_CANONICAL_EXERCISES.map((name) => [name.toLowerCase(), name])
);

export function normalizeJavaExerciseSlug(rawName: string): string {
  const trimmed = rawName.trim().replace(/['"`]/g, "");
  if (!trimmed) return "";
  const folded = trimmed.replace(/[^a-zA-Z0-9]+/g, "").toLowerCase();
  const exact = JAVA_CANONICAL_BY_FOLDED.get(folded);
  if (exact) return exact;

  if (/^[a-zA-Z0-9]+$/.test(trimmed)) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  return trimmed
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

export function getRuntimeSpec(language: RunnerLanguage): LanguageRuntimeSpec {
  return LANGUAGE_RUNTIME_REGISTRY[language];
}

export function getSupportedLanguageList() {
  return (Object.values(LANGUAGE_RUNTIME_REGISTRY) as LanguageRuntimeSpec[]).map((r) => ({
    language: r.language,
    label: r.label,
    dockerImage: r.dockerImage,
    timeoutMs: r.timeoutMs,
  }));
}

export function buildSecurityProfile(runtime: LanguageRuntimeSpec): ExecutionSecurityProfile {
  return {
    networkDisabled: true,
    readOnlyRootfs: true,
    nonRootUser: runtime.nonRootUser,
    dropAllCapabilities: true,
    noNewPrivileges: true,
    cpus: runtime.cpus,
    memory: runtime.memory,
    pidsLimit: runtime.pidsLimit,
    timeoutMs: runtime.timeoutMs,
  };
}

export function detectRunnerLanguage(params: {
  trackKey?: string | null;
  expectedFiles?: string[];
  languageOverride?: RunnerLanguage | null;
}): RunnerLanguage | null {
  if (params.languageOverride && params.languageOverride in LANGUAGE_RUNTIME_REGISTRY) {
    return params.languageOverride;
  }

  const filesJoined = (params.expectedFiles || []).join(" ").toLowerCase();
  if (filesJoined.includes(".rs") || filesJoined.includes("cargo.toml")) return "rust";
  if (filesJoined.includes(".go") || filesJoined.includes("go.mod")) return "go";
  if (
    filesJoined.includes(".java") ||
    filesJoined.includes("pom.xml") ||
    filesJoined.includes("build.gradle")
  ) {
    return "java";
  }
  if (filesJoined.includes(".js") || filesJoined.includes(".mjs")) return "javascript";

  const track = (params.trackKey || "").toLowerCase();
  if (track.includes("rust")) return "rust";
  if (track === "go" || track.includes("golang") || track.includes("piscine-go")) return "go";
  if (track.includes("java") && !track.includes("javascript")) return "java";
  if (track.includes("javascript") || track === "js" || track.includes("piscine-js")) {
    return "javascript";
  }

  return null;
}

/**
 * Normalizes exercise names into official 01-edu EXERCISE identifiers.
 * - Rust & Go exercises use snake_case or lowercase single identifiers (e.g., `adding`, `add_primesum`)
 * - JS exercises use kebab-case (e.g., `hello-there`)
 * - Java exercises use PascalCase (e.g., `HelloWorld`, `StarGalaxy`, `BreakdownURL`)
 */
export function normalizeExerciseSlug(
  rawName: string,
  language: RunnerLanguage
): string {
  if (language === "java") {
    return normalizeJavaExerciseSlug(rawName);
  }

  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, "");

  if (language === "javascript") {
    return cleaned
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/(^-|-$)/g, "");
  }

  // Rust uses snake_case; Go uses lowercase joined or snake_case as authored by Zone01 object.name
  return cleaned
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/(^_|_$)/g, "");
}

function toRustFnName(slug: string): string {
  const safe = slug.replace(/[^a-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
  return safe || "solution";
}

function toGoFuncName(slug: string): string {
  const parts = slug.split(/[_-]+/).filter(Boolean);
  if (parts.length === 0) return "Solution";
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
}

function buildJavaClassStarter(fileName: string, slug: string): string {
  const baseName = fileName.split("/").pop()?.replace(/\.java$/i, "") || slug || "Solution";
  const safeClass = /^[A-Za-z_][A-Za-z0-9_]*$/.test(baseName) ? baseName : "Solution";
  return `// Exercise: ${slug}\n// File: ${fileName}\n\npublic class ${safeClass} {\n    // Implement the fields, constructors, or methods required by the instructions.\n}\n`;
}

function buildStarterCode(
  language: RunnerLanguage,
  exerciseSlug: string,
  isBinaryRust: boolean,
  isMainGoPackage: boolean,
  primaryTargetFile?: string
): string {
  if (language === "rust") {
    if (isBinaryRust) {
      return `fn main() {\n    // Write your solution for ${exerciseSlug}\n}\n`;
    }
    const fnName = toRustFnName(exerciseSlug);
    return `// Target crate: ${exerciseSlug}\n// Implement the public items required by the exercise instructions.\n\npub fn ${fnName}() {\n    todo!()\n}\n`;
  }

  if (language === "go") {
    if (isMainGoPackage) {
      return `package main\n\nfunc main() {\n\t// Write your solution for ${exerciseSlug}\n}\n`;
    }
    const fnName = toGoFuncName(exerciseSlug);
    return `package student\n\n// Implement the function signature specified in the instructions.\nfunc ${fnName}() {\n}\n`;
  }

  if (language === "java") {
    return buildJavaClassStarter(primaryTargetFile || `${exerciseSlug}.java`, exerciseSlug);
  }

  return `// Write your JavaScript solution for ${exerciseSlug}\n// Note: ES module \`import\` statements are disallowed by the official runner.\n\n`;
}

function buildMainTarget(
  language: RunnerLanguage,
  slug: string,
  isBinaryRust: boolean,
  isMainGoPackage: boolean
): { mainFile: string | null; mainStarterCode: string } {
  if (language === "rust") {
    if (isBinaryRust) {
      return { mainFile: null, mainStarterCode: "" };
    }
    const crateIdent = toRustFnName(slug);
    return {
      mainFile: `${slug}/src/main.rs`,
      mainStarterCode: `use ${crateIdent}::*;\n\nfn main() {\n    // Write scratch calls to test ${slug} and click Run to view output.\n    println!("Running ${slug}...");\n}\n`,
    };
  }

  if (language === "go") {
    if (isMainGoPackage) {
      return { mainFile: null, mainStarterCode: "" };
    }
    const fnName = toGoFuncName(slug);
    return {
      mainFile: `${slug}/main.go`,
      mainStarterCode: `package main\n\nimport (\n\t"fmt"\n\t// "piscine"\n)\n\nfunc main() {\n\t// Uncomment "piscine" above to call your function, e.g.:\n\t// fmt.Println(piscine.${fnName}(...))\n\tfmt.Println("Running ${slug}...")\n}\n`,
    };
  }

  if (language === "java") {
    return {
      mainFile: "ExerciseRunner.java",
      mainStarterCode: `public class ExerciseRunner {\n    public static void main(String[] args) {\n        // Call your ${slug} classes/methods here and click Run to see output.\n        System.out.println("Running ${slug}...");\n    }\n}\n`,
    };
  }

  return {
    mainFile: "main.js",
    mainStarterCode: `// Scratch runner executed after ${slug}.js when clicking Run (ignored on Submit).\nconsole.log("Running ${slug}...");\n`,
  };
}

function cleanJavaExpectedFileName(rawFile: string, slug: string): string {
  let clean = rawFile.trim().replace(/^\/+/, "");
  const prefix = `${slug.toLowerCase()}/`;
  if (clean.toLowerCase().startsWith(prefix)) {
    clean = clean.slice(prefix.length);
  }
  return clean;
}

export function resolveExerciseTarget(params: {
  exerciseName: string;
  exerciseSlug?: string;
  trackKey?: string | null;
  expectedFiles?: string[];
  languageOverride?: RunnerLanguage | null;
}): ResolvedExerciseTarget {
  const language = detectRunnerLanguage({
    trackKey: params.trackKey,
    expectedFiles: params.expectedFiles,
    languageOverride: params.languageOverride,
  });

  if (!language) {
    return {
      supported: false,
      language: null,
      exerciseSlug: normalizeExerciseSlug(params.exerciseSlug || params.exerciseName, "javascript"),
      targetFile: "",
      isBinaryRust: false,
      isMainGoPackage: false,
      starterCode: "",
      mainFile: null,
      mainStarterCode: "",
      supportsMultiFile: false,
      runtime: null,
    };
  }

  const runtime = getRuntimeSpec(language);
  const slug = normalizeExerciseSlug(
    params.exerciseSlug || params.exerciseName,
    language
  );

  const normalizedExpected = (params.expectedFiles || []).map((f) =>
    f.trim().replace(/^\/+/, "").toLowerCase()
  );

  let targetFile = "";
  let isBinaryRust = false;
  let isMainGoPackage = false;
  let starterFiles: Record<string, string> | undefined;

  if (language === "rust") {
    isBinaryRust = normalizedExpected.some(
      (f) => f === "src/main.rs" || f.endsWith("/src/main.rs") || f === "main.rs"
    );
    targetFile = isBinaryRust ? `${slug}/src/main.rs` : `${slug}/src/lib.rs`;
  } else if (language === "go") {
    isMainGoPackage = normalizedExpected.some(
      (f) => f === "main.go" || f.endsWith("/main.go")
    );
    targetFile = isMainGoPackage ? `${slug}/main.go` : `${slug}.go`;
  } else if (language === "java") {
    const javaExpected = (params.expectedFiles || [])
      .map((f) => cleanJavaExpectedFileName(f, slug))
      .filter((f) => /\.java$/i.test(f) && f.toLowerCase() !== "exerciserunner.java");

    const uniqueJavaFiles = Array.from(new Set(javaExpected));
    if (uniqueJavaFiles.length > 0) {
      targetFile = uniqueJavaFiles[0];
      starterFiles = {};
      for (const fileName of uniqueJavaFiles) {
        starterFiles[fileName] = buildJavaClassStarter(fileName, slug);
      }
    } else {
      targetFile = `${slug}.java`;
      starterFiles = {
        [targetFile]: buildJavaClassStarter(targetFile, slug),
      };
    }
  } else {
    targetFile = `${slug}.js`;
  }

  const mainInfo = buildMainTarget(language, slug, isBinaryRust, isMainGoPackage);
  const starterCode = buildStarterCode(
    language,
    slug,
    isBinaryRust,
    isMainGoPackage,
    targetFile
  );

  if (language === "java" && starterFiles && mainInfo.mainFile) {
    starterFiles[mainInfo.mainFile] = mainInfo.mainStarterCode;
  }

  return {
    supported: Boolean(slug),
    language,
    exerciseSlug: slug,
    targetFile,
    isBinaryRust,
    isMainGoPackage,
    starterCode,
    starterFiles,
    mainFile: mainInfo.mainFile,
    mainStarterCode: mainInfo.mainStarterCode,
    supportsMultiFile: language === "java",
    runtime,
  };
}
