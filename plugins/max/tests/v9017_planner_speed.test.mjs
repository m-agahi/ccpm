// max 9.0.17 (yaadgaar #258, options b and e): planner speed.
// (e) A re-plan (fix) round may return a delta, keyed by stable ids, in place of the full 84-94 KB StructuredOutput.
//     Script code merges it onto the last output that cleared the contract checks, and every check of today runs on
//     the merged object; the audit judges the merged criteria and the real plan file. A delta that does not apply
//     cleanly gets one full re-emission in the same round, never a pass. A full reply in a fix round stays valid.
// (b) The planner gets the shipped callers program (the program the script caller check runs) to check its own
//     changed_symbols before hand-off. The script check stays binding and unchanged.
//
// Run: node --test plugins/max/tests/v9017_planner_speed.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { SOURCE, ARGS, ROLE_TEXT, happy, runOne, call, inputsOf, noUnscripted, criteria } from "./harness.mjs";

const REFUSE = (finding) => ({ status: "ok", reason: "defect", verdict: "plan_defect", routed_findings: [{ target: "plan", criterion: "AC1", finding }] });
const APPROVE = { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] };
// a fix round's delta reply (__raw: the harness adds role_file and shared_file, never the full-output defaults).
// review of #215 (B1, nit 1): every delta carries set.held_out_examples, set.tldr and set.plan_diff; delta() adds the
// base's values (the harness default held-out list, the happy stub's tldr and plan_diff) unless d.set names them;
// bare() sends d as given
const REQ = { held_out_examples: [{ criterion_id: "AC1", given: "g", when: "held(1)", then: "h1" }], tldr: "add thing", plan_diff: ["new plan"] };
const bare = (d) => ({ __raw: true, status: "ok", reason: "fixed with a delta", delta: d });
const delta = (d) => bare(Object.assign({}, d, { set: Object.assign({}, REQ, d.set || {}) }));
const heldOf = (out) => {
  const w = out.calls.find((c) => /^infra:held-out:write/.test(c.label));
  assert.ok(w, "a held-out write ran");
  const b64 = /chunk 0 sha256 [0-9a-f]{64}:\n([A-Za-z0-9+/=]+)/.exec(w.prompt);
  assert.ok(b64, "a held-out chunk");
  return JSON.parse(Buffer.from(b64[1], "base64").toString("utf8")).examples;
};
const plannerIn = (out, label) => inputsOf(call(out, label).prompt);
const FIX = "role:scope-and-plan:audit-fix";
const FULL = FIX + ":full";

// ---------------------------------------------------------------- (e) the delta merge

test("9.0.17 #258 (e): round 0 is a full output; a fix round asks for a delta and gets the last validated output as its base", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = delta({ set: { tldr: "add thing, fixed" } });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const r0 = plannerIn(out, "role:scope-and-plan");
  assert.ok(!("output_mode" in r0) && !("delta_base" in r0), "round 0 has no delta inputs");
  const r1 = plannerIn(out, FIX);
  assert.equal(r1.output_mode, "delta");
  assert.equal(r1.delta_base.plan_path, "docs/plans/x.md");
  assert.deepEqual(r1.delta_base.criteria, s["role:scope-and-plan"].criteria);
  // the base the planner sees holds no held-out example and no role-file or status keys
  for (const k of ["held_out_examples", "status", "reason", "role_file", "shared_file", "memory_notes"]) assert.ok(!(k in r1.delta_base), k);
  assert.ok(!out.labels.includes(FULL), "a clean delta needs no full re-emission");
  assert.equal(out.result.tldr, "add thing, fixed");
});

