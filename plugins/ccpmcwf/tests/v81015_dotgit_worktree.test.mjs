// fleet 8.10.15: a hook arg that names `.git` (buf breaking --against .git#tag=v1.0.0) no
// longer stops format-plan in a linked worktree.
//
// Run wf_d69e230e-da8 (yadgarhq/proto, ccpmcwf 8.10.8) stopped at infra:format-plan with
// stop_gate hooks, stop_class safety: "hook config, a hook entry or a symlinked path differs
// from HEAD: .git". The plan did not name `.git`. proto's .pre-commit-config.yaml has
// `args: [--against, .git#tag=v1.0.0]` and an entry with `".git#tag=$previous"`; the
// surface tokenizer stops at `#`, so `.git` joins the hook surface. In a main checkout `.git`
// is a directory, the directory check finds nothing under it and the run passes. In a fleet
// worktree `.git` is a regular gitfile ("gitdir: ..."), not tracked, so differs() returned
// lexists(): True, and every format step refused it.
//
// The fix: `.git` itself never differs from HEAD when it is the worktree's own git link (a
// real directory, or a regular file that starts with "gitdir: "). It stays in the hook
// surface (never formatted). A `.git` symlink, a path under `.git`, a changed hook config and
// a selected path through a symlink still stop as before (ADR-0645).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, spawnSync, sh } from "./harness.mjs";

const FORMAT = join(SCRIPTS_SRC, "format_files.py");
const PLAN = "docs/plans/p.md";
// proto's shape: a hook arg and a hook entry that name .git#tag=...
const CFG =
  "repos:\n  - repo: local\n    hooks:\n" +
  "      - id: buf-breaking\n        name: buf breaking\n        entry: buf breaking\n        args: [--against, .git#tag=v1.0.0]\n        language: system\n        pass_filenames: false\n" +
  "      - id: buf-breaking-previous\n        name: prev\n        entry: sh -c 'exec buf breaking --against \".git#tag=$previous\"'\n        language: system\n        pass_filenames: false\n";

function repo(cfg, { linked = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), "fleet-81015-"));
  const main = join(home, "repo");
  const bin = join(home, "bin");
  mkdirSync(join(main, "src"), { recursive: true });
  mkdirSync(bin);
  sh(main, "git", "init", "-q");
  sh(main, "git", "config", "user.email", "t@example.com");
  sh(main, "git", "config", "user.name", "t");
  sh(main, "git", "config", "commit.gpgsign", "false");
  writeFileSync(join(main, ".pre-commit-config.yaml"), cfg || CFG);
  writeFileSync(join(main, "src", "x.txt"), "x\n");
  sh(main, "git", "add", "-A");
  sh(main, "git", "commit", "-qm", "base");
  let wt = main;
  if (linked) {
    // 8.10.27 (#201): a linked worktree is a fleet worktree (a .git file elsewhere is refused)
    wt = join(main, ".claude", "worktrees", "fleet-t", "main");
    sh(main, "git", "worktree", "add", "-q", "-b", "fleet/t", wt);
  }
  writeFileSync(join(bin, "pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const put = (rel, text) => {
    mkdirSync(dirname(join(wt, rel)), { recursive: true });
    writeFileSync(join(wt, rel), text);
  };
  const runF = (sel, raw) => {
    const env = Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH });
    const r = spawnSync("python3", ["-I", FORMAT, wt, JSON.stringify(sel), "[]", join(home, "scratch"), "60"], { encoding: "utf8", env });
    if (raw) return r;
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    // the hook surface was read (PyYAML found), so no case below passes vacuously
    assert.doesNotMatch(o.note, /hook surface unknown/, o.note);
    return o;
  };
  return { home, main, wt, put, runF, done: () => rmSync(home, { recursive: true, force: true }) };
}

const planSel = { mode: "plan", paths: [PLAN] };

test("8.10.15: wf_d69e230e-da8: a hook arg naming .git#tag=... does not stop format-plan in a linked worktree", () => {
  const r = repo();
  try {
    assert.match(readFileSync(join(r.wt, ".git"), "utf8"), /^gitdir: /, "the worktree's .git is a gitfile");
    r.put(PLAN, "# plan\n");
    const o = r.runF(planSel);
    assert.deepEqual(o.refused, [], o.note);
    assert.equal(o.ran, true, o.note);
    assert.deepEqual(o.files, [PLAN]);
  } finally {
    r.done();
  }
});

test("8.10.15: the same config in a main checkout passes (control)", () => {
  const r = repo(null, { linked: false });
  try {
    r.put(PLAN, "# plan\n");
    const o = r.runF(planSel);
    assert.deepEqual(o.refused, [], o.note);
    assert.equal(o.ran, true, o.note);
  } finally {
    r.done();
  }
});

test("8.10.15: a .git symlink in place of the gitfile still stops", () => {
  const r = repo();
  try {
    const text = readFileSync(join(r.wt, ".git"), "utf8");
    const elsewhere = join(r.home, "gitfile");
    writeFileSync(elsewhere, text);
    unlinkSync(join(r.wt, ".git"));
    symlinkSync(elsewhere, join(r.wt, ".git"));
    r.put(PLAN, "# plan\n");
    // 8.10.27 (#201): the gitdir check refuses a symlinked .git before any git call (exit 3)
    const x = r.runF(planSel, true);
    assert.equal(x.status, 3, x.stdout + x.stderr);
    assert.match(x.stderr, /^fleet gitdir check: .*\.git is not a real dir or a regular file$/m);
  } finally {
    r.done();
  }
});

test("8.10.15: a .pre-commit-config.yaml change in a linked worktree still stops", () => {
  const r = repo();
  try {
    r.put(".pre-commit-config.yaml", CFG + "# changed\n");
    r.put(PLAN, "# plan\n");
    const o = r.runF(planSel);
    assert.ok(o.refused.includes(".pre-commit-config.yaml"), JSON.stringify(o));
    assert.equal(o.ran, false);
  } finally {
    r.done();
  }
});

test("8.10.15: a selected path through a symlink in a linked worktree still stops", () => {
  const r = repo();
  try {
    mkdirSync(join(r.home, "outside"));
    writeFileSync(join(r.home, "outside", "p.md"), "# p\n");
    symlinkSync(join(r.home, "outside"), join(r.wt, "docs"));
    const o = r.runF(planSel);
    assert.ok(o.refused.includes(PLAN), JSON.stringify(o));
    assert.equal(o.ran, false);
  } finally {
    r.done();
  }
});

test("8.10.15: a hook entry naming a file under .git/hooks still stops", () => {
  const cfg = "repos:\n  - repo: local\n    hooks:\n      - id: h\n        name: h\n        entry: sh .git/hooks/helper.sh\n        language: system\n        pass_filenames: false\n";
  const r = repo(cfg, { linked: false });
  try {
    writeFileSync(join(r.main, ".git", "hooks", "helper.sh"), "exit 0\n");
    r.put(PLAN, "# plan\n");
    const o = r.runF(planSel);
    assert.ok(o.refused.includes(".git/hooks/helper.sh"), JSON.stringify(o));
    assert.equal(o.ran, false);
  } finally {
    r.done();
  }
});
