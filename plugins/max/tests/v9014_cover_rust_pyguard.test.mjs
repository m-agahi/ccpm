// max 9.0.14 #146-B, AC6 (B6 guard): the Rust coverage branch must not change the pytest path or the
// reasons of a repo with no root Cargo.toml. The fixture is the v800_coverage.test.mjs python fixture
// (pkg/mod.py base 2 lines, the judged tree adds lines 3-9, tests/test_mod.py excluded, stub pytest and
// coverage, canned coverage json executed [1,2,5,6,7] missing [9]), plus stub cargo and rustc that log
// every call to a separate log. Every case here passes on today's code (guards_existing).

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
const [WC, TR, CP] = ["wc", "tr", "cp"].map(which);

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
const BASE_MOD = "def f(x):\n    return x\n";
const NEW_MOD = "def f(x):\n    return x\n\n\ndef g(x):\n    if x:\n        return 1\n    # a comment\n    return 2\n";
const CARGO_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const CARGO_LOCK = "# base lock\n";

// opts: cmd, cargo (base commit holds a root Cargo.toml and Cargo.lock), cov (canned coverage json files map)
function fixture(opts = {}) {
  const d = mkdtempSync(join(tmpdir(), "fleet-ac6-"));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "pkg"), { recursive: true });
  mkdirSync(join(wt, "tests"));
  mkdirSync(bin);
  writeFileSync(join(wt, "pkg", "mod.py"), BASE_MOD);
  writeFileSync(join(wt, "tests", "test_mod.py"), "def test_f():\n    pass\n");
  if (opts.cargo) {
    writeFileSync(join(wt, "Cargo.toml"), CARGO_TOML);
    writeFileSync(join(wt, "Cargo.lock"), CARGO_LOCK);
  }
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "pkg", "mod.py"), NEW_MOD);
  writeFileSync(join(wt, "tests", "test_mod.py"), "def test_f():\n    pass\n\n\ndef test_g():\n    pass\n");
  const idx = join(d, "idx");
  const env = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });
  const log = join(d, "calls.log");
  const rustlog = join(d, "rust.log");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const put = (n, body) => {
    writeFileSync(join(bin, n), "#!/bin/sh\n" + body);
    chmodSync(join(bin, n), 0o755);
  };
  put("pytest", 'echo "pytest $* lines=$(' + WC + ' -l < pkg/mod.py | ' + TR + ' -d \' \')" >> \'' + log + "'\nexit 0\n");
  // cargo and rustc stubs: log every call to their own file and to the shared calls log
  for (const n of ["cargo", "rustc", "cargo-llvm-cov"]) put(n, 'echo "' + n + ' $*" >> \'' + rustlog + "'\necho \"" + n + ' $*" >> \'' + log + "'\nexit 0\n");
  writeFileSync(join(d, "cov.json"), JSON.stringify({ meta: {}, files: opts.cov || { "pkg/mod.py": { executed_lines: [1, 2, 5, 6, 7], missing_lines: [9], excluded_lines: [] } } }));
  put(
    "coverage",
    'echo "coverage $*" >> \'' + log + "'\n" +
      'case "$1" in\n' +
      "  --version) exit 0 ;;\n" +
      "  run) exit 0 ;;\n" +
      '  json) while [ "$1" != "-o" ]; do shift; done; ' + CP + " '" + join(d, "cov.json") + "' \"$2\" ;;\n" +
      "esac\n",
  );
  const args = [wt, base, tree, opts.cmd, JSON.stringify({ TZ: "UTC" }), JSON.stringify(["tests/test_mod.py"])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), { encoding: "utf8", env: Object.assign({ PATH: bin }, bwrapOk(bin)) });
  const res = {
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [],
    rust: existsSync(rustlog) ? readFileSync(rustlog, "utf8").trim().split("\n") : [],
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}
const unsupported = (cmd) => "unsupported: the coverage gate runs a pytest test_cmd only (got " + cmd + ")";
const noRust = (x) => {
  assert.deepEqual(x.rust, [], "no cargo or rustc call");
  assert.deepEqual(x.calls.filter((c) => /^(cargo|rustc)/.test(c)), []);
};

test("AC6: a python repo with no Cargo.toml keeps today's exact reason for 'cargo test'; no cargo or rustc runs", { skip: !HAVE_PY }, () => {
  // AC6: example 1, cargo test with no Cargo.toml
  const x = fixture({ cmd: "cargo test" });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, unsupported("cargo test"));
  noRust(x);
  // AC6: triangulation, another non-pytest command gets its own name in the same reason
  const y = fixture({ cmd: "npm test" });
  assert.equal(y.out.status, "not_run");
  assert.equal(y.out.reason, unsupported("npm test"));
  noRust(y);
});

test("AC6: a python repo with no Cargo.toml keeps today's exact reason for 'make test'", { skip: !HAVE_PY }, () => {
  // AC6: example 2, make test with no Cargo.toml
  const x = fixture({ cmd: "make test" });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.equal(x.out.reason, unsupported("make test"));
  noRust(x);
});

test("AC6: a pytest cmd gives today's findings in a repo with a root Cargo.toml and Cargo.lock; no cargo or rustc runs", { skip: !HAVE_PY }, () => {
  // AC6: example 3, pytest with Cargo.toml and Cargo.lock at the base
  const x = fixture({ cmd: "pytest -q <paths>", cargo: true });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", x.out.reason);
  assert.deepEqual(x.out.findings, [{ path: "pkg/mod.py", lines: [9] }]);
  assert.equal(x.out.reason, "1 uncovered added line(s) in 1 file(s)");
  noRust(x);
  // AC6: triangulation, a fully covered report in the same repo gives no finding and a null reason
  const y = fixture({ cmd: "pytest -q <paths>", cargo: true, cov: { "pkg/mod.py": { executed_lines: [1, 2, 5, 6, 7, 9], missing_lines: [], excluded_lines: [] } } });
  assert.equal(y.out.status, "ran", y.out.reason);
  assert.deepEqual(y.out.findings, []);
  assert.equal(y.out.reason, null);
  noRust(y);
});
