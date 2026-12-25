import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AUTH_REDIRECT, NAV_ITEMS, isNavItemActive } from "./navigation";

test("DEFAULT_AUTH_REDIRECT points to Hub", () => {
  assert.equal(DEFAULT_AUTH_REDIRECT, "/hub");
});

test("NAV_ITEMS uses the exact 6-module order with unique accent colors", () => {
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.name),
    ["Project", "Squads", "Talents", "Piscines", "Spirit", "Habitat"]
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.path),
    ["/projects", "/squads", "/Talents", "/piscine", "/spirit-arena", "/habitat"]
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.color),
    ["#f97316", "#a855f7", "#3b82f6", "#06b6d4", "#10b981", "#eab308"]
  );
  assert.equal(new Set(NAV_ITEMS.map((item) => item.color)).size, 6);
  const removed = new Set(["forum", "transit", "eats", "nexus map"]);
  for (const item of NAV_ITEMS) {
    assert.equal(removed.has(item.name.toLowerCase()), false);
  }
});

test("isNavItemActive matches exact, nested, and alias module routes cleanly", () => {
  assert.equal(isNavItemActive("/piscine", "/piscine"), true);
  assert.equal(isNavItemActive("/piscines", "/piscine"), true);
  assert.equal(isNavItemActive("/projects", "/projects"), true);
  assert.equal(isNavItemActive("/project", "/projects"), true);
  assert.equal(isNavItemActive("/project/lem-in", "/projects"), true);
  assert.equal(isNavItemActive("/projects/lem-in", "/projects"), true);
  assert.equal(isNavItemActive("/piscine/piscine-rust", "/piscine"), true);
  assert.equal(isNavItemActive("/piscine/piscine-rust/subject/3101", "/piscine"), true);
  assert.equal(isNavItemActive("/piscine/piscine-rust/exercise/31011", "/piscine"), true);
  assert.equal(isNavItemActive("/spirit", "/spirit-arena"), true);
  assert.equal(isNavItemActive("/talents", "/Talents"), true);
  assert.equal(isNavItemActive("/piscine/habitat-like", "/habitat"), false);
  assert.equal(isNavItemActive("/hub", "/piscine"), false);
});

