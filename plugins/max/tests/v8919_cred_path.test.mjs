// 8.9.19 (yaadgaar #141): plan run wf_bc83484a-142 (yadgarhq/iam, 926 s, 967k tokens) stopped on
// `src/service/tests/credentials.rs`, a tracked Rust test module. A source file with "credentials" in
// its name now passes (as a "secret" one has since 8.3.1). A secret-like path in the plan is a re-plan
// finding once; the next sighting stops with the same safety halt as before (gate scope).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ARGS, HERE, PC, SOURCE, happy, run, runOne, call, inputsOf, sha256, canon, PB } from "./harness.mjs";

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
// the rule as shipped in 8.9.18 (ae89fe6), verbatim
const OLD_SECRET = `
function secretLikePath(q) {
  const segs = q.split(/[\\/\\\\]/).map((x) => x.toLowerCase());
  const base = segs[segs.length - 1];
  if (segs.slice(0, -1).some((x) => x === "secret" || x === "secrets")) return true;
  // the name after the last "/" (as before 8.3.1) and after the last "/" or backslash
  for (const b of [q.split("/").pop().toLowerCase(), base]) {
    if (b.indexOf(".env") === 0 || /\\.(pem|key|p12|pfx)$/.test(b) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(b)) return true;
    if (b.indexOf("credentials") >= 0 || b.indexOf("kubeconfig") === 0 || [".netrc", ".npmrc", ".pypirc"].indexOf(b) >= 0) return true;
  }
  return base.indexOf("secret") >= 0 && !SECRET_SOURCE_EXT.test(base);
}
`;
const NEW = defs();
const OLD = defs({ secretLikePath: OLD_SECRET });
const isSecret = (d, p) => d.fencePathProblem(p) === "secret-like path";

