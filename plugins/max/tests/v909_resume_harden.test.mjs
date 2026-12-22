// max 9.0.9 (yaadgaar #126, the resume-hardening car): #233, #237, #238, #239.
// - #233: saveState records the moved run-state ref in the frozen map a resumed coder round uses, so a resume after
//   the PR opened that reaches a CI-fix coder round sees no false run-state ref hash violation.
//
// Run: node --test plugins/max/tests/v909_resume_harden.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, PB, PC, NONCE, PSHA, HASHES, HASHES_FLAT, H, FP_K2, happy, run, runOne, inputsOf, stateJsonOf, commitStub, noUnscripted, sha256, canon } from "./harness.mjs";

const STATE_KEY = "fleetref:refs/fleet/y42/state";
const FREEZE_KEY = "fleetref:refs/fleet/y42/freeze";
const STATE_LABELS = ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1", "infra:state:reviewed:v1", "infra:state:written_back", "infra:state:ready", "infra:state:committed:r2", "infra:state:pushed:p2", "infra:state:reviewed:v2", "infra:state:written_back:resume", "infra:state:ready:resume", "infra:state:shipped", "infra:state:shipped:resume", "infra:state:committed:c1", "infra:state:pushed:c1"];
// every run-state write lands a new commit (the real state_write.py: a new state_sha each time); states[last_gate]
let shaN = 0;
function recording(s, states, shas) {
  for (const label of STATE_LABELS)
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      states[st.last_gate] = st;
      const sha = (++shaN).toString(16).padStart(40, "e");
      shas[st.last_gate] = sha;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: sha };
    };
  return s;
}

const ciRed = (p) => {
  const a = inputsOf(p).args;
  return { status: "ok", reason: "w", state: "red", checks: [{ name: "test", state: "FAILURE", bucket: "fail", url: "https://github.com/o/r/actions/runs/77/job/88" }], failed: [{ name: "test", url: "https://github.com/o/r/actions/runs/77/job/88", run_id: "77", excerpt: "FAILED tests/test_a.py::test_x", verified: true }], required: true, head: a[3], elapsed_s: 60, error: null, args: a };
};
// a happy build's run-state at gate, then a resume from it (real hasher:resume maps: the freeze ref and the state ref
// at the sha of that write), CI red caused by the diff: ci.fix takes a code round r2
async function resumeToCiFix(gate, over) {
  const states = {};
  const shas = {};
  const s = recording(happy(), states, shas);
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  assert.equal((await runOne(s, bargs)).result.status, "ok");
  const st = JSON.parse(JSON.stringify(states[gate]));
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git[FREEZE_KEY] = "T1";
  h.git[STATE_KEY] = shas[gate];
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: h };
  s["infra:push"] = (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha });
  s["infra:ci-watch:w1"] = ciRed;
  s["role:fleet-ci-classifier:w1"] = { status: "ok", reason: "c", checks: [{ name: "test", cause: "diff" }] };
  // the real hasher after the coder: no fleetref keys in the stub, so the harness adds the refs this run wrote
  s["hasher:post-coder:r2"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: "K2" }, hashes: HASHES };
  s["role:fleet-coder:r2"] = { status: "ok", reason: "done", changed_paths: ["src/x.py"], frozen_tests_red_at_start: true, suite_result: { command: "pytest", exit_code: 0 } };
  s["role:fleet-code-judge:r2"] = { status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { exit_code: 0 } };
  s["hasher:fp-post:code-judge:r2"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: "K2" } };
  if (over) over(s, st, shas);
  return { s, st, bargs, out: await runOne(s, bargs) };
}

for (const gate of ["pr_open", "reviewed", "written_back"])
  test("9.0.9 #233: a resume at " + gate + " whose CI is red on the diff runs a CI-fix coder round with no run-state ref hash violation", async () => {
    const { out } = await resumeToCiFix(gate);
    const bad = out.result.gate_log.filter((l) => /hash violation on run-state ref/.test(l));
    assert.deepEqual(bad, [], out.result.reason);
    assert.ok(out.labels.includes("role:fleet-coder:r2"), out.labels.join(", "));
    assert.ok(out.labels.includes("role:fleet-code-judge:r2"), out.result.reason + "\n" + out.labels.join(", "));
    assert.ok(!out.labels.includes("role:fleet-coder:r3"), out.result.reason + "\n" + out.labels.join(", "));
  });

test("9.0.9 #233: control: a resume at ready (no run-state write before the CI watch) runs the CI-fix coder round as on 9.0.8", async () => {
  // the real hasher sees the state ref where the ready write left it (this run wrote none to add)
  const { out } = await resumeToCiFix("ready", (s, st, shas) => {
    const h = JSON.parse(JSON.stringify(HASHES));
    h.git[FREEZE_KEY] = "T1";
    h.git[STATE_KEY] = shas.ready;
    s["hasher:post-coder:r2"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: "K2" }, hashes: h };
  });
  assert.deepEqual(out.result.gate_log.filter((l) => /hash violation/.test(l)), [], out.result.reason);
  assert.ok(out.labels.includes("role:fleet-code-judge:r2"), out.result.reason + "\n" + out.labels.join(", "));
});

