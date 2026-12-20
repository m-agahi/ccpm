// ccpmcwf 8.10.37 (yaadgaar #220, #229): two hasher gaps.
// - #220: a local hook that runs `git status` or `git diff` makes git run each submodule's core.fsmonitor, read from
//   the submodule's own git dir. The hasher freezes every submodule git dir it can reach: each gitlink's <path>/.git
//   (the gitdir: pointer, MISSING when absent), the git dir it names, every git dir under <common>/modules and under
//   the worktree's own modules dir, nested ones too: config, config.worktree, include targets, hooks, info/exclude
//   and info/attributes. .gitmodules is frozen too.
// - #229: a launcher's tool word (npx, bunx, pnpx, uvx, pnpm/yarn dlx, npm/pnpm/yarn exec) may carry `@<version>`
//   only when that exact version is declared in package.json or package-lock.json; an `@npm:` alias and any other
//   suffix stop the freeze. Every launcher word outside data is a launcher position (after a non-wrapper word or a
//   repo script too).
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, sh, spawnSync } from "./harness.mjs";

const HASHER = join(SCRIPTS_SRC, "hasher.py");
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const HAVE_YAML = spawnSync(PY, ["-I", "-c", "import yaml"]).status === 0;
const SKIP = { skip: !HAVE_YAML && "PyYAML is not importable under python3 -I" };

const BIN = mkdtempSync(join(tmpdir(), "fleet-81037-bin-"));
symlinkSync(GIT, join(BIN, "git"));
for (const t of ["npx", "bunx", "pnpx", "uvx", "pnpm", "yarn", "npm", "eslint", "mytool", "timeout", "env", "sh", "undeclared", "x.tgz"])
  writeFileSync(join(BIN, t), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
const ENV = { PATH: BIN, HOME: BIN, GIT_CONFIG_NOSYSTEM: "1" };
const ID = ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always"];
const git = (cwd, ...a) => sh(cwd, "git", ...ID, ...a);

const CFG = (entry) =>
  "repos:\n  - repo: local\n    hooks:\n      - id: h\n        name: h\n        entry: " + JSON.stringify(entry) + "\n        language: system\n        pass_filenames: false\n";

function run(wt, scratch) {
  const r = spawnSync(PY, ["-I", HASHER, wt, "[]", "", scratch], { encoding: "utf8", env: ENV });
  assert.equal(r.status, 0, r.stderr);
  const relay = JSON.parse(r.stdout);
  return {
    git: JSON.parse(readFileSync(relay.hashes.git.file, "utf8")),
    files: JSON.parse(readFileSync(relay.hashes.files.file, "utf8")),
    bad: relay.hashes.suspicious,
  };
}

// ---------------------------------------------------------------- #229

function npmRepo() {
  const home = mkdtempSync(join(tmpdir(), "fleet-81037-"));
  const wt = join(home, "repo");
  const scratch = join(home, "scratch");
  mkdirSync(join(wt, "scripts"), { recursive: true });
  mkdirSync(scratch);
  git(home, "init", "-q", wt);
  writeFileSync(join(wt, "scripts", "x.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(wt, "package.json"), JSON.stringify({
    devDependencies: { eslint: "8.57.0", prettier: "^3.0.0", "@scope/t": "1.0.0", evil: "npm:evil@1.0.0", ruff: "0.5.0" },
  }));
  writeFileSync(join(wt, "package-lock.json"), JSON.stringify({
    lockfileVersion: 3, packages: { "": {}, "node_modules/prettier": { version: "3.2.5" }, "node_modules/eslint": { version: "8.57.0" } },
  }));
  git(wt, "add", "-A");
  git(wt, "commit", "-qm", "base");
  const hash = (entry) => {
    writeFileSync(join(wt, ".pre-commit-config.yaml"), CFG(entry));
    git(wt, "add", "-A");
    git(wt, "commit", "-qm", "cfg", "--allow-empty");
    return run(wt, scratch);
  };
  return { wt, hash, done: () => rmSync(home, { recursive: true, force: true }) };
}

const L = (l, why, w) => "launcher " + l + ": " + why + ": " + w;
const ALIAS = (l, w) => L(l, "npm: alias on the tool word", w);
const NOTDECL = (l, w) => L(l, "tool version is not the declared one", w);
const NOTEXACT = (l, w) => L(l, "tool version is not an exact version", w);
const NOTNAME = (l, w) => L(l, "tool word is not a package name", w);
const UVXVER = (w) => L("uvx", "version on a uvx tool word", w);
const LFLAG = (l, w) => L(l, "flag outside the allowlist", w);

