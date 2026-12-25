#!/usr/bin/env node
// max 9.0.2 (yaadgaar #126 car 3): the loop-back site scan and the generator of docs/state-machine.md.
// It lives in tests/ (not scripts/: preflight refuses unknown files there), as stop_classes_doc.mjs does.
//
//   node --expose-internals plugins/max/tests/state_machine_doc.mjs          write docs/state-machine.md
//   node --expose-internals plugins/max/tests/state_machine_doc.mjs --check  exit 1 when the file is stale or
//                                                                             the scan finds a problem
//   node --expose-internals plugins/max/tests/state_machine_doc.mjs --scan [file]  print the scan as JSON
//
// The parser is the acorn that Node itself ships (internal/deps/acorn), as in split_graph.mjs: no npm fetch,
// no node_modules. It fails, never skips, when that module is missing.
//
// The scan reads the STATES and EDGES tables of src/build-engine.js and every edge() and enter() call, and
// it checks the loop-back rule (design risk R3: a loop-back site with no bound):
// - every `continue` whose loop is a round loop (ROUND_LOOPS) has an earlier edge() call in its own block,
//   unless it is a forward skip (FORWARD);
// - every return inside a round loop of an object literal with a findings, update or plan key has an earlier
//   edge() call in its own block;
// - in a scanned function (SCANNED, with its closures), every call of planAndAudit, buildFromRef, replan,
//   planWrong or replanWithFindings has an earlier edge() call in the block of its statement, unless its edge
//   was taken before (TAKEN);
// - a round loop whose body falls through to its next round ends with an edge() call (tail "edge");
// - every loop of a scanned function is in exactly one list, ROUND_LOOPS, INNER (inside a round loop) or PLAIN
//   (no loop-back, with a reason), with its count, so a new loop is classified before it ships;
// - every edge() names an EDGES id and every enter() a STATES name; every id and every state has a site;
// - each cap of EDGES is the value of the constant that bounds the site (CAP_CONST);
// - 9.0.6 (car 6): every FP_EDGES id is an EDGES id with a cap from a constant (more than one round); its edge()
//   sites pass a third argument (the fingerprint), and a site of no FP_EDGES id passes none.
// The doc is built from the tables, the comments above their entries (the source's comments never reach a
// dist, so no doc text ships), and the sites, in source order. It carries no line numbers and no version.

