// ccpmcwf 8.10.6 (yaadgaar #182): a pytest config or conftest.py outside the worktree is never read by the gates.
//
// Fleet worktrees live at <repo>/.claude/worktrees/<name>. With no runner config in the worktree, pytest's config walk
// goes on past the worktree root (repro E: python_files = nothing_*.py in <repo>/.claude/worktrees/pytest.ini, 0
// collected), and the in-worktree runs saw another rootdir than the sandboxed held-out run.
// - R1 (option a): the hasher prints rc_none: pytest uses no runner config from the repo root, any frozen test's dir or
//   their common ancestor (none in the worktree, none outside), and finds no setup.py or pyproject.toml below the root
//   on the way up. Then pytest's own choice is exactly `-c /dev/null --rootdir=. --confcutdir=.` from the tree root.
// - R2: from each freeze (and a resume's frozen maps) on, a pytest test_cmd with rc_none gets that pin in
//   PYTEST_ADDOPTS of every test env: the coder, the code judge, the held-out runner and the gates (coverage,
//   mutation) alike. Before the freeze, with no rc_none, or for another runner: no pin (no change). The hook env never
//   gets PYTEST_ADDOPTS (5.0.4, ruling D1).
// - R3: the pin, run by pytest (when installed): the outside pytest.ini and conftest.py are not read; the rootdir is
//   the tree root; all three flags are needed (without --confcutdir the outside conftest.py loads).
// - R4 (option c): a planned test_cmd with pytest -c, --rootdir, -o or -p <plugin> is already refused by the
//   deny-by-default test_cmd args (testArgsProblem); pinned here.
//
// dont_care: the gate log wording after "pytest pinned".

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { SOURCE, ARGS, HASHES, FP_TESTS, PB, happy, run, inputsOf, call, scratchRepo, sh, runHasherRaw, spawnSync, HAVE_PY } from "./harness.mjs";

const PIN = "-c /dev/null --rootdir=. --confcutdir=.";

// ---------------------------------------------------------------- R1: the hasher

