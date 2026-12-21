// max 9.0.4 (yaadgaar #126 car 5, design 3.3): the loop record. The run's loop counters (the audit round of the
// plan group; the test, code and CI-fix rounds and the reviews of a build) travel as one record with one codec:
// {v, plan_ref_sha, rounds: {audit, tests, code, ci}, reviews}. It is persisted in the run-state (in place of the
// top-level rounds and reviews keys), in the plan checkpoint, and in the history of a plan ref that a re-plan
// sealed. A resume reads it: a resumed run continues the counts, and a run-state whose record is missing,
// malformed (a key, a type, a range) or names another plan ref is a run-state mismatch (safety, gate resume).
//
// Run: node --test plugins/max/tests/v904_loop_record.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, HASHES, SOURCE, happy, runOne, inputsOf, stateJsonOf, sha256, commitStub, PARK_WRITES, NONCE, PC, isJsonFixed } from "./harness.mjs";

// a named function's source from src/
function grabFn(name) {
  const m = new RegExp("\\n(async )?function " + name + "\\(").exec(SOURCE);
  assert.ok(m, "function " + name);
  const i = m.index + 1;
  return SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 2);
}
const SHA = "a".repeat(64);

// ---------------------------------------------------------------- the codec

// built in each test, so a tree without the codec fails the test, not the file
const codecOf = () => new Function(grabFn("loopRecord") + grabFn("loopProblem") + "\nreturn { loopRecord, loopProblem };")();
const LIM = { audit: 2, code: 3, ci: 2 };

test("9.0.4 #126 car 5: the loop record is a JSON fixed point, and the codec reads back what it wrote", () => {
  const codec = codecOf();
  const r = codec.loopRecord(SHA, { tests: 2, code: 3, ci: 1 }, 4);
  // 9.0.6 (car 6): and seen, the round fingerprints ({} when none)
  assert.deepEqual(r, { v: 1, plan_ref_sha: SHA, rounds: { audit: 0, tests: 2, code: 3, ci: 1 }, reviews: 4, seen: {} });
  assert.ok(isJsonFixed(r));
  const back = JSON.parse(JSON.stringify(r));
  assert.equal(codec.loopProblem(back, SHA, LIM), null);
  assert.deepEqual(codec.loopRecord(back.plan_ref_sha, back.rounds, back.reviews), r);
  // a run's in-memory rounds have no ci key until the first CI-fix round: it is written as 0
  assert.deepEqual(codec.loopRecord(null, { tests: 0, code: 0 }, 0).rounds, { audit: 0, tests: 0, code: 0, ci: 0 });
});

test("9.0.4 #126 car 5: the codec refuses a missing, malformed or foreign record (keys, types, ranges)", () => {
  const codec = codecOf();
  const ok = () => codec.loopRecord(SHA, { tests: 1, code: 1 }, 1);
  const bad = [
    [undefined, /not a loop record/],
    [null, /not a loop record/],
    [[], /not a loop record/],
    [Object.assign(ok(), { v: 2 }), /^v 2/],
    [Object.assign(ok(), { extra: 1 }), /not a loop record/],
    [Object.assign(ok(), { plan_ref_sha: "b".repeat(64) }), /^plan_ref_sha /],
    [Object.assign(ok(), { reviews: -1 }), /^reviews /],
    [Object.assign(ok(), { reviews: 1.5 }), /^reviews /],
    [Object.assign(ok(), { reviews: "1" }), /^reviews /],
  ];
  for (const [k, v] of [["audit", 3], ["code", 4], ["ci", 3], ["tests", -1], ["code", "1"], ["code", null], ["tests", 0.5]]) {
    const x = ok();
    x.rounds[k] = v;
    bad.push([x, new RegExp("^rounds\\." + k + " ")]);
  }
  const y = ok();
  delete y.rounds.ci;
  bad.push([y, /^rounds /]);
  for (const [x, re] of bad) assert.match(String(codec.loopProblem(x, SHA, LIM)), re, JSON.stringify(x));
  // a lower bound: a run-state needs one code round
  assert.match(codec.loopProblem(codec.loopRecord(SHA, { tests: 1, code: 0 }, 0), SHA, LIM, { code: 1 }), /^rounds\.code 0 /);
});

