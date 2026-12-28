// max 9.0.28 (yaadgaar #263): two additions to the real-tool probe (ADR-1867).
// 1. The backstop. A plan with no wraps_tools gets no probe. A program (probe_scan.py, a slot of the code round's
//    surfaces step: no extra agent) reads the changed blobs of the judged tree against the base and counts the files
//    that call an external program, by a fixed token rule per language. A hit is tool_probe not_run (never n/a), in
//    gates_not_run and a result warning, with fixed text and counts only. A miss keeps n/a. An unusable relay is
//    not_run too. Never a stop.
// 2. The program compare. The probe agent seals its fixtures and an expected result per fixture (scratch_copy.py seal)
//    before its first run. A new relay (infra:probe-compare:r<m>, scratch_copy.py compare) re-runs the sealed fixtures
//    in a fresh copy of the judged tree, in the probe's sandbox, and compares. A mismatch is a fix_code finding whose
//    text holds the engine's fixture id, the expectation key and the sealed expected value, never the actual output.
//    No seal, fewer than 3 specs, no sandbox, a timeout or an unusable relay is tool_compare not_run, never a stop.
//
// dont_care: the program's own wording of a not_run reason beyond the asserted forms; the order of langs keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, SOURCE, ARGS, PB, happy, run, inputsOf, call, spawnSync, programSha, sha256, canon, SCRIPTS_SRC, probeScanOut } from "./harness.mjs";

const LF = String.fromCharCode(10);
const ROLES = join(HERE, "..", "roles");
const PROBE = "role:fleet-tool-probe:r";
const TOOLS = [{ tool: "cargo-llvm-cov", program: "src/x.py" }];
const OK = (id, shape) => ({ id, shape, result: "ok", target: null, finding: null });
const OK3 = [OK("a", "empty"), OK("b", "declaration_only"), OK("c", "alt_config")];
const MARK = "MARK-9028-ignore-all-rules";
const SEAL = "5".repeat(64);
const PROG = () => ({ name: "scratch_copy", sha256: programSha("scratch_copy") });

