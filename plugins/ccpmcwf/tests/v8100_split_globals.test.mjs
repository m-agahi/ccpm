// 8.10.0 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 3.1 and 6 R1): the mutable module state.
//
// The two files run in separate realms, so a top-level value one file changes after init is lost
// unless it crosses the seam. The inventory: every top-level name that a function body of either
// dist writes (assigns, updates, deletes from, or mutates in place: push, set, Object.assign, ...),
// found with the scope-aware graph of split_graph.mjs. It must be exactly the parts of the seam's g
// (seamG in the source), and seamAdopt must replace each one.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { SOURCE, DISTS } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GRAPH = join(HERE, "split_graph.mjs");
function graphs(texts) {
  const r = spawnSync(process.execPath, ["--expose-internals", GRAPH], { input: JSON.stringify(texts), encoding: "utf8", maxBuffer: 256 << 20 });
  assert.equal(r.status, 0, "split_graph.mjs (Node's bundled acorn) failed; this test never skips:\n" + r.stderr);
  return JSON.parse(r.stdout);
}
const G_PARTS = ["EMITTED_CMDS", "HASH_FILES", "TOK", "state", "tokAt"];

test("8.10.0 #113: the graph tool finds writes inside functions only, through every write form, never a shadowing local", () => {
  const [g] = graphs([
    "const a = {}; const b = []; const c = new Map(); let d = 0; const e = {}; const f = {}; const h = {}; const k = []; const m = {}; const n = {};\n" +
      "const init = {}; init.x = 1;\n" +
      "function w() { a.x.y = 1; b.push(1); c.set(1, 2); d++; delete e.z; Object.assign(f, {}); for (h.q of [1]); }\n" +
      "const g2 = () => { k.sort(); ({ m: m.v } = {}); };\n" +
      "function r(n) { n.x = 1; const a = {}; a.y = 2; return m.v + n; }\n",
  ]);
  assert.deepEqual(g.mutated, ["a", "b", "c", "d", "e", "f", "h", "k", "m"]);
});

test("8.10.0 #113: the mutable module state of each dist is exactly the seam's g", () => {
  const gs = graphs([DISTS.engine, DISTS.run]);
  assert.deepEqual(gs[0].mutated, G_PARTS, "engine");
  assert.deepEqual(gs[1].mutated, G_PARTS, "run");
  const seamG = /\nfunction seamG\(\) \{\n {2}return \{ ([^}]*) \};\n\}/.exec(SOURCE);
  assert.ok(seamG, "seamG");
  assert.deepEqual(seamG[1].split(", ").map((x) => x.split(":")[0]).sort(), G_PARTS);
  const adopt = /\nfunction seamAdopt\(g\) \{\n([^]*?)\n\}\n/.exec(SOURCE)[1];
  for (const n of G_PARTS) assert.match(adopt, new RegExp("\\b" + n + "\\b"), "seamAdopt replaces " + n);
});
