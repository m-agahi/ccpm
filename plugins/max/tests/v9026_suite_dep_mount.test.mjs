// max 9.0.26 (yaadgaar #260, option b): the suite copy gets read-only access to the worktree's ignored dependency
// dirs. suite_run.py's copy holds the tracked files only, so a node --test file that imports a package from an ignored
// node_modules failed there (tests 1, pass 0, fail 1: a red record) while it is green in the worktree. The program
// (never an agent) picks the dirs: a fixed allowlist of names (node_modules, .venv, venv) at the repo root and in
// package roots (a dir of the judged tree with a tracked package.json or pyproject.toml), each only when git reports it
// ignored, it is untracked in the judged tree, a real dir (no symlink on its path) inside the worktree. The run's init
// bind-mounts each one read-only into the copy (and over its own worktree path) before it drops its capabilities.
// The program prints deps: {digest, mounted: [{path, digest}], skipped: [{path, reason}]}, inside the record digest;
// the workflow binds the record to deps.digest, and a held red record with a mounted dir never skips the re-run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readdirSync, symlinkSync, mkdirSync, readFileSync, chmodSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, HAVE_PY, SOURCE, ARGS, happy, run, inputsOf, call, spawnSync, suiteOut } from "./harness.mjs";

const PROG = join(HERE, "..", "scripts", "suite_run.py");
const LF = String.fromCharCode(10);
const HEX64 = /^[0-9a-f]{64}$/;

function g(cwd, ...a) {
  const r = spawnSync("git", a, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.status !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
const NS_PROBE = spawnSync("unshare", ["--user", "--map-current-user", "--keep-caps", "--pid", "--fork", "--kill-child=SIGKILL", "--mount", "--mount-proc", "true"], { encoding: "utf8" });
const NO_NS = NS_PROBE.status === 0 ? false : "needs an unprivileged user + PID + mount namespace (unshare probe: " + (NS_PROBE.error ? String(NS_PROBE.error.message) : "exit " + NS_PROBE.status) + ")";
const NODE_TEST = spawnSync("node", ["--test", "--help"], { encoding: "utf8" });
const NO_NODE = NODE_TEST.error ? "needs node on PATH" : false;
const SKIP = !HAVE_PY || NO_NS || NO_NODE;

function prog(args, env) {
  const r = spawnSync("python3", ["-I", PROG].concat(args), { encoding: "utf8", env: Object.assign({ PATH: process.env.PATH, HOME: tmpdir() }, env || {}) });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}
const DEP = "module.exports = 42\n";
const TEST_JS = "const test = require('node:test');\nconst assert = require('node:assert');\ntest('dep', () => assert.equal(require('dep'), 42));\n";
// a repo <d>/wt: tracked files (files), node_modules/dep in <root>/node_modules (ignored unless track), committed;
// the judged tree is HEAD's tree
function fixture(o = {}) {
  const d = mkdtempSync(join(tmpdir(), "max-9026-"));
  const wt = join(d, "wt");
  mkdirSync(wt, { recursive: true });
  const files = Object.assign({ ".gitignore": "node_modules/\n.venv\nvenv/\n", "t.test.js": TEST_JS, "package.json": "{}\n" }, o.files || {});
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(wt, p, ".."), { recursive: true });
    writeFileSync(join(wt, p), t);
  }
  const nm = join(wt, o.root || "", "node_modules", "dep");
  if (o.dep !== false) {
    mkdirSync(nm, { recursive: true });
    writeFileSync(join(nm, "index.js"), DEP);
  }
  g(wt, "init", "-q", "-b", "master");
  g(wt, "add", "-A");
  if (o.track) g(wt, "add", "-f", join(o.root || "", "node_modules"));
  g(wt, "commit", "-qm", "base");
  return { d, wt, tree: g(wt, "rev-parse", "HEAD^{tree}") };
}
const clean = (f) => rmSync(f.d, { recursive: true, force: true });
// the baseline the workflow takes before any test writer runs: {path: full digest}
function baseline(f) {
  const r = prog(["baseline", f.wt, f.tree]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.status, "ok", JSON.stringify(r.out));
  return JSON.stringify(Object.fromEntries(r.out.dirs.map((x) => [x.path, x.digest])));
}
const CMD = "node --test <paths> t.test.js";

