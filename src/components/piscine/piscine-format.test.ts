import test from "node:test";
import assert from "node:assert/strict";
import {
  formatExerciseCount,
  formatNodeTitle,
  formatNodeTypeLabel,
  getRankTier,
  isExerciseNodeType,
} from "./piscine-format";

test("formatNodeTitle normalizes hyphens and underscores cleanly", () => {
  assert.equal(formatNodeTitle("checkpoint-01_rust"), "checkpoint 01 rust");
  assert.equal(formatNodeTitle("  only_a  "), "only a");
});

test("formatNodeTypeLabel maps GraphQL object types to clear roadmap labels", () => {
  assert.equal(formatNodeTypeLabel("quest"), "Quest");
  assert.equal(formatNodeTypeLabel("exam"), "Exam");
  assert.equal(formatNodeTypeLabel("checkpoint"), "Exam");
  assert.equal(formatNodeTypeLabel("raid"), "Raid");
  assert.equal(formatNodeTypeLabel("project"), "Project");
  assert.equal(formatNodeTypeLabel("module-exercise"), "Exercise");
});

test("isExerciseNodeType accurately distinguishes exercises from subjects", () => {
  assert.equal(isExerciseNodeType("exercise"), true);
  assert.equal(isExerciseNodeType("module-exercise"), true);
  assert.equal(isExerciseNodeType("quest"), false);
  assert.equal(isExerciseNodeType("exam"), false);
});

test("getRankTier highlights top 3 cleanly and formatExerciseCount pluralizes", () => {
  assert.equal(getRankTier(1), "gold");
  assert.equal(getRankTier(2), "silver");
  assert.equal(getRankTier(3), "bronze");
  assert.equal(getRankTier(4), "standard");
  assert.equal(formatExerciseCount(0), "");
  assert.equal(formatExerciseCount(1), "1 exercise");
  assert.equal(formatExerciseCount(6), "6 exercises");
});
