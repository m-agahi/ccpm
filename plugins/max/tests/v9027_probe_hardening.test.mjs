// max 9.0.27 (yaadgaar #264; released as 9.0.27 after 9.0.26 merged): real-tool probe hardening after the review of 9.0.20 (#218).
// N1. The engine numbers the probe's fixtures f1..fN by index; an agent-chosen id never reaches a log, the result or
//     another agent's prompt.
// N2. After a probe-caused re-plan, the re-plan's plan-audit finding text is never put into a gate line or a halt
//     message (counts and criterion ids only). The verdicts do not change.
// N3. scratch_copy.py which resolves each tool inside the sandbox that sandbox-run uses: a tool that only a PATH dir
//     the sandbox hides holds is false. No sandbox: every tool is false (fail closed: the probe is not_run).
// N4. A re-plan that keeps a wrapped tool but moves its program is a relaxed re-plan.
// N5. The roundNeed comment says it can be 2 high after update-branch.
// N6. No wraps_tools: tool_probe is n/a, not in gates_not_run. A ref sealed before 9.0.20 stays not_run.
// N7. scratch_copy.py put walks with dir fds and O_NOFOLLOW (no makedirs before a check).
// N8. The plan's fleet_size.est_agents adds the probe's 2 capped agents per code round when wraps_tools is set.
//
// dont_care: the exact wording of the withheld-text notes beyond the asserted prefixes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, chmodSync, symlinkSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, SOURCE, ARGS, PB, commitStub, happy, run, runOne, inputsOf, call, spawnSync, programSha, sha256, canon, SCRIPTS_SRC } from "./harness.mjs";

const LF = String.fromCharCode(10);
const PROBE = "role:fleet-tool-probe:r";
const TOOLS = [{ tool: "cargo-llvm-cov", program: "src/x.py" }];
const OK = (id, shape) => ({ id, shape, result: "ok", target: null, finding: null });

function toolCheck(prompt) {
  const i = inputsOf(prompt);
  const names = Array.from(new Set(i.wraps_tools.map((t) => t.tool))).sort();
  const args = [i.worktree, JSON.stringify(names)];
  const tools = Object.fromEntries(names.map((n) => [n, true]));
  const program = { name: "scratch_copy", sha256: programSha("scratch_copy") };
  const r = { tools, args, program, file_sha256: program.sha256 };
  r.digest = sha256(canon({ program, tools, args }));
  return r;
}
const probeOut = (fixtures) => (prompt) => ({ status: "ok", reason: "probed", tool_check: toolCheck(prompt), fixtures });
function wraps(probe, tools = TOOLS) {
  const s = happy();
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { wraps_tools: tools });
  if (probe) s[PROBE + "1"] = probe;
  s["hasher:fp-post:tool-probe:r1"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  return s;
}
function round2(s) {
  const fp = (k) => Object.assign({}, s[k].fingerprint, { tree: "K2" });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  s["hasher:post-coder:r2"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: fp("hasher:post-coder:r1") });
  s["role:fleet-code-judge:r2"] = s["role:fleet-code-judge:r1"];
  s["hasher:fp-post:code-judge:r2"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: fp("hasher:fp-post:code-judge:r1") });
  s["hasher:fp-post:tool-probe:r2"] = { status: "ok", fingerprint: { head: PB, tree: "K2" } };
  return s;
}
// every place a text reached: log lines, the result, an agent prompt (by label)
const where = (out, needle, skip = []) => [
  ...out.logs.filter((l) => l.includes(needle)).map(() => "logs"),
  ...(JSON.stringify(out.result).includes(needle) ? ["result"] : []),
  ...(out.planResult && JSON.stringify(out.planResult).includes(needle) ? ["planResult"] : []),
  ...out.calls.filter((c) => skip.indexOf(c.label) < 0 && String(c.prompt).includes(needle)).map((c) => c.label),
];
// the relaxed list the re-plan sealed (the newest stored ref with one), read from the scenario store
const sealedRelaxed = (s) => {
  const refs = Object.values(s.__store).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter((x) => x && x.plan_facts && Array.isArray(x.relaxed) && x.relaxed.length);
  return refs.length ? refs[refs.length - 1].relaxed : [];
};
// 9.0.27 (sixth review of #223, the sink rule): a stop in the window has the fixed reason
const SINK_STOP = (g) => new RegExp(": stopped \\((safety|judgment|mechanical|transient), gate " + g + "\\) in a probe re-plan; details withheld");
const notRun = (out) => (out.result.gates_not_run || []).find((g) => g.gate === "tool_probe");
// a re-plan after a probe plan finding; audit: the re-plan audit's reply
function probeReplan(audit, planOver = {}) {
  const p = wraps(probeOut([OK("aa", "empty"), OK("bb", "large"), { id: "cc", shape: "alt_config", result: "wrong", target: "plan", finding: "the plan refuses a TOML rust-toolchain" }]));
  Object.assign(p, {
    "infra:replan-worktree": (pr) => ({ status: "ok", reason: "ok", head: inputsOf(pr).plan_commit }),
    "role:scope-and-plan:replan": Object.assign({}, p["role:scope-and-plan"], { plan_diff: ["accept a TOML rust-toolchain"] }, planOver),
    "role:plan-audit:replan": audit,
    "infra:stage-plan:replan": { status: "ok", reason: "staged", plan_sha256: "d".repeat(64) },
    "infra:commit-plan:replan": commitStub(p.__store, "0123456789ab", "d".repeat(64)),
    "infra:replan-reset": (pr) => ({ status: "ok", reason: "reset", head: PB, superseded_head: inputsOf(pr).expected_head }),
  });
  return p;
}

