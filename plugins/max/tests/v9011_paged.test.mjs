// max 9.0.11 (yaadgaar #118 and the path-list half of #21, car 10 of #126, design 5.2): one paged relay for path
// lists. A program relays a path list inline when its JSON text is at most PAGED_INLINE (4096) UTF-8 bytes; over
// that, it writes the text to <scratch>/pages/<key>-<sha256>.json and relays page 0, {count, sha256, pages, file},
// in the list's place, under the program digest. The script (relayPaged) reads pages 1..pages with the read-only
// `hasher.py page <file> <k>` (32,000 code points a page), joins them and checks the joined text against page 0's
// sha256 (the seal, ADR-1267). The four rulings:
// 1. page agents sit outside the agent cap (state.pages), with their own bound (MAX_PAGE_READS);
// 2. a null page gets retry.read once, one tier up, then a transient stop; a failed page, a page digest or args
//    mismatch and a joined-sha mismatch stop as safety with no re-read;
// 3. path lists only (never a hash map); over 20 pages: the relay-size stop, before any page read;
// 4. the pages file is a trust path because page 0's sha binds it: the page program re-hashes it before every page.
//
// dont_care: the wording of stop reasons beyond the facts asserted; the page-agent model names.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  ARGS, happy, run, runOne, inputsOf, redigest, onDists, SCRIPTS_SRC, SOURCE, sh, spawnSync, PAGE_STORE, pagedOf, pageOut,
} from "./harness.mjs";

const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const BIN = mkdtempSync(join(tmpdir(), "max-9011-bin-"));
symlinkSync(GIT, join(BIN, "git"));
const ENV = { PATH: BIN, HOME: BIN, GIT_CONFIG_NOSYSTEM: "1" };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const prog = (name, ...a) => spawnSync(PY, ["-I", join(SCRIPTS_SRC, name + ".py"), ...a], { encoding: "utf8", env: ENV });
const canonPy = (o) => JSON.stringify(sortKeys(o));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}
const PAGED = ["hasher", "verify_since", "fleet_scan", "tf_gate", "review_paths", "changed_defs"];
const BLOCK_RE = /\n# FLEET_PAGED_BEGIN\n[\s\S]*?\n# FLEET_PAGED_END\n/;
// n paths of one length (55 bytes of JSON each)
const paths = (n, pre = "src/pkg_") => Array.from({ length: n }, (_, i) => pre + String(i).padStart(5, "0") + "/a_module_name_long_enough_to_page.py");

// a repo whose worktree is home/main and whose scratch dir is home/scratch (the fleet layout)
function repo(files) {
  const home = mkdtempSync(join(tmpdir(), "max-9011-"));
  const wt = join(home, "main");
  const scratch = join(home, "scratch");
  mkdirSync(wt, { recursive: true });
  mkdirSync(scratch);
  sh(wt, "git", "init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(wt, "git", "config", k, v);
  writeFileSync(join(wt, "a.txt"), "a\n");
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  const base = sh(wt, "git", "rev-parse", "HEAD").trim();
  const baseTree = sh(wt, "git", "rev-parse", "HEAD^{tree}").trim();
  for (const f of files) {
    mkdirSync(join(wt, f, ".."), { recursive: true });
    writeFileSync(join(wt, f), "x\n");
  }
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "many");
  const head = sh(wt, "git", "rev-parse", "HEAD").trim();
  return { home, wt, scratch, base, baseTree, head, done: () => rmSync(home, { recursive: true, force: true }) };
}
// the summary's file holds the list's canonical JSON text and is named by its sha256
function checkSummary(s, key, scratch, list) {
  assert.deepEqual(Object.keys(s).sort(), ["count", "file", "pages", "sha256"], JSON.stringify(s));
  assert.equal(s.file, scratch + "/pages/" + key + "-" + s.sha256 + ".json");
  const text = readFileSync(s.file, "utf8");
  assert.equal(sha(text), s.sha256);
  assert.deepEqual(JSON.parse(text), list);
  assert.equal(s.count, list.length);
  assert.equal(s.pages, Math.ceil(Array.from(text).length / 32000));
  return text;
}

// ---------------------------------------------------------------- the programs

