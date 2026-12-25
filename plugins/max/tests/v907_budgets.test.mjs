// max 9.0.7 (yaadgaar #126 car 7, design 3.2): the budgets.
// - The run cap of output tokens (RUN_BUDGET 1,500,000, policy run_budget) is checked at every state entry
//   (enter(), not DONE, STOP or CONFIRM) and on every loop-back edge (edge(), after the fingerprint), on top of
//   the named sites of 8.5.6/8.7.0. A hit is safety at gate budget.
// - Loop-backs per run: 12 (every edge() call counts, replan.build and ci.rerun included). The 13th stops,
//   safety at gate budget. The count is per run (state.loop), like the token count: a resume starts it again.
// - Report-only (a `warning:` gate line, once per cap; never a stop): the group token caps (plan 500,000, build
//   1,000,000, ship 500,000), the group agent caps (plan 40, build 80, ship 40) and the wall time (360 min), each
//   checked on a loop-back edge only, for the group of the edge's source state. A forward edge never checks them.
// - The agent cap of 100 (MAX_AGENTS, reserve()) stays the only agent stop. Tail agents (ADR-1291) stay outside
//   it and outside the group counts.
// - Wall time: parked.py claim prints claimed_at (the lock's started); state_write.py prints claimed_at and
//   elapsed_s (now minus the lock's started, read from <git-common-dir>/fleet/locks/<task>.json, task from the
//   state ref). Both under the program digest: an elapsed_s off its digest is the digest safety stop. The script
//   uses elapsed_s only when claimed_at is this run's claim.
//
// Run: node --test plugins/max/tests/v907_budgets.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ARGS, CSHA, PB, HASHES, HASHES_FLAT, H, FP_K1, FP_K2, FP_M3, SCRIPTS_SRC, SOURCE, K, happy, run, runOne, inputsOf, stateJsonOf, lockOut, relayDigestOf, programOf, sha256, noUnscripted } from "./harness.mjs";

