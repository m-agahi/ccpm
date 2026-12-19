// ccpmcwf 8.10.18 (yaadgaar #166, #172; ADR-1755): changed_defs.py's owner walk steps over
// string-literal lines where a scanner proves the literal (C#, PHP, Python strings).
// #166: in C# and PHP the plain indent walk gave up at a column-0 line of a verbatim, raw or heredoc
// string, so a later line in that body was unproven (a new method stopped). The walk that steps over
// those lines now names the owner when the plain walk finds none. Comment, HTML and undecidable lines
// are not stepped over. JS templates are out of scope (no tokenizer oracle; ADR-1442 stands).
// #172.2: a Python string-interior line at a smaller indent lowered the walk's target indent, so an
// outer definition was named and the real owner was not. The owner the walk finds when it steps over
// string-interior lines is named too (the 8.10.9 name stays).
// #172 review nit: a new def that shadows a builtin records its name at a base line of the module that
// names the builtin (a git grep -w hit), not at the new line (the callers gate maps base lines).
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
  const wt = scratchRepo("fleet-81018-");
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
const only = (...defs) => ({ defs: defs.sort(), unattributed: [], unproven: [] });

// C#: a verbatim string whose text sits at column 0, in a class body
const CV = 'class A {\n    string Q = @"\nhello\nworld\n";\n    void F() {\n        x();\n    }\n}\n';

test("8.10.18 (#166): C#: a new method after a column-0 verbatim string line names its class, no stop", { skip: !HAVE_PY }, () => {
  const N = rep(CV, "        x();\n    }\n}\n", "        x();\n    }\n\n    public void ZzNew()\n    {\n        x();\n    }\n}\n");
  assert.deepEqual(defsOf("a.cs", CV, N), only("A@a.cs:1"));
});

test("8.10.18 (#166): C#: a body line after a column-0 raw string line names its owner, no stop", { skip: !HAVE_PY }, () => {
  const R = 'class A {\n    void F() {\n        var s = """\nraw {\n""";\n        x();\n    }\n}\n';
  assert.deepEqual(defsOf("a.cs", R, rep(R, "x();", "y();")), only("F@a.cs:2"));
});

// PHP: a nowdoc closer and heredoc text at column 0 in a method body
const PH =
  "<?php\nclass A {\n    public function f() {\n        $n = <<<'NOW'\ntext {\nNOW;\n        $q = \"one {\n two\";\n        return $n . $q;\n    }\n}\n";

test("8.10.18 (#166): PHP: a line after a column-0 nowdoc closer names its owner, no stop", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("a.php", PH, rep(PH, " two\";", " three\";")), only("A@a.php:2", "f@a.php:3"), "string text");
  assert.deepEqual(defsOf("a.php", PH, rep(PH, "return $n . $q;", "return $q;")), only("f@a.php:3"), "code line");
});

test("8.10.18 (#166): PHP: a new method after column-0 heredoc text names its class, no stop", { skip: !HAVE_PY }, () => {
  const N = rep(PH, "        return $n . $q;\n    }\n}\n", "        return $n . $q;\n    }\n\n    public function zz() {\n        return 1;\n    }\n}\n");
  assert.deepEqual(defsOf("a.php", PH, N), only("A@a.php:2"));
});

