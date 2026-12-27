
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
import hashlib, json, os, re, subprocess, sys, unicodedata
# 6.0.0 (ledger 2042): <rev> "" hashes the worktree file as it is
# 8.10.21 (yaadgaar #207, ADR-1761): a 4th argument "sections" also prints the doc's
# Open decisions and Non-goals sections and the Open decisions count
wt, rev, path = sys.argv[1:4]
mode = sys.argv[4] if len(sys.argv) > 4 else None
if mode not in (None, 'sections') or len(sys.argv) > 5:
    sys.exit('usage: plan_hash.py <worktree> <rev> <plan path> [sections]')
fleet_gitdir(wt)
SECTION_CAP = 4000
# 8.10.32 (#215): hyphen, soft hyphen, Unicode Pd forms, minus, small and fullwidth hyphens; applied before AND after
# norm(), because NFKC turns the fullwidth and small forms into a dash
_DASHES = r'[\-\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d]'
# 9.0.23 (second security review of #265): a backtick line whose info string holds a backtick is no fence (CommonMark)
_FENCE = re.compile(r' {0,3}(`{3,}(?=[^`]*$)|~{3,})')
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
def _names_od(ln):
    # a dash maps to a space on the raw line (before norm() strips the soft hyphen) and again after norm() (NFKC)
    return 'open decision' in ' '.join(re.sub(r'[*_`]', '', re.sub(_DASHES, ' ', norm(re.sub(_DASHES, ' ', ln)))).casefold().split())
