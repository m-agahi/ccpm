// max 9.0.8 (yaadgaar #126 car 8, design 4, ADR-1397): retry.read and repair.judgment.
//
// retry.read: a null result of a read-only step (judge agent type) runs once more in place, one model tier up
// (ADR-1364), on the same label: once per label and at most MAX_READ_RETRIES (3) per run, each an edge() call
// (EDGES retry.read, any state back to the same state). It is the in-run retry that ADR-1397 defines for the
// transient class: it applies at the three null sites (dispatch, callRole, retryOnDrift). A second null stops
// exactly as 8.10.9 did (transient, the same reason, the same recover). It replaces the 8.7.0 same-tier retry of
// dispatch (no second retry). A write step's null stays safety with no retry; the census (#125) has its own rules
// (no retry of a relay that did not run). The other two transient sites (hookReadStop: a program error;
// CI unresolved: a watch deadline) are no null results and keep their stop.
//
// repair.judgment: an unattended J_BUILD, J_FIX or J_CI stop re-plans once in the run with the stop as the plan
// finding (the consts' second option, automated); the re-plan passes the plan audit and the auto gates again
// (replan). Refused (the stop stands, with its options): attended; after update-branch; after a re-plan in this
// run or of the loaded ref; IaC; a coder test conflict; the held-out gate already ran; no agent headroom.
//
// Run: node --test plugins/max/tests/v908_retry_repair.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, NONCE, PB, PC, PSHA, HASHES, H, HASHES_FLAT, CSHA, happy, run, runOne, inputsOf, stateJsonOf, noUnscripted, commitStub, onDists, SOURCE } from "./harness.mjs";

const UP = { haiku: "sonnet", sonnet: "opus", opus: "opus", fable: "fable" };
const RL = (out) => out.logs.filter((l) => /^edge retry\.read /.test(l));
const calls = (out, label) => out.calls.filter((c) => c.label === label);
const INTENT = {
  "hasher:pre-intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
  "role:fleet-intent-judge": { status: "ok", reason: "matches the task", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "the task" } },
  "hasher:fp-post:intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
};

// ---------------------------------------------------------------- retry.read

test("9.0.8 car 8 retry.read: a read-only infra step's null runs once more on the same label one tier up, through edge()", async () => {
  const s = happy();
  s["infra:branch-scan"] = [null, s["infra:branch-scan"]];
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const c = calls(out, "infra:branch-scan");
  assert.equal(c.length, 2);
  assert.equal(c[1].opts.model, UP[c[0].opts.model]);
  assert.notEqual(c[1].opts.model, c[0].opts.model);
  assert.deepEqual(RL(out).map((l) => l.replace(/: \S+ -> \S+$/, "")), ["edge retry.read round 1"]);
  assert.match(RL(out)[0], /: (\S+) -> \1$/);
});

test("9.0.8 car 8 retry.read: a judge role's null runs once more one tier up, a model used: line names it; the run goes on", async () => {
  const s = happy();
  const ok = s["role:fleet-code-judge:r1"];
  s["role:fleet-code-judge:r1"] = [null, ok];
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const c = calls(out, "role:fleet-code-judge:r1");
  assert.equal(c.length, 2);
  assert.equal(c[1].opts.model, UP[c[0].opts.model]);
  assert.ok(out.result.gate_log.includes("model used: role:fleet-code-judge:r1 -> " + UP[c[0].opts.model]), out.result.gate_log.join("\n"));
  assert.deepEqual(RL(out), ["edge retry.read round 1: CODE -> CODE"]);
  assert.ok(out.result.auto_decisions.some((d) => d.gate === "transient" && d.decision === "retry" && d.reason.indexOf("role:fleet-code-judge:r1 returned no result") === 0), JSON.stringify(out.result.auto_decisions));
});

test("9.0.8 car 8 retry.read: a second null stops transient with the 8.10.9 reason and recover", async () => {
  const s = happy();
  s["role:fleet-code-judge:r1"] = [null, null];
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "failed");
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.equal(out.result.reason, "agent role:fleet-code-judge:r1 returned no result");
  assert.equal(calls(out, "role:fleet-code-judge:r1").length, 2);
  assert.deepEqual(out.result.recover, { class: "transient", action: "rerun", args: { mode: "build", plan_ref: out.planResult.plan_ref, freeze_digest: out.result.freeze_digest, rerun_of: NONCE } });
});

test("9.0.8 car 8 retry.read: a drift retry's null runs once more (its own label), then stops transient", async () => {
  const s = happy();
  s["role:plan-audit"] = Object.assign({}, s["role:plan-audit"], { verdict: "maybe" });
  s["role:plan-audit:retry"] = [null, null];
  const out = await runOne(s, ARGS);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /role:plan-audit:retry returned no result/);
  assert.equal(calls(out, "role:plan-audit:retry").length, 2);
  assert.equal(RL(out).length, 1);
});

test("9.0.8 car 8 retry.read: a write step's null is safety with no retry", async () => {
  const s = happy();
  s["role:fleet-coder:r1"] = [null, s["role:fleet-coder:r1"]];
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.equal(calls(out, "role:fleet-coder:r1").length, 1);
  assert.deepEqual(RL(out), []);
  const w = happy();
  w.workspace = [null, w.workspace];
  const o2 = await runOne(w, ARGS);
  assert.equal(o2.result.stop_class, "safety");
  assert.equal(calls(o2, "workspace").length, 1);
  assert.deepEqual(RL(o2), []);
});