test("8.10.18 (#166, review of #175): a closer line with code after the closer is not stepped over", { skip: !HAVE_PY }, () => {
  // a definition header after the literal's closer on its line: stepping over that line would hide it
  // (8.10.9 stopped; the class alone would pass). Repros r1-r3 of the PR #175 review
  const R1 = 'public class C\n{\n    const string S = """\ntext\n""" + Q(); public void Evil()\n    {\n        var x = 1;\n    }\n    static string Q() { return ""; }\n}\n';
  const R2 = 'public class C\n{\n    string S = @"\ntext\n" + Q(); public void Evil()\n    {\n        var x = 1;\n    }\n}\n';
  const R3 = "<?php\nclass K\n{\n    public $s = <<<EOT\ntext\nEOT; public function evil()\n    {\n        $x = 1;\n    }\n}\n";
  for (const [k, p, t, a, b] of [["r1 raw", "A.cs", R1, "var x = 1;", "var x = 2;"], ["r2 verbatim", "A.cs", R2, "var x = 1;", "var x = 2;"], ["r3 heredoc", "a.php", R3, "$x = 1;", "$x = 2;"]]) {
    const r = defsOf(p, t, rep(t, a, b));
    assert.ok(r.unproven.length > 0, k + " " + JSON.stringify(r));
  }
  // a comment after the closer hides nothing: a definition after it, or a /* that does not close on
  // the line, keeps the line (security review of #175)
  const RC = 'public class C\n{\n    const string S = """\ntext\n"""; /* c */ public void Evil()\n    {\n        var x = 1;\n    }\n}\n';
  const PC = "<?php\nclass K\n{\n    public $s = <<<EOT\ntext\nEOT; /* x */ public function evil()\n    {\n        $x = 1;\n    }\n}\n";
  const OC = 'class A {\n    void F() {\n        var s = """\nraw\n"""; /* note\n        more */\n        var x = 1;\n    }\n}\n';
  const HC = 'class A {\n    void F() {\n        var s = """\nraw\n"""; # pragma x\n        var x = 1;\n    }\n}\n';
  // an expression-bodied member after the closer (one-line and multi-line): a line after it that the
  // walk reaches must not see past the closer line
  const EX = (closer, opener) => 'public class C\n{\n    string S = ' + opener + '\ntext\n' + closer + '\n        Compute(1);\n    int G() => 2;\n}\n';
  const SC = 'public class C\n{\n    const string S = """\ntext\n""" + "//"; public void Evil()\n    {\n        var x = 1;\n    }\n}\n';
  for (const [k, p, t, a, b] of [["C# block comment", "A.cs", RC, "var x = 1;", "var x = 2;"], ["PHP block comment", "a.php", PC, "$x = 1;", "$x = 2;"], ["open /*", "A.cs", OC, "var x = 1;", "var x = 2;"], ["C# # is no comment", "A.cs", HC, "var x = 1;", "var x = 2;"], ["// in a string", "A.cs", SC, "var x = 1;", "var x = 2;"]]) {
    const r = defsOf(p, t, rep(t, a, b));
    assert.ok(r.unproven.length > 0, k + " " + JSON.stringify(r));
  }
  // (security review of #175: an attribute argument closed by the literal, then the method on the line)
  for (const [closer, opener] of [['"""; /* */ public int Evil() => 1;', '"""'], ['"; public int Evil() => 1;', '@"'], ['"""; /* */ public int Evil() =>', '"""'], ['"; public int Evil() =>', '@"'], ['")] int Evil() =>', '@"'], ['""")] Task Evil() =>', '"""']]) {
    const t = EX(closer, opener);
    const r = defsOf("A.cs", t, rep(t, "Compute(1);", "Compute(2);"));
    assert.ok(r.unproven.length > 0, closer + " " + JSON.stringify(r));
  }
  // a closer with an expression tail and no definition keeps stepping
  const T = 'class A {\n    void F() {\n        var s = """\nraw {\n""" + Q();\n        x();\n    }\n}\n';
  assert.deepEqual(defsOf("a.cs", T, rep(T, "x();", "y();")), only("F@a.cs:2"), "raw closer + tail");
  const V = 'class A {\n    void F() {\n        var s = @"\nv {\n" + Q();\n        x();\n    }\n}\n';
  assert.deepEqual(defsOf("a.cs", V, rep(V, "x();", "y();")), only("F@a.cs:2"), "verbatim closer + tail");
  const L = 'class A {\n    void F() {\n        var s = """\nraw {\n"""; // done\n        x();\n    }\n}\n';
  assert.deepEqual(defsOf("a.cs", L, rep(L, "x();", "y();")), only("F@a.cs:2"), "closer + line comment");
  const H = "<?php\nclass A {\n    function f() {\n        $s = <<<EOT\ntext {\nEOT;\n        g();\n    }\n}\n";
  assert.deepEqual(defsOf("a.php", H, rep(H, "g();", "h();")), only("f@a.php:3"), "EOT;");
  // PHP: a # line comment after the closer keeps stepping; #[ is an attribute: the method after it
  // keeps the line (security review of #175)
  const HK = rep(H, "EOT;\n", "EOT; # comment\n");
  assert.deepEqual(defsOf("a.php", HK, rep(HK, "g();", "h();")), only("f@a.php:3"), "EOT; # comment");
  const PA = "<?php\nclass K\n{\n    public $s = <<<EOT\ntext\nEOT; #[Attr] public function evil()\n    {\n        $x = 1;\n    }\n}\n";
  assert.ok(defsOf("a.php", PA, rep(PA, "$x = 1;", "$x = 2;")).unproven.length > 0, "EOT; #[Attr]");
  // an escaped quote in the tail: no proof where the string ends (security review of #175)
  const ES = 'public class C\n{\n    string S = @"\ntext\n" + "a\\" ; public void Evil() //"\n    {\n        var x = 1;\n    }\n}\n';
  assert.ok(defsOf("A.cs", ES, rep(ES, "var x = 1;", "var x = 2;")).unproven.length > 0, "C# escaped quote");
  const EP = '<?php\nclass K\n{\n    public $s = <<<EOT\ntext\nEOT . "a\\" ; public function evil() //"\n    {\n        $x = 1;\n    }\n}\n';
  assert.ok(defsOf("a.php", EP, rep(EP, "$x = 1;", "$x = 2;")).unproven.length > 0, "PHP escaped quote");
  // PHP: a // or # comment ends at ?>, so code may follow it on the line (security review of #175)
  const QT = "<?php\nclass K\n{\n    public $s = <<<EOT\ntext\nEOT; // x ?><?php function evil()\n    {\n        $x = 1;\n    }\n}\n";
  assert.ok(defsOf("a.php", QT, rep(QT, "$x = 1;", "$x = 2;")).unproven.length > 0, "EOT; // x ?>");
  for (const tail of ["EOT // ?><?php public function evil()", "EOT; # x ?><?php public function evil()"]) {
    const t = rep(QT, "EOT; // x ?><?php function evil()", tail);
    assert.ok(defsOf("a.php", t, rep(t, "$x = 1;", "$x = 2;")).unproven.length > 0, tail);
  }
  // PHP: a plain '...' string in the tail keeps stepping
  const SQ = rep(H, "EOT;\n", "EOT . 'x';\n");
  assert.deepEqual(defsOf("a.php", SQ, rep(SQ, "g();", "h();")), only("f@a.php:3"), "EOT . 'x';");
  // a closer that ends an argument list keeps stepping
  const AR = 'class A {\n    void F() {\n        G(@"\nv {\n",\n          1);\n        x();\n    }\n}\n';
  assert.deepEqual(defsOf("a.cs", AR, rep(AR, "x();", "y();")), only("F@a.cs:2"), '"),');
});

