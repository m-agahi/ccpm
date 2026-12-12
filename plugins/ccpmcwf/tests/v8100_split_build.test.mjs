// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md section 4.1): the build emits one
// dist per row of the DISTS table, from the one source.
//
// viewFor(source, dist) is the source text one dist is built from: the
// `// ONLY_<TAG>_BEGIN` .. `// ONLY_<TAG>_END` regions of the other dists are
// cut, the marker lines are cut from every view, and every
// `// META_<TAG>_BEGIN` .. `_END` comment block is cut; a dist row with a
// `meta` tag gets that block (uncommented) as its meta block. With N = 1
// (this release) the table has one row and the source has no marker, so the
// view is the source and the dist is byte-identical to the 8.9.38 build.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE, DIST, DIST_PATH, DISTS as HDISTS, compile } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, "..");
const B = await import(join(PLUGIN, "scripts", "build-workflow.mjs"));

const HEAD = 'export const meta = {\n  name: "x",\n};\n';
const RUN_META = ["// META_RUN_BEGIN", "// export const meta = {", '//   name: "x-run",', "//", "// };", "// META_RUN_END"].join("\n") + "\n";
// a two-dist table for the toy sources (the shipped table has one row)
const TWO = [
  { name: "engine", file: "build-engine.js", meta: null },
  { name: "run", file: "build-run.js", meta: "RUN" },
];

test("8.9.40 #113: DISTS has exactly one row, the engine, written to workflows/build-engine.js", () => {
  assert.deepEqual(B.DISTS, [{ name: "engine", file: "build-engine.js", meta: null }]);
  assert.equal(B.distPath(B.DISTS[0]), DIST_PATH);
  assert.equal(B.DIST, DIST_PATH);
  assert.deepEqual(Object.keys(HDISTS), ["engine"]);
  assert.equal(HDISTS.engine, DIST);
});

test("8.9.40 #113: the source has no region marker yet, so the engine view is the source and the dist is its build", () => {
  assert.doesNotMatch(SOURCE, /^\/\/ (ONLY|META)_/m);
  assert.ok(B.viewFor(SOURCE, "engine") === SOURCE);
  assert.ok(B.viewFor(SOURCE, B.DISTS[0]) === SOURCE);
  assert.ok(B.buildWorkflow(SOURCE, "engine") === DIST);
  assert.ok(B.buildWorkflow(SOURCE) === DIST);
  assert.deepEqual(B.buildAll(SOURCE), { engine: DIST });
  assert.ok(B.buildLines(SOURCE) === DIST);
});

test("8.9.40 #113: a view keeps its own region, cuts the other dist's region and every marker line", () => {
  const src = HEAD + RUN_META + "const a = 1;\n// ONLY_ENGINE_BEGIN\nconst e = 2;\n// ONLY_ENGINE_END\n// ONLY_RUN_BEGIN\nconst r = 3;\n// ONLY_RUN_END\nconst z = 4;\n";
  assert.equal(B.viewFor(src, "engine", TWO).replace(HEAD, ""), "const a = 1;\nconst e = 2;\nconst z = 4;\n");
  const run = B.viewFor(src, "run", TWO);
  assert.equal(B.splitMeta(run).body, "const a = 1;\nconst r = 3;\nconst z = 4;\n");
});

test("8.9.40 #113: the marker lines never reach a dist, so they are no table and the region is collapsed", () => {
  const src = HEAD + RUN_META + "const  a = 1;\n// ONLY_ENGINE_BEGIN\nconst  e  =  2;\n// ONLY_ENGINE_END\n";
  assert.equal(B.buildWorkflow(src, "engine", TWO), HEAD + "const a=1;\nconst e=2;\n");
  assert.equal(B.buildWorkflow(src, "run", TWO), 'export const meta = {\n  name: "x-run",\n\n};\nconst a=1;\n');
  assert.deepEqual(B.buildAll(src, TWO), { engine: HEAD + "const a=1;\nconst e=2;\n", run: 'export const meta = {\n  name: "x-run",\n\n};\nconst a=1;\n' });
  // without the view, MARKER_RE would keep the lines as a gen table, uncollapsed
  assert.ok(B.buildLines(src).includes("// ONLY_ENGINE_BEGIN\nconst  e  =  2;\n// ONLY_ENGINE_END\n"));
});

