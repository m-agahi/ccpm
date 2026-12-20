// 9.0.1 (yaadgaar #126 car 2): the differential harness (diff_harness.mjs, diff_record.mjs). Cars 3 and 4 change
// no behaviour and prove it with this tool, so the tool must find every behaviour change the scenario harness can
// see, name it by test file, scenario, run and call index, and drop a known-benign line only through a mask that
// tree A commits and the report lists.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE } from "./harness.mjs";
import {
  alignVersion,
  compareRecords,
  diffTrees,
  exitCode,
  formatReport,
  loadMasks,
  MASKS_REL,
  pinDiffs,
  prepareTree,
  seedTree,
  SELF_TEST,
  testFiles,
  treeNorms,
} from "./diff_harness.mjs";

const ROOT = join(HERE, "..", "..", "..");
const FILE = "v8925_run_labels.test.mjs";
const TESTS = join("plugins", "max", "tests");
// the recorder is on in a tree the tool runs; this file never runs there (and the tool never picks it)
const opts = { skip: !!process.env.MAX_DIFF_RECORD };
const sha = (s) => createHash("sha256").update(s).digest("hex");

function scratch(prefix, f) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return f(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- synthetic records: the compare without a test run ----

const CALL = { label: "preflight", prompt: "p\nq", phase: "Plan", agentType: "max:judge", child: null, model: "sonnet", schema: "s1", opts: { digest: "x" } };
const R = (over) =>
  Object.assign(
    {
      file: "f.test.mjs",
      scenario: "s",
      idx: 0,
      args: { mode: "plan" },
      calls: [CALL],
      logs: ["start", "done"],
      phases: ["Plan"],
      childPhases: [],
      unscripted: [],
      result: { status: "ok", gate_log: ["start", "done"] },
    },
    over,
  );
const C = (over) => Object.assign({}, CALL, over);
const fields = (rep) => rep.differences.map((d) => [d.field, d.call, d.label]);

test("9.0.1 #126 car 2: a model change and a schema swap are reported at the call itself", () => {
  assert.deepEqual(fields(compareRecords([R()], [R({ calls: [C({ model: "haiku" })] })])), [["model", 0, "preflight"]]);
  const rep = compareRecords([R()], [R({ calls: [C({ schema: "s2" })] })]);
  assert.deepEqual(fields(rep), [["schema", 0, "preflight"]]);
  assert.match(rep.differences[0].detail, /A s1 \| B s2/);
});

test("9.0.1 #126 car 2: any other opts change is reported at the call", () => {
  assert.deepEqual(fields(compareRecords([R()], [R({ calls: [C({ opts: { digest: "y" } })] })])), [["opts", 0, "preflight"]]);
});

test("9.0.1 #126 car 2: phase, agent type and unscripted differences are each named", () => {
  assert.deepEqual(fields(compareRecords([R()], [R({ calls: [C({ phase: "Build" })] })])), [["phase", 0, "preflight"]]);
  assert.deepEqual(fields(compareRecords([R()], [R({ calls: [C({ agentType: "max:builder" })] })])), [["agentType", 0, "preflight"]]);
  assert.deepEqual(fields(compareRecords([R()], [R({ unscripted: ["role:x"] })])), [["unscripted", null, null]]);
  assert.deepEqual(fields(compareRecords([R()], [R({ phases: ["Plan", "Build"] })])), [["phases", null, null]]);
});

test("9.0.1 #126 car 2: a pure result change lists every differing field of the outcome", () => {
  const b = R({ result: { status: "needs_human", gate_log: ["start", "done"], stop_gate: "x" } });
  const d = compareRecords([R()], [b]).differences;
  assert.deepEqual(
    d.map((x) => [x.field, x.detail.replace(/:.*$/, "")]),
    [
      ["outcome", "at .result.status"],
      ["outcome", "at .result.stop_gate"],
    ],
  );
});

test("9.0.1 #126 car 2: the error path: a run that throws against one that returns, and two different errors", () => {
  const err = (m) => {
    const r = R({ error: { name: "Error", message: m } });
    delete r.result;
    return r;
  };
  let d = compareRecords([R()], [err("boom")]).differences;
  assert.deepEqual(d.map((x) => x.field), ["outcome", "outcome"]);
  assert.ok(d.some((x) => /at \.error/.test(x.detail)) && d.some((x) => /at \.result/.test(x.detail)));
  d = compareRecords([err("boom")], [err("bang")]).differences;
  assert.deepEqual(d.map((x) => [x.field, x.detail]), [["outcome", "at .error.message: A boom | B bang"]]);
});

test("9.0.1 #126 car 2: a dropped call and a reordered call are named by label and index", () => {
  const three = [C({ label: "a" }), C({ label: "b" }), C({ label: "c" })];
  let d = compareRecords([R({ calls: three })], [R({ calls: [three[0], three[2]] })]).differences;
  assert.deepEqual(d.map((x) => [x.field, x.call, x.label, x.detail]), [["calls", 1, "b", "call 1 (b) only in A"]]);
  d = compareRecords([R({ calls: three })], [R({ calls: [three[0], three[2], three[1]] })]).differences;
  assert.deepEqual(d.map((x) => [x.field, x.call, x.label, x.detail]), [["calls", 1, "b", "call 1 (b) moved to call 2 in B"]]);
  d = compareRecords([R({ calls: [three[0]] })], [R({ calls: three })]).differences;
  assert.deepEqual(d.map((x) => [x.field, x.call, x.label]), [
    ["calls", 1, "b"],
    ["calls", 2, "c"],
  ]);
  assert.match(d[0].detail, /^call 1 \(b\) only in B$/);
});

test("9.0.1 #126 car 2: an unpaired run is named on its side", () => {
  const d = compareRecords([R(), R({ idx: 1 })], [R(), R({ scenario: "t" })]).differences;
  assert.deepEqual(d.map((x) => [x.scenario, x.run, x.detail]), [
    ["s", 1, "run only in A (1 calls)"],
    ["t", 0, "run only in B (1 calls)"],
  ]);
});

// ---- masks ----

const M = (over) => Object.assign({ name: "edge", reason: "car 3 logs each edge", pattern: "^edge ", flags: "", re: /^edge /, file: null, scenario: null, replace: null }, over);

test("9.0.1 #126 car 2: car 3's gate(\"edge ...\") lines pass only through a mask, in logs and in result.gate_log", () => {
  const edge = R({ logs: ["start", "edge build.test: round 1", "done"], result: { status: "ok", gate_log: ["start", "edge build.test: round 1", "done"] } });
  // (the shifted gate_log differs at each later index: every differing field of the outcome is listed)
  assert.deepEqual(compareRecords([R()], [edge]).differences.map((d) => d.field), ["logs", "outcome", "outcome"]);
  const rep = compareRecords([R()], [edge], { masks: [M()] });
  assert.deepEqual(rep.differences, []);
  assert.deepEqual(rep.masks[0].hits, { A: {}, B: { logs: 1, result: 1 } });
  assert.deepEqual(rep.maskProblems, []);
  assert.match(formatReport(rep), /^  edge \/\^edge \/: 0 \/ 2 \(A \{\}, B \{"logs":1,"result":1\}\); reason: car 3 logs each edge$/m);
  // a mask never hides a change it does not match
  assert.deepEqual(compareRecords([R()], [R({ logs: ["start", "edge x", "DONE"] })], { masks: [M()] }).differences.map((d) => d.field), ["logs"]);
});

test("9.0.1 #126 car 2: a mask with 0 hits is a failure, unless its file did not run", () => {
  const rep = compareRecords([R()], [R()], { masks: [M()] });
  assert.deepEqual(rep.differences, []);
  assert.deepEqual(rep.maskProblems, ["mask edge had 0 hits"]);
  assert.equal(exitCode(rep), 1);
  assert.match(formatReport(rep), /^MASK PROBLEM: mask edge had 0 hits$/m);
  const scoped = compareRecords([R()], [R()], { masks: [M({ file: "other.test.mjs" })] });
  assert.deepEqual(scoped.maskProblems, []);
  assert.equal(exitCode(scoped), 0);
  assert.match(formatReport(scoped), /^  edge .*: not applicable \(other\.test\.mjs did not run\)/m);
});

test("9.0.1 #126 car 2: a mask with a file and a scenario applies only there", () => {
  const masks = [M({ file: "f.test.mjs", scenario: "^s$" })];
  const edge = (o) => R(Object.assign({ logs: ["start", "edge x", "done"] }, o));
  assert.deepEqual(compareRecords([R()], [edge()], { masks }).differences, []);
  for (const o of [{ file: "g.test.mjs" }, { scenario: "s2" }])
    assert.deepEqual(compareRecords([R(o)], [edge(o)], { masks: masks.concat([M({ name: "other", file: "nope.test.mjs" })]) }).differences.map((d) => d.field), ["logs"], JSON.stringify(o));
});

test("9.0.1 #126 car 2: a replace mask swaps the matched text for a token and keeps the rest of the line", () => {
  const line = (h1, h2, tail) => 'Inputs: {"args":["/r/scratch","ignored","' + h1 + '","' + h2 + '"' + tail + "]}";
  const run = (h1, h2, tail = "") => R({ calls: [C({ prompt: "head\n" + line(h1, h2, tail) })] });
  const masks = [M({ name: "map12", pattern: "([\"']ignored[\"'][, ][\"'])[0-9a-f]{12}([\"'][, ][\"'])[0-9a-f]{12}", re: /(["']ignored["'][, ]["'])[0-9a-f]{12}(["'][, ]["'])[0-9a-f]{12}/g, replace: "$1<HASH12>$2<HASH12>" })];
  const rep = compareRecords([run("1c768ea70ed1", "58cc78860969")], [run("1c768ea70ed1", "fbc8a6572659")], { masks });
  assert.deepEqual(rep.differences, []);
  assert.deepEqual(rep.masks[0].hits, { A: { prompt: 1 }, B: { prompt: 1 } });
  // the rest of the line is still compared
  const d = compareRecords([run("1c768ea70ed1", "58cc78860969")], [run("1c768ea70ed1", "fbc8a6572659", ',"x"')], { masks }).differences;
  assert.deepEqual(d.map((x) => x.field), ["prompt"]);
});

test("9.0.1 #126 car 2: the shipped mask file loads, and a mask with no reason is refused", () => {
  const shipped = loadMasks(join(ROOT, MASKS_REL));
  assert.ok(shipped.length >= 1);
  for (const m of shipped) assert.ok(m.reason.length > 20, m.name);
  assert.ok(shipped.every((m) => m.replace), "the shipped noise mask swaps tokens, it drops no line");
  scratch("c2-mask-", (dir) => {
    writeFileSync(join(dir, "m.json"), JSON.stringify({ masks: [{ name: "x", pattern: "y" }] }));
    assert.throws(() => loadMasks(join(dir, "m.json")), /no reason/);
  });
});

// ---- pins, versions, normalizations ----

function fakeTree(root, ver, tables = {}, run = "0".repeat(64)) {
  for (const d of ["src", "workflows", "tests/fixtures", "scripts"]) mkdirSync(join(root, "plugins", "max", d), { recursive: true });
  const t = (n) => "const " + n + " = " + JSON.stringify(tables[n] || {}, null, 2) + ";\n";
  writeFileSync(
    join(root, "plugins", "max", "src", "build-engine.js"),
    "// 9.0.0 (history)\nconst FLEET_VERSION = \"" + ver + "\";\n" + t("PROGRAM_SHA256") + t("ROLE_SHA256") + t("SHARED_SHA256") + 'const RUN_SHA256 = "' + run + '";\n',
  );
  return root;
}

test("9.0.1 #126 car 2: pin values that differ between the trees are reported per key; RUN_SHA256 is exempt", () => {
  scratch("c2-pins-", (dir) => {
    const a = fakeTree(join(dir, "a"), "9.0.1", { PROGRAM_SHA256: { hasher: "a".repeat(64), push: "b".repeat(64) }, ROLE_SHA256: { coder: "c".repeat(64) } }, "1".repeat(64));
    const b = fakeTree(join(dir, "b"), "9.0.1", { PROGRAM_SHA256: { hasher: "d".repeat(64), push: "b".repeat(64) }, ROLE_SHA256: { coder: "c".repeat(64), judge: "e".repeat(64) } }, "2".repeat(64));
    assert.deepEqual(pinDiffs(a, b), [
      { table: "PROGRAM_SHA256", key: "hasher", a: "a".repeat(64), b: "d".repeat(64) },
      { table: "ROLE_SHA256", key: "judge", a: null, b: "e".repeat(64) },
    ]);
    assert.deepEqual(pinDiffs(a, a), []);
  });
});

test("9.0.1 #126 car 2: alignVersion rewrites only the version sites, lists each line, and leaves a fixture that only looks like a version", () => {
  scratch("c2-align-", (dir) => {
    const a = fakeTree(join(dir, "a"), "9.0.1");
    const b = fakeTree(join(dir, "b"), "9.0.2");
    const t = join(a, TESTS);
    writeFileSync(join(t, "t.test.mjs"), 'const D = "/home/u/x/max/9.0.1/scripts";\nconst R = /max\\/9\\.0\\.1\\/roles/;\nconst P = { devDependencies: { eslint: "9.0.1" } };\nconst E = "eslint@99.0.1 9.0.12";\n');
    writeFileSync(join(a, "plugins", "max", "scripts", "p.py"), "# max/9.0.1/x\n");
    writeFileSync(join(a, "README.md"), "x\n### max (v9.0.1)\n");
    mkdirSync(join(a, ".claude-plugin"));
    writeFileSync(join(a, ".claude-plugin", "marketplace.json"), JSON.stringify({ plugins: [{ name: "other", version: "9.0.1" }, { name: "max", version: "9.0.1" }] }, null, 2) + "\n");
    const r = alignVersion(a, b, { rebuild: false });
    assert.equal(r.from, "9.0.1");
    assert.equal(r.to, "9.0.2");
    assert.deepEqual(
      r.edits.map((e) => [e.file, e.line]),
      [
        [".claude-plugin/marketplace.json", 9],
        ["README.md", 2],
        ["plugins/max/src/build-engine.js", 2],
        ["plugins/max/tests/t.test.mjs", 1],
        ["plugins/max/tests/t.test.mjs", 2],
      ],
    );
    assert.equal(
      readFileSync(join(t, "t.test.mjs"), "utf8"),
      'const D = "/home/u/x/max/9.0.2/scripts";\nconst R = /max\\/9\\.0\\.2\\/roles/;\nconst P = { devDependencies: { eslint: "9.0.1" } };\nconst E = "eslint@99.0.1 9.0.12";\n',
    );
    assert.match(readFileSync(join(a, "plugins", "max", "src", "build-engine.js"), "utf8"), /^\/\/ 9\.0\.0 \(history\)\nconst FLEET_VERSION = "9\.0\.2";$/m);
    assert.equal(readFileSync(join(a, "plugins", "max", "scripts", "p.py"), "utf8"), "# max/9.0.1/x\n");
    assert.match(readFileSync(join(a, ".claude-plugin", "marketplace.json"), "utf8"), /"name": "other",\n\s+"version": "9\.0\.1"/);
    assert.equal(alignVersion(a, b, { rebuild: false }), null, "now equal");
  });
});

test("9.0.1 #126 car 2: alignVersion refuses when the old version stays in a fixture", () => {
  scratch("c2-collide-", (dir) => {
    const a = fakeTree(join(dir, "a"), "9.0.1");
    const b = fakeTree(join(dir, "b"), "9.0.2");
    writeFileSync(join(a, TESTS, "fixtures", "body.txt"), "Built with max 9.0.1\n");
    assert.throws(() => alignVersion(a, b, { rebuild: false }), /version 9\.0\.1 stays in a fixture: plugins\/max\/tests\/fixtures\/body\.txt:1/);
  });
});

test("9.0.1 #126 car 2: the version is a token only without alignment; the seam digest prefixes always are", () => {
  const one = (norms, t) => norms.reduce((x, n) => x.replace(n.re, n.to), t);
  const ver = JSON.parse(JSON.stringify(/\nconst FLEET_VERSION = "([^"]+)";/.exec(readFileSync(join(ROOT, "plugins/max/src/build-engine.js"), "utf8"))[1]));
  assert.equal(one(treeNorms(ROOT), "max/" + ver + "/scripts"), "max/" + ver + "/scripts");
  assert.equal(one(treeNorms(ROOT, { version: true }), "max/" + ver + "/scripts"), "max/<FLEET_VERSION>/scripts");
  assert.equal(
    one(treeNorms(ROOT), "the parent's pin tables (with the child code digest) (digest 3a9ea217868623a1) are not this child's (87d278e46a7e8db1); no repair"),
    "the parent's pin tables (with the child code digest) (digest <PIN:PINS_DIGEST16>) are not this child's (<PIN:PINS_DIGEST16>); no repair",
  );
  assert.equal(one(treeNorms(ROOT), "plan sealed (digest 0123456789abcdef0)"), "plan sealed (digest 0123456789abcdef0)");
});

// ---- whole trees ----

test("9.0.1 #126 car 2: the tool never runs its own test file, and the recorder is off unless MAX_DIFF_RECORD is set", () => {
  assert.ok(!testFiles(ROOT).includes(SELF_TEST));
  assert.ok(testFiles(ROOT).includes(FILE));
  const h = readFileSync(join(HERE, "harness.mjs"), "utf8");
  assert.match(h, /^const DIFF = process\.env\.MAX_DIFF_RECORD \? await diffRecorder\(process\.env\.MAX_DIFF_RECORD\) : null;$/m);
  assert.match(h, /^  if \(!DIFF\) return runOneCore\(script, args0, null\);$/m);
});

test("9.0.1 #126 car 2: the tree against itself gives 0 differences; the masks come from tree A's file, with its sha256", opts, () => {
  const rep = diffTrees({ a: ROOT, b: ROOT, files: [FILE] });
  assert.equal(rep.tests.A.files, 1);
  assert.ok(rep.runs.paired >= 5, JSON.stringify(rep.runs));
  assert.equal(rep.runs.identical, rep.runs.paired);
  assert.deepEqual(rep.differences, []);
  assert.deepEqual(rep.maskProblems, []);
  assert.deepEqual(rep.newFailures, []);
  assert.equal(exitCode(rep), 0);
  const txt = formatReport(rep);
  assert.match(txt, /^RESULT: 0 differences$/m);
  assert.ok(txt.includes("mask file A:" + MASKS_REL + " sha256 " + sha(readFileSync(join(ROOT, MASKS_REL), "utf8"))), txt);
  assert.match(txt, /^version alignment: none \(same FLEET_VERSION\)$/m);
  assert.match(txt, /^pins: 0 differ$/m);
  assert.ok(!/EXTRA MASKS/.test(txt));
});

test("9.0.1 #126 car 2: extra masks need the explicit flag and get a loud banner", opts, () => {
  scratch("c2-extra-", (dir) => {
    const p = join(dir, "x.json");
    writeFileSync(p, JSON.stringify({ masks: [{ name: "x", reason: "a reason that is long enough", pattern: "^scripts_dir: " }] }));
    const rep = diffTrees({ a: ROOT, b: ROOT, files: [FILE], extraMasks: p });
    assert.match(formatReport(rep), /^!+ EXTRA MASKS NOT FROM TREE A: .*x\.json sha256 [0-9a-f]{64} !+$/m);
  });
});

test("9.0.1 #126 car 2: seeds S1 (prompt), S9 (model) and S10 (schema) are each reported at the call", opts, () => {
  scratch("c2-seed-", (dir) => {
    const seeds = [
      ["S1", "check the agent PATH. Read only; do nothing else.", "check the agent PATH. Read only; do nothing more.", "prompt"],
      ["S9", '["infra:path-check:", "sonnet"],', '["infra:path-check:", "haiku"],', "model"],
      ["S10", "{ schema: PATH_RECHECK_SCHEMA, agentType: JUDGE_AGENT, phase: phaseName }", "{ schema: INFRA_SCHEMA, agentType: JUDGE_AGENT, phase: phaseName }", "schema"],
    ];
    for (const [name, from, to, field] of seeds) {
      const b = prepareTree(ROOT, join(dir, name));
      seedTree(b, [[from, to]]);
      const rep = diffTrees({ a: ROOT, b, files: [FILE] });
      assert.ok(rep.differences.length > 0, name);
      assert.ok(rep.differences.some((d) => d.field === field && d.call !== null && d.label), name + ": " + JSON.stringify(rep.differences.slice(0, 3)));
      assert.equal(exitCode(rep), 1, name);
    }
  });
});

test("9.0.1 #126 car 2: tree A's recorder runs in both trees, and a different recorder hook in harness.mjs is refused", opts, () => {
  scratch("c2-rec-", (dir) => {
    // B's own recorder would drop the prompts; A's recorder still sees B's changed prompt
    const b = prepareTree(ROOT, join(dir, "b"));
    const rec = join(b, TESTS, "diff_record.mjs");
    const t = readFileSync(rec, "utf8");
    assert.equal(t.split("prompt: ref(c.prompt),").length, 2);
    writeFileSync(rec, t.replace("prompt: ref(c.prompt),", 'prompt: ref(""),'));
    seedTree(b, [["check the agent PATH. Read only; do nothing else.", "check the agent PATH. Read only; do nothing more."]]);
    const rep = diffTrees({ a: ROOT, b, files: [FILE] });
    assert.ok(rep.differences.some((d) => d.field === "prompt"), JSON.stringify(rep.differences.slice(0, 2)));
    // a narrowed hook in harness.mjs
    const c = prepareTree(ROOT, join(dir, "c"));
    const h = join(c, TESTS, "harness.mjs");
    writeFileSync(h, readFileSync(h, "utf8").replace("DIFF.record(args0, sink, { error: e });", "/* dropped */"));
    assert.throws(() => diffTrees({ a: ROOT, b: c, files: [FILE] }), /recorder hook of harness\.mjs differs between the trees/);
  });
});

test("9.0.1 #126 car 2: a duplicate test name gets #2, a subtest is its own scenario, a run after it is the parent's again", opts, () => {
  scratch("c2-dup-", (dir) => {
    const extra = "v999_dup.test.mjs";
    const body = (x) =>
      'import test from "node:test";\nimport { runOne, happy, ARGS } from "./harness.mjs";\n' +
      'test("dup", async () => { await runOne(happy(), ARGS); });\n' +
      'test("dup", async () => { await runOne(happy(), Object.assign({}, ARGS, { mode: "' + x + '" })); });\n' +
      'test("parent", async (t) => {\n  await t.test("child", async () => { await runOne(happy(), Object.assign({}, ARGS, { mode: "' + x + '" })); });\n  await runOne(happy(), ARGS);\n});\n';
    const a = prepareTree(ROOT, join(dir, "a"));
    const b = prepareTree(ROOT, join(dir, "b"));
    writeFileSync(join(a, TESTS, extra), body("plan"));
    writeFileSync(join(b, TESTS, extra), body("probe"));
    const rep = diffTrees({ a, b, files: [extra] });
    const where = [...new Set(rep.differences.map((d) => d.scenario + " > run " + d.run))];
    assert.deepEqual(where, ["dup #2 > run 0", "parent > child > run 0"]);
    assert.equal(rep.runs.paired, 4);
  });
});

test("9.0.1 #126 car 2: a test that passes in A and fails in B is a failure with a banner, even with 0 run differences", opts, () => {
  scratch("c2-fail-", (dir) => {
    const b = prepareTree(ROOT, join(dir, "b"));
    const p = join(b, TESTS, FILE);
    const t = readFileSync(p, "utf8");
    const at = 'test("8.9.25 #143: probe mode logs its tag with the repo and probe", async () => {\n';
    assert.equal(t.split(at).length, 2);
    writeFileSync(p, t.replace(at, at + '  assert.fail("seeded");\n'));
    const rep = diffTrees({ a: ROOT, b, files: [FILE] });
    assert.deepEqual(rep.newFailures, [FILE + " > 8.9.25 #143: probe mode logs its tag with the repo and probe"]);
    assert.equal(exitCode(rep), 1);
    assert.match(formatReport(rep), /^!+ TESTS THAT PASS IN A FAIL IN B: 1 !+$/m);
  });
});

test("9.0.1 #126 car 2: a test file only one tree holds is listed, not run, so its runs are no differences", opts, () => {
  scratch("c2-only-", (dir) => {
    const b = prepareTree(ROOT, join(dir, "b"));
    const extra = "v999_only_b.test.mjs";
    writeFileSync(join(b, TESTS, extra), readFileSync(join(HERE, FILE), "utf8"));
    const rep = diffTrees({ a: ROOT, b, files: [FILE, extra] });
    assert.deepEqual(rep.files, { run: 1, onlyA: [], onlyB: [extra] });
    assert.deepEqual(rep.differences, []);
    assert.match(formatReport(rep), /^  files: 1 run; only in B: v999_only_b\.test\.mjs$/m);
  });
});
