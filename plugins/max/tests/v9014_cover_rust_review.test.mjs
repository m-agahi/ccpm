// fleet 9.0.14 (yaadgaar #249, max #146-B): the Rust coverage gate, review round. Pins the review findings and the
// surviving mutants:
// - F1: a changed .rs file with no lcov record and no fn token in its raw text (mod-only, struct, enum, const) gives
//   no finding; any fn token (a body, a bodiless trait fn, a comment or a string) fails closed (every non-blank,
//   non-// added line).
// - F2: the base copy is streamed to disk (no whole-tree buffer in memory), and an unexpected error still prints the
//   gate's JSON verdict (not_run), never a traceback.
// - F3: an extension-less rust-toolchain in TOML form is read as clippy_check.py reads it.
// - M17/M18: the test step binds the cargo home and the target dir rw and HOME ro; the report step binds the target
//   dir and the report dir rw and HOME and the cargo home ro.
// - M23: a rust-toolchain symlink whose target text is a plain channel is still refused.
// - M24: `cargo test -p terraform` is refused before any tool runs.
// - M26: the red path resets the test database before the base re-run.
// Stub cargo, rustc and rustup run on a stub-only PATH behind a pass-through bwrap that logs its arguments.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { HERE, HAVE_PY, spawnSync, BWRAP_PASS, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const [GIT, ENVBIN, GREP, READLINK, SH, CHMOD, MKDIR] = ["git", "env", "grep", "readlink", "sh", "chmod", "mkdir"].map(which);
const SKIP = !HAVE_PY || !GIT || !ENVBIN || !GREP || !READLINK || !SH || !CHMOD || !MKDIR;

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
const TREE_LIB = BASE_LIB + "\npub fn uncovered() -> i32 {\n    3\n}\n";
// lib.rs lines 1-3 covered, 5-7 uncovered
const LCOV = "SF:$(pwd)/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:5,0\nDA:6,0\nDA:7,0\nend_of_record\n";

