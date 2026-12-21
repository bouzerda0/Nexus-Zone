import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AUTH_REDIRECT, NAV_ITEMS, isNavItemActive } from "./navigation";

test("DEFAULT_AUTH_REDIRECT points to Hub", () => {
  assert.equal(DEFAULT_AUTH_REDIRECT, "/hub");
});

test("NAV_ITEMS puts Piscine and Projects in the expected order without Forum, Transit, Eats, or Map", () => {
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.name),
    ["Piscine", "Projects", "Habitat", "Spirit", "Talents", "Squads"]
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.path),
    ["/piscine", "/projects", "/habitat", "/spirit-arena", "/Talents", "/squads"]
  );
  const removed = new Set(["forum", "transit", "eats", "nexus map"]);
  for (const item of NAV_ITEMS) {
    assert.equal(removed.has(item.name.toLowerCase()), false);
  }
});

test("isNavItemActive matches exact and nested module routes cleanly", () => {
  assert.equal(isNavItemActive("/piscine", "/piscine"), true);
  assert.equal(isNavItemActive("/projects", "/projects"), true);
  assert.equal(isNavItemActive("/projects/lem-in", "/projects"), true);
  assert.equal(isNavItemActive("/piscine/piscine-rust", "/piscine"), true);
  assert.equal(isNavItemActive("/piscine/piscine-rust/subject/3101", "/piscine"), true);
  assert.equal(isNavItemActive("/piscine/piscine-rust/exercise/31011", "/piscine"), true);
  assert.equal(isNavItemActive("/talents", "/Talents"), true);
  assert.equal(isNavItemActive("/piscine/habitat-like", "/habitat"), false);
  assert.equal(isNavItemActive("/hub", "/piscine"), false);
});
