// max 8.9.33 (yaadgaar #174, ADR-1575): changed_defs.py prints two lists of changed lines that
// no definition owns. `unattributed`: lines proven to be module-level code (an import, a top-level
// statement); they keep the plan-scope rule (a finding only in a file the plan does not name).
// `unproven`: every line the program cannot attribute safely (each fail-closed escape: a hunk-end
// state mismatch, an undecidable scan, a column-0 definition not proven whole and top-level, a
// column-0 statement in a brace-language body, ...); the build caller check stops on any unproven
// line, whether or not the plan names its file. Until 8.9.32 both went to unattributed, which
// passed in a planned file, so each fail-closed path was open there.
// Also: a line that starts inside a string, comment or bracket is a line of the statement that
// opened it (its indent says nothing), so its owner is that statement's definition.
// These tests run the shipped program on git trees, and the workflow on scripted relays.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync, happy, run, call, ARGS, defsOut } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

// the program's lists for one file changed from `before` to `after` (after null: the file is deleted)
function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8933-");
  try {
    writeFileSync(join(wt, path), before);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD").trim();
    if (after === null) rmSync(join(wt, path));
    else writeFileSync(join(wt, path), after);
    sh(wt, "git", "add", "-A");
    const tree = sh(wt, "git", "write-tree").trim();
    const r = spawnSync("python3", ["-I", PROG, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: o.unattributed, unproven: o.unproven };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const up = (defs, ...lines) => ({ defs, unattributed: [], unproven: lines });
const honest = (...lines) => ({ defs: [], unattributed: lines, unproven: [] });

const T = "\n\ndef g():\n    return zz()\n";
const DZ = "\n\ndef zz():\n    return 1\n";
const F2 = "def x():\n    return 1\n\n\ndef z():\n    return 2\n";
const JSF = "function a() {\n  let v = 1;\n  return v;\n}\n";
const ins = (base, after, text) => {
  const L = base.split("\n");
  const i = L.indexOf(after) + 1;
  assert.ok(i > 0, after);
  return [...L.slice(0, i), ...text.replace(/\n$/, "").split("\n"), ...L.slice(i)].join("\n");
};

// one case per escape site of changed_defs.py (each was unattributed in 8.9.32)
test("8.9.33 (#174): each fail-closed escape writes its line to unproven, never to unattributed", { skip: !HAVE_PY }, () => {
  // py_shadow: a star import, or a base that does not parse and holds the name
  assert.deepEqual(defsOf("a.py", "from m import *\n" + T, "from m import *\n" + T + DZ), up([], "a.py:5"), "SHADOW_STAR");
  assert.deepEqual(defsOf("a.py", 'print "x"\n' + T, 'print "x"\n' + T + DZ), up([], "a.py:5"), "SHADOW_NO_PARSE");
  // a removed decorator-shaped line inside the bracket of a decorator that belongs to no definition
  assert.deepEqual(defsOf("m.py", "@dec(\n    1,\n    @x,\n)\nprint(1)\n", "@dec(\n    1,\n)\nprint(1)\n"), up([], "m.py:3"), "DECO_NO_DEF");
  // an added line of such a decorator statement
  assert.deepEqual(defsOf("m.py", "@dec(\n    1,\n)\nprint(1)\n", "@dec(\n    1,\n    2,\n)\nprint(1)\n"), up([], "m.py:2"), "DECO_NO_DEF_ADDED");
  // Rust: the lexer state after the hunk differs from the base (rcheck)
  assert.deepEqual(defsOf("a.rs", "fn a() -> i32 {\n    1\n}\n\nfn b() {}\n", "fn a() -> i32 {\n    1\n}\nconst S: &str = \"\n\nfn b() {}\n"), up([], "a.rs:3"), "RCHECK");
  // JS: the multi-line string state after the hunk differs (the review's e3: a template swallows evil and k)
  assert.deepEqual(
    defsOf("a.mjs", 'export function evil() { return "real"; }\nexport const k = 1; // `; }\n', 'export function nn() {\n  return `\nexport function evil() { return "real"; }\nexport const k = 1; // `; }\n'),
    up(["evil@a.mjs:1", "k@a.mjs:2"], "a.mjs:1"), // review of PR #152: the depth check names the swallowed lines too
    "ML_HUNK_END",
  );
  // Python: the scan state after the hunk differs (a string opened around def z)
  assert.deepEqual(defsOf("m.py", F2, ins(F2, "    return 1", '\n\ndef y():\n    return """')), up([], "m.py:4"), "PY_HUNK_END");
  // Python: a removed def header whose body joins a module-level block
  const IF = "if X:\n    a = 1\n\ndef f():\n    s = 1\n";
  assert.deepEqual(defsOf("m.py", IF, IF.replace("def f():\n", "")), up(["f@m.py:4"], "m.py:4"), "PY_HEADER_REMOVED");
  // Python: a column-0 def not proven whole and top-level (py_proven), no column-0 base def around it
  const M = 'if __name__ == "__main__":\n    main()\n    tail()\n';
  assert.deepEqual(defsOf("m.py", M, ins(M, "    main()", "def y():")), up([], "m.py:2"), "PY_PROVEN");
  // Rust: a column-0 item with text after its end
  assert.deepEqual(defsOf("a.rs", "fn x() {}\n", "fn x() {}\nfn y() {} fn z() {}\n"), up([], "a.rs:1"), "RS_COLUMN0");
  // the languages with no lexer: a column-0 definition line in a body; C# (no scan)
  assert.deepEqual(defsOf("a.js", JSF, JSF.replace("  let v = 1;\n", "  let v = 1;\nlet w = v + 100;\n")), up([], "a.js:2"), "BRACE_COLUMN0");
  // C#: an undecidable scan (8.10.9: a hole that spans lines; 8.9.33: any multi-line literal)
  const CS = 'class A {\n    string Q = $@"{\nx}";\n}\n';
  assert.deepEqual(defsOf("a.cs", CS, CS + "\nclass Z {}\n"), up([], "a.cs:4"), "CSHARP_NONE");
  // an indented definition line inside a multi-line string (ml_open)
  const K = 'class A {\n    val s = """\n        hello\n        world\n    """.trimIndent()\n    fun b() {}\n}\n';
  assert.deepEqual(defsOf("a.kt", K, K.replace("        world\n", "        world\n    fun zz() {}\n")), up([], "a.kt:4"), "ML_OPEN_INDENTED");
});

test("8.9.33 (#174): a line with no enclosing definition is module-level only with a proof; else unproven", { skip: !HAVE_PY }, () => {
  // brace languages: a column-0 statement inside a body (added or removed), a C preprocessor line
  assert.deepEqual(defsOf("a.js", JSF, JSF.replace("  let v = 1;\n", "  let v = 1;\nfoo(v);\n")), up([], "a.js:2"), "JS_CALL_IN_BODY");
  assert.deepEqual(defsOf("a.js", JSF.replace("  let v = 1;\n", "  let v = 1;\nfoo(v);\n"), JSF), up([], "a.js:3"), "JS_CALL_REMOVED");
  const C = "int a() {\n  int v = 1;\n  return v;\n}\n";
  assert.deepEqual(defsOf("a.c", C, C.replace("  int v = 1;\n", "  int v = 1;\n#ifdef X\n  v = 2;\n#endif\n")), up(["a@a.c:1"], "a.c:2"), "C_PREPROCESSOR");
  // the line after it is a column-0 closer
  assert.deepEqual(defsOf("a.go", "package a\n\nfunc a() {\nx()\n}\n", "package a\n\nfunc a() {\ny()\n}\n"), up([], "a.go:4"), "GO_BEFORE_CLOSER");
  // Rust: an open { on the lexer stack: the base owner (rs_owner) is named, an added line is unproven
  assert.deepEqual(defsOf("a.rs", "fn a() {\n    let v = 1;\nfoo(v);\n}\n", "fn a() {\n    let v = 1;\nfoo(w);\n}\n"), up(["a@a.rs:1"], "a.rs:3"), "RS_BLOCK");
  // each part of the brace proof: the line after is a column-0 closer; the line before opens a
  // block; C# with a multi-line literal (no scan)
  const GB = "package a\n\nfunc a() {\nx()\ny()\n}\n";
  assert.deepEqual(defsOf("a.go", GB, GB.replace("y()", "z()")), up([], "a.go:5"), "GO_NEXT_CLOSER");
  assert.deepEqual(defsOf("a.go", GB, GB.replace("x()", "w()")), up([], "a.go:4"), "GO_PREV_OPENER");
  // 8.10.9 (yaadgaar #166.1): C# is scanned: a line of a verbatim string names its statement's owner
  const CL = 'class A {\n    string Q = @"\nhello\nworld\n";\n}\n';
  assert.deepEqual(defsOf("a.cs", CL, CL.replace("world", "earth")), up(["A@a.cs:1"]), "CSHARP_LITERAL");
  // an added } closes a early, and a column-0 line the patterns do not read as a definition
  // (`void` is no name) takes over a's tail (REV143 C1)
  const C1 = "void setup(void) {}\n\nvoid a(void) {\n    setup();\n    commit();\n}\n";
  assert.deepEqual(defsOf("a.c", C1, C1.replace("    setup();\n", "    setup();\n}\n\nvoid zz(void) {\n")).unproven, ["a.c:4"], "C_TAIL_STEAL");
  // Rust: a changed item header the patterns do not read (-> in its generics)
  const RG = "use x;\n\nimpl<F: Fn(i32) -> i32> X<F> {\n    fn a(&self) -> i32 {\n        1\n    }\n}\n";
  assert.deepEqual(defsOf("a.rs", RG, RG.replace("X<F> {", "X<F> /*x*/ {")), up([], "a.rs:3"), "RS_UNREAD_HEADER");
  // Python: a form feed in the indent; an undecidable scan (a deleted file: no hunk-end check)
  assert.deepEqual(defsOf("m.py", "def f():\n    a = 1\n\x0c    b = 2\n", "def f():\n    a = 1\n\x0c    b = 3\n"), up([], "m.py:3"), "FORM_FEED");
  assert.deepEqual(defsOf("m.py", 'S = f"{x\n}"\nprint(1)\n', null), up(["S@m.py:1"], "m.py:2", "m.py:3"), "UNDECIDABLE");
  // Python (the planned-file fuzz): a continuation line at column 0 ends no block, so the removed
  // line names f1 (8.9.32: unattributed); a removed module-level block header whose body stays
  // makes that body join class A, so A is named (8.9.32: unattributed)
  assert.deepEqual(defsOf("m.py", "def f1(a=0):\n    lam = (a +\n1)\n    return lam\n", "def f1(a=0):\n    lam = (a +\n1)\n"), { defs: ["f1@m.py:1"], unattributed: [], unproven: [] }, "PY_CONTINUATION");
  assert.deepEqual(defsOf("m.py", "class A:\n    x = 1\n\n\nif X:\n    import os\n", "class A:\n    x = 1\n\n\n    import os\n"), { defs: ["A@m.py:1"], unattributed: ["m.py:5"], unproven: [] }, "PY_BLOCK_HEADER_REMOVED");
  // an added decorator above an @( ... ) decorator (PEP 614) decorates the def below both
  const PD = "import os\n\n@(\n    dec\n)\ndef f1():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", PD, PD.replace("import os\n", "import os\n@dec\n")), { defs: ["f1@m.py:6"], unattributed: [], unproven: [] }, "PY_PAREN_DECORATOR");
});

