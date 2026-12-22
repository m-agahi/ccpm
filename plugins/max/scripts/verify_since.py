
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
# FLEET_PAGED_BEGIN
# max 9.0.11 (yaadgaar #118, car 10 of #126): a path list whose JSON text is over PAGED_INLINE UTF-8 bytes is not
# relayed inline. Its text goes to <scratch>/pages/<key>-<sha256 of its bytes>.json, and the relay carries
# {count, sha256, pages, file} in the list's place, under the digest (pages of PAGE_CP code points: hasher.py page
# mode prints one). The scratch dir is the worktree's sibling scratch/ (the workflow's scratchOf) unless given.
PAGED_INLINE = 4096
PAGE_CP = 32000
def paged(key, xs, scratch=None):
    import hashlib as h, json as j, os as o, re as e, sys as s, tempfile as t
    text = j.dumps(xs, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    data = text.encode('utf-8')
    if len(data) <= PAGED_INLINE:
        return xs
    if scratch is None:
        scratch = e.sub(r'/+[^/]+/*$', '', s.argv[1]) + '/scratch'
    d = scratch + '/pages'
    if not o.path.isabs(scratch) or o.path.islink(scratch) or not o.path.isdir(scratch) or o.path.islink(d):
        s.exit('FLEET_PAGES: the scratch dir is not a directory (or pages/ is a symlink): ' + scratch[:300])
    o.makedirs(d, exist_ok=True)
    sha = h.sha256(data).hexdigest()
    f = d + '/' + key + '-' + sha + '.json'
    fd, tmp = t.mkstemp(dir=d, prefix='.' + key + '-')
    with o.fdopen(fd, 'wb') as fh:
        fh.write(data)
    o.replace(tmp, f)
    return {'count': len(xs), 'sha256': sha, 'pages': -(-len(text) // PAGE_CP), 'file': f}
# FLEET_PAGED_END
import hashlib, json, os, subprocess, sys
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
wt, base, plan_path = sys.argv[1], sys.argv[2], sys.argv[3]
fleet_gitdir(wt)
os.chdir('/')
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', *fleet_git_c(wt)]
def run(*a, ok=(0,)):
    r = subprocess.run(G + list(a), capture_output=True)
    if r.returncode not in ok:
        sys.exit(r.stderr.decode('utf-8', 'replace') or 'git ' + a[0] + ' exited ' + str(r.returncode))
    return r
def z(b):
    return [x.decode('utf-8', 'replace') for x in b.split(b'\0') if x]
head = run('rev-parse', '--verify', 'HEAD^{commit}').stdout.decode().strip()
pc = run('rev-parse', '--verify', base + '^{commit}').stdout.decode().strip()
anc = run('merge-base', '--is-ancestor', pc, head, ok=(0, 1)).returncode == 0
commits, touched, changed = [], [], []
if anc and head != pc:
    # 6.0.1 (2050): the parents name a forge update-branch merge
    for rec in z(run('log', '-z', '--format=%H %P%x01%s', pc + '..' + head).stdout):
        ids, _, subj = rec.partition('\x01')
        sha, *par = ids.split(' ')
        commits.append({'sha': sha, 'subject': subj, 'parents': [p for p in par if p]})
    touched = z(run('log', '-z', '--format=%H', pc + '..' + head, '--', ':(literal)' + plan_path).stdout)
    changed = z(run('diff', '--ignore-submodules=none', '--name-only', '-z', '--no-renames', pc + '..' + head, '--').stdout)
# 6.0.0 security review: any replacement ref fails verify
rr = [x for x in run('for-each-ref', '--format=%(refname)', 'refs/replace/').stdout.decode().splitlines() if x]
out = {'head': head, 'is_ancestor': anc, 'commits_since': commits, 'plan_touched': touched, 'changed_since': paged('changed_since', changed), 'replace_refs': rr, 'args': [wt, base, plan_path]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
