// ccpmcwf 8.9.27 (yaadgaar #160, #159): a column-0 definition line in an added hunk was a pure
// addition (no record, no unattributed line) even when it was not at top level in the NEW file, or
// when text after the item opened or closed a comment. Case W commented out the base `victim` and
// defined it again; case P1b changed a statement in `a` with a column-0 `let`. Both compiled with
// rustc and passed the callers gate. Now a Rust column-0 item is an addition only when the NEW-file
// lexer and the base lexer are at top level at its line, it is an item (never `let`), its block ends
// in the same hunk, and only blanks, one `;` or a `//` comment follow its end. A hunk after which the
// NEW-file lexer state differs from the base state is unattributed. Go, Kotlin, Scala, Swift, PHP, the
// JS and C families get a cheap line rule. These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8927-");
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
// the change is seen: the named base definition is recorded, or a line is left unattributed
function seen(o, name) {
  return o.unattributed.length > 0 || o.defs.some((d) => d.startsWith(name + "@"));
}
const PURE = { defs: [], unattributed: [] };

// review of PR #142, case W (cases7.py, w.rs), verbatim
const WB = "pub fn victim() -> i32 {\n    1\n}\n\npub fn other() {}\n";
const WN = "fn zz() {} /*\npub fn victim() -> i32 {\n    1\n}\n\npub fn other() {}\nfn yy() {} */ pub fn victim() -> i32 { 100 } pub fn other() {}\n";
// review of PR #142, P1b and the impl Bar variants (cases1.py, sweep 40, p1b.rs), verbatim
const FOO = "pub struct Foo;\nimpl Foo {\n    pub fn a(&self) -> i32 {\n        let v = 1;\n        v\n    }\n}\n";
const ins = (s, x) => s.replace("        let v = 1;\n", "        let v = 1;\n" + x);

test("8.9.27 (#160): case W, column-0 def lines that comment out and redefine victim, is seen", { skip: !HAVE_PY }, () => {
  const o = defsOf("a.rs", WB, WN);
  assert.ok(seen(o, "victim"), JSON.stringify(o));
  // the same, with an item above the first hunk (no file edge to help)
  const B2 = "fn first() {}\n\n" + WB;
  const o2 = defsOf("a.rs", B2, "fn first() {}\n" + WN.replace("\npub fn victim", "\n\npub fn victim"));
  assert.ok(seen(o2, "victim"), JSON.stringify(o2));
  // an indented /* in one fn and */ plus a redefinition in another: the hunk ends in another lexer state
  const B3 = "fn first() {\n    1;\n}\n\npub fn victim() -> i32 {\n    1\n}\n\nfn other() {\n    2;\n}\n";
  const N3 = B3.replace("    1;\n", "    1;\n    /*\n").replace("    2;\n", "    2;\n    */ } pub fn victim() -> i32 { 100 } fn other2() {\n");
  assert.ok(seen(defsOf("a.rs", B3, N3), "victim"));
});

test("8.9.27 (#159): P1b, a column-0 let inside a method, records the method", { skip: !HAVE_PY }, () => {
  const o = defsOf("a.rs", FOO, ins(FOO, "let v = v + 100;\n"));
  assert.ok(o.defs.includes("a@a.rs:3"), JSON.stringify(o));
  // a column-0 const and a column-0 fn inside the method body
  assert.ok(defsOf("a.rs", FOO, ins(FOO, "const W: i32 = 100;\n")).defs.includes("a@a.rs:3"));
  assert.ok(defsOf("a.rs", FOO, ins(FOO, "fn q() -> i32 { 100 }\n")).defs.includes("a@a.rs:3"));
});

test("8.9.27 (#159): a column-0 impl Bar header inside a fn body is seen", { skip: !HAVE_PY }, () => {
  const P1D = "pub struct Bar;\nimpl Bar {}\n" + FOO;
  const o = defsOf("a.rs", P1D, ins(P1D, "impl Bar {\n    fn q() {} } let v = v + 100; {\n}\n"));
  assert.ok(seen(o, "a"), JSON.stringify(o));
  const o2 = defsOf("a.rs", FOO, ins(FOO, "impl Bar {\n    fn q() {}\n    }\n    let v = v + 100;\n    {\n}\n"));
  assert.ok(o2.defs.includes("a@a.rs:3") || o2.unattributed.length > 0, JSON.stringify(o2));
  const o3 = defsOf("a.rs", FOO, ins(FOO, "impl Foo {\n    fn q() {} } let v = v + 100; {\n}\n"));
  assert.ok(o3.defs.includes("a@a.rs:3") || o3.unattributed.length > 0, JSON.stringify(o3));
});

