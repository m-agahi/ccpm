// max 8.10.27 (yaadgaar #201): nothing checked a fleet worktree's `.git` gitfile. A role agent (the coder
// and the test writers keep Write, Edit and Bash) can write <worktree>/.git, and a `gitdir:` line that names
// another repo turns every later git read of a program to that repo: HEAD, the config, the tracked files, the
// diffs and the scratch `worktree add`.
//
// Now every program that runs git in a worktree calls fleet_gitdir(<worktree>) before its first git call. The
// block between FLEET_GITDIR_BEGIN and FLEET_GITDIR_END is the same bytes in each program (programs run as
// python3 -I <file>, so no shared module can be imported; the resource-cap prologue is copied the same way).
// - A fleet worktree <repo>/.claude/worktrees/fleet-<key>/main: its git dir must be <common>/worktrees/main[N]
//   (git adds N when `main` is taken by another fleet run), its gitdir file must name <worktree>/.git and its
//   commondir must be the repo's common dir.
// - Any other path (a main checkout, as the tests use): only a real .git dir that git reads passes.
// - A symlinked .git, or one that is not a real dir or a regular file, is refused (security review of #201).
// - The checked dir is bound: every later git call in the worktree passes --git-dir and --work-tree (fleet_git_c).
// - GIT_DIR and the other git env vars that override the .git file are dropped first.
// A mismatch exits 3 with "fleet gitdir check:" on stderr. In the engine, a failed program relay whose reason
// carries that mark stops as safety at the new integrity gate.
//
// Run: node --test plugins/max/tests/v81027_gitdir.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, realpathSync, symlinkSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, SOURCE, ARGS, happy, run, sh, spawnSync } from "./harness.mjs";

const MARK = "fleet gitdir check:";
const BLOCK_RE = /\n# FLEET_GITDIR_BEGIN\n[\s\S]*?\n# FLEET_GITDIR_END\n/;
const PROGRAMS = [
  "branch_scan", "callers", "changed_defs", "clippy_check", "cover_diff", "fleet_scan", "format_files", "hasher",
  "hook_surface", "mutants", "orch_scan", "parked", "plan_files", "plan_hash", "plan_ref", "plan_ref_write",
  "pr_convention", "pr_state", "precommit_ids", "probe_scan", "push", "read_state", "review_paths", "ruleset_surface",
  "runner_cfg", "runtime_docs", "scratch_copy", "script_check", "sec_scan", "state_write", "suite_run", "test_db_decl",
  "tf_gate", "verify_since",
];
const src = (n) => readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8");
const BLOCK = BLOCK_RE.exec(src("hasher"))[0];

// a repo with one commit, a fleet worktree made by `git worktree add`, and a second repo
function layout() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "r201-")));
  const repo = join(d, "repo");
  const other = join(d, "other");
  for (const r of [repo, other]) {
    mkdirSync(r);
    sh(r, "git", "init", "-q", "-b", "master");
    sh(r, "git", "config", "user.email", "t@example.com");
    sh(r, "git", "config", "user.name", "t");
    sh(r, "git", "config", "commit.gpgsign", "false");
    writeFileSync(join(r, "a.txt"), r === repo ? "repo\n" : "other\n");
    sh(r, "git", "add", "-A");
    sh(r, "git", "commit", "-qm", "c");
  }
  const add = (r, key, leaf = "main", detach) => {
    const wt = join(r, ".claude/worktrees/fleet-" + key + "/" + leaf);
    if (detach) {
      // the engine's re-plan worktree: <root>/replan-<n>, detached at the plan commit
      sh(r, "git", "-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", wt, "HEAD");
      return wt;
    }
    mkdirSync(join(r, ".claude/worktrees/fleet-" + key), { recursive: true });
    sh(r, "git", "-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "-b", "fleet/" + key, wt);
    return wt;
  };
  return { d, repo, other, add, wt: add(repo, "y1-t"), sha: sh(repo, "git", "rev-parse", "HEAD").trim() };
}

// fleet_gitdir(<path>) as the block defines it, run on its own
function check(path, env) {
  const code = BLOCK + "import sys\nprint(fleet_gitdir(sys.argv[1]))\n";
  return spawnSync("python3", ["-I", "-c", code, path], { encoding: "utf8", env: Object.assign({}, process.env, env || {}) });
}
const passes = (r, gd) => {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), gd);
};
const refused = (r) => {
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /^fleet gitdir check: /m);
};

