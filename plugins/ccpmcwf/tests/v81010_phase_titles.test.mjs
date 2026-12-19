// ccpmcwf 8.10.10 (yaadgaar #192): the harness matches each phase() title, and each agent's opts.phase, to
// meta.phases literally. A title that is not listed becomes its own group, and no listed phase gets work: in
// 8.9.25..8.10.9 the run tag "<repo> #<task> <mode>: " made every title unlisted, so /workflows showed all 14
// listed phases as "Not started yet". Each title is now a literal from the file's meta.phases, and the run's
// identity goes to log() (the narrator line). "Cleanup" (the teardown agents) is the parent's last listed phase.
//
// 8.10.20 (yaadgaar #193): each dist has its own meta.phases. The runtime drops a child's phase() calls and shows
// every child agent under "▸ ccpmcwf:build-run", so the parent listed 8 phases (Verify..CI) that stayed "Not started
// yet" in every build run. The parent now lists only its own phases plus one "Build" phase, opened around the
// workflow(build-run) call; the child lists its own titles, and each file is checked against its own list.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { DISTS as DIST_ROWS } from "../scripts/build-workflow.mjs";
import { DISTS, metaPhases } from "./harness.mjs";

const PARENT = DIST_ROWS[0].name;
// 8.10.20 (#193): each file is checked against its own list (no fallback to the parent's)
const listOf = (name) => {
  const l = metaPhases(DISTS[name]);
  assert.ok(l, name + " has no meta.phases");
  return l;
};
const PARENT_LIST = ["Preflight", "Intake", "Workspace", "Plan", "Auto-confirm", "Build", "Re-plan", "Cleanup"];
const CHILD_LIST = ["Verify", "Auto-confirm", "Tests", "Freeze", "Code", "PR", "Review", "Write-back", "CI"];

test("8.10.20 #193: the parent lists its own 8 phases, one Build phase for the child, Cleanup last", () => {
  assert.deepEqual(metaPhases(DISTS[PARENT]), PARENT_LIST);
});

test("8.10.20 #193: the child build-run.js lists its own phases; none of the child-only ones is in the parent's list", () => {
  assert.deepEqual(DIST_ROWS.map((d) => d.name), [PARENT, "run"]);
  assert.deepEqual(metaPhases(DISTS["run"]), CHILD_LIST);
  for (const t of CHILD_LIST.filter((x) => x !== "Auto-confirm")) assert.ok(!PARENT_LIST.includes(t), t);
});

test("8.10.20 #193: the parent opens phase(\"Build\") just before the workflow(build-run) call of the build", () => {
  const text = DISTS[PARENT];
  const calls = [...text.matchAll(/(?<![\w$.])phase\("Build"\)/g)];
  assert.equal(calls.length, 1, "one phase(\"Build\") call");
  const i = text.indexOf("r=await workflow(RUN_WORKFLOW,seamPack(");
  assert.ok(i > 0, "the build's workflow(build-run) call");
  const between = text.slice(calls[0].index + calls[0][0].length, i);
  assert.doesNotMatch(between, /(?<![\w$.])(phase|agentT?|agent|parallel)\(/, "nothing between phase(\"Build\") and the child call: " + between);
  assert.equal(between, ";\n", JSON.stringify(between));
});

for (const d of DIST_ROWS) {
  test("8.10.10 #192: " + d.file + ": every phase() title is a literal of its meta.phases", () => {
    const text = DISTS[d.name];
    const list = listOf(d.name);
    const calls = text.match(/(?<![\w$.])phase\(/g) || [];
    const lits = [...text.matchAll(/(?<![\w$.])phase\("([^"\\]*)"\)/g)].map((m) => m[1]);
    assert.ok(lits.length > 0, "no phase() call");
    assert.equal(lits.length, calls.length, "a phase() call whose title is not one string literal");
    for (const t of lits) assert.ok(list.includes(t), "phase(" + JSON.stringify(t) + ") is not in meta.phases");
  });

  test("8.10.10 #192: " + d.file + ": every phase: and phaseName: option is a listed literal or a plain name", () => {
    const text = DISTS[d.name];
    const list = listOf(d.name);
    let n = 0;
    for (const m of text.matchAll(/(?<![\w$])(phase|phaseName)\s*:\s*([^,}\n]*)/g)) {
      const v = m[2].trim();
      const lit = /^"([^"\\]*)"$/.exec(v);
      if (lit) assert.ok(list.includes(lit[1]), m[0] + ": not in meta.phases");
      else assert.match(v, /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/, m[0] + ": a phase title built with a template or a concatenation");
      n++;
    }
    assert.ok(n > 0, "no phase option");
    assert.doesNotMatch(text, /(?<![\w$])phase(Name)?\s*:\s*`/, "a template phase title");
  });
}
