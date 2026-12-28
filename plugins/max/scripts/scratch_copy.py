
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
import base64, hashlib, json, os, re, shutil, signal, subprocess, sys, tempfile
# fleet 7.3.0 (#54, L2189): the throwaway copy a role runs stubs, reverts, mutants and probes
# in, with fixed git arguments and no shell. The scratch dir is derived here from the
# worktree (<dirname(worktree)>/scratch, the fleet layout), never taken from the caller.
#   make <worktree> [<rev>]: a detached worktree <scratch>/copy-* (hooks off). No rev: at HEAD,
#     with every changed and untracked path of <worktree> copied in and every deleted path
#     deleted (the CURRENT working tree). A rev: that commit, nothing copied.
#     Prints {tmp, rev, copied, deleted, args}.
#   run <worktree> <tmp> <argv json> [<env json>]: argv with cwd <tmp> and env added; the
#     program's caps are lifted for the child; its process group dies at 540 s (car F, B-M1).
#     Prints {exit_code (null at the deadline), timed_out, tail, args}.
#   sandbox-run <worktree> <tmp> <argv json> [<env json>]: run, in a sandbox.py sandbox (8.1.0, #75; the
#     held-out runner): no network, HOME, the held-out store and the worktree hidden, the copy and the env's
#     private dirs a fresh overlay per run. No sandbox (no bwrap, a failed self-check, sandbox.py off its pin):
#     exit non-zero with "sandbox unavailable: ..." and nothing run.
#   patch <worktree> <tmp> <file> <old b64> <new b64>: replace the one occurrence of old by new
#     in <tmp>/<file> (a regular file). Prints {patched, args}. The judges have no Edit tool.
#   put <worktree> <tmp> <file> <data b64>: 9.0.20 (#252), a NEW file <tmp>/<file>, <file> under .fleet-probe/
#     (no dot segment, no symlink or file on the way, never an existing file, at most 64 KiB, at most 32 files).
#     Prints {put, args}. The real-tool probe's fixtures.
#   which <worktree> <names json>: 9.0.20 (#252), for 1 to 4 plain tool names, whether each resolves on the PATH a
#     sandbox-run child starts with (no env PATH); 9.0.27 (#264 N3): resolved inside that sandbox (sandbox.py at its
#     pin), so a PATH dir the sandbox hides or drops never counts; no sandbox: every tool false. Prints {tools: {name: bool}, args, program, digest}; the digest is the
#     sha256 of the canonical {program, tools, args}, which the workflow checks.
#   remove <worktree> <tmp>: worktree remove --force, then prune. Prints {removed, args}.
#   seal <worktree> <tree> <tmp> <specs json>: 9.0.28 (#263), once per copy and once per probe round, before any run.
#     The probe round is the workflow's own program step: the build_dir.py reset before the probe agent leaves exactly
#     <scratch>/build/<nonce>/tool-probe-r<m> (every later reset deletes it); its id is the sha256 (first 32 hex) of
#     "build/<nonce>/tool-probe-r<m>". No round is active: seal refuses. A FLEET_PROBE_ROUND the caller sets must name
#     the active round (else exit 2); it is never needed. The copy (its index at <tree>, which holds no
#     .fleet-probe or .fleet-probe.sealed) gives its .fleet-probe/ files, and one spec per fixture ({argv, expect}, in
#     fixture order: f1..fN) goes with them to a seal dir <scratch>/probe-seal-<sha256 over specs, files and tree>. The
#     seal state lives in the scratch dir (hidden in the sandbox), never in the copy: <scratch>/probe-sealed/<copy name>
#     and <scratch>/probe-round-<round>/seal name the seal. After it, put refuses in that copy and a second seal in the
#     round refuses; before it, run and sandbox-run refuse while the round has no seal, and in a copy that holds
#     .fleet-probe/. A run in a copy with no seal is recorded (<scratch>/probe-ran/<copy name>): seal refuses that copy. Prints {seal, fixtures, count, args, program, digest}: count is the number of
#     fixtures with an expect (EXPECT_KEYS).
#   compare <worktree> <rev> <tree> <seal> <round> <env json>: 9.0.28 (#263), the program-compared fixtures: the
#     round's seal must be <seal> and re-hash (tree included); a fresh copy at <rev> with <tree> read in, the sealed
#     files put back through dir fds (no symlink followed, no file overwritten), each fixture with an expect run once
#     through the sandbox-run checks and launch (COMPARE_EACH s each, COMPARE_ALL s in all; its files capped at
#     FSIZE_CAP, OUT_CAP bytes of each stream read), its exit code, stdout and stderr compared with the expect. The
#     output of the code under test never leaves this program: it prints {status, reason, seal, results, args, program,
#     digest}, results [{fixture: f<i>, result: match, mismatch, timeout, refused or no_spec, failed: [{key, index,
#     expected}]}]; expected is the sealed (probe-agent) value, or OUT_CAP for key output_size.
# 7.3.0 review (M1): run, patch and remove act only on a <tmp> that is a direct child
# copy-* of the derived scratch dir AND a worktree <worktree> registers.
TAIL = 6000
# 9.0.20 (#252): put writes the real-tool probe's fixtures under <tmp>/.fleet-probe/ only, each at most 64 KiB (an argv string stays under 128 KiB), at
# most 32 files; large inputs are built at run time by a driver script inside the sandbox
PUT_DIR = '.fleet-probe'
PUT_MAX = 64 * 1024
PUT_FILES = 32
# 9.0.28 (#263): the probe's reserved paths (never in a judged tree), the seal state and seal dirs under the scratch
# dir (never in the copy), the spec limits, and the compare's output caps
RESERVED_PATHS = ('.fleet-probe', '.fleet-probe.sealed')
SEAL_PREFIX = 'probe-seal-'
SEAL_STATE = 'probe-sealed'
ROUND_PREFIX = 'probe-round-'
OUT_CAP = 1 << 20
FSIZE_CAP = 64 << 20
SPEC_MAX = 5
ARGV_MAX = 64
ARG_MAX = 4096
EXPECT_KEYS = ('exit', 'stdout_contains', 'stdout_not_contains', 'stderr_empty')
EXPECT_LIST = 8
EXPECT_STR = 200
COMPARE_EACH = 100
COMPARE_ALL = 500
COMPARE_MIN = 3
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false']
# no terraform-family program anywhere in argv (a wrapper such as timeout or env is no way
# around it), and no shell given a command string
REFUSED = {'terraform', 'tofu', 'tfp', 'terragrunt', 'digger', 'atlantis'}
SHELLS = {'sh', 'bash', 'zsh', 'dash', 'ksh'}
SANDBOX_SHA256 = '4482a811650c97dd3f20f486329e2397893054324110fcdf75ac4a4c064d223b'
SBX = os.path.join(os.path.dirname(os.path.realpath(__file__)), 'sandbox.py')
os.environ['GIT_TERMINAL_PROMPT'] = '0'
def emit(out):
    out['program'] = _PROG
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
def git(cwd, *a, env=None, check=True):
    r = subprocess.run(G + fleet_git_c(cwd) + list(a), capture_output=True, env=env)
    if check and r.returncode != 0:
        sys.exit(r.stderr.decode('utf-8', 'replace')[-2000:] or 'git ' + ' '.join(a[:2]) + ' failed')
    return r
