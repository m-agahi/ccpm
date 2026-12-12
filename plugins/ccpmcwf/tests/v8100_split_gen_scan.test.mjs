// 8.10.0 (yaadgaar #113, ADR-1627, security review of the split): a dist that changed_defs.py skips as
// generated (fresh at the base and the tree) is not skipped outright. A region or META marker edit
// changes which code a dist gets with no src definition changed, so the program compares each skipped
// dist's top-level statements (the gen_view of the src at base and at tree) and reports every
// definition whose presence or body changed in that dist, attributed to the dist path. A name the src
// scan already reports is not reported twice.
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
const S = "plugins/ccpmcwf/src/build-engine.js";
const E = "plugins/ccpmcwf/workflows/build-engine.js";
const R = "plugins/ccpmcwf/workflows/build-run.js";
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
    "const TOP = 1;",
  ].join("\n") + "\n";

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-C", cwd, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, "git " + args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
const files = (src) => ({ [S]: src, [E]: buildWorkflow(src, "engine"), [R]: buildWorkflow(src, "run") });
function scan(baseSrc, treeSrc, baseMore = {}, treeMore = {}) {
  const wt = mkdtempSync(join(tmpdir(), "v8100-gen-"));
  try {
    git(wt, "init", "-q");
    const put = (fs) => {
      for (const [p, t] of Object.entries(fs)) {
        mkdirSync(dirname(join(wt, p)), { recursive: true });
        writeFileSync(join(wt, p), t);
      }
    };
    put({ ...files(baseSrc), ...baseMore });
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

test("8.10.0 #113 security: a function moved from ONLY_RUN to ONLY_ENGINE, body unchanged, is a finding in both dists", () => {
  const tree = SRC0.replace("// ONLY_RUN_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\n", "// ONLY_ENGINE_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n");
  assert.notEqual(tree, SRC0);
  const o = scan(SRC0, tree);
  assert.deepEqual(o.generated, [E, R], "both dists are fresh at both ends");
  assert.equal(at(o, "moved", E).length, 1, "engine gains moved: " + JSON.stringify(o.defs));
  assert.equal(at(o, "moved", R).length, 1, "run loses moved: " + JSON.stringify(o.defs));
  assert.deepEqual(at(o, "eng", E), [], "an unchanged definition is no finding");
  assert.deepEqual(at(o, "shared", R), []);
});

test("8.10.0 #113 security: code turned live inside a META block is a finding (the dist's meta)", () => {
  const tree = SRC0.replace('//   name: "x-run",', '//   name: (() => "x-run")(),');
  const o = scan(SRC0, tree);
  assert.deepEqual(o.generated, [R], "only the run dist changed");
  assert.equal(at(o, "meta", R).length, 1, "the run dist's meta changed: " + JSON.stringify(o.defs));
  assert.deepEqual(at(o, "meta", E), [], "the engine's meta did not change");
});

test("8.10.0 #113 security: a src body change is reported once, at the src (no dist duplicate)", () => {
  const tree = SRC0.replace("shared(b) * 2", "shared(b) * 3");
  const o = scan(SRC0, tree);
  assert.deepEqual(o.generated, [R], "moved is in the run dist only");
  assert.deepEqual(o.defs.map((d) => d.name), ["moved"]);
  assert.ok(o.defs[0].at.startsWith(S + ":"), JSON.stringify(o.defs));
});

test("8.10.0 #113 security: a same-named definition changed in another file does not hide a move between dists", () => {
  const OTHER = "lib/other.js";
  const otherBase = "function moved(x) {\n  return x;\n}\n";
  const tree = SRC0.replace("// ONLY_RUN_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\n", "// ONLY_ENGINE_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n");
  const o = scan(SRC0, tree, { [OTHER]: otherBase }, { [OTHER]: otherBase.replace("return x;", "return x + 1;") });
  assert.equal(at(o, "moved", OTHER).length, 1, "the other file's change is reported: " + JSON.stringify(o.defs));
  assert.equal(at(o, "moved", E).length, 1, "engine gains moved: " + JSON.stringify(o.defs));
  assert.equal(at(o, "moved", R).length, 1, "run loses moved: " + JSON.stringify(o.defs));
});

test("8.10.0 #113 security: a src body change and a move of the same definition: the move is still reported at the dists", () => {
  const tree = SRC0.replace("// ONLY_RUN_BEGIN\nfunction moved(b) {\n  return shared(b) * 2;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\n", "// ONLY_ENGINE_BEGIN\nfunction moved(b) {\n  return shared(b) * 3;\n}\n");
  const o = scan(SRC0, tree);
  assert.equal(at(o, "moved", E).length, 1, JSON.stringify(o.defs));
  assert.equal(at(o, "moved", R).length, 1, JSON.stringify(o.defs));
});

test("8.10.0 #113 security: a module-level statement moved into one region is unattributed at that dist", () => {
  const tree = SRC0.replace("const TOP = 1;\n", "// ONLY_RUN_BEGIN\nconst TOP = 1;\nlog(TOP);\n// ONLY_RUN_END\n").replace("// ONLY_ENGINE_END\n", "// ONLY_ENGINE_END\n");
  const o = scan(SRC0, tree);
  assert.ok(at(o, "TOP", E).length === 1, "engine loses TOP: " + JSON.stringify(o.defs));
  assert.ok(o.unattributed.some((u) => u.startsWith(R + ":")), "run gains a module-level statement: " + JSON.stringify(o.unattributed));
});

// 8.10.2 (yaadgaar #113 PR4, review of #160): the suppression was by name only. With two same-named definitions
// (the seam stubs: buildFromRef and replan each have one per region), a swap of the two between the dists plus a
// trivial change to one of them was hidden: the src scan reported the name, so neither dist reported its move.
// A dist finding is now suppressed only when the name has exactly one column-0 declaration in the src, at base
// and at tree: then the definition the src scan reported is the one the dist holds.
const DUP0 = SRC0.replace(
  "const TOP = 1;\n",
  "// ONLY_ENGINE_BEGIN\nfunction dup(a) {\n  return 0;\n}\n// ONLY_ENGINE_END\n// ONLY_RUN_BEGIN\nfunction dup(a) {\n  return shared(a) * 7;\n}\n// ONLY_RUN_END\nconst TOP = 1;\n",
);
const DUP_SWAP = SRC0.replace(
  "const TOP = 1;\n",
  "// ONLY_RUN_BEGIN\nfunction dup(a) {\n  return 1;\n}\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\nfunction dup(a) {\n  return shared(a) * 7;\n}\n// ONLY_ENGINE_END\nconst TOP = 1;\n",
);

test("8.10.2 #113 PR4: two same-named definitions swapped between the dists, one with a src change: both dists report the swap", () => {
  const o = scan(DUP0, DUP_SWAP);
  assert.deepEqual(o.generated, [E, R], "both dists are fresh at both ends");
  assert.ok(at(o, "dup", S).length >= 1, "the src scan reports the changed stub: " + JSON.stringify(o.defs));
  assert.equal(at(o, "dup", E).length, 1, "the engine's dup is now the other definition: " + JSON.stringify(o.defs));
  assert.equal(at(o, "dup", R).length, 1, "the run's dup is now the other definition: " + JSON.stringify(o.defs));
});

test("8.10.2 #113 PR4: a src change to one of two same-named definitions is reported at its dist too (fail closed); a unique name is still reported once", () => {
  const o = scan(DUP0, DUP0.replace("shared(a) * 7", "shared(a) * 8"));
  assert.ok(at(o, "dup", S).length >= 1, JSON.stringify(o.defs));
  assert.equal(at(o, "dup", R).length, 1, "the run dist's dup changed: " + JSON.stringify(o.defs));
  assert.deepEqual(at(o, "dup", E), [], "the engine's dup did not change");
  const u = scan(DUP0, DUP0.replace("shared(b) * 2", "shared(b) * 3"));
  assert.deepEqual(u.defs.map((d) => d.name), ["moved"], JSON.stringify(u.defs));
  assert.ok(u.defs[0].at.startsWith(S + ":"));
});
