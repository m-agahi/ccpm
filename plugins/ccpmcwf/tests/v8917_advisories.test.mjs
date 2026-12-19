// ccpmcwf 8.9.17 (yaadgaar #133): the code judge's advisory tamper signatures (step 9 "Dodges",
// the 8.3.4 and 8.9.12 lists) are a schema field, advisories: [{path, hunk, signature}] (required,
// [] when none; at most 20; signature from a fixed id enum). The workflow keeps the entries of the
// committed approve whose path the change holds and writes them into the PR's script-written test
// block, one line each, "- `<path>` <@@ range or added path> — <id>". An empty list gives no section.
// Only a non-array is contract drift (one retry, then the contract stop); a bad entry is rendered
// with ? or dropped, with a gate line (review of 9824547). The run-state keeps them; the run result
// keeps every round's list (judge_advisories).
//
// dont_care: the gate line wording; the other run-state keys.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { ARGS, HASHES, HERE, SOURCE, happy, run, runOne, call, inputsOf, stateJsonOf, redigest } from "./harness.mjs";

const blockOf = (out, label) => Buffer.from(inputsOf(call(out, label).prompt).args[3], "base64").toString("utf8");
const CHANGED = ["src/x.py", "tests/test_a.py", "uv.lock"];
const ADV = [
  { path: "uv.lock", hunk: "@@ -10,7 +10,7 @@ name = \"coverage\"", signature: "coverage_lock" },
  { path: "src/x.py", hunk: "@@ -1 +1,2 @@", signature: "os_exit" },
];
// as the workflow keeps them (the hunk cut to its @@ range)
const KEPT = [Object.assign({}, ADV[0], { hunk: "@@ -10,7 +10,7 @@" }), ADV[1]];
const LINES = "- `uv.lock` @@ -10,7 +10,7 @@ — coverage_lock\n- `src/x.py` @@ -1 +1,2 @@ — os_exit\n";
function withAdv(adv) {
  const s = happy();
  s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: CHANGED });
  s["role:fleet-code-judge:r1"] = Object.assign({}, s["role:fleet-code-judge:r1"], { advisories: adv });
  return s;
}

