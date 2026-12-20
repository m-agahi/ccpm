// ccpmcwf 8.10.35 (yaadgaar #218): an interpreter in a local hook runs only a repo file it names.
// - hasher.py gives each interpreter (python, node, deno, bun, perl, ruby, php, lua, Rscript, osascript, awk and the
//   shells) a flag allowlist. A flag outside it stops the freeze in every form: exact (-e), attached (-cX, -eX),
//   with = (--eval=X) and in a cluster (-Bc). Module and include flags (perl -M, ruby -r, node --require) are refused.
// - The interpreter's program must be a repo file (or, for python, a repo module after -m), which the hasher
//   freezes. A bare interpreter, `-` (stdin) and a program text (awk '{...}') stop the freeze.
// - The same rules hold for each simple command of an `sh -c` payload.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, sh, spawnSync } from "./harness.mjs";

const HASHER = join(SCRIPTS_SRC, "hasher.py");
const GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const HAVE_YAML = spawnSync(PY, ["-I", "-c", "import yaml"]).status === 0;

// a PATH that holds git and stub tools only: the result never depends on the host's tools
const BIN = mkdtempSync(join(tmpdir(), "fleet-81030-bin-"));
symlinkSync(GIT, join(BIN, "git"));
const STUBS = ["python", "python3", "python3.12", "pypy3", "node", "nodejs", "deno", "bun", "tsx", "ts-node", "perl", "ruby", "php", "lua", "luajit", "Rscript", "osascript",
  "awk", "gawk", "sh", "bash", "zsh", "dash", "ksh", "env", "timeout", "make", "mytool", "npx", "script", "flock", "su", "buf", "sudo", "nsenter", "unshare", "systemd-run", "bwrap", "entr", "nice", "watch", "parallel", "chroot", "firejail", "uv", "poetry",
  "python3.13t", "python3.12d", "python3.12m", "pypy3.10", "nodejs20", "node20", "Python3", "NODE", "shellcheck", "phpcs", "perltidy", "luacheck",
  "ruby-lsp", "bash-language-server", "node-20", "pythonw", "eslint", "bunx", "pnpx", "uvx",
  "python-dbg", "ruby-static", "php-cgi", "perl-c", "node-gyp"];
