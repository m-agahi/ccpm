// max 9.0.12 (yaadgaar #230), AC3 guard: the path-call rule must not widen what ci_tests keeps.
// - a pytest step stays a clean pytest match;
// - a clean read with only other known runners still asks;
// - a segment whose command word is not a path (path arguments, env-only words, redirect fragments,
//   an option word) stays out of ci_tests;
// - continuation lines (after a backslash line, in a folded > block, under a GitLab plain item) stay out;
// - pieces that are not commands (fragment of a quoted argument, heredoc body, case pattern, multi-line
//   quoted string or array literal, a word with a parenthesis) stay out;
// - a test word in such a piece is kept as today.
// dont_care: the accepted over-inclusion classes A to G (not refused, not pinned); P1 to P8 of v81036.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, SOURCE, scratchRepo, sh, spawnSync } from "./harness.mjs";

const READER = join(SCRIPTS_SRC, "test_db_decl.py");
const W = ".github/workflows/ci.yml";
const H = "jobs:\n  t:\n    steps:\n";

function ciTests(files) {
  const wt = scratchRepo("fleet-9012-guard-");
  try {
    writeFileSync(join(wt, "a.txt"), "a\n");
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(wt, p)), { recursive: true });
      writeFileSync(join(wt, p), c);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    sh(wt, "git", "update-ref", "refs/remotes/origin/master", "HEAD");
    const r = spawnSync("python3", ["-I", READER, wt, "master"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.equal(o.error, null);
    return o.ci_tests;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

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
const ASK = /CI never runs the plan's test_cmd runner pytest/;

// a workflow `body` (the steps text) is read, then judged against a pytest test_cmd
const wf = (body) => ciTests({ [W]: H + body });

test("9.0.12 AC3 main: a pytest step stays a clean pytest match", () => {
  // AC3: W with the one step `- run: pytest -q`
  const ci = wf("      - run: pytest -q\n");
  assert.deepEqual(ci.runs, [{ file: W, cmd: "pytest -q" }]);
  const { adv, logs } = advise(ci, "pytest <paths>");
  assert.equal(adv, null);
  assert.ok(logs.some((l) => /test_cmd vs CI: pytest runs in \.github\/workflows\/ci\.yml/.test(l)), logs.join("\n"));
  // AC3 triangulation: another pytest form is a clean match too
  const ci2 = wf("      - run: python -m pytest tests -x\n");
  assert.deepEqual(ci2.runs, [{ file: W, cmd: "python -m pytest tests -x" }]);
  assert.equal(advise(ci2, "pytest <paths>").adv, null);
});

test("9.0.12 AC3 main: a clean read with only other known runners still asks; a path argument is not a path call", () => {
  // AC3: `ruff check ./src` is dropped, `go test ./...` is kept, the result asks
  const ci = wf("      - run: ruff check ./src\n      - run: go test ./...\n");
  assert.deepEqual(ci.runs, [{ file: W, cmd: "go test ./..." }]);
  assert.match(advise(ci, "pytest <paths>").adv, ASK);
  // AC3 triangulation: another runner kind and another path-argument command
  const ci2 = wf("      - run: eslint ./lib\n      - run: cargo test\n");
  assert.deepEqual(ci2.runs, [{ file: W, cmd: "cargo test" }]);
  assert.match(advise(ci2, "pytest <paths>").adv, ASK);
});

test("9.0.12 AC3 refusal: a command word that is not a path stays out of ci_tests", () => {
  // AC3: path arguments, redirect fragments, env-only words, an option word
  const ci = wf(
    "      - run: ruff check .\n" +
      "      - run: make lint &>/dev/null\n" +
      "      - run: cd ./frontend\n" +
      "      - run: FOO=a/b\n" +
      "      - run: echo done > out/log.txt\n" +
      "      - run: uv sync\n" +
      "      - run: --output-file=out/r.txt\n",
  );
  assert.deepEqual(ci.runs, []);
  // AC3 triangulation: other commands of the same classes
  const ci2 = wf("      - run: ls ./dist\n      - run: BAR=x/y/z\n      - run: echo hi 2>/tmp/err\n      - run: -x/y\n");
  assert.deepEqual(ci2.runs, []);
});

test("9.0.12 AC3 refusal: a backslash continuation line is no command and the read still asks", () => {
  // AC3: `ruff check \` / `src/pkg \` / `--output-file=out/r.txt`
  const ci = wf("      - run: |\n          ruff check \\\n            src/pkg \\\n            --output-file=out/r.txt\n      - run: go vet ./...\n");
  assert.deepEqual(ci.runs, []);
  assert.match(advise(ci, "pytest <paths>").adv, ASK);
  // AC3 triangulation: another continued command
  const ci2 = wf("      - run: |\n          black \\\n            lib/x \\\n            tests/y\n      - run: go vet ./...\n");
  assert.deepEqual(ci2.runs, []);
  assert.match(advise(ci2, "pytest <paths>").adv, ASK);
});

test("9.0.12 AC3 refusal: a folded block continuation is no command and the read still asks", () => {
  // AC3: `run: >` with `ruff check` / `src/pkg`
  const ci = wf("      - run: >\n          ruff check\n          src/pkg\n      - run: go vet ./...\n");
  assert.deepEqual(ci.runs, []);
  assert.match(advise(ci, "pytest <paths>").adv, ASK);
  // AC3 triangulation
  const ci2 = wf("      - run: >\n          black\n          lib/x\n          tests/y\n      - run: go vet ./...\n");
  assert.deepEqual(ci2.runs, []);
  assert.match(advise(ci2, "pytest <paths>").adv, ASK);
});

test("9.0.12 AC3 refusal: a GitLab plain item continuation is no command and the read still asks", () => {
  // AC3: `- ruff check` then the more-indented `src/pkg`
  const ci = ciTests({ ".gitlab-ci.yml": "test:\n  script:\n    - ruff check\n      src/pkg\n" });
  assert.deepEqual(ci.runs, []);
  assert.match(advise(ci, "pytest <paths>").adv, ASK);
  // AC3 triangulation
  const ci2 = ciTests({ ".gitlab-ci.yml": "test:\n  script:\n    - black\n      lib/x\n      tests/y\n" });
  assert.deepEqual(ci2.runs, []);
  assert.match(advise(ci2, "pytest <paths>").adv, ASK);
});

test("9.0.12 AC3 refusal: a GitLab item whose value is '>' folds, its lines are no command and the read still asks", () => {
  // AC3: `- >` then the more-indented `ruff check` and `src/pkg`
  const ci = ciTests({ ".gitlab-ci.yml": "test:\n  script:\n    - >\n      ruff check\n      src/pkg\n" });
  assert.deepEqual(ci.runs, []);
  assert.match(advise(ci, "pytest <paths>").adv, ASK);
  // AC3 triangulation
  const ci2 = ciTests({ ".gitlab-ci.yml": "test:\n  script:\n    - >\n      black\n      lib/x\n      tests/y\n" });
  assert.deepEqual(ci2.runs, []);
  assert.match(advise(ci2, "pytest <paths>").adv, ASK);
});

const NONCMD = {
  a: "      - run: sed -i 's|/usr/local|/opt|g' conf.ini\n",
  b: "      - run: git diff --name-only | grep -E '^(src/|lib/)'\n",
  c: "      - run: curl -fsSL \"https://x.io/a?x=1&cb=y\" ; echo \"a; b/c done\"\n",
  d: "      - run: |\n          cat > cfg <<EOF\n          /etc/app/conf.d\n          EOF\n          ruff check .\n",
  e: "      - run: |\n          case \"$REF\" in\n          refs/heads/main) echo main ;;\n          esac\n",
  f: "      - run: |\n          python -c \"\n          a/b\n          \"\n",
  g: "      - run: |\n          case \"$REF\" in\n          refs/heads/a|refs/tags/b) echo x ;;\n          esac\n",
  h: "      - run: |\n          cat <<'EOF' > a\n          x/y\n          EOF\n",
  i: "      - run: |\n          ARR=(\n          a/b\n          )\n",
  j: "      - run: (./ci/test.sh)\n",
  k: "      - run: 'echo \"a; ./b\"'\n",
};
for (const [id, body] of Object.entries(NONCMD))
  test("9.0.12 AC3 refusal (" + id + "): a piece that is not a command stays out and the read still asks", () => {
    // AC3: the plan's example (a) to (k), then a go vet step
    const ci = wf(body + "      - run: go vet ./...\n");
    assert.deepEqual(ci.runs, []);
    assert.match(advise(ci, "pytest <paths>").adv, ASK);
  });

test("9.0.12 AC3 refusal: triangulation of the non-command pieces", () => {
  // AC3: a quoted fragment after `;`, a heredoc body, a case pattern, a multi-line quoted string, an array literal
  const cases = [
    "      - run: awk 'BEGIN{x=1} ; /a|b/{print}' f.txt\n",
    "      - run: |\n          cat > out.txt <<DONE\n          lib/p/q\n          DONE\n",
    "      - run: |\n          case \"$X\" in\n          dev/x) echo d ;;\n          esac\n",
    "      - run: |\n          node -e \"\n          lib/z\n          \"\n",
    "      - run: |\n          LIST=(\n          p/q\n          r/s\n          )\n",
    "      - run: (bin/run-it)\n",
  ];
  for (const body of cases) {
    const ci = wf(body + "      - run: go vet ./...\n");
    assert.deepEqual(ci.runs, [], body);
    assert.match(advise(ci, "pytest <paths>").adv, ASK, body);
  }
});

test("9.0.12 AC3 main: a test word in a non-command piece is kept as today", () => {
  // AC3: a heredoc body line `pytest -q`
  const ci = wf("      - run: |\n          cat <<EOF\n          pytest -q\n          EOF\n");
  assert.deepEqual(ci.runs, [{ file: W, cmd: "pytest -q" }]);
  // AC3: a case arm `a) pytest -q ;;` keeps the pattern text in the segment
  const ci2 = wf("      - run: |\n          case \"$X\" in\n          a) pytest -q ;;\n          esac\n");
  assert.deepEqual(ci2.runs, [{ file: W, cmd: "a) pytest -q" }]);
  // AC3 triangulation: another test word in a heredoc body
  const ci3 = wf("      - run: |\n          cat <<EOF\n          npm test\n          EOF\n");
  assert.deepEqual(ci3.runs, [{ file: W, cmd: "npm test" }]);
});