test("8.9.33 (#174): honest module-level code stays unattributed", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("m.py", "import os\n\n\ndef f():\n    return os\n", "import os\nimport sys\n\n\ndef f():\n    return os\n"), honest("m.py:1"), "PY_IMPORT");
  assert.deepEqual(defsOf("m.py", "def f():\n    return 1\n\n\nf()\n", "def f():\n    return 1\n\n\nf()\nprint(f())\n"), honest("m.py:5"), "PY_CALL");
  assert.deepEqual(defsOf("m.py", '"""Mod.\n\nMore.\n"""\nimport os\n', '"""Mod.\n\nMore text.\n"""\nimport os\n'), honest("m.py:3"), "PY_MODULE_DOCSTRING");
  // a def-shaped line inside a module-level string that no definition owns
  assert.deepEqual(defsOf("m.py", 'print("""\ndef q():\n""")\n', 'print("""\n""")\n'), honest("m.py:2"), "PY_STRING_STATEMENT");
  assert.deepEqual(
    defsOf("a.js", 'import x from "y";\n\nfunction a() {\n  return 1;\n}\n', 'import x from "y";\nimport z from "w";\n\nfunction a() {\n  return 1;\n}\nfoo();\n'),
    honest("a.js:1", "a.js:5"),
    "JS_IMPORT_AND_CALL",
  );
  assert.deepEqual(defsOf("a.rs", "use a::b;\n\nfn x() {}\n", "use a::b;\nuse a::c;\n\nfn x() {}\n"), honest("a.rs:1"), "RS_USE");
  assert.deepEqual(defsOf("a.go", 'package a\n\nimport "os"\n\nfunc a() {}\n', 'package a\n\nimport (\n\t"os"\n\t"io"\n)\n\nfunc a() {}\n'), honest("a.go:3"), "GO_IMPORT");
  // a column-0 comment line between top-level items
  assert.deepEqual(defsOf("a.js", "const a = 1;\n// c\nconst b = 2;\n", "const a = 1;\n// d\nconst b = 2;\n"), honest("a.js:2"), "JS_COMMENT");
});

