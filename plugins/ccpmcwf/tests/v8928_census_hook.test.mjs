// ccpmcwf 8.9.28 (yaadgaar #163, ADR-1525): the plugin ships a PreToolUse hook on Bash (hooks/hooks.json,
// hooks/census_allow.py). It allows exactly the gate tool census command that the engine builds, run from this
// plugin's own install dir, so no version-pinned user allow rule is needed. Every other input gets no output and
// exit 0 (no decision). The allow test feeds the hook the census line taken from a real probe run over a plugin
// cache tree on disk, byte for byte (parity with progCmd and censusAgent).
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, cpSync, rmSync, realpathSync, readFileSync, writeFileSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { HERE, HAVE_PY, SOURCE, DIST, happy, runOne, spawnSync, SCRIPTS_SRC, ROLES_SRC, PROGRAMS, PREFLIGHT_PROBE, ARGS } from "./harness.mjs";

const PLUGIN = join(HERE, "..");
const HOOKS_SRC = join(PLUGIN, "hooks");
const HOOK_SRC = join(HOOKS_SRC, "census_allow.py");
const VERSION = /\nconst FLEET_VERSION = "([^"]+)";/.exec(SOURCE)[1];
const ALLOW = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "ccpmcwf census (exact command)" } };
const hookConst = (name) => {
  const m = new RegExp("\\n" + name + ' = "([^"]*)"\\n').exec(readFileSync(HOOK_SRC, "utf8"));
  assert.ok(m, "census_allow.py has no " + name);
  return m[1];
};
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// a plugin cache tree under a temp HOME: scripts, roles and hooks as shipped; a repo dir with a .git dir
function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ccpmcwf-hook-")));
  const root = join(home, ".claude", "plugins", "cache", "mkt", "ccpmcwf", VERSION);
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const [n] of PROGRAMS) cpSync(join(SCRIPTS_SRC, n + ".py"), join(root, "scripts", n + ".py"));
  cpSync(ROLES_SRC, join(root, "roles"), { recursive: true });
  cpSync(HOOKS_SRC, join(root, "hooks"), { recursive: true });
  const repo = join(home, "work", "my repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  return { home, root, repo, hook: join(root, "hooks", "census_allow.py") };
}

