#!/usr/bin/env node
// 9.0.1 (yaadgaar #126 car 2): the differential harness. It proves that a change of the engine changes no
// behaviour the scenario harness can see, or it names each change.
//
//   node plugins/max/tests/diff_harness.mjs --a <tree> --b <tree> [--files f1.test.mjs,f2.test.mjs]
//        [--masks masks.json] [--json report.json] [--jobs N] [--repo dir] [--keep] [--no-align]
//
// A tree is a directory (a repo root with plugins/max) or a git revision of --repo (default: the cwd's repo).
// The tool copies each tree to a scratch dir (a git work tree: its tracked and untracked, not ignored, files;
// a revision: git archive), runs the scenario test files there with MAX_DIFF_RECORD set, so harness.mjs records
// every runOne (diff_record.mjs), and pairs the runs of the two trees by test file, scenario (the test's full
// name) and runOne index. A pair is compared field by field: args; each agent call's label, prompt, phase,
// agent type and child workflow; logs; phase titles; unscripted labels; the result or the thrown error.
//
// When the trees carry different FLEET_VERSIONs, the copy of A is first moved to B's version (alignVersion;
// --no-align turns it off), because a version is hashed into relayed data where no token can stand for it.
// Before the compare, each tree's own values are replaced by named tokens (normalizations): the tree root,
// FLEET_VERSION, every pin of PROGRAM_SHA256, ROLE_SHA256 and SHARED_SHA256, RUN_SHA256, the PINS_DIGEST prefixes
// of the seam texts, and the
// temp paths. A declared mask then drops each matching line: an array element that matches (a log line, a
// gate_log entry) is removed, and a line of a text of several lines (a prompt) is removed. A one-line text
// outside a list is never masked. A mask file is {"masks": [{"name", "reason", "pattern", "flags", "file",
// "scenario"}]}; file (a test file name) and scenario (a regex of the scenario name) are optional and narrow
// the mask. The report lists every normalization and every mask with its hits per tree, so nothing is dropped
// silently. tests/diff_masks.json holds the masks a compare of two trees of master needs; pass it with --masks.
//
// Exit 0: 0 differences. Exit 1: differences (each one is listed by test file, scenario, run index, field and
// call index). Exit 2: the tool could not run. A test that fails in a tree is counted, not fatal: the compare
// is about behaviour, and a seeded change can fail a test.
//
// Limits:
// - A tree must hold the recorder (harness.mjs reads MAX_DIFF_RECORD), so a tree before 9.0.1 is refused.
// - Only the test files both trees hold are run; a file only one tree holds is listed, not compared.
// - A mask drops lines, never a number computed from them. A seeded gate("edge ...") line at the top of
//   buildFromRef and planAndAudit, under an "^edge " mask, left only one kind of difference over the whole suite:
//   the PR stats block (base64 in the infra:pr-stats prompts) counts state.gateLog lines in its "gates" row. A
//   change that adds gate lines must keep them out of that count (the filter in statsStep), or the stats
//   prompts differ.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TESTS_REL = join("plugins", "max", "tests");
export const SRC_REL = join("plugins", "max", "src", "build-engine.js");
export const SELF_TEST = "v901_diff_harness.test.mjs";
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---- trees ----

function isGitTop(dir) {
  const r = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return r.status === 0 && realpathSync(r.stdout.trim()) === realpathSync(dir);
}

