// max 9.0.10 (yaadgaar #21, car 9 of #126): hasher.py relays this run's own refs/fleet/* refs only.
// - argv[5] is the run's own ref prefixes (a JSON list of refs/fleet/<id>/), or "" (no own prefixes known:
//   every ref stays inline, as before). The lock heartbeat's task id and nonce moved to argv[6] and argv[7].
// - Another run's refs/fleet/* go to their own on-disk map (<scratch>/hashes/foreignrefs-<sha>.json), outside
//   the hash maps the gates compare, relayed as foreign_refs = {count, sha256, file, sample} (sample: at most 3
//   names). The program echoes the prefixes it used as own_refs; both are under the digest.
// - refs/replace/* stay inline (the replacement-ref stop reads them).
// Path lists (changed, verify_since, ...) move to car 10 (Max's coordinator ruling Q).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  ARGS, happy, run, H, HASHES_FLAT, FP_PRE, FP_TESTS, FP_K1, SCRIPTS_SRC, sh, spawnSync, K, SOURCE,
} from "./harness.mjs";

const HASHER = join(SCRIPTS_SRC, "hasher.py");
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const BIN = mkdtempSync(join(tmpdir(), "max-9010-bin-"));
symlinkSync(GIT, join(BIN, "git"));
const ENV = { PATH: BIN, HOME: BIN, GIT_CONFIG_NOSYSTEM: "1" };
const OWN = ["refs/fleet/y42/", "refs/fleet/y42-add-thing/"];
const sha = (s) => createHash("sha256").update(s).digest("hex");

function repo() {
  const home = mkdtempSync(join(tmpdir(), "max-9010-"));
  const wt = join(home, "repo");
  const scratch = join(home, "scratch");
  mkdirSync(wt, { recursive: true });
  mkdirSync(scratch);
  sh(wt, "git", "init", "-q");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(wt, "git", "config", k, v);
  writeFileSync(join(wt, "a.txt"), "a\n");
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  const head = sh(wt, "git", "rev-parse", "HEAD").trim();
  // n foreign refs in one update-ref call; names of one length, so the sample bytes do not depend on n
  const foreign = (from, n) => {
    const lines = [];
    for (let i = from; i < from + n; i++) lines.push("create refs/fleet/z" + String(i).padStart(4, "0") + "/state " + head);
    if (lines.length) spawnSync(GIT, ["-C", wt, "update-ref", "--stdin"], { input: lines.join("\n") + "\n", env: ENV });
  };
  const hash = (own, ...beat) => spawnSync(PY, ["-I", HASHER, wt, "[]", "", scratch, own === null ? "" : JSON.stringify(own)].concat(beat), { encoding: "utf8", env: ENV });
  const relay = (own) => {
    const r = hash(own);
    assert.equal(r.status, 0, r.stderr);
    return { text: r.stdout, o: JSON.parse(r.stdout) };
  };
  return { wt, head, foreign, hash, relay, done: () => rmSync(home, { recursive: true, force: true }) };
}

test("9.0.10 #21: own refs stay inline; another run's refs/fleet/* go to the foreign_refs summary; refs/replace stays inline", () => {
  const t = repo();
  try {
    sh(t.wt, "git", "update-ref", "refs/fleet/y42/state", t.head);
    sh(t.wt, "git", "update-ref", "refs/fleet/y42-add-thing/superseded-1-tree", t.head);
    // shares a prefix with the own id only: another run's
    sh(t.wt, "git", "update-ref", "refs/fleet/y420/state", t.head);
    sh(t.wt, "git", "update-ref", "refs/fleet/z0001/freeze", t.head);
    sh(t.wt, "git", "update-ref", "refs/replace/" + "c".repeat(40), t.head);
    const { o } = t.relay(OWN);
    assert.deepEqual(Object.keys(o.hashes.git.inline).filter((k) => k.startsWith("fleetref:")).sort(), [
      "fleetref:refs/fleet/y42-add-thing/superseded-1-tree", "fleetref:refs/fleet/y42/state", "fleetref:refs/replace/" + "c".repeat(40),
    ]);
    assert.deepEqual(o.own_refs, OWN);
    const f = o.foreign_refs;
    assert.equal(f.count, 2);
    assert.deepEqual(f.sample, ["refs/fleet/y420/state", "refs/fleet/z0001/freeze"]);
    const text = readFileSync(f.file, "utf8");
    assert.equal(sha(text), f.sha256);
    assert.ok(f.file.endsWith("/hashes/foreignrefs-" + f.sha256 + ".json"), f.file);
    assert.deepEqual(JSON.parse(text), { "refs/fleet/y420/state": t.head, "refs/fleet/z0001/freeze": t.head });
    // the foreign refs are in no hash map the gates compare
    const git = JSON.parse(readFileSync(o.hashes.git.file, "utf8"));
    assert.ok(!Object.keys(git).some((k) => k.startsWith("fleetref:")), Object.keys(git).join(", "));
    // the digest covers own_refs and foreign_refs
    const keys = ["fingerprint", "hashes", "scripts", "rc_none", "own_refs", "foreign_refs", "program"];
    const pick = Object.fromEntries(keys.map((k) => [k, o[k]]));
    assert.equal(o.digest, sha(JSON.stringify(sortDeep(pick))));
  } finally {
    t.done();
  }
});

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])]));
  return v;
}

