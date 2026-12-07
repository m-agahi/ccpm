// ccpmcwf 8.9.32 (yaadgaar #170): two Python fail-opens in changed_defs.py.
// (1) enclosing() was string-blind: a def-shaped line inside a base ''' string owned the changed
// string lines below it, so the real owner was not named. In a Python file a def-shaped line (or a
// decorator, or a signature closer whose opener is) that starts inside a string or a bracket is no
// definition: the owner of a changed base line steps over it, and a removed or added such line is
// attributed like any other line of its statement. An undecidable scan keeps the 8.9.31 reading
// (the hunk-end check already makes that hunk unattributed).
// (2) A new column-0 def, class or assignment whose name the base module already binds (an
// import, an assignment, a for or with target, a global) changes what the module's callers of
// that name run, but recorded nothing. Now every base binding line of that name is recorded, so
// the callers gate needs that name mapped. A `from m import *`, or a base that does not parse and
// has the name (or a star import) in its text: unattributed. These tests run the shipped program
// on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8932-");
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
const only = (...defs) => ({ defs, unattributed: [] });

const PY1 = "def f1(a=0):\n    t = '''\ndef fake():\n    pass\n'''\n    return t\n";

test("8.9.32 (#170.1): a def-shaped line inside a base string does not own the changed lines", { skip: !HAVE_PY }, () => {
  const C = "class C:\n    def m(self):\n        s = '''\n    def fake(self):\n        x\n'''\n        return s\n";
  const SC = "def f1(a=0):\n    t = '''\ndef fake(\n    b,\n):\n    pass\n'''\n    return t\n";
  for (const [k, path, base, after, want] of [
    // the #170.1 repro: the NEW file deletes `    pass`
    ["REPRO", "m.py", PY1, PY1.replace("    pass\n", ""), only("f1@m.py:1")],
    ["METHOD", "m.py", C, C.replace("        x\n", "        y\n"), only("m@m.py:2")],
    // a signature closer whose opener is a def-shaped line inside the string
    ["SIG_CLOSER", "m.py", SC, SC.replace("    pass\n", ""), only("f1@m.py:1")],
  ]) {
    assert.deepEqual(defsOf(path, base, after), want, k);
  }
});

test("8.9.32 (#170.1): a removed def-shaped or decorator line inside a string or bracket names its statement's owner", { skip: !HAVE_PY }, () => {
  const K = "def f():\n    return g(\na=1,\n)\n";
  const DS = "def f1(a=0):\n    t = '''\n@dec\ndef fake():\n'''\n    return t\n";
  for (const [k, base, after, want] of [
    ["STRING_DEF", PY1, PY1.replace("def fake():\n", ""), only("f1@m.py:1")],
    // `a=1,` reads as a column-0 assignment, but it is a keyword argument of the call
    ["BRACKET_KWARG", K, K.replace("a=1,\n", ""), only("f@m.py:1")],
    ["STRING_DECO", DS, DS.replace("@dec\n", ""), only("f1@m.py:1")],
    // the changed `b=2,` keyword line names f, and no base `b` (its base line is no definition)
    ["BRACKET_KWARG_EDIT", K.replace("a=1,\n", "a=1,\nb=2,\n"), K.replace("a=1,\n", "a=1,\nb=3,\n"), only("f@m.py:1")],
  ]) {
    assert.deepEqual(defsOf("m.py", base, after), want, k);
  }
});

test("8.9.32 (#170.1): an added def-shaped, decorator or closer line inside a string is a changed line", { skip: !HAVE_PY }, () => {
  // an indented `def` inside a class-level string is no new member of the class
  const CS = "class C:\n    X = '''\n    hello\n'''\n";
  assert.deepEqual(defsOf("m.py", CS, CS.replace("    hello\n", "    hello\n    def m2(self):\n")), only("C@m.py:1"));
  // a lone `)` inside a string changes the string
  assert.deepEqual(defsOf("m.py", PY1, PY1.replace("    pass\n", "    pass\n    )\n")), only("f1@m.py:1"));
  // a `@dec` inside the string does not belong to the def-shaped line after it: it names the
  // owner of the string's statement (review of PR #150, row 577)
  assert.deepEqual(defsOf("m.py", PY1, PY1.replace("def fake", "@dec\ndef fake")), only("f1@m.py:1"));
});

