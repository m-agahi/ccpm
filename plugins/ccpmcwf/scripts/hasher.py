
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

wt = sys.argv[1]
# every git call: no system config, no fsmonitor (a local config could name a program for it)
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
GIT = ['git', '-c', 'core.fsmonitor=false', '-C', wt]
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

LAUNCHERS = {'uv', 'uvx', 'poetry', 'pipx', 'npx', 'pnpm', 'yarn', 'npm', 'hatch', 'pdm'}
LAUNCHER_WORDS = {'run', 'exec', '--'}
# 7.4.0 (#20, Max ruling Q1 (a)): the subcommands a non-lenient hook may name right after its
# PATH command; any other plain token stays an unresolvable path. Read-only subcommands only
# (security review): none runs repo code (build.rs, proc macros, tests, go generate inputs), so
# the hook's inputs are data. A build, check, lint or test subcommand stays refused.
SUBCOMMANDS = {'cargo': {'metadata', 'tree'},
               'go': {'mod'},
               'git': {'diff', 'status', 'log', 'ls-files'}}
# the word after `go mod`: reads only (not tidy, download, edit, init, vendor)
SUBCOMMANDS2 = {('go', 'mod'): {'verify', 'graph'}}
# the repo files that choose which binary a table tool runs: frozen with the pass
# (a rustc-wrapper in .cargo/config runs on cargo metadata; a rust-toolchain path toolchain)
TOOL_CONFIG = {'cargo': ('.cargo/config', '.cargo/config.toml', 'rust-toolchain', 'rust-toolchain.toml')}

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
        return out, []
    # no PyYAML: every entry: and inline args: [..] line, under the last id: line
    hid, cur = '?', None
    for line in raw.decode('utf-8', 'replace').splitlines():
        t = line.strip().lstrip('-').strip()
        if t.startswith('id:'):
            hid = t[3:].strip().strip('"').strip("'")
            cur = [hid, '', []]
            out.append(cur)
        elif t.startswith('entry:') and cur is not None:
            cur[1] = t[6:].strip().strip('"').strip("'")
        elif t.startswith('args:') and cur is not None:
            v = t[5:].strip()
            if v.startswith('[') and v.endswith(']'):
                cur[2] = [x.strip().strip('"').strip("'") for x in v[1:-1].split(',') if x.strip()]
    return [tuple(x) for x in out], []

def hook_refs():
    # repo files every local hook names (entry and args, shlex-split; -m mod
    # resolved to its file), and an alarm for any token that is neither a repo
    # file nor a binary on PATH, or an inline payload after -c. A launcher hook
    # also freezes the script tables (see launcher_tables).
    hooks, bad = local_hooks()
    refs = set()
    dirs = set()
    used_launcher = False
    npm_scripts, py_scripts, tools = repo_names()
    for hid, entry, args in hooks:
        try:
            toks = shlex.split(entry) + [t for x in args for t in shlex.split(x)]
        except ValueError:
            bad.append('unresolvable local hook ' + hid + ': entry or args do not shell-split')
            continue
        i = 0
        # lenient: the rest are the arguments of a frozen script or a declared tool
        lenient = False
        launcher = toks[0] if toks and toks[0] in LAUNCHERS else None
        if launcher:
            used_launcher = True
            i = 1
            sub = []
            while i < len(toks) and toks[i] in LAUNCHER_WORDS:
                sub.append(toks[i])
                i += 1
            name = toks[i] if i < len(toks) else None
            if launcher in ('npm', 'pnpm', 'yarn') and ('run' in sub or (launcher == 'yarn' and not sub)):
                if name not in npm_scripts:
                    bad.append('unresolvable local hook ' + hid + ': npm script missing: ' + str(name))
                    continue
                i += 1
                lenient = True
            elif launcher in ('npx', 'uvx') or (launcher == 'pnpm' and 'exec' in sub):
                if not name or not declared_tool(name, tools):
                    bad.append('unresolvable local hook ' + hid + ': ' + str(name))
                    continue
                i += 1
                lenient = True
            elif name in py_scripts:
                i += 1
                lenient = True
        # 5.0.5: in a non-lenient hook the command token (the first one after
        # launcher handling) may be a PATH binary; every other token is an
        # argument. A lenient hook's script or tool was taken above.
        cmd_at = -1 if lenient else i
        while i < len(toks):
            t = toks[i]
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
            elif i == cmd_at + 2 and cmd_at >= 0 and t in SUBCOMMANDS2.get((toks[cmd_at], toks[cmd_at + 1]), ()) and not repo_file(toks[cmd_at]) and shutil.which(toks[cmd_at]):
                pass
            else:
                bad.append('unresolvable local hook ' + hid + ': ' + t)
            i += 1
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
        return r.stdout.decode('utf-8', 'replace').splitlines() if r.returncode == 0 else []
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
    out['changed'] = sorted(set(f.decode() for f in git('diff', '--ignore-submodules=none', '--name-only', '-z', '--no-renames', base_tree, tree).split(b'\x00') if f))
    # 8.10.6 (review of PR #165): the paths absent from base_tree (a frozen resume's unjudged-test check)
    out['added'] = sorted(set(f.decode() for f in git('diff', '--ignore-submodules=none', '--name-only', '-z', '--no-renames', '--diff-filter=A', base_tree, tree).split(b'\x00') if f))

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
hook_files(gitmap)
config_freeze(gitmap)
# every run-state ref (name -> target): only the workflow's own state write may move one;
# 6.0.0 security review: replacement refs too, which the workflow refuses
for line in git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/fleet/', 'refs/replace/').decode().splitlines():
    name, _, obj = line.partition(' ')
    if name:
        gitmap['fleetref:' + name] = obj
hook_frozen, hook_bad, hook_launcher = hook_refs()
for rel in hook_frozen:
    files[rel] = file_hash(rel)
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
INLINE_GIT = lambda k: k == 'core.hooksPath' or k.startswith('fleetref:')
gsum = map_summary('git', dict((k, v) for k, v in gitmap.items() if not INLINE_GIT(k)))
gsum['inline'] = dict((k, v) for k, v in gitmap.items() if INLINE_GIT(k))
out['hashes'] = {'files': map_summary('files', files), 'sections': map_summary('sections', sections), 'git': gsum,
                 'symlinks': map_summary('symlinks', symlinks),
                 'ignored': ignored_summary(ignored_files()),
                 'suspicious': sorted(set(SUSPICIOUS))}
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
    sizes = [(len(out['hashes']['git']['inline']), 'git'), (len(out['hashes']['suspicious']), 'suspicious')]
    if 'changed' in out:
        sizes.append((len(out['changed']), 'changed'))
        sizes.append((len(out['added']), 'added'))
    sizes = sorted(sizes, reverse=True)
    # a fixed marker: the workflow maps it to its own stop text (stop_gate relay-size)
    sys.exit('FLEET_HASHER_RELAY_CAP: the hasher output is over the %d-byte relay cap (%d bytes; largest: %s)' % (
        RELAY_CAP, len(text.encode('utf-8')), ', '.join('%s %d keys' % (k, n) for n, k in sizes[:3])))
print(text)
# 8.3.2 (yaadgaar #103): <task id> <nonce> after the scratch dir: the run lock's heartbeat at this
# gate (parked.py beat; only a lock holding this nonce; best effort, the output above is unchanged)
if len(sys.argv) > 6:
    try:
        subprocess.run([sys.executable, '-I', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'parked.py'), 'beat', wt, sys.argv[5], sys.argv[6]],
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
    except Exception:
        pass