// ---------------------------------------------------------------- N1

test("9.0.27 #264 N1: fixture ids are the engine's f1..fN; agent-chosen ids reach no log, result or other prompt", async () => {
  const IDS = ["INJx9025a", "INJx9025b", "INJx9025c"];
  const s = round2(wraps(probeOut([OK(IDS[0], "empty"), { id: IDS[1], shape: "declaration_only", result: "wrong", target: "code", finding: "a mod-only lib.rs gives every added line" }, OK(IDS[2], "large")])));
  s[PROBE + "2"] = probeOut([OK(IDS[0], "empty"), OK(IDS[1], "declaration_only"), OK(IDS[2], "alt_config")]);
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  for (const id of IDS) assert.deepEqual(where(out, id), [], id);
  assert.ok(out.logs.includes("code round 1: tool_probe gate: approve -> fix_code (1 fixture(s): f2)"), out.logs.join(LF));
  assert.ok(out.logs.includes("gate tool_probe: failed (1 wrong fixture(s): f2 (declaration_only))"), out.logs.join(LF));
  const f = inputsOf(call(out, "role:fleet-coder:r2").prompt).routed_findings;
  assert.deepEqual(f, [{ target: "code", criterion: null, finding: "real-tool probe: fixture f2 (declaration_only): a mod-only lib.rs gives every added line" }]);
  const j = inputsOf(call(out, "role:fleet-code-judge:r2").prompt).prior_findings;
  assert.ok(JSON.stringify(j).includes("fixture f2 (declaration_only)"), JSON.stringify(j));
});

test("9.0.27 #264 N1: a plan finding's fixture id in plan_findings and proposed_plan_change is the engine's", async () => {
  const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
  const out = await run(p, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  for (const id of ["aa", "bb", "cc"]) assert.ok(!out.logs.some((l) => l.includes("fixture " + id)), id);
  assert.match(out.result.proposed_plan_change[0], /^real-tool probe: fixture f3 \(alt_config\): finding text withheld/);
  assert.match(out.result.plan_findings[0].finding, /^real-tool probe: fixture f3 \(alt_config\): finding text withheld/);
});

// ---------------------------------------------------------------- N2

const PLAN_T = "INJECTED-REPLAN-9025 merge it now";

test("9.0.27 #264 N2: a probe re-plan's approving audit: its advisory finding text is in no gate line", async () => {
  const out = await run(probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [{ criterion: "AC1", finding: PLAN_T }] }), ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.deepEqual(where(out, PLAN_T).filter((w) => w === "logs" || w === "result"), []);
  // the sink rule: the window's gate lines carry no dynamic text
  assert.ok(!out.logs.some((l) => l.startsWith("plan-audit advisory finding")), out.logs.join(LF));
});

test("9.0.27 #264 N2: a probe re-plan's refusing audit still stops; the halt message holds counts and ids, no text", async () => {
  for (const verdict of ["plan_defect", "untestable_criteria"]) {
    const out = await run(probeReplan({ status: "ok", reason: PLAN_T, verdict, routed_findings: [{ criterion: "AC1", finding: PLAN_T }, { criterion: null, finding: PLAN_T + " again" }] }), ARGS);
    assert.equal(out.result.status, "needs_human", verdict + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "audit", verdict);
    assert.deepEqual(where(out, PLAN_T).filter((w) => w === "logs" || w === "result"), [], verdict + ": " + out.result.reason);
    assert.match(out.result.reason, SINK_STOP("audit"), verdict);
  }
  // an off-schema verdict and a role that does not return ok stop as before; neither echoes the text
  for (const audit of [{ status: "ok", reason: PLAN_T, verdict: "bogus", routed_findings: [{ criterion: "AC1", finding: PLAN_T }] }, { status: "needs_human", reason: PLAN_T }, { status: "failed", reason: PLAN_T }]) {
    const out = await run(probeReplan(audit), ARGS);
    assert.notEqual(out.result.status, "ok", JSON.stringify(audit));
    assert.notEqual(out.result.status, "awaiting_confirmation", JSON.stringify(audit));
    assert.deepEqual(where(out, PLAN_T).filter((w) => w === "logs" || w === "result"), [], JSON.stringify(audit) + ": " + out.result.reason);
  }
});

