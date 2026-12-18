// ccpmcwf 8.10.7 (yaadgaar #190 residual 2): cover_diff.py ran its host uv prefill only on the uv tier with a bare
// pytest or python -m pytest test_cmd (uv_route). A `uv run ... pytest` test_cmd ran none, so a cold gate cache
// gave not_run "... coverage --version exit 2" (seen in #186). It now runs the same UV_PREFILL block for a `uv run`
// test_cmd too, as mutants.py does since 8.10.3 (the block is unchanged, so UV_PREFILL_SHA256 in mutants.py stays):
// - C1: a `uv run` test_cmd: the sync from the base lock runs first, scrubbed, before any sandboxed run.
// - C2: a refused or failed sync: not_run before any test run, the gate cache and venv wiped.
// - C3: a missing precondition (no base uv.lock): no sync, nothing wiped; the runs go on as in 8.10.6, the reason
//   noted in a later not_run.
// - C4: a judged uv.lock or pyproject.toml that differs from the plan base: a failed sandboxed run is not_run with
//   that reason (the offline venv holds the base lock only), never "tree red, base green". A red tree run keeps a
//   reason that starts with "tree red" (as mutants.py), so runGate still stops at gates (security review of b85d3ab).
// - C5: a test_cmd that is not `uv run` (and not the uv tier): no prefill.
// - C6 (real uv in the real sandbox; skips with no uv, no bwrap or no PyPI): an empty gate cache and a `uv run
//   --extra test pytest` test_cmd: 8.10.6 gave not_run "coverage --version exit 2"; now ran.
//
// dont_care: reason wording beyond the quoted fragments.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const SCRIPTS = join(HERE, "..", "scripts");
const PROG = join(SCRIPTS, "cover_diff.py");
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

