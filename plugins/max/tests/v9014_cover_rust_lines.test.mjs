// max 9.0.14 (yaadgaar #249, child B of #146): the Rust branch of cover_diff.py (cmd `cargo test`, root Cargo.toml).
// AC1 (B1): the findings are exactly the added lines of changed production .rs files whose lcov DA counts are all 0.
// - A covered line, and an added line with no DA entry (blank or a // comment), is never a finding.
// - lcov SF paths are made relative to the copy; a path outside the copy is ignored; records of one file merge.
// - A changed .rs file with no record: every added line that is not blank and does not start with // is a finding
//   (an attribute line #[...] counts).
// Stub cargo, cargo-llvm-cov-less `cargo llvm-cov`, rustc and rustup run on a stub-only PATH behind the pass-through bwrap.
//
// dont_care: the order of keys in the JSON object; stderr text; realpath or copy path string for SF paths.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const ENVBIN = which("env");
const CAT = which("cat");
const READLINK = which("readlink");

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: lines 4-12 added
const MAIN_LIB = BASE_LIB + "\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const rec = (sf, da) => "SF:" + sf + "\n" + da.map(([l, c]) => "DA:" + l + "," + c).join("\n") + "\nend_of_record\n";
const MAIN_DA = [[1, 1], [2, 1], [3, 1], [6, 1], [7, 1], [8, 1], [10, 0], [11, 0], [12, 0]];
// "@PWD@" in a canned lcov becomes the stub's own pwd
const lib = (da) => rec("@PWD@/src/lib.rs", da);

// opts: {lib (judged src/lib.rs), files ({path: text} added in the judged tree), lcov (canned text)}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014a-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  writeFileSync(join(wt, "Cargo.toml"), '[package]\nname = "p"\nversion = "0.1.0"\n');
  writeFileSync(join(wt, "Cargo.lock"), "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "src", "lib.rs"), opts.lib === undefined ? MAIN_LIB : opts.lib);
  for (const [p, t] of Object.entries(opts.files || {})) {
    mkdirSync(dirname(join(wt, p)), { recursive: true });
    writeFileSync(join(wt, p), t);
  }
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const log = join(d, "calls.log");
  const envlog = join(d, "env.log");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const sysbin = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(sysbin, { recursive: true });
  for (const t of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(sysbin, t), "#!/bin/sh\nexit 0\n");
    chmodSync(join(sysbin, t), 0o755);
  }
  const head = (n) => "#!/bin/sh\necho \"" + n + " $*\" >> '" + log + "'\n(echo \"" + n + " $* | pwd=$PWD\"; " + ENVBIN + ") >> '" + envlog + "'\n";
  const lcov = (opts.lcov === undefined ? lib(MAIN_DA) : opts.lcov).replace(/@PWD@/g, "${PWD}");
  writeFileSync(
    join(bin, "cargo"),
    head("cargo") +
      'case "$1" in\n' +
      "  locate-project) while [ \"$1\" != \"--manifest-path\" ]; do shift; done; " + READLINK + ' -f "$2"; exit 0;;\n' +
      "  fetch) exit 0;;\n" +
      "  llvm-cov) case \"$2\" in\n" +
      "    --version) exit 0;;\n" +
      "    --no-report) exit 0;;\n" +
      "    report) while [ \"$1\" != \"--output-path\" ]; do shift; done; " + CAT + ' > "$2" <<LCOV_EOF\n' + lcov + "LCOV_EOF\n      exit 0;;\n" +
      "  esac;;\n" +
      "esac\nexit 0\n",
  );
  writeFileSync(join(bin, "cargo-llvm-cov"), head("cargo-llvm-cov") + "exit 0\n");
  writeFileSync(join(bin, "rustc"), head("rustc") + 'if [ "$1" = "--print" ] && [ "$2" = "sysroot" ]; then echo \'' + join(d, "sysroot") + "'; fi\nexit 0\n");
  writeFileSync(join(bin, "rustup"), head("rustup") + "exit 0\n");
  for (const t of ["cargo", "cargo-llvm-cov", "rustc", "rustup"]) chmodSync(join(bin, t), 0o755);

  const args = [wt, base, tree, opts.cmd || "cargo test", JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), {
    encoding: "utf8",
    env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)),
  });
  const res = { r, out: r.status === 0 ? JSON.parse(r.stdout) : null };
  rmSync(d, { recursive: true, force: true });
  return res;
}

function check(x, status, findings, reason) {
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, status, JSON.stringify(x.out));
  assert.deepEqual(x.out.findings, findings, JSON.stringify(x.out));
  assert.equal(x.out.reason, reason, JSON.stringify(x.out));
}

