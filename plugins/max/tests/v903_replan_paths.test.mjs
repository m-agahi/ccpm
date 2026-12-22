// max 9.0.3 (yaadgaar #126 car 4): the re-plan paths, each from more than one source, before the parent
// drive() loop replaces the replan -> buildFromRef recursion. Every scenario here passes on 9.0.2 (master
// ffec436) unchanged; the differential harness then runs them on both trees (the car's proof, design R4).
//
// The paths of the engine's replan (each a branch of its tail):
// - the unattended build in the same run (code-judge, test-judge, pr-review source), then edge replan.build;
// - the attended ask (awaiting_confirmation with the re-plan ready);
// - an auto-gate failure of the re-plan (intent, hook surface): autoFailResult;
// - a coder test conflict: unattended asks;
// - an IaC path in the re-plan: unattended asks;
// - the held-out gate already ran in this build: unattended asks;
// - a second plan_wrong in a run that already built a re-plan: asks.
//
// dont_care: gate-log wording beyond the pinned phrases.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, PB, PC, PSHA, FP_TESTS, FP_K1, happy, run, runOne, call, inputsOf, noUnscripted, commitStub } from "./harness.mjs";

const U = { ...ARGS, unattended: true };
const AUTO = { ...ARGS, confirm: "auto" };
const PC2 = "0123456789ab";
const CONFLICT = { test: "tests/test_a.py", findings: ["S1"], why: "the test expects 3 but AC1's example says 4" };
const coderConflict = () => ({ status: "needs_human", reason: "frozen test contradicts AC1", changed_paths: null, suite_result: null, added_symbols: null, frozen_tests_red_at_start: null, obligations_done: null, test_conflict: CONFLICT });
const CODE_PLAN = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC1", finding: "AC1 is wrong -- Proposed plan change: fix AC1" }], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 1 }, gates_not_run: [], obligations_check: [] };
const TEST_PLAN = { status: "ok", reason: "plan", verdict: "revise", routed_findings: [{ target: "plan", criterion: "AC1", finding: "AC1 cannot be tested -- Proposed plan change: split AC1" }], checked: [] };
const REVIEW_PLAN = {
  status: "ok",
  reason: "plan conflict",
  verdict: "changes_requested",
  findings: [{ id: "R1", severity: "blocking", category: "correctness", file: "src/x.py", line: 3, summary: "the fix contradicts frozen test tests/test_a.py", evidence: "AC1 says 4", target: "plan" }],
  touches_gate: false,
  checked: ["diff"],
};
const INTENT_OK = { status: "ok", reason: "matches the task", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "add a thing" } };
const INTENT_NO = { status: "ok", reason: "no", verdict: "refuse", deviations: [], coverage: { covered: false, missing: ["AC1"] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "add a thing" } };
const fence = (files) => ({ allowed_additions: { files, symbols: [], deps: [], settings: [] } });

// happy, the first plan's auto gates (unattended), and the re-plan's steps and auto gates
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
const replanPlan = (s, o) => (s["role:scope-and-plan:replan"] = Object.assign({}, s["role:scope-and-plan:replan"], o));
const decisions = (out) => (out.result.auto_decisions || []).map((d) => d.gate + ": " + d.decision + " (" + d.reason + ")");
const after = (out, label) => out.labels.slice(out.labels.indexOf(label) + 1);
// 9.0.4 (car 5): drive() enters REPLAN before the edge, so the line names the table's source (9.0.3: SEAL, the
// state the re-plan's auto gates entered last)
const EDGE = "edge replan.build round 1: REPLAN -> LOAD";
// the re-plan ran: the old head is saved, the branch is reset, the new plan is sealed
function replanned(out, who) {
  assert.ok(out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  assert.ok(out.result.gate_log.some((l) => l.indexOf(who + " verdict plan_wrong: ") === 0), out.result.gate_log.join("\n"));
  assert.ok(out.result.gate_log.some((l) => /^re-plan 1: old head \S+ saved as fleet\/\S+--superseded-1; /.test(l)), out.result.gate_log.join("\n"));
}
// the re-plan asked: the re-plan is ready, no auto gate and no build of it ran
function asked(out, who, why) {
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  replanned(out, who);
  assert.match(out.result.reason, new RegExp("^" + who + " plan_wrong: re-planned; confirm the proposed plan change"));
  assert.equal(out.result.plan_ref.plan_commit, PC2);
  assert.match(out.result.superseded_ref, /--superseded-1$/);
  assert.ok(!out.labels.includes("role:fleet-intent-judge:replan"), out.labels.join(", "));
  assert.ok(!after(out, "infra:replan-reset").includes("infra:load-ref"), out.labels.join(", "));
  assert.ok(!out.logs.includes(EDGE), out.logs.join("\n"));
  if (why) assert.ok(decisions(out).includes("plan_wrong: ask (" + who + " re-plan 1: " + why + ")"), decisions(out).join("\n"));
  else assert.deepEqual(decisions(out).filter((d) => /^plan_wrong:/.test(d)), []);
}
// the re-plan was built in this run
function built(out, who) {
  assert.equal(out.result.status, "ok", out.result.reason);
  replanned(out, who);
  assert.ok(decisions(out).some((d) => d.indexOf("plan_wrong: build (" + who + " re-plan 1: the auto gates, then the build in this run") === 0), decisions(out).join("\n"));
  const rest = after(out, "infra:replan-reset");
  for (const l of ["role:fleet-intent-judge:replan", "infra:load-ref", "infra:verify-plan", "role:fleet-coder:r1", "infra:commit:r1"]) assert.ok(rest.includes(l), l + ": " + rest.join(", "));
  assert.ok(out.logs.includes(EDGE), out.logs.join("\n"));
}

// ---------------------------------------------------------------- the unattended build

test("car 4 re-plan paths: unattended, a code-judge plan_wrong re-plans and builds the new plan in this run", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, happy()["role:fleet-code-judge:r1"]] });
  const out = await runOne(s, U);
  noUnscripted(out);
  built(out, "code-judge");
  assert.ok(out.result.pr_url);
  assert.equal(out.result.rounds.code, 1);
});

