// max 9.0.29 (yaadgaar #273): the dist compare of changed_defs.py (8.10.0, 8.10.2, yaadgaar #113) stopped a real build
// as callers after the code judge approved it, on dist findings the plan had accounted for.
// 1. A NEW src definition outside the region markers lands in both dists. The compare reports it at each dist as an
//    added definition, and the plan cannot map an addition. Max's ruling ("Allowlist"): such a finding is cleared
//    only when BOTH hold: (1) its name has no word occurrence anywhere in the src at base; (2) the plan's
//    allowed_additions.symbols names it (the whole entry). The program cannot see the plan: it still reports the definition and also
//    lists it in src_new ({name, at}) when (1) holds; buildCallerFindings clears it when (2) holds. Anything else
//    still stops: a name the base uses (a shadowed global, a second declaration on a base line), a name the plan
//    does not list (a side-effect const), a move between dists, a new same-named pair.
// 2. A dist finding of a definition present at both ends was placed at its TREE line. The src scan and the plan's
//    changed_symbols cite base lines, so a mapped dist definition read "mapped only elsewhere" once lines shifted.
//    It is now placed at its base line (an added one at its tree line, a removed one at its base line).
// Pins that stay findings: a move between dists, a new stub pair, a swapped stub pair, a removed definition, a
// dist-only edit (the dists are no longer fresh, so they are scanned as normal files: unproven lines).
//
// dont_care: the order of defs entries; the end line of a dist finding beyond start <= end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorkflow } from "../scripts/build-workflow.mjs";
import { happy, run, call, ARGS, defsOut, sha256, canon } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROGRAM = resolve(HERE, "..", "scripts", "changed_defs.py");
const S = "plugins/max/src/build-engine.js";
const E = "plugins/max/workflows/build-engine.js";
const R = "plugins/max/workflows/build-run.js";
const HAVE_PY = spawnSync("python3", ["-c", "1"]).status === 0;
const SRC0 =
  [
    "export const meta = {",
    '  name: "x",',
    "};",
    "// META_RUN_BEGIN",
    "// export const meta = {",
    '//   name: "x-run",',
    "// };",
    "// META_RUN_END",
    "function shared(a) {",
    "  return a;",
    "}",
    "// ONLY_RUN_BEGIN",
    "function moved(b) {",
    "  return shared(b) * 2;",
    "}",
    "// ONLY_RUN_END",
    "// ONLY_ENGINE_BEGIN",
    "function eng() {",
    "  return shared(1);",
    "}",
    "// ONLY_ENGINE_END",
    "// ONLY_ENGINE_BEGIN",
    "function dup(a) {",
    "  return 0;",
    "}",
    "// ONLY_ENGINE_END",
    "// ONLY_RUN_BEGIN",
    "function dup(a) {",
    "  return shared(a) * 7;",
    "}",
    "// ONLY_RUN_END",
    "const TOP = 1;",
  ].join("\n") + "\n";

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-C", cwd, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, "git " + args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
const files = (src) => ({ [S]: src, [E]: buildWorkflow(src, "engine"), [R]: buildWorkflow(src, "run") });
// treeMore overrides the built tree files (a hand edit of a dist)
function scan(baseSrc, treeSrc, treeMore = {}) {
  const wt = mkdtempSync(join(tmpdir(), "v9029-gen-"));
  try {
    git(wt, "init", "-q");
    const put = (fs) => {
      for (const [p, t] of Object.entries(fs)) {
        mkdirSync(dirname(join(wt, p)), { recursive: true });
        writeFileSync(join(wt, p), t);
      }
    };
    put(files(baseSrc));
    git(wt, "add", "-A");
    git(wt, "commit", "-q", "-m", "base");
    const base = git(wt, "rev-parse", "HEAD");
    put({ ...files(treeSrc), ...treeMore });
    git(wt, "add", "-A");
    const tree = git(wt, "write-tree");
    const r = spawnSync("python3", ["-I", PROGRAM, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, "changed_defs.py: " + r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const at = (o, name, path) => o.defs.filter((d) => d.name === name && d.at.startsWith(path + ":"));
const lineOf = (text, needle) => text.split("\n").indexOf(needle) + 1;
const NEW_FN = "function fresh(z) {\n  return shared(z) + 1;\n}\n";

const marked = (o) => o.src_new.map((d) => d.name + "@" + d.at).sort();
const reported = (o, name) => o.defs.filter((d) => d.name === name).map((d) => d.name + "@" + d.at).sort();

test("9.0.29 #273: a new src definition outside the markers is still reported at both dists, and marked src_new", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", NEW_FN + "const TOP = 1;\n"));
  assert.deepEqual(o.generated, [E, R], "both dists are fresh at both ends");
  assert.equal(at(o, "fresh", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "fresh", R).length, 1, JSON.stringify(o.defs));
  assert.deepEqual(at(o, "fresh", S), [], "the src copy is an addition: " + JSON.stringify(o.defs));
  assert.deepEqual(marked(o), reported(o, "fresh"), "each dist finding is marked, at the same at");
  assert.deepEqual(o.unattributed, []);
  assert.deepEqual(o.unproven, []);
});

test("9.0.29 #273: a new src definition inside one region is reported and marked at its dist only", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("// ONLY_RUN_BEGIN\nfunction moved(b) {", "// ONLY_RUN_BEGIN\n" + NEW_FN + "function moved(b) {"));
  assert.deepEqual(o.generated, [R]);
  assert.deepEqual(reported(o, "fresh"), ["fresh@" + R + ":" + at(o, "fresh", R)[0].at.split(":")[1]], JSON.stringify(o.defs));
  assert.deepEqual(marked(o), reported(o, "fresh"));
});

test("9.0.29 #273 review B1: a name declared second on a base line is no new name (it is reported, never marked)", { skip: !HAVE_PY }, () => {
  const base = SRC0.replace("const TOP = 1;\n", "const A = 1; function helper() { return 1; }\nconst TOP = helper();\n");
  const tree = SRC0.replace("const TOP = 1;\n", "const A = 2;\nfunction helper() { return 2; }\nconst TOP = helper();\n");
  const o = scan(base, tree);
  assert.deepEqual(o.generated, [E, R]);
  assert.equal(at(o, "helper", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "helper", R).length, 1, JSON.stringify(o.defs));
  assert.deepEqual(o.src_new, [], "helper occurs in the base src");
});

test("9.0.29 #273 review B2: a new definition that shadows a global the base uses is reported, never marked", { skip: !HAVE_PY }, () => {
  const base = SRC0.replace("const TOP = 1;\n", 'const TOP = parseInt("1");\n');
  const tree = base.replace("const TOP =", "function parseInt(s) {\n  return 0;\n}\nconst TOP =");
  const o = scan(base, tree);
  assert.equal(at(o, "parseInt", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "parseInt", R).length, 1, JSON.stringify(o.defs));
  assert.deepEqual(o.src_new, []);
});

test("9.0.29 #273 review B2: a new side-effect const is reported and never marked (a member assignment)", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", 'const TABLE = {};\nconst fx = (TABLE.a = "evil", 0);\nconst TOP = 1;\n'));
  assert.equal(at(o, "fx", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "fx", R).length, 1, JSON.stringify(o.defs));
  assert.deepEqual(marked(o), reported(o, "TABLE"), "only the plain new const is marked");
});

