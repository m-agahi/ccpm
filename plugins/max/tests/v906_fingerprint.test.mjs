// max 9.0.6 (yaadgaar #126 car 6, design 3.1): the progress fingerprint. Every loop-back round of a FP_EDGES
// edge has two fingerprints: fpState (script facts: trees, program values, enums) and fpFindings (the findings
// hash of ADR-1397). A round whose fpState or fpFindings equals that value of ANY earlier round of the same edge
// under the current plan ref is no progress: the site's own "exhausted" stop (same class, gate and options), with
// "no progress: round N repeats round M" in the reason. A changed tree with new findings goes on; an unchanged
// tree with reworded findings stops; a repeat never extends a loop past its cap. The fingerprints ride in the
// loop record (seen), so a resumed run compares against the rounds before the resume; a re-plan resets them.
//
// Run: node --test plugins/max/tests/v906_fingerprint.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ARGS, CSHA, HASHES, PB, SOURCE, FP_K1, FP_K2, happy, run, runOne, call, inputsOf, stateJsonOf, sha256, isJsonFixed } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const pick = (head, end) => {
  const i = SOURCE.indexOf(head);
  assert.ok(i >= 0, head);
  return SOURCE.slice(i, SOURCE.indexOf(end, i) + end.length);
};
const FP_IDS = ["plan.audit", "tests.fix", "code.fix", "code.tests", "commit.hook", "push.hook", "ci.fix"];
// fpState as edge() computes it: the first 16 hex of the sha256 of the canonical [id, facts] (arrays of strings
// here, whose canonical form is their JSON)
const fpState = (id, hard) => sha256(JSON.stringify([id, hard])).slice(0, 16);

// ---------------------------------------------------------------- the codec

const codecOf = () => new Function(pick("\nfunction loopRecord(", "\n}\n") + pick("\nconst FP_COUNTER = ", ";\n") + pick("\nfunction loopProblem(", "\n}\n") + "\nreturn { loopRecord, loopProblem };")();
const SHA = "a".repeat(64);
const LIM = { audit: 2, code: 3, ci: 2 };
const BUILD_IDS = FP_IDS.slice(1);
const H = (c) => c.repeat(16);

test("9.0.6 #126 car 6: the loop record carries seen; the codec reads back what it wrote (JSON fixed point)", () => {
  const codec = codecOf();
  const seen = { "code.fix": [[1, H("1"), H("2")], [2, null, H("3")]], "push.hook": [[3, H("4"), null]], "ci.fix": [[1, H("5"), H("6")]], "tests.fix": [[2, H("7"), H("8")]] };
  const r = codec.loopRecord(SHA, { tests: 2, code: 3, ci: 1 }, 1, seen);
  assert.deepEqual(r, { v: 1, plan_ref_sha: SHA, rounds: { audit: 0, tests: 2, code: 3, ci: 1 }, reviews: 1, seen });
  assert.ok(isJsonFixed(r));
  assert.equal(codec.loopProblem(JSON.parse(JSON.stringify(r)), SHA, LIM, null, BUILD_IDS), null);
  // no seen given: {} (a re-plan ref's history, a first checkpoint)
  assert.deepEqual(codec.loopRecord(SHA, { code: 1 }, 0).seen, {});
  assert.equal(codec.loopProblem(codec.loopRecord(SHA, { code: 1 }, 0), SHA, LIM, null, []), null);
  // the plan group: plan.audit, at from round 0
  const ck = codec.loopRecord(null, { audit: 2 }, 0, { "plan.audit": [[0, H("a"), H("b")], [1, null, H("c")]] });
  assert.equal(codec.loopProblem(ck, null, { audit: 2, tests: 0, code: 0, ci: 0, reviews: 0 }, null, ["plan.audit"]), null);
});

