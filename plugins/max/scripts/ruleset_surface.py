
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
# fleet 6.0.0 (ledger 2041): the hook surface that org and repo rulesets and
# workflow self-references add. Args: <worktree> <gh_cmd|-> <owner/repo|->
# <default_branch>. Floor (local, always): every directory a tracked
# .github/workflows/*.y*ml names by self-reference (`uses: ./<dir>`,
# `uses: <owner>/<repo>/<dir>@...`), as `<dir>/`. With a GitHub command:
# `rules/branches/<default>` (org and repo rulesets that apply to the repo):
# a `workflows` rule entry in this repo is surface; one in another repo is
# read for self-references into this repo. For an Organization owner,
# `orgs/<owner>/rulesets` and each ruleset (cap 50): a `workflows` entry
# hosted in this repo is surface. A 404 there, or a 403 / 5xx without the
# admin:org scope, is reported in `unreadable` (the floor stands); a 403 / 5xx
# with admin:org, and any failure of the repo or rules read, sets `error`.
# 8.2.2 (#83): bar a rules read 403 whose API message says "Upgrade to GitHub
# Pro" (rulesets are off for a private repo on the free plan): `unreadable`.
# #95: checks, the required checks of the branch rules (workflows and required_status_checks).
# Prints {surface, sources, read, unreadable, checks, error, args, program, digest}.
# Read only: GET requests through the given command; no token is read.
import base64, hashlib, json, os, re, subprocess, sys, time
def lift():
    # 6.3.2 (2130): gh (a Go binary) is not bound by this program's caps
    for k in (_r.RLIMIT_AS, _r.RLIMIT_CPU):
        _r.setrlimit(k, (_r.getrlimit(k)[1],) * 2)
UNRESERVED = re.compile(r'[A-Za-z0-9._~/-]')


def quote(v, safe_slash=True):
    # percent-encode a URL path or query part (stdlib only, no network module)
    return ''.join(c if c.isascii() and UNRESERVED.match(c) and (safe_slash or c != '/') else ''.join('%%%02X' % b for b in c.encode('utf-8')) for c in v)
args = sys.argv[1:]
if len(args) != 4:
    sys.exit('usage: ruleset_surface.py <worktree> <gh_cmd|-> <owner/repo|-> <default_branch>')
wt, gh, slug, branch = args
SLUG = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,99}/[A-Za-z0-9._-]{1,100}$')
if not os.path.isabs(wt) or (slug != '-' and not SLUG.match(slug)) or gh not in ('-', 'gh', 'gh-personal') or not re.match(r'^[A-Za-z0-9._/-]{1,255}$', branch):
    sys.exit('bad arguments: ' + json.dumps(args))
fleet_gitdir(wt)
os.chdir('/')
os.environ['GH_PROMPT_DISABLED'] = '1'
os.environ['NO_COLOR'] = '1'
os.environ['GH_NO_UPDATE_NOTIFIER'] = '1'
FILE_CAP = 1 << 20
ls = subprocess.run(['git', *fleet_git_c(wt), 'ls-files', '-z'], capture_output=True)
tracked = set(x.decode('utf-8', 'replace') for x in ls.stdout.split(b'\0') if x)
surface, sources, read, unreadable, error = set(), [], [], [], None


def norm(p):
    q = os.path.normpath(p)
    return None if q in ('.', '') or q == '..' or q.startswith('../') or q.startswith('/') else q


USES = re.compile(r'''^[ \t-]*uses:[ \t]*["']?([^\s"'#]+)''', re.M)


def self_refs(text):
    # the repo paths a workflow text names by self-reference
    # (a root reference, ./ . <slug>@ref <slug>/@ref, is the whole repo: "./")
    out = []
    for u in USES.findall(text):
        if u in ('.', './') or u.startswith('./'):
            rel = u[2:]
        elif slug != '-' and '@' in u and u.split('@', 1)[0].lower().rstrip('/') == slug.lower():
            rel = ''
        elif slug != '-' and u.lower().startswith(slug.lower() + '/') and '@' in u:
            rel = u[len(slug) + 1:].split('@', 1)[0]
        else:
            continue
        rel = rel.replace('\\', '/').lstrip('/')
        d = None if os.path.normpath(rel or '.') in ('.', '') else norm(rel)
        # a root or escaping self-reference fails closed: the whole repo
        out.append('./' if d is None else d if d in tracked else d.rstrip('/') + '/')
    return out


