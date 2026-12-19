// ccpmcwf 8.10.7 (yaadgaar #190 residual 1, option b): a frozen resume runs no test judge, so the gate uv cache
// (fresh per run nonce) was cold when the sandboxed gates ran. The 8.10.3 prefill (`uv sync --frozen
// --no-install-project --no-build` from the base lock) fills the locked wheels only; a packaged project (a
// [build-system], e.g. hatchling) is installed editable by the sandboxed `uv run`, which needs the build backend
// wheel, and the sandbox has no network: not_run "baseline red ... (exit 2, 2): the environment".
// The engine now warms the gate cache the way the test judge does on a full run: before the coder of a frozen
// resume with a `uv ...` test_cmd, after a reset of its own build dir, one judge-type step runs the test_cmd once,
// with network, in the worktree, with the test judge's env (roleEnv: the gate UV_CACHE_DIR, its own
// UV_PROJECT_ENVIRONMENT). Its exit code is no verdict and a failed warm stops nothing (the gates' not_run stands);
// a hasher after it must see the state before it, else the run stops at fingerprint (as a judge that mutated the
// worktree).
// - W1: a frozen resume with a uv test_cmd: reset, warm and hasher steps before the coder and the gates; the warm
//   command is the test judge's (gate cache, its own venv, the frozen test files for <paths>), run in the worktree.
// - W2: a full run (the test judge warms the cache): no warm step.
// - W3: a frozen resume with a test_cmd that is not uv: no warm step.
// - W4: a warm that fails or gives no result stops nothing; the gates run.
// - W5: a warm that changed the worktree stops at fingerprint before the coder.
// - W6 (real uv, real sandbox; skips with no uv, no bwrap or no PyPI): a hatchling project, an empty gate cache:
//   mutants.py gives not_run; after the warm command the engine emits (run for real), cover_diff.py and then
//   mutants.py on the same cache give ran.
//
// dont_care: the wording of the warm prompt and gate lines beyond the command and the labels.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARGS, PB, HASHES_FLAT, H, NONCE, BUILD_SCRATCH, HERE, HAVE_PY, happy, run, runOne, call, inputsOf, spawnSync } from "./harness.mjs";

const UVCMD = { command: "uv run --extra test pytest -q <paths>", paths_placeholder: "<paths>", env: { TZ: "UTC" }, tools: ["uv"] };
const freezeRefOf = (planRef) => planRef.plan_ref.replace(/\/plan$/, "/freeze");
function buildArgsOf(planRef, over) {
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: planRef }, over || {});
  delete b.input;
  return b;
}
function frozenState(planRef, tree) {
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + freezeRefOf(planRef)] = "T1";
  return { status: "ok", fingerprint: { head: PB, tree }, hashes: h };
}
// a coder stop after the freeze, then a frozen resume (tc: the planned test_cmd)
async function frozenResume(tc, over) {
  const s = happy({ script: { "role:fleet-coder:r1": { status: "needs_human", reason: "coder stuck" } } });
  if (tc) s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { test_cmd: tc });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  const planRef = out.planResult.plan_ref;
  s["role:fleet-coder:r1"] = happy()["role:fleet-coder:r1"];
  s["hasher:resume-frozen"] = frozenState(planRef, "K1");
  s["hasher:uv-warm"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  Object.assign(s, over || {});
  return runOne(s, buildArgsOf(planRef, { freeze_digest: out.result.freeze_digest }));
}
const at = (r, l) => r.labels.indexOf(l);

test("8.10.7 #190 W1: a frozen resume with a uv test_cmd warms the gate uv cache with the test judge's command before the coder and the gates", async () => {
  const r = await frozenResume(UVCMD);
  assert.equal(r.result.status, "ok", r.result.reason);
  assert.equal(r.result.resumed_at, "frozen");
  for (const l of ["infra:build-reset:uv-warm", "infra:uv-warm", "hasher:uv-warm"]) assert.ok(at(r, l) >= 0, l + " in " + r.labels.join(", "));
  assert.ok(at(r, "infra:build-reset:uv-warm") < at(r, "infra:uv-warm") && at(r, "infra:uv-warm") < at(r, "hasher:uv-warm"), r.labels.join(", "));
  assert.ok(at(r, "hasher:uv-warm") < at(r, "role:fleet-coder:r1") && at(r, "hasher:uv-warm") < at(r, "infra:gates:r1"), r.labels.join(", "));
  assert.equal(r.labels.filter((l) => l === "infra:uv-warm").length, 1);
  const c = call(r, "infra:uv-warm");
  assert.equal(c.opts.agentType, "ccpmcwf:judge");
  const i = inputsOf(c.prompt);
  const dir = BUILD_SCRATCH + "/build/" + NONCE + "/uvwarm";
  // the test judge's env: the gate cache (the gates' cache), its own venv
  assert.equal(i.test_env.UV_CACHE_DIR, BUILD_SCRATCH + "/uv-cache/" + NONCE + "/gate");
  assert.equal(i.test_env.UV_PROJECT_ENVIRONMENT, dir + "/uv-venv");
  const frozen = inputsOf(call(r, "role:fleet-coder:r1").prompt).frozen_tests;
  assert.ok(frozen.length > 0);
  const want =
    "cd " + "'" + i.main_worktree + "'" + " && env TZ='UTC' " + i.test_env_prefix +
    "env UV_PROJECT_ENVIRONMENT='" + dir + "/uv-venv' UV_CACHE_DIR='" + BUILD_SCRATCH + "/uv-cache/" + NONCE + "/gate' uv run --locked --extra test pytest -q " +
    frozen.map((f) => "'" + f + "'").join(" ");
  // 8.10.17 (#191.7): the warm respects the lock (--locked), after a `uv lock --check`
  assert.equal(i.command, want);
  assert.ok(c.prompt.includes("\n" + want + "\n"), c.prompt);
  // the reset empties that build dir (the reset's own PATH check too)
  assert.deepEqual(inputsOf(call(r, "infra:build-reset:uv-warm").prompt).args.slice(3), ["uvwarm"]);
  assert.ok(r.logs.some((l) => /uv cache warm/.test(l)), r.logs.join("\n"));
});