// ---------------------------------------------------------------- #239: no handle in the re-plan window

const U = { ...ARGS, unattended: true };
const PC2 = "0123456789ab";
const CODE_PLAN = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC1", finding: "AC1 is wrong -- Proposed plan change: fix AC1" }], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 1 }, gates_not_run: [], obligations_check: [] };
const INTENT_OK = { status: "ok", reason: "matches the task", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "add a thing" } };
// v903's stubs: happy, the first plan's auto gates (unattended), and the re-plan's steps and auto gates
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
const UNADOPTED = "an in-run re-plan committed a new plan ref that this run did not adopt";

test("9.0.9 #239: a stop in the re-plan window after the old freeze returns no freeze_digest and no plan_ref; recover stays none", async () => {
  for (const label of ["hasher:pre-intent:replan", "role:fleet-intent-judge:replan"]) {
    const s = stubs({ "role:fleet-code-judge:r1": CODE_PLAN });
    s[label] = null;
    const out = await runOne(s, U);
    assert.equal(out.result.status, "failed", label + ": " + out.result.reason);
    assert.equal(out.result.stop_class, "transient", label);
    // the old build froze, and the re-plan sealed its new ref
    assert.ok(out.labels.includes("hasher:freeze:f1"), label + ": " + out.labels.join(", "));
    assert.ok(out.labels.includes("infra:replan-reset"), label + ": " + out.labels.join(", "));
    assert.equal(out.result.freeze_digest, undefined, label);
    assert.equal(out.result.plan_ref, undefined, label + ": " + JSON.stringify(out.result.plan_ref));
    assert.deepEqual(out.result.recover, { class: "transient", action: "none", why: UNADOPTED }, label);
    // the handle 9.0.8 returned: the superseded ref (and its freeze); the plan ref moved to the re-plan's seal, so a
    // build of it stops at load
    const old = { branch: "fleet/y42-add-thing", plan_commit: PC, plan_ref: "refs/fleet/y42/plan", ref_sha256: sha256(s.__store[PC]), repo: "/r" };
    s[label] = happy()[label] || INTENT_OK;
    const r = await runOne(s, { mode: "build", plan_ref: old, date: ARGS.date, project: "o/r" });
    assert.equal(r.result.status, "needs_human", label + ": " + r.result.reason);
    assert.match(r.result.reason, /^plan ref missing or changed; re-run plan \(refs\/fleet\/y42\/plan /, label);
  }
});

test("9.0.9 #239: control: the same null step before any re-plan (no window) still returns the freeze handle", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": CODE_PLAN });
  s["role:fleet-coder:r1"] = null;
  const out = await runOne(s, U);
  assert.match(out.result.reason, /role:fleet-coder:r1 returned no result/);
  assert.ok(!out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  assert.match(out.result.freeze_digest, /^[0-9a-f]{64}$/);
  assert.ok(out.result.plan_ref, "the freeze's plan ref");
});

// ---------------------------------------------------------------- #238: the re-plan reset clears the milestone

const RUN2 = "n2-0000002";
// the skill's re-launch (v890): the stopped launch's args minus checkpoint and freeze_digest, a fresh nonce, the recover args
function relaunch(args, rec) {
  const a = Object.assign({}, args, { run_nonce: RUN2 });
  delete a.checkpoint;
  delete a.freeze_digest;
  Object.assign(a, rec.args);
  if (a.mode === "build") delete a.input;
  return a;
}
// the workspace refuses a dirty tree (the real step 6 does): only a frozen resume passes (v907)
const strictWorkspace = (s) => {
  const o = s.workspace;
  s.workspace = (p, opts) => (inputsOf(p).frozen_resume === true ? (typeof o === "function" ? o(p, opts) : o) : { status: "needs_human", reason: "the worktree is not clean" });
  return s;
};
const APPROVE = { status: "ok", reason: "ok", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 }, gates_not_run: [], obligations_check: [] };
const HOOK_NO = { status: "ok", reason: "hook", push_result: "hook_rejected", exit_code: 1, hook_tail: "nope" };
// unattended plan launch: code round 1 commits (run-state committed), the pre-push hook rejects the push, code round 2's
// judge says plan_wrong: the re-plan resets the branch to plan_base and the rebuilt build runs in this run; its code
// judge (round 1 of the rebuilt build) returns no result after the coder wrote: a transient stop after the new freeze
function pushHookReplan() {
  const states = {};
  const s = stubs({
    "role:fleet-code-judge:r1": [APPROVE, null],
    "infra:push": [HOOK_NO, { status: "ok", reason: "pushed", push_result: "ok", remote_head: null }],
    "role:fleet-coder:r2": { status: "ok", reason: "done", changed_paths: ["src/x.py"] },
    "hasher:post-coder:r2": { status: "ok", fingerprint: { head: "c000001", tree: "K2" }, hashes: HASHES },
    "role:fleet-code-judge:r2": CODE_PLAN,
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: "c000001", tree: "K2" } },
    "hasher:freeze:f1": { status: "ok", fingerprint: { head: PB, tree: "T1" } },
    "hasher:post-coder:r1": { status: "ok", fingerprint: { head: PB, tree: "K1" } },
  });
  const w = s["infra:state:committed:r1"];
  s["infra:state:committed:r1"] = (prompt, opts) => {
    const st = stateJsonOf(prompt);
    states[st.last_gate] = st;
    return typeof w === "function" ? w(prompt, opts) : w || { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
  };
  return { s, states };
}

