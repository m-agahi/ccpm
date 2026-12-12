// ccpmcwf 8.10.1 (yaadgaar #168, #162, #178): residual fail-opens of changed_defs.py. Each case below
// passed a planned file in 8.10.0: the program named no changed definition and wrote no unproven
// line, so the callers gate stopped on nothing.
// - #168, #162.4: Perl, shell, Ruby and Lua had no guard on a column-0 definition the hunk adds. A
//   `}` plus a new sub inserted mid-body took over the base tail. Now a line scanner (ks_line: quotes,
//   heredocs, POD, =begin, Lua long brackets, block depth) proves the definition whole and top-level
//   (ks_item), else the hunk is unproven. After each hunk the NEW-file scanner state must equal the
//   base state, so a hunk that opens a heredoc, POD, =begin or --[[ around base definitions is
//   unproven.
// - #162.2: a column-0 definition line whose statement ends on the line, with more code after it
//   (`function zz() {} function victim() {`), hides the second name: unproven.
// - #162.1: a Rust file that starts with a #!/usr/bin/env shebang no longer makes every hunk unproven.
// - #178.1, #178.2, #162.6: a column-0 line is module-level only when the bracket depth from the file
//   start is 0 there (pdepth): a run of column-0 statements in a body, a C preprocessor line in a body,
//   the column-0 text of a multi-line string, and Ruby, Lua and shell column-0 body lines.
// - #178.5: a C# hole or PHP line the counter cannot read makes every later line uncountable.
// These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8101-");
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
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: o.unattributed, unproven: o.unproven };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const ins = (base, after, text) => {
  const L = base.split("\n");
  const i = L.indexOf(after) + 1;
  assert.ok(i > 0, after);
  return [...L.slice(0, i), ...text.replace(/\n$/, "").split("\n"), ...L.slice(i)].join("\n");
};
const PURE = { defs: [], unattributed: [], unproven: [] };
// a fail-open closed: the planned-file gate stops (an unproven line)
const stops = (r, k) => assert.ok(r.unproven.length > 0, k + ": " + JSON.stringify(r));

const PL = "sub x {\n  my $a = 1;\n  tail();\n}\n";
const SH = "x() {\n  a=1\n  tail\n}\n";
const RB = "def x\n  a = 1\n  tail\nend\n";

test("8.10.1 (#168): a Perl or shell column-0 def inserted mid-body is unproven; a whole one between defs is an addition", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, at, text] of [
    ["PL_CLOSE_SUB", "m.pl", PL, "  my $a = 1;", "}\nsub y {"],
    ["PL_SUB", "m.pl", PL, "  my $a = 1;", "sub y {"],
    ["PM", "m.pm", PL, "  my $a = 1;", "}\nsub y {"],
    ["PL_UNFORMATTED", "m.pl", "sub x {\nmy $a = 1;\ntail();\n}\n", "my $a = 1;", "sub y {\n  1;\n}"],
    ["SH_CLOSE_FN", "m.sh", SH, "  a=1", "}\ny() {"],
    ["SH_FN", "m.sh", SH, "  a=1", "y() {"],
    ["SH_FUNCTION", "m.sh", SH, "  a=1", "}\nfunction y {"],
    ["SH_NESTED_WHOLE", "m.sh", SH, "  a=1", "y() {\n  b=2\n}"],
    ["RB_DEF", "m.rb", RB, "  a = 1", "def y"],
  ]) {
    stops(defsOf(path, base, ins(base, at, text)), k);
  }
  const PL2 = PL + "\nsub w {\n  2;\n}\n";
  assert.deepEqual(defsOf("m.pl", PL, PL + "\nsub z {\n  1;\n}\n"), PURE, "PL_APPEND");
  assert.deepEqual(defsOf("m.pl", PL2, ins(PL2, "}", "\nsub z {\n  1;\n}")), PURE, "PL_BETWEEN");
  assert.deepEqual(defsOf("m.sh", SH, SH + "\nz() {\n  1\n}\n"), PURE, "SH_APPEND");
  assert.deepEqual(defsOf("m.rb", RB, RB + "\ndef z; 1; end\n"), PURE, "RB_APPEND");
  assert.deepEqual(defsOf("m.lua", "function x()\n  return 1\nend\n", "function x()\n  return 1\nend\n\nfunction z() return 2 end\n"), PURE, "LUA_APPEND");
});