test("8.10.7 #190 W2: a full run with a uv test_cmd runs no warm step (the test judge warms the cache)", async () => {
  const s = happy();
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { test_cmd: UVCMD });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.some((l) => /uv-warm/.test(l)), out.labels.join(", "));
});

test("8.10.7 #190 W3: a frozen resume with a test_cmd that is not uv runs no warm step", async () => {
  const r = await frozenResume(null);
  assert.equal(r.result.status, "ok", r.result.reason);
  assert.ok(!r.labels.some((l) => /uv-warm/.test(l)), r.labels.join(", "));
});

test("8.10.7 #190 W4: a warm that fails or gives no result stops nothing; the gates run", async () => {
  for (const w of [{ status: "failed", reason: "uv: network unreachable" }, null]) {
    const r = await frozenResume(UVCMD, { "infra:uv-warm": w });
    assert.equal(r.result.status, "ok", r.result.reason);
    assert.ok(at(r, "infra:gates:r1") > at(r, "infra:uv-warm"), r.labels.join(", "));
    assert.ok(r.logs.some((l) => /uv cache warm/.test(l) && /no verdict/.test(l)), r.logs.join("\n"));
  }
});

test("8.10.7 #190 W5: a warm that changed the worktree stops at fingerprint before the coder", async () => {
  const r = await frozenResume(UVCMD, { "hasher:uv-warm": { status: "ok", fingerprint: { head: PB, tree: "K9" } } });
  assert.equal(r.result.status, "needs_human");
  assert.equal(r.result.stop_gate, "fingerprint");
  assert.match(r.result.reason, /uv cache warm changed the worktree/);
  assert.ok(!r.labels.includes("role:fleet-coder:r1"), r.labels.join(", "));
});

// ---------------------------------------------------------------- W6: real uv in the real sandbox

const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const UV = which("uv");
const BWRAP = which("bwrap");
const GIT = which("git");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const NO_REAL = (() => {
  if (!HAVE_PY) return "no python3";
  if (!UV) return "uv is not on PATH: the real-uv warm test skips";
  if (!BWRAP) return "bwrap is not on PATH (CI has none): the real-uv warm test skips";
  const d = mkdtempSync(join(tmpdir(), "fleet-8107r-chk-"));
  const r = spawnSync(BWRAP, ["--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--overlay-src", d, "--tmp-overlay", d, "--", PY, "-I", "-S", "-c", ""], { encoding: "utf8" });
  rmSync(d, { recursive: true, force: true });
  return r.status === 0 ? false : "bwrap cannot make the sandbox here: " + (r.stderr || "").trim();
})();
if (NO_REAL) console.log("8.10.7 #190 W6 SKIPPED: " + NO_REAL);
function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

