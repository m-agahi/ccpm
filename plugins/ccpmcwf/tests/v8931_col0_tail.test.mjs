// ccpmcwf 8.9.31 (yaadgaar #136): in Python, a column-0 `def y():` inserted between two lines of
// an existing top-level function (`def x():` holds `a = 1`, then `return tail()`) was a pure
// addition, so the callers gate recorded nothing. The existing tail now reads as the body of y, and
// x's real behaviour change was hidden. Now a column-0 new definition in a Python file is an
// addition only when a fail-closed Python scan (strings, f-string fields, brackets, `\`
// continuations) proves it whole and top-level: the NEW file at the line and the base after the
// hunk are in plain code; the nearest base code line after the hunk is at column 0 (or the end of
// the file) and is no else/elif/except/finally; the code line before it in the NEW file is no
// block header and no base decorator, and is at column 0 or has a blank or comment line between.
// Else the hunk names the column-0 base definition that encloses it (the base before and after the
// hunk must agree), or is unattributed. After every Python hunk the NEW-file scan state must equal
// the base state (the hunk-end check of ADR-1552). These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8931-");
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
// insert text after the first line equal to `after`
function ins(base, after, text) {
  const L = base.split("\n");
  const i = L.indexOf(after) + 1;
  assert.ok(i > 0, after);
  return [...L.slice(0, i), ...text.replace(/\n$/, "").split("\n"), ...L.slice(i)].join("\n");
}

const F = "def x():\n    a = 1\n    return tail()\n";
const F2 = "def x():\n    return 1\n\n\ndef z():\n    return 2\n";

test("8.9.31 (#136): a column-0 def inserted mid-body names the enclosing top-level def", { skip: !HAVE_PY }, () => {
  for (const [k, path, base, at, text, want] of [
    ["C136", "m.py", F, "    a = 1", "def y():", ["x@m.py:1"]],
    ["DECO", "m.py", F, "    a = 1", "@dec\ndef y():", ["x@m.py:1"]],
    ["ASYNC", "m.py", F, "    a = 1", "async def y():", ["x@m.py:1"]],
    ["CLASS", "m.py", F, "    a = 1", "class Y:", ["x@m.py:1"]],
    ["PYI", "m.pyi", F, "    a = 1", "def y():", ["x@m.pyi:1"]],
    ["SHEBANG", "tool", "#!/usr/bin/env python3\n" + F, "    a = 1", "def y():", ["x@tool:2"]],
    ["BLANK", "m.py", F, "    a = 1", "\n\ndef y():", ["x@m.py:1"]],
    ["NESTED", "m.py", "def x():\n    a = 1\n    def inner():\n        return 2\n    return tail(inner)\n", "        return 2", "def y():", ["x@m.py:1"]],
    ["METHOD", "m.py", "class A:\n    def m(self):\n        a = 1\n        return tail()\n", "        a = 1", "def y():", ["A@m.py:1", "m@m.py:2"]], // 8.9.33: m lost its tail to y
  ]) {
    assert.deepEqual(defsOf(path, base, ins(base, at, text)), { defs: want, unattributed: [] }, k);
  }
});

test("8.9.31 (#136): with no column-0 base def around it, the steal is unattributed", { skip: !HAVE_PY }, () => {
  // an `if __name__` block owns the tail; a column-0 comment inside x splits the owners
  const M = 'if __name__ == "__main__":\n    main()\n    tail()\n';
  assert.deepEqual(defsOf("m.py", M, ins(M, "    main()", "def y():")), { defs: [], unattributed: ["m.py:2"] });
  const CM = "def x():\n    a = 1\n# note\n    return tail()\n";
  assert.deepEqual(defsOf("m.py", CM, ins(CM, "    a = 1", "def y():")), { defs: [], unattributed: ["m.py:2"] });
  // the nearest code line after the hunk is a column-0 else, not a new statement
  const IE = "if c:\n    a = 1\n\nelse:\n    b = 2\n";
  assert.deepEqual(defsOf("m.py", IE, ins(IE, "", "def y():\n    pass")), { defs: [], unattributed: ["m.py:3"] });
});

test("8.9.31 (#136): a def-shaped line inside a base triple-quoted string is no addition", { skip: !HAVE_PY }, () => {
  // 8.9.33 (yaadgaar #174): a column-0 line inside a string names that string's statement (S)
  const S1 = 'S = """\nabc\nxyz\n"""\n';
  assert.deepEqual(defsOf("m.py", S1, ins(S1, "abc", "def y():")), { defs: ["S@m.py:1"], unattributed: [] });
  const S2 = 'def x():\n    """doc\nabc\n    """\n    return tail()\n';
  assert.deepEqual(defsOf("m.py", S2, ins(S2, "abc", "def y():")), { defs: ["x@m.py:1"], unattributed: [] });
  // the base line after the hunk is at column 0, but inside the string
  const S3 = 'S = """\nabc\ndef q():\n"""\n';
  assert.deepEqual(defsOf("m.py", S3, ins(S3, "abc", "def y():")), { defs: ["S@m.py:1"], unattributed: [] });
  const S4 = "S = '''\nabc\ndef q():\n'''\n";
  assert.deepEqual(defsOf("m.py", S4, ins(S4, "abc", "def y():")), { defs: ["S@m.py:1"], unattributed: [] });
});

