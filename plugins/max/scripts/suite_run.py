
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
# 9.0.26 (#260): an optional 5th arg, the dep dir baseline JSON; `baseline <worktree> <tree>` is the baseline mode (DEPS_BEGIN).
# The workflow runs it in its own relay (infra:suite:r<m>), after the gates step and before the code judge, on the judged tree; the code
# judge reads its digest-checked record instead of running the full suite itself. The workflow (never an agent)
# checks the record against the exact judged tree, command and env: a green record (exit 0, parsed counts, passed > 0)
# stands for the judge's run; since 9.0.19 (#259) a red one (a non-zero exit, or failed or errors > 0, counts parsed or
# not) is a fail: the coder's in-round retry, then the judge. Any other result, or none, and the judge runs the suite
# as before. A run that did not start in the copy is not_run (did_not_start). A throwaway detached worktree <dirname(worktree)>/scratch/copy-* at the worktree's HEAD
# with <tree> read in (read-tree -u --reset; the main worktree is never touched); its write-tree must be <tree>.
# <test_cmd> runs ONCE there (shlex argv, no shell, <paths> dropped), with the env added, the caps lifted, in its own
# process group, which dies at the deadline (540 s, under the suite relay's 600 s Bash call; FLEET_SUITE_RUN_DEADLINE
# may only lower it). Not in the sandbox.py sandbox (ccpm's suite is red there and green on the host, measured
# 2026-12-25; the gate runs stay sandboxed, ADR-1319), but in its own user, PID and mount namespace with its own /proc
# (B1, delta review): `unshare --user --map-current-user --keep-caps --pid --fork --kill-child=SIGKILL --mount
# --mount-proc`, unshare resolved on the trusted PATH (no worktree, scratch or env PATH entry); its init (LAUNCH) puts an
# empty tmpfs over /run/user/<uid> and drops every capability before it execs the test command, and the child env has
# no DBUS_SESSION_BUS_ADDRESS, XDG_RUNTIME_DIR, SSH_AUTH_SOCK, DOCKER_HOST or TMUX. Defence in depth only: the run can
# still reach other host same-uid services (an abstract socket, a socket path elsewhere, the network); the boundary is
# the workflow's own relay for this program (infra:suite), which relays nothing else. Host files and the network stay reachable, so the suite
# behaves as on the host; no process of the run sees a host pid, so none can write to this program's stdout (or any
# other host process's fds) through /proc/<pid>/fd, and every process of the run (a setsid or double-forked one
# too) dies when the namespace's init exits. No usable unshare (missing, or a failed self-check): not_run, never the
# bare command. No refused name (REFUSED) runs: refused in argv, and the child PATH resolves each such
# name as the agent PATH does, with a guard dir first (as scratch_copy.py run).
# Prints {status: ran|not_run, reason, tree, exit_code (null at the deadline), timed_out, passed, failed, errors
# (counts read from the runner's own summary, see counts(); null when absent, repeated or mixed with another runner's),
# args}. No text the code under test writes is printed (fifth review: it would reach the relay agent and the
# judge); the counts are parsed here. The process group is killed and probed before the output is read (a defence in
# depth: the PID namespace already ends every process of the run when its init exits). A git or argument error:
# non-zero exit.
import hashlib, json, os, re, shlex, shutil, signal, stat as st, subprocess, sys, tempfile, time
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false']
# 9.0.19 (#259 item 3): fixed text, never a module name or any output
NOT_STARTED = 'the test command did not start in the copy (exit 126 or 127, or a missing-module line from a direct node --test or pytest run that printed no runner summary)'
REFUSED = {'terraform', 'tofu', 'tfp', 'terragrunt', 'digger', 'atlantis'}
HEX = re.compile(r'^(?:[0-9a-f]{40}|[0-9a-f]{64})$')
os.environ['GIT_TERMINAL_PROMPT'] = '0'
# 9.0.26 (#260): what the run reads read-only from the worktree's ignored dependency dirs (see DEPS_BEGIN); no mounts
# until the copy is checked
DEPS = {'digest': None, 'mounted': [], 'skipped': []}
def emit(status, reason, exit_code=None, timed_out=False, counts=(None, None, None)):
    out = {'status': status, 'reason': reason, 'tree': sys.argv[2] if len(sys.argv) > 2 else None, 'exit_code': exit_code, 'timed_out': timed_out,
           'passed': counts[0], 'failed': counts[1], 'errors': counts[2], 'deps': DEPS, 'args': sys.argv[1:], 'program': _PROG}
    out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
