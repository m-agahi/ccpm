// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 1 and 4.2): the harness
// emulates Claude Code's workflow(name, args) for a child workflow.
//
// The runtime (2.1.330, the feasibility spike): a plugin-qualified name runs
// that workflow file in its own realm; args and the return value are deep
// clones (an undefined property is dropped, a function cannot cross);
// workflow() inside a child rejects with NESTING_TEXT; a child throw reaches
// the parent as a new Error with the same name and message only; child log
// lines get the prefix `[<name>] `. The stub asserts that every value
// crossing the seam is a JSON fixed point, so a value the clone would change
// fails the test (ADR-0645: a lost field must not make a gate pass). Toy
// scripts drive the stub; 8.10.0: the real seam (the engine's buildFromRef
// stub, the child's entry) is tested at the end of this file.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runOne, run, happy, ARGS, makeWorkflow, childDists, NESTING_TEXT, isJsonFixed, DISTS, compile, ThrowingDate, SafeMath } from "./harness.mjs";

const toy = (body) => 'export const meta = {\n  name: "toy",\n};\n' + body;
const CHILD = "ccpmcwf:toy-child";

test("8.9.40 #113: NESTING_TEXT is Claude Code 2.1.330's nesting rejection, byte for byte", () => {
  assert.equal(NESTING_TEXT, "workflow() cannot be called from within a child workflow — nesting is limited to one level. Inline the inner script or call its agents directly.");
});

test("8.10.0 #113: the run's one child workflow is ccpmcwf:build-run, the run dist", () => {
  assert.deepEqual(childDists(), { "ccpmcwf:build-run": DISTS.run });
});

test("8.9.40 #113: isJsonFixed is true only for a value JSON round-trips unchanged", () => {
  for (const ok of [null, 1, "s", true, [], {}, { a: [1, { b: null }] }]) assert.equal(isJsonFixed(ok), true, JSON.stringify(ok));
  for (const bad of [{ a: undefined }, [undefined], { f() {} }, { n: NaN }, { d: new Map() }, { i: Infinity }, { t: new Set([1]) }]) assert.equal(isJsonFixed(bad), false);
  assert.equal(isJsonFixed(undefined), true);
});

test("8.10.2 #113 PR4: isJsonFixed is strict: -0, a null-prototype object and a boxed value are not fixed points", () => {
  const bad = [-0, { z: -0 }, Object.create(null), { o: Object.assign(Object.create(null), { a: 1 }) }, [new Number(1)]];
  bad.forEach((x, i) => assert.equal(isJsonFixed(x), false, "case " + i));
});

test("8.9.40 #113: a parent calls a child by its plugin-qualified name; args and return are clones; the child has its own scope", async () => {
  const parent = toy(
    "const sent = { n: 1, nested: { a: [1, 2] } };\n" +
      "var secret = 42;\n" +
      "const r = await workflow(" + JSON.stringify(CHILD) + ", sent);\n" +
      "return { r, sentAfter: sent, same: r.echo === sent };\n",
  );
  const child = toy("args.n = 99;\nreturn { echo: args, sees: typeof secret };\n");
  const out = await runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" });
  assert.deepEqual(out.result, { r: { echo: { n: 99, nested: { a: [1, 2] } }, sees: "undefined" }, sentAfter: { n: 1, nested: { a: [1, 2] } }, same: false });
});

test("8.9.40 #113: workflow() inside a child rejects with the nesting text; at top level a scriptPath call rejects with another text", async () => {
  const parent = toy(
    "let top;\n" +
      'try { await workflow({ scriptPath: "" }); } catch (e) { top = e.message; }\n' +
      "const inner = await workflow(" + JSON.stringify(CHILD) + ", {});\n" +
      "return { top, inner };\n",
  );
  const child = toy('try { await workflow({ scriptPath: "" }); return { nested: "resolved" }; } catch (e) { return { nested: e.message }; }\n');
  const out = await runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" });
  assert.equal(out.result.inner.nested, NESTING_TEXT);
  assert.equal(typeof out.result.top, "string");
  assert.notEqual(out.result.top, NESTING_TEXT);
  assert.match(out.result.top, /^workflow\(\{scriptPath: ''\}\): /);
});