// Copy a tree to dest: a directory (a git top: its listed files; else all but .git, .claude, node_modules),
// or a git revision of repo.
export function prepareTree(spec, dest, repo = process.cwd()) {
  mkdirSync(dest, { recursive: true });
  if (existsSync(spec) && statSync(spec).isDirectory()) {
    const src = resolve(spec);
    if (isGitTop(src)) {
      const r = spawnSync("git", ["-C", src, "ls-files", "-z", "-co", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 << 20 });
      if (r.status !== 0) throw new Error("git ls-files failed in " + src + ": " + r.stderr);
      for (const f of r.stdout.split("\0").filter(Boolean)) {
        const from = join(src, f);
        if (!existsSync(from)) continue; // deleted in the work tree
        mkdirSync(dirname(join(dest, f)), { recursive: true });
        cpSync(from, join(dest, f), { verbatimSymlinks: true });
      }
    } else {
      const skip = new Set([".git", ".claude", "node_modules"]);
      cpSync(src, dest, { recursive: true, verbatimSymlinks: true, filter: (p) => !(dirname(p) === src && skip.has(basename(p))) });
    }
  } else {
    const a = spawnSync("git", ["-C", repo, "archive", "--format=tar", spec], { maxBuffer: 512 << 20 });
    if (a.status !== 0) throw new Error(JSON.stringify(spec) + " is no directory and no git revision of " + repo + ": " + String(a.stderr).trim());
    const x = spawnSync("tar", ["-x", "-C", dest], { input: a.stdout });
    if (x.status !== 0) throw new Error("tar failed: " + String(x.stderr));
  }
  // a git index, so a test that lists the repo's tracked paths (git ls-files) runs in the copy too; no commit
  if (!existsSync(join(dest, ".git"))) {
    for (const a of [["init", "-q"], ["add", "-A"]]) {
      const r = spawnSync("git", ["-C", dest].concat(a), { encoding: "utf8" });
      if (r.status !== 0) throw new Error("git " + a.join(" ") + " failed in " + dest + ": " + r.stderr);
    }
  }
  const h = join(dest, TESTS_REL, "harness.mjs");
  if (!existsSync(h) || !readFileSync(h, "utf8").includes("MAX_DIFF_RECORD"))
    throw new Error("tree " + JSON.stringify(spec) + " has no differential recorder (harness.mjs before 9.0.1)");
  return dest;
}

export function testFiles(root) {
  return readdirSync(join(root, TESTS_REL)).filter((f) => f.endsWith(".test.mjs") && f !== SELF_TEST).sort();
}

// Run the files in a prepared tree with the recorder on; return the test counts from the spec reporter.
export function recordTree(root, outDir, files, { jobs } = {}) {
  mkdirSync(outDir, { recursive: true });
  const have = new Set(testFiles(root));
  const run = files.filter((f) => have.has(f));
  const counts = { files: run.length, tests: 0, pass: 0, fail: 0, status: null };
  if (!run.length) return counts;
  const logPath = join(outDir, "..", basename(outDir) + ".out.txt");
  const fd = openSync(logPath, "w");
  // (a run from inside a node --test process must not inherit its test-runner context: it would report to the
  // outer runner, not run the files as their own suite)
  const env = Object.assign({}, process.env, { MAX_DIFF_RECORD: outDir });
  delete env.NODE_TEST_CONTEXT;
  const args = ["--test", "--test-reporter=spec"].concat(jobs ? ["--test-concurrency=" + jobs] : []).concat(run.map((f) => join(TESTS_REL, f)));
  const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  counts.status = r.status;
  const text = readFileSync(logPath, "utf8");
  for (const k of ["tests", "pass", "fail"]) {
    const m = new RegExp("^ℹ " + k + " (\\d+)$", "m").exec(text);
    if (m) counts[k] = Number(m[1]);
  }
  counts.log = logPath;
  return counts;
}

// Read a record dir: {runs: [{file, scenario, idx, ...}]} with every text sha resolved.
export function loadRecords(dir) {
  const runs = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".jsonl")).sort()) {
    const texts = new Map();
    const raw = [];
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      const o = JSON.parse(line);
      if ("text" in o) texts.set(o.text, o.v);
      else raw.push(o);
    }
    const t = (h) => (typeof h === "string" ? (texts.has(h) ? texts.get(h) : "<missing text " + h + ">") : h.v);
    for (const r of raw) {
      r.calls = r.calls.map((c) => Object.assign({}, c, { prompt: t(c.prompt) }));
      r.logs = r.logs.map(t);
      runs.push(r);
    }
  }
  return runs;
}

// ---- version alignment ----

// A version string is hashed into relayed data (plan chunks, ref digests), where no token can replace it. So
// when the two trees carry different FLEET_VERSIONs, the copy of tree A is moved to B's version first, as the
// 8.10.0 run moved master's pins: every text file of plugins/max/{src,workflows,tests}, the root README and the
// marketplace file, in its plain and its regex-escaped form. The pinned files (scripts, roles) are left as they
// are, so their pins still hold. Returns {from, to, files, replacements}, or null when equal.
export const ALIGN_EXT = /\.(?:m?js|py|md|json|txt|toml|ya?ml)$/;
export function versionRe(v) {
  return new RegExp("(?<![0-9A-Za-z.@-])" + reEsc(v) + "(?![0-9A-Za-z-]|\\.[0-9])", "g");
}
export function alignVersion(rootA, rootB) {
  const from = readPins(rootA).ver;
  const to = readPins(rootB).ver;
  if (!from || !to || from === to) return null;
  const plain = versionRe(from);
  const esc = new RegExp("(?<![0-9])" + reEsc(reEsc(from)) + "(?![0-9])", "g");
  let files = 0;
  let replacements = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && ALIGN_EXT.test(e.name)) one(p);
    }
  };
  const one = (p) => {
    const t = readFileSync(p, "utf8");
    let n = 0;
    const u = t.replace(plain, () => (n++, to)).replace(esc, () => (n++, reEsc(to)));
    if (n) {
      writeFileSync(p, u);
      files++;
      replacements += n;
    }
  };
  for (const d of ["src", "workflows", "tests"]) if (existsSync(join(rootA, "plugins", "max", d))) walk(join(rootA, "plugins", "max", d));
  for (const f of ["README.md", join(".claude-plugin", "marketplace.json")]) if (existsSync(join(rootA, f))) one(join(rootA, f));
  return { from, to, files, replacements };
}

