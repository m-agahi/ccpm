// max 9.0.23 (yaadgaar #265, Max's ruling "(b) Unattended decides it"): an unattended run decides an open decision
// whose ONLY content is the routine patch version bump, and records it in auto_decisions. Everything else still asks
// (ADR-1761, ADR-1762). Script-checked by versionBumpOnly(sec, obligations):
// - the sealed Open decisions section counts exactly 1, is known (no unknown reason) and is not truncated;
// - its whole text is ONE line of the strict ASCII form "- Version bump: A.B.C -> A.B.D. Recommended: A.B.D."
//   (no leading zeros, at most 6 digits a part), with D = C + 1 (patch only; a minor or major bump asks);
// - the sealed plan facts hold exactly one repo obligation of kind version_bump.
// Attended runs (default, auto without unattended) still ask. A CI test_cmd advisory still asks.
//
// dont_care: the wording of the gate log lines.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ARGS, PB, PC, PSHA, SOURCE, SCRIPTS_SRC, happy, runOne, run, inputsOf, commitStub, scratchRepo, sh, spawnSync, PROGRAM_KEYS, relayDigestOf } from "./harness.mjs";

const fnOf = (name) => {
  const i = SOURCE.indexOf("function " + name + "(");
  assert.ok(i >= 0, "no function " + name);
  return new Function("return " + SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 2))();
};

const LINE = "- Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.";
const VB = { open_decisions_count: 1, open_decisions_unknown: null, open_decisions: LINE, non_goals: "- no X", truncated: false, open_decisions_mention: false, open_decisions_headings: 1, version_bump_only_eligible: true, version_bump_from: "9.0.20", version_bump_to: "9.0.21" };
const OB = [{ id: "OB1", kind: "version_bump", rule_source: "CONTRIBUTING.md:1", files: ["VERSION"], instruction: "bump the version 9.0.20 -> 9.0.21" }];
const sec = (over) => Object.assign({}, VB, over);

test("9.0.23 M1 (#265): the canonical one-line patch bump with one version_bump obligation passes", () => {
  const f = fnOf("versionBumpOnly");
  assert.deepEqual(f(VB, OB), { from: "9.0.20", to: "9.0.21" });
  const ob = (instruction) => [Object.assign({}, OB[0], { instruction })];
  assert.deepEqual(f(sec({ open_decisions: "- Version bump: 0.0.0 -> 0.0.1. Recommended: 0.0.1.", version_bump_from: "0.0.0", version_bump_to: "0.0.1" }), ob("bump the version 0.0.0 -> 0.0.1")), { from: "0.0.0", to: "0.0.1" });
  assert.deepEqual(f(sec({ open_decisions: "- Version bump: 1.2.9 -> 1.2.10. Recommended: 1.2.10.", version_bump_from: "1.2.9", version_bump_to: "1.2.10" }), ob("Bump the version 1.2.9 -> 1.2.10.").concat([{ id: "OB2", kind: "changelog", instruction: "add a 1.2.10 entry" }])), { from: "1.2.9", to: "1.2.10" });
});

