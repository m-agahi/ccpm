// max 9.0.12 (yaadgaar #230) AC2: a CI test step that calls a script or runner by path makes the CI test
// check unknown (no ask, no ci_test_advisory), end to end: program output -> ciTestAdvice -> engine run.
// dont_care: the exact gate wording outside the quoted fragments; the order of the unknown reasons.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { ARGS, happy, runOne, inputsOf, SCRIPTS_SRC, SOURCE, PB, scratchRepo, sh, spawnSync } from "./harness.mjs";

const READER = join(SCRIPTS_SRC, "test_db_decl.py");

function repo(files, fn) {
  const wt = scratchRepo("fleet-9012-ci-");
  try {
    writeFileSync(join(wt, "a.txt"), "a\n");
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(wt, p)), { recursive: true });
      writeFileSync(join(wt, p), c);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    sh(wt, "git", "update-ref", "refs/remotes/origin/master", "HEAD");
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
const H = "jobs:\n  t:\n    steps:\n";
// the program's ci_tests for a workflow made of the given steps
const programCi = (steps) => repo({ [W]: H + steps }, (wt) => read(wt).ci_tests);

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
const advise = (ci, command) => {
  LOGS.length = 0;
  return { adv: ADVICE(ci, { command }, "master"), logs: LOGS.slice() };
};

// copied unchanged from v81036_ci_test_cmd.test.mjs (CT and gated)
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

const DEFAULT = { ...ARGS, confirm: "default" };
const UNKNOWN = /test_cmd vs CI: unknown \(/;

test("9.0.12 AC2: a CI step ./ci/test.sh is unknown with 'runner not read', no ask", () => {
  // AC2: ./ci/test.sh alone, test_cmd pytest <paths>
  const { adv, logs } = advise(programCi("      - run: ./ci/test.sh\n"), "pytest <paths>");
  assert.equal(adv, null);
  const l = logs.filter((x) => x.startsWith("test_cmd vs CI: unknown ("));
  assert.equal(l.length, 1, logs.join("\n"));
  assert.ok(l[0].includes(".github/workflows/ci.yml runs ./ci/test.sh (runner not read)"), l[0]);
});

test("9.0.12 AC2: triangulation: another script path and another test_cmd are unknown too", () => {
  // AC2: bin/run-tests with test_cmd cargo test is unknown, not an ask
  const { adv, logs } = advise(programCi("      - run: bin/run-tests\n"), "cargo test <paths>");
  assert.equal(adv, null);
  assert.ok(logs.some((x) => x.startsWith("test_cmd vs CI: unknown (") && x.includes("runs bin/run-tests (runner not read)")), logs.join("\n"));
});

test("9.0.12 AC2: go test plus ./ci/lint.sh is unknown, not 'CI never runs pytest'", () => {
  // AC2: a known other-kind step beside a path call
  const { adv, logs } = advise(programCi("      - run: go test ./...\n      - run: ./ci/lint.sh\n"), "pytest <paths>");
  assert.equal(adv, null);
  assert.ok(logs.some((x) => UNKNOWN.test(x) && x.includes("runs ./ci/lint.sh (runner not read)")), logs.join("\n"));
});

test("9.0.12 AC2: ./node_modules/.bin/jest --ci with test_cmd npx jest is unknown, not a match", () => {
  // AC2: path jest is not read as a runner kind
  const { adv, logs } = advise(programCi("      - run: ./node_modules/.bin/jest --ci\n"), "npx jest <paths>");
  assert.equal(adv, null);
  assert.ok(logs.some((x) => x.startsWith("test_cmd vs CI: unknown (")), logs.join("\n"));
  assert.ok(!logs.some((x) => /test_cmd vs CI: \S+ runs in/.test(x)), logs.join("\n"));
});

test("9.0.12 AC2: engine run: a path-only CI test step goes on with an unknown gate line and no ci_test_advisory", async () => {
  // AC2: runOne(gated(ci), default) with ci from ./ci/test.sh
  const out = await runOne(gated(programCi("      - run: ./ci/test.sh\n")), DEFAULT);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!("ci_test_advisory" in out.result));
  assert.ok(out.logs.some((l) => UNKNOWN.test(l)), out.logs.join("\n"));
});

test("9.0.12 AC2: triangulation: engine run with a different path step is unknown, no ask", async () => {
  // AC2: bin/run-tests through the engine
  const out = await runOne(gated(programCi("      - run: bin/run-tests\n")), DEFAULT);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!("ci_test_advisory" in out.result));
  assert.ok(out.logs.some((l) => UNKNOWN.test(l)), out.logs.join("\n"));
});
