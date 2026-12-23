// max 9.0.13 (yaadgaar #236, car 11 of #126): the result reports the budget it spent.
// - capped_agents: capped() at finish (the count the 100-agent cap uses; path checks, census, build resets, tail,
//   pages and the lock claim stay outside it), next to agents (the raw count).
// - loopbacks: state.loop.loopbacks at finish (null when state.loop does not exist).
// Purely additive: no cap, limit or stop changes.
//
// Run: node --test plugins/max/tests/v9013_budget_report.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, PB, HASHES, happy, runOne, run } from "./harness.mjs";

const edges = (out) => out.logs.filter((l) => /^edge /.test(l)).length;

test("9.0.13 #236: a plan result carries capped_agents (a number, at most agents) and loopbacks (0 without a loop-back)", async () => {
  const out = await runOne(happy(), ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(typeof out.result.capped_agents, "number");
  assert.ok(out.result.capped_agents <= out.result.agents);
  assert.equal(out.result.loopbacks, 0);
  assert.equal(out.result.loopbacks, edges(out));
});

test("9.0.13 #236: a build result (through the seam) carries capped_agents below agents and loopbacks equal to the edge lines", async () => {
  const s = happy();
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(typeof out.result.capped_agents, "number");
  assert.ok(out.result.capped_agents < out.result.agents, "the lock claim and the tail stay outside the cap");
  assert.equal(out.result.loopbacks, 0);
});

test("9.0.13 #236: a build with a loop-back reports loopbacks equal to the count of edge lines", async () => {
  const s = happy({
    script: {
      "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_code", routed_findings: [{ target: "code", criterion: "AC1", finding: "x" }] },
      "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
      "hasher:post-coder:r2": { status: "ok", fingerprint: { head: PB, tree: "K2" }, hashes: HASHES },
      "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K2" } },
      "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    },
  });
  const plan = await runOne(s, ARGS);
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: plan.result.plan_ref });
  delete b.input;
  const out = await runOne(s, b);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(edges(out) >= 1);
  assert.equal(out.result.loopbacks, edges(out));
  assert.ok(out.result.capped_agents < out.result.agents);
});