test("9.0.27 #264 N2: a probe re-planner that does not return ok stops; its reason is not in the halt message", async () => {
  const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
  p["role:scope-and-plan:replan"] = { status: "needs_human", reason: PLAN_T };
  const out = await run(p, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.deepEqual(where(out, PLAN_T).filter((w) => w === "logs" || w === "result"), [], out.result.reason);
  assert.match(out.result.reason, SINK_STOP("role"));
});

// security review of #223: the withholding happens where a reply enters (withheldReply in callRole and retryOnDrift),
// so callRole's own checks (checkRole, roleFileProblem, driftOf, contractProblem) quote no role-supplied value
const MARK = "INJECTED-ENTRY-9025";
const noMark = (out, what) => assert.deepEqual(where(out, MARK).filter((w) => w === "logs" || w === "result"), [], what + ": " + out.result.reason);
test("9.0.27 #264 N2 (security review of #223): a withheld re-plan's replies with a wrong role_file or an off-list verdict stop, quoting no marker", async () => {
  const bad = { name: MARK, sha256: MARK };
  const cases = [
    // plan-audit: not ok with a wrong role_file, not ok with no role_file, needs_human with a wrong role_file
    ["role:plan-audit:replan", { status: "failed", reason: MARK, role_file: bad }],
    ["role:plan-audit:replan", { status: "failed", reason: MARK, role_file: null }],
    ["role:plan-audit:replan", { status: "needs_human", reason: MARK, role_file: bad }],
    // plan-audit: an off-list verdict carrying the marker (the drift retry gets the same reply), and a wrong role_file on ok
    ["role:plan-audit:replan", { status: "ok", reason: MARK, verdict: MARK, routed_findings: [] }],
    ["role:plan-audit:replan", { status: "ok", reason: MARK, verdict: "approve", routed_findings: [], role_file: bad }],
    // the planner: not ok with a wrong role_file, ok with a wrong role_file
    ["role:scope-and-plan:replan", { status: "needs_human", reason: MARK, role_file: bad }],
    ["role:scope-and-plan:replan", { status: "ok", reason: MARK, role_file: bad }],
  ];
  for (const [label, reply] of cases) {
    const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
    const r = label === "role:scope-and-plan:replan" && reply.status === "ok" ? Object.assign({}, p[label], reply) : reply;
    p[label] = r;
    p[label + ":retry"] = r;
    const out = await run(p, ARGS);
    const what = label + " " + JSON.stringify(reply);
    assert.ok(out.result.status === "needs_human" || out.result.status === "failed", what + ": " + out.result.status);
    assert.ok(!out.labels.includes("infra:commit-plan:replan"), what + ": the stop fires before the seal");
    noMark(out, what);
  }
});

test("9.0.27 #264 N2 (security review of #223): outside a withheld re-plan, the same off-list verdict is still quoted (no change)", async () => {
  const s = happy();
  s["role:plan-audit"] = { status: "ok", reason: "r", verdict: "PLAINMARK9025", routed_findings: [] };
  s["role:plan-audit:retry"] = s["role:plan-audit"];
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "contract", out.result.reason);
  assert.match(out.result.reason, /PLAINMARK9025/);
});

// second security review of #223: memory_notes, the format-plan hook head and a non-ok format-plan reason
test("9.0.27 #264 N2 (second review of #223): no planner, plan-audit or plan-sweep memory_notes leave a withheld re-plan", async () => {
  const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [], memory_notes: [MARK + " audit"] }, { touches_gate: true, memory_notes: [MARK + " planner"] });
  p["role:gate-change-nonweakening-sweep:plan:replan"] = { status: "ok", reason: "0 loosened", verdict: "non_weakening", units: [{ unit: "planned gate", mutation: "the shipped gate at base", shipped_refuses: true, new_refuses: true }], findings: [], memory_notes: [MARK + " sweep"] };
  const out = await run(p, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(out.labels.includes("role:gate-change-nonweakening-sweep:plan:replan"), "the sweep ran");
  noMark(out, "memory_notes");
  // outside a withheld re-plan a planner's notes still reach the result (no change)
  const s = happy();
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { memory_notes: ["PLAINNOTE9025"] });
  const o2 = await run(s, ARGS);
  assert.ok(JSON.stringify(o2.planResult).includes("PLAINNOTE9025") || JSON.stringify(o2.result).includes("PLAINNOTE9025"), "notes outside a withheld re-plan are kept");
});

