// 8.9.24 (yaadgaar #144): the 8.3.1 "secret" source-file exemption checked only the backslash name and the
// trimmed path, so `secret.json\x.rs`, `client_secret.json\a.py` and `foo/secrets.py/` passed the fence. The
// "secret" test now has the 8.9.19 "credentials" guard: no backslash in the name, and the path as given ends
// in a source extension. A gate change that only refuses more (ADR-0645): the sweep below proves it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SOURCE } from "./harness.mjs";

const NAMES = ["normPath", "HOOK_PATH_RE", "FENCED_FILES", "SCOPE_PATH_CHARS_BAD_RE", "fencePathProblem", "SECRET_SOURCE_EXT", "secretLikePath"];
function defText(n) {
  const fm = new RegExp("\\nfunction " + n + "\\([\\s\\S]*?\\n\\}\\n").exec(SOURCE);
  if (fm) return fm[0];
  const cm = new RegExp("\\nconst " + n + " = [\\s\\S]*?;\\n").exec(SOURCE);
  assert.ok(cm, "definition of " + n);
  return cm[0];
}
const defs = (over) => Function(NAMES.map((n) => (over && over[n]) || defText(n)).join("") + "\nreturn {" + NAMES.join(", ") + "};")();
// the rule as shipped in 8.9.23 (ab5a01b), verbatim
const OLD_SECRET = `
function secretLikePath(q, raw) {
  const segs = q.split(/[\\/\\\\]/).map((x) => x.toLowerCase());
  const base = segs[segs.length - 1];
  if (segs.slice(0, -1).some((x) => x === "secret" || x === "secrets")) return true;
  const sn = q.split("/").pop().toLowerCase();
  for (const b of [sn, base]) {
    if (b.indexOf(".env") === 0 || /\\.(pem|key|p12|pfx)$/.test(b) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(b)) return true;
    if (b.indexOf("kubeconfig") === 0 || [".netrc", ".npmrc", ".pypirc"].indexOf(b) >= 0) return true;
  }
  if (sn.indexOf("credentials") >= 0 && !(sn === base && SECRET_SOURCE_EXT.test(base) && SECRET_SOURCE_EXT.test(String(raw == null ? q : raw).toLowerCase()))) return true;
  return base.indexOf("secret") >= 0 && !SECRET_SOURCE_EXT.test(base);
}
`;
const NEW = defs();
const OLD = defs({ secretLikePath: OLD_SECRET });
const isSecret = (d, p) => d.fencePathProblem(p) === "secret-like path";

// the three bypasses of #144: they pass the 8.9.23 fence and stop now
const BYPASS = ["secret.json\\x.rs", "client_secret.json\\a.py", "foo/secrets.py/"];
// ordinary source files that still pass
const PASS = ["src/secret_manager.rs", "lib/secrets.py", "tests/test_client_secret.py", "src/service/tests/credentials.rs", "src/aws_credentials.py", "lib/Credentials.TS", "pkg/credentials_test.go", "credentials.rs"];
// real secret files that still stop, with the 8.9.19 credentials stop list
const STOP = [
  ".env", "secrets.json", "client_secret.json", "id_rsa",
  "credentials", "config/credentials",
  ...["json", "yaml", "yml", "toml", "ini", "txt", "csv", "xml"].map((e) => "config/credentials." + e),
  ".aws/credentials", "src/secret/credentials.rs", "src/secrets/db.rs", "src\\secrets\\db.rs", ".env.local",
  ...["pem", "key", "p12", "pfx"].map((e) => "certs/x." + e),
  ...["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].flatMap((k) => ["home/.ssh/" + k, "home/.ssh/" + k + ".pub"]),
  "kubeconfig", "home/.kube/kubeconfig.yaml", ".netrc", ".npmrc", ".pypirc",
  "credentials.json\\x.rs", "a\\credentials.rs", "credentials.rs\\", "foo/credentials.rs/", "foo/credentials.rs ", "src/credentials.rs.json", "src/credentials.rsx",
  "src/id_rsa_credentials.rs", "src/kubeconfig_credentials.rs", "src/.env_credentials.rs",
  // the same guard for "secret"
  "a\\secret.rs", "secret.rs\\", "foo/secret.rs ", "src/secret.rs.json", "src/secret.rsx",
];

for (const p of BYPASS)
  test("8.9.24 (#144): " + JSON.stringify(p) + " passed the 8.9.23 fence and stops now", () => {
    assert.equal(OLD.fencePathProblem(p), null, "8.9.23 passes it");
    assert.equal(NEW.fencePathProblem(p), "secret-like path");
  });
for (const p of PASS)
  test("8.9.24 (#144): the source file " + JSON.stringify(p) + " passes", () => {
    assert.equal(NEW.fencePathProblem(p), null);
  });
for (const p of STOP)
  test("8.9.24 (#144): " + JSON.stringify(p) + " stops", () => {
    assert.equal(NEW.fencePathProblem(p), "secret-like path");
  });

test("8.9.24 (#144, ADR-0645): a sweep of 8.9.23 against 8.9.24 changes verdicts only from pass to refuse", () => {
  const SRC_EXT = Function(defText("SECRET_SOURCE_EXT") + "return SECRET_SOURCE_EXT;")();
  const dirs = ["", "src/", "lib/", "tests/", "./", "a\\", "x/y\\z/", "secret/", "Secrets/", ".aws/", "credentials/", ".github/"];
  const stems = ["secret", "Secret", "secrets", "client_secret", "secret_manager", "test_client_secret", "my-secret-scanner", "credentials", "aws_credentials", "secret_credentials", "id_rsa", ".env", "foo"];
  const exts = ["", ".rs", ".RS", ".py", ".ts", ".go", ".json", ".yaml", ".toml", ".txt", ".pem", ".key", ".rs.json", ".json.rs", ".json.py", ".r", ".sh", ".md"];
  const tails = ["", "/", "\\", " ", "\\x.rs", "\\a.py", "/x.rs", "\\secret.rs", "/."];
  const corpus = new Set(BYPASS.concat(PASS, STOP));
  for (const pre of ["", " "]) for (const d of dirs) for (const s of stems) for (const e of exts) for (const t of tails) corpus.add(pre + d + s + e + t);
  const refused = [];
  for (const p of corpus) {
    const o = isSecret(OLD, p);
    const w = isSecret(NEW, p);
    assert.ok(!(o && !w), "refuse to pass is a blocker: " + JSON.stringify(p));
    if (!o && w) refused.push(p);
  }
  for (const p of refused) {
    const l = p.toLowerCase();
    assert.ok(/secret|credentials/.test(l), "newly refused holds secret or credentials: " + JSON.stringify(p));
    // the path holds a backslash or does not end in a source extension as given
    assert.ok(l.indexOf("\\") >= 0 || !SRC_EXT.test(l), "newly refused is a bypass shape: " + JSON.stringify(p));
  }
  for (const p of BYPASS) assert.ok(refused.includes(p), p);
  assert.ok(corpus.size > 50000, "corpus size " + corpus.size);
  console.log("ADR-0645 sweep: " + corpus.size + " paths, " + refused.length + " pass->refuse, 0 refuse->pass");
  if (process.env.SWEEP_DUMP) console.log(refused.map((p) => JSON.stringify(p)).join("\n"));
});
