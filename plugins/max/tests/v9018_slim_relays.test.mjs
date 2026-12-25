// max 9.0.18 (yaadgaar #257, re-scoped): the slim relay agent type. On Claude Code 2.1.346 a max:judge relay gets
// 175 tool schemas inline (about 140k tokens a call) and a max:infra-writer relay about 80k. A pure program relay
// (run one shipped program or the given commands, copy the JSON) needs Bash, Read and StructuredOutput only, so it
// runs as max:relay (agents/relay.md, a `tools:` allow list) while slim relays are on.
//
// The Claude Code docs leave open whether StructuredOutput survives a `tools:` allow list (8.4.0's v840 test
// asserted "an allow list drops StructuredOutput", with no recorded measurement), so Max made a fallback
// mandatory: a slim relay that returns null, no object, a schema miss or throws runs ONCE more on its own type
// (judge or infra-writer), same prompt, label and model; the caller's digest and args checks then run on that
// result as on any relay. A valid result (status failed too) is never a fallback. The first fallback turns slim
// relays off for the rest of the run (one extra agent a run at most). args.slim_relays false turns them off from
// the first agent; SLIM_RELAYS is the shipped default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ARGS, HERE, SOURCE, DISTS, happy, run, noUnscripted, wantAgent, RELAY_TYPE, SLIM_LABELS, slimLabel } from "./harness.mjs";

const AGENTS_DIR = join(HERE, "..", "agents");
const read = (f) => readFileSync(join(AGENTS_DIR, f), "utf8");
function front(t) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(t);
  assert.ok(m, "frontmatter");
  return m[1];
}
const field = (fm, k) => {
  const m = new RegExp("^" + k + ": (.*)$", "m").exec(fm);
  return m ? m[1] : null;
};
const list = (v) => (v || "").split(",").map((x) => x.trim()).filter(Boolean);
const WANT_LABELS = ["hasher:", "infra:path-check:", "infra:hash-diff:", "infra:read-state:", "infra:policy:", "infra:gate-tools:"];
// review of #216: the write relays stay on max:infra-writer (no slim type, no fallback)
const WRITE_LABELS = ["infra:build-reset:coder:r1", "infra:purge-bytecode:freeze-f1", "infra:freeze-ref:f1", "infra:format-code:r1", "infra:format-tests:r1", "infra:format-plan"];

// ------------------------------------------------------------------ the agent file

test("9.0.18 #257: agents/relay.md is the slim type: allow list Bash, Read, StructuredOutput; omitClaudeMd; model inherit", () => {
  const fm = front(read("relay.md"));
  assert.equal(field(fm, "name"), "relay");
  assert.deepEqual(list(field(fm, "tools")), ["Bash", "Read", "StructuredOutput"]);
  assert.deepEqual(fm.split("\n").filter((l) => /^omitClaudeMd\s*:/i.test(l)), ["omitClaudeMd: true"]);
  assert.deepEqual(fm.split("\n").filter((l) => /^model\s*:/.test(l)), ["model: inherit"]);
});

test("9.0.18 #257: max:relay holds no privilege the judge or the infra writer lacks", () => {
  const relay = front(read("relay.md"));
  const judge = front(read("judge.md"));
  const infra = front(read("infra-writer.md"));
  const rd = list(field(relay, "disallowedTools"));
  // the deny list stays even under the allow list: if the runtime ignored `tools:`, the type is still the judge
  assert.deepEqual(rd, list(field(judge, "disallowedTools")), "relay denies exactly what the judge denies");
  for (const x of list(field(infra, "disallowedTools"))) assert.ok(rd.includes(x), "relay denies what the infra writer denies: " + x);
  for (const x of ["Write", "Edit", "NotebookEdit"]) assert.ok(rd.includes(x), x);
  // every allowed tool is one both types it replaces may use
  for (const x of list(field(relay, "tools"))) {
    assert.ok(!list(field(judge, "disallowedTools")).includes(x), "the judge may use " + x);
    assert.ok(!list(field(infra, "disallowedTools")).includes(x), "the infra writer may use " + x);
  }
  for (const x of list(field(relay, "tools"))) assert.ok(!x.startsWith("mcp__"), "no MCP tool: " + x);
});

// ------------------------------------------------------------------ the engine's tables

function constOf(name) {
  const m = new RegExp("\\nconst " + name + " = ([^;]*);").exec(SOURCE);
  assert.ok(m, name);
  return m[1];
}

