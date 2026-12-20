// ccpmcwf 8.10.25 (yaadgaar #213, ADR-1763, Max 2026-12-19): an inline `sh|bash -c '<payload>'` local hook.
// - hasher.py resolves the hook only when its entry and args are byte-identical in the worktree and at HEAD (in a build
//   HEAD is the plan base, or fleet commits on it that the frozen .pre-commit-config.yaml could not change), the payload
//   parses under a fixed grammar, and every simple command in it (those in `$(...)` too) passes the existing token rules.
// - The table: `git describe`, `buf breaking|lint`; a buf pass freezes buf.yaml, buf.work.yaml, buf.lock and
//   buf.gen.yaml (MISSING when absent) and refuses a buf.yaml with plugins or policies; `.git#tag=<name or $var>` names
//   the repo's own git dir; a hook that runs `git describe` or reads `.git#tag=` hashes refs/tags/* into the git map.
// - The engine halts on an `unresolvable local hook` finding at hasher:pre-writers, before any test writer runs; the
//   freeze check stays as a backstop.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, SCRIPTS_SRC, sh, spawnSync, ARGS, happy, run, H, HASHES_FLAT, FP_TESTS } from "./harness.mjs";

const HASHER = join(SCRIPTS_SRC, "hasher.py");
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const SH_REAL = spawnSync("sh", ["-c", "command -v sh"], { encoding: "utf8" }).stdout.trim();
const HAVE_YAML = spawnSync(PY, ["-I", "-c", "import yaml"]).status === 0;

