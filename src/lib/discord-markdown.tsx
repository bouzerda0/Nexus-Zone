import React from "react";

const CODE_BLOCK_RE = /```([\s\S]*?)```/g;

export interface RenderedContent {
  blocks: Array<{ kind: "code"; code: string } | { kind: "markdown"; text: string }>;
}

export function splitCodeBlocks(content: string): RenderedContent["blocks"] {
  const blocks: RenderedContent["blocks"] = [];
  let lastIndex = 0;
  for (const match of content.matchAll(CODE_BLOCK_RE)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      blocks.push({ kind: "markdown", text: content.slice(lastIndex, start) });
    }
    blocks.push({ kind: "code", code: match[1].replace(/^[a-zA-Z0-9_-]*\n/, "") });
    lastIndex = start + match[0].length;
  }
  if (lastIndex < content.length) {
    blocks.push({ kind: "markdown", text: content.slice(lastIndex) });
  }
  return blocks;
}

export function renderInlineMarkdown(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*)|(`[^`]+`)|(\n)|(- |\u2022 )|(https?:\/\/[^\s<]+)/g;
  let lastIndex = 0;
  let key = 0;

  const push = (node: React.ReactNode) => {
    nodes.push(<React.Fragment key={key++}>{node}</React.Fragment>);
  };

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) push(text.slice(lastIndex, start));
    const [full, bold, code, newline, bullet, url] = match;
    if (bold) {
      push(<strong className="font-semibold text-white">{bold.slice(2, -2)}</strong>);
    } else if (code) {
      push(
        <code className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[0.85em] text-cyan-200">
          {code.slice(1, -1)}
        </code>
      );
    } else if (newline) {
      push(<br />);
    } else if (bullet) {
      push(<span className="mr-1.5 text-teal-400">•</span>);
    } else if (url) {
      push(
        <a href={url} target="_blank" rel="noreferrer noopener" className="text-sky-400 underline decoration-sky-400/40 hover:text-sky-300">
          {url}
        </a>
      );
    }
    lastIndex = start + full.length;
  }
  if (lastIndex < text.length) push(text.slice(lastIndex));
  return nodes;
}
