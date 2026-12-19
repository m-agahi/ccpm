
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
import ast, hashlib, json, os, re, shutil, subprocess, sys
wt, rev, targets_arg = sys.argv[1], sys.argv[2], sys.argv[3]
fleet_gitdir(wt)
targets = [t for t in json.loads(targets_arg) if isinstance(t, str)]
# argv[4] == 'no-yaml' (tests only): behave as if no Python had PyYAML
no_yaml = len(sys.argv) > 4 and sys.argv[4] == 'no-yaml'
os.chdir('/')
# 7.4.0 (#13): no system config and no fsmonitor program in any git call (as hasher.py). The two
# core.hooksPath reads keep the system config (HP_ENV): there it can only add hook surface.
HP_ENV = dict(os.environ)
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
GIT = ['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt)]
LOADER = (
    "import json, site, sys\n"
    "import resource\n"
    "for k, v in ((resource.RLIMIT_AS, 1 << 30), (resource.RLIMIT_CPU, 60)):\n"
    "    h = resource.getrlimit(k)[1]\n"
    "    resource.setrlimit(k, (v if h == resource.RLIM_INFINITY else min(v, h), h))\n"
    "for p in sys.argv[1:]:\n"
    "    if p.startswith('/nix/store/'):\n"
    "        site.addsitedir(p)\n"
    "try:\n    import yaml\nexcept ImportError:\n    sys.exit(3)\n"
    # 3.1.0 security review: alias amplification. At most 256 KiB in, only
    # strings out (an alias is never walked or stringified), at most 1 MiB out.
    "raw = sys.stdin.buffer.read(262145)\n"
    "if len(raw) > 262144:\n    sys.exit(5)\n"
    "d = yaml.safe_load(raw)\n"
    "n = [0]\n"
    "def grow(k):\n    n[0] += k\n    if n[0] > 1048576:\n        sys.exit(4)\n"
    "def s(h, k):\n    v = h.get(k)\n    if v is None:\n        return None\n    if not isinstance(v, str):\n        sys.exit(6)\n    grow(len(v))\n    return v\n"
    "out = []\n"
    "for r in (d.get('repos') if isinstance(d, dict) else None) or []:\n"
    "    for h in (r.get('hooks') if isinstance(r, dict) else None) or []:\n"
    "        if isinstance(h, dict):\n"
    "            a = h.get('args')\n"
    "            if a is not None and not (isinstance(a, list) and all(isinstance(x, str) for x in a)):\n"
    "                sys.exit(7)\n"
    "            for x in a or []:\n                grow(len(x))\n"
    "            out.append({'entry': s(h, 'entry'), 'args': a or [], 'language': s(h, 'language')})\n"
    "print(json.dumps(out))\n"
)
LOADER_EXITS = {4: 'the loader output over 1 MiB', 5: 'the config is over 256 KiB', 6: 'a hook entry or language is not a string', 7: 'a hook args is not a list of strings'}
SHELLS = ('sh', 'bash', 'dash', 'zsh', 'ksh')
NIX_SITE = re.compile(r"'(/nix/store/[^'\s]+/site-packages)'")
def interpreters(path, depth=0):
    # [(interpreter, site dirs)]: a script's shebang interpreter, with the
    # /nix/store site-packages a nix wrapped script adds to sys.path itself
    try:
        with open(path, 'rb') as fh:
            head = fh.read(262144)
    except OSError:
        return []
    if not head.startswith(b'#!'):
        return []
    words = head.split(b'\n', 1)[0][2:].decode('utf-8', 'replace').split()
    if not words:
        return []
    interp = words[0]
    if os.path.basename(interp) == 'env':
        prog = next((w for w in words[1:] if not w.startswith('-') and '=' not in w), None)
        interp = shutil.which(prog) if prog else None
    text = head.decode('utf-8', 'replace')
    sites = [m for line in text.splitlines()[:12] if 'site.addsitedir' in line or 'sys.path' in line for m in NIX_SITE.findall(line)]
    out = [(interp, sites)] if interp else []
    if interp and os.path.basename(interp) in SHELLS and depth < 3:
        for t in re.findall(rb'exec\s+(?:-a\s+\S+\s+)?["\']?(/[^\s"\']+)', head):
            t = t.decode('utf-8', 'replace')
            if not os.path.isfile(t):
                continue
            # a script target names its interpreter; a binary target may be one
            with open(t, 'rb') as fh:
                script = fh.read(2) == b'#!'
            if script:
                out.extend(interpreters(t, depth + 1))
            else:
                out.append((t, []))
    return out
def values(raw):
    # (names, None) or (None, why), as the fixer program reads the config
    if len(raw) > 262144:
        return None, 'the config is over 256 KiB'
    cands = []
    pc = shutil.which('pre-commit')
    if pc:
        cands.extend(interpreters(os.path.realpath(pc)))
        cands.extend(interpreters(pc))
    cands.append((sys.executable, []))
    tried = set()
    for c, sites in cands:
        if not c or (c, tuple(sites)) in tried or os.path.basename(c) in SHELLS or os.path.basename(c) == 'env' or no_yaml:
            continue
        tried.add((c, tuple(sites)))
        try:
            r = subprocess.run([c, '-I', '-c', LOADER] + sites, input=raw, capture_output=True, timeout=60, cwd='/')
        except OSError:
            continue
        except subprocess.TimeoutExpired:
            return None, 'the YAML loader timed out (' + c + ')'
        if r.returncode in LOADER_EXITS:
            return None, LOADER_EXITS[r.returncode]
        if r.returncode == 3 or (r.returncode != 0 and b'No module named' in r.stderr):
            continue
        if r.returncode != 0:
            return None, 'the config does not parse with PyYAML (' + c + '): ' + (r.stderr.decode('utf-8', 'replace').strip().splitlines() or [''])[-1]
        names = []
        for h in json.loads(r.stdout):
            if isinstance(h.get('entry'), str):
                names.append(h['entry'])
            names.extend(h.get('args') or [])
        return names, None
    return None, 'no Python with PyYAML found'
configs = []
r = subprocess.run(GIT + ['show', rev + ':.pre-commit-config.yaml'], capture_output=True)
if r.returncode == 0:
    configs.append(r.stdout)
p = os.path.join(wt, '.pre-commit-config.yaml')
if os.path.isfile(p):
    with open(p, 'rb') as fh:
        configs.append(fh.read(262145))
ls = subprocess.run(GIT + ['ls-files', '-z'], capture_output=True)
tracked = set(x.decode('utf-8', 'replace') for x in ls.stdout.split(b'\0') if x)
SCRIPT_EXT = ('.py', '.sh', '.bash', '.zsh', '.js', '.mjs', '.cjs', '.ts', '.rb', '.pl')
FILE_CAP = 1 << 20
MAX_FILES = 500
def norm(tok):
    q = os.path.normpath(tok)
    return None if q in ('.', '') or q == '..' or q.startswith('../') or q.startswith('/') else q
def read(rel):
    # bounded; None when absent or over FILE_CAP
    try:
        with open(os.path.join(wt, rel), 'rb') as fh:
            data = fh.read(FILE_CAP + 1)
    except OSError:
        return None
    return None if len(data) > FILE_CAP else data.decode('utf-8', 'replace')
def is_script(rel):
    if rel.lower().endswith(SCRIPT_EXT):
        return True
    t = read(rel)
    return t is not None and t.startswith('#!')
def makefiles():
    return [x for x in tracked if x.split('/')[-1] in ('Makefile', 'makefile', 'GNUmakefile') or x.endswith('.mk')]
surface, error = set(), None
def add_command(v):
    # every name in a hook command; a --flag=value only when the value is a script
    for tok in re.findall(r'[A-Za-z0-9_.][A-Za-z0-9_./=-]*', v):
        if '=' in tok:
            q = norm(tok.split('=', 1)[1])
            if q and is_script(q):
                surface.add(q)
            continue
        q = norm(tok)
        if q:
            surface.add(q)
    for mod in re.findall(r'(?:^|\s)-[A-Za-z]*m\s*([A-Za-z_][A-Za-z0-9_.]*)', v):
        parts = mod.split('.')
        for k in range(1, len(parts) + 1):
            surface.add('/'.join(parts[:k]) + '/__init__.py')
        surface.add('/'.join(parts) + '.py')
        surface.add('/'.join(parts) + '/__main__.py')
    if re.search(r'(?:^|[\s;&|(])make(?:\s|$)', v):
        surface.update(makefiles())
for raw in configs:
    names, error = values(raw)
    if error:
        break
    for v in names:
        add_command(v)
# CI files and hook-manager files (actions, husky, githooks, lefthook, the
# hooksPath dir, package.json scripts): the repo scripts they name
CI = re.compile(r'^(\.github/workflows/.*\.ya?ml|\.github/actions/.*|\.gitea/workflows/.*|\.forgejo/workflows/.*|\.gitlab-ci\.yml|\.gitlab/.*\.ya?ml|\.circleci/.*|\.woodpecker.*|Jenkinsfile|azure-pipelines\.ya?ml|bitbucket-pipelines\.ya?ml|\.buildkite/.*|\.husky/.*|\.githooks/.*|(.*/)?lefthook[^/]*\.ya?ml|\.lefthook.*|(.*/)?package\.json)$', re.I)
hp_raw = subprocess.run(GIT + ['config', 'core.hooksPath'], capture_output=True, env=HP_ENV).stdout.decode('utf-8', 'replace').strip()
hp_rel = None
if hp_raw:
    hp_abs = os.path.expanduser(hp_raw)
    hp_rel = norm(hp_raw) if not os.path.isabs(hp_abs) else os.path.relpath(os.path.realpath(hp_abs), os.path.realpath(wt))
    if hp_rel and hp_rel.startswith('..'):
        hp_rel = None
for c in sorted(x for x in tracked if CI.match(x) or (hp_rel and x.startswith(hp_rel.rstrip('/') + '/'))):
    if c.split('/')[-1] == 'package.json' and ('node_modules/' in c):
        continue
    t = read(c)
    if t is None:
        error = error or ('hook or CI file ' + c + ' is over 1 MiB or unreadable')
        continue
    if c.split('/')[-1] == 'package.json':
        try:
            sc = json.loads(t).get('scripts') or {}
            t = '\n'.join(v for v in sc.values() if isinstance(v, str)) if isinstance(sc, dict) else ''
        except (ValueError, AttributeError):
            error = error or (c + ' does not parse')
            continue
    for tok in re.findall(r'[A-Za-z0-9_.][A-Za-z0-9_./-]*', t):
        q = norm(tok)
        if q and q in tracked and is_script(q):
            surface.add(q)
# symlinks in the surface: their targets inside the repo too
for q in list(surface):
    fp = os.path.join(wt, q)
    if os.path.islink(fp):
        tgt = os.path.relpath(os.path.realpath(fp), os.path.realpath(wt))
        if not tgt.startswith('..'):
            surface.add(tgt)
# one level of what the hook scripts load: repo-local Python imports (from the
# repo root and from the script's own dir) and shell source/. of repo paths.
# A Python script that does not parse puts its whole directory in the surface.
def resolve(cands):
    for c in cands:
        q = norm(c)
        if q and q in tracked:
            surface.add(q)
level1 = sorted(q for q in surface if q in tracked)
if len(level1) > MAX_FILES:
    error = error or ('more than ' + str(MAX_FILES) + ' hook files')
for q in level1[:MAX_FILES]:
    t = read(q)
    if t is None:
        error = error or ('hook file ' + q + ' is over 1 MiB or unreadable')
        continue
    d = os.path.dirname(q)
    if q.endswith('.py'):
        try:
            tree = ast.parse(t)
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            surface.add((d + '/') if d else './')
            continue
        for node in ast.walk(tree):
            mods = []
            if isinstance(node, ast.Import):
                mods = [(a.name, 0) for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                mods = [(node.module or '', node.level)] + [((node.module + '.' if node.module else '') + a.name, node.level) for a in node.names]
            for m, lvl in mods:
                path = m.replace('.', '/')
                bases = [d] if lvl else ['', d]
                if lvl > 1:
                    bases = ['/'.join(d.split('/')[:max(0, len(d.split('/')) - (lvl - 1))])]
                for b in bases:
                    stem = os.path.join(b, path) if path else b
                    resolve([stem + '.py', os.path.join(stem, '__init__.py')])
    elif t.startswith('#!') and re.match(r'#!\S*(?:/|env\s+)(?:ba|z|da|k)?sh\b', t) or q.endswith(('.sh', '.bash')):
        for m in re.findall(r'(?:^|[;&|][ \t]*)(?:source|\.)[ \t]+([^\s;&|]+)', t, re.M):
            resolve([m, os.path.join(d, m)])
        # scripts the hook runs directly: an interpreter with a file, or ./file
        for m in re.findall(r'(?:^|[\s;&|(])(?:bash|sh|zsh|dash|ksh|python[0-9.]*|node|ruby|perl)[ \t]+(?:-[A-Za-z]+[ \t]+)*([^\s;&|)]+)', t, re.M):
            resolve([m, os.path.join(d, m)])
        for m in re.findall(r'(?:^|[\s;&|(])(\./[^\s;&|)]+)', t, re.M):
            resolve([m, os.path.join(d, m)])
# core.hooksPath inside the repo: the whole dir
hp = subprocess.run(GIT + ['config', 'core.hooksPath'], capture_output=True, env=HP_ENV).stdout.decode('utf-8', 'replace').strip()
if hp and not os.path.isabs(os.path.expanduser(hp)):
    q = norm(hp)
    if q:
        surface.add(q.rstrip('/') + '/')
elif hp:
    rel = os.path.relpath(os.path.realpath(os.path.expanduser(hp)), os.path.realpath(wt))
    if not rel.startswith('..'):
        surface.add(rel.rstrip('/') + '/')
# 7.4.0 (#29): what a command text runs. N2: a tracked dir it names is listed as "dir/". N3: `-p mod`
# and `-m mod` resolve like a hook command's -m. N5: a tracked shell script it names adds the
# tracked files that script sources (one level, read at <rev>). Each only adds paths.
DIRS = set()
for x in tracked:
    parts = x.split('/')
    for k in range(1, len(parts)):
        DIRS.add('/'.join(parts[:k]))
def show(rel):
    # the file at <rev>; None when absent or over FILE_CAP
    r = subprocess.run(GIT + ['show', rev + ':' + rel], capture_output=True)
    return r.stdout.decode('utf-8', 'replace') if r.returncode == 0 and len(r.stdout) <= FILE_CAP else None
SOURCE_RE = re.compile(r'(?:^|[;&|(]|\bthen|\bdo|\belse)[ \t]*(?:source|\.)[ \t]+([^;&|\n]+)', re.M)
def sourced(rel):
    # (files, ok); 8.0.0 (#71 G4): ok is False when a path built from a variable resolves to no tracked file
    out, ok = set(), True
    t = show(rel)
    if t is None or not (rel.endswith(('.sh', '.bash')) or re.match(r'#!\S*(?:/|env\s+)(?:ba|z|da|k)?sh\b', t)):
        return out, ok
    d = os.path.dirname(rel)
    for arg in SOURCE_RE.findall(t):
        m = re.match(r'\$\([^)]*\)\S*|\S+', arg.replace('"', '').replace("'", '').strip())
        w = m.group(0) if m else ''
        # a path built from a variable ("$(dirname "$0")/lib.sh", "${BASH_SOURCE%/*}/lib.sh", "$DIR/lib.sh"): its tail
        var = '$' in w
        if var:
            k = max(w.rfind('}'), w.rfind(')'))
            w = (w[k + 1:] if k > w.rfind('$') else re.sub(r'^.*\$\w+', '', w)).lstrip('/')
        hit = [q for q in ((norm(c) if w else None) for c in (w, os.path.join(d, w))) if q and q in tracked]
        ok = ok and not (var and not hit)
        out.update(hit)
    return out, ok
# 8.0.0 (#71 G5): the tracked modules a Python file at <rev> imports, transitively (from the file's
# own dir, the first file's dir and the repo root): (files, ok); ok is False when one cannot be read or
# parsed or the walk passes the cap
def imports(rel):
    out, todo, base, ok = set(), [rel], os.path.dirname(rel), True
    while todo:
        q = todo.pop()
        t = show(q)
        try:
            tree = ast.parse(t)
        except (SyntaxError, ValueError, RecursionError, MemoryError, TypeError):
            ok = False
            continue
        d = os.path.dirname(q)
        for node in ast.walk(tree):
            mods = []
            if isinstance(node, ast.Import):
                mods = [(a.name, 0) for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                mods = [(node.module or '', node.level)] + [((node.module + '.' if node.module else '') + a.name, node.level) for a in node.names]
            for m, lvl in mods:
                parts = [x for x in m.split('.') if x]
                bases = ['/'.join(d.split('/')[:max(0, len(d.split('/')) - (lvl - 1))]) if d else ''] if lvl else ['', base, d]
                for b in bases:
                    for k in range(1, len(parts) + 1):
                        stem = os.path.join(b, *parts[:k])
                        for c in (stem + '.py', os.path.join(stem, '__init__.py')):
                            c = norm(c)
                            if c and c in tracked and c != rel and c not in out:
                                out.add(c)
                                todo.append(c)
        if len(out) > MAX_FILES:
            return out, False
    return out, ok
def paths_in(text):
    out = set()
    for tok in re.findall(r'[A-Za-z0-9_.][A-Za-z0-9_./-]*', text):
        q = norm(tok)
        if q and q in tracked:
            out.add(q)
        elif q and q in DIRS:
            out.add(q + '/')
    for mod in re.findall(r'(?:^|\s)-[mp][ \t]*([A-Za-z_][A-Za-z0-9_.]*)', text):
        parts = mod.split('.')
        cands = ['/'.join(parts[:k]) + '/__init__.py' for k in range(1, len(parts) + 1)] + ['/'.join(parts) + '.py', '/'.join(parts) + '/__main__.py']
        out.update(c for c in cands if c in tracked)
    ok = True
    for q in sorted(out):
        if q in tracked:
            more, good = sourced(q) if not q.endswith('.py') else imports(q)
            ok = ok and good
            out |= more
    return out, ok
# N1: a nested `npm|pnpm|yarn run X` (or `npm test`) runs scripts.X with its pre and post; None when
# a nested name is not a string script or the chain is deeper than 3 (no entry: R4 refuses every file)
# 7.4.0 review B-M1: a flag that takes a value (-w X, --workspace X, --prefix X, ...) is never the
# script name (group 2); with it, or with --workspaces/-r/--recursive (group 1, NPM_OTHER), the run
# is another package's: no entry. B-m8: `yarn test:unit` (and pnpm's bare form) names test:unit (group 3)
NPM_RUN = re.compile(r'\b(?:(?:npm|pnpm|yarn)[ \t]+run(?:-script)?((?:[ \t]+(?:(?:-w|--workspace|--prefix|-C|--dir|--filter|-F)(?:=|[ \t]+)\S+|-(?!w\b|-workspace\b|-prefix\b|C\b|-dir\b|-filter\b|F\b)\S+))*)[ \t]+([A-Za-z0-9_:.][A-Za-z0-9_:.-]*)'
                     r'|(?:npm|pnpm|yarn)[ \t]+(?:test|t)(?![A-Za-z0-9_:.-])|(?:pnpm|yarn)[ \t]+([A-Za-z0-9_.-]+:[A-Za-z0-9_:.-]+))')
NPM_OTHER = re.compile(r'(?:^|[ \t])(?:-w|--workspaces?|--prefix|-C|--dir|--filter|-F|-r|--recursive)(?:=|[ \t]|$)')
# 7.4.0 car 5 (Z2): `--if-present` skips a missing script only in the exact forms `<mgr> run
# --if-present X` and `<mgr> run X --if-present`, alone in their segment, with no cd, pushd, popd,
# export, npm_config, subshell, backtick or --prefix earlier in the text (another package may run)
def if_present_exact(t, m, n):
    a = max(t.rfind(c, 0, m.start()) for c in ';|&\n') + 1
    b = min([i for i in (t.find(c, m.start()) for c in ';|&\n') if i >= 0] or [len(t)])
    w = t[a:b].split()
    # 7.4.0 review A-m4: never yarn (`yarn run X` runs a package binary X when the script is missing)
    return w in ([w[0], 'run', '--if-present', n], [w[0], 'run', n, '--if-present']) and w[0] in ('npm', 'pnpm') and not re.search(r'\b(?:cd|pushd|popd|export)\b|npm_config|[(`]|--prefix', t[:a], re.I)
# 8.0.0 (#71 G2): such a flag anywhere in an npm|pnpm|yarn call's segment (or `yarn workspace(s)`):
# another package's script runs, no entry. G3: a bare `yarn|pnpm <word>` runs scripts.<word> when it is one
MGR = re.compile(r'(?:^|[\s(])(npm|pnpm|yarn)(?=\s|$)')
OTHER_PKG = re.compile(r'(?:^|[ \t])(?:-w|--workspaces?|--prefix|-C|--dir|--filter|-F|-r|--recursive|--cwd)(?:=|[ \t]|$)|\byarn[ \t]+workspaces?\b')
BARE = re.compile(r'(?:^|[\s;&|(])(?:pnpm|yarn)[ \t]+([A-Za-z0-9_:.][A-Za-z0-9_:.-]*)')
def npm_texts(sc, name, depth, seen):
    v = sc.get(name)
    side = [sc.get(k + name) for k in ('pre', 'post')]
    if not isinstance(v, str) or not all(x is None or isinstance(x, str) for x in side):
        return None
    texts = [v] + [x for x in side if isinstance(x, str)]
    for t in list(texts):
        if any(MGR.search(g) and OTHER_PKG.search(g) for g in re.split(r'[;&|\n]', t)):
            return None
        for m in BARE.finditer(t):
            n = m.group(1)
            if n in ('run', 'run-script', 'test', 't') or n in seen or n not in sc:
                continue
            seen.add(n)
            sub = npm_texts(sc, n, depth + 1, seen) if depth < 3 else None
            if sub is None:
                return None
            texts.extend(sub)
        for m in NPM_RUN.finditer(t):
            if m.group(1) and NPM_OTHER.search(m.group(1)):
                return None
            n = m.group(2) or m.group(3) or 'test'
            # `--if-present` in the call skips a missing script
            if n in seen or (sc.get(n) is None and '--if-present' in re.split(r'&&|[;|\n]', t[m.start():], maxsplit=1)[0] and if_present_exact(t, m, n)):
                continue
            seen.add(n)
            sub = npm_texts(sc, n, depth + 1, seen) if depth < 3 else None
            if sub is None:
                return None
            texts.extend(sub)
    return texts
# F2: the repo paths each make target's recipe names, in the root Makefile at <rev>
make_paths = {}
# no tracked path starts with '/': no exact or dir match of a changed path can hit it
INCOMPLETE = '/:incomplete'
mk = None
for name in ('GNUmakefile', 'makefile', 'Makefile'):
    r = subprocess.run(GIT + ['show', rev + ':' + name], capture_output=True)
    if r.returncode == 0:
        mk = r.stdout[:FILE_CAP].decode('utf-8', 'replace')
        break
pkg = None
for tgt in targets:
    # 6.1.0 review (R4): npm:<name> = the repo paths scripts.<name> of package.json at <rev> names;
    # no entry when package.json or that string entry cannot be read (the workflow refuses then)
    # 7.4.0 car 5 (Z1): pkg:package.json = [] when package.json at <rev> is a JSON object (npx
    # resolves this dir); no entry otherwise (npx would walk up)
    if tgt.startswith(('npm:', 'pkg:')):
        if pkg is None:
            r = subprocess.run(GIT + ['show', rev + ':package.json'], capture_output=True)
            try:
                pkg = json.loads(r.stdout.decode('utf-8', 'replace')) if r.returncode == 0 and len(r.stdout) <= FILE_CAP else False
            except ValueError:
                pkg = False
        if tgt.startswith('pkg:'):
            if tgt == 'pkg:package.json' and isinstance(pkg, dict):
                make_paths[tgt] = []
            # 7.4.0 review B-M1: pkg:scripts.<name> = [] when package.json at <rev> is a JSON object
            # whose scripts.<name> is a string: npm runs it here and never walks up (the plan guard)
            elif tgt.startswith('pkg:scripts.') and isinstance(pkg, dict) and isinstance(pkg.get('scripts'), dict) and isinstance(pkg['scripts'].get(tgt[12:]), str):
                make_paths[tgt] = []
            continue
        sc = pkg.get('scripts') if isinstance(pkg, dict) else None
        # npm and yarn v1 also run pre<name> and post<name> (over-counted for pnpm and yarn berry)
        texts = npm_texts(sc, tgt[4:], 0, {tgt[4:]}) if isinstance(sc, dict) else None
        found, ok = paths_in('\n'.join(texts)) if texts is not None else (None, False)
        if ok:
            # 8.0.0 (#71 G1): a script that runs jest or vitest also loads the setup files of
            # package.json's `jest` key and of the root jest/vitest/vite config files (read as text)
            if re.search(r'(?<![\w.-])(?:jest|vitest)(?![\w.-])', '\n'.join(texts)):
                cfg = [json.dumps(pkg.get('jest'))]
                for c in sorted(tracked):
                    if re.match(r'^(?:jest|vitest|vite)\.config\.[cm]?[jt]s(?:on)?$', c):
                        found.add(c)
                        cfg.append(show(c) or '')
                for tok in re.findall(r'[A-Za-z0-9_.][A-Za-z0-9_./-]*', '\n'.join(cfg)):
                    for c in [tok] + [tok + e for e in ('.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx', '.mts', '.cts')]:
                        q = norm(c)
                        if q and q in tracked:
                            found.add(q)
            make_paths[tgt] = sorted(found)
        continue
    # 7.4.0 (#29 N5): sh:<path> = the tracked files the script at <rev> sources; no entry when unreadable
    if tgt.startswith('sh:'):
        q = norm(tgt[3:])
        src, ok = sourced(q) if q and show(q) is not None else (None, False)
        if ok:
            make_paths[tgt] = sorted(src)
        continue
    # 8.0.0 (#71 G5): py:<path> = the tracked modules the script at <rev> imports; no entry when unreadable
    if tgt.startswith('py:'):
        q = norm(tgt[3:])
        mods, ok = imports(q) if q and show(q) is not None else (None, False)
        if ok:
            make_paths[tgt] = sorted(mods)
        continue
    rec = []
    if mk is not None:
        lines = mk.splitlines()
        for i, line in enumerate(lines):
            m = re.match(r'^([^:=#\t][^:=#]*):(?!=)', line)
            if m and tgt in m.group(1).split():
                for rl in lines[i + 1:]:
                    if not rl.startswith('\t'):
                        break
                    rec.append(rl)
    # 8.0.0 (#71 G4, G5): a make entry is never dropped (the obligations gate reads its paths); when a
    # recipe's script sources or imports cannot all be listed it also holds INCOMPLETE (R4: every file)
    found, ok = paths_in('\n'.join(rec))
    make_paths[tgt] = sorted(found) + ([] if ok else [INCOMPLETE])
out = {'surface': [] if error else sorted(surface), 'make_paths': {} if error else make_paths, 'error': error, 'args': [wt, rev, targets_arg]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
