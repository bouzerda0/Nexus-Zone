import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

export interface CopyButtonProps {
  value: string;
  label?: string;
  text?: string;
  copiedText?: string;
  size?: "sm" | "xs";
  className?: string;
  onCopied?: () => void;
}

async function copyTextToClipboard(value: string): Promise<boolean> {
  if (!value) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === "undefined") return false;

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

export function CopyButton({
  value,
  label = "Copy to clipboard",
  text,
  copiedText = "Copied",
  size = "xs",
  className = "",
  onCopied,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await copyTextToClipboard(value);
    if (!ok) return;

    setCopied(true);
    onCopied?.();
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  const iconSize = size === "sm" ? 13 : 12;
  const paddingClass =
    text !== undefined
      ? size === "sm"
        ? "px-3 py-1.5 text-xs"
        : "px-2 py-1 text-[11px]"
      : size === "sm"
        ? "p-1.5"
        : "p-1";

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      disabled={!value}
      title={copied ? copiedText : label}
      aria-label={copied ? `${label} (copied)` : label}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer touch-manipulation disabled:opacity-40 disabled:cursor-not-allowed ${paddingClass} ${
        copied
          ? "!border !border-emerald-500/30 !text-emerald-600 dark:!text-emerald-400 !bg-emerald-500/10"
          : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10"
      } ${className}`}
    >
      {copied ? (
        <>
          <Check size={iconSize} className="shrink-0" aria-hidden="true" />
          {text !== undefined && <span>{copiedText}</span>}
        </>
      ) : (
        <>
          <Copy size={iconSize} className="shrink-0" aria-hidden="true" />
          {text !== undefined && <span>{text}</span>}
        </>
      )}
    </button>
  );
}
