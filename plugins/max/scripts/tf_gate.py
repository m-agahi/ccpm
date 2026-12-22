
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
import hashlib, json, os, re, subprocess, sys
def lift():
    # 7.4.0 (#34, L2141): a git network call and its credential helper are not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
wt, default, sha, url = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
fleet_gitdir(wt)
os.chdir('/')
import atexit, shutil, tempfile
URL_OK = re.compile(r'^(https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._~/-]+|git@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+)$')
if not URL_OK.match(url):
    sys.exit('the sealed origin URL is not an https or git@host: URL')
# network git and every read run outside the repo's own config: a role can
# edit .git/config (sshCommand, uploadpack, insteadOf, helpers), so the URL is
# the one sealed at plan time and the command line overrides the rest; the
# user's global config and environment stay trusted (ADR-1152)
os.environ['GIT_TERMINAL_PROMPT'] = '0'
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
HARD = ['git', '-c', 'core.fsmonitor=', '-c', 'core.hooksPath=/dev/null', '-c', 'core.sshCommand=ssh -o BatchMode=yes', '-c', 'core.askPass=',
        '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', '-c', 'fetch.recurseSubmodules=false',
        '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'core.quotePath=false', '-c', 'remote.origin.uploadpack=git-upload-pack']
TF = 'terra' + 'form'
TO = 'to' + 'fu'
LOCK = '.' + TF + '.lock.hcl'
GRUNT = 'terra' + 'grunt.hcl'
ORCH = re.compile(r'(^|/)' + 'dig' + r'ger\.ya?ml$', re.I)
CLI = re.compile(r'(^|/)(\.' + TF + r'rc|[^/]*\.tfrc)$', re.I)
PLUGIN_DIR = re.compile(r'(^|/)(\.' + TF + r'|\.?' + TF + r'\.d)(/|$)', re.I)
HCL_EXT = ('.tf', '.' + TO)
JSON_EXT = ('.tf.json', '.' + TO + '.json')
VARS_EXT = ('.tfvars', '.tfvars.json', '.' + TO + 'vars', '.' + TO + 'vars.json')
CI = re.compile(r'^(\.github/|\.gitea/|\.forgejo/|\.circleci/|\.gitlab/|\.gitlab-ci\.yml$|\.buildkite/|\.woodpecker|Jenkinsfile$|azure-pipelines\.ya?ml$|bitbucket-pipelines\.ya?ml$)', re.I)
FILE_CAP = 1 << 20
BUDGET = 64 << 20
# reads run in a fresh bare repo that borrows the repo's objects (alternates):
# its config is empty, and a fetched commit never lands in the repo itself
cd = subprocess.run(HARD + [*fleet_git_c(wt), 'rev-parse', '--path-format=absolute', '--git-common-dir'], capture_output=True)
if cd.returncode != 0:
    sys.exit(cd.stderr.decode('utf-8', 'replace'))
objects = os.path.join(cd.stdout.decode('utf-8', 'replace').strip(), 'objects')
scratch = tempfile.mkdtemp(prefix='fleet-tfgate-')
atexit.register(shutil.rmtree, scratch, True)
if subprocess.run(HARD + ['init', '-q', '--bare', scratch], capture_output=True).returncode != 0:
    sys.exit('cannot make the scratch repo')
open(os.path.join(scratch, 'objects', 'info', 'alternates'), 'w').write(objects + '\n')
G = HARD + ['--git-dir=' + scratch]
def run(*a):
    r = subprocess.run(G + list(a), capture_output=True)
    if r.returncode != 0:
        sys.exit(r.stderr.decode('utf-8', 'replace'))
    return r.stdout
# any .hcl (the lock file and the grunt configs included), backend and version
# files, the orchestrator config and spacelift's dir; names compared lower-cased
MORE_EXT = ('.hcl', '.hcl.json', '.tfbackend')
NAMES = ('.' + TF + '-version', '.open' + TO + '-version', '.' + TO + '-version', 'atlan' + 'tis.yaml', 'atlan' + 'tis.yml', LOCK, GRUNT)
ORCH_NAMES = ('atlan' + 'tis.yaml', 'atlan' + 'tis.yml')
VERSION_NAMES = ('.' + TF + '-version', '.open' + TO + '-version', '.' + TO + '-version')
def iac(p):
    segs = p.lower().split('/')
    b = segs[-1]
    return (b.endswith(HCL_EXT + JSON_EXT + VARS_EXT + MORE_EXT) or b in NAMES or '.spacelift' in segs[:-1]
            or bool(ORCH.search(p)) or bool(CLI.search(p)) or bool(PLUGIN_DIR.search(p)))
def code_file(p):
    return p.endswith(HCL_EXT + JSON_EXT)
spent = [0]
def blob(rev, p):
    # bounded: a blob over FILE_CAP, or past the budget, cannot be checked
    s = subprocess.run(G + ['cat-file', '-s', rev + ':' + p], capture_output=True)
    if s.returncode != 0:
        return None
    n = int(s.stdout.strip() or 0)
    spent[0] += n
    if n > FILE_CAP or spent[0] > BUDGET:
        return False
    return run('cat-file', 'blob', rev + ':' + p).decode('utf-8', 'replace')
# the base comes from origin itself (git ls-remote), never from the local
# refs/remotes/origin/<default>, which any role's shell can move; a commit the
# repo lacks is fetched by its sha. Either failing refuses (fail closed).
if not re.match(r'^[A-Za-z0-9._/-]+$', default) or default.startswith('-'):
    sys.exit('bad default branch name')
lr = subprocess.run(G + ['ls-remote', '--exit-code', '--upload-pack=git-upload-pack', url, 'refs/heads/' + default], capture_output=True, preexec_fn=lift)
if lr.returncode != 0:
    sys.exit('cannot read origin/' + default + ': ' + lr.stderr.decode('utf-8', 'replace'))
rows = [l.split('\t') for l in lr.stdout.decode('utf-8', 'replace').splitlines() if l.strip()]
if len(rows) != 1 or len(rows[0]) != 2 or rows[0][1] != 'refs/heads/' + default or not re.match(r'^[0-9a-f]{40}$', rows[0][0]):
    sys.exit('unexpected ls-remote output for origin/' + default)
remote = rows[0][0]
have = lambda: subprocess.run(G + ['cat-file', '-e', remote + '^{commit}'], capture_output=True).returncode == 0
if not have():
    # a full fetch of that one sha into the scratch repo (the repo's own
    # commits count as haves): --depth would leave a shallow history there
    fr = subprocess.run(G + ['fetch', '--no-tags', '--no-write-fetch-head', '--upload-pack=git-upload-pack', url, remote], capture_output=True, preexec_fn=lift)
    if fr.returncode != 0 or not have():
        sys.exit('cannot fetch origin/' + default + ' at ' + remote + ': ' + fr.stderr.decode('utf-8', 'replace'))
base = run('merge-base', remote, sha).decode().strip()
rng = base + '..' + sha
# 7.4.0 (X1): the user's diff.ignoreSubmodules cannot hide a gitlink bump from the gate
paths = [x.decode('utf-8', 'replace') for x in run('diff', '--ignore-submodules=none', '--name-only', '-z', '--no-renames', rng, '--').split(b'\0') if x]
iac_files = sorted(p for p in paths if iac(p))
touched = bool(iac_files)
# problems stop the run at iac; hints only inform Max at iac-push and never
# decide anything (ADR-1175: every IaC diff stops before the push)
problems, hints = [], []
# symlinks: a link at an IaC path, or one whose target lies in a provider
# plugin dir, is refused (modes from git diff --raw)
raw = run('diff', '--ignore-submodules=none', '--raw', '-z', '--no-renames', rng, '--').split(b'\0')
i = 0
while i + 1 < len(raw):
    meta, p = raw[i].decode('utf-8', 'replace'), raw[i + 1].decode('utf-8', 'replace')
    i += 2
    f = meta.lstrip(':').split()
    if len(f) < 5 or f[1] != '120000':
        continue
    t = blob(sha, p)
    t = t if isinstance(t, str) else ''
    target = os.path.normpath(os.path.join(os.path.dirname(p), t)) if t and not t.startswith('/') else t
    if iac(p) or not t or PLUGIN_DIR.search(t) or PLUGIN_DIR.search(target):
        problems.append('symlink ' + p + ' at an IaC path or into a provider plugin directory')
# HCL: quotes around labels are optional; a bare provisioner line opens a block
EXTRA = re.compile(r'data\s+"?external"?|\bprovisioner\b|local-exec|remote-exec|dev_overrides|provider_installation')
PROVIDER = re.compile(r'required_providers|^\s*"?(source|version)"?\s*[=:]')
BANNED = re.compile(r'hashicorp/(external|local|null)\b|\b(resource|data)\s+"?(local|null)_|\bprovider\s+"?(external|local|null)"?(\s|\{|$)')
def json_findings(doc):
    out = []
    def walk(o, path):
        if isinstance(o, dict):
            for k, v in o.items():
                if k == 'provisioner':
                    out.append('provisioner')
                if k in ('local-exec', 'remote-exec'):
                    out.append(k)
                walk(v, path + [k])
        elif isinstance(o, list):
            for v in o:
                walk(v, path)
    walk(doc, [])
    if isinstance(doc, dict):
        for kind in ('resource', 'data'):
            blk = doc.get(kind)
            if isinstance(blk, dict):
                if kind == 'data' and 'external' in blk:
                    out.append('data external')
                for t in blk:
                    if str(t).startswith(('local_', 'null_')):
                        out.append(kind + ' ' + str(t))
        pv = doc.get('provider')
        names = list(pv.keys()) if isinstance(pv, dict) else [k for x in pv for k in x] if isinstance(pv, list) and all(isinstance(x, dict) for x in pv) else []
        for n in names:
            if n in ('external', 'local', 'null'):
                out.append('provider ' + n)
    return out
def required_providers(doc):
    t = doc.get(TF) if isinstance(doc, dict) else None
    blocks = t if isinstance(t, list) else [t]
    return json.dumps([b.get('required_providers') for b in blocks if isinstance(b, dict)], sort_keys=True)
# code that existing IaC runs at plan time: the "exec stacks" at the base
EXEC_HINT = re.compile(r'data\s+"?external"?|\bprovisioner\b|local-exec|remote-exec|hashicorp/(local|null)\b|\b(resource|data)\s+"?(local|null)_|\bprovider\s+"?(local|null|external)"?')
REF = re.compile(r'(?:program\s*=\s*\[([^\]]*)\]|command\s*=\s*"([^"]*)"|(?:file|templatefile|filebase64|filemd5|filesha256)\(\s*"([^"]*)")', re.S)
STR = re.compile(r'"([^"]*)"')
exec_dirs, exec_refs = set(), set()
if touched or paths:
    tree = [x.decode('utf-8', 'replace') for x in run('ls-tree', '-r', '-z', '--name-only', base).split(b'\0') if x]
    tracked_base = set(tree)
    for p in tree:
        if not code_file(p):
            continue
        t = blob(base, p)
        if t is False:
            problems.append('IaC file ' + p + ' at the base is too large to check')
            continue
        if not t or not EXEC_HINT.search(t):
            continue
        d = os.path.dirname(p)
        exec_dirs.add(d)
        for m in REF.finditer(t):
            for chunk in m.groups():
                if not chunk:
                    continue
                for s in (STR.findall(chunk) if '"' in chunk else [chunk]):
                    for tok in s.split():
                        tok = re.sub(r'\$\{path\.(module|root|cwd)\}/?', '', tok)
                        for cand in (os.path.normpath(os.path.join(d, tok)), os.path.normpath(tok)):
                            if cand in tracked_base:
                                exec_refs.add(cand)
    for p in paths:
        if iac(p):
            continue
        inside = any(d == '' or p.startswith(d + '/') for d in exec_dirs)
        if inside or p in exec_refs:
            problems.append('changes code that existing IaC runs at plan time: ' + p)
if touched:
    for p in paths:
        if CI.match(p):
            hints.append('CI or workflow file ' + p + ' in the same diff')
    for p in paths:
        b = p.rsplit('/', 1)[-1]
        if not iac(p):
            continue
        if PLUGIN_DIR.search(p):
            problems.append('provider plugin directory change in ' + p)
            continue
        if ORCH.search(p):
            hints.append('orchestrator config change in ' + p)
            continue
        if CLI.search(p):
            hints.append('CLI config change in ' + p)
            continue
        # non-HCL IaC files (3.1.1): their own hint, never the HCL text scan
        if b.lower() in ORCH_NAMES or '.spacelift' in p.lower().split('/')[:-1]:
            hints.append('orchestrator config change in ' + p)
            continue
        if b.lower() in VERSION_NAMES:
            hints.append('IaC tool version file change in ' + p)
            continue
        if b == LOCK:
            hints.append('provider lock file change in ' + p)
            continue
        if p.endswith(JSON_EXT):
            new, old = blob(sha, p), blob(base, p)
            if new is False or old is False:
                hints.append(p + ' is too large to check')
                continue
            try:
                nd = json.loads(new) if new is not None else {}
                od = json.loads(old) if old is not None else {}
            except ValueError:
                hints.append(p + ' does not parse as JSON')
                continue
            for f in sorted(set(json_findings(nd)) | set(json_findings(od))):
                if json_findings(nd).count(f) != json_findings(od).count(f) or f in json_findings(nd):
                    hints.append(f + ' in ' + p)
            if required_providers(nd) != required_providers(od):
                hints.append('provider source or version change in ' + p)
            continue
        diff = run('diff', '--ignore-submodules=none', '-U0', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', rng, '--', p)
        if len(diff) > (8 << 20):
            hints.append('diff of ' + p + ' is too large to check')
            continue
        # a line counts only when it changed beyond whitespace: fmt (alignment,
        # indentation) never stops the push
        norm = lambda t: ' '.join(t.split())
        added, removed = [], []
        for line in diff.decode('utf-8', 'replace').split('\n'):
            if line.startswith(('+++', '---')) or not line.startswith(('+', '-')):
                continue
            (added if line.startswith('+') else removed).append(line[1:])
        na, nr = set(norm(x) for x in added), set(norm(x) for x in removed)
        real_added = [x for x in added if norm(x) not in nr]
        real_removed = [x for x in removed if norm(x) not in na]
        for body in real_added:
            if EXTRA.search(body):
                hints.append('added ' + EXTRA.search(body).group(0) + ' in ' + p)
        for body in real_added + real_removed:
            if PROVIDER.search(body):
                hints.append('provider source or version change in ' + p)
            if BANNED.search(body):
                hints.append('external, local or null provider or local_/null_ resource change in ' + p)
problems, hints = sorted(set(problems)), sorted(set(hints))
out = {'touched': touched, 'iac_files': paged('iac_files', iac_files), 'problems': problems, 'hints': hints, 'args': [wt, default, sha, url]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