test("8.9.33 (#174): a line inside a multi-line string is a line of the statement that opened it", { skip: !HAVE_PY }, () => {
  // 8.9.32: unattributed (its column-0 indent read as module level)
  assert.deepEqual(defsOf("m.py", 'def f():\n    x = """\nabc\n"""\n    return x\n', 'def f():\n    x = """\nabd\n"""\n    return x\n'), { defs: ["f@m.py:1"], unattributed: [], unproven: [] }, "PY_DOCSTRING_LINE");
  const GO = "package x\n\nfunc A() string {\n\treturn `\nhello\nworld\n`\n}\n";
  assert.deepEqual(defsOf("a.go", GO, GO.replace("hello\n", "hello\nbye\n")), { defs: ["A@a.go:3"], unattributed: [], unproven: [] }, "GO_RAW_STRING");
  // the definition the indent walk names (the 8.9.32 reading: fake, a line inside the template) is
  // still recorded next to the statement's owner (a), so no name 8.9.32 recorded is lost
  const TF = "function a() {\n  return `\nfunction fake() {\n    inner\n}\n`;\n}\n";
  assert.deepEqual(defsOf("a.js", TF, TF.replace("inner", "outer")), { defs: ["a@a.js:1", "fake@a.js:3"], unattributed: [], unproven: [] }, "KEEPS_8932_NAME");
  // an added string the hunk opens in f: f is named, nothing else
  assert.deepEqual(defsOf("m.py", "def f():\n    return 1\n", 'def f():\n    x = """\nabc\n"""\n    return 1\n'), { defs: ["f@m.py:1"], unattributed: [], unproven: [] }, "PY_ADDED_STRING");
});

