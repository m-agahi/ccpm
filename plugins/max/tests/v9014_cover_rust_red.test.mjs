// fleet 9.0.14 (yaadgaar #249, max #146-B): the Rust changed-line coverage gate, AC10: a red test step.
// cover_diff.py with a `cargo test` test_cmd in a repo with a root Cargo.toml runs `cargo llvm-cov --no-report test`
// once in the scratch copy of the judged tree. A red step is handled as on the pytest path:
// - the base and tree Cargo.lock blobs differ, or a changed path is named Cargo.toml: not_run, reason starts
//   'tree red with ', no base re-run;
// - else the copy is reset to the base (stripped again, fresh target dir) and the same step runs again: green gives
//   'tree red, base green: the judged tree fails test_cmd in the scratch copy (exit <n>)', red gives
//   'baseline red in scratch copy at the tree and at the base (exit <n>, <m>): the environment';
// - a report step that exits non-zero, or exits 0 and writes no lcov file, after a green test step ends the program with a
//   non-zero exit and no JSON on stdout.
// Every test runs python3 by absolute path with PATH set to a stub-only dir (git linked in, a pass-through bwrap, stub
// cargo, cargo-llvm-cov, rustc and rustup scripts). No real Rust tool runs.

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
const [ENVBIN, GREP, MKDIR, READLINK] = ["env", "grep", "mkdir", "readlink"].map(which);
const SKIP = !HAVE_PY || !GIT || !ENVBIN || !GREP || !MKDIR || !READLINK;

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: lines 4-12 added
const TREE_LIB =
  "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const LCOV =
  "SF:$(pwd)/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:6,1\nDA:7,1\nDA:8,1\nDA:10,0\nDA:11,0\nDA:12,0\nend_of_record\n";

// The standard Rust stub fixture of the plan doc. opts:
//   treeExit / baseExit: exit code of the test step when the copy's src/lib.rs contains 'uncovered' / does not (default 0 / 0)
//   reportExit: exit code of the report step (default 0); noLcov: the report step writes no file
//   treeLock: the judged Cargo.lock; treeToml: the judged root Cargo.toml
//   subToml: a base sub/Cargo.toml with the judged tree adding a line '# x'
//   baseCargoDir: the base holds .cargo/config.toml
function fixture(opts = {}) {
  const d = mkdtempSync(join(tmpdir(), "fleet-rust-red-"));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  const ll = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(ll, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(ll, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(ll, n), 0o755);
  }
  const toml = '[package]\nname = "p"\nversion = "0.1.0"\n';
  writeFileSync(join(wt, "Cargo.toml"), toml);
  writeFileSync(join(wt, "Cargo.lock"), "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  if (opts.subToml) {
    mkdirSync(join(wt, "sub"));
    writeFileSync(join(wt, "sub", "Cargo.toml"), '[package]\nname = "s"\n');
  }
  if (opts.baseCargoDir) {
    mkdirSync(join(wt, ".cargo"));
    writeFileSync(join(wt, ".cargo", "config.toml"), "[build]\n");
  }
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "src", "lib.rs"), TREE_LIB);
  if (opts.treeLock) writeFileSync(join(wt, "Cargo.lock"), opts.treeLock);
  if (opts.treeToml) writeFileSync(join(wt, "Cargo.toml"), opts.treeToml);
  if (opts.subToml) writeFileSync(join(wt, "sub", "Cargo.toml"), '[package]\nname = "s"\n# x\n');
  // the judged tree object, written through a throwaway index
  const idx = join(d, "idx");
  const env = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });
  const log = join(d, "calls.log");
  const state = join(d, "state.log");
  const envlog = join(d, "env.log");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const put = (n, body) => {
    writeFileSync(join(bin, n), "#!/bin/sh\n" + body);
    chmodSync(join(bin, n), 0o755);
  };
  const logCall = (n) => 'echo "' + n + ' $*" >> \'' + log + "'\n" + 'echo "' + n + ' $* | pwd=$(pwd)" >> \'' + envlog + "'\n" + ENVBIN + " >> '" + envlog + "'\n";
  put(
    "cargo",
    logCall("cargo") +
      'case "$1" in\n' +
      "  locate-project) shift; while [ \"$#\" -gt 0 ]; do if [ \"$1\" = --manifest-path ]; then " + READLINK + ' -f "$2"; exit 0; fi; shift; done; exit 1 ;;\n' +
      "  fetch) exit 0 ;;\n" +
      "  llvm-cov)\n" +
      '    case "$2" in\n' +
      "      --version) exit 0 ;;\n" +
      "      --no-report)\n" +
      '        m=no; t=unset; c=no; [ -n "$CARGO_TARGET_DIR" ] && { t=set; [ -e "$CARGO_TARGET_DIR/marker" ] && m=yes; }; [ -e .cargo ] && c=yes\n' +
      '        echo "marker=$m cargoconfig=$c target=$t" >> \'' + state + "'\n" +
      '        [ "$t" = set ] && { ' + MKDIR + ' -p "$CARGO_TARGET_DIR"; : > "$CARGO_TARGET_DIR/marker"; } 2>/dev/null\n' +
      "        if " + GREP + " -q uncovered src/lib.rs; then exit " + (opts.treeExit || 0) + "; else exit " + (opts.baseExit || 0) + "; fi ;;\n" +
      "      report)\n" +
      '        shift 2; f=; while [ "$#" -gt 0 ]; do if [ "$1" = --output-path ]; then f=$2; fi; shift; done\n' +
      "        [ " + (opts.reportExit || 0) + " -ne 0 ] && exit " + (opts.reportExit || 0) + "\n" +
      (opts.noLcov ? "        exit 0 ;;\n" : '        printf "' + LCOV.replace(/\n/g, "\\n") + '" > "$f"; exit 0 ;;\n') +
      "    esac ;;\n" +
      "esac\n" +
      "exit 0\n",
  );
  put("cargo-llvm-cov", "exit 0\n");
  put("rustc", logCall("rustc") + 'if [ "$1" = --print ] && [ "$2" = sysroot ]; then echo \'' + join(d, "sysroot") + "'; exit 0; fi\nexit 0\n");
  put("rustup", logCall("rustup") + "exit 0\n");
  const cmd = opts.cmd || "cargo test";
  const args = [wt, base, tree, cmd, JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), {
    encoding: "utf8",
    env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)),
  });
  let out = null;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    out = null;
  }
  const lines = (f) => (existsSync(f) ? readFileSync(f, "utf8").trim().split("\n") : []);
  const calls = lines(log);
  const res = {
    r,
    out,
    calls,
    testSteps: calls.filter((l) => l === "cargo llvm-cov --no-report test"),
    reports: calls.filter((l) => l.startsWith("cargo llvm-cov report")),
    states: lines(state),
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

const TREE_RED_BASE_GREEN = (n) => "tree red, base green: the judged tree fails test_cmd in the scratch copy (exit " + n + ")";
const BASELINE_RED = (a, b) => "baseline red in scratch copy at the tree and at the base (exit " + a + ", " + b + "): the environment";

// AC10: the tree is red and the base is green: the base re-run decides
test("AC10: a red tree and a green base re-run the test step at the base: tree red, base green", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 1, baseExit: 0 });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: main example, status and the exact reason
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, TREE_RED_BASE_GREEN(1));
  // AC10: two test step lines, no report step
  assert.equal(x.testSteps.length, 2, x.calls.join("\n"));
  assert.equal(x.reports.length, 0, x.calls.join("\n"));
});

