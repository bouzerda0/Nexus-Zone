import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROJECTS_URL_TEMPLATE,
  buildSlugCandidates,
  buildSubjectUrlForSlug,
  buildSubjectUrlVariantsForSlug,
  classifyProjectStatusBucket,
  compactProjectKey,
  filterProjectsList,
  formatProjectGrade,
  formatProjectXp,
  isPlaceholderTemplate,
  normalizeGithubSubjectTemplate,
  normalizeProjectSlug,
  sortProjectsByRelevance,
  toGithubWebUrl,
  validateProjectsUrlTemplate,
  type ProjectSummaryItem,
} from "./projects";

test("buildSlugCandidates generates exact, lowercase, kebab-case, and snake_case fallbacks", () => {
  assert.deepEqual(buildSlugCandidates("Real Time Forum"), [
    "Real Time Forum",
    "real time forum",
    "real-time-forum",
    "real_time_forum",
  ]);
  assert.deepEqual(buildSlugCandidates("ascii_art"), [
    "ascii_art",
    "ascii-art",
  ]);
  assert.deepEqual(buildSlugCandidates("../secret"), []);
});

test("validateProjectsUrlTemplate and normalizeGithubSubjectTemplate handle placeholders and standard github.com URLs", () => {
  assert.equal(isPlaceholderTemplate(DEFAULT_PROJECTS_URL_TEMPLATE), true);
  assert.equal(isPlaceholderTemplate("<PUT_YOUR_GITHUB_RAW_URL_HERE>/{slug}/README.md"), true);
  assert.equal(isPlaceholderTemplate(""), true);

  assert.equal(validateProjectsUrlTemplate("").valid, true);
  assert.equal(
    validateProjectsUrlTemplate("https://raw.githubusercontent.com/01-edu/public/master/subjects/{slug}/README.md").valid,
    true
  );

  const repoNormalized = normalizeGithubSubjectTemplate("https://github.com/01-edu/public");
  assert.equal(repoNormalized.valid, true);
  if (repoNormalized.valid) {
    assert.equal(repoNormalized.autoConverted, true);
    assert.equal(
      repoNormalized.template,
      "https://raw.githubusercontent.com/01-edu/public/main/{slug}/README.md"
    );
  }

  const treeNormalized = normalizeGithubSubjectTemplate(
    "https://github.com/01-edu/public/tree/master/subjects"
  );
  assert.equal(treeNormalized.valid, true);
  if (treeNormalized.valid) {
    assert.equal(treeNormalized.autoConverted, true);
    assert.equal(
      treeNormalized.template,
      "https://raw.githubusercontent.com/01-edu/public/master/subjects/{slug}/README.md"
    );
  }

  assert.equal(
    validateProjectsUrlTemplate("http://raw.githubusercontent.com/01-edu/public/master/{slug}/README.md").valid,
    false
  );
  assert.equal(
    validateProjectsUrlTemplate("https://127.0.0.1/subjects/{slug}/README.md").valid,
    false
  );
  assert.equal(
    validateProjectsUrlTemplate("https://169.254.169.254/latest/{slug}").valid,
    false
  );
  assert.equal(
    validateProjectsUrlTemplate("https://localhost:3000/{slug}/README.md").valid,
    false
  );
});