test("8.10.18 (#166): comment text, HTML text and an undecidable scan still stop", { skip: !HAVE_PY }, () => {
  // a column-0 line of a block comment is no string: the walk does not step over it
  const CM = "class A {\n    void F() {\n        /*\nnote {\n*/\n        x();\n    }\n}\n";
  assert.ok(defsOf("a.cs", CM, rep(CM, "x();", "y();")).unproven.length > 0, "C# comment");
  // PHP HTML text at column 0 inside a function body
  const HT = "<?php\nfunction f() {\n    ?>\n<p>x</p>\n<?php\n    return 1;\n}\n";
  assert.ok(defsOf("a.php", HT, rep(HT, "return 1;", "return 2;")).unproven.length > 0, "PHP HTML");
  // a hole that spans lines: the scan is dead from there on, nothing is stepped over
  const DE = 'class A {\n    void F() {\n        var s = $@"a {\nx}\n";\n        x();\n    }\n}\n';
  assert.ok(defsOf("a.cs", DE, rep(DE, "x();", "y();")).unproven.length > 0, "C# dead scan");
});

test("8.10.18 (#172.2): Python: a string line at a smaller indent no longer hides the real owner", { skip: !HAVE_PY }, () => {
  const M = 'class C:\n    def m(self):\n        s = """\n  abc\n  """\n        y = 1\n';
  // 8.10.9 named C only (the string lines lowered the target indent); m is named now, C stays
  assert.deepEqual(defsOf("m.py", M, rep(M, "y = 1", "y = 2")), only("C@m.py:1", "m@m.py:2"), "edit");
  assert.deepEqual(defsOf("m.py", M, M + "        z = 1\n"), only("C@m.py:1", "m@m.py:2"), "added line");
  // a column-0 string line inside a function: as 8.10.9 (the owner)
  const F = 'def f():\n    x = """\nabc\n"""\n    y = 1\n';
  assert.deepEqual(defsOf("m.py", F, rep(F, "y = 1", "y = 2")), only("f@m.py:1"), "column 0");
  // a line no string hides: unchanged
  const P = "class C:\n    def m(self):\n        y = 1\n";
  assert.deepEqual(defsOf("m.py", P, rep(P, "y = 1", "y = 2")), only("m@m.py:2"), "plain");
});

