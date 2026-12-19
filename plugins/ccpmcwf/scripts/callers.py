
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
# fleet 7.2.0 (L2178): an output over INLINE_CAP is not relayed inline. File mode writes it to a
# content-addressed file in the run scratch and prints a summary of counts and hashes; read mode
# prints 50-entry pages of that file. Every added line is a new def or one column-0 statement.
INLINE_CAP = 8192
SUMMARY_CAP = 4096
# 7.4.0 (#68): the summary of one symbol may reach 16384 bytes (doctest_md can list many docs)
SUMMARY_CAP_ONE = 16384
PAGE = 50
def list_sha(xs):
    return hashlib.sha256(json.dumps(sorted(xs), separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
def hit_paths(hits):
    return sorted(set(h.rsplit(':', 1)[0] for h in hits))
def code_hits(hits, auto):
    a = set(auto)
    return [h for h in hits if h not in a]
def digest_of(o):
    return hashlib.sha256(json.dumps(o, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
def read_mode(argv):
    def no(msg):
        sys.exit('FLEET_CALLERS_READ: ' + msg)
    if len(argv) != 4:
        no('read mode takes <file> <part> <symbols json> <page>')
    f, part, syms_s, page_s = argv
    m = re.fullmatch(r'callers-([0-9a-f]{64})\.json', os.path.basename(f))
    if not m:
        no('the file name is not callers-<64 lowercase hex>.json: ' + f)
    try:
        with open(f, 'rb') as fh:
            data = fh.read(1 << 24)
    except OSError as e:
        no('cannot read ' + f + ' (' + str(e) + ')')
    if hashlib.sha256(data).hexdigest() != m.group(1):
        no('the bytes of ' + f + ' do not hash to its name')
    try:
        obj = json.loads(data.decode('utf-8'))
    except ValueError:
        obj = None
    occ = obj.get('occurrences') if isinstance(obj, dict) else None
    adc = obj.get('auto_dont_care') if isinstance(obj, dict) else None
    if not isinstance(occ, dict) or not isinstance(adc, dict):
        no('the file is not a callers object')
    # 8.9.5 (yaadgaar #112): part paths lists the paths of the code hits (not auto); there is no part auto
    if part not in ('all', 'paths'):
        no('part is not all or paths: ' + part)
    try:
        syms = json.loads(syms_s)
    except ValueError:
        syms = None
    if not isinstance(syms, list) or not syms or not all(isinstance(s, str) for s in syms) or len(set(syms)) != len(syms):
        no('symbols are not a non-empty JSON list of distinct strings')
    for s in syms:
        if not isinstance(occ.get(s), list) or not isinstance(adc.get(s, []), list):
            no('symbol ' + s + ' is not in the file')
    if not re.fullmatch(r'[0-9]+', page_s):
        no('page is not an integer >= 0: ' + page_s)
    entries = []
    for s in sorted(syms):
        lst = sorted(occ[s]) if part == 'all' else hit_paths(code_hits(occ[s], adc.get(s, [])))
        entries.extend((s, e) for e in lst)
    count = max(1, -(-len(entries) // PAGE))
    k = int(page_s)
    if k >= count:
        no('page %d is not below the page count %d' % (k, count))
    hits = {}
    for s, e in entries[PAGE * k:PAGE * k + PAGE]:
        hits.setdefault(s, []).append(e)
    o = {'part': part, 'page': {'index': k, 'count': count}, 'hits': hits, 'args': list(argv), 'program': _PROG}
    o['digest'] = digest_of(o)
    print(json.dumps(o, sort_keys=True, ensure_ascii=False))
    sys.exit(0)
def file_args(argv):
    if len(argv) != 7:
        sys.exit('FLEET_CALLERS_FILE: file mode takes <worktree> <plan_path> <symbols json> <cap> <scratch_dir> <runtime docs json>')
    return list(argv[1:])
def file_mode(text, out, syms, args):
    import tempfile
    data = text.encode('utf-8')
    path = os.path.join(args[4], 'callers', 'callers-' + hashlib.sha256(data).hexdigest() + '.json')
    symbols = {}
    for s in syms:
        hits = out['occurrences'][s]
        # 8.9.5 (yaadgaar #112): the hashes of the code hits (every hit not auto) and of their paths
        code = code_hits(hits, out['auto_dont_care'][s])
        cpaths = hit_paths(code)
        symbols[s] = {'count': len(hits), 'sha256': list_sha(hits), 'auto_count': len(out['auto_dont_care'][s]), 'code_count': len(code), 'code_sha256': list_sha(code), 'code_path_count': len(cpaths), 'code_paths_sha256': list_sha(cpaths)}
    o = {'symbols': symbols, 'capped': out['capped'], 'doctest_md': out['doctest_md'], 'file': path, 'args': list(args), 'program': _PROG}
    o['digest'] = digest_of(o)
    t = json.dumps(o, sort_keys=True, ensure_ascii=False)
    n = len(t.encode('utf-8'))
    cap = SUMMARY_CAP_ONE if len(syms) == 1 else SUMMARY_CAP
    if n > cap:
        sys.exit('FLEET_CALLERS_RELAY_CAP: the callers summary is over the %d-byte summary cap (%d bytes; symbols: %s)' % (cap, n, ', '.join(syms)[:300]))
    tmp = None
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix='.callers-', suffix='.tmp')
        with os.fdopen(fd, 'wb') as fh:
            fh.write(data)
        os.replace(tmp, path)
    except OSError as e:
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)
        sys.exit('FLEET_CALLERS_FILE: cannot write the callers file %s (%s)' % (path, e))
    print(t)
    sys.exit(0)
if len(sys.argv) > 1 and sys.argv[1] == 'read': read_mode(sys.argv[2:])
FILE_MODE = len(sys.argv) > 1 and sys.argv[1] == 'file'
FILE_ARGS = file_args(sys.argv[1:]) if FILE_MODE else None
if FILE_MODE: sys.argv[1:] = FILE_ARGS[:4] + FILE_ARGS[5:]
# 8.9.14 (yaadgaar #119): the runtime-doc globs are the last argument (the engine's default plus the repo's list)
if len(sys.argv) != 6: sys.exit('FLEET_CALLERS_ARGS: takes <worktree> <plan_path> <symbols json> <cap> <runtime docs json>')
wt, plan_path, syms, cap = sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), int(sys.argv[4])
fleet_gitdir(wt)
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', *fleet_git_c(wt)]
occ = {}
capped = []
for s in syms:
    r = subprocess.run(G + ['grep', '-n', '-z', '-I', '-w', '-F', '--full-name', '--no-color', '-e', s, '--', '.', ':(exclude,literal)' + plan_path], capture_output=True)
    if r.returncode not in (0, 1):
        sys.exit(r.stderr.decode('utf-8', 'replace'))
    hits = set()
    # fleet 7.3.0 (#40, #58; Max ruling 2026-11-17): only call-shaped hits (the name, optional
    # spaces or tabs, then '(') count toward the cap; every hit is still listed and mapped
    calls = set()
    call_re = re.compile(rb'(?<![A-Za-z0-9_])' + re.escape(s.encode('utf-8')) + rb'[ \t]*\(')
    for rec in r.stdout.split(b'\n'):
        if not rec:
            continue
        parts = rec.split(b'\0', 2)
        if len(parts) != 3 or not parts[1].isdigit():
            sys.exit('unparseable git grep output: ' + repr(rec[:200]))
        h = parts[0].decode('utf-8', 'replace') + ':' + str(int(parts[1]))
        hits.add(h)
        if call_re.search(parts[2]):
            calls.add(h)
    if len(calls) > cap:
        capped.append(s)
        occ[s] = []
    else:
        occ[s] = sorted(hits)
# fleet 4.0.0 (1989, ADR-1185): hits in doc and lock files are auto
# dont_care, unless the doc is collected as a doctest: (a) a pytest config or
# conftest.py names --doctest-glob or doctest_optionflags (every doc stays
# mapped), (b) a tracked .rs file include_str!s a file of that basename.
DOC_RE = re.compile(r'.*\.(md|rst|adoc)', re.I)
NOTE_RE = re.compile(r'(CHANGELOG|LICENSE)([-_][A-Za-z0-9-]+)*(\.[0-9]+)*(\.(md|rst|adoc|txt))?', re.I)
LOCKS = ('Cargo.lock', 'uv.lock', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'Gemfile.lock', 'go.sum')
# 8.9.14 (yaadgaar #119): a path a runtime-doc glob matches is code (a .md file code loads). The globs split on /:
# ** is a whole segment (zero or more segments), * matches inside one segment, the rest is literal and case-sensitive.
# The engine's runtimeDocsProblem, rdSeg and rdMatch are the same rules.
RD_ENTRY_RE = re.compile(r'[A-Za-z0-9._+@*/-]{1,200}')
def base(p):
    return p.rsplit('/', 1)[-1]
def rd_problem(rd):
    if not isinstance(rd, list) or len(rd) > 64:
        return 'runtime_docs must be a list of at most 64 globs'
    for i, g in enumerate(rd):
        segs = g.split('/') if isinstance(g, str) and RD_ENTRY_RE.fullmatch(g) else ['']
        if any(x in ('', '.', '..') for x in segs):
            return 'runtime_docs entry %d must be a relative path of segments [A-Za-z0-9._+@-] and *, with no leading or trailing /' % i
        if any('**' in x and x != '**' for x in segs) or segs.count('**') > 4 or any(a == b == '**' for a, b in zip(segs, segs[1:])):
            return 'runtime_docs entry %d: ** is a whole segment, at most 4 of them and never two in a row' % i
    if len(set(rd)) != len(rd):
        return 'runtime_docs lists an entry twice'
    return None
def rd_seg(g, s):
    parts = g.split('*')
    if len(parts) == 1:
        return g == s
    end = len(s) - len(parts[-1])
    if end < len(parts[0]) or not s.startswith(parts[0]) or not s.endswith(parts[-1]):
        return False
    i = len(parts[0])
    for m in parts[1:-1]:
        j = s.find(m, i, end)
        if j < 0:
            return False
        i = j + len(m)
    return True
def rd_match(ps, xs):
    if not ps:
        return not xs
    if ps[0] == '**':
        return any(rd_match(ps[1:], xs[k:]) for k in range(len(xs) + 1))
    return bool(xs) and rd_seg(ps[0], xs[0]) and rd_match(ps[1:], xs[1:])
def runtime_doc(p, rd):
    return any(rd_match(g.split('/'), p.split('/')) for g in rd)
def doc_or_lock(p, rd):
    b = base(p)
    return not runtime_doc(p, rd) and (bool(DOC_RE.fullmatch(b) or NOTE_RE.fullmatch(b)) or b in LOCKS)
try:
    RD = json.loads(sys.argv[5])
except ValueError:
    RD = None
if rd_problem(RD): sys.exit('FLEET_CALLERS_RUNTIME_DOCS: ' + rd_problem(RD))
def grep(args):
    r = subprocess.run(G + ['grep', '-I', '--no-color'] + args, capture_output=True)
    if r.returncode not in (0, 1):
        sys.exit(r.stderr.decode('utf-8', 'replace'))
    return r.stdout.decode('utf-8', 'replace')
cfg = grep(['-l', '--full-name', '-F', '-e', '--doctest-glob', '-e', 'doctest_optionflags', '--', ':(top,literal)pyproject.toml', ':(top,literal)pytest.ini', ':(top,literal)setup.cfg', ':(top,literal)tox.ini', ':(top,glob)**/conftest.py'])
all_docs = bool(cfg.strip())
included = set()
for line in grep(['-h', '-o', '-E', '-e', 'include_str![[:space:]]*\\([[:space:]]*"[^"]*"', '--', ':(top,glob)**/*.rs']).splitlines():
    for m in re.findall(r'"([^"]*)"', line):
        included.add(base(m))
doctest = set()
auto = {}
for s in syms:
    auto[s] = []
    for h in occ[s]:
        p = h.rsplit(':', 1)[0]
        if DOC_RE.fullmatch(base(p)) and (all_docs or base(p) in included):
            doctest.add(p)
        elif doc_or_lock(p, RD):
            auto[s].append(h)
out = {'occurrences': occ, 'capped': sorted(capped), 'auto_dont_care': auto, 'doctest_md': sorted(doctest), 'args': sys.argv[1:6]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
text = json.dumps(out, sort_keys=True, ensure_ascii=False)
# fleet 7.2.0 (L2178): file mode always exits here; an inline output over INLINE_CAP takes the on-disk handoff
if FILE_MODE: file_mode(text, out, syms, FILE_ARGS)
if len(text.encode('utf-8')) > INLINE_CAP: sys.exit('FLEET_CALLERS_ON_DISK: the callers output is over the %d-byte inline cap (%d bytes; symbols: %s)' % (INLINE_CAP, len(text.encode('utf-8')), ', '.join(syms)[:300]))
# fleet 6.3.0 (review M1): a relay agent cannot copy an output this size; a fixed marker, and the workflow splits the batch
RELAY_CAP = 65536
if len(text.encode('utf-8')) > RELAY_CAP:
    sys.exit('FLEET_CALLERS_RELAY_CAP: the callers output is over the %d-byte relay cap (%d bytes; symbols: %s)' % (RELAY_CAP, len(text.encode('utf-8')), ', '.join(syms)[:300]))
print(text)