test("8.9.31: a hunk that opens a string around base code is unattributed (hunk-end check)", { skip: !HAVE_PY }, () => {
  // a new top-level def whose body opens a string that swallows def z
  assert.deepEqual(defsOf("m.py", F2, ins(F2, "    return 1", '\n\ndef y():\n    return """')), { defs: [], unattributed: ["m.py:4"] });
  // an indented line that opens a string: x is named, and the hunk is unattributed too
  assert.deepEqual(defsOf("m.py", F2, ins(F2, "    return 1", '    s = """')), { defs: ["x@m.py:1"], unattributed: ["m.py:2"] });
  // a rewrite that diff splits at a blank line inside a docstring: the check moves to the next hunk
  const DS = 'def x():\n    """A.\n\n    B.\n    """\n    return 1\n';
  assert.deepEqual(defsOf("m.py", DS, 'def x():\n    """A."""\n\n    B = 1\n    return 1\n'), { defs: ["x@m.py:1"], unattributed: [] });
  // a resolved move leaves nothing behind for a later mismatch
  const DSZ = DS + "\n\ndef z():\n    return 2\n";
  const r = defsOf("m.py", DSZ, 'def x():\n    """A."""\n\n    B = 1\n    return 1\n\n\ndef z():\n    return 2\n    s = """\n');
  assert.deepEqual(r.unattributed.length, 1, JSON.stringify(r));
  // non-blank base lines between the hunks (8.9.33: the check moves across them; q, string text in
  // the base and code in NEW, is the unproven line)
  const DS2 = 'def x():\n    """A.\n    q\n    B.\n    """\n    return 1\n';
  assert.deepEqual(defsOf("m.py", DS2, 'def x():\n    """A."""\n    q\n    B = 1\n    return 1\n'), { defs: ["x@m.py:1"], unattributed: ["m.py:3"] });
  // a { that becomes a ( keeps the same lines in one statement
  const BR = "def x():\n    return {\n        1,\n        2,\n    }\n";
  assert.deepEqual(defsOf("m.py", BR, "def x():\n    return f(\n        1,\n        2,\n    )\n"), { defs: ["x@m.py:1"], unattributed: [] });
  // a def line inside a string that an added new def opened: not proven
  assert.deepEqual(defsOf("m.py", F2, ins(F2, "    return 1", '\n\ndef w():\n    s = """\n\ndef y():\n    """')), { defs: ["x@m.py:1"], unattributed: [] });
});

test("8.9.31: continuation lines: a column-0 def inside brackets or after a \\ is no addition", { skip: !HAVE_PY }, () => {
  const X = "X = [\n1,\n2,\n]\n";
  assert.deepEqual(defsOf("m.py", X, ins(X, "1,", "def y():")), { defs: ["X@m.py:1"], unattributed: [] }); // 8.9.33: names X
  const B = "X = 1 + \\\n2\n";
  assert.deepEqual(defsOf("m.py", B, ins(B, "X = 1 + \\", "def y():\n    pass")), { defs: ["X@m.py:1"], unattributed: ["m.py:1"] });
  // an added close-only ] ends the base list early, y opens a new one: the base after the hunk is
  // inside a bracket, so the def is not proven (X's value changed; 8.9.33: the added ] is a line of
  // X's statement, so X is named too. 8.9.33 false-stop cut: the owner search steps over the lines
  // inside the bracket, so the hunk names X, the column-0 definition it is in; no base line after
  // the hunk is indented, and the base lines it moves go to the new y)
  assert.deepEqual(defsOf("m.py", X, ins(X, "1,", "]\ndef y():\n    z = [")), { defs: ["X@m.py:1"], unattributed: [] });
  const P = "def x():\n    a = (1 +\n2)\n    return tail()\n";
  assert.deepEqual(defsOf("m.py", P, ins(P, "    a = (1 +", "def y():")), { defs: ["x@m.py:1"], unattributed: [] }); // 8.9.33: names x
});

