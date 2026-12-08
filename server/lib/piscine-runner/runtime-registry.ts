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

export const LANGUAGE_RUNTIME_REGISTRY: Record<RunnerLanguage, LanguageRuntimeSpec> = {
  rust: RUST_RUNTIME,
  go: GO_RUNTIME,
  javascript: JAVASCRIPT_RUNTIME,
};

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
  if (filesJoined.includes(".js") || filesJoined.includes(".mjs")) return "javascript";

  const track = (params.trackKey || "").toLowerCase();
  if (track.includes("rust")) return "rust";
  if (track === "go" || track.includes("golang") || track.includes("piscine-go")) return "go";
  if (track.includes("javascript") || track === "js" || track.includes("piscine-js")) {
    return "javascript";
  }

  return null;
}

/**
 * Normalizes exercise names into official 01-edu EXERCISE identifiers.
 * - Rust & Go exercises use snake_case or lowercase single identifiers (e.g., `adding`, `add_primesum` / `addprimesum`)
 * - JS exercises use kebab-case (e.g., `hello-there`)
 */
export function normalizeExerciseSlug(
  rawName: string,
  language: RunnerLanguage
): string {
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

function buildStarterCode(
  language: RunnerLanguage,
  exerciseSlug: string,
  isBinaryRust: boolean,
  isMainGoPackage: boolean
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

  return {
    mainFile: "main.js",
    mainStarterCode: `// Scratch runner executed after ${slug}.js when clicking Run (ignored on Submit).\nconsole.log("Running ${slug}...");\n`,
  };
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
  } else {
    targetFile = `${slug}.js`;
  }

  const mainInfo = buildMainTarget(language, slug, isBinaryRust, isMainGoPackage);

  return {
    supported: Boolean(slug),
    language,
    exerciseSlug: slug,
    targetFile,
    isBinaryRust,
    isMainGoPackage,
    starterCode: buildStarterCode(language, slug, isBinaryRust, isMainGoPackage),
    mainFile: mainInfo.mainFile,
    mainStarterCode: mainInfo.mainStarterCode,
    runtime,
  };
}
