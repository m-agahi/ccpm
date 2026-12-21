#!/usr/bin/env node
// 9.0.1 (yaadgaar #126 car 2): the differential harness. It proves that a change of the engine changes no
// behaviour the scenario harness can see, or it names each change.
//
//   node plugins/max/tests/diff_harness.mjs --a <tree> --b <tree> [--files f1.test.mjs,f2.test.mjs]
//        [--json report.json] [--jobs N] [--repo dir] [--keep] [--no-align] [--extra-masks file.json]
//
// A tree is a directory (a repo root with plugins/max) or a git revision of --repo (default: the cwd's repo).
// Tree A is the base: its masks and its recorder are the ones used.
//
// The tool copies each tree to a scratch dir (a git work tree: its tracked and untracked, not ignored, files; a
// revision: git archive) and gives the copy a git index (git init, git add; no commit), so the tests that list
// the tracked paths run there too. It copies tree A's diff_record.mjs into tree B, and it refuses the pair when
// the recorder hook of harness.mjs differs between them: one recorder records both trees. It runs the test files
// that both trees hold with MAX_DIFF_RECORD set, so harness.mjs records every runOne, and pairs the runs by test
// file, scenario (the test's full name) and runOne index. A pair is compared field by field: the args; the agent
// calls, aligned by label (a dropped, added or moved call is named), and for each call its prompt, phase, agent
// type, child workflow, model, schema (the sha256 of its canonical JSON) and other opts; the logs; the phase
// titles; the unscripted labels; and every differing field of the result or the thrown error.
//
// The pin tables (PROGRAM_SHA256, ROLE_SHA256, SHARED_SHA256) are compared per key, and each pin that differs is
// a difference: the harness stubs the programs, so a program change shows only there. RUN_SHA256 is exempt.
//
// When the trees carry different FLEET_VERSIONs, tree A's copy is moved to B's version (alignVersion; --no-align
// turns it off): the `const FLEET_VERSION = "..."` line of the source, the `/max/<version>/` path segments (plain
// and regex-escaped) in src and tests, the README heading and the marketplace entry of max, and each site of tree
// A's committed tests/diff_version_sites.json (a file and a pattern); a site that matches nothing fails the run.
// Then A's dists are rebuilt from its source. Each rewritten line is listed. The tool refuses when the old version stays in a
// fixture (tests/fixtures, harness.mjs, the source's code lines). Only with --no-align is FLEET_VERSION a token.
//
// Before the compare, each tree's own values become named tokens (normalizations): the tree root, the pins, the
// PINS_DIGEST prefixes of the seam texts, the temp paths. Then the masks apply. A mask comes from tree A's
// plugins/max/tests/diff_masks.json: {"masks": [{"name", "reason", "pattern", "flags", "replace", "file",
// "scenario"}]}. A mask with `replace` swaps each match for that text (a token); a mask without it drops each
// matching line (an array element such as a log line or a gate_log entry, or a line of a text of several lines).
// file (a test file name) and scenario (a regex of the scenario name) narrow a mask. The report prints the sha256
// of each mask file and the hits of each mask per tree. A mask with 0 hits is a failure, unless its file did not
// run. --extra-masks adds masks that are not from tree A, under a loud banner.
//
// Exit 0: 0 differences, no mask problem, and no test that passes in A fails in B. Exit 1: any of those (each
// difference is listed by test file, scenario, run index, field and call index). Exit 2: the tool could not run.
//
// Limits:
// - A tree must hold the recorder (harness.mjs reads MAX_DIFF_RECORD), so a tree before 9.0.1 is refused.
// - Only the test files both trees hold are run; a file only one tree holds is listed, not compared.
// - What the harness pushes into its call list is the harness's own code in each tree; the tool checks only the
//   recorder hook and the recorder file, and it prints a warning banner for each other line where B's harness.mjs
//   differs from A's (a version token aside).
// - A mask changes text, never a number computed from it. A seeded gate("edge ...") line at the top of
//   buildFromRef and planAndAudit, under an "^edge " mask, left only one kind of difference over the whole suite:
//   the PR stats block (base64 in the infra:pr-stats prompts) counts state.gateLog lines in its "gates" row. A
//   change that adds gate lines must keep them out of that count (the filter in statsStep).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TESTS_REL = join("plugins", "max", "tests");
export const SRC_REL = join("plugins", "max", "src", "build-engine.js");
export const MASKS_REL = "plugins/max/tests/diff_masks.json";
export const VERSION_SITES_REL = "plugins/max/tests/diff_version_sites.json";
export const HOOK_MARK = "// diff-recorder hook (yaadgaar #126 car 2)";
export const RECORDER_REL = join(TESTS_REL, "diff_record.mjs");
export const SELF_TEST = "v901_diff_harness.test.mjs";
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const posix = (p) => p.split(sep).join("/");

// ---- trees ----

function isGitTop(dir) {
  const r = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return r.status === 0 && realpathSync(r.stdout.trim()) === realpathSync(dir);
}

// Copy a tree to dest: a directory (a git top: its listed files; else all but .git, .claude, node_modules),
// or a git revision of repo. The copy gets a git index.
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
  if (!existsSync(h) || !readFileSync(h, "utf8").includes("MAX_DIFF_RECORD") || !existsSync(join(dest, RECORDER_REL)))
    throw new Error("tree " + JSON.stringify(spec) + " has no differential recorder (harness.mjs reads no MAX_DIFF_RECORD)");
  return dest;
}