test("9.0.26 #260: a node --test file that imports a package from an ignored node_modules is a GREEN record in the copy", { skip: SKIP }, () => {
  const f = fixture();
  try {
    const r = prog([f.wt, f.tree, CMD, "{}", baseline(f)]);
    assert.equal(r.code, 0, r.err);
    const o = r.out;
    assert.equal(o.status, "ran", JSON.stringify(o));
    assert.equal(o.exit_code, 0, JSON.stringify(o));
    assert.deepEqual([o.passed, o.failed], [1, 0]);
    assert.equal(o.deps.mounted.length, 1, JSON.stringify(o.deps));
    assert.equal(o.deps.mounted[0].path, "node_modules");
    assert.match(o.deps.mounted[0].digest, HEX64);
    assert.match(o.deps.digest, HEX64);
    // the copy is gone, and no mount point or file is left in the worktree
    assert.deepEqual(readdirSync(join(f.d, "scratch")).filter((x) => x.startsWith("copy-")), []);
    assert.deepEqual(readdirSync(join(f.wt, "node_modules")), ["dep"]);
  } finally {
    clean(f);
  }
});

test("9.0.26 #260: a package root's ignored node_modules (a dir with a tracked package.json) is mounted too", { skip: SKIP }, () => {
  const f = fixture({ root: "packages/a", files: { "t.test.js": "", "packages/a/package.json": "{}\n", "packages/a/t.test.js": TEST_JS } });
  try {
    const o = prog([f.wt, f.tree, "node --test packages/a/t.test.js", "{}", baseline(f)]).out;
    assert.equal(o.exit_code, 0, JSON.stringify(o));
    assert.deepEqual(o.deps.mounted.map((m) => m.path), ["packages/a/node_modules"]);
  } finally {
    clean(f);
  }
});

test("9.0.26 #260 (negative): a TRACKED dir named node_modules is not mounted (the copy holds it already)", { skip: SKIP }, () => {
  const f = fixture({ track: true });
  try {
    const o = prog([f.wt, f.tree, CMD, "{}", baseline(f)]).out;
    assert.equal(o.exit_code, 0, JSON.stringify(o));
    assert.deepEqual(o.deps.mounted, []);
    assert.deepEqual(o.deps.skipped, [{ path: "node_modules", reason: "tracked" }]);
  } finally {
    clean(f);
  }
});

test("9.0.26 #260 (negative): a dep dir that is a symlink (to outside the worktree) is skipped, never mounted", { skip: SKIP }, () => {
  const f = fixture({ dep: false });
  const out = mkdtempSync(join(tmpdir(), "max-9026-out-"));
  try {
    mkdirSync(join(out, "dep"));
    writeFileSync(join(out, "dep", "index.js"), DEP);
    symlinkSync(out, join(f.wt, "node_modules"));
    symlinkSync(out, join(f.wt, ".venv"));
    const o = prog([f.wt, f.tree, CMD, "{}", baseline(f)]).out;
    assert.deepEqual(o.deps.mounted, []);
    assert.deepEqual(o.deps.skipped, [{ path: ".venv", reason: "symlink" }, { path: "node_modules", reason: "symlink" }]);
    // as before 9.0.26: the copy lacks the package, so the run is red
    assert.equal(o.status, "ran");
    assert.notEqual(o.exit_code, 0);
  } finally {
    clean(f);
    rmSync(out, { recursive: true, force: true });
  }
});

