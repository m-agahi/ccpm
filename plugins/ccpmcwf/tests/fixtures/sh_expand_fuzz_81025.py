# ccpmcwf 8.10.25 (yaadgaar #213, fourth security review): the expansion-aware fuzz of v81025_sh_c_hooks.test.mjs.
# stdin: hasher.py's SH_GRAMMAR block. argv: <hasher.py> <real git> <stub bin for the hasher> <scratch home> <real sh>.
# Each generated payload must pass the full hasher (suspicious []); it then runs under the real sh in the repo, which
# holds planted files named like selectors and options, with stub git (describe prints a tag) and stub buf (records
# its argv). The recorded buf argvs must equal the model: the parsed words with each variable replaced by the tag.
import json, os, random, re, subprocess, sys

GRAMMAR = sys.stdin.read()
ns = {'re': re}
exec(GRAMMAR, ns)
sh_parse, ShRefuse = ns['sh_parse'], ns['ShRefuse']
hasher, real_git, hbin, home, real_sh = sys.argv[1:6]
rnd = random.Random(2131)

wt = os.path.join(home, 'repo')
scratch = os.path.join(home, 'scratch')
stub = os.path.join(home, 'stub')
for d in (wt, scratch, stub):
    os.makedirs(d)
G = [real_git, '-C', wt]
env_git = {'PATH': hbin, 'HOME': home, 'GIT_CONFIG_NOSYSTEM': '1'}
def git(*a):
    subprocess.run(G + list(a), check=True, capture_output=True, env=env_git)
git('init', '-q')
for k, v in (('user.email', 't@e'), ('user.name', 't'), ('commit.gpgsign', 'false'), ('tag.gpgsign', 'false')):
    git('config', k, v)
with open(os.path.join(wt, 'buf.yaml'), 'w') as fh:
    fh.write('version: v2\n')
# planted names: a selector with a subdir, an option, a glob character
for name in ('v1.0.0 --config=evil.yaml', 'v1.0.0,subdir=nope', 'evil.yaml', '*', '-e'):
    with open(os.path.join(wt, name), 'w') as fh:
        fh.write('version: v2\nplugins:\n  - plugin: x\n')
git('add', '-A')
git('commit', '-qm', 'b')
git('tag', 'v1.0.0')

LOG = os.path.join(home, 'buf.log')
with open(os.path.join(stub, 'git'), 'w') as fh:
    fh.write('#!' + real_sh + '\nif [ "$1" = describe ]; then printf "%s\\n" "$TAGOUT"; fi\nexit 0\n')
with open(os.path.join(stub, 'buf'), 'w') as fh:
    fh.write('#!' + real_sh + '\nfor a in "$@"; do printf "%s\\001" "$a"; done >> "$LOG"\nprintf "\\002" >> "$LOG"\nexit 0\n')
for n in ('git', 'buf'):
    os.chmod(os.path.join(stub, n), 0o755)

FLAGS = ['--tags', '--abbrev=0', '--match="v*"', '--exclude=rc', '--exact-match']
def payload():
    fl = ' '.join(f for f in FLAGS if rnd.random() < 0.5)
    assign = rnd.choice(['p=$(git describe %s 2>/dev/null)', 'p="$(git describe %s)"', 'p=$(git describe %s)']) % fl
    guard = rnd.choice(['', 'if [ -z "$p" ]; then echo "no tag (git fetch --tags) | x; y"; exit 1; fi',
                        '[ -n "$p" ] || exit 1', 'test "$p" != "v0"', 'if [ "$p" = "v0" ]; then exit 3; elif [ -z "$p" ]; then exit 1; else echo ok; fi'])
    bufs = ['buf lint', 'buf lint --error-format=json', 'buf breaking --against ".git#tag=$p"', 'buf breaking --against ".git#tag=${p}"',
            'buf breaking --against=.git#tag=v1.0.0', 'buf breaking --against .git#tag=v1.0.0 --exclude-imports', 'buf lint --error-format text',
            'git status', 'echo "a b * ; c (d)"']
    cmds = [rnd.choice(bufs) for _ in range(rnd.randint(1, 3))]
    if rnd.random() < 0.5:
        cmds[-1] = 'exec ' + cmds[-1] if cmds[-1].startswith('buf') else cmds[-1]
    body = assign + rnd.choice(['; ', '\n']) + (guard + '; ' if guard else '')
    return body + rnd.choice(['; ', ' && ', '\n']).join(cmds)

def text(w, tag):
    return ''.join(tag if p[0] == 'var' else p[1] for p in w)

out = {'accepted': 0, 'grammar_refused': [], 'hasher_refused': [], 'mismatches': []}
seen = set()
tries = 0
while out['accepted'] < 120 and tries < 600:
    tries += 1
    s = payload()
    if s in seen:
        continue
    seen.add(s)
    try:
        cmds = sh_parse(s)
    except ShRefuse as e:
        out['grammar_refused'].append([s, str(e)])
        continue
    # the full hasher, the payload committed at HEAD
    with open(os.path.join(wt, '.pre-commit-config.yaml'), 'w') as fh:
        fh.write('repos:\n  - repo: local\n    hooks:\n      - id: h\n        name: h\n        entry: ' + json.dumps("sh -c '" + s + "'") + '\n        language: system\n        pass_filenames: false\n')
    git('add', '-A')
    git('commit', '-qm', 'c')
    r = subprocess.run([sys.executable, '-I', hasher, wt, '[]', '', scratch], capture_output=True, text=True, env=env_git)
    if r.returncode != 0:
        out['hasher_refused'].append([s, r.stderr[-300:]])
        continue
    bad = json.loads(r.stdout)['hashes']['suspicious']
    if bad:
        out['hasher_refused'].append([s, bad])
        continue
    out['accepted'] += 1
    for tag in ('v1.0.0', 'v2.3.4-1-gabc1234'):
        # the stub records "$@" (argv after argv[0])
        model = [[text(w, tag) for w in c[1:]] for c in cmds if text(c[0], tag) == 'buf']
        if os.path.exists(LOG):
            os.unlink(LOG)
        subprocess.run([real_sh, '-c', s], cwd=wt, env={'PATH': stub, 'LOG': LOG, 'TAGOUT': tag}, capture_output=True)
        got = []
        if os.path.exists(LOG):
            raw = open(LOG, 'rb').read().decode()
            got = [[a for a in rec.split('\x01')[:-1]] for rec in raw.split('\x02')[:-1]]
        if got != model:
            out['mismatches'].append([s, tag, model, got])
print(json.dumps(out))