// opts: files ({path: text} added in the judged tree), links ({path: target} symlinks in the judged tree),
//   baseFiles ({path: Buffer|string} in the base), baseLib (the base src/lib.rs), lib (the judged src/lib.rs), lcov, treeExit (test step exit when src/lib.rs has 'uncovered'),
//   env (plan env), cmd, mariadb (a stub mariadb on PATH), sysrootMode (mode of <sysroot>/lib/rustlib),
//   ulimitKb (an address-space limit for the program), hook (shell run first in every `cargo llvm-cov` call; $2 is
//   the subcommand, @D@ the fixture dir)
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014r-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  const rl = join(d, "sysroot", "lib", "rustlib");
  const ll = join(rl, "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(ll, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(ll, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(ll, n), 0o755);
  }
  writeFileSync(join(wt, "Cargo.toml"), '[package]\nname = "p"\nversion = "0.1.0"\n');
  writeFileSync(join(wt, "Cargo.lock"), "# base lock\n");
  writeFileSync(join(wt, "src", "lib.rs"), opts.baseLib === undefined ? BASE_LIB : opts.baseLib);
  for (const [p, t] of Object.entries(opts.baseFiles || {})) {
    mkdirSync(dirname(join(wt, p)), { recursive: true });
    writeFileSync(join(wt, p), t);
  }
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  writeFileSync(join(wt, "src", "lib.rs"), opts.lib === undefined ? TREE_LIB : opts.lib);
  for (const [p, t] of Object.entries(opts.files || {})) {
    mkdirSync(dirname(join(wt, p)), { recursive: true });
    writeFileSync(join(wt, p), t);
  }
  for (const [p, t] of Object.entries(opts.links || {})) symlinkSync(t, join(wt, p));
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const log = join(d, "calls.log");
  const envlog = join(d, "env.log");
  const blog = join(d, "bwrap.log");
  symlinkSync(GIT, join(bin, "git"));
  // the pass-through bwrap, logging every argument on its own line and @@END after each call
  writeFileSync(join(bin, "bwrap"), "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done >> '" + blog + "'\necho @@END >> '" + blog + "'\n" + BWRAP_PASS.replace(/^#!\/bin\/sh\n/, ""));
  chmodSync(join(bin, "bwrap"), 0o755);
  const put = (n, body) => {
    writeFileSync(join(bin, n), "#!/bin/sh\n" + body);
    chmodSync(join(bin, n), 0o755);
  };
  const logCall = (n) => 'echo "' + n + ' $*" >> \'' + log + "'\n" + '(echo "' + n + ' $* | pwd=$PWD"; ' + ENVBIN + ") >> '" + envlog + "'\n";
  put(
    "cargo",
    logCall("cargo") +
      'case "$1" in\n' +
      "  locate-project) shift; while [ \"$#\" -gt 0 ]; do if [ \"$1\" = --manifest-path ]; then " + READLINK + ' -f "$2"; exit 0; fi; shift; done; exit 1 ;;\n' +
      '  fetch) : > "$CARGO_HOME/fetched"; exit 0 ;;\n' +
      "  llvm-cov)\n" +
      (opts.hook || "").replace(/@D@/g, d) +
      "\n" +
      '    case "$2" in\n' +
      "      --version) exit 0 ;;\n" +
      "      --no-report) if " + GREP + " -q uncovered src/lib.rs; then exit " + (opts.treeExit || 0) + "; else exit 0; fi ;;\n" +
      "      report)\n" +
      '        shift 2; f=; while [ "$#" -gt 0 ]; do if [ "$1" = --output-path ]; then f=$2; fi; shift; done\n' +
      '        printf "' + (opts.lcov || LCOV).replace(/\n/g, "\\n") + '" > "$f"; exit 0 ;;\n' +
      "    esac ;;\n" +
      "esac\n" +
      "exit 0\n",
  );
  put("cargo-llvm-cov", "exit 0\n");
  put("rustc", logCall("rustc") + 'if [ "$1" = --print ] && [ "$2" = sysroot ]; then echo \'' + join(d, "sysroot") + "'; exit 0; fi\nexit 0\n");
  put("rustup", logCall("rustup") + "exit 0\n");
  if (opts.mariadb) put("mariadb", 'echo "mariadb $*" >> \'' + log + "'\ncase \"$*\" in *'SHOW DATABASES'*) echo gate ;; esac\nexit 0\n");
  if (opts.sysrootMode !== undefined) chmodSync(rl, opts.sysrootMode);

  const args = [wt, base, tree, opts.cmd || "cargo test", JSON.stringify(opts.env || { TZ: "UTC" }), JSON.stringify([])];
  const pre = opts.ulimitKb ? [SH, ["-c", "ulimit -v " + opts.ulimitKb + ' && exec "$0" "$@"', PY, "-I", PROG].concat(args)] : [PY, ["-I", PROG].concat(args)];
  const r = spawnSync(pre[0], pre[1], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
    env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)),
  });
  if (opts.sysrootMode !== undefined) chmodSync(rl, 0o755);
  // a dir a hook made unreadable (its path in <d>/locked) is made removable again
  if (existsSync(join(d, "locked"))) for (const p of readFileSync(join(d, "locked"), "utf8").split("\n").filter(Boolean)) if (existsSync(p)) {
        chmodSync(p, 0o755);
        rmSync(dirname(dirname(p)), { recursive: true, force: true });
      }
  let out = null;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    out = null;
  }
  const lines = (f) => (existsSync(f) ? readFileSync(f, "utf8").trim().split("\n") : []);
  // each bwrap call: {argv (after --), binds: [[flag, dest]]}
  const bw = [];
  let cur = [];
  for (const l of lines(blog)) {
    if (l !== "@@END") {
      cur.push(l);
      continue;
    }
    const i = cur.indexOf("--");
    const head = cur.slice(0, i);
    const binds = [];
    for (let k = 0; k < head.length; k++) if (head[k] === "--bind" || head[k] === "--ro-bind") binds.push([head[k], head[k + 2]]);
    bw.push({ argv: cur.slice(i + 1).join(" "), binds });
    cur = [];
  }
  const res = { r, out, calls: lines(log), bw, steps: lines(join(d, "steps.log")), envs: existsSync(envlog) ? readFileSync(envlog, "utf8") : "" };
  rmSync(d, { recursive: true, force: true });
  return res;
}

function check(x, status, findings, reason, msg = "") {
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.ok(x.out, x.r.stdout + x.r.stderr);
  assert.equal(x.out.status, status, msg + JSON.stringify(x.out));
  assert.deepEqual(x.out.findings, findings, JSON.stringify(x.out));
  assert.equal(x.out.reason, reason, JSON.stringify(x.out));
}
const LIB_FINDING = { path: "src/lib.rs", lines: [5, 6, 7] };

