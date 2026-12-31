// Shared scenario-test harness for workflows/build-engine.js (fleet 4.0.0, S1 task 0).
//
// Moved verbatim from build_task_run.test.mjs: the compiled-script runner with
// stubbed globals, the agent stubs and their auto-fill rules, the happy-path
// script, and the helpers several test files share. Each stream's tests import
// from here; no test() lives in this file.

import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync, readdirSync, symlinkSync, mkdirSync, chmodSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync as rawSpawnSync } from "node:child_process";

// 3.1.0: every python3 program a test runs is bounded in time and output, on
// top of the program's own rlimits (a red run of an adversarial-input test
// must fail fast, never grow).
export const PY_SPAWN_LIMITS = { timeout: 300000, maxBuffer: 16 << 20, killSignal: "SIGKILL" };
export function spawnSync(cmd, args, opts) {
  return rawSpawnSync(cmd, args, cmd === "python3" ? Object.assign({}, PY_SPAWN_LIMITS, opts) : opts);
}
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { diffRecorder } from "./diff_record.mjs";

export const HERE = dirname(fileURLToPath(import.meta.url));
// 8.4.0 (#25): the agent types the engine may dispatch under
export const AGENT_TYPES = ["max:judge", "max:builder", "max:infra-writer", "max:yaadgaar-writer"];
// 8.4.0 (#25): the expected agent type of every agent label (first match wins; no catch-all);
// the agent stub refuses a call under any other type, so every scenario checks the mapping
export const WANT_AGENT = [
  [/^role:(scope-and-plan|fleet-test-writer|fleet-coder)(:|$)/, "max:builder"],
  [/^role:fleet-pr-opener(:|$)/, "max:infra-writer"],
  [/^role:(plan-audit|fleet-test-judge|fleet-code-judge|fleet-intent-judge|pr-review|gate-change-nonweakening-sweep|fleet-ci-classifier|fleet-held-out-runner|fleet-tool-probe)(:|$)/, "max:judge"],
  [/^infra:yaadgaar-writeback/, "max:yaadgaar-writer"],
  [/^infra:comments-post/, "max:infra-writer"],
  [/^infra:push-probe/, "max:judge"],
  [/^(preflight|intake|hasher:)/, "max:judge"],
  [
    /^infra:(role-read|path-check|branch-scan|verify-plan|read-state|policy|pr-view|pr-body|ci-logs|orch-scan|ci-watch|callers|check-scripts|precommit-ids|review-paths|remote-head|load-parked|fleet-branch|load-ref|tf-gate|hook-surface|ruleset-surface|surfaces|gates|suite|probe-compare|uv-warm|clippy-lines|gate-tools|fleet-scan|hash-diff|gh-identity|yaadgaar-read|comments-list|page)(:|$|-)/,
    "max:judge",
  ],
  [/^workspace$/, "max:infra-writer"],
  [
    /^infra:(build-|format-|stage-plan|commit-plan|plan-chunks|state-chunks|park-chunks|park-plan|unpark-plan|held-out|state:|freeze-ref|stop-save|commit:|push|pr-stats|pr-tests|pr-ready|pr-merge|pr-update|pr-fetch|ci-rerun|fleet-cleanup|review-cleanup|replan-|run-lock|db-up|db-down|purge-bytecode)/,
    "max:infra-writer",
  ],
];
export const wantAgent = (label) => (WANT_AGENT.find(([re]) => re.test(label)) || [null, null])[1];
// 9.0.18 (yaadgaar #257): the slim relay type and the labels it runs (SLIM_LABELS in the engine). A slim label runs
// as max:relay while slim relays are on, and on its WANT_AGENT type after a fallback or with args.slim_relays false.
// script.__slim = {label (string or RegExp), value}: a max:relay call of a matching label returns value (null, a
// string, an object; "throw" throws) instead of its stub; the fallback on the base type then gets the stub
export const RELAY_TYPE = "max:relay";
export const SLIM_LABELS = ["hasher:", "infra:path-check:", "infra:hash-diff:", "infra:read-state:", "infra:policy:", "infra:gate-tools:"];
export const slimLabel = (label) => SLIM_LABELS.some((p) => String(label).indexOf(p) === 0 || String(label) === p.slice(0, -1));
// 8.0.0 G8: the temp dirs sec_scan.py refuses as a mount source (the agent podman shim refuses them)
export const TEMP_ROOTS = ["/tmp", "/var/tmp", "/dev/shm"];
export const underTemp = (p) => TEMP_ROOTS.some((t) => [t, existsSync(t) ? realpathSync(t) : t].some((r) => p === r || p.startsWith(r + "/")));
// a temp XDG_CACHE_HOME outside the temp roots (under ~/.cache); the caller removes it
export function cacheHome() {
  mkdirSync(join(homedir(), ".cache"), { recursive: true });
  const d = realpathSync(mkdtempSync(join(homedir(), ".cache", "fleet-test-")));
  assert.ok(!underTemp(d), "the test cache dir is under a temp dir: " + d);
  return d;
}
// 6.3.1 (ledger 2129): SOURCE is the commented source (src/), which the
// text-matching and fault-injection tests read; DIST is the shipped workflow
// (scripts/build-workflow.mjs writes it), which the scenario runs execute.
export const SRC_PATH = join(HERE, "..", "src", "build-engine.js");
export const SCRIPT_PATH = SRC_PATH;
export const SOURCE = readFileSync(SRC_PATH, "utf8");
export const DIST_PATH = join(HERE, "..", "workflows", "build-engine.js");
// 8.9.40 (yaadgaar #113, ADR-1627): {dist name: text} of every dist of the build's DISTS
// table (N = 1: the engine); DIST stays the entry workflow's text
const BUILD = await import(join(HERE, "..", "scripts", "build-workflow.mjs"));
export const DISTS = Object.fromEntries(BUILD.DISTS.map((d) => [d.name, readFileSync(BUILD.distPath(d), "utf8")]));
export const DIST = DISTS[BUILD.DISTS[0].name];

export const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// src: a fault-injected copy of the source (tests only); default the shipped dist
// (8.9.40: the dist named `dist`, default the engine)
export function compile(src, dist = "engine") {
  if (!src && !Object.hasOwn(DISTS, dist)) throw new Error("no dist named " + JSON.stringify(dist));
  const body = (src || DISTS[dist]).replace(/^export const meta/m, "const meta");
  return new AsyncFunction(
    "agent",
    "parallel",
    "pipeline",
    "phase",
    "log",
    "args",
    "budget",
    "workflow",
    "Date",
    "Math",
    body,
  );
}

export const ThrowingDate = function () {
  throw new Error("Date is unavailable in workflow scripts");
};
ThrowingDate.now = () => {
  throw new Error("Date.now is unavailable in workflow scripts");
};
export const SafeMath = Object.create(Math);
SafeMath.random = () => {
  throw new Error("Math.random is unavailable in workflow scripts");
};

// Extract the JSON inputs a role-runner or infra prompt carries. 5.0.0 (R1):
// a role prompt starts with the role file's text, which may itself hold a
// line starting "Inputs: " (documentation); the workflow's line is the last
// one that parses as JSON.
export function inputsOf(prompt) {
  const all = [...String(prompt).matchAll(/^Inputs: (.*)$/gm)];
  assert.ok(all.length, "prompt has an Inputs: line:\n" + prompt);
  for (let i = all.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(all[i][1]);
    } catch (e) {
      if (i === 0) throw e;
    }
  }
}

// The thirteen fleet roles (5.0.0, R1; their prompts ship as plugins/max/roles/<role>.md; 8.0.0 G4: + the held-out runner; 9.0.20: + the real-tool probe).
export const ROLE_NAMES = [
  "scope-and-plan",
  "plan-audit",
  "fleet-test-writer",
  "fleet-test-judge",
  "fleet-coder",
  "fleet-code-judge",
  "fleet-pr-opener",
  "fleet-intent-judge",
  "pr-review",
  "gate-change-nonweakening-sweep",
  "fleet-ci-classifier",
  "fleet-held-out-runner",
  // 9.0.20 (yaadgaar #252)
  "fleet-tool-probe",
];
export const ROLES_SRC = join(HERE, "..", "roles");
// the shipped role file text, by role
export const ROLE_TEXT = Object.fromEntries(ROLE_NAMES.map((r) => [r, readFileSync(join(ROLES_SRC, r + ".md"), "utf8")]));
// The role texts a scenario runs with (5.0.0): the shipped files, with
// script.__dispatch[role] in place of the first DISPATCH line (null: no
// DISPATCH line) and script.__roleText[role] in place of the whole text. A
// scenario that changes a text runs on a copy of the workflow whose
// ROLE_SHA256 and ROLE_DISPATCH pin the changed texts (the files stay the
// source of truth). Role stubs return the role_file the scenario's file hashes to.
export function scenarioRoles(script) {
  const out = {};
  for (const r of ROLE_NAMES) {
    let t = ROLE_TEXT[r];
    const d = script && script.__dispatch;
    if (d && Object.prototype.hasOwnProperty.call(d, r)) t = d[r] === null ? t.replace(/^DISPATCH:.*\n/m, "") : t.replace(/^DISPATCH:.*$/m, () => d[r]);
    const rt = script && script.__roleText;
    if (rt && Object.prototype.hasOwnProperty.call(rt, r)) t = rt[r];
    out[r] = t;
  }
  return out;
}

// Keys each role must return on status ok (the frozen fleet-v4 contract).
// The harness fills missing ones with neutral defaults for terse override
// stubs; a stub with __raw: true is returned as written (drift tests).
export const REQUIRED_DEFAULTS = {
  "scope-and-plan": { plan_path: "docs/plans/x.md", criteria: [], est_diff_lines: 80, new_behaviour: true, allowed_additions: { files: [], symbols: [], deps: [], settings: [] }, held_out_examples: [{ criterion_id: "AC1", given: "g", when: "held(1)", then: "h1" }], tldr: "adds a thing", plan_diff: ["new plan"], repo_obligations: [], test_cmd: { command: "pytest <paths>", paths_placeholder: "<paths>", env: {}, tools: [] }, changed_symbols: [], change_kind: "feature" },
  "plan-audit": { verdict: "approve", routed_findings: [] },
  "fleet-test-writer": { criterion_id: "AC1", tests: [], files: [] },
  "fleet-test-judge": { verdict: "approve", routed_findings: [], checked: [] },
  "fleet-coder": { changed_paths: [], suite_result: { command: "pytest", exit_code: 0 }, added_symbols: [], frozen_tests_red_at_start: true, obligations_done: [] },
  "fleet-code-judge": { verdict: "approve", routed_findings: [], suite_result: { command: "pytest", exit_code: 0 }, hash_check: { match: true, mismatched: [] }, gates_not_run: [], obligations_check: [], advisories: [] },
  "fleet-pr-opener": { pr_url: null, pr_number: null, created: true, template_used: null, gates_not_run_stated: true },
  "fleet-intent-judge": { verdict: "approve", deviations: [], coverage: { covered: true, missing: [] }, classification: { change_kind: "approve", new_behaviour: "approve", quote: "the task text" } },
  "pr-review": { verdict: "approve", findings: [], touches_gate: false, checked: [] },
  "gate-change-nonweakening-sweep": { verdict: "non_weakening", units: [], findings: [] },
  "fleet-ci-classifier": { checks: [] },
  "fleet-held-out-runner": { store: "missing", store_digest: null, results: null },
  "fleet-tool-probe": { tool_check: null, fixtures: [] },
};

// The skill passes a fresh run_nonce on every invocation; scenario args that
// do not name one get the default (null means "no nonce" in a test).
export const NONCE = "n1-0000001";

// 5.0.0 (R2): a preflight stub with no ledger_tools reports every ledger read
// tool (a session with yadgar and yaadgaar); v5_adapters scripts the others.
// 7.0.0 (yaadgaar #699): the yadgar ledger is retired; the census names the yaadgaar read tool only
export const LEDGER_TOOLS_ALL = ["mcp__yaadgaar__read_task"];
export function withNonce(args) {
  if (!args || typeof args !== "object" || !args.mode || "run_nonce" in args) return args;
  return Object.assign({}, args, { run_nonce: NONCE });
}

// 3.0.0 (ledger 1952): the relayed infra programs print a digest over these
// keys. Stubs that give none get the program's digest (a key absent counts as
// null, as in the script); branch-scan stubs written with message text are
// turned into the program's metadata entries first.
// 5.0.2 (ledger 2007): the keys every digest check reads, from the workflow's
// own PROGRAM_KEYS table: a harness copy drifted along with the script, which
// is how a prompt that named fewer keys than its digest stayed green.
export const PROGRAM_KEYS = (() => {
  const i = SOURCE.indexOf("\nconst PROGRAM_KEYS = {");
  if (i < 0) throw new Error("no PROGRAM_KEYS table in the workflow");
  return new Function("return " + SOURCE.slice(SOURCE.indexOf("{", i), SOURCE.indexOf("\n};\n", i) + 2))();
})();
export const K = (id) => {
  if (!PROGRAM_KEYS[id]) throw new Error("no PROGRAM_KEYS entry " + id);
  return PROGRAM_KEYS[id];
};
export const RELAY_KEYS = [
  [/^infra:fleet-scan:/, K("fleet_scan")],
  [/^infra:read-state$/, K("read_state")],
  [/^infra:review-paths:/, K("review_paths")],
  [/^infra:check-scripts/, K("script_check")],
  [/^infra:branch-scan$/, K("branch_scan")],
  [/^infra:format-(tests|code):/, K("format_files")],
  // 3.1.0 (ledger 1959)
  [/^infra:verify-plan$/, K("verify_since")],
  // 3.1.0 (ledger 1935c)
  // 7.4.0 (#9): push.py
  [/^infra:push(:p\d+)?$/, K("push:push")],
  [/^infra:hook-surface:/, K("hook_surface")],
];
// 3.1.0: the IaC push gate program's output, with its digest
// 5.0.2 (ledger 2004): the park program's output for a park-plan prompt
// (`over` replaces keys of the park object: {clean: false, dirty: [...]})
// 8.5.6 (#108 step 3): and the findings write (parked.py write) of the prompt's chunks; PARK_WRITES keeps each run's findings JSON
export const PARK_WRITES = new Map();
export function parkOut(prompt, over) {
  const i = inputsOf(prompt);
  const park = Object.assign({ target: i.scratch + "/parked/" + i.run + "/" + i.plan_path, clean: true, dirty: [], args: [i.worktree, i.plan_path, i.scratch, i.run] }, over);
  const out = { status: "ok", reason: "parked", park };
  if (/parked\.py' 'write'/.test(prompt)) {
    let text = chunkedContentOf(prompt);
    if (text === null) {
      const files = CHUNK_STORE.get(i.scratch + "/chunks/park-chunks-" + i.run) || {};
      text = Buffer.from(Object.keys(files).sort((a, b) => a - b).map((k) => files[k]).join(""), "base64").toString("utf8");
    }
    PARK_WRITES.set(i.run, text);
    out.findings_write = { written: i.scratch + "/parked/" + i.run + "/findings.json", sha256: sha256(text), args: [i.scratch, i.run] };
  }
  return out;
}
export function tfGateRelay(over) {
  const r = Object.assign({ status: "ok", reason: "scanned", touched: false, iac_files: [], problems: [], hints: [], args: ["/r/.claude/worktrees/fleet-y42-add-thing/main", "master", "0".repeat(40), "git@github.com:o/r.git"] }, over);
  r.digest = sha256(canon({ touched: r.touched, iac_files: r.iac_files, problems: r.problems, hints: r.hints, args: r.args }));
  return r;
}
// 3.1.1: a PATH re-check relay (the PATH check program's output plus status)
export function pathRecheckOut(tools, args) {
  const pc = {
    tools: Object.assign(Object.fromEntries(["terra" + "form", "to" + "fu", "t" + "fp", "terra" + "grunt", "dig" + "ger", "atlan" + "tis"].map((t) => [t, null])), tools || {}),
    args,
    path_problems: [],
    // 4.0.0: the shipped program's self-hash, inside the digest
    program: programOf("path_check"),
  };
  pc.digest = sha256(canon(pc));
  // the sha256sum line before it (outside the digest)
  pc.file_sha256 = programSha("path_check");
  return Object.assign({ status: "ok", reason: "checked" }, pc);
}
// 8.0.0 (#62 B1): the path_check slot of a build-dir reset (the program's output, no status)
export function pathSlotOut(tools, args) {
  const r = pathRecheckOut(tools, args);
  delete r.status;
  delete r.reason;
  return r;
}
// 3.1.1: the origin URL program's output
export function remoteUrlOut(url, repo) {
  const o = { url: url === undefined ? null : url, args: [repo] };
  o.digest = sha256(canon(o));
  return o;
}
// 5.0.9 (ledger 2032): session_project.py's output (fillPrograms adds program and digest)
export function sessionProjectOut(project) {
  return { project, source: project ? "origin" : null, cwd: "/home/u/git/docs", args: [] };
}
// 8.10.2 (yaadgaar #187): workflow_shadow.py's output with no shadowing file (fillPrograms adds program and digest)
// (the user dir, then each <dir>/.claude/workflows from cwd up to /; cwd: the session_project cwd it ran beside)
export function workflowShadowOut(shadows = [], undecided = [], cwd = "/home/u/git/docs") {
  const candidates = ["/home/u/.claude/workflows"];
  for (let d = cwd; ; d = d.slice(0, d.lastIndexOf("/")) || "/") {
    const w = (d === "/" ? "" : d) + "/.claude/workflows";
    if (!candidates.includes(w)) candidates.push(w);
    if (d === "/") break;
  }
  return { shadows, undecided, dirs: ["/home/u/.claude/workflows"], candidates, cwd, args: [] };
}
// 8.0.0 (G1): gate_tools.py's output with every tool absent (fillPrograms adds program and digest)
export const AUDIT_IMAGE = /\nconst AUDIT_IMAGE = "([^"]*)";/.exec(SOURCE)[1];
export function gateToolsOut(repo) {
  const row = (m) => ({ coverage: "unsupported", mutation: m, security: "unsupported" });
  return {
    languages: ["other"],
    // 8.0.0 (G7): mutation is builtin for python only; no container runtime on the harness host
    matrix: { python: row("builtin"), node: row("unsupported"), go: row("unsupported"), rust: row("unsupported"), other: row("unsupported") },
    container: { runtime: null, image: AUDIT_IMAGE, present: false, reason: "no container runtime (podman or docker)" },
    args: [repo, AUDIT_IMAGE],
  };
}
// 5.0.8 (ledger 2030): gh_identity.py's output for its args. over: {<slug>:
// tried list} (default: gh with push, so gh-personal is never tried)
export const GH_DEFAULT_TRIED = [{ cmd: "gh", installed: true, push: true }];
export function ghPickOf(tried) {
  const t = tried.find((x) => x.push === true) || tried.find((x) => x.push === false);
  return { gh_cmd: t ? t.cmd : null, push: !!t && t.push === true };
}
export function ghIdOut(args, origin, over) {
  const slugs = [];
  for (const x of (args[0] !== "-" && origin ? [origin] : []).concat(args.slice(1))) if (slugs.indexOf(x) < 0) slugs.push(x);
  const repos = {};
  for (const x of slugs) {
    const tried = JSON.parse(JSON.stringify((over && over[x]) || GH_DEFAULT_TRIED));
    repos[x] = Object.assign(ghPickOf(tried), { tried });
  }
  const o = { origin: args[0] !== "-" ? origin || null : null, repos, args };
  o.digest = sha256(canon(o));
  return o;
}
export function relayDigestOf(r, keys) {
  const o = {};
  // 4.0.0 (1993): the programs' digest covers their self-hash
  if (r && r.program !== undefined) o.program = r.program;
  for (const k of keys) o[k] = r[k] === undefined ? null : r[k];
  return sha256(canon(o));
}
// One plan-ref entry as the branch-scan program prints it: no content; the
// program's own task_id, plan_path and ref_ok.
export function scanEntry(e) {
  if (!e || typeof e !== "object" || !("content" in e)) return e;
  const out = Object.assign({}, e);
  delete out.content;
  let r = null;
  try {
    r = typeof e.content === "string" ? JSON.parse(e.content) : null;
  } catch (err) {
    r = null;
  }
  const obj = r && typeof r === "object" && !Array.isArray(r) ? r : null;
  out.task_id = obj && typeof obj.task_id === "string" ? obj.task_id : null;
  out.plan_path = obj && typeof obj.plan_path === "string" ? obj.plan_path : null;
  let ok = !!obj && typeof e.content === "string" && sha256(e.content) === e.sha256 && typeof obj.seal === "string";
  if (ok) {
    const o = Object.assign({}, obj);
    delete o.seal;
    ok = obj.seal === sha256(canon(o)) && obj.branch === "fleet/" + obj.task_id + "-" + obj.slug;
  }
  out.ref_ok = ok;
  // the program hashes the bytes it read: a stub's mismatched sha256 is a broken ref
  return out;
}
// 3.1.0 review: the programs echo their arguments; a stub that gives none
// echoes what the prompt passed (the push stub: a temp file and its exit code).
export function fillArgs(label, r, prompt) {
  if (!r || typeof r !== "object" || r.status !== "ok" || "args" in r || "digest" in r) return r;
  if (/^infra:verify-plan$/.test(label)) {
    const i = inputsOf(prompt);
    r.args = [i.main_worktree, i.plan_base, i.plan_path];
  } else if (/^infra:hook-surface:/.test(label)) r.args = [inputsOf(prompt).worktree, inputsOf(prompt).rev, JSON.stringify(inputsOf(prompt).targets)];
  // 7.4.0 (#9): push.py echoes the args the prompt passed it
  else if (/^infra:push(:p\d+)?$/.test(label) || /^infra:push-probe$/.test(label)) r.args = pushArgsOf(prompt);
  else if (/^infra:precommit-ids/.test(label)) r.args = [inputsOf(prompt).main_worktree, inputsOf(prompt).plan_commit];
  // 8.9.14 (yaadgaar #119): an inline callers relay echoes its args (the runtime-doc list last)
  else if (/^infra:callers(?!.*:(file|read)(:|$))/.test(label) && "occurrences" in r) {
    const i = inputsOf(prompt);
    r.args = [i.worktree, i.plan_path, JSON.stringify(i.symbols), String(i.cap), JSON.stringify(i.runtime_docs)];
  }
  return r;
}
export function withRelayDigest(label, r) {
  if (!r || typeof r !== "object" || r.status !== "ok" || "digest" in r) return r;
  const hit = RELAY_KEYS.find(([re]) => re.test(label));
  if (!hit) return r;
  if (/^infra:branch-scan$/.test(label) && Array.isArray(r.refs)) r.refs = r.refs.map(scanEntry);
  r.digest = relayDigestOf(r, hit[1]);
  return r;
}

// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 1 and 4.2): Claude Code's
// workflow(name, args) for a child workflow, as the 2.1.330 spike found it. A string
// name is a plugin-qualified workflow name; args and the return value cross as deep
// (JSON) clones; a child throw reaches the parent as a new Error with the name and
// the message only; workflow() inside a child rejects with NESTING_TEXT; at top level
// a {scriptPath} call rejects with another text (the harness loads no script path).
// Each value that crosses must be a JSON fixed point, or the run fails (ADR-0645: a
// field the clone loses must not make a gate pass): makeWorkflow records the fault in
// `faults` and throws, and runOne rethrows it after the run even when the script caught it.
export const NESTING_TEXT = "workflow() cannot be called from within a child workflow \u2014 nesting is limited to one level. Inline the inner script or call its agents directly.";
export function isJsonFixed(x) {
  if (x === undefined) return true;
  try {
    // 8.10.2 (#113 PR4): strict by name, not only through the node:assert/strict import (-0, a prototype, a boxed value)
    assert.deepStrictEqual(x, JSON.parse(JSON.stringify(x)));
    return true;
  } catch {
    return false;
  }
}
const jsonClone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
// the meta name of a dist or view text
function metaName(text, dist) {
  const m = /^ {2}name: "([^"]+)",$/m.exec(BUILD.splitMeta(text).meta);
  if (!m) throw new Error("dist " + dist + " has no meta name");
  return m[1];
}
// 8.10.11 (#192): the titles of a dist's meta.phases (null: its meta has no phases). 8.10.20 (#193): each dist has
// its own list (the parent's names one Build phase for the child). A row that is not { title, detail } literals throws
export function metaPhases(text) {
  if (!/^export const meta = \{\n/.test(text)) return null;
  const ph = /\n {2}phases: \[\n([\s\S]*?)\n {2}\],\n/.exec(BUILD.splitMeta(text).meta);
  if (!ph) return null;
  return ph[1].split("\n").map((l) => {
    const m = /^ {4}\{ title: "([^"\\]+)", detail: "[^"\\]*" \},$/.exec(l);
    if (!m) throw new Error("a meta.phases row that is not { title, detail } literals: " + l);
    return m[1];
  });
}
// 8.10.0: a source text with region markers (the real source), and the ROLE_DISPATCH table
const SPLIT_RE = /^\/\/ (ONLY|META)_[A-Z0-9]+_BEGIN$/m;
const DISPATCH_RE = /^\/\/ ROLE_DISPATCH_BEGIN$/m;
const ROLE_TABLE_RE = /^\/\/ ROLE_SHA256_BEGIN$/m;
// 8.10.0 (#113): script s with f applied to the text of every dist: the engine's as s.__source, each child's in
// s.__children (a fault a test injects into a dist reaches the file that holds the code)
export function onDists(s, f) {
  s.__source = f(DIST);
  s.__children = Object.fromEntries(Object.entries(childDists()).map(([k, t]) => [k, f(t)]));
  return s;
}
// {"max:<meta.name>": dist text} of every dist but the entry one (8.10.0: build-run)
export function childDists() {
  const out = {};
  for (const d of BUILD.DISTS.slice(1)) out["max:" + metaName(DISTS[d.name], d.name)] = DISTS[d.name];
  return out;
}
// children: {name: script text}; runChild(name, text, clonedArgs) runs one child and returns its value
export function makeWorkflow({ children, runChild, faults = [] }) {
  const fault = (msg) => {
    faults.push(msg);
    throw new Error(msg);
  };
  return async (ref, a) => {
    if (typeof ref === "string") {
      if (!Object.hasOwn(children, ref)) throw new Error("workflow('" + ref + "'): no workflow with that name. Available: " + (Object.keys(children).join(", ") || "(none)"));
    } else if (ref && typeof ref === "object" && typeof ref.scriptPath === "string") {
      throw new Error("workflow({scriptPath: '" + ref.scriptPath + "'}): the test harness loads no script path");
    } else throw new TypeError("workflow() expects a workflow name (string) or {scriptPath: string}");
    if (!isJsonFixed(a)) fault("8.9.40 #113: the args into " + ref + " are not a JSON fixed point (a clone would change them): " + String(JSON.stringify(a)).slice(0, 300));
    let r;
    try {
      r = await runChild(ref, children[ref], jsonClone(a));
    } catch (e) {
      const err = new Error(e instanceof Error ? e.message : "");
      err.name = e instanceof Error ? e.name : "Error";
      throw err;
    }
    if (!isJsonFixed(r)) fault("8.9.40 #113: the return of " + ref + " is not a JSON fixed point (a clone would change it): " + String(JSON.stringify(r)).slice(0, 300));
    return jsonClone(r);
  };
}

// diff-recorder hook (yaadgaar #126 car 2): the differential recorder (diff_record.mjs). Only with MAX_DIFF_RECORD set does
// runOne record each run, a crashed or faulted run too; unset, runOne is runOneCore.
const DIFF = process.env.MAX_DIFF_RECORD ? await diffRecorder(process.env.MAX_DIFF_RECORD) : null;
export async function runOne(script, args0) {
  if (!DIFF) return runOneCore(script, args0, null);
  const sink = {};
  let out;
  try {
    out = await runOneCore(script, args0, sink);
  } catch (e) {
    DIFF.record(args0, sink, { error: e });
    throw e;
  }
  DIFF.record(args0, sink, { result: out.result });
  return out;
}

