// max 9.0.14 (yaadgaar #249, child B of #146) AC11: the Rust coverage gate's host-side calls cannot be steered by files
// above their cwd. Three host calls run with cwd / (never inside the judged tree or the plan base copy):
//   rustc --print sysroot
//   cargo locate-project --workspace --message-format plain --manifest-path <base-src>/Cargo.toml
//   cargo fetch --locked --manifest-path <base-src>/Cargo.toml
// - RUSTUP_HOME on each is the AC8 rule: the program's own process env RUSTUP_HOME when non-empty, else
//   <process HOME>/.rustup; set only when that is an absolute dir, left out otherwise.
// - The fetch runs only when locate-project's stdout (stripped) has the same realpath as <base-src>/Cargo.toml.
//   Another path: not_run, reason starts 'cargo fetch prefill refused:'. Nothing printed: the same.
// - A non-zero locate-project: not_run, reason starts 'cargo fetch prefill failed: cargo locate-project'.
// - In every not_run case no fetch and no sandboxed `cargo llvm-cov` call follow.
//
// The fixture is the standard Rust stub fixture of the plan doc (docs/plans/max-146-b-...md) with the main AC1 tree.
// dont_care: the text after the reason prefixes; the locate-project timeout.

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

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const CARGO_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: lines 4-12 added
const MAIN_LIB = "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const LCOV_BODY = ["DA:1,1", "DA:2,1", "DA:3,1", "DA:6,1", "DA:7,1", "DA:8,1", "DA:10,0", "DA:11,0", "DA:12,0"];

// a stub shell script that logs its call and its whole environment; `body` runs after the logging
function stub(name, log, envlog, body) {
  return (
    "#!/bin/sh\n" +
    'echo "' + name + ' $*" >> \'' + log + "'\n" +
    '{ echo "@@ ' + name + ' $* | pwd=$(pwd -P)"; ' + ENVBIN + "; } >> '" + envlog + "'\n" +
    body +
    "\n"
  );
}

