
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
import hashlib, json, os, re, subprocess, sys
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
# fleet 4.0.0 (1981): the throwaway test database declaration, read at
# origin/<default branch> (never the worktree: a role cannot declare it)
wt, branch = sys.argv[1], sys.argv[2]
fleet_gitdir(wt)
out = {'decl': None, 'error': None, 'args': [wt, branch], 'ci_db': None, 'ci_tests': None}
def done():
    out['program'] = _PROG
    out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
# fleet 5.0.3 (2011): the one optional key; db_up.py and the workflow check the same
SYSTEM_SCHEMAS = ('mysql', 'sys', 'information_schema', 'performance_schema')
def prefix_problem(p):
    if not isinstance(p, str) or not re.fullmatch(r'[a-z][a-z0-9_]{0,30}_', p):
        return 'test_db_prefix must be a string matching ^[a-z][a-z0-9_]{0,30}_$'
    if p.startswith('fleet_'):
        return 'test_db_prefix must not start with fleet_ (the role databases)'
    like = re.compile(re.escape(p).replace('_', '.') + '.*')
    if any(s.startswith(p) or p.startswith(s) or like.fullmatch(s) for s in SYSTEM_SCHEMAS):
        return 'test_db_prefix must not match or start a system schema (' + ', '.join(SYSTEM_SCHEMAS) + ')'
    return None
# fleet 6.3.0 (ADR-1233): the optional grants list; "PROCESS" is the only value
def grants_problem(g):
    if not isinstance(g, list) or any(not isinstance(x, str) for x in g):
        return 'grants must be a list of strings'
    for x in g:
        if x != 'PROCESS':
            return 'grants may hold only "PROCESS" (ADR-1233), not ' + json.dumps(x)[:80]
    if len(g) > 1:
        return 'grants lists "PROCESS" twice'
    return None
def problem(d):
    if not isinstance(d, dict):
        return 'not a JSON object'
    if sorted(k for k in d if k not in ('test_db_prefix', 'grants')) != ['engine', 'env', 'major', 'version']:
        return 'keys must be exactly version, engine, major, env (and optionally test_db_prefix, grants)'
    if isinstance(d['version'], bool) or d['version'] != 1:
        return 'version must be 1'
    if d['engine'] != 'mariadb':
        return 'engine must be mariadb'
    if not isinstance(d['major'], str) or not re.fullmatch(r'[0-9]{1,3}\.[0-9]{1,3}', d['major']):
        return 'major must be a string like 11.4'
    if not isinstance(d['env'], str) or not re.fullmatch(r'[A-Z][A-Z0-9_]{0,40}_TEST_DSN', d['env']):
        return 'env must match ^[A-Z][A-Z0-9_]{0,40}_TEST_DSN$'
    if 'grants' in d and grants_problem(d['grants']):
        return grants_problem(d['grants'])
    if 'test_db_prefix' in d:
        return prefix_problem(d['test_db_prefix'])
    return None
if not re.fullmatch(r'[A-Za-z0-9._/-]{1,200}', branch) or '..' in branch or branch.startswith(('-', '/')):
    out['error'] = 'default branch name refused'
    done()
