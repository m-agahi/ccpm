// max 8.9.23 (yaadgaar #151): review nits N1-N5 on the default formatter pre-freeze check (8.9.21, ADR-1488).
// N1: a default id pre-commit reports as NO_STAGE (`No hook with id ... in stage`) is skipped and noted in the
// gate log, never an unknown hook (a policy id still stops); the stop texts fit default ids too.
// N2: when every writer file fails a default check alone, the hook runs once at HEAD alone; red there too is a
// base_red warning and the writers are not blamed for it. A policy id keeps the 8.9.21 behaviour.
// N3: the contract cases that kill M7 (a checked id neither policy nor default) and M8 (a default id that is
// also a policy id). N4: no "pre-freeze check ran" line when the check phase timed out. N5: SKILL.md names
// "no freeze ref" among the frozen-resume refusals.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARGS, happy, run, call, noUnscripted, inputsOf, FP_TESTS, SCRIPTS_SRC, spawnSync, sh, K } from "./harness.mjs";

// ---------------------------------------------------------------- the program (format_files.py)

const hook = (id, extra) => "      - id: " + id + "\n        name: " + id + "\n        entry: " + id + "\n        language: system\n" + (extra || "");
const cfg = (...hooks) => "repos:\n  - repo: local\n    hooks:\n" + hooks.join("");
const RUST = cfg(hook("cargo-fmt", "        pass_filenames: false\n"), hook("lint"));

// fake: the case body of a fake pre-commit (`$2` the hook id, `$3` --files or --all-files, `$4` the first file)
function repo(fake, config, prog) {
  const home = mkdtempSync(join(tmpdir(), "fleet-8923-"));
  const wt = join(home, "repo");
  const bin = join(home, "bin");
  mkdirSync(join(wt, "tests"), { recursive: true });
  mkdirSync(bin);
  sh(wt, "git", "init", "-q");
  sh(wt, "git", "config", "user.email", "t@example.com");
  sh(wt, "git", "config", "user.name", "t");
  sh(wt, "git", "config", "commit.gpgsign", "false");
  writeFileSync(join(wt, ".pre-commit-config.yaml"), config || RUST);
  writeFileSync(join(wt, "src.py"), "x = 1\n");
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  const log = join(home, "log");
  writeFileSync(join(bin, "pre-commit"), "#!/bin/sh\necho \"$2 $3 $4\" >> '" + log + "'\nif [ \"$2\" = --files ]; then exit 0; fi\ncase \"$2\" in\n" + fake + "\nesac\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(wt, "tests", "test_a.py"), "def test_a():\n    assert 1\n");
  writeFileSync(join(wt, "tests", "test_b.py"), "def test_b():\n    assert 1\n");
  let script = join(SCRIPTS_SRC, "format_files.py");
  if (prog) {
    script = join(home, "format_files.py");
    writeFileSync(script, prog(readFileSync(join(SCRIPTS_SRC, "format_files.py"), "utf8")));
  }
  const runF = (over) => {
    const env = Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH });
    const r = spawnSync("python3", ["-I", script, wt, JSON.stringify(Object.assign({ paths: ["tests/test_a.py", "tests/test_b.py"], default_checks: true }, over)), "[]", join(home, "scratch"), "60"], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.doesNotMatch(o.note, /hook surface unknown/, o.note);
    return o;
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []).map((x) => x.trimEnd()).filter((x) => !x.startsWith("--files"));
  return { runF, calls, done: () => rmSync(home, { recursive: true, force: true }) };
}
const NOSTAGE = (id) => "  " + id + ") echo 'No hook with id `" + id + "` in stage `pre-commit`'; exit 1;;";

test("8.9.23 #151 (N1): format_files prints check_notes (a digest key)", () => {
  assert.ok(K("format_files").includes("check_notes"), K("format_files").join(","));
});

test("8.9.23 #151 (N1): a default id pre-commit reports as NO_STAGE is skipped and noted, never an unknown hook", () => {
  const r = repo(NOSTAGE("cargo-fmt"));
  try {
    const o = r.runF({});
    assert.equal(o.ran, true, o.note);
    assert.deepEqual([o.unknown_hooks, o.checked_hooks, o.default_hooks, o.hook_failed, o.hook_failures], [[], [], [], false, []]);
    assert.equal(o.check_notes.length, 1, JSON.stringify(o.check_notes));
    assert.match(o.check_notes[0], /^cargo-fmt: default formatter skipped: pre-commit has no such hook at the pre-commit stage/);
  } finally {
    r.done();
  }
});