test("8.10.1 (#162.2): a column-0 def line with more code after its statement's end is unproven", { skip: !HAVE_PY }, () => {
  const JSV = "function a() {\n  return 1;\n}\n\nfunction victim() {\n  return 1;\n}\n";
  for (const [k, path, base, after] of [
    ["JS_BRACES", "m.js", JSV, JSV + "function zz() {} function victim() { return 100; }\n"],
    ["JS_SEMI", "m.js", JSV, JSV + "var q = 1; function victim() { return 100; }\n"],
    ["GO", "m.go", "package m\n\nfunc victim() int {\n\treturn 1\n}\n", "package m\n\nfunc victim() int {\n\treturn 1\n}\n\nfunc zz() {} ; func victim2() {}\n"],
    ["PL", "m.pl", "sub victim {\n  1;\n}\n", "sub victim {\n  1;\n}\nsub zz {} sub victim { 100; }\n"],
    ["SH", "m.sh", "victim() {\n  a=1\n}\n", "victim() {\n  a=1\n}\nzz() { :; }; victim() { a=2; }\n"],
    ["SH_OPEN", "m.sh", "victim() {\n  a=1\n}\n", "victim() {\n  a=1\n}\nzz() { :; }; victim() {\n  a=2\n}\n"],
  ]) {
    stops(defsOf(path, base, after), k);
  }
  assert.deepEqual(defsOf("m.js", JSV, JSV + "\nfunction zz() {} // victim\n"), PURE, "JS_COMMENT");
  assert.deepEqual(defsOf("m.js", JSV, JSV + "\nfunction zz() { return 1; };\n"), PURE, "JS_SEMI_ONLY");
});

test("8.10.1 (#162.4): a hunk that opens POD, a heredoc, =begin or --[[ around base defs is unproven", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, after] of [
    ["POD", "m.pl", "sub x {\n  1;\n}\n\nsub victim {\n  2;\n}\n\nsub z {\n  3;\n}\n", "sub x {\n  1;\n}\n\n=pod\n\nsub victim {\n  2;\n}\n\n=cut\n\nsub z {\n  3;\n}\n"],
    ["HEREDOC", "m.sh", "x() {\n  a\n}\n\nvictim() {\n  b\n}\n", "x() {\n  a\n}\n: <<'EOF'\nvictim() {\n  b\n}\nEOF\n"],
    ["BEGIN", "m.rb", "def x\n  1\nend\n\ndef victim\n  2\nend\n", "def x\n  1\nend\n=begin\ndef victim\n  2\nend\n=end\n"],
    ["LONG", "m.lua", "function x()\n  return 1\nend\n\nfunction victim()\n  return 2\nend\n", "function x()\n  return 1\nend\n--[[\nfunction victim()\n  return 2\nend\n]]\n"],
    ["STRING", "m.sh", "x() {\n  a\n}\n\nvictim() {\n  b\n}\n\ny() {\n  c\n}\n", "x() {\n  a\n}\ns='\n\nvictim() {\n  b\n}\n'\n\ny() {\n  c\n}\n"],
  ]) {
    stops(defsOf(path, base, after), k);
  }
  // a whole POD block added after the last line: the state after the hunk is code again
  const r = defsOf("m.pl", "sub x {\n  1;\n}\n1;\n", "sub x {\n  1;\n}\n1;\n\n=pod\n\ndoc\n\n=cut\n");
  assert.deepEqual(r.unproven, [], "POD_APPEND");
});

test("8.10.1 (#162.1): a Rust #!/usr/bin/env shebang is skipped as rustc skips it", { skip: !HAVE_PY }, () => {
  const R = "#!/usr/bin/env run-cargo-script\nfn a() {\n    1;\n}\n";
  assert.deepEqual(defsOf("m.rs", R, R.replace("    1;", "    2;")), { defs: ["a@m.rs:2"], unattributed: [], unproven: [] }, "SHEBANG");
  // fail closed as before: a // or /* after #! (a comment rustc may skip up to a [ on a later line)
  const C = "#!//x\nfn a() {\n    1;\n}\n";
  stops(defsOf("m.rs", C, C.replace("    1;", "    2;")), "SHEBANG_COMMENT");
});