// opts: {locate (stub shell snippet for `cargo locate-project`, or a function of <d> that returns it), rustupHome ("none" | path), homeRustup (mkdir <home>/.rustup),
//        cmd}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014h-")));
  try {
    const wt = join(d, "wt");
    const bin = join(d, "bin");
    const home = join(d, "home");
    mkdirSync(join(wt, "src"), { recursive: true });
    mkdirSync(bin);
    mkdirSync(home);
    mkdirSync(join(d, "rustup"));
    if (opts.homeRustup) mkdirSync(join(home, ".rustup"));
    if (opts.rustupHome && opts.rustupHome !== "none") mkdirSync(join(d, opts.rustupHome), { recursive: true });
    const llvmBin = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
    mkdirSync(llvmBin, { recursive: true });
    for (const n of ["llvm-cov", "llvm-profdata"]) {
      writeFileSync(join(llvmBin, n), "#!/bin/sh\nexit 0\n");
      chmodSync(join(llvmBin, n), 0o755);
    }
    writeFileSync(join(wt, "Cargo.toml"), CARGO_TOML);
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
    const locate =
      (typeof opts.locate === "function" ? opts.locate(d) : opts.locate) ||
      // the realpath of the --manifest-path value
      'd=${mp%/*}; echo "$(cd "$d" && pwd -P)/Cargo.toml"';
    const cargoBody =
      'case "$1" in\n' +
      "  locate-project)\n" +
      '    mp=; prev=; for a in "$@"; do [ "$prev" = --manifest-path ] && mp=$a; prev=$a; done\n' +
      "    " + locate + "\n    exit $?;;\n" +
      "  fetch) exit 0;;\n" +
      "  llvm-cov)\n" +
      '    case "$2" in\n' +
      "      --version) exit 0;;\n" +
      "      report)\n" +
      '        out=; prev=; for a in "$@"; do [ "$prev" = --output-path ] && out=$a; prev=$a; done\n' +
      '        p=$(pwd -P)\n' +
      '        { echo "SF:$p/src/lib.rs"; ' + LCOV_BODY.map((l) => 'echo "' + l + '"; ').join("") + 'echo end_of_record; } > "$out"\n' +
      "        exit 0;;\n" +
      "      *) exit 0;;\n" +
      "    esac;;\n" +
      "esac\nexit 0";
    writeFileSync(join(bin, "cargo"), stub("cargo", log, envlog, cargoBody));
    writeFileSync(join(bin, "cargo-llvm-cov"), stub("cargo-llvm-cov", log, envlog, "exit 0"));
    writeFileSync(join(bin, "rustc"), stub("rustc", log, envlog, 'echo "' + join(d, "sysroot") + '"'));
    writeFileSync(join(bin, "rustup"), stub("rustup", log, envlog, "exit 0"));
    for (const n of ["cargo", "cargo-llvm-cov", "rustc", "rustup"]) chmodSync(join(bin, n), 0o755);

    const penv = Object.assign({ PATH: bin, HOME: home }, bwrapOk(bin));
    if (opts.rustupHome === undefined) penv.RUSTUP_HOME = join(d, "rustup");
    else if (opts.rustupHome !== "none") penv.RUSTUP_HOME = join(d, opts.rustupHome);
    const args = [wt, base, tree, opts.cmd || "cargo test", JSON.stringify({ TZ: "UTC" }), JSON.stringify([])];
    const r = spawnSync(PY, ["-I", PROG].concat(args), { encoding: "utf8", env: penv, timeout: 120000 });
    const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
    const envs = [];
    if (existsSync(envlog)) {
      for (const sec of readFileSync(envlog, "utf8").split("@@ ").filter(Boolean)) {
        const lines = sec.split("\n").filter(Boolean);
        const m = /^(.*) \| pwd=(.*)$/.exec(lines[0]);
        const env = {};
        for (const l of lines.slice(1)) {
          const i = l.indexOf("=");
          if (i > 0) env[l.slice(0, i)] = l.slice(i + 1);
        }
        envs.push({ call: m ? m[1] : lines[0], pwd: m ? m[2] : null, env });
      }
    }
    return { d, wt, r, out: r.status === 0 ? JSON.parse(r.stdout) : null, calls, envs };
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

const SYSROOT = "rustc --print sysroot";
const LOCATE_RE = /^cargo locate-project --workspace --message-format plain --manifest-path (\/\S*)\/Cargo\.toml$/;
const fetchLines = (x) => x.calls.filter((c) => c.startsWith("cargo fetch"));
const covLines = (x) => x.calls.filter((c) => c.startsWith("cargo llvm-cov"));
const hostEnvs = (x) => x.envs.filter((e) => e.call === SYSROOT || e.call.startsWith("cargo locate-project") || e.call.startsWith("cargo fetch"));

// AC11 main/triangulation shared check: the three host calls, in order, same base-src, cwd /, RUSTUP_HOME `want`
// (null: the variable is absent)
function assertHost(x, want) {
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", JSON.stringify(x.out));
  const iRustc = x.calls.indexOf(SYSROOT);
  const iLoc = x.calls.findIndex((c) => c.startsWith("cargo locate-project"));
  const iFetch = x.calls.findIndex((c) => c.startsWith("cargo fetch"));
  assert.ok(iRustc >= 0 && iLoc > iRustc && iFetch > iLoc, x.calls.join("\n"));
  const m = LOCATE_RE.exec(x.calls[iLoc]);
  assert.ok(m, x.calls[iLoc]);
  const B = m[1];
  assert.notEqual(B, x.wt);
  assert.equal(x.calls[iFetch], "cargo fetch --locked --manifest-path " + B + "/Cargo.toml");
  assert.equal(x.calls.filter((c) => c === SYSROOT).length, 1, x.calls.join("\n"));
  assert.equal(x.calls.filter((c) => c.startsWith("cargo locate-project")).length, 1, x.calls.join("\n"));
  assert.equal(fetchLines(x).length, 1, x.calls.join("\n"));
  // the sandboxed runs come after the prefill
  const iCov = x.calls.findIndex((c) => c.startsWith("cargo llvm-cov"));
  assert.ok(iCov > iFetch, x.calls.join("\n"));
  const hs = hostEnvs(x);
  assert.equal(hs.length, 3, JSON.stringify(hs.map((h) => h.call)));
  for (const h of hs) {
    assert.equal(h.pwd, "/", h.call);
    if (want === null) assert.ok(!("RUSTUP_HOME" in h.env), h.call + " has RUSTUP_HOME=" + h.env.RUSTUP_HOME);
    else assert.equal(h.env.RUSTUP_HOME, want, h.call);
  }
}

test("9.0.14 #249 AC11 main: the three host calls run in order with cwd / and RUSTUP_HOME=<d>/rustup", { skip: !HAVE_PY }, () => {
  // AC11: the standard fixture: process env RUSTUP_HOME=<d>/rustup, HOME=<d>/home; calls log and pwd/RUSTUP_HOME of each
  const x = fixture();
  assertHost(x, join(x.d, "rustup"));
});

test("9.0.14 #249 AC11 main (triangulation): another process RUSTUP_HOME dir is the value on each host call", { skip: !HAVE_PY }, () => {
  // AC11: RUSTUP_HOME is the program's own process env value, not a fixed path
  const x = fixture({ rustupHome: "rustup-other" });
  assertHost(x, join(x.d, "rustup-other"));
});

test("9.0.14 #249 AC11 boundary: no RUSTUP_HOME in the process env and no <HOME>/.rustup: the host calls have none", { skip: !HAVE_PY }, () => {
  // AC11: PATH=<d>/bin, HOME=<d>/home (no .rustup), no RUSTUP_HOME: pwd=/ and no RUSTUP_HOME on each host call
  const x = fixture({ rustupHome: "none" });
  assertHost(x, null);
});

test("9.0.14 #249 AC11 boundary (triangulation): no RUSTUP_HOME but a <HOME>/.rustup dir: that dir is the value", { skip: !HAVE_PY }, () => {
  // AC11: else <process HOME>/.rustup, set when it is an absolute dir
  const x = fixture({ rustupHome: "none", homeRustup: true });
  assertHost(x, join(x.d, "home", ".rustup"));
});

function assertRefused(x, prefix) {
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "not_run", JSON.stringify(x.out));
  assert.ok(x.out.reason.startsWith(prefix), x.out.reason);
  assert.deepEqual(fetchLines(x), [], x.calls.join("\n"));
  assert.deepEqual(covLines(x), [], x.calls.join("\n"));
}