def add_refs(text, via, src):
    for d in self_refs(text):
        surface.add(d)
        sources.append(dict(src, path=d, via=via))


WF = re.compile(r'^\.github/workflows/[^/]+\.ya?ml$')
local = sorted(x for x in tracked if WF.match(x))
for w in local:
    try:
        with open(os.path.join(wt, w), 'rb') as fh:
            t = fh.read(FILE_CAP).decode('utf-8', 'replace')
    except OSError:
        continue
    add_refs(t, w, {'ruleset_id': None, 'name': None, 'source_type': 'self-reference'})
read.append('self-references in ' + str(len(local)) + ' local workflow file(s)')


TOKEN = re.compile(r'(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|[A-Za-z0-9_-]{40,})')
# 7.4.0 (#36 B6): a Bearer token of any length
BEARER = re.compile(r'(?i)\b(bearer)\s+\S+')
# 6.3.2 (2130): gh's stderr of the last call with no HTTP status (first 200 characters, tokens redacted)
LAST_ERR = {'text': '', 'body': None}


def http(code):
    # 'HTTP <code>'; with no status, gh's stderr after it
    return 'HTTP ' + str(code) + (': ' + LAST_ERR['text'] if code is None and LAST_ERR['text'] else '')


def api(path):
    # (status or None, parsed JSON body or None, {lower header: value});
    # a call that ran and gave no status is tried once more after 3 s
    r = api1(path)
    if r[0] is None and r[3]:
        time.sleep(3)
        r = api1(path)
    LAST_ERR['text'] = BEARER.sub(r'\1 ***', TOKEN.sub('[redacted]', ' '.join(r[4].split())))[:200] if r[0] is None else ''
    LAST_ERR['body'] = r[1]
    return r[:3]


def api1(path):
    # (status, body, headers, ran, stderr)
    try:
        p = subprocess.run([gh, 'api', '-i', path], capture_output=True, timeout=30, stdin=subprocess.DEVNULL, preexec_fn=lift)
    except OSError as e:
        return None, None, {}, False, str(e)
    except subprocess.TimeoutExpired:
        return None, None, {}, False, 'timed out after 30 s'
    raw = p.stdout.decode('utf-8', 'replace').replace('\r\n', '\n')
    code, hdr, body = None, {}, raw
    m = re.match(r'^HTTP/[0-9.]+ ([0-9]{3})', raw)
    if m:
        code = int(m.group(1))
        head, _, body = raw.partition('\n\n')
        for line in head.split('\n')[1:]:
            k, _, v = line.partition(':')
            hdr[k.strip().lower()] = v.strip()
    else:
        m = re.search(r'HTTP ([0-9]{3})', p.stderr.decode('utf-8', 'replace'))
        code = int(m.group(1)) if m else (200 if p.returncode == 0 else None)
    try:
        data = json.loads(body) if body.strip() else None
    except ValueError:
        data = None
    return code, data, hdr, True, p.stderr.decode('utf-8', 'replace')


PAGE_CAP = 10
NEXT = re.compile(r'<https://api\.github\.com/([^>]+)>;\s*rel="next"')


def api_all(path):
    # every page of a list: (items, why the rest is missing or None, the failed page's status and headers)
    items, page = [], 1
    while True:
        code, data, hdr = api(path)
        if code != 200 or not isinstance(data, list):
            return items, (http(code) if page == 1 else 'page ' + str(page) + ': ' + http(code)), code, hdr
        items.extend(data)
        m = NEXT.search(hdr.get('link', ''))
        if not m:
            return items, None, code, hdr
        if page >= PAGE_CAP:
            return items, 'more than ' + str(PAGE_CAP) + ' pages', code, hdr
        path, page = m.group(1), page + 1


# #95: the required checks of the branch rules: {type, ruleset_id, workflow (repo@ref:path or null), check}
checks = []
CTRL = re.compile(r'[\x00-\x1f\x7f-\x9f  ]')