test("9.0.10 #21: 500 foreign refs/fleet/* give the same relay size as none (only the count's digits and the 3-name sample differ); 1000 give the size of 500 plus one count digit", () => {
  const t = repo();
  try {
    sh(t.wt, "git", "update-ref", "refs/fleet/y42/state", t.head);
    const s0 = t.relay(OWN).text.length;
    t.foreign(0, 500);
    const r500 = t.relay(OWN);
    assert.equal(r500.o.foreign_refs.count, 500);
    assert.equal(r500.o.foreign_refs.sample.length, 3);
    // the sample as hasher.py prints it (json.dumps: ", " between the names)
    const sampleBytes = r500.o.foreign_refs.sample.map((x) => JSON.stringify(x)).join(", ").length;
    // "0" -> "500": two more digits; the sample list fills
    assert.equal(r500.text.length - s0, 2 + sampleBytes);
    t.foreign(500, 500);
    const r1000 = t.relay(OWN);
    assert.equal(r1000.o.foreign_refs.count, 1000);
    assert.equal(r1000.text.length - r500.text.length, 1);
    // 8.10.x relayed every ref inline: the old relay grew by about 75 B per foreign ref
    assert.equal(Object.keys(r1000.o.hashes.git.inline).filter((k) => k.startsWith("fleetref:refs/fleet/")).length, 1);
  } finally {
    t.done();
  }
});

test("9.0.10 #21: no own prefixes (\"\") keeps every ref inline and relays an empty foreign summary; a malformed prefix list exits non-zero", () => {
  const t = repo();
  try {
    sh(t.wt, "git", "update-ref", "refs/fleet/y42/state", t.head);
    sh(t.wt, "git", "update-ref", "refs/fleet/z0001/freeze", t.head);
    const { o } = t.relay(null);
    assert.equal(o.own_refs, null);
    assert.equal(o.foreign_refs.count, 0);
    assert.deepEqual(o.foreign_refs.sample, []);
    assert.ok("fleetref:refs/fleet/z0001/freeze" in o.hashes.git.inline);
    for (const bad of [[], ["refs/fleet/"], ["refs/fleet/y42"], ["refs/heads/y42/"], ["refs/fleet/a/b/"], ["refs/fleet/y 42/"], "refs/fleet/y42/", [1]]) {
      const r = t.hash(bad);
      assert.notEqual(r.status, 0, JSON.stringify(bad));
      assert.match(r.stderr, /own ref prefixes/, JSON.stringify(bad));
    }
    const r = spawnSync(PY, ["-I", HASHER, t.wt, "[]", "", join(t.wt, "..", "scratch"), "{"], { encoding: "utf8", env: ENV });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /own ref prefixes/);
  } finally {
    t.done();
  }
});

// ---------------------------------------------------------------- engine side

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const withRefs = (refs) => H(Object.assign({}, HASHES_FLAT, Object.fromEntries(Object.entries(refs).map(([k, v]) => ["git:fleetref:" + k, v]))));
function writerRound(preRefs, postRefs, post) {
  return happy({
    script: {
      "hasher:pre-writers:r1": { status: "ok", fingerprint: FP_PRE, hashes: withRefs(preRefs) },
      "hasher:post-writers:r1": Object.assign({ status: "ok", fingerprint: FP_TESTS, changed: ["tests/test_a.py", "tests/test_b.py"], hashes: withRefs(postRefs) }, post || {}),
    },
  });
}

test("9.0.10 #21: every hasher prompt passes the run's own ref prefixes as argv 5 and asks for own_refs and foreign_refs", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const hs = out.build.calls.filter((c) => /^hasher:/.test(c.label));
  assert.ok(hs.length >= 4);
  for (const c of hs) {
    assert.ok(c.prompt.includes("'" + JSON.stringify(OWN) + "' 'y42' 'n1-0000001'\n"), c.label);
    assert.match(c.prompt, /\{fingerprint, hashes, (changed, added, )?scripts, rc_none, own_refs, foreign_refs, program, digest\}/, c.label);
    assert.match(c.prompt, /Return \{status: "ok", fingerprint, hashes, (changed, added, )?scripts, rc_none, own_refs, foreign_refs, program, file_sha256, digest\}/, c.label);
  }
  assert.ok(K("hasher").includes("own_refs") && K("hasher").includes("foreign_refs"));
});