// F1
test("9.0.14 review F1: a struct, enum, const or static file with no record and no fn token gives no finding", { skip: SKIP }, () => {
  const types = "/// A struct.\n#[derive(Debug, Clone)]\npub struct S {\n    pub a: i32,\n}\npub enum E { A, B }\npub const C: i32 = 3;\npub static T: &str = \"x\";\n";
  check(fixture({ files: { "src/types.rs": types } }), "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
});

test("9.0.14 review F1: a fn token in a doc comment fails closed (the raw text is read; // lines are never listed)", { skip: SKIP }, () => {
  const types = "/// A struct.\n/// ```\n/// fn x() {}\n/// ```\n#[derive(Debug, Clone)]\npub struct S {\n    pub a: i32,\n}\n";
  check(fixture({ files: { "src/types.rs": types } }), "ran", [LIB_FINDING, { path: "src/types.rs", lines: [5, 6, 7, 8] }], "7 uncovered added line(s) in 2 file(s)");
});

test("9.0.14 review F1: a mod-only mod.rs gives no finding; a trait with signatures only fails closed (known limit)", { skip: SKIP }, () => {
  const files = { "src/m/mod.rs": "//! Module docs.\npub mod x;\npub use x::Y;\n", "src/tr.rs": "pub trait T {\n    fn f(&self) -> i32;\n    fn g<U: Into<i32>>(&self, u: U)\n    where\n        U: Copy;\n}\n" };
  check(fixture({ files }), "ran", [LIB_FINDING, { path: "src/tr.rs", lines: [1, 2, 3, 4, 5, 6] }], "9 uncovered added line(s) in 2 file(s)");
});

test("9.0.14 review F1: a file with a fn body and no record still fails closed (orphan file, trait default, cfg-gated fn)", { skip: SKIP }, () => {
  const files = {
    "src/orphan.rs": "pub fn orphan() -> i32 { 9 }\n",
    "src/trd.rs": "pub trait D {\n    fn d(&self) -> i32 {\n        7\n    }\n}\n",
    "src/feat.rs": '#[cfg(feature = "x")]\npub fn gated() -> i32 {\n    3\n}\n',
  };
  check(
    fixture({ files }),
    "ran",
    [{ path: "src/feat.rs", lines: [1, 2, 3, 4] }, LIB_FINDING, { path: "src/orphan.rs", lines: [1] }, { path: "src/trd.rs", lines: [1, 2, 3, 4, 5] }],
    "13 uncovered added line(s) in 4 file(s)",
  );
});

// F2
test("9.0.14 review F2: an unexpected error (an unreadable sysroot lib/rustlib) prints a not_run JSON verdict, never a traceback", { skip: SKIP || process.getuid?.() === 0 }, () => {
  const x = fixture({ sysrootMode: 0 });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.ok(x.out, "no JSON verdict: " + x.r.stdout + x.r.stderr);
  assert.equal(x.out.status, "not_run");
  assert.match(x.out.reason, /^internal error in the Rust coverage gate: PermissionError/);
  assert.doesNotMatch(x.r.stderr, /Traceback/);
});

test("9.0.14 review F2: large base blobs are streamed to the base copy: the gate runs under a tight address-space limit", { skip: SKIP }, () => {
  // 6 incompressible 24 MiB base files: buffering them in the program needs well over the 320 MiB limit
  const baseFiles = {};
  for (let i = 0; i < 6; i++) baseFiles["assets/blob" + i + ".bin"] = randomBytes(24 << 20);
  const x = fixture({ baseFiles, ulimitKb: 320 * 1024 });
  check(x, "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
  assert.equal(x.calls.filter((l) => l.startsWith("cargo fetch --locked")).length, 1);
});

// F3
test("9.0.14 review F3: an extension-less rust-toolchain in TOML form pins RUSTUP_TOOLCHAIN to its channel", { skip: SKIP }, () => {
  const x = fixture({ files: { "rust-toolchain": '[toolchain]\nchannel = "stable"\ncomponents = ["llvm-tools"]\n' } });
  check(x, "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
  assert.ok(x.calls.some((l) => l === "rustc --print sysroot"));
  // every logged call (host and sandbox) carries the channel
  const blocks = x.envs.split(/^(?=(?:cargo|rustc|rustup) )/m).filter(Boolean);
  assert.ok(blocks.length >= 5, x.envs);
  for (const b of blocks) assert.match(b, /^RUSTUP_TOOLCHAIN=stable$/m, b.split("\n")[0]);
});

test("9.0.14 review F3: an extension-less TOML rust-toolchain with a path is still refused, no tool runs", { skip: SKIP }, () => {
  const x = fixture({ files: { "rust-toolchain": '[toolchain]\npath = "/opt/tc"\n' } });
  assert.equal(x.out.status, "not_run");
  assert.match(x.out.reason, /^rust-toolchain is refused/);
  assert.deepEqual(x.calls, []);
});

// M23
test("9.0.14 review M23: a rust-toolchain symlink whose target text is a plain channel is refused, no tool runs", { skip: SKIP }, () => {
  const x = fixture({ links: { "rust-toolchain": "stable" } });
  assert.equal(x.out.status, "not_run", JSON.stringify(x.out));
  assert.match(x.out.reason, /^rust-toolchain is refused/);
  assert.deepEqual(x.calls, []);
});

// M24
test("9.0.14 review M24: `cargo test -p terraform` is refused before any tool runs", { skip: SKIP }, () => {
  const x = fixture({ cmd: "cargo test -p terraform" });
  assert.notEqual(x.r.status, 0);
  assert.match(x.r.stderr, /refusing a terraform-family program in test_cmd/);
  assert.equal(x.out, null);
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.bw, []);
});

test("9.0.14 review M24 (triangulation): `cargo test -p tofu` and `--package digger` are refused too; `-p terra` runs", { skip: SKIP }, () => {
  for (const cmd of ["cargo test -p tofu", "cargo test --package digger"]) {
    const x = fixture({ cmd });
    assert.notEqual(x.r.status, 0, cmd);
    assert.deepEqual(x.calls, [], cmd);
  }
  const ok = fixture({ cmd: "cargo test -p terra" });
  check(ok, "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
});

// M17 / M18
const kinds = (call) => {
  // the gate's private dirs (siblings of its cargo home), by their last path segment, per bind flag
  const ch = call.binds.find(([, p]) => p.endsWith("/cargo-home"));
  assert.ok(ch, JSON.stringify(call.binds));
  const work = dirname(ch[1]);
  const out = { rw: [], ro: [] };
  for (const [f, p] of call.binds) if (dirname(p) === work) out[f === "--bind" ? "rw" : "ro"].push(p.split("/").pop());
  out.rw.sort();
  out.ro.sort();
  return out;
};

test("9.0.14 review M17: the test step binds the cargo home and the target dir rw, HOME ro, and never the report dir", { skip: SKIP }, () => {
  const x = fixture();
  check(x, "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
  const steps = x.bw.filter((c) => c.argv.includes("llvm-cov --no-report test"));
  assert.equal(steps.length, 1, JSON.stringify(x.bw.map((c) => c.argv)));
  assert.deepEqual(kinds(steps[0]), { rw: ["cargo-home", "target"], ro: ["home"] }, JSON.stringify(steps[0].binds));
  const ver = x.bw.filter((c) => c.argv.includes("llvm-cov --version"));
  assert.deepEqual(kinds(ver[0]), { rw: ["cargo-home", "target"], ro: ["home"] });
});

test("9.0.14 review M18: the report step binds the target dir and the report dir rw, HOME and the cargo home ro", { skip: SKIP }, () => {
  const x = fixture();
  const rep = x.bw.filter((c) => c.argv.includes("llvm-cov report --lcov"));
  assert.equal(rep.length, 1, JSON.stringify(x.bw.map((c) => c.argv)));
  assert.deepEqual(kinds(rep[0]), { rw: ["rep", "target"], ro: ["cargo-home", "home"] }, JSON.stringify(rep[0].binds));
});

// M26
test("9.0.14 review M26: a red tree resets the test database between the tree and the base test steps", { skip: SKIP }, () => {
  const env = { TZ: "UTC", P_TEST_DSN: "mysql://u:pw@127.0.0.1:3306/gate" };
  const x = fixture({ treeExit: 3, env, mariadb: true });
  assert.equal(x.out?.status, "not_run", x.r.stdout + x.r.stderr);
  assert.equal(x.out.reason, "tree red, base green: the judged tree fails test_cmd in the scratch copy (exit 3)");
  const steps = x.calls.map((l, i) => [l, i]).filter(([l]) => l === "cargo llvm-cov --no-report test").map(([, i]) => i);
  assert.equal(steps.length, 2, x.calls.join("\n"));
  const drop = x.calls.findIndex((l) => l.startsWith("mariadb ") && l.includes("DROP DATABASE `gate`;") && l.includes("CREATE DATABASE `gate`;"));
  assert.ok(drop > steps[0] && drop < steps[1], x.calls.join("\n"));
});

test("9.0.14 review M26 (triangulation): a green tree makes no database reset", { skip: SKIP }, () => {
  const env = { TZ: "UTC", P_TEST_DSN: "mysql://u:pw@127.0.0.1:3306/gate" };
  const x = fixture({ env, mariadb: true });
  check(x, "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
  assert.ok(!x.calls.some((l) => l.includes("DROP DATABASE")), x.calls.join("\n"));
});

// security review 1: the fetched cargo home stays pristine; every sandboxed step gets a fresh copy of it
const STEPLOG = (extra) =>
  '[ -e "$CARGO_HOME/planted" ] && p=yes || p=no; [ -e "$CARGO_HOME/fetched" ] && f=yes || f=no; echo "$2 planted=$p fetched=$f" >> \'@D@/steps.log\'\n' +
  'if [ "$2" = --no-report ]; then : > "$CARGO_HOME/planted"; fi\n' +
  (extra || "");

test("9.0.14 security 1: a file the tree test step plants in CARGO_HOME is gone at the report step; the fetched files stay", { skip: SKIP }, () => {
  const x = fixture({ hook: STEPLOG() });
  check(x, "ran", [LIB_FINDING], "3 uncovered added line(s) in 1 file(s)");
  assert.deepEqual(x.steps, ["--version planted=no fetched=yes", "--no-report planted=no fetched=yes", "report planted=no fetched=yes"]);
});

test("9.0.14 security 1 (red path): the base re-run does not see the tree run's planted file", { skip: SKIP }, () => {
  const x = fixture({ hook: STEPLOG(), treeExit: 3 });
  assert.equal(x.out?.reason, "tree red, base green: the judged tree fails test_cmd in the scratch copy (exit 3)", x.r.stdout + x.r.stderr);
  assert.deepEqual(x.steps, ["--version planted=no fetched=yes", "--no-report planted=no fetched=yes", "--no-report planted=no fetched=yes"]);
});

// security review 2: after the first sandboxed test step an unexpected error is a non-zero exit, never a not_run
const LOCK_TARGET =
  'if [ "$2" = --no-report ]; then ' + MKDIR + ' -p "$CARGO_TARGET_DIR/x/y"; ' + CHMOD + ' 000 "$CARGO_TARGET_DIR/x"; echo "$CARGO_TARGET_DIR/x" >> \'@D@/locked\'; fi\n';

test("9.0.14 security 2: a red tree whose test step leaves an undeletable target dir ends with a non-zero exit, no not_run verdict", { skip: SKIP || process.getuid?.() === 0 }, () => {
  const x = fixture({ hook: LOCK_TARGET, treeExit: 3 });
  assert.notEqual(x.r.status, 0, x.r.stdout);
  assert.equal(x.out, null, x.r.stdout);
  assert.match(x.r.stderr, /after the first test step/);
});

test("9.0.14 security 2 (triangulation): an error before any test step is still a not_run verdict", { skip: SKIP || process.getuid?.() === 0 }, () => {
  const x = fixture({ sysrootMode: 0, treeExit: 3 });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out?.status, "not_run");
});

// security review 3: any fn token fails closed (no signature parsing)
test("9.0.14 security 3: a fn with a `;` inside a bracket in its signature and no record fails closed", { skip: SKIP }, () => {
  const files = {
    "src/arr.rs": "pub fn f(x: [u8; 4]) -> u8 {\n    x[0]\n}\n",
    "src/cg.rs": "pub fn g<T: Copy, const N: usize>(a: [T; N]) -> [T; N] {\n    a\n}\n",
  };
  check(fixture({ files }), "ran", [{ path: "src/arr.rs", lines: [1, 2, 3] }, { path: "src/cg.rs", lines: [1, 2, 3] }, LIB_FINDING], "9 uncovered added line(s) in 3 file(s)");
});

test("9.0.14 security 3: bodiless trait and extern signatures and a fn type fail closed too; so does a fn in a block comment", { skip: SKIP }, () => {
  const files = { "src/tr2.rs": "pub trait T {\n    fn h(&self, x: [u8; 2]) -> [u8; 2];\n}\nextern \"C\" {\n    fn ext(p: *const [u8; 4]);\n}\npub type F = fn([u8; 3]);\n" };
  check(fixture({ files }), "ran", [LIB_FINDING, { path: "src/tr2.rs", lines: [1, 2, 3, 4, 5, 6, 7] }], "10 uncovered added line(s) in 2 file(s)");
  const files2 = { "src/bc.rs": "/*\nfn hidden() {}\n*/\npub struct Q;\n" };
  check(fixture({ files: files2 }), "ran", [{ path: "src/bc.rs", lines: [1, 2, 3, 4] }, LIB_FINDING], "7 uncovered added line(s) in 2 file(s)");
});

// security review 4: the no-record check reads the judged tree object, not the copy the test step can change
test("9.0.14 security 4: a test step that rewrites a no-record .rs file to be code-free does not hide its lines", { skip: SKIP }, () => {
  const hook = 'if [ "$2" = --no-report ]; then printf "pub struct X;\\n" > src/extra.rs; fi\n';
  const x = fixture({ files: { "src/extra.rs": "pub fn e() -> i32 {\n    1\n}\n" }, hook });
  check(x, "ran", [{ path: "src/extra.rs", lines: [1, 2, 3] }, LIB_FINDING], "6 uncovered added line(s) in 2 file(s)");
});

test("9.0.14 security 4: a .rs symlink with no record fails closed (its added line is a finding)", { skip: SKIP }, () => {
  const x = fixture({ links: { "src/link.rs": "struct_only.rs" } });
  check(x, "ran", [LIB_FINDING, { path: "src/link.rs", lines: [1] }], "4 uncovered added line(s) in 2 file(s)");
});

// security review 5: comments and strings are not parsed: any fn token fails closed
test("9.0.14 security 5: a `;` in a block comment or a trailing // comment of a signature does not hide the fn body", { skip: SKIP }, () => {
  const files = {
    "src/bc2.rs": "pub fn f() /* ; */ -> i32 {\n    1\n}\n",
    "src/tc.rs": "pub fn f() -> i32 // a; b\n{\n    1\n}\n",
  };
  check(fixture({ files }), "ran", [{ path: "src/bc2.rs", lines: [1, 2, 3] }, LIB_FINDING, { path: "src/tc.rs", lines: [1, 2, 3, 4] }], "10 uncovered added line(s) in 3 file(s)");
});

test("9.0.14 security 5: `// */ fn f() {` after an open /* fails closed; a lifetime in a bodiless trait fn fails closed too", { skip: SKIP }, () => {
  // the whole-line // line is code here (the /* block ends at its */); the file fails closed, // lines are never listed
  const files = { "src/open.rs": "/*\n// */ pub fn f() -> i32 {\n    1\n}\n" };
  check(fixture({ files }), "ran", [LIB_FINDING, { path: "src/open.rs", lines: [1, 3, 4] }], "6 uncovered added line(s) in 2 file(s)");
  // a bodiless trait fn with a lifetime: a fn token, so it fails closed
  const files2 = { "src/lt.rs": "pub trait L {\n    fn g<'a>(x: &'a str) -> &'a str;\n}\n" };
  check(fixture({ files: files2 }), "ran", [LIB_FINDING, { path: "src/lt.rs", lines: [1, 2, 3] }], "6 uncovered added line(s) in 2 file(s)");
});

// review H1: in a file WITH a record, an added line with no DA row is a finding when the file's added lines name cfg(,
// cfg_attr(, coverage(off) or macro_rules! (cargo llvm-cov writes no DA row for an inactive cfg item or an unused arm)
const CFG_LIB = BASE_LIB + '\n#[cfg(not(test))]\npub fn prod_only() -> i32 {\n    let k = 2;\n    k * 21\n}\npub struct S;\n';
// lines 1-3 covered; 5-9 (the cfg'd-out fn) and 10 (a struct) have no DA row
const CFG_LCOV = "SF:$(pwd)/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nend_of_record\n";

test("9.0.14 review H1: a #[cfg(not(test))] fn with no DA rows in a recorded file: its added lines are findings (not the #[ line or a lone })", { skip: SKIP }, () => {
  check(fixture({ lib: CFG_LIB, lcov: CFG_LCOV }), "ran", [{ path: "src/lib.rs", lines: [6, 7, 8, 10] }], "4 uncovered added line(s) in 1 file(s)");
});

test("9.0.14 review H1 (triangulation): cfg_attr(, coverage(off) and macro_rules! in the added lines trigger it too", { skip: SKIP }, () => {
  // a #[ line is never itself a finding; a macro_rules! line is
  for (const [mark, lines] of [['#[cfg_attr(test, derive(Debug))]', [6]], ["#[coverage(off)]", [6]], ["macro_rules! m { () => { 1 } }", [5, 6]]]) {
    const lib = BASE_LIB + "\n" + mark + "\npub struct S;\n";
    check(fixture({ lib, lcov: CFG_LCOV }), "ran", [{ path: "src/lib.rs", lines }], lines.length + " uncovered added line(s) in 1 file(s)", mark);
  }
});

test("9.0.14 review H1 (boundary): a plain struct-plus-fn change with no cfg keeps today's rule (no DA row is not a finding)", { skip: SKIP }, () => {
  const lib = BASE_LIB + "\npub struct S {\n    pub a: i32,\n}\npub fn b() -> i32 {\n    2\n}\n";
  const lcov = "SF:$(pwd)/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:8,0\nDA:9,0\nDA:10,0\nend_of_record\n";
  check(fixture({ lib, lcov }), "ran", [{ path: "src/lib.rs", lines: [8, 9, 10] }], "3 uncovered added line(s) in 1 file(s)");
  // a plain #[cfg(test)] module does not trigger it: cargo llvm-cov test compiles it
  const lib3 = lib + "#[cfg(test)]\nmod t {\n    #[test]\n    fn t() {}\n}\n";
  const lcov3 = lcov.replace("end_of_record", "DA:14,1\nDA:15,1\nend_of_record");
  check(fixture({ lib: lib3, lcov: lcov3 }), "ran", [{ path: "src/lib.rs", lines: [8, 9, 10] }], "3 uncovered added line(s) in 1 file(s)");
  // but cfg(all(test, ...)) does
  const lib4 = lib + "#[cfg(all(test, unix))]\nmod t {}\n";
  check(fixture({ lib: lib4, lcov }), "ran", [{ path: "src/lib.rs", lines: [5, 6, 8, 9, 10, 12] }], "6 uncovered added line(s) in 1 file(s)");
});

// review H2: tests/, examples/, benches/ and build.rs are not measured only directly under a crate root (a dir with a
// Cargo.toml in the judged tree)
test("9.0.14 review H2: src/tests/mod.rs and src/examples/mod.rs are production code and give findings", { skip: SKIP }, () => {
  const files = { "src/tests/mod.rs": "pub fn untested_prod() -> i32 {\n    let z = 3;\n    z + 4\n}\n", "src/examples/mod.rs": "pub fn untested_prod2() -> i32 {\n    5\n}\n" };
  check(
    fixture({ files }),
    "ran",
    [{ path: "src/examples/mod.rs", lines: [1, 2, 3] }, LIB_FINDING, { path: "src/tests/mod.rs", lines: [1, 2, 3, 4] }],
    "10 uncovered added line(s) in 3 file(s)",
  );
});

test("9.0.14 review H2: a workspace member's tests/ and build.rs are not measured; its src/benches/ and a nested build.rs are", { skip: SKIP }, () => {
  const files = {
    "sub/Cargo.toml": '[package]\nname = "s"\nversion = "0.1.0"\n',
    "sub/tests/t.rs": "fn t() {}\n",
    "sub/build.rs": "fn main() {}\n",
    "tests/it.rs": "fn it() {}\n",
    "sub/src/benches/b.rs": "pub fn b() {}\n",
    "src/x/build.rs": "pub fn y() {}\n",
  };
  check(
    fixture({ files }),
    "ran",
    [LIB_FINDING, { path: "src/x/build.rs", lines: [1] }, { path: "sub/src/benches/b.rs", lines: [1] }],
    "5 uncovered added line(s) in 3 file(s); not measured (tests, examples, benches or build.rs): sub/build.rs, sub/tests/t.rs, tests/it.rs",
  );
});

// review B1: the H1 mark is read from the whole judged blob (whitespace-tolerant), not from the added lines; in a marked
// file an added line with no DA row is not a finding when it is blank, a lone brace or bracket, a // or #[ line, or a
// use / mod / extern crate line
const FEAT = '#[cfg(feature = "extra")]\npub fn feat() -> i32 {\n    1\n}\n';
const FEAT2 = '#[cfg(feature = "extra")]\npub fn feat() -> i32 {\n    let x = 40;\n    let y = x * 2;\n    y + 1\n}\n';
// base lib 1-3 covered, lines 4-7 the cfg'd-out fn; judged: lines 6-8 replace the body line 6
const B1_LCOV = "SF:$(pwd)/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nend_of_record\n";

test("9.0.14 review B1: an edit inside an existing cfg'd-out fn (the attribute unchanged) gives findings", { skip: SKIP }, () => {
  const x = fixture({ baseLib: BASE_LIB + FEAT, lib: BASE_LIB + FEAT2, lcov: B1_LCOV });
  check(x, "ran", [{ path: "src/lib.rs", lines: [6, 7, 8] }], "3 uncovered added line(s) in 1 file(s)");
});

test("9.0.14 review B1b: a new arm in an existing macro_rules! gives findings", { skip: SKIP }, () => {
  const base = BASE_LIB + "macro_rules! m {\n    (a) => { 1 };\n}\n";
  const lib = BASE_LIB + "macro_rules! m {\n    (a) => { 1 };\n    (b) => {{\n        let z = 5;\n        z * 3\n    }};\n}\n";
  // added lines 6-9: '(b) => {{', 'let z = 5;', 'z * 3', '}};' (no DA rows; '}};' is not a lone brace)
  check(fixture({ baseLib: base, lib, lcov: B1_LCOV }), "ran", [{ path: "src/lib.rs", lines: [6, 7, 8, 9] }], "4 uncovered added line(s) in 1 file(s)");
});

test("9.0.14 review B1 F1: whitespace and split-line variants of cfg, cfg_attr, coverage(off) and macro_rules! mark the file", { skip: SKIP }, () => {
  const body = "pub fn feat() -> i32 {\n    let x = 40;\n    x + 2\n}\n";
  for (const mark of ['#[cfg (feature = "extra")]\n', '#[cfg\n(feature = "extra")]\n', "#[cfg_attr (test, derive(Debug))]\n", "#[coverage (off)]\n", "macro_rules ! n { () => {} }\n"]) {
    // base: lib + the mark + a one-line stub fn; judged: the fn body grows (lines after the mark)
    const base = BASE_LIB + mark + "pub fn feat() -> i32 { 1 }\n";
    const lib = BASE_LIB + mark + body;
    const n = 4 + mark.split("\n").length - 1;
    check(fixture({ baseLib: base, lib, lcov: B1_LCOV }), "ran", [{ path: "src/lib.rs", lines: [n, n + 1, n + 2] }], "3 uncovered added line(s) in 1 file(s)", JSON.stringify(mark));
  }
});

test("9.0.14 review B1: a file whose only cfg is #[cfg(test)] (any spacing) is not marked", { skip: SKIP }, () => {
  for (const t of ["#[cfg(test)]", "#[cfg( test )]", "#[cfg (test)]"]) {
    const lib = BASE_LIB + "pub struct S {\n    pub a: i32,\n}\n" + t + "\nmod tests {\n    #[test]\n    fn t() {}\n}\n";
    const lcov = "SF:$(pwd)/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:10,1\nDA:11,1\nend_of_record\n";
    check(fixture({ lib, lcov }), "ran", [], null, t);
  }
});

test("9.0.14 review B1: in a marked file, blank, lone-brace, //, #[, use, mod and extern crate lines with no DA row are not findings", { skip: SKIP }, () => {
  const lib = BASE_LIB + "#[cfg(unix)]\nuse std::fmt;\npub use std::io;\nmod m {\n}\npub mod n {}\nextern crate core;\n// note\n]\n)\n};\npub struct S;\n";
  // added lines 4-15, none with a DA row; 'pub mod n {}' (9, something after the {) and 'pub struct S;' (15) are findings
  check(fixture({ lib, lcov: B1_LCOV }), "ran", [{ path: "src/lib.rs", lines: [9, 15] }], "2 uncovered added line(s) in 1 file(s)");
});

// review B2: the skip list matches whole lines; code after an attribute, a mod header or a use is a finding
test("9.0.14 review B2: one-line code behind #[...], mod m { ... } or use ...; is a finding", { skip: SKIP }, () => {
  for (const ln of ["#[cfg(not(test))] pub fn f() -> i32 { 1 }", "mod m { pub fn f() -> i32 { 1 } }", "use a::{b, c}; fn g() {}"]) {
    const lib = BASE_LIB + "#[cfg(unix)]\n" + ln + "\n";
    // line 4 is a bare attribute (skipped); line 5 holds code with no DA row
    check(fixture({ lib, lcov: B1_LCOV }), "ran", [{ path: "src/lib.rs", lines: [5] }], "1 uncovered added line(s) in 1 file(s)", ln);
  }
});

test("9.0.14 review B2: bare attributes, mod and use declarations and extern crate stay skipped", { skip: SKIP }, () => {
  const lib = BASE_LIB + '#[cfg(feature = "x")]\npub mod m;\nmod n {\n}\nuse a::{b, c};\npub(crate) use d::e;\nextern crate x;\nextern crate y as z;\n#![allow(dead_code)]\npub struct S;\n';
  // added lines 4-13; only 'pub struct S;' (13) is a finding
  check(fixture({ lib, lcov: B1_LCOV }), "ran", [{ path: "src/lib.rs", lines: [13] }], "1 uncovered added line(s) in 1 file(s)");
});
