// ccpmcwf 8.10.38 (yaadgaar #223, resolver part): a local hook runs no code the hasher never froze.
// - sed is an interpreter whose program text is code (its `e` command runs a shell command): only `-f <repo file>`
//   runs a sed program, and an inline script stops the freeze in every form.
// - The word a launcher runs is checked even when a repo dir has its name (bin/Npx tsx -e 1 with a tsx/ dir).
// - Every interpreter word of a command is checked, not only the first (`mytool python3 tools/x.py node -e 1`).
// - python -m resolves and freezes its module in a lenient hook too.
// - More interpreters (ipython, pwsh, tclsh, R, jruby, julia, ...), the shells csh, tcsh and yash, `make --eval`/`-E`
//   and the wrappers nix-shell, runuser, sg, xvfb-run and fakeroot.
// - A repo text file is judged by what runs it. A script whose shebang (after env and -S) names a known non-shell
//   interpreter directly is judged with that interpreter's flag rules. Any other script (a shell, a wrapper or a
//   launcher runner, an unknown runner, no shebang) at a command position stops the freeze when it gets any
//   argument: a hook config word after it, or the staged file names (pass_filenames not false). Its text is never
//   read for what it forwards. The `-`-prefixed root names (index and worktree) are part of the git map. A repo executable binary at a command position stops the freeze unless its name is an interpreter's,
//   a wrapper's or a launcher's (then it is judged by that name).
// - INTERP_SHIM takes a wider suffix (python3.12t, node-20); a shim's name is casefolded (bin/Env, bin/Npx).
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
const BIN = mkdtempSync(join(tmpdir(), "fleet-81038-bin-"));
symlinkSync(GIT, join(BIN, "git"));
const STUBS = ["python3", "node", "perl", "sh", "bash", "env", "timeout", "mytool", "npx", "npm", "uv", "tsx", "sed", "gsed", "make",
  "ipython", "pwsh", "tclsh", "R", "Rscript", "jruby", "truffleruby", "julia", "elixir", "erl", "guile", "racket", "expect", "ghc", "gdb",
  "qjs", "ghci", "nice", "awk", "micropython", "xonsh", "nu", "csh", "tcsh", "yash", "nix-shell", "runuser", "sg", "xvfb-run", "fakeroot", "eslint"];