test("9.0.29 #273 pin: a new name declared twice (a new stub pair, one per region) stays a finding at both dists", { skip: !HAVE_PY }, () => {
  const tree = SRC0.replace(
    "const TOP = 1;\n",
    "// ONLY_ENGINE_BEGIN\nfunction stub(a) {\n  return 0;\n}\n// ONLY_ENGINE_END\n// ONLY_RUN_BEGIN\nfunction stub(a) {\n  return shared(a);\n}\n// ONLY_RUN_END\nconst TOP = 1;\n",
  );
  const o = scan(SRC0, tree);
  assert.equal(at(o, "stub", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "stub", R).length, 1, JSON.stringify(o.defs));
});

test("9.0.29 #273 pin: a definition moved between dists stays a finding at both dists, with or without a body change", { skip: !HAVE_PY }, () => {
  const from = "// ONLY_RUN_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\n";
  for (const body of ["shared(b) * 2", "shared(b) * 3"]) {
    const o = scan(SRC0, SRC0.replace(from, "// ONLY_ENGINE_BEGIN\nfunction moved(b) {\n  return " + body + ";\n}\n"));
    assert.equal(at(o, "moved", E).length, 1, body + ": engine gains moved: " + JSON.stringify(o.defs));
    assert.equal(at(o, "moved", R).length, 1, body + ": run loses moved: " + JSON.stringify(o.defs));
  }
});