test("8.9.23 #151 (N1): a policy id reported as NO_STAGE still cannot run (unknown_hooks), next to a skipped default", () => {
  const r = repo(NOSTAGE("cargo-fmt") + "\n" + NOSTAGE("lint"));
  try {
    const o = r.runF({ check_hooks: ["lint"] });
    assert.equal(o.ran, false);
    assert.deepEqual(o.unknown_hooks, ["lint: pre-commit has no such hook at the pre-commit stage"]);
    assert.deepEqual([o.checked_hooks, o.default_hooks], [["lint"], []]);
    assert.match(o.check_notes.join("\n"), /cargo-fmt: default formatter skipped/);
  } finally {
    r.done();
  }
});

test("8.9.23 #151 (N2): a default red on every file alone and red at HEAD alone is base_red: no writer is blamed", () => {
  const r = repo("  cargo-fmt) echo 'Diff in src.rs at line 1'; exit 1;;");
  try {
    const o = r.runF({});
    assert.equal(o.ran, true, o.note);
    assert.deepEqual(o.base_red, ["cargo-fmt"]);
    assert.deepEqual([o.hook_failed, o.hook_failures, o.hook_head, o.hook_sha256], [false, [], "", ""]);
    assert.deepEqual([o.checked_hooks, o.default_hooks], [["cargo-fmt"], ["cargo-fmt"]]);
    // all files, each file alone, then HEAD alone (--all-files) once
    assert.deepEqual(r.calls(), ["cargo-fmt --files tests/test_a.py", "cargo-fmt --files tests/test_a.py", "cargo-fmt --files tests/test_b.py", "cargo-fmt --all-files"]);
  } finally {
    r.done();
  }
});

test("8.9.23 #151 (N2): a default red on every file alone but green at HEAD alone blames every file, as before", () => {
  const r = repo("  cargo-fmt) if ls tests/test_*.py >/dev/null 2>&1; then echo 'Diff in tests'; exit 1; fi;;");
  try {
    const o = r.runF({});
    assert.deepEqual(o.base_red, []);
    assert.deepEqual(o.hook_failures, [["tests/test_a.py", "cargo-fmt"], ["tests/test_b.py", "cargo-fmt"]]);
    assert.match(o.hook_head, /^\[cargo-fmt\] Diff in tests/);
    assert.equal(r.calls().filter((c) => c === "cargo-fmt --all-files").length, 1);
  } finally {
    r.done();
  }
});

test("8.9.23 #151 (N2): one file failing alone never runs the base check; a policy id never does", () => {
  const r = repo("  cargo-fmt) if [ -f tests/test_a.py ]; then echo 'Diff'; exit 1; fi;;");
  try {
    const o = r.runF({});
    assert.deepEqual([o.base_red, o.hook_failures], [[], [["tests/test_a.py", "cargo-fmt"]]]);
    assert.ok(!r.calls().some((c) => c.includes("--all-files")), r.calls().join("\n"));
  } finally {
    r.done();
  }
  const q = repo("  cargo-fmt) echo 'Diff'; exit 1;;");
  try {
    const o = q.runF({ check_hooks: ["cargo-fmt"] });
    assert.deepEqual([o.base_red, o.hook_failures], [[], [["tests/test_a.py", "cargo-fmt"], ["tests/test_b.py", "cargo-fmt"]]]);
    assert.ok(!q.calls().some((c) => c.includes("--all-files")), q.calls().join("\n"));
  } finally {
    q.done();
  }
});

// PR #139 review B1: a file-scoped hook checks each file alone exactly; its --all-files run at HEAD is red on
// any unformatted base file, so base_red would let unformatted writer files freeze (the #147 incident)
test("8.9.23 #151 (B1): a file-scoped default on a red base blames the writer files; no base check runs", () => {
  const r = repo("  ruff-format) echo 'would reformat'; exit 1;;", cfg(hook("ruff-format")));
  try {
    const o = r.runF({});
    assert.deepEqual([o.checked_hooks, o.default_hooks], [["ruff-format"], ["ruff-format"]]);
    assert.deepEqual([o.base_red, o.hook_failures], [[], [["tests/test_a.py", "ruff-format"], ["tests/test_b.py", "ruff-format"]]]);
    assert.ok(!r.calls().some((c) => c.includes("--all-files")), r.calls().join("\n"));
  } finally {
    r.done();
  }
});

// PR #139 review S1: the NO_STAGE line is pre-commit's own bare line for that id, never text inside the hook output
test("8.9.23 #151 (S1): the NO_STAGE text inside a red formatter's diff is no skip: the files are blamed", () => {
  const r = repo("  cargo-fmt) if [ -f tests/test_a.py ]; then printf 'Diff in tests/test_a.py:\\n+x = \"No hook with id `cargo-fmt` in stage `pre-commit`\"\\nNo hook with id `other` in stage `pre-commit`\\n'; exit 1; fi;;");
  try {
    const o = r.runF({});
    assert.deepEqual([o.check_notes, o.unknown_hooks, o.checked_hooks], [[], [], ["cargo-fmt"]]);
    assert.deepEqual(o.hook_failures, [["tests/test_a.py", "cargo-fmt"]]);
  } finally {
    r.done();
  }
});

