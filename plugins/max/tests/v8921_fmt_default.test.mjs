// max 8.9.21 (yaadgaar #147): a known check-only formatter hook is checked before the freeze by default.
// Run wf_a368c3f7-4c5 (yadgarhq/yadgar) froze test files that `cargo fmt --check` rejected: the repo's
// cargo-fmt hook only checks, the fixer runs ignore exit codes, and the pre-freeze check (ADR-1237) ran only
// the policy's pre_freeze_hooks, which had no entry for the repo. Max ruled (2026-12-01): a formatter hook id
// on a fixed allow-list (cargo-fmt, rustfmt, fmt, ruff-format, black, prettier, gofmt, go-fmt) that the
// config at HEAD has at the pre-commit stage is always checked before the freeze (exit codes only), in
// addition to the policy's list. Clippy, lint and type-check hooks are never added by default (ADR-1237).
// A failing default check is a fix_tests round, then stop "rounds", exactly as a listed hook. The default
// only adds checks: the engine stops when the checked list drops a policy id or names a non-default id.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARGS, happy, run, call, noUnscripted, inputsOf, FP_TESTS, SCRIPTS_SRC, spawnSync, sh, K, SOURCE } from "./harness.mjs";

// ---------------------------------------------------------------- the program (format_files.py)

const hook = (id, extra) => "      - id: " + id + "\n        name: " + id + "\n        entry: " + id + "\n        language: system\n" + (extra || "");
const WHOLE = "        pass_filenames: false\n";
const cfg = (...hooks) => "repos:\n  - repo: local\n    hooks:\n" + hooks.join("");
// cargo-fmt and clippy are whole-crate hooks; lint is file-scoped
const RUST = cfg(hook("cargo-fmt", WHOLE), hook("clippy", WHOLE), hook("lint"));

// a fake pre-commit: the fixer runs (`--files ...`) exit 1 and change nothing (a check-only formatter);
// `pre-commit run <id> ...` fails for cargo-fmt / ruff-format while test_a.py is unformatted, for clippy always
const FAKE =
  "  cargo-fmt|ruff-format|rustfmt) if grep -q 'assert  1' tests/test_a.py 2>/dev/null; then echo \"$2: Diff in tests/test_a.py at line 2\"; exit 1; fi;;\n" +
  "  clippy) echo 'clippy: cannot find function new_thing'; exit 1;;\n" +
  "  lint) exit 0;;";

function repo(config) {
  const home = mkdtempSync(join(tmpdir(), "fleet-8921-"));
  const wt = join(home, "repo");
  const bin = join(home, "bin");
  mkdirSync(join(wt, "tests"), { recursive: true });
  mkdirSync(bin);
  sh(wt, "git", "init", "-q");
  sh(wt, "git", "config", "user.email", "t@example.com");
  sh(wt, "git", "config", "user.name", "t");
  sh(wt, "git", "config", "commit.gpgsign", "false");
  writeFileSync(join(wt, ".pre-commit-config.yaml"), config);
  writeFileSync(join(wt, "src.py"), "x = 1\n");
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  const log = join(home, "log");
  writeFileSync(join(bin, "pre-commit"), "#!/bin/sh\necho \"$2 $4\" >> '" + log + "'\nif [ \"$2\" = --files ]; then exit 1; fi\ncase \"$2\" in\n" + FAKE + "\nesac\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(wt, "tests", "test_a.py"), "def test_a():\n    assert  1\n");
  writeFileSync(join(wt, "tests", "test_b.py"), "def test_b():\n    assert 1\n");
  const runSel = (sel) => {
    const env = Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH });
    return spawnSync("python3", ["-I", join(SCRIPTS_SRC, "format_files.py"), wt, JSON.stringify(sel), "[]", join(home, "scratch"), "60"], { encoding: "utf8", env });
  };
  const runF = (over) => {
    const r = runSel(Object.assign({ paths: ["tests/test_a.py", "tests/test_b.py"] }, over));
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.doesNotMatch(o.note, /hook surface unknown/, o.note);
    return o;
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []).filter((x) => !x.startsWith("--files"));
  return { runF, runSel, calls, done: () => rmSync(home, { recursive: true, force: true }) };
}