def clip(v):
    return CTRL.sub('?', str(v))[:200]


def ystr(v):
    # a YAML scalar: quotes stripped, an unquoted trailing comment cut
    v = v.strip()
    q = re.match(r'^(["\'])(.*?)\1', v)
    if q:
        return q.group(2)
    return re.sub(r'\s+#.*$', '', v).strip()


def wf_checks(text):
    # "<workflow name> / <job name or id>" per job of a workflow text (a line scan, no YAML parser)
    m = re.search(r'^name:[ \t]*(\S.*)$', text, re.M)
    wname = ystr(m.group(1)) if m else None
    jobs, ind, cur = [], None, None
    lines = text.split('\n')
    i = next((k for k, x in enumerate(lines) if re.match(r'^jobs:[ \t]*(#.*)?$', x)), None)
    for x in lines[i + 1:] if i is not None else []:
        if not x.strip() or x.lstrip().startswith('#'):
            continue
        d = len(x) - len(x.lstrip(' '))
        if d == 0:
            break
        if ind is None:
            ind = d
        j = re.match(r'^ {%d}([A-Za-z0-9_-]+):[ \t]*(#.*)?$' % ind, x)
        if j:
            cur = [j.group(1), None, None]
            jobs.append(cur)
        elif cur is not None:
            n = re.match(r'^( +)name:[ \t]*(\S.*)$', x)
            if cur[2] is None:
                cur[2] = d
            if n and len(n.group(1)) == cur[2] and cur[1] is None:
                cur[1] = ystr(n.group(2))
    return [(wname + ' / ' if wname else '') + (j[1] or j[0]) for j in jobs]


def add_check(r, wf, check):
    c = {'type': r.get('type'), 'ruleset_id': r.get('ruleset_id') if isinstance(r.get('ruleset_id'), int) else None, 'workflow': None if wf is None else clip(wf), 'check': None if check is None else clip(check)}
    if c not in checks and len(checks) < 50:
        checks.append(c)


def workflows_of(rules):
    for r in rules if isinstance(rules, list) else []:
        if isinstance(r, dict) and r.get('type') == 'workflows':
            for w in ((r.get('parameters') or {}).get('workflows') or []):
                if isinstance(w, dict) and isinstance(w.get('path'), str):
                    yield r, w


if slug == '-':
    read.append('rulesets not read: origin is not a GitHub repo')
elif gh == '-':
    unreadable.append('rulesets of ' + slug + ' not read: no GitHub command can read it; hosting-side required workflows not checked')
