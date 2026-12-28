// max 9.0.19 (yaadgaar #259 items 1, 2, 3, 5): the suite record follow-ups after 9.0.16.
// 1. A red suite record (ran in time on exactly the judged tree, command and env, digest-checked, integer counts) goes
//    to the code judge as a red suite_record: script code sets the judge's suite_result from it, and an approve on
//    it is a fix_code (the suite gate). It can only lead to a fail; null or ambiguous counts are no record, as before.
// 2. A red record sends the coder back once in the same code round (labels r<m>s, the edge code.suite, no new round
//    counted, no fingerprint entry), with the counts only, before the gates, the suite run and the judge run again.
// 3. A run that did not start in the copy (exit 126 or 127, or a fixed missing-module pattern in a red run) is
//    not_run with a fixed reason: no red record from a copy that lacks ignored deps (node_modules, .venv).
// 5. The summary parsers and the did-not-start check are tested here without a namespace: the test runs the text
//    between the COUNTS markers of suite_run.py (no parse mode in the program).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, HAVE_PY, SOURCE, ARGS, FP_K1, happy, run, inputsOf, call, spawnSync, suiteOut } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "suite_run.py");
const ROLES = join(HERE, "..", "roles");
const LF = String.fromCharCode(10);
const TEXT = readFileSync(PROG, "utf8");

// ---------------------------------------------------------------- item 5: the parsers without a namespace

