import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGiteaRepoUrl,
  computeAuditCountdown,
  formatProjectTypeLabel,
  formatShortDeadline,
  sanitizeSafeIntraHttpUrl,
} from "./audit-details";

test("computeAuditCountdown distinguishes active, expiring_soon (<2h), expired, and completed states", () => {
  const now = Date.parse("2026-12-14T10:00:00Z");

  const active = computeAuditCountdown("2026-12-14T15:30:15Z", null, "pending", now);
  assert.equal(active.state, "active");
  assert.equal(active.label, "5h 30m 15s remaining");

  const expiring = computeAuditCountdown("2026-12-14T11:05:09Z", null, "pending", now);
  assert.equal(expiring.state, "expiring_soon");
  assert.equal(expiring.label, "1h 05m 09s remaining");

  const expired = computeAuditCountdown("2026-12-14T09:59:59Z", null, "pending", now);
  assert.equal(expired.state, "expired");
  assert.equal(expired.label, "Expired");

  const completed = computeAuditCountdown("2026-12-14T15:30:00Z", 1, "completed", now);
  assert.equal(completed.state, "completed");
  assert.equal(completed.label, "Completed");
});

test("buildGiteaRepoUrl derives safe Zone01 Gitea repository URLs", () => {
  assert.equal(
    buildGiteaRepoUrl("abouzerd", "/oujda/div-01/ascii-art-web", "ascii-art-web"),
    "https://learn.zone01oujda.ma/git/abouzerd/ascii-art-web"
  );
  assert.equal(buildGiteaRepoUrl("team", "/oujda/div-01/ascii-art-web"), null);
  assert.equal(buildGiteaRepoUrl("../bad", "/oujda/div-01/test"), null);
});

test("formatProjectTypeLabel, formatShortDeadline, and sanitizeSafeIntraHttpUrl handle edge cases cleanly", () => {
  assert.equal(formatProjectTypeLabel("exercise"), "Exercise");
  assert.equal(formatProjectTypeLabel(null), "Project");

  const now = Date.parse("2026-12-14T10:00:00Z");
  assert.equal(formatShortDeadline("2026-12-14T14:00:00Z", now), "4h left");
  assert.equal(formatShortDeadline("2026-12-14T09:00:00Z", now), "Expired");

  assert.equal(sanitizeSafeIntraHttpUrl("https://learn.zone01oujda.ma/a.png"), "https://learn.zone01oujda.ma/a.png");
  assert.equal(sanitizeSafeIntraHttpUrl("/git/avatars/abc"), "https://learn.zone01oujda.ma/git/avatars/abc");
  assert.equal(sanitizeSafeIntraHttpUrl("uploads/peer.png"), "https://learn.zone01oujda.ma/uploads/peer.png");
  assert.equal(sanitizeSafeIntraHttpUrl("raw_avatar_hash"), "https://learn.zone01oujda.ma/git/avatars/raw_avatar_hash");
  assert.equal(sanitizeSafeIntraHttpUrl("//evil.example.com/a.png"), null);
  assert.equal(sanitizeSafeIntraHttpUrl("javascript:alert(1)"), null);
});
