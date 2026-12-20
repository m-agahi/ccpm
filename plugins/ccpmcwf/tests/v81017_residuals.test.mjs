// ccpmcwf 8.10.17 (yaadgaar #191): residuals after 8.10.6.
// #191.8: changed_defs KEYWORD_DEF read a Kotlin `enum class E` as the name `class` (`enum` was the
// definition keyword), and `fun interface I` as `interface`; a declaration with a Kotlin class
// modifier KEYWORD_DEF does not list (`data class`, `sealed class`, `value class`, ...) had no name.
// `class` and `interface` are over every grep budget, so an edit there was a false stop. Kotlin
// (.kt, .kts) now reads class-like declarations with the Kotlin modifiers first (KT_DEF).
// These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync, runHasher, ARGS, PB, H, HASHES, HASHES_FLAT, CSHA, NONCE, BUILD_SCRATCH, happy, run, runOne, call, inputsOf, stateJsonOf, uvLockArgsOf, uvLockOutArgs } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-81017-");
  try {
    writeFileSync(join(wt, path), before);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD").trim();
    writeFileSync(join(wt, path), after);
    sh(wt, "git", "add", "-A");
    const tree = sh(wt, "git", "write-tree").trim();
    const r = spawnSync("python3", ["-I", PROG, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    return { defs: o.defs.map((d) => d.name + "@" + d.at).sort(), unattributed: o.unattributed, unproven: o.unproven };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

// each Kotlin class-like header, with the name the callers gate must grep
const KT_HEADS = [
  ["enum class E", "E"],
  ["data class E(val x: Int)", "E"],
  ["sealed class E", "E"],
  ["inner class E", "E"],
  ["value class E(val x: Int)", "E"],
  ["annotation class E", "E"],
  ["sealed interface E", "E"],
  ["fun interface E", "E"],
  ["data object E", "E"],
  ["companion object E", "E"],
  ["expect class E", "E"],
  ["actual class E", "E"],
  ["private enum class E", "E"],
  ["internal data class E(val x: Int)", "E"],
  ["@JvmInline value class E(val x: Int)", "E"],
  ["public sealed class E", "E"],
];

for (const [head, name] of KT_HEADS) {
  test("8.10.17 (#191.8): Kotlin `" + head + "`: an edit in its body names " + name + ", never a keyword", { skip: !HAVE_PY }, () => {
    const pre = "package p\n\n";
    const before = pre + "class Outer {\n    " + head + " {\n        val a = 1\n    }\n}\n";
    const after = pre + "class Outer {\n    " + head + " {\n        val a = 2\n    }\n}\n";
    const o = defsOf("A.kt", before, after);
    assert.deepEqual(o.unproven, []);
    assert.ok(o.defs.includes(name + "@A.kt:4"), JSON.stringify(o));
    // a head KEYWORD_DEF reads (`enum class`, `fun interface`) names E in place of the keyword; any other
    // head is named in addition, and the owner walk still names Outer (ADR-0645)
    if (!/\b(?:enum class|fun interface)\b/.test(head)) assert.ok(o.defs.includes("Outer@A.kt:3"), JSON.stringify(o));
    for (const kw of ["class", "interface", "object", "enum", "data", "sealed", "value", "fun"])
      assert.ok(!o.defs.some((d) => d.startsWith(kw + "@")), JSON.stringify(o));
  });
}

test("8.10.17 (#191.8): a .kts file reads Kotlin heads too", { skip: !HAVE_PY }, () => {
  const o = defsOf("b.kts", "enum class E {\n    A,\n    B\n}\n", "enum class E {\n    A,\n    C\n}\n");
  assert.deepEqual(o.unproven, []);
  assert.ok(o.defs.includes("E@b.kts:1"), JSON.stringify(o));
  assert.ok(!o.defs.some((d) => d.startsWith("class@")), JSON.stringify(o));
});

test("8.10.17 (#191.8): the Kotlin reading stays in Kotlin: Rust and Swift `enum Foo` still name Foo", { skip: !HAVE_PY }, () => {
  const rs = defsOf("a.rs", "enum Foo {\n    A,\n    B,\n}\n", "enum Foo {\n    A,\n    C,\n}\n");
  assert.ok(rs.defs.includes("Foo@a.rs:1"), JSON.stringify(rs));
  const sw = defsOf("a.swift", "enum Foo {\n    case a\n    case b\n}\n", "enum Foo {\n    case a\n    case c\n}\n");
  assert.ok(sw.defs.includes("Foo@a.swift:1"), JSON.stringify(sw));
});

// #191.3: the ini `markers` false stop. runner_cfg.py's HEAD-equality check compared every key through
// rc_value (a string shlex-split), while the freeze (hasher rc_declared) compares every key outside
// VALUE_KEYS raw. A format-only change of markers (`markers = slow` to a multi-line value, TOML "a b" to
// ["a", "b"]) is a change the freeze requires the plan to declare, and the plan stage refused that
// declaration as HEAD's value: the plan could not be built. Both now compare through one shared rule
// (rc_same): VALUE_KEYS as pytest splits them, every other key raw. The freeze is unchanged.
const RC_PY = join(SCRIPTS_SRC, "runner_cfg.py");
function planFindings(files, aa) {
  const wt = scratchRepo("fleet-81017-rc-");
  try {
    for (const [f, b] of Object.entries(files)) writeFileSync(join(wt, f), b);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base", "--allow-empty");
    const r = spawnSync("python3", ["-I", RC_PY, JSON.stringify([aa, [], [["tests/test_a.py"]]]), wt], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const f = JSON.parse(r.stdout).findings;
    if (f.length) f.pop();
    return f;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
function freezeFindings(committed, now, rc) {
  const wt = scratchRepo("fleet-81017-fz-");
  try {
    mkdirSync(join(wt, "tests"), { recursive: true });
    writeFileSync(join(wt, "tests/test_a.py"), "def test_a():\n    assert True\n");
    for (const [f, b] of Object.entries(committed)) writeFileSync(join(wt, f), b);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    for (const [f, b] of Object.entries(now)) writeFileSync(join(wt, f), b);
    return runHasher(wt, "hash", { tests: ["tests/test_a.py"], runner_config: rc }).suspicious;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const PP = (body) => '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\n' + body;
const MARKER_CASES = [
  // [file, HEAD bytes, new bytes, declaration]
  ["pytest.ini", "[pytest]\nmarkers = slow\n", "[pytest]\nmarkers =\n    slow\n", { markers: ["slow"] }],
  ["pytest.ini", "[pytest]\nmarkers = slow\n", "[pytest]\nmarkers =\n    slow\n", { markers: "slow" + "\n" }],
  ["pyproject.toml", PP('markers = "a b"\n'), PP('markers = ["a", "b"]\n'), { markers: ["a", "b"] }],
];

test("8.10.17 (#191.3): a format-only markers change the freeze requires is declarable at the plan stage, and the freeze takes it", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const [f, head, now, d] of MARKER_CASES) {
    const note = f + " " + JSON.stringify(d);
    assert.deepEqual(planFindings({ [f]: head }, { runner_config: { [f]: d } }), [], note);
    assert.deepEqual(freezeFindings({ [f]: head }, { [f]: now }, { [f]: d }), [], note);
    // the freeze still requires the declaration (unchanged, fail closed)
    assert.deepEqual(freezeFindings({ [f]: head }, { [f]: now }, { [f]: {} }), ["runner config key not declared by the plan: markers (" + f + ")"], note);
  }
});

test("8.10.17 (#191.3): the plan stage still refuses a declaration equal to HEAD's raw value, and an args-typed one equal after rc_value", { skip: !HAVE_PY && "no tomllib" }, () => {
  const head = PP('addopts = "-q"\nmarkers = ["slow"]\nxfail_strict = true\n');
  const refused = (k) => ["runner config key declared by the plan has HEAD's value: " + k + " (pyproject.toml); declare only the keys whose value differs from HEAD"];
  assert.deepEqual(planFindings({ "pyproject.toml": head }, { runner_config: { "pyproject.toml": { markers: ["slow"] } } }), refused("markers"));
  assert.deepEqual(planFindings({ "pyproject.toml": head }, { runner_config: { "pyproject.toml": { xfail_strict: true } } }), refused("xfail_strict"));
  assert.deepEqual(planFindings({ "pyproject.toml": head }, { runner_config: { "pyproject.toml": { addopts: ["-q"] } } }), refused("addopts"));
  // an ini file: the same raw string is HEAD's value
  assert.deepEqual(planFindings({ "pytest.ini": "[pytest]\nmarkers = slow\n" }, { runner_config: { "pytest.ini": { markers: "slow" } } }), [
    "runner config key declared by the plan has HEAD's value: markers (pytest.ini); declare only the keys whose value differs from HEAD",
  ]);
});

// ---------------------------------------------------------------- #191.7 and #191.6: the gate uv cache warm
// #191.7: the warm ran the test_cmd as written (`uv run ...`, no --frozen or --locked). A pyproject.toml the coder
// changed and did not re-lock (a dirty frozen resume) made uv rewrite uv.lock; the run stopped at fingerprint with
// "the uv cache warm changed the worktree". Now the warm step first runs `uv lock --check` (uv 0.13: exit 0 the
// lock is current, even offline on a cold cache; 1 the lock is stale or missing; 2 any other error) with the same
// env, and runs the warm with `--locked` (which refuses a stale lock and writes nothing) unless it exits 1 (any
// other check error still warms, as before; --locked alone keeps the lock). The
// step relays the check's exit code (lock_check_exit, an integer): 1 stops the run (gate gates) with a clear
// reason before the coder. Any other code, or no result: no verdict, as before (the gates keep their own
// not_run). A test_cmd with --frozen or --no-sync cannot rewrite the lock: its warm is unchanged and has no check.
// 8.10.32 (#206): the check runs in the shipped program uv_lock_check.py; its digest-checked exit_code (the slot
// lock_check) replaces the relayed lock_check_exit (tests/v81031_uv_lock_check.test.mjs).
// #191.6: the shipFix resume (a run-state resume whose review or CI sends the coder back; the only run-state resume
// that re-enters the gates) met a cold gate cache: it warms too, before the coder. Its worktree state is hashed
// just before the warm (hasher:uv-warm-pre), and the hasher after the warm must see that state (sameState), else
// the run stops at fingerprint. The resume's own frozen state (last) is not replaced.
const UVCMD = { command: "uv run --extra test pytest -q <paths>", paths_placeholder: "<paths>", env: { TZ: "UTC" }, tools: ["uv"] };
const freezeRefOf = (planRef) => planRef.plan_ref.replace(/\/plan$/, "/freeze");
async function frozenResume(tc, over) {
  const s = happy({ script: { "role:fleet-coder:r1": { status: "needs_human", reason: "coder stuck" } } });
  if (tc) s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { test_cmd: tc });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  const planRef = out.planResult.plan_ref;
  s["role:fleet-coder:r1"] = happy()["role:fleet-coder:r1"];
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + freezeRefOf(planRef)] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: h };
  s["hasher:uv-warm"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  s["infra:uv-warm"] = warm(0);
  Object.assign(s, over || {});
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: planRef, freeze_digest: out.result.freeze_digest });
  delete b.input;
  return runOne(s, b);
}
const at = (r, l) => r.labels.indexOf(l);
// 8.10.32 (#206): a warm relay with the lock check program's exit_code (the harness stamps program and digest)
const warm = (code) => (p) => ({ status: "ok", reason: "exit 0", lock_check: { exit_code: code, args: uvLockOutArgs(p) } });

test("8.10.17 (#191.7): the warm checks the lock first (uv lock --check, same env) and warms with --locked", async () => {
  const r = await frozenResume(UVCMD);
  assert.equal(r.result.status, "ok", r.result.reason);
  const i = inputsOf(call(r, "infra:uv-warm").prompt);
  const dir = BUILD_SCRATCH + "/build/" + NONCE + "/uvwarm";
  const env = "env UV_PROJECT_ENVIRONMENT='" + dir + "/uv-venv' UV_CACHE_DIR='" + BUILD_SCRATCH + "/uv-cache/" + NONCE + "/gate' ";
  const head = "cd '" + i.main_worktree + "' && env TZ='UTC' " + i.test_env_prefix + env;
  // 8.10.32 (#206): the check is uv_lock_check.py on the worktree, with the same env as a JSON object
  const p = call(r, "infra:uv-warm").prompt;
  const a = uvLockArgsOf(p);
  assert.equal(a[0], i.main_worktree);
  assert.deepEqual(JSON.parse(a[1]), Object.assign({ TZ: "UTC" }, i.test_env));
  assert.ok(head.endsWith(env), head);
  assert.ok(i.command.startsWith(head + "uv run --locked --extra test pytest -q '"), i.command);
  assert.ok(p.indexOf("uv_lock_check.py") >= 0 && p.indexOf("uv_lock_check.py") < p.indexOf("\n" + i.command + "\n"), p);
  assert.match(p, /2\. Only when its exit_code is 0: /);
});

test("8.10.17 (#191.7, review of #174): a test_cmd with two spaces between uv and run gets --locked as its own token", async () => {
  const r = await frozenResume(Object.assign({}, UVCMD, { command: "uv  run --extra test pytest -q <paths>" }));
  assert.equal(r.result.status, "ok", r.result.reason);
  const i = inputsOf(call(r, "infra:uv-warm").prompt);
  assert.ok(/ uv {2}run --locked --extra test pytest -q '/.test(i.command), i.command);
  assert.ok(!/--locked\S/.test(i.command), i.command);
  assert.equal(uvLockArgsOf(call(r, "infra:uv-warm").prompt)[0], i.main_worktree);
});

test("8.10.17 (#191.7): a stale or missing uv.lock (uv lock --check exit 1) stops before the coder, with no rewrite", async () => {
  const r = await frozenResume(UVCMD, { "infra:uv-warm": warm(1) });
  assert.equal(r.result.status, "needs_human");
  assert.equal(r.result.stop_gate, "gates");
  assert.equal(r.result.stop_class, "safety");
  assert.match(r.result.reason, /uv\.lock is stale or missing/);
  assert.ok(at(r, "hasher:uv-warm") > at(r, "infra:uv-warm"), r.labels.join(", "));
  assert.ok(!r.labels.includes("role:fleet-coder:r1"), r.labels.join(", "));
});

test("8.10.17 (#191.7): any other check exit code, or no result, is no verdict: the gates run", async () => {
  for (const w of [warm(2), (p) => ({ status: "failed", reason: "did not start", lock_check: null }), null]) {
    const r = await frozenResume(UVCMD, { "infra:uv-warm": w });
    assert.equal(r.result.status, "ok", JSON.stringify(w) + " " + r.result.reason);
    assert.ok(at(r, "infra:gates:r1") > at(r, "infra:uv-warm"), r.labels.join(", "));
  }
});

test("8.10.17 (#191.7): a test_cmd with --frozen or --no-sync cannot rewrite the lock: no check, the command as planned", async () => {
  for (const f of ["--frozen", "--no-sync"]) {
    const r = await frozenResume(Object.assign({}, UVCMD, { command: "uv run " + f + " --extra test pytest -q <paths>" }), { "infra:uv-warm": { status: "ok", reason: "exit 0" } });
    assert.equal(r.result.status, "ok", r.result.reason);
    const i = inputsOf(call(r, "infra:uv-warm").prompt);
    assert.ok(!call(r, "infra:uv-warm").prompt.includes("uv_lock_check.py"));
    assert.ok(i.command.includes(" uv run " + f + " --extra test pytest -q '") && !i.command.includes("--locked"), i.command);
  }
});

// the shipFix resume: a build that stops after the PR opened, then a re-run whose review asks for changes
function recording(s, states) {
  for (const label of ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1", "infra:state:reviewed:v1", "infra:state:written_back"])
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      states[st.last_gate] = st;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    };
  return s;
}
const FINDING = { id: "R1", severity: "blocking", category: "fail_open", file: "src/x.py", line: 3, summary: "empty input passes", evidence: "ran x" };
async function shipFixRun(tc, over) {
  const states = {};
  const s = recording(happy(), states);
  if (tc) s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { test_cmd: tc });
  s["role:pr-review:v1"] = { status: "needs_human", reason: "cannot read PR" };
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  const first = await runOne(s, bargs);
  assert.equal(first.result.status, "needs_human", first.result.reason);
  const st = states.pr_open;
  s["role:pr-review:v1"] = { status: "ok", reason: "x", verdict: "changes_requested", findings: [FINDING], touches_gate: false, checked: [] };
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git["fleetref:refs/fleet/y42/freeze"] = "T1";
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: h };
  s["infra:push"] = (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha });
  const fp = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree } };
  Object.assign(s, {
    "hasher:uv-warm-pre": fp,
    "hasher:uv-warm": fp,
    "infra:uv-warm": warm(0),
    "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
    "hasher:post-coder:r2": { status: "ok", fingerprint: { head: CSHA(1), tree: "K2" }, hashes: HASHES },
    "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: CSHA(1), tree: "K2" } },
    "role:fleet-pr-opener:p2": { status: "ok", reason: "updated", pr_url: "https://github.com/o/r/pull/7", pr_number: 7, created: false, template_used: null, gates_not_run_stated: true },
    "infra:review-paths:v2": { status: "ok", reason: "listed", changed_paths: ["src/x.py"] },
    "hasher:pre-review:v2": { status: "ok", fingerprint: { head: CSHA(2), tree: "K2" } },
    "role:pr-review:v2": { status: "ok", reason: "clean", verdict: "approve", findings: [], touches_gate: false, checked: [] },
    "hasher:fp-post:pr-review:v2": { status: "ok", fingerprint: { head: CSHA(2), tree: "K2" } },
    "infra:review-cleanup:v2": { status: "ok", reason: "clean" },
  }, over || {});
  return { out: await runOne(s, bargs), st };
}

