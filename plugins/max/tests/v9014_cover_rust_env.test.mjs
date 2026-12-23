// max 9.0.14 (yaadgaar #249, child B of #146): the Rust changed-line coverage gate in cover_diff.py.
// This file covers AC8, the scrubbed env of every cargo call:
// - each sandboxed cargo call gets an env built from nothing: PATH, a private HOME, CARGO_HOME and
//   CARGO_TARGET_DIR of this run, CARGO_NET_OFFLINE=true, CARGO_TERM_COLOR=never, RUSTUP_AUTO_INSTALL=0,
//   RUSTUP_HOME, and from the plan env only the allowlisted names and *_TEST_DSN names;
// - the host prefill env (cargo fetch) holds the same HOME, CARGO_HOME, RUSTUP_AUTO_INSTALL=0 and RUSTUP_HOME,
//   and no registry token, RUSTFLAGS, RUSTC_WRAPPER or CARGO_NET_OFFLINE;
// - the private dirs are gone after the run;
// - RUSTUP_HOME follows one rule on every call: the program's own process env RUSTUP_HOME when non-empty, else
//   <process HOME>/.rustup; set only when that value is an absolute path to an existing dir, else left out.
//
// The standard Rust stub fixture of the plan doc: stub cargo, cargo-llvm-cov, rustc and rustup scripts on a
// stub-only PATH, the harness's pass-through bwrap, and the main AC1 tree. Each stub logs the whole env of
// every call. No real cargo runs.
//
// dont_care: the exact PATH value of each call; LANG and other variables the program adds that the criterion
// does not name (except that no dropped name may appear); where under the system temp dir the private dirs are made.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const [ENVBIN, MKDIR] = ["env", "mkdir"].map(which);

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_TOML = '[package]\nname = "p"\nversion = "0.1.0"\n';
const BASE_LOCK = "# base lock\n";
const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
// the main AC1 tree: lines 4-12 added, lines 10-12 are the uncovered ones
const MAIN_LIB = "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const LCOV_LINES = ["DA:1,1", "DA:2,1", "DA:3,1", "DA:6,1", "DA:7,1", "DA:8,1", "DA:10,0", "DA:11,0", "DA:12,0"];