def git(cwd, *a):
    r = subprocess.run(G + fleet_git_c(cwd) + list(a), capture_output=True, stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        sys.exit('git ' + ' '.join(a[:2]) + ' failed: ' + r.stderr.decode('utf-8', 'replace')[-1000:])
    return r.stdout.decode('utf-8', 'replace').strip()
# COUNTS_BEGIN
# max 9.0.19 (yaadgaar #259 item 5): LOOSE through did_not_start() is the parser block; the tests run it without a
# namespace (tests/v9019_suite_followups.test.mjs). It uses only json, os and re.
# second security review of 9.0.16: the counts come from free text the code under test can also write (as the
# judge's own run can be fooled the same way). Hardened: the parser is the test command's own runner's (runner());
# the counts are null unless that runner's summary appears exactly once (cargo: its per-binary lines, summed) and no
# other runner's summary format appears in the output. Null counts are no record (suiteRecord in the workflow).
# third review: each runner's summary only in the exact form the parser knows (null otherwise)
# - node --test (spec or tap reporter): the whole summary block, each of tests, pass, fail, cancelled, skipped, todo
#   once, one prefix, tests = pass + fail + cancelled + skipped + todo; a cancelled test counts as failed
# - pytest: one banner summary line whose parts are all known kinds ("3 passed, 1 warning"); -q output has no banner
# - cargo: every `test result:` line paired with the `running N tests` line before it, N = passed + failed + ignored
#   + measured; an unpaired line or a mismatch is null
# Another runner's format anywhere in the output (the loose patterns) is null too.
LOOSE = {'node': re.compile(r'^(ℹ|#) (tests|pass|fail) \d+', re.M), 'pytest': re.compile(r'^=+ .* in [0-9.]+s', re.M), 'cargo': re.compile(r'^test result: ', re.M)}
NODE_RE = re.compile(r'^(ℹ|#) (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([0-9.]+)\s*$', re.M)
PY_RE = re.compile(r'^=+ (.+?) in [0-9.]+s(?: \([0-9:.]+\))? =+\s*$')
PY_PART = re.compile(r'^(\d+) (passed|failed|errors?|skipped|xfailed|xpassed|warnings?|deselected|rerun)$')
CARGO_RUN = re.compile(r'^running (\d+) tests?\s*$')
CARGO_RES = re.compile(r'^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; (\d+) measured; \d+ filtered out;')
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
    # (passed, failed, errors); (None, None, None) unless the runner's own summary is the only one, in its exact form
    none = (None, None, None)
    if kind is None or any(r.search(text) for k, r in LOOSE.items() if k != kind):
        return none
    if kind == 'node':
        rows = NODE_RE.findall(text)
        if len({r[0] for r in rows}) != 1:
            return none
        v = {}
        for _, k, n in rows:
            if k in v:
                return none
            v[k] = n
        want = ('tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo')
        if not all(re.fullmatch(r'\d+', v.get(k, '')) for k in want) or len(LOOSE['node'].findall(text)) != 3:
            return none
        n = {k: int(v[k]) for k in want}
        if n['tests'] != n['pass'] + n['fail'] + n['cancelled'] + n['skipped'] + n['todo']:
            return none
        return n['pass'], n['fail'] + n['cancelled'], None
    lines = text.splitlines()
    if kind == 'pytest':
        ms = [PY_RE.match(x) for x in lines if LOOSE['pytest'].match(x)]
        if len(ms) != 1 or not ms[0]:
            return none
        got = {'passed': 0, 'failed': 0, 'errors': 0}
        for part in ms[0].group(1).split(', '):
            m = PY_PART.match(part)
            if not m:
                return none
            k = 'errors' if m.group(2).startswith('error') else m.group(2)
            if k in got:
                got[k] += int(m.group(1))
        return got['passed'], got['failed'], got['errors']
    pend, tot, blocks = None, [0, 0], 0
    for x in lines:
        m = CARGO_RUN.match(x)
        if m:
            if pend is not None:
                return none
            pend = int(m.group(1))
            continue
        if LOOSE['cargo'].match(x):
            m = CARGO_RES.match(x)
            if not m or pend is None:
                return none
            p, f, i, me = (int(g) for g in m.groups())
            if pend != p + f + i + me:
                return none
            tot, pend, blocks = [tot[0] + p, tot[1] + f], None, blocks + 1
    if pend is not None or not blocks:
        return none
    return tot[0], tot[1], None
# max 9.0.19 (yaadgaar #259 item 3): did the test command start in the copy? Exit 126 or 127 (the launcher's exec
# failed, or a shell found no command) with no runner summary, or a direct run's missing-module line with no runner
# summary, did not start: not_run with the fixed reason NOT_STARTED. Only a bool leaves this check, never the matched
# text. It does NOT handle a copy that lacks a module: a real node --test run prints its summary around a test file
# that cannot load (measured: tests 1, pass 0, fail 1, exit 1), and pytest prints one after a collection error, so
# those runs are red records (the fail-closed trade-off, ADR-1822). Since 9.0.26 (#260) the copy reads the worktree's
# ignored dep dirs read-only (DEPS_BEGIN), so only a dep dir that is not mounted still gives such a red record.
# (measured 2026-12-25 on node --test (spec and tap reporters), npm test and pytest: the tap reporter puts "# " before
# the subprocess's stderr lines)
NOT_STARTED_RE = re.compile(r"^(?:E\s+)?ModuleNotFoundError: No module named |^(?:#\s*)?\s*Error: Cannot find module '|\bcode: 'MODULE_NOT_FOUND'|\[ERR_MODULE_NOT_FOUND\]: Cannot find (?:module|package) '", re.M)
# Review of #217 and the security reviews of c42e942 and 59d4304 (fail-closed). ANSI escapes are stripped first. Any
# runner summary in the text (a LOOSE or NODE_RE line, or pytest -q's "3 passed, 1 failed in 0.2s"; parsed or not,
# twice or conflicting) means the command started, so the run is never not_run: a test that prints the module line, or
# a change that deletes a module, stays a red record (ran with its counts, or null counts, which the workflow takes as
# red). The module rule applies only to a direct run (direct_runner: node --test, pytest, python -m pytest, no wrapper)
# with no summary; any other command (npm/pnpm/yarn test, make, bash -c, uv run) is not_run only on exit 126 or 127.
# Remaining residual, accepted: a direct node --test or pytest run with no summary (a test that hard-exits the runner)
# and a module line is not_run, so the judge runs the suite and decides: the 9.0.18 behaviour, so no gate is weaker
# than before (ADR-1822). Accepted costs: pytest's summary after a collection error, and a wrapped run in a copy that
# lacks ignored dependencies, give a red record. No more patterns: this list is closed on purpose.
ANSI_RE = re.compile(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]')
PYQ_RE = re.compile(r'^\s*\d+ (?:passed|failed|errors?|skipped|xfailed|xpassed|warnings?|deselected|rerun)\b.* in [0-9.]+s\b', re.M)
# node flags whose value is the next word (so it is not the script)
NODE_VALUE_FLAGS = {'-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--env-file',
                    '--input-type', '--test-reporter', '--test-reporter-destination', '--test-name-pattern',
                    '--test-skip-pattern', '--test-concurrency', '--test-timeout', '--test-shard', '--watch-path'}
def direct_runner(argv):
    # node --test or pytest run directly (a leading env and NAME=VALUE words skipped), never through a wrapper
    a = list(argv)
    if a and os.path.basename(a[0]) == 'env':
        a = a[1:]
    while a and re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', a[0]):
        a = a[1:]
    if not a:
        return False
    b = os.path.basename(a[0])
    if b in ('node', 'nodejs'):
        # delta review of 9543c2c: --test only among the leading flags (a flag's separate value skipped); the first
        # other word is the script (node run.js --test is not the runner); an eval or print flag is never direct
        i = 1
        while i < len(a) and a[i].startswith('-') and a[i] != '--':
            f = a[i].split('=', 1)[0]
            if f in ('-e', '--eval', '-p', '--print'):
                return False
            if f == '--test':
                return True
            i += 2 if ('=' not in a[i] and f in NODE_VALUE_FLAGS) else 1
        return False
    if b == 'pytest':
        return True
    return bool(re.fullmatch(r'python(?:3(?:\.[0-9]+)?)?', b)) and a[1:3] == ['-m', 'pytest']
def did_not_start(text, code, direct):
    if not isinstance(code, int) or isinstance(code, bool) or code == 0:
        return False
    t = ANSI_RE.sub('', text)
    if any(r.search(t) for r in LOOSE.values()) or NODE_RE.search(t) or PYQ_RE.search(t):
        return False
    return code in (126, 127) or (bool(direct) and bool(NOT_STARTED_RE.search(t)))
# COUNTS_END
# DEPS_BEGIN
# max 9.0.26 (yaadgaar #260, Max's ruling: option (b), a read-only dep mount). The copy holds the tracked files only,
# so a test that imports a package from an ignored node_modules or .venv failed there (a red record) while it is green
# in the worktree. This program (never an agent) picks the dirs the run reads read-only:
# - candidates: the names in DEP_NAMES at the repo root and in each package root (the dir of a package.json or
#   pyproject.toml in the judged tree, no DEP_NAMES or .git component on its path); more than DEP_ROOTS_MAX roots ->
#   no mounts at all (skipped ".": too_many_roots). Only a path in the strict DEP_PATH_RE form is ever looked at or
#   printed (a package root's path is a name the code under test chose; ADR-1826: no free text of the run is printed)
# - host checks (skip reasons): no path of the judged tree is it or under it (tracked); no component of its path below
#   the worktree is a symlink (symlink); a real dir whose realpath is its path (not_dir); `git check-ignore` reports it
#   ignored (not_ignored on exit 1, unclear on any other exit); the baseline names it (no_baseline); the judged tree
#   holds the same manifests and lockfiles of its root as the base the baseline installed from (lock_changed); its mount point in
#   the copy is a fresh dir under real dirs (target)
# - the baseline (security reviews of the 9.0.26 commits, ADR-1822; Max approved the trusted install step): role agents
#   with Bash run as the same uid and the tree hash does not cover ignored files. `suite_run.py baseline <worktree>
#   <plan base>` (INSTALL_BEGIN) deletes the eligible ignored dirs, installs them from the base lockfiles and prints
#   dep_walk's full digest of each; the workflow runs it at the start of every build, before any role agent of the
#   build, and passes {path: digest} as the run's 5th arg (digest-bound in args). No 5th arg is an empty baseline
# - dep_walk: a sorted walk (no symlink followed); per entry its path relative to the dir, its st_mode, and the sha256
#   of a regular file's bytes (read through O_NOFOLLOW, mode from fstat) or a symlink's target text. A symlink is
#   resolved as the kernel does (dep_link_ok: one component at a time, '..' from the physical dir, each link met
#   expanded); every path visited must be inside the dir or one this uid cannot change (dep_locked: not its own, no
#   world write, no group write for one of its groups; a link by its owner only), and the end must exist; else
#   external_link. A fifo, socket or device: special. More than DEP_ENTRIES_MAX entries: too_large; any OSError:
#   unreadable. mtime is not in it
# - in the run (LAUNCH, inside the run's own mount namespace, before its capabilities drop): for each pick a tmpfs is
#   mounted on its mount point in the copy, dep_walk copies the worktree dir into it, the tmpfs is remounted
#   read-only FIRST, and only then the digest is taken by re-reading the read-only copy and compared there with the
#   baseline (security review of a6af5fe (a)). Equal: the copy is bound read-only over the worktree path too, so the
#   run sees only the checked copy by either path. Not equal, or a copy error: the tmpfs is detached (the run is as
#   before 9.0.26; skipped changed_since_baseline or the dep_walk reason). The launcher reports {i: [ok, reason]} as
#   JSON on a pipe it closes before exec; a run with picks and no valid report is not_run. Residual (same uid): the
#   namespace's owner uid can enter it (nsenter) while the run is live, as with every same-uid sandbox here; no role
#   agent runs during the suite relay. Measured 2026-12-27 inside the namespace: copy plus digest of 8660 entries
#   (117 MiB) 0.25 s, of 6029 entries (118 MiB) 0.23 s
# - deps: {digest: sha256 of the canonical {mounted, skipped}, mounted [{path, digest}], skipped [{path, reason}]},
#   a digest key of the record
DEP_NAMES = ('.venv', 'node_modules', 'venv')
DEP_ROOT_FILES = ('package.json', 'pyproject.toml')
DEP_ROOTS_MAX = 64
DEP_ENTRIES_MAX = 200000
NODE_CACHES = ('.cache', '.vite')
DEP_REASONS = ('changed_since_baseline', 'too_large', 'special', 'external_link', 'unreadable', 'mount_failed')
DEP_PATH_RE = re.compile(r'^(?:[A-Za-z0-9_@+-][A-Za-z0-9._@+-]{0,99}/){0,8}(?:\.venv|node_modules|venv)$')
HEX64 = re.compile(r'^[0-9a-f]{64}$')
# DEP_WALK_BEGIN (the same text runs in LAUNCH)
def dep_locked(p):
    # True when p exists and this uid cannot change it: not its owner, no world write, no group write for one of its
    # groups (an unmapped group, 65534, counts as its own)
    try:
        s = os.lstat(p)
    except OSError:
        return False
    if st.S_ISLNK(s.st_mode):
        # a link's own mode bits mean nothing; its dir (visited before it) decides who can replace it, and in a
        # sticky dir its owner
        return s.st_uid != os.getuid()
    gs = set(os.getgroups())
    return not (s.st_uid == os.getuid() or s.st_mode & 0o002 or (s.st_mode & 0o020 and (s.st_gid in gs or s.st_gid == 65534)))
def dep_link_ok(root, linkpath, target):
    # security review of a6af5fe (b): the link is resolved as the kernel does, one component at a time from the
    # link's dir ('..' from the physical dir reached so far, each symlink met expanded in place, at most 40); every
    # path visited must be inside root or one this uid cannot change (dep_locked), and the end must exist. A plain
    # normpath would let 'x/..' pass through a symlink x that leaves the dir
    root = os.path.normpath(root)
    inside = lambda q: q == root or q.startswith(root.rstrip('/') + '/')
    cur = '/' if target.startswith('/') else os.path.dirname(linkpath)
    comps = target.split('/')
    hops = 0
    while comps:
        c = comps.pop(0)
        if c in ('', '.'):
            continue
        cur = os.path.dirname(cur) if c == '..' else os.path.join(cur, c)
        if not inside(cur) and not dep_locked(cur):
            return False
        try:
            s = os.lstat(cur)
        except OSError:
            return False
        if st.S_ISLNK(s.st_mode):
            hops += 1
            if hops > 40:
                return False
            t = os.readlink(cur)
            comps = t.split('/') + comps
            cur = '/' if t.startswith('/') else os.path.dirname(cur)
    return True
def dep_walk(src, dst=None, links=True):
    # (full digest, None) or (None, reason) of one dep dir; with dst (an empty dir), each entry is also written there,
    # from the same bytes and mode that are hashed, so the digest is the copy's. links=False (the run's copy, compared
    # with the baseline): no external_link check there, since inside the namespace an unmapped group reads as 65534 and
    # a digest equal to the baseline means the same link texts, which the baseline checked on the host with its groups
    # review of 951abcd (functional): left out of both the digest and the copy, so the read-only copy never holds them:
    # every __pycache__ dir (a .pyc there is a cache Python rebuilds or does without; one planted there is never copied,
    # and a sourceless .pyc elsewhere stays in the digest), and a node_modules dir's own .cache and .vite (LAUNCH puts
    # a small writable tmpfs there in the run)
    h = hashlib.sha256()
    seen = 0
    modes = []
    src = os.path.normpath(src)
    nm = os.path.basename(src) == 'node_modules'
    try:
        for dp, dns, fns in os.walk(src, followlinks=False, onerror=lambda e: (_ for _ in ()).throw(e)):
            rel = os.path.relpath(dp, src)
            top = nm and rel == '.'
            dns[:] = sorted(d for d in dns if d != '__pycache__' and not (top and d in NODE_CACHES))
            fns = [f for f in fns if not (top and f in NODE_CACHES)]
            for x in sorted(dns + fns):
                seen += 1
                if seen > DEP_ENTRIES_MAX:
                    return None, 'too_large'
                p = os.path.join(dp, x)
                q = os.path.join(dst, rel, x) if dst else None
                s = os.lstat(p)
                if st.S_ISREG(s.st_mode):
                    fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                    try:
                        s = os.fstat(fd)
                        if not st.S_ISREG(s.st_mode):
                            return None, 'special'
                        fh = hashlib.sha256()
                        out = os.open(q, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600) if q else None
                        try:
                            while True:
                                c = os.read(fd, 1 << 20)
                                if not c:
                                    break
                                fh.update(c)
                                if out is not None:
                                    os.write(out, c)
                            if out is not None:
                                os.fchmod(out, st.S_IMODE(s.st_mode))
                        finally:
                            if out is not None:
                                os.close(out)
                    finally:
                        os.close(fd)
                    extra = fh.hexdigest()
                elif st.S_ISLNK(s.st_mode):
                    extra = os.readlink(p)
                    if links and not dep_link_ok(src, p, extra):
                        return None, 'external_link'
                    if q:
                        os.symlink(extra, q)
                elif st.S_ISDIR(s.st_mode):
                    extra = None
                    if q:
                        os.mkdir(q, 0o700)
                        modes.append((q, st.S_IMODE(s.st_mode)))
                else:
                    return None, 'special'
                h.update(json.dumps([rel, x, s.st_mode, extra], ensure_ascii=False).encode('utf-8', 'surrogateescape') + b'\n')
        # dir modes last, deepest first (a read-only dir would refuse its own entries)
        for q, m in reversed(modes):
            os.chmod(q, m)
    except (OSError, ValueError):
        return None, 'unreadable'
    return h.hexdigest(), None
# DEP_WALK_END
with open(globals()['__file__'], 'r', encoding='utf-8') as _fh:
    _t = _fh.read()
DEP_WALK = _t[_t.index('# DEP_WALK_BEGIN'):_t.index('# DEP_WALK_END')]
del _t
def dep_roots(wt, tree):
    # (the tracked paths and their dirs, the package roots) of a tree; roots None over DEP_ROOTS_MAX
    names = [x for x in git(wt, 'ls-tree', '-r', '-z', '--name-only', '--full-tree', tree).split('\0') if x]
    tracked = set(names)
    for x in names:
        parts = x.split('/')
        for i in range(1, len(parts)):
            tracked.add('/'.join(parts[:i]))
    roots = {''}
    for x in names:
        parts = x.split('/')
        if parts[-1] in DEP_ROOT_FILES and not any(c in DEP_NAMES or c == '.git' for c in parts[:-1]):
            roots.add('/'.join(parts[:-1]))
    return tracked, (roots if len(roots) <= DEP_ROOTS_MAX else None)
def dep_dirs(wt, tree, base):
    # [(rel, worktree path)] to mount, and the mounted and skipped records (see DEPS_BEGIN); base None: the baseline
    # mode (every eligible dir with its digest, no compare)
    tracked, roots = dep_roots(wt, tree)
    if roots is None:
        return [], [], [{'path': '.', 'reason': 'too_many_roots'}]
    real = os.path.realpath(wt)
    out, mounted, skipped = [], [], []
    for root in sorted(roots):
        for n in DEP_NAMES:
            rel = root + '/' + n if root else n
            if not DEP_PATH_RE.match(rel) or not os.path.lexists(os.path.join(real, rel)):
                continue
            parts = rel.split('/')
            why = None
            if rel in tracked:
                why = 'tracked'
            elif any(os.path.islink(os.path.join(real, *parts[:i])) for i in range(1, len(parts) + 1)):
                why = 'symlink'
            elif not os.path.isdir(os.path.join(real, rel)) or os.path.realpath(os.path.join(real, rel)) != os.path.join(real, rel):
                why = 'not_dir'
            else:
                ci = subprocess.run(G + fleet_git_c(wt) + ['check-ignore', '-q', '--', rel], capture_output=True, stdin=subprocess.DEVNULL)
                why = None if ci.returncode == 0 else 'not_ignored' if ci.returncode == 1 else 'unclear'
            if not why and base is None:
                # the baseline mode: the full digest here, on the host
                dg, why = dep_walk(os.path.join(real, rel))
            elif not why:
                # the run: the digest is taken on the copy inside the run's namespace (LAUNCH)
                if rel not in base:
                    dg, why = None, 'no_baseline'
                elif manifests_of(wt, tree, rel) != base[rel]['manifests']:
                    # security review of 951abcd (2): the judged tree changed a manifest or lockfile of the root
                    dg, why = None, 'lock_changed'
                else:
                    dg, why = base[rel]['digest'], None
            if why:
                skipped.append({'path': rel, 'reason': why})
            else:
                out.append((rel, os.path.join(real, rel)))
                mounted.append({'path': rel, 'digest': dg})
    return out, mounted, skipped
def dep_targets(copy, picks, mounted, skipped):
    # the mount points in the copy: an empty dir each, made here; a pick whose target is not safe is skipped (target)
    keep, km = [], []
    for (rel, src), m in zip(picks, mounted):
        parts = rel.split('/')
        ok = all(os.path.isdir(os.path.join(copy, *parts[:i])) and not os.path.islink(os.path.join(copy, *parts[:i])) for i in range(1, len(parts)))
        dst = os.path.join(copy, rel)
        if ok and not os.path.lexists(dst) and os.path.realpath(os.path.dirname(dst)) == os.path.dirname(dst):
            try:
                os.mkdir(dst, 0o700)
            except OSError:
                ok = False
        else:
            ok = False
        if ok:
            keep.append([src, dst, m['digest']])
            km.append(m)
        else:
            skipped.append({'path': rel, 'reason': 'target'})
    return keep, km, skipped
def dep_record(mounted, skipped):
    skipped = sorted(skipped, key=lambda x: (x['path'], x['reason']))
    body = {'mounted': mounted, 'skipped': skipped}
    return dict(body, digest=hashlib.sha256(json.dumps(body, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest())
# DEPS_END
def subreaper():
    # B1 follow-up: orphans of the run (the namespace's processes once its init is gone) reparent to this program, not
    # to an ancestor that never reaps them (a test runner's pid 1 when this program itself runs inside one), so a
    # killed process of the group is reaped here and is not left as a zombie the group probe counts
    try:
        import ctypes
        ctypes.CDLL(None, use_errno=True).prctl(36, 1, 0, 0, 0)
    except Exception:
        pass
def children(pid):
    # the host pids whose parent is pid (/proc/<pid>/task/<pid>/children, else a /proc scan)
    try:
        with open('/proc/%d/task/%d/children' % (pid, pid)) as fh:
            return [int(x) for x in fh.read().split()]
    except (OSError, ValueError):
        pass
    out = []
    for d in os.listdir('/proc'):
        if d.isdigit():
            try:
                with open('/proc/%s/stat' % d) as fh:
                    if int(fh.read().rsplit(')', 1)[1].split()[1]) == pid:
                        out.append(int(d))
            except (OSError, ValueError, IndexError):
                pass
    return out
def reap():
    while True:
        try:
            pid, _ = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return
        if pid == 0:
            return
def lift():
    # the repo's own commands are not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
# B1: unshare from the trusted PATH only (before any env PATH entry is added)
# design change B: --kill-child=SIGKILL (the run's init dies with unshare), --keep-caps for the launcher below only
NS = ['--user', '--map-current-user', '--keep-caps', '--pid', '--fork', '--kill-child=SIGKILL', '--mount', '--mount-proc']
# the run's init: an empty tmpfs over /run/user/<uid> (the host session's sockets: systemd --user, D-Bus), then every
# capability of the user namespace dropped (ambient, effective, permitted, inheritable), then exec of the test command
LAUNCH = (
    "import ctypes, hashlib, json, os, stat as st, sys\n"
    "DEP_ENTRIES_MAX = %d\nNODE_CACHES = %r\n" % (DEP_ENTRIES_MAX, NODE_CACHES) +
    "DEP_WALK = %r\n" % DEP_WALK +
    "libc = ctypes.CDLL(None, use_errno=True)\n"
    "def die(w):\n"
    "    sys.stderr.write('suite_run launcher: ' + w + ': ' + os.strerror(ctypes.get_errno()) + '\\n')\n"
    "    os._exit(125)\n"
    "d = '/run/user/%d' % os.getuid()\n"
    "if os.path.isdir(d) and libc.mount(b'tmpfs', d.encode(), b'tmpfs', 0, b'mode=0700') != 0:\n"
    "    die('tmpfs over ' + d)\n"
    # 9.0.26 (#260): argv[1] is the report fd (-1: none), argv[2] the JSON list of [worktree dep dir, copy mount point,
    # baseline digest]; see DEPS_BEGIN. DEP_WALK is dep_walk and its helpers, the same text as this program's
    "fd, ms = int(sys.argv[1]), json.loads(sys.argv[2])\n"
    "rep = {}\n"
    "if ms:\n"
    "    exec(DEP_WALK)\n"
    "for i, (src, dst, want) in enumerate(ms):\n"
    "    for t in (dst, src):\n"
    "        if os.path.islink(t) or os.path.realpath(t) != t or not os.path.isdir(t):\n"
    "            die('mount path changed: ' + t)\n"
    "    if libc.mount(b'tmpfs', dst.encode(), b'tmpfs', 6, b'mode=0700') != 0:\n"
    "        rep[i] = [False, 'mount_failed']\n"
    "        continue\n"
    "    got, why = dep_walk(src, dst, False)\n"
    # security review of a6af5fe (a): read-only first, then the digest is taken again by re-reading the copy
    "    caches = [c for c in NODE_CACHES if os.path.basename(dst) == 'node_modules']\n"
    "    if not why:\n"
    "        for c in caches:\n"
    "            os.mkdir(os.path.join(dst, c), 0o700)\n"
    "        os.chmod(dst, os.lstat(src).st_mode & 0o7777)\n"
    "        if libc.mount(None, dst.encode(), None, 32 | 1 | 6, None) != 0:\n"
    "            die('read-only remount of the copy')\n"
    "        got, why = dep_walk(dst, None, False)\n"
    "    if not why and got != want:\n"
    "        why = 'changed_since_baseline'\n"
    "    if not why:\n"
    "        if libc.mount(dst.encode(), src.encode(), None, 4096, None) != 0:\n"
    "            die('bind of the checked copy')\n"
    "        f = os.statvfs(src).f_flag\n"
    "        keep = sum(m for b, m in ((2, 2), (4, 4), (8, 8), (1024, 1024), (2048, 2048), (4096, 1 << 21)) if f & b)\n"
    "        if libc.mount(None, src.encode(), None, 4096 | 32 | 1 | keep, None) != 0:\n"
    "            die('read-only remount over ' + src)\n"
    # review of 951abcd: a node_modules' .cache and .vite stay writable (a small tmpfs each, by both paths)
    "        for c in caches:\n"
    "            for t in (dst, src):\n"
    "                if libc.mount(b'tmpfs', os.path.join(t, c).encode(), b'tmpfs', 6, b'mode=0700,size=64m') != 0:\n"
    "                    die('cache tmpfs')\n"
    "        rep[i] = [True, None]\n"
    "    else:\n"
    "        if libc.umount2(dst.encode(), 2) != 0:\n"
    "            die('detach ' + dst)\n"
    "        rep[i] = [False, why]\n"
    "if fd >= 0:\n"
    "    os.write(fd, json.dumps(rep).encode())\n"
    "    os.close(fd)\n"
    "libc.prctl(47, 4, 0, 0, 0)\n"
    "class H(ctypes.Structure):\n"
    "    _fields_ = [('v', ctypes.c_uint32), ('pid', ctypes.c_int)]\n"
    "class D(ctypes.Structure):\n"
    "    _fields_ = [('e', ctypes.c_uint32), ('p', ctypes.c_uint32), ('i', ctypes.c_uint32)]\n"
    "if libc.capset(ctypes.byref(H(0x20080522, 0)), (D * 2)()) != 0:\n"
    "    die('capset')\n"
    "try:\n"
    "    os.execvp(sys.argv[3], sys.argv[3:])\n"
    "except OSError:\n"
    "    os._exit(127)\n"
)
WRAP = lambda av, ms=(), fd=-1: [UNSHARE] + NS + ['--', sys.executable, '-I', '-S', '-c', LAUNCH, str(fd), json.dumps(list(ms))] + av
# design change B: no host session socket in the child env
SCRUB = ('DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'SSH_AUTH_SOCK', 'DOCKER_HOST', 'TMUX')
# INSTALL_BEGIN
# 9.0.26 (#260, Max approved the trusted install step): the baseline mode, `baseline <worktree> <plan base commit>`. The
# workflow runs it at one fixed point at the start of every build, before any role agent of the build:
# 1. right before an install that runs (all its checks passed), the dep dir at its target is deleted, since an agent
#    may have written it (removed; a symlink in its place is unlinked, never followed). No install, no delete (review
#    of 951abcd); a delete error is the install's status delete_failed, never a crash; what an install that ran and
#    failed left is deleted again
# 2. per package root, from the lockfiles AS THEY ARE IN THE BASE TREE (git objects written to a private work dir under
#    a fresh /tmp/max-inst-*, never the worktree file, refused when an ancestor holds a ROOT_MARKS entry): package-lock.json
#    (with package.json; npm-shrinkwrap.json too when there) -> NPM_ARGV (--workspaces=false --prefix <work dir>) there,
#    counted only when `npm prefix` there prints the work dir, then its node_modules is moved into the worktree; uv.lock (with pyproject.toml) ->
#    UV_ARGV with UV_PROJECT_ENVIRONMENT=<worktree>/<root>/.venv, counted only when uv's --verbose log shows the work
#    dir as its root (uv_root_refusal, as cover_diff's ws_refusal, ADR-1433). yarn.lock, pnpm-lock.yaml, bun.lock(b),
#    poetry.lock, Pipfile.lock: unsupported. No lifecycle script and no build backend runs (--ignore-scripts,
#    --no-build). The target must be one git reports ignored (`check-ignore <rel>/`), else not_ignored
# A root whose dep dir path fails DEP_PATH_RE is never named (one skipped entry ".": bad_root_name).
# 3. the full digest (dep_walk, links checked) of each dir installed ok, with its root's MANIFESTS sha256, is the baseline; anything else (a failure, the
#    deadline, unsupported, refused) has no entry, and its dir is deleted again: the run behaves as before 9.0.26
# Each install runs in the suite run's namespace (WRAP: own user, PID and mount namespace, /run/user/<uid> a tmpfs,
# every capability dropped before exec; the network is shared, as in the suite run, because the bwrap sandbox of
# sandbox.py has none), argv only, the caps lifted, its own process group killed after, with an env built from nothing:
# PATH (the trusted PATH), HOME, TMPDIR and the tool's cache in the work dir, npm_config_* pinning ignore-scripts and
# no user or global npmrc, UV_NO_CONFIG=1 and UV_PYTHON_DOWNLOADS=never. The whole step has INSTALL_DEADLINE seconds
# (FLEET_SUITE_INSTALL_DEADLINE may only lower it). No output of a tool is printed: per install the dep dir, the
# manager, the argv, the base lockfiles' sha256, the exit code and a fixed status
# (ok|failed|timeout|refused|unsupported|not_ignored|target|no_tool|delete_failed). Limit: a dependency the PR adds is not in the
# base lockfile, so it is not installed and a test that imports it stays red, as before 9.0.26.
INSTALL_DEADLINE = 420
NPM_ARGV = ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--workspaces=false', '--prefix']
# security review of 951abcd (3): npm and uv walk up from their project dir. The work dir is a fresh dir under /tmp, never
# under the repo (whose main checkout may hold a package.json or pyproject.toml); an ancestor that holds any ROOT_MARKS
# entry refuses the install, and npm counts only when `npm prefix` there, under the same env, prints the work dir
NPM_PREFIX_ARGV = ['npm', 'prefix', '--workspaces=false']
ROOT_MARKS = ('package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'node_modules', '.npmrc', 'pyproject.toml', 'uv.lock', 'uv.toml')
# security review of 951abcd (2): the manifests and lockfiles of a package root; the run mounts a dir only when the
# judged tree holds the same blobs (by sha256) as the base the baseline installed from, else lock_changed
MANIFESTS = ('package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pyproject.toml', 'uv.lock')
def manifests_of(wt, tree, rel):
    # {path: sha256} of the MANIFESTS present in tree at the root of dep dir rel
    root = rel.rsplit('/', 1)[0] if '/' in rel else ''
    out = {}
    for n in MANIFESTS:
        b = blob_of(wt, tree, root + '/' + n if root else n)
        if b is not None:
            out[root + '/' + n if root else n] = hashlib.sha256(b).hexdigest()
    return out
UV_ARGV = ['uv', 'sync', '--frozen', '--no-install-project', '--no-build', '--all-extras', '--all-groups', '--verbose', '--project']
UNSUPPORTED = (('yarn.lock', 'yarn'), ('pnpm-lock.yaml', 'pnpm'), ('bun.lockb', 'bun'), ('bun.lock', 'bun'), ('poetry.lock', 'poetry'), ('Pipfile.lock', 'pipenv'))
def uv_root_refusal(log, proj):
    # cover_diff.py's ws_refusal (ADR-1433): uv counts only when its --verbose log names the work dir as its root
    seen, other = False, False
    for x in log.split('\n'):
        x = re.sub(r'\x1b\[[0-9;]*[A-Za-z]', '', x).rstrip()
        if re.search(r'(?:^|\s)No workspace root found, using project root$', x):
            seen = True
        m = re.search(r'(?:^|\s)Found workspace root: `?(.+?)`?$', x)
        if m:
            seen = True
            if not os.path.isabs(m.group(1)) or os.path.realpath(m.group(1)) != os.path.realpath(proj):
                other = True
    return other or not seen
def blob_of(wt, tree, path):
    r = subprocess.run(G + fleet_git_c(wt) + ['cat-file', 'blob', tree + ':' + path], capture_output=True, stdin=subprocess.DEVNULL)
    return r.stdout if r.returncode == 0 else None
def drop(p):
    # delete a dep dir or whatever sits at its path, never following a symlink
    if os.path.islink(p) or (os.path.lexists(p) and not os.path.isdir(p)):
        os.unlink(p)
    elif os.path.isdir(p):
        shutil.rmtree(p)
def run_install(argv, cwd, env, limit):
    # (exit code or None at the deadline, the output text); in the namespace, its group killed after
    with tempfile.TemporaryFile() as out:
        p = subprocess.Popen(WRAP(argv), cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, preexec_fn=lift, start_new_session=True)
        try:
            code = p.wait(timeout=max(1, limit))
        except subprocess.TimeoutExpired:
            code = None
        for c in children(p.pid):
            try:
                os.kill(c, signal.SIGKILL)
            except OSError:
                pass
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            pass
        p.wait()
        out.seek(0)
        return code, out.read(1 << 22).decode('utf-8', 'replace')
if len(sys.argv) == 4 and sys.argv[1] == 'baseline':
    wt, base = sys.argv[2], sys.argv[3]
    if not os.path.isabs(wt) or not os.path.isdir(wt) or not HEX.match(base):
        sys.exit('bad worktree or base')
    fleet_gitdir(wt)
    def emit_base(status, reason, dirs, skipped, installs, removed):
        out = {'status': status, 'reason': reason, 'tree': base, 'dirs': dirs, 'skipped': sorted(skipped, key=lambda x: (x['path'], x['reason'])),
               'installs': installs, 'removed': sorted(removed), 'args': sys.argv[1:], 'program': _PROG}
        out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
        print(json.dumps(out, ensure_ascii=False))
        sys.exit(0)
    _rv = subprocess.run(G + fleet_git_c(wt) + ['rev-parse', '--verify', '--quiet', base + '^{tree}'], capture_output=True, stdin=subprocess.DEVNULL)
    btree = _rv.stdout.decode('utf-8', 'replace').strip()
    if _rv.returncode != 0 or not HEX.match(btree):
        emit_base('not_run', base + ' is not a commit or tree object of the worktree', [], [], [], [])
    tracked, roots = dep_roots(wt, btree)
    if roots is None:
        emit_base('ok', 'too many package roots: nothing installed', [], [{'path': '.', 'reason': 'too_many_roots'}], [], [])
    real = os.path.realpath(wt)
    scratch = os.path.join(os.path.realpath(os.path.dirname(real)), 'scratch')
    path = clean_path((wt, scratch))
    UNSHARE = shutil.which('unshare', path=path)
    ignored = lambda rel: subprocess.run(G + fleet_git_c(wt) + ['check-ignore', '-q', '--', rel + '/'], capture_output=True, stdin=subprocess.DEVNULL).returncode == 0
    linked_parent = lambda rel: any(os.path.islink(os.path.join(real, *rel.split('/')[:i])) for i in range(1, len(rel.split('/'))))
    removed = []
    # 2. install from the base lockfiles
    _dl = os.environ.get('FLEET_SUITE_INSTALL_DEADLINE') or ''
    end = time.time() + (min(INSTALL_DEADLINE, int(_dl)) if re.match(r'^[1-9][0-9]{0,3}$', _dl) else INSTALL_DEADLINE)
    have_ns = bool(UNSHARE) and os.path.basename(os.path.realpath(UNSHARE)) == 'unshare'
    installs, ok = [], set()
    bad_root = False
    for root in sorted(roots):
        at = (lambda f: root + '/' + f if root else f)
        # security review of 951abcd (1): a root whose dep dir path fails DEP_PATH_RE is never named in the output
        if not DEP_PATH_RE.match(at('node_modules')):
            bad_root = True
            continue
        for lock, mgr in UNSUPPORTED:
            if at(lock) in tracked:
                installs.append({'path': at('node_modules' if mgr in ('yarn', 'pnpm', 'bun') else '.venv'), 'manager': mgr, 'argv': [], 'locks': [], 'exit_code': None, 'status': 'unsupported'})
        jobs = []
        if at('package-lock.json') in tracked and at('package.json') in tracked:
            jobs.append(('npm', 'node_modules', ['package.json', 'package-lock.json'] + (['npm-shrinkwrap.json'] if at('npm-shrinkwrap.json') in tracked else [])))
        if at('uv.lock') in tracked and at('pyproject.toml') in tracked:
            jobs.append(('uv', '.venv', ['pyproject.toml', 'uv.lock']))
        for mgr, name, files in jobs:
            rel = at(name)
            rec = {'path': rel, 'manager': mgr, 'argv': [], 'locks': [], 'exit_code': None, 'status': None}
            installs.append(rec)
            if linked_parent(rel) or rel in tracked or not os.path.isdir(os.path.dirname(os.path.join(real, rel)) or real):
                rec['status'] = 'target'
                continue
            if not ignored(rel):
                rec['status'] = 'not_ignored'
                continue
            if not have_ns or not shutil.which(mgr, path=path):
                rec['status'] = 'no_tool'
                continue
            # FLEET_SUITE_INSTALL_TMP (tests): another absolute parent for the work dir; the ancestor check covers it too
            _t = os.environ.get('FLEET_SUITE_INSTALL_TMP') or '/tmp'
            work = tempfile.mkdtemp(prefix='max-inst-', dir=_t if os.path.isabs(_t) and os.path.isdir(_t) else '/tmp')
            ups, a = [], os.path.dirname(work)
            while True:
                ups.append(a)
                if a == '/':
                    break
                a = os.path.dirname(a)
            try:
                if any(os.path.lexists(os.path.join(a, m)) for a in ups for m in ROOT_MARKS):
                    rec['status'] = 'refused'
                    raise OSError('a project file above the work dir')

                for d in ('home', 'tmp', 'cache'):
                    os.mkdir(os.path.join(work, d), 0o700)
                proj = os.path.join(work, 'p')
                os.mkdir(proj, 0o700)
                for f in files:
                    b = blob_of(wt, btree, at(f))
                    if b is None:
                        raise OSError('no blob ' + f)
                    with open(os.path.join(proj, f), 'wb') as fh:
                        fh.write(b)
                    rec['locks'].append({'path': at(f), 'sha256': hashlib.sha256(b).hexdigest()})
                env = {'PATH': path, 'HOME': os.path.join(work, 'home'), 'TMPDIR': os.path.join(work, 'tmp'), 'LANG': 'C.UTF-8'}
                dest = os.path.join(real, rel)
                if mgr == 'npm':
                    argv = NPM_ARGV + [proj]
                    env.update({'npm_config_cache': os.path.join(work, 'cache'), 'npm_config_userconfig': os.path.join(work, 'home', 'npmrc'),
                                'npm_config_globalconfig': os.path.join(work, 'home', 'npmrc-global'), 'npm_config_ignore_scripts': 'true',
                                'npm_config_update_notifier': 'false', 'npm_config_fund': 'false', 'npm_config_audit': 'false'})
                else:
                    argv = UV_ARGV + [proj]
                    env.update({'UV_CACHE_DIR': os.path.join(work, 'cache'), 'UV_PROJECT_ENVIRONMENT': dest, 'UV_NO_CONFIG': '1', 'UV_PYTHON_DOWNLOADS': 'never'})
                rec['argv'] = (NPM_ARGV if mgr == 'npm' else UV_ARGV) + ['<work dir>']
                pre = None
                if mgr == 'npm':
                    pc, plog = run_install(NPM_PREFIX_ARGV, proj, env, min(60, end - time.time()))
                    lines = [x.strip() for x in plog.split('\n') if x.strip()]
                    pre = pc == 0 and len(lines) >= 1 and os.path.realpath(lines[-1]) == os.path.realpath(proj)
                if pre is not False and os.path.lexists(dest):
                    # 1. review of 951abcd (nits): what an agent may have written there is deleted only now, right
                    # before an install that runs; a delete error is that dir's status, never a crash
                    try:
                        drop(dest)
                    except (OSError, shutil.Error):
                        rec['status'] = 'delete_failed'
                        raise
                    removed.append(rel)
                code, log = (None, '') if pre is False else run_install(argv, proj, env, end - time.time())
                rec['exit_code'] = code
                if pre is False:
                    rec['status'] = 'refused'
                elif code is None:
                    rec['status'] = 'timeout'
                elif code != 0:
                    rec['status'] = 'failed'
                elif mgr == 'uv' and uv_root_refusal(log, proj):
                    rec['status'] = 'refused'
                elif mgr == 'npm':
                    src = os.path.join(proj, 'node_modules')
                    if not os.path.isdir(src) or os.path.islink(src):
                        rec['status'] = 'failed'
                    else:
                        try:
                            os.rename(src, dest)
                        except OSError:
                            shutil.copytree(src, dest, symlinks=True)
                        rec['status'] = 'ok'
                else:
                    rec['status'] = 'ok'
            except (OSError, shutil.Error):
                rec['status'] = rec['status'] or 'failed'
            finally:
                shutil.rmtree(work, ignore_errors=True)
            if rec['status'] == 'ok':
                ok.add(rel)
            elif rec['status'] != 'delete_failed' and (rec['exit_code'] is not None or rec['status'] == 'timeout') and os.path.lexists(os.path.join(real, rel)):
                # an install that ran and failed (or was refused after it ran): what it left is deleted; an error is
                # that dir's status, never a crash
                try:
                    drop(os.path.join(real, rel))
                except (OSError, shutil.Error):
                    rec['status'] = 'delete_failed'

    # 3. the baseline: the full digest of each dir installed ok
    _p, _m, _s = dep_dirs(wt, btree, None)
    dirs = [dict(m, manifests=[{'path': k, 'sha256': v} for k, v in sorted(manifests_of(wt, btree, m['path']).items())]) for m in _m if m['path'] in ok]
    skipped = ([{'path': '.', 'reason': 'bad_root_name'}] if bad_root else []) + _s + [{'path': m['path'], 'reason': 'not_installed'} for m in _m if m['path'] not in ok]
    emit_base('ok', '%d dep dir(s) installed with a digest' % len(dirs), dirs, skipped, installs, removed)
# INSTALL_END
if len(sys.argv) not in (5, 6):
    sys.exit('usage: suite_run.py <worktree> <tree> <test_cmd> <env json> [<baseline json>] | suite_run.py baseline <worktree> <plan base commit>')
wt, tree, cmd = sys.argv[1], sys.argv[2], sys.argv[3]
# 9.0.26 (#260): the baseline {path: full digest} the workflow took before any test writer ran; none: empty
try:
    BASE = json.loads(sys.argv[5]) if len(sys.argv) == 6 else {}
except ValueError:
    BASE = None
def _base_ok(k, v):
    # {path: {digest, manifests: {<root>/<MANIFESTS name>: sha256}}}
    root = k.rsplit('/', 1)[0] if '/' in k else ''
    names = {(root + '/' + n if root else n) for n in MANIFESTS}
    return (isinstance(k, str) and DEP_PATH_RE.match(k) and isinstance(v, dict) and set(v) == {'digest', 'manifests'} and isinstance(v['digest'], str)
            and HEX64.match(v['digest']) and isinstance(v['manifests'], dict)
            and all(p in names and isinstance(h, str) and HEX64.match(h) for p, h in v['manifests'].items()))
if not isinstance(BASE, dict) or not all(_base_ok(k, v) for k, v in BASE.items()):
    sys.exit('baseline is not a JSON object of dep paths to {digest, manifests}')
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
# 9.0.26 (#260): the ignored dep dirs to mount (none is mounted before the copy's checks below)
PICKS, _mounted, _skipped = dep_dirs(wt, tree, BASE)
scratch = os.path.join(os.path.realpath(os.path.dirname(os.path.realpath(wt))), 'scratch')
path = clean_path((wt, scratch))
UNSHARE = shutil.which('unshare', path=path)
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
if not UNSHARE or os.path.basename(os.path.realpath(UNSHARE)) != 'unshare':
    emit('not_run', 'no unshare on the trusted PATH: the suite runs only in its own PID and mount namespace')
try:
    _sc = subprocess.run(WRAP([sys.executable, '-I', '-S', '-c', '']), cwd='/', env={'PATH': path}, stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
    _why = None if _sc.returncode == 0 else 'exit %d: %s' % (_sc.returncode, _sc.stderr.decode('utf-8', 'replace').strip()[-200:])
except (OSError, subprocess.TimeoutExpired) as e:
    _why = str(e)[:200]
if _why:
    emit('not_run', 'unshare self-check failed (' + _why + '): the suite runs only in its own PID and mount namespace')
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
    # 9.0.26 (#260): the mount points; the copy, its digest and the mounts happen in the run's namespace (LAUNCH)
    mounts, _mounted, _skipped = dep_targets(tmp, PICKS, _mounted, _skipped)
    DEPS = dep_record([], _skipped + [{'path': m['path'], 'reason': 'mount_failed'} for m in _mounted])
    for n in REFUSED:
        os.symlink(shutil.which(n, path=_RAW_PATH) or shutil.which('false', path=_RAW_PATH) or '/bin/false', os.path.join(guard, n))
    late, code = False, None
    with tempfile.TemporaryFile() as out:
        try:
            # B1: the namespace prefix; argv (the REFUSED and PATH checks above ran on it) follows `--`. The group
            # leader is unshare; the run's init is its forked child, in the same process group
            subreaper()
            cenv = {k: v for k, v in dict(os.environ, **env_in, PATH=guard + ':' + path).items() if k not in SCRUB}
            # 9.0.26 (#260): the launcher reports its mounts as JSON on this pipe, and closes it before exec
            rfd, wfd = os.pipe()
            try:
                p = subprocess.Popen(WRAP(argv, mounts, wfd), cwd=tmp, env=cenv, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, preexec_fn=lift, start_new_session=True, pass_fds=(wfd,))
            finally:
                os.close(wfd)
        except OSError as e:
            emit('not_run', 'test_cmd did not start: ' + str(e)[:300])
        try:
            code = p.wait(timeout=DEADLINE)
        except subprocess.TimeoutExpired:
            late = True
        # design change B: the run's init (unshare's forked child) first, by its host pid, then the group
        for c in children(p.pid):
            try:
                os.kill(c, signal.SIGKILL)
            except OSError:
                pass
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            pass
        p.wait()
        # third review: no process of the test command's group may outlive the run (it could rewrite the
        # copy); killed again and probed for up to 5 s; still there, or no answer, is no record
        gone = None
        for _ in range(50):
            reap()
            try:
                os.killpg(p.pid, 0)
            except ProcessLookupError:
                gone = True
                break
            except OSError:
                break
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass
            time.sleep(0.1)
        out.seek(0)
        text = out.read().decode('utf-8', 'replace')
        os.set_blocking(rfd, False)
        try:
            ready = os.read(rfd, 1 << 16)
        except OSError:
            ready = b''
        os.close(rfd)
    try:
        _rep = json.loads(ready.decode('utf-8')) if ready else None
    except ValueError:
        _rep = None
    _ok = isinstance(_rep, dict) and set(_rep) == {str(i) for i in range(len(mounts))} and all(
        isinstance(v, list) and len(v) == 2 and (v == [True, None] or (v[0] is False and v[1] in DEP_REASONS)) for v in _rep.values())
    if mounts and not _ok:
        emit('not_run', 'a read-only dep mount failed in the run', None, late)
    if mounts:
        DEPS = dep_record([m for i, m in enumerate(_mounted) if _rep[str(i)][0]],
                          _skipped + [{'path': m['path'], 'reason': _rep[str(i)][1]} for i, m in enumerate(_mounted) if not _rep[str(i)][0]])
    if gone is not True:
        emit('not_run', 'a process of the test command is still alive after the run, or its group cannot be checked', None, late)
    if late:
        emit('not_run', 'the suite hit the %d s deadline' % DEADLINE, None, True, counts(text, runner(argv)))
    # 9.0.19 (#259 item 3): a run that did not start in the copy is no record, whatever its summary says
    got = counts(text, runner(argv))
    direct = direct_runner(argv)
    if did_not_start(text, code, direct):
        emit('not_run', NOT_STARTED, code)
    emit('ran', 'exit %d' % code, code, False, got)
finally:
    shutil.rmtree(guard, ignore_errors=True)
    if added:
        subprocess.run(G + fleet_git_c(wt) + ['worktree', 'remove', '--force', tmp], capture_output=True, stdin=subprocess.DEVNULL)
    shutil.rmtree(tmp, ignore_errors=True)
    subprocess.run(G + fleet_git_c(wt) + ['worktree', 'prune'], capture_output=True, stdin=subprocess.DEVNULL)