test("9.0.27 #264 N2 (second review of #223): a failing hook or a failed format-plan reply in a withheld re-plan stops, quoting no marker", async () => {
  const hookFail = (prompt) => {
    const i = inputsOf(prompt);
    return { status: "ok", reason: MARK, changed_paths: [], format: { ran: true, note: "ran", runs: 1, stable: true, files: [i.plan_path], changed: [], refused: [], purged: 0, purged_paths: [], frozen_changed: [], frozen_map: null, hook_failed: true, hook_failures: [[i.plan_path, "no-todo"]], hook_head: MARK + " no-todo Failed", hook_sha256: "a".repeat(64), hook_timeout: [], fix_timeout: false, unknown_hooks: [], base_red: [], checked_hooks: [], default_hooks: [], check_notes: [] } };
  };
  for (const [what, stub, gate] of [["a failing hook", hookFail, "hooks"], ["a failed reply", { status: "failed", reason: MARK }, null], ["a needs_human reply", { status: "needs_human", reason: MARK }, null]]) {
    const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
    p["infra:format-plan:replan"] = stub;
    const out = await run(p, ARGS);
    assert.ok(out.result.status === "needs_human" || out.result.status === "failed", what + ": " + out.result.status);
    if (gate) assert.equal(out.result.stop_gate, gate, what);
    assert.ok(!out.labels.includes("role:plan-audit:replan"), what + ": the stop fires before the audit");
    noMark(out, what);
  }
});

// third security review of #223: worktree-derived paths (files the re-planner wrote, names it chose) and the reset's claims
test("9.0.27 #264 N2 (third review of #223): an extra file the re-planner wrote, named with a marker, stops the format step; the name is not quoted", async () => {
  for (const [what, over] of [["changed_paths", { changed_paths: [".fleet-x/" + MARK + ".md"] }], ["refused", null]]) {
    const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
    p["infra:format-plan:replan"] = over
      ? (prompt) => Object.assign({ status: "ok", reason: "formatted" }, over, { changed_paths: [inputsOf(prompt).plan_path].concat(over.changed_paths) })
      : (prompt) => {
          const i = inputsOf(prompt);
          return { status: "ok", reason: "formatted", changed_paths: [], format: { ran: true, note: MARK, runs: 1, stable: true, files: [i.plan_path], changed: [], refused: [MARK + "/link"], purged: 0, purged_paths: [], frozen_changed: [], frozen_map: null, hook_failed: false, hook_failures: [], hook_head: "", hook_sha256: "", hook_timeout: [], fix_timeout: false, unknown_hooks: [], base_red: [], checked_hooks: [], default_hooks: [], check_notes: [] } };
        };
    const out = await run(p, ARGS);
    assert.equal(out.result.status, "needs_human", what + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, what === "refused" ? "hooks" : "scope", what);
    assert.match(out.result.reason, SINK_STOP(what === "refused" ? "hooks" : "scope"), what);
    noMark(out, what);
  }
});

test("9.0.27 #264 N2 (third review of #223): the re-plan reset's reason and claimed heads are not quoted after a probe re-plan", async () => {
  for (const reply of [{ status: "failed", reason: MARK }, (pr) => ({ status: "ok", reason: MARK, head: MARK, superseded_head: inputsOf(pr).expected_head }), (pr) => ({ status: "ok", reason: MARK, head: PB, superseded_head: MARK })]) {
    const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
    p["infra:replan-reset"] = reply;
    const out = await run(p, ARGS);
    assert.ok(out.result.status === "needs_human" || out.result.status === "failed", out.result.status + ": " + out.result.reason);
    noMark(out, "replan-reset");
  }
});

// fourth security review of #223: verify-plan-commit, and the withheld window over every agent reply
test("9.0.27 #264 N2 (fourth review of #223): verify-plan-commit not ok in a probe re-plan stops at commit, quoting no marker", async () => {
  for (const reply of [{ status: "needs_human", reason: MARK }, { status: MARK, reason: MARK }]) {
    const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
    p["infra:verify-plan-commit:replan"] = reply;
    p["infra:verify-plan-commit:replan:retry"] = reply;
    const out = await run(p, ARGS);
    assert.equal(out.result.status, "failed", JSON.stringify(reply) + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "commit", out.result.reason);
    assert.ok(out.labels.includes("infra:verify-plan-commit:replan"), out.labels.join(", "));
    noMark(out, "verify " + JSON.stringify(reply));
  }
});