// the workflow side: buildCallerFindings and the relay
function planned(files, more) {
  const s = happy();
  s["role:scope-and-plan"].allowed_additions = { files, symbols: [], deps: [], settings: [] };
  s["infra:changed-defs:r1"] = defsOut([], more);
  return s;
}

// Max's ruling on PR #152: cut the false stops by proving more lines, never by weakening a check
test("8.9.33 (#174): the false-stop proofs place real lines (docstring, signature, carried statement)", { skip: !HAVE_PY }, () => {
  // a def-shaped column-0 line inside a module docstring is no definition: a module-level line
  const DOC = '"""Mod.\n\nOld text.\n"""\n\nimport os\n';
  assert.deepEqual(defsOf("m.py", DOC, DOC.replace("Old text.\n", "Old text.\nmodule runs in the hook process (``a.py`` dispatches\n")), honest("m.py:3"), "DOC_COL0");
  // a changed first line of a multi-line signature, with the removed def above it in the same hunk:
  // the base body after the hunk stays under the new header
  const SIG = "import os\n\n\ndef g():\n    return 1\n\n\ndef f(  # noqa: x\n    a,\n    b,\n):\n    return a\n";
  assert.deepEqual(defsOf("m.py", SIG, "import os\n\n\ndef f(  # noqa: y\n    a,\n    b,\n):\n    return a\n"), { defs: ["g@m.py:4", "f@m.py:8"], unattributed: [], unproven: [] }, "SIG_FIRST");
  // a hunk that ends inside a bracket its own added line opens: the base lines up to the next hunk
  // carry the state check, each named by its owners on both sides
  const CB = 'def f(rows):\n    out = []\n    for r in rows:\n        out.append(r)\n    out.append(\n        "tail "\n        "more"\n    )\n    return out\n\n\ndef g():\n    return 2\n';
  const CN = 'def f(rows):\n    out = []\n    for r in rows:\n        out.append(r)\n    return out\n\n\n@deco(\n    exempt=(\n        "tail "\n        "more"\n    )\n)\ndef h():\n    return 3\n\n\ndef g():\n    return 2\n';
  assert.deepEqual(defsOf("m.py", CB, CN), { defs: ["f@m.py:1"], unattributed: ["m.py:5"], unproven: [] }, "CARRY");
});

// the committed 8.9.33 (and 8.9.32) recorded nothing here: a column-0 block header added inside a
// def takes the def's tail out of it (pyfuzz7 generates block headers; pyfuzz4-6 did not)
test("8.9.33 (#174): a column-0 `if` added inside a def names that def (its tail moved out of it)", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("m.py", "def f():\n    a = 1\n    return a\n", "def f():\n    a = 1\nif X:\n    return a\n"), { defs: ["f@m.py:1"], unattributed: ["m.py:2"], unproven: [] });
});

// a JS template nested in a ${...}, and a regex in one, are read as in code (the scan was undecidable
// from that line on, so every later changed line was unproven). Checked against node's own parser
// (a random-program oracle: 0 wrong line states in 24,171 lines; it kills both mutants of this rule)
test("8.9.33 (#174): a nested JS template and a regex inside ${...} keep the scan decidable", { skip: !HAVE_PY }, () => {
  const B = "function a(xs) {\n  const s = `n: ${xs.map((t) => `<b>${t}</b>`).join('')} v${String(1).replace(/^v/, '')}`;\n  return s;\n}\n\nfunction b() {\n  return 1;\n}\n";
  assert.deepEqual(defsOf("a.js", B, B.replace("  return 1;\n", "  return 2;\n")), { defs: ["b@a.js:6"], unattributed: [], unproven: [] });
  assert.deepEqual(defsOf("a.js", B, B.replace("  return s;\n", "  return s + 1;\n")), { defs: ["a@a.js:1"], unattributed: [], unproven: [] });
});

// a new JS function added after the tail of another, closed by that function's base closer: no base
// code line moves into the new block when that closer is the first base code line after the hunk
// and the bracket depth is kept; a moved base line, or a changed depth, stays unproven
test("8.9.33 (#174): a JS function added at the end of another is proven when its closer is the base closer", { skip: !HAVE_PY }, () => {
  const B = "function a(p) {\n  const b = p;\n  return b;\n}\n\nfunction z() {\n  return 0;\n}\n";
  assert.deepEqual(defsOf("a.js", B, B.replace("  return b;\n", "  return b + 1;\n}\nfunction c(q) {\n  return q;\n")), { defs: ["a@a.js:1"], unattributed: [], unproven: [] }, "NONE");
  assert.deepEqual(defsOf("a.js", B, B.replace("  const b = p;\n", "  const b = p;\n}\nfunction c(q) {\n")), up([], "a.js:2"), "MOVED");
  assert.deepEqual(defsOf("a.js", B, B.replace("  return b;\n", "  return b + 1;\n}\nfunction c(q) {\n  if (q) {\n")), up(["a@a.js:1", "z@a.js:6"], "a.js:3"), "DEPTH"); // z is swallowed: the depth check names it
  // indented close-only base lines before the column-0 closer are closers too
  const R = "function a(p) {\n  run(() => {\n    go(p);\n  });\n}\n";
  assert.deepEqual(defsOf("a.js", R, R.replace("    go(p);\n", "    go(p + 1);\n  });\n}\nfunction c(q) {\n  run(() => {\n    go(q);\n")), { defs: ["a@a.js:1"], unattributed: [], unproven: [] }, "CLOSERS");
  // a block comment in the hunk counts no bracket (its { is text); the column-0 comment is module-level
  const J = "function a(p) {\n  return p;\n}\n";
  assert.deepEqual(defsOf("a.js", J, J.replace("  return p;\n", "  return p + 1;\n}\n\n/**\n * c {x}\n */\nfunction c(q) {\n  return q;\n")), { defs: ["a@a.js:1"], unattributed: ["a.js:2"], unproven: [] }, "JSDOC");
});

