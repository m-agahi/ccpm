// max 9.0.29 (yaadgaar #273): the dist compare of changed_defs.py (8.10.0, 8.10.2, yaadgaar #113) stopped a real build
// as callers after the code judge approved it, on two dist findings the plan had accounted for.
// 1. A NEW src definition outside the region markers lands in both dists. The compare reported it at each dist as an
//    added definition, and the plan cannot map an addition. The src scan treats the src copy as an addition, so the
//    dist copy now gets the same answer, but only when the name has no column-0 declaration in the src at base and
//    exactly one at tree. Both dists are fresh at both ends (ADR-1281), so each dist copy is the build of that one new
//    src line: no move between dists (a move keeps a declaration at base), no new stub pair (two declarations).
// 2. A dist finding of a definition present at both ends was placed at its TREE line. The src scan and the plan's
//    changed_symbols cite base lines, so a mapped dist definition read "mapped only elsewhere" once lines shifted.
//    It is now placed at its base line (an added one at its tree line, a removed one at its base line). The finding
//    still fires; it only becomes mappable.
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

test("9.0.29 #273: a new unique src definition outside the markers is no finding at either dist (as at the src)", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("const TOP = 1;\n", NEW_FN + "const TOP = 1;\n"));
  assert.deepEqual(o.generated, [E, R], "both dists are fresh at both ends");
  assert.deepEqual(at(o, "fresh", E), [], "engine: " + JSON.stringify(o.defs));
  assert.deepEqual(at(o, "fresh", R), [], "run: " + JSON.stringify(o.defs));
  assert.deepEqual(at(o, "fresh", S), [], "the src copy is an addition: " + JSON.stringify(o.defs));
  assert.deepEqual(o.unattributed, []);
  assert.deepEqual(o.unproven, []);
});

test("9.0.29 #273: a new unique src definition inside one region is no finding at its dist", { skip: !HAVE_PY }, () => {
  const o = scan(SRC0, SRC0.replace("// ONLY_RUN_BEGIN\nfunction moved(b) {", "// ONLY_RUN_BEGIN\n" + NEW_FN + "function moved(b) {"));
  assert.deepEqual(o.generated, [R]);
  assert.deepEqual(o.defs, [], JSON.stringify(o.defs));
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