test("8.10.18 (#172.2): Python: a column-0 string line above a statement no longer makes it module-level", { skip: !HAVE_PY }, () => {
  // a blank line added to or removed from the second string (py_blank, 8.10.9 #172.5): 8.10.9's walk
  // stopped at the first string's column-0 lines and called the statement module-level
  const B = 'def f():\n    x = """\nabc\n"""\n    y = """\n    a\n\n    b\n    """\n';
  const N = rep(B, "    a\n\n", "    a\n");
  assert.deepEqual(defsOf("m.py", B, N), only("f@m.py:1"), "removed");
  assert.deepEqual(defsOf("m.py", N, B), only("f@m.py:1"), "added");
});

test("8.10.18 (#172 nit): a new def that shadows a used builtin names it at a base line that names the builtin", { skip: !HAVE_PY }, () => {
  const M = "import os\n\n\ndef f(p):\n    return open(p)\n";
  // 8.10.9 recorded open@m.py:8, the NEW line: no base git grep hit can sit there, so the plan could
  // not map it. Now the first base line that names open (a git grep -w hit)
  assert.deepEqual(defsOf("m.py", M, M + "\n\ndef open(p):\n    return 1\n"), only("open@m.py:5"));
});

// A test-time oracle (ADR-1755: a scanner misread becomes a fail-open on the literal walk): every line
// the Python scan puts inside a string (the lines the owner walk steps over) starts inside a string
// token per Python's tokenize, on every Python file of this repo and on synthetic string shapes
// (it lists the repo's Python files with git ls-files: skipped outside a git work tree)
const IN_GIT = spawnSync("git", ["-C", SCRIPTS_SRC, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" }).stdout.trim() === "true";
test("8.10.18 (#172.2): the Python string lines the walk steps over are strings per tokenize", { skip: !HAVE_PY || !IN_GIT }, () => {
  const py = [
    "import io, json, os, subprocess, sys, tokenize",
    "src = open(sys.argv[1]).read().split('\\n')",
    "end = next(i for i, l in enumerate(src) if l.startswith('def gitlink'))",
    "body = '\\n'.join(('wt = base = tree = None; excl = set()' if l.startswith('wt, base, tree, excl') else 'pass' if l == 'fleet_gitdir(wt)' else l) for l in src[:end])",
    "ns = {'__file__': sys.argv[1], '__name__': 'oracle'}",
    "exec(compile(body, sys.argv[1], 'exec'), ns)",
    "root = subprocess.run(['git', '-C', os.path.dirname(sys.argv[1]), 'rev-parse', '--show-toplevel'], capture_output=True, text=True).stdout.strip()",
    "paths = [os.path.join(root, p) for p in subprocess.run(['git', '-C', root, 'ls-files', '*.py'], capture_output=True, text=True).stdout.split()]",
    "S = ['class C:\\n    def m(self):\\n        s = \"\"\"\\n  a {\\n  \"\"\"\\n        y = 1\\n',",
    "     'def f():\\n    x = f\"\"\"a {\\n  g(1,\\n2)} b\\n\"\"\"\\n    r = rb\\'\\'\\'\\nz\\'\\'\\' + \"\\\\\\n\"\\n    return x\\n',",
    "     'x = (\"a\"\\n     \"b\")\\ny = \"\"\"\\n\\'\\'\\'\\n\"\"\"\\n']",
    "texts = [open(p, encoding='utf-8').read() for p in paths if os.path.exists(p)] + S",
    "out = {'files': 0, 'str': 0, 'bad': []}",
    "for k, src in enumerate(texts):",
    "    ins = set(); fs = []",
    "    for t in tokenize.generate_tokens(io.StringIO(src).readline):",
    "        n = tokenize.tok_name[t.type]",
    "        if n == 'STRING': ins.update(range(t.start[0] + 1, t.end[0] + 1))",
    "        elif n in ('FSTRING_START', 'TSTRING_START'): fs.append(t.start[0])",
    "        elif n in ('FSTRING_END', 'TSTRING_END'): ins.update(range(fs.pop() + 1, t.end[0] + 1))",
    "    X = src.split('\\n')",
    "    sts = ns['py_states'](X)[0]",
    "    out['files'] += 1",
    "    for i in range(len(X)):",
    "        if sts[i] is not None and any(f[0] == 's' for f in sts[i][0]):",
    "            out['str'] += 1",
    "            if i + 1 not in ins: out['bad'].append('%d:%d' % (k, i + 1))",
    "print(json.dumps(out))",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", py, PROG], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.deepEqual(o.bad, [], "string lines tokenize reads as code");
  assert.ok(o.files > 50 && o.str > 300, JSON.stringify({ files: o.files, str: o.str }));
});
