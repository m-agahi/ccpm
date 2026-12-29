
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
import ast, hashlib, json, os, re, subprocess, sys
os.environ['GIT_CONFIG_NOSYSTEM'] = '1'
wt, base, tree, excl = sys.argv[1], sys.argv[2], sys.argv[3], set(json.loads(sys.argv[4]))
fleet_gitdir(wt)
G = ['git', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', *fleet_git_c(wt)]
def run(*a):
    r = subprocess.run(G + list(a), capture_output=True)
    if r.returncode != 0:
        sys.exit(r.stderr.decode('utf-8', 'replace'))
    return r.stdout
LANG = {}
for k, exts in (('py', '.py .pyi'), ('js', '.js .mjs .cjs .jsx .ts .tsx .mts .cts'), ('sh', '.sh .bash .zsh .ksh .bats'),
                ('kw', '.go .rs .rb .kt .kts .scala .swift .php .pl .pm .lua'), ('c', '.c .h .cc .cpp .cxx .hpp .java .cs')):
    for e in exts.split():
        LANG[e] = k
IDENT = re.compile(r'[A-Za-z_][A-Za-z0-9_]{0,127}$')
KW = {'if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'elif', 'new', 'sizeof', 'function', 'do', 'try', 'with', 'match', 'when', 'until', 'unless', 'case', 'throw', 'await', 'yield', 'typeof', 'delete', 'void',
      'and', 'or', 'not', 'in', 'is', 'as', 'goto', 'puts', 'print', 'echo', 'defer', 'go', 'raise', 'assert', 'pass'}
KEYWORD_DEF = re.compile(r'^\s*(?:(?:export|default|pub(?:\([^)]*\))?|public|private|protected|internal|static|async|unsafe|extern|override|abstract|final|open|inline|suspend|local)\s+)*'
                         r'(?:def|fn|func|fun|function|sub|proc|class|struct|enum|trait|interface|impl|module|type|object|record|union)\b\s*\*?\s*'
                         r'(?:\([^)]*\)\s*)?(?:self\.)?([A-Za-z_][A-Za-z0-9_]*)')
TOP_ASSIGN = {
    'py': re.compile(r'^([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]*)?=(?!=)'),
    'js': re.compile(r'^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*[=:]'),
    'sh': re.compile(r'^(?:readonly\s+|export\s+|declare\s+(?:-\w+\s+)*)?([A-Za-z_][A-Za-z0-9_]*)='),
    'kw': re.compile(r'^(?:pub\s+)?(?:const|var|let|static|val)\s+(?:mut\s+)?([A-Za-z_][A-Za-z0-9_]*)|^([A-Z][A-Za-z0-9_]*)\s*=(?!=)'),
    'c': re.compile(r'^(?:(?:static|const|extern|public|private|protected|final|readonly)\s+)+[A-Za-z_][\w<>\[\],.*&:?]*\s+\*?([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|;|\[)'),
}
JS_METHOD = re.compile(r'^\s+(?:(?:static|async|get|set|public|private|protected|readonly|override)\s+)*\*?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^(){};=]*>\s*)?\([^;]*\)\s*(?::[^{;]*)?\{\s*$')
JS_ARROW = re.compile(r'^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)')
JS_MEMBER_FN = re.compile(r'^\s*(?:[A-Za-z_$][A-Za-z0-9_$]*\.)+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)')
SH_FUNC = re.compile(r'^\s*(?:function\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(\)')
# 8.9.36 (yaadgaar #179): a token may also be a type-parameter list (Java `<T> T m(`, `public static <K, V>`)
C_FUNC = re.compile(r'^\s*(?:(?:[A-Za-z_]|<[A-Za-z_?])[\w<>\[\],.*&:?]*\s+)+[*&]?([A-Za-z_][A-Za-z0-9_]*)\s*\([^;]*$')
# 8.9.36 (yaadgaar #179): C# members C_FUNC does not read (.cs files only, CS_NOW[0]): a property with an
# accessor list on its line (`int P { get; set; }`), and a member with an access modifier that is
# expression-bodied (`public int M() => 1;`, `public int P => x;`, ending in ;) or opens a block (`public
# int P {`, `public event E X {`) or ends at its name (an Allman property). A switch-expression arm
# (`Circle c => c.R,`) and a LINQ clause have no access modifier and no accessor list. An indexer
# (`this[int i]`) and a conversion operator are not read: `this` and a type are no names the callers
# gate can grep
CS_NOW = [False]
# 8.10.19: a Rust `mod` item (`mod x;`, `pub(crate) mod x {`; .rs files only, RS_NOW[0]). KEYWORD_DEF
# reads `module`, not `mod`, so brace_top took the line for an item keyword it cannot read
# (RS_OWNER_WORD) and left it unproven: a new crate module stopped the callers gate. `macro_rules!`
# stays unread (the sweep: reading it moved a line of a macro body from its fn-shaped line to the macro)
RS_NOW = [False]
# review of #177: only a line that is the whole `mod` header: `mod x;`, `mod x {` or `mod x` (Allman), then at
# most a // comment. A line that opens more after the `{` (`mod x { fn f() {`) is no `mod` line (the 8.10.16
# reading). Max's ruling 2026-12-19: only the header line names the module; a line in a mod body keeps the
# 8.10.16 reading (rs_owner never gives a line to a module)
RS_MOD = re.compile(r'^\s*(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?mod\s+(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:[;{]\s*)?(?://.*)?\Z')
CS_TOK = r'[A-Za-z_][\w<>\[\],.?]*\s+'
CS_PROP = re.compile(r'^\s*(?:' + CS_TOK + r')+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*(?:(?:public|private|protected|internal)\s+)*(?:get|set|init)\b')
CS_ACC = re.compile(r'^\s*(?:[A-Za-z_]+\s+)*?(?:public|private|protected|internal)\s+(?:' + CS_TOK + r')+([A-Za-z_][A-Za-z0-9_]*)\s*'
                    r'(?:<[^()=;]*>\s*)?(?:\([^;]*\)\s*=>.*;|=>.*;|\{|)\s*(?://.*)?$')
CS_NOT = {'get', 'set', 'init', 'add', 'remove', 'namespace', 'value', 'this'}
# 8.10.8 (yaadgaar #184): member kinds defname does not read. They are read only on base lines, by
# member_of() in the per-file loop, and only to record the member's name IN ADDITION: the owner the
# 8.10.7 walk finds (the class) is still recorded, every proof still reads defname (ADR-0645: no name
# the 8.10.7 program recorded is dropped, no proof changes). A kind whose line shape can also be a
# statement in a body is read only in a class body (host_of): a C# member with no access modifier, a
# JS/TS property with no modifier, a Swift computed var with no modifier. Not read (no name the
# callers gate can grep, or a value, not code): fields and properties with an initializer and no
# accessor, Python class attributes, C# indexers (`this[`), operators. A conversion operator to a
# keyword type (`operator int(`, C_FUNC reads `int`) records no name: its line is unproven (ADR-1575)
# C#: a generic method with a block body or an Allman one (`T Get<T>(int x) where T : new()`)
CS_GENERIC = re.compile(r'^\s*(?:' + CS_TOK + r')+([A-Za-z_][A-Za-z0-9_]*)\s*<[^()=;]*>\s*\([^;]*$')
# C#: an expression-bodied method or property (`int M() => 1;`, `int P => x;`, `=>` at the end of the
# line); not a line that ends in `,` (a switch-expression arm)
CS_ARROW = re.compile(r'^\s*(?:' + CS_TOK + r')+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^()=;]*>\s*)?(?:\([^;]*\)\s*)?=>(?!.*,\s*(?://.*)?$).*$')
# C#: a tuple return type (`public (int a, int b) M() {`, `(int, string)? N(int x) => ...;`)
CS_TUPLE = re.compile(r'^\s*(?:[A-Za-z_][A-Za-z0-9_]*\s+)*\((?:[^()]|\([^()]*\))*\)\??(?:\[\])*\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^()=;]*>\s*)?\((?:[^;]*$|.*=>.*$)')
# C#: attributes on the member's line (`[Obsolete] public void M() {`): the text after them is read
CS_ATTRS = re.compile(r'(\s*)(?:\[(?:[^\[\]"]|"(?:[^"\\]|\\.)*"|\[[^\[\]]*\])*\]\s*)+(?=[A-Za-z_(<])')
# C#: a type declaration with modifiers KEYWORD_DEF does not list (`public partial class Foo : Bar`)
CS_TYPE = re.compile(r'^\s*(?:(?:public|private|protected|internal|static|abstract|sealed|partial|readonly|ref|unsafe|new|file)\s+)*'
                     r'(?:class|struct|interface|record(?:\s+(?:class|struct))?|enum)\s+([A-Za-z_][A-Za-z0-9_]*)')
CS_ACCESS = re.compile(r'^\s*(?:[A-Za-z_]+\s+)*?(?:public|private|protected|internal)\s')
# a C# or C++ keyword type: C_FUNC reads it as the name of a conversion operator (`operator int(`)
TYPE_KW = {'bool', 'byte', 'sbyte', 'char', 'decimal', 'double', 'float', 'int', 'uint', 'nint', 'nuint', 'long', 'ulong', 'short',
           'ushort', 'object', 'string', 'dynamic', 'void', 'var', 'unsigned', 'signed', 'auto', 'wchar_t', 'char8_t', 'char16_t', 'char32_t'}
# JS/TS: a class property that holds a function (`handle = () => {`, `private load = async (x) => {`,
# `static #run = function () {`)
JS_PROP_FN = re.compile(r'^\s*(?:@[A-Za-z_$][\w$.]*(?:\([^)]*\))?\s+)*((?:(?:public|private|protected|readonly|static|override|declare|abstract|accessor)\s+)*)#?'
                        r'([A-Za-z_$][A-Za-z0-9_$]*)\s*[?!]?\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^()]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)')
# Swift: a computed property (`var x: Int {`, no initializer). Not one of an opaque type (`var body: some
# View {`): a protocol requirement the framework calls, which no code spells (its name, `body` in every
# SwiftUI view, is over the callers gate's read budget in a real app); the owner stays named
SW_VAR = re.compile(r'^\s*(?:@[A-Za-z_][\w.]*(?:\([^)]*\))?\s+)*((?:(?:public|private|fileprivate|internal|open|package|static|class|override|final|nonisolated|dynamic|mutating|nonmutating)(?:\([^)]*\))?\s+)*)'
                    r'var\s+([A-Za-z_][A-Za-z0-9_]*)\s*:(?!\s*some\b)\s*[^={]+\{')
# Kotlin: a property with a getter or setter (`val x: Int get() = 1`, or the accessor on the next line)
KT_PROP = re.compile(r'^\s*(?:@[A-Za-z_][\w.]*(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|override|open|final|abstract|lateinit|inline|external|actual|expect)\s+)*'
                     r'(?:val|var)\s+(?:<[^>]*>\s*)?(?:[A-Za-z_][\w<>?, ]*\.)?([A-Za-z_][A-Za-z0-9_]*)\b(.*)$')
KT_ACCESSOR = re.compile(r'\s*(?:(?:public|private|protected|internal|override|inline)\s+)*(?:get|set)\s*\(')
# 8.10.17 (yaadgaar #191.8): a Kotlin class-like declaration with its modifiers (`enum class E`, `data class
# E(`, `sealed interface E`, `fun interface E`, `companion object E`). KEYWORD_DEF reads `enum` or `fun` as
# the kind, so `enum class E` named `class` and `fun interface E` named `interface` (over every grep budget:
# a false stop); there defname now names E. A head KEYWORD_DEF does not read at all (a modifier it does
# not list) is a member kind: member_of names it IN ADDITION, the owner walk is unchanged (ADR-0645)
KT_DEF = re.compile(r'^\s*(?:@[A-Za-z_][\w.]*(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|abstract|open|final|sealed|data|enum|inner|value|annotation|companion|expect|actual|external)\s+)*'
                    r'(?:fun\s+interface|class|interface|object)\s+([A-Za-z_][A-Za-z0-9_]*)')
KT_NOW = [False]
# the header of a class-like body, per kind: C# and C/C++/Java, JS/TS, Swift, Kotlin
HOST = {
    'cs': re.compile(r'^\s*(?:\[.*\]\s*)?(?:(?:public|private|protected|internal|static|abstract|sealed|partial|readonly|ref|unsafe|new|file)\s+)*(?:class|struct|interface|record)\b'),
    'js': re.compile(r'^\s*(?:@[\w$.]+(?:\([^)]*\))?\s+)*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\b|(?:=|\breturn)\s*class\b'),
    'swift': re.compile(r'^\s*(?:@[A-Za-z_][\w.]*(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|package|final|indirect)\s+)*'
                        r'(?:class|struct|enum|extension|protocol|actor)\s+(?!(?:var|let|func|subscript|init)\b)[A-Za-z_]'),
    'kt': re.compile(r'^\s*(?:@[A-Za-z_][\w.]*(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|abstract|open|final|sealed|data|enum|inner|value|annotation|companion|expect|actual)\s+)*(?:class|interface|object)\b'),
}
# 8.10.8 (review of PR #167, R5): a member-kind name with more `git grep -w` hits in the tree than the
# callers gate can read for one symbol (CALLER_READ_BUDGET x CALLER_PAGE in build-engine.js, a test
# holds them equal) is not recorded: the plan check would give it a finding no planner can meet (map
# every hit). Its owner stays recorded: the 8.10.7 reading, so nothing 8.10.7 refused is accepted
MEMBER_HIT_BUDGET = 200
_member_hits = {}
def member_hits(name):
    # the lines of the tree that hold name as a word (git grep -w -F -I, the callers.py flags), the
    # excluded paths (the plan doc, the frozen tests) left out
    if name not in _member_hits:
        r = subprocess.run(G + ['grep', '-c', '-z', '-I', '-w', '-F', '--no-color', '-e', name, tree, '--', '.'] + [':(exclude,literal)' + x for x in sorted(excl)], capture_output=True)
        if r.returncode not in (0, 1):
            sys.exit(r.stderr.decode('utf-8', 'replace'))
        n = 0
        for rec in r.stdout.split(b'\n'):
            if rec:
                c = rec.rsplit(b'\0', 1)[-1]
                if not c.isdigit():
                    sys.exit('unparseable git grep -c output: ' + repr(rec[:200]))
                n += int(c)
        _member_hits[name] = n
    return _member_hits[name]
# 8.10.8 (yaadgaar #188): a lone { is the Allman body of the line above unless that line ends a
# statement: a ; at its end (after a // comment is cut when no quote precedes it), or a close-only line
# that holds a ; or is a } alone (a ) alone closes a multi-line signature: it leads to the header)
ENDS_STMT = re.compile(r';\s*(?:/\*.*\*/\s*)*$')
# 8.9.26 (yaadgaar #134, #135, #158): one pattern for every Rust impl header, plain or generic. An
# inherent impl (impl X, impl<T> a::X<T>) is named by its type's last path segment. A trait impl
# (impl a::Trait for X) has two names: the trait's last path segment, and its SELF TYPE: the first type
# name after `for` and its &, 'a, mut and dyn markers, as its last path segment without generics (for &X
# is X, for Box<X> is Box). No readable self type ([T], (A, B), fn(), *const T, <T as Tr>::U), or a
# blanket impl over one of the impl's own generics (for T, for &T): the trait name only
RS_GEN = r'<(?:[^<>-]|<(?:[^<>-]|<[^<>-]*>)*>)*>'
RS_IMPL = re.compile(r'^\s*(?:(?:default|unsafe)\s+)*impl\b\s*(' + RS_GEN + r')?\s*(?:!\s*)?(?:[A-Za-z_][A-Za-z0-9_]*::)*([A-Za-z_][A-Za-z0-9_]*)'
                     r'(?:\s*' + RS_GEN + r')?(?:\s+for\s+((?:&\s*(?:\'[A-Za-z_][A-Za-z0-9_]*\s+)?|mut\s+|dyn\s+)*)'
                     r'(?:[A-Za-z_][A-Za-z0-9_]*::)*([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_(]))?')
RS_KW = {'fn', 'unsafe', 'extern', 'impl', 'dyn', 'mut', 'for', 'where', 'Self', 'self', 'crate', 'super', 'const'}
def rs_impl(line):
    m = RS_IMPL.match(line)
    if not m:
        return None
    gen, trait, marks, self_t = m.groups()
    params = set()
    if gen:
        depth, cur = 0, ''
        for c in gen[1:-1] + ',':
            if c == ',' and depth == 0:
                p = re.match(r'\s*(?:const\s+)?([A-Za-z_][A-Za-z0-9_]*)', cur)
                if p:
                    params.add(p.group(1))
                cur = ''
                continue
            depth += (c == '<') - (c == '>')
            cur += c
    if self_t is None or self_t in RS_KW or self_t in KW or (self_t in params and 'dyn' not in marks):
        return [trait]
    return [trait, self_t] if self_t != trait else [trait]
def def_names(lang, line):
    # every name of a definition line: both names of a Rust trait impl, else the one defname gives
    ns = rs_impl(line) if lang == 'kw' else None
    if ns and ns[0] not in KW:
        return [x for x in ns if x not in KW]
    d = mk_defname(line) if lang == 'mk' else defname(lang, line)
    return [d] if d else []
# 8.9.13: a Rust line comment (//, ///, //!). Comment deferral and the signature closer apply to
# .rs files only; every other language keeps the attribution of 8.9.12
RS_COMMENT = re.compile(r'^\s*//')
# 8.10.22 (yaadgaar #205): the closers that can lead a line before a definition header
# (`; public void Evil()`, `} void f() {`, `); void f() {`, `]; void f() {`)
LEAD_CLOSERS = ';})]'
def block_end(t, i, depth, nest):
    # 8.10.22 (yaadgaar #205): the index after the `*/` that closes a block comment open at depth `depth`
    # when t[i:] starts (nest: Rust, where `/*` nests), or -1 when it does not close on the line
    while depth:
        j = t.find('*/', i)
        k = t.find('/*', i) if nest else -1
        if j < 0:
            return -1
        if 0 <= k < j:
            depth, i = depth + 1, k + 2
        else:
            depth, i = depth - 1, j + 2
    return i
def lead_split(t, ext, lead=False):
    # 8.10.22 (yaadgaar #205): line t whose code starts with leading closers and comments that close on
    # the line (`/* c */`, Rust nested; Lua `--[[ c ]]`), in any order: (its indent, the first closer or
    # '' when only comments lead, the code after them, whether a comment follows a closer), else None
    # (no closer or comment leads; or nothing, a line comment or an unclosed block comment follows).
    # lead: t is the text after a `*/` that closes a comment the line starts in
    i = len(t) - len(t.lstrip())
    first, cmt = '', False
    block = ext not in ('.rb', '.pl', '.pm', '.lua')
    while True:
        while i < len(t) and t[i] in ' \t':
            i += 1
        if block and t.startswith('/*', i):
            j = block_end(t, i + 2, 1, ext == '.rs')
            if j < 0:
                return None
            i, lead, cmt = j, True, cmt or bool(first)
            continue
        m = re.match(r'--\[(=*)\[', t[i:]) if ext == '.lua' else None
        if m:
            j = t.find(']' + m.group(1) + ']', i + m.end())
            if j < 0:
                return None
            i, lead, cmt = j + len(m.group(1)) + 2, True, cmt or bool(first)
            continue
        if i < len(t) and t[i] in LEAD_CLOSERS:
            first = first or t[i]
            i, lead = i + 1, True
            continue
        break
    r = t[i:].rstrip()
    if not lead or not r or r.startswith('//') or (ext in ('.php', '.pl', '.pm', '.rb') and r.startswith('#') and not r.startswith('#[')) or (ext == '.lua' and r.startswith('--')):
        return None
    return (t[:len(t) - len(t.lstrip())], first, r, cmt)
# 8.10.30 (yaadgaar #217): the annotation forms that can lead a header, per extension: `@Name`,
# `@a.b.Name`, each with an optional balanced `(...)`; `#[...]` and `#![...]`; a C# `[...]`. Not Ruby
# (`@ivar`), Perl (`@arr`) or PHP `@` (error suppression); a JS `[` is a destructuring target
ANN_AT = ('.java', '.kt', '.kts', '.scala', '.swift', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts')
ANN_HASH = ('.rs', '.php')
# review of PR #187 (F3): compiled and matched at an offset, so a long run of annotations is read in linear time
ANN_NAME = re.compile(r'@(?!interface\b)[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*')
# review of PR #187 (F1): a top-level if/for/switch makes a later `;` part of its header (a Go init
# statement `} else if err := f(); err != nil {`), not a statement boundary
CTL_INIT = re.compile(r'(?:if|for|switch)\b')
# review of PR #187 (F1, F2): a segment that starts with a control keyword holds no hidden header; a
# segment that starts with a definition keyword (after modifiers) is a header shape
SEG_CTL = re.compile(r'(?:if|for|while|switch|else|try|do|catch|finally|loop|match|select)\b')
SEG_HDR = re.compile(r'(?:(?:export|default|pub(?:\([^)]*\))?|public|private|protected|internal|static|async|unsafe|extern|override|abstract|final|open|inline|suspend|local|sealed|data|virtual|const)\s+)*'
                     r'(?:def|fn|func|fun|function|sub|proc|class|struct|enum|trait|interface|impl|module|object|record|union)\b')
def skip_str(s, i, ext):
    # 8.10.30 (yaadgaar #217): s[i] opens a quoted literal ('...', "...", `...`; a Rust ' only as a char
    # literal): the index after it, i + 1 when s[i] opens none here, or -1 when it does not close on the line
    q = s[i]
    if q == "'" and ext == '.rs':
        m = re.match(r"'(?:\\u\{[0-9A-Fa-f]{1,6}\}|\\.|[^'\\])'", s[i:])
        return i + m.end() if m else i + 1
    j = i + 1
    while j < len(s):
        if s[j] == '\\':
            j += 2
            continue
        if s[j] == q:
            return j + 1
        j += 1
    return -1
def balanced(s, i, ext):
    # 8.10.30 (yaadgaar #217): s[i] is `(` or `[`: the index after its quote-aware match, else -1
    depth, j = 0, i
    while j < len(s):
        c = s[j]
        if c in '"\'`':
            j = skip_str(s, j, ext)
            if j < 0:
                return -1
            continue
        if c in '([{':
            depth += 1
        elif c in ')]}':
            depth -= 1
            if depth == 0:
                return j + 1
        j += 1
    return -1
def strip_ann(r, ext):
    # 8.10.30 (yaadgaar #217): r with its leading annotations or attributes (ANN_AT, ANN_HASH, C# [...])
    # stripped, or None when none leads (or one does not close on the line, or nothing follows)
    i, n = 0, len(r)
    while True:
        while i < n and r[i] in ' \t':
            i += 1
        m = ANN_NAME.match(r, i) if ext in ANN_AT else None
        if m:
            i = m.end()
            k = i
            while k < n and r[k] in ' \t':
                k += 1
            if k < n and r[k] == '(':
                i = balanced(r, k, ext)
                if i < 0:
                    return None
            continue
        if ext in ANN_HASH and (r.startswith('#[', i) or r.startswith('#![', i)):
            i = balanced(r, r.index('[', i), ext)
            if i < 0:
                return None
            continue
        if ext == '.cs' and r.startswith('[', i):
            i = balanced(r, i, ext)
            if i < 0:
                return None
            continue
        break
    s = r[i:].strip()
    return s if i and s else None
def lead_tail(r, ext):
    # 8.10.30 (yaadgaar #217): the code r after leading closers, read past its first header place: (the
    # text after each `{` and after each top-level `;`, whether the line leaves two `{` open at its end or
    # holds code after a top-level `;`). A `;` is top-level on no open bracket and after no `)` or `]`
    # that closes a bracket of a line above (a Go `}, d); err != nil {`: the `;` of an if header). A `{`
    # that closes on the line (a TS type literal `}: { a: T }) => {`) leaves none open. Quote-aware; a
    # `//` comment (and `#` in Ruby, Perl and PHP, `--` in Lua) ends the code, a block comment that
    # closes on the line is stepped over. A line whose code does not end on it (an unclosed literal or
    # comment) has no tail: ([], False). Each text runs to the next `{` or top-level `;` (that one
    # included), and is cut only when the line triggers, so a long minified line costs linear time
    cuts, under, semi, stack, i, n, ctl = [], False, None, [], 0, len(r), False
    line_cmt = ('//',) + (('#',) if ext in ('.rb', '.pl', '.pm') or ext == '.php' else ()) + (('--',) if ext == '.lua' else ())
    while i < n:
        c = r[i]
        if c in '"\'`' and not (c == '`' and ext in ('.rs', '.go', '.lua', '.pl', '.pm', '.rb')):
            i = skip_str(r, i, ext)
            if i < 0:
                return ([], False)
            continue
        if any(r.startswith(x, i) for x in line_cmt) and not (ext == '.php' and r.startswith('#[', i)):
            break
        if r.startswith('/*', i) and ext not in ('.rb', '.pl', '.pm', '.lua'):
            j = block_end(r, i + 2, 1, ext == '.rs')
            if j < 0:
                return ([], False)
            i = j
            continue
        if c in '([':
            stack.append(c)
        elif c in ')]}':
            if stack:
                stack.pop()
            elif c != '}':
                under = True
        elif c == '{':
            stack.append(c)
            cuts.append(i)
            ctl = False
        elif not stack and (c.isalpha() or c == '_') and (i == 0 or not (r[i - 1].isalnum() or r[i - 1] in '_$')):
            m = CTL_INIT.match(r, i)
            if m:
                ctl = True
                i = m.end()
                continue
        elif c == ';' and not stack and not ctl:
            cuts.append(i)
            if not under and semi is None:
                semi = i
        i += 1
    if not (stack.count('{') >= 2 or (semi is not None and code_left(r[semi + 1:], ext))):
        return ([], False)
    return ([r[a + 1:b + 1] for a, b in zip(cuts, cuts[1:] + [n])], True)
def code_left(s, ext):
    # 8.10.30 (yaadgaar #217): s holds code, not only closers, commas, `;` and comments
    s = re.sub(r'/\*.*?\*/', ' ', s) if ext not in ('.rb', '.pl', '.pm', '.lua') else s
    for x in ('//',) + (('#',) if ext in ('.rb', '.pl', '.pm', '.php') else ()) + (('--',) if ext == '.lua' else ()):
        if x in s:
            s = s[:s.index(x)]
    return bool(re.sub(r'[\s})\],;]', '', s))
def seg_names(lang, line):
    # review of PR #187 (F2): the names of a keyword-led header in a lead_tail segment: a Rust impl, a
    # definition keyword (KEYWORD_DEF), a JS `const f = () =>`, a C-family typed method (C_FUNC, not after
    # a keyword). No JS_METHOD or other call shape (`k(function () {` is a call)
    ns = rs_impl(line) if lang == 'kw' else None
    if ns and ns[0] not in KW:
        return [x for x in ns if x not in KW]
    for rx in [KEYWORD_DEF] + ([JS_ARROW] if lang == 'js' else [C_FUNC] if lang == 'c' else []):
        m = rx.match(line)
        if m and m.group(1) not in KW and (rx is not C_FUNC or line.split()[0] not in KW or line.split()[0] == 'void'):
            return [m.group(1)]
    return []
def defname(lang, line):
    first = line.split()[0] if line.strip() else ''
    ns = rs_impl(line) if lang == 'kw' else None
    if ns and ns[0] not in KW:
        return ns[0]
    m = RS_MOD.match(line) if lang == 'kw' and RS_NOW[0] else None
    if m and m.group(1) not in KW:
        return m.group(1)
    for rx in ([KEYWORD_DEF, JS_ARROW, JS_MEMBER_FN, JS_METHOD] if lang == 'js' else [SH_FUNC, KEYWORD_DEF] if lang == 'sh'
               else [KEYWORD_DEF, C_FUNC, CS_PROP, CS_ACC] if lang == 'c' and CS_NOW[0] else [KEYWORD_DEF, C_FUNC] if lang == 'c' else [KEYWORD_DEF]):
        m = rx.match(line)
        # 8.9.36 (yaadgaar #179): a C-family header may start with void (`void m() {`: Java package-private)
        if m and m.group(1) not in KW and (rx is not C_FUNC or first not in KW or first == 'void') and (rx not in (CS_PROP, CS_ACC) or (first not in KW and m.group(1) not in CS_NOT and not re.search(r'\boperator\b', line))):
            if KT_NOW[0] and lang == 'kw' and m.group(1) in ('class', 'interface'):
                # 8.10.17 (yaadgaar #191.8): `enum class E`, `fun interface E`: the name is E
                k = KT_DEF.match(line)
                if k and k.group(1) not in KW:
                    return k.group(1)
            return m.group(1)
    m = TOP_ASSIGN[lang].match(line)
    n = m and next((g for g in m.groups() if g), None)
    if n and n not in KW:
        return n
    return None
def indent(line):
    # yaadgaar #170.4: Python resets the column at a form feed (\x0c); this count does not (a \x0c is
    # no indent here, and the text after it is measured from the line start). The outcomes seen
    # are conservative: the line reads as deeper or shallower than Python reads it, and the hunk
    # names an outer definition or is unattributed
    return len(line) - len(line.lstrip(' \t'))
# 8.9.26 review B2 (Max 2026-12-02): a small Rust lexer. It knows strings ("..", b"..", c".." with
# escapes), raw strings (r#".."#, br, cr, any number of #), char literals ('x', '\n', '\u{..}', b'x')
# apart from lifetimes ('a, 'static), line and doc comments, and nested block comments. It tracks the
# ( [ { stack. It returns (stack, mode, low): mode None is code, ('s',) a string, ('r', n) a raw
# string with n hashes, ('c', n) a block comment n deep, 'err' text it cannot classify (a stray ',
# a mismatched or extra closer); low is the smallest stack depth reached. Callers fail closed on err.
# 8.9.27: with a list as end, the lexer stops where an item that starts on an empty stack ends (a ;
# on an empty stack, or the } that empties it) and appends the index after that character
RS_RAW = re.compile(r'[bc]?r(#*)"')
RS_CHAR = re.compile(r"'(?:[^'\\\n]|\\(?:[nrt\\0'\"]|x[0-9A-Fa-f]{2}|u\{[0-9A-Fa-f_]{1,8}\}))'")
RS_LIFE = re.compile(r"'[A-Za-z_][A-Za-z0-9_]*(?!')")
RS_PAIR = {')': '(', ']': '[', '}': '{'}
RS_PWS = '\t\n\x0b\x0c\r \x85\u200e\u200f\u2028\u2029'
def rs_lex(text, stack=(), mode=None, top=False, end=None):
    # top: text starts at line 1 of a file. Review N6: an 'err' state stays 'err' in every later call.
    # Reviews B4-B6: rustc strips a UTF-8 BOM, then skips a first line that starts with #! as a
    # shebang unless whitespace and comments after #! lead to [ (an inner attribute). The lexer
    # strips one BOM and reads the rest of line 1 after #!: it starts with [ -> code; it is empty or
    # starts with / (a comment rustc may skip across lines) -> err (fail closed); else a shebang
    st, i, n = list(stack), 0, len(text)
    low = len(st)
    if mode == 'err':
        return st, 'err', low
    if top and mode is None:
        if text.startswith('\ufeff'):
            i = 1
        if text.startswith('#!', i):
            k = text.find('\n', i)
            # security review: skip only rustc's Pattern_White_Space, never str.strip()'s wider set
            rest = text[i + 2:n if k < 0 else k].lstrip(RS_PWS)
            # 8.10.1 (yaadgaar #162.1): only a // or /* (a comment rustc may skip across lines) is err; a
            # / that starts no comment (#!/usr/bin/env ...) is no [ token, so rustc skips the line
            if not rest or rest.startswith(('//', '/*')) or ord(rest[0]) > 126 or ord(rest[0]) < 32:
                return st, 'err', low
            if not rest.startswith('['):
                i = n if k < 0 else k
    while i < n:
        if mode is not None:
            if mode[0] == 's':
                while i < n and text[i] != '"':
                    i += 2 if text[i] == '\\' else 1
                if i >= n:
                    break
                i, mode = i + 1, None
            elif mode[0] == 'r':
                k = text.find('"' + '#' * mode[1], i)
                if k < 0:
                    break
                i, mode = k + 1 + mode[1], None
            else:
                d = mode[1]
                while i < n and d:
                    if text.startswith('/*', i):
                        d, i = d + 1, i + 2
                    elif text.startswith('*/', i):
                        d, i = d - 1, i + 2
                    else:
                        i += 1
                mode = ('c', d) if d else None
            continue
        c = text[i]
        word = i > 0 and (text[i - 1].isalnum() or text[i - 1] == '_')
        if text.startswith('//', i):
            k = text.find('\n', i)
            i = n if k < 0 else k
        elif text.startswith('/*', i):
            mode, i = ('c', 1), i + 2
        elif not word and c in 'bcr' and RS_RAW.match(text, i):
            m = RS_RAW.match(text, i)
            mode, i = ('r', len(m.group(1))), m.end()
        elif not word and c in 'bc' and text.startswith('"', i + 1):
            mode, i = ('s',), i + 2
        elif c == '"':
            mode, i = ('s',), i + 1
        elif c == "'":
            m = RS_CHAR.match(text, i) or RS_LIFE.match(text, i)
            if not m:
                return st, 'err', low
            i = m.end()
        elif c in '([{':
            st.append(c)
            i += 1
        elif c in ')]}':
            if not st or st.pop() != RS_PAIR[c]:
                return st, 'err', low
            low = min(low, len(st))
            i += 1
            if end is not None and c == '}' and not st:
                end.append(i)
                return st, mode, low
        else:
            i += 1
            if end is not None and c == ';' and not st:
                end.append(i)
                return st, mode, low
    return st, mode, low
# a column-0 line that starts a Rust item (an attribute and a comment count before a next item)
RS_ITEM = re.compile(r'(?:pub(?:\([^)]*\))?\s+)?(?:(?:unsafe|async|const|extern|default)\s+)*(?:fn|impl|struct|enum|trait|mod|use|const|static|type|union|macro_rules!)\b')
def rs_attr_line(t):
    # 8.9.26 security review: t is exactly one closed outer attribute at column 0 (#[ to its
    # matching ], read by the lexer, so a ] in a string does not close it), then only blanks or a
    # // comment. #![..], two attributes, or code after the ] is no attribute line
    if not t.startswith('#['):
        return False
    for k, c in enumerate(t):
        if c == ']':
            st, mode, _ = rs_lex(t[:k + 1])
            if mode == 'err':
                return False
            if mode is None and not st:
                rest = t[k + 1:].strip()
                return not rest or rest.startswith('//')
    return False
def new_impl_block(added, i, prev, nxt, before, new_before):
    # 8.9.26 (yaadgaar #134, #158): added[i] is a Rust impl header that opens a WHOLE new top-level
    # block. Proof, all of it, else unproven (fail closed: the re-add rule applies):
    # - the header is at column 0 and ends with {; the added lines of the hunk before it are blank, or
    #   column-0 /// doc comments, or lines that hold exactly one closed #[...] attribute (rs_attr_line);
    # - review B2: the lexer, run over the whole base file up to the hunk, ends in code (no string,
    #   char or comment open) with no open ( [ {;
    # - guards: the nearest non-blank base line before the hunk is none (start of file), a lone } or
    #   }; at column 0, or a column-0 item line that ends in ; (use x;); the nearest non-blank base
    #   line after the hunk is none (end of file), a column-0 item start, an attribute or a comment;
    # - the lexer, run over the added lines from the header on: the header leaves exactly its {
    #   open; every later line keeps that { open (the depth never drops below 1 inside a line) and is
    #   indented; the first line that closes it is a lone } at column 0 and ends in code. Strings,
    #   chars, comments and macro calls inside the block are allowed: the lexer balances them
    h = added[i]
    if not RS_IMPL.match(h) or not h.rstrip().endswith('{') or indent(h) != 0:
        return False
    if any(t.strip() and not (t.startswith('///') or rs_attr_line(t)) for t in added[:i]):
        return False
    if prev is not None and prev.rstrip() not in ('}', '};') and not (RS_ITEM.match(prev) and prev.rstrip().endswith(';')):
        return False
    if nxt is not None and not (RS_ITEM.match(nxt) or nxt.startswith(('#[', '#![', '//'))):
        return False
    st, mode, _ = rs_lex('\n'.join(before) + '\n', top=True)
    if st or mode is not None:
        return False
    # review B3: the insertion point's real context is the NEW file (an earlier hunk can open a
    # string the base never sees): the new file up to the header must end in code too
    st, mode, _ = rs_lex('\n'.join(new_before()) + '\n', top=True)
    if st or mode is not None:
        return False
    st, mode, _ = rs_lex('\n'.join(added[:i]) + '\n')
    if st or mode is not None:
        return False
    st, mode, _ = rs_lex(h + '\n')
    if st != ['{'] or mode is not None:
        return False
    for t in added[i + 1:]:
        st, mode, low = rs_lex(t + '\n', st, mode)
        if mode == 'err':
            return False
        if low == 0:
            return not st and mode is None and t.rstrip() == '}'
        if t.strip() and indent(t) == 0:
            return False
    return False
# 8.9.27 (yaadgaar #159, #160): a column-0 Rust line that starts an item, and the text that may
# follow the item's end on its last line (blanks, one ; after a }, a // comment)
RS_DEF_ITEM = re.compile(r'(?:pub(?:\([^)]*\))?\s+)?(?:(?:unsafe|async|const|default|extern(?:\s+"[^"\\]*")?)\s+)*(?:fn|impl|struct|enum|trait|mod|const|static|type|union)\b')
RS_OWNER = re.compile(r'\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:unsafe|async|const|default|extern(?:\s+"[^"\\]*")?)\s+)*(?:fn|impl|trait|mod|struct|enum|union)\b')
RS_OWNER_WORD = re.compile(r'\b(?:fn|impl|trait|mod|struct|enum|union|macro_rules)\b')
RS_TAIL = re.compile(r'\s*;?\s*(?://.*)?\Z')
def rs_states(text_lines):
    # the lexer state (stack, mode) at the start of each line, and after the last one; and, for each,
    # the line that opened each stack entry (review of PR #143, B2)
    out, own, st, mode, ln = [], [], [], None, ()
    for j, t in enumerate(text_lines):
        out.append((tuple(st), mode))
        own.append(ln)
        st, mode, low = rs_lex(t + '\n', st, mode, top=(j == 0))
        ln = ln[:low] + (j,) * (len(st) - low)
    out.append((tuple(st), mode))
    own.append(ln)
    return out, own
def rs_item_end(added, i):
    # the item that starts at added[i] on an empty stack: the index of the added line it ends on;
    # -1 when it does not end in the hunk; None when the lexer fails or other text follows its end
    st, mode = [], None
    for k in range(i, len(added)):
        e = []
        st, mode, _ = rs_lex(added[k] + '\n', st, mode, end=e)
        if mode == 'err':
            return None
        if e:
            return k if RS_TAIL.match(added[k], e[0]) else None
    return -1
# 8.9.27 (yaadgaar #160): the other brace languages have no lexer. A column-0 definition line in them
# is an addition only when it opens or closes no comment and leaves no quote or JS regex literal
# open (a multi-line ` or """ string closes in a later added line of the same hunk), and the
# nearest code line before it in the NEW file (comment lines stepped over) is at column 0 and opens
# nothing (it does not end with { ( [ , = or :)
BRACE_NOTE = re.compile(r'\s*(?:\*|/\*|//)')
BRACE_EXT = {'.go', '.kt', '.kts', '.scala', '.swift', '.php'}
JS_RX_BEFORE = re.compile(r'(?:^|[=(\[,!&|?:{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|void|delete|throw|new|yield|await))\s*\Z')
def brace_scan(t, later, js):
    # (bad, net bracket change, lowest running depth on the line): ( [ { and ) ] } counted as one
    # depth (review of PR #143, B3), past quotes, comments and JS regexes
    i, n, d, low = 0, len(t), 0, 0
    while i < n:
        if t.startswith('//', i):
            break
        if t.startswith(('/*', '*/'), i):
            return True, d, low
        if js and t[i] == '/' and JS_RX_BEFORE.search(t, 0, i):
            # a regex literal: to its closing / outside a [...] class
            i, cls = i + 1, False
            while i < n and (cls or t[i] != '/'):
                cls = (cls or t[i] == '[') and t[i] != ']'
                i += 2 if t[i] == '\\' else 1
            if i >= n:
                return True, d, low
            i += 1
            continue
        q = '"""' if t.startswith('"""', i) else t[i] if t[i] in '"\'`' else None
        if q is None:
            d += (t[i] in '([{') - (t[i] in ')]}')
            low = min(low, d)
            i += 1
            continue
        i += len(q)
        while i < n and not t.startswith(q, i):
            i += 2 if t[i] == '\\' else 1
        if i >= n:
            return len(q) == 1 and q != '`' or not any(q in x for x in later), d, low
        i += len(q)
    return False, d, low
def brace_count(t, js):
    # 8.9.33 (review of PR #152): the net bracket change of a line that starts and ends in plain code
    # (the multi-line scan says so), or None: brace_scan's reading, where a /* ... */ comment closed
    # on the line is stepped over (an unclosed one, or a string or regex left open: None)
    i, n, d = 0, len(t), 0
    while i < n:
        if t.startswith('//', i):
            break
        if t.startswith('/*', i):
            e = t.find('*/', i + 2)
            if e < 0:
                return None
            i = e + 2
            continue
        if t.startswith('*/', i):
            return None
        if js and t[i] == '/' and JS_RX_BEFORE.search(t, 0, i):
            i, cls = i + 1, False
            while i < n and (cls or t[i] != '/'):
                cls = (cls or t[i] == '[') and t[i] != ']'
                i += 2 if t[i] == '\\' else 1
            if i >= n:
                return None
            i += 1
            continue
        q = '"""' if t.startswith('"""', i) else t[i] if t[i] in '"\'`' else None
        if q is None:
            d += (t[i] in '([{') - (t[i] in ')]}')
            i += 1
            continue
        i += len(q)
        while i < n and not t.startswith(q, i):
            i += 2 if t[i] == '\\' else 1
        if i >= n:
            return None
        i += len(q)
    return d
def js_count(t, dot=True):
    # 8.9.33 (delta review of PR #152): the net bracket change of a JS line that starts and ends in
    # plain code, or None. A / is read as the multi-line scan reads it: a division after a ) of a
    # call or group, a name, a number, a property or a ] (js_paren_div, js_name_div); a regex at an
    # expression start (js_certain_rx); else both readings are counted (a regex to its closing /,
    # and a division), and two counts that differ are None. dot: the line before may end in a . (as
    # in ml_states: a keyword at the line start decides nothing then). A one-line template is stepped over (a
    # / or a comment inside its ${...}: None); a comment closed on the line is stepped over
    n, forks = len(t), [0]
    def skip_q(i, q):
        while i < n and t[i] != q:
            i += 2 if t[i] == '\\' else 1
        return i + 1 if i < n else None
    def tpl(i):
        while i is not None and i < n:
            if t[i] == '\\':
                i += 2
            elif t[i] == '`':
                return i + 1
            elif t.startswith('${', i):
                i, dep = i + 2, 0
                while i is not None and i < n:
                    c = t[i]
                    if c == '/':
                        return None
                    if c in '"\'':
                        i = skip_q(i + 1, c)
                    elif c == '`':
                        i = tpl(i + 1)
                    elif c == '{':
                        dep, i = dep + 1, i + 1
                    elif c == '}':
                        if not dep:
                            break
                        dep, i = dep - 1, i + 1
                    else:
                        i += 1
                if i is None or i >= n:
                    return None
                i += 1
            else:
                i += 1
        return None
    def code(i, d):
        while i < n:
            c = t[i]
            if t.startswith('//', i):
                return d
            if t.startswith('/*', i):
                e = t.find('*/', i + 2)
                if e < 0:
                    return None
                i = e + 2
                continue
            if c == '/':
                if js_paren_div(t, i) or js_name_div(t, i):
                    i += 1
                    continue
                j, cls = i + 1, False
                while j < n and (cls or t[j] != '/'):
                    cls = (cls or t[j] == '[') and t[j] != ']'
                    j += 2 if t[j] == '\\' else 1
                closed = j < n
                if js_certain_rx(t, i, dot):
                    if not closed:
                        return None
                    i = j + 1
                    continue
                if not closed:
                    if js_slash(t, i) == 'rx':
                        return None
                    i += 1
                    continue
                forks[0] += 1
                if forks[0] > ML_FORKS:
                    return None
                a, b = code(j + 1, d), code(i + 1, d)
                return a if a == b else None
            if c in '"\'':
                i = skip_q(i + 1, c)
                if i is None:
                    return None
                continue
            if c == '`':
                i = tpl(i + 1)
                if i is None:
                    return None
                continue
            d += (c in '([{') - (c in ')]}')
            i += 1
        return d
    return code(0, 0)
# 8.10.9 (yaadgaar #166.1): a heredoc or nowdoc opener: <<< then a label (bare, "..." heredoc, '...'
# nowdoc) and the line end; a PHP label is [A-Za-z_\x80-\xff][A-Za-z0-9_\x80-\xff]*
PHP_LBL = r'[A-Za-z_\x80-\U0010ffff][A-Za-z0-9_\x80-\U0010ffff]*'
PHP_LABEL = re.compile(r'<<<[ \t]*(?:(' + PHP_LBL + r')|"(' + PHP_LBL + r')"|\'(' + PHP_LBL + r')\')\r?\Z')
PHP_HALT = re.compile(r'__halt_compiler', re.I)
def php_counts(X):
    # 8.9.33 (delta review of PR #152): the net bracket change of each line of a PHP file, or None
    # for a line that cannot be counted; and the lexer state at each line start, (state, label).
    # '...', "..." and `...` strings (they may span lines), //, # and /* */ comments carry their
    # state to the next line; #[ is an attribute (code); a // or # comment ends at ?>.
    # Review of 25d2e5f: a "..." or `...` string holds {$...} and ${...} holes, which may hold a
    # nested string: the holes are tracked (php_str); a hole left open at the line end: that line
    # and every later one cannot be counted. Review of 2820add: ?> (in code, or ending a // or #
    # comment) returns to HTML, whose text counts no bracket, up to the next <?php or <?=; a file
    # starts in HTML. Another <? (a short open tag, read or not by the ini): that line and every
    # later one cannot be counted ('dead').
    # 8.10.9 (yaadgaar #166.1): a heredoc ('h') or nowdoc ('n') is read too: its opener line is code
    # up to <<<, its text lines count nothing (a heredoc hole that closes on its line nets 0), and
    # its closing line (the label after spaces or tabs, then no label character: PHP 7.3) is code
    # after the label. Dead (fail closed): an opener with no label or with text after it, a heredoc
    # hole that does not close on its line, __halt_compiler (the rest of the file is data)
    out, sts, st, label = [], [], 'html', None
    for t in X:
        sts.append((st, label))
        d, i, n, bad = 0, 0, len(t), st == 'dead'
        if st in ('h', 'n'):
            m = re.match(r'[ \t]*' + re.escape(label) + r'(?![A-Za-z0-9_\x80-\U0010ffff])', t)
            if m:
                st, label, i = 'code', None, m.end()
            elif st == 'h' and php_str(t, 0, '\n') is None:
                bad, st, label = True, 'dead', None
            else:
                out.append(0)
                continue
        while i < n and not bad:
            if st == 'html':
                k = t.find('<?', i)
                if k < 0:
                    break
                if re.match(r'<\?php(?:\s|$)', t[k:k + 6]):
                    st, i = 'code', k + 5
                elif t.startswith('<?=', k):
                    st, i = 'code', k + 3
                else:
                    bad, st = True, 'dead'
                continue
            if st == 'dead':
                bad = True
                break
            if st in ("'", '"', '`'):
                j = php_str(t, i, st)
                if j is None:
                    bad, st = True, 'dead'
                    break
                if j <= n:
                    st, i = 'code', j
                else:
                    i = n
                continue
            if st == 'm':
                k = t.find('*/', i)
                if k < 0:
                    break
                st, i = 'code', k + 2
                continue
            c = t[i]
            if t.startswith('?>', i):
                st, i = 'html', i + 2
                continue
            if t.startswith('<<<', i):
                m = PHP_LABEL.match(t, i)
                if not m:
                    bad, st = True, 'dead'
                    break
                st, label = ('n' if m.group(3) else 'h'), m.group(1) or m.group(2) or m.group(3)
                break
            if PHP_HALT.match(t, i):
                bad, st = True, 'dead'
                break
            if t.startswith('//', i) or (c == '#' and not t.startswith('#[', i)):
                k = t.find('?>', i)
                if k < 0:
                    break
                st, i = 'html', k + 2
                continue
            if t.startswith('/*', i):
                st, i = 'm', i + 2
                continue
            if c in '\'"`':
                st, i = c, i + 1
                continue
            d += (c in '([{') - (c in ')]}')
            i += 1
        out.append(None if bad else d)
    sts.append((st, label))
    return out, sts
def php_str(t, i, q):
    # 8.9.33 (review of 25d2e5f): the PHP string with delimiter q from t[i] on: the index after its
    # closing q; len(t) + 1 when it goes on past the line end; None when a hole ({$...} or ${...},
    # "..." and `...` only) does not close on the line. A hole is code: nested strings and braces
    n = len(t)
    while i < n:
        c = t[i]
        if c == '\\':
            i += 2
            continue
        if c == q:
            return i + 1
        if q != "'" and (t.startswith('{$', i) or t.startswith('${', i)):
            j, dep = i + (1 if t[i] == '{' else 2), 0
            while j < n:
                x = t[j]
                if x in '\'"`':
                    j = php_str(t, j + 1, x)
                    if j is None or j > n:
                        return None
                    continue
                if x == '{':
                    dep += 1
                elif x == '}':
                    if not dep:
                        break
                    dep -= 1
                j += 1
            if j >= n:
                return None
            i = j + 1
            continue
        i += 1
    return n + 1
# 8.10.9 (yaadgaar #166.1): a C# literal start: $ and @ prefixes, then a run of quotes
CS_LIT = re.compile(r'(\$*)(@?)(\$*)("+)')
# a preprocessor directive line (C# reads it before it lexes: a disabled region is not lexed)
CS_PP = re.compile(r'\s*#\s*(?:if|else|elif|endif|define|undef|region|endregion|pragma|nullable|line|warning|error)\b')
CS_CODE, CS_DEAD = ('code', '', 0), ('dead', '', 0)
def cs_counts(X):
    # 8.9.33 (delta review of PR #152): the net bracket change of each line of a C# file, or None for
    # a line that cannot be counted; and the lexer state at each line start. "..." and '...' are one
    # line ($"..." holes stepped over); /* */ comments carry their state to the next line.
    # 8.10.9 (yaadgaar #166.1): verbatim (@"...", "" a quote) and raw ("""...""", the closing run as
    # long as the opening one) strings are read too, interpolated or not: a state ('v', '"', k) or
    # ('r', quotes, k), k the hole brace count (verbatim: 1 for $@ or @$, {{ and }} text; raw: the
    # number of $, a shorter brace run is text). A hole is code (cs_hole). Only the code parts of a
    # line are counted. Dead from that line on (fail closed): a hole that does not close on its
    # line, a raw opener with text after it or a raw closer with text before it, a run of quotes
    # longer than the closer, two $ before @, a preprocessor line inside a literal or a comment (a
    # disabled region may hold its opener)
    out, sts, st = [], [], CS_CODE
    for t in X:
        sts.append(st)
        d, i, n, bad = 0, 0, len(t), st[0] == 'dead'
        if st[0] in ('v', 'r', 'm') and CS_PP.match(t):
            bad, st = True, CS_DEAD
        while i < n and not bad:
            s = st[0]
            if s in ('v', 'r'):
                j = cs_vtext(t, i, st[2]) if s == 'v' else cs_rtext(t, i, len(st[1]), st[2], True)
                if j is None:
                    bad, st = True, CS_DEAD
                    break
                if j <= n:
                    st, i = CS_CODE, j
                else:
                    i = n
                continue
            if s == 'm':
                k = t.find('*/', i)
                if k < 0:
                    break
                st, i = CS_CODE, k + 2
                continue
            c = t[i]
            if t.startswith('//', i) or (i == 0 and t.lstrip().startswith('#')):
                # (a preprocessor line: #region, #if, #define, #pragma, ... counts nothing)
                break
            if t.startswith('/*', i):
                st, i = ('m', '', 0), i + 2
                continue
            m = CS_LIT.match(t, i) if c in '$@"' else None
            if m and (m.group(2) or len(m.group(4)) >= 3):
                dl, q = len(m.group(1)) + len(m.group(3)), len(m.group(4))
                if m.group(2):
                    # a verbatim string: its text starts after the first quote
                    if dl > 1:
                        bad, st = True, CS_DEAD
                        break
                    st, i = ('v', '"', dl), m.start(4) + 1
                    continue
                j = cs_rtext(t, m.end(), q, dl, False)
                if j is None or (j > n and t[m.end():].strip()):
                    bad, st = True, CS_DEAD
                    break
                if j > n:
                    st, i = ('r', '"' * q, dl), n
                else:
                    i = j
                continue
            if t.startswith('$"', i):
                # review of 25d2e5f: an interpolated string: its holes are code (cs_istr)
                j = cs_istr(t, i + 2)
                if j is None:
                    # 8.10.1 (yaadgaar #178.5a): a hole or string that does not close on its line (a C# 11
                    # hole may span lines): this line and every later one cannot be counted
                    bad, st = True, CS_DEAD
                    break
                i = j
                continue
            if c == '$' and m:
                # two or more $ before one quote
                bad, st = True, CS_DEAD
                break
            if c in '"\'':
                j = i + 1
                while j < n and t[j] != c:
                    j += 2 if t[j] == '\\' else 1
                if j >= n:
                    bad = True
                    break
                i = j + 1
                continue
            d += (c in '([{') - (c in ')]}')
            i += 1
        out.append(None if bad else d)
    sts.append(st)
    return out, sts
def cs_vtext(t, i, k):
    # 8.10.9: the text of a C# verbatim string from t[i] on: the index after its closing ", len(t) + 1
    # when it goes on past the line end, None when a hole (k 1) does not close on the line
    n = len(t)
    while i < n:
        if t.startswith('""', i) or (k and (t.startswith('{{', i) or t.startswith('}}', i))):
            i += 2
            continue
        if t[i] == '"':
            return i + 1
        if k and t[i] == '{':
            i = cs_hole(t, i + 1, 1)
            if i is None:
                return None
            continue
        i += 1
    return n + 1
def cs_rtext(t, i, q, k, mid):
    # 8.10.9: the text of a C# raw string with q quotes from t[i] on: the index after its closing run,
    # len(t) + 1 when it goes on past the line end, None when it cannot be read: a run of more than q
    # quotes, a hole (k $: a run of k to 2k - 1 braces, the last k open it) that does not close on its
    # line, 2k or more braces, or (mid: a line of a multi-line raw string) a closer with text before it
    n = len(t)
    while i < n:
        c = t[i]
        if c == '"':
            j = i
            while j < n and t[j] == '"':
                j += 1
            if j - i > q:
                return None
            if j - i == q:
                return j if not mid or not t[:i].strip() else None
            i = j
            continue
        if k and c == '{':
            j = i
            while j < n and t[j] == '{':
                j += 1
            if j - i >= 2 * k:
                return None
            if j - i >= k:
                i = cs_hole(t, j, k)
                if i is None:
                    return None
                continue
            i = j
            continue
        i += 1
    return n + 1
def cs_hole(t, j, k):
    # a C# interpolation hole from t[j] (after its opening braces) on: the index after the k braces
    # that close it, or None (it does not close on the line, or it holds a verbatim or raw string). A
    # hole is code: nested "...", '...' and $"..." strings, braces
    n, dep = len(t), 0
    while j < n:
        x = t[j]
        if t.startswith('$"', j) and not t.startswith('$"""', j):
            j = cs_istr(t, j + 2)
            if j is None:
                return None
            continue
        if x == '@' or t.startswith('"""', j):
            return None
        if x in '"\'':
            m = j + 1
            while m < n and t[m] != x:
                m += 2 if t[m] == '\\' else 1
            if m >= n:
                return None
            j = m + 1
            continue
        if x == '{':
            dep += 1
        elif x == '}':
            if not dep:
                return j + k if t.startswith('}' * k, j) else None
            dep -= 1
        j += 1
    return None
def cs_istr(t, i):
    # 8.9.33 (review of 25d2e5f): a C# $"..." string from t[i] on: the index after its closing ",
    # or None (it does not close on the line, or a hole holds a verbatim or raw string). {{ and }}
    # are text; a { opens a hole of code (cs_hole)
    n = len(t)
    while i < n:
        c = t[i]
        if c == '\\':
            i += 2
            continue
        if c == '"':
            return i + 1
        if t.startswith('{{', i) or t.startswith('}}', i):
            i += 2
            continue
        if c == '{':
            i = cs_hole(t, i + 1, 1)
            if i is None:
                return None
            continue
        i += 1
    return None
def brace_line_bad(t, later, js):
    return brace_scan(t, later, js)[0]
def brace_more(t, js):
    # 8.10.1 (yaadgaar #162.2): a column-0 definition line whose statement ends on the line (its
    # brackets back to depth 0, or a ; at depth 0) with more code after it (`function zz() {}
    # function victim() {`, `const a = 1; function victim() {`): the later definition has no name
    # here. A /* or a quote or regex left open: True (fail closed)
    i, n, d = 0, len(t), 0
    while i < n:
        if t.startswith('//', i):
            return False
        if t.startswith(('/*', '*/'), i):
            return True
        c = t[i]
        if js and c == '/' and JS_RX_BEFORE.search(t, 0, i):
            i, cls = i + 1, False
            while i < n and (cls or t[i] != '/'):
                cls = (cls or t[i] == '[') and t[i] != ']'
                i += 2 if t[i] == '\\' else 1
            if i >= n:
                return True
            i += 1
            continue
        q = '"""' if t.startswith('"""', i) else c if c in '"\'`' else None
        if q:
            i += len(q)
            while i < n and not t.startswith(q, i):
                i += 2 if t[i] == '\\' else 1
            if i >= n:
                return True
            i += len(q)
            continue
        d += (c in '([{') - (c in ')]}')
        i += 1
        if d == 0 and c in ';}':
            if c == '}' and re.match(r'\s*[{)\],.?:<>|&]', t[i:]):
                # (a type or literal inside the header, Go `<-chan struct{} {`: the statement goes on)
                continue
            rest = t[i:]
            k = rest.find('//')
            rest = (rest if k < 0 else rest[:k]).strip()
            return bool(rest.strip(';,'))
    return False
# 8.10.1 (yaadgaar #168, #162.4, #178.2): the scripting languages with no lexer (Perl, shell, Ruby, Lua)
# get a small line scanner, fail closed. ks_line reads one line from the state st at its start and
# returns (state after it, net block depth change or None, z, cpos). States: 'c' code; ('q', ch) a
# quote that goes on past the line end; ('P', open, close, depth) a Ruby % literal that does; ('h',
# labels) heredoc bodies (each label with its loose flag: an indented terminator); 'pod' (Perl POD),
# 'rbdoc' (Ruby =begin), 'fmt' (a Perl format), ('L', n) a Lua long bracket of level n, 'end' (the
# data after __END__ or __DATA__); None: undecidable (every later line too). The depth counts Perl
# ( [ {; shell { and } words at a command start; Ruby brackets and block keywords (a modifier if,
# unless, while or until is no block); Lua brackets and function, do, if, repeat against end and
# until. A construct the scanner does not read is uncountable (None) or, when it may hide a line end,
# undecidable. z: the index after the first token at which the depth (from d0 at the line start)
# drops to 0; -1 if none. cpos: where a trailing comment starts (else the line length)
KS_KIND = {'.pl': 'pl', '.pm': 'pl', '.rb': 'rb', '.lua': 'lua'}
KS_NOTE = {'pl': re.compile(r'\s*#'), 'sh': re.compile(r'\s*#'), 'rb': re.compile(r'\s*#'), 'lua': re.compile(r'\s*--(?!\[=*\[)')}
KS_PAIR = {'(': ')', '[': ']', '{': '}', '<': '>'}
KS_ID = re.compile(r'[A-Za-z_][A-Za-z0-9_]*')
PL_QOP = re.compile(r'(?:qq|qw|qr|q|m|s|tr|y)(?![A-Za-z0-9_])')
PL_RX_KW = {'split', 'grep', 'map', 'join', 'if', 'unless', 'and', 'or', 'not', 'return', 'while', 'until', 'push', 'unshift', 'when', 'x', 'lt', 'gt', 'le', 'ge', 'eq', 'ne', 'cmp'}
RB_RX_KW = {'if', 'unless', 'when', 'and', 'or', 'not', 'return', 'puts', 'p', 'print', 'split', 'scan', 'gsub', 'sub', 'match', 'elsif', 'while', 'until', 'then', 'else', 'do', 'in'}
RB_START_KW = {'then', 'else', 'do', 'begin', 'and', 'or', 'not', 'elsif', 'ensure', 'rescue', 'when', 'in'}
RB_KW = {'def', 'class', 'module', 'case', 'begin', 'do', 'for', 'while', 'until', 'if', 'unless', 'end'}
LUA_OPEN = {'function', 'do', 'if', 'repeat'}
OPS = '=(,{[;!~&|?:+-*<>%^/.'
def ks_line(t, kind, st, d0=0):
    if t.endswith('\r'):
        t = t[:-1]
    n = len(t)
    if st is None:
        return None, None, -1, n
    if st == 'end':
        return 'end', 0, -1, n
    if st in ('pod', 'rbdoc', 'fmt'):
        e = {'pod': r'=cut\b', 'rbdoc': r'=end\b', 'fmt': r'\.\s*$'}[st]
        return ('c' if re.match(e, t) else st), 0, -1, n
    if st[0] == 'h':
        lab, loose = st[1][0]
        if (t.lstrip() if loose else t) == lab:
            return (('h', st[1][1:]) if len(st[1]) > 1 else 'c'), 0, -1, n
        return st, 0, -1, n
    S = {'d': d0, 'z': -1, 'unc': False, 'cp': n, 'hd': [], 'loop': False, 'pw': '', 'bs': False, 'fr': []}
    dead = (None, None, -1, n)
    def bump(v, at):
        S['d'] += v
        if v < 0 and S['d'] == 0 and S['z'] < 0:
            S['z'] = at
    def quote(i, q):
        # i after the opening q: the index after the closing q; n + 1 when the line ends inside;
        # None when the quote cannot be read
        while i < n:
            c = t[i]
            if c == '\\' and not (kind == 'sh' and q == "'"):
                i += 2
                continue
            if c == q:
                return i + 1
            if kind == 'sh' and q == '"':
                if t.startswith('$((', i):
                    k = t.find('))', i)
                    if k < 0:
                        return None
                    i = k + 2
                    continue
                if t.startswith('$(', i):
                    # a command substitution: the caller reads it inline as code (it may go on past the
                    # line end), then the rest of this string
                    return ('sub', i + 2)
                if t.startswith('${', i):
                    i = sub(i + 2, '}')
                    if i is None or i > n:
                        return None
                    continue
                if c == '`':
                    j = quote(i + 1, '`')
                    if j is None or j > n:
                        return None
                    i = j
                    continue
            if kind == 'rb' and q in '"`' and t.startswith('#{', i):
                i = sub(i + 2, '}')
                if i is None or i > n:
                    return None
                continue
            if kind == 'pl' and q != "'" and (t.startswith('@{', i) or t.startswith('${\\', i)):
                return None
            i += 1
        return n + 1
    def sub(i, close):
        # nested code (a shell $( ) or ${ }, a Ruby #{ }) from i up to its closer: the index after it, or None
        dep = 0
        while i < n:
            c = t[i]
            if c == '\\':
                i += 2
                continue
            if c in '"\'`':
                j = quote(i + 1, c)
                if j is None or isinstance(j, tuple) or j > n:
                    return None
                i = j
                continue
            if kind == 'sh' and t.startswith('$((', i):
                k = t.find('))', i)
                if k < 0:
                    return None
                i = k + 2
                continue
            if kind == 'sh' and (t.startswith('$(', i) or t.startswith('${', i)):
                i = sub(i + 2, ')' if t[i + 1] == '(' else '}')
                if i is None or isinstance(i, tuple):
                    return None
                continue
            if t.startswith('<<<', i):
                i += 3
                continue
            if (c == '#' and close == ')' and t[i - 1] in ' \t') or t.startswith('<<', i):
                return None
            if c in '({[':
                dep += 1
            elif c in ')}]':
                if dep == 0:
                    return i + 1 if c == close else None
                dep -= 1
            i += 1
        return None
    def delim(i, o, interp=False):
        # a delimited literal body from i (after the opener o): the index after its closer, n + 1 at the
        # line end (with the nesting depth left), or None
        cl = KS_PAIR.get(o, o)
        dep = 0
        while i < n:
            c = t[i]
            if c == '\\':
                i += 2
                continue
            if c == o and cl != o:
                dep += 1
            elif c == cl:
                if dep == 0:
                    return i + 1
                dep -= 1
            i += 1
        return n + 1
    def prev_sig(i):
        j = i - 1
        while j >= 0 and t[j] in ' \t':
            j -= 1
        if j < 0:
            return '', ''
        if t[j].isalnum() or t[j] == '_':
            k = j
            while k >= 0 and (t[k].isalnum() or t[k] == '_'):
                k -= 1
            return t[j], t[k + 1:j + 1]
        return t[j], ''
    i = 0
    if st != 'c' and st != 'k':
        if st[0] == 'S':
            S['fr'] = [list(x) for x in st[1]]
        elif st[0] == 'q':
            S['fr'] = [list(x) for x in st[2]] if len(st) > 2 else []
            j = quote(0, st[1])
            if j is None:
                return dead
            if isinstance(j, tuple):
                # (a $( in the string: read inline, a frame that returns to the string at its ))
                S['fr'].append([1, True])
                j = j[1]
            elif j > n:
                return st, 0, -1, n
            i = j
        elif st[0] == 'P':
            # a Ruby % literal: its closer, with nesting
            o, cl, dep = st[1], st[2], st[3]
            while i < n:
                c = t[i]
                if c == '\\':
                    i += 2
                    continue
                if c == o and cl != o:
                    dep += 1
                elif c == cl:
                    if dep == 0:
                        break
                    dep -= 1
                i += 1
            if i >= n:
                return ('P', o, cl, dep), 0, -1, n
            i += 1
        elif st[0] == 'L':
            k = t.find(']' + '=' * st[1] + ']')
            if k < 0:
                return st, 0, -1, n
            i = k + 2 + st[1]
    else:
        if kind in ('pl', 'rb') and re.match(r'__END__\s*$', t) or kind == 'pl' and re.match(r'__DATA__\s*$', t):
            return 'end', 0, -1, n
        if kind == 'pl' and re.match(r'=[A-Za-z]', t):
            # (a =cut line where a statement may start opens POD too; it ends after the next =cut line)
            return 'pod', 0, -1, n
        if kind == 'pl' and re.match(r'format\b[^=]*=\s*$', t):
            return 'fmt', 0, -1, n
        if kind == 'rb' and re.match(r'=begin\b', t):
            return 'rbdoc', 0, -1, n
    while i < n:
        c = t[i]
        if c in ' \t':
            i += 1
            continue
        # comments
        if kind == 'lua' and t.startswith('--', i):
            m = re.compile(r'--\[(=*)\[').match(t, i)
            if m:
                k = t.find(']' + m.group(1) + ']', m.end())
                if k < 0:
                    return (None if S['hd'] else ('L', len(m.group(1)))), (None if S['unc'] else S['d'] - d0), S['z'], n
                i = k + 2 + len(m.group(1))
                continue
            S['cp'] = i
            break
        if c == '#' and kind != 'lua':
            if kind == 'pl' and i > 0 and t[i - 1] == '$':
                i += 1
                continue
            if kind == 'sh' and i > 0 and t[i - 1] not in ' \t;&|()':
                i += 1
                continue
            S['cp'] = i
            break
        # strings
        if kind == 'lua' and c == '[':
            m = re.compile(r'\[(=*)\[').match(t, i)
            if m:
                k = t.find(']' + m.group(1) + ']', m.end())
                if k < 0:
                    return (None if S['hd'] else ('L', len(m.group(1)))), (None if S['unc'] else S['d'] - d0), S['z'], n
                i = k + 2 + len(m.group(1))
                S['pw'] = 'a'
                continue
        if c in '"\'' or (c == '`' and kind != 'lua'):
            if c == "'" and kind in ('pl', 'rb') and i > 0 and (t[i - 1].isalnum() or t[i - 1] == '_') and kind == 'pl':
                return dead
            if kind == 'rb' and c == "'" and i > 0 and t[i - 1] == '$':
                i += 1
                continue
            j = quote(i + 1, c)
            if j is None:
                return dead
            if isinstance(j, tuple):
                S['fr'].append([1, True])
                i = j[1]
                continue
            if j > n:
                if kind == 'lua' or S['hd']:
                    return dead
                fr = tuple(tuple(x) for x in S['fr'])
                return (('q', c, fr) if fr else ('q', c)), (None if S['unc'] else S['d'] - d0), S['z'], n
            i = j
            S['pw'] = '\x01' if kind == 'pl' else 'a'
            continue
        if c == '\\':
            if i == n - 1:
                S['bs'] = True
            i += 2
            S['pw'] = '\x01' if kind == 'pl' else 'a'
            continue
        if c == '$' and kind in ('pl', 'rb'):
            if i + 1 < n and t[i + 1] in '\'"`#;,()&\\[]$':
                i += 2
                S['pw'] = '\x01' if kind == 'pl' else 'a'
                continue
            i += 1
            continue
        if kind == 'sh':
            if t.startswith('$((', i) or (t.startswith('((', i) and not t[:i].strip()):
                k = t.find('))', i)
                if k < 0:
                    return dead
                i = k + 2
                continue
            if t.startswith('$(', i):
                # a command substitution is read inline (it may go on past the line end): a frame of
                # [its open parentheses, whether it sits inside a "..."]
                S['fr'].append([1, False])
                i += 2
                continue
            if S['fr'] and c in '()':
                f = S['fr'][-1]
                f[0] += 1 if c == '(' else -1
                i += 1
                if not f[0]:
                    S['fr'].pop()
                    if f[1]:
                        # the substitution closed inside a "...": the rest of that string
                        j = quote(i, '"')
                        if j is None:
                            return dead
                        if isinstance(j, tuple):
                            S['fr'].append([1, True])
                            i = j[1]
                            continue
                        if j > n:
                            if S['hd']:
                                return dead
                            fr = tuple(tuple(x) for x in S['fr'])
                            return (('q', '"', fr) if fr else ('q', '"')), (None if S['unc'] else S['d'] - d0), S['z'], n
                        i = j
                continue
            if t.startswith('${', i):
                j = sub(i + 2, '}')
                if j is None:
                    return dead
                i = j
                continue
            if t.startswith('<<<', i):
                i += 3
                continue
            if t.startswith('<<', i):
                m = re.compile(r'<<(-?)\s*(\\?)(["\']?)([A-Za-z_][A-Za-z0-9_]*)\3').match(t, i)
                if not m:
                    return dead
                S['hd'].append((m.group(4), m.group(1) == '-'))
                i = m.end()
                continue
            if c in '{}':
                b = t[:i].rstrip()
                cmd = ((not b and st != 'k') or b.endswith((';', '&', '|', '(', ')', '{', '}')) or re.search(r'(?:^|[\s;&|])(?:then|do|else|elif|!)$', b) is not None
                       or (c == '}' and re.search(r'(?:^|[\s;&|])(?:fi|done|esac)$', b) is not None)
                       or re.match(r'\s*function\s+[A-Za-z_][\w:.-]*(?:\s*\(\))?$', b) is not None)
                aft = i + 1 >= n or t[i + 1] in ' \t' or (c == '}' and t[i + 1] in ';&|)')
                if cmd and aft:
                    bump(1 if c == '{' else -1, i + 1)
                    i += 1
                    continue
                if c == '{':
                    # a brace expansion word ({a,b}, {1..3}, {}): its } in the same word
                    m = re.compile(r'\{[^\s{}]*\}').match(t, i)
                    if m:
                        i = m.end()
                        continue
                S['unc'] = True
                i += 1
                continue
            i += 1
            continue
        if kind == 'pl':
            if c == '<' and t.startswith('<<', i):
                m = re.compile(r'<<(~?)(?:\s*(["\'])([^"\'\n]*)\2|([A-Za-z_][A-Za-z0-9_]*))').match(t, i)
                if m:
                    S['hd'].append((m.group(3) if m.group(3) is not None else m.group(4), m.group(1) == '~'))
                    i = m.end()
                    continue
                i += 2
                continue
            if c.isalpha() or c == '_':
                m = KS_ID.match(t, i)
                w = m.group(0)
                pc = t[i - 1] if i > 0 else ' '
                q = PL_QOP.match(w)
                if q and q.end() == len(w) and pc not in '$@%&*-' and not t.startswith('->', i - 2) and not t.startswith('::', i - 2):
                    k = m.end()
                    while k < n and t[k] in ' \t':
                        k += 1
                    o = t[k] if k < n else ''
                    if o and not (o.isalnum() or o in '_,;)}' or t.startswith('=>', k) or (o == '=' and k > m.end()) or (o == '#' and k > m.end())):
                        parts = 2 if w in ('s', 'tr', 'y') else 1
                        j = delim(k + 1, o)
                        if j > n:
                            return dead
                        if parts == 2:
                            if o in KS_PAIR:
                                while j < n and t[j] in ' \t':
                                    j += 1
                                if j >= n:
                                    return dead
                                j = delim(j + 1, t[j])
                            else:
                                j = delim(j, o)
                            if j > n:
                                return dead
                        while j < n and t[j].isalpha():
                            j += 1
                        i = j
                        S['pw'] = '\x01'
                        continue
                i = m.end()
                # (a name after a sigil or ->, or a number, is an operand: \x01; an operator: '')
                S['pw'] = w
                if pc in '$@%&#' or (i - len(w) >= 2 and t[i - len(w) - 2:i - len(w)] == '->'):
                    S['pw'] = '\x01'
                continue
            if c == '/':
                if S['pw'] == '\x01':
                    i += 2 if t.startswith('//', i) else 1
                    S['pw'] = ''
                    continue
                if S['pw'] == '' or S['pw'] in PL_RX_KW:
                    j = delim(i + 1, '/')
                    if j > n:
                        return dead
                    while j < n and t[j].isalpha():
                        j += 1
                    i = j
                    S['pw'] = '\x01'
                    continue
                if i + 1 < n and t[i + 1] in ' =':
                    i += 1
                    S['pw'] = ''
                    continue
                return dead
            if c in '([{':
                bump(1, i + 1)
                S['pw'] = ''
                i += 1
                continue
            if c in ')]}':
                bump(-1, i + 1)
                S['pw'] = '\x01'
                i += 1
                continue
            S['pw'] = '\x01' if c.isdigit() else ''
            i += 1
            continue
        if kind == 'rb':
            if t.startswith('<<', i):
                m = re.compile(r'<<([~-]?)(["\'`]?)([A-Za-z_][A-Za-z0-9_]*)\2').match(t, i)
                if m and (m.group(1) or m.group(2) or re.match(r'[A-Z_][A-Z0-9_]*$', m.group(3)) or S['pw'] in ('', 'o')):
                    S['hd'].append((m.group(3), bool(m.group(1))))
                    i = m.end()
                    continue
                i += 2
                S['pw'] = 'o'
                continue
            if c == '?' and S['pw'] in ('', 'o') and i + 1 < n and t[i + 1] not in ' \t':
                k = i + (3 if t[i + 1] == '\\' else 2)
                if k >= n or not (t[k].isalnum() or t[k] == '_'):
                    i = k
                    S['pw'] = 'a'
                    continue
            if c == '%':
                m = re.compile(r'%([qQwWiIrsx]?)([^\w\s=])').match(t, i)
                lit = m and (m.group(1) or S['pw'] in ('', 'o'))
                if m and lit:
                    o = m.group(2)
                    j = delim(m.end(), o)
                    if j > n:
                        if S['hd']:
                            return dead
                        cl = KS_PAIR.get(o, o)
                        # the depth of the nesting left open: count again
                        dep = 0
                        for x in t[m.end():]:
                            dep += (x == o and cl != o) - (x == cl)
                        return ('P', o, cl, max(dep, 0)), (None if S['unc'] else S['d'] - d0), S['z'], n
                    i = j
                    S['pw'] = 'a'
                    continue
                i += 1
                S['pw'] = 'o'
                continue
            if c == '/':
                if S['pw'] in ('', 'o') or S['pw'] in RB_RX_KW:
                    j = delim(i + 1, '/')
                    if j > n:
                        return dead
                    while j < n and t[j].isalpha():
                        j += 1
                    i = j
                    S['pw'] = 'a'
                    continue
                if S['pw'] == 'a' and not (i > 0 and t[i - 1] == ' ' and i + 1 < n and t[i + 1] not in ' ='):
                    i += 1
                    S['pw'] = 'o'
                    continue
                return dead
        if kind in ('rb', 'lua'):
            if c.isalpha() or c == '_':
                m = KS_ID.match(t, i)
                w = m.group(0)
                k = m.end()
                pc = t[i - 1] if i > 0 else ' '
                nc = t[k] if k < n else ' '
                key = (kind == 'rb' and (pc == '.' and not t.startswith('..', i - 2) or (pc == ':' and not t.startswith('::', i - 2)) or (nc == ':' and not t.startswith('::', k)) or nc in '?!'
                                         or S['pw'] == 'def'))
                if kind == 'lua' and pc in '.:':
                    key = True
                if not key and kind == 'lua':
                    if w in LUA_OPEN:
                        bump(1, k)
                    elif w in ('end', 'until'):
                        bump(-1, k)
                elif not key and w in RB_KW:
                    if w == 'end':
                        bump(-1, k)
                    elif w == 'def':
                        # an endless def (def y = 1, def y(a) = 1) opens no block; a setter (def x=(v)) does
                        if not re.compile(r'\s+(?:self\.)?[^\s(=;]+(?:\s*\([^)]*\)\s*|\s+)=(?![=~>])').match(t, k):
                            bump(1, k)
                    elif w in ('class', 'module', 'case', 'begin'):
                        bump(1, k)
                    elif w == 'do':
                        if S['loop']:
                            S['loop'] = False
                        else:
                            bump(1, k)
                    else:
                        ps, pw = prev_sig(i)
                        if w == 'for' or ps == '' or ps in ';(=,[{|&!?:' or pw in RB_START_KW:
                            bump(1, k)
                            S['loop'] = w in ('while', 'until', 'for')
                        elif not (ps.isalnum() or ps in '_)]}"\'`'):
                            S['unc'] = True
                S['pw'] = w if w in ('def',) or w in RB_RX_KW or w in LUA_OPEN or w in RB_KW else 'a'
                i = k
                continue
            if c in '([{':
                bump(1, i + 1)
                S['pw'] = 'o'
                i += 1
                continue
            if c in ')]}':
                bump(-1, i + 1)
                S['pw'] = 'a'
                i += 1
                continue
            S['pw'] = 'a' if c.isdigit() else 'o'
            i += 1
            continue
        i += 1
    if S['fr']:
        if S['hd']:
            return dead
        return ('S', tuple(tuple(x) for x in S['fr'])), (None if S['unc'] else S['d'] - d0), S['z'], S['cp']
    if S['hd']:
        hst = ('h', tuple(S['hd']))
        return hst, (None if S['unc'] else S['d'] - d0), S['z'], S['cp']
    return ('k' if kind == 'sh' and S.get('bs') else 'c'), (None if S['unc'] else S['d'] - d0), S['z'], S['cp']
def ks_states(X, kind):
    # the state at the start of each line (and after the last) and each line's net depth change
    sts, cnt, st = [], [], 'c'
    for t in X:
        sts.append(st)
        st, d, _, _ = ks_line(t, kind, st)
        cnt.append(d)
    sts.append(st)
    return sts, cnt
# 8.9.30 (yaadgaar #164): the multi-line string kind of a file with no lexer, by extension (a JS
# shebang file: js). Go: ` raw strings. JS/TS: ` templates. Kotlin, Swift, Scala, Java: """ strings.
# C and C++: R"d(...)d" raw strings and \ line continuations in strings
ML_KIND = {'.go': 'go', '.kt': 'kt', '.kts': 'kt', '.swift': 'swift', '.scala': 'scala', '.java': 'java',
           '.c': 'c', '.h': 'c', '.cc': 'c', '.cpp': 'c', '.cxx': 'c', '.hpp': 'c'}
# review of PR #146: a brace-language file with multi-line literals and no scan (C# verbatim and raw
# strings, PHP heredocs and multi-line strings) failed closed. Max 2026-12-03: .tsx and .jsx get the
# JS scan plus JSX tag and text state (kinds 'tsx', 'jsx'). 8.10.9 (yaadgaar #166.1): C# and PHP are
# read by their per-line counters (cs_counts, php_counts: kinds 'cs', 'php'), on that precedent
ML_LEX = {'.cs': 'cs', '.php': 'php'}
# review of PR #175: the text after a literal's closer that the owner walk may step over (closer_tail_ok)
CLOSER_TAIL = re.compile(r'^\s*(?:[+.,)]\s*(?:[A-Za-z_][\w.]*\s*(?:\(\s*\))?|"[^"]*")?\s*)*;?\s*(?://.*|/\*.*?\*/\s*)?$')
CLOSER_TAIL_PHP = re.compile(r'^\s*(?:[+.,)]\s*(?:[A-Za-z_][\w.]*\s*(?:\(\s*\))?|"[^"]*"|\'[^\']*\')?\s*)*;?\s*(?://.*|/\*.*?\*/\s*|#(?!\[).*)?$')
JSK = ('js', 'jsx', 'tsx')
# delta review of PR #146: the word classes are allowlists. JS_EXPR_KW: reserved words (never a
# name) that an expression always follows: a / after one is a regex, a < JSX (void is a TS type, so
# it is not one; round-5 review). A value keyword (this,
# null, true, false, super) is an operand like a name. Every other reserved word, and every
# contextual keyword (it may be a name or a keyword: of, yield, await, async, let, as, ...),
# decides nothing: a / or < after it is read both ways
JS_EXPR_KW = {'return', 'typeof', 'case', 'delete', 'throw', 'new', 'else', 'do', 'instanceof', 'in', 'default'}
JS_OTHER_KW = {
    'break', 'catch', 'class', 'const', 'continue', 'debugger', 'enum', 'export', 'extends', 'finally', 'for',
    'function', 'if', 'import', 'switch', 'try', 'var', 'while', 'with', 'implements', 'interface', 'package',
    'private', 'protected', 'public', 'static', 'let', 'yield', 'await', 'of', 'async', 'get', 'set', 'type',
    'as', 'satisfies', 'keyof', 'infer', 'is', 'asserts', 'readonly', 'unique', 'declare', 'abstract',
    'namespace', 'module', 'global', 'from', 'accessor', 'override', 'out', 'using', 'void'}
# a .tsx < at an expression start, as TypeScript decides it: < [const] Name, then , or = (a generic
# arrow), extends not followed by =, > or / (a generic arrow), > ( (an element or, in a type, a
# generic function type: both), anything else an element
TSX_LT = re.compile(r'<\s*(?:const\s+(?=[A-Za-z_$]))?[A-Za-z_$][A-Za-z0-9_$]*')
ML_NEST = {'kt', 'swift', 'scala'}
JS_RX_KW = {'return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'yield', 'await', 'else', 'do', 'instanceof'}
ML_TOP = (('c', '', 0),)
ML_SWIFT_RAW = re.compile(r'#+["/]')
ML_C_RAW = re.compile(r'(?:u8|u|U|L)?R"([^()\\\s"]{0,16})\(')
JS_ID = re.compile(r'[A-Za-z0-9_$]')
ML_FORKS = 64
# a Java \u escape: its \ is preceded by an even number of backslashes
ML_JAVA_U = re.compile(r'((?<!\\)(?:\\\\)*)\\u+([0-9A-Fa-f]{4})')
def js_slash(t, i):
    # a JS / in code at t[i]: 'rx' a regex (after an operator, an opening bracket, a keyword or at
    # the line start), 'div' a division (after a name, a number, a property name or a ]); a ) that
    # closes an if, while, for or with head on the same line: 'rx'; another ): 'div'
    j = i - 1
    while j >= 0 and t[j] in ' \t':
        j -= 1
    if j < 0:
        return 'rx'
    if JS_ID.match(t[j]):
        k = j
        while k >= 0 and JS_ID.match(t[k]):
            k -= 1
        # review of PR #146: a name after . or ?. is a property (x.return / 2), never a keyword
        while k >= 0 and t[k] in ' \t':
            k -= 1
        if k >= 0 and t[k] == '.':
            return 'div'
        return 'rx' if t[k + 1:j + 1].strip() in JS_RX_KW else 'div'
    if t[j] == ')':
        d, k = 0, j
        while k >= 0 and j - k < 2000:
            d += (t[k] == ')') - (t[k] == '(')
            if d == 0:
                e = k - 1
                while e >= 0 and t[e] in ' \t':
                    e -= 1
                s = e
                while s >= 0 and JS_ID.match(t[s]):
                    s -= 1
                return 'rx' if t[s + 1:e + 1] in ('if', 'while', 'for', 'with') else 'div'
            k -= 1
        return 'div'
    return 'div' if t[j] == ']' else 'rx'
def js_name_div(t, i):
    # 8.9.33 (false-stop cut): a / right after a name on its line is a division only: a property name
    # (after . or ?.), a number, or a name that is no reserved or contextual word (JS_EXPR_KW and
    # JS_OTHER_KW decide nothing), or right after a ]. An expression ends there, and no regex can follow
    j = i - 1
    while j >= 0 and t[j] in ' \t':
        j -= 1
    if j < 0:
        return False
    if t[j] == ']':
        return True
    if not JS_ID.match(t[j]):
        return False
    k = j
    while k >= 0 and JS_ID.match(t[k]):
        k -= 1
    w = t[k + 1:j + 1]
    if k >= 0 and ord(t[k]) > 127:
        return False
    m = k
    while m >= 0 and t[m] in ' \t':
        m -= 1
    if m >= 0 and t[m] == '.' and not (m > 0 and t[m - 1] == '.'):
        return True
    return w[0].isdigit() or (w not in JS_EXPR_KW and w not in JS_OTHER_KW and w not in JS_RX_KW)
def js_paren_div(t, i):
    # a / right after a ) whose ( is on the same line with no quote, backtick or / between: a division
    # only when the ( is a call or a group by the grammar (delta review of PR #146, an allowlist):
    # after a name that is no keyword, a ) or ], or an operator or opening bracket. A keyword (if,
    # while, for, with heads), a line start, a comment, a } or anything else decides nothing
    j = i - 1
    while j >= 0 and t[j] in ' \t':
        j -= 1
    if j < 0 or t[j] != ')':
        return False
    d, k = 0, j
    while k >= 0:
        if t[k] in '"\'`/':
            return False
        d += (t[k] == ')') - (t[k] == '(')
        if d == 0:
            e = k - 1
            while e >= 0 and t[e] in ' \t':
                e -= 1
            if e < 0:
                # review of PR #146, B2: the head keyword may sit on the line before
                return False
            if JS_ID.match(t[e]):
                s = e
                while s >= 0 and JS_ID.match(t[s]):
                    s -= 1
                return js_word_class(t, s, e) == 'a'
            return t[e] in ')]' or js_op_end(t, e)
        k -= 1
    return False
def js_op_end(t, e):
    # t[e] ends an operator or an opening bracket: an expression always follows (delta review of PR
    # #146, an allowlist). A + or - that is half of ++ or --, a > other than =>, a ! (prefix or TS
    # non-null), a . and a / (a comment or a regex end) are not in it
    c = t[e]
    if c in '+-':
        return not (e > 0 and t[e - 1] == c) and not (e + 1 < len(t) and t[e + 1] == c)
    if c == '>':
        return e > 0 and t[e - 1] == '='
    return c in '=(,[{;:?&|^~%*<'
def js_word_class(t, k, j, dot=False):
    # t[k + 1:j + 1] is a word (delta review of PR #146: allowlists). 'a' an operand: a number, a
    # private name (#x), a property (after . or ?., not after the spread ...) or a name that is no
    # keyword (this, null, true, false and super included). '=' a JS_EXPR_KW word. '?' anything
    # else: a contextual keyword or another reserved word, and a keyword after a comment, after as,
    # satisfies or a : (it may be a type there: round-5 review), or at a line start after a line
    # that may end in one of these or in a . (dot: x.\nin is a property)
    w = t[k + 1:j + 1]
    if w[:1].isdigit() or (k >= 0 and t[k] == '#'):
        return 'a'
    e = k
    while e >= 0 and t[e] in ' \t':
        e -= 1
    if e >= 0 and t[e] == '.' and not (e >= 2 and t[e - 2:e + 1] == '...'):
        return 'a'
    if w not in JS_EXPR_KW and w not in JS_OTHER_KW:
        return 'a'
    if w in JS_OTHER_KW or (e < 0 and dot) or (e >= 0 and t[e] in '/:'):
        return '?'
    s = e
    while s >= 0 and JS_ID.match(t[s]):
        s -= 1
    return '?' if t[s + 1:e + 1] in ('as', 'satisfies') else '='
def js_certain_rx(t, i, dot=False):
    # position i is an expression start by the grammar, so a / there is a regex (delta review of PR
    # #146, an allowlist): after an operator or an opening bracket (js_op_end), after a JS_EXPR_KW
    # word (return /x/; not a property, not after a comment or a possible x.\n), or after a prefix !
    # that itself stands at such a position (x && !/x/). Anywhere else (a name, a number, a string,
    # a ), ] or }, a postfix ++ or --, a TS non-null !, a contextual keyword, a line start) decides
    # nothing
    j = i - 1
    while j >= 0 and t[j] in ' \t':
        j -= 1
    if j < 0:
        return False
    if JS_ID.match(t[j]):
        k = j
        while k >= 0 and JS_ID.match(t[k]):
            k -= 1
        return js_word_class(t, k, j, dot) == '='
    if t[j] == '!':
        return js_certain_rx(t, j, dot)
    return js_op_end(t, j)
def ml_line(t, st, kind, first=False, dot=False, nx=''):
    # 8.9.30 (yaadgaar #164): the multi-line string state after one line (t ends in \n), from the
    # state st before it: a tuple of frames, ML_TOP is code. ('c', closer, depth) is code (a ${ or
    # \( interpolation: closer } or ), its depth); ('m', depth) a block comment; ('s', q, interp)
    # a string with delimiter q. None: undecidable (fail closed): a one-line string or char left
    # open at the line end, a nested comment, a backtick (a nested template), a """, a / or a
    # comment inside an interpolation, a Swift raw string or regex, a run of 4 or more quotes, a
    # Java or Swift """ with text after it, a C++ raw string with a bad delimiter. A JS / is read
    # both as a regex and as a division (review of PR #146): when the two readings of the rest of
    # the line end in different states, or there are more than ML_FORKS such forks, undecidable
    # JSX (Max 2026-12-03): ('t', 'o' or 'c') an open or a closing tag, ('x',) JSX text, ('c', 'J',
    # depth) a {} hole in JSX (full code). pv: the last code token class before a < ('a' an operand,
    # ')' or '}', else an operator): after an operand a < compares, after an operator it opens JSX
    # (or a .tsx generic <T,> / <T = X> / <T extends X>), after ) or } (or <T>( in .tsx) both
    # readings of the rest of the line must agree, else undecidable. A } or > in JSX text, a < in a
    # tag other than type arguments right after its name, a JSX start inside a ${...}, or a generic
    # that does not close on its line: undecidable
    st, pv = st
    if first and t.startswith('#!'):
        return (tuple(st), pv)
    # review of PR #146, B2: a bare CR (a line end to JS, Java, Kotlin and Swift) anywhere, and U+2028
    # or U+2029 (line ends to JS) in a JS kind, are undecidable. Java reads \u escapes before it
    # lexes: they are decoded first, and one that decodes to a line end is undecidable
    if '\r' in t.replace('\r\n', '\n') or (kind in JSK and ('\u2028' in t or '\u2029' in t)):
        return None
    if kind == 'java' and '\\u' in t:
        t = ML_JAVA_U.sub(lambda m: m.group(1) + chr(int(m.group(2), 16)), t)
        if '\r' in t or '\n' in t[:-1]:
            return None
    return ml_scan(t, 0, list(st), kind, [0, dot, nx], pv)
def jsx_tag(t, i, st, kind, forks, pv):
    # the JSX reading of the < at t[i] in code: an element or a fragment opens (spaces may follow <)
    m = re.compile(r'<\s*').match(t, i)
    fr = t.startswith('>', m.end())
    st.append(('x',) if fr else ('t', 'o'))
    return ml_scan(t, m.end() + (1 if fr else 0), st, kind, forks, pv)
def ts_generic(t, i):
    # the index after the > that closes the type parameter list at t[i], or None (not on this line,
    # or a backtick, brace, => or an open quote inside; a quoted literal type is skipped)
    d, j = 0, i
    while j < len(t):
        c = t[j]
        if c in '"\'':
            k = t.find(c, j + 1)
            if k < 0:
                return None
            j = k + 1
            continue
        if c in '`{}\n' or t.startswith('=>', j):
            return None
        d += (c == '<') - (c == '>')
        if d == 0:
            return j + 1
        j += 1
    return None
def tsx_lt(t, i, kind, nx):
    # the < at t[i] stands at an expression start in .jsx or .tsx: ('jsx',) an element or fragment,
    # ('gen', k) a .tsx generic arrow whose type parameters end before t[k], ('fn', k) <T>( in .tsx
    # (an element, or a generic function type in a type), None undecidable (delta review of PR #146:
    # TypeScript's own lookahead, after the name: , or = a generic, extends then not =, > or /
    # a generic, else an element; the token after the name may be on the next line)
    m = re.compile(r'<\s*(?:>|[A-Za-z_$])').match(t, i)
    if not m:
        return None
    if kind == 'jsx' or t[m.end() - 1] == '>':
        return ('jsx',)
    m = TSX_LT.match(t, i)
    r, o = t[m.end():], 0
    if not r.strip():
        r = nx
    r = r.lstrip()
    if r.startswith(('//', '/*')) or not r:
        return None
    if r[0] == ',' or (r[0] == '=' and not r.startswith(('==', '=>'))) or re.match(r'extends\b', r):
        if re.match(r'extends\b', r):
            x = r[7:].lstrip()
            if not x or x.startswith(('//', '/*')):
                return None
            if x[0] in '=>/':
                return ('jsx',)
        k = ts_generic(t, i)
        return None if k is None else ('gen', k)
    if r[0] == '>' and r[1:].lstrip().startswith('('):
        k = ts_generic(t, i)
        return None if k is None else ('fn', k)
    return ('jsx',)
def ml_scan(t, i, st, kind, forks, pv=''):
    n = len(t)
    jx = kind in ('jsx', 'tsx')
    while i < n:
        f, c = st[-1], t[i]
        if f[0] == 'm':
            if t.startswith('*/', i):
                st.pop()
                i += 2
            elif t.startswith('/*', i) and kind in ML_NEST:
                return None
            else:
                i += 1
            continue
        if f[0] == 't':
            # a JSX tag: names, attribute strings (no escapes), {} holes, comments, type arguments
            # right after an open tag's name (<Select<T>), /> or >
            if t.startswith('//', i):
                i = t.find('\n', i)
            elif t.startswith('/*', i):
                st.append(('m', 1))
                i += 2
            elif c == '<' and f[1] == 'o' and JS_ID.match(t[i - 1]):
                i = ts_generic(t, i)
                if i is None:
                    return None
            elif c == '{':
                st.append(('c', 'J', 0))
                pv = '='
                i += 1
            elif c in '"\'':
                st.append(('s', c, 'jsxa'))
                i += 1
            elif t.startswith('/>', i) and f[1] == 'o':
                st.pop()
                pv = 'a'
                i += 2
            elif c == '>':
                st.pop()
                if f[1] == 'o':
                    st.append(('x',))
                elif st[-1] == ('x',):
                    st.pop()
                    pv = 'a'
                else:
                    return None
                i += 1
            elif c in '<`}/':
                return None
            else:
                i += 1
            continue
        if f[0] == 'x':
            # JSX text: quotes and backticks are text; { opens a hole, < a tag
            if c == '{':
                st.append(('c', 'J', 0))
                pv = '='
                i += 1
            elif c == '<':
                if t.startswith('</', i):
                    st.append(('t', 'c'))
                    i += 2
                elif t.startswith('<>', i):
                    st.append(('x',))
                    i += 2
                else:
                    st.append(('t', 'o'))
                    i += 1
            elif c in '}>':
                return None
            else:
                i += 1
            continue
        if f[0] == 's':
            q, ip = f[1], f[2]
            raw = q[0] == ')' or ip == 'jsxa'
            esc_ok = not raw and (q in ('"', "'") or (q == '`' and kind in JSK) or (q == '"""' and kind in ('java', 'swift')))
            if c == '\\' and esc_ok:
                if ip == 'scala' and t.startswith('"', i + 1):
                    return None
                if ip == 'swift' and t.startswith('(', i + 1):
                    st.append(('c', ')', 0))
                    i += 2
                    continue
                if t.startswith('#', i + 1) and kind == 'swift':
                    return None
                if t.startswith('\n', i + 1) and q in ('"', "'") and kind not in JSK + ('c',):
                    return None
                i += 2
                continue
            if ip in ('${', 'scala') and t.startswith('${', i):
                st.append(('c', '}', 0))
                i += 2
                continue
            if ip == 'scala' and t.startswith(('$$', '$"'), i):
                i += 2
                continue
            if q == '"""':
                if t.startswith('"""', i):
                    if t.startswith('""""', i):
                        return None
                    st.pop()
                    i += 3
                else:
                    i += 1
                continue
            if t.startswith(q, i):
                st.pop()
                pv = 'a' if jx else pv
                i += len(q)
                continue
            if c == '\n' and q != '`' and not raw:
                return None
            i += 1
            continue
        if f[1] and f[1] != 'J':
            # an interpolation: code counted to its closer. A one-line string or char in it is read as in
            # code; a backtick (a nested template), a """, a / (a comment or a regex) is undecidable.
            # 8.9.33 (false-stop cut): in a JS ${...} a backtick and a / are read as in code (a nested
            # template is a frame on the stack; a comment, a regex or a division as at the top level)
            jt = kind in JSK and f[1] == '}'
            if (c in '`/' and not jt) or t.startswith('"""', i) or (jx and c == '<' and re.match(r'<\s*(?:[A-Za-z_$>/]|$)', t[i:])):
                return None
            o = '{' if f[1] == '}' else '('
            if c == o:
                st[-1] = ('c', f[1], f[2] + 1)
            elif c == f[1]:
                st.pop()
                if f[2]:
                    st.append(('c', f[1], f[2] - 1))
            if c not in ('"\'#`/' if jt else '"\'#'):
                i += 1
                continue
        if t.startswith('//', i):
            k = t.find('\n', i)
            i = n if k < 0 else k
            continue
        if t.startswith('/*', i):
            st.append(('m', 1))
            i += 2
            continue
        if c == '/' and kind in JSK:
            # review of PR #146: both readings of the rest of the line, a regex to its closing / and a
            # division; a regex cannot span lines. In .tsx/.jsx a / after an operand (a name that is no
            # keyword, a number, a string, a ]) is a division only
            if (jx and pv == 'a') or js_paren_div(t, i) or js_name_div(t, i):
                i, pv = i + 1, '=' if jx else pv
                continue
            forks[0] += 1
            if forks[0] > ML_FORKS:
                return None
            j, cls = i + 1, False
            while j < n and t[j] != '\n' and (cls or t[j] != '/'):
                cls = (cls or t[j] == '[') and t[j] != ']'
                j += 2 if t[j] == '\\' else 1
            closed = j < n and t[j] == '/'
            if not closed and js_slash(t, i) == 'rx':
                return None
            if closed and js_certain_rx(t, i, forks[1]):
                # after an operator or an opening bracket a / has no left operand: only a regex parses
                i, pv = j + 1, 'a' if jx else pv
                continue
            rd = ml_scan(t, i + 1, list(st), kind, forks, '=' if jx else pv)
            if not closed:
                return rd
            rr = ml_scan(t, j + 1, list(st), kind, forks, 'a' if jx else pv)
            return rd if rd == rr else None
        if c == '#' and kind == 'swift' and ML_SWIFT_RAW.match(t, i):
            return None
        if c == '`':
            if kind not in ('go',) + JSK:
                # a backtick identifier: one line
                k = t.find('`', i + 1)
                if k < 0:
                    return None
                i = k + 1
                continue
            st.append(('s', '`', '${' if kind in JSK else None))
            i += 1
            continue
        if c == '"':
            if kind == 'c':
                k = i - 1
                while k >= 0 and JS_ID.match(t[k]) and t[k] != '$':
                    k -= 1
                if t[k + 1:i] in ('R', 'u8R', 'uR', 'UR', 'LR'):
                    m = ML_C_RAW.match(t, k + 1)
                    if not m:
                        return None
                    st.append(('s', ')' + m.group(1) + '"', None))
                    i = m.end()
                    continue
            ip = {'kt': '${', 'swift': 'swift'}.get(kind)
            if kind == 'scala' and i > 0 and (t[i - 1].isalnum() or t[i - 1] == '_'):
                ip = 'scala'
            if kind in ('kt', 'swift', 'scala', 'java') and t.startswith('"""', i):
                if kind in ('java', 'swift') and t[i + 3:].strip(' \t\r\n'):
                    return None
                st.append(('s', '"""', ip))
                i += 3
                continue
            st.append(('s', '"', ip))
            i += 1
            continue
        if c == "'":
            if kind == 'swift':
                return None
            st.append(('s', "'", None))
            i += 1
            continue
        if jx:
            if c == '<':
                # delta review of PR #146 (allowlists): after an operand a < is a comparison, a shift
                # or type arguments; after an operator, an opening bracket or a JS_EXPR_KW word it
                # stands at an expression start (tsx_lt); after anything else (a ) or }, ++, --, !,
                # a >, a contextual keyword) both readings of the rest of the line must agree
                if pv == 'a':
                    m = re.compile(r'<<=|<<|<=|<').match(t, i)
                    i, pv = m.end(), '='
                    continue
                x = tsx_lt(t, i, kind, forks[2])
                if pv in ('=', ''):
                    if x is None:
                        return None
                    if x[0] == 'gen':
                        i, pv = x[1], '='
                        continue
                    if x[0] == 'jsx':
                        # review of PR #146, N1: a decided JSX start opens its frame here (no recursion)
                        m = re.compile(r'<\s*').match(t, i)
                        st.append(('x',) if t.startswith('>', m.end()) else ('t', 'o'))
                        i = m.end() + (1 if t.startswith('>', m.end()) else 0)
                        continue
                    # <T>( in .tsx: an element, or a generic function type in a type
                    forks[0] += 1
                    if forks[0] > ML_FORKS:
                        return None
                    rp = ml_scan(t, x[1], list(st), kind, forks, '=')
                    rj = jsx_tag(t, i, list(st), kind, forks, pv)
                    return rp if rp == rj else None
                # an operand or an expression start: the comparison reading and the expression
                # start reading
                if x is None or x[0] == 'fn':
                    return None
                forks[0] += 1
                if forks[0] > ML_FORKS:
                    return None
                m = re.compile(r'<<=|<<|<=|<').match(t, i)
                rp = ml_scan(t, m.end(), list(st), kind, forks, '=')
                rj = ml_scan(t, x[1], list(st), kind, forks, '=') if x[0] == 'gen' else jsx_tag(t, i, list(st), kind, forks, pv)
                return rp if rp == rj else None
            if JS_ID.match(c):
                k = i
                while k < n and JS_ID.match(t[k]):
                    k += 1
                pv = js_word_class(t, i - 1, k - 1, forks[1])
                i = k
                continue
            if f[1] == 'J' and c in '{}':
                if c == '{':
                    st[-1] = ('c', 'J', f[2] + 1)
                elif f[2]:
                    st[-1] = ('c', 'J', f[2] - 1)
                else:
                    st.pop()
                pv = c if c == '}' else '='
                i += 1
                continue
            if t.startswith('=>', i):
                i, pv = i + 2, '='
                continue
            if c not in ' \t\r\n':
                # delta review of PR #146: ] ends an operand; ) and } are kept (read both ways); an
                # operator or opening bracket (js_op_end) is an expression start; anything else (a
                # > other than =>, a ., @, #, \, a !, or a + or - of ++ or --) decides nothing
                pv = 'a' if c == ']' else c if c in ')}' else '=' if js_op_end(t, i) else '?'
        i += 1
    return (tuple(st), pv)
ML_DOT_SKIP = re.compile(r'\s*(?://|/\*|\*|$)')
ML_DOT_CUT = re.compile(r'\s*//.*$')
def lex_states(text_lines, kind):
    # 8.10.9 (yaadgaar #166.1): the C# or PHP lexer state at each line start (cs_counts, php_counts)
    # as ml_states gives it: ML_TOP in code, None from the first undecidable line on (dead), else the
    # state (in a literal or a comment; PHP: or in HTML)
    sts = (cs_counts if kind == 'cs' else php_counts)(text_lines)[1]
    out = []
    for x in sts:
        if x[0] == 'dead' or (out and out[-1] is None):
            out.append(None)
        else:
            out.append(ML_TOP if x[0] == 'code' else (kind,) + tuple(x))
    return out
def ml_states(text_lines, kind):
    # the multi-line string state at the start of each line; None from the first undecidable line on.
    # dot: the last line before that is not blank or a comment line may end in a . (a trailing //
    # comment cut off) or in */ (review of PR #146, B2: x.\nin is a property), or in :, as or
    # satisfies (a type may follow: round-5 review)
    if kind in ('cs', 'php'):
        return lex_states(text_lines, kind)
    out, s, dot = [], (ML_TOP, ''), False
    for j, t in enumerate(text_lines):
        out.append(s and s[0])
        if s is not None:
            s = ml_line(t + '\n', s, kind, j == 0, dot, text_lines[j + 1] if j + 1 < len(text_lines) else '')
        if not ML_DOT_SKIP.match(t):
            x = ML_DOT_CUT.sub('', t).rstrip()
            dot = x.endswith(('.', '*/', ':')) or re.search(r'(?:^|[^A-Za-z0-9_$])(?:as|satisfies)$', x) is not None
    out.append(s and s[0])
    return out
# 8.9.31 (yaadgaar #136): a Python scan, fail closed. State at a line start: (frames, cont); frames
# ('b', c) an open bracket, ('s', q, f) a string (q ' " ''' or """; f: an f- or t-string), ('F',) an
# f-string field (code, strings nest in it as in Python 3.12), ('S',) its format spec; cont: the
# line before ended in a \ in code. PY_TOP is plain code. None (undecidable): a single-quoted string
# open at a line end with no \, a line end inside an f-string field or spec, a lone } in an
# f-string, a \ in a format spec, a \ in code before the line end, a stray closer, a bare CR
PY_TOP = ((), False)
PY_FPFX = {'f', 't', 'fr', 'rf', 'tr', 'rt'}
PY_PAIR = {')': '(', ']': '[', '}': '{'}
def py_line(t, st):
    fr, i, last, esc, cont = list(st[0]), 0, '', False, False
    if t.endswith('\r'):
        t = t[:-1]
    if '\r' in t:
        return None, ''
    n = len(t)
    while i < n:
        f, c = fr[-1] if fr else ('',), t[i]
        if f[0] == 's':
            q, fs = f[1:]
            if c == '\\':
                # an escape (raw strings too: r"\"" is one string); in an f-string \{ is a \ and a field
                if i + 1 >= n:
                    esc = True
                    break
                i += 1 if fs and t[i + 1] in '{}' else 2
            elif fs and c in '{}':
                if t.startswith(c * 2, i):
                    i += 2
                elif c == '}':
                    return None, ''
                else:
                    fr.append(('F',))
                    i += 1
            elif t.startswith(q, i):
                fr.pop()
                i, last = i + len(q), c
            else:
                i += 1
            continue
        if f[0] == 'S':
            if c == '{':
                fr.append(('F',))
            elif c == '}':
                fr.pop()
            elif c == '\\':
                return None, ''
            i += 1
            continue
        if c == '#':
            # a comment (one inside an f-string field leaves the field open at the line end: None)
            break
        if c == '\\':
            if i + 1 < n:
                return None, ''
            cont = True
            break
        if c in '\'"':
            k = i
            while k > 0 and (t[k - 1].isalnum() or t[k - 1] == '_'):
                k -= 1
            q = c * 3 if t.startswith(c * 3, i) else c
            fr.append(('s', q, t[k:i].lower() in PY_FPFX))
            i += len(q)
            continue
        if c in '([{':
            fr.append(('b', c))
        elif c in ')]}':
            if fr and fr[-1] == ('b', PY_PAIR[c]):
                fr.pop()
            elif c == '}' and f == ('F',):
                fr.pop()
            else:
                return None, ''
        elif c == ':' and f == ('F',):
            fr[-1] = ('S',)
        if c not in ' \t\x0c':
            last = c
        i += 1
    if fr and fr[-1][0] == 's' and len(fr[-1][1]) == 1 and not esc:
        return None, ''
    if ('F',) in fr or ('S',) in fr:
        return None, ''
    return (tuple(fr), cont), last
def py_states(text_lines):
    # the scan state at the start of each line (and after the last), and each line's last code char
    out, lastc, s = [], [], PY_TOP
    for t in text_lines:
        out.append(s)
        x = ''
        if s is not None:
            s, x = py_line(t, s)
        lastc.append(x)
    out.append(s)
    return out, lastc
def py_shape(s):
    # a scan state with each bracket reduced to its depth
    return (tuple(('b',) if f[0] == 'b' else f for f in s[0]), s[1])
# 8.9.32 (yaadgaar #170.2): the names a Python module binds at module scope, each with the 0-based
# lines of its binding statements: imports (the statement's first line; `import a.b` binds a),
# assignment, for, with, except and match targets, walrus targets and `global` names (from any
# function). Def and class names are not listed: by_name already holds every def line. Function,
# class and lambda bodies are not module scope. '*': a star import. None: the text does not parse
# (or is too deep for the parser). An import binding is listed again as 'import:<name>'
def py_binds(text):
    out = {}
    add = lambda n, ln: out.setdefault(n, set()).add(ln - 1)
    match = tuple(getattr(ast, x) for x in ('MatchAs', 'MatchStar', 'MatchMapping') if hasattr(ast, x))
    def visit(n):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            sub = n.decorator_list + (n.bases + [k.value for k in n.keywords] if isinstance(n, ast.ClassDef) else
                                      n.args.defaults + [x for x in n.args.kw_defaults if x is not None])
            for x in sub:
                visit(x)
            return
        if isinstance(n, ast.Lambda):
            for x in n.args.defaults + [x for x in n.args.kw_defaults if x is not None]:
                visit(x)
            return
        if isinstance(n, (ast.Import, ast.ImportFrom)):
            for x in n.names:
                y = '*' if x.name == '*' else x.asname or x.name.split('.')[0]
                add(y, n.lineno)
                add('import:' + y, n.lineno)
            return
        if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
            add(n.id, n.lineno)
        elif isinstance(n, ast.ExceptHandler) and n.name:
            add(n.name, n.lineno)
        elif match and isinstance(n, match):
            for x in (getattr(n, 'name', None), getattr(n, 'rest', None)):
                if x:
                    add(x, n.lineno)
        for x in ast.iter_child_nodes(n):
            visit(x)
    try:
        tree = ast.parse(text[1:] if text.startswith('\ufeff') else text)
        visit(tree)
        for n in ast.walk(tree):
            if isinstance(n, ast.Global):
                for x in n.names:
                    add(x, n.lineno)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return None
    return out
PY_CONT_KW = re.compile(r'(?:else|elif|except|finally)\b')
# 8.10.9 (yaadgaar #172.1): the public names of the Python builtins module (3.14; fixed here, so the
# output does not depend on the runner's Python)
PY_BUILTINS = frozenset((
    'ArithmeticError AssertionError AttributeError BaseException BaseExceptionGroup BlockingIOError BrokenPipeError '
    'BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError ConnectionRefusedError '
    'ConnectionResetError DeprecationWarning EOFError Ellipsis EncodingWarning EnvironmentError Exception ExceptionGroup '
    'FileExistsError FileNotFoundError FloatingPointError FutureWarning GeneratorExit IOError ImportError ImportWarning '
    'IndentationError IndexError InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError '
    'ModuleNotFoundError NameError NotADirectoryError NotImplemented NotImplementedError OSError OverflowError '
    'PendingDeprecationWarning PermissionError ProcessLookupError PythonFinalizationError RecursionError ReferenceError '
    'ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration StopIteration SyntaxError SyntaxWarning SystemError '
    'SystemExit TabError TimeoutError TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError '
    'UnicodeTranslateError UnicodeWarning UserWarning ValueError Warning ZeroDivisionError abs aiter all anext any ascii '
    'bin bool breakpoint bytearray bytes callable chr classmethod compile complex copyright credits delattr dict dir '
    'divmod enumerate eval exec exit filter float format frozenset getattr globals hasattr hash help hex id input int '
    'isinstance issubclass iter len license list locals map max memoryview min next object oct open ord pow print '
    'property quit range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip').split())
# 8.9.33: the first line of a Python def or class header
PY_HEADER = re.compile(r'\s*(?:async\s+)?(?:def|class)\s+[A-Za-z_][A-Za-z0-9_]*\s*[(:\[]')
# 8.9.36: the keywords of the Python block headers other than def and class
PY_BLOCK_KW = {'if', 'elif', 'else', 'for', 'while', 'try', 'except', 'finally', 'with', 'match', 'case', 'async'}
HUNK = re.compile(rb'^@@ -([0-9]+)(?:,([0-9]+))? \+([0-9]+)(?:,[0-9]+)? @@')
# 8.9.33 (the planned-file fuzz): @( opens a decorator too (PEP 614: any expression)
DECO = re.compile(r'^\s*(?:@[A-Za-z_(]|#\[)')
# 8.9.34 (yaadgaar #175): the brace languages whose decorators or annotations sit on their own lines
# above a member (JS/TS are lang 'js')
DECO_EXT = {'.java', '.kt', '.kts', '.scala', '.swift', '.rs', '.php', '.cs'}
ANNOT_NAME = re.compile(r'[A-Za-z_$][\w$.:]*')
# 8.9.34 (review of PR #153): a C# attribute section starts its line: `[Name`, `[return: Name`
# (an indexer or array line, `x[0] = 1;` or `int[] a;`, starts with a name). A collection
# expression row that is exactly `[name]` reads as an attribute too; that is safe: the stack compare
# only adds records (base and NEW read the row the same way), it never drops one
CS_ATTR = re.compile(r'\s*\[\s*[A-Za-z_]')
CS_DIRECTIVE = re.compile(r'#\s*(?:region|endregion|if|else|elif|endif|pragma|nullable|define|undef|line|warning|error)\b')
def annot_only(s, cs=False):
    # 8.9.34 (yaadgaar #175): s (the lines of one statement, joined) holds only annotations: @name,
    # @name(...) or #[...] (C#, cs: only attribute sections, [A], [A(...)], [A, B], [return: A]),
    # their brackets balanced (quoted text, // and /* */ comments stepped over), and nothing else
    i, n, seen = 0, len(s), False
    def note(i):
        # the index after a // or /* */ comment at s[i], else i (an open /*: n)
        if s.startswith('//', i):
            e = s.find('\n', i)
            return n if e < 0 else e
        if s.startswith('/*', i):
            e = s.find('*/', i + 2)
            return n if e < 0 else e + 2
        return i
    while True:
        while i < n and (s[i].isspace() or note(i) != i):
            i = i + 1 if s[i].isspace() else note(i)
        if i == n:
            return seen
        if cs:
            if not CS_ATTR.match(s, i):
                return False
        elif s.startswith('#[', i):
            i += 1
        elif s[i] == '@':
            m = ANNOT_NAME.match(s, i + 1)
            if not m:
                return False
            i = m.end()
            if i >= n or s[i] != '(':
                seen = True
                continue
        else:
            return False
        depth, q = 0, None
        while i < n:
            ch = s[i]
            if q:
                if ch == '\\':
                    i += 1
                elif ch == q:
                    q = None
            elif ch in '"\'`':
                q = ch
            elif note(i) != i:
                i = note(i)
                continue
            elif ch in '([{':
                depth += 1
            elif ch in ')]}':
                depth -= 1
                if depth <= 0:
                    i += 1
                    break
            i += 1
        else:
            return False
        if depth:
            return False
        seen = True
MAKE_TARGET = re.compile(r'^([A-Za-z_][A-Za-z0-9_.-]*)\s*::?(?!=)')
MAKE_VAR = re.compile(r'^(?:override\s+|export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*[:?+!]?=')
def mk_defname(line):
    m = MAKE_TARGET.match(line) or MAKE_VAR.match(line)
    return m.group(1) if m else None
def lang_of(path, blob):
    base_name = path.rsplit('/', 1)[-1]
    if base_name in ('Makefile', 'makefile', 'GNUmakefile') or base_name.endswith('.mk'):
        return 'mk'
    ext = os.path.splitext(base_name)[1].lower()
    if ext:
        return LANG.get(ext)
    first = blob.split(b'\n', 1)[0]
    if first.startswith(b'#!'):
        if b'python' in first:
            return 'py'
        if b'node' in first:
            return 'js'
        if re.search(rb'\b(ba|z|da|k)?sh\b', first):
            return 'sh'
    return None
def esc(p):
    # a path name is printed with every non-printable character escaped
    return ''.join(c if c.isprintable() else '\\u%04x' % ord(c) for c in p)
CONTAINER = re.compile(r'^\s*(?:(?:export|default|pub(?:\([^)]*\))?|public|private|protected|internal|abstract|final|sealed|open|data|static|partial)\s+)*(?:class|struct|impl|interface|trait|object|enum|module)\b')
# a line that only closes a block (brace languages; a lone ) or ] too)
CLOSE_ONLY = re.compile(r'^\s*[)}\]]+[;,]?\s*$')
# a line that only opens a block (Allman style: the brace under its signature)
OPEN_ONLY = re.compile(r'^\s*\{\s*$')
# 8.10.1 (review of PR #159): a shell function header alone on its line (name() or function name [()]):
# the only line a shell Allman { belongs to
SH_ALLMAN = re.compile(r'\s*(?:function\s+[A-Za-z_][\w:.-]*(?:\s*\(\s*\))?|[A-Za-z_][\w:.-]*\s*\(\s*\))\s*$')
# the closing line of a multi-line signature: ")", ") -> T:", "):", ") {", "): T {", ") T {"
SIG_CLOSE = re.compile(r'^\s*\)\s*(?:->\s*[^:{]+)?(?::\s*[^{]*)?(?:[A-Za-z_][\w.\[\]*<>, ]*)?\s*[:{]?\s*$')
def parens(line):
    return line.count('(') - line.count(')')
def opener_of(lines, k):
    # the line that opens the parenthesis lines[k] closes, or None
    depth = 0
    for q in range(k, -1, -1):
        depth += parens(lines[q])
        if depth >= 0 and q < k:
            return q
    return None
def span(lines, i):
    # 1-based last line of the definition at lines[i]: a multi-line signature,
    # then every deeper-indented line after it
    d, k = indent(lines[i]), i
    depth = parens(lines[i])
    while depth > 0 and k + 1 < len(lines):
        k += 1
        depth += parens(lines[k])
    end = k
    for q in range(k + 1, len(lines)):
        if not lines[q].strip():
            continue
        if indent(lines[q]) <= d:
            break
        end = q
    return end + 1
defs, excluded, unclassified, unattributed = {}, set(), set(), set()
# 8.9.33 (yaadgaar #174, ADR-1575): unattributed holds only changed lines proven to be module-level
# code (no enclosing definition, the scan decided); unproven holds every line the program cannot
# attribute safely (each fail-closed escape). The callers gate stops on any unproven line, whether or
# not the plan names its file
unproven = set()
GEN_DIST = 'plugins/max/workflows/build-engine.js'
# 8.9.40 (yaadgaar #113, ADR-1627): every dist of the one source, {path: (name, meta tag)}, as the DISTS
# table of scripts/build-workflow.mjs (8.10.0: the engine and its child build-run); each is skipped only when all are fresh
GEN_DISTS = {GEN_DIST: ('engine', None), 'plugins/max/workflows/build-run.js': ('run', 'RUN')}
GEN_SRC = 'plugins/max/src/build-engine.js'
GEN_MARK = re.compile(r'// [A-Z0-9_]+_(BEGIN|END)\Z')
GEN_REGION = re.compile(r'// (ONLY|META)_([A-Z0-9]+)_(BEGIN|END)\Z')
# (review of #158: re.A, so re.I folds no non-ASCII letter (U+017F, U+0131, U+212A) into ASCII, as JS /i without u)
GEN_REGION_LIKE = re.compile(r'[ \t]*//[ \t]*(ONLY|META)_[A-Za-z0-9_]*_(BEGIN|END)(?![A-Za-z0-9_])', re.I | re.A)
generated = set()
# 8.6.0 (ADR-1403): port of collapse (scripts/build-workflow.mjs), char for char (8.9.4, yaadgaar #114: trailing-dot numbers, ++ and --, property names, statement heads)
GEN_RX_AFTER = {'return', 'typeof', 'instanceof', 'in', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'}
GEN_HEADS = {'if', 'while', 'with', 'for'}
GEN_DECLS = {'const', 'let', 'var'}
GEN_JOINS = {'++', '--', '//', '/*', '*/', '->', '<!'}
GEN_WORD = re.compile('[A-Za-z0-9_$\\\\#\x80-\U0010ffff]+')
GEN_SPACE = re.compile('[ \t]+')
def gen_isword(c):
    return c != '' and (c >= '\x80' or (c.isascii() and (c.isalnum() or c in '_$\\#')))
def gen_collapse(t):
    # each space or tab run outside string, template, regex and comment text dropped, or cut to one
    # space where the chars on both sides could join; ValueError on a literal that does not close
    out, tpl, n, parens = [], [], len(t), []
    i, last, word, prev = 0, '', '', ''
    def tpl_text():
        nonlocal i, last
        s = i
        while True:
            if i >= n:
                raise ValueError('template')
            c = t[i]
            if c == '\\':
                i += 2
            elif c == '`':
                i += 1
                out.append(t[s:i])
                last = 'v'
                return
            elif c == '$' and t[i + 1:i + 2] == '{':
                i += 2
                out.append(t[s:i])
                tpl.append(0)
                last = 'p'
                return
            else:
                i += 1
    while i < n:
        c = t[i]
        if c == ' ' or c == '\t':
            j = GEN_SPACE.match(t, i).end()
            a = out[-1][-1] if out else ''
            b = t[j] if j < n else ''
            if a not in ('', '\n') and b not in ('', '\n') and ((gen_isword(a) and gen_isword(b)) or a + b in GEN_JOINS or ('0' <= a <= '9' and b == '.')
                                                              or (a == '?' and b == '.') or (last == 'r' and a == '/' and gen_isword(b))
                                                              or (last == 'w' and a == '.' and gen_isword(b))):
                out.append(' ')
            i = j
        elif c == '\n':
            out.append(c)
            i += 1
        elif c == '"' or c == "'":
            j = i + 1
            while j >= n or t[j] != c:
                if j >= n or t[j] == '\n':
                    raise ValueError('string')
                j += 2 if t[j] == '\\' else 1
            j += 1
            out.append(t[i:j])
            i, last = j, 'v'
        elif c == '`':
            out.append(c)
            i += 1
            tpl_text()
        elif c == '/' and t[i + 1:i + 2] == '/':
            j = t.find('\n', i)
            j = n if j < 0 else j
            out.append(t[i:j])
            i = j
        elif c == '/' and t[i + 1:i + 2] == '*':
            j = t.find('*/', i + 2)
            if j < 0:
                raise ValueError('comment')
            out.append(t[i:j + 2])
            i = j + 2
        elif c == '/' and ((word in GEN_RX_AFTER or word == 'of') if last == 'w' else last not in ('v', 'r')):
            j, cls = i + 1, False
            while j < n and t[j] != '\n' and (cls or t[j] != '/'):
                if t[j] == '\\':
                    j += 1
                elif t[j] == '[':
                    cls = True
                elif t[j] == ']':
                    cls = False
                j += 1
            if t[j:j + 1] != '/':
                raise ValueError('regex')
            m = GEN_WORD.match(t, j + 1)
            j = m.end() if m else j + 1
            out.append(t[i:j])
            i, last = j, 'r'
        elif gen_isword(c):
            j = GEN_WORD.match(t, i).end()
            if '0' <= c <= '9' and t[j:j + 1] == '.':
                m = GEN_WORD.match(t, j + 1)
                j = m.end() if m else j + 1
            w = t[i:j]
            kw = w == 'of' and parens[-1:] == ['f'] and (last == 'v' or (last == 'w' and word not in GEN_RX_AFTER and word not in GEN_DECLS))
            if kw:
                parens[-1] = 'F'
            plain = last == 'd' or (w == 'of' and not kw)
            prev = word if last == 'w' else ''
            word = '' if plain else w
            out.append(w)
            i, last = j, 'w'
        elif c in '+-' and t[i + 1:i + 2] == c:
            out.append(c + c)
            i, last = i + 2, 'v'
        else:
            i += 1
            if c == '}' and tpl and tpl[-1] == 0:
                tpl.pop()
                out.append(c)
                tpl_text()
                continue
            if c == '{' and tpl:
                tpl[-1] += 1
            if c == '}' and tpl:
                tpl[-1] -= 1
            out.append(c)
            head = (parens.pop() if parens else '') if c == ')' else ''
            if c == '(':
                parens.append('' if last != 'w' else 'f' if word == 'for' or (word == 'await' and prev == 'for') else 'c' if word in GEN_HEADS else '')
            if c == '.' and last != 'd' and (len(out) < 2 or out[-2] != '.'):
                last = 'd'
            elif c == ')':
                last = 'p' if head else 'v'
            else:
                last = 'v' if c in ']}' else 'p'
    if tpl:
        raise ValueError('template')
    return ''.join(out)
def gen_view(t, name, dists):
    # 8.9.40 (#113): port of viewFor (scripts/build-workflow.mjs) on text; None where viewFor throws. The lines of an
    # ONLY_<TAG> region go only to the dist TAG, the marker lines to none; META_<TAG> comment blocks are cut, and a dist
    # with a meta tag gets that block, uncommented, as its meta block
    tags = {n.upper() for n, _ in dists}
    meta_tag = dict(dists).get(name, 0)
    if meta_tag == 0:
        return None
    own, out, metas, region = name.upper(), [], {}, None
    for line in t.split('\n'):
        m = GEN_REGION.match(line)
        if not m:
            if GEN_REGION_LIKE.match(line):
                return None
            if region is None:
                out.append(line)
            elif region[0] == 'META':
                if line != '//' and not line.startswith('// '):
                    return None
                metas[region[1]].append(line[3:])
            elif region[1] == own:
                out.append(line)
            continue
        kind, tag, edge = m.groups()
        if tag not in tags:
            return None
        if edge == 'BEGIN':
            if region is not None or (kind == 'META' and tag in metas):
                return None
            region = (kind, tag)
            if kind == 'META':
                metas[tag] = []
        else:
            if region != (kind, tag):
                return None
            region = None
    if region is not None:
        return None
    view = '\n'.join(out)
    if not meta_tag:
        return view
    if meta_tag not in metas:
        return None
    meta = '\n'.join(metas[meta_tag]) + '\n'
    head, tail = 'export const meta = {\n', '\n};\n'
    i = view.find(tail)
    if not meta.startswith(head) or meta.find(tail) != len(meta) - len(tail) or not view.startswith(head) or i < 0:
        return None
    return meta + view[i + len(tail):]
def gen_build(src, name='engine', dists=None):
    # port of buildWorkflow (scripts/build-workflow.mjs): keep the meta block, cut each body line's indent, drop blank and
    # comment-only lines, then collapse the whitespace of each run of lines outside the BEGIN..END marker tables (8.6.0);
    # 8.9.40 (#113): of the view of dist `name` (dists: [(name, meta tag)], default GEN_DISTS)
    view = gen_view(src.decode('utf-8', 'surrogateescape'), name, list(GEN_DISTS.values()) if dists is None else dists)
    if view is None:
        return None
    src = view.encode('utf-8', 'surrogateescape')
    head, tail = b'export const meta = {\n', b'\n};\n'
    i = src.find(tail)
    if not src.startswith(head) or i < 0:
        return None
    i += len(tail)
    kept = []
    for t in src[i:].decode('utf-8', 'surrogateescape').split('\n'):
        t = t.lstrip(' \t')
        if t and (not t.startswith('//') or GEN_MARK.match(t)):
            kept.append(t)
    out, run_, table = [], [], False
    try:
        for t in kept:
            if not table and GEN_MARK.match(t) and t.endswith('_BEGIN'):
                if run_:
                    out.append(gen_collapse('\n'.join(run_)))
                run_, table = [], True
            (out if table else run_).append(t)
            if table and GEN_MARK.match(t) and t.endswith('_END'):
                table = False
        if run_:
            out.append(gen_collapse('\n'.join(run_)))
    except ValueError:
        # a literal that does not close: no build, so the dist is scanned
        return None
    return src[:i] + '\n'.join(out).encode('utf-8', 'surrogateescape') + b'\n'
def gen_blob(rev, p):
    r = subprocess.run(G + ['cat-file', 'blob', rev + ':' + p], capture_output=True)
    return r.stdout if r.returncode == 0 else None
def gen_fresh(rev):
    # every dist at rev is the build of the src at rev (8.9.40, #113: each dist of GEN_DISTS)
    s = gen_blob(rev, GEN_SRC)
    if s is None:
        return False
    for p, (name, _) in GEN_DISTS.items():
        d = gen_blob(rev, p)
        if d is None or gen_build(s, name) != d:
            return False
    return True
def gen_segments(view):
    # 8.10.0 (yaadgaar #113, security review of the split): the top-level statements of a dist view, as the dist
    # keeps them: ({name: (text, first dist line, last dist line)}, [(text, first dist line)] of the statements that
    # declare nothing). The meta block is the definition `meta`. A statement starts at a column-0 code line that
    # does not close a bracket (the source keeps every top-level statement at column 0 and its other lines
    # indented or closing); None when the view has no meta block
    head, tail = 'export const meta = {\n', '\n};\n'
    i = view.find(tail)
    if not view.startswith(head) or i < 0:
        return None
    meta = view[:i + len(tail)]
    n = meta.count('\n')
    named, anon, segs = {'meta': (meta, 1, n)}, [], []
    for line in view[i + len(tail):].split('\n'):
        t = line.lstrip(' \t')
        if not t or (t.startswith('//') and not GEN_MARK.match(t)):
            continue
        n += 1
        if t.startswith('//'):
            continue
        if line == t and t[0] not in ')]}' or not segs:
            segs.append([def_names('js', line), n, n, []])
        segs[-1][2] = n
        segs[-1][3].append(t)
    for names, first, last, body in segs:
        text = '\n'.join(body)
        if names:
            for x in names:
                prev = named.get(x)
                named[x] = (prev[0] + '\n' + text, prev[1], last) if prev else (text, first, last)
        else:
            anon.append((text, first))
    return named, anon
def gitlink(rev, p):
    return run('ls-tree', '-z', rev, '--', p).startswith(b'160000 ')
entries = []
gen_skipped = []
# 7.4.0 (X1): the repo's diff.ignoreSubmodules cannot hide a gitlink bump
st = run('diff', '--ignore-submodules=none', '--name-status', '-z', '-M', base, tree, '--').split(b'\0')
i = 0
while i < len(st) and st[i]:
    status = st[i].decode()
    if status[:1] in ('R', 'C'):
        entries.append((status[:1], st[i + 1].decode('utf-8', 'replace'), st[i + 2].decode('utf-8', 'replace')))
        i += 3
    else:
        entries.append((status[:1], st[i + 1].decode('utf-8', 'replace'), None))
        i += 2
for status, path, newpath in entries:
    # a rename is diffed old blob -> new blob at the base path; a copy, like an add, is new code
    if status not in ('M', 'T', 'D', 'R'):
        continue
    # a rename onto an excluded path (a test, the plan doc): the old file is gone
    if status == 'R' and newpath in excl and path not in excl:
        status, newpath = 'D', None
    if path in excl or (newpath is not None and newpath in excl):
        excluded.add(esc(path))
        continue
    # fresh at BOTH ends (review S1): then every changed dist line comes from a changed src line,
    # which is scanned; a stale base dist could hide dist-only definitions, so it is scanned
    if path in GEN_DISTS and status in ('M', 'T') and gen_fresh(base) and gen_fresh(tree):
        generated.add(esc(path))
        # 8.10.0 (#113, security review): a marker edit moves code between dists with no src definition
        # changed, so the dist's own definitions are compared after the scan (gen_skipped)
        gen_skipped.append(path)
        continue
    # a gitlink (a submodule commit) at either end has no blob to scan
    if gitlink(base, path) or gitlink(tree, newpath or path):
        unclassified.add(esc(path))
        continue
    blob = run('cat-file', 'blob', base + ':' + path)
    lang = lang_of(path, blob)
    if lang is None or b'\0' in blob:
        unclassified.add(esc(path))
        continue
    CS_NOW[0] = os.path.splitext(path)[1].lower() == '.cs'
    KT_NOW[0] = os.path.splitext(path)[1].lower() in ('.kt', '.kts')
    RS_NOW[0] = os.path.splitext(path)[1].lower() == '.rs'
    dn = mk_defname if lang == 'mk' else (lambda x, _l=lang: defname(_l, x))
    braces = lang in ('js', 'kw', 'c')
    lines = blob.decode('utf-8', 'replace').split('\n')
    by_name = {}
    for n, t in enumerate(lines):
        for d in def_names(lang, t):
            by_name.setdefault(d, []).append(n)
    deco = (lambda x: False) if lang in ('mk', 'sh') else (lambda x: bool(DECO.match(x)))
    def next_base_def(k):
        # the definition a decorator above lines[k] belongs to, or None
        for q in range(max(k, 0), len(lines)):
            t = lines[q]
            if not t.strip() or deco(t):
                continue
            if py_mid('b', q):
                # 8.9.32 (yaadgaar #170.1): a line inside a Python string or bracket is no definition;
                # it is a line of the decorator's own statement (review of PR #150, row 641)
                continue
            d = dn(t)
            return (d, q) if d else None
        return None
    def record(name, n):
        # 8.9.26: a Rust trait impl line records both its names (the trait and the self type)
        if lang == 'c' and name in TYPE_KW:
            # 8.10.8 (yaadgaar #184.7): a keyword type is no name (C_FUNC on `operator int(`): the
            # callers gate cannot grep the callers of a conversion, so the line is unproven (ADR-1575)
            unprove(n + 1)
            return
        ns = def_names(lang, lines[n]) if lang == 'kw' else []
        for x in (ns if name in ns else [name]):
            defs[(x, esc(path) + ':' + str(n + 1))] = span(lines, n)
    ext = os.path.splitext(path)[1].lower()
    mkind = 'cs' if ext == '.cs' else 'js' if lang == 'js' else 'swift' if ext == '.swift' else 'kt' if ext in ('.kt', '.kts') else None
    def host_of(k):
        # 8.10.8 (yaadgaar #184): base line k is in a class-like body: the nearest code line above it at
        # a smaller indent (a lone { steps to its header: the nearest line above it at no greater indent;
        # a line that starts with ) to the line that opens it) is a class header of the file's kind
        ind, q = indent(lines[k]), k - 1
        skip = lambda t: not t.strip() or BRACE_NOTE.match(t) or re.match(r'\s*#\s*(?:if|else|elif|endif|region|endregion|pragma|nullable)\b', t)
        while q >= 0 and (skip(lines[q]) or indent(lines[q]) >= ind):
            q -= 1
        if q < 0:
            return False
        if OPEN_ONLY.match(lines[q]):
            i2, q = indent(lines[q]), q - 1
            while q >= 0 and (skip(lines[q]) or indent(lines[q]) > i2):
                q -= 1
            if q < 0:
                return False
        if lines[q].lstrip().startswith(')'):
            q = opener_of(lines, q)
            if q is None:
                return False
        return bool(HOST[mkind].match(lines[q]))
    def member_of(k):
        # 8.10.8 (yaadgaar #184): the name of the member that base line k declares, of a kind defname
        # does not read (see HOST), or None
        if mkind is None or k < 0 or k >= len(lines):
            return None
        t = lines[k]
        if mkind == 'cs':
            m = CS_ATTRS.match(t)
            if m:
                rest = m.group(1) + t[m.end():]
                d = defname('c', rest)
                if d and d not in TYPE_KW:
                    return d
                t = rest
            first = t.split()[0] if t.strip() else ''
            if first in KW or re.search(r'\boperator\b', t):
                return None
            m = CS_TYPE.match(t)
            if m:
                return m.group(1)
            for rx in (CS_GENERIC, CS_ARROW, CS_TUPLE):
                m = rx.match(t)
                if m and m.group(1) not in KW and m.group(1) not in CS_NOT and m.group(1) not in TYPE_KW and (CS_ACCESS.match(t) or host_of(k)):
                    return m.group(1)
            return None
        if mkind == 'js':
            m = JS_PROP_FN.match(t)
            if m and m.group(2) not in KW and m.group(2) not in ('get', 'set', 'static', 'async') and (re.search(r'\b(?:public|private|protected|readonly|static|override|declare|abstract|accessor)\b', m.group(1)) or host_of(k)):
                return m.group(2)
            return None
        if mkind == 'swift':
            m = SW_VAR.match(t)
            if m and (m.group(1).strip() or host_of(k)):
                return m.group(2)
            return None
        m = KT_DEF.match(t)
        if m:
            # 8.10.17 (yaadgaar #191.8): a class-like head with a modifier KEYWORD_DEF does not list
            return m.group(1) if m.group(1) not in KW else None
        m = KT_PROP.match(t)
        if not m:
            return None
        if re.match(r'(?:\s*:[^=]*?)?\s(?:get|set)\s*\(', m.group(2)):
            # the accessor on the property's line, before any initializer
            return m.group(1)
        q = k + 1
        while q < len(lines) and not lines[q].strip():
            q += 1
        if q < len(lines) and indent(lines[q]) > indent(t) and KT_ACCESSOR.match(lines[q]):
            return m.group(1)
        return None
    def sig_name(q, closer):
        # a multi-line signature opened at lines[q]: its definition name
        d = dn(lines[q])
        if d:
            return d
        if braces and closer.rstrip().endswith('{'):
            m = re.match(r'^\s*(?:(?:static|async|get|set|public|private|protected|readonly|override|func)\s+)*\*?([A-Za-z_$][A-Za-z0-9_$]*)\s*\($', lines[q].rstrip())
            if m and m.group(1) not in KW:
                return m.group(1)
        return None
    def ends_stmt(k):
        # 8.10.8 (yaadgaar #188): the nearest non-blank line above base line k ends a statement (ENDS_STMT,
        # or a close-only line), so a lone { at k is a block of its own, not that line's Allman body
        q = k - 1
        while q >= 0 and not lines[q].strip():
            q -= 1
        if q < 0:
            return True
        cut = lambda t: t[:t.find('//')].rstrip() if t.find('//') >= 0 and not re.search(r'["\'`]', t[:t.find('//')]) else t.rstrip()
        t = cut(lines[q])
        if CLOSE_ONLY.match(t):
            # review of PR #167: only a closer with a ; or a } alone ends a statement; a ) (the close
            # of a multi-line signature) or a }, (an element) leads to the line that owns the {
            return t.strip() == '}' or ';' in t
        if not ENDS_STMT.search(t):
            return False
        if ext in ('.c', '.h'):
            # a K&R C parameter declaration list (`int f(a)` / `int a;` / `{`): the ; lines above the {
            # end in a header that ends in ), which owns the block
            while q >= 0 and (not lines[q].strip() or ENDS_STMT.search(cut(lines[q]))):
                q -= 1
            if q >= 0 and cut(lines[q]).endswith(')') and dn(lines[q]):
                return False
        return True
    def lead_names(m):
        # 8.10.22 (yaadgaar #205): (the definition names of the code after the lead, whether the line is
        # unproven: no name, and the first closer is `;` or a comment follows a closer)
        # 8.10.30 (yaadgaar #217): also the header after leading annotations or attributes (strip_ann),
        # and, on a line with a second `{` or code after a top-level `;` (lead_tail), the header after
        # each `{` and each such `;`. The names add to the 8.10.24 reading (none is dropped). When the
        # first closer is `}` or `;`, or a comment follows a closer, such a line whose code there is no
        # readable header is unproven too
        e = os.path.splitext(path)[1].lower()
        ns = def_names(lang, m[0] + m[2])
        up = not ns and (m[1] == ';' or m[3])
        add = lambda xs: ns.extend(x for x in xs if x not in ns)
        s = strip_ann(m[2], e)
        if s:
            add(def_names(lang, m[0] + s))
        segs, more = lead_tail(m[2], e)
        if more:
            for g in segs:
                # review of PR #187 (F1, F2): a segment names a keyword-led header only (seg_names, not
                # JS_METHOD or another call shape). A control-keyword segment, or a call or expression
                # statement, keeps the 8.10.24 reading; a header shape that is not read is unproven
                g = g.strip()
                if not code_left(g, e):
                    continue
                s = strip_ann(g, e)
                h = s or g
                if SEG_CTL.match(h):
                    continue
                xs = seg_names(lang, m[0] + h)
                add(xs)
                if not xs and (s or SEG_HDR.match(h)) and (m[1] in ('}', ';') or m[3]):
                    up = True
        return (ns, bool(up))
    def lead_read(k):
        # 8.10.22 (yaadgaar #205): base line k of a brace language (Ruby, Perl and Lua too) whose code
        # starts with closers (`;`, `}`, `)`, `]`) or comments that close on the line, and goes on
        # (lead_split): (the definition names of that code, whether the line is unproven), else None.
        # The `;` ends the statement above (a field initializer with no `;`, ASI-style code), the `}`
        # closes the block above, so the header after them was never read. A line that starts inside a
        # literal a scanner proves is text: None
        e = os.path.splitext(path)[1].lower()
        if not braces:
            return None
        t = lines[k]
        if not ks and in_block_cmt(k):
            # a line that starts inside a block comment closed on it (`*/ void f() {`): the text after
            # the first `*/` (Rust: with no nested `/*` before it)
            j = block_end(t, 0, 1, e == '.rs')
            if j < 0:
                return None
            m = lead_split(t[:len(t) - len(t.lstrip())] + t[j:], e, True)
            return m and lead_names(m)
        m = lead_split(t, e)
        if not m:
            return None
        if ks:
            if ks_at('b', k) not in ('c', None):
                return None
        elif e == '.rs':
            if rs_state('b', k)[1] not in (None, 'err'):
                return None
        elif ml_kind_b is not None:
            x = ml_side('b')
            q = x[min(k, len(x) - 1)]
            if q is not None and q != ML_TOP:
                return None
        return lead_names(m)
    def in_block_cmt(k):
        # 8.10.22 (yaadgaar #205): base line k starts inside a block comment at nesting depth 1, by a
        # scan that proves it (Rust: rs_lex; C#, PHP: their lexers; the ml_states kinds)
        if os.path.splitext(path)[1].lower() == '.rs':
            return rs_state('b', k)[1] == ('c', 1)
        if ml_kind_b is None:
            return False
        x = ml_side('b')
        q = x[min(k, len(x) - 1)]
        return q == ML_TOP + (('m', 1),) or bool(q and q != ML_TOP and q[0] in ('cs', 'php') and q[1] == 'm')
    def enclosing(L, ind, mid=False, kss=False, sh40=False, s188=False, lit=False):
        # (name, index) of the innermost definition above lines[L] with a smaller indent, or None.
        # mid (8.9.33): a Python line that starts inside a bracket or string, or after a \, is stepped over.
        # kss (8.10.1): a line that starts inside a literal (a heredoc, POD, a long bracket or a string of
        # Perl, shell, Ruby or Lua; a multi-line string, template or comment of a scanned brace
        # language), or where that scan is undecidable, is stepped over. s188 (8.10.8): the 8.10.7 Allman
        # step (any line above a lone {), which only asks whether 8.10.7 found an owner here. lit
        # (8.10.18, ADR-1755): a line that starts inside a string literal a scanner proves (str_mid) is
        # stepped over
        k = L
        while k >= 0:
            t = lines[k]
            if not t.strip() or indent(t) >= ind or (mid and py_mid('b', k) and not SIG_CLOSE.match(t)) or (kss and lit_mid(k)) or (lit and str_mid(k)):
                k -= 1
                continue
            d = dn(t)
            if d and RS_NOW[0] and RS_MOD.match(t):
                # 8.10.19: the walk steps over a `mod` header as 8.10.10 did: by indent it would own a line
                # of an inner item (a `}` at its fn's indent, a body under a where-split impl header) that
                # the lexer gives to that item (brace_top: rs_owner, which names a `mod` block too)
                d = None
            if d and py_mid('b', k):
                # 8.9.32 (yaadgaar #170.1): a Python def-shaped line inside a string or a bracket is no
                # definition (an undecidable scan keeps the 8.9.31 reading: the hunk-end check fails it)
                k -= 1
                continue
            if d:
                return (d, k)
            x = member_of(k) if braces and not s188 else None
            if x and member_hits(x) <= MEMBER_HIT_BUDGET:
                # 8.10.8 (yaadgaar #184): a member kind defname does not read is named too; the walk goes
                # on to the owner 8.10.7 found
                record(x, k)
            h = lead_read(k) if not s188 else None
            if h:
                # 8.10.22 (yaadgaar #205): a header after leading closers is named too; the walk goes on to
                # the owner 8.10.19 found (no name is dropped). After a first `;`, or a comment after a
                # closer, code that is no readable header is unproven (the plain walk only)
                for x in h[0]:
                    record(x, k)
                if h[1] and not (kss or lit or sh40):
                    unprove(k + 1)
            if SIG_CLOSE.match(t) and parens(t) < 0:
                q = opener_of(lines, k)
                if q is not None and lang == 'py' and lines[q].lstrip().startswith('@'):
                    # 8.9.32 (re-review of PR #150): the ) that closes a multi-line Python decorator
                    # closes no signature: the owner is the definition that decorator belongs to; a
                    # decorator no shallower than the line is stepped over, as before
                    if indent(lines[q]) < ind:
                        return py_deco_def(q)
                    k = q - 1
                    continue
                if q is not None:
                    d = sig_name(q, t)
                    if d and py_mid('b', q):
                        # 8.9.32: its opener inside a Python string or bracket is no definition line
                        d = None
                    if d and indent(lines[q]) < ind:
                        return (d, q)
                    x = None if d or not braces or s188 or indent(lines[q]) >= ind else member_of(q)
                    if x and member_hits(x) <= MEMBER_HIT_BUDGET:
                        record(x, q)
                    k = q - 1
                    continue
            if OPEN_ONLY.match(t) and (braces and (s188 or not ends_stmt(k)) or lang == 'sh' and not sh40 and k > 0 and SH_ALLMAN.match(lines[k - 1])):
                # an Allman brace: its signature is the line above (shell, 8.10.1: only a function
                # header there; a top-level { } group owns no line above it; sh40: the 8.10.0 walk). 8.10.8
                # (yaadgaar #188): the brace languages, only when the line above ends no statement (ends_stmt)
                k -= 1
                continue
            if indent(t) == 0:
                return None
            ind = indent(t)
            k -= 1
        return None
    def str_mid(k):
        # 8.10.18 (ADR-1755): base line k starts inside a string literal that a scanner with a tokenizer
        # oracle proves: a Python string (py_str), a C# verbatim or raw string, a PHP '...', "...",
        # `...`, heredoc or nowdoc. Not a comment, PHP HTML text, or an undecidable scan
        if lang == 'py':
            return py_str('b', k)
        if ml_kind_b not in ('cs', 'php'):
            return False
        x = ml_side('b')
        s = x[min(k, len(x) - 1)]
        if s is None or s == ML_TOP or s[1] not in ('v', 'r', "'", '"', '`', 'h', 'n'):
            return False
        # review of PR #175: a line on which the literal closes is stepped over only when the text after
        # the closer is an expression tail (closer_tail_ok): `""" + Q(); public void Evil()` stays a
        # line of its own
        t = lines[k]
        if s[1] in ('h', 'n'):
            m = re.match(r'[ \t]*' + re.escape(s[2]) + r'(?![A-Za-z0-9_\x80-\U0010ffff])', t)
            j = m.end() if m else len(t) + 1
        elif s[1] == 'v':
            j = cs_vtext(t, 0, s[3])
        elif s[1] == 'r':
            j = cs_rtext(t, 0, len(s[2]), s[3], True)
        else:
            j = php_str(t, 0, s[1])
        if j is None:
            return False
        if j > len(t):
            return True
        return closer_tail_ok(t[j:], s[0] == 'php')
    def closer_tail_ok(r, php):
        # review of PR #175 (and its security reviews): the text after a literal's closer must be an
        # expression tail on an allowlist (CLOSER_TAIL: operators + . , ) each with at most a plain name,
        # a call with no arguments or a "..." string, then at most one ;, then at most a // comment or a
        # /* */ that closes on the line; PHP: also a '...' string, or a # comment that is no #[
        # attribute). Anything else, and any ], =>, {, }, #[, backslash (no proof where a string ends),
        # PHP ?> (a // or # comment ends there) or two names in a row, fails closed: the line is not
        # stepped over
        if any(x in r for x in (']', '=>', '{', '}', '#[', '\\')) or (php and '?>' in r) or re.search(r'[A-Za-z_][A-Za-z0-9_]*\s+[A-Za-z_]', re.sub(r'"[^"]*"' + (r"|'[^']*'" if php else '') + r'|//.*|/\*.*?\*/|#.*', '', r)):
            return False
        return bool((CLOSER_TAIL_PHP if php else CLOSER_TAIL).match(r))
    def owner_walk(L, ind):
        # 8.10.18 (ADR-1755, yaadgaar #166, #172.2): the owner walk (enclosing) and the one that steps
        # over string-literal lines (str_mid). C#, PHP: when the plain walk finds no owner (it stopped at
        # a column-0 line of a verbatim, raw or heredoc string), the stepping walk's owner is the
        # answer. Python, and C# and PHP when both find one: the plain answer stays (no 8.10.9 name is
        # dropped) and the stepping walk's owner is named too (a string line at a smaller indent made
        # the plain walk name an outer definition)
        e = enclosing(L, ind)
        if lang != 'py' and ml_kind_b not in ('cs', 'php'):
            return e
        e2 = enclosing(L, ind, lit=True)
        if e2 and e2 != e:
            if e is None and lang != 'py':
                return e2
            record(*e2)
        return e
    def py_lit(sb):
        # 8.10.18 (ADR-1755, yaadgaar #172.2): a Python statement that starts at base line sb has no owner by
        # indent (a column-0 line of an earlier string ended the plain walk): the owner the walk finds
        # when it steps over string-interior lines, or None. Asked only where no owner means module-level
        # (every 8.10.9 fallback has run), so no 8.10.9 name is lost
        return enclosing(sb - 1, indent(lines[sb]), lit=True) if lang == 'py' and sb else None
    def unprove(at_line):
        unproven.add(esc(path) + ':' + str(at_line))
    def lit_start(side, j):
        # 8.9.33 (yaadgaar #174): line j (0-based) of the base ('b') or NEW ('n') file: j when it starts
        # in plain code, else the line that opened the string or comment (Python: also the bracket or
        # line continuation) it starts in; None when the scan is undecidable there. No scan (the
        # languages with no multi-line string kind): j
        if lang == 'py':
            return None if py_state(side, j) is None else py_start(side, j)
        if os.path.splitext(path)[1].lower() == '.rs':
            if rs_state(side, j)[1] == 'err':
                return None
            while j > 0 and rs_state(side, j)[1] is not None:
                j -= 1
            return j
        k = ml_kind if side == 'n' else ml_kind_b
        if k is None:
            return j
        x = ml_side(side)
        at = lambda q: x[min(q, len(x) - 1)]
        if at(j) is None:
            return None
        while j > 0 and at(j) != ML_TOP:
            j -= 1
        return j
    def lit_mid(k):
        # 8.10.1: base line k starts inside a literal of a Perl, shell, Ruby or Lua file (line scanner) or
        # of a scanned brace language (ml_states), or the scan is undecidable there
        if ks:
            return ks_at('b', k) != 'c'
        x = ml_side('b')
        return x[min(k, len(x) - 1)] != ML_TOP
    def ks_start(side, j):
        # 8.10.1: line j of a Perl, shell, Ruby or Lua file: the line its statement starts on (the line
        # scanner's state there is code), or None when the scan is undecidable at j
        if ks_at(side, j) is None:
            return None
        while j > 0 and ks_at(side, j) != 'c':
            j -= 1
        return j
    def stmt_owner(side, s, L):
        # 8.9.33: the definition that owns the statement opened at line s of that side (a NEW line the
        # hunk adds: the enclosing base definition at its indent, from L); False: a Python decorator
        # statement that belongs to no definition
        if side == 'n':
            sb = py_n2b(s)
            if sb is None:
                return owner_walk(L, indent(new_file_lines()[s]))
            s = sb
        t = lines[s]
        if lang == 'py' and t.lstrip().startswith('@'):
            return py_deco_def(s) or False
        if lang == 'py':
            return py_owner(s)
        d = dn(t)
        if d and not indent(t) and (ks or (braces and os.path.splitext(path)[1].lower() != '.rs')) and (pdepth('b', s) or 0) > 0:
            # 8.10.1 (the JS fuzz): a column-0 definition-shaped statement (var h = `...) at a counted depth
            # over 0 is a body statement: it is named, and its owner needs the proof (None)
            record(d, s)
            return None
        if not d and (ks or ml_kind_b is not None):
            # 8.10.9 (yaadgaar #166.1): and the definition the walk finds when it steps over lines inside a
            # literal (a column-0 line of an earlier heredoc or verbatim string ends no block)
            e2 = enclosing(s - 1, indent(t), kss=True)
            if e2:
                record(*e2)
        return (d, s) if d else owner_walk(s - 1, indent(t))
    def attribute(L, ind, at_line, j=None, side='b', o40=True):
        # j: the changed line itself (0-based, on that side) when known. 8.9.33 (yaadgaar #174): a line
        # that starts inside a string, comment or bracket is a line of the statement that opened it (its
        # indent says nothing there); an undecidable scan at it: unproven (and the definition its indent
        # names, if any, is still recorded)
        if lang == 'sh' and o40 and enclosing(L, ind, sh40=True) is None:
            # 8.10.1 (review of PR #159): an unattributed line is a stop outside the plan scope: a shell
            # line 8.10.0 reported there stays reported (the owner found below is named too)
            unattributed.add(esc(path) + ':' + str(at_line))
        if ks and j is not None:
            # 8.10.1 (yaadgaar #178.2): Perl, shell, Ruby, Lua: a line inside a heredoc, POD, a long
            # bracket or a multi-line string is a line of the statement that opened it: that statement's
            # owner is named too (the reading below, from the line itself, stays); undecidable: unproven
            s2 = ks_start(side, j)
            if s2 is None:
                unprove(at_line)
            elif s2 != j:
                e2 = stmt_owner(side, s2, L)
                if not e2:
                    sb2 = s2 if side == 'b' else py_n2b(s2)
                    e2 = enclosing(sb2 - 1, indent(lines[sb2]), kss=True) if sb2 is not None else enclosing(L, indent(new_file_lines()[s2]), kss=True)
                if e2:
                    record(*e2)
                    if lang == 'sh':
                        # (shell had no module-level proof before 8.10.1: the owner of the statement the line
                        # is in is the answer; the 8.9.38 indent reading is still recorded)
                        e3 = enclosing(L, ind)
                        if e3:
                            record(*e3)
                        return
        if ks or ml_kind_b is not None:
            # 8.10.1 (the shell and JS fuzz): and the definition the indent walk finds when it steps over
            # lines inside a literal (a heredoc body or template text at column 0 ends no block)
            e2 = enclosing(L, ind, kss=True)
            if e2:
                record(*e2)
        s = j if j is None else lit_start(side, j)
        if j is not None and s is None:
            e = owner_walk(L, ind)
            if e:
                record(*e)
            unprove(at_line)
            return
        e = owner_walk(L, ind)
        if s != j:
            # the definition the line's indent names (the 8.9.32 reading) is still recorded
            if e:
                record(*e)
            e = stmt_owner(side, s, L)
        if e is None and lang == 'py' and j is not None:
            # 8.9.33: no owner by indent: the walk again, now stepping over continuation lines (a line
            # inside a bracket or string at a smaller indent ends no block); an undecidable base: unproven
            sb = s if side == 'b' else py_n2b(s)
            L2, i2 = (L, indent(new_file_lines()[s])) if sb is None else (sb - 1, indent(lines[sb]))
            if L2 >= 0 and py_state('b', L2) is None:
                unprove(at_line)
                return
            e = enclosing(L2, i2, True)
            if e is None:
                # 8.10.18 (ADR-1755, yaadgaar #172.2): still none (every 8.9.33 fallback has run, so no 8.10.9
                # name is lost): the owner the walk from the same start finds when it steps over string-
                # interior lines only; it differs from that start's plain walk (none) only after a string line
                e = enclosing(L2, i2, lit=True)
        x = (lines if side == 'b' else new_file_lines())[s] if j is not None and lang == 'py' else ''
        lead = x[:len(x) - len(x.lstrip(' \t\x0c'))]
        if e is None and j is not None and (braces or ks):
            e = brace_top(side, s)
            if e is False:
                # no proof that the line is module-level code
                unprove(at_line)
                return
        if e:
            record(*e)
        elif e is False:
            # a Python decorator statement that belongs to no definition
            unprove(at_line)
        elif '\x0c' in lead:
            # a form feed in the indent of a Python line: its depth is not proven (yaadgaar #170.4)
            unprove(at_line)
        else:
            unattributed.add(esc(path) + ':' + str(at_line))
    def brace_top(side, s):
        # 8.9.33 (yaadgaar #174): in a brace language the indent walk is no proof that a line with no
        # enclosing definition is module-level (a column-0 statement inside a body). Rust: the lexer
        # stack at line s holds no { (else the base owner of the innermost { (rs_owner), or False).
        # The others: the column-0 code line the walk stops at (s itself at column 0, else the nearest
        # one above it on that side) is proven top-level: the code line before it is none, or at column
        # 0 and opens nothing (ends in none of { ( [ , = => :), or is indented while the column-0 line
        # starts with a closer (} catch {, } else {: then the same proof for the column-0 line above
        # that block); and after s at column 0 comes no column-0 closer (8.10.9: C# and PHP are scanned,
        # so their depth counts literal lines too; 8.10.8 refused any file with @" """ or <<<).
        # None: module-level; False: unproven
        X = lines if side == 'b' else new_file_lines()
        if os.path.splitext(path)[1].lower() == '.rs':
            if '{' not in rs_state(side, s)[0]:
                # an item keyword the definition patterns do not read (impl<F: Fn() -> T> X<F> {): unproven
                return False if s < len(X) and RS_OWNER_WORD.search(X[s]) and not X[s].lstrip().startswith('//') else None
            return (rs_owner(s) if side == 'b' else None) or False
        # 8.10.1 (yaadgaar #178.1, #178.2, #162.6): and the bracket depth from the file start (pdepth) is
        # 0 at the column-0 line the walk below proves top-level. It closes a run of column-0 statements
        # in a body, preprocessor lines in a body, and the column-0 text of a multi-line string in a
        # body. Shell (no walk before 8.10.1): the depth proof only, at s itself at column 0, else at
        # the nearest column-0 line above it that starts in code
        if lang == 'sh':
            k0 = s if s < len(X) and not indent(X[s]) else next((x for x in range(min(s, len(X) - 1), -1, -1) if X[x].strip() and not KS_NOTE['sh'].match(X[x]) and not indent(X[x]) and ks_at(side, x) == 'c'), None)
            return None if k0 is not None and pdepth(side, k0) == 0 else False
        code = lambda q: X[q].strip() and not BRACE_NOTE.match(X[q])
        col0 = lambda q: next((x for x in range(min(q, len(X) - 1), -1, -1) if code(x) and not indent(X[x])), None)
        at0 = s < len(X) and not indent(X[s])
        k = s if at0 else col0(s)
        if at0:
            n = next((X[q] for q in range(s + 1, len(X)) if code(q)), None)
            if n is not None and not indent(n) and CLOSE_ONLY.match(n):
                return False
        for _ in range(64):
            if k is None:
                return False
            p = next((q for q in range(k - 1, -1, -1) if code(q)), None)
            if p is None or not indent(X[p]):
                if p is not None and X[p].rstrip().endswith(('{', '(', '[', ',', '=', '=>', ':')):
                    return False
                break
            if not X[k].lstrip().startswith(('}', ')', ']')):
                return False
            k = col0(p)
        else:
            return False
        if pdepth(side, k) != 0:
            return False
        return None
    def opens_block(t):
        x = t.rstrip()
        return x.endswith((':', '{', '(', '[', ',', '=>', '\\')) or (lang == 'mk')
    if status == 'R':
        out = run('diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', base + ':' + path, tree + ':' + newpath)
    else:
        out = run('diff', '--ignore-submodules=none', '-U0', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', base, tree, '--', path)
    if b'\nBinary files ' in out or out.startswith(b'Binary files '):
        unclassified.add(esc(path))
        continue
    hunks = []
    for raw in out.split(b'\n'):
        m = HUNK.match(raw)
        if m:
            hunks.append([int(m.group(1)), 1 if m.group(2) is None else int(m.group(2)), [], int(m.group(3))])
        elif hunks and raw.startswith(b'+') and not raw.startswith(b'+++ '):
            hunks[-1][2].append(raw[1:].decode('utf-8', 'replace'))
    new_lines = []
    def new_file_lines():
        # review B3: the lines of the new blob, read once and only when a new impl block needs them
        if not new_lines:
            new_lines.append(run('cat-file', 'blob', tree + ':' + (newpath or path)).decode('utf-8', 'replace').split('\n'))
        return new_lines[0]
    rs_st = {}
    ml_st = []
    def ml_kind_of(q):
        # the scan kind of a path (review of PR #146, N2: the NEW file's kind comes from its own path)
        e = os.path.splitext(q.rsplit('/', 1)[-1])[1].lower()
        if e in ML_LEX:
            return ML_LEX[e]
        if e in ('.tsx', '.jsx'):
            return e[1:]
        return 'js' if LANG.get(e) == 'js' or (not e and lang == 'js') else ML_KIND.get(e)
    ml_kind, ml_kind_b = ml_kind_of(newpath or path), ml_kind_of(path)
    if ml_kind == ml_kind_b == 'js' and status != 'D' and all(os.path.splitext(q)[1].lower() == '.js' for q in (path, newpath or path)):
        # 8.10.9 (yaadgaar #166.3, Max 2026-12-03 precedent): a .js file (not .mjs or .cjs) that may hold JSX. When the plain JS
        # scan of either side is undecidable somewhere and the JSX scan of each side gives the same state
        # on every line the plain scan decided, both sides are read with the JSX scan (it decides at least
        # as much). Else the plain scan, as before
        sj = [ml_states(lines, 'js'), ml_states(new_file_lines(), 'js')]
        if any(None in x for x in sj):
            sx = [ml_states(lines, 'jsx'), ml_states(new_file_lines(), 'jsx')]
            if all(a is None or a == b for x, y in zip(sj, sx) for a, b in zip(x, y)):
                ml_kind = ml_kind_b = 'jsx'
                rs_st['b_ml'] = sx[0]
                ml_st.append(sx[1])
    def ks_kind_of(q):
        # 8.10.1: the line-scanner kind of a path (Perl, shell, Ruby, Lua), or None
        e = os.path.splitext(q.rsplit('/', 1)[-1])[1].lower()
        return KS_KIND.get(e) or ('sh' if LANG.get(e) == 'sh' or (not e and lang == 'sh') else None)
    ks_kind, ks_kind_b = ks_kind_of(newpath or path), ks_kind_of(path)
    ks = ks_kind_b is not None
    def ks_side(side):
        # the line-scanner states and counts of the base ('b') or NEW ('n') file
        if 'ks' + side not in rs_st:
            rs_st['ks' + side] = ks_states(new_file_lines() if side == 'n' else lines, ks_kind if side == 'n' else ks_kind_b)
        return rs_st['ks' + side]
    def ks_at(side, j):
        x = ks_side(side)[0]
        return x[min(j, len(x) - 1)]
    pre = {}
    def pdepth(side, k):
        # 8.10.1 (yaadgaar #178.1): the bracket depth at the start of line k of that side, counted from
        # the file start (bdepth per line), or None when a line before it cannot be counted. C, C++ and
        # C#: a #else or #elif line (both branches are counted), or a preprocessor line that changes the
        # depth or goes on with a \, makes every later depth None
        if side not in pre:
            X = new_file_lines() if side == 'n' else lines
            e = os.path.splitext((newpath or path) if side == 'n' else path)[1].lower()
            cpp = (ml_kind if side == 'n' else ml_kind_b) == 'c' or e == '.cs'
            out, d = [0], 0
            for x in range(len(X)):
                dd = None if d is None else bdepth(side, x, 1)
                if cpp and dd is not None and re.match(r'\s*#', X[x]) and (not (ks_kind if side == 'n' else ks_kind_b)):
                    if re.match(r'\s*#\s*(?:else|elif)\b', X[x]) or dd or X[x].rstrip().endswith('\\'):
                        dd = None
                d = None if d is None or dd is None else d + dd
                out.append(d)
            pre[side] = out
        x = pre[side]
        return x[min(k, len(x) - 1)]
    def ml_side(side):
        # the multi-line string states of the base ('b') or NEW ('n') file
        if side == 'n':
            if not ml_st:
                ml_st.append(ml_states(new_file_lines(), ml_kind))
            return ml_st[0]
        if 'b_ml' not in rs_st:
            rs_st['b_ml'] = ml_states(lines, ml_kind_b)
        return rs_st['b_ml']
    def ml_end_differs(jb, jn):
        # review of PR #146, B1: the base state at base line jb and the NEW state at line jn differ, or
        # either is undecidable, or one side has no scan and the other does, or a rename between C# or
        # PHP and another kind (delta review, N1: their states are not comparable)
        if (ml_kind is None) != (ml_kind_b is None) or ({'cs', 'php'} & {ml_kind, ml_kind_b} and ml_kind != ml_kind_b):
            return True
        xb, xn = ml_side('b'), ml_side('n')
        sb, sn = xb[min(jb, len(xb) - 1)], xn[min(jn, len(xn) - 1)]
        return sb is None or sn is None or sb != sn
    def bdepth(side, k0, n):
        # 8.9.33 (review of PR #152): the bracket depth change over lines k0 .. k0 + n - 1 of the base
        # ('b') or NEW ('n') file of a brace language, or None when it cannot be counted. A line that
        # starts and ends in plain code is counted whole (brace_scan). A line that starts and ends in
        # the same string, template or comment state counts nothing (its brackets are text). A line
        # that opens one (code, then the literal to the line end) or closes one (the literal, then
        # code) holds its delimiter once: the code part is counted. Any other line (two delimiters,
        # a JSX or interpolation edge, an undecidable scan) cannot be counted
        if (ks_kind if side == 'n' else ks_kind_b):
            # 8.10.1: Perl, shell, Ruby and Lua: the line scanner's counts (ks_states)
            dd = ks_side(side)[1][k0:k0 + n]
            return None if None in dd else sum(dd)
        k = ml_kind if side == 'n' else ml_kind_b
        X = new_file_lines() if side == 'n' else lines
        if k in ('cs', 'php'):
            # C# and PHP: their own per-line counts (cs_counts, php_counts)
            key = 'cnt_' + side
            if key not in rs_st:
                rs_st[key] = cs_counts(X) if k == 'cs' else php_counts(X)
            dd = rs_st[key][0][k0:k0 + n]
            return None if None in dd else sum(dd)
        if k is None:
            return None
        st = ml_side('n') if side == 'n' else ml_side('b')
        CM = ML_TOP + (('m', 1),)
        lit = '`' if k in JSK + ('go',) else '"""' if k in ('kt', 'scala', 'swift', 'java') else None
        def dotat(x):
            # the ml_states dot of line x: the last line before it that is no blank or comment line
            # may end in a . (or */, :, as, satisfies)
            y = next((X[j] for j in range(x - 1, -1, -1) if not ML_DOT_SKIP.match(X[j])), None)
            y = '' if y is None else ML_DOT_CUT.sub('', y).rstrip()
            return y.endswith(('.', '*/', ':')) or re.search(r'(?:^|[^A-Za-z0-9_$])(?:as|satisfies)$', y) is not None
        part = (lambda t, x, w=True: js_count(t, dotat(x) if w else True)) if k in JSK else (lambda t, x, w=True: brace_count(t, False))
        d = 0
        for x in range(k0, k0 + n):
            u, v, t = st[x], st[x + 1], X[x]
            if u is None or v is None:
                return None
            if u == v:
                dd = part(t, x) if u == ML_TOP else 0
            elif u == ML_TOP and len(v) == 2:
                q = '/*' if v == CM else lit
                dd = part(t[:t.index(q)], x) if q and t.count(q) == 1 else None
            elif v == ML_TOP and len(u) == 2:
                q = '*/' if u == CM else lit
                dd = part(t[t.index(q) + len(q):], x, False) if q and t.count(q) == 1 else None
            else:
                dd = None
            if dd is None:
                return None
            d += dd
        return d
    def ml_open(j):
        # 8.9.30 (yaadgaar #164): line j (0-based) of the NEW file starts inside a multi-line string,
        # a comment or an interpolation, or the state there is undecidable
        if ml_kind is None:
            return False
        if not ml_st:
            ml_st.append(ml_states(new_file_lines(), ml_kind))
        x = ml_st[0]
        return x[min(j, len(x) - 1)] != ML_TOP
    def rs_state(side, j, owners=False):
        # 8.9.27: the lexer state at the start of line j (0-based) of the base ('b') or NEW ('n') file;
        # owners: the lines that opened its stack entries instead
        if side not in rs_st:
            rs_st[side] = rs_states(lines if side == 'b' else new_file_lines())
        x = rs_st[side][1 if owners else 0]
        return x[min(j, len(x) - 1)]
    def py_state(side, j, last=False):
        # 8.9.31: the Python scan state at the start of line j of the base ('b') or NEW ('n') file;
        # last: that line's last code character instead
        if 'p' + side not in rs_st:
            rs_st['p' + side] = py_states(lines if side == 'b' else new_file_lines())
        x = rs_st['p' + side][1 if last else 0]
        return x[min(j, len(x) - 1)]
    def py_next(q):
        # the nearest base line from q on that starts a statement (plain code at its start, not blank,
        # not a comment line), or None (end of file)
        return next((k for k in range(q, len(lines)) if lines[k].strip() and not lines[k].lstrip().startswith('#') and py_state('b', k) == PY_TOP), None)
    def py_mid(side, j):
        # 8.9.32 (yaadgaar #170.1): line j of a Python file starts inside a string or a bracket, or after
        # a \ (a decided state that is not plain code). False for other languages and when undecidable
        if lang != 'py':
            return False
        s = py_state(side, j)
        return s is not None and s != PY_TOP
    def py_str(side, j):
        # 8.9.32: line j of a Python file starts inside a string (decided)
        s = py_state(side, j) if lang == 'py' else None
        return s is not None and any(f[0] == 's' for f in s[0])
    def py_start(side, j):
        # 8.9.32: the line where the Python statement holding line j of that side starts
        while j > 0 and py_mid(side, j):
            j -= 1
        return j
    def py_owner(L):
        # 8.9.32 (yaadgaar #170.1): the definition that owns base line L, a line inside a Python string
        # or bracket: the one the first line of its statement is (a def header), the one that
        # decorator belongs to, or the one that encloses that line; None when there is none
        s = py_start('b', L)
        t = lines[s]
        d = dn(t)
        if d:
            return (d, s)
        if t.lstrip().startswith('@'):
            return py_deco_def(s)
        return owner_walk(s - 1, indent(t))
    def py_blank(L):
        # 8.10.9 (yaadgaar #172.5): base line L is in the statement of a Python string that gains or loses a
        # blank line: the owner of that statement (py_owner) is named; none: a module-level statement
        e = py_owner(L) or py_lit(py_start('b', L))
        if e:
            record(*e)
        else:
            unattributed.add(esc(path) + ':' + str(py_start('b', L) + 1))
    def py_shadow(t, at_line):
        # 8.9.32 (yaadgaar #170.2): a new column-0 Python def or class rebinds its name for every
        # caller in the module: each base binding of that name at module scope is recorded (so the
        # callers gate needs the name mapped). A new column-0 assignment: only an import of that name
        # is recorded (a module variable assigned in two places is no shadowing; the corpus showed it
        # as false stops). A star import, or a base that does not parse and
        # has the name as a word or a star import anywhere in its text: no way to tell, so the hunk
        # is unproven
        if 'pyb' not in rs_st:
            rs_st['pyb'] = py_binds('\n'.join(lines))
        b = rs_st['pyb']
        if b is None:
            txt = '\n'.join(lines)
            if re.search(r'\bimport\s*\*', txt) or any(re.search(r'(?<![A-Za-z0-9_])' + re.escape(x) + r'(?![A-Za-z0-9_])', txt) for x in def_names(lang, t)):
                unprove(at_line)
            return
        if '*' in b:
            unprove(at_line)
            return
        kwd = bool(KEYWORD_DEF.match(t))
        for x in def_names(lang, t):
            for n in sorted(b.get(x if kwd else 'import:' + x, ())):
                record(x, n)
            w = re.compile(r'(?<![A-Za-z0-9_])' + re.escape(x) + r'(?![A-Za-z0-9_])')
            use = next((n for n, u in enumerate(lines) if w.search(u)), None) if kwd and x in PY_BUILTINS and x not in b else None
            if use is not None:
                # 8.10.9 (yaadgaar #172.1): a def or class that shadows a builtin the module names: every
                # use of it in the module now reaches the new definition. 8.10.18 (#172 review nit): the
                # name is recorded at the first base line that names the builtin, a git grep -w hit the
                # plan maps (the callers gate maps base lines; 8.10.9 used the NEW def line, which no
                # base hit can match). Over the callers gate's read budget (git grep -w hits in the
                # tree, as member names) the plan check could not be met, and the callers are in this
                # file: module-level
                if member_hits(x) <= MEMBER_HIT_BUDGET:
                    record(x, use)
                else:
                    unattributed.add(esc(path) + ':' + str(at_line))
    def py_n2b(s):
        # the base line that NEW line s is, or None when s is an added line of some hunk
        off = 0
        for ha, hb, hadd, hc in hunks:
            ns = hc - 1 if hadd else hc
            if s < ns:
                break
            if s < ns + len(hadd):
                return None
            off += hb - len(hadd)
        return s + off
    def py_deco_def(L):
        # the base definition the decorator statement at base line L belongs to (multi-line decorators
        # stepped over by the scan), or None
        k = L
        while k is not None and lines[k].lstrip().startswith('@'):
            k = py_next(k + 1)
        d = k is not None and dn(lines[k])
        return (d, k) if d else None
    deco_lang = lang in ('py', 'js') or os.path.splitext(path)[1].lower() in DECO_EXT
    cs_file = os.path.splitext(path)[1].lower() == '.cs'
    def deco_note(side, k):
        # 8.9.34: line k of that side is a comment line between a decorator and its definition
        t = (lines if side == 'b' else new_file_lines())[k].lstrip()
        if lang == 'py':
            return t.startswith('#') and py_state(side, k) == PY_TOP
        # (C#, review of PR #153: a preprocessor directive line, #region, #if, ..., is stepped over too)
        return bool(BRACE_NOTE.match(t)) or (path.lower().endswith('.php') and t.startswith('#') and not t.startswith('#[')) or (cs_file and bool(CS_DIRECTIVE.match(t)))
    def annot_end(X, k):
        # 8.9.34: the last line of the annotation statement that starts on X[k] (at most 40 lines), or None
        if not (CS_ATTR.match(X[k]) if cs_file else DECO.match(X[k])):
            return None
        return next((e for e in range(k, min(k + 40, len(X))) if annot_only('\n'.join(X[k:e + 1]), cs_file)), None)
    def deco_stack(side, j):
        # 8.9.34 (yaadgaar #175): the decorator or annotation statements just above line j of the base
        # ('b') or NEW ('n') file (blank and comment lines stepped over), nearest first, as stripped
        # text; None when the Python scan is undecidable there
        X = lines if side == 'b' else new_file_lines()
        out, k = [], j - 1
        while k >= 0:
            if not X[k].strip() or deco_note(side, k):
                k -= 1
                continue
            if lang == 'py':
                if py_state(side, k) is None:
                    return None
                s = py_start(side, k)
                if py_state(side, s) is None:
                    return None
                if not X[s].lstrip().startswith('@'):
                    return out
            else:
                s = next((s for s in range(k, max(k - 40, -1), -1) if annot_end(X, s) == k), None)
                if s is None:
                    return out
            out.append('\n'.join(x.strip() for x in X[s:k + 1]))
            k = s - 1
        return out
    def deco_target(q):
        # 8.9.34: the first base line from q on that is code and starts no decorator or annotation
        # statement (the definition those decorators belong to), or None
        if lang == 'py':
            k = py_next(q)
            while k is not None and lines[k].lstrip().startswith('@'):
                k = py_next(k + 1)
            return k
        while q < len(lines):
            if not lines[q].strip() or deco_note('b', q):
                q += 1
                continue
            e = annot_end(lines, q)
            if e is None:
                return q
            q = e + 1
        return None
    def rs_owner(j):
        # review of PR #143, B2: the base definition that owns the innermost open { at the start of base
        # line j, read from the lexer stack (never from indentation). Only an item owns a block: fn,
        # impl, trait, mod, struct, enum, union, macro_rules! (review of PR #143, B4). A { of a
        # control-flow block, a closure, a literal or a let/const/static is stepped over to the next
        # one out; a lone { (its owner is not on its line), an item keyword the patterns do not read,
        # or no owner at all: None
        stk, own = rs_state('b', j)[0], rs_state('b', j, True)
        for ch, L in zip(reversed(stk), reversed(own)):
            t = lines[L]
            if ch != '{':
                continue
            d = dn(t)
            if d and RS_NOW[0] and RS_MOD.match(t):
                # 8.10.19 (Max's ruling 2026-12-19): a module owns no body line; the 8.10.16 reading (unknown owner)
                d = None
            if d and RS_OWNER.match(t):
                return (d, L)
            m = re.match(r'\s*macro_rules!\s*([A-Za-z_][A-Za-z0-9_]*)', t)
            if m:
                return (m.group(1), L)
            if OPEN_ONLY.match(t):
                return None
            if SIG_CLOSE.match(t) and parens(t) < 0:
                q = opener_of(lines, L)
                d = sig_name(q, t) if q is not None else None
                if d and RS_OWNER.match(lines[q]):
                    return (d, q)
                return None
            if not d and RS_OWNER_WORD.search(t):
                # an item keyword the patterns do not read (`} fn b() {`): unknown owner
                return None
        return None
    py_carry = []
    drun = {}
    def depth_run(hi):
        # 8.9.33: the running bracket depth after hunk hi (added minus removed over hunks 0..hi), or
        # None when a hunk's lines cannot be counted
        if hi not in drun:
            p = 0 if hi == 0 else depth_run(hi - 1)
            h = hunks[hi]
            db, dn_ = bdepth('b', h[0] - 1, h[1]), bdepth('n', h[3] - 1, len(h[2]))
            drun[hi] = None if p is None or db is None or dn_ is None else p + dn_ - db
            if drun[hi] is not None and 'cnt_b' in rs_st and 'cnt_n' in rs_st:
                # review of 2820add: C# and PHP have no multi-line scan check at a hunk end, so the
                # lexer state there (PHP code or HTML, a string, a comment, a heredoc; C# a comment or
                # a verbatim string) must agree in the base and the NEW file, else the later base
                # lines read differently: uncountable
                jb, jn = (h[0] - 1 + h[1] if h[1] else h[0]), (h[3] - 1 + len(h[2]) if h[2] else h[3])
                sb, sn = rs_st['cnt_b'][1], rs_st['cnt_n'][1]
                if sb[min(jb, len(sb) - 1)] != sn[min(jn, len(sn) - 1)] or sb[min(jb, len(sb) - 1)] is None:
                    drun[hi] = None
        return drun[hi]
    for hi, (a, b, added, c) in enumerate(hunks):
        for L in range(a - 1, a - 1 + b):
            t = lines[L] if L < len(lines) else ''
            if not t.strip():
                if py_str('b', L):
                    # 8.10.9 (yaadgaar #172.5): a blank line inside a Python string is part of its value
                    py_blank(L)
                continue
            d = dn(t)
            x = member_of(L) if braces and not d else None
            if x and member_hits(x) <= MEMBER_HIT_BUDGET:
                # 8.10.8 (yaadgaar #184): a changed member line of a kind defname does not read names that
                # member; the line is attributed below as before (its class)
                record(x, L)
            h = lead_read(L) if not d else None
            if h:
                # 8.10.22 (yaadgaar #205): a changed header after leading closers names that definition;
                # after a first `;`, or a comment after a closer, code that is no readable header is
                # unproven. The line is attributed below as before
                for x in h[0]:
                    record(x, L)
                if h[1]:
                    unprove(L + 1)
            if py_mid('b', L) and (d or deco(t) or lines[py_start('b', L)].lstrip().startswith('@')):
                # 8.9.32 (yaadgaar #170.1): a def-shaped or decorator line inside a Python string or
                # bracket is a line of its statement; so is any line of a multi-line decorator (review
                # of PR #150: it names the decorated definition)
                # 8.9.33 (yaadgaar #174): a decorator statement that belongs to no definition: unproven;
                # a statement no definition encloses (the scan decided): module-level
                e = stmt_owner('b', py_start('b', L), None)
                if e is None:
                    e = py_lit(py_start('b', L))
                if e:
                    record(*e)
                elif e is False:
                    unprove(L + 1)
                else:
                    unattributed.add(esc(path) + ':' + str(L + 1))
            elif d:
                record(d, L)
                if RS_NOW[0] and RS_MOD.match(t) and rs_state('b', L)[0]:
                    # 8.10.19: a changed `mod` line inside a block (a macro body, another mod) keeps the
                    # 8.10.10 reading too: a line of its owner (rs_owner), or unproven
                    attribute(L - 1, indent(t), L + 1, L)
                if (ks or (braces and os.path.splitext(path)[1].lower() != '.rs')) and not indent(t) and (pdepth('b', L) or 0) > 0:
                    # 8.10.1 (the shell fuzz): a column-0 definition-shaped line (an assignment) at a counted
                    # depth over 0 is a body line too: its owner is named, or it is unproven (an uncountable
                    # depth keeps the 8.10.0 reading)
                    attribute(L - 1, 0, L + 1, L, o40=False)
            elif deco(t):
                nd = next_base_def(L + 1)
                if nd:
                    record(*nd)
                else:
                    attribute(L - 1, indent(t), L + 1, L)
            elif (braces or lang == 'sh') and indent(t) == 0 and CLOSE_ONLY.match(t):
                # the closing brace of a column-0 block: that block changed
                if lang == 'sh':
                    # 8.10.1 (review of PR #159): the 8.10.0 reading (a module-level line) stays reported
                    unattributed.add(esc(path) + ':' + str(L + 1))
                e = enclosing(L - 1, 1)
                if e:
                    record(*e)
                elif lang != 'sh' and enclosing(L - 1, 1, s188=True):
                    # 8.10.8 (yaadgaar #188): the closer of a { } block 8.10.7 gave to the statement above
                    # it (`const a = 1;` / `{`) and 8.10.8 gives to no definition: a changed line of its
                    # own, module-level only with the proof (brace_top), else unproven. Any other closer
                    # with no owner (a module-level `if`, a top-level call's callback) keeps the 8.10.7
                    # reading (nothing named; the depth checks guard a moved bracket)
                    attribute(L - 1, 0, L + 1, L)
                if ks or ml_kind_b is not None:
                    # 8.10.1 (the JS fuzz): and the block the indent walk finds when it steps over lines
                    # inside a literal (template text at column 0 ends no block)
                    e = enclosing(L - 1, 1, kss=True)
                    if e:
                        record(*e)
            else:
                attribute(L - 1, indent(t), L + 1, L)
        # every added non-blank line. A new definition at column 0 that opens a
        # block is an addition: its deeper lines are its body. Anything at
        # indent > 0 belongs to the enclosing base definition (a nested
        # definition included, with its decorators), except a new member of a
        # class-like container (a plain new method; known limit: it may override an
        # inherited one; a decorated member or a nested container names the class).
        # A re-added definition line names every base definition of that name.
        # Lines that only close a block are skipped.
        start = a - 2 if b > 0 else a - 1
        cur, pending, notes = None, [], []
        # 8.9.33: pending and notes hold indexes into added; an(k) attributes added[k] (NEW line c - 1 + k)
        def steal_none():
            # 8.9.33 (false-stop cut): no base code line moves into a block the hunk opens: the base code
            # lines after the hunk, up to the first one at column 0, are close-only lines, that one too
            # (they close the blocks the hunk opens in NEW and the ones it removed in the base), no
            # later hunk starts before it, and every hunk up to this one keeps the bracket depth (its
            # added and removed lines change it by the same amount), so the depth after it agrees.
            # The base definition that column-0 closer ended changed: it is named
            q, nx = a - 1 + b if b > 0 else a, hunks[hi + 1][0] - (1 if hunks[hi + 1][1] else 0) if hi + 1 < len(hunks) else len(lines)
            while q < len(lines) and (not lines[q].strip() or BRACE_NOTE.match(lines[q]) or (CLOSE_ONLY.match(lines[q]) and indent(lines[q]))):
                q += 1
            if q >= min(nx, len(lines)) or indent(lines[q]) or not CLOSE_ONLY.match(lines[q]):
                return False
            # (a JS kind only. Every line of those hunks starts and ends in plain code on its side, so
            # the one-line bracket count reads it whole, or is block-comment text only: a line inside
            # the comment, its /* opener line or its */ closer line, which counts nothing)
            if ml_kind not in JSK or ml_kind_b not in JSK:
                return False
            if depth_run(hi):
                return False
            e = enclosing(q - 1, 1)
            if e:
                record(*e)
            elif enclosing(q - 1, 1, s188=True):
                # 8.10.8 (yaadgaar #188): 8.10.7 named the statement above a lone { here; no owner now,
                # so no proof: the column-0 line is unproven, as with any other failed proof
                return False
            return True
        def an(k):
            if (brace or ks) and closed[k] and not indent(added[k]) and not steal_none():
                # 8.9.33: a column-0 line after an added }, ) or ] that closed a block the hunk did not
                # open: the base lines after the hunk may now belong to a block it opens (the C1 tail steal)
                unprove(max(a, 1))
            attribute(start, indent(added[k]), max(a, 1), c - 1 + k, 'n')
        rust = os.path.splitext(path)[1].lower() == '.rs'
        note = RS_COMMENT if rust else None
        # 8.9.27 (yaadgaar #160): after the hunk, the NEW-file lexer must be in the state the base
        # lexer is in, else the hunk changes how later base lines read (a comment or string it opens
        # or closes, a block it opens): unproven
        rcheck = rust and status != 'D'
        if rcheck:
            sb = rs_state('b', a - 1 + b if b > 0 else a)
            if sb != rs_state('n', c - 1 + len(added) if added else c) or sb[1] == 'err':
                unprove(max(a, 1))
        brace = not rust and (lang in ('js', 'c') or os.path.splitext(path)[1].lower() in BRACE_EXT)
        if brace and status != 'D' and (ml_kind or ml_kind_b) and ml_end_differs(a - 1 + b if b > 0 else a, c - 1 + len(added) if added else c):
            # review of PR #146, B1 (the rcheck of the languages with no lexer): after the hunk the NEW
            # file must be in the multi-line string state the base is in, else the hunk opens or closes a
            # template, string or comment around unchanged base lines: unproven
            unprove(max(a, 1))
        if ks and status != 'D' and (ks_kind != ks_kind_b or ks_at('b', a - 1 + b if b > 0 else a) is None
                                     or ks_at('b', a - 1 + b if b > 0 else a) != ks_at('n', c - 1 + len(added) if added else c)):
            # 8.10.1 (yaadgaar #162.4): Perl, shell, Ruby, Lua: after the hunk the NEW file must be in the
            # line-scanner state the base is in, else the hunk opens or closes a heredoc, POD, =begin, a
            # long bracket or a string around unchanged base lines (a whole definition hidden): unproven
            unprove(max(a, 1))
        qa = a - 1 + b if b > 0 else a
        if (brace or ks) and status != 'D':
            # 8.9.33 (review of PR #152, the bracket-depth hunk-end check): the running bracket depth
            # (added minus removed, over every hunk so far) must be zero after the hunk, else the base
            # lines up to the next hunk changed their block (a function left open swallows the next
            # ones; a moved closer takes a statement into or out of a block). Each base code line
            # there: a definition line names itself, an indented line names the definition that owns
            # it, any other line is unproven; a depth that cannot be counted: unproven too
            nx = hunks[hi + 1][0] - (1 if hunks[hi + 1][1] else 0) if hi + 1 < len(hunks) else len(lines)
            reg = [L for L in range(qa, min(nx, len(lines))) if lines[L].strip() and not BRACE_NOTE.match(lines[L]) and not CLOSE_ONLY.match(lines[L])]
            if reg and depth_run(hi) != 0:
                for L in reg:
                    tl = lines[L]
                    dl = dn(tl)
                    e = (dl, L) if dl else owner_walk(L - 1, indent(tl)) if indent(tl) else None
                    if e:
                        record(*e)
                    else:
                        unprove(L + 1)
        if lang == 'py' and status != 'D':
            # 8.9.31 (yaadgaar #136, ADR-1552 (3)): after every Python hunk the NEW-file scan state must
            # equal the base state (a hunk that opens or closes a string, bracket or \ around base lines).
            # Brackets compare by depth (a { that becomes a ( keeps the same lines in one statement).
            # Only blank base lines up to the next hunk: the check moves to that hunk's end (diff often
            # splits a rewrite at a blank line inside a docstring)
            sb, sn = py_state('b', qa), py_state('n', c - 1 + len(added) if added else c)
            py_carry.append(esc(path) + ':' + str(max(a, 1)))
            if sb is None or sn is None or py_shape(sb) != py_shape(sn):
                nxt = hunks[hi + 1] if hi + 1 < len(hunks) else None
                if not nxt:
                    unproven.update(py_carry)
                else:
                    # 8.9.33 (false-stop cut): the check moves to the next hunk's end across any base
                    # lines (8.9.31: blank lines only). Each is a changed line: its base reading names
                    # its definition or owner. Where the two scans differ at it, its NEW reading too:
                    # undecidable, or plain code in NEW only and no def line: unproven; a statement the
                    # hunk added: that line's owner (already named); one from before the hunk: its owner
                    n0 = c - 1 + len(added) if added else c
                    for L in range(qa, nxt[0] - (1 if nxt[1] else 0)):
                        tl = lines[L]
                        if not tl.strip():
                            continue
                        dl = dn(tl) if not py_mid('b', L) else None
                        if dl:
                            record(dl, L)
                        else:
                            attribute(L - 1, indent(tl), L + 1, L)
                        nL = n0 + L - qa
                        x, y = py_state('b', L), py_state('n', nL)
                        if x is not None and y is not None and py_shape(x) == py_shape(y):
                            continue
                        sN = None if y is None else py_start('n', nL)
                        sb = None if sN is None else py_n2b(sN)
                        if sN is None or (sN == nL and not dn(tl)):
                            unprove(L + 1)
                        elif sN == nL:
                            record(dn(tl), L)
                        elif sb is not None and sb < a - 1:
                            e = py_owner(sb)
                            if e:
                                record(*e)
                            elif e is False:
                                unprove(L + 1)
            else:
                py_carry = []
        # 8.9.31: a base definition whose header line this hunk removes (a changed signature): its base
        # lines after the hunk may become the new header's body, as it is recorded by its removed line.
        # yaadgaar #170.3: this exception is safe only because the base-side loop above records every
        # removed def header line (d = dn(t) -> record). If that loop ever skips one, the tail passes
        # to the new header unnamed
        rep = lambda e: bool(e) and a - 1 <= e[1] < a - 1 + b
        if lang == 'py' and status != 'D' and b > 0:
            # 8.9.32 (the #170 fuzz): a hunk that removes the header line of a base definition whose
            # body goes on after the hunk, and adds no complete statement ending in `:` above that
            # body's indent: the body joins the block before the hunk, so the base definition that
            # owns the line before the hunk at the body's indent changed too (none: unproven)
            # 8.9.33 (yaadgaar #174): or the header of any block (if, for, with, try, ...) that holds it
            # 8.9.33 (false-stop cut): q is the first base statement after the hunk that no later hunk
            # removes, and the header that takes the body may be added by any hunk up to q
            rmv = lambda k: any(h[1] and h[0] - 1 <= k < h[0] - 1 + h[1] for h in hunks)
            q = py_next(qa)
            while q is not None and rmv(q):
                q = py_next(q + 1)
            upto = [h for h in hunks[hi:] if q is not None and (h[0] - 1 if h[1] else h[0]) <= q]
            hq = next((k for k in range(q - 1, -1, -1) if lines[k].strip() and not lines[k].lstrip().startswith('#') and not py_mid('b', k) and indent(lines[k]) < indent(lines[q])), None) if q is not None else None
            if q is not None and indent(lines[q]) and (rep(enclosing(q, indent(lines[q]))) or (hq is not None and a - 1 <= hq < a - 1 + b)):
                N = new_file_lines()
                opener = any(
                    N[hc - 1 + i].strip() and py_state('n', hc + i) == PY_TOP and py_state('n', hc - 1 + i, True) == ':' and
                    indent(N[next(s for s in range(hc - 1 + i, -1, -1) if not py_mid('n', s))]) < indent(lines[q])
                    for _, _, hadd, hc in upto for i in range(len(hadd)))
                # 8.9.33 (false-stop cut): or the last added statement before q is a def or class header
                # (shallower than that body) whose signature goes on in the base lines after its hunk
                # (the NEW state there is not plain code; the hunk-end check holds the two states
                # equal): a changed first line of a multi-line signature. The body stays under it
                ls = None
                for _, _, hadd, hc in reversed(upto):
                    ls = next((i for i in range(len(hadd) - 1, -1, -1) if hadd[i].strip() and not hadd[i].lstrip().startswith('#') and py_state('n', hc - 1 + i) == PY_TOP), None)
                    if ls is not None:
                        break
                if not opener and ls is not None and PY_HEADER.match(hadd[ls]) and indent(hadd[ls]) < indent(lines[q]) and py_state('n', hc - 1 + len(hadd)) not in (None, PY_TOP):
                    opener = True
                if not opener:
                    e = enclosing(start, indent(lines[q]))
                    if e:
                        record(*e)
                    else:
                        unprove(max(a, 1))
        if lang == 'py' and status != 'D':
            # 8.9.33 (yaadgaar #174): the indented base statement after the hunk keeps its parent: the
            # nearest shallower statement above it is the same base line in the base and in the NEW
            # file. Else the hunk moved it into another block (an `if x:` added at column 0 inside a
            # def takes the def's tail): its base owner changed, and so did its NEW owner (an added
            # parent: that line's own owner, already named; a base parent: the definition it is or is
            # in). No parent in NEW: unproven
            rp = py_next(qa)
            while rp is not None and any(h[1] and h[0] - 1 <= rp < h[0] - 1 + h[1] for h in hunks):
                rp = py_next(rp + 1)
            if rp is not None and indent(lines[rp]) and py_state('b', rp) == PY_TOP:
                par = lambda X, side, k: next((x for x in range(k - 1, -1, -1) if X[x].strip() and not X[x].lstrip().startswith('#') and py_state(side, x) == PY_TOP and indent(X[x]) < indent(lines[rp])), None)
                rn = rp + sum(len(h[2]) - h[1] for h in hunks if (h[0] - 1 if h[1] else h[0]) <= rp)
                pn = par(new_file_lines(), 'n', rn) if py_state('n', rn) == PY_TOP else -1
                pb = None if pn in (None, -1) else py_n2b(pn)
                if pn != -1 and (pn is None or pb != par(lines, 'b', rp)):
                    e = enclosing(rp, indent(lines[rp]), True)
                    if e:
                        record(*e)
                    # 8.9.36 (yaadgaar #179): the base statements at rp's indent, from rp up to a
                    # shallower one or the next hunk, left their block (a column-0 def added in a class
                    # tail takes its methods: C().m() fails). The base owner's record covers no
                    # obj.m() caller, so each definition among them is named itself; any other
                    # statement of a class body (an attribute) is unproven. Not when the hunk only
                    # rewrites the base parent's header (same indent, and a def or class of the same
                    # name, or the same block keyword: an edited signature, base list, condition or
                    # `except` clause)
                    bp, N = par(lines, 'b', rp), new_file_lines()
                    hk = lambda x: (x.split()[0], dn(x)) if PY_HEADER.match(x) else (lambda m: m and m.group(1) in PY_BLOCK_KW and (m.group(1), None))(re.match(r'\s*([a-z]+)\b', x))
                    # (or a def or class renamed: the base name is no header at that indent in NEW, so
                    # every caller spells the recorded base name)
                    hb = hk(lines[bp]) if bp is not None else None
                    # (or rp sits in a function body: a nested def is local, no caller outside)
                    loc = bool(e) and bool(re.match(r'\s*(?:async\s+)?def\b', lines[e[1]]))
                    if not loc and not (bp is not None and pn is not None and pb is None and any(h[1] and h[0] - 1 <= bp < h[0] - 1 + h[1] for h in hunks)
                            and indent(N[pn]) == indent(lines[bp]) and hb and hk(N[pn]) and hk(N[pn])[0] == hb[0]
                            and (hk(N[pn]) == hb or not any(indent(x) == indent(lines[bp]) and hk(x) == hb for x in N))):
                        cls = bp is not None and (hk(lines[bp]) or ('',))[0] == 'class'
                        nh = min([s for s in (h[0] - 1 if h[1] else h[0] for h in hunks) if s > rp] + [len(lines)])
                        k = rp
                        while k is not None and k < nh and indent(lines[k]) >= indent(lines[rp]):
                            tk = lines[k]
                            if indent(tk) == indent(lines[rp]):
                                e = py_deco_def(k) if tk.lstrip().startswith('@') else (dn(tk), k) if PY_HEADER.match(tk) and dn(tk) else None
                                if e:
                                    record(*e)
                                elif cls or tk.lstrip().startswith('@'):
                                    unprove(k + 1)
                            k = py_next(k + 1)
                    if pn is None:
                        unprove(max(a, 1))
                    elif pb is not None:
                        d = dn(lines[pb]) if PY_HEADER.match(lines[pb]) else None
                        e = (d, pb) if d else enclosing(pb - 1, indent(lines[pb]), True)
                        if e:
                            record(*e)
        def ks_item(i):
            # 8.10.1 (yaadgaar #168, #162.4): the column-0 definition at added[i] of a Perl, shell, Ruby or
            # Lua file is whole and top-level: the NEW file at it is in code; the depth from the file
            # start (pdepth) is 0 there and at the base line after the hunk (an insertion inside a body
            # is not 0); its block closes in the added lines of the hunk (the line scanner's running
            # depth from it back to 0, every line counted); and only a ; or a comment follows a closer
            # that ends it on its line (`sub zz {} sub victim {`, `}` then more code: unproven). Or a
            # rewritten header: the hunk removes a base column-0 definition line at depth 0 whose block
            # is still open once at the base line after the hunk (that base tail is its body, and the
            # removed line names it), and the last column-0 definition the hunk adds is open once at the
            # hunk end (it takes that tail); every one before it must close in the hunk. The index of
            # the added line it ends on, or None
            def run_(i):
                # (the added line its block closes on; -1: open once at the hunk end; None: neither)
                d = 0
                for k in range(i, len(added)):
                    _, dd, z, cp = ks_line(added[k], ks_kind, ks_at('n', c - 1 + k), d)
                    if dd is None or (z >= 0 and added[k][z:cp].strip().strip(';')):
                        return None
                    d += dd
                    if d < 0:
                        return None
                    if d == 0:
                        # (nothing opened on the line, as `sub f;` or `def f = 1`: a ; outside quotes may end it)
                        return k if z >= 0 or not re.search(r';\s*[^\s;]', re.sub(r'"(?:\\.|[^"\\])*"|\'[^\']*\'', '', added[k][:cp])) else None
                return -1 if d == 1 else None
            ok = lambda j: ks_kind == ks_kind_b and ks_at('n', c - 1 + j) == 'c' and pdepth('n', c - 1 + j) == 0
            pb = pdepth('b', qa)
            if not ok(i) or pb not in (0, 1):
                return None
            e = run_(i)
            if pb == 0:
                return e if e is not None and e >= 0 else None
            last = max(j for j in range(len(added)) if not indent(added[j]) and dn(added[j]))
            if not any(not indent(lines[D]) and dn(lines[D]) and pdepth('b', D) == 0 and bdepth('b', D, qa - D) == 1 for D in range(a - 1, a - 1 + b)):
                return None
            if i < last:
                return e if e is not None and e >= 0 and e < last else None
            return len(added) - 1 if e == -1 else None
        def py_proven(i):
            # 8.9.31 (yaadgaar #136): a column-0 Python definition at added[i] is whole and top-level: the
            # NEW file at it and the base after the hunk are in plain code; the nearest base code line
            # after the hunk is at column 0 (or none) and no else/elif/except/finally, or is the body of
            # a base definition whose header the hunk removes; and the statement before it in the NEW
            # file (blank and comment lines and its own added decorators stepped over) does not end
            # with : (a block header), and is no base decorator, unless that decorator belongs to a base
            # definition whose header the hunk removes
            jn = c - 1 + i
            if py_state('n', jn) != PY_TOP or (py_state('b', qa) != PY_TOP and not rep(enclosing(qa, 1))):
                return False
            q = py_next(qa)
            # 8.9.33 (false-stop cut): or the last column-0 statement the hunk adds after this one is a
            # one-line block header (`if x:`), so an indented base line after the hunk is that header's
            # body (a changed module-level `if`), not this definition's
            lj = next((j for j in range(len(added) - 1, i, -1) if added[j].strip() and not indent(added[j]) and not added[j].startswith('#') and py_state('n', c - 1 + j) == PY_TOP), None)
            hdr = lj is not None and py_state('n', c + lj) == PY_TOP and py_state('n', c - 1 + lj, True) == ':' and not PY_HEADER.match(added[lj]) and not added[lj].startswith('@')
            if q is not None and (PY_CONT_KW.match(lines[q]) or (indent(lines[q]) and not rep(enclosing(q, 1)) and not hdr)):
                return False
            N, k = new_file_lines(), jn - 1
            while k >= 0:
                if not N[k].strip() or N[k].lstrip().startswith('#'):
                    k -= 1
                    continue
                s = k
                while s > 0 and py_state('n', s) != PY_TOP:
                    s -= 1
                if N[s].lstrip().startswith('@'):
                    # an added decorator is new code; a base one may move to the new def only when the
                    # header of its base definition is removed here
                    L = py_n2b(s)
                    if L is not None and not rep(py_deco_def(L)):
                        return False
                    k = s - 1
                    continue
                return py_state('n', k, True) != ':'
            return True
        if deco_lang and status != 'D':
            # 8.9.34 (yaadgaar #175): a decorator or annotation belongs to the next statement. A member
            # the hunk adds between a base decorator and its definition takes the decorator; one it
            # deletes there gives its decorator to the next definition. Either way the first base
            # definition after the hunk gains or loses a decorator: its decorator stack in the base and
            # in the NEW file differ, so it changed (a target that is no definition, a field: the
            # definition that encloses it, else unproven; an undecidable Python scan: unproven). A
            # member added above a decorated definition with its own copy of the decorator leaves the
            # stack as it was. A target whose line a hunk removes is that hunk's changed line
            tq = deco_target(qa)
            if tq is not None and not any(h[1] and h[0] - 1 <= tq < h[0] - 1 + h[1] for h in hunks):
                tn = tq + sum(len(h[2]) - h[1] for h in hunks if (h[0] - 1 if h[1] else h[0]) <= tq)
                sb_, sn_ = deco_stack('b', tq), deco_stack('n', tn)
                if sb_ is None or sn_ is None:
                    unprove(max(a, 1))
                elif sb_ != sn_:
                    d = dn(lines[tq])
                    e = (d, tq) if d else enclosing(tq, indent(lines[tq]), True)
                    if e:
                        record(*e)
                    else:
                        unprove(max(a, 1))
        if brace:
            # the nearest code line before added[i] in the NEW file (added lines of the hunk, then the
            # base; comment lines stepped over): none, or at column 0 and opening nothing
            code = lambda x: x.strip() and not BRACE_NOTE.match(x)
            bq = next((lines[q] for q in range(min(start, len(lines) - 1), -1, -1) if code(lines[q])), None)
            top = lambda i: (lambda x: x is None or (indent(x) == 0 and not x.rstrip().endswith(('{', '(', '[', ',', '=', '=>', ':'))))(
                next((x for x in reversed(added[:i]) if code(x)), bq))
            # review of PR #143, B1, B3: the running bracket depth over the added lines of the hunk. A
            # line that closes a block, call or array the hunk did not open (an added }, ) or ], even a
            # lone one the main loop skips) makes that line and every later column-0 definition of the
            # hunk unproven
            closed, dep, hit = [], 0, False
            for x in added:
                _, dd, lo = brace_scan(x, (), lang == 'js')
                hit, dep = hit or dep + lo < 0, dep + dd
                closed.append(hit)
        if ks:
            # 8.10.1 (the shell fuzz): the same running depth for Perl, shell, Ruby and Lua (the line
            # scanner from the NEW state at each added line; a line it cannot count closes too). An
            # added `}` then `{` moves the base tail of a function into a new block
            closed, dep, hit = [], 0, False
            for k_, x in enumerate(added):
                if not hit:
                    _, dd, z, _ = ks_line(x, ks_kind, ks_at('n', c - 1 + k_), dep + 1)
                    hit = dd is None or z >= 0
                    dep += dd or 0
                closed.append(hit)
        # review r129: a new member must not take over existing lines (the tail of the method it
        # was inserted into, string text). The base line after the hunk (comments stepped over)
        # must not be deeper than the member, and the base line before it must end a member
        # (a close, a definition, a decorator, or a deeper body line): near(i). A Rust comment or
        # signature closer is skipped only when, in addition, the base line after the hunk is a
        # definition, a decorator, a close-only line or the end of the file: okat(i).
        # Accepted residual (ADR-0645 exception, Max 2026-11-26): a Rust raw string (r#"..."#) or
        # normal string that already holds fn-shaped lines on both sides of an insertion.
        nq = next((q for q in range(a - 1 + b if b > 0 else a, len(lines)) if lines[q].strip() and not (note and note.match(lines[q]))), None)
        nb = lines[nq] if nq is not None else None
        pq = next((q for q in range(min(start, len(lines) - 1), -1, -1) if lines[q].strip() and not (note and note.match(lines[q]))), None)
        pb = lines[pq] if pq is not None else None
        # 8.9.26 review B1: the nearest non-blank base lines around the hunk, comments included
        rq = next((q for q in range(a - 1 + b if b > 0 else a, len(lines)) if lines[q].strip()), None)
        lq = next((q for q in range(min(start, len(lines) - 1), -1, -1) if lines[q].strip()), None)
        ctx = (lines[lq] if lq is not None else None, lines[rq] if rq is not None else None, lines[:lq + 1] if lq is not None else [])
        ok = nb is None or bool(dn(nb) or deco(nb) or CLOSE_ONLY.match(nb))
        near = lambda i: (nb is None or indent(nb) <= i) and (pb is None or indent(pb) > i or bool(dn(pb) or deco(pb) or CLOSE_ONLY.match(pb)))
        okat = lambda i: rust and ok and near(i)
        # r129 final: the plain-member skip refuses only a previous line that opens text or a
        # bracket (a string start, an open paren); a field, a statement or a comment ends a member
        OPENS = re.compile(r'("""|\'\'\'|`|r#*"|"|[(\[{\\,=])\s*$')
        plain = lambda i: (nb is None or indent(nb) <= i) and (pb is None or indent(pb) > i or bool(dn(pb) or deco(pb) or CLOSE_ONLY.match(pb)) or not OPENS.search(pb))
        if not ok:
            note = None
        pe = -1
        for i, t in enumerate(added):
            if not t.strip():
                if py_str('n', c - 1 + i):
                    # 8.10.9 (yaadgaar #172.5): a blank line added inside a Python string that starts on a base
                    # line changes that string's value (one that starts in the hunk: its first line counts)
                    sb = py_n2b(py_start('n', c - 1 + i))
                    if sb is not None:
                        py_blank(sb)
                continue
            ind = indent(t)
            if pe >= 0 and i > pe:
                # 8.9.27: the proven item ended on added[pe]; a later deeper line is no part of it
                cur, pe = None, -1
            if cur is not None and ind > cur[0]:
                # the body of a new definition: a column-0 one is an addition;
                # a nested one already named its enclosing definition
                continue
            if cur is not None and cur[2] and ind == cur[0] and okat(cur[0]) and SIG_CLOSE.match(t) and parens(t) < 0:
                # 8.9.13 (yaadgaar #121): the closing line of the new definition's
                # multi-line signature (") -> T {") is part of that definition
                cur = (cur[0], cur[1], False) if opens_block(t) else None
                continue
            cur = None
            jst = py_start('n', c - 1 + i) if lang == 'py' and py_mid('n', c - 1 + i) else None
            # 8.9.33 (false-stop cut): a def-shaped line at column 0 too (`module runs ...` in a module
            # docstring): it starts inside a string or bracket, so it is no definition (was py_proven)
            if jst is not None and (py_str('n', c - 1 + i) if CLOSE_ONLY.match(t) else deco(t) or dn(t) or new_file_lines()[jst].lstrip().startswith('@')):
                # 8.9.32 (yaadgaar #170.1): a close-only line inside a Python string, or a decorator or
                # an indented def-shaped line inside a string or bracket, or any line of a multi-line
                # decorator, is a changed line of its statement (no new member, no skip). Review of PR
                # #150: when that statement starts on a base line, it names that statement's owner
                # (py_owner); a statement the hunk adds: the line's enclosing definition, as before
                sb = py_n2b(jst)
                e = py_owner(sb) if sb is not None else None
                if e:
                    record(*e)
                e0 = enclosing(start, 1, True) if not ind else None
                if e0:
                    # 8.9.33: a column-0 line: the column-0 definition before the hunk too (as 8.9.32)
                    record(*e0)
                for x in pending + notes + ([] if e else [i]):
                    an(x)
                pending, notes = [], []
                continue
            if lang != 'mk' and CLOSE_ONLY.match(t):
                # a line that only closes a block adds no behaviour; the lines it
                # moves in or out of a block are changed lines of their own
                if (ks and ks_at('n', c - 1 + i) != 'c') or (brace and (ml_open(c - 1 + i) or (ml_kind in ('cs', 'php') and closed[i]))):
                    # 8.10.1 (the JS fuzz): one inside a literal (template, string, heredoc text) changes
                    # that literal: a changed line. 8.10.9: in C# and PHP one that closes a block the hunk did
                    # not open (closed) keeps the 8.10.8 reading, a changed line of its owner (8.10.8 had no
                    # scan there; without it the sweep dropped the owner of a moved })
                    an(i)
                for x in notes:
                    an(x)
                pending, notes = [], []
                continue
            if deco(t):
                pending.append(i)
                continue
            if note and ind > 0 and note.match(t) and not t.rstrip().endswith('\\'):
                # 8.9.13: an indented comment above a plain new member of a container
                # belongs to that addition; anywhere else it counts as a changed line,
                # as before. A column-0 comment (a coding cookie, a pragma) always counts
                notes.append(i)
                continue
            d = dn(t)
            if d and ks and ks_at('n', c - 1 + i) != 'c':
                # 8.10.1 (the nix replay): a definition-shaped line inside a heredoc, POD, a long bracket or
                # a string (or where the scan is undecidable) is text of its statement: a changed line (the
                # re-add rule still records the base definitions of its name)
                for x in def_names(lang, t):
                    for n in by_name.get(x, []):
                        record(x, n)
                for x in pending + notes + [i]:
                    an(x)
                pending, notes = [], []
                continue
            if d:
                if ind == 0 and lang == 'py' and py_state('n', c - 1 + i) == PY_TOP:
                    py_shadow(t, max(a, 1))
                if not (lang == 'kw' and new_impl_block(added, i, *ctx, lambda _c=c, _i=i: new_file_lines()[:_c - 1 + _i])):
                    for x in def_names(lang, t):
                        for n in by_name.get(x, []):
                            # 8.9.32 (yaadgaar #170.1): a def-shaped base line inside a Python string or
                            # bracket is no definition of that name
                            if not py_mid('b', n):
                                record(x, n)
                if ind == 0 and rcheck:
                    # 8.9.27 (yaadgaar #159, #160): a column-0 Rust item is an addition only at top level in
                    # the NEW file and in the base (lexer: code, no open bracket), never a let, with clean
                    # #[...] lines above it, and when only blanks, one ; or a // comment follow its end in
                    # the hunk (rs_item_end). Inside a block: a body line of the base definition that owns
                    # the innermost open { at the insertion point (rs_owner). Anything else: unproven
                    # (fail closed). An item whose block runs
                    # past the hunk keeps the 8.9.26 answer; the state check after the hunk guards it
                    sn, sb = rs_state('n', c - 1 + i), rs_state('b', start + 1)
                    e, body = None, None
                    if sn == ((), None) and sb == ((), None):
                        if RS_DEF_ITEM.match(t) and all(rs_attr_line(added[x]) for x in pending):
                            e = rs_item_end(added, i)
                    elif sn[1] is None and sb[1] is None:
                        body = rs_owner(start + 1)
                    if body or e is None:
                        if body:
                            record(*body)
                        else:
                            unprove(max(a, 1))
                        for x in notes:
                            an(x)
                        pending, notes, cur = [], [], None
                        continue
                    pe = e
                elif ind == 0 and brace and (brace_line_bad(t, added[i + 1:], lang == 'js') or not top(i) or (closed[i] and not steal_none()) or ml_open(c - 1 + i)
                                             or brace_more(t, lang == 'js') or (pdepth('n', c - 1 + i) or 0) > 0):
                    # 8.9.27 (yaadgaar #160): no lexer; the cheap line rule (brace_line_bad), the nearest
                    # code line before it at column 0, opening nothing, and no block closed early above it.
                    # 8.9.30 (yaadgaar #164): and the NEW file before it is in code (ml_open).
                    # 8.10.1 (yaadgaar #162.2): and no code after its statement's end on the line (brace_more);
                    # (the JS fuzz) and the NEW file is not at a counted depth over 0 there (a nested function
                    # added at column 0 in an unformatted body)
                    unprove(max(a, 1))
                    for x in notes:
                        an(x)
                    pending, notes, cur = [], [], None
                    continue
                elif ind == 0 and ks:
                    # 8.10.1 (yaadgaar #168, #162.4): Perl, shell, Ruby, Lua (an addition with no guard
                    # before): a column-0 definition is an addition only when ks_item proves it whole and
                    # top-level, else unproven (it may take over the base tail of the body it sits in)
                    e = ks_item(i)
                    if e is None:
                        unprove(max(a, 1))
                        for x in notes:
                            an(x)
                        pending, notes, cur = [], [], None
                        continue
                    pe = e
                if ind > 0 and brace and ml_open(c - 1 + i):
                    # 8.9.30 (yaadgaar #164): an indented definition line inside a multi-line string (or
                    # an undecidable state) is unproven; the lines are still attributed as before
                    unprove(max(a, 1))
                if ind == 0 and lang == 'py' and not py_proven(i):
                    # 8.9.31 (yaadgaar #136): not proven whole and top-level, so it may take over base lines
                    # (the tail of the function it was inserted into): the hunk names the column-0 base
                    # definition that encloses it, when the base before and after the hunk agree on it
                    # (8.9.33: both owner searches step over lines inside a string or bracket, which end
                    # no block: a column-0 line of a multi-line string no longer hides the owner)
                    q = py_next(qa)
                    e = enclosing(start, 1, True)
                    if e and not (q is not None and indent(lines[q]) and enclosing(q, 1, True) != e):
                        record(*e)
                    else:
                        unprove(max(a, 1))
                    pending, notes, cur = [], [], None
                    continue
                if ind == 0:
                    skip = True
                    for x in notes:
                        an(x)
                else:
                    e = enclosing(start, ind)
                    # a plain new member of a class-like container is an addition;
                    # a decorated one, or a new nested container, changes the class
                    skip = (okat(ind) if notes else plain(ind)) and e is not None and bool(CONTAINER.match(lines[e[1]])) and not CONTAINER.match(t) and not pending and not (lang == 'kw' and re.match(r'^\s*(?:pub(?:\([^)]*\))?\s+)?type\b', t))
                    if not skip:
                        for x in pending + notes + [i]:
                            an(x)
                    else:
                        for x in notes:
                            if indent(added[x]) != ind:
                                an(x)
                pending, notes = [], []
                cur = (ind, skip, parens(t) > 0) if opens_block(t) else None
                continue
            for x in pending + notes + [i]:
                an(x)
            pending, notes = [], []
        for x in notes:
            an(x)
        if pending:
            nd = next_base_def(a - 1 + b if b > 0 else a)
            if nd:
                record(*nd)
            else:
                for x in pending:
                    an(x)
# 8.10.0 (yaadgaar #113, security review of the split): a dist skipped as generated still reports each top-level
# definition whose presence or body changed in that dist (the gen_view of the src at base and at tree), at the
# dist path, unless the src scan reports that definition at the src itself (path and name, never a same-named one
# of another file; 8.10.2: and the name is declared once in the src) and the dist keeps it (a definition added to
# or removed from a dist is always reported); a
# changed statement that declares nothing is unattributed at the dist; a view that does not build is unproven
# (fail closed, ADR-1575)
# 9.0.29 (yaadgaar #273): a definition a dist gains whose name has no word occurrence anywhere in the src at base
# (not a declaration, not a use, not a comment), and whose segment provably binds that one name (gen_one_binding),
# is still reported, and is also listed in src_new ({name, at}, the same at as its defs entry). The workflow clears such a finding only when the plan's allowed_additions.symbols
# names it (Max's ruling on #273); the program cannot see the plan. Every other gained definition is reported
# without a mark (a move between dists, a name the base uses: a shadowed global, a second declaration on a line).
# A dist finding is placed at its base line when the dist holds the definition at base (the line the src scan and
# changed_symbols cite), else at its tree line
src_names = {n for (n, at) in defs if at.startswith(esc(GEN_SRC) + ':')}
def gen_decl_counts(rev):
    # 8.10.2 (yaadgaar #113 PR4, review of the split): {name: count} of the column-0 declarations of the src at rev
    # (any region; a META block is comment lines), or None when there is no src
    sb = gen_blob(rev, GEN_SRC)
    if sb is None:
        return None
    c = {}
    for line in sb.decode('utf-8', 'surrogateescape').split('\n'):
        if line and line[0] not in ' \t' and not line.startswith('//'):
            for x in def_names('js', line):
                c[x] = c.get(x, 0) + 1
    return c
# 8.10.2 (#113 PR4): a dist finding is suppressed only for a name with exactly one column-0 declaration in the src at
# base and at tree: then the definition the src scan reported is the one the dist holds. Two same-named definitions
# (the seam stubs) can be swapped between the dists, so their dist findings always stand (fail closed)
gen_counts = [gen_decl_counts(base), gen_decl_counts(tree)] if gen_skipped else []
src_unique = {x for x in src_names if all(c is not None and c.get(x) == 1 for c in gen_counts)}
# 9.0.29 (#273): the src text at base, for the word check of a gained name; None (no src): no name is marked
_gen_base_src = gen_blob(base, GEN_SRC) if gen_skipped else None
_gen_base_txt = None if _gen_base_src is None else _gen_base_src.decode('utf-8', 'surrogateescape')
def gen_base_free(x):
    # no occurrence of x in the base src as a whole word (JS identifier chars: letters, digits, _ and $)
    return _gen_base_txt is not None and x != 'meta' and re.search(r'(?<![A-Za-z0-9_$])' + re.escape(x) + r'(?![A-Za-z0-9_$])', _gen_base_txt) is None
_GEN_DECL_KW = ('var', 'let', 'const', 'function', 'class')
_GEN_ASSIGN_OPS = ('>>>=', '**=', '<<=', '>>=', '&&=', '||=', '??=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '++', '--')
def gen_base_word(x):
    # x occurs as a whole word in the base src
    return _gen_base_txt is not None and re.search(r'(?<![A-Za-z0-9_$])' + re.escape(x) + r'(?![A-Za-z0-9_$])', _gen_base_txt) is not None
def gen_one_binding(text, x):
    # 9.0.29 (re-review R1 of #273): True only when the gained segment provably binds x and nothing else. The head is
    # [export] [async] function[*] x / class x / var|let|const x. Then, outside strings, templates and comments, at
    # bracket depth 0: no ',', no var/let/const/function/class, nothing after the statement ends (a ';', or the '}'
    # that closes a function or class body), and no line that starts at depth 0 (an indented line, or a line after a
    # block comment that holds a newline, that joins the segment; ASI). A bare '/' (regex or division), a newline in
    # a quote string, a bare CR, U+2028 or U+2029 (line ends to JS, as the src scan), or a segment that does not close
    # is undecidable: False (fail closed, never marked).
    # 9.0.29 (N1, Max's ruling "Block it"): at any depth, a bare identifier (no '.' before it) that is assigned (=, a
    # compound assignment, prefix or postfix ++ / --) and occurs as a word in the base src: False (a false stop on a
    # local shadow is accepted). An identifier right after var, let or const is declared, not assigned: a declaration
    # binds a new local (at depth 0 those keywords are refused above), so it never writes a name of the base
    if '\r' in text.replace('\r\n', '\n') or ' ' in text or ' ' in text:
        return False
    m = re.match(r'(?:export\s+)?(?:(?:async\s+)?function\s*\*?\s*|class\s+|(var|let|const)\s+)' + re.escape(x) + r'(?![A-Za-z0-9_$])', text)
    if not m:
        return False
    body = not m.group(1)
    i, n, depth, ended = m.end(), len(text), 0, False
    tpl = []  # one entry per open ${...}: the depth its } returns to
    line_start = False
    prev = ' '  # the last two significant characters before i (outside strings, templates and comments)
    decl = False  # the token before i is var, let or const: the identifier at i is declared there, not assigned
    def skip(k):
        # past whitespace and comments; None when a block comment does not close
        while k < n:
            if text[k] in ' \t\r\n':
                k += 1
            elif text.startswith('//', k):
                e = text.find('\n', k)
                k = n if e < 0 else e
            elif text.startswith('/*', k):
                e = text.find('*/', k + 2)
                if e < 0:
                    return None
                k = e + 2
            else:
                break
        return k
    def assigned(k):
        # the code at k (after an identifier) assigns it
        k = skip(k)
        if k is None:
            return True
        if any(text.startswith(op, k) for op in _GEN_ASSIGN_OPS):
            return True
        return text.startswith('=', k) and not text.startswith('==', k) and not text.startswith('=>', k)
    while i < n:
        c = text[i]
        if c == '\n':
            line_start = True
            i += 1
            continue
        if c in ' \t\r':
            i += 1
            continue
        if text.startswith('//', i):
            j = text.find('\n', i)
            i = n if j < 0 else j
            continue
        if text.startswith('/*', i):
            j = text.find('*/', i + 2)
            if j < 0:
                return False
            if '\n' in text[i:j]:
                line_start = True
            i = j + 2
            continue
        if line_start:
            line_start = False
            if depth == 0:
                return False
        if c == '/':
            return False
        if ended:
            return False
        if c in '\'"':
            j = i + 1
            while j < n and text[j] != c:
                if text[j] == '\n':
                    return False
                j += 2 if text[j] == '\\' else 1
            if j >= n:
                return False
            i = j + 1
            prev = (prev + c)[-2:]
            decl = False
            continue
        if c == '`' or (c == '}' and tpl and tpl[-1] == depth):
            # a template literal, or the rest of one after its ${...}
            if c == '}':
                tpl.pop()
            j = i + 1
            while j < n and text[j] != '`' and not text.startswith('${', j):
                j += 2 if text[j] == '\\' else 1
            if j >= n:
                return False
            decl = False
            if text[j] == '`':
                i = j + 1
                prev = (prev + '`')[-2:]
            else:
                tpl.append(depth)
                i = j + 2
                prev = (prev + '{')[-2:]
            continue
        if c in '([{':
            depth += 1
            i += 1
            prev = (prev + c)[-2:]
            decl = False
            continue
        if c in ')]}':
            depth -= 1
            if depth < 0:
                return False
            if depth == 0 and c == '}' and body and not tpl:
                ended = True
            i += 1
            prev = (prev + c)[-2:]
            decl = False
            continue
        if depth == 0 and not tpl and c == ',':
            return False
        if depth == 0 and not tpl and c == ';':
            ended = True
            i += 1
            prev = (prev + c)[-2:]
            decl = False
            continue
        if c.isalpha() or c in '_$':
            j = i
            while j < n and (text[j].isalnum() or text[j] in '_$'):
                j += 1
            w = text[i:j]
            if depth == 0 and not tpl and w in _GEN_DECL_KW:
                return False
            if not decl and prev[-1] != '.' and (prev in ('++', '--') or assigned(j)) and gen_base_word(w):
                return False
            decl = w in ('var', 'let', 'const')
            i = j
            prev = (prev + 'a')[-2:]
            continue
        decl = False
        i += 1
        prev = (prev + c)[-2:]
    return depth == 0 and not tpl and (ended or not body)
src_new = []
for path in gen_skipped:
    name = GEN_DISTS[path][0]
    seg = []
    for rev in (base, tree):
        sb = gen_blob(rev, GEN_SRC)
        v = None if sb is None else gen_view(sb.decode('utf-8', 'surrogateescape'), name, list(GEN_DISTS.values()))
        seg.append(None if v is None else gen_segments(v))
    if None in seg:
        unproven.add(esc(path) + ':1')
        continue
    (nb, ab), (nt, at_) = seg
    for x in sorted(set(nb) | set(nt)):
        if nb.get(x, (None,))[0] == nt.get(x, (None,))[0] or (x in src_unique and x in nb and x in nt):
            continue
        _, first, last = nb.get(x) or nt[x]
        defs[(x, esc(path) + ':' + str(first))] = last
        if x in nt and x not in nb and gen_base_free(x) and gen_one_binding(nt[x][0], x):
            src_new.append({'name': x, 'at': esc(path) + ':' + str(first)})
    tb, tt = [t for t, _ in ab], [t for t, _ in at_]
    for t, first in at_:
        if tb.count(t) < tt.count(t):
            unattributed.add(esc(path) + ':' + str(first))
    for t, first in ab:
        if tt.count(t) < tb.count(t):
            unattributed.add(esc(path) + ':' + str(first))
o = {
    'defs': [{'name': n, 'at': at, 'end': e} for (n, at), e in sorted(defs.items(), key=lambda x: (x[0][1], x[0][0]))],
    'excluded': paged('excluded', sorted(excluded)),
    'unclassified': paged('unclassified', sorted(unclassified)),
    'unattributed': paged('unattributed', sorted(unattributed)),
    'unproven': paged('unproven', sorted(unproven)),
    'src_new': sorted(src_new, key=lambda d: (d['at'], d['name'])),
}
o['generated'] = paged('generated', sorted(generated))
o['program'] = _PROG
o['digest'] = hashlib.sha256(json.dumps(o, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')).hexdigest()
print(json.dumps(o, sort_keys=True, ensure_ascii=False))
