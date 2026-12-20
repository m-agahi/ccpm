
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
# 8.10.31 (yaadgaar #206): the lock check of the uv cache warm. It runs `uv lock --check` in <worktree> with the
# warm's env (<env json>: tc.env, then the test judge's env), and prints its exit code under the digest, so the
# engine's stale-lock stop (exit 1) reads a program fact (ADR-1406): the digest catches a mis-copied relay, not a
# deliberate forgery (a forged 0 still meets the warm's --locked and the fingerprint check). args holds the env as
# its sha256 (env_sha256), so a relay copies 64 hex characters, not the escaped JSON.
# uv 0.13: 0 the lock is current (also offline on a cold cache), 1 stale or missing, 2 any other error.
# exit_code is null when no uv is on the PATH, when uv cannot start, or when it runs past the timeout.
# uv comes from the PATH with every entry inside the worktree dropped: a uv binary the coder planted never runs. That
# filter keeps out only the uv binary; uv itself still reads the worktree's project files.
# No git call: uv runs in the worktree as the warm runs it.
import hashlib, json, os, shutil, subprocess, sys
if len(sys.argv) != 3:
    sys.exit('usage: uv_lock_check.py <worktree> <env json>')
wt, env_arg = sys.argv[1], sys.argv[2]
if not os.path.isabs(wt) or not os.path.isdir(wt):
    sys.exit('worktree is not an absolute path to a directory: ' + wt)
try:
    env = json.loads(env_arg)
except ValueError:
    sys.exit('env is not JSON')
if not isinstance(env, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
    sys.exit('env is not an object of strings')
# below the 180 s Bash timeout of the step, so the program always prints its JSON
try:
    TIMEOUT = max(1, min(150, int(os.environ.get('FLEET_UV_LOCK_CHECK_TIMEOUT') or 150)))
except ValueError:
    TIMEOUT = 150
def lift():
    # uv is not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
path = clean_path(inside=(wt,))
uvb = shutil.which('uv', path=path)
code = None
if uvb:
    ce = dict(os.environ)
    ce.update(env)
    ce['PATH'] = path
    try:
        p = subprocess.Popen([uvb, 'lock', '--check'], cwd=wt, env=ce, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=lift, start_new_session=True)
        try:
            code = p.wait(timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(p.pid, 9)
            except OSError:
                pass
            p.wait()
            code = None
    except OSError:
        code = None
    if code is not None and code < 0:
        code = None
env_sha256 = hashlib.sha256(env_arg.encode('utf-8', 'surrogateescape')).hexdigest()
out = {'exit_code': code, 'args': [wt, env_sha256]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