// a PATH that holds git and the stub tools only: the result never depends on the host's tools
const BIN = mkdtempSync(join(tmpdir(), "fleet-81025-bin-"));
symlinkSync(GIT, join(BIN, "git"));
for (const t of ["sh", "bash", "buf", "python", "cat", "ls", "head", "mytool"]) writeFileSync(join(BIN, t), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
const ENV = { PATH: BIN, HOME: BIN, GIT_CONFIG_NOSYSTEM: "1" };

// yadgarhq/proto .pre-commit-config.yaml:143-152 at main, byte for byte
const PROTO_ENTRY =
  "sh -c 'previous=$(git describe --tags --abbrev=0 2>/dev/null); if [ -z \"$previous\" ]; then echo \"No tag is reachable from HEAD, so there is no previous release to compare against. Fetch the tags (git fetch --tags) and run again.\"; exit 1; fi; exec buf breaking --against \".git#tag=$previous\"'";
const PROTO_CFG =
  "repos:\n  - repo: local\n    hooks:\n      - id: buf-breaking-previous\n        name: buf breaking (the previous tag)\n        language: golang\n        language_version: 1.25.10\n" +
  '        additional_dependencies: ["github.com/bufbuild/buf/cmd/buf@v1.72.0"]\n        types: [proto]\n        pass_filenames: false\n        entry: ' +
  PROTO_ENTRY +
  "\n";
const BUF_YAML = "version: v2\nmodules:\n  - path: .\nlint:\n  use:\n    - STANDARD\nbreaking:\n  use:\n    - FILE\n";

// a payload as a YAML-safe entry: JSON-quoted (YAML reads a JSON string as the same string)
const SHC = (payload, shell = "sh") => JSON.stringify(shell + " -c '" + payload + "'");
const CFG = (entry, args) =>
  "repos:\n  - repo: local\n    hooks:\n      - id: h\n        name: h\n        entry: " + entry + "\n" + (args ? "        args: " + JSON.stringify(args) + "\n" : "") + "        language: system\n        pass_filenames: false\n";

function repo() {
  const home = mkdtempSync(join(tmpdir(), "fleet-81025-"));
  const wt = join(home, "repo");
  const scratch = join(home, "scratch");
  mkdirSync(join(wt, "tools"), { recursive: true });
  mkdirSync(join(wt, "scripts"), { recursive: true });
  mkdirSync(join(wt, "proto"), { recursive: true });
  mkdirSync(scratch);
  sh(wt, "git", "init", "-q");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"], ["tag.gpgsign", "false"]]) sh(wt, "git", "config", k, v);
  writeFileSync(join(wt, "buf.yaml"), BUF_YAML);
  writeFileSync(join(wt, "proto", "a.proto"), 'syntax = "proto3";\n');
  writeFileSync(join(wt, "tools", "x.py"), "x = 1\n");
  writeFileSync(join(wt, "tools", "helper.txt"), "h\n");
  writeFileSync(join(wt, "scripts", "x.sh"), "echo\n");
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  sh(wt, "git", "tag", "v1.0.0");
  const hashNow = () => {
    const r = spawnSync(PY, ["-I", HASHER, wt, "[]", "", scratch], { encoding: "utf8", env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const relay = JSON.parse(r.stdout);
    const files = JSON.parse(readFileSync(relay.hashes.files.file, "utf8"));
    const git = JSON.parse(readFileSync(relay.hashes.git.file, "utf8"));
    return { files, git, bad: relay.hashes.suspicious, relay };
  };
  // the config committed at HEAD (the plan base), then hashed
  const commitCfg = (text) => {
    writeFileSync(join(wt, ".pre-commit-config.yaml"), text);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "cfg", "--allow-empty");
  };
  const hash = (entry, args) => {
    commitCfg(CFG(entry, args));
    return hashNow();
  };
  return { wt, hash, hashNow, commitCfg, done: () => rmSync(home, { recursive: true, force: true }) };
}

const SKIP = { skip: !HAVE_YAML && "PyYAML is not importable under python3 -I" };

test("8.10.25 #213: proto's exact buf-breaking-previous hook resolves; buf.yaml, buf.lock (MISSING) and refs/tags are frozen", SKIP, () => {
  const f = repo();
  try {
    f.commitCfg(PROTO_CFG);
    const o = f.hashNow();
    assert.deepEqual(o.bad, []);
    assert.ok(o.files["buf.yaml"] && o.files["buf.yaml"] !== "MISSING", "buf.yaml is frozen with its hash");
    for (const k of ["buf.lock", "buf.work.yaml", "buf.gen.yaml"]) assert.equal(o.files[k], "MISSING", k);
    const tags = Object.keys(o.git).filter((k) => k.startsWith("tagref:"));
    assert.deepEqual(tags, ["tagref:refs/tags/v1.0.0"]);
  } finally {
    f.done();
  }
});

test("8.10.25 #213: without a tag-reading hook refs/tags is not hashed (no new key for other repos)", SKIP, () => {
  const f = repo();
  try {
    const o = f.hash("mytool tools/x.py");
    assert.deepEqual(o.bad, []);
    assert.deepEqual(Object.keys(o.git).filter((k) => k.startsWith("tagref:")), []);
    // a plain `git describe` hook (no sh -c) reads tags too
    const d = f.hash("git describe --tags");
    assert.deepEqual(d.bad, []);
    assert.deepEqual(Object.keys(d.git).filter((k) => k.startsWith("tagref:")), ["tagref:refs/tags/v1.0.0"]);
  } finally {
    f.done();
  }
});

test("8.10.25 #213: a coder edit to buf.yaml is a hash change; so is a new buf.lock", SKIP, () => {
  const f = repo();
  try {
    f.commitCfg(PROTO_CFG);
    const a = f.hashNow();
    writeFileSync(join(f.wt, "buf.yaml"), BUF_YAML.replace("FILE", "WIRE"));
    const b = f.hashNow();
    assert.deepEqual(b.bad, []);
    assert.notEqual(a.files["buf.yaml"], b.files["buf.yaml"]);
    assert.notEqual(a.relay.hashes.files.sha256, b.relay.hashes.files.sha256);
    writeFileSync(join(f.wt, "buf.lock"), "version: v2\n");
    const c = f.hashNow();
    assert.notEqual(c.files["buf.lock"], "MISSING");
  } finally {
    f.done();
  }
});

test("8.10.25 #213: a new tag at HEAD, a moved tag or a deleted tag is a git map change", SKIP, () => {
  const f = repo();
  try {
    f.commitCfg(PROTO_CFG);
    const a = f.hashNow();
    sh(f.wt, "git", "tag", "v2.0.0");
    const b = f.hashNow();
    assert.ok("tagref:refs/tags/v2.0.0" in b.git);
    assert.notEqual(a.relay.hashes.git.sha256, b.relay.hashes.git.sha256);
    sh(f.wt, "git", "tag", "-f", "v1.0.0", "HEAD");
    const c = f.hashNow();
    assert.notEqual(b.git["tagref:refs/tags/v1.0.0"], c.git["tagref:refs/tags/v1.0.0"]);
    sh(f.wt, "git", "tag", "-d", "v2.0.0");
    assert.ok(!("tagref:refs/tags/v2.0.0" in f.hashNow().git));
  } finally {
    f.done();
  }
});

test("8.10.25 #213: an sh -c entry that differs from HEAD stops (an uncommitted edit, or a new hook)", SKIP, () => {
  const f = repo();
  try {
    f.commitCfg(PROTO_CFG);
    writeFileSync(join(f.wt, ".pre-commit-config.yaml"), PROTO_CFG.replace("--abbrev=0", "--abbrev=1"));
    const o = f.hashNow();
    assert.deepEqual(o.bad, ["unresolvable local hook buf-breaking-previous: inline payload: entry or args differ from HEAD"]);
    // args differ: refused (any args on an sh -c hook are refused anyway)
    f.commitCfg(CFG(SHC("git status")));
    writeFileSync(join(f.wt, ".pre-commit-config.yaml"), CFG(SHC("git status"), ["x"]));
    assert.ok(f.hashNow().bad.some((x) => /^unresolvable local hook h: inline payload: /.test(x)));
    // no config at HEAD
    sh(f.wt, "git", "rm", "-q", "--cached", ".pre-commit-config.yaml");
    sh(f.wt, "git", "commit", "-qm", "rm");
    writeFileSync(join(f.wt, ".pre-commit-config.yaml"), CFG(SHC("git status")));
    assert.deepEqual(f.hashNow().bad, ["unresolvable local hook h: inline payload: entry or args differ from HEAD"]);
  } finally {
    f.done();
  }
});

test("8.10.25 #213: `sh -c 'python tools/x.py'` resolves and freezes tools/x.py and its dir (the existing rule)", SKIP, () => {
  const f = repo();
  try {
    const o = f.hash(SHC("python tools/x.py"));
    assert.deepEqual(o.bad, []);
    assert.ok("tools/x.py" in o.files);
    assert.ok("tools/helper.txt" in o.files, "the dir tree of a referenced file is frozen");
    // bash too; a sequence of resolvable commands
    const b = f.hash(SHC("git status && python tools/x.py >/dev/null; echo done", "bash"));
    assert.deepEqual(b.bad, []);
    assert.ok("tools/x.py" in b.files);
    // a token the existing rules refuse is still refused inside the payload
    assert.deepEqual(f.hash(SHC("python tools/nosuch.py")).bad, ["unresolvable local hook h: tools/nosuch.py"]);
    assert.deepEqual(f.hash(SHC("mytool build")).bad, ["unresolvable local hook h: build"]);
  } finally {
    f.done();
  }
});

// each construct outside the grammar stops, and the finding names it
const REFUSED = [
  [". scripts/x.sh", "source"],
  ["source scripts/x.sh", "source"],
  ["eval git status", "eval"],
  ['cmd=$(git describe); "$cmd" status', "dynamic command word"],
  ["$(echo git) status", "dynamic command word"],
  ["git status > out.txt", "redirection"],
  ["git status >> /dev/null", "redirection"],
  ["git status 1>/dev/null", "redirection"],
  ["git status 2>&1", "redirection"],
  ["cat < tools/x.py", "redirection"],
  ["cat <<EOF", "redirection"],
  ["echo `git status`", "backtick"],
  ['echo "`git status`"', "backtick"],
  ["f() { git status; }; f", "parenthesis"],
  ["(git status)", "parenthesis"],
  ["for x in a; do echo; done", "loop"],
  ["while true; do echo; done", "loop"],
  ["until true; do echo; done", "loop"],
  ["case a in a) echo;; esac", "parenthesis"],
  ["{ git status; }", "brace group"],
  ["function f { echo; }", "function"],
  ["git status &", "background"],
  ["git log | head", "pipe"],
  ["ls *.py", "glob"],
  ["ls tools/x.p?", "glob"],
  ["ls ~/x", "tilde"],
  ["echo a{b,c}", "brace expansion"],
  ['x=$(git describe); python "$x"', "variable outside"],
  ['x=$(git status); git log', "command substitution other than git describe"],
  ['python "$x"', "unassigned variable x"],
  ["x=$(git describe); [ -z $x ]", "unquoted variable"],
  ['echo "$HOME"', "unassigned variable HOME"],
  ["echo $1", "special parameter"],
  ['echo "$@"', "special parameter"],
  ["echo ${x:-a}", "parameter expansion"],
  ["echo $((1+1))", "arithmetic"],
  ["echo $'a'", "special parameter"],
  ["echo a\\ b", "backslash"],
  ["cd tools; python x.py", "builtin cd"],
  ["export x=1", "builtin export"],
  ["set -e; git status", "builtin set"],
  ["PATH=/tmp", "variable name PATH"],
  ["x=1 git status", "assignment prefix"],
  ["if true; then x=1; fi", "assignment outside the top level"],
  ["x=a$(git status)", "assignment value"],
  ["git status $(git log)", "command substitution outside an assignment"],
  ["sh -c 'git status'", "inline payload after -c"],
  ["python -c 1", "inline payload after -c"],
  ["# comment", "comment"],
  ["! git status", "negation"],
  ["[[ -z a ]]", "[["],
  ["git status;;", "case"],
  ["if true; then echo; fi > /dev/null", "redirection on a compound command"],
  ["if true; then echo", "unterminated if"],
  ["echo 'a", "unclosed quote"],
  ["echo $(git status", "unclosed $("],
  ["exec", "exec without a command"],
  ["exec echo", "exec of a builtin"],
  ["git status; exit x", "exit"],
  ["[ -z a", "[ without ]"],
  ["buf breaking --against .git#branch=main", ".git#branch=main"],
  ['buf breaking --against ".git#tag=$previous"', "unassigned variable previous"],
  ['p=$(git describe); buf breaking --against ".git#tag=$p,subdir=x"', "variable outside"],
  ['p=$(git describe); echo "tools/$p"', "variable outside"],
  ['p=$(git describe); echo "$p"', "variable outside"],
  ["x=word", "assignment value"],
  ['p=$(git describe); p=$(git describe --tags)', "assigned twice"],
  ["[ -e x ]", "file test"],
  ["[ -d skipdir ]", "file test"],
  ['p=$(git describe); [ -f "$p" ]', "file test"],
  ["p=$(git describe --all)", "git describe flag"],
  ["p=$(git describe --contains --all)", "git describe flag"],
  ["p=$(git describe HEAD)", "git describe flag"],
  ["p=$(git describe; git describe)", "command substitution other than git describe"],
  ['p=$(git describe); [ "-$p" = x ]', "variable outside"],
];

test("8.10.25 #213: each construct outside the grammar stops, and the finding names it", SKIP, () => {
  const f = repo();
  try {
    for (const [payload, construct] of REFUSED) {
      const bad = f.hash(SHC(payload.replace(/'/g, "'\\''"))).bad;
      assert.ok(bad.length > 0 && bad.every((x) => x.startsWith("unresolvable local hook h: ")), payload + " -> " + JSON.stringify(bad));
      assert.ok(bad.some((x) => x.includes(construct)), payload + ": no finding names " + JSON.stringify(construct) + ": " + JSON.stringify(bad));
    }
  } finally {
    f.done();
  }
});

test("8.10.25 #213: `sh -c '. scripts/x.sh'` stops; so do a flagged shell, extra tokens, args and a shell path", SKIP, () => {
  const f = repo();
  try {
    assert.deepEqual(f.hash(SHC(". scripts/x.sh")).bad, ["unresolvable local hook h: inline payload: source"]);
    for (const [entry, args] of [
      [JSON.stringify("bash -ec 'git status'"), null],
      [JSON.stringify("sh -c 'git status' extra"), null],
      [SHC("git status"), ["--x"]],
      [JSON.stringify("/bin/sh -c 'git status'"), null],
      [JSON.stringify("zsh -c 'git status'"), null],
    ]) {
      const bad = f.hash(entry, args).bad;
      assert.ok(bad.length && bad.every((x) => x.startsWith("unresolvable local hook h: ")), entry + " " + JSON.stringify(bad));
    }
    // a repo file named sh is no shell
    writeFileSync(join(f.wt, "sh"), "#!/bin/sh\n", { mode: 0o755 });
    assert.ok(f.hash(SHC("git status")).bad.length > 0);
  } finally {
    f.done();
  }
});

test("8.10.25 #213: a buf pass refuses a buf.yaml with plugins or policies, or one that does not parse", SKIP, () => {
  const f = repo();
  try {
    for (const y of [BUF_YAML + "plugins:\n  - plugin: buf-plugin-x\n", BUF_YAML + "policies:\n  - policy: p.yaml\n", "version: v2\n  : [\n"]) {
      writeFileSync(join(f.wt, "buf.yaml"), y);
      sh(f.wt, "git", "add", "-A");
      sh(f.wt, "git", "commit", "-qm", "buf");
      const bad = f.hash("buf lint").bad;
      assert.ok(bad.some((x) => /^unresolvable local hook h: buf\.yaml /.test(x)), y + " " + JSON.stringify(bad));
    }
    writeFileSync(join(f.wt, "buf.yaml"), BUF_YAML);
    writeFileSync(join(f.wt, "buf.work.yaml"), "version: v1\ndirectories:\n  - proto\n");
    assert.deepEqual(f.hash("buf lint").bad, []);
    // buf's other subcommands are not in the table
    assert.deepEqual(f.hash("buf generate").bad, ["unresolvable local hook h: generate"]);
  } finally {
    f.done();
  }
});

test("8.10.25 #213: the grammar accepts the forms the ruling allows", SKIP, () => {
  const f = repo();
  try {
    for (const p of [
      "git status; git log -1 && git diff || echo no",
      'v=$(git describe --tags 2>/dev/null); if [ -n "$v" ]; then echo "found"; elif [ -z "$v" ]; then exit 2; else exit 0; fi',
      'v="$(git describe --tags)"; test "$v" = "v1.0.0" && echo ok',
      'x=$(git describe --tags --abbrev=0 --match="v*" --exclude=rc --exact-match); [ "${x}" != "v0" ] && buf breaking --against ".git#tag=${x}"',
      "buf lint >/dev/null 2>/dev/null",
      "exec buf breaking --against .git#tag=v1.0.0",
      'echo "a | b ; c && $(not run) `x`" 2>/dev/null'.replace("$(not run) `x`", "(no sub)"),
      "true; false || exit 0",
    ]) {
      const o = f.hash(SHC(p.replace(/'/g, "'\\''")));
      assert.deepEqual(o.bad, [], p);
    }
  } finally {
    f.done();
  }
});

// the fuzz: the payload parser never accepts a payload with a refused construct in an active position, and never
// raises anything but its own refusal on random text
const grammar = () => {
  const src = readFileSync(HASHER, "utf8");
  const m = /\n# SH_GRAMMAR_BEGIN\n([\s\S]*?)\n# SH_GRAMMAR_END\n/.exec(src);
  assert.ok(m, "hasher.py has the SH_GRAMMAR block");
  return m[1];
};

test("8.10.25 #213: fuzz: a refused construct spliced into an active position is always refused; random text never crashes the parser", () => {
  const driver = join(HERE, "fixtures", "sh_grammar_fuzz_81025.py");
  const r = spawnSync(PY, ["-I", driver], { encoding: "utf8", input: grammar(), timeout: 240000 });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.equal(o.nfails, 0, JSON.stringify(o.fails));
  assert.equal(o.ncrashes, 0, JSON.stringify(o.crashes));
});

// the engine: an unresolvable local hook halts at hasher:pre-writers, before any writer runs
test("8.10.25 #213 (A): an unresolvable local hook halts at hasher:pre-writers; no test writer runs", async () => {
  const sus = ["unresolvable local hook buf-breaking-previous: inline payload: entry or args differ from HEAD"];
  const out = await run(happy({ script: { "hasher:pre-writers:r1": { status: "ok", fingerprint: { head: FP_TESTS.head, tree: "T0" }, hashes: H(HASHES_FLAT, sus) } } }), ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "hash");
  assert.equal(out.result.stop_class, "safety");
  assert.match(out.result.reason, /before any test writer runs/);
  assert.match(out.result.reason, /unresolvable local hook buf-breaking-previous/);
  assert.ok(!out.labels.some((l) => /^w-|writer/.test(l) && !/^hasher/.test(l)), out.labels.join(", "));
  assert.ok(!out.labels.includes("hasher:freeze:f1"));
});

test("8.10.25 #213 (A): other suspicious findings at pre-writers do not halt there (the freeze judges them)", async () => {
  const sus = ["runner config in a skipped cache dir: .pytest_cache/pytest.ini"];
  const out = await run(
    happy({
      script: {
        "hasher:pre-writers:r1": { status: "ok", fingerprint: { head: FP_TESTS.head, tree: "T0" }, hashes: H(HASHES_FLAT, sus) },
        "hasher:freeze:f1": { status: "ok", fingerprint: FP_TESTS, hashes: H(HASHES_FLAT, sus) },
      },
    }),
    ARGS,
  );
  assert.equal(out.result.status, "needs_human");
  assert.ok(out.labels.includes("hasher:freeze:f1"), out.labels.join(", "));
  assert.match(out.result.reason, /at freeze/);
});

// security review of the 8.10.25 branch: three bypasses, each now refused (fail closed)
test("8.10.25 #213 review 1: `.git#` inside `--opt=value` goes through the .git# rule: only tag= passes, and it hashes refs/tags", SKIP, () => {
  const f = repo();
  try {
    const ok = f.hash("buf breaking --against=.git#tag=v1.0.0");
    assert.deepEqual(ok.bad, []);
    assert.deepEqual(Object.keys(ok.git).filter((k) => k.startsWith("tagref:")), ["tagref:refs/tags/v1.0.0"]);
    for (const [entry, tok] of [
      ["buf breaking --against=.git#branch=main", "--against=.git#branch=main"],
      ["buf breaking --against-input=.git#branch=main", "--against-input=.git#branch=main"],
      ["buf breaking --against .git#ref=main", ".git#ref=main"],
      ["mytool --x=.git#ref=main", "--x=.git#ref=main"],
      ["mytool --x=.git#tag=v1,subdir=x", "--x=.git#tag=v1,subdir=x"],
      ["mytool --x=foo.git#tag=v1", "--x=foo.git#tag=v1"],
    ]) {
      const bad = f.hash(entry).bad;
      assert.ok(bad.some((x) => x.includes(".git# selector") && x.includes(tok)), entry + " " + JSON.stringify(bad));
    }
    // the same inside an sh -c payload
    assert.ok(f.hash(SHC("buf breaking --against=.git#branch=main")).bad.some((x) => x.includes(".git# selector")));
    const t = f.hash(SHC("exec buf breaking --against=.git#tag=v1.0.0"));
    assert.deepEqual(t.bad, []);
    assert.ok("tagref:refs/tags/v1.0.0" in t.git);
  } finally {
    f.done();
  }
});

test("8.10.25 #213 review 2: a word that starts with `-` after exec (exec -a, exec -c, exec -l) refuses the payload", SKIP, () => {
  const f = repo();
  try {
    for (const p of ["exec -a name buf lint", "exec -c buf lint", "exec -l buf lint", 'exec "-a" x buf lint', "exec -- buf lint"]) {
      const bad = f.hash(SHC(p)).bad;
      assert.deepEqual(bad, ["unresolvable local hook h: inline payload: exec option"], p);
    }
  } finally {
    f.done();
  }
});

test("8.10.25 #213 review 3: buf flags are an allowlist; --config in every form and any other flag are refused", SKIP, () => {
  const f = repo();
  try {
    for (const entry of [
      "buf breaking --config='{\"version\":\"v2\",\"plugins\":[{\"plugin\":\"x\"}]}' --against .git#tag=v1.0.0",
      "buf lint --config=other.yaml",
      "buf lint --config other.yaml",
      "buf lint --config buf.yaml",
      "buf lint --path proto",
      "buf lint -v",
      "buf breaking --against",
      "buf breaking --against proto",
    ]) {
      const bad = f.hash(JSON.stringify(entry)).bad;
      assert.ok(bad.some((x) => x.includes("buf flag")), entry + " " + JSON.stringify(bad));
    }
    for (const entry of ["buf lint --error-format=json", "buf lint --exclude-imports", "buf breaking --against .git#tag=v1.0.0 --error-format text", "buf lint proto"]) {
      assert.deepEqual(f.hash(entry).bad, [], entry);
    }
    assert.ok(f.hash(SHC("buf lint --config=x.yaml")).bad.some((x) => x.includes("buf flag")));
  } finally {
    f.done();
  }
});

// second security review: the .git# selector only at buf's --against value; buf only as the command word
test("8.10.25 #213 review 4: `.git#tag=` passes only as the value of buf's --against; anywhere else, or when a worktree path has that name, it is refused", SKIP, () => {
  const f = repo();
  try {
    for (const entry of ["mytool .git#tag=v1.0.0", "mytool --x=.git#tag=v1.0.0", "buf lint .git#tag=v1.0.0", ".git#tag=v1.0.0", "git log .git#tag=v1.0.0"]) {
      const bad = f.hash(entry).bad;
      assert.ok(bad.some((x) => x.includes(".git#")), entry + " " + JSON.stringify(bad));
    }
    assert.ok(f.hash(SHC('p=$(git describe); mytool ".git#tag=$p"')).bad.length > 0);
    assert.ok(f.hash(SHC('p=$(git describe); buf lint ".git#tag=$p"')).bad.length > 0);
    // a repo path literally named like the selector is never read as one
    writeFileSync(join(f.wt, ".git#tag=v1.0.0"), "x\n");
    const bad = f.hash("buf breaking --against .git#tag=v1.0.0").bad;
    assert.ok(bad.some((x) => x.includes(".git#tag=v1.0.0")), JSON.stringify(bad));
  } finally {
    f.done();
  }
});

test("8.10.25 #213 review 5: buf behind a launcher or as any argument is refused (the flag allowlist and buf config checks need buf as the command word)", SKIP, () => {
  const f = repo();
  try {
    mkdirSync(join(f.wt, "node_modules", ".bin"), { recursive: true });
    writeFileSync(join(f.wt, "node_modules", ".bin", "buf"), "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(join(f.wt, "package.json"), '{"scripts":{"buf":"buf lint"},"devDependencies":{"buf":"1"}}');
    for (const t of ["npx", "uvx", "pnpm", "yarn", "env", "python", "pytest"]) writeFileSync(join(BIN, t), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    for (const entry of ["npx buf lint --config=x.yaml", "uvx buf lint", "pnpm exec buf lint", "yarn buf lint", "env buf lint", "npx @bufbuild/buf lint"]) {
      const bad = f.hash(entry).bad;
      assert.ok(bad.some((x) => x.includes("buf")), entry + " " + JSON.stringify(bad));
    }
  } finally {
    f.done();
  }
});

// third security review: a repo file named like the bare command word (`buf`) must not switch the PATH tool's checks off
test("8.10.25 #213 review 6: a bare command word that is both a repo file and a PATH binary is refused (buf, git, mytool)", SKIP, () => {
  const f = repo();
  try {
    assert.deepEqual(f.hash("buf lint").bad, []);
    for (const name of ["buf", "git", "mytool"]) writeFileSync(join(f.wt, name), "#!/bin/sh\n", { mode: 0o755 });
    for (const entry of ["buf lint --config=x.yaml", "buf lint", "git describe", "mytool tools"]) {
      const bad = f.hash(entry).bad;
      assert.ok(bad.some((x) => x.includes("command word")), entry + " " + JSON.stringify(bad));
    }
    assert.ok(f.hash(SHC("buf lint")).bad.some((x) => x.includes("command word")));
    // a repo script named with a path stays the existing rule (frozen); 8.10.38 (#223 item 12): a script that no
    // direct interpreter runs gets no argument, so this one runs bare
    const o = f.hash("./mytool");
    assert.deepEqual(o.bad, []);
    assert.ok("mytool" in o.files);
  } finally {
    f.done();
  }
});

// fourth security review (FIX-FIRST): a variable is expanded at run time; only quoted variables in two places pass
test("8.10.25 #213 review 7: the expansion bypasses, each with its planted file, are refused", SKIP, () => {
  const f = repo();
  try {
    for (const name of ["v1.0.0 --config=evil.yaml", "v1.0.0,subdir=nope", "evil.yaml"]) writeFileSync(join(f.wt, name), "version: v2\nplugins:\n  - plugin: x\n");
    mkdirSync(join(f.wt, "skipdir"));
    mkdirSync(join(f.wt, "ci"));
    writeFileSync(join(f.wt, "ci", "skip"), "");
    for (const p of [
      "x=$(git ls-files --others --exclude-standard); exec buf breaking --against .git#tag=$x",
      'x=$(git ls-files --others --exclude-standard); exec buf breaking --against ".git#tag=$x"',
      "x=$(git describe --tags); exec buf breaking --against .git#tag=$x",
      "x=ci/skip; if [ -e \"$x\" ]; then exit 0; fi; buf lint",
      "if [ -e ci/skip ]; then exit 0; fi; buf lint",
      "if [ -d skipdir ]; then exit 0; fi; buf lint",
      "x=$(git describe --all); exec buf breaking --against \".git#tag=$x\"",
      "x=$(git describe --contains --all); exec buf breaking --against \".git#tag=$x\"",
    ]) {
      const bad = f.hash(SHC(p.replace(/'/g, "'\\''"))).bad;
      assert.ok(bad.length > 0, p);
    }
    for (const entry of ["git describe --all", "git describe --contains --all", "git describe --dirty", "git describe HEAD"]) {
      const bad = f.hash(entry).bad;
      assert.ok(bad.some((x) => x.includes("git describe flag")), entry + " " + JSON.stringify(bad));
    }
  } finally {
    f.done();
  }
});

test("8.10.25 #213 review 7: a tag name outside [A-Za-z0-9._/-] stops a tag-reading hook (the describe output is a buf selector)", SKIP, () => {
  const f = repo();
  try {
    f.commitCfg(PROTO_CFG);
    assert.deepEqual(f.hashNow().bad, []);
    sh(f.wt, "git", "tag", "v1,subdir=nope");
    const bad = f.hashNow().bad;
    assert.ok(bad.some((x) => x.includes("tag name outside") && x.includes("v1,subdir=nope")), JSON.stringify(bad));
  } finally {
    f.done();
  }
});

test("8.10.25 #213 review 7: expansion fuzz: every accepted payload, run under real sh with recording stubs, gives buf the argv the hasher modelled", SKIP, () => {
  const driver = join(HERE, "fixtures", "sh_expand_fuzz_81025.py");
  const home = mkdtempSync(join(tmpdir(), "fleet-81025-xf-"));
  try {
    const r = spawnSync(PY, ["-I", driver, HASHER, GIT, BIN, home, SH_REAL], { encoding: "utf8", input: grammar(), timeout: 900000, env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    assert.ok(o.accepted >= 100, JSON.stringify(o));
    assert.deepEqual(o.mismatches, [], JSON.stringify(o));
    assert.deepEqual(o.hasher_refused, [], JSON.stringify(o));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// fifth security review: git describe prints an annotated tag's internal `tag` header, not its ref name
test("8.10.25 #213 review 8: an annotated tag whose internal name differs from its ref name (or is outside the charset, nested too) stops; a normal annotated tag resolves", SKIP, () => {
  const f = repo();
  try {
    f.commitCfg(PROTO_CFG);
    sh(f.wt, "git", "tag", "-a", "v3.0.0", "-m", "normal");
    assert.deepEqual(f.hashNow().bad, [], "a normal annotated tag resolves");
    const head = spawnSync(GIT, ["-C", f.wt, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
    const mktag = (object, type, name) =>
      spawnSync(GIT, ["-C", f.wt, "mktag"], { encoding: "utf8", input: "object " + object + "\ntype " + type + "\ntag " + name + "\ntagger t <t@example.com> 0 +0000\n\nm\n" }).stdout.trim();
    // the header says v1,subdir=nope; the ref is refs/tags/v4.0.0
    const evil = mktag(head, "commit", "v1,subdir=nope");
    assert.match(evil, /^[0-9a-f]{40}/);
    sh(f.wt, "git", "update-ref", "refs/tags/v4.0.0", evil);
    let bad = f.hashNow().bad;
    assert.ok(bad.some((x) => x.includes("v4.0.0") && x.includes("v1,subdir=nope")), JSON.stringify(bad));
    sh(f.wt, "git", "update-ref", "-d", "refs/tags/v4.0.0");
    // a header in the charset but another name
    sh(f.wt, "git", "update-ref", "refs/tags/v4.0.0", mktag(head, "commit", "v9.9.9"));
    bad = f.hashNow().bad;
    assert.ok(bad.some((x) => x.includes("v4.0.0") && x.includes("v9.9.9")), JSON.stringify(bad));
    sh(f.wt, "git", "update-ref", "-d", "refs/tags/v4.0.0");
    // nested: the outer header matches the ref, the inner one does not
    const inner = mktag(head, "commit", "v1,subdir=nope");
    sh(f.wt, "git", "update-ref", "refs/tags/v5.0.0", mktag(inner, "tag", "v5.0.0"));
    bad = f.hashNow().bad;
    assert.ok(bad.some((x) => x.includes("v5.0.0") && x.includes("v1,subdir=nope")), JSON.stringify(bad));
    sh(f.wt, "git", "update-ref", "-d", "refs/tags/v5.0.0");
    // sixth review: a repeated `tag` header (git reads the first) and an unknown header both stop
    const raw = (text) => spawnSync(GIT, ["-C", f.wt, "hash-object", "-t", "tag", "-w", "--literally", "--stdin"], { encoding: "utf8", input: text }).stdout.trim();
    for (const [ref, text] of [
      ["v6.0.0", "object " + head + "\ntype commit\ntag v1,subdir=nope\ntag v6.0.0\ntagger t <t@example.com> 0 +0000\n\nm\n"],
      ["v6.0.1", "object " + head + "\ntype commit\ntag v6.0.1\ntag v6.0.1\ntagger t <t@example.com> 0 +0000\n\nm\n"],
      ["v6.0.2", "object " + head + "\ntype commit\ntag v6.0.2\ntagger t <t@example.com> 0 +0000\nx y\n\nm\n"],
      ["v6.0.3", "object " + head + "\ntype commit\ntag v6.0.3\n\nm\n"],
    ]) {
      const o = raw(text);
      assert.match(o, /^[0-9a-f]{40}/, text);
      sh(f.wt, "git", "update-ref", "refs/tags/" + ref, o);
      bad = f.hashNow().bad;
      assert.ok(bad.some((x) => x.includes("annotated tag " + ref)), ref + " " + JSON.stringify(bad));
      if (ref === "v6.0.2")
        assert.ok(bad.includes("unresolvable local hook *: annotated tag v6.0.2: header block is not object/type/tag/tagger (object, type, tag, tagger, x)"), JSON.stringify(bad));
      if (ref === "v6.0.3")
        assert.ok(bad.includes("unresolvable local hook *: annotated tag v6.0.3: header block is not object/type/tag/tagger (object, type, tag)"), JSON.stringify(bad));
      sh(f.wt, "git", "update-ref", "-d", "refs/tags/" + ref);
    }
    assert.deepEqual(f.hashNow().bad, []);
  } finally {
    f.done();
  }
});