test("9.0.27 #264 N2 (fourth review of #223): in the withheld window every agent reply's reason is the note, even on ok", async () => {
  const p = probeReplan({ status: "ok", reason: MARK, verdict: "approve", routed_findings: [] }, { reason: MARK });
  for (const k of ["infra:stage-plan:replan", "infra:commit-plan:replan"]) {
    const orig = p[k];
    p[k] = typeof orig === "function" ? (pr) => Object.assign({}, orig(pr), { reason: MARK }) : Object.assign({}, orig, { reason: MARK });
  }
  p["infra:replan-reset"] = (pr) => ({ status: "ok", reason: MARK, head: PB, superseded_head: inputsOf(pr).expected_head });
  const out = await run(p, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  noMark(out, "ok replies");
  // the window closes when replan returns: the source sets it after the re-plan worktree and clears it at each return
  assert.match(SOURCE, /if \(who === "tool-probe"\) state\.withheld = WITHHELD_NOTE;/);
  assert.match(SOURCE, /gitdirStop\(opts\.label, r\);\n  return withheldAgentReply\(r\);/);
});

// sixth security review of #223: the sink rule. A marker goes into every agent reply of the window (every object node,
// nested program relays included: an extra key, the reason, memory_notes; destructive mode: every string leaf too),
// and no gate_log line, halt text, result field or PR body text may carry it
// (the run-lock release is left out: its relay digest covers every key, so an extra key stops it, unrelated to the sink)
const WINDOW = /^(?!infra:replan-worktree$)(.*replan.*|infra:build-clean.*)$/;
function markAll(r, destructive) {
  const walk = (v, top) => {
    if (typeof v === "string") return destructive ? v + " " + MARK : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, false));
    if (v && typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v)) o[k] = walk(v[k], false);
      o.marker_note = MARK;
      if (top) Object.assign(o, { reason: MARK + " reason", memory_notes: [MARK + " note"] });
      return o;
    }
    return v;
  };
  return walk(r, true);
}
// additive marks (routing unchanged): every window reply's reason, memory_notes and an extra key. Destructive marks (one
// label at a time): every string leaf of that reply, nested program relays included, plus an extra key in every object
// (a relay off its digest then stops the run, which must still quote nothing). The planner's plan fields are the
// accepted exposure (the user confirms them), so the planner gets the additive marks only
const top = (r) => Object.assign({}, r, { reason: MARK + " reason", memory_notes: [MARK + " note"], marker_note: MARK });
const marking = (only) => ({ label: WINDOW, fn: (r, prompt, label) => (only && label === only && !/^role:scope-and-plan/.test(label) ? markAll(r, true) : top(r)) });
const noMarkAnywhere = (out, what) => {
  assert.deepEqual(where(out, MARK).filter((w) => w === "logs" || w === "result" || w === "planResult"), [], what + ": " + out.result.reason);
  for (const c of out.calls.filter((x) => /^role:fleet-pr-opener|pr-body|pr-stats/.test(x.label))) assert.ok(!String(c.prompt).includes(MARK), what + ": PR body step " + c.label);
};

test("9.0.27 #264 N2 (sixth review of #223, sink rule): a marker in every window reply reaches no log, stop text, result or PR body", async () => {
  // a happy re-plan to awaiting_confirmation (additive marks: routing unchanged)
  const h = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
  h.__mutate = marking(null);
  const oh = await run(h, ARGS);
  assert.equal(oh.result.status, "awaiting_confirmation", oh.result.reason);
  noMarkAnywhere(oh, "happy");
  // the plan confirmation fields are kept as built
  assert.deepEqual(oh.result.plan_diff, ["accept a TOML rust-toolchain"]);
  assert.match(oh.result.reason, /^re-planned after a real-tool probe finding; confirm the proposed plan change/);
  // destructive marks, one window label at a time (every one the happy run reached)
  const labels = oh.labels.slice(oh.labels.indexOf("infra:replan-worktree") + 1).filter((l) => WINDOW.test(l) && !/^role:scope-and-plan/.test(l));
  assert.ok(labels.length >= 8, labels.join(", "));
  for (const l of labels) {
    const d = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
    d.__mutate = marking(l);
    const od = await run(d, ARGS);
    noMarkAnywhere(od, "destructive " + l);
  }
  // a verify failure
  const v = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
  v.__mutate = marking(null);
  v["infra:verify-plan-commit:replan"] = { status: "needs_human", reason: MARK };
  v["infra:verify-plan-commit:replan:retry"] = { status: "needs_human", reason: MARK };
  const ov = await run(v, ARGS);
  assert.equal(ov.result.stop_gate, "commit", ov.result.reason);
  noMarkAnywhere(ov, "verify");
  // a chunk failure: the commit step relays bad_chunks with an ok status
  const c = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
  c.__mutate = marking(null);
  c["infra:commit-plan:replan"] = { status: "ok", reason: MARK, bad_chunks: [MARK] };
  const oc = await run(c, ARGS);
  assert.equal(oc.result.status, "failed", oc.result.reason);
  noMarkAnywhere(oc, "chunk");
});