test("8.9.17 (#133): the judge's advisories reach the PR test block as program-rendered lines, and the run result", async () => {
  const out = await run(withAdv(ADV), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const tb = blockOf(out, "infra:pr-tests");
  assert.ok(tb.includes("\n**Advisory flags** (code judge tamper signatures without verdict evidence; not findings):\n" + LINES + "<!-- /ccpm-fleet-tests -->"), tb);
  // the text after the @@ range never reaches the body
  assert.ok(!tb.includes("name = "), tb);
  assert.deepEqual(out.result.advisories, KEPT);
});

test("8.9.17 (#133): a path that holds a PR-body marker is rendered with ? for < and >, so every marker stays once", async () => {
  const MARKS = ["<details><summary>Built with ccpmcwf", "<!-- ccpm-fleet-stats -->", "<!-- ccpm-fleet-tests -->", "<!-- /ccpm-fleet-tests -->"];
  const paths = MARKS.map((k, i) => "m" + i + k.replace(/\//g, "") + ".pth");
  const s = happy();
  s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: CHANGED.concat(paths) });
  s["role:fleet-code-judge:r1"] = Object.assign({}, s["role:fleet-code-judge:r1"], { advisories: paths.map((p) => ({ path: p, hunk: "added path", signature: "pth" })) });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const tb = blockOf(out, "infra:pr-tests");
  const n = (k) => tb.split(k).length - 1;
  assert.equal(n("<!-- ccpm-fleet-tests -->"), 1, tb);
  assert.equal(n("<!-- /ccpm-fleet-tests -->"), 1, tb);
  assert.equal(n("<details><summary>Built with ccpmcwf"), 0, tb);
  assert.equal(n("<!-- ccpm-fleet-stats -->"), 0, tb);
  for (const p of paths) assert.ok(tb.includes("- `" + p.replace(/[<>]/g, "?") + "` added path — pth\n"), p);
});

test("8.9.17 (#133): an empty list gives no section and no result key", async () => {
  const out = await run(withAdv([]), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!blockOf(out, "infra:pr-tests").includes("Advisory flags"));
  assert.ok(!("advisories" in out.result));
});

test("8.9.17 (#133): an entry whose path the change does not hold is dropped, with a gate line", async () => {
  const out = await run(withAdv(ADV.concat([{ path: "src/other.py", hunk: "added path", signature: "pth" }])), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const tb = blockOf(out, "infra:pr-tests");
  assert.ok(tb.includes(LINES + "<!-- /ccpm-fleet-tests -->"), tb);
  assert.ok(!tb.includes("src/other.py"), tb);
  assert.ok(out.logs.some((l) => /advisory pth on src\/other\.py dropped/.test(l)), out.logs.join("\n"));
});

// review of 9824547 (R1, R3; Max: render or drop, never refuse): only a non-array is drift. A path
// keeps its line with each character the PR body cannot show as ? (control, format, surrogate,
// separators, a space other than U+0020, a backtick, < and >) and at most 255 characters; a hunk
// that is no @@ header shows as ?; a signature outside the enum is dropped; past 20, the rest are
// dropped. Each is a gate line.
const cp = (...n) => String.fromCodePoint(...n);
test("8.9.17 review of 9824547 (R1, R3): a bad entry is rendered or dropped with a gate line, never refused", async () => {
  // 8.10.26 (#198): a backtick (U+0060) or a C1 character (U+0085) in a changed path stops at the scope fence before
  // the PR body, so those two are no longer in the list
  const odd = [cp(0xe0041), cp(0xfff9), cp(0x600), cp(0xa0), cp(0x3000), cp(0x202e), cp(0x2028)];
  const oddPaths = odd.map((c, i) => "o" + i + c + "x.pth");
  const long = "d/" + "a".repeat(300) + ".pth";
  const adv = oddPaths.map((p) => ({ path: p, hunk: "added path", signature: "pth" })).concat([
    { path: long, hunk: "added path", signature: "pth" },
    { path: "src/x.py", hunk: "## heading", signature: "os_exit" },
    { path: "src/x.py", hunk: "@@ -1 +1 @@", signature: "something the judge made up" },
  ]);
  const s = withAdv(adv);
  s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: CHANGED.concat(oddPaths, [long]) });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.labels.includes("role:fleet-code-judge:r1:retry"), out.labels.join(", "));
  const tb = blockOf(out, "infra:pr-tests");
  for (let i = 0; i < odd.length; i++) assert.ok(tb.includes("- `o" + i + "?x.pth` added path — pth\n"), JSON.stringify(odd[i]) + "\n" + tb);
  assert.ok(tb.includes("- `" + long.slice(0, 255) + "` added path — pth\n"), tb);
  assert.ok(tb.includes("- `src/x.py` ? — os_exit\n"), tb);
  assert.ok(!tb.includes("made up") && !tb.includes("heading"), tb);
  assert.ok(out.logs.some((l) => /advisory on src\/x\.py with a signature outside the enum dropped/.test(l)), out.logs.join("\n"));
  assert.ok(out.logs.some((l) => /advisory os_exit on src\/x\.py: the hunk "## heading" is no @@ header; shown as \?/.test(l)));
  assert.ok(out.logs.some((l) => /advisory pth on d\/a+: the path is shown with \? for characters the PR body does not show, cut to 255|cut to 255/.test(l)));
  // past 20: the first 20 stay
  const many = Array.from({ length: 23 }, (_, i) => ({ path: "src/x.py", hunk: "@@ -" + (i + 1) + " +" + (i + 1) + " @@", signature: "os_exit" }));
  const out2 = await run(withAdv(many), ARGS);
  assert.equal(out2.result.status, "ok", out2.result.reason);
  const tb2 = blockOf(out2, "infra:pr-tests");
  assert.equal(tb2.split("— os_exit\n").length - 1, 20, tb2);
  assert.ok(tb2.includes("@@ -20 +20 @@") && !tb2.includes("@@ -21 +21 @@"), tb2);
  assert.ok(out2.logs.some((l) => /advisory 3 entries past the first 20 dropped/.test(l)));
});