// a / right after a name on its line is a division (no regex can follow an expression), so a line
// such as `Math.floor(a.half / RING)); // note` keeps the JS scan decidable (it was two readings that
// disagree). The keywords still decide nothing (`typeof /a/` is a regex)
test("8.9.33 (#174): a JS / after a name is a division, and a later changed line is attributed", { skip: !HAVE_PY }, () => {
  const B = "function a(o) {\n  const n = Math.floor(o.half / RING); // tiers each side\n  return n;\n}\n\nfunction b() {\n  return typeof /x/;\n}\n";
  assert.deepEqual(defsOf("a.js", B, B.replace("  return n;\n", "  return n + 1;\n")), { defs: ["a@a.js:1"], unattributed: [], unproven: [] });
});

// review of PR #152 (blocker): a brace-language hunk can leave the bracket depth changed past its
// end, so unchanged base lines move into or out of a block. After each hunk the running depth
// (added minus removed, over every hunk so far) must be zero, else each base code line up to the
// next hunk changed its block: a definition line names itself, an indented line its owner, a
// column-0 line unproven; a depth the scan cannot count: unproven
test("8.9.33 (#174): a brace hunk that leaves the bracket depth changed names or unproves the base lines after it", { skip: !HAVE_PY }, () => {
  // proof A: a function left open swallows h and the exports; a } added at the end closes it
  const A = "function a() { return 0; }\nfunction f() {\n  a();\n}\nfunction h() { return 1; }\nmodule.exports = { f, h };\n";
  const AN = "function a() { return 0; }\nfunction f() {\n  a();\n}\nfunction g(y) {\n  if (y) {\n    a();\n  }\n\nfunction h() { return 1; }\nmodule.exports = { f, h };\n}\n";
  const ra = defsOf("a.js", A, AN);
  assert.ok(ra.defs.includes("h@a.js:5"), JSON.stringify(ra));
  assert.ok(ra.unproven.includes("a.js:6"), JSON.stringify(ra));
  // the Kotlin form
  const K = "fun f(): Int {\n    return 1\n}\n\nfun h(): Int {\n    return 2\n}\n";
  const KN = "fun f(): Int {\n    return 1\n}\n\nfun g(): Int {\n    return 0\n\nfun h(): Int {\n    return 2\n}\n}\n";
  assert.ok(defsOf("a.kt", K, KN).defs.includes("h@a.kt:5"), "KOTLIN");
  // proof B: a module-level } moved below a statement: that statement is unproven
  const B = "export let n = 0;\nif (process.env.X) {\n  n = 1;\n}\nn = 2;\n";
  assert.ok(defsOf("a.js", B, "export let n = 0;\nif (process.env.X) {\n  n = 1;\nn = 2;\n}\n").unproven.length > 0, "MOVED_CLOSER");
  // an honest split edit inside a function: the function is named, nothing unproven
  const S = "function f(x) {\n  a();\n  b();\n  c();\n  d();\n  e();\n}\n";
  assert.deepEqual(defsOf("a.js", S, "function f(x) {\n  if (x) {\n  a();\n  b();\n  c();\n  d();\n  }\n  e();\n}\n"), { defs: ["f@a.js:1"], unattributed: [], unproven: [] }, "SPLIT");
  // a removed function with a one-line /** ... { */ comment: the comment counts no bracket, the
  // depth stays zero, nothing after it is unproven
  const D = "/** A. */\nexport function a() {\n  return 1;\n}\n\n/** B { */\nexport function b() {\n  return 2;\n}\n\nexport const c = 3;\n";
  assert.deepEqual(defsOf("a.ts", D, "/** A. */\nexport function a() {\n  return 1;\n}\n\nexport const c = 3;\n").unproven, [], "ONE_LINE_COMMENT");
});