function block() {
  const a = TEXT.indexOf("# COUNTS_BEGIN\n");
  const b = TEXT.indexOf("# COUNTS_END\n");
  assert.ok(a > 0 && b > a, "suite_run.py has the COUNTS markers");
  return TEXT.slice(a, b);
}
// runs the marked block with a driver: [[fn, ...args], ...] in, a list of results out
function py(calls) {
  const drv = "import json, os, re, sys\n" + block() + "\nout = []\nfor c in json.load(sys.stdin):\n    r = globals()[c[0]](*c[1:])\n    out.append(list(r) if isinstance(r, tuple) else r)\nprint(json.dumps(out))\n";
  const r = spawnSync("python3", ["-I", "-c", drv], { input: JSON.stringify(calls), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function nodeSum(p, pass, fail, o = {}) {
  const c = o.cancelled || 0, sk = o.skipped || 0, td = o.todo || 0;
  const tests = o.tests === undefined ? pass + fail + c + sk + td : o.tests;
  return [p + " tests " + tests, p + " suites 0", p + " pass " + pass, p + " fail " + fail, p + " cancelled " + c, p + " skipped " + sk, p + " todo " + td, p + " duration_ms 12.5"].join(LF);
}
const cargoBlock = (n, p, f, i = 0) => "running " + n + " tests\ntest a ... ok\ntest result: " + (f ? "FAILED" : "ok") + ". " + p + " passed; " + f + " failed; " + i + " ignored; 0 measured; 0 filtered out; finished in 0.00s";
const N = [null, null, null];

test("9.0.19 #259 item 5: the parsers run without a namespace; node's exact summary block", { skip: !HAVE_PY }, () => {
  const cases = [
    [nodeSum("ℹ", 4, 0), [4, 0, null], "spec block"],
    [nodeSum("#", 4, 0), [4, 0, null], "tap block"],
    [nodeSum("ℹ", 3, 2), [3, 2, null], "a red block"],
    [nodeSum("ℹ", 3, 0, { skipped: 2, todo: 1 }), [3, 0, null], "skipped and todo"],
    [nodeSum("ℹ", 4, 0, { cancelled: 1 }), [4, 1, null], "cancelled counts as failed"],
    [nodeSum("ℹ", 4, 0, { tests: 9 }), N, "tests is not the sum"],
    ["ℹ pass 4\nℹ fail 0", N, "pass and fail lines only"],
    [nodeSum("ℹ", 4, 0) + LF + nodeSum("ℹ", 4, 0), N, "two blocks"],
    [nodeSum("ℹ", 4, 0).replace("ℹ fail", "# fail"), N, "two prefixes"],
    [nodeSum("ℹ", 4, 0) + "\n======== 3 passed in 0.12s ========", N, "a pytest banner too"],
    [nodeSum("ℹ", 4, 0) + "\ntest result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;", N, "a cargo line too"],
    ["..........", N, "the dot reporter"],
  ];
  const got = py(cases.map((c) => ["counts", c[0], "node"]));
  cases.forEach((c, i) => assert.deepEqual(got[i], c[1], c[2]));
});

test("9.0.19 #259 item 5: pytest's banner line and cargo's paired blocks, without a namespace", { skip: !HAVE_PY }, () => {
  const cases = [
    ["==== 3 passed in 0.12s ====", "pytest", [3, 0, 0], "a green banner"],
    ["==== 3 passed, 1 warning in 0.10s ====", "pytest", [3, 0, 0], "a warning part"],
    ["==== 1 failed, 3 passed, 2 errors in 0.10s ====", "pytest", [3, 1, 2], "failed and errors"],
    ["==== 3 passed in 0.10s (0:00:01) ====", "pytest", [3, 0, 0], "a duration part"],
    ["3 passed in 0.10s", "pytest", N, "-q output with no banner"],
    ["==== 3 passed, 2 bogus in 0.10s ====", "pytest", N, "an unknown part"],
    ["==== 3 passed in 0.1s ====\n==== 3 passed in 0.1s ====", "pytest", N, "two banners"],
    [cargoBlock(2, 2, 0) + LF + cargoBlock(3, 2, 0, 1), "cargo", [4, 0, null], "two paired blocks"],
    [cargoBlock(3, 1, 2), "cargo", [1, 2, null], "a red block"],
    ["test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;", "cargo", N, "no running line"],
    [cargoBlock(3, 2, 0), "cargo", N, "running 3, result 2"],
    [cargoBlock(2, 2, 0) + "\nrunning 4 tests\n", "cargo", N, "a running line with no result"],
    ["", "cargo", N, "no block"],
    [nodeSum("ℹ", 4, 0), null, N, "an unknown runner"],
  ];
  const got = py(cases.map((c) => ["counts", c[0], c[1]]));
  cases.forEach((c, i) => assert.deepEqual(got[i], c[2], c[3]));
});

test("9.0.19 #259 item 5: the runner is read from the test command's argv", { skip: !HAVE_PY }, () => {
  const cases = [
    [["node", "--test"], "node"],
    [["npm", "test"], "node"],
    [["pnpm", "test"], "node"],
    [["env", "A=1", "npm", "test"], "node"],
    [["node", "t.js"], null],
    [["/usr/bin/pytest", "-x"], "pytest"],
    [["uv", "run", "pytest"], "pytest"],
    [["cargo", "test"], "cargo"],
    [["cargo", "build"], null],
    [["make", "test"], null],
  ];
  const got = py(cases.map((c) => ["runner", c[0]]));
  cases.forEach((c, i) => assert.equal(got[i], c[1], c[0].join(" ")));
});

// ---------------------------------------------------------------- item 3: did the test command start

test("9.0.19 #259 item 3: did_not_start: exit 126 or 127, or a fixed missing-module line in a red run; never a green run", { skip: !HAVE_PY }, () => {
  const cases = [
    ["", 127, true, "command not found (exit 127)"],
    ["", 126, true, "not executable (exit 126)"],
    ["node:internal/modules/cjs/loader:1228\n  throw err;\n  ^\n\nError: Cannot find module 'left-pad'\nRequire stack:", 1, true, "node CommonJS"],
    ["Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'zod' imported from /x/t.mjs", 1, true, "node ESM package"],
    [nodeSum("ℹ", 0, 1) + "\n  Error: Cannot find module './gen/x.js'", 1, false, "node, any summary: the run started (security review of c42e942)"],
    ["# Error: Cannot find module 'dep9019'\n# Require stack:", 1, true, "node --test, tap reporter (measured)"],
    ["#   code: 'MODULE_NOT_FOUND',", 1, true, "node --test, tap reporter, the code line (measured)"],
    ["E   ModuleNotFoundError: No module named 'requests'", 2, true, "pytest collection", "pytest"],
    ["ModuleNotFoundError: No module named 'yaml'", 1, true, "python import", "pytest"],
    ["E   ModuleNotFoundError: No module named 'requests'\n=========== 1 error in 0.07s ===========", 2, false, "pytest with its banner summary: started (the accepted cost)", "pytest"],
    ["ModuleNotFoundError: No module named 'yaml'", 1, false, "an unknown runner: the module rule never applies", null],
    ["", 127, true, "an unknown runner: exit 127 still did not start", null],
    ["/bin/sh: 1: jest: not found", 1, false, "free text with exit 1 is not a start failure by itself"],
    ["Error: Cannot find module 'x'", 0, false, "a green run is never not started"],
    [nodeSum("ℹ", 3, 1), 1, false, "a plain red run started"],
    ["", 1, false, "exit 1, no text"],
    ["", 5, false, "exit 5"],
    ["", null, false, "no exit code"],
  ];
  const got = py(cases.map((c) => ["did_not_start", c[0], c[1], c[4] === undefined ? true : !!c[4]]));
  cases.forEach((c, i) => assert.equal(got[i], c[2], c[3]));
});

test("9.0.19 #259 item 3: the program's not-started reason is fixed text: no module name, no output", () => {
  assert.match(TEXT, /NOT_STARTED = '[^'\n]+'\n/);
  const reason = /NOT_STARTED = '([^'\n]+)'\n/.exec(TEXT)[1];
  assert.match(reason, /did not start in the copy/);
  assert.doesNotMatch(reason, /%|\{|\+/);
  // the program emits it from did_not_start(), before the counts decide anything
  const at = TEXT.indexOf("if did_not_start(text, code, direct)");
  assert.ok(at > 0 && at < TEXT.indexOf("emit('ran', 'exit %d' % code"), "the check runs before the ran record");
  // the launcher turns a failed exec into exit 127 (no traceback)
  assert.match(TEXT, /except OSError:\\n"\n\s*"    os\._exit\(127\)\\n"/);
});

const NS_PROBE = spawnSync("unshare", ["--user", "--map-current-user", "--keep-caps", "--pid", "--fork", "--kill-child=SIGKILL", "--mount", "--mount-proc", "true"], { encoding: "utf8" });
const NO_NS = NS_PROBE.status === 0 ? false : "needs an unprivileged user + PID + mount namespace";
function g(cwd, ...a) {
  const r = spawnSync("git", a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
// a repo whose judged tree holds t.js; node_modules is ignored and exists only in the worktree
// 9.0.26 (#260): as a symlink to a dir outside the worktree, which suite_run never mounts (skipped: symlink), so the
// copy still lacks the package, as every copy did before 9.0.26
function fixture(js) {
  const d = mkdtempSync(join(tmpdir(), "max-9019-"));
  const wt = join(d, "wt");
  spawnSync("mkdir", ["-p", join(d, "ext", "dep"), wt]);
  writeFileSync(join(wt, ".gitignore"), "node_modules\n");
  writeFileSync(join(d, "ext", "dep", "index.js"), "module.exports = 1\n");
  symlinkSync(join(d, "ext"), join(wt, "node_modules"));
  writeFileSync(join(wt, "t.js"), js);
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  g(wt, "commit", "-qm", "base");
  const tree = g(wt, "rev-parse", "HEAD^{tree}");
  return { d, wt, tree };
}
function prog(args) {
  const r = spawnSync("python3", ["-I", PROG].concat(args), { encoding: "utf8", env: { PATH: process.env.PATH, HOME: tmpdir() } });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}

test("9.0.19 #259 item 3: the no-summary path: a direct node run that prints no runner summary and cannot load a module is not_run with the fixed reason", { skip: !HAVE_PY || NO_NS }, () => {
  const f = fixture("require('dep')\n");
  try {
    // the worktree runs it (node_modules is there); the copy has tracked files only
    assert.equal(spawnSync("node", ["t.js"], { cwd: f.wt }).status, 0);
    // a direct run (--require before --test) whose preload cannot load a module: node exits before the runner starts
    const r = prog([f.wt, f.tree, "node --require ./t.js --test", "{}"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.status, "not_run");
    assert.equal(r.out.reason, /NOT_STARTED = '([^'\n]+)'\n/.exec(TEXT)[1]);
    assert.ok(!JSON.stringify(r.out).includes("dep'"), "no module name in the record");
    assert.deepEqual([r.out.passed, r.out.failed, r.out.errors], N);
  } finally {
    rmSync(f.d, { recursive: true, force: true });
  }
});

test("9.0.19 #259 item 3 (measured): a REAL node --test run in a copy without the ignored node_modules prints its summary: a red record, not not_run", { skip: !HAVE_PY || NO_NS }, async () => {
  const f = fixture("require('dep'); require('node:test')('t', () => {});\n");
  try {
    // the worktree passes (node_modules is there); the copy has tracked files only
    assert.equal(spawnSync("node", ["--test", "t.js"], { cwd: f.wt }).status, 0);
    const o = prog([f.wt, f.tree, "node --test t.js", "{}"]).out;
    assert.deepEqual([o.status, o.exit_code, o.passed, o.failed], ["ran", 1, 0, 1], JSON.stringify(o));
    assert.deepEqual(o.deps.skipped, [{ path: "node_modules", reason: "symlink" }]);
    // the workflow takes it as a red record
    const over = { status: o.status, reason: o.reason, exit_code: o.exit_code, timed_out: o.timed_out, passed: o.passed, failed: o.failed, errors: o.errors };
    const s = retry(happy({ script: { [SUITE(1)]: relay(over), [SUITE("1s")]: relay() } }));
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.ok(out.logs.some((l) => /suite record r1: ran \(exit 1\) -> red: the coder runs once more/.test(l)), out.logs.join(LF));
  } finally {
    rmSync(f.d, { recursive: true, force: true });
  }
});

test("9.0.19 #259 item 3: a test command that is not on PATH is not_run (exit 127 from the launcher), never ran", { skip: !HAVE_PY || NO_NS }, () => {
  const f = fixture("\n");
  try {
    const r = prog([f.wt, f.tree, "no-such-runner-9019 --test", "{}"]);
    assert.equal(r.out.status, "not_run", JSON.stringify(r.out));
    assert.equal(r.out.exit_code, 127);
    // a plain red run still ran
    const red = prog([f.wt, f.tree, "node -e process.exit(3)", "{}"]);
    assert.equal(red.out.status, "ran");
    assert.equal(red.out.exit_code, 3);
  } finally {
    rmSync(f.d, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- items 1 and 2: the workflow

const SUITE = (rk) => "infra:suite:r" + rk;
const relay = (over) => (prompt) => ({ status: "ok", reason: "ran", suite: suiteOut(prompt, over) });
const RED = { exit_code: 1, reason: "exit 1", passed: 10, failed: 2, errors: null };
const judgeIn = (out, rk) => inputsOf(call(out, "role:fleet-code-judge:r" + rk).prompt);
// the scripted steps of code round 2 (tree K2)
function round2(s) {
  const fp = (k) => Object.assign({}, s[k].fingerprint, { tree: "K2" });
  s["hasher:post-coder:r2"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: fp("hasher:post-coder:r1") });
  s["role:fleet-code-judge:r2"] = s["role:fleet-code-judge:r1"];
  s["hasher:fp-post:code-judge:r2"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: fp("hasher:fp-post:code-judge:r1") });
}
// the scripted steps of the retry pass of code round 1 (r1s): the coder, its post-coder hasher and the judge
function retry(s, judge, tree) {
  const t = tree || "K1s";
  // the harness defaults the held-out runner of r<n> only: r1s finds no store file either
  s["role:fleet-held-out-runner:r1s"] = { status: "ok", reason: "no store", store: "missing", store_digest: null, results: null };
  s["infra:commit:r1s"] = s["infra:commit:r1"];
  s["role:fleet-coder:r1s"] = Object.assign({}, s["role:fleet-coder:r1"], { frozen_tests_red_at_start: false });
  s["hasher:post-coder:r1s"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: Object.assign({}, s["hasher:post-coder:r1"].fingerprint, { tree: t }) });
  s["role:fleet-code-judge:r1s"] = Object.assign({}, s["role:fleet-code-judge:r1"], judge || {});
  s["hasher:fp-post:code-judge:r1s"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: Object.assign({}, s["hasher:fp-post:code-judge:r1"].fingerprint, { tree: t }) });
  return s;
}

test("9.0.19 #259 item 2: a red record sends the coder back once in the same round (r1s), counts only; the round counter stays", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay() } }));
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const L = out.labels;
  // r1: coder, gates, suite (red), then no judge; r1s: coder, gates, suite, judge
  assert.ok(!L.includes("role:fleet-code-judge:r1"), "no judge on the red tree of the first pass: " + L.join(", "));
  for (const l of ["role:fleet-coder:r1s", "infra:gates:r1s", SUITE("1s"), "role:fleet-code-judge:r1s"]) assert.ok(L.includes(l), l + ": " + L.join(", "));
  assert.ok(L.indexOf(SUITE(1)) < L.indexOf("role:fleet-coder:r1s") && L.indexOf("role:fleet-coder:r1s") < L.indexOf(SUITE("1s")), L.join(", "));
  assert.ok(!L.includes("role:fleet-coder:r2"), "no new code round");
  assert.equal(out.result.rounds.code, 1, "the retry is no code round");
  // the coder learns the counts only (no output text), and its earlier findings stay
  const f = inputsOf(call(out, "role:fleet-coder:r1s").prompt).routed_findings;
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0].finding, /^suite record: the workflow's full test run on your tree is red: exit 1, 10 passed, 2 failed, errors not reported\./);
  assert.equal(f[0].target, "code");
  assert.equal(f[0].criterion, null);
  assert.ok(out.logs.some((l) => /^edge code\.suite round 1: CODE -> CODE$/.test(l)), out.logs.join(LF));
  assert.ok(out.logs.some((l) => /suite record r1: ran \(exit 1\) -> red: the coder runs once more in code round 1 \(r1s\)/.test(l)), out.logs.join(LF));
  // the green retry record reaches the judge of r1s
  assert.equal(judgeIn(out, "1s").suite_record.exit_code, 0);
});

