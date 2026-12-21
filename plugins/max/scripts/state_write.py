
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
import base64, hashlib, json, os, re, shutil, subprocess, sys
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
if len(sys.argv) != 7:
    sys.exit('usage: <worktree> <state ref> <chunk dir> <n> <expected sha256> <chunk sha256 list>')
wt, target, cdir, n_arg, expected, shas_arg = sys.argv[1:]
fleet_gitdir(wt)
if not re.fullmatch(r'refs/fleet/[a-z0-9][a-z0-9-]*/state', target):
    sys.exit('bad state ref: ' + target)
if not re.fullmatch(r'[1-9][0-9]{0,2}', n_arg):
    sys.exit('bad chunk count: ' + n_arg)
n = int(n_arg)
if not re.fullmatch(r'[0-9a-f]{64}', expected):
    sys.exit('bad expected sha256: ' + expected)
try:
    shas = json.loads(shas_arg)
except ValueError:
    sys.exit('bad chunk sha256 list')
if not isinstance(shas, list) or len(shas) != n or any(not isinstance(e, dict) or e.get('i') != k or not isinstance(e.get('sha256'), str) or not re.fullmatch(r'[0-9a-f]{64}', e['sha256']) for k, e in enumerate(shas)):
    sys.exit('bad chunk sha256 list: ' + shas_arg[:200])
# the chunks live in a directory of the run's scratch dir (a sibling of the worktree)
scratch = os.path.realpath(os.path.join(os.path.dirname(os.path.realpath(wt)), 'scratch'))
real = os.path.realpath(cdir)
if not real.startswith(scratch + '/'):
    sys.exit('chunk dir ' + cdir + ' is not under ' + scratch)
bad, parts = [], []
for e in shas:
    p = os.path.join(real, '%d.b64' % e['i'])
    b = None
    try:
        if os.path.isfile(p) and not os.path.islink(p) and os.path.getsize(p) <= 8192:
            with open(p, 'rb') as f:
                b = f.read(8193)
    except OSError:
        b = None
    if b is None or len(b) > 8192 or hashlib.sha256(b).hexdigest() != e['sha256']:
        bad.append(e['i'])
    else:
        parts.append(b)
if bad:
    # exit 3: rewrite only these chunks; nothing was written
    print(json.dumps({'bad_chunks': bad}))
    sys.exit(3)
try:
    msg = base64.b64decode(b''.join(parts), validate=True)
except ValueError:
    sys.exit('the chunks do not decode as base64')
if hashlib.sha256(msg).hexdigest() != expected:
    sys.exit('the decoded message hashes ' + hashlib.sha256(msg).hexdigest() + ', not ' + expected)
# no hook runs (hooksPath /dev/null also stops reference-transaction)
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', *fleet_git_c(wt)]
def git(*a, inp=None):
    r = subprocess.run(G + list(a), input=inp, capture_output=True)
    if r.returncode != 0:
        sys.exit(r.stderr.decode('utf-8', 'replace')[-2000:] or 'git ' + a[0] + ' failed')
    return r.stdout.decode().strip()
def has(ref):
    r = subprocess.run(G + ['rev-parse', '-q', '--verify', ref], capture_output=True)
    return r.stdout.decode().strip() if r.returncode == 0 else None
head = git('rev-parse', '--verify', 'HEAD^{commit}')
tag = git('mktag', inp=b'object ' + head.encode() + b'\ntype commit\ntag fleet-state\ntagger fleet <fleet@localhost> 0 +0000\n\n' + msg)
git('update-ref', target, tag)
shutil.rmtree(real, ignore_errors=True)
# max 9.0.7 (yaadgaar #126 car 7, design 3.2): the run's wall time, for the script, which has no clock. The run
# lock <git-common-dir>/fleet/locks/<task>.json (parked.py claim; task from the state ref) holds started, the
# claim's time: claimed_at is it, elapsed_s is now minus it in whole seconds. No lock, a symlink, an unreadable or
# malformed one, or a start over 5 min ahead: both null (never a guess). Read only; the write above stands.
def wall():
    import calendar, stat, time
    r = subprocess.run(G + ['rev-parse', '--git-common-dir'], capture_output=True)
    if r.returncode != 0:
        return None, None
    common = r.stdout.decode('utf-8', 'surrogateescape').strip()
    common = common if os.path.isabs(common) else os.path.join(wt, common)
    # O_NONBLOCK: a FIFO never blocks; only a regular file is read; any OSError is null
    try:
        fd = os.open(os.path.join(common, 'fleet', 'locks', target.split('/')[2] + '.json'), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except (OSError, ValueError):
        return None, None
    try:
        data = os.read(fd, 4097) if stat.S_ISREG(os.fstat(fd).st_mode) else None
    except OSError:
        data = None
    finally:
        os.close(fd)
    if data is None:
        return None, None
    try:
        started = json.loads(data.decode('utf-8')).get('started') if len(data) <= 4096 else None
        t0 = calendar.timegm(time.strptime(started, '%Y-%m-%dT%H:%M:%SZ'))
    except (ValueError, TypeError, AttributeError, UnicodeDecodeError):
        return None, None
    s = int(time.time() - t0)
    return (started, max(s, 0)) if s >= -300 else (None, None)
claimed_at, elapsed_s = wall()
out = {'head': head, 'state_sha': tag, 'claimed_at': claimed_at, 'elapsed_s': elapsed_s}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
