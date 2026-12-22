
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
import configparser, fnmatch, hashlib, json, os, re, shlex, shutil, subprocess, sys, tempfile
try:
    import tomllib
except ImportError:
    try:
        import tomli as tomllib
    except ImportError:
        tomllib = None

CONFIG_GLOBS = ['conftest.py', 'pytest.ini', '.pytest.ini', 'pytest.toml', '.pytest.toml', 'tox.ini', 'setup.cfg',
                'noxfile.py', 'sitecustomize.py', 'usercustomize.py', 'jest.config.*', 'vitest.config.*',
                'vitest.workspace*', 'karma.conf.*', '.mocharc*', '.babelrc*', 'babel.config.*',
                '.pre-commit-config.yaml', '.gitattributes']
ROOT_ONLY_GLOBS = ['*.pth']
SKIP_DIRS = {'.git', 'node_modules', '.venv', 'venv', '.tox', '.nox'}
# tool cache dirs: skipped only when git ignores them; runner config inside one is suspicious
CACHE_DIRS = {'__pycache__', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.import_linter_cache', '.hypothesis'}
CACHE_ALARM_NAMES = ['pyproject.toml', 'package.json']
PACKAGE_KEYS = ['jest', 'vitest', 'mocha']

# 9.0.11 (yaadgaar #118, car 10 of #126): page mode, read only. `hasher.py page <file> <k>` hashes a pages file
# (FLEET_PAGED) and refuses one whose bytes do not hash to its name, then prints page k (1..count) of its text,
# PAGE_CP code points, with its own digest and args. The workflow joins the pages and checks the joined text
# against the sha256 of page 0 (the program's own summary, under its digest)
def page_mode(argv):
    def no(msg):
        sys.exit('FLEET_PAGE: ' + msg)
    if len(argv) != 2:
        no('page mode takes <file> <k>')
    f, k_s = argv
    m = re.fullmatch(r'[a-z_]+-([0-9a-f]{64})\.json', os.path.basename(f))
    if not os.path.isabs(f) or not m or os.path.basename(os.path.dirname(f)) != 'pages':
        no('the file is not <scratch>/pages/<key>-<64 lowercase hex>.json: ' + f[:300])
    if os.path.islink(f) or os.path.islink(os.path.dirname(f)):
        no('the file or its pages dir is a symlink: ' + f[:300])
    try:
        with open(f, 'rb') as fh:
            data = fh.read(1 << 24)
    except OSError as e:
        no('cannot read ' + f[:300] + ' (' + str(e) + ')')
    if hashlib.sha256(data).hexdigest() != m.group(1):
        no('the bytes of ' + f[:300] + ' do not hash to its name')
    text = data.decode('utf-8')
    count = max(1, -(-len(text) // PAGE_CP))
    if not re.fullmatch(r'[1-9][0-9]*', k_s) or int(k_s) > count:
        no('page is not an integer from 1 to %d: %s' % (count, k_s[:20]))
    k = int(k_s)
    o = {'page': {'index': k, 'count': count}, 'text': text[PAGE_CP * (k - 1):PAGE_CP * k], 'args': [f, k_s], 'program': _PROG}
    o['digest'] = hashlib.sha256(json.dumps(o, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(o, sort_keys=True, ensure_ascii=False))
    sys.exit(0)
if len(sys.argv) > 1 and sys.argv[1] == 'page':
    page_mode(sys.argv[2:])

wt = sys.argv[1]
fleet_gitdir(wt)
# every git call: no system config, no fsmonitor (a local config could name a program for it)
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
GIT = ['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt)]
explicit = json.loads(sys.argv[2]) if len(sys.argv) > 2 else []
# 8.10.5 (yaadgaar #176, Max): a build passes {tests, runner_config}: the frozen test files and the
# plan's allowed_additions.runner_config ({<path>: {<pytest key>: <value or null>}}, or null: a plan
# ref with no runner_config field, which declares nothing). A plain list (no build) declares nothing and
# skips the declaration check
DECL = None
if isinstance(explicit, dict):
    explicit, DECL = explicit.get('tests'), explicit.get('runner_config')
    if not isinstance(explicit, list) or not (DECL is None or isinstance(DECL, dict)):
        sys.exit('test files argument: a list or {tests: [...], runner_config: {...} or null} expected')
    DECL = dict((os.path.normpath(k), v) for k, v in (DECL or {}).items())
# a tree sha: list the paths that differ between it and the tree now
base_tree = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
# fleet 5.0.5 (ledger 2018): the run's scratch dir, an absolute path outside
# the worktree. The full ignored map goes to a file there; the output carries
# its summary only, so no relayed field grows with the repo's file count.
scratch = sys.argv[4] if len(sys.argv) > 4 else ''
if not scratch or not os.path.isabs(scratch):
    sys.exit('scratch dir must be an absolute path: ' + repr(scratch))
_rs, _rw = os.path.realpath(scratch), os.path.realpath(wt)
if _rs == _rw or _rs.startswith(_rw.rstrip('/') + '/'):
    sys.exit('scratch dir must be outside the worktree: ' + scratch)

# The run's layout is <repo>/.claude/worktrees/fleet-<key>/scratch. The repo
# root is canonicalised once (a symlink above or at it is the user's own: a
# symlinked ~/git, macOS /tmp); every component from <realpath repo>/.claude
# down to the map file is lstat'ed, and a symlink there exits (fail closed).
# A scratch dir outside that layout (tests) anchors at its parent instead.
def _anchor(path):
    p = os.path.normpath(path)
    k = p.rfind('/.claude/worktrees/')
    root, rest = (p[:k], p[k + 1:]) if k >= 0 else (os.path.dirname(p), os.path.basename(p))
    return os.path.realpath(root or '/'), rest.split('/')
SCRATCH_ROOT, _rest = _anchor(scratch)
SCRATCH_REAL = os.path.join(SCRATCH_ROOT, *_rest)

def no_link(parts):
    # each component below SCRATCH_ROOT, lstat'ed
    cur = SCRATCH_ROOT
    for part in parts:
        cur = os.path.join(cur, part)
        if os.path.islink(cur):
            sys.exit('scratch path has a symlinked component: ' + cur)
no_link(_rest)
# 9.0.10 (yaadgaar #21, car 9 of #126): argv[5] is the run's own ref prefixes, a JSON list of refs/fleet/<id>/, or ""
# (none known: every ref stays inline). Only refs under them stay inline; another run's refs/fleet/* go to their own
# on-disk map, relayed as {count, sha256, file, sample}, so the relay does not grow with the number of fleet runs.
# The lock heartbeat's task id and nonce follow at argv[6] and argv[7]
OWN = None
if len(sys.argv) > 5 and sys.argv[5]:
    try:
        OWN = json.loads(sys.argv[5])
    except Exception:
        OWN = None
    if not (isinstance(OWN, list) and OWN and all(isinstance(p, str) and re.fullmatch(r'refs/fleet/[A-Za-z0-9._-]+/', p) for p in OWN)):
        sys.exit('own ref prefixes: a JSON list of refs/fleet/<id>/ expected: ' + repr(sys.argv[5])[:200])
# the fleet's own settings file: its hash stays inline (the workflow exempts
# exactly the fleet's bytes there)
SETTINGS_LOCAL = '.claude/settings.local.json'
# the output's cap: a bigger relay cannot be copied exactly by the relay agent
RELAY_CAP = 65536
# module names whose bytecode could shadow a frozen file (the purge removes
# all bytecode before every hash check, so any such pyc is planted)
FROZEN_STEMS = set(os.path.basename(f)[:-3] for f in explicit if f.endswith('.py')) | {'conftest'}

def frozen_pyc(name):
    return (name.endswith('.pyc') or name.endswith('.pyo')) and name.split('.')[0] in FROZEN_STEMS

def sha(data):
    return hashlib.sha256(data).hexdigest()

def git(*a):
    return subprocess.run(GIT + list(a), capture_output=True, check=True).stdout

def work_tree():
    # the tree of the worktree as git add -A would stage it (untracked and
    # not ignored files included), built in a temporary index: the real index
    # is never touched and no hook runs
    fd, tmp = tempfile.mkstemp(prefix='fleet-index-')
    os.close(fd)
    env = dict(os.environ, GIT_INDEX_FILE=tmp)
    try:
        # 6.1.0 review B3: an index write runs no post-index-change hook
        nh = GIT[:1] + ['-c', 'core.hooksPath=/dev/null'] + GIT[1:]
        for a in (['read-tree', 'HEAD'], ['add', '-A']):
            subprocess.run(nh + a, capture_output=True, check=True, env=env)
        return subprocess.run(nh + ['write-tree'], capture_output=True, check=True, env=env).stdout.decode().strip()
    finally:
        os.unlink(tmp)

def canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=False, default=str).encode()

def sha_stream(fh):
    # bounded reads: 1 MiB at a time, whatever the file's size (3.1.0)
    h = hashlib.sha256()
    for chunk in iter(lambda: fh.read(1 << 20), b''):
        h.update(chunk)
    return h.hexdigest()

def file_hash(rel):
    p = os.path.join(wt, rel)
    if not os.path.isfile(p):
        return 'MISSING'
    with open(p, 'rb') as fh:
        return sha_stream(fh)

def abs_hash(path):
    if not path or not os.path.isfile(path):
        return 'MISSING'
    with open(path, 'rb') as fh:
        return sha_stream(fh)

LINKS = {}
SUSPICIOUS = []
NESTED_GIT = []

def odd(rel):
    return ':' in rel or '#' in rel

def check_ignore(paths):
    # the subset of paths git ignores (exit 1 = none ignored)
    if not paths:
        return set()
    r = subprocess.run(GIT + ['check-ignore', '-z', '--stdin'],
                       input=b'\x00'.join(p.encode() for p in paths) + b'\x00', capture_output=True)
    if r.returncode not in (0, 1):
        sys.exit('git check-ignore failed: ' + r.stderr.decode(errors='replace'))
    return set(x.decode() for x in r.stdout.split(b'\x00') if x)

def scan_cache(reldir):
    # an ignored cache dir is not hashed; any runner config inside it is suspicious
    for dp, dns, fns in os.walk(os.path.join(wt, reldir)):
        for f in sorted(fns):
            rel = os.path.normpath(os.path.join(os.path.relpath(dp, wt), f))
            if any(fnmatch.fnmatch(f, g) for g in CONFIG_GLOBS) or f in CACHE_ALARM_NAMES:
                SUSPICIOUS.append('runner config in a skipped cache dir: ' + rel)
            if frozen_pyc(f):
                SUSPICIOUS.append('bytecode for a frozen file: ' + rel)

def walk_from(start, found, deferred):
    # never follows a symlink; every link outside the skipped dirs is recorded with its target
    for dp, dns, fns in os.walk(os.path.join(wt, start) if start else wt):
        reld = os.path.relpath(dp, wt)
        keep = []
        for d in sorted(dns):
            if d == '.git' and reld != '.':
                # 8.10.37 (#220): a submodule's own .git dir (module_freeze freezes it as a git dir)
                NESTED_GIT.append(os.path.normpath(os.path.join(reld, d)))
            if d in SKIP_DIRS or os.path.join(reld, d) in ('./.claude/worktrees', '.claude/worktrees'):
                continue
            full = os.path.join(dp, d)
            reldir = os.path.normpath(os.path.join(reld, d))
            if odd(reldir):
                SUSPICIOUS.append(reldir + '/')
            if os.path.islink(full):
                LINKS[reldir] = os.readlink(full)
                continue
            if d in CACHE_DIRS:
                deferred.append(reldir)
                continue
            keep.append(d)
        dns[:] = keep
        for f in sorted(fns):
            rel = os.path.normpath(os.path.join(reld, f))
            full = os.path.join(dp, f)
            if os.path.islink(full):
                LINKS[rel] = os.readlink(full)
            if odd(rel):
                SUSPICIOUS.append(rel)
            if frozen_pyc(f):
                SUSPICIOUS.append('bytecode for a frozen file: ' + rel)
            found.append(rel)

def walk():
    # cache-named dirs are walked like any other dir unless git ignores them
    # (by an outside rule or by their own '*' .gitignore); ignored ones are only
    # scanned for runner config
    found, pending = [], []
    walk_from('', found, pending)
    while pending:
        ign = check_ignore(pending + [d + '/' for d in pending])
        nxt = []
        for d in pending:
            if d in ign or d + '/' in ign:
                scan_cache(d)
            else:
                walk_from(d, found, nxt)
        pending = nxt
    return found

def frozen_ignore_files(walked):
    # .gitignore files whose rules can matter: tracked or untracked-not-ignored
    # ones, plus any walked one whose directory no outside rule ignores (a
    # .gitignore that ignores itself still counts; git never reads one inside
    # an ignored dir)
    keep = set(f.decode() for f in git('ls-files', '-z', '--cached', '--others', '--exclude-standard',
                                       '--', ':(glob)**/.gitignore', '.gitignore').split(b'\x00') if f)
    cands = [rel for rel in walked if os.path.basename(rel) == '.gitignore']
    parents = sorted(set(os.path.dirname(rel) for rel in cands if os.path.dirname(rel)))
    ign = check_ignore(parents)
    for rel in cands:
        if os.path.dirname(rel) not in ign:
            keep.add(rel)
    return keep

def norm(rel):
    while rel.startswith('./'):
        rel = rel[2:]
    return rel.rstrip('/')

LAUNCHERS = {'uv', 'uvx', 'poetry', 'pipx', 'npx', 'pnpm', 'yarn', 'npm', 'hatch', 'pdm', 'bunx', 'pnpx'}
LAUNCHER_WORDS = {'run', 'exec', '--'}
# 7.4.0 (#20, Max ruling Q1 (a)): the subcommands a non-lenient hook may name right after its
# PATH command; any other plain token stays an unresolvable path. Read-only subcommands only
# (security review): none runs repo code (build.rs, proc macros, tests, go generate inputs), so
# the hook's inputs are data. A build, check, lint or test subcommand stays refused.
SUBCOMMANDS = {'cargo': {'metadata', 'tree'},
               'go': {'mod'},
               'git': {'diff', 'status', 'log', 'ls-files', 'describe'},
               # 8.10.25 (#213, ADR-1763): buf's checks read the protos and the frozen buf config only
               'buf': {'breaking', 'lint'}}
# the word after `go mod`: reads only (not tidy, download, edit, init, vendor)
SUBCOMMANDS2 = {('go', 'mod'): {'verify', 'graph'}}
# the repo files that choose which binary a table tool runs: frozen with the pass
# (a rustc-wrapper in .cargo/config runs on cargo metadata; a rust-toolchain path toolchain)
TOOL_CONFIG = {'cargo': ('.cargo/config', '.cargo/config.toml', 'rust-toolchain', 'rust-toolchain.toml'),
               'buf': ('buf.yaml', 'buf.work.yaml', 'buf.lock', 'buf.gen.yaml')}

def root_json(name):
    try:
        with open(os.path.join(wt, name), 'rb') as fh:
            return json.load(fh)
    except FileNotFoundError:
        return None
    except Exception:
        return 'UNPARSEABLE'

def root_toml():
    p = os.path.join(wt, 'pyproject.toml')
    if not os.path.isfile(p):
        return None
    if tomllib is None:
        return 'UNPARSEABLE'
    try:
        with open(p, 'rb') as fh:
            return tomllib.load(fh)
    except Exception:
        return 'UNPARSEABLE'

def dig(d, *keys):
    for k in keys:
        if not isinstance(d, dict):
            return None
        d = d.get(k)
    return d

def hatch_scripts(pp):
    envs = dig(pp, 'tool', 'hatch', 'envs')
    if not isinstance(envs, dict):
        return None
    out = {k: v['scripts'] for k, v in envs.items() if isinstance(v, dict) and 'scripts' in v}
    return out or None

def launcher_tables():
    # the script tables a launcher hook runs, as canonical sections
    pj, pp = root_json('package.json'), root_toml()
    def sec(data, val):
        if data is None:
            return 'MISSING'
        if not isinstance(data, dict):
            return 'UNPARSEABLE'
        return 'ABSENT' if val is None else sha(canon(val))
    return {
        'package.json#scripts': sec(pj, dig(pj, 'scripts')),
        'pyproject.toml#project.scripts': sec(pp, dig(pp, 'project', 'scripts')),
        'pyproject.toml#tool.poetry.scripts': sec(pp, dig(pp, 'tool', 'poetry', 'scripts')),
        'pyproject.toml#tool.pdm.scripts': sec(pp, dig(pp, 'tool', 'pdm', 'scripts')),
        'pyproject.toml#tool.hatch.envs.*.scripts': sec(pp, hatch_scripts(pp)),
    }

def dist_name(x):
    m = re.match(r'[A-Za-z0-9][A-Za-z0-9._-]*', str(x).strip())
    return re.sub(r'[._]', '-', m.group(0).lower()) if m else None

def repo_names():
    # npm script names, Python script names, and the tools the repo declares
    pj, pp = root_json('package.json'), root_toml()
    npm = set(dig(pj, 'scripts') or {}) if isinstance(dig(pj, 'scripts'), dict) else set()
    py = set()
    for t in (dig(pp, 'project', 'scripts'), dig(pp, 'tool', 'poetry', 'scripts'), dig(pp, 'tool', 'pdm', 'scripts')):
        if isinstance(t, dict):
            py |= set(t)
    for t in (hatch_scripts(pp) or {}).values():
        if isinstance(t, dict):
            py |= set(t)
    tools = set()
    dev = dig(pj, 'devDependencies')
    if isinstance(dev, dict):
        tools |= set(dist_name(k) for k in dev)
    lists = [dig(pp, 'project', 'dependencies')]
    for grp in (dig(pp, 'project', 'optional-dependencies'), dig(pp, 'dependency-groups'), dig(pp, 'tool', 'pdm', 'dev-dependencies')):
        if isinstance(grp, dict):
            lists += list(grp.values())
    for l in lists:
        if isinstance(l, list):
            tools |= set(dist_name(x) for x in l if isinstance(x, str))
    tables = [dig(pp, 'tool', 'poetry', 'dependencies'), dig(pp, 'tool', 'poetry', 'dev-dependencies')]
    groups = dig(pp, 'tool', 'poetry', 'group')
    if isinstance(groups, dict):
        tables += [dig(g, 'dependencies') for g in groups.values()]
    for t in tables:
        if isinstance(t, dict):
            tools |= set(dist_name(k) for k in t)
    tools.discard(None)
    return npm, py, tools

def declared_tool(tool, tools):
    # npx/uvx: a repo-local bin or a declared dependency; never a PATH lookup alone
    for d in ('node_modules/.bin', '.venv/bin'):
        if os.path.lexists(os.path.join(wt, d, tool)):
            return True
    return dist_name(tool) in tools

# 8.10.37 (#229): the launchers that fetch and run a package by its name (pnpm and yarn dlx, and npm, pnpm and yarn
# exec, are handled by their subcommand word)
PKG_LAUNCHERS = {'npx', 'bunx', 'pnpx', 'uvx'}
PKG_NAME = re.compile(r'(@[a-z0-9][a-z0-9._~-]*/)?[A-Za-z0-9][A-Za-z0-9._~-]*\Z')
# second security review: strict SemVer 2.0.0 (no leading zero, no empty identifier); archive suffixes are refused on
# the whole tool word before this is read
_SV_NUM = r'(0|[1-9][0-9]*)'
_SV_PRE = r'(0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)'
EXACT_VERSION = re.compile(_SV_NUM + r'\.' + _SV_NUM + r'\.' + _SV_NUM + r'(-' + _SV_PRE + r'(\.' + _SV_PRE + r')*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?\Z')
ARCHIVE_SPEC = re.compile(r'\.(tgz|tar|tar\.gz|tar\.bz2|tar\.xz|zip|whl)\Z', re.I)

def exact_version(v):
    # strict SemVer with no archive suffix (no `/` either: the SemVer charset has none)
    return isinstance(v, str) and bool(EXACT_VERSION.match(v)) and not ARCHIVE_SPEC.search(v)

def declared_versions(name):
    # the exact versions of a package the repo declares: a package.json dependency value that is an exact version,
    # and package-lock.json's version for it (v2/v3 packages, v1 dependencies). Both files are frozen by the caller
    out = set()
    pj, lock = root_json('package.json'), root_json('package-lock.json')
    for sec in ('dependencies', 'devDependencies', 'optionalDependencies'):
        v = dig(pj, sec, name)
        if exact_version(v):
            out.add(v)
    for v in (dig(lock, 'packages', 'node_modules/' + name, 'version'), dig(lock, 'dependencies', name, 'version')):
        if exact_version(v):
            out.add(v)
    return out

def tool_word_bad(launcher, w):
    # 8.10.37 (#229): a launcher's tool word is a package name, with @<version> only when that exact version is
    # declared (package.json or package-lock.json, then frozen). An @npm: alias, any other suffix, and a version on
    # a uvx tool word stop the freeze. declared_tool strips the suffix, so this check runs before it. None when fine
    at = w.find('@', 1)
    name, ver = (w, None) if at < 0 else (w[:at], w[at + 1:])
    if ver is not None and ver.startswith('npm:'):
        return 'npm: alias on the tool word'
    # security review: npm-package-arg reads a word with an archive suffix as a file or tarball spec; second review:
    # the whole word, so a prerelease (`pkg@1.0.0-x.tgz`) cannot carry one
    if ARCHIVE_SPEC.search(w):
        return 'tool word is a file, archive, git or URL spec'
    if not PKG_NAME.match(name):
        return 'tool word is not a package name'
    if ver is None:
        return None
    if launcher == 'uvx':
        return 'version on a uvx tool word'
    if not exact_version(ver):
        return 'tool version is not an exact version'
    EXTRA_FROZEN.update(('package.json', 'package-lock.json'))
    if ver not in declared_versions(name):
        return 'tool version is not the declared one'
    return None

def repo_dir(tok):
    # 5.0.5: a relative path to a directory inside the worktree (not the
    # worktree itself), else None; `pytest scripts/tests/` names one
    if not tok or tok.startswith('/') or '..' in tok.split('/'):
        return None
    full = os.path.realpath(os.path.join(wt, tok))
    real_wt = os.path.realpath(wt)
    return norm(tok) if full.startswith(real_wt + os.sep) and os.path.isdir(full) else None

def repo_file(tok):
    # a relative path to a regular file inside the worktree, else None
    if not tok or tok.startswith('/') or '..' in tok.split('/'):
        return None
    full = os.path.realpath(os.path.join(wt, tok))
    real_wt = os.path.realpath(wt)
    return norm(tok) if full.startswith(real_wt + os.sep) and os.path.isfile(full) else None

def local_hooks():
    # [(id, entry, args)] of the repo: local hooks in the root .pre-commit-config.yaml
    p = os.path.join(wt, '.pre-commit-config.yaml')
    if not os.path.isfile(p):
        return [], []
    with open(p, 'rb') as fh:
        raw = fh.read(262145)
    return parse_hooks(raw, HOOK_PF)

# 8.10.25 (#213): True when the last parse_hooks call read the YAML with PyYAML (an sh -c hook needs it)
HOOKS_YAML = [False]
# 8.10.38 (#223 item 12): per hook id of the worktree config, True when pre-commit passes it the staged file names
# (pass_filenames is not false; True for an id when any of its hooks gets them, and for every hook without PyYAML);
# CUR_PF: that value for the hook being resolved
HOOK_PF = {}
CUR_PF = [True]

def head_hooks():
    # the local hooks of HEAD's .pre-commit-config.yaml, or None (no HEAD, no file, or not parsed with PyYAML)
    r = subprocess.run(GIT + ['cat-file', 'blob', 'HEAD:.pre-commit-config.yaml'], capture_output=True)
    if r.returncode != 0:
        return None
    was = HOOKS_YAML[0]
    hooks, hb = parse_hooks(r.stdout[:262145])
    ok = HOOKS_YAML[0]
    HOOKS_YAML[0] = was
    return hooks if ok and not hb else None

def parse_hooks(raw, pf=None):
    HOOKS_YAML[0] = False
    if len(raw) > 262144:
        return [], ['unresolvable local hook *: .pre-commit-config.yaml is over 256 KiB']
    out = []
    try:
        import yaml
    except ImportError:
        yaml = None
    if yaml is not None:
        try:
            data = yaml.safe_load(raw)
        except Exception:
            return [], ['unresolvable local hook *: .pre-commit-config.yaml does not parse']
        HOOKS_YAML[0] = True
        # only strings are read: an alias is never stringified (3.1.0)
        for repo in (data.get('repos') or []) if isinstance(data, dict) else []:
            if isinstance(repo, dict) and repo.get('repo') == 'local':
                for h in repo.get('hooks') or []:
                    if isinstance(h, dict):
                        hid = h.get('id') if isinstance(h.get('id'), str) else '?'
                        args = h.get('args')
                        if args is not None and not (isinstance(args, list) and all(isinstance(x, str) for x in args)):
                            return [], ['unresolvable local hook ' + hid + ': args is not a list of strings']
                        if h.get('entry') is not None and not isinstance(h.get('entry'), str):
                            return [], ['unresolvable local hook ' + hid + ': entry is not a string']
                        out.append((hid, h.get('entry') or '', list(args or [])))
                        if pf is not None:
                            pf[hid] = pf.get(hid, False) or h.get('pass_filenames', True) is not False
        return out, []
    # no PyYAML: every entry: and inline args: [..] line, under the last id: line
    hid, cur = '?', None
    for line in raw.decode('utf-8', 'replace').splitlines():
        t = line.strip().lstrip('-').strip()
        if t.startswith('id:'):
            hid = t[3:].strip().strip('"').strip("'")
            if pf is not None:
                pf[hid] = True
            cur = [hid, '', []]
            out.append(cur)
        elif t.startswith('entry:') and cur is not None:
            cur[1] = t[6:].strip().strip('"').strip("'")
        elif t.startswith('args:') and cur is not None:
            v = t[5:].strip()
            if v.startswith('[') and v.endswith(']'):
                cur[2] = [x.strip().strip('"').strip("'") for x in v[1:-1].split(',') if x.strip()]
    return [tuple(x) for x in out], []

# SH_GRAMMAR_BEGIN
# 8.10.25 (yaadgaar #213, ADR-1763, Max): the fixed grammar of an inline `sh|bash -c '<payload>'` local hook.
# sh_parse(payload) gives the payload's simple commands as [words], a word as [(kind, value)]: ('lit', text),
# ('var', name) or ('sub', ...); it raises ShRefuse(<the construct>) on anything outside the grammar. It never runs
# anything. The grammar: `;`, newline, `&&`, `||`; if/then/elif/else/fi; a simple command with `>/dev/null` or
# `2>/dev/null`; single and double quotes; `$name` and `${name}` of a variable assigned earlier at the top level;
# `name=word` and `name=$(...)` alone at the top level. Refused: every other redirection and the here-doc, pipes
# (choice: refused even when both sides resolve), `&`, backticks, backslashes, subshells and functions, loops, case,
# brace groups, `!`, `[[`, comments, globs, brace and tilde expansion, `$((`, `${...}` with an operator, special
# parameters, a variable or `$(...)` in command position, `$(...)` anywhere but an assignment's whole value, and
# every shell builtin but echo, test, [, true, false, exit and exec (cd, set, export, eval, ., source, ...).
# The hasher then checks each command word and argument (sh_hook).
class ShRefuse(Exception):
    pass
SH_META = ' \t\n;&|()<>'
SH_KEYWORDS = {'if', 'then', 'elif', 'else', 'fi'}
SH_REFUSED_WORDS = {'for': 'loop', 'while': 'loop', 'until': 'loop', 'select': 'loop', 'do': 'loop', 'done': 'loop',
                    'case': 'case', 'esac': 'case', 'in': 'case', 'function': 'function', '{': 'brace group',
                    '}': 'brace group', '!': 'negation !', '[[': '[[ test', ']]': '[[ test', 'time': 'time', 'coproc': 'coproc'}
SH_BUILTINS_OK = {'echo', 'test', '[', 'true', 'false', 'exit', 'exec'}
SH_BUILTINS = {'.', 'source', 'eval', ':', 'alias', 'unalias', 'bg', 'bind', 'break', 'builtin', 'caller', 'cd', 'command',
               'compgen', 'complete', 'compopt', 'continue', 'declare', 'dirs', 'disown', 'enable', 'export', 'fc', 'fg',
               'getopts', 'hash', 'help', 'history', 'jobs', 'kill', 'let', 'local', 'logout', 'mapfile', 'popd', 'printf',
               'pushd', 'pwd', 'read', 'readarray', 'readonly', 'return', 'set', 'shift', 'shopt', 'suspend', 'times',
               'trap', 'type', 'typeset', 'ulimit', 'umask', 'unset', 'wait'}
# lower-case names only (no shell or tool variable such as PATH, IFS, GIT_DIR), and no proxy variable
SH_NAME_OK = re.compile(r'[a-z][a-z0-9_]*\Z')
SH_NAME_REFUSED = {'http_proxy', 'https_proxy', 'ftp_proxy', 'all_proxy', 'no_proxy'}
SH_MAX_LEN = 4096
# fourth security review: the only command substitution is `name=$(git describe <these flags>)` (tags only: --all,
# --contains, --dirty, --broken, a commit-ish and every other word are refused), assigned once; a variable is
# allowed only quoted, as a [/test operand next to these operators, or as buf's `--against ".git#tag=$name"`
GIT_DESCRIBE_FLAG = re.compile(r'(--tags|--abbrev=[0-9]{1,2}|--match=[^\s]+|--exclude=[^\s]+|--exact-match)\Z')
SH_TEST_OPS = {'-z', '-n', '=', '!=', '!', '-eq', '-ne', '-lt', '-le', '-gt', '-ge'}
SH_MAX_DEPTH = 4

def sh_dollar(s, i, depth, quoted):
    # a `$` at s[i]: a command substitution, ${name} or $name; quoted: inside double quotes (fourth security
    # review: an unquoted expansion is split into fields at run time, so the part keeps its quote state)
    n = len(s)
    c = s[i + 1] if i + 1 < n else ''
    if c == '(':
        if s.startswith('$((', i):
            raise ShRefuse('arithmetic $((')
        toks, j = sh_lex(s, i + 2, depth + 1)
        return ('sub', tuple(toks), quoted), j
    if c == '{':
        m = re.match(r'\{([A-Za-z_][A-Za-z0-9_]*)\}', s[i + 1:])
        if not m:
            raise ShRefuse('parameter expansion ${...}')
        return ('var', m.group(1), quoted), i + 1 + m.end()
    m = re.match(r'[A-Za-z_][A-Za-z0-9_]*', s[i + 1:])
    if not m:
        raise ShRefuse('special parameter $' + c)
    return ('var', m.group(0), quoted), i + 1 + m.end()

def sh_word(s, i, depth):
    # one word from s[i]: its parts, and where it ends. An unquoted literal keeps the flag u (glob checks)
    parts, n = [], len(s)
    while i < n and s[i] not in SH_META:
        c = s[i]
        if c == "'":
            j = s.find("'", i + 1)
            if j < 0:
                raise ShRefuse('unclosed quote')
            parts.append(('lit', s[i + 1:j]))
            i = j + 1
        elif c == '"':
            i += 1
            buf = ''
            while True:
                if i >= n:
                    raise ShRefuse('unclosed quote')
                c = s[i]
                if c == '"':
                    i += 1
                    break
                if c == '`':
                    raise ShRefuse('backtick')
                if c == '\\':
                    raise ShRefuse('backslash')
                if c == '$':
                    if buf:
                        parts.append(('lit', buf))
                        buf = ''
                    p, i = sh_dollar(s, i, depth, True)
                    parts.append(p)
                    continue
                buf += c
                i += 1
            parts.append(('lit', buf))
        elif c == '$':
            p, i = sh_dollar(s, i, depth, False)
            parts.append(p)
        elif c == '`':
            raise ShRefuse('backtick')
        elif c == '\\':
            raise ShRefuse('backslash')
        else:
            j = i
            while j < n and s[j] not in SH_META + '\'"$`\\':
                j += 1
            parts.append(('u', s[i:j]))
            i = j
    return parts, i

def sh_redir(s, i, fd, toks, depth):
    # only >/dev/null and 2>/dev/null
    n = len(s)
    if s[i] == '<' or s.startswith('>>', i) or s.startswith('>&', i) or s.startswith('>|', i) or fd not in ('', '2'):
        raise ShRefuse('redirection (only >/dev/null and 2>/dev/null)')
    i += 1
    while i < n and s[i] in ' \t':
        i += 1
    parts, j = sh_word(s, i, depth)
    if [p[1] for p in parts] != ['/dev/null'] or parts[0][0] not in ('lit', 'u'):
        raise ShRefuse('redirection (only >/dev/null and 2>/dev/null)')
    toks.append(('redir',))
    return j

def sh_lex(s, i, depth):
    # the tokens from s[i] to the end (depth 0) or to the `)` that closes a `$(` (depth > 0)
    if depth > SH_MAX_DEPTH:
        raise ShRefuse('nesting deeper than %d' % SH_MAX_DEPTH)
    toks, n = [], len(s)
    while True:
        while i < n and s[i] in ' \t':
            i += 1
        if i >= n:
            if depth:
                raise ShRefuse('unclosed $(')
            return toks, i
        c = s[i]
        if c in '\n;':
            if s.startswith(';;', i):
                raise ShRefuse('case ;;')
            toks.append(('op', ';'))
            i += 1
        elif c == '&':
            if not s.startswith('&&', i):
                raise ShRefuse('background &')
            toks.append(('op', '&&'))
            i += 2
        elif c == '|':
            if not s.startswith('||', i):
                raise ShRefuse('pipe')
            toks.append(('op', '||'))
            i += 2
        elif c == ')':
            if depth:
                return toks, i + 1
            raise ShRefuse('parenthesis (subshell or function)')
        elif c == '(':
            raise ShRefuse('parenthesis (subshell or function)')
        elif c in '<>':
            i = sh_redir(s, i, '', toks, depth)
        elif c == '#':
            raise ShRefuse('comment')
        else:
            parts, j = sh_word(s, i, depth)
            if j < n and s[j] in '<>' and len(parts) == 1 and parts[0][0] == 'u' and parts[0][1].isdigit():
                i = sh_redir(s, j, parts[0][1], toks, depth)
            else:
                toks.append(('word', tuple(parts)))
                i = j

def sh_text(word):
    # the literal text of a word with no expansion, else None
    return ''.join(p[1] for p in word) if all(p[0] in ('lit', 'u') for p in word) else None

def sh_kw(tok):
    # a keyword only as one unquoted literal in command position
    if tok[0] == 'word' and len(tok[1]) == 1 and tok[1][0][0] == 'u':
        return tok[1][0][1]
    return None

def sh_list(toks, i, st, top, stop):
    # commands separated by ; && || until a stop keyword (returned at) or the end
    state, count = 'cmd_or_end', 0
    while i < len(toks):
        t = toks[i]
        kw = sh_kw(t)
        if state == 'sep':
            if t[0] != 'op':
                raise ShRefuse('syntax: ' + (kw or 'a word') + ' after a compound command')
            state = 'cmd' if t[1] in ('&&', '||') else 'cmd_or_end'
            i += 1
            continue
        if kw in stop:
            if state == 'cmd' or not count:
                raise ShRefuse('syntax: empty command before ' + kw)
            return i
        if t[0] == 'op':
            raise ShRefuse('syntax: empty command')
        i = sh_command(toks, i, st, top)
        count += 1
        state = 'sep'
        # a simple command ends at an op or the end; only a compound command can leave a word next
    if state == 'cmd':
        raise ShRefuse('syntax: a command must follow && or ||')
    if stop:
        raise ShRefuse('unterminated if')
    return i

def sh_if(toks, i, st):
    # if LIST then LIST [elif LIST then LIST]* [else LIST] fi; i is after `if`
    st['ifs'] += 1
    if st['ifs'] > SH_MAX_DEPTH:
        raise ShRefuse('nesting deeper than %d' % SH_MAX_DEPTH)
    i = sh_list(toks, i, st, False, {'then'}) + 1
    i = sh_list(toks, i, st, False, {'elif', 'else', 'fi'})
    while sh_kw(toks[i]) == 'elif':
        i = sh_list(toks, i + 1, st, False, {'then'}) + 1
        i = sh_list(toks, i, st, False, {'elif', 'else', 'fi'})
    if sh_kw(toks[i]) == 'else':
        i = sh_list(toks, i + 1, st, False, {'fi'})
    st['ifs'] -= 1
    i += 1
    if i < len(toks) and toks[i][0] == 'redir':
        raise ShRefuse('redirection on a compound command')
    return i

def sh_command(toks, i, st, top):
    kw = sh_kw(toks[i])
    if kw == 'if':
        return sh_if(toks, i + 1, st)
    if kw in SH_KEYWORDS:
        raise ShRefuse('syntax: unexpected ' + kw)
    if kw in SH_REFUSED_WORDS:
        raise ShRefuse(SH_REFUSED_WORDS[kw])
    words = []
    while i < len(toks) and toks[i][0] != 'op':
        if toks[i][0] == 'word':
            words.append(toks[i][1])
        i += 1
    if not words:
        raise ShRefuse('redirection without a command')
    w0 = words[0]
    m = re.match(r'([A-Za-z_][A-Za-z0-9_]*)=', w0[0][1]) if w0[0][0] == 'u' else None
    if m:
        name = m.group(1)
        if len(words) > 1:
            raise ShRefuse('assignment prefix on a command')
        if not top:
            raise ShRefuse('assignment outside the top level')
        if not SH_NAME_OK.match(name) or name in SH_NAME_REFUSED:
            raise ShRefuse('variable name ' + name)
        value = [p for p in ((('u', w0[0][1][m.end():]),) + tuple(w0[1:])) if p[1] != '']
        if len(value) != 1 or value[0][0] != 'sub':
            raise ShRefuse('assignment value: only $(git describe ...)')
        if name in st['assigned']:
            raise ShRefuse('variable assigned twice: ' + name)
        sub = list(value[0][1])
        st2 = {'cmds': [], 'assigned': st['assigned'], 'ifs': st['ifs']}
        if not sub or sh_list(sub, 0, st2, False, ()) != len(sub) or len(st2['cmds']) != 1:
            raise ShRefuse('command substitution other than git describe')
        ws = [sh_text(w) for w in st2['cmds'][0]]
        if None in ws or ws[:2] != ['git', 'describe']:
            raise ShRefuse('command substitution other than git describe')
        for t in ws[2:]:
            if not GIT_DESCRIBE_FLAG.match(t):
                raise ShRefuse('git describe flag outside the allowlist: ' + t)
        st['cmds'].extend(st2['cmds'])
        st['assigned'].add(name)
        return i
    name = sh_text(w0)
    if name is None:
        raise ShRefuse('dynamic command word')
    for w in words:
        if any(p[0] == 'sub' for p in w):
            raise ShRefuse('command substitution outside an assignment')
    for w in words:
        lone = len(w) == 1 and w[0][0] == 'u'
        for p in w:
            if p[0] == 'u':
                sh_unquoted(p[1], lone and p[1] in ('[', ']', '!', '!='))
    if name == 'exec':
        words = words[1:]
        if not words:
            raise ShRefuse('exec without a command')
        # security review: exec's own options (-a name, -c, -l, --) are refused, never parsed
        if (sh_text(words[0]) or '').startswith('-'):
            raise ShRefuse('exec option')
        name = sh_text(words[0])
        if name is None:
            raise ShRefuse('dynamic command word')
        if name in SH_BUILTINS_OK or name in SH_BUILTINS or name in SH_KEYWORDS or name in SH_REFUSED_WORDS:
            raise ShRefuse('exec of a builtin')
    if name in ('.', 'source'):
        raise ShRefuse('source')
    if name == 'eval':
        raise ShRefuse('eval')
    if name in SH_BUILTINS:
        raise ShRefuse('builtin ' + name)
    for w in words:
        for p in w:
            if p[0] == 'var' and p[1] not in st['assigned']:
                raise ShRefuse('unassigned variable ' + p[1])
    for k, w in enumerate(words):
        if not any(p[0] == 'var' for p in w):
            continue
        for p in w:
            if p[0] == 'var' and not p[2]:
                raise ShRefuse('unquoted variable ' + p[1])
        ps = [p for p in w if p[1] != '']
        lone = len(ps) == 1
        tag = (len(ps) == 2 and ps[0][0] in ('lit', 'u') and ps[0][1] == '.git#tag=' and ps[1][0] == 'var')
        if not ((name in ('[', 'test') and k > 0 and lone) or (name == 'buf' and k > 1 and tag and sh_text(words[k - 1]) == '--against')):
            raise ShRefuse('variable outside a [ string test or buf --against ".git#tag=$name": ' + ''.join(p[1] if p[0] != 'var' else '$' + p[1] for p in w))
    if name in ('[', 'test'):
        # fourth security review: string and number tests only; a file test reads a path no map freezes
        for w in words[1:]:
            t = sh_text(w)
            if t is not None and t.startswith('-') and t not in SH_TEST_OPS:
                raise ShRefuse('file test or other test operator ' + t)
    st['cmds'].append(tuple(words))
    return i

def sh_unquoted(text, lone_op):
    # an unquoted literal: no glob, brace or tilde expansion, no ! (a lone [ ] ! test word is fine)
    if lone_op:
        return
    for ch, what in (('*', 'glob'), ('?', 'glob'), ('[', 'glob'), (']', 'glob'), ('{', 'brace expansion'), ('}', 'brace expansion'),
                     ('~', 'tilde'), ('!', 'negation !')):
        if ch in text:
            raise ShRefuse(what + ' ' + text)

def sh_parse(payload):
    if len(payload) > SH_MAX_LEN:
        raise ShRefuse('payload over %d characters' % SH_MAX_LEN)
    toks, _ = sh_lex(payload, 0, 0)
    if not toks:
        raise ShRefuse('empty payload')
    st = {'cmds': [], 'assigned': set(), 'ifs': 0}
    if sh_list(toks, 0, st, True, ()) != len(toks):
        raise ShRefuse('syntax')
    return st['cmds']
# SH_GRAMMAR_END

def resolve_toks(hid, toks, refs, dirs, bad, data=()):
    # one command's tokens (a hook's entry and args, or one simple command of an sh -c payload): the repo
    # files and dirs it names go to refs and dirs, each token no rule resolves to bad. data: token indexes
    # that are data (8.10.25). True when the command runs behind a launcher. 8.10.25 (#213): the 2.1.0-8.10.24
    # loop of hook_refs, unchanged but for data and the table side effects
    if not REPO_NAMES:
        REPO_NAMES.append(repo_names())
    npm_scripts, py_scripts, tools = REPO_NAMES[0]
    i = 0
    # lenient: the rest are the arguments of a frozen script or a declared tool
    lenient = False
    launcher = toks[0] if toks and toks[0] in LAUNCHERS else None
    if launcher:
        i = 1
        sub = []
        while i < len(toks) and toks[i] in LAUNCHER_WORDS:
            sub.append(toks[i])
            i += 1
        name = toks[i] if i < len(toks) else None
        if launcher in ('npm', 'pnpm', 'yarn') and ('run' in sub or (launcher == 'yarn' and not sub)):
            if name not in npm_scripts:
                bad.append('unresolvable local hook ' + hid + ': npm script missing: ' + str(name))
                return True
            i += 1
            lenient = True
        elif launcher in ('npx', 'uvx') or (launcher == 'pnpm' and 'exec' in sub):
            # 8.10.37 (#229): the tool word's @ suffix first (declared_tool strips it)
            why = tool_word_bad(launcher, name) if name and not name.startswith('-') else None
            if why:
                bad.append('unresolvable local hook ' + hid + ': launcher ' + launcher + ': ' + why + ': ' + name)
                return True
            if not name or not declared_tool(name, tools):
                bad.append('unresolvable local hook ' + hid + ': ' + str(name))
                return True
            i += 1
            lenient = True
        elif name in py_scripts:
            i += 1
            lenient = True
    # 5.0.5: in a non-lenient hook the command token (the first one after
    # launcher handling) may be a PATH binary; every other token is an
    # argument. A lenient hook's script or tool was taken above.
    cmd_at = -1 if lenient else i
    data = set(data)
    # 8.10.25 second security review: buf is resolved only as the command word (no launcher, no argument):
    # the flag allowlist and the buf config checks below key on that position
    # third security review: a bare command word that is both a repo file and a PATH binary is refused: the
    # hasher would freeze the file while the shell runs the PATH binary (or the reverse), and a repo file named
    # like a table tool would switch that tool's checks off
    if 0 <= cmd_at < len(toks) and cmd_at not in data and '/' not in toks[cmd_at] and repo_file(toks[cmd_at]) and shutil.which(toks[cmd_at]):
        bad.append('unresolvable local hook ' + hid + ': command word is both a repo file and a PATH binary: ' + toks[cmd_at])
        return launcher is not None
    is_buf = 0 <= cmd_at < len(toks) and toks[cmd_at] == 'buf'
    for k, t in enumerate(toks):
        if k not in data and k != cmd_at and re.search(r'(^|[/@])buf($|@)', t):
            bad.append('unresolvable local hook ' + hid + ': buf only as the command word: ' + t)
            return launcher is not None
    if is_buf:
        # 8.10.25 security review: buf's flags are an allowlist (--config, inline or a file, names a config the
        # hasher never froze); a value token of an allowed flag is data
        data |= buf_flags(hid, toks, cmd_at, data, bad)
    # 8.10.35 (#218): an interpreter's flags are an allowlist, and its program is a repo file. 8.10.38 (#223 item 12):
    # a repo script's finding comes after the token rules, and only when they found nothing for this command
    late = []
    n_bad = len(bad)
    if interp_flags(hid, toks, data, lenient, cmd_at, refs, bad, late_out=late):
        return launcher is not None
    while i < len(toks):
        t = toks[i]
        if i in data:
            # 8.10.25 (#213): a `.git#tag=` argument of an sh -c payload (sh_command_refs), or a buf flag value: data
            i += 1
            continue
        if '.git#' in t:
            # 8.10.25 security review: `.git#` anywhere in a token (after `--opt=` too) names the repo's git dir;
            # only `tag=<name>` passes (refs/tags is hashed), every other selector reads refs no map freezes. Second
            # review: only as the value of buf's --against, and never when a worktree path has that name
            v = t.split('=', 1)[1] if t.startswith('-') and '=' in t else t
            at = is_buf and i > cmd_at + 1 and (t.startswith('--against=') or (toks[i - 1] == '--against' and not t.startswith('-')))
            if at and GIT_TAG_LIT.match(v) and '..' not in v and not os.path.lexists(os.path.join(wt, v)) and not os.path.lexists(os.path.join(wt, t)):
                TAGS_READ[0] = True
            else:
                bad.append('unresolvable local hook ' + hid + ': .git# selector other than tag=<name> at buf --against: ' + t)
            i += 1
            continue
        if t == '-c' and not lenient:
            bad.append('unresolvable local hook ' + hid + ': inline payload after -c')
            break
        if t == '-m' and not lenient:
            mod = toks[i + 1].replace('.', '/') if i + 1 < len(toks) else ''
            f = repo_file(mod + '.py') or repo_file(mod + '/__init__.py') if mod else None
            if f:
                refs.add(f)
            else:
                bad.append('unresolvable local hook ' + hid + ': module ' + (toks[i + 1] if i + 1 < len(toks) else '?'))
            i += 2
            continue
        if t.startswith('-'):
            # 7.4.0 (#16 a): the repo file of a --opt=value token is frozen too
            if '=' in t:
                f = repo_file(t.split('=', 1)[1])
                if f:
                    refs.add(f)
            i += 1
            continue
        f = repo_file(t)
        if f:
            refs.add(f)
        elif i == cmd_at and '/' not in t and shutil.which(t):
            pass
        elif not lenient and i != cmd_at and repo_dir(t):
            # 5.0.5: an argument naming a repo directory freezes its tree,
            # whatever binary shares its name. A lenient hook keeps 5.0.4:
            # its directory arguments are data for the tool, not frozen.
            dirs.add(repo_dir(t))
        elif lenient or ('/' not in t and shutil.which(t)):
            pass
        elif i != cmd_at and re.fullmatch(r'[0-9]+', t):
            # 7.4.0 (#20, Max ruling Q1 (a)): a number is an argument
            pass
        elif i == cmd_at + 1 and cmd_at >= 0 and t in SUBCOMMANDS.get(toks[cmd_at], ()) and not repo_file(toks[cmd_at]) and shutil.which(toks[cmd_at]):
            # 7.4.0 (#20): a known subcommand right after its PATH command (cargo metadata),
            # never after a repo script of that name; the tool's exec config is frozen
            # (frozen when absent too: file_hash gives MISSING, so a new one is a change)
            refs.update(TOOL_CONFIG.get(toks[cmd_at], ()))
            # 8.10.25 (#213, ADR-1763): git describe reads refs/tags (hashed into the git map); a buf pass
            # freezes every buf config in the repo and refuses one that names plugins or policies
            if toks[cmd_at] == 'git' and t == 'describe':
                TAGS_READ[0] = True
                # fourth security review: tags only (--all, --contains and a commit-ish read refs no map freezes)
                for k in range(i + 1, len(toks)):
                    if k not in data and not GIT_DESCRIBE_FLAG.match(toks[k]):
                        bad.append('unresolvable local hook ' + hid + ': git describe flag outside the allowlist: ' + toks[k])
            if toks[cmd_at] == 'buf':
                p = buf_config(refs)
                if p:
                    bad.append('unresolvable local hook ' + hid + ': ' + p)
        elif i == cmd_at + 2 and cmd_at >= 0 and t in SUBCOMMANDS2.get((toks[cmd_at], toks[cmd_at + 1]), ()) and not repo_file(toks[cmd_at]) and shutil.which(toks[cmd_at]):
            pass
        else:
            bad.append('unresolvable local hook ' + hid + ': ' + t)
        i += 1
    if late and len(bad) == n_bad:
        bad.append(late[0])
    return launcher is not None

REPO_NAMES = []
TAGS_READ = [False]
# 8.10.25 (#213): files frozen by path alone (their dir tree is not), such as a buf.yaml below the root
EXTRA_FROZEN = set()
BUF_NAMES = ('buf.yaml', 'buf.work.yaml', 'buf.lock', 'buf.gen.yaml')
GIT_TAG_LIT = re.compile(r'\.git#tag=[A-Za-z0-9][A-Za-z0-9._/-]*\Z')
TEST_OPS = {'=', '!=', '!', '-a', '-o', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-z', '-n'}

BUF_FLAGS = {'--exclude-imports'}
BUF_FORMATS = {'text', 'json', 'msvs', 'junit', 'github-actions', 'gitlab-code-quality', 'config-ignore-yaml'}

def buf_flags(hid, toks, cmd_at, data, bad):
    # 8.10.25 security review: each flag of a buf command must be --against <.git#tag=..>, --error-format <format>
    # or --exclude-imports (either value form); any other flag, --config in every form among them, is refused.
    # Returns the indexes of the --error-format values (data)
    skip = set()
    k = cmd_at + 1
    while k < len(toks):
        t = toks[k]
        if k in data or not t.startswith('-'):
            k += 1
            continue
        name, eq, val = t.partition('=')
        if name == '--against':
            v = val if eq else (toks[k + 1] if k + 1 < len(toks) else '')
            if not (eq or k + 1 in data or (GIT_TAG_LIT.match(v) and '..' not in v)) or (eq and not (GIT_TAG_LIT.match(v) and '..' not in v)):
                bad.append('unresolvable local hook ' + hid + ': buf flag --against needs a .git#tag= value: ' + t)
            k += 1 if eq else 2
            continue
        if name == '--error-format':
            v = val if eq else (toks[k + 1] if k + 1 < len(toks) else '')
            if v not in BUF_FORMATS:
                bad.append('unresolvable local hook ' + hid + ': buf flag --error-format needs a known format: ' + t)
            if not eq:
                skip.add(k + 1)
            k += 1 if eq else 2
            continue
        if t not in BUF_FLAGS:
            bad.append('unresolvable local hook ' + hid + ': buf flag outside the allowlist: ' + t)
        k += 1
    return skip

# 8.10.35 (#218): an interpreter runs only a repo file it names. Each interpreter has a flag allowlist, since one
# letter means different things (python -E ignores the environment, perl -E runs code; bash -e is errexit, ruby -e
# runs code; python -I isolates, perl -I adds an include dir). A flag outside the list stops the freeze in every form:
# exact, attached (-cX), with = (--eval=X) and in a cluster (-Bc). Its program (the first argument after the flags,
# python's -m module, or the value of php -f / awk -f) must be a repo file, which is frozen; the rest are the
# program's own arguments. Spec: (name regex, no-value letters, value letters, exact tokens, long-flag regex,
# subcommands, letter whose value is the program, True when the first operand is program text and not a file)
# 8.10.38 (#223): sed's program text is code (its `e` command and the `e` flag of `s` run a shell command), so only
# `-f <repo file>` runs a sed program, as for awk. More interpreters, each with no inline-code flag allowed (items 8,
# 10c and 11c of #223); R runs a program only from -f. yash joins the POSIX shells; csh and tcsh allow no flag
R_LONG = r'--(vanilla|no-save|no-restore|quiet|slave|no-environ|no-site-file|no-init-file|verbose)'
INTERP = [
    (r'(python|pythonw|pypy)', 'bBEIOPqRsSuv', 'WX', (), None, (), None, False),
    (r'(node|nodejs|tsx|ts-node)', '', '', (), r'--(no-warnings|enable-source-maps|trace-warnings|trace-deprecation|throw-deprecation|no-deprecation|trace-uncaught|(max-old-space-size|stack-size)=[0-9]+)', (), None, False),
    (r'deno', 'Aq', '', (), r'--(quiet|no-prompt|no-check|allow-[a-z-]+(=[^=\s]*)?)', ('run', 'test'), None, False),
    (r'bun', '', '', (), r'--bun', ('run', 'test'), None, False),
    (r'perl', 'wWXTt', '', (), None, (), None, False),
    (r'(ruby|jruby|truffleruby)', 'w', '', ('-W', '-W0', '-W1', '-W2'), None, (), None, False),
    (r'php', 'nq', 'f', (), None, (), 'f', False),
    (r'(lua|luajit)', 'WE', '', (), None, (), None, False),
    (r'rscript', '', '', (), R_LONG, (), None, False),
    (r'r', '', 'f', (), R_LONG, (), 'f', False),
    (r'osascript', '', '', (), None, (), None, False),
    (r'(awk|gawk|mawk|nawk)', '', 'fFv', (), None, (), 'f', True),
    (r'(sed|gsed)', 'nErsuz', 'fl', ('-i',), r'--(quiet|silent|regexp-extended|separate|null-data|zero-terminated|unbuffered|posix|sandbox|debug|line-length=[0-9]+)', (), 'f', True),
    (r'(sh|bash|zsh|dash|ksh|mksh|ash|yash|fish)', 'euxv', 'o', (), r'--(noprofile|norc|posix)', (), None, False),
    (r'(csh|tcsh)', '', '', (), None, (), None, False),
    (r'(ipython|pwsh|powershell|tclsh|wish|julia|elixir|erl|guile|racket|expect|ghc|ghci|runghc|runhaskell|gdb|qjs|'
     r'micropython|xonsh|nu)', '', '', (), None, (), None, False),
]
# review of #188: a stem matches with a version-like suffix (python3.13t, pypy3.10, node20, python-dbg, php-cgi), and the
# name is casefolded (Python3, NODE). The suffix starts with a digit or . _ -, so shellcheck, phpcs or perltidy is no
# interpreter; the few PATH tools whose names do match are listed in NOT_INTERP. A repo file is judged by interp_flags
# third delta review of #188: a repo text file named exactly like an interpreter, with no suffix or a version only
# (bin/python, ./python, bin/python3.12, bin/node20) is a shim that execs it, so it is judged as that interpreter
# 8.10.38 (#223 item 13): the shim suffix takes a separator and a letter too (python3.12t, python-3, node-20), but not a
# word (node-run.sh stays a frozen program)
INTERP_SHIM = [re.compile(x[0] + r'([-_]?[0-9][0-9.]*[a-z]?)?\Z') for x in INTERP]
INTERP = [(re.compile(x[0] + r'([0-9._-][a-z0-9._-]*)?\Z'),) + x[1:] for x in INTERP]
NOT_INTERP = {'ruby-lsp', 'bash-language-server', 'node-gyp', 'php-cs-fixer', 'ghc-pkg', 'elixir-ls'}
# the shells whose program file's `exec` lines are judged (judge_file)
SH_FAMILY = re.compile(r'(sh|bash|zsh|dash|ksh|mksh|ash|yash)([0-9._-][a-z0-9._-]*)?\Z')
# programs that run their arguments as a command
WRAPPERS = {'env', 'timeout', 'nice', 'nohup', 'stdbuf', 'xargs', 'command', 'exec', 'sudo', 'doas', 'time', 'setsid', 'chrt',
            'ionice', 'taskset', 'unbuffer', 'flock', 'watch', 'strace', 'ltrace', 'valgrind', 'firejail', 'bwrap', 'chroot',
            'busybox', 'parallel', 'find', 'entr', 'retry', 'caffeinate', 'script', 'unshare', 'nsenter', 'systemd-run', 'run-parts',
            'su', 'nix-shell', 'runuser', 'sg', 'xvfb-run', 'fakeroot'}
# second review of #188: a wrapper's flags are an allowlist too (deny by default): a flag can carry a command string
# (env -S, script/flock/su -c, sudo -s) or move the cwd (env -C, sudo -D, nsenter --wd, unshare --wd, systemd-run
# --same-dir, bwrap --chdir), so the hook would run code or a file the hasher never froze. Spec: (no-value letters,
# value letters, long names without a value, long names with a value, operands before the command). Long names match
# exactly (getopt_long's unambiguous prefixes are refused). A wrapper missing here allows no flag at all
WRAPPER_SPEC = {
    'env': ('i0', 'u', ('--ignore-environment', '--null'), ('--unset',), 'NAME=VALUE'),
    'timeout': ('v', 'sk', ('--preserve-status', '--foreground', '--verbose'), ('--signal', '--kill-after'), 1),
    'nice': ('0123456789', 'n', (), ('--adjustment',), 0),
    # 8.10.38 (#223): xvfb-run -s passes options to the X server, fakeroot -l and --faked load a library or a program
    'xvfb-run': ('a', '', ('--auto-servernum',), (), 0),
    'fakeroot': ('u', '', ('--unknown-is-real',), (), 0),
}
# wrappers whose options may follow their operands (GNU getopt permutes): every later flag is theirs until `--`
# third review of #188: wrappers that run their command through a shell (watch, script, su, parallel, firejail) or in
# another root or cwd (chroot, systemd-run) stop the run in every form
# 8.10.38 (#223): nix-shell (--run, and shell.nix is code), runuser (like su) and sg (its command goes to /bin/sh -c)
WRAPPER_REFUSED = {'watch', 'script', 'su', 'parallel', 'firejail', 'chroot', 'systemd-run', 'nix-shell', 'runuser', 'sg'}
WRAPPER_PERMUTE = {'script', 'flock', 'su', 'find', 'parallel', 'run-parts'}
# review of #188: python -X only with options that load no code from outside the freeze (not pycache_prefix)
PY_X_OK = re.compile(r'(dev|utf8(=[01])?|importtime|tracemalloc(=[0-9]+)?|faulthandler|warn_default_encoding|'
                     r'int_max_str_digits=[0-9]+|frozen_modules=(on|off)|no_debug_ranges|showrefcount)\Z')
SH_OPTIONS = {'errexit', 'nounset', 'pipefail', 'xtrace', 'verbose', 'noglob'}

def interp_spec(t):
    b = os.path.basename(t)
    if b.casefold() in NOT_INTERP:
        return None, None
    for spec in INTERP:
        if spec[0].match(b.casefold()):
            return b, spec
    return None, None

def interp_value_ok(name, letter, v):
    # a flag value that cannot name code: python -W's category has no dot (a dotted one is imported), a shell -o names
    # a known option; the rest are data
    if letter == 'W' and name.casefold().startswith(('python', 'pypy')):
        parts = v.split(':')
        return len(parts) < 3 or '.' not in parts[2]
    if letter == 'X' and name.casefold().startswith(('python', 'pypy')):
        return bool(PY_X_OK.match(v))
    if letter == 'o':
        return v in SH_OPTIONS
    return True

def wrapper_flags(hid, toks, k, data, lenient, bad):
    # second review of #188: the flags of the wrapper word at toks[k], up to its command word (every later flag for a
    # permuting wrapper); True when one is refused. A value option takes the next word, so `env -u NAME -S ...` is seen
    # 8.10.38 (#223 item 13): the name is casefolded (bin/Env)
    name = os.path.basename(toks[k]).casefold()
    if name in WRAPPER_REFUSED:
        bad.append('unresolvable local hook ' + hid + ': wrapper ' + name + ': runs its command through a shell, or in another root or cwd')
        return True
    noarg, valued, long_noarg, long_valued, operands = WRAPPER_SPEC.get(name, ('', '', (), (), 0))
    permute = name in WRAPPER_PERMUTE
    j = k + 1
    opts_done = False
    while j < len(toks):
        f = toks[j]
        if j in data:
            j += 1
            continue
        if name == 'env' and f in ('-', '--'):
            # fourth review of #188: env's `-` (an empty environment) and `--` end no assignment: a NAME=VALUE after
            # either one is still env's and stops the run
            opts_done = opts_done or f == '--'
            j += 1
            continue
        if opts_done and not re.match(r'[^=]+=', f):
            return False
        if f == '--':
            return False
        if f == '-' or not f.startswith('-'):
            if permute:
                j += 1
                continue
            if operands == 'NAME=VALUE' and re.match(r'[^=]+=', f):
                # third review of #188: a variable can load code (PYTHONPATH, NODE_OPTIONS, LD_PRELOAD, BASH_ENV, ...)
                bad.append('unresolvable local hook ' + hid + ': wrapper env: variable assignment: ' + f)
                return True
            if isinstance(operands, int) and operands > 0:
                operands -= 1
                j += 1
                continue
            # the command word: the interpreter and token rules check it and what follows
            return False
        if f == '-c' and not lenient:
            # resolve_toks' own rule (`inline payload after -c`)
            j += 1
            continue
        ok, skip = True, 1
        if f.startswith('--'):
            key, eq, _ = f.partition('=')
            if key in long_noarg and not eq:
                pass
            elif key in long_valued:
                skip = 1 if eq else 2
            else:
                ok = False
        else:
            for n, c in enumerate(f[1:], 1):
                if c in noarg:
                    continue
                if c in valued:
                    if n + 1 == len(f):
                        skip = 2
                    break
                ok = False
                break
        if not ok:
            bad.append('unresolvable local hook ' + hid + ': wrapper ' + name + ': flag outside the allowlist: ' + f)
            return True
        j += skip
    return False

def shim_name(t):
    # third delta review of #188: a basename that a shim of an interpreter, a wrapper or a launcher carries
    # 8.10.38 (#223 item 13): casefolded (bin/Env, bin/Npx)
    b = os.path.basename(t).casefold()
    return b in WRAPPERS or b in LAUNCHERS or any(r.match(b) for r in INTERP_SHIM)

def wrapperish(t):
    # 8.10.38 (#223): a word that runs its arguments as a command: a wrapper or a launcher, by its casefolded basename
    b = os.path.basename(t).casefold()
    return b in WRAPPERS or b in LAUNCHERS

def repo_binary(rel):
    # second delta review of #188: an executable format (ELF, Mach-O, PE), not a text script
    try:
        with open(os.path.join(wt, rel), 'rb') as fh:
            head = fh.read(4)
    except OSError:
        return True
    return head[:4] in (b'\x7fELF', b'\xfe\xed\xfa\xce', b'\xfe\xed\xfa\xcf', b'\xce\xfa\xed\xfe', b'\xcf\xfa\xed\xfe',
                        b'\xca\xfe\xba\xbe') or head[:2] == b'MZ'

def interp_flags(hid, toks, data, lenient, cmd_at, refs, bad, depth=0, nojudge=(), late_out=None):
    # 8.10.35 (#218): every interpreter word in toks (a wrapper such as env or timeout puts one in argument position)
    # is checked against its allowlist up to its program. The first problem is added to bad; True when one was found.
    # An exact -c is left to resolve_toks' own rule (`inline payload after -c`), but a lenient hook skips that rule.
    # An argument that names a repo dir (`pytest sh`) is a path, which the token rules freeze, unless a wrapper word
    # comes before it (`timeout 5 node` runs PATH node even when the repo has a node/ dir)
    # 8.10.38 (#223): every interpreter word is checked, not only the first (item 6): after an interpreter's program
    # the scan goes on over the program's arguments (`mytool python tools/x.py ruby -e 1`). Item 5 (`npx tsx -e 1`
    # with a tsx/ dir) was closed by 8.10.37's tool_ats: the word a launcher runs is a command position, while the words
    # after it stay its arguments (`npm run lint -- sh`). Wrapper and launcher names are casefolded (item 13), so
    # bin/Npx starts a tool word too. A repo text file is
    # judged by what it runs (judge_file), and a repo executable binary at a command position stops the run unless its
    # name is an interpreter's, a wrapper's or a launcher's (item 12). make's --eval and -E stop the run. depth: the
    # judge_file nesting; nojudge: indexes of a script that judge_file is judging itself (its shebang's program)
    pfx = 'unresolvable local hook ' + hid + ': interpreter '
    # third review of #188: a launcher's own flags (uv run --with=<pkg> installs and runs a package, -C moves the
    # project) stop the run: between the launcher and its tool word only its subcommand words may stand. Delta review:
    # every launcher word at a command position (the first word, or one after a wrapper word: `timeout 60 npx ...`)
    # second delta review: every command position (the first word, every word after a wrapper word, and every tool
    # word a launcher starts), repeated until no new one is found; a launcher matches by its basename (/usr/bin/npx)
    # 8.10.37 (#229): every launcher word outside data too, wherever it stands (after a non-wrapper word, a repo
    # script or another tool's words: `mytool npx --package=x ...`)
    first_wrapper = next((k for k, x in enumerate(toks) if k not in data and os.path.basename(x).casefold() in WRAPPERS), len(toks))
    positions = {0} | set(range(first_wrapper + 1, len(toks))) | set(k for k, x in enumerate(toks) if k not in data and os.path.basename(x).casefold() in LAUNCHERS)
    tool_ats, done = set(), set()
    while positions - done:
        k = min(positions - done)
        done.add(k)
        if k >= len(toks) or k in data or os.path.basename(toks[k]).casefold() not in LAUNCHERS:
            continue
        lname = os.path.basename(toks[k]).casefold()
        j = k + 1
        while j < len(toks) and (j in data or toks[j] in LAUNCHER_WORDS):
            j += 1
        # 8.10.37 (#229): `pnpm dlx` and `yarn dlx` fetch and run a package: the word after dlx is the tool word
        dlx = lname in ('pnpm', 'yarn') and j < len(toks) and j not in data and toks[j] == 'dlx'
        if dlx:
            tool_ats.add(j)
            j += 1
        if j < len(toks) and toks[j].startswith('-'):
            bad.append('unresolvable local hook ' + hid + ': launcher ' + lname + ': flag outside the allowlist: ' + toks[j])
            return True
        runs_pkg = dlx or lname in PKG_LAUNCHERS or (lname in ('npm', 'pnpm', 'yarn') and 'exec' in toks[k + 1:j])
        if runs_pkg and j < len(toks) and j not in data:
            why = tool_word_bad(lname, toks[j])
            at = toks[j].find('@', 1)
            name = toks[j] if at < 0 else toks[j][:at]
            # security review: the tool is declared at every package launcher position (npx and uvx at the first word
            # were checked so before); dlx always fetches from the registry, so it needs a declared exact version
            if not why and not REPO_NAMES:
                REPO_NAMES.append(repo_names())
            if not why and not declared_tool(name, REPO_NAMES[0][2]):
                why = 'tool is not declared'
            if not why and dlx and at < 0:
                why = 'dlx fetches from the registry: the tool needs a declared exact version'
            if why:
                bad.append('unresolvable local hook ' + hid + ': launcher ' + lname + ': ' + why + ': ' + toks[j])
                return True
        tool_ats.add(j)
        positions.add(j)
    cmdpos = positions | tool_ats | ({cmd_at} if cmd_at >= 0 else set())
    next_k = 0
    # a script's content finding waits until every name rule has run, which keeps their findings first (bin/Npx tsx
    # -e 1 names tsx; scripts/node-run.sh tools/x.py python3 -cX names python3)
    late = []
    # delta review of #196: the program words an interpreter runs (judge_interp adds them, -f programs too); after a
    # wrapper they stand in cmdpos, but the interpreter runs them, so they are no command-position script. Their
    # shebang and content are still judged (security review of f5a69bb), with cmd False
    progset = set()
    for k, t in enumerate(toks):
        if k < next_k or k in data or t.startswith('-'):
            continue
        if os.path.basename(t).casefold() in MAKE_NAMES:
            # 8.10.38 (#223): make permutes its options, so every later word is checked
            for j in range(k + 1, len(toks)):
                x = toks[j]
                if j not in data and ((x.startswith('--') and x.split('=', 1)[0] in MAKE_EVAL) or (x.startswith('-') and not x.startswith('--') and 'E' in x[1:])):
                    bad.append('unresolvable local hook ' + hid + ': make: --eval or -E runs inline make code: ' + x)
                    return True
        # third review of #188: the word a launcher (npx, uvx, pnpm exec, ...) starts is a command position too; the words
        # after it (`npm run lint -- sh`) stay its arguments
        if k != cmd_at and k not in tool_ats and repo_dir(t) and not any(os.path.basename(x).casefold() in WRAPPERS for x in toks[:k]):
            continue
        # delta review of #188: a path to a repo text file is a frozen program (scripts/node-run.sh), not a PATH
        # interpreter or wrapper; the words after it are still checked. A binary (an interpreter copied in by a venv made
        # with --copies) and a shim (bin/python, ./node, bin/env: a text script named like an interpreter with no suffix
        # or a version only, or like a wrapper or launcher) are judged by their names. A bare word goes through PATH even
        # when a repo file has its name. 8.10.38 (#223 item 12): a repo text file is judged by what it runs too (a shim's
        # name first), and a binary under another name at a command position stops the run (bin/x, a renamed python)
        rel = repo_file(t) if '/' in t else None
        cmd_here = k in cmdpos and k not in progset
        if rel and repo_binary(rel):
            if cmd_here and not interp_spec(t)[1] and not wrapperish(t):
                bad.append('unresolvable local hook ' + hid + ': repo executable binary as a command word: ' + t)
                return True
        elif rel:
            if not shim_name(t):
                if k not in nojudge:
                    judge_file(hid, toks, k, data, refs, late, depth, True, cmd_here)
                continue
            if k not in nojudge:
                judge_file(hid, toks, k, data, refs, late, depth, True, cmd_here)
        if os.path.basename(t).casefold() in WRAPPERS and wrapper_flags(hid, toks, k, data, lenient, bad):
            return True
        r = judge_interp(hid, toks, k, data, lenient, refs, bad, depth, nojudge, progset)
        if r is True:
            return True
        next_k = r
    if late:
        # late_out: the caller (resolve_toks) adds it after its token rules, only when they found nothing
        if late_out is not None:
            late_out.append(late[0])
            return False
        bad.append(late[0])
        return True
    return False

def module_file(mod):
    # the repo file of python module mod (tools.x: tools/x.py or tools/x/__init__.py), else None
    m = mod.replace('.', '/')
    return (repo_file(m + '.py') or repo_file(m + '/__init__.py')) if m else None

def interp_flag(name, spec, toks, j):
    # the flag word toks[j] of interpreter name: (ok, words it takes, the word shown, program file it names or None)
    _, noarg, valued, exact, long_re, subs, prog_letter, text_first = spec
    f = toks[j]
    if f in exact or (long_re and f.startswith('--') and re.fullmatch(long_re, f)):
        return True, 1, f, None
    if f.startswith('--'):
        # review of #196: sed --file=<file> is -f <file>
        if SED_NAME.match(name.casefold()) and f.startswith('--file=') and len(f) > 7:
            return True, 1, f, f[7:]
        return False, 1, f, None
    for n, c in enumerate(f[1:], 1):
        if c in noarg:
            continue
        if c in valued:
            v = f[n + 1:]
            skip, shown = 1, f
            if not v:
                v = toks[j + 1] if j + 1 < len(toks) else ''
                skip, shown = 2, f + ' ' + v
            if not interp_value_ok(name, c, v):
                return False, skip, shown, None
            return True, skip, shown, (v if c == prog_letter else None)
        return False, 1, f, None
    return True, 1, f, None

def judge_interp(hid, toks, k, data, lenient, refs, bad, depth, nojudge, progset):
    # the interpreter word at toks[k] (8.10.35, #218), checked against its allowlist up to its program: True when a
    # problem was added to bad, else the index where the scan goes on. 8.10.38 (#223 item 6): the scan goes on at the
    # program word itself, so a program that a name rule judges (bin/python, .venv/bin/python, a bare interpreter
    # name) is still judged by it (review of #196: `tclsh bin/python -cX`), then over the program's arguments
    pfx = 'unresolvable local hook ' + hid + ': interpreter '
    name, spec = interp_spec(toks[k])
    if not spec:
        return k + 1
    _, noarg, valued, exact, long_re, subs, prog_letter, text_first = spec
    py = name.casefold().startswith(('python', 'pypy'))
    j = k + 1
    while j < len(toks) and j not in data and toks[j] in subs and toks[j - 1] not in subs:
        j += 1
    # review of #188: awk and php go on parsing their options after -f <program>, so every -f value is a
    # program and every option up to the first operand is checked
    progs, prog_at = [], []
    while j < len(toks) and j not in data:
        f = toks[j]
        if f == '-c' and not lenient:
            # resolve_toks' own rule (`inline payload after -c`)
            return j + 1
        if f == '--':
            j += 1
            break
        if f == '-' or not f.startswith('-'):
            break
        if py and f.startswith('-m') and f != '-m':
            # attached -mX: the module goes through the -m rule
            m = module_file(f[2:])
            if m:
                refs.add(m)
                return j + 1
            bad.append('unresolvable local hook ' + hid + ': module ' + f[2:])
            return True
        if f == '-m' and py:
            # 8.10.38 (#223 item 7): the module is resolved and frozen here, so a lenient hook's -m is too
            mod = toks[j + 1] if j + 1 < len(toks) and j + 1 not in data else ''
            m = module_file(mod)
            if m:
                refs.add(m)
                return j + 2
            bad.append('unresolvable local hook ' + hid + ': module ' + (mod or '?'))
            return True
        ok, skip, shown, prog = interp_flag(name, spec, toks, j)
        if not ok:
            bad.append(pfx + name + ': flag outside the allowlist: ' + shown)
            return True
        if prog is not None:
            progs.append(prog)
            if skip == 2:
                prog_at.append(j + 1)
        j += skip
    if progs:
        for prog in progs:
            f = repo_file(prog)
            if not f:
                bad.append(pfx + name + ': program is not a repo file: ' + prog)
                return True
            refs.add(f)
        if permute_flags(hid, name, spec, toks, j, data, refs, bad):
            return True
        progset.update(prog_at)
        return min(prog_at + [j])
    if j >= len(toks) or j in data:
        bad.append(pfx + name + ': no program file')
        return True
    prog = toks[j]
    if text_first:
        # review of #188: awk's first operand is program text, even when it names a repo file; 8.10.38 (#223): sed's too
        bad.append(pfx + name + ': program text, not -f <file>: ' + prog)
        return True
    f = repo_file(prog)
    if not f:
        if not lenient and not prog.startswith('-') and '.git#' not in prog and not repo_dir(prog) and not re.fullmatch(r'[0-9]+', prog) and ('/' in prog or not shutil.which(prog)):
            # the token rules refuse this word with their own finding (`python check_x`: check_x)
            return j + 1
        bad.append(pfx + name + ': program is not a repo file: ' + prog)
        return True
    refs.add(f)
    # 8.10.38 (#223 item 12): a shell's program file gets no flag from the hook config (`bash bin/run -cX`)
    if (SH_FAMILY.match(name.casefold()) or OTHER_SHELL.match(name.casefold())) and j not in nojudge and judge_file(hid, toks, j, data, refs, bad, depth, name, True):
        return True
    if permute_flags(hid, name, spec, toks, j + 1, data, refs, bad):
        return True
    # the program word and its arguments are scanned next (the name rules, then interpreter words)
    progset.add(j)
    return j

# review of #196: GNU sed, gdb, ghc and R read options after their operands too. The word that ends their options
# differs: `--` for sed and gdb (getopt), `--args` for R (`--` is no terminator there), none for ghc and ghci
PERMUTE_INTERP = re.compile(r'(sed|gsed|gdb|ghc|ghci|r)([0-9._-][a-z0-9._-]*)?\Z')
PERMUTE_END = [(re.compile(r'(sed|gsed|gdb)([0-9._-][a-z0-9._-]*)?\Z'), '--'), (re.compile(r'r([0-9._-][a-z0-9._-]*)?\Z'), '--args')]
SED_NAME = re.compile(r'(sed|gsed)([0-9._-][a-z0-9._-]*)?\Z')

def permute_flags(hid, name, spec, toks, x, data, refs, bad):
    # every flag word from toks[x] on, for an interpreter that permutes: True when one is refused
    if not PERMUTE_INTERP.match(name.casefold()):
        return False
    # the word that ends the options, or None (ghc, ghci: every later flag-shaped word is judged)
    end = next((e for r, e in PERMUTE_END if r.match(name.casefold())), None)
    pfx = 'unresolvable local hook ' + hid + ': interpreter ' + name + ': '
    while x < len(toks):
        w = toks[x]
        if x in data or not w.startswith('-') or w == '-':
            x += 1
            continue
        if w == end:
            return False
        ok, skip, shown, prog = interp_flag(name, spec, toks, x)
        if not ok:
            bad.append(pfx + 'flag outside the allowlist: ' + shown)
            return True
        if prog is not None:
            f = repo_file(prog)
            if not f:
                bad.append(pfx + 'program is not a repo file: ' + prog)
                return True
            refs.add(f)
        x += skip
    return False

# 8.10.38 (#223): make reads a string as make code from --eval and -E (getopt_long takes the prefixes --ev and --eva)
MAKE_NAMES = {'make', 'gmake'}
MAKE_EVAL = {'--ev', '--eva', '--eval'}
# 8.10.38 (#223 item 12): a script's shebang is read from its first SHEBANG_CAP bytes, and a shebang that names a
# repo file is followed SCRIPT_DEPTH deep
SHEBANG_CAP = 4096
SCRIPT_DEPTH = 4
# the shells that are not in SH_FAMILY (they are in INTERP, but a script they run is no direct interpreter's)
OTHER_SHELL = re.compile(r'(fish|csh|tcsh)([0-9._-][a-z0-9._-]*)?\Z')

def judge_file(hid, toks, k, data, refs, bad, depth, direct, cmd):
    # 8.10.38 (#223 item 12): toks[k] is a repo text file. direct True: it runs as a command, so the kernel reads its
    # shebang; else direct is the name of the shell that runs it as its program. cmd: toks[k] stands at a command
    # position (the hook runs it). Second security review: a script's text is never read for what it forwards (a scan
    # for positional parameters is a denylist, and it lost to zsh's $argv, line continuations, ${!#} and more); the
    # rule keys on the frozen hook config instead.
    # - A script whose shebang names a known non-shell interpreter directly (after env, and env -S split; no wrapper
    #   or launcher between) is judged as that argv: [runner, shebang words, file, hook words]. So `#!/usr/bin/env -S
    #   node --require=x` stops the run, and the hook's words after the file are the program's own arguments.
    # - Any other script at a command position (a shell, a wrapper or launcher runner, an unknown runner, no shebang)
    #   stops the run when it gets any argument: a hook word after it (third review: not only a flag, since an exec
    #   of python with "$@" runs python on that word), or the staged file names (pass_filenames not false).
    # True when a problem was added to bad
    t = toks[k]
    pfx = 'unresolvable local hook ' + hid + ': repo script ' + t + ': '
    if depth > SCRIPT_DEPTH:
        bad.append(pfx + 'nested too deep')
        return True
    try:
        with open(os.path.join(wt, repo_file(t)), 'rb') as fh:
            raw = fh.read(SHEBANG_CAP)
    except (OSError, TypeError):
        bad.append(pfx + 'cannot be read')
        return True
    rest = toks[k + 1:]
    rest_data = {j - k - 1 for j in data if j > k}
    if direct is True and raw.startswith(b'#!'):
        parts = raw.split(b'\n', 1)[0][2:].decode('utf-8', 'replace').split(None, 1)
        if parts:
            arg = parts[1].strip() if len(parts) > 1 else ''
            words = arg.split()
            interp = parts[0]
            # review of #196: a relative interpreter path runs a file from the cwd that nothing froze
            if not parts[0].startswith('/'):
                bad.append(pfx + 'its shebang names a relative interpreter path')
                return True
            if os.path.basename(parts[0]).casefold() == 'env':
                if arg.startswith('-S'):
                    # review of #196: env -S reads escapes (\_ is a word break) and ${VAR}; shlex does not
                    if re.search(r'[\\$]|[^\S \t]', arg[2:]):
                        bad.append(pfx + 'its env -S string holds a backslash, a $ or whitespace other than space and tab')
                        return True
                    try:
                        words = shlex.split(arg[2:])
                    except ValueError:
                        bad.append(pfx + 'its shebang does not shell-split')
                        return True
                interp = words[0] if words else ''
                if '/' in interp and not interp.startswith('/'):
                    bad.append(pfx + 'its shebang names a relative interpreter path')
                    return True
            iname = os.path.basename(interp).casefold()
            if interp_spec(interp)[1] and not SH_FAMILY.match(iname) and not OTHER_SHELL.match(iname):
                at = len(words) + 1
                virtual = [parts[0]] + words + [t] + rest
                vdata = {at + 1 + j for j in rest_data}
                return bool(interp_flags(hid, virtual, vdata, True, 0, refs, bad, depth + 1, {at}))
    if not cmd:
        return False
    pfx += 'not run directly by a known non-shell interpreter, and '
    # third review of 8.10.38: any argument, not only a flag (an exec of python with "$@" runs python on that word),
    # and the staged file names count too
    arg = next((x for j, x in enumerate(rest) if j not in rest_data), None)
    if arg is not None:
        bad.append(pfx + 'the hook config gives it an argument: ' + arg)
        return True
    if CUR_PF[0]:
        bad.append(pfx + 'the hook passes it the staged file names (pass_filenames is not false)')
        return True
    return False

def buf_config(refs):
    # 8.10.25 (#213, ADR-1763): every buf config file of the repo is frozen (the root ones through TOOL_CONFIG,
    # MISSING when absent; one below the root by its path only, not its dir tree). A buf.yaml or buf.work.yaml
    # that does not parse, or names plugins or policies (programs buf runs, which the hasher does not freeze),
    # is a problem
    # 8.10.35 (#224): buf reads its config from the filesystem, so the files are found by a walk of the worktree
    # (only .git is skipped; git-ignored and untracked files count), not by git ls-files, which skips ignored ones
    found = set(n for n in BUF_NAMES if os.path.isfile(os.path.join(wt, n)))
    for d, subdirs, names in os.walk(wt):
        subdirs[:] = sorted(x for x in subdirs if x != '.git')
        for n in names:
            if n in BUF_NAMES:
                rel = os.path.relpath(os.path.join(d, n), wt).replace(os.sep, '/')
                found.add(rel)
                if '/' in rel:
                    EXTRA_FROZEN.add(rel)
    for rel in sorted(found):
        if os.path.basename(rel) not in ('buf.yaml', 'buf.work.yaml'):
            continue
        try:
            import yaml
        except ImportError:
            return rel + ' cannot be read (no PyYAML)'
        try:
            with open(os.path.join(wt, rel), 'rb') as fh:
                raw = fh.read(262145)
            if len(raw) > 262144:
                return rel + ' is over 256 KiB'
            data = yaml.safe_load(raw)
        except Exception:
            return rel + ' does not parse'
        if data is not None and not isinstance(data, dict):
            return rel + ' is not a mapping'
        if isinstance(data, dict) and (data.get('plugins') or data.get('policies')):
            return rel + ' names plugins or policies (programs buf runs that the hasher does not freeze)'
    return None

def sh_var_prefix(w):
    # the literal text before a word's first variable
    pre = ''
    for p in w:
        if p[0] == 'var':
            break
        pre += p[1]
    return pre

def sh_prefix_ok(w):
    # ADR-1763: a variable is data only when the literal before it is no repo path
    pre = sh_var_prefix(w)
    return not pre or not ('/' in pre or pre in ('.', '..') or repo_file(pre) or repo_dir(pre))

def sh_word_text(w):
    return ''.join(p[1] if p[0] != 'var' else '$' + p[1] for p in w)

def sh_git_tag(w):
    # `.git#tag=$name`: the repo's own git dir at the tag a variable names
    ps = [p for p in w if p[1] != '']
    return len(ps) == 2 and ps[0][0] in ('lit', 'u') and ps[0][1] == '.git#tag=' and ps[1][0] == 'var'

def sh_command_refs(hid, words, refs, dirs, bad):
    # one simple command of a parsed payload; True when it runs behind a launcher
    pfx = 'unresolvable local hook ' + hid + ': inline payload: '
    name, args = sh_text(words[0]), list(words[1:])
    if name in ('echo', 'test', '['):
        if name == '[':
            if not args or sh_text(args[-1]) != ']':
                bad.append(pfx + '[ without ]')
                return False
            args = args[:-1]
        for w in args:
            t = sh_text(w)
            if t is None:
                if not sh_prefix_ok(w):
                    bad.append(pfx + 'repo path before a variable: ' + sh_word_text(w))
                    return False
            elif name != 'echo' and not (t.startswith('-') or t in TEST_OPS or re.fullmatch(r'[0-9]+', t)):
                # a test operand that names a repo file or dir freezes it; any other literal is data
                if repo_file(t):
                    refs.add(repo_file(t))
                elif repo_dir(t):
                    dirs.add(repo_dir(t))
        return False
    if name in ('true', 'false'):
        if args:
            bad.append(pfx + name + ' with arguments')
        return False
    if name == 'exit':
        if len(args) > 1 or (args and not re.fullmatch(r'[0-9]{1,3}', sh_text(args[0]) or '')):
            bad.append(pfx + 'exit takes at most one number')
        return False
    # a program: the existing token rules; a variable only as the tag of `.git#tag=`
    toks, data = [], set()
    for k, w in enumerate(words):
        t = sh_text(w)
        if t is not None:
            # a literal `.git#tag=` goes through resolve_toks' own rule
            toks.append(t)
        elif k > 1 and sh_text(words[0]) == 'buf' and sh_text(words[k - 1]) == '--against' and sh_git_tag(w):
            # second security review: `.git#tag=$name` only as the value of buf's --against
            TAGS_READ[0] = True
            toks.append('')
            data.add(k)
        else:
            bad.append(pfx + "variable in a program's arguments: " + sh_word_text(w))
            return False
    return resolve_toks(hid, toks, refs, dirs, bad, data)

def sh_hook(hid, args, toks, hooks, head, refs, dirs, bad):
    # 8.10.25 (#213, ADR-1763, Max): `sh|bash -c '<payload>'` resolves only when the entry and args are
    # byte-identical in the worktree and at HEAD (in a build HEAD is the plan base, or fleet commits on it, which
    # cannot change the frozen .pre-commit-config.yaml), the payload parses under the fixed grammar (sh_parse),
    # and every simple command passes the token rules. True when one runs behind a launcher
    pfx = 'unresolvable local hook ' + hid + ': inline payload: '
    if len(toks) != 3 or args or repo_file(toks[0]) or not shutil.which(toks[0]):
        bad.append(pfx + 'only `sh|bash -c <payload>` on PATH, with no other token and no args')
        return False
    if not HOOKS_YAML[0]:
        bad.append(pfx + 'the hook config was not read with PyYAML')
        return False
    mine = [(e, a) for h, e, a in hooks if h == hid]
    if len(mine) != 1:
        bad.append(pfx + 'the hook id is not unique')
        return False
    if head is None or [(e, a) for h, e, a in head if h == hid] != mine:
        bad.append(pfx + 'entry or args differ from HEAD')
        return False
    try:
        cmds = sh_parse(toks[2])
    except ShRefuse as e:
        bad.append(pfx + str(e))
        return False
    except RecursionError:
        bad.append(pfx + 'nesting too deep')
        return False
    launcher = False
    for words in cmds:
        launcher = sh_command_refs(hid, words, refs, dirs, bad) or launcher
    return launcher

def hook_refs():
    # repo files every local hook names (entry and args, shlex-split; -m mod
    # resolved to its file), and an alarm for any token that is neither a repo
    # file nor a binary on PATH, or an inline payload after -c. A launcher hook
    # also freezes the script tables (see launcher_tables). 8.10.25 (#213): an
    # `sh|bash -c` hook goes through sh_hook
    hooks, bad = local_hooks()
    yaml_read = HOOKS_YAML[0]
    refs = set()
    dirs = set()
    used_launcher = False
    head = False
    for hid, entry, args in hooks:
        try:
            toks = shlex.split(entry) + [t for x in args for t in shlex.split(x)]
        except ValueError:
            bad.append('unresolvable local hook ' + hid + ': entry or args do not shell-split')
            continue
        # 8.10.38 (#223 item 12): the staged file names reach the hook's last command only outside an sh -c payload (in
        # one they are $0, $1, ..., which the payload grammar refuses)
        CUR_PF[0] = HOOK_PF.get(hid, True) and not (len(toks) >= 2 and toks[0] in ('sh', 'bash') and toks[1] == '-c')
        if len(toks) >= 2 and toks[0] in ('sh', 'bash') and toks[1] == '-c':
            if head is False:
                head = head_hooks()
            HOOKS_YAML[0] = yaml_read
            used_launcher = sh_hook(hid, args, toks, hooks, head, refs, dirs, bad) or used_launcher
            continue
        used_launcher = resolve_toks(hid, toks, refs, dirs, bad) or used_launcher
    # the whole dir tree of each referenced file, and of each referenced
    # directory (tracked and untracked-not-ignored)
    frozen = set(refs)
    for d in sorted(set(os.path.dirname(f) for f in refs) | dirs):
        if d:
            for x in git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', d).split(b'\x00'):
                if x:
                    frozen.add(x.decode())
    return sorted(frozen), bad, used_launcher

def config_freeze(gitmap):
    # local (and worktree) git config, sorted with values, minus the keys
    # below; every include target
    def lst(*scope):
        r = subprocess.run(GIT + ['config'] + list(scope) + ['--list'], capture_output=True)
        return [x for x in r.stdout.decode('utf-8', 'replace').split('\n') if x] if r.returncode == 0 else []
    # left out: branch.* (the workflow's push -u) and transport settings a
    # human may fix between runs (remote.*, url.*, credential.*, http.*,
    # core.sshcommand); none of them weakens a test or a gate
    keep = lambda l: not re.match(r'(branch|remote|url|credential|http)\.|core\.sshcommand=', l)
    local = sorted(l for l in lst('--local') if keep(l))
    gitmap['config:local'] = sha('\n'.join(local).encode())
    on = subprocess.run(GIT + ['config', '--bool', 'extensions.worktreeConfig'], capture_output=True).stdout.strip()
    wtc = sorted(l for l in lst('--worktree') if keep(l)) if on == b'true' else None
    gitmap['config:worktree'] = sha('\n'.join(wtc).encode()) if wtc is not None else 'OFF'
    common = git('rev-parse', '--git-common-dir').decode().strip()
    common = common if os.path.isabs(common) else os.path.join(wt, common)
    for l in local + (wtc or []):
        k, _, v = l.partition('=')
        if k == 'include.path' or (k.startswith('includeif.') and k.endswith('.path')):
            path = os.path.expanduser(v)
            gitmap['config:include:' + v] = abs_hash(path if os.path.isabs(path) else os.path.join(common, path))
    ia = git('rev-parse', '--git-path', 'info/attributes').decode().strip()
    gitmap['info/attributes'] = abs_hash(ia if os.path.isabs(ia) else os.path.join(wt, ia))

def module_freeze(gitmap, walked):
    # 8.10.37 (#220): `git status` and `git diff` in the superproject run each submodule's core.fsmonitor, read from
    # the submodule's own git dir. Every submodule git dir the hasher can reach is frozen: each gitlink's <path>/.git
    # and every .git below the root (its bytes; MISSING when absent; DIR when a dir), the git dir it names, and every
    # git dir under <common>/modules and the worktree's own modules dir (they differ in a linked worktree), nested ones
    # too. Per git dir: config, config.worktree, their include targets, commondir (and the dir it names), info/exclude,
    # info/attributes and every file under hooks/. A symlink is recorded by its target and never followed. A key names
    # a git dir by its path below the worktree's own git dir (own:) or the common dir (common:), so it does not depend
    # on where the worktree is; any other dir (a .git pointer's target outside both) by its real path (abs:)
    seen = set()
    common = git('rev-parse', '--git-common-dir').decode().strip()
    common = os.path.realpath(common if os.path.isabs(common) else os.path.join(wt, common))
    own_gd = git('rev-parse', '--absolute-git-dir').decode().strip()
    own_gd = os.path.realpath(own_gd)
    def label(r):
        for tag, base in (('own:', own_gd if own_gd != common else None), ('common:', common)):
            if base and (r == base or r.startswith(base.rstrip('/') + '/')):
                return tag + os.path.relpath(r, base)
        return 'abs:' + r
    def put(key, path, base=None):
        # security review: a symlink at the path, or on any component below base (the git dir), stops the freeze
        link = os.path.islink(path)
        if base and not link:
            rel = os.path.relpath(path, base)
            cur = base
            for part in rel.split('/')[:-1] if not rel.startswith('..') else []:
                cur = os.path.join(cur, part)
                if os.path.islink(cur):
                    link = True
                    break
        if link:
            SUSPICIOUS.append('unresolvable submodule git dir: symlink: ' + key)
            gitmap[key] = 'symlink:' + (os.readlink(path) if os.path.islink(path) else 'component')
        elif os.path.isdir(path):
            gitmap[key] = 'DIR'
        else:
            gitmap[key] = abs_hash(path)
    def git_dir(d):
        r = os.path.realpath(d)
        if r in seen:
            return
        seen.add(r)
        pre = 'module:' + label(r) + '/'
        for n in ('config', 'config.worktree', 'commondir', 'info/exclude', 'info/attributes'):
            put(pre + n, os.path.join(r, n), r)
        def includes(c, key, depth):
            # security review: include chains are followed (git's own cap is 10); every target must be a regular
            # file inside the git dir, with no symlink on its path, and is frozen
            if depth > 10:
                SUSPICIOUS.append('unresolvable submodule git dir: include chain deeper than 10: ' + key)
                return
            res = subprocess.run(GIT + ['config', '--file', c, '--no-includes', '--list', '-z'], capture_output=True)
            if res.returncode != 0:
                gitmap[key + ':parse'] = 'UNPARSEABLE'
                return
            for e in res.stdout.split(b'\x00'):
                k, _, v = e.decode('utf-8', 'surrogateescape').partition('\n')
                if k == 'include.path' or (k.startswith('includeif.') and k.endswith('.path')):
                    ik = key + ':include:' + v
                    raw = os.path.expanduser(v)
                    joined = raw if os.path.isabs(raw) else os.path.join(os.path.dirname(c), raw)
                    path = os.path.normpath(joined)
                    # second security review: the check is on real paths, not lexical ones. A `..` component is
                    # refused (a symlink before it resolves elsewhere), the real path must equal the normal one (no
                    # symlinked component) and lie under the git dir's real path
                    if '..' in raw.split('/') or os.path.realpath(joined) != path:
                        SUSPICIOUS.append('unresolvable submodule git dir: include target outside the git dir or not a regular file: ' + ik)
                        gitmap[ik] = 'REFUSED'
                        continue
                    put(ik, path, r)
                    if os.path.islink(path) or gitmap.get(ik, '').startswith('symlink:'):
                        continue
                    if not (path.startswith(os.path.realpath(r).rstrip('/') + '/') and os.path.isfile(path)):
                        SUSPICIOUS.append('unresolvable submodule git dir: include target outside the git dir or not a regular file: ' + ik)
                        continue
                    includes(path, ik, depth + 1)
        for n in ('config', 'config.worktree'):
            c = os.path.join(r, n)
            if os.path.islink(c) or not os.path.isfile(c):
                continue
            includes(c, pre + n, 1)
        hd = os.path.join(r, 'hooks')
        if os.path.islink(hd):
            put(pre + 'hooks', hd)
        for dp, dns, fns in os.walk(hd):
            dns.sort()
            for f in sorted(fns) + [x for x in dns if os.path.islink(os.path.join(dp, x))]:
                full = os.path.join(dp, f)
                put(pre + 'hooks/' + os.path.relpath(full, hd), full, r)
        cd = os.path.join(r, 'commondir')
        if os.path.isfile(cd) and not os.path.islink(cd):
            with open(cd, 'rb') as fh:
                t = fh.read(1 << 16).decode('utf-8', 'surrogateescape').split('\n')[0].strip()
            if t and os.path.isdir(os.path.join(r, t)):
                git_dir(os.path.join(r, t))
        modules(os.path.join(r, 'modules'))
    def modules(root):
        if os.path.islink(root):
            put('module-link:' + label(os.path.realpath(os.path.dirname(root))) + '/' + os.path.basename(root), root)
            return
        for dp, dns, fns in os.walk(root):
            if 'config' in fns or 'HEAD' in fns:
                dns[:] = []
                git_dir(dp)
                continue
            keep = []
            for x in sorted(dns):
                if os.path.islink(os.path.join(dp, x)):
                    put('module-link:' + label(os.path.realpath(dp)) + '/' + x, os.path.join(dp, x))
                else:
                    keep.append(x)
            dns[:] = keep
    def pointer(rel):
        p = os.path.join(wt, rel)
        put('submodule:' + rel, p)
        if os.path.islink(p) or not os.path.lexists(p):
            return
        if os.path.isdir(p):
            git_dir(p)
            return
        try:
            with open(p, 'rb') as fh:
                t = fh.read(1 << 16).decode('utf-8', 'surrogateescape').split('\n')[0].strip()
        except OSError:
            return
        if t.startswith('gitdir:'):
            target = os.path.join(os.path.dirname(p), t[7:].strip())
            if os.path.islink(target.rstrip('/')):
                SUSPICIOUS.append('unresolvable submodule git dir: symlink: ' + 'submodule:' + rel + ' names ' + t[7:].strip())
            elif os.path.isdir(target):
                git_dir(target)
    gitmap['submodule:.gitmodules'] = file_hash('.gitmodules')
    rels = set()
    for e in git('ls-files', '-s', '-z').split(b'\x00'):
        meta, _, path = e.partition(b'\t')
        if meta.startswith(b'160000 '):
            rels.add(os.path.join(path.decode('utf-8', 'surrogateescape'), '.git'))
    rels |= set(rel for rel in walked if os.path.basename(rel) == '.git' and rel != '.git')
    rels |= set(NESTED_GIT)
    for rel in sorted(rels):
        pointer(rel)
    own = git('rev-parse', '--git-path', 'modules').decode().strip()
    for root in (os.path.join(common, 'modules'), own if os.path.isabs(own) else os.path.join(wt, own)):
        modules(root)

IGNORED_CACHE = {'__pycache__', '.pytest_cache', '.hypothesis', '.ruff_cache', '.mypy_cache', '.import_linter_cache'}
# build and coverage output: these dirs at the top level only, these files at the root only;
# *.egg-info and EGG-INFO stay frozen anywhere (entry_points can register pytest plugins)
OUTPUT_DIRS = {'build', 'dist', 'htmlcov', '.eggs'}
OUTPUT_FILES = ['coverage.xml', '.coverage', '.coverage.*', 'junit*.xml']

def ignored_files():
    # every ignored file except tool caches and top-level build output; inside
    # a skipped dir (venv, node_modules, ...) only interpreter startup hooks
    out = {}
    for x in git('ls-files', '-z', '--others', '--ignored', '--exclude-standard').split(b'\x00'):
        if not x:
            continue
        rel = x.decode()
        segs = rel.split('/')
        base = segs[-1]
        if rel.startswith('.claude/worktrees/'):
            continue
        if any(s in SKIP_DIRS for s in segs[:-1]):
            if base.endswith('.pth') or base in ('sitecustomize.py', 'usercustomize.py'):
                out[rel] = file_hash(rel)
            # installed entry points (a pytest11 plugin) and editable-install links
            elif base.endswith('.egg-link') or (base == 'entry_points.txt' and len(segs) > 1 and (segs[-2].endswith('.dist-info') or segs[-2].endswith('.egg-info'))):
                out[rel] = file_hash(rel)
            continue
        if any(s.endswith('.egg-info') or s == 'EGG-INFO' for s in segs):
            out[rel] = file_hash(rel)
            continue
        if any(s in IGNORED_CACHE for s in segs):
            continue
        if (len(segs) > 1 and segs[0] in OUTPUT_DIRS) or (len(segs) == 1 and any(fnmatch.fnmatch(base, g) for g in OUTPUT_FILES)):
            continue
        out[rel] = file_hash(rel)
    return out

def hook_files(gitmap):
    # core.hooksPath (its value) and every file under the hooks dir git uses
    hp = subprocess.run(GIT + ['config', 'core.hooksPath'], capture_output=True).stdout.decode().strip()
    gitmap['core.hooksPath'] = hp or 'UNSET'
    if hp:
        d = hp if os.path.isabs(hp) else os.path.join(wt, hp)
    else:
        d = git('rev-parse', '--git-path', 'hooks').decode().strip()
        d = d if os.path.isabs(d) else os.path.join(wt, d)
    for dp, dns, fns in os.walk(d):
        dns.sort()
        for f in sorted(fns):
            full = os.path.join(dp, f)
            rel = os.path.relpath(full, d)
            gitmap['hooks/' + rel] = 'symlink:' + os.readlink(full) if os.path.islink(full) else abs_hash(full)

tree = work_tree()
out = {'fingerprint': {'head': git('rev-parse', 'HEAD').decode().strip(), 'tree': tree}}
if base_tree:
    # 9.0.11 (#118): each list inline, or page 0 of its pages file (FLEET_PAGED)
    out['changed'] = paged('changed', sorted(set(f.decode() for f in git('diff', '--ignore-submodules=none', '--name-only', '-z', '--no-renames', base_tree, tree).split(b'\x00') if f)), scratch)
    # 8.10.6 (review of PR #165): the paths absent from base_tree (a frozen resume's unjudged-test check)
    out['added'] = paged('added', sorted(set(f.decode() for f in git('diff', '--ignore-submodules=none', '--name-only', '-z', '--no-renames', '--diff-filter=A', base_tree, tree).split(b'\x00') if f)), scratch)

# one map per key kind, so a real file name can never mask a synthetic key
files, sections, gitmap, symlinks = {}, {}, {}, {}
walked = walk()
for rel in walked:
    base = os.path.basename(rel)
    if any(fnmatch.fnmatch(base, g) for g in CONFIG_GLOBS) or odd(rel):
        files[rel] = file_hash(rel)
    elif '/' not in rel and any(fnmatch.fnmatch(base, g) for g in ROOT_ONLY_GLOBS):
        files[rel] = file_hash(rel)
for rel in frozen_ignore_files(walked):
    files[rel] = file_hash(rel)
for rel in sorted(LINKS):
    symlinks[rel] = LINKS[rel]
ex = git('rev-parse', '--git-path', 'info/exclude').decode().strip()
gitmap['info/exclude'] = abs_hash(ex if os.path.isabs(ex) else os.path.join(wt, ex))
gx = subprocess.run(GIT + ['config', '--path', 'core.excludesFile'], capture_output=True)
gpath = gx.stdout.decode().strip()
if not gpath:
    gpath = os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.expanduser('~/.config'), 'git', 'ignore')
gitmap['core.excludesFile'] = abs_hash(gpath)
# 8.10.38 (#223, third review): pre-commit appends the staged file names after a hook's args, so a root path that
# starts with `-` is a flag-shaped word for every hook that gets them. The sorted set of such root names, from the
# index (tracked and staged) and the untracked files git does not ignore, is a git map key when not empty, so a new
# one breaks the freeze
# review of #196: the worktree names come from git (untracked and not ignored), so an ignored name is no change
_dash = set(x.decode('utf-8', 'surrogateescape').split('/')[0] for x in (git('ls-files', '-z', '--cached', '--others', '--exclude-standard') + b'\x00' + git('diff', '--cached', '--name-only', '-z')).split(b'\x00') if x.startswith(b'-'))
if _dash:
    gitmap['root-dash-names'] = sha('\n'.join(sorted(_dash)).encode('utf-8', 'surrogateescape'))
hook_files(gitmap)
config_freeze(gitmap)
module_freeze(gitmap, walked)
# every run-state ref (name -> target): only the workflow's own state write may move one;
# 6.0.0 security review: replacement refs too, which the workflow refuses
for line in git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/fleet/', 'refs/replace/').decode().split('\n'):
    name, _, obj = line.partition(' ')
    if name:
        gitmap['fleetref:' + name] = obj
hook_frozen, hook_bad, hook_launcher = hook_refs()
for rel in hook_frozen + sorted(EXTRA_FROZEN):
    files[rel] = file_hash(rel)
# 8.10.25 (#213, ADR-1763): a hook that runs `git describe` or reads `.git#tag=`: every tag (name -> object)
if TAGS_READ[0]:
    for line in git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/tags/').decode().splitlines():
        name, _, obj = line.partition(' ')
        if name:
            gitmap['tagref:' + name] = obj
            # fourth security review: a describe output becomes a buf selector at run time; a tag name outside this
            # charset (`v1,subdir=x`) could add selector options, so it stops the run (tags are frozen from here on)
            tn = name[len('refs/tags/'):]
            if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._/-]*', tn) or '..' in tn:
                SUSPICIOUS.append('unresolvable local hook *: tag name outside [A-Za-z0-9._/-]: ' + tn)
                continue
            # fifth security review: git describe prints an annotated tag's internal `tag` header, not the ref
            # name; every header on the chain (a tag of a tag too) must equal the ref name
            o, depth = obj, 0
            while True:
                r = subprocess.run(GIT + ['cat-file', '-t', o], capture_output=True)
                if r.returncode != 0 or r.stdout.strip() != b'tag':
                    break
                depth += 1
                body = subprocess.run(GIT + ['cat-file', 'tag', o], capture_output=True).stdout.decode('utf-8', 'replace')
                # sixth security review: git reads the FIRST of a repeated header; the header block must be exactly
                # object, type, tag, tagger (each once, in that order), and at the top git's own %(tag) must agree
                lines = body.split('\n\n', 1)[0].split('\n')
                pairs = [l.split(' ', 1) for l in lines]
                head = dict(x for x in pairs if len(x) == 2)
                if depth == 1:
                    git_tag = git('for-each-ref', '--format=%(tag)', name).decode('utf-8', 'replace').rstrip('\n')
                else:
                    git_tag = head.get('tag')
                keys = [x[0] for x in pairs]
                why = None
                if keys != ['object', 'type', 'tag', 'tagger'] or any(len(x) != 2 for x in pairs):
                    why = ': header block is not object/type/tag/tagger (' + ', '.join(keys) + ')'
                elif head.get('tag') != tn or git_tag != tn:
                    why = ' names itself ' + repr(head.get('tag') if head.get('tag') != tn else git_tag)
                elif depth > 8:
                    why = ': tag chain deeper than 8'
                if why:
                    SUSPICIOUS.append('unresolvable local hook *: annotated tag ' + tn + why + (' (nested)' if depth > 1 else ''))
                    break
                o = head['object']
if hook_launcher:
    sections.update(launcher_tables())
SUSPICIOUS.extend(hook_bad)
# 8.10.5 (yaadgaar #176, Max): the one copy of the runner config allowlist. runner_cfg.py (the plan
# stage) reads this file from its own dir and runs the lines between the two SHARED markers, so a
# plan the freeze would refuse goes back to the planner. The block uses only the standard library
# names configparser, fnmatch, os, re, shlex, sys and tomllib
# RUNNER_CFG_SHARED_BEGIN
# 7.4.0 review A-M3 (security follow-up: an allowlist): a pytest key added or changed in this run
# (against HEAD; a test writer may create runner config for its criterion) may be only one of these
# keys, with only these addopts tokens; anything else (pythonpath, a plugin, a deselect or filter,
# -o/-c/--rootdir/--confcutdir/--noconftest, --co, --pyargs, --lf, -W, an abbreviated long option,
# an unknown key or subtable) stops the freeze. testpaths, python_files and norecursedirs must keep
# every frozen test file collected. 8.9.35 (yaadgaar #176): every runner config file (RC_FILES),
# not only a new pyproject.toml
PYTEST_KEYS = {'addopts', 'testpaths', 'python_files', 'norecursedirs', 'markers', 'minversion', 'xfail_strict'}
LONG_OK = re.compile(r'^--(strict-markers|strict-config|tb=(auto|long|short|line|native|no)|maxfail=[0-9]+|durations=[0-9]+|color=(yes|no|auto))\Z')
def short_ok(x):
    # a cluster read char by char: q, v, x; r takes the rest as report chars
    if not re.match(r'^-[^-]', x):
        return False
    c = x[1:]
    i = c.find('r')
    if i >= 0:
        c, rest = c[:i], c[i + 1:]
        if not re.fullmatch(r'[fEsxXpPaANw]+', rest):
            return False
    return all(ch in 'qvx' for ch in c)
def strs(v):
    return [v] if isinstance(v, str) else v if isinstance(v, list) and all(isinstance(x, str) for x in v) else None
# basename -> (format, section): every file pytest reads its config from
RC_FILES = {'pyproject.toml': ('toml', 'tool.pytest'), 'pytest.toml': ('toml', 'pytest'), '.pytest.toml': ('toml', 'pytest'),
            'pytest.ini': ('ini', 'pytest'), '.pytest.ini': ('ini', 'pytest'), 'tox.ini': ('ini', 'pytest'), 'setup.cfg': ('ini', 'tool:pytest')}
# pytest's defaults: a removed python_files or norecursedirs falls back to them
RC_DEFAULTS = {'python_files': ['test_*.py', '*_test.py'],
               'norecursedirs': ['*.egg', '.*', '_darcs', 'build', 'CVS', 'dist', 'node_modules', 'venv', '{arch}']}
OUTSIDE = 'runner config key outside the allowlist: '
NARROWS = 'runner config narrows the tests: '
def rc_flat(sec):
    # a toml pytest table as {key: value}: its keys, then ini_options' keys, any other subtable
    # as the key "[tool.pytest.<name>]" (never allowed)
    if not isinstance(sec, dict):
        return {'[tool.pytest] (not a table)': sec}
    out = {}
    for k, v in sec.items():
        if isinstance(v, dict) and k != 'ini_options':
            out['[tool.pytest.' + k + ']'] = v
        elif not isinstance(v, dict):
            out[k] = v
    io = sec.get('ini_options')
    for k, v in (io.items() if isinstance(io, dict) else ()):
        out['ini_options.' + k if k in out else k] = v
    return out
def rc_section(rel, data):
    # the pytest section of runner config bytes as {key: value}; None: no file or no section.
    # Raises on a file it cannot parse. An ini file: every option of its section (the [DEFAULT]
    # section never leaks in), the args-type values split as pytest splits them; a key line the
    # raw scan sees that configparser does not report makes the file unparseable
    if data is None:
        return None
    fmt, name = RC_FILES[os.path.basename(rel)]
    text = data.decode('utf-8')
    if fmt == 'toml':
        if tomllib is None:
            sys.exit('tomllib unavailable: need python >= 3.11 or tomli')
        sec = tomllib.loads(text)
        for part in name.split('.'):
            sec = sec.get(part) if isinstance(sec, dict) else None
        # PR #154 review B2: pytest uses a pyproject.toml [tool.pytest] table only when it has a
        # key outside ini_options or an ini_options table (load_config_dict_from_file)
        if name == 'tool.pytest' and isinstance(sec, dict) and sec.get('ini_options') is None and not any(k != 'ini_options' for k in sec):
            return None
        return None if sec is None else rc_flat(sec)
    # 8.9.35 security review (parser differential): pytest's iniconfig and configparser read a
    # header line with a comment character or an extra bracket differently; every line that starts
    # with "[" (indented or not) must be a plain unindented [name] header. iniconfig itself is not
    # imported: every program uses the standard library only (3.0.0 review 8)
    # PR #154 review B3: iniconfig splits lines with str.splitlines, configparser on LF only; a
    # line break other than LF or CRLF makes the file unparseable. 8.10.3 (yaadgaar #183): in
    # tox.ini and setup.cfg only where the two views could differ on the pytest section: on an LF
    # line of that section (as configparser reads it), on a line that starts with "[" (a header in
    # either view), or where a piece after it would start with "[" (a header iniconfig alone sees).
    # With the header lines the same in both views, the section of every line is the same too.
    # pytest.ini and .pytest.ini: anywhere
    text = text.replace('\r\n', '\n')
    brk = '\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029'
    cur = None
    for line in text.split('\n'):
        m = re.fullmatch(r'\[([^\]#;]+)\]\s*', line)
        if m:
            cur = m.group(1)
        if not any(c in line for c in brk):
            continue
        if (os.path.basename(rel) not in ('tox.ini', 'setup.cfg') or cur == name or line.lstrip()[:1] == '['
                or any(x.lstrip()[:1] == '[' for x in line.splitlines()[1:])):
            raise ValueError('a line break other than LF or CRLF')
    heads = set()
    for line in text.splitlines():
        if line.lstrip()[:1] == '[':
            m = re.fullmatch(r'\[([^\]#;]+)\]\s*', line)
            if not m:
                raise ValueError('a section header line that is not a plain [name]')
            heads.add(m.group(1))
    cp = configparser.ConfigParser(interpolation=None, strict=True, default_section='\0')
    cp.optionxform = str
    cp.read_string(text)
    if (name in heads) != cp.has_section(name):
        raise ValueError('the raw scan and configparser disagree on the section')
    if not cp.has_section(name):
        return None
    out = {}
    for k, v in cp.items(name):
        out[k] = shlex.split(v) if k in ('testpaths', 'python_files', 'norecursedirs') else v
    cur, raw = None, set()
    for line in text.splitlines():
        m = re.match(r'\[(.+)\]', line.strip())
        if m and not line[:1].isspace():
            cur = m.group(1)
        elif cur == name and line[:1] not in ('', ' ', '\t', '#', ';'):
            m = re.match(r'([^=:]*?)\s*[=:]', line)
            if m and m.group(1).strip():
                raw.add(m.group(1).strip())
    if raw - set(out):
        raise ValueError('a key configparser does not report')
    return out
def narrowing(rel, keys, tests):
    # the refusals for {key: value} (the added or changed keys) of the runner config file rel,
    # given the frozen test files
    out = []
    d = os.path.dirname(rel)
    tests = [f for f in tests if f.endswith('.py') and not os.path.relpath(f, d or '.').startswith('..')]
    for k, v in keys.items():
        if k not in PYTEST_KEYS:
            out.append(OUTSIDE + k)
        elif k == 'addopts':
            try:
                toks = shlex.split(v) if isinstance(v, str) else strs(v)
            except ValueError:
                toks = None
            if toks is None:
                out.append(OUTSIDE + 'addopts (unreadable)')
            else:
                out += [OUTSIDE + 'addopts ' + x for x in toks if not (LONG_OK.fullmatch(x) or short_ok(x))]
        elif k in ('testpaths', 'python_files', 'norecursedirs'):
            # PR #154 review: pytest shlex-splits a string value of these args keys
            # ([tool.pytest.ini_options] keeps strings; an ini file's are split by rc_section)
            try:
                pats = shlex.split(v) if isinstance(v, str) else strs(v)
            except ValueError:
                pats = None
            if pats is None:
                out.append(OUTSIDE + k + ' (not strings)')
                continue
            for f in tests:
                r = os.path.relpath(f, d or '.')
                roots = [os.path.normpath(x) for x in pats]
                if (k == 'testpaths' and not any(x == '.' or r == x or r.startswith(x + '/') for x in roots)
                        or k == 'python_files' and not any(fnmatch.fnmatch(os.path.basename(r), x) for x in pats)
                        or k == 'norecursedirs' and any(fnmatch.fnmatch(seg, x) for seg in r.split('/')[:-1] for x in pats)):
                    out.append(NARROWS + k + ' leaves out ' + f)
    return [x + ' (' + rel + ')' for x in out]
# 8.10.5: the keys whose declared value the freeze compares (the keys narrowing() reads)
VALUE_KEYS = ('addopts', 'testpaths', 'python_files', 'norecursedirs')
def rc_value(v):
    # a value as the declaration check compares it: a string split as pytest splits it
    try:
        return shlex.split(v) if isinstance(v, str) else v
    except ValueError:
        return ['(unreadable)', v]
def rc_same(k, a, b):
    # 8.10.17 (yaadgaar #191.3): one rule for "the same value of key k", at the plan stage (runner_cfg.py, a
    # declared value against HEAD's) and at the freeze (HEAD's against the file's): a VALUE_KEYS key as
    # pytest splits it (rc_value), every other key raw (pytest reads a markers or xfail_strict string
    # otherwise than a list or a bool)
    return rc_value(a) == rc_value(b) if k in VALUE_KEYS else a == b
# RUNNER_CFG_SHARED_END
def rc_declared(rel, base, new, declared):
    # 8.10.5 (yaadgaar #176, Max): the pytest keys added, changed or removed against HEAD must be the
    # keys the plan declares for rel, in both directions; a declared null is a removal; the declared
    # value of each VALUE_KEYS key must be the file's. Nothing declared (no entry, or not an object):
    # every changed key is undeclared
    decl = rc_flat(declared) if isinstance(declared, dict) else {}
    changed = [k for k in sorted(set(base) | set(new)) if k not in base or k not in new or base[k] != new[k]]
    out = []
    for k in changed:
        # 8.10.6 (yaadgaar #182): a VALUE_KEYS key in both whose value pytest reads the same (rc_same, as
        # runner_cfg.py compares it) needs no declaration; every other key is compared raw (pytest reads a
        # markers or xfail_strict string otherwise than a list or a bool)
        if k not in decl and k in VALUE_KEYS and k in base and k in new and rc_same(k, base[k], new[k]):
            continue
        if k not in decl:
            out.append('runner config key not declared by the plan: ' + k)
        elif (decl[k] is None) != (k not in new) or k in VALUE_KEYS and k in new and rc_value(decl[k]) != rc_value(new[k]):
            out.append('runner config value differs from the plan: ' + k)
    out += ['runner config key declared by the plan is not changed: ' + k for k in sorted(decl) if k not in changed]
    return [x + ' (' + rel + ')' for x in out]
def rc_bytes(rel, side):
    # the bytes of rel in the worktree ('now', any file pytest can read, git-ignored too) or in
    # HEAD ('head'); None when absent
    if side == 'head':
        r = subprocess.run(GIT + ['cat-file', 'blob', 'HEAD:' + rel], capture_output=True)
        return r.stdout if r.returncode == 0 else None
    full = os.path.join(wt, rel)
    if not os.path.isfile(full):
        return None
    with open(full, 'rb') as fh:
        return fh.read()
RC_CACHE = {}
def rc_sec(rel, side):
    # (bytes, section) of rel; section is 'BAD' when the bytes cannot be parsed
    if (rel, side) not in RC_CACHE:
        data = rc_bytes(rel, side)
        try:
            sec = rc_section(rel, data)
        except Exception:
            sec = 'BAD'
        RC_CACHE[(rel, side)] = (data, sec)
    return RC_CACHE[(rel, side)]
# pytest 9's search order in each directory (locate_config); the first four count even with no
# pytest section (PR #154 review B1: on pytest 8, which reads no pytest.toml, it only over-refuses)
RC_ORDER = ['pytest.toml', '.pytest.toml', 'pytest.ini', '.pytest.ini', 'pyproject.toml', 'tox.ini', 'setup.cfg']
def rc_used(rel, side):
    data, sec = rc_sec(rel, side)
    return data is not None and (os.path.basename(rel) in RC_ORDER[:4] or sec is not None)
OUT_CACHE = {}
def rc_used_outside(path):
    # a file outside the worktree (same on both sides): used as rc_used decides; one that cannot
    # be read or parsed counts as used
    if path not in OUT_CACHE:
        try:
            if not os.path.isfile(path):
                OUT_CACHE[path] = False
            elif os.path.basename(path) in RC_ORDER[:4]:
                OUT_CACHE[path] = True
            else:
                with open(path, 'rb') as fh:
                    OUT_CACHE[path] = rc_section(path, fh.read()) is not None
        except Exception:
            OUT_CACHE[path] = True
    return OUT_CACHE[path]
def rc_effective(start, side):
    # the config file pytest uses for tests under start: walking up to the repo root, per dir the
    # first file of RC_ORDER it uses; then (PR #154 review) on past the worktree to the filesystem
    # root, as pytest does, returning an absolute path there
    d = start
    while True:
        for n in RC_ORDER:
            rel = os.path.join(d, n) if d else n
            if rc_used(rel, side):
                return rel
        if not d:
            break
        d = os.path.dirname(d)
    # 8.10.3 (yaadgaar #183): from the real path, as pytest (os.getcwd()) does
    d = os.path.dirname(os.path.realpath(wt))
    while True:
        for n in RC_ORDER:
            if rc_used_outside(os.path.join(d, n)):
                return os.path.join(d, n)
        if os.path.dirname(d) == d:
            return None
        d = os.path.dirname(d)
def rc_keys(sec):
    # every key of a section, a missing python_files or norecursedirs at pytest's default
    keys = dict(sec or {})
    keys.update((k, v) for k, v in RC_DEFAULTS.items() if k not in keys)
    return keys
def rc_check(rel):
    # 8.9.35 (yaadgaar #176): a runner config file whose bytes differ from HEAD: the keys added or
    # changed in its pytest section go through narrowing(); a removed python_files or
    # norecursedirs is checked at pytest's default; a changed file that cannot be parsed is
    # refused; removing a file pytest uses, or its pytest section, is refused. 8.10.5: in a build,
    # the changed keys must be the plan's declared keys (rc_declared). A file the same as in HEAD is
    # not checked: before the fleet commit HEAD is the plan commit; after it, HEAD holds the
    # config the freeze checked
    now, new = rc_sec(rel, 'now')
    old, base = rc_sec(rel, 'head')
    if now == old:
        return
    if new == 'BAD':
        SUSPICIOUS.append('runner config cannot be parsed: ' + rel)
        return
    if rc_used(rel, 'head') and not rc_used(rel, 'now'):
        n = os.path.basename(rel)
        SUSPICIOUS.append('runner config removed: ' + rel + ('' if n in RC_ORDER[:4] else '#' + RC_FILES[n][1]))
        # the config pytest uses instead is rc_precedence()'s check
        return
    new, base = new or {}, base if isinstance(base, dict) else {}
    keys = dict((k, v) for k, v in new.items() if k not in base or base[k] != v)
    keys.update((k, RC_DEFAULTS[k]) for k in base if k not in new and k in RC_DEFAULTS)
    SUSPICIOUS.extend(narrowing(rel, keys, explicit))
    if DECL is not None:
        SUSPICIOUS.extend(rc_declared(rel, base, new, DECL.get(rel)))
def rc_precedence():
    # 8.9.35 security review: when the config file pytest uses for a frozen test's dir (or the
    # repo root) differs from HEAD's, every key of the newly used section is checked
    # repo root (no path args), each test's dir, and (security review 2) their common ancestor,
    # where pytest starts its search when the tests are its args. pytest walks on past the
    # worktree; rc_check refuses removing the file or section pytest uses, so a config outside
    # the worktree never takes effect where an in-worktree one did
    # 8.10.3 (yaadgaar #183): a frozen test path that is absolute or has a `..` segment is refused,
    # never dropped from the start dirs (pytest would search from its dir, outside the worktree)
    SUSPICIOUS.extend('frozen test path outside the worktree: ' + f for f in explicit
                      if f.endswith('.py') and (os.path.isabs(f) or '..' in f.split('/')))
    dirs = [d for d in (os.path.dirname(os.path.normpath(f)) for f in explicit if f.endswith('.py'))
            if not os.path.isabs(d) and d != '..' and not d.startswith('../')]
    common = os.path.commonpath(dirs) if dirs else ''
    # 8.10.6 (yaadgaar #182): rc_none, true when pytest uses no runner config from any start dir (none in the
    # worktree, none outside) and finds no setup.py or pyproject.toml below the repo root on the way up (pytest
    # would make that dir the rootdir): then pytest's own choice is exactly -c /dev/null --rootdir=<root>
    # --confcutdir=<root>, and the workflow pins it, so a config or conftest.py outside the worktree is never read
    global RC_NONE
    RC_NONE = True
    for start in sorted(set([''] + dirs + [common])):
        h, n = rc_effective(start, 'head'), rc_effective(start, 'now')
        d = start
        while d:
            if any(os.path.isfile(os.path.join(wt, d, x)) for x in ('setup.py', 'pyproject.toml')):
                RC_NONE = False
            d = os.path.dirname(d)
        if n is not None:
            RC_NONE = False
        # PR #154 review: a config file outside the worktree that pytest would use is refused
        if n is not None and os.path.isabs(n):
            SUSPICIOUS.append('runner config outside the worktree: ' + n)
            continue
        if h == n:
            continue
        if n is None:
            SUSPICIOUS.extend(x[:-3] + ' (no runner config)' for x in narrowing('', rc_keys({}), explicit))
            continue
        sec = rc_sec(n, 'now')[1]
        if sec == 'BAD':
            SUSPICIOUS.append('runner config cannot be parsed: ' + n)
        else:
            SUSPICIOUS.extend(narrowing(n, rc_keys(sec), explicit))

listed = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split(b'\x00')
# 8.9.35: the runner config files in HEAD too (a git rm leaves none in the index)
in_head = git('ls-tree', '-r', '-z', '--name-only', 'HEAD').split(b'\x00') if subprocess.run(GIT + ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], capture_output=True).returncode == 0 else []
for rel in sorted(set(f.decode() for f in listed + in_head if f and os.path.basename(f.decode()) in RC_FILES)):
    rc_check(rel)
rc_precedence()
for rel in sorted(set(f.decode() for f in listed if f)):
    base = os.path.basename(rel)
    if base == 'pyproject.toml':
        if tomllib is None:
            sys.exit('tomllib unavailable: need python >= 3.11 or tomli')
        try:
            with open(os.path.join(wt, rel), 'rb') as fh:
                data = tomllib.load(fh)
            sec = data.get('tool', {}).get('pytest')
            sections[rel + '#tool.pytest'] = 'ABSENT' if sec is None else sha(canon(sec))
        except FileNotFoundError:
            sections[rel + '#tool.pytest'] = 'MISSING'
        except Exception:
            sections[rel + '#tool.pytest'] = 'UNPARSEABLE'
    elif base == 'package.json':
        try:
            with open(os.path.join(wt, rel), 'rb') as fh:
                data = json.load(fh)
        except FileNotFoundError:
            data = None
        except Exception:
            data = 'UNPARSEABLE'
        for k in PACKAGE_KEYS + ['scripts.test']:
            if data is None:
                v = 'MISSING'
            elif not isinstance(data, dict):
                v = 'UNPARSEABLE'
            elif k == 'scripts.test':
                s = data.get('scripts')
                v = sha(canon(s['test'])) if isinstance(s, dict) and 'test' in s else 'ABSENT'
            else:
                v = sha(canon(data[k])) if k in data else 'ABSENT'
            sections[rel + '#' + k] = v
for rel in explicit:
    rel = norm(rel)
    files[rel] = file_hash(rel)
# fleet 4.0.0: the sha256 of every program in this program's own directory
# (the shipped scripts); the workflow compares them with its constants
_sd = _o.path.dirname(_o.path.abspath(_fh.name)) if _PROG['name'] is not None else None
scripts = None
if _sd is not None:
    scripts = {}
    # filter first, then cap: other files never push a program out; too many
    # programs give a sentinel the workflow refuses, never a cut list
    pys = sorted(fn for fn in os.listdir(_sd) if fn.endswith('.py'))
    if len(pys) > 200:
        scripts = {'__too_many_programs__': None}
        pys = []
    for fn in pys:
        fp = os.path.join(_sd, fn)
        if os.path.islink(fp) or not os.path.isfile(fp):
            scripts[fn[:-3]] = None
            continue
        with open(fp, 'rb') as fh:
            scripts[fn[:-3]] = hashlib.sha256(fh.read(1 << 22)).hexdigest()
def write_map(name, full):
    # 5.0.5: the map goes to <scratch>/hashes/<name>-<sha256 of the file>.json
    # (written whole, then renamed); 5.0.7 (ledger 2020): every map, not only
    # the ignored one. Returns the path the workflow expects.
    data = canon(full)
    fn = name + '-' + sha(data) + '.json'
    d = os.path.join(SCRATCH_REAL, 'hashes')
    no_link(_rest + ['hashes'])
    os.makedirs(d, exist_ok=True)
    no_link(_rest + ['hashes'])
    if not os.path.isdir(d):
        sys.exit('scratch hashes path is not a directory: ' + d)
    real = os.path.join(d, fn)
    no_link(_rest + ['hashes', fn])
    fd, tmp = tempfile.mkstemp(dir=d, prefix='.' + name + '-')
    with os.fdopen(fd, 'wb') as fh:
        fh.write(data)
    os.replace(tmp, real)
    # the path the workflow expects (its own scratch string) must resolve to
    # the file written
    path = os.path.join(scratch, 'hashes', fn)
    if os.path.realpath(path) != real or os.path.realpath(real) != real:
        sys.exit('scratch map file does not resolve to the written path: ' + path)
    return path

def map_summary(name, full):
    # {count, sha256, file}: no per-entry value is relayed (5.0.7, ledger 2020)
    return {'count': len(full), 'sha256': sha(canon(full)), 'file': write_map(name, full)}

def ignored_summary(full):
    # the ignored map: {count and sha256 of every entry but the settings file,
    # settings (its hash or null), file (sha256 of the whole map in its name)}
    rest = dict((k, v) for k, v in full.items() if k != SETTINGS_LOCAL)
    return {'count': len(rest), 'sha256': sha(canon(rest)), 'settings': full.get(SETTINGS_LOCAL), 'file': write_map('ignored', full)}

# the git map's values the workflow reads or moves itself stay inline: the
# hooks path and every run-state ref (refs/fleet/*, a commit or tag id)
# 9.0.10 (#21): of refs/fleet/*, only the run's own (argv[5]); another run's are in no map the gates compare
FOREIGN = lambda k: OWN is not None and k.startswith('fleetref:refs/fleet/') and not any(k[len('fleetref:'):].startswith(p) for p in OWN)
INLINE_GIT = lambda k: k == 'core.hooksPath' or (k.startswith('fleetref:') and not FOREIGN(k))
gsum = map_summary('git', dict((k, v) for k, v in gitmap.items() if not INLINE_GIT(k) and not FOREIGN(k)))
gsum['inline'] = dict((k, v) for k, v in gitmap.items() if INLINE_GIT(k))
_foreign = dict((k[len('fleetref:'):], v) for k, v in gitmap.items() if FOREIGN(k))
# the sample (the first 3 names, each cut at 200 characters) is for the log only
out['foreign_refs'] = dict(map_summary('foreignrefs', _foreign), sample=[k[:200] for k in sorted(_foreign)[:3]])
out['own_refs'] = OWN
out['hashes'] = {'files': map_summary('files', files), 'sections': map_summary('sections', sections), 'git': gsum,
                 'symlinks': map_summary('symlinks', symlinks),
                 'ignored': ignored_summary(ignored_files()),
                 'suspicious': paged('suspicious', sorted(set(SUSPICIOUS)), scratch)}
# 5.0.7: the programs' sha256 map as {count, sha256}: the workflow compares
# the sha256 with its own table's
if scripts is not None:
    scripts = {'count': len(scripts), 'sha256': sha(canon(scripts))}
out['scripts'] = scripts
out['rc_none'] = RC_NONE
# the script recomputes this over the relayed values: a dropped key fails
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()

text = json.dumps(out, sort_keys=True)
if len(text.encode('utf-8')) > RELAY_CAP:
    n = lambda x: x['count'] if isinstance(x, dict) else len(x)
    sizes = [(len(out['hashes']['git']['inline']), 'git'), (n(out['hashes']['suspicious']), 'suspicious')]
    if 'changed' in out:
        sizes.append((n(out['changed']), 'changed'))
        sizes.append((n(out['added']), 'added'))
    sizes = sorted(sizes, reverse=True)
    # a fixed marker: the workflow maps it to its own stop text (stop_gate relay-size)
    sys.exit('FLEET_HASHER_RELAY_CAP: the hasher output is over the %d-byte relay cap (%d bytes; largest: %s)' % (
        RELAY_CAP, len(text.encode('utf-8')), ', '.join('%s %d keys' % (k, n) for n, k in sizes[:3])))
print(text)
# 8.3.2 (yaadgaar #103): <task id> <nonce> after the scratch dir: the run lock's heartbeat at this
# gate (parked.py beat; only a lock holding this nonce; best effort, the output above is unchanged)
# 9.0.10 (#21): after the own ref prefixes
if len(sys.argv) > 7:
    try:
        subprocess.run([sys.executable, '-I', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'parked.py'), 'beat', wt, sys.argv[6], sys.argv[7]],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
    except Exception:
        pass
