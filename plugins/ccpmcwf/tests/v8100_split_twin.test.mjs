// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md section 4.1): the Python twin of the
// N-dist build. changed_defs.py gen_view and gen_build(src, name) are ports of
// viewFor and buildWorkflow(source, dist) in scripts/build-workflow.mjs; where
// JS throws, Python gives None (no build, so the dist is scanned: the safe
// direction). gen_fresh needs every dist of GEN_DISTS fresh (ADR-1281).
//
// Two layers: the functions alone (exec'd out of the program, as the
// gen_collapse test of v701_build_parity does), over a one-row and a two-row
// table; and the whole program on a git repo through its `generated` key.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, "..");
const PROGRAM = join(PLUGIN, "scripts", "changed_defs.py");
const B = await import(join(PLUGIN, "scripts", "build-workflow.mjs"));

const S = "plugins/ccpmcwf/src/build-engine.js";
const D = "plugins/ccpmcwf/workflows/build-engine.js";
const R = "plugins/ccpmcwf/workflows/build-run.js";
const HEAD = 'export const meta = {\n  name: "x",\n};\n';
const RUN_META = ["// META_RUN_BEGIN", "// export const meta = {", '//   name: "x-run",', "//", "// };", "// META_RUN_END"].join("\n") + "\n";
const TWO = [
  { name: "engine", file: "build-engine.js", meta: null },
  { name: "run", file: "build-run.js", meta: "RUN" },
];