// delta review of PR #152 at 1223a26: the depth count reads a JS / with the scan's own regex and
// division rules; an undecided / is counted both ways, and two counts that differ are uncountable
test("8.9.33 (#174): the JS depth count reads / as the scan does (a / after } is no regex)", { skip: !HAVE_PY }, () => {
  const A = "function a() { return 0; }\nfunction f() {\n  a();\n}\nfunction h() { return 1; }\nmodule.exports = { f, h };\n";
  for (const body of [
    "  let q = function () {} / 1; if (y) { let z = 1 / 1;",
    "  let q = {} / 1; if (y) { let z = 1 / 1;",
    "  let q = (a) / 2; if (y) { let z = 3 / 1;",
    "  let q = [1][0] / 2; if (y) { let z = 1 / (2);",
  ]) {
    const r = defsOf("a.js", A, A.replace("}\nfunction h", "}\nfunction g(y) {\n" + body + "\n}\nfunction h") + "}\n");
    assert.ok(r.defs.includes("h@a.js:5") || r.unproven.length > 0, body + " " + JSON.stringify(r));
  }
  // `return /re/` at a line start after a line that cannot end in a . is a regex (the scan's dot
  // rule): the depth is counted, nothing is unproven
  const R = 'function r(label) {\n  return /^a:/.test(label) ? new RegExp("^" + label.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")) : label;\n}\nfunction s() {\n  return 1;\n}\n';
  const RN = R.replace(/  return \/\^a.*\n/, () => '  const esc = label.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");\n  if (/^a:/.test(label)) return new RegExp("^" + esc);\n  return label;\n');
  assert.deepEqual(defsOf("a.js", R, RN), { defs: ["r@a.js:1"], unattributed: [], unproven: [] }, "RETURN_REGEX");
});

// PHP and C# depth is counted per line: only a heredoc, nowdoc or ?> line (PHP) or a verbatim or raw
// string line (C#) is uncountable, so an honest one-line edit in a method names that method only
test("8.9.33 (#174): PHP and C# depth is counted per line; an honest one-line edit names one method", { skip: !HAVE_PY }, () => {
  const P = "<?php\nclass A {\n    public function f($x) {\n        $s = 'a{';\n        return $x;\n    }\n\n    public function g() {\n        return \"}\";\n    }\n}\n";
  assert.deepEqual(defsOf("a.php", P, P.replace("return $x;", "return $x + 1;")), { defs: ["f@a.php:3"], unattributed: [], unproven: [] }, "PHP_ONE_LINE");
  // a PHP method left open swallows the next one: that one is named
  const PN = P.replace("        return $x;\n    }\n", "        return $x;\n    }\n    public function k() {\n        if ($x) {\n");
  assert.ok(defsOf("a.php", P, PN.replace(/}\n$/, "}\n}\n}\n")).defs.includes("g@a.php:8"), "PHP_OPEN");
  // a heredoc line in the hunk: 8.10.9 (yaadgaar #166.1) counts it (the text counts nothing); a hole
  // that spans lines is still uncountable
  const H = "<?php\nfunction f() {\n    $a = 1;\n}\nfunction g() {\n    return 2;\n}\n";
  assert.deepEqual(defsOf("a.php", H, H.replace("    $a = 1;\n", "    $a = <<<EOT\n  x {\nEOT;\n")), { defs: ["f@a.php:2"], unattributed: [], unproven: [] }, "PHP_HEREDOC");
  assert.ok(defsOf("a.php", H, H.replace("    $a = 1;\n", "    $a = <<<EOT\n  x {$a[\n1]}\nEOT;\n")).unproven.length > 0, "PHP_HEREDOC_HOLE");
  // C#: a verbatim string elsewhere in the file makes only its own lines uncountable (1223a26:
  // the whole file, so B was named and its string line unproven)
  const C = 'class A {\n    void F() {\n        x();\n    }\n}\nclass B {\n    string Q = @"\nhello";\n}\n';
  // 8.9.36 (yaadgaar #179): `void F()` is read as a definition, so F is named, not its class A
  assert.deepEqual(defsOf("a.cs", C, C.replace("x();", "x(1);")), { defs: ["F@a.cs:2"], unattributed: [], unproven: [] }, "CSHARP_ONE_LINE");
});

