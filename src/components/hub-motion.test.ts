import test from "node:test";
import assert from "node:assert/strict";
import { computeNormalizedPointer, computeTiltDegrees } from "./hub-motion";

test("computeNormalizedPointer returns center neutral coordinates", () => {
  const result = computeNormalizedPointer(200, 230, {
    left: 100,
    top: 100,
    width: 200,
    height: 260,
  });

  assert.deepEqual(result, { x: 0, y: 0, glowX: 50, glowY: 50 });
});

test("computeNormalizedPointer clamps out-of-bounds coordinates safely", () => {
  const topLeft = computeNormalizedPointer(0, 0, {
    left: 100,
    top: 100,
    width: 200,
    height: 260,
  });
  assert.deepEqual(topLeft, { x: -0.5, y: -0.5, glowX: 0, glowY: 0 });

  const bottomRight = computeNormalizedPointer(999, 999, {
    left: 100,
    top: 100,
    width: 200,
    height: 260,
  });
  assert.deepEqual(bottomRight, { x: 0.5, y: 0.5, glowX: 100, glowY: 100 });
});

test("computeNormalizedPointer handles zero-sized rect gracefully", () => {
  const result = computeNormalizedPointer(150, 150, {
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });
  assert.deepEqual(result, { x: 0, y: 0, glowX: 50, glowY: 50 });
});

test("computeTiltDegrees maps pointer quadrants to expected 3D tilt angles", () => {
  assert.deepEqual(computeTiltDegrees(0, 0, 10), { rotateX: 0, rotateY: 0 });
  assert.deepEqual(computeTiltDegrees(-0.5, -0.5, 10), { rotateX: 10, rotateY: -10 });
  assert.deepEqual(computeTiltDegrees(0.5, 0.5, 10), { rotateX: -10, rotateY: 10 });
});