test("9.0.18 #257: the engine names max:relay, the slim labels and the default; both dists carry them", () => {
  assert.match(SOURCE, /\nconst RELAY_AGENT = "max:relay";/);
  assert.equal(constOf("SLIM_RELAYS"), "true");
  assert.deepEqual(Function("return " + constOf("SLIM_LABELS"))(), WANT_LABELS);
  assert.deepEqual(SLIM_LABELS, WANT_LABELS, "the harness copy");
  assert.equal(RELAY_TYPE, "max:relay");
  for (const [name, text] of Object.entries(DISTS)) for (const f of ["async function relayT(", "function slimType(", "function slimMiss(", "function slimAgain(", "function schemaMiss("]) assert.ok(text.includes(f), name + " holds " + f);
});

// ------------------------------------------------------------------ relayT in isolation

function fnOf(name) {
  const i = SOURCE.search(new RegExp("\\n(async )?function " + name + "\\("));
  assert.ok(i >= 0, name);
  return SOURCE.slice(i + 1, SOURCE.indexOf("\n}\n", i) + 2);
}
const SCHEMA = { type: "object", required: ["status", "reason"], properties: { status: { type: "string", enum: ["ok", "failed", "needs_human"] }, reason: { type: ["string", "null"] } } };
function harnessT(results, over = {}) {
  const state = Object.assign({ agents: 0, pathChecks: 0, buildResets: 0, pages: 0, tail: 0, slimOff: null, gateLog: [], stopLog: [] }, over.state || {});
  const calls = [];
  const env = {
    state,
    calls,
    gate: (m) => state.gateLog.push(m),
    capped: () => (over.capped === undefined ? 10 : over.capped),
    agentT: async (p, o) => {
      calls.push(o);
      const v = results[o.agentType === "max:relay" ? "slim" : "base"];
      if (v === "throw") throw new Error("boom " + o.agentType);
      // an engine stop raised inside agentT (gitdirStop, a budget halt): the engine's own Stop
      if (v === "stop") throw new Stop("needs_human", "a stop inside agentT", { cls: "safety", gate: "integrity", options: null, seq: 0 });
      return v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v;
    },
  };
  const budget = over.budget === undefined ? undefined : over.budget;
  const src =
    'const JUDGE_AGENT = "max:judge";\nconst INFRA_AGENT = "max:infra-writer";\nconst RELAY_AGENT = "max:relay";\nconst MAX_AGENTS = 100;\n' +
    "const SLIM_RELAYS = " + (over.on === false ? "false" : "true") + ";\nconst SLIM_LABELS = " + (over.labels || constOf("SLIM_LABELS")) + ";\n" +
    "const PAGE_RE = /^infra:page:/;\nconst TAIL_RE = /^never$/;\nconst tailWriter = () => false;\n" +
    [fnOf("jsType"), fnOf("typeMatches"), fnOf("schemaMiss"), fnOf("slimType"), fnOf("slimMiss"), fnOf("slimAgain"), fnOf("relayT")].join("\n") +
    "\nreturn relayT;";
  env.relayT = Function("state", "gate", "capped", "agentT", "Stop", "budget", src)(state, env.gate, env.capped, env.agentT, Stop, budget);
  return env;
}
// the engine's Stop class, from the source
const Stop = (() => {
  const a = SOURCE.indexOf("\nclass Stop ");
  assert.ok(a >= 0, "class Stop");
  return Function(SOURCE.slice(a + 1, SOURCE.indexOf("\n}\n", a) + 2) + "\nreturn Stop;")();
})();
const OPTS = (label, agentType) => ({ label, agentType: agentType || "max:judge", model: "sonnet", schema: SCHEMA, phase: "Verify" });