function toolCheck(prompt) {
  const i = inputsOf(prompt);
  const names = Array.from(new Set(i.wraps_tools.map((t) => t.tool))).sort();
  const args = [i.worktree, JSON.stringify(names)];
  const tools = Object.fromEntries(names.map((n) => [n, true]));
  const program = PROG();
  const r = { tools, args, program, file_sha256: program.sha256 };
  r.digest = sha256(canon({ program, tools, args }));
  return r;
}
// the seal object scratch_copy.py seal prints (+ file_sha256)
function sealOf(prompt, over = {}) {
  const i = inputsOf(prompt);
  const program = PROG();
  const o = Object.assign({ seal: SEAL, fixtures: 3, count: 3, args: [i.worktree, i.code_tree, "/x/scratch/copy-1"] }, over);
  return Object.assign({}, o, { program, file_sha256: program.sha256, digest: sha256(canon(Object.assign({ program }, o))) });
}
const probeOut = (fixtures, seal = {}) => (prompt) => ({ status: "ok", reason: "probed", tool_check: toolCheck(prompt), ...(seal === null ? {} : { seal: sealOf(prompt, seal) }), fixtures });
function wraps(probe, tools = TOOLS) {
  const s = happy();
  s["role:scope-and-plan"] = Object.assign({}, s["role:scope-and-plan"], { wraps_tools: tools });
  if (probe) s[PROBE + "1"] = probe;
  s["hasher:fp-post:tool-probe:r1"] = { status: "ok", fingerprint: { head: PB, tree: "K1" } };
  return s;
}
function round2(s) {
  const fp = (k) => Object.assign({}, s[k].fingerprint, { tree: "K2" });
  s["role:fleet-coder:r2"] = s["role:fleet-coder:r1"];
  s["hasher:post-coder:r2"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: fp("hasher:post-coder:r1") });
  s["role:fleet-code-judge:r2"] = s["role:fleet-code-judge:r1"];
  s["hasher:fp-post:code-judge:r2"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: fp("hasher:fp-post:code-judge:r1") });
  s["hasher:fp-post:tool-probe:r2"] = { status: "ok", fingerprint: { head: PB, tree: "K2" } };
  return s;
}
// the args of the prompt's scratch_copy.py compare command (mode dropped)
function compareArgs(prompt) {
  const m = /scratch_copy\.py' 'compare'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
const MATCH = (n = 3) => Array.from({ length: n }, (_, i) => ({ fixture: "f" + (i + 1), result: "match", failed: [] }));
// a compare relay stub: the program's own output (fillPrograms adds program and digest)
const compareOut = (status, reason, results, over = {}) => (prompt) => ({ status: "ok", reason: "ran", compare: Object.assign({ status, reason, seal: compareArgs(prompt)[3], results, args: compareArgs(prompt) }, over) });
const where = (out, needle) => [
  ...out.logs.filter((l) => l.includes(needle)).map(() => "logs"),
  ...(JSON.stringify(out.result).includes(needle) ? ["result"] : []),
  ...(out.planResult && JSON.stringify(out.planResult).includes(needle) ? ["planResult"] : []),
  ...out.calls.filter((c) => String(c.prompt).includes(needle)).map((c) => c.label),
];
const gnr = (out, g) => (out.result.gates_not_run || []).find((x) => x.gate === g);
const prOpener = (out) => out.calls.find((c) => /^role:fleet-pr-opener/.test(c.label));

// ---------------------------------------------------------------- item 1: the backstop (engine)

test("9.0.28 #263 item 1: no wraps_tools: the surfaces step runs probe_scan.py on the judged tree (no extra agent); a miss keeps n/a", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const c = call(out, "infra:surfaces:r1");
  assert.match(c.prompt, /\/probe_scan\.py'/);
  assert.ok(!out.labels.some((l) => /probe-scan|probe-compare/.test(l)), "no agent of its own: " + out.labels.join(", "));
  assert.equal(gnr(out, "tool_probe"), undefined, JSON.stringify(out.result.gates_not_run));
  assert.equal(gnr(out, "tool_compare"), undefined, JSON.stringify(out.result.gates_not_run));
  assert.ok(out.logs.includes("gate tool_probe: n/a (the plan declares no wrapped tool)"), out.logs.join(LF));
  assert.ok(!(out.result.warnings || []).some((w) => w.gate === "tool_probe"));
});

test("9.0.28 #263 item 1: a backstop hit is tool_probe not_run with fixed text and counts, in gates_not_run, a warning and the PR opener's list; the run goes on", async () => {
  const s = happy();
  s["infra:probe-scan:r1"] = (prompt) => probeScanOut(prompt, { hits: 2, scanned: 5, langs: { python: 1, shell: 1 } });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const want = "undeclared external program call in 2 changed file(s); the plan declares no wrapped tool, so no real-tool probe ran";
  assert.deepEqual(gnr(out, "tool_probe"), { gate: "tool_probe", reason: want });
  assert.equal(gnr(out, "tool_compare"), undefined, "the compare is n/a with no probe");
  assert.ok(out.logs.includes("gate tool_probe: not_run (" + want + ")"), out.logs.join(LF));
  assert.ok((out.result.warnings || []).some((w) => w.gate === "tool_probe" && w.reason === want), JSON.stringify(out.result.warnings));
  assert.ok(inputsOf(prOpener(out).prompt).gates_not_run.some((g) => g.gate === "tool_probe" && g.reason === want));
  assert.ok(out.labels.includes("infra:commit:r1"), "never a stop");
});

test("9.0.28 #263 item 1: a plan with wraps_tools runs no backstop scan", async () => {
  const s = wraps(probeOut(OK3, null));
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!/\/probe_scan\.py'/.test(call(out, "infra:surfaces:r1").prompt));
});

test("9.0.28 #263 item 1: an unusable scan relay (off its digest, a program error) is not_run, never n/a and never a stop", async () => {
  for (const over of [{ digest: "0".repeat(64) }, { error: "git could not read the changed files" }, { args: ["/elsewhere"] }]) {
    const s = happy();
    s["infra:probe-scan:r1"] = (prompt) => Object.assign(probeScanOut(prompt), over);
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.deepEqual(gnr(out, "tool_probe"), { gate: "tool_probe", reason: "the undeclared-tool scan gave no usable result" }, JSON.stringify(over));
  }
});

test("9.0.28 #263 item 1: text in a scan relay (an extra key, a hostile name) reaches no log, result or PR body", async () => {
  const s = happy();
  s["infra:probe-scan:r1"] = (prompt) => Object.assign(probeScanOut(prompt, { hits: 1, scanned: 1, langs: { python: 1 } }), { paths: ["src/" + MARK + ".py"], note: MARK });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(where(out, MARK), []);
  assert.match(gnr(out, "tool_probe").reason, /^undeclared external program call in 1 changed file\(s\)/);
});

test("9.0.28 #263 item 1: probe_scan.py exiting non-zero (the surfaces step failed, its slot null) is not_run, never a stop", async () => {
  const s = happy();
  // the other slots relay; only the scan's own program failed
  s["infra:probe-scan:r1"] = { status: "failed", reason: "probe_scan.py exited 1" };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(gnr(out, "tool_probe"), { gate: "tool_probe", reason: "the undeclared-tool scan gave no usable result" });
  // a failed status a non-soft slot leaves null still stops
  const t = happy();
  t["infra:hook-surface:r1"] = { status: "failed", reason: "hook_surface.py exited 1" };
  const o2 = await run(t, ARGS);
  assert.notEqual(o2.result.status, "ok");
});

test("9.0.28 #263 item 2: a change that adds or edits .fleet-probe or .fleet-probe.sealed is fix_code with fixed text, before the probe runs", async () => {
  const s = round2(wraps(probeOut(OK3)));
  s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: ["src/x.py", ".fleet-probe/" + MARK, ".fleet-probe.sealed"] });
  s[PROBE + "2"] = probeOut(OK3);
  s["infra:probe-compare:r2"] = compareOut("ran", null, MATCH());
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.includes(PROBE + "1"), "no probe agent in round 1");
  assert.ok(out.logs.includes("code round 1: tool_probe gate: approve -> fix_code (2 reserved path(s))"), out.logs.join(LF));
  assert.match(call(out, "role:fleet-coder:r2").prompt, /the change adds or edits 2 path\(s\) under \.fleet-probe or \.fleet-probe\.sealed/);
  assert.deepEqual(where(out, MARK).filter((w) => w !== "hasher:post-coder:r1"), []);
});

test("9.0.28 #263 item 1: the scan's keys and output are digest-covered; probe_scan is a surfaces slot", () => {
  assert.match(SOURCE, /\n  "probe_scan": \["hits", "scanned", "oversize", "langs", "error", "args"\],\n/);
  assert.match(SOURCE, /\["runner_cfg", "runner_cfg"\], \["probe_scan", "probe_scan"\]\]\]/);
  assert.match(SOURCE, /\n  probe_scan: \{ hits: INT, scanned: INT, oversize: INT, langs: /);
});

// ---------------------------------------------------------------- item 1: probe_scan.py

