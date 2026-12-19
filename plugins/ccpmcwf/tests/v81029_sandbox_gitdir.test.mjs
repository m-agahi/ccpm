// ccpmcwf 8.10.29 (yaadgaar #221): scripts/sandbox.py ran one unbound `git -C <worktree> rev-parse
// --git-common-dir`. Its callers (cover_diff, mutants, scratch_copy, clippy_check, pr_state) check
// <worktree>/.git with fleet_gitdir() just before, but sandbox.py read <worktree>/.git again: a check-then-use window.
//
// Fix (spec field, no git call in sandbox.py): each caller asks its BOUND git (fleet_git_c) for the common git dir
// and puts it in the spec as "common". sandbox.py runs no git for the worktree. A spec with no "common" key is
// refused (fail closed); "common": null means the caller has no git dir (a plain dir; tests).
//
// Run: node --test plugins/ccpmcwf/tests/v81029_sandbox_gitdir.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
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

test("8.10.29 #221: sandbox.py runs no git for the worktree; a .git rewritten after the caller's check changes nothing", { skip: !HAVE_PY }, () => {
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

test("8.10.29 #221: the git dir named by spec.common is hidden and its tasks' refs masked, whatever .git says", { skip: !HAVE_PY }, () => {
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

test("8.10.29 #221: a spec with no common key is refused; a relative or missing common dir too; null means no git dir", { skip: !HAVE_PY }, () => {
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

test("8.10.29 #221: every caller passes the common dir from its bound git (fleet_git_c), and sandbox.py has no git rev-parse", () => {
  const sbx = readFileSync(SBX, "utf8");
  assert.ok(!/rev-parse/.test(sbx.replace(/#.*$/gm, "")), "sandbox.py still runs rev-parse");
  assert.ok(!/\['git'/.test(sbx), "sandbox.py still spawns git");
  for (const n of CALLERS) {
    const s = readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8");
    assert.match(s, /'common': |common=/, n + ": no common in the spec");
    assert.match(s, /fleet_git_c\([^)]*\)[^\n]*'--git-common-dir'|'--git-common-dir'[^\n]*fleet_git_c/, n + ": common dir not read through the bound git");
  }
});

test("8.10.29 #221: the callers' sandbox.py pin is the file's sha256", () => {
  const sha = sh(".", "sha256sum", SBX).split(/\s+/)[0];
  for (const n of CALLERS) assert.match(readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8"), new RegExp("\\nSANDBOX_SHA256 = '" + sha + "'\\n"), n);
  assert.ok(existsSync(SBX));
});

// a common dir that is, holds or is held by a dir the sandbox hides would be re-bound read-only after the tmpfs
test("8.10.29 #221: a common that is an ancestor of, equal to, or inside HOME, the config dir, the cache dir, the held-out store or the worktree is refused", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const home = join(L.d, "home");
    const cfg = join(L.d, "cfg");
    const cache = join(L.d, "cache");
    for (const p of [home, join(cfg, "fleet", "held-out"), join(cache, "fleet")]) mkdirSync(p, { recursive: true });
    const env = { HOME: home, XDG_CONFIG_HOME: cfg, XDG_CACHE_HOME: cache };
    const bad = [home, dirname(home), "/", cfg, join(cfg, "fleet"), join(cfg, "fleet", "held-out"), cache, join(cache, "fleet"), L.wt, L.wt.replace(/\/main$/, "")];
    for (const c of bad) {
      for (const git of [true, false]) {
        const { out } = plan(L, { common: c, git }, env);
        assert.equal(out.argv, null, "accepted " + c + " git=" + git);
        assert.match(out.reason, /common/, c);
      }
    }
    // a symlink to HOME is the same dir
    symlinkSync(home, join(L.d, "lnk"));
    assert.equal(plan(L, { common: join(L.d, "lnk") }, env).out.argv, null);
    // the real common dir (outside all of them) still passes
    const ok = plan(L, { common: realpathSync(join(L.repo, ".git")) }, env);
    assert.ok(ok.out.argv, ok.out.reason);
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// end to end: a real caller (scratch_copy sandbox-run) on a worktree whose .git a stub git rewrites to another repo
// right after the caller's check. The run must go on in the checked repo: git inside the sandbox sees the copy's
// own admin dir, and no git call in the worktree after the check is unbound.
test("8.10.29 #221: scratch_copy sandbox-run with a .git rewritten after the check binds the checked common dir", { skip: !HAVE_PY || !sh(".", "sh", "-c", "command -v bwrap").trim() }, () => {
  const L = layout();
  try {
    const SC = join(SCRIPTS_SRC, "scratch_copy.py");
    const mk = spawnSync("python3", ["-I", SC, "make", L.wt], { encoding: "utf8" });
    assert.equal(mk.status, 0, mk.stderr);
    const tmp = JSON.parse(mk.stdout.trim().split("\n").pop()).tmp;
    const s = stub(L);
    const mark = join(L.d, "checked");
    const real = sh(L.d, "sh", "-c", "command -v git").trim();
    const q = (x) => "'" + x.replace(/'/g, "'\\''") + "'";
    const good = readFileSync(join(L.wt, ".git"), "utf8");
    writeFileSync(join(s.bin, "git"),
      "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\037' \"$a\" >> " + q(s.log) + "; done; echo >> " + q(s.log) + "\n" +
      "case \"$*\" in *--absolute-git-dir*) ;; *) if [ -e " + q(mark) + " ]; then printf 'gitdir: %s\\n' " + q(join(L.other, ".git/worktrees/x")) + " > " + q(join(L.wt, ".git")) + "; fi;; esac\n" +
      q(real) + " \"$@\"; rc=$?\ncase \"$*\" in *--absolute-git-dir*) : > " + q(mark) + ";; esac\nexit $rc\n");
    chmodSync(join(s.bin, "git"), 0o755);
    const r = spawnSync("python3", ["-I", SC, "sandbox-run", L.wt, tmp, JSON.stringify(["git", "rev-parse", "--git-dir"]), "{}"], { encoding: "utf8", env: Object.assign({}, process.env, { PATH: s.bin + ":" + process.env.PATH }) });
    const calls = readFileSync(s.log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1));
    const i = calls.findIndex((c) => c.includes("--absolute-git-dir"));
    assert.ok(i >= 0, "no check call");
    for (const c of calls.slice(i + 1)) {
      const k = c.indexOf("-C");
      if (k >= 0 && c[k + 1] === L.wt && !c.includes("--absolute-git-dir")) assert.ok(c.some((a) => a.startsWith("--git-dir=")), "unbound git call after the check: " + c.join(" "));
    }
    const out = r.stdout + r.stderr;
    assert.ok(!out.includes(L.other), "the other repo reached the run: " + out);
    // the run either started in the checked repo (git saw the copy's admin dir) or stopped before any test ran
    if (r.status === 0) assert.match(out, new RegExp(join(L.repo, ".git", "worktrees").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), out);
    else assert.match(out, /sandbox unavailable|fleet gitdir check/, out);
    assert.ok(good.length > 0);
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});
