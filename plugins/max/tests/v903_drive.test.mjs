// max 9.0.3 (yaadgaar #126 car 4): the parent drive() loop. Before 9.0.3 the engine's replan called
// buildFromRef again (a recursion: buildFromRef -> replan -> buildFromRef). From 9.0.3 replan no longer calls
// buildFromRef: it returns the re-plan's result ({out}) or the next build's arguments ({build}), and drive()
// loops (the parent's buildFromRef): one child build per round, the edge replan.build at the end of each round
// that builds again. No behaviour change: the differential harness pairs every re-plan scenario
// (v903_replan_paths) identical.
//
// The design names the functions replanToRef and drive(); the code keeps the names replan and buildFromRef (drive()
// is the parent buildFromRef's loop), so the 8.10.x seam tests run unchanged: v8100_split_delta anchors on
// `async function replan(ctx){`, and v8100_split_closed pins that the parent's buildFromRef calls replan and
// seamAdopt.
//
// Run: node --test plugins/max/tests/v903_drive.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = readFileSync(join(HERE, "..", "workflows", "build-engine.js"), "utf8");
const CHILD = readFileSync(join(HERE, "..", "workflows", "build-run.js"), "utf8");
const DOC = readFileSync(join(HERE, "..", "docs", "state-machine.md"), "utf8");
const DOC_TOOL = join(HERE, "state_machine_doc.mjs");

// the text of the top-level function that starts with head, up to its closing line
function fnText(src, head) {
  const i = src.indexOf(head);
  assert.ok(i >= 0 && src.indexOf(head, i + 1) < 0, "one " + head + " in the dist");
  // its braces, outside string literals, balance at its end (the dist keeps no indentation)
  let depth = 0;
  let q = null;
  for (let k = i + head.length - 1; k < src.length; k++) {
    const c = src[k];
    if (q) {
      if (c === "\\") k++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return src.slice(i, k + 2);
  }
  assert.fail("the end of " + head);
}
const calls = (text, name) => (text.match(new RegExp("(^|[^A-Za-z0-9_.$])" + name + "\\(", "g")) || []).length;

test("9.0.3 #126 car 4: the engine's replan no longer calls buildFromRef; it returns {out} or {build}", () => {
  const r = fnText(ENGINE, "async function replan(ctx){");
  assert.equal(calls(r, "buildFromRef"), 0, r);
  assert.equal(calls(r, "edge"), 0, "replan.build moved to drive()");
  assert.match(r, /return\{build:\[/);
  assert.match(r, /return\{out:awaiting\(/);
  assert.match(r, /return\{out:autoFailResult\(/);
});

test("9.0.3 #126 car 4: drive() is the parent buildFromRef's loop: one child build per round, replan, edge replan.build at the end of a round", () => {
  const b = fnText(ENGINE, "async function buildFromRef(input,date,tiny,lay,ws,opt){");
  assert.match(b, /^async function buildFromRef\(input,date,tiny,lay,ws,opt\)\{\nwhile\(true\)\{\n/);
  assert.equal(calls(b, "workflow"), 1, "one child call per round: workflow() nests one level");
  assert.equal(calls(b, "replan"), 1);
  assert.equal(calls(b, "buildFromRef"), 1, "the head only: no recursion");
  // 9.0.8 (yaadgaar #126 car 8, ruling 2 of #205): a stop of a repair's re-plan before its reset raises the repaired stop
  assert.match(b, /\nif\(!r\.replan\)return r\.out;\nlet p;\ntry\{\np=await replan\(r\.replan\);\n\}catch\(x\)\{\nconst o=state\.repaired;\nif\(!\(x instanceof Stop\)\|\|r\.replan\.source!=="repair"\|\|!o\|\|o\.reset\)throw x;\nautoDecide\([^\n]*\);\nthrow repairedStop\(o\);\n\}\nif\(!p\.build\)return p\.out;\n\[input,date,tiny,lay,ws,opt\]=p\.build;\nenter\("REPLAN"\);\nedge\("replan\.build",\+\+state\.loop\.replans\);\n\}\n\}\n$/);
  // the child has no loop over builds: its replan hands the context back
  const c = fnText(CHILD, "async function replan(ctx){");
  assert.equal(calls(c, "buildFromRef"), 0);
});

test("9.0.3 #126 car 4: the scan classifies drive()'s loop and pins replan.build there", () => {
  const r = spawnSync(process.execPath, ["--expose-internals", DOC_TOOL, "--scan"], { encoding: "utf8", maxBuffer: 256 << 20 });
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.stdout);
  assert.deepEqual(s.problems, []);
  assert.deepEqual(s.sites.filter((x) => x.id === "replan.build").map((x) => x.fn), ["buildFromRef"]);
  assert.match(DOC, /\| `while \(true\)` \| `buildFromRef` \| an `edge\(\)` call/);
  assert.match(DOC, /- `buildFromRef`: `replan\(r\.replan\)`: drive\(\)/);
  assert.match(DOC, /replan` no longer calls `buildFromRef`; `drive\(\)` loops/);
});
