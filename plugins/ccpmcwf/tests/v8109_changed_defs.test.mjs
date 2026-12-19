// ccpmcwf 8.10.9 (yaadgaar #166, #172): changed_defs.py scans for C# and PHP literals, .js files
// that hold JSX, and Python residuals.
// #166.1: C# and PHP had no multi-line literal scan (ML_NONE): every definition line on the brace
// paths failed closed, and a line in or near a verbatim string or heredoc could not be counted. Now
// the per-line counters (cs_counts, php_counts) follow every literal and give the state at each line
// start, as the C/C++ and JSX scans do (Max 2026-12-03 precedent). An undecidable shape (a hole that
// spans lines, a heredoc opener with text after its label, a preprocessor line inside a literal,
// __halt_compiler) still fails closed.
// #166.3: a .js file whose plain JS scan is undecidable is read with the JSX scan, when that scan
// agrees with the plain one on every line the plain one decided, on both sides.
// #172.1: a new column-0 Python def that shadows a builtin the module uses names that builtin at the
// new def line; a name over the callers gate's read budget is module-level (unattributed) instead.
// #172.5: an added or removed blank line inside a Python string names the string's owner.
// These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after, extra = {}) {
  const wt = scratchRepo("fleet-8109-");
  try {
    for (const [p, t] of Object.entries(extra)) writeFileSync(join(wt, p), t);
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
    return { defs: o.defs.map((d) => d.name + "@" + d.at).sort(), unattributed: o.unattributed, unproven: o.unproven };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const rep = (s, a, b) => {
  assert.ok(s.includes(a), a);
  return s.replace(a, b);
};
const NONE = { defs: [], unattributed: [], unproven: [] };
const only = (...defs) => ({ defs, unattributed: [], unproven: [] });

// PHP: a heredoc, a nowdoc and a multi-line "..." string in method bodies
const PH =
  "<?php\nclass A {\n    public function f($a) {\n        $s = <<<EOT\n  text { {$a['}']}\n  more ( ${a}\n  EOT;\n" +
  "        $n = <<<'NOW'\n {$x ) \"\nNOW;\n        $q = \"one {\n two\";\n        return $s . $n . $q;\n    }\n\n" +
  "    public function g() {\n        return 1;\n    }\n}\n";

test("8.10.9 (#166.1): PHP heredoc, nowdoc and multi-line string lines are read: an edit names its owner", { skip: !HAVE_PY }, () => {
  // a text line: the owner of the statement that opened the heredoc; the definition its indent names
  // is still recorded (the JS template reading, 8.10.1)
  assert.deepEqual(defsOf("a.php", PH, rep(PH, "  more (", "  less (")), only("A@a.php:2", "f@a.php:3"), "heredoc text");
  assert.deepEqual(defsOf("a.php", PH, rep(PH, " {$x )", " {$y )")), only("A@a.php:2", "f@a.php:3"), "nowdoc text");
  // 8.10.9 known limit (as JS templates): the plain indent walk from the statement stopped at the
  // column-0 closer of the nowdoc above (NOW;), so the line was unproven. 8.10.18 (ADR-1755): the walk
  // steps over string-literal lines and names the owner, no stop (v81017_changed_defs.test.mjs)
  const st = defsOf("a.php", PH, rep(PH, " two\";", " three\";"));
  assert.ok(st.defs.includes("f@a.php:3") && st.unproven.length === 0, "string text " + JSON.stringify(st));
  assert.deepEqual(defsOf("a.php", PH, rep(PH, "  EOT;", "  EOT . 'x';")), only("A@a.php:2", "f@a.php:3"), "heredoc closing line");
  assert.deepEqual(defsOf("a.php", PH, rep(PH, "return 1;", "return 2;")), only("g@a.php:16"), "a later method");
  // a heredoc added inside a method (8.9.33: uncountable, so unproven)
  const H = "<?php\nfunction f() {\n    $a = 1;\n}\nfunction g() {\n    return 2;\n}\n";
  assert.deepEqual(defsOf("a.php", H, rep(H, "    $a = 1;\n", "    $a = <<<EOT\n  x {\nEOT;\n")), only("f@a.php:2"), "added heredoc");
});

test("8.10.9 (#166.1): PHP: a new column-0 function after a file with literals is an addition", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("a.php", PH, PH + "\nfunction zz() {\n    return 3;\n}\n"), NONE, "after literals");
  // a definition-shaped line inside a heredoc is text: still unproven (it is no addition)
  assert.ok(defsOf("a.php", PH, rep(PH, "  more (", "function zz() {}\n  more (")).unproven.length > 0, "in heredoc");
});

