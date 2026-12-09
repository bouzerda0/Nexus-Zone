import type { RunnerLanguage } from "@contracts/piscine-runner";

export type CodeTokenKind =
  | "comment"
  | "keyword"
  | "type"
  | "string"
  | "number"
  | "function"
  | "macro"
  | "builtin"
  | "attribute"
  | "operator"
  | "punctuation"
  | "plain";

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const RUST_KEYWORDS = new Set([
  "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else",
  "enum", "extern", "fn", "for", "if", "impl", "in", "let", "loop", "match",
  "mod", "move", "mut", "pub", "ref", "return", "self", "Self", "static",
  "struct", "super", "trait", "type", "unsafe", "use", "where", "while",
]);

const RUST_TYPES = new Set([
  "bool", "char", "str", "i8", "i16", "i32", "i64", "i128", "isize",
  "u8", "u16", "u32", "u64", "u128", "usize", "f32", "f64",
  "String", "Vec", "Option", "Result", "Box", "Rc", "Arc", "HashMap",
  "HashSet", "BTreeMap", "BTreeSet", "Cow", "Pin", "Slice", "Iterator",
]);

const RUST_BUILTINS = new Set([
  "true", "false", "Some", "None", "Ok", "Err", "Default", "Clone", "Copy",
  "Debug", "Display", "PartialEq", "Eq", "PartialOrd", "Ord", "From", "Into",
  "Send", "Sync", "Sized", "Drop",
]);

const GO_KEYWORDS = new Set([
  "break", "case", "chan", "const", "continue", "default", "defer", "else",
  "fallthrough", "for", "func", "go", "goto", "if", "import", "interface",
  "map", "package", "range", "return", "select", "struct", "switch", "type",
  "var",
]);

const GO_TYPES = new Set([
  "any", "bool", "byte", "comparable", "complex64", "complex128", "error",
  "float32", "float64", "int", "int8", "int16", "int32", "int64", "rune",
  "string", "uint", "uint8", "uint16", "uint32", "uint64", "uintptr",
]);

const GO_BUILTINS = new Set([
  "true", "false", "nil", "iota", "append", "cap", "clear", "close", "complex",
  "copy", "delete", "imag", "len", "make", "max", "min", "new", "panic",
  "print", "println", "real", "recover", "fmt", "os", "strings", "strconv", "math",
]);

const JS_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "delete", "do", "else", "export", "extends", "finally",
  "for", "from", "function", "if", "import", "in", "instanceof", "let", "new",
  "of", "return", "static", "super", "switch", "this", "throw", "try",
  "typeof", "var", "void", "while", "with", "yield",
]);

const JS_TYPES = new Set([
  "Array", "BigInt", "Boolean", "Date", "Error", "Function", "Map", "Math",
  "Number", "Object", "Promise", "RegExp", "Set", "String", "Symbol",
  "WeakMap", "WeakSet", "JSON", "Intl", "Uint8Array",
]);

const JS_BUILTINS = new Set([
  "true", "false", "null", "undefined", "NaN", "Infinity", "console",
  "parseInt", "parseFloat", "isNaN", "isFinite", "globalThis", "process",
]);

function getLanguageSets(language: RunnerLanguage) {
  switch (language) {
    case "rust":
      return { keywords: RUST_KEYWORDS, types: RUST_TYPES, builtins: RUST_BUILTINS };
    case "go":
      return { keywords: GO_KEYWORDS, types: GO_TYPES, builtins: GO_BUILTINS };
    case "javascript":
      return { keywords: JS_KEYWORDS, types: JS_TYPES, builtins: JS_BUILTINS };
  }
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function pushToken(line: CodeToken[], kind: CodeTokenKind, text: string) {
  if (!text) return;
  const prev = line[line.length - 1];
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    line.push({ kind, text });
  }
}

/**
 * Pure line-by-line tokenizer supporting Rust, Go, and JavaScript.
 * Guarantees exact character round-trip (`lines.map(l => l.map(t => t.text).join("")).join("\n") === normalized`).
 */