test("9.0.19 #259 item 2: the retry is once per round: a red retry record goes to the judge as a red record", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "fix_code", routed_findings: [{ target: "code", criterion: null, finding: "fix the regression" }] });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  round2(s);
  s[SUITE(2)] = relay();
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const L = out.labels;
  assert.ok(!L.includes("role:fleet-coder:r1ss") && !L.includes("infra:suite:r1ss"), L.join(", "));
  assert.deepEqual(judgeIn(out, "1s").suite_record, { tree: "K1s", exit_code: 1, passed: 10, failed: 2, errors: null, command: "pytest <paths>", source: "suite_run" });
  // round 2 is the next round, and a green round-2 record does not retry
  assert.ok(L.includes("role:fleet-code-judge:r2") && !L.includes("role:fleet-coder:r2s"), L.join(", "));
  assert.equal(out.logs.filter((l) => /^edge code\.suite /.test(l)).length, 1, out.logs.join(LF));
});

test("9.0.19 #259 item 1: a red record is the suite_result when the judge echoes it or reports exit 0 with no counts; an approve on it is a fix_code (the suite gate)", async () => {
  for (const [why, own] of [
    ["exit 0, no counts (the harness judge)", { command: "pytest", exit_code: 0 }],
    ["exit 0, passed 0", { command: "pytest", exit_code: 0, passed: 0, failed: 0, errors: 0 }],
    ["exit 0, failed null", { command: "pytest", exit_code: 0, passed: 12, failed: null }],
    ["no suite_result", null],
  ]) {
    // the retry pass is red too; its judge approves
    const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "approve", suite_result: own });
    if (own === null) delete s["role:fleet-code-judge:r1s"].suite_result;
    s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
    round2(s);
    s[SUITE(2)] = relay();
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", why + ": " + out.result.reason);
    assert.ok(out.logs.some((l) => /role:fleet-code-judge:r1s: suite_result from the red suite record/.test(l)), why + LF + out.logs.join(LF));
    assert.ok(out.logs.some((l) => /code round 1: suite gate: code-judge approve converted to fix_code \(exit 1, 10 passed, 2 failed, errors not reported\)/.test(l)), why);
    assert.ok(!out.labels.includes("infra:commit:r1s"), why + ": the red tree is never committed");
    const f = inputsOf(call(out, "role:fleet-coder:r2").prompt).routed_findings;
    assert.ok(f.some((x) => /^suite record: /.test(x.finding)), JSON.stringify(f));
    assert.ok(out.labels.includes("infra:commit:r2"), out.labels.join(", "));
  }
});

