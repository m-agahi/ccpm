// ccpmcwf 8.10.36 (yaadgaar #199): a plan test_cmd that the repo's CI never runs is an advisory open decision.
// - P: test_db_decl.py also prints ci_tests, read at origin/<default> from the same CI files as ci_db
//   (.github/workflows/*.yml|*.yaml, .gitlab-ci.yml), with or without a .fleet-test-db.json: the command
//   segments of GitHub run: steps (inline and block scalars) and GitLab script lists that hold a test word,
//   plus the reusable-workflow, local-action and include calls (never followed) and the skipped files.
// - E: the engine classifies each segment with the test_cmd's own runner table (testRunnerPrefix, at any
//   word of the segment). A clean read (CI files, nothing called, skipped or cut) with no segment of the
//   test_cmd's runner kind adds an advisory open decision: the Build question asks under default, auto and
//   unattended (never auto-decided), the auto gates do not run, and the result carries ci_test_advisory.
//   A segment of that kind is a match (no ask; npm and jest count as one). No CI files, a call, a skipped
//   file, a cut list, a segment whose runner the table does not read, or a make or npm test step (a
//   target or script the check does not follow) is "unknown": a stated gate
//   line, no ask (the #196 precedent: only a fully read result acts). With no declaration, a CI file
//   git cannot read is a skipped row (unknown), never an error; with one, it is the #196 error.
//
// dont_care: the exact wording of the gate log lines.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { ARGS, happy, runOne, run, inputsOf, noUnscripted, commitStub, SCRIPTS_SRC, SOURCE, PB, PC, PSHA, scratchRepo, sh, spawnSync } from "./harness.mjs";

const READER = join(SCRIPTS_SRC, "test_db_decl.py");

// ---------------------------------------------------------------- P: the program

