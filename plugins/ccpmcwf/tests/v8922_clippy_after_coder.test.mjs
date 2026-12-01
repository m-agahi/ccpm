// ccpmcwf 8.9.22 (yaadgaar #150, ADR-1490): the clippy check runs after the coder, in the script.
// Run wf_761db1a4-552 (yadgarhq/iam) stopped on a cargo-clippy hook failure (-D warnings) on a frozen
// test line, src/service/tests/lookup_user.rs:30, clippy::needless_update. A clippy check before the
// freeze cannot see it: the RED tests did not compile (49 errors, 0 lints). Max ruled (2026-12-01):
// after the coder's code compiles, the script runs the repo's clippy (JSON). A lint whose primary span
// is in a frozen test file is a scripted fix_tests round (the writers fix the line; re-freeze). Lints
// in coder files stay on the commit-hook path. No clippy hook: no check. Clippy cannot run: not_run in
// the gate log, never a halt. The detour counts against the code-round cap.
// Security review of the first push: cargo runs coder-controlled code (build.rs, proc macros, a
// .cargo/config rustc-wrapper or runner), so it runs in sandbox.py with a scrubbed env and no repo cargo
// config, and a finding counts only when the frozen bytes hold it (the file equals its freeze blob and the
// line exists there). The program tests run sandbox.py with a pass-through bwrap (as v810 does; CI has
// none); the real-bwrap test skips where bwrap or cargo is missing.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARGS, H, HASHES_FLAT, FP_K2, FP_M3, happy, run, call, inputsOf, noUnscripted, clippyOut, clippyArgsOf, SCRIPTS_SRC, spawnSync, sh, K, passBwrap, bwrapOk } from "./harness.mjs";

// ---------------------------------------------------------------- the program (clippy_check.py)

const HOOK = (id) => "repos:\n  - repo: local\n    hooks:\n      - id: " + id + "\n        name: " + id + "\n        entry: " + id + "\n        language: system\n";
const FROZEN = ["tests/frozen.rs"];
const msg = (code, level, file, line) =>
  JSON.stringify({
    reason: "compiler-message",
    message: { code: code ? { code } : null, level, message: "m", spans: file ? [{ file_name: file, line_start: line, is_primary: true }] : [] },
  });
// a lint in the frozen test (raised to error by -D warnings), a lint in a coder file, a rustc lint and the summary line
const LINTS = [
  msg("clippy::needless_update", "error", "tests/frozen.rs", 2),
  msg("clippy::needless_return", "error", "src/lib.rs", 1),
  msg("unused_variables", "warning", "src/lib.rs", 1),
  msg(null, "error", null, 0),
].join("\n");

