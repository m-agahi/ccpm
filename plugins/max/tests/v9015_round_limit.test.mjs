// max 9.0.15 (yaadgaar #255 with #253): the last code round.
// - #255: a test loop-back (fix_tests, the clippy round, the augmentation round) in the last code round runs no
//   test judge, test writer or freeze: the run stops at once with the code rounds' stop it gives after the
//   loop-back (same reason, class, gate and options).
// - #253: a fix_tests verdict of the last code round that routes no code finding (no test conflict) runs its test
//   loop and freeze, then one test-only pass of that round (labels r<m>t): the coder is told to change no file, the
//   gates and the code judge run as in any round. The pass changes no file and starts green, else the rounds are
//   spent; any loop-back of the pass is the rounds' stop. One pass per run; the round counter stays at its cap.
// - edge(): one code-counter entry per code round (loopProblem's rule): a second code loop-back in a round is the
//   site's own stop, the rounds spent.
//
// Run: node --test plugins/max/tests/v9015_round_limit.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, HASHES, PB, SOURCE, happy, run, inputsOf, call, noUnscripted, sha256 } from "./harness.mjs";

const J_BUILD_OPTS = ["finish the change by hand on branch fleet/y42-add-thing, then open the PR yourself", "run plan again with the judge findings in the task text", "drop the task"];
const TF = { target: "tests", criterion: "AC1", finding: "AC7 path key with a channel is not tested" };
const CF = { target: "code", criterion: "AC2", finding: "dead branch" };
const fixCode = (t) => ({ status: "ok", verdict: "fix_code", routed_findings: [{ target: "code", criterion: "AC1", finding: t }] });
const FP = (t) => ({ head: PB, tree: t });

// code rounds 1 and 2 fix_code (new trees, new findings), round 3 the given judge answer on tree K3
function lastRound(judge3, more) {
  const s = happy();
  const judges = [fixCode("a"), fixCode("b"), judge3];
  [1, 2, 3].forEach((m) => {
    s["role:fleet-coder:r" + m] = { status: "ok", changed_paths: ["src/x.py"], frozen_tests_red_at_start: m === 1, suite_result: { command: "pytest", exit_code: 0 } };
    s["hasher:post-coder:r" + m] = { status: "ok", fingerprint: FP("K" + m), hashes: HASHES };
    s["role:fleet-code-judge:r" + m] = judges[m - 1];
    s["hasher:fp-post:code-judge:r" + m] = { status: "ok", fingerprint: FP("K" + m) };
  });
  // the pass commits with round 3's commit stub (it tracks the review's worktree state)
  s["infra:commit:r3t"] = s["infra:commit:r3"];
  return Object.assign(s, more || {});
}
// the fix_tests loop-back of round 3: the test judge first (revise), the writer, the judge approves, freeze f2 at M3
const LOOP = {
  "role:fleet-test-judge:r2": { status: "ok", verdict: "revise", routed_findings: [TF] },
  "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP("K3") },
  "role:fleet-test-writer:AC1:r3": { status: "ok", criterion_id: "AC1" },
  "hasher:post-writers:r3": { status: "ok", fingerprint: FP("M3"), changed: ["tests/test_a.py"], hashes: HASHES },
  "role:fleet-test-judge:r3": { status: "ok", verdict: "approve", routed_findings: [] },
  "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP("M3") },
  "hasher:freeze:f2": { status: "ok", fingerprint: FP("M3"), hashes: HASHES },
};
// the test-only pass of round 3 (r3t): the coder changes nothing and starts green; the judge approves
const PASS = {
  "role:fleet-coder:r3t": { status: "ok", changed_paths: [], frozen_tests_red_at_start: false, suite_result: { command: "pytest", exit_code: 0 } },
  "hasher:post-coder:r3t": { status: "ok", fingerprint: FP("M3"), hashes: HASHES },
  "role:fleet-code-judge:r3t": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], suite_result: { command: "pytest", exit_code: 0 } },
  "hasher:fp-post:code-judge:r3t": { status: "ok", fingerprint: FP("M3") },
  "role:fleet-held-out-runner:r3t": { status: "ok", reason: "no store", store: "missing", store_digest: null, results: null },
};
const fixTests = (...f) => ({ status: "ok", verdict: "fix_tests", routed_findings: f });
const isTestWork = (l) => /^role:fleet-test-(judge|writer)[:]/.test(l) && !/:r1$/.test(l) || /^hasher:freeze:f[2-9]/.test(l) || /^infra:freeze-ref:f[2-9]/.test(l);
function roundsStop(out, tail) {
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, "code rounds exhausted (3) without code-judge approval" + (tail || ""));
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "rounds");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.equal(out.result.rounds.code, 3);
}

// ---------------------------------------------------------------- #255

