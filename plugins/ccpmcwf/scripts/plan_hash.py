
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
import hashlib, json, os, re, subprocess, sys, unicodedata
# 6.0.0 (ledger 2042): <rev> "" hashes the worktree file as it is
# 8.10.21 (yaadgaar #207, ADR-1761): a 4th argument "sections" also prints the doc's
# Open decisions and Non-goals sections and the Open decisions count
wt, rev, path = sys.argv[1:4]
mode = sys.argv[4] if len(sys.argv) > 4 else None
if mode not in (None, 'sections') or len(sys.argv) > 5:
    sys.exit('usage: plan_hash.py <worktree> <rev> <plan path> [sections]')
SECTION_CAP = 4000
_FENCE = re.compile(r' {0,3}(`{3,}|~{3,})')
_HEAD = re.compile(r' {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$')
_ITEM = re.compile(r'([ \t]*)(?:[-*+]|[0-9]+[.)])[ \t]+')
def norm(t):
    # 8.10.21 (ADR-1762): invisible characters (Unicode category Cf) go, then NFKC, before any match
    return unicodedata.normalize('NFKC', ''.join(c for c in t if unicodedata.category(c) != 'Cf'))
def _title(t):
    # a leading section number ("6.", "6)", "6.1") and emphasis go; case is folded
    t = re.sub(r'[*_`]', '', norm(t)).strip().casefold()
    t = re.sub(r'^[0-9]+(?:\.[0-9]+)*[.)]?\s+', '', t)
    return ' '.join(t.split())
def _kind(t):
    t = _title(t)
    if re.match(r'open decisions(?![a-z0-9])', t):
        return 'open_decisions'
    if re.match(r'non[- ]goals(?![a-z0-9])', t):
        return 'non_goals'
    return None
def sections(text):
    # {kind: [body lines]}: the lines after a matching heading up to the next heading of
    # the same or a higher level; a heading inside a code fence is no heading
    lines = text.replace('\r\n', '\n').replace('\r', '\n').split('\n')
    out = {'open_decisions': [], 'non_goals': [], 'mention': False}
    cur = None
    fence = None
    for ln in lines:
        nl = norm(ln)
        fm = _FENCE.match(nl)
        if fence is not None:
            if fm and fm.group(1)[0] == fence[0] and len(fm.group(1)) >= len(fence) and nl.strip() == fm.group(1):
                fence = None
            if cur:
                cur[1].append(ln)
            continue
        if fm:
            fence = fm.group(1)
            if cur:
                cur[1].append(ln)
            continue
        # ADR-1762: any line outside a fence that names the section (a heading form the rule misses)
        if 'open decisions' in ' '.join(re.sub(r'[*_`]', '', nl).casefold().split()):
            out['mention'] = True
        hm = _HEAD.match(nl)
        if hm:
            level = len(hm.group(1))
            if cur and level > cur[0]:
                cur[1].append(ln)
                continue
            k = _kind(hm.group(2))
            cur = None
            if k:
                cur = (level, [])
                out[k].append(cur[1])
            continue
        if cur:
            cur[1].append(ln)
    return out
def _trim(body):
    while body and not body[0].strip():
        body = body[1:]
    while body and not body[-1].strip():
        body = body[:-1]
    return body
def _placeholder(ln):
    t = _ITEM.sub('', ln, count=1) if _ITEM.match(ln) else ln
    return re.sub(r'[*_`]', '', t).strip().casefold() in ('none', 'none.')
def count_of(bodies):
    # an empty section (no text, or only "none" / "none." lines) counts 0; else its
    # top-level list items (the least indented marker lines outside a fence), at least 1
    n = 0
    for body in bodies:
        real = [ln for ln in body if ln.strip()]
        if not real or all(_placeholder(ln) for ln in real):
            continue
        items = []
        fence = None
        for ln in body:
            fm = _FENCE.match(ln)
            if fence is not None:
                if fm and fm.group(1)[0] == fence[0] and len(fm.group(1)) >= len(fence) and ln.strip() == fm.group(1):
                    fence = None
                continue
            if fm:
                fence = fm.group(1)
                continue
            im = _ITEM.match(ln)
            if im:
                items.append(len(im.group(1).expandtabs(4)))
        top = sum(1 for i in items if i == min(items)) if items else 0
        n += max(1, top)
    return n
def confined(wt, rel):
    # security review (6.0.0): <wt>/<rel> with no '..', NUL, backslash or symlinked component, inside wt
    if not re.fullmatch(r'[A-Za-z0-9._/-]+', rel) or rel.startswith('/') or '..' in rel.split('/'):
        return None
    base = os.path.realpath(wt)
    cur = base
    for part in rel.split('/'):
        cur = os.path.join(cur, part)
        if os.path.islink(cur):
            return None
    return cur if os.path.realpath(cur).startswith(base + '/') else None
if rev == '':
    f = confined(wt, path)
    if f is None or not os.path.isfile(f):
        sys.exit('no plan doc at ' + wt + '/' + path)
    with open(f, 'rb') as fh:
        d = fh.read()
    blob = None
else:
    blob = subprocess.run(['git', '-C', wt, 'rev-parse', '--verify', rev + ':' + path], capture_output=True, check=True).stdout.decode().strip()
    d = subprocess.run(['git', '-C', wt, 'cat-file', 'blob', blob], capture_output=True, check=True).stdout
# security review: the args and a digest the workflow recomputes
out = {'plan_sha256': hashlib.sha256(d).hexdigest(), 'blob': blob, 'args': [wt, rev, path], 'program': _PROG}
if mode == 'sections':
    secs = sections(d.decode('utf-8', 'replace'))
    out['args'].append(mode)
    out['open_decisions_count'] = count_of(secs['open_decisions'])
    out['truncated'] = False
    # ADR-1762: no Open decisions heading is unknown (null), never 0: a mention outside a fence
    # (a heading form the rule misses) is unparsed_mention, else missing_heading
    mention = secs.pop('mention')
    out['open_decisions_unknown'] = None
    if not secs['open_decisions']:
        out['open_decisions_count'] = None
        out['open_decisions_unknown'] = 'unparsed_mention' if mention else 'missing_heading'
    for k, bodies in secs.items():
        if not bodies:
            out[k] = None
            continue
        t = '\n\n'.join('\n'.join(_trim(b)) for b in bodies if _trim(b))
        if len(t) > SECTION_CAP:
            t = t[:SECTION_CAP]
            out['truncated'] = True
        out[k] = t
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