G = ['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt)]
base = 'refs/remotes/origin/' + branch
if subprocess.run(G + ['rev-parse', '--verify', '-q', base + '^{commit}'], capture_output=True).returncode != 0:
    out['error'] = 'origin/' + branch + ' not found'
    done()
# 8.9.16 (yaadgaar #139): only an empty listing of the root tree means "no file"; any git failure is an error
ls = subprocess.run(G + ['ls-tree', '-z', '--full-tree', base, '--', '.fleet-test-db.json'], capture_output=True)
if ls.returncode != 0:
    out['error'] = 'git cannot list the tree of origin/' + branch
    done()
# 8.10.23 (yaadgaar #196): the repo's CI files at the same commit: .github/workflows/*.yml|*.yaml and
# .gitlab-ci.yml, at most CI_MAX_FILES files of at most CI_MAX_BYTES bytes each
CI_DIR = '.github/workflows'
CI_MAX_FILES, CI_MAX_BYTES, CI_MAX_ROWS = 64, 1 << 18, 64
# 8.10.36 review: a git failure on the CI files is a 'fail' row (with the #196 error text), not an error here:
# with a declaration it is still the #196 error (below); with none, ci_tests lists it as skipped (unknown)
ci_read = []
def ls_tree(path):
    r = subprocess.run(G + ['ls-tree', '-z', '--full-tree', base, '--', path], capture_output=True)
    if r.returncode != 0:
        ci_read.append(('fail', path, 'git cannot list', 'git cannot list ' + path + ' at origin/' + branch))
        return []
    rows = []
    for e in r.stdout.split(b'\0'):
        if not e:
            continue
        m, name = e.split(b'\t', 1)
        rows.append((m.split(b' '), name.decode('utf-8', 'replace')))
    return rows
cands = []
for meta, name in ls_tree(CI_DIR + '/'):
    if re.search(r'\.ya?ml$', name):
        cands.append((meta, name))
for meta, name in ls_tree('.gitlab-ci.yml'):
    cands.append((meta, name))
# 8.10.36 (yaadgaar #199): the CI files are read once, before the declaration: ci_db (with a declaration) and
# ci_tests (always) scan the same texts. ci_read keeps the order: ('text', name, text), ('skip', name, why) or
# ('fail', name, why, error)
for meta, name in cands[:CI_MAX_FILES]:
    if len(meta) != 3 or meta[1] != b'blob' or meta[0] not in (b'100644', b'100755'):
        ci_read.append(('skip', name, 'not a file'))
        continue
    b = subprocess.run(G + ['cat-file', 'blob', meta[2].decode('ascii', 'replace')], capture_output=True)
    if b.returncode != 0:
        ci_read.append(('fail', name, 'git cannot read', 'git cannot read ' + name + ' at origin/' + branch))
        continue
    if len(b.stdout) > CI_MAX_BYTES:
        ci_read.append(('skip', name, 'larger than %d bytes' % CI_MAX_BYTES))
        continue
    try:
        ci_read.append(('text', name, b.stdout.decode('utf-8')))
    except UnicodeDecodeError:
        ci_read.append(('skip', name, 'not UTF-8'))
for meta, name in cands[CI_MAX_FILES:]:
    ci_read.append(('skip', name, 'more than %d CI files' % CI_MAX_FILES))
def skipped_rows():
    # at most CI_MAX_ROWS rows: the last one counts the rest
    rows = [{'file': r[1], 'why': r[2]} for r in ci_read if r[0] in ('skip', 'fail')]
    if len(rows) > CI_MAX_ROWS:
        n = len(rows) - (CI_MAX_ROWS - 1)
        rows = rows[:CI_MAX_ROWS - 1] + [{'file': '(%d more)' % n, 'why': 'not listed'}]
    return rows
# review of 3643727: a "#" inside a quoted string is not a comment ('db #1'); one left-to-right scan (linear)
COMMENT_SCAN = re.compile(r'"[^"]*"|\'[^\']*\'|(?:(?<=\s)|^)#')
def strip_comment(line):
    if '#' not in line:
        return line
    for m in COMMENT_SCAN.finditer(line):
        if m.group(0) == '#':
            return line[:m.start()]
    return line
USES = re.compile(r'^\s*(?:-\s+)?uses\s*:\s*["\']?([^"\'\s#]+)')
# 8.10.36 (yaadgaar #199): ci_tests, the test-step commands of the same CI files, with or without a declaration.
# A line scan (no YAML parser): GitHub run: values (inline, or a | or > block: the lines indented past the key)
# and GitLab script, before_script and after_script values (inline, or the list under the key). Each command is
# split into segments on && || ; | & and a segment is kept (spaces collapsed, at most 300 characters) when one of
# its words (quotes stripped) is a test word: pytest, jest, vitest, tox, nox, gotestsum, nextest, test or
# test:<name>, or when its command word (after env and NAME=value words) is a variable ($X, ${{ }}): the review of
# #194 makes the engine read such a segment as unknown, never as absent. 9.0.12 (yaadgaar #230): a segment that
# starts a command by path is kept too (the command word holds a "/", no < > ( ) and not a leading "-"; the
# segment is no continuation line, starts outside a quote and a parenthesis, and is outside a heredoc body and a
# case statement), so the engine reads it as unknown. The engine decides the runner; this
# program only reports. A reusable workflow, a local action (uses: ./ outside the workflows dir) and a GitLab
# include: are calls, never followed. At most CI_MAX_ROWS segments: more sets truncated.
RUN_KEY = re.compile(r'^(\s*)(?:-\s+)?run\s*:(?:\s+(\S.*))?$')
SCRIPT_KEY = re.compile(r'^(\s*)(?:-\s+)?(?:script|before_script|after_script)\s*:(?:\s+(\S.*))?$')
BLOCK_HEAD = re.compile(r'[|>][-+0-9]{0,2}')
SEG = re.compile(r'&&|\|\||[;|&]')
TEST_WORD = re.compile(r'pytest|jest|vitest|tox|nox|gotestsum|nextest|test(?::[A-Za-z0-9_.-]+)?')
ENV_WORD = re.compile(r'env|[A-Za-z_][A-Za-z0-9_]*=.*')
def test_like(words, path_ok=False):
    if any(TEST_WORD.fullmatch(w.strip('"\'')) for w in words):
        return True
    i = 0
    while i < len(words) and ENV_WORD.fullmatch(words[i]):
        i += 1
    if i >= len(words):
        return False
    if words[i].startswith('$'):
        return True
    c = words[i].strip('"\'')
    return path_ok and '/' in c and not set('<>()') & set(c) and not c.startswith('-')
def unquote(v):
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
        v = v[1:-1]
    return v
tests = {'files': [], 'runs': [], 'calls': [], 'skipped': skipped_rows(), 'truncated': False}
def test_cmd_line(name, cmd, st=None, cont=False):
    # st: the shell state carried across the lines of a block: q (open quote), par (open parentheses), doc (heredoc
    # word whose body is next), case (open case statements). cont: this line continues the line above.
    if st is None:
        st = {}
    if 'q' not in st:
        st.update(q=None, par=0, doc=None, case=0)
    body = st['doc'] is not None
    if body and cmd.strip() == st['doc']:
        st['doc'] = None
    def scan(t):
        i = 0
        while i < len(t):
            ch = t[i]
            if st['q'] == "'":
                if ch == "'":
                    st['q'] = None
            elif ch == '\\':
                i += 1
            elif st['q'] == '"':
                if ch == '"':
                    st['q'] = None
            elif ch in '\'"':
                st['q'] = ch
            elif ch == '(':
                st['par'] += 1
            elif ch == ')':
                st['par'] = max(0, st['par'] - 1)
            elif t.startswith('<<<', i):
                i += 2
            elif t.startswith('<<', i):
                h = re.match(r"<<-?(?:'([A-Za-z_]\w*)'|\"([A-Za-z_]\w*)\"|([A-Za-z_]\w*))", t[i:])
                if h:
                    st['doc'] = h.group(1) or h.group(2) or h.group(3)
                    i += h.end() - 1
            i += 1
    cuts = [m.span() for m in SEG.finditer(cmd)]
    start = scanned = 0
    for k in range(len(cuts) + 1):
        end, nxt = cuts[k] if k < len(cuts) else (len(cmd), len(cmd))
        words = cmd[start:end].split()
        path_ok = False
        if not body:
            scan(cmd[scanned:start])
            scanned = start
            path_ok = st['q'] is None and st['par'] == 0 and st['case'] == 0 and (k > 0 or not cont)
            if st['q'] is None:
                cw = next((w for w in words if not ENV_WORD.fullmatch(w)), '')
                st['case'] += cw == 'case'
                st['case'] = max(0, st['case'] - (cw == 'esac'))
        start = nxt
        if not test_like(words, path_ok):
            continue
        if len(tests['runs']) >= CI_MAX_ROWS:
            tests['truncated'] = True
            return
        tests['runs'].append({'file': name, 'cmd': ' '.join(words)[:300]})
    if not body:
        scan(cmd[scanned:])
def test_call(name, uses):
    if len(tests['calls']) < CI_MAX_ROWS:
        tests['calls'].append({'file': name, 'uses': uses[:300]})
for row in ci_read:
    if row[0] != 'text':
        continue
    name, text = row[1], row[2]
    tests['files'].append(name)
    # block: [indent of the key, gitlab list, shell state, folds, last non-empty line] while inside a run: block or
    # a script list; the shell state and the last line restart at each GitLab item
    block = None
    for line in text.split('\n'):
        line = strip_comment(line).rstrip()
        if block is not None:
            ind = len(line) - len(line.lstrip())
            if not line or ind > block[0] or (block[1] and ind == block[0] and line.lstrip().startswith('- ')):
                v = line.strip()
                if not v:
                    block[4] = None
                    continue
                item = block[1] and v.startswith('- ')
                if item:
                    v = v[2:]
                    block[2:] = [{}, not BLOCK_HEAD.fullmatch(v) or v.startswith('>'), None]
                    if BLOCK_HEAD.fullmatch(v):
                        continue
                test_cmd_line(name, unquote(v), block[2], not item and block[4] is not None and (block[4].endswith('\\') or block[3]))
                block[4] = v
                continue
            block = None
        u = USES.match(line)
        if u:
            v = u.group(1)
            if ('/.github/workflows/' in v and not v.startswith('./')) or (v.startswith('./') and not v.startswith('./.github/workflows/')):
                test_call(name, v)
        if re.match(r'^include\s*:', line):
            test_call(name, 'include')
        m = RUN_KEY.match(line) or SCRIPT_KEY.match(line)
        if not m:
            continue
        gl = m.re is SCRIPT_KEY
        v = m.group(2)
        if v is None or BLOCK_HEAD.fullmatch(v):
            block = [len(m.group(1)), gl, {}, v is None or v.startswith('>'), None]
        else:
            v = unquote(v)
            if gl and v.startswith('[') and v.endswith(']'):
                for x in v[1:-1].split(','):
                    test_cmd_line(name, unquote(x))
            else:
                test_cmd_line(name, v)
out['ci_tests'] = tests
if not ls.stdout:
    done()
meta = ls.stdout.split(b'\t', 1)[0].split(b' ')
if len(meta) != 3 or meta[1] != b'blob' or meta[0] not in (b'100644', b'100755'):
    out['error'] = '.fleet-test-db.json is not a file'
    done()
b = subprocess.run(G + ['cat-file', 'blob', meta[2].decode('ascii', 'replace')], capture_output=True)
if b.returncode != 0:
    out['error'] = 'git cannot read .fleet-test-db.json at origin/' + branch
    done()
raw = b.stdout
if len(raw) > 4096:
    out['error'] = '.fleet-test-db.json is larger than 4096 bytes'
    done()
try:
    d = json.loads(raw.decode('utf-8'))
except ValueError:
    out['error'] = '.fleet-test-db.json is not JSON'
    done()
p = problem(d)
if p:
    out['error'] = p
    done()
out['decl'] = d
# 8.10.36 review: with a declaration, a CI file git could not list or read is the #196 error, as before
for row in ci_read:
    if row[0] == 'fail':
        out['decl'] = None
        out['error'] = row[3]
        done()
# 8.10.23 (yaadgaar #196, option d): the MariaDB/MySQL service images of the repo's CI files at the same
# commit. A line scan (no YAML parser): image:, name:, container: values and GitLab list items whose image
# name is mariadb or mysql. The engine compares each parseable major with the declared one; this program
# only reports. A reusable workflow (uses:) or a GitLab include: is recorded, never followed.
ci = {'files': [], 'images': [], 'calls': [], 'skipped': skipped_rows(), 'unparsed': []}
# review of #179: every pattern runs on an rstripped line and ends in (\S.*)$, so a long line is linear
KEYED = re.compile(r'^\s*(?:-\s+)?(?:image|name|container)\s*:\s*(\S.*)$')
LISTED = re.compile(r'^\s*-\s+(\S.*)$')
# review of 3643727: image references are found by RUN, not by a free regex: a run is a maximal stretch of image-ref
# characters, so the line splits once (linear), and only the run's last "/" segment can name the image. A run is
# a reference when that segment is mariadb or mysql followed by ":" or "@" (a bare "mariadb:" key before a space or
# the line end is not). The prefix check runs once per run on a regex with no ambiguity (":" and "/" end a part).
RUN = re.compile(r'[\w.:/@+-]+')
PREFIX = re.compile(r'(?:[\w.-]+(?::[0-9]{1,5})?/)*')
TAIL = re.compile(r'[^\s"\',]{0,100}')
TAG_MAJOR = re.compile(r'([0-9]{1,3})\.([0-9]{1,3})(?![0-9])')
MENTION = re.compile(r'mariadb|mysql', re.I)
# review of 3643727: a compose file is never read, so a compose invocation makes the file unparsed
COMPOSE = re.compile(r'(?:^|[\s;&|(`"\'])(?:docker[ \t]+compose|docker-compose|podman-compose)\b|(?:^|\s)(?:-f|--file)[ \t=]+[^\s;&|]*\.ya?ml\b')
# review of 28d745d (Max, fail-safe): an image the CI builds itself is never read either
BUILD = re.compile(r'(?:^|[\s;&|(`"\'])(?:docker[ \t]+(?:buildx[ \t]+)?build|docker[ \t]+buildx|podman[ \t]+build|buildah)\b|^\s*-?\s*build\s*:')
# a bare service key (mariadb: / - mysql:) names no image
BARE_KEY = re.compile(r'^\s*-?\s*(?:mariadb|mysql)\s*:\s*$', re.I)
MAJOR = re.compile(r'([0-9]{1,3})\.([0-9]{1,3})(?:[.+_-].*)?')
def run_refs(line):
    # every mariadb/mysql reference on the line: {image, engine, major (None: not readable)}
    refs = []
    for m in RUN.finditer(line):
        r = m.group(0)
        if 'mariadb' not in r and 'mysql' not in r:
            continue
        cut = r.rfind('/') + 1
        seg = r[cut:]
        eng = 'mariadb' if seg.startswith('mariadb') else 'mysql' if seg.startswith('mysql') else None
        if eng is None:
            continue
        rest = seg[len(eng):]
        if rest[:1] not in (':', '@'):
            continue
        nxt = line[m.end():m.end() + 1]
        if rest == ':' and (nxt == '' or nxt.isspace()):
            continue
        major = None
        if rest[:1] == ':' and PREFIX.fullmatch(r, 0, cut) and nxt not in ('$', '{'):
            t = TAG_MAJOR.match(rest, 1)
            if t:
                major = t.group(1) + '.' + t.group(2)
        tail = TAIL.match(line, m.end()).group(0) if nxt in ('$', '{') else ''
        refs.append({'image': (r + tail)[:300], 'engine': eng, 'major': major})
    return refs
def db_image(v):
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
        v = v[1:-1].strip()
    if not v or len(v) > 300:
        return None
    if '$' in v:
        low = v.lower()
        eng = 'mariadb' if 'mariadb' in low else 'mysql' if 'mysql' in low else None
        if eng is None or not re.search(r'(^|/)(mariadb|mysql)([:@]|$)', low):
            return None
        return {'image': v, 'engine': eng, 'major': None}
    if re.search(r'\s', v):
        return None
    ref = v.split('@', 1)[0]
    last = ref.rsplit('/', 1)[-1]
    nm, tag = (last.split(':', 1) + [None])[:2] if ':' in last else (last, None)
    if nm not in ('mariadb', 'mysql'):
        return None
    m = MAJOR.fullmatch(tag) if tag else None
    return {'image': v, 'engine': nm, 'major': (m.group(1) + '.' + m.group(2)) if m else None}
for row in ci_read:
    if row[0] != 'text':
        continue
    name, text = row[1], row[2]
    ci['files'].append(name)
    unparsed = False
    for line in text.split('\n'):
        line = strip_comment(line).rstrip()
        u = USES.match(line)
        if u and '/.github/workflows/' in u.group(1) and not u.group(1).startswith('./') and len(ci['calls']) < CI_MAX_ROWS:
            ci['calls'].append({'file': name, 'uses': u.group(1)[:300]})
        if re.match(r'^include\s*:', line) and len(ci['calls']) < CI_MAX_ROWS:
            ci['calls'].append({'file': name, 'uses': 'include'})
        if COMPOSE.search(line) or BUILD.search(line):
            unparsed = True
        # review of 28d745d (Max, fail-safe): an image/container/name value with $ may name any engine and major
        ka = KEYED.match(line)
        var = {'image': ka.group(1)[:300], 'engine': 'unknown', 'major': None} if ka and '$' in ka.group(1) else None
        if not MENTION.search(line):
            if var:
                if len(ci['images']) < CI_MAX_ROWS:
                    ci['images'].append(dict({'file': name}, **var))
                else:
                    unparsed = True
            continue
        k = KEYED.match(line) or LISTED.match(line)
        im = db_image(k.group(1)) if k else None
        found = [im] if im else []
        for x in run_refs(line):
            if not any(y['engine'] == x['engine'] and y['major'] == x['major'] for y in found):
                found.append(x)
        if var and not any(y['major'] is None for y in found):
            found.append(var)
        # review of 28d745d: unparsed per line: a line that names mariadb or mysql with no reference (not a bare key)
        if not found and not BARE_KEY.match(line):
            unparsed = True
        for x in found:
            if len(ci['images']) < CI_MAX_ROWS:
                ci['images'].append(dict({'file': name}, **x))
            else:
                # a reference past the row cap is not listed: the file cannot be a clean match
                unparsed = True
    if unparsed and len(ci['unparsed']) < CI_MAX_ROWS:
        ci['unparsed'].append(name)
out['ci_db'] = ci
done()
