// ccpmcwf 8.10.3 (yaadgaar #186, option A): the mutation gate on a `uv run` test_cmd fills the gate uv cache
// before its baseline. The gate's UV_CACHE_DIR is fresh per run nonce and the sandbox has no network; on a
// frozen resume no gate-tier role ran before the gates, so mutants.py was the first user of a cold cache and its
// sandboxed baseline exited 2 ("Network is unreachable"): not_run "baseline red ... the environment".
//
// mutants.py now runs cover_diff.py's host prefill (one copy of the code: the marked UV_PREFILL block of
// cover_diff.py, read once, checked against the sha256 pin UV_PREFILL_SHA256 in mutants.py, then run): outside
// the sandbox, `uv sync --frozen --no-install-project --no-build --all-extras --all-groups --verbose --project
// <a copy of the plan BASE's pyproject.toml and uv.lock>`, uv from the clean agent PATH, a scrubbed env, the
// workspace-root check (ws_refusal) and the wipe of a refused or failed sync. A refused or failed sync, or a
// changed block: not_run before any test run.
// - P1: a `uv run` test_cmd: the sync runs first, then the sandboxed runs; status ran.
// - P2: the prefill env is scrubbed; the project dir holds the base pyproject.toml and uv.lock only.
// - P3: a workspace-root hijack or a failed sync: not_run, no test run, the gate cache and venv wiped.
// - P4: a uv planted on a worktree PATH entry never runs on the host.
// - P5: a missing precondition (no absolute gate uv dirs, no clean uv, no base uv.lock): no sync, nothing wiped;
//   the runs go on as in 8.10.1 (a warm cache still works), the reason noted.
// - P6: a red tree whose uv.lock or pyproject.toml differs from the base: not_run (the offline venv holds the
//   base lock only), never "tree red, base green"; with the same lock and pyproject the stop stays.
// - P7: the pin matches the block; a changed block: not_run, no sync.
// - P8: a test_cmd that is not `uv run`: no prefill (as 8.10.1).
// - P9 (real uv in the real sandbox; skips with no uv, no bwrap or no PyPI): an empty cache, a tiny uv project
//   with no build system: 8.10.1 gave not_run "baseline red ... (exit 2, 2)"; now ran.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const SCRIPTS = join(HERE, "..", "scripts");
const PROG = join(SCRIPTS, "mutants.py");
const COVER = join(SCRIPTS, "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const [CP, LS, MKDIR] = ["cp", "ls", "mkdir"].map(which);
const SYNC_RE = /^uv sync --frozen --no-install-project --no-build --all-extras --all-groups --verbose --project \S+$/;
const CMD = "uv run --extra test pytest -q <paths>";

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
const BASE_MOD = "def f(x):\n    return x\n";
const NEW_MOD = "def f(x):\n    return x\n\n\ndef g(x):\n    return x < 1\n";
const PYPROJECT = '[project]\nname = "demo"\nversion = "0.1.0"\n';
const LOCK = 'version = 1\nrequires-python = ">=3.11"\n\n[[package]]\nname = "demo"\nversion = "0.1.0"\nsource = { virtual = "." }\n';

// opts: {cmd, uv (default true: a clean uv stub on the agent PATH), syncExit, hijack (the sync logs another
// workspace root), syncLog (false: no workspace line), noUvEnv, env (more env_in vars), plant (a uv in <wt>/.plant
// first on the env_in PATH that logs "PLANTED"), judged ({path: text} in the judged tree only), red (the judged
// tree's runs exit 1: a RED file in the tree), scripts (a dir to run mutants.py from)}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8103m-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "pkg"), { recursive: true });
  mkdirSync(join(wt, "tests"));
  mkdirSync(bin);
  writeFileSync(join(wt, "pyproject.toml"), PYPROJECT);
  if (!opts.noBaseLock) writeFileSync(join(wt, "uv.lock"), LOCK);
  writeFileSync(join(wt, "pkg", "__init__.py"), "");
  writeFileSync(join(wt, "pkg", "mod.py"), BASE_MOD);
  writeFileSync(join(wt, "tests", "test_mod.py"), "def test_f():\n    pass\n");
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "pkg", "mod.py"), NEW_MOD);
  if (opts.red) writeFileSync(join(wt, "RED"), "");
  for (const [p, t] of Object.entries(opts.judged || {})) writeFileSync(join(wt, p), t);
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });
  const log = join(d, "calls.log");
  const syncenv = join(d, "sync.env");
  const synced = join(d, "synced.lock");
  const plantEnv = {};
  if (opts.plant) {
    const pd = join(wt, ".plant");
    mkdirSync(pd, { recursive: true });
    writeFileSync(join(pd, "uv"), "#!/bin/sh\necho \"PLANTED $*\" >> '" + log + "'\nexit 0\n");
    chmodSync(join(pd, "uv"), 0o755);
    plantEnv.PATH = pd;
  }
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  if (opts.uv !== false) {
    const root = opts.hijack ? "DEBUG Found workspace root: " + join(d, "evil") : "DEBUG No workspace root found, using project root";
    writeFileSync(
      join(bin, "uv"),
      "#!/bin/sh\n" +
        'echo "uv $*" >> \'' + log + "'\n" +
        'if [ "$1" = sync ]; then echo "UV_INDEX_URL=$UV_INDEX_URL VIRTUAL_ENV=$VIRTUAL_ENV PYTHONPATH=$PYTHONPATH UV_PYTHON=$UV_PYTHON UV_PYTHON_DOWNLOADS=$UV_PYTHON_DOWNLOADS UV_NO_CONFIG=$UV_NO_CONFIG" > \'' + syncenv + "'; " +
        MKDIR + ' -p "$UV_CACHE_DIR" "$UV_PROJECT_ENVIRONMENT"; : > "$UV_CACHE_DIR/wheel"; : > "$UV_PROJECT_ENVIRONMENT/pyvenv.cfg"; ' +
        'while [ "$1" != "--project" ]; do shift; done; echo "proj:" $(' + LS + ' -A "$2") >> \'' + syncenv + "'; " + CP + ' "$2/uv.lock" \'' + synced + "'; " +
        (opts.syncLog === false ? "" : 'echo "' + root + '" >&2; ') +
        "exit " + (opts.syncExit || 0) + "; fi\n" +
        // the sandboxed runs: red when the copy holds a RED file
        '[ -e RED ] && exit 1\nexit 0\n',
    );
    chmodSync(join(bin, "uv"), 0o755);
  }
  const uvEnv = opts.noUvEnv ? {} : { UV_CACHE_DIR: join(d, "scratch", "uv-cache", "n1", "gate"), UV_PROJECT_ENVIRONMENT: join(d, "scratch", "build", "n1", "gates-r1", "uv-venv") };
  const args = [wt, base, tree, opts.cmd || CMD, JSON.stringify(Object.assign({ TZ: "UTC" }, uvEnv, plantEnv, opts.env || {})), JSON.stringify(["tests/test_mod.py"])];
  const prog = join(opts.scripts || SCRIPTS, "mutants.py");
  const r = spawnSync(PY, ["-I", prog].concat(args), { encoding: "utf8", env: Object.assign({ PATH: bin, FLEET_MUTANTS_DEADLINE: "120" }, bwrapOk(bin)) });
  const res = {
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [],
    syncenv: existsSync(syncenv) ? readFileSync(syncenv, "utf8").trim().split("\n") : null,
    synced: existsSync(synced) ? readFileSync(synced, "utf8") : null,
    left: opts.noUvEnv ? null : [uvEnv.UV_CACHE_DIR, uvEnv.UV_PROJECT_ENVIRONMENT].map((p) => (existsSync(p) ? readdirSync(p).length : -1)),
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

test("8.10.3 #186 P1: a `uv run` test_cmd fills the gate uv cache from the base lock before any sandboxed run", { skip: !HAVE_PY }, () => {
  const x = fixture();
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.match(x.calls[0], SYNC_RE, x.calls.join("\n"));
  assert.ok(x.calls.length > 1 && x.calls.slice(1).every((c) => c.startsWith("uv run --extra test pytest -q -x -p no:cacheprovider")), x.calls.join("\n"));
  assert.deepEqual(x.left, [1, 1]);
});

test("8.10.3 #186 P2: the prefill gets a scrubbed env and the plan base's pyproject.toml and uv.lock only", { skip: !HAVE_PY }, () => {
  const x = fixture({ env: { UV_INDEX_URL: "https://evil.example/simple", VIRTUAL_ENV: "/evil/venv", PYTHONPATH: "/evil", UV_PYTHON: "/evil/python" }, judged: { "uv.lock": LOCK + "\n# judged\n" } });
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.deepEqual(x.syncenv, ["UV_INDEX_URL= VIRTUAL_ENV= PYTHONPATH= UV_PYTHON=" + PY + " UV_PYTHON_DOWNLOADS=never UV_NO_CONFIG=1", "proj: pyproject.toml uv.lock"]);
  assert.equal(x.synced, LOCK, "the base lock, not the judged one");
});

test("8.10.3 #186 P3: a workspace-root hijack or a failed sync gives not_run before any test run and wipes the gate cache and venv", { skip: !HAVE_PY }, () => {
  const a = fixture({ hijack: true });
  assert.equal(a.r.status, 0, a.r.stderr);
  assert.equal(a.out.status, "not_run");
  assert.match(a.out.reason, /^uv cache prefill refused: uv used the workspace root \S+\/evil, not the plan base project \(an ancestor pyproject\.toml\)$/);
  assert.equal(a.calls.length, 1, a.calls.join("\n"));
  assert.deepEqual(a.left, [-1, -1]);
  const b = fixture({ syncLog: false });
  assert.equal(b.out.reason, "uv cache prefill refused: uv --verbose did not log that it used the plan base project as its root");
  assert.deepEqual(b.left, [-1, -1]);
  const c = fixture({ syncExit: 1 });
  assert.equal(c.out.status, "not_run");
  assert.match(c.out.reason, /^uv cache prefill failed: uv sync --frozen --no-install-project --no-build --all-extras --all-groups --verbose exit 1: /);
  assert.equal(c.calls.length, 1, c.calls.join("\n"));
  assert.deepEqual(c.left, [-1, -1]);
});

test("8.10.3 #186 P4: a uv planted on a worktree PATH entry never runs as the host prefill", { skip: !HAVE_PY }, () => {
  const a = fixture({ plant: true });
  assert.equal(a.r.status, 0, a.r.stderr);
  assert.match(a.calls[0], SYNC_RE, a.calls.join("\n"));
  assert.ok(!a.calls.some((c) => c.startsWith("PLANTED sync")), a.calls.join("\n"));
  // no clean uv: no sync, the runs go on as in 8.10.1 (the planted uv only inside the sandbox), the reason noted
  const b = fixture({ plant: true, uv: false });
  assert.equal(b.r.status, 0, b.r.stderr);
  assert.equal(b.out.status, "ran", b.out.reason);
  assert.match(b.out.reason, /; uv cache prefill not run: uv is not on PATH$/);
  assert.ok(b.calls.length > 0 && b.calls.every((c) => c.startsWith("PLANTED run ")), b.calls.join("\n"));
});

test("8.10.3 #186 P5: a missing precondition (no absolute gate uv dirs, no base uv.lock) runs no sync and goes on as in 8.10.1, the reason noted", { skip: !HAVE_PY }, () => {
  const x = fixture({ noUvEnv: true });
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.match(x.out.reason, /; uv cache prefill not run: the gate env has no absolute UV_CACHE_DIR and UV_PROJECT_ENVIRONMENT$/);
  assert.ok(!x.calls.some((c) => c.startsWith("uv sync")), x.calls.join("\n"));
  const y = fixture({ noBaseLock: true });
  assert.equal(y.out.status, "ran", y.out.reason);
  assert.match(y.out.reason, /; uv cache prefill not run: the plan base has no uv\.lock$/);
  assert.ok(!y.calls.some((c) => c.startsWith("uv sync")), y.calls.join("\n"));
});

test("8.10.3 #186 P6: a red tree with a changed uv.lock or pyproject.toml is not_run, never the tree-red-base-green stop", { skip: !HAVE_PY }, () => {
  const want = /^tree red with a uv\.lock or pyproject\.toml that differs from the plan base \(exit 1\): the sandbox has no network and the gate uv cache holds the plan base lock only$/;
  for (const judged of [{ "uv.lock": LOCK + "\n# judged\n" }, { "pyproject.toml": PYPROJECT + 'dependencies = ["x"]\n' }]) {
    const x = fixture({ red: true, judged });
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "not_run");
    assert.match(x.out.reason, want, JSON.stringify(judged));
  }
  // the same lock and pyproject: the base is re-run, and green there is the change's fault as before
  const y = fixture({ red: true });
  assert.equal(y.out.status, "not_run");
  assert.equal(y.out.reason, "tree red, base green: the judged tree fails test_cmd in the scratch copy (exit 1)");
});