test("9.0.26 #260 (negative): a dir that git does not report as ignored is not mounted", { skip: SKIP }, () => {
  const f = fixture({ dep: false, files: { ".gitignore": "" } });
  try {
    mkdirSync(join(f.wt, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(f.wt, "node_modules", "dep", "index.js"), DEP);
    const o = prog([f.wt, f.tree, CMD, "{}", baseline(f)]).out;
    assert.deepEqual(o.deps.mounted, []);
    assert.deepEqual(o.deps.skipped, [{ path: "node_modules", reason: "not_ignored" }]);
  } finally {
    clean(f);
  }
});

test("9.0.26 #260 (negative): a test cannot write into the mounted dir, by the copy's path or the worktree's own path", { skip: SKIP }, () => {
  const W = "const test = require('node:test');\nconst assert = require('node:assert');\nconst fs = require('node:fs');\nconst path = require('node:path');\n" +
    "test('ro', () => {\n  for (const p of [path.join('node_modules', 'dep', 'x.js'), path.join(process.env.WT, 'node_modules', 'dep', 'x.js'), path.join('node_modules', 'y.js')]) {\n" +
    "    assert.throws(() => fs.writeFileSync(p, 'x'), (e) => e.code === 'EROFS', p);\n  }\n  assert.throws(() => fs.unlinkSync(path.join('node_modules', 'dep', 'index.js')), (e) => e.code === 'EROFS');\n});\n";
  const f = fixture({ files: { "t.test.js": W } });
  try {
    const o = prog([f.wt, f.tree, CMD, JSON.stringify({ WT: f.wt }), baseline(f)]).out;
    assert.equal(o.exit_code, 0, JSON.stringify(o));
    assert.deepEqual([o.passed, o.failed], [1, 0]);
    assert.deepEqual(readdirSync(join(f.wt, "node_modules")), ["dep"]);
    assert.deepEqual(readdirSync(join(f.wt, "node_modules", "dep")), ["index.js"]);
    assert.equal(readFileSync(join(f.wt, "node_modules", "dep", "index.js"), "utf8"), DEP);
  } finally {
    clean(f);
  }
});

// security review of the first 9.0.26 commit (ADR-1822): an agent with Bash can edit the ignored dirs; only a dir whose
// full digest at suite time equals the baseline is mounted
function changed(why, edit, mounts) {
  test("9.0.26 #260 (baseline): " + why, { skip: SKIP }, () => {
    const f = fixture();
    try {
      const b = baseline(f);
      edit(f);
      const o = prog([f.wt, f.tree, CMD, "{}", b]).out;
      if (mounts) {
        assert.deepEqual(o.deps.mounted.map((m) => m.path), ["node_modules"], JSON.stringify(o.deps));
        assert.equal(o.exit_code, 0, JSON.stringify(o));
      } else {
        assert.deepEqual(o.deps.mounted, []);
        assert.deepEqual(o.deps.skipped, [{ path: "node_modules", reason: "changed_since_baseline" }]);
        // the run is as before 9.0.26: the copy lacks the package, a red record
        assert.equal(o.status, "ran");
        assert.notEqual(o.exit_code, 0);
      }
    } finally {
      clean(f);
    }
  });
}
const IDX = (f) => join(f.wt, "node_modules", "dep", "index.js");
changed("an agent-style edit to a file (same size) after the baseline: not mounted", (f) => writeFileSync(IDX(f), "module.exports = 43\n"), false);
changed("a mode change after the baseline: not mounted", (f) => chmodSync(IDX(f), 0o755), false);
changed("an added file after the baseline: not mounted", (f) => writeFileSync(join(f.wt, "node_modules", "dep", "extra.js"), ""), false);
changed("a removed file after the baseline: not mounted", (f) => rmSync(IDX(f)), false);
changed("a symlink added inside after the baseline: not mounted", (f) => symlinkSync("/etc", join(f.wt, "node_modules", "dep", "l")), false);
changed("a touched mtime with the same bytes still mounts", (f) => utimesSync(IDX(f), new Date(2001, 1, 1), new Date(2001, 1, 1)), true);

test("9.0.26 #260 (baseline): no baseline (no 5th arg, or an empty one) mounts nothing: no_baseline", { skip: SKIP }, () => {
  const f = fixture();
  try {
    for (const extra of [[], ["{}"]]) {
      const o = prog([f.wt, f.tree, CMD, "{}"].concat(extra)).out;
      assert.deepEqual(o.deps.mounted, []);
      assert.deepEqual(o.deps.skipped, [{ path: "node_modules", reason: "no_baseline" }]);
      assert.notEqual(o.exit_code, 0);
    }
  } finally {
    clean(f);
  }
});

test("9.0.26 #260 (baseline): a malformed baseline arg exits non-zero, nothing runs", { skip: !HAVE_PY }, () => {
  const f = fixture();
  try {
    for (const b of ["[]", "x", JSON.stringify({ node_modules: "zz" }), JSON.stringify({ "../x/node_modules": "a".repeat(64) }), JSON.stringify({ etc: "a".repeat(64) })]) {
      const r = prog([f.wt, f.tree, CMD, "{}", b]);
      assert.notEqual(r.code, 0, b);
      assert.equal(r.out, null, b);
    }
  } finally {
    clean(f);
  }
});

test("9.0.26 #260 (baseline): the baseline mode prints each eligible dir's full digest, digest-covered by PROGRAM_KEYS", { skip: !HAVE_PY }, () => {
  const f = fixture();
  try {
    const o = prog(["baseline", f.wt, f.tree]).out;
    assert.equal(o.status, "ok");
    assert.equal(o.tree, f.tree);
    assert.deepEqual(o.dirs.map((x) => x.path), ["node_modules"]);
    assert.match(o.dirs[0].digest, HEX64);
    assert.deepEqual(o.args, ["baseline", f.wt, f.tree]);
    const ks = JSON.parse(/"suite_run:baseline": (\[[^\]]*\])/.exec(SOURCE)[1]);
    assert.deepEqual(Object.keys(o).filter((k) => k !== "program" && k !== "digest").sort(), ks.slice().sort());
    // the same bytes give the same digest; a tree the worktree lacks is not_run with no dirs
    assert.equal(prog(["baseline", f.wt, f.tree]).out.dirs[0].digest, o.dirs[0].digest);
    const n = prog(["baseline", f.wt, "0".repeat(40)]).out;
    assert.equal(n.status, "not_run");
    assert.deepEqual(n.dirs, []);
  } finally {
    clean(f);
  }
});

