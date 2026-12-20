// ccpmcwf 8.10.34 (yaadgaar #227): uv walks up from the worktree. An ancestor pyproject.toml whose
// [tool.uv.workspace] matches the worktree becomes the workspace root, and `uv lock --check` then checks that root's
// uv.lock: with uv 0.13.13 it exits 0 on a current ancestor lock even when the worktree's own uv.lock is stale.
// UV_NO_CONFIG does not stop it, and uv lock has no flag that stops the walk. `uv run --locked` (the warm) walks up
// the same way. The ADR-1433 root check now applies here: uv_lock_check.py runs `uv lock --check --verbose` and
// keeps the exit code only when uv's own log shows the worktree as its project root and as its workspace root
// ("No workspace root found, using project root", or "Found workspace root: <the worktree>"); any other root, or no
// such lines, gives exit_code null. The warm command runs only on a checked exit_code 0.
// - R1 (real uv, offline): a parent workspace with a current lock over a stale worktree lock: never exit_code 0.
// - R2 (real uv, offline): a standalone worktree still gives 0 (current) and 1 (stale).
// - R3 (real uv, offline): a worktree with no pyproject.toml under an ancestor project: null (uv used that project).
// - R4 (real uv, offline): an ancestor workspace that does not include the worktree, and a worktree that is its own
//   workspace root with a member, keep the code (no false null on a fleet worktree inside a uv workspace checkout).
// - F1 (a fake uv that prints the -v lines): the worktree as both roots keeps the code; any other root, a missing
//   project-root or workspace line, or no log at all gives null.
// - E1: the warm prompt runs the warm command only when the checked exit_code is 0.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, spawnSync, ARGS, PB, H, HASHES_FLAT, happy, run, runOne, call, sha256, canon, uvLockOutArgs } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "uv_lock_check.py");
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const PY = which("python3") || "python3";
const UV = which("uv");
const SYS = dirname(which("sleep") || "/bin/sleep");
const digestOf = (o) => sha256(canon({ exit_code: o.exit_code, args: o.args, program: o.program }));

function prog(wt, env, path) {
  return spawnSync(PY, ["-I", PROG, wt, JSON.stringify(env)], { encoding: "utf8", env: { PATH: path, HOME: tmpdir() }, timeout: 120000 });
}
function out(r) {
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.equal(o.digest, digestOf(o));
  return o;
}

// ---------------------------------------------------------------- real uv
const proj = (name, v, ws) => '[project]\nname = "' + name + '"\nversion = "' + v + '"\nrequires-python = ">=3.8"\ndependencies = []\n' + (ws ? '\n[tool.uv.workspace]\nmembers = ["wt"]\n' : "");
function uvFixture() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "z227-")));
  const wt = join(d, "wt");
  mkdirSync(wt);
  const py = spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
  // a project with no dependencies, a fresh cache, offline: no network needed
  const env = { HOME: d, UV_NO_CONFIG: "1", UV_PYTHON: py, UV_PYTHON_DOWNLOADS: "never", UV_OFFLINE: "1", UV_CACHE_DIR: join(d, "cache") };
  const lock = (cwd) => {
    const r = spawnSync(UV, ["lock"], { cwd, encoding: "utf8", env: Object.assign({ PATH: process.env.PATH }, env) });
    assert.equal(r.status, 0, r.stderr);
  };
  return { d, wt, env, lock, path: dirname(UV) + ":" + SYS };
}
const NO_UV = !UV || !HAVE_PY ? "no uv or python3" : false;