test("9.0.9 #238: a transient stop after a re-planned build's freeze, when the superseded build wrote a run-state, offers the frozen resume; the re-run passes a strict workspace", async () => {
  const { s, states } = pushHookReplan();
  const out = await runOne(s, U);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /role:fleet-code-judge:r1 returned no result/);
  assert.ok(out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  assert.equal(states.committed.plan_commit, PC);
  const pr = out.result.plan_ref;
  assert.equal(pr.plan_commit, PC2);
  // 9.0.8: none ("a coder or test writer ran after the run-state committed": the superseded build's milestone)
  assert.deepEqual(out.result.recover, { class: "transient", action: "rerun", args: { mode: "build", plan_ref: pr, confirm: "auto", freeze_digest: out.result.freeze_digest, rerun_of: NONCE } });
  // the re-run: the run-state ref still holds the superseded build's committed state, HEAD is plan_base (ignored);
  // the worktree is dirty (the coder's work on the new freeze tree): only a frozen resume passes the workspace
  strictWorkspace(s);
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: states.committed.approved_sha, message: JSON.stringify(states.committed), head: PB, head_tree: "K1", clean: false };
  const h = H(HASHES_FLAT);
  h.git[FREEZE_KEY] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: h };
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: [], added: [] };
  s["role:fleet-code-judge:r1"] = APPROVE;
  s["infra:push"] = (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha });
  for (const [k, v] of Object.entries(stubs())) if (/:replan$/.test(k)) s[k.replace(/:replan$/, ":rerun")] = v;
  const bargs = { mode: "build", plan_ref: pr, date: ARGS.date, project: "o/r" };
  const r = await runOne(s, relaunch(bargs, out.result.recover));
  assert.equal(r.result.status, "ok", r.result.reason + "\n" + r.labels.join(", "));
  assert.equal(r.result.resumed_at, "frozen");
  assert.ok(r.result.gate_log.some((l) => /^stale run-state of plan abc1234def0 ignored/.test(l)), r.result.gate_log.join("\n"));
});

test("9.0.9 #238: a stop in a rebuilt build before its writers, after the superseded build's coder wrote, re-runs the rebuilt ref from the start (the reset left a clean tree)", async () => {
  const pw = happy()["hasher:pre-writers:r1"];
  const s = stubs({ "role:fleet-code-judge:r1": [CODE_PLAN, APPROVE], "hasher:pre-writers:r1": [pw, null], "hasher:freeze:f1": { status: "ok", fingerprint: { head: PB, tree: "T1" } }, "hasher:post-coder:r1": { status: "ok", fingerprint: { head: PB, tree: "K1" } } });
  const out = await runOne(s, U);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /hasher:pre-writers:r1 returned no result/);
  assert.ok(out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  const pr = out.result.plan_ref;
  assert.equal(pr.plan_commit, PC2);
  // 9.0.8: none ("the test writers wrote before the freeze": the superseded build's coder's dirty mark)
  assert.deepEqual(out.result.recover, { class: "transient", action: "rerun", args: { mode: "build", plan_ref: pr, confirm: "auto", rerun_of: NONCE } });
  // the re-run builds the rebuilt ref from the start (the worktree is clean: no frozen resume)
  s["hasher:pre-writers:r1"] = pw;
  s["role:fleet-code-judge:r1"] = APPROVE;
  for (const [k, v] of Object.entries(stubs())) if (/:replan$/.test(k)) s[k.replace(/:replan$/, ":rerun")] = v;
  const r = await runOne(s, relaunch({ mode: "build", plan_ref: pr, date: ARGS.date, project: "o/r" }, out.result.recover));
  assert.equal(r.result.status, "ok", r.result.reason + "\n" + r.labels.join(", "));
  assert.equal(r.result.resumed_at, undefined);
  assert.ok(r.labels.includes("role:fleet-test-writer:AC1:r1") && r.labels.includes("infra:commit:r1"), r.labels.join(", "));
});

