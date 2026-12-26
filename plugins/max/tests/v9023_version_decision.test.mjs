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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ARGS, PB, PC, PSHA, SOURCE, SCRIPTS_SRC, happy, runOne, run, inputsOf, commitStub } from "./harness.mjs";

const fnOf = (name) => {
  const i = SOURCE.indexOf("function " + name + "(");
  assert.ok(i >= 0, "no function " + name);
  return new Function("return " + SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 2))();
};

const LINE = "- Version bump: 9.0.20 -> 9.0.21. Recommended: 9.0.21.";
const VB = { open_decisions_count: 1, open_decisions_unknown: null, open_decisions: LINE, non_goals: "- no X", truncated: false };
const OB = [{ id: "OB1", kind: "version_bump", rule_source: "CONTRIBUTING.md:1", files: ["VERSION"], instruction: "bump the version 9.0.20 -> 9.0.21" }];
const sec = (over) => Object.assign({}, VB, over);

test("9.0.23 M1 (#265): the canonical one-line patch bump with one version_bump obligation passes", () => {
  const f = fnOf("versionBumpOnly");
  assert.deepEqual(f(VB, OB), { from: "9.0.20", to: "9.0.21" });
  assert.deepEqual(f(sec({ open_decisions: "- Version bump: 0.0.0 -> 0.0.1. Recommended: 0.0.1." }), OB), { from: "0.0.0", to: "0.0.1" });
  assert.deepEqual(f(sec({ open_decisions: "- Version bump: 1.2.9 -> 1.2.10. Recommended: 1.2.10." }), OB.concat([{ id: "OB2", kind: "changelog" }])), { from: "1.2.9", to: "1.2.10" });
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

test("9.0.23 R (#265): the planner role names the canonical one-line form", () => {
  const sp = readFileSync(join(SCRIPTS_SRC, "..", "roles", "scope-and-plan.md"), "utf8");
  assert.ok(sp.includes("`- Version bump: A.B.C -> A.B.D. Recommended: A.B.D.`"), "the canonical form");
  assert.ok(sp.length < 35000, sp.length + " characters");
});
