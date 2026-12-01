// fleet 5.0.0 PR-2 (R2, ledger 1999): yadgar and yaadgaar are never required.
// Preflight reports which ledger read tools the session has (a tool census,
// ledger_tools); the script picks the write-back adapter from it and from the
// task's sources: yaadgaar | yadgar | tracker (the marked issue or Jira comment
// IS the whole write-back, Max's ruling) | none. A task id with no ledger tool
// stops before intake with one plain sentence; a present tool that fails at
// call time stays `failed` and never stops the run. The run result's memory
// notes key is memory_notes (was yadgar_findings), optional.
//
// 7.0.0 (yaadgaar #699): the yadgar ledger is retired. The census asks for
// mcp__yaadgaar__read_task only, every project's task id is a yaadgaar task,
// and a legacy `ledger` source (an old sealed plan ref, or the harness
// default) is inert: adapter none (or tracker), entry unavailable.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { SOURCE, ARGS, BRIEF, happy, run, runOne, inputsOf, call, noUnscripted, sealLegacyLedger } from "./harness.mjs";

const YGET = "mcp__yadgar__task_get";
const YREAD = "mcp__yaadgaar__read_task";
const GH = { kind: "github", ref: "o/r#5", url: "https://github.com/o/r/issues/5", body: "issue" };
const YURN = "yadgar:task:0192";
const YBRIEF = { ...BRIEF, title: "Mark plain scalars", sources: [{ kind: "yaadgaar", ref: "622", url: null, body: "yaadgaar task body", id: YURN }] };
const NO_LEDGER = /no task ledger available; give a URL, Jira key or text/;

// a scenario whose preflight reports the given census
function withCensus(tools, over) {
  const s = happy(over);
  s.preflight = { ledger_tools: tools };
  return s;
}
const listing = (prompt) => ({ status: "ok", reason: "listed", results: inputsOf(prompt).sources.map((x) => ({ key: x.key, status: "ok", has_marker: false })) });
const posting = (prompt) => ({ status: "ok", reason: "posted", results: inputsOf(prompt).posts.map((x) => ({ key: x.key, status: "posted", url: "u" })) });
const LEDGER_LABEL = /^infra:(ledger-|yaadgaar-)/;
// 7.0.0: the yaadgaar read and write steps that find the task and write the section
const yRead = (p) => ({ status: "ok", reason: "read", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "ok", id: t.id, number: t.number, version: 3, has_marker: false })) });
const yWritten = (p) => ({ status: "ok", reason: "ok", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "written" })) });

// the pure adapter function, with the constants it reads, from the source
function loadAdapter() {
  const line = (name) => {
    const m = new RegExp("\\nconst " + name + " = [^\\n]*\\n").exec(SOURCE);
    assert.ok(m, name);
    return m[0];
  };
  const m = /\/\/ LEDGER_ADAPTER_BEGIN\n([\s\S]*?)\/\/ LEDGER_ADAPTER_END/.exec(SOURCE);
  assert.ok(m, "LEDGER_ADAPTER markers");
  return new Function(line("EXTERNAL_KINDS") + line("YAADGAAR_PROJECT_RE") + m[1] + "\nreturn { ledgerAdapter, LEDGER_TOOLS };")();
}