test("9.0.18 #257: a slim label of a judge or infra-writer step runs as max:relay; any other runs on its own type", async () => {
  for (const [label, at, want] of [
    ["infra:policy", "max:judge", "max:relay"],
    ["hasher:freeze:f1", "max:judge", "max:relay"],
    ["infra:build-reset:coder:r1", "max:infra-writer", "max:infra-writer"],
    ["infra:freeze-ref:f1", "max:infra-writer", "max:infra-writer"],
    ["infra:format-code:r1", "max:infra-writer", "max:infra-writer"],
    ["infra:purge-bytecode:x", "max:infra-writer", "max:infra-writer"],
    // a name only matches whole or before ":"
    ["infra:policy:plan", "max:judge", "max:relay"],
    ["infra:read-state", "max:judge", "max:relay"],
    ["infra:policy-extra", "max:judge", "max:judge"],
    ["infra:read-statex", "max:judge", "max:judge"],
    ["hasherx:y", "max:judge", "max:judge"],
    ["infra:commit:r1", "max:infra-writer", "max:infra-writer"],
    ["infra:surfaces:plan", "max:judge", "max:judge"],
    ["role:fleet-coder:r1", "max:builder", "max:builder"],
    ["infra:yaadgaar-writeback", "max:yaadgaar-writer", "max:yaadgaar-writer"],
  ]) {
    const e = harnessT({ slim: { status: "ok", reason: "r" }, base: { status: "ok", reason: "r" } });
    await e.relayT("p", OPTS(label, at));
    assert.deepEqual(e.calls.map((o) => o.agentType), [want], label);
    assert.equal(e.calls[0].label, label);
    assert.equal(e.calls[0].model, "sonnet");
  }
});

test("9.0.18 #257: a usable slim result is returned as is: no fallback, no gate line, no extra agent", async () => {
  for (const v of [{ status: "ok", reason: "r" }, { status: "failed", reason: "exit 1" }, { status: "needs_human", reason: null }]) {
    const e = harnessT({ slim: v, base: { status: "ok", reason: "base" } });
    assert.deepEqual(await e.relayT("p", OPTS("infra:policy")), v);
    assert.equal(e.calls.length, 1, "a valid " + v.status + " result is no fallback case");
    assert.deepEqual(e.state.gateLog, []);
    assert.equal(e.state.agents, 0);
    assert.equal(e.state.slimOff, null);
  }
});

test("9.0.18 #257: fallback on null, a string, a schema miss or a throw: once on the base type, same prompt, label and model; gate line; one capped agent", async () => {
  for (const [why, v] of [["null", null], ["string", "I could not call StructuredOutput"], ["missing key", { status: "ok" }], ["bad enum", { status: "done", reason: "r" }], ["throw", "throw"]]) {
    const e = harnessT({ slim: v, base: { status: "ok", reason: "base" } });
    const r = await e.relayT("the prompt", OPTS("hasher:freeze:f1"));
    assert.deepEqual(r, { status: "ok", reason: "base" }, why);
    assert.deepEqual(e.calls.map((o) => o.agentType), ["max:relay", "max:judge"], why);
    assert.deepEqual(e.calls.map((o) => o.label), ["hasher:freeze:f1", "hasher:freeze:f1"], why);
    assert.deepEqual(e.calls.map((o) => o.model), ["sonnet", "sonnet"], why);
    assert.deepEqual(e.calls[1], OPTS("hasher:freeze:f1"), why + ": the base call gets the caller's own opts");
    assert.equal(e.state.agents, 1, why + ": the fallback is one more agent");
    assert.equal(e.state.gateLog.length, 1, why);
    assert.match(e.state.gateLog[0], /^slim-fallback: hasher:freeze:f1 /, why);
    // no relayed text reaches the gate line (ADR-1826): only fixed words
    assert.doesNotMatch(e.state.gateLog[0], /StructuredOutput|done|boom/, why);
    assert.equal(e.state.slimOff, "fallback", why + ": the latch");
  }
});

test("9.0.18 #257: the fallback's own result is returned as is (null, a failed status): the caller's checks decide, as today", async () => {
  for (const v of [null, { status: "failed", reason: "exit 2" }]) {
    const e = harnessT({ slim: null, base: v });
    assert.deepEqual(await e.relayT("p", OPTS("infra:read-state")), v);
    assert.equal(e.calls.length, 2, "one fallback only");
  }
  const e = harnessT({ slim: null, base: "throw" });
  await assert.rejects(e.relayT("p", OPTS("infra:policy")), /boom max:judge/, "a throw of the base call propagates");
});

test("9.0.18 #257: after one fallback every later relay of the run runs on its own type (the latch)", async () => {
  const e = harnessT({ slim: null, base: { status: "ok", reason: "b" } });
  await e.relayT("p", OPTS("infra:policy"));
  await e.relayT("p", OPTS("hasher:x"));
  await e.relayT("p", OPTS("infra:gate-tools:x"));
  assert.deepEqual(e.calls.map((o) => o.agentType), ["max:relay", "max:judge", "max:judge", "max:judge"]);
  assert.equal(e.state.agents, 1);
});

