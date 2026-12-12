// ccpmcwf 8.10.3 (yaadgaar #183, the PR #154 review nits; hasher.py at the freeze):
// - N1: the walk past the worktree starts from the worktree's real path, as pytest (which starts
//   from os.getcwd(), a real path) does: a worktree named through a symlink, with a runner config
//   above its real path, is refused.
// - N2: in setup.cfg and tox.ini a line break other than LF or CRLF (a form feed among them) is
//   refused only when it sits on a line of the pytest section (as configparser or as pytest's
//   iniconfig reads the file), on a section header line, or where it would start a header line in
//   iniconfig's view. Elsewhere in those files pytest reads it fine, and so does the hasher.
//   pytest.ini and .pytest.ini stay refused whole.
// - N3: an absolute frozen test path, or one with a `..` segment, is suspicious (8.10.1 dropped it
//   silently from the precedence start dirs).
//
// dont_care: the order of the suspicious list.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, symlinkSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { scratchRepo, sh, runHasher, HAVE_PY } from "./harness.mjs";

const TESTS = ["tests/test_a.py"];

function repoIn(wt) {
  mkdirSync(join(wt, "tests"), { recursive: true });
  sh(wt, "git", "init", "-q");
  sh(wt, "git", "config", "user.email", "t@example.com");
  sh(wt, "git", "config", "user.name", "t");
  sh(wt, "git", "config", "commit.gpgsign", "false");
  writeFileSync(join(wt, "tests", "test_a.py"), "def test_a():\n    assert True\n");
  writeFileSync(join(wt, "pyproject.toml"), '[project]\nname = "x"\nversion = "0"\n');
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-q", "-m", "base");
}

// base: tests/test_a.py plus the committed files; then the files written before the hasher runs
function suspicious(committed, now) {
  const wt = scratchRepo("fleet-8103-");
  try {
    mkdirSync(join(wt, "tests"), { recursive: true });
    writeFileSync(join(wt, "tests", "test_a.py"), "def test_a():\n    assert True\n");
    for (const [f, b] of Object.entries(committed || {})) {
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      writeFileSync(join(wt, f), b);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "base");
    for (const [f, b] of Object.entries(now || {})) {
      mkdirSync(dirname(join(wt, f)), { recursive: true });
      writeFileSync(join(wt, f), b);
    }
    return runHasher(wt, "hash", TESTS).suspicious;
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

test("8.10.3 #183 N1: a worktree named through a symlink walks up from its real path", { skip: !HAVE_PY && "no tomllib" }, () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8103-real-")));
  const links = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8103-link-")));
  try {
    writeFileSync(join(parent, "pytest.ini"), "[pytest]\npython_files = check_*.py\n");
    const wt = join(parent, "repo");
    mkdirSync(wt);
    repoIn(wt);
    const link = join(links, "repo");
    symlinkSync(wt, link);
    // pytest started in the worktree uses <parent>/pytest.ini (getcwd is the real path)
    assert.deepEqual(runHasher(link, "hash", TESTS).suspicious, ["runner config outside the worktree: " + join(parent, "pytest.ini")]);
    assert.deepEqual(runHasher(wt, "hash", TESTS).suspicious, ["runner config outside the worktree: " + join(parent, "pytest.ini")]);
  } finally {
    rmSync(parent, { recursive: true, force: true });
    rmSync(links, { recursive: true, force: true });
  }
});

const ODD = ["\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x85", " ", " ", "\r"];

test("8.10.3 #183 N2: an odd line break outside the pytest section of setup.cfg or tox.ini is allowed", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const ch of ODD) {
    const tox = "[tox]\nenvlist = py3" + ch + "\n\n[pytest]\nmarkers = slow\n";
    assert.deepEqual(suspicious({}, { "tox.ini": tox }), [], "tox.ini " + JSON.stringify(ch));
    const cfg = "[metadata]\nname = x" + ch + "\n\n[tool:pytest]\nmarkers = slow\n";
    assert.deepEqual(suspicious({}, { "setup.cfg": cfg }), [], "setup.cfg " + JSON.stringify(ch));
    // after the pytest section, in another section
    const after = "[tool:pytest]\nmarkers = slow\n\n[flake8]\nmax-line-length = 100" + ch + "\n";
    assert.deepEqual(suspicious({}, { "setup.cfg": after }), [], "setup.cfg after " + JSON.stringify(ch));
  }
  // a form feed page break on a line of its own between sections
  assert.deepEqual(suspicious({}, { "tox.ini": "[tox]\nenvlist = py3\n\x0c\n[pytest]\nmarkers = slow\n" }), []);
  // the allowed keys are still checked (the rest of the file is read as before)
  assert.deepEqual(suspicious({}, { "tox.ini": "[tox]\nenvlist = py3\x0c\n\n[pytest]\npythonpath = .\n" }), ["runner config key outside the allowlist: pythonpath (tox.ini)"]);
});

