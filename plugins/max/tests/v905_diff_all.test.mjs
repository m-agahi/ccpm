// 9.0.5 (yaadgaar #234): the differential harness reports every differing line, not only the first one.
// A car that changes one line on purpose must not hide a later, real difference in the same run or prompt.

import test from "node:test";
import assert from "node:assert/strict";
import { compareRecords, compareRuns, exitCode, formatReport, lineDiffs, LCS_CELL_LIMIT, main } from "./diff_harness.mjs";

const CALL = { label: "preflight", prompt: "p\nq\nr", phase: "Plan", agentType: "max:judge", child: null, model: "sonnet", schema: "s1", opts: { digest: "x" } };
const R = (over) =>
  Object.assign(
    { file: "f.test.mjs", scenario: "s", idx: 0, args: { mode: "plan" }, calls: [CALL], logs: ["l1", "l2", "l3", "l4"], phases: ["Plan"], childPhases: [], unscripted: [], result: { status: "ok" } },
    over,
  );
const C = (over) => Object.assign({}, CALL, over);
const details = (rep) => rep.differences.map((d) => d.detail);

test("9.0.5 #234: two differing log lines of one run are both reported", () => {
  const rep = compareRecords([R()], [R({ logs: ["l1", "X2", "l3", "X4"] })]);
  assert.equal(rep.differences.length, 2);
  assert.deepEqual(rep.differences.map((d) => d.field), ["logs", "logs"]);
  assert.match(details(rep)[0], /log line 1: A l2 \| B X2/);
  assert.match(details(rep)[1], /log line 3: A l4 \| B X4/);
  assert.match(formatReport(rep), /^RESULT: 2 differences$/m);
  assert.equal(exitCode(rep), 1);
});

test("9.0.5 #234: one inserted log line is one difference, not every later line", () => {
  const rep = compareRecords([R()], [R({ logs: ["l1", "new", "l2", "l3", "l4"] })]);
  assert.equal(rep.differences.length, 1);
  assert.match(details(rep)[0], /A \(none\) \| B new/);
  const del = compareRecords([R()], [R({ logs: ["l1", "l3", "l4"] })]);
  assert.equal(del.differences.length, 1);
  assert.match(details(del)[0], /A l2 \| B \(none\)/);
});

test("9.0.5 #234: an inserted line plus a later changed line are two differences", () => {
  const rep = compareRecords([R()], [R({ logs: ["l1", "new", "l2", "l3", "X4"] })]);
  assert.equal(rep.differences.length, 2);
});

test("9.0.5 #234: two differing lines of one prompt are both reported, and one inserted prompt line is one difference", () => {
  const p = (t) => [C({ prompt: t })];
  let rep = compareRecords([R({ calls: p("a\nb\nc\nd") })], [R({ calls: p("a\nB\nc\nD") })]);
  assert.equal(rep.differences.length, 2);
  assert.deepEqual(rep.differences.map((d) => [d.field, d.call, d.label]), [["prompt", 0, "preflight"], ["prompt", 0, "preflight"]]);
  rep = compareRecords([R({ calls: p("a\nb\nc\nd") })], [R({ calls: p("a\nnew\nb\nc\nd") })]);
  assert.equal(rep.differences.length, 1);
});

test("9.0.5 #234: phases and unscripted text report every differing line too", () => {
  const rep = compareRecords([R({ unscripted: ["a", "b", "c"] })], [R({ unscripted: ["a", "B", "C"] })]);
  assert.equal(rep.differences.length, 2);
  assert.equal(compareRecords([R({ phases: "x\ny\nz" })], [R({ phases: "X\ny\nZ" })]).differences.length, 2);
});

test("9.0.5 #234: non-string fields list more than one difference (the cap is no longer 1)", () => {
  const rep = compareRecords([R()], [R({ calls: [C({ opts: { digest: "y", extra: 1 } })] })]);
  assert.equal(rep.differences.filter((d) => d.field === "opts").length, 2);
});