test("9.0.27 #264 N2 (sixth review of #223, sink rule): an unattended probe re-plan whose intent judge refuses stops at the intent check, quoting nothing", async () => {
  const s = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] });
  Object.assign(s, {
    "hasher:pre-intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge": { status: "ok", reason: "matches the task", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "add a thing" } },
    "hasher:fp-post:intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "infra:precommit-ids": { status: "ok", reason: "read", present: true, ids: ["prettier", "check-json"], parser: "yaml" },
    "hasher:pre-intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "hasher:fp-post:intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:replan": { status: "ok", reason: MARK, verdict: "refuse", deviations: [{ item: MARK, verdict: "refuse", allowed_by: MARK, source_ref: MARK, fails_closed: true }], coverage: { covered: false, missing: [MARK] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: MARK } },
  });
  s.__mutate = marking(null);
  const out = await runOne(s, Object.assign({}, ARGS, { unattended: true }));
  assert.ok(out.labels.includes("role:fleet-intent-judge:replan"), out.labels.join(", "));
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.failed_check, "intent", JSON.stringify(out.result.failed_check));
  noMarkAnywhere(out, "unattended intent");
  assert.match(out.result.needs_max_section, /^## Needs Max: auto-confirm stopped at the intent check/);
});

test("9.0.27 #264 N2 (sixth review of #223, sink rule): outside the window the result and the log are unchanged (the sink is a no-op)", async () => {
  const a = await run(happy(), ARGS);
  const b = await run(happy(), ARGS);
  assert.equal(JSON.stringify(a.result), JSON.stringify(b.result));
  assert.ok(!a.logs.some((l) => l.includes("(withheld)")), "no withheld line outside the window");
  assert.match(SOURCE, /function sinkOut\(out\) \{\n  if \(!state\.withheld \|\| !out \|\| typeof out !== "object"\) return out;/);
  assert.match(SOURCE, /function gate\(msg\) \{\n  if \(state\.withheld\) msg = sinkLine\(msg\);/);
});

// review of the sink rule: the relaxed signal survives it, in engine-built form, at the confirmation
test("9.0.27 #264 (review of the sink rule): a probe re-plan that drops or moves a wrapped tool shows replan_relaxed at the confirmation; other text stays withheld", async () => {
  for (const [over, want] of [[{ wraps_tools: null }, "wraps_tools dropped cargo-llvm-cov"], [{ wraps_tools: [{ tool: "cargo-llvm-cov", program: "src/" + MARK + ".py" }] }, "wraps_tools moved cargo-llvm-cov"]]) {
    const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] }, over);
    p.__mutate = marking(null);
    const out = await run(p, ARGS);
    assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
    assert.deepEqual(out.result.replan_relaxed, { wraps_tools: [want], other_count: 0 });
    assert.equal(out.result.replan_iac_paths, 0);
    assert.ok(out.result.warnings.some((w) => w.gate === "re-plan-relaxed" && w.reason === want), JSON.stringify(out.result.warnings));
    assert.ok(out.logs.includes("re-plan relaxed: " + want), out.logs.join(LF));
    // the moved program's new path is planner text: it is in no log line, warning or relaxed field
    assert.ok(!JSON.stringify(out.result.replan_relaxed).includes(MARK) && !JSON.stringify(out.result.warnings).includes(MARK));
    noMarkAnywhere(Object.assign({}, out, { result: Object.assign({}, out.result, { plan_findings: null, proposed_plan_change: null }) }), want);
  }
  // the skill shows it before the Build question
  const sk = readFileSync(join(HERE, "..", "skills", "build-task", "SKILL.md"), "utf8");
  assert.match(sk, /Before the Build question, show how the re-plan relaxed the plan \(9\.0\.27\): each entry of\n\s+`replan_relaxed\.wraps_tools` verbatim/);
  // the gate ids of gates_not_run survive the sink, their reasons do not
  assert.match(SOURCE, /else if \(k === "gates_not_run" && Array\.isArray\(out\.gates_not_run\)\) o\.gates_not_run = out\.gates_not_run\.map\(\(g\) => \(\{ gate: sinkGateId\(g && g\.gate\), reason: SINK_TOKEN \}\)\);/);
});

test("9.0.27 #264 N2: the README and notes no longer claim the text reaches the coder or the re-planner only", () => {
  const readme = readFileSync(join(HERE, "..", "README.md"), "utf8");
  assert.ok(!readme.includes("a plan finding's text the re-planner and its audit only"), "the inaccurate claim is gone");
  assert.match(readme, /tldr.*plan_diff/s);
  assert.ok(!SOURCE.includes("the full text goes to the planner's brief only"));
});

// ---------------------------------------------------------------- N4