// ---------------------------------------------------------------- the run-state

function recording(s, states) {
  for (const label of ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1", "infra:state:reviewed:v1", "infra:state:written_back"])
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
  s["infra:push"] = (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha });
  return s;
}
const FINDING = { id: "R1", severity: "blocking", category: "fail_open", file: "src/x.py", line: 3, summary: "empty input passes", evidence: "ran x" };
// a build that stops after the PR opened (the review could not read it); its pr_open run-state
async function stoppedAtPr() {
  const states = {};
  const s = recording(happy(), states);
  s["role:pr-review:v1"] = { status: "needs_human", reason: "cannot read PR" };
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  const first = await runOne(s, bargs);
  assert.equal(first.result.status, "needs_human", first.result.reason);
  return { s, st: states.pr_open, bargs, plan };
}

test("9.0.4 #126 car 5: every run-state write carries the loop record of this plan ref; rounds and reviews are no longer top-level keys", async () => {
  const states = {};
  const s = recording(happy(), states);
  const plan = await runOne(s, ARGS);
  const out = await runOne(s, { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const sha = plan.result.plan_ref.ref_sha256;
  assert.match(sha, /^[0-9a-f]{64}$/);
  const want = { committed: 0, pushed: 0, pr_open: 0, reviewed: 1, written_back: 1 };
  for (const [g, reviews] of Object.entries(want)) {
    const st = states[g];
    assert.ok(st, g);
    assert.deepEqual(st.loop, { v: 1, plan_ref_sha: sha, rounds: { audit: 0, tests: 1, code: 1, ci: 0 }, reviews, seen: {} }, g);
    assert.ok(!("rounds" in st) && !("reviews" in st), g + ": " + Object.keys(st).join(", "));
  }
});

test("9.0.4 #126 car 5: a resumed run continues the counts: review count 2 at pr_open, the review asks for changes, the run stops at the cap (no new code round)", async () => {
  const { s, st, bargs } = await stoppedAtPr();
  st.loop.reviews = 2;
  rerun(s, st);
  for (const k of Object.keys(happy())) if (/:v1$/.test(k)) s[k.replace(/:v1$/, ":v3")] = s[k];
  s["role:pr-review:v3"] = { status: "ok", reason: "x", verdict: "changes_requested", findings: [FINDING], touches_gate: false, checked: [] };
  const out = await runOne(s, bargs);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "review");
  assert.equal(out.result.stop_class, "judgment");
  assert.match(out.result.reason, /^review round 3 requested changes again: R1 src\/x\.py: empty input passes/);
  assert.ok(out.labels.includes("role:pr-review:v3"), out.labels.join(", "));
  assert.ok(!out.labels.some((l) => /^role:fleet-coder/.test(l)), out.labels.join(", "));
});

test("9.0.4 #126 car 5: a resumed run continues the code rounds from the record: code 3 at pr_open, the review asks for changes, the rounds stop", async () => {
  const { s, st, bargs } = await stoppedAtPr();
  st.loop.rounds.code = 3;
  rerun(s, st);
  s["role:pr-review:v1"] = { status: "ok", reason: "x", verdict: "changes_requested", findings: [FINDING], touches_gate: false, checked: [] };
  const out = await runOne(s, bargs);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "rounds");
  assert.match(out.result.reason, /^code rounds exhausted \(3\)/);
  assert.ok(!out.labels.some((l) => /^role:fleet-coder/.test(l)), out.labels.join(", "));
});

