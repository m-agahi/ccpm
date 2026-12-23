// max 9.0.14 (yaadgaar #249, child B of #146), AC4 / B4: the Rust coverage gate's toolchain check.
// cover_diff.py runs one host call `rustc --print sysroot` (cwd /, RUSTUP_AUTO_INSTALL=0, RUSTUP_TOOLCHAIN=<channel>
// when the judged tree's rust-toolchain(.toml) names one) and looks for executable llvm-cov and llvm-profdata in
// <sysroot>/lib/rustlib/*/bin. Missing tools or an unusable toolchain: not_run, no cargo and no rustup call.
// With both tools: every sandboxed cargo call has LLVM_COV and LLVM_PROFDATA set (and RUSTUP_TOOLCHAIN for a channel).
//
// dont_care: the reason text after the prefix; the rustc timeout.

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
const ENVBIN = which("env");
const REALPATH = which("realpath");

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const CARGO_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
const MAIN_LIB =
  "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const LCOV_LINES = ["DA:1,1", "DA:2,1", "DA:3,1", "DA:6,1", "DA:7,1", "DA:8,1", "DA:10,0", "DA:11,0", "DA:12,0"];

// opts: {toolchain: {name, text}, bins: [[name, mode]] (default both 0755), extraDirs: {arch: [[name, mode]]},
//        noRustlib, rustcExit}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014b4-")));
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
  writeFileSync(join(wt, "src", "lib.rs"), MAIN_LIB);
  if (opts.toolchain) writeFileSync(join(wt, opts.toolchain.name), opts.toolchain.text);
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const calls = join(d, "calls.log");
  const envlog = join(d, "env.log");
  const sysroot = join(d, "sysroot");
  if (!opts.noRustlib) {
    const dirs = Object.assign({ "x86_64-unknown-linux-gnu": opts.bins || [["llvm-cov", 0o755], ["llvm-profdata", 0o755]] }, opts.extraDirs || {});
    for (const [arch, files] of Object.entries(dirs)) {
      const b = join(sysroot, "lib", "rustlib", arch, "bin");
      mkdirSync(b, { recursive: true });
      for (const [n, mode] of files) {
        writeFileSync(join(b, n), "#!/bin/sh\nexit 0\n");
        chmodSync(join(b, n), mode);
      }
    }
  }
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const head = (name) =>
    'echo "' + name + ' $*" >> \'' + calls + "'\n" +
    'echo "@@@ ' + name + ' $* | pwd=$(pwd -P)" >> \'' + envlog + "'\n" +
    ENVBIN + " >> '" + envlog + "'\n";
  const stub = (name, body) => {
    writeFileSync(join(bin, name), "#!/bin/sh\n" + head(name) + body);
    chmodSync(join(bin, name), 0o755);
  };
  stub("rustc", opts.rustcExit ? "exit " + opts.rustcExit + "\n" : 'echo "' + sysroot + '"\nexit 0\n');
  stub("rustup", "exit 0\n");
  stub("cargo-llvm-cov", "exit 0\n");
  stub(
    "cargo",
    'case "$*" in\n' +
      '  locate-project*) while [ "$1" != --manifest-path ]; do shift; done; ' + REALPATH + ' "$2"; exit 0;;\n' +
      "  fetch*) exit 0;;\n" +
      '  "llvm-cov report"*) while [ "$1" != --output-path ]; do shift; done; ' +
      'printf "SF:%s/src/lib.rs\\n' + LCOV_LINES.join("\\n") + '\\nend_of_record\\n" "$(pwd -P)" > "$2"; exit 0;;\n' +
      "  *) exit 0;;\n" +
      "esac\n",
  );
  const args = [wt, base, tree, "cargo test", JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
  const r = spawnSync(PY, ["-I", PROG].concat(args), {
    encoding: "utf8",
    env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)),
  });
  const blocks = [];
  if (existsSync(envlog)) {
    for (const line of readFileSync(envlog, "utf8").split("\n")) {
      const m = /^@@@ (.*) \| pwd=(.*)$/.exec(line);
      if (m) blocks.push({ head: m[1], pwd: m[2], env: {} });
      else if (blocks.length && line.includes("=")) {
        const i = line.indexOf("=");
        blocks[blocks.length - 1].env[line.slice(0, i)] = line.slice(i + 1);
      }
    }
  }
  const res = {
    d,
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [],
    blocks,
  };
  rmSync(d, { recursive: true, force: true });
  return res;
}