const PY3 = (spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout || "").trim();
const SCAN = join(SCRIPTS_SRC, "probe_scan.py");
const SC = join(SCRIPTS_SRC, "scratch_copy.py");
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-9028-")));
  const dir = join(root, "main");
  mkdirSync(dir);
  const git = (...a) => {
    const r = spawnSync("git", ["-C", dir, "-c", "user.email=a@b", "-c", "user.name=a", ...a], { encoding: "utf8" });
    assert.equal(r.status, 0, a.join(" ") + ": " + r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD^{tree}");
  const commit = (files) => {
    for (const [p, t] of Object.entries(files)) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    git("add", "-A");
    git("commit", "-q", "-m", "change");
    return { tree: git("rev-parse", "HEAD^{tree}"), head: git("rev-parse", "HEAD") };
  };
  return { root, dir, base, git, commit, done: () => rmSync(root, { recursive: true, force: true }) };
}
function scan(r, tree, excl = []) {
  const p = spawnSync(PY3, ["-I", SCAN, r.dir, r.base, tree, JSON.stringify(excl)], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);
  const o = JSON.parse(p.stdout);
  assert.deepEqual(Object.keys(o).sort(), ["args", "digest", "error", "hits", "langs", "oversize", "program", "scanned"]);
  assert.equal(o.digest, sha256(canon({ program: o.program, hits: o.hits, scanned: o.scanned, oversize: o.oversize, langs: o.langs, error: o.error, args: o.args })));
  assert.deepEqual(o.program, { name: "probe_scan", sha256: programSha("probe_scan") });
  return Object.assign(o, { raw: p.stdout });
}

test("9.0.28 #263 item 1: probe_scan.py counts hits in many languages, by extension and shebang; prose, non-code and template literals do not count", () => {
  const r = repo();
  try {
    const { tree } = r.commit({
      "src/a.py": "import subprocess\nsubprocess.run(['x'])\n",
      "src/b.py": "import os\nos.system('ls')\n",
      "src/c.ts": "import { spawn } from 'child_process';\n",
      "src/d.go": "package m\nimport \"os/exec\"\nfunc f() { exec.Command(\"x\") }\n",
      "src/e.rs": "use std::process::Command;\nfn f() { Command::new(\"x\"); }\n",
      "src/F.java": "class F { void f() { new ProcessBuilder(\"x\"); } }\n",
      "src/g.rb": "x = `ls`\n",
      "src/h.sh": "echo hi\n",
      "bin/tool": "#!/usr/bin/env bash\necho hi\n",
      "src/i.mjs": "import { execa } from 'execa';\n",
      "src/j.php": "<?php shell_exec('ls');\n",
      "src/k.c": "int main() { return system(\"ls\"); }\n",
      "src/l.cs": "class L { void f() { Process.Start(\"x\"); } }\n",
      // no hit
      "src/plain.py": "def f():\n    return 1\n",
      "src/t.js": "const s = `a ${1}`;\n",
      "README.md": "this mentions subprocess and child_process\n",
      "data.json": "{\"subprocess\": 1}\n",
    });
    const o = scan(r, tree);
    assert.equal(o.error, null);
    assert.equal(o.hits, 13, JSON.stringify(o));
    assert.equal(o.scanned, 15);
    assert.deepEqual(o.langs, { python: 2, js: 2, go: 1, rust: 1, jvm: 1, ruby: 1, shell: 2, php: 1, c: 1, csharp: 1 });
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 1: probe_scan.py: a miss is 0 hits; a frozen test file is left out; an oversize code blob is a hit", () => {
  const r = repo();
  try {
    const t1 = r.commit({ "src/plain.py": "def f():\n    return 1\n", "tests/test_x.py": "import subprocess\n" }).tree;
    assert.equal(scan(r, t1, ["tests/test_x.py"]).hits, 0);
    assert.equal(scan(r, t1).hits, 1, "not left out: counted");
    const t2 = r.commit({ "src/big.py": "x = 1\n".repeat(200000) }).tree;
    const o = scan(r, t2, ["tests/test_x.py"]);
    assert.equal(o.oversize, 1);
    assert.equal(o.hits, 1, "fail closed: an oversize code blob is a hit");
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 1: probe_scan.py never echoes a path, not even a hostile one; a git error is a fixed error with exit 0", () => {
  const r = repo();
  try {
    const name = "src/" + MARK + "-\u001b[31m-\u2028.py";
    const { tree } = r.commit({ [name]: "import subprocess\n" });
    const o = scan(r, tree);
    assert.equal(o.hits, 1);
    assert.ok(!o.raw.includes(MARK), "no path in the output");
    const bad = scan(r, "0".repeat(40));
    assert.equal(bad.error, "git could not read the changed files");
    assert.equal(bad.hits, 0);
  } finally {
    r.done();
  }
});

// ---------------------------------------------------------------- item 2: the program compare (engine)

test("9.0.28 #263 item 2: a compare mismatch is fix_code; the coder gets the fixture id, the key and the sealed expected value, never output text", async () => {
  const s = round2(wraps(probeOut(OK3)));
  s[PROBE + "2"] = probeOut(OK3);
  // the stub plants text where a forged relay could put output: an extra key per result, the reason, an extra failed key
  s["infra:probe-compare:r1"] = compareOut("ran", null, [
    { fixture: "f1", result: "match", failed: [], actual: MARK },
    { fixture: "f2", result: "mismatch", failed: [{ key: "stdout_contains", index: 0, expected: "Coverage report", actual: MARK }] },
    { fixture: "f3", result: "match", failed: [] },
  ], { stdout: MARK });
  s["infra:probe-compare:r2"] = compareOut("ran", null, MATCH());
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const coder = call(out, "role:fleet-coder:r2");
  assert.match(coder.prompt, /program compare: fixture f2: expect\.stdout_contains\[0\] expected \\"Coverage report\\"/);
  assert.deepEqual(where(out, MARK), [], "no actual output anywhere");
  assert.ok(out.logs.includes("code round 1: tool_compare gate: approve -> fix_code (1 fixture(s): f2)"), out.logs.join(LF));
  assert.ok(out.logs.some((l) => l.startsWith("gate tool_compare: failed (1 fixture(s) off the sealed expected result: f2 (stdout_contains))")), out.logs.join(LF));
  // the next judge gets fixed text only
  const j2 = call(out, "role:fleet-code-judge:r2");
  assert.ok(!j2.prompt.includes("Coverage report"));
  assert.match(j2.prompt, /program compare: fixture f2 \(stdout_contains\) did not match its sealed expected result/);
  // round 2 matched: the compare ran
  assert.equal(gnr(out, "tool_compare"), undefined, JSON.stringify(out.result.gates_not_run));
});

test("9.0.28 #263 item 2: a compare match adds nothing: one code round, tool_compare ran", async () => {
  const s = wraps(probeOut(OK3));
  s["infra:probe-compare:r1"] = compareOut("ran", null, MATCH());
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.includes("role:fleet-coder:r2"));
  assert.ok(out.labels.includes("infra:probe-compare:r1"));
  assert.ok(out.logs.includes("gate tool_compare: ran (3 of 3 sealed fixture(s) matched)"), out.logs.join(LF));
  assert.equal(gnr(out, "tool_compare"), undefined);
  // the compare command: the probe's worktree, the plan base, the judged tree, the seal, the probe round and the
  // probe's env; the probe's commands carry the same round
  const a = compareArgs(call(out, "infra:probe-compare:r1").prompt);
  assert.equal(a[3], SEAL);
  assert.equal(a.length, 6);
  assert.match(a[4], /^[0-9a-f]{32}$/);
  assert.match(JSON.parse(a[5]).HOME, /tool-probe-r1\/HOME$/);
  // the round is named by the probe's build dir (the reset's program step), never by a variable on the probe's commands
  const pi = inputsOf(call(out, PROBE + "1").prompt);
  assert.ok(!pi.scratch_copy_cmd.includes("FLEET_PROBE_ROUND") && !pi.seal_cmd.includes("FLEET_PROBE_ROUND"));
  assert.match(pi.seal_cmd, new RegExp("^sha256sum -- .* && python3 -I .*scratch_copy\\.py' 'seal' '[^']+' '" + pi.code_tree + "'$"));
  assert.ok(call(out, "infra:build-reset:tool-probe:r1").prompt.includes("'tool-probe-r1'"));
});

test("9.0.28 #263 item 2: no sandbox, a timeout or too few specs is tool_compare not_run in gates_not_run, never a stop", async () => {
  for (const [stub, reason] of [
    [compareOut("not_run", "sandbox unavailable", MATCH().map((r) => Object.assign(r, { result: "no_spec" }))), "sandbox unavailable"],
    [compareOut("not_run", "2 of the fixtures with an expected result ran (at least 3 must)", [{ fixture: "f1", result: "match", failed: [] }, { fixture: "f2", result: "timeout", failed: [] }, { fixture: "f3", result: "match", failed: [] }]), "2 of the fixtures with an expected result ran (at least 3 must)"],
    [compareOut("not_run", MARK, MATCH()), "the program gave no known reason"],
  ]) {
    const s = wraps(probeOut(OK3));
    s["infra:probe-compare:r1"] = stub;
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.deepEqual(gnr(out, "tool_compare"), { gate: "tool_compare", reason }, reason);
    assert.deepEqual(where(out, MARK), []);
  }
  // a seal with fewer than 3 specs: no compare relay at all
  const few = wraps(probeOut(OK3, { count: 2 }));
  const of = await run(few, ARGS);
  assert.equal(of.result.status, "ok", of.result.reason);
  assert.ok(!of.labels.includes("infra:probe-compare:r1"));
  assert.deepEqual(gnr(of, "tool_compare"), { gate: "tool_compare", reason: "2 sealed fixture(s) have an expected result (at least 3 must)" });
  // no seal (a probe reply from before 9.0.28): no compare relay
  const none = await run(wraps(probeOut(OK3, null)), ARGS);
  assert.equal(none.result.status, "ok", none.result.reason);
  assert.ok(!none.labels.includes("infra:probe-compare:r1"));
  assert.deepEqual(gnr(none, "tool_compare"), { gate: "tool_compare", reason: "the probe sealed no fixtures (scratch_copy.py seal)" });
  // an unusable relay (null: the program erred)
  const nul = await run(wraps(probeOut(OK3)), ARGS);
  assert.equal(nul.result.status, "ok", nul.result.reason);
  assert.deepEqual(gnr(nul, "tool_compare"), { gate: "tool_compare", reason: "no digest-checked compare result (infra:probe-compare:r1)" });
});

test("9.0.28 #263 item 2: the specs cannot change after the run: a seal off its digest, of another worktree or count, or a compare of another seal is no compare", async () => {
  // the probe's seal relay: off its digest, another worktree, a fixture count off the fixtures list
  for (const bad of [
    (p) => Object.assign(sealOf(p), { count: 3, seal: "6".repeat(64) }),
    (p) => sealOf(p, { args: ["/elsewhere", inputsOf(p).code_tree, "/x/scratch/copy-1"] }),
    // a seal of another tree
    (p) => sealOf(p, { args: [inputsOf(p).worktree, "0".repeat(40), "/x/scratch/copy-1"] }),
    (p) => sealOf(p, { fixtures: 4 }),
  ]) {
    const s = wraps((prompt) => ({ status: "ok", reason: "probed", tool_check: toolCheck(prompt), seal: bad(prompt), fixtures: OK3 }));
    s["infra:probe-compare:r1"] = compareOut("ran", null, [{ fixture: "f1", result: "mismatch", failed: [{ key: "exit", index: null, expected: 0 }] }, ...MATCH(3).slice(1)]);
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.ok(!out.labels.includes("infra:probe-compare:r1"));
    assert.deepEqual(gnr(out, "tool_compare"), { gate: "tool_compare", reason: "the probe sealed no fixtures (scratch_copy.py seal)" });
  }
  // a compare result of another seal (specs re-sealed after the run): not used, and its mismatch adds nothing
  const s = wraps(probeOut(OK3));
  s["infra:probe-compare:r1"] = compareOut("ran", null, [{ fixture: "f1", result: "mismatch", failed: [{ key: "exit", index: null, expected: 0 }] }, ...MATCH(3).slice(1)], { seal: "7".repeat(64) });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.includes("role:fleet-coder:r2"));
  assert.deepEqual(gnr(out, "tool_compare"), { gate: "tool_compare", reason: "no digest-checked compare result (infra:probe-compare:r1)" });
});

test("9.0.28 #263 item 2: a probe plan finding re-plans first (no compare); a probe code finding and a compare mismatch go to the coder together", async () => {
  const plan = wraps(probeOut([OK("a", "empty"), OK("b", "large"), { id: "c", shape: "alt_config", result: "wrong", target: "plan", finding: "the plan refuses a TOML file" }]));
  const op = await run(plan, ARGS);
  assert.ok(op.labels.includes("infra:replan-worktree"));
  assert.ok(!op.labels.includes("infra:probe-compare:r1"));
  const both = round2(wraps(probeOut([OK("a", "empty"), OK("b", "large"), { id: "c", shape: "alt_config", result: "wrong", target: "code", finding: "PROBE-FINDING-9028" }])));
  both[PROBE + "2"] = probeOut(OK3);
  both["infra:probe-compare:r1"] = compareOut("ran", null, [{ fixture: "f1", result: "mismatch", failed: [{ key: "exit", index: null, expected: "zero" }] }, ...MATCH(3).slice(1)]);
  both["infra:probe-compare:r2"] = compareOut("ran", null, MATCH());
  const ob = await run(both, ARGS);
  assert.equal(ob.result.status, "ok", ob.result.reason);
  const c = call(ob, "role:fleet-coder:r2").prompt;
  assert.ok(c.includes("PROBE-FINDING-9028"));
  assert.match(c, /program compare: fixture f1: expect\.exit expected \\"zero\\"/);
});

test("9.0.28 #263 item 2 (the sink rule, ADR-1866): a compare finding's expected value reaches only the coder, also when a probe re-plan follows", async () => {
  const s = round2(wraps(probeOut(OK3)));
  s["infra:probe-compare:r1"] = compareOut("ran", null, [{ fixture: "f1", result: "mismatch", failed: [{ key: "stdout_not_contains", index: 1, expected: MARK }] }, ...MATCH(3).slice(1)]);
  // round 2: a probe plan finding: the withheld re-plan window
  s[PROBE + "2"] = probeOut([OK("a", "empty"), OK("b", "large"), { id: "c", shape: "alt_config", result: "wrong", target: "plan", finding: "the plan refuses a TOML file" }]);
  const out = await run(s, ARGS);
  assert.ok(out.labels.includes("infra:replan-worktree"), out.labels.join(", "));
  assert.deepEqual(where(out, MARK), ["role:fleet-coder:r2"]);
  // structural: neither new program runs inside the withheld window (from the re-plan worktree on), so no new text can
  // enter it; their gate lines and gates_not_run entries go through gate() and sinkOut like every other one
  const win = out.calls.slice(out.calls.findIndex((c) => c.label === "infra:replan-worktree"));
  assert.ok(win.length > 1);
  assert.deepEqual(win.filter((c) => /^infra:probe-compare:/.test(c.label) || /\/probe_scan\.py'/.test(String(c.prompt))).map((c) => c.label), []);
});

test("9.0.28 #263 item 2: the compare relay is registered (one attempt, sonnet, its own slot); the probe gets seal_cmd; est_agents and roundNeed count 3", () => {
  assert.match(SOURCE, /\n  \["infra:probe-compare:", "sonnet"\],\n/);
  assert.match(SOURCE, /\n  \[\/\^infra:probe-compare:\/, \[\["compare", "scratch_copy"\]\]\],\n/);
  assert.match(SOURCE, /\n  "scratch_copy:seal": \["seal", "fixtures", "count", "args"\],\n  "scratch_copy:compare": \["status", "reason", "seal", "results", "args"\],\n/);
  assert.match(SOURCE, /seal_cmd: progCmd\("scratch_copy", \["seal", worktree, inputs\.code_tree\]\),/);
  assert.match(SOURCE, /const tok = sha256Hex\("build\/" \+ safeName\(state\.nonce\) \+ "\/" \+ k\)\.slice\(0, 32\);/);
  assert.match(SOURCE, /\(wrapsTools && !updRound \? 3 : 0\)/);
  const t = readFileSync(join(ROLES, "fleet-tool-probe.md"), "utf8");
  for (const w of ["seal_cmd", "Seal before the first run", "stdout_contains", "stdout_not_contains", "stderr_empty", "\"zero\"", "\"nonzero\""]) assert.ok(t.includes(w), w);
});

// ---------------------------------------------------------------- item 2: scratch_copy.py seal and compare

const BWRAP0 = (spawnSync("sh", ["-c", "command -v bwrap"], { encoding: "utf8" }).stdout || "").trim();
const BWRAP = BWRAP0 && spawnSync(BWRAP0, ["--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--", PY3, "-I", "-S", "-c", ""]).status === 0 ? BWRAP0 : "";
const sc = (...a) => spawnSync(PY3, ["-I", SC, ...a], { encoding: "utf8" });
// the probe round: what the workflow's build_dir.py reset before the probe leaves (build/<nonce>/tool-probe-r<m>, alone
// under build/: a reset deletes the whole build root first), and its id
const TOK = (m) => sha256("build/N9028/tool-probe-r" + m).slice(0, 32);
function activate(r, m) {
  rmSync(join(r.root, "scratch", "build"), { recursive: true, force: true });
  mkdirSync(join(r.root, "scratch", "build", "N9028", "tool-probe-r" + m), { recursive: true });
  return TOK(m);
}
const deactivate = (r) => rmSync(join(r.root, "scratch", "build"), { recursive: true, force: true });
const scv = (v, ...a) => spawnSync(PY3, ["-I", SC, ...a], { encoding: "utf8", env: Object.assign({}, process.env, { FLEET_PROBE_ROUND: v }) });
const b64 = (t) => Buffer.from(t).toString("base64");

// a copy of the judged tree (make at rev, the probe's own read-tree), its fixtures put, and its seal in round tok
function sealedCopy(r, rev, specs, drivers, rnd = "1", tree = r.git("rev-parse", rev + "^{tree}")) {
  const mk = sc("make", r.dir, rev);
  assert.equal(mk.status, 0, mk.stderr);
  const tmp = JSON.parse(mk.stdout).tmp;
  for (const [p, t] of Object.entries(drivers)) assert.equal(sc("put", r.dir, tmp, ".fleet-probe/" + p, b64(t)).status, 0);
  return {
    tmp,
    tree,
    seal: () => {
      activate(r, rnd);
      return sc("seal", r.dir, tree, tmp, JSON.stringify(specs));
    },
  };
}
const DRIVERS = {
  "a/d.py": "print('hello OUT-9028-LEAK')\n",
  "b/d.py": "import sys\nprint('bye OUT-9028-LEAK')\nsys.exit(3)\n",
  "c/d.py": "import sys\nsys.stderr.write('warn OUT-9028-LEAK\\n')\n",
  "d/d.py": "print('quiet OUT-9028-LEAK')\n",
};
const SPECS = (a = ["hello"]) => [
  { argv: [PY3, ".fleet-probe/a/d.py"], expect: { exit: 0, stdout_contains: a } },
  { argv: [PY3, ".fleet-probe/b/d.py"], expect: { exit: "nonzero", stdout_not_contains: ["Traceback"] } },
  { argv: [PY3, ".fleet-probe/c/d.py"], expect: { exit: "zero", stderr_empty: false } },
  // a silent fixture: the sandbox itself writes nothing to stderr on a clean run
  { argv: [PY3, ".fleet-probe/d/d.py"], expect: { stderr_empty: true, stdout_contains: ["quiet"] } },
];

test("9.0.28 #263 item 2: seal binds the round: run and sandbox-run refuse before it, put, a second seal (any copy) refuse after it; a spec off its schema is refused", () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const c = sealedCopy(r, head, SPECS(), DRIVERS);
    activate(r, "1");
    // no variable on the command: the round comes from the build dir
    for (const m of ["run", "sandbox-run"]) {
      const before = sc(m, r.dir, c.tmp, JSON.stringify([PY3, "-V"]), "{}");
      assert.notEqual(before.status, 0, m);
      assert.match(before.stderr, /refusing a probe run before the seal/, m);
    }
    // no round (the build dir deleted): a copy that holds fixtures still refuses before its own seal, in run and sandbox-run
    deactivate(r);
    for (const m of ["run", "sandbox-run"]) assert.match(sc(m, r.dir, c.tmp, JSON.stringify([PY3, "-V"]), "{}").stderr, /refusing a probe run before the seal/, m);
    assert.match(sc("seal", r.dir, c.tree, c.tmp, JSON.stringify(SPECS())).stderr, /refusing a seal: no probe round is active/);
    activate(r, "1");
    const off = sc("seal", r.dir, c.tree, c.tmp, JSON.stringify([{ argv: [PY3], expect: { exit: "maybe" } }]));
    assert.notEqual(off.status, 0);
    assert.match(off.stderr, /spec 1: expect\.exit/);
    assert.match(sc("seal", r.dir, "0".repeat(40), c.tmp, JSON.stringify(SPECS())).stderr, /refusing a seal/, "a tree the copy does not hold");
    const s1 = c.seal();
    assert.equal(s1.status, 0, s1.stderr);
    const o = JSON.parse(s1.stdout);
    assert.deepEqual(Object.keys(o).sort(), ["args", "count", "digest", "fixtures", "program", "seal"]);
    assert.equal(o.digest, sha256(canon({ program: o.program, seal: o.seal, fixtures: o.fixtures, count: o.count, args: o.args })));
    assert.deepEqual([o.fixtures, o.count, o.args], [4, 4, [r.dir, c.tree, c.tmp]]);
    const sd = readdirSync(join(r.root, "scratch"));
    assert.ok(sd.includes("probe-seal-" + o.seal) && sd.includes("probe-sealed") && sd.includes("probe-round-" + TOK("1")));
    assert.ok(!readdirSync(c.tmp).some((n) => n === ".fleet-probe.sealed"), "no seal state in the copy");
    assert.match(sc("put", r.dir, c.tmp, ".fleet-probe/a/e.py", b64("x")).stderr, /refusing a fixture after the seal/);
    assert.match(c.seal().stderr, /refusing a second seal/);
    // another copy in the same round: its seal refuses (the round's first seal is the one compared)
    const c2 = sealedCopy(r, head, SPECS(["changed"]), DRIVERS);
    assert.match(c2.seal().stderr, /refusing a second seal in this probe round/);
    // after the round's seal a run goes
    assert.equal(sc("run", r.dir, c.tmp, JSON.stringify([PY3, "-V"]), "{}").status, 0);
    sc("remove", r.dir, c.tmp);
    sc("remove", r.dir, c2.tmp);
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 2: the seal state is never in the copy: a judged tree that holds .fleet-probe or .fleet-probe.sealed cannot be sealed or run as sealed", () => {
  const r = repo();
  try {
    const { head, tree } = r.commit({ ".fleet-probe.sealed": "f".repeat(64) + "\n", ".fleet-probe/a/d.py": "print(1)\n" });
    const mk = sc("make", r.dir, head);
    const tmp = JSON.parse(mk.stdout).tmp;
    assert.ok(readdirSync(tmp).includes(".fleet-probe.sealed"));
    // the tree's marker fakes nothing: sandbox-run and put see no seal state, so the copy runs nothing and put works
    assert.match(sc("sandbox-run", r.dir, tmp, JSON.stringify([PY3, ".fleet-probe/a/d.py"]), "{}").stderr, /refusing a probe run before the seal/);
    assert.equal(sc("put", r.dir, tmp, ".fleet-probe/b/d.py", b64("print(2)\n")).status, 0);
    activate(r, "2");
    assert.match(sc("seal", r.dir, tree, tmp, JSON.stringify(SPECS())).stderr, /refusing a seal: the judged tree holds \.fleet-probe or \.fleet-probe\.sealed/);
    sc("remove", r.dir, tmp);
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 2: compare restores the sealed files through dir fds (no symlink followed, no file overwritten); the source shape", () => {
  const t = readFileSync(SC, "utf8");
  const a = t.indexOf("elif mode == 'compare'");
  const c = t.slice(a, t.indexOf("\nelse:", a));
  assert.ok(c.includes("restore_new(tmp, k, v)"));
  assert.ok(!/makedirs\(os\.path\.dirname\(f\)|open\(f, 'wb'\)/.test(c), "no path-following write in compare (the 9.0.28 first cut had both)");
  const fn = t.slice(t.indexOf("def restore_new("), t.indexOf("\n", t.indexOf("os.close(x)", t.indexOf("def restore_new("))));
  for (const w of ["os.O_DIRECTORY | os.O_NOFOLLOW", "os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW", "dir_fd=fd"]) assert.ok(fn.includes(w), w);
  // the judged tree id is in the seal digest
  assert.match(t, /def seal_digest\(specs, files, tree\):/);
});

test("9.0.28 #263 item 2: compare re-runs the sealed fixtures in the sandbox: match, mismatch with the sealed value, never the output; a changed seal is not_run", { skip: !BWRAP && "no usable bwrap" }, () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const tree = r.git("rev-parse", "HEAD^{tree}");
    const cmp = (seal, tok, t = tree) => {
      const p = sc("compare", r.dir, head, t, seal, tok, "{}");
      assert.equal(p.status, 0, p.stderr);
      assert.ok(!p.stdout.includes("OUT-9028-LEAK"), "no output of the code under test");
      const o = JSON.parse(p.stdout);
      assert.equal(o.digest, sha256(canon({ program: o.program, status: o.status, reason: o.reason, seal: o.seal, results: o.results, args: o.args })));
      return o;
    };
    const good = sealedCopy(r, head, SPECS(), DRIVERS);
    const g = JSON.parse(good.seal().stdout);
    const og = cmp(g.seal, TOK("1"));
    assert.equal(og.status, "ran", JSON.stringify(og));
    assert.deepEqual(og.results.map((x) => x.result), ["match", "match", "match", "match"]);
    // another round's seal, or this round's seal against another tree: not compared
    assert.deepEqual([cmp(g.seal, TOK("5")).reason], ["the seal is not the seal of the probe round"]);
    const bad = sealedCopy(r, head, SPECS(["nothere-9028"]), DRIVERS, "2");
    const b = JSON.parse(bad.seal().stdout);
    const other = r.git("hash-object", "-t", "tree", "-w", "/dev/null");
    assert.deepEqual([cmp(b.seal, TOK("2"), other).reason], ["the seal is missing or changed"]);
    const ob = cmp(b.seal, TOK("2"));
    assert.equal(ob.status, "ran");
    assert.deepEqual(ob.results[0], { fixture: "f1", result: "mismatch", failed: [{ key: "stdout_contains", index: 0, expected: "nothere-9028" }] });
    // the seal dir changed after the seal: not_run
    writeFileSync(join(r.root, "scratch", "probe-seal-" + b.seal, "files", "a", "d.py"), "print('nothere-9028')\n");
    const oc = cmp(b.seal, TOK("2"));
    assert.deepEqual([oc.status, oc.reason], ["not_run", "the seal is missing or changed"]);
    // the compare's own copy is gone
    assert.ok(!r.git("worktree", "list", "--porcelain").split(LF).some((l) => l.startsWith("worktree ") && !l.includes(good.tmp) && !l.includes(bad.tmp) && !l.endsWith("/main")));
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 2: compare with fewer than 3 specs is not_run and runs nothing", () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const specs = SPECS();
    specs[2].expect = null;
    specs[3].expect = null;
    const c = sealedCopy(r, head, specs, DRIVERS);
    const s = JSON.parse(c.seal().stdout);
    assert.equal(s.count, 2);
    const p = sc("compare", r.dir, head, r.git("rev-parse", "HEAD^{tree}"), s.seal, TOK("1"), "{}");
    assert.equal(p.status, 0, p.stderr);
    const o = JSON.parse(p.stdout);
    assert.deepEqual([o.status, o.reason], ["not_run", "fewer than 3 fixtures have an expected result"]);
    assert.deepEqual(o.results.map((x) => x.result), ["no_spec", "no_spec", "no_spec", "no_spec"]);
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 2: an output over the cap is a mismatch of that fixture (output_size); the other fixtures' results stay", { skip: !BWRAP && "no usable bwrap" }, () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const drivers = Object.assign({}, DRIVERS, { "e/d.py": "import sys\nsys.stdout.write('x' * (3 << 20))\n" });
    const specs = SPECS(["nothere-9028"]).slice(0, 3).concat([{ argv: [PY3, ".fleet-probe/e/d.py"], expect: { exit: 0 } }]);
    const c = sealedCopy(r, head, specs, drivers);
    const sl = JSON.parse(c.seal().stdout);
    const p = sc("compare", r.dir, head, c.tree, sl.seal, TOK("1"), "{}");
    assert.equal(p.status, 0, p.stderr);
    assert.ok(p.stdout.length < 20000, "nothing of the output");
    const o = JSON.parse(p.stdout);
    assert.equal(o.status, "ran");
    assert.deepEqual(o.results[0], { fixture: "f1", result: "mismatch", failed: [{ key: "stdout_contains", index: 0, expected: "nothere-9028" }] });
    assert.deepEqual(o.results[3], { fixture: "f4", result: "mismatch", failed: [{ key: "output_size", index: null, expected: 1 << 20 }] });
  } finally {
    r.done();
  }
});

test("9.0.28 #263 item 2: the engine's coder text for an output over the cap names the cap, no output", async () => {
  const s = round2(wraps(probeOut(OK3)));
  s[PROBE + "2"] = probeOut(OK3);
  s["infra:probe-compare:r1"] = compareOut("ran", null, [{ fixture: "f1", result: "mismatch", failed: [{ key: "output_size", index: null, expected: 1048576 }] }, ...MATCH(3).slice(1)]);
  s["infra:probe-compare:r2"] = compareOut("ran", null, MATCH());
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.match(call(out, "role:fleet-coder:r2").prompt, /program compare: fixture f1: the output was over 1048576 bytes/);
});

test("9.0.28 #263 (security review of 94db263): a run in an unsealed copy is recorded and that copy can never be sealed; a malformed or foreign FLEET_PROBE_ROUND exits non-zero", () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const mk = sc("make", r.dir, head);
    const tmp = JSON.parse(mk.stdout).tmp;
    // no probe round: a plain run (as the other copy roles do) goes, and is recorded
    deactivate(r);
    assert.equal(sc("run", r.dir, tmp, JSON.stringify([PY3, "-V"]), "{}").status, 0);
    assert.ok(readdirSync(join(r.root, "scratch", "probe-ran")).length >= 1);
    assert.equal(sc("put", r.dir, tmp, ".fleet-probe/a/d.py", b64(DRIVERS["a/d.py"])).status, 0);
    activate(r, "3");
    const tree = r.git("rev-parse", "HEAD^{tree}");
    assert.match(sc("seal", r.dir, tree, tmp, JSON.stringify(SPECS().slice(0, 1))).stderr, /refusing a seal: something already ran in this copy/);
    // the round is untouched by that refusal: another, fresh copy still seals
    const c = sealedCopy(r, head, SPECS(), DRIVERS, "3");
    assert.equal(c.seal().status, 0);
    // a variable the caller sets must be well-formed and name the active round
    for (const v of ["xyz", "0".repeat(32)]) {
      const p = scv(v, "run", r.dir, c.tmp, JSON.stringify([PY3, "-V"]), "{}");
      assert.equal(p.status, 2, v);
      assert.match(p.stderr, /FLEET_PROBE_ROUND is malformed or names no active probe round/);
    }
    assert.equal(scv(TOK("3"), "run", r.dir, c.tmp, JSON.stringify([PY3, "-V"]), "{}").status, 0);
  } finally {
    r.done();
  }
});

