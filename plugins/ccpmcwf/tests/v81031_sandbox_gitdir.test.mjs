// ccpmcwf 8.10.31 (yaadgaar #221): scripts/sandbox.py ran one unbound `git -C <worktree> rev-parse
// --git-common-dir`. Its callers (cover_diff, mutants, scratch_copy, clippy_check, pr_state) check
// <worktree>/.git with fleet_gitdir() just before, but sandbox.py read <worktree>/.git again: a check-then-use window.
//
// Fix (spec field, no git call in sandbox.py): each caller asks its BOUND git (fleet_git_c) for the common git dir
// and puts it in the spec as "common". sandbox.py runs no git for the worktree. A spec with no "common" key is
// refused (fail closed); "common": null means the caller has no git dir (a plain dir; tests).
//
// Run: node --test plugins/ccpmcwf/tests/v81031_sandbox_gitdir.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, sh, spawnSync } from "./harness.mjs";

const SBX = join(SCRIPTS_SRC, "sandbox.py");
const CALLERS = ["cover_diff", "mutants", "scratch_copy", "clippy_check", "pr_state"];

function layout() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "v221-")));
  const repo = join(d, "repo");
  const other = join(d, "other");
  for (const r of [repo, other]) {
    mkdirSync(r);
    sh(r, "git", "init", "-q", "-b", "master");
    sh(r, "git", "config", "user.email", "t@example.com");
    sh(r, "git", "config", "user.name", "t");
    sh(r, "git", "config", "commit.gpgsign", "false");
    writeFileSync(join(r, "a.txt"), "x\n");
    sh(r, "git", "add", "-A");
    sh(r, "git", "commit", "-qm", "c");
  }
  mkdirSync(join(repo, ".claude/worktrees/fleet-y1-t"), { recursive: true });
  const wt = join(repo, ".claude/worktrees/fleet-y1-t/main");
  sh(repo, "git", "-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "-b", "fleet/y1-t", wt);
  const copy = join(repo, ".claude/worktrees/fleet-y1-t/scratch/copy-1");
  mkdirSync(copy, { recursive: true });
  return { d, repo, other, wt, copy };
}

function plan(L, spec, env) {
  const f = join(L.d, "spec.json");
  writeFileSync(f, JSON.stringify(Object.assign({ worktree: L.wt, cwd: L.copy, copy: L.copy, argv: ["true"], env: { PATH: "/usr/bin" }, git: true, result: join(L.d, "res") }, spec)));
  const r = spawnSync("python3", ["-I", SBX, "plan", f], { encoding: "utf8", env: Object.assign({ PATH: process.env.PATH, HOME: L.d }, env || {}) });
  return { r, out: r.status === 0 ? JSON.parse(r.stdout) : null };
}

// a stub git that logs every call and rewrites <wt>/.git to the other repo before it answers
function stub(L) {
  const bin = join(L.d, "bin");
  mkdirSync(bin);
  const real = sh(L.d, "sh", "-c", "command -v git").trim();
  const log = join(L.d, "git.log");
  writeFileSync(log, "");
  const q = (x) => "'" + x.replace(/'/g, "'\\''") + "'";
  writeFileSync(join(bin, "git"), "#!/bin/sh\necho \"$*\" >> " + q(log) + "\nprintf 'gitdir: %s\\n' " + q(join(L.other, ".git/worktrees/x")) + " > " + q(join(L.wt, ".git")) + "\nexec " + q(real) + " \"$@\"\n");
  chmodSync(join(bin, "git"), 0o755);
  return { bin, log };
}

test("8.10.31 #221: sandbox.py runs no git for the worktree; a .git rewritten after the caller's check changes nothing", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const s = stub(L);
    const common = realpathSync(join(L.repo, ".git"));
    const { r, out } = plan(L, { common }, { PATH: s.bin + ":" + process.env.PATH });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(s.log, "utf8"), "", "sandbox.py called git: " + readFileSync(s.log, "utf8"));
    const a = out.argv;
    assert.ok(a.some((v, i) => v === "--ro-bind" && a[i + 1] === common && a[i + 2] === common), "the checked common dir is the one re-bound");
    assert.ok(!a.includes(join(L.other, ".git")), "the other repo's git dir never appears");
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.31 #221: the git dir named by spec.common is hidden and its tasks' refs masked, whatever .git says", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const common = realpathSync(join(L.repo, ".git"));
    const { out } = plan(L, { common, git: false });
    const t = out.argv.flatMap((v, i) => (v === "--tmpfs" ? [out.argv[i + 1]] : []));
    assert.ok(t.some((p) => (common + "/").startsWith(p + "/")), "the common dir sits under a tmpfs: " + t);
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.31 #221: a spec with no common key is refused; a relative or missing common dir too; null means no git dir", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    for (const c of [undefined, "relative/x", join(L.d, "nope"), 5]) {
      const { r, out } = plan(L, c === undefined ? {} : { common: c });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(out.argv, null, "refused for " + c);
      assert.match(out.reason, /common/, String(c));
    }
    const ok = plan(L, { common: null, git: false });
    assert.ok(ok.out.argv, ok.out.reason);
    const g = plan(L, { common: null, git: true });
    assert.equal(g.out.argv, null);
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.31 #221: every caller passes the common dir from its bound git (fleet_git_c), and sandbox.py has no git rev-parse", () => {
  const sbx = readFileSync(SBX, "utf8");
  assert.ok(!/rev-parse/.test(sbx.replace(/#.*$/gm, "")), "sandbox.py still runs rev-parse");
  assert.ok(!/\['git'/.test(sbx), "sandbox.py still spawns git");
  for (const n of CALLERS) {
    const s = readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8");
    assert.match(s, /'common': |common=/, n + ": no common in the spec");
    assert.match(s, /fleet_git_c\([^)]*\)[^\n]*'--git-common-dir'|'--git-common-dir'[^\n]*fleet_git_c/, n + ": common dir not read through the bound git");
  }
});

test("8.10.31 #221: the callers' sandbox.py pin is the file's sha256", () => {
  const sha = sh(".", "sha256sum", SBX).split(/\s+/)[0];
  for (const n of CALLERS) assert.match(readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8"), new RegExp("\\nSANDBOX_SHA256 = '" + sha + "'\\n"), n);
  assert.ok(existsSync(SBX));
});
