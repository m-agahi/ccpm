// max 8.10.21 (yaadgaar #207, ADR-1761): the plan's Open decisions and Non-goals reach the user,
// and a non-empty Open decisions section forces the Build question under every confirm mode.
// - P: plan_hash.py "sections" mode reads the plan doc (a commit's blob, or the worktree file) and
//   prints open_decisions_count, open_decisions, non_goals and truncated in its digest.
//   Heading rule: an ATX heading (any level, outside a code fence) whose title, with a leading
//   section number ("6.", "6)", "6.1") and emphasis removed, starts with "open decisions" or
//   "non-goals"/"non goals" (case-insensitive; a trailing colon or suffix such as "for the user" is
//   allowed). The section ends at the next heading of the same or a higher level. A missing
//   heading is null and counts 0.
//   Placeholder rule: a section is empty when every non-blank line, with a leading list marker and
//   `*`, `_` and backtick emphasis removed, case-folds to "none" or "none.". An empty section
//   counts 0. Otherwise the count is the number of top-level list items (the least indented list
//   marker lines), or 1 when the section has text but no list item.
// - E: stage-plan and verify-plan-commit run it; the sealed commit's count decides. Under confirm
//   "default", "auto" and unattended, a count > 0 returns awaiting_confirmation (ask_reason
//   "open_decisions") and the auto gates never run. "ask" is unchanged. Every awaiting result carries
//   open_decisions_count, open_decisions, non_goals and sections_truncated.
//
// dont_care: the wording of the gate log lines.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { ARGS, PB, PC, PSHA, SCRIPTS_SRC, PROGRAM_KEYS, DISTS, happy, runOne, run, call, inputsOf, noUnscripted, commitStub, scratchRepo, sh, spawnSync, relayDigestOf, programOf, sha256, canon } from "./harness.mjs";

const PH = join(SCRIPTS_SRC, "plan_hash.py");
const SKILL = readFileSync(join(SCRIPTS_SRC, "..", "skills", "build-task", "SKILL.md"), "utf8");

// ---------------------------------------------------------------- P: the program

