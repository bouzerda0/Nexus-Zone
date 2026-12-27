import { Component, isValidElement, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { rehypeHighlightSubset } from "@/lib/rehype-highlight-subset";
import { ExternalLink, FileImage } from "lucide-react";
import { CopyButton } from "@/components/CopyButton";
import {
  extractMarkdownHeadingSections,
  resolveZone01RelativeUrl,
} from "@/lib/projects";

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
    input: [
      ["type", "checkbox"],
      ["checked", true, false],
      ["disabled", true, false],
    ],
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

function tableNodeToMarkdown(tableEl: HTMLTableElement | null): string {
  if (!tableEl) return "";
  const rows = Array.from(tableEl.querySelectorAll("tr"));
  if (rows.length === 0) return "";

  const matrix = rows.map((row) =>
    Array.from(row.querySelectorAll("th, td")).map((cell) =>
      (cell.textContent ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|")
    )
  );
  const lines = matrix.map((cells) => `| ${cells.join(" | ")} |`);
  if (matrix.length > 0 && rows[0].querySelector("th")) {
    const sep = `| ${matrix[0].map(() => "---").join(" | ")} |`;
    lines.splice(1, 0, sep);
  }
  return lines.join("\n");
}

function MarkdownCodeBlock({ children }: { children: ReactNode }) {
  const rawCode = useMemo(() => extractReactText(children).replace(/\n$/, ""), [children]);
  const language = useMemo(() => detectCodeLanguage(children), [children]);

  return (
    <div className="my-5 rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-[#0B1220] text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.08] bg-white/[0.03] text-xs">
        <span className="font-mono text-[11px] font-medium text-slate-400">
          {language || "code"}
        </span>
        <CopyButton
          value={rawCode}
          label="Copy code snippet"
          text="Copy"
          className="text-slate-300 hover:text-white hover:bg-white/10"
        />
      </div>
      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono m-0">
        {children}
      </pre>
    </div>
  );
}

function MarkdownTableBlock({ children }: { children: ReactNode }) {
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [cachedMarkdown, setCachedMarkdown] = useState("");

  return (
    <div className="my-5 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-white/[0.08]">
      <div className="flex items-center justify-end px-2.5 py-1.5 border-b border-slate-200/70 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.02]">
        <CopyButton
          value={cachedMarkdown || extractReactText(children).trim()}
          label="Copy table as Markdown"
          text="Copy table"
          onCopied={() => {
            const md = tableNodeToMarkdown(tableRef.current);
            if (md) setCachedMarkdown(md);
          }}
        />
      </div>
      <table ref={tableRef} className="w-full text-left border-collapse text-sm">
        {children}
      </table>
    </div>
  );
}

function MarkdownBlockquote({ children }: { children: ReactNode }) {
  const rawText = useMemo(() => extractReactText(children).trim(), [children]);

  return (
    <blockquote className="my-4 px-4 py-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">{children}</div>
      {rawText && (
        <CopyButton
          value={rawText}
          label="Copy quote"
          className="mt-0.5 shrink-0"
        />
      )}
    </blockquote>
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
  const [failed, setFailed] = useState(false);
  const resolved = useMemo(() => resolveZone01RelativeUrl(src, rawUrl), [src, rawUrl]);

  if (!resolved || failed) {
    return (
      <span className="my-4 inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-white/10 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-500 dark:text-slate-400">
        <FileImage size={14} className="shrink-0" aria-hidden="true" />
        <span>{alt || src || "Subject image"}</span>
        {resolved && (
          <a
            href={resolved}
            target="_blank"
            rel="noopener noreferrer"
            className="text-orange-500 dark:text-orange-400 hover:underline inline-flex items-center gap-1"
          >
            <span>Open</span>
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        )}
      </span>
    );
  }

  return (
    <img
      src={resolved}
      alt={alt || "Project subject illustration"}
      title={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="my-4 max-w-full rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/60 dark:bg-slate-950/60"
    />
  );
}

class MarkdownErrorBoundary extends Component<
  { content: string; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { content: string }) {
    if (prevProps.content !== this.props.content && this.state.hasError) {
      this.setState({ hasError: false });
    }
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

function findSectionMarkdown(
  sections: ReturnType<typeof extractMarkdownHeadingSections>,
  level: number,
  nodeStartLine: number | undefined,
  headingText: string
): string {
  if (nodeStartLine !== undefined) {
    const exact = sections.find((s) => s.level === level && s.startLine === nodeStartLine);
    if (exact) return exact.rawMarkdown;
  }
  const cleanTarget = headingText.trim().toLowerCase();
  const byText = sections.find(
    (s) => s.level === level && s.headingText.toLowerCase() === cleanTarget
  );
  if (byText) return byText.rawMarkdown;
  return `${"#".repeat(level)} ${headingText.trim()}`;
}

export function ProjectMarkdownViewer({
  content,
  rawUrl,
}: {
  content: string;
  rawUrl: string | null;
}) {
  const sections = useMemo(() => extractMarkdownHeadingSections(content), [content]);

  const components = useMemo(
    () => ({
      h1: ({ children }: { children?: ReactNode }) => (
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-2 mb-4 pb-2.5 border-b border-slate-200/80 dark:border-white/[0.08]">
          {children}
        </h1>
      ),
      h2: ({
        children,
        node,
      }: {
        children?: ReactNode;
        node?: { position?: { start?: { line?: number } } };
      }) => {
        const headingText = extractReactText(children).trim();
        const sectionMarkdown = findSectionMarkdown(
          sections,
          2,
          node?.position?.start?.line,
          headingText
        );
        return (
          <div className="flex items-center justify-between gap-3 mt-8 mb-3 pb-1.5 border-b border-slate-200/70 dark:border-white/[0.07]">
            <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white m-0">
              {children}
            </h2>
            <CopyButton
              value={sectionMarkdown}
              label={`Copy section ${headingText || "heading"}`}
              className="shrink-0"
            />
          </div>
        );
      },
      h3: ({
        children,
        node,
      }: {
        children?: ReactNode;
        node?: { position?: { start?: { line?: number } } };
      }) => {
        const headingText = extractReactText(children).trim();
        const sectionMarkdown = findSectionMarkdown(
          sections,
          3,
          node?.position?.start?.line,
          headingText
        );
        return (
          <div className="flex items-center justify-between gap-3 mt-6 mb-2">
            <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100 m-0">
              {children}
            </h3>
            <CopyButton
              value={sectionMarkdown}
              label={`Copy section ${headingText || "heading"}`}
              className="shrink-0"
            />
          </div>
        );
      },
      h4: ({ children }: { children?: ReactNode }) => (
        <h4 className="text-[15px] font-semibold text-slate-900 dark:text-white mt-6 mb-2 pb-1 border-b border-slate-200/60 dark:border-white/[0.06]">
          {children}
        </h4>
      ),
      h5: ({ children }: { children?: ReactNode }) => (
        <h5 className="text-sm font-semibold text-slate-800 dark:text-slate-100 mt-4 mb-1.5">
          {children}
        </h5>
      ),
      h6: ({ children }: { children?: ReactNode }) => (
        <h6 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mt-3 mb-1">
          {children}
        </h6>
      ),
      p: ({ children }: { children?: ReactNode }) => (
        <p className="text-[15px] leading-[1.7] text-slate-700 dark:text-slate-300 my-3">
          {children}
        </p>
      ),
      ul: ({ className, children }: { className?: string; children?: ReactNode }) => {
        const isTaskList = Boolean(className?.includes("contains-task-list"));
        return (
          <ul
            className={
              isTaskList
                ? "my-3 pl-1 list-none space-y-2 text-[15px] leading-[1.65] text-slate-700 dark:text-slate-300"
                : "my-3 pl-5 list-disc space-y-1.5 text-[15px] leading-[1.65] text-slate-700 dark:text-slate-300"
            }
          >
            {children}
          </ul>
        );
      },
      li: ({ className, children }: { className?: string; children?: ReactNode }) => {
        const isTaskItem = Boolean(className?.includes("task-list-item"));
        return (
          <li className={isTaskItem ? "flex items-start gap-2.5 list-none" : undefined}>
            {children}
          </li>
        );
      },
      input: ({
        type,
        checked,
        disabled,
      }: {
        type?: string;
        checked?: boolean;
        disabled?: boolean;
      }) =>
        type === "checkbox" ? (
          <input
            type="checkbox"
            checked={Boolean(checked)}
            disabled={disabled ?? true}
            readOnly
            className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 dark:border-white/20 accent-orange-500"
          />
        ) : null,
      ol: ({ children }: { children?: ReactNode }) => (
        <ol className="my-3 pl-5 list-decimal space-y-1.5 text-[15px] leading-[1.65] text-slate-700 dark:text-slate-300">
          {children}
        </ol>
      ),
      blockquote: ({ children }: { children?: ReactNode }) => (
        <MarkdownBlockquote>{children}</MarkdownBlockquote>
      ),
      pre: ({ children }: { children?: ReactNode }) => (
        <MarkdownCodeBlock>{children}</MarkdownCodeBlock>
      ),
      code: ({
        className,
        children,
      }: {
        className?: string;
        children?: ReactNode;
      }) => {
        const isBlock = Boolean(className && /language-/.test(className));
        if (isBlock) {
          return <code className={className}>{children}</code>;
        }
        return (
          <code className="px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-white/[0.08] text-orange-700 dark:text-orange-300 font-mono text-[13px]">
            {children}
          </code>
        );
      },
      table: ({ children }: { children?: ReactNode }) => (
        <MarkdownTableBlock>{children}</MarkdownTableBlock>
      ),
      thead: ({ children }: { children?: ReactNode }) => (
        <thead className="bg-slate-100/80 dark:bg-white/[0.04] text-slate-800 dark:text-slate-200">
          {children}
        </thead>
      ),
      th: ({ children }: { children?: ReactNode }) => (
        <th className="px-3.5 py-2.5 font-semibold border-b border-slate-200/80 dark:border-white/[0.08]">
          {children}
        </th>
      ),
      td: ({ children }: { children?: ReactNode }) => (
        <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300 border-b border-slate-200/60 dark:border-white/[0.05]">
          {children}
        </td>
      ),
      a: ({
        href,
        title,
        children,
      }: {
        href?: string;
        title?: string;
        children?: ReactNode;
      }) => {
        const safeHref = resolveZone01RelativeUrl(href, rawUrl);
        if (!safeHref) {
          return <span className="underline decoration-dotted">{children}</span>;
        }
        if (safeHref.startsWith("#")) {
          return (
            <a
              href={safeHref}
              title={title}
              className="text-orange-600 dark:text-orange-400 hover:underline"
            >
              {children}
            </a>
          );
        }
        return (
          <a
            href={safeHref}
            title={title}
            target="_blank"
            rel="noopener noreferrer"
            className="text-orange-600 dark:text-orange-400 hover:underline inline-flex items-center gap-1"
          >
            <span>{children}</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        );
      },
      img: ({
        src,
        alt,
        title,
      }: {
        src?: string;
        alt?: string;
        title?: string;
      }) => <SubjectImage src={src} alt={alt} title={title} rawUrl={rawUrl} />,
      hr: () => <hr className="my-6 border-slate-200/80 dark:border-white/[0.08]" />,
    }),
    [rawUrl, sections]
  );

  return (
    <div className="nexus-markdown max-w-none prose-slate dark:prose-invert">
      <MarkdownErrorBoundary content={content}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[
            rehypeRaw,
            [rehypeSanitize, SANITIZE_SCHEMA],
            rehypeHighlightSubset,
          ]}
          components={components as Record<string, unknown>}
        >
          {content}
        </ReactMarkdown>
      </MarkdownErrorBoundary>
    </div>
  );
}