test("9.0.26 #260: every output carries deps (a not_run before the copy: no mounts)", { skip: !HAVE_PY }, () => {
  const f = fixture();
  try {
    const o = prog([f.wt, "0".repeat(40), CMD, "{}"]).out;
    assert.equal(o.status, "not_run");
    assert.deepEqual(o.deps, { digest: null, mounted: [], skipped: [] });
  } finally {
    clean(f);
  }
});

// ---------------------------------------------------------------- the workflow binding

const SUITE = (rk) => "infra:suite:r" + rk;
const relay = (over) => (prompt) => ({ status: "ok", reason: "ran", suite: suiteOut(prompt, over) });
const RED = { exit_code: 1, reason: "exit 1", passed: 10, failed: 2, errors: null };
const MOUNTED = { digest: "a".repeat(64), mounted: [{ path: "node_modules", digest: "b".repeat(64) }], skipped: [] };
function retry(s, t) {
  s["role:fleet-held-out-runner:r1s"] = { status: "ok", reason: "no store", store: "missing", store_digest: null, results: null };
  s["infra:commit:r1s"] = s["infra:commit:r1"];
  s["role:fleet-coder:r1s"] = Object.assign({}, s["role:fleet-coder:r1"], { frozen_tests_red_at_start: false });
  s["hasher:post-coder:r1s"] = Object.assign({}, s["hasher:post-coder:r1"], { fingerprint: Object.assign({}, s["hasher:post-coder:r1"].fingerprint, { tree: t }) });
  s["role:fleet-code-judge:r1s"] = s["role:fleet-code-judge:r1"];
  s["hasher:fp-post:code-judge:r1s"] = Object.assign({}, s["hasher:fp-post:code-judge:r1"], { fingerprint: Object.assign({}, s["hasher:fp-post:code-judge:r1"].fingerprint, { tree: t }) });
  return s;
}