const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const GITBIN = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const ENV = { PATH: dirname(GITBIN) + ":/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
const prog = (name, ...a) => {
  const r = spawnSync(PY, ["-I", join(SCRIPTS_SRC, name + ".py")].concat(a), { encoding: "utf8", env: ENV, timeout: 20000 });
  return { status: r.status, stderr: r.stderr, out: r.status === 0 && r.stdout.trim() ? JSON.parse(r.stdout.trim().split("\n").pop()) : null };
};
const stamp = (t) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

function repo() {
  const root = mkdtempSync(join(tmpdir(), "fleet-907-"));
  const r = join(root, "main");
  const git = (...a) => {
    const x = spawnSync(GITBIN, ["-C", r].concat(a), { encoding: "utf8", env: Object.assign({ HOME: root, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }, ENV) });
    assert.equal(x.status, 0, a.join(" ") + ": " + x.stderr);
    return x.stdout.trim();
  };
  mkdirSync(r);
  git("init", "-q", "-b", "main");
  writeFileSync(join(r, "a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  mkdirSync(join(root, "scratch"));
  return { root, repo: r, git, lock: (t) => join(r, ".git", "fleet", "locks", t + ".json"), done: () => rmSync(root, { recursive: true, force: true }) };
}
// a run-state write of {"a":1} to refs/fleet/<task>/state through state_write.py
function stateWrite(t, task) {
  const msg = '{"a":1}\n';
  const b64 = Buffer.from(msg, "utf8").toString("base64");
  const dir = join(t.root, "scratch", "c-" + Math.random().toString(36).slice(2));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "0.b64"), b64);
  return prog("state_write", t.repo, "refs/fleet/" + task + "/state", dir, "1", sha256(msg), JSON.stringify([{ i: 0, sha256: sha256(b64) }]));
}
const digestOf = relayDigestOf;

// ---------------------------------------------------------------- the programs

test("9.0.7 #126 car 7: parked.py claim prints claimed_at, the lock's started, under its digest; a re-claim keeps it; a held lock gives null", () => {
  const t = repo();
  try {
    const a = prog("parked", "claim", t.repo, "y41", "n1-aaaaaa", "build");
    assert.equal(a.status, 0, a.stderr);
    assert.equal(a.out.claimed, true);
    const j = JSON.parse(readFileSync(t.lock("y41"), "utf8"));
    assert.match(a.out.claimed_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(a.out.claimed_at, j.started);
    assert.deepEqual(K("parked:claim"), ["claimed", "again", "stale", "held_by", "lock", "claimed_at", "args"]);
    assert.equal(a.out.digest, digestOf(a.out, K("parked:claim")));
    // the same nonce claims again: the start of the run stays
    const old = Object.assign({}, j, { started: "2026-01-02T03:04:05Z" });
    writeFileSync(t.lock("y41"), JSON.stringify(old));
    const b = prog("parked", "claim", t.repo, "y41", "n1-aaaaaa", "build");
    assert.equal(b.out.again, true);
    assert.equal(b.out.claimed_at, "2026-01-02T03:04:05Z");
    // another run holds it: nothing claimed, no claimed_at
    const c = prog("parked", "claim", t.repo, "y41", "n2-bbbbbb", "build");
    assert.equal(c.out.claimed, false);
    assert.equal(c.out.claimed_at, null);
  } finally {
    t.done();
  }
});

test("9.0.7 #126 car 7: state_write.py prints claimed_at and elapsed_s from the task's run lock, under its digest", () => {
  const t = repo();
  try {
    // no lock: both null, the write still lands
    const n = stateWrite(t, "y42");
    assert.equal(n.status, 0, n.stderr);
    assert.equal(n.out.claimed_at, null);
    assert.equal(n.out.elapsed_s, null);
    assert.equal(n.out.state_sha, t.git("rev-parse", "refs/fleet/y42/state"));
    assert.deepEqual(K("state_write"), ["head", "state_sha", "claimed_at", "elapsed_s"]);
    assert.equal(n.out.digest, digestOf(n.out, K("state_write")));
    // a lock claimed 90 minutes ago: elapsed_s from its started (the task comes from the state ref)
    assert.equal(prog("parked", "claim", t.repo, "y42", "n1-aaaaaa", "build").status, 0);
    const j = JSON.parse(readFileSync(t.lock("y42"), "utf8"));
    const t0 = Math.floor(Date.now() / 1000) - 5400;
    writeFileSync(t.lock("y42"), JSON.stringify(Object.assign(j, { started: stamp(t0) })));
    const w = stateWrite(t, "y42");
    assert.equal(w.status, 0, w.stderr);
    assert.equal(w.out.claimed_at, stamp(t0));
    assert.ok(Number.isSafeInteger(w.out.elapsed_s) && w.out.elapsed_s >= 5400 && w.out.elapsed_s < 5400 + 120, String(w.out.elapsed_s));
    assert.equal(w.out.digest, digestOf(w.out, K("state_write")));
    // another task's lock is not this one's
    const o = stateWrite(t, "y43");
    assert.equal(o.out.elapsed_s, null);
    // a lock from the future (over 5 min ahead), a malformed one, a symlink: null, never a guess
    writeFileSync(t.lock("y42"), JSON.stringify(Object.assign(j, { started: stamp(Math.floor(Date.now() / 1000) + 3600) })));
    assert.equal(stateWrite(t, "y42").out.elapsed_s, null);
    writeFileSync(t.lock("y42"), "{not json");
    const m = stateWrite(t, "y42");
    assert.equal(m.status, 0, m.stderr);
    assert.deepEqual([m.out.claimed_at, m.out.elapsed_s], [null, null]);
    // a directory or a FIFO at the lock path: null, never an exit after the ref moved, never a block
    rmSync(t.lock("y42"));
    mkdirSync(t.lock("y42"));
    const d = stateWrite(t, "y42");
    assert.equal(d.status, 0, d.stderr);
    assert.deepEqual([d.out.claimed_at, d.out.elapsed_s], [null, null]);
    rmSync(t.lock("y42"), { recursive: true });
    assert.equal(spawnSync("mkfifo", [t.lock("y42")]).status, 0);
    const f = stateWrite(t, "y42");
    assert.equal(f.status, 0, f.stderr);
    assert.deepEqual([f.out.claimed_at, f.out.elapsed_s], [null, null]);
    rmSync(t.lock("y42"));
    writeFileSync(join(t.root, "elsewhere.json"), JSON.stringify(Object.assign(j, { started: stamp(t0) })));
    symlinkSync(join(t.root, "elsewhere.json"), t.lock("y42"));
    const s = stateWrite(t, "y42");
    assert.equal(s.status, 0, s.stderr);
    assert.deepEqual([s.out.claimed_at, s.out.elapsed_s], [null, null]);
  } finally {
    t.done();
  }
});

test("9.0.7 #126 car 7: state_write.py in a fleet worktree reads the lock of the repo's common git dir", () => {
  const t = repo();
  try {
    const wt = join(t.repo, ".claude", "worktrees", "fleet-y44-x", "main");
    t.git("worktree", "add", "-q", "-b", "fleet/y44-x", wt);
    mkdirSync(join(dirname(wt), "scratch"));
    assert.equal(prog("parked", "claim", t.repo, "y44", "n1-aaaaaa", "build").status, 0);
    const msg = '{"a":1}\n';
    const b64 = Buffer.from(msg, "utf8").toString("base64");
    const dir = join(dirname(wt), "scratch", "c");
    mkdirSync(dir);
    writeFileSync(join(dir, "0.b64"), b64);
    const w = prog("state_write", wt, "refs/fleet/y44/state", dir, "1", sha256(msg), JSON.stringify([{ i: 0, sha256: sha256(b64) }]));
    assert.equal(w.status, 0, w.stderr);
    assert.equal(w.out.claimed_at, JSON.parse(readFileSync(t.lock("y44"), "utf8")).started);
    assert.ok(Number.isSafeInteger(w.out.elapsed_s) && w.out.elapsed_s >= 0 && w.out.elapsed_s < 120, String(w.out.elapsed_s));
  } finally {
    t.done();
  }
});

// ---------------------------------------------------------------- the guard: enter(), edge(), reserve()

const pick = (head, end) => {
  const i = SOURCE.indexOf(head);
  assert.ok(i >= 0, head);
  return SOURCE.slice(i, SOURCE.indexOf(end, i) + end.length);
};
// the machine and its budgets out of the source, over a state the test sets
function machine(st) {
  const calls = [];
  const state = Object.assign(
    { at: null, stopLog: [], safety: null, seen: {}, options: null, runBudget: null, launch: "build", refreezeLog: [], prUpdated: false, pendingReplanRef: null, parkDirty: false, buildRef: null, planRef: null, agents: 0, pathChecks: 0, census: 0, buildResets: 0, tail: 0, lock: null, gateLog: [] },
    { loop: { replans: 0, loopbacks: 0, tok: { plan: 0, build: 0, ship: 0 }, agents: { plan: 0, build: 0, ship: 0 }, capAt: 0, elapsed: null, warned: [] } },
    st,
  );
  const halt = (...a) => {
    calls.push(["halt"].concat(a));
    throw new Error("halt: " + a[2]);
  };
  const gate = (m) => (state.gateLog.push(m), calls.push(["gate", m]));
  const log = (m) => calls.push(["log", m]);
  const src =
    pick("\nconst STATES = [", "\n];\n") + pick("\nconst EDGES = {", "\n};\n") + pick("\nconst GROUP = {", "\n};\n") + pick("\nconst GROUP_TOKENS = ", ";\n") + pick("\nconst GROUP_AGENTS = ", ";\n") +
    pick("\nconst RUN_WALL_MINUTES = ", ";\n") + pick("\nconst MAX_LOOPBACKS = ", ";\n") + pick("\nconst PR_UPDATED_WHY = ", ";\n") + pick("\nfunction resumeBlock(", "\n}\n") + pick("\nconst budgetHandle = ", ";\n") + pick("\nfunction enter(", "\n}\n") + pick("\nfunction findingsFp(", "\n}\n") + pick("\nconst FP_EDGES = ", ";\n") + pick("\nconst FP_COUNTER = ", ";\n") +
    pick("\nfunction edge(", "\n}\n") + pick("\nfunction budgetWarn(", "\n}\n") + pick("\nfunction spend(", "\n}\n") + pick("\nfunction capped(", "\n}\n") + pick("\nconst RUN_BUDGET = ", ";\n") +
    pick("\nfunction budgetStop(", "\n}\n") + pick("\nfunction reserve(", "\n}\n") + pick("\nconst O_DIRECT = ", ";\n") + pick("\nconst O_DROP = ", ";\n");
  const f = new Function("state", "TOK", "Stop", "halt", "gate", "log", "sha256Hex", "canonical", "MAX_AGENTS", src + "\nreturn { enter, edge, reserve, spend, capped };");
  const TOK = st.TOK || {};
  const m = f(state, TOK, TStop, halt, gate, log, sha256, (v) => JSON.stringify(v), 100);
  return Object.assign(m, { state, calls, TOK, halts: () => calls.filter((c) => c[0] === "halt"), warns: () => state.gateLog.filter((l) => /^warning: /.test(l)) });
}
class TStop extends Error {
  constructor(status, reason, from) {
    super(reason);
    Object.assign(this, { status, reason }, from || {});
  }
}
const throwsHalt = (fn, re) => assert.throws(fn, (e) => re.test(e.message), String(re));

test("9.0.7 #126 car 7: the run cap stops at every state entry but DONE, STOP and CONFIRM; under it nothing stops", () => {
  const states = pick("\nconst STATES = [", "\n];\n").match(/"[A-Z]+"/g).map((x) => JSON.parse(x));
  assert.equal(states.length, 19);
  for (const s of states) {
    const m = machine({ TOK: { opus: 1000000, sonnet: 500000 } });
    if (["DONE", "STOP", "CONFIRM"].indexOf(s) >= 0) {
      m.enter(s);
      assert.equal(m.state.at, s);
      assert.deepEqual(m.halts(), [], s);
    } else {
      throwsHalt(() => m.enter(s), /^halt: run budget: 1500000 output tokens of 1500000 spent before the [A-Z]+ state$/);
      assert.equal(m.halts()[0][1], "s");
      assert.equal(m.halts()[0][4], "budget");
      assert.equal(m.state.at, s);
    }
    const u = machine({ TOK: { opus: 1499999 } });
    u.enter(s);
    assert.deepEqual(u.halts(), [], s);
  }
  // the policy's run_budget replaces the default
  const p = machine({ TOK: { opus: 2000000 }, runBudget: 3000000 });
  p.enter("CODE");
  assert.deepEqual(p.halts(), []);
});

// review of #204 (main ruled): a new run-cap check (enter(), edge()) runs only where the stop has a handle, the test
// recoverOf uses: not with a run-state milestone and a dirty tree, not before the freeze with a dirty tree
// delta review of #204 (main ruled): the test is recoverOf's own (resumeBlock, shared), rerunOf and the relaxed lists aside
test("9.0.7 #126 car 7: the new run-cap checks skip every stop recoverOf could not resume (resumeBlock)", () => {
  const F = "f".repeat(64);
  const cases = [
    [{ dirty: null, milestone: null, freezeDigest: null }, true],
    [{ dirty: "tests", milestone: null, freezeDigest: null }, false],
    [{ dirty: "code", milestone: null, freezeDigest: F }, true],
    [{ dirty: "tests", milestone: null, freezeDigest: F }, false],
    [{ dirty: "code", milestone: null, freezeDigest: F, refreezeLog: [{ round: 1 }] }, false],
    [{ dirty: null, milestone: null, freezeDigest: F, refreezeLog: [{ round: 1 }] }, false],
    [{ dirty: "code", milestone: "pr_open", freezeDigest: F }, false],
    [{ dirty: null, milestone: "pr_open", freezeDigest: F }, true],
    [{ dirty: null, milestone: "pr_open", freezeDigest: F, prUpdated: true }, false],
    [{ dirty: null, milestone: "pr_open", freezeDigest: F, pendingReplanRef: { plan_ref: "x" } }, false],
    [{ launch: "plan", dirty: null, milestone: null, freezeDigest: null, parkDirty: true }, false],
    [{ launch: "plan", dirty: null, milestone: null, freezeDigest: null, parkDirty: false }, true],
    // rerunOf is no handle question (the re-run guard's own): a re-run still stops on the run cap
    [{ dirty: null, milestone: null, freezeDigest: null, rerunOf: "n0-0000000" }, true],
  ];
  for (const [st, stops] of cases) {
    for (const go of [(m) => m.enter("FREEZE"), (m) => m.edge("code.fix", 1)]) {
      const m = machine(Object.assign({ TOK: { opus: 1600000 }, at: "CODE" }, st));
      if (stops) throwsHalt(() => go(m), /^halt: run budget: /);
      else go(m);
      assert.equal(m.halts().length, stops ? 1 : 0, JSON.stringify(st));
    }
  }
});

test("9.0.7 #126 car 7: a forward state entry never checks a group cap, nor the wall time", () => {
  const m = machine({ TOK: { opus: 100 } });
  Object.assign(m.state.loop, { tok: { plan: 900000, build: 2000000, ship: 900000 }, agents: { plan: 99, build: 99, ship: 99 }, elapsed: 99999 });
  for (const s of ["PLAN", "SEAL", "LOAD", "TESTS", "CODE", "COMMIT", "PUSH", "REVIEW", "CI"]) m.enter(s);
  assert.deepEqual(m.halts(), []);
  assert.deepEqual(m.warns(), []);
});

test("9.0.7 #126 car 7: edge() checks the run cap after the fingerprint, and a repeat stops first (guard order)", () => {
  const m = machine({ TOK: { opus: 1600000 }, at: "CODE" });
  const why = [];
  assert.throws(
    () => m.edge("code.fix", 2, { at: 2, hard: ["T"], findings: null, seen: [[1, sha256(JSON.stringify(["code.fix", ["T"]])).slice(0, 16), null]], stop: (w) => (why.push(w), assert.fail("site stop: " + w)) }),
    /site stop: no progress/,
  );
  assert.deepEqual(m.halts(), [], "the repeat stops before the budget is read");
  throwsHalt(() => m.edge("code.fix", 2), /^halt: run budget: 1600000 output tokens of 1500000 spent before the loop-back code\.fix round 2$/);
  assert.equal(m.halts()[0][4], "budget");
  assert.equal(m.state.at, "CODE", "the edge is not taken");
  assert.equal(m.state.loop.loopbacks, 0);
  // a round the budget stopped never joins seen (no edge line, so no earlier round for a resume to repeat)
  m.state.seen = {};
  throwsHalt(() => m.edge("code.fix", 2, { at: 2, hard: ["T2"], findings: null, stop: () => assert.fail("no repeat") }), /^halt: run budget: /);
  assert.deepEqual(m.state.seen, { "code.fix": [] });
  const ok = machine({ at: "CODE" });
  ok.edge("code.fix", 1, { at: 1, hard: ["T1"], findings: null, stop: () => assert.fail("no repeat") });
  assert.equal(ok.state.seen["code.fix"].length, 1);
  // a pending safety stop is thrown again before anything else
  const s = machine({ TOK: { opus: 1600000 }, stopLog: ["safety"], safety: { status: "failed", reason: "x", gate: null } });
  assert.throws(() => s.edge("code.fix", 9), (e) => e instanceof TStop && e.reason === "x" && e.cls === "safety");
  assert.deepEqual(s.halts(), []);
});

// review of #204 (main ruled): the loop-back cap ships report-only, like the group caps, until car 11 calibrates it
test("9.0.7 #126 car 7: 12 loop-backs per run; the 13th logs one warning: line and is taken (report-only), whatever the edge", () => {
  const m = machine({ at: "CODE" });
  const ids = ["code.fix", "code.fix", "tests.fix", "code.tests", "ci.rerun", "review.body", "ci.rewatch", "ci.update", "code.aug", "code.clippy", "replan.build", "review.code"];
  for (const id of ids) {
    m.state.at = EDGE_FROM(id);
    m.edge(id, 1);
  }
  assert.equal(m.state.loop.loopbacks, 12);
  assert.equal(m.calls.filter((c) => c[0] === "log").length, 12);
  assert.deepEqual(m.warns(), []);
  m.state.at = "CI";
  m.edge("ci.fix", 1);
  m.state.at = "CI";
  m.edge("ci.fix", 2);
  assert.deepEqual(m.halts(), []);
  assert.equal(m.state.loop.loopbacks, 14);
  assert.equal(m.state.at, "CODE", "the edge is taken");
  assert.deepEqual(m.warns(), ["warning: budget (report-only): the loop-back ci.fix round 1 is this run's 13th, over its cap of 12"]);
  assert.doesNotMatch(SOURCE, /loop-back cap " \+ MAX_LOOPBACKS/);
});
const EDGE_FROM = (id) => JSON.parse(pick("\nconst EDGES = {", "\n};\n").match(new RegExp('"' + id.replace(".", "\\.") + '": \\[("[A-Z ]+")'))[1]).split(" ")[0];

test("9.0.7 #126 car 7: a loop-back over a group cap logs one warning: line per cap and goes on (report-only); the source state's group only", () => {
  const m = machine({ at: "CODE" });
  m.state.loop.tok = { plan: 600000, build: 1000001, ship: 600000 };
  m.edge("code.fix", 1);
  assert.deepEqual(m.warns(), ["warning: budget (report-only): the build group spent 1000001 output tokens, over its cap of 1000000"]);
  m.edge("code.fix", 2);
  assert.equal(m.warns().length, 1, "once per cap");
  assert.deepEqual(m.halts(), []);
  m.state.loop.agents.build = 81;
  m.state.at = "COMMIT";
  m.edge("commit.hook", 3);
  assert.equal(m.warns()[1], "warning: budget (report-only): the build group ran 81 capped agents, over its cap of 80");
  // the ship group: its own caps
  m.state.at = "CI";
  m.edge("ci.rerun", 1);
  assert.equal(m.warns()[2], "warning: budget (report-only): the ship group spent 600000 output tokens, over its cap of 500000");
  // the plan group: tokens at the cap are not over it
  const p = machine({ at: "PLAN" });
  p.state.loop.tok.plan = 500000;
  p.state.loop.agents.plan = 40;
  p.edge("plan.audit", 1);
  assert.deepEqual(p.warns(), []);
  p.state.loop.agents.plan = 41;
  p.edge("plan.secret", 1);
  assert.deepEqual(p.warns(), ["warning: budget (report-only): the plan group ran 41 capped agents, over its cap of 40"]);
  // the gates row of the PR stats counts no warning: line
  assert.match(SOURCE, /\/\^\(warning:\|model used:\|fallback:\|infra:pr-stats\)\//);
});

test("9.0.7 #126 car 7: wall time is report-only on a loop-back, from the last checked run-state write; none read, no check", () => {
  const m = machine({ at: "REVIEW" });
  m.edge("review.code", 1);
  assert.deepEqual(m.warns(), []);
  m.state.loop.elapsed = 360 * 60 - 1;
  m.edge("review.code", 2);
  assert.deepEqual(m.warns(), []);
  m.state.loop.elapsed = 360 * 60;
  m.state.at = "CI";
  m.edge("ci.fix", 1);
  assert.deepEqual(m.warns(), ["warning: budget (report-only): the run is 360 min old at its last run-state write, at or over its wall time cap of 360 min"]);
  assert.deepEqual(m.halts(), []);
});

test("9.0.7 #126 car 7: spend() books output tokens and capped agents to the group of the state the run is in; tail agents count in neither cap", () => {
  const m = machine({});
  m.spend(10);
  assert.equal(m.state.loop.tok.plan, 10, "before INTAKE: the plan group");
  m.state.at = "TESTS";
  m.state.agents = 5;
  m.spend(20);
  assert.deepEqual([m.state.loop.tok.build, m.state.loop.agents.build], [20, 5]);
  m.state.at = "REVIEW";
  m.state.agents = 9;
  m.state.tail = 3;
  m.spend(5);
  assert.deepEqual([m.state.loop.tok.ship, m.state.loop.agents.ship], [5, 1]);
  m.state.at = "DONE";
  m.state.agents = 12;
  m.spend(7);
  assert.deepEqual(m.state.loop.tok, { plan: 10, build: 20, ship: 5 }, "after DONE: no group");
  assert.deepEqual(m.state.loop.agents, { plan: 0, build: 5, ship: 1 });
});

test("9.0.7 #126 car 7: the agent cap of 100 still stops a run whose groups are each under their own cap (ADR-1291 tail stays outside)", () => {
  const m = machine({ agents: 100, at: "CODE" });
  Object.assign(m.state.loop.agents, { plan: 35, build: 65 });
  throwsHalt(() => m.reserve(1, "code round 2"), /^halt: agent cap 100 reached: 100 dispatched, 1 more needed for code round 2$/);
  assert.equal(m.halts()[0][4], "cap");
  const t = machine({ agents: 140, tail: 41, at: "REVIEW" });
  t.reserve(1, "review 2");
  assert.deepEqual(t.halts(), []);
});

// ---------------------------------------------------------------- the run: wall time relays

const CL = "2026-12-01T00:00:00Z";
// a run-state write's relay, with elapsed_s; dig: the elapsed_s the digest covers (default: the same)
const stateOut = (prompt, es, dig, claimedAt) => {
  const r = { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40), claimed_at: claimedAt === undefined ? CL : claimedAt, elapsed_s: es, program: programOf("state_write"), file_sha256: programOf("state_write").sha256 };
  r.digest = relayDigestOf(Object.assign({}, r, { elapsed_s: dig === undefined ? es : dig }), K("state_write"));
  return r;
};
const claimAt = (s, at) => (s["infra:run-lock"] = (p) => lockOut(p, { claimed_at: at }));

test("9.0.7 #126 car 7: an elapsed_s outside its digest is a safety stop", async () => {
  const s = happy();
  claimAt(s, CL);
  s["infra:state:committed:r1"] = (p) => stateOut(p, 600, 60);
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "failed", out.result.reason);
  assert.equal(out.result.stop_class, "safety");
  assert.match(out.result.reason, /^infra:state:committed:r1: the relayed head and state object do not match the program's digest/);
});

test("9.0.7 #126 car 7: an elapsed_s that is not whole non-negative seconds, under a good digest, is a safety stop", async () => {
  for (const bad of [-1, 1.5, "60"]) {
    const s = happy();
    claimAt(s, CL);
    s["infra:state:committed:r1"] = (p) => stateOut(p, bad);
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "failed", JSON.stringify(bad) + ": " + out.result.reason);
    assert.equal(out.result.stop_class, "safety");
    assert.match(out.result.reason, /^infra:state:committed:r1: the program's elapsed_s .* is not a whole number of seconds/);
  }
});

// review v1 asks for a code change: the loop-back review.code after the committed, pushed and pr_open writes
function reviewLoop(es, claimedAt) {
  const CODE = { id: "R2", severity: "blocking", category: "correctness", file: "src/x.py", line: 3, summary: "empty input passes", evidence: "ran x" };
  const REV = (v, fs) => ({ status: "ok", reason: "x", verdict: v, findings: fs, touches_gate: false, checked: [] });
  const s = happy();
  const rs = s["hasher:pre-review:v1"];
  Object.assign(s, {
    "role:pr-review:v1": REV("changes_requested", [CODE]),
    "infra:review-paths:v2": { status: "ok", reason: "listed", changed_paths: ["src/x.py"] },
    "hasher:pre-review:v2": rs,
    "hasher:fp-post:pr-review:v2": rs,
    "infra:review-cleanup:v2": { status: "ok", reason: "clean" },
    "role:fleet-coder:r2": { status: "ok", reason: "done", changed_paths: ["src/x.py"], frozen_tests_red_at_start: true, suite_result: { command: "pytest", exit_code: 0 } },
    "hasher:post-coder:r2": { status: "ok", fingerprint: { head: CSHA(1), tree: "K2" }, hashes: HASHES },
    "role:fleet-code-judge:r2": { status: "ok", reason: "good", verdict: "approve", routed_findings: [], hash_check: { match: true, mismatched: [] }, suite_result: { exit_code: 0 } },
    "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: CSHA(1), tree: "K2" } },
    "infra:push:p2": (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha }),
    "role:fleet-pr-opener:p2": { status: "ok", reason: "updated", pr_url: "https://github.com/o/r/pull/7", pr_number: 7, created: false, template_used: null, gates_not_run_stated: true },
    "role:pr-review:v2": REV("approve", []),
  });
  claimAt(s, CL);
  for (const l of ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1"]) s[l] = (p) => stateOut(p, es, undefined, claimedAt);
  return s;
}

test("9.0.7 #126 car 7: a run over its wall time logs one warning: line at the next loop-back and goes on; its PR stats gates row is unchanged", async () => {
  const base = await run(reviewLoop(null), ARGS);
  assert.equal(base.result.status, "ok", base.result.reason);
  const out = await run(reviewLoop(30000), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const w = out.result.gate_log.filter((l) => /^warning: budget/.test(l));
  assert.deepEqual(w, ["warning: budget (report-only): the run is 500 min old at its last run-state write, at or over its wall time cap of 360 min"]);
  assert.deepEqual(base.result.gate_log.filter((l) => /^warning: budget/.test(l)), []);
  const stats = (o) => o.build.calls.filter((c) => /^infra:pr-stats/.test(c.label)).map((c) => c.prompt);
  assert.deepEqual(stats(out), stats(base), "the stats prompts (the gates row) are byte-identical");
  // another run's claim (claimed_at not this run's): no wall time is read
  const other = await run(reviewLoop(30000, "2026-11-30T00:00:00Z"), ARGS);
  assert.equal(other.result.status, "ok", other.result.reason);
  assert.deepEqual(other.result.gate_log.filter((l) => /^warning: budget/.test(l)), []);
});

// ---------------------------------------------------------------- the run: group token caps

// adds n output tokens to the budget once, when the agent of label returns
function spendAt(s, label, n) {
  let total = 0;
  s.__budget = { total: null, spent: () => total, remaining: () => Infinity };
  const o = s[label];
  s[label] = (p, opts) => {
    total += n;
    return typeof o === "function" ? o(p, opts) : o;
  };
  return s;
}

test("9.0.7 #126 car 7: a forward run over a group token cap (under the run cap) never stops nor warns", async () => {
  const s = spendAt(happy(), "role:fleet-coder:r1", 1200000);
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(out.result.gate_log.filter((l) => /^warning: budget/.test(l)), []);
  const p = spendAt(happy(), "role:scope-and-plan", 900000);
  const o2 = await runOne(p, ARGS);
  assert.equal(o2.result.status, "awaiting_confirmation", o2.result.reason);
  assert.deepEqual(o2.result.gate_log.filter((l) => /^warning: budget/.test(l)), []);
});

test("9.0.7 #126 car 7: a loop-back edge over the build group's token cap logs the warning and the run goes on", async () => {
  const s = happy({
    script: {
      "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_code", routed_findings: [{ target: "code", criterion: "AC1", finding: "x" }] },
      "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
      "hasher:post-coder:r2": { status: "ok", fingerprint: { head: PB, tree: "K2" }, hashes: HASHES },
      "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: { head: PB, tree: "K2" } },
      "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
    },
  });
  const plan = await runOne(s, ARGS);
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  spendAt(s, "role:fleet-code-judge:r1", 1100000);
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: plan.result.plan_ref });
  delete b.input;
  const out = await runOne(s, b);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(out.result.gate_log.filter((l) => /^warning: budget/.test(l)), ["warning: budget (report-only): the build group spent 1100000 output tokens, over its cap of 1000000"]);
});

// ---------------------------------------------------------------- the run: the run cap at a new state entry

test("9.0.7 #126 car 7: the run cap now stops at the PUSH entry after the commit; the re-run resumes from the committed run-state", async () => {
  const states = {};
  const s = happy();
  for (const label of ["infra:state:committed:r1", "infra:state:pushed:p1", "infra:state:pr_open:p1", "infra:state:reviewed:v1", "infra:state:written_back"])
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      states[st.last_gate] = st;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    };
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  spendAt(s, "infra:state:committed:r1", 1600000);
  const b = await runOne(s, bargs);
  assert.equal(b.result.stop_gate, "budget", b.result.reason);
  assert.equal(b.result.stop_class, "safety");
  assert.match(b.result.reason, /^run budget: 1600000 output tokens of 1500000 spent before the PUSH state/);
  assert.equal(states.committed.last_gate, "committed");
  assert.ok(!b.labels.some((l) => /^infra:push/.test(l)), b.labels.join(", "));
  delete s.__budget;
  const st = states.committed;
  s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: st.approved_sha, commits_since: [{ sha: st.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] };
  s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: st.approved_sha, message: JSON.stringify(st), head: st.approved_sha, head_tree: st.code_tree, clean: true };
  const h = JSON.parse(JSON.stringify(HASHES));
  h.git["fleetref:refs/fleet/y42/freeze"] = "T1";
  s["hasher:resume"] = { status: "ok", fingerprint: { head: st.approved_sha, tree: st.code_tree }, hashes: h };
  const r = await runOne(s, bargs);
  noUnscripted(r);
  assert.equal(r.result.status, "ok", r.result.reason);
  assert.equal(r.result.resumed_at, "push");
});