test("8.9.17 review of 9824547 (R1): a non-array is drift: one retry, then the contract stop", async () => {
  const out = await run(withAdv("src/x.py os_exit"), ARGS);
  assert.ok(out.labels.includes("role:fleet-code-judge:r1:retry"), out.labels.join(", "));
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "contract");
  assert.equal(out.result.stop_class, "safety");
  assert.ok(!out.labels.some((l) => /^infra:pr-tests/.test(l)), out.labels.join(", "));
});

// review of 9824547 (B1): step 9 names directories (a .venv, a coverage package); the change lists files
test("8.9.17 review of 9824547 (B1): a directory advisory is kept when a changed path lies under it", async () => {
  const s = withAdv([
    { path: ".venv", hunk: "added path", signature: "venv" },
    { path: "coverage", hunk: "added path", signature: "coverage_path" },
    { path: "cov", hunk: "added path", signature: "coverage_path" },
  ]);
  s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: CHANGED.concat([".venv/pyvenv.cfg", "coverage/__init__.py"]) });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const tb = blockOf(out, "infra:pr-tests");
  assert.ok(tb.includes("- `.venv` added path — venv\n- `coverage` added path — coverage_path\n<!--"), tb);
  assert.ok(!tb.includes("`cov`"), tb);
});

// review of 9824547 (B2): with git's default core.quotePath, --name-only prints a non-ASCII name C-quoted
test("8.9.17 review of 9824547 (B2): a non-ASCII .pth is kept, whether the judge quotes it as git does or not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adv-b2-"));
  try {
    const g = (...a) => spawnSync("git", ["-C", dir, ...a], { encoding: "utf8" });
    g("init", "-q");
    writeFileSync(join(dir, cp(0xe9) + "vil.pth"), "import os\n");
    g("add", "-A");
    const quoted = g("diff", "--cached", "--name-only").stdout.trim();
    const raw = g("-c", "core.quotePath=false", "diff", "--cached", "--name-only").stdout.trim();
    assert.equal(quoted, '"\\303\\251vil.pth"');
    assert.equal(raw, cp(0xe9) + "vil.pth");
    const s = withAdv([{ path: quoted, hunk: "added path", signature: "pth" }, { path: raw, hunk: "added path", signature: "pth" }]);
    s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: CHANGED.concat([raw]) });
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    const tb = blockOf(out, "infra:pr-tests");
    assert.equal(tb.split("- `" + raw + "` added path — pth\n").length - 1, 2, tb);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// review of 9824547 (R2): every round's advisories reach the run result, also with no commit
test("8.9.17 review of 9824547 (R2): a run that stops before the commit still shows the judge's advisories in the run result", async () => {
  const s = withAdv(ADV);
  s["infra:commit:r1"] = { status: "ok", reason: "x", staged_tree: "NOPE", worktree_tree: "NOPE", commit_result: "committed" };
  const out = await run(s, ARGS);
  assert.notEqual(out.result.status, "ok");
  assert.ok(!("advisories" in out.result), "nothing was committed");
  // review of 0ee2bba: rendered as for the PR (the hunk cut to its @@ range)
  assert.deepEqual(out.result.judge_advisories, [KEPT]);
  const ok = await run(withAdv(ADV), ARGS);
  assert.deepEqual(ok.result.judge_advisories, [KEPT]);
  assert.ok(!("judge_advisories" in (await run(withAdv([]), ARGS)).result));
});

// review of 9824547 (R4): pr-review is told what the advisory lines are
test("8.9.17 review of 9824547 (R4): pr-review judges the Advisory flags lines against the diff, never as body claims", () => {
  const pr = readFileSync(join(HERE, "..", "roles", "pr-review.md"), "utf8");
  assert.ok(pr.includes('- **The "Advisory flags" lines in the workflow\'s test block are code-judge facts about the diff, written by a program.** They are not claims of the PR body. Judge each against the diff'), "pr-review names the lines");
  assert.ok(pr.includes("never raise a `pr_body_claim` or `pr_body_format` finding on them."));
});