// opts: {cmd, syncExit, noBaseLock, judged ({path: text} in the judged tree only), runExit (every sandboxed uv run's exit)}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8107c-")));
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
  for (const [p, t] of Object.entries(opts.judged || {})) writeFileSync(join(wt, p), t);
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });
  const log = join(d, "calls.log");
  const syncenv = join(d, "sync.env");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  writeFileSync(
    join(bin, "uv"),
    "#!/bin/sh\n" +
      'echo "uv $*" >> \'' + log + "'\n" +
      'if [ "$1" = sync ]; then echo "UV_INDEX_URL=$UV_INDEX_URL VIRTUAL_ENV=$VIRTUAL_ENV UV_NO_CONFIG=$UV_NO_CONFIG" > \'' + syncenv + "'; " +
      MKDIR + ' -p "$UV_CACHE_DIR" "$UV_PROJECT_ENVIRONMENT"; : > "$UV_CACHE_DIR/wheel"; : > "$UV_PROJECT_ENVIRONMENT/pyvenv.cfg"; ' +
      'while [ "$1" != "--project" ]; do shift; done; echo "proj:" $(' + LS + ' -A "$2") >> \'' + syncenv + "'; " +
      'echo "DEBUG No workspace root found, using project root" >&2; ' +
      "exit " + (opts.syncExit || 0) + "; fi\n" +
      // redRun: the coverage --version probe passes, every other sandboxed run is red
      (opts.redRun ? 'case "$*" in *--version*) exit 0;; esac\nexit 1\n' : "exit " + (opts.runExit === undefined ? 2 : opts.runExit) + "\n"),
  );
  chmodSync(join(bin, "uv"), 0o755);
  const uvEnv = { UV_CACHE_DIR: join(d, "scratch", "uv-cache", "n1", "gate"), UV_PROJECT_ENVIRONMENT: join(d, "scratch", "build", "n1", "gates-r1", "uv-venv") };
  const args = [wt, base, tree, opts.cmd || CMD, JSON.stringify(Object.assign({ TZ: "UTC" }, uvEnv)), JSON.stringify(["tests/test_mod.py"])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), { encoding: "utf8", env: Object.assign({ PATH: bin, UV_INDEX_URL: "https://user:secret@idx.example/simple" }, bwrapOk(bin)) });
  const res = {
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [],
    syncenv: existsSync(syncenv) ? readFileSync(syncenv, "utf8").trim().split("\n") : null,
    left: [uvEnv.UV_CACHE_DIR, uvEnv.UV_PROJECT_ENVIRONMENT].map((p) => (existsSync(p) ? readdirSync(p).length : -1)),
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

test("8.10.7 #190 C1: a `uv run` test_cmd fills the gate uv cache from the base lock (scrubbed) before any sandboxed run", { skip: !HAVE_PY }, () => {
  const x = fixture();
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.ok(x.calls.length >= 2, x.calls.join("\n"));
  assert.match(x.calls[0], SYNC_RE, x.calls.join("\n"));
  assert.ok(x.calls.slice(1).every((c) => !c.startsWith("uv sync")), x.calls.join("\n"));
  assert.deepEqual(x.syncenv, ["UV_INDEX_URL= VIRTUAL_ENV= UV_NO_CONFIG=1", "proj: pyproject.toml uv.lock"]);
  // the stub's sandboxed `uv run ... coverage --version` exits 2: not_run, as before
  assert.equal(x.out.status, "not_run", x.out.reason);
});

test("8.10.7 #190 C2: a failed sync gives not_run before any test run and wipes the gate cache and venv", { skip: !HAVE_PY }, () => {
  const x = fixture({ syncExit: 1 });
  assert.equal(x.out.status, "not_run");
  assert.match(x.out.reason, /^uv cache prefill failed: /);
  assert.deepEqual(x.calls.filter((c) => !c.startsWith("uv sync")), []);
  assert.deepEqual(x.left, [-1, -1]);
});

test("8.10.7 #190 C3: no base uv.lock: no sync, nothing wiped; the runs go on and a later not_run names the reason", { skip: !HAVE_PY }, () => {
  const x = fixture({ noBaseLock: true });
  assert.ok(!x.calls.some((c) => c.startsWith("uv sync")), x.calls.join("\n"));
  assert.ok(x.calls.length >= 1, "the sandboxed runs go on");
  assert.equal(x.out.status, "not_run");
  assert.match(x.out.reason, /uv cache prefill not run: the plan base has no uv\.lock/);
});

test("8.10.7 #190 C4: a judged uv.lock that differs from the base: a failed sandboxed run is not_run with that reason", { skip: !HAVE_PY }, () => {
  const x = fixture({ judged: { "uv.lock": LOCK + "\n# changed\n" } });
  assert.equal(x.out.status, "not_run");
  assert.match(x.out.reason, /uv\.lock or pyproject\.toml that differs from the plan base/);
  // the same lock, a red baseline: the 8.10.6 tree-red path, never the lock reason
  const y = fixture({ runExit: 0 });
  assert.doesNotMatch(String(y.out && y.out.reason), /differs from the plan base/);
});

test("8.10.7 #190 C4 (security review of b85d3ab): a red tree with a moved lock keeps a reason that starts with `tree red`, so runGate still stops", { skip: !HAVE_PY }, () => {
  const x = fixture({ redRun: true, judged: { "uv.lock": LOCK + "\n# changed\n" } });
  assert.equal(x.out.status, "not_run");
  assert.match(x.out.reason, /^tree red with a uv\.lock or pyproject\.toml that differs from the plan base \(exit 1\)/);
  // runGate's stop test (src/build-engine.js): /^tree red/ on the reason halts at gates
  const rg = /if \(\/\^tree red\/\.test\(x\.reason\)/.test(readFileSync(join(HERE, "..", "src", "build-engine.js"), "utf8"));
  assert.ok(rg, "runGate still stops on a reason that starts with tree red");
  // mutants.py words the same case the same way (8.10.3)
  assert.match(readFileSync(join(SCRIPTS, "mutants.py"), "utf8"), /'tree red with a uv\.lock or pyproject\.toml that differs from the plan base \(exit %d\)/);
});

test("8.10.7 #190 C5: a test_cmd that is not `uv run` runs no prefill", { skip: !HAVE_PY }, () => {
  const x = fixture({ cmd: "pytest -q <paths>" });
  assert.ok(!x.calls.some((c) => c.startsWith("uv sync")), x.calls.join("\n"));
  assert.equal(x.syncenv, null);
});

// ---------------------------------------------------------------- C6: real uv in the real sandbox

const UV = which("uv");
const BWRAP = which("bwrap");
const NO_REAL = (() => {
  if (!HAVE_PY) return "no python3";
  if (!UV) return "uv is not on PATH: the real-uv coverage prefill test skips";
  if (!BWRAP) return "bwrap is not on PATH (CI has none): the real-uv coverage prefill test skips";
  const d = mkdtempSync(join(tmpdir(), "fleet-8107c-chk-"));
  const r = spawnSync(BWRAP, ["--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--overlay-src", d, "--tmp-overlay", d, "--", PY, "-I", "-S", "-c", ""], { encoding: "utf8" });
  rmSync(d, { recursive: true, force: true });
  return r.status === 0 ? false : "bwrap cannot make the sandbox here: " + (r.stderr || "").trim();
})();
if (NO_REAL) console.log("8.10.7 #190 C6 SKIPPED: " + NO_REAL);

test("8.10.7 #190 C6 (real uv): an empty gate cache, a `uv run --extra test pytest` test_cmd: the coverage gate runs", { skip: NO_REAL, timeout: 600000 }, (t) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8107cr-")));
  try {
    const wt = join(d, "main");
    mkdirSync(join(wt, "pkg"), { recursive: true });
    mkdirSync(join(wt, "tests"));
    const ver = spawnSync(PY, ["-I", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8" }).stdout.trim();
    writeFileSync(join(wt, "pyproject.toml"), '[project]\nname = "demo"\nversion = "0.1.0"\nrequires-python = ">=' + ver + '"\n\n[project.optional-dependencies]\ntest = ["pytest", "coverage"]\n');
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
    const r = spawnSync(PY, ["-I", PROG, wt, base, tree, CMD, JSON.stringify(env), JSON.stringify(["tests/test_mod.py"])], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TMPDIR: tmpd } });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    console.log("REAL-UV COVER_DIFF RESULT " + JSON.stringify({ status: out.status, reason: out.reason, findings: out.findings }));
    assert.equal(out.status, "ran", out.reason);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.7 #190: mutants.py's UV_PREFILL_SHA256 still pins cover_diff.py's block", { skip: !HAVE_PY }, () => {
  const src = readFileSync(PROG);
  const m = /\n# UV_PREFILL_BEGIN\n([\s\S]*?\n)# UV_PREFILL_END\n/.exec(src.toString("utf8"));
  assert.ok(m);
  const pin = /UV_PREFILL_SHA256 = '([0-9a-f]{64})'/.exec(readFileSync(join(SCRIPTS, "mutants.py"), "utf8"))[1];
  assert.equal(createHash("sha256").update(m[1]).digest("hex"), pin);
});
