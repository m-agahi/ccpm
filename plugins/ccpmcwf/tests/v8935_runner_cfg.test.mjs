// ccpmcwf 8.9.35 (yaadgaar #176, freeze side): the hasher runs the runner config allowlist on
// EVERY changed or new pytest runner config file or section, not only on a new pyproject.toml:
// pyproject.toml [tool.pytest*], pytest.ini, .pytest.ini, pytest.toml, .pytest.toml, tox.ini
// [pytest] and setup.cfg [tool:pytest]. "Changed" is against HEAD: the bytes differ, and then only
// the keys added or whose value changed are checked. A changed file that cannot be parsed is
// refused. The messages split: a key outside the allowlist versus a key that narrows the tests.
// - R1: a new pytest.ini, tox.ini, setup.cfg, pytest.toml (and the dot forms) with pythonpath
//   is refused; so is an existing pytest.ini whose section gains pythonpath.
// - R2: an allowed key set (testpaths covering the frozen tests, markers) passes, in every file
//   kind; an ini testpaths list of several dirs is split as pytest splits it.
// - R3: a pyproject.toml change that touches dependencies only passes; a committed pytest.ini
//   with pythonpath, unchanged or gaining only markers, passes (only changed keys count).
// - R4: an unparseable changed runner config is refused; an unparseable committed one that is
//   unchanged is not.
// - R5: each message text is pinned.
// - R7 (security review, parser differential): an ini runner config whose section header line is
//   not a plain `[name]` (a comment or an extra `]` on it) is unparseable when changed; pytest's
//   iniconfig and configparser read such headers differently.
// - R8 (security review, precedence): pytest uses the first config file it finds walking up from
//   the tests (per dir, pytest 9's order: pytest.toml, .pytest.toml, pytest.ini, .pytest.ini,
//   pyproject.toml with a [tool.pytest] key outside ini_options or an ini_options table, tox.ini
//   [pytest], setup.cfg [tool:pytest]). When that file changes for a frozen
//   test (or the repo root), every key of the newly used section is checked; removing a runner
//   config file or its pytest section is refused, a git rm included.
// - R9 (security review, coverage): a git-ignored runner config file that pytest would use is
//   checked.
// - R12 (PR #154 review): B1 pytest 9's order (an empty pytest.toml beats pytest.ini); B2 an
//   empty [tool.pytest] table in pyproject.toml is not used; B3 an ini runner config with a line
//   break other than LF or CRLF (iniconfig splits with str.splitlines) is unparseable when changed;
//   a string value of testpaths, python_files or norecursedirs in [tool.pytest.ini_options] is
//   shlex-split as pytest splits it; addopts tokens match the allowlist in full; .pytest.toml is
//   frozen whole like pytest.toml.
// - R13: a runner config file outside the worktree that pytest would use is refused.
// - R6: the planner role prefers requirements-test.txt and a root conftest.py, never plans a key
//   outside the allowlist, and lists the allowed keys.
//
// dont_care: the order of the suspicious list.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { scratchRepo, sh, runHasher, HAVE_PY, ROLE_TEXT } from "./harness.mjs";

const TESTS = ["tests/test_a.py"];

