// 8.10.0 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 5.2 and 9, decision D7): the
// behaviour change the design expected, and accepted, is not there.
//
// The design said: before 8.10.0, replan ran inside buildFromRef, so a Stop thrown in an in-run
// re-plan after update-branch (state.prUpdated) passed buildFromRef's catch and ran the CI
// write-back (ciWriteBack, a closure of buildFromRef); after the split replan runs in the parent,
// so it would not. But every plan_wrong site is `return planWrong(...)` in an async function: the
// try returns the re-plan's promise, and a try never catches the rejection of a promise it
// returns (only `return await` would). So 8.9.40 never ran that write-back either. The
// differential run of the split PR ran this scenario on 8.9.40's single dist and on the pair:
// the labels, every prompt and the result are equal. This test pins that: the stop is the same,
// and no CI write-back runs, before and after the split.
//
// The test injects the facts that path needs into the dists: the child marks the PR updated and a
// CI verdict before a pr-review plan finding re-plans; the engine's replan stops at once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, happy, run, onDists } from "./harness.mjs";

const REVIEW_PLAN = {
  status: "ok",
  reason: "plan conflict",
  verdict: "changes_requested",
  findings: [{ id: "R1", severity: "blocking", category: "correctness", file: "src/x.py", line: 3, summary: "the fix contradicts frozen test tests/test_a.py", evidence: "AC1 says 4", target: "plan" }],
  touches_gate: false,
  checked: ["diff"],
};
const AT_PLAN = 'if(fix.plan)return planWrong("pr-review",fix.plan,approvedSha,shipTree);';
const CI = 'state.prUpdated=true;state.ci={verdict:"red",checks:[],fix_rounds:1,merged:false,auto_merge_enabled:false};';
const AT_REPLAN = "async function replan(ctx){";
const STOP = 'halt("s","needs_human","replan probe stop","ci");';
const WB_RE = /^infra:(yaadgaar-|comments-|gh-identity:comments)/;

function scenario() {
  const s = happy();
  s["role:pr-review:v1"] = REVIEW_PLAN;
  onDists(s, (t) => t.replace(AT_PLAN, CI + AT_PLAN).replace(AT_REPLAN, AT_REPLAN + STOP));
  assert.ok(s.__children["ccpmcwf:build-run"].includes(CI + AT_PLAN), "the child holds the pr-review plan_wrong return");
  assert.ok(s.__source.includes(AT_REPLAN + STOP), "the engine holds replan");
  return s;
}

test("8.10.0 #113 D7: a Stop in an in-run re-plan after update-branch is the same stop, with no CI write-back (as in 8.9.40)", async () => {
  const out = await run(scenario(), ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.reason, "replan probe stop");
  assert.equal(out.result.stop_class, "safety");
  assert.equal(out.result.stop_gate, "ci");
  // as in 8.9.40: no ci_write_back on the result, and no write-back agent after the review
  assert.equal(out.result.ci_write_back, undefined);
  const after = out.build.labels.slice(out.build.labels.indexOf("role:pr-review:v1") + 1);
  assert.deepEqual(after.filter((l) => WB_RE.test(l)), [], after.join(", "));
  assert.ok(out.result.gate_log.includes("replan probe stop"));
});
