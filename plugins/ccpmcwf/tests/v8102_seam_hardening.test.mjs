// 8.10.2 (yaadgaar #113 PR4, the review nits of the split PR #160): seam hardening.
// - an own __proto__ key crosses the seam as data (seamStrip, seamRelink and seamAdopt define it, never set it);
// - a seam failure after the child ran still tears down what the child made (the build dirs, the test database);
// - the child's code is pinned: PINS_DIGEST covers RUN_SHA256, gen.mjs's digest of the child's source view.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { run, runOne, happy, ARGS, DISTS, onDists, inputsOf, BUILD_SCRATCH } from "./harness.mjs";
import { SRC as SRC_PATH, buildWorkflow, runDigest, withRunDigest } from "../scripts/build-workflow.mjs";

const RUN = "ccpmcwf:build-run";
const sub = (text, a, b) => {
  assert.ok(text.includes(a), "fixture: " + a);
  return text.replace(a, b);
};
const stopOf = (out) => ({ status: out.result.status, cls: out.result.stop_class, gate: out.result.stop_gate });

// ---------------------------------------------------------------- item 1: __proto__

const CALL = "r=await workflow(RUN_WORKFLOW,seamPack({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG(),a:{input,date,tiny,lay,ws,opt}}));";
const ADOPT_P = "seamAdopt(r.g);";
const ADOPT_C = "seamAdopt(env.g);";
// what one side sees after it adopted the other's state
const SEE = (who) =>
  "{const pp=state.pp||{},f=pp.files||{},o=pp.obj||{},own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);" +
  'log("PP ' + who + ' "+JSON.stringify({top:Object.keys(pp),files:Object.keys(f),own:own(f,"__proto__"),val:own(f,"__proto__")?f.__proto__:null,' +
  'objOwn:own(o,"__proto__"),objVal:own(o,"__proto__")?o.__proto__:null,twin:own(o,"twin")&&own(o,"__proto__")&&o.twin===o.__proto__,' +
  'plain:Object.getPrototypeOf(state)===Object.prototype&&Object.getPrototypeOf(f)===Object.prototype&&Object.getPrototypeOf(o)===Object.prototype}));}';
// pp.obj holds one object twice, under __proto__ and twin, so links names __proto__ in a path
const SET = 'state.pp=JSON.parse(\'{"files":{"__proto__":"x","a.js":"y"},"obj":{"b":2}}\');' +
  'Object.defineProperty(state.pp.obj,"__proto__",{value:{k:1},enumerable:true,writable:true,configurable:true});state.pp.obj.twin=state.pp.obj.__proto__;';

test("8.10.2 #113 PR4: an own __proto__ key crosses the seam both ways (a string value, an object value held twice), no prototype changes", async () => {
  const s = onDists(happy(), (t) => (t.includes(CALL) ? sub(sub(t, CALL, SET + CALL), ADOPT_P, ADOPT_P + SEE("parent")) : sub(t, ADOPT_C, ADOPT_C + SEE("child"))));
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const want = { top: ["files", "obj"], files: ["__proto__", "a.js"], own: true, val: "x", objOwn: true, objVal: { k: 1 }, twin: true, plain: true };
  for (const who of ["child", "parent"]) {
    const l = out.build.logs.find((x) => x.startsWith("PP " + who + " "));
    assert.ok(l, who + " logged");
    assert.deepEqual(JSON.parse(l.slice(("PP " + who + " ").length)), want, who);
  }
});

// ---------------------------------------------------------------- item 5: the child's code is pinned

const SRC_TEXT = readFileSync(SRC_PATH, "utf8");
// the source with one code change in the child's region, its RUN_SHA256 regenerated (a same-version child of other code)
const OTHER_CHILD_SRC = (() => {
  const a = 'if (!env || typeof env !== "object") return refuse("the args are not an object");';
  const s = sub(SRC_TEXT, a, a.replace("are not an object", "are no object"));
  return withRunDigest(s, runDigest(s));
})();

test("8.10.2 #113 PR4: the source carries RUN_SHA256, the sha256 of the child's view with that digest zeroed; a child code change moves it", () => {
  const m = /\nconst RUN_SHA256 = "([0-9a-f]{64})";\n/.exec(SRC_TEXT);
  assert.ok(m, "RUN_SHA256 in the source");
  assert.equal(m[1], runDigest(SRC_TEXT));
  assert.equal(runDigest(withRunDigest(SRC_TEXT, "1".repeat(64))), m[1], "the digest does not hash itself");
  assert.notEqual(runDigest(OTHER_CHILD_SRC), m[1]);
  // both dists carry it (the parent's handshake compares it)
  for (const d of ["engine", "run"]) assert.ok(DISTS[d].includes('const RUN_SHA256="' + m[1] + '";') || DISTS[d].includes('const RUN_SHA256 = "' + m[1] + '";'), d);
});

