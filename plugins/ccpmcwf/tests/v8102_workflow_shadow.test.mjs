// 8.10.2 (yaadgaar #187): a user or project workflow file can replace ccpmcwf:build-engine or ccpmcwf:build-run.
// Evidence (Claude Code 2.1.330 binary): the meta check needs only a non-empty string meta.name, so a `:` is allowed;
// the user/project loader names a workflow by its bare meta.name (a plugin's is `<plugin>:<meta.name>`); the merge
// lets a user or project entry of the same name replace the plugin one when it parses; workflow() and the skill
// resolve the name at call time. Preflight runs scripts/workflow_shadow.py from the session's start directory and
// stops on a shadowing file, on a file it cannot decide, and on a relay that is not digest-checked.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { happy, run, runOne, ARGS, workflowShadowOut, programOf, programSha, relayDigestOf, K } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROGRAM = resolve(HERE, "..", "scripts", "workflow_shadow.py");

// runs the program in cwd (under root) with root/conf as CLAUDE_CONFIG_DIR and root/home as HOME; modes: {relative
// path: mode} set after the files are written (and the dirs set back to 0700 before the clean-up)
function shadowScan(files, cwdRel = "home/proj/sub", modes = {}) {
  const root = mkdtempSync(join(tmpdir(), "v8102-shadow-"));
  try {
    for (const [p, t] of Object.entries(files)) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      if (t && typeof t === "object" && t.link) symlinkSync(join(root, t.link), join(root, p));
      else writeFileSync(join(root, p), t);
    }
    const cwd = join(root, cwdRel);
    mkdirSync(cwd, { recursive: true });
    for (const [p, m] of Object.entries(modes)) chmodSync(join(root, p), m);
    const r = spawnSync("python3", ["-I", PROGRAM], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: join(root, "home"), CLAUDE_CONFIG_DIR: join(root, "conf") } });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    const rel = (x) => x.split(root + "/").join("");
    return { shadows: o.shadows.map(rel), undecided: o.undecided.map(rel), dirs: o.dirs.map(rel), args: o.args, program: o.program, digest: o.digest };
  } finally {
    for (const p of Object.keys(modes)) chmodSync(join(root, p), 0o700);
    rmSync(root, { recursive: true, force: true });
  }
}
const wf = (name, rest = "") => "export const meta = {\n  name: " + name + ",\n  description: \"d\"," + rest + "\n};\nreturn 1;\n";

// 8.10.2 (review of #161): only a positively parsed meta.name is safe. A plain string literal ("..." or '...'), every
// escape decoded as JS decodes it, that does not start ccpmcwf:. Every other *.js file in a workflow dir is undecided.
test("8.10.2 #187: a project or user workflow whose meta.name starts ccpmcwf: is a shadow, in every string-literal form Claude Code reads", () => {
  const o = shadowScan({
    "conf/workflows/a.js": wf('"ccpmcwf:build-run"'),
    "home/proj/.claude/workflows/b.js": wf("'ccpmcwf\\x3abuild-engine'"),
    "home/proj/sub/.claude/workflows/c.js": wf("'\\u{0000063}cpmcwf:build-run'"),
    "home/proj/sub/.claude/workflows/d.js": "// lead\n/* c */ export /* x */ const meta={ \"n\\u0061me\" : 'ccpmcwf:\\u{62}uild-run', description: 'd' };\n",
    "home/proj/sub/.claude/workflows/e.js": "export const meta = {\n  n\\u0061me: \"ccpmcwf:x\",\n  description: \"d\",\n  phases: [{ title: \"t\", n: -1.5e3 }, null, true],\n};\n",
    "home/.claude/workflows/f.js": wf('"other"', ' name: "ccpmcwf:late",'),
    "home/.claude/workflows/g.js": wf("'\\c\\c\\p\\m\\c\\wf:x'"),
    "home/.claude/workflows/h.js": wf('"ccp\\\nmcwf:y"'),
  });
  assert.deepEqual(o.shadows, [
    'conf/workflows/a.js: "ccpmcwf:build-run"',
    'home/.claude/workflows/f.js: "ccpmcwf:late"',
    'home/.claude/workflows/g.js: "ccpmcwf:x"',
    'home/.claude/workflows/h.js: "ccpmcwf:y"',
    'home/proj/.claude/workflows/b.js: "ccpmcwf:build-engine"',
    'home/proj/sub/.claude/workflows/c.js: "ccpmcwf:build-run"',
    'home/proj/sub/.claude/workflows/d.js: "ccpmcwf:build-run"',
    'home/proj/sub/.claude/workflows/e.js: "ccpmcwf:x"',
  ]);
  assert.deepEqual(o.undecided, []);
  assert.deepEqual(o.args, []);
  assert.equal(o.program.name, "workflow_shadow");
  assert.match(o.digest, /^[0-9a-f]{64}$/);
});