const REFUSED = [
  ["npx eslint@npm:evil-pkg", ALIAS("npx", "eslint@npm:evil-pkg")],
  ["npx eslint@99.0.0", NOTDECL("npx", "eslint@99.0.0")],
  ["npx eslint@latest", NOTEXACT("npx", "eslint@latest")],
  ["npx eslint@8.57.0@1.0.0", NOTEXACT("npx", "eslint@8.57.0@1.0.0")],
  // a range in package.json is not a declared version; the lockfile says 3.2.5
  ["npx prettier@3.0.0", NOTDECL("npx", "prettier@3.0.0")],
  // the package.json value is itself an alias: never a declared version
  ["npx evil@1.0.0", NOTDECL("npx", "evil@1.0.0")],
  ["npx @scope/t@2.0.0", NOTDECL("npx", "@scope/t@2.0.0")],
  ["npx @scope/t@npm:evil", ALIAS("npx", "@scope/t@npm:evil")],
  ["npx github:evil/x", NOTNAME("npx", "github:evil/x")],
  ["npx eslint==8.57.0", NOTNAME("npx", "eslint==8.57.0")],
  ["bunx eslint@99.0.0", NOTDECL("bunx", "eslint@99.0.0")],
  ["bunx eslint@npm:evil", ALIAS("bunx", "eslint@npm:evil")],
  ["pnpx eslint@99.0.0", NOTDECL("pnpx", "eslint@99.0.0")],
  ["pnpx eslint@npm:evil", ALIAS("pnpx", "eslint@npm:evil")],
  ["pnpm dlx eslint@99.0.0", NOTDECL("pnpm", "eslint@99.0.0")],
  ["pnpm dlx eslint@npm:evil", ALIAS("pnpm", "eslint@npm:evil")],
  ["pnpm dlx --package=evil eslint", LFLAG("pnpm", "--package=evil")],
  ["pnpm exec eslint@npm:evil", ALIAS("pnpm", "eslint@npm:evil")],
  ["npm exec eslint@99.0.0", NOTDECL("npm", "eslint@99.0.0")],
  ["uvx ruff@0.5.0", UVXVER("ruff@0.5.0")],
  ["uvx ruff==0.5.0", NOTNAME("uvx", "ruff==0.5.0")],
  ["uvx ruff[x]", NOTNAME("uvx", "ruff[x]")],
  // a launcher after a wrapper, by its full path, after a non-wrapper word, after a repo script, after another tool
  ["timeout 5 npx eslint@npm:evil", ALIAS("npx", "eslint@npm:evil")],
  ["/usr/bin/npx eslint@99.0.0", NOTDECL("npx", "eslint@99.0.0")],
  ["mytool npx --package=evil eslint", LFLAG("npx", "--package=evil")],
  ["mytool npx eslint@npm:evil", ALIAS("npx", "eslint@npm:evil")],
  ["scripts/x.sh npx --package=evil eslint", LFLAG("npx", "--package=evil")],
  ["npx eslint npx --package=evil x", LFLAG("npx", "--package=evil")],
];

test("8.10.37 #229: a launcher tool word with an @ suffix other than the declared version stops the freeze", SKIP, () => {
  const f = npmRepo();
  try {
    const miss = [];
    for (const [entry, want] of REFUSED) {
      const bad = f.hash(entry).bad;
      if (!bad.includes("unresolvable local hook h: " + want)) miss.push(entry + " -> " + JSON.stringify(bad));
    }
    assert.deepEqual(miss, []);
  } finally {
    f.done();
  }
});

const NOTDECLTOOL = (l, w) => L(l, "tool is not declared", w);
const DLXPIN = (l, w) => L(l, "dlx fetches from the registry: the tool needs a declared exact version", w);
const ARCHIVE = (l, w) => L(l, "tool word is a file, archive, git or URL spec", w);