// The recorder hook of a harness.mjs text: its import line, the block from the recorder comment to the head of
// runOneCore, and the line that hands the run's lists to the recorder. null when a part is missing.
export function recorderHook(text) {
  const imp = /^import \{ diffRecorder \} from "\.\/diff_record\.mjs";$/m.exec(text);
  const i = text.indexOf(HOOK_MARK);
  const head = "async function runOneCore(script, args0, sink) {\n";
  const j = text.indexOf(head);
  const sink = /^ {2}if \(sink\) Object\.assign\(sink, .*$/m.exec(text);
  if (!imp || i < 0 || j < i || !sink) return null;
  return [imp[0], text.slice(i, j + head.length), sink[0]].join("\n");
}

// One recorder for both trees: tree A's diff_record.mjs goes into tree B; the hooks of harness.mjs must be equal.
export function unifyRecorder(ra, rb) {
  const [ha, hb] = [ra, rb].map((r) => recorderHook(readFileSync(join(r, TESTS_REL, "harness.mjs"), "utf8")));
  if (!ha || !hb || ha !== hb) throw new Error("the recorder hook of harness.mjs differs between the trees (or is missing): one recorder must record both");
  const rec = readFileSync(join(ra, RECORDER_REL), "utf8");
  writeFileSync(join(rb, RECORDER_REL), rec);
  return sha256(ha + "\n" + rec);
}

// A tree's dists rebuilt from its source (pure: the tree's own build-workflow.mjs, no esbuild), RUN_SHA256 first.
export function rebuildDists(root) {
  const mod = pathToFileURL(join(root, "plugins", "max", "scripts", "build-workflow.mjs")).href;
  const code =
    'import { readFileSync, writeFileSync } from "node:fs";\n' +
    "const B = await import(" + JSON.stringify(mod) + ");\n" +
    'let s = readFileSync(B.SRC, "utf8");\n' +
    "s = B.withRunDigest(s, B.runDigest(s));\n" +
    "writeFileSync(B.SRC, s);\n" +
    "for (const d of B.DISTS) writeFileSync(B.distPath(d), B.buildLines(B.viewFor(s, d)));\n";
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error("rebuilding the dists of " + root + " failed: " + r.stderr);
}

// Seed a change: each [from, to] must occur exactly once in the source; then the dists are rebuilt.
export function seedTree(root, pairs) {
  const p = join(root, SRC_REL);
  let s = readFileSync(p, "utf8");
  for (const [from, to] of pairs) {
    const n = s.split(from).length - 1;
    if (n !== 1) throw new Error("seed " + JSON.stringify(from) + " occurs " + n + " times in the source, not once");
    s = s.replace(from, () => to);
  }
  writeFileSync(p, s);
  rebuildDists(root);
}

export function testFiles(root) {
  return readdirSync(join(root, TESTS_REL)).filter((f) => f.endsWith(".test.mjs") && f !== SELF_TEST).sort();
}

const unxml = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// The tests of a junit report: {passed: [key], failed: [key]}; a key is "<file> > <suite> > ... > <name>", and a
// key used twice gets " #2", " #3".
export function parseJunit(xml) {
  const out = { passed: [], failed: [] };
  const stack = [];
  const used = new Map();
  const key = (file, name) => {
    const k = [file].concat(stack, [name]).join(" > ");
    const n = (used.get(k) || 0) + 1;
    used.set(k, n);
    return n > 1 ? k + " #" + n : k;
  };
  const re = /<testsuite\b([^>]*)>|<\/testsuite>|<testcase\b([^>]*?)(\/?)>/g;
  for (let m; (m = re.exec(xml)); ) {
    if (m[1] !== undefined) stack.push(unxml((/\bname="([^"]*)"/.exec(m[1]) || [])[1] || ""));
    else if (m[0] === "</testsuite>") stack.pop();
    else {
      const a = m[2];
      const name = unxml((/\bname="([^"]*)"/.exec(a) || [])[1] || "");
      const file = basename(unxml((/\bfile="([^"]*)"/.exec(a) || [])[1] || "?"));
      (/\bfailure="/.test(a) ? out.failed : out.passed).push(key(file, name));
    }
  }
  return out;
}

// Run the files in a prepared tree with the recorder on; return the test counts and the passed and failed tests.
export function recordTree(root, outDir, files, { jobs } = {}) {
  mkdirSync(outDir, { recursive: true });
  const have = new Set(testFiles(root));
  const run = files.filter((f) => have.has(f));
  const counts = { files: run.length, tests: 0, pass: 0, fail: 0, status: null, passed: [], failed: [] };
  if (!run.length) return counts;
  const logPath = join(outDir, "..", basename(outDir) + ".out.txt");
  const xmlPath = join(outDir, "..", basename(outDir) + ".junit.xml");
  const fd = openSync(logPath, "w");
  // (a run from inside a node --test process must not inherit its test-runner context: it would report to the
  // outer runner, not run the files as their own suite)
  const env = Object.assign({}, process.env, { MAX_DIFF_RECORD: outDir });
  delete env.NODE_TEST_CONTEXT;
  const args = ["--test", "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=junit", "--test-reporter-destination=" + xmlPath]
    .concat(jobs ? ["--test-concurrency=" + jobs] : [])
    .concat(run.map((f) => join(TESTS_REL, f)));
  const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  counts.status = r.status;
  const text = readFileSync(logPath, "utf8");
  for (const k of ["tests", "pass", "fail"]) {
    const m = new RegExp("^ℹ " + k + " (\\d+)$", "m").exec(text);
    if (m) counts[k] = Number(m[1]);
  }
  if (existsSync(xmlPath)) Object.assign(counts, parseJunit(readFileSync(xmlPath, "utf8")));
  counts.log = logPath;
  return counts;
}

// Read a record dir: the runs, with every text sha resolved.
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

// ---- pins and versions ----

const TABLES = ["PROGRAM_SHA256", "ROLE_SHA256", "SHARED_SHA256"];

export function readPins(root) {
  const src = readFileSync(join(root, SRC_REL), "utf8");
  const ver = (/\nconst FLEET_VERSION = "([^"]+)";/.exec(src) || [])[1];
  const tables = {};
  for (const name of TABLES) {
    const m = new RegExp("\\nconst " + name + " = (\\{[\\s\\S]*?\\n\\});").exec(src);
    if (m) tables[name] = JSON.parse(m[1].replace(/,(\s*\})$/, "$1"));
  }
  const run = (/\nconst RUN_SHA256 = "([0-9a-f]{64})";/.exec(src) || [])[1];
  return { ver, tables, run };
}

// The pins that differ between two trees, per table and key; RUN_SHA256 (the child's code digest) is exempt.
export function pinDiffs(ra, rb) {
  const a = readPins(ra).tables;
  const b = readPins(rb).tables;
  const out = [];
  for (const t of TABLES) {
    const ta = a[t] || {};
    const tb = b[t] || {};
    for (const k of [...new Set(Object.keys(ta).concat(Object.keys(tb)))].sort())
      if (ta[k] !== tb[k]) out.push({ table: t, key: k, a: k in ta ? ta[k] : null, b: k in tb ? tb[k] : null });
  }
  return out;
}

export function versionRe(v) {
  return new RegExp("(?<![0-9A-Za-z.@-])" + reEsc(v) + "(?![0-9A-Za-z-]|\\.[0-9])", "g");
}

function walkFiles(d, out = []) {
  if (!existsSync(d)) return out;
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

// The committed version-pin sites: [{file, pattern, reason}]. {V} in a pattern is the version, regex-escaped;
// {VE} is its regex-escaped text as it stands inside a regex literal.
export function loadSites(path) {
  const j = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(j.sites)) throw new Error("version sites " + path + ": no sites list");
  return j.sites.map((x, i) => {
    for (const k of ["file", "pattern", "reason"]) if (typeof x[k] !== "string" || !x[k]) throw new Error("version site " + (i + 1) + " of " + path + ": no " + k);
    if (!/\{VE?\}/.test(x.pattern)) throw new Error("version site " + (i + 1) + " of " + path + ": the pattern names no {V} or {VE}");
    return { file: x.file, pattern: x.pattern, reason: x.reason };
  });
}

// Each line where B's harness.mjs differs from A's, once each tree's version is a token: [{line, a, b}].
export function harnessDrift(ta, tb, va, vb) {
  const tok = (t, v) => (v ? t.replace(versionRe(v), "<V>").split(reEsc(v)).join("<VE>") : t).split("\n");
  const la = tok(ta, va);
  const lb = tok(tb, vb);
  const ra = ta.split("\n");
  const rb = tb.split("\n");
  const out = [];
  for (let i = 0; i < Math.max(la.length, lb.length); i++) if (la[i] !== lb[i]) out.push({ line: i + 1, a: ra[i] === undefined ? null : ra[i], b: rb[i] === undefined ? null : rb[i] });
  return out;
}

const TEXT_EXT = /\.(?:m?js|py|md|json|txt|toml|ya?ml|php|sh)$/;

// Move tree A's copy to tree B's version, at the version sites only, then rebuild A's dists. Returns
// {from, to, edits: [{file, line, before, after}]}, or null when the versions are equal. Throws when the old
// version stays in a fixture.
export function alignVersion(ra, rb, { rebuild = true, sites = null } = {}) {
  const from = readPins(ra).ver;
  const to = readPins(rb).ver;
  if (!from || !to || from === to) return null;
  const edits = [];
  const editLines = (abs, f) => {
    const t = readFileSync(abs, "utf8");
    const lines = t.split("\n");
    let changed = false;
    lines.forEach((l, i) => {
      const u = f(l, i, lines);
      if (u !== l) {
        edits.push({ file: posix(relative(ra, abs)), line: i + 1, before: l, after: u });
        lines[i] = u;
        changed = true;
      }
    });
    if (changed) writeFileSync(abs, lines.join("\n"));
  };
  const defLine = 'const FLEET_VERSION = "' + from + '";';
  const plainSeg = "/max/" + from + "/";
  const escSeg = "max\\/" + reEsc(from) + "\\/";
  // the source's FLEET_VERSION line, and the /max/<version>/ segments of src and tests
  for (const abs of walkFiles(join(ra, "plugins", "max", "src")).concat(walkFiles(join(ra, TESTS_REL))).sort()) {
    if (!TEXT_EXT.test(abs)) continue;
    const isSrc = abs === join(ra, SRC_REL);
    editLines(abs, (l) => {
      let u = isSrc && l === defLine ? 'const FLEET_VERSION = "' + to + '";' : l;
      u = u.split(plainSeg).join("/max/" + to + "/").split(escSeg).join("max\\/" + reEsc(to) + "\\/");
      return u;
    });
  }
  // the README heading and the marketplace entry of max
  const readme = join(ra, "README.md");
  if (existsSync(readme)) editLines(readme, (l) => (l === "### max (v" + from + ")" ? "### max (v" + to + ")" : l));
  const mkt = join(ra, ".claude-plugin", "marketplace.json");
  if (existsSync(mkt)) {
    let inMax = false;
    editLines(mkt, (l) => {
      if (/^\s*"name": "max",?$/.test(l)) inMax = true;
      else if (/^\s*\}/.test(l)) inMax = false;
      if (inMax && new RegExp('^(\\s*"version": )"' + reEsc(from) + '"(,?)$').test(l)) return l.replace('"' + from + '"', '"' + to + '"');
      return l;
    });
  }
  // the committed version-pin sites (tree A's list): each must match at least once
  const siteList = sites || (existsSync(join(ra, VERSION_SITES_REL)) ? loadSites(join(ra, VERSION_SITES_REL)) : []);
  const siteProblems = [];
  siteList.forEach((x, n) => {
    const abs = join(ra, x.file);
    const re = new RegExp(x.pattern.split("{VE}").join(reEsc(reEsc(from))).split("{V}").join(reEsc(from)), "g");
    let hits = 0;
    if (existsSync(abs))
      editLines(abs, (l) =>
        l.replace(re, (m) => {
          hits++;
          return m.split(reEsc(from)).join(reEsc(to)).split(from).join(to);
        }),
      );
    if (!hits) siteProblems.push("version site " + (n + 1) + " (" + x.file + " /" + x.pattern + "/) matched nothing");
  });
  // the old version must not stay in a fixture: tests/fixtures, harness.mjs, the source's code lines
  const re = versionRe(from);
  const stays = [];
  const fixtures = walkFiles(join(ra, TESTS_REL, "fixtures")).concat([join(ra, TESTS_REL, "harness.mjs")]).concat(walkFiles(join(ra, "plugins", "max", "src")));
  for (const abs of fixtures.sort()) {
    if (!existsSync(abs)) continue;
    const code = /\.m?js$/.test(abs);
    readFileSync(abs, "utf8")
      .split("\n")
      .forEach((l, i) => {
        if (code && /^\s*\/\//.test(l)) return;
        re.lastIndex = 0;
        if (re.test(l)) stays.push(posix(relative(ra, abs)) + ":" + (i + 1));
      });
  }
  if (stays.length) throw new Error("version " + from + " stays in a fixture: " + stays.join(", ") + "; the alignment rewrites only the version sites, so this pair cannot be compared aligned");
  if (rebuild) rebuildDists(ra);
  // one entry per line: the first text before, the last after
  const byLine = new Map();
  for (const e of edits) {
    const k = e.file + ":" + e.line;
    if (byLine.has(k)) byLine.get(k).after = e.after;
    else byLine.set(k, Object.assign({}, e));
  }
  const out = [...byLine.values()].sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line));
  return { from, to, edits: out, siteProblems };
}