test("9.0.14 #249 AC11 refusal: a locate-project path other than <base-src>/Cargo.toml: no fetch, no sandboxed call", { skip: !HAVE_PY }, () => {
  // AC11: the stub locate-project prints '<d>/elsewhere/Cargo.toml'
  const x = fixture({ locate: (d) => 'echo "' + d + '/elsewhere/Cargo.toml"' });
  assertRefused(x, "cargo fetch prefill refused:");
  assert.ok(x.calls.some((c) => c.startsWith("cargo locate-project")), x.calls.join("\n"));
});

test("9.0.14 #249 AC11 refusal (triangulation): the judged worktree's Cargo.toml is refused too", { skip: !HAVE_PY }, () => {
  // AC11: only the realpath of <base-src>/Cargo.toml passes; the worktree manifest is another file
  const x = fixture({ locate: (d) => 'echo "' + d + '/wt/Cargo.toml"' });
  assertRefused(x, "cargo fetch prefill refused:");
});

test("9.0.14 #249 AC11 refusal: locate-project prints nothing and exits 0: no fetch", { skip: !HAVE_PY }, () => {
  // AC11: the stub locate-project prints nothing and exits 0
  const x = fixture({ locate: "exit 0" });
  assertRefused(x, "cargo fetch prefill refused:");
});

test("9.0.14 #249 AC11 refusal (triangulation): locate-project prints only blanks: no fetch", { skip: !HAVE_PY }, () => {
  // AC11: stdout is stripped; an empty result is not the base manifest
  const x = fixture({ locate: 'echo "   "; exit 0' });
  assertRefused(x, "cargo fetch prefill refused:");
});

test("9.0.14 #249 AC11 boundary: locate-project prints '<B>/./Cargo.toml': the realpaths match and the fetch runs once", { skip: !HAVE_PY }, () => {
  // AC11: <B> is the dir of the --manifest-path value, then '/./Cargo.toml' and a newline
  const x = fixture({ locate: 'echo "${mp%/*}/./Cargo.toml"' });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", JSON.stringify(x.out));
  assert.equal(fetchLines(x).length, 1, x.calls.join("\n"));
});

test("9.0.14 #249 AC11 boundary (triangulation): locate-project prints a '..' detour back to <B>/Cargo.toml: the fetch runs once", { skip: !HAVE_PY }, () => {
  // AC11: the compare is by realpath, not by text
  const x = fixture({ locate: 'd=${mp%/*}; printf "%s" "$d/../${d##*/}/Cargo.toml"' });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.out.status, "ran", JSON.stringify(x.out));
  assert.equal(fetchLines(x).length, 1, x.calls.join("\n"));
});

test("9.0.14 #249 AC11 failure: locate-project exits 101: not_run 'cargo fetch prefill failed: cargo locate-project', no fetch", { skip: !HAVE_PY }, () => {
  // AC11: the stub locate-project exits 101
  const x = fixture({ locate: "exit 101" });
  assertRefused(x, "cargo fetch prefill failed: cargo locate-project");
});

test("9.0.14 #249 AC11 failure (triangulation): exit 1 with the right path printed is still a failure", { skip: !HAVE_PY }, () => {
  // AC11: a non-zero locate-project gives the failed reason, whatever it printed
  const x = fixture({ locate: 'echo "$(cd "${mp%/*}" && pwd -P)/Cargo.toml"; exit 1' });
  assertRefused(x, "cargo fetch prefill failed: cargo locate-project");
});