test("8.9.32 (#170.1): controls: real definitions, signatures and undecidable scans read as before", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("m.py", "class A:\n    def m(self):\n        a = 1\n", "class A:\n    def m(self):\n        a = 2\n"), only("m@m.py:2"));
  const ML = "def f(\n    a,\n) -> int:\n    return a\n";
  assert.deepEqual(defsOf("m.py", ML, ML.replace("return a", "return a + 1")), only("f@m.py:1"));
  // a line end inside an f-string field: the scan is undecidable from there; g is still named and
  // the hunk is unattributed (the hunk-end check)
  const U = 'S = f"{x\n}"\n\ndef g():\n    a = 1\n';
  assert.deepEqual(defsOf("m.py", U, U.replace("a = 1", "a = 2")), { defs: ["g@m.py:4"], unattributed: ["m.py:5"] });
  // a string with a def-shaped line, and a change outside it
  const S = "def f1(a=0):\n    t = '''\ndef fake():\n'''\n    return t\n\n\ndef f2():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", S, S.replace("return 1", "return 2")), only("f2@m.py:8"));
});

const T = "\n\ndef g():\n    return zz()\n";
const D = "\n\ndef zz():\n    return 1\n";

test("8.9.32 (#170.2): a new column-0 def that shadows a module-level name records that name's base bindings", { skip: !HAVE_PY }, () => {
  for (const [k, head, want] of [
    ["FROM", "from m import zz", ["zz@a.py:1"]],
    ["IMPORT", "import zz", ["zz@a.py:1"]],
    ["IMPORT_AS", "import a as zz", ["zz@a.py:1"]],
    ["DOTTED", "import zz.sub", ["zz@a.py:1"]],
    ["PAREN", "from m import (x,\n    zz)", ["zz@a.py:1"]],
    ["ASSIGN", "zz = 1", ["zz@a.py:1"]],
    ["TUPLE", "x, zz = 1, 2", ["zz@a.py:1"]],
    ["ANN", "zz: int = 1", ["zz@a.py:1"]],
    ["TRY", "try:\n    from m import zz\nexcept ImportError:\n    zz = None", ["zz@a.py:2", "zz@a.py:4"]],
    ["GLOBAL", "def h():\n    global zz\n    zz = 1", ["zz@a.py:2"]],
    ["FOR", "for zz in range(2):\n    pass", ["zz@a.py:1"]],
    ["WITH", "with open(p) as zz:\n    pass", ["zz@a.py:1"]],
  ]) {
    const B = head + "\n" + T;
    assert.deepEqual(defsOf("a.py", B, B + D), only(...want), k);
  }
  const B = "from m import zz\n" + T;
  assert.deepEqual(defsOf("a.py", B, B + "\n\nclass zz:\n    pass\n"), only("zz@a.py:1"), "CLASS");
  assert.deepEqual(defsOf("a.py", B, B + "\nzz = 5\n"), only("zz@a.py:1"), "NEW_ASSIGN");
  assert.deepEqual(defsOf("a.py", B, B + "\n\n@dec\ndef zz():\n    pass\n"), only("zz@a.py:1"), "DECORATED");
  // an unproven column-0 def (mid-body) names its enclosing def and the shadowed import
  assert.deepEqual(defsOf("a.py", B, B.replace("    return zz()\n", "def zz():\n    return zz()\n")), only("zz@a.py:1", "g@a.py:4"), "MID_BODY");
});

