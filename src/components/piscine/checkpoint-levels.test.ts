import test from "node:test";
import assert from "node:assert/strict";
import type { PiscineProgramNode } from "@/types/piscine";
import {
  extractLevelAndDifficulty,
  isCheckpointNodeType,
  sliceCheckpointIntoLevels,
} from "./checkpoint-levels";

function makeNode(
  overrides: Partial<PiscineProgramNode> & { id: number; name: string }
): PiscineProgramNode {
  return {
    key: `${overrides.id}-${overrides.index ?? 0}`,
    type: "exercise",
    index: 0,
    path: `/oujda/piscine-rust/checkpoint-01/${overrides.name}`,
    description: null,
    attrs: null,
    relationAttrs: null,
    validationHint: null,
    availabilityFrom: null,
    availabilityTo: null,
    xpAmount: null,
    userStatus: "not_attempted",
    userGrade: null,
    userAttempts: 0,
    userLastActivity: null,
    children: [],
    ...overrides,
  };
}

test("isCheckpointNodeType detects exam and checkpoint types", () => {
  assert.equal(isCheckpointNodeType("exam"), true);
  assert.equal(isCheckpointNodeType("checkpoint"), true);
  assert.equal(isCheckpointNodeType("Checkpoint-01"), true);
  assert.equal(isCheckpointNodeType("quest"), false);
  assert.equal(isCheckpointNodeType("raid"), false);
  assert.equal(isCheckpointNodeType(null), false);
});

test("extractLevelAndDifficulty reads relationAttrs and node attrs accurately", () => {
  const fromRel = extractLevelAndDifficulty({
    name: "min_and_max",
    relationAttrs: { difficulty: 2, level: 1 },
    attrs: { difficulty: 99 },
  });
  assert.deepEqual(fromRel, { level: 1, difficulty: 2 });

  const fromAttrs = extractLevelAndDifficulty({
    name: "flat_tree",
    attrs: { diff: "16", examLevel: "Level 8" },
  });
  assert.deepEqual(fromAttrs, { level: 8, difficulty: 16 });
});

test("Strategy 1: slices nested Level container sub-nodes cleanly", () => {
  const level2 = makeNode({
    id: 902,
    name: "Level 2",
    type: "level",
    index: 1,
    attrs: { difficulty: 4 },
    children: [
      makeNode({ id: 21, name: "reverse_it", userStatus: "validated" }),
      makeNode({ id: 22, name: "counting_words", userStatus: "not_attempted" }),
    ],
  });
  const level1 = makeNode({
    id: 901,
    name: "Level 1",
    type: "level",
    index: 0,
    attrs: { difficulty: 2 },
    children: [
      makeNode({ id: 11, name: "min_and_max", userStatus: "validated" }),
      makeNode({ id: 12, name: "count_factorial_steps", userStatus: "validated" }),
    ],
  });

  const slices = sliceCheckpointIntoLevels([level2, level1]);
  assert.equal(slices.length, 2);
  assert.equal(slices[0].levelNumber, 1);
  assert.equal(slices[0].difficulty, 2);
  assert.equal(slices[0].validatedCount, 2);
  assert.equal(slices[0].status, "completed");
  assert.equal(slices[0].orderOffset, 0);

  assert.equal(slices[1].levelNumber, 2);
  assert.equal(slices[1].difficulty, 4);
  assert.equal(slices[1].validatedCount, 1);
  assert.equal(slices[1].status, "in_progress");
  assert.equal(slices[1].orderOffset, 2);
});

test("Strategy 2: slices exercises using parentAttrs.levels configuration", () => {
  const children = [
    makeNode({ id: 1, name: "min_and_max", userStatus: "validated" }),
    makeNode({ id: 2, name: "reverse_it", userStatus: "validated" }),
    makeNode({ id: 3, name: "smallest" }),
  ];

  const slices = sliceCheckpointIntoLevels(children, {
    levels: [
      { level: 1, difficulty: 2, exercises: ["min_and_max"] },
      { level: 2, difficulty: 4, exercises: ["reverse_it", "smallest"] },
    ],
  });

  assert.equal(slices.length, 2);
  assert.deepEqual(
    slices[0].exercises.map((e) => e.name),
    ["min_and_max"]
  );
  assert.equal(slices[0].difficulty, 2);
  assert.deepEqual(
    slices[1].exercises.map((e) => e.name),
    ["reverse_it", "smallest"]
  );
  assert.equal(slices[1].difficulty, 4);
});