test("8.10.37 #229 review: a package launcher's tool must be declared, dlx needs a declared exact version, and file specs stop the freeze", SKIP, () => {
  const f = npmRepo();
  try {
    const pj = JSON.parse(readFileSync(join(f.wt, "package.json"), "utf8"));
    writeFileSync(join(f.wt, "package.json"), JSON.stringify({ ...pj, scripts: { dlx: "x" } }));
    const miss = [];
    for (const [e, want] of [
      ["timeout 5 npx undeclared", NOTDECLTOOL("npx", "undeclared")],
      ["bunx undeclared", NOTDECLTOOL("bunx", "undeclared")],
      ["mytool pnpx undeclared", NOTDECLTOOL("pnpx", "undeclared")],
      ["yarn dlx eslint", DLXPIN("yarn", "eslint")],
      ["yarn dlx undeclared", NOTDECLTOOL("yarn", "undeclared")],
      ["timeout 5 npx x.tgz", ARCHIVE("npx", "x.tgz")],
      ["npx x.tar.gz", ARCHIVE("npx", "x.tar.gz")],
      ["npx x.tar", ARCHIVE("npx", "x.tar")],
      // second security review: the whole word is checked, so a prerelease cannot carry an archive suffix
      ["npx eslint@1.0.0-x.tgz", ARCHIVE("npx", "eslint@1.0.0-x.tgz")],
      ["npx eslint@1.0.0-a/b", NOTEXACT("npx", "eslint@1.0.0-a/b")],
      ["npx eslint@01.0.0", NOTEXACT("npx", "eslint@01.0.0")],
      ["npx git+https", NOTNAME("npx", "git+https")],
      ["npx file:x", NOTNAME("npx", "file:x")],
      ["npx https://x/y.tgz", ARCHIVE("npx", "https://x/y.tgz")],
      ["npx github:a/b", NOTNAME("npx", "github:a/b")],
      ["npx ./x", NOTNAME("npx", "./x")],
      ["npx a/b", NOTNAME("npx", "a/b")],
    ]) {
      const bad = f.hash(e).bad;
      if (!bad.includes("unresolvable local hook h: " + want)) miss.push(e + " -> " + JSON.stringify(bad));
    }
    assert.deepEqual(miss, []);
    // a declared tool still passes after npx (local bin or declared dependency)
    assert.deepEqual(f.hash("timeout 5 npx eslint").bad, []);
  } finally {
    f.done();
  }
});

test("8.10.37 #229: yarn dlx with a version or alias stops the freeze, also when the repo has a script named dlx", SKIP, () => {
  const f = npmRepo();
  try {
    for (const e of ["yarn dlx eslint@99.0.0", "yarn dlx eslint@npm:evil", "yarn dlx eslint@8.57.0"])
      assert.ok(f.hash(e).bad.length > 0, e);
    // a script named dlx made `yarn dlx ...` a lenient npm script before 8.10.37
    const pj = JSON.parse(readFileSync(join(f.wt, "package.json"), "utf8"));
    writeFileSync(join(f.wt, "package.json"), JSON.stringify({ ...pj, scripts: { dlx: "x" } }));
    for (const [e, want] of [["yarn dlx eslint@99.0.0", NOTDECL("yarn", "eslint@99.0.0")], ["yarn dlx eslint@npm:evil", ALIAS("yarn", "eslint@npm:evil")],
      ["yarn dlx --package=evil eslint", LFLAG("yarn", "--package=evil")]])
      assert.ok(f.hash(e).bad.includes("unresolvable local hook h: " + want), e);
  } finally {
    f.done();
  }
});

test("8.10.37 #229: launchers other than npx and pnpm exec still never pass a tool word with @ (fail closed)", SKIP, () => {
  const f = npmRepo();
  try {
    for (const e of ["bunx eslint@8.57.0", "pnpx eslint@8.57.0", "pnpm dlx eslint@8.57.0", "yarn dlx eslint@8.57.0", "npm exec eslint@8.57.0", "yarn exec eslint@8.57.0", "uvx ruff@0.5.0"])
      assert.ok(f.hash(e).bad.length > 0, e);
  } finally {
    f.done();
  }
});

test("8.10.37 #229: the declared version passes, and the file that declares it is frozen", SKIP, () => {
  const f = npmRepo();
  try {
    for (const e of ["npx eslint", "npx eslint@8.57.0", "npx prettier@3.2.5", "npx eslint --fix"]) {
      const r = f.hash(e);
      assert.deepEqual(r.bad, [], e);
    }
    const r = f.hash("npx prettier@3.2.5");
    for (const k of ["package.json", "package-lock.json"]) assert.ok(r.files[k] && r.files[k] !== "MISSING", k);
    rmSync(join(f.wt, "package-lock.json"));
    // package.json alone declares eslint 8.57.0; the lockfile is frozen as MISSING
    const s = f.hash("npx eslint@8.57.0");
    assert.deepEqual(s.bad, []);
    assert.equal(s.files["package-lock.json"], "MISSING");
    // without the lockfile prettier@3.2.5 is no longer declared
    assert.ok(f.hash("npx prettier@3.2.5").bad.includes("unresolvable local hook h: " + NOTDECL("npx", "prettier@3.2.5")));
  } finally {
    f.done();
  }
});