function repo(files, fn) {
  const wt = scratchRepo("fleet-81034-ci-");
  try {
    writeFileSync(join(wt, "a.txt"), "a\n");
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(wt, p)), { recursive: true });
      writeFileSync(join(wt, p), c);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    sh(wt, "git", "update-ref", "refs/remotes/origin/master", "HEAD");
    // the worktree is never read: a CI file only on disk does not count
    mkdirSync(join(wt, ".github", "workflows"), { recursive: true });
    writeFileSync(join(wt, ".github", "workflows", "disk-only.yml"), "jobs:\n  t:\n    steps:\n      - run: pytest\n");
    return fn(wt);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const read = (wt) => {
  const r = spawnSync("python3", ["-I", READER, wt, "master"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const W = ".github/workflows/ci.yml";
const EMPTY = { files: [], runs: [], calls: [], skipped: [], truncated: false };

test("8.10.36 P1 (#199): an inline run: step and a run: | block are read with no .fleet-test-db.json; ci_db stays null", () => {
  const gh =
    "name: ci\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n" +
    "      - uses: actions/checkout@v4\n" +
    "      - name: lint\n        run: ruff check .\n" +
    "      - name: tests\n        run: |\n          uv sync\n          uv run pytest tests -q # the suite\n\n          echo done\n" +
    "      - run: \"npm ci && npm test\"\n";
  repo({ [W]: gh }, (wt) => {
    const o = read(wt);
    assert.equal(o.error, null);
    assert.equal(o.decl, null);
    assert.equal(o.ci_db, null);
    assert.deepEqual(o.ci_tests, { files: [W], runs: [{ file: W, cmd: "uv run pytest tests -q" }, { file: W, cmd: "npm test" }], calls: [], skipped: [], truncated: false });
  });
});

test("8.10.36 P2 (#199): no CI files is an empty read; a step name or a job key that says pytest is not a run step", () => {
  repo({}, (wt) => assert.deepEqual(read(wt).ci_tests, EMPTY));
  const gh = "jobs:\n  pytest:\n    steps:\n      - name: pytest\n        run: make lint\n";
  repo({ [W]: gh }, (wt) => assert.deepEqual(read(wt).ci_tests, Object.assign({}, EMPTY, { files: [W] })));
});

test("8.10.36 P3 (#199): GitLab script lists and a folded run: > block are read; env and VAR= prefixes stay in the segment", () => {
  const gl = "test:\n  image: rust:1.80\n  before_script:\n    - apt-get update\n  script:\n    - cargo fmt --check\n    - RUST_LOG=info cargo test --all\nlint:\n  script: make test-lint\n";
  const gh = "jobs:\n  t:\n    steps:\n      - run: >-\n          env CI=1 go test ./...\n";
  repo({ ".gitlab-ci.yml": gl, ".github/workflows/go.yaml": gh }, (wt) => {
    const o = read(wt);
    assert.deepEqual(o.ci_tests.files, [".github/workflows/go.yaml", ".gitlab-ci.yml"]);
    assert.deepEqual(o.ci_tests.runs, [
      { file: ".github/workflows/go.yaml", cmd: "env CI=1 go test ./..." },
      { file: ".gitlab-ci.yml", cmd: "RUST_LOG=info cargo test --all" },
    ]);
  });
});

test("8.10.36 P4 (#199): a reusable workflow, a local action and a GitLab include are calls, never followed", () => {
  const gh = "jobs:\n  ci:\n    uses: org/actions/.github/workflows/ci.yml@main\n  t:\n    steps:\n      - uses: ./.github/actions/test\n      - uses: actions/setup-python@v5\n";
  repo({ [W]: gh, ".gitlab-ci.yml": "include:\n  - project: g/ci\n" }, (wt) => {
    assert.deepEqual(read(wt).ci_tests.calls, [
      { file: W, uses: "org/actions/.github/workflows/ci.yml@main" },
      { file: W, uses: "./.github/actions/test" },
      { file: ".gitlab-ci.yml", uses: "include" },
    ]);
  });
});

test("8.10.36 P5 (#199): more than 64 test segments are cut (truncated true); the ci_db read is unchanged with a declaration", () => {
  const steps = Array.from({ length: 70 }, (_, i) => "      - run: pytest tests/t" + i + ".py\n").join("");
  repo({ [W]: "jobs:\n  t:\n    steps:\n" + steps }, (wt) => {
    const o = read(wt);
    assert.equal(o.ci_tests.runs.length, 64);
    assert.equal(o.ci_tests.truncated, true);
  });
  const decl = JSON.stringify({ version: 1, engine: "mariadb", major: "11.4", env: "YADGAR_TEST_DSN" });
  repo({ ".fleet-test-db.json": decl, [W]: "jobs:\n  t:\n    services:\n      db:\n        image: mariadb:11.4\n    steps:\n      - run: pytest\n" }, (wt) => {
    const o = read(wt);
    assert.deepEqual(o.ci_db, { files: [W], images: [{ file: W, image: "mariadb:11.4", engine: "mariadb", major: "11.4" }], calls: [], skipped: [], unparsed: [] });
    assert.deepEqual(o.ci_tests.runs, [{ file: W, cmd: "pytest" }]);
  });
});

test("8.10.36 P6 (#199, review): with no declaration, a CI file git cannot read is a skipped row, never an error", () => {
  repo({ [W]: "jobs:\n  t:\n    steps:\n      - run: pytest\n", ".github/workflows/b.yml": "jobs:\n  t:\n    steps:\n      - run: npm test\n" }, (wt) => {
    const oid = sh(wt, "git", "rev-parse", "refs/remotes/origin/master:" + W).trim();
    rmSync(join(wt, ".git", "objects", oid.slice(0, 2), oid.slice(2)));
    const o = read(wt);
    assert.equal(o.error, null);
    assert.equal(o.decl, null);
    assert.deepEqual(o.ci_tests, { files: [".github/workflows/b.yml"], runs: [{ file: ".github/workflows/b.yml", cmd: "npm test" }], calls: [], skipped: [{ file: W, why: "git cannot read" }], truncated: false });
  });
});

test("8.10.36 P7 (#199, review): with a declaration, a CI file git cannot read is still the #196 error", () => {
  const decl = JSON.stringify({ version: 1, engine: "mariadb", major: "11.4", env: "YADGAR_TEST_DSN" });
  repo({ ".fleet-test-db.json": decl, [W]: "jobs:\n  t:\n    steps:\n      - run: pytest\n" }, (wt) => {
    const oid = sh(wt, "git", "rev-parse", "refs/remotes/origin/master:" + W).trim();
    rmSync(join(wt, ".git", "objects", oid.slice(0, 2), oid.slice(2)));
    const o = read(wt);
    assert.equal(o.decl, null);
    assert.equal(o.error, "git cannot read " + W + " at origin/master");
  });
});

// ---------------------------------------------------------------- E: the engine

const DEFAULT = { ...ARGS, confirm: "default" };
const AUTO = { ...ARGS, confirm: "auto" };
const U = { ...ARGS, unattended: true };
const CT = (runs, over = {}) => Object.assign({ files: [W], runs, calls: [], skipped: [], truncated: false }, over);
function gated(ci, over = {}) {
  const s = happy(over);
  Object.assign(s, {
    "hasher:pre-intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge": {
      status: "ok",
      reason: "matches the task",
      verdict: "approve",
      deviations: [],
      coverage: { covered: true, missing: [] },
      classification: { change_kind: "approve", new_behaviour: "approve", quote: "the parser drops NBSP (a regression)" },
    },
    "hasher:fp-post:intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "infra:precommit-ids": { status: "ok", reason: "read", present: true, ids: ["prettier", "check-json"], parser: "yaml" },
  });
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { change_kind: "bug_fix", new_behaviour: false, est_diff_lines: 80 });
  const td = (prompt) => ({ decl: null, error: null, args: [inputsOf(prompt).main_worktree, inputsOf(prompt).default_branch], ci_db: null, ci_tests: ci });
  const bs = s["infra:branch-scan"];
  const vp = s["infra:verify-plan"];
  s["infra:branch-scan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(bs)), { test_db: td(prompt) });
  s["infra:verify-plan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(vp)), { test_db: td(prompt) });
  return s;
}
const NOT_RUN = CT([{ file: W, cmd: "go test ./..." }]);
const asked = (out) => {
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.result.ask_reason, "open_decisions");
  assert.match(out.result.ci_test_advisory, /CI never runs the plan's test_cmd runner pytest/);
  assert.match(out.result.ci_test_advisory, /\.github\/workflows\/ci\.yml/);
  assert.match(out.result.confirm_reason, /CI never runs the plan's test_cmd runner pytest/);
  assert.ok(!out.labels.includes("role:fleet-intent-judge"), "the auto gates never ran");
  assert.ok(!out.labels.some((l) => /^role:fleet-test-writer/.test(l)), "nothing was built");
};

test("8.10.36 E1 (#199): a test_cmd runner that a CI run step starts goes on (default auto-builds), with a match line", async () => {
  for (const cmd of ["pytest -q", "uv run pytest tests", "poetry run python -m pytest -x"]) {
    const out = await runOne(gated(CT([{ file: W, cmd: "cargo test" }, { file: W, cmd }])), DEFAULT);
    noUnscripted(out);
    assert.equal(out.result.status, "ok", cmd + " " + out.result.reason);
    assert.ok(!("ci_test_advisory" in out.result));
    assert.ok(out.logs.some((l) => /test_cmd vs CI: pytest runs in \.github\/workflows\/ci\.yml/.test(l)), out.logs.join("\n"));
  }
});

test("8.10.36 E2 (#199): a test_cmd runner no CI file runs asks under default, auto and unattended; never auto-decided", async () => {
  asked(await runOne(gated(NOT_RUN), DEFAULT));
  asked(await runOne(gated(NOT_RUN), AUTO));
  const u = await runOne(gated(NOT_RUN), { ...U, confirm: "default" });
  asked(u);
  assert.ok(!(u.result.auto_decisions || []).some((d) => /test_cmd/.test(d.reason)), JSON.stringify(u.result.auto_decisions));
  // a CI file set with no test step at all is a clean read too
  asked(await runOne(gated(CT([])), DEFAULT));
});

test("8.10.36 E3 (#199): ask mode still asks and shows the advisory in confirm_reason", async () => {
  const out = await runOne(gated(NOT_RUN), ARGS);
  assert.equal(out.result.status, "awaiting_confirmation");
  assert.match(out.result.ci_test_advisory, /CI never runs the plan's test_cmd runner pytest/);
  assert.match(out.result.confirm_reason, /CI never runs the plan's test_cmd runner pytest/);
});

for (const [name, ci, re] of [
  ["no CI files", CT([], { files: [] }), /no CI files at origin\//],
  ["a reusable workflow call", CT([], { calls: [{ file: W, uses: "org/a/.github/workflows/t.yml@v1" }] }), /calls org\/a\/\.github\/workflows\/t\.yml@v1 \(not read\)/],
  ["a skipped file", CT([], { skipped: [{ file: ".github/workflows/big.yml", why: "larger than 262144 bytes" }] }), /big\.yml skipped/],
  ["a cut list", CT([{ file: W, cmd: "npm test" }], { truncated: true }), /more than 64/],
  // review: make test and npm test run a target or script the check does not follow
  ["a make test step", CT([{ file: W, cmd: "make test" }]), /\.github\/workflows\/ci\.yml runs make test \(not followed\)/],
  ["an npm test step", CT([{ file: W, cmd: "npm run test:unit" }]), /runs npm run test:unit \(not followed\)/],
])
  test("8.10.36 E4 (#199): " + name + " is unknown: a stated gate line, no ask", async () => {
    const out = await runOne(gated(ci), DEFAULT);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.ok(!("ci_test_advisory" in out.result));
    const l = out.logs.filter((x) => /test_cmd vs CI: unknown \(/.test(x) && /advisory/.test(x));
    assert.ok(l.some((x) => re.test(x)), out.logs.join("\n"));
  });

test("8.10.36 E5 (#199): a relay with no usable ci_tests halts (failed); the program always prints one", async () => {
  for (const bad of [null, "x", { files: [], runs: "x", calls: [], skipped: [], truncated: false }, { files: [], runs: [], calls: [], skipped: [], truncated: "no" }]) {
    const out = await runOne(gated(bad), DEFAULT);
    assert.equal(out.result.status, "failed", JSON.stringify(bad));
    assert.match(out.result.reason, /ci_tests/);
  }
});

test("8.10.36 E6 (#199): build mode with confirm auto re-reads CI at verify-plan and asks before the gates", async () => {
  const s = gated(CT([{ file: W, cmd: "pytest" }]));
  const vp = s["infra:verify-plan"];
  s["infra:verify-plan"] = (prompt) => Object.assign(vp(prompt), { test_db: Object.assign(vp(prompt).test_db, { ci_tests: NOT_RUN }) });
  const out = await run(s, ARGS, { confirm: "auto" });
  assert.equal(out.planResult.status, "awaiting_confirmation");
  assert.ok(!("ci_test_advisory" in out.planResult));
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.equal(out.result.ask_reason, "open_decisions");
  assert.match(out.result.ci_test_advisory, /CI never runs the plan's test_cmd runner pytest/);
  assert.ok(!out.build.labels.some((l) => /intent|^role:fleet-test-writer/.test(l) && !/^infra:role-relay:/.test(l)), out.build.labels.join(", "));
});

// the v630 plan_wrong re-plan fixture (as in v81021)
const PC2 = "0123456789ab";
const PLAN_WRONG = { status: "ok", reason: "plan wrong", verdict: "plan_wrong", routed_findings: [{ target: "plan", criterion: "AC2", finding: "x \u2014 Proposed plan change: split AC2" }] };
function planWrong(s) {
  return Object.assign(s, {
    "role:fleet-code-judge:r1": [PLAN_WRONG, s["role:fleet-code-judge:r1"]],
    "infra:replan-worktree": [{ status: "ok", reason: "ok", head: PC }, { status: "ok", reason: "ok", head: PC2 }],
    "role:scope-and-plan:replan": Object.assign({}, s["role:scope-and-plan"], { tldr: "re-planned" }),
    "role:plan-audit:replan": { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] },
    "infra:stage-plan:replan": { status: "ok", reason: "staged", plan_sha256: PSHA },
    "infra:commit-plan:replan": [commitStub(s.__store, PC2, PSHA), commitStub(s.__store, "0123456789cd", PSHA)],
    "infra:replan-reset": (p) => ({ status: "ok", reason: "reset", head: PB, superseded_head: inputsOf(p).expected_head }),
    "hasher:pre-intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "hasher:fp-post:intent:replan": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:replan": s["role:fleet-intent-judge"],
  });
}

test("8.10.36 E7 (#199): an unattended plan_wrong re-plan asks when the CI read at verify-plan never runs the runner", async () => {
  const s = planWrong(gated(CT([{ file: W, cmd: "pytest" }])));
  const vp = s["infra:verify-plan"];
  s["infra:verify-plan"] = (prompt) => Object.assign(vp(prompt), { test_db: Object.assign(vp(prompt).test_db, { ci_tests: NOT_RUN }) });
  const out = await runOne(s, U);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const d = (out.result.auto_decisions || []).map((x) => x.gate + ": " + x.decision + " (" + x.reason + ")");
  assert.ok(d.some((x) => /^plan_wrong: ask \(code-judge re-plan 1: the CI test_cmd advisory/.test(x)), d.join("\n"));
  assert.ok(!out.labels.includes("role:fleet-intent-judge:replan"));
  assert.match(out.result.ci_test_advisory, /CI never runs the plan's test_cmd runner pytest/);
  // CI that runs the runner: the re-plan builds, as before
  const ok = await runOne(planWrong(gated(CT([{ file: W, cmd: "pytest" }]))), U);
  assert.equal(ok.result.status, "ok", ok.result.reason);
});

// ---------------------------------------------------------------- review of #194 (FIX-FIRST)

test("8.10.36 P8 (review of #194): a run value whose command word is a variable, a quoted sh -c test command, tox and nox are kept", () => {
  const gh =
    "jobs:\n  t:\n    steps:\n      - run: ${{ matrix.cmd }}\n      - run: CI=1 $TEST_CMD --fast\n" +
    "      - run: bash -c \"pytest -q\"\n      - run: sh -c 'cd x && npm test'\n      - run: echo $HOME\n      - run: tox -e py\n      - run: nox -s unit\n";
  repo({ [W]: gh }, (wt) => {
    assert.deepEqual(read(wt).ci_tests.runs.map((x) => x.cmd), ["${{ matrix.cmd }}", "CI=1 $TEST_CMD --fast", 'bash -c "pytest -q"', "npm test'", "tox -e py", "nox -s unit"]);
  });
});

// ciTestAdvice in isolation (its runner table and log helpers come from the source)
const fnSrc = (name) => {
  const i = SOURCE.indexOf("\nfunction " + name + "(");
  assert.ok(i >= 0, name);
  return SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 3);
};
const LOGS = [];
const ADVICE = Function(
  "gate",
  "PATHS_TOKEN",
  fnSrc("logPath") + "const capPath = (p) => logPath(p).slice(0, 200);\n" + fnSrc("testRunnerPrefix") + fnSrc("ciTestAdvice") + "return ciTestAdvice;",
)((l) => LOGS.push(l), "<paths>");
const advise = (runs, command, over = {}) => {
  LOGS.length = 0;
  return { adv: ADVICE(CT(runs, over), { command }, "master"), logs: LOGS.slice() };
};
const seg = (cmd) => ({ file: W, cmd });

for (const cmd of ["pnpm run test", "yarn test:unit", "hatch test", "just test", "tox -e py", "nox -s test", "gotestsum ./...", "cargo nextest run", "bash scripts/test.sh", "./node_modules/.bin/jest", "${{ matrix.cmd }}", "CI=1 $TEST_CMD", 'bash -c "pytest -q"', "sh -c 'pytest"])
  test("8.10.36 R2 (review of #194): a test segment whose runner is not read (" + cmd + ") is unknown, never an ask", () => {
    const { adv, logs } = advise([seg("go test ./..."), seg(cmd)], "pytest <paths>");
    assert.equal(adv, null);
    assert.ok(logs.some((l) => /test_cmd vs CI: unknown \(/.test(l) && l.includes("(runner not read)")), logs.join("\n"));
  });

test("8.10.36 R2 (review of #194): every test segment of a known other kind still asks; make and npm stay unknown", () => {
  assert.match(advise([seg("go test ./..."), seg("cargo test")], "pytest <paths>").adv, /CI never runs the plan's test_cmd runner pytest/);
  assert.equal(advise([seg("make test")], "pytest <paths>").adv, null);
  assert.equal(advise([seg("npm test")], "pytest <paths>").adv, null);
});

test("8.10.36 R2 (review of #194): the npm and jest kinds are related: either one in CI matches the other", () => {
  for (const [ci, tc] of [["npx jest", "npm test"], ["npm test", "npx jest <paths>"], ["npm run test:unit", "npx vitest <paths>"]]) {
    const { adv, logs } = advise([seg(ci)], tc);
    assert.equal(adv, null, ci + " / " + tc);
    assert.ok(logs.some((l) => /test_cmd vs CI: \S+ runs in/.test(l)), logs.join("\n"));
  }
});

test("8.10.36 R1 (review of #194): CI file names, commands and calls reach no log line or advisory with a control character", () => {
  const CTL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;
  const evil = ".github/workflows/a\nforged line\u2028.yml";
  const a = advise([{ file: evil, cmd: "cargo test --x\x1b[2J" }], "pytest <paths>", { files: [evil] });
  assert.ok(a.adv && !CTL.test(a.adv), JSON.stringify(a.adv));
  const u = advise([{ file: evil, cmd: "tox\x1b -e py" }, { file: evil, cmd: "make\x1b test" }], "pytest <paths>", { files: [evil], calls: [{ file: evil, uses: "o/r/.github/workflows/x.yml@\x1bv" }], skipped: [{ file: evil, why: "not\nUTF-8" }] });
  const m = advise([{ file: evil, cmd: "pytest\u2028-q" }, { file: evil, cmd: "pytest -q\x07" }], "pytest <paths>", { files: [evil] });
  for (const l of a.logs.concat(u.logs, m.logs)) assert.ok(!CTL.test(l), JSON.stringify(l));
});

test("8.10.36 R1 (review of #194): the #196 ci_db lines carry no control character either", async () => {
  const evil = ".github/workflows/a\nforged\x1b.yml";
  const td = (prompt, ci) => ({ decl: { version: 1, engine: "mariadb", major: "11.4", env: "YADGAR_TEST_DSN" }, error: null, args: [inputsOf(prompt).main_worktree, inputsOf(prompt).default_branch], ci_db: ci, ci_tests: CT([], { files: [] }) });
  const CTL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;
  const unk = { files: [evil], images: [{ file: evil, image: "mariadb:\x1blatest", engine: "mariadb", major: null }], calls: [{ file: evil, uses: "o/r/.github/workflows/x.yml@\nv" }], skipped: [{ file: evil, why: "not\x1b UTF-8" }], unparsed: [evil] };
  const bad = { files: [evil], images: [{ file: evil, image: "mariadb:11.8\x1b", engine: "mariadb", major: "11.8" }], calls: [], skipped: [], unparsed: [] };
  for (const ci of [unk, bad]) {
    const s = happy();
    const bs = s["infra:branch-scan"];
    s["infra:branch-scan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(bs)), { test_db: td(prompt, ci) });
    const out = await runOne(s, ARGS);
    for (const l of out.logs) assert.ok(!CTL.test(l), JSON.stringify(l));
    assert.ok(!CTL.test(String(out.result.reason || "")), JSON.stringify(out.result.reason));
  }
});
