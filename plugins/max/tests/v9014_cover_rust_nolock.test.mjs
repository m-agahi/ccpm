// fleet 9.0.14 (yaadgaar #249, child B of #146), AC3 (B3): the Rust coverage gate and a missing Cargo.lock.
// cover_diff.py with a `cargo test` cmd in a repo with a root Cargo.toml needs a Cargo.lock blob at the
// plan base (the locked prefill reads it). With none, the gate gives not_run, reason starts
// 'no Cargo.lock at the plan base', before any tool call (the calls log stays empty).
// The argument check comes before the lock check.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const REALPATH = which("realpath");
const ENVBIN = which("env");

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const CARGO_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: twelve lines, lines 4-12 added
const MAIN_LIB = "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";

// the standard Rust stub fixture. opts: {baseLock: text | null (no Cargo.lock in the base commit),
// treeFiles: files of the judged tree (path -> text), cmd}
function fixture(opts = {}) {
  const d = mkdtempSync(join(tmpdir(), "fleet-rs3-"));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  writeFileSync(join(wt, "Cargo.toml"), CARGO_TOML);
  if (opts.baseLock !== null) writeFileSync(join(wt, "Cargo.lock"), opts.baseLock === undefined ? "# base lock\n" : opts.baseLock);
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  for (const [p, t] of Object.entries(opts.treeFiles || { "src/lib.rs": MAIN_LIB })) writeFileSync(join(wt, p), t);
  const idx = join(d, "idx");
  const env = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const log = join(d, "calls.log");
  const envlog = join(d, "env.log");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const put = (n, body) => {
    writeFileSync(join(bin, n), "#!/bin/sh\n" + body);
    chmodSync(join(bin, n), 0o755);
  };
  const logline = (n) => 'echo "' + n + ' $*" >> \'' + log + "'\n" + '{ echo "' + n + ' $* | pwd=$(pwd)"; ' + ENVBIN + "; } >> '" + envlog + "'\n";
  put("rustup", logline("rustup") + "exit 0\n");
  put("rustc", logline("rustc") + 'case "$*" in "--print sysroot") echo \'' + join(d, "sysroot") + "';; esac\nexit 0\n");
  put("cargo-llvm-cov", logline("cargo-llvm-cov") + "exit 0\n");
  // `cargo llvm-cov report` writes the canned lcov of the main AC1 tree
  put(
    "cargo",
    logline("cargo") +
      'case "$1" in\n' +
      '  locate-project) while [ "$#" -gt 0 ]; do if [ "$1" = "--manifest-path" ]; then ' + REALPATH + ' "$2"; fi; shift; done ;;\n' +
      "  fetch) exit 0 ;;\n" +
      '  llvm-cov) if [ "$2" = "report" ]; then while [ "$#" -gt 0 ]; do if [ "$1" = "--output-path" ]; then ' +
      "printf 'SF:%s/src/lib.rs\\n" + [1, 2, 3, 6, 7, 8].map((n) => "DA:" + n + ",1\\n").join("") + [10, 11, 12].map((n) => "DA:" + n + ",0\\n").join("") + "end_of_record\\n' \"$(pwd)\" > \"$2\"; fi; shift; done; fi ;;\n" +
      "esac\nexit 0\n",
  );
  const llvm = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(llvm, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(llvm, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(llvm, n), 0o755);
  }

  const args = [wt, base, tree, opts.cmd || "cargo test", JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), {
    encoding: "utf8",
    env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)),
  });
  const res = {
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [],
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

const NOLOCK = "no Cargo.lock at the plan base";

test("9.0.14 AC3: no Cargo.lock at the plan base gives not_run before any tool call", { skip: !HAVE_PY }, () => {
  // AC3 main: Cargo.lock left out of the base commit and of the judged tree, main AC1 tree
  const x = fixture({ baseLock: null });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith(NOLOCK), x.out.reason);
  assert.deepEqual(x.calls, []);
});

test("9.0.14 AC3: a Cargo.lock added by the judged tree does not stand in for the base lock", { skip: !HAVE_PY }, () => {
  // AC3 boundary: the tree adds Cargo.lock '# tree lock' and the main AC1 src/lib.rs
  const x = fixture({ baseLock: null, treeFiles: { "Cargo.lock": "# tree lock\n", "src/lib.rs": MAIN_LIB } });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith(NOLOCK), x.out.reason);
  assert.deepEqual(x.calls, []);
});

test("9.0.14 AC3: the argument check comes before the lock check", { skip: !HAVE_PY }, () => {
  // AC3 refusal: no base lock and 'cargo test --release' gives the argument reason, no tool call
  const x = fixture({ baseLock: null, cmd: "cargo test --release" });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("unsupported: cargo test argument --release"), x.out.reason);
  assert.deepEqual(x.calls, []);
});

test("9.0.14 AC3 triangulation: another tree and an allowed argument still give the missing-lock reason", { skip: !HAVE_PY }, () => {
  // AC3: the reason does not depend on the tree text or on the cmd (--lib is on the allowlist)
  const x = fixture({ baseLock: null, cmd: "cargo test --lib", treeFiles: { "src/lib.rs": BASE_LIB + "pub fn b() -> i32 {\n    5\n}\n" } });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith(NOLOCK), x.out.reason);
  assert.deepEqual(x.calls, []);
});

test("9.0.14 AC3 triangulation: a base that holds Cargo.lock does not give the missing-lock reason and reaches the tools", { skip: !HAVE_PY }, () => {
  // AC3: the check is on the base blob, so a base lock lets the gate go on to its tool calls
  const x = fixture({ baseLock: "# base lock\n" });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.ok(!(x.out.reason || "").startsWith(NOLOCK), String(x.out.reason));
  assert.ok(x.calls.length > 0, "no tool call was logged");
});