test("9.0.5 #234: a long list of differences is cut at max lines, counted, and the count is in RESULT", () => {
  const la = Array.from({ length: 30 }, (_, i) => "a" + i);
  const lb = la.map((x) => x + "!");
  const rep = compareRecords([R({ logs: la })], [R({ logs: lb })], { maxLines: 5 });
  assert.equal(rep.differences.length, 6);
  assert.match(rep.differences[5].detail, /and 25 more differing lines not shown \(30 in this field/);
  assert.match(formatReport(rep), /^RESULT: 30 differences$/m);
  assert.equal(compareRecords([R({ logs: la })], [R({ logs: lb })]).differences.length, 21);
});

test("9.0.5 #234: a mask still applies to each line before the compare", () => {
  const masks = [{ name: "edge", reason: "r", pattern: "^edge ", flags: "", re: /^edge /, file: null, scenario: null, replace: null }];
  const rep = compareRecords([R({ logs: ["edge a", "l2", "edge b", "l4"] })], [R({ logs: ["l2", "l4"] })], { masks });
  assert.equal(rep.differences.length, 0);
});

test("9.0.5 #234: the same record against itself gives 0 differences, and a pair with nothing in common stays bounded", () => {
  assert.equal(compareRecords([R()], [R()]).differences.length, 0);
  assert.equal(exitCode(compareRecords([R()], [R()])), 0);
  assert.equal(compareRuns(R(), R()).length, 0);
});

test("9.0.5 #234: lines past the LCS size limit fall back to an index compare and say so", () => {
  const n = Math.ceil(Math.sqrt(LCS_CELL_LIMIT)) + 50;
  const la = Array.from({ length: n }, (_, i) => "a" + i);
  const lb = Array.from({ length: n }, (_, i) => "b" + i);
  const t0 = Date.now();
  const x = lineDiffs(la, lb);
  assert.equal(x.capped, true);
  assert.equal(x.length, n);
  assert.ok(Date.now() - t0 < 5000);
  const rep = compareRecords([R({ logs: la })], [R({ logs: lb })]);
  assert.ok(details(rep).some((d) => /compared by line index, not by LCS/.test(d)));
});

// ---- --max-lines is validated ----

test("9.0.5 #234 review: --max-lines accepts only an integer >= 0; NaN, empty, negative, fraction and trailing junk give exit 2", () => {
  const w = process.stderr.write;
  let msgs = "";
  process.stderr.write = (m) => ((msgs += m), true);
  try {
    for (const v of ["abc", "", "20x", "-3", "1.5", " 5"]) assert.equal(main(["--a", "x", "--b", "y", "--max-lines", v]), 2, JSON.stringify(v));
  } finally {
    process.stderr.write = w;
  }
  assert.match(msgs, /--max-lines needs an integer >= 0/);
});

test("9.0.5 #234 review: a programmatic max lines that is NaN, negative or a fraction is an error, never a default", () => {
  for (const v of [NaN, -3, 1.5, "5", null, Infinity]) {
    assert.throws(() => compareRuns(R(), R({ logs: ["z"] }), v), /max lines must be an integer >= 0/, String(v));
    assert.throws(() => compareRecords([R()], [R()], { maxLines: v }), /max lines must be an integer >= 0/, String(v));
  }
});

test("9.0.5 #234 review: max lines 0 lists no line, only a summary entry that counts them, and the exit code is 1", () => {
  const rep = compareRecords([R()], [R({ logs: ["l1", "X2", "l3", "X4"] })], { maxLines: 0 });
  assert.equal(rep.differences.length, 1);
  assert.match(rep.differences[0].detail, /and 2 more differing lines not shown/);
  assert.match(formatReport(rep), /^RESULT: 2 differences$/m);
  assert.equal(exitCode(rep), 1);
  assert.equal(compareRecords([R()], [R()], { maxLines: 0 }).differences.length, 0);
});

test("9.0.5 #234 review: the fallback notice is no difference (weight 0), and a note above RESULT says a field fell back", () => {
  const n = Math.ceil(Math.sqrt(LCS_CELL_LIMIT)) + 50;
  const la = Array.from({ length: n }, (_, i) => "a" + i);
  const lb = Array.from({ length: n }, (_, i) => "b" + i);
  const rep = compareRecords([R({ logs: la })], [R({ logs: lb })], { maxLines: 3 });
  const note = rep.differences.filter((d) => d.fallback);
  assert.equal(note.length, 1);
  assert.equal(note[0].weight, 0);
  const txt = formatReport(rep);
  assert.match(txt, new RegExp("^RESULT: " + n + " differences$", "m"));
  assert.match(txt, /^note: 1 field too long for the LCS.*\n.*RESULT/m);
});