// the design's example at a reviewed resume (review of #201): real run-state writes, CI red caused by the diff
const ciRed = (p) => {
  const a = inputsOf(p).args;
  return { status: "ok", reason: "w", state: "red", checks: [{ name: "test", state: "FAILURE", bucket: "fail", url: "https://github.com/o/r/actions/runs/77/job/88" }], failed: [{ name: "test", url: "https://github.com/o/r/actions/runs/77/job/88", run_id: "77", excerpt: "FAILED tests/test_a.py::test_x", verified: true }], required: true, head: a[3], elapsed_s: 60, error: null, args: a };
};
async function reviewedResume(mut) {
  const states = {};
  const s = recording(happy(), states);
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  assert.equal((await runOne(s, bargs)).result.status, "ok");
  const st = JSON.parse(JSON.stringify(states.reviewed));
  mut(st.loop);
  rerun(s, st);
  s["infra:ci-watch:w1"] = ciRed;
  s["role:fleet-ci-classifier:w1"] = { status: "ok", reason: "c", checks: [{ name: "test", cause: "diff" }] };
  const out = await runOne(s, bargs);
  assert.ok(out.logs.some((l) => /^resuming at writeback \(run-state reviewed at /.test(l)), out.logs.join("\n"));
  assert.ok(!out.labels.some((l) => /^role:fleet-coder/.test(l)), out.labels.join(", "));
  return out;
}
test("9.0.4 #201 review: a reviewed resume with CI-fix rounds at 2: CI red on the diff stops at the CI-fix cap, no coder", async () => {
  const out = await reviewedResume((l) => (l.rounds.ci = 2));
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "ci");
  assert.equal(out.result.stop_class, "judgment");
  assert.match(out.result.reason, /^CI still red after 2 CI-fix rounds: test \(diff, /);
});
test("9.0.4 #201 review: a reviewed resume with code rounds at 3: CI red on the diff takes ci.fix, then the code rounds stop, no coder", async () => {
  const out = await reviewedResume((l) => (l.rounds.code = 3));
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "rounds");
  assert.match(out.result.reason, /^code rounds exhausted \(3\)/);
  assert.ok(out.logs.includes("edge ci.fix round 1: CI -> CODE"), out.logs.filter((l) => /^edge /.test(l)).join("\n"));
});

test("9.0.4 #126 car 5: a missing, malformed or foreign loop record in the run-state is a safety stop at gate resume", async () => {
  const { s, st, bargs, plan } = await stoppedAtPr();
  const cases = [
    ["missing", (x) => delete x.loop, /^not a loop record/],
    ["an unknown key", (x) => (x.loop.extra = {}), /^not a loop record/],
    ["another version", (x) => (x.loop.v = 2), /^v 2/],
    ["another plan ref", (x) => (x.loop.plan_ref_sha = "b".repeat(64)), /^plan_ref_sha /],
    ["no code round (car 3: push.hook would see round 0)", (x) => (x.loop.rounds.code = 0), /^rounds\.code 0 /],
    ["a code round over the cap", (x) => (x.loop.rounds.code = 4), /^rounds\.code 4 /],
    ["a CI-fix round over the cap", (x) => (x.loop.rounds.ci = 3), /^rounds\.ci 3 /],
    ["an audit round in a build record", (x) => (x.loop.rounds.audit = 1), /^rounds\.audit 1 /],
    ["a string count", (x) => (x.loop.rounds.tests = "1"), /^rounds\.tests "1" /],
    ["a negative review count", (x) => (x.loop.reviews = -1), /^reviews -1 /],
    ["fewer reviews than body reviews (review.code would take round 0)", (x) => {
      x.loop.reviews = 0;
      x.body_fixes = 1;
      x.body_reviews = 1;
      for (const k of ["body_fixed", "body_pending", "body_pending_facts", "body_check", "body_demoted"]) x[k] = [];
    }, /^reviews 0 is below body_reviews 1$/],
    ["legacy top-level counters only", (x) => {
      x.rounds = x.loop.rounds;
      x.reviews = x.loop.reviews;
      delete x.loop;
    }, /^not a loop record/],
  ];
  for (const [why, mut, re] of cases) {
    const x = JSON.parse(JSON.stringify(st));
    mut(x);
    rerun(s, x);
    const out = await runOne(s, bargs);
    assert.equal(out.result.status, "needs_human", why + ": " + out.result.reason);
    assert.equal(out.result.stop_class, "safety", why);
    assert.equal(out.result.stop_gate, "resume", why);
    const m = /^run-state mismatch: loop (.*) \(refs\/fleet\/y42\/state\)/.exec(out.result.reason);
    assert.ok(m, why + ": " + out.result.reason);
    assert.match(m[1], re, why);
    assert.ok(!out.labels.some((l) => /^role:/.test(l)), why + ": " + out.labels.join(", "));
  }
  assert.ok(plan.result.plan_ref.ref_sha256);
});

