import { isValidElement, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, ExternalLink, FileImage } from "lucide-react";
import {
  GITHUB_CONFIG,
  resolveMarkdownImageSrc,
  resolveMarkdownLink,
  sanitizeSafeUrl,
  slugifyHeading,
} from "@/lib/piscine-github";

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
    <div className="my-5 rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-[#0B1220] text-slate-100 overflow-hidden shadow-sm">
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
  width,
  height,
  activeFilePath,
  subjectDir,
  branch,
}: {
  src?: string;
  alt?: string;
  title?: string;
  width?: string | number;
  height?: string | number;
  activeFilePath: string | null;
  subjectDir: string | null;
  branch: string;
}) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = useMemo(
    () => resolveMarkdownImageSrc(src, activeFilePath, subjectDir, branch),
    [src, activeFilePath, subjectDir, branch]
  );

  if (!resolvedSrc || failed) {
    return (
      <span className="my-4 inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/50 dark:bg-slate-950/40 text-xs text-slate-500 dark:text-slate-400">
        <FileImage size={15} className="shrink-0 text-slate-400" aria-hidden="true" />
        <span>{alt || src || "Subject image"}</span>
        {resolvedSrc && (
          <a
            href={resolvedSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-600 dark:text-cyan-400 hover:underline inline-flex items-center gap-1"
          >
            <span>Open</span>
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        )}
      </span>
    );
  }

  return (
    <span className="block my-4">
      <img
        src={resolvedSrc}
        alt={alt || "Subject illustration"}
        title={title}
        width={width}
        height={height}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="max-w-full h-auto rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/60 dark:bg-slate-950/50 shadow-sm"
      />
    </span>
  );
}

