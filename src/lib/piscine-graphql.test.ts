import test from "node:test";
import assert from "node:assert/strict";
import {
  detectPiscineTech,
  computeDuration,
  normalizeAvatarUrl,
  parseAttrs,
  inferSessionStatus,
  isRegularCursusEvent,
  isPiscineRelatedEvent,
  isRootPiscineEvent,
  buildValidationHint,
  getProgramNodeRoute,
  extractObjectMetadata,
  collectObjectIdsFromTree,
  dedupeSubEventsAcrossSessions,
} from "./piscine-graphql";

test("detectPiscineTech recognizes known and dynamically discovered Piscines", () => {
  assert.deepEqual(detectPiscineTech("Piscine Go", "/oujda/piscine-go"), {
    techKey: "go",
    techLabel: "Go",
    slug: "piscine-go",
  });
  assert.deepEqual(detectPiscineTech("Piscine JS", "/oujda/module/piscine-js"), {
    techKey: "javascript",
    techLabel: "JavaScript",
    slug: "piscine-js",
  });
  assert.deepEqual(detectPiscineTech("Piscine Rust", "/oujda/module/piscine-rust"), {
    techKey: "rust",
    techLabel: "Rust",
    slug: "piscine-rust",
  });
  const dynamic = detectPiscineTech("Piscine Elixir", "/oujda/module/piscine-elixir");
  assert.equal(dynamic.techLabel, "Elixir");
  assert.equal(dynamic.slug, "piscine-elixir");
});

test("isRegularCursusEvent, isPiscineRelatedEvent, and isRootPiscineEvent separate cursus, root piscines, and sub-events", () => {
  const cursus = { id: 1, path: "/oujda/module", object: { name: "Module", type: "module" } };
  const piscineGo = { id: 2, path: "/oujda/piscine-go", object: { name: "Piscine Go", type: "piscine" } };
  const piscineExam = { id: 3, path: "/oujda/piscine-go/exam-01", object: { name: "Exam 01", type: "exam" } };
  const piscineRaid = { id: 5, path: "/oujda/module/piscine-rust/raid-01", object: { name: "Raid 01", type: "raid" } };
  const untypedPathMatch = { id: 6, path: "/oujda/module/piscine-rust", object: { name: "Piscine Rust", type: "module" } };
  const piscineJs = { id: 4, path: "/oujda/module/piscine-js", object: { name: "piscine-js", type: "piscine" } };

  assert.equal(isRegularCursusEvent(cursus), true);
  assert.equal(isPiscineRelatedEvent(cursus), false);
  assert.equal(isRootPiscineEvent(cursus), false);

  assert.equal(isRegularCursusEvent(piscineGo), false);
  assert.equal(isPiscineRelatedEvent(piscineGo), true);
  assert.equal(isRootPiscineEvent(piscineGo), true);

  assert.equal(isPiscineRelatedEvent(piscineExam), true);
  assert.equal(isRootPiscineEvent(piscineExam), false);
  assert.equal(isRootPiscineEvent(piscineRaid), false);
  assert.equal(isRootPiscineEvent(untypedPathMatch), false);

  assert.equal(isRegularCursusEvent(piscineJs), false);
  assert.equal(isRootPiscineEvent(piscineJs), true);
});

test("computeDuration formats weeks and days cleanly and rejects invalid ranges", () => {
  assert.deepEqual(computeDuration("2025-01-01T00:00:00Z", "2025-01-29T00:00:00Z"), {
    durationDays: 28,
    durationLabel: "28 days (4 wks)",
  });
  assert.deepEqual(computeDuration("2025-01-01T00:00:00Z", "2025-01-04T00:00:00Z"), {
    durationDays: 3,
    durationLabel: "3 days",
  });
  assert.deepEqual(computeDuration(null, "2025-01-04T00:00:00Z"), {
    durationDays: null,
    durationLabel: null,
  });
  assert.deepEqual(computeDuration("2025-01-10T00:00:00Z", "2025-01-04T00:00:00Z"), {
    durationDays: null,
    durationLabel: null,
  });
});

test("inferSessionStatus distinguishes upcoming, active, completed, and unknown", () => {
  const futureStart = new Date(Date.now() + 7 * 86400_000).toISOString();
  const futureEnd = new Date(Date.now() + 14 * 86400_000).toISOString();
  const pastStart = new Date(Date.now() - 14 * 86400_000).toISOString();
  const pastEnd = new Date(Date.now() - 2 * 86400_000).toISOString();

  assert.equal(inferSessionStatus(futureStart, futureEnd), "upcoming");
  assert.equal(inferSessionStatus(pastStart, futureEnd), "active");
  assert.equal(inferSessionStatus(pastStart, pastEnd), "completed");
  assert.equal(inferSessionStatus(null, null), "unknown");
});

test("parseAttrs, buildValidationHint, and normalizeAvatarUrl handle real Hasura shapes", () => {
  assert.deepEqual(parseAttrs('{"language":"go","groupMin":2,"groupMax":4}'), {
    language: "go",
    groupMin: 2,
    groupMax: 4,
  });
  assert.equal(parseAttrs("{invalid"), null);

  assert.equal(
    buildValidationHint({ groupMin: 2, groupMax: 4, requiredAuditRatio: 1, language: "go" }),
    "Team: 2-4 • Min Audit Ratio: 1 • GO"
  );
  assert.equal(buildValidationHint(null), null);

  assert.equal(normalizeAvatarUrl(null, "alice"), null);
  assert.equal(normalizeAvatarUrl("abc123", "alice"), "https://learn.zone01oujda.ma/git/avatars/abc123");
  assert.equal(normalizeAvatarUrl("/git/avatars/abc", "alice"), "https://learn.zone01oujda.ma/git/avatars/abc");
  assert.equal(normalizeAvatarUrl("https://cdn.example.com/a.png", "alice"), "https://cdn.example.com/a.png");
});