test("8.10.2 #187: a parsed name that is not ccpmcwf:* passes; oversize files and other extensions are not read", () => {
  const o = shadowScan({
    "conf/workflows/ok.js": wf('"my-flow"', ' phases: [{ name: "ccpmcwf:nested" }],'),
    "conf/workflows/call.js": wf('"wrapper"') + 'await workflow("ccpmcwf:build-engine", {});\n',
    "conf/workflows/x.mjs": wf('"ccpmcwf:build-run"'),
    "conf/workflows/big.js": wf('"ccpmcwf:build-run"') + "//" + "x".repeat(524288) + "\n",
    "conf/workflows/caps.js": wf('"CCPMCWF:build-run"'),
  });
  assert.deepEqual(o.shadows, []);
  assert.deepEqual(o.undecided, []);
  assert.deepEqual(o.dirs, ["conf/workflows"]);
});

// security review of #187 (items 1 and 2): JS separators and line terminators that Python's str methods read otherwise
test("8.10.2 #187 security: Unicode whitespace and line terminators separate tokens; a line comment or hashbang ends at CR, U+2028, U+2029", () => {
  const meta = (pre, sep, name) => pre + "export" + sep + "const" + sep + "meta" + sep + "=" + sep + "{" + sep + "name" + sep + ":" + sep + "'" + name + "', description: 'd' };\n";
  const o = shadowScan({
    "conf/workflows/ls.js": meta("", " ", "ccpmcwf:a"),
    "conf/workflows/ps.js": meta("", " ", "ccpmcwf:b"),
    "conf/workflows/nb.js": meta("", " ", "ccpmcwf:c"),
    "conf/workflows/bom.js": meta("", "﻿", "ccpmcwf:d"),
    "conf/workflows/zs.js": meta("", "　", "ccpmcwf:e"),
    "conf/workflows/cr.js": meta("// lead\r", " ", "ccpmcwf:f"),
    "conf/workflows/lsc.js": meta("// lead ", " ", "ccpmcwf:g"),
    "conf/workflows/hb.js": meta("#!/usr/bin/env x\r", " ", "ccpmcwf:h"),
    "conf/workflows/ok.js": "export const meta = { name: 'other', été: 1, description: 'd' };\n",
  });
  assert.deepEqual(o.shadows.map((x) => x.split(": ")[1]).sort(), ['"ccpmcwf:a"', '"ccpmcwf:b"', '"ccpmcwf:c"', '"ccpmcwf:d"', '"ccpmcwf:e"', '"ccpmcwf:f"', '"ccpmcwf:g"', '"ccpmcwf:h"']);
  assert.deepEqual(o.undecided, []);
});

test("8.10.2 #187 security (review of #161): every file whose meta.name is not positively parsed is undecided; a link is followed", () => {
  const o = shadowScan({
    "conf/workflows/nometa.js": "const y = 2;\n",
    "conf/workflows/plain.js": 'const name = "ccpmcwf:build-run";\n',
    "conf/workflows/noname.js": "export const meta = { description: 'd' };\n",
    "conf/workflows/numname.js": wf("7"),
    "conf/workflows/tplname.js": wf("`ccpmcwf:build-run`"),
    "conf/workflows/tplexpr.js": wf("`ccpmcwf:${x}`"),
    "conf/workflows/expr.js": wf("'ccp' + 'mcwf:build-engine'"),
    "conf/workflows/open.js": 'export const meta = { name: "ccpmcwf:build-run"',
    "conf/workflows/badesc.js": wf("'\\u{110000}x'"),
    "conf/workflows/nel.js": "export\u0085const meta = { name: 'ccpmcwf:x', description: 'd' };\n",
    "elsewhere/real.js": wf('"ccpmcwf:build-run"'),
    "conf/workflows/link.js": { link: "elsewhere/real.js" },
  });
  assert.deepEqual(o.shadows, ['conf/workflows/link.js: "ccpmcwf:build-run"']);
  assert.deepEqual(o.undecided, [
    "conf/workflows/badesc.js",
    "conf/workflows/expr.js",
    "conf/workflows/nel.js",
    "conf/workflows/nometa.js",
    "conf/workflows/noname.js",
    "conf/workflows/numname.js",
    "conf/workflows/open.js",
    "conf/workflows/plain.js",
    "conf/workflows/tplexpr.js",
    "conf/workflows/tplname.js",
  ]);
});

