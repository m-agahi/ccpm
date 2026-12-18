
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
# ccpmcwf 8.10.2 (yaadgaar #187): the user and project workflow files that can replace a ccpmcwf workflow.
# Claude Code 2.1.330 names a plugin workflow `<plugin>:<meta.name>` but a user or project workflow by its bare
# meta.name, which may hold a `:` (meta.name only has to be a non-empty string); a user or project entry of the
# same name replaces the plugin one when it parses, and workflow() resolves the name at call time. So a file whose
# meta.name is `ccpmcwf:build-engine` or `ccpmcwf:build-run` would run in place of the fleet's own code.
# 8.10.4 (review of #161, B2): this check protects the CHILD (ccpmcwf:build-run) only. The parent is launched by
# name before preflight runs, so a file that shadows ccpmcwf:build-engine has already run in its place.
# No args. Run from the session's start directory (never after a cd): the project dirs are each
# <dir>/.claude/workflows from it upward (Claude Code stops at home and the repo root; this program walks to /,
# a superset), and the user dir is $CLAUDE_CONFIG_DIR/workflows, else ~/.claude/workflows.
# Residual (B2): Claude Code 2.1.330 walks from its context cwd, which follows a cd and projectConfigRoot, not from
# the start directory. A session that moved its cwd elsewhere can load a dir this program does not read.
# A dir or a listed *.js that cannot be stat'ed (EACCES, EPERM, ELOOP: any error but ENOENT and ENOTDIR) is
# undecided (B1). Residual: a sandbox that masks a path as ENOENT makes it look absent here too.
# Each *.js file (a link is followed) of at most 524,288 bytes (Claude Code skips a larger one) is safe only when it is
# POSITIVELY parsed (review of #161): its first statement is `export const meta = {`, read as Claude Code reads its
# meta (a pure literal object), and every top-level `name` key holds a plain string literal ("..." or '...') whose
# escapes are decoded as JS decodes them (\u{...} takes any number of hex digits) and that does not start
# `ccpmcwf:`. A name that starts `ccpmcwf:` is a shadow. Every other file is undecided (fail closed): no meta
# statement, no name, a name that is a number, a template, an expression or an escape this program refuses.
# Tokens are separated as JS separates them: JS whitespace (TAB, VT, FF, SP, NBSP, ZWNBSP and every Zs) and line
# terminators (LF, CR, LS, PS); a line comment and a hashbang end at the first line terminator; an identifier is
# ID_Start then ID_Continue by Unicode category, so an unknown character ends it (and the file then is undecided
# or skipped by the rule above).
# Prints {shadows: ["<path>: <name as JSON>"], undecided: [paths], dirs: [the existing dirs read], candidates:
# [every dir it would read: the user dir first, then each <dir>/.claude/workflows of the walks], cwd (the real
# path, as session_project.py prints it), args, program, digest}; shadows, undecided and dirs hold at most 50
# items, sorted; the engine checks that candidates holds every dir of the walk from cwd.
import errno, hashlib, json, os, stat, sys, unicodedata
LIMIT = 524288
PREFIX = 'ccpmcwf:'
cwd = os.path.realpath(os.getcwd())
class Undecided(Exception):
    pass
LT = '\n\r\u2028\u2029'
def JS_WS(c):
    return c in '\t\v\f \u00a0\ufeff' or unicodedata.category(c) == 'Zs'
def ID_START(c):
    return c in '$_' or unicodedata.category(c) in ('Lu', 'Ll', 'Lt', 'Lm', 'Lo', 'Nl')
def ID_PART(c):
    return ID_START(c) or unicodedata.category(c) in ('Mn', 'Mc', 'Nd', 'Pc') or c in '\u200c\u200d'
def line_end(t, i):
    # the index of the first line terminator at or after i, or len(t)
    for j in range(i, len(t)):
        if t[j] in LT:
            return j
    return len(t)
SIMPLE = {'n': '\n', 't': '\t', 'r': '\r', 'b': '\b', 'f': '\f', 'v': '\v'}
def skip(t, i):
    # i past whitespace and comments
    while i < len(t):
        c = t[i]
        if c in LT or JS_WS(c):
            i += 1
        elif t.startswith('//', i):
            i = line_end(t, i)
        elif t.startswith('/*', i):
            j = t.find('*/', i + 2)
            if j < 0:
                raise Undecided()
            i = j + 2
        else:
            break
    return i