test("9.0.8 car 8 retry.read: a denied census (no relay: the program did not run) gets no retry (#125)", async () => {
  const s = happy();
  s.__mutate = { label: "infra:gate-tools:preflight", fn: (r) => Object.assign(r, { gate_tools: null, reason: "Bash denied by the permission classifier" }) };
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.labels.filter((l) => l.indexOf("infra:gate-tools:preflight") === 0).length, 1);
  assert.deepEqual(RL(out), []);
  // and a census agent's own null: the census step, never dispatch (9.0.18 #257: the slim null gets its one fallback
  // on max:judge, same label, and that is no read retry)
  const n = happy();
  n["infra:gate-tools:preflight"] = null;
  const o2 = await runOne(n, ARGS);
  assert.deepEqual(o2.calls.filter((c) => c.label.indexOf("infra:gate-tools:preflight") === 0).map((c) => c.label + "@" + c.opts.agentType), ["infra:gate-tools:preflight@max:relay", "infra:gate-tools:preflight@max:judge"]);
  assert.deepEqual(RL(o2), []);
});

test("9.0.8 car 8 retry.read: once per label: the same label's null after a used retry stops transient", async () => {
  const s = happy();
  // intake runs once per run; the retry is the label's only one: null, null stops
  s.intake = [null, null, s.intake];
  const out = await runOne(s, ARGS);
  assert.equal(out.result.stop_class, "transient");
  assert.equal(calls(out, "intake").length, 2);
});

test("9.0.8 car 8 retry.read: at most 3 per run; the 4th null stops transient (never the edge cap's safety stop)", async () => {
  const s = happy();
  for (const l of ["intake", "infra:branch-scan", "role:plan-audit"]) s[l] = [null, s[l]];
  const ok = await runOne(s, ARGS);
  assert.equal(ok.result.status, "awaiting_confirmation", ok.result.reason);
  assert.equal(RL(ok).length, 3);
  assert.deepEqual(RL(ok).map((l) => l.split(":")[0]), ["edge retry.read round 1", "edge retry.read round 2", "edge retry.read round 3"]);
  const t = happy();
  for (const l of ["intake", "infra:branch-scan", "role:plan-audit"]) t[l] = [null, t[l]];
  Object.assign(t, INTENT);
  t["role:fleet-test-judge:r1"] = [null, t["role:fleet-test-judge:r1"]];
  const out = await runOne(t, Object.assign({}, ARGS, { confirm: "auto" }));
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.equal(out.result.reason, "agent role:fleet-test-judge:r1 returned no result");
  assert.equal(calls(out, "role:fleet-test-judge:r1").length, 1);
  assert.equal(RL(out).length, 3);
});

test("9.0.8 car 8 retry.read: EDGES has the row, cap MAX_READ_RETRIES 3, no fingerprint; the hook-read and CI-unresolved sites keep their stop", () => {
  assert.match(SOURCE, /\n {2}"retry\.read": \["\*", "\*", 3\],\n/);
  assert.match(SOURCE, /\nconst MAX_READ_RETRIES = 3;\n/);
  assert.ok(!/const FP_EDGES = \[[^\]]*retry\.read/.test(SOURCE));
  assert.match(SOURCE, /halt\(t \? "t" : "s", "needs_human", "hook surface cannot be computed/);
  assert.match(SOURCE, /if \(!why\.length\) halt\("t", "needs_human", t \+ "; nothing merged: "/);
});

// ---------------------------------------------------------------- repair.judgment

const PC2 = "0123456789ab";
const UB = { unattended: true };
const J_BUILD_OPTS = ["finish the change by hand on branch fleet/y42-add-thing, then open the PR yourself", "run plan again with the judge findings in the task text", "drop the task"];
const decisions = (out) => (out.result.auto_decisions || []).map((d) => d.gate + ": " + d.decision + " (" + d.reason + ")");
const REPAIR_EDGE = /^edge repair\.judgment round 1: \S+ -> REPLAN$/;
const revise = (t) => ({ status: "ok", verdict: "revise", routed_findings: [{ target: "tests", criterion: "AC1", finding: t }] });
// 9.0.20 (#252): MAX_TEST_ROUNDS is 2, so round 2 is the last test round: the rounds stop itself, before the
// no-progress check of a third round (the same rounds-exhausted J_BUILD_R stop the repair takes)
const NO_PROGRESS = "test rounds exhausted (2) without test-judge approval";
// happy, the auto gates and the re-plan's steps (v903's stubs); the build's test rounds 1 and 2 revise on the same
// tree (a J_BUILD stop at round 2: no progress), the rebuilt build's test round 1 approves
function stubs(over) {
  const s = happy();
  const ok = s["role:fleet-test-judge:r1"];
  Object.assign(s, INTENT, {
    "infra:precommit-ids": { status: "ok", reason: "read", present: true, ids: ["prettier", "check-json"], parser: "yaml" },
    "infra:replan-worktree": (p) => ({ status: "ok", reason: "ok", head: inputsOf(p).plan_commit }),
    "role:scope-and-plan:replan": Object.assign({}, s["role:scope-and-plan"], { tldr: "re-planned" }),
    "role:plan-audit:replan": { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] },
    "infra:stage-plan:replan": { status: "ok", reason: "staged", plan_sha256: PSHA },
    "infra:commit-plan:replan": [commitStub(s.__store, PC2, PSHA), commitStub(s.__store, "0123456789cd", PSHA)],
    "infra:replan-reset": (p) => ({ status: "ok", reason: "reset", head: PB, superseded_head: inputsOf(p).expected_head }),
    "hasher:pre-intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "hasher:fp-post:intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:replan": INTENT["role:fleet-intent-judge"],
    // the worktree at the stop: tests the rebuilt build does not reproduce (ruling 1 of #205: an approval of this
    // tree in the rebuilt build re-raises the stop)
    "hasher:repair": { status: "ok", fingerprint: { head: PB, tree: "T9" } },
    "role:fleet-test-judge:r1": [revise("weak assertion"), ok],
    "role:fleet-test-judge:r2": revise("weak assertion !"),
    "role:fleet-test-writer:AC1:r2": { status: "ok", criterion_id: "AC1" },
    "hasher:post-writers:r2": { status: "ok", fingerprint: { head: PB, tree: "T1" } },
    "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "T1" } },
  });
  return Object.assign(s, over || {});
}

test("9.0.8 car 8 repair.judgment: unattended, a J_BUILD stop re-plans once with its reason as the finding, and the run builds the new plan", async () => {
  const out = await run(stubs(), ARGS, UB);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => REPAIR_EDGE.test(l)), out.logs.join("\n"));
  assert.ok(decisions(out).some((d) => d.indexOf("repair.judgment: re-plan (the rounds stop") === 0), decisions(out).join("\n"));
  assert.ok(out.result.gate_log.includes("repair verdict plan_wrong: " + NO_PROGRESS + "; weak assertion !"), out.result.gate_log.join("\n"));
  assert.ok(decisions(out).some((d) => d.indexOf("plan_wrong: build (repair re-plan 1: the auto gates, then the build in this run") === 0), decisions(out).join("\n"));
  const L = out.build.labels;
  assert.ok(L.indexOf("hasher:repair") < L.indexOf("infra:replan-reset"), L.join(", "));
  assert.ok(L.slice(L.indexOf("infra:replan-reset")).includes("infra:load-ref"), L.join(", "));
  // the finding reaches the planner as a brief source
  // the stop's reason and the findings its last judge routed reach the planner as a brief source
  const pp = out.build.calls.find((c) => c.label === "role:scope-and-plan:replan").prompt;
  assert.ok(pp.includes(NO_PROGRESS));
  const i = pp.indexOf("test rounds exhausted");
  assert.ok(pp.includes("AC1: weak assertion !"), pp.slice(i - 300, i + 600));
});

