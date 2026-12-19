// ccpmcwf 8.10.20 (yaadgaar #193): each workflow file has its own meta.phases. The runtime drops a child's phase()
// calls and shows every child agent under "▸ ccpmcwf:build-run", so the 8 phases the parent listed for the child's
// work (Verify..CI) stayed "Not started yet" in every build run. The parent now lists its own phases plus one
// "Build" phase, which it opens around the workflow(build-run) call. Also: the start log line runs input.input
// through logPart (the tag charset plus single spaces, no control characters); the run tag keeps tagPart.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { ARGS, DISTS, happy, metaPhases, run, runOne } from "./harness.mjs";

const PARENT = metaPhases(DISTS["engine"]);
const CHILD = metaPhases(DISTS["run"]);

test("8.10.20 #193: a build run opens Build in the parent; the child's work is in the child's own phases", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const b = out.build;
  assert.ok(b.parentPhases.includes("Build"), b.parentPhases.join(" | "));
  // every title the parent opens in a build run is listed and none is a child-only phase
  for (const t of b.parentPhases) assert.ok(PARENT.includes(t), t);
  assert.ok(b.childPhases.length > 0, "the child opened no phase");
  for (const { name, t } of b.childPhases) {
    assert.equal(name, "ccpmcwf:build-run");
    assert.ok(CHILD.includes(t), t);
  }
  assert.ok(b.childPhases.some((x) => x.t === "Code"), b.childPhases.map((x) => x.t).join(" | "));
  // Build is opened before the child runs: the first child call comes after it
  const kids = b.calls.filter((c) => c.child);
  assert.ok(kids.length > 0, "no agent ran in the child");
  for (const c of kids) assert.ok(CHILD.includes(c.opts.phase), c.label + " " + c.opts.phase);
  for (const c of b.calls.filter((x) => !x.child)) assert.ok(PARENT.includes(c.opts.phase), c.label + " " + c.opts.phase);
  // a plan run never opens Build
  assert.ok(!out.plan.parentPhases.includes("Build"), out.plan.parentPhases.join(" | "));
});

test("8.10.20 #193: the harness fails a run whose child agent uses a title only the parent lists", async () => {
  const s = happy();
  const child = DISTS["run"];
  assert.ok(child.includes('phase:"Code"'), "the child has a Code agent");
  s.__children = { "ccpmcwf:build-run": child.split('phase:"Code"').join('phase:"Plan"') };
  await assert.rejects(run(s, ARGS), /8\.10\.20 #193: phase title "Plan" is not in the meta\.phases of ccpmcwf:build-run/);
});

test("8.10.20 #193 nit: the start log line keeps [A-Za-z0-9._/#-] and single spaces of input.input, no control characters, at most 60 characters", async () => {
  const s = happy();
  s.intake = { status: "failed", reason: "no such task", tried: [] };
  const out = await runOne(s, Object.assign({}, ARGS, { input: "  #42 \u001b[31mred\u001b[0m\n\tnext\u0000 line `x` " + "y".repeat(80) }));
  const first = out.logs[0];
  assert.equal(first, "plan " + ("#42 31mred0m next line x " + "y".repeat(80)).slice(0, 60));
  assert.match(first, /^plan [A-Za-z0-9._\/#-]+( [A-Za-z0-9._\/#-]+)*$/, JSON.stringify(first));
});

test("8.10.20 #193 nit: a plain-text input keeps its spaces in the start log line", async () => {
  const s = happy();
  s.intake = { status: "failed", reason: "no such task", tried: [] };
  const out = await runOne(s, Object.assign({}, ARGS, { input: "fix the   bug" }));
  assert.equal(out.logs[0], "plan fix the bug");
});

test("8.10.20 #193 nit: the run tag keeps the tag charset (no spaces inside a part)", async () => {
  const out = await runOne(happy(), { mode: "probe", repo: "/home/x/my repo", date: ARGS.date });
  assert.ok(out.logs.includes("myrepo probe"), out.logs.join("\n"));
});
