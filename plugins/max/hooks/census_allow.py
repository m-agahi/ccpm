#!/usr/bin/env python3
# ccpmcwf 8.9.28 (yaadgaar #163, ADR-1525): a PreToolUse hook on Bash. It allows exactly one command, the gate tool
# census that the engine builds (progCmd("gate_tools", [repo, AUDIT_IMAGE]) in src/build-engine.js):
#   sha256sum -- '<root>/scripts/gate_tools.py' && python3 -I '<root>/scripts/gate_tools.py' '<repo>' '<AUDIT_IMAGE>'
# <root> is this plugin's own install dir. It must be CLAUDE_PLUGIN_ROOT and the parent of this file's dir (realpath).
# The command must equal the expected string byte for byte. For any other input, and on any error, the hook prints
# nothing and exits 0: Claude Code then decides as if no hook ran. It never denies, never exits 2, never changes the
# input. Stdlib only. Tests: tests/v8928_census_hook.test.mjs (parity with the engine's command and pins).
import hashlib
import json
import os
import stat
import sys

# Pinned to the engine: the test checks both against src/ and workflows/build-engine.js
AUDIT_IMAGE = "docker.io/openfantasy/audit-lab@sha256:cc0d88ecfa9c70ab81be01331f05ca822db0f197d212de63c571add7aaceb66b"
GATE_TOOLS_SHA256 = "3f492577b49ecbebe80130029573b66faa9f137f717a0e933f0f26a71ee4cee6"
REASON = "ccpmcwf census (exact command)"
PREFIX = "sha256sum -- '"
TOOL_INPUT_KEYS = frozenset(("command", "description", "timeout"))
# keys allowed only with the value exactly False (JSON false; not 0, "", null)
TOOL_INPUT_FALSE_KEYS = frozenset(("run_in_background", "dangerouslyDisableSandbox"))


# the engine's shQuote
def shq(s):
    return "'" + s.replace("'", "'\\''") + "'"


def expected(root, repo, image=AUDIT_IMAGE):
    f = shq(root + "/scripts/gate_tools.py")
    return "sha256sum -- " + f + " && python3 -I " + f + " " + shq(repo) + " " + shq(image)


def plain_path(p):
    # absolute; no quote, backslash, NUL, C0 or C1 control char, DEL
    return isinstance(p, str) and p.startswith("/") and not any(c in p for c in "'\\") and all(0x20 <= ord(c) and not 0x7F <= ord(c) <= 0x9F for c in p)


def under(repo, d):
    # repo is d or an ancestor of d (both canonical)
    return isinstance(d, str) and d != "" and (d == repo or d.startswith(repo.rstrip("/") + "/"))


def canon(p):
    return os.path.realpath(p) if isinstance(p, str) and p.startswith("/") else None


def decide(data, env):
    if not isinstance(data, dict) or data.get("tool_name") != "Bash":
        return False
    ti = data.get("tool_input")
    if not isinstance(ti, dict):
        return False
    # 8.9.29 (yaadgaar #165): a key Claude Code may add later (or a hidden one such as _simulatedSedEdit) gets no allow
    if not all(k in TOOL_INPUT_KEYS or (k in TOOL_INPUT_FALSE_KEYS and v is False) for k, v in ti.items()):
        return False
    cmd = ti.get("command")
    if not isinstance(cmd, str) or not cmd.startswith(PREFIX):
        return False
    if ti.get("dangerouslyDisableSandbox"):
        return False
    here = os.path.dirname(os.path.realpath(__file__))
    root = os.path.dirname(here)
    env_root = env.get("CLAUDE_PLUGIN_ROOT")
    if not isinstance(env_root, str) or not env_root.startswith("/") or os.path.realpath(env_root) != root:
        return False
    if not plain_path(root) or os.path.basename(here) != "hooks":
        return False
    sdir = os.path.join(root, "scripts")
    gt = os.path.join(sdir, "gate_tools.py")
    if os.path.realpath(sdir) != sdir or not stat.S_ISDIR(os.lstat(sdir).st_mode):
        return False
    if not stat.S_ISREG(os.lstat(gt).st_mode):
        return False
    with open(gt, "rb") as fh:
        if hashlib.sha256(fh.read()).hexdigest() != GATE_TOOLS_SHA256:
            return False
    # the repo is the one argument the hook cannot know; it is cut from the command, then the whole string is rebuilt
    head = expected(root, "", AUDIT_IMAGE)
    pre, tail = head.split("''", 1)
    if not cmd.startswith(pre + "'") or not cmd.endswith("'" + tail):
        return False
    repo = cmd[len(pre) + 1 : len(cmd) - len(tail) - 1]
    if not plain_path(repo) or repo == "/" or repo.endswith("/") or os.path.realpath(repo) != repo:
        return False
    if not stat.S_ISDIR(os.lstat(repo).st_mode) or not os.path.lexists(os.path.join(repo, ".git")):
        return False
    if not (under(repo, canon(data.get("cwd"))) or under(repo, canon(env.get("CLAUDE_PROJECT_DIR")))):
        return False
    return cmd == expected(root, repo, AUDIT_IMAGE)


def main():
    try:
        data = json.loads(sys.stdin.read())
        if decide(data, os.environ):
            sys.stdout.write(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow", "permissionDecisionReason": REASON}}) + "\n")
    except BaseException:
        pass
    sys.exit(0)


if __name__ == "__main__":
    main()