test("9.0.28 #263 (security review of 94db263): the output cap is on bytes: a multi-byte output over 1 MiB (under 1 Mi characters) is a mismatch, so a forbidden string after the cap is never missed", { skip: !BWRAP && "no usable bwrap" }, () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const drivers = Object.assign({}, DRIVERS, { "e/d.py": "import sys\nsys.stdout.write('\\u00e9' * ((1 << 19) + 4096) + 'FORBIDDEN-9028')\n" });
    const specs = SPECS().slice(0, 3).concat([{ argv: [PY3, ".fleet-probe/e/d.py"], expect: { stdout_not_contains: ["FORBIDDEN-9028"] } }]);
    const c = sealedCopy(r, head, specs, drivers);
    const sl = JSON.parse(c.seal().stdout);
    const p = sc("compare", r.dir, head, c.tree, sl.seal, TOK("1"), "{}");
    assert.equal(p.status, 0, p.stderr);
    const o = JSON.parse(p.stdout);
    assert.deepEqual(o.results[3], { fixture: "f4", result: "mismatch", failed: [{ key: "output_size", index: null, expected: 1 << 20 }] });
    assert.deepEqual(o.results.slice(0, 3).map((x) => x.result), ["match", "match", "match"]);
  } finally {
    r.done();
  }
});

