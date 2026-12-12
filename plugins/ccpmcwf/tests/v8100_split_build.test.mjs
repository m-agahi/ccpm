// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md section 4.1): the build emits one
// dist per row of the DISTS table, from the one source.
//
// viewFor(source, dist) is the source text one dist is built from: the
// `// ONLY_<TAG>_BEGIN` .. `// ONLY_<TAG>_END` regions of the other dists are
// cut, the marker lines are cut from every view, and every
// `// META_<TAG>_BEGIN` .. `_END` comment block is cut; a dist row with a
// `meta` tag gets that block (uncommented) as its meta block. 8.10.0 (the
// split, PR3): two rows, the engine (build-engine.js, the entry) and its child
// run (build-run.js, meta tag RUN); the source carries the region markers.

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
// a two-dist table for the toy sources (8.10.0: the shipped table is the same)
const TWO = [
  { name: "engine", file: "build-engine.js", meta: null },
  { name: "run", file: "build-run.js", meta: "RUN" },
];

test("8.10.0 #113: DISTS has two rows, the engine (the entry) and its child run, written to workflows/", () => {
  assert.deepEqual(B.DISTS, TWO);
  assert.equal(B.distPath(B.DISTS[0]), DIST_PATH);
  assert.equal(B.DIST, DIST_PATH);
  assert.deepEqual(Object.keys(HDISTS), ["engine", "run"]);
  assert.equal(HDISTS.engine, DIST);
  assert.equal(HDISTS.run, readFileSync(join(PLUGIN, "workflows", "build-run.js"), "utf8"));
});

test("8.10.0 #113: the source has region markers; each dist is the build of its view; the child's meta is build-run", () => {
  assert.match(SOURCE, /^\/\/ ONLY_ENGINE_BEGIN$/m);
  assert.match(SOURCE, /^\/\/ ONLY_RUN_BEGIN$/m);
  assert.match(SOURCE, /^\/\/ META_RUN_BEGIN$/m);
  assert.ok(B.buildWorkflow(SOURCE, "engine") === DIST);
  assert.ok(B.buildWorkflow(SOURCE) === DIST);
  assert.deepEqual(B.buildAll(SOURCE), { engine: DIST, run: HDISTS.run });
  assert.ok(B.buildLines(SOURCE) !== DIST, "the plain line build keeps both regions");
  assert.match(B.splitMeta(HDISTS.run).meta, /^ {2}name: "build-run",$/m);
  assert.match(B.splitMeta(HDISTS.run).meta, /Internal child of ccpmcwf:build-engine\. Never invoke directly\./);
  assert.equal(B.splitMeta(DIST).meta, B.splitMeta(SOURCE).meta);
  // each view declares each top-level name once; the full source declares the two seam stubs twice
  for (const d of B.DISTS) assert.deepEqual(B.duplicateNames(B.viewFor(SOURCE, d)), [], d.name);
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
  // with the shipped table, a ZED region names no dist
  assert.throws(() => B.viewFor(HEAD + "// ONLY_ZED_BEGIN\n// ONLY_ZED_END\n", "engine"), /names no dist/);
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
  // 8.10.0: the full source holds both seam stubs (each view has one of each)
  assert.deepEqual(B.duplicateNames(SOURCE), ["buildFromRef", "replan"]);
});

test("8.9.40 #113: the harness compiles a named dist; the default is the engine", () => {
  assert.equal(typeof compile(), "function");
  assert.equal(typeof compile(null, "engine"), "function");
  assert.equal(typeof compile(null, "run"), "function");
  assert.throws(() => compile(null, "nope"), /no dist/);
});

test("8.9.40 #113: the build script header names the DISTS table and viewFor", () => {
  const head = readFileSync(join(PLUGIN, "scripts", "build-workflow.mjs"), "utf8").split("\n").slice(0, 60).join("\n");
  assert.match(head, /DISTS/);
  assert.match(head, /viewFor/);
  assert.match(head, /ONLY_<TAG>_BEGIN/);
});