// [[text, dist name, table]] -> the Python gen_build result of each (a string, or null for None)
function pyBuild(cases) {
  const py = [
    "import re, sys, json, os",
    "src = open(sys.argv[1]).read()",
    "a, b = src.index('\\nGEN_DIST = '), src.index('\\ndef gen_blob(')",
    "g = {'re': re, 'os': os}",
    "exec(src[a:b], g)",
    "out = []",
    "for text, name, table in json.load(sys.stdin):",
    "    dists = None if table is None else [(t['name'], t['meta']) for t in table]",
    "    r = g['gen_build'](text.encode('utf-8'), name, dists)",
    "    out.append(None if r is None else r.decode('utf-8'))",
    "print(json.dumps(out))",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", py, PROGRAM], { input: JSON.stringify(cases), encoding: "utf8", maxBuffer: 64 << 20 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const jsBuild = (text, name, table) => {
  try {
    return B.buildWorkflow(text, name, table || undefined);
  } catch {
    return null;
  }
};

const SOURCES = {
  "no marker": HEAD + "const  a = 1;\n",
  "an engine region and a run region": HEAD + RUN_META + "const  a = 1;\n// ONLY_ENGINE_BEGIN\nconst  e  =  2;\n// ONLY_ENGINE_END\n// ONLY_RUN_BEGIN\nfunction  r() {\n  return  3;\n}\n// ONLY_RUN_END\nconst  z = 4;\n",
  "a region around a gen table": HEAD + RUN_META + "// ONLY_ENGINE_BEGIN\n// FOO_BEGIN\nconst T = { \"a\":  1 };\n// FOO_END\n// ONLY_ENGINE_END\nconst  u = 2;\n",
  "a mention of a marker in a comment": HEAD + RUN_META + "// see ONLY_RUN_BEGIN\nconst  a = 1;\n",
  indented: HEAD + RUN_META + "  // ONLY_ENGINE_BEGIN\nconst a = 1;\n// ONLY_ENGINE_END\n",
  trailing: HEAD + RUN_META + "// ONLY_ENGINE_BEGIN \nconst a = 1;\n// ONLY_ENGINE_END\n",
  lower: HEAD + RUN_META + "// ONLY_engine_BEGIN\nconst a = 1;\n// ONLY_engine_END\n",
  nested: HEAD + RUN_META + "// ONLY_ENGINE_BEGIN\n// ONLY_RUN_BEGIN\n// ONLY_RUN_END\n// ONLY_ENGINE_END\n",
  endless: HEAD + RUN_META + "// ONLY_ENGINE_BEGIN\nconst a = 1;\n",
  stray: HEAD + RUN_META + "const a = 1;\n// ONLY_ENGINE_END\n",
  crossed: HEAD + RUN_META + "// ONLY_ENGINE_BEGIN\nconst a = 1;\n// ONLY_RUN_END\n",
  unknown: HEAD + RUN_META + "// ONLY_CHILD_BEGIN\nconst a = 1;\n// ONLY_CHILD_END\n",
  "meta twice": HEAD + RUN_META + RUN_META + "const a = 1;\n",
  "meta line not a comment": HEAD + "// META_RUN_BEGIN\nexport const meta = {\n// META_RUN_END\nconst a = 1;\n",
  "meta block not a meta": HEAD + "// META_RUN_BEGIN\n// const x = 1;\n// META_RUN_END\nconst a = 1;\n",
  "no meta block": HEAD + "const a = 1;\n",
  "a literal that does not close": HEAD + RUN_META + 'const s = "abc;\n',
  // review of #158 (B1): Python's re.I on a str pattern folds U+017F, U+0131 and U+212A into ASCII; JS /i does not
  "a long s as the tag": HEAD + RUN_META + "// ONLY_ſ_BEGIN\nconst a = 1;\n",
  "a dotless i in BEGIN": HEAD + RUN_META + "// ONLY_X_BEGıN\nconst a = 1;\n",
  "a long s after end": HEAD + RUN_META + "// ONLY_x_endſ\nconst a = 1;\n",
  "a Kelvin sign in the tag": HEAD + RUN_META + "// META_K_END\nconst a = 1;\n",
};

test("8.9.40 #113: gen_build(src, name) equals buildWorkflow(source, dist) for each dist of a two-row table, None where JS throws", () => {
  const cases = [];
  for (const src of Object.values(SOURCES)) for (const d of TWO) cases.push([src, d.name, TWO]);
  const py = pyBuild(cases);
  const names = [];
  for (const k of Object.keys(SOURCES)) for (const d of TWO) names.push(k + " / " + d.name);
  cases.forEach(([src, name, table], i) => assert.equal(py[i], jsBuild(src, name, table), names[i]));
  // the bad cases do fail (each fails at least for the engine)
  for (const k of ["indented", "trailing", "lower", "nested", "endless", "stray", "crossed", "unknown", "meta twice", "meta line not a comment", "a literal that does not close"])
    assert.equal(jsBuild(SOURCES[k], "engine", TWO), null, k);
  assert.equal(jsBuild(SOURCES["meta block not a meta"], "run", TWO), null);
  assert.equal(jsBuild(SOURCES["no meta block"], "run", TWO), null);
});

test("8.10.0 #113: with the shipped two-row table a ZED region names no dist in either port; the engine and run views build alike", () => {
  const src = HEAD + "// ONLY_ZED_BEGIN\nconst a = 1;\n// ONLY_ZED_END\n";
  const two = SOURCES["an engine region and a run region"];
  const py = pyBuild([[src, "engine", null], [HEAD + "const  a = 1;\n", "engine", null], [two, "engine", null], [two, "run", null]]);
  assert.deepEqual(py, [null, HEAD + "const a=1;\n", jsBuild(two, "engine"), jsBuild(two, "run")]);
  assert.equal(jsBuild(src, "engine"), null);
  assert.ok(py[2] && py[3] && py[2] !== py[3]);
});

test("8.10.0 #113: the real source builds both real dists in both ports, byte for byte", () => {
  const real = readFileSync(join(PLUGIN, "src", "build-engine.js"), "utf8");
  const py = pyBuild(B.DISTS.map((d) => [real, d.name, null]));
  assert.equal(B.DISTS.length, 2);
  B.DISTS.forEach((d, i) => {
    const dist = readFileSync(join(PLUGIN, "workflows", d.file), "utf8");
    assert.ok(py[i] === dist, "gen_build(real source, " + d.name + ") is not the committed " + d.file);
    assert.ok(B.buildWorkflow(real, d) === dist, "buildWorkflow(real source, " + d.name + ") is not the committed " + d.file);
  });
});

test("8.9.40 #113: GEN_DISTS names every dist of the build's DISTS table, by path, name and meta", () => {
  const py = [
    "import re, sys, json, os",
    "src = open(sys.argv[1]).read()",
    "a, b = src.index('\\nGEN_DIST = '), src.index('\\ndef gen_blob(')",
    "g = {'re': re, 'os': os}",
    "exec(src[a:b], g)",
    "print(json.dumps({p: list(v) for p, v in g['GEN_DISTS'].items()}))",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", py, PROGRAM], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const want = Object.fromEntries(B.DISTS.map((d) => ["plugins/ccpmcwf/workflows/" + d.file, [d.name, d.meta]]));
  assert.deepEqual(JSON.parse(r.stdout), want);
});

// the whole program on a git repo (the v701_build_parity method)
const GIT_ENV = Object.assign({}, process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
function git(wt, ...args) {
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@t.invalid", "-C", wt, ...args], { env: GIT_ENV, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
function scan(baseFiles, treeFiles) {
  const wt = mkdtempSync(join(tmpdir(), "v8100-twin-"));
  try {
    git(wt, "init", "-q", "--template=");
    for (const [files, last] of [[baseFiles, false], [treeFiles, true]]) {
      for (const [p, text] of Object.entries(files)) {
        mkdirSync(dirname(join(wt, p)), { recursive: true });
        writeFileSync(join(wt, p), text);
      }
      git(wt, "add", "-A");
      if (!last) git(wt, "commit", "-q", "-m", "base");
    }
    const base = git(wt, "rev-parse", "HEAD");
    const tree = git(wt, "write-tree");
    const r = spawnSync("python3", ["-I", PROGRAM, wt, base, tree, "[]"], { env: GIT_ENV, encoding: "utf8", maxBuffer: 64 << 20 });
    assert.equal(r.status, 0, "changed_defs.py exited " + r.status + ": " + r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

test("8.9.40 #113: a source with an engine region and a META block: the dist built through the view is generated", () => {
  // (8.10.0: with the child's META block too, and the child dist, which the edit does not change)
  const src = HEAD + RUN_META + "// META_ENGINE_BEGIN\n// export const meta = {\n// };\n// META_ENGINE_END\nconst  a = 1;\n// ONLY_ENGINE_BEGIN\nfunction f() {\n  return  a;\n}\n// ONLY_ENGINE_END\n";
  const next = src.replace("return  a;", "return  a + 1;");
  const run = B.buildWorkflow(src, "run");
  assert.equal(B.buildWorkflow(next, "run"), run);
  const out = scan({ [S]: src, [D]: B.buildWorkflow(src), [R]: run }, { [S]: next, [D]: B.buildWorkflow(next) });
  assert.deepEqual(out.generated, [D]);
  // the build without the view (markers kept as a gen table) is not the build: scanned
  const naive = scan({ [S]: src, [D]: B.buildWorkflow(src), [R]: run }, { [S]: next, [D]: B.buildLines(next) });
  assert.notEqual(B.buildLines(next), B.buildWorkflow(next));
  assert.deepEqual(naive.generated, []);
});

test("8.9.40 #113: a source the view refuses gives no build, so the dist is scanned", () => {
  // (8.10.0: a tag the shipped table does not name, since RUN is a dist now)
  const src = HEAD + "const  a = 1;\n// ONLY_ZED_BEGIN\nfunction f() {\n  return  a;\n}\n// ONLY_ZED_END\n";
  const next = src.replace("return  a;", "return  a + 1;");
  assert.throws(() => B.buildWorkflow(next));
  // whatever the dist holds (the markerless build, the region cut), it is not generated
  for (const d of [B.buildLines(next), B.buildLines(next.replace(/\/\/ ONLY_ZED_BEGIN\n[^]*\/\/ ONLY_ZED_END\n/, ""))]) {
    const out = scan({ [S]: src, [D]: B.buildLines(src) }, { [S]: next, [D]: d });
    assert.deepEqual(out.generated, []);
  }
});
