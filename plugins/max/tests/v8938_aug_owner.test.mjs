// fleet 8.9.38 (yaadgaar #181, ses-portal wf_d362d053-550 and its frozen resume wf_395f72b5-c84): the augmentation
// file has an owner.
//
// - The owner is the testable criterion that the most of the round's `tests` rulings name in their optional
//   `criterion` (a tie: plan order; none named: the first testable criterion, as before). The file is named after the
//   owner's first test file, so the name gives the owner back on any resume with no new state.
// - After the augmentation freeze the file joins its owner's test_files: a later fix_tests routed to the owner may
//   change it (ownership and the re-freeze allow it); any other writer that touches it stops at ownership.
// - A run-state resume (aug_files) hashes it as frozen and gives it to its owner again.
// - A frozen resume (freeze_digest) can never hold a frozen augmentation file (the aug freeze makes the digest
//   refrozen, which that path refuses). An augmentation file in its dirty tree is a stopped round's writer output that
//   no judge approved: the resume is refused (gate resume) before the coder runs beside it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE, SOURCE, ARGS, H, HASHES_FLAT, FP_K2, FP_M3, PB, happy, run, runOne, inputsOf, call, noUnscripted, stateJsonOf } from "./harness.mjs";

const A1 = "tests/test_a_mut1.py";
const B1 = "tests/test_b_mut1.py";
const FP_A = { head: PB, tree: "A2" };
const SURV = {
  status: "ran",
  reason: "0 killed, 3 survived of 3 mutant(s)",
  killed: 0,
  survived: [
    { id: "m1", path: "src/x.py", line: 3, op: "boundary: < -> <=", site: "a".repeat(64) },
    { id: "m3", path: "src/x.py", line: 9, op: "flip: == -> !=", site: "c".repeat(64) },
    { id: "m4", path: "src/x.py", line: 12, op: "bool: and -> or", site: "d".repeat(64) },
  ],
  not_run: 0,
  budget_hit: false,
};
const NONE = { status: "ran", reason: "3 killed, 0 survived of 3 mutant(s)", killed: 3, survived: [], not_run: 0, budget_hit: false };
const NR = { status: "not_run", reason: "no coverage tool: coverage is not on PATH", findings: [] };
function argsOf(prompt, n) {
  const m = new RegExp(n + "\\.py'((?: '(?:[^']|'\\\\'')*')+)").exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
const gates = (mut) => (prompt) => ({ status: "ok", reason: "ran", coverage: Object.assign({}, NR, { args: argsOf(prompt, "cover_diff") }), mutation: Object.assign({}, mut, { args: argsOf(prompt, "mutants") }) });
const approve = (rul) => ({ status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 }, mutant_rulings: rul });
const T = (id, criterion) => Object.assign({ id, target: "tests", reason: "no test covers " + id }, criterion === undefined ? {} : { criterion });
const kill = (file) => SURV.survived.map((v) => ({ file, name: "test_" + v.id, covers: "kills " + v.id, red_kind: "kills_mutant", failure_excerpt: "assert False" }));

// code round 1: every survivor ruled tests -> the augmentation round of owner `cid` (file f) -> code round 2 approves
function aug(rul, cid, f, over) {
  const hs = H(Object.assign({}, HASHES_FLAT, { [f]: "hm" }));
  return happy({
    script: Object.assign(
      {
        "infra:gates:r1": gates(SURV),
        "role:fleet-code-judge:r1": approve(rul),
        ["role:fleet-test-writer:" + cid + ":r2"]: { status: "ok", reason: "kills", criterion_id: cid, tests: kill(f), files: [f] },
        "hasher:post-writers:r2": { status: "ok", fingerprint: FP_A, changed: [f], hashes: hs },
        "role:fleet-test-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
        "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP_A },
        "hasher:freeze:f2": { status: "ok", fingerprint: FP_A, hashes: hs },
        "infra:gates:r2": gates(NONE),
        "role:fleet-coder:r2": { status: "ok", reason: "green", changed_paths: [], frozen_tests_red_at_start: false },
        "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: hs },
        "role:fleet-code-judge:r2": approve(),
        "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
      },
      over || {},
    ),
  });
}