test("5.0.0 R2: ledgerAdapter picks yaadgaar | tracker | none from sources and the census (7.0.0: never yadgar)", () => {
  const { ledgerAdapter, LEDGER_TOOLS } = loadAdapter();
  assert.deepEqual(LEDGER_TOOLS, [YREAD]);
  const L = [{ kind: "ledger", ref: "42" }];
  const Y = [{ kind: "yaadgaar", ref: "622" }];
  // 7.0.0: a legacy ledger source never picks the retired yadgar ledger, on any project
  for (const p of ["m-agahi/x", "yadgarhq/docs"]) {
    assert.equal(ledgerAdapter(p, L, [YGET, YREAD]).adapter, "none");
    assert.match(ledgerAdapter(p, L, [YGET]).reason, /yadgar ledger is retired/);
    assert.equal(ledgerAdapter(p, L.concat([GH]), [YGET]).adapter, "tracker");
  }
  assert.equal(ledgerAdapter("yadgarhq/docs", Y, [YREAD]).adapter, "yaadgaar");
  assert.equal(ledgerAdapter("m-agahi/x", Y, [YREAD]).adapter, "yaadgaar");
  // review of 88eb9b0: the census is advisory: a yaadgaar source keeps its path when the census
  // misses the tool (the step tries it); the reason says the census did not list it
  assert.equal(ledgerAdapter("m-agahi/x", Y, []).adapter, "yaadgaar");
  assert.match(ledgerAdapter("m-agahi/x", Y, []).reason, /census did not list mcp__yaadgaar__read_task/);
  assert.equal(ledgerAdapter("m-agahi/x", Y, [YREAD]).reason, null);
  // a non-ledger source needs no tool: tracker or none, census or not
  assert.equal(ledgerAdapter("m-agahi/x", [GH], []).adapter, "tracker");
  assert.equal(ledgerAdapter("m-agahi/x", [{ kind: "jira", ref: "ABC-1" }], [YGET, YREAD]).adapter, "tracker");
  const none = ledgerAdapter("m-agahi/x", [{ kind: "text", ref: "text" }], [YGET, YREAD]);
  assert.equal(none.adapter, "none");
  assert.match(none.reason, /nothing to write back/);
  // pure: same answer twice, inputs untouched
  const src = [{ kind: "yaadgaar", ref: "1" }];
  const tools = [YREAD];
  assert.deepEqual(ledgerAdapter("o/r", src, tools), ledgerAdapter("o/r", src, tools));
  assert.deepEqual(src, [{ kind: "yaadgaar", ref: "1" }]);
  assert.deepEqual(tools, [YREAD]);
});