const binOf = (x, arch, n) => join(x.d, "sysroot", "lib", "rustlib", arch, "bin", n);
const X86 = "x86_64-unknown-linux-gnu";
const covCalls = (x) => x.blocks.filter((b) => b.head.startsWith("cargo llvm-cov"));
const rustcBlocks = (x) => x.blocks.filter((b) => b.head === "rustc --print sysroot");
const noCargoOrRustup = (x) => x.calls.filter((c) => /^(cargo|rustup)( |$)/.test(c));

test("9.0.14 #249 AC4: no toolchain file: one rustc sysroot call from /, auto-install off, LLVM_COV and LLVM_PROFDATA set", { skip: !HAVE_PY }, () => {
  const x = fixture();
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC4: status ran
  assert.equal(x.out.status, "ran", x.out.reason);
  // AC4: exactly one rustc --print sysroot line in the calls log
  assert.deepEqual(x.calls.filter((c) => c.startsWith("rustc")), ["rustc --print sysroot"]);
  // AC4: that call ran in /, RUSTUP_AUTO_INSTALL=0, no RUSTUP_TOOLCHAIN
  const rb = rustcBlocks(x);
  assert.equal(rb.length, 1);
  assert.equal(rb[0].pwd, "/");
  assert.equal(rb[0].env.RUSTUP_AUTO_INSTALL, "0");
  assert.ok(!("RUSTUP_TOOLCHAIN" in rb[0].env), "no RUSTUP_TOOLCHAIN");
  // AC4: each cargo llvm-cov call has both tool variables
  const cc = covCalls(x);
  assert.ok(cc.length >= 2, x.calls.join("\n"));
  for (const b of cc) {
    assert.equal(b.env.LLVM_COV, binOf(x, X86, "llvm-cov"), b.head);
    assert.equal(b.env.LLVM_PROFDATA, binOf(x, X86, "llvm-profdata"), b.head);
  }
});

test("9.0.14 #249 AC4: rust-toolchain.toml channel 1.85 with only llvm-profdata: not_run, only the rustc call is made", { skip: !HAVE_PY }, () => {
  const x = fixture({ toolchain: { name: "rust-toolchain.toml", text: '[toolchain]\nchannel = "1.85"\n' }, bins: [["llvm-profdata", 0o755]] });
  assert.equal(x.r.status, 0, x.r.stderr);
  // AC4: no llvm-cov in the sysroot
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain 1.85 has no llvm-tools component"), x.out.reason);
  assert.deepEqual(x.calls, ["rustc --print sysroot"]);
  const rb = rustcBlocks(x);
  assert.equal(rb.length, 1);
  assert.equal(rb[0].env.RUSTUP_TOOLCHAIN, "1.85");
  assert.equal(rb[0].env.RUSTUP_AUTO_INSTALL, "0");
  assert.equal(rb[0].pwd, "/");
});

test("9.0.14 #249 AC4 (triangulation): rust-toolchain (plain line) 1.70.0 with only llvm-cov: not_run naming 1.70.0", { skip: !HAVE_PY }, () => {
  const x = fixture({ toolchain: { name: "rust-toolchain", text: "1.70.0\n" }, bins: [["llvm-cov", 0o755]] });
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain 1.70.0 has no llvm-tools component"), x.out.reason);
  assert.deepEqual(x.calls, ["rustc --print sysroot"]);
  assert.equal(rustcBlocks(x)[0].env.RUSTUP_TOOLCHAIN, "1.70.0");
});

