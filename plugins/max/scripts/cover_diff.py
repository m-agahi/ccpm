
# resource caps (3.1.0): every embedded program bounds its own address space
# and CPU time, and git's children are tuned to stay inside them
import os as _o, resource as _r
for _k, _v in ((_r.RLIMIT_AS, 1 << 30), (_r.RLIMIT_CPU, 300)):
    _h = _r.getrlimit(_k)[1]
    _r.setrlimit(_k, (_v if _h == _r.RLIM_INFINITY else min(_v, _h), _h))
_o.environ['MALLOC_ARENA_MAX'] = '2'
# 6.0.0 security review: git never reads refs/replace/* objects in place of sealed ids
_o.environ['GIT_NO_REPLACE_OBJECTS'] = '1'
_n = int(_o.environ.get('GIT_CONFIG_COUNT') or 0)
for _i, _kv in enumerate((('core.packedGitWindowSize', '32m'), ('core.packedGitLimit', '256m'), ('core.bigFileThreshold', '16m'), ('pack.threads', '1'))):
    _o.environ['GIT_CONFIG_KEY_%d' % (_n + _i)], _o.environ['GIT_CONFIG_VALUE_%d' % (_n + _i)] = _kv
_o.environ['GIT_CONFIG_COUNT'] = str(_n + 4)
_RAW_PATH = _o.environ.get('PATH', '')
def clean_path(inside=()):
    # PATH for children: absolute entries only, none inside the given dirs
    keep = []
    for e in _RAW_PATH.split(':'):
        if not e or not _o.path.isabs(e):
            continue
        r = _o.path.realpath(e)
        if any(r == _o.path.realpath(d) or r.startswith(_o.path.realpath(d).rstrip('/') + '/') for d in inside):
            continue
        keep.append(e)
    return ':'.join(keep)
_o.environ['PATH'] = clean_path()
# fleet 4.0.0 (1993): the program hashes its own file. The workflow compares
# the name and the sha256 with the shipped copy; a pasted or re-typed copy
# has no file and prints nulls.
import hashlib as _hl
try:
    with open(globals()['__file__'], 'rb') as _fh:
        _PROG = {'name': _o.path.basename(_fh.name)[:-3], 'sha256': _hl.sha256(_fh.read(1 << 22)).hexdigest()}
except Exception:
    _PROG = {'name': None, 'sha256': None}
# FLEET_GITDIR_BEGIN
# 8.10.27 (yaadgaar #201): the worktree's .git must name the worktree's own git dir. Every program that runs git
# in a worktree calls fleet_gitdir(<worktree>) before its first git call; this block is the same in each of them
# (tests/v81027_gitdir.test.mjs). A role agent can write <worktree>/.git, and a gitdir: line that names another
# repo turns every later git read to that repo. The git env vars that override the .git file are dropped first.
# <worktree>/.git is lstat'ed: a symlink, or anything but a real dir or a regular file, is refused.
# - A fleet worktree <repo>/.claude/worktrees/fleet-<key>/<leaf>, <leaf> main or replan-<n> (the re-plan worktree):
#   .git is a regular file whose gitdir: line names the dir git reads (--absolute-git-dir), <common>/worktrees/
#   <leaf>[N] (git adds N when the name is taken), whose
#   gitdir file names <worktree>/.git back and whose commondir is <common>, the repo's common git dir (<repo>/.git
#   when that is a real dir, else what git reads in <repo>, which is outside the worktree).
# - Any other path (a main checkout): .git must be a real dir, and git must read it. A .git file outside the fleet
#   layout is refused (no trusted repo root names its common dir).
# A mismatch exits 3 with "fleet gitdir check:" on stderr, before any other git call (fail closed). The checked
# dir is bound: every later git call in <worktree> goes through fleet_git_c(<worktree>), which passes
# --git-dir=<checked dir> --work-tree=<worktree> -C <worktree>, so git never reads <worktree>/.git again.
def fleet_gitdir(wt):
    import os as o, re as e, stat as st, subprocess as sp, sys as y
    for k in ('GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE'):
        o.environ.pop(k, None)
    def fail(why):
        y.stderr.write('fleet gitdir check: ' + why + '\n')
        y.exit(3)
    def git(at, *a):
        r = sp.run(['git', '-c', 'core.fsmonitor=false', '-C', at, 'rev-parse'] + list(a), capture_output=True, stdin=sp.DEVNULL, timeout=60)
        if r.returncode != 0 or not r.stdout.strip():
            fail('git rev-parse ' + ' '.join(a) + ' failed in ' + at)
        return o.path.realpath(r.stdout.decode('utf-8', 'surrogateescape').strip())
    def read(path):
        try:
            with open(path, 'rb') as fh:
                return fh.read(1 << 16).decode('utf-8', 'surrogateescape').strip()
        except OSError:
            return ''
    def back(gd, name):
        t = read(o.path.join(gd, name))
        return o.path.realpath(o.path.join(gd, t)) if t else None
    p = o.path.normpath(o.path.abspath(wt))
    real = o.path.realpath(p)
    dot = o.path.join(real, '.git')
    try:
        mode = o.lstat(dot).st_mode
    except OSError:
        fail(p + ' has no .git')
    if not (st.S_ISDIR(mode) or st.S_ISREG(mode)):
        fail(p + '/.git is not a real dir or a regular file')
    gd = git(p, '--absolute-git-dir')
    m = e.fullmatch(r'(/.*)/\.claude/worktrees/fleet-[^/]+/(main|replan-[0-9]+)', p)
    if m:
        rg = o.path.join(m.group(1), '.git')
        common = o.path.realpath(rg) if o.path.isdir(rg) and not o.path.islink(rg) else git(m.group(1), '--path-format=absolute', '--git-common-dir')
        t = read(dot) if st.S_ISREG(mode) else ''
        named = o.path.realpath(o.path.join(real, t[7:].strip())) if t.startswith('gitdir:') and '\n' not in t else None
        ok = (named == gd and o.path.dirname(gd) == o.path.join(common, 'worktrees') and e.fullmatch(e.escape(m.group(2)) + r'[0-9]*', o.path.basename(gd))
              and back(gd, 'commondir') == common and back(gd, 'gitdir') == dot)
    else:
        ok = st.S_ISDIR(mode) and gd == dot
    if not ok:
        fail(p + "'s .git names " + gd + ', not its own git dir')
    fleet_gitdir.bound = (p, gd)
    return gd
def fleet_git_c(cwd):
    # the -C part of a git call: in the checked worktree, its checked git dir and work tree too
    import os as o
    b = getattr(fleet_gitdir, 'bound', None)
    if b and o.path.normpath(o.path.abspath(cwd)) == b[0]:
        return ['--git-dir=' + b[1], '--work-tree=' + b[0], '-C', cwd]
    return ['-C', cwd]