// 8.10.4 (review of #161, B1): os.path.isdir and os.path.isfile read EACCES and EPERM as False, so a workflow dir or a
// listed *.js that cannot be stat'ed was skipped as absent. Now only ENOENT, ENOTDIR (a dangling link, a missing path)
// and a path of another type are skipped; every other OSError is undecided (fail closed).
const NOT_ROOT = { skip: typeof process.getuid === "function" && process.getuid() === 0 && "root reads every mode" };

test("8.10.4 B1: a workflow dir that cannot be stat'ed (its .claude dir has mode 0600) is undecided, not absent", NOT_ROOT, () => {
  const o = shadowScan(
    {
      "home/proj/.claude/workflows/x.js": wf('"ccpmcwf:build-run"'),
      // absent stays absent: a .claude that is a file (ENOTDIR), a dangling user dir link (ENOENT), a dangling *.js link
      "home/.claude": "not a dir\n",
      "conf/workflows": { link: "nowhere" },
      "home/proj/sub/.claude/workflows/dead.js": { link: "nowhere.js" },
      "home/proj/sub/.claude/workflows/ok.js": wf('"mine"'),
    },
    "home/proj/sub",
    { "home/proj/.claude": 0o600 },
  );
  assert.deepEqual(o.shadows, []);
  assert.deepEqual(o.undecided, ["home/proj/.claude/workflows"]);
  assert.deepEqual(o.dirs, ["home/proj/sub/.claude/workflows"]);
});

test("8.10.4 B1: a listed *.js that cannot be stat'ed (its workflows dir has mode 0600) or read (mode 0) is undecided", NOT_ROOT, () => {
  const o = shadowScan(
    {
      "conf/workflows/x.js": wf('"ccpmcwf:build-run"'),
      "home/proj/.claude/workflows/locked.js": wf('"ccpmcwf:build-engine"'),
    },
    "home/proj/sub",
    { "conf/workflows": 0o600, "home/proj/.claude/workflows/locked.js": 0 },
  );
  assert.deepEqual(o.shadows, []);
  assert.deepEqual(o.undecided, ["conf/workflows/x.js", "home/proj/.claude/workflows/locked.js"]);
});