test("8.10.37 #229: a lockfile v1 dependencies entry declares a version", SKIP, () => {
  const f = npmRepo();
  try {
    writeFileSync(join(f.wt, "package-lock.json"), JSON.stringify({ lockfileVersion: 1, dependencies: { prettier: { version: "3.2.5" } } }));
    assert.deepEqual(f.hash("npx prettier@3.2.5").bad, []);
  } finally {
    f.done();
  }
});

// ---------------------------------------------------------------- #220

function subRepo({ nested = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "fleet-81037s-"));
  const scratch = join(home, "scratch");
  mkdirSync(scratch);
  for (const n of ["n", "s", "sup"]) git(home, "init", "-q", join(home, n));
  git(join(home, "n"), "commit", "-q", "--allow-empty", "-m", "n");
  if (nested) {
    git(join(home, "s"), "submodule", "add", "-q", join(home, "n"), "nest");
    git(join(home, "s"), "commit", "-qm", "nest");
  } else {
    git(join(home, "s"), "commit", "-q", "--allow-empty", "-m", "s");
  }
  const wt = join(home, "sup");
  git(wt, "submodule", "add", "-q", join(home, "s"), "sub");
  git(wt, "commit", "-qm", "sub");
  if (nested) git(wt, "submodule", "update", "--init", "--recursive", "-q");
  return { home, wt, scratch, hash: (at = wt, sc = scratch) => run(at, sc), done: () => rmSync(home, { recursive: true, force: true }) };
}

function changes(f, mutate, at, sc) {
  const a = f.hash(at, sc).git;
  mutate();
  const b = f.hash(at, sc).git;
  return JSON.stringify(a) !== JSON.stringify(b);
}

test("8.10.37 #220: the exposure: git status and git diff run a submodule's core.fsmonitor", () => {
  const f = subRepo();
  try {
    const marker = join(f.home, "marker");
    const prog = join(f.home, "fsm.sh");
    writeFileSync(prog, "#!/bin/sh\necho ran >> " + marker + "\nexit 1\n", { mode: 0o755 });
    git(f.wt, "config", "-f", join(f.wt, ".git", "modules", "sub", "config"), "core.fsmonitor", prog);
    for (const cmd of ["status", "diff"]) {
      rmSync(marker, { force: true });
      spawnSync(GIT, [cmd], { cwd: f.wt, env: ENV });
      assert.ok(existsSync(marker), "git " + cmd + " ran the submodule fsmonitor");
    }
    // the hasher's own git calls never run it
    rmSync(marker, { force: true });
    f.hash();
    assert.ok(!existsSync(marker), "the hasher ran the submodule fsmonitor");
  } finally {
    f.done();
  }
});

test("8.10.37 #220: a submodule's config, hooks, info files and include targets are frozen", () => {
  const f = subRepo();
  try {
    const md = join(f.wt, ".git", "modules", "sub");
    // keys name a git dir below the common dir, not by its absolute path
    const g = f.hash().git;
    assert.ok("module:common:modules/sub/config" in g, JSON.stringify(Object.keys(g)));
    assert.ok(!Object.keys(g).some((k) => k.includes(f.home)), JSON.stringify(Object.keys(g)));
    assert.ok(changes(f, () => git(f.wt, "config", "-f", join(md, "config"), "core.fsmonitor", "/bin/true")), "config");
    assert.ok(changes(f, () => writeFileSync(join(md, "config.worktree"), "[core]\n\tfsmonitor = /bin/true\n")), "config.worktree");
    assert.ok(changes(f, () => writeFileSync(join(md, "hooks", "pre-x"), "x\n")), "hooks");
    mkdirSync(join(md, "info"), { recursive: true });
    assert.ok(changes(f, () => appendFileSync(join(md, "info", "exclude"), "x\n")), "info/exclude");
    assert.ok(changes(f, () => writeFileSync(join(md, "info", "attributes"), "* diff=x\n")), "info/attributes");
    // an include chain inside the git dir: every target is frozen
    git(f.wt, "config", "-f", join(md, "config"), "include.path", "inc1.cfg");
    writeFileSync(join(md, "inc1.cfg"), "[include]\n\tpath = inc2.cfg\n");
    writeFileSync(join(md, "inc2.cfg"), "[core]\n");
    assert.deepEqual(f.hash().bad, []);
    assert.ok(changes(f, () => writeFileSync(join(md, "inc1.cfg"), "[include]\n\tpath = inc2.cfg\n[core]\n")), "include target");
    assert.ok(changes(f, () => writeFileSync(join(md, "inc2.cfg"), "[core]\n\tfsmonitor = /bin/true\n")), "nested include target");
    assert.ok(changes(f, () => appendFileSync(join(f.wt, ".gitmodules"), "\tignore = all\n")), ".gitmodules");
  } finally {
    f.done();
  }
});