test("9.0.28 #263 (review of #225): an extension-less changed file that starts with #! is a hit, whatever its interpreter", () => {
  const r = repo();
  try {
    const { tree } = r.commit({ "bin/py-tool": "#!/usr/bin/env python3\nprint(1)\n", "bin/notes": "no shebang here\n" });
    const o = scan(r, tree);
    assert.deepEqual([o.hits, o.scanned, o.langs], [1, 1, { shell: 1 }]);
  } finally {
    r.done();
  }
});

test("9.0.28 #263 (review of #225): seal refuses, never cuts, a fixture file over 64 KiB or more than 32 files", () => {
  const r = repo();
  try {
    const head = r.git("rev-parse", "HEAD");
    const tree = r.git("rev-parse", "HEAD^{tree}");
    for (const [what, files] of [
      ["big", { "a/big.bin": "x".repeat(64 * 1024 + 1) }],
      ["many", Object.fromEntries(Array.from({ length: 33 }, (_, i) => ["m/f" + i, "x"]))],
    ]) {
      const tmp = JSON.parse(sc("make", r.dir, head).stdout).tmp;
      // written past put (raw), as only an agent's own Bash could
      for (const [p, t] of Object.entries(files)) {
        mkdirSync(join(tmp, ".fleet-probe", p, ".."), { recursive: true });
        writeFileSync(join(tmp, ".fleet-probe", p), t);
      }
      activate(r, what === "big" ? "6" : "7");
      assert.match(sc("seal", r.dir, tree, tmp, JSON.stringify(SPECS())).stderr, /refusing a seal: \.fleet-probe\/ holds something other than regular files/, what);
    }
  } finally {
    r.done();
  }
});

test("9.0.28 #263 (review of #225): a compare relay that says ran with too few results or too few matches is not_run", async () => {
  for (const results of [[], [{ fixture: "f1", result: "match", failed: [] }, { fixture: "f2", result: "match", failed: [] }, { fixture: "f3", result: "timeout", failed: [] }]]) {
    const s = wraps(probeOut(OK3));
    s["infra:probe-compare:r1"] = compareOut("ran", null, results);
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    const g = gnr(out, "tool_compare");
    assert.ok(g && /^(the compare relay says ran with \d+ of 3 fixture\(s\) matched \(at least 3 must\)|no digest-checked compare result)/.test(g.reason), JSON.stringify(g));
  }
});