else:
    owner = slug.split('/')[0]
    code, repo, _ = api('repos/' + slug)
    if code != 200 or not isinstance(repo, dict) or not isinstance(repo.get('id'), int):
        error = 'repo ' + slug + ' not readable (' + http(code) + ')'
    else:
        rid = repo['id']
        otype = (repo.get('owner') or {}).get('type')
        rules, why, code, _ = api_all('repos/' + slug + '/rules/branches/' + quote(branch))
        msg = LAST_ERR['body'].get('message') if isinstance(LAST_ERR['body'], dict) else None
        if why == 'HTTP 403' and code == 403 and isinstance(msg, str) and 'Upgrade to GitHub Pro' in msg:
            # 8.2.2 (#83): a private repo on the free plan has no rulesets: the floor stands
            unreadable.append('rules of ' + slug + ' branch ' + branch + ' not available (HTTP 403: rulesets need GitHub Pro or a public repo): hosting-side required workflows not checked')
        elif why is not None:
            error = 'rules of ' + slug + ' branch ' + branch + ' not readable (' + why + ')'
        else:
            read.append('rules/branches/' + branch + ': ' + str(len(rules)) + ' rule(s)')
            names = {}
            for r, w in workflows_of(rules):
                src = {'ruleset_id': r.get('ruleset_id'), 'name': None, 'source_type': r.get('ruleset_source_type')}
                at = '@' + str(w.get('ref') or '') + ':' + w['path']
                if w.get('repository_id') == rid:
                    p = norm(w['path'])
                    t = None
                    if p:
                        surface.add(p)
                        sources.append(dict(src, path=p, via=p))
                        try:
                            with open(os.path.join(wt, p), 'rb') as fh:
                                t = fh.read(FILE_CAP).decode('utf-8', 'replace') if p in tracked else None
                        except OSError:
                            t = None
                    for c in (wf_checks(t) if t is not None else None) or [None]:
                        add_check(r, slug + at, c)
                    continue
                # a required workflow in another repo: its self-references into this repo
                c1, other, _ = api('repositories/' + str(w.get('repository_id')))
                full = other.get('full_name') if c1 == 200 and isinstance(other, dict) else None
                c2, f, _ = api('repos/' + full + '/contents/' + quote(w['path']) + '?ref=' + quote(str(w.get('ref') or ''), False)) if full else (c1, None, {})
                if c2 != 200 or not isinstance(f, dict) or not isinstance(f.get('content'), str):
                    unreadable.append('required workflow ' + w['path'] + ' in repo ' + str(w.get('repository_id')) + ' not readable (' + http(c2) + '): its references into ' + slug + ' not checked')
                    add_check(r, (full or 'repo ' + str(w.get('repository_id'))) + at, None)
                    continue
                try:
                    t = base64.b64decode(f['content']).decode('utf-8', 'replace')
                except ValueError:
                    t = ''
                usrc = dict(src, source_type=(src['source_type'] or 'ruleset'))
                add_refs(t, full + ':' + w['path'], usrc)
                for c in wf_checks(t) or [None]:
                    add_check(r, full + at, c)
            for r in rules if isinstance(rules, list) else []:
                if isinstance(r, dict) and r.get('type') == 'required_status_checks':
                    for c in ((r.get('parameters') or {}).get('required_status_checks') or []):
                        if isinstance(c, dict) and isinstance(c.get('context'), str):
                            add_check(r, None, c['context'])
            if otype == 'Organization':
                org, why, code, hdr = api_all('orgs/' + owner + '/rulesets?per_page=100')
                if why is not None and why.startswith('HTTP'):
                    org = None
                elif why is not None:
                    unreadable.append('org rulesets of ' + owner + ': only ' + str(len(org)) + ' read; ' + re.sub(r'^page ([0-9]+): (HTTP .*)$', r'page \1 not readable (\2)', why) + ': the rest not checked')
                if isinstance(org, list):
                    read.append('org rulesets of ' + owner + ': ' + str(len(org)))
                    for e in org[:50]:
                        c, d, _ = api('orgs/' + owner + '/rulesets/' + str(e.get('id') if isinstance(e, dict) else ''))
                        if c != 200 or not isinstance(d, dict):
                            unreadable.append('org ruleset ' + str(e.get('id') if isinstance(e, dict) else e) + ' not readable (' + http(c) + ')')
                            continue
                        for r, w in workflows_of(d.get('rules')):
                            p = norm(w['path'])
                            if w.get('repository_id') == rid and p:
                                surface.add(p)
                                sources.append({'ruleset_id': d.get('id'), 'name': d.get('name'), 'source_type': 'Organization', 'path': p, 'via': p})
                    if len(org) > 50:
                        unreadable.append('org rulesets of ' + owner + ': ' + str(len(org) - 50) + ' past the cap of 50 not read')
                elif code in (403,) or code is None or code >= 500:
                    scopes = [s.strip() for s in hdr.get('x-oauth-scopes', '').split(',')]
                    if 'admin:org' in scopes:
                        error = 'org rulesets of ' + owner + ' not readable (' + http(code) + ') with the admin:org scope'
                    else:
                        unreadable.append('org rulesets not readable (' + http(code) + ', no admin:org scope): hosting-side required workflows not checked')
                else:
                    unreadable.append('org rulesets not readable (' + http(code) + '; needs admin:org): hosting-side required workflows not checked')
            else:
                read.append('owner ' + owner + ' is not an organization: no org rulesets')
sources.sort(key=lambda s: (s['path'], str(s['ruleset_id']), s['via']))
out = {'surface': [] if error else sorted(surface), 'sources': [] if error else sources, 'read': read, 'unreadable': unreadable, 'checks': [] if error else checks, 'error': error, 'args': args}
out['program'] = _PROG
out['digest'] = hashlib.sha256(json.dumps(out, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(out, ensure_ascii=False))