test("9.0.17 #258 (e): the merged object goes through every check: the audit, the callers check and the seal see the merge", async () => {
  const s = happy();
  s["role:scope-and-plan"].changed_symbols = [{ symbol: "foo", occurrences: [{ at: "src/x.py:1", criterion: "AC1", dont_care: null }] }];
  s["role:plan-audit"] = REFUSE("AC2 is not observable");
  const ac2 = { id: "AC2", text: "behaviour 2, now observable", test_files: ["tests/test_b.py"] };
  const ac3 = { id: "AC3", text: "behaviour 3", test_files: ["tests/test_c.py"] };
  s[FIX] = delta({
    criteria: { upsert: [ac2, ac3] },
    changed_symbols: { upsert: [{ symbol: "bar", occurrences: [{ at: "src/y.py:4", criterion: "AC3", dont_care: null }] }] },
  });
  s["infra:callers"] = { status: "ok", reason: "grepped", occurrences: { foo: ["src/x.py:1"] }, capped: [], auto_dont_care: { foo: [] }, doctest_md: [] };
  s["infra:callers:audit-fix"] = { status: "ok", reason: "grepped", occurrences: { foo: ["src/x.py:1"], bar: ["src/y.py:4"] }, capped: [], auto_dont_care: { foo: [], bar: [] }, doctest_md: [] };
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  // the caller check ran on the merged map: the base symbol and the delta's new one
  assert.deepEqual(inputsOf(call(out, "infra:callers:audit-fix").prompt).symbols, ["foo", "bar"]);
  // the audit judged the full merged criteria (replaced in place, new appended)
  const audit = inputsOf(call(out, "role:plan-audit:audit-fix").prompt);
  assert.deepEqual(audit.criteria.map((c) => [c.id, c.text]), [["AC1", "behaviour 1"], ["AC2", "behaviour 2, now observable"], ["AC3", "behaviour 3"]]);
  assert.deepEqual(audit.changed_symbols.map((e) => e.symbol), ["foo", "bar"]);
  // the sealed plan counts the merged criteria
  assert.equal(out.result.fleet_size.criteria, 3);
});

test("9.0.17 #258 (e): a delta that breaks a check gets the same refusal as the same full object (confusable character)", async () => {
  const refusalOf = async (fix) => {
    const s = happy();
    s["role:plan-audit"] = REFUSE("r0");
    s[FIX] = fix(s);
    s["role:scope-and-plan:audit-fix-2"] = s["role:scope-and-plan"];
    s["role:plan-audit:audit-fix-2"] = APPROVE;
    const out = await runOne(s, ARGS);
    return out.logs.find((l) => /re-plan round 2 of 2/.test(l));
  };
  const bad = { id: "AC2", text: "behaviour 2", test_files: ["tests/test_b.py"] };
  const viaDelta = await refusalOf(() => delta({ criteria: { upsert: [bad] } }));
  const viaFull = await refusalOf((s) => Object.assign({}, s["role:scope-and-plan"], { criteria: [s["role:scope-and-plan"].criteria[0], bad] }));
  assert.match(String(viaDelta), /confusable character: re-plan round 2 of 2/);
  assert.equal(viaDelta, viaFull);
});

test("9.0.17 #258 (e): a delta that changes nothing is a no-progress stop, as the same full draft is", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = delta({});
  s["role:plan-audit:audit-fix"] = REFUSE("r0");
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.match(out.result.reason, /no progress/);
  assert.ok(!out.labels.includes(FULL));
  assert.ok(!out.labels.includes("infra:commit-plan"));
});

test("9.0.17 #258 (e): a delta that drops a symbol of an earlier round is refused as the full drop is", async () => {
  const s = happy();
  s["role:scope-and-plan"].changed_symbols = [{ symbol: "foo", occurrences: [{ at: "src/x.py:1", criterion: "AC1", dont_care: null }] }];
  s["infra:callers"] = { status: "ok", reason: "grepped", occurrences: { foo: ["src/x.py:1"] }, capped: [], auto_dont_care: { foo: [] }, doctest_md: [] };
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = delta({ changed_symbols: { remove: ["foo"] } });
  const out = await runOne(s, { ...ARGS });
  assert.ok(out.logs.some((l) => /changed_symbols dropped a symbol of an earlier round: re-plan round 2 of 2/.test(l)), out.logs.join("\n"));
});

