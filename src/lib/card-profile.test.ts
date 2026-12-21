import test from "node:test";
import assert from "node:assert/strict";
import {
  CARD_BIO_MAX,
  CARD_CUSTOM_LINK_LABEL_MAX,
  CARD_CUSTOM_LINKS_MAX,
  CARD_HEADLINE_MAX,
  normalizeOptionalUrlInput,
  sanitizeStoredCardProfile,
  validateCardProfileInput,
  validateStrictHttpUrl,
} from "./card-profile.ts";

test("normalizeOptionalUrlInput prepends https:// only when no scheme is present", () => {
  assert.equal(normalizeOptionalUrlInput(""), "");
  assert.equal(normalizeOptionalUrlInput("github.com/ahamdi"), "https://github.com/ahamdi");
  assert.equal(normalizeOptionalUrlInput("https://ahamdi.dev"), "https://ahamdi.dev");
  assert.equal(normalizeOptionalUrlInput("http://example.com"), "http://example.com");
  assert.equal(normalizeOptionalUrlInput("javascript:alert(1)"), "javascript:alert(1)");
  assert.equal(normalizeOptionalUrlInput("data:text/html,hi"), "data:text/html,hi");
});

test("validateStrictHttpUrl rejects javascript:, data:, and invalid domains", () => {
  assert.deepEqual(validateStrictHttpUrl(""), { ok: true, value: null });
  assert.equal(validateStrictHttpUrl("javascript:alert(1)").ok, false);
  assert.equal(validateStrictHttpUrl("javascript:alert(1)", { allowAutoHttps: true }).ok, false);
  assert.equal(validateStrictHttpUrl("data:text/plain,abc", { allowAutoHttps: true }).ok, false);
  assert.equal(validateStrictHttpUrl("github.com/ahamdi", { allowAutoHttps: false }).ok, false);
  assert.deepEqual(
    validateStrictHttpUrl("github.com/ahamdi", { allowAutoHttps: true }),
    { ok: true, value: "https://github.com/ahamdi" }
  );
  assert.equal(validateStrictHttpUrl("https://localhost", { allowAutoHttps: false }).ok, false);
});

test("validateCardProfileInput enforces max lengths and max custom links", () => {
  const valid = validateCardProfileInput({
    headline: "  Full Stack Developer  ",
    bio: "  Building distributed apps at Zone01 Oujda.  ",
    githubUrl: "https://github.com/ahamdi",
    linkedinUrl: "https://linkedin.com/in/ahamdi",
    portfolioUrl: "https://ahamdi.dev",
    customLinks: [
      { label: "CV", url: "https://ahamdi.dev/cv.pdf" },
      { label: "X", url: "https://x.com/ahamdi" },
    ],
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data?.headline, "Full Stack Developer");
  assert.equal(valid.data?.customLinks.length, 2);

  const tooLong = validateCardProfileInput({
    headline: "x".repeat(CARD_HEADLINE_MAX + 1),
    bio: "y".repeat(CARD_BIO_MAX + 1),
    customLinks: Array.from({ length: CARD_CUSTOM_LINKS_MAX + 1 }, (_, i) => ({
      label: i === 0 ? "z".repeat(CARD_CUSTOM_LINK_LABEL_MAX + 1) : `Link ${i}`,
      url: "https://example.com",
    })),
  });
  assert.equal(tooLong.ok, false);
  assert.ok(tooLong.fieldErrors.headline);
  assert.ok(tooLong.fieldErrors.bio);
  assert.ok(tooLong.fieldErrors.customLinks);
  assert.ok(tooLong.fieldErrors["customLinks.0.label"]);
});

test("validateCardProfileInput rejects partial custom link rows missing label or url", () => {
  const missingLabel = validateCardProfileInput({
    customLinks: [{ label: "", url: "https://example.com" }],
  });
  assert.equal(missingLabel.ok, false);
  assert.ok(missingLabel.fieldErrors["customLinks.0.label"]);

  const blankRow = validateCardProfileInput({
    customLinks: [{ label: " ", url: " " }],
  });
  assert.equal(blankRow.ok, true);
  assert.deepEqual(blankRow.data?.customLinks, []);
});

test("sanitizeStoredCardProfile drops unsafe schemes defensively", () => {
  const clean = sanitizeStoredCardProfile("Ahamdi", {
    headline: "Systems Engineer",
    githubUrl: "javascript:alert(1)",
    portfolioUrl: "https://ahamdi.dev",
    customLinks: [
      { label: "Bad", url: "data:text/html,x" },
      { label: "Good", url: "https://x.com/ahamdi" },
    ],
  });
  assert.equal(clean.userLogin, "ahamdi");
  assert.equal(clean.githubUrl, null);
  assert.equal(clean.portfolioUrl, "https://ahamdi.dev/");
  assert.deepEqual(clean.customLinks, [{ label: "Good", url: "https://x.com/ahamdi" }]);
});