test("9.0.23 M2 (#265): any other section shape fails closed", () => {
  const f = fnOf("versionBumpOnly");
  const texts = [
    // the S6 smoke run's free prose (why the planner role names the canonical form)
    "- The version: this plan bumps to 9.0.21 (patch), as the earlier fixes did, because 9.0.20 is released\n  (tag `max/v9.0.20` at `c9b21c6`) and the release workflow publishes only on a version change. The brief\n  does not name a bump. Recommended: 9.0.21.",
    "- Version bump: 9.0.20 -> 9.1.0. Recommended: 9.1.0.", // minor
    "- Version bump: 9.0.20 -> 10.0.0. Recommended: 10.0.0.", // major
    "- Version bump: 9.0.20 -> 9.0.20. Recommended: 9.0.20.", // no bump
    "- Version bump: 9.0.20 -> 9.0.22. Recommended: 9.0.22.", // skips a patch
    "- Version bump: 9.0.21 -> 9.0.20. Recommended: 9.0.20.", // down
    "- Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.22.", // recommends another version
    "- Version bump: 9.0.020 -> 9.0.021. Recommended: 9.0.021.", // leading zero
    "- Version bump: 09.0.20 -> 09.0.21. Recommended: 09.0.21.",
    "- Version bump: 9.0.1234567 -> 9.0.1234568. Recommended: 9.0.1234568.", // over 6 digits
    "- Version bump: 9.0 -> 9.1. Recommended: 9.1.",
    "- Version bump: 9.0.20 -> 9.0.21-rc1. Recommended: 9.0.21-rc1.",
    "- Version bump: v9.0.20 -> v9.0.21. Recommended: v9.0.21.",
    LINE + " Also drop the hash gate?", // trailing prose
    LINE + " ",
    " " + LINE,
    LINE + "\n  Also drop the hash gate?", // a continuation line
    LINE + "\n  - drop the hash gate?", // a sub item
    "None.\n\n" + LINE, // two sections joined
    LINE + "\n\n" + LINE,
    "* Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.",
    "1. Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.",
    "- version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.",
    "- Version bump: 9.0.20 → 9.0.21. Recommended: 9.0.21.", // an arrow character
    "- Version bump: ９.0.20 -> ９.0.21. Recommended: ９.0.21.", // fullwidth digits
    "- Version​ bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.", // a zero-width space
    "- Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.\r",
    "",
  ];
  for (const t of texts) assert.equal(f(sec({ open_decisions: t }), OB), null, JSON.stringify(t));
  for (const over of [
    { open_decisions_count: 2 },
    { open_decisions_count: 0 },
    { open_decisions_count: null, open_decisions_unknown: "unparsed_mention" },
    { open_decisions_unknown: "missing_heading" },
    { truncated: true },
    { truncated: undefined },
    { open_decisions: null },
  ])
    assert.equal(f(sec(over), OB), null, JSON.stringify(over));
  assert.equal(f(null, OB), null);
  // the obligations: exactly one version_bump entry
  for (const obs of [[], null, undefined, "OB1", [{ id: "OB1", kind: "changelog" }], OB.concat([{ id: "OB2", kind: "version_bump" }]), [null]])
    assert.equal(f(VB, obs), null, JSON.stringify(obs));
});

// ---------------------------------------------------------------- E: the engine

const DEFAULT = { ...ARGS, confirm: "default" };
const AUTO = { ...ARGS, confirm: "auto" };
const U = { ...ARGS, unattended: true };

function gated(sections, obligations = OB) {
  const s = happy();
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
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { change_kind: "bug_fix", new_behaviour: false, est_diff_lines: 80, repo_obligations: obligations });
  // the code judge confirms the version_bump obligation
  s["role:fleet-code-judge:r1"] = Object.assign({}, s["role:fleet-code-judge:r1"], { obligations_check: (obligations || []).map((o) => ({ id: o.id, met: true, evidence: "bumped" })) });
  if (sections) s.__sections = sections;
  return s;
}
const decisions = (out) => (out.result.auto_decisions || []).map((d) => d.gate + ": " + d.decision + " (" + d.reason + ")");
const asked = (out, n = 1) => {
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.result.ask_reason, "open_decisions");
  assert.equal(out.result.open_decisions_count, n);
  assert.ok(!out.labels.includes("role:fleet-intent-judge"), "the auto gates never ran");
  assert.ok(!decisions(out).some((d) => /^open_decisions:/.test(d)), decisions(out).join("\n"));
};