// PR #48 ruling 1: was "typed and required"; the census is advisory, so optional and nullable
test("5.0.0 R2: the preflight census is typed, optional and nullable; the prompt names the candidate tools and how an absent server shows", async () => {
  const out = await run(happy(), ARGS);
  const pre = call(out, "preflight");
  const sch = pre.opts.schema;
  assert.ok(!(sch.required || []).includes("ledger_tools"), "ledger_tools is not required");
  assert.deepEqual(sch.properties.ledger_tools, { type: ["array", "null"], items: { type: "string" } });
  assert.match(pre.prompt, /ToolSearch/);
  // 7.0.0: the yaadgaar read tool only
  assert.match(pre.prompt, /select:mcp__yaadgaar__read_task` \(max_results 1\)/);
  assert.match(pre.prompt, /absent|not configured|disconnected/);
  assert.match(pre.prompt, /Never call/);
});

test("5.0.0 R2: census [] + GitHub issue: build ok, adapter tracker, ledger_status none, exactly one marked comment, no ledger step", async () => {
  const s = withCensus([], { brief: { ...BRIEF, sources: [GH] }, script: { "infra:comments-list": listing, "infra:comments-post": posting } });
  const out = await run(s, { ...ARGS, input: GH.url, confirm: "ask" });
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.ledger_adapter, "tracker");
  assert.match(out.result.ledger_reason, /tracker comment/);
  assert.equal(out.result.ledger_status, "none");
  assert.equal(out.result.comment_status, "posted");
  assert.deepEqual(out.result.write_back.ledger, []);
  assert.equal(out.result.write_back.comments.length, 1);
  const posts = inputsOf(call(out, "infra:comments-post").prompt).posts;
  assert.equal(posts.length, 1);
  assert.match(posts[0].text, /fleet:/);
  assert.ok(!out.labels.some((l) => LEDGER_LABEL.test(l)), out.labels.join(", "));
  // intake gets the census as a hint (review of 88eb9b0: advisory, never "none")
  const it = inputsOf(call(out, "intake").prompt);
  assert.deepEqual(it.ledger_tools, []);
  assert.equal(it.ledger, "yaadgaar");
});

test("5.0.0 R2: census [] + plain text: adapter none, ledger_status none, the reason in the result, run ok", async () => {
  const s = withCensus([], { brief: { ...BRIEF, sources: [{ kind: "text", ref: "text", url: null, body: "add a thing" }] } });
  const out = await run(s, { ...ARGS, input: "add a thing", confirm: "ask" });
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.ledger_adapter, "none");
  assert.match(out.result.ledger_reason, /nothing to write back/);
  assert.equal(out.result.ledger_status, "none");
  assert.equal(out.result.comment_status, "none");
});

// intake's answer when ToolSearch finds no ledger tool: every call absent
function absentIntake(prompt) {
  const i = inputsOf(prompt);
  const tools = i.ledger === "yaadgaar" ? [YREAD] : i.ledger === "yadgar" ? [YGET] : [YREAD, YGET];
  return {
    status: "needs_human",
    reason: "no task ledger available; give a URL, Jira key or text",
    tried: tools.map((t) => ({ ledger: t === YREAD ? "yaadgaar" : "yadgar", project: i.project, call: t, error: "absent" })),
  };
}

test("5.0.0 R2 (review of 88eb9b0): census [] + a task id still dispatches intake; intake reporting absent stops with the plain sentence", async () => {
  // (7.0.0 review F1: an L<N> input stops before intake; v700_legacy_gate)
  for (const input of ["123", "#123", "yaadgaar #123"]) {
    for (const project of ["m-agahi/x", "yadgarhq/docs", undefined]) {
      const a = { ...ARGS, input, confirm: "ask" };
      if (project === undefined) delete a.project;
      else a.project = project;
      const s = withCensus([]);
      s.intake = absentIntake;
      const out = await runOne(s, a);
      assert.ok(out.labels.includes("intake"), "intake is dispatched: " + out.labels.join(", "));
      // the census is a hint only: intake is told to try the ledger tool
      const it = call(out, "intake");
      assert.notEqual(inputsOf(it.prompt).ledger, "none", input + " " + project);
      assert.match(it.prompt, /advisory/);
      assert.equal(out.result.status, "needs_human", input + " " + project);
      assert.match(out.result.reason, NO_LEDGER, input);
      // the real census and the tool this project's ledger needs
      assert.match(out.result.reason, /census: \[\]/);
      // 7.0.0: every project's ledger is yaadgaar
      assert.match(out.result.reason, /needs mcp__yaadgaar__read_task\)/, input + " " + project);
    }
  }
  // the census that preflight reported is printed as it is
  const s = withCensus([YREAD]);
  s.intake = absentIntake;
  const y = await runOne(s, { ...ARGS, input: "#622", project: "yadgarhq/docs", confirm: "ask" });
  assert.equal(y.result.status, "needs_human");
  assert.match(y.result.reason, NO_LEDGER);
  assert.match(y.result.reason, /census: \["mcp__yaadgaar__read_task"\]/);
  // 7.0.0: a yadgar tool in the census is not a ledger tool any more
  const g = withCensus([YGET]);
  g.intake = absentIntake;
  const z = await runOne(g, { ...ARGS, input: "#622", confirm: "ask" });
  assert.match(z.result.reason, /census: \[\]/);
});

test("5.0.0 R2 (review of 88eb9b0): a wrong census [] for a yaadgaar user: intake finds the tool, the build ends ok (7.0.0: any project)", async () => {
  const s = withCensus([], { brief: YBRIEF, script: { "infra:yaadgaar-read": yRead, "infra:yaadgaar-writeback": yWritten } });
  Object.assign(s, { "infra:yaadgaar-read": yRead, "infra:yaadgaar-writeback": yWritten });
  const out = await run(s, { ...ARGS, input: "#622", confirm: "ask" });
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(inputsOf(call(out, "intake").prompt).ledger, "yaadgaar");
  // the write-back still dispatches the read and the writer, which find the tool
  assert.ok(out.labels.includes("infra:yaadgaar-read"), out.labels.join(", "));
  assert.ok(out.labels.includes("infra:yaadgaar-writeback"), out.labels.join(", "));
  assert.equal(out.result.ledger_status, "ok");
  assert.equal(out.result.ledger_adapter, "yaadgaar");
  assert.deepEqual(out.result.write_back.ledger.map((e) => e.status), ["written"]);
});

test("5.0.0 R2 (review of 88eb9b0): an intake stop that is not all-absent keeps today's reason", async () => {
  const s = withCensus([]);
  s.intake = { status: "needs_human", reason: "task 123 not found", tried: [{ ledger: "yaadgaar", project: "o/r", call: "read_task(number=123)", error: "not found" }] };
  const out = await runOne(s, { ...ARGS, input: "#123", confirm: "ask" });
  assert.equal(out.result.status, "needs_human");
  assert.doesNotMatch(out.result.reason, NO_LEDGER);
  assert.match(out.result.reason, /not found/);
});

test("5.0.0 R2: census with mcp__yadgar__task_get, project m-agahi/x (7.0.0): not a ledger tool; a legacy source is inert", async () => {
  const s = withCensus([YGET]);
  s.workspace = { ...s.workspace, remote_slug: "m-agahi/x" };
  // 7.0.0 review F1: plan mode refuses a legacy source; a ref sealed before 7.0.0 carries one
  const plan = await runOne(s, { ...ARGS, project: "m-agahi/x", confirm: "ask" });
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  const old = sealLegacyLedger(s, plan.result.plan_ref);
  const b = await runOne(s, { mode: "build", plan_ref: old, date: ARGS.date, project: "m-agahi/x" });
  const out = { ...b, calls: plan.calls.concat(b.calls), labels: plan.labels.concat(b.labels), unscripted: plan.unscripted.concat(b.unscripted) };
  noUnscripted(out);
  assert.equal(out.result.status, "ok", out.result.reason);
  const it = inputsOf(call(out, "intake").prompt);
  assert.equal(it.ledger, "yaadgaar");
  assert.deepEqual(it.ledger_tools, []);
  assert.ok(!out.labels.some((l) => LEDGER_LABEL.test(l)), out.labels.join(", "));
  assert.equal(out.result.ledger_adapter, "none");
  assert.match(out.result.ledger_reason, /yadgar ledger is retired/);
  assert.equal(out.result.ledger_status, "unavailable");
});

test("5.0.0 R2: no project and the yaadgaar tool (7.0.0): intake reads yaadgaar and records an absent tool", async () => {
  const a = { ...ARGS, input: "#622", confirm: "ask" };
  delete a.project;
  const out = await runOne(withCensus([YREAD], { brief: YBRIEF }), a);
  const it = call(out, "intake");
  assert.equal(inputsOf(it.prompt).ledger, "yaadgaar");
  assert.deepEqual(inputsOf(it.prompt).ledger_tools, [YREAD]);
  assert.match(it.prompt, /error \\?"absent\\?"/);
});

test("5.0.0 R2: yadgarhq/ project + yaadgaar tool: adapter yaadgaar, the yaadgaar write-back runs", async () => {
  const s = withCensus([YREAD], { brief: YBRIEF });
  const plan = await runOne(s, { ...ARGS, input: "yaadgaar #622", project: "yadgarhq/docs", confirm: "ask" });
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  assert.equal(inputsOf(call(plan, "intake").prompt).ledger, "yaadgaar");
  s["infra:yaadgaar-read"] = (p) => ({ status: "ok", reason: "read", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "ok", id: t.id, number: t.number, version: 3, has_marker: false })) });
  s["infra:yaadgaar-writeback"] = (p) => ({ status: "ok", reason: "ok", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "written" })) });
  const out = await runOne(s, { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "yadgarhq/docs" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.ledger_adapter, "yaadgaar");
  assert.equal(out.result.ledger_status, "ok");
  assert.ok(!out.labels.some((l) => /^infra:ledger-/.test(l)), "never the yadgar ledger");
});

test("5.0.0 R2: a present ledger tool failing at call time stays failed; the run is ok", async () => {
  const fail = (p) => ({ status: "ok", reason: "x", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "failed", reason: "MCP error -32000: connection closed" })) });
  const s = withCensus([YREAD], { brief: YBRIEF });
  Object.assign(s, { "infra:yaadgaar-read": yRead, "infra:yaadgaar-writeback": fail });
  const out = await run(s, { ...ARGS, input: "#622", confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.ledger_adapter, "yaadgaar");
  assert.equal(out.result.ledger_status, "failed");
  assert.match(out.result.write_back.ledger[0].reason, /connection closed/);
  assert.match(out.result.write_back.ledger[0].section_text, /fleet:y622/);
});

test("5.0.0 R2 (review of 88eb9b0): the ledger tool gone at build time: the read is still dispatched; it reports unavailable -> section handed back, run ok", async () => {
  // 7.0.0: a yaadgaar task on a project outside yadgarhq/
  const s = withCensus([YREAD], { brief: YBRIEF });
  const plan = await runOne(s, { ...ARGS, input: "#622", confirm: "ask" });
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  s.preflight = { ledger_tools: [] };
  s["infra:yaadgaar-read"] = (p) => ({ status: "ok", reason: "absent", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "unavailable", reason: "ToolSearch found no mcp__yaadgaar__read_task" })) });
  const out = await runOne(s, { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: ARGS.project });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.labels.includes("infra:yaadgaar-read"), "the census never skips the read");
  assert.match(call(out, "infra:yaadgaar-read").prompt, /status unavailable/);
  assert.ok(!out.labels.includes("infra:yaadgaar-writeback"));
  assert.equal(out.result.ledger_status, "unavailable");
  assert.equal(out.result.ledger_adapter, "none");
  assert.match(out.result.ledger_reason, /ledger tool absent \(reported by the read step\)/);
  const e = out.result.write_back.ledger[0];
  assert.equal(e.status, "unavailable");
  assert.match(e.reason, /ToolSearch found no mcp__yaadgaar__read_task/);
  assert.match(e.section_text, /fleet:y622/);
});

test("5.0.0 R2 (review of 88eb9b0): the yaadgaar read reports unavailable -> unavailable, run ok", async () => {
  const s = withCensus([YREAD], { brief: YBRIEF });
  const plan = await runOne(s, { ...ARGS, input: "yaadgaar #622", project: "yadgarhq/docs", confirm: "ask" });
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  s.preflight = { ledger_tools: [] };
  s["infra:yaadgaar-read"] = (p) => ({ status: "ok", reason: "absent", results: inputsOf(p).tasks.map((t) => ({ key: t.key, status: "unavailable", reason: "no read_task tool" })) });
  const out = await runOne(s, { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "yadgarhq/docs" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.labels.includes("infra:yaadgaar-read"));
  assert.match(call(out, "infra:yaadgaar-read").prompt, /status unavailable/);
  assert.equal(out.result.ledger_status, "unavailable");
  assert.equal(out.result.write_back.ledger[0].status, "unavailable");
  assert.match(out.result.write_back.ledger[0].section_text, /fleet:y622/);
});

test("5.0.0 R2 (review of 88eb9b0): a malformed census counts as [] and never blocks: the ledger path still runs", async () => {
  const s = happy({ brief: YBRIEF });
  Object.assign(s, { "infra:yaadgaar-read": yRead, "infra:yaadgaar-writeback": yWritten });
  s.preflight = { ledger_tools: "mcp__yaadgaar__read_task" };
  const out = await run(s, { ...ARGS, input: "#622", confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  // 8.9.18 review of a319963 (D1): the non-list census is the last field, after "; advisory"
  assert.ok(out.logs.some((l) => /^ledger tools: none; advisory; census not a list: "mcp__yaadgaar__read_task"$/.test(l)), "logged");
  assert.equal(out.result.ledger_status, "ok");
});

test("5.0.0 R2: memory_notes replaces yadgar_findings in the result; optional on every role", async () => {
  // 5.0.0 R3: the harness's happy roles return memory_notes (yadgar_findings is gone)
  const s = happy();
  s["role:fleet-coder:r1"] = Object.assign({}, s["role:fleet-coder:r1"], { memory_notes: ["coder note"] });
  const out = await run(s, { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!("yadgar_findings" in out.result), "no yadgar_findings key");
  assert.ok(Array.isArray(out.result.memory_notes));
  const roles = out.result.memory_notes.map((x) => x.role);
  assert.ok(roles.includes("fleet-coder"));
  assert.ok(roles.includes("fleet-pr-opener"));
  assert.deepEqual(out.result.memory_notes.find((x) => x.role === "fleet-coder").notes, ["coder note"]);
  // absent everywhere: an empty list, run ok
  const bare = happy();
  for (const k of Object.keys(bare)) if (k.startsWith("role:") && bare[k] && typeof bare[k] === "object") delete bare[k].memory_notes;
  const o2 = await run(bare, { ...ARGS, confirm: "ask" });
  assert.equal(o2.result.status, "ok", o2.result.reason);
  assert.deepEqual(o2.result.memory_notes, []);
  // never required by any role schema
  for (const c of out.calls.filter((x) => x.label.startsWith("role:"))) {
    assert.ok(!c.opts.schema.required.includes("memory_notes"), c.label);
    assert.deepEqual(c.opts.schema.properties.memory_notes.type, ["array", "null"], c.label); // PR #48 ruling 1: nullable
  }
});

test("5.0.0 R2: the intent judge gets ledger_task only from a ledger adapter, and never tracker comments", () => {
  const i = SOURCE.indexOf("async function autoGates(");
  const body = SOURCE.slice(i, SOURCE.indexOf("\n}\n", i)).replace(/^\s*\/\/.*$/gm, "");
  assert.match(body, /ledgerAdapter\(/);
  assert.match(body, /ledger_task: ledger \?/);
  // no tracker comment listing feeds the judge (code only; comments stripped)
  assert.doesNotMatch(body, /comments/);
});

// 8.9.18 (yaadgaar #132): in wf_97ada95c-56c the preflight agent returned mcp__yadgar__read_task (another
// server, the same suffix) and the filter dropped it with no trace: "ledger tools: none; advisory". The prompt
// asks for the names exactly as written; the gate line names each dropped entry, rendered safely, and nothing halts
const ledgerLine = (out) => out.logs.find((l) => /ledger tools: /.test(l));
const RLO = String.fromCharCode(0x202e);

test("8.9.18 #132: the census prompt asks for each name exactly as written; another server's tool of the same suffix stays out", async () => {
  const pre = call(await run(happy(), ARGS), "preflight");
  assert.match(pre.prompt, /exactly as written in the query/);
  assert.match(pre.prompt, /another mcp__<server>__ prefix is not one of these names/);
  // review of #134 (Max): only a name ToolSearch returned a schema for; the agent's own tool list is no source
  assert.match(pre.prompt, /every one of these names that ToolSearch returned a schema for; \[\] when none\./);
  assert.doesNotMatch(pre.prompt, /already in your tool list/);
});

test("8.9.18 #132: a census of another server's name: none, advisory, the dropped name logged, the run ok", async () => {
  const out = await run(withCensus(["mcp__yadgar__read_task"]), { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.match(ledgerLine(out), /ledger tools: none; advisory; dropped: \["mcp__yadgar__read_task"\]$/);
});

test("8.9.18 #132: a mixed census keeps the allowed name and lists only the others; an exact census lists nothing dropped", async () => {
  const mixed = await run(withCensus([YREAD, "mcp__yadgar__read_task", YREAD]), { ...ARGS, confirm: "ask" });
  assert.equal(mixed.result.status, "ok", mixed.result.reason);
  assert.match(ledgerLine(mixed), /ledger tools: mcp__yaadgaar__read_task; advisory; dropped: \["mcp__yadgar__read_task"\]$/);
  const exact = await run(withCensus([YREAD]), { ...ARGS, confirm: "ask" });
  assert.match(ledgerLine(exact), /ledger tools: mcp__yaadgaar__read_task; advisory$/);
});

test("8.9.18 #132: dropped entries are agent text: control, format and separator characters, backticks and <> as ?, each capped, a non-string as ?, at most 5 shown", async () => {
  const out = await run(withCensus(["a\nb`c‮d<e>", "x".repeat(500), 7, "d", "d", "e", "f", "g"]), { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const line = ledgerLine(out);
  assert.ok(!line.includes("\n") && !line.includes(RLO) && !/[`<>]/.test(line), JSON.stringify(line));
  assert.match(line, /; dropped: \["a\?b\?c\?d\?e\?","x{100}","\?","d","e"\] \(\+2 more\)$/);
});

test("8.9.18 review of #134 (N1): a dropped name cannot pose as a separator: it stays inside one JSON string", async () => {
  const out = await run(withCensus(["x; dropped: none", 'q"]; dropped: none']), { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const line = ledgerLine(out);
  assert.equal(line.split("; dropped: [").length, 2, line);
  assert.equal(line.split('"; dropped: ').length, 1, line);
  // review of 1dc5709 (E2): each ; in a dropped name is ? as well
  assert.match(line, /; advisory; dropped: \["x\? dropped: none","q\\"\]\? dropped: none"\]$/);
});

// review of a319963 (D3): a behaviour test in place of the source regex. Six distinct raw entries that all render
// as "a?": deduplicated raw and cut to 5 before advText, so five show and one more is counted (render-then-dedupe
// would show one)
test("8.9.18 review of #134 (N2): the 5-cap is applied to the deduplicated raw entries before advText renders them", async () => {
  const out = await run(withCensus(["a\n", "a\t", "a\r", "a\v", "a\f", "a\x01", "a\n"]), { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.match(ledgerLine(out), /; advisory; dropped: \["a\?","a\?","a\?","a\?","a\?"\] \(\+1 more\)$/);
});

test("8.9.18 review of #134 (N4, D2): a census that is not a list is cut to 200 code points by advText, then shown as one JSON string", async () => {
  const s = happy();
  s.preflight = { ledger_tools: "a\nb`" + RLO + "<c>" + "y".repeat(1000) };
  const out = await run(s, { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const line = ledgerLine(out);
  assert.ok(!line.includes("\n") && !line.includes(RLO) && !/[`<>]/.test(line), JSON.stringify(line));
  assert.match(line, /^ledger tools: none; advisory; census not a list: "a\?b\?\?\?c\?y{192}"$/);
  // valid JSON however the cut falls: an object census is cut as its JSON text, then quoted
  const o = happy();
  o.preflight = { ledger_tools: { k: "z".repeat(500) } };
  const ol = ledgerLine(await run(o, { ...ARGS, confirm: "ask" }));
  const tail = ol.slice(ol.indexOf("census not a list: ") + 19);
  assert.equal(Array.from(JSON.parse(tail)).length, 200, ol);
});

test("8.9.18 review of a319963 (D1): a non-list census cannot forge a '; dropped: ' or '; advisory' field", async () => {
  const s = happy();
  s.preflight = { ledger_tools: 'x); advisory; dropped: ["evil"]' };
  const out = await run(s, { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const line = ledgerLine(out);
  assert.equal(line, 'ledger tools: none; advisory; census not a list: "x)? advisory? dropped: [\\"evil\\"]"');
  assert.equal(line.split("; dropped: ").length, 1, line);
  assert.equal(line.split("; advisory").length, 2, line);
});

// review of 1dc5709 (E1, E2): no agent text forms a ; in either field: not a plain ;, not U+037E (; under NFC),
// not U+FF1B (; under NFKC); each field still parses as JSON
const GREEK_Q = String.fromCharCode(0x037e);
const FULL_SEMI = String.fromCharCode(0xff1b);
// security review of 0612cbf: every code point whose NFKC holds a ;: U+FE54 small, U+FE14 vertical
const SMALL_SEMI = String.fromCharCode(0xfe54);
const VERT_SEMI = String.fromCharCode(0xfe14);
const SEMIS_NFKC = [];
for (let c = 0; c <= 0x10ffff; c++) if (!(c >= 0xd800 && c <= 0xdfff) && String.fromCodePoint(c).normalize("NFKC").includes(";")) SEMIS_NFKC.push(String.fromCodePoint(c));
function noForgedFields(line, dropped) {
  for (const form of [line, line.normalize("NFC"), line.normalize("NFKC")]) {
    assert.equal(form.split("; advisory").length, 2, line);
    assert.equal(form.split("; dropped: ").length, dropped ? 2 : 1, line);
    assert.equal(form.split("; census not a list: ").length, dropped ? 1 : 2, line);
  }
  for (const ch of SEMIS_NFKC) if (ch !== ";") assert.ok(!line.includes(ch), line);
}

test("8.9.18 review of 1dc5709 (E1, E2): a dropped name cannot forge a field, with ;, U+037E or U+FF1B", async () => {
  const out = await run(withCensus(['x; advisory; census not a list: "y"', "a" + GREEK_Q + " advisory", "b" + FULL_SEMI + " dropped: [1]", "c" + SMALL_SEMI + " advisory", "d" + VERT_SEMI + " dropped: [2]"]), { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const line = ledgerLine(out);
  noForgedFields(line, true);
  const field = JSON.parse(line.slice(line.indexOf("; dropped: ") + 11));
  assert.deepEqual(field, ['x? advisory? census not a list: "y"', "a? advisory", "b? dropped: [1]", "c? advisory", "d? dropped: [2]"]);
  assert.ok(SEMIS_NFKC.includes(SMALL_SEMI) && SEMIS_NFKC.includes(VERT_SEMI) && SEMIS_NFKC.includes(FULL_SEMI) && SEMIS_NFKC.includes(GREEK_Q), JSON.stringify(SEMIS_NFKC));
});

test("8.9.18 review of 1dc5709 (E1): a census that is not a list cannot forge a field with U+037E or U+FF1B", async () => {
  const s = happy();
  s.preflight = { ledger_tools: "x" + GREEK_Q + " advisory" + FULL_SEMI + " dropped: [1]; advisory" + SMALL_SEMI + " advisory" + VERT_SEMI + " dropped: [2]" };
  const out = await run(s, { ...ARGS, confirm: "ask" });
  assert.equal(out.result.status, "ok", out.result.reason);
  const line = ledgerLine(out);
  noForgedFields(line, false);
  assert.equal(JSON.parse(line.slice(line.indexOf("; census not a list: ") + 21)), "x? advisory? dropped: [1]? advisory? advisory? dropped: [2]");
});