test("9.0.10 #21 guard: a relay whose own_refs differ from the run's (a narrower prefix hides own refs among the foreign) stops safety", async () => {
  const out = await run(writerRound({}, { "refs/fleet/y42/freeze": SHA_A }, { own_refs: ["refs/fleet/y42-add-thing/"] }), ARGS);
  assert.equal(out.result.status, "failed");
  assert.match(out.result.reason, /hasher hasher:post-writers:r1 failed: the relayed own ref prefixes .* are not this run's/);
});

test("9.0.10 #21 guard: an inline refs/fleet/* ref outside the own prefixes stops safety (the program never relays one)", async () => {
  const out = await run(writerRound({}, {}, { __inlineForeign: { "fleetref:refs/fleet/y690/freeze": SHA_A } }), ARGS);
  assert.equal(out.result.status, "failed");
  assert.match(out.result.reason, /hasher hasher:post-writers:r1 failed: the inline git map holds another run's ref refs\/fleet\/y690\/freeze/);
});

test("9.0.10 #21 guard: a foreign_refs summary that is not {count, sha256, file, sample} under the scratch hashes dir stops safety", async () => {
  for (const [name, fr] of [
    ["file", { __file: ["foreignrefs-", "git-"] }],
    ["count", { count: -1 }],
    ["sample size", { sample: ["refs/fleet/y690/a", "refs/fleet/y690/b", "refs/fleet/y690/c", "refs/fleet/y690/d"] }],
    ["short sample", { sample: [] }],
    ["own in sample", { sample: ["refs/fleet/y42/state"] }],
    ["not a fleet ref in sample", { sample: ["refs/heads/x"] }],
    ["sha256", { sha256: "z".repeat(64), __fileFromSha: true }],
    ["missing", null],
  ]) {
    const out = await run(writerRound({}, { "refs/fleet/y690/freeze": SHA_A }, { __foreignRefs: fr }), ARGS);
    assert.equal(out.result.status, "failed", name);
    assert.match(out.result.reason, /the foreign_refs summary .* is not \{count, sha256, file, sample\}/, name);
  }
});

test("9.0.10 #21 (ADR-1235): a change to another run's refs is logged once per change, names the counts and the sample, and never stops", async () => {
  const out = await run(writerRound({ "refs/fleet/y690/state": SHA_A }, { "refs/fleet/y690/state": SHA_B, "refs/fleet/y690/freeze": SHA_A }), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  // the harness carries another run's freeze ref on to later hashers, so the set changes once more (2 -> 1)
  const lines = out.result.gate_log.filter((g) => /another fleet run/.test(g));
  assert.equal(new Set(lines).size, lines.length, lines.join("\n"));
  assert.equal(lines.filter((g) => / 1 -> 2 refs /.test(g)).length, 1, lines.join("\n"));
  // 9.0.11 (car 9 review): the line names both foreignrefs files, so the changed refs are one diff away
  const m = /^another fleet run's refs changed: 1 -> 2 refs \(([0-9a-f]{12}) -> ([0-9a-f]{12}); sample: refs\/fleet\/y690\/freeze, refs\/fleet\/y690\/state; files: (\S+) -> (\S+)\); not this run's, ignored \(ADR-1235\)$/.exec(lines[0]);
  assert.ok(m, lines[0]);
  assert.ok(m[3].endsWith("/scratch/hashes/foreignrefs-" + m[3].slice(-69, -5) + ".json") && m[3].slice(-69, -57) === m[1], m[3]);
  assert.ok(m[4].endsWith("/scratch/hashes/foreignrefs-" + m[4].slice(-69, -5) + ".json") && m[4].slice(-69, -57) === m[2], m[4]);
  // no change between the writer hashers: no line for them (the later stubs model no foreign ref: 1 -> 0, once)
  const same = await run(writerRound({ "refs/fleet/y690/state": SHA_A }, { "refs/fleet/y690/state": SHA_A }), ARGS);
  assert.equal(same.result.status, "ok", same.result.reason);
  assert.deepEqual(same.result.gate_log.filter((g) => /another fleet run/.test(g)).map((g) => g.split(" refs (")[0]), ["another fleet run's refs changed: 1 -> 0"]);
});

test("9.0.10 #21 guard: with no own prefixes known (a fault-injected source), every ref stays inline and a non-empty foreign_refs summary stops safety", async () => {
  // no hasher runs before intake or load sets state.ownRefs, so the null case is injected into the source
  const src = SOURCE.split("state.ownRefs = ownRefPrefixes(names, lay);").join("state.ownRefs = null;");
  assert.notEqual(src, SOURCE);
  const legacy = await run(Object.assign(happy(), { __source: src }), ARGS);
  assert.equal(legacy.result.status, "ok", legacy.result.reason);
  const hs = legacy.build.calls.filter((c) => /^hasher:/.test(c.label));
  assert.ok(hs.length >= 4);
  for (const c of hs) assert.ok(c.prompt.includes("/scratch' '' 'y42' 'n1-0000001'\n"), c.label);
  const out = await run(Object.assign(writerRound({}, {}, { __foreignRefs: { count: 1, sample: ["refs/fleet/y690/freeze"] } }), { __source: src }), ARGS);
  assert.equal(out.result.status, "failed");
  assert.match(out.result.reason, /the foreign_refs summary .* is not \{count, sha256, file, sample\}/);
});