test("9.0.11 #118: the FLEET_PAGED block is the same bytes in each paging program, and each pages its listed keys", () => {
  const blocks = PAGED.map((n) => (BLOCK_RE.exec(readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8")) || [null])[0]);
  for (const [i, b] of blocks.entries()) assert.ok(b, PAGED[i] + " has no FLEET_PAGED block");
  for (const b of blocks) assert.equal(b, blocks[0]);
  assert.match(blocks[0], /\nPAGED_INLINE = 4096\nPAGE_CP = 32000\n/);
  const calls = {
    hasher: ["changed", "added", "suspicious"],
    verify_since: ["changed_since"],
    fleet_scan: ["diff", "commits"],
    tf_gate: ["iac_files"],
    review_paths: ["changed_paths"],
    changed_defs: ["excluded", "unclassified", "unattributed", "unproven", "generated"],
  };
  for (const [n, ks] of Object.entries(calls)) {
    const s = readFileSync(join(SCRIPTS_SRC, n + ".py"), "utf8").replace(BLOCK_RE, "\n");
    for (const k of ks) assert.ok(s.includes("paged('" + k + "', "), n + " pages " + k);
  }
});

test("9.0.11 #118: hasher.py base mode pages a 200 KB changed list (and added); a small list stays inline", () => {
  const big = paths(4000);
  const t = repo(big);
  try {
    const r = prog("hasher", t.wt, "[]", t.baseTree, t.scratch, "");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.length < 65536, String(r.stdout.length));
    const o = JSON.parse(r.stdout);
    const text = checkSummary(o.changed, "changed", t.scratch, big.slice().sort());
    assert.ok(text.length > 200000, String(text.length));
    checkSummary(o.added, "added", t.scratch, big.slice().sort());
    assert.ok(Array.isArray(o.hashes.suspicious));
    // the digest covers the summaries (the relay the script checks)
    const d = Object.assign({}, o);
    delete d.digest;
    assert.equal(sha(canonPy(d)), o.digest);
    // 9.0.10 relays stay as they were for a small diff
    const s = repo(["src/x.py"]);
    try {
      const q = JSON.parse(prog("hasher", s.wt, "[]", s.baseTree, s.scratch, "").stdout);
      assert.deepEqual(q.changed, ["src/x.py"]);
      assert.deepEqual(q.added, ["src/x.py"]);
    } finally {
      s.done();
    }
  } finally {
    t.done();
  }
});

test("9.0.11 #118: hasher.py page mode prints page k of 1..count with its digest and args; the pages join to the file", () => {
  const big = paths(4000);
  const t = repo(big);
  try {
    const o = JSON.parse(prog("hasher", t.wt, "[]", t.baseTree, t.scratch, "").stdout);
    const s = o.changed;
    let joined = "";
    for (let k = 1; k <= s.pages; k++) {
      const r = prog("hasher", "page", s.file, String(k));
      assert.equal(r.status, 0, r.stderr);
      const p = JSON.parse(r.stdout);
      assert.deepEqual(Object.keys(p).sort(), ["args", "digest", "page", "program", "text"]);
      assert.deepEqual(p.page, { index: k, count: s.pages });
      assert.deepEqual(p.args, [s.file, String(k)]);
      assert.equal(p.program.name, "hasher");
      const d = Object.assign({}, p);
      delete d.digest;
      assert.equal(sha(canonPy(d)), p.digest);
      assert.ok(Array.from(p.text).length <= 32000);
      joined += p.text;
    }
    assert.equal(sha(joined), s.sha256);
  } finally {
    t.done();
  }
});

test("9.0.11 #118 ruling 4: page mode refuses a file edited after page 0, a page out of range and a file outside pages/", () => {
  const big = paths(4000);
  const t = repo(big);
  try {
    const s = JSON.parse(prog("hasher", t.wt, "[]", t.baseTree, t.scratch, "").stdout).changed;
    for (const k of ["0", String(s.pages + 1), "x", "01"]) {
      const r = prog("hasher", "page", s.file, k);
      assert.notEqual(r.status, 0, k);
      assert.match(r.stderr, /FLEET_PAGE: page is not an integer from 1 to \d+/, k);
    }
    const other = join(t.scratch, "changed-" + s.sha256 + ".json");
    writeFileSync(other, readFileSync(s.file));
    assert.match(prog("hasher", "page", other, "1").stderr, /FLEET_PAGE: the file is not <scratch>\/pages\/<key>-<64 lowercase hex>\.json/);
    assert.match(prog("hasher", "page", "pages/changed-" + s.sha256 + ".json", "1").stderr, /FLEET_PAGE: the file is not/);
    // an edit after page 0: the bytes no longer hash to the name
    writeFileSync(s.file, readFileSync(s.file, "utf8").replace("pkg_00001", "pkg_0000X"));
    const r = prog("hasher", "page", s.file, "1");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /FLEET_PAGE: the bytes of .* do not hash to its name/);
    assert.equal(r.stdout, "");
  } finally {
    t.done();
  }
});

test("9.0.11 #21: review_paths and verify_since page a big path list into the worktree's sibling scratch dir", () => {
  const big = paths(1500);
  const t = repo(big);
  try {
    const rp = prog("review_paths", t.wt, t.base, t.head);
    assert.equal(rp.status, 0, rp.stderr);
    checkSummary(JSON.parse(rp.stdout).changed_paths, "changed_paths", t.scratch, big.slice().sort());
    const vs = prog("verify_since", t.wt, t.base, "plan.md");
    assert.equal(vs.status, 0, vs.stderr);
    const v = JSON.parse(vs.stdout);
    checkSummary(v.changed_since, "changed_since", t.scratch, big.slice().sort());
    assert.equal(v.commits_since.length, 1);
    sh(t.wt, "git", "update-ref", "refs/remotes/origin/main", t.base);
    const fs = prog("fleet_scan", t.wt, "main", t.head);
    assert.equal(fs.status, 0, fs.stderr);
    const f = JSON.parse(fs.stdout);
    checkSummary(f.diff, "diff", t.scratch, big.slice().sort());
    checkSummary(f.commits, "commits", t.scratch, [{ sha: t.head, files: big.slice().sort() }]);
    // no scratch dir: a stop, never a write elsewhere
    rmSync(t.scratch, { recursive: true });
    const no = prog("review_paths", t.wt, t.base, t.head);
    assert.notEqual(no.status, 0);
    assert.match(no.stderr, /FLEET_PAGES: the scratch dir is not a directory/);
  } finally {
    t.done();
  }
});

// ---------------------------------------------------------------- the workflow

const PC1 = "hasher:post-coder:r1";
const pl = (k, site = PC1, key = "changed") => "infra:page:" + site + ":" + key + ":" + k;
const calls = (out, label) => out.calls.filter((c) => c.label === label);
const pageCalls = (out) => out.calls.filter((c) => /^infra:page:/.test(c.label));
// the post-coder hasher relays changed as page 0 of a 200 KB list (its files in the run's scratch dir)
function bigChanged(list = paths(4000)) {
  const s = happy();
  const base = s[PC1];
  const got = {};
  s[PC1] = (prompt) => Object.assign(JSON.parse(JSON.stringify(base)), { changed: (got.sum = pagedOf("changed", list, inputsOf(prompt).scratch_dir)) });
  return { s, got };
}

test("9.0.11 #118 acceptance: a 200 KB changed list builds instead of stopping; its pages are read once each", async () => {
  const { s, got } = bigChanged();
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(got.sum.pages >= 7, JSON.stringify(got.sum));
  assert.deepEqual(pageCalls(out).map((c) => c.label), Array.from({ length: got.sum.pages }, (_, i) => pl(i + 1)));
  for (const c of pageCalls(out)) assert.deepEqual(Object.keys(inputsOf(c.prompt)).sort(), ["file", "page"]);
  assert.ok(out.result.gate_log.includes(PC1 + ": the changed list read in " + got.sum.pages + " page(s) (4000 entries, sha256 " + got.sum.sha256.slice(0, 12) + ")"), out.result.gate_log.join("\n"));
});

test("9.0.11 #118 ruling 2: a page digest mismatch stops as safety with no re-read", async () => {
  const { s } = bigChanged();
  s.__mutate = { label: pl(2), fn: (r) => Object.assign(r, { text: r.text.slice(1) }) };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "failed");
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.match(out.result.reason, /^infra:page:hasher:post-coder:r1:changed:2: the relayed page/);
  assert.equal(calls(out, pl(2)).length, 1);
  assert.equal(calls(out, pl(3)).length, 0);
  assert.ok(!out.calls.some((c) => /retry/.test(c.label)), out.labels.join(", "));
});