test("8.10.17 (#191.6): the shipFix resume with a uv test_cmd warms the gate cache before the coder and the gates", async () => {
  const { out } = await shipFixRun(UVCMD);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.resumed_at, "review");
  const seq = ["hasher:uv-warm-pre", "infra:build-reset:uv-warm", "infra:uv-warm", "hasher:uv-warm", "role:fleet-coder:r2", "infra:gates:r2"];
  for (let k = 0; k < seq.length; k++) assert.ok(at(out, seq[k]) >= 0 && (k === 0 || at(out, seq[k - 1]) < at(out, seq[k])), seq[k] + ": " + out.labels.join(", "));
  assert.equal(out.labels.filter((l) => l === "infra:uv-warm").length, 1);
  assert.ok(inputsOf(call(out, "infra:uv-warm").prompt).command.includes(" uv run --locked --extra test pytest -q '"));
});

test("8.10.17 (#191.6): the shipFix warm that changed the worktree stops at fingerprint before the coder", async () => {
  const { out, st } = await shipFixRun(UVCMD, { "hasher:uv-warm": { status: "ok", fingerprint: { head: "x", tree: "K9" } } });
  void st;
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "fingerprint");
  assert.match(out.result.reason, /uv cache warm changed the worktree/);
  assert.ok(!out.labels.includes("role:fleet-coder:r2"), out.labels.join(", "));
});