// ---------------------------------------------------------------- delta review of #204: no stop without a handle

// the workspace refuses a dirty tree (the real step 6 does): only a frozen resume passes, so a re-run of a stop that
// left a dirty tree must be a frozen resume to pass
const strictWorkspace = (s) => {
  const o = s.workspace;
  s.workspace = (p, opts) => (inputsOf(p).frozen_resume === true ? (typeof o === "function" ? o(p, opts) : o) : { status: "needs_human", reason: "the worktree is not clean" });
  return s;
};

test("9.0.7 #126 car 7: after a re-freeze the COMMIT entry is not checked (no frozen resume); the run stops after the committed run-state", async () => {
  const testFinding = { target: "tests", criterion: "AC1", finding: "wrong expectation" };
  const s = happy({
    script: {
      "role:fleet-code-judge:r1": { status: "ok", verdict: "fix_tests", routed_findings: [testFinding] },
      "role:fleet-test-judge:r2": { status: "ok", verdict: "revise", routed_findings: [testFinding] },
      "hasher:fp-post:test-judge:r2": { status: "ok", fingerprint: FP_K1 },
      "role:fleet-test-writer:AC1:r3": { status: "ok", criterion_id: "AC1" },
      "hasher:post-writers:r3": { status: "ok", fingerprint: FP_M3, changed: ["tests/test_a.py"], hashes: HASHES },
      "role:fleet-test-judge:r3": { status: "ok", verdict: "approve", routed_findings: [] },
      "hasher:fp-post:test-judge:r3": { status: "ok", fingerprint: FP_M3 },
      "hasher:freeze:f2": { status: "ok", fingerprint: FP_M3, hashes: HASHES },
      "role:fleet-coder:r2": { status: "ok", changed_paths: ["src/x.py"] },
      "hasher:post-coder:r2": { status: "ok", fingerprint: FP_K2, hashes: HASHES },
      "role:fleet-code-judge:r2": { status: "ok", verdict: "approve", routed_findings: [] },
      "hasher:fp-post:code-judge:r2": { status: "ok", fingerprint: FP_K2 },
    },
  });
  const plan = await runOne(s, ARGS);
  spendAt(s, "role:fleet-code-judge:r2", 1600000);
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: plan.result.plan_ref });
  delete b.input;
  const out = await runOne(s, b);
  assert.equal(out.result.stop_gate, "budget", out.result.reason);
  assert.doesNotMatch(out.result.reason, /before the COMMIT state/);
  assert.match(out.result.reason, /before the PUSH state(;|$)/);
  assert.ok(out.labels.includes("infra:commit:r2"), out.labels.join(", "));
  assert.equal(out.result.recover.action, "none");
});

