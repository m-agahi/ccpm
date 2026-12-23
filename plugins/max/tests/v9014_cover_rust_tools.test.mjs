// max 9.0.14 (yaadgaar #249, child B of #146), AC9: a missing Rust coverage tool is not_run with a clear reason,
// never a silent pass.
// - the three checks run in this order before any tool call: cargo, cargo-llvm-cov, rustc (each `which` on the
//   cleaned PATH); the first missing one wins, and no stub is called (the calls log stays empty);
// - a sandboxed `cargo llvm-cov --version` that exits non-zero: not_run, reason starts
//   `no coverage tool: cargo llvm-cov --version exit <n>`, and no test step follows.
//
// Fixture: the standard Rust stub fixture of the plan doc, with the main AC1 tree.
// dont_care: the --version timeout (a stub cannot hang for the deadline in a unit test).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const SCRIPTS = join(HERE, "..", "scripts");
const PROG = join(SCRIPTS, "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const ENVBIN = which("env");
const REALPATH = which("realpath");

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: lines 4-12 added
const MAIN_LIB = BASE_LIB + "\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const LCOV = ["DA:1,1", "DA:2,1", "DA:3,1", "DA:6,1", "DA:7,1", "DA:8,1", "DA:10,0", "DA:11,0", "DA:12,0"];

// opts: {cmd, omit: [stub names left out of <d>/bin], versionExit}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014-ac9-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  const lib = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(lib, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(lib, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(lib, n), 0o755);
  }
  writeFileSync(join(wt, "Cargo.toml"), '[package]\nname = "p"\nversion = "0.1.0"\n');
  writeFileSync(join(wt, "Cargo.lock"), "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "src", "lib.rs"), MAIN_LIB);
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
  const logLine = (name) => 'echo "' + name + ' $*" >> \'' + log + "'\n" + 'echo "' + name + ' $* | pwd=$PWD" >> \'' + envlog + "'\n" + ENVBIN + " >> '" + envlog + "'\n";
  const stub = (name, body) => {
    if ((opts.omit || []).includes(name)) return;
    writeFileSync(join(bin, name), "#!/bin/sh\n" + logLine(name) + body);
    chmodSync(join(bin, name), 0o755);
  };
  const versionExit = opts.versionExit === undefined ? 0 : opts.versionExit;
  stub(
    "cargo",
    'case "$1" in\n' +
      "  locate-project) while [ \"$1\" != \"--manifest-path\" ]; do shift; done; " + REALPATH + ' "$2"; exit 0;;\n' +
      "  fetch) exit 0;;\n" +
      '  llvm-cov) case "$2" in\n' +
      "    --version) exit " + versionExit + ";;\n" +
      "    --no-report) exit 0;;\n" +
      '    report) while [ "$1" != "--output-path" ]; do shift; done; ' +
      "printf 'SF:%s/src/lib.rs\\n" + LCOV.join("\\n") + "\\nend_of_record\\n' \"$PWD\" > \"$2\"; exit 0;;\n" +
      "  esac;;\n" +
      "esac\nexit 0\n",
  );
  stub("cargo-llvm-cov", "exit 0\n");
  stub("rustc", "printf '%s\\n' '" + join(d, "sysroot") + "'\nexit 0\n");
  stub("rustup", "exit 0\n");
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

const MISSING = [
  // AC9: given no cargo stub, the reason names cargo
  [["cargo"], "no coverage tool: cargo is not on PATH"],
  // AC9: given no cargo-llvm-cov stub, the reason names cargo-llvm-cov
  [["cargo-llvm-cov"], "no coverage tool: cargo-llvm-cov is not on PATH"],
  // AC9: given no rustc stub, the reason names rustc
  [["rustc"], "no coverage tool: rustc is not on PATH"],
  // AC9 boundary: none of the three: the first check (cargo) wins
  [["cargo", "cargo-llvm-cov", "rustc"], "no coverage tool: cargo is not on PATH"],
  // AC9 boundary: cargo present, the other two missing: cargo-llvm-cov is checked before rustc
  [["cargo-llvm-cov", "rustc"], "no coverage tool: cargo-llvm-cov is not on PATH"],
  // AC9 triangulation: cargo and rustc missing, cargo-llvm-cov present: cargo still wins
  [["cargo", "rustc"], "no coverage tool: cargo is not on PATH"],
];

for (const [omit, reason] of MISSING) {
  test("9.0.14 #249 AC9: missing " + omit.join(" + ") + " is not_run '" + reason + "' and no tool is called", { skip: !HAVE_PY }, () => {
    const x = fixture({ omit });
    assert.equal(x.r.status, 0, x.r.stderr);
    // AC9: status not_run, the exact reason
    assert.equal(x.out.status, "not_run");
    assert.equal(x.out.reason, reason);
    // AC9: the calls log is empty (the checks run before any tool call)
    assert.deepEqual(x.calls, []);
  });
}

test("9.0.14 #249 AC9 triangulation: an allowlisted argument form changes nothing, the missing tool still gives the exact reason", { skip: !HAVE_PY }, () => {
  const x = fixture({ omit: ["cargo-llvm-cov"], cmd: "cargo test --lib" });
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, "no coverage tool: cargo-llvm-cov is not on PATH");
  assert.deepEqual(x.calls, []);
});

for (const n of [3, 7]) {
  test("9.0.14 #249 AC9: a sandboxed `cargo llvm-cov --version` that exits " + n + " is not_run and no test step follows", { skip: !HAVE_PY }, () => {
    const x = fixture({ versionExit: n });
    assert.equal(x.r.status, 0, x.r.stderr);
    // AC9: status not_run, the reason starts with the version exit
    assert.equal(x.out.status, "not_run");
    assert.ok(x.out.reason.startsWith("no coverage tool: cargo llvm-cov --version exit " + n), x.out.reason);
    // AC9: the version probe did run, and no test step follows it
    assert.ok(x.calls.some((c) => c === "cargo llvm-cov --version"), x.calls.join("\n"));
    assert.ok(!x.calls.some((c) => c.startsWith("cargo llvm-cov --no-report")), x.calls.join("\n"));
    assert.ok(!x.calls.some((c) => c.startsWith("cargo llvm-cov report")), x.calls.join("\n"));
  });
}
