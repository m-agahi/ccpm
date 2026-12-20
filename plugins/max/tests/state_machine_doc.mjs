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
// - every return inside a round loop of an object literal with a findings, update or plan key, and every
//   return of a planWrong() or replanWithFindings() call, has an earlier edge() call in its own block, unless
//   its edge was taken where its value was returned (TAKEN);
// - a round loop whose body falls through to its next round ends with an edge() call (tail "edge");
// - every loop inside a round loop is listed (INNER), so a new loop is classified before it ships;
// - every edge() names an EDGES id and every enter() a STATES name; every id and every state has a site;
// - each cap of EDGES is the value of the constant that bounds the site (CAP_CONST).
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
];
// the loops inside a round loop that are no round loop: {fn, head, why}
export const INNER = [
  { fn: "testLoop", head: "for (const p of pending)", why: "the pre-freeze hook failures of each pending writer" },
  { fn: "testLoop", head: "for (let k = 0; ; k++)", why: "one scripted retry of the test judge in place (`if (k) halt`); an in-place retry, not a round" },
  { fn: "testLoop", head: "for (const f of routed)", why: "the routed findings by criterion" },
  { fn: "buildFromRef", head: 'for (const f of x.status === "ran" ? x.findings : [])', why: "the clippy findings of one round" },
  { fn: "ciStep", head: "for (const c of cl.checks)", why: "the classified causes of the failed checks" },
];
// the continues of a round loop that go forward, never back: {fn, test (the enclosing if's test), why}
export const FORWARD = [
  { fn: "shipSteps", test: 'await tfGate("infra:tf-gate:push" + (pushes > 1 ? ":p" + pushes : ""), scanDiff)', why: "PUSH -> PR: Max pushed the IaC diff himself (ADR-1175)" },
  { fn: "shipSteps", test: "skipWb", why: "WRITEBACK -> STATS: the update-branch re-review keeps the run's write-back" },
];
// the returns whose edge was taken where their value was returned: {fn, callee, arg (its first argument), why}
export const TAKEN = [
  { fn: "buildFromRef", callee: "planWrong", arg: "pr-review", why: "replan.judge was taken at the {plan} return of shipSteps" },
];
// the calls that re-plan: a return of one needs an edge
const REPLAN_CALLS = ["planWrong", "replanWithFindings"];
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
  "review.code": "MAX_REVIEWS",
  "review.update": "MAX_UPDATE_REVIEWS",
  "review.body": "MAX_BODY_FIXES",
  "ci.fix": "MAX_CI_FIX",
};

const WRAP = "async function __fleet_workflow_body__(){\n";
const META_HEAD = "export const meta = {\n";
const META_TAIL = "\n};\n";
const LOOPS = new Set(["ForStatement", "ForOfStatement", "ForInStatement", "WhileStatement", "DoWhileStatement"]);
const FUNCS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

