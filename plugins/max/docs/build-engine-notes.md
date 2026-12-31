# build-engine.js: design notes and history

Fleet 5.0.10 (ledger 2031) moved these comments out of `workflows/build-engine.js` to keep the
workflow under its size budget (ADR-1189: at most 480000 bytes; Claude Code skips a workflow over
524288 bytes). The code did not change: the workflow with and without these comments minifies to
the same bytes.

Each entry is one comment block of the 5.0.9 workflow, verbatim, in file order. The heading names
the declaration the block sat before (top level) or in (inside a function), and its line in 5.0.9
(`git show fleet/v5.0.9:plugins/max/workflows/build-engine.js`). Where the rule is not
obvious from the code, the workflow keeps a one-line comment that states it. Section dividers and
the `*_BEGIN` / `*_END` markers stay in the workflow.

Fleet 7.0.0 (yaadgaar #699) retired the yadgar ledger: every project's tasks live in yaadgaar. The
entries of the code it deleted (`WRITER_AGENT`, `ledgerReadPrompt`, `ledgerFor`,
`ledgerToolNeeded`, `writeBodies`, `ledgerRead` and the yadgar ledger part of `writeBack`) are
gone from this file. The entries below that still name the yadgar ledger (`LEDGER_TOOLS`,
`ledgerAdapter`, `ledgerProblem`, `rereadBrief`, `writeBack`) are 5.0.9 history: since 7.0.0
`LEDGER_TOOLS` holds `mcp__yaadgaar__read_task` only, `ledgerAdapter` never returns `yadgar`, a
legacy `ledger` source is never read or written, and the yaadgaar write-back runs for every
`<owner>/<repo>` project.

### `before ROLES` (5.0.9 line 26)

```text
5.0.0 (R1, ledger 1999): the role prompts ship as plugins/max/roles/<role>.md
```

### `before TIERS` (5.0.9 line 39)

```text
Model tiers come from each role file's first "DISPATCH: model=<tier>
(fallback=<tier> ...)" line, which gen.mjs copies into ROLE_DISPATCH next to
the file's ROLE_SHA256 pin. No hand-written role->model map and no default
tier: a role with no usable DISPATCH line stops the run in preflight.
```

### `before INFRA_TIER` (5.0.9 line 44)

```text
4.0.0 (1990): the model of each infra agent, by label prefix; the first
matching prefix wins. haiku: read-only steps whose output a program digest
checks. sonnet: long bodies or chunks (intake, hasher maps, plan-ref load
and commit, the park), the steps that write, push, classify a push or run
hooks, the workspace setup (its default_branch and base_ref are not
digest-checked and feed the IaC gate's diff base), the pre-commit hook ids
(they feed the auto gate G2), and every label the plan did not name. A
label with no entry stops the run (no default tier).
```

### `in INFRA_TIER` (5.0.9 line 54)

```text
5.0.0 (R1): probe mode's role-read check (one sha256sum and one Read)
```

### `in INFRA_TIER` (5.0.9 line 69)

```text
the plan's tier for S5's throwaway test DB steps (ledger 1981)
```

### `in INFRA_TIER` (5.0.9 line 92)

```text
4.0.0 (1987): the freeze ref write
```

### `in INFRA_TIER` (5.0.9 line 94)

```text
5.0.7 (ledger 2020): the changed keys of the on-disk hasher maps (it
routes, so the hasher's tier)
```

### `in INFRA_TIER` (5.0.9 line 97)

```text
5.0.6 (ledger 2019): the per-role build dirs (reset; clean at teardown)
```

### `in INFRA_TIER` (5.0.9 line 99)

```text
5.0.8 (ledger 2030): the GitHub command of a repo
```

### `before RELAY_RETRY_MODEL` (5.0.9 line 103)

```text
A haiku PATH check whose relay is broken runs once more on this tier.
```

### `before HASH_MAPS` (5.0.9 line 106)

```text
"ignored": ignored files outside tool caches (inside venvs only startup hooks,
egg-links and dist-info/egg-info entry_points.txt). 5.0.7 (ledger 2020): the
hasher writes every map to disk and relays {count, sha256, file}; the script
keeps MAP_ALL ("<sha256>/<count>") per map, plus the inline keys: the
ignored SETTINGS_LOCAL, the git core.hooksPath and fleetref:* entries.
```

### `before FLEET_VERSION` (5.0.9 line 112)

```text
The plugin version this script ships with (bumped every release; since
4.0.0, 1993, the shipped programs are read from its plugin cache directory
only; since 5.0.0, R1, the role files too).
```

### `before RELOAD_HINT` (5.0.9 line 117)

```text
A session keeps the plugin version it started with; a mismatch after an
update usually means this script is the stale one.
```

### `before REQUIRED_ON_OK` (5.0.9 line 121)

```text
Keys each role must return when status is "ok" (checked with `key in obj`;
null or empty values are allowed). A missing key is contract drift. A
required key whose role schema types it as array, object or boolean must
also have that JS type (null only where the schema allows it); a wrong type
is contract drift too ("contract drift: <role> <key> type").
```

### `before CHANGE_KINDS` (5.0.9 line 138)

```text
4.0.0 (1991): the planner's kind of change; confirm "default" builds without
Max only for bug_fix with new_behaviour false (both checked by the intent judge)
```

### `before OBLIGATION_KINDS` (5.0.9 line 151)

```text
Repo obligations (2.0.3): push and CI rules the plan names for the coder.
```

### `before CMD_TOKEN_RE` (5.0.9 line 153)

```text
Commands from the plan (test_cmd, check_cmd) come from a model that reads
untrusted ticket text. The workflow script never runs either one. They are
allowlisted here, shown to Max verbatim in the confirmation and sealed in
the plan ref; roles run test_cmd, and the code judge may run a check_cmd.
A command token is plain: no shell metacharacter, no quote, no glob, no
whitespace other than the single separating space or tab.
```

### `before FORBIDDEN_WORD_RE` (5.0.9 line 161)

```text
Checked anywhere in a command, case-insensitively.
```

### `before TEST_ENV_ALLOWED` (5.0.9 line 163)

```text
test_cmd.env: only these names, never anything the planner invents.
```

### `before SCRIPT_ROOTS` (5.0.9 line 167)

```text
A check_cmd script lives under one of these top-level dirs, never inside a
venv, dependency or VCS dir, and is never an interpreter or package manager.
```

### `before WORD_RE` (5.0.9 line 173)

```text
test_cmd arguments after the runner: deny by default. A plain word (for
-k/-m expressions, -run patterns and cargo test names).
```

### `before TEST_CMD_CHARS_RE` (5.0.9 line 176)

```text
Every character a test_cmd may hold, checked on the whole raw command before
any tokenizing: the shell splits on characters a regex \s does not match
(tab, \v, \f, \r, NBSP, ...), so nothing else is let through. Parens are
valid only inside a quoted -k/-m expression; the token checks enforce that.
```

### `before TEST_CMD_BAD_WORDS` (5.0.9 line 183)

```text
test_cmd tokens after the runner prefix: never one of these subcommands.
```

### `before SYMBOL_RE` (5.0.9 line 185)

```text
Caller coverage (2.1.6, ledger 1955): a changed symbol is a bare
identifier; it reaches a command line, so nothing else is let through.
```

### `before MAX_SYMBOL_HITS` (5.0.9 line 190)

```text
More grep hits than this for one symbol: the plan cannot model them all.
```

### `before PLAN_PATH_CHARS_RE` (5.0.9 line 201)

```text
The plan doc's path, character by character (2.1.6): it reaches git and shell commands.
```

### `before STOP_GATES` (5.0.9 line 203)

```text
stop_gate values: which gate ended a stopped run (null when none applies).
```

### `before RESUME_NEXT` (5.0.9 line 205)

```text
Run-state milestones, in order, and the step a resumed build runs next.
```

### `before CONFIRMS` (5.0.9 line 207)

```text
4.0.0 (1991, ADR-1186): "default" runs the auto gates only for an eligible
plan (declared bug_fix, no new behaviour, no IaC path, no relaxed re-plan,
a task id with project), else it asks as "ask" does
```

### `before MAX_REVIEWS` (5.0.9 line 211)

```text
Review (2.1.0): at most one review round after the first.
```

### `before GATE_PATH_RE` (5.0.9 line 215)

```text
A changed path that names a gate, hook, validator, policy, auth rule, check
or CI file triggers the non-weakening sweep (as does pr-review touches_gate).
```

### `before PRECOMMIT_CMD_RE` (5.0.9 line 218)

```text
confirm "auto" G2: the only check_cmd shape the auto gate accepts.
```

### `before FENCE_COMMAND_RE` (5.0.9 line 220)

```text
confirm "auto" G3 scope fence over every planned path and command.
```

### `before LEDGER_PROJECT_RE` (5.0.9 line 225)

```text
A yadgar project id the body slug is built from, and the ledger's title limit (D12).
```

### `before SHORT_PATH_MAX_DIFF` (5.0.9 line 231)

```text
4.0.0 (1991): a sealed est_diff_lines below this, with new_behaviour false,
takes the short path (one test writer for every criterion; every gate kept)
```

### `before MODES` (5.0.9 line 235)

```text
5.0.0: probe runs the preflight only (scripts and role files hashed, PATH
check) and one role-read check (PROBE_READ_ROLE)
```

### `before NONCE_RE` (5.0.9 line 240)

```text
args.run_nonce: a fresh value per invocation (the skill uses `date +%s%N`).
```

### `before PLAN_REF_NAME_RE` (5.0.9 line 245)

```text
The sealed plan ref is an annotated tag object at refs/fleet/<task id>/plan
(local only, never pushed); earlier ones are kept as plan-<n>.
```

### `before SOURCE_KINDS` (5.0.9 line 248)

```text
"ledger" is the yadgar task ledger (L<N>); "yaadgaar" is the yaadgaar
gateway ledger that projects whose id starts with yadgarhq/ use (ADR-0994).
```

### `before ID_KINDS` (5.0.9 line 252)

```text
Sources whose ref names the task, in priority order, for the task id.
```

### `before FORBIDDEN_COMMENT_RE` (5.0.9 line 256)

```text
A comment line that starts with one of these words triggers a terraform
bot on the PR or issue. The script never posts such a comment.
```

### `before HELD_OUT_NOT_RUN` (5.0.9 line 262)

```text
The fleet runs no held-out examples and no mutation/coverage/scanner gates
yet. Judges get these explicit not_run markers, never an empty list: a judge
must not read a missing gate as a passing one (fail-closed).
```

### `before HELD_OUT_KEY` (5.0.9 line 267)

```text
The planner may emit these. They must never reach another role.
```

### `before RUNNER_CONFIG_FILES` (5.0.9 line 270)

```text
Test-runner config the hasher freezes, in addition to every criterion test
file. Whole files, matched on basename anywhere in the tree (tracked, or
untracked and not ignored):
Found by walking the filesystem (not git ls-files), so a config file that an
ignore rule hides is still hashed. The walk skips .git, .claude/worktrees and
the dependency dirs in WALK_SKIP_DIRS, plus each tool cache dir in
CACHE_SKIP_DIRS that git ignores (by an outside rule or its own '*'
.gitignore). A skipped cache dir is still scanned: a runner-config file (or a
pyproject.toml/package.json) inside one goes on the suspicious list.
```

### `before SUSPICIOUS_PREFIXES` (5.0.9 line 301)

```text
The hasher's descriptive suspicious-list entries (other entries are odd path
names): runner config in a skipped cache dir, and bytecode (*.pyc/*.pyo)
named after a frozen test module or conftest, found anywhere the walk or a
cache scan reaches.
```

### `before SYMLINK_RULE` (5.0.9 line 307)

```text
Ignore rules are frozen too: hiding a new config file behind an ignore rule
changes one of these keys. A .gitignore is hashed in the files map when
git can read its rules: every one `git ls-files -z --cached --others
--exclude-standard -- ':(glob)**/.gitignore' .gitignore` lists (tracked, or
untracked and not ignored), plus every walked one whose directory no
outside rule ignores (so a .gitignore that ignores itself still counts). A
.gitignore inside an ignored dir is not hashed: git never reads it, and
tools rewrite them (.ruff_cache/.gitignore on every commit). Also hashed: the worktree's info/exclude (git rev-parse --git-path
info/exclude, the common dir for a linked worktree) and the global
core.excludesFile in the git map.
The hasher returns four separate maps (files, sections, git, symlinks), so
a real file name can never mask a synthetic key, plus a suspicious list of
walked paths with ':' or '#' in a component and runner config found inside a
skipped cache dir; a non-empty list is a violation.
Every symlink the walk meets (file or directory, outside the skipped dirs) is
frozen in the symlinks map as <path> = its readlink target. Links are never followed,
so adding or retargeting one is a change.
```

### `before RUNNER_CONFIG_SECTIONS` (5.0.9 line 332)

```text
Sections of files that are NOT hashed whole (dependencies stay editable).
Each section is canonicalised (sorted keys, compact JSON) and hashed under a
synthetic key "<path>#<section>". A section that does not exist hashes as
"ABSENT", so adding one later is a change.
```

### `before STR` (5.0.9 line 352)

```text
The hasher runs this program verbatim. It is deterministic, so two hasher
runs over the same tree return the same map. The comparison happens in this
script, never in an agent.
program: scripts/hasher.py (PROGRAM_SHA256 holds its sha256)
```

### `before STR` (5.0.9 line 358)

```text
The check_cmd script check. Args: worktree, paths JSON. A path is ok when
git tracks it, it is a regular file and not a symlink, and its realpath
stays under the same top-level script root inside the worktree. It reads
metadata only and never runs the script. Prints {<path>: {ok, reason}}.
program: scripts/script_check.py (PROGRAM_SHA256 holds its sha256)
```

### `before ANY_ITEM` (5.0.9 line 369)

```text
Array items whose shape the role files own: a path, a symbol name or a
finding object. Typed loosely; the array itself is what the gates rely on.
```

### `before AUDIT_FINDINGS` (5.0.9 line 380)

```text
plan-audit findings may name the changed symbol they are about (3.0.0): the
:audit-fix round must keep every named symbol in its caller map.
```

### `before ROLE_FILE_PROP` (5.0.9 line 408)

```text
5.0.0 (R1): the role file a role agent read: its name and the sha256sum
line's hex; the script checks both (roleFileProblem)
```

### `before withShared` (5.0.9 line 411)

```text
5.0.0 (R3): the role schema plus the shared file the role reads after its
role file (SHARED_FOR), {name, sha256}; sharedFileProblem checks it
```

### `before ROLE_READ_SCHEMA` (5.0.9 line 416)

```text
probe mode's role-read agent
```

### `in roleSchema` (5.0.9 line 426)

```text
5.0.0 (R1): role_file is required on every status; null fits the schema
(a failed agent may not have read the file) and fails roleFileProblem
```

### `in roleSchema` (5.0.9 line 435)

```text
5.0.0 (R2, R3): optional notes for a memory tool, if the caller has one;
never required, null accepted (PR #48: a null never stops a build)
```

### `in SCHEMAS` (5.0.9 line 451)

```text
4.0.0 (1980): test_args, cargo and go only; validated by the script
```

### `in SCHEMAS` (5.0.9 line 488)

```text
stripped on receipt (HELD_OUT_KEY); typed so the schema can require it
```

### `in SCHEMAS` (5.0.9 line 492)

```text
every occurrence of each existing function, guard or symbol the plan
changes: "<path>:<line>", mapped to a criterion id or a dont_care reason
```

### `in SCHEMAS` (5.0.9 line 523)

```text
4.0.3: the short path splits tests by covers (a string); the item stays a string or an object
```

### `in SCHEMAS` (5.0.9 line 540)

```text
5.0.0 (R3): optional work the coder saw and left; passed through to
the run result, never written to a ledger
```

### `in SCHEMAS` (5.0.9 line 587)

```text
4.0.0 (1991): the judge's check of the planner's change_kind and
new_behaviour, with a verbatim quote from the task
```

### `in SCHEMAS` (5.0.9 line 607)

```text
4.0.3: the weakening summary reads shipped_refuses/new_refuses with ===; null: no measured verdict (broken instrument)
```

### `before STRICT` (5.0.9 line 613)

```text
4.0.0 (1984): every REQUIRED_ON_OK key is in the role schema's `required`
on every status, its type (and enum) widened with null: a needs_human or
failed result sets each key it has no value for to null. STRICT keeps the
frozen property; on ok a value must match it (driftOf). Widened copies
only: the shared type constants stay as they are.
```

### `before PROGRAM_PROP` (5.0.9 line 636)

```text
4.0.0 (1993): the self-hash every shipped program prints
```

### `before PROGRAM_OUTPUT` (5.0.9 line 638)

```text
a shipped program's JSON output relayed whole under one key
```

### `before PREFLIGHT_SCHEMA` (5.0.9 line 641)

```text
5.0.0 (R1): the first agent of every run finds the scripts and roles
directories, hashes every file in them, and runs the PATH check
```

### `in PREFLIGHT_SCHEMA` (5.0.9 line 645)

```text
5.0.0 (R2): the ledger tool census. Advisory (a malformed or missing
census counts as []), so PR #48 makes it optional and nullable.
```

### `before PUSH_PROBE_SCHEMA` (5.0.9 line 657)

```text
4.0.0 (1985): the push-access probe relay
```

### `in INFRA_SCHEMA` (5.0.9 line 689)

```text
4.0.0 (1987, 1981)
```

### `in INFRA_SCHEMA` (5.0.9 line 695)

```text
5.0.2 (ledger 2004)
```

### `in INFRA_SCHEMA` (5.0.9 line 702)

```text
5.0.7 (ledger 2020): format_files.py
```

### `in INFRA_SCHEMA` (5.0.9 line 780)

```text
4.0.0 (1989): the caller grep's auto dont_care hits and doctest-collected docs
```

### `in INFRA_SCHEMA` (5.0.9 line 783)

```text
4.0.0 (1986): the branch scan's plan tip time and the parked-run reader
```

### `in INFRA_SCHEMA` (5.0.9 line 801)

```text
5.0.3 (ledger 2010): the DSN precheck of infra:format-plan
```

### `in INTAKE_SCHEMA` (5.0.9 line 827)

```text
3.1.3 (ledger 1979): every ledger tool call intake made, found or not
```

### `before FINGERPRINT` (5.0.9 line 845)

```text
head + the worktree's tree sha (see work_tree in the hasher program).
```

### `in HASHER_SCHEMA` (5.0.9 line 868)

```text
5.0.7 (ledger 2020): every map is in `file`, outside the worktree
```

### `before stripHeldOut` (5.0.9 line 899)

```text
Deep copy without any held_out_examples key, at any depth.
```

### `before gatesNotRun` (5.0.9 line 910)

```text
gates_not_run for the PR: the code-judge list when it gave one, else built
from the inputs this script marked not_run.
```

### `in gatesNotRun` (5.0.9 line 919)

```text
3.1.0: the union; the judge's list never drops a gate the script knows did not run
```

### `before parseDispatch` (5.0.9 line 924)

```text
Parse a role file's DISPATCH line. null when missing, unparseable or the
tier is unknown.
```

### `before keyName` (5.0.9 line 933)

```text
Display name of a hash key per map; used in findings and logs only.
```

### `before changedKeys` (5.0.9 line 959)

```text
Keys whose value differs, compared map by map, including keys only one side
has: [{map, key, name}]. wt (4.0.0, 1988): the hashed worktree; the
fleet's own settings file there is no change (fleetOwnFile), and any other
change of that file carries its before and after hashes for the stop text.
```

### `before SETTINGS_LOCAL` (5.0.9 line 984)

```text
4.0.0 (1988): the settings file the workspace step writes into a fleet
worktree. It is exempt from a fingerprint only at this exact path (the
ignored map), and only when its bytes after the step are exactly the
fleet's own (settingsFor of that worktree). The maps and digests keep it.
```

### `before FLEETREF` (5.0.9 line 1000)

```text
The violation text for a changed key.
```

### `before MAP_ALL` (5.0.9 line 1002)

```text
5.0.7 (ledger 2020): MAP_ALL is the key of a map's summary ("<sha256>/<count>";
for ignored, of every entry but SETTINGS_LOCAL). expandKeys replaces a
changed MAP_ALL row by the keys hash_diff.py lists. HASH_FILES: "<map>:<that
value>" -> the map's file, for every summary relayed.
```

### `in violationName` (5.0.9 line 1022)

```text
the ignored map keeps its 5.0.5 text
```

### `before diffHashes` (5.0.9 line 1030)

```text
changedKeys by violation text, plus every suspicious entry: a non-empty
suspicious list is always a violation. 5.0.7: a changed map's keys from
hash_diff.py; a comparison that fails stops (stop_gate hash).
```

### `before configView` (5.0.9 line 1040)

```text
5.0.7 (ledger 2020): the roles' frozen_config_sections: {<map>: the file
that holds the frozen map}. The workflow holds no per-key value; a role
reads the keys and hashes there (hash_diff.py checks each file's sha256).
```

### `before fileHex` (5.0.9 line 1048)

```text
a map file's name hex (the sha256 of its bytes)
```

### `before countOf` (5.0.9 line 1052)

```text
"<sha256>/<count>" of a map's summary -> count (NaN: none)
```

### `before mapsDigest` (5.0.9 line 1057)

```text
sha256 of every hasher map (canonical JSON): the run-state's frozen-maps digest.
```

### `in mapsDigest` (5.0.9 line 1061)

```text
the run-state ref moves with every state write; the digest leaves it out
```

### `before hashRecheck` (5.0.9 line 1066)

```text
For the code judge: {"<map>/<key>": {frozen, current, match}}, plus the
suspicious list when non-empty. Report only; diffHashes stays authoritative.
wt (4.0.0, 1988): a change diffHashes exempts (fleetOwnFile) is not listed.
```

### `before sameState` (5.0.9 line 1094)

```text
A worktree state is a hasher result: {fingerprint: {head, tree}, hashes}.
Two states match when HEAD, the tree (tracked plus untracked-not-ignored
files) and every hasher map (ignored runner config, ignore rules, symlinks)
match. The suspicious list is left out: a test run may leave bytecode, which
the purge removes before every freeze and post-coder check. wt: the hashed
worktree (see fleetOwnFile).
```

### `before planFactsProblem` (5.0.9 line 1112)

```text
test_cmd and repo_obligations from the planner (or a loaded ref).
Returns {msg, gate} or null. Types are checked by checkRole first; this
checks the shape the coder and the judges rely on.
```

### `before scriptPathProblem` (5.0.9 line 1137)

```text
A check_cmd script path: relative, under SCRIPT_ROOTS, no venv/dependency/
VCS segment, not an interpreter or package manager. Returns a reason or null.
```

### `before parseCheckCmd` (5.0.9 line 1158)

```text
The allowlist. A check_cmd must be exactly one of:
  pre-commit run <hook-id> [--all-files] [--hook-stage <stage>] [--from-ref <ref> --to-ref <ref>]
  make <target>
  [uv run [--extra <x>]] python[3] <relative/path.py> [plain args]
  <relative/path/to/script> [plain args]
Returns {ok: true, script?: <relative script path>} or {ok: false, reason}.
```

### `before testRunnerPrefix` (5.0.9 line 1214)

```text
The test runner a test_cmd starts with. Returns the number of prefix tokens,
or 0 when the command does not start with an allowed runner:
  pytest | python[3] -m pytest | uv run [--frozen] [--no-sync] [--extra <x>]... pytest
  npm test | npm run test[:<name>] | npx jest|vitest | pnpm test | yarn test
  cargo test | go test | make test
```

### `before testPathArg` (5.0.9 line 1240)

```text
A test path argument: <paths>, or a relative path that starts with a word
character (no `/`, `-`, `.` or `@` start: pytest reads `@file` as an args
file) and has no `..` segment.
```

### `before goPackageArg` (5.0.9 line 1248)

```text
go test package patterns: ./... or ./<path>/...
```

### `before CARGO_NAME_RE` (5.0.9 line 1255)

```text
a cargo --test target or -p/--package crate name (4.0.0, ledger 1980)
```

### `before testArgsProblem` (5.0.9 line 1260)

```text
Arguments after the runner, per runner kind. Returns the first refused
token, or null.
```

### `in testArgsProblem` (5.0.9 line 1273)

```text
4.0.0 (1980): one test target or one package, by plain name
```

### `in testArgsProblem` (5.0.9 line 1286)

```text
4.0.0 (1980): go targets a criterion with test_args, never <paths>
```

### `before splitTestCmd` (5.0.9 line 1316)

```text
Split a test_cmd into tokens on plain spaces (0x20) only. A double-quoted
token is allowed only as the expression right after -k or -m: words of
[A-Za-z0-9_()] separated by single spaces (so `"foo and not (bar or baz)"`),
standing alone between spaces. Returns {tokens} or {problem}.
```

### `in splitTestCmd` (5.0.9 line 1343)

```text
the expression is checked; the arg check sees one plain word for it
```

### `before testCmdProblem` (5.0.9 line 1350)

```text
test_cmd: an allowed test runner, then flags and paths only (plain tokens,
the <paths> placeholder; no URL, no install/add/pip, no -m other than
pytest), allowlisted env names with plain values; no forbidden word.
```

### `before criterionTestArgsProblem` (5.0.9 line 1384)

```text
4.0.0 (1980): why a criterion's test_args is unusable (null: ok or absent).
Only for a cargo or go test_cmd without <paths>; test_cmd.command + " " +
test_args must pass the whole test_cmd allowlist as one command.
```

### `before criterionCommand` (5.0.9 line 1402)

```text
The command a criterion's targeted runs use (test_args appended), or null.
```

### `before commandsOf` (5.0.9 line 1407)

```text
What Max confirms: every command, verbatim, with its source and who runs
it, and the test_cmd's env and tools. 4.0.0 (1980): one more test_cmd entry
per criterion with test_args, holding the whole command it runs.
```

### `before obligationFailures` (5.0.9 line 1451)

```text
The script gate on a code-judge approve: every obligation is met:true in
obligations_check. judged: the obligations as the judge got them this
round (a check_cmd the script check demoted carries none). Since 3.1.0
(ledger 1935b) every allowlisted check_cmd there needs check_exit 0, or a
gates_not_run entry "check_cmd:<id>" (the PR body states it). The script
never runs the command. Returns routed code findings.
```

### `in obligationFailures` (5.0.9 line 1472)

```text
an unmet obligation already has its finding above
```

### `in obligationFailures` (5.0.9 line 1483)

```text
3.1.0 review F2: the change may not edit what a check_cmd runs (its
script, a Makefile for `make`, the hook config for `pre-commit run`;
a local hook's entry file is refused by the fixer step) unless the
obligation lists the file. Every round, met or not.
```

### `in obligationFailures` (5.0.9 line 1495)

```text
make: the Makefiles, and the repo paths the target's recipe names
```

### `in settingsFor` (5.0.9 line 1513)

```text
a "//" prefix makes the path absolute in Claude Code permission rules
```

### `before codePointCompare` (5.0.9 line 1519)

```text
Compares two strings by Unicode code point, as Python's sort does
(JS .sort() compares UTF-16 units: astral characters sort before U+E000-U+FFFF).
```

### `before canonical` (5.0.9 line 1531)

```text
Canonical JSON: object keys sorted by code point at every depth (Python's
json.dumps sort_keys order), undefined values dropped.
```

### `before K256` (5.0.9 line 1548)

```text
SHA-256 in plain JS (workflow scripts have no crypto module). Used for the
plan_ref seal only; file hashes are computed by infra agents.
```

### `before sealOf` (5.0.9 line 1620)

```text
The plan_ref travels through the skill (a model) between the plan and the
build run. The seal detects any change to it in transit.
```

### `before namesFor` (5.0.9 line 1632)

```text
Task id for the branch name and the comment marker: the first ledger, Jira,
GitHub or Codeberg source names it; else p<sha256(plan path)[:8]> (an
ingested plan) or t<sha256(raw input)[:8]> (free text). The slug comes from
the brief title, for free text from the raw input.
```

### `in namesFor` (5.0.9 line 1641)

```text
yaadgaar tasks get their own prefix: #622 and L622 are different tasks
```

### `in namesFor` (5.0.9 line 1650)

```text
free text: id and slug from the text itself, never from the model-written
title, so a re-run of the same text reuses its branch and two texts never
share a plan ref
(the raw input, not intake's relayed copy of it)
```

### `before proposedChanges` (5.0.9 line 1665)

```text
Proposed plan changes from the code judge's plan findings: the text after
"Proposed plan change:", else the whole finding (logged; never dropped).
```

### `before planLinkFor` (5.0.9 line 1677)

```text
The plan doc on the pushed branch: a Codeberg origin gets a Codeberg link
(3.0.0, ledger 1928); anything else, github.com.
```

### `before planRefName` (5.0.9 line 1690)

```text
The plan file's sha256 as git stores it at a commit. Plan mode and build
mode run this exact program, so the two hashes are comparable.
program: scripts/plan_hash.py (PROGRAM_SHA256 holds its sha256)
```

### `before planRefsCmd` (5.0.9 line 1698)

```text
Writes the sealed plan ref: an annotated tag object (git mktag: no tag
name, index untouched) whose target is HEAD and whose message is the
sealed JSON, at refs/fleet/<task id>/plan. A different earlier value is
kept as refs/fleet/<task id>/plan-<n> first. No hook runs (hooksPath
/dev/null also stops reference-transaction). Local only, never pushed.
The chunks are the base64 of the sealed ref's tag message, written by the
agent one file each (<chunk dir>/<i>.b64). Exit 3 with {bad_chunks} when a
chunk file does not hash to its listed sha256; then nothing is written.
Prints {head, tag_sha, program, digest}.
program: scripts/plan_ref_write.py (PROGRAM_SHA256 holds its sha256)
```

### `before planRefsCmd` (5.0.9 line 1709)

```text
Lists every plan ref of a task (refs/fleet/<task id>/plan and plan-<n>):
{refs: [{name, tag_sha, type, target, target_type, sha256, content}]}.
sha256 is over the raw tag message bytes; content is those bytes as text.
A ref that is not an annotated tag has content null.
program: scripts/plan_ref.py (PROGRAM_SHA256 holds its sha256)
```

### `before planRefMetaProblem` (5.0.9 line 1719)

```text
Why a plan-ref entry read without content (meta or chunks mode) is not the
ref of commit `target` whose message hashes `sha` (null: ok).
```

### `before refMessage` (5.0.9 line 1729)

```text
The exact tag message plan_ref_write.py stores for a sealed ref (JSON + newline).
```

### `before planRefEntryProblem` (5.0.9 line 1734)

```text
Why a plan-ref entry is unusable as the ref of commit `target` (null: ok).
```

### `before relayDigestOk` (5.0.9 line 1744)

```text
The relayed keys of a program's output match the digest it printed (3.0.0,
ledger 1952). A key the relay dropped counts as null.
4.0.0 (1993): the digest covers the program's self-hash too, and that
self-hash must name the shipped program `name`.
```

### `before PROGRAM_SHA256` (5.0.9 line 1756)

```text

Every program ships as plugins/max/scripts/<name>.py; those files are the
source of truth (4.0.1, ledger 1996: the workflow file no longer embeds the
program text, which put it over Claude Code's 524288-byte workflow cap).
PROGRAM_SHA256 holds the sha256 of each file's exact bytes; scripts/gen.mjs
writes it between the markers below from the files, and `gen.mjs --check`
(run by a test) fails when the table and the files differ.
Agents run `python3 -I <scripts_dir>/<name>.py <args>`; no prompt pastes a
program. Each program prints program: {name, sha256} (the sha256 of its own
file) inside its digest, and the script compares both with the table entry:
a re-typed program, a stale plugin version or a wrong directory stops the
step. scripts_dir is resolved in the first agent of every run.
```

### `before ROLE_SHA256` (5.0.9 line 1809)

```text
5.0.0 (R1, ledger 1999): the role prompts ship as plugins/max/roles/<role>.md.
ROLE_SHA256 holds the sha256 of each file's exact bytes; gen.mjs writes it
between the markers below from the files, and `gen.mjs --check` fails when
the table and the files differ. The same trust model as the programs:
preflight pins the roles dir (its sha256sum lines must be exactly this
table), and every role agent runs `sha256sum -- <file> && cat <file>` as its
first action and returns role_file {name, sha256}, which the script checks
against the dispatched role and this table (roleFileProblem).
```

### `before ROLE_DISPATCH` (5.0.9 line 1831)

```text
The first DISPATCH line of each role file, written by gen.mjs from the same
files (`--check` fails when one differs): the role's tier is pinned with its text.
```

### `before SHARED_SHA256` (5.0.9 line 1847)

```text
5.0.0 (R3): the shared prompt files under roles/_shared/<name>.md, pinned
like the role files (gen.mjs writes the table, preflight checks the dir).
A role in SHARED_FOR hashes and reads its shared file after its role file
and returns shared_file {name, sha256}; sharedFileProblem checks it.
```

### `before programSha` (5.0.9 line 1858)

```text
sha256 of the shipped file of program `name`
```

### `before programProblem` (5.0.9 line 1864)

```text
Why a relayed program output did not come from the shipped program `name`
(null: it did). Two observations, both agent-relayed: the sha256sum line the
same Bash call printed before the program ran (file_sha256), and the
program's own self-hash (program). Both must be the table's sha256.
```

### `before printedProgram` (5.0.9 line 1879)

```text
5.0.1 (ledger 2003): `program` as the program printed it ({name, sha256}),
for a digest. A relay that also copied the sibling file_sha256 into program
(run wf_6b4383d3-b45) is read without that key, only when it equals the
sibling, which programProblem checks against the table. Any other extra
key or value stays, so the digest refuses it.
```

### `before requireProgram` (5.0.9 line 1892)

```text
Halts unless `r` came from the shipped program `name`.
```

### `before progCmd` (5.0.9 line 1898)

```text
The one command form a prompt uses to run a shipped program: the file's
sha256sum first, then the program, in one Bash call.
```

### `before EMITTED_CMDS` (5.0.9 line 1906)

```text
4.0.2 review: every program command this run built, command text -> program
name. infraCall counts a program as run by a prompt only when the prompt
holds a command recorded here, never text that merely looks like one (task
input, a tldr or a ticket body can quote `sha256sum -- .../<name>.py`).
```

### `before PROGRAM_SLOTS` (5.0.9 line 1915)

```text
4.0.2 (ledger 1997): where each step returns each shipped program's output
(null: the top level of the result; else that key), as programProblem reads
it. One table feeds the schema the agent gets (file_sha256 and program
required at every slot) and the rule text that names the slots, so a
prompt's explicit Return list can no longer leave file_sha256 out. A slot
applies when the prompt runs its program; a prompt that runs a program its
label's entry does not name stops the run (infraCall).
```

### `in PROGRAM_SLOTS` (5.0.9 line 1926)

```text
5.0.8 (ledger 2030): a repo the workspace step did not check (intake's
GitHub URL, a comment's repo); never run inside a step that holds task text
```

### `in PROGRAM_SLOTS` (5.0.9 line 1955)

```text
5.0.7 (ledger 2020)
```

### `in PROGRAM_SLOTS` (5.0.9 line 1957)

```text
5.0.6 (ledger 2019)
```

### `before PROGRAM_KEYS` (5.0.9 line 1960)

```text
5.0.2 (ledger 2006): the keys each shipped program prints, bar program and
digest, as "<name>" or "<name>:<mode>" where the printed keys depend on the
mode. Every digest check reads its keys here (progKeys), and every prompt's
"prints {...}" and "Return {...}" lists are built from the same entry
(printsKeys, returnKeys). Run wf_00e4b130-011 (5.0.1) stopped because the
callers prompt named two of the four lists its digest covers: the agent
followed the prompt and the other two read as null. PROGRAM_OUT types them.
```

### `in PROGRAM_KEYS` (5.0.9 line 1970)

```text
5.0.9 (ledger 2032)
```

### `in PROGRAM_KEYS` (5.0.9 line 1972)

```text
5.0.8 (ledger 2030)
```

### `in PROGRAM_KEYS` (5.0.9 line 2005)

```text
5.0.7 (ledger 2020)
```

### `in PROGRAM_KEYS` (5.0.9 line 2007)

```text
5.0.6 (ledger 2019)
```

### `before NO_DIGEST_PROGRAMS` (5.0.9 line 2011)

```text
plan_hash and plan_ref print no digest (the script checks them against the plan)
```

### `before printsKeys` (5.0.9 line 2019)

```text
"{k1, k2, program, digest}": what the program prints
```

### `before returnKeys` (5.0.9 line 2023)

```text
"k1, k2, program, file_sha256, digest": the relay of it in a Return line
```

### `before STRS` (5.0.9 line 2027)

```text
4.0.3 (ledger 1998): the JSON type of every key each shipped program prints
(the hasher's are in HASHER_SCHEMA). programSchema puts them at every slot
of the program, so the per-call schema types each value the script checks by
type or by digest: a relay that turns 1 into "1" is refused by the schema at
the tool call, not by a gate. test_db_decl's decl is the repo's own file,
checked by testDbDeclProblem: typed object only, so a wrong file still gets
that stop text.
```

### `in PROGRAM_OUT` (5.0.9 line 2064)

```text
5.0.2 (ledger 2004): park mode
```

### `in PROGRAM_OUT` (5.0.9 line 2093)

```text
5.0.8 (ledger 2030)
```

### `in PROGRAM_OUT` (5.0.9 line 2141)

```text
5.0.6 (ledger 2019)
```

### `before programSlots` (5.0.9 line 2145)

```text
{used: the label's [slot, program] pairs whose program the prompt runs,
missing: programs the prompt runs that no pair of the label names}. A
prompt runs a program when it holds a command `emitted` recorded for it.
```

### `in programSlots` (5.0.9 line 2150)

```text
a step with no entry runs no program: a command its prompt holds is quoted
text (the task input, a tldr), never a slot and never a stop
```

### `before FILE_SHA_HEX` (5.0.9 line 2158)

```text
A per-call copy of `schema` that requires program and file_sha256 at every
slot. Top level: nullable (a failed step may print no sha256sum line; null
fails programProblem). A slot key: required, null allowed (the step did not
run it), and an object there must hold both, file_sha256 a string.
programProblem compares the value with the table, so no pattern here.
```

### `before mergeProp` (5.0.9 line 2170)

```text
4.0.3 review: the program's type of a key merged into the base schema's
property: the program's type wins, the base's typed keys and item
requirements stay. A base requirement is kept only for a key the program
prints at that level (fleet_scan commits carry no subject).
```

### `in programSchema` (5.0.9 line 2197)

```text
4.0.3: a failed step may give a key null; any other value has the program's type
```

### `before fileShaRule` (5.0.9 line 2214)

```text
appended to every prompt that runs a shipped program (see infraCall)
```

### `before relayAs` (5.0.9 line 2222)

```text
the relay of a program's output under a result key (4.0.2)
```

### `before scriptsProbeOf` (5.0.9 line 2227)

```text
scripts_dir (4.0.0 security review): the preflight probe's lines, parsed.
The directory must be exactly $HOME/.claude/plugins/cache/<marketplace>/
fleet/<FLEET_VERSION>/scripts, its realpath must be itself (no symlink in
any component) and it must not be a symlink; every shipped program in it
must hash to its table entry, and it holds no other program.
5.0.0 (R1): the same rules for its sibling roles dir (.../max/<version>/
roles): its realpath is itself, it is no symlink, and it holds exactly the
role files, each hashing to its ROLE_SHA256 entry, and no other entry (no
extra file, no subdirectory, no symlink). Each role agent then hashes the
file it reads and returns role_file; roleFileProblem checks it.
Returns {problem} or {dir, rolesDir}.
```

### `in scriptsProbeOf` (5.0.9 line 2269)

```text
the sha256sum lines of <dir>/*.py: exactly the shipped programs, each its
table entry; of <roles dir>/*: exactly the role files, each its entry
```

### `before scriptsMapProblem` (5.0.9 line 2289)

```text
Why a map {<program name>: sha256} of a scripts dir is not exactly the
shipped programs (null: it is). Names every file that differs.
```

### `before scriptsSummaryProblem` (5.0.9 line 2300)

```text
5.0.7 (ledger 2020): the hasher relays {count, sha256} of that map; null when
it is this script's own table (the preflight probe names a changed file).
```

### `before rolesMapProblem` (5.0.9 line 2309)

```text
5.0.0 (R1): why a map {<file name>: sha256} of the roles dir is not exactly
the shipped role files (null: it is). Names every file that differs.
```

### `in rolesMapProblem` (5.0.9 line 2313)

```text
5.0.0 (R3): the role files, then the shared files as _shared/<name>.md
```

### `before B64_CHARS` (5.0.9 line 2325)

```text
base64 of the UTF-8 bytes of `str` (the script has no Buffer or btoa).
```

### `before CHUNK_CHARS` (5.0.9 line 2339)

```text
A message the agent writes to files in checked base64 chunks, and the
prompt text for it: write each chunk, then run `cmd` (a chunk writer
program), rewriting only the chunks it lists as bad, at most 2 times.
```

### `before fleetInternalPaths` (5.0.9 line 2363)

```text
The PR-diff check for fleet-internal paths: the paths of
`git diff origin/<default>...<sha>` and the files of every commit in
origin/<default>..<sha>. Read only.
program: scripts/fleet_scan.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2368)

```text
The branch scan (3.0.0, ledger 1952): the commits origin/<default>..HEAD
carries, newest first, each {sha, subject, files}, and every plan ref of
the task WITHOUT its message text: the program parses each message itself
and prints task_id, plan_path and ref_ok, the same checks as the script's
planRefProblem (seal over canonical JSON, required fields, brief shape,
branch = fleet/<task_id>-<slug>). digest: sha256 over {commits, refs}.
A message whose canonical form differs between Python and JS (a float the
two print differently) reads as not ok: a plan commit then counts as a
build commit and the run stops (fail-closed). Read only.
program: scripts/branch_scan.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2379)

