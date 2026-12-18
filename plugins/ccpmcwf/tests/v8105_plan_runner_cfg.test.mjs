// ccpmcwf 8.10.5 (yaadgaar #176, Max's ruling of 2026-12-07): the plan declares its runner config keys.
// A plan that adds, changes or names a pytest runner config file (pyproject.toml [tool.pytest*],
// pytest.ini, .pytest.ini, pytest.toml, .pytest.toml, tox.ini [pytest], setup.cfg [tool:pytest]) declares
// every pytest key it adds, changes or removes in allowed_additions.runner_config,
// {<path>: {<pytest key>: <value, or null for a removal>}} ({} when its pytest keys do not change).
// - P: the plan stage runs runner_cfg.py in the plan surfaces step, after the DSN read and before plan-audit.
//   It checks the declaration with the freeze's own allowlist code (the RUNNER_CFG_SHARED block of
//   hasher.py, the one copy) and refuses a runner config file the plan names but does not declare. A
//   finding is a re-plan round (the planner gets the finding); a repeat stops with stop_gate hash.
// - F: in a build the hasher gets {tests, runner_config}. A runner config file that differs from HEAD
//   must change exactly the declared keys (both directions), with the declared value of addopts,
//   testpaths, python_files and norecursedirs; a null is a removal. A ref with no runner_config field declares
//   nothing (runner_config null): every changed key is refused. A plain list (no build) skips the
//   declaration check (the 8.9.35 behaviour). A file the same as in HEAD is not checked (after the fleet
//   commit HEAD holds the config the freeze checked).
// - S: one copy of the allowlist: runner_cfg.py holds no PYTEST_KEYS; the relay's shared_sha256 must be
//   the workflow's hasher pin.
// - P6: runner_cfg.py's own findings, each text pinned; P7: a sealed runner_config that is not an
//   object stops the build (gate contract).
//
// dont_care: the order of the suspicious list; the wording of the closing hint finding.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { ARGS, SOURCE, SCRIPTS_SRC, happy, run, runOne, inputsOf, scratchRepo, sh, runHasher, spawnSync, HAVE_PY, programSha, ROLE_TEXT, sha256, canon } from "./harness.mjs";

const RE_PLAN = "role:scope-and-plan:audit-fix";
const TESTS = ["tests/test_a.py"];
const RC_PY = join(SCRIPTS_SRC, "runner_cfg.py");
// a repo with one empty commit: the plan worktree of the direct runs (no runner config at HEAD)
let EMPTY = null;
function emptyRepo() {
  if (!EMPTY) {
    EMPTY = scratchRepo("fleet-8105-empty-");
    sh(EMPTY, "git", "commit", "-q", "--allow-empty", "-m", "base");
    process.on("exit", () => rmSync(EMPTY, { recursive: true, force: true }));
  }
  return EMPTY;
}

// ---------------------------------------------------------------- the plan stage (P)