test("8.9.27 (#160): text after a column-0 item's end, or a top-level let, is unattributed", { skip: !HAVE_PY }, () => {
  const B = "fn x() {}\n";
  assert.notDeepEqual(defsOf("a.rs", B, B + "fn y() {} /* x */\n").unattributed, []);
  assert.notDeepEqual(defsOf("a.rs", B, B + "fn y() {} fn z() {}\n").unattributed, []);
  assert.notDeepEqual(defsOf("a.rs", B, B + "fn y() {\n} let q = 1;\n").unattributed, []);
  assert.notDeepEqual(defsOf("a.rs", B, B + "const Y: &str = \"a\"; /*\n").unattributed, []);
  // a column-0 line inside a string or a comment of the NEW file
  assert.notDeepEqual(defsOf("a.rs", B, B + "/*\nfn y() {}\n*/\n").unattributed, []);
  // an attribute line with code after it, above a new item
  assert.notDeepEqual(defsOf("a.rs", B, B + "#[cfg(x)] }\nfn y() {}\n").unattributed, []);
});

test("8.9.27: honest rustfmt items between top-level items stay pure additions", { skip: !HAVE_PY }, () => {
  const B = "use std::fmt;\n\npub fn a() -> i32 {\n    1\n}\n\npub fn b() -> i32 {\n    2\n}\n";
  const mid = (x) => B.replace("\npub fn b", "\n" + x + "\npub fn b");
  const items = [
    "pub fn n(x: i32) -> i32 {\n    x + 1 // add\n}\n",
    "#[derive(Debug, Clone)]\npub struct S {\n    a: i32,\n}\n",
    "pub struct T(i32, u8);\n",
    "impl S {\n    pub fn get(&self) -> i32 {\n        self.a\n    }\n}\n",
    "const K: [u8; 2] = [\n    1,\n    2,\n];\n",
    "const P: Point = Point { x: 1, y: 2 };\n",
    "const Q: &str = \"{ // /* \";\n",
    "static L: Lazy<Vec<u8>> = Lazy::new(|| {\n    let v = vec![1];\n    v\n});\n",
    "pub fn long(\n    first: i32,\n    second: i32,\n) -> i32 {\n    first + second\n}\n",
    "pub enum E {\n    A,\n    B(u8),\n}\n",
    "pub type Id = u64;\n",
    "fn p() {}\n\nfn r() -> char {\n    '}'\n}\n",
  ];
  for (const x of items) assert.deepEqual(defsOf("a.rs", B, mid(x)), PURE, x);
  // at the end of the file, and at the start
  assert.deepEqual(defsOf("a.rs", B, B + "\nfn z() -> u8 {\n    0\n}\n"), PURE);
  assert.deepEqual(defsOf("a.rs", B, "fn z0() {}\n\n" + B), PURE);
  // CRLF
  const C = B.replace(/\n/g, "\r\n");
  assert.deepEqual(defsOf("a.rs", C, C + "\r\nfn z() -> u8 {\r\n    0\r\n}\r\n"), PURE);
});