// ---- normalizations ----

function readPins(root) {
  const src = readFileSync(join(root, SRC_REL), "utf8");
  const ver = (/\nconst FLEET_VERSION = "([^"]+)";/.exec(src) || [])[1];
  const tables = {};
  for (const name of ["PROGRAM_SHA256", "ROLE_SHA256", "SHARED_SHA256"]) {
    const m = new RegExp("\\nconst " + name + " = (\\{[\\s\\S]*?\\n\\});").exec(src);
    if (m) tables[name] = JSON.parse(m[1].replace(/,(\s*\})$/, "$1"));
  }
  const run = (/\nconst RUN_SHA256 = "([0-9a-f]{64})";/.exec(src) || [])[1];
  return { ver, tables, run };
}

// The normalizations of one tree, in the order they apply: [{name, re, to}].
export function treeNorms(root) {
  const out = [];
  const roots = [...new Set([root, realpathSync(root)])].sort((a, b) => b.length - a.length);
  for (const r of roots) out.push({ name: "tree root", re: new RegExp(reEsc(r), "g"), to: "<TREE>" });
  const { ver, tables, run } = readPins(root);
  for (const [t, o] of Object.entries(tables))
    for (const [k, v] of Object.entries(o)) out.push({ name: "pin " + t, re: new RegExp(v, "g"), to: "<PIN:" + t + "." + k + ">" });
  if (run) out.push({ name: "pin RUN_SHA256", re: new RegExp(run + "|" + run.slice(0, 16), "g"), to: "<PIN:RUN_SHA256>" });
  // PINS_DIGEST hashes the tables as a scenario runs them (a scenario can swap the role table), so it is not read
  // from the source: the seam texts print it as a 16-hex prefix, and each prefix in those texts is a token
  out.push({ name: "seam pin digest", re: /(?<=\(digest |\) are not this (?:child|file)'s \(|with pin digest |this file is \S+ with )[0-9a-f]{16}\b/g, to: "<PIN:PINS_DIGEST16>" });
  if (ver) {
    out.push({ name: "FLEET_VERSION", re: versionRe(ver), to: "<FLEET_VERSION>" });
    out.push({ name: "FLEET_VERSION (regex form)", re: new RegExp("(?<![0-9])" + reEsc(reEsc(ver)) + "(?![0-9])", "g"), to: "<FLEET_VERSION>" });
  }
  const temps = [...new Set(["/tmp", "/var/tmp", "/dev/shm", tmpdir()].flatMap((t) => (existsSync(t) ? [t, realpathSync(t)] : [t])))];
  out.push({ name: "temp path", re: new RegExp("(?:" + temps.map(reEsc).join("|") + ")/[^/\\s\"'`\\\\:;,)\\]}]+", "g"), to: "<TMP>" });
  return out;
}

// ---- masks ----

export function loadMasks(path) {
  const j = JSON.parse(readFileSync(path, "utf8"));
  const list = Array.isArray(j) ? j : j.masks;
  if (!Array.isArray(list)) throw new Error("mask file " + path + ": no masks list");
  return list.map((m, i) => {
    for (const k of ["name", "reason", "pattern"])
      if (typeof m[k] !== "string" || !m[k]) throw new Error("mask " + i + " of " + path + ": no " + k);
    for (const k of ["file", "scenario"])
      if (k in m && (typeof m[k] !== "string" || !m[k])) throw new Error("mask " + i + " of " + path + ": " + k + " is not a non-empty string");
    return {
      name: m.name,
      reason: m.reason,
      pattern: m.pattern,
      flags: m.flags || "",
      re: new RegExp(m.pattern, (m.flags || "").replace(/g/g, "")),
      file: m.file || null,
      scenario: m.scenario || null,
    };
  });
}

// ---- normalize and mask one run ----

function prepareRun(run, norms, allMasks, stats) {
  // a mask with a file (a test file name) or a scenario (a regex of the scenario name) applies only there
  const masks = allMasks.filter((m) => (!m.file || m.file === run.file) && (!m.scenario || new RegExp(m.scenario).test(run.scenario)));
  const hit = (key, field) => {
    stats[key] = stats[key] || {};
    stats[key][field] = (stats[key][field] || 0) + 1;
  };
  const str = (s, field) => {
    for (const n of norms)
      s = s.replace(n.re, () => {
        hit("norm:" + n.name, field);
        return n.to;
      });
    if (masks.length && s.includes("\n")) {
      const lines = s.split("\n");
      const kept = lines.filter((l) => {
        const m = masks.find((k) => k.re.test(l));
        if (m) hit("mask:" + m.name, field);
        return !m;
      });
      s = kept.join("\n");
    }
    return s;
  };
  const val = (x, field) => {
    if (typeof x === "string") return str(x, field);
    if (Array.isArray(x)) {
      const out = [];
      for (const v of x) {
        if (typeof v === "string") {
          const s = str(v, field);
          const m = masks.find((k) => k.re.test(s));
          if (m) {
            hit("mask:" + m.name, field);
            continue;
          }
          out.push(s);
        } else out.push(val(v, field));
      }
      return out;
    }
    if (x && typeof x === "object") {
      const o = {};
      for (const [k, v] of Object.entries(x)) o[str(k, field)] = val(v, field);
      return o;
    }
    return x;
  };
  return {
    file: run.file,
    scenario: run.scenario,
    idx: run.idx,
    args: val(run.args, "args"),
    calls: run.calls.map((c) => ({ label: str(c.label, "label"), prompt: val(c.prompt, "prompt"), phase: val(c.phase, "phase"), agentType: c.agentType, child: c.child })),
    logs: val(run.logs, "logs"),
    phases: val(run.phases, "phases"),
    childPhases: val(run.childPhases, "phases"),
    unscripted: val(run.unscripted, "unscripted"),
    outcome: "error" in run ? { error: val(run.error, "error") } : { result: val(run.result, "result") },
  };
}

// ---- compare ----

const clip = (s, n = 160) => {
  s = typeof s === "string" ? s : JSON.stringify(s);
  if (s === undefined) s = "(none)";
  return s.length > n ? s.slice(0, n) + "..." : s;
};

// The first place where two JSON values differ: [path, a, b], or null.
function firstJsonDiff(a, b, path = "") {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object" || Array.isArray(a) !== Array.isArray(b)) return [path || "(value)", a, b];
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return [path + "[" + i + "]", undefined, b[i]];
      if (i >= b.length) return [path + "[" + i + "]", a[i], undefined];
      const d = firstJsonDiff(a[i], b[i], path + "[" + i + "]");
      if (d) return d;
    }
    return null;
  }
  const keys = [...new Set(Object.keys(a).concat(Object.keys(b)))];
  for (const k of keys) {
    if (!(k in a)) return [path + "." + k, undefined, b[k]];
    if (!(k in b)) return [path + "." + k, a[k], undefined];
    const d = firstJsonDiff(a[k], b[k], path + "." + k);
    if (d) return d;
  }
  const ka = Object.keys(a).join("\0");
  const kb = Object.keys(b).join("\0");
  return ka === kb ? null : [path + " (key order)", Object.keys(a), Object.keys(b)];
}

function textDiff(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    const d = firstJsonDiff(a, b);
    return d && "at " + d[0] + ": A " + clip(d[1]) + " | B " + clip(d[2]);
  }
  if (a === b) return null;
  const la = a.split("\n");
  const lb = b.split("\n");
  for (let i = 0; i < Math.max(la.length, lb.length); i++)
    if (la[i] !== lb[i]) return "line " + (i + 1) + ": A " + clip(la[i] === undefined ? "(none)" : la[i]) + " | B " + clip(lb[i] === undefined ? "(none)" : lb[i]);
  return "differs";
}

