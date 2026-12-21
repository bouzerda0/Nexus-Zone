import { Component, isValidElement, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, ExternalLink, FileImage } from "lucide-react";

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
    if (scheme !== "http" && scheme !== "https" && scheme !== "mailto") {
      return null;
    }
    try {
      return new URL(trimmed).toString();
    } catch {
      return null;
    }
  }

  if (!baseRawUrl) return null;
  try {
    return new URL(trimmed, baseRawUrl).toString();
  } catch {
    return null;
  }
}

function MarkdownCodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const rawCode = useMemo(() => extractReactText(children).replace(/\n$/, ""), [children]);
  const language = useMemo(() => detectCodeLanguage(children), [children]);

  const handleCopy = async () => {
    if (!rawCode) return;
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write unavailable
    }
  };

  return (
    <div className="my-5 rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-[#0B1220] text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.08] bg-white/[0.03] text-xs">
        <span className="font-mono text-[11px] font-medium text-slate-400">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code snippet"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check size={12} className="text-emerald-400" aria-hidden="true" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono m-0">
        {children}
      </pre>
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
  const [failed, setFailed] = useState(false);
  const resolved = useMemo(() => resolveRelativeUrl(src, rawUrl), [src, rawUrl]);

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
            className="text-indigo-500 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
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

export function ProjectMarkdownViewer({
  content,
  rawUrl,
}: {
  content: string;
  rawUrl: string | null;
}) {
  const components = useMemo(
    () => ({
      h1: ({ children }: { children?: ReactNode }) => (
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-2 mb-4 pb-2.5 border-b border-slate-200/80 dark:border-white/[0.08]">
          {children}
        </h1>
      ),
      h2: ({ children }: { children?: ReactNode }) => (
        <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white mt-8 mb-3 pb-1.5 border-b border-slate-200/70 dark:border-white/[0.07]">
          {children}
        </h2>
      ),
      h3: ({ children }: { children?: ReactNode }) => (
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100 mt-6 mb-2">
          {children}
        </h3>
      ),
      p: ({ children }: { children?: ReactNode }) => (
        <p className="text-[15px] leading-[1.7] text-slate-700 dark:text-slate-300 my-3">
          {children}
        </p>
      ),
      ul: ({ children }: { children?: ReactNode }) => (
        <ul className="my-3 pl-5 list-disc space-y-1.5 text-[15px] leading-[1.65] text-slate-700 dark:text-slate-300">
          {children}
        </ul>
      ),
      ol: ({ children }: { children?: ReactNode }) => (
        <ol className="my-3 pl-5 list-decimal space-y-1.5 text-[15px] leading-[1.65] text-slate-700 dark:text-slate-300">
          {children}
        </ol>
      ),
      blockquote: ({ children }: { children?: ReactNode }) => (
        <blockquote className="my-4 px-4 py-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300">
          {children}
        </blockquote>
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
          <code className="px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-white/[0.08] text-indigo-700 dark:text-indigo-300 font-mono text-[13px]">
            {children}
          </code>
        );
      },
      table: ({ children }: { children?: ReactNode }) => (
        <div className="my-5 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-white/[0.08]">
          <table className="w-full text-left border-collapse text-sm">{children}</table>
        </div>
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
        const safeHref = resolveRelativeUrl(href, rawUrl);
        if (!safeHref) {
          return <span className="underline decoration-dotted">{children}</span>;
        }
        if (safeHref.startsWith("#")) {
          return (
            <a
              href={safeHref}
              title={title}
              className="text-indigo-600 dark:text-indigo-400 hover:underline"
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
            className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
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
    [rawUrl]
  );

  return (
    <div className="nexus-markdown max-w-none prose-slate dark:prose-invert">
      <MarkdownErrorBoundary content={content}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[
            rehypeRaw,
            [rehypeSanitize, SANITIZE_SCHEMA],
            [rehypeHighlight, { detect: true, ignoreMissing: true }],
          ]}
          components={components as Record<string, unknown>}
        >
          {content}
        </ReactMarkdown>
      </MarkdownErrorBoundary>
    </div>
  );
}