export function SubjectMarkdownViewer({
  markdown,
  activeFilePath,
  subjectDir,
  branch = GITHUB_CONFIG.branch,
  onSelectRepoMarkdown,
}: {
  markdown: string;
  activeFilePath: string | null;
  subjectDir: string | null;
  branch?: string;
  onSelectRepoMarkdown?: (repoPath: string) => void;
}) {
  // Deterministic per-render heading slug counter matching extractMarkdownHeadings()
  const headingCounts = new Map<string, number>();
  const nextHeadingId = (children: ReactNode): string => {
    const base = slugifyHeading(extractReactText(children));
    const count = headingCounts.get(base) ?? 0;
    headingCounts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };

  return (
    <div className="nexus-markdown text-[15px] leading-[1.7] text-slate-700 dark:text-slate-200 max-w-[76ch] break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, SANITIZE_SCHEMA],
          [rehypeHighlight, { detect: true, ignoreMissing: true }],
        ]}
        urlTransform={(url) => sanitizeSafeUrl(url) ?? ""}
        components={{
          h1: ({ children }) => {
            const id = nextHeadingId(children);
            return (
              <h1
                id={id}
                className="scroll-mt-24 text-2xl sm:text-[1.65rem] font-semibold tracking-tight text-slate-900 dark:text-white mt-2 mb-4 pb-2.5 border-b border-slate-200/80 dark:border-white/[0.08]"
              >
                {children}
              </h1>
            );
          },
          h2: ({ children }) => {
            const id = nextHeadingId(children);
            return (
              <h2
                id={id}
                className="scroll-mt-24 text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-white mt-7 mb-3 pb-1.5 border-b border-slate-200/60 dark:border-white/[0.06]"
              >
                {children}
              </h2>
            );
          },
          h3: ({ children }) => {
            const id = nextHeadingId(children);
            return (
              <h3
                id={id}
                className="scroll-mt-24 text-base sm:text-[17px] font-semibold text-slate-900 dark:text-white mt-6 mb-2.5"
              >
                {children}
              </h3>
            );
          },
          h4: ({ children }) => {
            const id = nextHeadingId(children);
            return (
              <h4
                id={id}
                className="scroll-mt-24 text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-slate-100 mt-5 mb-2"
              >
                {children}
              </h4>
            );
          },
          h5: ({ children }) => {
            const id = nextHeadingId(children);
            return (
              <h5
                id={id}
                className="scroll-mt-24 text-sm font-semibold text-slate-800 dark:text-slate-200 mt-4 mb-1.5"
              >
                {children}
              </h5>
            );
          },
          h6: ({ children }) => {
            const id = nextHeadingId(children);
            return (
              <h6
                id={id}
                className="scroll-mt-24 text-xs font-semibold text-slate-600 dark:text-slate-300 mt-4 mb-1.5"
              >
                {children}
              </h6>
            );
          },
          p: ({ children }) => <p className="my-3.5 leading-[1.7]">{children}</p>,
          ul: ({ children }) => (
            <ul className="my-3.5 pl-6 list-disc space-y-1.5 marker:text-cyan-600 dark:marker:text-cyan-400">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3.5 pl-6 list-decimal space-y-1.5 marker:text-slate-500 dark:marker:text-slate-400 marker:font-medium">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-[1.65] pl-0.5">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-4 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-slate-950/40 px-4 py-3 text-sm text-slate-700 dark:text-slate-300 [&>p]:my-1.5">
              {children}
            </blockquote>
          ),
          hr: () => (
            <hr className="my-6 border-0 border-t border-slate-200/80 dark:border-white/[0.08]" />
          ),
          pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
          code: ({ className, children, ...props }) => {
            const isBlockCode =
              typeof className === "string" &&
              (className.includes("language-") || className.includes("hljs"));
            if (isBlockCode) {
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="px-1.5 py-0.5 rounded-md text-[0.86em] font-mono bg-slate-100 dark:bg-white/[0.08] text-cyan-700 dark:text-cyan-300 border border-slate-200/70 dark:border-white/[0.08] break-words"
                {...props}
              >
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-5 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-white/50 dark:bg-slate-950/35">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-slate-100/70 dark:bg-white/[0.04] border-b border-slate-200/80 dark:border-white/[0.08]">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2.5 border-t border-slate-200/70 dark:border-white/[0.06] text-slate-700 dark:text-slate-300 align-top">
              {children}
            </td>
          ),
          img: ({ src, alt, title, width, height }) => (
            <SubjectImage
              src={src}
              alt={alt}
              title={title}
              width={width}
              height={height}
              activeFilePath={activeFilePath}
              subjectDir={subjectDir}
              branch={branch}
            />
          ),
          a: ({ href, children }) => {
            const resolved = resolveMarkdownLink(href, activeFilePath, subjectDir, branch);
            if (resolved.kind === "blocked" || !resolved.href) {
              return <span className="text-slate-500">{children}</span>;
            }
            if (resolved.kind === "anchor") {
              const targetId = resolved.href.slice(1);
              return (
                <a
                  href={resolved.href}
                  onClick={(e) => {
                    const el = document.getElementById(targetId);
                    if (el) {
                      e.preventDefault();
                      el.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }}
                  className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium"
                >
                  {children}
                </a>
              );
            }
            if (resolved.kind === "markdown" && resolved.repoPath && onSelectRepoMarkdown) {
              return (
                <a
                  href={resolved.href}
                  onClick={(e) => {
                    e.preventDefault();
                    onSelectRepoMarkdown(resolved.repoPath!);
                  }}
                  className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium"
                >
                  {children}
                </a>
              );
            }
            return (
              <a
                href={resolved.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium inline-flex items-center gap-0.5"
              >
                <span>{children}</span>
                <ExternalLink size={11} className="inline shrink-0 opacity-70" aria-hidden="true" />
              </a>
            );
          },
          input: ({ type, checked, ...props }) => {
            if (type === "checkbox") {
              return (
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  disabled
                  readOnly
                  className="mr-2 align-middle rounded border-slate-300 dark:border-slate-600 accent-cyan-500"
                />
              );
            }
            return <input type={type} {...props} />;
          },
          details: ({ children }) => (
            <details className="my-4 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/40 dark:bg-slate-950/35 px-4 py-3 text-sm">
              {children}
            </details>
          ),
          summary: ({ children }) => (
            <summary className="cursor-pointer font-medium text-slate-900 dark:text-white select-none">
              {children}
            </summary>
          ),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