// ---- normalizations ----

// The normalizations of one tree, in the order they apply: [{name, re, to}]. FLEET_VERSION is a token only when
// opts.version is set (the trees were not aligned).
export function treeNorms(root, { version = false } = {}) {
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
  if (version && ver) {
    out.push({ name: "FLEET_VERSION", re: versionRe(ver), to: "<FLEET_VERSION>" });
    out.push({ name: "FLEET_VERSION (regex form)", re: new RegExp("(?<![0-9])" + reEsc(reEsc(ver)) + "(?![0-9])", "g"), to: "<FLEET_VERSION>" });
  }
  const temps = [...new Set(["/tmp", "/var/tmp", "/dev/shm", tmpdir()].flatMap((t) => (existsSync(t) ? [t, realpathSync(t)] : [t])))];
  out.push({ name: "temp path", re: new RegExp("(?:" + temps.map(reEsc).join("|") + ")/[^/\\s\"'`\\\\:;,)\\]}]+", "g"), to: "<TMP>" });
  return out;
}

// ---- masks ----

export function loadMasks(path, { extra = false } = {}) {
  const j = JSON.parse(readFileSync(path, "utf8"));
  const list = Array.isArray(j) ? j : j.masks;
  if (!Array.isArray(list)) throw new Error("mask file " + path + ": no masks list");
  return list.map((m, i) => {
    for (const k of ["name", "reason", "pattern"])
      if (typeof m[k] !== "string" || !m[k]) throw new Error("mask " + i + " of " + path + ": no " + k);
    for (const k of ["file", "scenario", "replace"])
      if (k in m && (typeof m[k] !== "string" || (k !== "replace" && !m[k]))) throw new Error("mask " + i + " of " + path + ": " + k + " is not a string");
    const replace = typeof m.replace === "string" ? m.replace : null;
    const flags = (m.flags || "").replace(/g/g, "");
    return { name: m.name, reason: m.reason, pattern: m.pattern, flags: m.flags || "", re: new RegExp(m.pattern, replace === null ? flags : flags + "g"), file: m.file || null, scenario: m.scenario || null, replace, extra };
  });
}