const REVIEW_PLAN = { status: "ok", reason: "plan conflict", verdict: "changes_requested", findings: [{ id: "R1", severity: "blocking", category: "correctness", file: "src/x.py", line: 3, summary: "the fix contradicts frozen test tests/test_a.py", evidence: "AC1 says 4", target: "plan" }], touches_gate: false, checked: ["diff"] };
// v740 resumedQ4: a build resumed at pr_open (unattended): the review targets the plan; the re-plan of the open PR is
// built in that run (opt.prHead: its first commit goes on the PR's head)
async function resumedReplan(over) {
  const states = {};
  const s = stubs();
  for (const label of ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1", "infra:state:reviewed:v1", "infra:state:written_back", "infra:state:shipped"])
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      if (!states[st.last_gate]) states[st.last_gate] = st;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    };
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  assert.equal((await runOne(s, bargs)).result.status, "ok");
  const x = states.pr_open;
  s["infra:verify-plan"] = [{ ...happy()["infra:verify-plan"], head: x.approved_sha, commits_since: [{ sha: x.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] }, happy()["infra:verify-plan"]];
  s["infra:read-state"] = [{ status: "ok", reason: "read", exists: true, target: x.approved_sha, message: JSON.stringify(x), head: x.approved_sha, head_tree: x.code_tree, clean: true }, happy()["infra:read-state"]];
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git[FREEZE_KEY] = "T1";
  s["hasher:resume"] = { status: "ok", fingerprint: { head: x.approved_sha, tree: x.code_tree }, hashes: h };
  s["role:pr-review:v1"] = [REVIEW_PLAN, happy()["role:pr-review:v1"]];
  s["infra:replan-reset"] = { status: "ok", reason: "reset", head: PB, superseded_head: x.approved_sha };
  s["hasher:freeze:f1"] = { status: "ok", fingerprint: { head: PB, tree: "T1" } };
  s["hasher:post-coder:r1"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  Object.assign(s, over || {});
  return { out: await runOne(s, { ...bargs, unattended: true }), head: x.approved_sha, s, bargs, x };
}
const PR_BLOCK = "the rebuilt build of an open PR's re-plan has no run-state yet: a re-run commits off the PR's head, and its push is no fast-forward; finish it by hand on the PR branch, or re-plan it again";

test("9.0.9 #238: a stop in the rebuilt build of an open PR's re-plan, before its first run-state, has no re-run (recover none)", async () => {
  // before the writers: 9.0.8 offered a re-run of the rebuilt ref (the stale pr_open milestone, no dirty mark)
  const pre = await resumedReplan({ "hasher:pre-writers:r1": null });
  assert.equal(pre.out.result.stop_class, "transient", pre.out.result.reason);
  assert.ok(pre.out.labels.includes("infra:replan-reset"), pre.out.labels.join(", "));
  assert.deepEqual(pre.out.result.recover, { class: "transient", action: "none", why: PR_BLOCK });
  // after the new freeze and the coder: 9.0.8 gave none too, for the stale milestone ("ran after the run-state pr_open")
  const post = await resumedReplan({ "role:fleet-code-judge:r1": null });
  assert.equal(post.out.result.stop_class, "transient", post.out.result.reason);
  assert.ok(post.out.labels.includes("hasher:freeze:f1"), post.out.labels.join(", "));
  assert.deepEqual(post.out.result.recover, { class: "transient", action: "none", why: PR_BLOCK });
});

test("9.0.9 #238: control: the re-run 9.0.8 offered there commits the rebuilt tree off the open PR's head, so its push is no fast-forward", async () => {
  const { out, s, bargs, x } = await resumedReplan({ "hasher:pre-writers:r1": null });
  // 9.0.9 (#242): the stop returns no handle; the rebuilt ref, from the store as sealed
  assert.equal(out.result.plan_ref, undefined, JSON.stringify(out.result.plan_ref));
  assert.equal(out.result.freeze_digest, undefined);
  const pr = Object.assign({}, bargs.plan_ref, { plan_commit: PC2, ref_sha256: sha256(s.__store[PC2]) });
  // the re-run: the run-state ref holds the superseded build's pr_open state, HEAD is plan_base (ignored); origin's
  // branch is the PR's head x.approved_sha, so a push of a commit that does not descend from it is refused (push.py non_ff)
  s["hasher:pre-writers:r1"] = happy()["hasher:pre-writers:r1"];
  s["infra:verify-plan"] = happy()["infra:verify-plan"];
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: x.approved_sha, message: JSON.stringify(x), head: PB, head_tree: "T0", clean: true };
  for (const [k, v] of Object.entries(stubs())) if (/:replan$/.test(k)) s[k.replace(/:replan$/, ":rerun")] = v;
  const parents = [];
  const c = s["infra:commit:r1"];
  s["infra:commit:r1"] = (p, o) => (parents.push(inputsOf(p).parent || null), typeof c === "function" ? c(p, o) : c);
  s["infra:push"] = (p) => (parents[parents.length - 1] === x.approved_sha ? { status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(p).approved_sha } : { status: "ok", reason: "rejected", push_result: "non_ff", exit_code: 1, hook_tail: "" });
  const r = await runOne(s, relaunch(bargs, { args: { mode: "build", plan_ref: pr, confirm: "auto", rerun_of: NONCE } }));
  assert.deepEqual(parents, [null], r.labels.join(", "));
  assert.match(r.result.reason, /^infra:push: push_result "non_ff"/);
  assert.ok(!r.labels.includes("role:fleet-pr-opener"), r.labels.join(", "));
});

// ---------------------------------------------------------------- #237: the 8.7.0 named checks need a handle

// adds n output tokens to the budget once, when the agent of label returns (v907)
function spendAt(s, label, n) {
  let total = 0;
  s.__budget = { total: null, spent: () => total, remaining: () => Infinity };
  const o = s[label];
  s[label] = (p, opts) => {
    total += n;
    return typeof o === "function" ? o(p, opts) : o;
  };
  return s;
}
const testFinding = { target: "tests", criterion: "AC1", finding: "wrong expectation" };
const buildArgs = (plan) => {
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: plan.result.plan_ref });
  delete b.input;
  return b;
};