test("9.0.26 #260: a held red record with a mounted dep dir never skips the re-run on an unchanged tree (a dep change is a new record)", async () => {
  const s = retry(happy({ script: { [SUITE(1)]: relay(Object.assign({ deps: MOUNTED }, RED)), [SUITE("1s")]: relay({ deps: MOUNTED }) } }), "K1");
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const L = out.labels;
  assert.ok(L.includes("infra:gates:r1s") && L.includes(SUITE("1s")), L.join(", "));
  assert.ok(!out.logs.some((l) => /is unchanged since the red record/.test(l)), out.logs.join(LF));
  assert.equal(inputsOf(call(out, "role:fleet-code-judge:r1s").prompt).suite_record.exit_code, 0);
});

test("9.0.26 #260: the program's digest covers deps exactly as the workflow checks it (PROGRAM_KEYS.suite_run)", { skip: !HAVE_PY }, () => {
  const f = fixture();
  try {
    const o = prog([f.wt, "0".repeat(40), CMD, "{}"]).out;
    const keys = /"suite_run": (\[[^\]]*\])/.exec(SOURCE);
    assert.ok(keys, "PROGRAM_KEYS suite_run");
    const ks = JSON.parse(keys[1]);
    assert.ok(ks.includes("deps"));
    // every printed key but program and digest is a digest key (nothing printed is left unbound)
    assert.deepEqual(Object.keys(o).filter((k) => k !== "program" && k !== "digest").sort(), ks.slice().sort());
  } finally {
    clean(f);
  }
});