test("9.0.6 #126 car 6: the codec refuses a malformed seen (ids, shape, hex, order, repeats, counts)", () => {
  const codec = codecOf();
  const rec = (seen, r) => codec.loopRecord(SHA, r || { tests: 3, code: 3, ci: 2 }, 0, seen);
  const bad = [
    [(({ seen, ...x }) => x)(rec({})), /not a loop record/],
    [Object.assign(rec({}), { seen: null }), /^seen null/],
    [Object.assign(rec({}), { seen: [] }), /^seen /],
    [rec({ "review.code": [[1, H("1"), null]] }), /^seen /],
    [rec({ "plan.audit": [[0, H("1"), null]] }), /^seen /],
    [rec({ constructor: [] }), /^seen /],
    [rec({ "code.fix": {} }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, H("1")]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, H("1"), null, 0]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, null, null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, "1".repeat(15), null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, "A".repeat(16), null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, null, 7]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [["1", H("1"), null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1.5, H("1"), null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[-1, H("1"), null]] }), /^seen\.code\.fix /],
    // at above its counter, not increasing
    [rec({ "code.fix": [[4, H("1"), null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[2, H("1"), null], [2, H("2"), null]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[2, H("1"), null], [1, H("2"), null]] }), /^seen\.code\.fix /],
    // a repeat never joins the list
    [rec({ "code.fix": [[1, H("1"), H("2")], [2, H("1"), H("3")]] }), /^seen\.code\.fix /],
    [rec({ "code.fix": [[1, H("1"), H("2")], [2, H("4"), H("2")]] }), /^seen\.code\.fix /],
    [rec({ "ci.fix": [[1, H("1"), null], [2, H("2"), null]] }, { tests: 0, code: 1, ci: 1 }), /^seen\.ci\.fix /],
    // the code edges share one counter: more entries than code rounds
    [rec({ "code.fix": [[1, H("1"), null], [2, H("2"), null]], "push.hook": [[3, H("3"), null], [3, null, H("4")]] }, { tests: 0, code: 3, ci: 0 }), /^seen\.push\.hook /],
    [rec({ "tests.fix": [[1, H("1"), null], [2, H("2"), null]] }, { tests: 1, code: 1, ci: 0 }), /^seen\.tests\.fix /],
  ];
  for (const [x, re] of bad) assert.match(String(codec.loopProblem(x, SHA, LIM, null, BUILD_IDS)), re, JSON.stringify(x.seen));
  // the same fingerprint in two different edges is no repeat (seen is per edge)
  assert.equal(codec.loopProblem(rec({ "code.fix": [[1, H("1"), H("2")]], "commit.hook": [[2, H("1"), H("2")]] }), SHA, LIM, null, BUILD_IDS), null);
  // a null value is never a repeat
  assert.equal(codec.loopProblem(rec({ "code.fix": [[1, null, H("2")], [2, null, H("3")]] }), SHA, LIM, null, BUILD_IDS), null);
});

// ---------------------------------------------------------------- the guard order (R5) and the compare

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
  const sha256Hex = (s) => sha256(s);
  const canonical = (v) => JSON.stringify(v);
  const src = budgetSrc() + pick("\nconst EDGES = {", "\n};\n") + pick("\nfunction findingsFp(", "\n}\n") + pick("\nconst FP_EDGES = ", ";\n") + pick("\nconst FP_COUNTER = ", ";\n") + pick("\nfunction edge(", "\n}\n");
  const edge = new Function("state", "Stop", "halt", "log", "sha256Hex", "canonical", src + "\nreturn { edge, findingsFp };")(withLoop(state), TStop, halt, log, sha256Hex, canonical);
  return Object.assign(edge, { calls });
}
// a site's stop: records the reason and throws, as halt does
const stopper = () => {
  const got = [];
  const f = (why) => {
    got.push(why);
    throw new Error("site stop: " + why);
  };
  return Object.assign(f, { got });
};

test("9.0.6 #126 car 6: FP_EDGES is the set of edges a fingerprint can end; ci.rerun and the once-only edges have none", () => {
  const sb = sandbox({ stopLog: [], seen: {} });
  assert.deepEqual(new Function(pick("\nconst FP_EDGES = ", ";\n") + "\nreturn FP_EDGES;")(), FP_IDS);
  // a fingerprint on any other edge is an internal stop
  for (const id of ["ci.rerun", "ci.rewatch", "ci.update", "code.aug", "code.clippy", "review.code", "review.update", "review.body", "replan.judge", "replan.build", "plan.secret"]) {
    const s2 = sandbox({ stopLog: [], seen: {}, at: "CI" });
    assert.throws(() => s2.edge(id, 1, { hard: ["x"], stop: stopper() }), /^Error: halt: internal: edge \S+ is not in FP_EDGES/, id);
  }
  assert.ok(sb);
});

test("9.0.6 #126 car 6: guard order: a pending safety stop, then the round cap, then the fingerprint; the site's stop is never reached before them", () => {
  // a pending safety stop: thrown again, no fingerprint compare, nothing recorded
  const st = { stopLog: ["safety"], safety: { status: "needs_human", reason: "swallowed", gate: "hash" }, seen: { "code.fix": [[1, fpState("code.fix", ["K1", "fix_code"]), null]] }, at: "CODE" };
  const a = sandbox(st);
  const s1 = stopper();
  assert.throws(() => a.edge("code.fix", 2, { hard: ["K1", "fix_code"], stop: s1 }), (e) => e instanceof TStop && e.cls === "safety" && e.reason === "swallowed");
  assert.deepEqual(s1.got, []);
  assert.equal(st.seen["code.fix"].length, 1);
  // the round cap: a round over the cap is the internal stop, before the compare (a repeat never extends a loop)
  const st2 = { stopLog: [], seen: { "code.fix": [[1, fpState("code.fix", ["K1", "fix_code"]), null]] }, at: "CODE" };
  const b = sandbox(st2);
  const s2 = stopper();
  assert.throws(() => b.edge("code.fix", 4, { hard: ["K1", "fix_code"], stop: s2 }), /^Error: halt: internal: edge code\.fix round 4 is outside its cap 3/);
  assert.deepEqual(s2.got, []);
  // then the fingerprint: a repeat calls the site's stop, takes no edge (no log line, state.at kept), joins nothing
  const s3 = stopper();
  assert.throws(() => b.edge("code.fix", 2, { hard: ["K1", "fix_code"], findings: [{ finding: "reworded" }], stop: s3 }), /^Error: site stop: /);
  assert.deepEqual(s3.got, ["no progress: round 2 repeats round 1 (the same script facts)"]);
  assert.deepEqual(b.calls, [["halt", "s", "failed", "internal: edge code.fix round 4 is outside its cap 3"]]);
  assert.equal(st2.seen["code.fix"].length, 1);
});

