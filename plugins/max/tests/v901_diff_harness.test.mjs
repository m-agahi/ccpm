// 9.0.1 (yaadgaar #126 car 2): the differential harness (diff_harness.mjs, diff_record.mjs). Cars 3 and 4 change
// no behaviour and prove it with this tool, so the tool must find a one-line behaviour change, name it by test
// file, scenario, run and call index, and drop a known-benign line only through a declared mask it reports.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE } from "./harness.mjs";
import { alignVersion, compareRecords, treeNorms, diffTrees, formatReport, loadMasks, prepareTree, SELF_TEST, testFiles } from "./diff_harness.mjs";

const ROOT = join(HERE, "..", "..", "..");
const FILE = "v8925_run_labels.test.mjs";
const OLD = "check the agent PATH. Read only; do nothing else.";
const NEW = "check the agent PATH. Read only; do nothing more.";
// the recorder is on in a tree the tool runs; this file never runs there (and the tool never picks it)
const opts = { skip: !!process.env.MAX_DIFF_RECORD };

function seeded(dir) {
  const b = prepareTree(ROOT, join(dir, "seed"));
  for (const rel of ["plugins/max/src/build-engine.js", "plugins/max/workflows/build-engine.js"]) {
    const p = join(b, rel);
    const t = readFileSync(p, "utf8");
    assert.equal(t.split(OLD).length, 2, rel + " holds the seed line once");
    writeFileSync(p, t.replace(OLD, NEW));
  }
  return b;
}

test("9.0.1 #126 car 2: the tree against itself gives 0 differences, with every normalization listed", opts, () => {
  const rep = diffTrees({ a: ROOT, b: ROOT, files: [FILE] });
  assert.equal(rep.tests.A.files, 1);
  assert.equal(rep.tests.B.files, 1);
  assert.ok(rep.runs.paired >= 5, JSON.stringify(rep.runs));
  assert.equal(rep.runs.identical, rep.runs.paired);
  assert.deepEqual(rep.differences, []);
  const txt = formatReport(rep);
  assert.match(txt, /^RESULT: 0 differences$/m);
  for (const n of ["tree root", "FLEET_VERSION", "pin ROLE_SHA256", "temp path"]) assert.match(txt, new RegExp("^  " + n + ": \\d+ / \\d+$", "m"));
  assert.match(txt, /^masks \(hits A \/ B\): none declared$/m);
});