export function tokenizeCode(code: string, language: RunnerLanguage): CodeToken[][] {
  const normalized = code.replace(/\r\n/g, "\n");
  const { keywords, types, builtins } = getLanguageSets(language);
  const lines: CodeToken[][] = [[]];

  let i = 0;
  let inBlockComment = false;
  let expectFuncName = false;

  const currentLine = () => lines[lines.length - 1];

  const emitTextWithNewlines = (kind: CodeTokenKind, raw: string) => {
    const parts = raw.split("\n");
    for (let p = 0; p < parts.length; p++) {
      if (parts[p].length > 0) {
        pushToken(currentLine(), kind, parts[p]);
      }
      if (p < parts.length - 1) {
        lines.push([]);
      }
    }
  };

  const len = normalized.length;

  while (i < len) {
    const ch = normalized[i];

    if (ch === "\n") {
      lines.push([]);
      i += 1;
      continue;
    }

    if (inBlockComment) {
      const closeIdx = normalized.indexOf("*/", i);
      if (closeIdx === -1) {
        emitTextWithNewlines("comment", normalized.slice(i));
        i = len;
      } else {
        emitTextWithNewlines("comment", normalized.slice(i, closeIdx + 2));
        i = closeIdx + 2;
        inBlockComment = false;
      }
      continue;
    }

    // Whitespace run (single-line)
    if (ch === " " || ch === "\t" || ch === "\r") {
      let end = i + 1;
      while (end < len && (normalized[end] === " " || normalized[end] === "\t" || normalized[end] === "\r")) {
        end += 1;
      }
      pushToken(currentLine(), "plain", normalized.slice(i, end));
      i = end;
      continue;
    }

    // Line comment
    if (ch === "/" && normalized[i + 1] === "/") {
      const nlIdx = normalized.indexOf("\n", i);
      const end = nlIdx === -1 ? len : nlIdx;
      pushToken(currentLine(), "comment", normalized.slice(i, end));
      i = end;
      continue;
    }

    // Block comment
    if (ch === "/" && normalized[i + 1] === "*") {
      const closeIdx = normalized.indexOf("*/", i + 2);
      if (closeIdx === -1) {
        emitTextWithNewlines("comment", normalized.slice(i));
        inBlockComment = true;
        i = len;
      } else {
        emitTextWithNewlines("comment", normalized.slice(i, closeIdx + 2));
        i = closeIdx + 2;
      }
      continue;
    }

    // Rust attribute #[...] or #![...]
    if (language === "rust" && ch === "#" && (normalized[i + 1] === "[" || (normalized[i + 1] === "!" && normalized[i + 2] === "["))) {
      let depth = 0;
      let j = i + 1;
      if (normalized[j] === "!") j += 1;
      while (j < len) {
        if (normalized[j] === "[") depth += 1;
        else if (normalized[j] === "]") {
          depth -= 1;
          if (depth <= 0) {
            j += 1;
            break;
          }
        } else if (normalized[j] === "\n") {
          break;
        }
        j += 1;
      }
      pushToken(currentLine(), "attribute", normalized.slice(i, j));
      i = j;
      continue;
    }

    // Rust raw strings r"..." or r#"..."#
    if (language === "rust" && ch === "r") {
      let hashes = 0;
      let j = i + 1;
      while (j < len && normalized[j] === "#") {
        hashes += 1;
        j += 1;
      }
      if (j < len && normalized[j] === '"') {
        const closing = '"' + "#".repeat(hashes);
        const closeIdx = normalized.indexOf(closing, j + 1);
        const end = closeIdx === -1 ? len : closeIdx + closing.length;
        emitTextWithNewlines("string", normalized.slice(i, end));
        i = end;
        expectFuncName = false;
        continue;
      }
    }

    // Strings: ", ', `
    if (ch === '"' || ch === "'" || (ch === "`" && (language === "go" || language === "javascript"))) {
      // Rust lifetime `'a` / `'static` vs char literal `'x'`
      if (language === "rust" && ch === "'") {
        if (normalized[i + 1] && isIdentStart(normalized[i + 1]) && normalized[i + 2] !== "'") {
          let end = i + 2;
          while (end < len && isIdentPart(normalized[end])) end += 1;
          if (normalized[end] !== "'") {
            pushToken(currentLine(), "attribute", normalized.slice(i, end));
            i = end;
            expectFuncName = false;
            continue;
          }
        }
      }

      const quote = ch;
      let j = i + 1;
      while (j < len) {
        const cur = normalized[j];
        if (cur === "\\" && !(language === "go" && quote === "`")) {
          j += 2;
          continue;
        }
        if (cur === quote) {
          j += 1;
          break;
        }
        if (cur === "\n" && quote !== "`" && !(language === "rust" && quote === '"')) {
          break;
        }
        j += 1;
      }
      emitTextWithNewlines("string", normalized.slice(i, j));
      i = j;
      expectFuncName = false;
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      let end = i + 1;
      while (end < len && /[A-Za-z0-9_.]/.test(normalized[end])) {
        // Stop before `..` range operator in Rust (e.g., `0..10`)
        if (normalized[end] === "." && normalized[end + 1] === ".") break;
        end += 1;
      }
      pushToken(currentLine(), "number", normalized.slice(i, end));
      i = end;
      expectFuncName = false;
      continue;
    }

    // Identifiers, keywords, types, builtins, macros, functions
    if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < len && isIdentPart(normalized[end])) {
        end += 1;
      }
      const word = normalized.slice(i, end);

      // Rust macro invocation like println! or vec!
      if (language === "rust" && normalized[end] === "!" && normalized[end + 1] !== "=") {
        pushToken(currentLine(), "macro", `${word}!`);
        i = end + 1;
        expectFuncName = false;
        continue;
      }

      // Look ahead for `(` ignoring spaces
      let lookahead = end;
      while (lookahead < len && normalized[lookahead] === " ") {
        lookahead += 1;
      }
      const followedByParen = normalized[lookahead] === "(";

      let kind: CodeTokenKind = "plain";
      if (keywords.has(word)) {
        kind = "keyword";
        expectFuncName = word === "fn" || word === "func" || word === "function";
      } else if (expectFuncName) {
        kind = "function";
        expectFuncName = false;
      } else if (types.has(word)) {
        kind = "type";
      } else if (builtins.has(word)) {
        kind = "builtin";
      } else if (followedByParen) {
        kind = "function";
      } else if (word.length > 1 && /^[A-Z][A-Za-z0-9]*$/.test(word)) {
        kind = "type";
      }

      if (kind !== "keyword") {
        expectFuncName = false;
      }

      pushToken(currentLine(), kind, word);
      i = end;
      continue;
    }

    // Multi-char operators
    const twoChar = normalized.slice(i, i + 2);
    const threeChar = normalized.slice(i, i + 3);
    if (threeChar === "===" || threeChar === "!==" || threeChar === ">>=" || threeChar === "<<=") {
      pushToken(currentLine(), "operator", threeChar);
      i += 3;
      expectFuncName = false;
      continue;
    }
    if (
      twoChar === "->" ||
      twoChar === "=>" ||
      twoChar === "::" ||
      twoChar === ":=" ||
      twoChar === "==" ||
      twoChar === "!=" ||
      twoChar === "<=" ||
      twoChar === ">=" ||
      twoChar === "&&" ||
      twoChar === "||" ||
      twoChar === ".." ||
      twoChar === "<<" ||
      twoChar === ">>" ||
      twoChar === "+=" ||
      twoChar === "-=" ||
      twoChar === "*=" ||
      twoChar === "/=" ||
      twoChar === "??"
    ) {
      pushToken(currentLine(), "operator", twoChar);
      i += 2;
      expectFuncName = false;
      continue;
    }

    if ("+-*/%=<>!&|^~?:".includes(ch)) {
      pushToken(currentLine(), "operator", ch);
      i += 1;
      expectFuncName = false;
      continue;
    }

    if ("(){}[],.;".includes(ch)) {
      pushToken(currentLine(), "punctuation", ch);
      i += 1;
      expectFuncName = false;
      continue;
    }

    pushToken(currentLine(), "plain", ch);
    i += 1;
    expectFuncName = false;
  }

  return lines;
}

