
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
# max 9.0.16 (yaadgaar #256): the suite record of a code round. Args: <worktree> <tree> <test_cmd> <env json>.
# The workflow runs it in the gates step, after the coder and before the code judge, on the judged tree; the code
# judge reads its digest-checked record instead of running the full suite itself. Only a green record of the exact
# judged tree is used; any other record, or none, and the judge runs the suite as before (the workflow checks the
# record, never an agent). A throwaway detached worktree <dirname(worktree)>/scratch/copy-* at the worktree's HEAD
# with <tree> read in (read-tree -u --reset; the main worktree is never touched); its write-tree must be <tree>.
# <test_cmd> runs ONCE there (shlex argv, no shell, <paths> dropped), with the env added, the caps lifted, in its own
# process group, which dies at the deadline (540 s, under the gates step's 600 s Bash call; FLEET_SUITE_RUN_DEADLINE
# may only lower it). NOT sandboxed: it replaces the code judge's own suite run, which runs unsandboxed in the
# worktree (ccpm's suite is red in the sandbox.py sandbox and green on the host, measured 2026-12-25); the gate runs
# stay sandboxed (ADR-1319). No refused name (REFUSED) runs: refused in argv, and the child PATH resolves each such
# name as the agent PATH does, with a guard dir first (as scratch_copy.py run).
# Prints {status: ran|not_run, reason, tree, exit_code (null at the deadline), timed_out, passed, failed, errors
# (counts read from the runner's own summary, see counts(); null when absent, repeated or mixed with another runner's),
# log (the run's last 64 KiB, a file in the scratch dir outside the copy; null before the run), args}. A git or argument error: non-zero exit.
import hashlib, json, os, re, shlex, shutil, signal, subprocess, sys, tempfile
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false']
REFUSED = {'terraform', 'tofu', 'tfp', 'terragrunt', 'digger', 'atlantis'}
HEX = re.compile(r'^(?:[0-9a-f]{40}|[0-9a-f]{64})$')
os.environ['GIT_TERMINAL_PROMPT'] = '0'
LOG = [None]
def emit(status, reason, exit_code=None, timed_out=False, counts=(None, None, None)):
    out = {'status': status, 'reason': reason, 'tree': sys.argv[2] if len(sys.argv) > 2 else None, 'exit_code': exit_code, 'timed_out': timed_out,
           'passed': counts[0], 'failed': counts[1], 'errors': counts[2], 'log': LOG[0], 'args': sys.argv[1:], 'program': _PROG}
    out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
