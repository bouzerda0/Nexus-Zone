import test from "node:test";
import assert from "node:assert/strict";
import {
  getNotificationPromptMode,
  sanitizeNotificationPath,
  shouldShowNotificationPrompt,
} from "./browser-notifications.ts";

test("shouldShowNotificationPrompt only shows on first-time default permission", () => {
  assert.equal(
    shouldShowNotificationPrompt({
      supported: true,
      permission: "default",
      dismissed: false,
    }),
    true
  );

  assert.equal(
    shouldShowNotificationPrompt({
      supported: false,
      permission: "default",
      dismissed: false,
    }),
    false
  );

  assert.equal(
    shouldShowNotificationPrompt({
      supported: true,
      permission: "granted",
      dismissed: false,
    }),
    false
  );

  assert.equal(
    shouldShowNotificationPrompt({
      supported: true,
      permission: "denied",
      dismissed: false,
    }),
    false
  );

  assert.equal(
    shouldShowNotificationPrompt({
      supported: true,
      permission: "default",
      dismissed: true,
    }),
    false
  );
});

test("getNotificationPromptMode handles ask, iframe-blocked, browser-blocked, and hidden states", () => {
  assert.equal(
    getNotificationPromptMode({
      supported: true,
      permission: "default",
      dismissed: false,
      insideIframe: false,
    }),
    "ask"
  );
  assert.equal(
    getNotificationPromptMode({
      supported: true,
      permission: "denied",
      dismissed: false,
      insideIframe: true,
    }),
    "blocked_iframe"
  );
  assert.equal(
    getNotificationPromptMode({
      supported: true,
      permission: "denied",
      dismissed: false,
      insideIframe: false,
    }),
    "blocked_browser"
  );
  assert.equal(
    getNotificationPromptMode({
      supported: true,
      permission: "granted",
      dismissed: false,
      insideIframe: false,
    }),
    "hidden"
  );
  assert.equal(
    getNotificationPromptMode({
      supported: true,
      permission: "denied",
      dismissed: true,
      insideIframe: false,
    }),
    "hidden"
  );
});

test("sanitizeNotificationPath allows safe internal paths and rejects unsafe URLs", () => {
  assert.equal(sanitizeNotificationPath("/audits/42"), "/audits/42");
  assert.equal(sanitizeNotificationPath("  /hub?tab=news "), "/hub?tab=news");
  assert.equal(sanitizeNotificationPath("https://evil.example/phish"), "/hub");
  assert.equal(sanitizeNotificationPath("//evil.example/phish"), "/hub");
  assert.equal(sanitizeNotificationPath("/\\evil"), "/hub");
  assert.equal(sanitizeNotificationPath(""), "/hub");
  assert.equal(sanitizeNotificationPath(null), "/hub");
});
