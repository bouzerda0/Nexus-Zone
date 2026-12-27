import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_APP_STATUS } from "../../contracts/app-modules.js";
import { sanitizeLogText } from "./admin-log.js";
import { blockedReason } from "./app-status.js";
import { toCsv } from "./csv.js";
import { getEnvChecklist } from "./env-checklist.js";

test("CSV output quotes delimiters and neutralizes formulas but keeps numbers", () => {
  const csv = toCsv([
    { name: "=1+1", note: 'say "hi", ok', count: -5, when: new Date("2026-12-27T00:00:00Z"), none: null },
    { name: "@cmd", note: "two\nlines", count: 3, when: "+212 600", none: undefined },
  ]);
  assert.equal(
    csv,
    `name,note,count,when,none\r\n'=1+1,"say ""hi"", ok",-5,2026-12-27T00:00:00.000Z,\r\n'@cmd,"two\nlines",3,'+212 600,`
  );
  assert.equal(toCsv([]), "");
});

test("stored error text has credentials removed", () => {
  const jwt = `eyJ${"a".repeat(20)}.${"b".repeat(20)}.${"c".repeat(20)}`;
  const text = sanitizeLogText(
    `connect postgres://owner:hunter2@db.example/neondb failed Authorization: Bearer abcdefghijkl\npassword=letmein DISCORD_BOT_TOKEN="abc.def" ${jwt}\nparams: private@example.test`
  );
  for (const secret of ["hunter2", "abcdefghijkl", "letmein", "abc.def", jwt, "private@example.test"]) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.match(text, /^connect \[redacted\] failed/);
});

test("the environment checklist reports status and expiry, never values", (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  const exp = Math.floor(Date.parse("2026-01-01T00:00:00Z") / 1000);
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.c2ln`;
  process.env.JWT_SECRET = "sentinel-secret";
  process.env.ZONE01_COOKIE = `session=${token}`;
  delete process.env.CRON_SECRET;

  const checks = getEnvChecklist(Date.parse("2026-12-27T00:00:00Z"));
  const find = (name: string) => checks.find((item) => item.name === name);
  assert.equal(find("JWT_SECRET")?.status, "configured");
  assert.equal(find("CRON_SECRET")?.status, "missing");
  assert.equal(find("ZONE01_COOKIE")?.status, "expired");
  assert.equal(find("ZONE01_COOKIE")?.expiresAt, "2026-01-01T00:00:00.000Z");
  assert.doesNotMatch(JSON.stringify(checks), /sentinel-secret|eyJ/);
});

test("maintenance blocks everything and toggles block only their module", () => {
  assert.equal(blockedReason(DEFAULT_APP_STATUS, { trpcPath: "squads.list" }), null);
  const off = { ...DEFAULT_APP_STATUS, disabledModules: ["squads" as const, "projects" as const] };
  assert.match(blockedReason(off, { trpcPath: "squads.list" }) ?? "", /Squads/);
  assert.match(blockedReason(off, { apiPath: "/api/projects/x" }) ?? "", /Projects/);
  assert.equal(blockedReason(off, { trpcPath: "habitat.getListings" }), null);
  const maintenance = { ...DEFAULT_APP_STATUS, maintenance: { enabled: true, message: "Back soon" } };
  assert.equal(blockedReason(maintenance, { trpcPath: "habitat.getListings" }), "Back soon");
});
