// 8.10.2 (yaadgaar #113 PR4, docs/engine-split.md D5, Max's ruling "no cross-version plan refs"): a plan ref
// sealed by another fleet version, or with no sealed fleet version, is refused in the build (a safety stop):
// the role prompts and schemas that sealed it are not the ones that would build it. Before 8.10.2 the build
// only logged the sealed version. A re-planned ref now seals this run's preflight record too, so an in-run
// re-plan and a later resume of its ref still build.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, happy, runOne, sha256, canon, inputsOf, noUnscripted } from "./harness.mjs";

const VERSION = "9.0.13";
// the sealed plan ref rewritten in the store (resealed); returns the tiny ref (as v5_roles)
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
const build = (s, tiny) => runOne(s, { mode: "build", plan_ref: tiny, date: ARGS.date, project: "o/r" });

test("8.10.2 #113 PR4: a plan ref sealed by another fleet version is a safety stop before any role, naming both versions", async () => {
  for (const v of ["8.10.0", "8.10.3", "4.0.2"]) {
    const s = happy();
    const plan = await runOne(s, ARGS);
    const tiny = reseal(s, plan.result.plan_ref, (o) => (o.history.preflight.fleet_version = v));
    const b = await build(s, tiny);
    assert.equal(b.result.status, "needs_human", v + ": " + b.result.reason);
    assert.equal(b.result.stop_class, "safety", v);
    assert.equal(b.result.reason, "plan ref " + tiny.plan_ref + " was sealed by fleet " + v + "; this is max " + VERSION + ": a plan ref never crosses fleet versions, so re-run plan with /max:build-task <task>", v);
    assert.equal(b.result.recover.action, "none", v);
    assert.ok(!b.calls.some((c) => /^role:/.test(c.label)), v + ": no role ran");
  }
});

test("8.10.2 #113 PR4: a plan ref with no sealed fleet version (no history.preflight) is refused the same way", async () => {
  const s = happy();
  const plan = await runOne(s, ARGS);
  const tiny = reseal(s, plan.result.plan_ref, (o) => delete o.history.preflight);
  const b = await build(s, tiny);
  assert.equal(b.result.status, "needs_human", b.result.reason);
  assert.equal(b.result.stop_class, "safety");
  assert.equal(b.result.reason, "plan ref " + tiny.plan_ref + " was sealed by fleet (no fleet version sealed); this is max " + VERSION + ": a plan ref never crosses fleet versions, so re-run plan with /max:build-task <task>");
});

test("8.10.2 #113 PR4: a plan ref of this fleet version builds", async () => {
  const s = happy();
  const plan = await runOne(s, ARGS);
  const b = await build(s, plan.result.plan_ref);
  noUnscripted(b);
  assert.equal(b.result.status, "ok", b.result.reason);
});