// base: tests/test_a.py (or opt.tests) plus the committed files; then the files written (a null
// body deletes the file; opt.rm: git rm these files) before the hasher runs
function suspicious(committed, now, opt) {
  const o = opt || {};
  const tests = o.tests || TESTS;
  const wt = scratchRepo("fleet-8935-");
  try {
    for (const t of tests) {
      mkdirSync(dirname(join(wt, t)), { recursive: true });
      writeFileSync(join(wt, t), "def test_a():\n    assert True\n");
    }
    for (const [f, b] of Object.entries(committed || {})) {
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      writeFileSync(join(wt, f), b);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    for (const f of o.rm || []) sh(wt, "git", "rm", "-q", f);
    for (const [f, b] of Object.entries(now || {})) {
      if (b === null) {
        rmSync(join(wt, f));
        continue;
      }
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      writeFileSync(join(wt, f), b);
    }
    return runHasher(wt, "hash", tests).suspicious;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

const NEW_PYTHONPATH = {
  "pytest.ini": "[pytest]\npythonpath = .\ntestpaths = tests\n",
  ".pytest.ini": "[pytest]\npythonpath = .\n",
  "tox.ini": "[tox]\nenvlist = py3\n\n[pytest]\npythonpath = .\n",
  "setup.cfg": "[metadata]\nname = x\n\n[tool:pytest]\npythonpath = .\n",
  "pytest.toml": '[pytest]\npythonpath = ["."]\n',
  ".pytest.toml": '[pytest]\npythonpath = ["."]\n',
  "pyproject.toml": '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\npythonpath = ["."]\ntestpaths = ["tests"]\n',
};

test("8.9.35 R1: a new runner config file of every kind with pythonpath is refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const [f, b] of Object.entries(NEW_PYTHONPATH)) {
    const sus = suspicious({}, { [f]: b });
    assert.ok(sus.includes("runner config key outside the allowlist: pythonpath (" + f + ")"), f + " -> " + JSON.stringify(sus));
  }
  // in a sub directory too
  const sus = suspicious({}, { "pkg/pytest.ini": "[pytest]\npythonpath = .\n" });
  assert.ok(sus.includes("runner config key outside the allowlist: pythonpath (pkg/pytest.ini)"), JSON.stringify(sus));
});

test("8.9.35 R1: an existing pytest.ini whose section gains pythonpath is refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  const base = { "pytest.ini": "[pytest]\ntestpaths = tests\n" };
  const sus = suspicious(base, { "pytest.ini": "[pytest]\ntestpaths = tests\npythonpath = .\n" });
  assert.deepEqual(sus, ["runner config key outside the allowlist: pythonpath (pytest.ini)"]);
  // an existing pyproject.toml whose table gains it, and an existing tox.ini and setup.cfg
  const pp = '[project]\nname = "x"\nversion = "0"\n';
  assert.deepEqual(suspicious({ "pyproject.toml": pp + '\n[tool.pytest.ini_options]\naddopts = "-q"\n' }, { "pyproject.toml": pp + '\n[tool.pytest.ini_options]\naddopts = "-q"\npythonpath = ["."]\n' }), [
    "runner config key outside the allowlist: pythonpath (pyproject.toml)",
  ]);
  assert.deepEqual(suspicious({ "tox.ini": "[tox]\nenvlist = py3\n" }, { "tox.ini": "[tox]\nenvlist = py3\n\n[pytest]\npythonpath = .\n" }), [
    "runner config key outside the allowlist: pythonpath (tox.ini)",
  ]);
  assert.deepEqual(suspicious({ "setup.cfg": "[tool:pytest]\nmarkers = slow\n" }, { "setup.cfg": "[tool:pytest]\nmarkers = slow\naddopts = -p no:x\n" }), [
    "runner config key outside the allowlist: addopts -p (setup.cfg)",
    "runner config key outside the allowlist: addopts no:x (setup.cfg)",
  ]);
  // a changed value of an allowed key is checked too
  assert.deepEqual(suspicious(base, { "pytest.ini": "[pytest]\ntestpaths = other\n" }), [
    "runner config narrows the tests: testpaths leaves out tests/test_a.py (pytest.ini)",
  ]);
});

