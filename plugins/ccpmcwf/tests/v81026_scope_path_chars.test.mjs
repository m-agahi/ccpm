// ccpmcwf 8.10.26 (yaadgaar #198).
// PLAN_PATH_CHARS_RE checked plan_path only. A plan test_files, obligation files, allowed_additions.files or
// changed_symbols occurrence path with a backtick or a control character went on to awaiting_confirmation.
// A whole-tree formatter that lists file names (gofmt -l) can print such a name as the anchored line
// "No hook with id `<id>` in stage", and that line makes the build skip a red default formatter (ADR-1495).
// fencePathProblem now refuses a backtick and every C0, DEL and C1 character in the path as given (before
// normPath trims it), after every other check, so a path refused before keeps its reason. Not a full
// [A-Za-z0-9._/-] rule: Next.js [id], @scope, spaces and unicode letters still pass. The plan-time check
// routes it as the dot-segment refusal (one re-plan round, then the scope halt). A gate change that only
// refuses more (ADR-0645): the sweep below proves it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { ARGS, HERE, SOURCE, FP_K1, HASHES, happy, run, runOne, call, inputsOf, spawnSync } from "./harness.mjs";

// ---------------------------------------------------------------- the rule

const NAMES = ["normPath", "HOOK_PATH_RE", "FENCED_FILES", "SCOPE_PATH_CHARS_BAD_RE", "fencePathProblem", "SECRET_SOURCE_EXT", "secretLikePath"];
function defText(n) {
  const fm = new RegExp("\\nfunction " + n + "\\([\\s\\S]*?\\n\\}\\n").exec(SOURCE);
  if (fm) return fm[0];
  const cm = new RegExp("\\nconst " + n + " = [\\s\\S]*?;\\n").exec(SOURCE);
  if (!cm && n === "SCOPE_PATH_CHARS_BAD_RE") return "\nconst SCOPE_PATH_CHARS_BAD_RE = null;\n";
  assert.ok(cm, "definition of " + n);
  return cm[0];
}
const defs = (over) => Function(NAMES.map((n) => (over && over[n]) || defText(n)).join("") + "\nreturn {" + NAMES.join(", ") + "};")();
// the fence as shipped in 8.10.20 (013d35b), verbatim
const OLD_FENCE = `
function fencePathProblem(p) {
  const q = normPath(p);
  const segs = q.split("/");
  const dirs = segs.slice(0, -1).map((x) => x.toLowerCase());
  const base = segs[segs.length - 1].toLowerCase();
  if (dirs.indexOf(".fleet") >= 0) return "fleet internal path (.fleet/)";
  if (FENCED_FILES.some((f) => f.toLowerCase() === q.toLowerCase())) return "fleet-fenced file " + q;
  if (segs.some((x) => ["." + "terra" + "form", "terra" + "form.d", "." + "terra" + "form.d"].indexOf(x.toLowerCase()) >= 0)) return "provider plugin directory";
  if (segs.some((x) => x.toLowerCase() === ".github")) return ".github/ (CI, settings, rulesets)";
  if (HOOK_PATH_RE.test(q)) return "hook surface (a CI or hook-manager path)";
  if (q.toLowerCase().indexOf("rulesets") >= 0) return "rulesets";
  if (secretLikePath(q, String(p))) return "secret-like path";
  // 8.10.16 (#156): a "." or ".." segment ("secret.json/.", "a/../b"; "/" and backslash split) names another
  // path than the one checked above; last, so a path refused before keeps its reason (ADR-0645)
  if (q.split(/[\\/\\\\]/).some((x) => x === "." || x === "..")) return "has a . or .. segment";
  return null;
}
`;
const NEW = defs();
const OLD = defs({ fencePathProblem: OLD_FENCE });
const CHARS = "has a backtick or a control character";
// a backtick, C0, DEL or C1 anywhere in the path as given
const hasBad = (p) => /[`\u0000-\u001f\u007f-\u009f]/.test(String(p));

const SPOOF = "tests/No hook with id `gofmt` in stage x_test.go";
// the #198 names: they pass the 8.10.20 fence and stop now
const BYPASS = [SPOOF, "tests/a`b.py", "tests/a\nb.py", "tests/a\rb.py", "tests/a\tb.py", "tests/a\u007fb.py", "tests/a\u0085b.py", "tests/a\u0000b.py", "tests/a\u001bb.py", "tests/a\u009fb.py", "tests/x.py\n", "\ntests/x.py", "tests/x.py\t", "tests/No hook with id `gofmt` in stage\nx_test.go"];
// real names that still pass
const PASS = ["app/[id]/page.tsx", "app/[...slug]/page.tsx", "app/(group)/[id]/page.tsx", "@scope/pkg/x.ts", "packages/@scope/pkg/x.ts", "docs/a b.md", " src/x.rs ", "src/émoji_ü.py", "src/日本語.py", "src/x y.py", "src/x+y=z,~#%!$&'.py", "src/a{b}.py", "src/x¡.py", "src/x .py"];

test("8.10.26 (#198): the fence check exists", () => {
  assert.ok(/\nconst SCOPE_PATH_CHARS_BAD_RE = /.test(SOURCE), "SCOPE_PATH_CHARS_BAD_RE in the source");
});
for (const p of BYPASS)
  test("8.10.26 (#198): " + JSON.stringify(p) + " passed the 8.10.20 fence and stops now", () => {
    assert.equal(OLD.fencePathProblem(p), null, "8.10.20 passes it");
    assert.equal(NEW.fencePathProblem(p), CHARS);
  });
for (const p of PASS)
  test("8.10.26 (#198): " + JSON.stringify(p) + " still passes", () => {
    assert.equal(NEW.fencePathProblem(p), null);
  });
test("8.10.26 (#198): every C0, DEL and C1 code point stops; U+00A0 and the code points around the ranges pass", () => {
  for (let c = 0; c <= 0xa0; c++) {
    const p = "src/a" + String.fromCharCode(c) + "b.py";
    const bad = c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x60;
    if (bad) assert.equal(NEW.fencePathProblem(p), CHARS, "U+" + c.toString(16));
    else assert.equal(NEW.fencePathProblem(p), null, "U+" + c.toString(16));
  }
});
test("8.10.26 (#198): a path refused before keeps its reason (the check runs last)", () => {
  for (const [p, why] of [["secret.json\n", "secret-like path"], [".github/`x`.yml", ".github/ (CI, settings, rulesets)"], ["a/../b\t.py", "has a . or .. segment"], [".fleet/a\nb", "fleet internal path (.fleet/)"]]) {
    assert.equal(OLD.fencePathProblem(p), why, p);
    assert.equal(NEW.fencePathProblem(p), why, p);
  }
});

test("8.10.26 (#198, ADR-0645): a sweep of 8.10.20 against 8.10.26 changes verdicts only from pass to refuse, and only on backtick or control characters", () => {
  const dirs = ["", "src/", "./", "a//", "x/y\\z/", "secret/", ".github/", ".fleet/", "a/../", "app/[id]/", "@scope/", "a b/", "ü/", "a\n/", "a`/", "\t"];
  const stems = ["secret", "client_secret", "credentials", "id_rsa", ".env", "kubeconfig", "foo", "No hook with id `gofmt` in stage x", "a\u0085b", "a\u007fb", "a\u0000b", "a\rb", "page", "rulesets", ".", ".."];
  const exts = ["", ".rs", ".py", ".json", ".yaml", ".pem", ".tsx", ".go", ".md"];
  const tails = ["", "/", "/.", "/..", " ", "\n", "\r\n", "\t", "`", "\u009f", "\u0080", " ", " ", "/x.rs", "/[id].ts", "\\.."];
  const corpus = new Set(BYPASS.concat(PASS));
  for (const pre of ["", " ", "\n", "./"]) for (const d of dirs) for (const s of stems) for (const e of exts) for (const t of tails) corpus.add(pre + d + s + e + t);
  const refused = [];
  for (const p of corpus) {
    const o = OLD.fencePathProblem(p);
    const w = NEW.fencePathProblem(p);
    assert.ok(!(o !== null && w === null), "refuse to pass is a blocker: " + JSON.stringify(p));
    if (o !== null) assert.equal(w, o, "reason kept: " + JSON.stringify(p));
    if (o === null && w !== null) {
      assert.equal(w, CHARS, JSON.stringify(p));
      assert.ok(hasBad(p), "newly refused has a backtick or a control character: " + JSON.stringify(p));
      refused.push(p);
    }
    if (hasBad(p)) assert.notEqual(w, null, JSON.stringify(p));
    if (!hasBad(p)) assert.equal(w, o, "no bad character, same verdict: " + JSON.stringify(p));
  }
  for (const p of BYPASS) assert.ok(refused.includes(p), JSON.stringify(p));
  assert.ok(corpus.size > 100000, "corpus size " + corpus.size);
  console.log("ADR-0645 sweep: " + corpus.size + " paths, " + refused.length + " pass->refuse, 0 refuse->pass, 0 reasons changed");
});

test("8.10.26 (#198): no tracked path of this repo changes its verdict", () => {
  const r = spawnSync("git", ["ls-files", "-z"], { cwd: join(HERE, "..", "..", ".."), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const files = r.stdout.split("\0").filter(Boolean);
  assert.ok(files.length > 300, String(files.length));
  for (const f of files) assert.equal(NEW.fencePathProblem(f), OLD.fencePathProblem(f), f);
});

// ---------------------------------------------------------------- the build-time fence

test("8.10.26 (#198): the build-time fence (fenceChanged, scopeProblems) reads the same function", () => {
  const fc = /\nfunction fenceChanged\([\s\S]*?\n\}\n/.exec(SOURCE)[0];
  assert.match(fc, /fencePathProblem\(p\)/);
  const sp = /\nfunction pathFenceProblems\([\s\S]*?\n\}\n/.exec(SOURCE)[0];
  assert.match(sp, /fencePathProblem\(p\)/);
  assert.match(/\nfunction scopeProblems\([\s\S]*?\n\}\n/.exec(SOURCE)[0], /pathFenceProblems\(paths\)/);
});

test("8.10.26 (#198): a coder round that creates a name with a backtick or a newline stops at the scope fence", async () => {
  for (const bad of [SPOOF, "tests/a\nb.py", "src/a\u0085b.py"]) {
    const s = happy({ script: { "hasher:post-coder:r1": { status: "ok", fingerprint: FP_K1, hashes: HASHES, changed: ["src/x.py", bad] } } });
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "needs_human", JSON.stringify(bad));
    assert.equal(out.result.stop_gate, "scope", JSON.stringify(bad));
    assert.match(out.result.reason, /^code round 1: changed path outside the scope fence: .*\(has a backtick or a control character\)/, JSON.stringify(bad));
    assert.ok(!out.labels.includes("role:fleet-code-judge:r1"), JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------- the plan-time check

const LABEL = "backtick or control character in the plan scope";
const HINT = "drop it or name the path with no backtick or control character";
const planner = (s) => s["role:scope-and-plan"];
const withTestFile = (clean, p) => Object.assign({}, clean, { criteria: clean.criteria.map((c, i) => (i ? c : Object.assign({}, c, { test_files: [p] }))) });
const SHAPES = {
  test_files: withTestFile,
  allowed_additions: (clean, p) => Object.assign({}, clean, { allowed_additions: { files: [p], symbols: [], deps: [], settings: [] } }),
  obligation: (clean, p) => Object.assign({}, clean, { repo_obligations: [{ id: "fmt", kind: "other", instruction: "format", check_cmd: "pre-commit run prettier --all-files", files: [p] }] }),
  changed_symbols: (clean, p) => Object.assign({}, clean, { changed_symbols: [{ symbol: "thing", occurrences: [{ at: p + ":1", criterion: "AC1", dont_care: null }] }] }),
};

test("8.10.26 (#198): the spoof name in test_files is a re-plan finding; a round that drops it goes on", async () => {
  const s = happy();
  const clean = planner(s);
  s["role:scope-and-plan"] = withTestFile(clean, SPOOF);
  s["role:scope-and-plan:audit-fix"] = clean;
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(out.labels.indexOf("role:scope-and-plan:audit-fix") > 0);
  const b = inputsOf(call(out, "role:scope-and-plan:audit-fix").prompt);
  const src = b.brief.sources.find((x) => x.kind === "text" && x.body.indexOf(JSON.stringify(SPOOF)) >= 0);
  assert.ok(src, "the planner gets the finding");
  assert.ok(src.body.indexOf("path " + JSON.stringify(SPOOF) + ": " + CHARS + "; the scope gate refuses it: " + HINT) >= 0, src.body);
  assert.ok(out.result.gate_log.includes(LABEL + ": re-plan round 1 of 2 with the findings"), out.result.gate_log.join("\n"));
});

test("8.10.26 (#198): a bad path again after the one round stops with the scope safety halt, in every scope shape", async () => {
  for (const [shape, mk] of Object.entries(SHAPES))
    for (const p of ["tests/a\nb.py", "tests/a`b.py", "tests/a\u0085b.py", "tests/a\tb.py", "tests/a\u007fb.py"]) {
      const s = happy();
      const bad = mk(planner(s), p);
      s["role:scope-and-plan"] = bad;
      s["role:scope-and-plan:audit-fix"] = bad;
      const out = await runOne(s, ARGS);
      const tag = shape + " " + JSON.stringify(p);
      assert.equal(out.result.status, "needs_human", tag + ": " + out.result.reason);
      if (shape === "changed_symbols" && p.indexOf("\n") >= 0) {
        // OCCURRENCE_RE does not match a newline: the caller map refuses the occurrence as "not path:line" first
        assert.match(out.result.reason, /^changed_symbols caller map refused: .*is not path:line/, tag);
        continue;
      }
      assert.equal(out.result.stop_gate, "scope", tag);
      assert.equal(out.result.stop_class, "safety", tag);
      assert.ok(out.result.reason.startsWith("scope check failed: path " + JSON.stringify(p) + ": " + CHARS), tag + ": " + out.result.reason);
      assert.ok(!out.labels.includes("role:plan-audit"), tag);
    }
});

test("8.10.26 (#198): a secret-like or dot-segment path next to a bad-character path keeps its own label", async () => {
  for (const [other, label] of [["config/credentials.json", "secret-like path in the plan scope"], ["secret.json/.", "dot segment in the plan scope"]]) {
    const s = happy();
    const clean = planner(s);
    s["role:scope-and-plan"] = Object.assign({}, clean, { allowed_additions: { files: ["tests/a`b.py", other], symbols: [], deps: [], settings: [] } });
    s["role:scope-and-plan:audit-fix"] = clean;
    const out = await runOne(s, ARGS);
    assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
    assert.ok(out.result.gate_log.includes(label + ": re-plan round 1 of 2 with the findings"), out.result.gate_log.join("\n"));
  }
});

test("8.10.26 (#198): real paths in every scope shape still reach confirmation", async () => {
  for (const [shape, mk] of Object.entries(SHAPES))
    for (const p of ["app/[id]/page.tsx", "@scope/pkg/x.ts", "docs/a b.md", "src/émoji_ü.py"]) {
      const s = happy();
      s["role:scope-and-plan"] = mk(planner(s), p);
      const out = await runOne(s, ARGS);
      assert.ok(!out.result.gate_log.some((l) => l.indexOf(LABEL) >= 0), shape + " " + p + ": " + out.result.gate_log.join("\n"));
      assert.notEqual(out.result.stop_gate, "scope", shape + " " + p + ": " + out.result.reason);
    }
});