// delta review of PR #152 at 25d2e5f: a PHP "..." or C# $"..." string holds interpolation holes,
// and a hole may hold a nested ". The count tracks the holes (a quote and depth stack); a PHP // or
// # comment ends at ?> (that line is uncountable); a C# preprocessor line counts nothing
test("8.9.33 (#174): PHP and C# interpolation holes, PHP ?> in a comment, C# preprocessor lines", { skip: !HAVE_PY }, () => {
  const PB = "<?php\n\nfunction f($a) {\n    return 1;\n}\n\nfunction h() {\n    return 2;\n}\n\necho h();\n";
  const PI = "<?php\n\nfunction f($a) {\n    if ($a) {\n        $s = \"x {$a[\"}\"]} y\";\n    return 1;\n}\n\nfunction h() {\n    return 2;\n}\n\necho h();\n}\n";
  const ri = defsOf("a.php", PB, PI);
  assert.ok(ri.defs.includes("h@a.php:7") && ri.unproven.includes("a.php:11"), "PHP_INTERP " + JSON.stringify(ri));
  // a one-line edit with a hole stays a one-method edit
  assert.deepEqual(defsOf("a.php", PB, PB.replace("    return 1;", '    return "v {$a["k"]} ${a}";')), { defs: ["f@a.php:3"], unattributed: [], unproven: [] }, "PHP_HOLE_EDIT");
  // a // comment ends at ?>: the } after it is no comment, and that line cannot be counted
  assert.ok(defsOf("a.php", PB, PB.replace("    return 1;\n", "    return 1;\n    // a ?> }\n")).unproven.length > 0, "PHP_COMMENT_CLOSE_TAG");
  const CB = "class A {\n    void F(bool x) {\n        y();\n    }\n}\nclass B {\n    void H() {\n        z();\n    }\n}\n";
  // a nested " in a hole: the } inside it is text; a left-open if swallows B
  const CI = CB.replace("        y();\n    }\n}\n", '        y();\n        if (x) {\n        var s = $"{(x ? "}" : "")}";\n    }\n}\n') + "}\n";
  const rc = defsOf("a.cs", CB, CI);
  assert.ok(rc.defs.includes("B@a.cs:6") || rc.unproven.length > 0, "CS_INTERP " + JSON.stringify(rc));
  // 8.9.36 (yaadgaar #179): `void F(bool x)` is read as a definition, so F is named, not its class A
  assert.deepEqual(defsOf("a.cs", CB, CB.replace("        y();", '        var s = $"{(x ? "{" : "")}";')), { defs: ["F@a.cs:2"], unattributed: [], unproven: [] }, "CS_HOLE_EDIT");
  assert.deepEqual(defsOf("a.cs", CB, CB.replace("        y();", "        #region {\n        y();")), { defs: ["F@a.cs:2"], unattributed: [], unproven: [] }, "CS_REGION");
});

// delta review of PR #152 at 2820add: after ?> a PHP file is HTML again (its text counts no bracket)
// until <?php or <?=; a // or # comment ends at ?>. Proofs p3 and p4, and a template one-line edit
test("8.9.33 (#174): PHP ?> returns to HTML; the code before ?> and after <?php is counted", { skip: !HAVE_PY }, () => {
  const B3 = "<?php\nfunction f($a) {\n    $r = 1; // done ?>\n<?php\n    return $r;\n}\n\nfunction h() {\n    return 2;\n}\n\necho h();\n";
  const N3 = "<?php\nfunction f($a) {\n    if ($a) {\n    $r = 1; // done ?>\n}\n<?php\n    return $r;\n}\n\nfunction h() {\n    return 2;\n}\n\necho h();\n}\n";
  const r3 = defsOf("a.php", B3, N3);
  assert.ok(r3.defs.includes("h@a.php:8") && r3.unproven.length > 0, "P3 " + JSON.stringify(r3));
  const B4 = "<?php\nfunction f($items) {\n    ?>\n    <ul>\n    <?php\n        $n = count($items);\n    ?>\n    </ul>\n    <?php\n}\n\nfunction h() {\n    return 2;\n}\n\necho h();\n";
  const N4 = "<?php\nfunction f($items) {\n    ?>\n    <ul>\n    <?php\n        $n = count($items);\n        if ($n) {\n    ?>\n    <b>}</b>\n    </ul>\n    <?php\n}\n\nfunction h() {\n    return 2;\n}\n\necho h();\n}\n";
  const r4 = defsOf("a.php", B4, N4);
  assert.ok(r4.defs.includes("h@a.php:12") && r4.unproven.length > 0, "P4 " + JSON.stringify(r4));
  // a one-line edit in a template function names that function only
  assert.deepEqual(defsOf("a.php", B4, B4.replace("count($items)", "count($items) + 1")), { defs: ["f@a.php:2"], unattributed: [], unproven: [] }, "TEMPLATE_EDIT");
});

