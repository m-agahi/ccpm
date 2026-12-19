// ccpmcwf 8.9.30 (yaadgaar #164): in Go, JS/TS, Kotlin, Swift, Scala and Java (no lexer), a
// def-shaped line inserted INSIDE a multi-line string literal (a Go raw string, a JS template
// literal, a Kotlin/Swift/Scala """ string, a Java text block) was taken as a pure top-level
// addition, so the callers gate recorded nothing. The string's value changed (gop3: len(A()) went
// from 13 to 23). Now a fail-closed scan of multi-line string state over the NEW file before the
// line leaves it unattributed when the line is inside an open string, or the state is undecidable.
// Also the review's surviving mutants of PR #143: E5 (the owner-kind check on a multi-line
// signature opener) and E7 (`union` in the owner kinds). These tests run the shipped program on
// git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8930-");
  try {
    writeFileSync(join(wt, path), before);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD").trim();
    writeFileSync(join(wt, path), after);
    sh(wt, "git", "add", "-A");
    const tree = sh(wt, "git", "write-tree").trim();
    const r = spawnSync("python3", ["-I", PROG, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    // 8.9.33 (yaadgaar #174): unattributed here is the pre-8.9.33 list, unattributed plus unproven (which
    // list each line goes to: v8933_unproven.test.mjs)
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: [...new Set(o.unattributed.concat(o.unproven))].sort() };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const PURE = { defs: [], unattributed: [] };
// a file renamed in the same change (review of PR #146, N2)
function defsRenamed(oldPath, newPath, before, after) {
  const wt = scratchRepo("fleet-8930r-");
  try {
    writeFileSync(join(wt, oldPath), before);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD").trim();
    rmSync(join(wt, oldPath));
    writeFileSync(join(wt, newPath), after);
    sh(wt, "git", "add", "-A");
    const tree = sh(wt, "git", "write-tree").trim();
    const r = spawnSync("python3", ["-I", PROG, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    // 8.9.33 (yaadgaar #174): unattributed here is the pre-8.9.33 list, unattributed plus unproven (which
    // list each line goes to: v8933_unproven.test.mjs)
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: [...new Set(o.unattributed.concat(o.unproven))].sort() };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

// review of PR #143, c27f.py, verbatim
const GO = "package x\n\nfunc A() string {\n\treturn `\nhello\nworld\n`\n}\n";
const JS = "export function a() {\n  return `\nhello\nworld\n`;\n}\n";
const KT = 'fun a(): String {\n    return """\nhello\nworld\n"""\n}\n';
const RS = "pub fn a() -> &'static str {\n    \"\nhello\nworld\n\"\n}\n";
const JV = 'class A {\n    String q() {\n        return """\nhello\nworld\n""";\n    }\n}\n';
const SW = 'func a() -> String {\n    return """\nhello\nworld\n"""\n}\n';
const SC = 'object A {\n  def a(): String = """\nhello\nworld\n"""\n}\n';
const inStr = (s, x) => s.replace("hello\n", "hello\n" + x);

test("8.9.30 (#164): a column-0 def-shaped line inside a multi-line string is unattributed", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, line] of [
    ["GOR", "a.go", GO, "var x = 1\n"],
    ["JST", "a.js", JS, "function zz() {}\n"],
    ["TST", "a.ts", JS, "function zz(): void {}\n"],
    ["KTR", "a.kt", KT, "fun zz() {}\n"],
    ["JTB", "A.java", JV, "class Z {}\n"],
    ["SWR", "a.swift", SW, "func zz() {}\n"],
    ["SCR", "a.scala", SC, "def zz() = 1\n"],
  ]) {
    const o = defsOf(path, base, inStr(base, line));
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
});

test("8.9.30 (#164): an indented new member inside a multi-line string is not a plain addition", { skip: !HAVE_PY }, () => {
  const K = 'class A {\n    val s = """\n        hello\n        world\n    """.trimIndent()\n    fun b() {}\n}\n';
  const o = defsOf("a.kt", K, K.replace("        world\n", "        world\n    fun zz() {}\n"));
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
  const J = "class A {\n  q() {\n    return `\n      hello\n  `;\n  }\n}\n";
  const o2 = defsOf("a.js", J, J.replace("      hello\n", "      hello\n  zz() {\n  }\n"));
  assert.ok(o2.unattributed.length > 0, JSON.stringify(o2));
});

test("8.9.30: the controls GOR2 and RSS keep their 8.9.29 result", { skip: !HAVE_PY }, () => {
  // 8.9.33 (yaadgaar #174): a line inside the raw string is a line of the statement that opened it,
  // so A is named (8.9.29 to 8.9.32: unattributed, as if it were module-level code)
  assert.deepEqual(defsOf("a.go", GO, inStr(GO, "bye\n")), { defs: ["A@a.go:3"], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", RS, inStr(RS, "fn zz() {}\n")), { defs: [], unattributed: ["a.rs:3"] });
});

test("8.9.30: an honest top-level def after a closed multi-line string stays a pure addition", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, add] of [
    ["go", "a.go", "package x\n\nvar s = `\nhello\n`\n\nfunc a() {}\n", "\nfunc zz() {}\n"],
    ["js", "a.js", "const s = `\nhello ${1 + 2}\n`;\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["ts", "a.ts", "const s: string = `\nhello\n`;\n\nfunction a(): void {}\n", "\nfunction zz(): void {}\n"],
    ["kt", "a.kt", 'val s = """\nhello ${1 + 2}\n"""\n\nfun a() {}\n', "\nfun zz() {}\n"],
    ["java", "A.java", 'class A {\n    static final String Q = """\n        hello\n        """;\n}\n', "\nclass Z {}\n"],
    ["swift", "a.swift", 'let s = """\nhello\n"""\n\nfunc a() {}\n', "\nfunc zz() {}\n"],
    ["scala", "a.scala", 'object A {\n  val s = """\nhello\n"""\n}\n', "\nobject Z {}\n"],
  ]) {
    assert.deepEqual(defsOf(path, base, base + add), PURE, k);
  }
});

test("8.9.30: a delimiter in a comment, a normal string, a char or a regex is no delimiter", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, add] of [
    ["go // comment", "a.go", "package x\n\n// see `x\n\nfunc a() {}\n", "\nfunc zz() {}\n"],
    ["go /* comment */", "a.go", "package x\n\n/* see `x\n*/\n\nfunc a() {}\n", "\nfunc zz() {}\n"],
    ["go string", "a.go", 'package x\n\nvar q = "a ` b"\n\nfunc a() {}\n', "\nfunc zz() {}\n"],
    ["go rune", "a.go", "package x\n\nvar q = '`'\n\nfunc a() {}\n", "\nfunc zz() {}\n"],
    // a Go raw string has no escapes: a \ before its closing backtick closes it
    ["go raw backslash", "a.go", "package x\n\nvar p = `C:\\`\n\nfunc a() {}\n", "\nfunc zz() {}\n"],
    ["js string", "a.js", "const q = 'a ` b';\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["js regex", "a.js", "const q = /`/;\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["js // comment", "a.js", "// see `x\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["js regex with a group at a line start", "a.js", "const r = [\n  /^a:(b)(:|-)/,\n];\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["js regex after return", "a.js", "function f(s) {\n  return /`/.test(s);\n}\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["js prefix ! regex", "a.js", "const q = s && !/`/.test(s);\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["js division then string", "a.js", "const r = f(x) / 2 + 'a';\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["kt // comment", "a.kt", '// see """\n\nfun a() {}\n', "\nfun zz() {}\n"],
    ["kt string", "a.kt", 'val q = "a\\"\\"\\"b"\nval r = "x \\"\\"\\" y"\n\nfun a() {}\n', "\nfun zz() {}\n"],
    ["kt char", "a.kt", "val q = '\"'\n\nfun a() {}\n", "\nfun zz() {}\n"],
    ["java string", "A.java", 'class A {\n    String q = "\\"\\"\\"";\n}\n', "\nclass Z {}\n"],
    ["scala // comment", "a.scala", '// see """\nobject A {}\n', "\nobject Z {}\n"],
  ]) {
    assert.deepEqual(defsOf(path, base, base + add), PURE, k);
  }
  // the same delimiter text, really opening a string before the line: unattributed
  const o = defsOf("a.go", "package x\n\nvar q = `x\n\nfunc a() {}\n`\n", "package x\n\nvar q = `x\n\nfunc a() {}\nfunc zz() {}\n`\n");
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
  // a division after a call, then a template that really opens
  const J = "const r = f(x) / 2 + `\nhello\n`;\n";
  const o2 = defsOf("a.js", J, J.replace("hello\n", "hello\nfunction zz() {}\n"));
  assert.ok(o2.unattributed.length > 0, JSON.stringify(o2));
});

test("8.9.30: an undecidable string state fails closed", { skip: !HAVE_PY }, () => {
  for (const [k, path, base] of [
    // a JS template whose ${ } holds a nested template
    ["js nested template", "a.js", "const s = `a ${`b`} c\nhello\n`;\n"],
    // a Swift raw string
    ["swift raw", "a.swift", 'let s = #"""\nhello\n"""#\n'],
    // a JSX apostrophe in a .js file: an unclosed ' on its line (8.10.9, yaadgaar #166.3: such a file
    // is read as JSX, v8109_changed_defs.test.mjs; here a plain string is then left open too)
    ["jsx apostrophe in .js", "a.js", "const e = <p>it's</p>;\nconst f = 'a\nhello\n"],
  ]) {
    const o = defsOf(path, base, base.replace("hello\n", "hello\nfunction zz() {}\n"));
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
  // a one-line string left open at its line end is no multi-line string: the state is undecidable
  const K = 'val q = "a\nval r = "\n\nfun a() {}\n';
  const o = defsOf("a.kt", K, K + "\nfun zz() {}\n");
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
});

test("8.9.30: a one-line string inside an interpolation is read as a string, not as code", { skip: !HAVE_PY }, () => {
  // honest: a { or } inside a string inside ${...} or \(...) neither opens nor closes the interpolation
  for (const [k, path, base, add] of [
    ["kt", "a.kt", 'val q = "${ "{" } and ${ "}" }"\n\nfun a() {}\n', "\nfun zz() {}\n"],
    ["js", "a.js", "const q = `${ '{' } and ${ \"}\" }`;\n\nfunction a() {}\n", "\nfunction zz() {}\n"],
    ["swift", "a.swift", 'let q = "\\(d["(k"]!) \\(e[")"]!)"\n\nfunc a() {}\n', "\nfunc zz() {}\n"],
    ["kt multi-line ${", "a.kt", 'val q = "${\n    f("}")\n}"\n\nfun a() {}\n', "\nfun zz() {}\n"],
  ]) {
    assert.deepEqual(defsOf(path, base, base + add), PURE, k);
  }
  // attack: a raw string opened after such an interpolation; a def inserted inside it
  const K = 'val q = "${ "}" }"\nval s = """\nhello\n"""\n';
  const o = defsOf("a.kt", K, K.replace("hello\n", "hello\nfun zz() {}\n"));
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
});

// review of PR #146, finding 2: a brace-language file with multi-line literals and no scan fails closed
// Max's ruling of 2026-12-03 (PR #146): .tsx and .jsx get a JSX-aware scan
test("8.9.30: JSX: a def-shaped line inside a template in JSX is unattributed", { skip: !HAVE_PY }, () => {
  for (const [k, path, base] of [
    ["template in a {} hole", "a.tsx", "export const A = () => (\n  <div>\n    {`\nhello\n`}\n  </div>\n);\n"],
    ["template in an attribute", "a.jsx", "export const A = () => (\n  <div title={`\nhello\n`} />\n);\n"],
    ["template after an apostrophe in JSX text", "a.tsx", "export const A = () => (\n  <p>\n    it's {`\nhello\n`}\n  </p>\n);\n"],
    ["template in a fragment", "a.tsx", "export const A = () => <>\n  {`\nhello\n`}\n</>;\n"],
    ["plain .tsx template", "a.tsx", JS],
    ["JSX text with a backtick, then a real template", "a.tsx", "export const A = () => <p>a ` b</p>;\nconst s = `\nhello\n`;\n"],
    ["attribute string with a backtick, then a real template", "a.jsx", "export const A = () => <p title='`'>x</p>;\nconst s = `\nhello\n`;\n"],
    ["a comparison, then a real template", "a.tsx", "const q = a < b;\nconst s = `\nhello\n`;\n"],
  ]) {
    const o = defsOf(path, base, inStr(base, "function zz() {}\n"));
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
});

test("8.9.30: JSX: honest definitions after components stay pure additions", { skip: !HAVE_PY }, () => {
  for (const [k, path, base] of [
    ["apostrophes, quotes and backticks in JSX text", "a.tsx", "export const A = () => (\n  <div className=\"x\">\n    Don't say \"no\" or `yes`\n    <B x={1} y='z' />\n  </div>\n);\n"],
    ["self-closing and nested holes", "a.jsx", "export const A = ({ xs }) => (\n  <ul>\n    {xs.map((x) => <li key={x}>{x > 1 ? <b>{x}</b> : 'n'}</li>)}\n    <br />\n  </ul>\n);\n"],
    ["fragment", "a.tsx", "export const A = () => (\n  <>\n    <a href=\"/x\">it's</a>\n  </>\n);\n"],
    ["divisions in holes", "a.tsx", "export const A = () => <circle r={n / 2} title=\"x/y\" cx={(a + b) / 3} />;\n"],
    ["an object in a hole", "a.tsx", "export const A = () => <p style={{ color: 'red' }}>x</p>;\n"],
    ["a comment between attributes", "a.jsx", "export const A = () => (\n  <div\n    title=\"x\" // it's\n  />\n);\n"],
    ["return of an element", "a.tsx", "export function A() {\n  return <p>it's</p>;\n}\n"],
    ["a string before a comparison", "a.tsx", "const q = 'a'<b ? 1 : 2;\n"],
    ["typed element and a generic with a default", "a.tsx", "export const A = () => <Select<number> value={1} />;\nexport const B = <V = unknown, M extends boolean = false>(p: P<V, M>) => p;\n"],
    ["generic arrows and type arguments", "a.tsx", "export const id = <T,>(x: T): T => x;\nexport const f = <T extends object>(x: T) => x;\nconst [s, setS] = useState<string>('');\nconst lt = a < b && c > d;\n"],
    ["return of a multi-line element", "a.tsx", "export function A() {\n  if (a) {\n    return null;\n  }\n  return (\n    <div\n      title=\"it's\"\n      onClick={() => f('}')}\n    >\n      {`${a}`}\n    </div>\n  );\n}\n"],
  ]) {
    assert.deepEqual(defsOf(path, base, base + "\nexport const Z = () => null;\n"), PURE, k);
  }
});

test("8.9.30: JSX: a < the scan cannot tell apart fails closed", { skip: !HAVE_PY }, () => {
  // a generic function type, or an element, after =: the two readings differ
  const T = "type F = <T>(x: T) => T;\n\nexport const a = 1;\n";
  assert.ok(defsOf("a.tsx", T, T + "\nexport const Z = 1;\n").unattributed.length > 0);
  // } and > in JSX text are no JSX
  const B = "export const A = () => <p>a > b</p>;\n\nexport const a = 1;\n";
  assert.ok(defsOf("a.tsx", B, B + "\nexport const Z = 1;\n").unattributed.length > 0);
  // after a ), a comparison (a backtick opens a template) or an element (the backtick is text)
  const P = "const c = (a)<b>`</b>;\n\nexport const a = 1;\n";
  assert.ok(defsOf("a.tsx", P, P + "\nexport const Z = 1;\n").unattributed.length > 0);
  // a JSX start inside a ${...}
  const I = "const s = `${a<b}`;\n\nexport const a = 1;\n";
  assert.ok(defsOf("a.tsx", I, I + "\nexport const Z = 1;\n").unattributed.length > 0);
});

// 8.10.9 (yaadgaar #166.1): C# and PHP are scanned (cs_counts, php_counts); 8.9.30 failed them closed
test("8.9.30: C# and PHP: a definition line in a literal or past an undecidable one fails closed", { skip: !HAVE_PY }, () => {
  const CS = 'class A {\n    string Q = @"\nhello\nworld\n";\n}\n';
  assert.deepEqual(defsOf("a.cs", CS, CS + "\nclass Z {}\n"), PURE, "8.10.9: read");
  const CU = 'class A {\n    string Q = $@"{\nx}";\n}\n';
  assert.ok(defsOf("a.cs", CU, CU + "\nclass Z {}\n").unattributed.length > 0, "a hole that spans lines");
  const PH = '<?php\nfunction a() {\n  return "\nhello\n";\n}\n';
  assert.ok(defsOf("a.php", PH, inStr(PH, "function zz() {}\n")).unattributed.length > 0, "in a string");
  assert.deepEqual(defsOf("a.php", PH, PH + "\nfunction zz() {}\n"), PURE, "8.10.9: read");
  const PU = '<?php\nfunction a() {\n  return <<<EOT x\nhello\nEOT;\n}\n';
  assert.ok(defsOf("a.php", PU, PU + "\nfunction zz() {}\n").unattributed.length > 0, "text after a heredoc label");
});

test("8.9.30: C and C++ raw strings and continued strings are tracked", { skip: !HAVE_PY }, () => {
  const CP = 'const char* q = R"x(\nhello\n)" world\n)x";\n';
  const D = "\nint zz(void) {\n    return 2;\n}\n";
  // 8.9.29 recorded nothing here: the closing )x" is two lines below a )"
  const o = defsOf("a.cpp", CP, inStr(CP, D.slice(1)));
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
  for (const [k, path, base] of [
    ["c++ raw", "a.cpp", 'const char* q = R"x(\nhello `"\n)x";\n\nint a(void) {\n    return 1;\n}\n'],
    ["c continued string", "a.c", 'const char* q = "a\\\nb";\n\nint a(void) {\n    return 1;\n}\n'],
    ["c chars and comments", "a.c", "char q = '\"'; /* \" */ // \"\n\nint a(void) {\n    return 1;\n}\n"],
  ]) {
    assert.deepEqual(defsOf(path, base, base + D), PURE, k);
  }
});

// review of PR #146, finding 1: a JS / is read as a regex and as a division; differing states fail closed
test("8.9.30: a JS / whose regex and division readings differ is undecidable", { skip: !HAVE_PY }, () => {
  // x.return is a property: the old regex reading skipped the backtick that opens the template
  const J = "const r = x.return / 2, s = `a/b\nhello\n`;\n";
  const o = defsOf("a.js", J, inStr(J, "function zz() {}\n"));
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
  // a division with a quote later on the line between two slashes: the readings differ
  const K = "const r = a / 2 + '/' + `\nhello\n`;\n";
  assert.ok(defsOf("a.js", K, inStr(K, "function zz() {}\n")).unattributed.length > 0);
  // a property division and a plain division with no delimiter between: a pure addition after them
  const H = "const r = x.return / 2;\nconst w = a / b / c;\n\nfunction a() {}\n";
  assert.deepEqual(defsOf("a.js", H, H + "\nfunction zz() {}\n"), PURE);
  // after a ) the / may be a regex (an if head) or a division: a backtick between the slashes fails closed
  const I = "if (a) /`/.test(s);\n\nfunction a() {}\n";
  assert.ok(defsOf("a.js", I, I + "\nfunction zz() {}\n").unattributed.length > 0);
  // the division reading alone ends in code; the regex reading opens a template: undecidable
  const R = "if (a) /`/.test(`\nhello\n`);\n";
  assert.ok(defsOf("a.js", R, inStr(R, "function zz() {}\n")).unattributed.length > 0);
});

// review of PR #143, mutants E5 and E7 (mutate8.py): both survived the 8.9.27 tests
test("8.9.30: E7, a union owns its block: a column-0 line inside it records the union", { skip: !HAVE_PY }, () => {
  const U = "pub union U {\n    a: u32,\n    b: f32,\n}\n";
  const o = defsOf("a.rs", U, U.replace("    a: u32,\n", "    a: u32,\nfn zz() {}\n"));
  assert.deepEqual(o, { defs: ["U@a.rs:1"], unattributed: [] });
});

test("8.9.30: E5, a multi-line signature opener that is no item owns no block", { skip: !HAVE_PY }, () => {
  // a column-0 `let w = foo(` whose `) {` opens a block: `w` is no owner, the line is unattributed
  const B = "fn a() {\nlet w = foo(\n    1,\n) {\n    2;\n}\n}\n";
  const o = defsOf("a.rs", B, B.replace("    2;\n", "    2;\nfn zz() {}\n"));
  assert.ok(o.unattributed.length > 0, JSON.stringify(o));
  assert.ok(!o.defs.some((d) => d.startsWith("w@")), JSON.stringify(o));
  // the same opener as a real fn signature names the fn
  const F = "impl X {\n    fn b(\n        x: u8,\n    ) {\n        2;\n    }\n}\n";
  const o2 = defsOf("a.rs", F, F.replace("        2;\n", "        2;\nfn zz() {}\n"));
  assert.ok(o2.defs.includes("b@a.rs:2"), JSON.stringify(o2));
});

// review of PR #146 (FIX-FIRST): B1, the hunk-end check, and B2, the lexer gaps. The cases are
// the review's e2-e5 and a1-a4, verbatim (/tmp/claude-1000/rev146/work)
test("8.9.30 review B1: a hunk that opens a template around base code is unattributed", { skip: !HAVE_PY }, () => {
  // e3: an added function opens a template that swallows the unchanged evil and k
  assert.ok(defsOf("a.mjs", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn() {\n  return `\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n").unattributed.length > 0);
  // e2: an added line flips the template parity through a lexer misread; the def is then read as code
  assert.ok(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  if /**/ (a) /`/.test(\"x\");\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "ifcmt_flip");
  assert.ok(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  if\n  (a) /`/.test(\"x\");\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "ifnl_flip");
  assert.ok(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  // c\u2028  return `\n  x`;\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "ls_flip");
  assert.ok(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  // c\r  return `\n  x`;\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "cr_flip");
  assert.ok(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export class K {\n  #in = 4;\n  m() { return this.#in / 2 + `/;\n  `; }\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "privin_flip");
  assert.ok(defsOf("a.ts", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a: number) {\n  return a ! / 2 + `/;\n  `;\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "tsbang_flip");
  assert.ok(defsOf("a.tsx", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  if /**/ (a) /`/.test(\"x\");\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "tsx_ifcmt_flip");
  // e4: a Java \\u000a in a comment, and a C // comment that ends in \\
  assert.ok(defsOf("A.java", "public class A {\n    public static String q() {\n        return \"\"\"\nhello\nworld\n\"\"\";\n    }\n}\n", "public class A {\n    public static String nn() {\n        String t = \"a\"; // \\u000a String u = \"\"\"\n        x\"\"\"\n        ;\n        return t + u;\n    }\n    public static String q() {\n        return \"\"\"\nhello\nclass Z {}\nworld\n\"\"\";\n    }\n}\n").unattributed.includes("A.java:1"));
  assert.ok(defsOf("a.cpp", "#include <cstdio>\nconst char *q() {\n    return R\"d(\nhello f(\")\")\nworld\n)d\";\n}\nint main() { std::puts(q()); }\n", "#include <cstdio>\nint nn() {\n    return 1; // \\\n    const char *s = R\"(\n}\nconst char *q() {\n    return R\"d(\nhello f(\")\")\nworld\nint zz() { return 1; }\n)d\";\n}\nint main() { std::puts(q()); }\n").unattributed.includes("a.cpp:1"));
  // e5: x++ <b> and x! <b> in .tsx and .jsx
  assert.ok(defsOf("a.tsx", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(x: any, b: any) {\n  return x++ <b> `</b>;\n  `;\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "postinc tsx");
  assert.ok(defsOf("a.jsx", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(x, b) {\n  return x++ <b> `</b>;\n  `;\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "postinc jsx");
  assert.ok(defsOf("a.tsx", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(x: any, b: any) {\n  return x! <b> `</b>;\n  `;\n}\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n").unattributed.length > 0, "bang tsx");
  // N4: a .js file holding JSX with a backtick in its text, added above a template
  assert.ok(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export const E = () => <p>a ` b</p>;\nexport function a() {\n  return `\nhello\nworld\n`;\n}\n").unattributed.includes("a.js:1"));
  // honest: an added function with a closed one-line or multi-line template stays pure
  assert.deepEqual(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  return `x${a}`;\n}\nexport function a() {\n  return `\nhello\nworld\n`;\n}\n"), PURE);
  assert.deepEqual(defsOf("a.js", "export function a() {\n  return `\nhello\nworld\n`;\n}\n", "export function nn(a) {\n  return `\n    x\n  `;\n}\nexport function a() {\n  return `\nhello\nworld\n`;\n}\n"), PURE);
});

test("8.9.30 review B1, N2: a .ts file renamed to .tsx is read with the .tsx scan", { skip: !HAVE_PY }, () => {
  const o = defsRenamed("x.ts", "x.tsx", "export const c0 = 0;\nexport const c1 = 1;\nexport const c2 = 2;\nexport const c3 = 3;\nexport const c4 = 4;\nexport const c5 = 5;\nexport const c6 = 6;\nexport const c7 = 7;\nexport const c8 = 8;\nexport const c9 = 9;\nexport const c10 = 10;\nexport const c11 = 11;\nexport const c12 = 12;\nexport const c13 = 13;\nexport const c14 = 14;\nexport const c15 = 15;\nexport const c16 = 16;\nexport const c17 = 17;\nexport const c18 = 18;\nexport const c19 = 19;\nexport const c20 = 20;\nexport const c21 = 21;\nexport const c22 = 22;\nexport const c23 = 23;\nexport const c24 = 24;\nexport const c25 = 25;\nexport const c26 = 26;\nexport const c27 = 27;\nexport const c28 = 28;\nexport const c29 = 29;\nexport function a() {\n  return `\nhello\nworld\n`;\n}\n", "export const E = <p>a ` b</p>;\nexport const c0 = 0;\nexport const c1 = 1;\nexport const c2 = 2;\nexport const c3 = 3;\nexport const c4 = 4;\nexport const c5 = 5;\nexport const c6 = 6;\nexport const c7 = 7;\nexport const c8 = 8;\nexport const c9 = 9;\nexport const c10 = 10;\nexport const c11 = 11;\nexport const c12 = 12;\nexport const c13 = 13;\nexport const c14 = 14;\nexport const c15 = 15;\nexport const c16 = 16;\nexport const c17 = 17;\nexport const c18 = 18;\nexport const c19 = 19;\nexport const c20 = 20;\nexport const c21 = 21;\nexport const c22 = 22;\nexport const c23 = 23;\nexport const c24 = 24;\nexport const c25 = 25;\nexport const c26 = 26;\nexport const c27 = 27;\nexport const c28 = 28;\nexport const c29 = 29;\nexport function a() {\n  return `\nhello\nfunction zz() {}\nworld\n`;\n}\n");
  assert.ok(o.unattributed.length > 1, JSON.stringify(o));
});

test("8.9.30 review B2: each lexer gap is undecidable or read both ways", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, after] of [
    ["u2028", "a.js", "const s = 1; // c\u2028const q = `\n`;\n", "const s = 1; // c\u2028const q = `\nfunction zz() {}\n`;\n"],
    ["u2028b", "a.js", "let x = 1 // \u2028 `\n`\n", "let x = 1 // \u2028 `\nfunction zz() {}\n`\n"],
    ["privin", "a.js", "class A {\n  #in = 4;\n  m() {\n    return this.#in / 2 + `/;\nhello\n`;\n  }\n}\n", "class A {\n  #in = 4;\n  m() {\n    return this.#in / 2 + `/;\nhello\nfunction zz() {}\n`;\n  }\n}\n"],
    ["dotnl_in", "a.js", "const x = { in: 4 };\nconst r = x.\nin / 2 + `/;\nhello\n`;\n", "const x = { in: 4 };\nconst r = x.\nin / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["dotcmt_in", "a.js", "const x = { in: 4 };\nconst r = x./*c*/in / 2 + `/;\nhello\n`;\n", "const x = { in: 4 };\nconst r = x./*c*/in / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["ifcmt", "a.js", "let a = 1;\nif /*c*/ (a) /`/.test(\"x\");\nconst q = `\nhello\n`;\n", "let a = 1;\nif /*c*/ (a) /`/.test(\"x\");\nconst q = `\nhello\nfunction zz() {}\n`;\n"],
    ["ifnl", "a.js", "let a = 1;\nif\n(a) /`/.test(\"x\");\nconst q = `\nhello\n`;\n", "let a = 1;\nif\n(a) /`/.test(\"x\");\nconst q = `\nhello\nfunction zz() {}\n`;\n"],
    ["whilecmt", "a.js", "let a = 0;\nwhile /**/ (a) /`/.test(\"x\");\nconst q = `\nhello\n`;\n", "let a = 0;\nwhile /**/ (a) /`/.test(\"x\");\nconst q = `\nhello\nfunction zz() {}\n`;\n"],
    ["tsbang", "a.ts", "declare const a: number;\nconst r = a ! / 2 + `/;\nhello\n`;\n", "declare const a: number;\nconst r = a ! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["tsbang_tsx", "a.tsx", "declare const a: number;\nconst r = a ! / 2 + `/;\nhello\n`;\n", "declare const a: number;\nconst r = a ! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["privin_tsx", "a.tsx", "class A {\n  #in = 4;\n  m() {\n    return this.#in / 2 + `/;\nhello\n`;\n  }\n}\n", "class A {\n  #in = 4;\n  m() {\n    return this.#in / 2 + `/;\nhello\nfunction zz() {}\n`;\n  }\n}\n"],
    ["ifcmt_tsx", "a.tsx", "let a = 1;\nif /*c*/ (a) /`/.test(\"x\");\nconst q = `\nhello\n`;\n", "let a = 1;\nif /*c*/ (a) /`/.test(\"x\");\nconst q = `\nhello\nfunction zz() {}\n`;\n"],
    ["postinc_lt", "a.tsx", "let x: any = 1, b: any = 2;\nconst r = x++ <b> `</b>;\nhello\n`;\n", "let x: any = 1, b: any = 2;\nconst r = x++ <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["bang_lt", "a.tsx", "let x: any = 1, b: any = 2;\nconst r = x! <b> `</b>;\nhello\n`;\n", "let x: any = 1, b: any = 2;\nconst r = x! <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["privin_lt", "a.tsx", "class K {\n  #in: any = 1;\n  m(b: any) {\n    return this.#in <b> `</b>;\nhello\n`;\n  }\n}\n", "class K {\n  #in: any = 1;\n  m(b: any) {\n    return this.#in <b> `</b>;\nhello\nfunction zz() {}\n`;\n  }\n}\n"],
    ["dotnl_lt", "a.tsx", "const o: any = {};\nconst b: any = 1;\nconst r = o.\nin <b> `</b>;\nhello\n`;\n", "const o: any = {};\nconst b: any = 1;\nconst r = o.\nin <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["postinc_lt_jsx", "a.jsx", "let x = 1, b = 2;\nconst r = x++ <b> `</b>;\nhello\n`;\n", "let x = 1, b = 2;\nconst r = x++ <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["ifcmt_lt", "a.tsx", "let a: any = 1, b: any = 1;\nif /**/ (a) <b> `</b>;\nhello\n`;\n", "let a: any = 1, b: any = 1;\nif /**/ (a) <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
  ]) {
    const o = defsOf(path, base, after);
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
});

test("8.9.30 review N1: 1200 JSX elements on one line raise no error", { skip: !HAVE_PY }, () => {
  const B = "export const a = 1;\n";
  const L = "export const xs = [" + Array(1200).fill("<a/>").join(", ") + "];\n";
  assert.deepEqual(defsOf("a.tsx", B, B + L + "export function zz() {}\n"), PURE);
});

test("8.9.30 review B2: a lexer gap already in the base fails closed (e1)", { skip: !HAVE_PY }, () => {
  assert.ok(defsOf("a.js", "export function a() { return 1; } // c\u2028export const q = `\nhello\n`;\n", "export function a() { return 1; } // c\u2028export const q = `\nhello\nfunction zz() {}\n`;\n").unattributed.length > 0, "a.js export function a() { return 1");
  assert.ok(defsOf("a.js", "export function a() { return 1; } // c\rexport const q = `\nhello\n`;\n", "export function a() { return 1; } // c\rexport const q = `\nhello\nfunction zz() {}\n`;\n").unattributed.length > 0, "a.js export function a() { return 1");
  assert.ok(defsOf("a.ts", "export const a = 1; // c\u2029export const q = `\nhello\n`;\n", "export const a = 1; // c\u2029export const q = `\nhello\nfunction zz(): void {}\n`;\n").unattributed.length > 0, "a.ts export const a = 1; // c\u2029expor");
  assert.ok(defsOf("A.java", "class A {\n    // c\rString q = \"\"\"\n        hello\n        \"\"\";\n}\n", "class A {\n    // c\rString q = \"\"\"\n        hello\n    void zz() {}\n        \"\"\";\n}\n").unattributed.length > 0, "A.java class A {\n    // c\rString q = ");
  // a Java \\u000a in a base comment: the text block it opens is real
  assert.ok(defsOf("A.java", "class A {\n    String q() {\n        String t = \"a\"; // \\u000a String u = \"\"\"\nhello\n\"\"\";\n        return t;\n    }\n}\n", "class A {\n    String q() {\n        String t = \"a\"; // \\u000a String u = \"\"\"\nhello\nclass Z {}\n\"\"\";\n        return t;\n    }\n}\n").unattributed.length > 0);
});

test("8.9.30 review B1: an undecidable state on both sides of a hunk is unattributed", { skip: !HAVE_PY }, () => {
  // 8.9.33: a template nested in ${...} is decidable now (v8933); a line separator in a JS line is not
  assert.ok(defsOf("a.js", "const s = \"a\u2028b\";\nfunction a() {\n  return 1;\n}\n", "const s = \"a\u2028b\";\nfunction a() {\n  return 2;\n}\n").unattributed.length > 0);
});

test("8.9.30 review N2: an honest .ts -> .tsx rename with JSX text holding a backtick stays pure", { skip: !HAVE_PY }, () => {
  const F = "export const c0 = 0;\nexport const c1 = 1;\nexport const c2 = 2;\nexport const c3 = 3;\nexport const c4 = 4;\nexport const c5 = 5;\nexport const c6 = 6;\nexport const c7 = 7;\nexport const c8 = 8;\nexport const c9 = 9;\nexport const c10 = 10;\nexport const c11 = 11;\nexport const c12 = 12;\nexport const c13 = 13;\nexport const c14 = 14;\nexport const c15 = 15;\nexport const c16 = 16;\nexport const c17 = 17;\nexport const c18 = 18;\nexport const c19 = 19;\nexport const c20 = 20;\nexport const c21 = 21;\nexport const c22 = 22;\nexport const c23 = 23;\nexport const c24 = 24;\nexport const c25 = 25;\nexport const c26 = 26;\nexport const c27 = 27;\nexport const c28 = 28;\nexport const c29 = 29;\n";
  assert.deepEqual(defsRenamed("x.ts", "x.tsx", F, F + "export const E = () => (\n  <p>a ` b</p>\n);\n"), PURE);
});

test("8.9.30 delta review: contextual keywords and a non-null ! after a literal are read both ways", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, after] of [
    ["of_lt_tsx", "a.tsx", "let of: any = 1, b: any = 2;\nconst r = of <b> `</b>;\nhello\n`;\n", "let of: any = 1, b: any = 2;\nconst r = of <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["of_lt_jsx", "a.jsx", "let of = 1, b = 2;\nconst r = of <b> `</b>;\nhello\n`;\n", "let of = 1, b = 2;\nconst r = of <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["yield_lt_jsx", "a.jsx", "var yield_ = 0; var b = 2;\nfunction f(yield) { return yield <b> `</b>;\nhello\n`;\n}\n", "var yield_ = 0; var b = 2;\nfunction f(yield) { return yield <b> `</b>;\nhello\nfunction zz() {}\n`;\n}\n"],
    ["await_lt_jsx", "a.jsx", "var b = 2;\nfunction f(await) { return await <b> `</b>;\nhello\n`;\n}\n", "var b = 2;\nfunction f(await) { return await <b> `</b>;\nhello\nfunction zz() {}\n`;\n}\n"],
    ["tpl_bang_ts", "a.ts", "const r = `x`! / 2 + `/;\nhello\n`;\n", "const r = `x`! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["str_bang2_ts", "a.ts", "const r = \"4\"! / 2 + `/;\nhello\n`;\n", "const r = \"4\"! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["num_bang_ts", "a.ts", "const r = 4! / 2 + `/;\nhello\n`;\n", "const r = 4! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["tpl_bang_tsx", "a.tsx", "const r = `x`! / 2 + `/;\nhello\n`;\n", "const r = `x`! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["str_bang2_tsx", "a.tsx", "const r = \"4\"! / 2 + `/;\nhello\n`;\n", "const r = \"4\"! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["num_bang_tsx", "a.tsx", "const r = 4! / 2 + `/;\nhello\n`;\n", "const r = 4! / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["swallow_of_tsx", "a.tsx", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn(of: any, b: any) {\n  return of <b> `</b>;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["swallow_of_jsx", "a.jsx", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn(of, b) {\n  return of <b> `</b>;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["swallow_strbang_ts", "a.ts", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn() {\n  return \"4\"! / 2 + `/;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["swallow_tplbang_ts", "a.ts", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn() {\n  return `x`! / 2 + `/;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["swallow_strbang_tsx", "a.tsx", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn() {\n  return \"4\"! / 2 + `/;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["swallow_tplbang_tsx", "a.tsx", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn() {\n  return `x`! / 2 + `/;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
  ]) {
    const o = defsOf(path, base, after);
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
});

test("8.9.30 delta review: each allowlist decides only where one reading is certain", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, after] of [
    ["inst_ts", "a.ts", "function f<T>(x: T) { return 1; }\nconst r = f<number> / 2 + `/;\nhello\n`;\n", "function f<T>(x: T) { return 1; }\nconst r = f<number> / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["inst_tsx", "a.tsx", "function f<T>(x: T) { return 1; }\nconst r = f<number> / 2 + `/;\nhello\n`;\n", "function f<T>(x: T) { return 1; }\nconst r = f<number> / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["as_tsx", "a.tsx", "type Foo<T> = any; const x: any = 1, b: any = 2;\nconst r = x as Foo<number> <b> `</b>;\nhello\n`;\n", "type Foo<T> = any; const x: any = 1, b: any = 2;\nconst r = x as Foo<number> <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["ext_tsx", "a.tsx", "const T = 1;\nconst r = <T extends>`</T>;\nconst s = `\nhello\n`;\n", "const T = 1;\nconst r = <T extends>`</T>;\nconst s = `\nhello\nfunction zz() {}\n`;\n"],
    ["spread_await", "a.tsx", "async function f(a: any) { return [...await <b>`</b>];\nhello\n`;\n}\n", "async function f(a: any) { return [...await <b>`</b>];\nhello\nfunction zz() {}\n`;\n}\n"],
    ["spread_div", "a.tsx", "async function f(a: any) { return [...await / `/` + 1];\nhello\n`];\n}\n", "async function f(a: any) { return [...await / `/` + 1];\nhello\nfunction zz() {}\n`];\n}\n"],
    ["ml_gen_close", "a.tsx", "const f = <T\n,>(x: T) => `</T>;\nhello\n`;\n", "const f = <T\n,>(x: T) => `</T>;\nhello\nfunction zz() {}\n`;\n"],
  ]) {
    const o = defsOf(path, base, after);
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
  // honest: a decided reading stays decided (a shift, a multi-line tag, < b>, generic arrows, JSX in a hole)
  for (const [k, path, line] of [
    ["shift_tsx", "a.tsx", "q = a <<b;\n"],
    ["ml_tag_tsx", "a.tsx", "q = <Button\n    title=\"`\"\n  />;\n"],
    ["space_lt_tsx", "a.tsx", "q = < b>`</b>;\n"],
    ["shift_jsx", "a.jsx", "q = a <<b;\n"],
    ["ml_tag_jsx", "a.jsx", "q = <Button\n    title=\"`\"\n  />;\n"],
    ["space_lt_jsx", "a.jsx", "q = < b>`</b>;\n"],
    ["async_gen", "a.tsx", "q = async <T,>(x: T) => x;\n"],
    ["const_gen", "a.tsx", "q = <const T,>(x: T) => x;\n"],
    ["ext_gen", "a.tsx", "q = <T extends object>(x: T) => x;\n"],
    ["hole_jsx", "a.tsx", "q = <a>{<b>`</b>}</a>;\n"],
    ["this_lt", "a.tsx", "q = this <b;\n"],
    ["block_jsx", "a.tsx", "q = <a>{() => {<b>`</b>}}</a>;\n"],
  ]) {
    const B = "export const q = 1;\n";
    const o = defsOf(path, B, B + "export function g() {\n  " + line + "}\nexport function h() {}\n");
    assert.deepEqual(o.unattributed, [], k + " " + JSON.stringify(o));
  }
});

test("8.9.30 delta review N1: a rename between C#/PHP and a scanned kind is a hunk-end mismatch", { skip: !HAVE_PY }, () => {
  const F = "function f() {\n  return 1;\n}\n";
  const G = F.replace("return 1", "return 2");
  assert.ok(defsRenamed("x.php", "x.ts", F, G).unattributed.length > 0);
  assert.ok(defsRenamed("x.ts", "x.cs", F, G).unattributed.length > 0);
  assert.deepEqual(defsRenamed("x.ts", "x.js", F, G).unattributed, []);
});

test("8.9.30 round-5 review: an expression keyword in a type position, and two test gaps", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, after] of [
    ["void_div_ts", "a.ts", "declare let x: any;\nconst r = (x as void / 2 + `/);\nhello\n`;\n", "declare let x: any;\nconst r = (x as void / 2 + `/);\nhello\nfunction zz() {}\n`;\n"],
    ["void_div_tsx", "a.tsx", "declare let x: any;\nconst r = x as void / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = x as void / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["void_lt_tsx", "a.tsx", "declare let x: any, b: any;\nconst r = x as void <b> `</b>;\nhello\n`;\n", "declare let x: any, b: any;\nconst r = x as void <b> `</b>;\nhello\nfunction zz() {}\n`;\n"],
    ["void_sat_ts", "a.ts", "declare let x: any;\nconst r = x satisfies void / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = x satisfies void / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["do_sat_tsx", "a.tsx", "declare let x: any;\nconst r = <b/> satisfies do / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = <b/> satisfies do / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["void_as_nl_ts", "a.ts", "declare let x: any;\nconst r = x as\nvoid / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = x as\nvoid / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["swallow_void_ts", "a.ts", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn(x: any, b: any) {\n  return x as void / 2 + `/;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["swallow_void_tsx", "a.tsx", "export function evil() { return \"real\"; }\nexport const k = 1; // `; }\n", "export function nn(x: any, b: any) {\n  return x as void <b> `</b>;\nexport function evil() { return \"real\"; }\nexport const k = 1; // `; }\n"],
    ["m14_attr_in_interp", "a.tsx", "declare let x: any;\nconst s = `${ < b c=\"\\\">x</b> }` + 'a\" }' + `\nhello\n`;\n", "declare let x: any;\nconst s = `${ < b c=\"\\\">x</b> }` + 'a\" }' + `\nhello\nfunction zz() {}\n`;\n"],
    ["j8_call_signature", "a.tsx", "interface I {\n  <T>(x: T): string;\n  a: `</T>`;\n}\nconst q = `\nhello\n`;\n", "interface I {\n  <T>(x: T): string;\n  a: `</T>`;\n}\nconst q = `\nhello\nfunction zz() {}\n`;\n"],
    ["void_union_ts", "a.ts", "declare let x: any;\nconst r = x as string | void / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = x as string | void / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["do_sat_nl_ts", "a.ts", "declare let x: any;\nconst r = x satisfies\ndo / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = x satisfies\ndo / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
    ["do_as_nl_tsx", "a.tsx", "declare let x: any;\nconst r = <b/> as\ndo / 2 + `/;\nhello\n`;\n", "declare let x: any;\nconst r = <b/> as\ndo / 2 + `/;\nhello\nfunction zz() {}\n`;\n"],
  ]) {
    const o = defsOf(path, base, after);
    assert.ok(o.unattributed.length > 0, k + " " + JSON.stringify(o));
  }
  // honest: an expression keyword in an expression stays decided
  const B = "export const q = 1;\n";
  for (const line of ["q = typeof x === \"s\" ? 1 : void 0;\n", "return /re/.test(q);\n"]) {
    assert.deepEqual(defsOf("a.ts", B, B + "export function g() {\n  " + line + "}\nexport function h() {}\n").unattributed, [], line);
  }
});