test("9.0.7 #126 car 7: after update-branch the ci.rewatch loop-back is not checked (no re-run after update-branch); the run merges as on 9.0.6", async () => {
  const s = happy();
  s["infra:policy"] = (p) => ({ status: "ok", reason: "read", profile: "personal", file: "/h/p.json", policy_sha256: null, caps: { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "auto", update_branch: "once", ci_trigger: true, review_post: "none" }, matched: "x", error: null, now: 1000, args: inputsOf(p).args });
  s["infra:pr-merge"] = (p) => {
    const a = inputsOf(p).args;
    return { status: "ok", reason: "b", mode: "merge", merged: false, auto_enabled: false, method: "squash", merge_sha: null, blocked: "behind", merge_state: "BEHIND", head: a[4], branch_deleted: null, error: null, args: a };
  };
  // update-branch moves the head; the base change touches no PR file (no overlap): CI is watched again
  s["infra:pr-update"] = (p) => ({ status: "ok", reason: "updated", mode: "update", updated: true, head: "d".repeat(40), base: "c".repeat(40), overlap: [], error: null, args: inputsOf(p).args });
  const base = await run(s, ARGS);
  assert.equal(base.result.status, "ok", base.result.reason);
  assert.ok(base.build.logs.some((l) => /^edge ci\.rewatch round 1: /.test(l)), base.build.logs.join("\n"));
  spendAt(s, "infra:pr-update", 1600000);
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.build.logs.some((l) => /^edge ci\.rewatch round 1: /.test(l)), out.build.logs.join("\n"));
  assert.ok(out.build.labels.includes("infra:pr-merge:u1"), out.build.labels.join(", "));
});

test("9.0.7 #126 car 7: the first FREEZE entry's stop waits for the freeze; its re-run is a frozen resume that passes a strict workspace", async () => {
  const s = happy();
  const plan = await runOne(s, ARGS);
  spendAt(s, "role:fleet-test-judge:r1", 1600000);
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: plan.result.plan_ref });
  delete b.input;
  const out = await runOne(s, b);
  assert.match(out.result.reason, /before the coder(;|$)/);
  assert.match(out.result.freeze_digest, /^[0-9a-f]{64}$/);
  delete s.__budget;
  strictWorkspace(s);
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + plan.result.plan_ref.plan_ref.replace(/\/plan$/, "/freeze")] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "T1" }, hashes: h };
  const r = await runOne(s, Object.assign({}, b, { freeze_digest: out.result.freeze_digest }));
  assert.equal(r.result.status, "ok", r.result.reason);
  assert.equal(r.result.resumed_at, "frozen");
});
