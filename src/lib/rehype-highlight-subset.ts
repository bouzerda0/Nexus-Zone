import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

let registered = false;

function ensureLanguagesRegistered(): void {
  if (registered) return;
  registered = true;

  hljs.registerLanguage("bash", bash);
  hljs.registerLanguage("c", c);
  hljs.registerLanguage("cpp", cpp);
  hljs.registerLanguage("css", css);
  hljs.registerLanguage("dockerfile", dockerfile);
  hljs.registerLanguage("go", go);
  hljs.registerLanguage("java", java);
  hljs.registerLanguage("javascript", javascript);
  hljs.registerLanguage("json", json);
  hljs.registerLanguage("markdown", markdown);
  hljs.registerLanguage("python", python);
  hljs.registerLanguage("rust", rust);
  hljs.registerLanguage("sql", sql);
  hljs.registerLanguage("typescript", typescript);
  hljs.registerLanguage("xml", xml);
  hljs.registerLanguage("yaml", yaml);

  hljs.registerAliases(["sh", "shell", "zsh"], { languageName: "bash" });
  hljs.registerAliases(["h"], { languageName: "c" });
  hljs.registerAliases(["cc", "cxx", "hpp", "c++"], { languageName: "cpp" });
  hljs.registerAliases(["docker"], { languageName: "dockerfile" });
  hljs.registerAliases(["golang"], { languageName: "go" });
  hljs.registerAliases(["js", "jsx", "mjs", "cjs"], { languageName: "javascript" });
  hljs.registerAliases(["md"], { languageName: "markdown" });
  hljs.registerAliases(["py"], { languageName: "python" });
  hljs.registerAliases(["rs"], { languageName: "rust" });
  hljs.registerAliases(["postgres", "postgresql"], { languageName: "sql" });
  hljs.registerAliases(["ts", "tsx"], { languageName: "typescript" });
  hljs.registerAliases(["html", "svg"], { languageName: "xml" });
  hljs.registerAliases(["yml"], { languageName: "yaml" });
}

interface HastText {
  type: "text";
  value: string;
}

interface HastElement {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: HastNode[];
}

interface HastRoot {
  type: "root";
  children: HastNode[];
}

type HastNode =
  | HastText
  | HastElement
  | { type: string; children?: HastNode[]; value?: string };

interface HljsEmitterNode {
  scope?: string;
  kind?: string;
  children?: Array<string | HljsEmitterNode>;
}

function getHastText(node: HastNode): string {
  if (node.type === "text") return "value" in node ? (node.value ?? "") : "";
  if ("children" in node && Array.isArray(node.children)) {
    return node.children.map(getHastText).join("");
  }
  return "";
}

function extractLanguage(properties: Record<string, unknown>): string | null {
  const raw = properties.className;
  const classes = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
    ? raw.split(/\s+/)
    : [];
  for (const cls of classes) {
    if (typeof cls === "string" && cls.startsWith("language-")) {
      const lang = cls.slice("language-".length).trim().toLowerCase();
      if (lang) return lang;
    }
  }
  return null;
}

function scopeToClassNames(scope: string): string[] {
  return scope
    .split(".")
    .filter(Boolean)
    .map((part, idx) => (idx === 0 ? `hljs-${part}` : `${part}_`));
}

function emitterToHast(items: Array<string | HljsEmitterNode>): HastNode[] {
  const out: HastNode[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      out.push({ type: "text", value: item });
      continue;
    }
    const children = emitterToHast(item.children ?? []);
    const scope = item.scope ?? item.kind;
    if (scope) {
      out.push({
        type: "element",
        tagName: "span",
        properties: { className: scopeToClassNames(scope) },
        children,
      });
    } else {
      out.push(...children);
    }
  }
  return out;
}

function walkTree(node: HastNode, parent: HastNode | null): void {
  if (
    node.type === "element" &&
    (node as HastElement).tagName === "code" &&
    parent?.type === "element" &&
    (parent as HastElement).tagName === "pre"
  ) {
    const codeEl = node as HastElement;
    const lang = extractLanguage(codeEl.properties ?? {});
    if (!lang || !hljs.getLanguage(lang)) return;

    const text = getHastText(codeEl);
    try {
      const result = hljs.highlight(text, {
        language: lang,
        ignoreIllegals: true,
      }) as unknown as { _emitter?: { rootNode?: HljsEmitterNode } };

      const rootChildren = result._emitter?.rootNode?.children;
      if (!Array.isArray(rootChildren)) return;

      const existing = Array.isArray(codeEl.properties.className)
        ? [...codeEl.properties.className]
        : typeof codeEl.properties.className === "string"
        ? codeEl.properties.className.split(/\s+/).filter(Boolean)
        : [];
      if (!existing.includes("hljs")) {
        existing.unshift("hljs");
      }
      codeEl.properties = { ...codeEl.properties, className: existing };
      codeEl.children = emitterToHast(rootChildren);
    } catch {
      // Leave unhighlighted plain code on any unexpected grammar failure
    }
    return;
  }

  if ("children" in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      walkTree(child, node);
    }
  }
}

export function rehypeHighlightSubset() {
  ensureLanguagesRegistered();
  return (tree: HastRoot) => {
    walkTree(tree, null);
  };
}