test("9.0.8 car 8 repair.judgment: once per run: a second J_BUILD stop in the rebuilt build is refused and stands", async () => {
  const s = stubs({ "role:fleet-test-judge:r1": revise("weak assertion") });
  const out = await run(s, ARGS, UB);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "judgment");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.equal(out.build.labels.filter((l) => l === "hasher:repair").length, 1);
  assert.deepEqual(decisions(out).filter((d) => /^repair\.judgment/.test(d)).map((d) => d.split(" (")[0]), ["repair.judgment: re-plan", "repair.judgment: ask"]);
  assert.ok(decisions(out).includes("repair.judgment: ask (the plan was re-planned already)"), decisions(out).join("\n"));
});

test("9.0.8 car 8 repair.judgment: a stop of the repair step keeps the judgment stop (class, reason, options, recover ask)", async () => {
  const out = await run(stubs({ "hasher:repair": [null, null] }), ARGS, UB);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "judgment");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.deepEqual(out.result.recover, { class: "judgment", action: "ask", options: J_BUILD_OPTS });
  assert.deepEqual(decisions(out).filter((d) => /^repair\.judgment/.test(d)), ["repair.judgment: ask (the repair step stopped: agent hasher:repair returned no result)"]);
  assert.ok(!out.labels.includes("infra:replan-worktree"));
});

test("9.0.8 car 8 repair.judgment: attended, the same stop returns the 8.10.9 options, with no repair step and no decision", async () => {
  const out = await run(stubs(), ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "judgment");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.deepEqual(out.result.recover, { class: "judgment", action: "ask", options: J_BUILD_OPTS });
  assert.ok(!out.labels.includes("hasher:repair"));
  assert.ok(!decisions(out).some((d) => /^repair\.judgment/.test(d)));
});

// the stop stands (as attended); unattended, one ask decision names why
function refused(out, why) {
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_class, "judgment");
  assert.ok(Array.isArray(out.result.options) && out.result.options.length === 3, JSON.stringify(out.result.options));
  assert.ok(!out.labels.includes("hasher:repair"), out.labels.join(", "));
  assert.ok(!out.logs.some((l) => REPAIR_EDGE.test(l)));
  assert.deepEqual(decisions(out).filter((d) => /^repair\.judgment/.test(d)), ["repair.judgment: ask (" + why + ")"]);
}

test("9.0.8 car 8 repair.judgment: refused after a re-plan of this run (once per run, shared with replan.judge)", async () => {
  const CODE_PLAN = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC1", finding: "AC1 is wrong -- Proposed plan change: fix AC1" }], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 1 }, gates_not_run: [], obligations_check: [] };
  const s = stubs();
  const ok = happy()["role:fleet-test-judge:r1"];
  // build 1: tests approve, the code judge's plan_wrong re-plans; build 2: the J_BUILD stop
  s["role:fleet-test-judge:r1"] = [ok, revise("weak assertion")];
  s["role:fleet-code-judge:r1"] = [CODE_PLAN, happy()["role:fleet-code-judge:r1"]];
  const out = await run(s, ARGS, UB);
  refused(out, "the plan was re-planned already");
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.ok(decisions(out).some((d) => d.indexOf("plan_wrong: build (code-judge re-plan 1") === 0));
});