test("getProgramNodeRoute maps subjects, checkpoints, and exercises using stable object IDs", () => {
  assert.equal(
    getProgramNodeRoute("piscine-rust", { id: 310, type: "quest" }),
    "/piscine/piscine-rust/subject/310"
  );
  assert.equal(
    getProgramNodeRoute("piscine-rust", { id: 320, type: "exam" }),
    "/piscine/piscine-rust/subject/320"
  );
  assert.equal(
    getProgramNodeRoute("piscine-rust", { id: 401, type: "exercise" }, 310),
    "/piscine/piscine-rust/exercise/401?parentId=310"
  );
  assert.equal(
    getProgramNodeRoute("piscine-rust", { id: 402, type: "module-exercise" }),
    "/piscine/piscine-rust/exercise/402"
  );
});

test("extractObjectMetadata extracts real instructions, requirements, files, functions, and specs", () => {
  const meta = extractObjectMetadata({
    description: "Learn Rust ownership and borrowing.",
    instructions: "Write a function that reverses a string.",
    subject: "/subjects/reverse_string/README.md",
    requirements: ["Compile with cargo build", "No panic"],
    constraints: "Zero unsafe blocks",
    allowedFunctions: ["std::mem::swap"],
    expectedFiles: ["src/lib.rs", "Cargo.toml"],
    language: "rust",
    validations: 2,
    xp: 2500,
    customTag: "memory",
  });

  assert.equal(meta.description, "Learn Rust ownership and borrowing.");
  assert.equal(meta.instructions, "Write a function that reverses a string.");
  assert.equal(meta.subjectUrl, "https://learn.zone01oujda.ma/subjects/reverse_string/README.md");
  assert.deepEqual(meta.requirements, ["Compile with cargo build", "No panic"]);
  assert.deepEqual(meta.constraints, ["Zero unsafe blocks"]);
  assert.deepEqual(meta.allowedFunctions, ["std::mem::swap"]);
  assert.deepEqual(meta.expectedFiles, ["src/lib.rs", "Cargo.toml"]);
  assert.equal(meta.technicalSpecs.some((s) => s.label === "Language" && s.value === "RUST"), true);
  assert.equal(meta.technicalSpecs.some((s) => s.label === "Required Validations" && s.value === "2"), true);
  assert.deepEqual(meta.extraAttributes, [{ key: "customTag", value: "memory" }]);
});

test("dedupeSubEventsAcrossSessions and collectObjectIdsFromTree never duplicate shared program items", () => {
  const deduped = dedupeSubEventsAcrossSessions([
    {
      eventId: 1,
      slug: "piscine-rust",
      name: "Piscine Rust",
      techKey: "rust",
      techLabel: "Rust",
      path: "/oujda/piscine-rust",
      description: null,
      startDate: null,
      endDate: null,
      durationLabel: null,
      durationDays: null,
      participantCount: 10,
      cohorts: [],
      objectId: 100,
      objectType: "piscine",
      attrs: null,
      registrationStart: null,
      registrationEnd: null,
      status: "completed",
      currentUserEnrolled: false,
      currentUserLevel: null,
      subEvents: [
        {
          id: 11,
          path: "/oujda/piscine-rust/checkpoint-01",
          createdAt: null,
          endAt: null,
          parentId: 1,
          objectId: 5001,
          name: "Checkpoint 01 Rust",
          type: "exam",
          attrs: null,
        },
      ],
    },
    {
      eventId: 2,
      slug: "piscine-rust",
      name: "Piscine Rust",
      techKey: "rust",
      techLabel: "Rust",
      path: "/oujda/piscine-rust",
      description: null,
      startDate: null,
      endDate: null,
      durationLabel: null,
      durationDays: null,
      participantCount: 20,
      cohorts: [],
      objectId: 100,
      objectType: "piscine",
      attrs: null,
      registrationStart: null,
      registrationEnd: null,
      status: "active",
      currentUserEnrolled: true,
      currentUserLevel: 5,
      subEvents: [
        {
          id: 22,
          path: "/oujda/piscine-rust/checkpoint-01",
          createdAt: null,
          endAt: null,
          parentId: 2,
          objectId: 5001,
          name: "Checkpoint 01 Rust",
          type: "exam",
          attrs: null,
        },
      ],
    },
  ]);

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].objectId, 5001);

  const ids = collectObjectIdsFromTree([
    {
      id: 10,
      key: "10-0",
      name: "Variables",
      type: "quest",
      index: 0,
      path: "/variables",
      description: null,
      attrs: null,
      validationHint: null,
      availabilityFrom: null,
      availabilityTo: null,
      xpAmount: null,
      userStatus: "not_attempted",
      userGrade: null,
      userAttempts: 0,
      userLastActivity: null,
      children: [
        {
          id: 11,
          key: "11-0",
          name: "Exercise 01",
          type: "exercise",
          index: 0,
          path: "/variables/ex01",
          description: null,
          attrs: null,
          validationHint: null,
          availabilityFrom: null,
          availabilityTo: null,
          xpAmount: null,
          userStatus: "validated",
          userGrade: 1,
          userAttempts: 1,
          userLastActivity: null,
          children: [],
        },
      ],
    },
  ]);
  assert.deepEqual(ids, [10, 11]);
});
