// ccpmcwf 8.10.16 (yaadgaar #156, #155.3).
// #156 N1: a plan scope path with a `.` or `..` segment (`secret.json/.`, `secret.json/./`, `secret.json/..`,
// `credentials.json/.`) passed the scope fence: normPath strips only a trailing `/` and a leading `./`, so the
// name the secret check read was `.`. fencePathProblem now refuses any path with a `.` or `..` segment (`/` and
// backslash both split), after every other check, so a path refused before keeps its reason. The plan-time check
// refuses it as it refuses a secret-like path (one re-plan round, then the scope halt). A gate change that only
// refuses more (ADR-0645): the sweep below proves it.
// #155.3: the engine's strsOf(base_red) / strsOf(check_notes) guard on the format_files result is live (no other
// check catches a malformed list before the gate log reads it); these tests pin it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { ARGS, HERE, SOURCE, happy, run, runOne, call, inputsOf, spawnSync } from "./harness.mjs";

// ---------------------------------------------------------------- the rule

const NAMES = ["normPath", "HOOK_PATH_RE", "FENCED_FILES", "SCOPE_PATH_CHARS_BAD_RE", "fencePathProblem", "SECRET_SOURCE_EXT", "secretLikePath"];
function defText(n) {
  const fm = new RegExp("\\nfunction " + n + "\\([\\s\\S]*?\\n\\}\\n").exec(SOURCE);
  if (fm) return fm[0];
  const cm = new RegExp("\\nconst " + n + " = [\\s\\S]*?;\\n").exec(SOURCE);
  assert.ok(cm, "definition of " + n);
  return cm[0];
}
const defs = (over) => Function(NAMES.map((n) => (over && over[n]) || defText(n)).join("") + "\nreturn {" + NAMES.join(", ") + "};")();
// the fence as shipped in 8.10.9 (860cec0), verbatim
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
  return null;
}
`;
const NEW = defs();
const OLD = defs({ fencePathProblem: OLD_FENCE });
const DOT = "has a . or .. segment";
// a `.` or `..` segment of the path the fence reads (trimmed, leading `./` and trailing `/` stripped)
const hasDot = (p) => NEW.normPath(p).split(/[\/\\]/).some((x) => x === "." || x === "..");

// the four paths of the #156 review: they pass the 8.10.9 fence and stop now
const BYPASS = ["secret.json/.", "secret.json/./", "secret.json/..", "credentials.json/."];
// ordinary paths that still pass
const PASS = ["./src/x.rs", "src/x.rs", "tests/test_a.py", "././lib/secrets.py", "src/.hidden/x.py", "a/.../b.py", "a/..b/c.py", "a/b../c.py", "src/x.rs/", " src/x.rs "];

for (const p of BYPASS)
  test("8.10.16 (#156): " + JSON.stringify(p) + " passed the 8.10.9 fence and stops now", () => {
    assert.equal(OLD.fencePathProblem(p), null, "8.10.9 passes it");
    assert.equal(NEW.fencePathProblem(p), DOT);
  });
for (const p of PASS)
  test("8.10.16 (#156): " + JSON.stringify(p) + " still passes", () => {
    assert.equal(NEW.fencePathProblem(p), null);
  });
test("8.10.16 (#156): a dot segment anywhere stops: middle, leading after a dir, backslash-split", () => {
  for (const p of ["a/./b.py", "a/../b.py", "../b.py", "src/../.pre-commit-config.yaml", "x/../.fleet-test-db.json", "a\\..\\b.py", "a/.\\b.py"]) assert.equal(NEW.fencePathProblem(p), DOT, p);
});

test("8.10.16 (#156, ADR-0645): a sweep of 8.10.9 against 8.10.16 changes verdicts only from pass to refuse, and only on dot segments", () => {
  const dirs = ["", "src/", "./", "././", "a//", "x/y\\z/", "secret/", "Secrets/", ".github/", ".fleet/", "a/./", "a/../", "../", ".\\", "..\\", "%2e/", "%2E%2E/", "．/", "./a/./"];
  const stems = ["secret", "Secret", "SECRETS", "client_secret", "credentials", "aws_credentials", "id_rsa", ".env", "kubeconfig", "foo", "test_a", ".pre-commit-config", "rulesets", ".", ".."];
  const exts = ["", ".rs", ".RS", ".py", ".json", ".JSON", ".yaml", ".toml", ".pem", ".md"];
  const tails = ["", "/", "//", "/.", "/./", "/.//", "/..", "/../", "/. ", " /.", "/.\\", "\\.", "\\..", "/%2e", "/%2E%2e", "/．", "/.x", "/..x", "/...", "/x/.", "/x/..", "/./x.rs", "/../x.rs"];
  const corpus = new Set(BYPASS.concat(PASS));
  for (const pre of ["", " "]) for (const d of dirs) for (const s of stems) for (const e of exts) for (const t of tails) corpus.add(pre + d + s + e + t);
  const refused = [];
  for (const p of corpus) {
    const o = OLD.fencePathProblem(p);
    const w = NEW.fencePathProblem(p);
    assert.ok(!(o !== null && w === null), "refuse to pass is a blocker: " + JSON.stringify(p));
    // a path refused before keeps its reason (the dot check runs after every other check)
    if (o !== null) assert.equal(w, o, "reason kept: " + JSON.stringify(p));
    if (o === null && w !== null) {
      assert.equal(w, DOT, JSON.stringify(p));
      assert.ok(hasDot(p), "newly refused has a . or .. segment: " + JSON.stringify(p));
      refused.push(p);
    }
    // every path with a dot segment is refused now
    if (hasDot(p)) assert.notEqual(w, null, JSON.stringify(p));
  }
  for (const p of BYPASS) assert.ok(refused.includes(p), p);
  assert.ok(corpus.size > 100000, "corpus size " + corpus.size);
  console.log("ADR-0645 sweep: " + corpus.size + " paths, " + refused.length + " pass->refuse, 0 refuse->pass, 0 reasons changed");
  if (process.env.SWEEP_DUMP) console.log(refused.map((p) => JSON.stringify(p)).join("\n"));
});

// false stops: git never reports a dot segment, so no tracked path of this repo changes its verdict
test("8.10.16 (#156): no tracked path of this repo changes its verdict", () => {
  const r = spawnSync("git", ["ls-files", "-z"], { cwd: join(HERE, "..", "..", ".."), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const files = r.stdout.split("\0").filter(Boolean);
  assert.ok(files.length > 300, String(files.length));
  for (const f of files) assert.equal(NEW.fencePathProblem(f), OLD.fencePathProblem(f), f);
});

// ---------------------------------------------------------------- the plan-time check

const withFiles = (o, files) => Object.assign({}, o, { allowed_additions: { files, symbols: [], deps: [], settings: [] } });
const planner = (s) => s["role:scope-and-plan"];

test("8.10.16 (#156): a dot-segment path in the plan scope is a re-plan finding; a round that drops it goes on", async () => {
  const s = happy();
  const clean = planner(s);
  s["role:scope-and-plan"] = withFiles(clean, ["secret.json/."]);
  s["role:scope-and-plan:audit-fix"] = clean;
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(out.labels.indexOf("role:scope-and-plan:audit-fix") > 0);
  const b = inputsOf(call(out, "role:scope-and-plan:audit-fix").prompt);
  const src = b.brief.sources.find((x) => x.kind === "text" && /secret\.json\/\./.test(x.body));
  assert.ok(src, "the planner gets the finding");
  assert.match(src.body, /path "secret\.json\/\.": has a \. or \.\. segment; the scope gate refuses it: drop it or name the path with no \. or \.\. segment/);
  assert.ok(out.result.gate_log.includes("dot segment in the plan scope: re-plan round 1 of 2 with the findings"), out.result.gate_log.join("\n"));
});

test("8.10.16 (#156): a secret-like path next to a dot-segment path keeps the secret-like label", async () => {
  const s = happy();
  const clean = planner(s);
  s["role:scope-and-plan"] = withFiles(clean, ["secret.json/.", "config/credentials.json"]);
  s["role:scope-and-plan:audit-fix"] = clean;
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(out.result.gate_log.includes("secret-like path in the plan scope: re-plan round 1 of 2 with the findings"), out.result.gate_log.join("\n"));
});

test("8.10.16 (#156): a dot-segment path again after the one round stops with the scope safety halt", async () => {
  for (const [shape, p] of [["allowed_additions", "credentials.json/."], ["test_files", "tests/../test_x.py"]]) {
    const s = happy();
    const clean = planner(s);
    const bad = shape === "test_files" ? Object.assign({}, clean, { criteria: clean.criteria.map((c, i) => (i ? c : Object.assign({}, c, { test_files: [p] }))) }) : withFiles(clean, [p]);
    s["role:scope-and-plan"] = bad;
    s["role:scope-and-plan:audit-fix"] = bad;
    const out = await runOne(s, ARGS);
    assert.equal(out.result.status, "needs_human", shape + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "scope", shape);
    assert.equal(out.result.stop_class, "safety", shape);
    assert.ok(out.result.reason.startsWith("scope check failed: path " + JSON.stringify(p) + ": " + DOT), shape + ": " + out.result.reason);
    assert.ok(!out.labels.includes("role:plan-audit"), shape);
  }
});

// ---------------------------------------------------------------- #155.3: the format_files list guard

const DEFAULT_CAPS = { pr_ready: true, ci_watch: true, ci_watch_minutes: 60, stats: true, merge: "never", update_branch: "never", ci_trigger: false, review_post: "none" };
const policy = (p) => ({ status: "ok", reason: "read", profile: "personal", file: "/h/.config/fleet/policy.json", policy_sha256: "f".repeat(64), caps: Object.assign({}, DEFAULT_CAPS), matched: "profile personal", error: null, args: inputsOf(p).args });
const fmtOut = (over) => (prompt) => Object.assign({
  status: "ok", reason: "ran", note: "ran pre-commit run --files in a scratch checkout of HEAD", ran: true, runs: 1, stable: true, files: inputsOf(prompt).select.paths || [],
  changed: [], refused: [], purged: 0, purged_paths: [], hook_failed: false, hook_failures: [], hook_head: "", hook_sha256: "", hook_timeout: [], fix_timeout: false, unknown_hooks: [], checked_hooks: [], default_hooks: [],
}, over);

test("8.10.16 (#155.3): a base_red or check_notes that is not a list of strings stops at the format_files result check", async () => {
  for (const over of [{ base_red: "cargo-fmt" }, { base_red: [1] }, { base_red: null }, { check_notes: "x" }, { check_notes: [1] }]) {
    const out = await run(happy({ script: { "infra:policy": policy, "infra:format-tests:r1": fmtOut(over) } }), ARGS);
    assert.equal(out.result.status, "failed", JSON.stringify(over) + ": " + out.result.reason);
    assert.match(out.result.reason, /^infra:format-tests:r1 returned no hook_failed\/.*\/base_red\/check_notes$/, JSON.stringify(over));
    assert.ok(!out.labels.includes("role:fleet-test-judge:r1"), JSON.stringify(over));
  }
});
