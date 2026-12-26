// max 9.0.21 (yaadgaar #262): direct_runner stops its leading-flag scan at the `--` word. Runs the marked block of
// suite_run.py (COUNTS_BEGIN..COUNTS_END) with python3 -I and a JSON driver; no namespace needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE, HAVE_PY, spawnSync } from "./harness.mjs";

const TEXT = readFileSync(join(HERE, "..", "scripts", "suite_run.py"), "utf8");

function block() {
  const a = TEXT.indexOf("# COUNTS_BEGIN\n");
  const b = TEXT.indexOf("# COUNTS_END\n");
  assert.ok(a > 0 && b > a, "suite_run.py has the COUNTS markers");
  return TEXT.slice(a, b);
}
function py(calls) {
  const drv = "import json, os, re, sys\n" + block() + "\nout = []\nfor c in json.load(sys.stdin):\n    if c[0] == 'dns':\n        out.append(did_not_start(c[1], c[2], direct_runner(c[3])))\n    else:\n        out.append(direct_runner(c[1]))\nprint(json.dumps(out))\n";
  const r = spawnSync("python3", ["-I", "-c", drv], { input: JSON.stringify(calls), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const dr = (argv) => ["dr", argv];
const MOD = "\nError: Cannot find module 'x'";

test("9.0.21 #262 AC2: --test before the -- word is still a direct node run", { skip: !HAVE_PY }, () => {
  const got = py([
    dr(["node", "--test", "--", "x"]),
    dr(["node", "-r", "./p.js", "--test", "--", "t.js"]),
    // AC2: triangulation: a value flag with its separate value, then --test, then --
    dr(["node", "--import", "./i.mjs", "--test", "--", "a.test.js"]),
  ]);
  // AC2: node --test -- x is direct
  assert.equal(got[0], true);
  // AC2: node -r ./p.js --test -- t.js is direct
  assert.equal(got[1], true);
  // AC2: triangulation
  assert.equal(got[2], true);
});

test("9.0.21 #262 AC2: a -- with no --test before it is not a direct node run", { skip: !HAVE_PY }, () => {
  const got = py([
    dr(["node", "--"]),
    dr(["node", "--", "t.js"]),
    // AC2: triangulation: --test after the -- word is a script argument, not the runner flag
    dr(["node", "--", "--test"]),
    dr(["node", "-r", "./p.js", "--", "t.js"]),
  ]);
  // AC2: node -- is not direct
  assert.equal(got[0], false);
  // AC2: node -- t.js is not direct
  assert.equal(got[1], false);
  // AC2: triangulation: node -- --test is not direct
  assert.equal(got[2], false);
  assert.equal(got[3], false);
});

test("9.0.21 #262 AC2: did_not_start follows direct_runner for the -- form", { skip: !HAVE_PY }, () => {
  const got = py([
    ["dns", MOD, 1, ["node", "--test", "--", "x"]],
    // AC2: triangulation: the same text and exit code with a non-runner node command is not not_run
    ["dns", MOD, 1, ["node", "--", "t.js"]],
    ["dns", MOD, 1, ["node", "--", "--test"]],
  ]);
  // AC2: did_not_start for node --test -- x with a missing module line is true
  assert.equal(got[0], true);
  // AC2: triangulation: not a direct run, so false
  assert.equal(got[1], false);
  // AC2: triangulation: --test after the -- word is a script argument, so the module line is a red record
  assert.equal(got[2], false);
});
