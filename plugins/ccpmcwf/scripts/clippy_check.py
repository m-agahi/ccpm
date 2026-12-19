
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
# fleet 8.9.22 (yaadgaar #150, ADR-1490): the clippy check after the coder, the 2nd command of the
# infra:format-code:r<m> step (after format_files.py). Args: <worktree> <freeze tree> <frozen json>
# <work dir>. Runs only when .pre-commit-config.yaml at HEAD has a hook id that contains "clippy".
# The worktree's tree (HEAD plus every change and untracked file git does not ignore, written with a
# temporary index in <work dir>; the worktree's own index is never touched) is copied (git archive, no
# .git) to <work dir>/src, fresh each call. The copy loses every .cargo/config(.toml) (no rustc-wrapper,
# runner or other repo cargo config), and a rust-toolchain that names a path is not_run. Cargo runs in
# sandbox.py (pinned sha256; no network, HOME, the worktree, its git dir and the fleet root hidden) with
# a scrubbed env: PATH, a private HOME and CARGO_HOME (its registry/ the host's, read only), the per-run
# CARGO_TARGET_DIR <work dir>/target (fresh in each sandbox run), offline. The command is fixed: cargo
# clippy --all-targets --all-features --message-format=json -- -D warnings --cap-lints warn (the hook's
# own flags may live in a remote manifest this program cannot read). -D warnings sets the lints the hook
# fails on; --cap-lints warn keeps every target building, so a lint in the lib cannot hide the lints of
# the test targets that depend on it. A lint is a compiler message whose code.code is a lint name
# ([clippy::]snake_case, never an E0000 error code), whatever its level. Prints {status: ran|not_run,
# reason, findings: [{path, line, lint}], args}: findings are the lints whose primary span is in a
# <frozen> file, each checked against the frozen bytes: the file in the copy must equal its blob in
# <freeze tree> and the line must exist in that blob (else dropped and counted). No clippy hook, no
# cargo, no Cargo.toml, no sandbox, a timeout or a compile error: not_run with the reason. Never a repo
# change.
import hashlib, json, os, re, shutil, signal, subprocess, sys
CAP = 50
SANDBOX_SHA256 = '87550251a5307ed34ec023ea97c7825c306b14ff3bf450fe1069277f32061b34'
SBX = os.path.join(os.path.dirname(os.path.realpath(__file__)), 'sandbox.py')
_dl = os.environ.get('FLEET_CLIPPY_DEADLINE') or ''
# a test may lower the deadline, never raise it
DEADLINE = min(500, int(_dl)) if re.match(r'^[1-9][0-9]{0,3}$', _dl) else 500
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null']
# PR #138 review B1: a lint name is short and plain (it reaches a writer prompt)
LINT = re.compile(r'^(clippy::)?[a-z_]{1,48}$')
a = sys.argv[1:]
# (2nd review, Max ruling "Scripted + narrow edit"): mode `lines <worktree> <freeze tree> <cited json>`, run
# after the clippy fix_tests round and before the re-freeze. <cited>: {path: [line, ...]}, the frozen test
# files and lines the routed findings name. Each worktree file is compared with its blob in <freeze tree>
# line by line (difflib): every changed or deleted old line, and every insert point, must lie within WINDOW
# lines of a cited line, and a hunk may grow by at most WINDOW*2 lines. Prints the check's shape: {status:
# ran (every change near a cited line) | refused, reason (the refused hunks), findings: [{path, line (the
# hunk's first old line), lint: "edit"}], args}.
WINDOW = 2
if a[:1] == ['lines']:
    import difflib
    def done(problems):
        out = {'status': 'refused' if problems else 'ran', 'reason': '; '.join(x[2] for x in problems[:20]), 'findings': [{'path': x[0], 'line': x[1], 'lint': 'edit'} for x in problems[:20]], 'args': a, 'program': _PROG}
        out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
        print(json.dumps(out, ensure_ascii=False))
        sys.exit(0)
    try:
        wt, ftree, cited = a[1], a[2], json.loads(a[3])
    except (IndexError, ValueError):
        sys.exit('usage: clippy_check.py lines <worktree> <freeze tree> <cited json>')
    if len(a) != 4 or not os.path.isabs(wt) or not re.match(r'^[0-9a-f]{40}([0-9a-f]{24})?$', ftree) or not isinstance(cited, dict) or not all(isinstance(k, str) and isinstance(v, list) and v and all(isinstance(x, int) and x > 0 for x in v) for k, v in cited.items()):
        sys.exit('bad worktree, freeze tree or cited map')
    fleet_gitdir(wt)
    bad = []
    for path in sorted(cited):
        b = subprocess.run(['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt), 'cat-file', 'blob', ftree + ':' + path], capture_output=True, stdin=subprocess.DEVNULL)
        f = os.path.join(wt, path)
        if b.returncode != 0 or os.path.islink(f) or not os.path.isfile(f):
            bad.append((path, 0, path + ': not a frozen regular file'))
            continue
        with open(f, 'rb') as fh:
            new = fh.read().split(b'\n')
        old = b.stdout.split(b'\n')
        near = lambda i: any(abs(i - c) <= WINDOW for c in cited[path])
        for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
            if op == 'equal':
                continue
            span = range(i1 + 1, i2 + 1) if i2 > i1 else [i1, i1 + 1]
            if not all(near(i) for i in span) or (j2 - j1) > (i2 - i1) + 2 * WINDOW:
                bad.append((path, i1 + 1, '%s: old lines %d-%d -> new lines %d-%d, outside the cited lines %s +-%d' % (path, i1 + 1, max(i1 + 1, i2), j1 + 1, max(j1 + 1, j2), ','.join(map(str, sorted(cited[path]))), WINDOW)))
    done(bad)
def emit(status, reason, findings=()):
    out = {'status': status, 'reason': reason, 'findings': list(findings), 'args': a, 'program': _PROG}
    out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
def lift():
    # the sandbox and cargo are not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
if len(a) != 4:
    sys.exit('usage: clippy_check.py <worktree> <freeze tree> <frozen json> <work dir>')
wt, ftree, work = a[0], a[1], a[3]
try:
    frozen = json.loads(a[2])
except ValueError:
    frozen = None
if not isinstance(frozen, list) or not all(isinstance(x, str) for x in frozen):
    sys.exit('frozen is not a JSON list of strings')
if not os.path.isabs(wt) or not os.path.isdir(wt) or not re.match(r'^[0-9a-f]{40}([0-9a-f]{24})?$', ftree) or not os.path.isabs(work):
    sys.exit('bad worktree, freeze tree or work dir')
fleet_gitdir(wt)
rw, rk = os.path.realpath(wt), os.path.realpath(work)
if rk == rw or rk.startswith(rw.rstrip('/') + '/'):
    sys.exit('the work dir is inside the worktree')
def git(*c, env=None):
    return subprocess.run(G + [*fleet_git_c(wt)] + list(c), capture_output=True, stdin=subprocess.DEVNULL, env=env)
cfg = git('show', 'HEAD:.pre-commit-config.yaml')
ids = re.findall(r'''^[\s-]*\{?\s*id\s*:\s*["']?([^\s"',}#]+)''', cfg.stdout.decode('utf-8', 'replace'), re.M) if cfg.returncode == 0 else []
hooks = [i for i in ids if 'clippy' in i]
if not hooks:
    emit('not_run', 'no hook id with clippy in .pre-commit-config.yaml at HEAD')
os.environ['PATH'] = clean_path([wt, work])
cargo = shutil.which('cargo')
if not cargo:
    emit('not_run', 'cargo is not on PATH (hook ' + hooks[0] + ')')
src = os.path.join(work, 'src')
os.makedirs(work, mode=0o700, exist_ok=True)
shutil.rmtree(src, ignore_errors=True)
os.makedirs(src)
idx = os.path.join(work, 'index')
genv = dict(os.environ, GIT_INDEX_FILE=idx, GIT_CONFIG_NOSYSTEM='1')
try:
    for c in (['read-tree', 'HEAD'], ['add', '-A']):
        if git(*c, env=genv).returncode != 0:
            sys.exit('git ' + c[0] + ' with a temporary index failed')
    wtree = git('write-tree', env=genv)
finally:
    if os.path.lexists(idx):
        os.unlink(idx)
tree = wtree.stdout.decode().strip()
if wtree.returncode != 0 or not re.match(r'^[0-9a-f]{40,64}$', tree):
    sys.exit('git write-tree failed')
ar = subprocess.Popen(G + [*fleet_git_c(wt), 'archive', '--format=tar', tree], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
tx = subprocess.run(['tar', '-x', '--no-same-owner', '-C', src], stdin=ar.stdout, capture_output=True)
ar.stdout.close()
if ar.wait() != 0 or tx.returncode != 0:
    sys.exit('git archive of the tree failed: ' + tx.stderr.decode('utf-8', 'replace')[-500:])
if not os.path.isfile(os.path.join(src, 'Cargo.toml')):
    emit('not_run', 'no Cargo.toml at the worktree root (hook ' + hooks[0] + ')')
# security review of #150: no repo cargo config (rustc-wrapper, runner, target dirs) and no path toolchain
# (2nd review): every .cargo entry at any depth goes (dir, file or symlink; links never followed), and the
# toolchain is pinned by RUSTUP_TOOLCHAIN from the channel the toolchain file names, parsed with tomllib
for d, ds, fs in os.walk(src, followlinks=False):
    for n in [x for x in ds + fs if x == '.cargo']:
        q = os.path.join(d, n)
        if os.path.isdir(q) and not os.path.islink(q):
            shutil.rmtree(q)
        else:
            os.unlink(q)
    ds[:] = [x for x in ds if x != '.cargo']
CHANNEL = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')
chan = None
for n in ('rust-toolchain.toml', 'rust-toolchain'):
    q = os.path.join(src, n)
    if not os.path.lexists(q):
        continue
    why = None
    try:
        if os.path.islink(q) or not os.path.isfile(q):
            raise ValueError('is not a regular file')
        with open(q, 'rb') as fh:
            t = fh.read(1 << 16).decode('utf-8')
        if n == 'rust-toolchain' and CHANNEL.match(t.strip()) and '\n' not in t.strip():
            c = t.strip()
        else:
            import tomllib
            tc = tomllib.loads(t).get('toolchain')
            if not isinstance(tc, dict) or 'path' in tc or not isinstance(tc.get('channel'), str) or not CHANNEL.match(tc['channel']):
                raise ValueError('sets path, or names no plain channel')
            c = tc['channel']
    except Exception as e:
        why = str(e)[:100] or type(e).__name__
    if why:
        emit('not_run', n + ' is refused (' + why + '; hook ' + hooks[0] + ')')
    os.unlink(q)
    chan = chan or c
ch, home = os.path.join(work, 'cargo-home'), os.path.join(work, 'home')
shutil.rmtree(ch, ignore_errors=True)
os.makedirs(ch)
os.makedirs(home, exist_ok=True)
host = os.path.expanduser('~')
if os.path.isdir(os.path.join(host, '.cargo', 'registry')):
    os.symlink(os.path.join(host, '.cargo', 'registry'), os.path.join(ch, 'registry'))
env = {'PATH': os.environ['PATH'], 'HOME': home, 'CARGO_HOME': ch, 'CARGO_TARGET_DIR': os.path.join(work, 'target'), 'CARGO_NET_OFFLINE': 'true', 'CARGO_TERM_COLOR': 'never', 'LANG': 'C.UTF-8'}
ru = os.environ.get('RUSTUP_HOME') or os.path.join(host, '.rustup')
if os.path.isabs(ru) and os.path.isdir(ru):
    env['RUSTUP_HOME'] = ru
if chan:
    env['RUSTUP_TOOLCHAIN'] = chan
try:
    with open(SBX, 'rb') as fh:
        pinned = hashlib.sha256(fh.read()).hexdigest() == SANDBOX_SHA256
except OSError:
    pinned = False
if not pinned:
    emit('not_run', 'sandbox unavailable: sandbox.py does not hash to its pinned sha256')
res = os.path.join(work, 'res.json')
if os.path.lexists(res):
    os.unlink(res)
# 8.10.31 (#221): the common git dir, read through the bound git (fleet_git_c: --git-dir=<checked dir>), for the
# spec's "common" field: sandbox.py runs no git of its own, so it never reads <worktree>/.git a second time
r = subprocess.run(['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt), 'rev-parse', '--path-format=absolute', '--git-common-dir'], capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
common = r.stdout.decode('utf-8', 'surrogateescape').strip()
if r.returncode != 0 or not os.path.isabs(common) or not os.path.isdir(common):
    emit('not_run', 'sandbox unavailable: no git common dir for the worktree')
common = os.path.realpath(common)
spec = {'worktree': wt, 'common': common, 'cwd': src, 'copy': src, 'argv': [cargo, 'clippy', '--all-targets', '--all-features', '--message-format=json', '--', '-D', 'warnings', '--cap-lints', 'warn'],
        'env': env, 'rw': [ch], 'git': False, 'check': True, 'result': res}
with open(os.path.join(work, 'spec.json'), 'w') as fh:
    json.dump(spec, fh)
p = subprocess.Popen([sys.executable, '-I', SBX, 'run', os.path.join(work, 'spec.json')], env=os.environ, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, preexec_fn=lift, start_new_session=True)
try:
    out, err = p.communicate(timeout=DEADLINE)
except subprocess.TimeoutExpired:
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except OSError:
        pass
    p.communicate()
    emit('not_run', 'cargo clippy timed out after %d s' % DEADLINE)
try:
    with open(res) as fh:
        r = json.load(fh)
except (OSError, ValueError):
    r = None
if not isinstance(r, dict) or not r.get('started'):
    emit('not_run', 'sandbox unavailable: ' + (str(r.get('reason'))[:300] if isinstance(r, dict) else 'sandbox.py gave no result (exit %d)' % p.returncode))
fz, cand, errors, lints, msgs, junk = set(frozen), [], 0, set(), 0, 0
# yaadgaar #219: cargo ends a record with LF; str.splitlines() also splits on U+2028, U+2029, U+0085, VT and FF,
# which serde_json leaves raw inside a string, so a message for such a file name broke in two and was dropped.
# A non-JSON line (a proc-macro or build.rs print passes through cargo) is counted and noted in the reason, never a stop
for ln in out.decode('utf-8', 'replace').split('\n'):
    if ln.endswith('\r'):
        ln = ln[:-1]
    if not ln.strip():
        continue
    try:
        d = json.loads(ln)
    except ValueError:
        junk += 1
        continue
    m = d.get('message') if isinstance(d, dict) and d.get('reason') == 'compiler-message' else None
    if not isinstance(m, dict):
        continue
    msgs += 1
    code = (m.get('code') or {}).get('code') if isinstance(m.get('code'), dict) else None
    span = next((s for s in m.get('spans') or [] if isinstance(s, dict) and s.get('is_primary')), None)
    if not isinstance(code, str) or not LINT.match(code):
        # a summary line ("aborting due to ...") has no span
        if span and str(m.get('level', '')).startswith('error'):
            errors += 1
        continue
    f = str(span.get('file_name', '')) if span else ''
    if os.path.isabs(f):
        f = os.path.relpath(os.path.realpath(f), os.path.realpath(src))
    f = os.path.normpath(f) if f else f
    x = {'path': f, 'line': span.get('line_start') if span and isinstance(span.get('line_start'), int) else 0, 'lint': code}
    lints.add(json.dumps(x, sort_keys=True))
    if f in fz and x not in cand:
        cand.append(x)
if errors:
    emit('not_run', '%d compile error(s): lints are checked once the code compiles' % errors)
if r.get('exit') != 0 and not msgs:
    emit('not_run', 'cargo exited %s with no compiler message: %s' % (r.get('exit'), (err.decode('utf-8', 'replace').strip().splitlines() or [''])[-1][:200]))
# security review of #150: a finding counts only on the frozen bytes (never what the tree reports)
blobs, found = {}, []
for x in cand:
    if x['path'] not in blobs:
        b = git('cat-file', 'blob', ftree + ':' + x['path'])
        try:
            with open(os.path.join(src, x['path']), 'rb') as fh:
                same = b.returncode == 0 and fh.read() == b.stdout
        except OSError:
            same = False
        blobs[x['path']] = b.stdout if same else None
    blob = blobs[x['path']]
    if blob is not None and 1 <= x['line'] <= blob.count(b'\n') + (0 if blob.endswith(b'\n') or not blob else 1):
        found.append(x)
drop = len(cand) - len(found)
# PR #138 review B1: code the coder controls can print compiler messages to cargo's stdout, so a flood is
# never routed: a file with more than 3 cited lines, or whose +-2 windows cover more than max(5, 20%) of its
# lines, or a line with more than 2 distinct lint names, routes nothing; more than 5 cited lines, or more than
# 5 findings (path, line, lint), in all route nothing (the commit hooks then decide)
keep, flood = [], []
for path in sorted({x['path'] for x in found}):
    n = blobs[path].count(b'\n') + (0 if blobs[path].endswith(b'\n') or not blobs[path] else 1)
    ls = {x['line'] for x in found if x['path'] == path}
    cover = len({i for l in ls for i in range(l - 2, l + 3) if 1 <= i <= n})
    if len(ls) > 3 or cover * 5 > max(25, n) or any(len({x['lint'] for x in found if x['path'] == path and x['line'] == l}) > 2 for l in ls):
        flood.append(path)
    else:
        keep += [x for x in found if x['path'] == path]
if len({(x['path'], x['line']) for x in keep}) > 5 or len(keep) > 5:
    flood, keep = sorted({x['path'] for x in found}), []
emit('ran', '%d lint(s), %d in frozen test files%s%s%s' % (len(lints), len(keep), '; %d unverified on the frozen bytes, dropped' % drop if drop else '', '' if len(keep) <= CAP else ', first %d listed' % CAP,
     '; not routed: too many findings (possible forgery) in ' + ', '.join(flood) if flood else '') + ('; %d non-JSON line(s) in cargo output' % junk if junk else ''), keep[:CAP])