test("9.0.19 #259 item 1 (security review): a judge's green self-report never clears a red record: approve stops needs_human, no commit", async () => {
  for (const own of [
    { command: "pytest", exit_code: 0, passed: 14, failed: 0, errors: 0 },
    { command: "pytest", exit_code: 0, passed: 14, failed: 0, errors: null },
  ]) {
    const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "approve", suite_result: own });
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "needs_human", out.result.reason);
    assert.match(out.result.reason, /^code round 1: the suite record of tree K1s is red \(exit 1, 10 passed, 2 failed, errors not reported\) and the code judge approves on a run of its own; an agent's report never clears a verified red record/);
    assert.ok(!out.labels.some((l) => /^infra:commit:/.test(l)), out.labels.join(", "));
    assert.ok(out.logs.some((l) => /role:fleet-code-judge:r1s: suite_result from the red suite record/.test(l)), out.logs.join(LF));
  }
  // the source: no agent claim sets a flag that skips the red handling
  assert.doesNotMatch(SOURCE, /suiteMismatch|suitePre\b/);
});

test("9.0.19 #259 item 1 (security review): a red record and a judge approve with red counts of its own is fix_code, as before", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "approve", suite_result: { command: "pytest", exit_code: 1, passed: 11, failed: 1, errors: 0 } });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  round2(s);
  s[SUITE(2)] = relay();
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => /code round 1: suite gate: code-judge approve converted to fix_code/.test(l)), out.logs.join(LF));
  assert.ok(!out.labels.includes("infra:commit:r1s"));
  assert.ok(out.labels.includes("infra:commit:r2"), out.labels.join(", "));
});

