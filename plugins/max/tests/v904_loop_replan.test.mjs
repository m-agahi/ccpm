// max 9.0.4 (yaadgaar #126 car 5): the loop record on the re-plan paths.
// - The history of a plan ref that a re-plan sealed carries the superseded build's loop record (its plan ref
//   sha256 and its counts); the new build starts its counts at zero, as before. A malformed record stops the load.
// - drive() (the parent buildFromRef loop) passes the real round to edge replan.build: the run's count of re-plan
//   builds (state.loop.replans, per run, not persisted), so edge() caps the loop itself. The edge enters REPLAN
//   first, so its log line names the table's source (REPLAN -> LOAD; 9.0.3 logged SEAL -> LOAD).
// - The round-2 seam failure (car 4 review): the child answers bad pins only on the build after a re-plan. This
//   scenario passes on 9.0.3 (master befccd6) unchanged.
//
// Run: node --test plugins/max/tests/v904_loop_replan.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, PB, PC, PSHA, happy, runOne, inputsOf, commitStub, onDists, sha256 } from "./harness.mjs";

const U = { ...ARGS, unattended: true };
const PC2 = "0123456789ab";
const CODE_PLAN = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC1", finding: "AC1 is wrong -- Proposed plan change: fix AC1" }], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 1 }, gates_not_run: [], obligations_check: [] };
const INTENT_OK = { status: "ok", reason: "matches the task", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "add a thing" } };
// happy, the first plan's auto gates (unattended), and the re-plan's steps and auto gates (as v903_replan_paths)
function stubs(over) {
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
    "infra:commit-plan:replan": [commitStub(s.__store, PC2, PSHA), commitStub(s.__store, "0123456789cd", PSHA)],
    "infra:replan-reset": (p) => ({ status: "ok", reason: "reset", head: PB, superseded_head: inputsOf(p).expected_head }),
    "hasher:pre-intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "hasher:fp-post:intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:replan": INTENT_OK,
  });
  return Object.assign(s, over || {});
}
const sub = (text, a, b) => {
  assert.ok(text.includes(a), "fixture: " + a);
  return text.split(a).join(b);
};
const EDGE = "edge replan.build round 1: REPLAN -> LOAD";

test("9.0.4 #126 car 5: the re-plan's sealed history carries the superseded build's loop record; the new build counts from zero", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, happy()["role:fleet-code-judge:r1"]] });
  const out = await runOne(s, U);
  assert.equal(out.result.status, "ok", out.result.reason);
  const first = JSON.parse(s.__store[PC]);
  assert.equal(first.history.loop, undefined, "a first plan's ref has no loop record");
  const ref = JSON.parse(s.__store[PC2]);
  // the superseded build's record: the first ref's sha256 (its sealed message), one test and one code round
  assert.deepEqual(ref.history.loop, { v: 1, plan_ref_sha: sha256(s.__store[PC]), rounds: { audit: 0, tests: 1, code: 1, ci: 0 }, reviews: 0 });
  assert.equal(out.result.rounds.code, 1);
  assert.ok(out.logs.includes(EDGE), out.logs.filter((l) => /^edge /.test(l)).join("\n"));
});

test("9.0.4 #126 car 5: drive() passes the run's re-plan count to edge replan.build: a second re-plan build in one run is an internal safety stop", async () => {
  // a fault: the once-per-run guard of replan is defeated, so replan returns {build} a second time
  const s = onDists(stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, CODE_PLAN] }), (t) => (t.includes("async function replan(ctx){\nenter(\"REPLAN\");") ? sub(t, "async function replan(ctx){\nenter(\"REPLAN\");", "async function replan(ctx){\nenter(\"REPLAN\");\nstate.autoReplanned=false;") : t));
  const out = await runOne(s, U);
  assert.equal(out.result.status, "failed", out.result.reason);
  assert.equal(out.result.stop_class, "safety");
  assert.match(out.result.reason, /^internal: edge replan\.build round 2 is outside its cap 1$/);
  assert.ok(out.logs.includes(EDGE), out.logs.filter((l) => /^edge /.test(l)).join("\n"));
  assert.equal(out.labels.filter((l) => l === "infra:replan-reset").length, 2, out.labels.join(", "));
});

test("9.0.4 #126 car 4 review: round-2 seam failure: the child answers bad pins only on the build after a re-plan: contract stop, safety", async () => {
  const ANS = "const ans=seamPack(Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG()},res));";
  const BAD = 'const ans=seamPack(Object.assign({v:FLEET_VERSION,pins:a.tiny.plan_commit==="' + PC2 + '"?"0".repeat(64):PINS_DIGEST,g:seamG()},res));';
  const s = onDists(stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, happy()["role:fleet-code-judge:r1"]] }), (t) => (t.includes(ANS) ? sub(t, ANS, BAD) : t));
  const out = await runOne(s, U);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "contract");
  assert.equal(out.result.stop_class, "safety");
  assert.match(out.result.reason, /^engine split seam: the child's pin tables \(with the child code digest\) \(digest 0{16}\) are not this file's/);
  // the first build ran (round 1), the re-plan was built (round 2 started), and no PR was opened
  assert.ok(out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  assert.ok(out.labels.filter((l) => l === "infra:load-ref").length >= 2, out.labels.join(", "));
  assert.equal(out.result.pr_url == null, true);
});

test("9.0.4 #126 car 5: a re-plan ref whose history.loop is malformed stops at its load (plan ref changed), before any role of the build", async () => {
  const W = "loop:loopRecord(state.buildRef.ref_sha256,state.rounds,state.review?state.review.rounds:0)}";
  for (const [why, bad, re] of [
    ["a string count", 'loop:Object.assign(loopRecord(state.buildRef.ref_sha256,state.rounds,0),{reviews:"0"})}', /history\.loop reviews "0" is out of range/],
    ["no ref sha", "loop:loopRecord(null,state.rounds,0)}", /history\.loop plan_ref_sha null is not "a sha256"/],
    ["an audit round", "loop:loopRecord(state.buildRef.ref_sha256,{audit:1,tests:1,code:1},0)}", /history\.loop rounds\.audit 1 is out of range/],
  ]) {
    const s = onDists(stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, happy()["role:fleet-code-judge:r1"]] }), (t) => (t.includes(W) ? sub(t, W, bad) : t));
    const out = await runOne(s, U);
    assert.equal(out.result.status, "needs_human", why + ": " + out.result.reason);
    assert.equal(out.result.stop_class, "safety", why);
    assert.match(out.result.reason, /^plan ref missing or changed; re-run plan \(/, why);
    assert.match(out.result.reason, re, why);
    const rest = out.labels.slice(out.labels.indexOf("infra:replan-reset") + 1);
    assert.ok(!rest.some((l) => /^role:fleet-(test-writer|coder)/.test(l)), why + ": " + rest.join(", "));
  }
});