test("8.10.9 (#166.1): a close-only line that closes a block the hunk did not open names its owner, as 8.10.8", { skip: !HAVE_PY }, () => {
  // a duplicated } closes class A early: A is named (8.10.8 read every such line as changed), and g
  // by the depth check
  const P = "<?php\nclass A {\n    function f() {\n        return 1;\n    }\n\n    function g() {\n        return 2;\n    }\n}\n";
  assert.deepEqual(defsOf("a.php", P, rep(P, "        return 1;\n    }\n", "        return 1;\n    }\n    }\n")), only("A@a.php:2", "g@a.php:7"), "PHP");
  const C = "class A {\n    void F() {\n        x();\n    }\n\n    void G() {\n        y();\n    }\n}\n";
  const r = defsOf("a.cs", C, rep(C, "        x();\n    }\n", "        x();\n    }\n    }\n"));
  assert.ok(r.defs.includes("A@a.cs:1"), "C# " + JSON.stringify(r));
});

test("8.10.9 (#166.1): PHP shapes the scan cannot decide still fail closed", { skip: !HAVE_PY }, () => {
  const add = (s) => defsOf("a.php", s, s + "\nfunction zz() {\n    return 3;\n}\n");
  // a hole that does not close on its line
  assert.ok(add("<?php\nfunction f($a) {\n    return <<<EOT\n {$a[\n1]}\nEOT;\n}\n").unproven.length > 0, "hole spans lines");
  // text after the heredoc label
  assert.ok(add("<?php\nfunction f($a) {\n    return <<<EOT x\n {\nEOT;\n}\n").unproven.length > 0, "text after label");
  // __halt_compiler: the rest of the file is data
  assert.ok(add("<?php\nfunction f() {\n    return 1;\n}\n__halt_compiler();\n{ \" <<<X\n").unproven.length > 0, "__halt_compiler");
});

// C#: verbatim, interpolated verbatim and raw strings in a class body
const CS =
  'class A {\n    string Q = @"\nhello ""x"" {\nworld\n";\n    string R = $@"a {d["k"]}\n}} text {{\n";\n' +
  '    string S = $$"""\n        { {{x}} }\n        """;\n    string T = """\n        a "" b {\n        """;\n' +
  "    void F() {\n        x();\n    }\n}\n";

test("8.10.9 (#166.1): C# verbatim and raw string lines are read: an edit names its owner only", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("a.cs", CS, rep(CS, "x();", "x(1);")), only("F@a.cs:15"), "method after literals");
  const v = defsOf("a.cs", CS, rep(CS, "world", "earth"));
  assert.deepEqual(v.unproven, [], "verbatim text " + JSON.stringify(v));
  assert.ok(v.defs.includes("A@a.cs:1"), "verbatim text " + JSON.stringify(v));
  const RW = 'class A {\n    string S = $$"""\n        { {{x}} }\n        """;\n    void F() {\n        x();\n    }\n}\n';
  assert.deepEqual(defsOf("a.cs", RW, rep(RW, "{{x}}", "{{y}}")), only("A@a.cs:1"), "raw text");
  // 8.10.9 known limit (as JS templates): the plain indent walk stopped at a column-0 line of an
  // earlier literal, so the line was unproven; 8.10.18 (ADR-1755) steps over it: the owner is named
  const r = defsOf("a.cs", CS, rep(CS, "        { {{x}} }", "        { {{y}} }"));
  assert.ok(r.defs.includes("A@a.cs:1"), "raw text after a column-0 literal line " + JSON.stringify(r));
});