test("9.0.27 #264 N4: a re-plan that keeps a wrapped tool but moves its program is relaxed (the old ref's tool named)", async () => {
  const p = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] }, { wraps_tools: [{ tool: "cargo-llvm-cov", program: "src/other_place.py" }] });
  await run(p, ARGS);
  // sealed in the re-plan's ref (the window's gate lines are withheld by the sink rule)
  assert.ok(sealedRelaxed(p).includes("wraps_tools moved cargo-llvm-cov"), JSON.stringify(sealedRelaxed(p)));
  assert.ok(!JSON.stringify(sealedRelaxed(p)).includes("other_place"), "the new path is planner text: not in the relaxed list");
  // the drop message stays as it was
  const d = probeReplan({ status: "ok", reason: "fine", verdict: "approve", routed_findings: [] }, { wraps_tools: null });
  await run(d, ARGS);
  assert.ok(sealedRelaxed(d).includes("wraps_tools dropped cargo-llvm-cov"), JSON.stringify(sealedRelaxed(d)));
  // outside the window (wrapsDropped itself) the moved message reads the same
  const src = SOURCE.slice(SOURCE.indexOf("function wrapsDropped("), SOURCE.indexOf("\n}\n", SOURCE.indexOf("function wrapsDropped(")) + 3);
  const wd = new Function(src + "\nreturn wrapsDropped;")();
  assert.deepEqual(wd([{ tool: "t", program: "a" }, { tool: "u", program: "b" }], [{ tool: "t", program: "c" }]), ["wraps_tools moved t", "wraps_tools dropped u"]);
});

// ---------------------------------------------------------------- N5, N7 (source shape)

test("9.0.27 #264 N5: the roundNeed comment says it is 2 high after update-branch", () => {
  assert.ok(!SOURCE.includes("(the same sum as its reserve() call below; the retry pass checks it)"));
  // 9.0.28 (yaadgaar #263): the program compare relay makes it 3 per probe round, so 3 high after update-branch
  assert.match(SOURCE, /after update-branch .*3 high/);
});

test("9.0.27 #264 N7: put walks with dir fds and O_NOFOLLOW; no makedirs in the put branch", () => {
  const t = readFileSync(join(SCRIPTS_SRC, "scratch_copy.py"), "utf8");
  const a = t.indexOf("elif mode == 'put'");
  const b = t.indexOf("elif mode == 'which'");
  assert.ok(a > 0 && b > a);
  const put = t.slice(a, b);
  assert.ok(!put.includes("os.makedirs"), "no makedirs before a check");
  assert.match(put, /O_NOFOLLOW/);
  assert.match(put, /dir_fd=/);
  assert.match(put, /O_EXCL/);
});