test("8.9.40 #113: a META block is cut from every view; a dist with a meta tag gets it uncommented as its meta block", () => {
  const src = HEAD + RUN_META + "const a = 1;\n";
  assert.equal(B.viewFor(src, "engine", TWO), HEAD + "const a = 1;\n");
  assert.equal(B.viewFor(src, "run", TWO), 'export const meta = {\n  name: "x-run",\n\n};\nconst a = 1;\n');
});

test("8.9.40 #113: a bad marker fails the view (indented, nested, unmatched, unclosed, unknown dist, a META block missing or twice)", () => {
  const bad = {
    indented: HEAD + "  // ONLY_ENGINE_BEGIN\nconst a = 1;\n// ONLY_ENGINE_END\n",
    trailing: HEAD + "// ONLY_ENGINE_BEGIN \nconst a = 1;\n// ONLY_ENGINE_END\n",
    lower: HEAD + "// ONLY_engine_BEGIN\nconst a = 1;\n// ONLY_engine_END\n",
    nested: HEAD + "// ONLY_ENGINE_BEGIN\n// ONLY_RUN_BEGIN\n// ONLY_RUN_END\n// ONLY_ENGINE_END\n",
    endless: HEAD + "// ONLY_ENGINE_BEGIN\nconst a = 1;\n",
    stray: HEAD + "const a = 1;\n// ONLY_ENGINE_END\n",
    crossed: HEAD + "// ONLY_ENGINE_BEGIN\nconst a = 1;\n// ONLY_RUN_END\n",
    unknown: HEAD + "// ONLY_CHILD_BEGIN\nconst a = 1;\n// ONLY_CHILD_END\n",
    twice: HEAD + RUN_META + RUN_META,
    metaline: HEAD + "// META_RUN_BEGIN\nexport const meta = {\n// META_RUN_END\n",
  };
  for (const [k, src] of Object.entries(bad)) {
    assert.throws(() => B.viewFor(src, "engine", TWO), Error, k);
    assert.throws(() => B.buildWorkflow(src, "engine", TWO), Error, k);
  }
  assert.throws(() => B.viewFor(HEAD + "const a = 1;\n", "run", TWO), /META_RUN/);
  assert.throws(() => B.viewFor(HEAD, "nope", TWO), /no dist/);
  // with the shipped one-row table, a RUN region names no dist
  assert.throws(() => B.viewFor(HEAD + "// ONLY_RUN_BEGIN\n// ONLY_RUN_END\n", "engine"), /names no dist/);
  // a comment that only mentions a marker is no marker
  assert.equal(B.viewFor(HEAD + "// see the ONLY_RUN_BEGIN marker\n", "engine"), HEAD + "// see the ONLY_RUN_BEGIN marker\n");
});

test("8.9.40 #113: a view with two top-level declarations of one name fails the build", () => {
  assert.deepEqual(B.duplicateNames(HEAD + "function f() {}\nconst g = 1;\nasync function h() {\n  const g = 2;\n}\n"), []);
  assert.deepEqual(B.duplicateNames(HEAD + "function f() {}\nasync function f() {}\nlet c;\nclass c {}\n"), ["c", "f"]);
  // review of #158: a column-0 destructuring declares each binding name (not a key, not a default value)
  assert.deepEqual(B.duplicateNames(HEAD + "const { a, b: c, d = e, ...f } = x;\nfunction c() {}\nconst [g, , h = k] = y;\nlet h;\nfunction f() {}\n"), ["c", "f", "h"]);
  assert.deepEqual(B.duplicateNames(HEAD + "const { a, b: c, d = e } = x;\nfunction b() {}\nfunction e() {}\nconst {k} = y;\nconst [m] = z;\nfunction x() {}\n"), []);
  assert.deepEqual(B.duplicateNames(HEAD + "const {k} = y;\nlet k;\n"), ["k"]);
  assert.deepEqual(B.duplicateNames(HEAD + "var [m] = z;\nclass m {}\n"), ["m"]);
  assert.deepEqual(B.duplicateNames(SOURCE), []);
});

test("8.9.40 #113: the harness compiles a named dist; the default is the engine", () => {
  assert.equal(typeof compile(), "function");
  assert.equal(typeof compile(null, "engine"), "function");
  assert.throws(() => compile(null, "run"), /no dist/);
});

test("8.9.40 #113: the build script header names the DISTS table and viewFor", () => {
  const head = readFileSync(join(PLUGIN, "scripts", "build-workflow.mjs"), "utf8").split("\n").slice(0, 60).join("\n");
  assert.match(head, /DISTS/);
  assert.match(head, /viewFor/);
  assert.match(head, /ONLY_<TAG>_BEGIN/);
});
