// max 9.0.2 (yaadgaar #126 car 3): the state machine tables (STATES, EDGES), enter() and edge(), with the round
// caps only. Every loop-back site calls edge(); docs/state-machine.md is generated from the source. No behaviour
// change: the edge lines are log() lines only (never gate(), so the gate log and the PR stats "gates" row stay),
// and each cap of EDGES is the constant the site already checks, so edge() never stops a run the site lets loop.
//
// 1. The scan (state_machine_doc.mjs, Node's bundled acorn) finds no loop-back site without edge(), and the doc
//    is the source's.
// 2. The inventory of edge sites is pinned (design risk R3: a loop-back site is missed).
// 3. Mutations: an edge() call removed from a continue, a {findings}/{plan}/{update} return, a planWrong() return
//    and a round-loop tail is each a scan problem; a new loop in a round loop, a cap off its constant and an
//    unknown edge id are too.
// 4. Order (R5, ADR-1406): a pending safety stop makes edge() throw before any other check.
// 5. A run's edge lines are in its log and never in its gate log.
//
// Run: node --test plugins/max/tests/v902_state_machine.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ARGS, HASHES, PB, SOURCE, happy, run } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOC_TOOL = join(HERE, "state_machine_doc.mjs");
const node = (args) => spawnSync(process.execPath, ["--expose-internals", DOC_TOOL].concat(args), { encoding: "utf8", maxBuffer: 256 << 20 });
function scanOf(source) {
  const d = mkdtempSync(join(tmpdir(), "c3-scan-"));
  try {
    const f = join(d, "src.js");
    writeFileSync(f, source);
    const r = node(["--scan", f]);
    assert.equal(r.status, 0, "state_machine_doc.mjs --scan (Node's bundled acorn) failed; this test never skips:\n" + r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
const SCAN = scanOf(SOURCE);
// one replacement of an exact text, which must occur once
function mutate(from, to) {
  const i = SOURCE.indexOf(from);
  assert.ok(i >= 0 && SOURCE.indexOf(from, i + 1) < 0, "the mutation text must occur once: " + from);
  return SOURCE.slice(0, i) + to + SOURCE.slice(i + from.length);
}

// ---------------------------------------------------------------- 1, 2: the scan and the doc

test("9.0.2 #126 car 3: the scan finds no loop-back site without edge(), and docs/state-machine.md is the source's", () => {
  assert.deepEqual(SCAN.problems, []);
  const r = node(["--check"]);
  assert.equal(r.status, 0, r.stderr);
});

test("9.0.2 #126 car 3: the edge sites are pinned, in source order (R3)", () => {
  assert.deepEqual(
    SCAN.sites.map((s) => s.fn + " " + s.id + " " + s.round),
    [
      // 9.0.8 (car 8): retry.read, taken in readRetry (dispatch, callRole, retryOnDrift)
      "readRetry retry.read ++l.retries",
      "planFindingsStop plan.secret|plan.audit eid ? 1 : r + 1",
      "shipSteps push.hook state.rounds.code",
      "shipSteps replan.judge 1",
      "shipSteps review.update upd.reviews",
      "shipSteps review.body state.bodyFixes",
      "shipSteps review.code reviews - (state.bodyReviews || 0)",
      "shipSteps ci.update 1",
      "ciStep ci.rewatch 1",
      "ciStep ci.fix nci",
      "ciStep ci.rerun 1",
      // 9.0.8 (car 8): repair.judgment, taken in the child's repairJ
      "repairJ repair.judgment 1",
      "testLoop tests.fix i + 1",
      "testLoop replan.judge 1",
      "testLoop tests.fix i + 1",
      "buildFromRef code.fix m",
      "buildFromRef code.fix m",
      "buildFromRef code.clippy 1",
      // 9.0.19 (#259 item 2): the red suite record's in-round coder retry
      "buildFromRef code.suite m",
      "buildFromRef replan.judge 1",
      "buildFromRef code.fix m",
      "buildFromRef code.tests m",
      // 9.0.19 (#259 item 1): the suite gate (an approve on a red suite record)
      "buildFromRef code.fix m",
      "buildFromRef code.fix m",
      "buildFromRef code.fix m",
      "buildFromRef code.fix m",
      // 9.0.15 (#255): the round-3 augmentation stop takes the edge first (its safety and budget checks)
      "buildFromRef code.aug 1",
      "buildFromRef code.aug 1",
      "buildFromRef code.fix m",
      "buildFromRef code.fix m",
      // 9.0.28 (#263): a change under the probe's reserved paths is a fix round before the probe
      "buildFromRef code.fix m",
      // 9.0.20 (#252): the real-tool probe (a plan finding re-plans, a code finding is a fix round)
      "buildFromRef replan.judge 1",
      "buildFromRef code.fix m",
      "buildFromRef commit.hook m",
      "buildFromRef replan.build ++state.loop.replans",
    ],
  );
  // every state is entered somewhere, and every edge has a site
  assert.deepEqual(SCAN.states.map((s) => s.name), ["INTAKE", "PLAN", "SEAL", "CONFIRM", "LOAD", "TESTS", "FREEZE", "CODE", "COMMIT", "PUSH", "PR", "REVIEW", "WRITEBACK", "STATS", "READY", "CI", "REPLAN", "DONE", "STOP"]);
  assert.deepEqual(Object.keys(SCAN.edges).sort(), ["ci.fix", "ci.rerun", "ci.rewatch", "ci.update", "code.aug", "code.clippy", "code.fix", "code.suite", "code.tests", "commit.hook", "plan.audit", "plan.secret", "push.hook", "repair.judgment", "replan.build", "replan.judge", "retry.read", "review.body", "review.code", "review.update", "tests.fix"]);
});

test("9.0.2 #126 car 3: each cap of EDGES is the constant its site checks; a once-only edge has cap 1", () => {
  const c = (name) => Number(new RegExp("\\nconst " + name + " = (\\d+);").exec(SOURCE)[1]);
  const E = SCAN.edges;
  assert.equal(E["plan.audit"].cap, c("MAX_AUDIT_ROUNDS"));
  assert.equal(E["tests.fix"].cap, c("MAX_TEST_ROUNDS"));
  assert.ok(c("MAX_SHORT_TEST_ROUNDS") <= E["tests.fix"].cap);
  for (const id of ["code.fix", "code.tests", "commit.hook", "push.hook"]) assert.equal(E[id].cap, c("MAX_CODE_ROUNDS"), id);
  assert.equal(E["review.code"].cap, c("MAX_REVIEWS"));
  assert.equal(E["review.update"].cap, c("MAX_UPDATE_REVIEWS"));
  assert.equal(E["review.body"].cap, c("MAX_BODY_FIXES"));
  assert.equal(E["ci.fix"].cap, c("MAX_CI_FIX"));
  for (const id of ["plan.secret", "code.aug", "code.clippy", "ci.update", "ci.rewatch", "ci.rerun", "replan.judge", "replan.build", "repair.judgment"]) assert.equal(E[id].cap, 1, id);
  // 9.0.8 (car 8)
  assert.equal(E["retry.read"].cap, c("MAX_READ_RETRIES"));
});

// ---------------------------------------------------------------- 3: mutations

const has = (s, re) => s.problems.some((p) => re.test(p));
test("9.0.2 #126 car 3: an edge() call removed from a continue site is a scan problem", () => {
  const s = scanOf(mutate('          edge("ci.rerun", 1);\n', ""));
  assert.ok(has(s, /ciStep .*a continue of a round loop with no edge\(\) call/), s.problems.join("\n"));
  // 9.0.6 (car 6): the site passes its fingerprint
  const s2 = scanOf(mutate('        edge("commit.hook", m, fpCode(h, null));\n', ""));
  assert.ok(has(s2, /buildFromRef .*a continue of a round loop with no edge\(\) call/), s2.problems.join("\n"));
});

test("9.0.2 #126 car 3: an edge() call removed from a {findings}, {plan} or {update} return is a scan problem", () => {
  const f = scanOf(mutate('        edge("ci.fix", nci, {\n          hard: [shipTree, failed.map((f) => [f.name, cause[f.name] || null]).sort()],\n          findings: null,\n          stop: (why) => halt(J_CI_R, "needs_human", "CI still red after " + (nci - 1) + " CI-fix round(s) (" + why + "): " + rep, "ci"),\n        });\n', ""));
  assert.ok(has(f, /ciStep .*a return of \{gate, findings\} in a round loop with no edge\(\) call/), f.problems.join("\n"));
  const p = scanOf(mutate('          edge("replan.judge", 1);\n          return { plan: planF', "          return { plan: planF"));
  assert.ok(has(p, /testLoop .*a return of \{plan, fp\} in a round loop/), p.problems.join("\n"));
  const u = scanOf(mutate('            edge("review.update", upd.reviews);\n', ""));
  assert.ok(has(u, /shipSteps .*a return of \{gate, update, findings\} in a round loop/), u.problems.join("\n"));
});

test("9.0.2 #126 car 3: an edge() call removed from a planWrong() or replanWithFindings() return is a scan problem", () => {
  const w = scanOf(mutate('        edge("replan.judge", 1);\n        return planWrong("code-judge"', '        return planWrong("code-judge"'));
  assert.ok(has(w, /buildFromRef .*a call of planWrong\(\) with no edge\(\) call/), w.problems.join("\n"));
  const r = scanOf(mutate('    edge(eid ? "plan.secret" : "plan.audit", eid ? 1 : r + 1, eid ? null : { at: r, hard: state.planDoc ? [sha256Hex(canonical(stripHeldOut(plan))), state.planDoc] : null, findings: fp, seen: ctx.seen, stop: (w) => end(": " + w) });\n', ""));
  assert.ok(has(r, /planFindingsStop .*a call of replanWithFindings\(\) with no edge\(\) call/), r.problems.join("\n"));
});

test("9.0.2 #126 car 3: a round loop whose body falls through with no edge() at its end is a scan problem", () => {
  const s = scanOf(mutate('      if (i + 1 < maxTestRounds) edge("tests.fix", i + 1, { at: n, hard: [last.fingerprint.tree, "revise", pending.map((p) => p.criterion.id).sort()], findings: [].concat(...pending.map((p) => p.findings)), stop: testsOut });\n', ""));
  assert.ok(has(s, /testLoop .*falls through to its next round with no edge\(\) call/), s.problems.join("\n"));
});

test("9.0.2 #126 car 3: a new loop in a round loop, a forward continue not listed, a cap off its constant and an unknown id are scan problems", () => {
  const l = scanOf(mutate("      const subject = commitsMade ? subj.fix(m) : subj.main;\n", "      for (const q of [1]) gate(q);\n      const subject = commitsMade ? subj.fix(m) : subj.main;\n"));
  assert.ok(has(l, /buildFromRef .*the loop `for \(const q of \[1\]\)` inside a round loop is neither/), l.problems.join("\n"));
  const f = scanOf(mutate("        if (skipWb) continue;\n", "        if (skipWb || !pr) continue;\n"));
  assert.ok(has(f, /shipSteps .*a continue of a round loop with no edge\(\) call/), f.problems.join("\n"));
  const c = scanOf(mutate('  "code.fix": ["CODE", "CODE", 3],', '  "code.fix": ["CODE", "CODE", 4],'));
  assert.ok(has(c, /EDGES code\.fix: cap 4 is not MAX_CODE_ROUNDS \(3\)/), c.problems.join("\n"));
  const u = scanOf(mutate('edge("ci.rerun", 1)', 'edge("ci.rerunn", 1)'));
  assert.ok(has(u, /edge\(\) names ci\.rerunn, which is no EDGES id/), u.problems.join("\n"));
  const e = scanOf(mutate('enter("FREEZE")', 'enter("FROZEN")'));
  assert.ok(has(e, /enter\(\) names FROZEN, which is no STATES name/), e.problems.join("\n"));
});

// ---------------------------------------------------------------- 4: the guard order (R5, ADR-1406)

const pick = (head, end) => {
  const i = SOURCE.indexOf(head);
  assert.ok(i >= 0, head);
  return SOURCE.slice(i, SOURCE.indexOf(end, i) + end.length);
};
class TStop extends Error {
  constructor(status, reason, from) {
    super(reason);
    Object.assign(this, { status, reason }, from || {});
  }
}
// 9.0.7 (car 7): edge() checks the budgets after the fingerprint; under every budget they change nothing here
const budgetSrc = () =>
  "const TOK = {};\nconst gate = () => {};\n" + pick("\nconst GROUP = {", "\n};\n") + pick("\nconst GROUP_TOKENS = ", ";\n") + pick("\nconst GROUP_AGENTS = ", ";\n") + pick("\nconst RUN_WALL_MINUTES = ", ";\n") +
  pick("\nconst MAX_LOOPBACKS = ", ";\n") + pick("\nconst PR_UPDATED_WHY = ", ";\n") + pick("\nfunction resumeBlock(", "\n}\n") + pick("\nconst budgetHandle = ", ";\n") + pick("\nconst RUN_BUDGET = ", ";\n") + pick("\nfunction budgetStop(", "\n}\n") + pick("\nfunction budgetWarn(", "\n}\n") + pick("\nconst O_DIRECT = ", ";\n") + pick("\nconst O_DROP = ", ";\n");
const withLoop = (state) => Object.assign(state, { loop: state.loop || { replans: 0, loopbacks: 0, tok: { plan: 0, build: 0, ship: 0 }, agents: { plan: 0, build: 0, ship: 0 }, capAt: 0, elapsed: null, warned: [] } });
function sandbox(state) {
  const calls = [];
  const halt = (...a) => {
    calls.push(["halt"].concat(a));
    throw new Error("halt: " + a[2]);
  };
  const log = (m) => calls.push(["log", m]);
  const edge = new Function("state", "Stop", "halt", "log", budgetSrc() + pick("\nconst EDGES = {", "\n};\n") + pick("\nfunction edge(", "\n}\n") + "\nreturn edge;")(withLoop(state), TStop, halt, log);
  return { edge, calls };
}

test("9.0.2 #126 car 3: a pending safety stop makes edge() throw it again before any other check (R5)", () => {
  for (const [id, n] of [["code.fix", 1], ["code.fix", 99], ["no.such.edge", 1], ["constructor", 0]]) {
    const st = { stopLog: ["judgment", "safety", "transient"], safety: { status: "needs_human", reason: "the swallowed safety stop", gate: "hash" }, at: "CODE" };
    const { edge, calls } = sandbox(st);
    assert.throws(() => edge(id, n), (e) => e instanceof TStop && e.reason === "the swallowed safety stop" && e.status === "needs_human" && e.cls === "safety" && e.gate === "hash" && e.seq === 1);
    // no cap check (halt) and no edge taken (log, state.at)
    assert.deepEqual(calls, [], id);
    assert.equal(st.at, "CODE");
  }
  // a safety entry with no record (ciWbRecord pushes one for a non-Stop error) still throws, as safety
  const st = { stopLog: ["safety"], safety: null, at: "CI" };
  const { edge, calls } = sandbox(st);
  assert.throws(() => edge("ci.fix", 1), (e) => e instanceof TStop && e.cls === "safety" && e.seq === 0 && /a safety stop is pending/.test(e.reason));
  assert.deepEqual(calls, []);
});

test("9.0.2 #126 car 3: with no pending safety stop, the round cap is checked, then the edge is taken with one log line", () => {
  const st = { stopLog: ["transient", "judgment"], safety: null, at: "CODE" };
  const { edge, calls } = sandbox(st);
  edge("code.fix", 3);
  assert.deepEqual(calls, [["log", "edge code.fix round 3: CODE -> CODE"]]);
  assert.equal(st.at, "CODE");
  edge("code.tests", 1);
  assert.equal(st.at, "TESTS");
  for (const [id, n] of [["code.fix", 4], ["code.fix", 0], ["no.such.edge", 1], ["constructor", 1], ["code.fix", undefined]]) {
    const s2 = sandbox({ stopLog: [], safety: null, at: "CODE" });
    assert.throws(() => s2.edge(id, n), /^Error: halt: internal: edge /);
    assert.equal(s2.calls.length, 1);
    assert.deepEqual(s2.calls[0].slice(0, 3), ["halt", "s", "failed"]);
  }
});

test("9.0.2 #126 car 3: stop() records the first safety stop for edge(), never a judgment or transient one", () => {
  const stopFn = pick("\nfunction stop(cls, status, reason) {", "\n}\n");
  const mk = (state) => new Function("state", "Stop", "STOP_CLASS", stopFn + "\nreturn stop;")(state, TStop, { s: "safety", m: "mechanical", t: "transient", j: "judgment" });
  const st = { stopLog: [], stopGate: "ci", safety: null };
  const stop = mk(st);
  assert.throws(() => stop("t", "needs_human", "a transient one"));
  assert.throws(() => stop({ j: ["a", "b"] }, "needs_human", "a judgment one"));
  assert.equal(st.safety, null);
  assert.throws(() => stop("s", "failed", "the first safety one"));
  st.stopGate = "hash";
  assert.throws(() => stop("x", "needs_human", "an unknown class is safety too"));
  assert.deepEqual(st.safety, { status: "failed", reason: "the first safety one", gate: "ci" });
  assert.deepEqual(st.stopLog, ["transient", "judgment", "safety", "safety"]);
});

// ---------------------------------------------------------------- 5: a run's edge lines

test("9.0.2 #126 car 3: a run's edge lines are log() lines: in its log, never in its gate log (the PR stats gates row)", async () => {
  const fix = { status: "ok", reason: "x", verdict: "fix_code", routed_findings: [{ target: "code", criterion: "AC1", finding: "x" }], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 1 } };
  const script = Object.assign(happy(), {
    "role:fleet-code-judge:r1": fix,
    "role:fleet-code-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 } },
    "role:fleet-coder:r2": { status: "ok", reason: "done", changed_paths: ["src/x.py"], frozen_tests_red_at_start: true, suite_result: { command: "pytest", exit_code: 0 } },
    "hasher:post-coder:r2": { status: "ok", fingerprint: { head: PB, tree: "K2" }, hashes: HASHES },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K2" } },
  });
  const out = await run(script, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.rounds.code, 2);
  const edges = out.logs.filter((l) => /^edge /.test(l));
  assert.deepEqual(edges, ["edge code.fix round 1: CODE -> CODE"]);
  assert.deepEqual(out.result.gate_log.filter((l) => /^edge /.test(l)), []);
});

// ---------------------------------------------------------------- review of #199: every loop and every re-entry

test("9.0.2 #126 car 3 review m3: a new function-level loop in a scanned function, with a continue and no edge, is a scan problem", () => {
  const s = scanOf(mutate("  const m0 = state.rounds.code;\n", "  const m0 = state.rounds.code;\n  while (m0 > 9) {\n    if (m0 > 10) continue;\n  }\n"));
  assert.ok(has(s, /buildFromRef .*the loop `while \(m0 > 9\)` is in no list/), s.problems.join("\n"));
  // a second copy of a listed loop is a problem too (each listed loop has its count)
  const d = scanOf(mutate("  const m0 = state.rounds.code;\n", "  const m0 = state.rounds.code;\n  for (const p of pending) gate(p);\n"));
  assert.ok(has(d, /buildFromRef .*the loop `for \(const p of pending\)` is in no list/), d.problems.join("\n"));
  // and a copy inside its own function breaks the count of a PLAIN entry
  const c = scanOf(mutate("    for (const p of uniq) if", "    for (const p of pending) gate(p);\n    for (const p of uniq) if"));
  assert.ok(has(c, /PLAIN afterWriters `for \(const p of pending\)`: found 4 times, not 3/), c.problems.join("\n"));
});

test("9.0.2 #126 car 3 review m6: a self-call of planAndAudit (and any call of buildFromRef, replan or planAndAudit) with no edge is a scan problem", () => {
  const s = scanOf(mutate('  if (ctx.baseSuffix === undefined) ctx.baseSuffix = ctx.suffix || "";\n', '  if (ctx.baseSuffix === undefined) ctx.baseSuffix = ctx.suffix || "";\n  if (ctx.again) return planAndAudit(Object.assign({}, ctx, { auditRound: 1 }));\n'));
  assert.ok(has(s, /planAndAudit .*a call of planAndAudit\(\) with no edge\(\) call/), s.problems.join("\n"));
  const b = scanOf(mutate("  const m0 = state.rounds.code;\n", "  const m0 = state.rounds.code;\n  if (m0 > 9) await buildFromRef(input, date, tiny, lay, ws, opt);\n"));
  assert.ok(has(b, /buildFromRef .*a call of buildFromRef\(\) with no edge\(\) call/), b.problems.join("\n"));
  // a listed re-entry covers its own calls only: one more is a problem
  const r = scanOf(mutate("  const m0 = state.rounds.code;\n", "  const m0 = state.rounds.code;\n  if (m0 > 9) return planWrong(\"pr-review\", [], approvedSha, shipTree);\n"));
  assert.ok(has(r, /TAKEN buildFromRef planWrong: found 3 calls, not 2/), r.problems.join("\n"));
});

// ---------------------------------------------------------------- delta review of #199: file-wide await loops and re-entries

test("9.0.2 #126 car 3 delta review: a loop with an await in a new top-level helper (outside the scanned functions) is a scan problem", () => {
  const s = scanOf(mutate("function dsnFinding(planPath, lines) {", "async function c3Retry(label) {\n  for (let t = 0; t < 2; t++) await agentT(label, {});\n}\nfunction dsnFinding(planPath, lines) {"));
  assert.ok(has(s, /c3Retry .*the loop `for \(let t = 0; t < 2; t\+\+\)` is in no list/), s.problems.join("\n"));
});

test("9.0.2 #126 car 3 delta review: a re-entry call from a new top-level helper is a scan problem (the caller set is pinned)", () => {
  const s = scanOf(mutate("function dsnFinding(planPath, lines) {", "function c3Again(ctx) {\n  return replanWithFindings(ctx, null, \"x\", [], \"x\", null, null);\n}\nfunction dsnFinding(planPath, lines) {"));
  assert.ok(has(s, /c3Again .*a call of replanWithFindings\(\) with no edge\(\) call/), s.problems.join("\n"));
  const p = scanOf(mutate("function dsnFinding(planPath, lines) {", "async function c3Ci(ctx) {\n  await planAndAudit(ctx);\n}\nfunction dsnFinding(planPath, lines) {"));
  assert.ok(has(p, /c3Ci .*a call of planAndAudit\(\) with no edge\(\) call/), p.problems.join("\n"));
});