test("8.10.1 (#178.1, #178.2, #162.6): a column-0 line is module-level only at bracket depth 0 from the file start", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, after] of [
    ["GO_RUN", "m.go", "package m\n\nfunc a() {\nx()\ny()\nz()\n}\n", "package m\n\nfunc a() {\nx()\ny(1)\nz()\n}\n"],
    ["C_PREPROC", "m.c", "int f(void) {\nint a = 1;\n#ifdef X\na = 2;\n#endif\nreturn a;\n}\n", "int f(void) {\nint a = 1;\n#ifdef X\na = 3;\n#endif\nreturn a;\n}\n"],
    ["GO_RAW_STRING", "m.go", "package m\n\nfunc a() {\n\ts := `\nx\n`\nbar()\n}\n", "package m\n\nfunc a() {\n\ts := `\nx\n`\nbar(1)\n}\n"],
    ["RB_COL0", "m.rb", "def f\nx = 1\nx\nend\n", "def f\nx = 2\nx\nend\n"],
    ["LUA_COL0", "m.lua", "function f()\nlocal x = 1\nreturn x\nend\n", "function f()\nlocal x = 2\nreturn x\nend\n"],
    ["SH_COL0", "m.sh", "f() {\na=1\nb=2\n}\n", "f() {\na=1\nb=3\n}\n"],
  ]) {
    stops(defsOf(path, base, after), k);
  }
  // a heredoc line at column 0 in a shell function body names that function
  const H = "f() {\n  cat <<EOF\nhello\nEOF\n}\n";
  assert.ok(defsOf("m.sh", H, H.replace("hello", "hello2")).defs.includes("f@m.sh:1"), "SH_HEREDOC");
  // module-level lines still pass as unattributed
  assert.deepEqual(defsOf("m.js", "function a() {\n  return 1;\n}\nfoo(1);\n", "function a() {\n  return 1;\n}\nfoo(2);\n"), { defs: [], unattributed: ["m.js:4"], unproven: [] }, "JS_TOP");
  const S = "#!/bin/bash\nf() {\n  a=1\n}\nmain() {\n  f\n}\nmain \"$@\"\n";
  assert.deepEqual(defsOf("m.sh", S, S.replace('main "$@"', 'main "$@" || exit 1')), { defs: [], unattributed: ["m.sh:8"], unproven: [] }, "SH_TOP");
  assert.deepEqual(defsOf("m.pl", "use strict;\nmy $x = 1;\nsub f {\n  1;\n}\n", "use strict;\nmy $x = 2;\nsub f {\n  1;\n}\n"), { defs: [], unattributed: ["m.pl:2"], unproven: [] }, "PL_TOP");
});

test("8.10.1 (#178.5): a C# hole or a PHP line the counter cannot read makes every later line uncountable", { skip: !HAVE_PY }, () => {
  // C#: after an interpolation hole that spans lines, the depth after a later hunk cannot be counted,
  // so the base lines after it name their owner (the class)
  const CS = 'class C {\n  string s = $"{(a ?\n  1 : 2)}";\n  void M() {\n  }\n  void N() {\n  }\n  int f = 1;\n}\n';
  assert.ok(defsOf("m.cs", CS, CS.replace("  void N() {\n  }", "  void N() {\n    x();\n  }")).defs.includes("C@m.cs:1"), "CS_HOLE");
  // PHP: an empty line after a dead line (a short open tag in HTML) is no line of depth 0
  const P = "<?php\n?>\n<? x\nfunction f() {\n}\n\nfunction g() {\n}\n";
  assert.ok(defsOf("m.php", P, P.replace("}\n\nfunction g", "}\n\n\nfunction g")).defs.includes("g@m.php:7"), "PHP_DEAD_EMPTY");
});