test("car 4 re-plan paths: unattended, a test-judge plan finding re-plans and builds the new plan in this run", async () => {
  const s = stubs({ "role:fleet-test-judge:r1": [TEST_PLAN, happy()["role:fleet-test-judge:r1"]] });
  const out = await runOne(s, U);
  noUnscripted(out);
  built(out, "test-judge");
  assert.ok(!after(out, "role:fleet-test-judge:r1").slice(0, after(out, "role:fleet-test-judge:r1").indexOf("infra:replan-reset")).some((l) => /^role:fleet-coder/.test(l)), "no coder before the re-plan");
});

test("car 4 re-plan paths: a second plan_wrong after the re-plan build asks (once per run), from the test judge", async () => {
  const s = stubs({ "role:fleet-test-judge:r1": [TEST_PLAN, TEST_PLAN] });
  const out = await runOne(s, U);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(out.logs.includes(EDGE), out.logs.join("\n"));
  assert.ok(decisions(out).includes("plan_wrong: ask (test-judge re-plan 2: the run already built one re-plan)"), decisions(out).join("\n"));
  assert.equal(out.result.plan_ref.plan_commit, "0123456789cd");
});

// ---------------------------------------------------------------- the attended ask

test("car 4 re-plan paths: attended (confirm auto), a code-judge plan_wrong asks with the re-plan ready", async () => {
  const out = await runOne(stubs({ "role:fleet-code-judge:r1": CODE_PLAN }), AUTO);
  asked(out, "code-judge", null);
  assert.deepEqual(out.result.proposed_plan_change, ["fix AC1"]);
});

test("car 4 re-plan paths: attended (plan, then build), a test-judge plan finding asks with the re-plan ready", async () => {
  const out = await run(stubs({ "role:fleet-test-judge:r1": TEST_PLAN }), ARGS);
  asked(out.build, "test-judge", null);
  assert.deepEqual(inputsOf(call(out.build, "infra:replan-reset").prompt).expected_tree, FP_TESTS.tree);
});

test("car 4 re-plan paths: attended (confirm auto), a pr-review plan finding asks with the re-plan ready", async () => {
  const out = await runOne(stubs({ "role:pr-review:v1": REVIEW_PLAN }), AUTO);
  asked(out, "pr-review", null);
  assert.equal(inputsOf(call(out, "infra:replan-reset").prompt).expected_head, "c000001");
});

// ---------------------------------------------------------------- an auto-gate failure of the re-plan

test("car 4 re-plan paths: unattended, the intent judge refuses the re-plan: the auto-confirm intent stop, no build", async () => {
  for (const [who, over] of [
    ["code-judge", { "role:fleet-code-judge:r1": CODE_PLAN }],
    ["test-judge", { "role:fleet-test-judge:r1": TEST_PLAN }],
  ]) {
    const out = await runOne(stubs(Object.assign({ "role:fleet-intent-judge:replan": INTENT_NO }, over)), U);
    assert.equal(out.result.status, "needs_human", who + ": " + out.result.reason);
    assert.equal(out.result.failed_check, "intent", who);
    assert.match(out.result.reason, /^auto-confirm: intent check failed: /, who);
    assert.equal(out.result.plan_ref.plan_commit, PC2, who);
    replanned(out, who);
    assert.ok(out.labels.includes("role:fleet-intent-judge:replan"), who);
    assert.ok(!after(out, "infra:replan-reset").includes("infra:load-ref"), who + ": " + out.labels.join(", "));
    assert.ok(!out.logs.includes(EDGE), who);
  }
});

