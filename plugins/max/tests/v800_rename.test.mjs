// fleet 8.0.0 car R, yaadgaar #38 (L2146): the plugin left the name fleet (Max ruling
// 2026-11-16); 9.0.0 (ADR-1754, yaadgaar #126 car 1) names it max. Dir plugins/max, commands
// /max:*, the workflow max:build-engine (was fleet:build-task-run), the agent
// max:judge. Internals are kept: refs/fleet/*, the fleet/ branch and fleet- worktree
// prefixes, ~/.config/fleet, ~/.cache/fleet, the fleet_* DB names, the role file names and
// the write-back markers, so existing branches, refs and state keep working.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, SCRIPTS_DIR, SOURCE, ARGS, happy, runOne, scriptsProbe } from "./harness.mjs";

const P = join(SCRIPTS_SRC, "..");
const REPO = join(P, "..", "..");
const read = (...p) => readFileSync(join(P, ...p), "utf8");
const DIST_FILE = join(P, "workflows", "build-engine.js");

test("8.0.0 R (#38) B1: the marketplace entry is max at ./plugins/max; no fleet entry", () => {
  const mk = JSON.parse(readFileSync(join(REPO, ".claude-plugin", "marketplace.json"), "utf8"));
  const e = mk.plugins.filter((p) => p.name === "max");
  assert.equal(e.length, 1);
  assert.equal(e[0].source, "./plugins/max");
  assert.equal(e[0].version, "9.0.11");
  assert.equal(mk.plugins.filter((p) => p.name === "fleet").length, 0);
});

test("8.0.0 R (#38) B2, B3: the manifest names max; plugins/max exists and plugins/fleet does not", () => {
  assert.equal(JSON.parse(read(".claude-plugin", "plugin.json")).name, "max");
  assert.ok(P.endsWith(join("plugins", "max")), P);
  assert.ok(!existsSync(join(REPO, "plugins", "fleet")), "plugins/fleet is gone");
  const readme = readFileSync(join(REPO, "README.md"), "utf8");
  assert.match(readme, /^### max \(v9\.0\.11\)$/m);
  assert.doesNotMatch(readme, /^### fleet /m);
  assert.match(read("README.md"), /\/plugin install max@maxagahi-marketplace/);
});

test("8.0.0 R (#38) B4 (8.10.0: and its child build-run.js): the entry workflow is build-engine.js, built from src/build-engine.js, meta.name build-engine", () => {
  assert.deepEqual(readdirSync(join(P, "workflows")), ["build-engine.js", "build-run.js"]);
  assert.match(readFileSync(join(P, "workflows", "build-run.js"), "utf8"), /^export const meta = \{\n {2}name: "build-run",\n/);
  assert.deepEqual(readdirSync(join(P, "src")), ["build-engine.js"]);
  assert.match(readFileSync(DIST_FILE, "utf8"), /^export const meta = \{\n {2}name: "build-engine",\n/);
  assert.match(SOURCE, /^export const meta = \{\n {2}name: "build-engine",\n/);
});

test("8.0.0 R (#38) B5: the description says it is the internal engine of /max:build-task, one line per mode", () => {
  const m = /^ {2}description:\n {4}("(?:[^"\\]|\\.)*"),\n/m.exec(SOURCE);
  assert.ok(m, "a one-string description");
  const d = JSON.parse(m[1]);
  assert.ok(d.startsWith("Internal engine of /max:build-task. Do not invoke directly."), d);
  const lines = d.split("\n");
  for (const mode of ["plan", "build", "probe"]) {
    const l = lines.filter((x) => x.startsWith(mode + ": "));
    assert.equal(l.length, 1, mode);
    assert.match(l[0], /\/max:build-task/, mode);
  }
});

test("8.0.0 R (#38) B6: no skill, role, agent, src or workflow names fleet:build-task-run, fleet:judge or fleet:ledger-writer", () => {
  const files = [
    ...["build-task", "plan-task", "fleet-policy"].map((s) => ["skills", s, "SKILL.md"]),
    ...readdirSync(join(P, "roles")).filter((f) => f.endsWith(".md")).map((f) => ["roles", f]),
    ...readdirSync(join(P, "roles", "_shared")).map((f) => ["roles", "_shared", f]),
    ...readdirSync(join(P, "agents")).map((f) => ["agents", f]),
    ["src", "build-engine.js"],
    ["workflows", "build-engine.js"],
    // 8.10.0 (#113): the child dist
    ["workflows", "build-run.js"],
  ];
  for (const f of files) assert.doesNotMatch(read(...f), /fleet:(build-task-run|judge|ledger-writer)\b/, f.join("/"));
  const skill = read("skills", "build-task", "SKILL.md");
  assert.match(skill, /^ {2}- Workflow\(max:build-engine\)$/m);
  assert.equal(skill.match(/Workflow\(\{ name: "max:build-engine",/g).length, 3);
  assert.match(SOURCE, /^const JUDGE_AGENT = "max:judge";/m);
  assert.match(read("agents", "judge.md"), /max:build-engine workflow/);
  // the install hints name the new plugin
  assert.doesNotMatch(skill, /fleet plugin|fleet install/);
  assert.equal(skill.match(/reinstall the max plugin and run `\/reload-plugins`/g).length, 2);
});

test("8.0.0 R (#38) B7, B8: the internals keep their names (refs/fleet/*, fleet/ branches, ~/.config/fleet, ~/.cache/fleet)", () => {
  assert.match(SOURCE, /return "refs\/fleet\/" \+ taskId \+ "\/plan";/);
  assert.match(read("scripts", "plan_ref_write.py"), /ref = 'refs\/fleet\/' \+ target \+ '\/plan'/);
  assert.match(read("scripts", "fleet_branch.py"), /'refs\/heads\/fleet\/'/);
  assert.match(read("scripts", "policy.py"), /os\.path\.expanduser\('~\/\.config'\), 'fleet', 'policy\.json'\)/);
  assert.match(read("scripts", "sec_scan.py"), /fleet/);
  // the role file names stay fleet-*.md
  assert.ok(existsSync(join(P, "roles", "fleet-coder.md")));
});

test("8.0.0 R (#38) probe: the preflight globs .../cache/*/max/<version>/scripts and finds the scripts and roles dirs there", async () => {
  assert.equal(SCRIPTS_DIR, "/home/u/.claude/plugins/cache/mkt/max/9.0.11/scripts");
  const s = happy();
  delete s.__dispatch;
  const out = await runOne(s, { mode: "probe", repo: "/r", date: ARGS.date });
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(out.result.probe.scripts_dir, SCRIPTS_DIR);
  assert.equal(out.result.probe.roles_dir, "/home/u/.claude/plugins/cache/mkt/max/9.0.11/roles");
  assert.ok(out.calls[0].prompt.includes('for d in "$HOME"/.claude/plugins/cache/*/max/9.0.11/scripts;'));
  assert.ok(!out.calls[0].prompt.includes("/fleet/9.0.11/"));
});

test("8.0.0 R (#38) probe: a scripts dir of the old fleet install is refused, and the reason names max", async () => {
  const old = "/home/u/.claude/plugins/cache/mkt/fleet/8.0.0/scripts";
  const s = happy();
  s.preflight = Object.assign({}, s.preflight, { scripts_dir: old, scripts_probe: scriptsProbe({ hits: [{ hit: old }] }) });
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "contract");
  assert.match(out.result.reason, /install max 9\.0\.11 from the marketplace/);
  assert.deepEqual(out.labels, ["preflight"]);
});