test("9.0.14 #249 AC4: no toolchain file and no sysroot lib/rustlib dir: not_run for toolchain default, no cargo or rustup call", { skip: !HAVE_PY }, () => {
  const x = fixture({ noRustlib: true });
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain default has no llvm-tools component"), x.out.reason);
  assert.deepEqual(noCargoOrRustup(x), []);
  assert.deepEqual(x.calls, ["rustc --print sysroot"]);
});

test("9.0.14 #249 AC4: rust-toolchain '1.77' and a failing rustc: not_run `not installed or not usable`, no cargo or rustup call", { skip: !HAVE_PY }, () => {
  const x = fixture({ toolchain: { name: "rust-toolchain", text: "1.77\n" }, rustcExit: 1 });
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain 1.77 is not installed or not usable"), x.out.reason);
  assert.deepEqual(noCargoOrRustup(x), []);
  assert.deepEqual(x.calls, ["rustc --print sysroot"]);
  assert.equal(rustcBlocks(x)[0].env.RUSTUP_TOOLCHAIN, "1.77");
});

test("9.0.14 #249 AC4 (triangulation): no toolchain file and a failing rustc: names toolchain default", { skip: !HAVE_PY }, () => {
  const x = fixture({ rustcExit: 2 });
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain default is not installed or not usable"), x.out.reason);
  assert.deepEqual(noCargoOrRustup(x), []);
});

test("9.0.14 #249 AC4: llvm-cov with mode 0644 (not executable): not_run for toolchain default", { skip: !HAVE_PY }, () => {
  const x = fixture({ bins: [["llvm-cov", 0o644], ["llvm-profdata", 0o755]] });
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain default has no llvm-tools component"), x.out.reason);
  assert.deepEqual(noCargoOrRustup(x), []);
});

test("9.0.14 #249 AC4 (triangulation): llvm-profdata with mode 0644 and llvm-cov executable: not_run too", { skip: !HAVE_PY }, () => {
  const x = fixture({ bins: [["llvm-cov", 0o755], ["llvm-profdata", 0o644]] });
  assert.equal(x.out.status, "not_run");
  assert.ok(x.out.reason.startsWith("no coverage tool: toolchain default has no llvm-tools component"), x.out.reason);
});

test("9.0.14 #249 AC4: two arch dirs, the first with only llvm-cov: the dir with both is used, and RUSTUP_TOOLCHAIN=1.85 is set", { skip: !HAVE_PY }, () => {
  const x = fixture({
    toolchain: { name: "rust-toolchain.toml", text: '[toolchain]\nchannel = "1.85"\n' },
    extraDirs: { "aarch64-unknown-linux-gnu": [["llvm-cov", 0o755]] },
  });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", x.out.reason);
  const cc = covCalls(x);
  assert.ok(cc.length >= 2, x.calls.join("\n"));
  for (const b of cc) {
    assert.equal(b.env.LLVM_COV, binOf(x, X86, "llvm-cov"), b.head);
    assert.equal(b.env.LLVM_PROFDATA, binOf(x, X86, "llvm-profdata"), b.head);
    assert.equal(b.env.RUSTUP_TOOLCHAIN, "1.85", b.head);
  }
});

test("9.0.14 #249 AC4 (triangulation): rust-toolchain '1.70.0' with both tools: every cargo llvm-cov call has RUSTUP_TOOLCHAIN=1.70.0", { skip: !HAVE_PY }, () => {
  const x = fixture({ toolchain: { name: "rust-toolchain", text: "1.70.0\n" } });
  assert.equal(x.out.status, "ran", x.out.reason);
  const cc = covCalls(x);
  assert.ok(cc.length >= 2, x.calls.join("\n"));
  for (const b of cc) assert.equal(b.env.RUSTUP_TOOLCHAIN, "1.70.0", b.head);
  assert.equal(rustcBlocks(x)[0].env.RUSTUP_TOOLCHAIN, "1.70.0");
});