test("buildSubjectUrlForSlug & buildSubjectUrlVariantsForSlug handle README casing and main/master fallbacks", () => {
  assert.equal(buildSubjectUrlForSlug(DEFAULT_PROJECTS_URL_TEMPLATE, "lem-in"), null);
  assert.equal(buildSubjectUrlForSlug("<PUT_YOUR_GITHUB_RAW_URL_HERE>/{slug}/README.md", "lem-in"), null);
  assert.equal(
    buildSubjectUrlForSlug(
      "https://raw.githubusercontent.com/01-edu/public/master/subjects/{slug}/README.md",
      "lem-in"
    ),
    "https://raw.githubusercontent.com/01-edu/public/master/subjects/lem-in/README.md"
  );
  assert.equal(
    buildSubjectUrlForSlug(
      "https://raw.githubusercontent.com/01-edu/public/master/subjects",
      "go-reloaded"
    ),
    "https://raw.githubusercontent.com/01-edu/public/master/subjects/go-reloaded/README.md"
  );
  assert.deepEqual(
    buildSubjectUrlVariantsForSlug("https://github.com/01-edu/public", "0-shell"),
    [
      "https://raw.githubusercontent.com/01-edu/public/main/0-shell/README.md",
      "https://raw.githubusercontent.com/01-edu/public/main/0-shell/readme.md",
      "https://raw.githubusercontent.com/01-edu/public/master/0-shell/README.md",
      "https://raw.githubusercontent.com/01-edu/public/master/0-shell/readme.md",
    ]
  );
  assert.equal(
    toGithubWebUrl("https://raw.githubusercontent.com/01-edu/public/master/subjects/lem-in/README.md"),
    "https://github.com/01-edu/public/blob/master/subjects/lem-in/README.md"
  );
  assert.equal(compactProjectKey("0-shell"), compactProjectKey("0 Shell"));
  assert.equal(compactProjectKey("0_shell"), compactProjectKey("0 Shell"));
});

test("classifyProjectStatusBucket maps all 6 student relevance buckets accurately", () => {
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: true, pendingAuditCount: 1 }),
    "in_audit"
  );
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: true, groupStatus: "audit" }),
    "in_audit"
  );
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: true, groupStatus: "working" }),
    "in_progress"
  );
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: true, isDone: true, grade: 0 }),
    "retry_failed"
  );
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: true }),
    "next_in_programme"
  );
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: true, isDone: true, grade: 1.25 }),
    "completed"
  );
  assert.equal(
    classifyProjectStatusBucket({ inStudentProgramme: false }),
    "other_tracks"
  );
});

test("sortProjectsByRelevance and filterProjectsList order and filter cleanly", () => {
  const mk = (overrides: Partial<ProjectSummaryItem>): ProjectSummaryItem => ({
    objectId: 1,
    slug: "proj",
    title: "Project",
    programmeKey: "module",
    programmeLabel: "Cursus Module",
    inStudentProgramme: true,
    bucket: "next_in_programme",
    statusLabel: "Next in Programme",
    grade: null,
    isDone: false,
    xpEarned: 0,
    groupStatus: null,
    pendingAuditCount: 0,
    updatedAt: null,
    description: null,
    ...overrides,
  });

  const sorted = sortProjectsByRelevance([
    mk({ slug: "other", title: "Other", bucket: "other_tracks", inStudentProgramme: false, programmeKey: "piscine-js" }),
    mk({ slug: "done", title: "Done", bucket: "completed", isDone: true, grade: 1.2 }),
    mk({ slug: "next", title: "Next", bucket: "next_in_programme" }),
    mk({ slug: "fail", title: "Fail", bucket: "retry_failed", isDone: true, grade: 0 }),
    mk({ slug: "wip", title: "WIP", bucket: "in_progress", groupStatus: "working" }),
    mk({ slug: "audit", title: "Audit", bucket: "in_audit", groupStatus: "audit", pendingAuditCount: 1 }),
  ]);

  assert.deepEqual(
    sorted.map((p) => p.slug),
    ["audit", "wip", "fail", "next", "done", "other"]
  );

  assert.deepEqual(
    filterProjectsList(sorted, { statusFilter: "in_progress" }).map((p) => p.slug),
    ["audit", "wip"]
  );
  assert.deepEqual(
    filterProjectsList(sorted, { statusFilter: "failed" }).map((p) => p.slug),
    ["fail"]
  );
  assert.deepEqual(
    filterProjectsList(sorted, { statusFilter: "submitted" }).map((p) => p.slug),
    ["audit", "done"]
  );
  assert.deepEqual(
    filterProjectsList(sorted, { searchQuery: "wip", programmeFilter: "module" }).map((p) => p.slug),
    ["wip"]
  );
});

test("normalizeProjectSlug and formatting helpers behave predictably", () => {
  assert.equal(normalizeProjectSlug("Ascii Art Web"), "ascii-art-web");
  assert.equal(formatProjectXp(1500), "1.5 KB");
  assert.equal(formatProjectXp(2_500_000), "2.50 MB");
  assert.equal(formatProjectGrade(1), "1.0");
  assert.equal(formatProjectGrade(null), "—");
});