test("9.0.8 car 8 repair.judgment: refused on a plan that touches an IaC path", async () => {
  const s = stubs();
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { allowed_additions: { files: ["infra/main.tf"], symbols: [], deps: [], settings: [] } });
  const out = await run(s, ARGS, UB);
  refused(out, "the plan touches an IaC path");
});

test("9.0.8 car 8 repair.judgment: refused after a coder test conflict", async () => {
  const CONFLICT = { test: "tests/test_a.py", findings: ["S1"], why: "the test expects 3 but AC1's example says 4" };
  const f = { target: "tests", criterion: "AC1", finding: "wrong expectation" };
  const FP_K = { head: PB, tree: "K1" };
  const s = stubs({
    "role:fleet-test-judge:r1": happy()["role:fleet-test-judge:r1"],
    "role:fleet-coder:r1": { status: "needs_human", reason: "frozen test contradicts AC1", changed_paths: null, suite_result: null, added_symbols: null, frozen_tests_red_at_start: null, obligations_done: null, test_conflict: CONFLICT },
    "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_tests", routed_findings: [f] },
    "role:fleet-test-judge:r2": { status: "ok", verdict: "revise", routed_findings: [f] },
    "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP_K },
    "role:fleet-test-judge:r3": { status: "ok", verdict: "revise", routed_findings: [f] },
    "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP_K },
    "role:fleet-test-writer:AC1:r3": { status: "ok", criterion_id: "AC1" },
    "hasher:post-writers:r3": { status: "ok", fingerprint: FP_K },
  });
  const out = await run(s, ARGS, UB);
  refused(out, "the coder named a test conflict");
  assert.match(out.result.reason, /^test rounds exhausted /);
});

// v610's update-branch fixture (personal profile; the PR is behind; update-branch moves it to D, the re-review
// requests changes, one coder round on D, the re-review approves), built unattended
const D = "d".repeat(40);
const C = "c".repeat(40);
const DEFAULT_CAPS = { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "never", update_branch: "never", ci_trigger: false, review_post: "none" };
const PERSONAL = Object.assign({}, DEFAULT_CAPS, { merge: "auto", update_branch: "once", ci_trigger: true });
const polOut = (over) => (p) => Object.assign({ status: "ok", reason: "read", profile: null, file: "/h/p.json", policy_sha256: null, caps: Object.assign({}, DEFAULT_CAPS), matched: "x", error: null, now: 1000, args: inputsOf(p).args }, over);
const BEHIND = (p) => {
  const a = inputsOf(p).args;
  return { status: "ok", reason: "b", mode: "merge", merged: false, auto_enabled: false, method: "squash", merge_sha: null, blocked: "behind", merge_state: "BEHIND", head: a[4], branch_deleted: null, error: null, args: a };
};
const RED = (p) => {
  const a = inputsOf(p).args;
  const u = "https://github.com/o/r/actions/runs/77/job/88";
  return { status: "ok", reason: "w", state: "red", checks: [{ name: "test", state: "FAILURE", bucket: "fail", url: u }], failed: [{ name: "test", url: u, run_id: "77", verified: true }], required: true, head: a[3], elapsed_s: 60, error: null, args: a };
};
const F1 = { id: "F1", severity: "blocking", category: "correctness", file: "src/x.py", line: 1, summary: "the merge broke x", evidence: "e" };
function upd(over) {
  const t = happy();
  t["infra:policy"] = polOut({ profile: "personal", caps: PERSONAL });
  t["infra:pr-merge"] = BEHIND;
  t["infra:pr-update"] = (p) => ({ status: "ok", reason: "u", mode: "update", updated: true, head: D, base: C, overlap: ["src/x.py"], error: null, args: inputsOf(p).args });
  Object.assign(t, {
    "hasher:update:u1": { status: "ok", fingerprint: { head: D, tree: "KU" }, hashes: HASHES, changed: ["src/x.py"] },
    "infra:review-paths:v2": { status: "ok", reason: "listed", changed_paths: ["src/x.py", "tests/test_a.py"] },
    "hasher:pre-review:v2": { status: "ok", fingerprint: { head: D, tree: "KU" } },
    "role:pr-review:v2": { status: "ok", reason: "broken", verdict: "changes_requested", findings: [F1], touches_gate: false, checked: [] },
    "hasher:fp-post:pr-review:v2": { status: "ok", fingerprint: { head: D, tree: "KU" } },
    "infra:review-cleanup:v2": { status: "ok", reason: "clean" },
    "role:fleet-coder:r2": { status: "ok", reason: "fixed", changed_paths: ["src/x.py"], suite_result: { command: "pytest", exit_code: 0 } },
    "hasher:post-coder:r2": { status: "ok", fingerprint: { head: D, tree: "K2" }, hashes: HASHES, changed: ["src/x.py"] },
    "role:fleet-code-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], suite_result: { command: "pytest", exit_code: 0 } },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: D, tree: "K2" } },
    "infra:push:p2": (p) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(p).approved_sha }),
    "role:fleet-pr-opener:p2": { status: "ok", reason: "updated", pr_url: "https://github.com/o/r/pull/7", pr_number: 7, created: false, template_used: null, gates_not_run_stated: true },
    "infra:review-paths:v3": { status: "ok", reason: "listed", changed_paths: ["src/x.py", "tests/test_a.py"] },
    "hasher:pre-review:v3": { status: "ok", fingerprint: { head: CSHA(2), tree: "K2" } },
    "role:pr-review:v3": { status: "ok", reason: "clean", verdict: "approve", findings: [], touches_gate: false, checked: [] },
    "hasher:fp-post:pr-review:v3": { status: "ok", fingerprint: { head: CSHA(2), tree: "K2" } },
    "infra:review-cleanup:v3": { status: "ok", reason: "clean" },
  });
  return Object.assign(t, over || {});
}