test("8.9.21 #147: format_files prints checked_hooks and default_hooks (digest keys)", () => {
  for (const k of ["checked_hooks", "default_hooks"]) assert.ok(K("format_files").includes(k), K("format_files").join(","));
});

test("8.9.21 #147: cargo-fmt in the config, no policy list: cargo-fmt is checked, and only the unformatted file is blamed", () => {
  const r = repo(RUST);
  try {
    const o = r.runF({ default_checks: true });
    assert.equal(o.ran, true, o.note);
    assert.deepEqual(o.checked_hooks, ["cargo-fmt"]);
    assert.deepEqual(o.default_hooks, ["cargo-fmt"]);
    assert.equal(o.hook_failed, true);
    assert.deepEqual(o.hook_failures, [["tests/test_a.py", "cargo-fmt"]]);
    assert.match(o.hook_head, /^\[cargo-fmt\] cargo-fmt: Diff in tests\/test_a\.py at line 2/);
    assert.deepEqual(o.unknown_hooks, []);
    // one run on both files, then each file alone; clippy and lint never run alone
    assert.deepEqual(r.calls(), ["cargo-fmt tests/test_a.py", "cargo-fmt tests/test_a.py", "cargo-fmt tests/test_b.py"]);
  } finally {
    r.done();
  }
});

test("8.9.21 #147: clippy in the config and not in the policy: clippy is never checked by default", () => {
  const r = repo(cfg(hook("clippy", WHOLE), hook("lint")));
  try {
    const o = r.runF({ default_checks: true });
    assert.equal(o.ran, true, o.note);
    assert.deepEqual(o.checked_hooks, []);
    assert.deepEqual(o.default_hooks, []);
    assert.equal(o.hook_failed, false);
    assert.deepEqual(r.calls(), [], "no hook runs alone");
  } finally {
    r.done();
  }
});

test("8.9.21 #147: a policy list and a default formatter: the union is checked, the policy's ids first; a policy id is never a default", () => {
  const r = repo(RUST);
  try {
    const o = r.runF({ default_checks: true, check_hooks: ["clippy"] });
    assert.deepEqual(o.checked_hooks, ["clippy", "cargo-fmt"]);
    assert.deepEqual(o.default_hooks, ["cargo-fmt"]);
    assert.deepEqual(o.hook_failures, [["tests/test_a.py", "clippy"], ["tests/test_b.py", "clippy"], ["tests/test_a.py", "cargo-fmt"]]);
    assert.ok(r.calls().some((c) => c.startsWith("clippy ")) && r.calls().some((c) => c.startsWith("cargo-fmt ")), r.calls().join("\n"));
  } finally {
    r.done();
  }
  const q = repo(RUST);
  try {
    const o = q.runF({ default_checks: true, check_hooks: ["cargo-fmt"] });
    assert.deepEqual(o.checked_hooks, ["cargo-fmt"]);
    assert.deepEqual(o.default_hooks, [], "listed by the policy, so not from the default");
    assert.equal(q.calls().filter((c) => c === "cargo-fmt tests/test_a.py").length, 2, "run once on all, once alone: not twice over");
  } finally {
    q.done();
  }
});

test("8.9.21 #147: no formatter in the config: nothing is checked and nothing changes", () => {
  const r = repo(cfg(hook("lint"), hook("fmt-check")));
  try {
    const o = r.runF({ default_checks: true });
    assert.equal(o.ran, true, o.note);
    assert.deepEqual([o.checked_hooks, o.default_hooks, o.hook_failed, o.hook_failures], [[], [], false, []]);
    assert.deepEqual(r.calls(), []);
  } finally {
    r.done();
  }
});

test("8.9.21 #147: without default_checks (the coder's files) no default runs; a default id whose stages exclude pre-commit is skipped, never unknown", () => {
  const r = repo(RUST);
  try {
    const o = r.runF({});
    assert.deepEqual([o.checked_hooks, o.default_hooks, o.hook_failed], [[], [], false]);
    assert.deepEqual(r.calls(), []);
  } finally {
    r.done();
  }
  const q = repo(cfg(hook("ruff-format", "        stages: [pre-push]\n"), hook("rustfmt")));
  try {
    const o = q.runF({ default_checks: true });
    assert.equal(o.ran, true, o.note);
    assert.deepEqual(o.checked_hooks, ["rustfmt"]);
    assert.deepEqual(o.unknown_hooks, []);
  } finally {
    q.done();
  }
});