test("9.0.18 #257: the off switch (state.slimOff, SLIM_RELAYS false) runs every relay on its own type", async () => {
  for (const over of [{ state: { slimOff: "arg" } }, { on: false }]) {
    const e = harnessT({ slim: null, base: { status: "ok", reason: "b" } }, over);
    await e.relayT("p", OPTS("infra:policy"));
    await e.relayT("p", OPTS("hasher:x"));
    assert.deepEqual(e.calls.map((o) => o.agentType), ["max:judge", "max:judge"], JSON.stringify(over));
    assert.deepEqual(e.state.gateLog, []);
  }
});

test("9.0.18 #257: cap accounting: a capped fallback (the census too) is skipped at the cap (no stop); a path-check fallback sits outside the cap as its own retry does", async () => {
  // at the cap: the slim result goes back to the caller, whose own handling of it is today's
  const e = harnessT({ slim: null, base: { status: "ok", reason: "b" } }, { capped: 100 });
  assert.equal(await e.relayT("p", OPTS("infra:policy")), null);
  assert.equal(e.calls.length, 1);
  assert.equal(e.state.agents, 0);
  assert.match(e.state.gateLog.join("\n"), /slim-fallback: infra:policy .*agent cap 100/);
  // the census retry counts toward the cap: so does its fallback
  const g = harnessT({ slim: null, base: { status: "ok", reason: "b" } }, { capped: 100 });
  assert.equal(await g.relayT("p", OPTS("infra:gate-tools:preflight")), null);
  assert.equal(g.calls.length, 1);
  // a path re-check counts in pathChecks (outside the cap)
  for (const [label, at, k] of [["infra:path-check:format-plan", "max:judge", "pathChecks"]]) {
    const x = harnessT({ slim: null, base: { status: "ok", reason: "b" } }, { capped: 100 });
    assert.deepEqual(await x.relayT("p", OPTS(label, at)), { status: "ok", reason: "b" }, label);
    assert.equal(x.state.agents, 1, label);
    assert.equal(x.state[k], 1, label + ": " + k);
  }
  // below the cap a capped fallback adds one agent and no exempt count
  const y = harnessT({ slim: null, base: { status: "ok", reason: "b" } });
  await y.relayT("p", OPTS("infra:read-state"));
  assert.deepEqual([y.state.agents, y.state.pathChecks, y.state.buildResets, y.state.pages, y.state.tail], [1, 0, 0, 0, 0]);
});