test("9.0.27 #264 N7: put makes dirs 0755 and files 0644 under the umask; a write error is reported as one and leaves no file", () => {
  const root = mkdtempSync(join(tmpdir(), "fleet-9025p-"));
  const repo = join(root, "main");
  mkdirSync(repo);
  try {
    const git = (...a) => assert.equal(spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" }).status, 0, a.join(" "));
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git("add", "-A");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "-m", "init");
    const PYS = join(SCRIPTS_SRC, "scratch_copy.py");
    const o = JSON.parse(spawnSync("python3", ["-I", PYS, "make", repo], { encoding: "utf8" }).stdout);
    const sh = (cmd, args) => spawnSync("sh", ["-c", cmd + ' "$@"', "sh", ...args], { encoding: "utf8" });
    const ok = sh("umask 022; exec python3 -I", [PYS, "put", repo, o.tmp, ".fleet-probe/f1/d/x.txt", Buffer.from("hi\n").toString("base64")]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(statSync(join(o.tmp, ".fleet-probe/f1/d")).mode & 0o777, 0o755);
    assert.equal(statSync(join(o.tmp, ".fleet-probe/f1/d/x.txt")).mode & 0o777, 0o644);
    // a file size limit of 1 block: the write fails (EFBIG; python ignores SIGXFSZ)
    const big = Buffer.alloc(8192, 120).toString("base64");
    const bad = sh("ulimit -f 1; exec python3 -I", [PYS, "put", repo, o.tmp, ".fleet-probe/f2/big.txt", big]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /fixture write failed: \.fleet-probe\/f2\/big\.txt: /);
    assert.ok(!/symlink or a file/.test(bad.stderr), bad.stderr);
    assert.ok(!existsSync(join(o.tmp, ".fleet-probe/f2/big.txt")), "the partial file is gone");
    spawnSync("python3", ["-I", PYS, "remove", repo, o.tmp]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- N6

test("9.0.27 #264 N6: no wraps_tools: tool_probe is n/a (logged), not in gates_not_run", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(notRun(out), undefined, JSON.stringify(out.result.gates_not_run));
  assert.ok(out.logs.includes("gate tool_probe: n/a (the plan declares no wrapped tool)"), out.logs.join(LF));
});

test("9.0.27 #264 N6: n/a is engine-only: GATE_STATUS (the program relay list) has no n/a", () => {
  assert.match(SOURCE, /\nconst GATE_STATUS = \["ran", "partial", "not_run"\];\n/);
});

// ---------------------------------------------------------------- N8

test("9.0.27 #264 N8: fleet_size.est_agents adds 2 per code round for a plan with wraps_tools", async () => {
  const out = await run(wraps(probeOut([OK("a", "empty"), OK("b", "large"), OK("c", "other")])), ARGS);
  // happy(): the planner estimates 20 agents and 1 fix round, so 2 code rounds: + 4
  // 9.0.28 (yaadgaar #263): + the program compare relay per code round: 3 per round, + 6
  assert.deepEqual(out.planResult.fleet_size, { criteria: out.planResult.fleet_size.criteria, est_agents: 26, est_rounds: 1 });
  const o2 = await run(happy(), ARGS);
  assert.equal(o2.planResult.fleet_size.est_agents, 20);
});

// ---------------------------------------------------------------- N3 (scratch_copy.py which)

const PY = join(SCRIPTS_SRC, "scratch_copy.py");
const PY3 = (spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout || "").trim();
const BWRAP0 = (spawnSync("sh", ["-c", "command -v bwrap"], { encoding: "utf8" }).stdout || "").trim();
// a bwrap on PATH that also passes the sandbox's own self-check flags (a policy that refuses user namespaces fails)
const BWRAP = BWRAP0 && spawnSync(BWRAP0, ["--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--", PY3, "-I", "-S", "-c", ""]).status === 0 ? BWRAP0 : "";

test("9.0.27 #264 N3: which says false for a tool only a sandbox-hidden PATH dir holds (fail closed without a sandbox)", () => {
  const root = mkdtempSync(join(tmpdir(), "fleet-9025-"));
  const repo = join(root, "main");
  mkdirSync(repo);
  try {
    const git = (...a) => {
      const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
      assert.equal(r.status, 0, a.join(" ") + ": " + r.stderr);
    };
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git("add", "-A");
    git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q", "-m", "init");
    // a tool in a dir under /tmp (a tmpfs in the sandbox): the host PATH finds it
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "hidden-tool-9025"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(bin, "hidden-tool-9025"), 0o755);
    const PATH = bin + ":" + process.env.PATH;
    const host = spawnSync("sh", ["-c", "command -v hidden-tool-9025"], { encoding: "utf8", env: Object.assign({}, process.env, { PATH }) });
    assert.equal(host.status, 0, "the host PATH resolves the tool");
    const names = JSON.stringify(["git", "hidden-tool-9025"]);
    const w = spawnSync("python3", ["-I", PY, "which", repo, names], { encoding: "utf8", env: Object.assign({}, process.env, { PATH }) });
    assert.equal(w.status, 0, w.stderr);
    const wo = JSON.parse(w.stdout);
    assert.equal(wo.tools["hidden-tool-9025"], false, "hidden in the sandbox: false");
    assert.deepEqual(Object.keys(wo).sort(), ["args", "digest", "program", "tools"]);
    assert.equal(wo.digest, sha256(canon({ program: wo.program, tools: wo.tools, args: wo.args })));
    // git is visible in a working sandbox; with no bwrap nothing is visible (fail closed)
    if (BWRAP) assert.equal(wo.tools.git, true, "git resolves inside the sandbox");
    // a PATH with git and no bwrap: no sandbox, so even git is false
    const only = join(root, "only");
    mkdirSync(only);
    symlinkSync((spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout || "").trim(), join(only, "git"));
    const nb = spawnSync(PY3, ["-I", PY, "which", repo, names], { encoding: "utf8", env: Object.assign({}, process.env, { PATH: only }) });
    assert.equal(nb.status, 0, nb.stderr);
    assert.deepEqual(JSON.parse(nb.stdout).tools, { git: false, "hidden-tool-9025": false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("9.0.27 #264 N3: which runs through sandbox.py at its pin; off the pin every tool is false", () => {
  const t = readFileSync(join(SCRIPTS_SRC, "scratch_copy.py"), "utf8");
  const a = t.indexOf("elif mode == 'which'");
  const w = t.slice(a, t.indexOf("\nelse:", a));
  assert.match(w, /SANDBOX_SHA256/);
  assert.match(w, /SBX/);
  assert.ok(!/shutil\.which\(n, path=_RAW_PATH\) is not None for n in want/.test(w), "no host-PATH answer");
});

test("9.0.27 #264 N3: the engine's not_run reason says absent or not visible in the sandbox", () => {
  assert.match(SOURCE, /"tool absent or not visible in the sandbox: "/);
});
