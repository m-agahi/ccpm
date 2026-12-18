// ccpmcwf 8.10.6 (yaadgaar #185, reviews of PR #156 and PR #157): the augmentation round's loose ends.
//
// - item 1: the report key of a test is its normPath file and its name, so `./tests/x.py` replaces `tests/x.py`.
// - item 2: a writer that renames a reported test reports `renamed_from` (the old name in the same file); the old
//   report is dropped. A renamed_from that names no earlier report of that file stops the run (gate role). The writer
//   role says never to rename one without it. Before, the old name stayed in the union, the judge ruled it missing in
//   every round and the run ended at the rounds cap.
// - items 3 and 7: the augmented mutants (path, line, op) stay in state (and in the run-state, aug_mut). A later
//   code-judge ruling `equivalent` on one of them stops the run (gate gates), before any verdict is routed. That covers
//   item 7 too: a fix_tests change or deletion of the augmentation file (the owner's, 8.9.38) leaves its mutants
//   surviving in the next mutation run, and each ruling then stops (tests, equivalent) or goes to the coder (code).
// - item 6: the in-run augmentation stops at gates when its file name is already a frozen test file.
// - item 8: a dirty frozen resume over a new (absent from the freeze tree) test-named code file that no judge approved
//   (not frozen) is refused (gate resume).
// - review of #165: the augmented mutants match by site (mutants.py: the sha256 of the line text and the column), so a
//   line shifted by an edit above it still matches; the coder contract check runs before that stop.
//
// dont_care: the wording after the first clause of each stop reason.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { HERE, SOURCE, ARGS, H, HASHES_FLAT, FP_K2, FP_M3, PB, happy, run, runOne, inputsOf, call, noUnscripted, stateJsonOf, scratchRepo, sh, runHasherRaw, HAVE_PY } from "./harness.mjs";