test("9.0.1 #126 car 2: a seeded one-line prompt change is reported at each run's call 0, and nothing else", opts, () => {
  const dir = mkdtempSync(join(tmpdir(), "c2-seed-"));
  try {
    const b = seeded(dir);
    const rep = diffTrees({ a: ROOT, b, files: [FILE] });
    assert.ok(rep.runs.paired >= 5, JSON.stringify(rep.runs));
    assert.equal(rep.runs.different, rep.runs.paired, "every run starts with the seeded prompt");
    assert.equal(rep.runs.onlyA + rep.runs.onlyB, 0);
    assert.equal(rep.differences.length, rep.runs.paired, JSON.stringify(rep.differences, null, 1));
    for (const d of rep.differences) {
      assert.equal(d.file, FILE);
      assert.equal(d.field, "prompt");
      assert.equal(d.call, 0);
      assert.ok(d.label);
      assert.match(d.detail, /^line 1: A .*do nothing else\. \| B .*do nothing more\.$/);
    }
    const runs = rep.differences.map((d) => d.scenario + " > run " + d.run);
    assert.equal(new Set(runs).size, runs.length, "one difference per run");
    assert.ok(rep.differences.some((d) => d.scenario === "8.9.25 #143: probe mode logs its tag with the repo and probe" && d.run === 0));
    assert.ok(rep.differences.some((d) => /^8\.10\.10 #192: plan then build/.test(d.scenario) && d.run === 1), "the build run of run() is run 1");
    const txt = formatReport(rep);
    assert.match(txt, new RegExp("^RESULT: " + rep.differences.length + " differences$", "m"));
    assert.match(txt, /^  1\. v8925_run_labels\.test\.mjs > .+ > run \d+: call 0 \(.+\) prompt: line 1: A /m);

    // a declared mask for the seeded line hides it, and the report lists the mask with its hits
    const mp = join(dir, "masks.json");
    writeFileSync(mp, JSON.stringify({ masks: [{ name: "seed", reason: "the seeded line of this test", pattern: "do nothing (else|more)\\.$" }] }));
    const masked = diffTrees({ a: ROOT, b, files: [FILE], masks: loadMasks(mp) });
    assert.deepEqual(masked.differences, []);
    const m = masked.masks.find((x) => x.name === "seed");
    assert.equal(m.hits.A.prompt, rep.runs.paired);
    assert.equal(m.hits.B.prompt, rep.runs.paired);
    assert.match(formatReport(masked), /^  seed \/do nothing \(else\|more\)\\\.\$\/: \d+ \/ \d+ .*; reason: the seeded line of this test$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// synthetic records: the compare, the pairing and the masks without a test run
const R = (over) =>
  Object.assign(
    { file: "f.test.mjs", scenario: "s", idx: 0, args: { mode: "plan" }, calls: [{ label: "preflight", prompt: "p\nq", phase: "Plan", agentType: "max:judge", child: null }], logs: ["start", "done"], phases: ["Plan"], childPhases: [], unscripted: [], result: { status: "ok", gate_log: ["start", "done"] } },
    over,
  );

test("9.0.1 #126 car 2: car 3's gate(\"edge ...\") lines pass only through a declared mask, in logs and in result.gate_log", () => {
  const edge = R({ logs: ["start", "edge build.test: round 1", "done"], result: { status: "ok", gate_log: ["start", "edge build.test: round 1", "done"] } });
  const bare = compareRecords([R()], [edge]);
  assert.deepEqual(
    bare.differences.map((d) => d.field),
    ["logs", "outcome"],
  );
  assert.match(bare.differences[0].detail, /^log line 1: A done \| B edge build\.test: round 1$/);
  const masks = [{ name: "edge", reason: "car 3 logs each edge", pattern: "^edge ", flags: "", re: /^edge / }];
  const rep = compareRecords([R()], [edge], { masks });
  assert.deepEqual(rep.differences, []);
  assert.deepEqual(rep.masks[0].hits, { A: {}, B: { logs: 1, result: 1 } });
  assert.match(formatReport(rep), /^  edge \/\^edge \/: 0 \/ 2 \(A \{\}, B \{"logs":1,"result":1\}\); reason: car 3 logs each edge$/m);
  // a mask never hides a change it does not match
  const other = R({ logs: ["start", "edge x", "DONE"] });
  assert.deepEqual(compareRecords([R()], [other], { masks }).differences.map((d) => d.field), ["logs"]);
});

test("9.0.1 #126 car 2: an extra call, a changed label, an error and an unpaired run are each named", () => {
  const two = R({ calls: R().calls.concat([{ label: "role:planner", prompt: "x", phase: "Plan", agentType: "max:builder", child: null }]) });
  let d = compareRecords([R()], [two]).differences;
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].field, d[0].call, d[0].label], ["calls", 1, "role:planner"]);
  assert.match(d[0].detail, /^only in B: calls 1\.\.1 \(role:planner\)$/);
  d = compareRecords([R()], [R({ calls: [Object.assign({}, R().calls[0], { label: "intake" })] })]).differences;
  assert.deepEqual([d[0].field, d[0].call, d[0].detail], ["label", 0, "A preflight | B intake"]);
  const err = R({ error: { name: "Error", message: "boom" } });
  delete err.result;
  d = compareRecords([R()], [err]).differences;
  assert.deepEqual(d.map((x) => x.field), ["outcome"]);
  d = compareRecords([R(), R({ idx: 1 })], [R(), R({ scenario: "t" })]).differences;
  assert.deepEqual(d.map((x) => [x.scenario, x.run, x.detail]), [
    ["s", 1, "run only in A (1 calls)"],
    ["t", 0, "run only in B (1 calls)"],
  ]);
});

test("9.0.1 #126 car 2: each tree's version and pins become the same tokens", () => {
  const ver = (v, pin) => [
    { name: "FLEET_VERSION", re: new RegExp("(?<![0-9A-Za-z.@-])" + v.replace(/\./g, "\\.") + "(?![0-9A-Za-z-]|\\.[0-9])", "g"), to: "<FLEET_VERSION>" },
    { name: "pin PROGRAM_SHA256", re: new RegExp(pin, "g"), to: "<PIN:PROGRAM_SHA256.hasher>" },
  ];
  const a = R({ calls: [Object.assign({}, R().calls[0], { prompt: "run max/9.0.1/scripts/hasher.py (" + "a".repeat(64) + "); eslint@99.0.1" })] });
  const b = R({ calls: [Object.assign({}, R().calls[0], { prompt: "run max/9.0.2/scripts/hasher.py (" + "b".repeat(64) + "); eslint@99.0.1" })] });
  const rep = compareRecords([a], [b], { normsA: ver("9.0.1", "a".repeat(64)), normsB: ver("9.0.2", "b".repeat(64)) });
  assert.deepEqual(rep.differences, []);
  assert.deepEqual(rep.normalizations.map((n) => [n.name, n.hits.A, n.hits.B]), [
    ["FLEET_VERSION", { prompt: 1 }, { prompt: 1 }],
    ["pin PROGRAM_SHA256", { prompt: 1 }, { prompt: 1 }],
  ]);
});

test("9.0.1 #126 car 2: the tool never runs its own test file, and the recorder is off unless MAX_DIFF_RECORD is set", () => {
  assert.ok(!testFiles(ROOT).includes(SELF_TEST));
  assert.ok(testFiles(ROOT).includes(FILE));
  const h = readFileSync(join(HERE, "harness.mjs"), "utf8");
  assert.match(h, /^const DIFF = process\.env\.MAX_DIFF_RECORD \? await diffRecorder\(process\.env\.MAX_DIFF_RECORD\) : null;$/m);
  assert.match(h, /^  if \(!DIFF\) return runOneCore\(script, args0, null\);$/m);
});

test("9.0.1 #126 car 2: a mask with a file and a scenario applies only there; the shipped mask file loads", () => {
  const masks = [{ name: "m", reason: "r", pattern: "^edge ", flags: "", re: /^edge /, file: "f.test.mjs", scenario: "^s$" }];
  const edge = (o) => R(Object.assign({ logs: ["start", "edge x", "done"] }, o));
  assert.deepEqual(compareRecords([R()], [edge()], { masks }).differences, []);
  for (const o of [{ file: "g.test.mjs" }, { scenario: "s2" }])
    assert.deepEqual(compareRecords([R(o)], [edge(o)], { masks }).differences.map((d) => d.field), ["logs"], JSON.stringify(o));
  const shipped = loadMasks(join(HERE, "diff_masks.json"));
  assert.ok(shipped.length >= 1);
  for (const m of shipped) assert.ok(m.reason.length > 20, m.name);
  const dir = mkdtempSync(join(tmpdir(), "c2-mask-"));
  try {
    writeFileSync(join(dir, "m.json"), JSON.stringify({ masks: [{ name: "x", pattern: "y" }] }));
    assert.throws(() => loadMasks(join(dir, "m.json")), /no reason/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("9.0.1 #126 car 2: a version bump is aligned in tree A's src, workflows and tests, never in its pinned programs", () => {
  const dir = mkdtempSync(join(tmpdir(), "c2-align-"));
  try {
    const mk = (root, ver) => {
      for (const d of ["src", "workflows", "tests", "scripts"]) mkdirSync(join(root, "plugins", "max", d), { recursive: true });
      writeFileSync(join(root, "plugins", "max", "src", "build-engine.js"), 'x\nconst FLEET_VERSION = "' + ver + '";\n');
      return root;
    };
    const a = mk(join(dir, "a"), "9.0.1");
    const b = mk(join(dir, "b"), "9.0.2");
    writeFileSync(join(a, "plugins", "max", "workflows", "build-engine.js"), 'const FLEET_VERSION="9.0.1";\n');
    writeFileSync(join(a, "plugins", "max", "tests", "t.test.mjs"), "max/9.0.1/scripts /max\\/9\\.0\\.1\\/ eslint@99.0.1 9.0.12\n");
    writeFileSync(join(a, "plugins", "max", "scripts", "p.py"), "# 9.0.1\n");
    assert.deepEqual(alignVersion(a, b), { from: "9.0.1", to: "9.0.2", files: 3, replacements: 4 });
    assert.equal(readFileSync(join(a, "plugins", "max", "tests", "t.test.mjs"), "utf8"), "max/9.0.2/scripts /max\\/9\\.0\\.2\\/ eslint@99.0.1 9.0.12\n");
    assert.equal(readFileSync(join(a, "plugins", "max", "scripts", "p.py"), "utf8"), "# 9.0.1\n");
    assert.equal(alignVersion(a, b), null, "now equal");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("9.0.1 #126 car 2: the PINS_DIGEST prefixes of the seam texts become a token, other hex stays", () => {
  const norms = treeNorms(ROOT);
  const one = (t) => norms.reduce((x, n) => x.replace(n.re, n.to), t);
  assert.equal(
    one("the parent's pin tables (with the child code digest) (digest 3a9ea217868623a1) are not this child's (87d278e46a7e8db1); no repair"),
    "the parent's pin tables (with the child code digest) (digest <PIN:PINS_DIGEST16>) are not this child's (<PIN:PINS_DIGEST16>); no repair",
  );
  assert.equal(one("probe: the child is fleet \"0.0.1\" with pin digest 0123456789abcdef; this file is 0.0.2 with fedcba9876543210"), "probe: the child is fleet \"0.0.1\" with pin digest <PIN:PINS_DIGEST16>; this file is 0.0.2 with <PIN:PINS_DIGEST16>");
  assert.equal(one("plan sealed locally at abc1234def0 (digest 0123456789abcdef0)"), "plan sealed locally at abc1234def0 (digest 0123456789abcdef0)");
});

test("9.0.1 #126 car 2: a test file only one tree holds is listed, not run, so its runs are no differences", opts, () => {
  const dir = mkdtempSync(join(tmpdir(), "c2-only-"));
  try {
    const b = prepareTree(ROOT, join(dir, "b"));
    const extra = "v999_only_b.test.mjs";
    writeFileSync(join(b, "plugins", "max", "tests", extra), readFileSync(join(HERE, FILE), "utf8"));
    const rep = diffTrees({ a: ROOT, b, files: [FILE, extra] });
    assert.deepEqual(rep.files, { run: 1, onlyA: [], onlyB: [extra] });
    assert.equal(rep.tests.B.files, 1);
    assert.deepEqual(rep.differences, []);
    assert.match(formatReport(rep), /^  files: 1 run; only in B: v999_only_b\.test\.mjs$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
