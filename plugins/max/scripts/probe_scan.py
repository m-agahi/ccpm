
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
# max 9.0.28 (yaadgaar #263): the real-tool probe's backstop. A plan that declares no wraps_tools gets no probe; this
# program checks the declaration against the change. It reads the changed blobs of <tree> against <base> (git objects
# by id, never the worktree files) and counts the changed files whose text calls an external program, by a fixed
# token rule per language. The rule lives here, never in an agent prompt.
#   probe_scan.py <worktree> <base> <tree> <exclude json>
# <exclude json>: the frozen test files (a test that runs the program is no wrapped tool). Prints
# {hits, scanned, oversize, langs, error, args, program, digest}: counts only, never a path (a path is coder text).
# langs: {<language key>: <files hit>}, keys from LANGS only. A blob over MAX_BLOB of a known code kind is a hit (fail
# closed). An unknown extension is not scanned. error: null, or a fixed text when git could not read the change
# (exit 0 either way: the workflow records not_run, never a stop).
import hashlib, json, os, re, subprocess, sys
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
MAX_BLOB = 1 << 20
MAX_FILES = 5000
EXT = {}
for k, exts in (
    ('python', '.py .pyw'),
    ('js', '.js .mjs .cjs .jsx .ts .tsx .mts .cts'),
    ('go', '.go'),
    ('rust', '.rs'),
    ('jvm', '.java .kt .kts .scala .groovy'),
    ('ruby', '.rb .rake'),
    ('php', '.php'),
    ('perl', '.pl .pm'),
    ('c', '.c .h .cc .cpp .cxx .hpp .hh'),
    ('csharp', '.cs'),
    ('swift', '.swift'),
    ('lua', '.lua'),
    ('elixir', '.ex .exs'),
    ('shell', '.sh .bash .zsh .ksh .dash .fish .bats .ps1 .mk'),
):
    for x in exts.split():
        EXT[x] = k
# an extension-less file with one of these names is a shell file (its recipes or lines run commands)
SHELL_NAMES = {'makefile', 'gnumakefile', 'justfile'}
LANGS = sorted(set(EXT.values()))
# the token rule: a hit is any match in the blob text (comments and strings count: fail closed)
RULES = {
    'python': r'\bsubprocess\b|\bos\.(system|popen|exec[a-z]*|spawn[a-z]*|posix_spawnp?|startfile)\b|\bpty\.spawn\b|\bcreate_subprocess_(exec|shell)\b|\bfrom\s+os\s+import\b[^\n]*\b(system|popen|exec[a-z]*|spawn[a-z]*|posix_spawnp?)\b|\bpexpect\b|\bplumbum\b',
    'js': r'\bchild_process\b|\bexeca\b|\bcross-spawn\b|\bshelljs\b|\bBun\.(spawn|spawnSync|\$)|\bDeno\.(Command|run)\b|\bzx\b',
    'go': r'"os/exec"|\bexec\.Command(Context)?\b|\bos\.StartProcess\b|\bsyscall\.(Exec|ForkExec|StartProcess)\b',
    'rust': r'\bstd::process\b|\bprocess::Command\b|\bCommand::new\b|\bduct::',
    'jvm': r'\bProcessBuilder\b|\bRuntime\s*\.\s*getRuntime\s*\(\s*\)\s*\.\s*exec\b|\bsys\.process\b|"[^"\n]*"\s*\.\s*execute\s*\(',
    'ruby': r'`|%x[\(\[\{<|!/]|\bsystem\s*[\(\s]|\bspawn\s*[\(\s]|\bexec\s*[\(\s]|\bOpen3\b|\bIO\s*\.\s*popen\b|\bPTY\s*\.\s*spawn\b|\bKernel\s*\.\s*(system|spawn|exec)\b',
    'php': r'`|\b(exec|shell_exec|system|passthru|proc_open|popen|pcntl_exec)\s*\(',
    'perl': r'`|\bqx\s*[\(\[\{<|!/]|\bsystem\s*[\(\s]|\bexec\s*[\(\s]|\bIPC::(Open[23]|Run)\b|\bopen\s*\(?[^;\n]*\|',
    'c': r'\b(system|popen|_popen|execv[a-z]*|execl[a-z]*|posix_spawnp?|CreateProcess[A-Za-z]*|ShellExecute[A-Za-z]*|fork|vfork)\s*\(',
    'csharp': r'\bProcess\s*\.\s*Start\b|\bProcessStartInfo\b',
    'swift': r'\bProcess\s*\(\s*\)|\bNSTask\b|\bposix_spawn\b',
    'lua': r'\bos\s*\.\s*execute\b|\bio\s*\.\s*popen\b',
    'elixir': r'\bSystem\s*\.\s*(cmd|shell)\b|\bPort\s*\.\s*open\b|:os\s*\.\s*cmd\b',
    # a shell file runs commands: every changed one is a hit
    'shell': r'(?s).',
}
RULES = {k: re.compile(v.encode()) for k, v in RULES.items()}
SHEBANG = (
    (re.compile(rb'^#![^\n]*\b(sh|bash|zsh|dash|ksh|mksh|ash|fish|pwsh)\b[ \t]*(\n|$)'), 'shell'),
    (re.compile(rb'^#![^\n]*\bpython[0-9.]*\b'), 'python'),
    (re.compile(rb'^#![^\n]*\b(node|nodejs|deno|bun|tsx|ts-node)\b'), 'js'),
    (re.compile(rb'^#![^\n]*\bruby\b'), 'ruby'),
    (re.compile(rb'^#![^\n]*\bperl\b'), 'perl'),
    (re.compile(rb'^#![^\n]*\bphp\b'), 'php'),
)
args = sys.argv[1:]
if len(args) != 4:
    sys.exit('usage: probe_scan.py <worktree> <base> <tree> <exclude json>')