// opts: {cmd, plan (the plan env object), proc ((d) => extra process env; a null value removes the name),
//        dotRustup (make <d>/home/.rustup), red (the test step exits 1 when src/lib.rs contains 'uncovered')}
function build(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014e-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  const sysbin = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(join(wt, "src"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(sysbin, { recursive: true });
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  if (opts.dotRustup) mkdirSync(join(d, "home", ".rustup"));
  // relRustup: <d>/rel/rustup exists as a dir and the program runs with cwd <d>, so a relative RUSTUP_HOME=rel/rustup would resolve to a dir
  if (opts.relRustup) mkdirSync(join(d, "rel", "rustup"), { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(sysbin, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(sysbin, n), 0o755);
  }
  writeFileSync(join(wt, "Cargo.toml"), BASE_TOML);
  writeFileSync(join(wt, "Cargo.lock"), BASE_LOCK);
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
  const calls = join(d, "calls.log");
  const envlog = join(d, "env.log");
  const tlog = join(d, "target.log");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const head = (name) =>
    "#!/bin/sh\n" + 'echo "' + name + ' $*" >> \'' + calls + "'\n" + '{ echo "@@ ' + name + ' $* | pwd=$(pwd)"; \'' + ENVBIN + "'; } >> '" + envlog + "'\n";
  const lcov = "SF:%s/src/lib.rs\\n" + LCOV_LINES.join("\\n") + "\\nend_of_record\\n";
  writeFileSync(
    join(bin, "cargo"),
    head("cargo") +
      'case "$1" in\n' +
      "  locate-project)\n" +
      '    m=; while [ "$#" -gt 0 ]; do if [ "$1" = --manifest-path ]; then m=$2; fi; shift; done\n' +
      '    dir=${m%/*}; dir=$(cd "$dir" && pwd -P); echo "$dir/Cargo.toml"; exit 0;;\n' +
      "  fetch) exit 0;;\n" +
      "  llvm-cov)\n" +
      '    case "$2" in\n' +
      '      --version) echo "cargo-llvm-cov 0.9.4"; exit 0;;\n' +
      "      --no-report)\n" +
      '        t=$CARGO_TARGET_DIR; n=0\n' +
      '        if [ -d "$t" ]; then for f in "$t"/* "$t"/.[!.]*; do [ -e "$f" ] && n=$((n+1)); done; fi\n' +
      '        echo "$n" >> \'' + tlog + "'\n" +
      '        \'' + MKDIR + '\' -p "$t"; : > "$t/f"\n' +
      (opts.red ? '        while IFS= read -r l; do case "$l" in *uncovered*) exit 1;; esac; done < src/lib.rs\n' : "") +
      "        exit 0;;\n" +
      "      report)\n" +
      '        for a in "$@"; do o=$a; done\n' +
      '        \'' + MKDIR + '\' -p "${o%/*}"\n' +
      "        printf '" + lcov + "' \"$(pwd)\" > \"$o\"; exit 0;;\n" +
      "    esac;;\n" +
      "esac\nexit 0\n",
  );
  writeFileSync(join(bin, "rustc"), head("rustc") + 'case "$1 $2" in "--print sysroot") echo \'' + join(d, "sysroot") + "'; exit 0;; esac\nexit 0\n");
  writeFileSync(join(bin, "cargo-llvm-cov"), head("cargo-llvm-cov") + "exit 0\n");
  writeFileSync(join(bin, "rustup"), head("rustup") + "exit 0\n");
  for (const n of ["cargo", "rustc", "cargo-llvm-cov", "rustup"]) chmodSync(join(bin, n), 0o755);
  const proc = Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, opts.proc ? opts.proc(d) : {});
  for (const k of Object.keys(proc)) if (proc[k] === null) delete proc[k];
  const env = Object.assign(proc, bwrapOk(bin));
  const args = [wt, base, tree, opts.cmd || "cargo test", JSON.stringify(opts.plan || { TZ: "UTC" }), JSON.stringify([])];
  return { d, args, env, calls, envlog, tlog, cwd: opts.relRustup ? d : undefined };
}

function finish(x, r) {
  const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
  const recs = [];
  let cur = null;
  for (const line of read(x.envlog).split("\n")) {
    const m = /^@@ (.*) \| pwd=(.*)$/.exec(line);
    if (m) {
      cur = { call: m[1], pwd: m[2], env: new Map() };
      recs.push(cur);
    } else if (cur && line.includes("=")) {
      const i = line.indexOf("=");
      cur.env.set(line.slice(0, i), line.slice(i + 1));
    }
  }
  return {
    d: x.d,
    r,
    out: r.status === 0 ? JSON.parse(r.stdout) : null,
    recs,
    llvm: recs.filter((c) => c.call.startsWith("cargo llvm-cov")),
    fetch: recs.filter((c) => c.call.startsWith("cargo fetch")),
    targetCounts: read(x.tlog).split("\n").filter(Boolean),
  };
}

function exec(opts) {
  const x = build(opts);
  const r = spawnSync(PY, ["-I", PROG].concat(x.args), { encoding: "utf8", env: x.env, cwd: x.cwd, timeout: 300000 });
  return finish(x, r);
}

function execAsync(x) {
  return new Promise((resolve) => {
    const p = spawn(PY, ["-I", PROG].concat(x.args), { env: x.env, cwd: x.cwd });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (c) => (stdout += c));
    p.stderr.on("data", (c) => (stderr += c));
    p.on("close", (status) => resolve(finish(x, { status, stdout, stderr })));
  });
}

const done = (x) => rmSync(x.d, { recursive: true, force: true });
const vars = (recs, name) => recs.map((c) => c.env.get(name));
const cargoOf = (x, prefix) => x.llvm.filter((c) => c.call.startsWith(prefix));

// the private dirs of one call: absolute, distinct, outside <d> (the process HOME, the worktree and the copy are under it)
function privateDirs(x, c) {
  const p = { HOME: c.env.get("HOME"), CARGO_HOME: c.env.get("CARGO_HOME"), CARGO_TARGET_DIR: c.env.get("CARGO_TARGET_DIR") };
  return p;
}

test("9.0.14 #249 AC8: each sandboxed cargo llvm-cov call gets a scrubbed env, private HOME, CARGO_HOME and CARGO_TARGET_DIR", { skip: !HAVE_PY }, () => {
  const x = exec({
    plan: { TZ: "UTC", CI: "1", APP_TEST_DSN: "dsnval", FOO: "bar", RUSTFLAGS: "-Cy", CARGO_HOME: "/tmp/ch" },
    proc: (d) => ({ RUSTFLAGS: "-Cz", RUSTC_WRAPPER: "/bin/false", CARGO_REGISTRIES_PRIV_TOKEN: "tok", CARGO_TARGET_DIR: "/tmp/eng", LLVM_PROFILE_FILE: "/tmp/p", SECRET_X: "s" }),
  });
  try {
    // AC8: the run reaches the sandboxed steps: version probe, test step, report step
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "ran", x.out.reason);
    assert.ok(cargoOf(x, "cargo llvm-cov --version").length >= 1, JSON.stringify(x.recs.map((c) => c.call)));
    assert.ok(cargoOf(x, "cargo llvm-cov --no-report test").length >= 1);
    assert.ok(cargoOf(x, "cargo llvm-cov report").length >= 1);
    for (const c of x.llvm) {
      // AC8: the named values
      assert.equal(c.env.get("TZ"), "UTC", c.call);
      assert.equal(c.env.get("CI"), "1", c.call);
      assert.equal(c.env.get("APP_TEST_DSN"), "dsnval", c.call);
      assert.equal(c.env.get("CARGO_NET_OFFLINE"), "true", c.call);
      assert.equal(c.env.get("CARGO_TERM_COLOR"), "never", c.call);
      assert.equal(c.env.get("RUSTUP_AUTO_INSTALL"), "0", c.call);
      assert.equal(c.env.get("RUSTUP_HOME"), join(x.d, "rustup"), c.call);
      // AC8: every other variable is dropped, from the plan env or from the process env
      for (const n of ["FOO", "RUSTFLAGS", "RUSTC_WRAPPER", "CARGO_REGISTRIES_PRIV_TOKEN", "LLVM_PROFILE_FILE", "SECRET_X"]) {
        assert.equal(c.env.has(n), false, n + " leaked into " + c.call);
      }
      // AC8: HOME, CARGO_HOME and CARGO_TARGET_DIR are private: absolute, different, outside <d>, not the env values
      const p = privateDirs(x, c);
      const vals = Object.values(p);
      for (const [k, v] of Object.entries(p)) {
        assert.ok(v && v.startsWith("/"), k + " is not absolute: " + v);
        assert.equal(v.startsWith(x.d + "/") || v === x.d, false, k + " is under <d>: " + v);
      }
      assert.equal(new Set(vals).size, 3, JSON.stringify(p));
      assert.notEqual(p.CARGO_HOME, "/tmp/ch");
      assert.notEqual(p.CARGO_TARGET_DIR, "/tmp/eng");
    }
    // the private dirs are the same on every sandboxed call (one set per run)
    assert.equal(new Set(vars(x.llvm, "HOME")).size, 1);
    assert.equal(new Set(vars(x.llvm, "CARGO_HOME")).size, 1);
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8: the host cargo fetch env holds the same HOME and CARGO_HOME and no token, flags, wrapper or offline switch; the private dirs are gone", { skip: !HAVE_PY }, () => {
  const x = exec({
    plan: { TZ: "UTC", CI: "1", APP_TEST_DSN: "dsnval", FOO: "bar", RUSTFLAGS: "-Cy", CARGO_HOME: "/tmp/ch" },
    proc: () => ({ RUSTFLAGS: "-Cz", RUSTC_WRAPPER: "/bin/false", CARGO_REGISTRIES_PRIV_TOKEN: "tok", CARGO_TARGET_DIR: "/tmp/eng", LLVM_PROFILE_FILE: "/tmp/p", SECRET_X: "s" }),
  });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "ran", x.out.reason);
    // AC8: a cargo fetch call is made, before the sandboxed runs
    assert.equal(x.fetch.length, 1, JSON.stringify(x.recs.map((c) => c.call)));
    const f = x.fetch[0];
    const sb = x.llvm[0];
    assert.ok(sb, "a sandboxed cargo llvm-cov call");
    assert.equal(f.env.get("HOME"), sb.env.get("HOME"));
    assert.equal(f.env.get("CARGO_HOME"), sb.env.get("CARGO_HOME"));
    assert.ok(f.env.get("HOME") && f.env.get("CARGO_HOME"));
    assert.equal(f.env.get("RUSTUP_AUTO_INSTALL"), "0");
    assert.equal(f.env.get("RUSTUP_HOME"), join(x.d, "rustup"));
    for (const n of ["CARGO_NET_OFFLINE", "RUSTFLAGS", "RUSTC_WRAPPER", "CARGO_REGISTRIES_PRIV_TOKEN", "APP_TEST_DSN", "CI"]) {
      assert.equal(f.env.has(n), false, n + " leaked into the prefill env");
    }
    // AC8: the private dirs are gone after the program exits
    for (const k of ["HOME", "CARGO_HOME"]) assert.equal(existsSync(f.env.get(k)), false, k + " " + f.env.get(k) + " still exists");
    assert.equal(existsSync(sb.env.get("CARGO_TARGET_DIR")), false, "CARGO_TARGET_DIR still exists");
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8 (triangulation): only the allowlisted plan env names and *_TEST_DSN names pass; every other name is dropped from every call", { skip: !HAVE_PY }, () => {
  const x = exec({
    plan: { PYTHONUNBUFFERED: "1", DJANGO_SETTINGS_MODULE: "app.settings", LC_ALL: "C", NO_COLOR: "1", FORCE_COLOR: "0", TZ: "Europe/Oslo", OTHER_TEST_DSN: "v2", CARGO_REGISTRY_TOKEN: "zz", RUSTC_BOOTSTRAP: "1", UV_CACHE_DIR: "/tmp/uvc", PYTEST_ADDOPTS: "-x", CARGO_NET_OFFLINE: "false" },
    proc: () => ({ GH_TOKEN: "ghp_x", AWS_SECRET_ACCESS_KEY: "k", CARGO_BUILD_RUSTFLAGS: "-Cq", RUSTDOCFLAGS: "-Cq" }),
  });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "ran", x.out.reason);
    assert.ok(x.llvm.length >= 3, JSON.stringify(x.recs.map((c) => c.call)));
    for (const c of x.llvm) {
      // AC8: the allowlisted names keep their plan values
      assert.equal(c.env.get("PYTHONUNBUFFERED"), "1", c.call);
      assert.equal(c.env.get("DJANGO_SETTINGS_MODULE"), "app.settings", c.call);
      assert.equal(c.env.get("LC_ALL"), "C", c.call);
      assert.equal(c.env.get("NO_COLOR"), "1", c.call);
      assert.equal(c.env.get("FORCE_COLOR"), "0", c.call);
      assert.equal(c.env.get("TZ"), "Europe/Oslo", c.call);
      assert.equal(c.env.get("OTHER_TEST_DSN"), "v2", c.call);
      // AC8: the program's own switches win over a plan env value
      assert.equal(c.env.get("CARGO_NET_OFFLINE"), "true", c.call);
      // AC8: nothing else passes
      for (const n of ["CARGO_REGISTRY_TOKEN", "RUSTC_BOOTSTRAP", "UV_CACHE_DIR", "PYTEST_ADDOPTS", "GH_TOKEN", "AWS_SECRET_ACCESS_KEY", "CARGO_BUILD_RUSTFLAGS", "RUSTDOCFLAGS"]) {
        assert.equal(c.env.has(n), false, n + " leaked into " + c.call);
      }
    }
    // AC8: the host prefill env has none of the names either, and has no offline switch
    assert.equal(x.fetch.length, 1);
    for (const n of ["CARGO_REGISTRY_TOKEN", "RUSTC_BOOTSTRAP", "UV_CACHE_DIR", "PYTEST_ADDOPTS", "GH_TOKEN", "AWS_SECRET_ACCESS_KEY", "CARGO_BUILD_RUSTFLAGS", "RUSTDOCFLAGS", "CARGO_NET_OFFLINE", "OTHER_TEST_DSN"]) {
      assert.equal(x.fetch[0].env.has(n), false, n + " leaked into the prefill env");
    }
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8: the target dir is empty at the start of each test step (red tree, green base: two test steps, both count 0), and the private dirs are gone", { skip: !HAVE_PY }, () => {
  const x = exec({ red: true });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    // AC8: two test step lines, both with an empty target dir
    assert.deepEqual(x.targetCounts, ["0", "0"], JSON.stringify(x.recs.map((c) => c.call)));
    // AC8: the two test steps ran in the same private target dir path or in two fresh ones; both are gone after the run
    const steps = cargoOf(x, "cargo llvm-cov --no-report test");
    assert.equal(steps.length, 2);
    for (const c of steps) {
      assert.equal(existsSync(c.env.get("CARGO_TARGET_DIR")), false, "CARGO_TARGET_DIR still exists");
      assert.equal(existsSync(c.env.get("CARGO_HOME")), false, "CARGO_HOME still exists");
      assert.equal(existsSync(c.env.get("HOME")), false, "HOME still exists");
    }
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8: RUSTUP_HOME is left out of every call when the process env has none and <HOME>/.rustup does not exist", { skip: !HAVE_PY }, () => {
  const x = exec({ proc: () => ({ RUSTUP_HOME: null }) });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "ran", x.out.reason);
    // AC8: calls were made (the check is not vacuous)
    assert.ok(x.recs.some((c) => c.call.startsWith("rustc --print sysroot")), JSON.stringify(x.recs.map((c) => c.call)));
    assert.ok(x.llvm.length >= 3);
    assert.ok(x.fetch.length === 1);
    // AC8: no call (rustc, locate-project, fetch or cargo llvm-cov) has RUSTUP_HOME
    for (const c of x.recs) assert.equal(c.env.has("RUSTUP_HOME"), false, "RUSTUP_HOME in " + c.call);
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8: with no process RUSTUP_HOME and a <HOME>/.rustup dir, every call has RUSTUP_HOME=<HOME>/.rustup", { skip: !HAVE_PY }, () => {
  const x = exec({ dotRustup: true, proc: () => ({ RUSTUP_HOME: null }) });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.out.status, "ran", x.out.reason);
    assert.ok(x.recs.some((c) => c.call.startsWith("rustc --print sysroot")), JSON.stringify(x.recs.map((c) => c.call)));
    assert.ok(x.llvm.length >= 3);
    assert.ok(x.fetch.length === 1);
    // AC8: every call, host and sandbox
    for (const c of x.recs) assert.equal(c.env.get("RUSTUP_HOME"), join(x.d, "home", ".rustup"), c.call);
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8 (triangulation): an empty process RUSTUP_HOME falls back to <HOME>/.rustup on every call", { skip: !HAVE_PY }, () => {
  const x = exec({ dotRustup: true, proc: () => ({ RUSTUP_HOME: "" }) });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.ok(x.recs.some((c) => c.call.startsWith("rustc --print sysroot")), JSON.stringify(x.recs.map((c) => c.call)));
    assert.ok(x.llvm.length >= 3);
    for (const c of x.recs) assert.equal(c.env.get("RUSTUP_HOME"), join(x.d, "home", ".rustup"), c.call);
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8: a relative process RUSTUP_HOME is left out of every call and does not fall back to <HOME>/.rustup", { skip: !HAVE_PY }, () => {
  const x = exec({ dotRustup: true, relRustup: true, proc: () => ({ RUSTUP_HOME: "rel/rustup" }) });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.ok(x.recs.some((c) => c.call.startsWith("rustc --print sysroot")), JSON.stringify(x.recs.map((c) => c.call)));
    for (const c of x.recs) assert.equal(c.env.has("RUSTUP_HOME"), false, "RUSTUP_HOME in " + c.call + ": " + c.env.get("RUSTUP_HOME"));
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8 (triangulation): an absolute process RUSTUP_HOME that is not an existing dir is left out of every call", { skip: !HAVE_PY }, () => {
  const x = exec({ dotRustup: true, proc: (d) => ({ RUSTUP_HOME: join(d, "no-such-dir") }) });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.ok(x.recs.some((c) => c.call.startsWith("rustc --print sysroot")), JSON.stringify(x.recs.map((c) => c.call)));
    for (const c of x.recs) assert.equal(c.env.has("RUSTUP_HOME"), false, "RUSTUP_HOME in " + c.call + ": " + c.env.get("RUSTUP_HOME"));
  } finally {
    done(x);
  }
});

test("9.0.14 #249 AC8: two runs at the same time get different CARGO_HOME and different HOME values", { skip: !HAVE_PY }, async () => {
  const a = build();
  const b = build();
  try {
    // AC8: both programs run at once
    const [ra, rb] = await Promise.all([execAsync(a), execAsync(b)]);
    for (const r of [ra, rb]) {
      assert.equal(r.r.status, 0, r.r.stderr);
      assert.ok(r.llvm.length >= 1, JSON.stringify(r.recs.map((c) => c.call)));
    }
    const homeA = ra.llvm[0].env.get("HOME");
    const homeB = rb.llvm[0].env.get("HOME");
    const chA = ra.llvm[0].env.get("CARGO_HOME");
    const chB = rb.llvm[0].env.get("CARGO_HOME");
    assert.ok(homeA && homeB && chA && chB);
    assert.notEqual(chA, chB);
    assert.notEqual(homeA, homeB);
  } finally {
    done(a);
    done(b);
  }
});
