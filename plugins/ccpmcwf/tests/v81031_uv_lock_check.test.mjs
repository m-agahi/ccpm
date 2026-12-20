// ccpmcwf 8.10.31 (yaadgaar #206): the stale-lock stop of the uv cache warm (gate gates, class safety) read
// lock_check_exit, an integer the LLM infra step relayed with no program digest over it (only a schema type). A
// wrong 1 forced a false safety stop; ADR-1406 says a stop comes from script facts. Now the step runs
// `uv lock --check` through a shipped program, uv_lock_check.py <worktree> <env json>, which prints
// {exit_code, args, program, digest}: the digest covers the exit code. The engine reads exit_code from that
// relayed slot (lock_check) only after the program identity, the digest and the arguments check out.
// - P1 (real program, a fake uv): exit 0, 1 and 2 give exit_code 0, 1 and 2; uv runs in the worktree with the
//   given env; the args are echoed (the env as its sha256); the digest covers exit_code and args.
// - P2: no uv on the PATH, or a uv only inside the worktree: exit_code null (never a uv the coder planted).
// - P3: a uv that runs past the program's timeout: exit_code null, and the program still prints its JSON.
// - E1: the prompt runs the program (worktree, the warm's env) and names no lock_check_exit.
// - E2: a valid slot with exit_code 1 stops (gates, safety); a top-level lock_check_exit 1 with a slot exit_code
//   0 does not; a top-level 0 with a slot 1 does. The digest catches a mis-copied value (not a deliberate forgery:
//   a forged 0 still meets --locked and the fingerprint check).
// - E3: a slot whose exit_code does not match its digest, another program, or other args: a contract stop
//   (ADR-1406: a relay integrity check stops for a human), never the stale-lock stop.
// - E4: a null slot (the program did not run, or failed) is no verdict, as before: the gates run.
//
// dont_care: the wording of the prompt beyond the program command and the key names.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, spawnSync, ARGS, PB, H, HASHES_FLAT, NONCE, BUILD_SCRATCH, happy, run, runOne, call, inputsOf, sha256, canon, programOf, uvLockArgsOf, uvLockOutArgs } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "uv_lock_check.py");
// absolute: the PATH a test gives the program holds no python3 (NixOS has no /usr/bin/python3)
const which = (n) => spawnSync("sh", ["-c", "command -v " + n], { encoding: "utf8" }).stdout.trim();
const PY = which("python3") || "python3";
// the fake uv's tools (sleep)
const SYS = dirname(which("sleep") || "/bin/sleep");

// ---------------------------------------------------------------- the program
function fixture() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "w206-")));
  const wt = join(d, "wt");
  const bin = join(d, "bin");
  mkdirSync(wt);
  mkdirSync(bin);
  return { d, wt, bin };
}
// a fake uv: records its argv, cwd and FAKE_TAG, then exits with FAKE_EXIT (or sleeps FAKE_SLEEP)
// 8.10.34 (#227): it logs the cwd as its own project and workspace root on stderr, as uv -v does (the program keeps
// the exit code only then; tests/v81034_uv_workspace_root.test.mjs)
function fakeUv(dir, log) {
  const f = join(dir, "uv");
  writeFileSync(f, "#!/bin/sh\nprintf '%s|%s|%s\\n' \"$*\" \"$(pwd)\" \"$FAKE_TAG\" >> '" + log + "'\nprintf 'DEBUG Found project root: `%s`\\nDEBUG No workspace root found, using project root\\n' \"$(pwd)\" >&2\n[ -n \"$FAKE_SLEEP\" ] && sleep \"$FAKE_SLEEP\"\nexit \"${FAKE_EXIT:-0}\"\n");
  chmodSync(f, 0o755);
}
function prog(wt, env, path, extra) {
  return spawnSync(PY, ["-I", PROG, wt, JSON.stringify(env)], { encoding: "utf8", env: Object.assign({ PATH: path, HOME: tmpdir() }, extra || {}), timeout: 120000 });
}
const digestOf = (o) => sha256(canon({ exit_code: o.exit_code, args: o.args, program: o.program }));