test("8.10.9 (#166.1): C#: a new column-0 class after a file with literals is an addition", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("a.cs", CS, CS + "\nclass Z {\n}\n"), NONE, "after literals");
  const L = 'class A {\n    string Q = @"\nhello\nworld\n";\n}\n';
  assert.deepEqual(defsOf("a.cs", L, L + "\nclass Z {}\n"), NONE, "8.9.30 shape");
});

test("8.10.9 (#166.1): C# shapes the scan cannot decide still fail closed", { skip: !HAVE_PY }, () => {
  const add = (s) => defsOf("a.cs", s, s + "\nclass Z {\n}\n");
  // a hole that does not close on its line
  assert.ok(add('class A {\n    string R = $@"a {\nx}";\n}\n').unproven.length > 0, "hole spans lines");
  // a preprocessor line inside a literal (a disabled region may hold the opener)
  assert.ok(add('class A {\n    string Q = @"\n#if X\n";\n}\n').unproven.length > 0, "directive in literal");
  // a multi-line raw string with text after its opening quotes
  assert.ok(add('class A {\n    string Q = """ a\n b\n """;\n}\n').unproven.length > 0, "raw opener with text");
});

// a .js file that holds JSX: JSX text with an apostrophe made the plain JS scan undecidable
const JX = "export function A() {\n  return <p>Don't stop</p>;\n}\n\nexport const a = 1;\n";

test("8.10.9 (#166.3): a .js file whose plain scan is undecidable is read as JSX", { skip: !HAVE_PY }, () => {
  const add = (p) => defsOf(p, JX, JX + "\nexport function Z() {\n  return 1;\n}\n");
  assert.deepEqual(add("a.js"), add("a.jsx"), "same reading as .jsx");
  assert.deepEqual(add("a.js"), NONE, "an addition");
  // plain JS (no JSX) keeps its reading
  const P = "export function A(a, b) {\n  return (a) < b;\n}\n\nexport const a = 1;\n";
  assert.deepEqual(defsOf("a.js", P, P + "\nexport function Z() {\n  return 1;\n}\n"), NONE, "plain JS");
});

test("8.10.9 (#172.1): a new column-0 def that shadows a builtin the module uses names it at the def line", { skip: !HAVE_PY }, () => {
  const M = "import os\n\n\ndef f(p):\n    return open(p)\n";
  // 8.10.18 (#172 review nit): at the first base line that names it (8.10.9: the NEW line, m.py:8)
  assert.deepEqual(defsOf("m.py", M, M + "\n\ndef open(p):\n    return 1\n"), only("open@m.py:5"), "used builtin");
  // a builtin the module does not use: nothing changes for its callers
  assert.deepEqual(defsOf("m.py", M, M + "\n\ndef input(p):\n    return 1\n"), NONE, "unused builtin");
  // over the callers gate's read budget: module-level (the callers are in this file)
  const many = Array.from({ length: 210 }, () => "open(x)\n").join("");
  assert.deepEqual(defsOf("m.py", M, M + "\n\ndef open(p):\n    return 1\n", { "u.txt": many }), { defs: [], unattributed: ["m.py:5"], unproven: [] }, "over budget");
});

test("8.10.9 (#172.5): an added or removed blank line inside a Python string names its owner", { skip: !HAVE_PY }, () => {
  const M = 'def f():\n    """Doc.\n    more\n    """\n    return 1\n\n\ndef g():\n    return 2\n';
  assert.deepEqual(defsOf("m.py", M, rep(M, "    more\n", "    more\n\n")), only("f@m.py:1"), "added");
  const B = rep(M, "    more\n", "    more\n\n");
  assert.deepEqual(defsOf("m.py", B, M), only("f@m.py:1"), "removed");
  // a blank line outside a string still names nothing
  assert.deepEqual(defsOf("m.py", M, rep(M, "    return 1\n", "\n    return 1\n")), NONE, "outside a string");
});