function argOf(prompt) {
  const m = /runner_cfg\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'"));
}
// the real program on the prompt's JSON argument, with an empty repo for the scenario's worktree (the
// relayed args stay the prompt's; its program and digest refilled by the harness)
function realRc(prompt) {
  const args = argOf(prompt);
  const r = spawnSync("python3", ["-I", RC_PY, args[0], emptyRepo()], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  o.args = args;
  delete o.program;
  delete o.digest;
  return Object.assign({ status: "ok", reason: "read" }, o);
}
function rcScenario(plan0, fixed) {
  const s = happy();
  const p = s["role:scope-and-plan"];
  if (fixed) s[RE_PLAN] = Object.assign(JSON.parse(JSON.stringify(p)), fixed);
  Object.assign(p, plan0);
  s["infra:runner-cfg:plan"] = realRc;
  s["infra:runner-cfg:plan:audit-fix"] = realRc;
  return s;
}
const plannerFindings = (out) => inputsOf(out.calls.find((c) => c.label === RE_PLAN).prompt).prior_round.findings.map((x) => x.finding);
// ses-portal (wf_84bd957f-a5c): a new pyproject.toml with pythonpath and testpaths
const SES = {
  plan_diff: ["add pyproject.toml with a test extra and [tool.pytest.ini_options]", "add uv.lock"],
  allowed_additions: { files: ["pyproject.toml", "uv.lock"], symbols: [], deps: [], settings: [], runner_config: { "pyproject.toml": { pythonpath: ["."], testpaths: ["tests"] } } },
};
const FIXED = {
  plan_diff: ["add requirements-test.txt and a root conftest.py"],
  allowed_additions: { files: ["requirements-test.txt", "conftest.py"], symbols: [], deps: [], settings: [] },
};

test("8.10.5 P1: the ses-portal plan (a new pyproject.toml declaring pythonpath) goes back to the planner before plan-audit", { skip: !HAVE_PY && "no python" }, async () => {
  const out = await runOne(rcScenario(SES, FIXED), ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const l = out.labels;
  const re = l.indexOf(RE_PLAN);
  assert.ok(re > 0, l.join(", "));
  assert.ok(l.slice(0, re).includes("infra:surfaces:plan"), l.join(", "));
  assert.ok(!l.slice(0, re).some((x) => /^role:plan-audit/.test(x)), l.join(", "));
  const f = plannerFindings(out);
  assert.ok(f.includes("runner config key outside the allowlist: pythonpath (pyproject.toml)"), f.join("\n"));
  assert.ok(f.some((x) => /^declare in allowed_additions\.runner_config, .*prefer requirements-test\.txt/.test(x)), f.join("\n"));
  assert.ok(out.result.gate_log.some((g) => /^plan findings fingerprint round 0: /.test(g)));
});

test("8.10.5 P1: a re-plan that repeats the refused runner config stops with stop_gate hash", { skip: !HAVE_PY && "no python" }, async () => {
  const out = await runOne(rcScenario(SES, SES), ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "hash", out.result.reason);
  assert.match(out.result.reason, /^runner config refused: no progress \(round 1 repeats round 0\): runner config key outside the allowlist: pythonpath \(pyproject\.toml\)/);
});

test("8.10.5 P2: an allowed declaration (testpaths, markers) and a dependency-only {} pass", { skip: !HAVE_PY && "no python" }, async () => {
  for (const rc of [{ "pyproject.toml": { testpaths: ["tests"], markers: ["slow: slow tests"] } }, { "pyproject.toml": {} }]) {
    const out = await runOne(rcScenario({ plan_diff: ["edit pyproject.toml"], allowed_additions: { files: ["pyproject.toml"], symbols: [], deps: [], settings: [], runner_config: rc } }), ARGS);
    assert.equal(out.result.status, "awaiting_confirmation", JSON.stringify(rc) + ": " + out.result.reason);
    assert.ok(!out.labels.includes(RE_PLAN), out.labels.join(", "));
  }
});

test("8.10.5 P3: a planned pytest.ini with no declaration, and a plan with no runner_config field that names one, go back to the planner", { skip: !HAVE_PY && "no python" }, async () => {
  const cases = [
    [{ plan_diff: ["add pytest.ini with testpaths = tests"], allowed_additions: { files: ["pytest.ini"], symbols: [], deps: [], settings: [], runner_config: {} } }, "pytest.ini"],
    // the shape of a plan before 8.10.5: no runner_config field
    [{ plan_diff: ["add [pytest] to tox.ini"], allowed_additions: { files: [], symbols: [], deps: [], settings: [] } }, "tox.ini"],
    // the greenfield route: the first pyproject.toml in a criterion's test_files
    [{ criteria: [{ id: "AC1", text: "behaviour 1", test_files: ["tests/test_a.py", "pyproject.toml"] }, { id: "AC2", text: "behaviour 2", test_files: ["tests/test_b.py"] }] }, "pyproject.toml"],
  ];
  for (const [plan, f] of cases) {
    const out = await runOne(rcScenario(plan, FIXED), ARGS);
    assert.equal(out.result.status, "awaiting_confirmation", f + ": " + out.result.reason);
    assert.ok(plannerFindings(out).includes("the plan names " + f + " but allowed_additions.runner_config does not declare its pytest keys"), f + ": " + plannerFindings(out).join("\n"));
  }
});

test("8.10.5 P4: the relayed runner_cfg must carry the hasher pin and the step's own arguments", { skip: !HAVE_PY && "no python" }, async () => {
  for (const [mut, what] of [[(o) => (o.shared_sha256 = "0".repeat(64)), "hasher sha"], [(o) => (o.args = ["[null, [], []]", o.args[1]]), "args"]]) {
    const s = rcScenario({});
    s["infra:runner-cfg:plan"] = (p) => {
      const o = realRc(p);
      mut(o);
      return o;
    };
    const out = await runOne(s, ARGS);
    assert.equal(out.result.status, "failed", what + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "contract", what);
    assert.match(out.result.reason, /^infra:surfaces:plan: the relayed runner_cfg .*hasher sha256 or arguments/, what);
  }
});

test("8.10.5 P5: the build's hasher gets the sealed declaration; a ref with none passes runner_config null", async () => {
  const rc = { "pyproject.toml": { testpaths: ["tests"] } };
  for (const [aa, want] of [[{ files: ["pyproject.toml"], symbols: [], deps: [], settings: [], runner_config: rc }, rc], [{ files: [], symbols: [], deps: [], settings: [] }, null]]) {
    const s = happy();
    s["role:scope-and-plan"].allowed_additions = aa;
    if (want) s["role:scope-and-plan"].plan_diff = ["edit pyproject.toml"];
    const out = await run(s, ARGS);
    assert.ok(out.build, out.result.reason);
    const hs = out.build.calls.filter((c) => /^hasher:/.test(c.label));
    assert.ok(hs.length, out.build.labels.join(", "));
    for (const c of hs) {
      const m = /hasher\.py' '[^']*' '((?:[^']|'\\'')*)'/.exec(c.prompt);
      assert.deepEqual(JSON.parse(m[1].replace(/'\\''/g, "'")), { tests: ["tests/test_a.py", "tests/test_b.py"], runner_config: want }, c.label);
    }
  }
  // plan mode passes no declaration object (no hasher runs there); a plain list stays the non-build form
  assert.match(SOURCE, /const tf = state\.mode === "build" \? \{ tests: inputs\.test_files, runner_config: state\.rc \|\| null \} : inputs\.test_files;/);
});

// ---------------------------------------------------------------- the freeze (F)

// a repo with tests/test_a.py and the committed files; then the files written; then the hasher with tf
function frozen(committed, now, tf, more) {
  const wt = scratchRepo("fleet-8105-");
  try {
    for (const t of TESTS) {
      mkdirSync(dirname(join(wt, t)), { recursive: true });
      writeFileSync(join(wt, t), "def test_a():\n    assert True\n");
    }
    for (const [f, b] of Object.entries(committed || {})) writeFileSync(join(wt, f), b);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    for (const [f, b] of Object.entries(now || {})) writeFileSync(join(wt, f), b);
    if (more) more(wt);
    return runHasher(wt, "hash", tf).suspicious;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const decl = (runner_config) => ({ tests: TESTS, runner_config });
const INI = "[pytest]\ntestpaths = tests\nmarkers =\n    slow: slow tests\n";

test("8.10.5 F1: a runner config file whose changed keys and values match the declaration passes", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({ "pytest.ini": { testpaths: ["tests"], markers: ["slow: slow tests"] } })), []);
  // a string value is split as pytest splits it; markers is checked by key only
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({ "pytest.ini": { testpaths: "tests", markers: "x" } })), []);
  const pp = '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\naddopts = ["-q", "-ra"]\ntestpaths = ["tests"]\n';
  assert.deepEqual(frozen({}, { "pyproject.toml": pp }, decl({ "pyproject.toml": { addopts: "-q -ra", testpaths: ["tests"] } })), []);
  // the ini_options table form of the declaration
  assert.deepEqual(frozen({}, { "pyproject.toml": pp }, decl({ "pyproject.toml": { ini_options: { addopts: ["-q", "-ra"], testpaths: ["tests"] } } })), []);
});

test("8.10.5 F2: an undeclared key, a declared key the file does not change, and a value that differs are refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({ "pytest.ini": { testpaths: ["tests"] } })), ["runner config key not declared by the plan: markers (pytest.ini)"]);
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({ "pytest.ini": { testpaths: ["tests"], markers: ["x"], xfail_strict: "true" } })), ["runner config key declared by the plan is not changed: xfail_strict (pytest.ini)"]);
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({ "pytest.ini": { testpaths: ["tests", "more"], markers: ["x"] } })), ["runner config value differs from the plan: testpaths (pytest.ini)"]);
  // nothing declared for the file
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({})).sort(), ["runner config key not declared by the plan: markers (pytest.ini)", "runner config key not declared by the plan: testpaths (pytest.ini)"]);
  // a declared removal that the file does not make
  assert.deepEqual(frozen({ "pytest.ini": "[pytest]\nmarkers = a\n" }, { "pytest.ini": "[pytest]\nmarkers = b\n" }, decl({ "pytest.ini": { markers: null } })), ["runner config value differs from the plan: markers (pytest.ini)"]);
});