test("8.9.32 (#170.2): a star import or a base that does not parse leaves a new column-0 def unattributed", { skip: !HAVE_PY }, () => {
  for (const [k, head] of [
    ["STAR", "from m import *"],
    ["NO_PARSE", 'print "x"'],
  ]) {
    const B = head + "\n" + T;
    assert.deepEqual(defsOf("a.py", B, B + D), { defs: [], unattributed: ["a.py:5"] }, k);
  }
});

test("8.9.32 (#170.2): controls: names bound only in a function or a class, or not bound, record nothing", { skip: !HAVE_PY }, () => {
  for (const [k, head] of [
    ["LOCAL", "def h():\n    from m import zz\n    return zz"],
    ["CLASS_ATTR", "class A:\n    zz = 1"],
    ["OTHER", "from m import yy"],
  ]) {
    const B = head + "\n" + T;
    assert.deepEqual(defsOf("a.py", B, B + D), PURE, k);
  }
  // a new column-0 assignment records only an import of its name (a module variable assigned in
  // two places, or set through `global`, is no shadowing)
  for (const [k, head] of [
    ["ASSIGN_GLOBAL", "def h():\n    global zz\n    zz = 1"],
    ["ASSIGN_TUPLE", "x, zz = 1, 2"],
  ]) {
    const B = head + "\n" + T;
    assert.deepEqual(defsOf("a.py", B, B + "\nzz = 5\n"), PURE, k);
  }
  // a base that does not parse, with no word qq and no star import in it
  const B = 'print "x"\n' + T;
  assert.deepEqual(defsOf("a.py", B, B + "\n\ndef qq():\n    return 1\n"), PURE, "NO_PARSE_NO_NAME");
});

test("8.9.32 (#170 fuzz): a removed def header whose body stays names the block the body joins", { skip: !HAVE_PY }, () => {
  const CL = "class A:\n    def m(self):\n        return 1\n\n\ndef f():\n    s = 1\n    return s\n";
  assert.deepEqual(defsOf("m.py", CL, CL.replace("def f():\n", "")), only("A@m.py:1", "f@m.py:6"), "CLASS");
  const DF = "def dec(f):\n    return f\n\nasync def f0():\n    x = 1\n";
  assert.deepEqual(defsOf("m.py", DF, DF.replace("async def f0():\n", "")), only("dec@m.py:1", "f0@m.py:4"), "DEF");
  // the body joins a module-level if: no definition owns it
  const IF = "if X:\n    a = 1\n\ndef f():\n    s = 1\n";
  assert.deepEqual(defsOf("m.py", IF, IF.replace("def f():\n", "")), { defs: ["f@m.py:4"], unattributed: ["m.py:4"] }, "IF");
  // controls: a changed header keeps its body; a whole removed def takes its body with it
  const SG = "def x():\n    return 0\n\n\ndef f(a):\n    return a\n";
  assert.deepEqual(defsOf("m.py", SG, SG.replace("def f(a):", "def f(a, b):")), only("f@m.py:5"), "SIGNATURE");
  // (the same answer as 8.9.31)
  assert.deepEqual(defsOf("m.py", SG, SG.replace("def f(a):", "def f(\n    a,\n    b,\n):")), { defs: ["f@m.py:5"], unattributed: ["m.py:5"] }, "ML_SIGNATURE");
  assert.deepEqual(defsOf("m.py", SG, "def x():\n    return 0\n"), only("f@m.py:5"), "WHOLE");
  // the hunk adds a block header deeper than the body: the body still joins class A
  const CL2 = "class A:\n    def m(self):\n        return 1\n\n\ndef f():\n    s = 1\n    t = s\n";
  assert.deepEqual(defsOf("m.py", CL2, CL2.replace("def f():\n", "        if z:\n            pass\n")), only("A@m.py:1", "m@m.py:2", "f@m.py:6"), "DEEP_HEADER");
  // a `:` at a line end inside an added bracket is no block header
  assert.deepEqual(defsOf("m.py", CL2, CL2.replace("def f():\n", "x = {1:\n2}\n")), { defs: ["A@m.py:1", "f@m.py:6"], unattributed: ["m.py:6"] }, "BRACKET_COLON");
  // control: a removed line in a nested def names that def only (no header removed)
  const NEST = "def outer():\n    def inner():\n        x = 1\n        y = 0\n    y = 2\n";
  assert.deepEqual(defsOf("m.py", NEST, NEST.replace("        y = 0\n", "")), only("inner@m.py:2"), "NESTED");
});