// ---------------------------------------------------------------- the plan checkpoint

const DRAFT = "# plan for thing\n\nthe audited draft\n";
const DSHA = sha256(DRAFT);
const pieces = (t) => {
  const out = [];
  for (let i = 0; i < t.length; i += 1000) out.push(t.slice(i, i + 1000));
  return out;
};
const parkedStub = (findings) => (prompt) => {
  const i = inputsOf(prompt);
  return { status: "ok", reason: "read", parked: { run: NONCE, plan_path: "docs/plans/x.md", draft_chunks: pieces(DRAFT), findings_chunks: pieces(findings) }, args: [i.scratch, i.plan_tip_time === null ? "null" : String(i.plan_tip_time)] };
};
function withDraft(s) {
  s["infra:stage-plan"] = { status: "ok", reason: "staged", plan_sha256: DSHA };
  s["infra:commit-plan"] = commitStub(s.__store, PC, DSHA);
  return s;
}
const reckpt = (findings, f) => {
  const j = JSON.parse(findings);
  const c = JSON.parse(j.ckpt);
  f(c);
  j.ckpt = JSON.stringify(c);
  return { findings: JSON.stringify(j), checkpoint: { run: NONCE, sha256: sha256(j.ckpt) } };
};

test("9.0.4 #126 car 5: the plan checkpoint carries the plan group's loop record; a bad record makes the checkpoint unusable (full plan, ADR-1420 option A)", async () => {
  const s = withDraft(happy());
  s["infra:stage-plan"] = { status: "failed", reason: "disk full", plan_sha256: DSHA };
  const out = await runOne(s, ARGS);
  const findings = PARK_WRITES.get(NONCE);
  const c = JSON.parse(JSON.parse(findings).ckpt);
  assert.deepEqual(c.loop, { v: 1, plan_ref_sha: null, rounds: { audit: c.round, tests: 0, code: 0, ci: 0 }, reviews: 0, seen: { "plan.audit": [] } });
  const go = async (x) => {
    const t = withDraft(happy());
    t["infra:load-parked"] = parkedStub(x.findings);
    return runOne(t, Object.assign({}, ARGS, { run_nonce: "n2-0000002", checkpoint: x.checkpoint }));
  };
  // the record as written: the checkpoint is used
  const ok = await go({ findings, checkpoint: out.result.checkpoint });
  assert.ok(ok.labels.includes("infra:unpark-plan"), ok.labels.join(", "));
  for (const [why, f] of [
    ["missing", (x) => delete x.loop],
    ["malformed", (x) => (x.loop.rounds.code = "0")],
    ["a build counter", (x) => (x.loop.rounds.code = 1)],
    ["another audit round", (x) => (x.loop.rounds.audit = x.round + 1)],
    ["a plan ref", (x) => (x.loop.plan_ref_sha = "b".repeat(64))],
  ]) {
    const r = await go(reckpt(findings, f));
    assert.ok(!r.labels.includes("infra:unpark-plan"), why + ": " + r.labels.join(", "));
    assert.ok(r.result.gate_log.some((g) => g.startsWith("checkpoint of run " + NONCE + " not used (unusable)")), why + "\n" + r.result.gate_log.filter((g) => /checkpoint/.test(g)).join("\n"));
  }
});
