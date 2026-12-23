// max 9.0.14 (yaadgaar #249, child B of #146), AC5 (B5): in a Rust repo (Cargo.toml at the judged tree root) the
// coverage gate runs only a `cargo test` test_cmd, with only allowlisted arguments:
// - a test_cmd that is neither a pytest shape nor `cargo test`: not_run, the exact "unsupported: the coverage gate
//   runs only a cargo test test_cmd in a Rust repo (Cargo.toml at the root) (got <cmd>)" reason, no tool runs.
// - a cargo test token outside the allowlist: not_run, "unsupported: cargo test argument <token>", no tool runs.
// - allowed tokens reach the test step in order as `cargo llvm-cov --no-report test <tokens>`; <paths> is dropped.
//
// dont_care: the text in parentheses after the token in an argument refusal; I/O failure paths.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const PY = spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
const SH = which("sh");

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const CARGO_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
const NEW_LIB = "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";

function stub(bin, name, body) {
  writeFileSync(join(bin, name), "#!" + SH + "\n" + body);
  chmodSync(join(bin, name), 0o755);
}

// the standard Rust stub fixture of the plan doc (the main AC1 tree); returns the gate output and the calls log
function run(cmd) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014-ac5-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  writeFileSync(join(wt, "Cargo.toml"), CARGO_TOML);
  writeFileSync(join(wt, "Cargo.lock"), "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), BASE_LIB);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "src", "lib.rs"), NEW_LIB);
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const log = join(d, "calls.log");
  const sysbin = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(sysbin, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(sysbin, n), "#!" + SH + "\nexit 0\n");
    chmodSync(join(sysbin, n), 0o755);
  }
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  stub(
    bin,
    "cargo",
    'echo "cargo $*" >> \'' + log + "'\n" +
      'case "$1" in\n' +
      "  locate-project) while [ $# -gt 0 ]; do if [ \"$1\" = --manifest-path ]; then echo \"$2\"; fi; shift; done; exit 0;;\n" +
      "  fetch) exit 0;;\n" +
      "  llvm-cov) if [ \"$2\" = report ]; then while [ $# -gt 0 ]; do if [ \"$1\" = --output-path ]; then out=$2; fi; shift; done;\n" +
      '    printf "SF:%s/src/lib.rs\\nDA:1,1\\nDA:2,1\\nDA:3,1\\nDA:6,1\\nDA:7,1\\nDA:8,1\\nDA:10,0\\nDA:11,0\\nDA:12,0\\nend_of_record\\n" "$PWD" > "$out"; fi; exit 0;;\n' +
      "esac\nexit 0\n",
  );
  stub(bin, "cargo-llvm-cov", 'echo "cargo-llvm-cov $*" >> \'' + log + "'\nexit 0\n");
  stub(bin, "rustc", 'echo "rustc $*" >> \'' + log + "'\n" + 'if [ "$1" = --print ]; then echo \'' + join(d, "sysroot") + "'; fi\nexit 0\n");
  stub(bin, "rustup", 'echo "rustup $*" >> \'' + log + "'\nexit 0\n");

  const args = [wt, base, tree, cmd, JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), { encoding: "utf8", env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)) });
  const res = {
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [],
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

const PREFIX = "unsupported: the coverage gate runs only a cargo test test_cmd in a Rust repo";
const skip = { skip: !GIT };

function refused(cmd, reasonStart) {
  const x = run(cmd);
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run", JSON.stringify(x.out));
  assert.ok(String(x.out.reason).startsWith(reasonStart), "reason: " + x.out.reason);
  assert.deepEqual(x.calls, [], "no tool runs");
  return x;
}

test("9.0.14 AC5: `make test` in a Rust repo gives the exact unsupported reason and runs no tool", skip, () => {
  // AC5: make test, exact reason text
  const x = refused("make test", PREFIX);
  assert.equal(x.out.reason, PREFIX + " (Cargo.toml at the root) (got make test)");
  // AC5 triangulation: another command shape names itself in the reason
  const y = refused("cargo bench", PREFIX);
  assert.equal(y.out.reason, PREFIX + " (Cargo.toml at the root) (got cargo bench)");
});

test("9.0.14 AC5: `cargo nextest run` is refused with the Rust-repo reason and runs no tool", skip, () => {
  // AC5: cargo nextest run
  refused("cargo nextest run", PREFIX);
  // AC5 triangulation: a nextest-like command with arguments
  refused("cargo nextest run --workspace", PREFIX);
});

test("9.0.14 AC5: cargo test arguments outside the allowlist are refused by token and run no tool", skip, () => {
  // AC5: --release
  refused("cargo test --release", "unsupported: cargo test argument --release");
  // AC5: -- --nocapture
  refused("cargo test -- --nocapture", "unsupported: cargo test argument --nocapture");
  // AC5 triangulation: another token outside the list, before and after `--`
  refused("cargo test --bogus", "unsupported: cargo test argument --bogus");
  refused("cargo test -- a::b --ignored", "unsupported: cargo test argument --ignored");
});

test("9.0.14 AC5: `-p` with no package name is refused (boundary)", skip, () => {
  // AC5: cargo test -p
  const x = run("cargo test -p");
  assert.equal(x.out.status, "not_run", JSON.stringify(x.out));
  assert.ok(String(x.out.reason).startsWith("unsupported: cargo test argument -p"), "reason: " + x.out.reason);
  // AC5 triangulation: --test with no name
  const y = run("cargo test --test");
  assert.equal(y.out.status, "not_run", JSON.stringify(y.out));
  assert.ok(String(y.out.reason).startsWith("unsupported: cargo test argument --test"), "reason: " + y.out.reason);
});

test("9.0.14 AC5: a 65-character package name is refused (boundary)", skip, () => {
  // AC5: -p followed by 'a' and 64 'b' characters
  const name = "a" + "b".repeat(64);
  assert.equal(name.length, 65);
  const x = run("cargo test -p " + name);
  assert.equal(x.out.status, "not_run", JSON.stringify(x.out));
  assert.ok(String(x.out.reason).startsWith("unsupported: cargo test argument "), "reason: " + x.out.reason);
  assert.deepEqual(x.calls, []);
});

test("9.0.14 AC5: allowed tokens reach the test step in order", skip, () => {
  // AC5: main example
  const x = run("cargo test --all-features --test t1 -- a::b --exact");
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", JSON.stringify(x.out));
  assert.ok(x.calls.includes("cargo llvm-cov --no-report test --all-features --test t1 -- a::b --exact"), x.calls.join("\n"));
  // AC5 triangulation: other allowed tokens, other order
  const y = run("cargo test --workspace -q --lib -p mycrate");
  assert.equal(y.out.status, "ran", JSON.stringify(y.out));
  assert.ok(y.calls.includes("cargo llvm-cov --no-report test --workspace -q --lib -p mycrate"), y.calls.join("\n"));
  const z = run("cargo test --package other --tests -- x::y");
  assert.equal(z.out.status, "ran", JSON.stringify(z.out));
  assert.ok(z.calls.includes("cargo llvm-cov --no-report test --package other --tests -- x::y"), z.calls.join("\n"));
});

test("9.0.14 AC5: the <paths> token is dropped from the test step", skip, () => {
  // AC5: cargo test <paths>
  const x = run("cargo test <paths>");
  assert.equal(x.out.status, "ran", JSON.stringify(x.out));
  assert.ok(x.calls.includes("cargo llvm-cov --no-report test"), x.calls.join("\n"));
  assert.ok(!x.calls.some((c) => c.includes("<paths>")), x.calls.join("\n"));
  // AC5 triangulation: <paths> between allowed tokens
  const y = run("cargo test --lib <paths> -q");
  assert.equal(y.out.status, "ran", JSON.stringify(y.out));
  assert.ok(y.calls.includes("cargo llvm-cov --no-report test --lib -q"), y.calls.join("\n"));
});