def sections(text):
    # {kind: [body lines]}: the lines after a matching heading up to the next heading of
    # the same or a higher level; a heading inside a code fence is no heading
    lines = text.replace('\r\n', '\n').replace('\r', '\n').split('\n')
    out = {'open_decisions': [], 'non_goals': [], 'mention': False, 'mention_any': False}
    cur = None
    fence = None
    for ln in lines:
        nl = norm(ln)
        fm = _FENCE.match(nl)
        # 9.0.23 (second security review of #265): mention_any (open_decisions_mention) is fail-closed: a fence line
        # (opener, body or closer) that names open decisions outside a recognised Open decisions section sets it too
        if (fence is not None or fm) and _names_od(ln) and not (cur and cur[2] == 'open_decisions'):
            out['mention_any'] = True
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
        hm = _HEAD.match(nl)
        # 8.10.32 (#215): a recognised Open decisions heading, or a line inside an Open decisions section, is no
        # mention outside the recognised sections; any other line that names the section is, and it survives a real
        # heading. A heading at the section's level or higher closes it before the check, and the check is fail-closed:
        # dashes and a soft hyphen read as a space, and a singular matches too.
        inside = bool(cur and cur[2] == 'open_decisions' and not (hm and len(hm.group(1)) <= cur[0]))
        recognised = bool(hm and _kind(hm.group(2)) == 'open_decisions')
        if _names_od(ln) and not recognised and not inside:
            out['mention'] = True
            out['mention_any'] = True
        if hm:
            level = len(hm.group(1))
            if cur and level > cur[0]:
                cur[1].append(ln)
                continue
            k = _kind(hm.group(2))
            cur = None
            if k:
                cur = (level, [], k)
                out[k].append(cur[1])
            continue
        if cur:
            cur[1].append(ln)
    # a fence still open at the end of the file hides the rest from the parser
    if fence is not None:
        out['mention_any'] = True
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
# 9.0.23 (third security review of #265): the auto-decide precondition is a whole-file check on the RAW bytes, with no
# fence or section parsing; the parser above stays as it is for the attended count
_OD_ANY = re.compile(r'open[\s_-]*decision', re.I)
_V = r'(0|[1-9][0-9]{0,5})'
_VB_LINE = re.compile(r'- Version bump: ' + r'\.'.join([_V] * 3) + ' -> ' + r'\.'.join([_V] * 3) + r'\. Recommended: ' + r'\.'.join([_V] * 3) + r'\.')
def version_bump_only(d):
    # (eligible, from, to): pure ASCII with no control byte but tab and LF, no '&' '<' '\\' and one '>'; "open
    # decision" (any case, spaces, _ or - between) matches exactly once, on the line "## Open decisions"; the non-blank lines after it up to the next line
    # starting with '#' (or EOF) are exactly one canonical patch-bump line; no fence line (``` or ~~~ after leading
    # spaces) at or after the heading, and an even number of fence lines in the file
    no = (False, None, None)
    if any(b >= 0x80 or (b < 0x20 and b not in (0x09, 0x0a)) for b in d):
        return no
    text = d.decode('ascii')
    # review of #221 (B1): HTML entities, tags, comments and backslash escapes can render "Open decisions" without the
    # literal text: no '&', '<' or '\\' at all, and one '>' only (the canonical line's "->", checked below)
    if any(c in text for c in '&<\\') or text.count('>') != 1:
        return no
    hits = list(_OD_ANY.finditer(text))
    if len(hits) != 1:
        return no
    # security review of 18bc0a3: inline markdown (emphasis, code spans, links) can split the words and still render
    # "Open decisions"; on the fold (lower case, a-z only) "opendecision" is there exactly once too. Link, image,
    # footnote and reference syntax can hide letters (a destination, a label, a definition title) between the words,
    # past the fold, and strikethrough can strike one: no '[', ']' or '~' at all (a tilde fence included)
    if any(c in text for c in '[]~') or re.sub(r'[^a-z]', '', text.lower()).count('opendecision') != 1:
        return no
    lines = text.split('\n')
    at = text.count('\n', 0, hits[0].start())
    if lines[at] != '## Open decisions':
        return no
    fences = [i for i, ln in enumerate(lines) if ln.lstrip(' ').startswith(('```', '~~~'))]
    if len(fences) % 2 or any(i >= at for i in fences):
        return no
    body = []
    for ln in lines[at + 1:]:
        if ln.startswith('#'):
            break
        if ln.strip():
            body.append(ln)
    if len(body) != 1:
        return no
    m = _VB_LINE.fullmatch(body[0])
    if not m:
        return no
    g = m.groups()
    if g[0] != g[3] or g[1] != g[4] or int(g[5]) != int(g[2]) + 1 or g[3:6] != g[6:9]:
        return no
    return (True, '.'.join(g[0:3]), '.'.join(g[3:6]))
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
    blob = subprocess.run(['git', *fleet_git_c(wt), 'rev-parse', '--verify', rev + ':' + path], capture_output=True, check=True).stdout.decode().strip()
    d = subprocess.run(['git', *fleet_git_c(wt), 'cat-file', 'blob', blob], capture_output=True, check=True).stdout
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
    # 9.0.23 (security review of #265): the mention flag (fail-closed: fenced text and an unclosed fence too) and the
    # recognised heading count, apart from the count
    out['open_decisions_mention'] = secs.pop('mention_any')
    out['open_decisions_headings'] = len(secs['open_decisions'])
    out['version_bump_only_eligible'], out['version_bump_from'], out['version_bump_to'] = version_bump_only(d)
    out['open_decisions_unknown'] = None
    if not secs['open_decisions']:
        out['open_decisions_count'] = None
        out['open_decisions_unknown'] = 'unparsed_mention' if mention else 'missing_heading'
    elif out['open_decisions_count'] == 0 and any(not any(x.strip() for x in b) for b in secs['open_decisions']):
        # 8.10.32 (#215): a section with no text at all (not even "None.") is unknown; scope-and-plan.md requires "None."
        out['open_decisions_count'] = None
        out['open_decisions_unknown'] = 'empty_section'
    elif mention and out['open_decisions_count'] == 0:
        # 8.10.32 (#215): a real heading that counts 0 plus a mention outside the recognised sections is unknown
        out['open_decisions_count'] = None
        out['open_decisions_unknown'] = 'unparsed_mention'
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