def hexval(t, i, n):
    s = t[i:i + n]
    if len(s) != n or any(c not in '0123456789abcdefABCDEF' for c in s):
        raise Undecided()
    return int(s, 16)
def escape(t, i):
    # (text, next index) of the escape at t[i] == '\\'
    c = t[i + 1] if i + 1 < len(t) else ''
    if not c:
        raise Undecided()
    if c in SIMPLE:
        return SIMPLE[c], i + 2
    if c == 'x':
        return chr(hexval(t, i + 2, 2)), i + 4
    if c == 'u':
        if t[i + 2:i + 3] == '{':
            j = t.find('}', i + 3)
            if j < 0 or j == i + 3:
                raise Undecided()
            v = hexval(t, i + 3, j - i - 3)
            if v > 0x10FFFF:
                raise Undecided()
            return chr(v), j + 1
        return chr(hexval(t, i + 2, 4)), i + 6
    if c == '0' and not t[i + 2:i + 3].isdigit():
        return '\0', i + 2
    if c.isdigit():
        raise Undecided()
    if c == '\r':
        return '', i + (3 if t[i + 2:i + 3] == '\n' else 2)
    if c in '\n  ':
        return '', i + 2
    return c, i + 2
def string(t, i):
    # (decoded text, next index) of the string or template literal at t[i]
    q, out, i = t[i], [], i + 1
    while i < len(t):
        c = t[i]
        if c == q:
            return ''.join(out), i + 1
        if c == '\\':
            s, i = escape(t, i)
            out.append(s)
        elif q == '`' and t.startswith('${', i):
            raise Undecided()
        elif q != '`' and c in '\r\n':
            raise Undecided()
        else:
            out.append(c)
            i += 1
    raise Undecided()
def ident(t, i):
    # (identifier name with \\u escapes decoded, next index), or (None, i)
    out, j = [], i
    while j < len(t):
        c = t[j]
        if c == '\\':
            if t[j + 1:j + 2] != 'u':
                raise Undecided()
            s, j = escape(t, j)
            out.append(s)
        elif (ID_PART if out else ID_START)(c):
            out.append(c)
            j += 1
        else:
            break
    return ('', i) if not out else (''.join(out), j)
NUM_CH = set('0123456789abcdefABCDEFxXoObBn_.+-eE')
def value(t, i, top):
    # the next index after the literal value at t[i]; top: the list of (key, value) to fill, or None
    i = skip(t, i)
    c = t[i:i + 1]
    if c in ('"', "'"):
        return string(t, i)
    if c == '`':
        # review of #161: a template is no plain string literal, so a name written as one is never proven safe
        s, i = string(t, i)
        return ('template', s), i
    if c == '{':
        return obj(t, i, None)
    if c == '[':
        i = skip(t, i + 1)
        if t[i:i + 1] == ']':
            return [], i + 1
        while True:
            _, i = value(t, i, None)
            i = skip(t, i)
            if t[i:i + 1] == ',':
                i = skip(t, i + 1)
                if t[i:i + 1] == ']':
                    return [], i + 1
                continue
            if t[i:i + 1] == ']':
                return [], i + 1
            raise Undecided()
    if c == '-' or c.isdigit() or c == '.':
        j = i + 1
        if c == '-':
            j = skip(t, j)
        while j < len(t) and t[j] in NUM_CH:
            j += 1
        if j == i + 1 and c == '-':
            raise Undecided()
        return None, j
    w, j = ident(t, i)
    if w in ('true', 'false', 'null'):
        return None, j
    raise Undecided()
def obj(t, i, top):
    # the next index after the object literal at t[i] == '{'; top collects its (key, value) pairs
    i = skip(t, i + 1)
    if t[i:i + 1] == '}':
        return None, i + 1
    while True:
        c = t[i:i + 1]
        if c in ('"', "'"):
            k, i = string(t, i)
        elif c.isdigit():
            _, i = value(t, i, None)
            k = None
        else:
            k, i = ident(t, i)
            if not k:
                raise Undecided()
        i = skip(t, i)
        if t[i:i + 1] != ':':
            raise Undecided()
        v, i = value(t, i + 1, None)
        if top is not None:
            top.append((k, v))
        i = skip(t, i)
        if t[i:i + 1] == ',':
            i = skip(t, i + 1)
            if t[i:i + 1] == '}':
                return None, i + 1
            continue
        if t[i:i + 1] == '}':
            return None, i + 1
        raise Undecided()