test("8.9.40 #113: an unknown name and a bad reference reject the way the runtime does", async () => {
  const wf = makeWorkflow({ children: { [CHILD]: "x" }, runChild: async () => null });
  await assert.rejects(wf("toy-child", {}), /^Error: workflow\('toy-child'\): no workflow with that name\. Available: ccpmcwf:toy-child$/);
  await assert.rejects(wf(42, {}), (e) => e instanceof TypeError && e.message === "workflow() expects a workflow name (string) or {scriptPath: string}");
  const none = makeWorkflow({ children: {}, runChild: async () => null });
  await assert.rejects(none("ccpmcwf:build-run", {}), /Available: \(none\)$/);
});

test("8.9.40 #113: a child throw reaches the parent as a plain Error with the name and the message only", async () => {
  const parent = toy(
    "class Stop extends Error {}\n" +
      "try { await workflow(" + JSON.stringify(CHILD) + ", {}); } catch (e) {\n" +
      "  return { name: e.name, message: e.message, isStop: e instanceof Stop, plain: Object.getPrototypeOf(e) === Error.prototype, payload: 'payload' in e };\n" +
      "}\n",
  );
  const child = toy('class Stop extends Error { constructor(m) { super(m); this.name = "Stop"; this.payload = { status: "needs_human" }; } }\nthrow new Stop("child stop text");\n');
  const out = await runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" });
  assert.deepEqual(out.result, { name: "Stop", message: "child stop text", isStop: false, plain: true, payload: false });
});

test("8.9.40 #113: child log lines get the [<name>] prefix (rawLogs; 8.10.0: logs holds the line as written) and share the run's log and phase recorders in order", async () => {
  const parent = toy('log("p1");\nphase("P");\nawait workflow(' + JSON.stringify(CHILD) + ', {});\nlog("p2");\nreturn null;\n');
  const child = toy('log("c1");\nphase("C");\nreturn null;\n');
  const out = await runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" });
  assert.deepEqual(out.rawLogs, ["p1", "[" + CHILD + "] c1", "p2"]);
  assert.deepEqual(out.logs, ["p1", "c1", "p2"]);
  assert.deepEqual(out.phases, ["P", "C"]);
});

test("8.9.40 #113: args that are no JSON fixed point fail the run even when the parent catches the error", async () => {
  const parent = toy("try { await workflow(" + JSON.stringify(CHILD) + ", { a: undefined }); } catch (e) { return 'caught'; }\n");
  const child = toy("return null;\n");
  await assert.rejects(runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" }), /args into .*not a JSON fixed point/s);
});

test("8.9.40 #113: a return value that is no JSON fixed point fails the run even when the parent catches the error", async () => {
  const parent = toy("try { await workflow(" + JSON.stringify(CHILD) + ", {}); } catch (e) { return 'caught'; }\nreturn 'passed';\n");
  for (const ret of ["{ m: new Map() }", "{ x: undefined }", "{ f: () => 1 }", "{ n: NaN }"]) {
    const child = toy("return " + ret + ";\n");
    await assert.rejects(runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" }), /return of .*not a JSON fixed point/s, ret);
  }
});

test("8.9.40 #113: the child shares the parent's budget object", async () => {
  const parent = toy("const r = await workflow(" + JSON.stringify(CHILD) + ", {});\nreturn { r, same: budget.total };\n");
  const child = toy("return { total: budget.total, rem: budget.remaining() };\n");
  const budget = { total: 7, spent: () => 0, remaining: () => 5 };
  const out = await runOne({ __source: parent, __children: { [CHILD]: child }, __budget: budget }, { mode: "plan" });
  assert.deepEqual(out.result, { r: { total: 7, rem: 5 }, same: 7 });
});

// ---------------------------------------------------------------- 8.10.0: the real seam

const RUN = "ccpmcwf:build-run";
const VERSION = /\nconst FLEET_VERSION="([^"]+)";\n/.exec(DISTS.run)[1];
const never = () => {
  throw new Error("no agent may run");
};
// the child dist called directly with args and a workflow() stub
async function child(args, wf) {
  const logs = [];
  const out = await compile(null, "run")(never, never, never, () => {}, (m) => logs.push(m), args, { total: null, spent: () => 0, remaining: () => Infinity }, wf, ThrowingDate, SafeMath);
  return { out, logs };
}
const nested = async () => {
  throw new Error(NESTING_TEXT);
};
// a build of happy() with a changed child text
const withChild = (edit) => Object.assign(happy(), { __children: { [RUN]: edit(DISTS.run) } });
const sub = (text, a, b) => {
  assert.ok(text.includes(a), "fixture: " + a);
  return text.replace(a, b);
};
const stopOf = (out) => ({ status: out.result.status, cls: out.result.stop_class, gate: out.result.stop_gate });