test("8.9.17 (#133): the advisories key is required on ok (a missing one is drift)", async () => {
  const s = withAdv(ADV);
  const j = Object.assign({}, s["role:fleet-code-judge:r1"]);
  delete j.advisories;
  s["role:fleet-code-judge:r1"] = Object.assign({ __raw: true }, j, { gates_not_run: [], obligations_check: [] });
  const out = await run(s, ARGS);
  assert.ok(out.labels.includes("role:fleet-code-judge:r1:retry"), out.labels.join(", "));
  // the schema the judge gets requires the key (a workflow agent drops a key its schema does not require)
  const sch = call(out, "role:fleet-code-judge:r1").opts.schema;
  assert.ok(sch.required.includes("advisories"), JSON.stringify(sch.required));
  assert.deepEqual(sch.properties.advisories.items.properties.signature.enum, /\nconst ADVISORY_IDS = "([^"]*)"\.split/.exec(SOURCE)[1].split(" "));
});

test("8.9.17 (#133): a body the pr-opener rewrites without the section gets it back from the program", async () => {
  const s = withAdv(ADV);
  // the first write reports a block that is not the script's (the section dropped): one regeneration
  let n = 0;
  s.__mutate = { label: /^infra:pr-tests/, fn: (r, prompt, real) => (/-retry$/.test(real) || n++ ? r : redigest(real, Object.assign(r, { block_sha256: "0".repeat(64) }), prompt)) };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(blockOf(out, "infra:pr-tests:regen").includes(LINES), "the regenerated block holds the section");
  // a second miss stops (stats)
  const s2 = withAdv(ADV);
  s2.__mutate = { label: /^infra:pr-tests/, fn: (r, prompt, real) => redigest(real, Object.assign(r, { block_sha256: "0".repeat(64) }), prompt) };
  const out2 = await run(s2, ARGS);
  assert.equal(out2.result.status, "needs_human");
  assert.equal(out2.result.stop_gate, "stats");
});

test("8.9.17 (#133): the run-state keeps the advisories (absent when none); a resume writes them into the block again", async () => {
  const states = {};
  const s = withAdv(ADV);
  for (const label of ["infra:state:committed:r1", "infra:state:pr_open:p1", "infra:state:shipped"]) {
    s[label] = (prompt) => {
      const st = stateJsonOf(prompt);
      states[st.last_gate] = st;
      return { status: "ok", reason: "written", head: inputsOf(prompt).expected_head, state_sha: "f".repeat(40) };
    };
  }
  const plan = await runOne(s, ARGS);
  const bargs = { mode: "build", plan_ref: plan.result.plan_ref, date: ARGS.date, project: "o/r" };
  const first = await runOne(s, bargs);
  assert.equal(first.result.status, "ok", first.result.reason);
  assert.deepEqual(states.shipped.advisories, KEPT);
  assert.deepEqual(states.pr_open.advisories, KEPT);
  const resumeAt = (x) => {
    s["infra:verify-plan"] = { ...happy()["infra:verify-plan"], head: x.approved_sha, commits_since: [{ sha: x.approved_sha, subject: "feat(thing): add thing" }], changed_since: ["src/x.py", "tests/test_a.py"] };
    s["infra:read-state"] = { status: "ok", reason: "read", exists: true, target: x.approved_sha, message: JSON.stringify(x), head: x.approved_sha, head_tree: x.code_tree, clean: true };
    const h = JSON.parse(JSON.stringify(HASHES));
    h.git["fleetref:refs/fleet/l42/freeze"] = "T1";
    s["hasher:resume"] = { status: "ok", fingerprint: { head: x.approved_sha, tree: x.code_tree }, hashes: h };
    return runOne(s, bargs);
  };
  const out = await resumeAt(states.pr_open);
  assert.ok(blockOf(out, "infra:pr-tests:resume").includes(LINES), out.labels.join(", "));
  // a run-state before 8.9.17 (no key): no section
  const old = Object.assign({}, states.pr_open);
  delete old.advisories;
  const out0 = await resumeAt(old);
  assert.ok(!blockOf(out0, "infra:pr-tests:resume").includes("Advisory flags"));
  // a bad or empty list stops (resume)
  for (const bad of [[], [{ path: "x", hunk: "h", signature: "pth" }], [{ path: "a\x60b", hunk: "?", signature: "pth" }], [{ path: "x", hunk: "@@ -1 +1 @@ f", signature: "pth" }], "x"]) {
    const o = await resumeAt(Object.assign({}, states.pr_open, { advisories: bad }));
    assert.equal(o.result.status, "needs_human", JSON.stringify(bad));
    assert.equal(o.result.stop_gate, "resume");
    assert.match(o.result.reason, /run-state mismatch: advisories/);
  }
});