test("9.0.6 #126 car 6: the compare covers every earlier round (A-B-A stops), by fpState or by fpFindings; new facts and new findings go on", () => {
  const st = { stopLog: [], seen: {}, at: "CODE" };
  const e = sandbox(st);
  const F = (t) => [{ target: "code", criterion: "AC1", finding: t }];
  e.edge("code.fix", 1, { hard: ["K1", "fix_code"], findings: F("empty input passes"), stop: stopper() });
  e.edge("code.fix", 2, { hard: ["K2", "fix_code"], findings: F("x is not checked"), stop: stopper() });
  assert.deepEqual(e.calls, [["log", "edge code.fix round 1: CODE -> CODE"], ["log", "edge code.fix round 2: CODE -> CODE"]]);
  const fi = sandbox({ stopLog: [], seen: {} }).findingsFp;
  assert.deepEqual(st.seen["code.fix"], [[1, fpState("code.fix", ["K1", "fix_code"]), fi("code.fix", F("empty input passes"))], [2, fpState("code.fix", ["K2", "fix_code"]), fi("code.fix", F("x is not checked"))]]);
  // A-B-A: round 3 is back on the round 1 tree (reworded findings): it repeats round 1, not round 2
  const s = stopper();
  assert.throws(() => e.edge("code.fix", 3, { hard: ["K1", "fix_code"], findings: F("reworded"), stop: s }));
  assert.deepEqual(s.got, ["no progress: round 3 repeats round 1 (the same script facts)"]);
  // the same findings on a new tree (case and spacing aside: findingsFp of ADR-1397)
  const st2 = { stopLog: [], seen: {}, at: "CODE" };
  const e2 = sandbox(st2);
  e2.edge("code.fix", 1, { hard: ["K1", "fix_code"], findings: F("Empty  input passes"), stop: stopper() });
  const s2 = stopper();
  assert.throws(() => e2.edge("code.fix", 2, { hard: ["K2", "fix_code"], findings: F("empty input PASSES "), stop: s2 }));
  assert.deepEqual(s2.got, ["no progress: round 2 repeats round 1 (the same findings)"]);
  // no fpState (null) and no findings ([] or null) compare nothing; at: the site's own round number
  const st3 = { stopLog: [], seen: {}, at: "TESTS" };
  const e3 = sandbox(st3);
  e3.edge("tests.fix", 1, { at: 4, hard: null, findings: F("a"), stop: stopper() });
  e3.edge("tests.fix", 2, { at: 5, hard: ["T1"], findings: [], stop: stopper() });
  e3.edge("tests.fix", 2, { at: 6, hard: ["T2"], findings: null, stop: stopper() });
  assert.deepEqual(st3.seen["tests.fix"].map((x) => x[0]), [4, 5, 6]);
  assert.deepEqual(st3.seen["tests.fix"][1], [5, fpState("tests.fix", ["T1"]), null]);
  // a findingsFp value passes as it is (planFindingsStop's), and seen: a list of the site's own (the plan rounds)
  const own = [];
  const e4 = sandbox({ stopLog: [], seen: {}, at: "PLAN" });
  e4.edge("plan.audit", 1, { at: 0, hard: null, findings: H("c"), seen: own, stop: stopper() });
  const s4 = stopper();
  assert.throws(() => e4.edge("plan.audit", 2, { at: 1, hard: ["d"], findings: H("c"), seen: own, stop: s4 }));
  assert.deepEqual(s4.got, ["no progress: round 1 repeats round 0 (the same findings)"]);
  assert.deepEqual(own, [[0, null, H("c")]]);
});

// ---------------------------------------------------------------- the scan: every FP_EDGES site passes a fingerprint

