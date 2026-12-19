// ccpmcwf 8.10.28 (yaadgaar #219): a tool's output is split on LF only. str.splitlines() also splits on
// U+2028, U+2029, U+0085, VT and FF, so a name that holds one of them could drop or forge a record.
// These tests drive the shipped scripts; the clippy_check cases are in v8922_clippy_after_coder.test.mjs.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, spawnSync } from "./harness.mjs";

const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const LS = " ";

function g(cwd, args, input) {
  const r = spawnSync(GIT, ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=master", "-c", "core.hooksPath=/dev/null"].concat(args), { cwd, encoding: "utf8", input, env: { PATH: dirname(GIT), HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null" } });
  assert.equal(r.status, 0, args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
function repo() {
  const h = mkdtempSync(join(tmpdir(), "fleet-81028-"));
  const wt = join(h, "repo");
  mkdirSync(wt);
  g(h, ["init", "-q", wt]);
  writeFileSync(join(wt, "main.tf"), "a = 1\n");
  g(wt, ["add", "-A"]);
  g(wt, ["commit", "-q", "-m", "base"]);
  return { h, wt };
}
const prog = (name, args, env) => spawnSync(PY, ["-I", join(SCRIPTS_SRC, name + ".py")].concat(args), { encoding: "utf8", env: Object.assign({ PATH: dirname(GIT), HOME: tmpdir(), GIT_CONFIG_GLOBAL: "/dev/null" }, env || {}), timeout: 120000 });

test("8.10.28 #219: tf_gate: a changed line that holds U+2028 is not fmt-only (the text after it is read)", () => {
  const e = repo();
  try {
    const base = g(e.wt, ["rev-parse", "HEAD"]);
    writeFileSync(join(e.wt, "main.tf"), "a = 1" + LS + 'data "external" "x" {}\n');
    g(e.wt, ["commit", "-qam", "change"]);
    const sha = g(e.wt, ["rev-parse", "HEAD"]);
    // a git on PATH that answers ls-remote with the base and runs the real git for the rest
    const bin = join(e.h, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), '#!/bin/sh\nfor a in "$@"; do\n  if [ "$a" = ls-remote ]; then printf \'%s\\trefs/heads/master\\n\' ' + base + '; exit 0; fi\ndone\nexec ' + GIT + ' "$@"\n');
    chmodSync(join(bin, "git"), 0o755);
    const r = prog("tf_gate", [e.wt, "master", sha, "https://example.com/o/r.git"], { PATH: bin + ":" + dirname(GIT) });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.ok(o.hints.some((h) => /external/.test(h)), JSON.stringify(o.hints));
  } finally {
    rmSync(e.h, { recursive: true, force: true });
  }
});

// an annotated tag whose tagger name holds U+2028 and a forged "object <other>" header line
function forgedTag(e, other) {
  const real = g(e.wt, ["rev-parse", "HEAD"]);
  const body = ["object " + real, "type commit", "tag plan", "tagger X" + LS + "object " + other + " <t@t> 1700000000 +0000", "", "msg", ""].join("\n");
  const tag = g(e.wt, ["hash-object", "-t", "tag", "-w", "--literally", "--stdin"], body);
  g(e.wt, ["update-ref", "refs/fleet/t1/plan", tag]);
  g(e.wt, ["update-ref", "refs/remotes/origin/master", real]);
  return real;
}

test("8.10.28 #219: plan_ref and branch_scan: a U+2028 in a tag header does not forge the target", () => {
  const e = repo();
  try {
    const other = "f".repeat(40);
    const real = forgedTag(e, other);
    const p = prog("plan_ref", [e.wt, "t1", "meta"]);
    assert.equal(p.status, 0, p.stderr);
    const pr = JSON.parse(p.stdout);
    const pe = (pr.refs || pr.entries || pr).find ? (pr.refs || pr.entries || pr).find((x) => x.name === "refs/fleet/t1/plan") : null;
    assert.ok(pe, p.stdout);
    assert.equal(pe.target, real);
    const b = prog("branch_scan", [e.wt, "master", "t1", '["x"]']);
    assert.equal(b.status, 0, b.stderr);
    const be = JSON.parse(b.stdout).refs.find((x) => x.name === "refs/fleet/t1/plan");
    assert.ok(be, b.stdout);
    assert.equal(be.target, real);
  } finally {
    rmSync(e.h, { recursive: true, force: true });
  }
});

// the function bodies are cut out of the script text and run alone: the scripts run at import
function fn(file, name) {
  const s = readFileSync(join(SCRIPTS_SRC, file), "utf8");
  const m = s.match(new RegExp("^def " + name + "\\(.*?(?=^\\S)", "ms"));
  assert.ok(m, name + " in " + file);
  return m[0];
}

test("8.10.28 #219: push.lines_of: CRLF, a trailing newline, empty input and a U+2028 inside a line", () => {
  const code = fn("push.py", "lines_of") + "\nimport json\nprint(json.dumps([lines_of(b'a\\r\\nb\\n'), lines_of(b'a\\nb'), lines_of(b''), lines_of(b'\\n'), lines_of('x\\u2028error: y\\n'.encode())]))\n";
  const r = spawnSync(PY, ["-I", "-c", code], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [["a", "b"], ["a", "b"], [], [""], ["x error: y"]]);
});

// a nested def, dedented, with subprocess.run stubbed to a successful call that prints `out`
function nested(file, name, call, out) {
  const lines = readFileSync(join(SCRIPTS_SRC, file), "utf8").split("\n");
  const i = lines.findIndex((l) => new RegExp("^ +def " + name + "\\(").test(l));
  assert.ok(i >= 0, name + " in " + file);
  const ind = lines[i].length - lines[i].trimStart().length;
  let j = i + 1;
  while (j < lines.length && (lines[j].trim() === "" || lines[j].length - lines[j].trimStart().length > ind)) j++;
  const body = lines.slice(i, j).map((l) => l.slice(ind)).join("\n");
  const pre = "import re, types\nG = GIT = ['git']\nclass subprocess:\n    @staticmethod\n    def run(*a, **k):\n        return types.SimpleNamespace(returncode=0, stdout=" + JSON.stringify(out) + ".encode())\n";
  return pre + body + "\nimport json\nprint(json.dumps(" + call + "))\n";
}

test("8.10.28 #219: fleet_scan and hasher: an empty git config output gives no rows", () => {
  for (const [file, name, call] of [["fleet_scan.py", "ign", "ign('x')"], ["hasher.py", "lst", "lst('--local')"]]) {
    for (const out of ["", "\n"]) {
      const r = spawnSync(PY, ["-I", "-c", nested(file, name, call, out)], { encoding: "utf8" });
      assert.equal(r.status, 0, file + ": " + r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), [], file);
    }
    const r = spawnSync(PY, ["-I", "-c", nested(file, name, call, "a.b=1" + LS + "c.d=2\ne.f=3\n")], { encoding: "utf8" });
    assert.equal(r.status, 0, file + ": " + r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), ["a.b=1" + LS + "c.d=2", "e.f=3"], file);
  }
});
