// max 9.0.14 (yaadgaar #249, child B of #146): the Rust branch of cover_diff.py, criterion AC2 (B2):
// - one host `cargo fetch --locked --manifest-path <base-src>/Cargo.toml` (cwd /, no CARGO_NET_OFFLINE) before any
//   sandboxed cargo call; <base-src> is outside the worktree and holds the PLAN BASE Cargo.lock;
// - every sandboxed cargo call has CARGO_NET_OFFLINE=true and the CARGO_HOME of the fetch;
// - the worktree's Cargo.lock does not change; the red path (base re-run) does not fetch again;
// - a failed fetch is not_run and no sandboxed call follows.
//
// dont_care: the fetch timeout, the name and place of <base-src> beyond "not under <d>", stderr text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const [ENV, CP, MKDIR, GREP] = ["env", "cp", "mkdir", "grep"].map(which);

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const CARGO_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: lines 4-12 added
const MAIN_LIB =
  "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
// a second tree (triangulation): lines 4-6 added, line 5 never run
const SMALL_LIB = "pub fn a() -> i32 {\n    1\n}\npub fn b() -> i32 {\n    9\n}\n";
const MAIN_LCOV =
  "DA:1,1\nDA:2,1\nDA:3,1\nDA:6,1\nDA:7,1\nDA:8,1\nDA:10,0\nDA:11,0\nDA:12,0\n";
const SMALL_LCOV = "DA:1,1\nDA:2,1\nDA:3,1\nDA:4,1\nDA:5,0\nDA:6,0\n";