test("8.10.5 F3: a declared removal passes; the allowlist still refuses a declared key outside it", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.deepEqual(frozen({ "pytest.ini": "[pytest]\nmarkers = a\nminversion = 8.0\n" }, { "pytest.ini": "[pytest]\nminversion = 8.0\n" }, decl({ "pytest.ini": { markers: null } })), []);
  assert.deepEqual(frozen({}, { "pytest.ini": "[pytest]\npythonpath = .\n" }, decl({ "pytest.ini": { pythonpath: "." } })), ["runner config key outside the allowlist: pythonpath (pytest.ini)"]);
});

test("8.10.5 F4: a changed runner config that cannot be parsed is refused, declared or not", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const d of [{ "pytest.ini": { testpaths: ["tests"] } }, {}, null])
    assert.deepEqual(frozen({}, { "pytest.ini": "[pytest\ntestpaths = tests\n" }, decl(d)), ["runner config cannot be parsed: pytest.ini"], JSON.stringify(d));
});

test("8.10.5 F5: a ref with no runner_config field (null) refuses every changed key; a plain list keeps the 8.9.35 check", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.deepEqual(frozen({}, { "pytest.ini": "[pytest]\ntestpaths = tests\n" }, decl(null)), ["runner config key not declared by the plan: testpaths (pytest.ini)"]);
  assert.deepEqual(frozen({}, { "pytest.ini": "[pytest]\ntestpaths = tests\n" }, TESTS), []);
  // a dependency-only pyproject.toml edit changes no pytest key: nothing to declare
  const pp = (deps) => '[project]\nname = "x"\nversion = "0"\ndependencies = ' + deps + '\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n';
  assert.deepEqual(frozen({ "pyproject.toml": pp("[]") }, { "pyproject.toml": pp('["flask"]') }, decl(null)), []);
  assert.deepEqual(frozen({ "pyproject.toml": pp("[]") }, { "pyproject.toml": pp('["flask"]') }, decl({ "pyproject.toml": {} })), []);
});