test("8.9.35 R2: an allowed key set passes in every file kind", { skip: !HAVE_PY && "no tomllib" }, () => {
  const ok = {
    "pytest.ini": "[pytest]\ntestpaths = tests other\nmarkers =\n    slow: slow tests\n    db: needs a db\naddopts = -ra --strict-markers\n",
    "tox.ini": "[tox]\nenvlist = py3\n\n[pytest]\ntestpaths = tests\nmarkers = slow\n",
    "setup.cfg": "[metadata]\nname = x\n\n[tool:pytest]\ntestpaths = tests\nxfail_strict = true\n",
    "pytest.toml": '[pytest]\ntestpaths = ["tests"]\nmarkers = ["slow"]\n',
    "pyproject.toml": '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\nmarkers = ["slow: slow"]\n',
  };
  for (const [f, b] of Object.entries(ok)) assert.deepEqual(suspicious({}, { [f]: b }), [], f);
});

test("8.9.35 R3: only keys changed against HEAD count", { skip: !HAVE_PY && "no tomllib" }, () => {
  const pp = '[project]\nname = "x"\nversion = "0"\ndependencies = []\n\n[tool.pytest.ini_options]\npythonpath = ["."]\n';
  // a dependency-only change to a pyproject.toml whose (committed) table has pythonpath
  assert.deepEqual(suspicious({ "pyproject.toml": pp }, { "pyproject.toml": pp.replace("dependencies = []", 'dependencies = ["requests"]') }), []);
  // a new pyproject.toml with no pytest table
  assert.deepEqual(suspicious({}, { "pyproject.toml": '[project]\nname = "x"\nversion = "0"\ndependencies = ["flask"]\n' }), []);
  // a committed pytest.ini with pythonpath: unchanged, or gaining only markers
  const ini = "[pytest]\npythonpath = .\n";
  assert.deepEqual(suspicious({ "pytest.ini": ini }, {}), []);
  assert.deepEqual(suspicious({ "pytest.ini": ini }, { "pytest.ini": ini + "markers = slow\n" }), []);
  // a tox.ini change outside its [pytest] section
  assert.deepEqual(suspicious({ "tox.ini": "[tox]\nenvlist = py3\n\n[pytest]\npythonpath = .\n" }, { "tox.ini": "[tox]\nenvlist = py3,py4\n\n[pytest]\npythonpath = .\n" }), []);
});

test("8.9.35 R4: an unparseable changed runner config is refused; an unchanged one is not", { skip: !HAVE_PY && "no tomllib" }, () => {
  const bad = {
    "pytest.ini": "[pytest]\ntestpaths = tests\ntestpaths = other\n",
    "tox.ini": "[pytest\npythonpath = .\n",
    "setup.cfg": "[tool:pytest]\n\x00\xff",
    "pytest.toml": "[pytest\n",
    "pyproject.toml": "[tool.pytest.ini_options\n",
  };
  for (const [f, b] of Object.entries(bad)) {
    const sus = suspicious({}, { [f]: b });
    assert.ok(sus.includes("runner config cannot be parsed: " + f), f + " -> " + JSON.stringify(sus));
  }
  assert.deepEqual(suspicious({ "tox.ini": "[pytest\nx\n" }, {}), []);
});

test("8.9.35 R5: the two message texts", { skip: !HAVE_PY && "no tomllib" }, () => {
  const sus = suspicious({}, { "pytest.ini": "[pytest]\npythonpath = .\ntestpaths = other\nusefixtures = x\n" });
  assert.deepEqual(sus.slice().sort(), [
    "runner config key outside the allowlist: pythonpath (pytest.ini)",
    "runner config key outside the allowlist: usefixtures (pytest.ini)",
    "runner config narrows the tests: testpaths leaves out tests/test_a.py (pytest.ini)",
  ]);
});

test("8.9.35 R6: the planner role text on runner config", () => {
  const sp = ROLE_TEXT["scope-and-plan"];
  assert.match(sp, /requirements-test\.txt/);
  assert.match(sp, /root `conftest\.py`/);
  assert.match(sp, /never plan `pythonpath`/i);
  assert.match(sp, /`addopts`, `testpaths`, `python_files`, `norecursedirs`, `markers`, `minversion`, `xfail_strict`/);
});

