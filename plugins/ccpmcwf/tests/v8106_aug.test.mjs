// ccpmcwf 8.10.6 (yaadgaar #185, reviews of PR #156 and PR #157): the augmentation round's loose ends.
//
// - item 1: the report key of a test is its normPath file and its name, so `./tests/x.py` replaces `tests/x.py`.
// - item 2: a writer that renames a reported test reports `renamed_from` (the old name in the same file); the old
//   report is dropped. A renamed_from that names no earlier report of that file stops the run (gate role). The writer
//   role says never to rename one without it. Before, the old name stayed in the union, the judge ruled it missing in
//   every round and the run ended at the rounds cap.
// - items 3 and 7: the augmented mutants (path, line, op) stay in state (and in the run-state, aug_mut). A later
//   code-judge ruling `equivalent` on one of them stops the run (gate gates), before any verdict is routed. A
//   re-freeze that removes the augmentation file stops at hash (a change of it is the owner's fix_tests, 8.9.38; the
//   next mutation run checks it).
// - item 6: the in-run augmentation stops at gates when its file name is already a frozen test file.
// - item 8: a dirty frozen resume over a test-named file that no judge approved (not frozen) is refused (gate resume).
//
// dont_care: the wording after the first clause of each stop reason.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE, SOURCE, ARGS, H, HASHES_FLAT, FP_K2, FP_M3, PB, happy, run, runOne, inputsOf, call, noUnscripted, stateJsonOf } from "./harness.mjs";

const NEW = "tests/test_a_mut1.py";
const B1 = "tests/test_b_mut1.py";
const FP_A = { head: PB, tree: "A2" };
const AUG = H(Object.assign({}, HASHES_FLAT, { [NEW]: "hm" }));
const M1 = { id: "m1", path: "src/x.py", line: 3, op: "boundary: < -> <=" };
const M3 = { id: "m3", path: "src/x.py", line: 9, op: "flip: == -> !=" };
const SURV = { status: "ran", reason: "1 killed, 2 survived of 3 mutant(s)", killed: 1, survived: [M1, M3], not_run: 0, budget_hit: false };
const NONE = { status: "ran", reason: "1 killed, 0 survived of 1 mutant(s)", killed: 1, survived: [], not_run: 0, budget_hit: false };
const NR = { status: "not_run", reason: "no coverage tool: coverage is not on PATH", findings: [] };
function argsOf(prompt, n) {
  const m = new RegExp(n + "\\.py'((?: '(?:[^']|'\\\\'')*')+)").exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
const gates = (mut) => (prompt) => ({ status: "ok", reason: "ran", coverage: Object.assign({}, NR, { args: argsOf(prompt, "cover_diff") }), mutation: Object.assign({}, mut, { args: argsOf(prompt, "mutants") }) });
const approve = (rul) => ({ status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 }, mutant_rulings: rul });
const EQ1 = { id: "m1", target: "equivalent", reason: "no input reaches the boundary" };
const T1 = { id: "m1", target: "tests", reason: "no test covers the boundary" };
const T3 = { id: "m3", target: "tests", reason: "no test covers equal inputs" };
const KILL = [{ file: NEW, name: "test_equal_inputs", covers: "AC1: kills m3 (equal inputs)", red_kind: "kills_mutant", failure_excerpt: "assert False" }];