test("AC1: main tree: only the uncovered added lines 10-12 are findings", { skip: !HAVE_PY }, () => {
  // AC1: lines 4, 5 and 9 (no DA) and 6-8 (covered) are not findings
  check(fixture(), "ran", [{ path: "src/lib.rs", lines: [10, 11, 12] }], "3 uncovered added line(s) in 1 file(s)");
});

test("AC1: triangulation: a different tree and lcov give the lines the lcov marks 0", { skip: !HAVE_PY }, () => {
  // AC1: added lines 4-6; DA:4 covered, DA:5 and DA:6 zero -> [5, 6]
  const x = fixture({ lib: BASE_LIB + "pub fn x() -> i32 {\n    9\n}\n", lcov: lib([[1, 1], [2, 1], [3, 1], [4, 1], [5, 0], [6, 0]]) });
  check(x, "ran", [{ path: "src/lib.rs", lines: [5, 6] }], "2 uncovered added line(s) in 1 file(s)");
});

test("AC1: two records of one file are merged: a line is uncovered only when every count is 0", { skip: !HAVE_PY }, () => {
  // AC1: first record DA:10,0 11,0 12,0; second DA:10,1 11,0 12,0 -> [11, 12]
  const lcov = lib([[10, 0], [11, 0], [12, 0]]) + lib([[10, 1], [11, 0], [12, 0]]);
  check(fixture({ lcov }), "ran", [{ path: "src/lib.rs", lines: [11, 12] }], "2 uncovered added line(s) in 1 file(s)");
  // AC1: triangulation: a second record that covers 11 and 12 and leaves 10 at 0
  const lcov2 = lib([[10, 0], [11, 0], [12, 0]]) + lib([[10, 0], [11, 1], [12, 1]]);
  check(fixture({ lcov: lcov2 }), "ran", [{ path: "src/lib.rs", lines: [10] }], "1 uncovered added line(s) in 1 file(s)");
  // AC1: covered record first, zero record last: line 10 stays covered (merge, not last-record-wins)
  const lcov3 = lib([[10, 1], [11, 0], [12, 0]]) + lib([[10, 0], [11, 0], [12, 0]]);
  check(fixture({ lcov: lcov3 }), "ran", [{ path: "src/lib.rs", lines: [11, 12] }], "2 uncovered added line(s) in 1 file(s)");
});

test("AC1: an lcov record for a path outside the copy is ignored", { skip: !HAVE_PY }, () => {
  // AC1: the SF:/elsewhere/src/lib.rs record (DA:6,0 DA:7,0) adds no line 6 or 7
  const lcov = lib(MAIN_DA) + rec("/elsewhere/src/lib.rs", [[6, 0], [7, 0]]);
  check(fixture({ lcov }), "ran", [{ path: "src/lib.rs", lines: [10, 11, 12] }], "3 uncovered added line(s) in 1 file(s)");
  // AC1: triangulation: an outside record that marks line 10 covered does not hide the uncovered line 10
  const lcov2 = lib(MAIN_DA) + rec("/elsewhere/src/lib.rs", [[10, 5], [11, 5]]);
  check(fixture({ lcov: lcov2 }), "ran", [{ path: "src/lib.rs", lines: [10, 11, 12] }], "3 uncovered added line(s) in 1 file(s)");
});

test("AC1: a changed .rs file with no record: every non-blank, non-// added line is a finding", { skip: !HAVE_PY }, () => {
  // AC1: src/extra.rs 'pub fn e() {}' / '' / '// c' / '#[inline]' / 'fn f() {}' -> [1, 4, 5]
  const files = { "src/extra.rs": "pub fn e() {}\n\n// c\n#[inline]\nfn f() {}\n" };
  check(
    fixture({ files }),
    "ran",
    [{ path: "src/extra.rs", lines: [1, 4, 5] }, { path: "src/lib.rs", lines: [10, 11, 12] }],
    "6 uncovered added line(s) in 2 file(s)",
  );
  // AC1: triangulation: another file, lib.rs fully covered
  const files2 = { "src/more.rs": "\n\nfn g() {}\n" };
  check(fixture({ files: files2, lcov: lib([[10, 1], [11, 1], [12, 1]]) }), "ran", [{ path: "src/more.rs", lines: [3] }], "1 uncovered added line(s) in 1 file(s)");
});

test("AC1: every executable added line covered: status ran, no findings, reason null", { skip: !HAVE_PY }, () => {
  // AC1: DA:10,1 DA:11,1 DA:12,1
  check(fixture({ lcov: lib([[10, 1], [11, 1], [12, 1]]) }), "ran", [], null);
});