test("9.0.11 #118 ruling 2: a page args mismatch stops as safety with no re-read", async () => {
  const { s } = bigChanged();
  s.__mutate = { label: pl(2), fn: (r, prompt, label) => redigest(label, Object.assign(r, { args: [r.args[0], "3"] }), prompt) };
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.match(out.result.reason, /^infra:page:hasher:post-coder:r1:changed:2: .*other arguments/);
  assert.equal(calls(out, pl(2)).length, 1);
  assert.ok(!out.calls.some((c) => /retry/.test(c.label)), out.labels.join(", "));
});

test("9.0.11 #118 ruling 2: a joined-sha mismatch (each page digest-true) stops as safety with no re-read", async () => {
  const { s, got } = bigChanged();
  s.__mutate = { label: pl(2), fn: (r, prompt, label) => redigest(label, Object.assign(r, { text: r.text.replace("pkg_0", "pkg_9") }), prompt) };
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.match(out.result.reason, /^hasher:post-coder:r1: the joined pages of the changed list do not hash to page 0's sha256/);
  for (let k = 1; k <= got.sum.pages; k++) assert.equal(calls(out, pl(k)).length, 1, pl(k));
});

test("9.0.11 #118 ruling 2: a failed page (the file changed after page 0) stops as safety with no re-read", async () => {
  const { s, got } = bigChanged();
  const base = s[PC1];
  s[PC1] = (prompt) => {
    const r = base(prompt);
    PAGE_STORE.set(got.sum.file, PAGE_STORE.get(got.sum.file).replace("pkg_00001", "pkg_0000X"));
    return r;
  };
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.match(out.result.reason, /^infra:page:hasher:post-coder:r1:changed:1: returned failed: FLEET_PAGE: the bytes of /);
  assert.equal(pageCalls(out).length, 1);
});

test("9.0.11 #118 ruling 2: a null page gets one retry.read one tier up; the run goes on", async () => {
  const { s } = bigChanged();
  let n = 0;
  s[pl(3)] = (prompt) => (n++ === 0 ? null : pageOut(prompt));
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const c = calls(out, pl(3));
  assert.equal(c.length, 2);
  assert.notEqual(c[1].opts.model, c[0].opts.model);
  assert.ok(out.logs.some((l) => /^edge retry\.read round 1/.test(l)), out.logs.join("\n"));
});

test("9.0.11 #118 ruling 2: a second null page stops transient", async () => {
  const { s } = bigChanged();
  s[pl(3)] = [null, null];
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "failed");
  assert.equal(out.result.stop_class, "transient", out.result.reason);
  assert.equal(out.result.reason, "agent " + pl(3) + " returned no result");
  assert.equal(calls(out, pl(3)).length, 2);
});

