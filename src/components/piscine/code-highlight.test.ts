import test from "node:test";
import assert from "node:assert/strict";
import {
  formatJavaCode,
  getCursorLineColumn,
  toggleLineComments,
  tokenizeCode,
} from "./code-highlight";

function roundTrip(code: string, language: "rust" | "go" | "javascript" | "java"): string {
  return tokenizeCode(code, language)
    .map((line) => line.map((token) => token.text).join(""))
    .join("\n");
}

test("tokenizeCode preserves exact characters across Rust, Go, and JavaScript", () => {
  const rustSample = [
    "// single line comment",
    "#[derive(Debug)]",
    "pub fn min_and_max(nb_1: i32) -> (i32, i32) {",
    '    let msg = r#"raw "hello"\nworld"#;',
    '    println!("value = {}", nb_1);',
    "    /* multi-line",
    "       comment */",
    "    for idx in 0..10 {",
    "        let _x = idx;",
    "    }",
    "    todo!()",
    "}",
    "",
  ].join("\n");

  const goSample = [
    "package main",
    'import "fmt"',
    "",
    "func Add(a int, b int) int {",
    "\tmsg := `multi",
    "line raw`",
    "\tfmt.Println(msg)",
    "\treturn a + b",
    "}",
  ].join("\n");

  const jsSample = [
    "export async function sum(arr) {",
    "  const total = arr.reduce((acc, x) => acc + x, 0);",
    "  return `total=${total}`;",
    "}",
  ].join("\n");

  assert.equal(roundTrip(rustSample, "rust"), rustSample);
  assert.equal(roundTrip(goSample, "go"), goSample);
  assert.equal(roundTrip(jsSample, "javascript"), jsSample);
});

test("tokenizeCode assigns semantic kinds for Rust keywords, types, macros, strings, and comments", () => {
  const lines = tokenizeCode(
    'pub fn solve(n: i32) -> String { todo!(); } // note',
    "rust"
  );
  assert.equal(lines.length, 1);
  const tokens = lines[0];

  assert.ok(tokens.some((t) => t.kind === "keyword" && t.text === "pub"));
  assert.ok(tokens.some((t) => t.kind === "keyword" && t.text === "fn"));
  assert.ok(tokens.some((t) => t.kind === "function" && t.text === "solve"));
  assert.ok(tokens.some((t) => t.kind === "type" && t.text === "i32"));
  assert.ok(tokens.some((t) => t.kind === "type" && t.text === "String"));
  assert.ok(tokens.some((t) => t.kind === "macro" && t.text === "todo!"));
  assert.ok(tokens.some((t) => t.kind === "comment" && t.text === "// note"));
});

test("tokenizeCode recognizes Go types, backtick strings, and JS builtins", () => {
  const goLines = tokenizeCode("func f(r rune) string { return `ok` }", "go");
  assert.ok(goLines[0].some((t) => t.kind === "type" && t.text === "rune"));
  assert.ok(goLines[0].some((t) => t.kind === "string" && t.text === "`ok`"));

  const jsLines = tokenizeCode("const x = console.log(42, true);", "javascript");
  assert.ok(jsLines[0].some((t) => t.kind === "keyword" && t.text === "const"));
  assert.ok(jsLines[0].some((t) => t.kind === "builtin" && t.text === "console"));
  assert.ok(jsLines[0].some((t) => t.kind === "number" && t.text === "42"));
  assert.ok(jsLines[0].some((t) => t.kind === "builtin" && t.text === "true"));
});

test("tokenizeCode handles Java keywords, JDK types, @Annotations, text blocks, and round-trip", () => {
  const javaSample = [
    "import java.util.List;",
    "",
    "public class HelloWorld {",
    "    @Override",
    "    public String toString() {",
    '        String block = """',
    "        hello",
    '        """;',
    "        return block;",
    "    }",
    "}",
  ].join("\n");

  assert.equal(roundTrip(javaSample, "java"), javaSample);

  const tokens = tokenizeCode('@Override public List<String> solve(int n) { return null; }', "java")[0];
  assert.ok(tokens.some((t) => t.kind === "attribute" && t.text === "@Override"));
  assert.ok(tokens.some((t) => t.kind === "keyword" && t.text === "public"));
  assert.ok(tokens.some((t) => t.kind === "type" && t.text === "List"));
  assert.ok(tokens.some((t) => t.kind === "type" && t.text === "String"));
  assert.ok(tokens.some((t) => t.kind === "type" && t.text === "int"));
  assert.ok(tokens.some((t) => t.kind === "builtin" && t.text === "null"));
});

test("formatJavaCode normalizes 4-space indentation, blank lines, and is idempotent", () => {
  const messy = [
    "public class Demo {",
    "public static void main(String[] args) {",
    'if (args.length > 0) {',
    'System.out.println("{not a brace}");',
    "} else {",
    'System.out.println("none");',
    "}",
    "",
    "",
    "}",
    "}",
  ].join("\n");

  const expected = [
    "public class Demo {",
    "    public static void main(String[] args) {",
    "        if (args.length > 0) {",
    '            System.out.println("{not a brace}");',
    "        } else {",
    '            System.out.println("none");',
    "        }",
    "",
    "    }",
    "}",
    "",
  ].join("\n");

  const formatted = formatJavaCode(messy);
  assert.equal(formatted, expected);
  assert.equal(formatJavaCode(formatted), expected);
});

test("getCursorLineColumn computes 1-based line and column accurately", () => {
  const src = "fn main() {\n    let x = 1;\n}";
  assert.deepEqual(getCursorLineColumn(src, 0), { line: 1, column: 1 });
  assert.deepEqual(getCursorLineColumn(src, 11), { line: 1, column: 12 });
  assert.deepEqual(getCursorLineColumn(src, 12), { line: 2, column: 1 });
  assert.deepEqual(getCursorLineColumn(src, 16), { line: 2, column: 5 });
  assert.deepEqual(getCursorLineColumn(src, src.length), { line: 3, column: 2 });
});

test("toggleLineComments adds and removes // comments cleanly", () => {
  const src = "    let a = 1;\n    let b = 2;";
  const commented = toggleLineComments(src, 6, 20);
  assert.equal(commented.nextCode, "    // let a = 1;\n    // let b = 2;");

  const uncommented = toggleLineComments(
    commented.nextCode,
    commented.nextStart,
    commented.nextEnd
  );
  assert.equal(uncommented.nextCode, src);
});