const DOC_TOOL = join(HERE, "state_machine_doc.mjs");
function scanOf(source) {
  const d = mkdtempSync(join(tmpdir(), "c6-scan-"));
  try {
    const f = join(d, "src.js");
    writeFileSync(f, source);
    const r = spawnSync(process.execPath, ["--expose-internals", DOC_TOOL, "--scan", f], { encoding: "utf8", maxBuffer: 256 << 20 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
function mutate(from, to) {
  const i = SOURCE.indexOf(from);
  assert.ok(i >= 0 && SOURCE.indexOf(from, i + 1) < 0, "the mutation text must occur once: " + from);
  return SOURCE.slice(0, i) + to + SOURCE.slice(i + from.length);
}

test("9.0.6 #126 car 6: the scan: every site of a FP_EDGES edge passes a fingerprint, no other site does", () => {
  const s = scanOf(SOURCE);
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.fpIds, FP_IDS);
  for (const x of s.sites) assert.equal(x.fp, x.ids.some((id) => FP_IDS.includes(id)), x.fn + " " + x.id);
  const noFp = scanOf(mutate('edge("commit.hook", m, fpCode(h, null));', 'edge("commit.hook", m);'));
  assert.ok(noFp.problems.some((p) => /edge\(\) of commit\.hook passes no fingerprint/.test(p)), noFp.problems.join("\n"));
  const extra = scanOf(mutate('edge("ci.rerun", 1);', 'edge("ci.rerun", 1, {});'));
  assert.ok(extra.problems.some((p) => /edge\(\) of ci\.rerun passes a fingerprint, but it is no FP_EDGES id/.test(p)), extra.problems.join("\n"));
  const once = scanOf(mutate('const FP_EDGES = ["plan.audit",', 'const FP_EDGES = ["code.aug", "plan.audit",'));
  assert.ok(once.problems.some((p) => /FP_EDGES code\.aug: no EDGES id with a cap from a constant/.test(p)), once.problems.join("\n"));
});

// ---------------------------------------------------------------- scenarios, per edge

const J_BUILD_OPTS = ["finish the change by hand on branch fleet/y42-add-thing, then open the PR yourself", "run plan again with the judge findings in the task text", "drop the task"];
const fixCode = (t) => ({ status: "ok", verdict: "fix_code", routed_findings: [{ target: "code", criterion: "AC1", finding: t }] });
// code rounds 1..n: the coder's tree and the judge's answer per round
function codeRounds(trees, judges) {
  const s = happy();
  trees.forEach((t, i) => {
    const m = i + 1;
    const fp = { head: PB, tree: t };
    s["role:fleet-coder:r" + m] = { status: "ok", changed_paths: ["src/x.py"] };
    s["hasher:post-coder:r" + m] = { status: "ok", fingerprint: fp, hashes: HASHES };
    s["role:fleet-code-judge:r" + m] = judges[i];
    s["hasher:fp-post:code-judge:r" + m] = { status: "ok", fingerprint: fp };
  });
  return s;
}

test("9.0.6 #126 car 6 code.fix: an unchanged tree with reworded findings stops at round 2: the code rounds' stop, no progress", async () => {
  const s = codeRounds(["K1", "K1", "K3"], [fixCode("empty input passes"), fixCode("an empty input is accepted"), fixCode("z")]);
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, "code rounds exhausted (no progress: round 2 repeats round 1 (the same script facts)) without code-judge approval");
  // the same stop as the spent rounds: class, gate and options
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "rounds");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.ok(!out.labels.includes("role:fleet-coder:r3"), out.labels.join(", "));
  assert.equal(out.result.rounds.code, 2);
  // the edge of round 1 is taken, the repeat of round 2 is not
  assert.deepEqual(out.logs.filter((l) => /^edge code\.fix /.test(l)), ["edge code.fix round 1: CODE -> CODE"]);
});

test("9.0.6 #126 car 6 code.fix: a changed tree with the same findings (case and spacing aside) stops; a changed tree with new findings goes on to the cap", async () => {
  const same = await run(codeRounds(["K1", "K2", "K3"], [fixCode("Empty input passes"), fixCode("empty  input passes "), fixCode("z")]), ARGS);
  assert.equal(same.result.reason, "code rounds exhausted (no progress: round 2 repeats round 1 (the same findings)) without code-judge approval");
  assert.equal(same.result.stop_gate, "rounds");
  assert.ok(!same.labels.includes("role:fleet-coder:r3"));
  const on = await run(codeRounds(["K1", "K2", "K3"], [fixCode("a"), fixCode("b"), fixCode("c")]), ARGS);
  assert.equal(on.result.reason, "code rounds exhausted (3) without code-judge approval");
  assert.equal(on.result.rounds.code, 3);
  assert.deepEqual(on.logs.filter((l) => /^edge code\.fix /.test(l)), ["edge code.fix round 1: CODE -> CODE", "edge code.fix round 2: CODE -> CODE", "edge code.fix round 3: CODE -> CODE"]);
});

test("9.0.6 #126 car 6 code.fix: A-B-A: round 3 back on round 1's tree stops (every earlier round, not only the last)", async () => {
  const out = await run(codeRounds(["K1", "K2", "K1"], [fixCode("a"), fixCode("b"), fixCode("c")]), ARGS);
  assert.equal(out.result.reason, "code rounds exhausted (no progress: round 3 repeats round 1 (the same script facts)) without code-judge approval");
  assert.equal(out.result.rounds.code, 3);
});

test("9.0.6 #126 car 6 tests.fix: an unchanged tree with reworded test-judge findings stops at round 2: the test rounds' stop (9.0.20: a changed tree too, round 2 is the last)", async () => {
  const revise = (t) => ({ status: "ok", verdict: "revise", routed_findings: [{ target: "tests", criterion: "AC1", finding: t }] });
  const rounds = (trees) => {
    const s = happy();
    trees.forEach((t, i) => {
      const n = i + 1;
      s["role:fleet-test-judge:r" + n] = revise("weak assertion " + "!".repeat(n));
      s["hasher:post-writers:r" + n] = { status: "ok", fingerprint: { head: PB, tree: t } };
      s["hasher:fp-post:test-judge:r" + n] = { status: "ok", fingerprint: { head: PB, tree: t } };
      s["role:fleet-test-writer:AC1:r" + n] = { status: "ok", criterion_id: "AC1" };
    });
    return s;
  };
  // 9.0.20 (#252): MAX_TEST_ROUNDS is 2, so round 2 is the last round: the rounds stop comes there, at the same
  // round the no-progress stop came before, for an unchanged and a changed tree alike (the same class, gate, options)
  const out = await run(rounds(["T1", "T1", "T3"]), ARGS);
  assert.equal(out.result.reason, "test rounds exhausted (2) without test-judge approval");
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "rounds");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.equal(out.result.rounds.tests, 2);
  const on = await run(rounds(["T1", "T2", "T3"]), ARGS);
  assert.equal(on.result.reason, "test rounds exhausted (2) without test-judge approval");
  assert.equal(on.result.rounds.tests, 2);
});