function sectionsOf(doc, viaCommit = true) {
  const wt = scratchRepo("fleet-81021-");
  try {
    mkdirSync(join(wt, "docs/plans"), { recursive: true });
    writeFileSync(join(wt, "docs/plans/x.md"), doc);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "plan");
    const rev = viaCommit ? sh(wt, "git", "rev-parse", "HEAD").trim() : "";
    const r = spawnSync("python3", ["-I", PH, wt, rev, "docs/plans/x.md", "sections"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.deepEqual(o.args, [wt, rev, "docs/plans/x.md", "sections"]);
    return o;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

test("8.10.21 P1: a non-empty Open decisions section counts its top-level items, verbatim text in the digest", () => {
  const doc = "# Plan\n\n## Non-goals\n\n- no X\n- no Y\n\n## Open decisions\n\n1. Version: 7.0.0 or 6.4.0.\n   more text\n   - a sub item\n2. Cap: 8 KB.\n\n## Risks\n\n- r\n";
  for (const via of [true, false]) {
    const o = sectionsOf(doc, via);
    assert.equal(o.open_decisions_count, 2);
    assert.equal(o.open_decisions, "1. Version: 7.0.0 or 6.4.0.\n   more text\n   - a sub item\n2. Cap: 8 KB.");
    assert.equal(o.non_goals, "- no X\n- no Y");
    assert.equal(o.truncated, false);
    assert.match(o.plan_sha256, /^[0-9a-f]{64}$/);
    assert.equal(o.program.name, "plan_hash");
    assert.equal(typeof o.digest, "string");
  }
});

test("8.10.21 P2 (ADR-1762): a missing heading is unknown (count null, missing_heading), never 0", () => {
  const o = sectionsOf("# Plan\n\n## Scope\n\nthings\n");
  assert.equal(o.open_decisions_count, null);
  assert.equal(o.open_decisions_unknown, "missing_heading");
  assert.equal(o.open_decisions, null);
  assert.equal(o.non_goals, null);
  const none = sectionsOf("## Open decisions\n\nNone.\n");
  assert.equal(none.open_decisions_count, 0);
  assert.equal(none.open_decisions_unknown, null);
});

// ADR-1762: the review's heading forms the ATX rule misses; each counts right or is unknown, never a silent 0
test("8.10.21 P8 (ADR-1762): every other heading form counts correctly or is unknown", () => {
  const D = "\n\n- pick A\n- pick B\n";
  const cases = [
    // [doc, count or null, reason]
    ["Open decisions\n==============" + D, null, "unparsed_mention"], // setext
    ["> ## Open decisions" + D, null, "unparsed_mention"], // blockquote
    ["<h2>Open decisions</h2>" + D, null, "unparsed_mention"], // HTML heading
    ["## [Open decisions](#od)" + D, null, "unparsed_mention"], // link heading
    ["- ## Open decisions" + D, null, "unparsed_mention"], // list-item heading
    ["1. Open decisions:" + D, null, "unparsed_mention"], // list item
    ["**Open decisions:**" + D, null, "unparsed_mention"], // bold line
    ["## Open de\u200bcisions" + D, 2, null], // a zero-width space (Cf) inside a word: stripped, the heading counts
    ["## Open\u200bdecisions" + D, null, "missing_heading"], // a zero-width space for the space: no heading, unknown
    ["## \uff2fpen decisions" + D, 2, null], // a fullwidth O: NFKC, the heading counts
    ["## Open decisi\u043ens" + D, null, "missing_heading"], // a Cyrillic o: no heading, no mention
    ["## Op\u00ADen decisions" + D, 2, null], // a soft hyphen (Cf)
    ["```\n## Open decisions\n```" + D, null, "missing_heading"], // only in a code fence
  ];
  for (const [doc, n, why] of cases) {
    const o = sectionsOf("# Plan\n\n" + doc);
    assert.equal(o.open_decisions_count, n, JSON.stringify(doc));
    assert.equal(o.open_decisions_unknown, why, JSON.stringify(doc));
    assert.ok(o.open_decisions_count !== 0, "never a silent 0: " + JSON.stringify(doc));
  }
});

test("8.10.21 P3: the none placeholder counts 0; any other text counts", () => {
  for (const body of ["none", "None.", "NONE", "- None.", "* none", "_None._", "**None.**", "`none`", "None.\n\n- none"]) {
    const o = sectionsOf("## Open decisions\n\n" + body + "\n\n## Next\n");
    assert.equal(o.open_decisions_count, 0, JSON.stringify(body));
  }
  // 8.10.32 (#215): an empty section (no text at all) is unknown, not 0
  for (const body of ["", "\n\n"]) {
    const o = sectionsOf("## Open decisions\n\n" + body + "\n\n## Next\n");
    assert.equal(o.open_decisions_count, null, JSON.stringify(body));
    assert.equal(o.open_decisions_unknown, "empty_section", JSON.stringify(body));
  }
  for (const [body, n] of [["None blocking. Optional: a warning text.", 1], ["Nothing.", 1], ["none, but see below", 1], ["None.\n\nOne more: X?", 1], ["- None.\n- Pick A or B.", 2]]) {
    const o = sectionsOf("## Open decisions\n\n" + body + "\n");
    assert.equal(o.open_decisions_count, n, JSON.stringify(body));
  }
});

test("8.10.21 P4: heading forms: any level, case, numbering, suffix, colon; not a prefix elsewhere; not in a code fence", () => {
  for (const h of ["## Open decisions", "### open decisions:", "# OPEN DECISIONS", "## 6. Open decisions for the user", "## 9) Open decisions (block build)", "## **Open decisions**", "#### 8.1 Open Decisions ##"]) {
    const o = sectionsOf(h + "\n\n- pick A\n");
    assert.equal(o.open_decisions_count, 1, h);
    assert.equal(o.open_decisions, "- pick A", h);
  }
  // ADR-1762: not the heading: unknown (null), never 0
  for (const [h, why] of [["## 9. Risks + open decisions", "unparsed_mention"], ["## Decisions", "missing_heading"], ["Open decisions", "unparsed_mention"], ["##Open decisions", "unparsed_mention"], ["    ## Open decisions", "unparsed_mention"]]) {
    const o = sectionsOf(h + "\n\n- pick A\n");
    assert.equal(o.open_decisions_count, null, h);
    assert.equal(o.open_decisions_unknown, why, h);
  }
  const fenced = sectionsOf("## Notes\n\n```md\n## Open decisions\n- x\n```\n");
  assert.equal(fenced.open_decisions_count, null);
  assert.equal(fenced.open_decisions_unknown, "missing_heading");
  for (const h of ["## Non-goals (explicit)", "### Non-Goals", "## 4. Non goals"]) assert.equal(sectionsOf(h + "\n\n- no X\n").non_goals, "- no X", h);
});

test("8.10.21 P5: the section ends at a heading of the same or higher level; a deeper heading and a fenced heading stay inside", () => {
  const o = sectionsOf("## Open decisions\n\n### D1\n\ntext\n\n```\n# not a heading\n```\n\n### D2\n\nmore\n\n# Next\n\n- outside\n");
  assert.equal(o.open_decisions, "### D1\n\ntext\n\n```\n# not a heading\n```\n\n### D2\n\nmore");
  assert.equal(o.open_decisions_count, 1);
  const two = sectionsOf("## Open decisions\n\n- a\n\n## Body\n\n## Open decisions for the user\n\n- b\n- c\n");
  assert.equal(two.open_decisions_count, 3);
  assert.equal(two.open_decisions, "- a\n\n- b\n- c");
});

test("8.10.21 P6: each section text is capped at 4000 characters (truncated true); the count reads the whole section", () => {
  const items = Array.from({ length: 200 }, (_, i) => "- decision " + i + " " + "x".repeat(30)).join("\n");
  const o = sectionsOf("## Open decisions\n\n" + items + "\n");
  assert.equal(o.open_decisions_count, 200);
  assert.equal(o.truncated, true);
  assert.equal(o.open_decisions.length, 4000);
});

test("8.10.21 P7: without the sections argument plan_hash prints what it printed before", () => {
  const wt = scratchRepo("fleet-81021-");
  try {
    writeFileSync(join(wt, "a.md"), "## Open decisions\n\n- x\n");
    const r = spawnSync("python3", ["-I", PH, wt, "", "a.md"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)).sort(), ["args", "blob", "digest", "plan_sha256", "program"]);
    const sec = spawnSync("python3", ["-I", PH, wt, "", "a.md", "sections"], { encoding: "utf8" });
    assert.deepEqual(Object.keys(JSON.parse(sec.stdout)).sort(), ["args", "blob", "digest", "non_goals", "open_decisions", "open_decisions_count", "open_decisions_headings", "open_decisions_mention", "open_decisions_unknown", "plan_sha256", "program", "truncated", "version_bump_from", "version_bump_only_eligible", "version_bump_to"]);
    const bad = spawnSync("python3", ["-I", PH, wt, "", "a.md", "other"], { encoding: "utf8" });
    assert.notEqual(bad.status, 0);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- E: the engine

const DEFAULT = { ...ARGS, confirm: "default" };
const AUTO = { ...ARGS, confirm: "auto" };
const U = { ...ARGS, unattended: true };
const OD = { open_decisions_count: 2, open_decisions_unknown: null, open_decisions: "1. A or B?\n2. C or D?", non_goals: "- no X", truncated: false };
const MISSING = { open_decisions_count: null, open_decisions_unknown: "missing_heading", open_decisions: null, non_goals: "- no X", truncated: false };
const NONE = { open_decisions_count: 0, open_decisions_unknown: null, open_decisions: "None.", non_goals: null, truncated: false };

function gated(over = {}) {
  const s = happy(over);
  Object.assign(s, {
    "hasher:pre-intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge": {
      status: "ok",
      reason: "matches the task",
      verdict: "approve",
      deviations: [],
      coverage: { covered: true, missing: [] },
      classification: { change_kind: "approve", new_behaviour: "approve", quote: "the parser drops NBSP (a regression)" },
    },
    "hasher:fp-post:intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "infra:precommit-ids": { status: "ok", reason: "read", present: true, ids: ["prettier", "check-json"], parser: "yaml" },
  });
  return s;
}
// an eligible bug fix under confirm default
function eligible(sections) {
  const s = gated();
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { change_kind: "bug_fix", new_behaviour: false, est_diff_lines: 80 });
  if (sections) s.__sections = sections;
  return s;
}
const asked = (out) => {
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.result.ask_reason, "open_decisions");
  assert.equal(out.result.open_decisions_count, 2);
  assert.equal(out.result.open_decisions, OD.open_decisions);
  assert.equal(out.result.non_goals, "- no X");
  assert.match(out.result.confirm_reason, /the plan has 2 open decision\(s\)/);
  assert.ok(!out.labels.includes("role:fleet-intent-judge"), "the auto gates never ran");
  assert.ok(!out.labels.some((l) => /^role:fleet-test-writer/.test(l)), "nothing was built");
};

test("8.10.21 E1: default with an empty Open decisions section still auto-builds", async () => {
  for (const sec of [null, NONE]) {
    const out = await runOne(eligible(sec), DEFAULT);
    noUnscripted(out);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.equal(out.result.auto_confirmed, true);
  }
});

test("8.10.21 E2: default with a non-empty section asks", async () => {
  const out = await runOne(eligible(OD), DEFAULT);
  asked(out);
});

test("8.10.21 E3: auto with a non-empty section asks", async () => {
  asked(await runOne(eligible(OD), AUTO));
  const s = gated();
  s.__sections = OD;
  asked(await runOne(s, AUTO));
});

test("8.10.21 E4: unattended with a non-empty section asks; the blocker is never auto-decided", async () => {
  const out = await runOne(eligible(OD), { ...U, confirm: "default" });
  asked(out);
  assert.ok(!(out.result.auto_decisions || []).some((d) => /open decision/.test(d.reason)), JSON.stringify(out.result.auto_decisions));
});

test("8.10.21 E5: ask mode is unchanged: it asks, runs no gate, and carries the sections", async () => {
  const out = await runOne(eligible(OD), ARGS);
  assert.equal(out.result.status, "awaiting_confirmation");
  assert.ok(!("confirm_reason" in out.result));
  assert.ok(!("ask_reason" in out.result));
  assert.equal(out.result.open_decisions_count, 2);
  assert.equal(out.result.non_goals, "- no X");
  const none = await runOne(eligible(), ARGS);
  assert.equal(none.result.open_decisions_count, 0);
  assert.equal(none.result.open_decisions_unknown, null);
  assert.equal(none.result.open_decisions, "None.");
  assert.equal(none.result.non_goals, null);
});

test("8.10.21 E6: the agent count sealed in the ref leaves out the gate agents a forced ask skips", async () => {
  const forced = eligible(OD);
  await runOne(forced, DEFAULT);
  const ask = eligible(OD);
  await runOne(ask, ARGS);
  const n = (s) => JSON.parse(s.__store[PC]).history.agents;
  assert.equal(n(forced), n(ask));
});

test("8.10.21 E7: stage-plan and verify-plan-commit run plan_hash in sections mode; a count that differs between them stops the run", async () => {
  const out = await runOne(eligible(), DEFAULT);
  for (const l of ["infra:stage-plan", "infra:verify-plan-commit"]) assert.match(call(out, l).prompt, /plan_hash\.py' '[^']*' '[^']*' '[^']*' 'sections'/, l);
  const s = eligible();
  s.__sections = (label) => (/^infra:stage-plan/.test(label) ? NONE : OD);
  const bad = await runOne(s, DEFAULT);
  assert.equal(bad.result.status, "failed");
  assert.match(bad.result.reason, /open decision/);
});

test("8.10.21 E8: the program's digest is the engine's plan_hash:sections digest, on non-ASCII text, a tab and CRLF line ends", () => {
  const doc = "# Plan\r\n\r\n## Open decisions\r\n\r\n- Pick \u201cA\u201d \u2014 or B\tnow?\r\n- Caf\u00e9 \u00fc\u00df \u65e5\u672c\r\n\r\n## Non-goals\r\n\r\n- no \u2018X\u2019\r\n";
  for (const via of [true, false]) {
    // ADR-1762: the unknown form round-trips too (count null, a reason)
    const u = sectionsOf("# Plan\r\n\r\n**Open decisions:** caf\u00e9 \u2014 A?\r\n", via);
    assert.equal(u.open_decisions_count, null);
    assert.equal(u.open_decisions_unknown, "unparsed_mention");
    assert.equal(relayDigestOf(u, PROGRAM_KEYS["plan_hash:sections"]), u.digest);
    const o = sectionsOf(doc, via);
    assert.equal(o.open_decisions_count, 2);
    assert.equal(o.open_decisions, "- Pick \u201cA\u201d \u2014 or B\tnow?\n- Caf\u00e9 \u00fc\u00df \u65e5\u672c");
    assert.equal(o.non_goals, "- no \u2018X\u2019");
    assert.equal(relayDigestOf(o, PROGRAM_KEYS["plan_hash:sections"]), o.digest);
  }
});

test("8.10.21 E8b: a relayed count the program did not print (digest over 2, count 0) stops before the auto gates", async () => {
  const s = eligible(OD);
  const v = s["infra:verify-plan-commit"];
  s["infra:verify-plan-commit"] = (p, o) => {
    const r = v(p, o);
    const i = inputsOf(p);
    const ph = Object.assign({}, r.plan_hash, OD, { args: [i.worktree, i.plan_commit, i.plan_path, "sections"], program: programOf("plan_hash") });
    ph.digest = relayDigestOf(ph, PROGRAM_KEYS["plan_hash:sections"]);
    ph.open_decisions_count = 0;
    r.plan_hash = ph;
    return r;
  };
  s.__sections = (label) => (/^infra:stage-plan/.test(label) ? Object.assign({}, OD, { open_decisions_count: 0 }) : OD);
  const out = await runOne(s, DEFAULT);
  assert.equal(out.result.status, "failed", out.result.reason);
  assert.match(out.result.reason, /infra:verify-plan-commit/);
  assert.ok(!out.labels.includes("role:fleet-intent-judge"));
});

// the v630 plan_wrong re-plan fixture
const PC2 = "0123456789ab";
const PLAN_WRONG = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC2", finding: "x \u2014 Proposed plan change: split AC2" }] };
function planWrong(s) {
  return Object.assign(s, {
    "role:fleet-code-judge:r1": [PLAN_WRONG, s["role:fleet-code-judge:r1"]],
    "infra:replan-worktree": [{ status: "ok", reason: "ok", head: PC }, { status: "ok", reason: "ok", head: PC2 }],
    "role:scope-and-plan:replan": Object.assign({}, s["role:scope-and-plan"], { tldr: "re-planned" }),
    "role:plan-audit:replan": { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] },
    "infra:stage-plan:replan": { status: "ok", reason: "staged", plan_sha256: PSHA },
    "infra:commit-plan:replan": [commitStub(s.__store, PC2, PSHA), commitStub(s.__store, "0123456789cd", PSHA)],
    "infra:replan-reset": (p) => ({ status: "ok", reason: "reset", head: PB, superseded_head: inputsOf(p).expected_head }),
    "hasher:pre-intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "hasher:fp-post:intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:replan": s["role:fleet-intent-judge"],
  });
}

test("8.10.21 E9: an unattended plan_wrong re-plan whose new plan has open decisions asks; its auto gates never run", async () => {
  const s = planWrong(gated());
  s.__sections = (label) => (/:replan$/.test(label) ? OD : null);
  const out = await runOne(s, U);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.result.open_decisions_count, 2);
  assert.equal(out.result.non_goals, "- no X");
  const d = (out.result.auto_decisions || []).map((x) => x.gate + ": " + x.decision + " (" + x.reason + ")");
  assert.ok(d.some((x) => /^plan_wrong: ask \(code-judge re-plan 1: the plan has 2 open decision\(s\)/.test(x)), d.join("\n"));
  assert.ok(!out.labels.includes("role:fleet-intent-judge:replan"));
  // with no open decisions the re-plan builds, as before
  const ok = await runOne(planWrong(gated()), U);
  assert.equal(ok.result.status, "ok", ok.result.reason);
});

test("8.10.21 S: the skill shows both sections verbatim (or none) before the Build question, and routes an auto-mode open-decisions ask to step 7", () => {
  const i = SKILL.indexOf("7. **Confirm.**");
  const j = SKILL.indexOf("Then ask the Build question");
  assert.ok(i > 0 && j > i);
  const step7 = SKILL.slice(i, j);
  assert.match(step7, /`open_decisions`/);
  assert.match(step7, /`non_goals`/);
  assert.match(step7, /verbatim/);
  assert.match(step7, /"none"/);
  assert.match(step7, /`sections_truncated`/);
  assert.match(SKILL, /`ask_reason: "open_decisions"`/);
  assert.match(SKILL, /ADR-1761/);
});

// ---------------------------------------------------------------- review of #178 (FIX-FIRST) and ADR-1762

test("8.10.21 E10 (ADR-1762): a missing heading is unknown and asks under default, auto and unattended; ask is unchanged", async () => {
  for (const args of [DEFAULT, AUTO, { ...U, confirm: "default" }]) {
    const out = await runOne(eligible(MISSING), args);
    assert.equal(out.result.status, "awaiting_confirmation", JSON.stringify(args) + " " + out.result.reason);
    assert.equal(out.result.ask_reason, "open_decisions");
    assert.equal(out.result.open_decisions_count, null);
    assert.equal(out.result.open_decisions_unknown, "missing_heading");
    assert.match(out.result.confirm_reason, /the plan's Open decisions section is unknown \(missing_heading\)/);
    assert.ok(!out.labels.includes("role:fleet-intent-judge"));
  }
  const ask = await runOne(eligible(MISSING), ARGS);
  assert.equal(ask.result.status, "awaiting_confirmation");
  assert.ok(!("ask_reason" in ask.result));
  // the seal leaves out the gate agents a forced ask skips
  const forced = eligible(MISSING);
  await runOne(forced, DEFAULT);
  const plain = eligible(MISSING);
  await runOne(plain, ARGS);
  assert.equal(JSON.parse(forced.__store[PC]).history.agents, JSON.parse(plain.__store[PC]).history.agents);
});

test("8.10.21 E11 (review probe 1): build mode with confirm auto reads the sections at verify-plan and asks before the gates", async () => {
  for (const sec of [OD, MISSING]) {
    const s = eligible(sec);
    const out = await run(s, AUTO, { confirm: "auto" });
    assert.equal(out.planResult.ask_reason, "open_decisions");
    assert.match(call(out.build, "infra:verify-plan").prompt, /plan_hash\.py' '[^']*' '[^']*' '[^']*' 'sections'/);
    assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
    assert.equal(out.result.ask_reason, "open_decisions");
    assert.equal(out.result.open_decisions_count, sec.open_decisions_count);
    assert.equal(out.result.open_decisions_unknown, sec.open_decisions_unknown);
    assert.equal(out.result.non_goals, "- no X");
    assert.deepEqual(out.result.plan_ref, out.planResult.plan_ref);
    assert.deepEqual(out.result.fleet_size, { criteria: out.planResult.fleet_size.criteria, est_agents: null, est_rounds: null });
    assert.equal(out.result.cumulative.runs, 1);
    assert.ok(!("preflight" in out.result.cumulative));
    assert.ok(!out.build.labels.includes("infra:verify-plan:digest-retry"), "the sections relay passes the nested digest check at once");
    assert.ok(!out.build.labels.some((l) => /intent|^role:fleet-test-writer|^role:fleet-pr-opener/.test(l) && !/^infra:role-relay:/.test(l)), out.build.labels.join(", "));
  }
  // the user's Build (no confirm mode) builds the same plan ref
  const s = eligible(OD);
  const out = await run(s, AUTO, { confirm: undefined });
  assert.equal(out.result.status, "ok", out.result.reason);
  // no open decision: confirm auto builds as before
  const e = eligible(NONE);
  Object.assign(e, {
    "hasher:pre-intent:rerun": e["hasher:pre-intent"],
    "role:fleet-intent-judge:rerun": e["role:fleet-intent-judge"],
    "hasher:fp-post:intent:rerun": e["hasher:fp-post:intent"],
    "infra:precommit-ids:rerun": e["infra:precommit-ids"],
  });
  const ok = await run(e, ARGS, { confirm: "auto" });
  assert.equal(ok.result.status, "ok", ok.result.reason);
});

const RELAXED_AT = 'budgetStop("the plan commit");';
const relaxedSrc = (src) => src.replace(RELAXED_AT, RELAXED_AT + 'p.relaxed=["criterion AC2 dropped"];');
const unreadable = (prompt) => {
  const i = inputsOf(prompt);
  return { status: "ok", reason: "read", parked: { run: "n0-1234567", plan_path: "docs/plans/x.md", draft_chunks: ["# draft plan\n"], findings_chunks: ["{not json"] }, args: [i.scratch, i.plan_tip_time === null ? "null" : String(i.plan_tip_time)] };
};

test("8.10.21 E12 (review probes A, B): attended auto with a relaxed re-plan or an unreadable parked prior asks for the open decisions first", async () => {
  for (const [name, mut] of [["relaxed", (s) => (s.__source = relaxedSrc(DISTS.engine))], ["parked", (s) => (s["infra:load-parked"] = unreadable)]]) {
    for (const sec of [OD, MISSING]) {
      const s = gated();
      s.__sections = sec;
      mut(s);
      const out = await runOne(s, AUTO);
      assert.equal(out.result.status, "awaiting_confirmation", name + " " + out.result.reason);
      assert.equal(out.result.ask_reason, "open_decisions", name);
      assert.equal(out.result.open_decisions_count, sec.open_decisions_count, name);
      assert.equal(out.result.non_goals, "- no X", name);
      assert.match(out.result.confirm_reason, name === "relaxed" ? /re-plan relaxed: criterion AC2 dropped/ : /parked prior unreadable/, name);
    }
    // with no open decision the stop is the auto-confirm stop, and it carries the sections too
    const s = gated();
    s.__sections = NONE;
    mut(s);
    const out = await runOne(s, AUTO);
    assert.equal(out.result.status, "needs_human", name);
    assert.equal(out.result.failed_check, "intent", name);
    assert.equal(out.result.open_decisions_count, 0, name);
    assert.equal(out.result.open_decisions, "None.", name);
  }
});

test("8.10.21 S2 (ADR-1762): the skill shows the sections on any result that carries them; the roles require the heading", () => {
  assert.match(SKILL, /`open_decisions_unknown`/);
  assert.match(SKILL, /ADR-1762/);
  assert.match(SKILL, /any result that carries `open_decisions_count`/);
  const roles = join(SCRIPTS_SRC, "..", "roles");
  const sp = readFileSync(join(roles, "scope-and-plan.md"), "utf8");
  const pa = readFileSync(join(roles, "plan-audit.md"), "utf8");
  assert.match(sp, /`## Open decisions`/);
  assert.match(sp, /"None\."/);
  assert.match(pa, /no `Open decisions` ATX heading/);
});