// Every difference of one pair: [{field, call, label, detail}].
export function compareRuns(a, b) {
  const out = [];
  const d = (field, detail, call = null, label = null) => detail && out.push({ field, call, label, detail });
  d("args", textDiff(a.args, b.args));
  const n = Math.max(a.calls.length, b.calls.length);
  for (let i = 0; i < n; i++) {
    const ca = a.calls[i];
    const cb = b.calls[i];
    if (!ca || !cb) {
      d("calls", (ca ? "only in A" : "only in B") + ": calls " + i + ".." + (n - 1) + " (" + (ca ? a : b).calls.slice(i).map((c) => c.label).join(", ").slice(0, 300) + ")", i, (ca || cb).label);
      break;
    }
    if (ca.label !== cb.label) {
      d("label", "A " + ca.label + " | B " + cb.label, i, ca.label);
      continue;
    }
    d("prompt", textDiff(ca.prompt, cb.prompt), i, ca.label);
    for (const k of ["phase", "agentType", "child"]) d(k, textDiff(ca[k], cb[k]), i, ca.label);
  }
  const la = a.logs.length;
  const lb = b.logs.length;
  for (let i = 0; i < Math.max(la, lb); i++)
    if (a.logs[i] !== b.logs[i]) {
      d("logs", "log line " + i + ": A " + clip(a.logs[i] === undefined ? "(none)" : a.logs[i]) + " | B " + clip(b.logs[i] === undefined ? "(none)" : b.logs[i]));
      break;
    }
  for (const k of ["phases", "childPhases", "unscripted"]) d(k, textDiff(a[k], b[k]));
  d("outcome", textDiff(a.outcome, b.outcome));
  return out;
}