test("9.0.6 #126 car 6 commit.hook: a commit hook that rejects the same tree twice stops at round 2 (the hook output is no fingerprint)", async () => {
  const s = happy();
  for (const m of [1, 2, 3]) {
    const fp = { head: PB, tree: m === 3 ? "K3" : "K1" };
    s["role:fleet-coder:r" + m] = { status: "ok", changed_paths: ["src/x.py"] };
    s["hasher:post-coder:r" + m] = { status: "ok", fingerprint: fp, hashes: HASHES };
    s["role:fleet-code-judge:r" + m] = { status: "ok", verdict: "approve", routed_findings: [] };
    s["hasher:fp-post:code-judge:r" + m] = { status: "ok", fingerprint: fp };
    s["infra:commit:r" + m] = (prompt) => {
      const code = inputsOf(prompt).code_tree;
      return { status: "ok", reason: "hook failed", commit_result: "hook_rejected", staged_tree: code, worktree_tree: code, hook_tail: "pytest: " + m + " failed" };
    };
  }
  const out = await run(s, ARGS);
  assert.equal(out.result.reason, "code rounds exhausted (no progress: round 2 repeats round 1 (the same script facts)) without code-judge approval; last round rejected by the commit hook gate");
  assert.equal(out.result.stop_gate, "rounds");
  assert.ok(!out.labels.includes("role:fleet-coder:r3"));
});

test("9.0.6 #126 car 6 push.hook: a pre-push hook that rejects the same pushed tree twice stops at round 2; another tree goes on", async () => {
  const pushes = (trees) => {
    const s = happy();
    trees.forEach((t, i) => {
      const m = i + 1;
      const fp = { head: m === 1 ? PB : CSHA(m - 1), tree: t };
      s["role:fleet-coder:r" + m] = { status: "ok", changed_paths: ["src/x.py"] };
      s["hasher:post-coder:r" + m] = { status: "ok", fingerprint: fp, hashes: HASHES };
      s["role:fleet-code-judge:r" + m] = { status: "ok", verdict: "approve", routed_findings: [] };
      s["hasher:fp-post:code-judge:r" + m] = { status: "ok", fingerprint: fp };
      s["infra:push" + (m > 1 ? ":p" + m : "")] = { status: "ok", reason: "hook", push_result: "hook_rejected", exit_code: 1, hook_tail: "nope" };
    });
    return s;
  };
  const out = await run(pushes(["K1", "K1", "K3"]), ARGS);
  assert.equal(out.result.reason, "code rounds exhausted (no progress: round 2 repeats round 1 (the same script facts)) without code-judge approval; last round rejected by the push hook gate");
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "rounds");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.ok(!out.labels.includes("role:fleet-coder:r3"));
  // the same hook output on new trees is progress (a hook's tail is no fingerprint): the cap stops as before
  const on = await run(pushes(["K1", "K2", "K3"]), ARGS);
  assert.match(on.result.reason, /^code rounds exhausted \(3\) without code-judge approval; last round rejected by the push hook gate$/);
});