test("8.10.34 #227 R1 (real uv): a parent workspace with a current lock over a stale worktree lock never reports exit 0", { skip: NO_UV, timeout: 300000 }, () => {
  const { d, wt, env, lock, path } = uvFixture();
  try {
    // the worktree's own lock, then its pyproject moves on: the worktree lock is stale
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.1.0"));
    lock(wt);
    const before = readFileSync(join(wt, "uv.lock"), "utf8");
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.2.0"));
    // an ancestor workspace that names the worktree as a member, with a current lock
    writeFileSync(join(d, "pyproject.toml"), proj("root", "0.1.0", true));
    lock(d);
    // uv itself: the walk-up makes the plain check pass
    const raw = spawnSync(UV, ["lock", "--check"], { cwd: wt, encoding: "utf8", env: Object.assign({ PATH: process.env.PATH }, env) });
    assert.equal(raw.status, 0, "uv lock --check alone passes here (the bug this guards): " + raw.stderr);
    const o = out(prog(wt, env, path));
    assert.notEqual(o.exit_code, 0, JSON.stringify(o));
    assert.equal(o.exit_code, null);
    assert.equal(readFileSync(join(wt, "uv.lock"), "utf8"), before);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.34 #227 R2 (real uv): a standalone worktree still gives 0 on a current lock and 1 on a stale one", { skip: NO_UV, timeout: 300000 }, () => {
  const { d, wt, env, lock, path } = uvFixture();
  try {
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.1.0"));
    lock(wt);
    assert.equal(out(prog(wt, env, path)).exit_code, 0);
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.2.0"));
    assert.equal(out(prog(wt, env, path)).exit_code, 1);
    // a worktree that is its own workspace root ("Found workspace root: <wt>") keeps its code
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.2.0") + '\n[tool.uv.workspace]\nmembers = []\n');
    lock(wt);
    assert.equal(out(prog(wt, env, path)).exit_code, 0);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.34 #227 R3 (real uv): a worktree with no pyproject.toml under an ancestor project gives null, not that project's code", { skip: NO_UV, timeout: 300000 }, () => {
  const { d, wt, env, lock, path } = uvFixture();
  try {
    writeFileSync(join(d, "pyproject.toml"), proj("root", "0.1.0"));
    lock(d);
    assert.equal(out(prog(wt, env, path)).exit_code, null);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.34 #227 R4 (real uv): an ancestor workspace that does not include the worktree, and a worktree that is a workspace root with members, keep the code", { skip: NO_UV, timeout: 300000 }, () => {
  const { d, wt, env, lock, path } = uvFixture();
  try {
    // fleet worktrees sit inside the main checkout: an ancestor workspace whose members do not match the worktree
    // logs "Found workspace root `X`, but project is not included" and then "No workspace root found"
    mkdirSync(join(d, "packages"));
    writeFileSync(join(d, "pyproject.toml"), proj("root", "0.1.0") + '\n[tool.uv.workspace]\nmembers = ["packages/*"]\n');
    lock(d);
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.1.0"));
    lock(wt);
    assert.equal(out(prog(wt, env, path)).exit_code, 0);
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.2.0"));
    assert.equal(out(prog(wt, env, path)).exit_code, 1);
    // the worktree as a workspace root with a real member
    mkdirSync(join(wt, "pkgs", "a"), { recursive: true });
    writeFileSync(join(wt, "pkgs", "a", "pyproject.toml"), proj("a", "0.1.0"));
    writeFileSync(join(wt, "pyproject.toml"), proj("wt", "0.2.0") + '\n[tool.uv.workspace]\nmembers = ["pkgs/*"]\n');
    lock(wt);
    assert.equal(out(prog(wt, env, path)).exit_code, 0);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- fake uv
// a fake uv: records its argv, prints FAKE_LOG to stderr (\n-separated), exits FAKE_EXIT
function fakeFixture() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "z227-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(wt);
  mkdirSync(bin);
  const log = join(d, "argv");
  writeFileSync(join(bin, "uv"), "#!/bin/sh\nprintf '%s\\n' \"$*\" >> '" + log + "'\nprintf '%b' \"$FAKE_LOG\" >&2\nexit \"${FAKE_EXIT:-0}\"\n");
  chmodSync(join(bin, "uv"), 0o755);
  return { d, wt, bin, log };
}

test("8.10.34 #227 F1: the code counts only when uv's -v log shows the worktree as its project and workspace root", { skip: !HAVE_PY }, () => {
  const { d, wt, bin, log } = fakeFixture();
  try {
    const P = (x) => "DEBUG Found project root: `" + x + "`\\n";
    const NOWS = "DEBUG No workspace root found, using project root\\n";
    const WS = (x) => "DEBUG Found workspace root: `" + x + "`\\n";
    const cases = [
      [P(wt) + NOWS, true],
      [P(wt) + WS(wt), true],
      // a trailing slash or an unquoted path is the same dir
      ["DEBUG Found project root: " + wt + "/\\n" + NOWS, true],
      // ANSI colour around the level
      ["\\033[34mDEBUG\\033[0m Found project root: `" + wt + "`\\n\\033[34mDEBUG\\033[0m " + NOWS.replace("DEBUG ", ""), true],
      [P(wt) + WS(d), false],
      [P(d) + NOWS, false],
      [P(wt) + WS(wt) + WS(d), false],
      [P(wt) + P(d) + NOWS, false],
      [P(wt), false],
      [NOWS, false],
      ["DEBUG Found project root: wt\\n" + NOWS, false],
      ["", false],
    ];
    for (const [text, keep] of cases) {
      for (const code of [0, 1, 2]) {
        const o = out(prog(wt, { FAKE_LOG: text, FAKE_EXIT: String(code) }, bin + ":" + SYS));
        assert.equal(o.exit_code, keep ? code : null, JSON.stringify(text) + " exit " + code);
      }
    }
    // uv runs verbose (its DEBUG lines go to stderr)
    assert.ok(readFileSync(log, "utf8").trim().split("\n").every((l) => l === "lock --check --verbose"), readFileSync(log, "utf8"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.34 #227 F1: RUST_LOG in the env does not hide the root lines (dropped for the check)", { skip: !HAVE_PY }, () => {
  const { d, wt, bin } = fakeFixture();
  try {
    const f = join(bin, "uv");
    // this fake prints the lines only with no RUST_LOG set
    writeFileSync(f, "#!/bin/sh\n[ -n \"${RUST_LOG+x}\" ] && exit 0\nprintf 'DEBUG Found project root: `%s`\\nDEBUG No workspace root found, using project root\\n' \"$(pwd)\" >&2\nexit 1\n");
    chmodSync(f, 0o755);
    assert.equal(out(prog(wt, { RUST_LOG: "warn" }, bin + ":" + SYS)).exit_code, 1);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the engine
const UVCMD = { command: "uv run --extra test pytest -q <paths>", paths_placeholder: "<paths>", env: { TZ: "UTC" }, tools: ["uv"] };
const freezeRefOf = (planRef) => planRef.plan_ref.replace(/\/plan$/, "/freeze");
async function frozenResume() {
  const s = happy({ script: { "role:fleet-coder:r1": { status: "needs_human", reason: "coder stuck" } } });
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { test_cmd: UVCMD });
  const o = await run(s, ARGS);
  assert.equal(o.result.status, "needs_human", o.result.reason);
  const planRef = o.planResult.plan_ref;
  s["role:fleet-coder:r1"] = happy()["role:fleet-coder:r1"];
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + freezeRefOf(planRef)] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: h };
  s["hasher:uv-warm"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  s["infra:uv-warm"] = (p) => ({ status: "ok", reason: "exit 0", lock_check: { exit_code: null, args: uvLockOutArgs(p) } });
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: planRef, freeze_digest: o.result.freeze_digest });
  delete b.input;
  return runOne(s, b);
}

test("8.10.34 #227 E1: the warm command runs only when the checked exit_code is 0 (a null, a 1 or a 2 skips it)", async () => {
  const r = await frozenResume();
  // a null slot is still no verdict: the gates run
  assert.equal(r.result.status, "ok", r.result.reason);
  const p = call(r, "infra:uv-warm").prompt;
  assert.match(p, /2\. Only when its exit_code is 0: /);
  assert.doesNotMatch(p, /Unless its exit_code is 1/);
});