test("9.0.18 #257: every program-relay path reaches agent() through relayT", () => {
  for (const name of ["dispatch", "softDispatch", "resetBuild", "pathRecheckOne", "censusAgent"]) {
    const body = fnOf(name);
    assert.ok(body.includes("relayT("), name + " calls relayT");
    assert.ok(!/[^A-Za-z_]agentT\(/.test(body), name + " no longer calls agentT directly");
  }
});

// ------------------------------------------------------------------ whole runs

test("9.0.18 #257: the happy plan+build run sends every slim label as max:relay and nothing else", async () => {
  const out = await run(happy(), ARGS);
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  const slim = out.calls.filter((c) => c.opts.agentType === RELAY_TYPE);
  assert.ok(slim.length >= 15, "slim relays: " + slim.length);
  for (const c of out.calls) {
    if (slimLabel(c.label)) assert.equal(c.opts.agentType, RELAY_TYPE, c.label);
    else assert.equal(c.opts.agentType, wantAgent(c.label), c.label);
  }
  const seen = new Set(slim.map((c) => WANT_LABELS.find((p) => c.label.indexOf(p) === 0 || c.label === p.slice(0, -1))));
  for (const p of ["hasher:", "infra:path-check:", "infra:read-state:", "infra:policy:", "infra:gate-tools:"]) assert.ok(seen.has(p), p);
  // review of #216: no write relay is slim
  for (const c of out.calls) if (/^infra:(build-reset|purge-bytecode|freeze-ref|format-)/.test(c.label)) assert.equal(c.opts.agentType, "max:infra-writer", c.label);
  assert.ok(!out.result.gate_log.some((l) => /slim/.test(l)), "no slim gate line");
});

async function counted(script, args) {
  const out = await run(script, args || ARGS);
  noUnscripted(out);
  return out;
}

test("9.0.18 #257: a null slim policy read falls back to max:judge; the run ends ok with one more agent; later relays run on their own type", async () => {
  const base = await counted(happy());
  const s = happy();
  s.__slim = { label: "infra:policy", value: null };
  const out = await counted(s);
  assert.equal(out.result.status, "ok", out.result.reason);
  const pol = out.build.calls.filter((c) => c.label === "infra:policy");
  assert.deepEqual(pol.map((c) => c.opts.agentType), ["max:relay", "max:judge"]);
  assert.ok(out.result.gate_log.some((l) => /^slim-fallback: infra:policy /.test(l)));
  const i = out.build.calls.indexOf(pol[1]);
  for (const c of out.build.calls.slice(i + 1)) assert.notEqual(c.opts.agentType, RELAY_TYPE, c.label + " after the latch");
  assert.equal(out.result.agents, base.result.agents + 1);
  assert.equal(out.result.capped_agents, base.result.capped_agents + 1);
  // the fallback is no digest retry: none was used
  assert.ok(!out.calls.some((c) => /:(digest|args)-retry$/.test(c.label)));
});

test("9.0.18 #257: a schema miss (a string, a dropped key) of a slim hasher falls back; the hasher's digest checks run on the fallback", async () => {
  for (const value of ["I have no StructuredOutput tool", { status: "ok" }, "throw"]) {
    const s = happy();
    s.__slim = { label: "hasher:freeze:f1", value };
    const out = await counted(s);
    assert.equal(out.result.status, "ok", JSON.stringify(value) + ": " + out.result.reason);
    assert.deepEqual(out.calls.filter((c) => c.label === "hasher:freeze:f1").map((c) => c.opts.agentType), ["max:relay", "max:judge"]);
    assert.ok(out.result.gate_log.some((l) => /^slim-fallback: hasher:freeze:f1 /.test(l)));
  }
  // a fallback whose relay misses the digest still gets the one digest retry, and a second miss still stops
  const s = happy();
  s.__slim = { label: "infra:policy", value: null };
  s.__mutate = { label: "infra:policy", fn: (r) => Object.assign({}, r, { digest: "0".repeat(64) }) };
  const out = await run(s, ARGS);
  assert.notEqual(out.result.status, "ok");
  assert.deepEqual(out.build.calls.filter((c) => /^infra:policy(:|$)/.test(c.label)).map((c) => c.label + "@" + c.opts.agentType), ["infra:policy@max:relay", "infra:policy@max:judge", "infra:policy:digest-retry@max:judge"]);
});

test("9.0.18 #257: a valid failed slim result is no fallback: the run stops as today", async () => {
  const want = happy();
  // a schema-valid failed relay (the program slot keys program and file_sha256 are required, nullable)
  want["infra:read-state"] = { status: "failed", reason: "the read was refused", program: null, file_sha256: null };
  const today = await run(want, ARGS);
  const s = happy();
  s.__slim = { label: "infra:read-state", value: { status: "failed", reason: "the read was refused", program: null, file_sha256: null } };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, today.result.status);
  assert.equal(out.result.reason, today.result.reason);
  assert.equal(out.result.stop_gate, today.result.stop_gate);
  assert.deepEqual(out.calls.filter((c) => c.label === "infra:read-state").map((c) => c.opts.agentType), ["max:relay"]);
  assert.ok(!out.result.gate_log.some((l) => /slim-fallback/.test(l)));
});

test("9.0.18 #257: args.slim_relays false runs every relay on its own type from the first agent; a non-boolean stops", async () => {
  const out = await counted(happy(), Object.assign({}, ARGS, { slim_relays: false }));
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.calls.some((c) => c.opts.agentType === RELAY_TYPE));
  for (const c of out.calls) assert.equal(c.opts.agentType, wantAgent(c.label), c.label);
  assert.ok(out.planResult.gate_log.some((l) => /^slim relays off \(args\.slim_relays false\)/.test(l)));
  const on = await counted(happy(), Object.assign({}, ARGS, { slim_relays: true }));
  assert.ok(on.calls.some((c) => c.opts.agentType === RELAY_TYPE));
  const bad = await run(happy(), Object.assign({}, ARGS, { slim_relays: "no" }));
  assert.equal(bad.result.status, "needs_human");
  assert.match(bad.result.reason, /args\.slim_relays must be true or false/);
});