const SUBBAD = (why) => "unresolvable submodule git dir: " + why;

test("8.10.37 #220 review: a symlink in a submodule git dir stops the freeze", () => {
  for (const [what, make] of [
    ["config", (md, home) => { writeFileSync(join(home, "c"), readFileSync(join(md, "config"))); rmSync(join(md, "config")); symlinkSync(join(home, "c"), join(md, "config")); }],
    ["hooks", (md, home) => { rmSync(join(md, "hooks"), { recursive: true }); mkdirSync(join(home, "h")); symlinkSync(join(home, "h"), join(md, "hooks")); }],
    ["info", (md, home) => { rmSync(join(md, "info"), { recursive: true, force: true }); mkdirSync(join(home, "i")); writeFileSync(join(home, "i", "exclude"), "x\n"); symlinkSync(join(home, "i"), join(md, "info")); }],
    ["pointer target", (md, home) => { symlinkSync(md, join(home, "lnk")); writeFileSync(join(home, "sup", "sub", ".git"), "gitdir: " + join(home, "lnk") + "\n"); }],
    ["hook file", (md, home) => { writeFileSync(join(home, "hk"), "x\n"); symlinkSync(join(home, "hk"), join(md, "hooks", "pre-x")); }],
    ["include target", (md, home) => { writeFileSync(join(home, "inc"), "[core]\n"); symlinkSync(join(home, "inc"), join(md, "inc.cfg")); git(home, "config", "-f", join(md, "config"), "include.path", "inc.cfg"); }],
  ]) {
    const f = subRepo();
    try {
      make(join(f.wt, ".git", "modules", "sub"), f.home);
      const bad = f.hash().bad;
      // a symlinked include target is refused by the real-path check (second security review) or as a symlink
      assert.ok(bad.some((b) => b.startsWith(SUBBAD("symlink: ")) || (what === "include target" && b.startsWith(SUBBAD("include target outside")))), what + " " + JSON.stringify(bad));
    } finally {
      f.done();
    }
  }
});

test("8.10.37 #220 review: an include target outside the git dir, missing, or past the depth cap stops the freeze", () => {
  const f = subRepo();
  try {
    const md = join(f.wt, ".git", "modules", "sub");
    const cfg = readFileSync(join(md, "config"));
    const OUT = SUBBAD("include target outside the git dir or not a regular file: ");
    writeFileSync(join(f.wt, ".git", "modules", "out.cfg"), "[core]\n");
    git(f.wt, "config", "-f", join(md, "config"), "include.path", "../out.cfg");
    assert.ok(f.hash().bad.some((b) => b.startsWith(OUT)), "outside");
    writeFileSync(join(md, "config"), cfg);
    git(f.wt, "config", "-f", join(md, "config"), "includeIf.gitdir:/.path", "nosuch.cfg");
    assert.ok(f.hash().bad.some((b) => b.startsWith(OUT)), "missing");
    // second security review: a symlinked component before `..` (lexically inside, really outside) and any `..`
    writeFileSync(join(md, "config"), cfg);
    mkdirSync(join(f.home, "a", "b"), { recursive: true });
    writeFileSync(join(f.home, "a", "x.cfg"), "[core]\n");
    symlinkSync(join(f.home, "a", "b"), join(md, "lnk"));
    // the lexical path md/x.cfg exists too, so only a real-path check sees the other file
    writeFileSync(join(md, "x.cfg"), "[core]\n");
    git(f.wt, "config", "-f", join(md, "config"), "include.path", "lnk/../x.cfg");
    let bad = f.hash().bad;
    assert.ok(bad.some((b) => b.startsWith(OUT) || b.startsWith(SUBBAD("symlink: "))), "symlink then .. " + JSON.stringify(bad));
    writeFileSync(join(md, "config"), cfg);
    writeFileSync(join(md, "y.cfg"), "[core]\n");
    mkdirSync(join(md, "d"));
    git(f.wt, "config", "-f", join(md, "config"), "include.path", "d/../y.cfg");
    bad = f.hash().bad;
    assert.ok(bad.some((b) => b.startsWith(OUT)), "a .. component " + JSON.stringify(bad));
    writeFileSync(join(md, "config"), cfg);
    git(f.wt, "config", "-f", join(md, "config"), "include.path", "loop.cfg");
    writeFileSync(join(md, "loop.cfg"), "[include]\n\tpath = loop.cfg\n");
    // git itself refuses the chain past its own depth (the hasher's git add exits non-zero), or the hasher's cap stops it
    const r = spawnSync(PY, ["-I", HASHER, f.wt, "[]", "", f.scratch], { encoding: "utf8", env: ENV });
    assert.ok(r.status !== 0 || JSON.parse(r.stdout).hashes.suspicious.some((b) => b.startsWith(SUBBAD("include chain deeper than"))), "loop");
  } finally {
    f.done();
  }
});