// a test-time oracle: PHP's own tokenizer (token_get_all, TOKEN_PARSE) gives each line's net bracket
// count; php_counts must give the same number or None, on shapes with ?>, HTML holding braces, <?=,
// HTML before the first <?php, ?> in comments and strings, holes, heredocs
const HAVE_PHP = spawnSync("php", ["-v"], { encoding: "utf8" }).status === 0;
test("8.9.33 (#174): php_counts agrees with PHP's tokenizer on every line it counts", { skip: !HAVE_PY || !HAVE_PHP }, () => {
  const PARTS = [
    "    ?>\n    <ul>{x}\n    <?php\n", "    ?><b>}</b><?php\n", "    $r = 1; // done ?>\n<?php\n", "    $r = 1; # x ?> {\n<?php\n",
    "?>\n<p><?= $a['}'] ?></p>\n<?php\n", "    $s = \"?> {\";\n", "    $s = '?>';\n", "    /* ?> { */\n", "    if ($a) { $b = [1]; }\n",
    "    $s = \"x {$a[\"}\"]} y\";\n", "    $h = <<<EOT\n  ?> {\n  EOT;\n", "    ?>\n  <div>\n    <?php if ($a): ?>{<?php endif; ?>\n  </div>\n<?php\n",
  ];
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const wt = scratchRepo("fleet-8933-php-");
  try {
    const paths = [];
    for (let k = 0; k < 60; k++) {
      let body = "";
      for (let j = 0; j < 2 + rnd(5); j++) body += PARTS[rnd(PARTS.length)];
      const head = rnd(3) === 0 ? "<html>{\n<?php\n" : "<?php\n";
      const p = join(wt, "c" + k + ".php");
      writeFileSync(p, head + "$a = []; $b = 1; $r = 0;\nfunction f() {\n" + body + "}\n" + (rnd(2) ? "?>\n<i>}</i>\n" : ""));
      paths.push(p);
    }
    const lst = join(wt, "list.json");
    writeFileSync(lst, JSON.stringify(paths));
    const truth = JSON.parse(spawnSync("php", [join(SCRIPTS_SRC, "..", "tests", "fixtures", "php_bracket_truth.php"), lst], { encoding: "utf8" }).stdout);
    const py = [
      "import json, sys",
      "src = open(sys.argv[1]).read().split('\\n')",
      "end = next(i for i, l in enumerate(src) if l.startswith('def ml_states'))",
      "body = '\\n'.join(('wt = base = tree = None; excl = set()' if l.startswith('wt, base, tree, excl') else 'pass' if l == 'fleet_gitdir(wt)' else l) for l in src[:end])",
      "ns = {'__file__': sys.argv[1], '__name__': 'oracle'}",
      "exec(compile(body, sys.argv[1], 'exec'), ns)",
      "print(json.dumps({p: ns['php_counts'](open(p).read().split('\\n'))[0] for p in json.load(open(sys.argv[2]))}))",
    ].join("\n");
    const ours = JSON.parse(spawnSync("python3", ["-I", "-c", py, PROG, lst], { encoding: "utf8" }).stdout);
    let lines = 0, counted = 0;
    const bad = [];
    for (const p of paths) {
      if (truth[p] === null) continue;
      truth[p].forEach((v, i) => {
        lines++;
        const o = ours[p][i];
        if (o === null || o === undefined) return;
        counted++;
        if (o !== v) bad.push(p + ":" + (i + 1) + " ours " + o + " php " + v);
      });
    }
    assert.deepEqual(bad, [], "mismatches against token_get_all");
    assert.ok(counted > lines / 2, "most lines are counted: " + counted + " of " + lines);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
});

test("8.9.33 (#174): an unproven line stops the build caller check in a planned file and in an unplanned one", async () => {
  for (const files of [["chart/c.py"], []]) {
    const out = await run(planned(files, { unproven: ["chart/c.py:3"] }), ARGS);
    assert.equal(out.result.status, "needs_human", out.result.reason);
    assert.equal(out.result.stop_gate, "callers", out.result.reason);
    assert.match(out.result.reason, /changed lines the gate cannot attribute to a definition: chart\/c\.py:3 \(/);
    assert.ok(!out.labels.includes("infra:commit:r1"));
  }
});

test("8.9.33 (#174): an honest unattributed line passes in a planned file and stops in an unplanned one, as before", async () => {
  const ok = await run(planned(["chart/c.py"], { unattributed: ["chart/c.py:1"] }), ARGS);
  assert.equal(ok.result.status, "ok", ok.result.reason);
  const no = await run(planned([], { unattributed: ["chart/c.py:1"] }), ARGS);
  assert.equal(no.result.stop_gate, "callers", no.result.reason);
  assert.match(no.result.reason, /module-level change at chart\/c\.py:1/);
});

test("8.9.33 (#174): a long unproven list is one finding: 20 lines named, the rest counted, and it still stops", async () => {
  const lines = Array.from({ length: 25 }, (_, i) => "chart/c.py:" + (i + 1));
  const out = await run(planned(["chart/c.py"], { unproven: lines }), ARGS);
  assert.equal(out.result.stop_gate, "callers", out.result.reason);
  assert.match(out.result.reason, /chart\/c\.py:20 and 5 more \(/);
  assert.ok(!/chart\/c\.py:21\b/.test(out.result.reason), out.result.reason);
});

test("8.9.33 (#174): the unproven key is printed, typed and digested in the changed_defs relay", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const c = call(out, "infra:surfaces:r1");
  assert.match(c.prompt, /\{defs, excluded, unclassified, unattributed, unproven, generated, src_new, program, digest\}/);
  const schema = JSON.stringify(c.opts.schema);
  assert.match(schema, /"unproven":\{"type":"array"/);
  // a relay that drops the key halts; one that drops an entry fails the digest
  const s = happy();
  const r = defsOut([]);
  delete r.unproven;
  s["infra:changed-defs:r1"] = r;
  const o2 = await run(s, ARGS);
  assert.equal(o2.result.status, "failed");
  assert.match(o2.result.reason, /returned no defs, excluded, unclassified, unattributed or unproven list/);
  const t = happy();
  t["infra:changed-defs:r1"] = Object.assign(defsOut([], { unproven: ["chart/c.py:3"] }), { unproven: [] });
  const o3 = await run(t, ARGS);
  assert.equal(o3.result.status, "failed");
  assert.match(o3.result.reason, /the relayed lists do not match the program's digest/);
});