```text
The paths base_ref..head_sha changes (review), with a digest. Read only.
program: scripts/review_paths.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2382)

```text
Verify (3.1.0, ledger 1959): what the branch did since the plan commit, from
git itself. Args: worktree, plan commit, plan path. Prints {head,
is_ancestor, commits_since: [{sha, subject}] newest first, plan_touched
(shas of commits after the plan commit that change the plan path),
changed_since (paths plan_commit..HEAD changes), digest}. The three lists
are empty when HEAD is the plan commit or does not descend from it.
digest: sha256 over every key but itself, in canonical JSON. Read only;
git runs from /, never from the worktree.
program: scripts/verify_since.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2392)

```text
Commit-plan (3.1.0, ledger 1959): HEAD and the paths the HEAD commit
changes. Arg: worktree. Prints {head, files, args, dsn_paths, program,
digest}; dsn_paths (4.0.0 review): the files among them whose HEAD blob
holds mysql://. Read only; git runs from /.
program: scripts/plan_files.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2398)

```text
The caller grep (2.1.6): every word-boundary occurrence of each changed
symbol in the tracked text files, as "<path>:<line>", the run's own plan doc
excluded. A symbol with more than <cap> hits is listed in capped, with an
empty list. digest: sha256 over {occurrences, capped} in canonical JSON, so
the script can tell when the relay dropped or changed a hit. Read only.
program: scripts/callers.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2405)

