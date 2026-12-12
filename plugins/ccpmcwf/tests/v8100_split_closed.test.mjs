// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 2.3, 4.3 and 5.1): each dist is
// closed, and the planned cut (topology T) is checked against reachability.
//
// split_graph.mjs parses a dist with Node's bundled acorn (run under
// `node --expose-internals`; it fails, never skips, without it) and gives the
// top-level declaration graph. Closed: every free name of a dist is a
// workflow global or a JS built-in. 8.10.0 (the split): each dist is the
// closure of its own entry statements (no top-level declaration is dead
// weight, and none is missing); the parent holds the entry, plan, probe,
// buildMode, replan and the buildFromRef stub; the child holds buildFromRef,
// the replan stub and its entry; both are under the 480,000 B per-file stop
// line; and every ONLY_ region marker agrees with that reachability. The
// mutable module state (every top-level name a function writes) is exactly
// the seam's g (v8100_split_globals uses the same graph).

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

const GS = graphs(B.DISTS.map((d) => DISTS[d.name]));
const G = GS[0];
const entryOf = (g) => g.items.map((it, i) => (it.names.length ? -1 : i)).filter((i) => i >= 0);
// the one known dead declaration (a source constant a test reads; never referenced by code)
const DEAD = { engine: ["FLEET_SHIM_MARKER"], run: [] };

test("8.9.40 #113: every dist is closed: each free name is a workflow global or a JS built-in", () => {
  B.DISTS.forEach((d, k) => {
    const g = GS[k];
    assert.deepEqual(g.free.filter((n) => !ALLOWED.has(n)), [], d.name);
    assert.ok(g.items.length > 0);
  });
  assert.ok(G.acorn.startsWith("8."), "Node's bundled acorn " + G.acorn);
  // every view is closed too (the view is what the dist is built from)
  const vs = graphs(B.DISTS.map((d) => B.viewFor(SOURCE, d)));
  vs.forEach((v, k) => assert.deepEqual(v.free.filter((n) => !ALLOWED.has(n)), [], B.DISTS[k].name + " view"));
});

test("8.10.0 #113: each dist is the closure of its entry: every top-level declaration is reached, and the cut is topology T", () => {
  const names = {};
  B.DISTS.forEach((d, k) => {
    const g = GS[k];
    const seen = reach(g, entryOf(g));
    const dead = g.items.filter((it, i) => it.names.length && !seen.has(i)).flatMap((it) => it.names);
    assert.deepEqual(dead, DEAD[d.name], d.name + ": declarations no entry reaches");
    names[d.name] = namesOf(g, seen);
  });
  const P = names.engine;
  const C = names.run;
  for (const n of ["main", "planMode", "probeMode", "buildMode", "replan", "planAndAudit", "buildFromRef", "seamProbe", "seamAnswerProblem"]) assert.ok(P.has(n), "the parent has " + n);
  for (const n of ["buildFromRef", "replan", "runChild"]) assert.ok(C.has(n), "the child has " + n);
  for (const n of ["main", "planMode", "probeMode", "buildMode", "planAndAudit", "seamProbe", "finishStop"]) assert.ok(!C.has(n), "the child has " + n);
  assert.ok(!P.has("runChild"));
  // the real buildFromRef is the child's (it calls replan); the parent's is the stub (it calls workflow)
  const fn = (g, n) => g.items.find((it) => it.type === "FunctionDeclaration" && it.names.includes(n));
  assert.ok(fn(GS[1], "buildFromRef").bytes > 100000 && fn(GS[0], "buildFromRef").bytes < 3000);
  assert.ok(fn(GS[1], "buildFromRef").refs.includes("replan"));
  assert.ok(fn(GS[0], "buildFromRef").refs.includes("replan") && fn(GS[0], "buildFromRef").refs.includes("seamAdopt"));
  assert.ok(fn(GS[0], "replan").refs.includes("planAndAudit") && !fn(GS[1], "replan").refs.includes("planAndAudit"));
  // both files are under the per-file stop line (ADR-1627)
  B.DISTS.forEach((d) => assert.ok(Buffer.byteLength(DISTS[d.name]) < STOP_LINE, d.file + " is " + Buffer.byteLength(DISTS[d.name]) + " B"));
  // every region marker agrees with the reachability (the two seam stubs share a name across the regions)
  const stubs = new Set(["buildFromRef", "replan"]);
  const keep = (set) => new Set([...set].filter((n) => !stubs.has(n)));
  assert.deepEqual(markerConflicts(SOURCE, { ENGINE: keep(P), RUN: keep(C) }), []);
});