test("8.9.21 #147: default_checks must be true, and never comes with plan mode or dirty mode", () => {
  const r = repo(RUST);
  try {
    for (const sel of [{ default_checks: 1 }, { default_checks: true, mode: "plan" }, { default_checks: true, dirty: true }]) {
      const x = r.runSel(Object.assign({ paths: ["tests/test_a.py"] }, sel));
      assert.notEqual(x.status, 0, JSON.stringify(sel));
      assert.match(x.stderr, /default_checks/, JSON.stringify(sel));
    }
  } finally {
    r.done();
  }
});

// ---------------------------------------------------------------- the engine

const HEAD_TEXT = "[cargo-fmt] cargo-fmt: Diff in tests/test_a.py at line 2";
const DEFAULT_CAPS = { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "never", update_branch: "never", ci_trigger: false, review_post: "none" };
const policyWith = (hooks) => (p) => ({
  status: "ok", reason: "read", profile: "personal", file: "/h/.config/fleet/policy.json", policy_sha256: "f".repeat(64),
  caps: Object.assign({}, DEFAULT_CAPS, hooks === undefined ? {} : { pre_freeze_hooks: hooks }),
  matched: "profile personal", error: null, args: inputsOf(p).args,
});
// a format_files result: failures [[file, id]], the checked and the default ids
const fmtOut = (failures, checked, defaults) => (prompt) => ({
  status: "ok", reason: "ran", note: "ran pre-commit run --files in a scratch checkout of HEAD", ran: true, runs: 1, stable: true, files: inputsOf(prompt).select.paths || [],
  changed: [], refused: [], purged: 0, purged_paths: [], hook_failed: failures.length > 0, hook_failures: failures, hook_head: failures.length ? HEAD_TEXT : "",
  hook_sha256: failures.length ? "e".repeat(64) : "", hook_timeout: [], fix_timeout: false, unknown_hooks: [], checked_hooks: checked, default_hooks: defaults,
});
const FAIL_A = fmtOut([["tests/test_a.py", "cargo-fmt"]], ["cargo-fmt"], ["cargo-fmt"]);
const PASS = fmtOut([], ["cargo-fmt"], ["cargo-fmt"]);
function round(n, writers) {
  const s = {};
  for (const id of writers) s["role:fleet-test-writer:" + id + ":r" + n] = { status: "ok", reason: "fixed", criterion_id: id, tests: [], files: ["tests/test_" + (id === "AC1" ? "a" : "b") + ".py"] };
  s["hasher:post-writers:r" + n] = { status: "ok", fingerprint: FP_TESTS, changed: writers.map((id) => "tests/test_" + (id === "AC1" ? "a" : "b") + ".py") };
  return s;
}
const gl = (out) => out.result.gate_log.join("\n");