const PASS = ["src/service/tests/credentials.rs", "src/aws_credentials.py", "lib/Credentials.TS", "pkg/credentials_test.go", "credentials.rs"];
const STOP = [
  "credentials",
  "config/credentials",
  ...["json", "yaml", "yml", "toml", "ini", "txt", "csv", "xml"].map((e) => "config/credentials." + e),
  ".aws/credentials",
  "src/secret/credentials.rs",
  "src/secrets/db.rs",
  "src\\secrets\\db.rs",
  ".env",
  ".env.local",
  ...["pem", "key", "p12", "pfx"].map((e) => "certs/x." + e),
  ...["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].flatMap((k) => ["home/.ssh/" + k, "home/.ssh/" + k + ".pub"]),
  "kubeconfig",
  "home/.kube/kubeconfig.yaml",
  ".netrc",
  ".npmrc",
  ".pypirc",
  // no new bypass: the "/" name and the backslash name both count
  "credentials.json\\x.rs",
  "a\\credentials.rs",
  "credentials.rs\\",
  "foo/credentials.rs/",
  "foo/credentials.rs ",
  "src/credentials.rs.json",
  "src/credentials.rsx",
  "src/id_rsa_credentials.rs",
  "src/kubeconfig_credentials.rs",
  "src/.env_credentials.rs",
];

test("8.9.19 (#141): a source file with credentials in its name passes; every secret shape still stops", () => {
  for (const p of PASS) assert.equal(NEW.fencePathProblem(p), null, p);
  for (const p of STOP) assert.equal(NEW.fencePathProblem(p), "secret-like path", JSON.stringify(p));
  // the 8.9.18 rule refused them all (the incident path included)
  for (const p of PASS.concat(STOP)) assert.ok(isSecret(OLD, p), "old rule refuses " + JSON.stringify(p));
});

test("8.9.19 (#141, ADR-0645): a sweep accepts only source files with credentials in the name that the old rule refused", () => {
  const SRC_EXT = Function(defText("SECRET_SOURCE_EXT") + "return SECRET_SOURCE_EXT;")();
  const dirs = ["", "src/", "src/service/tests/", "./", "a\\", "x/y\\z/", "secret/", "Secrets/", ".aws/", "credentials/", ".github/"];
  const stems = ["credentials", "Credentials", "aws_credentials", "test_credentials", "credentials_test", "id_rsa_credentials", "kubeconfig_credentials", ".env_credentials", "secret_credentials", "client_secret", "secrets", "foo", "id_rsa", ".netrc"];
  const exts = ["", ".rs", ".RS", ".py", ".ts", ".go", ".json", ".yaml", ".yml", ".toml", ".ini", ".txt", ".csv", ".xml", ".pem", ".key", ".rs.json", ".json.rs", ".r", ".pub", ".sh", ".md"];
  const tails = ["", "/", "\\", " ", "\\x.rs", "/x.rs", "\\credentials.rs", "/."];
  let n = 0;
  const newlyPassed = [];
  for (const pre of ["", " "])
    for (const d of dirs)
      for (const s of stems)
        for (const e of exts)
          for (const t of tails) {
            const p = pre + d + s + e + t;
            n++;
            const o = isSecret(OLD, p);
            const w = isSecret(NEW, p);
            // 8.9.24 (#144, v8924_secret_path) also refuses a "secret" name with a backslash in it or a path
            // that does not end in a source extension as given; nothing else is newly refused. 8.10.16 (#156 N2):
            // "secret" in the name after the last "/" (of the path the fence reads), not anywhere in the path
            const l = p.toLowerCase();
            const nm = l.trim().replace(/\/+$/, "").split("/").pop();
            assert.ok(!(w && !o) || (nm.indexOf("secret") >= 0 && (l.indexOf("\\") >= 0 || !SRC_EXT.test(l))), "the new rule refuses only what the old one did: " + JSON.stringify(p));
            if (o && !w) newlyPassed.push(p);
          }
  for (const p of newlyPassed) {
    assert.ok(SRC_EXT.test(p.toLowerCase()), "newly passed ends in a source extension: " + JSON.stringify(p));
    assert.ok(p.toLowerCase().indexOf("credentials") >= 0, "newly passed holds credentials: " + JSON.stringify(p));
  }
  assert.ok(n > 30000, "corpus size " + n);
  assert.ok(newlyPassed.includes("src/service/tests/credentials.rs"));
  console.log("ADR-0645 sweep: " + n + " names, " + newlyPassed.length + " newly passed");
});

// ---------------------------------------------------------------- the planner prompt (2a)

test("8.9.19 (#141): the planner role lists the secret-like shapes and the exact source-extension list", () => {
  const role = readFileSync(join(HERE, "..", "roles", "scope-and-plan.md"), "utf8");
  const line = role.split("\n").find((l) => l.startsWith("- **Secret-like paths stop the plan.**"));
  assert.ok(line, "a secret-like paths rule in the planner role");
  const exts = /\\\.\(([^)]+)\)\$/.exec(defText("SECRET_SOURCE_EXT"))[1].split("|");
  const listed = /source extension \(([^)]+)\)/.exec(line)[1].split(", ").map((x) => x.replace(/`/g, "").replace(/^\./, ""));
  assert.deepEqual(listed, exts);
  for (const s of ["`secret/`", "`secrets/`", "`.env`", "`kubeconfig`", "`id_rsa`", "`id_dsa`", "`id_ecdsa`", "`id_ed25519`", "`.pem`", "`.key`", "`.p12`", "`.pfx`", "`.netrc`", "`.npmrc`", "`.pypirc`", "`secret`", "`credentials`", "one re-plan round"])
    assert.ok(line.includes(s), s);
});

// ---------------------------------------------------------------- the re-plan finding (2b)

const withFiles = (o, files) => Object.assign({}, o, { allowed_additions: { files, symbols: [], deps: [], settings: [] } });
const planner = (s) => s["role:scope-and-plan"];

test("8.9.19 (#141): the incident path reaches plan-audit with no re-plan round", async () => {
  const s = happy();
  s["role:scope-and-plan"] = withFiles(planner(s), ["src/service/tests/credentials.rs"]);
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  assert.ok(out.labels.includes("role:plan-audit"));
  assert.ok(!out.labels.some((l) => /audit-fix/.test(l)));
});

test("8.9.19 (#141): a secret path is a re-plan finding; a round that drops it goes on", async () => {
  const s = happy();
  const clean = planner(s);
  s["role:scope-and-plan"] = withFiles(clean, ["config/credentials.json"]);
  s["role:scope-and-plan:audit-fix"] = clean;
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "awaiting_confirmation", out.result.reason);
  const l = out.labels;
  assert.ok(l.indexOf("role:scope-and-plan:audit-fix") > 0);
  assert.equal(l.filter((x) => x === "role:plan-audit").length, 0, "no audit for the refused round");
  const b = inputsOf(call(out, "role:scope-and-plan:audit-fix").prompt);
  const src = b.brief.sources.find((x) => x.kind === "text" && /secret-like/.test(x.body));
  assert.ok(src, "the planner gets the finding");
  assert.match(src.body, /config\/credentials\.json/);
  assert.ok(out.logs.some((x) => /re-plan round 1 of 2/.test(x)));
});

test("8.9.19 (#141): a secret path again after the one round stops with the same safety halt", async () => {
  const s = happy();
  s["role:scope-and-plan"] = withFiles(planner(s), ["config/credentials.json"]);
  s["role:scope-and-plan:audit-fix"] = withFiles(planner(s), ["deploy/secrets/x.rs"]);
  s["role:scope-and-plan:audit-fix-2"] = planner(happy());
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "scope");
  assert.equal(out.result.stop_class, "safety");
  assert.ok(out.result.reason.startsWith('scope check failed: path "deploy/secrets/x.rs": secret-like path;'), out.result.reason);
  assert.ok(out.labels.includes("role:scope-and-plan:audit-fix"));
  assert.ok(!out.labels.includes("role:scope-and-plan:audit-fix-2"), "one round only");
  assert.ok(!out.labels.includes("role:plan-audit"));
});

test("8.9.19 (#141): after the round the secret halt is ahead of every re-plan return", async () => {
  const s = happy();
  s["role:scope-and-plan"] = withFiles(planner(s), ["config/credentials.json"]);
  // round 1: a secret path and planner-contract drift (an empty tldr)
  s["role:scope-and-plan:audit-fix"] = Object.assign(withFiles(planner(s), [".env"]), { tldr: "" });
  const out = await runOne(s, ARGS);
  assert.equal(out.result.stop_gate, "scope", out.result.reason);
  assert.ok(out.result.reason.startsWith('scope check failed: path ".env": secret-like path;'), out.result.reason);
  assert.ok(!out.labels.includes("role:scope-and-plan:audit-fix-2"));
});

test("8.9.19 (#141): a secret path first seen when the rounds are spent stops at once", async () => {
  const s = happy();
  const clean = planner(s);
  s["role:scope-and-plan"] = Object.assign({}, clean, { tldr: "" });
  s["role:scope-and-plan:audit-fix"] = Object.assign({}, clean, { plan_diff: [] });
  s["role:scope-and-plan:audit-fix-2"] = withFiles(clean, ["keys/deploy.key"]);
  const out = await runOne(s, ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "scope", out.result.reason);
  assert.equal(out.result.stop_class, "safety");
  assert.ok(out.result.reason.startsWith('scope check failed: path "keys/deploy.key": secret-like path;'), out.result.reason);
  assert.ok(out.labels.includes("role:scope-and-plan:audit-fix-2"));
  assert.ok(!out.labels.includes("role:scope-and-plan:audit-fix-3"));
});

// review of #135 (N1): normCriteria turns every test_files entry into a string (normPath(String(x))); the
// plan-time check sees the same strings. A non-string allowed_additions.files entry is checked as its string too.
test("8.9.19 review N1: a non-string test_files or allowed_additions.files entry is checked as the string the later steps use", async () => {
  for (const shape of ["test_files", "allowed_additions"]) {
    const s = happy();
    const p = planner(s);
    s["role:scope-and-plan"] =
      shape === "test_files"
        ? Object.assign({}, p, { criteria: p.criteria.map((c, i) => (i ? c : Object.assign({}, c, { test_files: [["config/credentials.json"]] }))) })
        : withFiles(p, [["config/credentials.json"]]);
    const out = await runOne(s, ARGS);
    assert.equal(out.result.status, "needs_human", shape + ": " + out.result.reason);
    assert.equal(out.result.stop_gate, "scope", shape);
    assert.ok(out.result.reason.startsWith('scope check failed: path "config/credentials.json": secret-like path;'), shape + ": " + out.result.reason);
    assert.ok(!out.labels.includes("role:plan-audit"), shape);
  }
});

test("8.9.19 (#141): the build-mode auto gate still refuses a secret path a plan ref carries", async () => {
  const s = happy();
  Object.assign(s, {
    "hasher:pre-intent:rerun": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge:rerun": { status: "ok", reason: "matches", verdict: "approve", deviations: [], coverage: { covered: true, missing: [] } },
    "hasher:fp-post:intent:rerun": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
  });
  const plan = await runOne(s, ARGS);
  assert.equal(plan.result.status, "awaiting_confirmation", plan.result.reason);
  // a ref sealed before 8.9.19, or a plan edited after the audit
  const ref = JSON.parse(s.__store[PC]);
  ref.plan_facts.allowed_additions = { files: ["config/credentials.json"], symbols: [], deps: [], settings: [] };
  delete ref.seal;
  ref.seal = sha256(canon(ref));
  s.__store[PC] = JSON.stringify(ref) + "\n";
  const tiny = Object.assign({}, plan.result.plan_ref, { ref_sha256: sha256(s.__store[PC]) });
  const out = await runOne(s, { mode: "build", plan_ref: tiny, date: ARGS.date, project: "o/r", confirm: "auto" });
  assert.equal(out.result.status, "needs_human", out.result.reason);
  assert.equal(out.result.failed_check, "scope");
  assert.match(out.result.reason, /path "config\/credentials\.json": secret-like path/);
});