test("8.9.31: a changed def header keeps its base body (its removed header line names it)", { skip: !HAVE_PY }, () => {
  const G = "def a():\n    return 0\ndef x(p):\n    q = p\n    return q\n";
  assert.deepEqual(defsOf("m.py", G, G.replace("def x(p):", "def x(p, r):")), { defs: ["x@m.py:3"], unattributed: [] });
  assert.deepEqual(defsOf("m.py", G, G.replace("def x(p):", "def w(p):")), { defs: ["x@m.py:3"], unattributed: [] });
  const GD = "def a():\n    return 0\n\n\n@dec\ndef x(p):\n    return p\n";
  assert.deepEqual(defsOf("m.py", GD, GD.replace("def x(p):", "def x(p, r):")), { defs: ["x@m.py:6"], unattributed: [] });
  // stacked decorators, and a changed header whose hunk ends inside its docstring
  const GS = "def a():\n    return 0\n\n\n@d1\n@d2(\n    1,\n)\ndef x(p):\n    return p\n";
  assert.deepEqual(defsOf("m.py", GS, GS.replace("def x(p):", "def x(p, r):")), { defs: ["x@m.py:9"], unattributed: [] });
  const GT = 'def a():\n    return 0\ndef x():\n    """doc\n    more\n    """\n    return 1\n';
  assert.deepEqual(defsOf("m.py", GT, GT.replace('def x():\n    """doc', 'def x(p):\n    """Doc')), { defs: ["x@m.py:3"], unattributed: [] });
  // the base decorator is found across an earlier hunk that adds or deletes lines
  const GL = "import a\n\n\ndef w():\n    return 0\n\n\n@d1\ndef x(p):\n    return p\n";
  assert.deepEqual(defsOf("m.py", GL, GL.replace("import a\n", "import a\nimport b\nimport c\n").replace("def x(p):", "def x(p, r):")), { defs: ["x@m.py:9"], unattributed: ["m.py:1"] });
  const GK = "@dec\n# junk\n# keep\ndef x(p):\n    return p\n";
  assert.deepEqual(defsOf("m.py", GK, "@dec\n# keep\ndef x(p, r):\n    return p\n"), { defs: ["x@m.py:4"], unattributed: ["m.py:2"] });
  // a base decorator above a header the hunk does not remove still refuses
  const GE = "@dec\n\ndef x(p):\n    return p\n";
  // 8.9.34 (yaadgaar #175): x lost its decorator, so x is named too
  assert.deepEqual(defsOf("m.py", GE, ins(GE, "@dec", "def y():\n    pass")), { defs: ["x@m.py:3"], unattributed: ["m.py:1"] });
});

test("8.9.31: the statement before the new def must not open a block or be a base decorator", { skip: !HAVE_PY }, () => {
  // a base decorator would now decorate the new def
  const D = "@dec\n\ndef z():\n    return 1\n";
  // 8.9.34 (yaadgaar #175): z lost its decorator, so z is named too
  assert.deepEqual(defsOf("m.py", D, ins(D, "@dec", "def y():\n    pass")), { defs: ["z@m.py:3"], unattributed: ["m.py:1"] });
  // comment lines are stepped over to the decorator
  const DC = "@dec\n# c\n\ndef z():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", DC, ins(DC, "# c", "def y():\n    pass")), { defs: ["z@m.py:4"], unattributed: ["m.py:2"] });
  const D2 = "@dec(\n    1,\n)\n\ndef z():\n    return 1\n";
  // 8.9.32 (re-review of PR #150): the decorator's `)` names the def it belonged to, z (8.9.31:
  // unattributed, which the callers check passes in a file the plan names)
  assert.deepEqual(defsOf("m.py", D2, ins(D2, ")", "\ndef y():\n    pass")), { defs: ["z@m.py:5"], unattributed: [] });
  // a column-0 block header (a def with no body yet) right before
  const H = "def x():\n\ndef z():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", H, ins(H, "def x():", "def y():\n    pass")), { defs: ["x@m.py:1"], unattributed: [] });
  const H2 = "def x(\n    a,\n):  # c\n\ndef z():\n    return 1\n";
  assert.deepEqual(defsOf("m.py", H2, ins(H2, "):  # c", "def y():\n    pass")), { defs: ["x@m.py:1"], unattributed: [] });
});