// shapes the 8.10.1 fuzz (oracles: bash --pretty-print, perl -MO=Deparse, node vm) found open in 8.10.0
test("8.10.1 (fuzz): literal text at column 0 ends no block; a column-0 assignment in a body is a body line", { skip: !HAVE_PY }, () => {
  const named = (r, n, k) => assert.ok(r.defs.includes(n) || r.unproven.length > 0, k + ": " + JSON.stringify(r));
  // a heredoc body at column 0 in an Allman-style shell function: the line after it is still the function's
  const SH = "f0 ()\n{\n  cat >/dev/null <<EOF\nbody {\nEOF\n  tail=1\n}\n";
  named(defsOf("m.sh", SH, SH.replace("  tail=1\n", "")), "f0@m.sh:1", "SH_HEREDOC_WALK");
  // a column-0 assignment in an unformatted shell body is no module-level variable only
  const SA = "f2() {\ncat >/dev/null <<EOF\nbody {\nEOF\nb=${a:-32}\ntail=1\n}\n";
  named(defsOf("m.sh", SA, SA.replace("b=${a:-32}\n", "")), "f2@m.sh:1", "SH_ASSIGN_BODY");
  // an added } then { moves the base tail of a shell function into a new block
  const SB = "function f0 {\n  s=\"m\n}x\"\n  tail=1\n}\n";
  stops(defsOf("m.sh", SB, SB.replace('}x"\n', '}x"\n}\n{\n')), "SH_CLOSE_REOPEN");
  // a =cut line where a statement may start opens POD up to the next =cut (every sub after it is gone)
  const PL = "my $x = 1;\n\nsub f1 {\n  1;\n}\n";
  stops(defsOf("m.pl", PL, PL.replace("my $x = 1;\n", "my $x = 1;\n=cut\n")), "PL_CUT");
  // JS: template text at column 0 in a function body; an edit after it names the function
  const JT = "function f0() {\n  var h = `body\n} x`;\n  var a = 76;\n  t = 1;\n}\n";
  named(defsOf("m.js", JT, JT.replace("  var a = 76;", "  var a = 77;")), "f0@m.js:1", "JS_TEMPLATE_WALK");
  // a close-only line added inside a template changes the template
  named(defsOf("m.js", JT, JT.replace("  var h = `body\n", "  var h = `body\n}\n")), "f0@m.js:1", "JS_CLOSE_IN_TEMPLATE");
  // the } of f0 removed with the next header: f0 takes f1's body (template text at column 0 above)
  const JM = JT + "\nfunction f1() {\n  t = 2;\n}\n";
  named(defsOf("m.js", JM, JM.replace("  t = 1;\n}\n\nfunction f1() {\n", "  t = 1;\n\n")), "f0@m.js:1", "JS_MERGE");
  // a function added at column 0 inside an unformatted body is nested in it
  const JU = "function f1() {\nc = 1;\nt = 2;\n}\n";
  named(defsOf("m.js", JU, JU.replace("c = 1;\n", "c = 1;\nfunction f9() {\n  return 1;\n}\n")), "f1@m.js:1", "JS_NESTED_COL0");
});

// review of PR #159: an `unattributed` line is a stop in a file outside the plan scope
// (buildCallerFindings), so 8.10.1 keeps every shell line 8.10.0 reported there and adds the owner it
// now finds. A top-level { } group owns no line above it (only a function header does).
test("8.10.1 (review of #159): shell keeps the 8.10.0 unattributed lines; a { } group is no function", { skip: !HAVE_PY }, () => {
  const G = "a=1\n{\n  echo x\n}\n";
  assert.deepEqual(defsOf("m.sh", G, G.replace("echo x", "echo y")), { ...PURE, unattributed: ["m.sh:3"] }, "B1");
  const GR = "a=1\n{\n  echo x\n} > log\n";
  assert.deepEqual(defsOf("m.sh", GR, GR.replace("echo x", "echo y")), { ...PURE, unattributed: ["m.sh:3"] }, "B1_REDIR");
  const G2 = "echo a\n{\n  echo x\n}\necho b\n";
  for (const [k, a] of [
    ["B2_SPACE", G2.replace("}\n", "  }\n")],
    ["B2_TAB", G2.replace("}\n", "}\t\n")],
  ]) {
    assert.ok(defsOf("m.sh", G2, a).unattributed.includes("m.sh:4"), k);
  }
  const both = (r, d, u, k) => assert.ok(r.defs.includes(d) && r.unattributed.includes(u), k + ": " + JSON.stringify(r));
  const HD = "x() {\n  cat <<EOF\nhi\nEOF\n  tail\n}\n";
  both(defsOf("m.sh", HD, HD.replace("hi\n", "ho\n")), "x@m.sh:1", "m.sh:3", "B3_HEREDOC");
  const ST = 'x() {\n  s="a\nb"\n}\n';
  both(defsOf("m.sh", ST, ST.replace('b"', 'c"')), "x@m.sh:1", "m.sh:3", "B3_STRING");
  const CL = "x() {\n  a=1\n}\ny() {\n  b=1\n}\n";
  both(defsOf("m.sh", CL, CL.replace("  a=1\n}\n", "  a=1\n")), "x@m.sh:1", "m.sh:3", "B3_CLOSE");
  const AL = "f()\n{\n  a=1\n}\n";
  both(defsOf("m.sh", AL, AL.replace("a=1", "a=2")), "f@m.sh:1", "m.sh:3", "B3_ALLMAN");
  // Ruby: a setter (def x=(v)) is no endless def: it opens a block
  const RS = "class K\n  def x=(v)\n    @x = v\n  end\nend\nG = 1\n";
  assert.deepEqual(defsOf("m.rb", RS, RS.replace("G = 1", "G = 2")), { ...PURE, defs: ["G@m.rb:6"] }, "RB_SETTER");
});