test("8.9.32 (#170.1): statement owners, decorators and other languages", { skip: !HAVE_PY }, () => {
  // a def-shaped keyword line in a def's own parameter list names that def
  const H = "def f(\na=1,\n):\n    return a\n";
  assert.deepEqual(defsOf("m.py", H, H.replace("a=1", "a=2")), only("f@m.py:1"), "PARAMS");
  // a def-shaped argument line of a multi-line decorator names the decorated def
  const DECO0 = "@dec(\na=1,\n)\ndef f():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", DECO0, DECO0.replace("a=1,\n", "")), only("f@m.py:4"), "DECO_ARG");
  // a statement with no owner: unattributed
  const P = "print('''\ndef shown():\n''')\n";
  assert.deepEqual(defsOf("m.py", P, P.replace("def shown():\n", "")), { defs: [], unattributed: ["m.py:2"] }, "NO_OWNER");
  // a decorator's own bracket lines are stepped over to its definition (review of PR #150, row 641)
  const DA = "@dec(\nA=1,\n)\ndef f():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", DA, DA.replace("@dec(", "@deco(")), only("f@m.py:4"), "DECO_NEXT");
  // an added `@dec` inside a string is no decorator of the def after a decorator-shaped closer: it
  // names the string's statement, t (review of PR #150, row 651)
  const T2 = "t = '''\nabc\n@x'''\ndef g():\n    pass\n";
  assert.deepEqual(defsOf("m.py", T2, T2.replace("abc\n", "abc\n@dec\n")), only("t@m.py:1"), "ADDED_DECO");
  // a def-shaped line inside a string shadows nothing
  const SH = "from m import zz\n\n\ndef f1():\n    t = '''\n    x\n'''\n    return t\n";
  assert.deepEqual(defsOf("a.py", SH, SH.replace("    x\n", "    x\ndef zz():\n")), { defs: ["f1@a.py:4"], unattributed: [] }, "STRING_SHADOW"); // 8.9.33: names f1
  // a BOM before the first import
  const BOM = "\ufefffrom m import zz\n" + T;
  assert.deepEqual(defsOf("a.py", BOM, BOM + D), only("zz@a.py:1"), "BOM");
  // an added lone `)` that closes a bracket (not inside a string) still adds no behaviour
  const Z = "def f():\n    pass\nZ = g(\n    1)\n";
  assert.deepEqual(defsOf("m.py", Z, "def f():\n    pass\nZ = g(\n    1\n)\n"), only("Z@m.py:3"), "CLOSER");
  // other languages are not read with the Python scan: a JS method inside an object literal
  const JS = "const o = {\n  m() {\n    return 1;\n  },\n};\n";
  assert.deepEqual(defsOf("a.js", JS, JS.replace("return 1", "return 2")), only("m@a.js:2"), "JS");
});

test("8.9.32 (review of PR #150): a line inside a multi-line decorator names the decorated def", { skip: !HAVE_PY }, () => {
  const R = '@app.route(\n    "/x",\n)\ndef handler():\n    return 1\n';
  const R2 = R.replace('    "/x",\n', '    "/x",\n    methods=["GET"],\n');
  assert.deepEqual(defsOf("m.py", R, R.replace('"/x"', '"/y"')), only("handler@m.py:4"), "EDIT");
  assert.deepEqual(defsOf("m.py", R, R2), only("handler@m.py:4"), "ADDED");
  assert.deepEqual(defsOf("m.py", R2, R), only("handler@m.py:5"), "REMOVED");
});

