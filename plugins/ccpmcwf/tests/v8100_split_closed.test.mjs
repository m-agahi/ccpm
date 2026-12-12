// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 2.3, 4.3 and 5.1): each dist is
// closed, and the planned cut (topology T) is checked against reachability.
//
// split_graph.mjs parses a dist with Node's bundled acorn (run under
// `node --expose-internals`; it fails, never skips, without it) and gives the
// top-level declaration graph. Closed: every free name of a dist is a
// workflow global or a JS built-in. Plan mode (N = 1, no region marker yet):
// the future parent is what the entry statements reach without buildFromRef;
// the future child is what buildFromRef reaches without replan (the child's
// replan is a stub that hands the re-plan back to the parent). The test
// checks that the cut is real (the child needs no entry, plan or probe code),
// that both files land under the 480,000 B per-file stop line, and that every
// ONLY_ region marker agrees with that reachability.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { SOURCE, DISTS } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const B = await import(join(HERE, "..", "scripts", "build-workflow.mjs"));
const GRAPH = join(HERE, "split_graph.mjs");

// the names a workflow script gets from the runtime (2.1.330: the function's parameters, and a child's context)
const WORKFLOW_GLOBALS = ["agent", "parallel", "pipeline", "phase", "log", "args", "budget", "workflow", "Date", "Math", "setTimeout", "clearTimeout", "console"];
const BUILTINS = runInNewContext("Object.getOwnPropertyNames(globalThis)");
const ALLOWED = new Set(WORKFLOW_GLOBALS.concat(BUILTINS));
// docs/engine-split.md section 4.4: the per-file stop line
const STOP_LINE = 480000;

function graphs(texts) {
  const r = spawnSync(process.execPath, ["--expose-internals", GRAPH], { input: JSON.stringify(texts), encoding: "utf8", maxBuffer: 256 << 20 });
  assert.equal(r.status, 0, "split_graph.mjs (Node's bundled acorn) failed; this test never skips:\n" + r.stderr);
  return JSON.parse(r.stdout);
}

// the statement indexes reached from the roots, never entering a cut name
export function reach(g, roots, cut = []) {
  const owner = new Map();
  g.items.forEach((it, i) => it.names.forEach((n) => owner.set(n, i)));
  const cutIx = new Set(cut.map((n) => owner.get(n)));
  const seen = new Set();
  const q = roots.map((r) => (typeof r === "number" ? r : owner.get(r)));
  while (q.length) {
    const i = q.pop();
    if (i === undefined || seen.has(i) || cutIx.has(i)) continue;
    seen.add(i);
    for (const n of g.items[i].refs) if (owner.has(n)) q.push(owner.get(n));
  }
  return seen;
}
const namesOf = (g, set) => new Set([...set].flatMap((i) => g.items[i].names));
const bytesOf = (g, set) => [...set].reduce((a, i) => a + g.items[i].bytes, 0);

// the column-0 declarations of the source lines inside each ONLY_<TAG> region: {TAG: [names]}
export function regionNames(source) {
  const out = {};
  let tag = null;
  for (const line of source.split("\n")) {
    const m = /^\/\/ ONLY_([A-Z0-9]+)_(BEGIN|END)$/.exec(line);
    if (m) {
      tag = m[2] === "BEGIN" ? m[1] : null;
      if (tag) out[tag] = out[tag] || [];
      continue;
    }
    const d = tag && /^(?:async )?(?:function\*?|const|let|var|class) ?([A-Za-z_$][\w$]*)/.exec(line);
    if (d) out[tag].push(d[1]);
  }
  return out;
}

// the markers that disagree with the cut: a name kept only for one file that the other file reaches
export function markerConflicts(source, reachedBy) {
  const bad = [];
  for (const [tag, names] of Object.entries(regionNames(source)))
    for (const [other, reached] of Object.entries(reachedBy)) if (other !== tag) for (const n of names) if (reached.has(n)) bad.push("ONLY_" + tag + " " + n + " is reached by " + other);
  return bad;
}

test("8.9.40 #113: the graph tool resolves scopes (shadowing, hoisting, patterns, keys, labels, catch, class)", () => {
  const [g] = graphs([
    "const a = 1;\n" +
      "function f(x, { y = a, ...r } = {}) { var h; { function inner() { return h; } } return x + y + r + q + inner() + arguments.length; }\n" +
      "const o = { a, [b]: 1, c: d, e() { return this.e; } };\n" +
      "lbl: for (const k of a) { if (k) continue lbl; else break lbl; }\n" +
      "try { f(); } catch ({ message }) { log(message); }\n" +
      "class K extends Base { m() { return K; } static s = a; }\n" +
      "let z; [z, w] = [1, 2]; ({ zz: z } = {});\n" +
      "const g2 = function nm() { return nm; };\n" +
      "switch (a) { case 1: let sw = 1; log(sw); }\n" +
      "x.y.z = typeof undef2;\n" +
      "return later();\nfunction later() { return ok; }\n",
  ]);
  assert.deepEqual(g.free, ["Base", "b", "d", "log", "ok", "q", "undef2", "w", "x"]);
  const byName = Object.fromEntries(g.items.filter((it) => it.names.length).map((it) => [it.names[0], it]));
  assert.deepEqual(byName.f.refs, ["a"]);
  assert.deepEqual(byName.o.refs, ["a"]);
  assert.deepEqual(byName.K.refs, ["a"]);
  assert.equal(g.items.length, 14);
  assert.equal(reach(g, ["later"]).size, 1);
  assert.deepEqual([...namesOf(g, reach(g, ["f"]))].sort(), ["a", "f"]);
  assert.deepEqual([...namesOf(g, reach(g, ["f"], ["a"]))], ["f"]);
});