test("8.9.35 R7: an ini section header with a comment or an extra bracket is unparseable when changed", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const [f, b] of [
    ["pytest.ini", "[pytest]#]\npythonpath = .\n"],
    ["pytest.ini", "[pytest] ; c\npythonpath = .\n"],
    ["tox.ini", "[tox]\n\n[pytest] # x\npythonpath = .\n"],
    ["setup.cfg", "[tool:pytest]]\npythonpath = .\n"],
    ["pytest.ini", "[pytest;]\npythonpath = .\n"],
  ]) {
    const sus = suspicious({}, { [f]: b });
    assert.ok(sus.includes("runner config cannot be parsed: " + f), b + " -> " + JSON.stringify(sus));
  }
  // a plain header with trailing blanks still parses
  assert.deepEqual(suspicious({}, { "pytest.ini": "[pytest]  \nmarkers = slow\n" }), []);
});

test("8.9.35 R8: a change of the config file pytest uses checks every key of the new one; a removal is refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  const cfg = "[metadata]\nname = x\n\n[tool:pytest]\npythonpath = .\n";
  // deleting pytest.ini makes the committed setup.cfg [tool:pytest] take effect
  for (const opt of [{}, { rm: ["pytest.ini"] }]) {
    const sus = suspicious({ "pytest.ini": "[pytest]\nmarkers = slow\n", "setup.cfg": cfg }, opt.rm ? {} : { "pytest.ini": null }, opt);
    assert.ok(sus.includes("runner config removed: pytest.ini"), JSON.stringify(sus));
    assert.ok(sus.includes("runner config key outside the allowlist: pythonpath (setup.cfg)"), JSON.stringify(sus));
  }
  // emptying the pytest section of pyproject.toml lets the committed tox.ini [pytest] take effect
  const pp = '[project]\nname = "x"\nversion = "0"\n';
  const sus = suspicious({ "pyproject.toml": pp + '\n[tool.pytest.ini_options]\naddopts = "-q"\n', "tox.ini": "[pytest]\npythonpath = .\n" }, { "pyproject.toml": pp });
  assert.ok(sus.includes("runner config removed: pyproject.toml#tool.pytest"), JSON.stringify(sus));
  assert.ok(sus.includes("runner config key outside the allowlist: pythonpath (tox.ini)"), JSON.stringify(sus));
  // a new config file nearer the tests shadows the root one: pytest's defaults apply again
  assert.deepEqual(
    suspicious({ "pytest.ini": "[pytest]\npython_files = check_*.py\n" }, { "tests/pytest.ini": "[pytest]\nmarkers = slow\n" }, { tests: ["tests/check_a.py"] }),
    ["runner config narrows the tests: python_files leaves out tests/check_a.py (tests/pytest.ini)"],
  );
  // deleting the only config file: pytest's defaults apply
  assert.deepEqual(suspicious({ "pytest.ini": "[pytest]\npython_files = check_*.py\n" }, { "pytest.ini": null }, { tests: ["tests/check_a.py"] }).sort(), [
    "runner config narrows the tests: python_files leaves out tests/check_a.py (no runner config)",
    "runner config removed: pytest.ini",
  ]);
  // a pyproject.toml with no pytest table never takes effect
  assert.deepEqual(suspicious({ "tox.ini": "[pytest]\npythonpath = .\n" }, { "pyproject.toml": pp }), []);
});

test("8.9.35 R9: a git-ignored runner config file pytest would use is checked", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const f of ["pytest.ini", "tests/pytest.ini"]) {
    const sus = suspicious({ ".gitignore": "pytest.ini\n" }, { [f]: "[pytest]\npythonpath = .\n" });
    assert.ok(sus.includes("runner config key outside the allowlist: pythonpath (" + f + ")"), f + " -> " + JSON.stringify(sus));
  }
});