test("AC10: tree red, base green carries the tree's exit code (triangulation: exit 3)", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 3, baseExit: 0 });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: the exit code in the reason is the tree's own
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, TREE_RED_BASE_GREEN(3));
  assert.equal(x.testSteps.length, 2, x.calls.join("\n"));
  assert.equal(x.reports.length, 0, x.calls.join("\n"));
});

test("AC10: the base re-run starts from the base: no .cargo dir and an empty target dir", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 1, baseExit: 0, baseCargoDir: true });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.reason, TREE_RED_BASE_GREEN(1));
  // AC10: the copy is stripped again and the target dir is fresh at the second run
  assert.deepEqual(x.states, ["marker=no cargoconfig=no target=set", "marker=no cargoconfig=no target=set"]);
});

test("AC10: a red tree and a red base: baseline red in scratch copy, both exit codes", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 2, baseExit: 2 });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: failure example, always exit 2
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, BASELINE_RED(2, 2));
  assert.equal(x.testSteps.length, 2, x.calls.join("\n"));
  assert.equal(x.reports.length, 0, x.calls.join("\n"));
});

test("AC10: baseline red names the tree's and the base's own exit code (triangulation: 5, 7)", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 5, baseExit: 7 });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: the two codes differ and come in tree, base order
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, BASELINE_RED(5, 7));
  assert.equal(x.testSteps.length, 2, x.calls.join("\n"));
});

test("AC10: a moved Cargo.lock and a red tree: tree red with, no base re-run", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 1, baseExit: 0, treeLock: "# tree lock\n" });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: boundary, the lock blobs differ
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("tree red with "), x.out.reason);
  assert.equal(x.testSteps.length, 1, x.calls.join("\n"));
  assert.equal(x.reports.length, 0, x.calls.join("\n"));
});

test("AC10: a changed root Cargo.toml and a red tree: tree red with (triangulation: lock unchanged, exit 3)", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 3, baseExit: 0, treeToml: '[package]\nname = "p"\nversion = "0.2.0"\n' });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: a changed path named Cargo.toml, any depth
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("tree red with "), x.out.reason);
  assert.equal(x.testSteps.length, 1, x.calls.join("\n"));
});

test("AC10: a changed sub/Cargo.toml and a red tree: tree red with, one test step", { skip: SKIP }, () => {
  const x = fixture({ treeExit: 1, baseExit: 0, subToml: true });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC10: boundary, the changed Cargo.toml is not at the root, the lock is unchanged
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("tree red with "), x.out.reason);
  assert.equal(x.testSteps.length, 1, x.calls.join("\n"));
});

test("AC10: a green test step and a report step that exits 4: non-zero exit, no JSON on stdout", { skip: SKIP }, () => {
  const x = fixture({ reportExit: 4 });
  // AC10: failure example, the report step is red
  assert.notEqual(x.r.status, 0);
  assert.equal(x.r.stdout, "");
  assert.equal(x.reports.length, 1, x.calls.join("\n"));
});

test("AC10: a report step that exits 9 also ends the program (triangulation)", { skip: SKIP }, () => {
  const x = fixture({ reportExit: 9 });
  // AC10: any non-zero report exit
  assert.notEqual(x.r.status, 0);
  assert.equal(x.r.stdout, "");
});

test("AC10: a green test step and a report step that exits 0 with no lcov file: non-zero exit, no JSON", { skip: SKIP }, () => {
  const x = fixture({ noLcov: true });
  // AC10: failure example, the report step writes no file
  assert.notEqual(x.r.status, 0);
  assert.equal(x.r.stdout, "");
  assert.equal(x.reports.length, 1, x.calls.join("\n"));
});