test("8.9.23 #151 (N2): a base_red hook's output never heads another hook's failure", () => {
  const r = repo("  cargo-fmt) echo 'Diff in src.rs'; exit 1;;\n  ruff-format) if [ -f tests/test_a.py ]; then echo 'would reformat tests/test_a.py'; exit 1; fi;;", cfg(hook("cargo-fmt", "        pass_filenames: false\n"), hook("ruff-format")));
  try {
    const o = r.runF({});
    assert.deepEqual(o.base_red, ["cargo-fmt"]);
    assert.deepEqual(o.hook_failures, [["tests/test_a.py", "ruff-format"]]);
    assert.match(o.hook_head, /^\[ruff-format\] would reformat/);
    assert.doesNotMatch(o.hook_head, /cargo-fmt/);
  } finally {
    r.done();
  }
});

test("8.9.23 #151 (N2): no base check result (budget spent or the run timed out): the files are blamed as before and a note says why", () => {
  // deterministic: the base check is replaced by its no-result value
  const r = repo("  cargo-fmt) echo 'Diff'; exit 1;;", null, (src) => {
    assert.ok(src.includes("base = isolated(hid, None)\n"));
    return src.replace("base = isolated(hid, None)\n", "base = None\n");
  });
  try {
    const o = r.runF({});
    assert.deepEqual(o.hook_timeout, [], "the base check is no timeout");
    assert.deepEqual([o.base_red, o.hook_failures], [[], [["tests/test_a.py", "cargo-fmt"], ["tests/test_b.py", "cargo-fmt"]]]);
    assert.match(o.check_notes.join("\n"), /^cargo-fmt: no base check at HEAD alone \(the check budget is spent, or the run timed out\)/);
  } finally {
    r.done();
  }
});

// ---------------------------------------------------------------- the engine

const DEFAULT_CAPS = { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "never", update_branch: "never", ci_trigger: false, review_post: "none" };
const policyWith = (hooks) => (p) => ({
  status: "ok", reason: "read", profile: "personal", file: "/h/.config/fleet/policy.json", policy_sha256: "f".repeat(64),
  caps: Object.assign({}, DEFAULT_CAPS, hooks === undefined ? {} : { pre_freeze_hooks: hooks }),
  matched: "profile personal", error: null, args: inputsOf(p).args,
});
const fmtOut = (failures, checked, defaults, over) => (prompt) => Object.assign({
  status: "ok", reason: "ran", note: "ran pre-commit run --files in a scratch checkout of HEAD", ran: true, runs: 1, stable: true, files: inputsOf(prompt).select.paths || [],
  changed: [], refused: [], purged: 0, purged_paths: [], hook_failed: failures.length > 0, hook_failures: failures, hook_head: failures.length ? "[cargo-fmt] Diff" : "",
  hook_sha256: failures.length ? "e".repeat(64) : "", hook_timeout: [], fix_timeout: false, unknown_hooks: [], checked_hooks: checked, default_hooks: defaults,
}, over || {});
const gl = (out) => out.result.gate_log.join("\n");
function round(n, writers) {
  const s = {};
  for (const id of writers) s["role:fleet-test-writer:" + id + ":r" + n] = { status: "ok", reason: "fixed", criterion_id: id, tests: [], files: ["tests/test_" + (id === "AC1" ? "a" : "b") + ".py"] };
  s["hasher:post-writers:r" + n] = { status: "ok", fingerprint: FP_TESTS, changed: writers.map((id) => "tests/test_" + (id === "AC1" ? "a" : "b") + ".py") };
  return s;
}

test("8.9.23 #151 (N1): a skipped default is noted in the gate log; nothing checked prints no check line, and the run goes on", async () => {
  const note = "cargo-fmt: default formatter skipped: pre-commit has no such hook at the pre-commit stage";
  const out = await run(happy({ script: { "infra:policy": policyWith(undefined), "infra:format-tests:r1": fmtOut([], [], [], { check_notes: [note] }) } }), ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.result.gate_log.includes("infra:format-tests:r1: " + note), gl(out));
  assert.doesNotMatch(gl(out), /pre-freeze check ran/);
});

