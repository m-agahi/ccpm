// ccpmcwf 8.10.10 (yaadgaar #192): the harness matches each phase() title, and each agent's opts.phase, to
// meta.phases literally. A title that is not listed becomes its own group, and no listed phase gets work: in
// 8.9.25..8.10.9 the run tag "<repo> #<task> <mode>: " made every title unlisted, so /workflows showed all 14
// listed phases as "Not started yet". Each title is now a literal from the file's meta.phases (the child
// build-run.js has no meta.phases: it uses the parent's list, the runtime drops its phase() calls), and the
// run's identity goes to log() (the narrator line). "Cleanup" (the teardown agents) is the 15th listed phase.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { DISTS as DIST_ROWS } from "../scripts/build-workflow.mjs";
import { DISTS, metaPhases } from "./harness.mjs";

const PARENT = DIST_ROWS[0].name;
const listOf = (name) => metaPhases(DISTS[name]) || metaPhases(DISTS[PARENT]);

test("8.10.10 #192: the parent lists 15 phases, Cleanup last; the child lists none (it uses the parent's)", () => {
  const p = metaPhases(DISTS[PARENT]);
  assert.deepEqual(p, ["Preflight", "Intake", "Workspace", "Plan", "Auto-confirm", "Verify", "Tests", "Freeze", "Code", "Re-plan", "PR", "Review", "Write-back", "CI", "Cleanup"]);
  for (const d of DIST_ROWS.slice(1)) assert.equal(metaPhases(DISTS[d.name]), null, d.name + " has its own meta.phases: give it its own check list");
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