async function runOneCore(script, args0, sink) {
  const args = withNonce(args0);
  // 6.3.4 (2176): each run starts with no chunk files written
  CHUNK_STORE.clear();
  PARKED_STORE.clear();
  const calls = [];
  const unscripted = [];
  const logs = [];
  // 8.10.0 (#113): the log as the runtime shows it (a child line has the `[<name>] ` prefix); logs holds each
  // line as the engine wrote it, in the same order, so a test reads the same text from either file
  const rawLogs = [];
  // 8.9.25 (#143): the phase() titles, in call order
  const phases = [];
  // 8.10.20 (#193): the same titles split by file: the parent's, and each child's as { name, t }; inChild.name is the
  // child workflow that is running (the parent awaits it, so no parent agent runs beside it), else null
  const parentPhases = [];
  const childPhases = [];
  const inChild = { name: null };
  if (sink) Object.assign(sink, { calls, logs, phases, childPhases, unscripted });
  const counters = {};
  // before the freeze, the worktree holds what the first freeze will hash
  const f1 = script["hasher:freeze:f1"];
  let lastHashes = f1 && typeof f1 === "object" && !Array.isArray(f1) && f1.hashes ? f1.hashes : null;
  const fleetRefs = {};
  const rawResults = new WeakSet();
  // 4.0.0 (1993): every prompt runs shipped programs by path; none pastes one
  const agent = async (prompt, opts = {}) => {
    const label = opts.label;
    // 8.4.0 (#25): every agent runs under a max agent type (agents/*.md, each with omitClaudeMd)
    if (opts.agentType === RELAY_TYPE) {
      if (!slimLabel(label) || wantAgent(label) !== "max:judge") throw new Error("#257: agent " + label + " runs as " + RELAY_TYPE + " but is no slim relay");
      const sl = script.__slim;
      if (sl && (sl.label instanceof RegExp ? sl.label.test(label) : sl.label === label)) {
        calls.push({ label, prompt, opts, child: inChild.name });
        if (sl.value === "throw") throw new Error("slim relay " + label + ": no StructuredOutput");
        return sl.value && typeof sl.value === "object" ? JSON.parse(JSON.stringify(sl.value)) : sl.value;
      }
    } else {
      if (!AGENT_TYPES.includes(opts.agentType)) throw new Error("8.4.0 #25: agent " + label + " has no max agent type: " + JSON.stringify(opts.agentType));
      if (opts.agentType !== wantAgent(label)) throw new Error("8.4.0 #25: agent " + label + " runs as " + opts.agentType + ", not its WANT_AGENT type " + wantAgent(label));
    }
    if (typeof prompt === "string" && (prompt.includes("python3 -I -c") || prompt.includes("<<'FLEET_") || prompt.includes("python3 -I - ")))
      throw new Error("AC-1993-1: prompt " + label + " pastes a program");
    // 5.0.7 (ledger 2020): an unscripted digest retry replays its step's script
    // (a broken relay stays broken: two mismatches stop as before);
    // 6.2.2 (2104): so does the preflight relay retry
    // (preflight:relay-retry; script.__mutate sees the real label)
    const base = label === "preflight:relay-retry" ? "preflight" : label.replace(/:(digest|args)-retry$/, "");
    const inner = base !== label && !(label in script) ? Object.assign({}, opts, { label: base, realLabel: label }) : opts;
    let r = await agentInner(prompt, inner);
    // 5.0.9 (ledger 2032): the session's yaadgaar project: script.__session_project, else args.project
    if (base === "preflight" && r && typeof r === "object" && !rawResults.has(r) && !("session_project" in r))
      r.session_project = sessionProjectOut("__session_project" in script ? script.__session_project : argsProject(args));
    // 8.10.2 (yaadgaar #187): no user or project workflow shadows max:*, unless script.__workflow_shadow says otherwise
    if (base === "preflight" && r && typeof r === "object" && !rawResults.has(r) && !("workflow_shadow" in r))
      r.workflow_shadow =
        "__workflow_shadow" in script
          ? script.__workflow_shadow
          : workflowShadowOut([], [], r.session_project && typeof r.session_project === "object" && typeof r.session_project.cwd === "string" ? r.session_project.cwd : undefined);
    // 8.0.0 (G7): a gates stub with no security_scan slot relays the default (no runtime: partial)
    if (/^infra:gates:/.test(base) && r && typeof r === "object" && !rawResults.has(r) && r.status === "ok" && !("security_scan" in r)) r.security_scan = secOut(prompt);
    if (r && typeof r === "object" && !rawResults.has(r)) r = fillPrograms(base, r, prompt);
    const mut = script.__mutate;
    if (mut && r && typeof r === "object" && (mut.label instanceof RegExp ? mut.label.test(base) : mut.label === base)) r = mut.fn(r, prompt, label);
    // 7.3.0 (#42): a load-parked stub in the 7.2.0 shape becomes the meta relay (after any mutation)
    if (base === "infra:load-parked" && r && r.parked && Array.isArray(r.parked.draft_chunks)) r = parkedMeta(r);
    // 9.0.11 (#118, the ADR-0645 sweep): MAX_PAGE_ALL=1 relays every non-empty path list as page 0 (after any mutation)
    if (PAGE_ALL && r && typeof r === "object" && !rawResults.has(r)) r = pageAll(base, r, prompt);
    return r;
  };
  // 8.0.0 (#62 B2): an unscripted surfaces step relays, in each program's slot, what that program's own
  // step stub (infra:hook-surface:<tail>, infra:ruleset-surface:<tail>, infra:pr-convention:<tail>,
  // infra:changed-defs:<tail>) or its default returns: a failed part fails the step; a part with no
  // digest (a non-zero exit) leaves its slot null. __mutate sees each part under its own step label.
  const surfacesOf = async (prompt, opts) => {
    const tail = opts.label.slice("infra:surfaces:".length);
    const out = { status: "ok", reason: "read" };
    for (const [slot, pre] of SURFACE_PARTS) {
      if (!prompt.includes("/" + slot + ".py'")) continue;
      const sub = pre + tail;
      let x = await agentInner(prompt, Object.assign({}, opts, { label: sub, __sub: true }));
      if (x && typeof x === "object" && !rawResults.has(x) && x.status === "ok") fillSlot(x, slot, K(slot), sub, prompt);
      // a mutation of the surfaces step itself applies to the whole result, once (in agent)
      const mut = script.__mutate;
      const hits = (l) => (mut.label instanceof RegExp ? mut.label.test(l) : mut.label === l);
      if (mut && x && typeof x === "object" && hits(sub) && !hits(opts.label)) x = mut.fn(x, prompt, opts.realLabel ? sub + opts.realLabel.slice(opts.label.length) : sub);
      if (x == null) return null;
      const rest = Object.assign({}, x);
      delete rest.status;
      delete rest.reason;
      out[slot] = x.status === "ok" || "digest" in rest ? rest : null;
      if (x.status !== "ok") {
        out.status = x.status;
        out.reason = x.reason;
      }
    }
    return out;
  };
  const agentInner = async (prompt, opts = {}) => {
    const label = opts.label;
    if (!opts.__sub) calls.push({ label: opts.realLabel || label, prompt, opts, child: inChild.name });
    {
      const rb = /^(.*?)(:audit-fix(?:-[0-9]+)?)$/.exec(label);
      if (/^infra:surfaces:/.test(label) && !(label in script) && !(rb && !script.__noRoundFallback && rb[1] in script)) return surfacesOf(prompt, opts);
    }
    // 3.1.0: preflight returns the PATH check program's output (no IaC tool on PATH)
    if (label === "preflight" && script.preflight && typeof script.preflight === "object" && !("path_check" in script.preflight) && !script.preflight.__raw_path_check) {
      const pc = { tools: { ["terra" + "form"]: null, ["to" + "fu"]: null, ["t" + "fp"]: null, ["terra" + "grunt"]: null, ["dig" + "ger"]: null, ["atlan" + "tis"]: null }, args: [inputsOf(prompt).repo], path_problems: [] };
      pc.digest = sha256(canon(pc));
      return Object.assign({ ledger_tools: LEDGER_TOOLS_ALL.slice() }, JSON.parse(JSON.stringify(script.preflight)), { path_check: pc });
    }
    // 5.0.0 (review of d8df90b): an unscripted probe role-read reads the scenario's file
    if (!(label in script) && /^infra:role-read:/.test(label)) {
      const role = inputsOf(prompt).role;
      const r = { status: "ok", reason: "read", role_file: { name: role, sha256: roleTable[role] } };
      // PR #48 ruling 3: and the role's shared file
      if (SHARED_FOR_ROLE[role]) r.shared_file = { name: SHARED_FOR_ROLE[role], sha256: SHARED_PIN[SHARED_FOR_ROLE[role]] };
      return r;
    }
    // 8.9.11 (#125): an unscripted census retry relays the default census of its repo
    if (!(label in script) && /^infra:gate-tools:/.test(label)) return { status: "ok", reason: "ran", gate_tools: gateToolsOut(inputsOf(prompt).repo) };
    // 9.0.11 (#118): an unscripted page read reads the scenario's pages file (PAGE_STORE), as hasher.py page mode does
    if (!(label in script) && /^infra:page:/.test(label)) return pageOut(prompt);
    // 8.0.0 (G3): an unscripted held-out write stores every example it was sent
    if (!(label in script) && /^infra:held-out:write/.test(label)) return heldOutOut(prompt);
    // 8.0.0 (G4): an unscripted held-out runner finds no store file on this machine (not_run)
    if (!(label in script) && /^role:fleet-held-out-runner:r\d+$/.test(label)) script[label] = { status: "ok", reason: "no store", store: "missing", store_digest: null, results: null };
    // 8.0.0 (G2): an unscripted gate step finds no coverage tool (not_run)
    // 8.0.0 (G5): and runs no mutant (tool absent: not_run)
    if (!(label in script) && /^infra:gates:/.test(label)) return { status: "ok", reason: "ran", coverage: coverOut(prompt), mutation: mutOut(prompt), security_scan: secOut(prompt) };
    // 9.0.16 (#256): an unscripted suite relay relays null (the program erred: no record, the judge runs the suite)
    if (!(label in script) && /^infra:suite:/.test(label)) return { status: "ok", reason: "ran", suite: null };
    // 9.0.28 (yaadgaar #263): an unscripted compare relay relays null (the program erred: tool_compare not_run)
    if (!(label in script) && /^infra:probe-compare:/.test(label)) return { status: "ok", reason: "ran", compare: null };
    // 9.0.26 (#260): an unscripted dep dir baseline relays null (an empty baseline: no dir is mounted)
    if (!(label in script) && /^infra:suite-base$/.test(label)) return { status: "ok", reason: "ran", base: null };
    // 8.9.22 (#150): an unscripted narrow-edit check finds every change on a cited line
    if (!(label in script) && /^infra:clippy-lines:/.test(label)) return { status: "ok", reason: "checked", lines: clippyOut(prompt, { status: "ran", reason: "" }) };
    // 8.9.38 (#181): an unscripted dirty-tree check of a frozen resume finds no augmentation file
    if (!(label in script) && label === "hasher:resume-left") script[label] = { status: "ok", fingerprint: { head: PB, tree: "K1" }, changed: [], added: [] };
    // the bytecode purge is mechanical; unscripted purges succeed by default
    if (!(label in script) && /^infra:purge-bytecode:/.test(label)) return { status: "ok", reason: "purged", purged: 0 };
    // 4.0.0 (1986): unscripted parked-run reads find no parked draft
    if (!(label in script) && /^infra:load-parked$/.test(label)) {
      const i = inputsOf(prompt);
      return { status: "ok", reason: "read", parked: null, args: [i.scratch, i.plan_tip_time === null ? "null" : String(i.plan_tip_time)] };
    }
    // 7.3.0 (#42): unscripted parked part reads serve the payload of the meta relay's run
    if (!(label in script) && /^infra:load-parked:p\d+(:retry)?$/.test(label)) {
      const i = inputsOf(prompt);
      return parkedPartOut(PARKED_STORE.get(i.run) || "", i.part, [i.scratch, i.run, String(i.part)]);
    }
    // 8.0.1 (#76): an unscripted run lock claim holds the lock; a release releases it
    if (!(label in script) && /^infra:run-lock(:release|:rerun)?$/.test(label)) return lockOut(prompt);
    // 7.3.0 (#43): unscripted fleet-branch reads find no fleet branch of the task
    if (!(label in script) && /^infra:fleet-branch$/.test(label)) {
      const i = inputsOf(prompt);
      return { status: "ok", reason: "listed", slugs: [], owned: [], args: [i.repo, i.task_id, i.source] };
    }
    // 4.0.0 (1985, S3): unscripted push-access probes find access (a new branch)
    if (!(label in script) && /^infra:push-probe$/.test(label))
      return { status: "ok", reason: "probed", access: "ok", result: "ok", exit_code: 0, auth_line: null, args: pushArgsOf(prompt) };
    // 7.4.0 (#60): an unscripted plan-mode gate sweep measures one unit and finds no loosening
    if (!(label in script) && /^role:gate-change-nonweakening-sweep:plan/.test(label))
      script[label] = { status: "ok", reason: "0 loosened", verdict: "non_weakening", units: [{ unit: "planned gate", mutation: "the shipped gate at base", shipped_refuses: true, new_refuses: true }], findings: [] };
    // 8.5.6 (#108 step 3): an unscripted unpark copies the draft back (parked.py unpark echoes its sha256 and args)
    if (!(label in script) && /^infra:unpark-plan$/.test(label)) return unparkOut(prompt);
    // unscripted plan parks move the draft and leave the worktree clean
    if (!(label in script) && /^infra:park-plan/.test(label)) return parkOut(prompt);
    // unscripted plan formatting changes nothing (the hooks found nothing to fix)
    if (!(label in script) && /^infra:format-plan/.test(label)) return { status: "ok", reason: "formatted", changed_paths: [] };
    // unscripted fixer-hook runs change nothing (3.0.0)
    if (!(label in script) && /^infra:format-(tests|code):/.test(label)) {
      const sel = inputsOf(prompt).select;
      return withRelayDigest(label, { status: "ok", reason: "ran the fixers", note: "ran pre-commit run --files", ran: true, runs: 1, stable: true, files: sel.paths || [], changed: [], refused: [], purged: 0, purged_paths: [], frozen_changed: [], frozen_map: fmHandle(prompt), hook_failed: false, hook_failures: [], hook_head: "", hook_sha256: "", hook_timeout: [], fix_timeout: false, unknown_hooks: [], base_red: [], checked_hooks: sel.check_hooks || [], default_hooks: [], check_notes: [], ...(prompt.includes("/clippy_check.py'") ? { clippy: clippyOut(prompt) } : {}) });
    }
    // 3.1.0: unscripted IaC pre-push gates find no IaC file in the PR diff
    if (!(label in script) && /^infra:tf-gate:/.test(label)) {
      const i = inputsOf(prompt);
      return tfGateRelay({ args: [i.main_worktree, i.default_branch, i.approved_sha, i.remote_url] });
    }
    // 3.1.0: unscripted remote-head reads find no remote branch
    if (!(label in script) && /^infra:remote-head:/.test(label)) {
      const i = inputsOf(prompt);
      const r = { status: "ok", reason: "read", head: null, args: [i.main_worktree, i.branch, i.remote_url] };
      r.digest = sha256(canon({ head: r.head, args: r.args }));
      return r;
    }
    // 3.1.1: unscripted PATH re-checks find no IaC tool on PATH
    if (!(label in script) && /^infra:path-check:/.test(label)) {
      const i = inputsOf(prompt);
      return pathRecheckOut({}, [i.repo, i.token]);
    }
    // 8.5.5: an unscripted early DSN read finds no DSN
    if (!(label in script) && /^infra:plan-dsn:/.test(label)) {
      const m = /plan_dsn\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
      return { status: "ok", reason: "read", holds: false, lines: [], plan_sha256: null, args: [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) };
    }
    // 9.0.28 (yaadgaar #263): an unscripted backstop scan finds no external program call (a miss: tool_probe stays n/a)
    if (!(label in script) && /^infra:probe-scan:/.test(label)) return probeScanOut(prompt);
    // 8.10.5 (#176): an unscripted runner config check finds nothing (tests run the real program where it matters)
    if (!(label in script) && /^infra:runner-cfg:/.test(label)) {
      const m = /runner_cfg\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
      return { status: "ok", reason: "read", findings: [], shared_sha256: programSha("hasher"), args: [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) };
    }
    // 3.1.0: unscripted hook-surface reads find no hook entry file
    // 7.4.0 car 4 (#29 N5, #39): a sh:<path> target reads a script that sources nothing; at plan time an
    // npm:<name> target finds a tracked package.json script (no walk-up finding); car 5 (Z1): so does pkg:package.json
    if (!(label in script) && /^infra:hook-surface:/.test(label)) {
      const mp = {};
      // 8.0.0 (#71): a make target finds a recipe and a py:<path> target a script that imports nothing
      for (const t of inputsOf(prompt).targets || []) if (/^(sh|py):/.test(t) || !/^(npm|pkg):/.test(t) || (/^infra:hook-surface:plan/.test(label) && /^(npm|pkg):/.test(t))) mp[t] = [];
      return withRelayDigest(label, fillArgs(label, { status: "ok", reason: "read", surface: [], make_paths: mp, error: null }, prompt));
    }
    // 6.0.0 (ledger 2042): an unscripted convention read finds no convention (the conventional fallback)
    if (!(label in script) && /^infra:pr-convention:/.test(label))
      return { status: "ok", reason: "read", title: { style: "conventional", types: ["feat", "fix", "perf", "revert", "chore", "refactor", "docs", "style", "test", "build", "ci"], key_required: false }, body: { template: null, template_repo: null, required_sections: null, min_chars: null, checker: null }, source: ["title: no convention found; the fallback type(component): summary"], unreadable: [], args: inputsOf(prompt).args };
    // 6.0.0 (ledger 2033): an unscripted policy read finds no policy file
    // 6.3.0: plan mode's read (infra:policy:plan) gets the scenario's infra:policy stub
    if (!(label in script) && label === "infra:policy:plan" && "infra:policy" in script) {
      const ps = script["infra:policy"];
      return JSON.parse(JSON.stringify(typeof ps === "function" ? ps(prompt, opts) : ps));
    }
    if (!(label in script) && (label === "infra:policy" || label === "infra:policy:plan"))
      return { status: "ok", reason: "read", profile: null, file: "/home/u/.config/fleet/policy.json", policy_sha256: null, caps: { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "never", update_branch: "never", ci_trigger: false, review_post: "none" }, matched: "no policy file", error: null, args: inputsOf(prompt).args };
    // 6.0.0 (ledger 2044): an unscripted stats edit writes the block (wall time 2m)
    if (!(label in script) && /^infra:pr-stats/.test(label)) {
      const a = inputsOf(prompt).args;
      const block = Buffer.from(a[3], "base64").toString("utf8").replace("@@WALL@@", "2m");
      return { status: "ok", reason: "written", replaced: false, wall_s: 120, block_sha256: sha256(block), body_sha256_before: "0".repeat(64), body_sha256_after: "1".repeat(64), headers_missing: [], error: null, args: a };
    }
    // 7.1.0 (L2145): an unscripted test-block step writes the block it was given and finds no count claim
    if (!(label in script) && /^infra:pr-tests/.test(label)) {
      const a = inputsOf(prompt).args;
      const block = Buffer.from(a[3], "base64").toString("utf8");
      return { status: "ok", reason: "written", replaced: false, edited: true, block_sha256: sha256(block), claims: [], claims_truncated: false, body_sha256_before: "0".repeat(64), body_sha256_after: "1".repeat(64), headers_missing: [], error: null, args: a };
    }
    // 6.0.0 (ledger 2045): an unscripted ready step marks the draft ready at the approved sha
    if (!(label in script) && /^infra:pr-ready/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "ready", mode: "ready", was_draft: true, is_draft: false, head: a[4], state: "OPEN", error: null, args: a };
    }
    // 6.0.0 (ledger 2034): unscripted CI steps: no orchestrator or IaC sign, one green check, and the PR state changes succeed
    if (!(label in script) && /^infra:orch-scan/.test(label))
      return { status: "ok", reason: "scanned", orchestrator: false, iac_repo: false, apply_on_merge: false, hook_surface_pr: false, reasons: [], error: null, args: inputsOf(prompt).args };
    if (!(label in script) && /^infra:ci-watch:/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "watched", state: "green", checks: [{ name: "test", state: "SUCCESS", bucket: "pass", url: "https://github.com/o/r/actions/runs/11/job/12" }], failed: [], required: true, head: a[3], elapsed_s: 300, error: null, args: a };
    }
    if (!(label in script) && /^infra:pr-merge/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "merged", mode: "merge", merged: true, auto_enabled: false, method: "squash", merge_sha: "e".repeat(40), blocked: null, merge_state: "CLEAN", head: a[4], branch_deleted: true, error: null, args: a };
    }
    if (!(label in script) && /^infra:pr-update/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "updated", mode: "update", updated: true, head: "d".repeat(40), base: "c".repeat(40), overlap: [], error: null, args: a };
    }
    // review fixes: the log read finds the watched failures' tails; a resume finds the PR open; a fetch lands on the new head
    if (!(label in script) && /^infra:ci-logs:/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "read", mode: "logs", head: a[4], logs: [{ name: "test", url: "https://github.com/o/r/actions/runs/77/job/88", run_id: "77", excerpt: "FAILED tests/test_a.py::test_x", verified: true }], error: null, args: a };
    }
    if (!(label in script) && /^infra:pr-view/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "read", mode: "view", state: "OPEN", head: a[4], merge_sha: null, error: null, args: a };
    }
    // 8.9.15 (#131, #130): an unscripted body read finds every quote in the body before the body update (open and
    // route reads) and none after it (confirm reads), no header missing, the body long enough, every check passing
    if (!(label in script) && /^infra:pr-body/.test(label)) {
      const a = inputsOf(prompt).args;
      const sp = JSON.parse(Buffer.from(a[5], "base64").toString("utf8"));
      const after = /^infra:pr-body:confirm:/.test(label);
      return { status: "ok", reason: "read", mode: "body", head: a[4], body_sha256: "2".repeat(64), headers_missing: [], short: sp.min_chars === null ? null : false, quotes: sp.quotes.map(() => !after), checks: sp.checks.map((name) => ({ name, bucket: "pass" })), template_read: sp.template ? true : null, checker: sp.checker ? { ran: true, exit: 0, timed_out: false, excerpt: null, reason: null } : null, error: null, args: a };
    }
    if (!(label in script) && /^infra:pr-fetch/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "fetched", mode: "fetch", head: a[4], tree: "T".repeat(1), error: null, args: a };
    }
    if (!(label in script) && /^infra:ci-rerun/.test(label)) {
      const a = inputsOf(prompt).args;
      return { status: "ok", reason: "reran", mode: "rerun", rerun: JSON.parse(a[3]), error: null, args: a };
    }
    if (!(label in script) && /^infra:fleet-cleanup/.test(label))
      return { status: "ok", reason: "removed", mode: "cleanup", removed: true, deleted: true, error: null, args: inputsOf(prompt).args };
    // 6.0.0 (ledger 2041): unscripted ruleset reads find a repo with no ruleset and a user owner
    if (!(label in script) && /^infra:ruleset-surface:/.test(label))
      return { status: "ok", reason: "read", surface: [], sources: [], read: ["self-references in 0 local workflow file(s)", "rules/branches/main: 0 rule(s)", "owner o is not an organization: no org rulesets"], unreadable: [], checks: [], error: null, args: inputsOf(prompt).args };
    // 5.0.8 (ledger 2030): an unscripted gh check reads the scenario's answers
    if (!(label in script) && /^infra:gh-identity:/.test(label)) return Object.assign({ status: "ok", reason: "checked" }, ghIdOut(inputsOf(prompt).args, null, script.__gh));
    // 5.0.6 (ledger 2019): unscripted build-dir resets and the teardown succeed
    if (!(label in script) && /^infra:build-(reset:|clean$)/.test(label)) {
      // 8.0.0 (#62 B1): a reset that runs the PATH check too finds no IaC tool on PATH
      const i = inputsOf(prompt);
      const r = buildDirOut(i.args);
      if (/path_check\.py/.test(prompt)) r.path_check = pathSlotOut({}, [i.repo, i.token]);
      return r;
    }
    // 5.0.7 (ledger 2020): an unscripted comparison reads the registered maps
    if (!(label in script) && /^infra:hash-diff:/.test(label)) {
      const o = hashDiffOut(inputsOf(prompt).args);
      if (o.exit) return { status: "failed", reason: o.exit };
      return fillPrograms(label, Object.assign({ status: "ok", reason: "compared" }, o), prompt);
    }
    // unscripted build caller checks find no modified existing definition
    if (!(label in script) && /^infra:changed-defs:/.test(label)) return defsOut([]);
    // unscripted fleet-internal scans find no .fleet/ path in the PR diff
    // 6.1.0 D6 (2051): given a base tip, the program prints it (and its digest covers it)
    // 6.1.0 review B2: the relay returns exactly the keys the prompt lists (base only when listed)
    if (!(label in script) && /^infra:fleet-scan:/.test(label) && inputsOf(prompt).base) {
      const m = /It prints one JSON object \{([^}]*)\}/.exec(prompt);
      const listed = m ? m[1].split(", ") : [];
      return Object.assign({ status: "ok", reason: "scanned", diff: [], commits: [] }, listed.indexOf("base") >= 0 ? { base: inputsOf(prompt).base } : {});
    }
    if (!(label in script) && /^infra:fleet-scan:/.test(label)) return withRelayDigest(label, { status: "ok", reason: "scanned", diff: [], commits: [] });
    // run-state writes are mechanical too: the ref lands on the expected head
    if (!(label in script) && /^infra:state:/.test(label)) {
      fleetRefs["fleetref:" + inputsOf(prompt).state_ref] = "f".repeat(40);
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    }
    // 4.0.0 (1981): an unscripted test database starts (podman stubbed out)
    if (!(label in script) && /^infra:db-up/.test(label)) {
      const i = inputsOf(prompt);
      const users = Object.fromEntries(i.dbs.map((d) => [d, sha256(d).slice(0, 32)]));
      const up = { name: i.name, port: 40000, dbs: i.dbs, users, expiry: i.mode === "up" ? { mechanism: "podman-timeout", expires: 1700000000 } : null, args: (i.mode === "up" ? ["up", i.name, i.image, String(i.ttl), i.nonce, JSON.stringify(i.dbs)] : ["add", i.name, JSON.stringify(i.dbs)]).concat(i.test_db_prefix ? [i.test_db_prefix] : [], i.grants ? ["grant:PROCESS"] : []) };
      if (i.mode !== "up") up.port = null;
      return Object.assign({ status: "ok", reason: "up", up }, i.mode === "up" ? { sweep: { podman: true, removed: [], kept: [], errors: [] } } : {});
    }
    if (!(label in script) && /^infra:db-down$/.test(label)) {
      const i = inputsOf(prompt);
      return { status: "ok", reason: "removed", down: { removed: true, absent: false, error: null, args: [i.name, i.nonce] } };
    }
    // 4.0.0 (1987): unscripted freeze-ref writes land on the freeze tree
    if (!(label in script) && /^infra:freeze-ref:/.test(label)) {
      const i = inputsOf(prompt);
      fleetRefs["fleetref:" + i.ref] = i.tree;
      return { status: "ok", reason: "written", ref_target: i.tree };
    }
    // 8.3.0 (#98): an unscripted save after a writer ownership stop saves the tree and cleans the worktree
    if (!(label in script) && /^infra:stop-save:r\d+$/.test(label)) {
      const i = inputsOf(prompt);
      fleetRefs["fleetref:" + i.ref] = i.expected_tree;
      return { status: "ok", reason: "saved", ref_target: i.expected_tree, head: i.expected_head, clean: true };
    }
    // 4.0.0: unscripted verify steps read what the commit-plan stubs wrote
    if (!(label in script) && /^infra:verify-plan-commit/.test(label)) return verifyStub(script.__store || {})(prompt);
    // 6.3.4 (2176): unscripted plan-ref chunk writers write their chunks exactly
    if (!(label in script) && /^infra:plan-chunks/.test(label)) return chunkWriterStub()(prompt);
    // 7.3.0 (#47a): so do the run-state and park-findings chunk writers
    if (!(label in script) && /^infra:(state|park)-chunks/.test(label)) return chunkWriterStub()(prompt);
    // 4.0.0 (1983): every confirm mode gets up to 2 re-plan rounds; an
    // unscripted round step (":audit-fix", ":audit-fix-2") repeats the
    // round-0 stub, so a plan the stubs refuse is refused in every round
    const roundBase = (k) => {
      const rb = /^(.*?)(:audit-fix(?:-[0-9]+)?)$/.exec(k);
      return !(k in script) && rb && !script.__noRoundFallback && rb[1] in script ? rb[1] : k;
    };
    let key = roundBase(label);
    // 6.3.4 (2176): an unscripted commit re-run after rewritten chunks repeats its step's stub
    const rw = /^(infra:commit-plan.*?):rewrite-[0-9]+$/.exec(key);
    if (!(key in script) && rw) key = roundBase(rw[1]);
    // 6.3.4 (2176): an unscripted load-ref part (or its re-read) reads with the load-ref stub
    if (!(key in script) && /^infra:load-ref(:p[0-9]+(:c[0-9]+)?(:r[0-9]+)?)?:retry$|^infra:load-ref:p[0-9]+(:c[0-9]+)?$/.test(key)) key = "infra:load-ref";
    // 4.0.0 (1984): an unscripted drift retry repeats the role's answer for
    // that label (or its round-0 stub); script "<label>:retry" to differ
    if (!(key in script) && /^role:.+:retry$/.test(label)) key = roundBase(label.slice(0, -":retry".length));
    // 6.0.0 review S6: an unscripted step of the soft CI write-back (labels ending :ci) finds nothing
    if (!(key in script) && /^infra:[a-z-]+(:[a-z]+)*:ci$/.test(label)) return null;
    if (!(key in script)) {
      unscripted.push(label);
      return null;
    }
    let r = script[key];
    if (Array.isArray(r)) {
      const i = counters[key] || 0;
      counters[key] = i + 1;
      r = r[Math.min(i, r.length - 1)];
    }
    if (typeof r === "function") r = r(prompt, opts);
    if (r === undefined || r === null) return null;
    r = JSON.parse(JSON.stringify(r));
    const raw = r.__raw === true;
    delete r.__raw;
    if (raw) rawResults.add(r);
    // 5.0.0 (R2): a preflight stub with its own path_check still gets the full census
    if (label === "preflight" && !raw && !("ledger_tools" in r)) r.ledger_tools = LEDGER_TOOLS_ALL.slice();
    // 5.0.7 (ledger 2020): format_files lists the changed paths that are
    // frozen (a JSON list, or "@<files map>" read from the registry)
    if (/^infra:format-(tests|code):/.test(label) && !raw && r && r.status === "ok" && Array.isArray(r.changed)) {
      // a stub digest over the 5.0.6 keys, or the 6.2.1 keys, covers the newer keys too
      const HOOK_KEYS = ["hook_failed", "hook_failures", "hook_head", "hook_sha256", "hook_timeout", "fix_timeout", "unknown_hooks", "base_red", "checked_hooks", "default_hooks", "check_notes"];
      const k621 = K("format_files").filter((k) => HOOK_KEYS.indexOf(k) < 0);
      const k6 = k621.filter((k) => k !== "frozen_changed" && k !== "frozen_map");
      const legacy = typeof r.digest === "string" && (r.digest === sha256(canon(pick(r, k6))) || r.digest === sha256(canon(pick(r, k621))));
      if (!("frozen_changed" in r)) {
        const fz = inputsOf(prompt).frozen;
        const file = typeof fz === "string" && fz.startsWith("@") ? byHandle(inputsOf(prompt).scratch_dir, "files", fz.slice(1)) : null;
        const keys = file ? Object.keys(MAP_REG.get(file)) : Array.isArray(fz) ? fz : [];
        r.frozen_changed = r.changed.filter((x) => keys.indexOf(x) >= 0).sort();
        r.frozen_map = file ? file.slice(-69, -5) : null;
      }
      // 6.2.2 (2107): a stub with no hook status passed every hook
      if (!("hook_failed" in r)) r.hook_failed = false;
      for (const [k, v] of [["hook_failures", []], ["hook_head", ""], ["hook_sha256", ""], ["hook_timeout", []], ["fix_timeout", false], ["base_red", []], ["check_notes", []]]) if (!(k in r)) r[k] = v;
      if (!("unknown_hooks" in r)) r.unknown_hooks = [];
      // 8.9.21 (#147): a stub with no checked list checked the policy's ids (select.check_hooks) and no default
      if (!("checked_hooks" in r)) r.checked_hooks = r.ran ? (inputsOf(prompt).select || {}).check_hooks || [] : [];
      if (!("default_hooks" in r)) r.default_hooks = [];
      // 8.9.22 (#150): a format-code stub with no clippy slot relays the default (no clippy hook: not_run)
      if (!("clippy" in r) && String(prompt).includes("/clippy_check.py'")) r.clippy = clippyOut(prompt);
      if (legacy) r.digest = sha256(canon(pick(r, K("format_files"))));
    }
    if (!raw) withRelayDigest(label, fillArgs(label, r, prompt));
    // 3.1.1: the workspace step relays the origin URL program's output; a stub
    // that gives only remote_url gets that program's output for it
    if (label === "workspace" && !raw && r.status === "ok" && !("remote_url_check" in r)) r.remote_url_check = remoteUrlOut(r.remote_url, inputsOf(prompt).repo);
    // 5.0.8 (ledger 2030): a stub with no gh_check gets the program's output
    // for the args the prompt sent (script.__gh: {<slug>: tried list})
    if (label === "workspace" && !raw && r.status === "ok" && !("gh_check" in r)) r.gh_check = ghIdOut(inputsOf(prompt).gh_args, r.remote_slug, script.__gh);
    // hasher stubs that give only a fingerprint carry the maps of the last
    // hasher result forward (nothing changed; the judge fingerprint compares
    // the maps too) and list no changed paths
    if (label.startsWith("hasher:") && !raw && r.status === "ok") {
      if (!("hashes" in r)) r.hashes = JSON.parse(JSON.stringify(lastHashes || DEFAULT_HASHES));
      if (!("changed" in r)) r.changed = [];
      // the real hasher sees the run-state refs the workflow's own state writes made
      // (5.0.7: in a summarised git map, its inline entries)
      const g = r.hashes.git && isSummary(r.hashes.git) ? r.hashes.git.inline || (r.hashes.git.inline = {}) : r.hashes.git || (r.hashes.git = {});
      if (!Object.keys(g).some((k) => k.startsWith("fleetref:"))) Object.assign(g, fleetRefs);
      // 4.0.0 (1987): a scripted freeze ref is in the repo from then on
      else for (const k of Object.keys(g)) if (/^fleetref:refs\/fleet\/[^/]+\/freeze$/.test(k) && !(k in fleetRefs)) fleetRefs[k] = g[k];
      // a stub that models other refs only still sees the freeze ref
      for (const [k, v] of Object.entries(fleetRefs)) if (/\/freeze$/.test(k) && !(k in g)) g[k] = v;
      // 5.0.7 (ledger 2020): a stub's maps travel as their summaries (the
      // maps are registered by file, as the program writes them)
      lastHashes = JSON.parse(JSON.stringify(r.hashes));
      r.hashes = summarizeHashes(r.hashes, inputsOf(prompt).scratch_dir);
      // 9.0.10 (#21): as hasher.py, given the run's own ref prefixes, relays another run's refs/fleet/* as
      // {count, sha256, file, sample} only. Mutation knobs: __foreignRefs (a function of the summary) and
      // __inlineForeign (refs put back in the inline map), applied after the split
      foreignSplit(r, inputsOf(prompt));
      // the program's digest over what it printed (2.1.5)
      if (!("digest" in r)) {
        const o = { fingerprint: r.fingerprint, hashes: r.hashes, own_refs: r.own_refs === undefined ? null : r.own_refs, foreign_refs: r.foreign_refs === undefined ? null : r.foreign_refs };
        if (inputsOf(prompt).base_tree) o.changed = r.changed;
        // 8.10.6 (review of #165): the base mode's added list (null when a stub gives none)
        if (inputsOf(prompt).base_tree) o.added = r.added === undefined ? null : r.added;
        // 8.10.6 (#182): rc_none is a relayed key (null when a stub gives none)
        o.rc_none = r.rc_none === undefined ? null : r.rc_none;
        r.digest = sha256(canon(o));
      }
    }
    // 4.0.0 (1981): a read step's stub with no test_db finds no declaration
    if (/^infra:(branch-scan|verify-plan)$/.test(label) && !raw && r.status === "ok" && !("test_db" in r)) {
      const i = inputsOf(prompt);
      r.test_db = { decl: null, error: null, args: [i.main_worktree, i.default_branch], ci_db: null };
    }
    // 8.9.14 (yaadgaar #119): and no runtime-doc file
    if (/^infra:(branch-scan|verify-plan)$/.test(label) && !raw && r.status === "ok" && !("runtime_docs" in r)) {
      const i = inputsOf(prompt);
      r.runtime_docs = { docs: null, error: null, args: [i.main_worktree, i.default_branch] };
    }
    // a run-state write moves its ref
    if (label.startsWith("infra:state:") && !raw && r.status === "ok" && typeof r.state_sha === "string")
      fleetRefs["fleetref:" + inputsOf(prompt).state_ref] = r.state_sha;
    // a terse writer stub reports exactly its criterion's test files
    if (label.startsWith("role:fleet-test-writer:") && !raw && r.status === "ok" && !("files" in r))
      r.files = inputsOf(prompt).test_files;
    // 6.0.0 (ledger 2042): a PR opener stub reports the title it was given
    if (label.startsWith("role:fleet-pr-opener") && !raw && r.status === "ok" && !("title" in r)) r.title = inputsOf(prompt).title;
    // 5.0.0 (R1): a role agent reports the role file it read (raw stubs too,
    // unless they name role_file themselves)
    if (label.startsWith("role:") && !("role_file" in r)) {
      const role = label.split(":")[1];
      r.role_file = { name: role, sha256: roleTable[role] };
    }
    // 5.0.0 (R3): the planner and the audit report the shared file they read
    if (label.startsWith("role:") && !("shared_file" in r)) {
      const name = SHARED_FOR_ROLE[label.split(":")[1]];
      if (name) r.shared_file = { name, sha256: SHARED_PIN[name] };
    }
    if (label.startsWith("role:") && !raw) {
      const role = label.split(":")[1];
      if (r.status === "ok")
        for (const [k, v] of Object.entries(REQUIRED_DEFAULTS[role] || {})) if (!(k in r)) r[k] = v;
    }
    return r;
  };
  const parallel = async (thunks) =>
    Promise.all(thunks.map((t) => Promise.resolve().then(t).catch(() => null)));
  const pipeline = async (items, ...stages) =>
    Promise.all(
      items.map(async (item, idx) => {
        let prev = item;
        try {
          for (const s of stages) prev = await s(prev, item, idx);
          return prev;
        } catch {
          return null;
        }
      }),
    );
  // script.__source: a fault-injected script text, for a halt no stub can reach
  // 5.0.0: a scenario's changed role texts are pinned in a copy of the source
  const roleText = scenarioRoles(script);
  const roleTable = Object.fromEntries(ROLE_NAMES.map((r) => [r, sha256(roleText[r])]));
  // 6.3.1: the shipped dist (it keeps gen's table markers), unless the
  // scenario injects a fault-injected copy of the source
  let src = script.__source || DIST;
  // 8.10.0 (#113): a fault-injected copy of the real source (it has region markers) runs as its two views, the
  // engine's here and the child's below, the way the build splits it
  const marked = !!script.__source && SPLIT_RE.test(script.__source);
  const srcChildren = marked ? Object.fromEntries(BUILD.DISTS.slice(1).map((d) => { const v = BUILD.viewFor(script.__source, d); return ["max:" + metaName(v, d.name), v]; })) : null;
  if (marked) src = BUILD.viewFor(script.__source, BUILD.DISTS[0]);
  if (ROLE_NAMES.some((r) => roleText[r] !== ROLE_TEXT[r])) {
    const disp = Object.fromEntries(ROLE_NAMES.map((r) => [r, (/^DISPATCH:.*$/m.exec(roleText[r]) || [null])[0]]));
    src = GEN.withDispatchTable(GEN.withRoleTable(src, roleTable), disp);
  }
  CUR_ROLES.table = roleTable;
  CUR_SCRIPT.s = script;
  const fn = compile(src);
  // a crashed run rethrows; its logs travel on the error (2.1.6)
  const crashed = (e) => {
    if (e && typeof e === "object") e.__logs = logs;
    throw e;
  };
  // 6.0.0 (ledger 2044): script.__budget, a budget whose spent() a test drives
  const budget = script.__budget || { total: null, spent: () => 0, remaining: () => Infinity };
  // 8.9.40 (#113): the child workflows (script.__children: toy children {name: text}); a child
  // shares the run's recorders and budget, its log lines get the runtime's `[<name>] ` prefix,
  // and its phase() titles are recorded too (the runtime drops them)
  const faults = [];
  const nested = () => Promise.reject(new Error(NESTING_TEXT));
  // (a scenario's changed role texts are pinned in each child too, as in the parent)
  const roleSwap = ROLE_NAMES.some((r) => roleText[r] !== ROLE_TEXT[r]);
  const dispOf = () => Object.fromEntries(ROLE_NAMES.map((r) => [r, (/^DISPATCH:.*$/m.exec(roleText[r]) || [null])[0]]));
  // (8.10.0: ROLE_DISPATCH is the engine's only, so a child gets it only when its text has the table)
  const swapChild = (t) => (!roleSwap || !ROLE_TABLE_RE.test(t) ? t : DISPATCH_RE.test(t) ? GEN.withDispatchTable(GEN.withRoleTable(t, roleTable), dispOf()) : GEN.withRoleTable(t, roleTable));
  const children = Object.fromEntries(Object.entries(script.__children || srcChildren || childDists()).map(([k, t]) => [k, swapChild(t)]));
  // 8.10.20 (#193): a child's phase() titles and agent calls are checked against the child's own meta.phases
  const runChild = async (name, text, a) => {
    const was = inChild.name;
    inChild.name = name;
    try {
      return await compile(text)(agent, parallel, pipeline, (t) => (phases.push(t), childPhases.push({ name, t })), (m) => (logs.push(m), rawLogs.push("[" + name + "] " + m)), a, budget, nested, ThrowingDate, SafeMath);
    } finally {
      inChild.name = was;
    }
  };
  const result = await fn(agent, parallel, pipeline, (t) => (phases.push(t), parentPhases.push(t)), (m) => (logs.push(m), rawLogs.push(m)), args, budget, makeWorkflow({ children, runChild, faults }), ThrowingDate, SafeMath).catch(crashed);
  // 8.10.11 (#192): the harness matches titles to meta.phases literally; an unlisted title is its own group, so
  // every phase() title and every agent's opts.phase must be a title of meta.phases. 8.10.20 (#193): of its own
  // file's list: the parent's titles and agents against the parent's, a child's against that child's
  const listed = metaPhases(src);
  const own = (name) => metaPhases(children[name]) || [];
  if (listed) {
    for (const t of parentPhases.concat(calls.filter((c) => !c.child).map((c) => c.opts.phase)))
      if (!listed.includes(t)) faults.push("8.10.20 #193: phase title " + JSON.stringify(t) + " is not in the parent's meta.phases");
    for (const { name, t } of childPhases.concat(calls.filter((c) => c.child).map((c) => ({ name: c.child, t: c.opts.phase }))))
      if (!own(name).includes(t)) faults.push("8.10.20 #193: phase title " + JSON.stringify(t) + " is not in the meta.phases of " + name);
  }
  if (faults.length) throw new Error(faults.join("\n"));
  return { result, calls, unscripted, logs, rawLogs, phases, parentPhases, childPhases, labels: calls.map((c) => c.label) };
}

