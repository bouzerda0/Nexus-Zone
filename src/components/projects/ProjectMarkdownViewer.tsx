import { Component, isValidElement, useMemo, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeHighlight from "rehype-highlight";
import { CopyButton } from "@/components/projects/CopyButton";

const SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    "details",
    "summary",
    "mark",
    "kbd",
    "sub",
    "sup",
    "s",
    "del",
  ],
  attributes: {
    ...defaultSchema.attributes,
    a: ["href", "title"],
    img: ["src", "alt", "title", "width", "height", "align"],
    code: [["className", /^language-[a-zA-Z0-9_+-]+$/]],
    th: ["align", "colSpan", "rowSpan"],
    td: ["align", "colSpan", "rowSpan"],
    p: ["align"],
    div: ["align"],
    details: ["open"],
    input: [["type", "checkbox"], ["checked", true, false], ["disabled", true, false]],
  },
  protocols: {
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
};

function extractReactText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractReactText).join("");
  if (isValidElement<{ children?: ReactNode }>(node) && node.props?.children !== undefined) {
    return extractReactText(node.props.children);
  }
  return "";
}

function detectCodeLanguage(children: ReactNode): string | null {
  const childArray = Array.isArray(children) ? children : [children];
  for (const child of childArray) {
    if (isValidElement<{ className?: string }>(child)) {
      const cls = child.props?.className || "";
      const match = cls.match(/language-([a-zA-Z0-9_+-]+)/);
      if (match) return match[1];
    }
  }
  return null;
}