export function getCursorLineColumn(
  code: string,
  selectionStart: number
): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(selectionStart, code.length));
  const before = code.slice(0, clamped).replace(/\r\n/g, "\n");
  const lastNl = before.lastIndexOf("\n");
  if (lastNl === -1) {
    return { line: 1, column: before.length + 1 };
  }
  let lines = 1;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === "\n") lines += 1;
  }
  return {
    line: lines,
    column: before.length - lastNl,
  };
}

export function toggleLineComments(
  code: string,
  selectionStart: number,
  selectionEnd: number
): { nextCode: string; nextStart: number; nextEnd: number } {
  const lineStartIdx = code.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  const rawLineEndIdx = code.indexOf("\n", selectionEnd);
  const blockEndIdx = rawLineEndIdx === -1 ? code.length : rawLineEndIdx;

  const targetSlice = code.slice(lineStartIdx, blockEndIdx);
  const lines = targetSlice.split("\n");
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  const allCommented =
    nonEmptyLines.length > 0 && nonEmptyLines.every((l) => /^\s*\/\//.test(l));

  let startDelta = 0;
  let totalDelta = 0;

  const updated = lines.map((line, idx) => {
    if (allCommented) {
      const next = line.replace(/^(\s*)\/\/\s?/, "$1");
      const diff = next.length - line.length;
      if (idx === 0) startDelta = diff;
      totalDelta += diff;
      return next;
    }
    if (line.trim().length === 0) {
      return "// ";
    }
    const indentMatch = line.match(/^(\s*)(.*)$/);
    const indent = indentMatch ? indentMatch[1] : "";
    const rest = indentMatch ? indentMatch[2] : line;
    const next = `${indent}// ${rest}`;
    const diff = next.length - line.length;
    if (idx === 0) startDelta = diff;
    totalDelta += diff;
    return next;
  });

  const nextCode = code.slice(0, lineStartIdx) + updated.join("\n") + code.slice(blockEndIdx);
  const nextStart = Math.max(lineStartIdx, selectionStart + startDelta);
  const nextEnd = Math.max(nextStart, selectionEnd + totalDelta);

  return { nextCode, nextStart, nextEnd };
}