// Plan mode, then (when it returns awaiting_confirmation) build mode with the
// returned plan_ref, as the skill does after Max confirms. The merged view
// holds both runs' calls; .plan and .build hold each run alone.
export async function run(script, args, buildOver) {
  const plan = await runOne(script, args);
  if (!plan.result || plan.result.status !== "awaiting_confirmation" || !args || typeof args !== "object" || args.mode !== "plan")
    return Object.assign({}, plan, { plan, build: null });
  const bargs = Object.assign({}, args, { mode: "build", plan_ref: plan.result.plan_ref }, buildOver || {});
  delete bargs.input;
  const build = await runOne(script, bargs);
  return {
    result: build.result,
    planResult: plan.result,
    calls: plan.calls.concat(build.calls),
    unscripted: plan.unscripted.concat(build.unscripted),
    logs: plan.logs.concat(build.logs),
    labels: plan.labels.concat(build.labels),
    plan,
    build,
  };
}

export function call(out, label) {
  const c = out.calls.find((x) => x.label === label);
  assert.ok(c, "expected a call labelled " + label + "; got " + out.labels.join(", "));
  return c;
}

export function noUnscripted(out) {
  assert.deepEqual(out.unscripted, [], "unscripted agent labels");
}

export const ARGS = {
  mode: "plan",
  input: "#42",
  repo: "/r",
  project: "o/r",
  date: "2026-11-04",
  run_nonce: NONCE,
};
export const PC ="abc1234def0";
// 6.0.0 (ledger 2042): the branch commit the dangling plan commit PC sits on
export const PB = "b0de1234567";
// 8.3.0 (#98): the tail of a writer ownership stop in test round 1 (the save step's default stub)
export const SAVED_R1 = "; writers' output saved as refs/fleet/y42-add-thing/stopped-" + NONCE + "-r1-tree, worktree reset to " + PB;
// the plan doc's own blob id, as verify resolves it with replacement objects off
export const PBLOB = "b10b".repeat(10);
export const PSHA = "a".repeat(64);
// 7.0.0 review F2: the default task is the live path, yaadgaar task #42 (a legacy ledger source
// is set explicitly by the tests that need one)
export const YURN42 = "yadgar:task:0192aaaa-0000-7000-8000-000000000042";
export const BRIEF = {
  title: "Add Thing!",
  description: "add a thing",
  sources: [{ kind: "yaadgaar", ref: "42", url: null, body: "task body", id: YURN42 }],
  repo: "/r",
  plan_path: null,
};
// Fingerprints are {head, tree}. Writers and the coder never commit, so the
// head stays at the plan commit until the commit step; only the tree moves.
// FP_PRE: the plan commit before the writers; FP_PLAN (= FP_TESTS): the
// worktree holding the approved tests.
export const FP_PRE = { head: PB, tree: "T0" };
export const FP_TESTS = { head: PB, tree: "T1" };
export const FP_PLAN = FP_TESTS;
export const FP_K1 = { head: PB, tree: "K1" };
export const FP_K2 = { head: PB, tree: "K2" };
export const FP_M3 = { head: PB, tree: "M3" };
// the commit step's head for code round m
export const CSHA = (m) => "c00000" + m;
// Hasher output is four maps plus a suspicious list. Fixtures are written as
// flat prefixed keys and converted: "git:<k>" -> git, "symlink:<k>" ->
// symlinks, a key with "#" -> sections, anything else -> files.
// 5.0.5 (ledger 2018): the hasher relays a summary of the ignored map and
// writes the map to <scratch>/hashes/ignored-<sha256 of the file>.json.
// 5.0.7 (ledger 2020): every map, as <map>-<sha256>.json. A stub may still
// give the maps: the harness relays their summaries, as the program would, and
// keeps each map by file path for the hash-diff stub.
export const SETTINGS_LOCAL = ".claude/settings.local.json";
export const HASH_MAP_NAMES = ["files", "sections", "git", "symlinks", "ignored"];
const MAP_REG = new Map();
export function registerMap(file, map) {
  MAP_REG.set(file, map);
}
// 5.0.7: a role input's frozen map m, read from its file (as a role reads it)
export function frozenMap(inputs, m) {
  const f = inputs && inputs.frozen_config_sections && inputs.frozen_config_sections[m];
  return f ? MAP_REG.get(f) : undefined;
}
export function registerIgnored(summary, map) {
  registerMap(summary.file, map);
}
const isSummary = (ig) => !!ig && typeof ig === "object" && typeof ig.count === "number";
export function ignoredSummary(map, scratch) {
  const rest = Object.fromEntries(Object.entries(map).filter(([k]) => k !== SETTINGS_LOCAL));
  const s = {
    count: Object.keys(rest).length,
    sha256: sha256(canon(rest)),
    settings: SETTINGS_LOCAL in map ? map[SETTINGS_LOCAL] : null,
    file: scratch + "/hashes/ignored-" + sha256(canon(map)) + ".json",
  };
  registerMap(s.file, map);
  return s;
}
const INLINE_GIT = (k) => k === "core.hooksPath" || k.startsWith("fleetref:");
function foreignSplit(r, inputs) {
  const own = inputs.own_refs || null;
  const g = r.hashes.git && r.hashes.git.inline ? r.hashes.git.inline : {};
  const foreign = {};
  for (const k of Object.keys(g))
    if (own && k.startsWith("fleetref:refs/fleet/") && !own.some((p) => k.slice(9).startsWith(p))) {
      foreign[k.slice(9)] = g[k];
      delete g[k];
    }
  const fs = sha256(canon(foreign));
  const fr = { count: Object.keys(foreign).length, sha256: fs, file: inputs.scratch_dir + "/hashes/foreignrefs-" + fs + ".json", sample: Object.keys(foreign).sort().slice(0, 3).map((n) => n.slice(0, 200)) };
  // __foreignRefs: null drops the summary; an object patches it (__file: [from, to] edits the file name)
  const pt = r.__foreignRefs;
  if (pt && pt.__file) fr.file = fr.file.replace(pt.__file[0], pt.__file[1]);
  r.foreign_refs = pt === null ? undefined : Object.assign(fr, Object.fromEntries(Object.entries(pt || {}).filter(([k]) => k !== "__file" && k !== "__fileFromSha")));
  // __fileFromSha: the file named by the patched sha256 (so only the sha256 shape is wrong)
  if (pt && pt.__fileFromSha) fr.file = inputs.scratch_dir + "/hashes/foreignrefs-" + fr.sha256 + ".json";
  if (!("own_refs" in r)) r.own_refs = own;
  if (r.__inlineForeign) Object.assign(g, r.__inlineForeign);
  delete r.__foreignRefs;
  delete r.__inlineForeign;
}
export function mapSummary(m, map, scratch) {
  if (m === "ignored") return ignoredSummary(map, scratch);
  const body = m === "git" ? Object.fromEntries(Object.entries(map).filter(([k]) => !INLINE_GIT(k))) : map;
  const s = { count: Object.keys(body).length, sha256: sha256(canon(body)), file: scratch + "/hashes/" + m + "-" + sha256(canon(body)) + ".json" };
  if (m === "git") s.inline = Object.fromEntries(Object.entries(map).filter(([k]) => INLINE_GIT(k)));
  registerMap(s.file, body);
  return s;
}
export function summarizeHashes(h, scratch) {
  const o = Object.assign({}, h);
  for (const m of HASH_MAP_NAMES) if (h[m] && typeof h[m] === "object" && !isSummary(h[m])) o[m] = mapSummary(m, h[m], scratch);
  return o;
}
// the script's view of a map: the summary as one key "*" ("<sha256>/<count>")
// plus the inline keys (ignored: the settings file; git: hooks path, refs)
export function mapView(m, map) {
  if (m === "ignored") return ignoredView(map);
  const body = Object.fromEntries(Object.entries(map || {}).filter(([k]) => !(m === "git" && INLINE_GIT(k))));
  const v = { "*": sha256(canon(body)) + "/" + Object.keys(body).length };
  if (m === "git") for (const [k, x] of Object.entries(map || {})) if (INLINE_GIT(k)) v[k] = x;
  return v;
}
export function ignoredView(map) {
  const rest = Object.fromEntries(Object.entries(map || {}).filter(([k]) => k !== SETTINGS_LOCAL));
  const v = { "*": sha256(canon(rest)) + "/" + Object.keys(rest).length };
  if (map && SETTINGS_LOCAL in map) v[SETTINGS_LOCAL] = map[SETTINGS_LOCAL];
  return v;
}
// the full sha of a format prompt's frozen map handle (null: a path list)
function fmHandle(prompt) {
  const fz = inputsOf(prompt).frozen;
  const f = typeof fz === "string" && fz.startsWith("@") ? byHandle(inputsOf(prompt).scratch_dir, "files", fz.slice(1)) : null;
  return f ? f.slice(-69, -5) : null;
}
// the registered map file of <scratch>/hashes/<map>-<12-hex handle>*.json
function byHandle(scratch, m, pre) {
  const hits = [...MAP_REG.keys()].filter((f) => f.startsWith(scratch + "/hashes/" + m + "-" + pre) && /-[0-9a-f]{64}\.json$/.test(f));
  return hits.length === 1 ? hits[0] : null;
}
// the hash-diff program over registered maps (its output, unrelayed); 5.0.7
// review: args <scratch> (<map> <old handle> <new handle>)+
// 7.4.0 (#22): optional --allow <JSON list of "<map>:<key>"> right after <scratch>
export function hashDiffOut(args) {
  const out = { changed: [], total: null, allowed: [], allowed_changed: null, counts: {}, resolved: {}, error: null, args: args.slice() };
  const rows = [];
  const okRows = [];
  let allow = new Set();
  let rest = args;
  if (args[1] === "--allow") {
    allow = new Set(JSON.parse(args[2]));
    rest = [args[0]].concat(args.slice(3));
  }
  for (let i = 1; i < rest.length; i += 3) {
    const [m, pa, pb] = rest.slice(i, i + 3);
    const fa = byHandle(rest[0], m, pa);
    const fb = byHandle(rest[0], m, pb);
    // the program exits non-zero on a handle that names no file, or two
    if (!fa || !fb) return { exit: "0 files match " + m + "-" + (fa ? pb : pa) + "*.json in " + rest[0] + "/hashes: need exactly one, so a missing state never reads as no change" };
    out.resolved[m] = [fa.slice(-69, -5), fb.slice(-69, -5)];
    const drop = (x) => Object.fromEntries(Object.entries(x).filter(([k]) => !(m === "ignored" && k === SETTINGS_LOCAL)));
    const a = drop(MAP_REG.get(fa));
    const b = drop(MAP_REG.get(fb));
    out.counts[m] = [Object.keys(a).length, Object.keys(b).length];
    for (const k of [...new Set(Object.keys(a).concat(Object.keys(b)))].sort())
      if (a[k] !== b[k]) (allow.has(m + ":" + k) ? okRows : rows).push([m, k, !(k in a) ? "added" : !(k in b) ? "removed" : "changed"]);
  }
  return Object.assign(out, { changed: rows.slice(0, 50), total: rows.length, allowed: okRows.slice(0, 50), allowed_changed: okRows.length });
}
// 5.0.6 (ledger 2019): the build vars a role gets, one row per tool (kept
// here apart from the workflow's BUILD_ENV_ROWS, so a drift there fails)
export const BUILD_ROWS = [
  ["CARGO_TARGET_DIR", "cargo-target"],
  ["PYTHONPYCACHEPREFIX", "pycache"],
  ["MYPY_CACHE_DIR", "mypy-cache"],
  ["RUFF_CACHE_DIR", "ruff-cache"],
  ["COVERAGE_FILE", "coverage"],
  ["TURBO_CACHE_DIR", "turbo-cache"],
  // 7.4.0 (#73)
  ["UV_PROJECT_ENVIRONMENT", "uv-venv"],
  // 7.4.0 review B-M4: uv caches per run and tier, outside build/ (null: <scratch>/uv-cache/<nonce>/write|gate)
  ["UV_CACHE_DIR", null],
];
// the happy run's scratch dir (repo /r, task y42-add-thing)
export const BUILD_SCRATCH = "/r/.claude/worktrees/fleet-y42-add-thing/scratch";
export function buildEnvOf(key, scratch = BUILD_SCRATCH, nonce = NONCE) {
  return Object.fromEntries(BUILD_ROWS.map(([k, sub]) => [k, sub ? scratch + "/build/" + nonce + "/" + key + "/" + sub : scratch + "/uv-cache/" + nonce + (/^(w|coder)-/.test(key) ? "/write" : "/gate")]));
}
// the build vars as the shell assignments of a prefix (K='v' K='v'), as a
// regex source
export function buildAssignsRe(key) {
  return Object.entries(buildEnvOf(key)).map(([k, v]) => (k + "='" + v + "'").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join(" ");
}
export const TEST_ENV0 = { PYTHONDONTWRITEBYTECODE: "1", PYTEST_ADDOPTS: "-p no:cacheprovider" };
// a role's test_env: TEST_ENV, its build vars, then any DSN
export function roleTestEnv(key, extra) {
  return Object.assign({}, TEST_ENV0, buildEnvOf(key), extra || {});
}
// the calls result.agents counts: the build-dir teardown runs after the
// result is made (in main's finally, as the database teardown does)
// 8.0.1 (#76): the last label before the run lock release (main's finally releases it last)
export function lastBeforeRelease(labels) {
  const l = labels.filter((x) => x !== "infra:run-lock:release" && x !== "infra:run-lock:rerun");
  return l[l.length - 1];
}
export function countedCalls(calls) {
  // 8.0.1 (#76): the run lock release runs after the result too
  // 8.9.0 (#108 step 6): and the engine re-run marker after it
  return calls.filter((c) => c.label !== "infra:build-clean" && c.label !== "infra:run-lock:release" && c.label !== "infra:run-lock:rerun");
}
// 5.0.6 (ledger 2019): the emit-site check (v506_build_env and the
// multi-round, auto and database scenarios run it).
// The steps that run commands in the worktree without the build vars, and why.
const EXEMPT = {
  // plan mode: probes run in a scratch worktree, never in the worktree itself, before the build's first hasher
  "role:scope-and-plan": "plan mode",
  "role:plan-audit": "plan mode",
  // plan mode, before the build's first hasher: its output is part of the baseline
  "infra:format-plan": "plan mode",
};
const HOOKS_IN_WORKTREE = /^infra:(commit:r\d+|push(:p\d+)?)$/;
const FORMAT_IN_SCRATCH = /^infra:format-(tests|code):/;

export function prefixOf(env) {
  return "env " + Object.entries(env).map(([k, v]) => k + "='" + String(v).replace(/'/g, "'\\''") + "'").join(" ") + " ";
}

// Every prompt that carries a test command, a test_env or runs the repo's
// hooks in the worktree carries the exact prefix of a dir that a reset
// emptied after the previous role and before it. A new site without it fails.
export function buildEnvSites(out) {
  const keysSeen = new Map();
  let lastReset = null;
  let checked = 0;
  for (const c of out.calls) {
    if (/^infra:build-reset:/.test(c.label)) {
      lastReset = inputsOf(c.prompt).args.slice(3);
      continue;
    }
    if (FORMAT_IN_SCRATCH.test(c.label)) {
      // the fixer program runs pre-commit in a scratch checkout under scratch_dir
      assert.match(c.prompt, /format_files\.py/, c.label);
      continue;
    }
    if (!/^(role:|infra:)/.test(c.label) || /:fallback$|:retry$/.test(c.label)) continue;
    const base = c.label.replace(/:replan$/, "");
    let i = null;
    try {
      i = inputsOf(c.prompt);
    } catch (e) {
      continue;
    }
    const runsTests = i && ("test_cmd" in i || "test_env" in i);
    const runsHooks = HOOKS_IN_WORKTREE.test(c.label);
    if (!runsTests && !runsHooks) continue;
    if (base in EXEMPT || /^infra:format-plan/.test(base)) {
      assert.ok(!("test_env_prefix" in i), c.label + " is exempt and gets no prefix");
      continue;
    }
    if (c.label.startsWith("role:fleet-pr-opener")) continue;
    const env = runsHooks ? i.hook_env : i.test_env;
    assert.ok(env && typeof env === "object", c.label + " has its env");
    const m = /\/build\/[^/]+\/([^/]+)\/cargo-target$/.exec(env.CARGO_TARGET_DIR || "");
    assert.ok(m, c.label + ": no build dir in " + JSON.stringify(env));
    const key = m[1];
    assert.deepEqual(Object.fromEntries(Object.entries(env).filter(([k]) => BUILD_ROWS.some((r) => r[0] === k))), buildEnvOf(key, i.scratch_dir || BUILD_SCRATCH), c.label);
    // 7.4.0 (#9): push.py takes the hook env as a JSON argument
    if (runsHooks && /^infra:push/.test(c.label)) assert.ok(c.prompt.includes(shq(JSON.stringify(env))) && JSON.stringify(env) === i.args[5], c.label + " runs its hooks with the env");
    else if (runsHooks) assert.ok(c.prompt.includes(prefixOf(env).slice(4)), c.label + " runs its hooks with the prefix");
    else {
      assert.equal(i.test_env_prefix, prefixOf(env), c.label);
      assert.match(i.test_env_note, /test_env_prefix/, c.label);
    }
    assert.ok(lastReset && lastReset.includes(key), c.label + ": no reset of " + key + " right before it");
    if (!runsHooks || !keysSeen.has(key)) {
      assert.ok(!keysSeen.has(key) || keysSeen.get(key) === base, c.label + " shares " + key + " with " + keysSeen.get(key));
      keysSeen.set(key, base);
    }
    checked++;
  }
  return checked;
}

// 5.0.6 (ledger 2019): build_dir.py's output for its args, as a stub relays it
export function buildDirOut(args) {
  const r = { status: "ok", reason: args[0] === "reset" ? "reset" : "cleaned", args: args.slice() };
  if (args[0] === "reset") r.dirs = args.slice(3).map((k) => args[1] + "/build/" + args[2] + "/" + k);
  else Object.assign(r, { removed: true, bytes: 0 });
  return r;
}
export function H(flat, suspicious) {
  const h = { files: {}, sections: {}, git: {}, symlinks: {}, ignored: {}, suspicious: suspicious || [] };
  for (const [k, v] of Object.entries(flat)) {
    if (k.startsWith("git:")) h.git[k.slice(4)] = v;
    else if (k.startsWith("symlink:")) h.symlinks[k.slice(8)] = v;
    else if (k.includes("#")) h.sections[k] = v;
    else h.files[k] = v;
  }
  return h;
}
export const HASHES_FLAT = {
  "tests/test_a.py": "ha",
  "tests/test_b.py": "hb",
  "pyproject.toml#tool.pytest": "hp",
};
export const HASHES = H(HASHES_FLAT);
export const DEFAULT_HASHES = HASHES;
export const CONFIG_ONLY = H({ "pyproject.toml#tool.pytest": "hp" });

export function criteria(n = 2) {
  return Array.from({ length: n }, (_, i) => ({
    id: "AC" + (i + 1),
    text: "behaviour " + (i + 1),
    test_files: ["tests/test_" + String.fromCharCode(97 + i) + ".py"],
  }));
}

export const sha256 = (t) => createHash("sha256").update(t, "utf8").digest("hex");
// 9.0.11 (yaadgaar #118, car 10): the pages files a scenario's programs wrote ({path: text}, in no real dir);
// pagedOf(key, list, scratch) registers one and gives the page 0 a program relays in the list's place, as the
// FLEET_PAGED block of the programs does (canonical JSON text, pages of 32,000 code points)
export const PAGE_STORE = new Map();
export function pagedOf(key, xs, scratch) {
  const text = canon(xs);
  const sum = sha256(text);
  const file = scratch + "/pages/" + key + "-" + sum + ".json";
  PAGE_STORE.set(file, text);
  return { count: xs.length, sha256: sum, pages: Math.ceil(Array.from(text).length / 32000), file };
}
// 9.0.11 (#118): the non-weakening sweep's mode: every non-empty path list a program step relays travels as page 0,
// and its digest is recomputed only when it held before (a broken relay stays broken)
export const PAGE_ALL = process.env.MAX_PAGE_ALL === "1";
const PAGE_LISTS = [
  [/^hasher:/, null, ["changed", "added"]],
  [/^hasher:/, "hashes", ["suspicious"]],
  [/^infra:verify-plan$/, null, ["changed_since"]],
  [/^infra:fleet-scan:/, null, ["diff", "commits"]],
  [/^infra:tf-gate:/, null, ["iac_files"]],
  [/^infra:review-paths:/, null, ["changed_paths"]],
  [/^infra:surfaces:/, "changed_defs", ["excluded", "unclassified", "unattributed", "unproven", "generated"]],
];
function pageAll(label, r, prompt) {
  const hits = PAGE_LISTS.filter(([re]) => re.test(label));
  if (!hits.length || r.status !== "ok") return r;
  const i = inputsOf(prompt);
  const scratch = i.scratch_dir || String(i.main_worktree || i.worktree).replace(/\/+[^/]+\/*$/, "") + "/scratch";
  const was = JSON.stringify(redigest(label, JSON.parse(JSON.stringify(r)), prompt));
  const valid = was === JSON.stringify(r);
  let moved = false;
  for (const [, slot, keys] of hits) {
    const o = slot ? r[slot] : r;
    if (!o || typeof o !== "object") continue;
    for (const k of keys)
      if (Array.isArray(o[k]) && o[k].length) {
        o[k] = pagedOf(k, o[k], scratch);
        moved = true;
      }
  }
  return moved && valid ? redigest(label, r, prompt) : r;
}
// hasher.py page <file> <k> over PAGE_STORE: a file whose text does not hash to its name fails as the program does
export function pageOut(prompt) {
  const { file, page } = inputsOf(prompt);
  const m = /\/pages\/[a-z_]+-([0-9a-f]{64})\.json$/.exec(file);
  const text = PAGE_STORE.has(file) ? PAGE_STORE.get(file) : null;
  if (!m || text === null || sha256(text) !== m[1]) return { status: "failed", reason: "FLEET_PAGE: the bytes of " + file + " do not hash to its name" };
  const cps = Array.from(text);
  const count = Math.max(1, Math.ceil(cps.length / 32000));
  return { status: "ok", reason: "read", page: { index: page, count }, text: cps.slice(32000 * (page - 1), 32000 * page).join(""), args: [file, String(page)] };
}

// The sealed ref the commit-plan prompt writes as the tag message (heredoc
// body + newline).
// 4.0.0 (1993): the message a chunk-writer prompt carries as base64 chunks
// ("chunk <i> sha256 <hex>:" then the text), decoded; null when it has none.
export function chunkedContentOf(prompt) {
  const parts = [...String(prompt).matchAll(/^chunk (\d+) sha256 ([0-9a-f]{64}):\n([A-Za-z0-9+/=]*)$/gm)];
  if (!parts.length) return null;
  parts.forEach((m, i) => assert.equal(Number(m[1]), i, "chunks in order"));
  return Buffer.from(parts.map((m) => m[3]).join(""), "base64").toString("utf8");
}
export function refContentOf(prompt) {
  return chunkedContentOf(prompt);
}
// 6.3.4 (2176): the chunk files the plan-ref writers wrote, by chunk dir: {dir: {i: text}}
export const CHUNK_STORE = new Map();
// 7.3.0 (#42): parked payloads by run (canonical JSON {draft, findings}), parts of PARKED_PART code points
export const PARKED_STORE = new Map();
export const PARKED_PART = 8000;
function parkedMeta(r) {
  const p = r.parked;
  const was = r.digest === relayDigestOf(r, K("parked:read"));
  const draft = p.draft_chunks.length ? p.draft_chunks.join("") : null;
  const findings = Array.isArray(p.findings_chunks) && p.findings_chunks.length ? p.findings_chunks.join("") : null;
  const payload = JSON.stringify({ draft, findings });
  PARKED_STORE.set(p.run, payload);
  // a meta key the stub (or its mutation) set wins
  const meta = Object.assign({ run: p.run, plan_path: draft === null ? null : p.plan_path, payload_sha256: sha256(payload), part_count: Math.max(1, Math.ceil(Array.from(payload).length / PARKED_PART)) }, "part_count" in p ? { part_count: p.part_count } : {}, "payload_sha256" in p ? { payload_sha256: p.payload_sha256 } : {});
  const out = Object.assign({}, r, { parked: meta });
  if (was) out.digest = relayDigestOf(out, K("parked:read"));
  return out;
}
// parked.py read-part's output for part k of a payload (fillPrograms adds program and digest)
export function parkedPartOut(payload, k, args) {
  const cps = Array.from(payload);
  const p = cps.slice(k * PARKED_PART, (k + 1) * PARKED_PART);
  const chunks = [];
  for (let j = 0; j < p.length; j += 1000) chunks.push(p.slice(j, j + 1000).join(""));
  return { status: "ok", reason: "read", part: { index: k, count: Math.max(1, Math.ceil(cps.length / PARKED_PART)), sha256: sha256(p.join("")) }, chunks, args };
}
// a writer prompt's chunks, {i: text} ("chunk <i> sha256 <hex>:" then the text)
export function writerChunksOf(prompt) {
  const out = {};
  for (const m of String(prompt).matchAll(/^chunk (\d+) sha256 ([0-9a-f]{64}):\n([A-Za-z0-9+/=]*)$/gm)) out[Number(m[1])] = m[3];
  return out;
}
// the writer stub: the chunks land in CHUNK_STORE under the prompt's chunk_dir; mut(i, text) may change one
export function chunkWriterStub(mut) {
  return (prompt) => {
    const dir = inputsOf(prompt).chunk_dir;
    const got = writerChunksOf(prompt);
    const files = CHUNK_STORE.get(dir) || {};
    for (const [i, t] of Object.entries(got)) {
      const v = mut ? mut(Number(i), t) : t;
      if (v === null) delete files[i];
      else files[i] = v;
    }
    CHUNK_STORE.set(dir, files);
    return { status: "ok", reason: "written", written: Object.keys(got).map(Number) };
  };
}
// the commit prompt's chunk sha256 list (the plan_ref_write command's last argument)
export function commitShasOf(prompt) {
  const m = /plan_ref_write\.py'(?: '[^']*'){7} '(\[[^']*\])'/.exec(String(prompt));
  return m ? JSON.parse(m[1]) : null;
}
// what plan_ref_write finds in the chunk dir: {bad: [<i>...], content}
export function writtenRefOf(prompt) {
  const shas = commitShasOf(prompt);
  if (!shas) return { bad: [], content: chunkedContentOf(prompt) };
  const files = CHUNK_STORE.get(inputsOf(prompt).chunk_dir) || {};
  const bad = shas.filter((e) => typeof files[e.i] !== "string" || sha256(files[e.i]) !== e.sha256).map((e) => e.i);
  return { bad, content: bad.length ? null : Buffer.from(shas.map((e) => files[e.i]).join(""), "base64").toString("utf8") };
}
// the sealed bytes the writer prompts of a run carried, decoded (null: no writer ran)
export function writersContentOf(out) {
  const all = {};
  for (const c of out.calls) if (/^infra:plan-chunks/.test(c.label)) Object.assign(all, writerChunksOf(c.prompt));
  const n = Object.keys(all).length;
  if (!n) return null;
  return Buffer.from(Array.from({ length: n }, (_, i) => all[i]).join(""), "base64").toString("utf8");
}

// One entry of the plan-ref reader's output, as the real program prints it.
export function refEntry(name, target, content) {
  return { name, tag_sha: "7".repeat(40), type: "tag", target, target_type: "commit", sha256: sha256(content), content };
}

// The plan refs of task y42 in the store: refs/fleet/y42/plan targets
// store.__planHead (PC when unset; null means no ref), and every earlier
// plan ref is kept as refs/fleet/y42/plan-<n>. store[<commit>] is the tag
// message whose target is that commit.
export function planRefsOf(store, taskId) {
  const out = [];
  const t = taskId || store.__task || "y42";
  const head = "__planHead" in store ? store.__planHead : PC;
  if (head && store[head] !== undefined) out.push(refEntry("refs/fleet/" + t + "/plan", head, store[head]));
  (store.__archived || []).forEach((h, i) => out.push(refEntry("refs/fleet/" + t + "/plan-" + (i + 1), h, store[h])));
  return out;
}

// commit-plan stub: the commit holds only plan_path; the sealed ref becomes
// the tag message at refs/fleet/y42/plan (an earlier one is archived).
export function commitStub(store, head, planSha) {
  return (prompt) => {
    // 6.3.4 (2176): the chunks are files the writer steps wrote; the program checks each against its sha256
    const w = writtenRefOf(prompt);
    if (w.bad.length) return { status: "failed", reason: "bad chunks", bad_chunks: w.bad };
    const c = w.content;
    if (c == null) return { status: "failed", reason: "no ref content in the prompt" };
    CHUNK_STORE.delete(inputsOf(prompt).chunk_dir);
    const prev = "__planHead" in store ? store.__planHead : null;
    if (prev && prev !== head) (store.__archived || (store.__archived = [])).push(prev);
    store[head] = c;
    store.__planHead = head;
    store.__task = inputsOf(prompt).task_id;
    // 4.0.0: what the verify step reads back (6.0.0: the plan commit is off the branch, on plan_base)
    const i = inputsOf(prompt);
    // a re-plan worktree (no branch) sits on the plan commit it replaces
    store.__commit = { head, planSha, planPath: i.plan_path, worktree: i.worktree, base: i.plan_base, wtHead: i.branch ? i.plan_base : prev };
    const plan_file = i.worktree.replace(/\/+[^/]+\/*$/, "") + "/plan/" + i.plan_path;
    return { status: "ok", reason: "committed", plan_commit: head, plan_base: i.plan_base, tag_sha: "7".repeat(40), reused: false, plan_file, dirty: [] };
  };
}

// 4.0.0 (1993): the read-only verify step after commit-plan: the three
// programs' outputs over the store the commit stub wrote.
export function verifyStub(store) {
  return (prompt) => {
    const i = inputsOf(prompt);
    const c = store.__commit || {};
    const refs = planRefsOf(store, i.task_id).map((e) => {
      const o = { ...e };
      delete o.content;
      return o;
    });
    return {
      status: "ok",
      reason: "verified",
      plan_files: { head: c.wtHead || c.base || null, commit: c.head || null, parent: c.base || null, files: [i.plan_path], args: [i.worktree, i.plan_commit], dsn_paths: [] },
      plan_hash: { plan_sha256: c.planSha || null, blob: PBLOB },
      plan_ref: { refs },
    };
  };
}

// ---------------------------------------------------------------- 4.0.0 (1993): shipped programs
//
// The programs ship as files under plugins/max/scripts/; the harness gives
// each stubbed program output the self-hash the shipped file prints, so the
// script's own check (its PROGRAM_SHA256 table entry, 4.0.1) meets the file's. A stub that
// names a program, or a __raw stub, is left alone.
export const SCRIPTS_SRC = join(HERE, "..", "scripts");
export const SCRIPTS_DIR = "/home/u/.claude/plugins/cache/mkt/max/9.0.29/scripts";
const GEN = await import(join(SCRIPTS_SRC, "gen.mjs"));
// [[program name, sha256 the workflow's PROGRAM_SHA256 table holds]] (4.0.1)
export const PROGRAMS = Object.entries(GEN.programs(SOURCE));
// 5.0.0 (R3): the shared prompt files (roles/_shared/<name>.md) and the roles that read them
export const SHARED_PIN = GEN.shared(SOURCE);
export const SHARED_FOR_ROLE = { "scope-and-plan": "test-cmd-allowlist", "plan-audit": "test-cmd-allowlist" };
export function programTableSha(name) {
  const hit = PROGRAMS.find(([n]) => n === name);
  assert.ok(hit, name);
  return hit[1];
}
// the text of the shipped program scripts/<name>.py, without its final newline
// (4.0.1: the files are the source; the workflow embeds no program text)
export function programText(name) {
  const body = readFileSync(join(SCRIPTS_SRC, name + ".py"), "utf8");
  assert.ok(body.endsWith("\n"), name + ".py ends with a newline");
  return body.slice(0, -1);
}
// the program as the 4.0.0 marker extraction returned it: no leading newline
function programBody(name) {
  return programText(name).replace(/^\n/, "");
}
// [[the 4.0.0 constant name, program body]] of every shipped program, and
// their text one after another: what tests searched the workflow source for
// before 4.0.1 moved the programs out of it
export const PROGRAM_BODIES = PROGRAMS.map(([n]) => [n.toUpperCase() + "_PY", programBody(n)]);
export const PROGRAMS_TEXT = PROGRAM_BODIES.map(([, b]) => b).join("\n");
// the sha256 of the shipped FILE (not of the table entry): the cross-check
export function programSha(name) {
  return sha256(readFileSync(join(SCRIPTS_SRC, name + ".py"), "utf8"));
}
// A shell-quoted word.
export function shq(v) {
  return "'" + String(v).replace(/'/g, "'\\''") + "'";
}
// 4.0.0: the shell command a test runs to write a sealed plan ref (or a run
// state) for real, through the shipped chunk writer, as the agents do (chunks
// in <dirname(wt)>/scratch). It prints `<head> <tag object>` like the 3.x command.
let refWrites = 0;
function chunkWriteCmd(program, wt, target, json, outKey, extra = [], headKey = "head") {
  const msg = json + "\n";
  const b64 = Buffer.from(msg, "utf8").toString("base64");
  const dir = join(dirname(wt), "scratch", "chunks-test-" + process.pid + "-" + ++refWrites);
  const chunks = [];
  for (let i = 0; i < b64.length; i += 4000) chunks.push(b64.slice(i, i + 4000));
  const shas = chunks.map((c, i) => ({ i, sha256: sha256(c) }));
  return (
    "set -o pipefail; mkdir -p " + shq(dir) + " && " +
    chunks.map((c, i) => "printf '%s' " + shq(c) + " > " + shq(dir + "/" + i + ".b64")).join(" && ") +
    " && python3 -I " + [join(SCRIPTS_SRC, program + ".py"), wt, target].map(shq).concat(extra, [dir, String(chunks.length), sha256(msg), JSON.stringify(shas)].map(shq)).join(" ") +
    " | python3 -I -c 'import json, sys; o = json.load(sys.stdin); print(o[\"" + headKey + "\"], o[\"" + outKey + "\"])'"
  );
}
// 6.0.0 (ledger 2042): the program seals <plan_path> (written when absent) as a plan
// commit on HEAD, off the branch; it prints the plan commit and the tag object
export function planRefWriteCmd(wt, taskId, json, planPath = "docs/plans/x.md") {
  const f = join(wt, planPath);
  // 8.0.1 (#76): plan_ref_write seals only a doc that hashes to the message's plan_sha256. A reader
  // fixture whose message names another sha (a stub PSHA, none) is written with plain git instead: the
  // same plan commit on HEAD and tag object, no hook, no plan-N rotation; the doc leaves the worktree
  let want = null;
  try {
    want = JSON.parse(json).plan_sha256;
  } catch {}
  const prep = "mkdir -p " + shq(dirname(f)) + " && { [ -f " + shq(f) + " ] || printf '# plan\\n' > " + shq(f) + "; } && base=$(git -C " + shq(wt) + " rev-parse HEAD) && ";
  if (want === sha256(existsSync(f) ? readFileSync(f, "utf8") : "# plan\n")) return prep + chunkWriteCmd("plan_ref_write", wt, taskId, json, "tag_sha", ['"$base"', shq(planPath)], "plan_commit");
  const g = "git -c core.hooksPath=/dev/null -C " + shq(wt) + " ";
  const idx = join(dirname(wt), "raw-plan-index-" + process.pid + "-" + ++refWrites);
  const ig = "GIT_INDEX_FILE=" + shq(idx) + " " + g;
  const who = "GIT_AUTHOR_NAME=fleet GIT_AUTHOR_EMAIL=fleet@localhost GIT_COMMITTER_NAME=fleet GIT_COMMITTER_EMAIL=fleet@localhost ";
  return (
    prep + "blob=$(" + g + "hash-object -w --no-filters " + shq(f) + ") && " + ig + "read-tree \"$base\" && " + ig + "update-index --add --cacheinfo \"100644,$blob," + planPath + "\" && tree=$(" + ig + "write-tree) && rm -f " + shq(idx) +
    " && pc=$(" + who + g + "commit-tree \"$tree\" -p \"$base\" -m " + shq("plan(" + taskId + ")") + ") && tag=$(printf 'object %s\\ntype commit\\ntag fleet-plan\\ntagger fleet <fleet@localhost> 0 +0000\\n\\n%s' \"$pc\" " + shq(json + "\n") + " | " + g + "mktag) && " +
    g + "update-ref " + shq("refs/fleet/" + taskId + "/plan") + " \"$tag\" && rm -f " + shq(f) + " && echo \"$pc $tag\""
  );
}
export function stateWriteCmd(wt, stateRef, json) {
  return chunkWriteCmd("state_write", wt, stateRef, json, "state_sha");
}
export function programOf(name) {
  return { name, sha256: programSha(name) };
}
// 7.4.0 (#36 B5): a cap lift is observable only when the hard RLIMIT_AS is above the
// programs' 1 GiB cap (at or under it, soft equals hard even when capped). Returns false,
// or the skip message naming the hard limit. FLEET_TEST_HARD_AS (bytes) forces a value.
export const LIFT_FLOOR = 1 << 30;
export function hardAs(env = process.env) {
  if (env.FLEET_TEST_HARD_AS) return Number(env.FLEET_TEST_HARD_AS);
  try {
    const l = readFileSync("/proc/self/limits", "utf8").split("\n").find((x) => x.startsWith("Max address space"));
    const v = l ? l.split(/\s+/)[4] : "unlimited";
    return v === "unlimited" ? Infinity : Number(v);
  } catch {
    return Infinity;
  }
}
export function liftSkip(env = process.env, floor = LIFT_FLOOR) {
  const h = hardAs(env);
  return h <= floor ? "hard RLIMIT_AS is " + h + " bytes (at or under " + floor + "): the cap lift cannot be observed" : false;
}
// 4.0.0 security review: the preflight probe's output lines for a scripts dir.
// over: {home, hits: [{hit, real, symlink, roles_real, roles_symlink}],
// sums: {name: sha|undefined}, roleSums: {file name: sha|undefined}, extra: [lines]}
// 5.0.0 (R1): each hit's sibling roles dir and the sha256sum of its files
// (the scenario's ROLE_SHA256 inside runOne, the shipped files otherwise).
export const CUR_ROLES = { table: null };
export function roleFileSums() {
  const t = CUR_ROLES.table || Object.fromEntries(ROLE_NAMES.map((r) => [r, sha256(ROLE_TEXT[r])]));
  const out = Object.fromEntries(Object.entries(t).map(([r, v]) => [r + ".md", v]));
  for (const [n, v] of Object.entries(SHARED_PIN)) out["_shared/" + n + ".md"] = v;
  return out;
}
export function scriptsProbe(over = {}) {
  const home = "home" in over ? over.home : "/home/u";
  const hits = over.hits || [{ hit: SCRIPTS_DIR }];
  const lines = ["home=" + home];
  for (const h of hits) {
    lines.push("hit=" + h.hit);
    if (h.real !== null) lines.push("real=" + ("real" in h ? h.real : h.hit));
    lines.push("symlink=" + (h.symlink || "no"));
    const rd = h.hit.replace(/\/scripts$/, "") + "/roles";
    if (h.roles_real !== null) lines.push("roles_real=" + ("roles_real" in h ? h.roles_real : rd));
    lines.push("roles_symlink=" + (h.roles_symlink || "no"));
  }
  if (hits.length === 1) {
    const hl = [];
    const sums = Object.assign(Object.fromEntries(PROGRAMS.map(([n]) => [n, programSha(n)])), over.sums || {});
    for (const [n, v] of Object.entries(sums)) if (v !== undefined) hl.push(v + "  " + hits[0].hit + "/" + n + ".py");
    const rd = hits[0].hit.replace(/\/scripts$/, "") + "/roles";
    const rs = Object.assign(roleFileSums(), over.roleSums || {});
    for (const [f, v] of Object.entries(rs)) if (v !== undefined) hl.push(v + "  " + rd + "/" + f);
    lines.push(...hl);
  }
  // 8.0.2 (#77): the probe's own sha256 of every line it printed (over.digest: a string in its place, null for none)
  const out = lines.concat(over.extra || []);
  if (over.digest !== null) out.push("probe_sha=" + (typeof over.digest === "string" ? over.digest : probeSha(out)));
  return out;
}
export const probeSha = (lines) => sha256(lines.join("\n") + "\n");
// the probe command a preflight prompt carries
export async function PREFLIGHT_PROBE() {
  const o = await runOne(happy(), ARGS);
  const m = /as one Bash call: (bash -c '[^\n]*')\n/.exec(o.calls[0].prompt);
  assert.ok(m, "the preflight prompt carries the probe");
  return m[1];
}
// Recomputes every program slot's digest of a result as the program would
// have printed it (a test that forges one field keeps the digest valid, so
// only the check under test can catch it).
export function redigest(label, r, prompt) {
  const hit = PROGRAM_LABELS.find(([re]) => re.test(label));
  for (const [slot, , keys0] of hit ? hit[1] : []) {
    const o = slot ? r[slot] : r;
    if (!o || typeof o !== "object" || !keys0) continue;
    const keys = keys0 === "hasher" ? K(inputsOf(prompt).base_tree ? "hasher:base" : "hasher") : fleetScanKeys(label, keys0, prompt);
    o.digest = sha256(canon(Object.assign(pick(o, keys), { program: o.program })));
  }
  return r;
}
// the sha256 of every shipped program: what a hasher run prints as scripts
// 5.0.7 (ledger 2020): the hasher relays {count, sha256} of that map
export function scriptsSummary(map = allScripts()) {
  return { count: Object.keys(map).length, sha256: sha256(canon(map)) };
}
export function allScripts() {
  return Object.fromEntries(PROGRAMS.map(([n]) => [n, programSha(n)]));
}
// 8.0.0 (#62 B2): the slots of a surfaces step and the step label each part's stub keeps
export const SURFACE_PARTS = [
  ["hook_surface", "infra:hook-surface:"],
  ["ruleset_surface", "infra:ruleset-surface:"],
  ["pr_convention", "infra:pr-convention:"],
  ["changed_defs", "infra:changed-defs:"],
  // 8.5.5 (#108 step 2): the DSN check on the planner's draft (plan surfaces step only)
  ["plan_dsn", "infra:plan-dsn:"],
  // 8.10.5 (#176): the plan's declared runner config (plan surfaces step only)
  ["runner_cfg", "infra:runner-cfg:"],
  // 9.0.28 (yaadgaar #263): the undeclared-tool backstop (a code round's surfaces step, no wraps_tools only)
  ["probe_scan", "infra:probe-scan:"],
];
// [label, [[slot (null: the result itself), program, digest keys (null: no digest)]]]
export const PROGRAM_LABELS = [
  // 8.0.0 (#62 B2): the read-only surface programs of one step, each in its own slot
  [/^infra:surfaces:/, SURFACE_PARTS.map(([slot]) => [slot, slot, K(slot)])],
  [/^preflight$/, [["path_check", "path_check", K("path_check")], ["session_project", "session_project", K("session_project")], ["workflow_shadow", "workflow_shadow", K("workflow_shadow")]]],
  // 8.0.0 (G3): the held-out store write (read lazily)
  [/^infra:held-out:write/, [[null, "held_out", PROGRAM_KEYS["held_out:write"] || null]]],
  // 8.0.0 (G2): a code round's gate programs, one slot per gate (read lazily)
  [/^infra:gates:/, [["coverage", "cover_diff", PROGRAM_KEYS["cover_diff"] || null], ["mutation", "mutants", PROGRAM_KEYS["mutants"] || null], ["security_scan", "sec_scan", PROGRAM_KEYS["sec_scan"] || null]]],
  // 9.0.16 (#256): the suite record's own relay (read lazily)
  [/^infra:suite:/, [["suite", "suite_run", PROGRAM_KEYS["suite_run"] || null]]],
  // 9.0.28 (yaadgaar #263): the program compare of the probe's sealed fixtures (read lazily)
  [/^infra:probe-compare:/, [["compare", "scratch_copy", PROGRAM_KEYS["scratch_copy:compare"] || null]]],
  // 9.0.26 (#260): the dep dir baseline (read lazily)
  [/^infra:suite-base$/, [["base", "suite_run", PROGRAM_KEYS["suite_run:baseline"] || null]]],
  [/^infra:path-check:/, [[null, "path_check", K("path_check")]]],
  // 8.9.11 (#125): preflight's census retry relays gate_tools in its own slot; 8.9.20 (#142): so does the census step
  [/^infra:gate-tools:/, [["gate_tools", "gate_tools", K("gate_tools")]]],
  [/^workspace$/, [["remote_url_check", "remote_url", K("remote_url")], ["gh_check", "gh_identity", K("gh_identity")], ["exclude", "exclude_add", PROGRAM_KEYS["exclude_add"] || null]]],
  // 5.0.8 (ledger 2030): a repo the workspace step did not check
  [/^infra:gh-identity:/, [[null, "gh_identity", K("gh_identity")]]],
  [/^hasher:/, [[null, "hasher", "hasher"]]],
  [/^infra:branch-scan$/, [[null, "branch_scan", K("branch_scan")], ["test_db", "test_db_decl", K("test_db_decl")], ["runtime_docs", "runtime_docs", PROGRAM_KEYS["runtime_docs"] || null]]],
  // 4.0.0 (1986)
  [/^infra:load-parked$/, [[null, "parked", K("parked:read")]]],
  // 7.3.0 (#42, #43): read lazily (the module imports while PROGRAM_KEYS lacks the entries)
  [/^infra:load-parked:p\d+/, [[null, "parked", PROGRAM_KEYS["parked:part"] || null]]],
  [/^infra:fleet-branch$/, [[null, "fleet_branch", PROGRAM_KEYS["fleet_branch"] || null]]],
  // 8.0.1 (#76)
  [/^infra:run-lock:release$/, [[null, "parked", PROGRAM_KEYS["parked:release"] || null]]],
  [/^infra:run-lock:rerun$/, [[null, "parked", PROGRAM_KEYS["parked:rerun"] || null]]],
  [/^infra:run-lock$/, [[null, "parked", PROGRAM_KEYS["parked:claim"] || null]]],
  // 5.0.2 (ledger 2004): the park program moves the draft
  [/^infra:park-plan/, [["park", "parked", K("parked:park")], ["findings_write", "parked", K("parked:write")]]],
  [/^infra:unpark-plan$/, [[null, "parked", K("parked:unpark")]]],
  // 8.10.21 (ADR-1761): sections mode (read lazily)
  [/^infra:stage-plan/, [["plan_hash", "plan_hash", PROGRAM_KEYS["plan_hash:sections"] || null]]],
  [/^infra:format-tests:/, [[null, "format_files", K("format_files")]]],
  // 8.9.22 (#150): format-code also runs the clippy check (read lazily)
  [/^infra:format-code:/, [[null, "format_files", K("format_files")], ["clippy", "clippy_check", PROGRAM_KEYS["clippy_check"] || null]]],
  // 8.9.22 (#150): the narrow-edit check after a clippy round
  [/^infra:clippy-lines:/, [["lines", "clippy_check", PROGRAM_KEYS["clippy_check"] || null]]],
  // 5.0.3 (ledger 2010): the DSN precheck after the plan hooks
  [/^infra:format-plan/, [["format", "format_files", K("format_files")], ["dsn_check", "plan_dsn", K("plan_dsn")]]],
  [/^infra:commit-plan/, [[null, "plan_ref_write", K("plan_ref_write")], ["retire", "parked", PROGRAM_KEYS["parked:retire"] || null]]],
  // 7.3.0 (#9)
  [/^infra:purge-bytecode:/, [[null, "purge", PROGRAM_KEYS["purge"] || null]]],
  // 4.0.0 review: dsn_paths, the committed files that hold mysql://
  [/^infra:verify-plan-commit/, [["plan_files", "plan_files", K("plan_files")], ["plan_hash", "plan_hash", PROGRAM_KEYS["plan_hash:sections"] || null], ["plan_ref", "plan_ref", null]]],
  [/^infra:load-ref/, [[null, "plan_ref", null]]],
  [/^infra:verify-plan$/, [[null, "verify_since", K("verify_since")], ["plan_hash", "plan_hash", PROGRAM_KEYS["plan_hash:sections"] || null], ["test_db", "test_db_decl", K("test_db_decl")], ["runtime_docs", "runtime_docs", PROGRAM_KEYS["runtime_docs"] || null]]],
  [/^infra:read-state$/, [[null, "read_state", K("read_state")]]],
  [/^infra:state:/, [[null, "state_write", K("state_write")]]],
  [/^infra:tf-gate:/, [[null, "tf_gate", K("tf_gate")]]],
  [/^infra:remote-head:/, [[null, "remote_head", K("remote_head")]]],
  [/^infra:fleet-scan:/, [[null, "fleet_scan", K("fleet_scan")]]],
  // 7.2.0 (L2178): the inline relay, the file-mode summary and the read pages are mutually exclusive;
  // the new keys are read lazily so the module imports while PROGRAM_KEYS lacks the entries
  [/^infra:callers(?!.*:(file|read)(:|$))/, [[null, "callers", K("callers")]]],
  [/^infra:callers(:[a-z0-9-]+)*:file(:(digest|args)-retry)?$/, [[null, "callers", PROGRAM_KEYS["callers:file"] || null]]],
  [/^infra:callers(:[a-z0-9-]+)*:read:(all|auto|paths):[0-9]+(:(digest|args)-retry)?$/, [[null, "callers", PROGRAM_KEYS["callers:read"] || null]]],
  // 7.4.0 (#9): push.py pushes and probes
  [/^infra:push(:p\d+)?$/, [[null, "push", K("push:push")]]],
  [/^infra:push-probe$/, [[null, "push", K("push:probe")]]],
  [/^infra:hook-surface:/, [[null, "hook_surface", K("hook_surface")]]],
  // 6.0.0 (ledger 2041)
  [/^infra:ruleset-surface:/, [[null, "ruleset_surface", K("ruleset_surface")]]],
  // 6.0.0 (ledger 2033)
  [/^infra:policy(:plan)?$/, [[null, "policy", K("policy")]]],
  // 6.0.0 (ledger 2044)
  [/^infra:pr-stats/, [[null, "pr_body_block", K("pr_body_block")]]],
  // 7.1.0 (L2145): the script-written test block; the keys are read lazily so the module imports while PROGRAM_KEYS lacks the entry
  [/^infra:pr-tests/, [[null, "pr_test_block", PROGRAM_KEYS["pr_test_block"] || null]]],
  // 6.0.0 (ledgers 2045, 2034)
  [/^infra:pr-ready/, [[null, "pr_state", K("pr_state:ready")]]],
  [/^infra:pr-merge/, [[null, "pr_state", K("pr_state:merge")]]],
  [/^infra:pr-update/, [[null, "pr_state", K("pr_state:update")]]],
  [/^infra:ci-rerun/, [[null, "pr_state", K("pr_state:rerun")]]],
  [/^infra:ci-logs/, [[null, "pr_state", K("pr_state:logs")]]],
  [/^infra:pr-view/, [[null, "pr_state", K("pr_state:view")]]],
  // 8.9.15 (#131, #130): read lazily (the module imports while PROGRAM_KEYS lacks the entry)
  [/^infra:pr-body/, [[null, "pr_state", PROGRAM_KEYS["pr_state:body"] || null]]],
  [/^infra:pr-fetch/, [[null, "pr_state", K("pr_state:fetch")]]],
  [/^infra:fleet-cleanup/, [[null, "pr_state", K("pr_state:cleanup")]]],
  [/^infra:orch-scan/, [[null, "orch_scan", K("orch_scan")]]],
  [/^infra:ci-watch:/, [[null, "ci_watch", K("ci_watch")]]],
  [/^infra:review-paths:/, [[null, "review_paths", K("review_paths")]]],
  // 9.0.11 (#118): hasher.py page mode
  [/^infra:page:/, [[null, "hasher", PROGRAM_KEYS["hasher:page"] || null]]],
  // 4.0.0 review: the hook ids feed G2 and carry a digest
  [/^infra:precommit-ids/, [[null, "precommit_ids", K("precommit_ids")]]],
  [/^infra:check-scripts/, [[null, "script_check", K("script_check")]]],
  // 4.0.0 (1981)
  [/^infra:db-up/, [["sweep", "db_sweep", K("db_sweep")], ["up", "db_up", K("db_up")]]],
  [/^infra:db-down$/, [["down", "db_down", K("db_down")]]],
  // 5.0.7 (ledger 2020): the capped list of changed hasher keys
  [/^infra:hash-diff:/, [[null, "hash_diff", K("hash_diff")]]],
  // 5.0.6 (ledger 2019): the per-role build dirs
  // 8.0.0 (#62 B1): a reset runs the PATH check in the same agent
  [/^infra:build-reset:/, [[null, "build_dir", K("build_dir:reset")], ["path_check", "path_check", K("path_check")]]],
  [/^infra:build-clean$/, [[null, "build_dir", K("build_dir:clean")]]],
  // 8.10.32 (yaadgaar #206): the uv cache warm's lock check (read lazily)
  [/^infra:uv-warm$/, [["lock_check", "uv_lock_check", PROGRAM_KEYS["uv_lock_check"] || null]]],
];
// 6.1.0 D6: fleet_scan.py prints base (in its digest) only when it was given one
function fleetScanKeys(label, keys0, prompt) {
  return /^infra:fleet-scan:/.test(label) && keys0 && inputsOf(prompt).base ? K("fleet_scan:base") : keys0;
}
function pick(o, keys) {
  const x = {};
  for (const k of keys) x[k] = o[k] === undefined ? null : o[k];
  return x;
}
// Gives each program output of a stub result its self-hash. A digest the stub
// computed without one (a valid 3.x digest) is recomputed with it; a digest
// that was wrong stays wrong; a missing one is computed.
// 8.0.1 (#76): the run lock programs (parked.py claim|release) echo their args
export function lockOut(prompt, over) {
  const m = /parked\.py' '(claim|release|rerun)' '([^']*)' '([^']*)' '([^']*)'(?: '([^']*)')?/.exec(prompt);
  const args = m[1] === "claim" ? [m[2], m[3], m[4], m[5]] : [m[2], m[3], m[4]];
  const lock = m[2] + "/.git/fleet/locks/" + m[3] + ".json";
  // 8.9.0 (#108 step 6): rerun marks a fresh marker by default
  const base =
    m[1] === "claim" ? { claimed: true, again: false, stale: null, held_by: null, lock } : m[1] === "rerun" ? { marked: true, blocked: null, held_by: null, marker: m[2] + "/.git/fleet/reruns/" + m[3] + ".json" } : { released: true, absent: false, held_by: null, lock };
  return Object.assign({ status: "ok", reason: m[1] }, base, over || {}, { args: (over && over.args) || args });
}
// 8.5.6 (#108 step 3): parked.py unpark <worktree> <plan path> <scratch> <run> <sha256>
export function unparkOut(prompt, over) {
  const m = /parked\.py' 'unpark' '([^']*)' '([^']*)' '([^']*)' '([^']*)' '([^']*)'/.exec(prompt);
  return Object.assign({ status: "ok", reason: "unparked", sha256: m[5], args: m.slice(1, 6) }, over || {});
}
export const CUR_SCRIPT = { s: null };
function stagedShaOf(label) {
  const sfx = /^infra:format-plan(.*?)(:audit-fix(-[0-9]+)?)?$/.exec(label)[1];
  const st = CUR_SCRIPT.s && CUR_SCRIPT.s["infra:stage-plan" + sfx];
  const o = Array.isArray(st) ? st[0] : st;
  return o && typeof o === "object" ? (o.plan_hash ? o.plan_hash.plan_sha256 : o.plan_sha256) : PSHA;
}
export function fillPrograms(label, r, prompt) {
  if (!r || typeof r !== "object") return r;
  const isPre = label === "preflight";
  // 8.5.0 (#105 OB7): the intake relay field is required; a stub of any status with no own relay key reports none
  if ((label === "intake" || label === "intake:rulings") && !Object.prototype.hasOwnProperty.call(r, "relay")) r.relay = { kind: "none", text: "" };
  if (!isPre && r.status !== "ok") return r;
  if (isPre) {
    if (!("scripts_dir" in r)) r.scripts_dir = SCRIPTS_DIR;
    if (!("scripts_probe" in r)) r.scripts_probe = scriptsProbe();
  }
  // flat 3.x stub fields become the program outputs the prompt asks for
  if (/^infra:stage-plan/.test(label) && !("plan_hash" in r) && "plan_sha256" in r) r.plan_hash = { plan_sha256: r.plan_sha256, blob: null };
  if (/^infra:verify-plan$/.test(label)) {
    if (!("plan_hash" in r) && "plan_sha256" in r) r.plan_hash = { plan_sha256: r.plan_sha256, blob: PBLOB };
  }
  // 6.0.0 security review: plan_hash echoes its args (the prompt's)
  if (r.plan_hash && typeof r.plan_hash === "object" && !("args" in r.plan_hash) && !("digest" in r.plan_hash)) {
    const i = inputsOf(prompt);
    r.plan_hash.args = /^infra:stage-plan/.test(label) ? [i.worktree, "", i.plan_path, "sections"] : /^infra:verify-plan-commit/.test(label) ? [i.worktree, i.plan_commit, i.plan_path, "sections"] : [i.main_worktree, i.plan_commit, i.plan_path, "sections"];
  }
  // 8.10.21 (ADR-1761): the sections a stub gives none of: the scenario's __sections (an object, or a function of the label), else none
  if (/^infra:(stage-plan|verify-plan-commit|verify-plan$)/.test(label) && r.plan_hash && typeof r.plan_hash === "object" && !("open_decisions_count" in r.plan_hash) && !("digest" in r.plan_hash)) {
    const sec = CUR_SCRIPT.s && CUR_SCRIPT.s.__sections;
    const o = typeof sec === "function" ? sec(label) : sec;
    // 9.0.23 (security review of #265): a scenario's sections with no mention flag or heading count get the defaults
    Object.assign(r.plan_hash, { open_decisions_mention: false, open_decisions_headings: 1, version_bump_only_eligible: false, version_bump_from: null, version_bump_to: null }, o || { open_decisions_count: 0, open_decisions_unknown: null, open_decisions: "None.", non_goals: null, truncated: false });
  }
  if (/^infra:verify-plan$/.test(label)) {
  }
  // 5.0.3 (ledger 2010): a format-plan stub with no dsn_check finds no DSN
  if (/^infra:format-plan/.test(label) && !("dsn_check" in r)) {
    const i = inputsOf(prompt);
    r.dsn_check = { holds: false, lines: [], args: [i.worktree, i.plan_path] };
  }
  // 8.0.1 (#76): plan_dsn hashes the doc the audit reads: the scenario's stage-plan sha (of the same suffix)
  if (/^infra:format-plan/.test(label) && r.dsn_check && typeof r.dsn_check === "object" && !("plan_sha256" in r.dsn_check)) r.dsn_check.plan_sha256 = stagedShaOf(label);
  // 7.3.0 (#9): a format-plan stub with no format result: the plan-mode hooks passed with no change
  if (/^infra:format-plan/.test(label) && !("format" in r)) {
    const i = inputsOf(prompt);
    r.format = { ran: true, note: "ran pre-commit run --files in a scratch checkout of HEAD", runs: 1, stable: true, files: [i.plan_path], changed: [], refused: [], purged: 0, purged_paths: [], frozen_changed: [], frozen_map: null, hook_failed: false, hook_failures: [], hook_head: "", hook_sha256: "", hook_timeout: [], fix_timeout: false, unknown_hooks: [], base_red: [], checked_hooks: [], default_hooks: [], check_notes: [] };
  }
  // 7.3.0 (#9): a workspace stub with no exclude relay added nothing; a commit-plan stub with a retire step moved the folder
  if (label === "workspace" && !("exclude" in r)) r.exclude = { added: [], exclude: "/r/.git/info/exclude", args: excludeArgsOf(prompt) };
  if (/^infra:commit-plan/.test(label) && !("retire" in r) && /parked\.py' 'retire'/.test(prompt)) {
    const m = /parked\.py' 'retire' '([^']*)' '([^']*)'/.exec(prompt);
    r.retire = { moved: true, args: [m[1], m[2]] };
  }
  // 7.3.0 (#9): purge.py echoes its worktree
  if (/^infra:purge-bytecode:/.test(label) && !("args" in r)) r.args = [/purge\.py' '([^']*)'/.exec(prompt)[1]];
  // 8.10.23 (#196): a test_db stub with no ci_db read no CI files: null with no declaration, else an empty read (unknown)
  if (/^infra:(branch-scan|verify-plan)$/.test(label) && r.test_db && typeof r.test_db === "object" && !("ci_db" in r.test_db))
    r.test_db.ci_db = r.test_db.decl ? { files: [], images: [], calls: [], skipped: [], unparsed: [] } : null;
  // 8.10.36 (#199): a test_db stub with no ci_tests read no CI files (unknown: no ask)
  if (/^infra:(branch-scan|verify-plan)$/.test(label) && r.test_db && typeof r.test_db === "object" && !("ci_tests" in r.test_db))
    r.test_db.ci_tests = { files: [], runs: [], calls: [], skipped: [], truncated: false };
  const hit = PROGRAM_LABELS.find(([re]) => re.test(label));
  if (!hit) return r;
  for (const [slot, name, keys0] of hit[1]) fillSlot(slot ? r[slot] : r, name, keys0, label, prompt);
  return r;
}
// 9.0.28 (yaadgaar #263): the args of the prompt's probe_scan.py command, and its output (a miss unless over says)
export function probeScanArgs(prompt) {
  const m = /probe_scan\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
export function probeScanOut(prompt, over) {
  return Object.assign({ status: "ok", reason: "read", hits: 0, scanned: 0, oversize: 0, langs: {}, error: null, args: probeScanArgs(prompt) }, over || {});
}
// one program output of a stub result (8.0.0 #62 B2: a part of a surfaces step too)
function fillSlot(o, name, keys0, label, prompt) {
  if (!o || typeof o !== "object" || "program" in o) return;
  // a 3.x stub digest covers the keys bar the hasher's scripts
  const keys = keys0 === "hasher" ? K(inputsOf(prompt).base_tree ? "hasher:base" : "hasher").filter((k) => k !== "scripts") : fleetScanKeys(label, keys0, prompt);
  const was = keys && typeof o.digest === "string" ? o.digest : null;
  const valid3 = was !== null && was === sha256(canon(pick(o, keys)));
  o.program = programOf(name);
  // the sha256sum line the same Bash call printed (4.0.0 security review)
  if (!("file_sha256" in o)) o.file_sha256 = programSha(name);
  // every hasher run hashes the shipped programs beside it
  const extra = keys0 === "hasher" ? { scripts: "scripts" in o ? o.scripts : (o.scripts = scriptsSummary()) } : {};
  if (keys && (was === null || valid3)) o.digest = sha256(canon(Object.assign(pick(o, keys), extra, { program: o.program })));
}

// 7.4.0 (#9): the args of the prompt's push.py command (push or probe mode)
export function pushArgsOf(prompt) {
  const m = /push\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
// 8.10.32 (#206): the args of the prompt's uv_lock_check.py command
export function uvLockArgsOf(prompt) {
  const m = /uv_lock_check\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
// 8.10.32 (#206): the args uv_lock_check.py prints for that command: the worktree and the sha256 of the env JSON
export function uvLockOutArgs(prompt) {
  const a = uvLockArgsOf(prompt);
  return a.length === 2 ? [a[0], sha256(a[1])] : a;
}
// 8.0.0 (G3): the args of the prompt's held_out.py command (mode dropped), and a write that keeps every example
export function heldOutArgsOf(prompt) {
  const m = /held_out\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")).slice(1) : [];
}
export function heldOutOut(prompt, over) {
  const ex = JSON.parse(chunkedContentOf(prompt)).examples;
  const per = {};
  for (const e of ex) per[e.criterion_id] = (per[e.criterion_id] || 0) + 1;
  return Object.assign({ status: "ok", reason: "stored", sha256: sha256("salt" + JSON.stringify(ex)), count: ex.length, per_criterion: per, dropped: [], args: heldOutArgsOf(prompt) }, over);
}
// 8.0.0 (G2): the args of the prompt's cover_diff.py command, and its output (default: no coverage tool)
export function coverArgsOf(prompt) {
  const m = /cover_diff\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
// 8.0.0 (G5): the mutants.py slot (same args as cover_diff); default: tool absent, not_run
export function mutOut(prompt, over) {
  // 8.9.7 (#110): mutants gets cover_diff's first 6 args (cover_diff's 7th is the census tier)
  return Object.assign({ status: "not_run", reason: "tool absent: no mutation run", killed: 0, survived: [], not_run: 0, budget_hit: false, args: coverArgsOf(prompt).slice(0, 6) }, over);
}
// 8.0.0 (G7): the sec_scan.py slot; default: no container runtime, always-on checks only, nothing found
export function secOut(prompt, over) {
  const m = /sec_scan\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  const args = m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
  return Object.assign({ status: "partial", reason: "container scan not run: no container runtime (podman or docker); always-on checks only", findings: [], args }, over);
}
// 9.0.16 (#256): the args of the prompt's suite_run.py command, and a green record of their tree (no default slot:
// a gates stub without it relays no record, and the code judge runs the suite)
export function suiteArgsOf(prompt) {
  const m = /suite_run\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
export function suiteOut(prompt, over) {
  const args = suiteArgsOf(prompt);
  // 9.0.26 (#260): no dep dir mounted by default
  return Object.assign({ status: "ran", reason: "exit 0", tree: args[1] || null, exit_code: 0, timed_out: false, passed: 12, failed: 0, errors: null, deps: { digest: "0".repeat(64), mounted: [], skipped: [] }, args }, over);
}
// 8.9.22 (#150): the clippy_check.py slot; default: no clippy hook in the config, not_run
export function clippyArgsOf(prompt) {
  const m = /clippy_check\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
}
export function clippyOut(prompt, over) {
  return Object.assign({ status: "not_run", reason: "no hook id with clippy in .pre-commit-config.yaml at HEAD", findings: [], args: clippyArgsOf(prompt) }, over);
}
export function coverOut(prompt, over) {
  return Object.assign({ status: "not_run", reason: "no coverage tool: coverage is not on PATH", findings: [], args: coverArgsOf(prompt) }, over);
}
// 7.3.0 (#9): the args of the workspace prompt's exclude_add.py command
export function excludeArgsOf(prompt) {
  const m = /exclude_add\.py'((?: '[^']*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [];
}
// load-ref stub: the plan-ref reader over the store, in the prompt's mode
// (2.1.5): no content in the entries; "part" (6.3.4) adds one part of the
// plan ref's message in pieces of at most 1000 characters.
export function loadStub(store) {
  return (prompt) => {
    const inp = inputsOf(prompt);
    const all = planRefsOf(store, inp.task_id);
    const refs = all.map((e) => {
      const o = { ...e };
      delete o.content;
      return o;
    });
    const r = { status: "ok", reason: "read", refs };
    // 6.3.4 (2176): one part of PART_CHARS code points, in chunks of 1000
    if (inp.mode === "part") {
      const e = all.find((x) => x.name === inp.plan_ref);
      if (e && typeof e.content === "string") Object.assign(r, partOut(e.content, inp.part));
    }
    return r;
  };
}

// 6.3.4 (2176): plan_ref.py part mode: {part: {index, count, sha256}, chunks}
export const PART_CHARS = 8000;
export function partOut(content, k) {
  const cps = [...content];
  const count = Math.max(1, Math.ceil(cps.length / PART_CHARS));
  const part = cps.slice(k * PART_CHARS, (k + 1) * PART_CHARS);
  const chunks = [];
  for (let i = 0; i < part.length; i += CHUNK) chunks.push(part.slice(i, i + CHUNK).join(""));
  return { part: { index: k, count, sha256: sha256(part.join("")) }, chunks };
}

// commit-step stub: hooks pass; the commit holds exactly the judged tree.
export function commitStepStub(m, live) {
  return (prompt) => {
    const code = inputsOf(prompt).code_tree;
    // 7.4.0 (#61): a commit on an open PR's head reports its parent
    const parent = inputsOf(prompt).parent;
    if (live) Object.assign(live, { head: CSHA(m), tree: code });
    return {
      ...(parent ? { parent } : {}),
      status: "ok",
      reason: "committed",
      commit_result: "committed",
      staged_tree: code,
      worktree_tree: code,
      head: CSHA(m),
      head_tree: code,
    };
  };
}

// The ledger call intake reports for a brief: read_task for each yaadgaar source.
export function triedFor(brief) {
  return (brief.sources || []).filter((x) => x.kind === "yaadgaar").map((x) => ({ ledger: "yaadgaar", project: null, call: "read_task(number=" + x.ref + ")", error: null }));
}

// 7.0.0 review F2: the default yaadgaar read (the sealed task, no marker yet) and write-back answers
export function yaadgaarReadOk(prompt) {
  return { status: "ok", reason: "read", results: inputsOf(prompt).tasks.map((t) => ({ key: t.key, status: "ok", id: t.id, number: t.number, version: 3, has_marker: false })) };
}
export function yaadgaarWritten(prompt) {
  return { status: "ok", reason: "written", results: inputsOf(prompt).tasks.map((t) => ({ key: t.key, status: "written" })) };
}

// args.project, of an args object or its JSON text (the workflow parses string args)
function argsProject(args) {
  let a = args;
  if (typeof a === "string") {
    try {
      a = JSON.parse(a);
    } catch {
      a = null;
    }
  }
  return (a && typeof a === "object" && a.project) || null;
}

export function happy(over = {}) {
  // 8.9.15 review of cae63d3: over.planBase, a full plan base sha for the tests that need one (PB is short)
  const pb = over.planBase || PB;
  const fpb = (fp) => ({ head: pb, tree: fp.tree });
  const crit = over.criteria || criteria(2);
  const store = {};
  // the last commit the commit step made: the review's worktree state
  const live = {};
  const reviewState = () => ({ status: "ok", fingerprint: { head: live.head, tree: live.tree } });
  const s = {
    __store: store,
    // 5.0.0 (R1): the scripts and roles probe and the PATH check are filled in
    preflight: {},
    // every role on sonnet (the shipped DISPATCH lines differ; v5_roles runs them)
    __dispatch: Object.fromEntries(ROLE_NAMES.map((k) => [k, "DISPATCH: model=sonnet"])),
    intake: { status: "ok", reason: "resolved", brief: over.brief || BRIEF, tried: over.tried || triedFor(over.brief || BRIEF) },
    // 7.0.0 review F2: the yaadgaar re-read (confirm auto) and write-back steps of the default task
    "intake:rulings": { status: "ok", reason: "re-read", brief: over.brief || BRIEF, tried: over.tried || triedFor(over.brief || BRIEF) },
    "infra:yaadgaar-read": yaadgaarReadOk,
    "infra:yaadgaar-read:ci": yaadgaarReadOk,
    "infra:yaadgaar-writeback": yaadgaarWritten,
    "infra:yaadgaar-writeback:ci": yaadgaarWritten,
    "infra:branch-scan": { status: "ok", reason: "scanned", head: pb, commits: [], refs: [] },
    "infra:stage-plan": { status: "ok", reason: "staged", plan_sha256: PSHA },
    "infra:commit-plan": commitStub(store, PC, PSHA),
    "infra:verify-plan-commit": verifyStub(store),
    "infra:load-ref": loadStub(store),
    "infra:read-state": { status: "ok", reason: "no run-state", exists: false },
    "infra:verify-plan": {
      status: "ok",
      reason: "verified",
      head: pb,
      plan_sha256: PSHA,
      is_ancestor: true,
      commits_since: [],
      plan_touched: [],
      changed_since: [],
      replace_refs: [],
    },
    "infra:push": (prompt) => ({ status: "ok", reason: "pushed", push_result: "ok", remote_head: inputsOf(prompt).approved_sha }),
    workspace: {
      status: "ok",
      reason: "created",
      default_branch: "master",
      base_ref: "B0",
      remote_slug: "o/r",
      remote_url: "git@github.com:o/r.git",
    },
    "role:scope-and-plan": {
      status: "ok",
      reason: "planned",
      artefacts: ["docs/plans/x.md"],
      plan_path: "docs/plans/x.md",
      component: "thing",
      criteria: crit,
      est_diff_lines: 80,
      new_behaviour: true,
      tldr: "add thing",
      plan_diff: ["new plan"],
      fleet_estimate: { criteria: crit.length, agents: 20, rounds: 1 },
      memory_notes: ["planner fact"],
    },
    "role:plan-audit": { status: "ok", reason: "fine", verdict: "approve", routed_findings: [] },
    "hasher:pre-writers:r1": { status: "ok", fingerprint: fpb(FP_PRE) },
    "hasher:post-writers:r1": (prompt) => ({
      status: "ok",
      fingerprint: fpb(FP_TESTS),
      changed: crit.flatMap((c) => c.test_files),
    }),
    "role:fleet-test-judge:r1": {
      status: "ok",
      reason: "good",
      verdict: "approve",
      routed_findings: [],
      checked: [],
      memory_notes: ["judge fact"],
    },
    "hasher:fp-post:test-judge:r1": { status: "ok", fingerprint: fpb(FP_TESTS) },
    "hasher:freeze:f1": { status: "ok", fingerprint: fpb(FP_TESTS), hashes: HASHES },
    "role:fleet-coder:r1": {
      status: "ok",
      reason: "done",
      changed_paths: ["src/x.py"],
      frozen_tests_red_at_start: true,
      suite_result: { command: "pytest", exit_code: 0 },
    },
    "hasher:post-coder:r1": { status: "ok", fingerprint: fpb(FP_K1), hashes: HASHES },
    "role:fleet-code-judge:r1": {
      status: "ok",
      reason: "good",
      verdict: "approve",
      routed_findings: [],
      hash_check: { match: true, mismatched: [] },
      suite_result: { command: "pytest", exit_code: 0 },
    },
    "hasher:fp-post:code-judge:r1": { status: "ok", fingerprint: fpb(FP_K1) },
    "infra:commit:r1": commitStepStub(1, live),
    "infra:commit:r2": commitStepStub(2, live),
    "infra:commit:r3": commitStepStub(3, live),
    "infra:review-paths:v1": { status: "ok", reason: "listed", changed_paths: ["src/x.py", "tests/test_a.py"] },
    "hasher:pre-review:v1": reviewState,
    "role:pr-review:v1": { status: "ok", reason: "clean", verdict: "approve", findings: [], touches_gate: false, checked: ["diff"] },
    "hasher:fp-post:pr-review:v1": reviewState,
    "infra:review-cleanup:v1": { status: "ok", reason: "clean" },
    "role:fleet-pr-opener": {
      status: "ok",
      reason: "opened",
      pr_url: "https://github.com/o/r/pull/7",
      pr_number: 7,
      created: true,
      template_used: ".github/pull_request_template.md",
      gates_not_run_stated: true,
      memory_notes: ["pr fact"],
    },
  };
  for (const c of crit) {
    s["role:fleet-test-writer:" + c.id + ":r1"] = {
      status: "ok",
      reason: "red",
      criterion_id: c.id,
      tests: [],
      files: c.test_files.slice(),
    };
  }
  return Object.assign(s, over.script || {});
}

// The hasher's Python program ships as scripts/hasher.py (4.0.1: no longer
// embedded in the workflow). Run it for real against a scratch git repo.
export function hasherPy() {
  return programBody("hasher");
}

export function sh(cwd, ...cmd) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(cmd.join(" ") + ": " + r.stderr);
  return r.stdout;
}

// mode is kept for the older call sites; the program always hashes.
// 5.0.5 (ledger 2018): the program writes its ignored map to a scratch dir
// and prints a summary; for the older assertions hashes.ignored is that map
// again (read from the file) and the printed summary is ignored_summary.
export function runHasherRaw(wt, mode, files, baseTree) {
  const scratch = mkdtempSync(join(tmpdir(), "fleet-hasher-scratch-"));
  try {
    const r = spawnSync("python3", ["-I", "-", wt, JSON.stringify(files), baseTree || "", scratch], {
      input: hasherPy(),
      encoding: "utf8",
    });
    if (r.status !== 0) throw new Error("hasher failed: " + r.stderr);
    const out = JSON.parse(r.stdout);
    out.ignored_summary = out.hashes.ignored;
    // 5.0.7: every map is on disk; the older assertions read the maps back
    out.summaries = out.hashes;
    out.hashes = Object.assign({}, out.hashes);
    out.mapText = {};
    for (const m of HASH_MAP_NAMES) out.hashes[m] = JSON.parse((out.mapText[m] = readFileSync(out.summaries[m].file, "utf8")));
    Object.assign(out.hashes.git, out.summaries.git.inline);
    out.stdout = r.stdout;
    return out;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// Flatten the four maps to prefixed keys for the older assertions.
export function runHasher(wt, mode, files) {
  const out = runHasherRaw(wt, mode, files);
  if (!out.hashes) return out;
  const h = out.hashes;
  const flat = Object.assign({}, h.files, h.sections);
  for (const [k, v] of Object.entries(h.git)) flat["git:" + k] = v;
  for (const [k, v] of Object.entries(h.symlinks)) flat["symlink:" + k] = v;
  return { fingerprint: out.fingerprint, hashes: flat, suspicious: h.suspicious };
}

export const py = spawnSync("python3", ["-c", "import tomllib"]);
export const HAVE_PY = py.status === 0;

export function scratchRepo(prefix) {
  const wt = mkdtempSync(join(tmpdir(), prefix));
  sh(wt, "git", "init", "-q");
  sh(wt, "git", "config", "user.email", "t@example.com");
  sh(wt, "git", "config", "user.name", "t");
  sh(wt, "git", "config", "commit.gpgsign", "false");
  return wt;
}

export function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .sort()
        .filter((k) => v[k] !== undefined)
        .map((k) => JSON.stringify(k) + ":" + canon(v[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(v === undefined ? null : v);
}

export async function planRefFor(s) {
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  return out.result.plan_ref;
}

export function buildArgs(ref, over) {
  return Object.assign({ mode: "build", plan_ref: ref, date: "2026-11-04", repo: "/r", project: "o/r" }, over || {});
}

// A hermetic git env for real-repo tests: own HOME and global config.
export function gitEnv(dir, globalCfg) {
  const env = Object.assign({}, process.env, { HOME: dir, XDG_CONFIG_HOME: join(dir, ".config"), GIT_CONFIG_GLOBAL: globalCfg, GIT_CONFIG_NOSYSTEM: "1" });
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

export function extractFn(begin, end, name) {
  const m = new RegExp(begin + "\\n([\\s\\S]*?)\\n\\/\\/ " + end).exec(SOURCE);
  assert.ok(m, begin + " markers");
  const q = (x) => "'" + String(x).replace(/'/g, "'\\''") + "'";
  return Function("q", "return (" + m[1].trim().replace(new RegExp("^function " + name), "function").replace(/shQuote/g, "q") + ")")(q);
}

// The program a 4.0.0 <NAME>_PY constant held, read from scripts/<name>.py
// (4.0.1). begin and end stay for the callers; the name comes from constName.
export function extractPy(begin, end, constName) {
  assert.match(constName, /^[A-Z_]+_PY$/, constName);
  assert.equal(begin, constName + "_BEGIN");
  assert.equal(end, constName + "_END");
  return programBody(constName.slice(0, -3).toLowerCase());
}

// 7.4.0 (#9): push.py on canned git output. A temp repo on fleet/x one commit past master;
// a stub git on PATH answers `push` (and `push --dry-run`) with <output> and exit <code>
// and runs the real git for every other verb. mode "push" runs with deadline 0 (no retry);
// mode "probe" runs the dry run. Returns the program's JSON and the args it was given.
export function pushOn(code, output, mode = "push") {
  const py = rawSpawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
  const git = rawSpawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const h = mkdtempSync(join(tmpdir(), "fleet-pushon-"));
  try {
    const repo = join(h, "repo");
    const g = (...a) => {
      const r = rawSpawnSync(git, ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=master", "-C", repo].concat(a), { encoding: "utf8" });
      assert.equal(r.status, 0, a.join(" ") + ": " + r.stderr);
      return r.stdout.trim();
    };
    rawSpawnSync(git, ["-c", "init.defaultBranch=master", "init", "-q", repo]);
    writeFileSync(join(repo, "a.txt"), "a\n");
    g("add", "-A");
    g("commit", "-q", "-m", "a");
    const base = g("rev-parse", "HEAD");
    g("checkout", "-q", "-b", "fleet/x");
    writeFileSync(join(repo, "b.txt"), "b\n");
    g("add", "-A");
    g("commit", "-q", "-m", "b");
    const sha = g("rev-parse", "HEAD");
    const bin = join(h, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "out.txt"), output);
    writeFileSync(
      join(bin, "git"),
      "#!" + py + "\nimport os, sys\nif 'push' in sys.argv[1:]:\n    sys.stdout.write(open(" + JSON.stringify(join(bin, "out.txt")) + ").read())\n    sys.exit(" + Number(code) + ")\n" +
        "os.execv(" + JSON.stringify(git) + ", [" + JSON.stringify(git) + "] + sys.argv[1:])\n",
    );
    chmodSync(join(bin, "git"), 0o755);
    // 7.4.0 review A-M1: the sealed URL (the stub git answers every push itself)
    const args = mode === "probe" ? ["probe", repo, base, "fleet/x"] : ["push", repo, "fleet/x", sha, "master", "{}", "-", "-", "0", "https://example.com/o/r.git", "-", "-"];
    const r = rawSpawnSync(py, ["-I", join(SCRIPTS_SRC, "push.py")].concat(args), { encoding: "utf8", env: { PATH: bin + ":/usr/bin:/bin", HOME: h, GIT_CONFIG_GLOBAL: "/dev/null" }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return { out: JSON.parse(r.stdout), args };
  } finally {
    rmSync(h, { recursive: true, force: true });
  }
}

export function scriptCheckPy() {
  return programBody("script_check");
}

// The state JSON a run-state write step carries (quoted heredoc body).
export function stateJsonOf(prompt) {
  const c = chunkedContentOf(prompt);
  return c === null ? null : JSON.parse(c);
}

export const CHUNK = 1000;
export function chunksOf(c) {
  const out = [];
  for (let i = 0; i < c.length; i += CHUNK) out.push(c.slice(i, i + CHUNK));
  return out;
}

export function defsOut(defs, more) {
  const o = Object.assign({ defs, excluded: [], unclassified: [], unattributed: [], unproven: [], generated: [], src_new: [] }, more || {});
  return { status: "ok", reason: "listed", ...o, digest: sha256(canon(o)) };
}

// 7.0.0 review F1: plan mode refuses a legacy ledger source in script code, so a test of the
// inert legacy path builds from a plan ref sealed before 7.0.0: the store's sealed ref with its
// brief sources rewritten to a legacy yadgar ledger task (and re-sealed). Returns the tiny ref.
export const LEGACY_SOURCE = { kind: "ledger", ref: "42", url: null, body: "task body" };
export function sealLegacyLedger(s, tiny, sources) {
  const content = s.__store[tiny.plan_commit];
  const ref = JSON.parse(content);
  ref.brief.sources = sources || [LEGACY_SOURCE];
  delete ref.seal;
  ref.seal = sha256(canon(ref));
  const next = JSON.stringify(ref) + (content.endsWith("\n") ? "\n" : "");
  s.__store[tiny.plan_commit] = next;
  return Object.assign({}, tiny, { ref_sha256: sha256(next) });
}

// ---------------------------------------------------------------- 7.2.0 (L2178): callers on-disk handoff stubs
// the summary hash of a list: sha256 of the sorted list as canonical JSON (as callers.py file mode)
export const callersHash = (list) => sha256(canon(list.slice().sort(cpCompare)));
function cpCompare(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < x.length && i < y.length; i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d) return d;
  }
  return x.length - y.length;
}
export const callersPathsOf = (hits) => Array.from(new Set(hits.map((h) => h.slice(0, h.lastIndexOf(":"))))).sort(cpCompare);
export const ON_DISK = (syms) => ({ status: "failed", reason: "FLEET_CALLERS_ON_DISK: the callers output is over the 8192-byte inline cap (9000 bytes; symbols: " + syms.join(", ") + ")" });
export const callersFileOf = (scratch) => scratch + "/callers/callers-" + "a".repeat(64) + ".json";
// 8.9.5 (yaadgaar #112): the code hits of {hits, auto}: every hit the program does not list as auto
export const callersCodeOf = (d) => (d.hits || []).filter((h) => (d.auto || []).indexOf(h) < 0);
// one summary entry for a symbol {hits, auto} (over replaces fields)
export function callersEntry(d, over) {
  const hits = d.hits || [];
  const code = callersCodeOf(d);
  const cpaths = callersPathsOf(code);
  return Object.assign({ count: hits.length, sha256: callersHash(hits), auto_count: (d.auto || []).length, code_count: code.length, code_sha256: callersHash(code), code_path_count: cpaths.length, code_paths_sha256: callersHash(cpaths) }, over || {});
}
// the file-mode relay for data {<sym>: {hits, auto, summary?}}; fillPrograms adds program and digest
export function callersFileStub(data, over) {
  return (p) => {
    const i = inputsOf(p);
    const symbols = {};
    for (const s of i.symbols) if (data[s]) symbols[s] = callersEntry(data[s], data[s].summary);
    return Object.assign(
      { status: "ok", reason: "summary", symbols, capped: [], doctest_md: [], file: callersFileOf(i.scratch_dir), args: [i.worktree, i.plan_path, JSON.stringify(i.symbols), String(i.cap), i.scratch_dir, JSON.stringify(i.runtime_docs)] },
      typeof over === "function" ? over(i) : over || {},
    );
  };
}
// the read-mode relay: pages of 50 over the listed symbols' entries of the part
export function callersReadStub(data, over) {
  return (p) => {
    const i = inputsOf(p);
    const L = [];
    for (const s of i.symbols.slice().sort(cpCompare)) {
      const d = data[s] || {};
      const list = i.part === "paths" ? callersPathsOf(callersCodeOf(d)) : (d.hits || []).slice().sort(cpCompare);
      for (const e of list) L.push([s, e]);
    }
    const k = Number(i.page);
    const hits = {};
    for (const [s, e] of L.slice(50 * k, 50 * k + 50)) (hits[s] = hits[s] || []).push(e);
    return Object.assign(
      { status: "ok", reason: "page", part: i.part, page: { index: k, count: Math.max(1, Math.ceil(L.length / 50)) }, hits, args: [i.file, i.part, JSON.stringify(i.symbols), String(i.page)] },
      typeof over === "function" ? over(i) : over || {},
    );
  };
}
// scripts the disk path under one label prefix: inline ON_DISK, the file relay, and read pages 0..9 of every part
// (8.9.5, yaadgaar #112: parts all and paths; part paths lists code paths only)
export function callersDisk(s, prefix, data, opts) {
  const o = opts || {};
  s[prefix] = (p) => ON_DISK(inputsOf(p).symbols);
  s[prefix + ":file"] = callersFileStub(data, o.file);
  for (const part of ["all", "paths"]) for (let k = 0; k < 10; k++) s[prefix + ":read:" + part + ":" + k] = callersReadStub(data, o.read);
  return s;
}

// 8.1.0 (#75): a pass-through bwrap for the gate logic tests (v800_*). It writes the child-pid status that
// sandbox.py waits for, enters --chdir and runs the command after `--` with no sandbox, so the stubs keep
// logging where they did. The real sandbox runs in v810_sandbox.
export const BWRAP_PASS =
  "#!/bin/sh\nfd=\ndir=\nwhile [ \"$#\" -gt 0 ] && [ \"$1\" != \"--\" ]; do\n  case \"$1\" in\n    --json-status-fd) fd=$2 ;;\n    --chdir) dir=$2 ;;\n  esac\n  shift\ndone\nshift\n" +
  "[ -n \"$dir\" ] && cd \"$dir\"\nif [ -n \"$fd\" ]; then eval \"printf '{\\\"child-pid\\\": 1}\\n' >&$fd; exec $fd>&-\"; fi\nexec \"$@\"\n";
export function passBwrap(bin) {
  writeFileSync(join(bin, "bwrap"), BWRAP_PASS);
  chmodSync(join(bin, "bwrap"), 0o755);
}
// 8.2.0 (#80): sandbox.py runs a bwrap from a user-writable dir only when this env var names its real path
export function bwrapOk(bin) {
  const f = join(bin, "bwrap");
  return existsSync(f) ? { FLEET_SANDBOX_TEST_BWRAP: realpathSync(f) } : {};
}