function rcNone(files, tests, outside) {
  const repo = scratchRepo("fleet-8106r-");
  try {
    for (const [f, b] of Object.entries(Object.assign({ "tests/test_a.py": "def test_a():\n    assert True\n" }, files))) {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      writeFileSync(join(repo, f), b);
    }
    sh(repo, "git", "add", "-A");
    sh(repo, "git", "commit", "-q", "-m", "base");
    // 8.10.27 (#201): the fleet layout <repo>/.claude/worktrees/fleet-<key>/main
    sh(repo, "git", "worktree", "add", "-q", ".claude/worktrees/fleet-x/main");
    const wt = join(repo, ".claude/worktrees/fleet-x/main");
    for (const [f, b] of Object.entries(outside || {})) writeFileSync(join(repo, f), b);
    return runHasherRaw(wt, "hash", tests || ["tests/test_a.py"]).rc_none;
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test("8.10.6 R1: the hasher's rc_none: no runner config anywhere pytest would look, no rootdir marker below the root", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.equal(rcNone({}), true);
  // root markers are the rootdir pytest picks anyway
  assert.equal(rcNone({ "setup.py": "", "pyproject.toml": '[project]\nname = "x"\n', "tox.ini": "[tox]\n" }), true);
  // a runner config in the worktree, at the root or in a test dir
  for (const f of ["pytest.ini", "tests/pytest.ini", ".pytest.ini", "pytest.toml"]) assert.equal(rcNone({ [f]: "" }), false, f);
  assert.equal(rcNone({ "pyproject.toml": "[tool.pytest.ini_options]\ntestpaths = ['tests']\n" }), false);
  assert.equal(rcNone({ "setup.cfg": "[tool:pytest]\ntestpaths = tests\n" }), false);
  // a setup.py or pyproject.toml below the root on a test's way up makes that dir pytest's rootdir
  for (const f of ["tests/setup.py", "pkg/pyproject.toml"]) assert.equal(rcNone({ [f]: "", "pkg/tests/test_b.py": "def test_b():\n    pass\n" }, ["tests/test_a.py", "pkg/tests/test_b.py"]), false, f);
  // repro E: a config outside the worktree (it is also a suspicious path)
  assert.equal(rcNone({}, null, { ".claude/worktrees/pytest.ini": "[pytest]\npython_files = nothing_*.py\n" }), false);
});

// ---------------------------------------------------------------- R2: the engine

const addopts = (out, label) => {
  const i = inputsOf(call(out, label).prompt);
  return (i.test_env || {}).PYTEST_ADDOPTS;
};
function gateEnv(out) {
  const p = call(out, "infra:gates:r1").prompt;
  const m = /mutants\.py'((?: '(?:[^']|'\\'')*')+)/.exec(p);
  const a = [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'"));
  return JSON.parse(a[4]).PYTEST_ADDOPTS;
}
const freezeWith = (rc) => ({ "hasher:freeze:f1": Object.assign({ status: "ok", fingerprint: { head: PB, tree: FP_TESTS.tree }, hashes: HASHES }, rc === undefined ? {} : { rc_none: rc }) });

test("8.10.6 R2: a freeze with rc_none pins pytest in every later test env; the writers before it are not pinned", async () => {
  const out = await run(happy({ script: freezeWith(true) }), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(addopts(out, "role:fleet-test-writer:AC1:r1"), "-p no:cacheprovider");
  for (const l of ["role:fleet-coder:r1", "role:fleet-code-judge:r1"]) assert.equal(addopts(out, l), "-p no:cacheprovider " + PIN, l);
  assert.equal(gateEnv(out), "-p no:cacheprovider " + PIN);
  assert.ok(out.logs.some((l) => l.startsWith("pytest pinned for the gates and roles: PYTEST_ADDOPTS gets " + PIN)), out.logs.join("\n"));
});

test("8.10.6 R2: no rc_none (false or absent), or a test_cmd of another runner: no pin", async () => {
  for (const rc of [false, undefined]) {
    const out = await run(happy({ script: freezeWith(rc) }), ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.equal(addopts(out, "role:fleet-coder:r1"), "-p no:cacheprovider", String(rc));
    assert.equal(gateEnv(out), "-p no:cacheprovider", String(rc));
  }
  // another runner (npm, cargo, go, make, jest): the runner kind of the sealed test_cmd decides
  assert.match(SOURCE, /const pre = t \? testRunnerPrefix\(t\) : null;\n  state\.pytestPin = !!pre && pre\.kind === "pytest" && h\.rc_none === true;/);
});

test("8.10.6 R2: the hook env stays free of PYTEST_ADDOPTS; the pin is set only where frozen maps are taken", () => {
  assert.match(SOURCE, /function hookEnv\(key\) \{\n  const o = Object\.assign\(\{ PYTHONDONTWRITEBYTECODE: "1" \}, buildEnv\(key\)\);/);
  assert.equal((SOURCE.match(/pytestPinOf\((h|resumeState|frozenResume)\);/g) || []).length, 3);
});

// ---------------------------------------------------------------- R3: pytest itself

const PYTEST = spawnSync("python3", ["-c", "import pytest"]).status === 0;
function pytestIn(env) {
  const b = mkdtempSync(join(tmpdir(), "fleet-8106p-"));
  try {
    const wt = join(b, "repo/.claude/worktrees/wt");
    mkdirSync(join(wt, "tests"), { recursive: true });
    writeFileSync(join(b, "repo/.claude/worktrees/pytest.ini"), "[pytest]\npython_files = nothing_*.py\n");
    writeFileSync(join(b, "repo/.claude/worktrees/conftest.py"), "import pytest\n@pytest.fixture\ndef outside():\n    return 1\n");
    writeFileSync(join(wt, "tests/test_a.py"), "def test_a():\n    assert True\ndef test_b(outside):\n    assert outside\n");
    const r = spawnSync("python3", ["-m", "pytest", "-p", "no:cacheprovider"], { cwd: wt, encoding: "utf8", env: Object.assign({}, process.env, { PYTEST_ADDOPTS: env }), timeout: 120000 });
    return { out: r.stdout + r.stderr, wt };
  } finally {
    rmSync(b, { recursive: true, force: true });
  }
}

test("8.10.6 R3: pytest with the pin reads neither the outside pytest.ini nor the outside conftest.py; rootdir is the tree root", { skip: !PYTEST && "no pytest" }, () => {
  const plain = pytestIn("");
  assert.match(plain.out, /configfile: pytest\.ini/);
  assert.match(plain.out, /no tests ran/);
  const pinned = pytestIn(PIN);
  assert.match(pinned.out, new RegExp("rootdir: " + pinned.wt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\n"));
  assert.match(pinned.out, /1 passed, 1 error/);
  assert.match(pinned.out, /fixture 'outside' not found/);
});

// ---------------------------------------------------------------- R4: option (c)

function validators() {
  const fnText = (name) => {
    const i = SOURCE.indexOf("\nfunction " + name + "(");
    assert.ok(i >= 0, "function " + name);
    return SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 3);
  };
  const constText = (name) => {
    const m = new RegExp("\\nconst " + name + " = [^\\n]*;\\n").exec(SOURCE);
    assert.ok(m, "const " + name);
    return m[0];
  };
  const consts = ["CMD_TOKEN_RE", "PATHS_TOKEN", "FORBIDDEN_WORD_RE", "TEST_ENV_ALLOWED", "ENV_VALUE_RE", "WORD_RE", "TEST_CMD_CHARS_RE", "QUOTED_EXPR_RE", "PATH_ARG_RE", "TEST_CMD_BAD_WORDS", "CARGO_NAME_RE", "PYTEST_FLAGS", "PYTEST_FLAG_RE"];
  const fns = ["testRunnerPrefix", "testPathArg", "goPackageArg", "testArgsProblem", "splitTestCmd", "testCmdProblem"];
  return new Function(consts.map(constText).join("") + fns.map(fnText).join("") + "\nreturn { testCmdProblem };")();
}

test("8.10.6 R4: a planned pytest test_cmd with -c, --rootdir, --confcutdir, -o or -p <plugin> is refused; PYTEST_ADDOPTS is no test_cmd env", () => {
  const v = validators();
  for (const pre of ["pytest", "python3 -m pytest", "uv run --frozen pytest"]) {
    for (const a of ["-c pytest.ini", "-c /dev/null", "--rootdir=.", "--rootdir .", "--confcutdir=.", "-o python_files=x", "-oaddopts=x", "-p myplugin", "-p no:cacheprovider -p x", "--config-file=x", "--override-ini=x"])
      assert.match(v.testCmdProblem({ command: pre + " -q " + a + " <paths>", env: {}, tools: [] }) || "", /not allowed/, pre + " " + a);
    assert.equal(v.testCmdProblem({ command: pre + " -q -p no:cacheprovider <paths>", env: {}, tools: [] }), null, pre);
  }
  assert.match(v.testCmdProblem({ command: "pytest <paths>", env: { PYTEST_ADDOPTS: "-c x" }, tools: [] }), /env PYTEST_ADDOPTS not allowed/);
});
