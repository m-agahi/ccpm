// max 9.0.14 (yaadgaar #249, child B of #146), AC7: the Rust coverage gate never lets a repo cargo config or
// toolchain file steer a cargo call. cover_diff.py with a `cargo test` test_cmd in a repo with a root Cargo.toml:
// - every .cargo entry at any depth (dir, file or symlink; links never followed) and the root rust-toolchain.toml
//   and rust-toolchain are deleted from the base copy before the fetch, and from the scratch copy before each test
//   step (also after the base reset); the worktree is not changed;
// - a toolchain file that is a symlink, sets path, or names no plain channel (a letter or digit, then letters,
//   digits, '.', '_' or '-', 64 characters at most) gives not_run, reason starting '<file name> is refused', with
//   no rustc or cargo call.
// dont_care: the text in parentheses after 'is refused'; I/O failure paths of the delete.
//
// The tests use the standard Rust stub fixture of the plan: stub cargo, cargo-llvm-cov, rustc and rustup on a
// stub-only PATH, and the harness's pass-through bwrap.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, readFileSync, existsSync, symlinkSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { HERE, HAVE_PY, spawnSync, passBwrap, bwrapOk } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "cover_diff.py");
const PY = HAVE_PY ? spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim() : null;
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const GIT = which("git");
const [ENVBIN, RP, GREP, DIRNAME] = ["env", "realpath", "grep", "dirname"].map(which);

