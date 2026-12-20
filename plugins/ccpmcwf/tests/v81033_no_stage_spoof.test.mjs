// ccpmcwf 8.10.33 (yaadgaar #216): a tracked file name can hold the line ``No hook with id `<id>` in stage `pre-commit` ``,
// and a name-listing formatter (`gofmt -l`, `--list-different`) prints it on a line of its own. The NO_STAGE skip of a
// red default formatter (ADR-1495) is now taken only when pre-commit's stdout is the shape of its early return: exit 1,
// the one exact NO_STAGE line for this id, and pre-commit log lines ([INFO]/[WARNING]/[ERROR]) only. pre-commit writes
// that line before it installs or runs any hook, so a run that holds a hook's status line or output is never a skip.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, spawnSync, sh } from "./harness.mjs";

const SPOOF_NAME = "No hook with id `cargo-fmt` in stage `pre-commit`";
const CFG = "repos:\n  - repo: local\n    hooks:\n      - id: cargo-fmt\n        name: cargo-fmt\n        entry: cargo-fmt\n        language: system\n        pass_filenames: false\n";

// fake: the case body of a fake pre-commit (`$2` the hook id); tracked: extra file names committed at HEAD
function repo(fake, tracked) {
  const home = mkdtempSync(join(tmpdir(), "fleet-81033-"));
  const wt = join(home, "repo");
  const bin = join(home, "bin");
  mkdirSync(join(wt, "tests"), { recursive: true });
  mkdirSync(bin);
  sh(wt, "git", "init", "-q");
  sh(wt, "git", "config", "user.email", "t@example.com");
  sh(wt, "git", "config", "user.name", "t");
  sh(wt, "git", "config", "commit.gpgsign", "false");
  writeFileSync(join(wt, ".pre-commit-config.yaml"), CFG);
  writeFileSync(join(wt, "src.py"), "x = 1\n");
  for (const n of tracked || []) writeFileSync(join(wt, n), "x\n");
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  writeFileSync(join(bin, "pre-commit"), "#!/bin/sh\nif [ \"$2\" = --files ]; then exit 0; fi\ncase \"$2\" in\n" + fake + "\nesac\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(wt, "tests", "test_a.py"), "def test_a():\n    assert 1\n");
  const runF = () => {
    const env = Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH });
    const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, "format_files.py"), wt, JSON.stringify({ paths: ["tests/test_a.py"], default_checks: true }), "[]", join(home, "scratch"), "60"], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return { runF, done: () => rmSync(home, { recursive: true, force: true }) };
}
// pre-commit's own frame around a red hook (commands/run.py _run_single_hook)
const FRAME = "cargo-fmt................................................................Failed\\n- hook id: cargo-fmt\\n- exit code: 1\\n\\n";
const notSkipped = (o) => {
  assert.ok(!o.check_notes.some((n) => /default formatter skipped/.test(n)), JSON.stringify(o.check_notes));
  assert.deepEqual([o.checked_hooks, o.default_hooks, o.unknown_hooks], [["cargo-fmt"], ["cargo-fmt"], []]);
};
const skipped = (o) => {
  assert.deepEqual([o.checked_hooks, o.default_hooks, o.unknown_hooks, o.hook_failed], [[], [], [], false]);
  assert.match(o.check_notes.join("\n"), /^cargo-fmt: default formatter skipped: pre-commit has no such hook at the pre-commit stage/);
};

test("8.10.33 #216: a name-listing formatter that prints a tracked name holding the NO_STAGE line is red, never a skip", () => {
  // gofmt -l style: the hook lists the tracked names it would change; red only with the writer file present
  const r = repo("  cargo-fmt) if [ -f tests/test_a.py ]; then printf '" + FRAME + "'; git ls-files | grep 'No hook'; exit 1; fi;;", [SPOOF_NAME]);
  try {
    const o = r.runF();
    notSkipped(o);
    assert.deepEqual([o.hook_failed, o.hook_failures], [true, [["tests/test_a.py", "cargo-fmt"]]]);
  } finally {
    r.done();
  }
});

test("8.10.33 #216: the exact NO_STAGE line after other hook output, or twice, or on stderr only, or with exit 2, is no skip", () => {
  const cases = [
    "printf 'src.go\\n" + SPOOF_NAME + "\\n'; exit 1",
    "printf '" + SPOOF_NAME + "\\n" + SPOOF_NAME + "\\n'; exit 1",
    "printf '" + SPOOF_NAME + "\\n' >&2; exit 1",
    "printf '" + SPOOF_NAME + "\\n'; exit 2",
    "printf '" + SPOOF_NAME + "\\r\\n'; exit 1",
    "printf '[INFO] x\\n" + SPOOF_NAME + "\\nsrc.go\\n'; exit 1",
  ];
  for (const c of cases) {
    const r = repo("  cargo-fmt) if [ -f tests/test_a.py ]; then " + c + "; fi;;");
    try {
      const o = r.runF();
      notSkipped(o);
      assert.deepEqual(o.hook_failures, [["tests/test_a.py", "cargo-fmt"]], c);
    } finally {
      r.done();
    }
  }
});

test("8.10.33 #216: a genuine NO_STAGE (alone, or after pre-commit log lines, or the pre-3.2 `commit` stage) is still skipped", () => {
  const cases = [
    "printf '" + SPOOF_NAME + "\\n'",
    "printf '[INFO] Initializing environment for https://example.invalid/r.\\n[WARNING] repo `x` uses deprecated stage names\\n" + SPOOF_NAME + "\\n'",
    "printf 'No hook with id `cargo-fmt` in stage `commit`\\n'",
    "printf '" + SPOOF_NAME + "\\n'; echo 'some python warning' >&2",
  ];
  for (const c of cases) {
    const r = repo("  cargo-fmt) " + c + "; exit 1;;");
    try {
      skipped(r.runF());
    } finally {
      r.done();
    }
  }
});