function hook(fx, input, env = {}) {
  const e = { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: fx.root };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete e[k];
  else e[k] = v;
  const r = spawnSync("python3", ["-I", env.HOOK || fx.hook], { input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", env: e });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const bash = (fx, command, over = {}) => Object.assign({ session_id: "s", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command, description: "census" }, cwd: fx.repo, permission_mode: "auto" }, over);
const expected = (fx, repo = fx.repo, image = hookConst("AUDIT_IMAGE")) => {
  const f = shq(fx.root + "/scripts/gate_tools.py");
  return "sha256sum -- " + f + " && python3 -I " + f + " " + shq(repo) + " " + shq(image);
};
function assertAllow(r, what) {
  assert.equal(r.status, 0, what + ": " + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ALLOW, what);
}
function assertNone(r, what) {
  assert.equal(r.status, 0, what + ": exit " + r.status + " " + r.stderr);
  assert.equal(r.stdout, "", what + ": printed " + JSON.stringify(r.stdout));
  assert.equal(r.stderr, "", what + ": stderr " + JSON.stringify(r.stderr));
}

// the census command of a real probe run whose preflight relay is the real probe over the fixture tree
async function engineCensus(fx, repo) {
  const p = spawnSync("bash", ["-c", await PREFLIGHT_PROBE()], { encoding: "utf8", env: Object.assign({}, process.env, { HOME: fx.home }) });
  assert.equal(p.status, 0, p.stderr);
  const s = happy();
  delete s.__dispatch;
  s.preflight = { scripts_probe: p.stdout.split("\n"), scripts_dir: join(fx.root, "scripts") };
  const out = await runOne(s, { mode: "probe", repo, date: ARGS.date, run_nonce: ARGS.run_nonce });
  assert.equal(out.result.status, "ok", out.result.reason);
  const c = out.calls.find((x) => x.label === "infra:gate-tools:preflight");
  assert.ok(c, out.labels.join(", "));
  // the command is a prompt line of its own
  const lines = c.prompt.split("\n").filter((l) => l.startsWith("sha256sum -- '"));
  assert.equal(lines.length, 1, c.prompt);
  return lines[0];
}

test("8.9.28 #163: hooks.json registers one PreToolUse Bash hook that runs census_allow.py from CLAUDE_PLUGIN_ROOT", () => {
  const j = JSON.parse(readFileSync(join(HOOKS_SRC, "hooks.json"), "utf8"));
  assert.deepEqual(Object.keys(j.hooks), ["PreToolUse"]);
  assert.equal(j.hooks.PreToolUse.length, 1);
  const m = j.hooks.PreToolUse[0];
  assert.equal(m.matcher, "Bash");
  assert.equal(m.hooks.length, 1);
  assert.equal(m.hooks[0].type, "command");
  assert.equal(m.hooks[0].command, 'python3 -I "${CLAUDE_PLUGIN_ROOT}/hooks/census_allow.py"');
  assert.ok(Number.isInteger(m.hooks[0].timeout) && m.hooks[0].timeout > 0 && m.hooks[0].timeout <= 30);
  assert.ok(!("hooks" in JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"))), "the default hooks/hooks.json is found without a plugin.json key");
});

test("8.9.28 #163: the hook's AUDIT_IMAGE and gate_tools pin equal the engine's, in src and dist", () => {
  const img = hookConst("AUDIT_IMAGE");
  const pin = hookConst("GATE_TOOLS_SHA256");
  assert.equal(img, /\nconst AUDIT_IMAGE = "([^"]*)";/.exec(SOURCE)[1]);
  assert.equal(img, /\nconst AUDIT_IMAGE ?= ?"([^"]*)";/.exec(DIST)[1]);
  assert.equal(pin, /\n {2}"gate_tools": "([0-9a-f]{64})",/.exec(SOURCE)[1]);
  assert.equal(pin, /\n\s*"gate_tools": "([0-9a-f]{64})",/.exec(DIST)[1]);
  assert.match(pin, /^[0-9a-f]{64}$/);
});

test("8.9.28 #163: the hook allows the census command a real probe emits, byte for byte", { skip: !HAVE_PY }, async () => {
  const fx = fixture();
  try {
    const cmd = await engineCensus(fx, fx.repo);
    assert.equal(cmd, expected(fx), "the engine's census command is the hook's expected shape");
    assertAllow(hook(fx, bash(fx, cmd)), "cwd is the repo");
    assertAllow(hook(fx, bash(fx, cmd, { cwd: join(fx.repo, "sub") }), { CLAUDE_PROJECT_DIR: "/nonexistent" }), "cwd under the repo (a session started in a subdir)");
    assertAllow(hook(fx, bash(fx, cmd, { cwd: "/" }), { CLAUDE_PROJECT_DIR: fx.repo }), "the project dir is the repo");
    mkdirSync(join(fx.repo, ".claude", "worktrees", "w"), { recursive: true });
    assertAllow(hook(fx, bash(fx, cmd, { cwd: join(fx.repo, ".claude", "worktrees", "w") })), "cwd is a worktree under the repo (build-engine.js preflight note)");
    // a repo with a quote: the engine quotes it; the hook refuses it (fail closed)
    const q = join(fx.home, "work", "it's");
    mkdirSync(join(q, ".git"), { recursive: true });
    const qc = await engineCensus(fx, q);
    assert.ok(qc.includes("'\\''"), qc);
    assertNone(hook(fx, bash(fx, qc, { cwd: q })), "a repo holding a quote");
  } finally {
    rmSync(fx.home, { recursive: true, force: true });
  }
});

test("8.9.28 #163: every other input gets no output and exit 0", { skip: !HAVE_PY }, () => {
  const fx = fixture();
  try {
    const good = expected(fx);
    assertAllow(hook(fx, bash(fx, good)), "control");
    const img = hookConst("AUDIT_IMAGE");
    const gt = fx.root + "/scripts/gate_tools.py";
    const other = join(fx.home, "other");
    mkdirSync(join(other, ".git"), { recursive: true });
    const link = join(fx.home, "work", "link");
    symlinkSync(fx.repo, link);
    const noGit = join(fx.home, "work", "nogit");
    mkdirSync(noGit, { recursive: true });
    const cases = [
      ["an extra space", good.replace(" && ", "  && ")],
      ["a leading space", " " + good],
      ["a trailing space", good + " "],
      ["a trailing newline", good + "\n"],
      ["; appended", good + "; id"],
      ["&& appended", good + " && id"],
      ["$() appended", good + " $(id)"],
      ["| appended", good + " | sh"],
      ["$() in the repo", expected(fx, fx.repo + "$(id)")],
      ["a relative repo", expected(fx, "work/my repo")],
      [".. in the repo", expected(fx, fx.repo + "/../my repo")],
      ["a trailing / on the repo", expected(fx, fx.repo + "/")],
      ["a symlinked repo", expected(fx, link)],
      ["a missing repo", expected(fx, fx.repo + "-gone")],
      ["a repo with no .git", expected(fx, noGit)],
      ["the repo /", expected(fx, "/")],
      ["a repo not over cwd or the project dir", expected(fx, other)],
      ["a different image", expected(fx, fx.repo, img.replace(/@sha256:.*$/, ":latest"))],
      ["a different script", good.split("gate_tools.py").join("path_check.py")],
      ["the script outside the plugin root", good.split(fx.root).join(fx.home)],
      ["no sha256sum part", "python3 -I " + shq(gt) + " " + shq(fx.repo) + " " + shq(img)],
      ["an unquoted script", "sha256sum -- " + gt + " && python3 -I " + gt + " " + shq(fx.repo) + " " + shq(img)],
      ["python3 without -I", good.replace("python3 -I ", "python3 ")],
      ["a shell variable", "D=" + shq(gt) + "; " + good],
    ];
    for (const [what, cmd] of cases) assertNone(hook(fx, bash(fx, cmd)), what);
    assertNone(hook(fx, bash(fx, good, { cwd: other })), "cwd elsewhere, no project dir");
    assertNone(hook(fx, bash(fx, expected(fx, noGit), { cwd: noGit })), "cwd is a repo with no .git");
    // a control char in the repo: the engine would quote it as is; the hook refuses it
    const ctl = join(fx.home, "work", "a\nb");
    mkdirSync(join(ctl, ".git"), { recursive: true });
    assertNone(hook(fx, bash(fx, expected(fx, ctl), { cwd: ctl })), "a newline in the repo");
    assertNone(hook(fx, bash(fx, good, { cwd: "relative" })), "a relative cwd");
    assertNone(hook(fx, bash(fx, good, { tool_input: { command: good, dangerouslyDisableSandbox: true } })), "dangerouslyDisableSandbox");
    assertNone(hook(fx, bash(fx, good, { tool_name: "Read" })), "a non-Bash tool");
    assertNone(hook(fx, bash(fx, good, { tool_input: null })), "no tool_input");
    assertNone(hook(fx, bash(fx, good, { tool_input: { command: [good] } })), "a non-string command");
    assertNone(hook(fx, "{not json"), "malformed JSON");
    assertNone(hook(fx, ""), "empty stdin");
    assertNone(hook(fx, "[]"), "a JSON array");
    assertNone(hook(fx, bash(fx, good), { CLAUDE_PLUGIN_ROOT: undefined }), "no CLAUDE_PLUGIN_ROOT");
    assertNone(hook(fx, bash(fx, good), { CLAUDE_PLUGIN_ROOT: other }), "a root mismatch");
    assertNone(hook(fx, bash(fx, good), { CLAUDE_PLUGIN_ROOT: "mkt/ccpmcwf" }), "a relative CLAUDE_PLUGIN_ROOT");
    // the hook file run from another dir than <root>/hooks: its own root is not CLAUDE_PLUGIN_ROOT
    const stray = join(fx.home, "census_allow.py");
    cpSync(fx.hook, stray);
    assertNone(hook(fx, bash(fx, good), { HOOK: stray }), "the hook outside <root>/hooks");
    const stray2 = join(fx.root, "x", "census_allow.py");
    mkdirSync(dirname(stray2));
    cpSync(fx.hook, stray2);
    assertNone(hook(fx, bash(fx, good), { HOOK: stray2 }), "the hook in <root>/x, not <root>/hooks");
    // a tampered gate_tools.py, then a symlinked one (same bytes), then a missing one
    const orig = readFileSync(gt);
    writeFileSync(gt, Buffer.concat([orig, Buffer.from("\n# x\n")]));
    assertNone(hook(fx, bash(fx, good)), "a tampered gate_tools.py");
    rmSync(gt);
    const real = join(fx.home, "gate_tools.py");
    writeFileSync(real, orig);
    symlinkSync(real, gt);
    assertNone(hook(fx, bash(fx, good)), "a symlinked gate_tools.py");
    rmSync(gt);
    assertNone(hook(fx, bash(fx, good)), "no gate_tools.py");
    writeFileSync(gt, orig);
    assertAllow(hook(fx, bash(fx, good)), "control after restore");
    // a symlinked scripts dir
    const sd = join(fx.root, "scripts");
    const moved = join(fx.home, "scripts-real");
    cpSync(sd, moved, { recursive: true });
    rmSync(sd, { recursive: true });
    symlinkSync(moved, sd);
    assertNone(hook(fx, bash(fx, good)), "a symlinked scripts dir");
    assert.ok(existsSync(gt));
  } finally {
    rmSync(fx.home, { recursive: true, force: true });
  }
});

test("8.9.28 #163: the hook is no shipped program; it imports only the stdlib and never denies or rewrites", () => {
  assert.ok(!/"census_allow"/.test(SOURCE), "not in PROGRAM_SHA256");
  const src = readFileSync(HOOK_SRC, "utf8");
  const imports = src.match(/^(?:import|from) .*$/gm);
  assert.deepEqual(imports, ["import hashlib", "import json", "import os", "import stat", "import sys"]);
  assert.ok(!/"deny"|"ask"|updatedInput|sys\.exit\(2\)/.test(src), "no deny, ask, updatedInput or exit 2");
  assert.equal(basename(dirname(HOOK_SRC)), "hooks");
});

// 8.9.29 (yaadgaar #165 items 1, 2): the review of PR #144 found widening mutants of the hook that no test killed, and an
// extra tool_input key that still got the allow. Each case below gives no decision on the shipped hook.
test("8.9.29 #165: tool_input keys outside {command, description, timeout} get no decision, except run_in_background and dangerouslyDisableSandbox set to false", { skip: !HAVE_PY }, () => {
  const fx = fixture();
  try {
    const good = expected(fx);
    const ti = (extra) => ({ tool_input: Object.assign({ command: good, description: "census" }, extra) });
    assertAllow(hook(fx, bash(fx, good, { tool_input: { command: good } })), "command alone");
    assertAllow(hook(fx, bash(fx, good, { tool_input: { command: good, description: "census", timeout: 600000 } })), "command, description, timeout");
    assertAllow(hook(fx, bash(fx, good, ti({ run_in_background: false }))), "run_in_background false");
    assertAllow(hook(fx, bash(fx, good, ti({ dangerouslyDisableSandbox: false }))), "dangerouslyDisableSandbox false");
    assertAllow(hook(fx, bash(fx, good, ti({ run_in_background: false, dangerouslyDisableSandbox: false, timeout: 600000 }))), "both false");
    const extra = [
      ["_simulatedSedEdit", { filePath: "/tmp/x", newContent: "y" }],
      ["run_in_background", true],
      ["run_in_background", 0],
      ["run_in_background", ""],
      ["run_in_background", null],
      ["dangerouslyDisableSandbox", null],
      ["dangerouslyDisableSandbox", 0],
      ["dangerouslyDisableSandbox", ""],
      ["dangerouslyDisableSandbox", true],
      ["x", false],
      ["x", null],
    ];
    for (const [k, v] of extra) assertNone(hook(fx, bash(fx, good, ti({ [k]: v }))), "an extra key " + k + "=" + JSON.stringify(v));
    assertNone(hook(fx, bash(fx, good, ti({ run_in_background: false, _simulatedSedEdit: { filePath: "/tmp/x", newContent: "y" } }))), "a false key plus _simulatedSedEdit");
  } finally {
    rmSync(fx.home, { recursive: true, force: true });
  }
});

test("8.9.29 #165: repos and cwds that the PR #144 review mutants widened get no decision", { skip: !HAVE_PY }, () => {
  const fx = fixture();
  try {
    const work = join(fx.home, "work");
    const mk = (p) => (mkdirSync(join(p, ".git"), { recursive: true }), p);
    assertAllow(hook(fx, bash(fx, expected(fx))), "control");
    // underprefix: a sibling dir whose name is a prefix of the cwd's dir name
    const sib = mk(join(work, "my rep"));
    assertNone(hook(fx, bash(fx, expected(fx, sib))), "repo 'work/my rep' from cwd 'work/my repo'");
    // canonraw: the cwd is <repo>/../sub, a real dir outside the repo; only its realpath counts
    mkdirSync(join(work, "sub"), { recursive: true });
    assertNone(hook(fx, bash(fx, expected(fx), { cwd: fx.repo + "/../sub" })), "cwd <repo>/../sub");
    assertNone(hook(fx, bash(fx, expected(fx), { cwd: "/" }), { CLAUDE_PROJECT_DIR: fx.repo + "/../sub" }), "project dir <repo>/../sub");
    // c1: a C1 control char (U+0085) in the repo
    const c1 = mk(join(work, "c\u0085d"));
    assertNone(hook(fx, bash(fx, expected(fx, c1), { cwd: c1 })), "a repo holding U+0085");
    // a backslash in the repo
    const bs = mk(join(work, "b\\s"));
    assertNone(hook(fx, bash(fx, expected(fx, bs), { cwd: bs })), "a repo holding a backslash");
    // quote+finaleq: a real dir whose name closes the quote and runs id; the command carries it raw (no quote escape)
    const inj = mk(join(fx.repo, "x' && id && 'y"));
    const f = shq(fx.root + "/scripts/gate_tools.py");
    const raw = "sha256sum -- " + f + " && python3 -I " + f + " '" + inj + "' " + shq(hookConst("AUDIT_IMAGE"));
    assertNone(hook(fx, bash(fx, raw, { cwd: inj })), "a raw quote-breaking repo dir, cwd in it");
    assertNone(hook(fx, bash(fx, raw)), "a raw quote-breaking repo dir, cwd its parent");
    assertNone(hook(fx, bash(fx, expected(fx, inj), { cwd: inj })), "the same dir, quoted as the engine does");
  } finally {
    rmSync(fx.home, { recursive: true, force: true });
  }
});

// 8.9.29 (yaadgaar #165 items 3, 4, 7, 9): the README states what is proven and what overrides the hook
test("8.9.29 #165: the README census hook text claims no untested path and names ask rules, the image pull and the PATH python3", () => {
  const readme = readFileSync(join(PLUGIN, "README.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(!/also in Workflow subagents \(tested live/.test(readme), "no Workflow subagent overclaim");
  assert.match(readme, /The installed-cache path inside a Workflow subagent is not proven yet\. A real `\/ccpmcwf:build-task probe` in auto mode must prove it/);
  assert.match(readme, /A settings deny rule, a settings ask rule or a deny from another hook overrides the hook allow\./);
  assert.ok(!/A settings deny rule still wins over it\./.test(readme));
  assert.match(readme, /no other key than `command`, `description` and `timeout`, except `run_in_background` and `dangerouslyDisableSandbox` with the value exactly `false`/);
  assert.match(readme, /Plugin users get the pinned-image pull \(about 10 GB\) with no prompt, in default mode too/);
  assert.match(readme, /Claude Code resolves the hook interpreter `python3` through `PATH` on every Bash call/);
});