test("8.9.21 #147: format-tests asks for the default checks; the coder's format-code never does", async () => {
  const out = await run(happy(), ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(inputsOf(call(out, "infra:format-tests:r1").prompt).select, { paths: ["tests/test_a.py", "tests/test_b.py"], default_checks: true });
  assert.ok(!("default_checks" in inputsOf(call(out, "infra:format-code:r1").prompt).select));
});

test("8.9.21 #147: a default cargo-fmt failing with no policy list sends a fix_tests round; the gate log names the checked hook and its source", async () => {
  const s = happy({
    script: Object.assign(
      {
        "infra:policy": policyWith(undefined),
        "infra:format-tests:r1": FAIL_A,
        "infra:format-tests:r2": PASS,
        "role:fleet-test-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], checked: [] },
        "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP_TESTS },
      },
      round(2, ["AC1"]),
    ),
  });
  const out = await run(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.includes("role:fleet-test-judge:r1"), "no judge on a failing default check");
  assert.ok(out.labels.includes("role:fleet-test-writer:AC1:r2"));
  assert.ok(!out.labels.includes("role:fleet-test-writer:AC2:r2"));
  const f = inputsOf(call(out, "role:fleet-test-writer:AC1:r2").prompt).routed_findings[0].finding;
  assert.ok(f.includes("pre-commit run cargo-fmt --files tests/test_a.py") && f.includes(HEAD_TEXT), f);
  assert.match(gl(out), /infra:format-tests:r1: pre-freeze check ran cargo-fmt \(default formatter\)/);
  assert.match(gl(out), /format-tests:r1: pre-freeze checks fail on tests\/test_a\.py \(cargo-fmt\); fix_tests round to AC1/);
});

test("8.9.21 #147: a default cargo-fmt still failing in the last test round stops with stop_gate rounds; nothing is frozen", async () => {
  const s = happy({
    script: Object.assign({ "infra:policy": policyWith(undefined), "infra:format-tests:r1": FAIL_A, "infra:format-tests:r2": FAIL_A, "infra:format-tests:r3": FAIL_A }, round(2, ["AC1"]), round(3, ["AC1"])),
  });
  // 9.0.6 (yaadgaar #126 car 6): each round's writers leave a new tree (an unchanged tree is a no-progress stop), so
  // the hook failure runs to the last round
  for (const n of [2, 3]) s["hasher:post-writers:r" + n].fingerprint = { head: FP_TESTS.head, tree: "TW" + n };
  const out = await run(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "rounds");
  assert.match(out.result.reason, /pre-freeze checks still fail after 3 test round\(s\): tests\/test_a\.py \(cargo-fmt\)/);
  assert.ok(!out.labels.some((x) => /^hasher:freeze/.test(x)), "no freeze");
});

test("8.9.21 #147: policy and default ids together: each is named with its source", async () => {
  const s = happy({ script: { "infra:policy": policyWith(["clippy"]), "infra:format-tests:r1": fmtOut([], ["clippy", "cargo-fmt"], ["cargo-fmt"]) } });
  const out = await run(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(inputsOf(call(out, "infra:format-tests:r1").prompt).select.check_hooks, ["clippy"]);
  assert.match(gl(out), /infra:format-tests:r1: pre-freeze check ran clippy \(policy\), cargo-fmt \(default formatter\)/);
});

test("8.9.21 #147: no formatter checked: no pre-freeze gate line, and a failure the program reports is not judged (no list, no default)", async () => {
  const s = happy({ script: { "infra:policy": policyWith(undefined), "infra:format-tests:r1": fmtOut([["tests/test_a.py", "x"]], [], []) } });
  const out = await run(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.labels.includes("role:fleet-test-judge:r1"));
  assert.doesNotMatch(gl(out), /pre-freeze check ran/);
});

test("8.9.21 #147: the default only adds checks: a checked list that drops a policy id, or a default outside the allow-list, stops the run", async () => {
  for (const [pol, checked, defaults] of [
    [["clippy"], ["cargo-fmt"], ["cargo-fmt"]],
    [undefined, ["clippy"], ["clippy"]],
    [undefined, [], ["cargo-fmt"]],
  ]) {
    const s = happy({ script: { "infra:policy": policyWith(pol), "infra:format-tests:r1": fmtOut([], checked, defaults) } });
    const out = await run(s, ARGS);
    const what = JSON.stringify([pol, checked, defaults]);
    assert.equal(out.result.status, "failed", what + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "contract", what);
    assert.match(out.result.reason, /infra:format-tests:r1: the checked pre-freeze hooks/, what);
    assert.ok(!out.labels.includes("role:fleet-test-judge:r1"), what);
  }
});

test("8.9.21 #147: the engine's allow-list is the program's", () => {
  const py = readFileSync(join(SCRIPTS_SRC, "format_files.py"), "utf8");
  const progList = /DEFAULT_FMT = \(([^)]*)\)/.exec(py)[1].match(/'[^']+'/g).map((x) => x.slice(1, -1));
  const engList = JSON.parse(/\nconst FMT_DEFAULT = (\[[^\]]*\]);/.exec(SOURCE)[1]);
  assert.deepEqual(progList, engList);
  assert.deepEqual(engList, ["cargo-fmt", "rustfmt", "fmt", "ruff-format", "black", "prettier", "gofmt", "go-fmt"]);
});