test("9.0.11 #118 ruling 3: a 21-page list stops at relay-size before any page read; 20 pages read", async () => {
  // 55 bytes a path: 21 pages of 32,000
  let n = 12000;
  while (pagedOf("changed", paths(n), "/x").pages < 21) n += 100;
  const { s } = bigChanged(paths(n));
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_gate, "relay-size", out.result.reason);
  assert.equal(out.result.stop_class, "safety");
  assert.match(out.result.reason, /the changed list \(\d+ entries\) is 21 pages of 32000 characters, over the cap of 20/);
  assert.equal(pageCalls(out).length, 0);
  let m = n;
  while (pagedOf("changed", paths(m), "/x").pages > 20) m -= 50;
  const ok = await run(bigChanged(paths(m)).s, ARGS);
  assert.equal(ok.result.status, "ok", ok.result.reason);
  assert.equal(pageCalls(ok).length, 20);
});

test("9.0.11 #118 ruling 1: page agents sit outside the agent cap (a run at its exact cap still reads its pages)", async () => {
  const atCap = (s, k) => onDists(s, (t) => t.split("const MAX_AGENTS=100;").join("const MAX_AGENTS=" + k + ";"));
  // the smallest cap the plain run passes at
  let lo = 1;
  let hi = 100;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((await run(atCap(happy(), mid), ARGS)).result.status === "ok") hi = mid;
    else lo = mid + 1;
  }
  assert.notEqual((await run(atCap(happy(), lo - 1), ARGS)).result.stop_gate, null);
  const out = await run(atCap(bigChanged().s, lo), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(pageCalls(out).length >= 7);
  // and the source: counted apart before reserve, subtracted in capped(), a retry too; their own bound
  assert.match(SOURCE, /if \(PAGE_RE\.test\(label\)\) state\.pages\+\+;\n\s*if \(TAIL_RE\.test\(label\) \|\| tailWriter\(label\)\) state\.tail\+\+;\n\s*reserve\(1, label\);/);
  // 9.0.16 (#256): + the suite record relays (state.suites), outside the cap as the census
  assert.match(SOURCE, /return state\.agents - state\.pathChecks - state\.census - \(state\.suites \|\| 0\) - state\.buildResets - state\.tail - \(state\.pages \|\| 0\) - !!state\.lock;/);
  assert.match(SOURCE, /const MAX_PAGE_READS = 200;/);
});