test("9.0.8 car 8 repair.judgment: a J_CI stop after update-branch is no rounds-exhausted stop: no repair, no decision", async () => {
  const s = upd({ "infra:ci-watch:w2": RED, "role:fleet-ci-classifier:w2": { status: "ok", reason: "c", checks: [{ name: "test", cause: "diff" }] } });
  const out = await run(s, ARGS, UB);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.match(out.result.reason, /^CI red after update-branch, caused by the diff/);
  assert.equal(out.result.stop_gate, "ci");
  assert.equal(out.result.stop_class, "judgment");
  assert.deepEqual(out.result.options, ["fix the failing checks on the PR by hand", "run plan again with the CI failure in the task text", "drop the task"]);
  assert.ok(!decisions(out).some((d) => /^repair\.judgment/.test(d)), decisions(out).join("\n"));
  assert.ok(!out.labels.includes("hasher:repair"));
});

test("9.0.8 car 8 repair.judgment: only a rounds-exhausted J_BUILD, J_FIX or J_CI stop: an unattended J_BASE stop stands with no decision", async () => {
  const out = await run(upd({ "role:pr-review:v3": { status: "ok", reason: "broken", verdict: "changes_requested", findings: [F1], touches_gate: false, checked: [] } }), ARGS, UB);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_class, "judgment");
  assert.match(out.result.reason, /review round u2 after update-branch requested changes again/);
  assert.deepEqual(out.result.options, ["run plan again on the new base", "fix the PR by hand", "drop the task"]);
  assert.ok(!decisions(out).some((d) => /^repair\.judgment/.test(d)), decisions(out).join("\n"));
  assert.ok(!out.labels.includes("hasher:repair"));
  // ruling 4 of #205: the repairable consts (r) are J_BUILD_R, J_FIX_R and J_CI_R, the same options as J_BUILD, J_FIX
  // and J_CI; each halt that names one is a rounds-exhausted stop (test or code rounds, review rounds, CI-fix rounds)
  const defs = SOURCE.split("\n").filter((l) => /^const J_[A-Z0-9_]+ = /.test(l));
  assert.deepEqual(defs.filter((l) => /\{ r: true \}\);$/.test(l)).map((l) => l.split(" ")[1]), ["J_BUILD_R", "J_FIX_R", "J_CI_R"]);
  assert.equal((SOURCE.match(/\{ r: true \}/g) || []).length, 3);
  const sites = [...SOURCE.matchAll(/halt\((?:[^,()]+\? J_BASE : )?(J_BUILD_R\(state\.branch\)|J_FIX_R|J_CI_R),\s*"needs_human",\s*("[^"]*")/g)].map((m) => m[1] + " " + m[2]);
  assert.deepEqual(sites, [
    'J_BUILD_R(state.branch) "code rounds exhausted ("',
    'J_FIX_R "review round "',
    'J_CI_R "CI still red after "',
    'J_CI_R "CI still red after "',
    'J_BUILD_R(state.branch) "test rounds exhausted ("',
    'J_BUILD_R(state.branch) "code rounds exhausted ("',
  ]);
  assert.match(SOURCE, /"review round " \+ reviews \+ " requested changes again: "/);
  // no other use
  const code = SOURCE.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.equal((code.match(/\bJ_(BUILD|FIX|CI)_R\b/g) || []).length, 6 + 3);
});

// review v1 and v2 request code changes; MAX_REVIEWS is 2, so review 2 stops J_FIX (the PR is open)
function reviewStop(over) {
  const h = happy();
  const OPEN7 = { status: "ok", reason: "updated", pr_url: "https://github.com/o/r/pull/7", pr_number: 7, created: false, template_used: null, gates_not_run_stated: true };
  const REV = (f) => ({ status: "ok", reason: "x", verdict: "changes_requested", findings: [f], touches_gate: false, checked: [] });
  const s0 = stubs();
  const s = Object.assign(s0, {
    "role:fleet-test-judge:r1": h["role:fleet-test-judge:r1"],
    "infra:review-paths:v2": { status: "ok", reason: "listed", changed_paths: ["src/x.py"] },
    "hasher:pre-review:v2": s0["hasher:pre-review:v1"],
    "hasher:fp-post:pr-review:v2": s0["hasher:pre-review:v1"],
    "infra:review-cleanup:v2": { status: "ok", reason: "clean" },
    "role:fleet-coder:r2": { status: "ok", reason: "done", changed_paths: ["src/x.py"], frozen_tests_red_at_start: true, suite_result: { command: "pytest", exit_code: 0 } },
    "hasher:post-coder:r2": { status: "ok", fingerprint: { head: CSHA(1), tree: "K2" }, hashes: HASHES },
    "role:fleet-code-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 } },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: CSHA(1), tree: "K2" } },
    "infra:push:p2": (p) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(p).approved_sha }),
    "role:fleet-pr-opener:p2": OPEN7,
    "role:pr-review:v1": REV({ id: "R2", severity: "blocking", category: "correctness", file: "src/x.py", line: 3, summary: "empty input passes", evidence: "ran x" }),
    "role:pr-review:v2": REV({ id: "R5", severity: "blocking", category: "correctness", file: "src/x.py", line: 7, summary: "still wrong", evidence: "e" }),
  });
  return Object.assign(s, over || {});
}

