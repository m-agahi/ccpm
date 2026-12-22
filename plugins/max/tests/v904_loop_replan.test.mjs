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
import { ARGS, PB, PC, PSHA, HASHES, happy, run, runOne, inputsOf, commitStub, onDists, sha256, stateJsonOf } from "./harness.mjs";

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
  assert.deepEqual(ref.history.loop, { v: 1, plan_ref_sha: sha256(s.__store[PC]), rounds: { audit: 0, tests: 1, code: 1, ci: 0 }, reviews: 0, seen: {} });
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
  // 9.0.7 (round-4 delta of #204): the stop is in the window of the second re-plan (sealed, not adopted): no plan_ref
  assert.equal(out.result.plan_ref, undefined);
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
  // 9.0.7 (round-4 delta of #204): the seam stop comes before the build adopts the re-plan's ref: no plan_ref (the
  // superseded ref would be refused at load)
  assert.equal(out.result.plan_ref, undefined);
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
    // 9.0.7 (round-4 delta of #204): the stop is the re-plan ref's own load check: it is not returned as a handle
    assert.equal(out.result.plan_ref, undefined, why);
    const rest = out.labels.slice(out.labels.indexOf("infra:replan-reset") + 1);
    assert.ok(!rest.some((l) => /^role:fleet-(test-writer|coder)/.test(l)), why + ": " + rest.join(", "));
  }
});

// ---------------------------------------------------------------- the body review count across a re-plan (review of #201)

const REV = (v, fs) => ({ status: "ok", reason: "x", verdict: v, findings: fs, touches_gate: false, checked: [] });
const CLAIM = { id: "B1", severity: "blocking", category: "pr_body_claim", file: null, line: null, summary: "the body says 200", evidence: "ran x", target: "code", body_quote: "the empty-input path returns 200" };
const PLAN_F = { id: "P1", severity: "blocking", category: "correctness", file: "src/x.py", line: 3, summary: "the fix contradicts frozen test tests/test_a.py", evidence: "AC1 says 4", target: "plan" };
const CODE_F = { id: "C1", severity: "blocking", category: "fail_open", file: "src/x.py", line: 3, summary: "empty input passes", evidence: "ran x" };
const BODY_READ = (quotes) => (p) => {
  const a = inputsOf(p).args;
  const sp = JSON.parse(Buffer.from(a[5], "base64").toString("utf8"));
  return { status: "ok", reason: "read", mode: "body", head: a[4], body_sha256: "2".repeat(64), headers_missing: [], short: sp.min_chars === null ? null : false, quotes: sp.quotes.map(() => quotes), checks: sp.checks.map((name) => ({ name, bucket: "pass" })), template_read: sp.template ? true : null, checker: sp.checker ? { ran: true, exit: 0, timed_out: false, excerpt: null, reason: null } : null, error: null, args: a };
};
const OPEN7 = { status: "ok", reason: "updated", pr_url: "https://github.com/o/r/pull/7", pr_number: 7, created: false, template_used: null, gates_not_run_stated: true };

test("9.0.4 #201 review: a body update, then a review re-plan: the re-planned build's code-change review gets its round (no edge review.code round 0)", async () => {
  const s = stubs();
  const rs = s["hasher:pre-review:v1"];
  Object.assign(s, {
    "role:pr-review:v1": [REV("changes_requested", [CLAIM]), REV("changes_requested", [CODE_F])],
    "infra:pr-body:route:v1": BODY_READ(true),
    "role:fleet-pr-opener:body-v1": OPEN7,
    "infra:review-paths:v2": { status: "ok", reason: "listed", changed_paths: ["src/x.py"] },
    "hasher:pre-review:v2": rs,
    "hasher:fp-post:pr-review:v2": rs,
    "infra:review-cleanup:v2": { status: "ok", reason: "clean" },
    "role:pr-review:v2": [REV("changes_requested", [PLAN_F]), REV("approve", [])],
  });
  // build 2: fingerprint-only hasher stubs carry the run's maps forward (the harness's fleet refs moved in build 1)
  for (const l of ["hasher:freeze:f1", "hasher:post-coder:r1", "hasher:fp-post:code-judge:r1"]) {
    const h = typeof s[l] === "function" ? null : s[l];
    if (h && h.fingerprint) s[l] = [h, { status: "ok", fingerprint: h.fingerprint }];
  }
  // plan, then an unattended build run (one run of 100 agents cannot hold the plan and both builds)
  const out = (await run(s, ARGS, { unattended: true })).build;
  assert.ok(!/edge review\.code round 0/.test(out.result.reason || ""), out.result.reason);
  // the round is taken (9.0.3 and the first 9.0.4 head stopped here: internal, edge review.code round 0); the
  // run then reaches the 100-agent cap in its code round 2, a bound of its own (two builds in one run)
  assert.ok(out.logs.includes("edge review.code round 1: REVIEW -> CODE"), out.logs.filter((l) => /^edge /.test(l)).join("\n"));
  assert.match(out.result.reason, /^agent cap 100 reached: /);
  assert.ok(out.labels.includes("role:fleet-pr-opener:body-v1"), out.labels.join(", "));
  assert.ok(out.labels.includes("infra:replan-reset"), out.labels.join(", "));
});