// independent review of #217, B1: code under test must not turn a red run into no record
test("9.0.19 #259 B1 (a), security review of c42e942: any runner summary in the text means the run started; only a known runner with no summary uses the module rule", { skip: !HAVE_PY }, () => {
  const line = "\nError: Cannot find module 'x'";
  const cases = [
    [nodeSum("ℹ", 49, 1) + line, 1, "node", false, "pass 49, fail 1, a test-printed module line"],
    [nodeSum("ℹ", 4, 1) + "\n" + nodeSum("ℹ", 4, 1) + line, 1, "node", false, "the summary twice (counts null) and the module line"],
    ["ℹ pass 4\nℹ fail 1" + line, 1, "node", false, "a broken summary and the module line"],
    ["# tests 3" + line, 1, "node", false, "a tap summary line only"],
    ["test result: FAILED. 1 passed; 1 failed;" + line, 1, "node", false, "another runner's summary"],
    ["E   ModuleNotFoundError: No module named 'x'\n==== 1 failed, 5 passed in 0.1s ====", 1, "pytest", false, "pytest, a banner"],
    [line, 1, null, false, "an unknown runner and the module line"],
    [line, 1, "node", true, "a known runner, no summary: the residual (the judge decides)"],
  ];
  const got = py(cases.map((c) => ["did_not_start", c[0], c[1], !!c[2]]));
  cases.forEach((c, i) => assert.equal(got[i], c[3], c[4]));
  assert.ok(TEXT.includes("if did_not_start(text, code, direct):"), "the program passes the direct-runner check");
});

// security review of 59d4304: ANSI colour, the pytest -q summary, and the module rule only for a direct node --test or
// pytest run (no wrapper: npm, pnpm, yarn, make, bash -c, uv run go to the unknown-runner branch)
test("9.0.19 #259 security review of 59d4304: ANSI is stripped, pytest -q counts as a summary, the module rule needs a direct runner", { skip: !HAVE_PY }, () => {
  const E = String.fromCharCode(27);
  const line = "\nError: Cannot find module 'x'";
  const cases = [
    [nodeSum(E + "[34mℹ" + E + "[39m", 4, 1).split("\n").map((l) => E + "[31m" + l + E + "[0m").join("\n") + line, 1, true, false, "an ANSI-coloured node summary and the module line"],
    ["E   ModuleNotFoundError: No module named 'x'\n3 passed, 1 failed in 0.2s", 1, true, false, "a pytest -q summary and the module line"],
    ["ModuleNotFoundError: No module named 'x'\n" + E + "[31m1 failed" + E + "[0m, " + E + "[32m3 passed" + E + "[0m in 0.2s", 1, true, false, "a coloured pytest -q summary"],
    [line, 1, false, false, "npm test (a wrapper) and the module line: ran, red"],
    [E + "[31mError: Cannot find module 'x'" + E + "[0m", 1, true, true, "a direct node --test, no summary, a coloured module line: the residual"],
    ["", 127, false, true, "a wrapper with exit 127: did not start"],
  ];
  const got = py(cases.map((c) => ["did_not_start", c[0], c[1], c[2]]));
  cases.forEach((c, i) => assert.equal(got[i], c[3], c[4]));
  const argv = [
    [["node", "--test"], true],
    [["/usr/bin/node", "--test", "tests/"], true],
    [["nodejs", "--test-reporter=tap", "--test"], true],
    // delta review of 9543c2c: --test only before the first word that is not a flag (or a flag's value); no eval
    [["node", "run.js", "--test"], false],
    [["node", "-e", "x", "--test"], false],
    [["node", "--eval=x", "--test"], false],
    [["node", "-p", "x", "--test"], false],
    [["node", "--print", "x", "--test"], false],
    [["node", "--require", "x", "--test"], true],
    [["node", "-r", "./pre.js", "--test", "t.js"], true],
    [["node", "--import", "tsx", "--test", "t.ts"], true],
    [["node", "--test-reporter", "tap", "--test"], true],
    [["env", "A=1", "node", "--test"], true],
    [["pytest", "-q"], true],
    [["/usr/bin/pytest"], true],
    [["python3", "-m", "pytest"], true],
    [["python", "-m", "pytest", "-x"], true],
    [["python3.12", "-m", "pytest"], true],
    [["node", "t.js"], false],
    [["node", "t.js", "--test"], false],
    [["npm", "test"], false],
    [["pnpm", "test"], false],
    [["yarn", "test"], false],
    [["make", "test"], false],
    [["bash", "-c", "pytest"], false],
    [["uv", "run", "pytest"], false],
    [["python3", "-m", "unittest"], false],
    [["cargo", "test"], false],
  ];
  const d = py(argv.map((c) => ["direct_runner", c[0]]));
  argv.forEach((c, i) => assert.equal(d[i], c[1], c[0].join(" ")));
});