import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let acorn;
try {
  acorn = require("internal/deps/acorn/acorn/dist/acorn");
} catch (e) {
  process.stderr.write("state_machine_doc.mjs needs `node --expose-internals` and Node's bundled acorn: " + e.message + "\n");
  process.exit(2);
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const SRC = join(HERE, "..", "src", "build-engine.js");
export const DOC = join(HERE, "..", "docs", "state-machine.md");

// the loops whose rounds loop back: {fn (the nearest named function), head (the loop text before its body), tail}
// tail: "edge" (the body falls through to its next round, so it ends with an edge() call) or why no edge ends it
export const ROUND_LOOPS = [
  { fn: "testLoop", head: "for (let i = 0; i < maxTestRounds; i++)", tail: "edge" },
  { fn: "buildFromRef", head: "for (;;)", tail: "the code round after ship(): its edge was taken where shipSteps or ciStep returned the findings (push.hook, review.code, review.update, ci.fix)" },
  { fn: "shipSteps", head: "for (let i = steps.indexOf(from); i < steps.length; i++)", tail: "a forward step: push, pr, review, writeback, stats, ready, ci" },
  { fn: "ciStep", head: "for (;;)", tail: "none: the body ends with a return" },
  // 9.0.3 (car 4): drive(), the parent's buildFromRef: the builds of one run (replan no longer calls buildFromRef)
  { fn: "buildFromRef", head: "while (true)", tail: "edge" },
];
// the loops inside a round loop that are no round loop: {fn, head, why}
export const INNER = [
  { fn: "testLoop", head: "for (const p of pending)", why: "the pre-freeze hook failures of each pending writer" },
  { fn: "testLoop", head: "for (let k = 0; ; k++)", why: "one scripted retry of the test judge in place (`if (k) halt`); an in-place retry, not a round. Not retry.read (car 8): a content retry (revise with no routable finding; the second stops safety), not a null" },
  { fn: "testLoop", head: "for (const f of routed)", why: "the routed findings by criterion" },
  { fn: "buildFromRef", head: 'for (const f of x.status === "ran" ? x.findings : [])', why: "the clippy findings of one round" },
  { fn: "ciStep", head: "for (const c of cl.checks)", why: "the classified causes of the failed checks" },
];
const PLAIN_LOOPS = [
  // the loops with an await outside the scanned functions (delta review of #199): each awaits an agent, so each is
  // listed; a new one anywhere in the file is a scan problem
  { fn: "chunkRounds", head: "for (let round = 0; ; round++)", why: "a chunk-rewrite retry of a program step: only the program's bad_chunks steer a round, at most MAX_CHUNK_RETRIES (a halt), never back to a role. Not retry.read (car 8): it retries a content check (the program's bad_chunks), not a null result" },
  { fn: "callerGrep", head: "for (let b = 0; queue.length; b++)", why: "the caller-check dispatches of a symbol queue; an over-cap part is split or moves to the disk path, bounded by the symbol count and the caller read budget" },
  { fn: "callerReadParts", head: "for (let k = 0; k < pages; k++)", why: "the pages of one on-disk caller list, at most the read budget left (checked before the loop)" },
  // 9.0.11 (#118)
  { fn: "relayPaged", head: "for (let k = 1; k <= v.pages; k++)", why: "the pages of one paged path list, at most PAGES_MAX (checked before the loop) and MAX_PAGE_READS a run" },
  { fn: "buildCallerCheck", head: "for (const k of PAGED_DEFS)", why: "the five path lists of the changed_defs relay, each read once (relayPaged)" },
  { fn: "verifyPlanCommit", head: "for (let attempt = 0; attempt < 2; attempt++)", why: "one in-place retry of the read-only plan-commit check (2 attempts) on a relay problem. Not retry.read (car 8): a relay check, not a null (a null of its dispatch takes retry.read inside dispatch)" },
  { fn: "readParts", head: "for (const k of ks)", why: "the parts of a parted relay, in order; a part that fails its check is read once more or stops" },
  { fn: "replanWithFindings", head: "for (const e of map || [])", why: "the symbols of the caller map: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "replanWithFindings", head: "for (const f of findings)", why: "the symbols the findings name: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "planAndAudit", head: "for (const f of state.findings)", why: "drops the held-out notes: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "planAndAudit", head: "for (const x of relaxedReasons(prior, roundSnapshot(plan)))", why: "the relaxed reasons of this round: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "planAndAudit", head: "for (const x of rx)", why: "the relaxed warnings: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "planAndAudit", head: "for (const c of plan.criteria)", why: "the command allowlist of each criterion: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "planAndAudit", head: "for (const f of audit.routed_findings || [])", why: "the audit's findings into the memory notes: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "buildFromRef", head: "for (let i = 1; i <= MAX_CHUNK_RETRIES && got.parts.some((r, k) => !partOk(r, k, got.count)); i++)", why: "an in-place re-read of the plan-ref parts that failed their check, at most MAX_CHUNK_RETRIES times; a re-read, not a round. Not retry.read (car 8): a part check, not a null (a null part takes retry.read inside its dispatch)" },
  { fn: "buildFromRef", head: "for (let k = 0; k < got.count; k++)", why: "the parts of one re-read pass" },
  { fn: "buildFromRef", head: "for (const o of pf.repo_obligations)", why: "the sealed obligations: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "buildFromRef", head: "for (const x of [subj.main, subj.fix(1)])", why: "the two commit subjects: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "buildFromRef", head: "for (const c of v.commits_since || [])", why: "the commits since the plan: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "buildFromRef", head: "for (const c of testable)", why: "the test files of each criterion: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "buildFromRef", head: "for (const f of c.test_files)", why: "the test files of one criterion" },
  { fn: "buildFromRef", head: "for (const [g, n] of Object.entries(Object(resume.gates_seen)))", why: "the resumed gate records: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "buildFromRef", head: "for (const [k, s, n] of BODY_KEYS)", why: "the resumed body-route keys: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "fleetScan", head: "for (const c of r.commits)", why: "the scanned commits: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "fleetScan", head: "for (const q of fleetInternalPaths(c.files))", why: "the fleet-internal paths of one commit" },
  { fn: "routeFacts", head: "for (const c of r.checks)", why: "the body-fact checks: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "updRefusal", head: "for (const x of [npmTargetOf(tc)].concat([tc].concat(cmds).map(shTargetOf), [tc].concat(cmds).map(pyTargetOf)))", why: "the script targets of the test and check commands: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "updRefusal", head: "for (const x of syms)", count: 3, why: "the sealed symbols (R5 checks): a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "updRefusal", head: "for (const p of sealedPaths[x.symbol])", why: "the sealed paths of one symbol" },
  { fn: "updRefusal", head: "for (const n of Object.keys(g.occurrences))", why: "the occurrences of the base change: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "updRefusal", head: "for (const k of g.occurrences[n])", why: "the occurrences in one file" },
  { fn: "updRefusal", head: "for (const n of Object.keys(g.paths))", why: "the paths of the base change: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "updRefusal", head: "for (const p of g.paths[n])", why: "the paths of one name" },
  { fn: "orchScan", head: "for (let k = 2; orchLabels.indexOf(ol) >= 0; k++)", why: "finds a label not used yet; no agent call in the loop" },
  { fn: "writerRc", head: "for (const k of Object.keys(state.rc || {}))", why: "the runner-config keys: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "shortWriter", head: "for (const p of pending)", count: 3, why: "the pending criteria of one writer call: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "shortWriter", head: "for (const f of p.criterion.test_files)", count: 2, why: "the test files of one criterion" },
  { fn: "shortWriter", head: "for (const f of out.files)", why: "the files the writer reports" },
  { fn: "shortWriter", head: "for (const id of ids)", why: "the criterion ids of the writer's result" },
  { fn: "shortWriter", head: "for (const t of out.tests)", why: "the tests the writer reports" },
  { fn: "fullWriters", head: "for (let idx = 0; idx < results.length; idx++)", why: "the results of the parallel writers of one round, in order; each null result stops, and retryOnDrift re-asks at most once" },
  { fn: "afterWriters", head: "for (const p of pending)", count: 3, why: "the pending writers of one round: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "afterWriters", head: "for (const f of writerOut[p.criterion.id].files)", why: "the files one writer reports" },
  { fn: "afterWriters", head: "for (const x of fmt.check_notes)", why: "the format notes" },
  { fn: "afterWriters", head: "for (const f of p.criterion.test_files)", why: "the test files of one criterion" },
  { fn: "afterWriters", head: "for (const f of writerOut[cid].files)", why: "the files of one writer" },
  { fn: "afterWriters", head: "for (const k of keys)", why: "the changed hash keys: each stops or is recorded" },
  { fn: "afterWriters", head: "for (const p of uniq)", why: "the unreported paths: each stops" },
  { fn: "onPlanRefs", head: "for (const e of refs)", why: "the new plan refs into the frozen git map: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "freeze", head: "for (const c of testable)", why: "the test files of each criterion: a pass over a list: it calls no role and goes back to no earlier step" },
  { fn: "freeze", head: "for (const f of c.test_files)", why: "the test files of one criterion" },
  { fn: "freeze", head: "for (const f of refreeze.files || refreeze.only || [])", why: "the files a re-freeze may change" },
  { fn: "freeze", head: "for (const k of keys)", why: "the changed hash keys of a re-freeze: each stops or is recorded" },
];
// the continues of a round loop that go forward, never back: {fn, test (the enclosing if's test), why}
export const FORWARD = [
  { fn: "shipSteps", test: 'await tfGate("infra:tf-gate:push" + (pushes > 1 ? ":p" + pushes : ""), scanDiff)', why: "PUSH -> PR: Max pushed the IaC diff himself (ADR-1175)" },
  { fn: "shipSteps", test: "skipWb", why: "WRITEBACK -> STATS: the update-branch re-review keeps the run's write-back" },
];
// the functions whose loops and re-entries the scan checks (with every closure inside them)
export const SCANNED = ["planFindingsStop", "replanWithFindings", "planAndAudit", "buildFromRef", "replan"];
// the loops in a scanned function that are neither a round loop nor inside one: {fn, head, count, why}
export const PLAIN = PLAIN_LOOPS;
// the calls that enter a plan or a build again: anywhere in the file, each needs an earlier edge() call in the
// block of its statement, unless TAKEN lists it (so the callers of each are pinned)
export const REENTRY = ["planAndAudit", "buildFromRef", "replan", "planWrong", "replanWithFindings"];
// the re-entries whose edge was taken before: {fn, callee, arg (its first argument: a string literal, or the
// source text of an expression), count (the calls it covers, default 1), why}
export const TAKEN = [
  { fn: "buildFromRef", callee: "planWrong", arg: "pr-review", count: 2, why: "replan.judge was taken at the {plan} return of shipSteps (a resumed run's ship() too)" },
  { fn: "testJudgeReplan", callee: "planWrong", arg: "test-judge", why: "replan.judge was taken at the {plan} return of testLoop" },
  { fn: "planWrong", callee: "replan", arg: null, why: "every caller of planWrong took replan.judge (or is listed here)" },
  { fn: "replanWithFindings", callee: "planAndAudit", arg: null, why: "planFindingsStop took plan.audit or plan.secret before its only call of replanWithFindings" },
  { fn: "buildFromRef", callee: "replan", arg: "r.replan", why: "drive(), the engine's seam loop of buildFromRef: the child took replan.judge before it answered {replan}; replan returns the next build's arguments, and the loop takes replan.build before it builds them" },
  { fn: "planMode", callee: "planAndAudit", arg: null, why: "an entry: plan mode's first plan (PLAN)" },
  { fn: "planMode", callee: "buildFromRef", arg: null, why: "an entry: plan mode builds in the same run (confirm auto or default): LOAD after SEAL" },
  { fn: "buildMode", callee: "buildFromRef", arg: null, why: "an entry: build mode (LOAD)" },
  { fn: "runChild", callee: "buildFromRef", arg: null, why: "an entry: the child workflow's build (LOAD)" },
  { fn: "replan", callee: "planAndAudit", arg: null, why: "the re-plan's own plan (maxRounds 0, no audit round): the REPLAN state, entered by replan.judge" },
];
// the keys of a returned object literal that make the return a loop-back inside a round loop
const LOOP_KEYS = ["findings", "update", "plan"];
// each cap of EDGES and the constant that bounds its site; an id not listed is once per run or per entry (cap 1)
export const CAP_CONST = {
  "plan.audit": "MAX_AUDIT_ROUNDS",
  "tests.fix": "MAX_TEST_ROUNDS",
  "code.fix": "MAX_CODE_ROUNDS",
  "code.tests": "MAX_CODE_ROUNDS",
  "commit.hook": "MAX_CODE_ROUNDS",
  "push.hook": "MAX_CODE_ROUNDS",
  // 9.0.19 (#259 item 2): once per code round
  "code.suite": "MAX_CODE_ROUNDS",
  "review.code": "MAX_REVIEWS",
  "review.update": "MAX_UPDATE_REVIEWS",
  "review.body": "MAX_BODY_FIXES",
  "ci.fix": "MAX_CI_FIX",
  "retry.read": "MAX_READ_RETRIES",
};

const WRAP = "async function __fleet_workflow_body__(){\n";
const META_HEAD = "export const meta = {\n";
const META_TAIL = "\n};\n";
const LOOPS = new Set(["ForStatement", "ForOfStatement", "ForInStatement", "WhileStatement", "DoWhileStatement"]);
const FUNCS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

const isCall = (n, name) => !!n && n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === name;
const isEdgeStmt = (s) => !!s && s.type === "ExpressionStatement" && isCall(s.expression, "edge");
// an await inside n, not inside a nested function
function hasAwait(n) {
  if (!n || typeof n !== "object") return false;
  if (Array.isArray(n)) return n.some(hasAwait);
  if (n.type === "AwaitExpression" || (n.type === "ForOfStatement" && n.await)) return true;
  if (FUNCS.has(n.type)) return false;
  return Object.keys(n).some((k) => k !== "loc" && hasAwait(n[k]));
}
const lit = (n) => (n && n.type === "Literal" ? n.value : undefined);

// the comment lines that end between a and b, joined
function commentsBetween(comments, a, b) {
  return comments
    .filter((c) => c.type === "Line" && c.start >= a && c.end <= b)
    .map((c) => c.value.trim())
    .join(" ");
}

export function scan(source) {
  let body = source;
  let off = 0;
  if (source.startsWith(META_HEAD)) {
    const i = source.indexOf(META_TAIL);
    if (i < 0) throw new Error("no `};` line closes the meta block");
    body = source.slice(i + META_TAIL.length);
    off = i + META_TAIL.length;
  }
  const code = WRAP + body + "\n}\n";
  const comments = [];
  const ast = acorn.parse(code, { ecmaVersion: "latest", sourceType: "script", locations: true, onComment: comments });
  const lineOf = (n) => n.loc.start.line - 1 + (off ? source.slice(0, off).split("\n").length - 1 : 0);
  const text = (n) => code.slice(n.start, n.end);
  const problems = [];
  const top = ast.body[0].body.body;

  // ---- the tables and the constants
  const consts = {};
  let statesNode = null;
  let edgesNode = null;
  let fpNode = null;
  for (const st of top)
    if (st.type === "VariableDeclaration" && st.kind === "const")
      for (const d of st.declarations) {
        if (d.id.type !== "Identifier" || !d.init) continue;
        if (d.init.type === "Literal" && typeof d.init.value === "number") consts[d.id.name] = d.init.value;
        if (d.id.name === "STATES") statesNode = d.init;
        if (d.id.name === "EDGES") edgesNode = d.init;
        if (d.id.name === "FP_EDGES") fpNode = d.init;
      }
  const states = [];
  if (!statesNode || statesNode.type !== "ArrayExpression") problems.push("no top-level `const STATES = [...]`");
  else {
    let prev = statesNode.start;
    for (const e of statesNode.elements) {
      if (lit(e) === undefined || typeof e.value !== "string") problems.push("STATES: an entry that is no string literal");
      else states.push({ name: e.value, why: commentsBetween(comments, prev, e.start) });
      prev = e.end;
    }
  }
  const stateNames = states.map((s) => s.name);
  const edges = {};
  if (!edgesNode || edgesNode.type !== "ObjectExpression") problems.push("no top-level `const EDGES = {...}`");
  else {
    let prev = edgesNode.start;
    for (const p of edgesNode.properties) {
      const id = p.key && (p.key.type === "Literal" ? p.key.value : p.key.name);
      const v = p.value;
      const ok = v && v.type === "ArrayExpression" && v.elements.length === 3 && typeof lit(v.elements[0]) === "string" && typeof lit(v.elements[1]) === "string" && Number.isInteger(lit(v.elements[2]));
      if (!ok) problems.push("EDGES " + id + ": not [from, to, cap] literals");
      else {
        const from = v.elements[0].value.split(" ");
        const to = v.elements[1].value;
        // 9.0.8 (car 8): ["*", "*"] is an in-place edge (retry.read): any state, back to the same state; never one side only
        const same = from.length === 1 && from[0] === "*" && to === "*";
        if (!same) for (const s of from.concat([to])) if (stateNames.indexOf(s) < 0) problems.push("EDGES " + id + ": " + s + " is no STATES name");
        edges[id] = { from, to, cap: v.elements[2].value, why: commentsBetween(comments, prev, p.start) };
      }
      prev = p.end;
    }
  }
  for (const [id, c] of Object.entries(CAP_CONST)) {
    if (!edges[id]) continue;
    if (consts[c] !== edges[id].cap) problems.push("EDGES " + id + ": cap " + edges[id].cap + " is not " + c + " (" + consts[c] + ")");
  }
  for (const [id, e] of Object.entries(edges)) if (!CAP_CONST[id] && e.cap !== 1) problems.push("EDGES " + id + ": a once-only edge has cap " + e.cap + ", not 1");
  const fpIds = fpNode && fpNode.type === "ArrayExpression" ? fpNode.elements.map(lit) : [];
  if (!fpIds.length) problems.push("no top-level `const FP_EDGES = [...]` of string literals");
  for (const id of fpIds) if (typeof id !== "string" || !edges[id] || !CAP_CONST[id]) problems.push("FP_EDGES " + id + ": no EDGES id with a cap from a constant");

  // ---- the walk: the nearest named function, the loops of that function, the block siblings before a statement
  const sites = [];
  const enters = [];
  const loopsSeen = [];
  const takenSeen = [];
  const where = (n, fn) => fn + " (line " + lineOf(n) + ")";
  const roundOf = (fn, node) => ROUND_LOOPS.find((r) => r.fn === fn && r.head === text(node).slice(0, node.body.start - node.start).trim());
  const innerOf = (fn, node) => INNER.find((r) => r.fn === fn && r.head === text(node).slice(0, node.body.start - node.start).trim());
  function visit(n, ctx) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) {
      n.forEach((x) => visit(x, ctx));
      return;
    }
    if (typeof n.type !== "string") return;
    let c = ctx;
    if (FUNCS.has(n.type)) {
      const name = n.id ? n.id.name : ctx.pendingName || ctx.fn;
      c = { fn: name, top: ctx.top === "(top)" ? name : ctx.top, loops: [], prev: null, ifTest: null, pendingName: null };
      visit(n.params, c);
      visit(n.body, c);
      return;
    }
    if (n.type === "VariableDeclarator") {
      visit(n.id, ctx);
      visit(n.init, Object.assign({}, ctx, { pendingName: n.id.type === "Identifier" ? n.id.name : null }));
      return;
    }
    if (n.type === "Property" || n.type === "MethodDefinition") {
      visit(n.key, ctx);
      visit(n.value, Object.assign({}, ctx, { pendingName: n.key && (n.key.name || n.key.value) ? String(n.key.name || n.key.value) : null }));
      return;
    }
    if (LOOPS.has(n.type)) {
      const round = roundOf(ctx.fn, n);
      const inRound = ctx.loops.some((l) => l.round);
      const head = text(n).slice(0, n.body.start - n.start).trim();
      if (round) loopsSeen.push(round);
      else if (inRound && !innerOf(ctx.fn, n)) problems.push(where(n, ctx.fn) + ": the loop `" + head + "` inside a round loop is neither a round loop nor listed in INNER");
      // a loop of a scanned function, and a loop with an await anywhere in the file
      if (SCANNED.indexOf(ctx.top) >= 0 || hasAwait(n)) {
        const hits = [ROUND_LOOPS, INNER, PLAIN].map((l) => l.filter((r) => r.fn === ctx.fn && r.head === head));
        const k = hits.reduce((a, h) => a + h.length, 0);
        if (!k) problems.push(where(n, ctx.fn) + ": the loop `" + head + "` is in no list (ROUND_LOOPS, INNER, PLAIN)" + (SCANNED.indexOf(ctx.top) < 0 ? "; it awaits" : ""));
        else if (k > 1) problems.push(where(n, ctx.fn) + ": the loop `" + head + "` is in more than one list");
        else if (hits[2].length && inRound) problems.push(where(n, ctx.fn) + ": the PLAIN loop `" + head + "` is inside a round loop");
        else if (!hits[0].length) loopsSeen.push(hits[1][0] || hits[2][0]);
      }
      if (round && round.tail === "edge") {
        const b = n.body.type === "BlockStatement" ? n.body.body : [];
        const last = b[b.length - 1];
        const ok = isEdgeStmt(last) || (last && last.type === "IfStatement" && !last.alternate && (isEdgeStmt(last.consequent) || (last.consequent.type === "BlockStatement" && last.consequent.body.length === 1 && isEdgeStmt(last.consequent.body[0]))));
        if (!ok) problems.push(where(n, ctx.fn) + ": the round loop `" + head + "` falls through to its next round with no edge() call at the end of its body");
      }
      const lc = Object.assign({}, ctx, { loops: ctx.loops.concat([{ node: n, round: !!round }]), prev: null });
      for (const k of Object.keys(n)) if (k !== "type" && k !== "loc") visit(n[k], lc);
      return;
    }
    if (n.type === "BlockStatement" || n.type === "Program" || n.type === "StaticBlock") {
      n.body.forEach((s, j) => visit(s, Object.assign({}, ctx, { prev: n.body.slice(0, j) })));
      return;
    }
    if (n.type === "SwitchCase") {
      visit(n.test, ctx);
      n.consequent.forEach((s, j) => visit(s, Object.assign({}, ctx, { prev: n.consequent.slice(0, j) })));
      return;
    }
    if (n.type === "IfStatement") {
      visit(n.test, ctx);
      const ic = Object.assign({}, ctx, { prev: null, ifTest: text(n.test) });
      visit(n.consequent, ic);
      visit(n.alternate, ic);
      return;
    }
    const edged = () => !!ctx.prev && ctx.prev.some(isEdgeStmt);
    if (n.type === "ContinueStatement") {
      if (n.label) problems.push(where(n, ctx.fn) + ": a labeled continue (the scan does not follow labels)");
      const target = ctx.loops[ctx.loops.length - 1];
      if (target && target.round && !edged() && !FORWARD.some((f) => f.fn === ctx.fn && f.test === ctx.ifTest))
        problems.push(where(n, ctx.fn) + ": a continue of a round loop with no edge() call before it in its block");
    }
    if (n.type === "ReturnStatement" && n.argument) {
      const a = n.argument;
      const inRound = ctx.loops.some((l) => l.round);
      if (inRound && a.type === "ObjectExpression" && a.properties.some((p) => p.key && LOOP_KEYS.indexOf(p.key.name || p.key.value) >= 0) && !edged())
        problems.push(where(n, ctx.fn) + ": a return of {" + a.properties.map((p) => (p.key ? p.key.name || p.key.value : "...")).join(", ") + "} in a round loop with no edge() call before it in its block");
    }
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && REENTRY.indexOf(n.callee.name) >= 0 && !edged()) {
      const a0 = n.arguments[0];
      const t = TAKEN.find((x) => x.fn === ctx.fn && x.callee === n.callee.name && (x.arg === null || (a0 && (x.arg === lit(a0) || x.arg === text(a0)))));
      if (!t) problems.push(where(n, ctx.fn) + ": a call of " + n.callee.name + "() with no edge() call before it in the block of its statement");
      else takenSeen.push(t);
    }
    if (isCall(n, "edge")) {
      // the id: a string literal, or a conditional of two (planFindingsStop: plan.secret or plan.audit)
      const a0 = n.arguments[0];
      const ids = a0 && a0.type === "ConditionalExpression" ? [lit(a0.consequent), lit(a0.alternate)] : [lit(a0)];
      for (const id of ids) if (typeof id !== "string" || !edges[id]) problems.push(where(n, ctx.fn) + ": edge() names " + (typeof id === "string" ? id : "no literal id") + ", which is no EDGES id");
      if (n.arguments.length !== 2 && n.arguments.length !== 3) problems.push(where(n, ctx.fn) + ": edge() takes (id, round) or (id, round, fingerprint)");
      const fp = ids.some((id) => fpIds.indexOf(id) >= 0);
      if (fp !== (n.arguments.length === 3)) problems.push(where(n, ctx.fn) + ": edge() of " + ids.join("|") + (fp ? " passes no fingerprint (FP_EDGES)" : " passes a fingerprint, but it is no FP_EDGES id"));
      sites.push({ fn: ctx.fn, id: ids.join("|"), ids, round: n.arguments[1] ? text(n.arguments[1]) : null, fp });
    }
    if (isCall(n, "enter")) {
      const s = lit(n.arguments[0]);
      if (typeof s !== "string" || stateNames.indexOf(s) < 0) problems.push(where(n, ctx.fn) + ": enter() names " + (typeof s === "string" ? s : "no literal state") + ", which is no STATES name");
      enters.push({ fn: ctx.fn, state: s });
    }
    // an expression keeps the siblings before its statement (a call's edge() is checked against them)
    for (const k of Object.keys(n)) if (k !== "type" && k !== "loc") visit(n[k], ctx);
  }
  visit(top, { fn: "(top)", top: "(top)", loops: [], prev: null, ifTest: null, pendingName: null });

  for (const [name, list] of [["ROUND_LOOPS", ROUND_LOOPS], ["INNER", INNER], ["PLAIN", PLAIN]])
    for (const r of list) {
      const k = loopsSeen.filter((x) => x === r).length;
      if (k !== (r.count || 1)) problems.push(name + " " + r.fn + " `" + r.head + "`: found " + k + " times, not " + (r.count || 1));
    }
  for (const t of TAKEN) {
    const k = takenSeen.filter((x) => x === t).length;
    if (k !== (t.count || 1)) problems.push("TAKEN " + t.fn + " " + t.callee + ": found " + k + " calls, not " + (t.count || 1));
  }
  for (const id of Object.keys(edges)) if (!sites.some((s) => s.ids.indexOf(id) >= 0)) problems.push("EDGES " + id + ": no edge() site");
  for (const s of stateNames) if (!enters.some((e) => e.state === s)) problems.push("STATES " + s + ": no enter() site");
  return { states, edges, sites, enters, problems, fpIds };
}

// ---------------------------------------------------------------- the document

const cell = (x) => String(x).replace(/\s+/g, " ").replace(/\|/g, "\\|");
export function render(source) {
  const s = scan(source);
  if (s.problems.length) throw new Error("the state-machine scan found problems:\n" + s.problems.join("\n"));
  const fnsOf = (st) => Array.from(new Set(s.enters.filter((e) => e.state === st).map((e) => "`" + e.fn + "`"))).join(", ");
  return [
    "# The state machine of build-engine.js",
    "",
    "yaadgaar #126 (the bounded-loop engine), car 3. The engine is not a state interpreter: its existing loops",
    "are an explicit machine. `STATES` and `EDGES` are tables in `src/build-engine.js`; `enter(state)` marks",
    "where a state starts, and every loop-back site calls `edge(id, round)` before it loops back.",
    "",
    "This file is generated: run `node --expose-internals plugins/max/tests/state_machine_doc.mjs` after a",
    "change to a table or to an edge or enter site. `tests/v902_state_machine.test.mjs` fails when the file",
    "is stale, and when a loop-back site has no `edge()` call.",
    "",
    "## Guard order of edge()",
    "",
    "1. A pending safety stop: when the run's stop log holds a safety stop that a catch swallowed, `edge()`",
    "   throws it again, before any other check. No retry, repair or loop-back is evaluated (ADR-1406).",
    "2. The round cap: the site passes the round it is in, as the site counts it. A round over the cap of",
    "   the table is an internal safety stop. The site's own check stops first, with its own class and",
    "   text, so this stop never fires while the table and the site agree (a test pins each cap to its",
    "   constant).",
    "3. The progress fingerprint (car 6, 9.0.6), on the edges of `FP_EDGES` only: the site passes the",
    "   round's script facts (fpState: trees, program values, enums) and its findings (fpFindings, the",
    "   findings hash of ADR-1397). Either one equal to that value of any earlier round of the same edge",
    "   under the current plan ref is no progress: the site's own \"exhausted\" stop (same class, gate and",
    "   options), with \"no progress: round N repeats round M\" in its reason. The stop keeps the site's",
    "   own class (judgment at every build site; a plan-findings site keeps the class it passes): the",
    "   fingerprint adds no class. A repeat never takes the edge. Else the round joins the list",
    "   (`state.seen`, persisted in the `loop` record; a re-plan resets it).",
    "4. The budgets (car 7, 9.0.7): the run cap of output tokens (`RUN_BUDGET`, policy `run_budget`; `enter()`",
    "   checks it too, at every state entry but `CONFIRM`, `DONE` and `STOP`), a safety stop at gate `budget`,",
    "   only where the stop has a handle (`budgetHandle`: `resumeBlock`, the resumability test `recoverOf`",
    "   uses too: no update-branch, no unadopted re-plan ref, no dirty tree after a run-state milestone, no",
    "   changed frozen tests, no dirty tree before the freeze). Then the report-only caps: the loop-backs of the run",
    "   (`MAX_LOOPBACKS`, 12) and, for the source state's group (`GROUP`), output tokens (`GROUP_TOKENS`),",
    "   capped agents (`GROUP_AGENTS`) and the wall time (`RUN_WALL_MINUTES`, from the last checked run-state",
    "   write): a `warning:` gate line once per cap and run (the PR stats gates row counts none), never a stop.",
    "   A forward state entry checks no report-only cap.",
    "5. The edge is taken: one `edge <id> round <n>: <from> -> <to>` log line. The line is a `log()` line",
    "   only, never a `gate()` line, so the gate log and the PR stats block do not change.",
    "",
    "Car 3 adds one behaviour: a safety stop that a catch swallowed, followed by a loop-back, now stops at",
    "that `edge()` (step 1; before, the run looped back). No scenario of the suite reaches it.",
    "",
    "## The parent loop drive()",
    "",
    "Car 4 (9.0.3): `replan` no longer calls `buildFromRef`; `drive()` loops. `drive()` is the `while (true)`",
    "loop of the parent's `buildFromRef` (the seam; the name stays, so the 8.10.x seam tests run unchanged).",
    "Each round runs one child build. A plan_wrong answer runs `replan` in the parent; `replan` returns the",
    "run's result (the ask, or an auto-gate stop) or the next build's arguments, and the loop takes",
    "`replan.build` at the end of the round and builds again. The child is still called from the parent only,",
    "so `workflow()` nests one level. No behaviour change: the same agent calls, logs and results, in the same",
    "order.",
    "",
    "## States",
    "",
    "<!-- prettier-ignore -->",
    "| State | Covers | enter() in |",
    "| --- | --- | --- |",
    ...s.states.map((x) => "| `" + x.name + "` | " + cell(x.why) + " | " + fnsOf(x.name) + " |"),
    "",
    "## Loop-back edges",
    "",
    "The round cap is the bound of the site that takes the edge; `edge()` checks it again.",
    "",
    "<!-- prettier-ignore -->",
    "| Edge | From | To | Round cap | Fingerprint | Trigger and bound |",
    "| --- | --- | --- | --- | --- | --- |",
    ...Object.entries(s.edges).map(([id, e]) => "| `" + id + "` | " + (e.to === "*" ? "any" : e.from.join(", ")) + " | " + (e.to === "*" ? "the same state" : e.to) + " | " + e.cap + (CAP_CONST[id] ? " (`" + CAP_CONST[id] + "`)" : "") + " | " + (s.fpIds.indexOf(id) >= 0 ? "yes" : "no") + " | " + cell(e.why) + " |"),
    "",
    "## Edge sites",
    "",
    "Every `edge()` call, in source order, with the round the site passes.",
    "",
    "<!-- prettier-ignore -->",
    "| # | Function | Edge | Round | Fingerprint |",
    "| --- | --- | --- | --- | --- |",
    ...s.sites.map((x, i) => "| " + (i + 1) + " | `" + x.fn + "` | `" + x.id + "` | `" + cell(x.round) + "` | " + (x.fp ? "yes" : "no") + " |"),
    "",
    "## Round loops and what is not an edge",
    "",
    "The scan covers " + SCANNED.map((f) => "`" + f + "`").join(", ") + ", with every closure inside them. Every loop there,",
    "and every loop with an `await` anywhere in the file, is in exactly one list below. A `continue` of a round loop and a return inside one of an object with a",
    "`findings`, `update` or `plan` key each need an earlier `edge()` call in the same block. A call of",
    REENTRY.map((f) => "`" + f + "()`").join(", ") + " needs an earlier `edge()` call in the block of its",
    "statement, unless it is listed below.",
    "",
    "<!-- prettier-ignore -->",
    "| Round loop | In | End of the body |",
    "| --- | --- | --- |",
    ...ROUND_LOOPS.map((r) => "| `" + cell(r.head) + "` | `" + r.fn + "` | " + (r.tail === "edge" ? "an `edge()` call (the body falls through to the next round)" : cell(r.tail)) + " |"),
    "",
    "Loops inside a round loop that are not round loops:",
    "",
    ...INNER.map((r) => "- `" + r.fn + "`: `" + r.head + "`: " + r.why + "."),
    "",
    "Loops with no loop-back (PLAIN):",
    "",
    ...PLAIN.map((r) => "- `" + r.fn + "`: `" + r.head + "`" + (r.count ? " (" + r.count + " loops)" : "") + ": " + r.why + "."),
    "",
    "Continues of a round loop that go forward:",
    "",
    ...FORWARD.map((r) => "- `" + r.fn + "`, `if (" + r.test + ")`: " + r.why + "."),
    "",
    "Not `retry.read` (car 8): `orchScan` retries itself once by recursion (`return orchScan(head, ..., true)`",
    "on a program error, `again` bounds it); the second result counts, an error is a warning, never a stop.",
    "The coder-file retry (the coder ran a role file that is not the shipped one) re-asks a write step once,",
    "then stops safety. Neither is a null result of a read-only step. The scan sees no loop in either.",
    "`retry.read` itself has no loop: `readRetry()` bounds it (once per label, `MAX_READ_RETRIES` per run).",
    "",
    "Re-entries whose edge was taken before, and the entries (the callers of each re-entry are pinned with",
    "their counts; a call of `planAndAudit`, `buildFromRef`, `replan`, `planWrong` or `replanWithFindings`",
    "anywhere else in the file needs an `edge()` before it):",
    "",
    ...TAKEN.map((r) => "- `" + r.fn + "`: `" + r.callee + "(" + (r.arg === null ? "..." : /^[a-z-]+$/.test(r.arg) ? '"' + r.arg + '", ...' : r.arg) + ")`" + (r.count ? " (" + r.count + " calls)" : "") + ": " + r.why + "."),
    "",
  ].join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = process.argv.slice(2);
  if (a[0] === "--scan") {
    process.stdout.write(JSON.stringify(scan(readFileSync(a[1] || SRC, "utf8"))));
  } else {
    const source = readFileSync(SRC, "utf8");
    let out;
    try {
      out = render(source);
    } catch (e) {
      process.stderr.write(e.message + "\n");
      process.exit(1);
    }
    if (a[0] === "--check") {
      let cur = "";
      try {
        cur = readFileSync(DOC, "utf8");
      } catch {}
      if (cur !== out) {
        process.stderr.write("docs/state-machine.md is stale: run node --expose-internals plugins/max/tests/state_machine_doc.mjs\n");
        process.exit(1);
      }
    } else writeFileSync(DOC, out);
  }
}