// round 1: approve with m3 ruled tests -> the augmentation round (test round 2, freeze f2) -> code round 2
function aug(over) {
  return happy({
    script: Object.assign(
      {
        "infra:gates:r1": gates(SURV),
        "role:fleet-code-judge:r1": approve([EQ1, T3]),
        "role:fleet-test-writer:AC1:r2": { status: "ok", reason: "kills", criterion_id: "AC1", tests: KILL, files: [NEW] },
        "hasher:post-writers:r2": { status: "ok", fingerprint: FP_A, changed: [NEW], hashes: AUG },
        "role:fleet-test-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
        "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP_A },
        "hasher:freeze:f2": { status: "ok", fingerprint: FP_A, hashes: AUG },
        "infra:gates:r2": gates(NONE),
        "role:fleet-coder:r2": { status: "ok", reason: "green", changed_paths: [], frozen_tests_red_at_start: false },
        "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: AUG },
        "role:fleet-code-judge:r2": approve(),
        "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
      },
      over || {},
    ),
  });
}
// the augmentation runs two test rounds: round 2 is revised by its judge, round 3 reports r3tests
const K2 = [{ file: NEW, name: "test_boundary", covers: "AC1: kills m1 (boundary)", red_kind: "kills_mutant", failure_excerpt: "assert False" }, KILL[0]];
const CTRL = { file: NEW, name: "test_control", covers: "AC1: control below the boundary", red_kind: "kills_mutant", failure_excerpt: "green" };
const REV = { status: "ok", reason: "control", verdict: "revise", routed_findings: [{ target: "tests", criterion: "AC1", finding: "the control uses the wrong value" }], checked: [] };
function aug2(r3tests, over) {
  return aug(Object.assign({
    "role:fleet-code-judge:r1": approve([T1, T3]),
    "role:fleet-test-writer:AC1:r2": { status: "ok", reason: "kills", criterion_id: "AC1", tests: K2.concat([CTRL]), files: [NEW] },
    "role:fleet-test-judge:r2": REV,
    "role:fleet-test-writer:AC1:r3": { status: "ok", reason: "fixed", criterion_id: "AC1", tests: r3tests, files: [NEW] },
    "hasher:post-writers:r3": { status: "ok", fingerprint: FP_A, changed: [NEW], hashes: AUG },
    "role:fleet-test-judge:r3": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
    "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP_A },
  }, over || {}));
}
const judged3 = (out) => inputsOf(call(out, "role:fleet-test-judge:r3").prompt).writer_outputs[0].tests;

// ---------------------------------------------------------------- item 1