test("8.9.23 #151 (N2): base_red is a warning in the gate log; the judge runs and nothing is blamed", async () => {
  const out = await run(happy({ script: { "infra:policy": policyWith(undefined), "infra:format-tests:r1": fmtOut([], ["cargo-fmt"], ["cargo-fmt"], { base_red: ["cargo-fmt"] }) } }), ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.labels.includes("role:fleet-test-judge:r1"));
  assert.match(gl(out), /warning: infra:format-tests:r1: base_red: default formatter\(s\) red at HEAD alone, not blamed on the writers: cargo-fmt/);
});

test("8.9.23 #151 (N2, N3): contract stops: base_red outside the defaults (M9), a checked id neither policy nor default (M7), a default that is a policy id (M8)", async () => {
  for (const [pol, checked, defaults, over] of [
    [undefined, ["cargo-fmt"], ["cargo-fmt"], { base_red: ["clippy"] }],
    [undefined, ["clippy"], []],
    [["cargo-fmt"], ["cargo-fmt"], ["cargo-fmt"]],
  ]) {
    const out = await run(happy({ script: { "infra:policy": policyWith(pol), "infra:format-tests:r1": fmtOut([], checked, defaults, over) } }), ARGS);
    const what = JSON.stringify([pol, checked, defaults, over]);
    assert.equal(out.result.status, "failed", what + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "contract", what);
    assert.match(out.result.reason, /infra:format-tests:r1: the checked pre-freeze hooks/, what);
    assert.ok(!out.labels.includes("role:fleet-test-judge:r1"), what);
  }
});

test("8.9.23 #151 (N4): a check-phase timeout stops at hooks with no \"pre-freeze check ran\" gate line", async () => {
  const out = await run(happy({ script: { "infra:policy": policyWith(undefined), "infra:format-tests:r1": fmtOut([], ["cargo-fmt"], ["cargo-fmt"], { hook_timeout: ["cargo-fmt"] }) } }), ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "hooks");
  assert.doesNotMatch(gl(out), /pre-freeze check ran/);
});

test("8.9.23 #151 (N1): the texts fit default ids: the unknown-hook stop names the policy only; the rounds stop, the finding and the gate line say pre-freeze checks", async () => {
  const u = await run(happy({ script: { "infra:policy": policyWith(["nope"]), "infra:format-tests:r1": fmtOut([], [], [], { ran: false, unknown_hooks: ["nope: not in .pre-commit-config.yaml"] }) } }), ARGS);
  assert.equal(u.result.stop_gate, "policy");
  assert.match(u.result.reason, /: the policy's pre_freeze_hooks id\(s\) cannot run at the pre-commit stage: nope: not in \.pre-commit-config\.yaml; fix the policy file or the config/);
  const FAIL = fmtOut([["tests/test_a.py", "cargo-fmt"]], ["cargo-fmt"], ["cargo-fmt"]);
  const s = happy({ script: Object.assign({ "infra:policy": policyWith(undefined), "infra:format-tests:r1": FAIL, "infra:format-tests:r2": FAIL, "infra:format-tests:r3": FAIL }, round(2, ["AC1"]), round(3, ["AC1"])) });
  // 9.0.6 (yaadgaar #126 car 6): each round's writers leave a new tree (an unchanged tree is a no-progress stop), so
  // the hook failure runs to the last round
  for (const n of [2, 3]) s["hasher:post-writers:r" + n].fingerprint = { head: FP_TESTS.head, tree: "TW" + n };
  const out = await run(s, ARGS);
  noUnscripted(out);
  assert.equal(out.result.stop_gate, "rounds");
  assert.match(out.result.reason, /: pre-freeze checks still fail after 3 test round\(s\): tests\/test_a\.py \(cargo-fmt\); a test file is never frozen while a checked hook fails on it/);
  assert.match(gl(out), /infra:format-tests:r1: pre-freeze checks fail on tests\/test_a\.py \(cargo-fmt\); fix_tests round to AC1/);
  const f = inputsOf(call(out, "role:fleet-test-writer:AC1:r2").prompt).routed_findings[0].finding;
  assert.match(f, /^pre-freeze checks \(the policy's pre_freeze_hooks or a default formatter\) fail on your test file\(s\)/);
  assert.doesNotMatch(out.result.reason + gl(out) + f, /pre_freeze_hooks (still )?fail/);
});

test("8.9.23 #151 (N5): SKILL.md names \"no freeze ref\" among the frozen-resume refusals, as the engine does", () => {
  const skill = readFileSync(join(SCRIPTS_SRC, "..", "skills", "build-task", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.match(skill, /An edit to a frozen file, a moved HEAD, no freeze ref \("no freeze ref"\) or a suspicious path stops with `needs_human` \("frozen resume refused"\)/);
  const src = readFileSync(join(SCRIPTS_SRC, "..", "src", "build-engine.js"), "utf8");
  assert.ok(src.includes('mis("no freeze ref")'));
});