for (const k of ["held_out_examples", "tldr", "plan_diff"])
  test("9.0.17 review of #215 (B1, nit 1): a delta without set." + k + " is refused and falls back to the full output", async () => {
    const s = happy();
    s["role:plan-audit"] = REFUSE("r0");
    const set = Object.assign({}, REQ, { tldr: "t2" });
    delete set[k];
    s[FIX] = bare({ set });
    s[FULL] = Object.assign({}, s["role:scope-and-plan"], { tldr: "full fallback" });
    s["role:plan-audit:audit-fix"] = APPROVE;
    const out = await runOne(s, ARGS);
    noUnscripted(out);
    assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
    assert.ok(out.labels.includes(FULL), k);
    assert.ok(out.logs.some((l) => l.includes("delta refused (set." + k + " is required in every delta")), out.logs.join("\n"));
    assert.equal(out.result.tldr, "full fallback");
  });

test("9.0.17 review of #215 (B1): a delta that adds AC3 with the whole held-out list seals examples for AC3", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("AC3 is missing");
  const ac3 = { id: "AC3", text: "behaviour 3", test_files: ["tests/test_c.py"] };
  const held = [REQ.held_out_examples[0], { criterion_id: "AC3", given: "g3", when: "call three", then: "3" }];
  s[FIX] = delta({ set: { held_out_examples: held, plan_diff: ["new plan", "AC3"] }, criteria: { upsert: [ac3] } });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(!out.labels.includes(FULL));
  assert.deepEqual(heldOf(out), held);
});

test("9.0.17 review of #215 (nit 2): a full reply in a fix round that drifts is retried under the full schema", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = Object.assign({}, s["role:scope-and-plan"], { __raw: true });
  s[FIX + ":retry"] = Object.assign({}, s["role:scope-and-plan"], { plan_diff: ["new plan", "retried"] });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok("delta" in call(out, FIX).opts.schema.properties, "the fix round itself offers the delta");
  const rs = call(out, FIX + ":retry").opts.schema;
  assert.ok(!("delta" in rs.properties), "the drift retry asks for the full object");
  assert.ok(!out.labels.includes(FULL));
});

// ---------------------------------------------------------------- (e) a bad delta falls back to a full output

const BAD = [
  ["an unknown delta key", { rename: {} }],
  ["an unknown set key", { set: { plan_path: "docs/plans/y.md" } }],
  ["a removed id the base does not hold", { criteria: { remove: ["AC9"] } }],
  ["an id in upsert and remove", { criteria: { upsert: [{ id: "AC1", text: "t", test_files: ["tests/test_a.py"] }], remove: ["AC1"] } }],
  ["an id twice in upsert", { criteria: { upsert: [{ id: "AC3", text: "t", test_files: ["tests/test_c.py"] }, { id: "AC3", text: "u", test_files: ["tests/test_c.py"] }] } }],
  ["a schema miss in the merged object", { criteria: { upsert: [{ id: "AC3", text: "t" }] } }],
];
for (const [what, d] of BAD)
  test("9.0.17 #258 (e): " + what + " falls back to one full re-emission in the same round, never a pass", async () => {
    const s = happy();
    s["role:plan-audit"] = REFUSE("r0");
    s[FIX] = delta(d);
    s[FULL] = Object.assign({}, s["role:scope-and-plan"], { tldr: "full fallback" });
    s["role:plan-audit:audit-fix"] = APPROVE;
    const out = await runOne(s, ARGS);
    noUnscripted(out);
    assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
    assert.deepEqual(out.labels.filter((l) => l.startsWith("role:scope-and-plan")), ["role:scope-and-plan", FIX, FULL]);
    const fin = plannerIn(out, FULL);
    assert.ok(!("output_mode" in fin) && !("delta_base" in fin), "the fallback asks for the full object");
    assert.equal(typeof fin.delta_refused, "string");
    assert.ok(out.logs.some((l) => /delta refused/.test(l)));
    assert.equal(out.result.tldr, "full fallback");
    // the same round: no third planner round, the audit of round 1 judged the full output
    assert.ok(!out.labels.some((l) => /audit-fix-2/.test(l)));
  });