test("8.10.17 (#191.6): the shipFix resume with a test_cmd that is not uv runs no warm step", async () => {
  const { out } = await shipFixRun(null);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.some((l) => /uv-warm/.test(l)), out.labels.join(", "));
});

// real uv (skips with no uv): the engine's lock check and --locked warm on a stale lock exit 1 and write nothing;
// on the current lock the check exits 0. A project with no dependencies: no network needed
const UV = spawnSync("sh", ["-c", "command -v uv"], { encoding: "utf8" }).stdout.trim();
test("8.10.17 (#191.7, real uv): the engine's check exits 1 on a stale lock, 0 on a current one; --locked never rewrites uv.lock", { skip: !UV || !HAVE_PY ? "no uv or python3" : false, timeout: 300000 }, async () => {
  const r0 = await frozenResume(Object.assign({}, UVCMD, { command: "uv run pytest -q <paths>" }));
  const i = inputsOf(call(r0, "infra:uv-warm").prompt);
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-81017-uv-")));
  try {
    const wt = join(d, "wt");
    mkdirSync(wt);
    const py = spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
    const proj = (v) => '[project]\nname = "demo"\nversion = "' + v + '"\nrequires-python = ">=3.8"\ndependencies = []\n';
    writeFileSync(join(wt, "pyproject.toml"), proj("0.1.0"));
    const env = { PATH: process.env.PATH, HOME: d, UV_NO_CONFIG: "1", UV_PYTHON: py, UV_PYTHON_DOWNLOADS: "never", UV_OFFLINE: "1" };
    const lk = spawnSync(UV, ["lock"], { cwd: wt, encoding: "utf8", env: Object.assign({ UV_CACHE_DIR: join(d, "c0") }, env) });
    assert.equal(lk.status, 0, lk.stderr);
    const map = (x) => x.split(i.main_worktree).join(wt).split(BUILD_SCRATCH).join(join(d, "scratch"));
    const sh0 = (x) => spawnSync("sh", ["-c", map(x)], { encoding: "utf8", env });
    // 8.10.32 (#206): the check is the shipped program on the prompt's args (mapped to the scratch dirs)
    const la = uvLockArgsOf(call(r0, "infra:uv-warm").prompt).map(map);
    const check = () => {
      const x = spawnSync(py, ["-I", join(SCRIPTS_SRC, "uv_lock_check.py")].concat(la), { encoding: "utf8", env });
      assert.equal(x.status, 0, x.stderr);
      return { status: JSON.parse(x.stdout).exit_code };
    };
    assert.equal(check().status, 0, "current lock");
    const before = readFileSync(join(wt, "uv.lock"), "utf8");
    writeFileSync(join(wt, "pyproject.toml"), proj("0.2.0"));
    const c = check();
    assert.equal(c.status, 1);
    // the warm command itself (the paths dropped), as --locked runs it on that stale lock
    let cmd = i.command;
    for (const f of inputsOf(call(r0, "role:fleet-coder:r1").prompt).frozen_tests) cmd = cmd.split(" '" + f + "'").join("");
    const w = sh0(cmd.replace(/ pytest -q$/, " python -c pass"));
    assert.notEqual(w.status, 0, w.stdout + w.stderr);
    assert.match(w.stderr, /needs to be updated, but `--locked` was provided/);
    assert.equal(readFileSync(join(wt, "uv.lock"), "utf8"), before);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