test("9.0.15 #255: a fix_tests with a code finding in the last code round stops at once: no test judge, writer or freeze; today's stop", async () => {
  const out = await run(lastRound(fixTests(TF, CF), LOOP), ARGS);
  roundsStop(out);
  const after = out.labels.slice(out.labels.indexOf("role:fleet-code-judge:r3") + 1);
  assert.deepEqual(after.filter(isTestWork), [], after.join(", "));
  assert.ok(!out.labels.some((l) => /:r3t$/.test(l)), out.labels.join(", "));
  // the loop-back's fingerprint edge is still checked (a no-progress stop still wins)
  assert.ok(out.logs.some((l) => /^edge code\.tests round 3: /.test(l)), out.logs.join("\n"));
});

test("9.0.15 #255: a fix_tests in round 1 still runs its test loop-back (only the last round stops)", async () => {
  const s = happy({ script: Object.assign({}, { "role:fleet-code-judge:r1": fixTests(TF, CF) }, {
    "role:fleet-test-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP("K1") },
    "hasher:freeze:f2": { status: "ok", fingerprint: FP("K1"), hashes: HASHES },
    "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
    "hasher:post-coder:r2": { status: "ok", fingerprint: FP("K2"), hashes: HASHES },
    "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP("K2") },
  }) });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.labels.includes("role:fleet-test-judge:r2"));
  assert.ok(out.labels.includes("hasher:freeze:f2"));
});