test("9.0.26 #260 (source): deps is a digest key of suite_run, typed, and suiteRecord binds deps.digest and the mount count", () => {
  assert.match(SOURCE, /"suite_run": \["status", "reason", "tree", "exit_code", "timed_out", "passed", "failed", "errors", "deps", "args"\]/);
  assert.match(SOURCE, /suite_run: \{[^\n]*deps: /);
  const fn = /function suiteRecord\(x, args, tree\) \{[\s\S]*?\n\}/.exec(SOURCE)[0];
  assert.ok(fn.includes("deps"), fn);
  const same = /function suiteRetrySame\(held, tree, m\) \{[\s\S]*?\n\}/.exec(SOURCE)[0];
  assert.ok(same.includes("held.rec.dep_mounts === 0"), same);
});

test("9.0.26 #260 (unit): suiteRecord carries deps (digest, mount count); null deps is no mount count", () => {
  const src = /function suiteRecord\(x, args, tree\) \{[\s\S]*?\n\}/.exec(SOURCE)[0];
  const canonical = (v) => JSON.stringify(v);
  const rec = new Function("canonical", "return (" + src + ")")(canonical);
  const args = ["/w", "K1", "npm test", "{}"];
  const base = { status: "ran", timed_out: false, exit_code: 0, tree: "K1", args, passed: 3, failed: 0, errors: null };
  const a = rec(Object.assign({ deps: MOUNTED }, base), args, "K1");
  assert.equal(a.deps, "a".repeat(64));
  assert.equal(a.dep_mounts, 1);
  const b = rec(Object.assign({ deps: { digest: "c".repeat(64), mounted: [], skipped: [] } }, base), args, "K1");
  assert.equal(b.dep_mounts, 0);
  const c = rec(Object.assign({ deps: null }, base), args, "K1");
  assert.equal(c.deps, null);
  assert.equal(c.dep_mounts, null);
  const sameSrc = /function suiteRetrySame\(held, tree, m\) \{[\s\S]*?\n\}/.exec(SOURCE)[0];
  const same = new Function("return (" + sameSrc + ")")();
  const H = (r) => ({ round: 1, tree: "K1", rec: Object.assign({ tree: "K1", red: true }, r) });
  assert.equal(same(H({ dep_mounts: 0 }), "K1", 1), true);
  assert.equal(same(H({ dep_mounts: 1 }), "K1", 1), false);
  assert.equal(same(H({ dep_mounts: null }), "K1", 1), false);
  assert.equal(same(H({}), "K1", 1), false);
});

// ---------------------------------------------------------------- the baseline relay (security review)

const baseArgsOf = (prompt) => {
  const m = /suite_run\.py'((?: '(?:[^']|'\\'')*')+)/.exec(prompt);
  return m ? [...m[1].matchAll(/'((?:[^']|'\\'')*)'/g)].map((x) => x[1].replace(/'\\''/g, "'")) : [];
};
const baseRelay = (over) => (prompt) => {
  const a = baseArgsOf(prompt);
  return { status: "ok", reason: "ran", base: Object.assign({ status: "ok", reason: "1 dep dir(s) with a digest", tree: a[2], dirs: [{ path: "node_modules", digest: "d".repeat(64) }], skipped: [], args: a }, over) };
};
const suiteArg = (out) => baseArgsOf(call(out, SUITE(1)).prompt)[4];

test("9.0.26 #260 (baseline relay): it runs once, before the first test writer, and its dirs reach the suite run as the 5th arg", async () => {
  const out = await run(happy({ script: { "infra:suite-base": baseRelay() } }), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const L = out.labels;
  assert.equal(L.filter((l) => l === "infra:suite-base").length, 1, L.join(", "));
  const w = L.findIndex((l) => /^role:fleet-test-writer/.test(l));
  assert.ok(L.indexOf("infra:suite-base") >= 0 && L.indexOf("infra:suite-base") < w, L.join(", "));
  const a = baseArgsOf(call(out, "infra:suite-base").prompt);
  assert.equal(a[0], "baseline");
  assert.equal(call(out, "infra:suite-base").opts.agentType, "max:judge");
  assert.equal(suiteArg(out), JSON.stringify({ node_modules: "d".repeat(64) }));
  assert.ok(out.logs.some((l) => l === "infra:suite-base: 1 dep dir(s) in the baseline (node_modules)"), out.logs.join(LF));
});

test("9.0.26 #260 (baseline relay, fail closed): a null, not ok, other-tree, other-args or malformed relay is an empty baseline, never a stop", async () => {
  for (const [why, fn] of [
    ["null", () => ({ status: "ok", reason: "ran", base: null })],
    ["failed agent", () => ({ status: "failed", reason: "x" })],
    ["not_run", baseRelay({ status: "not_run" })],
    ["another tree", baseRelay({ tree: "ZZ" })],
    ["other args", baseRelay({ args: ["baseline", "/x", "P0"] })],
    ["a bad digest entry", baseRelay({ dirs: [{ path: "node_modules", digest: "nothex" }] })],
  ]) {
    const out = await run(happy({ script: { "infra:suite-base": fn } }), ARGS);
    assert.equal(out.result.status, "ok", why + ": " + out.result.reason);
    assert.equal(suiteArg(out), "{}", why);
  }
});

test("9.0.26 #260 (source): the baseline is taken once per run, before the first writer, never on a ship resume", () => {
  assert.match(SOURCE, /if \(!depBaseTaken && !resume\) \{\n      depBaseTaken = true;\n      depBase = await suiteBaseRelay\("infra:suite-base", \["baseline", mainWt, pre\.fingerprint\.tree\], "Tests"\);/);
  assert.match(SOURCE, /JSON\.stringify\(depBase \|\| \{\}\)\];/);
});