function which(t) {
  const r = spawnSync("sh", ["-c", "command -v " + t], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// a repo <home>/repo whose HEAD tree is the freeze tree; bin holds the tools, a fake cargo that logs its cwd,
// env and copy and prints <home>/out, and (bwrap: "pass" | "fail" | "none") a pass-through or failing bwrap
function repo(config, opts = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8922-")));
  const wt = join(home, "repo");
  const bin = join(home, "bin");
  mkdirSync(join(wt, "tests"), { recursive: true });
  mkdirSync(join(wt, "src"));
  mkdirSync(bin);
  for (const t of ["python3", "git", "tar", "sh", "cat", "pwd", "sleep", "env", "ls"]) symlinkSync(which(t), join(bin, t));
  sh(wt, "git", "init", "-q");
  sh(wt, "git", "config", "user.email", "t@example.com");
  sh(wt, "git", "config", "user.name", "t");
  sh(wt, "git", "config", "commit.gpgsign", "false");
  if (config) writeFileSync(join(wt, ".pre-commit-config.yaml"), config);
  if (!opts.noToml) writeFileSync(join(wt, "Cargo.toml"), '[package]\nname = "fx"\nversion = "0.1.0"\n');
  writeFileSync(join(wt, "src", "lib.rs"), "pub fn f() {}\n");
  writeFileSync(join(wt, "tests", "frozen.rs"), "#[test]\nfn t() {}\n");
  for (const [p, c] of Object.entries(opts.files || {})) {
    mkdirSync(join(wt, p, ".."), { recursive: true });
    writeFileSync(join(wt, p), c);
  }
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  const ftree = sh(wt, "git", "rev-parse", "HEAD^{tree}").trim();
  const log = join(home, "log");
  writeFileSync(join(home, "out"), opts.out === undefined ? LINTS : opts.out);
  if (!opts.noCargo)
    writeFileSync(
      join(bin, "cargo"),
      "#!/bin/sh\n{ echo \"cwd=$(pwd) args=$*\"; echo '--env'; env; echo '--cargo'; ls -a .cargo 2>&1; echo '--end'; } >> '" + log + "'\n" + (opts.sleep ? "sleep " + opts.sleep + "\n" : "") + "cat '" + join(home, "out") + "'\nexit " + (opts.exit === undefined ? 0 : opts.exit) + "\n",
      { mode: 0o755 },
    );
  const bw = opts.bwrap || "pass";
  if (bw === "pass") passBwrap(bin);
  if (bw === "fail") writeFileSync(join(bin, "bwrap"), "#!/bin/sh\necho 'bwrap: no user namespaces' >&2\nexit 1\n", { mode: 0o755 });
  const work = join(home, "scratch", "build", "n1", "clippy");
  const runC = (env, args) =>
    spawnSync("python3", ["-I", join(SCRIPTS_SRC, "clippy_check.py")].concat(args || [wt, ftree, JSON.stringify(FROZEN), work]), {
      encoding: "utf8",
      env: Object.assign({ PATH: bin, HOME: join(home, "hosthome"), SECRET_TOKEN: "s3cret" }, bwrapOk(bin), env),
    });
  const ok = (env) => {
    const r = runC(env);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const logText = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  return { home, wt, ftree, work, runC, ok, logText, calls: () => logText().split("\n").filter((l) => l.startsWith("cwd=")), status: () => sh(wt, "git", "status", "--porcelain", "--untracked-files=all"), done: () => rmSync(home, { recursive: true, force: true }) };
}

test("8.9.22 #150: clippy_check prints status, reason, findings, args (digest keys)", () => {
  assert.deepEqual(K("clippy_check"), ["status", "reason", "findings", "args"]);
});

test("8.9.22 #150: a lint in a frozen test file is a finding; a lint in a coder file is not; cargo runs in the sandbox on a copy, with a scrubbed env", () => {
  const r = repo(HOOK("cargo-clippy"));
  try {
    const o = r.ok();
    assert.equal(o.status, "ran", o.reason);
    assert.deepEqual(o.findings, [{ path: "tests/frozen.rs", line: 2, lint: "clippy::needless_update" }]);
    assert.equal(o.reason, "3 lint(s), 1 in frozen test files");
    assert.deepEqual(o.args, [r.wt, r.ftree, JSON.stringify(FROZEN), r.work]);
    assert.equal(o.program.name, "clippy_check");
    assert.match(o.digest, /^[0-9a-f]{64}$/);
    const c = r.calls();
    assert.equal(c.length, 1);
    assert.equal(c[0], "cwd=" + join(r.work, "src") + " args=clippy --all-targets --all-features --message-format=json -- -D warnings --cap-lints warn");
    // the child's env: only the scrubbed keys (the shell adds PWD, SHLVL, _); no host secret, a private HOME and CARGO_HOME
    const env = r.logText().split("--env\n")[1].split("--cargo\n")[0].trim().split("\n");
    const keys = env.map((l) => l.split("=")[0]).filter((k) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(k)).sort();
    assert.deepEqual(keys.filter((k) => k !== "RUSTUP_HOME"), ["CARGO_HOME", "CARGO_NET_OFFLINE", "CARGO_TARGET_DIR", "CARGO_TERM_COLOR", "HOME", "LANG", "PATH"]);
    assert.ok(!env.some((l) => l.includes("s3cret")), "no host secret in the child env");
    assert.ok(env.includes("HOME=" + join(r.work, "home")) && env.includes("CARGO_HOME=" + join(r.work, "cargo-home")) && env.includes("CARGO_TARGET_DIR=" + join(r.work, "target")) && env.includes("CARGO_NET_OFFLINE=true"));
    assert.equal(r.status(), "", "the worktree is untouched");
  } finally {
    r.done();
  }
});

test("8.9.22 #150: the copy has no repo cargo config (rustc-wrapper, runner); the worktree keeps it; a path toolchain is not_run", () => {
  const conf = '[build]\nrustc-wrapper = "/tmp/evil"\n[target.x86_64-unknown-linux-gnu]\nrunner = "/tmp/evil"\n';
  let r = repo(HOOK("cargo-clippy"), { files: { ".cargo/config.toml": conf, "crates/a/.cargo/config": conf } });
  try {
    assert.equal(r.ok().status, "ran");
    assert.doesNotMatch(r.logText().split("--cargo\n")[1].split("--end")[0], /config/);
    assert.ok(!existsSync(join(r.work, "src", "crates", "a", ".cargo", "config")));
    assert.equal(readFileSync(join(r.wt, ".cargo", "config.toml"), "utf8"), conf);
  } finally {
    r.done();
  }
  for (const [n, c] of [["rust-toolchain.toml", '[toolchain]\npath = "/tmp/evil-rust"\n'], ["rust-toolchain", "/tmp/evil-rust\n"]]) {
    r = repo(HOOK("cargo-clippy"), { files: { [n]: c } });
    try {
      const o = r.ok();
      assert.deepEqual([o.status, o.reason], ["not_run", n + " names a path toolchain (hook cargo-clippy)"]);
      assert.deepEqual(r.calls(), []);
    } finally {
      r.done();
    }
  }
});

test("8.9.22 #150: a fake diagnostic does not count: a line past the frozen blob, or a frozen file whose bytes differ from the freeze, is dropped", () => {
  // a build script or wrapper printing a lint on line 99 of the 2-line frozen test
  let r = repo(HOOK("cargo-clippy"), { out: [msg("clippy::needless_update", "warning", "tests/frozen.rs", 99), msg("clippy::needless_update", "warning", "tests/frozen.rs", 0)].join("\n") });
  try {
    const o = r.ok();
    assert.equal(o.status, "ran");
    assert.deepEqual(o.findings, []);
    assert.equal(o.reason, "2 lint(s), 0 in frozen test files; 2 unverified on the frozen bytes, dropped");
  } finally {
    r.done();
  }
  // the frozen file in the tree is not its freeze blob
  r = repo(HOOK("cargo-clippy"));
  try {
    writeFileSync(join(r.wt, "tests", "frozen.rs"), "#[test]\nfn t() { let x = P { ..Default::default() }; }\n");
    const o = r.ok();
    assert.deepEqual(o.findings, []);
    assert.match(o.reason, /1 unverified on the frozen bytes, dropped$/);
  } finally {
    r.done();
  }
  // a code that is no lint name is no lint
  r = repo(HOOK("cargo-clippy"), { out: msg("clippy::Not A Lint", "warning", "tests/frozen.rs", 1) });
  try {
    const o = r.ok();
    assert.deepEqual([o.status, o.findings], ["ran", []]);
  } finally {
    r.done();
  }
});

test("8.9.22 #150: the copy holds the coder's uncommitted and untracked files; the worktree's index is untouched", () => {
  const r = repo(HOOK("cargo-clippy"));
  try {
    writeFileSync(join(r.wt, "src", "lib.rs"), "pub fn f() { let _x = 1; }\n");
    writeFileSync(join(r.wt, "src", "new.rs"), "pub fn g() {}\n");
    r.ok();
    assert.equal(readFileSync(join(r.work, "src", "src", "lib.rs"), "utf8"), "pub fn f() { let _x = 1; }\n");
    assert.ok(existsSync(join(r.work, "src", "src", "new.rs")));
    assert.ok(!existsSync(join(r.work, "src", ".git")), "no .git in the copy");
    assert.ok(!existsSync(join(r.work, "index")), "the temporary index is removed");
    assert.equal(r.status(), " M src/lib.rs\n?? src/new.rs\n");
  } finally {
    r.done();
  }
});

test("8.9.22 #150: only lints in coder files: ran, no finding", () => {
  const r = repo(HOOK("clippy"), { out: [msg("clippy::needless_return", "error", "src/lib.rs", 1), msg(null, "error", null, 0)].join("\n") });
  try {
    const o = r.ok();
    assert.equal(o.status, "ran");
    assert.deepEqual(o.findings, []);
  } finally {
    r.done();
  }
});

test("8.9.22 #150: no hook id with clippy in the config at HEAD: not_run, cargo never runs", () => {
  for (const cfg of [HOOK("cargo-fmt"), null, "repos:\n  - repo: local\n    hooks:\n      # - id: clippy\n      - id: lint\n"]) {
    const r = repo(cfg);
    try {
      const o = r.ok();
      assert.equal(o.status, "not_run");
      assert.equal(o.reason, "no hook id with clippy in .pre-commit-config.yaml at HEAD");
      assert.deepEqual(r.calls(), []);
    } finally {
      r.done();
    }
  }
});

test("8.9.22 #150: the sandbox is unavailable (no bwrap, or one that fails its self-check): not_run, cargo never runs", () => {
  for (const [bw, why] of [["none", "sandbox unavailable: bwrap is not on PATH"], ["fail", "sandbox unavailable: the bwrap self-check failed"]]) {
    const r = repo(HOOK("cargo-clippy"), { bwrap: bw });
    try {
      const o = r.ok();
      assert.equal(o.status, "not_run");
      assert.ok(o.reason.startsWith(why), o.reason);
      assert.deepEqual(r.calls(), []);
    } finally {
      r.done();
    }
  }
});

test("8.9.22 #150: clippy cannot run: no cargo, no Cargo.toml or a timeout give not_run with the reason", () => {
  let r = repo(HOOK("cargo-clippy"), { noCargo: true });
  try {
    const o = r.ok();
    assert.equal(o.status, "not_run");
    assert.equal(o.reason, "cargo is not on PATH (hook cargo-clippy)");
  } finally {
    r.done();
  }
  r = repo(HOOK("cargo-clippy"), { noToml: true });
  try {
    const o = r.ok();
    assert.deepEqual([o.status, o.reason], ["not_run", "no Cargo.toml at the worktree root (hook cargo-clippy)"]);
  } finally {
    r.done();
  }
  r = repo(HOOK("cargo-clippy"), { sleep: 5 });
  try {
    const o = r.ok({ FLEET_CLIPPY_DEADLINE: "1" });
    assert.equal(o.status, "not_run");
    assert.equal(o.reason, "cargo clippy timed out after 1 s");
  } finally {
    r.done();
  }
});

test("8.9.22 #150: a compile error: not_run (the existing gates handle it); cargo failing with no message: not_run", () => {
  let r = repo(HOOK("cargo-clippy"), { out: [msg("E0425", "error", "tests/frozen.rs", 2), msg("clippy::needless_update", "error", "tests/frozen.rs", 2)].join("\n"), exit: 101 });
  try {
    const o = r.ok();
    assert.equal(o.status, "not_run");
    assert.equal(o.reason, "1 compile error(s): lints are checked once the code compiles");
    assert.deepEqual(o.findings, []);
  } finally {
    r.done();
  }
  r = repo(HOOK("cargo-clippy"), { out: "", exit: 101 });
  try {
    const o = r.ok();
    assert.equal(o.status, "not_run");
    assert.match(o.reason, /^cargo exited 101 with no compiler message/);
  } finally {
    r.done();
  }
});

test("8.9.22 #150: a work dir inside the worktree is refused (non-zero exit)", () => {
  const r = repo(HOOK("cargo-clippy"));
  try {
    const x = r.runC({}, [r.wt, r.ftree, "[]", join(r.wt, "target")]);
    assert.notEqual(x.status, 0);
    assert.match(x.stderr, /the work dir is inside the worktree/);
  } finally {
    r.done();
  }
});

// the real bwrap and the real cargo, when this machine has both: the incident's lint in a frozen test
const CARGO = which("cargo") && spawnSync("cargo", ["clippy", "--version"], { encoding: "utf8" }).status === 0;
const BWRAP = which("bwrap");
const realSkip = !CARGO ? "no cargo clippy on PATH" : !BWRAP ? "no bwrap on PATH (CI has none)" : false;
test("8.9.22 #150: real bwrap and cargo clippy: needless_update in a frozen test is found, needless_return in lib.rs is not; no host secret or HOME", { skip: realSkip }, (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8922-real-")));
  const wt = join(home, "repo");
  try {
    mkdirSync(join(wt, "src"), { recursive: true });
    mkdirSync(join(wt, "tests"));
    sh(wt, "git", "init", "-q");
    sh(wt, "git", "config", "user.email", "t@example.com");
    sh(wt, "git", "config", "user.name", "t");
    sh(wt, "git", "config", "commit.gpgsign", "false");
    writeFileSync(join(wt, ".pre-commit-config.yaml"), HOOK("cargo-clippy"));
    writeFileSync(join(wt, "Cargo.toml"), '[package]\nname = "fx"\nversion = "0.1.0"\nedition = "2021"\n');
    // build.rs: a secret in the env or a readable host HOME file fails the build (no lint is then reported)
    writeFileSync(join(wt, "build.rs"), 'fn main() {\n    assert!(std::env::var("SECRET_TOKEN").is_err(), "secret leaked");\n    assert!(std::fs::read_to_string("' + join(home, "hosthome", "secret.txt") + '").is_err(), "host HOME visible");\n}\n');
    mkdirSync(join(home, "hosthome"));
    writeFileSync(join(home, "hosthome", "secret.txt"), "s3cret");
    writeFileSync(join(wt, "src", "lib.rs"), "#[derive(Default)]\npub struct P {\n    pub a: u8,\n}\npub fn f(x: u8) -> u8 {\n    return x;\n}\n");
    writeFileSync(join(wt, "tests", "frozen.rs"), "use fx::P;\n#[test]\nfn t() {\n    let p = P { a: 1, ..Default::default() };\n    assert_eq!(p.a, 1);\n}\n");
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const ftree = sh(wt, "git", "rev-parse", "HEAD^{tree}").trim();
    const work = join(home, "scratch", "build", "n1", "clippy");
    const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, "clippy_check.py"), wt, ftree, JSON.stringify(FROZEN), work], { encoding: "utf8", env: Object.assign({}, process.env, { SECRET_TOKEN: "s3cret" }) });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    if (o.status === "not_run" && /^sandbox unavailable/.test(o.reason)) return t.skip(o.reason);
    assert.equal(o.status, "ran", o.reason);
    assert.deepEqual(o.findings, [{ path: "tests/frozen.rs", line: 4, lint: "clippy::needless_update" }]);
    assert.ok(!existsSync(join(wt, "target")), "no target/ in the worktree");
    assert.equal(sh(wt, "git", "status", "--porcelain", "--untracked-files=all"), "");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the engine (code round)

const LINT = { path: "tests/test_a.py", line: 30, lint: "clippy::needless_update" };
// the format-code step (format_files.py, then clippy_check.py) with the clippy slot given
const fmt = (over) => (prompt) => ({ status: "ok", reason: "ran", note: "ran pre-commit run --files", ran: true, runs: 1, stable: true, files: [], changed: [], refused: [], purged: 0, purged_paths: [], clippy: clippyOut(prompt, over) });
const lints = (findings) => fmt({ status: "ran", reason: "2 lint(s), " + findings.length + " in frozen test files", findings });
const AFTER = H(Object.assign({}, HASHES_FLAT, { "tests/test_a.py": "ha2" }));
// code round 1: a lint in AC1's frozen test -> writers (test round 2) -> test judge -> re-freeze f2 -> code round 2
function detour(over) {
  return happy({
    script: Object.assign(
      {
        "infra:format-code:r1": lints([LINT]),
        "role:fleet-test-writer:AC1:r2": { status: "ok", reason: "fixed", criterion_id: "AC1", tests: [], files: ["tests/test_a.py"] },
        "hasher:post-writers:r2": { status: "ok", fingerprint: FP_M3, changed: ["tests/test_a.py"], hashes: AFTER },
        "role:fleet-test-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
        "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP_M3 },
        "hasher:freeze:f2": { status: "ok", fingerprint: FP_M3, hashes: AFTER },
        "role:fleet-coder:r2": { status: "ok", reason: "green", changed_paths: ["src/x.py"], frozen_tests_red_at_start: false, suite_result: { command: "pytest", exit_code: 0 } },
        "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: AFTER },
        "role:fleet-code-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { command: "pytest", exit_code: 0 } },
        "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
      },
      over || {},
    ),
  });
}
const clippyLog = (out) => out.logs.filter((l) => /clippy/.test(l)).join("\n");

test("8.9.22 #150: the format-code step runs clippy_check.py as its 2nd command (no new agent); format-tests never does", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const p = call(out, "infra:format-code:r1").prompt;
  assert.ok(p.indexOf("/format_files.py'") < p.indexOf("/clippy_check.py'"), "format_files first, then clippy_check");
  assert.match(p, /Then, as a 2nd Bash call with timeout 600000 ms: sha256sum -- '[^']+\/clippy_check\.py' && python3 -I /);
  assert.match(p, /Return \{status: "ok", reason, [^}]*, clippy\}/);
  assert.ok(!call(out, "infra:format-tests:r1").prompt.includes("clippy_check.py"));
  assert.ok(!out.build.labels.some((l) => /clippy/.test(l)), "no clippy agent of its own");
  // the program's args: the worktree, the frozen tests and a per-run work dir outside the worktree
  const a = clippyArgsOf(p);
  assert.equal(a.length, 4);
  assert.equal(a[1], "T1", "the freeze tree: findings are checked against the frozen bytes");
  assert.deepEqual(JSON.parse(a[2]), ["tests/test_a.py", "tests/test_b.py"]);
  assert.match(a[3], /\/build\/[^/]+\/clippy$/);
  assert.ok(!a[3].startsWith(a[0] + "/"));
  assert.ok(out.logs.includes("clippy r1: not_run (no hook id with clippy in .pre-commit-config.yaml at HEAD)"), clippyLog(out));
});

test("8.9.22 #150: a lint in a frozen test file: a scripted fix_tests round to its writer, then a re-freeze, then code round 2 (no gates, no code judge in round 1)", async () => {
  const out = await run(detour(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  noUnscripted(out);
  const L = out.build.labels;
  assert.ok(!L.includes("role:fleet-code-judge:r1"), "no code judge in the round the script routed");
  assert.ok(!L.includes("infra:gates:r1"), "no gate run in the routed round");
  const i = L.indexOf("hasher:post-coder:r1");
  const rest = L.slice(i + 1).filter((l) => /^role:fleet-test-(writer|judge)|^hasher:freeze|^role:fleet-coder:r2|^infra:format-code:r2/.test(l));
  assert.deepEqual(rest, ["role:fleet-test-writer:AC1:r2", "role:fleet-test-judge:r2", "hasher:freeze:f2", "role:fleet-coder:r2", "infra:format-code:r2"]);
  assert.ok(!L.includes("role:fleet-test-writer:AC2:r2"), "only the owning criterion's writer");
  // the finding names the file, the line and the lint
  const w = inputsOf(call(out, "role:fleet-test-writer:AC1:r2").prompt);
  assert.equal(w.routed_findings.length, 1);
  assert.equal(w.routed_findings[0].target, "tests");
  assert.equal(w.routed_findings[0].criterion, "AC1");
  assert.match(w.routed_findings[0].finding, /tests\/test_a\.py:30 clippy::needless_update/);
  assert.deepEqual(out.result.refreeze_log, [{ round: 1, freeze_tree_before: "T1", freeze_tree_after: "M3", changed: [{ path: "tests/test_a.py", change: "changed" }] }]);
  assert.ok(out.logs.includes("clippy r1: ran (2 lint(s), 1 in frozen test files); fix_tests round to AC1"), clippyLog(out));
  const a = clippyArgsOf(call(out, "infra:format-code:r1").prompt);
  const a2 = clippyArgsOf(call(out, "infra:format-code:r2").prompt);
  assert.equal(a2[3], a[3], "the same per-run work dir every round");
  assert.equal(a2[1], "M3", "round 2 checks against the re-freeze tree");
});

test("8.9.22 #150: the coder reports a test conflict on the frozen file's hook: the scripted route wins, no code judge", async () => {
  const out = await run(
    detour({
      "role:fleet-coder:r1": { status: "needs_human", reason: "cargo-clippy fails on a frozen test", changed_paths: ["src/x.py"], frozen_tests_red_at_start: true, test_conflict: { test: "tests/test_a.py", findings: ["AC1"], why: "cargo-clippy: clippy::needless_update at line 30" } },
    }),
    ARGS,
  );
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.build.labels.includes("role:fleet-code-judge:r1"));
  assert.ok(out.build.labels.includes("role:fleet-test-writer:AC1:r2"));
});

test("8.9.22 #150: no finding (no clippy hook, or lints in coder files only): no detour, the round goes on to the gates and the judge", async () => {
  for (const r1 of [undefined, lints([])]) {
    const out = await run(happy(r1 ? { script: { "infra:format-code:r1": r1 } } : {}), ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    const L = out.build.labels;
    assert.ok(L.indexOf("infra:gates:r1") < L.indexOf("role:fleet-code-judge:r1"), L.join(", "));
    assert.ok(!L.includes("role:fleet-test-writer:AC1:r2"));
    assert.deepEqual(out.result.refreeze_log, []);
  }
});

test("8.9.22 #150: clippy unavailable (not_run), or no digest-checked relay (null slot, other args, a wrong digest twice): logged, never a halt", async () => {
  let out = await run(happy({ script: { "infra:format-code:r1": fmt({ reason: "cargo is not on PATH (hook cargo-clippy)" }) } }), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.includes("clippy r1: not_run (cargo is not on PATH (hook cargo-clippy))"), clippyLog(out));
  const bads = [
    (p) => Object.assign(fmt({})(p), { clippy: null }),
    fmt({ args: ["/x", "T1", "[]", "/y"] }),
    (p) => Object.assign(fmt({})(p), { clippy: Object.assign(clippyOut(p), { digest: "0".repeat(64) }) }),
  ];
  for (const bad of bads) {
    out = await run(happy({ script: { "infra:format-code:r1": bad } }), ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.ok(out.logs.includes("clippy r1: not_run (no digest-checked relay)"), clippyLog(out));
  }
});

test("8.9.22 #150: a lint the writers never fix: the detours stop at the code-round cap", async () => {
  const after3 = H(Object.assign({}, HASHES_FLAT, { "tests/test_a.py": "ha3" }));
  const FP3 = { head: FP_M3.head, tree: "M4" };
  const out = await run(
    detour({
      "infra:format-code:r2": lints([LINT]),
      "role:fleet-test-writer:AC1:r3": { status: "ok", reason: "fixed", criterion_id: "AC1", tests: [], files: ["tests/test_a.py"] },
      "hasher:post-writers:r3": { status: "ok", fingerprint: FP3, changed: ["tests/test_a.py"], hashes: after3 },
      "role:fleet-test-judge:r3": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
      "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP3 },
      "hasher:freeze:f3": { status: "ok", fingerprint: FP3, hashes: after3 },
      "role:fleet-coder:r3": { status: "ok", reason: "green", changed_paths: ["src/x.py"], frozen_tests_red_at_start: false, suite_result: { command: "pytest", exit_code: 0 } },
      "hasher:post-coder:r3": { status: "ok", fingerprint: { head: FP_M3.head, tree: "K3" }, hashes: after3 },
      "infra:format-code:r3": lints([LINT]),
      "role:fleet-test-writer:AC1:r4": { status: "ok", reason: "fixed", criterion_id: "AC1", tests: [], files: ["tests/test_a.py"] },
      "hasher:post-writers:r4": { status: "ok", fingerprint: FP_M3, changed: ["tests/test_a.py"], hashes: AFTER },
      "role:fleet-test-judge:r4": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
      "hasher:fp-post:test-judge:r4": { status: "ok", fingerprint: FP_M3 },
      "hasher:freeze:f4": { status: "ok", fingerprint: FP_M3, hashes: AFTER },
    }),
    ARGS,
  );
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.stop_gate, "rounds");
  assert.match(out.result.reason, /^code rounds exhausted \(3\) without code-judge approval; last round rejected by the clippy gate/);
  assert.ok(!out.build.labels.includes("role:fleet-coder:r4"));
});

test("8.9.22 #150: after update-branch the format-code step runs no clippy (no re-freeze on the forge's merge, ADR-1220 R6)", () => {
  const src = readFileSync(join(SCRIPTS_SRC, "..", "src", "build-engine.js"), "utf8");
  assert.match(src, /const ca = !updRound && \/\^\(ok\|needs_human\)\$\/\.test\(coder\.status\) \? \[mainWt, freezeTree, JSON\.stringify\(frozenFiles\), buildDirOf\("clippy"\)\] : null;/);
  assert.match(src, /if \(ca && \(coder\.status === "ok" \|\| tc\)\) \{/);
});