// opts: {baseLock, treeLock, lib, lcov, fetchExit, redWhenUncovered}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014b-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  const sysbin = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(sysbin, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(sysbin, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(sysbin, n), 0o755);
  }
  writeFileSync(join(wt, "Cargo.toml"), CARGO_TOML);
  writeFileSync(join(wt, "Cargo.lock"), opts.baseLock || "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "src", "lib.rs"), opts.lib || MAIN_LIB);
  if (opts.treeLock) writeFileSync(join(wt, "Cargo.lock"), opts.treeLock);
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const calls = join(d, "calls.log");
  const envlog = join(d, "env.log");
  const seen = join(d, "seen.lock");
  const lcov = opts.lcov || MAIN_LCOV;
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const logHead = (name) =>
    'echo "' + name + ' $*" >> \'' + calls + "'\n" + 'echo "' + name + ' $* | pwd=$(pwd)" >> \'' + envlog + "'\n" + ENV + " >> '" + envlog + "'\n";
  const stub = (name, body) => {
    writeFileSync(join(bin, name), "#!/bin/sh\n" + logHead(name) + body);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    "cargo",
    'case "$1" in\n' +
      "locate-project)\n" +
      '  while [ "$1" != "--manifest-path" ]; do shift; done\n' +
      '  m="$2"; echo "$(cd "${m%/*}" && pwd -P)/Cargo.toml"; exit 0;;\n' +
      "fetch)\n" +
      '  while [ "$1" != "--manifest-path" ]; do shift; done\n' +
      '  m="$2"; ' + CP + ' "${m%/*}/Cargo.lock" \'' + seen + "' 2>/dev/null\n" +
      "  exit " + (opts.fetchExit || 0) + ";;\n" +
      "llvm-cov)\n" +
      '  case "$2" in\n' +
      "  --version) exit 0;;\n" +
      "  --no-report)\n" +
      (opts.redWhenUncovered ? '    if ' + GREP + ' -q uncovered "$(pwd)/src/lib.rs" 2>/dev/null; then exit 1; fi\n' : "") +
      "    exit 0;;\n" +
      "  report)\n" +
      '    while [ "$1" != "--output-path" ]; do shift; done\n' +
      '    ' + MKDIR + ' -p "${2%/*}"\n' +
      '    printf "SF:%s/src/lib.rs\\n" "$(pwd)" > "$2"\n' +
      '    printf "' + lcov.replace(/\n/g, "\\n") + 'end_of_record\\n" >> "$2"\n' +
      "    exit 0;;\n" +
      "  esac;;\n" +
      "esac\nexit 0\n",
  );
  stub("cargo-llvm-cov", "exit 0\n");
  stub("rustc", 'case "$*" in "--print sysroot") echo \'' + join(d, "sysroot") + "';; esac\nexit 0\n");
  stub("rustup", "exit 0\n");

  const args = [wt, base, tree, "cargo test", JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
  const env = Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin));
  const r = spawnSync(PY, ["-I", PROG].concat(args), { encoding: "utf8", env });
  const lines = existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [];
  // the env log: header lines `<name> <argv> | pwd=<pwd>`, then that call's variables
  const envs = [];
  if (existsSync(envlog)) {
    for (const l of readFileSync(envlog, "utf8").split("\n")) {
      if (/^(cargo|cargo-llvm-cov|rustc|rustup) .* \| pwd=/.test(l)) {
        const i = l.lastIndexOf(" | pwd=");
        envs.push({ cmd: l.slice(0, i), pwd: l.slice(i + 7), vars: {} });
      } else if (envs.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)) {
        const i = l.indexOf("=");
        envs[envs.length - 1].vars[l.slice(0, i)] = l.slice(i + 1);
      }
    }
  }
  const res = {
    d,
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: lines,
    envs,
    seen: existsSync(seen) ? readFileSync(seen, "utf8") : null,
    wtLock: readFileSync(join(wt, "Cargo.lock"), "utf8"),
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

const FETCH_RE = /^cargo fetch --locked --manifest-path (\/\S+)\/Cargo\.toml$/;
const fetchLines = (x) => x.calls.filter((c) => c.startsWith("cargo fetch"));
const covLines = (x) => x.calls.filter((c) => c.startsWith("cargo llvm-cov"));

function checkPrefill(x, baseLockText) {
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC2: exactly one `cargo fetch --locked --manifest-path <B>/Cargo.toml`, <B> outside the worktree dir
  const f = fetchLines(x);
  assert.equal(f.length, 1, x.calls.join("\n"));
  const m = FETCH_RE.exec(f[0]);
  assert.ok(m, f[0]);
  assert.ok(!(m[1] + "/").startsWith(x.d + "/"), "base-src " + m[1] + " is under " + x.d);
  // AC2: the fetch comes before every cargo llvm-cov call
  const fi = x.calls.indexOf(f[0]);
  const cov = x.calls.map((c, i) => (c.startsWith("cargo llvm-cov") ? i : -1)).filter((i) => i >= 0);
  assert.ok(cov.length >= 1, x.calls.join("\n"));
  assert.ok(cov.every((i) => i > fi), x.calls.join("\n"));
  // AC2: the fetch read the PLAN BASE lock bytes
  assert.equal(x.seen, baseLockText);
  // AC2: fetch env: pwd=/, no CARGO_NET_OFFLINE; same CARGO_HOME as every sandboxed call; offline sandboxed calls
  const fe = x.envs.filter((e) => e.cmd.startsWith("cargo fetch"));
  assert.equal(fe.length, 1);
  assert.equal(fe[0].pwd, "/");
  assert.ok(!("CARGO_NET_OFFLINE" in fe[0].vars), "fetch env has CARGO_NET_OFFLINE");
  const home = fe[0].vars.CARGO_HOME;
  assert.ok(home && home.length > 0, "fetch has a CARGO_HOME");
  const ce = x.envs.filter((e) => e.cmd.startsWith("cargo llvm-cov"));
  assert.equal(ce.length, cov.length);
  for (const e of ce) {
    assert.equal(e.vars.CARGO_NET_OFFLINE, "true", e.cmd);
    assert.equal(e.vars.CARGO_HOME, home, e.cmd);
  }
}

test("9.0.14 #249 AC2 main: one locked fetch of the base lock before the offline sandboxed runs; the worktree lock is unchanged", { skip: !HAVE_PY }, () => {
  // AC2: the main AC1 tree, a judged Cargo.lock changed to '# tree lock'
  const x = fixture({ treeLock: "# tree lock\n" });
  checkPrefill(x, "# base lock\n");
  // AC2: <d>/wt/Cargo.lock still holds '# tree lock\n'
  assert.equal(x.wtLock, "# tree lock\n");
});

test("9.0.14 #249 AC2 triangulation: another base lock and another tree: the fetch reads that base lock, still once", { skip: !HAVE_PY }, () => {
  // AC2: different inputs; a hardcoded fetch path or lock fails
  const x = fixture({ baseLock: "# another base lock\n# two\n", treeLock: "# moved tree lock\n", lib: SMALL_LIB, lcov: SMALL_LCOV });
  checkPrefill(x, "# another base lock\n# two\n");
  assert.equal(x.wtLock, "# moved tree lock\n");
});

test("9.0.14 #249 AC2 boundary: the red path re-runs the base without a second fetch", { skip: !HAVE_PY }, () => {
  // AC2: tree red (exit 1), base green: the base re-run does not fetch again
  const x = fixture({ redWhenUncovered: true });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, "tree red, base green: the judged tree fails test_cmd in the scratch copy (exit 1)");
  assert.equal(fetchLines(x).length, 1, x.calls.join("\n"));
  assert.equal(x.calls.filter((c) => c.startsWith("cargo llvm-cov --no-report test")).length, 2, x.calls.join("\n"));
});

test("9.0.14 #249 AC2 failure: a failed fetch is not_run and no sandboxed call follows", { skip: !HAVE_PY }, () => {
  // AC2: cargo fetch exit 101
  const x = fixture({ fetchExit: 101 });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("cargo fetch prefill failed: cargo fetch exit 101"), x.out.reason);
  assert.deepEqual(covLines(x), []);
  // AC2 triangulation: another exit code lands in the reason
  const y = fixture({ fetchExit: 7 });
  assert.equal(y.out.status, "not_run");
  assert.ok(y.out.reason.startsWith("cargo fetch prefill failed: cargo fetch exit 7"), y.out.reason);
  assert.deepEqual(covLines(y), []);
});