def meta_names(t):
    # the decoded `name` values of the meta object, None for a file that is not a workflow; raises Undecided
    i = 0
    if t.startswith('#!'):
        i = line_end(t, 0)
    for w in ('export', 'const', 'meta'):
        i = skip(t, i)
        k, j = ident(t, i)
        if k != w or (j < len(t) and ID_PART(t[j])):
            return None
        i = j
    i = skip(t, i)
    if t[i:i + 1] != '=':
        return None
    i = skip(t, i + 1)
    if t[i:i + 1] != '{':
        return None
    pairs = []
    obj(t, i, pairs)
    return [v for k, v in pairs if k == 'name']
def candidates():
    out = []
    conf = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(os.path.expanduser('~'), '.claude')
    out.append(os.path.join(conf, 'workflows'))
    # the real start dir, and the shell's PWD when it names the same dir by another path (a link)
    starts = [cwd]
    pwd = os.environ.get('PWD')
    if pwd and os.path.isabs(pwd) and pwd != cwd and os.path.realpath(pwd) == cwd:
        starts.append(pwd)
    for start in starts:
        d = start
        while True:
            out.append(os.path.join(d, '.claude', 'workflows'))
            up = os.path.dirname(d)
            if up == d:
                break
            d = up
    seen, keep = set(), []
    for d in out:
        if d not in seen:
            seen.add(d)
            keep.append(d)
    return keep
def kind(p, want):
    # 8.10.4 (review of #161, B1): 'yes' when p (a link followed) is of type want, 'no' when it is absent (ENOENT or
    # ENOTDIR: a missing path, a dangling link, a file where a dir would be) or of another type, else 'undecided'.
    # os.path.isdir and isfile read EACCES and EPERM as False, so a dir or file that cannot be stat'ed looked absent.
    try:
        m = os.stat(p).st_mode
    except OSError as e:
        return 'no' if e.errno in (errno.ENOENT, errno.ENOTDIR) else 'undecided'
    return 'yes' if want(m) else 'no'
def utf8_safe(s):
    # 8.10.4 (review of #161, N3): a lone surrogate (a \uD800 escape, or a file name that is not UTF-8) cannot be
    # printed, so the relay was null
    try:
        s.encode('utf-8')
        return True
    except UnicodeEncodeError:
        return False
def show_path(p):
    # a path that is not UTF-8, its bytes written as \x escapes
    return os.fsencode(p).decode('utf-8', 'backslashreplace')
cand = candidates()
shadows, undecided, read = [], [], []
for d in cand:
    k = kind(d, stat.S_ISDIR)
    if k == 'yes':
        read.append(d)
    elif k == 'undecided':
        undecided.append(show_path(d))
for d in read:
    try:
        names = sorted(os.listdir(d))
    except OSError:
        undecided.append(d)
        continue
    for n in names:
        if not n.endswith('.js'):
            continue
        p = os.path.join(d, n)
        if not utf8_safe(p):
            undecided.append(show_path(p))
            continue
        k = kind(p, stat.S_ISREG)
        if k == 'no':
            continue
        if k == 'undecided':
            undecided.append(p)
            continue
        try:
            with open(p, 'rb') as fh:
                b = fh.read(LIMIT + 1)
        except OSError:
            undecided.append(p)
            continue
        if len(b) > LIMIT:
            continue
        t = b.decode('utf-8', 'replace')
        if t.startswith('﻿'):
            t = t[1:]
        try:
            vs = meta_names(t)
        except (Undecided, RecursionError, ValueError, OverflowError):
            undecided.append(p)
            continue
        # review of #161: only a positively parsed name is safe; no meta, no name or a name that is no plain string
        # literal is undecided
        if not vs or not all(isinstance(v, str) for v in vs):
            undecided.append(p)
            continue
        for v in vs:
            if v.startswith(PREFIX):
                shadows.append(p + ': ' + json.dumps(v, ensure_ascii=not utf8_safe(v)))
out = {'shadows': sorted(shadows)[:50], 'undecided': sorted(undecided)[:50], 'dirs': read[:50], 'candidates': cand, 'cwd': cwd, 'args': sys.argv[1:]}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