test("8.9.31: an undecidable Python scan fails closed", { skip: !HAVE_PY }, () => {
  // a comment inside a multi-line f-string field
  const U = 'S = f"""{\nx  # c\n}"""\n\n\ndef x():\n    return 1\n';
  assert.deepEqual(defsOf("m.py", U, U + "\n\ndef y():\n    return 2\n"), { defs: ["x@m.py:6"], unattributed: ["m.py:7"] });
  // undecidable on one side only: the base, or the NEW file
  const UB = "S = 'abc\n\n\ndef x():\n    return 1\n";
  assert.ok(defsOf("m.py", UB, UB.replace("S = 'abc", "S = 'abc'")).unattributed.includes("m.py:1"));
  const UN = "S = 1\n\n\ndef x():\n    return 1\n";
  assert.ok(defsOf("m.py", UN, UN.replace("S = 1", "S = 'abc")).unattributed.includes("m.py:1"));
  // text the scan cannot read: a lone } in an f-string, a \ in a format spec, a \ in code before the
  // line end, a bare CR, a mismatched closer, a one-line string left open
  for (const [k, line] of [
    ["LONE", 'S = f"}"'],
    ["SPEC", 'S = f"{x:\\n}"'],
    ["BSLASH", "S = a \\ b"],
    ["CR", "S = 1\rT = 2"],
    ["CLOSER", "S = (]"],
    ["OPEN", "S = 'abc"],
  ]) {
    const base = line + "\n\n\ndef x():\n    return 1\n";
    const r = defsOf("m.py", base, base + "\n\ndef y():\n    return 2\n");
    assert.ok(r.unattributed.length > 0, k + " " + JSON.stringify(r));
  }
});

test("8.9.31: honest new top-level defs stay pure additions", { skip: !HAVE_PY }, () => {
  const CS = "def x():\n    return 1\n# a note\n\n\ndef z():\n    return 2\n";
  const CS2 = "def x():\n    return 1\n    # tail note\n\n\ndef z():\n    return 2\n";
  const MAIN = 'def x():\n    return 1\n\n\nif __name__ == "__main__":\n    main()\n';
  const FS =
    "def a(d, w):\n" +
    "    s = f\"{d['k']}\" + f'{d[\"q\"]!r:>{w}}' + rf\"\\d{w}\" + f\"{{x}}\" + \"\\N{BULLET}\" + f\"\\N{BULLET}{w}\"\n" +
    '    t = f"{d["k"]}" + f"{w!r}" + f"{x:{w}.{p}}" + f"{a == b}" + f"{(lambda q: q)(1)}" + b"\\x00\'"\n' +
    "    u = 'a\\\nb' + \"\"\"\nq'\"\n\"\"\"\n" +
    "    v = f\"{'\"'}\" + f\"{w:'^9}\" + f\"{{\" + f\"\\{w}\" + f'{w!r}'\n" +
    "    return s + t + u + v  # done\n\n\ndef z():\n    return 2\n";
  for (const [k, base, after] of [
    ["BETWEEN", F2, ins(F2, "    return 1", "\n\ndef y():\n    return 3")],
    ["EOF", F2, F2 + "\n\ndef y():\n    return 3\n"],
    ["SOF", F2, "def y():\n    return 3\n\n\n" + F2],
    ["DECORATED", F2, ins(F2, "    return 1", "\n\n@dec\ndef y():\n    return 3")],
    ["AFTER_MAIN", MAIN, MAIN + "\n\ndef y():\n    return 3\n"],
    ["AFTER_STMT", "import os\nX = 1\n", "import os\nX = 1\ndef y():\n    pass\n"],
    ["AFTER_LAMBDA", 'K = lambda: "x"\n', 'K = lambda: "x"\ndef y():\n    pass\n'],
    ["AFTER_CALL", "foo(\n    1,\n)\n", "foo(\n    1,\n)\ndef y():\n    pass\n"],
    ["COMMENT_SEP", CS, ins(CS, "# a note", "def y():\n    return 3")],
    ["INDENTED_COMMENT_SEP", CS2, ins(CS2, "    # tail note", "def y():\n    return 3")],
    // no blank line between the previous def's body and the new def (this repo's own style)
    ["NO_BLANK", "def x():\n    a = 1\nZ = 2\n", "def x():\n    a = 1\ndef y():\n    pass\nZ = 2\n"],
    ["NO_BLANK_DEFS", "def x():\n    return 1\ndef z():\n    return 2\n", "def x():\n    return 1\ndef y():\n    return 3\ndef z():\n    return 2\n"],
    ["AFTER_STRING_END", 'def x():\n    s = """\n# x"""\n\n\ndef z():\n    return 2\n', 'def x():\n    s = """\n# x"""\ndef y():\n    return 3\n\n\ndef z():\n    return 2\n'],
    ["FSTRINGS", FS, ins(FS, "    return s + t + u + v  # done", "\n\ndef y():\n    return 3")],
    ["CRLF", F2.replace(/\n/g, "\r\n"), ins(F2, "    return 1", "\n\ndef y():\n    return 3").replace(/\n/g, "\r\n")],
    ["CLASS", "class A:\n    def m(self):\n        return 1\n", "class A:\n    def m(self):\n        return 1\n\n\nclass B:\n    pass\n"],
  ]) {
    assert.deepEqual(defsOf("m.py", base, after), PURE, k);
  }
});
