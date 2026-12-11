import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { RunnerLanguage } from "@contracts/piscine-runner";
import {
  getCursorLineColumn,
  toggleLineComments,
  tokenizeCode,
  type CodeTokenKind,
} from "./code-highlight";

interface CodeEditorSurfaceProps {
  id: string;
  value: string;
  onChange: (nextValue: string) => void;
  language: RunnerLanguage;
  placeholder: string;
  onRunShortcut?: () => void;
  onSubmitShortcut?: () => void;
  onSaveShortcut?: () => void;
  onFocusInside?: () => void;
  onCursorChange?: (cursor: { line: number; column: number }) => void;
  disabled?: boolean;
}

const TOKEN_CLASS_MAP: Record<CodeTokenKind, string> = {
  comment: "nexus-tok-comment",
  keyword: "nexus-tok-keyword",
  type: "nexus-tok-type",
  string: "nexus-tok-string",
  number: "nexus-tok-number",
  function: "nexus-tok-function",
  macro: "nexus-tok-macro",
  builtin: "nexus-tok-builtin",
  attribute: "nexus-tok-attribute",
  operator: "nexus-tok-operator",
  punctuation: "nexus-tok-punctuation",
  plain: "nexus-tok-plain",
};

export function CodeEditorSurface({
  id,
  value,
  onChange,
  language,
  placeholder,
  onRunShortcut,
  onSubmitShortcut,
  onSaveShortcut,
  onFocusInside,
  onCursorChange,
  disabled = false,
}: CodeEditorSurfaceProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [scrollPos, setScrollPos] = useState({ top: 0, left: 0 });
  const [activeLine, setActiveLine] = useState(1);

  const tokenizedLines = useMemo(
    () => tokenizeCode(value, language),
    [value, language]
  );

  const lineCount = tokenizedLines.length;

  const syncCursor = useCallback(
    (target: HTMLTextAreaElement) => {
      const cursor = getCursorLineColumn(target.value, target.selectionStart ?? 0);
      setActiveLine(cursor.line);
      onCursorChange?.(cursor);
    },
    [onCursorChange]
  );

  const handleScroll = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    setScrollPos({ top: el.scrollTop, left: el.scrollLeft });
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget;
    const indentUnit = language === "go" ? "\t" : "    ";

    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onSaveShortcut?.();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "Enter") {
      e.preventDefault();
      onSubmitShortcut?.();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      onRunShortcut?.();
      return;
    }

    // Toggle line comments with Cmd/Ctrl + /
    if ((e.metaKey || e.ctrlKey) && e.key === "/") {
      e.preventDefault();
      const res = toggleLineComments(
        value,
        target.selectionStart ?? 0,
        target.selectionEnd ?? 0
      );
      onChange(res.nextCode);
      requestAnimationFrame(() => {
        target.selectionStart = res.nextStart;
        target.selectionEnd = res.nextEnd;
        syncCursor(target);
      });
      return;
    }

    // Tab / Shift+Tab indent & outdent
    if (e.key === "Tab") {
      e.preventDefault();
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;

      if (start === end && !e.shiftKey) {
        const next = value.slice(0, start) + indentUnit + value.slice(end);
        onChange(next);
        requestAnimationFrame(() => {
          target.selectionStart = target.selectionEnd = start + indentUnit.length;
          syncCursor(target);
        });
        return;
      }

      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const rawLineEnd = value.indexOf("\n", end);
      const lineEnd = rawLineEnd === -1 ? value.length : rawLineEnd;
      const slice = value.slice(lineStart, lineEnd);
      const selectedLines = slice.split("\n");

      let firstDelta = 0;
      let totalDelta = 0;
      const updated = selectedLines.map((ln, idx) => {
        if (e.shiftKey) {
          let stripped = ln;
          if (ln.startsWith(indentUnit)) {
            stripped = ln.slice(indentUnit.length);
          } else if (ln.startsWith("\t")) {
            stripped = ln.slice(1);
          } else {
            stripped = ln.replace(/^ {1,4}/, "");
          }
          const diff = stripped.length - ln.length;
          if (idx === 0) firstDelta = diff;
          totalDelta += diff;
          return stripped;
        }
        const indented = indentUnit + ln;
        if (idx === 0) firstDelta = indentUnit.length;
        totalDelta += indentUnit.length;
        return indented;
      });

      const nextCode = value.slice(0, lineStart) + updated.join("\n") + value.slice(lineEnd);
      onChange(nextCode);
      requestAnimationFrame(() => {
        target.selectionStart = Math.max(lineStart, start + firstDelta);
        target.selectionEnd = Math.max(target.selectionStart, end + totalDelta);
        syncCursor(target);
      });
      return;
    }

    // Smart auto-indent on Enter
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const beforeCaretOnLine = value.slice(lineStart, start);
      const baseIndentMatch = beforeCaretOnLine.match(/^\s*/);
      const baseIndent = baseIndentMatch ? baseIndentMatch[0] : "";
      const extraIndent = beforeCaretOnLine.trimEnd().endsWith("{") ? indentUnit : "";
      const insertText = `\n${baseIndent}${extraIndent}`;
      const nextCode = value.slice(0, start) + insertText + value.slice(end);
      onChange(nextCode);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + insertText.length;
        syncCursor(target);
      });
    }
  };

  return (
    <div
      className="nexus-code-editor flex-1 min-h-0 flex bg-[#0b101b] text-slate-100 overflow-hidden select-text"
      data-testid="code-editor-surface"
    >
      {/* Synchronized Line-Number Gutter */}
      <div
        aria-hidden="true"
        className="w-12 border-r border-white/[0.07] bg-[#090d16] overflow-hidden shrink-0 select-none relative"
      >
        <div
          className="py-3.5 font-mono text-[12px] leading-6 tabular-nums"
          style={{
            transform: `translate3d(0, ${-scrollPos.top}px, 0)`,
          }}
        >
          {Array.from({ length: lineCount }, (_, idx) => {
            const lineNum = idx + 1;
            const isCurrent = lineNum === activeLine;
            return (
              <div
                key={lineNum}
                className={`h-6 px-2.5 text-right transition-colors ${
                  isCurrent
                    ? "bg-white/[0.05] text-cyan-300 font-semibold"
                    : "text-slate-500"
                }`}
              >
                {lineNum}
              </div>
            );
          })}
        </div>
      </div>

      {/* Layered Colorized Token Renderer + Transparent Caret Textarea */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        {/* Highlighted code backdrop (pointer-events-none, zero HTML injection) */}
        <div
          aria-hidden="true"
          data-testid="syntax-highlight-layer"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <pre
            className="m-0 py-3.5 px-3.5 font-mono text-[13px] leading-6 whitespace-pre min-w-full w-max"
            style={{
              tabSize: 4,
              fontVariantLigatures: "none",
              transform: `translate3d(${-scrollPos.left}px, ${-scrollPos.top}px, 0)`,
            }}
          >
            {tokenizedLines.map((tokens, lineIdx) => {
              const lineNum = lineIdx + 1;
              const isCurrent = lineNum === activeLine;
              return (
                <div
                  key={lineNum}
                  className={`h-6 min-w-full ${
                    isCurrent ? "bg-sky-400/[0.06]" : ""
                  }`}
                >
                  {tokens.length === 0 ? (
                    <span>{"\u200B"}</span>
                  ) : (
                    tokens.map((tok, tokIdx) => (
                      <span key={tokIdx} className={TOKEN_CLASS_MAP[tok.kind]}>
                        {tok.text}
                      </span>
                    ))
                  )}
                </div>
              );
            })}
          </pre>
        </div>

        {/* Interactive editable textarea aligned pixel-for-pixel above the token layer */}
        <textarea
          ref={textareaRef}
          id={id}
          data-testid="code-editor-textarea"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            syncCursor(e.currentTarget);
          }}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          onKeyUp={(e) => syncCursor(e.currentTarget)}
          onClick={(e) => syncCursor(e.currentTarget)}
          onSelect={(e) => syncCursor(e.currentTarget)}
          onFocus={(e) => {
            onFocusInside?.();
            syncCursor(e.currentTarget);
          }}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          placeholder={placeholder}
          style={{
            tabSize: 4,
            fontVariantLigatures: "none",
          }}
          className="nexus-code-textarea relative z-10 block w-full h-full resize-none bg-transparent py-3.5 px-3.5 text-[13px] leading-6 font-mono whitespace-pre overflow-auto focus:outline-none placeholder:text-slate-500/80"
        />
      </div>
    </div>
  );
}