function g(cwd, ...a) {
  const r = spawnSync(GIT, a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}

const BASE_LIB = "pub fn a() -> i32 {\n    1\n}\n";
const MAIN_LIB =
  "pub fn a() -> i32 {\n    1\n}\n\n// covered helper\npub fn covered() -> i32 {\n    2\n}\n\npub fn uncovered() -> i32 {\n    3\n}\n";
const LCOV =
  "SF:%s/src/lib.rs\nDA:1,1\nDA:2,1\nDA:3,1\nDA:6,1\nDA:7,1\nDA:8,1\nDA:10,0\nDA:11,0\nDA:12,0\nend_of_record\n";
const CFG = "[build]\nrustc-wrapper = \"/bin/true\"\n";
const TC = (c) => '[toolchain]\nchannel = "' + c + '"\n';
const RELS = [".cargo", "sub/.cargo", "x/.cargo", "y/.cargo", "rust-toolchain.toml"];

// opts: {base: {path: text} committed in the base, baseLinks: {path: target}, tree: {path: text} (judged tree only),
// treeLinks, rels (paths the stubs check), red (the test step exits 1 when src/lib.rs holds 'uncovered')}
function fixture(opts = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9014-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  const put = (root, p, t) => {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  };
  mkdirSync(bin);
  mkdirSync(join(d, "home"));
  mkdirSync(join(d, "rustup"));
  mkdirSync(join(d, "target-dir"));
  writeFileSync(join(d, "target-dir", "keep"), "keep\n");
  writeFileSync(join(d, "tc-file"), TC("stable"));
  put(wt, "Cargo.toml", '[package]\nname = "p"\nversion = "0.1.0"\n');
  put(wt, "Cargo.lock", "# base lock\n");
  put(wt, "src/lib.rs", BASE_LIB);
  for (const [p, t] of Object.entries(opts.base || {})) put(wt, p, t);
  for (const [p, t] of Object.entries(opts.baseLinks || {})) {
    mkdirSync(dirname(join(wt, p)), { recursive: true });
    symlinkSync(t.replace("<d>", d), join(wt, p));
  }
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const base = g(wt, "rev-parse", "HEAD");
  put(wt, "src/lib.rs", MAIN_LIB);
  for (const [p, t] of Object.entries(opts.tree || {})) put(wt, p, t);
  for (const [p, t] of Object.entries(opts.treeLinks || {})) {
    mkdirSync(dirname(join(wt, p)), { recursive: true });
    symlinkSync(t.replace("<d>", d), join(wt, p));
  }
  const idx = join(d, "idx");
  const ie = { PATH: process.env.PATH, GIT_INDEX_FILE: idx };
  spawnSync(GIT, ["read-tree", "HEAD"], { cwd: wt, env: ie });
  spawnSync(GIT, ["add", "-A"], { cwd: wt, env: ie });
  const tree = spawnSync(GIT, ["write-tree"], { cwd: wt, env: ie, encoding: "utf8" }).stdout.trim();
  rmSync(idx, { force: true });

  const log = join(d, "calls.log");
  const envlog = join(d, "env.log");
  const exlog = join(d, "exist.log");
  symlinkSync(GIT, join(bin, "git"));
  passBwrap(bin);
  const stub = (n, body) => {
    writeFileSync(join(bin, n), "#!/bin/sh\n" + body);
    chmodSync(join(bin, n), 0o755);
  };
  const head = (n) =>
    'echo "' + n + ' $*" >> \'' + log + "'\n" + 'echo "=== ' + n + ' $* | pwd=$(pwd)" >> \'' + envlog + "'\n'" + ENVBIN + "' >> '" + envlog + "'\n";
  const rels = (opts.rels || RELS).join(" ");
  const chk =
    "chk() {\n  for rel in " + rels + "; do\n    if [ -e \"$2/$rel\" ] || [ -L \"$2/$rel\" ]; then v=yes; else v=no; fi\n    echo \"$1 $rel: $v\" >> '" + exlog + "'\n  done\n}\n";
  stub(
    "cargo",
    head("cargo") +
      chk +
      'case "$1" in\n' +
      '  locate-project) while [ "$#" -gt 0 ]; do if [ "$1" = --manifest-path ]; then \'' + RP + "' \"$2\"; break; fi; shift; done; exit 0 ;;\n" +
      '  fetch) while [ "$#" -gt 0 ]; do if [ "$1" = --manifest-path ]; then chk fetch "$(\'' + DIRNAME + "' \"$2\")\"; break; fi; shift; done; exit 0 ;;\n" +
      "  llvm-cov) shift\n" +
      '    case "$1" in\n' +
      "      --version) exit 0 ;;\n" +
      '      --no-report) chk test "$(pwd)"\n' +
      (opts.red ? "        if '" + GREP + "' -q uncovered src/lib.rs; then exit 1; fi\n" : "") +
      "        exit 0 ;;\n" +
      '      report) while [ "$#" -gt 0 ]; do if [ "$1" = --output-path ]; then printf \'' + LCOV.replace(/\n/g, "\\n") + "' \"$(pwd)\" > \"$2\"; break; fi; shift; done; exit 0 ;;\n" +
      "    esac ;;\n" +
      "esac\nexit 0\n",
  );
  stub("cargo-llvm-cov", head("cargo-llvm-cov") + "exit 0\n");
  stub("rustc", head("rustc") + 'echo "' + d + '/sysroot"\n');
  stub("rustup", head("rustup") + "exit 0\n");
  const sb = join(d, "sysroot", "lib", "rustlib", "x86_64-unknown-linux-gnu", "bin");
  mkdirSync(sb, { recursive: true });
  for (const n of ["llvm-cov", "llvm-profdata"]) {
    writeFileSync(join(sb, n), "#!/bin/sh\nexit 0\n");
    chmodSync(join(sb, n), 0o755);
  }

  const args = [wt, base, tree, "cargo test", JSON.stringify({ TZ: "UTC" }), "[]"];
  const r = spawnSync(PY, ["-I", PROG].concat(args), {
    encoding: "utf8",
    env: Object.assign({ PATH: bin, HOME: join(d, "home"), RUSTUP_HOME: join(d, "rustup") }, bwrapOk(bin)),
  });
  const lines = (f) => (existsSync(f) && readFileSync(f, "utf8").trim() ? readFileSync(f, "utf8").trim().split("\n") : []);
  const envs = existsSync(envlog)
    ? readFileSync(envlog, "utf8")
        .split(/^=== /m)
        .filter(Boolean)
        .map((b) => {
          const [first, ...rest] = b.split("\n");
          const vars = {};
          for (const l of rest) {
            const i = l.indexOf("=");
            if (i > 0) vars[l.slice(0, i)] = l.slice(i + 1);
          }
          return { call: first, vars };
        })
    : [];
  const res = { r, out: r.status === 0 ? JSON.parse(r.stdout) : null, calls: lines(log), exist: lines(exlog), envs, d, wt };
  return res;
}
const done = (f) => rmSync(f.d, { recursive: true, force: true });
const noAll = (lines) => lines.every((l) => /: no$/.test(l));
const reasonOf = (f) => (f.out && f.out.reason) || "";

const MAIN_BASE = {
  ".cargo/config.toml": CFG,
  "sub/.cargo/config.toml": CFG,
  "x/.cargo": "plain file\n",
  "rust-toolchain.toml": TC("1.85"),
};

// AC7: main example, the strip of every .cargo entry and the root toolchain file in both copies
test("AC7: .cargo entries at any depth and rust-toolchain.toml are gone before the fetch and the test step", () => {
  const f = fixture({ base: MAIN_BASE, baseLinks: { "y/.cargo": "<d>/target-dir" } });
  try {
    // AC7: status ran
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.equal(f.out.status, "ran");
    // AC7: every logged existence check is 'no', for the fetch (base copy) and the test step (scratch copy)
    const fetch = f.exist.filter((l) => l.startsWith("fetch "));
    const test_ = f.exist.filter((l) => l.startsWith("test "));
    assert.deepEqual(fetch, RELS.map((r) => "fetch " + r + ": no"));
    assert.deepEqual(test_, RELS.map((r) => "test " + r + ": no"));
    // AC7: the worktree is not changed (files keep their bytes; the symlink target dir keeps its file)
    assert.equal(readFileSync(join(f.wt, ".cargo/config.toml"), "utf8"), CFG);
    assert.equal(readFileSync(join(f.wt, "sub/.cargo/config.toml"), "utf8"), CFG);
    assert.equal(readFileSync(join(f.wt, "x/.cargo"), "utf8"), "plain file\n");
    assert.equal(readFileSync(join(f.wt, "rust-toolchain.toml"), "utf8"), TC("1.85"));
    assert.ok(lstatSync(join(f.wt, "y/.cargo")).isSymbolicLink());
    assert.equal(readlinkSync(join(f.wt, "y/.cargo")), join(f.d, "target-dir"));
    assert.equal(readFileSync(join(f.d, "target-dir", "keep"), "utf8"), "keep\n");
  } finally {
    done(f);
  }
});

// AC7 triangulation: other layout (deeper .cargo only in the judged tree, a legacy rust-toolchain file, a .cargo
// symlink at the root); the strip must work for those paths too
test("AC7: strip triangulation, a deep tree-only .cargo, a root .cargo symlink and a legacy rust-toolchain", () => {
  const rels = ["deep/er/.cargo", ".cargo", "rust-toolchain", "rust-toolchain.toml"];
  const f = fixture({
    rels,
    base: { "deep/er/.cargo/config.toml": CFG, "rust-toolchain": "stable\n" },
    tree: { "deep/er/.cargo/other": "o\n" },
    treeLinks: { ".cargo": "<d>/target-dir" },
  });
  try {
    // AC7: ran, every check 'no' in both copies
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.equal(f.out.status, "ran");
    assert.deepEqual(f.exist.filter((l) => l.startsWith("fetch ")), rels.map((r) => "fetch " + r + ": no"));
    assert.deepEqual(f.exist.filter((l) => l.startsWith("test ")), rels.map((r) => "test " + r + ": no"));
    // AC7: the symlink target dir is untouched
    assert.equal(readFileSync(join(f.d, "target-dir", "keep"), "utf8"), "keep\n");
  } finally {
    done(f);
  }
});

// AC7: boundary, the copy is stripped again after the base reset
test("AC7: the scratch copy is stripped again after the base reset (two test step lines)", () => {
  const f = fixture({ base: { ".cargo/config.toml": CFG }, red: true });
  try {
    // AC7: two test step lines, both '.cargo exists: no'
    assert.equal(f.r.status, 0, f.r.stderr);
    const t = f.exist.filter((l) => l.startsWith("test .cargo:"));
    assert.deepEqual(t, ["test .cargo: no", "test .cargo: no"]);
  } finally {
    done(f);
  }
});

// AC7 triangulation: another layout with a nested .cargo and a root toolchain file in the base, a red tree
test("AC7: strip after the base reset triangulation, nested .cargo and toolchain file", () => {
  const rels = ["sub/.cargo", "rust-toolchain.toml"];
  const f = fixture({ rels, red: true, base: { "sub/.cargo/config.toml": CFG, "rust-toolchain.toml": TC("stable") } });
  try {
    // AC7: both test steps see no .cargo and no toolchain file
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.deepEqual(f.exist.filter((l) => l.startsWith("test ")), [
      "test sub/.cargo: no",
      "test rust-toolchain.toml: no",
      "test sub/.cargo: no",
      "test rust-toolchain.toml: no",
    ]);
  } finally {
    done(f);
  }
});

function refused(f, name) {
  assert.equal(f.r.status, 0, f.r.stderr);
  assert.equal(f.out.status, "not_run");
  assert.ok(reasonOf(f).startsWith(name + " is refused"), reasonOf(f));
  assert.deepEqual(f.calls, []);
}

// AC7: refusal, rust-toolchain.toml as a symlink
test("AC7: a rust-toolchain.toml symlink is refused and no tool runs", () => {
  const f = fixture({ treeLinks: { "rust-toolchain.toml": "<d>/tc-file" } });
  try {
    // the link target holds a plain channel; the link is still refused
    refused(f, "rust-toolchain.toml");
  } finally {
    done(f);
  }
});

test("AC7: a rust-toolchain symlink is refused and no tool runs (triangulation)", () => {
  const f = fixture({ treeLinks: { "rust-toolchain": "<d>/tc-file" } });
  try {
    // AC7: the legacy file name is refused under its own name
    refused(f, "rust-toolchain");
  } finally {
    done(f);
  }
});

// AC7: refusal, a toolchain path
test("AC7: a rust-toolchain.toml with path is refused and no tool runs", () => {
  const f = fixture({ tree: { "rust-toolchain.toml": '[toolchain]\npath = "/opt/tc"\n' } });
  try {
    refused(f, "rust-toolchain.toml");
  } finally {
    done(f);
  }
});

test("AC7: a rust-toolchain.toml with a plain channel AND a path is refused", () => {
  const f = fixture({ tree: { "rust-toolchain.toml": '[toolchain]\nchannel = "stable"\npath = "/opt/tc"\n' } });
  try {
    // AC7: a toolchain file that sets path is refused even when its channel is plain
    refused(f, "rust-toolchain.toml");
  } finally {
    done(f);
  }
});

test("AC7: a legacy rust-toolchain with path is refused (triangulation)", () => {
  const f = fixture({ tree: { "rust-toolchain": '[toolchain]\nchannel = "stable"\npath = "/opt/tc"\n' } });
  try {
    refused(f, "rust-toolchain");
  } finally {
    done(f);
  }
});

// AC7: refusal, no plain channel
test("AC7: a legacy rust-toolchain '../x' is refused and no tool runs", () => {
  const f = fixture({ tree: { "rust-toolchain": "../x\n" } });
  try {
    refused(f, "rust-toolchain");
  } finally {
    done(f);
  }
});

for (const [label, text] of [
  ["no channel key", '[toolchain]\ncomponents = ["clippy"]\n'],
  ["a channel that starts with a dot", TC(".x")],
  ["a channel that starts with a dash", TC("-x")],
  ["an empty channel", TC("")],
]) {
  test("AC7: a rust-toolchain.toml with " + label + " is refused (triangulation)", () => {
    const f = fixture({ tree: { "rust-toolchain.toml": text } });
    try {
      refused(f, "rust-toolchain.toml");
    } finally {
      done(f);
    }
  });
}

// AC7: boundary, a 64 character channel is accepted and pins RUSTUP_TOOLCHAIN
const rustcEnv = (f) => f.envs.find((e) => e.call.startsWith("rustc "));
test("AC7: a 64 character channel is accepted and RUSTUP_TOOLCHAIN equals it", () => {
  const ch = "a" + "b".repeat(63);
  const f = fixture({ tree: { "rust-toolchain.toml": TC(ch) } });
  try {
    // AC7: ran; the rustc call had RUSTUP_TOOLCHAIN equal to the 64 character channel
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.equal(f.out.status, "ran");
    assert.equal(ch.length, 64);
    assert.equal(rustcEnv(f).vars.RUSTUP_TOOLCHAIN, ch);
  } finally {
    done(f);
  }
});

test("AC7: a one character and a digit-first channel are accepted (triangulation)", () => {
  for (const ch of ["a", "1.85-x_y"]) {
    const f = fixture({ tree: { "rust-toolchain.toml": TC(ch) } });
    try {
      // AC7: ran, RUSTUP_TOOLCHAIN equals the channel
      assert.equal(f.r.status, 0, f.r.stderr);
      assert.equal(f.out.status, "ran");
      assert.equal(rustcEnv(f).vars.RUSTUP_TOOLCHAIN, ch);
    } finally {
      done(f);
    }
  }
});

test("AC7: a legacy rust-toolchain with a plain channel pins RUSTUP_TOOLCHAIN (triangulation)", () => {
  const f = fixture({ tree: { "rust-toolchain": "stable\n" } });
  try {
    // AC7: ran, the channel from the legacy file
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.equal(f.out.status, "ran");
    assert.equal(rustcEnv(f).vars.RUSTUP_TOOLCHAIN, "stable");
  } finally {
    done(f);
  }
});

// AC7: boundary, a 65 character channel is refused
test("AC7: a 65 character channel is refused", () => {
  const f = fixture({ tree: { "rust-toolchain.toml": TC("a" + "b".repeat(64)) } });
  try {
    // AC7: not_run, reason starts 'rust-toolchain.toml is refused'
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.equal(f.out.status, "not_run");
    assert.ok(reasonOf(f).startsWith("rust-toolchain.toml is refused"), reasonOf(f));
    assert.deepEqual(f.calls, []);
  } finally {
    done(f);
  }
});

test("AC7: a 65 character digit-first channel is refused (triangulation)", () => {
  const f = fixture({ tree: { "rust-toolchain.toml": TC("1" + ".".repeat(64)) } });
  try {
    // AC7: not_run, reason starts 'rust-toolchain.toml is refused'
    assert.equal(f.r.status, 0, f.r.stderr);
    assert.equal(f.out.status, "not_run");
    assert.ok(reasonOf(f).startsWith("rust-toolchain.toml is refused"), reasonOf(f));
  } finally {
    done(f);
  }
});