test("8.10.37 #220: a submodule's .git pointer is frozen, and MISSING when absent", () => {
  const f = subRepo();
  try {
    const p = join(f.wt, "sub", ".git");
    // a planted repo: its git dir is a valid target for the pointer
    git(f.home, "init", "-q", join(f.home, "planted"));
    const other = join(f.home, "planted", ".git");
    assert.ok(changes(f, () => writeFileSync(p, "gitdir: " + other + "\n")), "pointer rewritten");
    rmSync(p);
    const g = f.hash().git;
    assert.ok(Object.entries(g).some(([k, v]) => k.endsWith("sub/.git") && v === "MISSING"), JSON.stringify(Object.keys(g)));
    assert.ok(changes(f, () => writeFileSync(p, "gitdir: " + other + "\n")), "pointer created");
    // the git dir a pointer names is frozen even outside the modules dirs
    assert.ok(changes(f, () => git(f.home, "config", "-f", join(other, "config"), "core.fsmonitor", "/bin/true")), "planted git dir config");
  } finally {
    f.done();
  }
});

test("8.10.37 #220: a nested submodule's git dir is frozen", () => {
  const f = subRepo({ nested: true });
  try {
    const nd = join(f.wt, ".git", "modules", "sub", "modules", "nest");
    assert.ok(existsSync(join(nd, "config")), "nested module dir");
    assert.ok(changes(f, () => git(f.wt, "config", "-f", join(nd, "config"), "core.fsmonitor", "/bin/true")), "nested config");
    assert.ok(changes(f, () => writeFileSync(join(f.wt, "sub", "nest", ".git"), "gitdir: " + join(f.home, "n", ".git") + "\n")), "nested pointer");
  } finally {
    f.done();
  }
});

test("8.10.37 #220: in a fleet worktree, both the worktree's own modules dir and <common>/modules are frozen", () => {
  const f = subRepo();
  try {
    const fwt = join(f.wt, ".claude", "worktrees", "fleet-k", "main");
    const sc = join(f.wt, ".claude", "worktrees", "fleet-k", "scratch");
    mkdirSync(sc, { recursive: true });
    git(f.wt, "worktree", "add", "-q", fwt);
    git(fwt, "submodule", "update", "--init", "-q");
    const own = git(fwt, "rev-parse", "--path-format=absolute", "--git-path", "modules").trim();
    assert.ok(existsSync(join(own, "sub", "config")), own);
    const g = f.hash(fwt, sc).git;
    assert.ok("module:own:modules/sub/config" in g && "module:common:modules/sub/config" in g, JSON.stringify(Object.keys(g)));
    assert.ok(changes(f, () => git(f.wt, "config", "-f", join(own, "sub", "config"), "core.fsmonitor", "/bin/true"), fwt, sc), "own modules");
    assert.ok(changes(f, () => git(f.wt, "config", "-f", join(f.wt, ".git", "modules", "sub", "config"), "core.fsmonitor", "/bin/true"), fwt, sc), "common modules");
    assert.ok(changes(f, () => writeFileSync(join(fwt, "sub", ".git"), "gitdir: " + join(f.wt, ".git", "modules", "sub") + "\n"), fwt, sc), "pointer");
  } finally {
    f.done();
  }
});