test("8.10.3 #183 N2: an odd line break in the pytest section, on a header line, or opening a header stays refused", { skip: !HAVE_PY && "no tomllib" }, () => {
  for (const ch of ODD) {
    const cases = {
      "tox.ini": [
        // inside the pytest section
        "[tox]\nenvlist = py3\n\n[pytest]\nmarkers = slow" + ch + "# .\n",
        // iniconfig sees a [pytest] header that configparser reads as a value of [tox]
        "[tox]\nx = 1" + ch + "[pytest]\naddopts = -p no:python\n",
        // a comment line that hides a header from configparser only
        "[tox]\n# c" + ch + "[pytest]\naddopts = -p no:python\n",
        // a header line with the break on it
        "[tox]" + ch + "x = 1\n[pytest]\nmarkers = slow\n",
        "[tox]\nenvlist = py3\n[pytest]" + ch + "addopts = -p no:python\n",
      ],
      "setup.cfg": [
        "[metadata]\nname = x\n\n[tool:pytest]\nmarkers = slow" + ch + "# .\n",
        "[metadata]\nname = x" + ch + "[tool:pytest]\naddopts = -p no:python\n",
        "[metadata]\nname = x" + ch + "  [tool:pytest]\naddopts = -p no:python\n",
      ],
      // pytest.ini and .pytest.ini: refused anywhere
      "pytest.ini": ["[other]\nx = 1" + ch + " 2\n\n[pytest]\nmarkers = slow\n"],
      ".pytest.ini": ["[other]\nx = 1" + ch + " 2\n\n[pytest]\nmarkers = slow\n"],
    };
    for (const [f, bodies] of Object.entries(cases))
      for (const b of bodies) {
        const sus = suspicious({}, { [f]: b });
        assert.ok(sus.includes("runner config cannot be parsed: " + f), f + " " + JSON.stringify(b) + " -> " + JSON.stringify(sus));
      }
  }
});

test("8.10.3 #183 N3: an absolute or `..` frozen test path is suspicious, never dropped silently", { skip: !HAVE_PY && "no tomllib" }, () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "fleet-8103-dot-")));
  try {
    const wt = join(parent, "wt");
    mkdirSync(wt);
    repoIn(wt);
    writeFileSync(join(wt, "pytest.ini"), "[pytest]\n");
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-q", "-m", "ini");
    mkdirSync(join(parent, "out"));
    writeFileSync(join(parent, "out", "test_x.py"), "def test_x():\n    assert True\n");
    writeFileSync(join(parent, "out", "pytest.ini"), "[pytest]\naddopts = -p no:python\n");
    for (const f of ["../out/test_x.py", "tests/../../out/test_x.py", join(parent, "out", "test_x.py")]) {
      const sus = runHasher(wt, "hash", ["tests/test_a.py", f]).suspicious;
      assert.ok(sus.includes("frozen test path outside the worktree: " + f), f + " -> " + JSON.stringify(sus));
    }
    // a plain relative path inside the worktree: nothing
    assert.deepEqual(runHasher(wt, "hash", ["tests/test_a.py"]).suspicious, []);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