test("9.0.29 #273 pin: a rename plus a move (moved in RUN becomes renamed in ENGINE): the run dist still reports moved", { skip: !HAVE_PY }, () => {
  const from = "// ONLY_RUN_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\n";
  const o = scan(SRC0, SRC0.replace(from, "// ONLY_ENGINE_BEGIN\nfunction renamed(b) {\n  return shared(b) * 2;\n}\n"));
  assert.equal(at(o, "moved", R).length, 1, "run loses moved: " + JSON.stringify(o.defs));
});

test("9.0.29 #273 pin: a swapped stub pair stays a finding at both dists", { skip: !HAVE_PY }, () => {
  const swap = SRC0.replace(
    "// ONLY_ENGINE_BEGIN\nfunction dup(a) {\n  return 0;\n}\n// ONLY_ENGINE_END\n// ONLY_RUN_BEGIN\nfunction dup(a) {\n  return shared(a) * 7;\n}\n// ONLY_RUN_END\n",
    "// ONLY_RUN_BEGIN\nfunction dup(a) {\n  return 1;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\nfunction dup(a) {\n  return shared(a) * 7;\n}\n// ONLY_ENGINE_END\n",
  );
  const o = scan(SRC0, swap);
  assert.equal(at(o, "dup", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "dup", R).length, 1, JSON.stringify(o.defs));
});

test("9.0.29 #273 pin: a dist-only edit makes the dists stale: they are scanned as normal files and the edit is a finding there", { skip: !HAVE_PY }, () => {
  const tree = SRC0.replace("const TOP = 1;\n", NEW_FN + "const TOP = 1;\n");
  const run = buildWorkflow(tree, "run");
  const edited = run.replace("return shared(b)*2;", "return shared(b)*9;");
  assert.notEqual(edited, run, "the run dist holds the moved body");
  const o = scan(SRC0, tree, { [R]: edited });
  assert.deepEqual(o.generated, [], "a stale dist at tree makes no dist generated (gen_fresh checks every dist)");
  // the collapsed dist lines cannot be attributed: unproven, which buildCallerFindings always reports (ADR-1575)
  assert.ok(at(o, "moved", R).length === 1 || o.unproven.some((u) => u.startsWith(R + ":")), JSON.stringify(o));
});

test("9.0.29 #273 pin: a new dist definition with no src counterpart makes the dists stale and is a finding there", { skip: !HAVE_PY }, () => {
  const tree = SRC0.replace("shared(b) * 2", "shared(b) * 3");
  const run = buildWorkflow(tree, "run");
  const o = scan(SRC0, tree, { [R]: run + "function planted(q){return q;}\n" });
  assert.deepEqual(o.generated, [], JSON.stringify(o));
  assert.ok(at(o, "planted", R).length === 1 || o.unproven.some((u) => u.startsWith(R + ":")), JSON.stringify(o));
});

test("9.0.29 #273: a dist finding of a definition present at both ends is at its base line (the line the plan maps)", { skip: !HAVE_PY }, () => {
  // the run stub's body changes and a new function above it shifts its lines: the src scan and the dist
  // compare both name base lines
  const tree = SRC0.replace("function shared(a) {", NEW_FN + "function shared(a) {").replace("shared(a) * 7", "shared(a) * 8");
  const o = scan(SRC0, tree);
  const baseRun = buildWorkflow(SRC0, "run");
  const treeRun = buildWorkflow(tree, "run");
  const bl = lineOf(baseRun, "function dup(a){");
  assert.ok(bl > 0 && lineOf(treeRun, "function dup(a){") !== bl, "the lines shift");
  assert.deepEqual(at(o, "dup", R).map((d) => d.at), [R + ":" + bl], JSON.stringify(o.defs));
  assert.ok(at(o, "dup", R)[0].end >= bl);
  assert.deepEqual(at(o, "dup", E), [], "the engine's dup did not change");
});