test("9.0.9 #237: test round 4 after the writers changed frozen tests is not checked; the run stops at the PUSH entry, whose run-state resumes", async () => {
  // code judge r1 fix_tests; the judge-first round 2 and the writers' round 3 revise; round 4 approves; re-freeze f2
  const s = happy({
    script: {
      "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_tests", routed_findings: [testFinding] },
      "role:fleet-test-judge:r2": { status: "ok", verdict: "revise", routed_findings: [testFinding] },
      "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K1" } },
      "role:fleet-test-writer:AC1:r3": { status: "ok", criterion_id: "AC1" },
      "hasher:post-writers:r3": { status: "ok", fingerprint: { head: PB, tree: "M3" }, changed: ["tests/test_a.py"], hashes: HASHES },
      "role:fleet-test-judge:r3": { status: "ok", verdict: "revise", routed_findings: [{ target: "tests", criterion: "AC1", finding: "still the wrong expectation for 0" }] },
      "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: { head: PB, tree: "M3" } },
      "role:fleet-test-writer:AC1:r4": { status: "ok", criterion_id: "AC1" },
      "hasher:post-writers:r4": { status: "ok", fingerprint: { head: PB, tree: "M4" }, changed: ["tests/test_a.py"], hashes: HASHES },
      "role:fleet-test-judge:r4": { status: "ok", verdict: "approve", routed_findings: [] },
      "hasher:fp-post:test-judge:r4": { status: "ok", fingerprint: { head: PB, tree: "M4" } },
      "hasher:freeze:f2": { status: "ok", fingerprint: { head: PB, tree: "M4" }, hashes: HASHES },
      "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
      "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: HASHES },
      "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
      "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
    },
  });
  const committed = [];
  s["infra:state:committed:r2"] = (p) => (committed.push(stateJsonOf(p)), { status: "ok", reason: "written", head: inputsOf(p).expected_head, state_sha: "f".repeat(40) });
  const plan = await runOne(s, ARGS);
  spendAt(s, "role:fleet-test-judge:r3", 1600000);
  const out = await runOne(s, buildArgs(plan));
  // 9.0.8: "... spent before test round 4", with the f1 freeze_digest a frozen resume refuses (the writers changed frozen tests)
  assert.doesNotMatch(out.result.reason, /before test round 4/);
  assert.equal(out.result.stop_gate, "budget", out.result.reason);
  assert.match(out.result.reason, /^run budget: 1600000 output tokens of 1500000 spent before the PUSH state$/);
  assert.ok(out.labels.includes("role:fleet-test-writer:AC1:r4") && out.labels.includes("infra:commit:r2"), out.labels.join(", "));
  // the handle: the committed run-state; the re-run (budget lifted) resumes at the push (v907's PUSH-entry proof)
  const st = committed[0];
  assert.equal(st.last_gate, "committed");
  delete s.__budget;
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git[FREEZE_KEY] = "T1";
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: h };
  const r = await runOne(s, buildArgs(plan));
  noUnscripted(r);
  assert.equal(r.result.status, "ok", r.result.reason);
  assert.equal(r.result.resumed_at, "push");
});

test("9.0.9 #237: code round 3 after a re-freeze is not checked; the run stops at the PUSH entry after the committed run-state", async () => {
  const fixCode = { status: "ok", verdict: "fix_code", routed_findings: [{ target: "code", criterion: "AC1", finding: "x" }] };
  const s = happy({
    script: {
      "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_tests", routed_findings: [testFinding] },
      "role:fleet-test-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
      "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K1" } },
      "hasher:freeze:f2": { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: HASHES },
      "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
      "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: HASHES },
      "role:fleet-code-judge:r2": fixCode,
      "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
      "role:fleet-coder:r3": { status: "ok", changed_paths: ["src/x.py"] },
      "hasher:post-coder:r3": { status: "ok", fingerprint: { head: PB, tree: "K3" }, hashes: HASHES },
      "role:fleet-code-judge:r3": { status: "ok", verdict: "approve", routed_findings: [] },
      "hasher:fp-post:code-judge:r3": { status: "ok", fingerprint: { head: PB, tree: "K3" } },
    },
  });
  const plan = await runOne(s, ARGS);
  spendAt(s, "role:fleet-code-judge:r2", 1600000);
  const out = await runOne(s, buildArgs(plan));
  // 9.0.8: "... spent before code round 3", with a refrozen freeze_digest a frozen resume refuses
  assert.doesNotMatch(out.result.reason, /before code round 3/);
  assert.match(out.result.reason, /^run budget: 1600000 output tokens of 1500000 spent before the PUSH state$/);
  assert.ok(out.labels.includes("role:fleet-coder:r3") && out.labels.includes("infra:commit:r3"), out.labels.join(", "));
});