test("8.10.5 F6: after the fleet commit (HEAD holds the declared config) the hasher finds nothing", { skip: !HAVE_PY && "no tomllib" }, () => {
  const more = (wt) => {
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "fleet commit");
  };
  assert.deepEqual(frozen({}, { "pytest.ini": INI }, decl({ "pytest.ini": { testpaths: ["tests"], markers: ["x"] } }), more), []);
  // before any writer ran: a declared file absent in HEAD and in the worktree
  assert.deepEqual(frozen({}, {}, decl({ "pytest.ini": { testpaths: ["tests"] } })), []);
});

test("8.10.5 F7: the hasher refuses a malformed test files argument", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const bad of [{ tests: "x" }, { tests: TESTS, runner_config: [] }]) assert.throws(() => frozen({}, {}, bad), /test files argument/);
});

// ---------------------------------------------------------------- one copy (S)

test("8.10.5 S1: the allowlist has one copy: runner_cfg.py runs hasher.py's shared block and pins its bytes", () => {
  const rc = readFileSync(RC_PY, "utf8");
  const hp = readFileSync(join(SCRIPTS_SRC, "hasher.py"), "utf8");
  assert.doesNotMatch(rc, /^(PYTEST_KEYS|LONG_OK) = |def (narrowing|short_ok|rc_flat)\(/m);
  assert.equal(hp.split("\n# RUNNER_CFG_SHARED_BEGIN\n").length, 2);
  assert.equal(hp.split("\n# RUNNER_CFG_SHARED_END\n").length, 2);
  const block = hp.split("\n# RUNNER_CFG_SHARED_BEGIN\n")[1].split("\n# RUNNER_CFG_SHARED_END\n")[0];
  for (const n of ["PYTEST_KEYS = ", "LONG_OK = ", "def short_ok(", "RC_FILES = ", "RC_DEFAULTS = ", "def rc_flat(", "def rc_section(", "def narrowing("]) assert.ok(block.includes(n), n);
  // the block reads no hasher global (the plan stage runs it alone)
  assert.doesNotMatch(block, /\bexplicit\b|\bGIT\b|\bwt\b|SUSPICIOUS/);
  if (!HAVE_PY) return;
  const r = spawnSync("python3", ["-I", RC_PY, JSON.stringify([null, [], []]), emptyRepo()], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).shared_sha256, programSha("hasher"));
  // run from stdin (no file beside it), it refuses
  const s = spawnSync("python3", ["-I", "-", "[null, [], []]"], { input: rc, encoding: "utf8" });
  assert.notEqual(s.status, 0);
  assert.match(s.stderr, /run from its file/);
});