test("9.0.8 car 8 repair.judgment: a J_FIX stop is repairable, but refused with no agent headroom for a re-plan and a build of this size", async () => {
  const a = await run(reviewStop(), ARGS);
  assert.equal(a.result.reason, "review round 2 requested changes again: R5 src/x.py: still wrong");
  assert.deepEqual(a.result.options, ["fix the findings on the PR by hand", "run plan again with the findings in the task text", "drop the task"]);
  const out = await run(reviewStop(), ARGS, UB);
  assert.equal(out.result.reason, a.result.reason);
  assert.deepEqual(out.result.options, a.result.options);
  const d = decisions(out).filter((x) => /^repair\.judgment/.test(x));
  assert.equal(d.length, 1, d.join("\n"));
  assert.match(d[0], /^repair\.judgment: ask \(no agent headroom for a re-plan and a build of this size \(\d+ of 100 capped agents used\)\)$/);
  assert.ok(!out.labels.includes("hasher:repair"));
});

// ---------------------------------------------------------------- round 2 of #205 (main's rulings)

const atCap = (s, k) => onDists(s, (t) => t.split("const MAX_AGENTS=100;").join("const MAX_AGENTS=" + k + ";"));

test("9.0.8 #205 ruling 1: the rebuilt build's judge approves the tree the repair started from: the repaired stop stands (ADR-0645)", async () => {
  // the stop's worktree is the test tree T1, and the rebuilt build's writers produce T1 again
  const out = await run(stubs({ "hasher:repair": { status: "ok", fingerprint: { head: PB, tree: "T1" } } }), ARGS, UB);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "rounds");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.deepEqual(out.result.recover, { class: "judgment", action: "ask", options: J_BUILD_OPTS });
  assert.ok(out.result.gate_log.includes("test-judge r1 approved the tree the repair started from (T1): the repair changed nothing; its stop stands"), out.result.gate_log.join("\n"));
  assert.ok(decisions(out).some((d) => d.indexOf("repair.judgment: re-plan") === 0));
  // the rebuilt build ran up to that approval, and no further
  const L = out.build.labels;
  assert.ok(L.slice(L.indexOf("infra:replan-reset")).includes("role:fleet-test-judge:r1"));
  assert.ok(!L.slice(L.indexOf("infra:replan-reset")).some((l) => /^role:fleet-coder/.test(l)), L.join(", "));
});

test("9.0.8 #205 ruling 2: a stop of the repair's re-plan before its reset re-raises the repaired stop (worse() keeps a safety stop safety)", async () => {
  // the planner is a write step: its null is safety; the reason and options are the repaired stop's
  const p = await run(stubs({ "role:scope-and-plan:replan": null }), ARGS, UB);
  assert.equal(p.result.reason, NO_PROGRESS);
  assert.equal(p.result.stop_class, "safety");
  assert.equal(p.result.stop_gate, "rounds");
  assert.deepEqual(p.result.options, J_BUILD_OPTS);
  assert.ok(decisions(p).includes("repair.judgment: ask (the re-plan stopped before its reset: agent role:scope-and-plan:replan returned no result)"), decisions(p).join("\n"));
  assert.ok(!p.labels.includes("infra:replan-reset"));
  // plan-audit is read-only: its second null is transient, so the repaired judgment stop stands as it was
  const a = await run(stubs({ "role:plan-audit:replan": [null, null] }), ARGS, UB);
  assert.equal(a.result.reason, NO_PROGRESS);
  assert.equal(a.result.stop_class, "judgment");
  assert.deepEqual(a.result.options, J_BUILD_OPTS);
  assert.deepEqual(a.result.recover, { class: "judgment", action: "ask", options: J_BUILD_OPTS });
  assert.ok(decisions(a).includes("repair.judgment: ask (the re-plan stopped before its reset: agent role:plan-audit:replan returned no result)"), decisions(a).join("\n"));
});

test("9.0.8 #205 ruling 2: a stop at or after the reset (the intent judge of the re-plan's auto gates) keeps its own class", async () => {
  const out = await run(stubs({ "role:fleet-intent-judge:replan": [null, null] }), ARGS, UB);
  assert.ok(out.build.labels.includes("infra:replan-reset"));
  assert.equal(out.result.reason, "agent role:fleet-intent-judge:replan returned no result");
  assert.equal(out.result.stop_class, "transient");
  assert.ok(!decisions(out).some((d) => /^repair\.judgment: ask/.test(d)), decisions(out).join("\n"));
});

test("9.0.8 #205: the repair is refused after the held-out gate ran in this build", async () => {
  const ho = (p) => ({ status: "ok", reason: "ran", store: "ok", store_digest: inputsOf(p).held_out.sha256, results: [{ criterion: "AC1", index: 0, pass: true }] });
  const s = reviewStop({ "role:fleet-held-out-runner:r1": ho, "role:fleet-held-out-runner:r2": ho });
  atCap(s, 200);
  const out = await run(s, ARGS, UB);
  refused(out, "this build already ran the held-out gate");
  assert.equal(out.result.reason, "review round 2 requested changes again: R5 src/x.py: still wrong");
});