test("8.9.40 #113: markerConflicts finds a region name the other file reaches", () => {
  const src = "const a = 1;\n// ONLY_RUN_BEGIN\nasync function buildX() {}\nconst k = 2;\n// ONLY_RUN_END\n// ONLY_ENGINE_BEGIN\nfunction planY() {}\n// ONLY_ENGINE_END\n";
  assert.deepEqual(regionNames(src), { RUN: ["buildX", "k"], ENGINE: ["planY"] });
  assert.deepEqual(markerConflicts(src, { ENGINE: new Set(["a", "planY"]), RUN: new Set(["a", "buildX", "k"]) }), []);
  assert.deepEqual(markerConflicts(src, { ENGINE: new Set(["a", "planY", "k"]), RUN: new Set(["a", "buildX", "planY"]) }), ["ONLY_RUN k is reached by ENGINE", "ONLY_ENGINE planY is reached by RUN"]);
});

const [G] = graphs([DISTS.engine]);

test("8.9.40 #113: every dist is closed: each free name is a workflow global or a JS built-in", () => {
  for (const [name, text] of Object.entries(DISTS)) {
    const [g] = name === "engine" ? [G] : graphs([text]);
    assert.deepEqual(g.free.filter((n) => !ALLOWED.has(n)), [], name);
    assert.ok(g.items.length > 0);
  }
  assert.ok(G.acorn.startsWith("8."), "Node's bundled acorn " + G.acorn);
  // every engine dist view is closed too (the view is what the dist is built from)
  const [v] = graphs([B.viewFor(SOURCE, "engine")]);
  assert.deepEqual(v.free.filter((n) => !ALLOWED.has(n)), []);
});

test("8.9.40 #113: the planned cut (topology T): the roots exist, the child needs no entry, plan or probe code, both files are under the stop line", () => {
  const fns = new Set(G.items.filter((it) => it.type === "FunctionDeclaration").flatMap((it) => it.names));
  for (const f of ["main", "planMode", "probeMode", "buildMode", "buildFromRef", "replan", "planAndAudit"]) assert.ok(fns.has(f), f + " is a top-level function");
  // the entry: every top-level statement that declares nothing (the arg checks, the try around main)
  const entry = G.items.map((it, i) => (it.names.length ? -1 : i)).filter((i) => i >= 0);
  assert.ok(entry.length > 0);
  // the parent's buildFromRef stub calls the child and runs replan on its answer (design D4), so replan is a parent root
  assert.ok(!namesOf(G, reach(G, entry, ["buildFromRef"])).has("replan"), "replan is reached only through buildFromRef");
  const parent = reach(G, entry.concat(["replan"]), ["buildFromRef"]);
  const child = reach(G, ["buildFromRef"], ["replan"]);
  const P = namesOf(G, parent);
  const C = namesOf(G, child);
  for (const n of ["main", "planMode", "probeMode", "buildMode", "replan", "planAndAudit"]) {
    assert.ok(P.has(n), "the parent keeps " + n);
    assert.ok(!C.has(n), "the child reaches " + n);
  }
  assert.ok(!P.has("buildFromRef") && C.has("buildFromRef"));
  // the re-plan call is the one edge out of the child: the child's replan stub
  assert.ok(G.items.some((it) => it.names.includes("buildFromRef") && it.refs.includes("replan")));
  const meta = Buffer.byteLength(B.splitMeta(DISTS.engine).meta);
  const pb = bytesOf(G, parent) + meta;
  const cb = bytesOf(G, child) + meta;
  assert.ok(pb < STOP_LINE, "the parent would be " + pb + " B");
  assert.ok(cb < STOP_LINE, "the child would be " + cb + " B");
  // the cut is a real one: each file is well under today's single file
  const all = Buffer.byteLength(DISTS.engine);
  assert.ok(pb < all - 100000 && cb < all - 100000, "parent " + pb + " B, child " + cb + " B, today " + all + " B");
  // the markers in the source agree with that reachability (none yet: N = 1)
  assert.deepEqual(markerConflicts(SOURCE, { ENGINE: P, RUN: C }), []);
});