# FLEET_GITDIR_END
# fleet 8.0.0 (G2, ADR-1316): the coverage gate. Args: <worktree> <base> <tree> <test_cmd> <env json> <exclude json>.
# A throwaway detached worktree <dirname(worktree)>/scratch/copy-* at <base> with the judged <tree>
# read in (read-tree -u --reset; the main worktree is never touched). The test_cmd (a pytest
# shape only, <paths> dropped) runs once plain (red: once more at <base>, not_run either way, "tree
# red, base green" when the base is green) and once under the coverage
# module with this program's own rcfile (no repo omit list, no pragma exclusion), within one
# 540 s deadline (hit: partial). Findings: the added lines of the changed .py files (git diff
# -U0 <base> <tree>, the <exclude> paths aside) the run did not execute; a changed file the
# report lacks counts every added line that is not blank or a comment. Prints {status: ran|
# partial|not_run, reason, findings: [{path, lines}], args}. No coverage tool: not_run. A tool
# that errors after a good probe and a green baseline: a non-zero exit (the workflow retries
# once, then stops at gate gates). The child runs with the caps lifted, in its own process
# group, behind the PATH guard of scratch_copy.py run (no terraform-family name resolves
# other than on the agent PATH).
# 8.1.0 (#75): every test run is a sandbox.py run (bwrap; no network, HOME and the worktree hidden), each in a
# fresh sandbox (the copy a fresh overlay each time); the coverage data dir is writable in the run step only,
# the report dir in the json step only; the base re-run follows a reset of the test database. No sandbox (no
# bwrap, a failed self-check, sandbox.py off its pin): not_run "sandbox unavailable: ...", no test run.
# 8.9.7 (#110, option a): an optional 7th arg <tier>, the python coverage row of the digest-checked gate census
# (gate_tools.py) the workflow passes. When it is exactly UV_TIER, a bare pytest or a python -m pytest test_cmd runs
# coverage as `uv run --frozen coverage` (no uv on PATH: not_run); a uv run test_cmd keeps its own flags, and any
# other tier value, or none, keeps the shapes below.
# Review of #123 (Max: option B, an honest-coder gate): uv resolves coverage from the judged tree's uv.lock and
# pyproject, which the coder writes; like conftest tampering this is an accepted residual (ADR-1152, ADR-1325,
# ADR-1365). One accident guard: the judged uv.lock must still pin coverage from PyPI (else not_run "uv tier
# refused: ..."). It checks the judged lock only: on the new uv path the coverage that runs comes from the base
# lock (below), so the guard does not pick it. Every uv run on the uv tier (a uv run test_cmd's too) gets
# UV_NO_CONFIG=1.
# Review of #123 (F1, Max: prefill the cache from the base lock): the gate's UV_CACHE_DIR is fresh per run and the
# sandbox has no network, so on the new uv path this program first fills UV_CACHE_DIR and UV_PROJECT_ENVIRONMENT
# outside the sandbox from the plan BASE's pyproject.toml and uv.lock (git objects copied to its own work dir,
# never the judged tree): `uv sync --frozen --no-install-project --no-build --all-extras --all-groups --verbose
# --project <that dir>`, argv only, at most 300 s (wheels only; no tree code runs; every extra and group, so a
# coverage or pytest in a test extra or group is there too). Security review of 2ea5feb: that uv comes from the
# agent PATH with no worktree or scratch entry (clean_path), and its env drops every UV_*, VIRTUAL_ENV, PYTHON* and
# RUST_LOG var but the two gate dirs (outside the worktree and the copy), with UV_PYTHON=this interpreter,
# UV_PYTHON_DOWNLOADS=never and UV_NO_CONFIG=1. Review of 9e23242 (M1): uv still walks up from the work dir, and an
# ancestor pyproject.toml whose [tool.uv.workspace] matches it would be the workspace root, with that root's
# uv.lock read in place of the base's. So the prefill counts only when uv's --verbose log shows the base project
# was its own root (ws_refusal); else not_run. A failed prefill: not_run. Review of c22baa9 (L-A): a refused or
# failed sync first deletes UV_CACHE_DIR and UV_PROJECT_ENVIRONMENT (wipe), since other roles share that cache. Inside
# the sandbox coverage runs in that venv as `uv run --frozen --offline --no-sync coverage` (uv run has no
# --no-install-project, and a sync inside would not outlive its fresh sandbox): the judged lock is not installed.
# A failed probe there is not_run, and so is a red coverage run after a green plain baseline (the judged lock
# needs packages the base lock does not provide, or the venv and the host test env differ), never an error.
# 9.0.14 (yaadgaar #249, child B of #146): a Rust branch. A `cargo test` test_cmd (allowlisted arguments only) in a repo with a
# Cargo.toml at the root of the judged tree runs `cargo llvm-cov` instead of the pytest shapes (rust_gate, defined before the
# argv parse). One host `cargo fetch --locked` of the plan base files (cwd /, a base copy outside the worktree and the copy,
# every .cargo entry and root toolchain file removed) fills a per-run cargo home; the sandboxed runs are offline with an env
# built from nothing. The added lines of changed production .rs files whose lcov counts are all 0 are findings. No Cargo.lock
# at the plan base, no cargo, cargo-llvm-cov or rustc, or a toolchain with no llvm-tools component: not_run (nothing is installed).
# A changed .rs file with no lcov record and no fn token in its raw text is not executable (no finding); any fn token fails closed.
import hashlib, json, os, re, shlex, shutil, signal, subprocess, sys, tempfile, time
DEADLINE, CAP = 540, 400
SANDBOX_SHA256 = '4482a811650c97dd3f20f486329e2397893054324110fcdf75ac4a4c064d223b'
UV_TIER = 'uv run --frozen coverage'
UV_HEAD = ['uv', 'run', '--frozen', '--offline', '--no-sync', 'coverage']
PYPI = {'registry': 'https://pypi.org/simple'}
SBX = os.path.join(os.path.dirname(os.path.realpath(__file__)), 'sandbox.py')
# the python -m pytest shape's coverage launcher: coverage from the interpreter (-I: no cwd) or a PYTHONPATH dir
# outside the copy, then the PYTHONPATH dirs in the copy for the tests
LAUNCH = ("import os, sys\nsys.argv[0] = 'coverage'\nc = os.getcwd()\n"
          "pp = [os.path.abspath(p) for p in os.environ.get('PYTHONPATH', '').split(os.pathsep) if p]\n"
          "out = [p for p in pp if p != c and not p.startswith(c + os.sep)]\nsys.path[:0] = out\nimport coverage\n"
          "sys.path[:0] = [p for p in pp if p not in out]\n"
          "sys.dont_write_bytecode = sys.dont_write_bytecode or bool(os.environ.get('PYTHONDONTWRITEBYTECODE'))\n"
          "import runpy\nrunpy.run_module('coverage', run_name='__main__', alter_sys=True)\n")
# security review: no attributes file, no system attributes, and every diff as text with no
# textconv or external driver, so no git attribute (binary, -diff, a diff driver) hides a line
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'core.attributesFile=/dev/null']
D = ['--text', '--no-textconv', '--no-ext-diff', '--no-renames', '--no-color']
CODE = ('.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.go', '.rs', '.sh', '.bash', '.rb', '.java', '.kt', '.c', '.h', '.cc', '.cpp', '.php', '.pl', '.lua', '.swift', '.scala', '.cs')
REFUSED = {'terraform', 'tofu', 'tfp', 'terragrunt', 'digger', 'atlantis'}
os.environ['GIT_TERMINAL_PROMPT'] = '0'
os.environ['GIT_ATTR_NOSYSTEM'] = '1'
# G7b: a changed name is never a pathspec (`:(glob)*.py`, `a[1].py`); the test child gets the old value
_LIT = os.environ.get('GIT_LITERAL_PATHSPECS')
os.environ['GIT_LITERAL_PATHSPECS'] = '1'
def show(o):
    # a name that is not UTF-8 holds surrogates (os.fsdecode): shown as \\x.. escapes, never merged
    if isinstance(o, str):
        return os.fsencode(o).decode('utf-8', 'backslashreplace')
    if isinstance(o, list):
        return [show(x) for x in o]
    if isinstance(o, dict):
        return {k: show(v) for k, v in o.items()}
    return o
start = time.monotonic()
left = lambda: DEADLINE - (time.monotonic() - start)
def emit(status, reason, findings=()):
    out = {'status': status, 'reason': show(reason), 'findings': show(list(findings)), 'args': sys.argv[1:], 'program': _PROG}
    out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
