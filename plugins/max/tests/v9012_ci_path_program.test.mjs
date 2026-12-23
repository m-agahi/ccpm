// max 9.0.12 (yaadgar #230) AC1: test_db_decl.py keeps in ci_tests.runs a CI segment that starts a command
// by path (command word holds a "/", after env and NAME=value words, quotes stripped; no < > ( ) in it, no
// leading "-"), outside a continuation line, a quote, an open parenthesis, a heredoc body and a case statement.
// dont_care: key order, digest/program fields, accepted over-inclusion classes A to G of the plan, I/O failures.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, scratchRepo, sh, spawnSync } from "./harness.mjs";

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
const GL = ".gitlab-ci.yml";
const H = "jobs:\n  t:\n    steps:\n";
const gh = (steps) => ({ [W]: H + steps });
const runsOf = (file, cmds) => cmds.map((cmd) => ({ file, cmd }));

// [id, files, expected file, expected cmds]
const CASES = [
  // AC1: main ./ci/test.sh
  ["main ./ci/test.sh", gh("      - run: ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: triangulation, another script
  ["tri ./scripts/verify.sh", gh("      - run: ./scripts/verify.sh\n"), W, ["./scripts/verify.sh"]],
  // AC1: node_modules runner
  ["main jest by path", gh("      - run: ./node_modules/.bin/jest --ci\n"), W, ["./node_modules/.bin/jest --ci"]],
  // AC1: relative path with no dot
  ["main bin/run-tests", gh("      - run: bin/run-tests\n"), W, ["bin/run-tests"]],
  ["tri tools/check", gh("      - run: tools/check -v\n"), W, ["tools/check -v"]],
  // AC1: absolute path
  ["main absolute", gh("      - run: /usr/local/bin/run-tests\n"), W, ["/usr/local/bin/run-tests"]],
  // AC1: env and NAME=value words before the command word
  ["main env words", gh("      - run: CI=1 env ./ci/test.sh unit\n"), W, ["CI=1 env ./ci/test.sh unit"]],
  ["tri env words", gh("      - run: FOO=bar env BAZ=1 bin/go all\n"), W, ["FOO=bar env BAZ=1 bin/go all"]],
  // AC1: quoted value
  ["main quoted value", gh('      - run: "./ci/test.sh --fast"\n'), W, ["./ci/test.sh --fast"]],
  // AC1: block step, second line is the command
  ["main block", gh("      - run: |\n          npm ci\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  ["tri block", gh("      - run: |\n          make deps\n          bin/other arg\n"), W, ["bin/other arg"]],
  // AC1: after &&
  ["main &&", gh("      - run: npm ci && ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  ["tri ;", gh("      - run: npm ci ; ./ci/other.sh x\n"), W, ["./ci/other.sh x"]],
  // AC1: GitLab list item
  ["main gitlab", { [GL]: "test:\n  script:\n    - ./ci/test.sh\n" }, GL, ["./ci/test.sh"]],
  ["tri gitlab", { [GL]: "test:\n  script:\n    - bin/verify now\n" }, GL, ["bin/verify now"]],
  // AC1: GitLab literal item block does not fold
  ["main gitlab literal", { [GL]: "test:\n  script:\n    - |\n      npm ci\n      ./ci/test.sh\n" }, GL, ["./ci/test.sh"]],
  // AC1: file order with a test-word segment
  ["main order", gh("      - run: ./ci/test.sh\n      - run: pytest -q\n"), W, ["./ci/test.sh", "pytest -q"]],
  // AC1: boundary continuation ends
  ["bnd backslash continuation ends", gh("      - run: |\n          npm ci \\\n            --silent\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary segment after a continuation
  ["bnd segment after continuation", gh("      - run: |\n          npm ci \\\n            && ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary folded paragraph ends at a blank line
  ["bnd folded paragraph ends", gh("      - run: >\n          npm ci\n\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary quote closed
  ["bnd quote closed", gh('      - run: echo "a; b" ; ./ci/test.sh\n'), W, ["./ci/test.sh"]],
  // AC1: boundary heredoc ends
  ["bnd heredoc ends", gh("      - run: |\n          cat > cfg <<EOF\n          /etc/app/conf.d\n          EOF\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary heredoc <<-
  ["bnd heredoc dash", gh("      - run: |\n          cat <<-END\n          p/q\n          END\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary here-string is no heredoc
  ["bnd here-string", gh('      - run: grep x <<< "a" && ./ci/test.sh\n'), W, ["./ci/test.sh"]],
  // AC1: boundary case ends
  ["bnd case ends", gh('      - run: |\n          case "$REF" in\n          refs/heads/main) echo main ;;\n          esac\n          ./ci/test.sh\n'), W, ["./ci/test.sh"]],
  // AC1: boundary multi-line quote ends
  ["bnd multi-line quote ends", gh('      - run: |\n          python -c "\n          a/b\n          "\n          ./ci/test.sh\n'), W, ["./ci/test.sh"]],
  // AC1: boundary parenthesis closes (array)
  ["bnd array closes", gh("      - run: |\n          ARR=(\n          a/b\n          )\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary parenthesis closes (substitution)
  ["bnd substitution closes", gh("      - run: |\n          X=$(git rev-parse HEAD)\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary state resets per GitLab item
  ["bnd gitlab item resets quote", { [GL]: "test:\n  script:\n    - echo \"it's\n    - ./ci/test.sh\n" }, GL, ["./ci/test.sh"]],
  // AC1: boundary a backslash does not escape inside single quotes
  ["bnd backslash in single quotes", gh("      - run: |\n          echo 'a\\' ; ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: boundary an escaped double quote does not close the string
  ["bnd escaped double quote", gh('      - run: echo "a\\"; b" ; ./ci/test.sh\n'), W, ["./ci/test.sh"]],
  // AC1: boundary here-string with no space starts no heredoc
  ["bnd here-string no space", gh("      - run: |\n          grep x <<<word\n          ./ci/test.sh\n"), W, ["./ci/test.sh"]],
  // AC1: limit of 300 characters
  ["bnd 300 char cut", gh("      - run: ./" + "a".repeat(400) + "\n"), W, ["./" + "a".repeat(298)]],
];

for (const [id, files, file, cmds] of CASES) {
  test(`9.0.12 AC1 ${id}`, () => {
    repo(files, (wt) => {
      const ct = read(wt).ci_tests;
      assert.deepEqual(ct, { files: [file], runs: runsOf(file, cmds), calls: [], skipped: [], truncated: false });
    });
  });
}

// AC1: boundary many, 64-row cap with truncated
test("9.0.12 AC1 bnd 70 steps cap at 64 rows and truncated", () => {
  let steps = "";
  for (let i = 0; i < 70; i++) steps += `      - run: ./ci/t${i}.sh\n`;
  repo(gh(steps), (wt) => {
    const ct = read(wt).ci_tests;
    assert.equal(ct.runs.length, 64);
    assert.deepEqual(ct.runs[0], { file: W, cmd: "./ci/t0.sh" });
    assert.deepEqual(ct.runs[63], { file: W, cmd: "./ci/t63.sh" });
    assert.equal(ct.truncated, true);
  });
});