test("8.9.38 #181: the owner is the survivors' criterion: AC2 rulings give an AC2 writer and an AC2-named file", async () => {
  const out = await run(aug([T("m1", "AC2"), T("m3", "AC2"), T("m4", "AC2")], "AC2", B1), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  noUnscripted(out);
  const L = out.build.labels;
  assert.ok(L.includes("role:fleet-test-writer:AC2:r2") && !L.includes("role:fleet-test-writer:AC1:r2"), L.join(", "));
  assert.ok(out.logs.includes("code round 1: mutation gate: augmentation round for m1, m3, m4 -> " + B1), out.logs.filter((l) => /augmentation/.test(l)).join("\n"));
  const w = inputsOf(call(out, "role:fleet-test-writer:AC2:r2").prompt);
  assert.deepEqual(w.test_files, [B1]);
  assert.equal(w.criterion.id, "AC2");
  assert.ok(w.routed_findings.every((f) => f.criterion === "AC2"));
  // frozen as before, and now listed under its owner for the next coder
  const c2 = inputsOf(call(out, "role:fleet-coder:r2").prompt);
  assert.deepEqual(c2.frozen_tests, ["tests/test_a.py", "tests/test_b.py", B1]);
  assert.deepEqual(c2.criteria.find((c) => c.id === "AC2").test_files, ["tests/test_b.py", B1]);
  assert.deepEqual(c2.criteria.find((c) => c.id === "AC1").test_files, ["tests/test_a.py"]);
});

test("8.9.38 #181: several criteria: the most-named one owns the file; a tie goes to plan order; an unknown id counts for none", async () => {
  for (const [rul, cid, f] of [
    [[T("m1", "AC1"), T("m3", "AC2"), T("m4", "AC2")], "AC2", B1],
    [[T("m1", "AC2"), T("m3", "AC1"), T("m4", "AC9")], "AC1", A1],
    [[T("m1", "AC9"), T("m3", null), T("m4", "AC2")], "AC2", B1],
  ]) {
    const out = await run(aug(rul, cid, f), ARGS);
    assert.equal(out.result.status, "ok", JSON.stringify(rul) + ": " + out.result.reason);
    assert.ok(out.build.labels.includes("role:fleet-test-writer:" + cid + ":r2"), JSON.stringify(rul));
  }
});

test("8.9.38 #181: no criterion named: the single-run path is unchanged (the first testable criterion, the 8.9.37 name)", async () => {
  const out = await run(aug([T("m1"), T("m3"), T("m4")], "AC1", A1), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  noUnscripted(out);
  assert.ok(out.logs.includes("code round 1: mutation gate: augmentation round for m1, m3, m4 -> " + A1));
  assert.deepEqual(out.result.refreeze_log, [{ round: 1, freeze_tree_before: "T1", freeze_tree_after: "A2", changed: [{ path: A1, change: "added" }] }]);
});

// code round 2: fix_tests routed to `to` (judge first, then that writer edits the augmentation file B1)
function later(to, over) {
  const hs2 = H(Object.assign({}, HASHES_FLAT, { [B1]: "hm2" }));
  const f = { target: "tests", criterion: to, finding: "the boundary test uses the wrong value" };
  return aug([T("m1", "AC2"), T("m3", "AC2"), T("m4", "AC2")], "AC2", B1, Object.assign({
    "role:fleet-code-judge:r2": { status: "ok", reason: "x", verdict: "fix_tests", routed_findings: [f], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 } },
    "role:fleet-test-judge:r3": { status: "ok", reason: "x", verdict: "revise", routed_findings: [f], checked: [] },
    "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP_K2 },
    ["role:fleet-test-writer:" + to + ":r4"]: { status: "ok", reason: "fixed", criterion_id: to, tests: [], files: [B1] },
    "hasher:post-writers:r4": { status: "ok", fingerprint: FP_M3, changed: [B1], hashes: hs2 },
    "role:fleet-test-judge:r4": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
    "hasher:fp-post:test-judge:r4": { status: "ok", fingerprint: FP_M3 },
    "hasher:freeze:f3": { status: "ok", fingerprint: FP_M3, hashes: hs2 },
    "infra:gates:r3": gates(NONE),
    "role:fleet-coder:r3": { status: "ok", reason: "green", changed_paths: [] },
    "hasher:post-coder:r3": { status: "ok", fingerprint: { head: PB, tree: "K3" }, hashes: hs2 },
    "role:fleet-code-judge:r3": approve(),
    "hasher:fp-post:code-judge:r3": { status: "ok", fingerprint: { head: PB, tree: "K3" } },
  }, over || {}));
}

test("8.9.38 #181: after the augmentation, fix_tests routed to the owner may change its file; the re-freeze allows it", async () => {
  const out = await run(later("AC2"), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  noUnscripted(out);
  assert.deepEqual(inputsOf(call(out, "role:fleet-test-writer:AC2:r4").prompt).test_files, ["tests/test_b.py", B1]);
  assert.deepEqual(out.result.refreeze_log[1].changed, [{ path: B1, change: "changed" }]);
});

test("8.9.38 #181: another criterion's writer that touches the augmentation file still stops at ownership", async () => {
  const out = await run(later("AC1"), ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "ownership");
  assert.equal(out.result.reason, "writer AC1 touched " + B1 + " in test round 4 (not its own test file)");
  assert.ok(!out.build.labels.includes("hasher:freeze:f3"));
});

test("8.9.38 #181: a run-state resume takes the file back as frozen and its owner's; any criterion's name is valid, a made-up one is not", async () => {
  const states = {};
  const s = aug([T("m1", "AC2"), T("m3", "AC2"), T("m4", "AC2")], "AC2", B1);
  for (const label of ["infra:state:committed:r2", "infra:state:pushed:p1"])
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      states[st.last_gate] = st;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    };
  const opener = s["role:fleet-pr-opener"];
  s["role:fleet-pr-opener"] = { status: "needs_human", reason: "no PR access" };
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  const first = await runOne(s, bargs);
  assert.equal(first.result.status, "needs_human", first.result.reason);
  const st = states.pushed;
  assert.deepEqual(st.aug_files, [B1]);
  s["role:fleet-pr-opener"] = opener;
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_b.py", B1] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: H(Object.assign({}, HASHES_FLAT, { [B1]: "hm" })) };
  const second = await runOne(s, bargs);
  assert.equal(second.result.status, "ok", second.result.reason);
  assert.deepEqual(inputsOf(call(second, "hasher:resume").prompt).test_files, ["tests/test_a.py", "tests/test_b.py", B1]);
  // the owner is back: the PR opener's criteria list the file under AC2
  assert.deepEqual(inputsOf(call(second, "role:fleet-pr-opener").prompt).criteria.find((c) => c.id === "AC2").test_files, ["tests/test_b.py", B1]);
  for (const [af, ok] of [[[A1], true], [["tests/test_b_mut3.py"], true], [["tests/test_c_mut1.py"], false], [["tests/test_b_mut4.py"], false]]) {
    s["infra:read-state"] = Object.assign({}, s["infra:read-state"], { message: JSON.stringify(Object.assign({}, st, { aug_files: af })) });
    const r = await runOne(s, bargs);
    if (ok) assert.notEqual(r.result.reason, "run-state mismatch: aug_files (refs/fleet/42/state); a committed fleet branch is never rebuilt from the writers", JSON.stringify(af));
    else assert.match(r.result.reason, /^run-state mismatch: aug_files/, JSON.stringify(af));
  }
});

// ses-portal wf_d362d053-550: the augmentation round stops before its freeze (a role stop in its test round), the
// file stays in the worktree, unfrozen; the stop returns the f1 freeze_digest
async function midAugStop() {
  const s = aug([T("m1", "AC2"), T("m3", "AC2"), T("m4", "AC2")], "AC2", B1, {
    "role:fleet-test-writer:AC2:r2": { status: "ok", reason: "kills", criterion_id: "AC2", tests: kill(B1).slice(1), files: [B1] },
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "role", out.result.reason);
  assert.match(out.result.freeze_digest, /^[0-9a-f]{64}$/);
  return { s, out, planRef: out.planResult.plan_ref };
}
function resumeArgs(planRef, digest) {
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: planRef, freeze_digest: digest });
  delete b.input;
  return b;
}
function frozenAt(planRef, tree) {
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + planRef.plan_ref.replace(/\/plan$/, "/freeze")] = "T1";
  return { status: "ok", fingerprint: { head: PB, tree }, hashes: h };
}

