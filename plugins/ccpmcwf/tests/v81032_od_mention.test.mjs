// ccpmcwf 8.10.32 (yaadgaar #215): a real "## Open decisions" section that counts 0 ("None.") plus a
// decisions mention outside the recognised sections (a bold "**Open decisions:**" block) is unknown
// (unparsed_mention), so the run asks. The mention flag no longer drops when a heading exists.
// "Questions for ..." headings stay a plan-audit judgement. The Build question's confirm_reason says
// that choosing Build relaunches with no confirm, so the auto gates do not re-run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ARGS, SCRIPTS_SRC, happy, runOne, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PH = join(SCRIPTS_SRC, "plan_hash.py");

function sectionsOf(doc) {
  const wt = scratchRepo("fleet-81032-");
  try {
    mkdirSync(join(wt, "docs/plans"), { recursive: true });
    writeFileSync(join(wt, "docs/plans/x.md"), doc);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "plan");
    const rev = sh(wt, "git", "rev-parse", "HEAD").trim();
    const r = spawnSync("python3", ["-I", PH, wt, rev, "docs/plans/x.md", "sections"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

test("8.10.32 #215 P1: heading 'None.' plus a bold Open decisions block elsewhere is unknown (unparsed_mention)", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone.\n\n## Scope\n\n**Open decisions:** pick A or B.\n");
  assert.equal(o.open_decisions_count, null);
  assert.equal(o.open_decisions_unknown, "unparsed_mention");
});

test("8.10.32 #215 P2: heading 'None.' alone stays count 0, not unknown", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone.\n\n## Scope\n\nthings\n");
  assert.equal(o.open_decisions_count, 0);
  assert.equal(o.open_decisions_unknown, null);
});

test("8.10.32 #215 P3: a bold block alone (no heading) is unknown (unparsed_mention), as before", () => {
  const o = sectionsOf("# Plan\n\n**Open decisions:**\n\n- pick A\n");
  assert.equal(o.open_decisions_count, null);
  assert.equal(o.open_decisions_unknown, "unparsed_mention");
});

test("8.10.32 #215 P4: a real count plus a mention elsewhere keeps the count", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\n- pick A\n- pick B\n\n## Scope\n\n**Open decisions:** see above.\n");
  assert.equal(o.open_decisions_count, 2);
  assert.equal(o.open_decisions_unknown, null);
});

test("8.10.32 #215 P5: a 'Questions for Max' heading is not parsed: heading 'None.' plus it stays 0", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone.\n\n## Questions for Max\n\n- which?\n");
  assert.equal(o.open_decisions_count, 0);
  assert.equal(o.open_decisions_unknown, null);
});

test("8.10.32 #215 P6: a mention inside the Open decisions section itself is not 'outside'", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone. (all open decisions were ruled.)\n");
  assert.equal(o.open_decisions_unknown, null);
});

// review of #191 (FIX-FIRST)
test("8.10.32 #215 F1: a heading that closes the Open decisions section and names open decisions is a mention outside", () => {
  for (const h of ["## Still-unresolved open decisions", "## Resolved open decisions", "# Open decisions left", "## Open-decisions list", "## Open\u2013decisions", "## Open decision"]) {
    const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone\n\n" + h + "\n\n- A or B\n");
    // "# Open decisions left" is itself a recognised heading (a second section): its items count
    if (h === "# Open decisions left") { assert.equal(o.open_decisions_count, 1, h); continue; }
    assert.equal(o.open_decisions_count, null, h);
    assert.equal(o.open_decisions_unknown, "unparsed_mention", h);
  }
});

test("8.10.32 #215 F2: a Non-goals heading that names open decisions is a mention outside", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone.\n\n## Non-goals and open decisions\n\n- no X\n");
  assert.equal(o.open_decisions_count, null);
  assert.equal(o.open_decisions_unknown, "unparsed_mention");
});

test("8.10.32 #215 F3: a deeper heading inside the section stays inside (no mention)", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone.\n\n### Open decisions notes\n\nNone.\n");
  assert.equal(o.open_decisions_unknown, null);
});