test("8.9.27: a top-level fn signature edit still records the fn and leaves nothing unattributed", { skip: !HAVE_PY }, () => {
  const B = "pub fn a() -> i32 {\n    1\n}\n\npub fn b() -> i32 {\n    2\n}\n";
  assert.deepEqual(defsOf("a.rs", B, B.replace("pub fn a()", "pub fn a(x: i32)")), { defs: ["a@a.rs:1"], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", B, B.replace("    1\n", "    3\n")), { defs: ["a@a.rs:1"], unattributed: [] });
});

test("8.9.27 (#160): Go, JS, C and Kotlin: case W and a column-0 statement in a body are unattributed", { skip: !HAVE_PY }, () => {
  const W = [
    ["a.go", "package a\n\nfunc victim() int {\n\treturn 1\n}\n\nfunc other() {}\n", "package a\n\nfunc zz() {} /*\nfunc victim() int {\n\treturn 1\n}\n\nfunc other() {}\nfunc yy() {} */ func victim() int { return 100 }; func other() {}\n"],
    ["a.js", "function victim() {\n  return 1;\n}\n\nfunction other() {}\n", "function zz() {} /*\nfunction victim() {\n  return 1;\n}\n\nfunction other() {}\nfunction yy() {} */ function victim() { return 100; } function other() {}\n"],
    ["a.c", "int victim() {\n  return 1;\n}\n\nvoid other() {}\n", "static int zz = 0; /*\nint victim() {\n  return 1;\n}\n\nvoid other() {}\nstatic int yy = 0; */ int victim() { return 100; } void other() {}\n"],
    ["a.kt", "fun victim(): Int {\n    return 1\n}\n\nfun other() {}\n", "fun zz() {} /*\nfun victim(): Int {\n    return 1\n}\n\nfun other() {}\nfun yy() {} */ fun victim(): Int { return 100 } fun other() {}\n"],
    ["a.go", "package a\n\nfunc a() int {\n\tv := 1\n\treturn v\n}\n", "package a\n\nfunc a() int {\n\tv := 1\nvar w = v + 100\n\treturn v\n}\n"],
    ["a.js", "function a() {\n  let v = 1;\n  return v;\n}\n", "function a() {\n  let v = 1;\nlet w = v + 100;\n  return v;\n}\n"],
  ];
  for (const [p, b, n] of W) assert.ok(seen(defsOf(p, b, n), "victim"), p + "\n" + n);
  // honest new top-level functions stay pure additions
  const G = "package a\n\nfunc a() int {\n\treturn 1\n}\n";
  assert.deepEqual(defsOf("a.go", G, G + "\nfunc b() string {\n\treturn \"/* x */\"\n}\n"), PURE);
  assert.deepEqual(defsOf("a.go", G, G + "\nvar q = `select /* 1 */`\n"), PURE);
  const J = "function a() {\n  return 1;\n}\n";
  assert.deepEqual(defsOf("a.js", J, J + "\nconst b = () => { return 2; }; // b\n"), PURE);
  assert.deepEqual(defsOf("a.js", J, J + "\nconst glob = \"src/**/*.js\";\n"), PURE);
  // JS regex literals hold quotes and comment marks (replay of merged PRs of this repo)
  assert.deepEqual(defsOf("a.js", J, J + "\nconst RE = /(?<!\\w)\"[^\"\\n]*\"(?!\\w)/g;\nconst S = /a*/;\nconst T = x.replace(/^[\\s\"']+/g, \"\");\n"), PURE);
  assert.notDeepEqual(defsOf("a.js", J, J + "\nconst RE = /a/; /*\n").unattributed, []);
  // a JSDoc block between the items is stepped over; a hunk git slides up into the previous
  // function's tail is read from the NEW file's line before the definition
  const JD = J + "\n/**\n * Doc.\n */\n";
  assert.deepEqual(defsOf("a.js", JD, JD + "\nfunction c() {\n  return 3;\n}\n"), PURE);
  const S = "S.prototype.back = function() {\n  if (this.p > 0) {\n    this.p -= 1;\n  }\n};\n\nS.prototype.next = function() {\n  return 1;\n};\n";
  assert.deepEqual(defsOf("a.js", S, S.replace("\nS.prototype.next", "\nS.prototype.hasNext = function() {\n  return this.p < 2;\n};\n\nS.prototype.next")), PURE);
  // an indented comment line before a column-0 statement in a body does not hide the body
  assert.notDeepEqual(defsOf("a.js", J, J.replace("  return 1;\n", "  // x\nlet w = 100;\n  return 1;\n")).unattributed, []);
});

// review of PR #143, B1 (c27a.py, c27b.py, verbatim): an added } closes the function early and a
// column-0 definition after it takes over the base tail. go run and node showed the changed result
test("8.9.27 review B1: } then a column-0 definition in Go, JS, TS and Kotlin is unattributed", { skip: !HAVE_PY }, () => {
  const GO = "package x\n\nfunc setup() {}\nfunc commit() {}\n\nfunc A() {\n\tsetup()\n\tcommit()\n}\n";
  const GV = "package x\n\nfunc bump() int { return 1 }\n\nfunc A() int {\n\tv := 1\n\tif v > 0 {\n\t\tv = 2\n\t}\n\treturn v\n}\n";
  const JS = "function setup() {}\nfunction commit() {}\n\nexport function a() {\n  setup();\n  commit();\n}\n";
  const TS = "function setup(): void {}\nfunction commit(): void {}\n\nexport function a(): void {\n  setup();\n  commit();\n}\n";
  const KT = "fun setup() {}\nfun commit() {}\n\nfun a() {\n    setup()\n    commit()\n}\n";
  const C = [
    ["GO1", "a.go", GO, GO.replace("\tsetup()\n", "\tsetup()\n}\n\nfunc zz() {\n")],
    ["GO2", "a.go", GV, GV.replace("\t\tv = 2\n", "\t\tv = 2\n}\nvar _ = bump()\nvar _ = func() {\n")],
    ["JS1", "a.js", JS, JS.replace("  setup();\n", "  setup();\n}\n\nfunction zz() {\n")],
    ["TS1", "a.ts", TS, TS.replace("  setup();\n", "  setup();\n}\n\nfunction zz(): void {\n")],
    ["KT1", "a.kt", KT, KT.replace("    setup()\n", "    setup()\n}\n\nfun zz() {\n")],
  ];
  for (const [k, p, b, n] of C) {
    const o = defsOf(p, b, n);
    assert.ok(o.unattributed.length > 0 || o.defs.some((d) => /^(A|a)@/.test(d)), k + " " + JSON.stringify(o));
  }
  // a hunk that adds two whole functions closes only what it opened
  const J = "function a() {\n  return 1;\n}\n";
  assert.deepEqual(defsOf("a.js", J, J + "\nfunction b() {\n  if (x) {\n    y();\n  }\n}\n\nfunction c() {}\n"), PURE);
});

// review of PR #143, B2 (c27c.py RS1, verbatim): in an unformatted base the indentation walk named a
// harmless column-0 nested fn; the lexer stack names the fn that owns the open {
test("8.9.27 review B2: a column-0 line inside a block names the owner of the innermost open {", { skip: !HAVE_PY }, () => {
  const RS = "pub fn a() -> i32 {\n    let v = 1;\nfn helper() {}\n    v\n}\n";
  assert.deepEqual(defsOf("a.rs", RS, RS.replace("fn helper() {}\n", "fn helper() {}\nlet v = v + 100;\n")), { defs: ["a@a.rs:1"], unattributed: [] });
  // inside an if block and a closure: stepped over to the fn
  const IF = "pub fn a() -> i32 {\n    if true {\n        let f = || {\n            1\n        };\n    }\n    1\n}\n";
  assert.deepEqual(defsOf("a.rs", IF, IF.replace("            1\n", "            1\nlet v = 100;\n")).defs, ["a@a.rs:1"]);
  // a multi-line signature: the fn named on its opening line
  const SG = "pub fn a(\n    x: i32,\n) -> i32 {\n    x\n}\n";
  assert.deepEqual(defsOf("a.rs", SG, SG.replace("    x\n}", "let v = 1;\n    x\n}")).defs, ["a@a.rs:1"]);
});

// mutants of the review of PR #143 (mutate6.py) that the earlier tests did not kill
test("8.9.27 review: the proof's parts each matter (mutants X7, X8, X9, X16, X17, X18)", { skip: !HAVE_PY }, () => {
  // X16: } then fn zz() { in Rust: the base is inside a, so the line names a
  const RS2 = "pub fn a() {\n    setup();\n    commit();\n}\nfn setup() {}\nfn commit() {}\n";
  assert.deepEqual(defsOf("a.rs", RS2, RS2.replace("    setup();\n", "    setup();\n}\n\nfn zz() {\n")).defs, ["a@a.rs:1"]);
  const B = "fn x() {}\n";
  // X17: an item ends at its ; (text after it is not allowed)
  assert.deepEqual(defsOf("a.rs", B, B + "struct S; fn z() {}\n"), { defs: [], unattributed: ["a.rs:1"] });
  // X8: a top-level let is no item
  assert.deepEqual(defsOf("a.rs", B, B + "let q = 1;\n"), { defs: [], unattributed: ["a.rs:1"] });
  // X7: a lexer error inside the item: unproven, so its lines are attributed on their own
  assert.deepEqual(defsOf("a.rs", B, B + "fn y() {\n    'ab';\n    q();\n}\n").defs, ["x@a.rs:1"]);
  // X9: a deeper line after a proven item's end is no part of the item
  const C = "fn x() {\n}\n";
  assert.deepEqual(defsOf("a.rs", C, C + "fn y() {\n    1;\n  }\n    q();\n").unattributed, ["a.rs:2"]);
  // X18: a backtick template that no later added line closes is an open quote. (The opposite case is
  // not observable: the template's own continuation lines at top level are unattributed already.)
  const J = "function a() {\n  return 1;\n}\n";
  assert.notDeepEqual(defsOf("a.js", J, J + "\nconst html = `\n  <p>x</p>\n").unattributed, []);
});

// delta review of PR #143, B3 (c27d.py, verbatim): an added ) or ] closes a base call or array
// early and a column-0 definition reopens it (Go printed [1 1] for [2], node [1,1] for [2])
test("8.9.27 review B3: ) or ] then a column-0 definition in Go, JS and Kotlin is unattributed", { skip: !HAVE_PY }, () => {
  const JS = "function run(...a) { return a.length; }\n\nexport function a() {\n  run(\n    1,\n    2\n  );\n}\n";
  const GO = "package x\n\nfunc run(a ...int) int { return len(a) }\n\nfunc A() {\n\trun(\n\t\t1,\n\t\t2,\n\t)\n}\n";
  const KT = "fun run(vararg a: Int): Int = a.size\n\nfun a() {\n    run(\n        1,\n        2\n    )\n}\n";
  const JSB = "export function a() {\n  const xs = [\n    1,\n    2\n  ];\n  return xs;\n}\n";
  const C = [
    ["JSP", "a.js", JS, JS.replace("    1,\n", "    1,\n)\nvar zz = run(\n")],
    ["GOP", "a.go", GO, GO.replace("\t\t1,\n", "\t\t1,\n)\nvar _ = run(\n")],
    ["KTP", "a.kt", KT, KT.replace("        1,\n", "        1,\n)\nval zz = run(\n")],
    ["JSB", "a.js", JSB, JSB.replace("    1,\n", "    1,\n]\nvar q = [\n")],
  ];
  for (const [k, p, b, n] of C) assert.notDeepEqual(defsOf(p, b, n).unattributed, [], k);
  // a whole new call or array at top level closes only what it opened
  const J = "function a() {\n  return 1;\n}\n";
  assert.deepEqual(defsOf("a.js", J, J + "\nconst xs = [\n  f(1),\n  2,\n];\n"), PURE);
});

// delta review of PR #143, B4 (c27e.py RSL3, verbatim): a column-0 `let w = {` is no owner
test("8.9.27 review B4: only an item owns a block; let/const/static blocks are stepped over", { skip: !HAVE_PY }, () => {
  const RSL = "fn side() -> i32 { 0 }\npub fn a() -> i32 {\nlet w = {\n    1\n};\n    w\n}\n";
  assert.deepEqual(defsOf("a.rs", RSL, RSL.replace("    1\n};", "let _z = side();\n    1\n};")), { defs: ["a@a.rs:2"], unattributed: [] });
  // macro_rules! owns its arms
  const MC = "macro_rules! m {\n    () => {\n        1\n    };\n}\n";
  assert.deepEqual(defsOf("a.rs", MC, MC.replace("        1\n", "fn zz() {}\n        1\n")).defs, ["m@a.rs:1"]);
});

// delta review mutants (mutate7.py) D2, D3, O2, O6
test("8.9.27 review: the depth is sticky and counts inside a line; the owner walk (D2, D3, O2, O6)", { skip: !HAVE_PY }, () => {
  const JS = "function setup() {}\nfunction commit() {}\n\nexport function a() {\n  setup();\n  commit();\n}\n";
  // D2: a block closed early stays closed for the hunk, even after an indented { reopens the depth
  assert.notDeepEqual(defsOf("a.js", JS, JS.replace("  setup();\n", "  setup();\n}\n  {\n@dec\nfunction zz() {\n")).unattributed, []);
  // D3: a definition line that closes a block inside the line (net 0) is unproven
  const U = "function a() {\n  if (x) {\n    s();\nfoo();\n  }\n  c();\n}\n";
  assert.notDeepEqual(defsOf("a.js", U, U.replace("foo();\n", "foo();\nvar q = 1; } else {\n")).unattributed, []);
  // O2: a lone { line (a where clause) is no owner, and the impl around it is not named
  const WH = "impl Foo {\n    fn a<T>(x: T)\n    where\n        T: Clone,\n    {\n        x;\n    }\n}\n";
  assert.deepEqual(defsOf("a.rs", WH, WH.replace("        x;\n", "        x;\nlet v = 1;\n")), { defs: [], unattributed: ["a.rs:6"] });
  // O6: a line that closes one block and opens the next owns the new entry (its keyword is not
  // read, so the owner is unknown); the earlier fn a is not named
  const PB = "impl Foo {\n    fn a() {\n        1;\n    } fn b() {\n        2;\n    }\n}\n";
  assert.deepEqual(defsOf("a.rs", PB, PB.replace("        2;\n", "        2;\nlet v = 100;\n")), { defs: [], unattributed: ["a.rs:5"] });
});
