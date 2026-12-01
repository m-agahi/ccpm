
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
# fleet 8.9.22 (yaadgaar #150, ADR-1490): the clippy check after the coder, the 2nd command of the
# infra:format-code:r<m> step (after format_files.py). Args: <worktree> <frozen json> <work dir>. Runs
# only when .pre-commit-config.yaml at HEAD has a hook id that contains "clippy". The worktree's tree
# (HEAD plus every change and untracked file git does not ignore, written with a temporary index in
# <work dir>; the worktree's own index is never touched) is copied (git archive, no .git) to
# <work dir>/src, fresh each call; cargo builds into <work dir>/target, kept across the run's rounds,
# so nothing is written in the worktree. The command is fixed: cargo clippy --all-targets --all-features --message-format=json --
# -D warnings --cap-lints warn (the hook's own flags may live in a remote manifest this program cannot
# read). -D warnings sets the lints the hook fails on; --cap-lints warn keeps every target building, so
# a lint in the lib cannot hide the lints of the test targets that depend on it. A lint is a compiler
# message whose code.code is set and is no rustc error code (E0000), whatever its level. Prints {status: ran|not_run, reason, findings: [{path, line,
# lint}], args}: findings are the lints whose primary span is in a <frozen> file. No clippy hook, no
# cargo, no Cargo.toml, a timeout or a compile error: not_run with the reason. Never a repo change.
import hashlib, json, os, re, shutil, signal, subprocess, sys, time
CAP = 50
_dl = os.environ.get('FLEET_CLIPPY_DEADLINE') or ''
# a test may lower the deadline, never raise it
DEADLINE = min(500, int(_dl)) if re.match(r'^[1-9][0-9]{0,3}$', _dl) else 500
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null']
a = sys.argv[1:]
def emit(status, reason, findings=()):
    out = {'status': status, 'reason': reason, 'findings': list(findings), 'args': a, 'program': _PROG}
    out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
def lift():
    # cargo and rustc are not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
if len(a) != 3:
    sys.exit('usage: clippy_check.py <worktree> <frozen json> <work dir>')
wt, work = a[0], a[2]
try:
    frozen = json.loads(a[1])
except ValueError:
    frozen = None
if not isinstance(frozen, list) or not all(isinstance(x, str) for x in frozen):
    sys.exit('frozen is not a JSON list of strings')
if not os.path.isabs(wt) or not os.path.isdir(wt) or not os.path.isabs(work):
    sys.exit('bad worktree or work dir')
rw, rk = os.path.realpath(wt), os.path.realpath(work)
if rk == rw or rk.startswith(rw.rstrip('/') + '/'):
    sys.exit('the work dir is inside the worktree')
cfg = subprocess.run(G + ['-C', wt, 'show', 'HEAD:.pre-commit-config.yaml'], capture_output=True, stdin=subprocess.DEVNULL)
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
        if subprocess.run(G + ['-C', wt] + c, capture_output=True, stdin=subprocess.DEVNULL, env=genv).returncode != 0:
            sys.exit('git ' + c[0] + ' with a temporary index failed')
    wtree = subprocess.run(G + ['-C', wt, 'write-tree'], capture_output=True, stdin=subprocess.DEVNULL, env=genv)
finally:
    if os.path.lexists(idx):
        os.unlink(idx)
tree = wtree.stdout.decode().strip()
if wtree.returncode != 0 or not re.match(r'^[0-9a-f]{40,64}$', tree):
    sys.exit('git write-tree failed')
ar = subprocess.Popen(G + ['-C', wt, 'archive', '--format=tar', tree], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
tx = subprocess.run(['tar', '-x', '--no-same-owner', '-C', src], stdin=ar.stdout, capture_output=True)
ar.stdout.close()
if ar.wait() != 0 or tx.returncode != 0:
    sys.exit('git archive of the tree failed: ' + tx.stderr.decode('utf-8', 'replace')[-500:])
if not os.path.isfile(os.path.join(src, 'Cargo.toml')):
    emit('not_run', 'no Cargo.toml at the worktree root (hook ' + hooks[0] + ')')
env = dict(os.environ, CARGO_TARGET_DIR=os.path.join(work, 'target'), CARGO_TERM_COLOR='never')
cmd = [cargo, 'clippy', '--all-targets', '--all-features', '--message-format=json', '--', '-D', 'warnings', '--cap-lints', 'warn']
p = subprocess.Popen(cmd, cwd=src, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, preexec_fn=lift, start_new_session=True)
try:
    out, err = p.communicate(timeout=DEADLINE)
except subprocess.TimeoutExpired:
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except OSError:
        pass
    p.communicate()
    emit('not_run', 'cargo clippy timed out after %d s' % DEADLINE)
fz, found, errors, lints, msgs = set(frozen), [], 0, set(), 0
for ln in out.decode('utf-8', 'replace').splitlines():
    try:
        d = json.loads(ln)
    except ValueError:
        continue
    m = d.get('message') if isinstance(d, dict) and d.get('reason') == 'compiler-message' else None
    if not isinstance(m, dict):
        continue
    msgs += 1
    code = (m.get('code') or {}).get('code') if isinstance(m.get('code'), dict) else None
    span = next((s for s in m.get('spans') or [] if isinstance(s, dict) and s.get('is_primary')), None)
    if not isinstance(code, str) or re.match(r'^E\d{4}$', code):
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
    if f in fz and x not in found:
        found.append(x)
if errors:
    emit('not_run', '%d compile error(s): lints are checked once the code compiles' % errors)
if p.returncode != 0 and not msgs:
    emit('not_run', 'cargo exited %d with no compiler message: %s' % (p.returncode, (err.decode('utf-8', 'replace').strip().splitlines() or [''])[-1][:200]))
emit('ran', '%d lint(s), %d in frozen test files%s' % (len(lints), len(found), '' if len(found) <= CAP else ', first %d listed' % CAP), found[:CAP])