def git(cwd, *a):
    r = subprocess.run(G + fleet_git_c(cwd) + list(a), capture_output=True, stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        sys.exit('git ' + ' '.join(a[:2]) + ' failed: ' + r.stderr.decode('utf-8', 'replace')[-1000:])
    return r.stdout
def lift():
    # the repo's own commands are not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
class Late(Exception):
    pass
def common_dir(wt):
    # 8.10.29 (#221): the common git dir, read through the bound git (fleet_git_c: --git-dir=<checked dir>), for the
    # spec's "common" field: sandbox.py runs no git of its own, so it never reads <worktree>/.git a second time
    r = subprocess.run(['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt), 'rev-parse', '--path-format=absolute', '--git-common-dir'], capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    p = r.stdout.decode('utf-8', 'surrogateescape').strip()
    if r.returncode != 0 or not os.path.isabs(p) or not os.path.isdir(p):
        emit('not_run', 'sandbox unavailable: no git common dir for the worktree')
    return os.path.realpath(p)
def helper(mode, spec):
    # sandbox.py <mode> <spec> (the result file it writes, or None); the bytes must match the pin
    try:
        with open(SBX, 'rb') as fh:
            ok = hashlib.sha256(fh.read()).hexdigest() == SANDBOX_SHA256
    except OSError:
        ok = False
    if not ok:
        emit('not_run', 'sandbox unavailable: sandbox.py does not hash to its pinned sha256')
    spec = dict(spec, worktree=wt, common=common_dir(wt), result=os.path.join(work, 'res.json'))
    if os.path.lexists(spec['result']):
        os.unlink(spec['result'])
    with open(os.path.join(work, 'spec.json'), 'w') as fh:
        json.dump(spec, fh)
    return [sys.executable, '-I', SBX, mode, os.path.join(work, 'spec.json')], spec['result']
def result(f):
    try:
        with open(f) as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None
def dbsnap(env):
    # 8.1.0 review (M1): the databases before the tree run; the reset drops one the tree run made
    cmd, res = helper('dbsnap', {'env': env})
    try:
        subprocess.run(cmd, env=os.environ, stdin=subprocess.DEVNULL, capture_output=True, preexec_fn=lift, timeout=max(1, left()))
    except subprocess.TimeoutExpired:
        return None
    r = result(res)
    return r.get('names') if r and r.get('ok') else None
checked = []
def run(argv, cwd, env, log, rw=(), ro=()):
    # the exit code and the output tail; the whole process group dies at the deadline
    if left() <= 1:
        raise Late()
    cmd, res = helper('run', {'cwd': cwd, 'copy': tmp, 'argv': argv, 'env': env, 'rw': list(rw), 'ro': list(ro), 'git': True, 'check': not checked})
    with open(log, 'wb') as fh:
        try:
            p = subprocess.Popen(cmd, env=os.environ, stdin=subprocess.DEVNULL, stdout=fh, stderr=subprocess.STDOUT, preexec_fn=lift, start_new_session=True)
        except OSError as e:
            return 127, str(e)
        try:
            code = p.wait(timeout=left())
        except subprocess.TimeoutExpired:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass
            p.wait()
            raise Late()
    r = result(res)
    if not r or not r.get('started'):
        emit('not_run', 'sandbox unavailable: ' + (r['reason'] if r else 'sandbox.py gave no result (exit %d)' % code))
    checked.append(1)
    with open(log, 'rb') as fh:
        return r['exit'], fh.read()[-2000:].decode('utf-8', 'replace')
# 9.0.14 (yaadgaar #249): the Rust branch. A cargo test test_cmd in a repo with a Cargo.toml at its root runs here instead
# of the pytest shapes below (the code under the markers further down and the pytest path do not change).
def rust_blob(rev, n):
    # (mode, bytes) of a root path of a tree; None when absent or not a blob; the bytes are None over 16 MiB
    r = subprocess.run(G + [*fleet_git_c(wt), 'ls-tree', '-z', rev, '--', n], capture_output=True, stdin=subprocess.DEVNULL)
    m = re.match(rb'(\d+) blob ([0-9a-f]{40,64})\t', r.stdout) if r.returncode == 0 else None
    if not m:
        return None
    z = subprocess.run(G + [*fleet_git_c(wt), 'cat-file', '-s', m.group(2).decode()], capture_output=True, stdin=subprocess.DEVNULL)
    if z.returncode != 0 or not z.stdout.strip().isdigit():
        return None
    if int(z.stdout) > 16777216:
        return (m.group(1), None)
    r = subprocess.run(G + [*fleet_git_c(wt), 'cat-file', 'blob', m.group(2).decode()], capture_output=True, stdin=subprocess.DEVNULL)
    return (m.group(1), r.stdout) if r.returncode == 0 else None
def rust_args(t):
    # the first token of the cargo test arguments outside the allowlist, else None
    i = 0
    while i < len(t) and t[i] != '--':
        if t[i] in ('--lib', '--tests', '--all-features', '--workspace', '-q'):
            i += 1
        elif t[i] in ('--test', '-p', '--package'):
            if i + 1 >= len(t):
                return t[i]
            if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}', t[i + 1]):
                return t[i + 1]
            i += 2
        else:
            return t[i]
    for x in t[i + 1:]:
        if x != '--exact' and not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_:]{0,255}', x):
            return x
    return None
def rust_rustup_home():
    # the one RUSTUP_HOME rule of every call: the program's own value, else <HOME>/.rustup; only an absolute existing dir
    v = os.environ.get('RUSTUP_HOME') or os.path.join(os.environ.get('HOME', ''), '.rustup')
    return v if os.path.isabs(v) and os.path.isdir(v) else None
def rust_toolchain(rev):
    # (channel or None, the refused file name or None): rust-toolchain.toml first, then the one-line rust-toolchain
    chan = None
    for name in ('rust-toolchain.toml', 'rust-toolchain'):
        b = rust_blob(rev, name)
        if b is None:
            continue
        if b[0] not in (b'100644', b'100755') or b[1] is None:
            return None, name
        try:
            # as clippy_check.py: a one-line plain channel in rust-toolchain, else the TOML form (no path key)
            c = b[1].decode('utf-8').strip()
            if name.endswith('.toml') or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}', c):
                import tomllib
                t = tomllib.loads(b[1].decode('utf-8')).get('toolchain')
                c = t.get('channel') if isinstance(t, dict) and 'path' not in t else None
        except Exception:
            c = None
        if not isinstance(c, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}', c):
            return None, name
        chan = chan or c
    return chan, None
def rust_strip(d):
    # every .cargo entry at any depth and the root toolchain files: repo config never steers a cargo call
    for root, dirs, files in os.walk(d):
        for n in dirs + files:
            p = os.path.join(root, n)
            if n == '.cargo':
                shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.unlink(p)
        dirs[:] = [x for x in dirs if x != '.cargo']
    for n in ('rust-toolchain.toml', 'rust-toolchain'):
        p = os.path.join(d, n)
        if os.path.isdir(p) and not os.path.islink(p):
            shutil.rmtree(p)
        elif os.path.lexists(p):
            os.unlink(p)
def rust_lcov(text, root):
    # {path relative to root: {line: summed count}} of the lcov records under root; any other path is ignored
    root, got, cur = os.path.realpath(root), {}, None
    for ln in text.split('\n'):
        ln = ln.strip()
        if ln.startswith('SF:'):
            p = os.path.realpath(os.path.join(root, ln[3:]))
            cur = os.path.relpath(p, root) if p.startswith(root + '/') else None
            if cur is not None:
                got.setdefault(cur, {})
        elif ln.startswith('DA:') and cur is not None:
            f = ln[3:].split(',')
            try:
                l, c = int(f[0]), int(f[1])
            except (ValueError, IndexError):
                continue
            got[cur][l] = got[cur].get(l, 0) + max(c, 0)
    return got