function resolveRelativeUrl(target: string | undefined, baseRawUrl: string | null): string | null {
  if (!target) return null;
  const trimmed = target.trim();
  if (!trimmed) return null;
  // eslint-disable-next-line no-control-regex
  const stripped = trimmed.replace(/[\u0000-\u0020\u007F]+/g, "");
  if (stripped.startsWith("#")) return trimmed;

  const explicitScheme = stripped.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (explicitScheme) {
    const scheme = explicitScheme[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https" && scheme !== "mailto") return null;
    try {
      return new URL(trimmed).toString();
    } catch {
      return null;
    }
  }

  if (!baseRawUrl) return null;
  try {
    const base = new URL(baseRawUrl);
    // resolve relative to the README directory
    if (!base.pathname.endsWith("/")) {
      const idx = base.pathname.lastIndexOf("/");
      base.pathname = idx >= 0 ? `${base.pathname.slice(0, idx + 1)}` : "/";
    }
    return new URL(trimmed, base).toString();
  } catch {
    return null;
  }
}

function normalizeMarkdownNewlines(md: string): string {
  return md.replace(/\r\n?/g, "\n");
}

type SectionBlock = {
  key: string;
  level: number;
  heading: string;
  raw: string;
};

function splitMarkdownSections(markdown: string): SectionBlock[] {
  const src = normalizeMarkdownNewlines(markdown);
  const lines = src.split("\n");
  const sections: SectionBlock[] = [];
  let current: { level: number; heading: string; lines: string[] } | null = null;
  let preamble: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const flushCurrent = () => {
    if (!current) return;
    const raw = current.lines.join("\n").trimEnd();
    sections.push({
      key: `${sections.length}-${current.heading}`,
      level: current.level,
      heading: current.heading,
      raw,
    });
    current = null;
  };

  for (const line of lines) {
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[2];
      const char = marker[0];
      const len = marker.length;
      if (!inFence) {
        inFence = true;
        fenceChar = char;
        fenceLen = len;
      } else if (char === fenceChar && len >= fenceLen) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
    }

    const headingMatch = !inFence ? line.match(/^(#{1,6})\s+(.*)$/) : null;
    if (headingMatch) {
      const level = headingMatch[1].length;
      // Split on h1-h3 for practical "section copy" UX
      if (level <= 3) {
        if (!current && preamble.join("\n").trim().length > 0) {
          sections.push({
            key: "preamble",
            level: 0,
            heading: "Introduction",
            raw: preamble.join("\n").trimEnd(),
          });
          preamble = [];
        } else if (!current) {
          preamble = [];
        }
        flushCurrent();
        current = { level, heading: headingMatch[2].trim() || `Section ${sections.length + 1}`, lines: [line] };
        continue;
      }
    }

    if (current) current.lines.push(line);
    else preamble.push(line);
  }

  flushCurrent();
  if (sections.length === 0) {
    return [{ key: "full", level: 0, heading: "Subject", raw: src.trimEnd() }];
  }
  if (preamble.join("\n").trim().length > 0 && sections[0]?.key !== "preamble") {
    sections.unshift({ key: "preamble", level: 0, heading: "Introduction", raw: preamble.join("\n").trimEnd() });
  }
  return sections;
}

function MarkdownCodeBlock({ children }: { children: ReactNode }) {
  const rawCode = useMemo(() => extractReactText(children).replace(/\n$/, ""), [children]);
  const language = useMemo(() => detectCodeLanguage(children), [children]);

  return (
    <div className="group/code my-5 rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-[#0B1220] text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-white/[0.08] bg-white/[0.03] text-xs">
        <span className="font-mono text-[11px] font-medium text-slate-400">{language || "code"}</span>
        <CopyButton
          value={rawCode}
          label="Copy code"
          className="border-white/10 bg-white/[0.04] text-slate-200 hover:text-white hover:bg-white/[0.1]"
        />
      </div>
      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono m-0">{children}</pre>
    </div>
  );
}

function MarkdownTable({ children }: { children?: ReactNode }) {
  const tableText = useMemo(() => {
    const raw = extractReactText(children)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return raw;
  }, [children]);

  return (
    <div className="my-5">
      <div className="flex justify-end mb-1.5">
        <CopyButton value={tableText} label="Copy table" />
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/40 dark:bg-transparent">
        <table className="w-full text-left border-collapse text-sm min-w-[420px]">{children}</table>
      </div>
    </div>
  );
}

function MarkdownBlockquote({ children }: { children?: ReactNode }) {
  const text = useMemo(() => extractReactText(children).trim(), [children]);
  return (
    <div className="my-4 group/quote">
      <div className="flex justify-end mb-1">
        <CopyButton value={text} label="Copy quote" className="opacity-100 md:opacity-0 md:group-hover/quote:opacity-100 md:focus-within:opacity-100" />
      </div>
      <blockquote className="m-0 px-4 py-3 rounded-xl border-l-4 border-indigo-400/70 border-y border-r border-y-slate-200/80 border-r-slate-200/80 dark:border-y-white/[0.08] dark:border-r-white/[0.08] bg-slate-50/80 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300">
        {children}
      </blockquote>
    </div>
  );
}

function SubjectImage({
  src,
  alt,
  title,
  rawUrl,
}: {
  src?: string;
  alt?: string;
  title?: string;
  rawUrl: string | null;
}) {
  const resolved = useMemo(() => resolveRelativeUrl(src, rawUrl), [src, rawUrl]);
  if (!resolved) {
    return (
      <span className="my-4 inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-white/10 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-500 dark:text-slate-400">
        <span>{alt || src || "Image unavailable"}</span>
      </span>
    );
  }
  return (
    <img
      src={resolved}
      alt={alt || "Project subject image"}
      title={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="my-4 max-w-full rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/60 dark:bg-slate-950/60"
    />
  );
}

class MarkdownErrorBoundary extends Component<{ content: string; children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } { return { hasError: true }; }
  componentDidUpdate(prevProps: { content: string }) {
    if (prevProps.content !== this.props.content && this.state.hasError) this.setState({ hasError: false });
  }
  render() {
    if (this.state.hasError) {
      return (
        <pre className="whitespace-pre-wrap text-sm leading-relaxed font-mono text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 p-4 rounded-xl border border-slate-200/80 dark:border-white/[0.08]">
          {this.props.content}
        </pre>
      );
    }
    return this.props.children;
  }
}

export function ProjectMarkdownViewer({ content, rawUrl }: { content: string; rawUrl: string | null }) {
  const sections = useMemo(() => splitMarkdownSections(content), [content]);

  const components = useMemo(
    () => ({
      h1: ({ children }: { children?: ReactNode }) => (
        <h1 className="text-2xl md:text-[1.7rem] font-bold tracking-tight text-slate-900 dark:text-white mt-2 mb-4 pb-3 border-b border-slate-200/80 dark:border-white/[0.10]">
          {children}
        </h1>
      ),
      h2: ({ children }: { children?: ReactNode }) => (
        <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white mt-2 mb-3 pb-2 border-b border-slate-200/70 dark:border-white/[0.08]">
          {children}
        </h2>
      ),
      h3: ({ children }: { children?: ReactNode }) => (
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100 mt-5 mb-2">{children}</h3>
      ),
      h4: ({ children }: { children?: ReactNode }) => (
        <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100 mt-4 mb-2">{children}</h4>
      ),
      p: ({ children }: { children?: ReactNode }) => (
        <p className="text-[15px] leading-7 text-slate-700 dark:text-slate-300 my-3 [overflow-wrap:anywhere]">{children}</p>
      ),
      ul: ({ children }: { children?: ReactNode }) => (
        <ul className="my-3 pl-6 list-disc space-y-1.5 text-[15px] leading-7 text-slate-700 dark:text-slate-300">{children}</ul>
      ),
      ol: ({ children }: { children?: ReactNode }) => (
        <ol className="my-3 pl-6 list-decimal space-y-1.5 text-[15px] leading-7 text-slate-700 dark:text-slate-300">{children}</ol>
      ),
      li: ({ children }: { children?: ReactNode }) => <li className="[overflow-wrap:anywhere]">{children}</li>,
      hr: () => <hr className="my-6 border-slate-200/80 dark:border-white/[0.08]" />,
      blockquote: ({ children }: { children?: ReactNode }) => <MarkdownBlockquote>{children}</MarkdownBlockquote>,
      pre: ({ children }: { children?: ReactNode }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
      code: ({ className, children }: { className?: string; children?: ReactNode }) => {
        const isBlock = Boolean(className && /language-/.test(className));
        if (isBlock) return <code className={className}>{children}</code>;
        return (
          <code className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.08] text-indigo-700 dark:text-indigo-300 font-mono text-[0.88em] border border-slate-200/70 dark:border-white/[0.06]">
            {children}
          </code>
        );
      },
      table: ({ children }: { children?: ReactNode }) => <MarkdownTable>{children}</MarkdownTable>,
      thead: ({ children }: { children?: ReactNode }) => (
        <thead className="bg-slate-100/90 dark:bg-white/[0.05] text-slate-800 dark:text-slate-100">{children}</thead>
      ),
      tbody: ({ children }: { children?: ReactNode }) => <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">{children}</tbody>,
      tr: ({ children }: { children?: ReactNode }) => <tr className="align-top">{children}</tr>,
      th: ({ children }: { children?: ReactNode }) => (
        <th className="px-3.5 py-2.5 font-semibold border-b border-slate-200/80 dark:border-white/[0.10] [overflow-wrap:anywhere]">{children}</th>
      ),
      td: ({ children }: { children?: ReactNode }) => (
        <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300 [overflow-wrap:anywhere]">{children}</td>
      ),
      a: ({ href, title, children }: { href?: string; title?: string; children?: ReactNode }) => {
        const safeHref = resolveRelativeUrl(href, rawUrl);
        if (!safeHref) return <span className="underline decoration-dotted">{children}</span>;
        if (safeHref.startsWith("#")) {
          return <a href={safeHref} title={title} className="text-indigo-600 dark:text-indigo-400 hover:underline underline-offset-2">{children}</a>;
        }
        return (
          <a
            href={safeHref}
            title={title}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-600 dark:text-indigo-400 hover:underline underline-offset-2 [overflow-wrap:anywhere]"
          >
            {children}
          </a>
        );
      },
      img: ({ src, alt, title }: { src?: string; alt?: string; title?: string }) => (
        <SubjectImage src={src} alt={alt} title={title} rawUrl={rawUrl} />
      ),
      input: ({ type, checked }: { type?: string; checked?: boolean }) => {
        if (type === "checkbox") {
          return <input type="checkbox" checked={Boolean(checked)} readOnly className="mr-2 align-middle accent-indigo-600" aria-label={checked ? "Checked task" : "Unchecked task"} />;
        }
        return null;
      },
      strong: ({ children }: { children?: ReactNode }) => <strong className="font-semibold text-slate-900 dark:text-slate-100">{children}</strong>,
      em: ({ children }: { children?: ReactNode }) => <em className="italic">{children}</em>,
    }),
    [rawUrl]
  );

  return (
    <MarkdownErrorBoundary content={content}>
      <article className="max-w-[980px] text-slate-800 dark:text-slate-200 space-y-2">
        {sections.map((section) => (
          <section key={section.key} className="group/section relative">
            <div className="flex items-start justify-end mb-1">
              <CopyButton
                value={section.raw}
                label={section.level > 0 ? "Copy section" : "Copy intro"}
                className="opacity-100 md:opacity-0 md:group-hover/section:opacity-100 md:focus-within:opacity-100"
              />
            </div>
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeRaw, [rehypeSanitize, SANITIZE_SCHEMA], rehypeHighlight]}
              components={components as never}
            >
              {section.raw}
            </ReactMarkdown>
          </section>
        ))}
      </article>
    </MarkdownErrorBoundary>
  );
}