for (const t of STUBS) writeFileSync(join(BIN, t), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
const ENV = { PATH: BIN, HOME: BIN, GIT_CONFIG_NOSYSTEM: "1" };

const CFG = (entry) =>
  "repos:\n  - repo: local\n    hooks:\n      - id: h\n        name: h\n        entry: " + JSON.stringify(entry) + "\n        language: system\n        pass_filenames: false\n";
// a payload as an `sh -c` entry
const SHC = (payload) => "sh -c '" + payload.replace(/'/g, "'\\''") + "'";

function repo() {
  const home = mkdtempSync(join(tmpdir(), "fleet-81030-"));
  const wt = join(home, "repo");
  const scratch = join(home, "scratch");
  mkdirSync(join(wt, "tools"), { recursive: true });
  mkdirSync(join(wt, "scripts"), { recursive: true });
  mkdirSync(scratch);
  sh(wt, "git", "init", "-q");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(wt, "git", "config", k, v);
  writeFileSync(join(wt, "tools", "x.py"), "x = 1\n");
  for (const ext of ["js", "ts", "pl", "rb", "php", "lua", "R", "awk", "sh", "scpt"]) writeFileSync(join(wt, "scripts", "x." + ext), "x\n");
  // repo scripts whose names start like an interpreter
  for (const n of ["node-run.sh", "python-env.sh", "sh-x.sh", "python-lint.py"]) writeFileSync(join(wt, "scripts", n), "x\n");
  mkdirSync(join(wt, ".venv", "bin"), { recursive: true });
  // interpreter binaries copied into the repo (a venv made with --copies): ELF files
  for (const n of ["python", "python3.12"]) writeFileSync(join(wt, ".venv", "bin", n), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), { mode: 0o755 });
  // interpreter and wrapper shims: text scripts named like an interpreter or a wrapper that exec it
  mkdirSync(join(wt, "bin"), { recursive: true });
  for (const [n, target] of [["python", "python3"], ["python3", "python3"], ["python3.12", "python3.12"], ["node", "node"], ["perl", "perl"], ["sh", "sh"], ["env", "env"], ["timeout", "timeout"]])
    writeFileSync(join(wt, "bin", n), "#!/bin/sh\nexec " + target + ' "$@"\n', { mode: 0o755 });
  mkdirSync(join(wt, "node"));
  // a repo dir named like an interpreter: after a launcher the word is still the tool
  mkdirSync(join(wt, "tsx"));
  writeFileSync(join(wt, "tsx", "a.txt"), "a\n");
  writeFileSync(join(wt, "node", "a.txt"), "a\n");
  writeFileSync(join(wt, "package.json"), JSON.stringify({ devDependencies: { tsx: "4.0.0", "ts-node": "10.0.0" } }));
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  // the config committed at HEAD (an sh -c hook resolves only when it equals HEAD's), then hashed
  const hash = (entry) => {
    writeFileSync(join(wt, ".pre-commit-config.yaml"), CFG(entry));
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "cfg", "--allow-empty");
    const r = spawnSync(PY, ["-I", HASHER, wt, "[]", "", scratch], { encoding: "utf8", env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const relay = JSON.parse(r.stdout);
    const files = JSON.parse(readFileSync(relay.hashes.files.file, "utf8"));
    return { files, bad: relay.hashes.suspicious };
  };
  return { wt, hash, done: () => rmSync(home, { recursive: true, force: true }) };
}

const SKIP = { skip: !HAVE_YAML && "PyYAML is not importable under python3 -I" };
const FLAG = (name, tok) => "interpreter " + name + ": flag outside the allowlist: " + tok;
const NOPROG = (name) => "interpreter " + name + ": no program file";
const NOTFILE = (name, tok) => "interpreter " + name + ": program is not a repo file: " + tok;
const TEXT = (name, tok) => "interpreter " + name + ": program text, not -f <file>: " + tok;
const WRAP = (name, tok) => "wrapper " + name + ": flag outside the allowlist: " + tok;
const ENVSET = (tok) => "wrapper env: variable assignment: " + tok;
const SHELLWRAP = (name) => "wrapper " + name + ": runs its command through a shell, or in another root or cwd";

// [entry, the finding it must give]
const REFUSED = [
  // python: attached, clustered and other inline forms
  ['python3 "-cimport os; os.system(\'id\')"', FLAG("python3", "-cimport os; os.system('id')")],
  ["python3 -cX", FLAG("python3", "-cX")],
  ["python -Bc X", FLAG("python", "-Bc")],
  ["python3 -Ic X", FLAG("python3", "-Ic")],
  ["python3 -IBc X", FLAG("python3", "-IBc")],
  ["python3 -i tools/x.py", FLAG("python3", "-i")],
  ["python3 -x tools/x.py", FLAG("python3", "-x")],
  ["python3 --help tools/x.py", FLAG("python3", "--help")],
  ["python3 -W error::tools.x.W tools/x.py", FLAG("python3", "-W error::tools.x.W")],
  ["python3 -Werror::tools.x.W tools/x.py", FLAG("python3", "-Werror::tools.x.W")],
  ["python3.12 -cX", FLAG("python3.12", "-cX")],
  ["pypy3 -cX", FLAG("pypy3", "-cX")],
  ["python3", NOPROG("python3")],
  ["python3 -u", NOPROG("python3")],
  ["python3 -", NOTFILE("python3", "-")],
  ["python3 mytool", NOTFILE("python3", "mytool")],
  ["python3 tools", NOTFILE("python3", "tools")],
  ["python3 tools/nosuch.py", "tools/nosuch.py"],
  ["env sh -cX", FLAG("sh", "-cX")],
  ["python3 -mpytest", "module pytest"],
  ["python3 -Bmpytest", FLAG("python3", "-Bmpytest")],
  // wrappers: the interpreter is an argument of a PATH binary
  ["env python3 -cX", FLAG("python3", "-cX")],
  // the repo has a node/ dir: after a wrapper the word is still the interpreter
  ["timeout 5 node --eval=1", FLAG("node", "--eval=1")],
  ["env node -e 1", FLAG("node", "-e")],
  // node and its relatives
  ["node -e 1", FLAG("node", "-e")],
  ["node -e1", FLAG("node", "-e1")],
  // the shell split drops the quotes
  ["node --eval=require('child_process').execSync('id')", FLAG("node", "--eval=require(child_process).execSync(id)")],
  ["node --eval 1", FLAG("node", "--eval")],
  ["node -p 1", FLAG("node", "-p")],
  ["node --print=1", FLAG("node", "--print=1")],
  ["node -pe 1", FLAG("node", "-pe")],
  ["node -r x scripts/x.js", FLAG("node", "-r")],
  ["node --require=x scripts/x.js", FLAG("node", "--require=x")],
  ["node --import=x scripts/x.js", FLAG("node", "--import=x")],
  ["node --loader=x scripts/x.js", FLAG("node", "--loader=x")],
  ["node --max-old-space-size=big scripts/x.js", FLAG("node", "--max-old-space-size=big")],
  ["nodejs -e 1", FLAG("nodejs", "-e")],
  ["node", NOPROG("node")],
  ["node mytool", NOTFILE("node", "mytool")],
  ["tsx -e 1", FLAG("tsx", "-e")],
  ["ts-node --eval=1", FLAG("ts-node", "--eval=1")],
  ["npx tsx -e 1", FLAG("tsx", "-e")],
  ["npx tsx -c 1", FLAG("tsx", "-c")],
  // a program word that is no PATH name keeps the token rules' finding
  ["deno eval 1", "eval"],
  ["deno run --eval=1 scripts/x.ts", FLAG("deno", "--eval=1")],
  ["deno run --config=x scripts/x.ts", FLAG("deno", "--config=x")],
  ["deno run https://example.com/x.ts", "https://example.com/x.ts"],
  ["deno test", NOPROG("deno")],
  ["bun -e 1", FLAG("bun", "-e")],
  ["bun --eval=1", FLAG("bun", "--eval=1")],
  ["bun --print 1", FLAG("bun", "--print")],
  ["bun run lint", "lint"],
  ["npx tsx lint", NOTFILE("tsx", "lint")],
  // perl
  ["perl -esystem(1)", FLAG("perl", "-esystem(1)")],
  ["perl -e 1", FLAG("perl", "-e")],
  ["perl -E 1", FLAG("perl", "-E")],
  ["perl -wle 1", FLAG("perl", "-wle")],
  ["perl -Mstrict scripts/x.pl", FLAG("perl", "-Mstrict")],
  ["perl -MO=Deparse scripts/x.pl", FLAG("perl", "-MO=Deparse")],
  ["perl -mPOSIX=x scripts/x.pl", FLAG("perl", "-mPOSIX=x")],
  ["perl -I scripts scripts/x.pl", FLAG("perl", "-I")],
  ["perl -x scripts/x.pl", FLAG("perl", "-x")],
  // ruby
  ["ruby -e 1", FLAG("ruby", "-e")],
  ["ruby -e1", FLAG("ruby", "-e1")],
  ["ruby -r x scripts/x.rb", FLAG("ruby", "-r")],
  ["ruby -rx scripts/x.rb", FLAG("ruby", "-rx")],
  ["ruby -I scripts scripts/x.rb", FLAG("ruby", "-I")],
  ["ruby -we 1", FLAG("ruby", "-we")],
  // php
  ["php -r 1", FLAG("php", "-r")],
  ["php -r1", FLAG("php", "-r1")],
  ["php -d auto_prepend_file=x scripts/x.php", FLAG("php", "-d")],
  ["php -B 1 scripts/x.php", FLAG("php", "-B")],
  ["php -f mytool", NOTFILE("php", "mytool")],
  // lua, R, osascript
  ["lua -e 1", FLAG("lua", "-e")],
  ["luajit -e1", FLAG("luajit", "-e1")],
  ["lua -l x scripts/x.lua", FLAG("lua", "-l")],
  ["Rscript -e 1", FLAG("Rscript", "-e")],
  ["Rscript --default-packages=x scripts/x.R", FLAG("Rscript", "--default-packages=x")],
  ["osascript -e 1", FLAG("osascript", "-e")],
  ["osascript -l JavaScript scripts/x.scpt", FLAG("osascript", "-l")],
  // awk: the program text is code; only -f <repo file> runs one
  ["awk '{print}'", TEXT("awk", "{print}")],
  ['awk \'BEGIN{system("id")}\'', TEXT("awk", 'BEGIN{system("id")}')],
  ["awk make", TEXT("awk", "make")],
  // review of #188: a program text that names a repo file is still program text
  ["awk scripts/x.awk", TEXT("awk", "scripts/x.awk")],
  // review of #188: the options after -f <program> are checked too
  ['gawk -f scripts/x.awk "-eBEGIN{system(1)}"', FLAG("gawk", "-eBEGIN{system(1)}")],
  ["awk -f scripts/x.awk -f/tmp/x.awk", NOTFILE("awk", "/tmp/x.awk")],
  ["php -f scripts/x.php -dauto_prepend_file=/tmp/x.php", FLAG("php", "-dauto_prepend_file=/tmp/x.php")],
  // review of #188: python -X takes only known options (pycache_prefix reads bytecode from outside the freeze)
  ["python3 -Xpycache_prefix=tools tools/x.py", FLAG("python3", "-Xpycache_prefix=tools")],
  ["python3 -X pycache_prefix=tools tools/x.py", FLAG("python3", "-X pycache_prefix=tools")],
  // review of #188: a wrapper flag that carries a command string or moves the cwd
  ['env "-Spython3 -c 1"', WRAP("env", "-Spython3 -c 1")],
  ["env -S python3", WRAP("env", "-S")],
  ['env "--split-string=python3 -c 1"', WRAP("env", "--split-string=python3 -c 1")],
  ["env -iS x", WRAP("env", "-iS")],
  ["env -C tools python3 x.py", WRAP("env", "-C")],
  ["env --chdir=tools python3 x.py", WRAP("env", "--chdir=tools")],
  ['script "-qcpython3 -cX"', SHELLWRAP("script")],
  ['flock tools/x.py "--command=python3 -cX"', WRAP("flock", "--command=python3 -cX")],
  ['su "-cpython3 -c 1"', SHELLWRAP("su")],
  // second review of #188: getopt_long takes any unambiguous prefix, so a wrapper's long options are an allowlist
  ["env --split python3", WRAP("env", "--split")],
  ['env "--spl=python3 -c 1"', WRAP("env", "--spl=python3 -c 1")],
  ["env --ch=tools python3 x.py", WRAP("env", "--ch=tools")],
  // env's value options take the next word: what follows -u NAME is still an option
  ['env -u FOO "-Spython3 -c 1"', WRAP("env", "-Spython3 -c 1")],
  ["env --unset FOO --chdir=tools python3 x.py", WRAP("env", "--chdir=tools")],
  ['env --unset=FOO "-Spython3 -c 1"', WRAP("env", "-Spython3 -c 1")],
  // deny by default: every wrapper flag outside the wrapper's allowlist
  ["sudo -D tools python3 x.py", WRAP("sudo", "-D")],
  ["sudo -s", WRAP("sudo", "-s")],
  ["sudo -i python3 tools/x.py", WRAP("sudo", "-i")],
  ["sudo --login python3 tools/x.py", WRAP("sudo", "--login")],
  ["nsenter --wd=tools python3 x.py", WRAP("nsenter", "--wd=tools")],
  ["nsenter -w python3 tools/x.py", WRAP("nsenter", "-w")],
  ["unshare --wd tools python3 x.py", WRAP("unshare", "--wd")],
  ["systemd-run --same-dir python3 tools/x.py", SHELLWRAP("systemd-run")],
  ["systemd-run --working-directory=tools python3 x.py", SHELLWRAP("systemd-run")],
  ["bwrap --chdir tools python3 x.py", WRAP("bwrap", "--chdir")],
  ["entr -s make", WRAP("entr", "-s")],
  ["timeout --kill=1 5 python3 tools/x.py", WRAP("timeout", "--kill=1")],
  ["nice --adj=1 python3 tools/x.py", WRAP("nice", "--adj=1")],
  // third review of #188: env's NAME=VALUE operands can load code (PYTHONPATH, NODE_OPTIONS, LD_PRELOAD, ...)
  ["env PYTHONPATH=tools python3 tools/x.py", ENVSET("PYTHONPATH=tools")],
  ["env FOO=1 python3 tools/x.py", ENVSET("FOO=1")],
  ["env -i NODE_OPTIONS=--require=x node scripts/x.js", ENVSET("NODE_OPTIONS=--require=x")],
  ["env -u X LD_PRELOAD=x python3 tools/x.py", ENVSET("LD_PRELOAD=x")],
  // fourth review of #188: an assignment after `--` or `-` is still env's
  ["env -- PYTHONPATH=x python3 tools/x.py", ENVSET("PYTHONPATH=x")],
  ["env - LD_PRELOAD=x python3 tools/x.py", ENVSET("LD_PRELOAD=x")],
  ["env -i -- -- FOO=1 python3 tools/x.py", ENVSET("FOO=1")],
  // third review of #188: wrappers that run their command through a shell, or in another root or cwd
  ["watch python3 tools/x.py", SHELLWRAP("watch")],
  ["watch -x python3 tools/x.py", SHELLWRAP("watch")],
  ["script out.txt", SHELLWRAP("script")],
  ["su nobody", SHELLWRAP("su")],
  ["parallel python3 ::: tools/x.py", SHELLWRAP("parallel")],
  ["firejail python3 tools/x.py", SHELLWRAP("firejail")],
  ["chroot / python3 tools/x.py", SHELLWRAP("chroot")],
  ["systemd-run python3 tools/x.py", SHELLWRAP("systemd-run")],
  // third review of #188: a launcher's own flags (uv run --with=pkg installs and runs a package) stop the run
  ["uv run --with=evil python3 tools/x.py", "launcher uv: flag outside the allowlist: --with=evil"],
  ["uv run --isolated python3 tools/x.py", "launcher uv: flag outside the allowlist: --isolated"],
  ["poetry run -C tools python3 x.py", "launcher poetry: flag outside the allowlist: -C"],
  // review of #188: a name variant of a known interpreter, in any case, is that interpreter
  ["python3.13t -cX", FLAG("python3.13t", "-cX")],
  ["python3.12d -cX", FLAG("python3.12d", "-cX")],
  ["python3.12m -cX", FLAG("python3.12m", "-cX")],
  ["pypy3.10 -cX", FLAG("pypy3.10", "-cX")],
  ["nodejs20 -eX", FLAG("nodejs20", "-eX")],
  ["node20 -e1", FLAG("node20", "-e1")],
  ["Python3 -cX", FLAG("Python3", "-cX")],
  ["NODE -e 1", FLAG("NODE", "-e")],
  ["node-20 -e 1", FLAG("node-20", "-e")],
  ["pythonw -cX", FLAG("pythonw", "-cX")],
  // delta review of #188: a repo script named like an interpreter is a frozen program; later words are still checked
  ["scripts/node-run.sh tools/x.py python3 -cX", FLAG("python3", "-cX")],
  ["mytool scripts/node-run.sh tools/x.py perl -eX", FLAG("perl", "-eX")],
  ["scripts/python-env.sh tools/x.py php -r1", FLAG("php", "-r1")],
  ["scripts/sh-x.sh tools/x.py ruby -e1", FLAG("ruby", "-e1")],
  // third delta review: an interpreter or wrapper shim (a text script named python, node, env, ...) is judged by its name
  ["bin/python -cX", FLAG("python", "-cX")],
  ["bin/python3 -cX tools/x.py", FLAG("python3", "-cX")],
  ["bin/python3.12 -cX", FLAG("python3.12", "-cX")],
  ["bin/node --eval=X", FLAG("node", "--eval=X")],
  ["bin/perl -e1", FLAG("perl", "-e1")],
  ["bin/sh -ec make", FLAG("sh", "-ec")],
  ['bin/env "-Spython3 -c 1"', WRAP("env", "-Spython3 -c 1")],
  ["bin/timeout --kill=1 5 python3 tools/x.py", WRAP("timeout", "--kill=1")],
  ["scripts/node-run.sh tools/x.py bin/node -e 1", FLAG("node", "-e")],
  // a repo file named like an interpreter (a venv made with --copies) is still that interpreter
  [".venv/bin/python -cX", FLAG("python", "-cX")],
  [".venv/bin/python3.12 -e 1 tools/x.py", FLAG("python3.12", "-e")],
  // delta review of #188: a launcher after a wrapper is checked too; bunx and pnpx are launchers
  ["timeout 60 npx --package=x eslint", "launcher npx: flag outside the allowlist: --package=x"],
  ["env npx --package=x eslint", "launcher npx: flag outside the allowlist: --package=x"],
  ["bunx --package=x eslint", "launcher bunx: flag outside the allowlist: --package=x"],
  ["pnpx --package=x eslint", "launcher pnpx: flag outside the allowlist: --package=x"],
  // second delta review: a launcher by path, and a launcher that another launcher starts
  ["/usr/bin/npx --package=x eslint", "launcher npx: flag outside the allowlist: --package=x"],
  ["uv run npx --package=x eslint", "launcher npx: flag outside the allowlist: --package=x"],
  ["uv run uvx --from=x eslint", "launcher uvx: flag outside the allowlist: --from=x"],
  ["timeout 5 uv run npx --package=x eslint", "launcher npx: flag outside the allowlist: --package=x"],
  // second delta review: the name suffix stays wide (python-dbg, ruby-static, php-cgi are interpreters)
  ["python-dbg -cX", FLAG("python-dbg", "-cX")],
  ["ruby-static -e1", FLAG("ruby-static", "-e1")],
  ["php-cgi -r1", FLAG("php-cgi", "-r1")],
  ["perl-c -e1", FLAG("perl-c", "-e1")],
  ["gawk -e 1", FLAG("gawk", "-e")],
  ["gawk --source=1", FLAG("gawk", "--source=1")],
  ["awk -f mytool", NOTFILE("awk", "mytool")],
  // shells outside the sh -c grammar
  ["bash -ec make", FLAG("bash", "-ec")],
  ["sh -ec make", FLAG("sh", "-ec")],
  ["bash -xc make", FLAG("bash", "-xc")],
  ["zsh -c make", "inline payload after -c"],
  ["dash -c make", "inline payload after -c"],
  ["ksh -c make", "inline payload after -c"],
  ["bash -s", FLAG("bash", "-s")],
  ["bash -i scripts/x.sh", FLAG("bash", "-i")],
  ["bash --rcfile scripts/x.sh scripts/x.sh", FLAG("bash", "--rcfile")],
  ["bash -o nosuch scripts/x.sh", FLAG("bash", "-o nosuch")],
  ["bash", NOPROG("bash")],
  ["bash make", NOTFILE("bash", "make")],
  // 8.10.38 (#223 item 12): bin/python is a sh shim (`exec python3 "$@"`), so it gets no argument
  ["bin/python tools/x.py", "repo script bin/python: not run directly by a known non-shell interpreter, and the hook config gives it an argument: tools/x.py"],
];

const PASSED = [
  ["python3 tools/x.py", ["tools/x.py"]],
  ["python3 -u tools/x.py", ["tools/x.py"]],
  ["python3 -B -I tools/x.py", ["tools/x.py"]],
  ["python3 -BIu tools/x.py", ["tools/x.py"]],
  ["python3 -Werror::DeprecationWarning tools/x.py", ["tools/x.py"]],
  ["python3 -Xutf8 tools/x.py", ["tools/x.py"]],
  ["python3 -m tools.x", ["tools/x.py"]],
  ["python3 -u -m tools.x", ["tools/x.py"]],
  ["python3 -mtools.x", ["tools/x.py"]],
  ["python3 tools/x.py --check", ["tools/x.py"]],
  ["python3 -- tools/x.py", ["tools/x.py"]],
  ["env python3 tools/x.py", ["tools/x.py"]],
  ["mytool --py python3 tools/x.py", ["tools/x.py"]],
  // an argument that names a repo dir is a path, not an interpreter
  ["mytool node -q", ["node/a.txt"]],
  ["node scripts/x.js", ["scripts/x.js"]],
  ["node --no-warnings --enable-source-maps scripts/x.js", ["scripts/x.js"]],
  ["node --max-old-space-size=4096 scripts/x.js", ["scripts/x.js"]],
  ["npx tsx scripts/x.ts", ["scripts/x.ts"]],
  ["deno -A --allow-read scripts/x.ts", ["scripts/x.ts"]],
  ["bun scripts/x.ts", ["scripts/x.ts"]],
  ["perl scripts/x.pl", ["scripts/x.pl"]],
  ["perl -w -T scripts/x.pl", ["scripts/x.pl"]],
  ["perl -wT scripts/x.pl", ["scripts/x.pl"]],
  ["ruby -w scripts/x.rb", ["scripts/x.rb"]],
  ["php scripts/x.php", ["scripts/x.php"]],
  ["php -n -f scripts/x.php", ["scripts/x.php"]],
  ["lua scripts/x.lua", ["scripts/x.lua"]],
  ["Rscript --vanilla scripts/x.R", ["scripts/x.R"]],
  ["osascript scripts/x.scpt", ["scripts/x.scpt"]],
  ["awk -f scripts/x.awk", ["scripts/x.awk"]],
  ["awk -F, -f scripts/x.awk scripts/x.sh", ["scripts/x.awk"]],
  ["env -i python3 tools/x.py", ["tools/x.py"]],
  ["env -- python3 tools/x.py", ["tools/x.py"]],
  ["uv run python3 tools/x.py", ["tools/x.py"]],
  ["python3.13t -u tools/x.py", ["tools/x.py"]],
  // a tool whose name only starts like an interpreter is no interpreter
  ["shellcheck -x scripts/x.sh", ["scripts/x.sh"]],
  ["phpcs -q scripts/x.php", ["scripts/x.php"]],
  ["perltidy -b scripts/x.pl", ["scripts/x.pl"]],
  ["luacheck -q scripts/x.lua", ["scripts/x.lua"]],
  ["scripts/python-lint.py", ["scripts/python-lint.py"]],
  // 8.10.38 (#223 item 12): a script that no direct interpreter runs gets no argument (v81038 refuses one with any)
  ["scripts/python-env.sh", ["scripts/python-env.sh"]],
  ["ruby-lsp", []],
  ["bash-language-server", []],
  ["node-gyp", []],
  ["scripts/node-run.sh", ["scripts/node-run.sh"]],
  ["timeout 5 python3 tools/x.py", ["tools/x.py"]],
  ["timeout --preserve-status 5 python3 tools/x.py", ["tools/x.py"]],
  ["nice -n 5 python3 tools/x.py", ["tools/x.py"]],
  ["nice -n5 python3 tools/x.py", ["tools/x.py"]],
  ["python3 -Xfrozen_modules=off -Xutf8=1 tools/x.py", ["tools/x.py"]],
  ["bash scripts/x.sh", ["scripts/x.sh"]],
  ["sh -eu scripts/x.sh", ["scripts/x.sh"]],
  ["bash --noprofile --norc scripts/x.sh", ["scripts/x.sh"]],
];

test("8.10.35 #218: every inline-code form of an interpreter stops the freeze, and the finding names it", () => {
  const f = repo();
  try {
    for (const [entry, finding] of REFUSED) {
      const bad = f.hash(entry).bad;
      assert.ok(bad.length > 0 && bad.every((x) => x.startsWith("unresolvable local hook h: ")), entry + " -> " + JSON.stringify(bad));
      assert.ok(bad.some((x) => x === "unresolvable local hook h: " + finding), entry + ": no finding " + JSON.stringify(finding) + ": " + JSON.stringify(bad));
    }
  } finally {
    f.done();
  }
});

test("8.10.35 #218: an interpreter that runs a repo file with allowed flags resolves, and the file is frozen", () => {
  const f = repo();
  try {
    for (const [entry, frozen] of PASSED) {
      const o = f.hash(entry);
      assert.deepEqual(o.bad, [], entry);
      for (const k of frozen) assert.ok(o.files[k] && o.files[k] !== "MISSING", entry + ": " + k + " is frozen");
    }
  } finally {
    f.done();
  }
});

test("8.10.35 #218: python -m <module>, exact -c and a separate flag value keep their findings", () => {
  const f = repo();
  try {
    // a flag value in its own token is checked by the token rules, as before
    assert.deepEqual(f.hash("python3 -W error tools/x.py").bad, ["unresolvable local hook h: error"]);
    assert.deepEqual(f.hash("bash -o pipefail scripts/x.sh").bad, ["unresolvable local hook h: pipefail"]);
    assert.deepEqual(f.hash("deno run scripts/x.ts").bad, ["unresolvable local hook h: run"]);
    assert.deepEqual(f.hash("python3 -m pytest").bad, ["unresolvable local hook h: module pytest"]);
    assert.deepEqual(f.hash("python3 -m mypy").bad, ["unresolvable local hook h: module mypy"]);
    assert.deepEqual(f.hash("python -c 1").bad, ["unresolvable local hook h: inline payload after -c"]);
    assert.deepEqual(f.hash("python3 -E -c 1").bad, ["unresolvable local hook h: inline payload after -c"]);
  } finally {
    f.done();
  }
});

test("8.10.35 #218: the same forms stop the freeze inside an sh -c payload; a repo script still resolves there", SKIP, () => {
  const f = repo();
  try {
    for (const [cmd, finding] of [
      ['python3 "-cimport os"', FLAG("python3", "-cimport os")],
      ["python3 -Bc 1", FLAG("python3", "-Bc")],
      ["node --eval=1", FLAG("node", "--eval=1")],
      ["node -e 1", FLAG("node", "-e")],
      ['perl "-esystem(1)"', FLAG("perl", "-esystem(1)")],
      ["ruby -rx scripts/x.rb", FLAG("ruby", "-rx")],
      ["php -r1", FLAG("php", "-r1")],
      ["bash -ec make", FLAG("bash", "-ec")],
      ["awk make", TEXT("awk", "make")],
      ['env "-Spython3 -c 1"', WRAP("env", "-Spython3 -c 1")],
      ['env -u FOO "--spl=python3 -c 1"', WRAP("env", "--spl=python3 -c 1")],
      ["sudo -D tools python3 x.py", WRAP("sudo", "-D")],
      ["env PYTHONPATH=tools python3 tools/x.py", ENVSET("PYTHONPATH=tools")],
      ["env -- PYTHONPATH=tools python3 tools/x.py", ENVSET("PYTHONPATH=tools")],
      ["watch python3 tools/x.py", SHELLWRAP("watch")],
      ["npx tsx -e 1", FLAG("tsx", "-e")],
      ["python3 -Xpycache_prefix=tools tools/x.py", FLAG("python3", "-Xpycache_prefix=tools")],
      ["php -f scripts/x.php -dx=1", FLAG("php", "-dx=1")],
      ["python3", NOPROG("python3")],
      ["exec python3 -cX", FLAG("python3", "-cX")],
      ["git status; exec node -p 1", FLAG("node", "-p")],
      ["python -c 1", "inline payload after -c"],
    ]) {
      const bad = f.hash(SHC(cmd)).bad;
      assert.ok(bad.some((x) => x === "unresolvable local hook h: " + finding), cmd + ": no finding " + JSON.stringify(finding) + ": " + JSON.stringify(bad));
    }
    for (const [cmd, frozen] of [
      ["python3 tools/x.py", "tools/x.py"],
      ["node scripts/x.js", "scripts/x.js"],
      ["perl scripts/x.pl", "scripts/x.pl"],
      ["git status && exec python3 -u tools/x.py", "tools/x.py"],
    ]) {
      const o = f.hash(SHC(cmd));
      assert.deepEqual(o.bad, [], cmd);
      assert.ok(o.files[frozen] && o.files[frozen] !== "MISSING", cmd + ": " + frozen + " is frozen");
    }
  } finally {
    f.done();
  }
});

// yaadgaar #224: buf reads its config from the filesystem, so the hasher finds buf.yaml, buf.work.yaml, buf.lock and
// buf.gen.yaml by walking the worktree (only .git is skipped), git-ignored and untracked files included
test("8.10.35 #224: a git-ignored buf config is frozen and checked; one with plugins or one that does not parse stops the run", SKIP, () => {
  const f = repo();
  try {
    mkdirSync(join(f.wt, "sub"), { recursive: true });
    writeFileSync(join(f.wt, ".gitignore"), "sub/\nbuf.work.yaml\n");
    writeFileSync(join(f.wt, "buf.yaml"), "version: v2\n");
    const clean = f.hash("buf lint");
    assert.deepEqual(clean.bad, []);
    // an ignored sub/buf.yaml with plugins
    writeFileSync(join(f.wt, "sub", "buf.yaml"), "version: v2\nplugins:\n  - plugin: buf-plugin-x\n");
    assert.deepEqual(f.hash("buf lint").bad, ["unresolvable local hook h: sub/buf.yaml names plugins or policies (programs buf runs that the hasher does not freeze)"]);
    // a clean ignored sub/buf.yaml is frozen: an edit is a hash change
    writeFileSync(join(f.wt, "sub", "buf.yaml"), "version: v2\n");
    const a = f.hash("buf lint");
    assert.deepEqual(a.bad, []);
    assert.ok(a.files["sub/buf.yaml"] && a.files["sub/buf.yaml"] !== "MISSING", "the ignored sub/buf.yaml is frozen");
    writeFileSync(join(f.wt, "sub", "buf.yaml"), "version: v2\nlint:\n  use: [MINIMAL]\n");
    assert.notEqual(f.hash("buf lint").files["sub/buf.yaml"], a.files["sub/buf.yaml"]);
    // an ignored buf.work.yaml, at the root and below it
    writeFileSync(join(f.wt, "buf.work.yaml"), "version: v1\nplugins: [x]\n");
    assert.ok(f.hash("buf lint").bad.some((x) => x.startsWith("unresolvable local hook h: buf.work.yaml ")));
    rmSync(join(f.wt, "buf.work.yaml"));
    writeFileSync(join(f.wt, "sub", "buf.work.yaml"), "version: v1\n  : [\n");
    assert.deepEqual(f.hash("buf lint").bad, ["unresolvable local hook h: sub/buf.work.yaml does not parse"]);
    rmSync(join(f.wt, "sub", "buf.work.yaml"));
    // an ignored buf.gen.yaml or buf.lock below the root is frozen by path
    writeFileSync(join(f.wt, "sub", "buf.lock"), "version: v2\n");
    writeFileSync(join(f.wt, "sub", "buf.gen.yaml"), "version: v2\n");
    const g = f.hash("buf lint");
    assert.deepEqual(g.bad, []);
    for (const k of ["sub/buf.lock", "sub/buf.gen.yaml"]) assert.ok(g.files[k] && g.files[k] !== "MISSING", k);
  } finally {
    f.done();
  }
});

test("8.10.35 #218 third delta review: ./python, a shim at the repo root, is judged as python", () => {
  const f = repo();
  try {
    writeFileSync(join(f.wt, "python"), '#!/bin/sh\nexec python3 "$@"\n', { mode: 0o755 });
    const bad = f.hash("./python -cX").bad;
    assert.ok(bad.includes("unresolvable local hook h: " + FLAG("python", "-cX")), JSON.stringify(bad));
  } finally {
    f.done();
  }
});

test("8.10.35 #218 delta review: a bare word that is both a repo file and a PATH interpreter is still the interpreter after a wrapper", () => {
  const f = repo();
  try {
    writeFileSync(join(f.wt, "python3"), "x\n");
    const bad = f.hash("env python3 -cX").bad;
    assert.ok(bad.includes("unresolvable local hook h: " + FLAG("python3", "-cX")), JSON.stringify(bad));
  } finally {
    f.done();
  }
});