```text
4.0.0 (1986): the parked draft and findings of a plan run that stopped
before its plan commit. `read <scratch> <plan tip time|null>` prints the
newest parked/<run>/ folder newer than the last plan commit: {parked: null
| {run, plan_path, draft_chunks, findings_chunks} (<= 1000 characters
each), args, program, digest}. `write <scratch> <run> <chunk dir> <n>
<expected> <shas>` writes parked/<run>/findings.json from checked base64
chunks (exit 3 with {bad_chunks} and nothing written on a bad one) and
prints {written, sha256, args, program, digest}. `park <worktree> <plan
path> <scratch> <run>` (5.0.2, ledger 2004) moves a stopped run's draft plan
to <scratch>/parked/<run>/<plan path> and leaves the worktree as HEAD has
it, with fixed git arguments: {target (null: no file), clean, dirty (other
dirty paths: nothing changed), args, program, digest}.
program: scripts/parked.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2419)

```text
The build-time caller check (3.0.0, ledger 1956): the EXISTING definitions
that `git diff <base> <tree>` modifies, in the files that existed at base
(status M, T or D; renames off, so a moved file is a delete and an add).
For every hunk (-U0) the program reads the base blob itself: a removed
definition line, or a re-added one (every base definition of that name),
names its definition; any other removed line, and an insertion that does
not start with a definition line, names the innermost definition above it
with a smaller indent. A def is {name, at: "<path>:<line>", end: <last line
of its body>}. git's own hunk header is not used: without a diff=
attribute it names the nearest column-0 line (a class, not its method).
excluded: the frozen tests and the plan doc. unclassified: files no
definition pattern covers (by extension, Makefile name or shebang) and
binary diffs. unattributed: "<path>:<line>" of a change in a classified
file proven to be module-level code (no definition above it). unproven
(8.9.33, yaadgaar #174, ADR-1575): "<path>:<line>" of a change the
program cannot attribute safely (every fail-closed escape). Path names are
printed with non-printable characters escaped. digest: sha256 over
{defs, excluded, unclassified, unattributed, unproven, generated}. Read only.
program: scripts/changed_defs.py (PROGRAM_SHA256 holds its sha256)
```

### `before fleetInternalPaths` (5.0.9 line 2437)

```text
Paths with a .fleet/ directory segment: fleet-internal, never in a PR.
```

### `before planHashCmd` (5.0.9 line 2442)

```text
It prints {plan_sha256, program} (4.0.0: JSON, so the script sees which program ran).
```

### `before SCRIPTS_GLOB` (5.0.9 line 2447)

```text
4.0.0 (1993): the search for this version's scripts directory in the plugin cache
```

### `before SCRIPTS_PROBE` (5.0.9 line 2449)

```text
5.0.0 (R1): and its sibling roles dir, with every file in it; (R3) its one
subdir _shared (a real dir, no symlink) and every file in that
```

### `before roleFilePath` (5.0.9 line 2460)

```text
The ONLY prompt text a role gets (5.0.0, R1): hash and read the pinned role
file, the inputs, and the output rule. No role text is in the prompt. The
file is read with the Read tool, never `cat`: the Bash tool cuts output near
30000 characters, and a cut file still matches its sha256sum line (review of
d8df90b). gen.mjs keeps every role file within what Read returns by default
(2000 lines, no line over 2000 characters, 40000 characters in all). Every
role runs as max:judge or the default agent; both can use Read.
```

### `before sharedFilePath` (5.0.9 line 2488)

```text
5.0.0 (R3): a role in SHARED_FOR also hashes and reads its shared file
```

### `before roleReadPrompt` (5.0.9 line 2521)

```text
5.0.0 (R1): probe mode's check of the role read path on the real runtime: a
cheap agent hashes and reads one role file the way a role does, follows
nothing in it, and returns role_file only.
PR #48 (ruling 3): a role in SHARED_FOR also has its shared file read
(steps 3 and 4, as the role does) and returns shared_file.
```

### `before preflightPrompt` (5.0.9 line 2543)

```text
5.0.0 (R1): a run's first agent finds the scripts and roles directories,
hashes their files and runs the PATH check.
```

### `in preflightPrompt` (5.0.9 line 2553)

```text
5.0.9 (ledger 2032): the yaadgaar client's project, from the session's start dir
```

### `before censusText` (5.0.9 line 2561)

```text
5.0.0 (R2): the ledger tool census. A ToolSearch select returns only the
names the session has; an absent MCP server (not configured, or not
connected) returns none of its names.
```

### `in hasherPrompt` (5.0.9 line 2638)

```text
5.0.2 (ledger 2006): scripts (the shipped programs' sha256s) is digested too
```

### `before parkPlanPrompt` (5.0.9 line 2717)

```text
Moves the stopped run's own draft plan out of the fleet worktree, so the
next plan run's workspace step finds a clean tree.
findings (4.0.0, 1986): {scratch, run, chunk_dir, c: chunked(findings JSON)}
for parked/<run>/findings.json, or null.
```

### `in parkPlanPrompt` (5.0.9 line 2722)

```text
5.0.2 (ledger 2004): the move is the program's; the agent runs only the
commands below (a compound Bash call defeats the allow rules: a prompt)
```

### `before loadParkedPrompt` (5.0.9 line 2741)

```text
4.0.0 (1986): read the newest parked draft and findings. Read only.
```

### `before PARKED_UNREADABLE` (5.0.9 line 2755)

```text
4.0.0 (1986): the parked draft and findings as planner inputs, or null (no
parked folder). Any relay or shape problem ignores the parked data with a
gate line and returns {unreadable: <why>}: the read cannot prove there is no
parked prior, so the caller fails closed (4.0.0 review): confirm "default"
asks Max, "auto" stops after the plan commit, "ask" goes on (Max is asked
anyway). Returns {run, priorDraft, priorRound, unreadable?}.
```

### `in loadParked` (5.0.9 line 2800)

```text
findings that do not parse (or hold no rounds list) lose round 0: the
draft is still a planner input, but the prior is unreadable (fail closed)
```

### `in loadParked` (5.0.9 line 2815)

```text
no round 0 in the parked rounds: relaxed (fail closed)
```

### `before formatFilesPrompt` (5.0.9 line 2826)

```text
The repo's fixer hooks on build-phase files (3.0.0, ledger 1951): runs
`pre-commit run --files <paths>` in the worktree until a run changes
nothing (at most 3 runs), so the judges and the hashes see the bytes the
commit-time hooks leave and the one commit step has nothing to rewrite.
sel: {"paths": [...]} (the writers' files) or {"dirty": true} (every path
the worktree changes against HEAD, frozen ones left out). The hooks run in
a scratch checkout of HEAD under scratch_dir: only the selected files are
copied in and back. The hook surface (the config, every path a hook entry
or args names, the files of every -m module) must equal HEAD, else nothing
runs; a helper such a file imports is a residual (ADR-1152). A selected
path through a symlink (HEAD mode 120000, a symlinked parent at HEAD or in
the worktree, a realpath outside either checkout) is refused. Exit codes are
ignored: a check hook that fails (a full-suite hook on RED tests) is the
commit step's business; only bytes count. changed: every path that differs
between the worktree tree before the first run and after the last (a temp
index, so the real index is untouched), whatever hook changed it. Prints
{ran, note, runs, stable, files, changed, refused, purged, purged_paths,
digest}. Before the comparison (5.0.4, ledger 2013) it deletes the untracked
or ignored __pycache__/.pytest_cache/*.pyc/*.pyo under the directory hook
paths (never tracked, never through a symlink): purged, purged_paths (first
50). A directory hook path differs when a path under it is not HEAD's,
selected paths included. refused: hook
surface paths that differ from HEAD and selected paths through a symlink;
then nothing runs. Each run is capped at FIX_RUN_TIMEOUT seconds.
program: scripts/format_files.py (PROGRAM_SHA256 holds its sha256)
```

### `before FIX_RUN_TIMEOUT` (5.0.9 line 2866)

```text
Runs the fixer hooks and stops on what the script must not accept: a
frozen file changed (stop_gate hash), a path outside `allowed` changed
(scope), or hooks that still rewrite after 3 runs (commit).
```

### `in formatFiles` (5.0.9 line 2871)

```text
frozenList: paths, or (5.0.7) {sha}: the frozen files map, passed as a 12-hex handle
```

### `in formatFiles` (5.0.9 line 2878)

```text
5.0.4 (ledger 2013): the cache purge before the comparison
```

### `in formatFiles` (5.0.9 line 2889)

```text
the program lists the frozen paths a hook changed
```

### `in formatFiles` (5.0.9 line 2894)

```text
allowed null: the files the program passed to the hooks
```

### `before formatPlanPrompt` (5.0.9 line 2904)

```text
Runs the repo's pre-commit hooks on the plan doc before the audit, so the
audit approves, and the plan commit holds, the bytes the fixers leave.
```

### `in formatPlanPrompt` (5.0.9 line 2915)

```text
5.0.3 (ledger 2010): the DSN precheck on the bytes the plan commit will hold
```

### `before commitPlanPrompt` (5.0.9 line 2924)

```text
message: the exact tag message, refMessage(full).
```

### `before verifyPlanCommitPrompt` (5.0.9 line 2952)

```text
4.0.0 (1993): the read-only check of the commit-plan step. It runs the
three programs; only this step retries (once) when a relay or a digest is wrong.
```

### `before GH_CMDS` (5.0.9 line 2993)

```text
The IaC push gate (3.1.0, ADR-1172 and ADR-1175). The
fleet may change IaC code, but IaC diffs never push automatically: any IaC
file in the PR diff (merge-base..<sha>) stops the run before the push, and
Max pushes himself. The program prints {touched, iac_files, problems, hints,
args, digest}. iac_files: every changed IaC file (names spelled in pieces:
the agent's Bash guard blocks them). problems stop the run at iac: a provider
plugin dir segment, a symlink at an IaC path or into a plugin dir, and a
change to code an existing exec stack runs at plan time. hints: the content
checks, shown to Max and never deciding anything. Read only.
program: scripts/tf_gate.py (PROGRAM_SHA256 holds its sha256)
```

### `before GH_CMDS` (5.0.9 line 3004)

```text
The remote head read (3.1.0, ADR-1175): after Max pushed an IaC diff
himself, a build run of the same plan goes on to the PR without pushing,
only when origin's branch head is exactly the approved sha. The program
prints {head, args, digest}; head is null when the remote branch is absent.
A network or auth error exits non-zero (never read as absent). Read only.
program: scripts/remote_head.py (PROGRAM_SHA256 holds its sha256)
```

### `before GH_CMDS` (5.0.9 line 3011)

```text
The origin URL read (3.1.1, ledger 1970b): the workspace step relays this
program's output, so the URL the plan seals and the build compares comes
with a digest the script recomputes. It prints {url, args, digest}: url is
`git config --get remote.origin.url` (the configured URL, before any
insteadOf rewrite), null when origin has none. Read only.
program: scripts/remote_url.py (PROGRAM_SHA256 holds its sha256)
```

### `before GH_CMDS` (5.0.9 line 3018)

```text
5.0.8 (ledger 2030): the GitHub command for each repo, picked by a program
and checked here, never by an agent (5.0.7 asked each agent to compare
`gh-personal api user` with the owner, which fails for an org repo: run
wf_aea3186a-4e1 opened its PR with the work login and stopped). For each
repo, gh runs `api repos/<o>/<n> --jq .permissions.push`, and gh-personal (if
installed) only when gh has no push: the first with push, else the first that reads, else
none. Args: <repo|-> [<o>/<n> ...]. Not sealed and not in any digest of the
plan or run-state: every run computes it again (a resume too).
program: scripts/gh_identity.py (PROGRAM_SHA256 holds its sha256)
review of #56: gh first; gh-personal only when gh has no push
```

### `before ghCheckProblem` (5.0.9 line 3033)

```text
why a relayed gh_check is unusable (null: usable)
```

### `before ghUrlSlug` (5.0.9 line 3053)

```text
the <o>/<r> of a GitHub issue or PR URL input (else null)
```

### `before intakeGh` (5.0.9 line 3058)

```text
intake's {gh_cmd} for a GitHub URL input ({} otherwise)
```

### `before ghEnsure` (5.0.9 line 3068)

```text
Checks the repos in `slugs` that no earlier check covered, in one step
(soft: write-back; an unusable relay leaves them unchecked). Returns the
checked {gh_cmd, push, tried} per slug that has one.
```

### `before ghFor` (5.0.9 line 3088)

```text
the checked {gh_cmd, push, tried} of a repo, or null
```

### `before ghNoPush` (5.0.9 line 3092)

```text
a definite no-push: every installed candidate answered false (none unknown)
```

### `before freezeRefPrompt` (5.0.9 line 3215)

```text
4.0.0 (1987): a ref to the freeze tree object, hooks off, no commit object.
```

### `before RETRY_SHELL` (5.0.9 line 3246)

```text
One inline shell retry loop: the first attempt, then up to 3 retries after
5, 15 and 45 seconds. With fatalRe, a matching stderr stops the loop at once.
The loop prints the last stderr and rc=<0|1>.
```

### `before PURGE_FIND` (5.0.9 line 3260)

```text
Deletes every __pycache__ dir, *.pyc/*.pyo file and .pytest_cache dir in the
worktree (sparing .git, venvs, node_modules and nested fleet worktrees), and
prints purged=<count>. Bytecode is not hashed, so a planted pyc whose header
matches a frozen test's mtime and size would run instead of the test.
```

### `before TEST_ENV` (5.0.9 line 3269)

```text
The env every suite run of the frozen tests uses: no bytecode written, no
pytest cache (so no stale or planted cache is read either).
frozen (4.0.0, 1981): a role DSN goes into a copy, never into this object
```

### `before BUILD_ENV_ROWS` (5.0.9 line 3276)

```text
5.0.6 (ledger 2019): build output and caches outside the worktree. One row
per tool that writes ignored build output or a cache into the repo by
default: [env var, path under the role's own build dir]. Every role that
builds, tests or runs hooks in the worktree gets these vars (in test_env, or
in the hook env of the commit step and the push), each role and round its
own dir <scratch>/build/<nonce>/<key>, emptied by build_dir.py right before
it runs (with every earlier step's dir: one step's output at a time). The hasher check is unchanged: a command run without them writes
in the worktree and stops the run as in 5.0.5. Adding a tool is one row.
```

### `before BUILD_ENV_NOTE` (5.0.9 line 3292)

```text
Not TMPDIR: the scratch dir is inside the user's checkout, so a temp dir
there would make git, cargo, pytest and node find that checkout from a
test's temp files; /tmp is outside the worktree already.
```

### `before envPrefix` (5.0.9 line 3306)

```text
the exact prefix a role puts in front of every command: env K='v' ... + space
```

### `before roleEnv` (5.0.9 line 3310)

```text
a role's test_env, its prefix and the note: TEST_ENV, the build vars of
`key` (its own dir), the DSN of its database when the run has one
```

### `before resetBuild` (5.0.9 line 3328)

```text
Empty the build dirs of `keys` right before their role runs. Counted in
state.agents, never against the cap (bounded by the role dispatches). Any
failure stops the run: a dir that may hold old output is never handed out.
```

### `before buildTeardown` (5.0.9 line 3343)

```text
At the end of every run that reset a build dir: delete <scratch>/build
(all runs' dirs of this worktree). Soft: a failure is logged, never a stop.
```

### `before pushPrompt` (5.0.9 line 3396)

```text
The push classifier (3.1.0, ledger 1935c). Args: the file holding the
first push attempt's stdout and stderr, and its exit code; it prints them
back in args. It reads line-start prefixes only (`error:`, `fatal:`,
` ! [`), never words inside a line or the remote URL. A pre-push hook can
print the same prefixes, so its words and git's cannot always be told
apart; the rules never retry what may be a hook's verdict (a retry re-runs
the hook). In order: exit 0 -> ok; ` ! [rejected]` -> non_ff;
` ! [remote rejected]` -> remote_rejected; `error: failed to push some
refs` (git prints it when a pre-push hook declines) with exit 1 and no
` ! [`: with a `fatal:` or `error: RPC failed` line -> ambiguous (a stop
for a human), else hook_rejected, hook_tail = the last 60 lines; that line
with any other exit code -> ambiguous; anything else (no hook verdict:
auth, network, 5xx before the hook ran) -> network. Prints
{push_result, exit_code, hook_tail, args, digest}. Runs nothing.
program: scripts/push_classify.py (7.4.0: retired; the rules moved into scripts/push.py push mode)
```

### `before pushPrompt` (5.0.9 line 3412)

```text
4.0.0 (1985): the push-access probe's classifier. Args: <file> <exit>, the
output file and exit code of `git push --dry-run --porcelain` (timeout
120 s). In order: exit 0 -> ok; exit 124 -> timeout; a porcelain
`!<TAB>..<TAB>[rejected] (non-fast-forward|fetch first)` line -> non_ff or
fetch_first (the remote branch exists; access ok); an auth line
(Permission to .. denied, Authentication failed, Could not read from remote
repository, Repository not found) -> denied; `error: failed to push some
refs` with exit 1 and no `fatal:` line -> hook_rejected (git reached the
remote before the pre-push hook ran; access ok); else unknown. Prints
{access, result, exit_code, auth_line, args, program, digest}. Runs nothing.
program: scripts/push_probe.py (7.4.0: retired; the rules moved into scripts/push.py probe mode)
```

### `before pushPrompt` (5.0.9 line 3424)

```text
The hook surface (3.1.0, Max's rule): .pre-commit-config.yaml (at <rev> and
in the worktree), read with the fixer's isolated PyYAML loader; every name
a hook entry or args holds, and the files of every -m module. Args:
worktree, rev. Prints {surface, error, args, digest}; error (no PyYAML, a
parse error, a capped value) makes the script refuse. Read only.
program: scripts/hook_surface.py (PROGRAM_SHA256 holds its sha256)
```

### `in pushPrompt` (5.0.9 line 3433)

```text
4.0.0 (1981): the repo's pre-push hooks see the run's test database
```

### `before pushProbePrompt` (5.0.9 line 3460)

```text
4.0.0 (1985): the push-access probe (plan mode only). The dry run sends no
objects and creates no ref, but it runs the repo's pre-push hook: a PATH
re-check runs right before it.
```

### `before treeCmd` (5.0.9 line 3479)

```text
The worktree's tree as `git add -A` would stage it, built in a temporary
index outside the worktree: the real index is untouched and no hook runs.
```

### `before hashDiffPrompt` (5.0.9 line 3520)

```text
5.0.5 (ledger 2018)
```

### `before precommitIdsPrompt` (5.0.9 line 3544)

```text
G2 (confirm auto): the hook ids in .pre-commit-config.yaml as git stores it
at the plan commit. Fails closed: no file, no PyYAML or a parse error give
no ids. Prints {present, ids, parser, error?}.
program: scripts/precommit_ids.py (PROGRAM_SHA256 holds its sha256)
```

### `before FLEET_SHIM_MARKER` (5.0.9 line 3563)

```text
The PATH check (3.1.0, Max's ruling of 2026-11-09). The fleet may change IaC
code like any other code; what keeps IaC tooling from running is Max's
hard rules, the settings.json denies and the agent PATH shims nix
installs. This program resolves each IaC tool name on the agent's PATH and
says whether it is such a shim: its real path is under /nix/store/ (which
no role can write) and its first 64 KiB hold FLEET_SHIM_MARKER. It prints
{tools: {<name>: null | {path, real, shim}}, args, digest}. The names are
spelled in pieces because the agent's Bash guard blocks them. argv
--store-prefix=<dir> is for tests only; the script refuses any argument.
```

### `before PATH_TOOLS` (5.0.9 line 3573)

```text
program: scripts/path_check.py (PROGRAM_SHA256 holds its sha256)
```

### `before pathRelayProblem` (5.0.9 line 3577)

```text
Stops the run unless every IaC tool on the agent PATH is a nix shim.
recheck: {label, args} for a re-check (3.1.1); preflight passes none and
its program got [repo] only.
4.0.0 (1990): why a PATH check output is not the program's own output for
these args (a relay problem: no program, a wrong shape or args, a digest
mismatch); "" when it is. A finding in a sound output is not a relay problem.
```

### `in pathRelayProblem` (5.0.9 line 3595)

```text
5.0.1 (ledger 2003): name the check that failed
```

### `before PATH_RECHECK_SCHEMA` (5.0.9 line 3622)

```text
3.1.1 (ledger 1969): the PATH check again, right before every step that
runs repo code (writers, fixers, judges, coder, commits, push). A tool
planted after preflight in a writable PATH dir is caught at the next one.
Each check passes the program a token of its own (a counter, the run nonce
and the site), which it echoes in args: a result recorded for another
check, another run or the preflight never passes. Nothing is cached.
```

### `in pathRecheck` (5.0.9 line 3662)

```text
its own dispatch: re-checks are counted in state.agents but never against
the agent cap (bounded by the sites and rounds), so the cap refuses
exactly the runs it refused in 3.1.0
```

### `in pathRecheck` (5.0.9 line 3670)

```text
4.0.0 (1990): the check runs on haiku; a broken relay (no result, not ok,
or not the program's output for its token) runs once more on sonnet with
a fresh token. A finding in a sound output stops at once, as before.
```

### `before writeStatePrompt` (5.0.9 line 3684)

```text
The run-state ref: refs/fleet/<task id>/state points at an annotated tag
object (git mktag, no tag name, no hook, index untouched) whose target is
HEAD and whose message is the state JSON. Local only, never pushed.
The chunks are the base64 of the state JSON (see PLAN_REF_WRITE_PY). Prints
{head, state_sha, program, digest}.
program: scripts/state_write.py (PROGRAM_SHA256 holds its sha256)
```

### `before readStatePrompt` (5.0.9 line 3705)

```text
Reads the run-state ref: {exists, target, message, head, head_tree, clean}.
program: scripts/read_state.py (PROGRAM_SHA256 holds its sha256)
```

### `before yaadgaarReadPrompt` (5.0.9 line 3770)

```text
The yaadgaar write-back (3.0.0, ledger 1928). The yaadgaar client takes its
project from the session's start directory, never from the repo. 3.1.3
(ledger 1979): the step reads by the id intake sealed (a URN names one task
in every project), the script checks id and number, then edits by id. A
non-empty body is never re-sent: a literal patch on a unique tail of it
appends the section (bug #10 class: a model copy of a long body is cut).
```

### `before yaadgaarWritebackPrompt` (5.0.9 line 3789)

```text
The yaadgaar edit (3.0.0, ledger 1928), run only after the script checked
the project the read step resolved. It edits by id: a non-empty body is
never re-sent; a literal patch on a unique tail of it appends the section
(bug #10 class: a model copy of a long body is cut).
```

### `in state` (5.0.9 line 3860)

```text
5.0.0 (R3): the coder's follow_ups (followUpsOf)
```

### `in state` (5.0.9 line 3868)

```text
5.0.0 (R1): the ROLE_SHA256 entries preflight found in the roles dir
```

### `in state` (5.0.9 line 3873)

```text
3.1.1: the repo the PATH re-checks name, and their count
```

### `in state` (5.0.9 line 3876)

```text
5.0.6 (ledger 2019): build-dir resets, outside the cap like path checks
```

### `in state` (5.0.9 line 3878)

```text
the run's scratch dir once the layout is known (its build dirs; teardown)
```

### `in state` (5.0.9 line 3880)

```text
4.0.0 (1993): the shipped programs' directory, resolved in this run's first agent
```

### `in state` (5.0.9 line 3882)

```text
5.0.0 (R1): its sibling roles dir
```

### `in state` (5.0.9 line 3884)

```text
5.0.0 (R2): the ledger read tools preflight found in this run's session
```

### `in state` (5.0.9 line 3886)

```text
5.0.9 (ledger 2032): the yaadgaar project session_project.py derived, or null
```

### `in state` (5.0.9 line 3888)

```text
4.0.0 (1993): a plan ref committed but not verified (returned on a halt)
```

### `in state` (5.0.9 line 3890)

```text
5.0.0 (R1): the role files are pinned (models set); the log-only record a
plan run seals: {fleet_version, role_sha256}
```

### `in state` (5.0.9 line 3894)

```text
4.0.0 (1987): the digest of the last freeze and its plan_ref (returned on a stop)
```

### `in state` (5.0.9 line 3896)

```text
5.0.8 (ledger 2030): the workspace step's checked gh_check
```

### `in state` (5.0.9 line 3899)

```text
4.0.0 (1981): the run's test database {name, users, port, env, image, dbs, expires, mechanism}
```

### `in state` (5.0.9 line 3901)

```text
the container main's finally removes (set before db-up starts it)
```

### `before halt` (5.0.9 line 3910)

```text
stopGate: the gate that ended the run (one of STOP_GATES), or omitted.
```

### `before capped` (5.0.9 line 3917)

```text
the agents the cap counts: every dispatch but the PATH re-checks (3.1.1)
```

### `before nonced` (5.0.9 line 3931)

```text
The caller's run_nonce, appended to every infra prompt. The workflow
runtime replays a cached result for an unchanged prompt on resume
(resumeFromRunId); a stateful check (workspace, hasher, branch-scan, ...)
must never return the verdict of an earlier worktree. A new invocation has
a new nonce, so no infra call replays, and no role call after one does.
```

### `before infraCall` (5.0.9 line 3940)

```text
4.0.2 (ledger 1997): an infra agent's prompt and opts. A prompt that runs
shipped programs gets the file_sha256 rule for its slots and a schema copy
that requires file_sha256 there; one that runs a program its label has no
slot for stops the run.
```

### `before infraModel` (5.0.9 line 3951)

```text
4.0.0 (1990): the INFRA_TIER model of an infra label; none stops the run.
```

### `before dispatch` (5.0.9 line 3958)

```text
Infra agents: the INFRA_TIER model of their label.
```

### `before agentOpts` (5.0.9 line 3969)

```text
the runtime's agent options: opts.digest is the script's own
```

### `before DIGEST_RETRY` (5.0.9 line 3977)

```text
5.0.7 (ledger 2020): opts.digest names the PROGRAM_KEYS entry of a read-only
program a step relays at its top level. A relay that fails ONLY on the
digest (status ok, the shipped program, a digest of the right form that the
relayed keys do not hash to: a value mis-copied) is dispatched once more to
a fresh agent, label <label>:digest-retry, on the agent cap; the gate log
names it. Any other failure, or a second mismatch, goes on to the step's
own check, as before.
```

7.1.1 (L2142): a relay marked failed whose only defect is a 64-hex digest the relayed keys do not hash to gets the same one retry; a failed relay with no digest does not.

### `before ARGS_RETRY` (5.0.9 line 3989)

```text
5.0.7 review: opts.args (the args the step sent): a relay whose ONLY fault
is that its program ran on other args (a value mis-typed) gets the same one
retry, label <label>:args-retry.
```

### `before softDispatch` (5.0.9 line 4005)

```text
Infra agents whose failure must not stop the run (write-back). Returns null
when the cap is reached or the agent dies.
```

### `before roleAgent` (5.0.9 line 4020)

```text
Role agents: the tier from the role file's DISPATCH line. The caller has already counted
the first attempt. A dead agent (null) is retried once on the fallback tier;
the retry counts toward the agent cap.
```

### `before collect` (5.0.9 line 4039)

```text
5.0.0 (R2, R3): optional memory notes; never required, never written by the workflow
```

### `before followUpsOf` (5.0.9 line 4045)

```text
5.0.0 (R3): the coder's optional follow_ups ({summary, path}), whole-build
values like its other keys, so the last accepted coder result wins. Passed
through to the run result; the workflow writes them nowhere.
```

### `before callRole` (5.0.9 line 4055)

```text
deferCheck: the caller runs its script gates (hash, fingerprint) first and
calls checkRole after them, so a gate violation is reported before drift.
noRetry: the caller handles drift itself (the coder: drift is a finding).
```

### `before contractProblem` (5.0.9 line 4073)

```text
Contract checks on a role result, as a message (null when clean): the
result came from the shipped role file (any status, 5.0.0), and an ok result
carries every required key and a known verdict.
```

### `before roleFileProblem` (5.0.9 line 4083)

```text
5.0.0 (R1): why a role result did not come from the shipped role file of
`role` (null: it did). The agent relays the sha256sum line it printed before
reading the file; as with programProblem, a wrong or missing value stops.
```

### `before sharedFileProblem` (5.0.9 line 4099)

```text
5.0.0 (R3): why an ok result of a role in SHARED_FOR did not read its
shipped shared file (null: it did, or the role has none, or the result is
not ok: a role's own failure is reported as itself).
```

### `before driftOf` (5.0.9 line 4116)

```text
Drift in an ok result, against the frozen (STRICT) types: {msg, detail}
or null. 4.0.0 (1984): null passes only where the frozen type allows it,
and every type is checked (est_diff_lines: null must never reach a gate).
```

### `before retryOnDrift` (5.0.9 line 4135)

```text
4.0.0 (1984): an ok result that drifts (a missing key, a wrong type or
value, an unknown verdict) is re-dispatched once with the drift quoted,
after a fresh PATH re-check. A second drift stops the run at checkRole as
before. The retry counts toward the agent cap.
```

### `in retryOnDrift` (5.0.9 line 4141)

```text
5.0.0 (R1): a role_file problem on an ok result takes the same one retry
5.0.0 (R3): and a shared_file problem
```

### `before roleStatusText` (5.0.9 line 4157)

```text
A role's own needs_human/failed reason wins over contract drift; drift is
reported only when the role says ok.
```

### `before typeMatches` (5.0.9 line 4175)

```text
4.0.0 (1984): every JSON type is checked against the frozen schema type;
null only where that type lists it.
```

### `before hasher` (5.0.9 line 4190)

```text
A worktree state: {fingerprint: {head, tree}, hashes, changed}. baseTree:
also list the paths that differ from that tree (the ownership check).
```

### `in hasher` (5.0.9 line 4202)

```text
every map is required: a map the relay dropped (2.1.4: ignored) must not read as empty
```

### `in hasher` (5.0.9 line 4206)

```text
5.0.5 (review S2): hasher.py's fixed relay-cap marker; the stop text is the
script's own, with the sizes only when they have the program's exact form
```

### `in hasher` (5.0.9 line 4215)

```text
the maps travel through a model: recompute the program's digest over them
```

### `in hasher` (5.0.9 line 4218)

```text
4.0.0 (security review): every fingerprint also hashes the shipped
programs; a change by any role shows up at the next one. 5.0.7: as
{count, sha256} of the map, against this script's own table
```

### `in hasher` (5.0.9 line 4223)

```text
5.0.7 (ledger 2020): every map is a summary; its file is in this run's
scratch dir, named by the sha256 of its bytes (= the summary's sha256,
but for ignored, whose summary leaves the settings file out)
```

### `before BUILD_ENV_HINT` (5.0.9 line 4241)

```text
5.0.6 (ledger 2019): the likely cause, after the last ignored path named.
Text only: the stop and its gate are the 5.0.5 ones.
```

### `before expandKeys` (5.0.9 line 4245)

```text
5.0.7 (ledger 2020): `keys` (changedKeys rows) with every changed MAP_ALL
row replaced by the rows hash_diff.py lists for that map between the states
a and b ({map, key, name, kind}), and an overflow row ({more}) past its cap.
A comparison that fails keeps the MAP_ALL row with `unavailable`: no site
routes a MAP_ALL row, so it stops there as an unrouted key (fail closed);
errGate (a site that routes any change to the coder): stop at once instead.
```

### `in expandKeys` (5.0.9 line 4254)

```text
5.0.7 review: the program gets <scratch> and 12-hex handles, never a
64-hex value; it prints the full shas, checked here against the files held
```

### `in expandKeys` (5.0.9 line 4270)

```text
a comparison the cap cannot fit stops at cap, never as a routed key
```

### `in expandKeys` (5.0.9 line 4283)

```text
review SF2: every changed map has a row, unless the overflow row covers it
```

### `in expandKeys` (5.0.9 line 4294)

```text
the cap is over all maps: the rest is counted on the last map listed
```

### `before keyNames` (5.0.9 line 4301)

```text
Violation texts of expanded rows; the build-env hint after the last
ignored row that came from the files (5.0.6 text).
```

### `before infra` (5.0.9 line 4313)

```text
digest (5.0.7): the read-only program's PROGRAM_KEYS id; args: the args
its output echoes (digestRetry)
```

### `before judged` (5.0.9 line 4325)

```text
Fingerprint the worktree around a judge run: HEAD, the tree and the hasher
maps. Any change discards the verdict, whatever it was. pre: the state
taken right before (a hasher result); preLabel: take it now instead.
opts.allowNotOk: return a needs_human/failed result instead of stopping.
```

### `in finish` (5.0.9 line 4360)

```text
5.0.0 (R1): the ROLE_SHA256 pins preflight found the role files at
```

### `before finishStop` (5.0.9 line 4369)

```text
4.0.0 (1993): a stop after the plan commit and before its check passed
returns that plan_ref, marked unverified (build mode re-verifies everything
at load-ref).
```

### `in finishStop` (5.0.9 line 4379)

```text
4.0.0 (1987): a stop after a freeze returns its digest; a build re-run
with it resumes at the coder while the worktree is still the freeze tree
```

### `before freezeDigestOf` (5.0.9 line 4388)

```text
4.0.0 (1987): sha256 over the plan ref's sha256, the freeze tree and the
frozen maps' digest. The caller holds it; the script recomputes it from git
(the freeze ref, the worktree tree) and the hasher maps.
4.0.0 review: a freeze after a fix_tests re-freeze binds `refrozen: true`
(absent otherwise, so an untouched freeze keeps its digest). A frozen resume
restarts the round and re-freeze counts, so it is refused for a re-frozen
state.
```

### `before preflightStep` (5.0.9 line 4417)

```text
The first step of every run (5.0.0, R1): the scripts and roles directories,
their files' hashes and the PATH check, in one agent; then the role tiers
from ROLE_DISPATCH. Nothing is cached: a build checks the roles again.
```

### `in preflightStep` (5.0.9 line 4427)

```text
4.0.0 (1993): the shipped programs' directory, found by this run's first
agent (never cached, never sealed); the PATH check below ran from it, and
its self-hash proves the directory holds this version's programs.
5.0.0 (R1): its sibling roles dir, every file at its ROLE_SHA256 pin.
```

### `in preflightStep` (5.0.9 line 4437)

```text
Max's ruling (2026-11-09): IaC tooling may only be reachable through the nix shims
```

### `in preflightStep` (5.0.9 line 4439)

```text
5.0.0 (R2): the ledger tools census, advisory (review of 88eb9b0): a
malformed census counts as [] and blocks nothing; the steps try the tools
```

### `in preflightStep` (5.0.9 line 4444)

```text
5.0.9 (ledger 2032): only a digest-checked relay names the session project
```

### `before pushProbe` (5.0.9 line 4463)

```text
4.0.0 (1985): plan mode only, before the planner. A fresh PATH re-check,
then the dry run (it runs the repo's pre-push hook). Access ok: ok,
hook_rejected, non_ff, fetch_first. An auth line stops the run before any
role; anything else (a timeout, no usable relay) logs "push access
unknown" and the run goes on: the real push is still gated later.
```

### `in workspaceStep` (5.0.9 line 4504)

```text
remote_slug (owner/name of origin) is the GitHub repo for the planner and
the PR; project is only the recall scope
```

### `in workspaceStep` (5.0.9 line 4509)

```text
3.1.1: origin's URL only from the program's digest-checked output; an
unusable relay leaves it empty, which the IaC push gate refuses
```

### `in workspaceStep` (5.0.9 line 4515)

```text
5.0.8 (ledger 2030)
(review of #56) an unusable or non-GitHub check never halts: gh_cmd is
null and the steps that need gh stop or fail softly where they run
```

### `before briefProblem` (5.0.9 line 4532)

```text
Brief from intake, or from a plan_ref: shape checked in code.
```

### `before LEDGER_TOOLS` (5.0.9 line 4557)

```text
5.0.0 (R2): yadgar and yaadgaar are optional. Preflight reports which of
these read tools the session has (max:judge cannot see the write tools);
a read tool stands for its server. The census is ADVISORY (review of
88eb9b0): a haiku relay of ToolSearch can miss a tool, so it never blocks a
ledger path. Intake and the write-back steps try the tool themselves and
report "absent" / "unavailable" when ToolSearch truly finds none.
```

### `before ledgerAdapter` (5.0.9 line 4565)

```text
The write-back adapter for a task's sources (pure): "yaadgaar" or "yadgar"
for a ledger source (the census only adds a note to the reason: the steps
try the tool); else "tracker" when a GitHub, Codeberg or Jira source exists
(the marked comment is the whole write-back, Max's ruling 2026-11-10); else
"none". A yadgarhq/ project never uses the yadgar ledger (ADR-0994).
Project problems of a ledger stay the write-back's own `failed` entries.
```

### `before noLedgerStop` (5.0.9 line 4591)

```text
Intake stopped because no ledger tool exists: every ledger call it made was
"absent" (ToolSearch found no tool). Null: another stop.
```

### `before ledgerProblem` (5.0.9 line 4599)

```text
A source from the wrong ledger for the project (null: ok).
```

### `before TASK_ID_INPUT_RE` (5.0.9 line 4611)

```text
3.1.3 (ledger 1979): a task-id input, and the reason intake halts with.
The script composes it: the agent's reason (dropped when it advises a
repo's project-id file: the ledger scope is args.project, never the
repo), then every ledger call intake made with the tool's error text.
```

### `before PROJECT_ADVICE_RE` (5.0.9 line 4616)

```text
Advice to change a repo's project identity. A tool call's own
`project_id=<project>` argument is not advice: it is removed before the test.
```

### `before LEDGER_CALL_RE` (5.0.9 line 4620)

```text
A quoted ledger tool call, e.g. task_get(project_id=o/r, id=42): plain
key=value arguments only, none naming a .yadgar path. Only such a call is
exempt; a bare project_id= anywhere else is tested like any other text.
The grammar is unambiguous (no "=" in a value, a comma between arguments),
so a match fails in linear time on agent text; the text is cut to
ADVICE_MAX first.
```

### `before noAdvice` (5.0.9 line 4631)

```text
Agent-written prose (the reason, a call) only. tried[].error is the error
text intake reports for a tool call; the script cannot prove it is the
tool's own text, so it is relayed unfiltered, cut and labelled as intake's.
```

### `in intakeHaltReason` (5.0.9 line 4640)

```text
a Jira, issue, plan or text input: the reason is relayed as is
```

### `before yaadgaarScope` (5.0.9 line 4663)

```text
3.1.3: the project a yaadgaar answer names must be args.project (null: ok).
The gateway names one only for a task outside the client's project; the
sources are checked raw, before cleanBrief, and the project is never sealed.
5.0.9 (ledger 2032): "" names none; then the client's project must be
proven: session_project.py's derivation (state.sessionProject) = want.
```

### `before YAADGAAR_URN_RE` (5.0.9 line 4682)

```text
3.1.3: a yaadgaar source carries the URN from the read_task answer, and
intake reports the read_task call that returned it; else intake never
called the tool (null: ok).
```

### `before ledgerSourceOf` (5.0.9 line 4697)

```text
3.1.3: the ledger task the plan was made from, with its ledger and project,
for the confirmation (null: no ledger source).
```

### `before CONFUSABLE_CAT_RE` (5.0.9 line 4727)

```text
Code points a model's JSON can silently turn into another character, or
that cannot be seen: every control (Cc, CR included), format character (Cf:
zero-width, bidi, soft hyphen, BOM, tags), space (Zs: NBSP and the other
spaces) and line or paragraph separator (Zl, Zp) except the plain space, tab
and newline; plus the variation selectors U+FE00-U+FE0F, the tag block
U+E0000-U+E007F, the Hangul fillers U+115F, U+1160, U+3164, U+FFA0, the
combining grapheme joiner U+034F, U+180E and U+00AD. Emoji built with a
zero-width joiner or U+FE0F are refused too.
```

### `before confusableIn` (5.0.9 line 4747)

```text
The first confusable code point in any string of v, as "U+XXXX at <path>", or null.
```

### `before confusableFindings` (5.0.9 line 4772)

```text
Criteria whose text, examples, dont_care or property hold a confusable
character, as findings {criterion, finding}. Test writers get the whole
criterion (2.1.6). spec_quote, a verbatim copy of the spec, is not checked;
visible non-ASCII is fine.
```

### `before normCriteria` (5.0.9 line 4794)

```text
testCmd: the plan's test_cmd; every criterion's test_args is checked
against it (4.0.0, ledger 1980) and kept only when it passes.
```

### `before screenCheckCmds` (5.0.9 line 4827)

```text
scope-and-plan then plan-audit. ctx: {common, brief, date, baseRef,
remoteSlug, suffix}. Returns the plan facts; held-out examples stay behind.
A check_cmd outside the allowlist is never offered to any role: it is kept
as check_cmd_rejected (with the reason) and the code judge rules on the
obligation from the diff alone.
```

### `before checkScripts` (5.0.9 line 4856)

```text
A check_cmd script must be a tracked regular file whose realpath stays
under its root, in `worktree` as it is now. Run at plan time and again
before every code-judge run (the coder may have changed it). A failure, or
a missing result, demotes the obligation to judge-only.
```

### `in checkScripts` (5.0.9 line 4870)

```text
a relay that changed a verdict: every script stays judge-only
```

### `before planPathProblem` (5.0.9 line 4885)

```text
Why a planner plan_path is unusable (null: ok): it must be a relative .md
path inside the repo, in [A-Za-z0-9._/-] only. The park step moves it, the
commit stages it and the caller grep excludes it.
```

### `before MAX_AUDIT_ROUNDS` (5.0.9 line 4897)

```text
4.0.0 (1983): up to MAX_AUDIT_ROUNDS re-plan rounds in every confirm mode;
the script-side refusals (confusables, the caller map, the grep diff) and
the plan-audit refusals count toward the same rounds.
```

### `before roundSuffix` (5.0.9 line 4902)

```text
The suffix of re-plan round n of a planAndAudit call whose round 0 has
suffix `base`: "", ":audit-fix", ":audit-fix-2", ...
```

### `before roundSnapshot` (5.0.9 line 4908)

```text
What a planner round declared: {change_kind, new_behaviour, criteria:
[{id, text}]}; a value of another type reads as null.
```

### `before relaxedReasons` (5.0.9 line 4919)

```text
4.0.0 (1983, ADR-1186): how a re-plan round relaxed round 0 (empty: it did
not). A prior round with no usable round0 counts as relaxed (fail closed).
```

### `before priorRoundView` (5.0.9 line 4938)

```text
The prior_round a planner or plan-audit sees: every finding of every earlier
round, the last map, round 0 and every earlier round's criteria.
```

### `before replanWithFindings` (5.0.9 line 4952)

```text
A re-plan round (4.0.0: any confirm mode, up to MAX_AUDIT_ROUNDS). The
planner gets the findings as a text source and as prior_round, and updates
its draft in place. rawMap: the refused round's changed_symbols as returned
(2.1.6). Every symbol any earlier round mapped, and every symbol a finding
named, is carried: the next round must keep each one in its map (narrower
symbols only in addition), and its audit gets the accumulated prior_round.
plan: the refused round's planner output (its snapshot joins the rounds).
```

### `in replanWithFindings` (5.0.9 line 4978)

```text
a seeded prior keeps its own round 0 (or none: relaxed, fail closed)
```

### `before noteRound` (5.0.9 line 4997)

```text
4.0.0 (1986): the refused rounds of this run, for the park step's
findings.json ({reason, rounds, symbols}).
```

### `before occurrenceKey` (5.0.9 line 5005)

```text
"<path>:<line>" with the path normalised (no ./, no empty or . segments),
or null when it is not a relative path inside the repo and a line >= 1.
```

### `before changedSymbolFindings` (5.0.9 line 5016)

```text
Caller coverage (2.1.6, ledger 1955). The planner's changed_symbols as
{findings, clean}: each symbol a bare identifier listed once, with a
non-empty occurrences list; each occurrence a "<path>:<line>" listed once
and mapped to exactly one of an existing criterion id or a dont_care reason.
```

### `before AUTO_DONT_CARE` (5.0.9 line 5061)

```text
4.0.0 (1989, ADR-1185): the doc and lock files whose grep hits the caller
check maps itself as dont_care. The JS mirror of CALLERS_PY's doc_or_lock();
config, manifest, .txt, .csv and .svg files stay planner-mapped.
```

### `before callerCheck` (5.0.9 line 5073)

```text
The caller grep and its diff against the planner's map: a hit the map does
not list, a mapped line that is no hit, and a symbol over the cap are
findings. Returns {findings, occurrences}. The relayed lists must match the
program's digest.
```

7.2.0 (L2178): an output over the 8192-byte inline cap takes the on-disk handoff (callers.py file and read modes); a mapped set that hashes to the summary needs no read, and a list over the read budget of 4 pages is one finding.

### `in callerCheck` (5.0.9 line 5095)

```text
4.0.0 (1989, ADR-1185): a hit is auto dont_care only when the program
lists it AND the script's own file list agrees (a doc or lock file that
is not collected as a doctest); a missing list maps nothing
```

### `before buildCallerFindings` (5.0.9 line 5133)

```text
The build-time caller check (3.0.0, ledger 1956). The approved tree
(base: the plan commit) may modify an existing definition only where the
sealed changed_symbols maps it: a symbol of that name with an occurrence in
the same file inside the definition's lines (a same-named function in
another file is not covered). A change in a file no definition pattern
covers, a module-level change in a classified file, and a definition whose
name is no identifier (changed_symbols cannot name it) pass only when the
plan lists that file explicitly (allowed_additions.files or a repo
obligation's files; an occurrence of a mapped symbol there does not
count). An unproven line (8.9.33) never passes, whatever the plan lists.
Anything else stops the run before the commit:
the script cannot tell a coder's scope creep from a planner's miss, and the
actions#211 B1 weakening was exactly such an unmodelled definition.
```

### `in buildCallerFindings` (5.0.9 line 5151)

```text
only a file the plan lists explicitly waives (an occurrence of some
symbol in that file does not: a caller of foo waives nothing else)
```

### `in buildCallerFindings` (5.0.9 line 5161)

```text
changed_symbols cannot name it (SYMBOL_RE): covered only by a listed file
```

### `in buildCallerCheck` (5.0.9 line 5190)

```text
5.0.2 (ledger 2006): the digested keys are the table's; defs as {name, at, end}
```

### `before HOOK_PATH_RE` (5.0.9 line 5210)

```text
Hook-surface separation (3.1.0, Max's rule): a change to the hook surface is
never built with other changes, and never without Max. The surface is every
hook-manager and CI path (HOOK_PATH_RE, any case) and every repo path the
program HOOK_SURFACE_PY finds: hook entry and args files, -m modules, the
Makefiles of a `make` hook, symlink targets, one level of Python imports and
shell `source`/`.`, the scripts CI files name, the core.hooksPath dir. An
entry ending "/" is a directory prefix. targets: make targets whose recipe
paths the program also returns (make_paths, for F2).
```

### `before hookGate` (5.0.9 line 5255)

```text
Stops (needs_human, stop_gate hooks) when paths touch the hook surface:
together with other paths, or alone. There is no automatic path.
```

### `before planScopePaths` (5.0.9 line 5267)

```text
A plan's scope: the files it names, its criteria's test files and the paths
of the caller occurrences it maps to a criterion (the callers it alters).
```

### `before makeTargets` (5.0.9 line 5281)

```text
The make targets of the allowlisted `make <target>` check_cmds (F2).
```

### `before planScopeFiles` (5.0.9 line 5291)

```text
The files a plan names outside changed_symbols: allowed_additions.files and
every repo obligation's files.
```

### `before afterRounds` (5.0.9 line 5301)

```text
" (after <n> re-plan rounds)" once a round ran, else "".
```

### `before planFindingsStop` (5.0.9 line 5307)

```text
A re-plan round for plan findings while rounds are left, else a stop.
```

### `before planAndAudit` (5.0.9 line 5315)

```text
ctx: {common, brief, date, baseRef, remoteSlug, remoteUrl, suffix,
maxRounds, auditRound, baseSuffix, priorRound, priorDraft, onPlanPath}.
priorRound and priorDraft (4.0.0, 1983 and 1986) are planner inputs only:
never in common, never in brief.sources, never sealed; plan-audit alone
also gets prior_round.
```

### `in planAndAudit` (5.0.9 line 5338)

```text
from here on a stop leaves a draft plan in the worktree
```

### `in planAndAudit` (5.0.9 line 5353)

```text
4.0.0 (1983): a round after a refusal (this run's or a parked run's) that
relaxed round 0 is never auto-eligible; carried into every later round
```

### `in planAndAudit` (5.0.9 line 5362)

```text
2.1.4 #7: an invisible or confusable character in examples or property
```

### `in planAndAudit` (5.0.9 line 5365)

```text
2.1.6 (ledger 1955): every occurrence of each changed symbol is mapped,
and a word-boundary grep finds no occurrence the map leaves out
```

### `in planAndAudit` (5.0.9 line 5371)

```text
a re-plan round keeps every symbol any earlier round mapped or a finding
named (2.1.6 review): dropping or swapping one stops the run
```

### `in planAndAudit` (5.0.9 line 5390)

```text
4.0.0 (1989): the unmapped doc and lock hits join the sealed map as dont_care
```

### `in planAndAudit` (5.0.9 line 5402)

```text
4.0.0 (1991): sealed so a build-mode :rerun of the auto gates sees the
values the plan run judged
```

### `in planAndAudit` (5.0.9 line 5410)

```text
3.1.0: origin's configured URL at plan time, before any role ran; the
IaC push gate's network reads use it, never the repo config
```

### `in planAndAudit` (5.0.9 line 5422)

```text
risk tier: computed and logged. 4.0.0 (1991): isShortPath decides it from
the sealed plan facts; the build re-decides it from the sealed ref
```

### `in planAndAudit` (5.0.9 line 5435)

```text
Max's rule (3.1.0): a plan that touches the hook surface stops here
8.0.0 (#62 B2): one agent (infra:surfaces:plan) runs hook_surface.py,
ruleset_surface.py and pr_convention.py, each relayed in its own slot;
the script checks each slot where its own step was: the hook and ruleset
stops, the plan-scope gate and the npm/npx walk-up stops come before the
convention slot is read
```

### `in planAndAudit` (5.0.9 line 5438)

```text
the repo's fixers run on the plan now, so the audit sees the bytes the
plan commit will hold (2.1.4: prettier rewrote the plan in the commit)
```

### `in planAndAudit` (5.0.9 line 5448)

```text
5.0.3 (ledger 2010): the plan commit gate refuses any mysql:// text, any
case (verify-plan-commit, plan_files.py); a hit here is a re-plan finding
```

### `in planAndAudit` (5.0.9 line 5458)

```text
the finding never quotes the scheme: the planner may copy it into the plan
```

### `in planAndAudit` (5.0.9 line 5463)

```text
3.1.2: the audit runs the planner's test_cmd in a scratch worktree
```

### `in planAndAudit` (5.0.9 line 5471)

```text
release review of #48: the task's own text, for the omission and source_quote checks
```

### `in planAndAudit` (5.0.9 line 5479)

```text
every refused round before this one (4.0.0: accumulated), or null
```

### `in planAndAudit` (5.0.9 line 5485)

```text
4.0.0 (1983): a re-plan round with the audit findings while rounds are left
```

### `in planAndAudit` (5.0.9 line 5499)

```text
release review of #48: an approve may carry advisory findings (Non-goals,
STRIDE, failure paths, source_quote); they never refuse, and go to the log
```

### `in planAndAudit` (5.0.9 line 5519)

```text
4.0.0 (1983): how a re-plan round relaxed round 0 (empty: none)
```

### `before MAX_SHORT_TEST_ROUNDS` (5.0.9 line 5524)

```text
4.0.0 (1991): the short path (one test writer for every criterion, at most
MAX_SHORT_TEST_ROUNDS test rounds; every gate still runs) applies when the
sealed plan facts say est_diff_lines < 20 and new_behaviour false.
```

### `before commitPlanAndRef` (5.0.9 line 5534)

```text
Stage the plan, seal the full ref with the staged plan hash, commit the
plan doc alone in ONE local commit, then write the sealed ref as a tag
object at refs/fleet/<task id>/plan (never a file, never pushed).
4.0.0 (1993): the commit step writes the ref from checked base64 chunks and
is never retried; a separate read-only step verifies the commit and the ref,
and only that step retries, once, when a relay or a digest is wrong.
ctx.after: agents this run still dispatches after the ref is sealed
(counted into its history). ctx.onRefs: called with the plan refs the
step wrote (the build's frozen snapshot follows the script's own write).
```

### `in commitPlanAndRef` (5.0.9 line 5552)

```text
+ 2: the PATH re-check before the commit (3.1.1) and the verify step (4.0.0)
```

### `in commitPlanAndRef` (5.0.9 line 5564)

```text
the ref write comes from the shipped program (head and tag object, digest-checked)
```

### `in commitPlanAndRef` (5.0.9 line 5568)

```text
identical re-plan: an unchanged plan doc on a plan-only HEAD reuses that commit
```

### `before verifyPlanCommit` (5.0.9 line 5581)

```text
The read-only check of the plan commit and its ref. A relay problem (a
program that is not the shipped one, a digest, an argument or a shape that
does not match) is asked once more; two -> stop_gate commit, with the plan
ref returned as unverified. A wrong fact (other files, another plan hash,
another ref) stops at once.
```

### `in verifyPlanCommit` (5.0.9 line 5619)

```text
only this stop returns the plan_ref, marked unverified; a wrong fact below returns none
```

### `in verifyPlanCommit` (5.0.9 line 5630)

```text
4.0.0 review: a test DSN never reaches a commit (a wrong fact: no plan_ref returned)
```

### `in verifyPlanCommit` (5.0.9 line 5633)

```text
the script wrote these bytes itself: it hashes them, the step relays no content
```

### `before scratchOf` (5.0.9 line 5640)

```text
4.0.0 (1993): the run's scratch dir, a sibling of its worktrees
```

### `before makePlanRef` (5.0.9 line 5649)

```text
The full ref, sealed. It has no plan_commit: it is committed in that commit.
```

### `in makePlanRef` (5.0.9 line 5662)

```text
4.0.0: history.preflight (optional, see preflightRecordProblem) rides
in history; S3 fills it in plan mode and reads it in build mode
```

### `in makePlanRef` (5.0.9 line 5665)

```text
4.0.0 (1992): the ledger scope of the plan run (args.project), or null
```

### `before preflightRecordProblem` (5.0.9 line 5672)

```text
The preflight record a plan run seals in history.preflight, log only (5.0.0,
R1): {fleet_version, role_sha256}. A build never reads a role table from it:
it hashes the role files again. A 4.x ref's record ({fleet_version,
versions, dispatch, contract}) passes too, its maps ignored, so a plan made
on 4.x builds on 5.0.0 with the shipped role files. Optional (absent or null
in older refs).
```

### `before countsOf` (5.0.9 line 5686)

```text
4.0.0 (1990): the history counts the caller sees (not the sealed role table)
```

### `before isPlanCommit` (5.0.9 line 5707)

```text
A plan commit of this task: subject plan(<task id>):, and a file set that
is exactly {plan_path}, where plan_path comes from a sealed plan ref of
this task (refs/fleet/<task id>/plan or plan-<n>) whose target is that
commit. No such ref, or any other path: a build commit. 3.0.0: the scan
program reads each message and reports task_id, plan_path and ref_ok (the
planRefProblem checks); no message text crosses the relay.
```

### `before validRemoteUrl` (5.0.9 line 5733)

```text
A sealed origin URL: https or git@host: form only (no local path, no
transport helper, no option-like value).
```

### `before IAC_TF` (5.0.9 line 5739)

```text
The JS mirror of TF_GATE_PY's iac(): an IaC file, a provider plugin dir at
any segment, or an IaC tool's config (words spelled in pieces: the agent's
Bash guard blocks them).
```

### `before FENCED_FILES` (5.0.9 line 5754)

```text
4.0.0: repo files only the fleet's own config may hold (exact repo paths,
compared case-insensitively); a change to one is fenced in every mode.
Stream S5 adds the throwaway-DB declaration here.
```

### `before fencePathProblem` (5.0.9 line 5759)

```text
G3: why a planned path is outside the scope fence (null when inside).
```

### `in fencePathProblem` (5.0.9 line 5767)

```text
(ADR-1172: IaC, Kubernetes and Helm files are fleet work like any other
code; IaC diffs never push automatically: the IaC push gate stops them)
provider plugin dirs (a local .terraform/ or terraform.d/) never belong in a change
```

### `before scopeProblems` (5.0.9 line 5779)

```text
G3: the scope fence over every planned path (criteria test_files,
allowed_additions.files, obligation files) and every command, plus the
branch and repo. Pure: no agent.
```

### `before commandShapeProblems` (5.0.9 line 5800)

```text
G2, the shape part: test_cmd (allowlisted at plan time), or a check_cmd of
the exact form `pre-commit run <id> [--all-files] [--hook-stage <s>]`.
Returns {problems, hookIds}.
```

### `before hookIdProblems` (5.0.9 line 5822)

```text
G2, the config part: each hook id exists exactly once in the config at
plan_commit; a missing or unreadable config fails closed.
```

### `before intentProblems` (5.0.9 line 5838)

```text
G1: the script's own check of the intent judge's output.
```

### `in intentProblems` (5.0.9 line 5851)

```text
4.0.0 (1991): the judge's check of the planner's change_kind and
new_behaviour, in every confirm mode
```

### `before autoGates` (5.0.9 line 5881)

```text
G1-G3 in order; the first failure stops. ctx: {sfx, common, mainWt,
planCommit, brief, callerRepo, branch, defaultBranch, criteria, planPath,
planDiff, planFacts, files}. Returns {ok, failedCheck, reasons, intent}.
```

### `in autoGates` (5.0.9 line 5886)

```text
5.0.0 (R2): the ledger task only through a ledger adapter; tracker
comments are never rulings (Max default, 2026-11-10). The project is not
passed: intake already refused a ledger source of the wrong ledger, and
common.project may be the remote slug, not the ledger scope.
```

### `in autoGates` (5.0.9 line 5908)

```text
4.0.0 (1991): the planner's claims, checked by the judge (null in an older ref)
```

### `in autoGates` (5.0.9 line 5946)

```text
4.0.0 review: the ids feed G2, so the relay is digest-checked (fail closed)
```

### `before autoGateAgents` (5.0.9 line 5961)

```text
How many agents autoGates dispatches after the plan ref is sealed (all
gates pass): intent pre-hasher, judge, post-hasher, and the config read.
```

### `in autoGateAgents` (5.0.9 line 5964)

```text
+ 1: the PATH re-check before the intent judge (3.1.2)
```

### `before defaultBlockers` (5.0.9 line 5981)

```text
4.0.0 (1991, ADR-1186): why confirm "default" must ask Max for this plan
(empty: the auto gates run). change_kind and new_behaviour are planner
claims from untrusted task text, not a boundary: they only narrow which runs
skip the human yes; G1-G3, the IaC push stop and the hook gate still hold.
```

### `in planMode` (5.0.9 line 6001)

```text
3.1.3: with no project a task id resolves in whatever project the
session's ledger client is bound to; never build that unconfirmed
```

### `in planMode` (5.0.9 line 6008)

```text
5.0.0 (R2): the census is a hint; intake tries the ledger tool itself
```

### `in planMode` (5.0.9 line 6038)

```text
never commit a plan on top of code: only earlier plan commits may be there
```

### `in planMode` (5.0.9 line 6057)

```text
newest first: HEAD, a plan-only commit of this task (no build commit is there)
```

### `in planMode` (5.0.9 line 6059)

```text
4.0.0 (1986): the draft and findings of a stopped run newer than the last
plan commit, as planner-only inputs; the tip time is the scan program's
```

### `in planMode` (5.0.9 line 6064)

```text
4.0.0 (1981): the throwaway test database, up through plan-audit
```

### `in planMode` (5.0.9 line 6068)

```text
a stop between the planner and the plan commit parks the draft (2.1.4: the
next run's workspace step refused the untracked plan)
```

### `in planMode` (5.0.9 line 6074)

```text
4.0.0 (1986): the refused rounds go with the draft, for the next run's planner
```

### `in planMode` (5.0.9 line 6091)

```text
5.0.2 (ledger 2004): the outcome is the park program's, digest-checked
```

### `in planMode` (5.0.9 line 6102)

```text
any other error (a crash, a dead runtime call) is rethrown unchanged,
after the park outcome is logged (2.1.6)
```

### `in planMode` (5.0.9 line 6120)

```text
4.0.0 (1991): decided before the seal (the gate agents count into it)
```

### `in planMode` (5.0.9 line 6122)

```text
4.0.0 review: a parked prior the read could not use fails closed
```

### `in planMode` (5.0.9 line 6129)

```text
the commit-plan step itself, and when the auto gates run their agents
```

### `in planMode` (5.0.9 line 6132)

```text
4.0.0 (1986): the used parked folder moves to parked/used/ after the commit
```

### `in planMode` (5.0.9 line 6144)

```text
4.0.0 (1990): the role table this run loaded, for the build
```

### `in planMode` (5.0.9 line 6153)

```text
4.0.0 (1983): a relaxed re-plan never reaches the auto gates; under an
explicit "auto" it stops for Max (the plan stays committed for a ruling)
```

### `in planMode` (5.0.9 line 6157)

```text
4.0.0 review: so does a parked prior the read could not use (fail closed)
```

### `in planMode` (5.0.9 line 6170)

```text
confirm "auto", or an eligible "default": G1-G3 instead of the question; never ask
```

### `before tinyRefProblem` (5.0.9 line 6194)

```text
The tiny ref the caller carries.
```

### `before planRefProblem` (5.0.9 line 6207)

```text
The full ref loaded from the ref file.
```

### `in planRefProblem` (5.0.9 line 6221)

```text
4.0.0 (1992): absent in a ref sealed before 4.0.0
```

### `before fenceChanged` (5.0.9 line 6226)

```text
The scope fence on the REAL changed paths (every mode): a path the fence
refuses (IaC, Kubernetes, .github/, rulesets, secret-like) stops the run
before anything is committed.
```

### `before commitSubject` (5.0.9 line 6238)

```text
The commit step's subjects, derived from the sealed task id and slug only:
the first commit of a build, and each later one (a review or push-hook fix).
```

### `before isFleetCommit` (5.0.9 line 6247)

```text
A commit after plan_commit that the commit step of a build of this plan
made. Subject patterns only: git cannot prove authorship.
```

### `in buildMode` (5.0.9 line 6254)

```text
2.0.1-2.1.3 refs named a committed file; no compatibility path
```

### `in buildMode` (5.0.9 line 6264)

```text
5.0.0 (R1): every build checks the role files again
(fresh_preflight is accepted and changes nothing)
```

### `in buildMode` (5.0.9 line 6268)

```text
review of #56 (N6): a checked repo with no push stops before any build step
delta D1: only a definite no-push stops; an unknown answer goes on
```

### `before rereadBrief` (5.0.9 line 6275)

```text
Re-read the sealed task through intake (confirm "auto" in build mode), so
the intent judge sees the current ledger rulings. Plan and text sources
have no rulings: the sealed brief is used as is.
```

### `in rereadBrief` (5.0.9 line 6287)

```text
5.0.0 (R2; Max's ruling on #47): a sealed ledger task whose tool is gone
cannot be re-read: the current rulings are unknown, so confirm auto stops
```

### `before buildFromRef` (5.0.9 line 6304)

```text
The build from an approved plan ref: build mode, and plan mode with
confirm "auto" once its gates passed (opt.intent). Both run the same verify
path. opt.rerunGates: build mode with confirm "auto" re-runs G1-G3.
```

### `in buildFromRef` (5.0.9 line 6310)

```text
load the sealed ref from its local tag object; nothing else is trusted
```

### `in buildFromRef` (5.0.9 line 6314)

```text
2.1.4: a model relaying the whole ref shortened it. With the sealed ref in
memory (confirm auto, same run) only names and hashes are read; else the
message comes in short chunks, checked against ref_sha256, asked for once more
```

### `in buildFromRef` (5.0.9 line 6348)

```text
5.0.0 (R1): the sealed preflight record is log only; preflight checked the roles
```

### `in buildFromRef` (5.0.9 line 6351)

```text
review item 5: log only; the build runs this install's role files
```

### `in buildFromRef` (5.0.9 line 6357)

```text
4.0.0 (1992): the ledger scope sealed at plan time. A build without
args.project uses it; a different args.project stops. A ref sealed
before 4.0.0 (or by a plan run without project) has none: args.project
alone, as in 3.1.3.
```

### `in buildFromRef` (5.0.9 line 6390)

```text
a ref sealed before 2.1.5 may hold a legacy ledger source of a yaadgaar
project; 3.1.3: the ledger scope is args.project, never the origin slug
```

### `in buildFromRef` (5.0.9 line 6400)

```text
the origin URL sealed in the plan ref (3.1.0); null in an older ref
```

### `in buildFromRef` (5.0.9 line 6405)

```text
verify the approved plan
```

### `in buildFromRef` (5.0.9 line 6415)

```text
the branch facts come from a program (3.1.0, ledger 1959): every list
present, and all of them equal to what the program printed
```

### `in buildFromRef` (5.0.9 line 6438)

```text
earlier fleet commits are fenced too, before any role runs
```

### `in buildFromRef` (5.0.9 line 6444)

```text
5.0.6 (ledger 2019): the per-role build dirs live under this scratch dir
```

### `in buildFromRef` (5.0.9 line 6450)

```text
4.0.0 (1991): null in a ref sealed before 4.0.0
```

### `in buildFromRef` (5.0.9 line 6455)

```text
the approved caller map (2.1.6); null in a ref sealed before 2.1.6
```

### `in buildFromRef` (5.0.9 line 6462)

```text
4.0.0 (1991): the short path from the sealed plan facts: one test writer
for every criterion, split per criterion by the covers prefix; at most
MAX_SHORT_TEST_ROUNDS test rounds. Every gate still runs.
```

### `in buildFromRef` (5.0.9 line 6469)

```text
4.0.0 (1981): the throwaway test database, one database per consumer
```

### `in buildFromRef` (5.0.9 line 6474)

```text
the plan ref is a git object: the hasher's refs/fleet/* snapshot freezes it
```

### `in buildFromRef` (5.0.9 line 6476)

```text
the frozen maps (set at freeze; the run-state write keeps its ref current)
```

### `in buildFromRef` (5.0.9 line 6479)

```text
run-state: a build whose approved commit exists resumes at the step after
its last completed milestone, or stops; it never re-runs the writers on a
committed fleet branch
```

### `in buildFromRef` (5.0.9 line 6516)

```text
4.0.0 (1987): a frozen resume. The caller passes the freeze_digest a stop
after the freeze returned; the script recomputes it from git (HEAD, the
worktree tree, refs/fleet/<task>/freeze) and the hasher maps. Only an
untouched freeze tree resumes, at the coder; anything else stops.
```

### `in buildFromRef` (5.0.9 line 6545)

```text
confirm "auto" in build mode: re-run G1-G3 against the current rulings
(a resumed build was approved already)
```

### `in buildFromRef` (5.0.9 line 6552)

```text
4.0.0 review: G1's classification checks the planner's change_kind and
new_behaviour; a ref sealed before 4.0.0 has neither, so the script
refuses it here (fail closed) instead of trusting the judge with nulls
```

### `in buildFromRef` (5.0.9 line 6588)

```text
what the run-state records next to the approved sha
```

### `in buildFromRef` (5.0.9 line 6596)

```text
No fleet-internal path may reach the PR: the diff against the default
branch and every commit on the branch are checked before each push and
each PR-opener call (fail-closed).
ADR-1172 and ADR-1175: IaC diffs never push automatically.
Any IaC file in the PR diff stops the run before the push, in every confirm
mode; Max pushes himself. The content checks are hints in the stop message
and decide nothing. scanDiff: the fleet scan's digest-checked PR diff, a
second source the relay must agree with.
```

### `in buildFromRef` (5.0.9 line 6624)

```text
ADR-1175: the fleet never pushes an IaC diff. When Max has pushed it
himself (origin's head is exactly the approved sha), the run goes on
without a push; any other remote state stops here.
```

### `in buildFromRef` (5.0.9 line 6659)

```text
5.0.8 (ledger 2030): no agent call without a gh command that can push
```

### `in buildFromRef` (5.0.9 line 6691)

```text
Records a milestone on the run-state ref (HEAD = the approved commit).
```

### `in buildFromRef` (5.0.9 line 6727)

```text
the script's own write: the next comparison starts from the new value
```

### `in buildFromRef` (5.0.9 line 6732)

```text
The steps after the commit, from `from` (push, pr, review, writeback),
each followed by its run-state milestone. Returns null when done, or
{gate, findings} when a coder round is needed.
```

### `in buildFromRef` (5.0.9 line 6740)

```text
the repo's own pre-push hooks run here
```

### `in buildFromRef` (5.0.9 line 6745)

```text
ADR-1175: Max pushed this IaC diff himself; no push here
```

### `in buildFromRef` (5.0.9 line 6759)

```text
the only push result that does not stop the run: it must be the
classifier program's own (3.1.0, ledger 1935c)
```

### `in buildFromRef` (5.0.9 line 6790)

```text
the PR (ready for review since 7.3.0, #33) at the pushed, approved sha (later rounds update its body)
```

### `in buildFromRef` (5.0.9 line 6804)

```text
5.0.0 (R3): the previous review round's blocking findings
```

### `in buildFromRef` (5.0.9 line 6863)

```text
5.0.0 (R2): null in a run-state written before 5.0.0
```

### `in buildFromRef` (5.0.9 line 6887)

```text
tests: every writer works in the ONE fleet worktree, uncommitted, on
disjoint test files. Nothing is committed until the code judge approves.
```

### `in buildFromRef` (5.0.9 line 6895)

```text
the last worktree state a gate saw (a hasher result); the next writer
round's ownership delta starts from it
```

### `in buildFromRef` (5.0.9 line 6901)

```text
5.0.6 (ledger 2019): a writer's build-dir key (null: the short path's one
writer); parallel writers never share one
```

### `in buildFromRef` (5.0.9 line 6907)

```text
One writer round, then the ownership check: HEAD did not move, every
changed path (tree delta from the round start, plus any hasher-map key)
is a test file of a criterion pending this round and was reported in its
writer's `files`, and no writer reports another criterion's file.
```

### `in buildFromRef` (5.0.9 line 6913)

```text
5.0.6 (ledger 2019): each writer's own build dir, emptied first; every
reset comes before its role's PATH re-check, which stays right before it
8.0.0 (#62 B1): the reset runs that re-check itself (its path_check slot);
a bad slot gets one standalone check on sonnet (pathRecheckRetry), then stops
```

### `in buildFromRef` (5.0.9 line 6922)

```text
4.0.0 (1991): the short path's one writer for every pending criterion.
The script splits its tests per criterion by the covers prefix "<cid>:";
a prefix that names no pending criterion, or a reported file outside
every pending criterion's test files, stops the run.
```

### `in buildFromRef` (5.0.9 line 6945)

```text
the same order as the full path: the round, then a retry on drift. A
direct call: parallel() would swallow a halt and lose its stop_gate.
```

### `in buildFromRef` (5.0.9 line 7010)

```text
4.0.0 (1984): only a drifting writer retries, after the parallel
round, so a stop in its PATH re-check is not lost in parallel()
```

### `in buildFromRef` (5.0.9 line 7020)

```text
After the writers: the fixers, the ownership hash and the checks.
```

### `in buildFromRef` (5.0.9 line 7023)

```text
the repo's fixers on this round's test files, before the ownership hash,
the test judge and the freeze (3.0.0, ledger 1951)
```

### `in buildFromRef` (5.0.9 line 7049)

```text
5.0.7 (ledger 2020): a changed map is routed by the keys hash_diff.py lists
```

### `in buildFromRef` (5.0.9 line 7066)

```text
pending: [{criterion, findings}] to (re)write this round.
codeFindings: set on a fix_tests re-entry; the judge then runs first.
```

### `in buildFromRef` (5.0.9 line 7075)

```text
(pre-hasher), writers, fixers, post-hasher, hash-diff (5.0.7: the
writers change the files map), judge, post-judge hasher
```

### `in buildFromRef` (5.0.9 line 7082)

```text
writer_outputs: this round's writer results; a judge-first re-entry
round ran no writer, so it gets the latest result per criterion
```

### `in buildFromRef` (5.0.9 line 7094)

```text
every round of a fix_tests re-entry carries the code-judge context
```

### `in buildFromRef` (5.0.9 line 7124)

```text
freeze
```

### `in buildFromRef` (5.0.9 line 7127)

```text
HEAD at the first freeze: the base every diff of this build starts from
```

### `in buildFromRef` (5.0.9 line 7130)

```text
refreeze: {round, criteria} after an approved fix_tests round. Only the
test files of those criteria may change; any other key -> needs_human.
```

### `in buildFromRef` (5.0.9 line 7133)

```text
5.0.7: purge, hasher and the hash-diff of the changed test files
```

### `in buildFromRef` (5.0.9 line 7155)

```text
5.0.7: no hash value; the kind of change only
```

### `in buildFromRef` (5.0.9 line 7172)

```text
4.0.0 (1987): the freeze tree under refs/fleet/<task>/freeze (no commit)
```

### `in buildFromRef` (5.0.9 line 7175)

```text
the script's own write: the next comparison starts from the new value
```

### `in buildFromRef` (5.0.9 line 7186)

```text
4.0.0 (1987): the tests were approved and frozen in an earlier run
```

### `in buildFromRef` (5.0.9 line 7205)

```text
code
```

### `in buildFromRef` (5.0.9 line 7210)

```text
release review of #48: the code judge's prior_findings. A judge, review,
obligations or hook finding replaces it; a drift or hash rejection (no
judge ran) appends its message to the findings still pending.
```

### `in buildFromRef` (5.0.9 line 7214)

```text
the script gate that rejected the last code round, for the cap message
```

### `in buildFromRef` (5.0.9 line 7216)

```text
HEAD the coder must leave alone; it moves only at the commit step
```

### `in buildFromRef` (5.0.9 line 7230)

```text
coder, fixers, purge, hasher, script check, judge, fingerprint, caller check, commit, push
```

### `in buildFromRef` (5.0.9 line 7244)

```text
the role check runs after the hash check: a hash violation is reported
even when the coder's output is also malformed or not ok
```

### `in buildFromRef` (5.0.9 line 7250)

```text
5.0.0 (review of d8df90b): an ok coder whose ONLY problem is role_file
is asked once more for its report, before the post-coder hash (so any
change the retry makes is checked like the first one). Any other
problem keeps its path below.
```

### `in buildFromRef` (5.0.9 line 7269)

```text
the repo's fixers on every non-frozen path the worktree changes, before
the hash check and the judge (3.0.0, ledger 1951); a hook that touches
a frozen file or another path stops the run
```

### `in buildFromRef` (5.0.9 line 7273)

```text
5.0.7: the frozen paths are the keys of the frozen files map, on disk
```

### `in buildFromRef` (5.0.9 line 7275)

```text
purge before the check and the judge; the judge's "before" state is the
post-purge hasher state
```

### `in buildFromRef` (5.0.9 line 7278)

```text
changed: every path of this build (tracked and untracked), from the plan commit
```

### `in buildFromRef` (5.0.9 line 7292)

```text
4.0.0 (1984): the coder is never re-run on drift; drift on an ok result
is a fix_code finding for the next round (bounded by MAX_CODE_ROUNDS).
A not-ok status still stops here; so does a result not from the shipped
role file (5.0.0, R1: a contract stop, never a finding)
```

### `in buildFromRef` (5.0.9 line 7297)

```text
review item 6: a not-ok coder that names no role file stops at "role"
```

### `in buildFromRef` (5.0.9 line 7338)

```text
re-check check_cmd scripts in the tree the judge sees; a failure is
judge-only for this round. The check is read-only: the judge's
fingerprint (taken at the post-coder hash) catches any change.
```

### `in buildFromRef` (5.0.9 line 7352)

```text
5.0.0 (R3): the findings still pending for this judge ([] in round 1)
```

### `in buildFromRef` (5.0.9 line 7375)

```text
the script's own plan-ref write: the frozen snapshot follows it
```

### `in buildFromRef` (5.0.9 line 7397)

```text
a fix_tests verdict may also carry code findings: keep them
```

### `in buildFromRef` (5.0.9 line 7403)

```text
the hook surface and the recipe paths of make check_cmds (3.1.0), read once per approve
8.0.0 (#62 B2): one agent (infra:surfaces:r<m>) runs hook_surface.py, then
ruleset_surface.py (the first approving round of a ref that seals none) and
changed_defs.py (a ref with changed_symbols); the obligations gate reads the
hook slot first and routes to fix_code before the ruleset or changed_defs
slot is read, so a broken or stopping slot there never pre-empts it.
A not-ok status halts only through a slot: a null slot halts as the step
did, a valid error relay goes to its program's error branch, and a status
no slot explains halts after the last check; changed_defs keeps no retry
```

### `in buildFromRef` (5.0.9 line 7418)

```text
Max's rule (3.1.0): the approved diff never touches the hook surface
```

### `in buildFromRef` (5.0.9 line 7421)

```text
the build-time caller check, on every tree before it is committed
```

### `in buildFromRef` (5.0.9 line 7439)

```text
the commit step: the first commit of this build, with the repo's hooks
```

### `in buildFromRef` (5.0.9 line 7451)

```text
the hooks path frozen at freeze (null: git's default hooks dir)
```

### `in buildFromRef` (5.0.9 line 7453)

```text
5.0.6 (ledger 2019): the build vars of this commit's own dir (and the DSN)
```

### `in buildFromRef` (5.0.9 line 7494)

```text
push, PR, review, write-back; a hook or review finding returns to the coder
```

### `before reviewStep` (5.0.9 line 7513)

```text
The independent review (pr-review, and the non-weakening sweep for gate
changes), each fingerprinted on the fleet worktree. Probes run in detached
worktrees under scratch_dir; the cleanup step always runs, even when the
review stops the run. Returns {verdict, blocking, nits, sweep, model}.
```

### `in reviewStep` (5.0.9 line 7518)

```text
5.0.8 (ledger 2030): pr-review reads the PR with the checked gh command
```

### `in reviewStep` (5.0.9 line 7521)

```text
paths, pre-hasher, review, post-hasher, sweep, post-hasher, cleanup
```

### `in reviewStep` (5.0.9 line 7551)

```text
4.0.0 (1981): the review runs repo tests against its own database;
5.0.6 (ledger 2019): the review and the sweep each get their own build
dir (test_env and its prefix), with or without a database
```

### `in reviewStep` (5.0.9 line 7557)

```text
3.1.2: the review and the sweep run repo tests
```

### `in reviewStep` (5.0.9 line 7560)

```text
5.0.0 (R3): pr-review only (the sweep keeps the shared inputs)
```

### `in reviewStep` (5.0.9 line 7589)

```text
release review of #48 (fail closed; a gap since 4.0.3): an unmeasured
unit (a null or missing verdict on either side) never proves non_weakening
```

### `before replan` (5.0.9 line 7629)

```text
plan_wrong: re-plan from the approved plan in a detached worktree, commit
the new plan there, save the old head, then move the branch to the new plan.
```

### `in replan` (5.0.9 line 7640)

```text
worktree, planner, audit, commit, reset: reserve all before any step
```

### `in replan` (5.0.9 line 7667)

```text
a plan_wrong re-plan always ends at awaiting_confirmation: no extra rounds
```

### `in replan` (5.0.9 line 7677)

```text
the re-plan worktree sits at the approved plan commit (plan-only)
```

### `before writeBack` (5.0.9 line 7801)

```text
Never stops the run: every failure is reported in the result.
```

### `in writeBack` (5.0.9 line 7806)

```text
5.0.0 (R2): the adapter picks the path; the census never skips a ledger
step (review of 88eb9b0). A read step that finds no tool reports
unavailable: nothing written, the section handed back.
```

### `in writeBack` (5.0.9 line 7810)

```text
5.0.9: a yaadgaar entry unavailable for want of the session proof (the tool is there)
```

### `in writeBack` (5.0.9 line 7878)

```text
yaadgaar tasks (3.0.0, ledger 1928): an agent step with the
mcp__yaadgaar__ tools; never the yadgar ledger (its L<N> is another,
frozen task). A failed entry hands section_text back.
```

### `in writeBack` (5.0.9 line 7887)

```text
3.1.3 (ledger 1979): args.project is the ledger scope; no project writes nothing
```

### `in writeBack` (5.0.9 line 7892)

```text
read by the sealed id first; the script checks id and number before any edit step runs
```

### `in writeBack` (5.0.9 line 7907)

```text
the answer must be the sealed task: same id, same number
```

### `in writeBack` (5.0.9 line 7912)

```text
5.0.9 (ledger 2032): a named project must be args.project; none: the proven session's
```

### `in writeBack` (5.0.9 line 7929)

```text
the whole body for a task whose body is empty: heading + section
```

### `in writeBack` (5.0.9 line 7954)

```text
5.0.0 (R2): none (no ledger entry), failed, unavailable, else ok
```

### `in writeBack` (5.0.9 line 7957)

```text
every ledger entry unavailable: the steps found no tool; the adapter falls back
```

### `in writeBack` (5.0.9 line 7966)

```text
(b) one marked comment per external source
```

### `in writeBack` (5.0.9 line 7978)

```text
5.0.8 (ledger 2030): the GitHub command per source repo, from the
program the list step runs; a post needs one with push access
```

### `before DB_IMAGES` (5.0.9 line 8031)

```text

A repo opts in with .fleet-test-db.json, read at origin/<default branch>.
One podman container per run, bound to 127.0.0.1, with resource caps and
self-expiry; one database per role; the role gets the DSN in its test_env.
The name is fleet-db-*; every program refuses any other name and any
tf-local name itself (on a host with no podman shim it is the only guard).
```

### `before DB_IMAGES` (5.0.9 line 8038)

```text
Reads and checks .fleet-test-db.json at origin/<default branch>: {decl, error, args}.
program: scripts/test_db_decl.py (PROGRAM_SHA256 holds its sha256)
```

### `before DB_IMAGES` (5.0.9 line 8041)

```text
Removes expired fleet test database containers only: {podman, removed, kept, errors}.
program: scripts/db_sweep.py (PROGRAM_SHA256 holds its sha256)
```

### `before DB_IMAGES` (5.0.9 line 8044)

```text
Starts the run's test database, or adds databases to it, with one user per
database (random passwords; the root password never leaves the container):
{name, port, dbs, users, expiry, args}.
program: scripts/db_up.py (PROGRAM_SHA256 holds its sha256)
```

### `before DB_IMAGES` (5.0.9 line 8049)

```text
Removes the run's test database container: {removed, absent, error, args}.
program: scripts/db_down.py (PROGRAM_SHA256 holds its sha256)
```

### `before DB_IMAGES` (5.0.9 line 8052)

```text
engine:major -> the image, pinned by digest (an index digest, checked with
skopeo inspect --raw | sha256sum on 2026-11-09: mariadb 11.4.13)
```

### `before DB_TTL_SECONDS` (5.0.9 line 8058)

```text
the podman --timeout (or the systemd-run timer): a crashed workflow's container ends
```

### `before testDbDeclProblem` (5.0.9 line 8065)

```text
Why a declaration is refused (null: it is fine). The program checks the same.
```

### `before DB_SYSTEM_SCHEMAS` (5.0.9 line 8076)

```text
5.0.3 (2011): the optional test_db_prefix. db_up grants each role user ALL
on `<prefix, _ escaped>%`.* in the run's container. test_db_decl.py and
db_up.py check the same: not fleet_*, and no system schema it could reach.
```

### `before dbOf` (5.0.9 line 8093)

```text
the database of a consumer (a role, or a writer per criterion)
```

### `before dbDsn` (5.0.9 line 8097)

```text
a consumer's DSN: its own user, granted on its own database only (never root)
```

### `before dbUsersOk` (5.0.9 line 8103)

```text
the relayed users: exactly one per database, each a 32-hex password
```

### `before testEnvFor` (5.0.9 line 8109)

```text
test_env for one consumer: TEST_ENV, plus the DSN of its own database when
the run has a test database. Never the shared object (one DSN per role).
5.0.6 (ledger 2019): with `key`, the build vars of that role's own dir too
```

### `before dbInputs` (5.0.9 line 8123)

```text
for roles that get test_env only when the run has a test database
```

### `before hookEnv` (5.0.9 line 8127)

```text
the env the repo's hooks get in the commit step and the push:
PYTHONDONTWRITEBYTECODE=1 (8.2.5, #89), the build vars of `key` (5.0.6;
never PYTEST_ADDOPTS, see 5.0.4) and the run's DSN
```

### `before testDbStep` (5.0.9 line 8172)

```text
The declaration relay of a read step (`test_db`), then the database:
started on the first call, extended with the missing databases later.
consumers: the roles (and writers) that get a DSN in this mode.
```

### `in testDbStep` (5.0.9 line 8188)

```text
5.0.3 (2011): db_up's optional last argument; none -> the 5.0.2 command
```

### `in testDbStep` (5.0.9 line 8214)

```text
the passwords are random, made by the program: one user per database; the
root password never leaves the container (it is in no prompt and no DSN)
```

### `in testDbStep` (5.0.9 line 8218)

```text
from here main's finally removes the container, even when a relay check below stops the run
```

### `before dbTeardown` (5.0.9 line 8240)

```text
main's finally: remove the run's test database. Outside the agent cap;
never throws (a stop here would replace the run's own result).
```

### `before probeMode` (5.0.9 line 8261)

```text
5.0.0 (R1): preflight only, on a given repo: the scripts and roles
directories, the hash of every program and role file, and the PATH check.
Returns the table and stops; no worktree, no role agent, no write.
```

### `in probeMode` (5.0.9 line 8268)

```text
review item 3: the role read path on the real runtime, once, on haiku
```

### `in probeMode` (5.0.9 line 8273)

```text
PR #48 (ruling 3): and its shared file, checked like a role's shared_file
```

### `in main` (5.0.9 line 8296)

```text
4.0.0 (1990, S3); 5.0.0 (R1): accepted, a no-op (every build checks the role files)
```

### `in main` (5.0.9 line 8307)

```text
4.0.0 (1987): the caller-held digest of a freeze, for a frozen resume
```

### `in main` (5.0.9 line 8310)

```text
4.0.0 (1981): the run's test database goes, whatever the result
```

### `in main` (5.0.9 line 8314)

```text
5.0.6 (ledger 2019): the per-role build dirs (only when one was reset)
```

## 6.0.0 notes (not 5.0.9 comments)

### `openPr` (2038)

```text
Run wf_204148f5-38f: gh_identity.py answered null for gh and gh-personal (3.1 s, not a
timeout); the build start went on (only a definite no stops there), and the PR step read the
cached unknown as "no push access". The PR step now clears state.gh.repos[<slug>] (ghEnsure
skips a cached slug) and probes once more as infra:gh-identity:pr (soft: an unusable probe
counts as unknown). It stops on a definite no (noPushText) or on a second unknown, with its own
text. One re-probe per run (reprobed), not per openPr call. Each unknown tried entry carries
exit_code and a short stderr so the next stop says why.
```

### `slotKeys`, `nestedMiss` (2039)

```text
Run wf_336c49a1-0d4: the verify-plan agent relayed test_db without its digest; nested slots
required only program and file_sha256, and digestRetry looked at the top level only. A nested
slot now requires the program's PROGRAM_KEYS (for a program with modes, the keys every mode
prints: parked -> args) plus digest where the program prints one (not plan_hash, plan_ref).
digestRetry also checks each nested slot of a digest-checked step whose relay is from the
shipped program, and gives it one :digest-retry. Steps with nested slots only (preflight,
workspace, ...) are not digest-checked steps and get no retry.
```

### `RELAUNCH_REASON` (2040)

```text
The Workflow harness injects the launching turn's latest human message as "[Workflow harness
— user request] ... this request wins". A message queued mid-turn ("and the uv entry as well")
became the request. The fleet cannot remove the frame; intake names it and returns the reason
code, the script stops with stop_gate relaunch and relaunch: "intake", and the /build-task
skill re-launches once from a turn whose latest human message is the build request.
```

yaadgaar #105 (8.5.0): a loop launch has no human message that names the task, so every launch
stopped. Intake now returns a required `relay: {kind, text}` (`none`, `names_input`, `delegation`,
`request`) in plan mode and in the `intake:rulings` re-read. The script decides in `relayDecision`:
a missing or malformed relay halts with relaunch in every mode; a `request` halts in every mode; a
`delegation` passes when the launch is delegated (args.unattended true, or confirm auto or default;
the rulings re-read always) and halts an attended launch. A pass writes a gate line and, in an
unattended run, an `auto_decisions` entry (gate `relaunch`, decision `pass`). The agent never sees
the launch mode. The `RELAUNCH_REASON` answer still halts first.

### `shipFix`, `planBase` (2043)

```text
A run resumed at committed, pushed or pr_open used to stop when the push hook or the review
asked for a coder round: frozen, freezeTree and the loop state are set only by the tests/freeze
path or frozenResume. The hasher:resume maps ARE the frozen maps at ship (their digest equals
the run-state's maps_digest, and the coder never changes a frozen key), the freeze tree is in
their git map under refs/fleet/<task>/freeze, HEAD is approved_sha and the code tree is the
run-state's code_tree. The loop then runs unchanged, its round count restored from the run-state.
planBase is the commit the build's commits sit on; stream 2 of 6.0.0 (2042, the plan commit off
the branch) retargets it.
```

### `rulesetSurface`, `hookGate` (2041)

```text
quinyx/actions hosts pr-title-convention/, which org ruleset 18773609 runs on other repos via
.github/workflows/pr-title-convention.yaml; the 5.0.10 hook surface did not see it. Org rulesets
are readable only with admin:org (a non-admin gets 404). Ruling 1 (Max, 2026-11-11): report and
floor. The floor is local: directories a tracked workflow names by self-reference. The plan-time
result is sealed in plan_facts.ruleset_surface (never in the role inputs); the approved tree
cannot add a ruleset, and a new workflow file is hook surface by HOOK_PATH_RE anyway.
```

### `agentT`, `statsBlock`, `statsStep` (2044)

```text
The runtime gives no per-call usage; budget.spent() is output tokens for the whole turn. Every
agent() call goes through agentT, which books the growth of spent() since the previous return to
the returning call's model. Calls in parallel() are one model (the test writers), so the sums per
model hold. The wall time starts at policy.py's `now` and ends in pr_body_block.py, which fills
@@WALL@@; the script recomputes the block with the printed wall_s and checks its sha256. Plan-audit
rounds are sealed in the plan ref's history.audits. "gates passed" counts gate-log lines that are
not warnings.
```

### `readyStep`, `prState`, `TAIL_RE` (2045)

```text
Ruling 2045: ready after review approve, write-back and stats; never on needs_human (a halt ends
the run first). iac_touched is set only when tfGate found the IaC diff Max pushed himself; it is
sealed in the run-state. The PR tail sits outside MAX_AGENTS (state.tail), like path checks: a
review fix round plus stats, ready and CI pushed the 8-criteria auto run over 100.
```

### `ciStep` (2034)

```text
Rulings 2034: one watch agent re-runs ci_watch.py while it prints pending; the program keeps its
start and first read in scratch/ci-<nonce>-p<push>-w<watch>.json, so the time cap and the settle
window (90 s after the first call, 60 s after the first read) do not depend on the agent
counting. Each watch (new head, rerun) gets its own file and settles again. Green from the watch
is never enough: pr_state.py merge re-reads the checks in script (review S1), because the relay
digest is unkeyed and the agent could compute one. The watch prints no log text; pr_state.py logs
reads the tails for the classifier, whose answer is used only as an enum per failing name. The
coder gets the log tail as a JSON string labelled untrusted. Merge needs merge auto, no
WORK_OWNERS owner (checked again here; pr_state.py refuses too, also by the forge's own name and
owner), no orchestrator, IaC, apply-on-merge or hook-surface sign in the scan right before the
merge. Update-branch runs once per run (state.prUpdated). A base change in PR files: ciStep
returns {gate: "update"}, adoptUpdate fetches and checks the forge merge (parents, merge-tree),
hashes, hook-checks and sets approvedSha; ship() runs review -> stats -> ready -> ci again
without a new write-back. Close/reopen to retrigger a missing check (ADR-1203 "may") is not built.
The CI write-back (marker fleet:<task>:ci) runs once on the final outcome, also on a CI stop
(ciGuard), and keeps state.stopGate.
Cleanup runs after the shipped run-state write, from / with git -C <repo>.
```

## 7.3.0 notes (not 5.0.9 comments)

### `fleet_branch.py`, `branchSlug` (#43, L2177)

```text
Plan mode reads the local branches refs/heads/fleet/<task id>-* before the layout, with the
read-only program fleet_branch.py <repo> <task id> (label infra:fleet-branch, haiku, digest id
fleet_branch). It prints {slugs, owned, args, program, digest}: the slugs after
"fleet/<task id>-", sorted, at most 50, and (review fix) the owned ones: the sealed
refs/fleet/<task id>/plan names that branch and lists the source (kind:ref, a third argument).
A parked findings.json is no proof (another task's coder can write one). A task id that is not [a-z0-9][a-z0-9-]{0,31} exits non-zero.
One owned slug is adopted over the intake title's slug, so a re-run whose intake titles the task
differently keeps its branch, worktree and parked drafts. No owned slug, or the derived slug: the
derived slug (unowned slugs are named in a gate line). Several owned without the derived one:
needs_human with the branch list. A text source reads none. namesFor: an id slug longer than 24
characters is 15 characters, "-" and 8 hex of sha256(ref) (idSlug), so two long refs never share
a task id; a short one is unchanged.
```

### `scratch_copy.py`, `COPY_ROLES` (#54, L2189)

```text
The seven roles that build a throwaway copy (test judge, code judge, test writer, plan-audit,
the nonweakening sweep, scope-and-plan, pr-review) get scratch_copy_cmd ("python3 -I
<scripts_dir>/scratch_copy.py") as a role input. The program derives the scratch dir from the
worktree (<dirname(realpath(worktree))>/scratch, the fleet layout; review fix M1) and takes no
scratch dir argument. make <worktree> [<rev>] adds a detached worktree (hooks off) in a new
<scratch>/copy-* dir; with no rev it is HEAD plus every changed and untracked path of the
worktree (a temporary-index snapshot and diff-tree, as format_files.py does), deleted paths
deleted. run <worktree> <tmp> <argv json> [<env json>] runs argv with cwd <tmp> and no shell,
the program caps lifted for the child; it refuses a terraform-family program (terraform, tofu,
tfp, terragrunt, digger, atlantis) anywhere in argv or as the resolved argv[0], and a shell
(sh, bash, zsh, dash, ksh) followed by a flag cluster with c. An env PATH (absolute entries only)
goes before the program's PATH, but a dir in it that holds a
terraform-family name is refused: the primary guard is that the child resolves those names as
the agent PATH does (the verified nix shim, or nothing); the argv denylist (also env -S, git -c
alias.*, python -c, node -e, perl -e, ruby -e) is defense in depth. patch <worktree> <tmp> <file> <old b64> <new b64> replaces the
one occurrence of old in a regular file inside <tmp> (review fix B1: max:judge has no Edit or
Write tool, and the test writer's Edit rule covers the worktree only). remove <worktree> <tmp>
is worktree remove --force plus prune. run, patch and remove act only on a direct child copy-*
of the derived scratch dir that git worktree list registers. The roles relay nothing from it,
so it has no PROGRAM_SLOTS entry.
```

### `exclude_add.py`, `purge.py`, `parked.py retire`, format-plan (#9, L2008)

```text
Four compound shell forms moved into programs with the progCmd shape, so the same allow rules
match: the workspace step's info/exclude append (exclude_add.py <repo> <line>...: a line git does
not already ignore is appended once to the common git dir's info/exclude; relayed as exclude,
a warning line when unusable), the commit-plan retire of a used parked folder (parked.py retire
<dir> <used>: no-clobber rename, relayed as retire, a warning line when unusable), the bytecode
purge (purge.py <worktree>: os.walk with the old prune list, lstat only, {purged, args} with a
digest the script checks) and the plan-doc pre-commit run (format_files.py with select
{"mode": "plan"}: the fixers run in a scratch checkout, and a last run that still exits non-zero
on settled files is hook_failed; the script stops needs_human as the old prompt did). The push
output redirect stays a shell form (split out: the program rlimit and gh credential helpers).
The chunk writers write their chunk files with the Write tool (Max ruled Q4 (a)); settingsFor
adds Write(/<scratch>/**) for the run's scratch dir, and the workspace step rewrites a
settings.local.json whose content differs.
```

### `callers.py` cap (#40, #58)

```text
Max ruled (2026-11-17): only call-shaped hits (the name, optional spaces or tabs, then "(")
count toward MAX_SYMBOL_HITS (100). Every git grep -w hit is still listed and must be mapped:
dropping the bare hits would leave a constant or guard symbol with no listed occurrence. A
common name with many bare hits now meets the caller read budget (4 pages of 50) instead of the
cap.
```

## 8.0.0 notes (G1)

### `gate_tools.py`, `gateCensus`, `runGate`, `gatesNotRun` (G1, ADR-1315, ADR-1316)

```text
The census is a third slot of the preflight agent (gate_tools), so it adds no agent and no
retry: the preflight dispatch has no digest option. gateCensus never halts (G1-4): a relay that
fails the digest, the args [repo, AUDIT_IMAGE] or the shape check sets state.gateTools null
and logs one line. AUDIT_IMAGE is an argument, not a constant of the program, so the args check
proves which image the census looked at; any image that is not name@sha256:<64 hex> is never
passed to the runtime. The program uses which() on clean_path((repo,)) so a runtime or tool
planted inside the repo is never found or run; the python coverage row also reads <repo>/uv.lock, and a uv or tool planted inside the repo is still never found on PATH. The uv tier credits a coverage entry only when every coverage entry has exactly source = { registry = "https://pypi.org/simple" }; a directory, editable, path, git, url, virtual or other-registry source, or no source, is not credited, so a coverage package from inside the repo is never reported. 8.9.7 (yaadgaar #110, option a): the workflow passes the census python coverage row to cover_diff.py as its 7th arg (censusCoverTier: the digest-checked census only, "" without one; mutants keeps 6 args). On exactly `uv run --frozen coverage`, a bare pytest or a python -m pytest test_cmd runs coverage as `uv run --frozen coverage` (an argv list, never a shell string; no uv on PATH: not_run "no coverage tool: uv is not on PATH"; a lock with no coverage fails the `--version` probe: not_run); a `uv run` test_cmd keeps its own flags, and any other runner or tier keeps the old shapes. The plain baseline still runs the test_cmd as given. Review of #123 (Max: option B, an honest-coder gate): uv resolves coverage from the judged tree's uv.lock and pyproject, which the coder writes, on the uv tier and on a plan-approved uv run test_cmd; like conftest tampering this is an accepted residual (README threat model, ADR-1152, ADR-1325, ADR-1365). One accident guard: on the new uv path the judged uv.lock (its git object, size read first, 16 MiB cap) must still pin coverage from PyPI, else not_run "uv tier refused: ..." (it does not pick the coverage that runs, which comes from the base-lock venv); every uv run on the uv tier gets UV_NO_CONFIG=1. Review of #123 F1 (Max: prefill the cache from the base lock): the gate's UV_CACHE_DIR is fresh per run and the sandbox has no network, so on the new uv path cover_diff first runs, outside the sandbox, `uv sync --frozen --no-install-project --no-build --all-extras --all-groups --verbose --project <work>/base-project` (the base's pyproject.toml and uv.lock, from git objects; uv from clean_path((wt, scratch)), never the env PATH; an env with no UV_*, VIRTUAL_ENV, PYTHON* or RUST_LOG var but the gate env's UV_CACHE_DIR and UV_PROJECT_ENVIRONMENT (outside the worktree and the copy), UV_PYTHON=sys.executable, UV_PYTHON_DOWNLOADS=never, UV_NO_CONFIG=1, NO_COLOR=1; at most 300 s; a failure is not_run; review of 9e23242 M1: uv walks up from <work> and would take an ancestor pyproject.toml with a matching [tool.uv.workspace] as the root and read its uv.lock, so ws_refusal accepts the sync only when the --verbose stderr has "No workspace root found, using project root" or a "Found workspace root:" line naming the project dir, and no root line naming another dir; else not_run "uv cache prefill refused: ..."), then runs coverage inside as `uv run --frozen --offline --no-sync coverage` (uv run has no --no-install-project; a sync inside dies with its fresh overlay). A red uv coverage run after a green plain baseline is not_run (F3), never an error. runGate has no caller in G1: G2, G5 and G7 add
the gate steps (PROGRAM_SLOTS and INFRA_TIER rows come with them). gatesNotRun keeps the
judge-list union; state.gates entries carry the code round, so a result of an earlier round
never removes a gate, and a replan resets state.gates.
```

## 8.0.0 notes (G2)

### `cover_diff.py`, `infra:gates:r<n>`, `gateLeft` (G2, ADR-1316)

```text
The gate agent runs after its own reset (infra:build-reset:gates:r<n>, build key gates-r<n>,
with the PATH check), not inside the code judge's reset: the 3.1.1 rule (every guarded step is
preceded by its own check) and the B1-5 site set stay intact; the new site is gates:r<n>. The
env is test_cmd.env, then testEnvFor("cjudge", "gates-r<n>") (the judge's database, the gate's
own build dir; test_env wins). The program re-checks the pytest shape itself and runs nothing
else; its PATH guard is scratch_copy run's (an env PATH with a relative entry or a guarded IaC
name is refused, the which() comparison with the agent PATH, the guard dir in front). It
counts excluded lines as uncovered and a changed file the report lacks as wholly uncovered
(fail closed). The baseline runs first, so a red suite is not_run and a coverage failure after
a green baseline is a tool error (exit 1: runGate's retry, then gates). The code judge's
script_findings keeps the 7.x top level ({status: not_run, reason}: mutation, security_scan)
and adds coverage {status, reason, findings}. gateLeft expands the findings and that gate's
exemptions to path:line ids and uses G1's unruled, so a blank reason exempts nothing; it acts
only on a result of the same code round. The check sits right after the approve, before the
surfaces step (a converted approve spends no surfaces agent).
Deviation: python (pytest) only. go, rust and node coverage are not_run "unsupported" even when
the census names a tool; a later car may add them.
Security review: the child env has no COVERAGE_* variable (the build env sets COVERAGE_FILE);
--rcfile and --data-file are argv only; the data file and the report are in a mkdtemp() dir
outside <scratch> and the copy, so a conftest cannot find them by walking up. A changed file with
no executed_lines has no records of its own: wholly uncovered. A red baseline: not_run "baseline
red in scratch copy". Every diff: --text --no-textconv --no-ext-diff, -c
core.attributesFile=/dev/null, GIT_ATTR_NOSYSTEM=1, --diff-filter=AMT; a listed .py file with no
parsable hunk counts as wholly added. A changed non-python source file (by extension) gives
partial "not measured (not python): ...". The exemptions reason has no schema pattern keyword
(no role schema uses one); gateLeft's unruled refuses a blank reason.
Limit: in-process code under test can still tamper with the tracer (sys.settrace, the
coverage module's own objects). The gate is advisory to the judge; it does not stand against
a hostile coder.
```

## 8.0.0 notes (G3)

### `held_out.py`, `infra:held-out:write`, `heldOutWrite` (G3, ADR-1152)

```text
Transport: the script has no filesystem, so the examples reach the program the way the plan ref
does: base64 chunks in the write step's own prompt, written with the Write tool under
<scratch>/chunks/held-out-<nonce> (settingsFor already allows it), and checked per chunk by the
program. The step's prompt is the only one that carries them; no role prompt does. The planner's
list travels in planAndAudit's return under HELD_OUT_KEY, so any stripHeldOut copy (awaiting,
run-state, park) drops it; commitPlanAndRef gets it as ctx.heldOut (plan mode only).
One attempt, softDispatch, no opts.digest (a write step is not on the read-only retry list);
the agent's reason is never logged. Any failure seals held_out null: the ref always carries the
key from 8.0.0 on (absent = an older ref). No exit-3 chunk rewrite: a bad chunk is a failure, and
the program removes the chunk dir on every exit path (try/finally), refusals included.
Drop rules: when AND then both found verbatim in the plan doc (the doc at plan_path that hashes
to the staged plan_sha256), or given, when and then all equal to a visible example of any
criterion. A malformed example (criterion id not [A-Za-z0-9][A-Za-z0-9_-]{0,31}, a non-string
field, an empty when or then) is dropped too. dropped carries {criterion, index, why} with a fixed
why; a criterion id that fails the pattern is null, so no planner text reaches the log.
Choices: no examples -> no write step (held_out null, gate line); a build-time re-plan stores
none (held_out null, "not stored on a re-plan"): G4 reports not_run for a re-planned ref. No
PATH check before the step (as infra:stage-plan: the program runs no child process).
Residual for G4: if the agent dies after writing chunks and before the program runs, the chunk
files stay under <scratch>/chunks/held-out-<nonce> until the run's scratch dir goes. The store
blocks casual reads only (ADR-1152): roles have a shell and can read ~/.config.
```

## 8.0.0 notes (G4)

### `fleet-held-out-runner`, `heldOutRun` (G4, ADR-1152)

```text
Placement: in the code round, after infra:gates:r<n> and before the code judge's reset, behind its
own reset (infra:build-reset:held-out:r<n>, build key held-out-r<n>, with the PATH check: B1-5).
One capped agent per code round with a seal; reserve(10 + ...). No digest or drift retry: one
attempt, then a fixed-text stop. No hasher of its own (that would cost a second capped agent):
the code judge's judged() call keeps pre = the post-coder hasher, so its fp-post hasher stops a
runner (or the gate agent) that changed the worktree at fingerprint; the message names the code
judge.
Discriminator: the role returns store (ok|missing|mismatch|error), an enum, never the program's
stderr. missing -> not_run "store file missing on this machine"; mismatch and error -> needs_human
at gates ("held_out.py show: store <value>"); a store_digest off the seal -> gates; results that
are not exactly {criterion, index} for every sealed criterion and index 0..n-1, each once, with a
boolean pass -> gates. The comparison is canonical([criterion, index]) sorted, so a non-string
criterion or a string index does not pass by coercion.
Leak surfaces: callRole/checkRole/collect/requireOk/retryOnDrift copy r.reason, memory_notes or a
drift message (an enum value) into logs, prompts or the result. heldOutRun uses none of them: it
calls roleAgent itself, checks roleFileProblem on {role_file} only and driftOf as a boolean, and
rebuilds results from the three checked fields.
index: the 0-based position among that criterion's examples in store order (the script has only
per_criterion counts, so that is the index it can check).
Test env (security review): roleEnv("hrun", "held-out-r<n>", {HOME, TMPDIR, XDG_CONFIG_HOME,
XDG_CACHE_HOME, XDG_DATA_HOME, XDG_STATE_HOME} under buildDirOf("held-out-r<n>")). fleet_hrun is in
the verify-plan database list, so db_up makes it with its own user; the code judge's and the
coder's users cannot read it. roleEnv takes the extra vars before it builds test_env_prefix.
The build dir's teardown is free: build_dir.py reset deletes the whole <scratch>/build root before
it makes the keys it is given, and the next step after the runner on every path that goes on is
the code judge's resetBuild; a halt runs infra:build-clean. A store-missing return also reaches
the judge's reset. Not done: dropping fleet_hrun after the run (the container's teardown drops it
with the rest); the runner's own copy is under scratch_dir, removed by scratch_copy remove.
Throwaway test: the role appends the test to the criterion's frozen test file in the copy with
scratch_copy patch (old = a short unique tail of the file) and patches it back; max:judge has
no Write or Edit tool and scratch_copy run refuses python -c. No program change.
Null seals: no key -> "a pre-8.0.0 plan ref"; null and history.replans > 0 ->
"not stored on a re-plan"; null -> "no held-out example sealed". No reset, no agent. The in-run
re-plan path (buildFromRef with opt.full) reads the same ref object, so it derives the same reason.
gatesNotRun is unchanged: a failing round stores status "failed" (not ran), so held_out stays
listed; the approve is converted to fix_code anyway.
Harness default: an unscripted runner returns store missing (no store on the test machine), so
the happy run lists held_out with that reason; G4-1 scripts an all-pass runner.
Residual (ADR-1152): code under test can write anywhere the user can write, and the coder has
a shell that can read the store file directly; the env and reset measures block casual leaks only.
Residual: the runner is a model and can mark a failing example as passing; the gate catches
honest misses, not a colluding runner. A runner can claim store missing to skip the gate; the
gate then stays in gates_not_run and the PR states it (fail closed, not a pass).
Not used: gateLeft/unruled. A failing hidden example has no exemption path (the judge cannot see
the example, so it cannot reason about it); the conversion is unconditional.
```

## 8.0.0 notes (G5)

### Step 0: held_out never fails open across rounds (security review of G4, finding 1)

```text
heldOutRun keeps prev = state.gates.held_out. set() writes seen = prev.seen || status !== not_run
(ran and failed are set only after the store digest matched the seal). store missing with
prev.seen -> needs_human at gates; nr() keeps a prior failed result (failed, its reason and
findings, this round), so the approve check converts again. Only a round where every example
passes sets ran. Persistence: saveState writes held_out_seen; a resume sets state.gates.held_out
{status not_run, round 0, seen true} (round 0 never counts in gatesNotRun). The re-plan path
resets state.gates: a new build, a new store (held_out null on a re-plan anyway).
Both required tests stop at gates: a round-1 fail implies the store was read ok in round 1.
```

### `mutants.py`, the mutation slot (G5, ADR-1316)

```text
Layout: option 2, the 2nd slot of infra:gates:r<n>. gatePrompt already makes one RUN_EXACT Bash
call per slot (600000 ms each) and gateResult checks each slot's digest on its own; coverage (up
to 540 s) and mutants (up to 540 s) cannot share one Bash call, but one agent can make two. Cost
of the choice: runGate's one retry reruns both slots (coverage and mutants run again). No new agent, no new reset, cap +0 (the plan's infra:mutants:r<n> would be +2 calls,
+1 capped, reserve 11). The prompt now says "one after the other, never in the background or in
parallel": a background call escapes the 600 s cap and two copies would fight over worktree add.
Mutator: tokenize on the copy's file text (what the tests import), tokens on added rows only, a
token on one line only. FLIP and BOUND on OP tokens, BOOL on NAME, not dropped up to the next
token on the same line, decimal integer literals +1 and -1. Per line in token order; selection
round-robin, a round larger than the room left takes evenly spaced entries; ids m1.. in
(path, line, column) order, stable across the retry. More candidates than 200: ran, with
"<n> of <total> candidates sampled" in the reason (sampling is Max's Q4, not a budget hit).
A file that does not decode or tokenize: not mutated, partial.
Bytecode: PYTHONDONTWRITEBYTECODE=1 and PYTHONPYCACHEPREFIX in a fresh temp dir. Without them a
same-length mutant (== -> !=) written in the same second keeps mtime and size, and Python loads
the baseline .pyc: a false survivor. G5-1 asserts that == -> != is killed with real pytest.
Bound per mutant: max(10, 4 * baseline + 5) s; a timeout is killed (-9). The deadline (540 s, from
process start, so worktree add and the baseline count) raises Late: partial, the rest not_run.
Restore: put() writes a temp file in the same dir and os.replace()s it (a planted symlink is
replaced, never written through), then reads it back; a final git diff --quiet <tree> -- <files>
in the copy. A failure is sys.exit (non-zero: runGate retries, then gates). SIGTERM -> sys.exit,
so the finally blocks restore and remove the copy; a SIGKILLed run's mut-* dirs are removed by the
next run's sweep (worktree remove --force, rmtree, prune).
No cache (security review, HIGH): the first cut cached the result in scratch/mutants-cache.json
keyed by sha256([program sha, args]); every arg is predictable, and code under test (same uid)
can write the scratch dir, so a planted entry forged a clean ran for the run or its retry. No
workflow-held key exists for an HMAC (ADR-1307). The cache is gone: a digest retry runs the gate
again (rare; costs time, not safety); a leftover mutants-cache.json is unlinked unread.
cover_diff.py checked for the same class: it trusts its data file and json report, both in a
random 0700 mkdtemp dir outside the scratch dir and the copy, named only on argv; code under test
runs inside the coverage process and can tamper with the tracer anyway (G2's documented limit).
Exit codes: 126/127 (no runner) and pytest 4/5 (usage error, nothing collected) in a mutant run
exit non-zero (retry, then gates), never a kill; in the baseline 127 stays not_run (red). Any
other non-zero exit, a signal or the per-mutant bound (-9) is a kill.
FLEET_MUTANTS_DEADLINE: a test knob, read only as an integer 1..9999 and min(540, x); it can only
lower the deadline, which yields partial (fail closed). The child never sees FLEET_* or COVERAGE_*.
Routing: mutantsLeft(rulings, m) -- a ruling counts only with a target in MUTANT_TARGETS and a
reason unruled() accepts (a string id, a non-blank reason). Unruled survivors -> one finding;
each survivor ruled code or tests -> its own finding with the judge's reason; equivalent passes.
After the coverage check, lastRoundGate "mutation". No kill-rate stop (Q6).
For G6: the tests target is routed to the coder with a note today; G6 replaces that branch with
the fix_tests augmentation round (surviving_mutants, new test_files, re-freeze).
```

## 8.0.0 notes (G6)

### The augmentation round (G6, ADR-1316)

```text
Where: the code loop, after mutantsLeft. mutantsLeft keeps G5's findings, but a survivor ruled tests
carries {mutant} and the array carries unruled (the count of survivors no ruling covers). With
unruled > 0 nothing changes from G5: every finding goes to the coder (stripped to target code).
Else the tests ones run the round; the code ones become the next coder round's findings.
Stops before the round: updRound -> review (ADR-1220 R6: no writer or re-freeze on the forge's
merge); augAt set (a round already ran this run) -> gates. Both say "one round per run".
The new file: testable[0]'s first test file whose basename is test-named (^test_, _test., .test.,
-test., .spec., Test.; never conftest.py or a config file; else its first; no testable: gates),
_mut<m> inserted before an optional _test and the extension. Same dir, so pytest, jest and go
collect it. A test_cmd that names files explicitly will not run it; mutants.py drops <paths> and
runs the whole suite, so the survivor survives again and the 2nd tests ruling stops (fail closed).
The script cannot see whether the path exists (the hasher maps are summaries; hash_diff rows carry
no values), so the writer role says needs_human when it exists and the judge checks the diff.
Wiring: aug = {c, orig, files, mut} lives while the round runs. aug.c is testable[0] with
test_files = [new]: same id, so roleEnv's w_<id> database, writerKey and routing all hold.
frozenFiles.push(new) before the round: hashedFiles is the same array, so the writer-round hashers,
the re-freeze, the next coder's frozen_tests, the gates' exclude json and changed_defs all see it.
testLoop(pending, null): writers first (null code findings, so no judge-first round). augIn() adds
surviving_mutants and frozen_tests to both writer prompts; the judge gets surviving_mutants; a
revise to aug.c.id keeps aug.c. Without aug every prompt is byte-identical to G5 (G6-5).
afterWriters: og(path) is hash for a path in aug.orig, so an edited original frozen test stops at
hash, reported or not (the pre hasher is the code judge's state, equal to frozen on every key).
Then red_kind kills_mutant on every test and each id in a covers (\b id \b, so m3 is not m30).
freeze({round, criteria: [], files}): allowed = files only, and kind must be added.
writerOut[c0.id] is put back after the round, so a later judge-first detour sees the original
writer's report. Resume: a frozen resume (freeze_digest) after the round is refused like any re-freeze (refreezeLog).
A run-state resume: saveState writes aug_files (state.augFiles, only after a round); the resume
pushes them into frozenFiles before hasher:resume (else its maps would lack the key and the maps
digest would refuse every resume), refuses a non-array, a non-string or an already frozen path at
resume, and sets augAt -1 (no second round in the resumed build).
Red/green: no one-mutant mode in mutants.py (a new arg changes its sha, keys and digest: not cheap).
Green: the next round's coder must report frozen_tests_red_at_start false (augAt + 1 === m).
Kill: the next round's mutation run; a 2nd tests ruling stops at gates.
Cap: 13 agents per round (writers reset, writer, path check, format, post hasher, hash diff,
judge reset, judge, judge fp hasher, purge, freeze hasher, re-freeze hash diff, freeze ref); 2
resets and 1 path check are uncapped: 10 capped, inside reserve(1 + 5 + 0) and reserve(3).
The round in code round 3 still runs, then the loop top stops at cap (as a fix_tests detour does).
```

## 8.0.0 notes (G7)

### The security gate (G7, ADR-1315, ADR-1316)

```text
Digest: skopeo inspect --raw docker://docker.io/openfantasy/audit-lab:latest (2026-11-18, read only,
no pull, no run) gives an OCI index; its sha256 is cc0d88ec...b66b, the Digest skopeo reports. The
image label revision is e3c3ec2; plugins/audit-lab/docker/ is unchanged since (semgrep 1.175.0,
gitleaks 8.30.1). The fully qualified name avoids podman's short-name prompt.
Image config: Entrypoint ["sleep", "infinity"], User unset, WorkingDir /workspace. So each run sets
--entrypoint, -e HOME=/tmp (semgrep writes ~/.semgrep; --read-only), -w /tmp (no ignore file in
the cwd), and --pull=never (podman and docker pull a missing image at run time by default; the
preflight pull is the only network step). Not verified against a real container here (no run).
Rootless podman maps --user <uid> to a sub-uid: the scan dir is chmod 755/644 so it can read it.
gitleaks 8.30.1 (source, cmd/root.go, cmd/directory.go): dir [path]; -r - is stdout (a file path is
test-created and removed up front); -f json is needed with -r -; --exit-code N on leaks; a scan
error exits 1 even with findings; an unknown flag 126. So 99 means findings, 0 clean, else error.
semgrep: without --error, findings exit 0; 1..n are errors; the JSON errors list (a file it could
not parse) gives partial, not ran.
Evasion routes closed: the scan dir holds only the changed production files' judged blobs (no .git,
.gitignore, .semgrepignore, .gitleaksignore, .gitleaks.toml, .semgrep*), --disable-nosem, the grep
flags nosemgrep and gitleaks:allow (a secret), rules from the base, results filtered to added lines.
Exemptions: gateLeft("security_scan") gives the code ids no reasoned exemption covers; every line of
a kind secret finding is left whatever the exemptions say.
Step 0: augName(testable, m) is the one generator; the resume accepts aug_files only as [augName(
testable, r)] for r in 1..MAX_CODE_ROUNDS, normPath-equal, relative, no .. (G6 accepted any string
list that was not already frozen, and [] set augAt -1 silently).
Census: mutation builtin for python only (mutants.py: pytest and python source, else not_run).
Security review of G7 (4 fail-opens): (1) config/ignore files were dropped from the scan dir and a
diff of only those files gave ran; now each path component in SKIP is renamed _fleet_<name> and the
result paths map back (dst); a collision exits non-zero. (2) semgrep's default ignore list (tests/,
vendor/, build/ ...) applies when no .semgrepignore exists: checked with host semgrep 1.172, only
pkg/a.py of six files was scanned; an empty /src/.semgrepignore and --max-target-bytes=0 scanned
all six. paths.scanned is checked for every .py/.js/.mjs/.cjs/.jsx/.ts/.tsx file: a miss is
partial. (3) secrets sort first and are never cut. (4) span: start..end, the added lines in it.
```

### G7b: literal pathspecs, byte-safe names, no truncation (security review of G7)

```text
Pathspec: `git diff -U0 ... -- <name>` read the name as a pathspec. `:(glob)*.py` matched every
top-level .py file (their hunks merged under one path); `a[1].py` matched itself and a1.py. A name
that is not UTF-8 was decoded with 'replace', so the re-encoded name matched no file: sec_scan
dropped it (no rows: a fail-open), cover_diff and mutants stopped on cat-file. Fix: the fallback the
review allowed, not one split diff. Patch output is not NUL-delimited (-z covers name/raw output
only), header names are C-quoted for ", \, tab and newline even with core.quotePath=false, and a
type change prints two sections, so zipping one patch with --name-only is fragile. Instead:
GIT_LITERAL_PATHSPECS=1 in os.environ (every git call, the mutants restore check included; the test
child of cover_diff/mutants gets the value it had before), names via os.fsdecode (surrogateescape,
so subprocess and open() re-encode the same bytes), show() before the digest (backslashreplace:
caf\xe9.py; never 'replace', which can merge two names). Fail closed: a listed name whose diff does
not start with "diff --git " exits non-zero. A section with no hunk is still G2's wholly added.
Truncation (sec_scan): more than CAP (200) non-secret findings exits non-zero (retry, then gates:
needs_human). partial now means only "not every file scanned" or "only the always-on part ran".
Not changed: cover_diff's own CAP on uncovered lines (partial with a cut list; out of scope).
Live check (2026-11-18, real podman 5.8.6 through the agent shim, image pulled by preflight's
gate_tools.py): semgrep 1.175.0 and gitleaks 8.30.1 ran under --read-only --user <uid>:<gid>
--network none, HOME=/tmp, -w /tmp, --entrypoint resolved on the image PATH (/usr/local/bin);
the rootless uid read the 755/644 scan dir; `image exists` finds the image by its index digest
(RepoDigests holds the index and the amd64 manifest digest). Found: gitleaks prints a name that is
not UTF-8 with U+FFFD, so rel() missed it and the secret was dropped (ran). Fix: safe() gives such a
component an ASCII scan name, _fleet_x<hex of its bytes> plus its extension (if ASCII); the
collision check covers it. The agent podman shim refuses a mount source under /tmp, /var/tmp or
/dev/shm, so a repo there (a temp clone) had its scratch dir there and every run errored twice on
security_scan and stopped at gates (fail closed). Fixed in G8 (below).
```

## 8.0.0 notes (G8)

### The sec_scan scan dir (Max ruling 2026-11-18)

```text
The scan dir is a per-run dir $XDG_CACHE_HOME/fleet/sec-scan/run-<16 hex> (~/.cache when unset;
a relative value is a non-zero exit, as policy_init and held_out.py do). Order: the two skips
(an unpinned image, no runtime) stay partial and come first; then the cache path is checked
(relative, or its realpath under /tmp, /var/tmp or /dev/shm or their realpaths: a non-zero exit),
all before the first runtime call (image exists). After the image and rule checks: fleet/ and
fleet/sec-scan/ are made 0700 if missing; each must lstat as a dir (never a symlink) owned by
this uid, else a non-zero exit; then chmod 0700 (an existing looser one is tightened; umask
masks mkdir). The sweep removes entries named run-<16 hex> that lstat as a dir (a symlink is
never followed) with an mtime over 86400 s old; any other name is kept. The per-run dir is made
inside the try, so the finally removes it on success, on a tool error and at the deadline; a
SIGTERM handler (sys.exit, as in mutants.py) unwinds through the finally too. Only a SIGKILL
leaves one; the next run's sweep removes it a day later. Before the first run the realpaths of
src and rules are checked again.
Mapped uid: the per-run dir and its files stay 755/644 inside the 0700 parents. The runtime
makes the bind mount as the user, so the parent mode does not matter to the container; the
mapped uid only reads the mount itself. Live re-check (2026-11-18, podman 5.8.6 through the agent
shim, the pinned image, a fixture repo under /tmp, XDG_CACHE_HOME unset): ran, with semgrep and
grep shell=True, and gitleaks github-pat in pkg/keys.py and in a non-UTF-8 name (caf\xe9.txt);
~/.cache/fleet and ~/.cache/fleet/sec-scan 0700, no per-run dir left.
FLEET_SEC_SCAN_DEADLINE: a test knob like FLEET_MUTANTS_DEADLINE (an integer 1..9999, min(540, x));
it can only lower the deadline, which is a non-zero exit (fail closed).
Tests: a temp XDG_CACHE_HOME under ~/.cache (harness cacheHome(); the test repos stay under
tmpdir()). v800_pathspec's runProg passes one too.
```

### The code judge's script_findings top level (G8)

```text
SCRIPT_FINDINGS_GATES replaces SCRIPT_FINDINGS_NOT_RUN at the code-judge site only. Its status
stays not_run, and its reason keeps the "fleet v2: " prefix that build_task_run pins; the role
text reads only coverage, mutation and security. SCRIPT_FINDINGS_NOT_RUN stays for the test judge
and in GATE_DEFAULTS (the gates_not_run reasons before a code round has a result).
```

### #62 acceptance: agent counts (G8)

```text
From the harness happy runs (plan with confirm ask, then build): calls and agents are the v4_s3
pins; capped is measured with the master
931e844 harness and the 8.0.0 harness (state.agents minus PATH checks, build resets and the PR
tail, at the result; the build teardown runs after the result). The "#62 only" column is
derived from the per-car deltas, not measured:

run          7.4.0 calls/agents/capped   #62 only (B1, B2)   8.0.0 (with the gates)
plan (ask)   22 / 22 / 17                20 / 20 / 16        21 / 21 / 17
build        68 / 67 / 41                60 / 59 / 40        64 / 63 / 42

B1: -7 build calls (PATH checks, uncapped). B2: -2 plan calls (-1 capped: pr-convention was a
tail label) and -1 build call (capped). G2 and G4: +2 build calls each (1 capped each). G3: +1
plan call (capped). Token counts are not in the harness; the smoke run gives the real ones.
```

## 8.0.0 notes (car F: reviews A and B)

### A-H1 and the G2 ruling: earlier gate results, a red baseline

```text
runGate's state.gates[g].seen ORs 1 (ran), 2 (ran with findings) and 4 (partial with findings)
over the build. Stop at gates: not_run with any mark, partial with mark 2 or 4 (security review of
car F: a partial after a partial with findings lost them too), or a reason that starts "tree red".
A partial after a clean ran goes on: changed non-python source is a legal partial. Cost: a fixed
partial-with-findings round followed by a partial stops (needs_human), fail closed. The
check is in runGate (the one place every gate result lands), so no code-round site changes. A
re-plan resets state.gates (a new build). The run state's gates_seen holds the three marks
(coverage, mutation, security_scan; held_out keeps held_out_seen); a resume sets {not_run, round
0, seen} and accepts only an integer 0..7 for one of the three names.
Red baseline: the programs run test_cmd again after read-tree -u --reset <base> and git clean
-ffdxq (untracked and ignored files of the tree's run go: a planted file or a cache cannot make
the base red and turn "tree red, base green" into the environment not_run) in the same copy,
inside the same 540 s deadline (a mutants deadline hit there is partial, as any other). The
signal is the reason prefix, not an exit code: a non-zero exit would get runGate's retry, which
reruns all three slots (up to 3 x 540 s) before it stops.
```

### A-H2: the gitleaks config

```text
gitleaks 8.30.1 (the image's) with no --config uses its embedded default, whose global
[allowlist] paths skip lock files, node_modules/, go.sum, vendor/, site-packages, *.dist-info and
binary extensions. Checked live (podman 5.8.6 through the agent shim, the pinned image): the
default and `[extend] useDefault = true` both found only pkg.py of five files that hold one
github-pat. skills/build-task/gitleaks.toml is config/gitleaks.toml at tag v8.30.1 (sha256
e163e53b...9caf) with only the global paths list removed (the global regexes and stopwords and the
per-rule allowlists, such as an @octokit README, stay); GITLEAKS_SHA256 pins it as RULES_SHA256
pins sec-rules.yml. It is mounted in /rules beside fleet.yml; semgrep --config /rules ignores the
.toml (live: errors []). Live result with sec_scan.py: ran, secrets in package-lock.json,
yarn.lock, go.sum, node_modules/x.js and pkg/keys.py. A gitleaks release that changes the rules is
a new copy and a new pin (the image digest is pinned too).
```

### MEDIUM: A-M3 to A-M8, B-M1 to B-M3

```text
A-M3: the review asked for PYTHONSAFEPATH on the coverage children. coverage's execfile honors
sys.flags.safe_path, so with -P the copy's cwd is not on sys.path and a repo whose tests import
the package through python -m pytest goes red. The launcher work/cov.py (runpy.run_module
'coverage', alter_sys) puts the private work dir first, so `import coverage` finds the real
package; the tests still get the cwd. json keeps cwd = the copy (relative_files).
A-M4: no PYTHONSAFEPATH either (same reason). The copy has no .git: fill(rev) reads rev into a
private index (GIT_INDEX_FILE=work/idx) and checkout-index -a into the copy. The restore check is
hash-object --no-filters against rev-parse <tree>:<path>. Residual: code under test runs as the
same uid and can still read the fleet worktree beside it and diff against that; mutation is a
signal against reward hacking, not against a hostile coder.
A-M5: security_scan reads its scan dir before any code under test runs in this gate step. Residual:
the coder's own earlier runs (the test writers', the judge's suite) run as the same uid, and a
detached process they left can still change files; the scan reads the judged tree's blobs.
A-M6: the filter is a plain substring check on when and then together (one alone is common text).
A-M7: the ask branch comes before the IaC and build branches; the re-plan is staged and committed.
B-M1/B-M2/B-M3: every bound sits under the 600000 ms Bash cap: 540 s per test run, 480 s per pull,
560 s per program (FLEET_SCRATCH_RUN_DEADLINE, FLEET_GATE_TOOLS_DEADLINE, FLEET_DB_UP_DEADLINE
lower them for tests, never raise them).
```

### Security review of the MEDIUM fixes; LOW

```text
A-M6 review: red() walks the plan object (arrays and objects, HELD_OUT_KEY skipped) and replaces a
string leaf that holds an example's when and then, both normalized (lowercase, whitespace runs
collapsed). Redact, not halt: the planner authored the examples, so this guards leaks, not
tampering. Cost: a visible example that happens to hold a held-out pair is redacted too.
B-M1 review: store "timeout" stops at gates in every round. not_run would let code under test that
hangs skip the gate; fix_code would loop a slow but correct test.
A-M4 review: the copy is work/copy (work = mkdtemp, under the gate's TMPDIR); the lstat check runs
before hash-object, which follows a symlink. The worktree path stays readable by the same uid; a
sandbox is task #75.
A-L9: the payload carries ids; an older payload without ids is not filtered (the workflow and the
program ship together).
A-L10: atexit removes the chunk dir once it is proven under scratch; a dir outside scratch exits
first and is never removed.
A-L11: the sweep runs in both build_dir modes; every earlier step has finished at a reset. A swept
copy-* stays registered as a worktree until the next git worktree prune (scratch_copy make prunes).
A-L12: capPath = logPath + 200 characters, at display only; the exemption match uses the raw id.
A-L13: a non-rule YAML is skipped silently (the gate stays ran); est: int(min(float, 1e9)).
A-L14: not implemented: the dependency audit and the ruff unused-code check.
A-L16: ~/.claude/settings.json (read only): PostToolUse with no matcher runs yadgar's
post-tool-capture. Claude Code runs hooks for subagent tool calls (not checked live in a Workflow run), so the held-out write step's prompt (base64
chunks) and the runner's show output can reach it. Documented in the threat model; nothing filed.
B-L5: db_sweep 150 s total under RUN_180S; push probe: one dry run of 120 s, under RUN_180S.
```

### 8.0.1 (yaadgaar #76): the run lock and the two seal checks

```text
Root cause (daneel y41, runs wf_2c6446c2-8c7 and wf_91d66fbc-31d): two plan runs on one task chose
one branch and worktree. The reuse rule checks "branch matches + clean" only. B adopted A's
worktree; the planners overwrote each other's plan doc; A's stage-plan hashed B's bytes; A's
plan_ref_write committed B's later edit; verify-plan-commit ran after update-ref.
lockClaim: infra:run-lock (default agent, haiku) runs parked.py claim. Plan mode: after intake (the
task id) and before branchSlug, so a text input is locked too. Build mode: after preflightStep and
before workspaceStep (the spec said "after load-ref", but load-ref runs inside buildFromRef, after
the workspace step; the task id is PLAN_REF_NAME_RE on tiny.plan_ref, the same id the sealed ref
names). state.lock is set when the relay says claimed, before its digest check, so a claimed but
broken relay is still released (nonce-matched, harmless). confirm "auto": buildFromRef runs from
planMode, so build takes no second claim.
lockRelease: last in main's finally (after buildTeardown and dbTeardown, so a next run never sees
the old run's teardown). agentT directly, as dbTeardown: no halt, no reserve; a failed release is a
warning gate line. capped() subtracts !!state.lock: the claim sits outside the cap.
Stale: > 12 h by started (or mtime when the file does not parse). The claimer renames the lock to
.stale-<old>-<new> and lstat()s the renamed file: an inode other than the one it judged stale
means another claimer won in between; that live lock is linked back (link fails when a third
lock exists) and the claim reports held.
Seal 1: plan_ref_write.py reads plan_sha256 from the decoded message (JSON) and compares it with
sha256(doc) before hash-object -w. Exit 1 (sys.exit text), never 3 (3 means rewrite chunks).
Seal 2: plan_dsn.py prints plan_sha256 of the bytes it read at infra:format-plan, the last step
before the audit (the audit runs writeback=false). planAndAudit returns it as auditedSha from the
approving round; commitPlanAndRef compares stagedSha with it at both call sites (plan and
re-plan), before heldOutWrite.
```

### 8.10.7 (yaadgaar #189): no CI write-back for a stop inside an in-run re-plan after update-branch

```text
buildFromRef's code-round loop runs in try { ... } catch (e) { if (e instanceof Stop && state.prUpdated)
await ciWriteBack(ciStopCode(e.gate, e.reason)); throw e; }. Every plan_wrong site in that try is
return planWrong(...) (or return testJudgeReplan(tl)); planWrong returns replan's promise. In an async
function a try does not catch the rejection of a promise it returns (only return await is caught), so a
Stop thrown inside an in-run re-plan never reaches that catch, and ciWriteBack does not run for it.
This was so in 8.9.40 (one dist) and is so after the split (8.10.0): there replan runs in the parent
after the child returned, and ciWriteBack lives in the child. engine-split.md section 5.2 (D7) assumed
8.9.40 wrote back; that was wrong (corrected there).
Ruling (ADR-1627): accept it. A Stop inside an in-run re-plan after update-branch runs no ciWriteBack.
The path is rare, the stop outcome is still reported, and the write-back is a report, not a gate: no
safety cost. No code change; tests/v8100_split_delta.test.mjs pins the behaviour. A change would need a
seam change (a parent-side write-back or a child call), since replan runs in the engine.
```

### 8.10.7 (yaadgaar #190): the gate uv cache on a frozen resume; cover_diff on a `uv run` test_cmd

```text
Residual 1 (option b): the gate UV_CACHE_DIR is fresh per run nonce, and on a full run the test judge
(gate tier, network) warms it before any gate. A frozen resume runs no test judge. The 8.10.3 prefill
(uv sync --frozen --no-install-project --no-build from the base lock) fills the locked wheels only; a
packaged project's sandboxed uv run installs the project editable and needs its build backend (e.g.
hatchling), which is not in uv.lock: not_run "baseline red ... (exit 2, 2): the environment".
uvWarm (child): on a frozen resume with a test_cmd that starts with "uv ", before the coder (so before
the first gates step), after resetBuild("uv-warm", ["uvwarm"]), one judge-type agent infra:uv-warm runs
the test_cmd once in the worktree, with network, exactly as the test judge runs it: env <test_cmd.env>
<test_env_prefix> plus uvTestCmd's UV_PROJECT_ENVIRONMENT and UV_CACHE_DIR (roleEnv("tjudge",
"uvwarm"): the gate cache, its own venv), <paths> = the frozen test files. Option (a) (fetch
build-system.requires on the host: unpinned, unhashed) and option (c) were rejected.
No verdict: the exit code is logged only, a failed or missing result stops nothing, and no gate reads it
(ADR-0645: a warm cache only lets the gates run; no gate verdict logic changed). hasher:uv-warm after it
must equal the state before it (sameState with the resume hasher's state); else the run stops at
fingerprint, as a judge that mutated the worktree. It touches no frozen file.
Exposure: the warm runs the live worktree, which on a frozen resume can hold an earlier run's coder
edits (pyproject.toml included). That is the same exposure as the round-1 code judge on any run: it runs
the coder's tree with network on the same gate cache.
Residual 2: cover_diff.py runs the shared UV_PREFILL block for a `uv run` test_cmd too (as mutants.py
since 8.10.3). A sync that does not start is noted and the runs go on; a refused or failed sync is
not_run and wipes the gate cache. A judged uv.lock or pyproject.toml that differs from the base gives
not_run with that reason on a failed sandboxed run; on a red tree run the reason starts with "tree red
with a uv.lock ..." (as mutants.py), so runGate's /^tree red/ still stops at gates (security review of
b85d3ab: the first push worded it without that prefix, which turned that stop into a skipped gate). The
block is unchanged, so UV_PREFILL_SHA256 holds.
Residual 1b (no code change, a known limitation): the host prefill drops every UV_* var, credentials
included, on purpose. With a private or authenticated index the sync fails, wipes the gate cache and the
gate gives not_run, never a pass.
```

### 9.0.14 (yaadgaar #249)

```text
The sentence at line 4528 ("The program re-checks the pytest shape itself and runs nothing else") now holds only
for a repo with no root Cargo.toml. With a root Cargo.toml in the judged tree and a `cargo test` test_cmd,
cover_diff.py takes its Rust branch: one locked `cargo fetch` of the plan base into a per-run cargo home, then
`cargo llvm-cov` in the sandbox (offline) over the copy, and a lcov report mapped onto the added lines of the
changed production .rs files. The pytest and uv paths, the UV_PREFILL block and sandbox.py do not change.
```

### 9.0.15 (yaadgaar #255, #253)

```text
The code loop's last round (m = MAX_CODE_ROUNDS). #255: the fix_tests, clippy and augmentation loop-backs stop
there with codeOut("") before testLoop/freeze: the fix_tests and clippy ones after their edge (a no-progress or
budget stop still wins), the augmentation one after its own site, owner and file-name checks and after a second
edge("code.aug", 1) site (pinned in v902), before frozenFiles, state.augFiles and state.augMut change. #253: a fix_tests with no code finding, no test conflict and no earlier pass sets extraPass; the next
iteration skips the top-of-loop cap and the counter increment and runs round m again with the label token
rk = m + "t" (every label of the loop, the held-out runner's included). After the coder: an ok status,
frozen_tests_red_at_start === false and the post-coder tree equal to the freeze tree, else codeOut(""). The
counter never passes 3, so the EDGES caps, loopProblem's hi.code and the seen bounds are unchanged. edge(): a
code-counter edge whose round already has an entry in a code-counter seen list stops through fp.stop(String(n)).
Side effect: the early stops leave state.at at CODE or TESTS (it was FREEZE), so repair.judgment, when it runs,
adds the last judge's findings to the re-plan.
```

### 9.0.16 (yaadgaar #256)

```text
After the gates step, suiteRelay("infra:suite:r<m>") runs suite_run.py in its own judge-type agent (first versions
of 9.0.16 ran it as a 4th gates slot; the delta review moved it out, so no text the code under test writes reaches
the gates relay). One attempt, no retry; a null, failed or unusable relay is no record, never a stop; the result is
digest, program, args and status checked. The relay is outside the agent cap (state.suites, left out of capped() as the census is); the code round still reserves 11. suiteRecord() accepts only
status ran, timed_out false, exit_code 0, passed an integer > 0, failed exactly 0, errors 0 or null (security review
of the first 9.0.16 commit: exit 0 with no parsed summary is no evidence), and x.tree === args[1] === the judged tree;
else null and no suite_record input. judged() (opts.suiteRecord) sets r.suite_result from the record unless the
judge's own suite_result is failing. The program's env is testEnvFor("cjudge", "cjudge-r<m>"): the judge's build
dir, emptied by the judge's own reset after the gates step. Measured 2026-12-25 on ccpm 550a181: node --test is
red in the sandbox.py sandbox (v901_diff_harness, also red alone) and green on the host (4383 tests) and in an
unsandboxed scratch copy, so suite_run.py runs unsandboxed, as the judge's run does. Second security review: the
counts are free text the code under test can also print (as it can fool the judge's own run). counts() reads only the
runner() format of the test command (node, pytest, cargo; any other runner: null), exactly once (cargo: its lines
summed), with no other runner's format in the output; else null, and suiteRecord() rejects null counts. A structured
report (junitxml, a reporter file) was not added: no one form covers node --test via npm, pytest and cargo, and code
under test can write that file too. Third review: the program kills and probes the process group (os.killpg(pid, 0), up to 5
s) before it reads the output. Fourth review: the log file (and its digested sha256, length and pre-judge check) is
gone: a setsid or double-forked descendant leaves the group and could rewrite any file after a check. Fifth review: the
tail field the fourth review added is gone too: test output would reach the gates relay agent (gatePrompt relays
every slot) and the judge as prompt text. The record holds only program-made values (tree, exit code, counts,
command, source); a green record is proved by exit 0 and the exact counts. The counts parsers are
exact (node's whole summary block, a pytest banner of known parts, cargo results paired with
their running lines). judged() gets a clean suite_result (counts and testCmdText(test_cmd), the PR test block's
command). B1 (delta review): Popen runs [unshare, --user, --map-current-user, --pid, --fork, --mount, --mount-proc,
--, argv...]; unshare comes from clean_path((wt, scratch)) and passes a self-check (python -I -S -c '') first, else
not_run. Inside, /proc shows only the run's pids, and the procfs mount cannot be unmounted there (EPERM, checked on
this host), so /proc/<host pid>/fd is out of reach. The drift re-dispatch (retryOnDrift) reuses the first prompt, so it carries the
same suite_record.
```

### 9.0.17 (yaadgaar #258)

```text
planAndAudit gets the planner's output from plannerOut(ctx, plannerIn, sfx), the one place a plan is produced; every
line after it runs unchanged on what it returns. With no ctx.deltaBase (round 0, a resume, the build's plan_wrong
re-plan, which builds its ctx by hand) it is the old callRole + requireOk. With one (replanWithFindings sets
deltaBase from ctx.validatedOut) it calls callRole with PLANNER_DELTA_SCHEMA (the full properties, optional, plus
delta), deferCheck and noRetry. A non-ok status goes through checkRole + requireOk as before. A reply with delta:
applyPlannerDelta(base, reply) then contractProblem on the merged object. A reply with no delta: today's retryOnDrift, checkRole and collect.
A delta problem: one callRole under label + ":full" with the full schema, noRetry (checkRole halts on drift: that call
is the round's one retry). outSnap is jclone(plan) taken before red() and keptSymbols mutate it; ctx.validatedOut
is outSnap only when the round had no contract drift. Review of #215: applyPlannerDelta refuses a delta whose set lacks one of DELTA_REQUIRED (held_out_examples, tldr,
plan_diff), and the full reply's drift retry runs under SCHEMAS[role]. schemaMiss covers type, enum, required, properties,
additionalProperties and items, the keywords SCHEMAS use.
```

### 9.0.18 (yaadgaar #257)

```text
relayT(prompt, opts) wraps agentT for the program relay paths (dispatch and its read retry, softDispatch, resetBuild,
pathRecheckOne, censusAgent). slimType(opts) gives RELAY_AGENT for a JUDGE_AGENT or INFRA_AGENT call whose label is a
SLIM_LABELS name, whole or before ":" (review of #216: read-only names only), while SLIM_RELAYS is true and state.slimOff is null; the call sites keep their own type, so
dispatch's readRetry branch, the halt class and PR_STATE_READS still read the base type. slimMiss(schema, r) is "no
result", "no object" or "a schema miss" (schemaMiss on the post-programSchema schema), fixed words only. A slim throw
counts as a miss, except an engine Stop (gitdirStop, any halt inside agentT) and a throw once budget.remaining() is 0:
both are rethrown, no fallback, no latch. On a miss,
state.slimOff = "fallback" (the latch), then slimAgain(opts) refuses a base INFRA_AGENT call (a write step may have
written) and a pending safety stop, else counts the fallback as the step's own retry (pathChecks, pages, tail; else
one capped agent, the census too, refused at MAX_AGENTS); a refusal is a gate line and no stop and
agentT runs once on opts as given. The answer goes back to the caller, whose digestRetry and args checks run on it.
main(): args.slim_relays must be a boolean when present; false sets state.slimOff = "arg" before the first agent.
state crosses the engine split seam, so the child keeps the switch and the latch.
```

### 9.0.19 (yaadgaar #259)

```text
suiteRecord(x, args, tree) returns {tree, exit_code, passed, failed, errors, command, source, red} or null: the same
binding as 9.0.16 (relayDigestOk in suiteRelay, x.args === args, x.tree === args[1] === tree), then integer counts;
red when exit != 0, failed > 0 or errors > 0, else green only with passed > 0. The code loop: roundNeed is the round's
reserve; after the suite relay, sRetry (red, !ex, !tc, coder ok, suiteRetryAt !== m, !suitePre, capped() + roundNeed
<= MAX_AGENTS) appends a counts-only "suite record:" finding to coderFindings, takes edge("code.suite", m) and
continues; the loop top reads suiteRetry: no cap check, no budgetStop (edge already ran it), no round increment, rk
m + "s". judged() strips red from opts.suiteRecord and sets suite_result from it unless the judge's own run is red; claimGreen
(a green run with counts the judge claims over a red record) is returned with {r, state}. After the approve check, a
red record: claimGreen or suitePreFail(cj.suite_result) halts needs_human (J_BUILD, "gates", fixed reason); else
fix_code (gate "suite"). No agent claim skips the red handling. suite_run.py: did_not_start(text, code, direct) after the deadline check,
before emit('ran'); NOT_STARTED is fixed text; LAUNCH maps an exec OSError to exit 127.
Review of #217: suiteRecord returns a red record with null counts for status ran, an integer exit != 0 and counts
that did not parse; suiteRedText then says "counts not parsed". suite_run.py calls did_not_start(text, code, direct):
ANSI stripped; any LOOSE, NODE_RE or PYQ_RE match is never not_run; the module rule needs direct_runner(argv). preNamed (a judge's suitePreFail) only gates sRetry.
lastSuiteRed ({tree, text}, reset at each pass, set after the judge) adds the hint to codeOut's reason.
```

### 9.0.20 (yaadgaar #252)

```text
Plan mode: wrapsToolsProblem(plan.wraps_tools) halts at gate commands (after the test_cmd allowlist); planFacts seals
wrapsToolsOf(plan.wraps_tools) ([{tool, program}] or null); roundSnapshot carries wraps_tools only when the plan has
tools, and relaxedReasons adds "wraps_tools dropped <tool>" (wrapsDropped, engine only); DELTA_SET lists wraps_tools.
replan() (build mode) compares ref.plan_facts.wraps_tools with the new plan's and appends the dropped tools to
p.relaxed before commitPlanAndRef seals it. buildFromRef: wrapsTools = wrapsToolsOf(pf.wraps_tools) (a malformed
sealed value halts at commands), probeOff the not_run reason. The code round's reserve and roundNeed add 2 when
wrapsTools && !updRound. After got.end() (every approve converter and hookGate passed), before the commit:
toolProbe(wrapsTools, rk, {common, criteria, test_cmd, plan_commit, code_tree}, jc.state, mainWt, hashedFiles):
a terraform-family name (FORBIDDEN_WORD_RE) is not_run before any agent; else resetBuild, reserve(2), the role agent
(JUDGE_AGENT, scratch_copy_cmd with FLEET_SCRATCH_RUN_DEADLINE=300, tool_check_cmd = progCmd scratch_copy which
<worktree> <sorted names json>), the fp-post hasher against jc.state (judge mutated worktree: fingerprint stop), the
role checks, then tool_check: programProblem + relayDigestOk(progKeys("scratch_copy:which")) + exact args + exactly
the names, each a boolean, else contract. An absent tool is not_run; fixtures (at most 5, unique ids, shape and result
enums, a wrong one with target code or plan and a finding of 1-2000 chars, else target null) off schema is contract.
Wrong fixtures: state.gates.tool_probe failed, return {code, plan, ids}; else fewer than 3 that ran is not_run, else
ran. The caller: a plan finding takes edge replan.judge then planWrong("tool-probe"); a code finding is fix_code
(lastRoundGate tool_probe, edge code.fix). GATE_DEFAULTS gains tool_probe (TOOL_PROBE_NOT_RUN). MAX_TEST_ROUNDS 2.
```

### 9.0.23 (yaadgaar #265)

````text
versionBumpOnly(sec, obligations) (shared region) returns {from, to} or null: count 1, unknown null, truncated false,
the raw section text full-matches "^- Version bump: N.N.N -> N.N.N\. Recommended: N.N.N\.$" with N = (0|[1-9][0-9]{0,5}),
same major and minor, patch + 1, Recommended equal to the target; open_decisions_mention false and
open_decisions_headings 1 (plan_hash.py sections mode prints both; planSectionsProblem requires a boolean and an
integer >= 0; sectionsOf carries them); exactly one obligation of kind version_bump whose whole instruction
full-matches "^[Bb]ump the version V -> V\.?$" (V = N.N.N as above) with the captures equal to from and to, in order.
Plan mode: vb = ua && !ciAdv ? versionBumpOnly(pc.sections, p.planFacts.repo_obligations) : null; vb drops the open
decisions text from odWhy and autoDecide("open_decisions", "pass", versionBumpReason(vb)). commitPlanAndRef takes
ctx.decideBump (plan mode passes ua): sealAt counts ctx.gates when the staged section passes. Build mode rerunGates:
the same check under state.unattended && !ciAdv before the ask. replan(): the open-decisions ask is skipped when the
check passes and ciAdv is null (the ciAdv branch still asks); the unattended build branch records the decision.
Third security review: plan_hash.py version_bump_only(d) on the raw bytes: (False, None, None) unless every byte is
< 0x80 and no control byte but \t \n; re.I open[\s_-]*decision matches once, its line is "## Open decisions"; fence
lines (lstrip(' ') starts with ``` or ~~~) are even and all before that line; the non-blank lines after it up to a
line starting with "#" are one _VB_LINE fullmatch with the patch rule. Keys version_bump_only_eligible (BOOL),
version_bump_from / version_bump_to (STR_OR_NULL); versionBumpOnly requires true and equal from/to.
Review of #221 (B1): version_bump_only also returns not eligible when the text holds '&', '<' or a backslash, or a '>'
count other than 1 (the canonical line's "->").
Security review of 18bc0a3: also not eligible when the text holds '[', ']' or '~', or when the fold
re.sub('[^a-z]', '', text.lower()) holds "opendecision" other than exactly once.
````

### 9.0.24 (yaadgaar #261)

```text
suiteRetrySame(held, tree, m) (engine) is true only when held.round === m, held.tree and tree are non-empty strings,
held.rec.tree === held.tree, held.rec.red === true and tree === held.tree. The sRetry branch sets suiteHeld = {round:
m, tree: h.fingerprint.tree, rec: sRec} (the post-coder hasher's tree of the pass whose record was red). The next
pass reads same = sr && suiteRetrySame(suiteHeld, h.fingerprint.tree, m) after checkScripts (h: the retry pass's own
post-coder hasher, digest-checked) and clears suiteHeld. same: no gates reset, no runGate, no suiteRelay; sRec is the
held red record; state.gates keeps the results of the same tree (round m); the gate log line "suite record r<m>s: tree
<t> is unchanged since the red record of r<m> -> the gates and the suite are not run again; the held red record (...)
-> the code judge reads it (red)". sRetry is false (suiteRetryAt === m); the held-out runner and the judge run as
before, and judged() sets suite_result from the red record. No auto_decisions entry (that list holds unattended
decisions only). Not same (another tree, a non-string tree, no held record): the full gates and suite run.
The held record's env (its args[3]) names the judge build dir of r<m> (cjudge-r<m>), not r<m>s: the skip reuses a
record whose env differs from the retry pass's only in that build dir name; tree, command and program sha are equal.
```

### 9.0.26 (yaadgaar #260)

```text
suite_run.py has three parts for #260 (comments DEPS_BEGIN, DEP_WALK_BEGIN, INSTALL_BEGIN):
dep_roots(wt, tree): tracked paths (with their dirs) and package roots ({''} plus the dir of each package.json or
pyproject.toml with no DEP_NAMES or .git component); more than 64 roots: none.
dep_walk(src, dst=None, links=True): (sha256, None) or (None, reason); sorted os.walk, no link followed; a JSON line
[dir rel, name, st_mode, sha256 of bytes (O_NOFOLLOW read, fstat mode) | readlink text | null] per entry; with dst it
writes each entry there from the same bytes and mode (dir modes last). links: dep_link_ok resolves each link one
component at a time from its dir ('..' from the physical dir, each link met expanded, at most 40 hops); every visited
path is inside the root or dep_locked (exists; a link: not owned by this uid; else not owned by it, no o+w, no g+w
for one of its groups or 65534); else external_link. fifo/socket/device: special; > 200000 entries: too_large; any
OSError: unreadable.
Baseline mode `baseline <wt> <plan base>`: fleet_gitdir; base^{tree} else not_run. 1. for each root and DEP_NAME: an
existing, untracked, ignored (check-ignore <rel>/) path with no symlinked parent is deleted (rmtree; a link or file
unlinked): removed. 2. per root: an UNSUPPORTED lockfile in the base tree -> an installs entry `unsupported`;
package-lock.json + package.json (npm-shrinkwrap.json too) -> npm; uv.lock + pyproject.toml -> uv. Target checks:
DEP_PATH_RE, no symlinked parent, parent dir exists, target absent (else target); check-ignore <rel>/ (else
not_ignored); unshare and the tool on the trusted PATH (else no_tool). The base blobs go to <scratch>/inst-*/p
(their sha256 in locks); the tool runs there through WRAP (the suite namespace, network shared, caps dropped,
/run/user tmpfs), preexec lift, its own group killed after, env {PATH, HOME, TMPDIR, LANG} plus npm_config_cache,
userconfig, globalconfig (files in the work dir), ignore_scripts, update_notifier, fund, audit, or UV_CACHE_DIR,
UV_PROJECT_ENVIRONMENT=<wt>/<root>/.venv, UV_NO_CONFIG=1, UV_PYTHON_DOWNLOADS=never. NPM_ARGV `npm ci
--ignore-scripts --no-audit --no-fund --no-update-notifier`; UV_ARGV `uv sync --frozen --no-install-project --no-build
--all-extras --all-groups --verbose --project <work dir>` (printed with <work dir>), refused unless uv_root_refusal
(cover_diff's ws_refusal) passes. npm: <work>/p/node_modules renamed into the worktree (copytree on EXDEV). Status
ok|failed|timeout|refused|unsupported|not_ignored|target|no_tool|delete_failed; the delete runs only right before an
install that runs (after the target, ignore, tool, ancestor and npm prefix checks), and what a run that failed left is
deleted again; a delete error is delete_failed, never a crash (review of 951abcd, nits 2 and 3). Deadline 420 s for
the step (FLEET_SUITE_INSTALL_DEADLINE may lower it). 3. dep_dirs(wt, btree, None): dirs = the ones installed ok with
a digest; every other eligible dir is skipped not_installed and deleted. Prints {status, reason, tree (the arg), dirs,
skipped, installs, removed, args, program, digest}; PROGRAM_KEYS "suite_run:baseline".
Run mode, 5th arg {path: digest} (DEP_PATH_RE keys, 64-hex values; none is {}): host checks (tracked, symlink,
not_dir, not_ignored/unclear, no_baseline), then dep_targets makes each mount point (0700, real parents); LAUNCH argv
<report fd> <JSON [[src, dst, digest], ...]> <argv>: per pick the paths are re-checked (die 125), a tmpfs (nosuid,
nodev, 0700) on dst (else mount_failed), dep_walk(src, dst, False) copies, chmod dst, remount MS_RDONLY (die on
failure), dep_walk(dst, None, False) re-reads; equal to the baseline: bind dst over src, remount that bind read-only
with the locked flags kept (die on failure); else umount2(dst, MNT_DETACH) and the reason. The report {i: [ok,
reason]} goes on the fd, closed before capset and exec; the parent requires exactly the pick indexes, each [true,
null] or [false, <DEP_REASONS>], else not_run "a read-only dep mount failed in the run". deps = dep_record(mounted,
skipped).
Engine: suiteBaseRelay("infra:suite-base", ["baseline", mainWt, planBase], "Verify") right after the policy step of
buildFromRef (unattendedOn), before the frozen resume read, ship() and the test loop: every build, before any role
agent of the build. Outside the agent cap (state.agents++, state.suites++). The result is {} unless the relay is ok,
digest-checked against PROGRAM_KEYS "suite_run:baseline", its args equal, status ok, tree = args[2] and dirs an array;
each entry with a string path and a 64-hex digest is kept. The suite relay's args gain JSON.stringify(depBase || {}).
deps is in PROGRAM_KEYS.suite_run and typed in PROGRAM_OUT (dirs, skipped, installs, removed too). suiteRecord adds
deps (x.deps.digest) and dep_mounts (x.deps.mounted.length), both null unless x.deps is an object with a string digest
and a mounted array. suiteRetrySame also needs held.rec.dep_mounts === 0. The judge's suite_record input is unchanged.
Measured 2026-12-28: the baseline step with npm ci of a 433-package lockfile (jest, typescript, eslint, vite,
@babel/core; 117 MiB) and an empty npm cache: 2.25 to 2.79 s wall; is-number alone about 0.4 s. In the namespace: copy
plus digest 0.23 to 0.25 s for 6000 to 8700 entries. A synced uv .venv mounted read-only: uv run pytest, uv run
--frozen pytest and .venv/bin/pytest pass.
Security review of 951abcd: (1) a root whose node_modules path fails DEP_PATH_RE is skipped before anything is
appended (one skipped {".", bad_root_name}); (2) each dirs entry carries manifests [{path, sha256}] of MANIFESTS
(package.json, package-lock.json, npm-shrinkwrap.json, pyproject.toml, uv.lock) present at its root in the base; the
engine passes {path: {digest, manifests: {path: sha256}}}; the run recomputes them from the judged tree
(manifests_of) and skips lock_changed on any difference; the arg's keys must be <root>/<MANIFESTS name>; (3) NPM_ARGV
ends --workspaces=false --prefix <work dir>; the work dir is tempfile.mkdtemp(prefix='max-inst-', dir='/tmp')
(FLEET_SUITE_INSTALL_TMP, tests: another absolute parent); any ancestor holding a ROOT_MARKS entry (package.json,
package-lock.json, npm-shrinkwrap.json, node_modules, .npmrc, pyproject.toml, uv.lock, uv.toml) refuses; npm first runs
NPM_PREFIX_ARGV (npm prefix --workspaces=false) under the same env and counts only when it prints the work dir
(refused, exit_code null). Measured again: 2.43 to 2.61 s for the 433-package lockfile (the move is a copy across the
/tmp boundary when it is another file system).
Review of 951abcd (functional): dep_walk leaves every __pycache__ dir, and a node_modules dir's top-level .cache and
.vite (NODE_CACHES), out of both the digest and the copy, so an import's .pyc or a tool cache written after the
baseline does not change it, and the read-only copy holds no .pyc (a planted one is never copied; a sourceless .pyc
outside __pycache__ stays in the digest). LAUNCH makes empty .cache and .vite dirs in a node_modules copy before the
read-only remount and mounts a writable tmpfs (64 MiB) on each, by both paths, after the binds. Which suites use the
worktree .venv: none of the uv ones. The suite env (testEnvFor("cjudge")) sets UV_PROJECT_ENVIRONMENT and
PYTHONPYCACHEPREFIX to the judge's build dir, so `uv run pytest` syncs its own venv and writes no pyc into the worktree,
and a bare pytest comes from the trusted PATH, which has no worktree entry. The .venv mount matters only when a
wrapper (make test, an npm script) calls .venv/bin itself. Agents run with the same prefix, so their uv run installs
the project into their own build-dir venv, not the worktree .venv; a project install into the worktree .venv (its
dist-info, .pth and editable finder) is not excluded and fails closed (changed_since_baseline).
Limit: a dependency the PR adds is not in the base lockfile, so it is not installed; a test that imports it stays red.
Residuals: the install itself trusts the registry and the base lockfile's integrity hashes (npm ci checks them); the
namespace's owner uid can enter it (nsenter) while a run is live; the baseline program deletes what an agent or a
person left in the ignored dirs.
```

### 9.0.28 (yaadgaar #263)

```text
The first part of this block describes the first cut (39ce16c). Its seal marker in the copy (.fleet-probe.sealed,
"put refuses after the marker", seal <wt> <tmp> <specs>, args [wt, tmp]) is superseded by the reviews below: the
seal state is in the scratch dir, seal takes <wt> <tree> <tmp> <specs>, and its args are [wt, tree, tmp].
probe_scan.py <worktree> <base> <tree> <exclude json>: fleet_gitdir, then diff-tree -r -z --no-renames --raw
--no-abbrev base tree; a deleted entry, a non-100xxx mode (symlink, submodule) or an excluded path is skipped. Kind:
EXT by the lower-case extension, SHELL_NAMES (makefile, gnumakefile, justfile), or for an extension-less name a
SHEBANG rule; no kind: not scanned. A blob over MAX_BLOB (1 MiB) is a hit (oversize += 1); else RULES[kind] searches
the bytes (comments and strings count). Prints {hits, scanned, oversize, langs, error, args, program, digest};
digest = sha256 of the canonical {hits, scanned, oversize, langs, error, args, program}. Any git failure: counts 0,
error "git could not read the changed files", exit 0.
buildFromRef code round: progs += {name: "probe_scan", args: [mainWt, cdBase, codeTree, frozenFiles json]} when
probeNa; probeScanGate(got("probe_scan"), scanA) replaces the plain n/a: digest, args, ints and error checked; hits >
0 -> tool_probe not_run "undeclared external program call in <n> changed file(s); ..." plus a warnings entry {gate:
"tool_probe", criterion: null, round, reason}; unusable or error -> not_run SCAN_BAD plus a warning; else n/a.
tool_compare is n/a there.
scratch_copy.py: Refuse, sandbox_pinned, checked_path(wt, argv, env) (the run checks, sys.exit -> raise Refuse),
launch(sandboxed, wt, tmp, argv, env, path, deadline, split) -> (code, late, text, err, why); split sends stderr to
its own file. sandbox-run refuses "refusing a probe run before the seal" when <tmp>/.fleet-probe exists and
<tmp>/.fleet-probe.sealed does not. put refuses after the marker. seal <wt> <tmp> <specs>: 1..5 specs, each exactly
{argv (1..64 strings, each 1..4096), expect (null or a non-empty subset of EXPECT_KEYS: exit int 0..255 or
zero/nonzero; the two lists 1..8 strings of 1..200; stderr_empty bool)}; the .fleet-probe/ tree regular files only;
seal = sha256 of canonical {specs, files: {rel: sha256}}; files and specs.json to <scratch>/probe-seal-<seal> (a
staged dir renamed in); the marker O_EXCL last. Prints {seal, fixtures, count, args [wt, tmp], program, digest}.
compare <wt> <rev> <tree> <seal> <env>: the seal dir re-read and re-hashed (else not_run "the seal is missing or
changed"); count < 3 -> not_run; no pinned sandbox -> not_run; a copy-* at rev, read-tree -u --reset tree, the files
written under .fleet-probe/; per spec with expect: checked_path (Refuse -> refused), launch(True, ..., min(100,
left), split=True); why -> not_run "sandbox unavailable"; late -> timeout; failed entries {key, index, expected}.
The copy is removed in finally. ran < 3 -> not_run; else ran. Prints {status, reason, seal, results, args, program,
digest}.
Reviews of 39ce16c: seal <wt> <tree> <tmp> <specs>: tree_reserved (git ls-tree of .fleet-probe and
.fleet-probe.sealed) refuses; the copy's index must equal tree (diff-index --cached --quiet); the seal digest binds
tree (seal_digest(specs, files, tree), a tree file in the seal dir); the state is <scratch>/probe-sealed/<copy name>
and <scratch>/probe-round-<tok>/ (mkdir exclusive) /seal, each O_EXCL|O_NOFOLLOW,
read back only when it names an existing probe-seal dir. run and sandbox-run refuse while the round has no seal;
sandbox-run refuses a copy with .fleet-probe/ and no copy state; put refuses a sealed copy. compare <wt> <rev> <tree>
<seal> <round> <env>: round_sealed must equal seal; the seal's tree must equal <tree>; tree_reserved -> not_run;
restore_new walks dir fds (O_DIRECTORY|O_NOFOLLOW, the file O_CREAT|O_EXCL|O_NOFOLLOW); launch(..., cap=OUT_CAP):
RLIMIT_FSIZE FSIZE_CAP (soft and hard) in the child, cap + 1 bytes read per stream; over the cap or MemoryError ->
mismatch {key output_size, index null, expected OUT_CAP}. probe_scan.py reads the blobs through one cat-file --batch
(a feeder thread, the output parsed as it comes; an oversize blob's first 256 bytes, the rest skipped). surfaces():
p.soft (probe_scan): got(slot) returns the slot on a not-ok status; got.end() does not stop when only soft slots are
null. buildFromRef: h.changed paths ^\.fleet-probe(\.sealed)?(/|$) -> tool_probe failed and a fixed fix_code finding
before toolProbe. toolProbe: tok (see the review of 94db263 below); seal_cmd = progCmd(seal, worktree, code_tree); the seal args are [worktree,
code_tree, tmp]; probeCompare passes tok as the 5th arg. COMPARE_KEYS gains output_size (coder text: "the output was
over <n> bytes").
Review of #225: probe_scan.py counts any extension-less file that starts with #! as a shell hit (no shebang table);
it is best-effort and evadable, not a security boundary (aliased or built-up calls, unlisted languages, Dockerfile and
package.json scripts are missed). tree_files refuses a file over PUT_MAX and more than PUT_FILES files. probeCompare
gives not_run when a ran relay holds fewer results than sealed fixtures or fewer than COMPARE_MIN matches. A failed
seal still uses up the round (its probe-round dir is made first), so that round's compare is not_run.
Security review of 94db263: launch(..., cap) reads cap + 1 raw bytes per stream and returns over (bytes > cap) as a
6th value; compare uses it. round_tok(scratch): the dirs build/<n>/tool-probe-r<m> under <scratch>, sorted, joined by
newlines, sha256, first 32 hex (None when none); an env FLEET_PROBE_ROUND off [0-9a-f]{32} or off that id exits 2. The
engine's tok = sha256Hex("build/" + safeName(nonce) + "/" + k)[0:32]; no variable on the probe's commands. run and
sandbox-run: the round gate, then the copy gate (.fleet-probe/ and no copy seal) for both; an unsealed copy's run
writes <scratch>/probe-ran/<copy name>. seal refuses a copy with a run record and refuses with no active round.
toolProbe returns {code, plan, ids, seal, env, k, tok} once its agent ran (null on the early not_run returns); seal is
the reply's seal when digest-checked, args[0] the worktree, fixtures == fixtures.length and 0 <= count <= that.
probeCompare(pr, rk, worktree, planBase, codeTree): no seal or count < 3 -> tool_compare not_run with no agent; else
infra:probe-compare:r<rk> (reserve 1, agentT, no retry); the relay must match its digest, args, the seal, n results
f1..fN with known words and keys. A mismatch -> state.gates.tool_compare failed and coder findings
"program compare: fixture <f>: expect.<key>[<i>] expected <JSON, 300 chars>"; judgePrior and the gate line name the
fixture and keys only. status not_run -> its reason when COMPARE_REASON_RE matches. gatesNotRun lists tool_compare
when this round recorded it and it is not ran or n/a. roundNeed and fleetSize.est_agents: 3 per probe round.
```

### 9.0.27 (yaadgaar #264)

```text
toolProbe: eid(f) = "f" + (index + 1); set("failed"), routed (finding prefix and fixture) and ids use it; the agent id
keeps its schema check and is never used. Absent tool reason: "tool absent or not visible in the sandbox: <names>".
scratch_copy.py which: tools all false; with sandbox.py at SANDBOX_SHA256, a spec {worktree, common, cwd "/", argv
[py -I -S -c <snippet> <names json>], env os.environ + PATH=_RAW_PATH, git false, check true, result} runs through
sandbox.py run (timeout 120 s, lift); tools come from the last stdout line only when started is true, exit 0 and the
object holds exactly the names with booleans. Keys and digest unchanged.
put: dir fds from <tmp> (O_DIRECTORY|O_NOFOLLOW), mkdir(dir_fd) then open(dir_fd) per segment, the file
O_CREAT|O_EXCL|O_NOFOLLOW (modes 0755 and 0644 under the umask); an OSError on the walk or the open is the
symlink-or-file refusal, an existing file the exists refusal; an OSError on the write unlinks the file (dir_fd) and
exits "fixture write failed: <file>: <strerror>".
wrapsDropped(before, after): per old entry "wraps_tools dropped <tool>" or, when kept with another program,
"wraps_tools moved <tool>" (relaxedReasons and replan()).
replan() passes withheld: who === "tool-probe" to planAndAudit; ctx.withheld: planFindingsStop halts with
withheldText(findings, plan) (count, the plan's own criterion ids, WITHHELD_NOTE) and no named options; the audit
advisory lines become one withheldText line; the off-verdict halt gives the verdict (or "off the schema") and
withheldText; the plan-sweep warnings give WITHHELD_NOTE. requireOk(who, r, note): note stands in for r.reason;
plannerOut and the plan-audit call pass WITHHELD_NOTE when ctx.withheld.
Security review of #223: callRole(..., schema, note) and retryOnDrift(..., buildKeys, note) apply
withheldReply(role, r, note) to each reply as it arrives (before retryOnDrift and checkRole): reason = note; a status
outside ok/failed/needs_human, a verdict off VERDICTS[role], a REQUIRED_ON_OK enum value off its list, and a
role_file/shared_file name or sha256 off its pin become WITHHELD_TOKEN "(withheld)"; a non-object ref becomes null.
plannerOut, the plan-audit call and the plan sweep pass the note under ctx.withheld; the format-plan gate line and the
delta-refused gate line give WITHHELD_NOTE.
Second security review of #223: withheldReply sets memory_notes to [] when present. infra(..., route, note): a
not-ok halt gives the note (and "(withheld)" for a status off failed/needs_human). planAndAudit wh (the note or null):
the plan_path, planner-wrote, test_cmd, criterion test-args and scope halts, the plan/test_cmd, plan path, risk tier
(planFacts values), callers, component and sweep-trigger gate lines, ff.refused's note and ff.hook_head give wh or a
count; format-plan's infra gets the note; hookGate(what, paths, surface, rs, counts) names other paths by count.
commitPlanAndRef ctx.withheld (replan passes who === "tool-probe"): stage-plan's infra note, the commit-plan halt
reason, the dirty paths and the sealed line's plan_path. replan()'s IaC autoDecide names a count.
Third review of #223: fmtOther and ff.refused give "<n> path(s)" under wh; infra:replan-reset gets the note, and its
head / superseded_head are quoted only when they match SHA_RE (else "(withheld)") in a tool-probe re-plan; the
commit-plan digest-mismatch halt quotes WITHHELD_TOKEN for r.plan_commit under ctx.withheld.
Fourth review of #223: replan() sets state.withheld = WITHHELD_NOTE (who tool-probe) right after the replan-worktree
check and sets it null before each return (autoGates failure, the build hand-off, the awaiting ask); a stop ends the
run inside it. agentT returns withheldAgentReply(r) after gitdirStop: with state.withheld, reason = the note plus
each of GITDIR_MARK, RELAY_CAP_MARK, CALLERS_CAP_MARK, CALLERS_DISK_MARK the raw reason held; status off
ok/failed/needs_human = "(withheld)"; memory_notes []. verifyPlanCommit relayProblem under ctx.withheld: "returned
<status or (withheld)>: " + WITHHELD_NOTE.
Sixth review of #223, the sink rule (shared region, by gate()): SINK_NOTE (WITHHELD_NOTE = SINK_NOTE), SINK_TOKEN
"(withheld)". gate(msg): under state.withheld msg = sinkLine(msg) (sinkLabel: a leading infra:/role:/hasher: label,
then ": (withheld)"). autoDecide: reason SINK_TOKEN under state.withheld. main's return (both): sinkOut(out): a
no-op without state.withheld; else SINK_KEEP keys as built, reason fixed (awaiting: the confirm text; a stop:
"<label or re-plan>: stopped (<stop_class>, gate <stop_gate>) in a probe re-plan; details withheld (...)"),
needs_max_section fixed (the failed check only), recover's options each SINK_TOKEN, every other key sinkValue
(a sha, a status or class word, a number, a boolean or null stays; any other string SINK_TOKEN; object keys outside
[a-z_][a-z0-9_]{0,40} dropped). replan(): the window stays open on its {out} returns (main redacts) and closes only
before the {build} hand-off.
Review of the sink rule: replan()'s awaiting extra adds replan_relaxed {wraps_tools: wdr, other_count: p.relaxed
items not in wdr} and replan_iac_paths (iac.length), both in SINK_KEEP. SINK_RELAXED_RE (shared):
"wraps_tools (dropped|moved) <WRAPS_TOOL_RE name>"; sinkLine keeps a "re-plan relaxed: " line whose items all match
it; sinkOut maps warnings to {gate: sinkGateId, criterion: null, round, reason: the text if a re-plan-relaxed warning
matches SINK_RELAXED_RE, else SINK_TOKEN} and gates_not_run to {gate: sinkGateId, reason: SINK_TOKEN}.
buildFromRef: probeNa = !wrapsTools && "wraps_tools" in pf; then state.gates.tool_probe status PROBE_NA ("n/a",
not in GATE_STATUS) and gate "gate tool_probe: n/a (...)"; gatesNotRun skips a gate whose round status is n/a.
fleetSize.est_agents += 2 * (max(0, floor(est_rounds)) + 1) when planFacts.wraps_tools (est_rounds not a number: 1).
```

### 9.0.29 (yaadgaar #273)

```text
changed_defs.py dist compare (gen_skipped): every rule of 8.10.0/8.10.2 unchanged (a gained or removed dist name is
always a defs entry). A finding's (first, last): nb.get(x) or nt[x] (was nt.get(x) or nb[x]). New key src_new:
[{name, at}] for each gained name (x in nt, not in nb) with no match of (?<![A-Za-z0-9_$])x(?![A-Za-z0-9_$]) in the
src blob at base (x != "meta"; no src blob: none) and gen_one_binding(nt[x] text, x), at = its defs at; sorted by
(at, name). gen_one_binding (Max's ruling "Strict allowlist"; replaces the R1/N1 denylist scans): False unless
(1) every char is 0x20-0x7E, LF or tab, and none is \ / or backtick; (2) none of ++ -- += -= *= %= &= |= ^= ** << >>
&&= ||= ??= occurs; (3) _GEN_TOKEN tokenizes the whole text: whitespace [ \t\n], identifiers, numbers
[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)? (an identifier char or '.' right after one: False), '...' / "..." on one line,
punctuators === !== == != => <= >= && || ?? ?. ( ) [ ] { } ; , . ? : ! < > + - * % =; a '[' token whose next token
is a string: False; (4) each '=' token has an identifier right before it and, before that, const (the token before
const not . or ?.) or let (let the first token, or the token before let one of ; { }); (5) no identifier of
_GEN_BAD_IDS (for while do var eval Function constructor globalThis global self window Reflect import require with
__proto__ prototype defineProperty defineProperties setPrototypeOf assign arguments delete);
(6) the head regex matches ([export] [async] function[*] x | class x | let|const x), and over the tokens after the
head: a token after the statement ended (';' at depth 0, or the depth-0 '}' of a function/class body), or the first
token of a line at depth 0, is False; at depth 0 ',' or var/let/const/function/class is False; depth < 0 False;
the end needs depth 0 (and an end for a function/class head). Module bindings are covered; global-object property
writes are closed best-effort only (rule 5). Calls and method calls on base objects still clear.
srcNewCleared(relayed, allowed): the src_new entries whose name is a whole allowed_additions.symbols entry (SYMBOL_RE;
a dotted entry clears nothing). buildCallerFindings skips a defs entry with no mapped hit only when name and at match a
cleared entry; buildCallerCheck logs each. Call site: allowed = planFacts.allowed_additions.symbols (sealed facts).
```