const keyOf = (r) => JSON.stringify([r.file, r.scenario, r.idx]);

// Pair and compare two record sets. Returns the report object.
export function compareRecords(runsA, runsB, { normsA = [], normsB = [], masks = [] } = {}) {
  const stats = { A: {}, B: {} };
  const A = new Map(runsA.map((r) => [keyOf(r), prepareRun(r, normsA, masks, stats.A)]));
  const B = new Map(runsB.map((r) => [keyOf(r), prepareRun(r, normsB, masks, stats.B)]));
  const differences = [];
  let paired = 0;
  let identical = 0;
  const onlyA = [];
  const onlyB = [];
  for (const [k, a] of A) {
    const b = B.get(k);
    if (!b) {
      onlyA.push(a);
      continue;
    }
    paired++;
    const ds = compareRuns(a, b);
    if (!ds.length) identical++;
    for (const x of ds) differences.push(Object.assign({ file: a.file, scenario: a.scenario, run: a.idx }, x));
  }
  for (const [k, b] of B) if (!A.has(k)) onlyB.push(b);
  for (const r of onlyA) differences.push({ file: r.file, scenario: r.scenario, run: r.idx, field: "run", call: null, label: null, detail: "run only in A (" + r.calls.length + " calls)" });
  for (const r of onlyB) differences.push({ file: r.file, scenario: r.scenario, run: r.idx, field: "run", call: null, label: null, detail: "run only in B (" + r.calls.length + " calls)" });
  return {
    runs: { A: A.size, B: B.size, paired, identical, different: paired - identical, onlyA: onlyA.length, onlyB: onlyB.length },
    differences,
    masks: masks.map((m) => ({ name: m.name, reason: m.reason, pattern: m.pattern, flags: m.flags, file: m.file || null, scenario: m.scenario || null, hits: { A: stats.A["mask:" + m.name] || {}, B: stats.B["mask:" + m.name] || {} } })),
    normalizations: [...new Set(normsA.concat(normsB).map((n) => n.name))].map((name) => ({ name, hits: { A: stats.A["norm:" + name] || {}, B: stats.B["norm:" + name] || {} } })),
  };
}

const sumHits = (h) => Object.values(h).reduce((s, v) => s + v, 0);