test("9.0.17 #258 (e): a delta beside full-output keys is refused (one shape per reply)", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = Object.assign(delta({ set: { tldr: "x" } }), { criteria: criteria(1) });
  s[FULL] = Object.assign({}, s["role:scope-and-plan"], { tldr: "full fallback" });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  assert.ok(out.labels.includes(FULL));
  assert.equal(out.result.tldr, "full fallback");
});

test("9.0.17 #258 (e): a fallback that drifts stops on the contract, as today's drift retry does", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = delta({ rename: {} });
  s[FULL] = { __raw: true, status: "ok", reason: "still a delta", delta: {} };
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.match(out.result.reason, /contract drift/);
  assert.ok(!out.labels.includes("infra:commit-plan"));
});

test("9.0.17 #258 (e): a full reply in a fix round is still accepted with no extra call", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = Object.assign({}, s["role:scope-and-plan"], { tldr: "full in a fix round" });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(!out.labels.includes(FULL));
  assert.equal(out.result.tldr, "full in a fix round");
});

test("9.0.17 #258 (e): a round refused for contract drift gives no delta base (the next round is a full output)", async () => {
  const s = happy();
  s["role:scope-and-plan"].plan_diff = [];
  s[FIX] = Object.assign({}, s["role:scope-and-plan"], { plan_diff: ["new plan"] });
  const out = await runOne(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const r1 = plannerIn(out, FIX);
  assert.ok(!("output_mode" in r1) && !("delta_base" in r1));
});

// ---------------------------------------------------------------- (b) the planner's callers self-check

test("9.0.17 #258 (b): every planner round gets the shipped callers program, its cap and the runtime-doc list", async () => {
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = delta({ set: { tldr: "t2" } });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  for (const l of ["role:scope-and-plan", FIX]) {
    const i = plannerIn(out, l);
    assert.match(i.callers_cmd, /^python3 -I '[^']*\/callers\.py'$/, l);
    assert.equal(i.callers_cap, 100, l);
    assert.ok(Array.isArray(i.runtime_docs), l);
  }
  // the script caller check is unchanged: it still runs the program itself, after the planner
  assert.match(SOURCE, /const cc = await callerCheck\("infra:callers" \+ sfx, cs\.clean, ctx\.common\.worktree, planPath, ctx\.runtimeDocs\);/);
});

test("9.0.17 #258 (b, e): the planner role points at the self-check and delta rules; the rules ride as inputs", async () => {
  const t = ROLE_TEXT["scope-and-plan"];
  assert.match(t, /`callers_cmd`, `callers_cap`, `runtime_docs`, `self_check_rules`: before you return, check `changed_symbols` with that program/);
  assert.match(t, /`output_mode`, `delta_base`, `delta_rules` \(re-plan rounds\): return a delta onto `delta_base`/);
  assert.match(t, /`delta_refused`: return the full object/);
  const s = happy();
  s["role:plan-audit"] = REFUSE("r0");
  s[FIX] = delta({ rename: {} });
  s[FULL] = Object.assign({}, s["role:scope-and-plan"], { tldr: "full fallback" });
  s["role:plan-audit:audit-fix"] = APPROVE;
  const out = await runOne(s, ARGS);
  const r0 = plannerIn(out, "role:scope-and-plan");
  assert.match(r0.self_check_rules, /<callers_cmd> <worktree> <plan_path> '<symbols json>' <callers_cap> '<runtime_docs json>'/);
  assert.match(r0.self_check_rules, /not in auto_dont_care/);
  assert.match(r0.self_check_rules, /at most 30 symbols/);
  assert.ok(!("delta_rules" in r0));
  const r1 = plannerIn(out, FIX);
  assert.match(r1.delta_rules, /"upsert"/);
  assert.match(r1.delta_rules, /plan_path never changes/);
  assert.ok(!("delta_rules" in plannerIn(out, FULL)));
});