// security review 2, finding 1: pytest searches from the common ancestor of its args. Each test's
// own dir holds a config file, so the per-test walks stop there; the ignored file in the common
// ancestor dir is the one pytest uses for both tests at once
test("8.9.35 R10: the config file in the frozen tests' common ancestor dir is checked", { skip: !HAVE_PY && "no tomllib" }, () => {
  const committed = { ".gitignore": "/a/pytest.ini\n", "a/x/pytest.ini": "[pytest]\nmarkers = slow\n", "a/y/pytest.ini": "[pytest]\nmarkers = slow\n" };
  const sus = suspicious(committed, { "a/pytest.ini": "[pytest]\npythonpath = .\n" }, { tests: ["a/x/test_1.py", "a/y/test_2.py"] });
  assert.ok(sus.includes("runner config key outside the allowlist: pythonpath (a/pytest.ini)"), JSON.stringify(sus));
});

// security review 2, finding 2: pytest walks past the worktree to the filesystem root, so a
// config outside the worktree takes effect when the worktree has none. Removing the config file
// pytest uses, or its pytest section, is refused, so the effective file can never move outside
test("8.9.35 R11: no change lets pytest fall back to a config file outside the worktree", { skip: !HAVE_PY && "no tomllib" }, () => {
  const pp = '[project]\nname = "x"\nversion = "0"\n';
  for (const [committed, now, want] of [
    [{ "pytest.ini": "[pytest]\n" }, { "pytest.ini": null }, "runner config removed: pytest.ini"],
    [{ "pytest.toml": "[pytest]\n" }, { "pytest.toml": null }, "runner config removed: pytest.toml"],
    [{ "tox.ini": "[pytest]\nmarkers = slow\n" }, { "tox.ini": "[tox]\n" }, "runner config removed: tox.ini#pytest"],
    [{ "setup.cfg": "[tool:pytest]\nmarkers = slow\n" }, { "setup.cfg": "[metadata]\nname = x\n" }, "runner config removed: setup.cfg#tool:pytest"],
    [{ "pyproject.toml": pp + "\n[tool.pytest.ini_options]\n" }, { "pyproject.toml": pp }, "runner config removed: pyproject.toml#tool.pytest"],
    [{ "pyproject.toml": pp + '\n[tool.pytest]\nminversion = "8"\n' }, { "pyproject.toml": pp }, "runner config removed: pyproject.toml#tool.pytest"],
  ]) {
    const sus = suspicious(committed, now);
    assert.ok(sus.includes(want), want + " -> " + JSON.stringify(sus));
  }
  // emptying pytest.ini keeps it in use (pytest stops there); only its removed keys count
  assert.deepEqual(suspicious({ "pytest.ini": "[pytest]\nmarkers = slow\n" }, { "pytest.ini": "" }), []);
});

test("8.9.35 R12 B1: pytest 9 reads pytest.toml before pytest.ini", { skip: !HAVE_PY && "no tomllib" }, () => {
  assert.deepEqual(
    suspicious({ "pytest.ini": "[pytest]\npython_files = check_*.py\n" }, { "pytest.toml": "# empty\n" }, { tests: ["tests/check_a.py"] }),
    ["runner config narrows the tests: python_files leaves out tests/check_a.py (pytest.toml)"],
  );
});

test("8.9.35 R12 B2: an empty [tool.pytest] table is not used; an ini_options table is", { skip: !HAVE_PY && "no tomllib" }, () => {
  const committed = { "pytest.ini": "[pytest]\npython_files = check_*.py\n", "tests/pyproject.toml": "[tool.pytest]\n" };
  assert.deepEqual(suspicious(committed, { "tests/pyproject.toml": '[tool.pytest]\n[tool.pytest.ini_options]\nminversion = "1"\n' }, { tests: ["tests/check_a.py"] }), [
    "runner config narrows the tests: python_files leaves out tests/check_a.py (tests/pyproject.toml)",
  ]);
  // the committed empty table alone: pytest.ini stays in use
  assert.deepEqual(suspicious(committed, {}, { tests: ["tests/check_a.py"] }), []);
});