for (const t of STUBS) writeFileSync(join(BIN, t), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
const ENV = { PATH: BIN, HOME: BIN, GIT_CONFIG_NOSYSTEM: "1" };

const CFG = (entry, pf = false) =>
  "repos:\n  - repo: local\n    hooks:\n      - id: h\n        name: h\n        entry: " + JSON.stringify(entry) + "\n        language: system\n" + (pf ? "" : "        pass_filenames: false\n");
const SHC = (payload) => "sh -c '" + payload.replace(/'/g, "'\\''") + "'";
const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);

function repo() {
  const home = mkdtempSync(join(tmpdir(), "fleet-81038-"));
  const wt = join(home, "repo");
  const scratch = join(home, "scratch");
  for (const d of ["tools", "scripts", "bin", "tsx", "node", ".venv/bin"]) mkdirSync(join(wt, d), { recursive: true });
  mkdirSync(scratch);
  sh(wt, "git", "init", "-q");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(wt, "git", "config", k, v);
  writeFileSync(join(wt, "tools", "x.py"), "x = 1\n");
  writeFileSync(join(wt, "scripts", "x.sed"), "s/a/b/\n");
  writeFileSync(join(wt, "scripts", "x.sh"), "echo x\n");
  for (const d of ["tsx", "node"]) writeFileSync(join(wt, d, "a.txt"), "a\n");
  const files = {
    // item 12: shims whose names are no interpreter's
    "bin/run": '#!/bin/sh\nexec python3 "$@"\n',
    "bin/fwd": '#!/bin/sh\nexec "$@"\n',
    "bin/dyn": '#!/bin/sh\nexec "$PY" "$@"\n',
    "bin/lit": '#!/bin/sh\nset -e\nexec python3 tools/x.py "$@"\n',
    "bin/redir": '#!/bin/sh\nexec >/dev/null 2>&1\npython3 tools/x.py\n',
    "bin/envrun": '#!/usr/bin/env bash\n  exec env python3 "$@"\n',
    "bin/timed": '#!/bin/sh\nexec timeout 5 node "$@"\n',
    "bin/sete": '#!/bin/sh\nset -eu\nset -o pipefail\nexec python3 "$@"\n',
    // the security review of 8.10.38: shapes the hasher cannot model
    "bin/shift": '#!/bin/sh\nshift\nexec python3 "$@"\n',
    "bin/setargs": '#!/bin/sh\nset -- -c\nexec python3 "$@"\n',
    "bin/getopts": '#!/bin/sh\nwhile getopts x o; do :; done\nexec python3 "$@"\n',
    "bin/eval": '#!/bin/sh\neval exec python3 "$@"\n',
    "bin/source": '#!/bin/sh\n. ./lib.sh\nexec python3 "$@"\n',
    "bin/twolines": '#!/bin/sh\n[ -n "$1" ] || exit 1\nexec python3 "$@"\n',
    "bin/noexec": '#!/bin/sh\npython3 "$@"\n',
    "bin/redirfwd": '#!/bin/sh\nexec python3 tools/x.py <"$1"\n',
    "bin/redirexec": '#!/bin/sh\nexec python3 "$@" 2>/dev/null\n',
    "bin/subst": '#!/bin/sh\nexec python3 "$@" $(cat x)\n',
    "bin/bashargv": '#!/bin/bash\nexec python3 "${BASH_ARGV[@]}"\n',
    "bin/fishargv": "#!/usr/bin/env fish\nexec python3 $argv\n",
    "bin/cshargv": "#!/bin/csh\nexec python3 $argv:q\n",
    // the second security review of 8.10.38
    "bin/zshargv": "#!/bin/zsh\nexec python3 $argv\n",
    "bin/argc": "#!/bin/zsh\n(( ARGC )) && exec python3 $argv[1,-1]\n",
    "bin/cont": '#!/bin/sh\nexec python3 \\\n  "$@"\n',
    "bin/indirect": '#!/bin/bash\nexec python3 "${!#}"\n',
    "bin/nicesh": '#!/usr/bin/env -S nice sh\nexec python3 "$@"\n',
    "scripts/nicepy.py": "#!/usr/bin/env -S nice python3\nx = 1\n",
    "scripts/uvpy.py": "#!/usr/bin/env -S uv run --script\nx = 1\n",
    "bin/unknown": "#!/usr/bin/env mytool\nrun $*\n",
    "bin/fishplain": "#!/usr/bin/env fish\necho hi\n",
    "bin/noshebang": 'exec python3 "$@"\n',
    // review of #196: shims named like an interpreter, as another interpreter's program
    "bin/python": "#!/bin/sh\n# shim\n",
    "bin/fish": "#!/bin/sh\n# shim\n",
    // review of #196: env -S escapes and relative shebang interpreters
    "scripts/esc.py": "#!/usr/bin/env -S python3\\_-m\\_evil\nx = 1\n",
    "scripts/var.py": "#!/usr/bin/env -S python3 ${X}\nx = 1\n",
    "scripts/vt.py": "#!/usr/bin/env -S python3\x0b-c1\nx = 1\n",
    "bin/rel": "#!bin/runner\n",
    "bin/relenv": "#!/usr/bin/env -S bin/runner\n",
    "bin/relenv2": "#!/usr/bin/env bin/runner\n",
    "scripts/py.py": "#!/usr/bin/env python3\nx = 1\n",
    "scripts/envs.py": "#!/usr/bin/env -S python3 -u\nx = 1\n",
    "scripts/req.js": "#!/usr/bin/env -S node --require=/tmp/x.js\n1\n",
    "scripts/perlw.pl": "#!/usr/bin/perl -w\n1;\n",
    "scripts/bashe.sh": "#!/bin/bash -e\necho x\n",
    "scripts/pyc.py": "#!/usr/bin/python3 -c\nx = 1\n",
    "scripts/exec_word.py": "#!/usr/bin/env python3\nexec_count = 1\n",
    // item 13: shims named like an interpreter with a wider suffix, or a wrapper or launcher in another case;
    // their bodies run nothing, so only the name rule can judge them
    "bin/python3.12t": "#!/bin/sh\n# shim\n",
    "bin/node-20": "#!/bin/sh\n# shim\n",
    "bin/Env": "#!/bin/sh\n# shim\n",
    "bin/Npx": "#!/bin/sh\n# shim\n",
  };
  for (const [p, body] of Object.entries(files)) writeFileSync(join(wt, p), body, { mode: 0o755 });
  // item 12: an interpreter binary copied in under another name, and one under an interpreter's name
  writeFileSync(join(wt, "bin", "x"), ELF, { mode: 0o755 });
  writeFileSync(join(wt, ".venv", "bin", "python"), ELF, { mode: 0o755 });
  writeFileSync(join(wt, "package.json"), JSON.stringify({ scripts: { lint: "eslint ." }, devDependencies: { tsx: "4.0.0", eslint: "8.57.0" } }));
  sh(wt, "git", "add", "-A");
  sh(wt, "git", "commit", "-qm", "base");
  const hash = (entry) => {
    writeFileSync(join(wt, ".pre-commit-config.yaml"), CFG(entry));
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "cfg", "--allow-empty");
    const r = spawnSync(PY, ["-I", HASHER, wt, "[]", "", scratch], { encoding: "utf8", env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const relay = JSON.parse(r.stdout);
    const fl = JSON.parse(readFileSync(relay.hashes.files.file, "utf8"));
    return { files: fl, bad: relay.hashes.suspicious };
  };
  return { wt, hash, done: () => rmSync(home, { recursive: true, force: true }) };
}

const SKIP = { skip: !HAVE_YAML && "PyYAML is not importable under python3 -I" };
const FLAG = (name, tok) => "interpreter " + name + ": flag outside the allowlist: " + tok;
const NOPROG = (name) => "interpreter " + name + ": no program file";
const NOTFILE = (name, tok) => "interpreter " + name + ": program is not a repo file: " + tok;
const TEXT = (name, tok) => "interpreter " + name + ": program text, not -f <file>: " + tok;
const WRAP = (name, tok) => "wrapper " + name + ": flag outside the allowlist: " + tok;
const SHELLWRAP = (name) => "wrapper " + name + ": runs its command through a shell, or in another root or cwd";
const MAKE = (tok) => "make: --eval or -E runs inline make code: " + tok;
const BINARY = (tok) => "repo executable binary as a command word: " + tok;
const DASH = (f, tok) => "repo script " + f + ": not run directly by a known non-shell interpreter, and the hook config gives it an argument: " + tok;
const ESC = (f) => "repo script " + f + ": its env -S string holds a backslash, a $ or whitespace other than space and tab";
const REL = (f) => "repo script " + f + ": its shebang names a relative interpreter path";
const NAMES = (f) => "repo script " + f + ": not run directly by a known non-shell interpreter, and the hook passes it the staged file names (pass_filenames is not false)";

// [entry, the finding it must give]; on 8.10.37 every entry passes but `xvfb-run -a python3 -cX` (a guard)
const REFUSED = [
  // item 1: sed's program text is code (the e command and the e flag of s run a shell command)
  ["sed -e1eid tools/x.py", FLAG("sed", "-e1eid")],
  ["sed -n -es/x/id/e tools/x.py", FLAG("sed", "-es/x/id/e")],
  ["sed --expression=1eid tools/x.py", FLAG("sed", "--expression=1eid")],
  ["gsed -e1eid tools/x.py", FLAG("gsed", "-e1eid")],
  ["sed mytool tools/x.py", TEXT("sed", "mytool")],
  ["sed tools/x.py", TEXT("sed", "tools/x.py")],
  ["sed -f mytool tools/x.py", NOTFILE("sed", "mytool")],
  // item 5: the word a launcher runs is checked even when a repo dir has its name (8.10.37 closed `npx tsx -e 1`;
  // a casefolded launcher shim starts a tool word too)
  ["bin/Npx tsx -e 1", FLAG("tsx", "-e")],
  // item 6: every interpreter word, not only the first
  ["mytool python3 tools/x.py ruby -e1", FLAG("ruby", "-e1")],
  ["python3 tools/x.py perl -e1", FLAG("perl", "-e1")],
  ["python3 -m tools.x ruby -e1", FLAG("ruby", "-e1")],
  ["perl scripts/x.sh python3 -cX", FLAG("python3", "-cX")],
  // item 7: python -m in a lenient hook resolves its module
  ["npm run lint -- python3 -m evil", "module evil"],
  ["npm run lint -- python3 -m", "module ?"],
  // items 8, 10c and 11c: interpreters
  ["ipython -cX", FLAG("ipython", "-cX")],
  ["pwsh -NoProfile -Command mytool", FLAG("pwsh", "-NoProfile")],
  ["tclsh mytool", NOTFILE("tclsh", "mytool")],
  ["R -e1", FLAG("R", "-e1")],
  ["R --vanilla mytool", NOTFILE("R", "mytool")],
  ["jruby -e1", FLAG("jruby", "-e1")],
  ["truffleruby -e1", FLAG("truffleruby", "-e1")],
  ["julia -e1", FLAG("julia", "-e1")],
  ["elixir -e1", FLAG("elixir", "-e1")],
  ["erl -noshell -eval mytool", FLAG("erl", "-noshell")],
  ["guile -c1", FLAG("guile", "-c1")],
  ["racket -e1", FLAG("racket", "-e1")],
  ["expect -c1", FLAG("expect", "-c1")],
  ["ghc -e1", FLAG("ghc", "-e1")],
  ["gdb -batch -ex mytool", FLAG("gdb", "-batch")],
  ["qjs -e1", FLAG("qjs", "-e1")],
  ["micropython -c1", FLAG("micropython", "-c1")],
  ["xonsh -c1", FLAG("xonsh", "-c1")],
  ["nu -c1", FLAG("nu", "-c1")],
  ["csh -cX", FLAG("csh", "-cX")],
  ["tcsh -cX", FLAG("tcsh", "-cX")],
  ["yash -cX", FLAG("yash", "-cX")],
  ["timeout 5 julia -e1", FLAG("julia", "-e1")],
  // make --eval and -E, in every form getopt takes
  ["make -E mytool", MAKE("-E")],
  ["make -Emytool", MAKE("-Emytool")],
  ["make -sE mytool", MAKE("-sE")],
  ['make "--eval=$(shell id)"', MAKE("--eval=$(shell id)")],
  ["make --eval mytool", MAKE("--eval")],
  ["make --ev=x", MAKE("--ev=x")],
  ["make --eva mytool", MAKE("--eva")],
  ["mytool make -E mytool", MAKE("-E")],
  // wrappers
  ["nix-shell --run mytool", SHELLWRAP("nix-shell")],
  ["runuser mytool", SHELLWRAP("runuser")],
  ["sg mytool mytool", SHELLWRAP("sg")],
  ["xvfb-run -s mytool python3 tools/x.py", WRAP("xvfb-run", "-s")],
  ["fakeroot -l mytool python3 tools/x.py", WRAP("fakeroot", "-l")],
  ["xvfb-run -a python3 -cX", FLAG("python3", "-cX")],
  // item 12: a repo text file is judged by what it runs
  ["bin/run -cX", DASH("bin/run", "-cX")],
  ["./bin/run -m evil", "module evil"],
  ["timeout 5 bin/run -cX", DASH("bin/run", "-cX")],
  ["bash bin/run -cX", DASH("bin/run", "-cX")],
  ["bin/fwd node -e 1", DASH("bin/fwd", "node")],
  ["bin/envrun -cX", DASH("bin/envrun", "-cX")],
  ["bin/timed --eval=1", DASH("bin/timed", "--eval=1")],
  ["scripts/req.js", FLAG("node", "--require=/tmp/x.js")],
  ["mytool scripts/req.js", FLAG("node", "--require=/tmp/x.js")],
  ["scripts/pyc.py", FLAG("python3", "-c")],
  ["bin/noshebang -cX", DASH("bin/noshebang", "-cX")],
  ["bin/lit --check", DASH("bin/lit", "--check")],
  // the 7 bypasses the two security reviews of 8.10.38 found in the exec-line model, all refused by the flag rule
  ["bin/shift tools/x.py -cX", DASH("bin/shift", "tools/x.py")],
  ["bin/setargs -cX", DASH("bin/setargs", "-cX")],
  ["bin/redirexec -cX", DASH("bin/redirexec", "-cX")],
  ["bin/noexec -cX", DASH("bin/noexec", "-cX")],
  ["bin/zshargv -cX", DASH("bin/zshargv", "-cX")],
  ["bin/argc -cX", DASH("bin/argc", "-cX")],
  ["bin/cont -cX", DASH("bin/cont", "-cX")],
  ["bin/indirect -cX", DASH("bin/indirect", "-cX")],
  ["bin/nicesh -cX", DASH("bin/nicesh", "-cX")],
  // a wrapper or launcher between env and the interpreter is no direct interpreter
  ["scripts/nicepy.py -cX", DASH("scripts/nicepy.py", "-cX")],
  ["scripts/uvpy.py --x", DASH("scripts/uvpy.py", "--x")],
  ["bin/fishargv -cX", DASH("bin/fishargv", "-cX")],
  ["bin/cshargv -cX", DASH("bin/cshargv", "-cX")],
  ["bin/unknown -cX", DASH("bin/unknown", "-cX")],
  ["csh bin/cshargv -cX", DASH("bin/cshargv", "-cX")],
  // the third review: a forwarded word that is no flag (`exec python3 "$@"` runs python3 <word>)
  ["bin/run tools/x.py", DASH("bin/run", "tools/x.py")],
  ["bin/lit tools/x.py", DASH("bin/lit", "tools/x.py")],
  ["bin/dyn tools/x.py", DASH("bin/dyn", "tools/x.py")],
  ["bin/noshebang tools/x.py", DASH("bin/noshebang", "tools/x.py")],
  ["bin/fwd python3 tools/x.py", DASH("bin/fwd", "python3")],
  ["bash bin/run tools/x.py", DASH("bin/run", "tools/x.py")],
  // review of #196 (1): a shim, an interpreter-named binary or a bare interpreter name as another interpreter's
  // program is still judged by its name (8.10.37 refused these)
  ["tclsh bin/python -cX", FLAG("python", "-cX")],
  ["guile bin/fish --expression=1eid", FLAG("fish", "--expression=1eid")],
  ["gdb bin/python --eval-command=!id", FLAG("gdb", "--eval-command=!id")],
  ["R bin/python --file=/tmp/x", FLAG("R", "--file=/tmp/x")],
  ["tclsh .venv/bin/python -cX", FLAG("python", "-cX")],
  ["python3 bin/node-20 -e 1", FLAG("node-20", "-e")],
  ["julia bin/python3.12t -cX", FLAG("python3.12t", "-cX")],
  ["awk -f bin/python -cX", FLAG("awk", "-cX")],
  // review of #196 (2): sed, gdb, ghc and R read options after their operands
  ["sed -f scripts/x.sed tools/x.py -e1eid", FLAG("sed", "-e1eid")],
  ["sed -f scripts/x.sed tools/x.py --expression=1eid", FLAG("sed", "--expression=1eid")],
  ["sed -f scripts/x.sed tools/x.py -ne", FLAG("sed", "-ne")],
  ["sed -f scripts/x.sed tools/x.py -f /tmp/x", NOTFILE("sed", "/tmp/x")],
  ["gdb tools/x.py -ex=!id", FLAG("gdb", "-ex=!id")],
  ["ghc tools/x.py -emain", FLAG("ghc", "-emain")],
  ["R tools/x.py -e1", FLAG("R", "-e1")],
  // R ends its options only at --args, and ghc and ghci never: `--` is no terminator for them
  ["R tools/x.py -- -e1", FLAG("R", "--")],
  ["ghc tools/x.py -- -emain", FLAG("ghc", "--")],
  ["ghci tools/x.py -- -e1", FLAG("ghci", "--")],
  // review of #196 (3, 4): env -S escapes, and a relative shebang interpreter (not frozen)
  ["scripts/esc.py", ESC("scripts/esc.py")],
  ["scripts/var.py", ESC("scripts/var.py")],
  ["scripts/vt.py", ESC("scripts/vt.py")],
  ["bin/rel", REL("bin/rel")],
  ["bin/relenv", REL("bin/relenv")],
  ["bin/relenv2", REL("bin/relenv2")],
  // security review of f5a69bb: an interpreter's program word (also a -f program, also behind a wrapper) keeps its
  // shebang and content judging; only the command-position rule is off for it
  ["env python3 scripts/req.js", FLAG("node", "--require=/tmp/x.js")],
  ["timeout 5 python3 bin/rel", REL("bin/rel")],
  ["python3 bin/relenv", REL("bin/relenv")],
  ["awk -f scripts/req.js", FLAG("node", "--require=/tmp/x.js")],
  ["env awk -f bin/rel", REL("bin/rel")],
  // item 12: a repo executable binary under a name that is no interpreter's
  ["bin/x -cX", BINARY("bin/x")],
  ["./bin/x tools/x.py", BINARY("./bin/x")],
  ["timeout 5 bin/x tools/x.py", BINARY("bin/x")],
  // item 13: a wider shim suffix, and casefolded wrapper and launcher shims
  ["bin/python3.12t -cX", FLAG("python3.12t", "-cX")],
  ["bin/node-20 -e 1", FLAG("node-20", "-e")],
  ['bin/Env "-Spython3 -c 1"', WRAP("env", "-Spython3 -c 1")],
  ["bin/Npx --package=x eslint", "launcher npx: flag outside the allowlist: --package=x"],
];

const PASSED = [
  ["sed -f scripts/x.sed tools/x.py", ["scripts/x.sed", "tools/x.py"]],
  ["sed -n -f scripts/x.sed tools/x.py", ["scripts/x.sed", "tools/x.py"]],
  ["sed -i -f scripts/x.sed tools/x.py", ["scripts/x.sed", "tools/x.py"]],
  ["sed -E -f scripts/x.sed -f scripts/x.sed tools/x.py", ["scripts/x.sed", "tools/x.py"]],
  ["python3 tools/x.py --check", ["tools/x.py"]],
  ["python3 tools/x.py tools/x.py", ["tools/x.py"]],
  ["npm run lint -- python3 -m tools.x", ["tools/x.py"]],
  ["npm run lint -- --fix", []],
  // the words after a launcher's tool word are its arguments: a repo dir there is a path (5.0.5)
  ["npm run lint -- tsx", []],
  ["uv run tsx scripts/x.sh", ["scripts/x.sh"]],
  ["make", []],
  ["make -j4 -k tools", ["tools/x.py"]],
  ["make -C tools", ["tools/x.py"]],
  ["./scripts/py.py", ["scripts/py.py"]],
  ["scripts/py.py --check", ["scripts/py.py"]],
  ["python3 scripts/py.py", ["scripts/py.py"]],
  ["scripts/envs.py", ["scripts/envs.py"]],
  ["scripts/perlw.pl", ["scripts/perlw.pl"]],
  ["scripts/bashe.sh", ["scripts/bashe.sh"]],
  ["scripts/exec_word.py", ["scripts/exec_word.py"]],
  ["mytool scripts/py.py tools/x.py", ["scripts/py.py", "tools/x.py"]],
  ["scripts/py.py -v --check", ["scripts/py.py"]],
  ["scripts/envs.py --check", ["scripts/envs.py"]],
  ["mytool bin/run --check", ["bin/run"]],
  ["sed --file=scripts/x.sed tools/x.py", ["scripts/x.sed", "tools/x.py"]],
  ["sed -f scripts/x.sed tools/x.py -n", ["scripts/x.sed", "tools/x.py"]],
  ["sed -f scripts/x.sed tools/x.py -- -e1", ["scripts/x.sed", "tools/x.py"]],
  ["R tools/x.py --vanilla", ["tools/x.py"]],
  ["R tools/x.py --args -e1", ["tools/x.py"]],
  // delta review of #196: an interpreter's program after a wrapper is no command-position script
  ["env python3 tools/x.py --check", ["tools/x.py"]],
  ["timeout 60 python3 tools/x.py -v", ["tools/x.py"]],
  ["nice node tools/x.py -v", ["tools/x.py"]],
  ["env python3 bin/x", ["bin/x"]],
  ["gdb tools/x.py", ["tools/x.py"]],
  ["bin/run", ["bin/run"]],
  ["bin/sete", ["bin/sete"]],
  ["bin/fishplain", ["bin/fishplain"]],
  ["bin/redir", ["bin/redir"]],
  ["bash scripts/x.sh", ["scripts/x.sh"]],
  ["mytool bin/x", ["bin/x"]],
  [".venv/bin/python tools/x.py", [".venv/bin/python", "tools/x.py"]],
  ["xvfb-run -a python3 tools/x.py", ["tools/x.py"]],
  ["fakeroot -u python3 tools/x.py", ["tools/x.py"]],
];

test("8.10.38 #223: every new inline-code form stops the freeze, and the finding names it", () => {
  const f = repo();
  try {
    const miss = [];
    for (const [entry, finding] of REFUSED) {
      const bad = f.hash(entry).bad;
      if (!(bad.every((x) => x.startsWith("unresolvable local hook h: ")) && bad.some((x) => x === "unresolvable local hook h: " + finding)))
        miss.push(entry + " -> " + JSON.stringify(bad));
    }
    assert.deepEqual(miss, []);
  } finally {
    f.done();
  }
});

test("8.10.38 #223: a hook that runs only frozen code resolves, and its files are frozen", () => {
  const f = repo();
  try {
    const miss = [];
    for (const [entry, frozen] of PASSED) {
      const o = f.hash(entry);
      if (o.bad.length) miss.push(entry + " -> " + JSON.stringify(o.bad));
      for (const k of frozen) if (!(o.files[k] && o.files[k] !== "MISSING")) miss.push(entry + ": " + k + " is not frozen");
    }
    assert.deepEqual(miss, []);
  } finally {
    f.done();
  }
});

test("8.10.38 #223: the same forms stop the freeze inside an sh -c payload", SKIP, () => {
  const f = repo();
  try {
    for (const [cmd, finding] of [
      ["sed -e1eid tools/x.py", FLAG("sed", "-e1eid")],
      ["git status; exec python3 tools/x.py perl -e1", FLAG("perl", "-e1")],
      ["make -E mytool", MAKE("-E")],
      ["exec bin/run -cX", DASH("bin/run", "-cX")],
      ["exec bin/x tools/x.py", BINARY("bin/x")],
      ["ipython -cX", FLAG("ipython", "-cX")],
    ]) {
      const bad = f.hash(SHC(cmd)).bad;
      assert.ok(bad.some((x) => x === "unresolvable local hook h: " + finding), cmd + ": no finding " + JSON.stringify(finding) + ": " + JSON.stringify(bad));
    }
    const o = f.hash(SHC("sed -f scripts/x.sed tools/x.py && exec bin/run"));
    assert.deepEqual(o.bad, []);
    for (const k of ["scripts/x.sed", "bin/run", "tools/x.py"]) assert.ok(o.files[k] && o.files[k] !== "MISSING", k);
  } finally {
    f.done();
  }
});

// a hook with pass_filenames on (the pre-commit default) gives a script the staged file names
function hashPF(f, entry) {
  writeFileSync(join(f.wt, ".pre-commit-config.yaml"), CFG(entry, true));
  sh(f.wt, "git", "add", "-A");
  sh(f.wt, "git", "commit", "-qm", "cfg", "--allow-empty");
  const r = spawnSync(PY, ["-I", HASHER, f.wt, "[]", "", join(f.wt, "..", "scratch")], { encoding: "utf8", env: ENV });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).hashes.suspicious;
}

test("8.10.38 #223 third review: the staged file names reach a script that no direct interpreter runs", SKIP, () => {
  const f = repo();
  try {
    // `exec python3 "$@"` with pass_filenames on runs python3 <staged file>: unfrozen code with no config argument
    for (const e of ["bin/run", "bash bin/run", "bin/noshebang", "scripts/nicepy.py"])
      assert.ok(hashPF(f, e).includes("unresolvable local hook h: " + NAMES(e.split(" ").pop())), e);
    // a direct interpreter's script gets the names in its own argv, and an interpreter's program file too, also
    // behind a wrapper (delta review of #196)
    assert.deepEqual(hashPF(f, "scripts/py.py"), []);
    assert.deepEqual(hashPF(f, "python3 tools/x.py"), []);
    for (const e of ["env python3 tools/x.py", "timeout 60 python3 tools/x.py", "nice node tools/x.py"]) assert.deepEqual(hashPF(f, e), [], e);
  } finally {
    f.done();
  }
});

function gitMap(f) {
  const r = spawnSync(PY, ["-I", HASHER, f.wt, "[]", "", join(f.wt, "..", "scratch")], { encoding: "utf8", env: ENV });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(readFileSync(JSON.parse(r.stdout).hashes.git.file, "utf8"));
}

test("8.10.38 #223 third review: the root names that start with - are in the git map, from the index and the worktree", () => {
  const f = repo();
  try {
    writeFileSync(join(f.wt, ".pre-commit-config.yaml"), CFG("python3 tools/x.py"));
    sh(f.wt, "git", "add", "-A");
    sh(f.wt, "git", "commit", "-qm", "cfg");
    const base = gitMap(f);
    assert.equal(base["root-dash-names"], undefined, "no key while no root name starts with -");
    // a worktree file
    writeFileSync(join(f.wt, "-cX"), "x\n");
    const a = gitMap(f)["root-dash-names"];
    assert.ok(a, "a root file named -cX is in the git map");
    // staged, then gone from the worktree: still named by the index
    sh(f.wt, "git", "add", "--", "./-cX");
    rmSync(join(f.wt, "-cX"));
    assert.equal(gitMap(f)["root-dash-names"], a);
    // a second one is a change
    mkdirSync(join(f.wt, "-x"));
    writeFileSync(join(f.wt, "-x", "a"), "a\n");
    const b = gitMap(f)["root-dash-names"];
    assert.notEqual(b, a);
    // review of #196: a gitignored name is never staged, so it is no change
    writeFileSync(join(f.wt, ".gitignore"), "/-ign\n");
    sh(f.wt, "git", "add", ".gitignore");
    writeFileSync(join(f.wt, "-ign"), "x\n");
    assert.equal(gitMap(f)["root-dash-names"], b);
  } finally {
    f.done();
  }
});