def common_dir(wt):
    # 8.10.29 (#221): the common git dir, read through the bound git (fleet_git_c: --git-dir=<checked dir>), for the
    # spec's "common" field: sandbox.py runs no git of its own, so it never reads <worktree>/.git a second time
    r = subprocess.run(['git', '-c', 'core.fsmonitor=false', *fleet_git_c(wt), 'rev-parse', '--path-format=absolute', '--git-common-dir'], capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    p = r.stdout.decode('utf-8', 'surrogateescape').strip()
    if r.returncode != 0 or not os.path.isabs(p) or not os.path.isdir(p):
        sys.exit('sandbox unavailable: no git common dir for the worktree')
    return os.path.realpath(p)
def scratch_of(wt):
    if not os.path.isabs(wt) or not os.path.isdir(wt):
        sys.exit('bad worktree: ' + wt)
    fleet_gitdir(wt)
    return os.path.join(os.path.realpath(os.path.dirname(os.path.realpath(wt))), 'scratch')
def copy_of(wt, tmp):
    # <tmp>: a direct child copy-* of the derived scratch dir, registered as a worktree of <wt>
    s = scratch_of(wt)
    t = os.path.realpath(tmp)
    if not os.path.isabs(tmp) or os.path.dirname(t) != s or not os.path.basename(t).startswith('copy-') or not os.path.isdir(t):
        sys.exit('refusing a copy that is not ' + s + '/copy-*: ' + tmp)
    reg = set()
    for line in git(wt, 'worktree', 'list', '--porcelain', '-z').stdout.split(b'\0'):
        if line.startswith(b'worktree '):
            reg.add(os.path.realpath(line[9:].decode('utf-8', 'replace')))
    if t not in reg:
        sys.exit('refusing a copy no worktree of ' + wt + ' registers: ' + tmp)
    return t
def names(b):
    return [x.decode('utf-8', 'replace') for x in b.split(b'\0') if x]
# 9.0.28 (#263): the checks and the launch of run and sandbox-run, as functions: compare runs the sealed fixtures
# through the same ones. A check that refuses raises Refuse; run and sandbox-run exit with its text, as before.
class Refuse(Exception):
    pass
def sandbox_pinned():
    try:
        with open(SBX, 'rb') as fh:
            return hashlib.sha256(fh.read()).hexdigest() == SANDBOX_SHA256
    except OSError:
        return False
def checked_path(wt, argv, env):
    # the PATH a child of argv gets (env's PATH popped); raises Refuse
    # an env PATH (test_cmd.env, a venv's bin) goes first, then this program's PATH; its
    # entries must be absolute (a relative one would resolve against the copy).
    # The primary guard (security review): the child's PATH lookup of a terraform-family
    # name resolves exactly as the agent PATH does (the nix shim path_check verified, or
    # nothing), so an env PATH dir that holds such a name is refused.
    path = _RAW_PATH
    if 'PATH' in env:
        ents = [e for e in env.pop('PATH').split(':') if e]
        if not all(os.path.isabs(e) for e in ents):
            raise Refuse('refusing a relative PATH entry in env')
        bad = [os.path.join(e, n) for e in ents for n in sorted(REFUSED) if os.path.lexists(os.path.join(e, n))]
        if bad:
            raise Refuse('refusing an env PATH dir that holds ' + ', '.join(bad) + ' (it would shadow the agent PATH)')
        path = ':'.join(ents + ([_RAW_PATH] if _RAW_PATH else []))
    if any(shutil.which(n, path=path) != shutil.which(n, path=_RAW_PATH) for n in REFUSED):
        raise Refuse('refusing a PATH that resolves a terraform-family name differently from the agent PATH')
    # defense in depth only: argv forms that run a program string inline. Only the options
    # before the program's first operand count (a script's or module's own args do not; a shell: all).
    VAL = {'python': ('-W', '-X', '-Q'), 'node': ('-r', '--require', '--import', '--loader'), 'git': ('-c', '-C', '--config-env', '--git-dir', '--work-tree', '--namespace'), 'env': ('-u', '--unset', '-C', '--chdir')}
    # 7.4.0 (#70): more value-taking options; the scan with the old table runs too (either refuses)
    VAL2 = dict(VAL, python=VAL['python'] + ('--check-hash-based-pycs',), node=VAL['node'] + ('-C', '--conditions', '--title', '--input-type'), perl=('-I', '-r'), ruby=('-I', '-r'))
    def lead(rest, kind, val=VAL):
        # [(option, value or None)] up to the first operand; python stops at -m
        out, k = [], 0
        while k < len(rest) and rest[k].startswith('-') and rest[k] != '--':
            o = rest[k]
            if kind == 'python' and o == '-m':
                break
            v = rest[k + 1] if o in val.get(kind, ()) and k + 1 < len(rest) else None
            out.append((o, v))
            k += 2 if v is not None else 1
        if kind == 'env':
            # env NAME=VALUE ... before the command
            while k < len(rest) and '=' in rest[k] and not rest[k].startswith('-'):
                k += 1
        return out
    def cluster(x, letters):
        return re.fullmatch(r'-[A-Za-z]*[' + letters + r'][A-Za-z]*', x) is not None
    for i, a in enumerate(argv):
        b, rest = os.path.basename(a), argv[i + 1:]
        if b in REFUSED:
            raise Refuse('refusing ' + b + ' (no terraform-family program runs here)')
        py = re.fullmatch(r'python[0-9.]*', b) is not None
        kind = 'sh' if b in SHELLS else 'python' if py else 'node' if b in ('node', 'nodejs') else b
        opts = lead(rest, kind) + lead(rest, kind, VAL2) if kind in ('python', 'node', 'perl', 'ruby', 'env', 'git') else []
        if kind == 'sh':
            # 7.4.0 (#70): a shell's whole argv (+O/+o and value options no longer end the scan)
            opts = [(x, None) for x in rest]
        inline = (
            (kind in ('sh', 'python') and any(cluster(o, 'c') for o, v in opts))
            or (kind == 'node' and any(cluster(o, 'ep') or o.split('=')[0] in ('--eval', '--print') for o, v in opts))
            or (kind == 'perl' and any(cluster(o, 'eE') for o, v in opts))
            or (kind == 'ruby' and any(cluster(o, 'e') for o, v in opts))
            or (kind == 'env' and any(cluster(o, 'S') or o.startswith('--split-string') for o, v in opts))
            or (kind == 'git' and any(re.match(r'(-c)?alias\.', (v or o).lower()) or (o.startswith('--config-env') and 'alias.' in (v or o).lower()) for o, v in opts))
        )
        if inline:
            raise Refuse('refusing ' + b + ' with an inline program string (run an argv list or a script file)')
    exe = shutil.which(argv[0], path=path)
    if exe and os.path.basename(os.path.realpath(exe)) in REFUSED:
        raise Refuse('refusing ' + argv[0] + ': it resolves to ' + os.path.realpath(exe))
    return path
def launch(sandboxed, wt, tmp, argv, env, path, deadline, split=False, cap=None):
    # (exit code, None at the deadline; timed out; the output (stdout and stderr, or stdout alone when split); stderr
    # when split; why the sandbox did not start, or None). 9.0.28 (#263): cap: the child (and every file it writes) is
    # held under FSIZE_CAP, and at most cap + 1 bytes of each stream are read
    # a guard dir goes first: one link per terraform-family name to what the agent PATH
    # resolves it to (the shim), else to false, so a file the child writes into an env PATH
    # dir later (a venv bin) never shadows it
    guard = tempfile.mkdtemp(prefix='guard-', dir=scratch_of(wt))
    stop = shutil.which('false', path=_RAW_PATH) or '/bin/false'
    for n in REFUSED:
        os.symlink(shutil.which(n, path=_RAW_PATH) or stop, os.path.join(guard, n))
    path = guard + (':' + path if path else '')
    def lift():
        # the repo's own commands are not bound by this program's caps
        for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
            _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
        if cap is not None:
            h = _r.getrlimit(_r.RLIMIT_FSIZE)[1]
            v = FSIZE_CAP if h == _r.RLIM_INFINITY else min(FSIZE_CAP, h)
            _r.setrlimit(_r.RLIMIT_FSIZE, (v, v))
    late, over = False, False
    cmd, why, err = argv, None, ''
    if sandboxed:
        # the spec and the result in a private dir of the scratch dir (hidden in the sandbox)
        sd = tempfile.mkdtemp(prefix='sbx-', dir=scratch_of(wt))
        res = os.path.join(sd, 'res.json')
        with open(os.path.join(sd, 'spec.json'), 'w') as fh:
            json.dump({'worktree': wt, 'common': common_dir(wt), 'cwd': tmp, 'copy': tmp, 'argv': argv, 'env': dict(os.environ, **env, PATH=path), 'git': True, 'check': True, 'result': res}, fh)
        cmd = [sys.executable, '-I', SBX, 'run', os.path.join(sd, 'spec.json')]
    try:
        with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as eout:
            p = subprocess.Popen(cmd, cwd=tmp, env=dict(os.environ, **env, PATH=path) if cmd is argv else os.environ, stdin=subprocess.DEVNULL, stdout=out, stderr=eout if split else subprocess.STDOUT, preexec_fn=lift, start_new_session=True)
            try:
                code = p.wait(timeout=deadline)
            except subprocess.TimeoutExpired:
                late, code = True, None
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass
            p.wait()
            out.seek(0)
            # 9.0.28 (security review of 94db263): the cap is on bytes, decided before decoding (a multi-byte output
            # has fewer characters than bytes)
            raw = out.read() if cap is None else out.read(cap + 1)
            eout.seek(0)
            eraw = eout.read() if cap is None else eout.read(cap + 1)
            over = cap is not None and (len(raw) > cap or len(eraw) > cap)
            text, err = raw.decode('utf-8', 'replace'), eraw.decode('utf-8', 'replace')
        if cmd is not argv and not late:
            try:
                with open(res) as fh:
                    r = json.load(fh)
            except (OSError, ValueError):
                r = {'started': False, 'reason': 'sandbox.py gave no result (exit %s)' % code}
            why = None if r.get('started') else str(r.get('reason'))
            code = r.get('exit')
    except OSError as e:
        code, text = 127, str(e)
    finally:
        shutil.rmtree(guard, ignore_errors=True)
        if cmd is not argv:
            shutil.rmtree(sd, ignore_errors=True)
    return code, late, text, err, why, over
# 9.0.28 (#263): one fixture spec, or the reason it is off the schema
def spec_problem(x):
    if not isinstance(x, dict) or set(x) != {'argv', 'expect'}:
        return 'a spec is {argv, expect}'
    a = x['argv']
    if not isinstance(a, list) or not 1 <= len(a) <= ARGV_MAX or not all(isinstance(v, str) and 0 < len(v) <= ARG_MAX for v in a):
        return 'argv is a list of 1 to %d non-empty strings of at most %d characters' % (ARGV_MAX, ARG_MAX)
    e = x['expect']
    if e is None:
        return None
    if not isinstance(e, dict) or not e or not set(e) <= set(EXPECT_KEYS):
        return 'expect is null or an object of ' + ', '.join(EXPECT_KEYS)
    if 'exit' in e and not (e['exit'] in ('zero', 'nonzero') or (type(e['exit']) is int and 0 <= e['exit'] <= 255)):
        return 'expect.exit is an int 0..255, "zero" or "nonzero"'
    for k in ('stdout_contains', 'stdout_not_contains'):
        if k in e and not (isinstance(e[k], list) and 1 <= len(e[k]) <= EXPECT_LIST and all(isinstance(v, str) and 0 < len(v) <= EXPECT_STR for v in e[k])):
            return 'expect.%s is a list of 1 to %d non-empty strings of at most %d characters' % (k, EXPECT_LIST, EXPECT_STR)
    if 'stderr_empty' in e and type(e['stderr_empty']) is not bool:
        return 'expect.stderr_empty is a boolean'
    return None
def seal_digest(specs, files, tree):
    # files: {relative path under .fleet-probe/: sha256 of its bytes}; tree: the judged tree the fixtures ran on
    return hashlib.sha256(json.dumps({'specs': specs, 'files': files, 'tree': tree}, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
def round_tok(scratch):
    # 9.0.28 (security review of 94db263): the active probe round, as the workflow's build_dir.py reset left it (no
    # caller variable): the build dirs named tool-probe-r<m> under <scratch>/build/<nonce>/ (a later reset deletes the
    # whole build root). None: no probe round. A FLEET_PROBE_ROUND that is malformed or names another round exits 2.
    hits = []
    b = os.path.join(scratch, 'build')
    if os.path.isdir(b) and not os.path.islink(b):
        for n in sorted(os.listdir(b)):
            d = os.path.join(b, n)
            if os.path.islink(d) or not os.path.isdir(d):
                continue
            for k in sorted(os.listdir(d)):
                if re.fullmatch(r'tool-probe-r[A-Za-z0-9]+', k):
                    hits.append('build/' + n + '/' + k)
    tok = hashlib.sha256('\n'.join(hits).encode('utf-8', 'surrogateescape')).hexdigest()[:32] if hits else None
    if 'FLEET_PROBE_ROUND' in os.environ:
        t = os.environ['FLEET_PROBE_ROUND']
        if not re.fullmatch(r'[0-9a-f]{32}', t) or t != tok:
            sys.stderr.write('FLEET_PROBE_ROUND is malformed or names no active probe round\n')
            sys.exit(2)
    return tok
RAN_STATE = 'probe-ran'
def ran_record(scratch, tmp):
    # a run in a copy with no seal: that copy can never be sealed
    try:
        os.makedirs(os.path.join(scratch, RAN_STATE), exist_ok=True)
        fd = os.open(os.path.join(scratch, RAN_STATE, os.path.basename(tmp)), os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444)
        os.close(fd)
    except FileExistsError:
        pass
    except OSError:
        sys.exit('refusing a run: the run record could not be written')
def state_read(f, scratch):
    # the seal a state file names: a regular file holding one sha256 whose seal dir exists (not a link); else None
    try:
        if os.path.islink(f) or not os.path.isfile(f):
            return None
        with open(f) as fh:
            v = fh.read(80).strip()
    except OSError:
        return None
    d = os.path.join(scratch, SEAL_PREFIX + v)
    return v if re.fullmatch(r'[0-9a-f]{64}', v) and os.path.isdir(d) and not os.path.islink(d) else None
def copy_sealed(scratch, tmp):
    return state_read(os.path.join(scratch, SEAL_STATE, os.path.basename(tmp)), scratch)
def round_sealed(scratch, tok):
    return state_read(os.path.join(scratch, ROUND_PREFIX + tok, 'seal'), scratch)
def state_write(f, seal):
    # a new state file only (O_EXCL, no link followed); False when it exists
    try:
        fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o444)
    except FileExistsError:
        return False
    with os.fdopen(fd, 'w') as fh:
        fh.write(seal + '\n')
    return True
def tree_reserved(wt, tree):
    # does the judged tree hold a path the probe reserves (fail closed: a git error says yes)
    r = subprocess.run(G + fleet_git_c(wt) + ['ls-tree', '--name-only', tree, '--'] + list(RESERVED_PATHS), capture_output=True, stdin=subprocess.DEVNULL)
    return r.returncode != 0 or bool(r.stdout.strip())
def restore_new(tmp, rel, data):
    # a NEW file <tmp>/.fleet-probe/<rel>, every dir walked with a dir fd opened O_NOFOLLOW and the file created
    # O_EXCL|O_NOFOLLOW, as put does: a symlink or an existing file on the way raises OSError
    segs = [PUT_DIR] + rel.split('/')
    if any(x in ('', '.', '..') for x in segs):
        raise OSError('bad path')
    walk = []
    try:
        fd = os.open(tmp, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        walk.append(fd)
        for x in segs[:-1]:
            try:
                os.mkdir(x, 0o755, dir_fd=fd)
            except FileExistsError:
                pass
            fd = os.open(x, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            walk.append(fd)
        ffd = os.open(segs[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644, dir_fd=fd)
        with os.fdopen(ffd, 'wb') as fh:
            fh.write(data)
    finally:
        for x in walk:
            os.close(x)
def tree_files(top):
    # {relative path: bytes} of the regular files under top (a symlink or anything else: ValueError)
    out = {}
    if not os.path.lexists(top):
        return out
    if os.path.islink(top) or not os.path.isdir(top):
        raise ValueError('not a dir')
    for d, ds, fs in os.walk(top):
        for n in ds:
            if os.path.islink(os.path.join(d, n)):
                raise ValueError('a symlink')
        for n in fs:
            f = os.path.join(d, n)
            if os.path.islink(f) or not os.path.isfile(f):
                raise ValueError('not a regular file')
            # review of #225: a file over PUT_MAX or more than PUT_FILES files is refused, never cut
            if len(out) >= PUT_FILES:
                raise ValueError('too many files')
            with open(f, 'rb') as fh:
                data = fh.read(PUT_MAX + 1)
            if len(data) > PUT_MAX:
                raise ValueError('a file over the size cap')
            out[os.path.relpath(f, top)] = data
    return out
mode = sys.argv[1] if len(sys.argv) > 1 else ''
args = sys.argv[2:]
if mode == 'make' and len(args) in (1, 2):
    wt = args[0]
    scratch = scratch_of(wt)
    rev = args[1] if len(args) == 2 else 'HEAD'
    if rev.startswith('-'):
        sys.exit('bad rev: ' + rev)
    os.makedirs(scratch, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='copy-', dir=scratch)
    git(wt, 'worktree', 'add', '--detach', tmp, rev + '^{commit}')
    copied, deleted = [], []
    if len(args) == 1:
        # the working tree in a temporary index: changed and untracked paths (ignored ones not)
        fd, idx = tempfile.mkstemp(dir=scratch)
        os.close(fd)
        try:
            env = dict(os.environ, GIT_INDEX_FILE=idx)
            git(wt, 'read-tree', 'HEAD', env=env)
            git(wt, 'add', '-A', env=env)
            tree = git(wt, 'write-tree', env=env).stdout.decode().strip()
        finally:
            os.unlink(idx)
        out = names(git(wt, 'diff-tree', '--ignore-submodules=none', '-r', '-z', '--name-status', '--no-renames', 'HEAD^{tree}', tree).stdout)
        rt = os.path.realpath(tmp)
        for k in range(0, len(out) - 1, 2):
            st, p = out[k], out[k + 1]
            dst = os.path.join(tmp, p)
            d = os.path.realpath(os.path.dirname(dst))
            if d != rt and not d.startswith(rt + os.sep):
                sys.exit('refusing a path outside the copy: ' + p)
            if st == 'D':
                if os.path.lexists(dst):
                    os.unlink(dst)
                deleted.append(p)
                continue
            src = os.path.join(wt, p)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if os.path.lexists(dst):
                os.unlink(dst)
            if os.path.islink(src):
                os.symlink(os.readlink(src), dst)
            else:
                shutil.copy2(src, dst)
            copied.append(p)
    emit({'tmp': tmp, 'rev': rev, 'copied': sorted(copied), 'deleted': sorted(deleted), 'args': args})
elif mode in ('run', 'sandbox-run') and len(args) in (3, 4):
    tmp = copy_of(args[0], args[1])
    # 9.0.28 (#263): in a probe round nothing runs before the round's seal, and a copy that holds probe fixtures runs
    # only after its own seal, so the expected results are bound before any output of the code under test exists. The
    # seal state is in the scratch dir, never in the copy (the judged tree cannot fake it)
    # security review of 94db263: the round comes from the workflow's build dir (no caller variable), and the copy check
    # holds for run and sandbox-run alike
    scratch = scratch_of(args[0])
    tok = round_tok(scratch)
    if tok and not round_sealed(scratch, tok):
        sys.exit('refusing a probe run before the seal: run seal first')
    sealed = copy_sealed(scratch, tmp)
    if os.path.lexists(os.path.join(tmp, PUT_DIR)) and not sealed:
        sys.exit('refusing a probe run before the seal: run seal first')
    if mode == 'sandbox-run' and not sandbox_pinned():
        sys.exit('sandbox unavailable: sandbox.py does not hash to its pinned sha256')
    if not sealed:
        ran_record(scratch, tmp)
    try:
        argv = json.loads(args[2])
        env = json.loads(args[3]) if len(args) == 4 else {}
    except ValueError:
        argv, env = None, None
    if not isinstance(argv, list) or not argv or not all(isinstance(x, str) for x in argv):
        sys.exit('argv is not a non-empty JSON list of strings')
    if not isinstance(env, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
        sys.exit('env is not a JSON object of strings')
    try:
        path = checked_path(args[0], argv, env)
    except Refuse as e:
        sys.exit(str(e))
    # car F (B-M1): the child's whole process group dies at the deadline (540 s, under the role's 600 s Bash
    # call): exit_code null, timed_out true, never a test failure
    _dl = os.environ.get('FLEET_SCRATCH_RUN_DEADLINE') or ''
    DEADLINE = min(540, int(_dl)) if re.match(r'^[1-9][0-9]{0,3}$', _dl) else 540
    code, late, text, _, why, _ = launch(mode == 'sandbox-run', args[0], tmp, argv, env, path, DEADLINE)
    if why:
        sys.exit('sandbox unavailable: ' + why)
    emit({'exit_code': code, 'timed_out': late, 'tail': text[-TAIL:], 'args': args})
elif mode == 'patch' and len(args) == 5:
    tmp = copy_of(args[0], args[1])
    rel = args[2]
    try:
        old = base64.b64decode(args[3], validate=True)
        new = base64.b64decode(args[4], validate=True)
    except ValueError:
        sys.exit('old and new must be base64')
    if not old:
        sys.exit('old is empty')
    f = os.path.join(tmp, rel)
    real = os.path.realpath(f)
    if os.path.isabs(rel) or not real.startswith(tmp + os.sep) or os.path.islink(f) or not os.path.isfile(f):
        sys.exit('refusing a file that is not a regular file inside the copy: ' + rel)
    with open(real, 'rb') as fh:
        data = fh.read()
    n = data.count(old)
    if n != 1:
        sys.exit('old occurs %d times in %s (needs exactly 1)' % (n, rel))
    with open(real, 'wb') as fh:
        fh.write(data.replace(old, new, 1))
    emit({'patched': rel, 'args': args[:3]})
elif mode == 'remove' and len(args) == 2:
    wt, tmp = args[0], copy_of(args[0], args[1])
    git(wt, 'worktree', 'remove', '--force', tmp, check=False)
    shutil.rmtree(tmp, ignore_errors=True)
    git(wt, 'worktree', 'prune', check=False)
    emit({'removed': not os.path.lexists(tmp), 'args': args})
elif mode == 'put' and len(args) == 4:
    # 9.0.20 (#252): a new fixture file of the real-tool probe, under <tmp>/.fleet-probe/ only
    tmp = copy_of(args[0], args[1])
    # 9.0.28 (#263): no fixture file changes after the seal (its state is in the scratch dir)
    if copy_sealed(scratch_of(args[0]), tmp):
        sys.exit('refusing a fixture after the seal')
    rel = args[2]
    segs = rel.split('/')
    if os.path.isabs(rel) or len(segs) < 2 or segs[0] != PUT_DIR:
        sys.exit('refusing a fixture path that is not under ' + PUT_DIR + '/: ' + rel)
    if any(x in ('', '.', '..') for x in segs):
        sys.exit('refusing a fixture path with an empty or dot segment: ' + rel)
    try:
        data = base64.b64decode(args[3], validate=True)
    except ValueError:
        sys.exit('data must be base64')
    if len(data) > PUT_MAX:
        sys.exit('refusing a fixture over %d bytes: %s' % (PUT_MAX, rel))
    # 9.0.27 (#264 N7): every check and every mkdir goes through a dir fd opened with O_NOFOLLOW, from <tmp> down, so no
    # dir is made or entered before it is checked, and a symlink swapped in on the way is refused (no TOCTOU window)
    walk = []
    try:
        fd = os.open(tmp, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        walk.append(fd)
        for x in segs[:-1]:
            try:
                os.mkdir(x, 0o755, dir_fd=fd)
            except FileExistsError:
                pass
            fd = os.open(x, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            walk.append(fd)
        pd = os.path.join(tmp, PUT_DIR)
        n = sum(len(fs) for _, _, fs in os.walk(pd)) if os.path.isdir(pd) and not os.path.islink(pd) else 0
        if n >= PUT_FILES:
            sys.exit('refusing a fixture: %d files under %s/ already' % (n, PUT_DIR))
        try:
            ffd = os.open(segs[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644, dir_fd=fd)
        except FileExistsError:
            sys.exit('refusing a fixture that exists: ' + rel)
        # the modes are 0755 and 0644 under the umask, as before: a wrapped tool that runs as another uid can read them.
        # A write error (ENOSPC, EFBIG) is reported as one, and the partial file goes
        try:
            with os.fdopen(ffd, 'wb') as fh:
                fh.write(data)
        except OSError as e:
            try:
                os.unlink(segs[-1], dir_fd=fd)
            except OSError:
                pass
            sys.exit('fixture write failed: %s: %s' % (rel, e.strerror or e))
    except OSError:
        sys.exit('refusing a fixture path through a symlink or a file: ' + rel)
    finally:
        for x in walk:
            os.close(x)
    emit({'put': rel, 'args': args[:3]})
elif mode == 'which' and len(args) == 2:
    # 9.0.20 (#252): is each tool name on the PATH a sandbox-run child starts with (no env PATH); the workflow
    # checks the digest, so the probe agent's word never decides whether a tool is there
    scratch_of(args[0])
    try:
        want = json.loads(args[1])
    except ValueError:
        want = None
    if not isinstance(want, list) or not 1 <= len(want) <= 4 or not all(isinstance(x, str) and re.match(r'^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$', x) for x in want):
        sys.exit('names must be a JSON list of 1 to 4 plain tool names')
    # 9.0.27 (#264 N3): resolved INSIDE the sandbox a sandbox-run child gets (sandbox.py at its pin, the same spec fields,
    # PATH = this program's PATH), so a dir sandbox.py hides or drops never counts. sandbox.py off its pin, no bwrap, a
    # failed self-check, a timeout or any answer off its shape: every tool is false (fail closed: the probe is not_run)
    out = {'tools': {n: False for n in want}, 'args': args, 'program': _PROG}
    try:
        with open(SBX, 'rb') as fh:
            pinned = hashlib.sha256(fh.read()).hexdigest() == SANDBOX_SHA256
    except OSError:
        pinned = False
    if pinned:
        os.makedirs(scratch_of(args[0]), exist_ok=True)
        sd = tempfile.mkdtemp(prefix='sbx-', dir=scratch_of(args[0]))
        def lift():
            # as sandbox-run: the sandbox and the child are not bound by this program's caps
            for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
                _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
        try:
            res = os.path.join(sd, 'res.json')
            py = os.path.realpath(sys.executable)
            # the snippet sees only the tool names; it prints one JSON object of booleans
            snip = 'import json,shutil,sys\nprint(json.dumps({n: shutil.which(n) is not None for n in json.loads(sys.argv[1])}))'
            with open(os.path.join(sd, 'spec.json'), 'w') as fh:
                json.dump({'worktree': args[0], 'common': common_dir(args[0]), 'cwd': '/', 'argv': [py, '-I', '-S', '-c', snip, json.dumps(want)], 'env': dict(os.environ, PATH=_RAW_PATH), 'git': False, 'check': True, 'result': res}, fh)
            p = subprocess.run([sys.executable, '-I', SBX, 'run', os.path.join(sd, 'spec.json')], cwd='/', stdin=subprocess.DEVNULL, capture_output=True, timeout=120, preexec_fn=lift)
            with open(res) as fh:
                r = json.load(fh)
            lines = [x for x in p.stdout.decode('utf-8', 'replace').splitlines() if x.strip()]
            got = json.loads(lines[-1]) if lines else None
            if r.get('started') is True and r.get('exit') == 0 and isinstance(got, dict) and sorted(got) == sorted(want) and all(v is True or v is False for v in got.values()):
                out['tools'] = {n: got[n] for n in want}
        except (OSError, ValueError, subprocess.SubprocessError, SystemExit):
            pass
        finally:
            shutil.rmtree(sd, ignore_errors=True)
    out['digest'] = hashlib.sha256(json.dumps({'program': _PROG, 'tools': out['tools'], 'args': args}, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)
elif mode == 'seal' and len(args) == 4:
    wt, tree = args[0], args[1]
    tmp = copy_of(wt, args[2])
    scratch = scratch_of(wt)
    if not re.fullmatch(r'[0-9a-f]{7,64}', tree):
        sys.exit('tree must be an object id')
    try:
        specs = json.loads(args[3])
    except ValueError:
        specs = None
    if not isinstance(specs, list) or not 1 <= len(specs) <= SPEC_MAX:
        sys.exit('specs must be a JSON list of 1 to %d fixture specs' % SPEC_MAX)
    for i, x in enumerate(specs):
        why = spec_problem(x)
        if why:
            sys.exit('spec %d: %s' % (i + 1, why))
    if tree_reserved(wt, tree):
        sys.exit('refusing a seal: the judged tree holds ' + ' or '.join(RESERVED_PATHS))
    if subprocess.run(G + ['-C', tmp, 'diff-index', '--cached', '--quiet', tree], capture_output=True, stdin=subprocess.DEVNULL).returncode != 0:
        sys.exit('refusing a seal: the copy does not hold the judged tree')
    if copy_sealed(scratch, tmp):
        sys.exit('refusing a second seal of this copy')
    # security review of 94db263: no seal outside a probe round, and none of a copy in which anything already ran
    if os.path.lexists(os.path.join(scratch, RAN_STATE, os.path.basename(tmp))):
        sys.exit('refusing a seal: something already ran in this copy')
    tok = round_tok(scratch)
    if not tok:
        sys.exit('refusing a seal: no probe round is active')
    try:
        files = tree_files(os.path.join(tmp, PUT_DIR))
    except (OSError, ValueError):
        sys.exit('refusing a seal: ' + PUT_DIR + '/ holds something other than regular files')
    try:
        os.mkdir(os.path.join(scratch, ROUND_PREFIX + tok), 0o755)
    except FileExistsError:
        sys.exit('refusing a second seal in this probe round')
    hashes = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
    seal = seal_digest(specs, hashes, tree)
    dest = os.path.join(scratch, SEAL_PREFIX + seal)
    if not os.path.isdir(dest):
        stage = tempfile.mkdtemp(prefix='.seal-', dir=scratch)
        for k, v in files.items():
            os.makedirs(os.path.dirname(os.path.join(stage, 'files', k)), exist_ok=True)
            with open(os.path.join(stage, 'files', k), 'wb') as fh:
                fh.write(v)
        with open(os.path.join(stage, 'specs.json'), 'w') as fh:
            json.dump(specs, fh, sort_keys=True, ensure_ascii=False)
        with open(os.path.join(stage, 'tree'), 'w') as fh:
            fh.write(tree + '\n')
        try:
            os.rename(stage, dest)
        except OSError:
            shutil.rmtree(stage, ignore_errors=True)
            if not os.path.isdir(dest):
                sys.exit('the seal dir could not be written')
    # the state last, in the scratch dir: a copy (and a round) is sealed only when its seal dir is there
    os.makedirs(os.path.join(scratch, SEAL_STATE), exist_ok=True)
    if not state_write(os.path.join(scratch, SEAL_STATE, os.path.basename(tmp)), seal):
        sys.exit('refusing a second seal of this copy')
    if not state_write(os.path.join(scratch, ROUND_PREFIX + tok, 'seal'), seal):
        sys.exit('refusing a second seal in this probe round')
    out = {'seal': seal, 'fixtures': len(specs), 'count': sum(1 for x in specs if x['expect'] is not None), 'args': [wt, tree, tmp]}
    out['digest'] = hashlib.sha256(json.dumps(dict(out, program=_PROG), sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
    emit(out)
elif mode == 'compare' and len(args) == 6:
    # 9.0.28 (#263): the program-compared fixtures. Nothing the code under test writes is printed: only the fixture
    # ids, fixed result words, the expectation key and index that failed, and the sealed expected value
    wt, rev, tree, seal, tok = args[0], args[1], args[2], args[3], args[4]
    scratch = scratch_of(wt)
    out = {'status': 'not_run', 'reason': None, 'seal': seal, 'results': [], 'args': args}
    def done(reason=None, status='not_run'):
        out['status'], out['reason'] = status, reason
        out['digest'] = hashlib.sha256(json.dumps({k: out[k] for k in ('status', 'reason', 'seal', 'results', 'args')} | {'program': _PROG}, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
        emit(out)
    try:
        env = json.loads(args[5])
    except ValueError:
        env = None
    if not isinstance(env, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
        sys.exit('env is not a JSON object of strings')
    if not re.fullmatch(r'[0-9a-f]{64}', seal) or not re.fullmatch(r'[0-9a-f]{32}', tok) or not re.fullmatch(r'[0-9a-f]{7,64}', rev) or not re.fullmatch(r'[0-9a-f]{7,64}', tree):
        sys.exit('rev, tree, seal and round must be object ids, a sha256 and a round id')
    # the first seal of the probe round is the one compared (a later seal, of any copy, is refused or ignored)
    if round_sealed(scratch, tok) != seal:
        done('the seal is not the seal of the probe round')
    sd = os.path.join(scratch, SEAL_PREFIX + seal)
    try:
        if os.path.islink(sd) or not os.path.isdir(sd):
            raise ValueError('no seal')
        with open(os.path.join(sd, 'specs.json'), 'rb') as fh:
            specs = json.loads(fh.read(1 << 20))
        with open(os.path.join(sd, 'tree'), 'rb') as fh:
            stree = fh.read(80).decode('ascii', 'replace').strip()
        files = tree_files(os.path.join(sd, 'files'))
        ok = isinstance(specs, list) and 1 <= len(specs) <= SPEC_MAX and not any(spec_problem(x) for x in specs) and stree == tree
        if not ok or seal_digest(specs, {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}, stree) != seal:
            raise ValueError('changed')
    except (OSError, ValueError):
        done('the seal is missing or changed')
    out['results'] = [{'fixture': 'f%d' % (i + 1), 'result': 'no_spec', 'failed': []} for i in range(len(specs))]
    if sum(1 for x in specs if x['expect'] is not None) < COMPARE_MIN:
        done('fewer than %d fixtures have an expected result' % COMPARE_MIN)
    if tree_reserved(wt, tree):
        done('the judged tree holds a reserved probe path')
    if not sandbox_pinned():
        done('sandbox unavailable')
    os.makedirs(scratch, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='copy-', dir=scratch)
    why_not = None
    try:
        ok = git(wt, 'worktree', 'add', '--detach', tmp, rev + '^{commit}', check=False).returncode == 0
        ok = ok and subprocess.run(G + ['-C', tmp, 'read-tree', '-u', '--reset', tree], capture_output=True, stdin=subprocess.DEVNULL).returncode == 0
        if not ok:
            why_not = 'the copy of the judged tree could not be made'
        else:
            for k, v in files.items():
                restore_new(tmp, k, v)
            left = COMPARE_ALL
            for i, x in enumerate(specs):
                e = x['expect']
                r = out['results'][i]
                if e is None:
                    continue
                if left <= 0:
                    r['result'] = 'timeout'
                    continue
                env1 = dict(env)
                try:
                    path = checked_path(wt, list(x['argv']), env1)
                except Refuse:
                    r['result'] = 'refused'
                    continue
                import time as _t
                t0 = _t.monotonic()
                over = {'key': 'output_size', 'index': None, 'expected': OUT_CAP}
                try:
                    code, late, text, err, why, big = launch(True, wt, tmp, list(x['argv']), env1, path, min(COMPARE_EACH, left), split=True, cap=OUT_CAP)
                except MemoryError:
                    # an output this program cannot hold is a mismatch of that fixture (never a not_run of the rest)
                    left -= int(_t.monotonic() - t0) + 1
                    r['result'], r['failed'] = 'mismatch', [over]
                    continue
                left -= int(_t.monotonic() - t0) + 1
                if why:
                    why_not = 'sandbox unavailable'
                    break
                if late:
                    r['result'] = 'timeout'
                    continue
                # an output over the cap is a mismatch (the compare cannot read it whole)
                if big:
                    r['result'], r['failed'] = 'mismatch', [over]
                    continue
                failed = []
                if 'exit' in e:
                    want = e['exit']
                    if not (code == want if type(want) is int else (code == 0) == (want == 'zero')):
                        failed.append({'key': 'exit', 'index': None, 'expected': want})
                for j, t in enumerate(e.get('stdout_contains') or []):
                    if t not in text:
                        failed.append({'key': 'stdout_contains', 'index': j, 'expected': t})
                for j, t in enumerate(e.get('stdout_not_contains') or []):
                    if t in text:
                        failed.append({'key': 'stdout_not_contains', 'index': j, 'expected': t})
                if 'stderr_empty' in e and (err == '') != e['stderr_empty']:
                    failed.append({'key': 'stderr_empty', 'index': None, 'expected': e['stderr_empty']})
                r['result'], r['failed'] = ('mismatch' if failed else 'match'), failed
    except OSError:
        why_not = 'the copy of the judged tree could not be made'
    finally:
        git(wt, 'worktree', 'remove', '--force', tmp, check=False)
        shutil.rmtree(tmp, ignore_errors=True)
        git(wt, 'worktree', 'prune', check=False)
    if why_not:
        # a mismatch found before the sandbox went away still counts (the workflow reads results either way)
        done(why_not)
    ran = sum(1 for r in out['results'] if r['result'] in ('match', 'mismatch'))
    if ran < COMPARE_MIN:
        done('%d of the fixtures with an expected result ran (at least %d must)' % (ran, COMPARE_MIN))
    done(None, 'ran')
else:
    sys.exit('usage: make <worktree> [<rev>] | run <worktree> <tmp> <argv json> [<env json>] | patch <worktree> <tmp> <file> <old b64> <new b64> | put <worktree> <tmp> <file> <data b64> | which <worktree> <names json> | remove <worktree> <tmp> | seal <worktree> <tree> <tmp> <specs json> | compare <worktree> <rev> <tree> <seal> <round> <env json>')
