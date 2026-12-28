// max 9.0.24 (yaadgaar #261): the suite retry pass (r<m>s, 9.0.19 item 2) on an unchanged tree.
// A red suite record sends the coder back once in the same code round. When the post-coder hasher of the retry pass
// (a digest-checked program result) reports the same tree as the pass whose suite record was red, the gates and the
// suite run are not run again: the round goes on with the red record it holds (bound to that tree, command, env and
// program sha by suiteRecord), so nothing is cleared and no new verdict is made. A tree that changed, or a tree that
// is not a readable string on either side, runs the gates and the suite in full, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SOURCE, ARGS, happy, run, inputsOf, call, suiteOut } from "./harness.mjs";

const LF = String.fromCharCode(10);
const SUITE = (rk) => "infra:suite:r" + rk;
const relay = (over) => (prompt) => ({ status: "ok", reason: "ran", suite: suiteOut(prompt, over) });
const RED = { exit_code: 1, reason: "exit 1", passed: 10, failed: 2, errors: null };
const judgeIn = (out, rk) => inputsOf(call(out, "role:fleet-code-judge:r" + rk).prompt);
const HELD = { tree: "K1", exit_code: 1, passed: 10, failed: 2, errors: null, command: "pytest <paths>", source: "suite_run" };
const SKIP = /^suite record r1s: tree K1 is unchanged since the red record of r1 -> the gates and the suite are not run again; the held red record \(exit 1, 10 passed, 2 failed, errors not reported\) -> the code judge reads it \(red\)$/;

// the scripted steps of the retry pass of code round 1 (r1s), post-coder tree t
function retry(s, judge, t) {
  s["role:fleet-held-out-runner:r1s"] = { status: "ok", reason: "no store", store: "missing", store_digest: null, results: null };
  s["infra:commit:r1s"] = s["infra:commit:r1"];
  s["role:fleet-coder:r1s"] = Object.assign({}, s["role:fleet-coder:r1"], { frozen_tests_red_at_start: false });
  s["hasher:post-coder:r1s"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: Object.assign({}, s["hasher:post-coder:r1"].fingerprint, { tree: t }) });
  s["role:fleet-code-judge:r1s"] = Object.assign({}, s["role:fleet-code-judge:r1"], judge || {});
  s["hasher:fp-post:code-judge:r1s"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: Object.assign({}, s["hasher:fp-post:code-judge:r1"].fingerprint, { tree: t }) });
  return s;
}
// code round 2 (tree K2), green
function round2(s) {
  const fp = (k) => Object.assign({}, s[k].fingerprint, { tree: "K2" });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  s["hasher:post-coder:r2"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: fp("hasher:post-coder:r1") });
  s["role:fleet-code-judge:r2"] = s["role:fleet-code-judge:r1"];
  s["hasher:fp-post:code-judge:r2"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: fp("hasher:fp-post:code-judge:r1") });
  s[SUITE(2)] = relay();
  return s;
}

test("9.0.24 #261: an unchanged tree after the retry pass runs no gates and no suite again; the judge reads the held red record", async () => {
  const s = round2(retry(happy({ script: { [SUITE(1)]: relay(RED) } }), { verdict: "fix_code", routed_findings: [{ target: "code", criterion: null, finding: "fix the regression" }] }, "K1"));
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const L = out.labels;
  assert.ok(L.includes("role:fleet-coder:r1s") && L.includes("hasher:post-coder:r1s"), L.join(", "));
  assert.ok(!L.includes("infra:gates:r1s"), "no gates re-run: " + L.join(", "));
  assert.ok(!L.includes(SUITE("1s")), "no suite re-run: " + L.join(", "));
  assert.ok(L.includes("role:fleet-code-judge:r1s"), L.join(", "));
  assert.deepEqual(judgeIn(out, "1s").suite_record, HELD);
  assert.ok(out.logs.some((l) => SKIP.test(l)), out.logs.join(LF));
  // the skip is in the gate log; no unattended or auto decision
  assert.ok(out.result.gate_log.some((l) => SKIP.test(l)), JSON.stringify(out.result.gate_log));
  assert.ok(!(out.result.auto_decisions || []).some((d) => /suite/.test(JSON.stringify(d))), JSON.stringify(out.result.auto_decisions));
  // the gates step and the suite each ran once in round 1 and once in round 2
  assert.equal(L.filter((l) => /^infra:gates:/.test(l)).length, 2, L.join(", "));
  assert.equal(L.filter((l) => /^infra:suite:/.test(l)).length, 2, L.join(", "));
  assert.ok(L.includes("infra:commit:r2") && !L.includes("infra:commit:r1s"), L.join(", "));
});

test("9.0.24 #261: the held red record is what the round acts on: an approve on it is a fix_code (the suite gate), never a commit", async () => {
  const s = round2(retry(happy({ script: { [SUITE(1)]: relay(RED) } }), { verdict: "approve", suite_result: { command: "pytest", exit_code: 0 } }, "K1"));
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.includes(SUITE("1s")) && !out.labels.includes("infra:gates:r1s"), out.labels.join(", "));
  assert.ok(out.logs.some((l) => /role:fleet-code-judge:r1s: suite_result from the red suite record/.test(l)), out.logs.join(LF));
  assert.ok(out.logs.some((l) => /code round 1: suite gate: code-judge approve converted to fix_code \(exit 1, 10 passed, 2 failed, errors not reported\)/.test(l)), out.logs.join(LF));
  assert.ok(!out.labels.includes("infra:commit:r1s"), "the red tree is never committed");
  const f = inputsOf(call(out, "role:fleet-coder:r2").prompt).routed_findings;
  assert.ok(f.some((x) => /^suite record: /.test(x.finding)), JSON.stringify(f));
});