test("8.10.31 #206 P1: the program runs `uv lock --check` in the worktree with the given env and prints its exit code under its digest", { skip: !HAVE_PY }, () => {
  const { d, wt, bin } = fixture();
  try {
    const log = join(d, "log");
    fakeUv(bin, log);
    for (const code of [0, 1, 2]) {
      const env = { FAKE_EXIT: String(code), FAKE_TAG: "t" + code };
      const r = prog(wt, env, bin + ":" + SYS);
      assert.equal(r.status, 0, r.stderr);
      const o = JSON.parse(r.stdout);
      assert.equal(o.exit_code, code);
      // the env goes in as its sha256 (a relay copies 64 hex characters, not the escaped JSON)
      assert.deepEqual(o.args, [wt, sha256(JSON.stringify(env))]);
      assert.ok(!r.stdout.includes("FAKE_TAG"), r.stdout);
      assert.deepEqual(o.program, programOf("uv_lock_check"));
      assert.equal(o.digest, digestOf(o));
    }
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [0, 1, 2].map((c) => "lock --check --verbose|" + wt + "|t" + c));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.31 #206 P2: no uv on the PATH, or a uv only inside the worktree: exit_code null, and the planted uv never runs", { skip: !HAVE_PY }, () => {
  const { d, wt } = fixture();
  try {
    let r = prog(wt, {}, "/nonexistent-w206");
    assert.equal(r.status, 0, r.stderr);
    let o = JSON.parse(r.stdout);
    assert.equal(o.exit_code, null);
    assert.equal(o.digest, digestOf(o));
    const planted = join(wt, "bin");
    mkdirSync(planted);
    const log = join(d, "planted.log");
    fakeUv(planted, log);
    r = prog(wt, {}, planted + ":/nonexistent-w206");
    assert.equal(r.status, 0, r.stderr);
    o = JSON.parse(r.stdout);
    assert.equal(o.exit_code, null);
    assert.throws(() => readFileSync(log), "the uv inside the worktree never ran");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.31 #206 P3: a uv that runs past the program's timeout gives exit_code null; the program still prints its JSON", { skip: !HAVE_PY, timeout: 60000 }, () => {
  const { d, wt, bin } = fixture();
  try {
    fakeUv(bin, join(d, "log"));
    const r = prog(wt, { FAKE_SLEEP: "30" }, bin + ":" + SYS, { FLEET_UV_LOCK_CHECK_TIMEOUT: "1" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.equal(o.exit_code, null);
    assert.equal(o.digest, digestOf(o));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("8.10.31 #206 P4: bad arguments exit non-zero (no JSON to relay)", { skip: !HAVE_PY }, () => {
  const { d, wt } = fixture();
  try {
    for (const a of [[wt], [wt, "[]"], [wt, '{"A": 1}'], ["rel/path", "{}"], [join(d, "missing"), "{}"]]) {
      const r = spawnSync(PY, ["-I", PROG].concat(a), { encoding: "utf8", env: { PATH: SYS } });
      assert.notEqual(r.status, 0, JSON.stringify(a) + " " + r.stdout);
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the engine
const UVCMD = { command: "uv run --extra test pytest -q <paths>", paths_placeholder: "<paths>", env: { TZ: "UTC" }, tools: ["uv"] };
const freezeRefOf = (planRef) => planRef.plan_ref.replace(/\/plan$/, "/freeze");
const lockArgsOf = uvLockArgsOf;
// a warm relay whose lock_check slot is the program's output for `code` (the harness stamps program and digest)
const warm = (code, top) => (p) => Object.assign({ status: "ok", reason: "exit 0", lock_check: { exit_code: code, args: uvLockOutArgs(p) } }, top || {});
// a slot as the program printed it for `printed`, then relayed with exit_code `relayed`
const forged = (printed, relayed) => (p) => {
  const o = { exit_code: printed, args: uvLockOutArgs(p), program: programOf("uv_lock_check") };
  o.digest = digestOf(o);
  o.file_sha256 = o.program.sha256;
  o.exit_code = relayed;
  return { status: "ok", reason: "exit 0", lock_check: o };
};
async function frozenResume(over) {
  const s = happy({ script: { "role:fleet-coder:r1": { status: "needs_human", reason: "coder stuck" } } });
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { test_cmd: UVCMD });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human", out.result.reason);
  const planRef = out.planResult.plan_ref;
  s["role:fleet-coder:r1"] = happy()["role:fleet-coder:r1"];
  const h = H(HASHES_FLAT);
  h.git["fleetref:" + freezeRefOf(planRef)] = "T1";
  s["hasher:resume-frozen"] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, hashes: h };
  s["hasher:uv-warm"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  s["infra:uv-warm"] = warm(0);
  Object.assign(s, over || {});
  const b = Object.assign({}, ARGS, { mode: "build", plan_ref: planRef, freeze_digest: out.result.freeze_digest });
  delete b.input;
  return runOne(s, b);
}
const at = (r, l) => r.labels.indexOf(l);
const staleStop = (r) => {
  assert.equal(r.result.status, "needs_human", r.result.reason);
  assert.equal(r.result.stop_gate, "gates");
  assert.equal(r.result.stop_class, "safety");
  assert.match(r.result.reason, /uv\.lock is stale or missing/);
  assert.ok(!r.labels.includes("role:fleet-coder:r1"), r.labels.join(", "));
};

test("8.10.31 #206 E1: the warm prompt runs uv_lock_check.py on the worktree with the warm's env, before the warm command", async () => {
  const r = await frozenResume();
  assert.equal(r.result.status, "ok", r.result.reason);
  const c = call(r, "infra:uv-warm");
  const i = inputsOf(c.prompt);
  const a = lockArgsOf(c.prompt);
  assert.equal(a.length, 2, c.prompt);
  assert.equal(a[0], i.main_worktree);
  const dir = BUILD_SCRATCH + "/build/" + NONCE + "/uvwarm";
  assert.deepEqual(JSON.parse(a[1]), Object.assign({ TZ: "UTC" }, i.test_env, { UV_PROJECT_ENVIRONMENT: dir + "/uv-venv", UV_CACHE_DIR: BUILD_SCRATCH + "/uv-cache/" + NONCE + "/gate" }));
  assert.ok(c.prompt.indexOf("uv_lock_check.py") < c.prompt.indexOf("\n" + i.command + "\n"), c.prompt);
  assert.doesNotMatch(c.prompt, /lock_check_exit/);
  assert.doesNotMatch(c.prompt, /uv lock --check'?\n/);
  assert.match(c.prompt, /\{exit_code, args, program, digest\}/);
  assert.match(c.prompt, /lock_check/);
  assert.ok(i.command.includes(" uv run --locked --extra test pytest -q '"), i.command);
  // the slot is a required key of the step's schema (a relay agent cannot drop it)
  assert.ok((c.opts.schema.required || []).includes("lock_check"), JSON.stringify(c.opts.schema));
  assert.ok(!("lock_check_exit" in (c.opts.schema.properties || {})), JSON.stringify(c.opts.schema));
});

test("8.10.31 #206 E2: the program's exit_code 1 stops (gates, safety) before the coder", async () => {
  const r = await frozenResume({ "infra:uv-warm": warm(1) });
  staleStop(r);
  assert.ok(at(r, "hasher:uv-warm") > at(r, "infra:uv-warm"), r.labels.join(", "));
});

test("8.10.31 #206 E2: the engine reads no top-level integer: top-level lock_check_exit 1 with the program's 0 runs on; 0 with the program's 1 stops", async () => {
  const a = await frozenResume({ "infra:uv-warm": warm(0, { lock_check_exit: 1 }) });
  assert.equal(a.result.status, "ok", a.result.reason);
  // the exit is logged only after the digest check passes
  assert.ok(a.result.gate_log.includes("uv lock check: exit 0 (program output, digest checked)"), a.result.gate_log.join("\n"));
  assert.ok(at(a, "infra:gates:r1") > at(a, "infra:uv-warm"), a.labels.join(", "));
  staleStop(await frozenResume({ "infra:uv-warm": warm(1, { lock_check_exit: 0 }) }));
});

test("8.10.31 #206 E3: a slot whose exit_code its digest does not cover stops at contract, never as a stale lock (both ways)", async () => {
  for (const [printed, relayed] of [[0, 1], [1, 0], [2, 1]]) {
    const r = await frozenResume({ "infra:uv-warm": forged(printed, relayed) });
    assert.equal(r.result.status, "failed", printed + "->" + relayed + " " + r.result.reason);
    assert.equal(r.result.stop_gate, "contract");
    assert.match(r.result.reason, /infra:uv-warm: the relayed lock_check does not match the program's digest or arguments/);
    assert.doesNotMatch(r.result.reason, /stale/);
    assert.ok(!r.labels.includes("role:fleet-coder:r1"), r.labels.join(", "));
  }
});

test("8.10.31 #206 E3: another program, or the program on other args, stops at contract", async () => {
  const other = (p) => {
    const r = warm(1)(p);
    r.lock_check.program = { name: "uv_lock_check", sha256: "0".repeat(64) };
    r.lock_check.file_sha256 = "0".repeat(64);
    return r;
  };
  let r = await frozenResume({ "infra:uv-warm": other });
  assert.equal(r.result.stop_gate, "contract", r.result.reason);
  assert.match(r.result.reason, /did not run the shipped program uv_lock_check/);
  const args = (p) => ({ status: "ok", reason: "exit 0", lock_check: { exit_code: 1, args: ["/elsewhere", "{}"] } });
  r = await frozenResume({ "infra:uv-warm": args });
  assert.equal(r.result.stop_gate, "contract", r.result.reason);
  assert.match(r.result.reason, /the relayed lock_check does not match the program's digest or arguments/);
  // a relay that echoes the raw env JSON (the command's argument) in place of its sha256 still mismatches
  const raw = (p) => ({ status: "ok", reason: "exit 0", lock_check: { exit_code: 0, args: lockArgsOf(p) } });
  r = await frozenResume({ "infra:uv-warm": raw });
  assert.equal(r.result.stop_gate, "contract", r.result.reason);
  assert.match(r.result.reason, /the relayed lock_check does not match the program's digest or arguments/);
  assert.ok(!(r.result.gate_log || []).some((l) => /uv lock check/.test(l)), "no lock check exit is logged before the digest check passes");
});

test("8.10.31 #206 E4: a null slot, a failed step or no result is no verdict: the gates run", async () => {
  for (const w of [(p) => ({ status: "ok", reason: "exit 0", lock_check: null }), (p) => ({ status: "failed", reason: "did not start", lock_check: null }), warm(2), warm(null), null]) {
    const r = await frozenResume({ "infra:uv-warm": w });
    assert.equal(r.result.status, "ok", r.result.reason);
    assert.ok(at(r, "infra:gates:r1") > at(r, "infra:uv-warm"), r.labels.join(", "));
  }
});