// v610 upd(): personal profile; the green PR is behind; update-branch moves it to D with an overlap; the re-review v2
// requests changes; one coder round r2 on D commits C2; the re-review v3 approves; CI green; merge
const D = "d".repeat(40);
const C = "c".repeat(40);
const C2 = "c000002";
const CAPS_U = { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "auto", update_branch: "once", ci_trigger: true, review_post: "none" };
const F1 = { id: "F1", severity: "blocking", category: "correctness", file: "src/x.py", line: 1, summary: "the merge broke x", evidence: "e" };
function upd() {
  const t = happy();
  t["infra:policy"] = (p) => ({ status: "ok", reason: "read", profile: "personal", file: "/h/p.json", policy_sha256: null, caps: Object.assign({}, CAPS_U), matched: "x", error: null, now: 1000, args: inputsOf(p).args });
  t["infra:pr-merge"] = (p) => {
    const a = inputsOf(p).args;
    return { status: "ok", reason: "b", mode: "merge", merged: false, auto_enabled: false, method: "squash", merge_sha: null, blocked: "behind", merge_state: "BEHIND", head: a[4], branch_deleted: null, error: null, args: a };
  };
  t["infra:pr-update"] = (p) => ({ status: "ok", reason: "u", mode: "update", updated: true, head: D, base: C, overlap: ["src/x.py"], error: null, args: inputsOf(p).args });
  return Object.assign(t, {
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
    "hasher:pre-review:v3": { status: "ok", fingerprint: { head: C2, tree: "K2" } },
    "role:pr-review:v3": { status: "ok", reason: "clean", verdict: "approve", findings: [], touches_gate: false, checked: [] },
    "hasher:fp-post:pr-review:v3": { status: "ok", fingerprint: { head: C2, tree: "K2" } },
    "infra:review-cleanup:v3": { status: "ok", reason: "clean" },
  });
}

test("9.0.9 #237 residual (main ruled): the review check after update-branch still stops, with no handle (no later stop has one)", async () => {
  const base = await run(upd(), ARGS);
  assert.equal(base.result.status, "ok", base.result.reason);
  const out = await run(spendAt(upd(), "infra:pr-update", 1600000), ARGS);
  assert.equal(out.result.stop_gate, "budget", out.result.reason);
  assert.match(out.result.reason, /^run budget: 1600000 output tokens of 1500000 spent before the review v2$/);
  assert.equal(out.result.recover.action, "none");
});


// ---------------------------------------------------------------- #205 review: a malformed history.repaired

// the sealed plan ref rewritten in the store (resealed: a good seal and ref_sha256), as v8102; returns the tiny ref
function reseal(s, tiny, fn) {
  const content = s.__store[tiny.plan_commit];
  const o = JSON.parse(content);
  fn(o);
  delete o.seal;
  o.seal = sha256(canon(o));
  const next = JSON.stringify(o) + (content.endsWith("\n") ? "\n" : "");
  s.__store[tiny.plan_commit] = next;
  return Object.assign({}, tiny, { ref_sha256: sha256(next) });
}
const GOOD_REPAIRED = { status: "needs_human", reason: "code rounds exhausted (3) without code-judge approval", gate: "rounds", options: ["re-plan", "fix by hand"], tree: "T9" };

test("9.0.9 #205 review: a sealed, well-formed history.repaired loads; a malformed one is the safety stop plan ref missing or changed", async () => {
  const ok = happy();
  const p0 = await runOne(ok, ARGS);
  const good = await runOne(ok, { mode: "build", plan_ref: reseal(ok, p0.result.plan_ref, (o) => (o.history.repaired = GOOD_REPAIRED)), date: ARGS.date, project: "o/r" });
  assert.equal(good.result.status, "ok", good.result.reason);
  const cases = [
    ["null", null, "is not a repair record"],
    ["an array", [], "is not a repair record"],
    ["an extra key", Object.assign({}, GOOD_REPAIRED, { seq: 1 }), "is not a repair record"],
    ["a missing key", (({ tree, ...r }) => r)(GOOD_REPAIRED), "is not a repair record"],
    ["another status", Object.assign({}, GOOD_REPAIRED, { status: "failed" }), "has a bad status, reason, gate or tree"],
    ["an empty reason", Object.assign({}, GOOD_REPAIRED, { reason: "" }), "has a bad status, reason, gate or tree"],
    ["an unknown gate", Object.assign({}, GOOD_REPAIRED, { gate: "nope" }), "has a bad status, reason, gate or tree"],
    ["no tree", Object.assign({}, GOOD_REPAIRED, { tree: null }), "has a bad status, reason, gate or tree"],
    ["one option", Object.assign({}, GOOD_REPAIRED, { options: ["re-plan"] }), "has bad options"],
    ["four options", Object.assign({}, GOOD_REPAIRED, { options: ["a", "b", "c", "d"] }), "has bad options"],
    ["a non-string option", Object.assign({}, GOOD_REPAIRED, { options: ["a", 1] }), "has bad options"],
  ];
  for (const [what, v, why] of cases) {
    const s = happy();
    const plan = await runOne(s, ARGS);
    const tiny = reseal(s, plan.result.plan_ref, (o) => (o.history.repaired = v));
    const b = await runOne(s, { mode: "build", plan_ref: tiny, date: ARGS.date, project: "o/r" });
    assert.equal(b.result.status, "needs_human", what + ": " + b.result.reason);
    assert.equal(b.result.stop_class, "safety", what);
    assert.equal(b.result.reason, "plan ref missing or changed; re-run plan (" + tiny.plan_ref + " history.repaired " + why + ")", what);
    assert.ok(!b.calls.some((c) => /^role:/.test(c.label)), what + ": no role ran");
  }
});

