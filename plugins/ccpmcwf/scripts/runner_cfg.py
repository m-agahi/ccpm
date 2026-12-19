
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
import configparser, fnmatch, hashlib, json, os, re, shlex, subprocess, sys
try:
    import tomllib
except ImportError:
    tomllib = None
# 8.10.5 (yaadgaar #176, Max): the plan stage's runner config check. A plan that adds or changes
# pytest runner config declares its keys in allowed_additions.runner_config, {<path>: {<pytest key>:
# <value, or null for a removal>}} ({} for a file whose pytest keys it does not change). This
# program checks the declaration with the freeze's own allowlist code: the lines between the
# RUNNER_CFG_SHARED markers of hasher.py, read from this program's own dir (one copy; the workflow
# checks the sha256 of the bytes read, shared_sha256, against its hasher.py pin). A finding goes back
# to the planner before plan-audit; the freeze then checks the files against the same declaration.
# Arguments: JSON [allowed_additions, plan_diff, [test_files of each criterion]], and the plan worktree:
# review of #164 (S1): a declared key must change HEAD's value (the plan base), as the freeze requires
# a pasted copy (no file, _PROG name null) has no hasher.py beside it
if _PROG['name'] is None:
    sys.exit('runner_cfg: run from its file (it reads hasher.py beside it)')
_HP = os.path.join(os.path.dirname(os.path.abspath(_fh.name)), 'hasher.py')
with open(_HP, 'rb') as fh:
    _HB = fh.read(1 << 22)
_SM = re.findall(rb'\n# RUNNER_CFG_SHARED_BEGIN\n(.*?)\n# RUNNER_CFG_SHARED_END\n', _HB, re.S)
if len(_SM) != 1 or _HB.count(b'\n# RUNNER_CFG_SHARED_BEGIN\n') != 1:
    sys.exit('runner_cfg: hasher.py has no single shared block')
RC = {'__name__': 'runner_cfg_shared', 'configparser': configparser, 'fnmatch': fnmatch, 'os': os, 're': re, 'shlex': shlex, 'sys': sys, 'tomllib': tomllib}
exec(compile(_SM[0].decode('utf-8'), _HP, 'exec'), RC)
RC_FILES, RC_DEFAULTS, PYTEST_KEYS = RC['RC_FILES'], RC['RC_DEFAULTS'], RC['PYTEST_KEYS']
# a runner config file name in a plan string (a path or prose)
RC_NAME = re.compile(r'(?<![\w.-])((?:[\w.-]+/)*(?:pyproject\.toml|\.?pytest\.(?:ini|toml)|tox\.ini|setup\.cfg))(?![\w-]|\.\w)')

def head_section(git, rel):
    # rel's pytest section at HEAD as {key: value}; {} when HEAD has no such file, no section, or
    # one the freeze's parser cannot read (the freeze then counts every key as changed)
    r = subprocess.run(git + ['cat-file', 'blob', 'HEAD:' + rel], capture_output=True)
    if r.returncode != 0:
        return {}
    try:
        return RC['rc_section'](rel, r.stdout) or {}
    except Exception:
        return {}

def plan_check(aa, plan_diff, tests, git):
    aa = aa if isinstance(aa, dict) else {}
    tests = [t for ts in (tests if isinstance(tests, list) else []) if isinstance(ts, list) for t in ts if isinstance(t, str)]
    named = [x for x in (plan_diff if isinstance(plan_diff, list) else []) + (aa.get('files') if isinstance(aa.get('files'), list) else []) + tests if isinstance(x, str)]
    rc = aa.get('runner_config')
    if rc is None:
        rc = {}
    elif not isinstance(rc, dict):
        return ['allowed_additions.runner_config must be an object {<path>: {<pytest key>: <value>}}']
    rc = dict((os.path.normpath(k), v) for k, v in rc.items())
    out = []
    for rel, keys in sorted(rc.items()):
        if os.path.isabs(rel) or rel.split('/')[0] == '..':
            out.append('allowed_additions.runner_config names ' + rel + ', which is not a path inside the repo')
        elif os.path.basename(rel) not in RC_FILES:
            out.append('allowed_additions.runner_config names ' + rel + ', which is not a pytest runner config file (' + ', '.join(sorted(RC_FILES)) + ')')
        elif not isinstance(keys, dict):
            out.append('allowed_additions.runner_config[' + rel + '] must be an object {<pytest key>: <value>} ({} for none)')
        else:
            # a removal (null) is not read; a removed python_files or norecursedirs falls back to pytest's default
            flat = RC['rc_flat'](keys)
            kv = dict((k, RC_DEFAULTS[k] if v is None else v) for k, v in flat.items() if v is not None or k in RC_DEFAULTS)
            out += RC['narrowing'](rel, kv, tests)
            base = head_section(git, rel)
            for k, v in sorted(flat.items()):
                if v is None and k not in base:
                    out.append('runner config key declared removed is not in HEAD: ' + k + ' (' + rel + ')')
                elif v is not None and k in base and RC['rc_same'](k, v, base[k]):
                    # 8.10.17 (yaadgaar #191.3): compared as the freeze compares HEAD's value with the file's
                    # (rc_same: a key outside VALUE_KEYS raw), so a change the freeze requires declared is
                    # never refused here
                    out.append('runner config key declared by the plan has HEAD\'s value: ' + k + ' (' + rel + "); declare only the keys whose value differs from HEAD")
    seen = set()
    for s in named:
        for m in RC_NAME.findall(s):
            p = os.path.normpath(m)
            # review of #164 (N1): a bare name matches only a declared path with no dir
            if p in seen or p in rc:
                continue
            seen.add(p)
            out.append('the plan names ' + p + ' but allowed_additions.runner_config does not declare its pytest keys')
    if out:
        out.append('declare in allowed_additions.runner_config, per runner config file the plan adds, changes or names, every pytest key it adds, changes or removes ({} when it changes none, e.g. a dependency-only pyproject.toml edit), with the value of addopts, testpaths, python_files and norecursedirs (null for a removal); allowed keys: ' + ', '.join(sorted(PYTEST_KEYS)) + '. With no test setup, prefer requirements-test.txt (or a uv extra) and a root conftest.py over new runner config')
    return out

if len(sys.argv) != 3:
    sys.exit('runner_cfg: two arguments expected: the JSON and the plan worktree')
arg, wt = sys.argv[1], sys.argv[2]
fleet_gitdir(wt)
try:
    data = json.loads(arg)
except ValueError:
    sys.exit('runner_cfg: the argument is not JSON')
if not isinstance(data, list) or len(data) != 3:
    sys.exit('runner_cfg: the argument is not [allowed_additions, plan_diff, test files]')
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
os.chdir('/')
GIT = ['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt)]
if not os.path.isabs(wt) or subprocess.run(GIT + ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], capture_output=True).returncode != 0:
    sys.exit('runner_cfg: the plan worktree has no HEAD commit: ' + wt)
out = {'findings': plan_check(*data, GIT), 'shared_sha256': hashlib.sha256(_HB).hexdigest(), 'args': [arg, wt]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