// ---- normalize and mask one run ----

function prepareRun(run, norms, allMasks, stats) {
  // a mask with a file (a test file name) or a scenario (a regex of the scenario name) applies only there
  const masks = allMasks.filter((m) => (!m.file || m.file === run.file) && (!m.scenario || new RegExp(m.scenario).test(run.scenario)));
  const swaps = masks.filter((m) => m.replace !== null);
  const drops = masks.filter((m) => m.replace === null);
  const hit = (key, field) => {
    stats[key] = stats[key] || {};
    stats[key][field] = (stats[key][field] || 0) + 1;
  };
  const dropOf = (l) => drops.find((k) => {
    k.re.lastIndex = 0;
    return k.re.test(l);
  });
  const str = (s, field) => {
    for (const n of norms)
      s = s.replace(n.re, () => {
        hit("norm:" + n.name, field);
        return n.to;
      });
    for (const m of swaps) {
      m.re.lastIndex = 0;
      s = s.replace(m.re, (...a) => {
        hit("mask:" + m.name, field);
        const groups = a.slice(1, -2);
        return m.replace.replace(/\$(\d)/g, (_, d) => (groups[Number(d) - 1] === undefined ? "" : groups[Number(d) - 1]));
      });
    }
    if (drops.length && s.includes("\n"))
      s = s
        .split("\n")
        .filter((l) => {
          const m = dropOf(l);
          if (m) hit("mask:" + m.name, field);
          return !m;
        })
        .join("\n");
    return s;
  };
  const val = (x, field) => {
    if (typeof x === "string") return str(x, field);
    if (Array.isArray(x)) {
      const out = [];
      for (const v of x) {
        if (typeof v === "string") {
          const s = str(v, field);
          const m = dropOf(s);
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
    calls: run.calls.map((c) => ({
      label: str(c.label, "label"),
      prompt: val(c.prompt, "prompt"),
      phase: val(c.phase, "phase"),
      agentType: c.agentType,
      child: c.child,
      model: c.model === undefined ? null : c.model,
      schema: c.schema === undefined ? null : c.schema,
      opts: val(c.opts === undefined ? null : c.opts, "opts"),
    })),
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

// Every place where two JSON values differ: [[path, a, b]], at most cap of them.
function jsonDiffs(a, b, path = "", out = [], cap = 50) {
  if (out.length >= cap || a === b) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object" || Array.isArray(a) !== Array.isArray(b)) {
    out.push([path || "(value)", a, b]);
    return out;
  }
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.max(a.length, b.length) && out.length < cap; i++) jsonDiffs(a[i], b[i], path + "[" + i + "]", out, cap);
    return out;
  }
  const keys = [...new Set(Object.keys(a).concat(Object.keys(b)))];
  for (const k of keys) {
    if (out.length >= cap) break;
    if (!(k in a)) out.push([path + "." + k, undefined, b[k]]);
    else if (!(k in b)) out.push([path + "." + k, a[k], undefined]);
    else jsonDiffs(a[k], b[k], path + "." + k, out, cap);
  }
  const ka = Object.keys(a).filter((k) => k in b).join("\0");
  const kb = Object.keys(b).filter((k) => k in a).join("\0");
  if (ka !== kb && out.length < cap) out.push([path + " (key order)", Object.keys(a), Object.keys(b)]);
  return out;
}

const showJ = (v) => (v === undefined ? "(none)" : clip(v));

// Reports stay readable: at most this many differing lines per field and run (--max-lines); the rest is counted.
export const DEFAULT_MAX_LINES = 20;
const FALLBACK_NOTE = "(more than " + 4_000_000 + " table cells: compared by line index, not by LCS)";
// max lines must be an integer >= 0; anything else is an error, never a default
export function checkMaxLines(n) {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw new Error("max lines must be an integer >= 0, got " + JSON.stringify(n));
  return n;
}
// The LCS table has (lines of A) x (lines of B) cells after the common head and tail are cut off. Above this
// many cells the alignment falls back to a plain index-by-index compare, and the report says so.
export const LCS_CELL_LIMIT = 4_000_000;

// The line lists aligned by an LCS: [{ia, ib, a, b}] one per differing line; a changed line is one entry, an inserted
// or deleted line is one entry (ia or ib null). {capped: true} when the table was too big and the index compare ran.
export function lineDiffs(la, lb) {
  let s = 0;
  while (s < la.length && s < lb.length && la[s] === lb[s]) s++;
  let ea = la.length;
  let eb = lb.length;
  while (ea > s && eb > s && la[ea - 1] === lb[eb - 1]) {
    ea--;
    eb--;
  }
  const n = ea - s;
  const m = eb - s;
  const out = [];
  if (n * m > LCS_CELL_LIMIT) {
    for (let i = s; i < Math.max(ea, eb); i++) if (la[i] !== lb[i] || i >= ea || i >= eb) out.push({ ia: i < ea ? i : null, ib: i < eb ? i : null, a: i < ea ? la[i] : undefined, b: i < eb ? lb[i] : undefined });
    out.capped = true;
    return out;
  }
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i * w + j] = la[s + i] === lb[s + j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  let i = 0;
  let j = 0;
  let dels = [];
  let inss = [];
  const flush = () => {
    for (let t = 0; t < Math.max(dels.length, inss.length); t++) {
      const x = dels[t];
      const y = inss[t];
      out.push({ ia: x === undefined ? null : x, ib: y === undefined ? null : y, a: x === undefined ? undefined : la[x], b: y === undefined ? undefined : lb[y] });
    }
    dels = [];
    inss = [];
  };
  while (i < n || j < m) {
    if (i < n && j < m && la[s + i] === lb[s + j]) {
      flush();
      i++;
      j++;
    } else if (j < m && (i === n || dp[i * w + j + 1] >= dp[(i + 1) * w + j])) inss.push(s + j++);
    else dels.push(s + i++);
  }
  flush();
  return out;
}

// Every difference of two values as {items: [detail], more}: at most max details, "more" counts the rest.
function textDiffs(a, b, max = DEFAULT_MAX_LINES, prefix = "") {
  if (typeof a !== "string" || typeof b !== "string") {
    const all = jsonDiffs(a, b, "", [], 100000);
    return { items: all.slice(0, max).map((d) => "at " + d[0] + ": A " + showJ(d[1]) + " | B " + showJ(d[2])), more: Math.max(0, all.length - max) };
  }
  if (a === b) return { items: [], more: 0 };
  const all = lineDiffs(a.split("\n"), b.split("\n"));
  const show = (v) => clip(v === undefined ? "(none)" : v);
  const items = all.slice(0, max).map((x) => {
    const where = x.ia === x.ib ? prefix + "line " + (x.ia + 1) : prefix + "line " + (x.ia === null ? "-" : x.ia + 1) + " (B line " + (x.ib === null ? "-" : x.ib + 1) + ")";
    return where + ": A " + show(x.a) + " | B " + show(x.b);
  });
  return { items, more: Math.max(0, all.length - max), capped: !!all.capped };
}

// The two call lists aligned by label (a longest common subsequence; on a tie a call of B is left out first):
// [[i, j]] pairs, with i or j null for a call only one side has.
function alignCalls(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) dp[i][j] = a[i - 1].label === b[j - 1].label ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  const out = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1].label === b[j - 1].label) out.push([--i, --j]);
    else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) out.push([null, --j]);
    else out.push([--i, null]);
  }
  return out.reverse();
}