test("8.10.0 #113: a happy plan then build runs the build in the child: the build agents are the child's, the result is the same shape", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.build.rawLogs.some((l) => l.startsWith("[" + RUN + "] ")), "child log lines");
  assert.ok(!out.plan.rawLogs.some((l) => l.startsWith("[" + RUN + "] ")), "plan mode (confirm ask) never calls the child");
});

test("8.10.0 #113: the child refuses a top-level call (fail closed): any other rejection text, or none", async () => {
  for (const wf of [async () => { throw new Error("workflow({scriptPath: ''}): ENOENT"); }, async () => ({})]) {
    const { out, logs } = await child({ v: VERSION, pins: "x", g: {}, a: {} }, wf);
    assert.equal(out.status, "needs_human");
    assert.equal(out.stop_class, "safety");
    assert.deepEqual(out.recover, { class: "safety", action: "none" });
    assert.match(out.reason, /^ccpmcwf:build-run is the build half of ccpmcwf:build-engine and runs only as its child workflow\. Run \/build-task <task>/);
    assert.equal(out.refused, out.reason);
    assert.deepEqual(logs, [out.reason]);
  }
});

test("8.10.0 #113: the child refuses a version, a pin digest or an envelope that is not the parent's", async () => {
  const a = await child({ v: "0.0.1", pins: "x" }, nested);
  assert.deepEqual(Object.keys(a.out).sort(), ["pins", "refused", "v"]);
  assert.match(a.out.refused, /^the parent is fleet "0\.0\.1", this child is /);
  const pins = a.out.pins;
  assert.match(pins, /^[0-9a-f]{64}$/);
  assert.match((await child({ v: VERSION, pins: "0".repeat(64) }, nested)).out.refused, /pin tables/);
  assert.match((await child(null, nested)).out.refused, /not an object/);
  assert.match((await child({ v: VERSION, pins, g: { state: {} }, a: {} }, nested)).out.refused, /no module state/);
  assert.deepEqual((await child({ v: VERSION, pins, probe: true }, nested)).out, { v: VERSION, pins, probe: true });
});

