// max 9.0.14 (yaadgaar #249, child B of #146) AC12: changed files that cargo llvm-cov does not measure.
// - A changed .rs path with a tests, examples or benches dir segment, or named build.rs, is named in the reason
//   and does not change the status.
// - A changed .py (or other CODE) file is listed 'not measured (not rust): <paths>' and makes the status partial.
// - No added line in a production .rs file: status ran (partial with other-language files), the reason
//   'no added line in a production .rs file', and no cargo or rustc call.
// - Reason order: uncovered part or no-added-line part; tests part; not-rust part; each list sorted, ', ' joined.
//
// dont_care: I/O failure paths (this step reads git diff output only).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const ENVB = which("env");
const MKDIR = which("mkdir");

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the stub cargo: locate-project prints the realpath of its manifest, fetch, --version and test exit 0,
// report writes the canned lcov with @PWD@ replaced by its own pwd
const CARGO = (log, envlog, lcov) => {
  // shell builtins only: the stub PATH holds no realpath or sed
  const fmt = lcov.replace(/@PWD@/g, "%s").replace(/'/g, "'\\''").replace(/\n/g, "\\n");
  const nps = (lcov.match(/@PWD@/g) || []).length;
  const pw = Array(nps).fill('"$(pwd)"').join(" ");
  return (
  "#!/bin/sh\n" +
  'echo "cargo $*" >> \'' + log + "'\n" +
  'echo "cargo $* | pwd=$(pwd)" >> \'' + envlog + "'; " + ENVB + " >> '" + envlog + "'\n" +
  'case "$1" in\n' +
  '  locate-project) while [ $# -gt 0 ]; do [ "$1" = --manifest-path ] && { printf \'%s/%s\\n\' "$(cd "${2%/*}" && pwd -P)" "${2##*/}"; exit 0; }; shift; done; exit 1;;\n' +
  "  fetch) exit 0;;\n" +
  "  llvm-cov) shift; case \"$1\" in\n" +
  "    --version) exit 0;;\n" +
  "    --no-report) exit 0;;\n" +
  '    report) while [ $# -gt 0 ]; do [ "$1" = --output-path ] && { \'' + MKDIR + '\' -p "${2%/*}"; printf \'' + fmt + '\' ' + pw + ' > "$2"; exit 0; }; shift; done; exit 1;;\n' +
  "  esac;;\n" +
  "esac\nexit 0\n"
  );
};

// opts: {tree: {path: text} (written over the base), lcov (canned records, @PWD@ for the pwd)}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  const sysbin = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(sysbin, { recursive: true });
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  writeFileSync(join(wt, "Cargo.toml"), '[package]\nname = "p"\nversion = "0.1.0"\n');
  writeFileSync(join(wt, "Cargo.lock"), "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  for (const [p, t] of Object.entries(opts.tree || {})) {
    mkdirSync(dirname(join(wt, p)), { recursive: true });
    writeFileSync(join(wt, p), t);
  }
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(sysbin, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(sysbin, n), 0o755);
  }
  const log = join(d, "calls.log");
  const envlog = join(d, "env.log");
  const lcovf = join(d, "canned.lcov");
  writeFileSync(lcovf, opts.lcov || "");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const stubs = {
    cargo: CARGO(log, envlog, opts.lcov || ""),
    "cargo-llvm-cov": 'echo "cargo-llvm-cov $*" >> \'' + log + "'\nexit 0\n",
    rustc: 'echo "rustc $*" >> \'' + log + "'\n" + 'case "$1 $2" in "--print sysroot") echo \'' + join(d, "sysroot") + "';; esac\nexit 0\n",
    rustup: 'echo "rustup $*" >> \'' + log + "'\nexit 0\n",
  };
  for (const [n, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, n), n === "cargo" ? body : "#!/bin/sh\n" + body);
    chmodSync(join(bin, n), 0o755);
  }
  const args = [wt, base, tree, "cargo test", JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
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

const opt = { skip: !HAVE_PY };
const LCOV4 = "SF:@PWD@/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:4,1\nend_of_record\n";
const LIB4 = BASE_LIB + "pub fn b() -> i32 { 2 }\n";
const NOTM = "not measured (tests, examples, benches or build.rs): ";

test("AC12 main: only tests/, examples/ and build.rs files changed: ran, named in the reason, no cargo or rustc call", opt, () => {
  const x = fixture({ tree: { "tests/it.rs": "fn t() {}\n", "examples/demo.rs": "fn main() {}\n", "build.rs": "fn main() {}\n" } });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC12: status ran, no finding, reason exactly the two parts
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, "no added line in a production .rs file; " + NOTM + "build.rs, examples/demo.rs, tests/it.rs");
  assert.deepEqual(x.calls, []);
});