// Every difference of one pair: [{field, call, label, detail}].
export function compareRuns(a, b, max = DEFAULT_MAX_LINES) {
  checkMaxLines(max);
  const out = [];
  // the fallback notice is no difference: weight 0
  const note = (field, call = null, label = null, pre = "") => out.push({ field, call, label, detail: pre + FALLBACK_NOTE, weight: 0, fallback: true });
  const d = (field, detail, call = null, label = null) => detail && out.push({ field, call, label, detail });
  // one difference per differing line; lines past max are one entry that counts them
  const dd = (field, x, call = null, label = null, pre = "") => {
    if (x.capped) note(field, call, label, pre);
    for (const it of x.items) d(field, pre + it, call, label);
    if (x.more) out.push({ field, call, label, detail: "... and " + x.more + " more differing line" + (x.more === 1 ? "" : "s") + " not shown (" + (x.items.length + x.more) + " in this field; raise --max-lines)", weight: x.more });
  };
  dd("args", textDiffs(a.args, b.args, max));
  // (a fallback in args is not possible: not a long text)
  const pairs = alignCalls(a.calls, b.calls);
  const onlyA = pairs.filter(([i, j]) => j === null).map(([i]) => i);
  const onlyB = pairs.filter(([i]) => i === null).map(([, j]) => j);
  const usedB = new Set();
  const callDiffs = [];
  for (const i of onlyA) {
    const label = a.calls[i].label;
    const j = onlyB.find((x) => !usedB.has(x) && b.calls[x].label === label);
    if (j !== undefined) {
      usedB.add(j);
      callDiffs.push({ at: i, field: "calls", call: i, label, detail: "call " + i + " (" + label + ") moved to call " + j + " in B" });
    } else callDiffs.push({ at: i, field: "calls", call: i, label, detail: "call " + i + " (" + label + ") only in A" });
  }
  for (const j of onlyB) if (!usedB.has(j)) callDiffs.push({ at: j, field: "calls", call: j, label: b.calls[j].label, detail: "call " + j + " (" + b.calls[j].label + ") only in B" });
  for (const [i, j] of pairs) {
    if (i === null || j === null) continue;
    const ca = a.calls[i];
    const cb = b.calls[j];
    for (const k of ["prompt", "phase", "agentType", "child", "model", "schema", "opts"]) {
      const x = textDiffs(ca[k] === undefined ? null : ca[k], cb[k] === undefined ? null : cb[k], max);
      const pre = i !== j ? "(B call " + j + ") " : "";
      if (x.capped) callDiffs.push({ at: i, field: k, call: i, label: ca.label, detail: pre + FALLBACK_NOTE, weight: 0, fallback: true });
      for (const it of x.items) callDiffs.push({ at: i, field: k, call: i, label: ca.label, detail: pre + it });
      if (x.more) callDiffs.push({ at: i, field: k, call: i, label: ca.label, detail: pre + "... and " + x.more + " more differing line" + (x.more === 1 ? "" : "s") + " not shown (raise --max-lines)", weight: x.more });
    }
  }
  callDiffs.sort((x, y) => x.at - y.at);
  for (const c of callDiffs) {
    d(c.field, c.detail, c.call, c.label);
    if (c.weight !== undefined) out[out.length - 1].weight = c.weight;
    if (c.fallback) out[out.length - 1].fallback = true;
  }
  {
    // the log lines, aligned by an LCS: one inserted line is one difference
    const all = lineDiffs(a.logs, b.logs);
    const show = (v) => clip(v === undefined ? "(none)" : v);
    if (all.capped) note("logs");
    for (const x of all.slice(0, max)) d("logs", "log line " + (x.ia === x.ib ? x.ia : (x.ia === null ? "-" : x.ia) + " (B line " + (x.ib === null ? "-" : x.ib) + ")") + ": A " + show(x.a) + " | B " + show(x.b));
    if (all.length > max) {
      const more = all.length - max;
      out.push({ field: "logs", call: null, label: null, detail: "... and " + more + " more differing line" + (more === 1 ? "" : "s") + " not shown (" + all.length + " in this field; raise --max-lines)", weight: more });
    }
  }
  for (const k of ["phases", "childPhases", "unscripted"]) dd(k, textDiffs(a[k], b[k], max));
  // every differing field of the outcome
  {
    const all = jsonDiffs(a.outcome, b.outcome, "", [], 100000);
    for (const [p, x, y] of all.slice(0, max)) d("outcome", "at " + p + ": A " + showJ(x) + " | B " + showJ(y));
    if (all.length > max) out.push({ field: "outcome", call: null, label: null, detail: "... and " + (all.length - max) + " more differing fields not shown (raise --max-lines)", weight: all.length - max });
  }
  return out;
}