const isCall = (n, name) => !!n && n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === name;
const isEdgeStmt = (s) => !!s && s.type === "ExpressionStatement" && isCall(s.expression, "edge");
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
  for (const st of top)
    if (st.type === "VariableDeclaration" && st.kind === "const")
      for (const d of st.declarations) {
        if (d.id.type !== "Identifier" || !d.init) continue;
        if (d.init.type === "Literal" && typeof d.init.value === "number") consts[d.id.name] = d.init.value;
        if (d.id.name === "STATES") statesNode = d.init;
        if (d.id.name === "EDGES") edgesNode = d.init;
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
        for (const s of from.concat([to])) if (stateNames.indexOf(s) < 0) problems.push("EDGES " + id + ": " + s + " is no STATES name");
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

  // ---- the walk: the nearest named function, the loops of that function, the block siblings before a statement
  const sites = [];
  const enters = [];
  const loopsSeen = [];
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
      c = { fn: name, loops: [], prev: null, ifTest: null, pendingName: null };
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
      if (a.type === "CallExpression" && a.callee.type === "Identifier" && REPLAN_CALLS.indexOf(a.callee.name) >= 0 && !edged()) {
        const t = TAKEN.find((x) => x.fn === ctx.fn && x.callee === a.callee.name && x.arg === lit(a.arguments[0]));
        if (!t) problems.push(where(n, ctx.fn) + ": a return of " + a.callee.name + "() with no edge() call before it in its block");
      }
    }
    if (isCall(n, "edge")) {
      // the id: a string literal, or a conditional of two (planFindingsStop: plan.secret or plan.audit)
      const a0 = n.arguments[0];
      const ids = a0 && a0.type === "ConditionalExpression" ? [lit(a0.consequent), lit(a0.alternate)] : [lit(a0)];
      for (const id of ids) if (typeof id !== "string" || !edges[id]) problems.push(where(n, ctx.fn) + ": edge() names " + (typeof id === "string" ? id : "no literal id") + ", which is no EDGES id");
      if (n.arguments.length !== 2) problems.push(where(n, ctx.fn) + ": edge() takes (id, round)");
      sites.push({ fn: ctx.fn, id: ids.join("|"), ids, round: n.arguments[1] ? text(n.arguments[1]) : null });
    }
    if (isCall(n, "enter")) {
      const s = lit(n.arguments[0]);
      if (typeof s !== "string" || stateNames.indexOf(s) < 0) problems.push(where(n, ctx.fn) + ": enter() names " + (typeof s === "string" ? s : "no literal state") + ", which is no STATES name");
      enters.push({ fn: ctx.fn, state: s });
    }
    for (const k of Object.keys(n)) if (k !== "type" && k !== "loc") visit(n[k], Object.assign({}, ctx, { prev: null }));
  }
  visit(top, { fn: "(top)", loops: [], prev: null, ifTest: null, pendingName: null });

  for (const r of ROUND_LOOPS) {
    const k = loopsSeen.filter((x) => x === r).length;
    if (k !== 1) problems.push("ROUND_LOOPS " + r.fn + " `" + r.head + "`: found " + k + " times, not once");
  }
  for (const id of Object.keys(edges)) if (!sites.some((s) => s.ids.indexOf(id) >= 0)) problems.push("EDGES " + id + ": no edge() site");
  for (const s of stateNames) if (!enters.some((e) => e.state === s)) problems.push("STATES " + s + ": no enter() site");
  return { states, edges, sites, enters, problems };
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
    "3. The edge is taken: one `edge <id> round <n>: <from> -> <to>` log line. The line is a `log()` line",
    "   only, never a `gate()` line, so the gate log and the PR stats block do not change.",
    "",
    "Car 3 changes no behaviour. Later cars add the progress fingerprint (car 6) and the budgets (car 7)",
    "between the round cap and the log line.",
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
    "| Edge | From | To | Round cap | Trigger and bound |",
    "| --- | --- | --- | --- | --- |",
    ...Object.entries(s.edges).map(([id, e]) => "| `" + id + "` | " + e.from.join(", ") + " | " + e.to + " | " + e.cap + (CAP_CONST[id] ? " (`" + CAP_CONST[id] + "`)" : "") + " | " + cell(e.why) + " |"),
    "",
    "## Edge sites",
    "",
    "Every `edge()` call, in source order, with the round the site passes.",
    "",
    "<!-- prettier-ignore -->",
    "| # | Function | Edge | Round |",
    "| --- | --- | --- | --- |",
    ...s.sites.map((x, i) => "| " + (i + 1) + " | `" + x.fn + "` | `" + x.id + "` | `" + cell(x.round) + "` |"),
    "",
    "## Round loops and what is not an edge",
    "",
    "The scan checks these loops. A `continue` of a round loop, a return inside one of an object with a",
    "`findings`, `update` or `plan` key, and a return of `planWrong()` or `replanWithFindings()` each need an",
    "earlier `edge()` call in the same block, unless they are listed below.",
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
    "Continues of a round loop that go forward:",
    "",
    ...FORWARD.map((r) => "- `" + r.fn + "`, `if (" + r.test + ")`: " + r.why + "."),
    "",
    "Returns whose edge was taken where their value was returned:",
    "",
    ...TAKEN.map((r) => "- `" + r.fn + "`: `return " + r.callee + '("' + r.arg + '", ...)`: ' + r.why + "."),
    "- `buildFromRef`: `return testJudgeReplan(tl)`: replan.judge was taken at the {plan} return of testLoop.",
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