test("8.10.27 #201: the FLEET_GITDIR block is the same bytes in each program that runs git in a worktree, and each calls it", () => {
  const carriers = readdirSync(SCRIPTS_SRC).filter((f) => f.endsWith(".py") && src(f.slice(0, -3)).includes("# FLEET_GITDIR_BEGIN")).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(carriers, [...PROGRAMS].sort());
  for (const n of PROGRAMS) {
    const s = src(n);
    assert.equal(s.split("# FLEET_GITDIR_BEGIN").length, 2, n);
    assert.equal(BLOCK_RE.exec(s)[0], BLOCK, n);
    // after the resource caps and the self hash (tests/v4_s1)
    assert.ok(s.indexOf("_PROG = {'name': None") < s.indexOf("# FLEET_GITDIR_BEGIN"), n);
    assert.match(s.slice(s.indexOf("# FLEET_GITDIR_END")), /\n *fleet_gitdir\(wt\)\n/, n);
    // every git call in the worktree goes through fleet_git_c (a plain -C <worktree> would read .git again)
    const tail = s.slice(s.indexOf("# FLEET_GITDIR_END"));
    assert.doesNotMatch(tail, /'-C', wt\b|\['-C', cwd\]/, n);
  }
});

test("8.10.27 #201: a fleet worktree made by git worktree add passes, a second fleet run's main1 too", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    passes(check(L.wt), join(L.repo, ".git/worktrees/main"));
    const wt2 = L.add(L.repo, "y2-u");
    passes(check(wt2), join(L.repo, ".git/worktrees/main1"));
    // git's relative links (worktree.useRelativePaths) resolve the same way
    writeFileSync(join(wt2, ".git"), "gitdir: ../../../../.git/worktrees/main1\n");
    writeFileSync(join(L.repo, ".git/worktrees/main1/gitdir"), "../../../.claude/worktrees/fleet-y2-u/main/.git\n");
    passes(check(wt2), join(L.repo, ".git/worktrees/main1"));
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.27 #201: a main checkout passes (a .git dir); a fleet run started from a linked worktree passes", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    passes(check(L.repo), join(L.repo, ".git"));
    const lw = join(L.d, "lw");
    sh(L.repo, "git", "worktree", "add", "-q", "-b", "lw", lw);
    // a fleet run started from that linked worktree: its common dir is the main repo's .git
    const wt = L.add(lw, "y3-v");
    passes(check(wt), join(L.repo, ".git/worktrees/main1"));
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// security review of #201 (M2): outside the fleet layout no trusted repo root names the common dir
test("8.10.27 #201 review: a .git file outside the fleet layout is refused, a real linked worktree and a built worktrees/<x> dir too", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const lw = join(L.d, "lw");
    sh(L.repo, "git", "worktree", "add", "-q", "-b", "lw", lw);
    refused(check(lw));
    // an attacker-built <x>/worktrees/y whose gitdir names lw/.git back and whose commondir is another repo
    const fake = join(L.d, "fake/worktrees/y");
    mkdirSync(fake, { recursive: true });
    writeFileSync(join(fake, "gitdir"), join(lw, ".git") + "\n");
    writeFileSync(join(fake, "commondir"), join(L.other, ".git") + "\n");
    writeFileSync(join(fake, "HEAD"), readFileSync(join(L.repo, ".git/worktrees/lw/HEAD")));
    writeFileSync(join(lw, ".git"), "gitdir: " + fake + "\n");
    refused(check(lw));
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// security review of #201 (H1): a symlinked .git took the dir path and skipped the back-check
test("8.10.27 #201 review: a symlinked .git is refused (to a sibling run's git dir, to a gitfile, in a main checkout)", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    L.add(L.repo, "y2-u");
    rmSync(join(L.wt, ".git"));
    symlinkSync(join(L.repo, ".git/worktrees/main1"), join(L.wt, ".git"));
    refused(check(L.wt));
    rmSync(join(L.wt, ".git"));
    writeFileSync(join(L.d, "gf"), "gitdir: " + join(L.repo, ".git/worktrees/main") + "\n");
    symlinkSync(join(L.d, "gf"), join(L.wt, ".git"));
    refused(check(L.wt));
    const mc = join(L.d, "mc");
    mkdirSync(mc);
    symlinkSync(join(L.other, ".git"), join(mc, ".git"));
    refused(check(mc));
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.27 #201: a forged .git file is refused: another repo, another repo's worktree, a sibling fleet run, a git dir path", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const owt = L.add(L.other, "y9-z");
    const sib = L.add(L.repo, "y2-u");
    for (const target of [join(L.other, ".git"), join(L.other, ".git/worktrees/main"), join(L.repo, ".git/worktrees/main1"), join(L.repo, ".git")]) {
      writeFileSync(join(L.wt, ".git"), "gitdir: " + target + "\n");
      refused(check(L.wt));
    }
    // no .git at all: git would find <repo>/.git above the worktree
    rmSync(join(L.wt, ".git"));
    refused(check(L.wt));
    // a main checkout whose .git file names another repo's worktree
    writeFileSync(join(owt, ".git"), "gitdir: " + join(L.repo, ".git/worktrees/main1") + "\n");
    refused(check(owt));
    assert.ok(sib);
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.27 #201: GIT_DIR and the other override env vars are dropped before the check", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const env = { GIT_DIR: join(L.other, ".git"), GIT_WORK_TREE: L.other, GIT_COMMON_DIR: join(L.other, ".git"), GIT_INDEX_FILE: join(L.other, ".git/index") };
    passes(check(L.wt, env), join(L.repo, ".git/worktrees/main"));
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// each program's arguments, enough to reach its first git call
function argsOf(n, L, scratch) {
  const S = L.sha;
  const T = sh(L.repo, "git", "rev-parse", "HEAD^{tree}").trim();
  const wt = L.wt;
  return {
    branch_scan: [wt, "master", "y1", "{}"],
    callers: [wt, "p.md", "[]", "5", "[]"],
    changed_defs: [wt, T, T, "[]"],
    clippy_check: [wt, S, "[]", join(scratch, "work")],
    cover_diff: [wt, S, S, "pytest", "{}", "[]"],
    fleet_scan: [wt, "master", S],
    format_files: [wt, "[]", "[]", scratch, "60"],
    hasher: [wt, "[]", "", scratch],
    hook_surface: [wt, "HEAD", "[]"],
    mutants: [wt, S, S, "pytest", "{}", "[]"],
    orch_scan: [wt, "gh", "o/r", "1", S, "master"],
    parked: ["park", wt, "p.md", scratch, "n1"],
    plan_files: [wt, S],
    plan_hash: [wt, "HEAD", "a.txt"],
    plan_ref: [wt, "y1", "meta"],
    plan_ref_write: [wt, "refs/fleet/y1/plan", S, "p.md", scratch, "1", "0".repeat(64), "[]"],
    pr_convention: [wt, "-", "-", "master"],
    pr_state: ["fetch", wt, "fleet/y1-t", S, "1".repeat(40), "2".repeat(40)],
    precommit_ids: [wt, "HEAD"],
    // 9.0.28 (yaadgaar #263)
    probe_scan: [wt, S, S, "[]"],
    push: ["probe", wt, "origin/master", "fleet/y1-t"],
    read_state: [wt, "refs/fleet/y1/state"],
    review_paths: [wt, S, S],
    ruleset_surface: [wt, "-", "-", "master"],
    runner_cfg: ["{}", wt],
    runtime_docs: [wt, "master"],
    scratch_copy: ["make", wt],
    script_check: [wt, "[]"],
    sec_scan: [wt, S, S, "[]", "null", "img"],
    state_write: [wt, "refs/fleet/y1/state", scratch, "1", "0".repeat(64), "[]"],
    suite_run: [wt, T, "true", "{}"],
    test_db_decl: [wt, "master"],
    tf_gate: [wt, "master", S, "git@github.com:o/r.git"],
    verify_since: [wt, S, "p.md"],
  }[n];
}

test("8.10.27 #201: each program refuses a fleet worktree whose .git names another repo, before any git read", { skip: !HAVE_PY }, () => {
  const L = layout();
  const scratch = join(L.repo, ".claude/worktrees/fleet-y1-t/scratch");
  mkdirSync(scratch, { recursive: true });
  try {
    writeFileSync(join(L.wt, ".git"), "gitdir: " + join(L.other, ".git") + "\n");
    for (const n of PROGRAMS) {
      const a = argsOf(n, L, scratch);
      assert.ok(a, n);
      const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, n + ".py"), ...a], { encoding: "utf8", timeout: 60000 });
      assert.equal(r.status, 3, n + ": " + r.stdout + r.stderr);
      assert.match(r.stderr, /^fleet gitdir check: .*\.git names .*\/other\/\.git, not its own git dir$/m, n);
      assert.equal(r.stdout, "", n);
    }
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.27 #201: programs still run on a real fleet worktree (plan_hash, hasher, review_paths, test_db_decl)", { skip: !HAVE_PY }, () => {
  const L = layout();
  const scratch = join(L.repo, ".claude/worktrees/fleet-y1-t/scratch");
  mkdirSync(scratch, { recursive: true });
  try {
    for (const n of ["plan_hash", "hasher", "review_paths", "test_db_decl"]) {
      const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, n + ".py"), ...argsOf(n, L, scratch)], { encoding: "utf8", timeout: 60000 });
      assert.equal(r.status, 0, n + ": " + r.stderr);
      assert.equal(JSON.parse(r.stdout).program.name, n);
    }
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

test("8.10.27 #201: STOP_GATES names integrity", () => {
  const g = JSON.parse(/const STOP_GATES = (\[[^\]]*\]);/.exec(SOURCE)[1]);
  assert.ok(g.includes("integrity"));
});

