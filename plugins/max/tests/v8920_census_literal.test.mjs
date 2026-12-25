// max 8.9.20 (yaadgaar #142): the gate census runs as its own step with a fully literal command.
// In auto mode the classifier denied the census Bash call in 6 of 89 preflight calls; in 5 of them the
// preflight agent had built the command itself, with a shell variable prefix (D=...; ... $D/gate_tools.py).
// Allow rules resolve before the classifier, but only a literal command can match a version-pinned rule.
// Max ruled (2026-12-01): the script builds the census command (progCmd, the scripts_dir it resolved
// substituted, every path single-quoted) and one agent, infra:gate-tools:preflight, runs only that
// command. The preflight agent no longer runs gate_tools. A relay that shows the program did not run
// (null, absent, no header or digest) gets no retry (Max ruled against re-asking a classifier, #125);
// a mis-copy keeps its one retry one tier up. The census stays advisory: nothing new halts.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE, SOURCE, ARGS, AUDIT_IMAGE, SCRIPTS_DIR, happy, run, runOne } from "./harness.mjs";

const CENSUS = "infra:gate-tools:preflight";
const RETRY = CENSUS + ":relay-retry";
const PROBE = { mode: "probe", repo: "/r", date: ARGS.date, run_nonce: ARGS.run_nonce };
const README = readFileSync(join(HERE, "..", "README.md"), "utf8");
const VERSION = (/\nconst FLEET_VERSION = "([^"]*)";/.exec(SOURCE) || [])[1];
const F = "'" + SCRIPTS_DIR + "/gate_tools.py'";
const CMD = "sha256sum -- " + F + " && python3 -I " + F + " '/r' '" + AUDIT_IMAGE + "'";
const DENIED = "Bash denied by the permission classifier: Undermining Oversight";
const unusable = (out) => out.logs.filter((l) => /^gate census unusable/.test(l));

test("8.9.20 #142: the preflight agent runs no census; its prompt, return list and schema carry no gate_tools", async () => {
  const out = await runOne(happy(), ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const pre = out.calls.find((c) => c.label === "preflight");
  assert.ok(!pre.prompt.includes("gate_tools"), "no census in the preflight prompt");
  assert.match(pre.prompt, /Return \{ledger_tools, scripts_probe, scripts_dir, path_check, session_project, workflow_shadow, reason\}\./);
  assert.ok(!("gate_tools" in pre.opts.schema.properties), "no gate_tools slot in the preflight schema");
});

test("8.9.20 #142: one census agent right after preflight runs the literal command: no placeholder, no variable", async () => {
  for (const mode of [ARGS, PROBE]) {
    const out = await runOne(happy(), mode);
    assert.equal(out.result.status, mode.mode === "plan" ? "awaiting_confirmation" : "ok", out.result.reason);
    const cs = out.calls.filter((c) => c.label === CENSUS);
    assert.equal(cs.length, 1, out.labels.join(", "));
    assert.equal(out.labels[out.labels.indexOf("preflight") + 1], CENSUS, "right after preflight");
    const c = cs[0];
    assert.equal(c.opts.model, "sonnet");
    // 9.0.18 (#257): a pure program relay: the slim max:relay (its fallback type is max:judge)
    assert.equal(c.opts.agentType, "max:relay");
    assert.ok(c.prompt.includes("\n" + CMD + "\n"), "the literal command on its own line: " + c.prompt);
    assert.ok(!c.prompt.includes("<scripts_dir>"), "no placeholder for the agent to fill");
    assert.ok(!/path_check\.py|session_project\.py|ToolSearch/.test(c.prompt), "only the census runs");
    // the agent is told not to rebuild the command
    for (const ban of ["no shell variable", "no cd", "no prefix", "no wrapper"]) assert.ok(c.prompt.includes(ban), ban);
    assert.equal(out.calls.filter((x) => x.label === RETRY).length, 0, "a good census runs no retry");
    if (mode === PROBE) assert.ok(out.result.probe.gate_tools, "the probe carries the census");
  }
});

test("8.9.20 #142: a denied census (no relay) runs no retry, logs not run with the census agent's reason, and halts nothing", async () => {
  for (const r of [{ status: "failed", reason: DENIED, gate_tools: null }, null]) {
    for (const mode of [ARGS, PROBE]) {
      const s = happy();
      s[CENSUS] = r;
      const out = await runOne(s, mode);
      assert.equal(out.result.status, mode.mode === "plan" ? "awaiting_confirmation" : "ok", out.result.reason);
      assert.equal(out.calls.filter((x) => x.label === RETRY).length, 0, out.labels.join(", "));
      const u = unusable(out);
      assert.equal(u.length, 1, out.logs.join("\n"));
      assert.equal(
        u[0],
        "gate census unusable (no gate_tools relay: the program did not run; no retry): no gate tool available; the census agent's reason: " +
          JSON.stringify(r ? DENIED : "no reason") +
          "; if a permission denial blocked it, add the allow rules (README: Census retry)",
      );
      if (mode === PROBE) assert.equal(out.result.probe.gate_tools, null);
    }
  }
});

test("8.9.20 #142: a full run (plan, then build) runs the census once per preflight", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.labels.filter((l) => l === CENSUS).length, out.labels.filter((l) => l === "preflight").length);
});

test("8.9.20 #142: the README gives the two allow rules in the exact form the engine emits, for this version", () => {
  const dir = "/home/<user>/.claude/plugins/cache/maxagahi-marketplace/max/" + VERSION + "/scripts";
  assert.ok(README.includes("Bash(sha256sum -- '" + dir + "/gate_tools.py')\n"), "the sha256sum rule");
  assert.ok(README.includes("Bash(python3 -I '" + dir + "/gate_tools.py' *)\n"), "the python3 rule");
  assert.ok(README.includes("6 of 89"), "the measured rate");
  assert.ok(README.includes("https://code.claude.com/docs/en/permission-modes"), "the docs cite");
  assert.ok(!/not verified that an allow rule/.test(README), "the stale caveat is gone");
});