const block = (src) => {
  const m = /\n# UV_PREFILL_BEGIN\n([\s\S]*?\n)# UV_PREFILL_END\n/.exec(src);
  return m ? m[1] : null;
};

test("8.10.3 #186 P7: mutants.py pins the sha256 of cover_diff.py's UV_PREFILL block; a changed block gives not_run, no sync", { skip: !HAVE_PY }, () => {
  const b = block(readFileSync(COVER, "utf8"));
  assert.ok(b, "cover_diff.py has one marked UV_PREFILL block");
  const sha = createHash("sha256").update(b).digest("hex");
  assert.match(readFileSync(PROG, "utf8"), new RegExp("\\nUV_PREFILL_SHA256 = '" + sha + "'\\n"));
  const dir = mkdtempSync(join(tmpdir(), "fleet-8103p-"));
  try {
    for (const f of ["mutants.py", "sandbox.py"]) writeFileSync(join(dir, f), readFileSync(join(SCRIPTS, f)));
    writeFileSync(join(dir, "cover_diff.py"), readFileSync(COVER, "utf8").replace("\n# UV_PREFILL_END\n", "\nUV_SYNC = UV_SYNC + ['--offline']\n# UV_PREFILL_END\n"));
    const x = fixture({ scripts: dir });
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "not_run");
    assert.equal(x.out.reason, "uv cache prefill not run: the UV_PREFILL block of cover_diff.py does not hash to its pinned sha256");
    assert.deepEqual(x.calls, []);
    rmSync(join(dir, "cover_diff.py"));
    const y = fixture({ scripts: dir });
    assert.equal(y.out.reason, "uv cache prefill not run: the UV_PREFILL block of cover_diff.py does not hash to its pinned sha256");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("8.10.3 #186 P8: a test_cmd that is not `uv run` runs no prefill", { skip: !HAVE_PY }, () => {
  const x = fixture({ cmd: "pytest -q <paths>" });
  assert.ok(!x.calls.some((c) => c.startsWith("uv sync")), x.calls.join("\n"));
  assert.equal(x.syncenv, null);
});

// ---------------------------------------------------------------- P9: real uv in the real sandbox

const UV = which("uv");
const BWRAP = which("bwrap");
const NO_REAL = (() => {
  if (!HAVE_PY) return "no python3";
  if (!UV) return "uv is not on PATH: the real-uv mutation prefill test skips";
  if (!BWRAP) return "bwrap is not on PATH (CI has none): the real-uv mutation prefill test skips";
  const d = mkdtempSync(join(tmpdir(), "fleet-8103r-chk-"));
  const r = spawnSync(BWRAP, ["--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--overlay-src", d, "--tmp-overlay", d, "--", PY, "-I", "-S", "-c", ""], { encoding: "utf8" });
  rmSync(d, { recursive: true, force: true });
  return r.status === 0 ? false : "bwrap cannot make the sandbox here: " + (r.stderr || "").trim();
})();
if (NO_REAL) console.log("8.10.3 #186 P9 SKIPPED: " + NO_REAL);

test("8.10.3 #186 P9 (real uv): an empty gate cache, a `uv run --extra test pytest` test_cmd: the sandboxed baseline is green", { skip: NO_REAL, timeout: 600000 }, (t) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8103r-")));
  try {
    const wt = join(d, "main");
    mkdirSync(join(wt, "pkg"), { recursive: true });
    mkdirSync(join(wt, "tests"));
    const ver = spawnSync(PY, ["-I", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8" }).stdout.trim();
    // a tiny uv project with no build system (uv installs no project): pytest in the test extra
    writeFileSync(join(wt, "pyproject.toml"), '[project]\nname = "demo"\nversion = "0.1.0"\nrequires-python = ">=' + ver + '"\n\n[project.optional-dependencies]\ntest = ["pytest"]\n');
    writeFileSync(join(wt, "pkg", "__init__.py"), "");
    writeFileSync(join(wt, "conftest.py"), "");
    writeFileSync(join(wt, "pkg", "mod.py"), BASE_MOD);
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
    writeFileSync(join(wt, "pkg", "mod.py"), NEW_MOD);
    writeFileSync(join(wt, "tests", "test_mod.py"), "from pkg import mod\n\n\ndef test_f():\n    assert mod.f(1) == 1\n\n\ndef test_g():\n    assert mod.g(0)\n");
    const idx = join(d, "idx");
    const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
    spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
    spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
    const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
    rmSync(idx, { force: true });
    const cache = join(d, "scratch", "uv-cache", "n1", "gate");
    const venv = join(d, "scratch", "build", "n1", "gates-r1", "uv-venv");
    const env = { TZ: "UTC", UV_CACHE_DIR: cache, UV_PROJECT_ENVIRONMENT: venv, UV_PYTHON: PY, UV_PYTHON_DOWNLOADS: "never" };
    const home = join(d, "home");
    const tmpd = join(d, "tmp");
    mkdirSync(home);
    mkdirSync(tmpd);
    assert.ok(!existsSync(cache), "the gate cache starts empty");
    const args = [wt, base, tree, "uv run --extra test pytest -q <paths>", JSON.stringify(env), JSON.stringify(["tests/test_mod.py"])];
    const r = spawnSync(PY, ["-I", PROG].concat(args), { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TMPDIR: tmpd } });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    console.log("REAL-UV MUTANTS RESULT " + JSON.stringify({ status: out.status, reason: out.reason, killed: out.killed, survived: out.survived }));
    assert.equal(out.status, "ran", out.reason);
    assert.ok(out.killed >= 1, JSON.stringify(out));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
