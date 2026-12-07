import test from "node:test";
import assert from "node:assert/strict";
import {
  extractMarkdownHeadings,
  extractSubjectsPathFromAttr,
  resolveGithubRelativePath,
  resolveGithubSubject,
  resolveMarkdownImageSrc,
  resolveMarkdownLink,
  sanitizeSafeUrl,
} from "./piscine-github";
import type { GithubSubjectsIndex } from "@/types/piscine-github";

const MOCK_INDEX: GithubSubjectsIndex = {
  branch: "master",
  source: "git-tree",
  fetchedAt: Date.now(),
  directories: [
    "subjects/AI.GO/play-with-variables",
    "subjects/ai/forest-prediction",
    "subjects/borrow",
    "subjects/circle",
    "subjects/drawing",
    "subjects/drawing/audit",
    "subjects/elementary",
    "subjects/hello_rust",
    "subjects/how-2-js",
    "subjects/java/piscine/AdventureAbstract",
    "subjects/mobile-dev/circle",
    "subjects/mobile-dev/variables",
    "subjects/more-or-less",
    "subjects/printalphabet",
    "subjects/temperature_conv",
  ],
  filesByDirectory: {
    "subjects/drawing": [
      { path: "subjects/drawing/README.md", type: "blob" },
      { path: "subjects/drawing/image.png", type: "blob" },
      { path: "subjects/drawing/audit/README.md", type: "blob" },
    ],
  },
};

test("sanitizeSafeUrl blocks unsafe schemes and preserves safe URLs", () => {
  assert.equal(sanitizeSafeUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeSafeUrl("java\tscript:alert(1)"), null);
  assert.equal(sanitizeSafeUrl("  JaVaScRiPt:void(0) "), null);
  assert.equal(sanitizeSafeUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeSafeUrl("vbscript:msgbox(1)"), null);
  assert.equal(sanitizeSafeUrl("https://doc.rust-lang.org/std/"), "https://doc.rust-lang.org/std/");
  assert.equal(sanitizeSafeUrl("#usage"), "#usage");
  assert.equal(sanitizeSafeUrl("image.png"), "image.png");
});

test("resolveGithubRelativePath and image/link resolvers confine paths and map raw URLs", () => {
  assert.equal(
    resolveGithubRelativePath("subjects/drawing/README.md", "image.png", true),
    "subjects/drawing/image.png"
  );
  assert.equal(
    resolveGithubRelativePath("subjects/drawing/README.md", "../../../../etc/passwd", true),
    "etc/passwd"
  );
  assert.equal(
    resolveMarkdownImageSrc("image.png", "subjects/drawing/README.md", "subjects/drawing", "master"),
    "https://raw.githubusercontent.com/01-edu/public/master/subjects/drawing/image.png"
  );
  assert.equal(
    resolveMarkdownImageSrc(
      "https://github.com/01-edu/public/blob/master/subjects/drawing/image.png",
      "subjects/drawing/README.md",
      "subjects/drawing",
      "master"
    ),
    "https://raw.githubusercontent.com/01-edu/public/master/subjects/drawing/image.png"
  );
  assert.equal(
    resolveMarkdownImageSrc("javascript:alert(1)", "subjects/drawing/README.md", "subjects/drawing", "master"),
    null
  );

  const mdLink = resolveMarkdownLink(
    "audit/README.md",
    "subjects/drawing/README.md",
    "subjects/drawing",
    "master"
  );
  assert.equal(mdLink.kind, "markdown");
  assert.equal(mdLink.repoPath, "subjects/drawing/audit/README.md");

  const blockedLink = resolveMarkdownLink(
    "javascript:alert(1)",
    "subjects/drawing/README.md",
    "subjects/drawing",
    "master"
  );
  assert.equal(blockedLink.kind, "blocked");
  assert.equal(blockedLink.href, null);
});

test("extractMarkdownHeadings extracts unique heading slugs and skips code fences", () => {
  const md = [
    "## temperature_conv",
    "### Instructions",
    "```bash",
    "# Not a heading",
    "## Also inside code block",
    "```",
    "### Usage",
    "### Usage",
  ].join("\n");

  const headings = extractMarkdownHeadings(md);
  assert.deepEqual(headings, [
    { id: "temperature_conv", text: "temperature_conv", level: 2 },
    { id: "instructions", text: "Instructions", level: 3 },
    { id: "usage", text: "Usage", level: 3 },
    { id: "usage-1", text: "Usage", level: 3 },
  ]);
});

test("extractSubjectsPathFromAttr parses foundry/public subject paths", () => {
  assert.equal(
    extractSubjectsPathFromAttr("/markdown/foundry/public/subjects/drawing/README.md"),
    "subjects/drawing"
  );
  assert.equal(
    extractSubjectsPathFromAttr("https://github.com/01-edu/public/tree/master/subjects/ai/forest-prediction"),
    "subjects/ai/forest-prediction"
  );
  assert.equal(extractSubjectsPathFromAttr("https://example.com/other"), null);
});

test("resolveGithubSubject maps Piscine items accurately and prevents false cross-track matches", () => {
  // 1. Direct attrs.subject path
  const byAttr = resolveGithubSubject({
    itemName: "Custom Drawing Name",
    itemType: "raid",
    trackKey: "rust",
    attrs: { subject: "/markdown/foundry/public/subjects/drawing/README.md" },
    index: MOCK_INDEX,
  });
  assert.equal(byAttr.matched, true);
  assert.equal(byAttr.subjectDir, "subjects/drawing");
  assert.equal(byAttr.matchStrategy, "attrs-subject");

  // 2. Normalized Rust exercise name
  const rustEx = resolveGithubSubject({
    itemName: "Temperature Conv",
    itemType: "exercise",
    trackKey: "rust",
    index: MOCK_INDEX,
  });
  assert.equal(rustEx.matched, true);
  assert.equal(rustEx.subjectDir, "subjects/temperature_conv");

  // 3. Top-level preferred over mobile-dev for Rust/Go/JS
  const circleMatch = resolveGithubSubject({
    itemName: "circle",
    itemType: "exercise",
    trackKey: "rust",
    index: MOCK_INDEX,
  });
  assert.equal(circleMatch.matched, true);
  assert.equal(circleMatch.subjectDir, "subjects/circle");

  // 4. Go & JS Piscines
  assert.equal(
    resolveGithubSubject({
      itemName: "printalphabet",
      itemType: "exercise",
      trackKey: "go",
      index: MOCK_INDEX,
    }).subjectDir,
    "subjects/printalphabet"
  );
  assert.equal(
    resolveGithubSubject({
      itemName: "How 2 JS",
      itemType: "exercise",
      trackKey: "javascript",
      index: MOCK_INDEX,
    }).subjectDir,
    "subjects/how-2-js"
  );

  // 5. Track-specific Java directory match
  const javaMatch = resolveGithubSubject({
    itemName: "AdventureAbstract",
    itemType: "exercise",
    trackKey: "java",
    index: MOCK_INDEX,
  });
  assert.equal(javaMatch.matched, true);
  assert.equal(javaMatch.subjectDir, "subjects/java/piscine/AdventureAbstract");

  // 6. Never silently map Rust "Variables" quest to mobile-dev/variables or AI.GO/play-with-variables
  const unmatchedQuest = resolveGithubSubject({
    itemName: "Variables",
    itemType: "quest",
    trackKey: "rust",
    index: MOCK_INDEX,
  });
  assert.equal(unmatchedQuest.matched, false);
  assert.equal(unmatchedQuest.subjectDir, null);
  assert.equal(unmatchedQuest.matchStrategy, "unmatched");
});