test("8.9.32 (#170.4): a form feed counts as no indent (pinned, conservative)", { skip: !HAVE_PY }, () => {
  const B = "def f():\n    a = 1\n    return a\n";
  // Python reads `\x0cdef g():` at column 0: g takes over `return a`, and f is named
  assert.deepEqual(defsOf("m.py", B, "def f():\n    a = 1\n\x0cdef g():\n    return a\n"), only("f@m.py:1"), "DEF");
  // a form feed before an indented line: f is named and the hunk is unattributed
  assert.deepEqual(defsOf("m.py", B, "def f():\n    a = 1\n\x0c    return 2\n"), { defs: ["f@m.py:1"], unattributed: ["m.py:3"] }, "INDENT");
});

test("8.9.32 (re-review of PR #150): the `)` that closes a multi-line decorator is no signature closer", { skip: !HAVE_PY }, () => {
  // a new def inserted right after a multi-line decorator takes it from f1: f1 is named, not the
  // def before the decorator
  const H = "def dec(f):\n    return lambda *a: 99\n\n\ndef f0(a=0):\n    return 0\n\n\n";
  for (const [k, deco] of [
    ["PAREN", "@(\n    dec\n)\n"],
    ["CALL", "@dec(\n    1,\n)\n"],
  ]) {
    const base = H + deco + "def f1(a=0):\n    return 5\n";
    const after = H + deco + "\nasync def cfg(a=0):\n    return 7\n\ndef f1(a=0):\n    return 5\n";
    assert.deepEqual(defsOf("m.py", base, after), only("f1@m.py:12"), k);
  }
  // control: a one-line decorator (8.9.31: unattributed; 8.9.34, yaadgaar #175: f1 lost its decorator, so f1 is named too)
  const base = H + "@dec\ndef f1(a=0):\n    return 5\n";
  assert.deepEqual(defsOf("m.py", base, base.replace("@dec\n", "@dec\n\nasync def cfg(a=0):\n    return 7\n\n")), { defs: ["f1@m.py:10"], unattributed: ["m.py:9"] }, "SINGLE");
  // the pyfuzz6 shapes: each multi-line decorator, each kind of new def, tight or with blank lines
  const H2 = "def dec(f):\n    return f\n\ndef dec2(*a):\n    return lambda f: f\n\ndef f0(a=0):\n    return 0\n\n\n";
  for (const [dk, deco] of [
    ["CALL", "@dec2(\n    1,\n)\n"],
    ["PAREN", "@(\n    dec\n)\n"],
  ]) {
    for (const [nk, nd] of [
      ["DEF", "def zz(a=0):\n    return 7\n"],
      ["ASYNC", "async def zz(a=0):\n    return 7\n"],
      ["CLASS", "class Zz:\n    pass\n"],
      ["DECORATED", "@dec\ndef zz(a=0):\n    pass\n"],
    ]) {
      for (const [bk, pre, post] of [
        ["TIGHT", "", ""],
        ["BLANK", "\n", "\n"],
      ]) {
        const b2 = H2 + deco + "def f1(a=0):\n    return 5\n";
        const a2 = H2 + deco + pre + nd + post + "def f1(a=0):\n    return 5\n";
        assert.deepEqual(defsOf("m.py", b2, a2), only("f1@m.py:14"), dk + " " + nk + " " + bk);
      }
    }
  }
  // a decorator no shallower than the changed line is stepped over to an outer owner, as in 8.9.31
  const PYD = "class A:\n    def m0(self):\n        return 0\n    @dec(\n1,\n)\n  # note\n    def m1(self):\n        return 5\n";
  assert.deepEqual(defsOf("m.py", PYD, PYD.replace("# note", "# notes")), only("A@m.py:1"), "DEDENTED_CLOSER");
  // other languages keep the signature-closer reading of a decorator's `)`
  const TS = "class C {\n  m0() {\n  }\n  @Dec(\n    1,\n  )\n    // note\n  m1() {}\n}\n";
  assert.deepEqual(defsOf("a.ts", TS, TS.replace("// note", "// notes")), only("C@a.ts:1"), "TS");
});