// ------------------------------------------------------------------ review: the engine's own stops are never a fallback

test("9.0.18 #257 review: a Stop raised inside the slim agentT (gitdirStop, a halt) propagates: no fallback, no latch", async () => {
  const e = harnessT({ slim: "stop", base: { status: "ok", reason: "b" } });
  await assert.rejects(e.relayT("p", OPTS("hasher:freeze:f1")), (x) => x instanceof Stop);
  assert.equal(e.calls.length, 1);
  assert.deepEqual(e.state.gateLog, []);
  assert.equal(e.state.agents, 0);
  assert.equal(e.state.slimOff, null);
});

test("9.0.18 #257 review: a slim call that throws once the token budget is spent propagates: no fallback", async () => {
  const e = harnessT({ slim: "throw", base: { status: "ok", reason: "b" } }, { budget: { total: 1000, spent: () => 1000, remaining: () => 0 } });
  await assert.rejects(e.relayT("p", OPTS("infra:policy")), /boom max:relay/);
  assert.equal(e.calls.length, 1);
  assert.deepEqual(e.state.gateLog, []);
  // budget left: a throw is still a slim miss (one fallback)
  const f = harnessT({ slim: "throw", base: { status: "ok", reason: "b" } }, { budget: { total: 1000, spent: () => 10, remaining: () => 990 } });
  assert.deepEqual(await f.relayT("p", OPTS("infra:policy")), { status: "ok", reason: "b" });
  assert.equal(f.calls.length, 2);
  // a null slim answer still falls back once
  const g = harnessT({ slim: null, base: { status: "ok", reason: "b" } });
  assert.deepEqual(await g.relayT("p", OPTS("infra:policy")), { status: "ok", reason: "b" });
  assert.deepEqual(g.calls.map((o) => o.agentType), ["max:relay", "max:judge"]);
});

test("9.0.18 #257 review: a slim hasher whose program refused the worktree (gitdir mark) stops at integrity with no fallback", async () => {
  const s = happy();
  s.__slim = { label: "hasher:freeze:f1", value: { status: "failed", reason: "fleet gitdir check: .git names another git dir" } };
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "integrity", out.result.reason);
  assert.deepEqual(out.calls.filter((c) => c.label === "hasher:freeze:f1").map((c) => c.opts.agentType), ["max:relay"]);
  assert.ok(!out.result.gate_log.some((l) => /slim-fallback/.test(l)));
});

// ------------------------------------------------------------------ review of #216: write relays and pending safety stops

test("9.0.18 #216 review: no write relay is slim, and relayT never falls back for a base infra-writer call", async () => {
  for (const l of WRITE_LABELS) assert.equal(slimLabel(l), false, l);
  // were a write label ever slim, its fallback is refused (its first attempt may have written): the slim answer stands
  const e = harnessT({ slim: null, base: { status: "ok", reason: "b" } }, { labels: '["infra:format-code:"]' });
  assert.equal(await e.relayT("p", OPTS("infra:format-code:r1", "max:infra-writer")), null);
  assert.deepEqual(e.calls.map((o) => o.agentType), ["max:relay"]);
  assert.equal(e.state.agents, 0);
  assert.match(e.state.gateLog.join("\n"), /^slim-fallback: infra:format-code:r1 \(no result\) not run: a write step/);
});

test("9.0.18 #216 review: a null of infra:format-code:r1 is never slim and ends with today's stop", async () => {
  const s = happy();
  s["infra:format-code:r1"] = null;
  const out = await run(s, ARGS);
  assert.notEqual(out.result.status, "ok");
  assert.match(out.result.reason, /infra:format-code:r1 returned no result/);
  assert.deepEqual(out.calls.filter((c) => c.label === "infra:format-code:r1").map((c) => c.opts.agentType), ["max:infra-writer"]);
  assert.ok(!out.result.gate_log.some((l) => /slim-fallback/.test(l)));
});

test("9.0.18 #216 review: no fallback while a safety stop is pending (readRetry's guard)", async () => {
  const e = harnessT({ slim: null, base: { status: "ok", reason: "b" } }, { state: { stopLog: ["safety"] } });
  assert.equal(await e.relayT("p", OPTS("infra:policy")), null);
  assert.equal(e.calls.length, 1);
  assert.equal(e.state.agents, 0);
  assert.match(e.state.gateLog.join("\n"), /not run: a safety stop is pending/);
});