test("8.10.32 #215 F4: a singular or hyphenated mention in another section is a mention", () => {
  for (const line of ["An open decision remains: A or B.", "Open-decisions: A or B."]) {
    const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone.\n\n## Scope\n\n" + line + "\n");
    assert.equal(o.open_decisions_unknown, "unparsed_mention", line);
  }
});

// delta review of #191 (FIX-FIRST)
test("8.10.32 #215 D1: a soft hyphen in the mention reads as a space, not as nothing", () => {
  for (const line of ["**Open\u00addecisions:** A or B", "**Open\u00ad decisions:** A", "Open\u2014decisions: A"]) {
    const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone\n\n## Scope\n\n" + line + "\n");
    assert.equal(o.open_decisions_unknown, "unparsed_mention", JSON.stringify(line));
    assert.equal(o.open_decisions_count, null);
  }
});

test("8.10.32 #215 D4: fullwidth, small and Unicode Pd hyphens in a mention read as a space", () => {
  for (const d of ["\uFF0D", "\uFE63", "\uFE58", "\u2011", "\u2010", "\u2012", "\u2015", "\u2212"]) {
    const o = sectionsOf("# Plan\n\n## Open decisions\n\nNone\n\n## Scope\n\nOpen" + d + "decisions: A or B\n");
    assert.equal(o.open_decisions_unknown, "unparsed_mention", "U+" + d.codePointAt(0).toString(16));
  }
});

test("8.10.32 #215 D2: an empty Open decisions section (no text, not even None.) is unknown (empty_section)", () => {
  for (const doc of ["# Plan\n\n## Open decisions\n\n## Decision A\n\n- A or B\n", "## Open decisions\n", "## Open decisions\n\n\n## Scope\n\nthings\n"]) {
    const o = sectionsOf(doc);
    assert.equal(o.open_decisions_count, null, doc);
    assert.equal(o.open_decisions_unknown, "empty_section", doc);
  }
  // None. and a real item stay as before
  assert.equal(sectionsOf("## Open decisions\n\nNone.\n").open_decisions_count, 0);
  assert.equal(sectionsOf("## Open decisions\n\n- A\n").open_decisions_count, 1);
});

test("8.10.32 #215 D3: the engine accepts empty_section as an unknown reason and asks", async () => {
  const s = happy();
  Object.assign(s["role:scope-and-plan"], { change_kind: "bug_fix", new_behaviour: false, est_diff_lines: 80 });
  s.__sections = { open_decisions_count: null, open_decisions_unknown: "empty_section", open_decisions: null, non_goals: null, truncated: false };
  const out = await runOne(s, { ...ARGS, confirm: "auto" });
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.result.ask_reason, "open_decisions");
  assert.equal(out.result.open_decisions_unknown, "empty_section");
});

// ---------------------------------------------------------------- E: the Build question's reason

const OD = { open_decisions_count: 2, open_decisions_unknown: null, open_decisions: "1. A or B?\n2. C or D?", non_goals: "- no X", truncated: false };
const UNK = { open_decisions_count: null, open_decisions_unknown: "unparsed_mention", open_decisions: "None.", non_goals: "- no X", truncated: false };
test("8.10.32 #215 E1: the open-decisions confirm_reason says Build relaunches with no confirm and the auto gates will not run", async () => {
  for (const confirm of ["default", "auto"]) {
    for (const sec of [OD, UNK]) {
      const s = happy();
      Object.assign(s["role:scope-and-plan"], { change_kind: "bug_fix", new_behaviour: false, est_diff_lines: 80 });
      s.__sections = sec;
      const out = await runOne(s, { ...ARGS, confirm });
      assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
      assert.equal(out.result.ask_reason, "open_decisions");
      assert.match(out.result.confirm_reason, /choosing Build relaunches with no confirm, so the auto gates will not run/, confirm);
    }
  }
});

test("8.10.32 #215 E2: the unattended plan_wrong log line keeps out the Build suffix; the unknown wording covers a mention with a heading", () => {
  const src = readFileSync(join(SCRIPTS_SRC, "..", "src", "build-engine.js"), "utf8");
  assert.match(src, /autoDecide\("plan_wrong", "ask", who \+ " re-plan " \+ n \+ ": " \+ openDecisionsText\(pc\.sections, false\)\)/);
  assert.match(src, /cannot be read, with no heading, an empty section or a mention outside the recognised sections/);
});