test("8.10.7 #190 W6 (real uv): a hatchling project on an empty gate cache: not_run cold; ran after the engine's warm command", { skip: NO_REAL, timeout: 900000 }, async (t) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8107r-")));
  try {
    const wt = join(d, "main");
    mkdirSync(join(wt, "pkg"), { recursive: true });
    mkdirSync(join(wt, "tests"));
    const ver = spawnSync(PY, ["-I", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8" }).stdout.trim();
    // a packaged project: a hatchling build system (uv run installs the project editable, which needs the backend)
    writeFileSync(
      join(wt, "pyproject.toml"),
      '[project]\nname = "demo"\nversion = "0.1.0"\nrequires-python = ">=' + ver + '"\n\n[project.optional-dependencies]\ntest = ["pytest", "coverage"]\n\n' +
        '[build-system]\nrequires = ["hatchling"]\nbuild-backend = "hatchling.build"\n\n[tool.hatch.build.targets.wheel]\npackages = ["pkg"]\n',
    );
    writeFileSync(join(wt, "pkg", "__init__.py"), "");
    writeFileSync(join(wt, "conftest.py"), "");
    writeFileSync(join(wt, "pkg", "mod.py"), "def f(x):\n    return x\n");
    writeFileSync(join(wt, "tests", "test_mod.py"), "from pkg import mod\n\n\ndef test_f():\n    assert mod.f(1) == 1\n");
    const lk = spawnSync(UV, ["lock", "--python", PY], { cwd: wt, encoding: "utf8", env: { PATH: process.env.PATH, HOME: d, UV_CACHE_DIR: join(d, "lock-cache"), UV_NO_CONFIG: "1", UV_PYTHON_DOWNLOADS: "never" } });
    if (lk.status !== 0) {
      t.skip("uv lock failed (no PyPI access?): " + (lk.stderr || "").trim().slice(-200));
      return;
    }
    rmSync(join(d, "lock-cache"), { recursive: true, force: true });
    g(wt, "init", "-q", "-b", "master");
    g(wt, "add", "-A");
    g(wt, "commit", "-qm", "base");
    const base = g(wt, "rev-parse", "HEAD");
    writeFileSync(join(wt, "pkg", "mod.py"), "def f(x):\n    return x\n\n\ndef g(x):\n    return x < 1\n");
    writeFileSync(join(wt, "tests", "test_mod.py"), "from pkg import mod\n\n\ndef test_f():\n    assert mod.f(1) == 1\n\n\ndef test_g():\n    assert mod.g(0)\n");
    const idx = join(d, "idx");
    const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
    spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
    spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
    const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
    rmSync(idx, { force: true });
    const scratch = join(d, "scratch");
    const cache = join(scratch, "uv-cache", NONCE, "gate");
    // the planned test_cmd (no UV_* var is allowed in its env); the agent env pins the interpreter for the warm and
    // the gates alike (on a host, both use the python uv finds first)
    const tc = UVCMD;
    const pin = { UV_PYTHON: PY, UV_PYTHON_DOWNLOADS: "never" };
    const genv = (k) => JSON.stringify(Object.assign({}, tc.env, pin, { UV_CACHE_DIR: cache, UV_PROJECT_ENVIRONMENT: join(scratch, "build", NONCE, k, "uv-venv") }));
    const home = join(d, "home");
    const tmpd = join(d, "tmp");
    mkdirSync(home);
    mkdirSync(tmpd);
    const prog = (n, args) => {
      const r = spawnSync(PY, ["-I", join(HERE, "..", "scripts", n + ".py")].concat(args), { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TMPDIR: tmpd } });
      assert.equal(r.status, 0, n + ": " + r.stderr);
      return JSON.parse(r.stdout);
    };
    const tests = JSON.stringify(["tests/test_mod.py"]);
    // cold (the 8.10.6 frozen resume): the base-lock prefill has no hatchling, the sandbox no network
    const cold = prog("mutants", [wt, base, tree, tc.command, genv("gates-r1"), tests]);
    console.log("REAL-UV COLD MUTANTS " + JSON.stringify({ status: cold.status, reason: cold.reason }));
    assert.equal(cold.status, "not_run", cold.reason);
    rmSync(join(scratch, "uv-cache"), { recursive: true, force: true });
    rmSync(join(scratch, "build"), { recursive: true, force: true });
    // the warm command exactly as the engine emits it on a frozen resume of this test_cmd, the harness paths
    // mapped to this fixture's (the worktree, the build scratch dir)
    const r0 = await frozenResume(tc);
    assert.equal(r0.result.status, "ok", r0.result.reason);
    const i = inputsOf(call(r0, "infra:uv-warm").prompt);
    const frozen = inputsOf(call(r0, "role:fleet-coder:r1").prompt).frozen_tests;
    let cmd = i.command.split(i.main_worktree).join(wt).split(BUILD_SCRATCH).join(scratch);
    for (const f of frozen) cmd = cmd.split("'" + f + "'").join("");
    cmd = cmd.trimEnd() + " 'tests/test_mod.py'";
    assert.ok(cmd.includes("UV_CACHE_DIR='" + cache + "'"), cmd);
    const w = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env: Object.assign({ PATH: process.env.PATH, HOME: home, TMPDIR: tmpd }, pin) });
    console.log("REAL-UV WARM exit " + w.status + ": " + (w.stdout + w.stderr).trim().slice(-200));
    assert.ok(existsSync(cache), "the warm filled the gate cache");
    assert.ok(!existsSync(join(wt, ".venv")), "the warm wrote no venv into the worktree");
    // the gate order of a code round: cover_diff first (its prefill), then mutants, on the one gate cache
    const cov = prog("cover_diff", [wt, base, tree, tc.command, genv("gates-r1"), tests]);
    console.log("REAL-UV WARM COVER " + JSON.stringify({ status: cov.status, reason: cov.reason }));
    assert.equal(cov.status, "ran", cov.reason);
    const mut = prog("mutants", [wt, base, tree, tc.command, genv("gates-r1"), tests]);
    console.log("REAL-UV WARM MUTANTS " + JSON.stringify({ status: mut.status, reason: mut.reason, killed: mut.killed }));
    assert.equal(mut.status, "ran", mut.reason);
    assert.ok(mut.killed >= 1, JSON.stringify(mut));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