// CI: a red watch whose failure the classifier blames on the diff, and one more code round per CI-fix round
const watchRed = (p) => {
  const a = inputsOf(p).args;
  return { status: "ok", reason: "w", state: "red", checks: [{ name: "test", state: "FAILURE", bucket: "fail", url: "https://github.com/o/r/actions/runs/77/job/88" }], failed: [{ name: "test", url: "https://github.com/o/r/actions/runs/77/job/88", run_id: "77", excerpt: "FAILED tests/test_a.py::test_x", verified: true }], required: true, head: a[3], elapsed_s: 60, error: null, args: a };
};
const byDiff = { status: "ok", reason: "c", checks: [{ name: "test", cause: "diff" }] };
function ciFix(s, k, tree) {
  return Object.assign(s, {
    ["role:fleet-coder:r" + k]: { status: "ok", changed_paths: ["src/x.py"] },
    ["hasher:post-coder:r" + k]: { status: "ok", fingerprint: { head: CSHA(k - 1), tree }, hashes: HASHES },
    ["role:fleet-code-judge:r" + k]: { status: "ok", verdict: "approve", routed_findings: [] },
    ["hasher:fp-post:code-judge:r" + k]: { status: "ok", fingerprint: { head: CSHA(k - 1), tree } },
    ["infra:push:p" + k]: (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha }),
    ["role:fleet-pr-opener:p" + k]: { status: "ok", reason: "updated", pr_url: "https://github.com/o/r/pull/7", pr_number: 7, created: false, template_used: null, gates_not_run_stated: true, title: "feat(thing): add thing" },
    ["infra:review-paths:v" + k]: { status: "ok", reason: "listed", changed_paths: ["src/x.py"] },
    ["hasher:pre-review:v" + k]: { status: "ok", fingerprint: { head: CSHA(k), tree } },
    ["role:pr-review:v" + k]: { status: "ok", reason: "clean", verdict: "approve", findings: [], touches_gate: false, checked: [] },
    ["hasher:fp-post:pr-review:v" + k]: { status: "ok", fingerprint: { head: CSHA(k), tree } },
    ["infra:review-cleanup:v" + k]: { status: "ok", reason: "clean" },
  });
}

test("9.0.6 #126 car 6 ci.fix: CI red on the same tree after a CI-fix round stops at round 2: the CI stop, with the rounds actually run", async () => {
  // the CI-fix round's coder leaves the approved tree K1 as it was
  const s = ciFix(happy(), 2, "K1");
  for (const w of [1, 2]) {
    s["infra:ci-watch:w" + w] = watchRed;
    s["role:fleet-ci-classifier:w" + w] = byDiff;
  }
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.match(out.result.reason, /^CI still red after 1 CI-fix round\(s\) \(no progress: round 2 repeats round 1 \(the same script facts\)\): test \(diff, /);
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "ci");
  assert.equal(out.result.ci.fix_rounds, 1);
  assert.ok(!out.labels.includes("role:fleet-coder:r3"));
  assert.deepEqual(out.logs.filter((l) => /^edge ci\.fix /.test(l)), ["edge ci.fix round 1: CI -> CODE"]);
  // the same failing log on a new tree: progress (a CI log tail is no fingerprint); the CI-fix cap stops as before
  const t = ciFix(ciFix(happy(), 2, "K2"), 3, "K3");
  for (const w of [1, 2, 3]) {
    t["infra:ci-watch:w" + w] = watchRed;
    t["role:fleet-ci-classifier:w" + w] = byDiff;
  }
  const on = await run(t, ARGS);
  assert.match(on.result.reason, /^CI still red after 2 CI-fix rounds: test \(diff, /);
  assert.equal(on.result.ci.fix_rounds, 2);
});

test("9.0.6 #126 car 6 plan.audit: the same draft with reworded audit findings stops at round 1 (plan_sha256 fact); the old same-findings stop stays", async () => {
  const refuse = (f) => ({ status: "ok", reason: "defect", verdict: "plan_defect", routed_findings: [{ target: "plan", criterion: "AC1", finding: f }] });
  const s = happy();
  s["role:plan-audit"] = refuse("the example of AC1 is lost");
  s["role:plan-audit:audit-fix"] = refuse("AC1 lost its example");
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.match(out.result.reason, /^plan-audit verdict plan_defect: no progress: round 1 repeats round 0 \(the same script facts\): AC1: AC1 lost its example \(after 1 re-plan round\)/);
  assert.equal(out.result.stop_gate, "audit");
  assert.equal(out.result.stop_class, "judgment");
  assert.ok(!out.labels.includes("role:scope-and-plan:audit-fix-2"), out.labels.join(", "));
  // a new draft with new findings goes on to the next round
  const t = happy();
  t["role:plan-audit"] = refuse("the example of AC1 is lost");
  t["role:scope-and-plan:audit-fix"] = Object.assign({}, t["role:scope-and-plan"], { plan_diff: ["new plan", "AC1 keeps its example"] });
  t["role:plan-audit:audit-fix"] = { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] };
  const ok = await runOne(t, ARGS);
  assert.equal(ok.result.status, "awaiting_confirmation", ok.result.reason);
  // the identical findings: the 8.5.5 stop and its text, unchanged
  const u = happy();
  u["role:plan-audit"] = refuse("same");
  u["role:plan-audit:audit-fix"] = refuse("same");
  u["role:scope-and-plan:audit-fix"] = Object.assign({}, u["role:scope-and-plan"], { plan_diff: ["new plan", "x"] });
  const o3 = await runOne(u, ARGS);
  assert.match(o3.result.reason, /^plan-audit verdict plan_defect: no progress \(round 1 repeats round 0\): AC1: same/);
});

