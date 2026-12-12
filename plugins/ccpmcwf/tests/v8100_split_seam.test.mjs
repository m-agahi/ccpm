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
// fails the test (ADR-0645: a lost field must not make a gate pass). The
// engine does not call a child yet (N = 1); toy scripts drive the stub.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runOne, makeWorkflow, childDists, NESTING_TEXT, isJsonFixed } from "./harness.mjs";

const toy = (body) => 'export const meta = {\n  name: "toy",\n};\n' + body;
const CHILD = "ccpmcwf:toy-child";

test("8.9.40 #113: NESTING_TEXT is Claude Code 2.1.330's nesting rejection, byte for byte", () => {
  assert.equal(NESTING_TEXT, "workflow() cannot be called from within a child workflow — nesting is limited to one level. Inline the inner script or call its agents directly.");
});

test("8.9.40 #113: N = 1, so a run has no child workflow to call", () => {
  assert.deepEqual(childDists(), {});
});

test("8.9.40 #113: isJsonFixed is true only for a value JSON round-trips unchanged", () => {
  for (const ok of [null, 1, "s", true, [], {}, { a: [1, { b: null }] }]) assert.equal(isJsonFixed(ok), true, JSON.stringify(ok));
  for (const bad of [{ a: undefined }, [undefined], { f() {} }, { n: NaN }, { d: new Map() }, { i: Infinity }, { t: new Set([1]) }]) assert.equal(isJsonFixed(bad), false);
  assert.equal(isJsonFixed(undefined), true);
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

test("8.9.40 #113: child log lines get the [<name>] prefix and share the run's log and phase recorders in order", async () => {
  const parent = toy('log("p1");\nphase("P");\nawait workflow(' + JSON.stringify(CHILD) + ', {});\nlog("p2");\nreturn null;\n');
  const child = toy('log("c1");\nphase("C");\nreturn null;\n');
  const out = await runOne({ __source: parent, __children: { [CHILD]: child } }, { mode: "plan" });
  assert.deepEqual(out.logs, ["p1", "[" + CHILD + "] c1", "p2"]);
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