const progCase = (js, cmd) => {
  const f = fixture(js);
  try {
    return prog([f.wt, f.tree, cmd, "{}"]).out;
  } finally {
    rmSync(f.d, { recursive: true, force: true });
  }
};
test("9.0.19 #259 security review of c42e942: the program: a summary twice, a broken summary or an unknown runner with the module line stays ran; a known runner with no summary is not_run", { skip: !HAVE_PY || NO_NS }, () => {
  const say = (t) => "console.log(" + JSON.stringify(t) + "); process.exit(1)\n";
  const line = "\nError: Cannot find module 'x'";
  let o = progCase(say(nodeSum("ℹ", 4, 1) + "\n" + nodeSum("ℹ", 4, 1) + line), "node t.js --test");
  assert.deepEqual([o.status, o.exit_code, o.passed, o.failed], ["ran", 1, null, null], "the summary twice");
  o = progCase(say("ℹ pass 4\nℹ fail 1" + line), "node t.js --test");
  assert.deepEqual([o.status, o.exit_code, o.passed], ["ran", 1, null], "a broken summary");
  o = progCase(say(line), "node t.js");
  assert.deepEqual([o.status, o.exit_code], ["ran", 1], "an unknown runner");
  o = progCase(say(line), "node --require ./t.js --test");
  assert.equal(o.status, "not_run", "a direct runner with no summary: the residual");
  // delta review of 9543c2c: --test after the script is the script's argument, not the runner: not direct
  o = progCase(say(line), "node t.js --test");
  assert.deepEqual([o.status, o.exit_code], ["ran", 1], "node t.js --test is not a direct runner");
});

test("9.0.19 #259 B1 (a): the program keeps a red node run with passing tests and a module line as ran with its counts", { skip: !HAVE_PY || NO_NS }, () => {
  const f = fixture("console.log(" + JSON.stringify(nodeSum("ℹ", 49, 1) + "\nError: Cannot find module 'x'") + "); process.exit(1)\n");
  try {
    const r = prog([f.wt, f.tree, "node t.js --test", "{}"]);
    assert.equal(r.out.status, "ran", JSON.stringify(r.out));
    assert.deepEqual([r.out.exit_code, r.out.passed, r.out.failed], [1, 49, 1]);
  } finally {
    rmSync(f.d, { recursive: true, force: true });
  }
});

test("9.0.19 #259 security review of 59d4304: the program: npm test with the module line and exit 1 is ran (a red record); a direct node run with no summary is not_run; the real node --test runner is ran", { skip: !HAVE_PY || NO_NS }, () => {
  const f = fixture("console.log(\"Error: Cannot find module 'x'\"); process.exit(1)\n");
  try {
    writeFileSync(join(f.wt, "package.json"), JSON.stringify({ scripts: { test: "node t.js" } }));
    g(f.wt, "add", "-A");
    g(f.wt, "commit", "-qm", "pkg");
    const tree = g(f.wt, "rev-parse", "HEAD^{tree}");
    const o = prog([f.wt, tree, "npm test", "{}"]).out;
    assert.equal(o.status, "ran", JSON.stringify(o));
    assert.equal(o.exit_code, 1);
    // a direct node run that prints no summary (the 9.0.16 fixture form) is the residual: not_run
    const d = prog([f.wt, tree, "node --require ./t.js --test", "{}"]).out;
    assert.equal(d.status, "not_run", JSON.stringify(d));
    // the real node --test runner prints its own summary around a test file that cannot load: ran, a red record
    const r = prog([f.wt, tree, "node --test t.js", "{}"]).out;
    assert.deepEqual([r.status, r.exit_code, r.passed, r.failed], ["ran", 1, 0, 1], JSON.stringify(r));
  } finally {
    rmSync(f.d, { recursive: true, force: true });
  }
});

test("9.0.19 #259 delta review probe: module line + the summary printed twice + exit 1 is ran with null counts, and the workflow takes that record as red", { skip: !HAVE_PY || NO_NS }, async () => {
  const o = progCase("console.log(" + JSON.stringify(nodeSum("ℹ", 4, 1) + "\n" + nodeSum("ℹ", 4, 1) + "\nError: Cannot find module 'x'") + "); process.exit(1)\n", "node t.js --test");
  assert.deepEqual([o.status, o.reason, o.exit_code, o.timed_out, o.passed, o.failed, o.errors], ["ran", "exit 1", 1, false, null, null, null]);
  // the same record through the workflow: a red suite_record with null counts
  const over = { status: o.status, reason: o.reason, exit_code: o.exit_code, timed_out: o.timed_out, passed: o.passed, failed: o.failed, errors: o.errors };
  const s = retry(happy({ script: { [SUITE(1)]: relay(over), [SUITE("1s")]: relay(over) } }), { verdict: "fix_code", routed_findings: [{ target: "code", criterion: null, finding: "suite" }] });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  round2(s);
  s[SUITE(2)] = relay();
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => /suite record r1: ran \(exit 1\) -> red: the coder runs once more/.test(l)), out.logs.join(LF));
  assert.deepEqual([judgeIn(out, "1s").suite_record.exit_code, judgeIn(out, "1s").suite_record.passed], [1, null]);
});