test("8.10.0 #113: a child of another fleet version or other pin tables is a safety stop at gate contract, no repair", async () => {
  for (const [what, edit, re] of [
    ["version", (t) => sub(t, 'const FLEET_VERSION="' + VERSION + '";', 'const FLEET_VERSION="0.0.1";'), /the child refused: the parent is fleet "[^"]+", this child is 0\.0\.1/],
    ["pins", (t) => t.replace(/("changed_defs": ")[0-9a-f]{64}/, "$1" + "0".repeat(64)), /the child refused: the parent's pin tables/],
  ]) {
    const out = await run(withChild(edit), ARGS);
    assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" }, what);
    assert.match(out.result.reason, /^engine split seam: /, what);
    assert.match(out.result.reason, re, what);
    assert.match(out.result.reason, /no repair/);
    assert.equal(out.result.recover.action, "none", what);
  }
});

test("8.10.0 #113: the parent checks the answer's shape: an unknown key, two results, no state", async () => {
  // 8.10.2 (#113 PR4): the answer is made and checked to clone inside a try
  const RET = "const ans=seamPack(Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG()},res));\nJSON.stringify(ans);\nreturn ans;";
  for (const [ret, re] of [
    ["return seamPack(Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG(),extra:1},res));", /unknown key\(s\) extra/],
    ["return seamPack(Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG(),crash:{name:'E',message:'m'}},res));", /has (out|replan|stop), crash, not exactly one/],
    ["return seamPack(Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST},res));", /no module state/],
    ["return Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamStrip(seamG())},seamStrip(res));", /no links list/],
    ["const x=seamPack(Object.assign({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG()},res));x.links.push([['g','nope','x'],['g','state']]);return x;", /a link of the child's answer leads nowhere/],
    ["return [1];", /answered an array/],
  ]) {
    const out = await run(withChild((t) => sub(t, RET, ret)), ARGS);
    assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" }, ret);
    assert.match(out.result.reason, re, ret);
  }
});

test("8.10.0 #113: a child that is not installed is a seam stop", async () => {
  const out = await run(Object.assign(happy(), { __children: {} }), ARGS);
  assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(out.result.reason, /^engine split seam: the child workflow ccpmcwf:build-run did not run: workflow\('ccpmcwf:build-run'\): no workflow with that name/);
});

test("8.10.0 #113: a Stop in the child crosses as data and is the same stop in the parent (status, reason, class, gate)", async () => {
  const head = 'async function buildFromRef(input,date,tiny,lay,ws,opt){\nstate.mode="build";\n';
  const out = await run(withChild((t) => sub(t, head, head + 'halt("m","failed","seam probe stop","review");\n')), ARGS);
  assert.deepEqual(stopOf(out), { status: "failed", cls: "mechanical", gate: "review" });
  assert.equal(out.result.reason, "seam probe stop");
  assert.ok(out.result.gate_log.includes("seam probe stop"), "the child's gate line is in the parent's state");
  const j = await run(withChild((t) => sub(t, head, head + "halt(J_TASK,\"needs_human\",\"seam judgment\",\"intent\");\n")), ARGS);
  assert.deepEqual(stopOf(j), { status: "needs_human", cls: "judgment", gate: "intent" });
  assert.equal(j.result.options.length, 3, "J_TASK has three options");
  assert.deepEqual(j.result.recover.options, j.result.options);
});

test("8.10.0 #113: a crash in the child is an Error with the same name and message in the parent, after the teardowns", async () => {
  const head = 'async function buildFromRef(input,date,tiny,lay,ws,opt){\nstate.mode="build";\n';
  const s = withChild((t) => sub(t, head, head + 'throw new TypeError("seam boom");\n'));
  const ref = (await runOne(s, ARGS)).result.plan_ref;
  await assert.rejects(runOne(s, Object.assign({}, ARGS, { mode: "build", plan_ref: ref, input: undefined })), (e) => e.name === "TypeError" && e.message === "seam boom" && !(e.__logs || []).some((l) => /engine split seam/.test(l)));
});

test("8.10.0 #113: probe mode calls the child and adds its row; a child that refuses stops the probe", async () => {
  const ok = happy();
  delete ok.__dispatch;
  const out = await runOne(ok, { mode: "probe", repo: "/r", date: ARGS.date });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(out.result.probe.child, { name: RUN, fleet_version: VERSION, ok: true });
  assert.ok(out.logs.includes("probe: the child workflow ccpmcwf:build-run answered at fleet " + VERSION + " with the same pin tables"));
  const bad = Object.assign(happy(), { __children: { [RUN]: sub(DISTS.run, 'const FLEET_VERSION="' + VERSION + '";', 'const FLEET_VERSION="0.0.1";') } });
  delete bad.__dispatch;
  const b = await runOne(bad, { mode: "probe", repo: "/r", date: ARGS.date });
  assert.deepEqual({ status: b.result.status, cls: b.result.stop_class, gate: b.result.stop_gate }, { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(b.result.reason, /^engine split seam: probe: the child refused: the parent is fleet/);
});

test("8.10.0 #113: the nesting text the child checks is the runtime's, from its start", () => {
  const m = /\nconst NESTING_PREFIX="([^"]+)";\n/.exec(DISTS.run);
  assert.ok(m && NESTING_TEXT.startsWith(m[1]) && m[1].length > 40);
  assert.ok(!DISTS.engine.includes("NESTING_PREFIX"));
});
