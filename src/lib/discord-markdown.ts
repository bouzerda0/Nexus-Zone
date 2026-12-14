export type DiscordInlineSpan =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; href: string };

export type DiscordBlock =
  | { type: "code"; lang: string; code: string }
  | { type: "list"; items: DiscordInlineSpan[][] }
  | { type: "paragraph"; spans: DiscordInlineSpan[] };

export function sanitizeSafeHttpUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (/[.,!?;:]$/.test(url)) {
    trailing = url.slice(-1) + trailing;
    url = url.slice(0, -1);
  }
  while (url.endsWith(")")) {
    const openCount = (url.match(/\(/g) || []).length;
    const closeCount = (url.match(/\)/g) || []).length;
    if (closeCount > openCount) {
      trailing = ")" + trailing;
      url = url.slice(0, -1);
    } else {
      break;
    }
  }
  return { url, trailing };
}

const INLINE_TOKEN_RE =
  /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<]+)|\*([^*\n]+)\*|(?<![a-zA-Z0-9])_([^_\n]+)_(?![a-zA-Z0-9])/g;

export function parseDiscordInline(text: string): DiscordInlineSpan[] {
  if (!text) return [];
  const spans: DiscordInlineSpan[] = [];
  let lastIndex = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) {
      spans.push({ type: "code", text: match[1] });
    } else if (match[2] !== undefined) {
      spans.push({ type: "bold", text: match[2] });
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const safeHref = sanitizeSafeHttpUrl(match[4]);
      if (safeHref) {
        spans.push({ type: "link", label: match[3], href: safeHref });
      } else {
        spans.push({ type: "text", text: match[3] });
      }
    } else if (match[5] !== undefined) {
      const { url, trailing } = trimTrailingUrlPunctuation(match[5]);
      const safeHref = sanitizeSafeHttpUrl(url);
      if (safeHref) {
        spans.push({ type: "link", label: url, href: safeHref });
        if (trailing) {
          spans.push({ type: "text", text: trailing });
        }
      } else {
        spans.push({ type: "text", text: match[5] });
      }
    } else if (match[6] !== undefined) {
      spans.push({ type: "italic", text: match[6] });
    } else if (match[7] !== undefined) {
      spans.push({ type: "italic", text: match[7] });
    }

    lastIndex = INLINE_TOKEN_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    spans.push({ type: "text", text: text.slice(lastIndex) });
  }

  return spans;
}

export function parseDiscordBlocks(markdown: string): DiscordBlock[] {
  if (!markdown || !markdown.trim()) return [];

  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: DiscordBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // 1. Fenced code block ```lang
    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && /^\s*```\s*$/.test(lines[i])) {
        i += 1;
      }
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    // 2. Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 3. Bullet list items (-, *, or •)
    if (/^\s*(?:[-*•])\s+/.test(line)) {
      const items: DiscordInlineSpan[][] = [];
      while (i < lines.length && /^\s*(?:[-*•])\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*(?:[-*•])\s+/, "");
        items.push(parseDiscordInline(itemText));
        i += 1;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    // 4. Paragraph lines (join consecutive non-blank, non-list, non-code lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*(?:[-*•])\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }

    if (paraLines.length > 0) {
      blocks.push({
        type: "paragraph",
        spans: parseDiscordInline(paraLines.join("\n")),
      });
    }
  }

  return blocks;
}