test("9.0.11 #21: infra:verify-plan's changed_since list is paged and read before the scope fence", async () => {
  const s = happy();
  const big = paths(1500);
  let sum = null;
  s.__mutate = { label: "infra:verify-plan", fn: (r, prompt, label) => redigest(label, Object.assign(r, { changed_since: (sum = pagedOf("changed_since", big, inputsOf(prompt).main_worktree.replace(/\/+[^/]+\/*$/, "") + "/scratch")) }), prompt) };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(pageCalls(out).map((c) => c.label), Array.from({ length: sum.pages }, (_, i) => pl(i + 1, "infra:verify-plan", "changed_since")));
});

test("9.0.11 #21: infra:review-paths's changed_paths list is paged", async () => {
  const s = happy();
  const list = ["src/x.py", "tests/test_a.py"].concat(paths(200, "docs/n_"));
  let sum = null;
  s["infra:review-paths:v1"] = (prompt) => ({ status: "ok", reason: "listed", changed_paths: (sum = pagedOf("changed_paths", list, inputsOf(prompt).main_worktree.replace(/\/+[^/]+\/*$/, "") + "/scratch")) });
  const out = await run(s, ARGS);
  assert.ok(sum && sum.pages === 1, JSON.stringify(sum));
  assert.deepEqual(pageCalls(out).map((c) => c.label), [pl(1, "infra:review-paths:v1", "changed_paths")]);
  assert.equal(out.result.status, "ok", out.result.reason);
});

test("9.0.11 #21: every path-list reader in the script goes through relayPaged", () => {
  for (const [key, re] of [
    ["changed", /relayPaged\(label, r\.changed, "changed", worktree, phaseName\)/],
    ["added", /relayPaged\(label, r\.added, "added", worktree, phaseName\)/],
    ["suspicious", /relayPaged\(label, h\.suspicious, "suspicious", worktree, phaseName\)/],
    ["changed_since", /relayPaged\("infra:verify-plan", v\.changed_since, "changed_since", mainWt, "Verify"\)/],
    ["changed_paths", /relayPaged\(rpLabel, rp\.changed_paths, "changed_paths", /],
    ["iac_files", /relayPaged\(\w+, r\.iac_files, "iac_files", /],
    ["diff", /relayPaged\(\w+, \w+\.diff, "diff", /],
    ["commits", /relayPaged\(\w+, \w+\.commits, "commits", /],
    ["changed_defs", /for \(const k of PAGED_DEFS\) relayed\[k\] = await relayPaged\(label, relayed\[k\], k, worktree, "Code"\)/],
  ])
    assert.match(SOURCE, re, key);
});

// ---------------------------------------------------------------- guards (one mutation check each)

test("9.0.11 #118 guard: page 0 not under the scratch pages dir, or not {count, sha256, pages, file}, stops safety before any read", async () => {
  for (const [name, f] of [
    ["file elsewhere", (x) => Object.assign(x, { file: x.file.replace("/pages/", "/hashes/") })],
    ["file of another key", (x) => Object.assign(x, { file: x.file.replace("/changed-", "/added-") })],
    ["extra key", (x) => Object.assign(x, { sample: [] })],
    ["pages 0", (x) => Object.assign(x, { pages: 0 })],
    // the file named by the same non-hex text: only the hex check stops it before a page read
    ["sha not hex", (x) => Object.assign(x, { sha256: "Z".repeat(64), file: x.file.replace(x.sha256, "Z".repeat(64)) })],
  ]) {
    const { s } = bigChanged();
    const base = s[PC1];
    s[PC1] = (prompt) => {
      const r = base(prompt);
      r.changed = f(r.changed);
      return r;
    };
    const out = await run(s, ARGS);
    assert.equal(out.result.stop_class, "safety", name + ": " + out.result.reason);
    assert.match(out.result.reason, /^hasher:post-coder:r1: the changed list .* is not a list nor \{count, sha256, pages, file\} under /, name);
    assert.equal(pageCalls(out).length, 0, name);
  }
});

test("9.0.11 #118 guard: a joined list of another count, or with a non-string entry, stops safety", async () => {
  const { s } = bigChanged();
  const base = s[PC1];
  s[PC1] = (prompt) => Object.assign(base(prompt), {}, { changed: Object.assign(base(prompt).changed, { count: 3999 }) });
  const out = await run(s, ARGS);
  assert.equal(out.result.stop_class, "safety", out.result.reason);
  assert.match(out.result.reason, /the joined pages of the changed list do not hash to page 0's sha256 .* or do not hold its 3999 entries/);
  const odd = bigChanged(paths(4000).concat([7]));
  const o2 = await run(odd.s, ARGS);
  assert.equal(o2.result.stop_class, "safety", o2.result.reason);
  assert.match(o2.result.reason, /the joined pages of the changed list do not hash/);
});

test("9.0.11 #118 guard: a page that is not page k of the summary's count, or of another program, stops safety", async () => {
  for (const fn of [(r) => Object.assign(r, { page: { index: 1, count: r.page.count } }), (r) => Object.assign(r, { page: { index: 2, count: 99 } }), (r) => Object.assign(r, { program: { name: "callers", sha256: r.program.sha256 } })]) {
    const { s } = bigChanged();
    s.__mutate = { label: pl(2), fn: (r, prompt, label) => redigest(label, fn(r), prompt) };
    const out = await run(s, ARGS);
    assert.equal(out.result.stop_class, "safety", out.result.reason);
    assert.match(out.result.reason, /^infra:page:hasher:post-coder:r1:changed:2: /);
    assert.equal(calls(out, pl(2)).length, 1);
  }
});

test("9.0.11 #118 ruling 1 guard: the page read bound stops at gate cap; a null page's retry runs at the exact agent cap", async () => {
  const patch = (s, from, to) => onDists(s, (t) => t.split(from).join(to));
  const out = await run(patch(bigChanged().s, "const MAX_PAGE_READS=200;", "const MAX_PAGE_READS=3;"), ARGS);
  assert.equal(out.result.stop_gate, "cap", out.result.reason);
  assert.equal(out.result.stop_class, "safety");
  assert.match(out.result.reason, /^page read cap 3 reached: 3 page reads in this run; infra:page:hasher:post-coder:r1:changed:4 not run$/);
  assert.equal(pageCalls(out).length, 3);
  // the cap the plain run passes at exactly
  let lo = 1;
  let hi = 100;
  const atCap = (s, k) => patch(s, "const MAX_AGENTS=100;", "const MAX_AGENTS=" + k + ";");
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((await run(atCap(happy(), mid), ARGS)).result.status === "ok") hi = mid;
    else lo = mid + 1;
  }
  const { s } = bigChanged();
  let n = 0;
  s[pl(3)] = (prompt) => (n++ === 0 ? null : pageOut(prompt));
  const ok = await run(atCap(s, lo), ARGS);
  assert.equal(ok.result.status, "ok", ok.result.reason);
  assert.equal(calls(ok, pl(3)).length, 2);
});

test("9.0.11 #118 non-weakening: a paged suspicious list still stops the run, naming its paths", async () => {
  const s = happy();
  const base = s[PC1];
  const sus = Array.from({ length: 120 }, (_, i) => "runner config in an ignored cache dir: build_" + String(i).padStart(3, "0") + "/__pycache__/pyproject.toml");
  s[PC1] = (prompt) => {
    const r = JSON.parse(JSON.stringify(base));
    r.hashes = Object.assign({}, r.hashes, { suspicious: pagedOf("suspicious", sus, inputsOf(prompt).scratch_dir) });
    return r;
  };
  const inline = happy();
  inline[PC1] = Object.assign(JSON.parse(JSON.stringify(base)), { hashes: Object.assign({}, base.hashes, { suspicious: sus }) });
  const [a, b] = [await run(inline, ARGS), await run(s, ARGS)];
  assert.notEqual(a.result.status, "ok");
  assert.deepEqual([b.result.status, b.result.stop_gate, b.result.stop_class, b.result.reason], [a.result.status, a.result.stop_gate, a.result.stop_class, a.result.reason]);
  assert.ok(pageCalls(b).length >= 1);
});

test("9.0.11 #21 non-weakening: a paged fleet_scan list still refuses the plan doc in the PR diff (same verdict as inline)", async () => {
  const verdict = async (paged) => {
    const s = happy();
    const planPath = s["role:scope-and-plan"].plan_path;
    assert.ok(planPath, "the scenario's plan path");
    s.__mutate = {
      label: /^infra:fleet-scan:/,
      fn: (r, prompt, label) => {
        const plan = inputsOf(prompt);
        const scratch = plan.main_worktree.replace(/\/+[^/]+\/*$/, "") + "/scratch";
        const diff = paths(150, "docs/d_").concat([planPath]);
        const commits = [{ sha: "c".repeat(40), files: diff }];
        return redigest(label, Object.assign(r, paged ? { diff: pagedOf("diff", diff, scratch), commits: pagedOf("commits", commits, scratch) } : { diff, commits }), prompt);
      },
    };
    return run(s, ARGS);
  };
  const [a, b] = [await verdict(false), await verdict(true)];
  assert.equal(a.result.stop_gate, "scope", a.result.reason);
  assert.deepEqual([b.result.status, b.result.stop_gate, b.result.reason], [a.result.status, a.result.stop_gate, a.result.reason]);
  assert.ok(pageCalls(b).length >= 2, b.labels.join(", "));
});

test("9.0.11 #118 ruling 1 guard: readRetry gives a page read its retry with no agent headroom, and no other label", () => {
  const i = SOURCE.indexOf("\nfunction readRetry(");
  const body = SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 3);
  const mk = new Function("state", "capped", "edge", "MAX_AGENTS", "MAX_READ_RETRIES", "PAGE_RE", body + "\nreturn readRetry;");
  const PAGE_RE = new RegExp(/const PAGE_RE = \/(.*)\/;/.exec(SOURCE)[1].replace(/\\\//g, "/"));
  const at = (cap) => mk({ stopLog: [], loop: { retries: 0, read: [] } }, () => cap, () => {}, 100, 3, PAGE_RE);
  assert.equal(at(100)(pl(3)), true, "a page read at the cap");
  assert.equal(at(100)("infra:branch-scan"), false, "another read at the cap");
  assert.equal(at(99)("infra:branch-scan"), true, "another read with headroom");
});

test("9.0.11 #118: a bad page at fleet_scan or tf_gate keeps the site's stop (needs_human at scope or iac); elsewhere failed", async () => {
  const s = happy();
  s.__mutate = {
    label: /^infra:fleet-scan:|^infra:page:infra:fleet-scan:/,
    fn: (r, prompt, label) => {
      if (/^infra:page:/.test(label)) return Object.assign(r, { text: r.text + " " });
      const i = inputsOf(prompt);
      return redigest(label, Object.assign(r, { diff: pagedOf("diff", paths(150, "docs/d_"), i.main_worktree.replace(/\/+[^/]+\/*$/, "") + "/scratch") }), prompt);
    },
  };
  const out = await run(s, ARGS);
  assert.deepEqual([out.result.status, out.result.stop_gate, out.result.stop_class], ["needs_human", "scope", "safety"], out.result.reason);
  assert.match(out.result.reason, /^infra:page:infra:fleet-scan:[^ ]*:diff:1: the relayed page does not match/);
  assert.match(SOURCE, /r\.iac_files = await relayPaged\(label, r\.iac_files, "iac_files", mainWt, "PR", null, "iac"\);/);
});
