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
import { ARGS, NONCE, PB, PC, PSHA, HASHES, H, HASHES_FLAT, CSHA, happy, run, runOne, inputsOf, noUnscripted, commitStub, SOURCE } from "./harness.mjs";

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
  // and a census agent's own null: the census step, never dispatch
  const n = happy();
  n["infra:gate-tools:preflight"] = null;
  const o2 = await runOne(n, ARGS);
  assert.equal(o2.labels.filter((l) => l.indexOf("infra:gate-tools:preflight") === 0).length, 1);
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