test("Strategy 3: slices Rust checkpoint exercises by ascending difficulty into Levels 1..N", () => {
  const exercises = [
    makeNode({ id: 1, name: "min_and_max", relationAttrs: { difficulty: 2 }, userStatus: "validated" }),
    makeNode({ id: 2, name: "count_factorial_steps", relationAttrs: { difficulty: 2 }, userStatus: "validated" }),
    makeNode({ id: 3, name: "matrix_multiplication", relationAttrs: { difficulty: 2 }, userStatus: "validated" }),
    makeNode({ id: 4, name: "reverse_it", relationAttrs: { difficulty: 4 }, userStatus: "validated" }),
    makeNode({ id: 5, name: "counting_words", relationAttrs: { difficulty: 4 }, userStatus: "validated" }),
    makeNode({ id: 6, name: "smallest", relationAttrs: { difficulty: 4 }, userStatus: "validated" }),
    makeNode({ id: 7, name: "modify_letter", relationAttrs: { difficulty: 4 }, userStatus: "validated" }),
    makeNode({ id: 8, name: "flat_tree", attrs: { difficulty: 16 }, userStatus: "in_progress" }),
  ];

  const slices = sliceCheckpointIntoLevels(exercises);
  assert.equal(slices.length, 3);

  assert.equal(slices[0].label, "Level 1");
  assert.equal(slices[0].difficulty, 2);
  assert.equal(slices[0].validatedCount, 3);
  assert.equal(slices[0].totalCount, 3);
  assert.equal(slices[0].status, "completed");

  assert.equal(slices[1].label, "Level 2");
  assert.equal(slices[1].difficulty, 4);
  assert.equal(slices[1].validatedCount, 4);
  assert.equal(slices[1].totalCount, 4);
  assert.equal(slices[1].orderOffset, 3);

  assert.equal(slices[2].label, "Level 3");
  assert.equal(slices[2].difficulty, 16);
  assert.equal(slices[2].status, "in_progress");
  assert.equal(slices[2].orderOffset, 7);
});

test("Strategy 4: slices exercises sharing object_child.index pools without inventing difficulty", () => {
  const exercises = [
    makeNode({ id: 1, name: "ex_a", index: 0, userStatus: "validated" }),
    makeNode({ id: 2, name: "ex_b", index: 0, userStatus: "validated" }),
    makeNode({ id: 3, name: "ex_c", index: 1 }),
    makeNode({ id: 4, name: "ex_d", index: 1 }),
  ];

  const slices = sliceCheckpointIntoLevels(exercises);
  assert.equal(slices.length, 2);
  assert.equal(slices[0].levelNumber, 1);
  assert.equal(slices[0].difficulty, null);
  assert.deepEqual(slices[0].exercises.map((e) => e.name), ["ex_a", "ex_b"]);
  assert.equal(slices[1].levelNumber, 2);
  assert.equal(slices[1].difficulty, null);
  assert.deepEqual(slices[1].exercises.map((e) => e.name), ["ex_c", "ex_d"]);
});

test("Strategy 5: sequential fallback slices flat unannotated checkpoints cleanly", () => {
  const flatSmall = [
    makeNode({ id: 1, name: "a", index: 0 }),
    makeNode({ id: 2, name: "b", index: 1 }),
    makeNode({ id: 3, name: "c", index: 2 }),
  ];
  const smallSlices = sliceCheckpointIntoLevels(flatSmall);
  assert.equal(smallSlices.length, 1);
  assert.equal(smallSlices[0].difficulty, null);

  const flatLarge = Array.from({ length: 7 }, (_, i) =>
    makeNode({ id: i + 1, name: `ex_${i + 1}`, index: i })
  );
  const largeSlices = sliceCheckpointIntoLevels(flatLarge);
  assert.equal(largeSlices.length, 3);
  assert.equal(largeSlices[0].exercises.length, 3);
  assert.equal(largeSlices[1].exercises.length, 3);
  assert.equal(largeSlices[2].exercises.length, 1);
  assert.equal(largeSlices[2].orderOffset, 6);
  assert.equal(largeSlices[0].difficulty, null);
});