test("8.10.2 #113 PR4: a child of this fleet version but other code (built with its own RUN_SHA256) is a seam stop, no repair", async () => {
  const other = buildWorkflow(OTHER_CHILD_SRC, "run");
  assert.notEqual(other, DISTS.run);
  const out = await run(Object.assign(happy(), { __children: { [RUN]: other } }), ARGS);
  assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(out.result.reason, /^engine split seam: the child refused: the parent's pin tables \(with the child code digest\)/);
  assert.match(out.result.reason, /no repair/);
});

// ---------------------------------------------------------------- item 2: teardown after a seam failure

const DECL = { version: 1, engine: "mariadb", major: "11.4", env: "YADGAR_TEST_DSN" };
// withDecl of v4_s5: the read steps relay a test-database declaration, so the build's verify step (in the child) starts one
function withDecl(s) {
  const td = (prompt) => ({ decl: DECL, error: null, args: [inputsOf(prompt).main_worktree, inputsOf(prompt).default_branch] });
  const bs = s["infra:branch-scan"];
  const vp = s["infra:verify-plan"];
  s["infra:branch-scan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(bs)), { test_db: td(prompt) });
  s["infra:verify-plan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(vp)), { test_db: td(prompt) });
  return s;
}
const PACK = "function seamPack(m){\n";
const DB = "fleet-db-y42-n10000001";
// the build run of a plan-then-build pair, with the child's answer broken by `edit`
async function brokenAnswer(edit) {
  const s = withDecl(happy());
  s.__children = { [RUN]: sub(DISTS.run, PACK, PACK + edit) };
  return run(s, ARGS);
}

test("8.10.2 #113 PR4: a malformed answer after the child started the test database and reset the build dirs: both are torn down, the seam stop stands", async () => {
  const out = await brokenAnswer("if(m&&m.g&&m.v)m.extra=1;\n");
  assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(out.result.reason, /^engine split seam: the child's answer has out and the unknown key\(s\) extra/);
  const L = out.build.labels;
  assert.ok(L.includes("infra:db-up"), "the child started the database: " + L.join(","));
  assert.ok(L.includes("infra:db-down"), "the parent's teardown removes it: " + L.join(","));
  assert.ok(L.includes("infra:build-clean"), "the parent's teardown cleans the build dirs: " + L.join(","));
  assert.equal(inputsOf(out.build.calls.find((c) => c.label === "infra:db-down").prompt).name, DB);
  assert.ok(out.result.gate_log.includes("engine split seam: the teardowns take build dirs " + BUILD_SCRATCH + " and test database " + DB + " from the failed build call"), out.result.gate_log.join("\n"));
});

test("8.10.2 #113 PR4: an answer the child cannot make (a throw while packing) is a refusal that carries the teardown targets", async () => {
  const out = await brokenAnswer('if(m&&m.g)throw new Error("pack boom");\n');
  assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(out.result.reason, /^engine split seam: the child refused: the child's answer could not be made \(pack boom\)/);
  const L = out.build.labels;
  assert.ok(L.includes("infra:db-down") && L.includes("infra:build-clean"), L.join(","));
  assert.equal(inputsOf(out.build.calls.find((c) => c.label === "infra:db-down").prompt).name, DB);
});

test("8.10.2 #113 PR4: a workflow() rejection cleans the run's build dirs (the parent's scratch dir); no database name is known, none is guessed", async () => {
  const s = withDecl(happy());
  s.__children = { [RUN]: sub(DISTS.run, "return await runChild(args);", 'throw new Error("child gone");') };
  const out = await run(s, ARGS);
  assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(out.result.reason, /did not run: child gone/);
  assert.ok(out.build.labels.includes("infra:build-clean"), out.build.labels.join(","));
  assert.ok(!out.build.labels.includes("infra:db-down"));
});

test("8.10.2 #113 PR4: a child refusal of the version adds no teardown (the child adopted nothing)", async () => {
  const VERSION = /\nconst FLEET_VERSION="([^"]+)";\n/.exec(DISTS.run)[1];
  const s = withDecl(happy());
  s.__children = { [RUN]: sub(DISTS.run, 'const FLEET_VERSION="' + VERSION + '";', 'const FLEET_VERSION="0.0.1";') };
  const out = await run(s, ARGS);
  assert.match(out.result.reason, /the child refused: the parent is fleet/);
  assert.ok(!out.build.labels.includes("infra:build-clean") && !out.build.labels.includes("infra:db-down"), out.build.labels.join(","));
});

test("8.10.2 #113 PR4: a dbTarget in the answer that is not this run's fleet-db name is never torn down", async () => {
  for (const name of ["fleet-db-y42-other", "tf-local-x", "fleet-db-tf-local-n10000001"]) {
    const out = await brokenAnswer("if(m&&m.g&&m.v){m.extra=1;m.g.state.dbTarget={name:" + JSON.stringify(name) + ",mechanism:'x',expires:'y'};}\n");
    assert.match(out.result.reason, /unknown key\(s\) extra/);
    assert.ok(!out.build.calls.some((c) => c.label === "infra:db-down" && inputsOf(c.prompt).name === name), name);
  }
});