test("8.10.5 S2: the planner role text: declare the keys, keep the greenfield pyproject.toml in test_files", () => {
  const sp = ROLE_TEXT["scope-and-plan"];
  assert.match(sp, /declare in `allowed_additions\.runner_config` every pytest key it adds, changes or removes/);
  assert.match(sp, /`null` declares a removal; `\{\}` declares a file whose pytest keys do not change/);
  assert.match(sp, /Never put it in `allowed_additions\.files` or a coder step; declare its pytest keys in `allowed_additions\.runner_config`/);
  assert.match(sp, /"runner_config": \{\}/);
});

// ---------------------------------------------------------------- the program's own findings (P6) and the build's shape check (P7)

const rcRun = (aa, planDiff, tests) => {
  const r = spawnSync("python3", ["-I", RC_PY, JSON.stringify([aa, planDiff, tests]), emptyRepo()], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // the closing hint (dont_care: its wording) follows every non-empty list but the non-object one
  const f = JSON.parse(r.stdout).findings;
  if (f.length) assert.match(f.pop(), /^declare in allowed_additions\.runner_config, /);
  return f;
};

test("8.10.5 P6: runner_cfg.py's findings, each text pinned", { skip: !HAVE_PY && "no python" }, () => {
  const T = [["tests/test_a.py"]];
  const r = spawnSync("python3", ["-I", RC_PY, JSON.stringify([{ runner_config: "x" }, [], T]), emptyRepo()], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(r.stdout).findings, ["allowed_additions.runner_config must be an object {<path>: {<pytest key>: <value>}}"]);
  assert.deepEqual(rcRun({ runner_config: { "src/app.toml": {} } }, [], T), ["allowed_additions.runner_config names src/app.toml, which is not a pytest runner config file (.pytest.ini, .pytest.toml, pyproject.toml, pytest.ini, pytest.toml, setup.cfg, tox.ini)"]);
  assert.deepEqual(rcRun({ runner_config: { "../pytest.ini": {} } }, [], T), ["allowed_additions.runner_config names ../pytest.ini, which is not a path inside the repo"]);
  assert.deepEqual(rcRun({ runner_config: { "pytest.ini": ["testpaths"] } }, [], T), ["allowed_additions.runner_config[pytest.ini] must be an object {<pytest key>: <value>} ({} for none)"]);
  assert.deepEqual(rcRun({ runner_config: { "pytest.ini": { addopts: "-q -p xdist" } } }, [], T), ["runner config key outside the allowlist: addopts -p (pytest.ini)", "runner config key outside the allowlist: addopts xdist (pytest.ini)"]);
  assert.deepEqual(rcRun({ runner_config: { "pytest.ini": { testpaths: ["other"] } } }, [], T), ["runner config narrows the tests: testpaths leaves out tests/test_a.py (pytest.ini)"]);
  // a declared removal of python_files is checked at pytest's default (and HEAD, empty here, must hold the key: R2)
  assert.deepEqual(rcRun({ runner_config: { "pytest.ini": { python_files: null } } }, [], [["tests/check_a.py"]]), ["runner config narrows the tests: python_files leaves out tests/check_a.py (pytest.ini)", "runner config key declared removed is not in HEAD: python_files (pytest.ini)"]);
  // a path must match a declared path exactly (a bare name: R3)
  assert.deepEqual(rcRun({ runner_config: { "sub/pytest.ini": {} } }, ["edit other/pytest.ini"], T), ["the plan names other/pytest.ini but allowed_additions.runner_config does not declare its pytest keys"]);
  // no runner config named: nothing to declare
  assert.deepEqual(rcRun({ files: ["src/app.py", "README.md"] }, ["add a flag to src/app.py"], T), []);
});

test("8.10.5 P7: a sealed runner_config that is not an object stops the build (gate contract)", async () => {
  const s = happy();
  const plan = await runOne(s, ARGS);
  const content = s.__store[plan.result.plan_ref.plan_commit];
  const o = JSON.parse(content);
  o.plan_facts.allowed_additions = Object.assign({}, o.plan_facts.allowed_additions, { runner_config: "x" });
  delete o.seal;
  o.seal = sha256(canon(o));
  const next = JSON.stringify(o) + (content.endsWith("\n") ? "\n" : "");
  s.__store[plan.result.plan_ref.plan_commit] = next;
  const tiny = Object.assign({}, plan.result.plan_ref, { ref_sha256: sha256(next) });
  const b = await runOne(s, { mode: "build", plan_ref: tiny, date: ARGS.date, project: "o/r" });
  assert.equal(b.result.status, "needs_human", b.result.reason);
  assert.equal(b.result.stop_gate, "contract");
  assert.equal(b.result.reason, "plan ref: allowed_additions.runner_config is not an object");
});

// ---------------------------------------------------------------- review of PR #164 (R)

const RC_DECL = { "pyproject.toml": { testpaths: ["tests"] } };
function declScenario(short) {
  const s = happy();
  const p = s["role:scope-and-plan"];
  p.criteria[0].test_files = ["tests/test_a.py", "pyproject.toml"];
  p.plan_diff = ["AC1's writer adds the first pyproject.toml with testpaths"];
  p.allowed_additions = { files: [], symbols: [], deps: [], settings: [], runner_config: RC_DECL };
  if (short) Object.assign(p, { est_diff_lines: 5, new_behaviour: false });
  return s;
}

test("8.10.5 R1 (review of #164 B1): each test writer gets the declaration of the runner config files in its test_files; the test judge gets the sealed one", async () => {
  // the writer stubs report no pyproject.toml, so these builds stop after the writers: only their prompts count here
  const out = await run(declScenario(false), ARGS);
  assert.ok(out.build, out.result.reason);
  const w1 = inputsOf(out.build.calls.find((c) => c.label === "role:fleet-test-writer:AC1:r1").prompt);
  assert.deepEqual(w1.runner_config, RC_DECL);
  const w2 = inputsOf(out.build.calls.find((c) => c.label === "role:fleet-test-writer:AC2:r1").prompt);
  assert.ok(!("runner_config" in w2), "AC2 owns no runner config file");
  const sp = await run(declScenario(true), ARGS);
  assert.ok(sp.build, sp.result.reason);
  assert.deepEqual(inputsOf(sp.build.calls.find((c) => c.label === "role:fleet-test-writer:short:r1").prompt).runner_config, RC_DECL);
  // a declared file in no criterion's test_files: no writer gets it; the test judge gets the sealed declaration
  const s3 = happy();
  s3["role:scope-and-plan"].allowed_additions = { files: [], symbols: [], deps: [], settings: [], runner_config: RC_DECL };
  const o3 = await run(s3, ARGS);
  assert.equal(o3.result.status, "ok", o3.result.reason);
  for (const c of o3.build.calls.filter((x) => /^role:fleet-test-writer:/.test(x.label))) assert.ok(!("runner_config" in inputsOf(c.prompt)), c.label);
  assert.deepEqual(inputsOf(o3.build.calls.find((c) => c.label === "role:fleet-test-judge:r1").prompt).allowed_additions.runner_config, RC_DECL);
});

test("8.10.5 R1: the writer and test-judge role text on the declared runner config", () => {
  assert.match(ROLE_TEXT["fleet-test-writer"], /`runner_config`[^\n]*write exactly these pytest keys with exactly these values, and no other pytest key[^\n]*`\{\}` means add or change no pytest key/);
  assert.match(ROLE_TEXT["fleet-test-judge"], /`allowed_additions\.runner_config`[^\n]*exactly the declared pytest keys and values[^\n]*finding/);
});

// a repo whose HEAD holds the given files; runner_cfg.py runs with it as the worktree
function rcRepo(files, aa, planDiff) {
  const wt = scratchRepo("fleet-8105-rc-");
  try {
    for (const [f, b] of Object.entries(files)) {
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      writeFileSync(join(wt, f), b);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base", "--allow-empty");
    const r = spawnSync("python3", ["-I", RC_PY, JSON.stringify([aa, planDiff, [["tests/test_a.py"]]]), wt], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const f = JSON.parse(r.stdout).findings;
    if (f.length) f.pop();
    return f;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

test("8.10.5 R2 (review of #164 S1): at plan time a declared key whose value is HEAD's, or a removal of a key HEAD lacks, is refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  const pp = '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\naddopts = "-q"\nmarkers = ["slow"]\n';
  const aa = (d) => ({ runner_config: { "pyproject.toml": d } });
  assert.deepEqual(rcRepo({ "pyproject.toml": pp }, aa({ addopts: "-q" }), ["bump flask in pyproject.toml"]), ["runner config key declared by the plan has HEAD's value: addopts (pyproject.toml); declare only the keys whose value differs from HEAD"]);
  assert.deepEqual(rcRepo({ "pyproject.toml": pp }, aa({ addopts: ["-q"] }), []), ["runner config key declared by the plan has HEAD's value: addopts (pyproject.toml); declare only the keys whose value differs from HEAD"]);
  assert.deepEqual(rcRepo({ "pyproject.toml": pp }, aa({ xfail_strict: null }), []), ["runner config key declared removed is not in HEAD: xfail_strict (pyproject.toml)"]);
  // a real change, a removal of a key HEAD has, and {} pass
  assert.deepEqual(rcRepo({ "pyproject.toml": pp }, aa({ addopts: "-q -ra", markers: null }), []), []);
  assert.deepEqual(rcRepo({ "pyproject.toml": pp }, aa({}), []), []);
  // no file at HEAD: every declared key is new
  assert.deepEqual(rcRepo({}, { runner_config: { "pytest.ini": { testpaths: "tests" } } }, []), []);
  assert.deepEqual(rcRepo({ "pytest.ini": "[pytest]\ntestpaths = tests\n" }, { runner_config: { "pytest.ini": { testpaths: "tests" } } }, []), ["runner config key declared by the plan has HEAD's value: testpaths (pytest.ini); declare only the keys whose value differs from HEAD"]);
});

test("8.10.5 R2: the plan surfaces step passes runner_cfg the plan worktree", async () => {
  const out = await runOne(happy(), ARGS);
  const c = out.calls.find((x) => x.label === "infra:surfaces:plan");
  assert.equal(argOf(c.prompt)[1], inputsOf(c.prompt).worktree);
  assert.equal(argOf(c.prompt).length, 2);
});

test("8.10.5 R3 (review of #164 N1): a bare runner config name counts as declared only by a declared path with no dir", { skip: !HAVE_PY && "no python" }, () => {
  assert.deepEqual(rcRun({ runner_config: { "sub/pytest.ini": {} } }, ["edit pytest.ini"], [["tests/test_a.py"]]), ["the plan names pytest.ini but allowed_additions.runner_config does not declare its pytest keys"]);
  assert.deepEqual(rcRun({ runner_config: { "pytest.ini": {} } }, ["edit pytest.ini"], [["tests/test_a.py"]]), []);
});

test("8.10.5 R4 (review of #164 N2): the freeze halt names the runner config declaration findings", () => {
  assert.match(SOURCE, /"suspicious paths or runner config findings at freeze \(':' or '#' in a name, runner config in a skipped cache dir, or runner config the allowlist refuses or the plan does not declare\): " \+/);
});