export function formatReport(rep) {
  const L = [];
  L.push("differential harness: A = " + rep.a + ", B = " + rep.b);
  if (rep.tests)
    for (const s of ["A", "B"]) {
      const t = rep.tests[s];
      L.push("  tests " + s + ": " + t.files + " files, " + t.tests + " tests, " + t.pass + " pass, " + t.fail + " fail");
    }
  if (rep.files) L.push("  files: " + rep.files.run + " run" + (rep.files.onlyA.length ? "; only in A: " + rep.files.onlyA.join(", ") : "") + (rep.files.onlyB.length ? "; only in B: " + rep.files.onlyB.join(", ") : ""));
  if (rep.aligned) L.push("version alignment: A moved from " + rep.aligned.from + " to " + rep.aligned.to + " (" + rep.aligned.replacements + " replacements in " + rep.aligned.files + " files)");
  else if (rep.aligned === null) L.push("version alignment: none (same FLEET_VERSION)");
  L.push("normalizations (hits A / B):");
  for (const n of rep.normalizations) L.push("  " + n.name + ": " + sumHits(n.hits.A) + " / " + sumHits(n.hits.B));
  L.push("masks (hits A / B):" + (rep.masks.length ? "" : " none declared"));
  for (const m of rep.masks)
    L.push("  " + m.name + " /" + m.pattern + "/" + m.flags + (m.file ? " in " + m.file : "") + (m.scenario ? " scenario /" + m.scenario + "/" : "") + ": " + sumHits(m.hits.A) + " / " + sumHits(m.hits.B) + " (A " + JSON.stringify(m.hits.A) + ", B " + JSON.stringify(m.hits.B) + "); reason: " + m.reason);
  const r = rep.runs;
  L.push("runs: A " + r.A + ", B " + r.B + "; paired " + r.paired + ", identical " + r.identical + ", different " + r.different + "; only in A " + r.onlyA + ", only in B " + r.onlyB);
  rep.differences.forEach((x, i) => {
    const where = x.call === null ? x.field : "call " + x.call + " (" + x.label + ") " + x.field;
    L.push("  " + (i + 1) + ". " + x.file + " > " + x.scenario + " > run " + x.run + ": " + where + ": " + x.detail);
  });
  L.push("RESULT: " + rep.differences.length + " difference" + (rep.differences.length === 1 ? "" : "s"));
  return L.join("\n");
}

// ---- the whole tool ----

export function diffTrees({ a, b, files = null, masks = [], repo = process.cwd(), jobs = null, keep = false, scratch = null, align = true }) {
  const dir = scratch || mkdtempSync(join(tmpdir(), "max-diff-"));
  try {
    const ra = prepareTree(a, join(dir, "a"), repo);
    const rb = prepareTree(b, join(dir, "b"), repo);
    const aligned = align ? alignVersion(ra, rb) : null;
    const fa = testFiles(ra);
    const fb = testFiles(rb);
    const want = files ? files : [...new Set(fa.concat(fb))].sort();
    const sa = new Set(fa);
    const sb = new Set(fb);
    const run = want.filter((f) => sa.has(f) && sb.has(f));
    const ta = recordTree(ra, join(dir, "rec-a"), run, { jobs });
    const tb = recordTree(rb, join(dir, "rec-b"), run, { jobs });
    const rep = compareRecords(loadRecords(join(dir, "rec-a")), loadRecords(join(dir, "rec-b")), { normsA: treeNorms(ra), normsB: treeNorms(rb), masks });
    rep.a = a;
    rep.b = b;
    rep.tests = { A: ta, B: tb };
    rep.aligned = aligned;
    rep.files = { run: run.length, onlyA: want.filter((f) => sa.has(f) && !sb.has(f)), onlyB: want.filter((f) => sb.has(f) && !sa.has(f)) };
    if (keep) rep.scratch = dir;
    return rep;
  } finally {
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
}

export function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--keep") opt.keep = true;
    else if (k === "--no-align") opt.noAlign = true;
    else if (["--a", "--b", "--files", "--masks", "--json", "--jobs", "--repo"].includes(k) && i + 1 < argv.length) opt[k.slice(2)] = argv[++i];
    else {
      process.stderr.write("unknown or incomplete argument " + JSON.stringify(k) + "\n");
      return 2;
    }
  }
  if (!opt.a || !opt.b) {
    process.stderr.write("usage: diff_harness.mjs --a <tree> --b <tree> [--files f,...] [--masks file] [--json out] [--jobs N] [--repo dir] [--keep] [--no-align]\n");
    return 2;
  }
  let rep;
  try {
    rep = diffTrees({
      a: opt.a,
      b: opt.b,
      files: opt.files ? opt.files.split(",").map((f) => f.trim()).filter(Boolean) : null,
      masks: opt.masks ? loadMasks(opt.masks) : [],
      repo: opt.repo || process.cwd(),
      jobs: opt.jobs ? Number(opt.jobs) : null,
      keep: !!opt.keep,
      align: !opt.noAlign,
    });
  } catch (e) {
    process.stderr.write("diff_harness: " + e.message + "\n");
    return 2;
  }
  process.stdout.write(formatReport(rep) + "\n");
  if (opt.keep) process.stdout.write("scratch kept: " + rep.scratch + "\n");
  if (opt.json) writeFileSync(opt.json, JSON.stringify(rep, null, 1) + "\n");
  return rep.differences.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) process.exit(main(process.argv.slice(2)));