const keyOf = (r) => JSON.stringify([r.file, r.scenario, r.idx]);

// Pair and compare two record sets. Returns the report object.
export function compareRecords(runsA, runsB, { normsA = [], normsB = [], masks = [], maxLines = DEFAULT_MAX_LINES } = {}) {
  checkMaxLines(maxLines);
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
    const ds = compareRuns(a, b, maxLines);
    if (!ds.length) identical++;
    for (const x of ds) differences.push(Object.assign({ file: a.file, scenario: a.scenario, run: a.idx }, x));
  }
  for (const [k, b] of B) if (!A.has(k)) onlyB.push(b);
  for (const r of onlyA) differences.push({ file: r.file, scenario: r.scenario, run: r.idx, field: "run", call: null, label: null, detail: "run only in A (" + r.calls.length + " calls)" });
  for (const r of onlyB) differences.push({ file: r.file, scenario: r.scenario, run: r.idx, field: "run", call: null, label: null, detail: "run only in B (" + r.calls.length + " calls)" });
  const files = new Set(runsA.concat(runsB).map((r) => r.file));
  const maskRows = masks.map((m) => {
    const hits = { A: stats.A["mask:" + m.name] || {}, B: stats.B["mask:" + m.name] || {} };
    const applicable = !m.file || files.has(m.file);
    return { name: m.name, reason: m.reason, pattern: m.pattern, flags: m.flags, replace: m.replace, file: m.file, scenario: m.scenario, extra: !!m.extra, applicable, hits };
  });
  const maskProblems = maskRows.filter((m) => m.applicable && sumHits(m.hits.A) + sumHits(m.hits.B) === 0).map((m) => "mask " + m.name + " had 0 hits");
  return {
    runs: { A: A.size, B: B.size, paired, identical, different: paired - identical, onlyA: onlyA.length, onlyB: onlyB.length },
    differences,
    masks: maskRows,
    maskProblems,
    newFailures: [],
    normalizations: [...new Set(normsA.concat(normsB).map((n) => n.name))].map((name) => ({ name, hits: { A: stats.A["norm:" + name] || {}, B: stats.B["norm:" + name] || {} } })),
  };
}