test("8.10.6 #185 item 1: a report of ./tests/x.py replaces the earlier report of tests/x.py", async () => {
  const fixed = Object.assign({}, CTRL, { file: "./" + NEW, failure_excerpt: "green at 399" });
  const out = await run(aug2([fixed]), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  noUnscripted(out);
  assert.deepEqual(judged3(out), K2.concat([fixed]));
});

// ---------------------------------------------------------------- item 2

test("8.10.6 #185 item 2: a renamed test reports renamed_from; the old report is dropped and the judge gets the new name only", async () => {
  const rn = Object.assign({}, KILL[0], { name: "test_equal_inputs_both_sides", renamed_from: "test_equal_inputs" });
  const out = await run(aug2([rn]), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  noUnscripted(out);
  assert.deepEqual(judged3(out), [K2[0], CTRL, rn]);
});

test("8.10.6 #185 item 2: a renamed_from that names no earlier report of that file stops at role before the judge", async () => {
  for (const rf of ["test_gone", 7]) {
    const rn = Object.assign({}, KILL[0], { name: "test_new", renamed_from: rf });
    const out = await run(aug2([rn]), ARGS);
    assert.equal(out.result.status, "needs_human", out.result.reason);
    assert.equal(out.result.stop_gate, "role");
    assert.match(out.result.reason, /^augmentation round \(test round 3\): renamed_from names no test reported before in the same file: /);
    assert.ok(!out.build.labels.includes("role:fleet-test-judge:r3"));
  }
  // the old name in another file is no earlier report of this file
  const other = Object.assign({}, KILL[0], { file: "tests/test_a.py", name: "test_new", renamed_from: "test_equal_inputs" });
  const out = await run(aug2([other]), ARGS);
  assert.equal(out.result.stop_gate, "role", out.result.reason);
});

test("8.10.6 #185 item 2: the writer role says never to rename a reported test without renamed_from", () => {
  const w = readFileSync(join(HERE, "..", "roles", "fleet-test-writer.md"), "utf8");
  assert.match(w, /Never rename a test you reported before; if a finding needs a new name, report the test under it with `renamed_from`: its old name\./);
  assert.match(SOURCE, /failure_excerpt: STR_OR_NULL, renamed_from: STR_OR_NULL \}/);
});

// ---------------------------------------------------------------- items 3 and 7

const M3B = Object.assign({}, M3, { id: "m7" });
test("8.10.6 #185 item 3: a later equivalent ruling on an augmented mutant (same path, line and op) stops at gates", async () => {
  const s = aug({
    "infra:gates:r2": gates({ status: "ran", reason: "0 killed, 1 survived of 1 mutant(s)", killed: 0, survived: [M3B], not_run: 0, budget_hit: false }),
    "role:fleet-code-judge:r2": approve([{ id: "m7", target: "equivalent", reason: "no input reaches it" }]),
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "gates");
  assert.equal(out.result.stop_class, "judgment");
  assert.match(out.result.reason, /^code round 2: the code judge ruled mutant m7 \(src\/x\.py:9 flip: == -> !=\) equivalent; an earlier code round ruled it tests and its augmentation round added tests that kill it$/);
});

test("8.10.6 #185 item 3: the stop comes before a fix_code verdict is routed (safety before retries)", async () => {
  const s = aug({
    "infra:gates:r2": gates({ status: "ran", reason: "0 killed, 1 survived of 1 mutant(s)", killed: 0, survived: [M3B], not_run: 0, budget_hit: false }),
    "role:fleet-code-judge:r2": Object.assign(approve([{ id: "m7", target: "equivalent", reason: "x" }]), { verdict: "fix_code", routed_findings: [{ target: "code", criterion: null, finding: "rename y" }] }),
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "gates", out.result.reason);
  assert.ok(!out.build.labels.includes("role:fleet-coder:r3"));
});

test("8.10.6 #185 item 3: an equivalent ruling on another mutant, or on the augmented one before the round, passes", async () => {
  const other = Object.assign({}, M3, { id: "m8", line: 10 });
  const s = aug({
    "infra:gates:r2": gates({ status: "ran", reason: "0 killed, 1 survived of 1 mutant(s)", killed: 0, survived: [other], not_run: 0, budget_hit: false }),
    "role:fleet-code-judge:r2": approve([{ id: "m8", target: "equivalent", reason: "x" }]),
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  // round 1 ruled m1 equivalent (no augmentation yet): unchanged
  noUnscripted(out);
});

test("8.10.6 #185 item 3: the run-state carries aug_mut with aug_files; a resume refuses one that is malformed or missing", async () => {
  const states = {};
  const s = aug();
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
  assert.deepEqual(st.aug_files, [NEW]);
  assert.deepEqual(st.aug_mut, [{ path: "src/x.py", line: 9, op: "flip: == -> !=" }]);
  s["role:fleet-pr-opener"] = opener;
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py", NEW] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: AUG };
  const second = await runOne(s, bargs);
  assert.equal(second.result.status, "ok", second.result.reason);
  for (const bad of [undefined, [], [{ path: "src/x.py", line: "9", op: "x" }], [{ path: "src/x.py", line: 9 }], "x"]) {
    const st2 = Object.assign({}, st, { aug_mut: bad });
    s["infra:read-state"] = Object.assign({}, s["infra:read-state"], { message: JSON.stringify(st2) });
    const r = await runOne(s, bargs);
    assert.match(r.result.reason, /^run-state mismatch: aug_mut/, JSON.stringify(bad));
  }
  // no augmentation: no aug_mut either
  const st3 = Object.assign({}, st, { aug_mut: [{ path: "src/x.py", line: 9, op: "x" }] });
  delete st3.aug_files;
  s["infra:read-state"] = Object.assign({}, s["infra:read-state"], { message: JSON.stringify(st3) });
  assert.match((await runOne(s, bargs)).result.reason, /^run-state mismatch: aug_mut/);
});

// code round 2: fix_tests routed to AC1 (the owner); its writer removes the augmentation file
test("8.10.6 #185 item 7: a re-freeze that removes the augmentation file stops at hash", async () => {
  const f = { target: "tests", criterion: "AC1", finding: "the equal-inputs test is wrong" };
  const s = aug({
    "role:fleet-code-judge:r2": { status: "ok", reason: "x", verdict: "fix_tests", routed_findings: [f], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 } },
    "role:fleet-test-judge:r3": { status: "ok", reason: "x", verdict: "revise", routed_findings: [f], checked: [] },
    "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP_K2 },
    "role:fleet-test-writer:AC1:r4": { status: "ok", reason: "fixed", criterion_id: "AC1", tests: [], files: [NEW] },
    "hasher:post-writers:r4": { status: "ok", fingerprint: FP_M3, changed: [NEW], hashes: H(HASHES_FLAT) },
    "role:fleet-test-judge:r4": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
    "hasher:fp-post:test-judge:r4": { status: "ok", fingerprint: FP_M3 },
    "hasher:freeze:f3": { status: "ok", fingerprint: FP_M3, hashes: H(HASHES_FLAT) },
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "hash");
  assert.match(out.result.reason, new RegExp("^re-freeze removed the augmentation test file " + NEW + " "));
});

// ---------------------------------------------------------------- item 6

test("8.10.6 #185 item 6: an augmentation whose file name is already a frozen test file stops at gates before its writer", async () => {
  const crit = [{ id: "AC1", text: "behaviour 1", test_files: ["tests/test_a.py", NEW] }, { id: "AC2", text: "behaviour 2", test_files: ["tests/test_b.py"] }];
  const s = aug();
  const h = happy({ criteria: crit });
  for (const k of ["role:scope-and-plan", "hasher:post-writers:r1", "role:fleet-test-writer:AC1:r1"]) s[k] = h[k];
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "gates");
  assert.match(out.result.reason, new RegExp("^code round 1: the augmentation file " + NEW + " of AC1 is already a frozen test file"));
  assert.ok(!out.build.labels.includes("role:fleet-test-writer:AC1:r2"));
});

// ---------------------------------------------------------------- item 8

// a stopped augmentation round (role stop in its test round): the f1 freeze_digest
async function midAugStop() {
  const s = aug({ "role:fleet-test-writer:AC1:r2": { status: "ok", reason: "kills", criterion_id: "AC1", tests: [Object.assign({}, KILL[0], { red_kind: "assertion" })], files: [NEW] } });
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "role", out.result.reason);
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

test("8.10.6 #185 item 8: a dirty frozen resume over a test-named file that is not frozen is refused before the coder", async () => {
  const { s, out, planRef } = await midAugStop();
  s["hasher:resume-frozen"] = frozenAt(planRef, "K1");
  for (const f of ["tests/test_extra.py", "tests/extra_test.py", "web/x.spec.ts", "tests/test_a.py.orig"]) {
    s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: ["src/x.py", f] };
    const r = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
    if (f === "tests/test_a.py.orig") {
      // test_ as a name prefix counts, whatever the suffix
      assert.equal(r.result.stop_gate, "resume", f);
      continue;
    }
    assert.equal(r.result.status, "needs_human", f + ": " + r.result.reason);
    assert.equal(r.result.stop_gate, "resume");
    assert.match(r.result.reason, new RegExp("^frozen resume refused: test file " + f.replace(/\./g, "\\.") + " in the dirty tree is not frozen \\(no judge approved it\\); delete it "));
    assert.ok(!r.labels.some((l) => /^role:/.test(l)), r.labels.join(", "));
  }
  // production files only: resumes at the coder
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: ["src/x.py", "src/testing.py", "docs/test.md"] };
  s["role:fleet-code-judge:r1"] = approve();
  s["infra:gates:r1"] = gates(NONE);
  const ok = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
  assert.equal(ok.result.status, "ok", ok.result.reason);
  assert.ok(ok.labels.includes("role:fleet-coder:r1"));
});