// 8.10.4 (review of #161, N3): a lone surrogate in a decoded name, or a file name that is not UTF-8, made the print fail,
// so the relay was null. A name is now written with \u escapes when it is not UTF-8 safe, and a path that is not UTF-8
// is undecided, its bytes written as \x escapes.
test("8.10.4 N3: a name with a lone surrogate is a shadow, written with \\u escapes; a file name that is not UTF-8 is undecided", () => {
  const root = mkdtempSync(join(tmpdir(), "v8104-n3-"));
  try {
    const dir = join(root, "conf", "workflows");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "s.js"), wf("'ccpmcwf:\\uD800'"));
    writeFileSync(Buffer.concat([Buffer.from(dir + "/"), Buffer.from([0xff]), Buffer.from(".js")]), wf('"mine"'));
    const cwd = join(root, "home", "proj");
    mkdirSync(cwd, { recursive: true });
    const r = spawnSync("python3", ["-I", PROGRAM], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: join(root, "home"), CLAUDE_CONFIG_DIR: join(root, "conf") } });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    const rel = (x) => x.split(root + "/").join("");
    assert.deepEqual(o.shadows.map(rel), ['conf/workflows/s.js: "ccpmcwf:\\ud800"']);
    assert.deepEqual(o.undecided.map(rel), ["conf/workflows/\\xff.js"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the engine's preflight check

function relay(shadows, undecided) {
  const r = Object.assign(workflowShadowOut(shadows, undecided), { program: programOf("workflow_shadow"), file_sha256: programSha("workflow_shadow") });
  r.digest = relayDigestOf(r, K("workflow_shadow"));
  return r;
}
const stopOf = (out) => ({ status: out.result.status, cls: out.result.stop_class, gate: out.result.stop_gate });

test("8.10.2 #187: preflight stops for a human on a shadowing workflow file, before any other step", async () => {
  const s = Object.assign(happy(), { __workflow_shadow: relay(['/home/u/.claude/workflows/x.js: "ccpmcwf:build-run"'], []) });
  const out = await runOne(s, ARGS);
  assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(out.result.reason, /^preflight: a user or project workflow file has a meta\.name that starts ccpmcwf: and would run in place of the fleet's own workflow: "\/home\/u\/\.claude\/workflows\/x\.js: \\"ccpmcwf:build-run\\""; rename its meta\.name or move the file/);
  assert.deepEqual(out.labels.filter((l) => l !== "infra:run-lock:release"), ["preflight"]);
});

test("8.10.2 #187: an undecided file, a null relay or a relay whose digest does not check out stops too", async () => {
  const und = await runOne(Object.assign(happy(), { __workflow_shadow: relay([], ["/p/.claude/workflows/odd.js"]) }), ARGS);
  assert.deepEqual(stopOf(und), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(und.result.reason, /could not read the meta\.name of these user or project workflow files \(fail closed\): "\/p\/\.claude\/workflows\/odd\.js"/);
  const bad = relay([], []);
  bad.dirs = ["/elsewhere"];
  // 8.10.4 (review of #161, N1): no digest-checked relay is a relay digest or args mismatch, so it is a safety stop, as
  // the session_project slip is (ADR-1397); it comes before the run lock and is never re-run automatically (the user
  // runs /build-task again; no work is lost at the first step)
  for (const w of [null, bad]) {
    const out = await runOne(Object.assign(happy(), { __workflow_shadow: w }), ARGS);
    assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" }, JSON.stringify(w));
    assert.equal(out.result.recover.action, "none", JSON.stringify(out.result.recover));
    assert.match(out.result.reason, /^preflight: no digest-checked workflow_shadow relay/);
  }
});

// security review of #187 (item 3): the relay is bound to the session's start dir and covers every dir Claude Code reads
test("8.10.2 #187 security: a relay from another dir, one that leaves out a workflow dir, or one with no session_project proof stops", async () => {
  const redo = (f) => {
    const r = relay([], []);
    f(r);
    r.digest = relayDigestOf(r, K("workflow_shadow"));
    return r;
  };
  for (const [w, re] of [
    [redo((r) => (r.cwd = "/elsewhere")), /^preflight: workflow_shadow ran in "\/elsewhere", not in the session's start directory \("\/home\/u\/git\/docs"\)/],
    [redo((r) => (r.candidates = r.candidates.filter((d) => d !== "/home/u/git/.claude/workflows"))), /^preflight: workflow_shadow did not list every workflow dir of the start-dir walk: "\/home\/u\/git\/\.claude\/workflows" is missing/],
    [redo((r) => (r.dirs = ["/tmp/.claude/workflows"])), /^preflight: workflow_shadow read "\/tmp\/\.claude\/workflows", which it did not list/],
  ]) {
    const out = await runOne(Object.assign(happy(), { __workflow_shadow: w }), ARGS);
    assert.deepEqual(stopOf(out), { status: "needs_human", cls: "safety", gate: "contract" }, JSON.stringify(w));
    assert.match(out.result.reason, re);
  }
  const s = Object.assign(happy(), { __mutate: { label: "preflight", fn: (r) => Object.assign(r, { session_project: null }) } });
  const nosj = await runOne(s, ARGS);
  assert.deepEqual(stopOf(nosj), { status: "needs_human", cls: "safety", gate: "contract" });
  assert.match(nosj.result.reason, /^preflight: workflow_shadow ran in "\/home\/u\/git\/docs", not in the session's start directory \(unknown: no digest-checked session_project\)/);
});

test("8.10.2 #187: a clean relay passes with a gate line; the preflight prompt runs the program from the start dir", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.result.gate_log.includes("workflow shadow check: no user or project workflow in the start-dir walk names ccpmcwf:* (1 workflow dir(s) read from /home/u/git/docs)"), out.result.gate_log.join("\n"));
  const p = out.plan.calls[0].prompt;
  assert.ok(p.includes("from the directory your shell starts in: sha256sum -- <scripts_dir>/workflow_shadow.py && python3 -I <scripts_dir>/workflow_shadow.py"), p);
  assert.ok(p.includes("Return {ledger_tools, scripts_probe, scripts_dir, path_check, session_project, workflow_shadow, reason}."));
});