function sumHits(h) {
  return Object.values(h).reduce((s, v) => s + v, 0);
}

export function exitCode(rep) {
  return rep.differences.length || (rep.maskProblems || []).length || (rep.newFailures || []).length || (rep.siteProblems || []).length ? 1 : 0;
}

const BANG = "!!!!!!!!";

export function formatReport(rep) {
  const L = [];
  if (rep.a !== undefined) L.push("differential harness: A = " + rep.a + ", B = " + rep.b);
  if (rep.recorder) L.push("recorder: tree A's diff_record.mjs in both trees; hook and recorder sha256 " + rep.recorder);
  for (const f of rep.maskFiles || []) {
    if (f.extra) L.push(BANG + " EXTRA MASKS NOT FROM TREE A: " + f.path + " sha256 " + f.sha256 + " " + BANG);
    else L.push("mask file " + f.path + " sha256 " + f.sha256);
  }
  if (rep.tests)
    for (const s of ["A", "B"]) {
      const t = rep.tests[s];
      L.push("  tests " + s + ": " + t.files + " files, " + t.tests + " tests, " + t.pass + " pass, " + t.fail + " fail");
    }
  if (rep.files) L.push("  files: " + rep.files.run + " run" + (rep.files.onlyA.length ? "; only in A: " + rep.files.onlyA.join(", ") : "") + (rep.files.onlyB.length ? "; only in B: " + rep.files.onlyB.join(", ") : ""));
  if (rep.aligned) {
    L.push("version alignment: A moved from " + rep.aligned.from + " to " + rep.aligned.to + " (" + rep.aligned.edits.length + " lines; A's dists rebuilt):");
    for (const e of rep.aligned.edits) L.push("  " + e.file + ":" + e.line + ": " + clip(e.after.trim(), 140));
  } else if (rep.aligned === null) L.push("version alignment: none (same FLEET_VERSION)");
  else if (rep.aligned === false) L.push("version alignment: off (--no-align); FLEET_VERSION is a token");
  if (rep.pins) L.push("pins: " + rep.pins.length + " differ");
  L.push("normalizations (hits A / B):");
  for (const n of rep.normalizations) L.push("  " + n.name + ": " + sumHits(n.hits.A) + " / " + sumHits(n.hits.B));
  L.push("masks (hits A / B):" + (rep.masks.length ? "" : " none declared"));
  for (const m of rep.masks) {
    const head = "  " + m.name + " /" + m.pattern + "/" + m.flags + (m.replace !== null && m.replace !== undefined ? " -> " + m.replace : "") + (m.file ? " in " + m.file : "") + (m.scenario ? " scenario /" + m.scenario + "/" : "") + (m.extra ? " (EXTRA)" : "");
    if (!m.applicable) L.push(head + ": not applicable (" + m.file + " did not run); reason: " + m.reason);
    else L.push(head + ": " + sumHits(m.hits.A) + " / " + sumHits(m.hits.B) + " (A " + JSON.stringify(m.hits.A) + ", B " + JSON.stringify(m.hits.B) + "); reason: " + m.reason);
  }
  for (const p of rep.maskProblems || []) L.push("MASK PROBLEM: " + p);
  for (const p of rep.siteProblems || []) L.push("SITE PROBLEM: " + p);
  if ((rep.harnessDrift || []).length) {
    const n = rep.harnessDrift.length;
    L.push(BANG + " WARNING: B's harness.mjs differs from A's outside the version lines: " + n + " line" + (n === 1 ? "" : "s") + " " + BANG);
    for (const d of rep.harnessDrift.slice(0, 10)) L.push("  harness.mjs:" + d.line + ": A " + clip(d.a === null ? "(none)" : d.a, 120) + " | B " + clip(d.b === null ? "(none)" : d.b, 120));
  }
  if ((rep.newFailures || []).length) {
    L.push(BANG + " TESTS THAT PASS IN A FAIL IN B: " + rep.newFailures.length + " " + BANG);
    for (const t of rep.newFailures) L.push("  " + t);
  }
  const r = rep.runs;
  L.push("runs: A " + r.A + ", B " + r.B + "; paired " + r.paired + ", identical " + r.identical + ", different " + r.different + "; only in A " + r.onlyA + ", only in B " + r.onlyB);
  rep.differences.forEach((x, i) => {
    const where = x.call === null ? x.field : "call " + x.call + " (" + x.label + ") " + x.field;
    const at = x.field === "pin" ? x.file + " " + x.scenario + "." + x.label : x.file + " > " + x.scenario + " > run " + x.run;
    L.push("  " + (i + 1) + ". " + at + ": " + (x.field === "pin" ? "" : where + ": ") + x.detail);
  });
  const fb = rep.differences.filter((x) => x.fallback).length;
  if (fb) L.push("note: " + fb + " field" + (fb === 1 ? "" : "s") + " too long for the LCS (more than " + LCS_CELL_LIMIT + " table cells) were compared by line index; counts there can be too high");
  const total = rep.differences.reduce((n, x) => n + (x.weight ?? 1), 0);
  L.push("RESULT: " + total + " difference" + (total === 1 ? "" : "s"));
  return L.join("\n");
}