// ---------------------------------------------------------------- #241: the window opens at the plan ref write

test("9.0.9 #241: a stop in the re-plan's ref verify (after its plan ref write) returns no old freeze handle; recover none", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": CODE_PLAN });
  s["infra:verify-plan-commit:replan"] = null;
  const out = await runOne(s, U);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /infra:verify-plan-commit:replan returned no result/);
  assert.ok(out.labels.includes("infra:commit-plan:replan"), out.labels.join(", "));
  assert.equal(out.result.freeze_digest, undefined);
  assert.equal(out.result.plan_ref, undefined, JSON.stringify(out.result.plan_ref));
  assert.deepEqual(out.result.recover, { class: "transient", action: "none", why: UNADOPTED });
});

test("9.0.9 #241 (review of #206): a null plan-ref commit step (no write reported) keeps the old handles; a frozen re-run with them passes a strict workspace and ships", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": CODE_PLAN });
  s["infra:commit-plan:replan"] = null;
  const out = await runOne(s, U);
  assert.match(out.result.reason, /infra:commit-plan:replan/);
  assert.ok(!out.labels.includes("infra:verify-plan-commit:replan"), out.labels.join(", "));
  assert.match(out.result.freeze_digest, /^[0-9a-f]{64}$/);
  assert.equal(out.result.plan_ref.plan_commit, PC);
  // the plan ref did not move: a frozen build of the old handles goes on from the coder's work (a dirty tree)
  strictWorkspace(s);
  const h = H(HASHES_FLAT);
  h.git[FREEZE_KEY] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: h };
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: [], added: [] };
  s["role:fleet-code-judge:r1"] = APPROVE;
  const r = await runOne(s, relaunch({ mode: "build", plan_ref: out.result.plan_ref, date: ARGS.date, project: "o/r" }, { args: { freeze_digest: out.result.freeze_digest } }));
  assert.equal(r.result.status, "ok", r.result.reason + "\n" + r.labels.join(", "));
  assert.equal(r.result.resumed_at, "frozen");
});

test("9.0.9 #241: control: a stop in the re-plan before its plan ref write keeps the freeze handle and its re-run", async () => {
  const s = stubs({ "role:fleet-code-judge:r1": CODE_PLAN });
  s["infra:stage-plan:replan"] = null;
  const out = await runOne(s, U);
  assert.match(out.result.reason, /infra:stage-plan:replan returned no result/);
  assert.ok(!out.labels.includes("infra:commit-plan:replan"), out.labels.join(", "));
  assert.match(out.result.freeze_digest, /^[0-9a-f]{64}$/);
  assert.equal(out.result.plan_ref.plan_commit, PC);
});

// ---------------------------------------------------------------- #243: a re-freeze of the superseded build

test("9.0.9 #243: after a superseded build re-froze, the rebuilt build's first freeze is no re-freeze: its frozen resume is offered and passes a strict workspace", async () => {
  const s = stubs({
    "role:fleet-code-judge:r1": [{ status: "ok", verdict: "fix_tests", routed_findings: [testFinding] }, null, null],
    "role:fleet-test-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K1" } },
    "hasher:freeze:f2": { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: HASHES },
    "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
    "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: HASHES },
    "role:fleet-code-judge:r2": CODE_PLAN,
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
    // fresh maps on every call (the harness adds the refs this run wrote, the freeze ref of each build's freeze)
    "hasher:freeze:f1": () => ({ status: "ok", fingerprint: { head: PB, tree: "T1" }, hashes: JSON.parse(JSON.stringify(HASHES)) }),
    "hasher:post-coder:r1": () => ({ status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: JSON.parse(JSON.stringify(HASHES)) }),
  });
  // a plan launch, then the unattended build (one run of both would pass the agent cap)
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r", unattended: true };
  const out = await runOne(s, bargs);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /role:fleet-code-judge:r1 returned no result/);
  assert.ok(out.labels.includes("hasher:freeze:f2") && out.labels.includes("infra:replan-reset"), out.labels.join(", "));
  const pr = out.result.plan_ref;
  assert.equal(pr.plan_commit, PC2);
  // 9.0.8: none ("the frozen tests changed after the freeze": the superseded build's re-freeze log), and a refrozen digest
  assert.deepEqual(out.result.recover, { class: "transient", action: "rerun", args: { mode: "build", plan_ref: pr, confirm: "auto", freeze_digest: out.result.freeze_digest, rerun_of: NONCE } });
  strictWorkspace(s);
  const h = H(HASHES_FLAT);
  h.git[FREEZE_KEY] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: h };
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: [], added: [] };
  s["role:fleet-code-judge:r1"] = APPROVE;
  for (const [k, v] of Object.entries(stubs())) if (/:replan$/.test(k)) s[k.replace(/:replan$/, ":rerun")] = v;
  const r = await runOne(s, relaunch(bargs, out.result.recover));
  assert.equal(r.result.status, "ok", r.result.reason + "\n" + r.labels.join(", "));
  assert.equal(r.result.resumed_at, "frozen");
  // the run's stats keep the superseded build's re-freeze
  assert.equal(out.result.refreeze_log.length, 1);
});