// review H2: a tests dir and build.rs count only directly under a crate root (here the workspace member crates/a)
test("AC12 triangulation of main: another set of files, sorted, a tests dir under a member crate root", opt, () => {
  const x = fixture({ tree: { "crates/a/Cargo.toml": '[package]\nname = "a"\n', "crates/a/tests/other.rs": "fn t() {}\n", "benches/x.rs": "fn b() {}\n", "crates/a/build.rs": "fn main() {}\n" } });
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, "no added line in a production .rs file; " + NOTM + "benches/x.rs, crates/a/build.rs, crates/a/tests/other.rs");
  assert.deepEqual(x.calls, []);
});

test("AC12 example 2: an added production line plus a .py file: partial, 'not measured (not rust)'", opt, () => {
  const x = fixture({ tree: { "src/lib.rs": LIB4, "tool.py": "x = 1\n" }, lcov: LCOV4 });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC12: the .py file makes the status partial and is the whole reason
  assert.equal(x.out.status, "partial", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, "not measured (not rust): tool.py");
});

test("AC12 triangulation of example 2: two .py files sorted and joined", opt, () => {
  const x = fixture({ tree: { "src/lib.rs": LIB4, "z.py": "x = 1\n", "a/b.py": "y = 2\n" }, lcov: LCOV4 });
  assert.equal(x.out.status, "partial", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, "not measured (not rust): a/b.py, z.py");
});

test("AC12 boundary: only a .py file and a README.md changed: partial, 'no added line' then 'not rust', no call", opt, () => {
  const x = fixture({ tree: { "tool.py": "x = 1\n", "README.md": "# r\n" } });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC12: README.md is not a code file and is not named
  assert.equal(x.out.status, "partial", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, "no added line in a production .rs file; not measured (not rust): tool.py");
  assert.deepEqual(x.calls, []);
});

test("AC12 boundary: an added production line plus benches/b.rs: ran, the bench file named", opt, () => {
  const x = fixture({ tree: { "src/lib.rs": LIB4, "benches/b.rs": "fn b() {}\n" }, lcov: LCOV4 });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC12: a benches file does not change the status
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, NOTM + "benches/b.rs");
});

test("AC12 boundary: only deleted lines in src/lib.rs: ran, 'no added line in a production .rs file', no call", opt, () => {
  const x = fixture({ tree: { "src/lib.rs": "pub fn a() -> i32 {\n" } });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC12: a deletion adds no line
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.deepEqual(x.out.findings, []);
  assert.equal(x.out.reason, "no added line in a production .rs file");
  assert.deepEqual(x.calls, []);
});

test("AC12 triangulation of the reason order: uncovered part, tests part, not-rust part, joined by '; '", opt, () => {
  const lcov = "SF:@PWD@/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:4,0\nend_of_record\n";
  const x = fixture({ tree: { "src/lib.rs": LIB4, "tests/it.rs": "fn t() {}\n", "tool.py": "x = 1\n" }, lcov });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "partial", x.out.reason);
  assert.deepEqual(x.out.findings, [{ path: "src/lib.rs", lines: [4] }]);
  assert.equal(x.out.reason, "1 uncovered added line(s) in 1 file(s); " + NOTM + "tests/it.rs; not measured (not rust): tool.py");
});