started = []
# review B2: whole-line forms of a bare attribute, a use item, a mod header and an extern crate item (no code after them)
QUIET = (r'#!?\[[^\[\]]*(\[[^\[\]]*\][^\[\]]*)*\]', r'(pub(\([^)]*\))?\s+)?use\s[^;{}]*(\{[^;]*\})?[^;]*;',
         r'(pub(\([^)]*\))?\s+)?mod\s+\w+\s*(;|\{)', r'extern\s+crate\s+\w+(\s+as\s+\w+)?\s*;')
def rust_gate(argv, cmd):
    global work, tmp
    if rust_blob(tree, 'Cargo.toml') is None:
        emit('not_run', 'unsupported: the coverage gate runs a pytest test_cmd only (got ' + cmd + ')')
    if argv[:2] != ['cargo', 'test']:
        emit('not_run', 'unsupported: the coverage gate runs only a cargo test test_cmd in a Rust repo (Cargo.toml at the root) (got ' + cmd + ')')
    bad = rust_args(argv[2:])
    if bad is not None:
        emit('not_run', 'unsupported: cargo test argument ' + bad + ' (allowed: --lib, --tests, --all-features, --workspace, -q, --test <name>, -p <name>, --package <name>, then -- with test names and --exact)')
    if any(os.path.basename(x) in REFUSED for x in argv):
        sys.exit('refusing a terraform-family program in test_cmd')
    lock = rust_blob(base, 'Cargo.lock')
    if lock is None or lock[1] is None:
        emit('not_run', 'no Cargo.lock at the plan base (a Cargo.lock under 16 MiB is needed: the locked fetch reads it)')
    scratch = os.path.join(os.path.realpath(os.path.dirname(os.path.realpath(wt))), 'scratch')
    path = host_path = clean_path((wt, scratch))
    if 'PATH' in env_in:
        ents = [e for e in env_in.pop('PATH').split(':') if e]
        if not all(os.path.isabs(e) for e in ents) or any(os.path.lexists(os.path.join(e, n)) for e in ents for n in REFUSED):
            sys.exit('refusing an env PATH with a relative entry or a terraform-family name')
        path = ':'.join(ents + [path])
    if any(shutil.which(n, path=path) != shutil.which(n, path=_RAW_PATH) for n in REFUSED):
        sys.exit('refusing a PATH that resolves a terraform-family name differently from the agent PATH')
    cargo, llvmcov, rustc = shutil.which('cargo', path=host_path), shutil.which('cargo-llvm-cov', path=path), shutil.which('rustc', path=host_path)
    for tool, found in (('cargo', cargo), ('cargo-llvm-cov', llvmcov), ('rustc', rustc)):
        if not found:
            emit('not_run', 'no coverage tool: ' + tool + ' is not on PATH')
    # the added lines of the changed production .rs files; .rs files cargo llvm-cov leaves out, and other source files, are listed
    names = os.fsdecode(git(wt, 'diff', '--name-only', '-z', *D, base, tree)).split('\0')
    want, other, unm, marked = {}, [], [], set()
    # review H2: tests/, examples/, benches/ and build.rs are left out only directly under a crate root (a dir with a Cargo.toml)
    roots = [x[:-len('Cargo.toml')] for x in os.fsdecode(git(wt, 'ls-tree', '-r', '-z', '--name-only', tree)).split('\0') if x == 'Cargo.toml' or x.endswith('/Cargo.toml')]
    for n in os.fsdecode(git(wt, 'diff', '--name-only', '-z', '--diff-filter=AMT', *D, base, tree)).split('\0'):
        if not n or n in exclude:
            continue
        if not n.endswith('.rs'):
            if n.endswith(CODE + ('.py',)):
                other.append(n)
            continue
        if any(n.startswith(r) and (n[len(r):] == 'build.rs' or n[len(r):].split('/')[0] in ('tests', 'examples', 'benches') and '/' in n[len(r):]) for r in roots):
            unm.append(n)
            continue
        out = git(wt, 'diff', '-U0', *D, base, tree, '--', n)
        if not out.startswith(b'diff --git '):
            sys.exit('no diff section for a listed path: ' + show(n))
        hunks = list(re.finditer(r'^@@ -\S+ \+(\d+)(?:,(\d+))? @@', out.decode('utf-8', 'replace'), re.M))
        if hunks:
            rows = [x for m in hunks for x in range(int(m.group(1)), int(m.group(1)) + int(m.group(2) if m.group(2) is not None else 1))]
        else:
            rows = list(range(1, len(git(wt, 'cat-file', 'blob', tree + ':' + n).decode('utf-8', 'replace').rstrip('\n').split('\n')) + 1))
        if rows:
            want[n] = rows
        # review H1/B1: a judged file naming cfg(, cfg_attr(, coverage(off) or macro_rules! anywhere (whitespace-tolerant)
        # can leave lines with no DA row; a plain cfg(test) does not count (cargo llvm-cov test compiles it, so its lines
        # have DA rows). A missing or oversized blob counts as marked.
        b = rust_blob(tree, n)
        if b is None or b[1] is None or re.search(r'\bcfg_attr\s*\(|\bcfg\s*\(|\bcoverage\s*\(\s*off\s*\)|\bmacro_rules\s*!', re.sub(r'\bcfg\s*\(\s*test\s*\)', '', b[1].decode('utf-8', 'replace'))):
            marked.add(n)
    notes = [x for x in (('not measured (tests, examples, benches or build.rs): ' + ', '.join(sorted(unm))) if unm else None,
                         ('not measured (not rust): ' + ', '.join(sorted(other))) if other else None) if x]
    if not want:
        emit('partial' if other else 'ran', '; '.join(['no added line in a production .rs file'] + notes))
    chan, refused = rust_toolchain(tree)
    if refused:
        emit('not_run', refused + ' is refused (a symlink, a path toolchain, or no plain channel of at most 64 characters)')
    shown = chan or 'default'
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp()
    guard = tempfile.mkdtemp(prefix='guard-', dir=scratch)
    tmp = tempfile.mkdtemp(prefix='copy-', dir=scratch)
    added = False
    try:
        for n in REFUSED:
            os.symlink(shutil.which(n, path=_RAW_PATH) or shutil.which('false', path=_RAW_PATH) or '/bin/false', os.path.join(guard, n))
        home, chome, rep, target, src = (os.path.join(work, x) for x in ('home', 'cargo-home', 'rep', 'target', 'base-src'))
        for x in (home, chome, rep, src):
            os.mkdir(x)
        rh = rust_rustup_home()
        # the host calls: cwd /, an env built from nothing, no network switch off, the toolchain pinned by the judged tree
        henv = {'PATH': host_path, 'HOME': home, 'CARGO_HOME': chome, 'RUSTUP_AUTO_INSTALL': '0', 'CARGO_TERM_COLOR': 'never', 'LANG': 'C.UTF-8'}
        henv.update(({'RUSTUP_HOME': rh} if rh else {}), **({'RUSTUP_TOOLCHAIN': chan} if chan else {}))
        def host(av, t):
            try:
                return subprocess.run(av, cwd='/', env=henv, stdin=subprocess.DEVNULL, capture_output=True, preexec_fn=lift, timeout=t), None
            except subprocess.TimeoutExpired:
                return None, 'timed out after %d s' % t
            except OSError as e:
                return None, str(e)
        def why(r, w, what):
            return what + ' ' + (w or 'exit %d: %s' % (r.returncode, (r.stdout + r.stderr).decode('utf-8', 'replace').strip()[-300:]))
        r, w = host([rustc, '--print', 'sysroot'], max(1, min(60, left() - 60)))
        root = r.stdout.decode('utf-8', 'replace').strip() if r is not None and r.returncode == 0 else ''
        if not os.path.isabs(root):
            emit('not_run', 'no coverage tool: toolchain %s is not installed or not usable (%s)' % (shown, why(r, w, 'rustc --print sysroot') if r is None or r.returncode else 'rustc printed no absolute sysroot'))
        llvm = None
        rl = os.path.join(root, 'lib', 'rustlib')
        for t in sorted(os.listdir(rl)) if os.path.isdir(rl) else []:
            fs = [os.path.join(rl, t, 'bin', x) for x in ('llvm-cov', 'llvm-profdata')]
            if all(os.path.isfile(f) and os.stat(f).st_mode & 0o111 for f in fs):
                llvm = fs
                break
        if not llvm:
            emit('not_run', 'no coverage tool: toolchain %s has no llvm-tools component (nothing is installed)' % shown)
        # B2: the plan base's files (never the judged tree) in the work dir, then one locked fetch into the run's cargo home
        # streamed (git archive | tarfile, one member at a time): regular files only, nothing buffered whole
        import tarfile
        ar = subprocess.Popen(G + [*fleet_git_c(wt), 'archive', '--format=tar', base + '^{tree}'], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with tarfile.open(fileobj=ar.stdout, mode='r|') as tf:
            for m in tf:
                if m.isfile():
                    tf.extract(m, src, filter='data')
        if ar.wait() != 0:
            sys.exit('git archive of the plan base failed')
        rust_strip(src)
        man = os.path.join(src, 'Cargo.toml')
        r, w = host([cargo, 'locate-project', '--workspace', '--message-format', 'plain', '--manifest-path', man], max(1, min(60, left() - 60)))
        if r is None or r.returncode != 0:
            emit('not_run', 'cargo fetch prefill failed: ' + why(r, w, 'cargo locate-project'))
        got = r.stdout.decode('utf-8', 'replace').strip()
        if not os.path.isabs(got) or os.path.realpath(got) != os.path.realpath(man):
            emit('not_run', 'cargo fetch prefill refused: cargo locate-project printed ' + (got or 'nothing') + ', not the plan base Cargo.toml (an ancestor workspace root)')
        t = max(1, min(300, left() - 60))
        r, w = host([cargo, 'fetch', '--locked', '--manifest-path', man], t)
        if r is None or r.returncode != 0:
            emit('not_run', 'cargo fetch prefill failed: ' + why(r, w, 'cargo fetch'))
        # security review: the fetched cargo home stays pristine (hidden from the sandbox); each sandboxed step gets a fresh copy
        pristine = os.path.join(work, 'cargo-pristine')
        os.rename(chome, pristine)
        git(wt, 'worktree', 'add', '--detach', tmp, base + '^{commit}')
        added = True
        git(tmp, 'read-tree', '-u', '--reset', tree)
        rust_strip(tmp)
        # the sandbox env, built from nothing: the allowlisted plan names, the *_TEST_DSN names and this program's own values
        env = {'LANG': 'C.UTF-8'}
        env.update({k: v for k, v in env_in.items() if k in ('DJANGO_SETTINGS_MODULE', 'PYTHONUNBUFFERED', 'TZ', 'LANG', 'LC_ALL', 'NO_COLOR', 'FORCE_COLOR', 'CI') or re.fullmatch(r'[A-Z][A-Z0-9_]{0,40}_TEST_DSN', k)})
        env.update({k: v for k, v in henv.items() if k != 'LANG'}, PATH=guard + ':' + path, CARGO_TARGET_DIR=target, CARGO_NET_OFFLINE='true', LLVM_COV=llvm[0], LLVM_PROFDATA=llvm[1])
        log, lcov = os.path.join(work, 'log'), os.path.join(rep, 'cov.lcov')
        def fresh(tgt=True):
            for d in ((target, chome) if tgt else (chome,)):
                if os.path.lexists(d):
                    shutil.rmtree(d)
            if tgt:
                os.mkdir(target)
            shutil.copytree(pristine, chome, symlinks=True)
        steps = ['cargo', 'llvm-cov', '--no-report', 'test'] + argv[2:]
        keep = dbsnap(env)
        try:
            fresh()
            code, tail = run(['cargo', 'llvm-cov', '--version'], tmp, env, log, [chome, target], [home])
            if code != 0:
                emit('not_run', 'no coverage tool: cargo llvm-cov --version exit %d' % code)
            started.append(1)
            code, tail = run(steps, tmp, env, log, [chome, target], [home])
            if code != 0:
                if rust_blob(base, 'Cargo.lock') != rust_blob(tree, 'Cargo.lock') or any(os.path.basename(x) == 'Cargo.toml' for x in names):
                    emit('not_run', 'tree red with a Cargo.lock or Cargo.toml that differs from the plan base (exit %d): the sandbox has no network and the gate cargo home holds the plan base lock only' % code)
                git(tmp, 'read-tree', '-u', '--reset', base)
                git(tmp, 'clean', '-ffdxq')
                rust_strip(tmp)
                cmd2, res = helper('dbreset', {'env': env, 'keep': keep})
                subprocess.run(cmd2, env=os.environ, stdin=subprocess.DEVNULL, capture_output=True, preexec_fn=lift, timeout=max(1, left()))
                r = result(res)
                if not r or not r.get('ok'):
                    emit('not_run', 'tree red, base not re-run: ' + (r['reason'] if r else 'the database reset gave no result'))
                fresh()
                bc, tail = run(steps, tmp, env, log, [chome, target], [home])
                if bc == 0:
                    emit('not_run', 'tree red, base green: the judged tree fails test_cmd in the scratch copy (exit %d)' % code)
                emit('not_run', 'baseline red in scratch copy at the tree and at the base (exit %d, %d): the environment' % (code, bc))
            fresh(False)
            code, tail = run(['cargo', 'llvm-cov', 'report', '--lcov', '--output-path', lcov], tmp, env, log, [target, rep], [home, chome])
            if code != 0:
                sys.exit('cargo llvm-cov report exit %d: %s' % (code, tail[-500:]))
        except Late:
            emit('partial', 'the %d s deadline was hit before the coverage report' % DEADLINE)
        try:
            with open(lcov, 'rb') as fh:
                recs = rust_lcov(fh.read().decode('utf-8', 'replace'), tmp)
        except OSError:
            sys.exit('cargo llvm-cov report wrote no lcov file')
        findings, n = [], 0
        for p in sorted(want):
            if p in recs:
                lines = [x for x in want[p] if recs[p].get(x) == 0]
                if p in marked:
                    # review H1/B1/B2: fail closed: an added line with no DA row is a finding too, unless the WHOLE line
                    # is blank, a lone brace or bracket, a // comment, a bare attribute, or a use, mod or extern crate item
                    b = rust_blob(tree, p)
                    text = b[1].decode('utf-8', 'replace').split('\n') if b and b[1] is not None else []
                    def quiet(x):
                        t = text[x - 1].strip() if x <= len(text) else 'x'
                        return t in ('', '}', '};', ')', ']', '{') or t.startswith('//') or any(re.fullmatch(r, t) for r in QUIET)
                    lines = sorted(set(lines) | {x for x in want[p] if x not in recs[p] and not quiet(x)})
            else:
                # no record: cargo llvm-cov reports every compiled file that holds a fn body (unused ones at 0), so a
                # file whose raw text has no fn token at all (mod, use, struct, enum, const) has nothing to measure;
                # any fn token (code, comment or string; a bodiless trait too) fails closed: every added line that is
                # not blank or a // comment
                # security review: the judged tree object, never the copy the test step could change; a symlink, a
                # missing or an unreadable blob fails closed (every added line)
                b = rust_blob(tree, p)
                if b is None or b[0] not in (b'100644', b'100755') or b[1] is None:
                    lines = list(want[p])
                else:
                    text = b[1].decode('utf-8', 'replace').split('\n')
                    lines = [x for x in want[p] if x <= len(text) and text[x - 1].strip() and not text[x - 1].strip().startswith('//')] if re.search(r'\bfn\b', b[1].decode('utf-8', 'replace')) else []
            if lines and n < CAP:
                findings.append({'path': p, 'lines': lines[:CAP - n]})
            n += len(lines)
            if n > CAP:
                emit('partial', 'more than %d uncovered added lines: the first %d are listed' % (CAP, CAP), findings)
        note = '%d uncovered added line(s) in %d file(s)' % (n, len(findings)) if n else None
        emit('partial' if other else 'ran', '; '.join(x for x in [note] + notes if x) or None, findings)
    finally:
        if added:
            subprocess.run(G + [*fleet_git_c(wt), 'worktree', 'remove', '--force', tmp], capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)
        shutil.rmtree(work, ignore_errors=True)
        shutil.rmtree(guard, ignore_errors=True)
        subprocess.run(G + [*fleet_git_c(wt), 'worktree', 'prune'], capture_output=True)
a = sys.argv[1:]
if len(a) not in (6, 7):
    sys.exit('usage: cover_diff.py <worktree> <base> <tree> <test_cmd> <env json> <exclude json> [<tier>]')
wt, base, tree, cmd = a[0], a[1], a[2], a[3]
uv_tier = len(a) == 7 and a[6] == UV_TIER
try:
    env_in, exclude = json.loads(a[4]), json.loads(a[5])
except ValueError:
    env_in, exclude = None, None
if not os.path.isabs(wt) or not os.path.isdir(wt) or not all(re.match(r'^[0-9a-f]{40}$', x) for x in (base, tree)):
    sys.exit('bad worktree, base or tree')
fleet_gitdir(wt)
if not isinstance(env_in, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in env_in.items()) or not isinstance(exclude, list) or not all(isinstance(x, str) for x in exclude):
    sys.exit('env is not a JSON object of strings or exclude is not a JSON list of strings')
# the pytest shapes of the workflow's testRunnerPrefix: pytest | python[3] -m pytest | uv run [--frozen|--no-sync|--extra X]... pytest
try:
    argv = [x for x in shlex.split(cmd) if x != '<paths>']
except ValueError:
    argv = []
i = 0
if argv[:2] == ['uv', 'run']:
    i = 2
    while i < len(argv) and (argv[i] in ('--frozen', '--no-sync') or (argv[i] == '--extra' and i + 1 < len(argv))):
        i += 2 if argv[i] == '--extra' else 1
if argv[i:i + 1] == ['pytest']:
    head = argv[:i] + ['coverage'] if i or not uv_tier else list(UV_HEAD)
    shown = ' '.join(head)
elif uv_tier and argv[:1] in (['python'], ['python3']) and argv[1:3] == ['-m', 'pytest']:
    head, i = list(UV_HEAD), 2
    shown = ' '.join(head)
elif argv[:1] in (['python'], ['python3']) and argv[1:3] == ['-m', 'pytest']:
    # car F (A-M3): never python -m coverage (the copy is first on sys.path, so a tree-local coverage
    # package is the tool); 8.1.0 (#75): an inline -I launcher, no file the tests can rewrite; coverage run
    # still gives the test run the cwd, as python -m pytest does
    head, i, shown = argv[:1] + ['-I', '-c', LAUNCH], 2, argv[0] + ' -m coverage'
else:
    try:
        rust_gate(argv, cmd)
    except Exception as e:
        # review F2: an unexpected error before the first test step is a not_run verdict, never a traceback; after it
        # (security review) a non-zero exit, so a red tree never ends as a plain not_run
        if started:
            sys.exit('Rust coverage gate error after the first test step: %s: %s' % (type(e).__name__, str(e)[:300]))
        emit('not_run', 'internal error in the Rust coverage gate: %s: %s' % (type(e).__name__, str(e)[:300]))
if any(os.path.basename(x) in REFUSED for x in argv):
    sys.exit('refusing a terraform-family program in test_cmd')
# the child PATH: an env PATH (absolute entries, none holding a terraform-family name) first, then
# this program's PATH with no entry inside the worktree or the scratch dir; a guard dir before both
scratch = os.path.join(os.path.realpath(os.path.dirname(os.path.realpath(wt))), 'scratch')
path = clean_path((wt, scratch))
# the host prefill's PATH: the agent PATH with no entry inside the worktree or the scratch dir (never an env PATH)
host_path = path
if 'PATH' in env_in:
    ents = [e for e in env_in.pop('PATH').split(':') if e]
    if not all(os.path.isabs(e) for e in ents) or any(os.path.lexists(os.path.join(e, n)) for e in ents for n in REFUSED):
        sys.exit('refusing an env PATH with a relative entry or a terraform-family name')
    path = ':'.join(ents + [path])
if any(shutil.which(n, path=path) != shutil.which(n, path=_RAW_PATH) for n in REFUSED):
    sys.exit('refusing a PATH that resolves a terraform-family name differently from the agent PATH')
if head[0] == 'coverage' and not shutil.which('coverage', path=path):
    emit('not_run', 'no coverage tool: coverage is not on PATH')
uv_route = uv_tier and head[0] == 'uv' and argv[:2] != ['uv', 'run']
# 8.10.7 (yaadgaar #190): a `uv run` test_cmd (the uv tier or not) runs the host prefill below too
uv_cmd = argv[:2] == ['uv', 'run']
if uv_route and not shutil.which('uv', path=path):
    emit('not_run', 'no coverage tool: uv is not on PATH')
# 8.10.3 (yaadgaar #186): the host uv prefill below is shared with mutants.py, which reads this file once, checks the
# block between the two marker lines against its pin (UV_PREFILL_SHA256) and runs it (programs run under python3 -I, so
# no import of a sibling). After any change between the markers, set the pin in mutants.py to the block's new sha256.
# The block reads the caller's globals wt, base, work, tmp, host_path, left and lift (and G, os, re, ...).
# UV_PREFILL_BEGIN
UV_SYNC = ['sync', '--frozen', '--no-install-project', '--no-build', '--all-extras', '--all-groups', '--verbose']
BLOB_CAP = 16777216
def blob(rev, n):
    # a git object's bytes; None when absent, False when over BLOB_CAP (the size is read first)
    z = subprocess.run(G + [*fleet_git_c(wt), 'cat-file', '-s', rev + ':' + n], capture_output=True, stdin=subprocess.DEVNULL)
    if z.returncode != 0 or not z.stdout.strip().isdigit():
        return None
    if int(z.stdout) > BLOB_CAP:
        return False
    r = subprocess.run(G + [*fleet_git_c(wt), 'cat-file', 'blob', rev + ':' + n], capture_output=True, stdin=subprocess.DEVNULL)
    return r.stdout if r.returncode == 0 else None
def under(p, d):
    p, d = os.path.realpath(p), os.path.realpath(d)
    return p == d or p.startswith(d.rstrip('/') + '/')
def prefill(env, nouv='no coverage tool: uv is not on PATH'):
    # F1: the gate's uv cache and venv from the plan base's files, outside the sandbox; None, or the not_run reason
    if not all(os.path.isabs(env.get(k) or '') for k in ('UV_CACHE_DIR', 'UV_PROJECT_ENVIRONMENT')):
        return 'uv cache prefill not run: the gate env has no absolute UV_CACHE_DIR and UV_PROJECT_ENVIRONMENT'
    # both outside the worktree and the copy (the coder writes those)
    if any(under(env[k], d) for k in ('UV_CACHE_DIR', 'UV_PROJECT_ENVIRONMENT') for d in (wt, tmp)):
        return 'uv cache prefill not run: UV_CACHE_DIR or UV_PROJECT_ENVIRONMENT is inside the worktree or the copy'
    # the project: the base's pyproject.toml and uv.lock only, in this program's own work dir (0700, outside scratch)
    proj = os.path.join(work, 'base-project')
    os.mkdir(proj)
    for n in ('pyproject.toml', 'uv.lock'):
        b = blob(base, n)
        if b is False:
            return 'uv cache prefill not run: the plan base ' + n + ' is over 16 MiB'
        if b is None:
            return 'uv cache prefill not run: the plan base has no ' + n
        with open(os.path.join(proj, n), 'wb') as fh:
            fh.write(b)
    # uv from the trusted PATH only (a uv planted in a worktree or scratch dir never runs on the host)
    uvb = shutil.which('uv', path=host_path)
    if not uvb:
        return nouv
    # the agent env, no UV_*, VIRTUAL_ENV or PYTHON* of its own or of the plan env: only the two gate dirs, this
    # program's interpreter, no downloads, no config
    # (and no RUST_LOG, which would override --verbose and hide the workspace line the check below reads)
    pe = {k: v for k, v in os.environ.items() if not (k.startswith('UV_') or k.startswith('PYTHON') or k in ('VIRTUAL_ENV', 'RUST_LOG'))}
    pe.update(PATH=host_path, UV_CACHE_DIR=env['UV_CACHE_DIR'], UV_PROJECT_ENVIRONMENT=env['UV_PROJECT_ENVIRONMENT'], UV_PYTHON=sys.executable, UV_PYTHON_DOWNLOADS='never', UV_NO_CONFIG='1', NO_COLOR='1')
    t = max(1, min(300, left() - 60))
    try:
        r = subprocess.run([uvb] + UV_SYNC + ['--project', proj], cwd=proj, env=pe, stdin=subprocess.DEVNULL, capture_output=True, preexec_fn=lift, timeout=t)
    except subprocess.TimeoutExpired:
        return wipe(env, 'uv cache prefill failed: uv sync timed out after %d s' % t)
    except OSError as e:
        return wipe(env, 'uv cache prefill failed: ' + str(e))
    log = (r.stdout + r.stderr).decode('utf-8', 'replace')
    if r.returncode != 0:
        tail = '\n'.join(x for x in log.splitlines() if not re.match(r'\s*(DEBUG|TRACE)\b', x))
        return wipe(env, 'uv cache prefill failed: uv %s exit %d: %s' % (' '.join(UV_SYNC), r.returncode, tail[-300:]))
    why = ws_refusal(r.stderr.decode('utf-8', 'replace'), proj)
    return wipe(env, why) if why else None
def wipe(env, why):
    # review of c22baa9 (L-A): once uv sync has started, a refused or failed prefill deletes the gate cache and venv
    # (both checked outside the worktree and the copy above): the other gate roles and the hook envs share that cache,
    # and a hashless lock (a private index, find-links) would install wheels a hijacked root lock put there
    for k in ('UV_CACHE_DIR', 'UV_PROJECT_ENVIRONMENT'):
        shutil.rmtree(env[k], ignore_errors=True)
    return why
def ws_refusal(log, proj):
    # review of 9e23242 (M1): uv walks up from --project, and an ancestor pyproject.toml with a
    # [tool.uv.workspace] that matches the dir (/tmp is world-writable) becomes the workspace root, whose uv.lock
    # --frozen then reads. uv sync has no --no-workspace, so the prefill counts only when uv's own --verbose log
    # says it used the base project as its root: a "No workspace root found, using project root" line, or a
    # "Found workspace root: <dir>" line naming the project dir itself (a base that is its own workspace root),
    # and no root line naming any other dir. No such line (a uv that words it differently): not_run.
    seen, other = False, []
    for x in log.split('\n'):
        x = re.sub(r'\x1b\[[0-9;]*[A-Za-z]', '', x).rstrip()
        if re.search(r'(?:^|\s)No workspace root found, using project root$', x):
            seen = True
        m = re.search(r'(?:^|\s)Found workspace root: `?(.+?)`?$', x)
        if m:
            seen = True
            if not os.path.isabs(m.group(1)) or os.path.realpath(m.group(1)) != os.path.realpath(proj):
                other.append(m.group(1))
    if other:
        return 'uv cache prefill refused: uv used the workspace root ' + other[0] + ', not the plan base project (an ancestor pyproject.toml)'
    if not seen:
        return 'uv cache prefill refused: uv --verbose did not log that it used the plan base project as its root'
    return None
# UV_PREFILL_END
# 8.10.7 (#190): the offline venv holds the plan base lock only; a `uv run` tree whose uv.lock or pyproject.toml
# differs from the base fails there whatever its tests do, so not_run, never "tree red, base green"
LOCK_MOVED = 'a uv.lock or pyproject.toml that differs from the plan base (%s): the sandbox has no network and the gate uv cache holds the plan base lock only'
def lock_moved():
    return uv_cmd and any(blob(base, n) != blob(tree, n) for n in ('uv.lock', 'pyproject.toml'))
def uv_refusal():
    # an accident guard, not a hostile-coder check: the judged uv.lock (its git object) still pins coverage from PyPI
    b = blob(tree, 'uv.lock')
    if b is None:
        return 'the judged tree has no uv.lock'
    if b is False:
        return 'the judged uv.lock is over 16 MiB'
    try:
        import tomllib
        t = tomllib.loads(b.decode('utf-8'))
    except Exception:
        return 'the judged uv.lock is not TOML'
    pk = t.get('package') if isinstance(t, dict) else None
    ct = [e for e in pk if isinstance(e, dict) and e.get('name') == 'coverage'] if isinstance(pk, list) else []
    if not ct or not all(e.get('source') == PYPI for e in ct):
        return 'the judged uv.lock does not pin coverage from PyPI'
    return None
if uv_route:
    why = uv_refusal()
    if why:
        emit('not_run', 'uv tier refused: ' + why)
# the added lines of the changed production .py files (added, modified, type-changed); other
# changed source files are listed as not measured
want, other = {}, []
for n in os.fsdecode(git(wt, 'diff', '--name-only', '-z', '--diff-filter=AMT', *D, base, tree)).split('\0'):
    if not n or n in exclude:
        continue
    if not n.endswith('.py'):
        if n.endswith(CODE):
            other.append(n)
        continue
    out = git(wt, 'diff', '-U0', *D, base, tree, '--', n)
    if not out.startswith(b'diff --git '):
        sys.exit('no diff section for a listed path: ' + show(n))
    hunks = list(re.finditer(r'^@@ -\S+ \+(\d+)(?:,(\d+))? @@', out.decode('utf-8', 'replace'), re.M))
    if hunks:
        rows = [x for m in hunks for x in range(int(m.group(1)), int(m.group(1)) + int(m.group(2) if m.group(2) is not None else 1))]
    else:
        # listed but no hunk to parse: fail closed, the whole file is added
        rows = list(range(1, len(git(wt, 'cat-file', 'blob', tree + ':' + n).decode('utf-8', 'replace').rstrip('\n').split('\n')) + 1))
    if rows:
        want[n] = rows
miss_note = 'not measured (not python): ' + ', '.join(other) if other else None
if not want:
    emit('partial' if other else 'ran', miss_note or 'no added line in a production .py file')
os.makedirs(scratch, exist_ok=True)
# security review: the data file and the report live in a random dir outside the scratch dir
# and the copy (never in the child's env), so no test finds them by walking up from the copy
work = tempfile.mkdtemp()
guard = tempfile.mkdtemp(prefix='guard-', dir=scratch)
tmp = tempfile.mkdtemp(prefix='copy-', dir=scratch)
added = False
try:
    for n in REFUSED:
        os.symlink(shutil.which(n, path=_RAW_PATH) or shutil.which('false', path=_RAW_PATH) or '/bin/false', os.path.join(guard, n))
    git(wt, 'worktree', 'add', '--detach', tmp, base + '^{commit}')
    added = True
    git(tmp, 'read-tree', '-u', '--reset', tree)
    # 8.1.0 (#75): the rcfile read-only, the data dir writable in the run step only, the report dir in the json step only
    dirs = [os.path.join(work, x) for x in ('ro', 'data', 'rep')]
    for x in dirs:
        os.mkdir(x)
    rc, data, log, rep = os.path.join(dirs[0], 'rc'), os.path.join(dirs[1], 'data'), os.path.join(work, 'log'), os.path.join(dirs[2], 'cov.json')
    with open(rc, 'w') as fh:
        fh.write('[run]\nsource = .\nrelative_files = True\n[report]\nexclude_lines =\n    (?!x)x\n')
    # no COVERAGE_* variable reaches the child (the build env's COVERAGE_FILE among them): only argv names them
    env = dict(os.environ)
    del env['GIT_LITERAL_PATHSPECS']
    env.update({} if _LIT is None else {'GIT_LITERAL_PATHSPECS': _LIT}, **env_in)
    for k in [k for k in env if k.startswith('COVERAGE_')]:
        del env[k]
    env['PATH'] = guard + ':' + path
    if uv_tier and head[0] == 'uv':
        env['UV_NO_CONFIG'] = '1'
    cov = ['--rcfile=' + rc, '--data-file=' + data]
    pnote = None
    if uv_route:
        why = prefill(env)
        if why:
            emit('not_run', why)
    elif uv_cmd:
        # 8.10.7 (yaadgaar #190): a `uv run` test_cmd gets the same prefill (as mutants.py since 8.10.3). No sync
        # started (no gate uv dirs, no clean uv, no base lock): nothing was wiped, the runs go on as in 8.10.6 with the
        # reason noted; a refused or failed sync: not_run
        why = prefill(env, 'uv cache prefill not run: uv is not on PATH')
        if why and why.startswith('uv cache prefill not run: '):
            pnote = why
        elif why:
            emit('not_run', why)
    keep = dbsnap(env)
    try:
        code, tail = run(head + ['--version'], tmp, env, log)
        if code != 0 and uv_route:
            emit('not_run', 'no coverage tool in the venv prefilled from the base lock (' + shown + ' --version exit %d): %s' % (code, tail.strip()[-300:]))
        if code != 0 and lock_moved():
            emit('not_run', LOCK_MOVED % (shown + ' --version exit %d' % code))
        if code != 0:
            emit('not_run', 'no coverage tool: ' + shown + ' --version exit %d' % code + ('; ' + pnote if pnote else ''))
        code, tail = run(argv, tmp, env, log)
        if code != 0 and lock_moved():
            # security review of b85d3ab: the reason starts with "tree red" (as mutants.py), so the workflow still
            # stops at gates; a red tree never becomes a non-stopping not_run
            emit('not_run', 'tree red with ' + LOCK_MOVED % ('exit %d' % code))
        if code != 0:
            # car F (G2 ruling): once more at the plan base; green there is the change's fault (the workflow stops)
            git(tmp, 'read-tree', '-u', '--reset', base)
            # security review: no untracked or ignored file of the tree's run reaches the base run
            git(tmp, 'clean', '-ffdxq')
            # 8.1.0 (#75, bypass 1): the test database dropped and created again; a fresh sandbox (HOME, /tmp, private dirs)
            cmd2, res = helper('dbreset', {'env': env, 'keep': keep})
            subprocess.run(cmd2, env=os.environ, stdin=subprocess.DEVNULL, capture_output=True, preexec_fn=lift, timeout=max(1, left()))
            r = result(res)
            if not r or not r.get('ok'):
                emit('not_run', 'tree red, base not re-run: ' + (r['reason'] if r else 'the database reset gave no result'))
            bc, tail = run(argv, tmp, env, log)
            if bc == 0:
                emit('not_run', 'tree red, base green: the judged tree fails test_cmd in the scratch copy (exit %d)' % code)
            emit('not_run', 'baseline red in scratch copy at the tree and at the base (exit %d, %d): the environment' % (code, bc))
        code, tail = run(head + ['run'] + cov + ['-m', 'pytest'] + argv[i + 1:], tmp, env, log, [dirs[1]], [dirs[0]])
        if code != 0:
            if uv_route:
                emit('not_run', "uv coverage run exit %d with a green plain baseline: the judged uv.lock needs packages the base lock does not provide, or the uv venv does not match the host test_cmd's environment: %s" % (code, tail.strip()[-300:]))
            sys.exit('coverage run exit %d with a green baseline: %s' % (code, tail[-500:]))
        code, tail = run(head + ['json'] + cov + ['-o', rep], tmp, env, log, [dirs[2]], [dirs[0], dirs[1]])
        if code != 0:
            sys.exit('coverage json exit %d: %s' % (code, tail[-500:]))
    except Late:
        emit('partial', 'the %d s deadline was hit before the coverage report' % DEADLINE)
    try:
        with open(rep, 'rb') as fh:
            files = json.loads(fh.read().decode('utf-8')).get('files')
    except (OSError, ValueError, AttributeError):
        files = None
    if not isinstance(files, dict):
        sys.exit('coverage json has no files map')
    got = {}
    for k, v in files.items():
        p = os.path.relpath(k, tmp) if os.path.isabs(k) else os.path.normpath(k)
        # a file with no executed line has no records of its own: not measured (wholly uncovered)
        got[p] = set((v.get('missing_lines') or []) + (v.get('excluded_lines') or [])) if isinstance(v, dict) and v.get('executed_lines') else None
    findings, n = [], 0
    for p in sorted(want):
        miss = got.get(p)
        if miss is None:
            # not measured: every added line that is not blank or a comment
            with open(os.path.join(tmp, p), 'rb') as fh:
                text = fh.read().decode('utf-8', 'replace').split('\n')
            lines = [x for x in want[p] if x <= len(text) and text[x - 1].strip() and not text[x - 1].strip().startswith('#')]
        else:
            lines = [x for x in want[p] if x in miss]
        if lines and n < CAP:
            findings.append({'path': p, 'lines': lines[:CAP - n]})
        n += len(lines)
        if n > CAP:
            emit('partial', 'more than %d uncovered added lines: the first %d are listed' % (CAP, CAP), findings)
    note = '%d uncovered added line(s) in %d file(s)' % (n, len(findings)) if n else None
    emit('partial' if other else 'ran', '; '.join(x for x in (note, miss_note) if x) or None, findings)
finally:
    if added:
        subprocess.run(G + [*fleet_git_c(wt), 'worktree', 'remove', '--force', tmp], capture_output=True)
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.rmtree(work, ignore_errors=True)
    shutil.rmtree(guard, ignore_errors=True)
    subprocess.run(G + [*fleet_git_c(wt), 'worktree', 'prune'], capture_output=True)