wt, base, tree = args[0], args[1], args[2]
try:
    excl = json.loads(args[3])
except ValueError:
    excl = None
if not isinstance(excl, list) or not all(isinstance(x, str) for x in excl):
    sys.exit('exclude is not a JSON list of strings')
excl = set(excl)
for r in (base, tree):
    if not re.fullmatch(r'[0-9a-f]{7,64}', r):
        sys.exit('base and tree must be object ids')
if not os.path.isabs(wt) or not os.path.isdir(wt):
    sys.exit('bad worktree: ' + wt)
fleet_gitdir(wt)
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', *fleet_git_c(wt)]
out = {'hits': 0, 'scanned': 0, 'oversize': 0, 'langs': {}, 'error': None, 'args': args}
def kind(path, head):
    name = path.rsplit('/', 1)[-1]
    low = name.lower()
    dot = low.rfind('.')
    if dot > 0 and low[dot:] in EXT:
        return EXT[low[dot:]]
    if low in SHELL_NAMES:
        return 'shell'
    if dot <= 0 and head.startswith(b'#!'):
        for rx, k in SHEBANG:
            if rx.match(head):
                return k
    return None
try:
    r = subprocess.run(G + ['diff-tree', '--ignore-submodules=none', '-r', '-z', '--no-renames', '--raw', '--no-abbrev', base, tree], capture_output=True, stdin=subprocess.DEVNULL, timeout=120)
    if r.returncode != 0:
        raise OSError('git diff failed')
    parts = r.stdout.split(b'\0')
    todo = []
    for i in range(0, len(parts) - 1, 2):
        meta, path = parts[i], parts[i + 1].decode('utf-8', 'surrogateescape')
        f = meta.split()
        # :<old mode> <new mode> <old id> <new id> <status>; a deleted file, a symlink or a submodule is no code
        if len(f) < 5 or f[4][:1] == b'D' or not f[1].startswith(b'100') or path in excl:
            continue
        todo.append((path, f[3].decode()))
    if len(todo) > MAX_FILES:
        raise OSError('too many files')
    # one git cat-file --batch for every blob (no process per file); its output is read as it comes, an oversize blob
    # by its first 256 bytes only
    import threading
    p = subprocess.Popen(G + ['cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    def feed():
        try:
            p.stdin.write(''.join(oid + '\n' for _, oid in todo).encode())
        except OSError:
            pass
        finally:
            try:
                p.stdin.close()
            except OSError:
                pass
    t = threading.Thread(target=feed, daemon=True)
    t.start()
    try:
        for path, oid in todo:
            head = p.stdout.readline().split()
            if len(head) != 3 or head[0].decode() != oid or head[1] != b'blob':
                raise OSError('cat-file')
            size = int(head[2])
            if size <= MAX_BLOB:
                data = p.stdout.read(size)
                if len(data) != size:
                    raise OSError('cat-file')
            else:
                data = p.stdout.read(256)
                left = size - len(data)
                while left > 0:
                    chunk = p.stdout.read(min(left, 1 << 16))
                    if not chunk:
                        raise OSError('cat-file')
                    left -= len(chunk)
            p.stdout.read(1)
            k = kind(path, data[:256])
            if k is None:
                continue
            out['scanned'] += 1
            if size > MAX_BLOB:
                out['oversize'] += 1
                hit = True
            else:
                hit = RULES[k].search(data) is not None
            if hit:
                out['hits'] += 1
                out['langs'][k] = out['langs'].get(k, 0) + 1
    finally:
        p.kill()
        p.wait()
except (OSError, ValueError, subprocess.SubprocessError):
    out.update({'hits': 0, 'scanned': 0, 'oversize': 0, 'langs': {}, 'error': 'git could not read the changed files'})
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps({k: out[k] for k in ('hits', 'scanned', 'oversize', 'langs', 'error', 'args', 'program')}, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
sys.exit(0)