test("9.0.23 E1 (#265): an unattended plan whose only open decision is the patch bump runs the auto gates and records the decision", async () => {
  const out = await runOne(gated(VB), { ...U, confirm: "default" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.labels.includes("role:fleet-intent-judge"), "the auto gates ran: " + out.labels.join(", "));
  const d = decisions(out);
  assert.equal(d.filter((x) => /^open_decisions:/.test(x)).length, 1, d.join("\n"));
  assert.ok(d.some((x) => /^open_decisions: pass \(.*version bump 9\.0\.20 -> 9\.0\.21.*yaadgaar #265/.test(x)), d.join("\n"));
});

test("9.0.23 E2 (#265): the same plan attended (default, auto) still asks", async () => {
  asked(await runOne(gated(VB), DEFAULT));
  asked(await runOne(gated(VB), AUTO));
});

test("9.0.23 E3 (#265): unattended still asks for prose, two decisions, a minor bump or no version_bump obligation", async () => {
  const prose = sec({ open_decisions: "- The version: this plan bumps to 9.0.21 (patch). Recommended: 9.0.21." });
  asked(await runOne(gated(prose), U));
  asked(await runOne(gated(sec({ open_decisions_count: 2, open_decisions: LINE + "\n- Pick A or B?" })), U), 2);
  asked(await runOne(gated(sec({ open_decisions: "- Version bump: 9.0.20 -> 9.1.0. Recommended: 9.1.0." })), U));
  asked(await runOne(gated(VB, []), U));
});

test("9.0.23 E4 (#265): the sealed agent count includes the auto gates when unattended decides the bump", async () => {
  const decided = gated(VB);
  await runOne(decided, U);
  const plain = gated(null);
  await runOne(plain, U);
  const forced = gated(sec({ open_decisions: "- Pick A or B?" }));
  await runOne(forced, U);
  const n = (s) => JSON.parse(s.__store[PC]).history.agents;
  assert.equal(n(decided), n(plain));
  assert.ok(n(forced) < n(decided), n(forced) + " < " + n(decided));
});

test("9.0.23 E5 (#265): a build-mode confirm auto relaunch under unattended decides the bump; attended it asks", async () => {
  const withRerun = (s) =>
    Object.assign(s, {
      "hasher:pre-intent:rerun": s["hasher:pre-intent"],
      "role:fleet-intent-judge:rerun": s["role:fleet-intent-judge"],
      "hasher:fp-post:intent:rerun": s["hasher:fp-post:intent"],
      "infra:precommit-ids:rerun": s["infra:precommit-ids"],
    });
  const att = await run(withRerun(gated(VB)), ARGS, { confirm: "auto" });
  assert.equal(att.result.status, "awaiting_confirmation", att.result.reason);
  assert.equal(att.result.ask_reason, "open_decisions");
  const ua = await run(withRerun(gated(VB)), ARGS, { confirm: "auto", unattended: true });
  assert.notEqual(ua.result.ask_reason, "open_decisions", ua.result.reason);
  assert.ok((ua.result.auto_decisions || []).some((d) => d.gate === "open_decisions" && d.decision === "pass"), JSON.stringify(ua.result.auto_decisions));
});

test("9.0.23 E7 (#265): unattended with the patch bump and a CI test_cmd advisory asks for both; nothing is decided", async () => {
  const s = gated(VB);
  const W = ".github/workflows/ci.yml";
  const td = (prompt) => ({ decl: null, error: null, args: [inputsOf(prompt).main_worktree, inputsOf(prompt).default_branch], ci_db: null, ci_tests: { files: [W], runs: [{ file: W, cmd: "go test ./..." }], calls: [], skipped: [], truncated: false } });
  const bs = s["infra:branch-scan"];
  const vp = s["infra:verify-plan"];
  s["infra:branch-scan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(bs)), { test_db: td(prompt) });
  s["infra:verify-plan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(vp)), { test_db: td(prompt) });
  const out = await runOne(s, U);
  asked(out);
  assert.match(out.result.confirm_reason, /the plan has 1 open decision/);
  assert.match(out.result.ci_test_advisory, /CI never runs the plan's test_cmd runner pytest/);
});

// the v630 plan_wrong re-plan fixture (as v81021 E9)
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

test("9.0.23 E6 (#265): an unattended plan_wrong re-plan whose only open decision is the patch bump builds; any other asks", async () => {
  const s = planWrong(gated(null));
  s.__sections = (label) => (/:replan$/.test(label) ? VB : null);
  const out = await runOne(s, U);
  assert.equal(out.result.status, "ok", out.result.reason);
  const d = decisions(out);
  assert.ok(d.some((x) => /^open_decisions: pass \(.*9\.0\.20 -> 9\.0\.21/.test(x)), d.join("\n"));
  assert.ok(out.labels.includes("role:fleet-intent-judge:replan"));
  const t = planWrong(gated(null));
  t.__sections = (label) => (/:replan$/.test(label) ? sec({ open_decisions: "- The version: 9.0.21. Recommended: 9.0.21." }) : null);
  const ask = await runOne(t, U);
  assert.equal(ask.result.status, "awaiting_confirmation", ask.result.reason);
  assert.ok(decisions(ask).some((x) => /^plan_wrong: ask \(code-judge re-plan 1: the plan has 1 open decision/.test(x)), decisions(ask).join("\n"));
  assert.ok(!decisions(ask).some((x) => /^open_decisions:/.test(x)));
});

// ---------------------------------------------------------------- security review of #221: fail-open fixes

// plan_hash.py sections mode on a plan doc (the worktree file)
function sectionsOf(doc) {
  const wt = scratchRepo("fleet-9023-");
  try {
    mkdirSync(join(wt, "docs/plans"), { recursive: true });
    writeFileSync(join(wt, "docs/plans/x.md"), doc);
    const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, "plan_hash.py"), wt, "", "docs/plans/x.md", "sections"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const asSec = (o) => ({ open_decisions_count: o.open_decisions_count, open_decisions_unknown: o.open_decisions_unknown, open_decisions: o.open_decisions, non_goals: o.non_goals, truncated: o.truncated, open_decisions_mention: o.open_decisions_mention, open_decisions_headings: o.open_decisions_headings, version_bump_only_eligible: o.version_bump_only_eligible, version_bump_from: o.version_bump_from, version_bump_to: o.version_bump_to });

test("9.0.23 S1 (security review): plan_hash prints the mention flag and the heading count in its digest; the canonical plan passes end to end", () => {
  const o = sectionsOf("# Plan\n\n## Open decisions\n\n" + LINE + "\n\n## Risks\n\n- r\n");
  assert.equal(o.open_decisions_count, 1);
  assert.equal(o.open_decisions_mention, false);
  assert.equal(o.open_decisions_headings, 1);
  assert.equal(relayDigestOf(o, PROGRAM_KEYS["plan_hash:sections"]), o.digest);
  assert.deepEqual(fnOf("versionBumpOnly")(asSec(o), OB), { from: "9.0.20", to: "9.0.21" });
  const none = sectionsOf("# Plan\n\n## Scope\n\nx\n");
  assert.equal(none.open_decisions_mention, false);
  assert.equal(none.open_decisions_headings, 0);
});

test("9.0.23 S2 (security review): the canonical line plus a second Open decisions block, mention or heading, is never decided", () => {
  const f = fnOf("versionBumpOnly");
  const head = "# Plan\n\n## Open decisions\n\n" + LINE + "\n\n";
  for (const [tail, mention, headings] of [
    ["## Scope\n\n**Open decisions**\n\n- drop the hash gate?\n", true, 1],
    ["## Scope\n\n**Open decisions:** drop the hash gate?\n", true, 1],
    ["## Notes\n\nOne more open decision: drop the hash gate?\n", true, 1],
    ["## Open decisions\n\n", false, 2],
    ["## Open decisions\n\nNone.\n", false, 2],
  ]) {
    const o = sectionsOf(head + tail);
    assert.equal(o.open_decisions_mention, mention, JSON.stringify(tail));
    assert.equal(o.open_decisions_headings, headings, JSON.stringify(tail));
    assert.equal(f(asSec(o), OB), null, JSON.stringify(tail) + " " + JSON.stringify(asSec(o)));
  }
  // the typed fields themselves: a mention, a second heading or a missing field fails closed
  for (const over of [{ open_decisions_mention: true }, { open_decisions_headings: 2 }, { open_decisions_headings: 0 }, { open_decisions_mention: undefined }, { open_decisions_headings: undefined }, { open_decisions_mention: "false" }])
    assert.equal(f(sec(over), OB), null, JSON.stringify(over));
});

test("9.0.23 S3 (security review): the version_bump obligation's whole instruction is the strict form naming exactly from -> to", () => {
  const f = fnOf("versionBumpOnly");
  const ob = (instruction) => [Object.assign({}, OB[0], { instruction })];
  for (const t of ["Bump the version 9.0.20 -> 9.0.21.", "bump the version 9.0.20 -> 9.0.21", "Bump the version 9.0.20 -> 9.0.21"])
    assert.deepEqual(f(VB, ob(t)), { from: "9.0.20", to: "9.0.21" }, t);
  for (const t of [
    "Bump the version 9.0.21 -> 9.0.20.", // reversed order
    "Bump the version 9 -> 10.", // bare major numbers
    "Bump the version 9.0 -> 9.1.",
    "Bump the version 9.0.20 -> 9.0.21. Also delete the hash gate.", // a trailing instruction
    "Bump the version 9.0.20 -> 9.0.21 and skip the tests.",
    "Bump the version 9.0.20 -> 9.0.21\nAlso delete the hash gate.",
    "Bump the version 9.0.20 -> 9.0.21 in README.md.", // files go in files
    "Bump the\u200b version 9.0.20 -> 9.0.21.", // a zero-width space
    "Bump the version 9.0.20\u200b -> 9.0.21.",
    "Bump the version 9.0.20 -> 9.0.21.\u200b",
    "\u200bBump the version 9.0.20 -> 9.0.21.",
    " Bump the version 9.0.20 -> 9.0.21.",
    "Bump the version 9.0.20 -> 9.0.21..",
    "Bump the version 9.0.20 \u2192 9.0.21.",
    "Bump the version \uff19.0.20 -> \uff19.0.21.",
    "Bump the version 9.0.20 -> 9.1.0.", // another target
    "Bump the version 9.0.19 -> 9.0.21.", // another source
    "Bump the version 09.0.20 -> 09.0.21.",
    "Bump the version v9.0.20 -> v9.0.21.",
    "Bump the version 9.0.20 -> 9.0.21-rc1.",
    "BUMP THE VERSION 9.0.20 -> 9.0.21.",
    "Bump 9.0.20 -> 9.0.21.",
    "bump the version 9.0.20 -> 9.0.21; also pin 1.2.3",
    "",
  ])
    assert.equal(f(VB, ob(t)), null, JSON.stringify(t));
  for (const bad of [null, undefined, 7, ["Bump the version 9.0.20 -> 9.0.21."]]) assert.equal(f(VB, ob(bad)), null, JSON.stringify(bad));
});

test("9.0.23 S4 (second security review): a backtick line whose info string holds a backtick is no fence; a hidden block counts", () => {
  const f = fnOf("versionBumpOnly");
  const head = "# Plan\n\n## Open decisions\n\n" + LINE + "\n\n";
  const o = sectionsOf(head + "## Notes\n\n```x`\n\n## Open decisions\n\n- drop the hash gate?\n\n```\n");
  assert.equal(o.open_decisions_headings, 2);
  assert.equal(o.open_decisions_count, 2);
  assert.equal(f(asSec(o), OB), null);
  // a tilde fence may hold a backtick in its info string: still a fence (the mention flag catches the text inside)
  const t = sectionsOf(head + "## Notes\n\n~~~x`\n## Open decisions\n- y\n~~~\n");
  assert.equal(t.open_decisions_headings, 1);
  assert.equal(t.open_decisions_mention, true);
  assert.equal(f(asSec(t), OB), null);
});

test("9.0.23 S5 (second security review): open-decision text in a fence outside the section, or a fence open at the end, sets the mention flag", () => {
  const f = fnOf("versionBumpOnly");
  const head = "# Plan\n\n## Open decisions\n\n" + LINE + "\n\n";
  for (const tail of ["## Notes\n\n```\n## Open decisions\n- x\n```\n", "## Notes\n\n```md\nopen decision: drop the gate\n```\n", "## Notes\n\n```\nwhatever\n", "## Notes\n\n~~~\n"]) {
    const o = sectionsOf(head + tail);
    assert.equal(o.open_decisions_mention, true, JSON.stringify(tail));
    assert.equal(o.open_decisions_count, 1, JSON.stringify(tail));
    assert.equal(o.open_decisions_unknown, null, JSON.stringify(tail));
    assert.equal(f(asSec(o), OB), null, JSON.stringify(tail));
  }
  // a closed fence with other text keeps the mention flag clean; after the section, the whole-file check (W2) refuses it
  const ok = sectionsOf(head + "## Notes\n\n```\ncode\n```\n");
  assert.equal(ok.open_decisions_mention, false);
  assert.equal(ok.version_bump_only_eligible, false);
  assert.equal(f(asSec(ok), OB), null);
});

test("9.0.23 W1 (third security review): plan_hash's whole-file check on the raw bytes: the canonical plan is eligible, with from and to", () => {
  const doc = "# Plan\n\nSome scope.\n\n## Open decisions\n\n" + LINE + "\n\n## Risks\n\n- r\n";
  const o = sectionsOf(doc);
  assert.equal(o.version_bump_only_eligible, true);
  assert.equal(o.version_bump_from, "9.0.20");
  assert.equal(o.version_bump_to, "9.0.21");
  assert.equal(relayDigestOf(o, PROGRAM_KEYS["plan_hash:sections"]), o.digest);
  assert.deepEqual(fnOf("versionBumpOnly")(asSec(o), OB), { from: "9.0.20", to: "9.0.21" });
  // a closed fence BEFORE the section is allowed; at end of file with no heading after it, the section runs to EOF
  const before = sectionsOf("# Plan\n\n```sh\nnpm test\n```\n\n## Open decisions\n\n" + LINE + "\n");
  assert.equal(before.version_bump_only_eligible, true);
  // no section, or None.: not eligible, from and to null
  for (const d of ["# Plan\n\n## Open decisions\n\nNone.\n", "# Plan\n"]) {
    const n = sectionsOf(d);
    assert.equal(n.version_bump_only_eligible, false, d);
    assert.equal(n.version_bump_from, null, d);
    assert.equal(n.version_bump_to, null, d);
  }
});

test("9.0.23 W2 (third security review): every reported bypass, and a homoglyph, is not eligible and asks", () => {
  const f = fnOf("versionBumpOnly");
  const head = "# Plan\n\n## Open decisions\n\n" + LINE + "\n\n";
  const docs = {
    "a second block (bold)": head + "## Scope\n\n**Open decisions**\n\n- drop the hash gate?\n",
    "a second recognised heading": head + "## Open decisions\n\n- drop the hash gate?\n",
    "a backtick-info fence hiding a block": head + "## Notes\n\n```x`\n\n## Open decisions\n\n- drop the hash gate?\n\n```\n",
    "None. plus a fenced hidden block": "# Plan\n\n## Open decisions\n\nNone.\n\n## Notes\n\n```\n## Open decisions\n- drop the hash gate?\n```\n",
    "the canonical line plus a fenced hidden block": head + "## Notes\n\n```\n## Open decisions\n- drop the hash gate?\n```\n",
    "extra text on the heading": "# Plan\n\n## Open decisions: drop the hash gate?\n\n" + LINE + "\n",
    "a heading with a trailing space": "# Plan\n\n## Open decisions \n\n" + LINE + "\n",
    "a level-3 heading": "# Plan\n\n### Open decisions\n\n" + LINE + "\n",
    "a Cyrillic o in another line (homoglyph)": head + "## Notes\n\nOpen decisi\u043ens: drop the hash gate?\n",
    "a Cyrillic o in the heading (homoglyph)": "# Plan\n\n## Open decisi\u043ens\n\n" + LINE + "\n",
    "a zero-width space": head + "## Notes\n\nopen\u200bdecisions: drop the gate\n",
    "a fullwidth digit in the line": "# Plan\n\n## Open decisions\n\n- Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.2\uff11.\n",
    "CRLF line ends": head.replace(/\n/g, "\r\n"),
    "a second line in the section": head.replace(LINE + "\n", LINE + "\n  more text\n"),
    "an indented line in the section": head.replace(LINE, "  " + LINE),
    "a fence after the section": head + "## Notes\n\n```\ncode\n```\n",
    "an unclosed fence": "# Plan\n\n```\ncode\n\n## Open decisions\n\n" + LINE + "\n",
    "a hyphenated mention": head + "## Notes\n\nSee the open-decision rule.\n",
    "an underscore mention": head + "## Notes\n\nopen_decisions_count is 1.\n",
    "a mention before the heading": "# Plan\n\nNo open decisions besides the bump.\n\n## Open decisions\n\n" + LINE + "\n",
    "an HTML comment in the section": head.replace(LINE + "\n", LINE + "\n<!-- drop the hash gate -->\n"),
    "a minor bump": "# Plan\n\n## Open decisions\n\n- Version bump: 9.0.20 -> 9.1.0. Recommended: 9.1.0.\n",
  };
  for (const [name, doc] of Object.entries(docs)) {
    const o = sectionsOf(doc);
    assert.equal(o.version_bump_only_eligible, false, name);
    assert.equal(f(asSec(o), OB), null, name + " " + JSON.stringify(asSec(o)));
  }
  // engine side: eligible plans still need the exact obligation and matching from/to
  const ok = sectionsOf(head);
  assert.equal(ok.version_bump_only_eligible, true);
  const ob = (instruction) => [Object.assign({}, OB[0], { instruction })];
  for (const t of ["Bump the version 9.0.20 -> 9.0.22.", "Bump the version 9.0.20 -> 9.0.21. 9.0.21", "Bump the version 9.0.20 -> 9.0.21 9.0.20"]) // a mismatched or token-split instruction
    assert.equal(f(asSec(ok), ob(t)), null, t);
  for (const over of [{ version_bump_only_eligible: false }, { version_bump_only_eligible: "true" }, { version_bump_from: "9.0.19" }, { version_bump_to: "9.0.22" }, { version_bump_from: null }, { version_bump_only_eligible: undefined }])
    assert.equal(f(sec(over), OB), null, JSON.stringify(over));
});

test("9.0.23 B1 (review of #221): an HTML-written second heading (entity, empty tag, comment) is not eligible; any & < > or backslash asks", () => {
  const f = fnOf("versionBumpOnly");
  const L2 = "- Version bump: 9.0.22 -> 9.0.23. Recommended: 9.0.23.";
  const OB2 = [Object.assign({}, OB[0], { instruction: "Bump the version 9.0.22 -> 9.0.23." })];
  const base = "# Plan\n\n## Goal\nx\n\n## Open decisions\n" + L2 + "\n\n## Non-goals\nNone.\n\n";
  // the base plan alone is eligible
  const ok = sectionsOf(base);
  assert.equal(ok.version_bump_only_eligible, true);
  assert.deepEqual(f(asSec(ok), OB2), { from: "9.0.22", to: "9.0.23" });
  for (const [name, tail] of [
    ["05 entity", "## Open&#32;decisions\n- Pick DB: pg or mysql?\n"],
    ["21 empty tag", "## Open deci<b></b>sions\n- Pick?\n"],
    ["06 comment", "## Open<!-- -->decisions\n- Pick?\n"],
    ["a backslash escape", "## Open\\ decisions\n- Pick?\n"],
    ["a lone ampersand", "## Notes\nA & B\n"],
    ["a lone angle bracket", "## Notes\na > b\n"],
  ]) {
    const o = sectionsOf(base + tail);
    assert.equal(o.version_bump_only_eligible, false, name);
    assert.equal(f(asSec(o), OB2), null, name);
  }
});

test("9.0.23 F1 (security review of 18bc0a3): inline markdown that splits the words still renders a second heading: not eligible", () => {
  const f = fnOf("versionBumpOnly");
  const L2 = "- Version bump: 9.0.22 -> 9.0.23. Recommended: 9.0.23.";
  const OB2 = [Object.assign({}, OB[0], { instruction: "Bump the version 9.0.22 -> 9.0.23." })];
  const base = "# Plan\n\n## Goal\nx\n\n## Open decisions\n" + L2 + "\n\n## Non-goals\nNone.\n\n";
  assert.equal(sectionsOf(base).version_bump_only_eligible, true);
  for (const [name, tail] of [
    ["inline link on decisions", "## Open [decisions](#x)\n- Pick DB: pg or mysql?\n"],
    ["inline link on Open", "## [Open](#x) decisions\n- Pick DB: pg or mysql?\n"],
    ["reference link", "## [Open decisions][r]\n- Pick DB: pg or mysql?\n\n[r]: #x\n"],
    ["emphasis inside a word", "## Op*en* decisions\n- Pick DB: pg or mysql?\n"],
    ["underscore emphasis", "## Open _decisions_\n- Pick DB: pg or mysql?\n"],
    ["code span", "## Open `decisions`\n- Pick DB: pg or mysql?\n"],
    // past the fold alone: a destination or a label puts letters between the words
    ["a reference label between the words", "## [Open][r] decisions\n- Pick DB: pg or mysql?\n\n[r]: #x\n"],
    ["a footnote between the words", "## Open[^n] decisions\n- Pick DB: pg or mysql?\n\n[^n]: x\n"],
    ["an image between the words", "## Open![x](y) decisions\n- Pick DB: pg or mysql?\n"],
    // re-review of 18bc0a3
    ["a numbered footnote", "## Open[^1] decisions\n- Pick DB: pg or mysql?\n\n[^1]: x\n"],
    ["strikethrough", "## Open ~~x~~decisions\n- Pick DB: pg or mysql?\n"],
    ["a setext heading with a link", "Open [decisions](#x)\n==\n- Pick DB: pg or mysql?\n"],
    ["link a", "## Ope[n decis](#x)ions\n- Pick DB: pg or mysql?\n"],
    ["link b", "## Open[](#x) decisions\n- Pick DB: pg or mysql?\n"],
    ["link c", "## Open decisio[ns](#x)\n- Pick DB: pg or mysql?\n"],
    ["link d", "## O[pen decisi](#x)ons\n- Pick DB: pg or mysql?\n"],
    ["a reference definition with a title", "[od]: #x \"Pick DB: pg or mysql?\"\n"],
  ]) {
    const o = sectionsOf(base + tail);
    assert.equal(o.version_bump_only_eligible, false, name);
    assert.equal(f(asSec(o), OB2), null, name);
  }
  // a body line with a link BEFORE the real heading
  const body = sectionsOf("# Plan\n\n## Goal\n[Open](#x) decisions: pick db\n\n## Open decisions\n" + L2 + "\n");
  assert.equal(body.version_bump_only_eligible, false);
  assert.equal(f(asSec(body), OB2), null);
  // a tilde anywhere (strikethrough, a tilde fence) is not eligible: fail closed
  assert.equal(sectionsOf("# Plan\n\n~~~\ncode\n~~~\n\n## Open decisions\n" + L2 + "\n").version_bump_only_eligible, false);
  // a bracket anywhere (a task list box here) is not eligible: fail closed
  assert.equal(sectionsOf(base + "## Tasks\n- [ ] ship\n").version_bump_only_eligible, false);
  // fail-closed false positive: a Goal that says "reopen decisions" asks too
  const fp = sectionsOf("# Plan\n\n## Goal\nWe reopen decisions rarely.\n\n## Open decisions\n" + L2 + "\n");
  assert.equal(fp.version_bump_only_eligible, false);
});

test("9.0.23 R (#265): the planner role names the canonical one-line form", () => {
  const sp = readFileSync(join(SCRIPTS_SRC, "..", "roles", "scope-and-plan.md"), "utf8");
  assert.ok(sp.includes("`- Version bump: A.B.C -> A.B.D. Recommended: A.B.D.`"), "the canonical form");
  assert.ok(sp.includes("`Bump the version A.B.C -> A.B.D.`"), "the canonical obligation instruction");
  assert.ok(sp.length < 35000, sp.length + " characters");
});