// the run-states a run wrote, by label (decoded from the writer prompts)
const statesOf = (out) => Object.fromEntries(out.calls.filter((c) => /^infra:state:/.test(c.label)).map((c) => [c.label, stateJsonOf(c.prompt)]).filter(([, v]) => v));
const verifyAt = (head) => Object.assign({}, happy()["infra:verify-plan"], { head, commits_since: [{ sha: head, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] });
const readState = (st) => ({ status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true });
const NO_STATE = { status: "ok", reason: "no run-state", exists: false };

// 9.0.9 (main ruled on #238): the re-planned build of an open PR committed on the PR head (the superseded build's commit),
// so a re-run of its committed state meets that commit under the PR head, whose subject is the old plan's: verify
// refuses it. Up to 9.0.8 run 3 listed only the rebuilt commit in commits_since and shipped (a harness-only green)
test("9.0.4 #201 review: resume chain: body update, a resumed review re-plans; the re-planned build's committed state of the open PR does not resume (9.0.9)", async () => {
  const s = stubs();
  const rs = s["hasher:pre-review:v1"];
  Object.assign(s, {
    "role:pr-review:v1": REV("changes_requested", [CLAIM]),
    "infra:pr-body:route:v1": BODY_READ(true),
    "role:fleet-pr-opener:body-v1": OPEN7,
    "infra:review-paths:v2": { status: "ok", reason: "listed", changed_paths: ["src/x.py"] },
    "hasher:pre-review:v2": rs,
    "hasher:fp-post:pr-review:v2": rs,
    "infra:review-cleanup:v2": { status: "ok", reason: "clean" },
    "role:pr-review:v2": { status: "needs_human", reason: "cannot read PR" },
  });
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r", unattended: true };
  // run 1: the body update, then v2 cannot read the PR
  const r1 = await runOne(s, bargs);
  assert.equal(r1.result.status, "needs_human", r1.result.reason);
  const st1 = statesOf(r1)["infra:state:pr_open:body-v1"];
  assert.equal(st1.body_reviews, 1);
  // run 2: resume at pr_open; v2 has a plan finding; the unattended re-plan builds; build 2 commits, its push fails
  s["infra:verify-plan"] = [verifyAt(st1.approved_sha), happy()["infra:verify-plan"]];
  s["infra:read-state"] = [readState(st1), NO_STATE];
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st1.approved_sha, tree: st1.code_tree }, hashes: HASHES };
  s["role:pr-review:v2"] = REV("changes_requested", [PLAN_F]);
  for (const l of ["hasher:freeze:f1", "hasher:post-coder:r1", "hasher:fp-post:code-judge:r1"]) if (s[l] && s[l].fingerprint) s[l] = { status: "ok", fingerprint: s[l].fingerprint };
  s["infra:push"] = { status: "failed", reason: "ssh: permission denied (publickey)" };
  const r2 = await runOne(s, bargs);
  assert.ok(r2.labels.includes("infra:replan-reset"), r2.labels.join(", "));
  const st2 = statesOf(r2)["infra:state:committed:r1"];
  assert.ok(st2, Object.keys(statesOf(r2)).join(", "));
  // the re-planned build counts its own reviews from 0; its body reviews too; the one body update per run stays spent
  assert.equal(st2.loop.reviews, 0);
  assert.equal(st2.body_reviews, 0);
  assert.equal(st2.body_fixes, 1);
  // 9.0.9: run 2's stop (the push, safety, in the rebuilt build of the open PR's re-plan) returns no handle
  assert.deepEqual(r2.result.recover, { class: "safety", action: "none" });
  assert.equal(r2.result.plan_ref, undefined);
  assert.equal(r2.result.freeze_digest, undefined);
  // run 3: a hand re-run of build 2's committed state (the re-planned ref): the branch holds the superseded build's
  // commit (the PR head, the old plan's subject) under the rebuilt commit
  const commit2 = r2.calls.filter((c) => c.label === "infra:commit:r1").pop();
  assert.equal(inputsOf(commit2.prompt).parent, st1.approved_sha);
  s["infra:verify-plan"] = Object.assign(verifyAt(st2.approved_sha), { commits_since: [{ sha: st1.approved_sha, subject: "feat(thing): add thing" }, { sha: st2.approved_sha, subject: inputsOf(commit2.prompt).subject }] });
  s["infra:read-state"] = readState(st2);
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st2.approved_sha, tree: st2.code_tree }, hashes: HASHES };
  s["infra:push"] = (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha });
  s["role:pr-review:v1"] = REV("approve", []);
  // the re-planned ref's handle: the sealed ref the run-state names
  const ref2 = Object.assign({}, plan.result.plan_ref, { plan_commit: st2.plan_commit, ref_sha256: st2.ref_sha256 });
  const r3 = await runOne(s, Object.assign({}, bargs, { plan_ref: ref2 }));
  assert.equal(r3.result.status, "needs_human", r3.result.reason);
  assert.equal(r3.result.reason, "plan changed since approval: branch moved by a non-fleet commit " + st1.approved_sha + " " + JSON.stringify("feat(thing): add thing"));
});