test("9.0.19 #259 B1 (b): a ran record with a non-zero exit and null counts is a red record (counts not parsed)", async () => {
  for (const [why, over] of [
    ["exit 1, null counts", { exit_code: 1, reason: "exit 1", passed: null, failed: null, errors: null }],
    ["exit 1, failed null", { exit_code: 1, reason: "exit 1", passed: 3, failed: null }],
  ]) {
    const s = retry(happy({ script: { [SUITE(1)]: relay(over), [SUITE("1s")]: relay(over) } }), { verdict: "fix_code", routed_findings: [{ target: "code", criterion: null, finding: "suite" }] });
    s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
    round2(s);
    s[SUITE(2)] = relay();
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", why + ": " + out.result.reason);
    const f = inputsOf(call(out, "role:fleet-coder:r1s").prompt).routed_findings;
    assert.match(f[f.length - 1].finding, /is red: exit 1, counts not parsed\./, why);
    const rec = judgeIn(out, "1s").suite_record;
    assert.deepEqual([rec.exit_code, rec.passed, rec.failed, rec.errors], [1, null, null, null], why);
  }
});

test("9.0.19 #259 delta review of 9543c2c: the approve-on-own-run stop says why a red copy can have a green worktree", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "approve", suite_result: { command: "pytest", exit_code: 0, passed: 14, failed: 0, errors: 0 } });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.match(out.result.reason, /run the full suite on that tree by hand; the suite copy holds tracked files only; a red copy with a green worktree usually means an ignored dependency \(node_modules, \.venv\) or a generated file is missing$/);
});

test("9.0.19 #259 review: a judge that names pre-existing failures turns later suite retries off; the rounds stop names a red suite record", async () => {
  // r1: red, retry; r1s: red, the judge returns fix_code naming pre-existing failures; r2: red, no retry
  const pre = { command: "pytest", exit_code: 1, passed: 10, failed: 2, errors: 0, preexisting_failures: ["tests/test_old.py::t"] };
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "fix_code", routed_findings: [{ target: "code", criterion: null, finding: "other" }], suite_result: pre });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  round2(s);
  s[SUITE(2)] = relay(RED);
  const out = await run(s, ARGS);
  assert.ok(!out.labels.includes("role:fleet-coder:r2s"), out.labels.join(", "));
  // the rounds stop: a red suite record caused the last rejection
  const F = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }));
  for (const m of [2, 3]) {
    F["role:fleet-coder:r" + m] = F["role:fleet-coder:r1"];
    const fp = (k) => Object.assign({}, F[k].fingerprint, { tree: "K" + m });
    F["hasher:post-coder:r" + m] = Object.assign({}, F["hasher:post-coder:r1"], { fingerprint: fp("hasher:post-coder:r1") });
    F["role:fleet-code-judge:r" + m] = F["role:fleet-code-judge:r1"];
    F["hasher:fp-post:code-judge:r" + m] = Object.assign({}, F["hasher:fp-post:code-judge:r1"], { fingerprint: fp("hasher:fp-post:code-judge:r1") });
    F["infra:suite:r" + m] = relay(Object.assign({}, RED, { failed: m }));
    F["infra:suite:r" + m + "s"] = relay(Object.assign({}, RED, { failed: m + 3 }));
    F["role:fleet-coder:r" + m + "s"] = F["role:fleet-coder:r1s"];
    F["role:fleet-held-out-runner:r" + m + "s"] = F["role:fleet-held-out-runner:r1s"];
    F["hasher:post-coder:r" + m + "s"] = Object.assign({}, F["hasher:post-coder:r1"], { fingerprint: Object.assign(fp("hasher:post-coder:r1"), { tree: "K" + m + "s" }) });
    F["role:fleet-code-judge:r" + m + "s"] = F["role:fleet-code-judge:r1"];
    F["hasher:fp-post:code-judge:r" + m + "s"] = Object.assign({}, F["hasher:fp-post:code-judge:r1"], { fingerprint: Object.assign(fp("hasher:fp-post:code-judge:r1"), { tree: "K" + m + "s" }) });
  }
  const o2 = await run(F, ARGS);
  assert.equal(o2.result.status, "needs_human", o2.result.reason);
  assert.match(o2.result.reason, /^code rounds exhausted .*; last round rejected by the suite gate; the suite record of tree K3s was red \(exit 1, 10 passed, 6 failed, errors not reported\): run the full suite on that tree by hand/);
});