test("8.10.27 #201: a failed program relay with the gitdir mark stops as safety at gate integrity", async () => {
  const s = happy();
  s["hasher:pre-writers:r1"] = { status: "failed", reason: MARK + " /r/.claude/worktrees/fleet-y42-add-thing/main's .git names /x/.git, not its own git dir\n", fingerprint: { head: "", tree: "" } };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "failed");
  assert.equal(out.result.stop_class, "safety");
  assert.equal(out.result.stop_gate, "integrity");
  assert.match(out.result.reason, /^hasher:pre-writers:r1: a program's gitdir check refused the worktree/);
  assert.doesNotMatch(out.result.reason, /\/x\/\.git/);
});

test("8.10.27 #201: the mark in an ok relay, or in a role agent's reason, does not pick the integrity gate", async () => {
  const s = happy();
  s["role:fleet-coder:r1"] = Object.assign({}, s["role:fleet-coder:r1"], { status: "failed", reason: MARK + " x" });
  const out = await run(s, ARGS);
  assert.notEqual(out.result.stop_gate, "integrity");
  const t = happy();
  t["hasher:pre-writers:r1"] = Object.assign({}, t["hasher:pre-writers:r1"], { reason: MARK + " x" });
  const out2 = await run(t, ARGS);
  assert.notEqual(out2.result.stop_gate, "integrity");
});