test("9.0.15 #255: the source guards the clippy and augmentation loop-backs of the last code round", () => {
  const loop = SOURCE.slice(SOURCE.indexOf("  const codeOut = (why) =>"), SOURCE.indexOf("  return finishOk(frozenResume"));
  // after the clippy edge (a budget stop there still wins), before its writers
  const clip = loop.slice(loop.indexOf('edge("code.clippy", 1);'), loop.indexOf("clipRound = {"));
  assert.match(clip, /if \(m >= MAX_CODE_ROUNDS\) codeOut\(""\);/);
  // after the augmentation's own checks (site, owner, file name), before its writer
  const aug = loop.slice(loop.indexOf("if (frozenFiles.includes(files[0]))"), loop.indexOf("aug = { c: "));
  assert.match(aug, /if \(m >= MAX_CODE_ROUNDS\) \{\s*lastRoundGate = "mutation";\s*edge\("code\.aug", 1\);\s*codeOut\(""\);/);
});

// ---------------------------------------------------------------- #253

test("9.0.15 #253: a test-only fix_tests in the last code round runs its loop-back, then one test-only pass; its approve commits and the run goes on", async () => {
  const out = await run(lastRound(fixTests(TF), Object.assign({}, LOOP, PASS)), ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.rounds.code, 3);
  for (const l of ["role:fleet-test-judge:r3", "hasher:freeze:f2", "role:fleet-coder:r3t", "role:fleet-code-judge:r3t", "infra:commit:r3t"]) assert.ok(out.labels.includes(l), l + ": " + out.labels.join(", "));
  assert.ok(!out.labels.includes("role:fleet-coder:r4"));
  // the coder is told to change no file; the judge gets no prior findings and the new freeze
  const c = inputsOf(call(out, "role:fleet-coder:r3t").prompt);
  assert.equal(c.freeze_tree, "M3");
  assert.equal(c.routed_findings.length, 1);
  assert.match(c.routed_findings[0].finding, /change no file/i);
  const j = inputsOf(call(out, "role:fleet-code-judge:r3t").prompt);
  assert.deepEqual(j.prior_findings, []);
  assert.equal(j.code_tree, "M3");
  assert.deepEqual(j.coder_output.frozen_tests_red_at_start, false);
});

test("9.0.15 #253: the test-only pass stops on the rounds when the coder changes a file or the frozen tests are red at its start", async () => {
  const changed = await run(lastRound(fixTests(TF), Object.assign({}, LOOP, PASS, { "hasher:post-coder:r3t": { status: "ok", fingerprint: FP("M4"), hashes: HASHES } })), ARGS);
  roundsStop(changed);
  assert.ok(!changed.labels.includes("role:fleet-code-judge:r3t"));
  const red = await run(lastRound(fixTests(TF), Object.assign({}, LOOP, PASS, { "role:fleet-coder:r3t": Object.assign({}, PASS["role:fleet-coder:r3t"], { frozen_tests_red_at_start: true }) })), ARGS);
  roundsStop(red);
  assert.ok(!red.labels.includes("role:fleet-code-judge:r3t"));
});

test("9.0.15 #253: a coder test conflict in the test-only pass stops on the rounds: no code judge, no commit", async () => {
  const CONFLICT = { test: "tests/test_a.py", findings: ["S1"], why: "the new test expects 3 but AC1's example says 4" };
  const out = await run(lastRound(fixTests(TF), Object.assign({}, LOOP, PASS, {
    "role:fleet-coder:r3t": { status: "needs_human", reason: "frozen test contradicts AC1", changed_paths: null, suite_result: null, added_symbols: null, frozen_tests_red_at_start: false, obligations_done: null, test_conflict: CONFLICT },
  })), ARGS);
  roundsStop(out);
  assert.ok(!out.labels.includes("role:fleet-code-judge:r3t"), out.labels.join(", "));
  assert.ok(!out.labels.includes("infra:commit:r3t"));
});

test("9.0.15 #253: any loop-back of the test-only pass is the rounds' stop (fix_code, a second fix_tests)", async () => {
  const fc = await run(lastRound(fixTests(TF), Object.assign({}, LOOP, PASS, { "role:fleet-code-judge:r3t": fixCode("c") })), ARGS);
  roundsStop(fc);
  assert.ok(!fc.labels.includes("infra:commit:r3t"));
  assert.ok(!fc.logs.some((l) => /^edge code\.fix round 3: /.test(l)), fc.logs.join("\n"));
  const ft = await run(lastRound(fixTests(TF), Object.assign({}, LOOP, PASS, { "role:fleet-code-judge:r3t": fixTests({ target: "tests", criterion: "AC1", finding: "AC8 relative RUSTUP_HOME is not tested" }) })), ARGS);
  roundsStop(ft);
  assert.ok(!ft.labels.includes("hasher:freeze:f3"));
  // one pass per run: no coder after the pass's judge
  assert.ok(!ft.labels.slice(ft.labels.indexOf("role:fleet-code-judge:r3t")).some((l) => /^role:fleet-coder:/.test(l)), ft.labels.join(", "));
});

test("9.0.15 #253: a fix_tests with a test conflict in the last code round gets no test-only pass", () => {
  const loop = SOURCE.slice(SOURCE.indexOf("  const codeOut = (why) =>"), SOURCE.indexOf("  return finishOk(frozenResume"));
  const ft = loop.slice(loop.indexOf('if (cj.verdict === "fix_tests") {'), loop.indexOf('if (cj.verdict !== "approve")'));
  assert.match(ft, /!tc/);
  assert.match(ft, /extraUsed/);
});

// ---------------------------------------------------------------- edge(): one code entry per round

class TStop extends Error {
  constructor(status, reason, from) {
    super(reason);
    Object.assign(this, { status, reason }, from || {});
  }
}
const pick = (head, end) => {
  const i = SOURCE.indexOf(head);
  assert.ok(i >= 0, head);
  return SOURCE.slice(i, SOURCE.indexOf(end, i) + end.length);
};
test("9.0.15 #253 edge(): a second code-counter loop-back in one code round is the site's stop, the rounds spent; the first is taken", () => {
  const state = { stopLog: [], seen: {}, at: "CODE", loop: { loopbacks: 0, warned: [], tok: {}, agents: {}, elapsed: null } };
  const logs = [];
  const halt = (...a) => {
    throw new Error("halt: " + a[2]);
  };
  const src =
    "const budgetHandle = () => false;\nconst budgetStop = () => {};\nconst budgetWarn = () => {};\nconst GROUP = {};\n" +
    pick("\nconst EDGES = {", "\n};\n") + pick("\nfunction findingsFp(", "\n}\n") + pick("\nconst FP_EDGES = ", ";\n") + pick("\nconst FP_COUNTER = ", ";\n") + pick("\nfunction edge(", "\n}\n");
  const edge = new Function("state", "Stop", "halt", "log", "sha256Hex", "canonical", src + "\nreturn edge;")(state, TStop, halt, (m) => logs.push(m), (s) => sha256(s), (v) => JSON.stringify(v));
  const stops = [];
  const stop = (why) => {
    stops.push(why);
    throw new Error("stop " + why);
  };
  edge("code.tests", 3, { hard: ["K3", "fix_tests"], findings: [TF], stop });
  assert.deepEqual(stops, []);
  for (const [id, hard] of [["code.fix", ["M3", "fix_code"]], ["commit.hook", ["M3", "commit hook"]], ["push.hook", ["S3"]]]) {
    assert.throws(() => edge(id, 3, { hard, findings: null, stop }), /stop 3/);
  }
  assert.deepEqual(stops, ["3", "3", "3"]);
  assert.equal(state.seen["code.tests"].length, 1);
  assert.equal((state.seen["code.fix"] || []).length, 0);
  assert.equal(state.loop.loopbacks, 1);
  // round 4 of another counter (ci) is not affected
  edge("ci.fix", 1, { hard: ["C1"], findings: null, stop });
});