test("8.9.35 R12 B3: an ini runner config with a line break other than LF or CRLF is unparseable when changed", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const ch of ["\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x85", " ", " ", "\r"]) {
    const sus = suspicious({}, { "pytest.ini": "[pytest]\ntestpaths = tests" + ch + "# .\n" });
    assert.ok(sus.includes("runner config cannot be parsed: pytest.ini"), JSON.stringify(ch) + " -> " + JSON.stringify(sus));
  }
  assert.deepEqual(suspicious({}, { "pytest.ini": "[pytest]\r\nmarkers = slow\r\ntestpaths = tests\r\n" }), []);
});

test("8.9.35 R12: a string value of an args key in [tool.pytest.ini_options] is split as pytest splits it", { skip: !HAVE_PY && "no tomllib" }, () => {
  const io = (x) => '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\n' + x + "\n";
  assert.deepEqual(suspicious({}, { "pyproject.toml": io('norecursedirs = "foo tests"') }), [
    "runner config narrows the tests: norecursedirs leaves out tests/test_a.py (pyproject.toml)",
  ]);
  assert.deepEqual(suspicious({}, { "pyproject.toml": io('python_files = "x_*.py y_*.py"') }), [
    "runner config narrows the tests: python_files leaves out tests/test_a.py (pyproject.toml)",
  ]);
  assert.deepEqual(suspicious({}, { "pyproject.toml": io('testpaths = "other tests"') }), []);
  assert.deepEqual(suspicious({}, { "pyproject.toml": io('python_files = "x_*.py test_*.py"') }), []);
});

test("8.9.35 R12 nits: addopts tokens match in full; .pytest.toml is frozen whole", { skip: !HAVE_PY && "no tomllib" }, () => {
  const io = (x) => '[project]\nname = "x"\nversion = "0"\n\n[tool.pytest.ini_options]\n' + x + "\n";
  for (const b of ['addopts = ["--maxfail=1\\n"]', 'addopts = ["-q\\n"]', 'addopts = ["-rf\\n"]'])
    assert.ok(suspicious({}, { "pyproject.toml": io(b) }).length, b);
  const wt = scratchRepo("fleet-8935-dot-");
  try {
    writeFileSync(join(wt, ".pytest.toml"), "[pytest]\n");
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    assert.match(runHasher(wt, "hash", []).hashes[".pytest.toml"], /^[0-9a-f]{64}$/);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
});

// the outside config: a repo with no runner config of its own, in a dir whose parent holds one
test("8.9.35 R13: a runner config outside the worktree that pytest would use is refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  const parent = mkdtempSync(join(tmpdir(), "fleet-8935-out-"));
  try {
    writeFileSync(join(parent, "pytest.ini"), "[pytest]\npython_files = check_*.py\n");
    const wt = join(parent, "repo");
    mkdirSync(join(wt, "tests"), { recursive: true });
    sh(wt, "git", "init", "-q");
    sh(wt, "git", "config", "user.email", "t@example.com");
    sh(wt, "git", "config", "user.name", "t");
    sh(wt, "git", "config", "commit.gpgsign", "false");
    writeFileSync(join(wt, "tests", "test_a.py"), "def test_a():\n    assert True\n");
    writeFileSync(join(wt, "pyproject.toml"), '[project]\nname = "x"\nversion = "0"\n');
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    assert.deepEqual(runHasher(wt, "hash", TESTS).suspicious, ["runner config outside the worktree: " + join(parent, "pytest.ini")]);
    // an in-worktree config pytest uses first: nothing outside counts
    writeFileSync(join(wt, "pytest.ini"), "[pytest]\n");
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "ini");
    assert.deepEqual(runHasher(wt, "hash", TESTS).suspicious, []);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