// ---- the whole tool ----

export function diffTrees({ a, b, files = null, repo = process.cwd(), jobs = null, keep = false, scratch = null, align = true, extraMasks = null, maxLines = DEFAULT_MAX_LINES }) {
  checkMaxLines(maxLines);
  const dir = scratch || mkdtempSync(join(tmpdir(), "max-diff-"));
  try {
    const ra = prepareTree(a, join(dir, "a"), repo);
    const rb = prepareTree(b, join(dir, "b"), repo);
    const recorder = unifyRecorder(ra, rb);
    const drift = harnessDrift(readFileSync(join(ra, TESTS_REL, "harness.mjs"), "utf8"), readFileSync(join(rb, TESTS_REL, "harness.mjs"), "utf8"), readPins(ra).ver, readPins(rb).ver);
    const pins = pinDiffs(ra, rb);
    const aligned = align ? alignVersion(ra, rb) : false;
    const maskFiles = [];
    let masks = [];
    const own = join(ra, MASKS_REL);
    if (existsSync(own)) {
      maskFiles.push({ path: "A:" + MASKS_REL, sha256: sha256(readFileSync(own, "utf8")), extra: false });
      masks = masks.concat(loadMasks(own));
    }
    if (extraMasks) {
      maskFiles.push({ path: resolve(extraMasks), sha256: sha256(readFileSync(extraMasks, "utf8")), extra: true });
      masks = masks.concat(loadMasks(extraMasks, { extra: true }));
    }
    const fa = testFiles(ra);
    const fb = testFiles(rb);
    const want = files ? files : [...new Set(fa.concat(fb))].sort();
    const sa = new Set(fa);
    const sb = new Set(fb);
    const run = want.filter((f) => sa.has(f) && sb.has(f));
    const ta = recordTree(ra, join(dir, "rec-a"), run, { jobs });
    const tb = recordTree(rb, join(dir, "rec-b"), run, { jobs });
    const rep = compareRecords(loadRecords(join(dir, "rec-a")), loadRecords(join(dir, "rec-b")), { normsA: treeNorms(ra, { version: !align }), normsB: treeNorms(rb, { version: !align }), masks, maxLines });
    for (const p of pins) rep.differences.push({ file: "(pins)", scenario: p.table, run: null, field: "pin", call: null, label: p.key, detail: "A " + (p.a || "(none)") + " | B " + (p.b || "(none)") });
    const passedA = new Set(ta.passed);
    rep.newFailures = tb.failed.filter((k) => passedA.has(k));
    rep.a = a;
    rep.b = b;
    rep.recorder = recorder;
    rep.pins = pins;
    rep.aligned = aligned;
    rep.siteProblems = aligned ? aligned.siteProblems : [];
    rep.harnessDrift = drift;
    rep.maskFiles = maskFiles;
    rep.tests = { A: ta, B: tb };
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
    else if (["--a", "--b", "--files", "--extra-masks", "--json", "--jobs", "--repo", "--max-lines"].includes(k) && i + 1 < argv.length) opt[k.slice(2)] = argv[++i];
    else {
      process.stderr.write("unknown or incomplete argument " + JSON.stringify(k) + "\n");
      return 2;
    }
  }
  if ("max-lines" in opt && !/^\d+$/.test(opt["max-lines"])) {
    process.stderr.write("diff_harness: --max-lines needs an integer >= 0, got " + JSON.stringify(opt["max-lines"]) + "\n");
    return 2;
  }
  if (!opt.a || !opt.b) {
    process.stderr.write("usage: diff_harness.mjs --a <tree> --b <tree> [--files f,...] [--json out] [--jobs N] [--repo dir] [--keep] [--no-align] [--extra-masks file] [--max-lines N]\n");
    return 2;
  }
  let rep;
  try {
    rep = diffTrees({
      a: opt.a,
      b: opt.b,
      files: opt.files ? opt.files.split(",").map((f) => f.trim()).filter(Boolean) : null,
      repo: opt.repo || process.cwd(),
      jobs: opt.jobs ? Number(opt.jobs) : null,
      keep: !!opt.keep,
      align: !opt.noAlign,
      extraMasks: opt["extra-masks"] || null,
      maxLines: "max-lines" in opt ? Number(opt["max-lines"]) : DEFAULT_MAX_LINES,
    });
  } catch (e) {
    process.stderr.write("diff_harness: " + e.message + "\n");
    return 2;
  }
  process.stdout.write(formatReport(rep) + "\n");
  if (opt.keep) process.stdout.write("scratch kept: " + rep.scratch + "\n");
  if (opt.json) writeFileSync(opt.json, JSON.stringify(rep, null, 1) + "\n");
  return exitCode(rep);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) process.exit(main(process.argv.slice(2)));
