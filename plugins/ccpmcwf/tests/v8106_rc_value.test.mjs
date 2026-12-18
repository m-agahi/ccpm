// ccpmcwf 8.10.6 (yaadgaar #182, review of PR #164): the freeze's runner config declaration check compares the
// args-typed keys (addopts, testpaths, python_files, norecursedirs) as pytest reads them (rc_value: a string is
// shlex-split), as runner_cfg.py does at plan time. Before, a pure format change of such a value (TOML
// `testpaths = "tests"` to `["tests"]`) counted as changed at the freeze, while the plan stage refused to declare it
// (HEAD's value): the plan could not be built.
// - V1: a format-only change of an args-typed key needs no declaration (pytest reads the same value).
// - V2: every other key is still compared raw: a string-to-list change of markers, or "true" to true of
//   xfail_strict, is still a change that must be declared (pytest reads those values differently).
// - V3: a real value change of an args-typed key still needs its declaration.
//
// dont_care: the order of the suspicious list.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { scratchRepo, sh, runHasher, HAVE_PY } from "./harness.mjs";

const TESTS = ["tests/test_a.py"];
function frozen(committed, now, tf) {
  const wt = scratchRepo("fleet-8106-");
  try {
    for (const t of TESTS) {
      mkdirSync(dirname(join(wt, t)), { recursive: true });
      writeFileSync(join(wt, t), "def test_a():\n    assert True\n");
    }
    for (const [f, b] of Object.entries(committed || {})) writeFileSync(join(wt, f), b);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    for (const [f, b] of Object.entries(now || {})) writeFileSync(join(wt, f), b);
    return runHasher(wt, "hash", tf).suspicious;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const decl = (runner_config) => ({ tests: TESTS, runner_config });
const pp = (body) => '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\n' + body;

test("8.10.6 V1: a format-only change of an args-typed key needs no declaration", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const [a, b] of [
    ['testpaths = "tests"\n', 'testpaths = ["tests"]\n'],
    ['addopts = "-q -ra"\n', 'addopts = ["-q", "-ra"]\n'],
    ['python_files = "test_*.py check_*.py"\n', 'python_files = ["test_*.py", "check_*.py"]\n'],
    ['norecursedirs = ["build", "dist"]\n', 'norecursedirs = "build dist"\n'],
  ])
    for (const d of [{}, { "pyproject.toml": {} }])
      assert.deepEqual(frozen({ "pyproject.toml": pp(a) }, { "pyproject.toml": pp(b) }, decl(d)), [], a + " -> " + b + " " + JSON.stringify(d));
  // an ini addopts: only whitespace differs
  assert.deepEqual(frozen({ "pytest.ini": "[pytest]\naddopts = -q  -ra\n" }, { "pytest.ini": "[pytest]\naddopts = -q -ra\n" }, decl({})), []);
});

test("8.10.6 V2: any other key is compared raw: a format change of markers or xfail_strict must be declared", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.deepEqual(frozen({ "pyproject.toml": pp('markers = "a b"\n') }, { "pyproject.toml": pp('markers = ["a", "b"]\n') }, decl({})), ["runner config key not declared by the plan: markers (pyproject.toml)"]);
  assert.deepEqual(frozen({ "pyproject.toml": pp('xfail_strict = "true"\n') }, { "pyproject.toml": pp("xfail_strict = true\n") }, decl({})), ["runner config key not declared by the plan: xfail_strict (pyproject.toml)"]);
  assert.deepEqual(frozen({ "pyproject.toml": pp('minversion = "8.0"\n') }, { "pyproject.toml": pp("minversion = 8.0\n") }, decl({})), ["runner config key not declared by the plan: minversion (pyproject.toml)"]);
});

test("8.10.6 V3: a real change of an args-typed key still needs its declaration and its value", { skip: !HAVE_PY && "no tomllib" }, () => {
  const a = pp('testpaths = "tests"\n');
  const b = pp('testpaths = ["tests", "more"]\n');
  assert.deepEqual(frozen({ "pyproject.toml": a }, { "pyproject.toml": b }, decl({})), ["runner config key not declared by the plan: testpaths (pyproject.toml)"]);
  assert.deepEqual(frozen({ "pyproject.toml": a }, { "pyproject.toml": b }, decl({ "pyproject.toml": { testpaths: "tests more" } })), []);
  assert.deepEqual(frozen({ "pyproject.toml": a }, { "pyproject.toml": b }, decl({ "pyproject.toml": { testpaths: ["tests"] } })), ["runner config value differs from the plan: testpaths (pyproject.toml)"]);
  // an added key and a removed key are changes, whatever their format
  assert.deepEqual(frozen({ "pyproject.toml": pp("") }, { "pyproject.toml": pp('testpaths = "tests"\n') }, decl({})), ["runner config key not declared by the plan: testpaths (pyproject.toml)"]);
});