test("9.0.19 #259 item 1: no retry for the test-only pass, a test conflict or a coder that is not ok; null or ambiguous counts are no record", async () => {
  // null counts: no record, no retry, the judge runs the suite (today's path)
  for (const [why, over] of [
    ["exit null", { exit_code: null }],
    ["timed out", { status: "not_run", exit_code: null, timed_out: true, failed: 2 }],
    ["not_run", { status: "not_run", reason: "x", exit_code: 1, failed: 2 }],
  ]) {
    const out = await run(happy({ script: { [SUITE(1)]: relay(over) } }), ARGS);
    assert.equal(out.result.status, "ok", why + ": " + out.result.reason);
    assert.ok(!("suite_record" in judgeIn(out, 1)), why);
    assert.ok(!out.labels.includes("role:fleet-coder:r1s"), why);
  }
  // the source: the retry needs an ok coder, no test-only pass, no test conflict, once per round, and headroom
  const at = SOURCE.indexOf("edge(\"code.suite\", m)");
  assert.ok(at > 0, "the edge code.suite");
  const pre = SOURCE.slice(SOURCE.lastIndexOf("const sRetry =", at), at);
  for (const w of ["sRec.red", "!ex", "!tc", "coder.status === \"ok\"", "suiteRetryAt !== m", "capped() + roundNeed <= MAX_AGENTS"]) assert.ok(pre.includes(w), w + LF + pre);
});

test("9.0.19 #259 item 2: roundNeed, the retry pass's headroom, is the code round's own reserve sum", () => {
  // 9.0.20 (#252): + the real-tool probe and its hasher when it runs; 9.0.28 (#263): + the program compare relay (3)
  const sum = "11 + (planFacts.changed_symbols ? 1 : 0) + (scriptPathsOf(planFacts.repo_obligations).length ? 1 : 0) + (wrapsTools && !updRound ? 3 : 0)";
  assert.ok(SOURCE.includes("const roundNeed = " + sum + ";"), "roundNeed");
  assert.ok(SOURCE.includes("reserve(" + sum + ", \"code round \" + m);"), "the round's reserve");
});

test("9.0.19 #259 item 2: code.suite is a plain edge (no fingerprint, no FP_COUNTER entry), capped by MAX_CODE_ROUNDS", () => {
  assert.match(SOURCE, /"code\.suite": \["CODE", "CODE", 3\]/);
  assert.doesNotMatch(SOURCE.match(/const FP_EDGES = [^\n]*/)[0], /code\.suite/);
  assert.doesNotMatch(SOURCE.match(/const FP_COUNTER = [^\n]*/)[0], /code\.suite/);
});

test("9.0.19 #259 items 1, 2: the roles: the code judge fails on a red suite_record; the coder may run the suite once on a suite record finding", () => {
  const judge = readFileSync(join(ROLES, "fleet-code-judge.md"), "utf8");
  assert.match(judge, /red `suite_record`/);
  assert.match(judge, /never approve/i);
  const coder = readFileSync(join(ROLES, "fleet-coder.md"), "utf8");
  assert.match(coder, /`suite record:` finding/);
});

test("9.0.19 #259 item 1 (security review): a judge's pre-existing-failure claim never clears a red record: approve stops needs_human, no commit", async () => {
  const own = { command: "pytest", exit_code: 1, passed: 10, failed: 2, errors: 0, preexisting_failures: ["tests/test_old.py::test_flaky"] };
  const s = retry(happy({ script: { [SUITE(1)]: relay(RED), [SUITE("1s")]: relay(RED) } }), { verdict: "approve", suite_result: own });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.match(out.result.reason, /the code judge approves on a run of its own; an agent's report never clears a verified red record/);
  assert.ok(!out.labels.some((l) => /^infra:commit:/.test(l)), out.labels.join(", "));
});

// ---------------------------------------------------------------- yaadgaar #262 AC1: `--` ends the leading-flag scan

test("y262 AC1: direct_runner is false for node or nodejs when --test comes only after a `--` word", { skip: !HAVE_PY }, () => {
  const argv = [
    // AC1: the main examples
    [["node", "--", "--test", "x"], false],
    [["nodejs", "--", "--test"], false],
    [["/usr/bin/node", "--", "--test", "t.js"], false],
    [["env", "A=1", "node", "--", "--test", "t.js"], false],
    // AC1: boundary: a flag with = before --, and a flag with a separate value before --
    [["node", "--test-reporter=tap", "--", "--test"], false],
    [["node", "-r", "./pre.js", "--", "--test", "t.js"], false],
    // AC1: triangulation: a different script word and flag after --; and --test before -- stays direct
    [["node", "--", "--test", "other.js", "--test"], false],
    [["nodejs", "--", "--test-only"], false],
    [["node", "--test", "--", "t.js"], true],
    [["node", "--test"], true],
  ];
  const d = py(argv.map((c) => ["direct_runner", c[0]]));
  argv.forEach((c, i) => assert.equal(d[i], c[1], c[0].join(" ")));
});

test("y262 AC1: did_not_start is false for a module line with exit 1 when the argv is node -- --test", { skip: !HAVE_PY }, () => {
  const drv = "import json, os, re, sys\n" + block() + "\nout = []\nfor text, code, argv in json.load(sys.stdin):\n    out.append(did_not_start(text, code, direct_runner(argv)))\nprint(json.dumps(out))\n";
  const line = "\nError: Cannot find module 'x'";
  const cases = [
    // AC1: did_not_start(..., direct_runner(["node","--","--test","x"])) is false
    [line, 1, ["node", "--", "--test", "x"], false],
    [line, 1, ["nodejs", "--", "--test"], false],
    // AC1: triangulation: the same text with a real direct runner still counts as not started
    [line, 1, ["node", "--test", "x"], true],
  ];
  const r = spawnSync("python3", ["-I", "-c", drv], { input: JSON.stringify(cases.map((c) => c.slice(0, 3))), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  cases.forEach((c, i) => assert.equal(got[i], c[3], c[2].join(" ")));
});
