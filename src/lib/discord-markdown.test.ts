import test from "node:test";
import assert from "node:assert/strict";
import {
  parseDiscordBlocks,
  parseDiscordInline,
  sanitizeSafeHttpUrl,
} from "./discord-markdown.js";

test("sanitizeSafeHttpUrl permits http/https and rejects javascript/data URLs", () => {
  assert.equal(sanitizeSafeHttpUrl("https://nexus-01.xyz/map"), "https://nexus-01.xyz/map");
  assert.equal(sanitizeSafeHttpUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeSafeHttpUrl("data:text/html,<script>"), null);
});

test("parseDiscordInline handles bold, inline code, markdown links, and raw URLs", () => {
  const spans = parseDiscordInline(
    "**Notice**: run `make test` and visit https://nexus-01.xyz. Also check [docs](https://learn.zone01oujda.ma) and [bad](javascript:alert(1))."
  );
  assert.ok(spans.some((s) => s.type === "bold" && s.text === "Notice"));
  assert.ok(spans.some((s) => s.type === "code" && s.text === "make test"));
  assert.ok(
    spans.some(
      (s) =>
        s.type === "link" &&
        s.label === "https://nexus-01.xyz" &&
        s.href === "https://nexus-01.xyz/"
    )
  );
  assert.ok(
    spans.some(
      (s) =>
        s.type === "link" &&
        s.label === "docs" &&
        s.href === "https://learn.zone01oujda.ma/"
    )
  );
  assert.equal(
    spans.some((s) => s.type === "link" && s.label === "bad"),
    false
  );
});

test("parseDiscordBlocks parses paragraphs, bullet lists, and fenced code blocks", () => {
  const blocks = parseDiscordBlocks(
    [
      "**Pool Week 3**",
      "- Bring laptop",
      "- Arrive by 09:00",
      "",
      "```bash",
      "npm run build",
      "```",
    ].join("\n")
  );
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, "paragraph");
  assert.equal(blocks[1].type, "list");
  if (blocks[1].type === "list") {
    assert.equal(blocks[1].items.length, 2);
  }
  assert.equal(blocks[2].type, "code");
  if (blocks[2].type === "code") {
    assert.equal(blocks[2].lang, "bash");
    assert.equal(blocks[2].code, "npm run build");
  }
});