const NEW = "tests/test_a_mut1.py";
const B1 = "tests/test_b_mut1.py";
const FP_A = { head: PB, tree: "A2" };
const AUG = H(Object.assign({}, HASHES_FLAT, { [NEW]: "hm" }));
// review of #165: mutants.py prints site, the sha256 of the mutated line's text and the token's column
const M1 = { id: "m1", path: "src/x.py", line: 3, op: "boundary: < -> <=", site: "a".repeat(64) };
const M3 = { id: "m3", path: "src/x.py", line: 9, op: "flip: == -> !=", site: "c".repeat(64) };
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
test("8.10.6 #185 item 3: a later equivalent ruling on an augmented mutant (same path, op and site) stops at gates", async () => {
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

test("8.10.6 review of #165: the match is by site, not line: a line shifted by a coder edit above it still stops", async () => {
  const moved = Object.assign({}, M3, { id: "m9", line: 14 });
  const s = aug({
    "infra:gates:r2": gates({ status: "ran", reason: "0 killed, 1 survived of 1 mutant(s)", killed: 0, survived: [moved], not_run: 0, budget_hit: false }),
    "role:fleet-code-judge:r2": approve([{ id: "m9", target: "equivalent", reason: "x" }]),
  });
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "gates", out.result.reason);
  assert.match(out.result.reason, /^code round 2: the code judge ruled mutant m9 \(src\/x\.py:14 flip: == -> !=\) equivalent/);
});

// security review of the #165 fix round: (path, op, site) OR (path, line, op); a site that names several survivors
// matches each (a stop when any is ruled equivalent); an augmented survivor with no site stops the augmentation
const eqRound = (survived, rul) => aug({
  "infra:gates:r2": gates({ status: "ran", reason: "0 killed, " + survived.length + " survived of " + survived.length + " mutant(s)", killed: 0, survived, not_run: 0, budget_hit: false }),
  "role:fleet-code-judge:r2": approve(rul),
});
test("8.10.6 security review: the same line with another site text still matches (path, line, op)", async () => {
  const out = await run(eqRound([Object.assign({}, M3, { id: "m8", site: "d".repeat(64) })], [{ id: "m8", target: "equivalent", reason: "x" }]), ARGS);
  assert.equal(out.result.stop_gate, "gates", out.result.reason);
  assert.match(out.result.reason, /^code round 2: the code judge ruled mutant m8 /);
});

test("8.10.6 security review: an ambiguous site (two survivors with the augmented site) stops on the one ruled equivalent", async () => {
  const a = Object.assign({}, M3, { id: "m8", line: 14 });
  const b = Object.assign({}, M3, { id: "m9", line: 20 });
  const out = await run(eqRound([a, b], [{ id: "m8", target: "code", reason: "x" }, { id: "m9", target: "equivalent", reason: "x" }]), ARGS);
  assert.equal(out.result.stop_gate, "gates", out.result.reason);
  assert.match(out.result.reason, /^code round 2: the code judge ruled mutant m9 /);
});

test("8.10.6 security review: an augmentation over a survivor with no site stops at contract before its writer", async () => {
  const bare = Object.assign({}, M3);
  delete bare.site;
  const out = await run(aug({ "infra:gates:r1": gates(Object.assign({}, SURV, { survived: [M1, bare] })) }), ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "contract");
  assert.match(out.result.reason, /^code round 1: the mutation gate relayed surviving mutant\(s\) m3 with no site/);
  assert.ok(!out.build.labels.includes("role:fleet-test-writer:AC1:r2"));
});

test("8.10.6 #185 item 3: an equivalent ruling on another mutant (another line and site), or before the augmentation, passes", async () => {
  const other = Object.assign({}, M3, { id: "m8", line: 10, site: "d".repeat(64) });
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
  assert.deepEqual(st.aug_mut, [{ path: "src/x.py", line: 9, op: "flip: == -> !=", site: "c".repeat(64) }]);
  s["role:fleet-pr-opener"] = opener;
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py", NEW] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: AUG };
  const second = await runOne(s, bargs);
  assert.equal(second.result.status, "ok", second.result.reason);
  for (const bad of [undefined, [], [{ path: "src/x.py", line: "9", op: "x", site: "c" }], [{ path: "src/x.py", line: 9, site: "c" }], [{ path: "src/x.py", line: 9, op: "x" }], "x"]) {
    const st2 = Object.assign({}, st, { aug_mut: bad });
    s["infra:read-state"] = Object.assign({}, s["infra:read-state"], { message: JSON.stringify(st2) });
    const r = await runOne(s, bargs);
    assert.match(r.result.reason, /^run-state mismatch: aug_mut/, JSON.stringify(bad));
  }
  // no augmentation: no aug_mut either
  const st3 = Object.assign({}, st, { aug_mut: [{ path: "src/x.py", line: 9, op: "x", site: "c" }] });
  delete st3.aug_files;
  s["infra:read-state"] = Object.assign({}, s["infra:read-state"], { message: JSON.stringify(st3) });
  assert.match((await runOne(s, bargs)).result.reason, /^run-state mismatch: aug_mut/);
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

// review of #165 (blocking): only a file absent from the freeze tree counts (the hasher's added list, git diff
// --diff-filter=A); a modified or deleted tracked test is the coder's edit (changed_symbols), never refused here. The
// name is a test name with a code extension (review nit 4): a test fixture or a doc is not a test file
const left = (changed, added) => ({ status: "ok", fingerprint: { head: PB, tree: "K1" }, changed, added });
test("8.10.6 #185 item 8: a dirty frozen resume over a new test-named code file that is not frozen is refused before the coder", async () => {
  const { s, out, planRef } = await midAugStop();
  s["hasher:resume-frozen"] = frozenAt(planRef, "K1");
  // security review: any extension outside the non-code denylist counts, in any case (fail closed)
  for (const f of ["tests/test_extra.py", "tests/extra_test.py", "web/x.spec.ts", "src/FooTest.java", "tests/test_x.PY", "web/y.test.MJS", "tests/test_a.py.orig", "src/x_test.zig"]) {
    s["hasher:resume-left"] = left(["src/x.py", f], [f]);
    const r = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
    assert.equal(r.result.status, "needs_human", f + ": " + r.result.reason);
    assert.equal(r.result.stop_gate, "resume");
    assert.match(r.result.reason, new RegExp("^frozen resume refused: test file " + f.replace(/\./g, "\\.") + " in the dirty tree is new and not frozen \\(no judge approved it\\); delete it "));
    assert.ok(!r.labels.some((l) => /^role:/.test(l)), r.labels.join(", "));
  }
});

test("8.10.6 #185 item 8: a modified or deleted tracked test, a new test fixture or doc, and production files resume at the coder", async () => {
  const { s, out, planRef } = await midAugStop();
  s["hasher:resume-frozen"] = frozenAt(planRef, "K1");
  s["role:fleet-code-judge:r1"] = approve();
  s["infra:gates:r1"] = gates(NONE);
  for (const [changed, added] of [
    [["src/x.py", "tests/test_old.py"], []],
    [["src/x.py", "tests/test_gone.py"], []],
    [["src/x.py", "fixtures/sample.test.json", "docs/Test.md"], ["fixtures/sample.test.json", "docs/Test.md"]],
    [["src/x.py"], ["snap/x.test.SNAP", "img/test_logo.PNG", "cfg/test_a.YAML", "docs/x.test.rst", "data/test_rows.csv"]],
    [["src/x.py", "src/testing.py", "docs/test.md"], ["src/testing.py"]],
  ]) {
    s["hasher:resume-left"] = left(changed, added);
    const ok = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
    assert.equal(ok.result.status, "ok", changed.join(", ") + ": " + ok.result.reason);
    assert.ok(ok.labels.includes("role:fleet-coder:r1"));
  }
});

test("8.10.6 #185 item 8: a resume-left relay with no added list is refused (fail closed)", async () => {
  const { s, out, planRef } = await midAugStop();
  s["hasher:resume-frozen"] = frozenAt(planRef, "K1");
  s["hasher:resume-left"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: ["src/x.py"] };
  const r = await runOne(s, resumeArgs(planRef, out.result.freeze_digest));
  assert.equal(r.result.stop_gate, "resume", r.result.reason);
  assert.match(r.result.reason, /^frozen resume refused: the hasher's added list is missing/);
});

test("8.10.6 #185 item 8: the hasher's base mode lists the added paths apart (git diff --diff-filter=A)", { skip: !HAVE_PY && "no python" }, () => {
  const wt = scratchRepo("fleet-8106a-");
  try {
    mkdirSync(join(wt, "tests"), { recursive: true });
    for (const f of ["tests/test_old.py", "tests/test_gone.py"]) writeFileSync(join(wt, f), "def test_a():\n    pass\n");
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD^{tree}").trim();
    writeFileSync(join(wt, "tests/test_old.py"), "def test_a():\n    assert 1\n");
    rmSync(join(wt, "tests/test_gone.py"));
    writeFileSync(join(wt, "tests/test_new.py"), "def test_b():\n    pass\n");
    const out = runHasherRaw(wt, "hash", [], base);
    assert.deepEqual(out.changed, ["tests/test_gone.py", "tests/test_new.py", "tests/test_old.py"]);
    assert.deepEqual(out.added, ["tests/test_new.py"]);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
});

test("8.10.6 review of #165 nit 3: the coder contract check runs before the augmented-mutant stop", () => {
  const a = SOURCE.indexOf('if (tc && cj.verdict !== "plan_wrong" && cj.verdict !== "fix_tests") requireOk("fleet-coder", coder);');
  const b = SOURCE.indexOf("const eqA = augEquivalent(cj.mutant_rulings, m);");
  assert.ok(a > 0 && b > a, a + " " + b);
});