test("8.9.17 (#133): step 9 sends the signatures to advisories; its id list is the engine's enum", () => {
  const role = readFileSync(join(HERE, "..", "roles", "fleet-code-judge.md"), "utf8");
  const step9 = /\n9\. \*\*Dodges\.\*\*[^\n]*(?:\n {3}[^\n]*)*/.exec(role)[0];
  assert.ok(step9.includes("goes in `advisories`, never in `routed_findings` or `memory_notes`"), step9);
  const ids = /`signature` is one of these ids: ([^\n]*?)\. No hit/.exec(step9)[1].match(/`[a-z_]+`/g).map((x) => x.slice(1, -1));
  const engine = /\nconst ADVISORY_IDS = "([^"]*)"\.split/.exec(SOURCE)[1].split(" ");
  assert.deepEqual(ids, engine);
  assert.ok(/`advisories` \(array, `\[\]` when none; see check 9\)/.test(role), "Required on ok names advisories");
});

// review of 0ee2bba (1): the path as the judge gave it is matched first; gitUnquote only when it misses
test("8.9.17 review of 0ee2bba (1): a file named with quotes matches as itself, before any unquoting", async () => {
  const q = '"x.pth"';
  for (const changed of [[q], [q, "x.pth"]]) {
    const s = withAdv([{ path: q, hunk: "added path", signature: "pth" }]);
    s["hasher:post-coder:r1"] = Object.assign({}, s["hasher:post-coder:r1"], { changed: CHANGED.concat(changed) });
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    assert.deepEqual(out.result.advisories, [{ path: q, hunk: "added path", signature: "pth" }], JSON.stringify(changed));
  }
});

// review of 0ee2bba (2): judge_advisories and memory_notes in the run result are rendered too
test("8.9.17 review of 0ee2bba (2): the run result's judge_advisories and memory_notes show no control, format or bidi character", async () => {
  // 8.10.26 (#198 review): a backtick too, so advText still sees one (the scope fence keeps it out of a changed path)
  const bad = "a" + cp(0x9b) + "b" + cp(0x202e) + cp(0x60) + ".pth";
  const s = withAdv([
    { path: bad, hunk: "@@ -1 +1 @@ ctx", signature: "made_up" },
    { path: "p".repeat(300), hunk: "## h", signature: "pth" },
    "not an entry",
  ]);
  s["role:fleet-code-judge:r1"] = Object.assign({}, s["role:fleet-code-judge:r1"], { memory_notes: ["n" + cp(0x9b) + "o" + cp(0x202e) + "t\ne", "y".repeat(2500), { k: "z" + cp(0x2066), [cp(0x202e) + "key"]: ["w" + cp(0x85)] }] });
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.deepEqual(out.result.judge_advisories, [[
    { path: "a?b??.pth", hunk: "@@ -1 +1 @@", signature: "?" },
    { path: "p".repeat(255), hunk: "?", signature: "pth" },
    { path: "?", hunk: "?", signature: "?" },
  ]]);
  const notes = out.result.memory_notes.find((x) => x.role === "fleet-code-judge").notes;
  assert.deepEqual(notes, ["n?o?t?e", "y".repeat(2000), { k: "z?", "?key": ["w?"] }]);
});

// review of 0ee2bba (3): the shared character class has no /g, so it keeps no lastIndex between calls
test("8.9.17 review of 0ee2bba (3): ADV_CHAR_RE.test is true twice in a row on ESC", () => {
  const m = /\nconst ADV_CHAR_RE = \/(.*)\/([a-z]*);\n/.exec(SOURCE);
  const re = new RegExp(m[1], m[2]);
  assert.ok(!re.flags.includes("g"), re.flags);
  assert.equal(re.test(cp(0x1b)), true);
  assert.equal(re.test(cp(0x1b)), true);
  assert.equal(re.test(cp(0x9b)), true, "C1 is \\p{Cc}");
  assert.equal(re.test(cp(0x202e)), true, "bidi is \\p{Cf}");
});