test("9.0.8 #205: retry.read never passes the agent cap: a null at the cap stops transient with a working handle", async () => {
  // with a cap of 28, infra:fleet-scan:push is the 28th capped agent of the build
  const s = happy();
  s["infra:fleet-scan:push"] = [null, s["infra:fleet-scan:push"]];
  atCap(s, 28);
  const out = await run(s, ARGS);
  assert.equal(out.result.reason, "agent infra:fleet-scan:push returned no result");
  assert.equal(out.result.stop_class, "transient");
  assert.equal(calls(out, "infra:fleet-scan:push").length, 1);
  assert.deepEqual(RL(out), []);
  assert.equal(out.result.recover.action, "rerun", JSON.stringify(out.result.recover));
  assert.equal(out.result.recover.args.mode, "build");
});

test("9.0.8 #205: retry.read is once per label (readRetry, extracted: no run dispatches one judge label twice)", () => {
  const src = /\nfunction readRetry\(label\) \{\n[\s\S]*?\n\}\n/.exec(SOURCE)[0];
  const edges = [];
  const mk = (st) => new Function("state", "capped", "edge", "MAX_AGENTS", "MAX_READ_RETRIES", src + "\nreturn readRetry;")(st, () => 0, (id, n) => edges.push(id + " " + n), 100, 3);
  const st = { stopLog: [], loop: { retries: 0, read: [] } };
  const rr = mk(st);
  assert.equal(rr("a"), true);
  assert.equal(rr("a"), false);
  assert.equal(rr("b"), true);
  assert.equal(rr("c"), true);
  assert.equal(rr("d"), false);
  assert.deepEqual(edges, ["retry.read 1", "retry.read 2", "retry.read 3"]);
  assert.equal(mk({ stopLog: ["safety"], loop: { retries: 0, read: [] } })("a"), false);
});

test("9.0.8 #205: a J_FIX repair on an open PR, under the headroom limit (cap raised to 200): the rebuilt commit goes on the PR head", async () => {
  const s = reviewStop({ "hasher:repair": { status: "ok", fingerprint: { head: CSHA(2), tree: "K2" } } });
  // the rebuilt build's review v1 approves its tree (K1, not the repair's K2)
  s["role:pr-review:v1"] = [s["role:pr-review:v1"], happy()["role:pr-review:v1"]];
  atCap(s, 200);
  const out = await run(s, ARGS, UB);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.includes("edge repair.judgment round 1: REVIEW -> REPLAN"), out.logs.join("\n"));
  assert.ok(decisions(out).some((d) => d.indexOf("plan_wrong: build (repair re-plan 1: the auto gates, then the build in this run; the PR is open: the new commits go on its head " + CSHA(2)) === 0), decisions(out).join("\n"));
});

// ---------------------------------------------------------------- round 3 of #205 (main's rulings)

const RUN2 = "n2-0000002";
function relaunch(args, rec) {
  const a = Object.assign({}, args, { run_nonce: RUN2 });
  delete a.checkpoint;
  delete a.freeze_digest;
  Object.assign(a, rec.args);
  if (a.mode === "build") delete a.input;
  return a;
}

test("9.0.8 #205 round 3: the automatic re-run of a repaired build still refuses an approval of the repair's start tree (sealed in the ref's history)", async () => {
  // run 1: the repair (start tree T9), then the rebuilt build's code judge returns null twice: transient, re-run
  const s = stubs({ "role:fleet-code-judge:r1": [null, null] });
  const first = await run(s, ARGS, UB);
  assert.equal(first.result.stop_class, "transient", first.result.reason);
  assert.equal(first.result.reason, "agent role:fleet-code-judge:r1 returned no result");
  assert.equal(first.result.recover.action, "rerun", JSON.stringify(first.result.recover));
  const ref = first.result.recover.args.plan_ref;
  assert.equal(ref.plan_commit, PC2, "the re-run builds the repair's ref");
  // run 2 (a fresh run: no state.repaired from run 1): the frozen resume's coder produces the start tree again
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + ref.plan_ref.replace(/\/plan$/, "/freeze")] = "T1";
  Object.assign(s, {
    "hasher:resume-frozen": { status: "ok", fingerprint: { head: PB, tree: "T9" }, hashes: h },
    "hasher:post-coder:r1": { status: "ok", fingerprint: { head: PB, tree: "T9" }, hashes: HASHES },
    "hasher:fp-post:code-judge:r1": { status: "ok", fingerprint: { head: PB, tree: "T9" } },
    "role:fleet-code-judge:r1": happy()["role:fleet-code-judge:r1"],
    // the build-mode :rerun gates of a ref this run did not confirm
    "hasher:pre-intent:rerun": INTENT["hasher:pre-intent"],
    "hasher:fp-post:intent:rerun": INTENT["hasher:fp-post:intent"],
    "role:fleet-intent-judge:rerun": INTENT["role:fleet-intent-judge"],
  });
  const out = await runOne(s, relaunch(Object.assign({}, ARGS, UB), first.result.recover));
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "judgment");
  assert.equal(out.result.stop_gate, "rounds");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.ok(out.result.gate_log.includes("code-judge r1 approved the tree the repair started from (T9): the repair changed nothing; its stop stands"), out.result.gate_log.join("\n"));
});

test("9.0.8 #205 round 3: a stop of the reset step keeps its own class and reason (the branch may have moved)", async () => {
  const out = await run(stubs({ "infra:replan-reset": null }), ARGS, UB);
  assert.equal(out.result.reason, "agent infra:replan-reset returned no result");
  assert.notEqual(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "safety");
  assert.ok(!decisions(out).some((d) => /^repair\.judgment: ask/.test(d)), decisions(out).join("\n"));
});

