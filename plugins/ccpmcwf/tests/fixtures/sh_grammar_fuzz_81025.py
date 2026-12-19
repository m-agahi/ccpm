# ccpmcwf 8.10.25 (yaadgaar #213): the fuzz driver of v81025_sh_c_hooks.test.mjs. stdin: hasher.py's SH_GRAMMAR block.
import random, re, sys, json
GRAMMAR = sys.stdin.read()
ns = {'re': re}
exec(GRAMMAR, ns)
sh_parse, ShRefuse = ns['sh_parse'], ns['ShRefuse']
rnd = random.Random(213)
SAFE_CMDS = ['git status', 'git log -1', 'echo hi', 'echo "a b"', "echo 'a;b|c'", 'true', 'exit 0', '[ -z "$v" ]', 'test -n x', 'buf lint >/dev/null', 'git describe 2>/dev/null']
SEPS = ['; ', ' && ', ' || ', '\n']
# refused constructs, each spliced where the shell acts on it (a command, or an unquoted word)
REFUSED_CMD = ['. x', 'source x', 'eval x', '$v x', '$(echo git) x', 'for a in b; do echo; done', 'while true; do echo; done',
               'until x; do y; done', 'case a in a) b;; esac', '{ echo; }', 'f() { echo; }', '(echo)', 'cd x', 'set -e', 'export a=1',
               'trap x EXIT', 'alias a=b', 'read v', 'unset v', 'shift', 'command ls', 'builtin echo', 'exec', 'exec echo', 'local a', 'declare a',
               'printf x', 'let a=1', 'ulimit -n 1', 'umask 0', 'hash ls', 'type ls', 'wait', 'kill 1', 'jobs', 'bg', 'fg', 'select a in b; do c; done',
               'function f { echo; }', '! echo', '[[ a ]]', 'time ls', 'coproc ls', 'A=1 git status', 'PATH=/x', 'IFS=x', 'getopts a b', 'mapfile a', 'exec -a x git status', 'exec -c git status', 'exec -- git status', 'exec "-l" git status']
REFUSED_TAIL = [' | head', ' &', ' > out', ' >> /dev/null', ' < x', ' <<EOF', ' 2>&1', ' &> /dev/null', ' >| /dev/null', ' $(echo x)', ' $HOME',
                ' $1', ' $@', ' ${a:-b}', ' $((1))', " $'x'", ' *.py', ' a?', ' [ab]', ' ~/x', ' a{b,c}', ' \\x', ' `ls`', ' "$(ls)"', ' "`ls`"', ' # c',
                ' "${x}y$(z)"', ';;']
def payload(k):
    return rnd.choice(SEPS).join(rnd.choice(SAFE_CMDS) for _ in range(k))
fails = []
assigned = 'v=$(git describe); '
for n in range(4000):
    pre, post = payload(rnd.randint(0, 3)), payload(rnd.randint(0, 3))
    if rnd.random() < 0.5:
        bad = rnd.choice(REFUSED_CMD)
        parts = [p for p in (pre, bad, post) if p]
        s = assigned + rnd.choice(SEPS).join(parts)
    else:
        bad = rnd.choice(REFUSED_TAIL)
        s = assigned + (pre + rnd.choice(SEPS) if pre else '') + rnd.choice(SAFE_CMDS) + bad + (rnd.choice(SEPS) + post if post else '')
    try:
        cmds = sh_parse(s)
    except ShRefuse:
        continue
    fails.append(s)
# random text: only ShRefuse or a parse, never another exception
ALPHA = 'ab =$(){}[]|;&<>\'"\x60\\*?~!#\n\t0129-./'
crashes = []
for n in range(20000):
    s = ''.join(rnd.choice(ALPHA) for _ in range(rnd.randint(0, 40)))
    try:
        sh_parse(s)
    except ShRefuse:
        pass
    except Exception as e:
        crashes.append((repr(s), repr(e)))
# deep nesting stays a refusal
try:
    sh_parse('v=' + '$(' * 500 + 'git status' + ')' * 500)
except ShRefuse:
    pass
except Exception as e:
    crashes.append(('deep', repr(e)))
print(json.dumps({'fails': fails[:5], 'nfails': len(fails), 'crashes': crashes[:5], 'ncrashes': len(crashes)}))