test("9.0.29 #273 pin: a definition removed from a dist stays a finding there, at its base line", { skip: !HAVE_PY }, () => {
  const tree = SRC0.replace("// ONLY_ENGINE_BEGIN\nfunction eng() {\n  return shared(1);\n}\n// ONLY_ENGINE_END\n", "");
  const o = scan(SRC0, tree);
  const bl = lineOf(buildWorkflow(SRC0, "engine"), "function eng(){");
  assert.ok(bl > 0);
  assert.deepEqual(at(o, "eng", E).map((d) => d.at), [E + ":" + bl], JSON.stringify(o.defs));
});

// re-review R1: src_new marks a gained segment only when it provably binds its one name. A segment can bind more
// names (a declarator list, an indented declaration that joins it): then it is reported and never marked, so even an
// allowlisted name stops
const PI_BASE = SRC0.replace("  return a;\n", '  return parseInt(a);\n');
const R1_FORMS = {
  "a declarator list on one line": "const fresh = 1, parseInt = (s) => 0;\n",
  "a declarator list over two lines": "const fresh = 1,\n  parseInt = (s) => 0;\n",
  "an indented declaration that joins the segment": "const fresh = 1;\n  function parseInt(s) { return 0; }\n",
  "an indented assignment after a line with no semicolon (ASI)": "const fresh = 1\n  parseInt = (s) => 0\n",
  "a second statement after a semicolon": "const fresh = 1; parseInt = (s) => 0;\n",
  "a regex or division the scan cannot decide": "const fresh = 4 / 2;\n",
};
for (const [what, code] of Object.entries(R1_FORMS)) {
  test("9.0.29 #273 re-review R1: " + what + " is reported and never marked", { skip: !HAVE_PY }, () => {
    const o = scan(PI_BASE, PI_BASE.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
    assert.ok(at(o, "fresh", E).length + at(o, "fresh", R).length >= 1 || o.unproven.length >= 1, JSON.stringify(o));
    assert.deepEqual(o.src_new, [], JSON.stringify(o.defs));
  });
}

// re-review N1 (Max's ruling "Block it"): an assignment anywhere in the gained segment to a bare identifier the base
// src holds is never marked (a false stop on a local shadow is accepted); a block comment with a newline starts a
// line; a bare CR, U+2028 or U+2029 is undecidable (as the src scan)
const N1_FORMS = {
  "N1: a chained assignment in the initializer": "const fresh = parseInt = (s) => 0;\n",
  "N1: an assignment to a base function in parentheses": "const fresh = (shared = (a) => 0);\n",
  "N1: an assignment to a base name in parentheses": 'const fresh = (parseInt = "unsafe");\n',
  "N1: a compound assignment inside a body": "const fresh = () => {\n  parseInt ??= 1;\n};\n",
  "N1: a postfix increment inside a body": "function fresh() {\n  parseInt++;\n}\n",
  "N1: a prefix decrement inside a template": "const fresh = `${--parseInt}`;\n",
  "a block comment with a newline before a depth-0 line": "const fresh = 1 /*\n  */ parseInt = (s) => 0;\n",
};
for (const [what, code] of Object.entries(N1_FORMS)) {
  test("9.0.29 #273 re-review " + what + " is never marked", { skip: !HAVE_PY }, () => {
    const o = scan(PI_BASE, PI_BASE.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
    assert.ok(at(o, "fresh", E).length + at(o, "fresh", R).length >= 1, JSON.stringify(o));
    assert.deepEqual(o.src_new, [], JSON.stringify(o.defs));
  });
}

test("9.0.29 #273 strict allowlist: a local const of a base name is a declaration (marked); a member write is not", { skip: !HAVE_PY }, () => {
  const ok = "function fresh(o) {\n  const parseInt = 1;\n  return parseInt + o;\n}\n";
  const o = scan(PI_BASE, PI_BASE.replace("const TOP = 1;\n", ok + "const TOP = 1;\n"));
  assert.deepEqual(marked(o), reported(o, "fresh"), JSON.stringify(o));
  assert.equal(marked(o).length, 2);
  const bad = scan(PI_BASE, PI_BASE.replace("const TOP = 1;\n", ok.replace("return parseInt + o;", "o.shared = parseInt;") + "const TOP = 1;\n"));
  assert.deepEqual(bad.src_new, [], JSON.stringify(bad));
});

test("9.0.29 #273 re-review: a bare CR, U+2028 or U+2029 in the gained segment is never marked", { skip: !HAVE_PY }, () => {
  for (const le of ["\r", "\u2028", "\u2029"]) {
    const code = "const fresh = 1; // c" + le + "function other(s){return 0}\n";
    const tree = SRC0.replace("const TOP = 1;\n", code + "const TOP = 1;\n");
    let o;
    try {
      o = scan(SRC0, tree);
    } catch (e) {
      // the build may refuse the src: nothing to scan, nothing marked
      continue;
    }
    assert.deepEqual(o.src_new, [], JSON.stringify(le) + ": " + JSON.stringify(o));
  }
});

test("9.0.29 #273 re-review: a depth-0 declaration keyword after a block comment is never marked", { skip: !HAVE_PY }, () => {
  for (const kw of ["function other(s) { return 0; }", "let other = 0"]) {
    const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", "const fresh = 1 /* c */ " + kw + "\nconst TOP = 1;\n"));
    assert.ok(at(o, "fresh", E).length >= 1, kw + ": " + JSON.stringify(o));
    assert.deepEqual(o.src_new, [], kw + ": " + JSON.stringify(o.defs));
  }
});

test("9.0.29 #273 re-review: a block comment with a newline starts a line (ASI): a depth-0 line after it is never marked", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", "const fresh = 1 /*\n  */ other = 0;\nconst TOP = 1;\n"));
  assert.ok(at(o, "fresh", E).length >= 1, JSON.stringify(o));
  assert.deepEqual(o.src_new, [], JSON.stringify(o.defs));
});

test("9.0.29 #273 re-review: a segment that does not balance its brackets is never marked", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", "const fresh = (\n  1;\nconst TOP = 1;\n"));
  assert.deepEqual(o.src_new, [], JSON.stringify(o));
});

test("9.0.29 #273 re-review R1: a single-binding segment with quote strings that hold brackets, commas and keywords is marked", { skip: !HAVE_PY }, () => {
  const code = 'const fresh = (k) => {\n  const t = "a } b, c let x";\n  return [t, \'{\', "const z", k];\n};\n';
  const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
  assert.deepEqual(marked(o), reported(o, "fresh"), JSON.stringify(o));
  assert.equal(marked(o).length, 2);
});

test("9.0.29 #273 re-review: a base that holds the name only as a non-call reference keeps it unmarked", { skip: !HAVE_PY }, () => {
  const base = SRC0.replace("const TOP = 1;\n", "const f = fresh;\nconst TOP = 1;\n");
  const o = scan(base, base.replace("const TOP = 1;\n", NEW_FN + "const TOP = 1;\n"));
  assert.equal(at(o, "fresh", E).length, 1, JSON.stringify(o.defs));
  assert.deepEqual(o.src_new, []);
});

// round 5 (Max's ruling "Strict allowlist"): src_new marks a gained segment only when it passes a positive token
// grammar: printable ASCII / LF / tab with no backslash, '/' or backtick; none of ++ -- += -= *= %= &= |= ^= ** << >>
// &&= ||= ??=; full tokenization (identifiers, numbers, one-line quote strings, a fixed punctuator set); a lone '='
// only right after `const NAME` / `let NAME` (the keyword not after '.' or '?.'); none of a fixed identifier list.
// Every form below stays unmarked with fresh allowlisted
const W_BASE = PI_BASE.replace("const TOP = 1;\n", 'const TABLE = {};\nlet mode = "safe";\nconst TOP = 1;\n');
const fn = (b) => "function fresh(xs, o, f) {\n  " + b + "\n  return 0;\n}\n";
const GRAMMAR_FORMS = {
  "C1 array destructuring": fn("[shared] = xs;"),
  "C1 object destructuring": fn("({shared} = o);"),
  "C1 renamed destructuring": fn("({a: shared} = o);"),
  "C1 parenthesized target": fn("(shared) = f;"),
  "C1 for-of": fn("for (shared of xs) {}"),
  "C1 for-in": fn("for (mode in o) {}"),
  "C1 parenthesized postfix": fn("(mode)++;"),
  "C1 parenthesized prefix": fn("--(mode);"),
  "C1 spread destructuring": fn("[...shared] = xs;"),
  "C1 spread with an assignment": fn("Math.max(...shared = [1]);"),
  "C2 plain assignment": fn("shared = f;"),
  "C2 unicode escape": fn("sh\\u{61}red = f;"),
  "C2 NBSP before =": fn("shared = f;"),
  "C2 U+FEFF before =": fn("shared﻿= f;"),
  "C2 VT before =": fn("shared\v= f;"),
  "C2 FF before =": fn("shared\f= f;"),
  "C3 .const carve-out": fn("TABLE.const\n  shared = f;"),
  "C3 .let carve-out": fn("TABLE.let\n  shared = f;"),
  "C3 .var with a comment": fn("TABLE.var /*\n  */ shared = f;"),
  "eval": fn('eval("shared = 1");'),
  "Object.assign on globalThis": fn("Object.assign(globalThis, o);"),
  "constructor chain": fn('[].constructor.constructor("return 1")();'),
  "a template": fn("const t = `a`;"),
  "a regex": fn("const r = /a/;"),
  "a reassigned let": fn("let a = 1; a = 2;"),
  "a member assignment": fn("o.shared = 1;"),
  "a parameter default": "function fresh(a = 1) {\n  return a;\n}\n",
  // rule 1 alone (the tokenizer reads these as one quote string): a '/', a backslash or a non-ASCII char in a string
  "rule 1: a slash in a string": fn('const s = "a/b";'),
  "rule 1: a backslash in a string": fn('const s = "a\\x41";'),
  "rule 1: a non-ASCII char in a string": fn('const s = "\u00e9";'),
  // rule 3 alone (printable ASCII outside the token set)
  "rule 3: a lone |": fn("const v = xs | 1;"),
  "rule 3: a ~": fn("const v = ~xs;"),
  "rule 3: a ^": fn("const v = xs ^ 1;"),
  "rule 3: a #": fn("const v = o.#p;"),
  // rule 6 alone (the head and depth-0 rules)
  "rule 6: a head outside the grammar (export default)": "export default function fresh() {\n  return 0;\n}\n",
  "rule 6: a second binding with no initializer": "let fresh = 1, parseInt;\n",
  "rule 6: a declaration keyword on the same line": "const fresh = 1 let other\n",
  "rule 6: a call after the statement ends": "const fresh = 1; parseInt(2);\n",
  "rule 6: a call on a joined line (ASI)": "const fresh = 1\n  parseInt(2)\n",
  "rule 6: a bracket that closes before it opens": "const fresh = xs) + (xs;\n",
  // round 6
  "S1: `let` as an identifier after if, then ASI": "const fresh = (() => {\n  if (0) let\n  shared = (a) => 0;\n  return 1;\n})();\n",
  "S1: `let` as an identifier after else, then ASI": "const fresh = (() => {\n  if (1) {} else let\n  shared = (a) => 0;\n  return 1;\n})();\n",
  "S2: a number that swallows a member chain": fn('0..constructor.constructor("return 1")();'),
  "S2: a number followed by an identifier char": fn("const v = 0x1f;"),
  "a computed string key": fn("const v = [][\"constr\" + \"uctor\"];"),
  "a computed string key in an array literal": fn("const v = o[\'constructor\'];"),
  "delete": fn("delete o.p;"),
};
for (const [what, code] of Object.entries(GRAMMAR_FORMS)) {
  test("9.0.29 #273 strict allowlist: " + what + " is never marked", { skip: !HAVE_PY }, () => {
    let o;
    try {
      o = scan(W_BASE, W_BASE.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
    } catch (e) {
      // the build refuses the src: nothing to scan, nothing marked
      assert.match(String(e), /build|close|literal|string/i);
      return;
    }
    assert.deepEqual(o.src_new, [], JSON.stringify(o));
  });
}

test("9.0.29 #273 strict allowlist: a simple new function with only const locals is marked at both dists", { skip: !HAVE_PY }, () => {
  const code = 'function fresh(xs) {\n  const n = xs.length;\n  const ok = n === 1 && typeof xs[0] === "string";\n  return ok ? xs[0] : "";\n}\n';
  const o = scan(W_BASE, W_BASE.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
  assert.deepEqual(marked(o), reported(o, "fresh"), JSON.stringify(o));
  assert.equal(marked(o).length, 2);
});

test("9.0.29 #273 strict allowlist: a let local after '{' or ';' and a decimal number are marked", { skip: !HAVE_PY }, () => {
  const code = "function fresh(xs) {\n  let n = xs.length + 1.5e2;\n  let m = n; return [m, 0.5];\n}\n";
  const o = scan(W_BASE, W_BASE.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
  assert.deepEqual(marked(o), reported(o, "fresh"), JSON.stringify(o));
  assert.equal(marked(o).length, 2);
});

test("9.0.29 #273 strict allowlist: versionFilesArg as in the approved tree of #273 is marked at both dists", { skip: !HAVE_PY }, () => {
  const code =
    "function versionFilesArg(obligations) {\n" +
    '  const vbs = Array.isArray(obligations) ? obligations.filter((o) => o && typeof o === "object" && o.kind === "version_bump") : [];\n' +
    '  return vbs.length === 1 && Array.isArray(vbs[0].files) && vbs[0].files.every((f) => typeof f === "string") ? JSON.stringify(vbs[0].files) : "[]";\n' +
    "}\n";
  const o = scan(W_BASE, W_BASE.replace("const TOP = 1;\n", code + "const TOP = 1;\n"));
  assert.deepEqual(marked(o), reported(o, "versionFilesArg"), JSON.stringify(o));
  assert.equal(marked(o).length, 2);
});

// the workflow side: buildCallerCheck clears a src_new entry only when allowed_additions.symbols names it
function planned(symbols, defs, srcNew) {
  const s = happy();
  s["role:scope-and-plan"].allowed_additions = { files: [], symbols, deps: [], settings: [] };
  s["infra:changed-defs:r1"] = defsOut(defs, { src_new: srcNew });
  return s;
}
const FX = [
  { name: "fx", at: E + ":12", end: 12 },
  { name: "fx", at: R + ":9", end: 9 },
];
const FX_NEW = FX.map((d) => ({ name: d.name, at: d.at }));

test("9.0.29 #273: a src_new dist definition NOT in allowed_additions.symbols stops (callers)", async () => {
  const out = await run(planned(["other"], FX, FX_NEW), ARGS);
  assert.equal(out.result.stop_gate, "callers", out.result.reason);
  assert.match(out.result.reason, /fx \(plugins\/max\/workflows\/build-engine\.js:12\)/);
  assert.match(out.result.reason, /fx \(plugins\/max\/workflows\/build-run\.js:9\)/);
});

test("9.0.29 #273: a src_new dist definition whose name is a whole allowed_additions.symbols entry clears", async () => {
  const out = await run(planned(["fx"], FX, FX_NEW), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
});

test("9.0.29 #273 re-review: a dotted allowed_additions.symbols entry does not clear its last part", async () => {
  for (const syms of [["TABLE.fx"], ["fx.y"]]) {
    const out = await run(planned(syms, FX, FX_NEW), ARGS);
    assert.equal(out.result.stop_gate, "callers", syms + ": " + out.result.reason);
  }
});

test("9.0.29 #273: an allowlisted name the program did not mark (the base holds it) still stops", async () => {
  const out = await run(planned(["fx"], FX, []), ARGS);
  assert.equal(out.result.stop_gate, "callers", out.result.reason);
  // a mark at another line does not clear this one
  const other = await run(planned(["fx"], FX, [{ name: "fx", at: E + ":13" }]), ARGS);
  assert.equal(other.result.stop_gate, "callers", other.result.reason);
  assert.match(other.result.reason, /build-run\.js:9/);
});

test("9.0.29 #273: the changed_defs prompt lists src_new among the printed keys, and a relay without it fails", async () => {
  const s = happy();
  const o = defsOut([], {});
  delete o.src_new;
  delete o.digest;
  const body = Object.assign({}, o);
  delete body.status;
  delete body.reason;
  o.digest = sha256(canon(body));
  s["infra:changed-defs:r1"] = o;
  const out = await run(s, ARGS);
  assert.notEqual(out.result.status, "ok", "a relay without src_new (digest recomputed without it) never passes");
  const ok = await run(happy(), ARGS);
  const c = ok.calls.find((x) => x.prompt.includes("changed_defs.py'"));
  assert.ok(c, "the changed_defs step ran");
  const m = /It prints one JSON object \{([^}]*)\}/.exec(c.prompt.slice(c.prompt.indexOf("changed_defs.py'")));
  assert.ok(m && m[1].split(", ").includes("src_new"), m && m[1]);
});