test("9.0.8 #205 round 3: the rebuilt build's code judge approves the repair's start tree: the repaired stop stands", async () => {
  // the repaired J_BUILD stop's worktree was K1, the tree the rebuilt build's coder writes again
  const out = await run(stubs({ "hasher:repair": { status: "ok", fingerprint: { head: PB, tree: "K1" } } }), ARGS, UB);
  assert.equal(out.result.reason, NO_PROGRESS);
  assert.equal(out.result.stop_class, "judgment");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.ok(out.result.gate_log.includes("code-judge r1 approved the tree the repair started from (K1): the repair changed nothing; its stop stands"), out.result.gate_log.join("\n"));
  assert.ok(!out.build.labels.slice(out.build.labels.indexOf("infra:replan-reset")).includes("infra:commit:r1"));
});

test("9.0.8 #205 round 3: a positive J_CI repair: CI still red after the CI-fix rounds re-plans; the rebuilt PR's CI is green", async () => {
  const s = stubs({ "role:fleet-test-judge:r1": happy()["role:fleet-test-judge:r1"], "hasher:repair": { status: "ok", fingerprint: { head: CSHA(1), tree: "KR" } } });
  ciFix(s, 2, "K1");
  s["infra:ci-watch:w1"] = [watchRed, watchGreen];
  s["infra:ci-watch:w2"] = watchRed;
  s["role:fleet-ci-classifier:w1"] = byDiff;
  s["role:fleet-ci-classifier:w2"] = byDiff;
  atCap(s, 200);
  const out = await run(s, ARGS, UB);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.includes("edge repair.judgment round 1: CI -> REPLAN"), out.logs.join("\n"));
  assert.ok(decisions(out).some((d) => d.indexOf("repair.judgment: re-plan (the ci stop") === 0), decisions(out).join("\n"));
  assert.ok(out.result.gate_log.some((l) => l.indexOf("repair verdict plan_wrong: CI still red after 1 CI-fix round(s) (no progress") === 0), out.result.gate_log.join("\n"));
});

// CI: a red watch the classifier blames on the diff (v906's fixture), and one CI-fix code round k on tree
function watchRed(p) {
  const a = inputsOf(p).args;
  return { status: "ok", reason: "w", state: "red", checks: [{ name: "test", state: "FAILURE", bucket: "fail", url: "https://github.com/o/r/actions/runs/77/job/88" }], failed: [{ name: "test", url: "https://github.com/o/r/actions/runs/77/job/88", run_id: "77", excerpt: "FAILED tests/test_a.py::test_x", verified: true }], required: true, head: a[3], elapsed_s: 60, error: null, args: a };
}
function watchGreen(p) {
  const a = inputsOf(p).args;
  return { status: "ok", reason: "watched", state: "green", checks: [{ name: "test", state: "SUCCESS", bucket: "pass", url: "https://github.com/o/r/actions/runs/11/job/12" }], failed: [], required: true, head: a[3], elapsed_s: 300, error: null, args: a };
}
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

test("9.0.8 #205 round 3: a resumed build of a repair's ref whose review approves the start tree (no code judge ran): the repaired stop stands", async () => {
  // run 1: the repair (start tree T9); the rebuilt build opens its PR, then the review returns null twice
  const s = stubs({ "role:pr-review:v1": [null, null] });
  let st = null;
  s["infra:state:pr_open:p1"] = (prompt) => {
    st = stateJsonOf(prompt);
    return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
  };
  const first = await run(s, ARGS, UB);
  assert.equal(first.result.reason, "agent role:pr-review:v1 returned no result");
  assert.equal(first.result.recover.action, "rerun", JSON.stringify(first.result.recover));
  assert.ok(st, "the rebuilt build wrote its pr_open run-state");
  // run 2 resumes at the review from that run-state, here naming the start tree as the approved code tree
  const x = Object.assign({}, st, { code_tree: "T9" });
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git["fleetref:refs/fleet/l42/freeze"] = "T1";
  Object.assign(s, {
    "infra:verify-plan": { ...happy()["infra:verify-plan"], head: x.approved_sha, commits_since: [{ sha: x.approved_sha, subject: "feat(thing): re-planned" }], changed_since: ["src/x.py", "tests/test_a.py"] },
    "infra:read-state": { status: "ok", reason: "read", exists: true, target: x.approved_sha, message: JSON.stringify(x), head: x.approved_sha, head_tree: "T9", clean: true },
    "hasher:resume": { status: "ok", fingerprint: { head: x.approved_sha, tree: "T9" }, hashes: h },
    "role:pr-review:v1": happy()["role:pr-review:v1"],
    "hasher:pre-intent:rerun": INTENT["hasher:pre-intent"],
    "hasher:fp-post:intent:rerun": INTENT["hasher:fp-post:intent"],
    "role:fleet-intent-judge:rerun": INTENT["role:fleet-intent-judge"],
  });
  const out = await runOne(s, relaunch(Object.assign({}, ARGS, UB), first.result.recover));
  assert.equal(out.result.reason, NO_PROGRESS, out.result.reason);
  assert.equal(out.result.stop_class, "judgment");
  assert.deepEqual(out.result.options, J_BUILD_OPTS);
  assert.ok(out.result.gate_log.includes("review v1 approved the tree the repair started from (T9): the repair changed nothing; its stop stands"), out.result.gate_log.join("\n"));
});