// security review of #201 (M3): check-then-use. git reads <worktree>/.git again on every call, so the checked dir
// is bound: a stub git rewrites .git to the other repo right after the check; every later git call in the
// worktree must carry --git-dir=<checked dir> --work-tree=<worktree>, and plan_hash still reads this repo
test("8.10.27 #201 review: after the check every git call in the worktree is bound to the checked git dir", { skip: !HAVE_PY }, () => {
  const L = layout();
  const scratch = join(L.repo, ".claude/worktrees/fleet-y1-t/scratch");
  mkdirSync(scratch, { recursive: true });
  const bin = join(L.d, "bin");
  mkdirSync(bin);
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const log = join(L.d, "git.log");
  const mark = join(L.d, "checked");
  const q = (x) => "'" + x.replace(/'/g, "'\\''") + "'";
  writeFileSync(join(bin, "git"),
    "#!/bin/sh\n" +
    "for a in \"$@\"; do printf '%s\\037' \"$a\" >> " + q(log) + "; done; echo >> " + q(log) + "\n" +
    // the first git call after the check finds .git rewritten to the other repo
    "if [ -e " + q(mark) + " ]; then printf 'gitdir: %s\\n' " + q(join(L.other, ".git")) + " > " + q(join(L.wt, ".git")) + "; fi\n" +
    q(real) + " \"$@\"; rc=$?\n" +
    "case \"$*\" in *--absolute-git-dir*) : > " + q(mark) + ";; esac\n" +
    "exit $rc\n");
  chmodSync(join(bin, "git"), 0o755);
  const gd = join(L.repo, ".git/worktrees/main");
  const good = "gitdir: " + gd + "\n";
  const bound = new Set();
  const env = Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH });
  try {
    for (const n of PROGRAMS) {
      writeFileSync(join(L.wt, ".git"), good);
      rmSync(mark, { force: true });
      writeFileSync(log, "");
      spawnSync("python3", ["-I", join(SCRIPTS_SRC, n + ".py"), ...argsOf(n, L, scratch)], { encoding: "utf8", timeout: 120000, env });
      const calls = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1));
      const i = calls.findIndex((c) => c.includes("--absolute-git-dir"));
      assert.ok(i >= 0, n + ": no check call");
      for (const c of calls.slice(i + 1)) {
        const k = c.indexOf("-C");
        if (k < 0 || c[k + 1] !== L.wt) continue;
        assert.ok(c.includes("--git-dir=" + gd) && c.includes("--work-tree=" + L.wt), n + ": unbound git call " + c.join(" "));
        bound.add(n);
      }
    }
    // the dummy arguments still reach git calls in the worktree in most programs
    assert.ok(bound.size >= 20, "bound calls seen in " + [...bound].join(", "));
    writeFileSync(join(L.wt, ".git"), good);
    rmSync(mark, { force: true });
    const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, "plan_hash.py"), L.wt, "HEAD", "a.txt"], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).blob, sh(L.repo, "git", "rev-parse", "HEAD:a.txt").trim());
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// PR #185 review B1: replan() makes <repo>/.claude/worktrees/fleet-<key>/replan-<n> (admin dir replan-<n>[N]), and
// planAndAudit and commitPlanAndRef run programs there: real programs on a real re-plan worktree
test("8.10.27 #201 review B1: a re-plan worktree fleet-<key>/replan-<n> passes, in the helper and in real programs", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const rp = L.add(L.repo, "y1-t", "replan-1", true);
    passes(check(rp), join(L.repo, ".git/worktrees/replan-1"));
    // a second run's replan-1: git names its admin dir replan-11
    const rp2 = L.add(L.repo, "y2-u", "replan-1", true);
    passes(check(rp2), join(L.repo, ".git/worktrees/replan-11"));
    const scratch = join(L.repo, ".claude/worktrees/fleet-y1-t/scratch");
    mkdirSync(scratch, { recursive: true });
    const runs = {
      plan_hash: [rp, "HEAD", "a.txt"],
      hasher: [rp, "[]", "", scratch],
      hook_surface: [rp, "HEAD", "[]"],
      runner_cfg: ["{}", rp],
      pr_convention: [rp, "-", "-", "master"],
      ruleset_surface: [rp, "-", "-", "master"],
      plan_ref: [rp, "y1", "meta"],
    };
    for (const [n, a] of Object.entries(runs)) {
      const r = spawnSync("python3", ["-I", join(SCRIPTS_SRC, n + ".py"), ...a], { encoding: "utf8", timeout: 120000 });
      assert.doesNotMatch(r.stderr, /fleet gitdir check/, n + ": " + r.stderr);
      assert.notEqual(r.status, 3, n + ": " + r.stderr);
    }
    // a re-plan worktree whose .git names the other run's replan dir, or a leaf the engine never makes, is refused
    writeFileSync(join(rp, ".git"), "gitdir: " + join(L.repo, ".git/worktrees/replan-11") + "\n");
    refused(check(rp));
    const odd = L.add(L.repo, "y3-v", "replan-x", true);
    refused(check(odd));
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// PR #185 review: parked.py beat <worktree> (the hasher's heartbeat) checks and binds the worktree too
test("8.10.27 #201 review: parked.py beat checks the worktree's .git and binds its git call", { skip: !HAVE_PY }, () => {
  const L = layout();
  try {
    const beat = () => spawnSync("python3", ["-I", join(SCRIPTS_SRC, "parked.py"), "beat", L.wt, "y1", "n1-aaaaaa"], { encoding: "utf8" });
    let r = beat();
    assert.equal(r.status, 0, r.stderr);
    const src = readFileSync(join(SCRIPTS_SRC, "parked.py"), "utf8");
    assert.match(src, /'git', '-c', 'core\.fsmonitor=false', \*fleet_git_c\(repo\), 'rev-parse', '--git-common-dir'/);
    writeFileSync(join(L.wt, ".git"), "gitdir: " + join(L.other, ".git") + "\n");
    r = beat();
    refused(r);
  } finally {
    rmSync(L.d, { recursive: true, force: true });
  }
});

// rebase onto #183 (8.10.26): the hasher's new git calls (the sh -c hook config read, the for-each-ref and cat-file
// tag chain) all go through GIT, which carries fleet_git_c(wt); no git spawn in the hasher bypasses it
test("8.10.27 #201: every git spawn in hasher.py goes through GIT (fleet_git_c(wt))", () => {
  const s = src("hasher");
  const tail = s.slice(s.indexOf("# FLEET_GITDIR_END"));
  assert.match(tail, /\nGIT = \['git', '-c', 'core\.fsmonitor=false', \*fleet_git_c\(wt\)\]\n/);
  const spawns = tail.match(/subprocess\.(run|Popen|check_output)\([^\n]*/g) || [];
  const git = spawns.filter((x) => /\bGIT\b|\bnh \+|'git'|"git"/.test(x));
  for (const x of git) assert.match(x, /^subprocess\.\w+\((GIT|nh) \+/, x);
  assert.ok(git.length >= 8, "git spawns found: " + git.length);
  for (const k of ["'for-each-ref', '--format=%(refname) %(objectname)'", "'cat-file', 'tag'"]) assert.ok(tail.includes(k), k);
});