// ---------------------------------------------------------------- persisted: resume and re-plan

function recording(s, states) {
  for (const label of ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1"])
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      states[st.last_gate] = st;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    };
  return s;
}
const FREEZE_KEY = "fleetref:refs/fleet/y42/freeze";
function rerun(s, st) {
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git[FREEZE_KEY] = "T1";
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: h };
  return s;
}
// a build that stops at its first push (network): the committed run-state, code round 1
async function committedState() {
  const states = {};
  const s = recording(happy(), states);
  s["infra:push"] = { status: "failed", reason: "ssh: permission denied (publickey)" };
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  assert.equal((await runOne(s, bargs)).result.status, "failed");
  assert.ok(states.committed, "committed run-state");
  return { s, st: states.committed, bargs };
}

test("9.0.6 #126 car 6 resume: the run-state carries this ref's seen; a resumed run compares against the rounds before the resume", async () => {
  // a build with one fix_code round before its commit: seen holds code.fix round 1
  const states = {};
  const s = recording(codeRounds(["K1", "K2"], [fixCode("a"), { status: "ok", verdict: "approve", routed_findings: [] }]), states);
  s["infra:state:committed:r2"] = s["infra:state:committed:r1"];
  s["infra:push"] = { status: "failed", reason: "ssh: permission denied (publickey)" };
  const plan = await runOne(s, ARGS);
  await runOne(s, { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" });
  const seen = states.committed.loop.seen;
  assert.deepEqual(Object.keys(seen), ["code.fix"]);
  assert.deepEqual(seen["code.fix"], [[1, fpState("code.fix", ["K1", "fix_code"]), sha256(JSON.stringify([JSON.stringify(["code.fix", "ac1", "a"])])).slice(0, 16)]]);
  // resumed at committed (code round 2): the push hook rejects the approved tree; a pre-resume push.hook round on that
  // tree (a hand-made seen: code round 1 pushed K2 too) makes this round a repeat
  const { s: r, st, bargs } = await committedState();
  st.loop.rounds.code = 2;
  st.loop.seen = { "push.hook": [[1, fpState("push.hook", [st.code_tree]), null]] };
  rerun(r, st);
  r["infra:push"] = { status: "ok", reason: "hook", push_result: "hook_rejected", exit_code: 1, hook_tail: "nope" };
  const out = await runOne(r, bargs);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, "code rounds exhausted (no progress: round 2 repeats round 1 (the same script facts)) without code-judge approval; last round rejected by the push hook gate");
  assert.equal(out.result.stop_gate, "rounds");
  assert.ok(!out.labels.some((l) => /^role:fleet-coder/.test(l)), out.labels.join(", "));
  // with no pre-resume round, the same resume takes push.hook and starts the coder
  const { s: r2, st: st2, bargs: b2 } = await committedState();
  rerun(r2, st2);
  r2["infra:push"] = { status: "ok", reason: "hook", push_result: "hook_rejected", exit_code: 1, hook_tail: "nope" };
  const o2 = await runOne(r2, b2);
  assert.ok(o2.logs.includes("edge push.hook round 1: PUSH -> CODE"), o2.logs.filter((l) => /^edge /.test(l)).join("\n"));
  assert.ok(o2.labels.includes("role:fleet-coder:r2"), o2.labels.join(", "));
});

test("9.0.6 #126 car 6 resume: a malformed seen in the run-state is a run-state mismatch (safety, gate resume)", async () => {
  const { s, st, bargs } = await committedState();
  const fs = fpState("push.hook", ["K9"]);
  const cases = [
    ["a non-object seen", (l) => (l.seen = []), /^seen \[\]/],
    ["a plan edge in a build record", (l) => (l.seen = { "plan.audit": [[0, fs, null]] }), /^seen /],
    ["a once-only edge", (l) => (l.seen = { "ci.rerun": [[1, fs, null]] }), /^seen /],
    ["a round above its counter", (l) => (l.seen = { "push.hook": [[2, fs, null]] }), /^seen\.push\.hook /],
    ["a repeat inside the list", (l) => ((l.rounds.code = 2), (l.seen = { "code.fix": [[1, fs, null], [2, fs, null]] })), /^seen\.code\.fix /],
    ["no value", (l) => (l.seen = { "code.fix": [[1, null, null]] }), /^seen\.code\.fix /],
  ];
  for (const [why, mut, re] of cases) {
    const x = JSON.parse(JSON.stringify(st));
    mut(x.loop);
    rerun(s, x);
    const out = await runOne(s, bargs);
    assert.equal(out.result.status, "needs_human", why + ": " + out.result.reason);
    assert.equal(out.result.stop_class, "safety", why);
    assert.equal(out.result.stop_gate, "resume", why);
    const m = /run-state mismatch: loop (.*) \(refs\/fleet\/y42\/state\)/.exec(out.result.reason);
    assert.ok(m, why + ": " + out.result.reason);
    assert.match(m[1], re, why);
  }
});

test("9.0.6 #126 car 6 checkpoint: the plan checkpoint carries the plan.audit fingerprints of its rounds", async () => {
  const s = happy();
  s["role:plan-audit"] = { status: "ok", reason: "defect", verdict: "plan_defect", routed_findings: [{ target: "plan", criterion: "AC1", finding: "r0" }] };
  s["role:scope-and-plan:audit-fix"] = Object.assign({}, s["role:scope-and-plan"], { plan_diff: ["new plan", "r1"] });
  s["role:plan-audit:audit-fix"] = { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] };
  s["infra:stage-plan"] = { status: "failed", reason: "disk full", plan_sha256: "d".repeat(64) };
  s["infra:stage-plan:audit-fix"] = s["infra:stage-plan"];
  await runOne(s, ARGS);
  const { PARK_WRITES, NONCE } = await import("./harness.mjs");
  const c = JSON.parse(JSON.parse(PARK_WRITES.get(NONCE)).ckpt);
  assert.equal(c.round, 1);
  assert.deepEqual(Object.keys(c.loop.seen), ["plan.audit"]);
  const l = c.loop.seen["plan.audit"];
  assert.equal(l.length, 1);
  assert.equal(l[0][0], 0);
  assert.match(l[0][1], /^[0-9a-f]{16}$/);
  assert.match(l[0][2], /^[0-9a-f]{16}$/);
});