test("9.0.24 #261: on the held red record a judge's green self-report still stops needs_human, naming tree K1", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED) } }), { verdict: "approve", suite_result: { command: "pytest", exit_code: 0, passed: 14, failed: 0, errors: 0 } }, "K1");
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.match(out.result.reason, /^code round 1: the suite record of tree K1 is red \(exit 1, 10 passed, 2 failed, errors not reported\) and the code judge approves on a run of its own/);
  assert.ok(!out.labels.some((l) => /^infra:commit:/.test(l)), out.labels.join(", "));
  assert.ok(!out.labels.includes(SUITE("1s")), out.labels.join(", "));
});

test("9.0.24 #261: a changed tree after the retry pass runs the gates and the suite in full", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay() } }), null, "K1s");
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const L = out.labels;
  assert.ok(L.includes("infra:gates:r1s") && L.includes(SUITE("1s")), L.join(", "));
  assert.ok(!out.logs.some((l) => /is unchanged since the red record/.test(l)), out.logs.join(LF));
  assert.equal(judgeIn(out, "1s").suite_record.tree, "K1s");
  assert.equal(judgeIn(out, "1s").suite_record.exit_code, 0);
});

test("9.0.24 #261 (fail closed): a post-coder tree that is not a readable string is no skip: the gates run again", async () => {
  for (const t of [1, ["K1"], { tree: "K1" }]) {
    const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay() } }), null, t);
    const out = await run(s, ARGS);
    const L = out.labels;
    // the full re-run starts (the gates step is reached; such a tree then fails the gates relay's args check, as before)
    assert.ok(L.includes("infra:build-reset:gates:r1s") && L.includes("infra:gates:r1s"), JSON.stringify(t) + ": " + L.join(", "));
    assert.ok(!out.logs.some((l) => /is unchanged since the red record/.test(l)), JSON.stringify(t));
  }
});

test("9.0.24 #261 (source): the skip compares only program-derived trees, and only in the retry pass of the same round", () => {
  const at = SOURCE.indexOf("9.0.24 (yaadgaar #261)");
  assert.ok(at > 0, "the 9.0.24 comment");
  const fn = /function suiteRetrySame\(held, tree, m\) \{[\s\S]*?\n\}/.exec(SOURCE);
  assert.ok(fn, "suiteRetrySame");
  const body = fn[0];
  // both sides must be non-empty strings, the held record bound to the held tree and red, of the same round
  for (const want of ['typeof tree !== "string"', 'typeof held.tree !== "string"', "held.round !== m", "held.rec.tree === held.tree", "held.rec.red === true", "tree === held.tree"]) assert.ok(body.includes(want), want);
  // the held tree is the post-coder hasher's tree of the pass whose record was red, set where the retry is sent
  assert.match(SOURCE, /suiteHeld = \{ round: m, tree: h\.fingerprint\.tree, rec: sRec \};/);
  // the skip is tested only in the retry pass
  assert.match(SOURCE, /const same = sr && suiteRetrySame\(suiteHeld, h\.fingerprint\.tree, m\);/);
});

test("9.0.24 #261 (fail closed, unit): suiteRetrySame is false for a missing, empty, other-round or unbound value", () => {
  const src = /function suiteRetrySame\(held, tree, m\) \{[\s\S]*?\n\}/.exec(SOURCE)[0];
  const same = new Function("return (" + src + ")")();
  const rec = { tree: "K1", red: true, exit_code: 1, dep_mounts: 0 };
  const H = (o) => Object.assign({ round: 1, tree: "K1", rec }, o);
  assert.equal(same(H(), "K1", 1), true, "the one match");
  for (const [why, held, tree, m] of [
    ["no held record", null, "K1", 1],
    ["undefined held record", undefined, "K1", 1],
    ["another round", H({ round: 2 }), "K1", 1],
    ["a changed tree", H(), "K1s", 1],
    ["no after tree", H(), undefined, 1],
    ["an empty after tree", H(), "", 1],
    ["a non-string after tree", H(), 1, 1],
    ["an empty held tree", H({ tree: "" }), "", 1],
    ["a non-string held tree", H({ tree: ["K1"] }), "K1", 1],
    ["no held rec", H({ rec: null }), "K1", 1],
    ["a rec not red", H({ rec: Object.assign({}, rec, { red: false }) }), "K1", 1],
    ["a rec red as a string", H({ rec: Object.assign({}, rec, { red: "true" }) }), "K1", 1],
    ["a rec of another tree", H({ rec: Object.assign({}, rec, { tree: "K0" }) }), "K1", 1],
    // 9.0.26 (#260): a record with a read-only dep mount, or no known mount count, is re-run
    ["a rec with a dep mount", H({ rec: Object.assign({}, rec, { dep_mounts: 1 }) }), "K1", 1],
    ["a rec with no mount count", H({ rec: Object.assign({}, rec, { dep_mounts: null }) }), "K1", 1],
  ]) assert.equal(same(held, tree, m), false, why);
});