test("8.9.38 #181: a frozen resume over a stopped round's unfrozen augmentation file is refused before the coder", async () => {
  const { s, out, planRef } = await midAugStop();
  s["hasher:resume-frozen"] = frozenAt(planRef, "A2");
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "A2" }, changed: [B1, "src/x.py"] };
  const r = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
  assert.equal(r.result.status, "needs_human", r.result.reason);
  assert.equal(r.result.stop_gate, "resume");
  assert.match(r.result.reason, new RegExp("^frozen resume refused: unfrozen augmentation test file " + B1 + " of a stopped augmentation round; delete it "));
  assert.equal(inputsOf(call(r, "hasher:resume-left").prompt).base_tree, "T1");
  assert.ok(!r.labels.some((l) => /^role:/.test(l)), r.labels.join(", "));
});

test("8.9.38 #181: a dirty frozen resume with no augmentation file resumes at the coder; a clean one runs no second hasher", async () => {
  const { s, out, planRef } = await midAugStop();
  s["hasher:resume-frozen"] = frozenAt(planRef, "K1");
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: ["src/x.py"], added: [] };
  s["role:fleet-code-judge:r1"] = approve();
  s["infra:gates:r1"] = gates(NONE);
  const r = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
  assert.equal(r.result.status, "ok", r.result.reason);
  assert.equal(r.result.resumed_at, "frozen");
  assert.ok(r.labels.includes("role:fleet-coder:r1"), r.labels.join(", "));
  s["hasher:resume-frozen"] = frozenAt(planRef, "T1");
  const c = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
  assert.equal(c.result.status, "ok", c.result.reason);
  assert.ok(!c.labels.includes("hasher:resume-left"));
});

test("8.9.38 #181: the code judge's role names the ruling's criterion", () => {
  const cj = readFileSync(join(HERE, "..", "roles", "fleet-code-judge.md"), "utf8");
  assert.match(cj, /Also set `criterion` to the id of the criterion whose behaviour the mutant breaks\./);
  assert.match(cj, /"criterion": "<id for a tests ruling, else null>"/);
  assert.match(SOURCE, /reason: STR, criterion: STR_OR_NULL \}, required: \["id", "target", "reason"\]/);
});