// ---------------------------------------------------------------- #242: a plan_ref that survives a dirty-tree block

test("9.0.9 #242: a stop after the writers wrote, before the freeze, of a build that adopted its own sealed ref: plan_ref stays, and recover says the hand step", async () => {
  const s = stubs({ "role:fleet-test-judge:r1": [null, null] });
  const out = await runOne(s, U);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /role:fleet-test-judge:r1 returned no result/);
  assert.equal(out.result.freeze_digest, undefined);
  assert.equal(out.result.plan_ref.plan_commit, PC);
  assert.deepEqual(out.result.recover, { class: "transient", action: "none", why: "the test writers wrote before the freeze; clean the worktree by hand, then build with plan_ref and without freeze_digest" });
  // the hand step: the worktree cleaned, a build of that plan_ref (confirm auto: no human confirmed it) goes through
  s["role:fleet-test-judge:r1"] = happy()["role:fleet-test-judge:r1"];
  for (const [k, v] of Object.entries(stubs())) if (/:replan$/.test(k)) s[k.replace(/:replan$/, ":rerun")] = v;
  for (const k of ["hasher:pre-intent", "hasher:fp-post:intent", "role:fleet-intent-judge"]) s[k + ":rerun"] = s[k];
  const r = await runOne(s, relaunch({ mode: "build", plan_ref: out.result.plan_ref, date: ARGS.date, project: "o/r", unattended: true }, { args: { confirm: "auto" } }));
  assert.equal(r.result.status, "ok", r.result.reason + "\n" + r.labels.join(", "));
});

// ---------------------------------------------------------------- review of #206: update-branch with no run-state since

test("9.0.9 (review of #206): a stop after update-branch with no run-state written since (the CI re-watch) returns no handle", async () => {
  const s = happy();
  s["infra:policy"] = (p) => ({ status: "ok", reason: "read", profile: "personal", file: "/h/p.json", policy_sha256: null, caps: Object.assign({}, CAPS_U), matched: "x", error: null, now: 1000, args: inputsOf(p).args });
  s["infra:pr-merge"] = (p) => {
    const a = inputsOf(p).args;
    return { status: "ok", reason: "b", mode: "merge", merged: false, auto_enabled: false, method: "squash", merge_sha: null, blocked: "behind", merge_state: "BEHIND", head: a[4], branch_deleted: null, error: null, args: a };
  };
  // update-branch moves the head; the base change touches no PR file: CI is watched again (w2), and it times out
  s["infra:pr-update"] = (p) => ({ status: "ok", reason: "updated", mode: "update", updated: true, head: D, base: C, overlap: [], error: null, args: inputsOf(p).args });
  s["infra:ci-watch:w2"] = (p) => ({ status: "ok", reason: "w", state: "timeout", checks: [], failed: [], required: true, head: inputsOf(p).args[3], elapsed_s: 3600, error: null, args: inputsOf(p).args });
  const out = await run(s, ARGS);
  assert.notEqual(out.result.status, "ok", out.result.reason);
  assert.ok(out.build.logs.some((l) => /^edge ci\.rewatch round 1: /.test(l)), out.build.logs.join("\n"));
  assert.ok(out.build.labels.includes("infra:ci-watch:w2"), out.build.labels.join(", "));
  assert.equal(out.result.freeze_digest, undefined);
  assert.equal(out.result.plan_ref, undefined, JSON.stringify(out.result.plan_ref));
  assert.equal(out.result.recover.action, "none");
});

test("9.0.9 (review of #206): after update-branch with a run-state written since, a kept plan_ref with a refrozen (dropped) digest gets no hand-step text", async () => {
  // a fix_tests re-freeze (f2, code round 2), then the PR; update-branch with an overlap; the re-review v2 asks for a
  // change; the update round r3 commits and pushes (run-states written after the update); the re-review v3 returns no result
  const s = upd();
  for (const k of ["role:fleet-coder:r2", "hasher:post-coder:r2", "role:fleet-code-judge:r2", "hasher:fp-post:code-judge:r2"]) s[k.replace(/:r2$/, ":r3")] = s[k];
  s["infra:push:p2"] = (p) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(p).approved_sha });
  Object.assign(s, {
    "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_tests", routed_findings: [testFinding] },
    "role:fleet-test-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K1" } },
    "hasher:freeze:f2": { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: HASHES },
    "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
    "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: HASHES },
    "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
    "role:pr-review:v3": [null, null],
    "hasher:pre-review:v3": { status: "ok", fingerprint: { head: "c000003", tree: "K2" } },
    "hasher:fp-post:pr-review:v3": { status: "ok", fingerprint: { head: "c000003", tree: "K2" } },
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.match(out.result.reason, /role:pr-review:v3 returned no result/);
  assert.ok(out.build.labels.includes("infra:state:pushed:p2"), "a run-state after the update");
  assert.equal(out.result.freeze_digest, undefined, "the refrozen digest is dropped");
  assert.ok(out.result.plan_ref, "the plan ref is kept");
  assert.deepEqual(out.result.recover, { class: "transient", action: "none", why: "the PR branch was updated in this run; a re-run cannot resume after update-branch" });
});