def git(cwd, *a):
    r = subprocess.run(G + fleet_git_c(cwd) + list(a), capture_output=True, stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        sys.exit('git ' + ' '.join(a[:2]) + ' failed: ' + r.stderr.decode('utf-8', 'replace')[-1000:])
    return r.stdout.decode('utf-8', 'replace').strip()
# second security review of 9.0.16: the counts come from free text the code under test can also write (as the
# judge's own run can be fooled the same way). Hardened: the parser is the test command's own runner's (runner());
# the counts are null unless that runner's summary appears exactly once (cargo: its per-binary lines, summed) and no
# other runner's summary format appears in the output. Null counts are no record (suiteRecord in the workflow).
NODE_RE = re.compile(r'^(ℹ|#) (pass|fail) (\d+)\s*$', re.M)
PY_RE = re.compile(r'^=+ (.* )?in [0-9.]+s( \([0-9:.]+\))? =+\s*$', re.M)
CARGO_RE = re.compile(r'^test result: \w+\. (\d+) passed; (\d+) failed;', re.M)
def runner(argv):
    # node, pytest, cargo or None, from the test command's argv (a leading env and NAME=VALUE words skipped)
    a = list(argv)
    if a and os.path.basename(a[0]) == 'env':
        a = a[1:]
    while a and re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', a[0]):
        a = a[1:]
    b = [os.path.basename(x) for x in a]
    if b[:2] == ['cargo', 'test']:
        return 'cargo'
    if 'pytest' in b:
        return 'pytest'
    if (b[:1] in (['node'], ['nodejs']) and '--test' in b) or (b[:1] in (['npm'], ['pnpm'], ['yarn']) and 'test' in b[1:2]):
        return 'node'
    return None
def counts(text, kind):
    # (passed, failed, errors); (None, None, None) unless the runner's own summary is the only one
    none = (None, None, None)
    found = {'node': NODE_RE.findall(text), 'pytest': PY_RE.findall(text), 'cargo': CARGO_RE.findall(text)}
    if kind is None or any(v for k, v in found.items() if k != kind):
        return none
    if kind == 'node':
        rows = found['node']
        p = [r for r in rows if r[1] == 'pass']
        f = [r for r in rows if r[1] == 'fail']
        if len(p) != 1 or len(f) != 1 or len(rows) != 2 or p[0][0] != f[0][0]:
            return none
        return int(p[0][2]), int(f[0][2]), None
    if kind == 'pytest':
        ln = [m.group(0) for m in PY_RE.finditer(text)]
        if len(ln) != 1:
            return none
        g = lambda w: sum(int(x) for x in re.findall(r'(\d+) ' + w + r'\b', ln[0]))
        return g('passed'), g('failed'), g('errors?')
    rows = found['cargo']
    if not rows:
        return none
    return sum(int(a) for a, _ in rows), sum(int(b) for _, b in rows), None
def lift():
    # the repo's own commands are not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
if len(sys.argv) != 5:
    sys.exit('usage: suite_run.py <worktree> <tree> <test_cmd> <env json>')
wt, tree, cmd = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    env_in = json.loads(sys.argv[4])
except ValueError:
    env_in = None
if not os.path.isabs(wt) or not os.path.isdir(wt) or not HEX.match(tree):
    sys.exit('bad worktree or tree')
if not isinstance(env_in, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in env_in.items()):
    sys.exit('env is not a JSON object of strings')
fleet_gitdir(wt)
try:
    argv = [x for x in shlex.split(cmd) if x != '<paths>']
except ValueError:
    argv = []
if not argv:
    sys.exit('test_cmd is empty or does not parse')
if any(os.path.basename(x) in REFUSED for x in argv):
    sys.exit('refusing a refused program name in test_cmd')
if subprocess.run(G + fleet_git_c(wt) + ['cat-file', '-t', tree], capture_output=True, stdin=subprocess.DEVNULL).stdout.strip() != b'tree':
    emit('not_run', 'tree ' + tree + ' is not a tree object of the worktree')
scratch = os.path.join(os.path.realpath(os.path.dirname(os.path.realpath(wt))), 'scratch')
path = clean_path((wt, scratch))
if 'PATH' in env_in:
    ents = [e for e in env_in.pop('PATH').split(':') if e]
    if not all(os.path.isabs(e) for e in ents) or any(os.path.lexists(os.path.join(e, n)) for e in ents for n in REFUSED):
        sys.exit('refusing an env PATH with a relative entry or a refused name')
    path = ':'.join(ents + [path])
if any(shutil.which(n, path=path) != shutil.which(n, path=_RAW_PATH) for n in REFUSED):
    sys.exit('refusing a PATH that resolves a refused name differently from the agent PATH')
exe = shutil.which(argv[0], path=path)
if exe and os.path.basename(os.path.realpath(exe)) in REFUSED:
    sys.exit('refusing ' + argv[0] + ': it resolves to ' + os.path.realpath(exe))
_dl = os.environ.get('FLEET_SUITE_RUN_DEADLINE') or ''
DEADLINE = min(540, int(_dl)) if re.match(r'^[1-9][0-9]{0,3}$', _dl) else 540
os.makedirs(scratch, exist_ok=True)
tmp = tempfile.mkdtemp(prefix='copy-', dir=scratch)
guard = tempfile.mkdtemp(prefix='guard-', dir=scratch)
added = False
try:
    git(wt, 'worktree', 'add', '--detach', tmp, 'HEAD^{commit}')
    added = True
    git(tmp, 'read-tree', '-u', '--reset', tree)
    got = git(tmp, 'write-tree')
    if got != tree:
        emit('not_run', 'the copy holds tree ' + got + ', not ' + tree)
    for n in REFUSED:
        os.symlink(shutil.which(n, path=_RAW_PATH) or shutil.which('false', path=_RAW_PATH) or '/bin/false', os.path.join(guard, n))
    late, code = False, None
    with tempfile.TemporaryFile() as out:
        try:
            p = subprocess.Popen(argv, cwd=tmp, env=dict(os.environ, **env_in, PATH=guard + ':' + path), stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, preexec_fn=lift, start_new_session=True)
        except OSError as e:
            emit('not_run', 'test_cmd did not start: ' + str(e)[:300])
        try:
            code = p.wait(timeout=DEADLINE)
        except subprocess.TimeoutExpired:
            late = True
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            pass
        p.wait()
        out.seek(0)
        text = out.read().decode('utf-8', 'replace')
    # the run's output for the code judge: its last 64 KiB in a log outside the copy (the record names it)
    fd, LOG[0] = tempfile.mkstemp(prefix='suite-', suffix='.log', dir=scratch)
    with os.fdopen(fd, 'wb') as fh:
        fh.write(text.encode('utf-8', 'replace')[-65536:])
    if late:
        emit('not_run', 'the suite hit the %d s deadline' % DEADLINE, None, True, counts(text, runner(argv)))
    emit('ran', 'exit %d' % code, code, False, counts(text, runner(argv)))
finally:
    shutil.rmtree(guard, ignore_errors=True)
    if added:
        subprocess.run(G + fleet_git_c(wt) + ['worktree', 'remove', '--force', tmp], capture_output=True, stdin=subprocess.DEVNULL)
    shutil.rmtree(tmp, ignore_errors=True)
    subprocess.run(G + fleet_git_c(wt) + ['worktree', 'prune'], capture_output=True, stdin=subprocess.DEVNULL)