test("car 4 re-plan paths: unattended, a re-plan that touches the hook surface stops at the hook gate, before the reset", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": CODE_PLAN });
  replanPlan(s, fence([".github/workflows/ci.yml"]));
  const out = await runOne(s, U);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "hooks");
  assert.ok(out.labels.includes("role:scope-and-plan:replan"), out.labels.join(", "));
  assert.ok(!out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  assert.ok(!out.labels.includes("role:fleet-intent-judge:replan"), out.labels.join(", "));
  assert.ok(!out.logs.includes(EDGE));
});

// ---------------------------------------------------------------- a coder test conflict

test("car 4 re-plan paths: a coder test conflict's plan_wrong asks, unattended (decided) and attended (no decision)", async () => {
  const u = await runOne(stubs({ "role:fleet-coder:r1": coderConflict(), "role:fleet-code-judge:r1": CODE_PLAN }), U);
  asked(u, "code-judge", "the plan_wrong started from a coder test conflict");
  const a = await runOne(stubs({ "role:fleet-coder:r1": coderConflict(), "role:fleet-code-judge:r1": CODE_PLAN }), AUTO);
  asked(a, "code-judge", null);
  assert.deepEqual(inputsOf(call(a, "role:fleet-code-judge:r1").prompt).test_conflict, CONFLICT);
});

// ---------------------------------------------------------------- an IaC path in the re-plan

test("car 4 re-plan paths: unattended, a re-plan that touches an IaC path asks (code judge, test judge)", async () => {
  for (const [who, over, path] of [
    ["code-judge", { "role:fleet-code-judge:r1": CODE_PLAN }, "src/main.tf"],
    ["test-judge", { "role:fleet-test-judge:r1": TEST_PLAN }, "infra/vars.tfvars"],
  ]) {
    const s = stubs(over);
    replanPlan(s, fence([path]));
    const out = await runOne(s, U);
    asked(out, who, "plan touches IaC path " + path);
  }
});

// ---------------------------------------------------------------- the held-out gate already ran

test("car 4 re-plan paths: unattended, a pr-review plan finding after this build ran the held-out gate asks", async () => {
  const s = stubs({
    "role:fleet-held-out-runner:r1": (p) => ({ status: "ok", reason: "ran", store: "ok", store_digest: inputsOf(p).held_out.sha256, results: [{ criterion: "AC1", index: 0, pass: true }] }),
    "role:pr-review:v1": REVIEW_PLAN,
  });
  const out = await runOne(s, U);
  asked(out, "pr-review", "this build already ran the held-out gate");
});

// 9.0.7 (yaadgaar #126 car 7, delta review 3 of #204, Max ruled): a safety stop before the rebuilt build's freeze
// returns the ref the run sealed and adopted as plan_ref (before 9.0.7 it returned no handle: no freeze_digest, no
// plan_ref)
test("9.0.7: a write step's null result before the rebuilt build's freeze returns the re-plan's sealed ref as plan_ref", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, { status: "ok", reason: "ok", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 }, gates_not_run: [], obligations_check: [] }] });
  const w = s["role:fleet-test-writer:AC1:r1"];
  s["role:fleet-test-writer:AC1:r1"] = [w, null];
  const out = await runOne(s, U);
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.match(out.result.reason, /role:fleet-test-writer:AC1:r1.*returned no result|returned no result/);
  assert.ok(out.logs.includes(EDGE), out.logs.join("\n"));
  assert.equal(out.result.freeze_digest, undefined);
  assert.ok(out.result.plan_ref, "the sealed re-plan ref is the handle");
  assert.equal(out.result.plan_ref.plan_commit, PC2);
});

// 9.0.7 (round-4 delta of #204): between the re-plan's seal and the build's adoption of it (pendingReplanRef),
// buildRef is still the superseded ref: a stop there returns no plan_ref (that ref would be refused at load, and the
// pending one's auto gates may not have passed)
test("9.0.7: a plan launch's null auto-gate step after a test-judge re-plan's reset returns no plan_ref", async () => {
  for (const label of ["hasher:pre-intent:replan", "role:fleet-intent-judge:replan"]) {
    const s = stubs({ "role:fleet-test-judge:r1": [TEST_PLAN, happy()["role:fleet-test-judge:r1"]] });
    s[label] = null;
    const out = await runOne(s, U);
    assert.notEqual(out.result.status, "ok", label);
    assert.ok(out.labels.includes("infra:replan-reset"), label + ": " + out.labels.join(", "));
    assert.ok(!out.logs.includes(EDGE), label);
    assert.equal(out.result.plan_ref, undefined, label + ": " + JSON.stringify(out.result.plan_ref));
  }
});