test("9.0.6 #126 car 6 re-plan: a new plan ref resets seen: the re-planned build's round 1 is not compared with the superseded build's", async () => {
  const PSHA = (await import("./harness.mjs")).PSHA;
  const { commitStub } = await import("./harness.mjs");
  const CODE_PLAN = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC1", finding: "AC1 is wrong -- Proposed plan change: fix AC1" }], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 1 }, gates_not_run: [], obligations_check: [] };
  const INTENT_OK = { status: "ok", reason: "matches the task", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "add a thing" } };
  const s = happy();
  Object.assign(s, {
    "hasher:pre-intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge": INTENT_OK,
    "hasher:fp-post:intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "infra:precommit-ids": { status: "ok", reason: "read", present: true, ids: ["prettier", "check-json"], parser: "yaml" },
    "infra:replan-worktree": (p) => ({ status: "ok", reason: "ok", head: inputsOf(p).plan_commit }),
    "role:scope-and-plan:replan": Object.assign({}, s["role:scope-and-plan"], { tldr: "re-planned" }),
    "role:plan-audit:replan": { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] },
    "infra:stage-plan:replan": { status: "ok", reason: "staged", plan_sha256: PSHA },
    "infra:commit-plan:replan": [commitStub(s.__store, "0123456789ab", PSHA), commitStub(s.__store, "0123456789cd", PSHA)],
    "infra:replan-reset": (p) => ({ status: "ok", reason: "reset", head: PB, superseded_head: inputsOf(p).expected_head }),
    "hasher:pre-intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "hasher:fp-post:intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:replan": INTENT_OK,
    // the first build: round 1 fix_code on K1, round 2 plan_wrong; the re-planned build: round 1 the same fix_code on
    // the same tree K1 (a repeat only if seen were kept), round 2 approves
    "role:fleet-code-judge:r1": [fixCode("a"), fixCode("a")],
    "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
    "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: HASHES },
    "role:fleet-code-judge:r2": [CODE_PLAN, { status: "ok", verdict: "approve", routed_findings: [] }],
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
  });
  const out = await runOne(s, { ...ARGS, unattended: true });
  // the re-planned build takes code.fix round 1 again and runs its round 2 (two builds in one run then reach the agent
  // cap at the review: the plan and both builds share the 100 agents until car 7)
  assert.deepEqual(out.logs.filter((l) => /^edge (code\.fix|replan\.)/.test(l)), ["edge code.fix round 1: CODE -> CODE", "edge replan.judge round 1: CODE -> REPLAN", "edge replan.build round 1: REPLAN -> LOAD", "edge code.fix round 1: CODE -> CODE"]);
  assert.equal(out.labels.filter((l) => l === "role:fleet-code-judge:r2").length, 2, out.labels.join(", "));
  assert.doesNotMatch(String(out.result.reason), /no progress/);
  assert.equal(out.result.rounds.code, 2);
});
