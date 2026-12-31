# Changelog

## [9.0.29] - 2026-12-28

### Fixed

The build caller check stopped a build as `callers` after the code judge approved it, on dist findings the plan had
accounted for (yaadgaar `#273`). Both fixes touch the dist compare of `changed_defs.py` (8.10.0, 8.10.2, yaadgaar
`#113`). No finding is dropped by the program, and a finding clears only by Max's ruling below (ADR-1822).

- A new src definition in a dist clears only by the plan's allowlist (Max's ruling "Allowlist"). A new column-0
  definition in `plugins/max/src/build-engine.js` is an addition, so the src scan does not report it. Its copy in each
  dist is still reported as a definition the dist gains. A plan cannot map an addition. The finding clears only when
  BOTH hold:
  1. its name has no word occurrence anywhere in the src at the base (no declaration, use or comment);
  2. its name is a whole entry of the plan's `allowed_additions.symbols` (a dotted entry such as `TABLE.fx` clears
     nothing).
  - `changed_defs.py` cannot see the plan. It keeps the `defs` entry and also lists it in a new output key,
    `src_new` (`{name, at}`), when (1) holds and the gained segment passes a positive token grammar (Max's ruling
    "Strict allowlist"). Anything the grammar does not name means no mark (fail closed):
    1. every char is printable ASCII (0x20-0x7E), LF or tab; no `\`, no `/` (so no comments, regex or division) and
       no backtick (no template);
    2. none of `++ -- += -= *= %= &= |= ^= ** << >> &&= ||= ??=` occurs;
    3. the text tokenizes fully into identifiers, strict numbers, one-line quote strings (`'...'` or `"..."`) and
       the punctuators `=== !== == != => <= >= && || ?? ?. ( ) [ ] { } ; , . ? : ! < > + - * % =`. A number is
       `[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?`, and an identifier char or `.` right after it means no mark (so
       `0..constructor` and `0x1f` never mark). A `[` whose next token is a string means no mark (a computed key
       such as `['constructor']` or `[]['constr' + 'uctor']`);
    4. a lone `=` appears only right after `const NAME` or `let NAME`. No `.` or `?.` may stand right before
       `const`. A `let` must be the first token or stand right after `;`, `{` or `}`: elsewhere, sloppy code reads
       `let` as an identifier, and `if (0) let` followed by a new line `shared = ...` writes `shared` (ASI);
    5. none of these identifiers occurs: `for`, `while`, `do`, `var`, `eval`, `Function`, `constructor`,
       `globalThis`, `global`, `self`, `window`, `Reflect`, `import`, `require`, `with`, `__proto__`, `prototype`,
       `defineProperty`, `defineProperties`, `setPrototypeOf`, `assign`, `arguments`, `delete`;
    6. the head is `[export] [async] function[*] NAME`, `class NAME` or `let|const NAME`; after it, at bracket depth
       0: no `,`, no `var`/`let`/`const`/`function`/`class`, nothing after the statement ends (`;`, or the `}` that
       closes a function or class body), and no token that starts a line; the brackets balance.
  - So the segment makes no assignment at all except `const`/`let` declarations of new locals: module bindings
    are covered. Writes to properties of the global object are closed best-effort only, by the identifier list of
    rule 5. Calls and method calls on base objects still clear, such as `TABLE.list.push(x)` or `shared(x)`:
    module state can change through properties and calls, never through a binding write. The rules replace the
    denylist scans of review rounds R1 and N1.
  - `src_new` is in `PROGRAM_KEYS`, `PROGRAM_OUT`, `INFRA_SCHEMA` and the printed keys, and the digest covers it; a
    relay without it fails.
  - `buildCallerCheck` clears a `defs` entry only when `src_new` lists the same name and `at`, and the sealed plan
    facts' `allowed_additions.symbols` names it. The gate log names each cleared entry.
  - These still stop: a name the base src holds (a shadowed global such as `parseInt`, a second declaration on a
    base line, a plain reference such as `const f = name;`), a new name the plan does not list (a side-effect
    `const`), a gained segment that binds more names (`const fresh = 1, parseInt = ...`, also over two lines, or an
    indented declaration that joins it), a gained segment with any assignment or update
    (`const fresh = parseInt = ...`, destructuring, `for ... of`/`in`, `(x)++`, `o.p = ...`, `let a = 1; a = 2;`), `eval`, `Object.assign`,
    a constructor chain, a template, a regex or a comment, a move between dists, a new same-named pair, a swapped
    seam-stub pair, a removal, and a dist-only edit or hand-added dist definition (the dist is no longer fresh, so
    it is scanned as a normal file).
- A dist finding names the base line. The dist compare named a definition the dist holds at both ends by its tree
  line. The src scan and `changed_symbols` cite base lines, so a mapped dist definition read "mapped only elsewhere"
  once an addition above it moved its lines. This hit the seam stub `buildFromRef`: it has two src declarations, so
  its dist finding stands by the 8.10.2 rule, and the plan mapped it at its base line. The finding now names the base
  line; a definition the dist gains keeps its tree line. The finding still fires; it is now mappable.
- Not changed: a Python module-level block replaced after a one-line assignment still names that assignment
  (8.9.33, yaadgaar `#174`). The real stop of `#273` keeps `mode (plugins/max/scripts/plan_hash.py:111)` for this
  reason: the plan changed the `if` block under `mode` and did not map `mode` (follow-up yaadgaar `#274`).

## [9.0.28] - 2026-12-28

### Added

Two additions to the real-tool probe (yaadgaar `#263`, ADR-1867). Both can only add a loop-back or a `not_run`. Neither
clears a stop, turns red into green or stops a run, and no gate gets weaker (ADR-1822).

- The backstop for an undeclared `wraps_tools`. A new program, `probe_scan.py`, reads the changed blobs of the judged
  tree against the base tip (git objects by id; after update-branch the PR's own change; frozen test files left out)
  and counts the files that call an external program, by a fixed token rule per language: Python, JS/TS, Go, Rust,
  JVM, Ruby, PHP, Perl, C/C++, C#, Swift, Lua, Elixir, and every changed shell file (by extension, a sh-family
  shebang, a Makefile or a justfile). An oversize code blob is a hit; an unknown extension is not scanned. It prints
  counts only (`hits`, `scanned`, `oversize`, `langs`, `error`), never a path, under its digest. It runs as one more
  slot of the code round's surfaces step, and only when the plan declares no wrapped tool, so it costs no agent (one
  `git cat-file --batch` reads every blob; an extension-less file that starts with `#!` counts as a hit). It is
  best-effort and evadable, not a security boundary: it misses aliased or built-up calls (`import os as o; o.system`,
  `getattr(__import__("sub" + "process"), ...)`, `require("child_" + "process")`), unlisted languages (`.hs`, ...),
  Dockerfiles and `package.json` scripts. Its slot is soft: a non-zero exit of the scan alone never stops the step. A hit
  records `tool_probe` as `not_run` ("undeclared external program call in N changed file(s); ..."), never `n/a`: it is
  in `gates_not_run` (which the PR body states) and in the result `warnings`. A miss keeps 9.0.27's `n/a`. A relay off
  its digest or a git error is `not_run` too.
- Program-compared fixtures beside the judge-class probe. The probe seals its fixtures before its first run with the
  new `scratch_copy.py seal`: the `.fleet-probe/` files and one spec per fixture (`{argv, expect}`; `expect` holds
  `exit` (an int, `"zero"` or `"nonzero"`), `stdout_contains`, `stdout_not_contains` and `stderr_empty`) go to a seal
  dir the sandbox hides, under a digest that binds the judged tree too. The seal state lives in the scratch dir, never
  in the copy, and is keyed to the probe round. The round is the workflow's own program step: the `build_dir.py`
  reset before the probe agent leaves exactly `build/<nonce>/tool-probe-r<m>` (every later reset deletes it), and
  `scratch_copy.py` names the round by it, never by a caller variable (a `FLEET_PROBE_ROUND` the caller sets must name
  that round, else exit 2). `run` and `sandbox-run` refuse before the round's seal and in an unsealed copy that holds
  `.fleet-probe/`; a run in an unsealed copy is recorded and that copy can never be sealed; there is no seal outside a
  round; a second seal in the round refuses; `put` refuses in a sealed copy; the compare reads the round's first seal
  only. A change that adds or edits `.fleet-probe` or
  `.fleet-probe.sealed` (the hasher's changed list) is a `fix_code` finding with fixed text before the probe runs. A
  new relay, `infra:probe-compare:r<m>` (one attempt, sonnet), runs `scratch_copy.py compare`: a fresh copy of the
  judged tree, the sealed files checked against the seal digest and put back through dir fds (no symlink followed, no
  file overwritten), each fixture with an `expect` run once through the `sandbox-run` checks and sandbox (100 s each,
  500 s in all; the child's files capped at 64 MiB, at most 1 MiB (bytes, decided before decoding) of each stream
  read; an output over the cap, or one the program cannot hold, is a mismatch of that fixture, key `output_size`), and
  compared. The program prints fixture ids, fixed result words, the expectation key and index that failed and the
  sealed expected value, never output of the code under test (ADR-1826). A mismatch is a `fix_code` finding (gate
  `tool_compare`, the code round cap): the coder gets the engine fixture id, the key and the sealed expected value;
  the next judge and the gate line get the id and the key only. A probe plan finding still re-plans first, with no
  compare. No seal, fewer than 3 specs, no sandbox, a timeout or an unusable relay is `tool_compare` `not_run` in
  `gates_not_run`, never a stop. Residual: the binding holds for the commands the workflow gives the probe; a probe
  agent that runs the program with raw Bash outside them, deletes its own build dir, or removes the round's seal state
  with `rm -r` and seals again with raw Bash, is not stopped by it. A failed seal uses up the round, so that round's
  compare is `not_run` (the same
  agent writes the specs, so the worst case is a weak spec, which can only cost a loop-back the compare would add).

### Changed

- `scratch_copy.py`: the checks and the launch of `run` and `sandbox-run` are functions (`checked_path`, `launch`)
  that `compare` shares; their refusals and output are unchanged.
- The probe role takes `seal_cmd` and returns `seal`. Its role pin moves.
- Agents: a plan with `wraps_tools` runs one more capped agent per probe round (the compare relay), so the round
  reserve and `fleet_size.est_agents` count 3 per code round, not 2. A plan with no `wraps_tools` runs no extra agent.

## [9.0.27] - 2026-12-28

### Fixed

Real-tool probe hardening after the review of 9.0.20 (yaadgaar `#264`). No gate, freeze, hash, digest or stop gets
weaker (ADR-1822): the probe still only adds loop-backs, and a probe that cannot run is still `not_run` (ADR-1843).

- N1: the engine numbers the probe's fixtures `f1`..`fN` by index. The agent's own fixture ids (still checked against
  their schema) never reach the gate log, the result (`proposed_plan_change`, `plan_findings`) or another prompt.
- N2: after a probe-caused re-plan (`withheld`), the re-plan's plan-audit and plan-sweep text is never put into a
  gate line or a halt message: the advisory lines, the refusal stop and the sweep warnings give a finding count and
  the plan's own criterion ids only, and a not-ok planner or plan-audit reply stops with fixed text in place of its
  `reason` (`requireOk` takes the note). Security review of #223: the withholding happens where a reply enters.
  `callRole` and `retryOnDrift` take the note and pass every planner, plan-audit and plan-sweep reply through
  `withheldReply` before any check: `reason` becomes the note, and a status, verdict, enum value or role/shared file
  ref off its list becomes `(withheld)`. So `checkRole`, `roleFileProblem`, `driftOf` and `contractProblem` stop as
  before and quote no role-supplied value. The format step's reason and a refused planner delta's reason are withheld
  too. Second security review of #223: `withheldReply` also drops every role's `memory_notes`; `infra()` takes a note
  (format-plan, stage-plan), the commit-plan stop and the hook output head (`hook_head`) are withheld; the planner
  values the engine quoted in gate lines and stops (`test_cmd`, `plan_path`, scope, IaC and hook-gate paths,
  `component`, symbols, test args, the raw estimates) give counts or fixed text. Third review: the format step's
  changed and refused path lists give a count, and the re-plan reset's reason and claimed heads (and the commit
  step's claimed plan commit) are withheld. Fourth review: the class is closed at the one agent funnel. `replan()`
  sets a withheld window (`state.withheld`) after the re-plan worktree step and clears it at each return; in it
  `agentT` passes every reply through `withheldAgentReply` after `gitdirStop` (reason the note, engine markers kept,
  an off-list status `(withheld)`, no `memory_notes`). `verifyPlanCommit` quotes neither the verify agent's status
  nor its reason. Sixth review: the sink rule. While the window is open, `gate()` writes the agent label and
  `(withheld)` only, `autoDecide` stores its gate and decision only, and `main` returns `sinkOut(out)`: the
  handles, counts, classes, shas and the plan confirmation fields (tldr, plan_diff, plan_path, plan_ref, the
  test_cmd commands, the plan doc's sections, the fixed probe fields) as built, a fixed reason naming the stop class
  and gate, a fixed Needs Max section, and every other field redacted. A `{build}` hand-off closes the window; an
  `{out}` return or a stop ends the run inside it. The engine reads raw values, so no route, stop class or verdict
  changes, and outside the window the output is byte-identical. Review of the sink rule: the re-plan's awaiting
  result gains `replan_relaxed` (`{wraps_tools: [wrapsDropped strings], other_count}`) and `replan_iac_paths` (a
  count), both kept by the sink; a relaxed warning and the "re-plan relaxed" gate line keep their wrapsDropped text;
  warnings and `gates_not_run` keep their gate ids. The build-task skill shows `replan_relaxed` before the Build
  question. Verdicts and stops do not change. The 9.0.20 claim that a plan finding's text
  reaches "the re-planner and its audit only" was not accurate: the README now names what stays exposed (the
  re-plan's own plan content, which reach the result, the confirm ask and the PR as in any re-plan: `tldr`,
  `plan_diff`, the criteria, the plan doc, `plan_path`, `test_cmd`, the scope paths and the sealed ref; the same class
  holds for a code-judge `plan_wrong`).
- N3: `scratch_copy.py which` resolves each tool inside the sandbox a `sandbox-run` child gets (`sandbox.py` at its
  pin, the same spec fields, `PATH` the program's own). A tool that only a PATH dir the sandbox hides or drops holds
  is `false`. `sandbox.py` off its pin, no bwrap, a failed self-check, a timeout or an answer off its shape gives
  `false` for every tool, so the probe is `not_run` ("tool absent or not visible in the sandbox"). The output keys
  and the digest do not change.
- N4: a re-plan that keeps a wrapped tool but moves its `program` is a relaxed re-plan (`wraps_tools moved <tool>`,
  the old sealed tool name only), in a plan round and in a build-mode re-plan.
- N5: the `roundNeed` comment says it is 2 high after update-branch (conservative), not "the same sum as reserve()".
- N6: a plan whose sealed `wraps_tools` is null records `tool_probe` as `n/a` (an engine-only status, not in
  `GATE_STATUS`) and leaves it out of `gates_not_run`, so the `GATES_PREFIX` warning no longer fires for it. A ref
  sealed before 9.0.20 (no key) and a round after update-branch stay `not_run`.
- N7: `scratch_copy.py put` creates the fixture dirs and the file through dir fds opened with `O_NOFOLLOW`
  (`O_CREAT|O_EXCL` for the file), with no `makedirs` before a check. The modes stay 0755 for dirs and 0644 for the
  file under the umask (a wrapped tool that runs as another uid can still read the fixtures). A write error (ENOSPC,
  EFBIG) stops with "fixture write failed" and removes the partial file.
- N8: the plan's `fleet_size.est_agents` adds the probe and its hasher (2) per code round (`est_rounds + 1`) when
  `wraps_tools` is set.
- The root README counts thirteen role prompts (it said eleven); the plugin README's preflight text says thirteen
  role files (it said twelve). A historical note in the plugin README names 9.0.22 again.

## [9.0.26] - 2026-12-27

### Fixed

- The suite record of a code round gets read-only access to the worktree's ignored dependency dirs (yaadgaar `#260`,
  Max's ruling "(b) Read-only dep mount"). `scripts/suite_run.py` ran the full test command in a copy that holds
  tracked files only, so a `node --test` file that imports a package from an ignored `node_modules` gave a red
  record (tests 1, pass 0, fail 1) while the suite is green in the worktree.
- A trusted install step (Max approved it after the security reviews of the first 9.0.26 commits): at the start of
  every build, before any role agent of the build, the new relay `infra:suite-base` runs
  `suite_run.py baseline <worktree> <plan base>`. It deletes the ignored `node_modules`, `.venv` and `venv` dirs at
  the repo root and in each package root, installs them from the plan base's lockfiles (`npm ci --ignore-scripts`;
  `uv sync --frozen --no-install-project --no-build`; other managers `unsupported`) in the suite run's namespace,
  and prints the full-content digest of each dir installed ok with its root's manifest and lockfile sha256 values
  (new digest keys `suite_run:baseline`). An install failure gives no baseline entry and never stops the build. npm
  runs with `--workspaces=false --prefix <work dir>` in a fresh `/tmp` work dir; a project file in any ancestor, or an
  `npm prefix` that is not the work dir, refuses the install. A package root with a name outside the strict path form
  is never named in the output (`bad_root_name`). A dep dir is deleted only right before an install that runs; a
  delete error is recorded (`delete_failed`), never a crash.
- The suite relay passes `{path: digest}` as the 5th arg. In the run's own namespace each dir is copied onto a tmpfs,
  remounted read-only, digested again and compared with the baseline; only a matching copy is bound read-only into
  the copy and over the worktree path, and only when the judged tree holds the same manifests and lockfiles as the base
  (else `lock_changed`). Every `__pycache__` dir, and a `node_modules` dir's `.cache` and `.vite`, are left out of
  both the digest and the copy (the copy holds no `.pyc`; `.cache` and `.vite` get a small writable tmpfs in the
  run). A symlink that leaves the dir (resolved component by component) is refused as
  `external_link` unless its whole path is one this uid cannot change.
- The program prints `deps` (`digest`, `mounted`, `skipped`), a new digest key of `suite_run`. The engine's suite
  record carries `deps.digest` and the mount count, and the 9.0.24 unchanged-tree skip applies only to a held red
  record with no mounted dir. Red and green semantics and ADR-1838 are unchanged; no gate is weakened (ADR-1822).
  Limit: a dependency the PR adds is not in the base lockfile, so a test that imports it stays red.

## [9.0.24] - 2026-12-27

### Changed

- The suite retry pass (`r<m>s`, 9.0.19) skips a re-run on an unchanged tree (yaadgaar `#261`). When the retry
  pass's post-coder hasher (a digest-checked program result) reports the same tree as the pass whose suite record
  was red, the engine does not run the gates step and the suite again. The round goes on with the red record it
  holds, which stays bound to that tree, command, env and program sha: the code judge reads it as a red
  `suite_record`, an approve on it is still a `fix_code`, and a green self-report still stops. The skip is one line
  in `gate_log`. A changed tree, or a tree that is not a non-empty string on either side, runs both in full, as
  before. No gate is weakened (ADR-1822).

## [9.0.23] - 2026-12-26

### Changed

- Unattended runs decide one open decision: the routine patch version bump (yaadgaar `#265`, Max's ruling "(b)
  Unattended decides it"). `versionBumpOnly` (script code in the engine) passes only when the sealed plan's Open
  decisions section counts exactly 1, is known and not truncated, its whole text is the one line
  `- Version bump: A.B.C -> A.B.D. Recommended: A.B.D.` (ASCII, no leading zeros, `D = C + 1`), under exactly one
  recognised Open decisions heading with no mention outside it, and the plan has exactly one `version_bump` repo
  obligation whose whole `instruction` is `Bump the version A.B.C -> A.B.D.` (a lower-case `b` and no final period
  are allowed; the captures must equal the decided versions, in that order; target files go in `files`). The run then records `open_decisions: pass` in `auto_decisions` and
  runs the auto gates. Plan mode, a build-mode confirm `auto` relaunch and an unattended `plan_wrong` re-plan use the
  same check; the seal counts the auto gate agents. Anything else still asks under every confirm mode (ADR-1761,
  ADR-1762): free prose, a second decision, a minor or major bump, an unknown or truncated section, no or two
  `version_bump` obligations, a CI `test_cmd` advisory, and every attended run.
- `scripts/plan_hash.py` sections mode also prints `open_decisions_mention` (a mention outside the recognised
  sections, fail-closed: a fenced line that names open decisions, and a fence still open at the end of the file,
  set it too) and `open_decisions_headings` (the recognised heading count), in its digest; the engine types and
  requires both. A backtick line whose info string holds a backtick is no fence (CommonMark), in the section
  parser and in the count. Other count rules do not change (security reviews: a canonical line plus a second Open
  decisions block kept the count at 1).
- The auto-decide precondition is a whole-file check on the raw plan bytes, with no markdown parsing (third security
  review: each parser rule had a differential). `plan_hash.py` sections mode prints `version_bump_only_eligible` with
  `version_bump_from` / `version_bump_to` in its digest. It is true only when all of these hold: the file is ASCII
  with no control byte but tab and LF; `open[\s_-]*decision` (any case) matches exactly once, on the line
  `## Open decisions` (nothing else on it); the non-blank lines after it, up to the next line that starts with `#` or
  the end, are exactly the one canonical patch-bump line; no fence line (` ``` ` or `~~~`) at or after the heading,
  and an even number of fence lines in the file; no `&`, `<` or backslash anywhere and exactly one `>` (the canonical
  line's `->`), so an HTML entity, tag or comment cannot write a second "Open decisions" (review of #221, B1); no
  `[`, `]` or `~` anywhere (links, images, footnotes, reference definitions and strikethrough can hide letters or
  text; a tilde fence is refused too); and on the fold (lower case, letters a-z only) `opendecision` appears exactly
  once, so emphasis or a code span that splits the words is caught. Fail closed by design: a plan whose prose says
  "reopen decisions", or holds a task box `- [ ]`, also asks.
  `versionBumpOnly` requires it, with the same from and to. The
  parser and the attended count do not change.
- `roles/scope-and-plan.md`: a patch bump the brief does not name is the one-line Open decisions item above, and a
  `version_bump` instruction is exactly `Bump the version A.B.C -> A.B.D.`. To stay under the 35,000-character cap
  (34,986), these words are cut: "Investigate and plan only: no implementation." in Purpose (Standing rules still say
  "Investigate and plan only. No code edits"); "; opus, with sonnet as the fallback" after the DISPATCH line's Why;
  "Default terse." in Standing rules; "a lock file (`uv.lock`) that changes" shortened to "`uv.lock`"; and "The
  workflow checks the plan doc after the hooks and before the audit; ... and the plan commit refuses it" in the
  `mysql://` rule (the re-plan finding sentence stays). "Do NOT implement." and "verify against real code and cite
  file:line" are kept.

## [9.0.22] - 2026-12-26

### Fixed

- `pr_state.py merge` and `update` no longer ask `gh repo view --json` for `autoMergeAllowed`. gh (2.107.0) has no
  such repo field, so every merge step stopped with "Unknown JSON field". The repo's auto-merge setting now comes from
  the REST field `allow_auto_merge` (`gh api repos/<owner>/<repo>`), read only when the direct merge is refused. Only a
  JSON `true` enables `--auto`; an error, a missing field or any other value does not (fail closed) (yaadgaar `#266`).
- A failed gh or git call in `pr_state.py` (`run()`) puts only the first stderr line in the reason. Before, the reason kept the last 500
  bytes, which for an unknown `--json` field was the field list and not the error.

## [9.0.21] - 2026-12-26

### Fixed

- `direct_runner` in `scripts/suite_run.py` stops the node leading-flag scan at `--`: `node -- --test x` is no longer
  a direct node test run, so a module line with exit 1 there is a started run (yaadgaar `#262`).

## [9.0.20] - 2026-12-26

max 9.0.20 (yaadgaar `#252`): the real-tool probe, the plan-audit over-refusal check, and fewer test rounds. No gate,
freeze, hash, digest or stop gets weaker: the probe can only add red, and a probe that cannot run is `not_run`.

### Added

- Part 1, the real-tool probe. The scope-and-plan schema gains the optional `wraps_tools: [{tool, program}]` (at most
  4, a plain tool name, a relative program path; `wrapsToolsProblem` stops the plan at gate `commands` otherwise; a
  terraform-family name is accepted at plan time). It is sealed in `plan_facts.wraps_tools` (null: none) and is in
  `DELTA_SET`. A plan round or a build-mode re-plan that drops a wrapped tool is a relaxed re-plan
  (`wraps_tools dropped <tool>`, sealed in `relaxed`).
- The new role `fleet-tool-probe` (`max:judge`, opus with a sonnet fallback) runs after the code judge's approve has
  passed every converter (suite, held-out, coverage, security, mutation, obligations) and the hook gate, before the
  commit. Its fp-post hasher is compared with the code judge's post state: a changed worktree stops (`fingerprint`).
  The probe and its hasher count in `roundNeed` and the round reserve (+2). Not run, with a `tool_probe` entry in
  `gates_not_run`: no `wraps_tools` (or a ref sealed before 9.0.20), a code round after update-branch, a
  terraform-family tool (before any agent), an absent tool, or fewer than 3 fixtures that ran (a timed-out fixture is
  that fixture's `not_run`). A `wrong` fixture with target `plan` takes `planWrong("tool-probe")`; target `code` is
  `fix_code` (`lastRoundGate` `tool_probe`, edge `code.fix`). The engine logs fixed text, fixture ids and shapes only.
- `scratch_copy.py` gains `put <worktree> <tmp> <file> <data b64>` (a new file under `.fleet-probe/` of the copy:
  no dot segment, no symlink or file on the way, never an existing file, at most 64 KiB, at most 32 files) and
  `which <worktree> <names json>` (1 to 4 plain names: whether each resolves on the run PATH, with a digest over
  `{program, tools, args}` that the workflow checks with the program pin and the exact args).
- Part 2: `plan-audit.md` gates an over-refusal (a refusal rule that hits a common legitimate input with no stated
  intent) and a changed program that runs an external executable the plan does not list in `wraps_tools`, both
  `plan_defect`. `scope-and-plan.md` asks for `wraps_tools` and for the intent of every refusal.

- Security review of #218: a probe finding's text (it may quote output of the code under test) reaches only the coder
  (target code) or the re-planner and its audit (target plan, through the brief). `replan()` logs and returns
  (`proposed_plan_change`, `plan_findings`) fixed text with the fixture id and shape only when the source is
  `tool-probe`; the next code judge's `prior_findings` get fixed text too. A test checks that the text is in no log,
  result, PR body step or other agent prompt.

### Changed

- Part 3: `MAX_TEST_ROUNDS` 3 -> 2 per test-loop entry (the edge `tests.fix` cap too). The saved test round (at least
  `pending + 5` capped agents per entry) pays for the probe (2 capped agents). A run that needed a third test round in
  one entry now stops at `needs_human` one round earlier.
- 13 role files (`ROLE_COUNT`), the `scratch_copy` program pin, the three plan/build snapshot pins (probe unchanged).

## [9.0.19] - 2026-12-25

max 9.0.19 (yaadgaar `#259` items 1, 2, 3 and the cheap half of 5): suite record follow-ups after 9.0.16. No gate,
freeze, hash, digest or stop gets weaker; a missing or mismatched record still means the judge runs the suite.

### Added

- Item 1, the red record: `suiteRecord` also returns a red record (ran in time, an integer exit code, integer passed
  and failed counts, errors an integer or null, and exit != 0, failed > 0 or errors > 0) under the same binding as a
  green one (digest, program sha, args: tree, command and env). Null or ambiguous counts are still no record. The code
  judge gets it as `suite_record` with its real `exit_code`; `judged()` sets `suite_result` from it unless the judge
  reports a red run of its own (red either way). No agent report clears a verified red record (security review).
  An approve on a red record is `fix_code` (the suite gate, `lastRoundGate` `suite`, edge `code.fix`). An approve
  on a red record with a run of the judge's own that would clear it (a green run with counts: the copy and the
  worktree disagree, or named `preexisting_failures`) stops at `needs_human` with a fixed reason, never a pass.
- Item 2, the in-round retry: a red record sends the coder back once in the same code round, before the held-out
  runner and the judge: labels `r<m>s`, the plain edge `code.suite` (cap `MAX_CODE_ROUNDS`, no fingerprint, not in
  `FP_EDGES` or `FP_COUNTER`), no new round counted. The coder gets the counts only (ADR-1826) and its earlier
  findings; the format, hash, gate and suite steps then run again on its new tree. Only for an ok coder, not the
  test-only pass, no test conflict, once per round, and with the headroom for the retry pass's reserve (the retry never adds a cap stop). A red retry record goes to the judge.
- Item 3, did not start: `suite_run.py` returns `not_run` with the fixed reason `NOT_STARTED` when the run exits 126
  or 127, or a direct `node --test` / `pytest` run prints a fixed missing-module line
  (`ModuleNotFoundError: No module named`, `Error: Cannot find module '` with or without the tap reporter's `# `,
  `code: 'MODULE_NOT_FOUND'`,
  `[ERR_MODULE_NOT_FOUND]`), in both cases only with no runner summary in the output (the security reviews below).
  Only a bool leaves the check. The launcher turns a failed exec into exit 127 (no traceback).
  **This does not make a copy without ignored dependencies `not_run`.** A real `node --test` run prints its summary
  around a test file that cannot load (measured: tests 1, pass 0, fail 1, exit 1), and so does `npm test` around it;
  pytest prints one after a collection error. So in a `node --test`, `npm test` or pytest repo whose tests need
  `node_modules` or `.venv`, the copy gives a RED record (the coder's retry, then the judge; an approve on the
  judge's own green run stops for a human), not `not_run`. This fail-closed trade-off is accepted under ADR-1822.
  Item 3 now covers exit 126/127 and direct runs that print no summary.
- Item 5 (cheap half): the parser block of `suite_run.py` (`LOOSE` to `did_not_start`) sits between `# COUNTS_BEGIN`
  and `# COUNTS_END`; `v9019_suite_followups` runs that text with a driver, so the node, pytest and cargo summary
  rules and the did-not-start check are covered on hosts with no user namespace. The program has no parse mode.

- Review of #217 (B1, fail-closed): code under test can no longer turn a red run into no record. `did_not_start`
  counts only when the parsed passed count is null or 0 (a summary with passing tests proves the run started), and a
  `ran` record with a non-zero exit and counts that did not parse (a summary printed twice, none) is a red record
  with null counts (`exit N, counts not parsed`). Security reviews of c42e942 and 59d4304: ANSI escapes are
  stripped first; any runner summary line in the output (node, tap, pytest banner or `-q` form, cargo; parsed or not,
  twice or conflicting) means the run started, so it is never `not_run`. The module rule applies only to a direct
  `node --test`, `pytest` or `python -m pytest` run (`direct_runner`) with no summary; any wrapped command (`npm test`,
  pnpm, yarn, make, `bash -c`, `uv run`) is `not_run` only on exit 126 or 127, else a red record. Remaining residual,
  accepted: a direct node --test or pytest run with no summary (a test that hard-exits the runner) and a module line
  is `not_run`, so the judge runs the suite and decides, which is the 9.0.18 behaviour: no gate is weaker (ADR-1822).
  The pattern list is closed on purpose. Accepted costs: pytest's summary after a collection error, and a wrapped run
  (`npm test`) in a copy that lacks ignored dependencies, give a red record (the coder's retry, then the judge; an
  approve on the judge's own green run stops for a human).
- Delta review of 9543c2c: `direct_runner` accepts `--test` only among node's leading flags (a flag's separate value
  skipped), so `node run.js --test` is not direct, and never with `-e`, `-p`, `--eval` or `--print`. The
  approve-on-own-run stop adds that the suite copy holds tracked files only, so a red copy with a green worktree
  usually means a missing ignored dependency (node_modules, .venv) or generated file.
- Review of #217: a code judge that names `preexisting_failures` turns later suite retries off (it only skips work);
  the rounds-exhausted stop names the last red suite record and says to run the full suite on that tree by hand.

### Changed

- Roles: the code judge's check 2 treats a red `suite_record` as a failing suite (never approve on it; its own run
  never clears it). When every failure is A/B-proven pre-existing (or its own run is green), it approves with its own
  run and `preexisting_failures`, which stops for a human in that round, and never returns `fix_code` for them; the coder runs the full test command once on a `suite record:`
  finding.
- Tests: `v9019_suite_followups` (new); `v9016_suite_record` takes the red record (a red run with integer counts is
  a record now) and `roundNeed`; `state_machine_doc` caps `code.suite` by `MAX_CODE_ROUNDS`. Version pins 9.0.19.

## [9.0.18] - 2026-12-25

max 9.0.18 (yaadgaar `#257`, re-scoped): slim relay agents for the pure program relays. Every gate, freeze, hash,
digest and stop stays as it was.

### Added

- `agents/relay.md`, the agent type `max:relay`: `tools: Bash, Read, StructuredOutput` and the judge's
  `disallowedTools`, `omitClaudeMd: true`, `model: inherit`, the safety block. It holds no privilege the judge or the
  infra writer lacks; if the runtime ignored the allow list it would still be the judge.
- `relayT`, the agent call of every program relay path (`dispatch`, `softDispatch`, `resetBuild`, `pathRecheckOne`,
  `censusAgent`). A read-only relay whose label is one of `SLIM_LABELS` (`hasher`, `infra:path-check`,
  `infra:hash-diff`, `infra:read-state`, `infra:policy`, `infra:gate-tools`, each stored with a trailing `:`), whole or followed by `:`, runs as
  `max:relay`. The write relays, the gates, the suite (ADR-1826), the surfaces and every role keep their own type.
- Mandatory fallback (Max): a slim relay that returns null, no object or a schema miss (`schemaMiss` on the call's
  schema), or throws, runs once more on its own type with the same prompt, label and model, and logs
  `slim-fallback: <label> (<fixed reason>)`. The caller's digest and args checks run on that answer; no digest or
  args retry is spent, and the fallback is never a stop. A valid answer with status failed is no fallback. It counts
  as the step's own retry: a PATH re-check in `pathChecks` (outside the cap), any other (the census too) one capped
  agent, skipped at the cap (the census retry rule). The first fallback turns slim relays off for the rest
  of the run (`state.slimOff = "fallback"`), so a runtime that drops StructuredOutput costs one agent a run.
- Review (fail-open, blocking): an engine stop raised inside the slim call (`gitdirStop`'s integrity stop, any halt),
  and a throw once the turn's token budget is spent, are rethrown: never a fallback, no latch. A slim hasher whose
  program refused the worktree stops at `integrity` as before.
- Review of #216 (blocking: a fallback would re-run a write step that may have written, e.g. a format run whose
  fixer rewrote a frozen file, and hide that hash stop): the write relays (`infra:build-reset:`,
  `infra:purge-bytecode`, `infra:freeze-ref`, `infra:format-`) leave `SLIM_LABELS` and run as `max:infra-writer`
  again, until a live run shows StructuredOutput under the allow list. `relayT` also refuses a fallback for any call
  whose base type is `max:infra-writer`, and while a safety stop is pending (`readRetry`'s guard). A label matches a
  `SLIM_LABELS` name whole or before `:`, so a later label that only starts with a name is not slim. `relay.md`
  states the read-only rule of `judge.md`.
- Off switches: `args.slim_relays` (`false` turns slim relays off for the run from the first agent, gate line
  `slim relays off (args.slim_relays false)`; any other non-boolean stops at `needs_human`) and the source constant
  `SLIM_RELAYS` (the shipped default, `true`).

### Changed

- `schemaMiss` moves out of the engine-only region, so both dists hold it (`slimMiss`).
- Tests: `v9018_slim_relays` (new); `v840_agent_types` takes `max:relay` (the only type with an allow list) and
  expects it for the slim labels of the happy run; the harness knows `RELAY_TYPE`, `SLIM_LABELS` and
  `script.__slim`. Version pins 9.0.18.

### Not verified (S6 smoke run)

- Whether StructuredOutput is still added under a `tools:` allow list, whether the allow list cuts the schema
  tokens, and whether `omitClaudeMd` takes effect for `max:relay`. 8.4.0's v840 test asserted "an allow list drops
  StructuredOutput" with no recorded measurement; the fallback and its latch cover that case.

## [9.0.17] - 2026-12-25

max 9.0.17 (yaadgaar `#258`, options b and e): a faster planner and plan-audit loop. Every gate, hash and stop stays
as it was.

### Changed

- A fix round's planner returns a delta, not the full output (`#258`, option e). In 10 measured plan runs each fix
  round sent the whole 84-94 KB StructuredOutput again, about 1790 s over 9 fix rounds. Now a round after a refusal
  gets `output_mode: "delta"`, `delta_base` (its last output that cleared the contract checks, with no held-out
  example) and `delta_rules`. It returns `delta`: `set` (whole fields to replace; never `plan_path`) and, keyed by
  stable ids, `criteria` and `repo_obligations` (by `id`) and `changed_symbols` (by `symbol`), each
  `{upsert, remove}`. Script code merges the delta onto that output; the reply's own role and shared file, status
  and reason come from the reply only. Every check of a full output then runs on the merged object: the contract
  checks, the command allowlists, the scope and secret-path checks, the criteria and confusable-character checks,
  the caller map check and the script caller grep, the dropped-symbol check, the surfaces, the DSN checks, the
  format step, the progress fingerprint, the plan audit (it reads the merged criteria and the real plan file) and
  the seal. The plan doc stays the real file the planner edits.
- A delta that does not apply cleanly (an unknown key, a full-output key beside it, a removed id the base does not
  hold, an id twice or in both lists, a merged object that misses the schema, a contract problem) gets one full
  re-emission in the same round (`role:scope-and-plan<round>:full`, with `delta_refused`), never a pass. That call
  is the round's one contract retry: its drift stops on the contract, as today's retry does. A full reply in a fix
  round is still accepted with no extra call, and keeps today's one drift retry. A round refused for contract drift is no delta base: the next round
  returns the full object.
- Review of #215: every delta must set `held_out_examples` (the whole list for the criteria as they now stand; the
  planner never sees the base's list), `tldr` and `plan_diff`. A delta without one of them gets the full re-emission,
  so an added or rewritten criterion never seals without its held-out examples and Max never confirms a stale
  tldr (B1, nit 1). The drift retry of a full reply in a fix round asks under the full schema, never the delta one
  (nit 2).
- The planner checks its own caller map before it hands off (`#258`, option b). In `#249` the first refusal came from
  the script caller check (unmapped hits), and it cost a whole round (about 540 s). Every planner round now gets
  `callers_cmd` (the shipped `callers.py`, the program the script check runs), `callers_cap`, `runtime_docs` and
  `self_check_rules`: run it on the draft in batches, map every hit not in `auto_dont_care`, drop every mapped line
  that is no hit, repeat until clean. The script caller check after the planner is unchanged and stays binding.

### Not done

- Dropping the advisor tool from the planner (Max's third approved change) is not in this release. The advisor is a
  server tool with no name that agent `disallowedTools`, permission rules or hook matchers can match (Claude Code
  tools reference); it is turned off only per session (`CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1`, `advisorModel` unset,
  or `/advisor off`). That is a settings change, so it goes to Max.

## [9.0.16] - 2026-12-25

max 9.0.16 (yaadgaar `#256`): one full test-suite run per code round.

### Changed

- The full test suite runs once per code round, not twice (`#256`). Run wf_831642b1-1ae ran `npm test` 6 times in 3
  code rounds (about 210 s each): the coder ran it, then the code judge ran it again on the same tree. Now the new
  shipped program `suite_run.py <worktree> <tree> <test_cmd> <env json>` (program 56) runs the full `test_cmd` once,
  in its own read-only relay `infra:suite:r<n>` after the gates step, before the code judge (one more agent per
  code round, outside the agent cap). It runs in a throwaway copy of the
  judged tree (a detached worktree with the tree read in; its write-tree must equal the tree), with the code
  judge's own env (`test_cmd.env`, then the judge's `test_env`). It prints status, reason, tree, exit_code,
  timed_out, passed, failed, errors and args, with a digest. The counts come only from the summary format of
  the test command's own runner (node --test or npm: `ℹ pass`/`# pass` lines; pytest: its summary line; cargo: its
  `test result:` lines, summed), and are null when that summary is missing or repeated, or another runner's format
  also appears (a second security review finding). No text the code under test writes leaves the program: no log
  file (fourth security review: a process that leaves the group with setsid could rewrite a file after any check)
  and no output tail (fifth security review: it would reach the gates relay agent and the code judge as prompt text).
  A green record is proved by exit 0 and the exact counts; without one the judge runs the suite and reads the output.
- The test command runs in its own user, PID and mount namespace with its own /proc, through
  `unshare --user --map-current-user --pid --fork --mount --mount-proc` (unshare from the trusted PATH; a delta
  review finding, B1).
  Before, a test process could write to the program's own stdout through `/proc/<pid>/fd/1` and so put text into
  the gates relay agent's prompt. Now no process of the run sees a host pid, and every process of the run (a setsid
  or double-forked one too) ends when the namespace's init exits. Host files and the network stay reachable. No
  usable unshare is `not_run`, never the bare command. The namespace is not a sandbox: the run can still read and
  write what the user can.
- Delta review design change: suite_run leaves the gates step for its own relay `infra:suite:r<n>`, which relays only
  suite_run, so no text the code under test writes can reach the relay of the coverage, mutation and security
  gates. The worst case left for the suite relay is a forged record, the exposure the judge had before 9.0.16 when
  it ran the suite in its own session. As defence in depth the namespace now has `--kill-child=SIGKILL`, the run's
  init is killed by its host pid before unshare, an empty tmpfs covers `/run/user/<uid>`, every capability is
  dropped before the test command, and the child env has no `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`,
  `SSH_AUTH_SOCK`, `DOCKER_HOST` or `TMUX`. Other host same-uid services (abstract sockets, the network) stay
  reachable; the relay boundary, not the namespace, is the protection.
- The suite relay is outside the agent cap (`state.suites`, left out of `capped()` as the gate tool census is). It
  is an optional speed step that replaces the code judge's own suite run, so it never changes when or how a run
  stops; the code round still reserves 11 agents.
- The suite_run tests that need a real user, PID and mount namespace skip, with the probe's error as the reason, on
  a host that refuses one to an unconfined `unshare` (the CI runner: AppArmor's unprivileged user namespace
  restriction; bwrap has its own profile there). A new test runs on every host: a failed unshare self-check is
  `not_run` with its reason, and the test command never runs.
- Third security review: the output is read only after the test command's process group is gone (killed, then probed
  for up to 5 s; a process still alive, or a group that cannot be checked, is `not_run`). Cargo counts pair each `test result:` line with its
  `running N tests` line (N is the sum of passed, failed, ignored and measured); node needs its whole summary block
  (the tests count is the sum of pass, fail, cancelled, skipped and todo; a cancelled test counts as failed); pytest
  needs a banner line of known parts (`-q` output has none). The `suite_result` that reaches the PR opener holds only
  the counts and the PR test block's command (no source).
- The code judge gets `suite_record` and does not run the full suite only when the workflow accepts the record:
  the relay's digest and program are the shipped program's, its args are the ones the workflow passed, its tree is
  the judged tree, it ran in time and it is green with evidence of a completed run (exit 0, a parsed summary with passed > 0 and
  failed exactly 0, errors 0 or not printed by the runner; exit 0 with no parsed summary is no record, a security
  review finding). Any other record, or none,
  is no record, and the judge runs the suite as before. The coder's `suite_result` is never a record. With a
  record, script code sets the judge's `suite_result` from it before the `pr_body_claim` guard and the PR test
  block read it; a failing run the judge reports itself is never overwritten.
- The coder runs targeted tests only. At its end it runs all frozen tests once (its `suite_result`), plus the test
  files its change can break outside them; it no longer runs the full suite. A full-suite failure outside the
  frozen tests now costs a code round (the judge routes it) instead of an in-round fix.
- `suite_run.py` is not sandboxed, as the code judge's own suite run is not: the repo's suite is red in the
  `sandbox.py` sandbox (`v901_diff_harness.test.mjs`) and green on the host. The gate test runs stay sandboxed
  (ADR-1319). suite_run is no gate: never in `gates_not_run`; a missing, failed or broken suite relay is not retried and never
  stops the run.

## [9.0.15] - 2026-12-25

max 9.0.15 (yaadgaar `#255` with `#253`): the last code round.

### Fixed

- A test loop-back in the last code round no longer runs work the run cannot use (`#255`). A `fix_tests` verdict
  with a code finding, a clippy round and an augmentation round in code round 3 stop at once with the stop the run
  gave after the loop-back (the same reason, class, gate and options), before any test writer, test judge or
  freeze. Run wf_831642b1-1ae spent 580 s on such a loop-back. Every stop that fires before that point today
  still fires first: the fix_tests and clippy stops come after their loop-back edge (no-progress and budget stops
  win), the augmentation stop after its own site, owner and file-name checks (their contract and gates stops win)
  and after its `code.aug` edge (a pending safety stop and the run budget win), before any augmentation state is
  set. A coder test conflict in the test-only pass stops on the rounds, with no code judge and no commit.
- A last code round whose `fix_tests` verdict routes tests only no longer ends the run on the round limit
  (`#253`). Its tests and re-freeze run, then one test-only pass of round 3 (labels `r3t`, once per run; the
  round count stays 3, so every loop record bound holds): the coder is told to change no file, then the gates,
  the held-out runner and the code judge run as in any round, and an approve commits. The pass stops on the
  rounds when the tree is not the freeze tree, the coder is not ok or the frozen tests are not green at its
  start, and on any loop-back (fix_code, a gate's fix_code, fix_tests, a commit or push hook). A coder test
  conflict gets no pass. `repair.judgment` is unchanged: it re-plans with findings the pass already fixed.
- `edge()` holds one code-counter entry per code round (the rule `loopProblem` checks on a resume): a second code
  loop-back in one round is the site's own rounds stop.

## [9.0.14] - 2026-12-23

max 9.0.14 (yaadgaar `#249`, child B of `#146`): the coverage gate has a Rust branch.

### Added

- `cover_diff.py` measures a Rust change. With a root `Cargo.toml` in the judged tree and a `cargo test` test_cmd
  (the arguments `--lib`, `--tests`, `--all-features`, `--workspace`, `-q`, `--test <name>`, `-p <name>`,
  `--package <name>` and `-- <test names> --exact` only), it runs `cargo fetch --locked` once from the plan base
  `Cargo.lock` into a per-run cargo home, then `cargo llvm-cov` offline in the sandbox, and lists the added lines
  of changed production `.rs` files that the lcov report shows with a zero count. `tests/`, `examples/`,
  `benches/` and `build.rs` files are named in the reason as not measured. No base `Cargo.lock`, no `cargo`,
  `cargo-llvm-cov` or `rustc`, or a toolchain with no `llvm-tools` component: `not_run`, and nothing is installed.
  Every `.cargo` entry and the root toolchain files are removed from both copies, a path toolchain is refused,
  and the env of every cargo call is built from nothing. The Python and uv paths do not change.
- A changed `.rs` file with no lcov record and no `fn` token in its raw text (a mod-only `lib.rs` or `mod.rs`, or a
  struct, enum or const file) gives no finding: cargo llvm-cov reports every compiled file that holds a fn body. Any
  `fn` token (a body, a bodiless trait fn, a comment or a string) fails closed: every added line is a finding.
- The plan base copy is streamed to disk (`git archive`), so large base files no longer exhaust the program's
  memory limit. An unexpected error before the first test step prints a `not_run` verdict.
- An extension-less `rust-toolchain` in TOML form is read as `clippy_check.py` reads it.
- Security review: the fetched cargo home stays pristine, and every sandboxed step (the test step, the base re-run
  and the report step) gets a fresh copy of it. An unexpected error after the first test step exits non-zero, so a
  red tree never ends as a plain `not_run`. The no-record check reads the judged tree object (a symlink or an
  unreadable blob fails closed).
- In a file with an lcov record, an added line with no DA row is a finding when the judged file names `cfg(` (other
  than a plain `cfg(test)`), `cfg_attr(`, `coverage(off)` or `macro_rules!` anywhere, whitespace-tolerant: cargo
  llvm-cov writes no DA row for an inactive cfg item or an unused macro arm. Whole lines that are blank, a lone
  brace, a `//` comment, a bare attribute, or a `use`, `mod` or `extern crate` item are left out. Other files keep the rule that a line with no DA row is not
  executable.
- `tests/`, `examples/`, `benches/` and `build.rs` are left out only directly under a crate root (a dir with a
  `Cargo.toml` in the judged tree), so `src/tests/mod.rs` is measured as production code.

## [9.0.13] - 2026-12-23

max 9.0.13 (yaadgaar `#236`, car 11 of `#126`): the result reports the budget it spent.

### Added

- The run result carries `capped_agents` (the value of `capped()` at finish: the count the 100-agent cap reads,
  which leaves out path checks, census agents, build resets, tail agents, page reads and the lock claim) and
  `loopbacks` (`state.loop.loopbacks` at finish; `null` when there is no loop state), next to `agents`.
  Report-only: no cap, limit or stop changes.

## [9.0.12] - 2026-12-23

max 9.0.12 (yaadgaar `#230`): a CI test step that calls a runner or script by path
(`./ci/test.sh`, `./node_modules/.bin/jest`, `bin/run-tests`) makes the CI test check unknown, not a false ask.

### Fixed

- `test_db_decl.py` keeps in `ci_tests` a segment that starts a command by path. Rules: the command word
  (after `env` and `NAME=value` words) holds a `/`, holds no `<`, `>`, `(` or `)`, and does not start with `-`;
  the segment is not a continuation line (after a backslash line, in a folded `>` or headless block paragraph,
  under a GitLab plain list item); it starts outside a quote and an open parenthesis (state carried across the
  pieces of a line and the lines of a block); it is outside a heredoc body and outside a `case`...`esac`
  statement. The state restarts at each `run:` or `script:` value, block and GitLab item. The test-word and `$`
  rules are unchanged. The engine gives such a segment no runner kind, so `ciTestAdvice` returns unknown (a
  gate line, no `ci_test_advisory`).
- Accepted over-inclusion (task ruling, plan-audit round 3), each reads as unknown: (A) a JS comment in a
  `github-script` block; (B) a heredoc body after `<< EOF`; (C) a piece of `${{ }}` split at `||` or `&&`; (D)
  lines of a sibling key after a `- run: |` step; (E) a PowerShell backtick continuation; (F) YAML escaped
  double quotes; (G) a multi-line backtick substitution. Not pinned by a test.
- `README.md` names the path calls the CI check still misses (interpreter or wrapper word, shell keyword). Docs only.

## [9.0.11] - 2026-12-22

max 9.0.11 (yaadgaar `#126` car 10: `#118` and the path-list half of `#21`): one paged relay for
path lists. A big `changed` list (or any path list below) no longer stops the run at relay-size.

### Changed

- Rule: a program relays a path list inline when its JSON text is at most 4096 UTF-8 bytes
  (`PAGED_INLINE`), as before; the program digest binds it. Over that, it writes the text to
  `<scratch>/pages/<key>-<sha256>.json` and relays page 0, `{count, sha256, pages, file}`, in the
  list's place, under its digest. One block, `FLEET_PAGED`, is the same bytes in each program.
- Paged lists: `hasher.py` `changed`, `added`, `hashes.suspicious`; `verify_since.py`
  `changed_since`; `fleet_scan.py` `diff` and `commits` (records of path lists); `tf_gate.py`
  `iac_files`; `review_paths.py` `changed_paths`; `changed_defs.py` `excluded`, `unclassified`,
  `unattributed`, `unproven`, `generated`. `callers` keeps its own file mode. Hash maps are never
  paged. The other programs write to the worktree's sibling `scratch/` (the workflow's `scratchOf`).
- `hasher.py page <file> <k>`: a read-only mode. It re-hashes the file and refuses one whose bytes
  do not hash to its name, then prints page `k` (1..count) of 32,000 code points with its own digest
  and args.
- `relayPaged` (script): checks page 0's shape and path, reads the pages (`infra:page:<label>:<key>:<k>`),
  joins them and checks the joined text against page 0's sha256 and count. Every reader of these
  lists gets the joined list, after the program's digest and args checks as before.
- The ADR-1235 log line also names both foreignrefs files (`files: <old> -> <new>`), so the changed
  refs are one diff away. The relay does not change.

### Safety

- Page agents sit outside the agent cap (`state.pages`), with their own bound of 200 page reads a
  run (`MAX_PAGE_READS`, a `cap` stop). Their tokens count toward the run budget and the group token
  caps as any agent's.
- A null page gets `retry.read` once, one tier up (also when the agent cap is full), then the
  transient stop. A failed page (the file changed after page 0), a page digest or args mismatch and
  a joined text that does not match page 0 stop as safety, with no re-read. At `fleet_scan` and
  `tf_gate` the stop keeps the site's own class (`needs_human` at `scope` or `iac`, as its digest
  stop); elsewhere it is `failed`, as the site's digest stop.
- `scratch/` exists before any paging program runs: the workspace step creates it
  (`mkdir -p <scratch_dir>`) in plan and build mode. A program that finds no scratch dir stops
  (`FLEET_PAGES`); it never writes elsewhere.
- A list of more than 20 pages stops at `relay-size` before any page read.

### Tests

- `v9011_paged.test.mjs`: the programs (the shared block, hasher base mode with a 200 KB list, page
  mode and its refusals, review_paths, verify_since and fleet_scan), and the workflow (a 200 KB
  `changed` builds; each of the three mismatches and a failed page stops safety with one dispatch; a
  null page gets one retry, two stop transient; 21 pages stop at relay-size, 20 are read; a run at
  its exact agent cap still reads its pages; verify-plan and review-paths pages), one mutation check
  per new guard, and two non-weakening pairs (a paged `suspicious` list and a paged `fleet_scan`
  list give the inline verdict). `v9010_foreign_refs.test.mjs` reads the new log line.
- `harness.mjs`: `MAX_PAGE_ALL=1` relays every non-empty path list of a program step as page 0
  (the ADR-0645 sweep runs the whole suite in that mode against the inline mode). `v4_s3` names
  the page reads' tier (sonnet).

## [9.0.10] - 2026-12-22

max 9.0.10 (yaadgaar `#126` car 9, `#21`): `hasher.py` relays this run's own `refs/fleet/*` refs
only. The path lists of `#21` (`changed`, `verify_since`, `fleet_scan`, `tf_gate`, `review_paths`,
`callers`, `changed_defs`) move to car 10, which pages them (coordinator ruling): every reader of
them is script code that checks each path, so a sample cannot replace them before paging exists.

### Changed

- `hasher.py` takes the run's own ref prefixes as argv 5 (a JSON list of `refs/fleet/<id>/`, or `""`
  when none are known: every ref stays inline, as before). Only refs under them stay in the git
  map's `inline`. Another run's `refs/fleet/*` go to `<scratch>/hashes/foreignrefs-<sha256>.json`
  and are relayed as `foreign_refs` = `{count, sha256, file, sample}` (sample: at most 3 names),
  outside the hash maps the gates compare. The program echoes the prefixes as `own_refs`; both keys
  are under its digest and in the prompt's printed and returned key lists. The lock heartbeat's
  task id and nonce move to argv 6 and 7. `refs/replace/*` stay inline.
- A repo with 500 foreign refs gives the relay of a repo with none, plus the count's digits and
  the 3-name sample; 1000 give the relay of 500 plus one digit. Before, each foreign ref added about
  75 B and the relay-size stop named the run-state refs.
- The ADR-1235 log line is now one per change of the other runs' refs summary:
  `another fleet run's refs changed: <n> -> <m> refs (<sha12> -> <sha12>; sample: ...)`. Before it
  named each ref once.

### Safety

- The relayed `own_refs` must equal the run's prefixes (a narrower list would hide own refs among
  the foreign); an inline `refs/fleet/*` ref outside them, and a `foreign_refs` summary that is not
  `{count, sha256, file, sample}` under the scratch hashes dir (file named by its sha256, sample of
  `min(3, count)` foreign names), stop the run (safety, `failed`). With no own prefixes the summary
  must be empty.

### Tests

- `v9010_foreign_refs.test.mjs`: the program split, the relay-size pins (0, 500, 1000 foreign
  refs), the legacy `""` form and malformed prefix lists, the prompt's argv and key lists, one
  mutation check per guard clause, the null-prefix case (no hasher runs before `state.ownRefs` is
  set, so a fault-injected source sets it null), and the ADR-1235 log. `v622_fixes.test.mjs` N2 reads the new log line.

## [9.0.9] - 2026-12-22

max 9.0.9 (yaadgaar `#126`, the resume-hardening car: `#233`, `#237`, `#238`, `#239`, and `#241`,
`#242`, `#243` found on the way). Every resumability decision still goes through `resumeBlock()`
(shared with `recoverOf`), and every handle of a stop result through `finishStop`. A stop result no
longer carries a handle that cannot resume.

### Fixed

- `#233`: a resume after the PR opened (run-state `pr_open`, `reviewed` or `written_back`) whose CI
  went red on the diff no longer stops its CI-fix coder round on a false "hash violation on run-state
  ref touched by role". On a resume `frozen` is still null when the ship steps write run-states, so
  `saveState` recorded the moved state ref nowhere, and the coder round took the `hasher:resume`
  map (the old state sha) as its frozen map. `saveState` now records the new state sha in that map
  too (`frozen || resumeState.hashes`); the maps digest leaves `fleetref:` keys out, as before.
- `#239`, `#241`: while a re-plan's sealed ref waits for adoption (`state.pendingReplanRef`), a stop
  returns no `freeze_digest` and no `plan_ref`: the freeze and its plan ref are the superseded
  build's, and load refuses that ref. The window now opens when the plan-ref commit step reports
  its write (`commitPlanAndRef`'s `onRefWrite`), not when `commitPlanAndRef` returns: a stop in its
  verify steps gave the old freeze and a re-run before. A commit step that reports no write keeps
  the old handles (the ref did not move; a frozen re-run with them ships). `recover` there is `none` ("an in-run re-plan
  committed a new plan ref that this run did not adopt").
- `#238`: the re-plan reset clears `state.milestone` and `state.dirty` (the reset left the branch at
  the plan base and the worktree clean). A transient stop after the rebuilt build's freeze now
  offers its frozen resume, and one before its writers a build of the new ref (both were `none`).
  The rebuilt build of an open PR's re-plan (`opt.prHead`, now `state.prHead`): before its first
  run-state a re-run commits on the plan base (its push to the PR is no fast-forward), so
  `resumeBlock()` blocks it and its ref is dead. After it, a re-run's verify meets the superseded
  build's commits under the PR head: it accepts them only when they carry this ref's fleet
  subjects. `state.prHeadSame` compares the commit and fix subjects of both plans (`subjectsOf`,
  in-run): the same (a re-plan that kept the tldr) is resumable as any build; changed blocks the
  build and its ref is dead (`recover` none: finish it by hand on the PR branch, or re-plan it
  again). Where it is blocked the agent cap bounds the build (it reserves `OPEN_PR_SHIP_AGENTS`
  before the rebuilt commit), so no run-cap check stops in it.
- `#243`: the re-plan reset records the superseded builds' re-freezes (`state.refreezeBase`). The
  rebuilt build's first freeze is no re-freeze: its digest is not `refrozen`, and `resumeBlock()`
  no longer blocks its frozen resume. `refreeze_log` in the result keeps every entry.
- `#242` (main ruled B': drop only dead handles): `finishStop` drops `freeze_digest` where the ref
  itself is dead (`resumeBlock(null, true)`: an unadopted re-plan ref, a blocked rebuilt build of an
  open PR's re-plan, update-branch with no run-state written since, as in the CI re-watch) and where the digest is refrozen (`state.freezeRefrozen`: a frozen resume always
  refuses it). A digest blocked only for a dirty tree stays: after a hand clean (the refusal names
  the file) it resumes, as the 8.9.38 augmentation tests show. `plan_ref` (the freeze's, and the
  9.0.7 build-ref fallback) is dropped only where the ref itself is dead. Where `plan_ref` survives
  a blocked state with no `freeze_digest`, the `recover.why` ends with "clean the worktree by hand,
  then build with plan_ref and without freeze_digest".
- `#237` (ADR-0645, main ruled under R8): the 8.7.0 named budget checks before a later code round
  and before a test-writer round after the freeze, and the 8.5.6 check before the coder, run only
  where the stop has a handle (`budgetHandle()`), as the 9.0.7 checks do. They stopped after a
  re-freeze or after the writers changed frozen tests with a handle no re-run could use; the next
  check with a handle stops the run (the entry after the next run-state write), and the round caps
  bound the overshoot. The check before a review stays as it was after update-branch (no later
  stop has a handle there, and it is the run cap's last bound): a residual, which needs a resumable
  path after update-branch. It skips only in a blocked rebuilt build of an open PR's re-plan (the
  agent cap bounds it).

### Tests

- `v909_resume_harden.test.mjs`: each fix red on 9.0.8 and green here, with a mutation check per
  guard; each changed `recover` with a re-run that resumes (a strict workspace for a frozen resume);
  each dropped handle with a re-run that cannot resume (a parent-checking push, a frozen-resume
  refusal); a `plan_ref` that survives a dirty-tree block, with its hand step (a build after a
  clean); a sealed malformed `history.repaired` stops at load (review of `#205`: `repairedProblem`
  returning null and the skipped check both fail it).
- `v740_test_conflict.test.mjs`: the 9.0.7 test of a run-cap stop in an open PR's rebuilt build
  (a `plan_ref` whose re-run commits off the PR head) now pins that no run-cap check stops there,
  and that a stop after the rebuilt commit gives `none` (a re-run meets the superseded commit).
  A re-plan that keeps the tldr: its committed run-state re-runs and ships (a parent-checking push,
  a realistic `commits_since`), and the run cap stops at its PUSH entry again.
- `v4_review.test.mjs`: a stop after a fix_tests re-freeze returns no `freeze_digest`; the digest
  9.0.8 returned is still refused ("re-frozen after fix_tests").
- `v904_loop_replan.test.mjs`: the resume chain's run 3 listed only the rebuilt commit in
  `commits_since` and shipped (a harness-only green). With the superseded build's commit under the
  PR head, as on a real branch, verify refuses it; run 2's stop now returns no handle.

## [9.0.8] - 2026-12-22

max 9.0.8 (yaadgaar `#126` car 8, design 4, ADR-1397): `retry.read` and `repair.judgment`, the two
new loop-back edges of the bounded-loop design. A null result of a read-only step gets one in-place
retry one model tier up, then the 8.10.9 transient stop. An unattended `J_BUILD`, `J_FIX` or `J_CI`
stop re-plans once in the run, with its reason (and in a test or code round the last judge's
routed findings) as the plan findings. Attended runs are unchanged.

### Added

- `retry.read` (EDGES `["*", "*", 3]`, any state back to the same state; `MAX_READ_RETRIES` 3):
  `readRetry(label)` allows one retry per label and three per run, with agent headroom and no
  pending (swallowed) safety stop, and takes the edge (the run cap first). It runs at the three null sites of a
  read-only (judge type) step: `dispatch` (it replaces the 8.7.0 same-tier retry: the same label,
  the same prompt, now `RETRY_UP` of the label's tier), `callRole` and `retryOnDrift` (`roleRetry`:
  after the role's DISPATCH fallback, one agent on `RETRY_UP` of the role's model, with a
  `model used:` gate line). The `auto_decisions` entry `transient: retry` names the model. When no
  retry runs (a used label, the run's third retry spent, no agent headroom), the site's
  transient stop stands with the 8.10.9 reason and recover; a write step's null stays safety with no
  retry. The census (#125) keeps its own rule: a relay that did not run gets no retry.
- `repair.judgment` (EDGES `["TESTS CODE COMMIT PUSH REVIEW CI", "REPLAN", 1]`): only the
  rounds-exhausted stops take it: test or code rounds exhausted (`J_BUILD_R`), review changes
  requested again after `MAX_REVIEWS` (`J_FIX_R`), CI still red after the CI-fix rounds (`J_CI_R`).
  Those consts carry `r: true` (`stop()` records the stop's seq in `state.repairSeq`); the other
  `J_BUILD`, `J_FIX` and `J_CI` stops (pre-freeze hooks, mutant rulings, augmentation, the PR
  title, CI after update-branch) keep the plain consts and are never repaired. The child's
  `runChild` hands such a stop to `repairJ` (a closure of the child's `buildFromRef`, through
  `opt.hold`). An unattended run takes the edge, reads the worktree head and tree (`hasher:repair`),
  records the stop and that tree in `state.repaired`, and calls
  `planWrong("repair", findings, head, tree)`, where the findings are the stop's reason and, for a
  stop in `TESTS` or `CODE`, the findings the last test or code judge routed to a fix round (at
  most 20; a review or CI stop's reason holds its findings). The parent's `drive()` runs
  `replan` as for a plan_wrong verdict (plan audit, auto gates, the same ask branches), and builds
  the new plan in this run. Refused, with one `repair.judgment: ask (<why>)` decision and the stop
  as it was: after update-branch, after a repair or a re-plan (this run's, or the loaded ref's
  `history.replans`), on a plan scope or a pushed diff that touches an IaC path, after a coder test
  conflict, after the held-out gate ran, after a swallowed safety stop, and with no agent headroom
  for the re-plan and a build as large as this one. Attended: no decision, the same options as
  8.10.9.
- The repaired stop stands again (its reason, gate, options and `recover`; a later safety stop
  still makes the class safety, `finishStop`'s `worse()`), with an `ask` decision that names why:
  - when the repair step (`hasher:repair`) stops;
  - when the re-plan stops before its reset step (`infra:replan-reset`) starts (the planner, the
    plan audit, the plan commit, the hook gate): the branch and worktree are still as the stop left
    them. A stop of the reset step or after it (the re-plan's auto gates: the intent judge, the
    hook surface) keeps its own class and reason: the branch may have moved, and the old head is
    saved as the superseded branch. An unattended plan_wrong re-plan is unchanged;
  - when, in a build of the repaired plan, the test judge, the code judge or the review approves
    the tree the repair started from (`repairSame`): the repair changed nothing, so it moves no
    human checkpoint (ADR-0645). Only a changed tree goes on. The repaired plan ref seals the stop
    and the start tree in `history.repaired` (checked on load, `repairedProblem`), so an automatic
    re-run or a resume of that ref keeps the check. A relaunch by hand of the old ref is not
    covered. `repairedProblem` ships in the child only.

### Changed

- `edge()`: a `*` target keeps the state (`retry.read`). `planScopePaths` ships in the child too.
- `tests/state_machine_doc.mjs`: accepts the in-place `["*", "*"]` row; `retry.read` has
  `CAP_CONST` `MAX_READ_RETRIES`. The car-3 retry candidates are classified: `orchScan`'s error
  retry, the test-judge scripted retry, the coder-file retry, the plan-ref part re-read,
  `verifyPlanCommit` and `chunkRounds` are content or relay retries, not null results, and stay as
  they are (a null inside any of them is a `dispatch` null and takes `retry.read` there).
- `docs/stop-classes.md`: the dispatch and role null rows name the retry. No site changes class.
- The other two transient sites (`hookReadStop`, CI unresolved at the watch deadline) are no null
  results and keep their stop and the skill's whole-run re-run (ADR-1420).

## [9.0.7] - 2026-12-21

max 9.0.7 (yaadgaar `#126` car 7, design 3.2): the budgets. The run cap of output tokens is
checked at every state entry and on every loop-back edge, where the stop has a resume handle. The
loop-back cap (12 per run), the group caps (output tokens and capped agents per plan, build and
ship group) and the wall time ship report-only: a loop-back over one logs one `warning:` line and
the run goes on. The agent cap of 100 is unchanged and is still the only agent stop.

### Changed

- `enter(state)` checks the run cap (`RUN_BUDGET` 1,500,000, policy `run_budget`) at every state
  entry but `CONFIRM`, `DONE` and `STOP`; the stop reads "spent before the <STATE> state". `edge()`
  checks it after the fingerprint ("spent before the loop-back <id> round <n>"); a round that a
  budget stops never joins `seen` (it joins only when the edge is taken). Both are safety stops at
  gate `budget`, as before. The five named checks of 8.5.6/8.7.0 stay; where an edge or a state
  entry comes first with no agent between, its text is the one the stop now gives (the stop point
  is the same).
- Review of #204 (main ruled): the two new checks run only where the stop has a handle
  (`budgetHandle`). `resumeBlock()` holds the resumability test and `recoverOf` calls it too, so
  the two cannot drift (`rerunOf` stays in `recoverOf`; the relaxed-list checks stay `recoverOf`'s
  own, run where they ran). The checks skip after update-branch (`ci.rewatch`, `ci.update`), in
  the window of an unadopted re-plan ref (`REPLAN`, `replan.build`), on a parked draft left in the
  worktree, on a dirty tree before the freeze (the first `FREEZE` entry, a pre-freeze `tests.fix` or
  `replan.judge`), after a re-freeze or with changed frozen tests (the `COMMIT` entry of a fix_tests
  cycle), and on a dirty tree after a run-state milestone (a fix cycle's `code.fix`, `code.tests`,
  `commit.hook`, the `COMMIT` entry). `recoverOf`'s result is unchanged. The next
  point with a handle stops the run: before the coder after the freeze, or an entry after the next
  run-state write. The round caps bound the overshoot, as in 8.7.0. New stop points, each with a
  handle: a clean `review.code` loop-back after the first commit (the re-run resumes at the
  review), an entry after a run-state write (for example `PUSH` after the committed run-state), and
  a plan run's `PLAN` entry before the planner (a fresh plan run).
- `MAX_LOOPBACKS` 12, report-only (review of #204, main ruled; design table row 7 has it as a
  stop): the 13th loop-back of a run (every edge counts, `replan.build` and `ci.rerun` too) logs
  one `warning:` line and is taken. A legitimate run can take 14 edges with no re-plan; car 11
  calibrates the cap. The count is per run (`state.loop.loopbacks`), like the token count.
- `GROUP` maps each state to its budget group: plan (`INTAKE`, `PLAN`, `SEAL`, `CONFIRM`,
  `REPLAN`), build (`LOAD` to `COMMIT`), ship (`PUSH` to `CI`). `spend()` (in `agentT`, next to
  `TOK`) books each agent's output tokens and the growth of `capped()` to the group of the state
  the run is in (the agents also when the runtime has no `budget`). A tail agent (ADR-1291) is
  outside `capped()`, so outside the group counts.
- Report-only on a loop-back edge, for the group of its source state: `GROUP_TOKENS` (plan 500,000,
  build 1,000,000, ship 500,000), `GROUP_AGENTS` (plan 40, build 80, ship 40) and
  `RUN_WALL_MINUTES` 360. Over one: a `warning: budget (report-only): ...` gate line, once per cap
  and run, never a stop. A forward state entry checks none of them. The PR stats gates row counts
  no `warning:` line, so it is unchanged.
- The wall time. `parked.py claim` prints `claimed_at` (the claimed lock's `started`; a re-claim
  keeps it). `state_write.py` prints `claimed_at` and `elapsed_s`: it reads the run lock
  `<git-common-dir>/fleet/locks/<task>.json` (the task from the state ref; no new argument), and
  `elapsed_s` is now minus its `started`, in whole seconds. No lock, a symlink, a malformed lock, a
  start over 5 minutes ahead, a lock that is not a regular file (a directory, a FIFO: opened with
  `O_NONBLOCK`, checked with `fstat`), a read error or a failed `git rev-parse --git-common-dir`:
  both null (never an exit after the ref moved, never a block). Both keys are under the program
  digest: an `elapsed_s` off its digest is the digest safety stop, and one that is not whole
  non-negative seconds is a safety stop. The script uses `elapsed_s` only when `claimed_at` is this
  run's claim.
- The per-run counters live in `state.loop` (they cross the seam with `state`); the persisted
  `loop` record is unchanged.
- The run-budget stop's first option reads "run again with the result's checkpoint, freeze_digest or
  plan_ref (when it has one): it resumes there".

### Fixed

- A stop of a build that adopted a ref this run sealed (an in-run re-plan, or a plan launch that
  built in the same run) returns that ref as `plan_ref` when no other handle set one (delta review 3
  of #204, Max ruled). Before, a stop before the rebuilt build's freeze (any safety stop there, on
  master too, and car 7's run cap at the `TESTS` entry) returned no `freeze_digest` and no `plan_ref`:
  no handle. `finishStop` adds `state.buildRef` when it is not `state.launchRef`. `state.milestone`
  is still not cleared on a re-plan (main files it).
- That `plan_ref` is not returned while a re-plan's sealed ref waits for adoption
  (`state.pendingReplanRef`; round-4 delta of #204). `state.buildRef` is then the superseded ref,
  which the load refuses, and the pending ref's auto gates may not have passed. It is also not
  returned when the stop is the ref's own load check ("plan ref missing or changed"): a re-run with
  that ref stops the same way.

### Tests

- `v907_budgets` (new, 18 tests): the two programs (and `state_write.py` in a linked fleet
  worktree, and over a directory or a FIFO at the lock path); the run cap at every state entry;
  the handle test; no report-only cap on a forward entry; the guard order in `edge()` (safety,
  round cap, fingerprint, then the budgets; a round a budget stops never joins `seen`); the
  report-only loop-back cap; the report-only warnings (once per cap, the source state's group);
  `spend()`; the agent cap of 100 still stops a run whose groups are each under their own cap; the
  `elapsed_s` digest and shape stops; a run over its wall time warns once and ends ok with the same
  PR stats prompts; a forward run over a group token cap neither warns nor stops; a loop-back over
  the build token cap warns and ends ok; the run cap at the `PUSH` entry, resumed from the
  committed run-state.
- `v907` also pins: after a re-freeze no stop at the `COMMIT` entry (the run stops at `PUSH` after
  the committed run-state); after update-branch no stop at `ci.rewatch` (the run merges); the
  first `FREEZE` entry's stop re-runs as a frozen resume past a workspace that refuses any other
  re-run. `v740`: no stop at a review-sourced re-plan's `REPLAN` entry or `replan.build` edge.
- `v740`: the rebuilt build of a review-sourced re-plan stops at its `TESTS` entry with the new
  sealed ref as `plan_ref`, and the re-run with it builds the new ref to `ok`. `v903`: a write
  step's null result before the rebuilt build's freeze returns the re-plan's ref as `plan_ref`; a
  null `hasher:pre-intent:replan` or `role:fleet-intent-judge:replan` after a test-judge re-plan's
  reset (the sealed ref not yet adopted) returns none. `v904`: the round-2 seam failure, the second
  re-plan build's internal safety stop and the malformed `history.loop` load stops return no
  `plan_ref`.
- `v870`: "the first test round before the freeze is not checked" is 8.7.0's again. "A code round
  after the first commit is not checked" becomes the clean `review.code` loop-back stop and its
  re-run at the review. New: the first `FREEZE` entry is not checked (the stop comes before the
  coder, with `freeze_digest`); a post-commit `code.fix` on a dirty tree is not checked (the run
  stops at the `PUSH` entry after the committed run-state). Three stop texts move to the edge or
  entry text.
- `v856`: the budget scenarios spend from the audit or the freeze, so each still reaches its named
  check; a new test pins the `PLAN` entry stop.
- `v902`, `v906`: the `edge()` sandboxes carry the budget pieces; `v840`: the `agentT` sandbox
  carries a `spend()` stub. `v403`: READS for `claimed_at` and `elapsed_s`. `v5010`: the three
  plan/build pins move for the two programs only (checked by a revert in a scratch copy).

## [9.0.6] - 2026-12-21

max 9.0.6 (yaadgaar `#126` car 6, design 3.1): the progress fingerprint. Every loop-back round of
a fingerprinted edge has two fingerprints: `fpState` (script facts) and `fpFindings` (the findings
hash of ADR-1397). A round whose `fpState` or `fpFindings` equals that value of any earlier round
of the same edge under the current plan ref is no progress: the loop ends with the stop that "rounds
exhausted" gives at that site (same class, gate and options), and the reason says "no progress:
round N repeats round M". A fingerprint can only end a loop earlier; it never extends one past its
cap. `fpState` holds trees, hashes and enums that script code or a program computes (for
`plan.audit`: the hash of the planner's draft, its JSON and the plan doc). A judge's wording can
make `fpFindings` differ, and then the loop runs to its cap as before.

### Changed

- `edge(id, n, fp)`: after the pending safety stop and the round cap, the fingerprint. `fp` is
  `{at, hard, findings, seen, stop}`: `fpState` is the first 16 hex of the sha256 of the canonical
  `[id, hard]`; `fpFindings` is `findingsFp(id, findings)` (kind, symbol or criterion, text; case and
  spacing ignored; sorted), or a `findingsFp` value. A repeat calls the site's `stop(why)` and takes
  no edge; a new round joins `seen`. `findingsFp` moved to the shared part of the source.
- `FP_EDGES`: `plan.audit`, `tests.fix`, `code.fix`, `code.tests`, `commit.hook`, `push.hook`,
  `ci.fix`. Every other edge is taken at most once per plan ref (cap 1; `review.code` and
  `review.update`: the site stops before round 2), so it has no earlier round. `ci.rerun` is a retry,
  not a fix round: no fingerprint. `tests/state_machine_doc.mjs` checks that every site of a
  `FP_EDGES` edge passes a fingerprint and no other site does; `docs/state-machine.md` lists it.
- The facts per edge:
  - `plan.audit`: the draft's `plan_sha256` (plan_dsn) and the sha256 of the planner's plan JSON,
    once the doc is hashed in the round (the audit verdict and the sweep). The JSON is a fact too
    (the design names `plan_sha256` only): a planner that fixes a criterion in the JSON and leaves
    the doc as it was makes progress, and the doc hash alone would call that a repeat. `fpFindings`
    is the round's existing fingerprint. The old stop (the round before, `ctx.lastFp`) and its text
    stay. A park with no checkpoint carries `lastFp` only, as before, not `seen`.
  - `tests.fix`: the tree after the writers or the judge, `revise` and the criteria the judge routed
    findings to; `fpFindings` the routed findings. A pre-freeze hook failure: the tree, `hooks` and
    the failing (path, hook) pairs; no `fpFindings`.
  - `code.fix`, `code.tests`, `commit.hook`: this round's post-coder tree and the cause (the gate, or
    `fix_code` / `fix_tests`); `fpFindings` the findings. No `fpState` for a contract drift round
    (the coder is told to change no code). No `fpFindings` for the held_out and obligations gates
    and a commit hook (the coder learns a criterion only; an exit code or a hook's tail is the same
    text for a new defect).
  - `push.hook`: the pushed tree (each round's commit sha is new); no `fpFindings`. Its stop is the
    code rounds' stop (`J_BASE` and gate `review` after update-branch).
  - `ci.fix`: the tree CI ran on and the sorted (check name, cause) pairs; no `fpFindings` (a CI log
    tail). The CI-fix round counts once its edge is taken, so a no-progress stop reports the rounds
    that ran.
- The loop record gains `seen` (`{<edge id>: [[at, fpState, fpFindings], ...]}`), in the run-state
  (this ref's build edges), the plan checkpoint (`plan.audit`) and a re-plan ref's history (`{}`).
  `loopProblem` checks it: only the carrier's edge ids, 16-hex or null values (not both null), `at`
  increasing up to its counter, no repeat inside a list, and no counter with more entries than
  rounds. A resume restores `state.seen`; a frozen resume starts empty, as the code counters do;
  the in-run re-plan resets it with the counters.
- The "exhausted" texts take the no-progress reason in place of the cap: `code rounds exhausted
(no progress: ...)`, `test rounds exhausted (no progress: ...)`, `pre-freeze checks still fail
after <n> test round(s) (no progress: ...)`, `CI still red after <n> CI-fix round(s) (no
progress: ...)`. `docs/stop-classes.md`: two new judgment sites (the push.hook and ci.fix stops)
  and one internal safety site (a fingerprint on an edge outside `FP_EDGES`).
- Tests whose stubs repeated a tree or findings across rounds to reach a cap get a new tree or new
  findings per round, so they still test the cap (`build_task_run`, `v4_s2`, `v4_s4`, `v610_update_coder`,
  `v622_fixes`, `v633_body_rounds`, `v800_augment`, `v830_changed_symbols_kept`,
  `v854_gate_names`, `v8921_fmt_default`, `v8923_prefreeze_nits`). `v740_hook_dir_allow` F3 (the
  coder keeps the same edit on the same tree) now pins the no-progress stop at round 2.
  `v902_state_machine` pins the new site arguments, `v904_*` the record's `seen`, and
  `v403_schema_types` maps the new reads.

### Added

- `tests/v906_fingerprint.test.mjs`: the codec, the guard order (R5), the compare against every
  earlier round, the scan, and per edge: an unchanged tree with reworded findings stops, a changed
  tree with new findings goes on, the same findings stop (judge and gate findings); the resume and
  the checkpoint carry `seen`; a malformed `seen` is a run-state mismatch; a re-plan resets it.

### Sizes

- `workflows/build-engine.js`: 349,858 B (+1,913 B). `workflows/build-run.js`: 416,453 B (+3,163 B).

## [9.0.5] - 2026-12-21

max 9.0.5 (yaadgaar `#234`): the differential harness reports every differing line. The tool in
`plugins/max/tests/diff_harness.mjs` stops at the first difference of a log, prompt, phase or text. A change a car makes on purpose could hide a real one later in the same run. No engine change.

### Changed

- `compareRuns` and `textDiff` align the two line lists with an LCS and report each differing line as one difference. One inserted line is one difference, not every later line.
- At most 20 lines per field and run are listed (flag `--max-lines N`). The rest is one entry that counts them, and `RESULT:` counts them too.
- Above 4,000,000 LCS table cells (after the common head and tail are cut off) the compare falls back to a line-index compare, and the report says so.
- Non-string fields and the outcome list up to the same bound of differences (the cap was 1 for text fields and 50 for the outcome).
- `--max-lines` takes an integer 0 or more; anything else is exit 2. `compareRuns`, `compareRecords` and `diffTrees` throw on a bad value. The fallback notice has weight 0 and a note above `RESULT:` names it.
- Exit codes and the `RESULT:` format are unchanged: 0, 1, 2.

### Tests

- `v905_diff_all.test.mjs`: two differences in one run's logs and in one prompt, an inserted line as one difference, the bound and its count, masks before the compare, the identical pair, and the size fallback.

## [9.0.4] - 2026-12-21

max 9.0.4 (yaadgaar `#126` car 5, design 3.3): the `loop` record. The run's loop counters travel as
one record with one codec, in the run-state, in the plan checkpoint and in the history of a plan ref
that a re-plan sealed. A resume reads it: a resumed run continues the counts.

### Changed

- The record: `{v: 1, plan_ref_sha, rounds: {audit, tests, code, ci}, reviews}`. `loopRecord` writes
  it and `loopProblem` checks it: exactly these keys, `v` 1, the expected `plan_ref_sha`, and every
  count a safe integer in its range. The loop sites keep their counters (`state.rounds`, `reviews`).
- Run-state: the record replaces the top-level `rounds` and `reviews` keys. Its `plan_ref_sha` is
  the ref's `ref_sha256`. A resume restores `state.rounds` and `reviews` from it. A record that is
  missing, malformed or of another plan ref is a run-state mismatch (`mis`: safety, gate `resume`).
  The ranges: `code` 1 to `MAX_CODE_ROUNDS` (a committed state had a code round, so `push.hook` never
  takes its edge at round 0), `ci` 0 to `MAX_CI_FIX`, `audit` 0, `tests` and `reviews` 0 or more (an
  overcount only stops a run earlier). `reviews` below the run-state's `body_reviews` is a mismatch
  too (every body review is a review; fewer would give `review.code` a round below 1).
  A run-state that carries only the 9.0.3 keys stops (D5 already refuses a 9.0.3 ref).
- Plan checkpoint: the record of the plan group (`plan_ref_sha` null, `audit` = the checkpoint's
  round, every build count 0). A missing or malformed record, or one whose audit round is not the
  checkpoint's, makes the checkpoint "unusable": a full plan, as for every other checkpoint problem
  (ADR-1420 option A).
- Plan ref history: a ref that a re-plan sealed carries `history.loop`, the superseded build's record
  (that ref's `ref_sha256` and its counts), for the record only (the design drops them; nothing reads
  them yet). The new build counts from zero, as before. A first plan's ref has none. A malformed
  record stops the load (`plan ref missing or changed`). The run result's `cumulative` counts leave
  it out.
- `drive()` passes the run's count of re-plan builds (`state.loop.replans`, per run, never
  persisted, like `state.autoReplanned`) to `edge("replan.build", n)`, so `edge()` caps the loop.
  `replan` returns `{build}` only on the branch that sets `state.autoReplanned`, so `n` is 1 at
  every reachable edge, as before; a second `{build}` in one run is the internal edge stop.
- `drive()` enters `REPLAN` before that edge, so its log line names the table's source:
  `edge replan.build round 1: REPLAN -> LOAD` (9.0.3: `SEAL -> LOAD`). `edge()` still does not check
  the source, so no path gets a new stop.
- Tests that edit or read a run-state's counters use the record: `v600_s1` (code rounds used up),
  `v508_gh_identity` (the 5.0.7-shaped keys, the record aside). `v903_replan_paths` and
  `v903_drive` pin the new edge line and the new round. `v403_schema_types` maps the codec's reads.

### Fixed

- The in-run re-plan reset now resets `state.bodyReviews` with the build's `reviews` (each build
  counts its reviews from 0). Before, after a body update and then a review re-plan, the re-planned
  build's code-change review took `edge("review.code", 0)`: an internal safety stop (on master since
  9.0.2). With 9.0.4's resume check the same leak also refused a resume of the re-planned build's
  run-state (`reviews 0 is below body_reviews 1`). The rest of the body route stays: `bodyFixes`
  (one body update per run), `bodyFixed` and `bodyCheck` (the open PR's body findings and facts),
  `bodyPending` and `bodyPendingFacts` (a mixed review's body findings for the next PR step), and
  `bodyDemoted` (read only with `state.review`, which the reset clears).

### Added

- `tests/v904_loop_record.test.mjs`: the codec (JSON fixed point, refusals), the run-state record,
  a resumed run that continues the review and code counts to the cap, every resume refusal, and the
  checkpoint record.
- `tests/v904_loop_replan.test.mjs`: the re-plan history record and its load check, the drive()
  cap, and the round-2 seam failure (car 4 review: bad pins from the child only on the build after a
  re-plan; passes on 9.0.3 unchanged).
- Review of #201: a reviewed resume with CI red on the diff (CI-fix rounds at 2: the CI-fix cap;
  code rounds at 3: the code-round cap; no coder either way), the body-update-then-re-plan case in
  one run, and the three-run resume chain through it (ends ok).

### Sizes

- `workflows/build-engine.js`: 347,945 B (+1,272 B). `workflows/build-run.js`: 413,290 B (+1,480 B).

## [9.0.3] - 2026-12-21

max 9.0.3 (yaadgaar `#126` car 4): the parent `drive()` loop. `replan` no longer calls
`buildFromRef`; `drive()` loops. No behaviour change: the differential harness pairs every scenario
of the suite identical, the new re-plan scenarios too.

### Changed

- The engine's `buildFromRef` (the seam) is the design's `drive()` loop. Each round runs one child
  build. A plan_wrong answer runs `replan` in the parent. `replan` returns `{out}` (the ask, or an
  auto-gate stop) or `{build}` (the next build's arguments). The loop takes `replan.build` at the end
  of the round and builds again. Before, `replan` called `buildFromRef` (a recursion). The child is
  still called from the parent only, so `workflow()` nests one level.
- The edge `replan.build` moves from `replan` to the loop. Its log line is the same, at the same
  point of the run.
- Names: the design calls the two functions `replanToRef` and `drive()`. The code keeps `replan`
  and `buildFromRef`, so the 8.10.x seam tests run unchanged (`v8100_split_delta` anchors on
  `async function replan(ctx){`; `v8100_split_closed` pins that the parent's `buildFromRef` calls
  `replan` and `seamAdopt`).
- `tests/state_machine_doc.mjs`: the loop is a round loop of the parent's `buildFromRef`
  (`while (true)`, an `edge()` at its end); the re-entry `replan(r.replan)` in it stays pinned.
  `docs/state-machine.md` is regenerated, with a section on the loop.

### Added

- `tests/v903_replan_paths.test.mjs`: 11 scenarios of the re-plan paths, each from more than one
  source (code judge, test judge, PR review): the unattended build, a second plan_wrong after it,
  the attended ask, an auto-gate failure (intent refusal; a hook-surface re-plan), a coder test
  conflict, an IaC path, and the held-out gate already run. They pass on 9.0.2 unchanged.
- `tests/v903_drive.test.mjs`: the structure of the loop (red on 9.0.2).

### Sizes

- `workflows/build-engine.js`: 346,673 B (+92 B). `workflows/build-run.js`: 411,810 B (+0 B).

## [9.0.2] - 2026-12-21

max 9.0.2 (yaadgaar `#126` car 3): the engine's loops are an explicit state machine. `STATES` and
`EDGES` are tables in the source, and every loop-back site calls one guard, `edge(id, round)`. The
guard adds one `log()` line per loop-back and stops nothing that the site lets loop. One behaviour
is new: a safety stop that a catch swallowed, followed by a loop-back, now stops at that `edge()`
(design risk R5). No scenario of the suite reaches it.

### Added

- `STATES` (19 states, `INTAKE` to `STOP`) and `EDGES` (18 loop-back edges, each
  `[from, to, round cap]`) in `src/build-engine.js`. `enter(state)` marks where a state starts and
  sets `state.at`. In `buildFromRef`, `enter("LOAD")` comes after the `state.mode` line, because the
  seam tests anchor their fixtures on the function's first line.
- `edge(id, round)`, called by every loop-back site before it loops back. Its checks, in order:
  1. A pending safety stop: when `state.stopLog` holds a safety stop that a catch swallowed,
     `edge()` throws it again before any other check (design risk R5, ADR-1406). `stop()` records
     the first safety stop in `state.safety` for this.
  2. The round cap: the site passes the round it is in, as it counts it. A round outside the cap is
     an internal safety stop. Each cap is the constant the site already checks, so the site's own
     stop comes first and this stop never fires while the two agree.
  3. One `edge <id> round <n>: <from> -> <to>` line through `log()` only. It never goes through
     `gate()`, so the gate log and the "gates" row of the PR stats block do not change.
- `replan.build` (`REPLAN -> LOAD`): the unattended re-plan that builds in the same run calls
  `edge()` before it calls `buildFromRef` again.
- Two edges that the design table did not name: `ci.rerun` (the one rerun of failed CI jobs per CI
  step) and `review.update` (the update-branch re-review that routes findings to the coder, bounded
  by `MAX_UPDATE_REVIEWS`). `plan.secret` and `plan.audit` are told apart by a new last argument of
  `planFindingsStop`.
- `tests/state_machine_doc.mjs`: the loop-back scan (Node's bundled acorn) and the generator of
  `docs/state-machine.md`. The scan fails when a `continue` of a round loop, a return in a round
  loop of an object with a `findings`, `update` or `plan` key, or a return of `planWrong()` or
  `replanWithFindings()` has no earlier `edge()` call in its block; when a round loop that falls
  through has no `edge()` at its end; when a loop inside a round loop is not classified; and when a
  cap is not its constant. Review of #199: every loop of the scanned functions (`planFindingsStop`,
  `replanWithFindings`, `planAndAudit`, `buildFromRef` with its closures, `replan`) must be in
  exactly one list (round loop, inner loop, or a loop with no loop-back and a reason), with its
  count. Every call of `planAndAudit`, `buildFromRef`, `replan`, `planWrong` or
  `replanWithFindings` there needs an earlier `edge()`, unless it is listed with the edge it took
  before; each listed re-entry covers a counted set of calls. Delta review of #199: every loop
  with an `await` anywhere in the file is classified too (5 outside those functions), and the
  re-entry rule is file-wide, with the 4 entry callers (`planMode` twice, `buildMode`,
  `runChild`) pinned. `orchScan`'s self-recursive retry is noted as `retry.read` work for car 8. Forward skips are listed by name.
- `tests/v902_state_machine.test.mjs`: the scan and the doc, the pinned edge-site inventory,
  mutations of each kind of site, the guard order, and a run whose edge line is in its log and not
  in its gate log.

### Changed

- `docs/stop-classes.md`: one new site, the internal round-cap stop of `edge()` (safety). No other
  site changes its class.
- `v880_stop_class`: four places build a `Stop` now; the fourth is `edge()`'s re-throw, always as
  safety.

## [9.0.1] - 2026-12-20

max 9.0.1 (yaadgaar `#126` car 2): the differential harness of 8.10.0 is a committed test tool. It
changes no shipped behaviour: the dists differ from 9.0.0 only in `FLEET_VERSION` and `RUN_SHA256`.

### Added

- `tests/diff_harness.mjs`: runs the scenario test files of two trees (a directory, or a git
  revision) and pairs every `runOne` by test file, scenario (the test's full name) and run index.
  Tree A is the base. Each difference is named by test file, scenario, run, field and call index.
  - Per run it compares the args; the agent calls, aligned by label, so a dropped, added or moved
    call is named; per call the prompt, phase, agent type, child workflow, model, the sha256 of the
    canonical schema, and the other opts; the logs; the phase titles; the unscripted labels; and
    every differing field of the result or the thrown error.
  - The pin tables (`PROGRAM_SHA256`, `ROLE_SHA256`, `SHARED_SHA256`) are compared per key. Each
    pin that differs is a difference, because the harness stubs the programs. `RUN_SHA256` is exempt.
  - One recorder records both trees: tree A's `diff_record.mjs` goes into tree B, and the tool
    refuses a pair whose `harness.mjs` recorder hooks differ.
  - Masks come from tree A's `tests/diff_masks.json`. The report prints the sha256 of each mask file
    and the hits of each mask per tree. A mask with 0 hits is a failure, unless its test file did not
    run. A mask either drops matching lines or, with `replace`, swaps the match for a token.
    `--extra-masks` adds other masks under a loud banner.
  - When the versions differ, tree A's copy is moved to B's version at the version sites only: the
    `const FLEET_VERSION` line, the `/max/<version>/` path segments (plain and regex-escaped) in
    `src` and `tests`, the README heading and the marketplace entry of max. A's dists are then
    rebuilt. Each rewritten line is listed. The tool refuses when the old version stays in a fixture.
    Only with `--no-align` is `FLEET_VERSION` a token.
  - The version pins outside the source (tests, the stop-class doc, the CHANGELOG head, the README
    census allow rules) are listed in `tests/diff_version_sites.json` (a file, a pattern
    with `{V}` or `{VE}`, and a reason). The alignment rewrites each in tree A and lists the line. A
    site that matches nothing fails the run. A car that adds a version pin adds its site there.
  - A pure version bump is a 0-difference pair: a committed test bumps a copy of the tree the way a
    car does and asserts 0 differences, exit 0, and no failing test on either side.
  - The recorder hook marker in `harness.mjs` carries no version, so a bump cannot break it. A line
    where B's `harness.mjs` differs from A's (a version aside) gets a warning banner.
  - Tree root, the pins, the `PINS_DIGEST` prefixes of the seam texts and temp paths are tokens.
  - Exit 1 for any difference, any mask problem, or any test that passes in A and fails in B (a
    banner names it). Only the test files both trees hold run; each copy gets a git index.
- `tests/diff_record.mjs` and `harness.mjs`: with `MAX_DIFF_RECORD` set to a dir, `runOne` writes
  one JSON line per run, a crashed or faulted run too. Unset, `runOne` runs as before. A tree from
  before 9.0.1 has no recorder, and the tool refuses it.
- `tests/diff_masks.json`: one mask. The `v506_build_env` Rust scenario hashes real cargo output, so
  the two short map hashes of its hash-diff prompts become a token; the rest of each line is compared.
- `tests/v901_diff_harness.test.mjs`: 29 tests, among them the pure bump pair, seeds S1 (prompt), S9 (model) and S10
  (schema), the dropped and moved call, the error path, duplicate scenario names and subtests, a zero-hit
  mask, a version fixture collision, and a test that fails only in B.
- Known limit: a mask changes text, never a number computed from it. A seeded `gate("edge ...")`
  under an `^edge ` mask left only the PR stats block different, because its "gates" row counts
  `state.gateLog` lines. Car 3 must keep its edge lines out of that count.

## [9.0.0] - 2026-12-20

max 9.0.0 (yaadgaar `#126` car 1, ADR-1754): the plugin `ccpmcwf` is renamed `max`. A pure rename,
with no behaviour change. The other 9.0.0 work follows in later PRs.

### Changed

- The plugin dir is `plugins/max`, and the plugin and marketplace entry are named `max`.
- The commands are `/max:plan-task`, `/max:build-task` and `/max:fleet-policy`.
- The workflows are `max:build-engine` and `max:build-run`. The agent types are `max:judge`,
  `max:builder`, `max:infra-writer` and `max:yaadgaar-writer`.
- The preflight looks for the scripts in `.claude/plugins/cache/*/max/9.0.0/scripts`.
- A user or project workflow file whose `meta.name` starts `max:` is a shadow (was `ccpmcwf:`).
- The PR stats block reads "Built with max". `pr_body_block.py`, `pr_state.py` and
  `pr_test_block.py` still match a block that 8.x wrote ("Built with ccpmcwf"). So a re-plan of an
  8.x task that reuses its open PR replaces the old block and does not add a second one.
- A plan ref sealed by another fleet version (8.x included) is refused as before. The reason now
  says "sealed by fleet <version>" and "re-run plan with /max:build-task <task>".
- A parked plan checkpoint of another version logs "parked by fleet <version>" and falls back to a
  full plan, as before.
- Unchanged: `refs/fleet/*`, the `fleet/` branches and `fleet-` worktrees, `~/.config/fleet`
  (policy file and held-out store), `~/.cache/fleet`, the `fleet_*` DB names, the `fleet-*.md` role
  files, the write-back markers and `FLEET_VERSION`.
- Not renamed yet: the census hook (`hooks/hooks.json`, `hooks/census_allow.py`) moved byte for byte.
  Its allow reason still reads "ccpmcwf census (exact command)". A separate PR renames it, because
  a hook change needs its own PR.

### Migration

See `MIGRATION_NOTES.md` at the repo root: the `enabledPlugins` entry, the census allow rules, the
fleet-routing rule and the reload steps.

## [8.10.38] - 2026-12-20

ccpmcwf 8.10.38 (yaadgaar `#223`, resolver part): a local hook runs no code the hasher never
froze.

### Fixed

- `#223` item 1: sed's `e` command and the `e` flag of `s` run a shell command, and the token rules
  passed `sed -e1eid` and `sed --expression=1eid`. sed is now an interpreter: only `-f <repo file>`
  (or `--file=<repo file>`) runs a sed program, and every inline script stops the run. GNU sed,
  gdb, ghc and R read options after their operands too, so every later flag word is checked (review
  of #196): up to `--` for sed and gdb, up to `--args` for R, and to the end for ghc and ghci.
- Item 5 (`npx tsx -e 1` with a `tsx/` dir) was already closed by 8.10.37: the word a launcher
  runs is a command position. The words after it stay the tool's arguments (`npm run lint -- sh`,
  5.0.5). A casefolded launcher shim now starts a tool word too (`bin/Npx tsx -e 1`).
- Item 6: only the first interpreter of a command was checked. The scan now goes on at the
  program word and over its arguments (`mytool python3 tools/x.py ruby -e1`); review of #196: so
  a program that a name rule judges stays judged by it (`tclsh bin/python -cX`). The program word
  is no command-position script, behind a wrapper too (`env python3 tools/x.py` passes).
- Item 7: python's `-m` returned early in a lenient hook (`npm run lint -- python3 -m evil`). The
  module is resolved and frozen there too.
- Items 8, 10c and 11c (the minimum list, not default deny): ipython, pwsh, powershell, tclsh,
  wish, R, jruby, truffleruby, julia, elixir, erl, guile, racket, expect, ghc, ghci, runghc,
  runhaskell, gdb, qjs, micropython, xonsh, nu, csh, tcsh and yash; `make --eval`/`-E`; the
  wrappers nix-shell, runuser and sg (refused), xvfb-run and fakeroot (allowlisted).
- Item 12: a repo text file is judged by what runs it, not by its name only. A script whose
  shebang (after env, and env -S split) names a known non-shell interpreter directly, with no
  wrapper or launcher between, is checked as that argv (`#!/usr/bin/env -S node --require=x`
  stops the run). Review of #196: a relative interpreter path in a shebang stops the run, and so
  does a backslash, a `$` or whitespace other than space and tab when env's own first word is
  exactly `-S...`. Other env -S forms (`-vS`, `--split-string`, `-S -i ...`) still pass, as on
  8.10.37; Max deferred them (yaadgaar `#223` item 15). An interpreter's program word behind a
  wrapper is no command-position script, but its shebang and content are still judged. Security reviews: a scan of the script text for what it forwards is a denylist
  and lost 7 times (shift, set --, a redirection on the exec line, a non-exec line, zsh
  `$argv`/`ARGC`, a line continuation or `${!#}`, a wrapper shebang). So the text is never read
  for that: any other script at a command position (a shell, a wrapper or launcher runner, an
  unknown runner, no shebang) stops the run when it gets any argument: a hook config word after
  it, or the staged file names (`pass_filenames` not false), since `exec python3 "$@"` runs
  python3 on a staged file. The sorted set of root names that start with `-` (from the index
  and the untracked files git does not ignore) is a git map key when not empty, so a new one
  breaks the freeze. A repo executable
  binary at a command position stops the run unless its name is an interpreter's, a wrapper's or
  a launcher's (choice: the "frozen and not interpreter-like" exception would leave a renamed
  python, `bin/x -cX`, passing).
- Item 13: the shim suffix takes `[-_]?` and a trailing letter (`python3.12t`, `node-20`), and a
  shim's wrapper or launcher name is casefolded (`bin/Env`, `bin/Npx`).

ADR-0645 sweep against 8.10.37 over 612,263 entries (13,239 of them
`sh -c`): 0 refuse->pass. False-stop replay over 78 local configs (180 local
hooks, 139 hook words are repo scripts with a shebang): 7 hooks run a script that no direct
interpreter runs; 3 of them (in 1 config) are newly refused, because they get the staged file
names. No other verdict changed.

## [8.10.37] - 2026-12-20

ccpmcwf 8.10.37 (yaadgaar `#220`, `#229`): the hasher freezes every submodule git dir, and a
launcher's tool word carries a version only when the repo declares that exact version.

### Fixed

- `#220`: a local hook that runs `git status` or `git diff` makes git run each submodule's
  `core.fsmonitor` from the submodule's own git dir, which was not frozen. The git map now holds,
  for each gitlink and every `.git` below the root, the pointer's bytes (MISSING when absent, DIR
  for a dir) and the git dir it names; and every git dir under `<common>/modules` and under the
  worktree's own modules dir (they differ in a linked worktree), nested ones too. Per git dir:
  `config`, `config.worktree`, their include targets, `commondir` (and the dir it names),
  `info/exclude`, `info/attributes` and every file under `hooks/`. `.gitmodules` is frozen too.
  Keys name a git dir below the worktree's own git dir or the common dir, not by absolute path.
  Security review: a symlink on a frozen submodule git path (the pointer, its target, config,
  `info/`, `hooks/` or an include target) stops the run, and include chains are followed (cap 10);
  each target must be a regular file inside the git dir, or the run stops. Second review: the
  check is on real paths. An include value with a `..` component stops the run, and the real path
  must equal the normal path (no symlinked component) and lie under the git dir's real path.
  Writer reach (observed): `sandbox.py` ro-binds the common git dir, but only for the program runs
  it wraps. The builder agent (planner, test writers, coder) keeps Write, Edit and Bash, and the
  plugin's only hook (`census_allow.py`) allows one exact census command and gates no file write.
  The gitlink's `.git` file is inside the writable worktree. So the priority stays.
- `#229`: `declared_tool` stripped `@<version>` and `@npm:<alias>`, so `npx eslint@npm:evil` and
  `npx eslint@99.0.0` passed. The tool word of `npx`, `bunx`, `pnpx`, `uvx`, `pnpm dlx`, `yarn dlx`
  and `npm`/`pnpm`/`yarn exec` must be a package name. An `@npm:` alias, a range or tag, any other
  suffix, a version on a `uvx` tool word and a version that the repo does not declare stop the run
  with a specific finding. `@<version>` can pass only after `npx` and `pnpm exec`, and only when
  that exact version is declared in `package.json` or `package-lock.json` (both then frozen,
  MISSING when absent); the earlier rules still refuse any `@` tool word after the other
  launchers. A launcher word is checked wherever it stands: after a non-wrapper word, a repo
  script or another tool's words (`mytool npx --package=x eslint`). Security review: at every
  package launcher position the tool must be declared (a repo-local bin or a declared dependency);
  `dlx` needs a declared exact version, since it always fetches from the registry; a tool word
  with an archive suffix (`.tgz`, `.tar`, `.tar.gz`, `.zip`, `.whl`) stops the run, as do `/`
  and `:` specs other than `@scope/name`. Second review: the archive check runs on the whole tool
  word (`pkg@1.0.0-x.tgz`), and a version must be strict SemVer with no archive suffix.
- Tighten only. ADR-0645 sweep of 8.10.35 (`hasher.py` is byte-identical at 8.10.36) against
  8.10.37 over 63,360 generated hook entries (10 prefixes, 22 launcher forms, 36 tool words, 8
  tails) and 9,052 of them inside `sh -c`: 0 refuse to pass. Pass to refuse: 10,955
  (launcher tool word, undeclared tool and launcher flag findings, and interpreter findings where a launcher's tool
  word is now a command position, such as `scripts/x.sh uvx node`). The #220 map keys change no hook
  verdict; the map-change tests prove them. False-stop replay over the 78 local hook configs that
  load (19 more fail the gitdir check by design): no verdict changed; none of them has a gitlink.
  Tests: `tests/v81037_submodule_npx.test.mjs`.

## [8.10.36] - 2026-12-20

ccpmcwf 8.10.36 (yaadgaar `#199`): a plan test_cmd that the repo's CI never runs is an advisory open
decision. The Build question asks; the run never stops on it.

### Added

- `test_db_decl.py` prints `ci_tests`: the test-step command segments of the repo's CI files at
  `origin/<default>` (GitHub `run:` steps, inline or block; GitLab script lists), the calls it does
  not follow and the skipped files. It reads the CI files once, before the `.fleet-test-db.json`
  read, so `ci_tests` is there with or without a declaration; `ci_db` is unchanged. Text is split
  on LF only.
- After the plan, the engine checks the test_cmd's runner kind against those segments with
  `testRunnerPrefix`. A clean read with no segment of that kind adds an open decision: the Build
  question asks under `default`, `auto` and unattended (never auto-decided, no auto gates), and the
  result carries `ci_test_advisory`. Build mode with `confirm: "auto"` (read again at
  `infra:verify-plan`) and an unattended in-build re-plan ask the same way (its result carries the
  advisory too). No CI files, a call, a skipped file, a cut list or a `make` or `npm` test step of
  another kind (a target or script the check does not follow) is "unknown": one log line, no ask
  (the #196 precedent). So is a test segment whose runner the table does not read (`pnpm run test`,
  `tox`, `hatch test`, a variable command, a quoted `sh -c`): the check asks only when every test
  segment has a known kind and none matches. The `npm` and `jest` kinds count as one. With no
  declaration, a CI file git cannot read is a skipped row, never an error; with one, it is the
  #196 error, as before.
- CI file names, commands, calls and image values reach the log, the stop reasons and the advisory
  through `capPath` (control characters as `?`), for `ci_tests` and the #196 `ci_db` lines.
- A relay with no usable `ci_tests` stops the run (`failed`, `stop_gate: "db"`), as one with no
  `ci_db` does.

## [8.10.35] - 2026-12-20

ccpmcwf 8.10.35 (yaadgaar `#218`, `#224`): an interpreter in a local hook runs only a repo file it
names; inline code attached to a flag stops the run. A git-ignored buf config is frozen and checked.

### Fixed

- `resolve_toks` in `hasher.py` skipped every token that starts with `-`, and the `-c` refusal
  matched only the exact token `-c`. So `python3 "-cimport os; ..."`, `node --eval=...` and
  `perl -esystem(1)` passed, as plain hooks and (since 8.10.26) inside `sh -c` payloads. The
  inline code ran logic the hasher never froze. The hole is older than 8.10.26.
- `hasher.py` now gives each interpreter a flag allowlist (`INTERP`, `interp_flags`): python,
  pypy, node, nodejs, tsx, ts-node, deno, bun, perl, ruby, php, lua, luajit, Rscript, osascript,
  awk, gawk, mawk, nawk and the shells sh, bash, zsh, dash, ksh, mksh, ash, fish. An allowlist,
  not a list of code flags, because one letter means different things per interpreter (python
  `-E` and perl `-E`, bash `-e` and ruby `-e`, python `-I` and perl `-I`). A flag outside the
  list stops the run in every form: exact, attached (`-cX`), with `=` (`--eval=X`) and in a
  cluster (`-Bc`, `-Ic`). Module and include flags (perl `-M`/`-m`, ruby `-r`/`-I`, node
  `-r`/`--require`/`--import`/`--loader`, php `-d`) are refused, never resolved.
- The interpreter's program (the first word after its flags, python's `-m` module, or php/awk
  `-f <file>`) must be a repo file, which is frozen. A bare interpreter (pre-commit would run the
  first staged file), `-` (stdin), a PATH name (`python3 mytool`) and awk's program text stop the
  run. Python's attached `-mX` now goes through the `-m` rule (before, it was skipped as a flag).
- The check runs on every word of a command, so an interpreter behind a wrapper
  (`env python3 -cX`, `timeout 5 node --eval=1`) is caught, and on each simple command of an
  `sh -c` payload. An exact `-c` keeps its finding (`inline payload after -c`); a lenient hook (`npx tsx -c`),
  which skipped that rule, now stops too.
- An argument that names a repo dir (`pytest sh -q` with a `sh/` dir) stays a path unless a wrapper
  word (`env`, `timeout`, `nice`, `xargs`, `exec`, ... the `WRAPPERS` set) comes before it. A
  program word that is no PATH name (`python check_x`) keeps the token rules' finding.
- Review of #188: awk and php go on parsing their options after `-f <program>`, so each `-f`
  value must be a repo file and each later option is checked (`gawk -f x.awk "-eBEGIN{...}"`,
  `php -f x.php -dauto_prepend_file=...`). awk's first operand is program text even when it names
  a repo file. Python `-X` takes only options that load no code from outside the freeze (`dev`,
  `utf8`, `importtime`, `tracemalloc`, `faulthandler`, `frozen_modules`, ...; not
  `pycache_prefix`).
- Second review of #188: a wrapper's flags are an allowlist too, deny by default
  (`WRAPPER_SPEC`). A flag can carry a command string (env `-S`, script/flock/su `-c`, sudo `-s`)
  or move the cwd (env `-C`, sudo `-D`, nsenter and unshare `--wd`, systemd-run `--same-dir`,
  bwrap `--chdir`), so every flag outside the list stops the run. Only env (`-i`, `-0`, `-u NAME`,
  `--unset NAME`), timeout (`-v`, `-s`, `-k`, `--preserve-status`, `--foreground`) and nice
  (`-n N`) have one. Long names match exactly, so getopt_long's prefixes (`env --split`,
  `--spl=...`) are refused. A value option takes the next word, so `env -u NAME -S ...` is seen.
  script, flock, su, find, parallel and run-parts take options after their operands, so every
  later flag counts.
- Third review of #188: env's `NAME=VALUE` operands stop the run (PYTHONPATH, NODE_OPTIONS,
  LD_PRELOAD, BASH_ENV and the like load code). A wrapper that runs its command through a shell
  (watch, script, su, parallel, firejail) or in another root or cwd (chroot, systemd-run) stops the
  run in every form. The word a launcher (npx, uv, pnpm, ...) starts is a command position, so
  `npx tsx -e ...` stops even when the repo has a `tsx/` dir. A launcher's own flags
  (`uv run --with=<pkg>`, `poetry run -C`) stop the run.
- Fourth review of #188: env's `-` and `--` end no assignment, so a `NAME=VALUE` after either one
  (`env -- PYTHONPATH=x ...`, `env - LD_PRELOAD=x ...`) stops the run with the env finding.
- Review of #188: an interpreter name is casefolded and matches its stem with a version-like
  suffix that starts with a digit or `.`, `_`, `-` (`python3.13t`, `pypy3.10`, `nodejs20`,
  `python-dbg`, `php-cgi`, `Python3`, `NODE`, and `pythonw`). So `shellcheck`, `phpcs` or
  `perltidy` is no interpreter; the few PATH tools whose names do match (`ruby-lsp`,
  `bash-language-server`, `node-gyp`, `php-cs-fixer`) are listed as no interpreter. A path to a
  repo text file (`scripts/node-run.sh`) is a frozen program, never an interpreter or a wrapper,
  so the words after it are still checked. A repo binary (an interpreter that a venv made with
  `--copies` put in the repo) is judged by its name, and so is a shim: a repo text file named
  exactly like an interpreter with no suffix or a version only (`bin/python`, `./python`,
  `bin/python3.12`, `bin/node`), or like a wrapper or launcher (`bin/env`, `bin/timeout`). A bare word goes through PATH even when a
  repo file has its name. The launcher check runs at every command position (the first word,
  every word after a wrapper word, and every tool word a launcher starts, until no new one is
  found) and matches the launcher by its basename (`/usr/bin/npx`); `bunx` and `pnpx` are
  launchers.
- Fourth review of #188: env's `-` and `--` end no assignment, so a `NAME=VALUE` after either one
  (`env -- PYTHONPATH=x ...`, `env - LD_PRELOAD=x ...`) stops the run with the env finding.
- Review of #188: an interpreter name is casefolded and matches its stem with a version-like
  suffix (`python3.13t`, `python3.12d`, `pypy3.10`, `nodejs20`, `node20`, `node-20`, `Python3`,
  `NODE`, and `pythonw`). The suffix starts with a digit or a dot, or with `-` or `_` and a digit,
  so `shellcheck`, `phpcs`, `perltidy`, `luacheck`, `ruby-lsp` or `bash-language-server` is no
  interpreter. A path to a repo file (`scripts/node-run.sh`) is a frozen program, never an
  interpreter or a wrapper, so the words after it are still checked; a bare word goes through
  PATH even when a repo file has its name. The launcher check runs on every launcher word at a
  command position (`timeout 60 npx --package=x ...`), and `bunx` and `pnpx` are launchers.
- Tighten only. ADR-0645 sweep of 8.10.34 against 8.10.35 (`hasher.py` is unchanged since 8.10.28)
  over 309,448 generated hook entries (52 command words with interpreter and wrapper shims, about
  240 flag forms, 8 program forms, 30 wrapper, launcher and stem-named repo-script forms) and 2,507
  of them inside `sh -c`: 0 refuse to pass. Pass to refuse: 203,198 plain and 1,608 in `sh -c`: an
  interpreter flag outside the allowlist (155,883 / 1,250), a wrapper that runs a shell or moves
  the root or cwd (13,020 / 118), a launcher flag (13,020 / 52), a wrapper flag outside the
  allowlist (12,915 / 114), a program that is a PATH name or a repo dir (4,628 / 38), no program
  file (2,689 / 28), awk program text (643 / 3) and an attached `-mX` with no repo module (400 /
  5). No `shellcheck`, `phpcs` or `ruby-lsp` entry changed. A false-stop replay over the local
  hooks of 102 real pre-commit configs (264 local hooks) changed no verdict.
- `python -m <module>` keeps its rule (a module outside the repo, such as `pytest`, stays
  refused), and a flag value in its own token (`-W error`, `-o pipefail`) stays refused by the
  token rules as before. The 5.0.5 test that a bare `sh -e` passes now expects the new finding
  (a bare shell names no program file).
- yaadgaar `#224` (from 8.10.26): `buf_config` found buf configs with
  `git ls-files --cached --others --exclude-standard`, so a git-ignored `sub/buf.yaml` or `buf.work.yaml` that buf reads
  was neither frozen nor checked for `plugins` or `policies`. It now walks the worktree (only
  `.git` is skipped; ignored and untracked files count): each `buf.yaml`, `buf.work.yaml`,
  `buf.lock` and `buf.gen.yaml` found is frozen and the two config files are checked. Chosen over
  refusing ignored buf files, so a repo that ignores one keeps working and an edit to it is still
  a hash change.

## [8.10.34] - 2026-12-20

ccpmcwf 8.10.34 (yaadgaar `#227`): the lock check of the uv cache warm applies the ADR-1433 root
check, so an ancestor uv workspace cannot make a stale worktree lock pass.

### Fixed

- uv walks up from the worktree. An ancestor `pyproject.toml` whose `[tool.uv.workspace]` names the
  worktree as a member becomes the workspace root, and `uv lock --check` then checks that root's
  `uv.lock`. With uv 0.13.13 it exits 0 on a current ancestor lock while the worktree's own lock is
  stale. A worktree with no `pyproject.toml` checks an ancestor project in the same way.
  `UV_NO_CONFIG` does not stop the walk, and `uv lock` has no flag that stops it.
- `uv_lock_check.py` now runs `uv lock --check --verbose`, with its stderr in a temporary file. It
  keeps the exit code only when uv's log shows the worktree as its project root ("Found project
  root: X", every X the worktree) and as its workspace root ("No workspace root found, using
  project root", or "Found workspace root: X", every X the worktree). Any other root, or no such
  line, gives `exit_code` null (no verdict). `RUST_LOG` is dropped for the check, because it
  overrides `-v`. The output keys and the digest do not change.
- `uv run --locked` walks up the same way and would sync the ancestor's lock into the gate uv cache.
  The warm command now runs only on a checked `exit_code` 0 (before: unless it is 1). A null, 1 or 2
  skips the warm; the stop still reads only 1, and the gates keep their own `not_run`.
- Real uv (offline) keeps the code where it must: an ancestor workspace whose members do not include
  the worktree (uv logs "Found workspace root `X`, but project is not included", then "No workspace
  root found"), and a worktree that is its own workspace root with members. So a fleet worktree
  inside a uv workspace checkout does not lose its check.
- Not in this change: a `--frozen` or `--no-sync` test_cmd warms with no check, and the full-run
  test judge runs a uv test_cmd with no root check; both walk up the same way.

## [8.10.33] - 2026-12-20

ccpmcwf 8.10.33 (yaadgaar `#216`): a tracked file name can no longer turn a red default formatter
into a NO_STAGE skip (ADR-1495).

### Fixed

- A tracked file name can hold the whole line ``No hook with id `<id>` in stage `pre-commit` ``.
  A name-listing formatter (`gofmt -l`, `--list-different`) prints that name on a line of its
  own, and the anchored NO_STAGE match in `format_files.py` read it as pre-commit's own line, so
  the build skipped a red default formatter. pre-commit writes hook output and its own NO_STAGE
  line to the same stdout, so the streams cannot be told apart. The shape can: pre-commit returns
  with that line before it installs or runs any hook. Now the skip needs exit code 1 and a stdout
  (split on LF) that holds that one exact line for the id (stage `pre-commit`, or `commit` before
  pre-commit 3.2) and pre-commit log lines (`[INFO] `, `[WARNING] `, `[ERROR] `) only. A run
  with a hook's status line, a `- hook id:` line, a file name, a second NO_STAGE line, a CR, or
  another exit code is red, not a skip. stderr is not read for the skip: a hook can write to it
  directly. A genuine NO_STAGE is still skipped as before.

## [8.10.32] - 2026-12-20

ccpmcwf 8.10.32 (yaadgaar `#215`): a plan whose Open decisions section says "None." but that names open decisions
elsewhere now asks. This only makes the checks stricter.

### Fixed

- `plan_hash.py` set its `mention` flag for a line outside a fence that names "open decisions", then dropped it when
  a real heading existed. A plan with `## Open decisions` / "None." plus a `**Open decisions:**` bold block counted 0
  and built without asking. Now count 0 plus such a mention outside the recognised sections gives count `null` and
  `open_decisions_unknown: "unparsed_mention"`, which asks. The Open decisions heading itself and lines inside the
  section are no mention. A heading at the section's level or higher closes the section first, so
  `## Still-unresolved open decisions` right after it asks, and so does `## Non-goals and open decisions`. The check
  reads dashes and a soft hyphen as a space (before `norm()` strips the soft hyphen) and matches the singular. A real count is unchanged. A "Questions for ..." heading is still not parsed (a plan-audit judgement).
- An Open decisions section with no text at all (not even "None."; for example same-level sub-labels close it at once)
  counted 0. Now it is count `null` with `open_decisions_unknown: "empty_section"`, which asks.
- The engine comment, `SKILL.md` and the `plan-audit` role name an empty Open decisions section as unreadable (docs only).
- The open-decisions `confirm_reason` now says that choosing Build relaunches with no confirm, so the auto gates
  will not run (no gate ran on this path).

## [8.10.31] - 2026-12-20

ccpmcwf 8.10.31 (yaadgaar `#206`): the stale-lock stop of the uv cache warm reads a
digest-checked program fact, not a bare integer an agent relays (ADR-1406).

### Fixed

- Since 8.10.17 the warm step (`infra:uv-warm`) ran `uv lock --check` as a plain shell command and
  relayed its exit code as `lock_check_exit`. No program digest covered that integer, so a wrong 1
  forced a false safety stop ("uv.lock is stale"), and a wrong 0 fell back to the fingerprint stop.
- The check is now the shipped program `uv_lock_check.py <worktree> <env json>` (program 55). It
  runs `uv lock --check` in the worktree with the warm's env (the test_cmd env, then the test
  judge's env), takes uv from the PATH with every entry inside the worktree dropped (that keeps
  out only a planted uv binary), lifts its own resource caps for uv, and stops uv after 150 s. It
  prints `{exit_code, args, program, digest}`; `args` holds the worktree and the sha256 of the env
  JSON, so a relay copies 64 hex characters, not the escaped env. `exit_code` is null when no uv
  runs or uv times out. The program runs no git.
- The step relays that output in the slot `lock_check` (a `PROGRAM_SLOTS` entry, so the per-call
  schema requires it and the prompt asks for `file_sha256`). The engine checks the program, the
  digest and the arguments after the fingerprint check; a mismatch stops at `contract`, with no
  retry (the step is not read-only). The digest catches a mis-copied value, not a deliberate
  forgery; a forged 0 still meets `--locked` and the fingerprint check. The exit is logged only
  after the digest check passes. Only a
  checked `exit_code` 1 stops (gate `gates`, class safety, the same text as before). Any other
  value, a null slot or no result is no verdict, as before. `lock_check_exit` is gone from the
  schema and the prompt.
- Not in this change: the full-run code judge and the other roles still run a uv test_cmd without
  `--locked` (yaadgaar `#191` item 7); that fix moves the role pins.

## [8.10.30] - 2026-12-20

ccpmcwf 8.10.30 (yaadgaar `#217`): `changed_defs.py` reads more of a line led by `}` or another
leading closer. Before, two header forms on such a line were a fail-open (a follow-up of `#205`).

### Fixed

- A header after leading annotations or attributes was not read: `} @Override public void f() {`
  (Java), `} #[inline] fn f() {` (Rust), `} [Obsolete] public void F()` (C#),
  `} #[Pure] public function f() {` (PHP). An edit in that definition, or a change to its
  signature, named only the outer owner (a class or an outer function), so its callers were never
  checked. A top-level Rust or JS line of this kind was already unproven. Now `strip_ann` steps
  over the annotations before the header is read. The forms are per language: `@Name`,
  `@a.b.Name` and `@Name(...)` (balanced, quote-aware, several in a row) in Java, Kotlin, Scala,
  Swift and JS/TS; `#[...]` and `#![...]` in Rust and PHP; `[...]` in C#. Ruby `@ivar`, Perl
  `@arr`, PHP `@f()` and a JS `[a] =` are not stripped.
- A header after a second block opener (`} else if (a > 1) { function f() {`) or after code that
  follows a `;` on no open bracket (`} const t = "}"; function f() {`, which named `t` only) was
  not read. Now `lead_tail` reads the code after each `{` and each such `;` when the line leaves two
  `{` open at its end, or holds code after such a `;`. Only a keyword-led header there is named
  (`seg_names`: a definition keyword, a JS `const f = () =>`, a C-family typed method, a Rust impl),
  never a call shape. A header shape there that is not read (`fun <T> T.f() {`) makes the line
  unproven when the first closer is `}` or `;`, or a comment follows a closer (a tightening). A
  call or an expression statement there (`k(function () {`, `it("x", () => {`) keeps the 8.10.24
  reading: no name and nothing unproven. So does a segment that starts with a control keyword
  (`if`, `for`, `while`, `switch`, `else`, `try`, `do`, `catch`, `finally`, `loop`, `match`,
  `select`): `} else { if (y) {`, `} else { for (;;) {`.
- A line that leaves at most one `{` open and holds no code after a top-level `;` keeps the 8.10.24
  reading: `} else {`, `} else if (x) {`, `} catch (e) {`, `} finally {`, `} while (x);`, `});`,
  `}, {`, `}).then(() => {`, `}, function () {`, `} else { return x; }`. A `{` that closes on the
  line opens no block (a TS type literal: `}: { a: string }) => {`). A `;` after a `)` or `]` that
  closes a bracket of a line above is not top-level (a Go if header: `}, d); err != nil {`). The
  sweep found both forms. A `;` after a top-level `if`, `for` or `switch` is an init statement,
  not a boundary (Go: `} else if err := s.g(); err != nil {`, `} else if v, ok := m[k]; ok {`).
- `lead_tail` cuts the text after each boundary only when the line triggers, each up to the next
  boundary, so a long minified line costs linear time (a 284 KB line: 2.0 s, 40 MB, as at 8.10.24).
- `strip_ann` matches its compiled pattern at an offset, so a long run of annotations costs
  linear time (300k `@a() ` on one line: 4 s, against 23 s for the first cut).
- The names add to the 8.10.24 reading, so no name is dropped. Sweep (ADR-0645) against 8.10.24
  (5a6b98f): no name dropped and no stop removed. The PR body has the counts.

## [8.10.29] - 2026-12-19

ccpmcwf 8.10.29 (yaadgaar `#221`): `sandbox.py` no longer reads `<worktree>/.git` a second time. This only
makes the checks stricter.

### Fixed

- `sandbox.py` ran one unbound `git -C <worktree> rev-parse --git-common-dir`. The callers (`cover_diff.py`,
  `mutants.py`, `scratch_copy.py`, `clippy_check.py`, `pr_state.py`) check `<worktree>/.git` with `fleet_gitdir()`
  just before, so a `.git` rewritten after that check could name another repo's git dir to the sandbox. Each
  caller now reads the common git dir through its bound git (`fleet_git_c`) and passes it as `common` in the
  spec. `sandbox.py` runs no git for the worktree. A spec with no `common` key is refused; `null` means no git
  dir. A `common` that is, or holds, HOME, the config dir, the cache dir, the held-out store or the worktree is
  refused too (it would be bound back read-only after the tmpfs over it). The five callers pin the new `sandbox.py` sha256.
- The copy's `.git` file that `sandbox.py` reads (git true) and the `git` calls of `cover_diff.py` in the scratch
  copy are not changed: the copy is a fresh overlay in each sandbox run, so no sandboxed test can leave a changed
  `.git` behind, and the callers read the copy only outside the sandbox.

## [8.10.28] - 2026-12-19

ccpmcwf 8.10.28 (yaadgaar `#219`): a tool output is split on LF only, so a U+2028, U+2029, U+0085,
VT or FF inside a name can no longer drop or forge a record. This only makes the checks stricter.

### Fixed

- `clippy_check.py` split cargo's JSON stream with `str.splitlines()`. serde_json leaves U+2028 and
  U+2029 raw inside a string, so the message for a file with such a name broke in two, `json.loads`
  failed on both halves and the lint finding vanished. The script now splits on LF, strips one
  trailing CR. A non-empty line that is not JSON (a proc-macro or `build.rs` print passes through
  cargo) is counted and noted in the gate reason ("N non-JSON line(s) in cargo output"); it is never
  a stop, and every parsed finding still routes.
- The same split on LF only in the scripts that read git refs, tag headers, git config, a diff or
  a Makefile: `branch_scan`, `plan_ref`, `fleet_branch`, `fleet_scan`, `hasher` (git config and
  ref lists), `push` (git output and config keys), `tf_gate` (the fmt-only diff test, where text
  after a U+2028 in a changed line was ignored), `cover_diff` (the uv workspace log),
  `hook_surface` (Makefile recipes), `gh_identity` (`ssh -G`), `callers`, `exclude_add` and
  `session_project`.
- Left as they are: the pytest ini scan in `hasher` (it mirrors iniconfig's `splitlines` on purpose)
  and the places that split text the program wrote, or output where a wrong split can only fail
  closed.

## [8.10.27] - 2026-12-19

ccpmcwf 8.10.27 (yaadgaar #201): every program that runs git in a fleet worktree checks first that
the worktree's `.git` file names the worktree's own git dir.

### Security

- Nothing checked the `.git` gitfile of a fleet worktree. The coder and the test writers keep
  Write, Edit and Bash (`agents/builder.md`), the census hook never denies, and `sandbox.py` wraps
  only the gate test runs. So a role agent can write `<worktree>/.git`, and a `gitdir:` line that
  names another repo turned every later git read of a program to that repo: HEAD, the config, the
  tracked files, the diffs and the scratch `worktree add`.
- 32 programs (every one that runs git in the worktree) now carry a `FLEET_GITDIR` block, the same
  bytes in each, and call `fleet_gitdir(wt)` before their first git call. The block drops the git
  env vars that override the `.git` file (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`,
  `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE`).
- `<worktree>/.git` is lstat'ed first: a symlink, or anything but a real dir or a regular file, is
  refused.
- A fleet worktree `<repo>/.claude/worktrees/fleet-<key>/main`, or the re-plan worktree
  `fleet-<key>/replan-<n>` that `replan()` makes, passes only when its `.git` is a
  regular file whose `gitdir:` line (parsed by the program) names the dir that
  `git rev-parse --absolute-git-dir` reads, that dir is `<common>/worktrees/<leaf>[N]` (`main` or
  `replan-<n>`; git adds N when another fleet run holds the name), its `gitdir` file names `<worktree>/.git` and its
  `commondir` is the repo's common git dir (`<repo>/.git`, or what git reads in `<repo>` when the
  repo is itself a linked worktree).
- Any other path (a main checkout) passes only with a real `.git` dir that git reads. A `.git`
  file outside the fleet layout is refused: no trusted repo root names its common dir, so a built
  `<x>/worktrees/<y>` dir could pass a name check.
- The checked dir is bound. `fleet_git_c(<worktree>)` gives every later git call in the worktree
  `--git-dir=<checked dir> --work-tree=<worktree> -C <worktree>`, so git never reads
  `<worktree>/.git` again (no check-then-use window). Git calls in the programs' own scratch
  copies keep a plain `-C` (residual: `sandbox.py` reads the worktree git dir itself).
- A mismatch exits 3 with `fleet gitdir check:` on stderr.
- `parked.py beat <worktree>` (the hasher's heartbeat) checks and binds the worktree too. `claim`,
  `release` and `rerun` get the session's checkout, which may be a linked worktree, and stay
  unchecked.
- The engine: a failed program relay whose reason carries that mark stops as safety at the new
  gate `integrity` (`STOP_GATES`, one stop-classes row). Every other failed relay of these steps
  still stops as safety; the mark only picks the gate.

### Tests

- No program keeps a plain `-C <worktree>` git call; every git spawn in hasher.py, including the
  8.10.26 hook config read and tag chain (`for-each-ref`, `cat-file -t`, `cat-file tag`), goes through
  `GIT`, which carries `fleet_git_c(wt)`.
- PR #185 review B1: real programs run on a real `git worktree add --detach .../replan-1` worktree
  (and a second run's `replan-11`); `parked.py beat` refuses a forged gitfile.
- New `v81027_gitdir`: the block is the same in each program and each calls it; real fleet
  worktrees (`main`, `main1`, relative links, a fleet run started from a linked worktree) and a
  main checkout pass; forged targets (another repo, another repo's worktree, a sibling fleet run,
  `<repo>/.git`, no `.git`, a symlinked `.git`, a gitfile outside the fleet layout, a built
  `worktrees/<x>` dir) and the git env overrides are refused or dropped; a stub git that rewrites
  `.git` right after the check finds every later call in the worktree bound; each of the 32
  programs exits 3 on a forged gitfile with no stdout; four programs still run on a real fleet
  worktree; the engine stops at `integrity` only for a failed program relay.
- The oracle tests that exec `changed_defs.py`'s body skip the `fleet_gitdir(wt)` line;
  `v840_agent_types` stubs `gitdirStop`; READS maps the two reads of `gitdirStop`; the README
  stop_gate list names `integrity`; the `plan_files` sha pin moves (8.10.27 block with the re-plan leaf).
- Fixtures that ran programs in a linked worktree outside the fleet layout now make it at
  `<repo>/.claude/worktrees/fleet-<key>/main`, with the scratch and plan dirs next to it
  (`v801_run_lock`, `v832_relaxed_beat`, `v8106_rootdir`,
  `v81015_dotgit_worktree`); a symlinked `.git` in `v81015` now stops at the gitdir check. The
  source-shape tests read `*fleet_git_c(wt)`; mutants.py's `UV_PREFILL_SHA256` pin follows
  cover_diff.py's block.

## [8.10.26] - 2026-12-19

ccpmcwf 8.10.26 (yaadgaar `#213`, ADR-1763): an unchanged inline `sh -c` local hook resolves under a
fixed shell grammar, and the fleet freezes what it reaches (buf config, tags). An unresolvable local
hook now stops the run before the test writers.

### Fixed

- yadgarhq/proto `#741` (8.10.17) stopped at the freeze on its project-authored hook
  `buf-breaking-previous`, an `sh -c` payload that runs `git describe` and then
  `exec buf breaking --against ".git#tag=$previous"`. `hasher.py` has refused every `-c` payload
  since 2.1.0, so every proto build would stop there.
- `hasher.py` resolves a local hook whose tokens are exactly `sh|bash`, `-c`, `<payload>` (no
  `args`) when all of these hold:
  - the hook's entry and args are the same in the worktree and at HEAD
    (`git cat-file blob HEAD:.pre-commit-config.yaml`, read with PyYAML). In a build, HEAD is the plan base, or fleet
    commits on it, which cannot change the frozen `.pre-commit-config.yaml`; the hasher gets no new
    argument;
  - the payload parses under a fixed grammar (`sh_parse`, the `SH_GRAMMAR` block, never run):
    `;`, newline, `&&`, `||`, `if`/`then`/`elif`/`else`/`fi`, simple commands with `>/dev/null`
    or `2>/dev/null`, single and double quotes, a quoted `"$name"`/`"${name}"` of a variable
    assigned earlier, and `name=$(git describe <flags>)` alone at the top level, once per name
    (lower-case names; flags `--tags`, `--abbrev=N`, `--match=<lit>`, `--exclude=<lit>`,
    `--exact-match` only);
  - each simple command, those in `$(...)` too, passes the existing token rules: the command
    word is a PATH binary or the existing allowed forms, and each argument a repo file, dir,
    option, number, PATH name or table subcommand.
- Refused, each with a finding that names it: `.`/`source`, `eval`, every other builtin (`cd`,
  `set`, `export`, `trap`, `read`, ...), a variable or `$(...)` in command position, `$(...)`
  anywhere but an assignment's whole value, every other redirection and the here-doc, pipes (even
  when both sides resolve), `&`, backticks, backslashes, subshells, functions, loops, `case`,
  brace groups, `!`, `[[`, comments, globs, brace and tilde expansion, `$((`, `${x:-y}`, special
  parameters (`$1`, `$@`, `$?`), unassigned variables (the environment), and an assignment prefix
  (`X=1 cmd`).
- Stricter than the ruling's wording (fail closed, after the fourth security review): the shell
  expands a variable at run time, so a variable is allowed only quoted and only in two places: as
  an operand of a `[`/`test` string or number test (`-z`, `-n`, `=`, `!=`, `-eq`, ...), and as
  buf's `--against ".git#tag=$name"`. An unquoted variable (field splitting turns a planted file
  name `v1.0.0 --config=evil.yaml` into a buf flag), a variable in `echo` or any other argument,
  a literal assignment, any command substitution other than the `git describe` one, and every
  file test (`-e`, `-f`, `-d`, ...; an empty directory is not even listed by git) are refused.
  `git describe` (in a payload or a plain hook) takes only the flags above: `--all`, `--contains`,
  `--dirty` and a commit-ish read refs no map freezes. A tag-reading hook stops on a tag name
  outside `[A-Za-z0-9._/-]` (`v1,subdir=x` would add a buf selector option). Fifth review:
  `git describe` prints an annotated tag's internal `tag` header, not its ref name, so every
  header on the chain (a tag of a tag too) must equal the ref name, or the run stops. Sixth review:
  git reads the first of a repeated header, so the header block must be exactly `object`, `type`,
  `tag`, `tagger`, once each and in that order, and git's own `%(tag)` must equal the ref name.
  A header block of another shape (no `tagger`, a `gpgsig*` header) stops with its own message:
  `annotated tag <ref>: header block is not object/type/tag/tagger (<keys seen>)`.
- Table: `git describe`; `buf breaking|lint`. A buf pass freezes `buf.yaml`, `buf.work.yaml`,
  `buf.lock` and `buf.gen.yaml` (MISSING when absent; one below the root by its path only), and
  refuses a `buf.yaml` or `buf.work.yaml` that does not parse or names `plugins` or `policies`
  (programs buf runs). `.git#tag=<name>` and `.git#tag=$name` name the repo's own git dir; other
  `.git#` refs (`branch=`, `ref=`, `subdir=`) stay refused, as refs/heads is not frozen.
- A hook that runs `git describe` or reads `.git#tag=` hashes every tag into the git map
  (`tagref:refs/tags/<name>`): a new, moved or deleted tag is a hash violation. A
  `git fetch --tags` in the main checkout during a build therefore stops the run.
- Security review of the branch (each refused, each with a test): `.git#` anywhere in a token,
  after `--opt=` too, goes through the `.git#` rule (only `tag=<name>`, which hashes refs/tags);
  a word starting with `-` after `exec` (`exec -a name`, `exec -c`) refuses the payload; a buf
  command's flags are an allowlist (`--against <.git#tag=...>`, `--error-format <format>`,
  `--exclude-imports`), so `--config` in every form (inline JSON or another file) and any other
  flag are refused. Second review: `.git#tag=` passes only as the value of buf's `--against` (any
  other position, a non-buf command or a launcher target is refused), and never when a worktree
  path has that name; `buf` resolves only as the command word, so buf behind a launcher
  (`npx buf`, `uvx buf`, `pnpm exec buf`, `yarn buf`) or as any other argument (`env buf`) is refused
  (choice: refuse, rather than locate buf in the token list). Third review: a bare command word
  that is both a repo file and a PATH binary (a root file `buf`, `git`, ...) is refused, for every
  hook: the hasher froze the file while the shell runs the PATH binary, and a repo file `buf`
  switched buf's checks off. A command word with a path (`./tool`) keeps the existing rule.
- An `unresolvable local hook` finding halts at `hasher:pre-writers` (class `safety`, gate `hash`),
  before any test writer runs; it depends only on HEAD's hook config. The freeze check stays as the
  backstop. Plan time has no hasher in every mode (`hasher:pre-intent` runs for auto-confirm only),
  so the halt is at pre-writers.

## [8.10.25] - 2026-12-19

ccpmcwf 8.10.25 (yaadgaar #198): the scope fence refuses a path with a backtick or a control
character. Before, only `plan_path` had a character check.

### Fixed

- A plan `test_files`, obligation `files`, `allowed_additions.files` or `changed_symbols` occurrence
  path with a backtick or a newline went on to `awaiting_confirmation`. A formatter that lists file
  names over the whole tree (`gofmt -l`) can print such a name as the anchored line
  ``No hook with id `<id>` in stage``. That line makes the build skip a red default formatter (the
  ADR-1495 spoof channel). Only the LLM plan audit stood in the way.
- `fencePathProblem` now refuses a backtick and every C0 (newline, CR and tab included), DEL and C1
  character in the path as given, before `normPath` trims it. The reason is
  `has a backtick or a control character`. The check runs last, so a path refused before keeps its
  reason (ADR-0645).
- It is not a full `[A-Za-z0-9._/-]` rule: Next.js `[id]`, `@scope`, spaces and unicode letters still
  pass.
- The plan-time check routes it as the dot-segment refusal: one re-plan round labelled
  `backtick or control character in the plan scope`, then the `scope` safety halt. A secret-like
  path in the same plan keeps the secret-like label, and a dot-segment path keeps the dot label.
- The build-time fence (`scopeProblems`, `fenceChanged`) reads the same function, so a test or code
  round that creates such a name stops at the scope fence.
- The update-branch base-change check (`updRefusal`) reads it too. Review of #184: its R3 rule checks
  the raw moved names (`normPath` trims a leading or trailing newline) and lists each path with its
  fence reason, as `fenceChanged` does. The R1 to R4 lists show each path through `logPath`, so a
  default-branch name with a newline keeps the stop reason on one line.

### Tests

- New `v81026_scope_path_chars`: the refused names (the `NO_STAGE` spoof name, backtick, newline,
  CR, tab, NUL, ESC, DEL, U+0080 to U+009F), the names that still pass, an ADR-0645 sweep of 8.10.20
  against 8.10.25 (0 refuse to pass, 0 changed reasons), no tracked path of this repo changes its
  verdict, the plan-time round and halt in every scope shape, and the coder-round fence.
- `v81016_scope_gate`, `v4_s4`, `v8919_cred_path` and `v8924_secret_path` load the new constant.
- Three renderer tests keep checking their own layer with names the fence lets pass: the `logPath`
  writer-halt test expects the scope stop for a C0, DEL or C1 name, the hook-gate log test uses a
  U+2028 name, and the advisory test drops the backtick and U+0085 names. The run-result advisory
  test adds a backtick to its path, so `advText` still sees one.
- `v610_update_coder`: a moved name with a newline, a leading or trailing newline or a backtick stops
  at R3 with a one-line reason that names why; the R2 list shows a U+2028 name as `?`.

## [8.10.24] - 2026-12-19

ccpmcwf 8.10.24 (yaadgaar `#205`): `changed_defs.py` reads a definition header that follows
leading closers (`;`, `}`, `)`, `]`) or a closed comment on its line. Before, an edit in such a
definition was a fail-open. The change was built as 8.10.22; its code comments and tests carry
that number.

### Fixed

- A header after a leading `;` (`; public void Evil()`, where the `;` ends the statement above) or
  a leading `}` (`} void f() {`) was not read. An edit in that definition's body named only the
  enclosing class (C#, Java, PHP, Kotlin, Swift, Scala, Ruby, a JS class member, C++). At top level
  the line was unattributed (JS, TS, C, Go, Lua, Perl), so it passed in a planned file. A rename or
  a deletion of such a header named only the class. In each case the definition and its callers
  were never checked. Rust, and `}` forms at top level in JS, C and Go, were already unproven.
  The bug predates 8.10.9 and does not need a literal.
- Now every owner walk (`enclosing`) and every changed base line read the code after the leading
  closers (`lead_read`, `lead_split`). The closers are `;`, `}`, `)` and `]` (`); void f() {`,
  `]; function f() {`). Block comments that close on the line are stepped over, before or after a
  closer (`; /* c */ public void Evil()`, `/* c */ ; ...`, Lua `--[[ c ]]`). A Rust block comment
  nests (`; /* a /* b */ c */ fn f() {`). A line that starts inside a block comment and closes it
  (`*/ void f() {`) is read after the `*/`. The comment cases come from the security reviews of
  this change. A name found there is recorded too. The walk then goes on as before, so no name
  is dropped. Brace languages and Ruby, Perl and Lua only. Python and shell are not affected (a
  leading `;` is a syntax error there).
- When the first closer is `;`, or a comment follows a closer (`} /* c */ else {`), code after
  them that is no readable header is unproven (a tightening). For example, an ASI guard such as
  `;(function () {` or `;[a] = await f()` now stops an edit in the code it holds. This is the
  false-stop cost of the fix.
- A `}`, `)` or `]` line with no readable header (`} else {`, `} catch (e) {`, `});`, `) {`) keeps
  the 8.10.19 reading. Making it unproven would stop nearly every edit in brace code.
- A closer line inside a string or comment that a scanner proves (C#, PHP, the multi-line
  scans, Rust, the Perl/shell/Ruby/Lua line scanner) is text, not a header.
- An added header after a leading `;` keeps the 8.10.19 reading (its class is named).
- Sweep (ADR-0645) against 8.10.19 (d57491d): no name dropped and no stop removed. The PR body
  has the counts.

## [8.10.23] - 2026-12-19

ccpmcwf 8.10.23 (yaadgaar `#196`, options (a) and (d)): the fleet test database runs the MariaDB major
the repo declares, from a fixed list, and that major must match the database image of the repo's CI.

### Why

yadgarhq/store `#717` was green under the fleet test DB (`.fleet-test-db.json` major `11.4`, the
repo's own declaration; 11.4 was the only major the fleet had an image for) and red on store's CI,
which runs MariaDB 11.8.9: two `tests/idem_concurrent.rs` tests fail with error 1020
(`ER_CHECKREAD`), most likely `innodb_snapshot_isolation`, on by default from 11.6.

### Added

- (a) `DB_IMAGES` pins `mariadb:11.8` to `sha256:f16d7a34...`, an index digest of 11.8.9 that is
  already pulled on the build host (podman RepoDigests), so no new pull is needed. `skopeo inspect` of
  that digest on 2026-12-19: version label 11.8.9, created 2026-10-17. Docker Hub rebuilt the tag
  since: `mariadb:11.8.9` now resolves to `sha256:e1d5495f...`, so a re-check by tag gives another hash.
  The fixed list is now 11.4 and 11.8. A declared major not in
  the list stops the run (`stop_gate: "db"`, the known majors in the reason), as before: no fallback.
  10.11 is not pinned: no repo asks for it.
- (d) `test_db_decl.py` prints a new key `ci_db` (in its digest): the MariaDB and MySQL images of the
  repo's CI files at the same `origin/<default branch>` commit (`.github/workflows/*.yml` and
  `*.yaml`, `.gitlab-ci.yml`; at most 64 files of 256 KiB each; a symlink, a non-file, a larger or a
  non-UTF-8 file is listed as skipped; each list holds at most 64 rows, the skipped list ends with a
  `(<n> more)` row when it is cut). It is a line scan (no YAML parser) of `image:`, `name:`,
  `container:` values and GitLab list items whose image name is `mariadb` or `mysql`, united with every
  reference found anywhere on a line: a run of image-ref characters whose last `/` segment is `mariadb`
  or `mysql` followed by `:` or `@` (so flow mappings, flow-sequence matrices, anchors, folded scalars
  and `docker run` lines count too; a bare `mariadb:` key before a space or the line end does not). The
  major comes from the tag; `$`, `{`, `latest`, a bare `11` or a digest give a reference with no
  readable major. Comments are cut at a `#` after a space outside quotes (`'db #1'` is not a comment).
  An `image:`, `container:` or `name:` value with `$` (a variable, `${{ matrix.db }}:10.6`) is a
  reference with no readable major, even when it names no engine (`engine: "unknown"`). A file is
  listed in `unparsed` when any line names `mariadb` or `mysql` (any case, outside comments) and gives
  no reference (`DB: mariadb`, a matrix `{engine: mariadb, version: '10.6'}`; a bare `mariadb:` or
  `- mysql:` key line is exempt), when it runs `docker compose`, `docker-compose`, `podman-compose` or
  `-f`/`--file <x>.yml` (compose files are never read), when it builds an image (`docker build`,
  `docker buildx`, `podman build`, `buildah`, a `build:` key; the Dockerfile is never read), or when
  its references pass the 64-row cap. The line is split into runs once and
  every pattern is linear in the line length (a CPU-time test covers adversarial lines). It
  also lists reusable workflow calls (`uses: .../.github/workflows/...`) and GitLab `include:` lines,
  never followed. With no declaration it reads nothing (`ci_db: null`). A git error reading a CI file
  is an error (fail closed), like the declaration read.
- The engine checks `ci_db` where it reads the declaration: `infra:branch-scan` (plan) and
  `infra:verify-plan` (build), before db-up and before any role (chosen over the plan audit: these
  two steps already read repo facts at `origin/<default branch>` as script facts, and the build
  re-checks before the test writers). Rules:
  - Every CI image with a readable major must be the declared engine and major. Otherwise the run
    stops: a new safety halt (`stop_gate: "db"`, needs_human) that names the declared version, each
    CI file and image, and says to change `"major"` in `.fleet-test-db.json` or the CI image. A CI
    matrix that tests several majors always stops, even when one of them is the declared major: the
    fleet test DB runs one major. A `mysql` image stops too (another engine).
  - **Unknown is not a stop.** No CI file, no DB image, only tags with no readable major (`latest`,
    `lts`, a bare `11`, a digest only, `${{ }}` or `$VAR`), a reusable workflow or a GitLab include:
    one advisory line in the run log (`test database vs CI: unknown (...)`), and the run goes on. An
    unparsed reference is named as such (`unparsed reference in <file>`), not as "no image".
  - **MATCH is strict.** The run logs a match only when every database reference in every CI file has
    a readable major equal to the declaration, and no CI file was skipped (beyond 64 files, over
    256 KiB, not UTF-8, not a file) or unparsed, and no file calls a reusable workflow or includes
    another file. Anything else that is not a mismatch is unknown: an advisory that names the
    references with no readable major, the unparsed and skipped files and the calls.
  - A declaration relay with no usable `ci_db` halts (`failed`): the shipped program always prints it.

### Limits

- **The CI check is best-effort.** A parsed mismatch stops the run. A logged "match" means no
  mismatch was found in the shapes the check reads; it is not a guarantee that CI runs the declared
  major. Known limits: a custom image name (`ghcr.io/org/mariadb-ci:10.6` is not a `mariadb` image),
  an image name built by shell string concatenation (`"$REG/$NAME:$TAG"` beyond a `$` value of an
  `image:`/`container:`/`name:` key), and reusable workflows, which are not followed (yaadgaar
  `#208`). Compose files and Dockerfiles are not read either (`#212`); their invocation makes the
  result unknown.
- In most real CI files the result is "unknown (advisory)": a clean match needs a CI file with no
  env-var lines that name the engine (`MARIADB_ROOT_PASSWORD:`, `MYSQL_DATABASE:`), no DB client
  commands and no templated (`$`, `${{ }}`) `image:`/`container:`/`name:` values. Unknown and match
  both let the run go on; only the log line differs.

- store itself gives "unknown", not a stop: its `ci.yaml` only calls
  `yadgarhq/actions/.github/workflows/ci-pr.yaml@main`, where the MariaDB service is. So this release
  alone would not have stopped `#717`; it logs the advisory naming that call. store still has to
  declare `"major": "11.8"` in its own `.fleet-test-db.json`. Following a reusable workflow is
  yaadgaar `#208`.
- Not built (need Max, yaadgaar `#209`): `#196` option (b), a list of grant prefixes (ADR-1196
  amendment), option (c), and any grant change.

## [8.10.22] - 2026-12-19

ccpmcwf 8.10.22 (yaadgaar `#194`): three load-sensitive tests no longer fail on a busy host. No
shipped code changes, only the version and the tests.

### Fixed

- `v820_hardening` "a hidden root is never walked" no longer asserts a 2 s wall-clock budget. The
  60,000 files under the hidden root are over the 50,000 entry cap of the socket walk, so a plan
  with no refusal proves the root was not walked. The control (the same tree walked, refused) stays.
- `v820_hardening` "a big tree costs nothing" no longer asserts a 2 s wall-clock budget. The fixture
  now holds 52,000 files, over the walk's entry cap, so a plan that walks the tree refuses. The
  test also asserts that the only `--ro-bind` source under `/opt` is `/opt` itself (one bind, no
  per-dir or per-file bind).
- `v834_placebo` "a placebo run past the mutant bound": the bound is `max(10, 4 x baseline + 5)` s,
  so a loaded host stretched it past the old 12 s sleep. The fixture now sleeps 600 s, and the test
  passes `FLEET_MUTANTS_DEADLINE=120`, so a broken bound fails in about two minutes, not nine.

## [8.10.21] - 2026-12-19

ccpmcwf 8.10.21 (yaadgaar `#207`, `#211`; ADR-1761, ADR-1762): the plan's Open decisions and
Non-goals reach the user at the Build question. A non-empty Open decisions section, or a plan with
no Open decisions heading the workflow can read, forces that question under every confirm mode
that could build without asking. This tightens the flow; it loosens no gate.

### Added

- `plan_hash.py` takes an optional 4th argument `sections`. With it, the program also prints
  `open_decisions_count`, `open_decisions_unknown`, `open_decisions`, `non_goals` and `truncated`,
  all in its digest (PROGRAM_KEYS `plan_hash:sections`; typed in PROGRAM_OUT). Without it the
  output is unchanged.
  - Before any match, each line loses its invisible characters (Unicode category Cf) and is put
    in NFKC form (ADR-1762).
  - Heading rule: an ATX heading of any level, outside a code fence, whose title (a leading
    section number such as `6.` or `8.1` and `*`, `_`, backtick emphasis removed; case folded)
    starts with "open decisions" or "non-goals" / "non goals". A suffix ("for the user") or a
    trailing colon is allowed. The section ends at the next heading of the same or a higher
    level. Two matching headings are joined.
  - Tri-state result (ADR-1762): a count N, or unknown (`open_decisions_count: null`) with a
    reason in `open_decisions_unknown`. No matching heading is unknown, never 0:
    `unparsed_mention` when a line outside a code fence names "open decisions" (a setext,
    blockquote, HTML, link, list-item or bold heading, "Risks + open decisions"), else
    `missing_heading`.
  - Placeholder rule: a section is empty (count 0) when every non-blank line, with a leading list
    marker and emphasis removed, case-folds to "none" or "none.".
  - Count: the top-level list items (the least indented marker lines outside a fence), at least 1
    for a non-empty section.
  - Each text is capped at 4000 characters (`truncated: true`); the count reads the whole section.
- Every `awaiting_confirmation` result, and the `needs_human` of an auto-confirm stop, carries
  `open_decisions_count`, `open_decisions_unknown`, `open_decisions`, `non_goals` and
  `sections_truncated`.

### Changed

- `infra:stage-plan`, `infra:verify-plan-commit` and build mode's `infra:verify-plan` run
  `plan_hash.py ... sections`. In plan mode the sealed commit's result decides; a result that
  differs from the staged doc's stops the run (`failed`, a new stop-classes row, as is a relay
  with untyped section fields).
- Under confirm `default`, `auto` and unattended runs, an unknown count or a count above 0 returns
  `awaiting_confirmation` with `ask_reason: "open_decisions"` and a `confirm_reason` that names
  the count or the unknown reason; the auto gates do not run. Unattended never decides it.
  Confirm `ask` is unchanged. An unattended `plan_wrong` re-plan asks too. The agent count sealed
  in the plan ref leaves out the gate agents a forced ask skips.
- Review of PR #178: build mode with `confirm: "auto"` (the repeat after a ruling) reads the
  sections at `infra:verify-plan` and asks the same way before any gate. The user's "Build"
  (build mode with no `confirm`) builds the plan ref. That build runs no auto gate, as in confirm `ask`:
  Max's explicit confirmation stands in for them. Under attended `auto`, a relaxed re-plan or
  an unreadable parked prior no longer returns its auto-confirm stop before the open-decisions
  check: the run asks, and `confirm_reason` names both.
- The nested digest-retry check reads a `plan_hash` relay with the `plan_hash:sections` keys when
  its 4th argument is `sections` (`slotKeyId`); else every build's `infra:verify-plan` would be
  dispatched twice (the v5010 call count caught it).
- Roles (ADR-1762): `scope-and-plan` always writes the ATX heading `## Open decisions`, with "None."
  when there is no open decision; `plan-audit` gives a finding for a plan with no such heading.
- build-task skill: step 7 shows `open_decisions` and `non_goals` verbatim ("none" when null or
  empty) and an unknown count with its reason, on any result that carries the sections; step 6
  sends an `auto` result with `ask_reason: "open_decisions"` to step 7, not to the re-plan stop;
  step 8 does the same for a confirm `auto` build, then builds on "Build" with no `confirm`; step
  8's re-plan ask shows both sections. The skill reads the sections from the result, so it runs
  no new command.

### Tests

- `v81021_open_decisions`: the heading, tri-state, placeholder, count and cap rules on the real
  program, with 13 other heading forms (each counts right or is unknown, never a silent 0); the
  program's digest equals the engine's `plan_hash:sections` digest on non-ASCII text, a tab and
  CRLF line ends; a relayed count the digest does not cover stops the run; default, auto,
  unattended, ask, a missing heading, a confirm auto build, the attended relaxed and parked
  stops, and the unattended `plan_wrong` re-plan.

## [8.10.20] - 2026-12-19

ccpmcwf 8.10.20 (yaadgaar #193): each workflow file has its own `meta.phases`, so a build run's
parent row in `/workflows` lists only the parent's phases plus one `Build` phase.

### Fixed

- Since 8.10.10 (#192) a plan run fills its listed phases. In a build run, though, the parent
  `build-engine.js` still listed Verify, Tests, Freeze, Code, PR, Review, Write-back and CI. Those
  phases run only in the child `build-run.js`. The runtime drops a child's `phase()` calls and shows
  every child agent under `▸ ccpmcwf:build-run`, so the eight phases stayed "Not started yet".
- The parent now lists Preflight, Intake, Workspace, Plan, Auto-confirm, Build, Re-plan and
  Cleanup. It opens `phase("Build")` just before its `workflow(build-run)` call.
- The child's meta block (`META_RUN`) lists its own titles: Verify, Auto-confirm, Tests, Freeze,
  Code, PR, Review, Write-back and CI.
- Review nit of #169: the start log line ran the first 60 characters of `input.input` into `log()`
  unsanitized. It now goes through a new log-only helper, `logPart`: each whitespace run becomes
  one space, control characters and any character outside the run tag's charset (`[A-Za-z0-9._/#-]`)
  are cut, and the text is at most 60 characters. A plain-text input `fix the bug` logs as
  `plan fix the bug`. The run tag still uses `tagPart`, unchanged.

### Tests

- `v81010_phase_titles` checks each file against its own list (no fallback to the parent's), pins
  both lists, and checks that `phase("Build")` comes right before the child call.
- The harness checks each run's titles per file: the parent's `phase()` titles and agents against
  the parent's list, a child's against that child's list. `runOne` returns `parentPhases` and
  `childPhases`; each call carries `child` (the child workflow it ran in, or null).
- New `v81020_meta_phases`: a build run opens `Build` in the parent and the child's work is in the
  child's phases; the harness fails a child agent that uses a parent-only title; the start log
  line is sanitized.

## [8.10.19] - 2026-12-19

ccpmcwf 8.10.19 (ADR-1757): a Rust module declaration is no longer a false stop at the callers gate.

### Fixed

- `changed_defs.py` left a Rust `mod` line unproven, so the callers gate stopped (class `safety`)
  whatever the plan named. Any change that added a module stopped: the store `#717` build (8.10.8)
  added `pub mod idem;` at the crate root. Cause: the definition patterns read `module`, not `mod`,
  so in `brace_top` the line had an item keyword that no pattern reads (`RS_OWNER_WORD`) and
  failed closed. Rust already had a literal lexer (`rs_lex`, 8.9.26), so no new scanner was needed.
- In `.rs` files only (`RS_NOW`), `mod x;` and `pub(crate) mod x {` are now named items, the way
  `struct X;` and `type X = ..;` are, and only when the whole line is the header (`mod x;`,
  `mod x {`, `mod x`, then at most a `//` comment). A new top-level one is an addition
  (`rs_item_end`, unchanged). A changed or deleted header line names the module. Per Max's ruling
  of 2026-12-19, only header lines name the module: a line in a `mod` body keeps the 8.10.16
  reading (`rs_owner` gives no line to a module). A `mod` line inside a string or a comment, or
  after a lexer error, still fails closed, as `struct X;` there does. `use` and `//!` lines are unattributed at module level, as before.
- No 8.10.10 name is dropped: the indent walk still steps over a `mod` header, so the lexer owner
  of an inner item (a `}` at its fn's indent, a body under a where-split impl header) is still
  named, not the module. A changed `mod` line inside a block (a macro body, another mod) also
  keeps its 8.10.10 reading (its owner, or the stop).
- Reviews of #177 (fail-open fixes): a line that opens more after the header (`mod x { fn f() {`,
  `mod m { const D: u8 = {`, `mod a { mod b {`) is no `mod` line, and no body line is given to a
  module (an array element, a const or static continuation): each keeps the 8.10.16 reading
  (unproven).
- An item moved into or out of a `mod` body (a moved `}`) still stops, as in 8.10.16; the single-line
  sweep cannot make that edit, so `tests/v81019_rust_mod.test.mjs` holds the cases.
- Known limit: `macro_rules!` stays unread, so a new top-level macro still stops. Reading it
  dropped a name in the sweep (a changed line of a macro body moved from its fn-shaped line to the
  macro).
- Oracle: the line-start state of `rs_lex` matches the proc-macro2 1.0.107 tokenizer
  (span-locations) on every line of the local cargo registry, the store crate and a synthetic
  edge-case file (zero lines misread as code). The differential sweep against 8.10.10 is in the
  PR body.

## [8.10.18] - 2026-12-19

ccpmcwf 8.10.18 (yaadgaar `#166`, `#172`; ADR-1755): `changed_defs.py`'s owner walk steps over
string-literal lines that a scanner proves (C#, PHP, Python strings), and a shadowed builtin is
named at a base line.

### Fixed

- `#166`: in C# and PHP the plain indent walk stopped at a column-0 line of a verbatim, raw or
  heredoc string, so a later line in that body was unproven (a new method stopped). A second walk
  (`owner_walk`) steps over each line that starts inside a C# verbatim or raw string or a PHP
  `'...'`, `"..."`, `` `...` ``, heredoc or nowdoc string (`str_mid`). When the plain walk finds no
  owner, the stepping walk's owner is the answer; when both find one and they differ, both are
  named. A line on which the literal closes is stepped over only when the text after the closer is
  on a strict allowlist (`CLOSER_TAIL`): operators `+ . , )` each with at most a plain name, a call
  with no arguments or a `"..."` string, then at most one `;`, then at most a `//` comment or a
  `/* */` that closes on the line (PHP: also a `'...'` string, or a `#` comment that is no `#[`
  attribute). Any `]`, `=>`, `{`, `}`, `#[`, backslash, PHP `?>` or two names in a row fails closed (review of PR #175 and its security reviews:
  `""" + Q(); public void Evil()`, `"""; /* c */ public void Evil()`, `")] int Evil() =>`,
  `EOT; #[Attr] public function evil()` would have hidden a definition header). Comment
  lines, PHP HTML text and lines after an undecidable state are not stepped over.
  JS templates are left out: the JS scan has no tokenizer oracle, and nested templates stay
  undecidable (ADR-1442).
- `#172.2`: a Python string-interior line at a smaller indent lowered the walk's target indent, so
  an outer definition was named and the real owner was not (a fail-open). The owner the stepping
  walk finds is named too; the 8.10.9 name stays. Where 8.10.9 found no owner after every fallback
  (a column-0 line of an earlier string ended the walk) and called the line module-level
  (`unattributed`), the stepping walk's owner from the same start is named instead (`py_lit`).
- `#172` review nit: a new column-0 `def` that shadows a used builtin recorded its name at the NEW
  line. The callers gate maps base lines (`git grep -w` hits at the worktree HEAD), so no plan
  could map it. It is now recorded at the first base line that names the builtin.
- Not changed: `#172.3` (the star-import stop) stays, as ADR-1755 rules; `#172.4` (a rebinding by
  `global` or a second assignment is not recorded) was not ruled and stays as is; `#172.6` (the
  dead tail after a removed header) is not built (low).

### Sweep (ADR-0645, 8.10.9 against 8.10.18)

Edits per file and round: `sp` a space appended (a no-op, so every stop is false), `del` a line
deleted, `dup` a line duplicated, `blank` a blank line inserted, `bdel` a blank line deleted;
`newmem` a new method before the last `}`, `newfn` a new column-0 function or class; `bdef` a
column-0 def of a builtin the module uses. Corpora: C# 352 files (the 8.10.9 corpus), PHP 300 real
and 200 synthetic files (heredoc, nowdoc and string text at column 0 in methods), Python 300
stdlib and 200 synthetic files (string text and bracket lines at smaller indents).

- Dropped names: none, in any language or mode (the `bdef` re-anchor below aside).
- Stops (edits that stop, before to after; no new stop anywhere):
  - C#: `sp` 446 to 204 of 2,112, `newmem` 205 to 81 of 352, `newfn` 7 to 7, `del` 930 to 824,
    `dup` 991 to 848.
  - PHP real: `sp` 84 to 63 of 1,800, `newmem` 5 to 0 of 291, `newfn` 4 to 4, `del` 290 to 270,
    `dup` 232 to 212. PHP synthetic: `sp` 598 to 390 of 1,200, `newmem` 154 to 86 of 200,
    `newfn` 0 to 0, `del` 825 to 732, `dup` 903 to 798.
  - Python: no stop changed. Stdlib: no output changed in any mode but `bdef`. Synthetic: 294
    edits lose an `unattributed` line (now named), 829 edits name the real owner beside the outer
    one.
- Every removed stop, `unattributed` line and unproven line comes from the branches that use the
  stepping walk's owner where the plain walk found none: the program with those branches cut gives
  the 8.10.9 stops and lists exactly, and only adds names. Those branches fire only when the two
  walks differ, so only after a stepped-over string line. The remaining C# `newmem` stops are
  column-0 block-comment text, which is no string and is not stepped over.
- The closer allowlist (review of PR #175) changes nothing on the C# and real PHP sweeps. On the
  PHP synthetic corpus it keeps 62 more edits stopped (closers such as `EOT . $s;`, not on the
  allowlist), and no other output changes; refusing a backslash or a PHP `?>` in the tail loses
  no step on any corpus. The review repros stop again, as 8.10.9.
- `bdef` (801 edits): 164 names move from the new line to a base line that names the builtin (all
  are `git grep -w` hits); nothing else changed.
- C, Java, JS (`sp`): no output changed.
- Earlier candidates, run on the same edits: the stepping walk's owner always replacing the plain
  one dropped names in 475 edits (C# 10, PHP synthetic 114, Python synthetic 351); a Python
  `py_owner` that returned the stepping walk's owner when the plain walk found none dropped names
  in 30 Python synthetic edits (a later bracket fallback found another owner). So the corpus
  exercises both rules.
- Oracles (string lines the walk steps over, against the language's own tokenizer):
  - Roslyn (652 C# files): 9,039 lines, none read as code. 630 of them start with the `{` of a
    hole in an interpolated verbatim string: Roslyn reads that token as code, inside the
    interpolated string expression (the lexer fails closed when a hole does not close on its
    line, so the line is a continuation of the string's statement).
  - PHP `token_get_all`: 5,315 lines in 7,021 real files and 4,098 lines in the 200 synthetic
    files, none read as code.
  - Python `tokenize` (5,815 files): no line outside a string token. A test-time version runs on
    the repo's Python files (`tests/v81018_changed_defs.test.mjs`).

## [8.10.17] - 2026-12-19

ccpmcwf 8.10.17 (yaadgaar `#191`): residuals after 8.10.6. Items 3, 6, 7 and 8 are fixed; item 2
(a pytest pin for a runner config in a subdir only) needs a ruling and is not changed; items 1, 4
and 5 are out of scope.

### Fixed

- `#191` item 8: `changed_defs.py` read a Kotlin `enum class E` as the name `class` and
  `fun interface E` as `interface` (`KEYWORD_DEF` took `enum` or `fun` as the kind). Both names
  are over every callers read budget, so an edit there was a false stop. In `.kt` and `.kts` files
  those lines now name `E` (`KT_DEF`). A class-like head with a Kotlin modifier `KEYWORD_DEF` does
  not list (`data`, `sealed`, `inner`, `value`, `annotation`, `companion`, `expect`, `actual`,
  `external`, an annotation before them, `sealed interface`, `data object`) had no name; it is a
  member kind now (named in addition, the owner walk unchanged, as 8.10.8's kinds). Differential
  sweep (ADR-0645) over 330 commits of a private Kotlin Android app (3207 `.kt` files): 259
  commits give the same output; the others only add names (145), and the only names removed are
  the 6 `class@` records, each replaced by its type's name at the same line; `unproven` and
  `unattributed` are the same in every commit (4 root commits fail in both versions alike).
- `#191` item 3: `runner_cfg.py`'s "declared by the plan has HEAD's value" check compared every
  key after `rc_value` (a string shlex-split), while the freeze compares every key outside
  `VALUE_KEYS` raw. A format-only change of `markers` (`markers = slow` to a multi-line value,
  TOML `"a b"` to `["a", "b"]`) is a change the freeze requires declared, and the plan stage
  refused that declaration: the plan could not be built. Both now use one rule in the shared
  block, `rc_same` (the four value keys after `rc_value`, every other key raw). The freeze is
  unchanged. The plan check refuses a subset of what it refused before: raw equality implies
  equality after `rc_value`.
- `#191` item 7: the gate uv cache warm ran the test_cmd as written, so a `pyproject.toml` the
  coder changed and did not re-lock made uv rewrite `uv.lock`, and the run stopped at
  `fingerprint` ("the uv cache warm changed the worktree"). The warm step now runs
  `uv lock --check` first, with the same env, and the warm with `uv run --locked` unless it exits 1 (`--locked` alone keeps the lock as it is). Probe, uv 0.13.13: the check exits 0 on a current lock (also offline on a cold cache), 1 on a
  stale or missing lock, 2 on any other error; `uv run --locked` on a stale lock exits 1 (as a red
  test run does, so its exit code cannot tell them apart) and writes nothing. The step relays the
  check's exit code as the integer `lock_check_exit` (`UV_WARM_SCHEMA`, a v403 row); 1 stops with
  gate `gates`, safety class (a new stop-classes row), after the fingerprint check. Any other
  value, or no result, is no verdict, as before. A test_cmd with `--frozen` or `--no-sync` cannot
  rewrite the lock: no check, the warm as planned. The full-run code judge still runs the
  test_cmd as written (not in this change).
- `#191` item 7: uv exits 1 on a missing `uv.lock` too, so a repo whose `uv.lock` is untracked or
  ignored (absent from the fleet worktree) now stops at `gates` on the warm, where 8.10.16 let `uv run`
  write a new lock. The warm's `--locked` goes in as its own
  token after `run` (review of #174: a test_cmd with `uv  run` gave `--lockedn`).
- `#191` item 6: the shipFix resume (a run-state resume whose review or CI sends the coder back;
  the only run-state resume that re-enters the gates) met a cold gate uv cache, so the gates gave
  `not_run`. It now warms before the coder, with the same step and rules. Its own hasher runs
  just before the warm (`hasher:uv-warm-pre`), and the hasher after the warm must see that state,
  else the run stops at `fingerprint`; the resume's frozen state is not replaced.

### Not changed

- `#191` item 2 needs a ruling (probe below). No single `PYTEST_ADDOPTS` pin is pytest's own
  choice for both a full-suite run and a targeted run when the only runner config is in a subdir
  (pytest 8.4.2 and 9.2.0, a worktree with `tests/pytest.ini`, a root `conftest.py`, and a
  `setup.py`, `conftest.py` and `pytest.ini` above the worktree). Unpinned, a full-suite run takes
  the rootdir above the worktree and loads the `conftest.py` there; a targeted run uses
  `tests/pytest.ini`, rootdir `tests`, and does not load the root `conftest.py`.
  `--rootdir=. --confcutdir=.` makes a targeted run load the root `conftest.py` (a result change,
  possibly a loosening), and a full-suite run still takes the `pytest.ini` above the worktree as
  its configfile (the config search ignores `--rootdir`). `-c tests/pytest.ini` makes a full-suite
  run use a config pytest does not use there (`--strict-markers`, `testpaths`); `-c /dev/null`
  drops it from a targeted run. The hasher's per-run "runner config outside the worktree" check
  stays the cover, as in 8.10.6.
- `#191` item 1 (the resume-left relay size) is the 9.0.0 car's; item 4 (a stop on a deleted
  augmentation file) needs a `hash_diff` kind change and an audit of its callers, so it is not
  cheap; item 5 (the augEquivalent over-stop) is a judgment stop that fails closed.

## [8.10.16] - 2026-12-19

ccpmcwf 8.10.16 (yaadgaar `#156`, `#155` item 3): the scope fence refuses a path with a `.` or `..`
segment.

### Fixed

- `#156` N1: a plan scope path with a `.` or `..` segment (`secret.json/.`, `secret.json/./`,
  `secret.json/..`, `credentials.json/.`) passed the scope fence. `normPath` strips only a trailing `/`
  and a leading `./`, so the secret check read the name `.`. `fencePathProblem` now refuses a path
  with a `.` or `..` segment (`/` and backslash both split) as `has a . or .. segment`. The check runs
  after every other check, so a path refused before keeps its reason. The plan-time scope check
  treats it as a secret-like path: one re-plan round, then the `scope` safety halt. The build-time
  auto gate and `fenceChanged` use the same function (git reports no dot segment, so `fenceChanged`
  is unchanged in practice). No new halt site and no new stop class. A `changed_symbols` occurrence
  at `../x.py:3`, refused before by the caller-map check, now stops earlier at the plan-time scope
  check (gate `scope`).
- The plan-time re-plan label is `dot segment in the plan scope` when only dot-segment paths are found
  (`secret-like path in the plan scope` when any secret-like path is among them). The planner role
  says a leading `./` is allowed.
- `#156` N2: the 8.9.19 sweep assertion looks for `secret` in the name after the last `/`, not
  anywhere in the path.
- `#156` N4: the planner role names the backslash, trailing space, trailing `/` and dot-segment
  refusals.
- `#155` item 3: the engine's `strsOf(base_red)` / `strsOf(check_notes)` guard on the format_files
  result is live. With it removed, `check_notes: "x"` or `[1]` let the run go on to a PR, and
  `base_red: [1]` stopped later at the contract check. A test pins the guard.

### Sweep (ADR-0645, 8.10.9 against 8.10.16; 8.10.10 to 8.10.15 did not change the fence)

- Generated corpus of 131,062 paths: directories, stems and extensions crossed with tails `/`, `//`,
  `/.`, `/./`, `/.//`, `/..`, `/../`, `/. `, ` /.`, backslash forms, `%2e`, `%2E%2e`, fullwidth
  `\uff0e`, `.x`, `..x`, `...`, mixed case, and a leading space. 64,506 paths go from pass to refuse,
  every one with a `.` or `..` segment; 0 go from refuse to pass; 0 refused paths change their reason.
  Encoded and fullwidth dots, `...`, `.x` and `..x` are names, not dot segments: no change.
- False stops: `git ls-files` of 12 local repos (39,182 tracked paths) and every scope path of the 9
  local fleet plan refs (140 distinct paths): 0 changed verdicts.

### Not built

- `#155` item 2 (W1): under a whole-tree default, `bad == files` blames the writers on a red base when
  one writer file is outside the hook's `files:` pattern. Changing it to `bad` (non-empty) turns that
  stop into a `base_red` warning: a gate loosening under ADR-0645. Held for Max's ruling.
- `#155` item 1: needs Max's ruling (as filed).
- `#155` item 4: the cited `[A-Za-z0-9._/-]` check is `planPathProblem`, which checks `plan_path` only.
  Writer test paths (plan `test_files`) have no character check, so a planner-named test file with a
  backtick in its name could print an anchored NO_STAGE line through a name-listing formatter. Not
  built here: a new character rule on `test_files` needs its own sweep.

## [8.10.15] - 2026-12-19

ccpmcwf 8.10.15: a hook arg that names `.git` no longer stops format steps in a fleet worktree.

### Fixed

- `format_files.py` adds every path-like token of a hook entry or arg to the hook surface. The
  tokenizer stops at `#`, so `--against .git#tag=v1.0.0` (yadgarhq/proto's `buf breaking` hooks)
  adds `.git`. In a main checkout `.git` is a directory, the directory check finds nothing under it
  and the run passes. In a linked worktree (every fleet worktree) `.git` is a regular gitfile
  (`gitdir: ...`), not tracked, so `differs()` returned "exists" and every format step refused it:
  run wf_d69e230e-da8 (proto `#741` plan, 8.10.8) stopped at `infra:format-plan` with stop_gate
  hooks, class safety. The plan text did not cause it: plan mode selects only the plan doc.
- `.git` itself is the worktree's own git link, which git never tracks. A regular file at `.git`
  that starts with `gitdir: ` now never differs from HEAD. It stays in the hook surface, so it is
  never formatted. A `.git` symlink, any path under `.git` (a hook entry that names
  `.git/hooks/helper.sh`), a changed `.pre-commit-config.yaml` and a selected path through a
  symlink still stop as before (ADR-0645). No new halt, reroute, typed read or program key.

## [8.10.10] - 2026-12-19

ccpmcwf 8.10.10 (yaadgaar `#192`): the `/workflows` phase list fills in again; the run's identity
moves to a narrator line.

### Fixed

- The harness matches each `phase()` title, and each agent's `opts.phase`, to `meta.phases`
  literally. A title that is not listed becomes its own group. Since 8.9.25 (`#143`) every title
  carried the run tag (`store #717 plan: Plan`), so no listed phase got work: `/workflows` showed
  all 14 listed phases as "Not started yet" and the real work as extra groups below them (Max's
  report, store `#717` plan, 8.10.8).
- Every `phase()` call is now a string literal of `meta.phases` (the `Ph` wrapper is gone), and
  `agentT` passes `opts.phase` unchanged. `Cleanup` (run-lock release, build-dir removal, test
  database drop: agents only, in `build-engine.js`) is the 15th listed phase, so no phase title is
  unlisted. The child `build-run.js` has no `meta.phases`: its titles are the parent's, and the
  runtime drops a child's `phase()` calls (`docs/engine-split.md` R2), so build mode still shows
  the child's work under `ccpmcwf:build-run`; that limit is unchanged.
- The run tag `<repo> #<task> <mode>` (same sanitizer: `[A-Za-z0-9._/#-]`, at most 40 characters)
  is now a `log()` line, the narrator line above the progress tree: at run start (`<repo> <mode>`
  in plan and probe mode, as the task is known only after intake), again when intake resolves the
  task (`store #717 plan`), and once at the start of the child `build-run`. Build mode logs it once
  the plan ref names the task. For a yaadgaar task the tag matches the `Run <id>:` launch line;
  for a slug, Jira key or issue ref it shows the last 12 safe characters of the task id.
- No API sets a title per run and `meta` must be a pure literal, so the task-list row label stays
  `build-engine`. The run identity shows in the `/build-task` launch line
  `Run <id>: <repo> #<task> <mode>` and in the `/workflows` narrator line.
- SKILL.md says where the tag now shows. A plan run fills in its phase list. A build run's display
  in `/workflows` is not yet checked on a real run.

### Tests

- `v81010_phase_titles` (new): each built workflow file's `phase()` titles are one string literal
  of its `meta.phases` (the child uses the parent's list), and each `phase:` / `phaseName:` option
  is a listed literal or a plain name, never a template or a concatenation.
- The harness fails a run when a recorded phase title or an agent's `opts.phase` is not in the
  parent's `meta.phases`, so every scenario test checks it.
- `v8925_run_labels`: the tag is checked in the logs (start, after intake, the child once; a run
  that stops at intake logs only `r plan`), not in the phase titles.
- `v5010_prompt_snapshot`: all four pins move (`opts.phase` loses the tag; prompts and labels are
  unchanged). Proved by revert: on 8.10.9 with only the tag stripped from `opts.phase`, every pin is
  the new one.
- Dist sizes: `build-engine.js` 333,520 B (+143 B: the `Cleanup` row and the log calls),
  `build-run.js` 395,955 B (-20 B).

## [8.10.9] - 2026-12-19

ccpmcwf 8.10.9 (yaadgaar `#166`, `#172`): `changed_defs.py` scans C# and PHP literals, reads a
`.js` file that holds JSX with the JSX scan, and closes two Python residuals.

### Fixed

- `#166.1`: C# and PHP had no multi-line literal scan (`ML_NONE`), so every definition line on the
  brace paths failed closed, a heredoc, verbatim or raw string line could not be counted, and any
  C# or PHP file with `@"`, `"""` or `<<<` failed the module-level proof. Their per-line counters
  now follow every literal and give the lexer state at each line start (the C/C++ and JSX scan
  precedent, Max 2026-12-03): C# `@"..."` (`""`), `$@"..."` / `@$"..."` holes (`{{` `}}` text),
  raw `"""..."""` with `$`-count hole braces; PHP heredoc and nowdoc (the PHP 7.3 closer rule, the
  rest of the closing line read as code), multi-line strings, `#` comments, `?>` HTML mode,
  `{$...}` holes. Undecidable shapes fail closed from that line on: a hole that spans lines, a
  heredoc opener with text after its label, a raw opener with text after it or a closer with
  text before it, a C# preprocessor line inside a literal or comment, `__halt_compiler`.
  - The owner search from a statement start also records the owner the walk over literal lines
    finds (only adds names). A changed close-only line that closes a block the hunk did not open
    keeps the 8.10.8 reading (a changed line of its owner): without it the sweep dropped the owner
    of a moved `}`.
  - Known limit (as JS templates): the plain indent walk still stops at a column-0 line of a
    literal (verbatim or heredoc text, a `EOT;` closer), so a line after it in the same body is
    unproven when no proof holds (the owner found over literal lines is named too).
  - Oracles: PHP's tokenizer (`token_get_all`) on 7,021 real files: 0 lines read as code that
    are not (the only disagreements are the `<?php` first lines, read as HTML: stricter); bracket
    counts: 0 new mismatches, 788 more lines counted. Roslyn (C# 12) on 352 files (300 synthetic
    with every literal form, 52 real): 0 lines read as code that are not, 0 count mismatches.
- `#166.3`: a `.js` file (not `.mjs` or `.cjs`) whose plain JS scan is undecidable on either side is
  read with the `.jsx` scan when that scan gives the same state on every line the plain scan
  decided, on both sides. JSX text with an apostrophe no longer fails a React `.js` file closed.
- `#172.1`: a new column-0 `def` or `class` that shadows a builtin the module names (`def open`)
  recorded nothing. It now records the name at the new line, or (over the callers gate's read
  budget for one symbol, 200 `git grep -w` hits, as the 8.10.8 member names) makes the line
  module-level: the callers that change are in that file.
- `#172.5`: an added or removed blank line inside a Python string names the string's owner.

### Sweep (ADR-0645, 8.10.8 against 8.10.9)

Edits per file and round: `sp` a space appended (the realistic no-op), `del` a line deleted, `dup`
a line duplicated; plus additions. Per edit: a stop (an `unproven` line, which always stops), `una+`
(a new `unattributed` line: a stop only when the plan does not name the file), `names+` (a new name
the plan must map), a dropped name.

- Go, Kotlin, Swift, Java, C, C++, TS, TSX (corpora of 80 to 200 files), shell/Perl/Lua (300
  files) and plain JS (300 files, this repo's `.js`/`.mjs` among them): no output changed.
- Python (300 stdlib files, 5 rounds): `sp`/`del`/`dup` and a new column-0 def: no output
  changed. A blank line inserted anywhere (1,500 edits): 112 `names+`, 49 `una+`, no stop. A
  column-0 def of a builtin the file names (1,335 edits): 307 `names+`, 908 `una+` (most common
  builtins are over the 200-hit budget, so the usual result is `unattributed`), no stop.
- PHP (300 real files, 6 rounds, 5,400 edits): no name and no `unattributed` line dropped. Stops
  on `sp`: 221 of 1,800 (12.3%) to 63 (3.5%), none new. `del`/`dup`: 167 new stops, every one
  deletes or repeats a comment or literal delimiter (`/**`, `*/`), which changes how later lines
  read. Over all three modes: 57 `names+`, 2 `una+`. A new column-0 function appended: 8.10.8
  stopped on 300 of 300, 8.10.9 on 4; a new method before a class's closing `}`: 291 of 291 to 5
  (the 261 names dropped in these additions were named by 8.10.8 runs that stopped anyway).
- C# (300 synthetic files with every literal form, 52 real; 6 rounds, 6,336 edits): `sp` stops
  1,185 of 2,112 to 478, none new; `del`/`dup` 117 new stops, every one at a literal or comment
  delimiter. `names+` 1,593, `una+` 436. Additions: a new class 352 of 352 to 7, a new method
  352 of 352 to 205 (the synthetic corpus puts verbatim text at column 0, where the indent walk
  stops). Dropped names: 1,011 edits, 163 of them where 8.10.8 did not stop either; every one is
  an edit of a line the 8.10.8 counter could not count (a literal line), where 8.10.8 named every
  definition after it and 8.10.9 names the owner.
- JS with JSX (284 real `.js` files): 4,260 edits, 61 changed, all on files 8.10.8 stopped on; 35
  of them no longer stop; 28 drop a name 8.10.8 named in a run that stopped.
- The previous candidate of this program (a close-only line always skipped) dropped the owner in
  60 PHP edits and an `unattributed` line in 11, and on a new PHP function gave 297 `unattributed`
  lines where the final program gives 2.
- Not built (need Max's ruling, ADR-1442 / ADR-0645): JS nested templates and regexes in `${...}`
  (`#166.2`), the per-hunk end-state check (`#166.4`), Python string-interior owner and rebinding
  rules (`#172.2`, `#172.4`), and the star-import narrowing (`#172.3`): every case it changes goes
  from unproven to nothing.

## [8.10.8] - 2026-12-18

ccpmcwf 8.10.8 (yaadgaar `#184`, `#188`): `changed_defs.py` names more member kinds, and a lone `{`
after a line that ends a statement is no Allman body of that line.

### Fixed

- `#184`: the callers gate greps -w each recorded name, so a class record covers no `obj.member`
  caller. These member kinds were recorded as their class only; now the member's name is recorded
  too: C# generic methods with a block or Allman body (`public T Get<T>(int x) where T : new()`,
  `T Get<T>(int x) {`), tuple return types (`public (int a, int b) M() {`), attributes on the
  member's line (`[Obsolete] public void M() {`), expression-bodied members with no access modifier
  (`int M() => 1;`, `int P => x;`, `static int M() => 1;`) or with `=>` at the end of the line,
  type declarations with modifiers such as `partial` or `sealed`
  (`public partial class Foo : Bar`); JS/TS class-property functions (`handle = () => {`, `private load = async (x) => {`);
  Swift computed properties (`var x: Int {`); Kotlin properties with a getter or setter.
  - The member is recorded IN ADDITION to the owner the 8.10.7 walk finds (the class stays), and
    the new kinds are read only by a new `member_of()` on base lines (the indent walk and the
    changed base lines). `defname`, and so every proof (new-member skip, column-0 proofs, depth
    checks), is unchanged. So no name 8.10.7 recorded is dropped (ADR-0645).
  - A shape that can also be a statement in a body is a member only in a class-like body (the
    nearest code line above at a smaller indent, through an Allman `{`, is a class header):
    `x = () => {` in a method and a C# local function `int Add(int a) => a + 1;` are no members.
  - A Swift computed property of an opaque type (`var body: some View {`) is not named: no code
    spells it, and `body` is over the callers gate's read budget in a real SwiftUI app (596
    `git grep -w` hits in one), so every view edit would stop. The view stays named.
  - A conversion operator to a keyword type (`operator int(`, C++ `operator bool()`): C_FUNC read
    the name `int`. A keyword type is no name, so the line is now unproven (ADR-1575: the callers of
    a conversion spell no name the gate can grep; 8.10.7's `int` record was over every read budget,
    so this stops as before, with a true reason). Any C-family record whose name is a keyword type
    goes the same way.
  - Out of scope, the owner only (documented in the README): indexers, the other operators, fields
    and properties with an initializer and no accessor, Python class attributes.
  - 8.10.8 does not record a member-kind name whose `git grep -w` hits in the tree (the excluded
    paths left out) are over the callers gate's read budget for one symbol (200:
    `CALLER_READ_BUDGET` x `CALLER_PAGE`; a test holds the two equal). The plan check would ask for
    a map of every hit, which no planner can meet: in two real Kotlin/Swift apps 12 of 59 new member
    names were over it (`shift` 1778 hits, `properties` 1137, `eventName` 815, mostly
    `override val ... get() =` properties). Such a member falls back to its owner, the 8.10.7
    reading, so nothing 8.10.7 refused is accepted (review of PR #167, R5). Methods keep their
    reading whatever their hit count.
- `#188`: in the brace languages `enclosing()` stepped over a line holding only `{` and took the line
  above as the block header, so `const a = 1;` / `{` / `x();` / `}` named `a`. Now the step is
  refused when the nearest non-blank line above ends a statement: a `;` at its end (a `//` comment
  cut when no quote precedes it) or a close-only line that holds a `;` or is a `}` alone (review
  of PR #167: a `)` alone, the close of a multi-line signature, still leads to its header). A K&R C parameter list
  (`int f(a)` / `int a;` / `{`) still leads to its header. The change is then module-level with the proof
  (`brace_top`), else unproven. The column-0 closer of such a block (8.10.7 gave it to the line above
  the `{`; now no definition owns it) is a changed line of its own (module-level with the proof,
  else unproven): with no owner, 8.10.7 recorded nothing for a closer. Any other closer with no
  owner (a module-level `if`, a top-level call's callback `});`) keeps that reading: a sweep showed
  ~6% of edits on this repo's test files hit such closers.
  - Deviation from the task text (an allowlist: step only after a definition or control header): a
    denylist keeps the step after header continuation lines no pattern reads (`where T : new()`,
    `: base(x)`, `) const`, a multi-line parameter list); the allowlist would turn those Allman
    methods into module-level lines.
  - Known limit: with no `;` (JS with no semicolons, `const a = 1` / `{`) the line above is still
    read as the owner, as in 8.10.7 (pinned by a test).

## [8.10.7] - 2026-12-18

ccpmcwf 8.10.7 (yaadgaar `#190`, `#189`): the cold gate uv cache on a frozen resume of a packaged
project, the coverage gate's prefill on a `uv run` test_cmd, and the documented ruling on the CI
write-back of a re-plan stop.

### Added

- `#190` residual 1 (option b): a frozen resume runs no test judge, so the gate uv cache (fresh per
  run nonce) was cold at the gates. The 8.10.3 prefill fills the locked wheels only; a project with
  a `[build-system]` (e.g. hatchling) is installed editable by the sandboxed `uv run`, which needs
  the build backend wheel, and the sandbox has no network: not_run "baseline red ... (exit 2, 2):
  the environment". Now a frozen resume with a `uv ...` test_cmd warms the gate cache before the
  coder (so before the first gates step), as the test judge does on a full run: after a reset of
  its own build dir, one judge-type step (`infra:uv-warm`) runs the test_cmd once in the worktree,
  with network, with the test judge's env (the gate `UV_CACHE_DIR`, its own
  `UV_PROJECT_ENVIRONMENT`), the frozen test files for `<paths>`. Its exit code is no verdict, a
  failed or missing result stops nothing (the gates keep their own not_run), and no gate reads it
  (ADR-0645: a warm cache only lets the gates run; no gate verdict logic changed). A hasher after it
  must see the state before it, else the run stops at `fingerprint`. Options (a) (fetch
  `build-system.requires` on the host: unpinned and unhashed) and (c) were rejected.
- `#190` residual 2: `cover_diff.py` runs the shared `UV_PREFILL` block for a `uv run` test_cmd too
  (before: only on the uv tier with a bare pytest or `python -m pytest`), as `mutants.py` does since
  8.10.3. A sync that does not start is noted in the reason and the runs go on; a refused or failed
  sync is not_run and deletes the gate cache and venv. A judged `uv.lock` or `pyproject.toml` that
  differs from the plan base gives not_run with that reason when a sandboxed run fails. A red tree
  run keeps a reason that starts with "tree red with a uv.lock ..." (as `mutants.py`), so the run
  still stops at `gates`: a red tree never becomes a non-stopping not_run (security review). The
  block is unchanged, so `UV_PREFILL_SHA256` in `mutants.py` holds.

### Documented

- `#190` residual 1b (known limitation, no code change): the host prefill drops every `UV_*`
  variable on purpose, credentials included. With a private or authenticated index its sync fails,
  deletes the gate cache and the gate gives not_run, never a pass (README, Known limits).
- `#189` (ADR-1627 ruling, no code change): a `Stop` inside an in-run re-plan after update-branch
  does not run `ciWriteBack`. Every plan_wrong site is `return planWrong(...)`, and a `try` does not
  catch a returned promise's rejection, so 8.9.40 never wrote back either. Rare, the outcome is still
  reported, no safety cost. `docs/build-engine-notes.md` records it; `docs/engine-split.md` section
  5.2 (D7) corrects its wrong assumption. `tests/v8100_split_delta` keeps pinning the behaviour.

## [8.10.6] - 2026-12-18

ccpmcwf 8.10.6 (yaadgaar `#185`, `#182`): the augmentation round's loose ends from the reviews of
PR #156 and PR #157, the pytest rootdir and config pin for the gates, and the review nit of PR #164.

### Added

- `#182` (option a): the hasher prints `rc_none`. It is true when pytest uses no runner config
  for the repo root, any frozen test's dir or their common ancestor (none in the worktree and
  none outside it), and finds no `setup.py` or `pyproject.toml` below the repo root on the way
  up. From each freeze on (and from a resume's frozen maps), a pytest `test_cmd` with `rc_none`
  gets `-c /dev/null --rootdir=. --confcutdir=.` in `PYTEST_ADDOPTS` of every test env: the
  coder, the judges, the held-out runner, and the coverage and mutation gates. That is pytest's
  own choice in that case, so no result changes. A config or `conftest.py` written outside the
  worktree after the freeze is never read, and every gate has the held-out run's rootdir. With a
  runner config at the worktree root, pytest's walk stops there and nothing is pinned. With a
  runner config only in a subdir, nothing is pinned either (a full-suite run and a targeted run
  use different configs, so no one `-c` fits both); a full-suite run can then still walk outside,
  and only the hasher's "runner config outside the worktree" check of each run covers it. The hook
  env still gets no `PYTEST_ADDOPTS` (ruling D1). `--confcutdir` is needed: with `-c /dev/null`
  alone, pytest 8.3.4 and 9.1.1 load a `conftest.py` above the worktree and take about 27 s to
  start.
- `#185` item 2: a test writer that renames a test it reported in an augmentation round
  reports `renamed_from` (the old name in the same file); the old report is dropped. A
  `renamed_from` that names no earlier report of that file stops at `role`. The writer role
  says never to rename one without it. Before, the old name stayed, the judge ruled it missing
  in every round, and the run ended at the `rounds` cap.
- `#185` items 3 and 7: the augmented mutants (path, line, op, site) stay in state and in the
  run-state (`aug_mut`, with `aug_files` only). `mutants.py` prints `site` for each survivor: the
  sha256 of the mutated line's text, NUL and the token's column. A later code-judge ruling
  `equivalent` on a survivor with the same path and op and either the same site (a line an edit
  above it moved) or the same line (the line's text changed in place) stops the run (gate
  `gates`, judgment class). A site several survivors share matches each of them. An augmentation
  over a survivor with no site stops at `contract`. The stop comes after the coder contract check
  and before any verdict is routed. That covers item 7: a
  change or a deletion of the augmentation file stays the owner's fix_tests (8.9.38), and the
  next mutation run reports its mutants again; a `tests` ruling then stops (one augmentation per
  run), `equivalent` stops (this check), `code` goes to the coder. (A re-freeze stop on deletion
  alone cannot be told from a change: the hasher keeps a deleted frozen file as `MISSING`, which
  `hash_diff` reports as `changed`.)
- `#185` item 6: the in-run augmentation stops at `gates` when its file name is already a frozen
  test file (the run-state path's check).
- `#185` item 8: a dirty frozen resume over a new test-named file (the `augName` pattern) that is
  not frozen is refused (gate `resume`): no judge approved it. Only a known non-code extension
  (docs, data, config, snapshots, assets: md, rst, txt, json, yaml, toml, ini, cfg, csv, snap,
  html, css, svg, png and the like; any case) is left out; every other extension counts. New means
  absent from the freeze tree: the hasher's base mode prints `added` (`git diff --diff-filter=A`),
  so a tracked test the coder modified or deleted passes, and so does a test fixture or a doc
  (`fixtures/sample.test.json`, `docs/Test.md`). A relay with no `added` list is refused.

### Changed

- `#185` item 1: an augmentation report's key is the `normPath` file and the name, so
  `./tests/x.py` replaces `tests/x.py`.
- `#185` item 10: the run-state read pushes the augmentation file in two statements.
- `#182` (PR #164 review): the freeze's declaration check needs no declaration for an args-typed
  key (`addopts`, `testpaths`, `python_files`, `norecursedirs`) whose value pytest reads the
  same (`rc_value`), as `runner_cfg.py` compares it. Every other key is still compared raw.
  ADR-0645 sweep: over 720 runner config fixtures, the new hasher never refuses what 8.10.5
  passes; it drops 44 findings, each "key not declared" of an args-typed key whose old and new
  values are equal after `rc_value`.

### Not changed

- `#182` option (c): a planned `test_cmd` with pytest `-c`, `--rootdir`, `--confcutdir`, `-o` or
  `-p <plugin>` is already refused by the deny-by-default test_cmd args; a test pins it.
- `#185` item 9 (hasher:resume-left relays the full `changed` list): a count and a sha need a
  new hasher mode and relay keys; left as is.
- `#185` item 5 (a resume during an augmentation) is handled by `augAt = -1`; item 4 is
  cosmetic.

## [8.10.5] - 2026-12-18

ccpmcwf 8.10.5 (yaadgaar `#176`, Max's ruling of 2026-12-07): the plan declares its pytest runner
config keys, and the plan stage checks them with the freeze's own code. Before, a plan that added
runner config the freeze refuses (ses-portal: a new `pyproject.toml` with `pythonpath`) passed
plan-audit, and the freeze stopped it after about 25 agents. The freeze side shipped in 8.9.35;
this is the plan side, deferred by ADR-1611 until the 8.9.40 workflow split.

### Added

- `allowed_additions.runner_config`: `{"<path>": {"<pytest key>": <value or null>}}` for every
  runner config file (`pyproject.toml` `[tool.pytest*]`, `pytest.ini`, `.pytest.ini`,
  `pytest.toml`, `.pytest.toml`, `tox.ini` `[pytest]`, `setup.cfg` `[tool:pytest]`) that the plan
  adds, changes or names. `{}` declares no pytest key change; `null` declares a removal; the
  value of `addopts`, `testpaths`, `python_files` and `norecursedirs` is required. It is sealed in
  the plan ref with `allowed_additions`.
- `scripts/runner_cfg.py` (program 54): one more slot of the `infra:surfaces:plan` step, after the
  DSN read and before plan-audit (no new agent). It runs the `RUNNER_CFG_SHARED` block of
  `hasher.py` (the one copy of the allowlist; it prints the sha256 of the bytes it read and the
  workflow checks it against the `hasher` pin). It refuses a declared key outside the allowlist, a
  refused `addopts` token, a `testpaths`, `python_files` or `norecursedirs` value that drops a
  criterion test file, and a runner config file named in `plan_diff`, `allowed_additions.files` or
  a criterion's `test_files` that is not declared (a bare name in prose matches only a declared
  path with no dir). It also gets the plan worktree and refuses a declared key whose value is
  HEAD's ("runner config key declared by the plan has HEAD's value") and a declared removal of a
  key HEAD lacks ("runner config key declared removed is not in HEAD"), which the freeze would
  refuse as "not changed". A finding is a re-plan round
  (`planFindingsStop`, stop class safety, gate `hash` when it stops).
- The freeze: a build passes the hasher `{tests, runner_config}`. For each runner config file that
  differs from HEAD, the changed pytest keys must equal the declared keys in both directions, and
  each of the four value keys must hold the declared value. New refusals: "runner config key not
  declared by the plan: <k> (<file>)", "runner config key declared by the plan is not changed: <k>
  (<file>)", "runner config value differs from the plan: <k> (<file>)". A plan ref with no
  `runner_config` field passes `runner_config: null`: every changed key is undeclared (fail
  closed). (A ref sealed before 8.10.5 never builds here: since 8.10.2 a plan ref never crosses
  fleet versions.) A plain list
  (no build) keeps the 8.9.35 check. The freeze halt now reads "suspicious paths or runner config
  findings at freeze (...)".
- Each test writer gets `runner_config`, the declaration of the runner config files in its own
  `test_files` (`{}` entries too), and its role says to write exactly those pytest keys and
  values and no other. The test judge (which gets the sealed `allowed_additions`) checks the same
  (check 10). Before, the writers never saw the declaration, so a writer that added a key or
  wrote another value reached a freeze stop after the writers and the judge had run (review of
  PR #164, B1).

### Changed

- The planner role: declare the keys (only keys whose value differs from HEAD); the greenfield `pyproject.toml` stays in a criterion's
  `test_files` with its keys declared.
- ADR-0645 sweep: over 132 runner config fixtures, the new hasher with a plain list refuses exactly
  what 8.10.4 refuses, and with a matching, an empty or a null declaration a superset.
- Review nits of PR #161: `workflow_shadow.py` no longer calls its walk "a superset"; the shadow
  halt and pass texts name the dirs of the start-dir walk, not "every workflow dir Claude Code
  reads"; `docs/engine-split.md` says the check covers the child only.

## [8.10.4] - 2026-12-18

ccpmcwf 8.10.4 (yaadgaar `#113` PR4, `#187`, PR #161): seam hardening after the engine split, and
the refusal of a plan ref sealed by another fleet version. This PR was first built as 8.10.2.
8.10.2 never shipped: PR #162 shipped 8.10.3 first, so this PR rebased onto 8.10.3 and ships as
8.10.4. The entry below holds the 8.10.2 content, plus the fixes of the review of #161 (B1, B2,
N1-N3). Code comments and test names that say "8.10.2" refer to this release. 8.10.1 is PR #159.

### Added

- `#187`: preflight refuses a user or project workflow file that can replace a ccpmcwf
  workflow. Claude Code 2.1.330 names a user or project workflow by its bare `meta.name`, which
  may hold a `:`. Such an entry replaces the plugin workflow of the same name when it parses.
  The new program `scripts/workflow_shadow.py` runs from the session's start directory. It reads
  `$CLAUDE_CONFIG_DIR/workflows` (else `~/.claude/workflows`) and each `.claude/workflows` from
  the start directory upward. It decodes each `*.js` meta block as Claude Code does (a pure
  literal, JS escapes decoded) and lists every top-level `name` that starts `ccpmcwf:`.
  Preflight stops for a human (gate `contract`) on any of these:

  - a shadow;
  - a file the program cannot decode (fail closed);
  - no digest-checked relay.

  Hardened after the security review of this PR:

  - Tokens are separated as JS separates them. That is JS whitespace (including NBSP, ZWNBSP
    and every Zs) and line terminators (LF, CR, U+2028, U+2029). A line comment and a hashbang
    end at the first line terminator. Identifiers use the Unicode ID_Start and ID_Continue
    categories.
  - Only a positively parsed file is safe (review of #161). It must start with the meta
    statement, and each top-level `name` must hold a plain string literal (`"..."` or `'...'`).
    Every escape is decoded as JS decodes it, and `\u{...}` takes any number of hex digits. The
    name must not start `ccpmcwf:`. Every other `*.js` file in a workflow dir is undecided and
    stops the run: no meta, no name, a numeric, template or expression name, or a refused escape.
    No `.claude/workflows` dir exists under `~/.claude`, `~/git` or `~/quinyx` on Max's
    machine today (read-only scan), so the false-stop cost is zero there.
  - The relay is bound to the run. Its `cwd` must be the digest-checked `session_project` cwd.
    Its `candidates` must list every `<dir>/.claude/workflows` from that cwd up to `/`, after
    the user dir. Every dir it read must be one it listed. So a `session_project` relay that is
    not digest-checked now stops the run at preflight. Before, it only made the session project
    unknown. A relay that resolved no project still checks out.
  - No digest-checked relay is a safety stop at gate `contract`, as a relay digest or args
    mismatch is (ADR-1397). It comes before the run lock, so no automatic re-run follows; the
    user runs `/build-task` again (review of #161, N1: the code said transient with one
    automatic re-run, the docs said no re-run; the `session_project` slip was already safety).
  - A workflow dir or a listed `*.js` that cannot be stat'ed is undecided, not absent (review
    of #161, B1). `os.path.isdir` and `os.path.isfile` read EACCES and EPERM as False, so a
    `.claude` dir of mode 0600, or a `workflows` dir of mode 0600, passed the check. The program
    now calls `os.stat`. ENOENT and ENOTDIR (a missing path, a dangling link, a file where a dir
    would be) and a path of another type are skipped. Every other `OSError` is undecided.
  - A decoded name with a lone surrogate (`'\uD800'`) is written with `\u` escapes, and a file
    name that is not UTF-8 is undecided, its bytes written as `\x` escapes (review of #161,
    N3). Before, the print failed and the relay was null.

  The check protects the child workflow (`ccpmcwf:build-run`) only (review of #161, B2). The
  parent `ccpmcwf:build-engine` is launched by name before preflight runs, so a file that
  shadows the parent has already run in its place.

  Residuals:

  - a file written after preflight;
  - a user dir in a remote storage backend;
  - Claude Code 2.1.330 walks the project dirs from its context cwd, which follows a `cd` and
    `projectConfigRoot`, not from the session's start dir. A session that moved its cwd can load
    a dir that preflight did not read. A scan of the start dir's subtree was not built: on a
    large repo it is not cheap, and it adds false stops;
  - a sandbox that masks a path as ENOENT makes it look absent to the program too.

  The evidence is in `docs/engine-split.md` section 10. `docs/stop-classes.md` is regenerated:
  row 51 is now safety, with the contract reason (N1, N2: its reason was the CI-watch text of
  the other transient site).

### Fixed

- An own `__proto__` key crosses the seam as data. `seamStrip`, `seamRelink` and `seamAdopt`
  define each key as an own data property. Before, the prototype setter dropped a string value
  and swapped the prototype for an object value.
- `changed_defs.py`: the dist-compare suppression of 8.10.0 was by name only. With two
  same-named definitions (the seam stubs `buildFromRef` and `replan`, one per region), a swap of
  the two between the dists plus a trivial src change to one was hidden. A dist finding is now
  suppressed only when the name has exactly one column-0 declaration in the src, at base and at
  tree. A src change to a duplicated name is reported at its dist too (fail closed). This is the
  minimal sound form of "the same definition"; it was chosen over a src line-range or body match.
- A seam failure of a build no longer skips the teardown of what the child made. The seam stop
  stands (no repair, ADR-1406), but first `seamSalvage` gives main's teardowns their targets:
  - the run's build dirs, from the parent's own scratch dir (`lay.scratch`), cleaned once;
  - the child's test database, from its answer (`td`, else `g.state.dbTarget`), only when it is
    a `fleet-db-*` name of this run's nonce and not `tf-local`;
  - the larger agent count.
    A plain refusal (the child adopted nothing) adds nothing. The child now makes its answer inside
    a `try` and checks that it serializes, so `workflow()` does not reject after the build; when the
    answer cannot be made, the child refuses and carries the teardown targets in `td`. When
    `workflow()` rejects anyway, no database name is known; the database ends by its own expiry.

### Changed

- The child's code is pinned. The source carries `RUN_SHA256`: the sha256 of the child's
  source view (`viewFor(source, "run")`) with that digest zeroed. `build-workflow.mjs` writes it
  after `gen.mjs`, and `--check` refuses a stale one. `PINS_DIGEST` covers it, so the seam
  handshake refuses a child of this fleet version that was built from other code (a seam stop
  at gate `contract`, "pin tables (with the child code digest)"). This proves build skew only:
  a workflow file that shadows `ccpmcwf:build-run` can echo any digest.
- A plan ref sealed by another fleet version, or with no fleet version sealed, is refused in
  the build (docs/engine-split.md D5, Max's ruling: no cross-version plan refs). It is a safety
  stop with no repair: "plan ref <ref> was sealed by ccpmcwf X; this is ccpmcwf Y: a plan ref
  never crosses fleet versions, so re-run plan". Before, the build only logged the sealed
  version. A plan that waits for confirmation across a plugin update, and a frozen or run-state
  resume across one, need a new plan run. `docs/stop-classes.md` is regenerated.
  - A re-planned ref now seals the run's preflight record (`history.preflight`), so the build
    of an in-run re-plan, and a later build of its ref, find their fleet version.
- The harness's `isJsonFixed` calls `assert.deepStrictEqual` by name. It was already strict
  through the `node:assert/strict` import; a test now pins `-0`, a null-prototype object and a
  boxed value.

## [8.10.3] - 2026-12-12

ccpmcwf 8.10.3 (yaadgaar `#183`, `#186`): program-side fixes in `hasher.py` and `mutants.py`. Only
the sha pins of `hasher`, `cover_diff` and `mutants` move in the dist; its sizes are unchanged
(build-engine.js 327,536 B, build-run.js 389,162 B).

### Fixed

- `#186`, option A: the mutation gate on a `uv run` test_cmd no longer gives not_run "baseline red
  ... (exit 2, 2): the environment" on a cold gate uv cache (a frozen resume runs no gate-tier role
  before the gates, and the sandbox has no network). Before the baseline, `mutants.py` fills the
  gate cache and venv outside the sandbox with `cover_diff.py`'s host prefill: `uv sync --frozen
--no-install-project --no-build --all-extras --all-groups --verbose` over a copy of the plan
  BASE's `pyproject.toml` and `uv.lock`, uv from the clean agent PATH, a scrubbed env, the
  workspace-root check and the wipe of a refused or failed sync. One copy of the code: the block
  between `# UV_PREFILL_BEGIN` and `# UV_PREFILL_END` in `cover_diff.py`, which `mutants.py` reads
  once, checks against its pin `UV_PREFILL_SHA256` and runs (programs run under `python3 -I`, so
  no sibling import). A changed block or a refused or failed prefill gives not_run before any test run. A missing
  precondition (no gate uv dirs, no clean uv, no base `uv.lock`) runs no sync and wipes nothing:
  the runs go on as in 8.10.1, with the reason noted. A `uv run` mutation gate on a full run
  prefills too (a warm cache is synced again from the base lock).
- `#186`: on that path, a red tree whose `uv.lock` or `pyproject.toml` differs from the plan base
  gives not_run, never the "tree red, base green" stop (the offline venv holds the base lock only).
- `#183.1`: the hasher walks up past the worktree from its real path, as pytest does.
- `#183.2`: in `tox.ini` and `setup.cfg`, a line break other than LF or CRLF (a form feed among
  them) is refused only on a line of the pytest section, on a line that starts with `[`, or where
  a piece after it starts with `[` (a header pytest's iniconfig alone would see). `pytest.ini` and
  `.pytest.ini` stay refused whole.
- `#183.3`: a frozen test path that is absolute or has a `..` segment is suspicious ("frozen test
  path outside the worktree: ..."), not dropped silently from the precedence start dirs.

### Known limits

- A packaged project (one with a `[build-system]`) still gives not_run on a cold cache: the
  prefill installs no project (`--no-install-project`), so the build backend wheel is not in the
  cache, and the sandboxed `uv run` cannot fetch it (yaadgaar `#190`).
- A private or authenticated index: the prefill drops every `UV_*` var, so its sync fails, wipes
  the gate cache and gives not_run, on a full run too (yaadgaar `#190`).
- `#183.4` stays as it is (fail closed).

## [8.10.1] - 2026-12-12

ccpmcwf 8.10.1 (yaadgaar `#168`, `#162`, `#178`): residual fail-opens of `changed_defs.py`. In
8.10.0 a planned file passed each case below: the program named no changed definition and wrote
no unproven line. Fail closed throughout (ADR-1575): when unsure, the line is `unproven`.

### Fixed

- Perl, shell, Ruby and Lua (`#168`, `#162.4`, `#178.2`) had no guard on a column-0 definition a
  hunk adds: `}` plus `sub y {` inserted mid-body took over the base tail. A fail-closed line
  scanner (`ks_line`) now reads quotes, heredocs, POD (a `=cut` line opens POD too), Ruby
  `=begin` and `%` literals, Lua long brackets, `__END__`, shell `$(...)` across lines and block
  depth. A new column-0 definition is an addition only when it starts at depth 0 in NEW, the base
  after the hunk is at depth 0, and its block closes in the hunk (or it replaces a removed
  column-0 definition whose block goes on past the hunk). After each hunk the NEW scanner state
  must equal the base state: a hunk that opens POD, a heredoc, `=begin` or `--[[` around base
  definitions is unproven. A line inside a literal names the owner of its statement; the indent
  walk steps over literal lines (a heredoc body at column 0 ends no block).
- A column-0 definition line with code after its statement's end (`function zz() {} function
victim() {`, `const a = 1; function victim() {`, `sub zz {} sub victim {`, `zz() { :; };
victim() {`) is unproven (`#162.2`).
- Rust (`#162.1`): after `#!` only `//` or `/*` fails closed; `#!/usr/bin/env ...` is a shebang,
  as rustc reads it.
- Module-level proof (`#178.1`, `#162.6`): the column-0 line the brace walk proves top-level must
  also be at bracket depth 0 counted from the file start (`pdepth`). This closes a run of
  column-0 statements in a body, a C preprocessor line in a body, and the column-0 text of a
  multi-line string. In C, C++ and C# a `#else`/`#elif`, or a preprocessor line that changes the
  depth or ends in `\`, makes every later depth uncountable.
- Shapes the new fuzz found: a column-0 assignment at depth over 0 is a body line (its owner is
  named, else unproven); a close-only line added inside a template or heredoc is a changed line;
  the indent walk steps over template text at column 0; an added `}` then `{` in shell is the
  tail steal guard (`closed`).
- `#178.5`: a C# interpolation hole that spans lines, and a PHP dead line, make every later line
  uncountable (an empty line too).
- Review of PR #159: an `unattributed` line is a stop in a file outside the plan scope
  (`buildCallerFindings`), so losing one is a loosening. Shell keeps every line 8.10.0 reported
  as unattributed (a heredoc or string line in a function, a removed or changed column-0 `}`, an
  Allman `f()` / `{` body) and names the owner it now finds too. A shell `{` steps to the line
  above only when that line is a function header: a top-level `{ }` group owns no line above it.
  A Ruby setter (`def x=(v)`) is no endless def: it opens a block.

### Accepted honest stops (not loosened)

- `#162.5`: Rust column-0 `///`, `use`, `mod`, `where`, `macro_rules!`, `extern "C" fn` and a
  column-0 multi-line raw or template string keep their 8.9.26 stops.
- A multi-line Ruby or Lua definition appended at the end (its `end` line is unproven, as in
  8.10.0); the JS top-level statement after an indented line (`#162.6`, about 1% of formatted
  JS) keeps its stop: the walk is kept and the depth proof is added to it.
- Collapsed code (the dist when it is not the fresh build of the src) now stops on changes inside
  functions, which 8.10.0 read as module-level.

## [8.10.0] - 2026-12-12

ccpmcwf 8.10.0 (yaadgaar `#113`, ADR-1627): the engine split, PR3 of the train. The single
workflow file (515,880 B in 8.9.40, 120 B under the 516,000 B stop line) becomes two files that
run as one workflow run:

- `workflows/build-engine.js` (`ccpmcwf:build-engine`) is the entry for every mode: 327,536 B.
- `workflows/build-run.js` (`ccpmcwf:build-run`) holds the build: 389,162 B.

The skill and its permission line do not change.

### Changed

- The build runs in the child workflow `ccpmcwf:build-run`.
  - The engine's `buildFromRef` is a stub. It calls the child with `workflow()` and passes a
    script-to-script envelope. No model relays it.
  - The envelope holds:
    - `FLEET_VERSION` and a digest of the pin tables;
    - the whole mutable module state: `state`, `TOK`, `tokAt`, `HASH_FILES` and `EMITTED_CMDS`;
    - the build arguments;
    - `links`, which lists each object the message holds twice, so that object identity
      survives the JSON clone.
  - The child answers with its state and exactly one of `out`, `stop`, `replan` or `crash`.
  - A `Stop` crosses as data. The engine rebuilds it with the same class, gate, options and order.
  - A re-plan (`plan_wrong`) runs in the engine.
- Each seam failure is a safety stop at gate `contract`, with no repair (ADR-1406).
  `docs/stop-classes.md` is regenerated. The seam fails in these cases:
  - The child refuses a top-level call. It detects one by Claude Code's nesting rejection text.
  - Either side refuses the other's fleet version or pin digest.
  - The engine checks the answer's shape and refuses a bad one.
  - The child is missing or does not run.
- Probe mode calls the child and reports it in a new `child` row of the `probe` table.
- The source stays one file, `src/build-engine.js`.
  - 119 `ONLY_ENGINE` / `ONLY_RUN` region pairs choose the file for each part. A script placed
    them by reachability.
  - A `META_RUN` block holds the child's meta.
  - `DISTS` (`scripts/build-workflow.mjs`) and `GEN_DISTS` (`scripts/changed_defs.py`) gain the
    `run` row.
- `GENERATED_DIST` is now `GENERATED_DISTS` and holds both dist paths. A ccpm build that changes
  both dists no longer halts.
- `changed_defs.py` (security review of this PR) now checks the definitions of each dist it
  skips as generated:
  - It reports each top-level definition whose presence or body changed in that dist, at the
    dist path. It does not report one that the src scan already reports at the src, if the dist
    keeps it.
  - So a region-marker edit that moves code between dists is reported. Such an edit changes no
    src definition.
  - A changed statement that declares nothing is `unattributed` at the dist.
  - A view that does not build is `unproven`.
- No behaviour change. The design expected one (D7, which Max accepted): a stop inside an
  in-run re-plan after update-branch would no longer write the CI outcome back (`ciWriteBack`).
  The differential run shows that 8.9.40 never ran that write-back either.
  - Each re-plan site is `return planWrong(...)` inside an async function.
  - A `try` does not catch the rejection of a promise that it returns.
    `v8100_split_delta` pins the same behaviour before and after the split.
- Display:
  - The build's agents show in one group, `▸ ccpmcwf:build-run`.
  - The child's log lines carry the prefix `[ccpmcwf:build-run]`.

### Added

- Tests:
  - `v8100_split_globals`: the mutable module globals are exactly the envelope's `g`.
  - `v8100_split_gen_scan`: the dist definition compare.
  - `v8100_split_delta`: D7, the same result as 8.9.40.
  - Real seam tests in `v8100_split_seam`: refusal, skew, answer shape, stop, crash and probe.
  - `size_guard`: the per-file 480,000 B stop line.
- `tests/split_graph.mjs` reports the top-level names that each function body writes.
- Harness:
  - `logs` holds each line as the engine wrote it. `rawLogs` holds the runtime's prefixed view.
  - `onDists(s, f)` injects a fault into every dist.
  - A fault-injected copy of the real source runs as its two views.

### Docs

- README: the dist layout and the per-file size rules.
  - The hard cap is 520,000 B per file.
  - The stop line is 480,000 B per file.
  - The next child file opens at 460,000 B.
- `docs/engine-split.md` section 9: as built, the deviations from the design, and the proofs.
- `skills/build-task/SKILL.md`: the probe's `child` row.

## [8.9.40] - 2026-12-12

ccpmcwf 8.9.40 (yaadgaar `#113`, ADR-1627): the first step of the engine split, PR1 and PR2 of
the train combined. The build can now emit several workflow files from the one source. It still
emits one, and the build of the 8.9.38 source is the 8.9.38 dist byte for byte. No engine
behaviour changes. The committed dist changes in two lines only: `FLEET_VERSION` and the
`changed_defs` entry of `PROGRAM_SHA256`. Version 8.9.39 is skipped on purpose: the parallel
`changed_defs.py` batch PR uses it. The region markers of the real source move from this release
to the split itself (PR3): a marker tag must name a row of `DISTS`, and the `run` row comes with
the split.

### Added

- `docs/engine-split.md`: the split design (two workflow files joined by `workflow()`, the
  envelope seam, the region markers, the PR train). Section 8 records where this release differs
  from it.
- `scripts/build-workflow.mjs`: the `DISTS` table (one row, `engine`), `viewFor(source, dist)`,
  `buildWorkflow(source, dist)`, `buildAll`, and a duplicate top-level name check. The esbuild
  check and `--check` run per dist, on the dist's view. Region markers `// ONLY_<TAG>_BEGIN` and
  `// ONLY_<TAG>_END` keep lines for one dist; `// META_<TAG>_BEGIN` .. `_END` holds a dist's meta
  block as comments. A marker that is not at column 0, nests, does not close or names no dist
  fails the build. The source has no marker yet.
- `scripts/changed_defs.py`: `GEN_DISTS`, `gen_view` and `gen_build(src, name)`, the ports of the
  above. A dist is skipped as generated only when every dist is fresh at the base and the tree
  (ADR-1281). Where the JS view throws, the port gives no build, so the dist is scanned.
- `tests/harness.mjs`: `DISTS`, `compile(src, dist)` and a real `workflow()` emulation of Claude
  Code 2.1.330: plugin-qualified names, JSON-cloned args and return, the child in its own scope,
  the exact nesting rejection text, a child throw as a plain `Error`. Every value that crosses
  must be a JSON fixed point, or the run fails. The engine calls no child yet.
- Tests: `v8100_split_build`, `v8100_split_seam`, `v8100_split_twin`, `v8100_split_closed` (with
  `tests/split_graph.mjs`, a scope-aware top-level graph on the acorn that Node ships). The
  closure test checks that each dist is closed and that the planned cut (`buildFromRef` in the
  child, `replan` in the parent) holds: the child reaches no entry, plan or probe code, and both
  files fall under the 480,000 B per-file stop line.

## [8.9.38] - 2026-12-12

ccpmcwf 8.9.38 (yaadgaar `#181`): the mutation-augmentation file had no owner. The script filed it
under the first testable criterion, whatever criterion the survivors belonged to. In ses-portal run
wf_d362d053-550 the round for AC7 survivors wrote `tests/test_rbac_map_config_mut2.py` as AC1, and
stopped before its freeze. The frozen resume wf_395f72b5-c84 kept that unjudged file in the
worktree. Its code judge routed fix_tests to AC7, and the AC7 writer that deleted the file stopped
at `ownership`.

### Fixed

- The owner of the augmentation file is the testable criterion that the most `tests` rulings of
  the round name in the new optional ruling field `criterion` (a tie: plan order; none named: the
  first testable criterion, as before). The file is named after the owner's first test file
  (`_mut<m>` before its suffix), so the name gives the owner back on any resume with no new
  state. When no ruling names a criterion, the name and the writer are those of 8.9.37.
- After the augmentation freeze the file joins its owner's `test_files`. A later fix_tests routed
  to the owner may change it: ownership and the re-freeze allow it. Any other writer that touches
  it still stops at `ownership`. A run-state resume (`aug_files`) accepts the name of any testable
  criterion's round, hashes the file as frozen (the maps digest covers it) and gives it back to its
  owner.
- A frozen resume (`freeze_digest`) never holds a frozen augmentation file: the augmentation
  freeze makes the digest a re-frozen one, which that path refuses. When its tree is dirty, a
  second hasher (`hasher:resume-left`, against the freeze tree) lists the changed paths. An
  augmentation file among them is a stopped round's writer output that no judge approved, so the
  resume is refused at gate `resume` before the coder runs beside it.
- Role file `fleet-code-judge.md`: a `tests` ruling names its `criterion`.

### Not fixed (diagnosed)

- On the same frozen resume the mutation gate was not_run ("baseline red in scratch copy at the
  tree and at the base (exit 2, 2)"). The gate tier's uv cache (`<scratch>/uv-cache/<nonce>/gate`)
  is new for each run, and the sandbox has no network. In a full run the test judge (gate tier,
  outside the sandbox) fills that cache before the first gates step. A frozen resume runs no
  writer and no test judge, so `mutants.py` was the cache's first user: `uv run` could not fetch
  the wheels (exit 2, "Network is unreachable", reproduced under `bwrap --unshare-all`). Tracked
  as a follow-up.

## [8.9.37] - 2026-12-12

ccpmcwf 8.9.37 (yaadgaar `#180`): the mutation-augmentation gate checked only the last test
round's reports. A test-judge revise for an unrelated defect sent the writer back. The writer
reported only the test it changed, and the gate stopped with "not named" for survivors that the
first round's tests covered (ses-portal run wf_d362d053-550).

### Fixed

- The gate now checks every survivor and every `red_kind` over all the rounds of the
  augmentation. A new report of a test (same file and name) replaces all its earlier reports. A
  test that a later round re-reports with other `covers` or another `red_kind` therefore counts
  only as re-reported, and a survivor it no longer names stops the run. Two reports of one test
  name in one round (one per survivor it kills) both count.
- The test judge of a later augmentation round gets every test of all the rounds in
  `writer_outputs`, not only the changed ones. It re-verifies each one (green on the code, red with
  its mutant). A listed test missing from the file is a `tests` finding, so a deleted test never
  hides behind an earlier report. Role files: `fleet-test-judge.md` (the union, the missing-test
  finding, and ask for a revise in place, never a deletion) and `fleet-test-writer.md` (report the changed tests only; never delete a reported
  test).

## [8.9.36] - 2026-12-11

ccpmcwf 8.9.36 (yaadgaar `#179`, HIGH): `changed_defs.py` sometimes recorded the class and not the
changed member. The callers gate greps `-w` for each recorded name, so a class record covers no
`obj.m()` caller: a fail-open, also outside planned files. This is a gate change (ADR-0645).

### Fixed

- Python: a hunk that moves the base statement after it into another block (a column-0 `def`,
  `class`, `if`, `try` or `with` added in a class tail takes the methods after it, and `C().m()`
  raises AttributeError) recorded only the class. Each base definition at that statement's indent,
  up to a shallower line or the next hunk, is now recorded (a decorator names its definition); any
  other statement of a class body there (an attribute) is unproven (ADR-1575). Not inside a
  function body (a nested def is local; the function is already named). A hunk that only
  rewrites the parent's header (same indent; the same block keyword, or a `def`/`class` of the same
  name, or a rename that leaves no header of the old name in the NEW file) records no member.
- Java and the C family: a header that starts with `void` (a package-private Java method, a C
  function) was rejected because `void` is a JS keyword. A Java generic method (`<T> T m(`,
  `public static <K, V> Map<K, V> m(`) is read too. Statements (`return foo(`, `throw new E(`,
  `else if (`) stay non-headers.
- C# (`.cs` only): properties with an accessor list on their line (`int P { get; set; }`), and
  members with an access modifier that are expression-bodied (`public int M() => 1;`,
  `public int P => x;`), open a block (`public int P {`, `public event E X {`) or end at their name
  (an Allman property) are definitions. A switch-expression arm (`Circle c => c.R,`), a LINQ clause,
  an indexer and a conversion operator are not.
- TypeScript: a generic method (`foo<T>(x: T): T {`) is a definition.
- Known limits, still recorded as their class (filed as yaadgaar `#184`): fields and class
  attributes, indexers, operators, JS/TS class-property arrow functions, Swift and Kotlin computed
  properties.

## [8.9.35] - 2026-12-11

ccpmcwf 8.9.35 (yaadgaar `#176`, freeze side; the plan-stage check is deferred to 9.0.0): the
freeze ran the runner config allowlist only on a NEW `pyproject.toml`. A new `pytest.ini` (or
`tox.ini`, `setup.cfg`, `pytest.toml`) with `pythonpath`, or an existing file whose pytest section
gained one, passed the freeze. This is a gate tightening (ADR-0645): `PYTEST_KEYS` is unchanged.

### Fixed

- `hasher.py`: every pytest runner config file whose bytes differ from HEAD is checked:
  `pyproject.toml` `[tool.pytest*]`, `pytest.ini`, `.pytest.ini`, `pytest.toml`, `.pytest.toml`,
  `tox.ini` `[pytest]` and `setup.cfg` `[tool:pytest]` (tracked or untracked-not-ignored). Its
  pytest section is parsed at HEAD and now (toml with tomllib; ini with configparser, no
  interpolation, strict, no `[DEFAULT]` inheritance, args values split with shlex, and a raw key
  scan that refuses a key configparser does not report). The keys added or whose value changed
  go through `narrowing()`; a removed `python_files` or `norecursedirs` is checked at pytest's
  default. A changed file that cannot be parsed is refused ("runner config cannot be parsed:
  <file>"). An unchanged file, and a change outside the pytest section (dependencies), pass.
- Security review of this change: (1) parser differential: a line of a changed ini runner config
  that starts with `[` must be a plain unindented `[name]` header (no `#`, `;` or extra `]`), the
  raw scan and configparser must agree on the section; else the file is unparseable. `iniconfig`
  (pytest's ini parser) is not imported: every program uses the standard library only (3.0.0
  review 8).
  (2) precedence: pytest uses the first config file it finds walking up from the tests (per dir,
  pytest 9's order: `pytest.toml`, `.pytest.toml`, `pytest.ini`, `.pytest.ini`, even with no
  section; then `pyproject.toml` with a `[tool.pytest]` key outside `ini_options` or an
  `ini_options` table, `tox.ini` `[pytest]` and `setup.cfg` `[tool:pytest]`). When that file differs from HEAD's for a frozen test's
  dir, the frozen tests' common ancestor dir (where pytest starts for its args) or the repo root,
  every key of the newly used section is checked (a missing
  `python_files` or `norecursedirs` at pytest's default; no file at all: "(no runner config)").
  Removing a runner config file pytest uses, or its pytest section, is refused ("runner config
  removed: <file>" or "<file>#<section>"); files in HEAD are listed too, so a `git rm` counts.
  (3) coverage: the precedence walk reads the worktree, so a git-ignored runner config file pytest
  would use is checked.
  pytest walks on past the worktree to the filesystem root, and so does the hasher: a config file
  outside the worktree that pytest would use is refused ("runner config outside the worktree:
  <path>"); no `-c` or `--rootdir` is added. Cost probe: of 123 repos and worktrees under `~/git`
  and `~/quinyx`, none resolves to an outside config.
- Review of PR #154: (B1) the search order is pytest 9's (an empty `pytest.toml` beats
  `pytest.ini`); (B2) an empty `[tool.pytest]` table is not used, as in pytest; (B3) a changed ini
  runner config with a line break other than LF or CRLF (`\r`, `\x0b`, `\x0c`, `\x1c`-`\x1e`,
  `\x85`, U+2028, U+2029; iniconfig splits with `str.splitlines`) is unparseable. A string value
  of `testpaths`, `python_files` or `norecursedirs` in `[tool.pytest.ini_options]` is shlex-split
  as pytest splits it (before, `"foo tests"` was one pattern). `addopts` tokens must match the
  allowlist in full (`\Z`, not `$`). `.pytest.toml` joins `CONFIG_GLOBS` (frozen whole).
- The message splits: "runner config key outside the allowlist: <k> (<file>)" for `pythonpath`,
  any other unknown key or subtable and a refused `addopts` token; "runner config narrows the
  tests: <k> leaves out <f> (<file>)" for a `testpaths`, `python_files` or `norecursedirs` value
  that drops a frozen test file.
- Planner role (`scope-and-plan.md`): lists the allowed keys, never plans `pythonpath` or another
  key outside them, and with no test setup prefers `requirements-test.txt` (or a uv extra) plus a
  root `conftest.py` over new pytest config.
- Tests: `v8935_runner_cfg` (new); the two message pins of `v740_review_gates`. The dist size is
  unchanged (515,175 B): only the version and the hasher and planner role sha256 rows moved.

## [8.9.34] - 2026-12-07

ccpmcwf 8.9.34 (yaadgaar `#175`, found by the review of PR #150): a decorator belongs to the next
statement. A new member inserted between a base decorator and its method (`@dec` / `def mz` /
`def m1`) took the decorator, and `m1` lost it (`A().m1()` changed from 99 to 5), but
`changed_defs.py` recorded nothing, even in a file the plan does not name. The new indented member
counted as a plain new member of its class. The same held for a multi-line decorator, for
TypeScript decorators, Kotlin annotations and Rust attributes (members and column-0 items), and for
the mirror shape: a member deleted between a decorator and the next method gave that method the
decorator. This is a gate tightening (ADR-0645): it adds recorded definitions and drops none.

### Fixed

- `changed_defs.py`: after each hunk, the first base definition (decorator statements stepped over)
  has its decorator stack read in the base and in the NEW file: the decorator or annotation
  statements just above its header, blank and comment lines stepped over, compared as stripped
  text. When the two differ, that definition is recorded; a target that is no definition (an
  annotated field) records the definition that encloses it, else the hunk is unproven; an
  undecidable Python scan is unproven. Python reads decorator statements with its scanner; JS/TS,
  Java, Kotlin, Scala, Swift, Rust and PHP read annotation-only lines (`@Name`, `@Name(...)`,
  `#[...]`, multi-line ones included, brackets balanced, quoted text and `//` or `/* */` comments
  stepped over). A line that
  carries its member too (`@Input() name: string;`) is no annotation-only line. A member added above
  a decorated definition with its own copy of the decorator leaves the stack as it was and records
  nothing new.
- C# (review of PR #153): a field inserted between an attribute and its method (or deleted from
  there) took the attribute, and 8.9.33 named only the class. C# reads attribute-section lines: `[A]`,
  `[A(...)]`, `[A][B]`, `[A, B]`, `[return: A]`, multi-line ones and a trailing comment. A line that
  starts with a name (`x[0] = 1;`, `int[] a;`) is no attribute. A preprocessor directive line
  (`#region`, `#if`, `#endif`, `#pragma`, ...) between an attribute and its member is stepped over.
- Not a fail-open on 8.9.33 (now also named): Java (the class was already recorded), PHP `#[Attr]`
  and a Rust attribute inside a `mod` (the hunk was already unproven).
- Tests: four column-0 rows of `v8931_col0_tail` and `v8932_py_strings_shadow` (a new def inserted
  after a base decorator) now also expect the base definition that lost the decorator. Their
  unattributed or unproven line is unchanged.

## [8.9.33] - 2026-12-07

ccpmcwf 8.9.33 (yaadgaar `#174`, ADR-1575, found by the review of PR #150): `buildCallerFindings`
gave no finding for an `unattributed` changed_defs line in a file the plan names
(`allowed_additions.files` or a repo obligation's `files`). Every "fail closed: unattributed" path
of 8.9.27-8.9.32 (the ML and Python hunk-end checks, `ml_open`, C#/PHP with no scan, `py_proven`,
the Rust lexer check, the tail steals) was therefore open inside planned files. Now
`changed_defs.py` prints two lists. `unattributed` holds only lines proven to be module-level code
and keeps the plan-scope rule. `unproven` holds every line the program cannot attribute safely, and
the build caller check stops on it whether or not the plan names its file. This is a gate
tightening (ADR-0645): it adds unproven lines and recorded definitions, and drops none.

### Changed

- `changed_defs.py`: the new output list `unproven`. Every fail-closed site writes there, never to
  `unattributed`: the Python star-import or unparsable-base shadow check, a Python decorator
  statement of no definition, the Rust lexer check after a hunk, the multi-line string check after
  a hunk, the Python scan check after a hunk, a removed Python header whose body joins no
  definition, a column-0 Rust item not proven whole, a column-0 brace-language definition line not
  proven top-level (C# and PHP included), an indented definition line inside a multi-line string,
  and a column-0 Python definition `py_proven` refuses with no agreeing owner.
- `attribute()` (the module-level site) now needs a proof. A line that starts inside a string,
  comment or bracket is a line of the statement that opened it: that statement's definition is
  named, next to the one its indent names (the 8.9.32 reading, so no name is lost). An undecidable
  scan there: unproven. Python: a continuation line at a smaller indent ends no block in the owner
  search (`enclosing(..., mid=True)`), and a form feed in the indent is unproven. Rust: an open `{`
  on the lexer stack names its base owner (`rs_owner`), else unproven; a changed line with an item
  keyword the patterns do not read is unproven. Other brace languages: the column-0 line the walk
  stops at must be proven top-level (`brace_top`), a column-0 line after an added closer that
  closed a block the hunk did not open is unproven (the REV143 C1 tail steal), and C#/PHP files
  with a multi-line literal opener prove nothing.
- Python: a removed header of any block (`if`, `for`, `with`, `try`, ...) whose body goes on after
  the hunk names the definition the body joins (8.9.32: def headers only). `DECO` reads `@(` (PEP 614) as a decorator, so a decorator added above `@( ... )` names the decorated definition.
- Engine: `unproven` is a digested `changed_defs` key (PROGRAM_KEYS, both relay schemas, the list
  check). `buildCallerFindings` adds one finding for any unproven line, whatever the plan scope:
  "changed lines the gate cannot attribute to a definition: <path>:<line>, ..." with the first 20
  lines named and the rest counted. The program list is not capped (`unattributed` never was); a
  relay that drops or shortens it fails the digest and halts. No new stop class: the finding goes
  through the `callers` stop, and stop class row 98 names the new list.
- README and `docs/build-engine-notes.md`: the two lists, the proof rules and the residual. The
  "fail closed; caveat ..." wording added in 8.9.32 is gone: those lines are now unproven.

### Changed (false-stop cut, Max's ruling on PR #152)

Lines leave `unproven` only when a proof places them; no check is weakened.

- Python: a column-0 line inside a string or bracket (a module docstring line that reads like a
  statement) is a line of its statement: that statement's definition is named, and the column-0
  definition before the hunk (8.9.32 named it, so no name is lost). It was `py_proven`.
- Python: an indented base statement after a hunk whose parent statement changes (an `if X:` added
  at column 0 inside a def takes the def's tail) names its base owner and the definition of its
  new parent. The committed 8.9.33 and 8.9.32 named nothing there: a fail-open, found by the new
  `pyfuzz7` (block headers in the generator), now a named test. The same rule names `x` when a new
  method takes the tail of `x` (v8913) and `m` in v8931 METHOD.
- Python removed header: the base body after the hunk is the first statement no later hunk
  removes, and a header added by any hunk up to it, or a changed first line of a multi-line
  signature whose signature goes on after the hunk, takes the body (no other definition named).
- Python hunk-end check: the check moves to the next hunk across any base lines (8.9.31: blank
  lines only). Each line in between names its base owner; where the scans differ at it, its NEW
  reading too (undecidable, or plain code in NEW only and no definition: unproven).
- Python `py_proven`: an indented base line after the hunk may be the body of a column-0 block
  header (`if X:`) the hunk adds after the definition. The owner search steps over lines inside
  a string or bracket (a `)` that closes a decorator still names its definition).
- JS scan: a template nested in `${...}`, and a comment, regex or division there, is read as in
  code; a `/` right after a name that is no reserved or contextual word, a property name, a number
  or a `]` is a division only. Checked against node's own parser (a random-program oracle: a line
  starts in code iff `@@` inserted there breaks a program that parses): 0 wrong line states in
  23,086 lines over 6,000 programs; undecidable lines 1,982 (committed 8.9.33) to 204. It kills the
  mutants "no frame for a nested template" (52 wrong), "no / in `${...}`" (47) and "every name
  divides" (31); "no property rule" survives and only loses decisions.
- JS tail steal: a function added after the tail of another is proven when the base lines after
  the hunk up to the first column-0 line are close-only, that line is a closer, no later hunk
  starts before it, and every hunk up to it keeps the bracket depth (block-comment text counts no
  bracket). The base definition that closer ended is named. A moved base code line or a changed
  depth stays unproven (tests). No oracle: the proof is local to the hunk and the bracket count.
- `build_task_run.test.mjs` (yaadgaar `#177`): its literal U+2028 and U+2029 characters are `\u`
  escapes (3 lines, 18 string literals evaluated before and after: the same UTF-8 bytes). The
  scan of that file is decidable to its end now. The replayed history keeps the old copies.

### Changed (review of PR #152 at e49ce61: depth changed past the hunk)

- Brace languages (not Rust, whose lexer check covers it): after each hunk the running bracket
  depth, added minus removed over every hunk so far, must be zero. Else the base code lines up to
  the next hunk changed their block (a function left open swallows the next ones; a moved closer
  takes a statement into or out of a block): a definition line names itself, an indented line
  names its owner, any other line is unproven. A depth that cannot be counted is unproven too
  (two literal delimiters on a line, a JSX or interpolation edge, an undecidable scan, PHP, C#
  with `@"` or `"""`). Before this, such a hunk named nothing (the reviewer's proof A: exports
  `[f, h]` became `[]` with an empty output). `brace_count` counts a line in plain code and steps
  over a one-line `/* ... */`; a line inside a string, template or comment counts nothing; a
  literal opener or closer line counts its code part. The tail-steal proof uses the same count.
- Delta review at 1223a26: `brace_count` read a JS `/` after `}` as a regex (the old
  `JS_RX_BEFORE` heuristic), so `let q = function () {} / 1; if (y) {` counted 0, not +1, and a
  function left open swallowed the next ones unnamed. `js_count` now reads a `/` as the scan does
  (`js_paren_div`, `js_name_div`, `js_certain_rx`); an undecided `/` is counted both ways and two
  counts that differ are uncountable. No second regex decider counts JS depth.
- The same review (cost): PHP depth was uncountable for the whole file, and C# for any file with
  `@"` or `"""`, so each hunk named every base definition after it. `php_counts` and `cs_counts`
  count per line: only a PHP line that opens, closes or is inside a heredoc or nowdoc, holds `?>`
  or is outside `<?php`, and a C# line inside or touching a verbatim or raw string, is
  uncountable. In qwfm (read only; 25 honest one-line edits of a `$x = ...;` line in a method of
  25 PHP files with no heredoc): definitions named per edit 8.9.32 1.00, 1223a26 8.48 (up to
  42), this head 1.00 (max 1). In 11 files with a heredoc: 0.91, 9.18, 0.91; edits with an
  unproven line 0, 9, 1.
- Proof of this round: the block-nesting oracle now also generates the reviewer's shapes (a `/`
  after `}`, `)`, a name or `]`, with a bracket on one side of the slash; seeds 1-14, 1,461
  parsed cases): fail-opens 8.9.32 570, e49ce61 353, 1223a26 9, this head 0. `js_count` takes
  the scan's line-start rule (a keyword such as `return` at a line start is decided unless the
  line before may end in a `.`); without it a `return /re/` line was uncountable and one ccpm
  commit stopped. False stops unchanged: yadgar 1 of 100, ccpm 115 of 150, 12 without the test
  file and the dists. Sweep: 691 rows, 0 losses, 0 outside-plan loosenings. pyfuzz4-7: 0
  fail-opens in 10,931. JS scan oracle: 0 wrong. Full suite: 3,251 pass.
- Delta review at 25d2e5f: `php_counts` and `cs_counts` read a double-quoted string as text up to
  the next `"`, but a PHP `{$...}`/`${...}` hole and a C# `$"..."` `{...}` hole may hold a nested
  string (`"x {$a["}"]} y"` counted -1, so a function left open swallowed `h` and `echo h();`
  unnamed). The holes are now tracked (`php_str`, `cs_istr`: a quote and depth stack, as
  `js_count` does for templates); a hole left open at the line end cannot be counted. Also: a PHP
  `//` or `#` comment ends at `?>` (that line cannot be counted), PHP backtick strings are
  strings, and a C# preprocessor line (`#region {`) counts nothing. Cost (qwfm, read only): 25
  honest one-line edits of an interpolated-string line in a method: 1.00 definitions per edit, 0
  unproven (8.9.32 and 25d2e5f the same); the earlier samples are unchanged (1.00; 0.91 with 1
  unproven edit in heredoc files). Replays, sweep, fuzz and both oracles unchanged (block oracle
  0 fail-opens of 1,461). Full suite: 3,252 pass.
- Delta review at 2820add: `php_counts` stayed in code after `?>`, so HTML after it was counted
  as PHP (`<b>}</b>` counted -1, truth 0) and a template function left open swallowed `h` and
  `echo h();` unnamed. `?>` (in code, or ending a `//` or `#` comment) now returns to HTML, whose
  text counts no bracket, up to `<?php` or `<?=`; a file starts in HTML; another `<?` (a short open
  tag) makes the rest uncountable. For C# and PHP the lexer state at each hunk end must also be the
  same in the base and the NEW file (a hunk that opens HTML, a string, a comment or a heredoc
  around base lines: uncountable). A test-time oracle (`tests/fixtures/php_bracket_truth.php`,
  `token_get_all` with `TOKEN_PARSE`, skipped with no `php`) checks `php_counts` per line on
  generated template shapes. Against it, on 918 generated files (12,819 lines, the reviewer's hole
  sets and two template sets): 12,456 lines counted, 0 mismatches; 2820add on the template sets:
  161 mismatches. qwfm (read only), honest one-line edits: unchanged at 1.00, 0.91 and 1.00
  definitions per edit; 25 edits in files holding `?>`: 0.76 per edit, 0 unproven (8.9.32 and
  2820add the same). Replays, sweep, fuzz and both oracles unchanged. Full suite: 3,254 pass.

### Proof

- `tests/v8933_unproven.test.mjs` (8 tests): one case per escape site asserting `unproven` (and an
  empty `unattributed`); the attribute proofs per language (each part of the brace proof, the C1
  tail steal, the Rust unread header, the form feed, an undecidable scan, the continuation line,
  the removed block header, the `@(` decorator); honest module-level code (imports, a top-level
  call, a module docstring, a module-level string statement, Rust `use`, a Go import block, a
  column-0 comment) asserting `unattributed`; the engine: an unproven line stops in a planned and
  in an unplanned file, an honest line passes in a planned file and stops outside it, the 20-line
  cap, and the relay (prompt keys, schema type, a dropped key halts, a dropped entry fails the
  digest). RED on 8.9.32 by a test run: 7 of 8 failed (the honest-line engine test passed).
- The older changed_defs suites (v8913, v8926, v8927, v8930, v8931, v8932) read `unattributed`
  plus `unproven` as their old `unattributed` (the pre-8.9.33 meaning); which list each line goes
  to is asserted in v8933. Five expectations moved, each to a recorded owner: lines inside a Rust
  string const name `S` and `TEMPLATE`, a line in a Rust method's string names `a`, a Go raw
  string line names `A`, an added `]` names `X`.
- ADR-0645 sweep (8.9.32 vs 8.9.33) over the S160, REV143, S164, R129 and #136 rows: 691 rows, 0
  crashes, 0 definitions lost, 0 rows where 8.9.32 stopped outside plan scope and 8.9.33 does not.
  264 lines move from unattributed to unproven, 41 stay unattributed (in 20 rows with no unproven
  line, each read: module-level code, a doc comment or attribute, or the closer of a new
  signature, with the owner recorded where a tail moves), 7 move from unattributed to a recorded owner (lines inside
  multi-line strings: they stop unless the plan maps that definition), 16 definitions are added.
- Planned-file fuzz (`pyfuzz4/5/6`, seeds 1-20, 350 cases per seed; a row stops only on unproven
  lines or an unclassified file, an honest module-level change is excused only by a non-empty
  `unattributed`): 0 fail-opens in 8,222 parsed cases, 0 crashes. 8.9.32 under the same predicate:
  533 fail-opens (214, 178, 141). Python only: the brace rules have per-language tests and mutants,
  no fuzz.
- Mutants on the classification: 32. Each of the 17 `unproven` sites flipped to `unattributed`,
  `lit_start` off, the Python continuation walk off, the removed-block-header rule off, `@(` off,
  each of the 6 parts of the brace proof off, the kept 8.9.32 name off; and in the engine the
  unproven finding off, the finding limited to unplanned files, the list check without
  `unproven`, the 20-line cap off. 31 killed. The survivor flips the undecidable-base branch of the
  Python continuation walk: equivalent, as the Python hunk-end check always makes that hunk
  unproven first (a decided line has a decided base before it; an undecidable base reaches the
  hunk end). Kept as a fail-closed guard.
- False stops (the plan names every changed file; a false stop is a commit with unproven lines,
  which 8.9.32 passed there). ADR-1575's revisit trigger (over 1% on app corpora) fires. This
  repo, last 150 first-parent commits: 117 (0 crashes, 0 definitions lost). 99 of them come only
  from a `tests/build_task_run.test.mjs` (the ccpmcwf one holds a literal U+2028 on line 6369,
  which makes the JS scan undecidable from there, so every later hunk is unproven; this commit's
  own version-pin edits there are unproven too: yaadgaar `#177`) or from a `workflows/` dist
  (collapsed code, every line at column 0; a fresh ccpmcwf dist is skipped as generated). 18
  commits have unproven lines elsewhere: `src/build-engine.js` in 6, the old fleet plugin's
  src, scripts and tests in 8, other files in 4; by site: a column-0 brace definition line not
  proven 13 entries, an undecidable scan 9, the ML hunk-end check 9, the tail-steal check 7,
  `py_proven` 6, the brace module-level proof 6. Each of the 117 already stopped outside plan
  scope in 8.9.32. yadgar, last 100 Python-touching commits: 23 (17 with unproven Python lines:
  `py_proven` in 9, a removed header in 7, the hunk-end check in 5; 6 with unproven JS lines). Each
  of them also already stopped outside plan scope. The Python stdlib corpus was not run.
- After the false-stop cut (same programs, same commits; the bullet above is the first round):
  yadgar 23 to 1 of 100 (a column-0 `const` opening a GLSL template, not proven). This repo 117
  to 115 of 150, 12 of 150 without `tests/build_task_run.test.mjs` and the `workflows/` dists
  (18 before). The 103 others hold the historical copies of that test file (literal U+2028, now
  escaped at HEAD) or a dist. Left, by site: an undecidable scan in a `.tsx` file (1 commit, a
  JSX `<` in a `${...}`), the JS ML hunk-end check (same commit), a column-0 brace definition not
  proven (7), the tail steal (4), the brace module-level proof (4), `py_proven` (2). Each needs a
  JS or TSX bracket-depth lexer, not a local proof; left unproven. Each of these commits already
  stopped outside plan scope in 8.9.32.
- Sweep after the cut: 691 rows, 0 crashes, 0 rows where 8.9.32 stopped outside plan scope and
  8.9.33 does not, 0 definitions lost; 22 lines move from unattributed to a recorded owner (lines
  in strings and brackets: S, X, x, f1, A, q), 39 definitions added. Replay definitions dropped
  versus 8.9.32, each read: yadgar 5 (`_BASELINE_FILENAME`, `_build_create_payload`, `logger`,
  `_REQUIRED_FIELDS`, a test def) were named because a removed header's body was read as joining
  the definition before the hunk; that body is removed by a later hunk or goes under a header a
  later hunk adds, which is named. ccpm 4 (`bad` x3, `stop` in the old fleet src rename) were
  local names of other functions, named only when each line of a new function was read as its
  own definition; that function is now proven whole.
- Fuzz after the cut (`pyfuzz4/5/6/7`, seeds 1-20, 350 cases): 0 fail-opens in 10,931 cases.
  The committed 8.9.33: 1 (`pyfuzz7`, the `if X:` tail move); 8.9.32: 605 (its `pyfuzz7` run covered seeds 1-10).
- Full suite: 3,248 pass. Old expectations moved, each to a recorded owner or the same stop: v8913
  (x named), v8930 B1 (the undecidable case is now a line separator: a nested template is
  decidable), v8931 (S, x, X, m named; the hunk-end stop names q, the line that turns into
  code), v8932 STRING_SHADOW (f1 named).
- Depth rule proof: a JS block-nesting oracle (node runs both versions; a base top-level function
  whose source text changes or that stops being top-level must be named or covered by an unproven
  line; generated column-0 functions with and without closers, moved closers, split ifs, functions
  added at the end of another, brackets in strings, regexes and comments): 1,164 parsed cases,
  fail-opens 8.9.32 338, e49ce61 (round 2) 223, this head 0. Its false stops: the replays are
  unchanged (yadgar 1 of 100; ccpm 115 of 150, 12 without the test file and the dists). The rule
  fires in 106 ccpm commits, all in historical copies of `build_task_run.test.mjs` or a dist
  (already stopping); an edit to the escaped HEAD copy stays clean. Sweep: 691 rows, 0 losses,
  0 outside-plan loosenings; 70 definitions added. Fuzz pyfuzz4-7: 0 fail-opens in 10,931; JS scan
  oracle unchanged (0 wrong). Full suite: 3,249 pass.
- Dist: 515,175 bytes (8.9.32: 514,704; guard 520,000, ADR-1353).

## [8.9.32] - 2026-12-04

ccpmcwf 8.9.32 (yaadgaar `#170`, found by the review of PR #148): two Python fail-opens in
`changed_defs.py`. (1) `enclosing()` was string-blind: in `def f1(): t = '''` holding a column-0
`def fake():` line, a changed string line below it named `fake` and not `f1`. (2) A new column-0
`def zz` after `from m import zz` changes what the module's callers of `zz` run, but recorded
`([], [])`. Both are fixed, and the review's ast fuzz oracle found one more pre-existing shape,
also fixed: a removed `def` header whose body stays joins the block before it.

### Changed

- `changed_defs.py`, Python only (`py_mid`, `py_str`): a def-shaped line, a decorator line or a
  signature opener that the 8.9.31 scan puts inside a string or a bracket (a decided state that is
  not plain code) is no definition. `enclosing()` steps over such a line (it does not change the
  indent it looks for). A removed such line names the owner of its statement (`py_owner`: the def
  whose parameter list holds it, the def a multi-line decorator belongs to, or the definition
  that encloses the statement; none: unattributed). An added such line at indent > 0, an added
  decorator in a string or bracket, and an added close-only line inside a string are changed lines
  of their statement: never a new class member, never skipped. When that statement starts on a
  base line, such an added line names the statement's owner (`py_owner`), else its enclosing
  definition. Any changed line of a multi-line decorator (`@app.route(` ... `)`) names the decorated
  definition. `next_base_def` steps over a decorator's own bracket and string lines to its
  definition, and the re-added-name lookup (`by_name`) skips such lines. In `enclosing()`, the `)`
  that closes a multi-line decorator (its opener starts with `@`) is no signature closer: the owner
  is the decorated definition (`py_deco_def`) when the decorator is shallower than the line, else
  the search goes on above the decorator, as before. A new def inserted right after `@(` ... `)` took the decorator, and 8.9.31 named the def
  before the decorator (re-review of PR #150). An undecidable scan keeps the 8.9.31 reading
  (the hunk-end check already makes that hunk unattributed).
- A new column-0 Python `def` or `class` whose name the base binds at module scope records each
  base binding line of that name (`py_binds`, read with the stdlib `ast` parser: imports with the
  statement's first line, `import a as x`, `import x.y`, assignment, tuple, `for`, `with`,
  `except`, `match` and walrus targets, and `global` names in any function; function, class and
  lambda bodies are not module scope). A new column-0 assignment records only an import of its
  name. A star import, or a base that does not parse and holds the name as a word or a star
  import: unattributed (fail closed; caveat: an unattributed line in a file the plan names passes the callers check (`buildCallerFindings` flags it only outside the plan's files), so unattributed is weaker than a recorded name there). Why record and not unattributed: the callers gate passes an unattributed
  line in any file the plan names, and a plan that adds the def names its file, so only a recorded
  name makes the gate ask for the shadowed name's callers.
- The #170 fuzz: a hunk that removes a definition's header line while its body goes on after the
  hunk, and adds no complete statement ending in `:` above that body's indent, also names the base
  definition the body now joins (`enclosing(start, body indent)`; none: unattributed). A changed
  header (the 8.9.31 exception) is unchanged.
- Comments: at `rep`, the changed-signature exception is safe only while the base-side loop
  records every removed def header line (#170.3); at `indent()`, Python resets the column at a form
  feed and this count does not (#170.4).
- README: the 8.9.32 Python rules and their known limits (a new def that shadows a builtin, names
  bound only through `globals()` or `exec`).

### Proof

- `tests/v8932_py_strings_shadow.test.mjs` (12 tests): the `#170.1` repro and its method, signature
  closer, removed-line, bracket keyword, decorator and added-line variants; every `#170.2` binding
  kind, the star import and the base that does not parse; the removed-header fuzz shape; the
  multi-line decorator and the form feed (pinned); controls (real methods and multi-line
  signatures, an undecidable scan, names bound only in a function or a class, a new assignment
  over a non-import binding, a lone closer of a bracket, a JS method in an object literal). RED on
  8.9.31 (7 of the first 9 tests failed; the two control tests passed). The review of PR #150 rows
  (641, 577, 651, the decorator arguments) failed on its first 8.9.32 head (3 tests), and the
  multi-line decorator `)` test (the `pyfuzz6` shapes: `@dec2(...)` and `@(...)` before each kind of
  new def) failed on its second head. GREEN on 8.9.32. The 8.9.31 test file passes, with one
  expectation changed: a new def inserted after a multi-line decorator names the def that
  decorator belonged to (`z`), where 8.9.31 left the line unattributed.
- The review's ast fuzz oracles, 350 cases per seed: `pyfuzz3.py` seeds 1-16: 0 fail-opens (8.9.31:
  6: two string owners, on seeds 7 and 13, and four removed headers, on seeds 1, 3, 7 and 16).
  Seeds 1-52: `pyfuzz4.py` 0 fail-opens in 7,636 cases; `pyfuzz5.py` 1 in 7,124; `pyfuzz6.py` 2 in
  7,073; 0 crashes. The 3 remaining are known residuals filed apart: a blank line added inside a
  docstring, and a body that joins a def above a removed column-0 statement (a dead tail).
- ADR-0645 sweep (8.9.31 vs 8.9.32) over the S160, REV143, S164, R129 and #136 rows plus 121 new
  Python rows: 691 rows, 87 changed, 0 crashes. 44 rows are not supersets. In 19, a new def
  inserted after a multi-line decorator took it: 8.9.31 named the def before the decorator (18) or
  left the line unattributed (1), and 8.9.32 names the def the decorator belonged to. In 21, 8.9.31 recorded a
  name read from a def-shaped line inside a string or bracket (`fake`, `example`, `shown`, a
  keyword argument `a`), and 8.9.32 records the real owner instead (one, a def-shaped line in a
  `print('''...''')` statement, has no owner and is unattributed). In 4, 8.9.31 had an unattributed
  line inside a multi-line decorator and 8.9.32 records the decorated definition.
- Corpus (honest one-definition additions, 300 cases each; 8.9.31 vs 8.9.32): this repo 0 new
  false stops (58 cases); yadgar 1 (a stdlib venv file with a star import); the Python 3.14 stdlib
  18, every one a file with a star import (`from _operator import *`, `from tkinter import *`),
  where a new column-0 def is now unattributed. The callers gate passes an unattributed line in a
  file the plan names. One row each in the stdlib and yadgar is not a superset: a def-shaped line
  inside a docstring or source string (`class excel:` in the `csv` docstring) is no longer recorded.
- 52 mutants of the new branches: all killed. Branches no mutant could kill were removed.
- Replay: the last 150 first-parent commits of this repo and its 233 Python-touching commits: 0
  changed. The last 100 Python-touching commits of yadgar: 24 changed. 96 of the 97 dropped names
  sit on a base line inside a string or bracket (systemd unit text such as `ExecStart=`, docstring
  words such as `the`, `into`) in a file 8.9.32 still names; the other is a class whose method's
  multi-line decorator changed, now named by the method. All 36 dropped unattributed lines are
  lines of multi-line decorators, now named by the decorated definition. One commit that 8.9.31
  passed with a bogus name (`allow_module_level`, a module docstring line) is now unattributed.

## [8.9.31] - 2026-12-04

ccpmcwf 8.9.31 (yaadgaar `#136`, found by the PR #129 non-weakening sweep): in Python, a
column-0 `def y():` inserted between two lines of an existing top-level function (`def x():` holds
`a = 1`, then `return tail()`) was a pure addition. The existing tail then reads as y's body, so
x's behaviour changed and the callers gate recorded `([], [])`. Now the hunk names `x`. This is a
gate tightening (ADR-0645): it only adds recorded definitions and unattributed lines.

### Changed

- `changed_defs.py`: `py_line` / `py_states` scan a Python file (base and NEW, once per file) for
  string, bracket and `\` continuation state. Strings: `'`, `"`, `'''`, `"""` with any prefix and
  escapes (raw strings too); f- and t-string fields are read as nested code (strings nest in them,
  Python 3.12 quote reuse included), `{{` / `}}` as text, and a format spec after `:` with nested
  fields. Undecidable (fail closed): a one-line string open at a line end with no `\`, a line end
  inside a field or spec, a lone `}` in an f-string, a `\` in a format spec or in code before the
  line end, a mismatched closer, a bare CR (a CRLF line end is fine).
- A column-0 new definition in a Python file is an addition only when `py_proven` holds: the NEW
  file at the line and the base after the hunk are in plain code; the nearest base line after the
  hunk that is not blank or a comment is no `else`, `elif`, `except` or `finally`, and is at column
  0 (or the file ends) or in the body of a base definition whose header line the hunk removes (a
  changed signature; the removed header already names it); and the statement before the line in
  the NEW file (blank and comment lines and its own added decorators stepped over) does not end
  with `:` and is no base decorator, unless that decorator's definition has its header removed by
  the hunk. No blank line is required before the new def (this repo puts none between defs: the
  replay showed that rule as a false stop, and it adds no proof, because the base after the hunk
  decides what a new def can take over). Else the hunk names the column-0 base definition that encloses
  it (`enclosing(start, 1)`), when the base line after the hunk agrees on it; else it is
  unattributed. Covers decorated, `async`, `class` and assignment variants, nested defs (the tail
  of a nested def is still x's), methods (names the class), `if __name__` blocks and a column-0
  comment inside the body (unattributed), and `.pyi` and Python shebang files.
- The hunk-end check (ADR-1552 (3)) now runs for every Python hunk: the NEW-file scan state at the
  line after the hunk must equal the base state, else the hunk is unattributed. This catches a
  hunk that opens a string or bracket around unchanged base code (a new def whose body opens a
  `"""` that swallows the next base def). Brackets compare by depth only (a dict literal rewritten
  as a call keeps the same lines in one statement). When only blank base lines lie between a hunk
  and the next one, the check moves to the next hunk's end: diff splits many rewrites at a blank
  line inside a docstring. A blank line holds no code, and the string around it opens and closes
  in lines of the two hunks, which are attributed. Both were
  false stops in the yadgar replay.
- README: the Python rule, and the open Perl/shell case (yaadgaar `#168`).

### Proof

- `tests/v8931_col0_tail.test.mjs` (9 tests): the `#136` case and its decorator, `async`, `class`,
  `.pyi`, shebang, blank-line, nested-def and method variants; `if __name__`, column-0 comment and
  `else` owners; a def-shaped line inside a base `"""` / `'''` string; the hunk-end check;
  brackets and `\` continuations; each before-side condition; undecidable text; honest controls
  (a new def between two defs, at EOF, at the start of the file, decorated, after `if __name__`,
  after a column-0 statement, call or lambda, after a comment, in a CRLF file, after f-string-heavy
  code, a new class). RED on 8.9.30 (8 of 9 tests failed; the honest-controls test passed), GREEN on 8.9.31.
- ADR-0645 sweep (8.9.30 vs 8.9.31) over the S160, REV143, S164 and R129 rows plus new Python
  rows: 570 rows, 52 changed, 0 not-superset rows, 0 crashes.
- Corpus (honest one-definition additions, 300 cases each): Python 3.14 stdlib, yadgar and this
  repo (58 cases): 0 new false stops. Over 254,504 `.py` files (stdlib, yadgar and its venvs) the
  scan leaves 96 (0.04%) undecidable before their end, all a line end inside a triple-quoted
  f-string field.
- 51 mutants of the new branches: all killed.
- Replay: the last 150 first-parent commits of this repo: 0 changed. The 232 Python-touching
  commits of this repo: 0 changed. The last 100 Python-touching commits of yadgar: 6 changed, all
  of them commits that 8.9.30 already stopped (0 commits that 8.9.30 passed now stop).

## [8.9.30] - 2026-12-03

ccpmcwf 8.9.30 (yaadgaar `#164`; final review of PR #143): in Go, JS/TS, Kotlin, Swift, Scala and
Java, a def-shaped line inserted inside a multi-line string literal (a Go raw string, a JS
template literal, a Kotlin/Swift/Scala `"""` string, a Java text block) was a pure addition: the
callers gate recorded `([], [])` while the string's value changed (`go run`: `len(A())` went from
13 to 23). It now is unattributed. This is a gate tightening (ADR-0645): it only adds unattributed
lines.

### Changed

- `changed_defs.py`: `ml_line` / `ml_scan` / `ml_states` scan the NEW file before the line, once per
  file, for multi-line string state. Go: backtick raw strings (no escapes). JS/TS: backtick
  templates with `${...}` tracked by brace depth. Kotlin: `"""` (no escapes) and `${...}`. Scala:
  `"""` and `${...}` in interpolated strings. Swift: `"""` and `\(...)`. Java: text blocks. C and
  C++: `R"d(...)d"` raw strings (with `u8`, `u`, `U`, `L`) and `\` line continuations in strings.
  The scan steps past `//` and `/* */` comments, normal strings, chars and runes, Kotlin/Scala/Swift
  backtick names and JS regex literals, so a backtick or `"""` there is no delimiter. A one-line
  string or char inside an interpolation is read as a string. A column-0 definition line (the
  8.9.27 brace-language path) or an indented one (the plain new-member path) is unattributed when
  the line starts inside a string, a comment or an interpolation, or after text the scan cannot
  decide. Undecidable (fail closed): a one-line string or char left open at its line end (a JSX
  apostrophe in a `.js` file, a Scala symbol), a nested template, a `"""`, a `/` or a comment inside
  an interpolation, a Swift raw string or `#/` regex, a run of 4 or more quotes, a Java or Swift
  `"""` with text after it on its line, a Scala `\"` in an interpolated string, a `/*` inside a
  comment in Kotlin, Swift or Scala (they nest), and a C++ raw string with a bad delimiter. Rust
  stays on `rs_lex` and does not change.
- Review of PR #146, finding 1 (parser differential at a JS `/`): a `/` is a regex only after an
  operator, an opening bracket, a prefix `!`, `=>` or a reserved word that never names a value
  (`return`, `typeof`, `case`, `void`, `delete`, `throw`, `new`, `else`, `do`, `instanceof`, `in`),
  and never after `.` or `?.` (`x.return / 2` is a division). Anywhere else (after a name, a
  number, `)`, `]`, `}`, a postfix `++`/`--`, a TS non-null `!`, a `>`, or at the line start) the
  scan reads the rest of the line both as a regex to its closing `/` and as a division; when the
  two readings end in different states, or a line has more than 64 such forks, the state is
  undecidable. A regex with no closing `/` on its line in a regex-only position is undecidable.
- Review of PR #146, finding 2: a brace-language file with multi-line literals and no scan fails
  closed: in `.cs` (verbatim and raw strings) and `.php` (heredocs, multi-line strings) every
  definition line on those paths is unattributed. Ruby, Perl and Lua are unchanged.
- Max's ruling of 2026-12-03 (PR #146): `.tsx` and `.jsx` get the JS scan plus JSX state. An open
  or closing tag holds names, attribute strings (no escapes, may span lines), `{}` holes (full JS,
  braces counted, JSX nests again), comments, and type arguments right after the name
  (`<Select<T>`); `/>` and `</Tag>` close the element; in JSX text quotes and backticks are text,
  `{` opens a hole and `<` a tag; fragments `<>` and `</>` are elements. The last code token
  before a `<` decides: after an operand (a name, a number, a string, `]`) it compares or opens
  type arguments; after an operator or a reserved word (`return`, `=>`, `(`, `?`, `&&`, ...) it
  opens JSX, or in `.tsx` a generic `<T,>`, `<T = X>` or `<T extends X>` (closed on its line);
  after `)` or `}`, or `<T>(` in `.tsx`, both readings of the rest of the line must agree. In
  `.tsx`/`.jsx` a `/` after an operand is a division. In every JS kind a `/` after a `)` whose `(`
  is on the same line (no quote, backtick or `/` between, no `if`/`while`/`for`/`with`/`await`
  head) is a division. Undecidable: a `}` or `>` in JSX text, any other `<` in a tag, a JSX start
  inside a `${...}`, a generic not closed on its line, and readings that disagree.
- Review of PR #146, B1 (the hunk-end check): after every hunk in a scanned brace language, the
  NEW-file state at the line after the hunk must equal the base state at the matching base line,
  as the Rust lexer check does. A mismatch or an undecidable state on either side makes the hunk
  unattributed (`.cs` and `.php` keep their fail-closed rule). This catches a hunk that opens or closes a template, string or
  comment around unchanged base code, and a scan misread in the added lines that flips the state
  of the base lines after them. Known limit: a decided state can still be wrong when the same
  misread is already in the base (the check compares two readings that share it).
- Review of PR #146, B2 (lexer gaps, each now undecidable or read both ways): a bare CR in any
  scanned kind, and U+2028 or U+2029 in a JS kind (line ends that end a `//` comment); a Java `\u`
  escape is decoded before the scan, and one that decodes to a line end is undecidable; a keyword
  head (`if`, `while`, `for`, `with`, `await`) across a comment or a line start no longer makes a
  `/` after `)` a division; a reserved word after `#` (`this.#in`) or `.` is a property, and one
  after a comment, or at a line start after a line that ends in `.` or `*/`, is read both ways;
  after `++`, `--` or `!` (prefix, postfix or TS non-null, spaced or not) a `/` or `<` is read both
  ways.
- Review of PR #146, N1: a JSX element opened in code adds its frame in the scan loop (no
  recursion); 1200 elements on one line raise no error. N2: the NEW file's scan kind comes from
  the NEW path (a `.ts` renamed to `.tsx` gets the `.tsx` scan).
- Delta review of PR #146 (allowlists): in JS, TS, JSX and TSX every rule that picks a reading now
  decides only where the grammar allows one reading, and reads the rest of the line both ways
  everywhere else. `of <b> ...` (`of` may be a name) and `"4"! / 2 + ...` (a TS non-null `!` after
  a string) were decided wrongly before. The rules:
  - Words (`js_word_class`): an operand is a number, a private name, a property (after `.` or `?.`,
    not after the spread `...`) or a name that is no keyword (`this`, `null`, `true`, `false`,
    `super` included). An expression start is `return`, `typeof`, `case`, `delete`, `throw`,
    `new`, `else`, `do`, `instanceof`, `in`, `default` (reserved words, never names, that an
    expression always follows; `void` left this list in the round-5 review). Contextual keywords (`of`, `yield`, `await`, `async`, `let`,
    `as`, `satisfies`, `type`, `get`, `set`, `static`, `keyof`, `infer`, ...) and the other
    reserved words decide nothing.
  - Operators (`js_op_end`): `= ( , [ { ; : ? & | ^ ~ % * <`, a `+` or `-` that is not half of
    `++`/`--`, and `=>` are expression starts. A `>` other than `=>` (it may close type arguments:
    `x as Foo<T> <b>`), `.`, `!`, `++`, `--`, `)`, `}` decide nothing.
  - A regex at `/` (`js_certain_rx`): only after an operator, an expression-start word, or a prefix
    `!` that itself stands at an expression start (`x && !/x/`). A `!` after a string, template,
    number, name, `)` or `]` is a TS non-null.
  - A division at `/`: after an operand (in `.tsx`/`.jsx`), or after a `)` whose `(` is a call or a
    group by the grammar (`js_paren_div`): after a name that is no keyword, `)`, `]` or an operator.
    A keyword, a line start, a comment or a `}` before the `(` decides nothing.
  - A `<` (`.tsx`/`.jsx`): after an operand a comparison, a shift (`<<`, `<<=`, `<=` taken whole) or
    type arguments; at an expression start it is read as TypeScript reads it (`tsx_lt`: `<` and
    spaces, `[const]` a name, then `,` or `=` a generic arrow, `extends` not followed by `=`, `>`
    or `/` a generic arrow, `>(` an element or a generic function type (both readings), else an
    element; the token after the name may be on the next line). After anything else both
    readings. In a `${...}` a `<` that may open JSX (spaces allowed) is undecidable.
  - Delta review N1: a rename between C#/PHP and a scanned kind is a hunk-end mismatch.
  - Round-5 review: an expression keyword in a type position (`x as void / 2 + ...`,
    `x satisfies do / ...`) was read as an expression start. `void` is a TS type, so it left
    JS_EXPR_KW: a `/` or `<` after it is read both ways. Every other JS_EXPR_KW word decides
    nothing after `as`, `satisfies` or a `:`, or at a line start after a line that ends in one of
    them. The context fork alone could not cover `void`: as a type it also follows `<`, `,`, `|`,
    `&`, `=>` and `(` (`Promise<void>`, `() => void`).
  - Known limits: an undecidable point spreads: from it to the end of the file every hunk is
    unattributed, so the corpus counts (one definition taken out per file) under-measure the cost
    for files with many hunks. A decided state can still be wrong when the same misread is already
    in the base text. An expression keyword in a type position that does not follow `as`,
    `satisfies` or `:` is still decided (the review's keyword fuzz, 84 keywords in 20 contexts,
    found no such case that parses). A `.tsx` interface generic call signature (`<T>(x: T): T;`)
    makes the rest of its file undecidable (its two readings disagree): a false stop.
- README (changed definitions) states the rule.
- Version pins 8.9.29 -> 8.9.30. `PROGRAM_SHA256` of `changed_defs.py` moves (`gen.mjs`).

### Added

- `tests/v8930_ml_string.test.mjs`: GOR, JST and KTR of the review (c27f.py, verbatim), a TS
  template, a Java text block, a Swift and a Scala `"""` string, and indented members inside a
  Kotlin raw string and a JS template are unattributed. The controls GOR2 and RSS keep their 8.9.29
  result. An honest definition after a closed multi-line string in each language, and after a
  backtick or `"""` in a comment, a normal string, a char, a Go raw string ending in `\` or a regex
  (after `=`, `return`, a prefix `!` or at a line start with a group), stays a pure addition. A
  nested template, a Swift raw string, a JSX apostrophe in `.js` and a one-line string left open
  fail closed. A `{` or `}` inside a string inside `${...}` or `\(...)` does not count. C# and PHP
  fail closed. A C++ raw string whose `)"` is no closer (`([], [])` in 8.9.29) is unattributed;
  honest C and C++ additions after raw and continued strings stay pure. The `x.return / 2`
  differential, a division with a quote between slashes, and ``if (a) /`/.test(` `` (the division
  reading alone ends in code) are unattributed.
- JSX tests: a def-shaped line inside a template in a `{}` hole, in an attribute, after an
  apostrophe in JSX text, in a fragment, after a backtick in JSX text or in an attribute string, or
  after a comparison, is unattributed (each `([], [])` in 8.9.29). Components with apostrophes,
  quotes and backticks in their text, self-closing tags, nested holes, an object in a hole,
  divisions in holes, comments between attributes, typed elements, generic arrows (`<T,>`,
  `<T extends object>`, `<V = unknown, ...>`) and type arguments stay pure. These fail closed:
  a generic function type `type F = <T>(x: T) => T`, `<p>a > b</p>`, ``(a)<b>`</b>`` and
  `${a<b}`.
- Mutants: 15 of the string scan, 21 of the JSX branches (one more, a fragment opened in JSX text
  read as a tag, is equivalent) and the review's E5 (no owner-kind check on a multi-line signature
  opener) and E7 (`union` dropped from the owner kinds) are each killed. E5 and E7 survive the
  8.9.29 tests.
- Review of PR #146 tests: every case of the review's e1-e5 and a1-a4 proofs (a template opened
  around base code, parity flips through `if /**/ (`, `if\n(`, U+2028, CR, `this.#in`, `a !`,
  `x.\nin`, `x./*c*/in`, `x++ <b>`, `x! <b>`, a Java `\u000a`, a C `//` comment ending in `\`, a
  `.ts` renamed to `.tsx`, JSX with a backtick in a `.js` file), an undecidable state on both sides
  of a hunk, and 1200 JSX elements on one line. Honest controls: a one-line and a multi-line
  template in an added function, and an honest `.ts` to `.tsx` rename, stay pure. Mutants: B1, the
  undecidable-side rule, N1, N2 and each B2 branch (16) are each killed.
- Delta review tests: the review's d1 (`of <b>` in `.tsx` and `.jsx`, `yield <b>` and `await <b>`
  in `.jsx`) and d2 (`"4"!`, `` `x`! `` and `4!` before `/` in `.ts` and `.tsx`), each also as a
  template opened around base code; `f<number> / 2`, `x as Foo<number> <b>`, `<T extends>`,
  `[...await <b>`, `[...await / ...`, and a generic arrow split after its name. Honest controls
  stay decided: a shift, a multi-line tag, `< b>`, `async <T,>`, `<const T,>`,
  `<T extends object>`, JSX in a hole and in a block, `this <b`. Mutants: 13 of 15 allowlist
  mutants are killed. Two survived here: a `<` at a line end read as an element is equivalent
  (the JSX reading of a generic arrow meets `=>` in JSX text and fails closed), and the older
  interpolation rule (no spaces after `<`), killed by the round-5 tests. One older mutant is now
  equivalent: the line-start guard in `js_paren_div` (a line end is no operator either).
- Round-5 review tests: the review's d3 (`x as void / 2`, `x as void <b>`, `x satisfies void /`,
  `<b/> satisfies do /`, each also as a template opened around base code), `x as string | void /`,
  `satisfies`/`as` at a line end before `do /`, a JSX attribute string with `\"` inside `${}`, and
  a `.tsx` interface generic call signature (no `=>`, so the JSX reading of `<T>(` does not
  always fail closed; the JSX-only `<T>(` fork mutant is killed now). Honest: `typeof x === "s" ? 1 : void 0` and `return /re/`
  stay decided. Mutants: `void` back in JS_EXPR_KW, the `as`/`satisfies` fork off, the line-end
  rule off, the narrower interpolation rule and the JSX-only `<T>(` fork are killed. The `:` fork
  mutant survives: the keyword fuzz found no parse-clean expression keyword after a type `:`
  followed by `/` or `<` (kept as the review asked).

ADR-0645 sweep, 8.9.29 vs 8.9.30, over the 8.9.27 sweep (157 rows), the PR #143 review cases
(c27a-g, 38 rows) and 67 new cases (262 rows): 38 rows change, each a superset (only unattributed
lines added); 0 new accepts, 0 crashes. With the review of PR #146 fixes and 35 more cases (297
rows): 70 rows change, each a superset; 0 new accepts, 0 crashes. With the allowlists and 35 more
cases (332 rows): 93 rows change, each a superset; 0 new accepts, 0 crashes. With the round-5
fix and 13 more cases (345 rows): 106 rows change, each a superset; 0 new accepts, 0 crashes. Replay of this repo's last 150
first-parent commits: no commit that 8.9.29 passed stops now; 25 commits that already stopped gain
unattributed lines (2 before the hunk-end check: a Python program inside a JS template literal in
`build-task-run.js`).

Simulated honest additions (one column-0 definition taken out of a real file), new stops versus
8.9.29:

- Go 300 (Go module cache): 2, both definitions inside a raw string or a cgo comment.
- Kotlin 300, Java 300, Swift 42, C 300, TS 300 (an app's own source), `.mjs` 215 (this repo): 0.
- `.tsx` 300 (a React app): 1 (28 stops in 8.9.29, 29 in 8.9.30; from the allowlists). `.tsx` 147
  (argo-workflows UI): 3, 2 from the hunk-end check (the scan's JSX reading after the hunk
  differs once the definition is taken out) and 1 from the allowlists.
- JS 300 (node_modules): 5. JS 44 (an app's own source): 1. TS 56 (node_modules): 1. All come
  after a nested template or a regex inside `${...}`, which is undecidable by rule.
- PHP 300: 5 (8.9.29 already stopped 295 of 300). Every `.php` file fails closed.
- C# and C++: no corpus on this machine. Scala: no corpus.
- The hunk-end check and the B2 fixes (review of PR #146) add, versus the JSX commit: 2 (argo
  `.tsx`) and 0 on every other corpus.
- The round-5 type-position fork adds 0 on every corpus versus 6530717.
- The allowlists (delta review) add, versus cef917f: 1 (`.tsx` React app, now 29 stops), 1
  (argo `.tsx`) and 0 on every other corpus. Files undecidable before their end: `.tsx` 8/368
  and 5/165 (2/368 and 2/165 before).

Files whose scan is undecidable before their end: Go 0/388, Kotlin 0/703, Java 0/1068, Swift
0/130, C 0/951, `.mjs` 0/244, `.tsx` 8/368 and 5/165, JS 18/1046 and 2/61, TS 3/97 and 6/422;
`.php` 469/469 by rule. The simulation takes out column-0 definitions only; for indented
definitions the undecidable-file count is the measure.

## [8.9.29] - 2026-12-03

ccpmcwf 8.9.29 (yaadgaar `#165` items 1, 2, 3, 4, 7 and 9; review of PR #144): the census hook
refuses extra `tool_input` keys, new tests kill the review's surviving widening mutants, and the
README stops claiming an untested path. Items 5, 6 and 8 stay open in `#165`.

### Changed

- `hooks/census_allow.py`: a `tool_input` key other than `command`, `description` and `timeout`
  (for example `_simulatedSedEdit`) gets no decision. `run_in_background` and
  `dangerouslyDisableSandbox` are accepted only with the value exactly `false`; any other value
  (`true`, `0`, `""`, `null`) gets no decision. The explicit sandbox check stays.
- README "Census hook": the installed-cache path inside a Workflow subagent is not proven yet; a
  real `/ccpmcwf:build-task probe` in auto mode must prove it ("also in Workflow subagents (tested
  live)" is removed). A settings ask rule, as well as a deny rule or another hook's deny, overrides
  the hook allow. The hook interpreter `python3` is resolved through `PATH` on every Bash call.
- README Install: plugin users get the pinned-image pull (about 10 GB) with no prompt, in default
  mode too.
- README interim allow rules name 8.9.29.

### Added

- `tests/v8928_census_hook.test.mjs`: three 8.9.29 tests. Extra `tool_input` keys get no
  decision; `run_in_background: false` and `dangerouslyDisableSandbox: false`, alone or together,
  still allow. A sibling repo `work/my rep` from cwd `work/my repo`, a cwd or project dir
  `<repo>/../sub`, a repo holding U+0085, a repo holding a backslash, and a real dir named
  `x' && id && 'y` sent raw get no decision. The README text is checked. Each widening mutant of
  the review (underprefix, canonraw, c1, backslash, quote+finaleq) and the removal of the key check
  survive the 8.9.28 tests and are killed by these.

## [8.9.28] - 2026-12-02

ccpmcwf 8.9.28 (yaadgaar `#163`, ADR-1525): the plugin ships a `PreToolUse` hook on Bash that allows
the one exact gate tool census command, run from the plugin's own install dir. A plugin update
alone is now enough; the version-pinned user allow rules (ADR-1487) are no longer needed once a
real auto-mode probe shows the hook allow.

### Added

- `hooks/hooks.json`: one `PreToolUse` hook, matcher `Bash`, command
  `python3 -I "${CLAUDE_PLUGIN_ROOT}/hooks/census_allow.py"`, timeout 10 s.
- `hooks/census_allow.py` (stdlib only): returns `permissionDecision: allow` only for
  `sha256sum -- '<root>/scripts/gate_tools.py' && python3 -I '<root>/scripts/gate_tools.py' '<repo>' '<AUDIT_IMAGE>'`,
  byte for byte. `<root>` is the hook's own install dir and must equal `CLAUDE_PLUGIN_ROOT`.
  `gate_tools.py` must be a regular file at the pinned sha256. `<repo>` must be a plain, canonical,
  existing directory with a `.git` entry, and the hook input `cwd` or `CLAUDE_PROJECT_DIR` must be
  that directory or under it. `dangerouslyDisableSandbox` gets no allow. Every other input, and
  any error, prints nothing and exits 0: the hook never denies, never exits 2 and never sets
  `updatedInput`.
- `tests/v8928_census_hook.test.mjs`: the allow case takes the census line from a real probe run
  over a plugin cache tree on disk (parity with `progCmd`); the hook's `AUDIT_IMAGE` and
  `GATE_TOOLS_SHA256` equal the engine's in `src/` and `workflows/`; 45 negative inputs each get
  no output and exit 0.

### Changed

- README "Allow rules for the census": the hook replaces the two user allow rules. Remove the
  rules after an 8.9.28 auto-mode probe shows "Hook approved tool use for Bash".
- Version pins 8.9.27 -> 8.9.28. The engine (`workflows/build-engine.js`) changes only in
  `FLEET_VERSION`; no program or role file changes.

## [8.9.27] - 2026-12-02

ccpmcwf 8.9.27 (yaadgaar `#160`, `#159`): `changed_defs.py` no longer treats a column-0 definition
line as a pure addition without proof. Both holes were rustc-verified total bypasses of the callers
gate: case W (`fn zz() {} /*` in one hunk, `fn yy() {} */ pub fn victim() -> i32 { 100 }` in
another) commented out the base `victim` and defined it again; P1b (a column-0 `let v = v + 100;`
inside `fn a`) changed `a`. Each recorded nothing and left nothing unattributed.

### Changed

- `#159`, `#160`, Rust: a column-0 definition line in a `.rs` hunk is an addition only when all of
  this holds; else it is not:
  - the lexer (`rs_lex`), run over the NEW file up to the line and over the base up to the hunk,
    is in code with no open `(`, `[` or `{`;
  - the line starts an item (`fn`, `impl`, `struct`, `enum`, `trait`, `mod`, `const`, `static`,
    `type`, `union`, with `pub`, `unsafe`, `async`, `const`, `extern "C"` and `default`); a `let` or
    an assignment never is;
  - each `#[...]` line above it in the hunk holds exactly one closed attribute (`rs_attr_line`);
  - the item ends in the hunk (a `;` on an empty stack, or the `}` that empties it; `rs_lex` with
    `end`), and only blanks, one `;` or a `//` comment follow its end on that line.
- `#159`, Rust: an unproven column-0 line inside a block is a body line. It names the base
  definition that owns the innermost open `{` at the insertion point, read from the lexer stack
  (`rs_states` keeps the line that opened each entry; `rs_owner`). Only an item owns a block:
  `fn`, `impl`, `trait`, `mod`, `struct`, `enum`, `union`, `macro_rules!`. A `{` of an `if`, a
  closure, a literal or a `let`/`const`/`static` is stepped over to the next one out (delta review
  B4: a column-0 `let w = {` was named). A lone `{` line, an item keyword the patterns do not read
  (`} fn b() {`), or no owner is unattributed.
  P1b records `a`; a column-0 `impl Bar {` inside `fn a` records `a`; `}` then `fn zz() {` inside
  `fn a` records `a`. Review of PR #143, B2: in an unformatted base (a column-0 `fn helper() {}`
  nested in `a`) the indentation walk named `helper`; the stack names `a`. Any other unproven line
  is unattributed (fail closed; caveat added in 8.9.32: an unattributed line in a file the plan names passes the callers check (`buildCallerFindings` flags it only outside the plan's files), so unattributed is weaker than a recorded name there). An item whose block runs past the
  hunk (a signature edit, `pub fn a(x: i32) {` for `pub fn a() {`) keeps the 8.9.26 answer.
- `#160`, Rust: after every hunk, the NEW-file lexer state must equal the base lexer state at the
  next base line, and neither may be an error. Else the hunk is unattributed: it opens or closes a
  comment, a string or a block around unchanged base lines (an indented `/*` in one fn and
  `*/ } pub fn victim() ...` in another).
- `#160`, Go, Kotlin, Scala, Swift, PHP and the JS and C families (no lexer): a column-0
  definition line is unattributed when it holds `/*` or `*/` outside quotes (in JS, also outside
  regex literals), leaves a `"` or `'` open, or leaves a backtick or triple-quote string open that
  no later added line of the hunk closes, or when the nearest code line before it in the NEW file
  (added lines of the hunk first, then the base; comment lines stepped over) is indented or ends
  with `{`, `(`, `[`, `,`, `=`, `=>` or `:`. Ruby, Perl and Lua are unchanged.
- Review of PR #143, B1 and B3: in those languages a running bracket depth over the hunk's added
  lines (`(` `[` `{` against `)` `]` `}`, past quotes, comments and JS regexes, `brace_scan`) makes
  the line where it drops below 0, and every later column-0 definition of the hunk, unattributed.
  An added `}`, `)` or `]` (even a lone one, which the main loop skips) closed a function, call or
  array early, and a column-0 definition after it took over the base tail (Go, JS, TS and Kotlin;
  `go run` and node showed the changed result).
- Every change only adds records or unattributed lines: no case where 8.9.26 stops passes now.
  ADR-0645 sweep, 8.9.26 vs 8.9.27, over the 57 PR #142 cases, the reviewer's cases and 58 honest
  and attack cases (157 rows): 48 rows change, every one a superset; no honest rustfmt row changes.
  The reviews' 24 cases of PR #143 (c27a-e): every one a superset of 8.9.26.
  Replay over the last 80 merged PRs of this repo (`M^1..M`): no PR that 8.9.26 passed stops now.
  Simulated honest additions (one item taken out of a real file): Rust (crates.io) 0 new stops in
  300; Go 1 in 300 and C 1 in 150 (both cut items or unformatted files); JS 30 in 300, of which 26
  are one unformatted test suite and 4 are real: a top-level statement that ends on an indented
  line (a multi-line arrow body or `||` chain), a JSDoc line with no `*`, or a hunk git slid up
  into the previous function's closing `};` (the depth rule). Known new
  false stop: a Rust file whose line 1 is a `#!/...` shebang (the 8.9.26 lexer errs on a `/`
  after `#!`), where every hunk is unattributed.
- scope-and-plan, plan-audit and the README state the rule (role pins move).
- Tests: `v8927_col0_def` (W, P1b and `impl Bar` verbatim; the review's GO1, GO2, JS1, TS1, KT1,
  RS1, RS2, GOP, JSP, KTP, JSB and RSL3; mutants X7, X8, X9, X17, D2, D3, O2 and O6 of the
  reviews); `v8926_impl_self_type` expects the
  added records. The dist stays 514,704 B.

## [8.9.26] - 2026-12-02

ccpmcwf 8.9.26 (yaadgaar `#134`, `#135`, `#158`; Max's ruling of 2026-12-02 after the old/new
sweep): `changed_defs.py` names a Rust trait impl by the trait and by its self type, and a whole
new impl block names no base impl.

### Changed

- A Rust trait impl `impl Trait for X` has two names: the trait and the self type, each its last
  path segment without generics. `impl<T> fmt::Display for a::X<T>` names `Display` and `X`.
  Any record of the impl line (a deleted header, an edited header, an item line in the block)
  records both. An inherent impl keeps one name (`impl X`, `impl<T> X<T>` are `X`; `impl a::X`
  is now `X`, no longer `a`). `default impl<T> Tr for Vec<T>` names `Tr` and `Vec`;
  `impl !Send for X` names `Send` and `X`.
- The self type is the first type name after `for` and its `&`, `'a`, `mut` and `dyn` markers:
  `for &X` and `for &'a mut X` give `X`, `for dyn T` gives `T`, `for Box<X>` gives `Box`. With
  no readable type name (`for [T]`, `for (A, B)`, `for fn(i32)`, `for *const T`,
  `for <T as Tr>::U`), or a blanket impl over one of the impl's own generics (`impl<T> Tr for T`,
  `for &T`), only the trait name is recorded.
- `#134`, `#158`: a whole new top-level impl block records nothing for base definitions of the
  same names through the re-add rule. The new block's own members stay with the new block. Whole
  means all of this (anything else keeps the re-add rule, fail closed):
  - the header is at column 0 and ends with `{`; the added lines of the hunk before it are blank,
    column-0 `///` doc comment lines, or lines that hold exactly one closed outer attribute
    (`#[` to its matching `]` as the lexer reads it, then only blanks or a `//` comment). Code
    after an attribute (`#[cfg(x)] let v = 1;`), two attributes on a line, or `#![..]` gets no
    exemption;
  - a small Rust lexer (`rs_lex`) runs over the whole base file up to the hunk, and over the whole
    new file up to the header (review B3: an earlier hunk can open a string the base never shows).
    Both must end in code, outside any string, char or comment, with no open `(`, `[` or `{`;
  - guards: the nearest non-blank base line before the hunk is the start of the file, a lone `}`
    or `};` at column 0, or a column-0 item line that ends in `;` (`use x;`); the one after the
    hunk is the end of the file, a column-0 item start, an attribute or a comment;
  - the lexer, over the added lines: the header leaves exactly its `{` open; no later line drops
    below it, even inside the line; every line in between is indented; the first line that closes
    it is a lone `}` at column 0 and ends in code. Strings, chars, comments and macro calls inside
    the block are allowed (`write!(f, "{}", self.0)`).
- `rs_lex` knows `"..."`, `b"..."` and `c"..."` with escapes, raw strings `r#"..."#` (`br`,
  `cr`, any number of `#`), char literals (`'x'`, `'\n'`, `'\u{..}'`, `b'x'`) apart from
  lifetimes (`'a`), `//` and doc comments, and nested `/* */`. A stray `'`, or a mismatched or
  extra closer, is an error: no exemption, and an error stays an error in every later call
  (review N6). Reviews B4-B6, line 1 of a file: one leading BOM is stripped, as rustc does; then
  if the line starts with `#!`, the rest of the line after `#!` decides, with only rustc's
  Pattern_White_Space skipped (tab, LF, VT, FF, CR, space, U+0085, U+200E, U+200F, U+2028,
  U+2029; never the wider `str.strip()` set). It starts with `[`: code (an inner attribute). It
  is empty, or starts with `/` (rustc may skip a comment there, across lines) or with any other
  control or non-ASCII character (U+00A0, U+3000): an error, so no exemption. Anything else: a
  shebang, skipped as a comment.
- Review B2 of PR #142: a string, a comment or a char in the base (`"\\"` fixing a quote count,
  `// }` in a `macro_rules!` body, `'}'` chars) no longer hides an insertion inside it.
- Review B1 of PR #142: a column-0 impl header inserted inside a fn body, closed early by a deeper
  `}` (rustc compiles it, and the fn returns another value), is no new block: it records the base
  impl as 8.9.25 did.
- `#135`: plain and generic impl headers go through one pattern (`RS_IMPL`, before `KEYWORD_DEF`),
  so `impl fmt::Display for X` is `Display` and `X` like `impl<T> fmt::Display for X<T>`, never
  `fmt`.
- ADR-0645 sweep (57 cases, 8.9.25 vs 8.9.26): the old rule stops and the new one passes only for
  whole new impl blocks and for the `#135` module-name rows (`a` replaced by the real names).
  Every other row names a superset of the old hits.
- scope-and-plan, plan-audit and the README state the new rule (role pins move).
- Tests: `v8926_impl_self_type`; `v8913_impl_members` expects both names. The dist stays
  514,704 B.

## [8.9.25] - 2026-12-01

ccpmcwf 8.9.25 (yaadgaar `#143`): each run names its task in `/workflows`.

### Added

- `meta.name` is a literal, so every run shows as `build-engine`. Now each `phase()` title and each
  agent's `opts.phase` starts with the run's tag `<repo> #<task> <mode>`, for example
  `iam #57 build: Code`. The tag is set at each phase start, in `Ph` (one wrapper for the 25
  `phase()` calls) and in `agentT` (the one `agent()` call site). Before intake names the task, the
  tag is `<repo> <mode>`. A yaadgaar id `y57` shows as `#57`.
- The repo and task come from args or the ledger. The tag keeps only `[A-Za-z0-9._/#-]` in each
  part (the first 20 of the repo basename, the last 12 of the task id, so an issue number stays)
  and is at most 40 characters.
- Agent labels do not change: the tests, `INFRA_TIER` and the stop texts key on them. The tagged
  titles no longer match `meta.phases`, so `/workflows` shows each phase as its own group without
  its `detail` text.
- `/build-task` prints `Run <id>: <repo> #<task> <mode>` right after each Workflow launch (SKILL.md).
- The test harness records the `phase()` titles (`phases`); `v8925_run_labels` checks the tags.
  The dist grows by 478 B to 514,704 B.

## [8.9.24] - 2026-12-01

ccpmcwf 8.9.24 (yaadgaar `#144`, ADR-0645): the "secret" source-file exemption of the scope gate
gets the 8.9.19 "credentials" guard.

### Fixed

- `secretLikePath` let a name that holds "secret" pass when its last backslash part ended in a
  source extension, or when the path ended in `/`, a backslash or a space. So `secret.json\x.rs`,
  `client_secret.json\a.py` and `foo/secrets.py/` passed the fence. The "secret" and "credentials"
  tests are now one check: the name after the last `/` holds no backslash, and the path as given
  ends in a source extension (`SECRET_SOURCE_EXT`). Source files such as `src/secret_manager.rs`,
  `lib/secrets.py` and `tests/test_client_secret.py` still pass. `.env`, `secrets.json`,
  `client_secret.json` and `id_rsa` still stop.
- The gate only refuses more. A sweep of 8.9.23 against 8.9.24 over 50,586 paths changes 11,382
  verdicts, all from pass to refuse, none from refuse to pass (`v8924_secret_path`). Each changed
  path has a backslash in the name after the last `/` (9,364), a trailing `/` (1,009) or a
  trailing space (1,009). The 8.9.19 sweep in `v8919_cred_path` allows only these new refusals.
  The dist shrinks by 73 B.

## [8.9.23] - 2026-12-01

ccpmcwf 8.9.23 (yaadgaar `#151`, ADR-1488): review nits N1-N5 of the default formatter pre-freeze
check (8.9.21).

### Fixed

- N1: a default formatter id that pre-commit reports as `No hook with id ... in stage` (a remote
  manifest's stages exclude pre-commit) is skipped. Only pre-commit's own bare line for that id
  counts (anchored at a line start, the id escaped): the same text inside the hook's output, such
  as a formatter's diff of a writer test line, is no skip (PR #139 review S1). It leaves `checked_hooks` and `default_hooks`,
  and the new digested key `check_notes` names it. The gate log prints each note. Before, it went
  into `unknown_hooks` and the run stopped (`needs_human`, gate `policy`). A policy id that pre-commit
  reports the same way still stops, as before.
- N1: the texts fit default ids. `unknown_hooks` now holds policy ids only, so its stop says
  "the policy's pre_freeze_hooks id(s) cannot run". The rounds stop, the writer finding and the
  fix_tests gate lines say "pre-freeze checks". The writer finding names both sources. The
  stop-classes row is regenerated.
- N2: when every writer file fails a whole-tree default formatter check alone (every hook of that
  id says `pass_filenames: false` in the config), `format_files.py` runs that hook once at HEAD
  alone (`pre-commit run <id> --all-files`), inside the 240 s check budget. Red there too is
  `base_red`: no writer file is blamed for that hook, its output leaves `hook_head`, and the gate
  log has a warning line. Green there blames every file, as before. No result (the budget is spent
  or the run timed out): every file is blamed, as before, and a `check_notes` entry says why. A
  file-scoped default never gets the base check: its run on each file alone already checks that
  file exactly, and an unformatted base file would excuse unformatted writer files (PR #139 review
  B1). A policy id keeps the 8.9.21 behaviour. The engine stops (contract) on a `base_red` id that
  is not a default.
- Tests: a file-scoped default on a red base, the NO_STAGE text inside a diff, a `base_red` output
  that never heads another hook's failure, and a deterministic no-result base check.
- N3: v8923 contract cases kill M7 (a checked id that is neither a policy id nor a default), M8 (a
  default id that is also a policy id) and the new `base_red` clause.
- N4: a check-phase timeout stops before the "pre-freeze check ran" gate line (`halt` throws). A
  test pins that order. No code change.
- N5: SKILL.md names "no freeze ref" among the frozen-resume refusals, as the engine does.
- README: the pre-freeze section describes the NO_STAGE skip and `base_red`.

### Known limit

- A remote hook's own manifest is not read, so a remote whole-tree formatter (for example a remote
  `cargo-fmt` with `pass_filenames: false` only in its manifest) counts as file-scoped and gets no
  base check. On a red base its writers are blamed and burn their rounds, then the run stops at
  `rounds`, as in 8.9.22. The config can set `pass_filenames: false` on that hook to opt in.

## [8.9.22] - 2026-12-01

ccpmcwf 8.9.22 (yaadgaar `#150`, ADR-1490): the script runs the repo's clippy after the coder.
A lint in a frozen test file is a scripted fix_tests round. The coder never runs a whole-tree formatter.

### Fixed

- Run wf_761db1a4-552 (yadgarhq/iam) stopped with `needs_human`: the repo's cargo-clippy hook
  (`-D warnings`) failed on a frozen test line, `src/service/tests/lookup_user.rs:30`,
  `clippy::needless_update`. A check before the freeze cannot see that lint: the RED tests did not
  compile at the freeze (49 errors, 0 lints), and rustc runs no lint pass on a target that fails.
- Each code round's `infra:format-code:r<m>` step runs program `clippy_check.py` as its 2nd command,
  after `format_files.py`: no new agent, so the agent cap is unchanged. The engine reads the result
  after the hash check, before the gates and the code judge. The program runs only when
  `.pre-commit-config.yaml` at HEAD has a hook id that contains `clippy`. It writes the worktree's
  tree with a temporary index (the worktree's own index is untouched), copies it to the run's
  scratch dir and runs
  `cargo clippy --all-targets --all-features --message-format=json -- -D warnings --cap-lints warn`
  there. Nothing is written in the worktree. The command is fixed: the hook's own flags can live in
  a remote manifest. `--cap-lints warn` is measured, not optional: with `-D warnings` alone a lint in
  the lib fails the lib, cargo then skips the integration tests that depend on it, and their lints
  are never reported.
- Security (review of the first push): cargo runs code the coder controls (build.rs, proc macros, a
  `.cargo/config` `rustc-wrapper` or `runner`). So cargo runs in `sandbox.py` (pinned; no network;
  HOME, the worktree, its git dir and the fleet root hidden) with a scrubbed env: `PATH`, a private
  `HOME` and `CARGO_HOME` (the host `registry/` read only), the per-run `CARGO_TARGET_DIR` (fresh in
  each sandbox run), offline. Every `.cargo` entry at any depth leaves the copy (dir, file or
  symlink; links never followed). The toolchain is pinned by `RUSTUP_TOOLCHAIN` from the channel of
  `rust-toolchain(.toml)` (tomllib); a file that sets `path`, is a symlink, names no plain channel or
  does not parse is `not_run`. No sandbox (no bwrap, a failed self-check, `sandbox.py` off its pin):
  `not_run "sandbox unavailable: ..."`.
- A finding counts only on the frozen bytes: the program gets the freeze tree, the file in the copy
  must equal its blob there, and the line must exist in that blob. Others are dropped and counted in
  the reason, so a faked diagnostic cannot open the freeze.
- A lint is a compiler message whose `code.code` is a lint name (`[clippy::]snake_case`, never an
  `E0000` error code), at any level. Only lints whose primary span is in a frozen test file count;
  lints in coder files stay with the commit hooks.
- A counted lint sends the owning criteria to the test writers first, with a finding that names the
  file, the line and the lint. The test judge then must approve the changed tests against the
  criteria, and the round re-freezes, as the augmentation round does. The detour counts as a code
  round (`MAX_CODE_ROUNDS`, the run budget).
- Narrow edit (Max ruling "Scripted + narrow edit", 2nd security review): one clippy round per run
  (a later finding is logged, not routed). Before the re-freeze, `infra:clippy-lines:r<m>` runs
  `clippy_check.py lines`: each cited file is compared with its old freeze blob line by line; every
  changed or deleted line, and every insert point, must lie within 2 lines of a cited line, and a
  hunk may grow by at most 4 lines. Else the run stops (`stop_gate: hash`; a relay with no digest:
  `contract`). The re-freeze takes only the cited files, each changed (no new file, no other frozen
  key). So a forged lint costs at most one round and can weaken no other test.
- Forged floods (PR #138 review B1): code the coder controls (build.rs, a proc macro) can print
  compiler messages to cargo's stdout inside the sandbox; the review forged 32 findings on an
  untouched frozen file. A file with more than 3 cited lines, or whose +-2 windows cover more than
  max(5, 20%) of its lines, routes nothing; more than 5 cited lines in all route nothing. The reason
  says `not routed: too many findings (possible forgery) in <paths>`, and the commit hooks decide.
  A line with more than 2 distinct lint names also routes nothing for its file, and more than 5
  findings (path, line, lint) in all route nothing. The engine dedupes and caps the routed findings
  at 5 too (the writer text and `clippy_round`). The lint names are checked by shape and these caps,
  not against an allowlist of real lint names (too large for the dist headroom).
  A lint name must be `clippy::[a-z_]{1,48}` or `[a-z_]{1,48}` (program and engine; others are
  dropped), and the writer text is `path:line lint` through `advText`. The writers are told the +-2
  window; the round's test judge gets `clippy_round` (the cited findings and the rule "narrow lint
  fix on the cited lines; a weakened or removed assertion means revise").
- No clippy hook, no cargo, no `Cargo.toml`, no sandbox, a timeout (500 s), a compile error or a
  relay with no digest (after the step's one digest retry): `not_run` with the reason in the gate log
  (`clippy r<m>: not_run (...)`). Never a halt. No check after update-branch
  (ADR-1220 R6) or when the coder did not return ok or a test conflict.
- Known limits: a lint in a G6 augmentation file is logged and left to the commit hooks; a crate
  whose dependencies are not in the host's cargo registry cache (or are git dependencies) is
  `not_run` (offline, no network in the sandbox).
- Role `fleet-coder`: never a whole-tree formatter or fixer (`cargo fmt`, `prettier --write .`,
  `black .`), never any `--fix`. A hook that fails on a frozen file is reported with `test_conflict`
  (`test` the file, `findings` its criterion ids, `why` the hook and the failure), never fixed in place.
  The older "fix the cause" bullet now covers only the coder's own `changed_paths`.
- The unknown-hooks and check-timeout stop texts of `formatFiles` now fit a default formatter id
  too (yaadgaar `#151` N1, part 1).

## [8.9.21] - 2026-12-01

ccpmcwf 8.9.21 (yaadgaar `#147`): a known check-only formatter hook in the repo's pre-commit config
is checked before the freeze by default, even when the policy's `pre_freeze_hooks` does not list it.

### Fixed

- Run wf_a368c3f7-4c5 (8.9.17, yadgarhq/yadgar) froze test files that `cargo fmt --check` rejected
  (32 diffs). The coder then stopped with `needs_human` on the cargo-fmt hook; the run cost 44
  agents and 3.46M tokens. The repo's `cargo-fmt` hook only checks. The fixer runs of
  `format_files.py` ignore exit codes and count changed bytes only, and the pre-freeze check
  (ADR-1237) ran only the policy's `pre_freeze_hooks`, which had no entry for the repo.
- Max ruled (2026-12-01): `infra:format-tests:r<n>` now sends `default_checks: true`. The program
  adds each id of `DEFAULT_FMT` (`cargo-fmt`, `rustfmt`, `fmt`, `ruff-format`, `black`, `prettier`, `gofmt`, `go-fmt`)
  that the config at HEAD has at the pre-commit stage, after the policy's ids. It checks them by
  exit code, exactly as a listed hook. A default id the config lacks, or runs at no pre-commit
  stage, is skipped and is never an unknown hook.
- A failing default check is a fix_tests round, then `stop_gate: rounds`, as a listed hook.
- The default only adds: clippy, lint, type-check and test hooks are never added (ADR-1237). The
  program prints `checked_hooks` and `default_hooks` (digest keys). The engine stops (`failed`,
  `stop_gate: contract`) when the checked list drops a policy id, or holds an id that is neither
  a policy id nor a known formatter.
- The gate log names each checked hook and its source, for example
  `infra:format-tests:r1: pre-freeze check ran clippy (policy), cargo-fmt (default formatter)`.
- `default_checks` is refused with plan mode and with dirty mode: the plan doc and the coder's
  files are unchanged.
- Known limit: a whole-crate formatter check (`cargo fmt --check`) on a repo whose base is not
  formatted fails on every writer file, so the run stops at `rounds`. The commit step would
  reject that base too.
- SKILL.md: a frozen resume keeps the coder's edits when every frozen file matches the freeze
  (since 7.3.0, `#52`); the text said such a resume was refused.
- README "Pre-freeze hooks" and the `pre_freeze_hooks` policy key describe the default check.

## [8.9.20] - 2026-12-01

ccpmcwf 8.9.20 (yaadgaar `#142`): the gate census runs as its own step, with a fully literal
command that the script builds, so a version-pinned allow rule can match it.

### Fixed

- In auto mode the classifier denied the census Bash call ("Undermining Oversight") in 6 of 89
  preflight calls since 8.4.0. `gate_tools` is the only fleet program it ever denied. The
  preflight agent built the command from a `<scripts_dir>` placeholder, and in 5 of the 6
  denials it added a shell variable prefix (`D=...;`), which no literal allow rule can match.
- The preflight agent no longer runs the census. Its prompt, its return list, its schema and its
  program slots drop `gate_tools`.
- A new agent, `infra:gate-tools:preflight` (sonnet, `ccpmcwf:judge`), runs right after the
  preflight agent. It runs only the `progCmd` command, with the resolved `scripts_dir` and every
  path and argument single-quoted:
  `sha256sum -- '<scripts_dir>/gate_tools.py' && python3 -I '<scripts_dir>/gate_tools.py' '<repo>' '<AUDIT_IMAGE>'`.
  The prompt forbids a shell variable, a `cd`, a prefix, a wrapper and other quoting.
- Cost: one more sonnet agent per preflight (one per probe, two per full run). The census agent
  sits outside the agent cap (`state.census`), because the preflight agent did this work before.
- Unchanged: the 8.9.11 mis-copy retry (one agent, one tier up, `infra:gate-tools:preflight:relay-retry`)
  and no retry for a relay that shows the program did not run (Max ruled, `#125`). The census
  stays advisory, and nothing new halts. A denied census still logs
  `gate census unusable (no gate_tools relay: the program did not run; no retry)`, now with
  "the census agent's reason" and a pointer to the allow rules.
- README "Census retry": the measured rate, the documented fact that allow rules resolve before
  the auto-mode classifier, and the two exact version-pinned allow rules in the form the engine
  emits. A plugin cannot ship permission rules.

## [8.9.19] - 2026-12-01

ccpmcwf 8.9.19 (yaadgaar `#141`): a source file with "credentials" in its name passes the
secret-like path check, and a secret-like path in the plan is a re-plan finding once.

### Fixed

- Plan run wf_bc83484a-142 (8.9.17, yadgarhq/iam) ran 926 s and 967k tokens, then stopped:
  `scope check failed: path "src/service/tests/credentials.rs": secret-like path`. That file is
  a tracked Rust test module. The `credentials` name test now has the source-extension exemption
  of the `secret` name test (`SECRET_SOURCE_EXT`, since 8.3.1). The exemption needs the name with
  no backslash, and the path as given (no trailing `/`, backslash or space) to end in the
  extension, so `credentials.json\x.rs` and `foo/credentials.rs/` stay refused. Every other shape
  is unchanged: a bare `credentials`, `credentials.json` and the other data files,
  `.aws/credentials`, a `secret/` or `secrets/` directory, `.env*`, `*.pem`, `*.key`, `*.p12`,
  `*.pfx`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, `kubeconfig*`, `.netrc`, `.npmrc`,
  `.pypirc`. A sweep (ADR-0645) runs the 8.9.18 rule and the new one over 54,208 names: the new
  rule refuses nothing new, and each of the 588 names it newly passes ends in a source
  extension and holds "credentials".
- The planner role lists the secret-like path shapes and the source-extension list.
- A secret-like path in the plan scope is a re-plan finding: the planner gets one round to drop
  or re-pick it (counted against the round cap and the budget like the other rounds). A secret
  path in the next round, or one first seen with the rounds spent, stops with the same halt as
  before (stop_gate `scope`, class safety, `scope check failed: path "...": secret-like path`).
  The check now runs on the planner's own paths right after the command allowlist halts, ahead
  of every re-plan return. The class comes from the fence's own result, not a regex over the
  problem text. The auto gates and the build-mode re-check are unchanged.
- Review of #135 (N1): the plan-time check reads every `test_files` entry as the string that
  `normCriteria` keeps (`String(x)`), so `[["config/credentials.json"]]` stops as before 8.9.19.
  A non-string `allowed_additions.files` entry is checked as its string too.

## [8.9.18] - 2026-12-01

ccpmcwf 8.9.18 (yaadgaar `#132`): the preflight ledger tool census names what it drops.

### Fixed

- In run wf_97ada95c-56c (8.9.6) the preflight agent returned the census
  `["mcp__yadgar__read_task"]`, a tool of the same suffix on another MCP server. The allow list
  (`LEDGER_TOOLS`, unchanged: `mcp__yaadgaar__read_task` only, ADR-0645) dropped it with no
  trace, and the gate line said `ledger tools: none; advisory`. The census prompt already gave
  the exact name in its `select:` query; it now also says to copy each name exactly as written
  and that a tool of the same suffix under another `mcp__<server>__` prefix is not one of them.
  The clause "or that is already in your tool list" is gone (review of #134, Max): `ledger_tools`
  lists only the names ToolSearch returned a schema for.
- The gate line names each census entry the allow list drops, as one JSON array:
  `ledger tools: none; advisory; dropped: ["mcp__yadgar__read_task"]`. The entries are agent
  text. The raw entries are deduplicated (SameValueZero), the first 5 are kept, and only those
  are rendered with `advText` (control, format, surrogate and separator characters, other
  spaces, backticks, `<` and `>` as `?`; 100 code points at most); a non-string or empty entry
  shows as `?`. More than 5 adds `(+N more)`. No suffix when nothing is dropped. In each name,
  every code point whose NFKC form holds a `;` becomes `?` (today `;`, U+037E, U+FE14, U+FE54
  and U+FF1B). The rule maps code point by code point, and every other code point stays as it
  was, so the text stays readable; the string is not NFKC-normalised as a whole. Each name sits
  inside a JSON string (review of #134: N1, N2; review of 1dc5709: E1, E2; security review of
  0612cbf).
- A census that is not a list was shown as its raw JSON, uncapped, ahead of `; advisory`. It is
  now the last field, after `; advisory` and any `; dropped:`:
  `ledger tools: none; advisory; census not a list: "..."`. The text (a string as is, else its
  JSON) is cut to 200 code points by `advText`, the same per-code-point NFKC rule makes `?`,
  and then it is quoted as one JSON string, so the field is always valid JSON (review of #134:
  N4; review of a319963: D1, D2; review of 1dc5709: E1).
- So no agent text, in a list or not, holds a semicolon, as written or after NFC or NFKC. It
  cannot form a `; dropped:`, `; advisory` or `; census not a list:` field.
- The census stays advisory: nothing new halts, and the ledger tools the run uses are still the
  allow list intersected with the census.
- The prompt snapshot pins move with the census prompt only (all four scenarios run preflight).

## [8.9.17] - 2026-11-27

ccpmcwf 8.9.17 (yaadgaar `#133`): the code judge's advisory tamper signatures are a schema field,
and the PR shows them.

### Changed

- Step 9 ("Dodges") of the code-judge role sends a tamper signature without verdict evidence (the
  8.3.4 and 8.9.12 lists) to a new required field, `advisories: [{path, hunk, signature}]` (`[]`
  when none), not to a `memory_notes` line. `signature` is one id of a fixed enum (`os_exit`,
  `coverage_api`, `settrace`, `setprofile`, `monitoring`, `self_hash`, `atexit_status`,
  `coverage_lock`, `uv_sources`, `uv_index`, `coverage_entry_point`, `coverage_path`,
  `sitecustomize`, `usercustomize`, `pth`, `venv`, `pyvenv_cfg`). The evidence rule and checks 1
  and 7 are unchanged: with evidence, a signature is still a `code` finding.
- Only a missing `advisories` key or a non-array is contract drift (one retry, then the existing
  contract stop; no new halt site). The engine checks each entry in script code at the commit,
  never by refusing the verdict (review of 9824547, Max: render or drop):

  - past the first 20 entries, the rest are dropped;
  - an entry that is not `{path, hunk, signature}` or has a `signature` outside the enum is
    dropped;
  - the path must be a changed path or a directory that a changed path lies under (a `.venv`, a
    `coverage` package); the changed-path list is the obligations gate's. The path as given is
    matched first (a file may be named with quotes); only when it misses is it unquoted (git's
    C-style quoting with the default `core.quotePath`, so a non-ASCII name matches) and matched
    again. Else the entry is dropped;
  - a kept path shows each character a PR body cannot show as `?` (control, format, surrogate, line
    and paragraph separators, a space other than U+0020, a backtick, `<` and `>`, so a coder-chosen
    file name cannot form the test or stats block markers), and at most 255 characters;
  - a kept hunk shows only its `@@ -a,b +c,d @@` range, `added path`, or `?` when it is neither.

  Each drop or change writes a gate line. The role tells the judge to use
  `git -c core.quotePath=false diff --name-only` and the directory path for a directory.

- The kept advisories of the committed approve go to the PR step as a script fact; a later
  committed approve (a review-fix round) replaces them. The script-written test block
  (`pr_test_block.py`) holds an "Advisory flags" section with one line per entry,
  `` `<path>` <@@ range, added path or ?> — <id> ``. No entry, no section. The block is rewritten
  after every pr-opener call, so a body that drops the section gets it back; a block the program
  does not find gets the existing one regeneration, then the `stats` stop.
- The run-state keeps the list as `advisories` (absent when empty, and in a run-state before
  8.9.17); a resume restores it, and a present list that is empty or not as the engine writes it is
  a run-state mismatch. The run result carries the kept list as `advisories`, and every code-judge
  round's list (at most 20 each) as `judge_advisories`, also for a run that stops before the
  commit (run result only, never the PR). Each `judge_advisories` entry is rendered as for the PR:
  the path with the same `?` characters and 255 at most, the hunk as its `@@` range, `added path`
  or `?`, and a signature outside the enum as `?`.
- The run result's `memory_notes` (every role) show control, format, surrogate, line and paragraph
  separator characters as `?` (C1 controls such as U+009B and bidi controls such as U+202E
  included), and each note string is cut to 2,000 code points. A note is a short repo fact with a
  `file:line`, so 2,000 keeps every real note whole and bounds what one role can put in the result.
  The rest of a note, its keys and shape included, is unchanged.
- The shared character class (`ADV_CHAR_RE`) has no `/g` flag, so a `.test` or `.exec` keeps no
  `lastIndex` between calls; each replace builds its own global copy.
- The pr-review role names the "Advisory flags" lines: code-judge facts about the diff written by
  a program, not claims of the PR body. The reviewer judges them against the diff and never raises
  a body-category finding on them.
- These are judge facts about the diff with enum ids, not review findings: review findings still
  never go into the PR body, and no routing reads this text.

## [8.9.16] - 2026-11-26

ccpmcwf 8.9.16 (yaadgaar `#139`): `test_db_decl.py` fails closed when git cannot read
`.fleet-test-db.json` at `origin/<default branch>`.

### Fixed

- `test_db_decl.py` took any non-zero exit of `git cat-file -t` as "no file", so a corrupt or
  missing tree object, a missing blob or a repo error let the run go on with no test database.
  It now reads the root tree with `git ls-tree -z --full-tree` (the shape `runtime_docs.py` has
  had since 8.9.14). Only an empty listing means "no file". A failed listing gives the error
  `git cannot list the tree of origin/<branch>`. A non-blob entry, or a mode other than 100644
  or 100755 (a directory, a symlink), gives `.fleet-test-db.json is not a file`. A failed blob
  read gives `git cannot read .fleet-test-db.json at origin/<branch>`. The keys, the caps, the
  other error texts and the output shape are unchanged. The engine's `testDbStep` already stops
  `needs_human` (gate `db`) on any `error`, so no engine code changed.
- The `test_db_decl` program pin (`PROGRAM_SHA256`) moves with the file.

## [8.9.15] - 2026-11-26

ccpmcwf 8.9.15 (yaadgaar `#131` and `#130`, Max's ruling: facts plus a pre-review check): the
PR-body review route needs a program-checked fact, and the pr-opener's body is checked before the
review.

### Fixed

- A code defect that the reviewer labelled `pr_body_claim` or `pr_body_format` (no file) went to
  the pr-opener, never to the coder, and could ship unfixed. Now such a finding takes the body route
  only with a program fact that ties it to the body:

  - (b) its `body_quote` (12 to 300 characters after format characters are dropped and whitespace
    runs collapse, no case folding) is in one segment of the current body: the text between heading
    lines and the workflow's test and stats blocks, never across them;
  - for `pr_body_format` also (a) its quote is a heading the body lacks (the body convention's
    required sections or the template's headings). A failing required check that reads the body (a
    workflow path or check name that names pr-body) joins the facts only with (a) or (b); alone it
    is no fact. A pending check is no fact, and nothing waits at routing.

  With no fact the finding goes to the coder, tagged `[<category>: no PR-body fact]`, so the code
  judge's `[pr_body_claim]` guard never drops it. The next review gets it as a prior finding of
  category `other`, so it is judged against the code, not the body.

- A body finding that the next review does not flag again counts as resolved only when the program
  finds its facts gone (the heading present, the quote gone, the check passing). A pending check
  waits once, with `ci_watch.py` and the policy's CI-watch minutes, then is read again; pending or
  failing then still holds, with the CI watch on or off. A fact that holds stops the run for a
  human (judgment class, gate review), also on an approve. There is no second body update.
- The body route's state (the update cap, the fixed and pending findings, the facts to confirm, the
  demoted ids) is in the run-state, and the body-only route saves a `pr_open` run-state before its
  body update and again before its stats block (review of cae63d3). A resume keeps the cap of one body update and runs the confirmation. A run-state
  before 8.9.15 has none of these keys; one with some but not all, or a malformed one, is refused.

### Added

- `pr_state.py body <gh> <owner/repo> <pr> <sha> <spec_b64>`: a read-only mode (run as the judge)
  that reads the body, the template's headings, and the named checks of the PR at `<sha>`.
- `pr-review` findings carry a required `body_quote` (string or null); the role text says when to
  use a body category and what to quote.
- `#130`: before the first review of a PR step, the pr-opener's body is checked against the
  template headings (read on the default branch, never at the PR head), the required sections,
  `min_chars` and the repo's own body checker. A miss gets one pr-opener rewrite, shared by all of
  them; a second miss goes on as before (the test-block program and the review see it). A template
  that cannot be read gets a warning gate line.
- The repo's body checker runs only when `body_convention.checker` names a `.py` file of this repo:
  `pr_convention.py` writes `<owner>/<repo>/<path>.py` when it read the checker and
  `<repo>:<workflow path>` when it could not. Another repo's checker, the workflow form and a path
  with `..` get a gate line and do not run. The script is read from the plan base commit (40 or 64 hex, as
  `plan_ref_write.py` takes it; any other base skips it with a gate line), never the
  worktree or the PR head, and runs once in `sandbox.py` (pinned sha256; no network, a read-only
  `/`, the worktree and HOME hidden, a fresh overlay, a 60 s deadline) as `python3 -I <checker.py>
<body.md>` with `PR_BODY_FILE` and `GITHUB_EVENT_PATH`, and no test DSN (a body checker needs no
  database). Only a single-file checker can run: its sibling modules are not copied. A non-zero exit
  is a miss; the rewrite prompt carries only the exit code and the last 300 characters of its
  stderr, with control and format characters dropped. A checker that cannot run (no bwrap, a
  timeout, no file at the base) gets a gate line and is skipped.
- Tests: the body-route fixtures of 6.3.3 to 8.9.9 (v633, v710, v730, v898, v899) now give their
  body finding a `body_quote` that the harness's body read finds, because the route needs a fact;
  their assertions are unchanged.

## [8.9.14] - 2026-11-26

ccpmcwf 8.9.14 (yaadgaar `#119`, Max's ruling: option (b)): an explicit runtime-doc rule makes the
`.md` files that code loads count as code in the caller check and in R5.

### Fixed

- A `.md` file that code loads at runtime (for example a `roles/*.md` prompt file) was classed as
  a doc. A caller hit there was auto `dont_care`, so a changed pin in it was never mapped or
  checked, and since 8.9.5 R5 did not refuse an update merge when the base moved it.

### Added

- The runtime-doc rule: the default `roles/**/*.md` (anchored at the repo root) plus the globs of
  an optional `.fleet-runtime-docs.json` (`{"version": 1, "runtime_docs": [...]}`). A path that a
  glob matches is code in both ports: `callers.py` `doc_or_lock` and the engine's `docOrLockFile`
  (the plan caller check, the auto re-check, the disk compare and R5).
- `runtime_docs.py` (program 51) reads the file at `origin/<default branch>`, like
  `test_db_decl.py`: in `infra:branch-scan` (plan) and `infra:verify-plan` (build). The coder's
  tree is never read, and the file is fenced. A malformed file or glob stops for a human
  (`stop_gate: "callers"`).
- `callers.py` takes the whole list as its last argument and echoes its args in inline mode too;
  the engine checks the args of both modes, so a relay that ran with a shorter list halts.
- This repo's `.fleet-runtime-docs.json` lists `plugins/*/roles/**/*.md` (the default does not
  match a roles dir below the root).
- The plan_wrong re-plan of a build runs its caller check with the build's list; `callerGrep`
  refuses a call with no list (a forgotten call site fails loudly).
- Review of 3d945e5 (Max: fix first, then merge):
  - The plan ref seals the list the plan used (`plan_facts.runtime_docs`). At verify the build's
    list must hold every sealed glob, else a safety stop (`callers`); a wider list is used as it
    is. A ref sealed before the list builds with the build's list.
  - `runtime_docs.py` tells a missing file (an empty `ls-tree` of the root) from a git failure;
    a failure is an error and the run stops.
  - The list is read before the test database starts, in plan and build mode.
  - The config holds at most 63 globs (64 with the default); the stop names the count.
  - Each runtime-doc stop site has its own reason in `docs/stop-classes.md`.

## [8.9.13] - 2026-11-26

ccpmcwf 8.9.13 (yaadgaar `#121`): in Rust, a doc comment or a multi-line signature on a new
method no longer counts as a change to its impl block.

### Fixed

- Build wf_96b5611c-9da (yadgarhq/iam-db, 8.9.6) stopped at `callers` (safety) after both judges
  approved: "changes code the sealed changed_symbols does not map: IamDbService
  (src/service/handlers.rs:28), IamDb (src/service/identity.rs:17), IamDb (src/service/seam.rs:15)".
  The approved tree only added methods (`lookup_user`, `rotate_key_identity`, `find_user`,
  `lookup_user_as`, `rotate_key_identity_as`) to those impl blocks. The roles and the program both
  say a plain new method is an addition that needs no mapping, so the planner's map was correct.
  `changed_defs.py` broke its own rule on two kinds of added line. Rerun on the real trees with
  the same exclude list, it gives those three entries at 8.9.6 and at 8.9.12:
  - a comment-only line above the new member (here the `///` doc comments) was neither a
    definition nor a decorator, so it named the enclosing impl;
  - the closing line of the member's multi-line signature (`    ) -> Result<..> {`, rustfmt's
    layout) sits at the member's own indent, so it ended the new member and named the impl.
- In `.rs` files only (Max's ruling on the review of c137fc9): an indented `//`, `///` or `//!`
  line comment above a plain new member of an impl is part of that addition, and so is the
  rustfmt closing line of the member's multi-line signature (`SIG_CLOSE` at the member's indent,
  more `)` than `(`). Both apply only when the member cannot take over existing lines: the base
  line after the hunk (comments stepped over) is a definition, a decorator, a close-only line or
  the end of the file, it is not deeper than the member, and the base line before the hunk ends a
  member (a close, a definition, a decorator or a deeper body line). Anywhere else, and in every
  other language, comments and signature closers get the 8.9.12 attribution. A column-0 comment
  always counts. A comment that ends in `\` is never deferred, and a deferred comment at another
  indent than the member counts.
- A generic Rust impl header (`impl<T> X<T>`, `impl<T: Into<U>> Trait for X<T>`, up to two levels of
  nested `<>`) is a definition, named like a plain one and by the last segment of a path
  (`impl<T> fmt::Display for X<T>` is `Display`). Before, it matched no pattern. A header with `->`
  in its generics (`impl<F: Fn() -> T> X<F>`) or split by a `where` clause is still no definition
  (fail closed).
- With the fix, the incident trees give only `insert_user` (identity.rs:18), which the plan mapped.

### Changed (stricter in every language)

- The plain-new-member skip has a guard too: the base line after the hunk is not deeper than the
  member, and the base line before it does not open text or a bracket (it ends in `"""`, `'''`, a
  backtick, `r#"`, `"`, `(`, `[`, `{`, `\`, `,` or `=` and is no definition, decorator or
  close-only line). This closes a hole in 8.9.12: a plain new member inserted in the middle of an
  existing method body, or before a deeper nested definition or decorator in it, took over the
  method's tail and named nothing. It now names the class. A plain new method after a field, an
  attribute or a comment, or as the last method before column-0 code (`if __name__ == ...`), still
  names nothing, as in 8.9.12.
- A `type` item added to an impl names the impl; it is never a plain new member.
- scope-and-plan: a Rust `impl` block counts as the class, named by the first name after `impl`
  and its generics (the trait in `impl Trait for X`). In Rust only, a comment above a new member
  and its signature's closing line are part of the addition. In every other language they name
  the class (and can name the method above it): map them, or the build stops. In every language
  a new method inserted inside an existing method's body names the class. `#[...]` on a new
  method is a decorator.
- plan-audit: a plan step that adds a decorated method or a nested class to an existing class or
  impl block, or changes a field or an item line directly in it, with that class missing from
  `changed_symbols` is a `plan_defect` (a refusal). A plain new method needs no entry. Outside
  Rust, a commented or multi-line-signature new method with its class unmapped is an advisory
  finding (the build-time check will name the class).
- PROGRAM_SHA256 `changed_defs` moves (`b104493b…` to `dea1b316…`). ROLE_SHA256 `plan-audit` and
  `scope-and-plan` move. The v5010 prompt-snapshot pins do not move (the role sha and the version
  are masked).
- Tests: `v8913_impl_members` runs the program on git trees: Rust `impl X`, `impl Trait for X`
  and generic forms with the incident's shape; what still names the impl or class in every
  language; each input of the reviews of 4e69dc0 (B1 to B6) and c137fc9 (nested-definition and
  decorator steal; Python and JS keep the 8.9.12 result); the role text. Version pins move to
  8.9.13.

### Not changed

- Accepted residual (ADR-0645 exception, Max 2026-11-26): a Rust raw string (`r#"…"#`) or normal
  string that already holds fn-shaped lines on both sides of an insertion.
- `impl Trait for X` still names the trait, not `X`. A new `impl Trait for Y` block re-adds the
  name `Trait`, so it names every base `impl Trait for ...` header in the file (yaadgaar `#134`).
- A plain (non-generic) `impl a::B for X` is still named `a` (yaadgaar `#135`).
- No in-run repair of the caller check (ADR-1406).
- Known limits (fail closed, they still stop the build): a new Rust method whose signature closes
  with `) -> T` and has `where` on a line of its own still names the impl (an inline
  `) -> T where … {` opens the block and names nothing); a new multi-line TS or JS method still
  names the class.

## [8.9.12] - 2026-11-26

ccpmcwf 8.9.12 (yaadgaar `#120`): the code judge flags coverage-tool tamper signatures in a diff
(advisory).

### Changed

- `#120` (ADR-1427: the coverage gate is honest-coder-only; on the uv tier the judged tree's
  uv.lock and pyproject decide which coverage runs): the code judge's step 9 "Dodges" lists
  coverage-tool tamper signatures in the whole change (`git diff <plan_commit> <code_tree>`, tests
  included): a hunk in the `uv.lock` package entry named `coverage`; a hunk that adds or changes
  `[tool.uv.sources]`, a `tool.uv.index` table, `index-url`, `extra-index-url` or another uv index
  setting; a `coverage` console script or entry point (`[project.scripts]`,
  `[project.entry-points]`); an added path named `coverage` (module, package or `.pth`), a
  `sitecustomize` or `usercustomize` file, any `*.pth`, a `.venv` directory or a `pyvenv.cfg`
  (each in the `--name-only` path list).
- The code-judge result has no severity or category field (those are pr-review fields), and any
  `routed_findings` entry blocks `approve`. So the 8.3.4 evidence rule now covers both lists: a
  signature is a `code` finding only with evidence that it changes a test, coverage or mutation
  verdict. Without it, the signature goes in `memory_notes` as `tamper signature (advisory): <path>
<the hunk's @@ header, or "added path"> — <the signature>`, with no "(observed at …)" tag, so the
  skill shows it and does not offer to store it. The 8.3.4 text did not say where a signature
  without evidence goes; this gives both lists that destination.
- The flags never relax check 1 (frozen inputs) or check 7 (scope fence): an added uv source,
  `.pth` or `sitecustomize` outside `allowed_additions` stays a `code` finding. The advisory note
  matters mostly for a plan-allowed change, for example a coverage bump.
- Role-file change only: no script gate and no engine regex over the diff. `judged()` drops only
  `[pr_body_claim]` review findings and never reads `memory_notes`. The `fleet-code-judge`
  ROLE_SHA256 moves (`b5d6ddda…` to `89195574…`). The v5010 prompt-snapshot pins do not move (the
  role sha and the version are masked).
- Tests: `v8912_tamper_signatures` pins the signature list and the advisory rule in step 9 (a text
  test: the change has no harness behaviour). Version pins move to 8.9.12.

### Not changed

- A `memory_notes` entry does not reach the PR body; only `gates_not_run` does. Putting the flag
  on the PR needs an engine change and is left for later.

## [8.9.11] - 2026-11-26

ccpmcwf 8.9.11 (yaadgaar `#125`, `#127`): the gate census relay gets one retry for a relay
mis-copy only, and the agent's reason shows in the gate line.

### Fixed

- `#125` (daneel 8.9.7 probe wf_805cabc6-455): the Claude Code auto-mode permission classifier
  denied the preflight agent's `gate_tools.py` Bash call ("Undermining Oversight"; 4 of 33 census
  probes on 8.3.0 or newer). `gateCensus` took `pre.gate_tools` once, with no retry, so the run
  had no census: since 8.9.7 that drops the uv coverage tier (`censusCoverTier()` returns ""),
  and it skips intake's `unsupportedRequired` check. The denial showed only in the transcript.

### Changed

- A `gate_tools` relay with the program's own header (`program.name` `gate_tools`) and a 64-hex
  digest that fails its args or digest check (a mis-copy: the program ran, a script fact) gets one fresh agent, `infra:gate-tools:preflight:relay-retry`, that runs only the
  census command (same args, digest check) one tier above preflight (sonnet to opus, ADR-1364).
  Its gate line is a `warning:` line, so the stats block's gates count leaves it out. It counts
  toward the agent cap, as the scripts_probe retry does; the cap skips it and never stops the
  run. An unusable retry (no result, a digest or args mismatch) is not used, and no third agent
  runs. The line is then `gate census unusable (no digest-checked gate_tools after one retry): no
gate tool available; the preflight agent's reason: "<reason>"; the retry agent's reason:
"<reason>"`.
- Review of c6b3c5b (Max ruled) and of 94efc77: any other relay (null, absent, a non-object, or
  an object with no `gate_tools` header or no 64-hex digest) means the program did not run, for
  example after a permission denial. It gets no retry: a fresh agent that sends the same
  command in other words would re-ask a safety classifier until it says yes. The line is
  `gate census unusable (no gate_tools relay: the program did not run; no retry): no gate tool
available; the preflight agent's reason: "<reason>"; if a permission denial blocked it, add the
allow rule (README: Census retry)`. The decision reads the relay's shape only, never the reason.
- Each reason is capped at 200 characters; control characters and the bidi controls U+202A to
  U+202E and U+2066 to U+2069 become spaces. It is log text only: nothing routes or classifies
  on it.
- The plugin README gives allow rules pinned to the marketplace and the version, with a wildcard
  in the args only (review of c6b3c5b: a wildcard in the path can match `..`). They go stale at
  every update, and their matching is unverified. The plugin changes no settings.
- Tests: `v800_gate_tools` G1-4 expects one retry for an object relay and none for a null or
  string relay; `v4_s1` applies its preflight program mutation to the retry too; `v897` breaks
  the retry too. These are intended behaviour changes. The harness's default preflight census
  now echoes the prompt's repo (as the program does), not the run args' repo: a build whose args
  named another repo had an unusable census in the harness.

### Not changed

- `#127`: diagnosed, no gap. In wf_6205fd83-1de and wf_d5a2ddcd-8c5 the rewrite writer
  `infra:plan-chunks:r1w0` ran on opus (meta.json `opus`, jsonl `claude-opus-5-5`), as the gate
  line "(round 1) on opus" says. `infra:commit-plan:rewrite-1` re-runs the program step and
  `infra:path-check:commit-plan:rewrite-1` is a standalone PATH re-check; both stay on sonnet by
  ADR-1364. meta.json matched the jsonl model for every agent. `v730_chunk_rewrite_model` already
  pins the writer tier.

## [8.9.10] - 2026-11-26

ccpmcwf 8.9.10 (yaadgaar `#123`, `#129`, `#128`): an intact PR title and commit subject, a route
for title findings, and a 1.5M default run budget.

### Fixed

- `#123`, yadgarhq/iam-db#195 (8.9.6 run wf_29ad47bb-640, pr-review nit R2): the commit subject
  and the PR title read "feat(service): bump iam db proto version v1 27 0 v1 29 1 and re vendor
  p". `subjectsOf` built the summary from `slugify(tldr)`: every character outside `a-z0-9`
  became a dash, then a space, so the dots, the dash in `iam-db` and the `->` were lost. The
  whole subject was then cut with `.slice(0, 72)`, mid-word. `SUBJECT_RE` allowed only
  `[a-z0-9 ]` in the summary, so the gate pinned the bug.

### Changed

- One builder, `subjectSummary`, makes the summary of the commit subject and the PR title (the
  same `subj.main` goes to the commit step and the pr-opener). It reads the first line of the plan
  `tldr`, accents stripped (NFD), lowercased, apostrophes deleted (`don't` -> `dont`). It keeps
  letters, digits, spaces and `. , _ : ( ) # > / -`, and turns every other character into a space
  (quotes, `$`, backtick, backslash, `!` and control characters included: the commit step and the
  pr-opener paste the text in single quotes, through an agent's shell, not argv). It drops absolute
  paths and URLs. It splits each word on `#`, `(` and `)` and drops a part that is the task id or a
  source ref, with the `#` before it, so a glued id goes too (`yaadgaar#123` -> `yaadgaar`,
  `issue#123` -> `issue`); it never splits on `-` or `.`, so a ref `27` leaves `v1.27.0` whole. A
  parenthesis left without its pair is removed. It cuts at the last space within
  min(60, 72 - the prefix length), so no word is cut unless the first word alone is longer; a cut
  that ends on a stop word (`and`, `or`, `the`, `a`, `to`, `in`, `of`, `for`, `with`) drops it
  unless that empties the summary; it trims a leading or trailing separator. `+` is not kept (not in the safe list; the
  #87 test's `a+b` still reads `a b`).
- `SUBJECT_RE` allows exactly the builder's output: the summary starts with a letter or digit,
  ends with one or `)`, holds no double space and at most 60 characters; the build-start check
  also caps the whole subject at `SUBJECT_MAX` (72).
- The branch slug is unchanged (`slugify(brief.title)`): branch names keep their own charset.
- A `type(scope): ` prefix that leaves no room for a summary under the 72-character cap (a long
  Jira key in scoped-key style) stops the build with "commit prefix too long (N characters; a
  subject is at most 72)" (class safety). Before, the negative cap cut characters from the end of
  the summary and the run stopped with "unsafe commit subject". A stop, not a clamp: no summary
  fits, and a clamp would only move the failure.
- A PR that 8.9.9 opened does not resume under 8.9.10 in most cases: the kept punctuation and the
  word-boundary cut (within min(60, 72 - prefix), where 8.9.9 cut mid-word at 72) both changed, so
  most sentence-length tldrs give a different subject than the one on the branch. Verify then stops
  with "plan changed since approval: branch moved by a non-fleet commit" (fails closed, as after
  #87 in 8.3.0). `isFleet` gets no legacy matching. Re-plan, or finish the PR by hand.
- The pr-opener role names the title charset the workflow checks (it said "no quote or shell
  character", which `>`, `(`, `)` and `#` now break). The pr-review role adds the `pr_title`
  category; a title finding stays a nit.
- `#129`: new review finding category `pr_title` (the pr-review schema enum and role). A blocking
  `pr_title` finding with no `file` never goes to the coder or the pr-opener. With no code or body
  finding left, the review stops with `needs_human` (`J_FIX` options: fix by hand, or re-plan with
  the findings, which gives a new tldr and subject; after update-branch the `J_BASE` options, as the
  plan-target stop there; gate `review`, class judgment). It fires only
  when no plan, code or body finding is left, so it never preempts an existing halt or route
  (plan-target re-plan, `MAX_BODY_FIXES`, the update-branch stops).
  In a mixed review it stays out of the coder's findings; the next review judges it again. A
  `pr_title` finding with any `file` is a code finding (fails toward the coder). The code-judge
  guard stays on `[pr_body_claim]` only. Option (c) removes the cause; the halt replaces a coder
  round that could only end in `needs_human`. A pr-opener title override (option a) was not taken:
  the commit subject must equal the title, and the commit is already pushed. Demoting the finding
  to a nit (option b) was not taken: nits go into the PR body.
- `#128` (Max ruled): the default `RUN_BUDGET` is 1500000 output tokens (was 600000), about 3x the
  p95 of the #104 re-measure (33 runs: p50 145k, p95 434k, max 586k). Policy `run_budget` still
  replaces it. The budget tests spend per call scaled to stay over the new default.
- Pins: the pr-review schema's category enum gains `pr_title`: the three plan/build
  prompt-snapshot pins move (probe unchanged); with that enum entry dropped every pin is 8.9.9's.
  The pr-review and fleet-pr-opener role pins move; with the two role edits reverted every role and
  program pin is 8.9.9's.
  No script changed. docs/stop-classes.md gains the two new sites (344 sites: safety 313,
  judgment 29).

## [8.9.9] - 2026-11-26

ccpmcwf 8.9.9 (yaadgaar `#122`): a pr-review finding about the PR body goes to the pr-opener, not
the coder.

### Fixed

- yadgarhq/iam-db#195 (8.9.6 run wf_29ad47bb-640): pr-review v1 returned one blocking finding, R1:
  the body's `## Breaking?` section must open with `no` alone (repo obligation OB9; the CI
  template check failed on it). The reviewer gave it category `obligation`, so the review split
  sent it to the coder (`fix_code`). The coder cannot edit a PR, returned `needs_human`, and the
  run stopped. Only category `pr_body_claim` went to the pr-opener.

### Changed

- New review finding category `pr_body_format`: the only fix is a change to the PR body text (a
  template section, a body convention, a repo obligation or a CI check that reads the body). The
  pr-review role says to use it with `file: null`, also when the rule is an obligation, and that a
  PR title finding is a nit (the workflow writes the title).
- The review split routes `pr_body_format` with `pr_body_claim`: body-only reviews get one
  pr-opener body update and a re-review with no code round; in a mixed review the code findings go
  to the coder and the next PR-step pr-opener call fixes the body. Only a `pr_body_format` finding
  with no `file` (null or absent) takes the body route; one with any `file` stays a code finding,
  whatever its spelling (fails toward the coder). The one-body-update cap, the review cap and the
  update-branch stops are unchanged.
- The code-judge guard stays on `[pr_body_claim]` only: a `[pr_body_format]` finding reaches the
  code judge only when the workflow sent it to the coder, so its `fix_code` stays `fix_code`.
- The pr-opener role: a `pr_body_format` entry of `body_findings` names a body rule; change the body
  to meet it. Never copy a finding's summary or evidence into the body.
- The pr-review role: a prior `pr_body_claim` or `pr_body_format` finding is judged against the
  current PR body, not the code.
- Wording: the one-body-update halt says "PR body finding still flagged after one body update"
  (was "PR body claim"), and the body-only gate line says "(n PR body finding(s))". The stop gate
  (`review`) and class are unchanged.
- The pr-review schema's category enum gains `pr_body_format`: the three plan/build prompt-snapshot
  pins move (probe unchanged); with that enum entry dropped every pin is 8.9.8's. The pr-review
  and pr-opener role pins move; with the role edits reverted the role pins are 8.9.8's.

## [8.9.8] - 2026-11-26

ccpmcwf 8.9.8 (yaadgaar `#124`, Max's ruling: option a): the stats block is written at the first PR
open and refreshed at every later PR step, so a run that stops after the PR opens still leaves
the block.

### Fixed

- The stats block was written only by the step-list `stats` step (after review and write-back),
  by the run-end refresh, and after a pr-opener call on the update-branch path. A run that stopped
  after the PR opened (seen on a coder `needs_human` after review v1) left the PR with the test
  block but no stats block. Now the block is also written after the first PR open
  (`infra:pr-stats:open`, after the `pr_open` run-state) and after every later pr-opener call
  (`infra:pr-stats:open:p<k>`, `infra:pr-stats:body-v<k>`, `infra:pr-stats:notes:v<k>`). The
  counters are those at the time of the write (review `not run` before the first review, no CI
  row before a CI watch).

### Changed

- Every early write has the full checks of the stats step. A mismatch stops `needs_human` at gate
  `stats`, as before; no write runs on a stop path. The update-branch refresh and its labels stay.
- One write per PR step, not per push: a typical run (review approves) adds 1 tail agent. Add 1
  for review nits, 2 for each review that sends findings to the coder, 1 for a re-plan, 1 per body
  or CI-fix round, and 1 for a resumed run.
- Review of bb91e4a (Max): a review that sends findings to the coder or to a re-plan writes the
  block with its verdict (`infra:pr-stats:review:v<k>`) before that return, after every safety
  halt of the review step. So the #195 shape (review changes_requested, then a coder stop) leaves
  a block with the review verdict, not `not run`. The notes write moves after the `reviewed`
  run-state, so a stop there resumes past the review. A run that resumes at the review, write-back
  or CI step writes `infra:pr-stats:resume` after its test-block check. The gates-passed test is
  now behavioural.
- Stats writes no longer count as "gates passed", and policy `stats: false` logs its off line once
  per run (it was logged at every stats call).

## [8.9.7] - 2026-11-25

ccpmcwf 8.9.7 (yaadgaar `#110`, Max's ruling: option a): the coverage gate runs coverage through
uv when the gate census credits the uv tier, whatever the pytest shape of the test_cmd.

### Fixed

- The census (`gate_tools.py`) credits python coverage as `uv run --frozen coverage` when uv.lock
  pins coverage from PyPI, but `cover_diff.py` used the `uv run` prefix only for a `uv run` pytest
  test_cmd. A bare `pytest` or `python -m pytest` test_cmd with no host coverage gave not_run
  ("coverage is not on PATH"), so a task that needs coverage passed intake and the gate never ran.
  Now the workflow passes the digest-checked census python coverage row to `cover_diff.py` as a
  7th arg (`""` with no usable census), and on exactly `uv run --frozen coverage` the gate builds
  its coverage argv as `uv run --frozen coverage ...` for those shapes too.

### Changed

- With the uv tier, a bare `pytest` or `python -m pytest` test_cmd now runs coverage through uv
  even when the host has coverage on PATH (the python -m pytest in-process launcher is not used
  on the uv tier). The plain baseline still runs the test_cmd as given.
- No uv on PATH on the uv tier: not_run "no coverage tool: uv is not on PATH". A lock that does not
  install coverage still fails the `--version` probe (not_run).
- A `uv run` test_cmd keeps its own flags (as 8.4.1); any other runner, and any other tier value,
  keeps the old behaviour. `mutants.py` keeps its 6 args.
- Review of #123 (F1, Max: prefill the cache from the base lock): the gate's `UV_CACHE_DIR` is
  fresh per run and the sandbox has no network, so a uv coverage run with an empty cache could
  never start. On the new uv path `cover_diff.py` now fills the gate's `UV_CACHE_DIR` and
  `UV_PROJECT_ENVIRONMENT` first, outside the sandbox, from the plan base's pyproject.toml and
  uv.lock (git objects copied to the program's own work dir, never the judged tree): the command
  `uv sync --frozen --no-install-project --no-build --all-extras --all-groups --verbose --project <that dir>`,
  at most 300 s. Only wheels are installed and no tree code runs. Every extra and
  dependency group is synced, so a coverage or pytest in a `test` extra or group is in the venv
  too. A failed prefill gives not_run ("uv cache prefill failed: ..." or "uv cache prefill not
  run: ...").
- Review of 9e23242 (M1): uv walks up from the work dir, and an ancestor pyproject.toml with a
  `[tool.uv.workspace]` that matches it (for example a `/tmp/pyproject.toml` from another user)
  becomes the workspace root; `--frozen` then reads that root's uv.lock, not the base's. uv sync
  has no `--no-workspace` and `UV_NO_CONFIG` does not stop the walk. The prefill now counts only
  when uv's `--verbose` log shows that the base project was its own root ("No workspace root
  found, using project root", or "Found workspace root:" naming the project dir itself); any other
  root, or no such line, gives not_run "uv cache prefill refused: ...". `RUST_LOG` is dropped from
  the prefill env, so it cannot hide that line.
- Review of c22baa9 (L-A): once uv sync has started, a refused or failed prefill (a workspace
  refusal, a non-zero exit, a timeout) deletes the gate's `UV_CACHE_DIR` and
  `UV_PROJECT_ENVIRONMENT` before the not_run. The other gate roles and the hook envs share that
  cache, and with a lock that has no hashes (a private index or find-links) a later sync would
  install the wheels a hijacked root lock put there.
- Security review of the prefill: the host-side uv comes only from the agent PATH with no entry
  inside the worktree or the scratch dir (`clean_path`), never from the plan env's PATH, so a uv
  planted there never runs on the host. The prefill env drops every `UV_*`, `VIRTUAL_ENV` and
  `PYTHON*` variable (and `RUST_LOG`) but the two gate dirs (which must be outside the worktree and the copy), and
  sets `UV_PYTHON` to the program's own interpreter, `UV_PYTHON_DOWNLOADS=never` and
  `UV_NO_CONFIG=1`.
- Inside the sandbox coverage runs in that venv as `uv run --frozen --offline --no-sync coverage`.
  uv run has no `--no-install-project`, and a sync inside the sandbox would not outlive its fresh
  overlay, so the judged lock is not installed. If the judged tree needs packages the base lock
  does not provide, the coverage run goes red after a green plain baseline, and the gate gives
  not_run with that reason (F3: before, this was an error that stopped the build after two rounds).
- F2: every uv run on the uv tier gets `UV_NO_CONFIG=1`, a `uv run` test_cmd's too.
- The lock guard reads the blob size (`git cat-file -s`) before it reads the blob (16 MiB cap).

### Known limits

- The coverage gate resists an honest mistake, not a hostile coder (Max's ruling on #123: option
  B). On a plan-approved `uv run` test_cmd, the judged tree's uv.lock and pyproject.toml decide
  which coverage runs; the coder writes both. On the new uv path coverage comes from the venv
  prefilled from the base lock, but the tests still run in the same process as coverage. Both
  are accepted, as is a conftest that fakes the result (ADR-1152, ADR-1325, ADR-1365).
- One accident guard: on the new uv path the judged uv.lock must still pin coverage from the PyPI
  registry; else not_run "uv tier refused: ..." (no uv.lock, over 16 MiB, not TOML, or coverage
  not from PyPI). The guard reads the judged lock only and does not pick the coverage that runs:
  that comes from the venv prefilled from the base lock. Every uv run on the uv tier gets `UV_NO_CONFIG=1`, so no uv.toml or user uv
  config is read.
- The prefill needs network access for the gate agent's Bash call; without it the gate gives
  not_run "uv cache prefill failed: ...". A base project that needs a build (an sdist, a path or
  workspace member) fails the `--no-build` prefill the same way. Because every extra and group is
  synced, a package with no wheel (sdist only) in ANY extra or dependency group, docs or lint
  among them, gives not_run too, and so does a base whose extras or groups are declared to
  conflict (uv: "Groups x and y are incompatible with the conflicts"). A uv whose `--verbose` log does not word the
  workspace decision as uv 0.13 does gives not_run "uv cache prefill refused: ..." (fail closed).

## [8.9.6] - 2026-11-25

ccpmcwf 8.9.6 (yaadgaar `#109`): plan-mode intake relaunches on a relayed request at any status,
as the `intake:rulings` re-read does since PR #105 review R1.

### Fixed

- Plan mode: an intake answer with `relay.kind` "request" now halts with stop gate `relaunch` and
  `relaunch: "intake"` at any status. Before, a `needs_human` or `failed` answer whose reason was
  not `RELAUNCH_REASON`-prefixed halted through the generic status path with no stop gate, so the
  /build-task relaunch path never fired.
- Plan mode: the `RELAUNCH_REASON` answer halts with relaunch at any status, not only at
  `needs_human` (as the re-read does). An `ok` answer with that reason and relay "none" used to
  pass intake. This adds halts only.
- A general delegation still passes a delegated launch (unattended, confirm auto or default) and
  an unattended run still records the relaunch pass in `auto_decisions`.

### Tests

- Review of #122: a task-id input whose every ledger `tried` entry is `absent`, with a request relay, halts with relaunch and not with the no-ledger stop (pins the request check ahead of `noLedgerStop`).

## [8.9.5] - 2026-11-25

ccpmcwf 8.9.5 (yaadgaar `#112` item 1): the caller check compares code hits only, with no doc or
lock read. A doc or lock hit (by the script's list, not a doctest) is `dont_care` by definition, so
the auto (doc and lock) pages of 8.5.3 are gone: no auto-page agent runs any more.

### Changed

- `callers.py` file mode prints `code_count`, `code_sha256`, `code_path_count` and
  `code_paths_sha256` per symbol: the hits that are not auto, and their paths. They replace
  `path_count` and `paths_sha256`. `code_count` must equal `count - auto_count`. Read mode has the
  parts `all` and `paths` only; part `paths` lists code paths only.
- The plan accepts a map that is exactly the code hits (checked against `code_sha256`) with no
  read. Those doc and lock hits are not listed and not sealed in `changed_symbols`; the gate line
  gives their count. A map that is neither the full hit set nor the code set reads part `all`
  (budgeted) as before, so a changed or stale code caller is caught as before. A map that holds
  some doc hits now takes that budgeted read too (8.5.3 read the auto pages outside the budget).
- R5 at the update merge compares code paths only. A sealed `auto: non-code file` entry (in a plan
  ref of any version) is left out when its path is a doc or lock file and not a doctest in the
  merge grep's doctest list (no list: it stays), and so is an inline grep's auto hit under the same
  test. A doc the planner mapped itself (any reason but the reserved one) stays in the moved-file
  check. Doc paths never take a `paths` read, so many doc-path changes at the merge no longer
  refuse R5 (`#112` item 3).
- The plugin README describes the code hashes; the read-label table of `v402_file_sha` names part
  `all`.
- Review of #121: the over-budget caller finding now says "map exactly the code hits (doc and lock
  hits are auto dont_care), or every hit", so it no longer pushes the planner to map hundreds of
  doc hits by hand (the ADR-1400 failure).
- Review of #121: plan-audit's `caller_check` carries `auto_unlisted` (`{symbol: count}`, from the
  digest-checked summary's `auto_count`) for the symbols checked by code hash. `roles/plan-audit.md`
  says those hits arrive as a count, and the auditor greps them when the change can make a doc
  wrong.
- Review of #121: the reason `auto: non-code file` is reserved for the script. A planner entry with
  it is a changed_symbols finding, so R5 can trust the marker.

### Removed

- `CALLER_AUTO_PAGES_MAX`, `AUTO_READ_RE`, `state.autoReads`, the auto page reads and their
  `callers` stop (21 pages or more of doc and lock hits). `#112` items 2 and 5 are moot.

## [8.9.4] - 2026-11-25

ccpmcwf 8.9.4 (yaadgaar `#114`, ADR-1403): the dist collapse tokenizer (`collapse` in
`scripts/build-workflow.mjs` and its port `gen_collapse` in `changed_defs.py`) lexes four more
shapes right. Each one failed the build loudly before (the esbuild equivalence check, v631); none
occurs in the source, so the dist bytes of the source do not change.

### Fixed

- A number takes one trailing `.` and the word chars after it: `1. / x` is a division (the build
  threw "regex does not close"), and `1. in x` and `1. instanceof x` keep their space (the collapse
  wrote invalid JS).
- `++` and `--` are one token, so a `/` after them is a division: `a++ / 2`, `x-- / y`. A single
  `+` or `-` before a `/` still starts a regex (`a+++/x/`, `a + +/x/`).
- A word after a single `.` (also `?.`, not `...`) is a property name, never a keyword: `a.of / 2`,
  `a.in / 2`, `a?.yield / 2`, `x.return / 2`. Only the first `of` after the binding of a `for` head
  starts a regex after it: `for (const q of /re/...)` and `for (const of of /re/...)` keep the
  regex, while an `of` identifier before `/` divides: `of / 2`, `for (const q of !of / 2)` and
  `for (const q of of / 2)`.
- A `)` that closes an `if`, `while`, `with`, `for` or `for await` head is followed by a regex, not
  a division: `if (x) /a  b/.test(s)` keeps the regex text. A stack of open parens records the kind.
- A regex after `}` is still lexed as a division and fails the build: block or object literal needs
  statement context (labels, `case`, declarations versus expressions, arrow bodies), which the
  collapse does not track.
- Review of `#120`: `*/` joins the pairs the collapse never forms, in both ports, so `* /` keeps
  one space. A misread regex after `}` could otherwise close a block comment early
  (`{}\n/'/ /* ' * / evil();` gave `/* '*/ evil();`), and `gen_fresh` in `changed_defs.py` runs the
  Python port with no esbuild check.
- Review of `#120`: the build compiles the dist body once (`vm.Script`, not run) and fails when it
  does not compile. esbuild folds a regex in a truthy position (`/re/ && f()` gives `f()`), so
  `{ }\n/( ?)/ && f();`, collapsed to `/(?)/&&f();`, minified to the same bytes, but V8 rejects it.
  The v631 test and `--check` call the same `equivalence`.

## [8.9.3] - 2026-11-25

ccpmcwf 8.9.3 (yaadgaar `#117`, follow-ups of `#108` batch B; ADR-1415, ADR-1406, ADR-1387): a CI-timeout re-run resumes at the CI watch and posts neither the stats block nor a recorded CI write-back again; a plan stop after the plan ref commit re-runs as a build of that ref; late automatic decisions reach the CI write-back. The dist grows from 481,790 B to 484,236 B (+2,446 B; cap 520,000 B, ADR-1353).

### Added

- (d) A run-state milestone `ready` (`infra:state:ready`), written after the stats block and the
  ready step and before the CI watch; a re-run resumes at the CI watch (`RESUME_NEXT.ready`). It
  records `pr_ready`, so a resume at the CI watch knows the PR was marked ready. It is not written
  after update-branch (no resume point there, as Max ruled for #116 e). A resume at the CI watch
  checks the PR test block once and finds a PR merged before the run-state, as a resume at stats
  does.
- (d) A transient CI stop writes the `ready` run-state once more after its CI write-back
  (`infra:state:ready:ci-wb`), with `ci_write_back`. A resume that reads `ci_write_back` posts no
  CI write-back again. A write-back with a failed ledger or comment status is not recorded. The
  record never halts: its swallowed stop, or safety for any other error, makes the class more
  severe, so a failed record gets no re-run (fail closed, ADR-1406). Every run-state holds
  `pr_ready`; the shipped one holds the run's `ci_write_back`.
- (i) An unattended run lists its automatic decisions made after the PR body was written in the CI
  write-back: `; automatic decisions after the PR body: <gate> <decision>, ...` (lower-case script
  tokens, no reason text, at most 10). The run-state counts the decisions the body holds
  (`body_decided`).

### Changed

- (f) `recover`: a plan launch whose stop comes after its plan ref was committed and before the
  build (the auto gates, for example a null intent judge) re-runs with `mode: "build"`, that
  `plan_ref` and `confirm: "auto"` (it re-ran the whole planner). The build-mode `:rerun` gates run
  the intent (G1), command and hook id (G2) and scope (G3) checks again, after a fresh read of the
  task. A relaxed plan re-runs with the list this run sealed in the ref (8.9.2 rule); the once-only
  rule and the engine marker apply. A stop before the plan ref commit still re-runs the plan.
- Run-state checks: a `ready` run-state without a boolean `pr_ready`, a `pr_ready` that is not a
  boolean, a malformed `ci_write_back` and a `body_decided` that is not a count of the run-state's
  `auto_decisions` are run-state mismatches. A run-state from before 8.9.3 (no `ready`, no new
  key) resumes as before; it counts every resumed decision as in the PR body. The two statuses of
  `ci_write_back` must be the write-back's enums (`ledger_status` ok, failed, unavailable or none;
  `comment_status` posted, skipped, failed or none).
- (g) The P3 round carry (Max's ruling, option A): a park that holds a checkpoint carries its round
  count and findings fingerprint only through an accepted checkpoint. A refused checkpoint starts the
  plan audit at round 0 with no fingerprint (no `parked round ... carried` line). A park without a
  checkpoint carries them for the same task source, as before.

### Fixed

- `recover` is `none` for a transient stop after update-branch in the run. The why is:
  `the PR branch was updated in this run; a re-run cannot resume after update-branch`. Before, a
  run-state written by the re-review after the update (`reviewed:v2`) cleared the coder flag, and a
  CI timeout answered a doomed `rerun`. The check reads `state.prUpdated` only.
- `recover` is `none` for a transient stop in the auto gates of an in-run re-plan (unattended
  `plan_wrong`), after its new plan ref commit and before the build adopts it. The why is:
  `an in-run re-plan committed a new plan ref that this run did not adopt`. Before, it answered
  `rerun` with the old `plan_ref` and `freeze_digest`, which stops on a changed plan ref and spends
  the one automatic re-run. The engine sets the pending ref after the plan ref commit and clears it
  when `buildFromRef` adopts it.

### Not in this release (need Max's ruling)

- (h) the paged hasher relay: stopped with a proposal (see the PR body).
- The build-mode `:rerun` gates do not check the plan-mode blockers (change kind, new behaviour,
  IaC path, task id) again. For (f), a default or unattended launch checked them before its auto
  gates (any of them asks Max), so the re-run builds sealed facts that passed them; an attended
  `confirm: "auto"` launch never checks them, in plan mode or in the build. The IaC pre-push check
  still runs at the push. Adding them to every `:rerun` build would change what that gate refuses
  for existing launches.
- After a CI-timeout re-run, the final CI outcome (green or merged) does not reach the ledger: the
  recorded CI write-back is not posted again (before 8.9.3 the second write-back was skipped by its
  marker, with the same result).

### Tests

- `v893_batch_b`: (d) the `ready` milestone and its order, the CI-timeout re-run (no stats block,
  ready or CI write-back again), a `ready` run-state with no record, `pr_ready` false, an older
  `written_back` run-state, malformed keys, a failed record (fail closed), a failed write-back (not
  recorded), a merged PR at the CI resume, no `ready` after update-branch; (f) confirm auto and
  unattended re-runs as a build (no planner, the `:rerun` gates), a stop before the commit, the
  relaxed list; (i) the late decision in the CI write-back, none when attended or when there is no
  late one, a resume, a malformed `body_decided`; the README text; `recover` `none` after an
  update-branch with the `reviewed:v2` run-state and in the `:replan` auto gates; a
  `ci_write_back` status outside its enum.
- `v856_plan_checkpoint`: (g) a refused checkpoint carries no parked round and no fingerprint.
- `v890_recover`: an auto-gate stop after the plan ref commit re-runs a build; the update-branch
  case names the update-branch why. `v508_gh_identity`: `pr_ready` in every run-state.
- Pins: the agent counts (+1, `infra:state:ready`), the v403 READS rows, the v5010 prompt pins and
  the version.

## [8.9.2] - 2026-11-24

ccpmcwf 8.9.2 (yaadgaar `#116`, follow-ups of `#108` and `#115`; ADR-1409, ADR-1406, ADR-1411): the relaxed re-plan list is sealed in the plan ref, attended `auto_decisions` survive a resume, a resume at the review re-reads the PR head, and the engine re-run marker runs while the run lock is held. The dist grows from 479,110 B to 481,790 B (+2,680 B; cap 520,000 B, ADR-1353).

### Added

- The plan ref seals `relaxed` (top level, next to `held_out`): the items by which a re-plan
  relaxed round 0, `[]` when it relaxed nothing. A ref sealed before 8.9.2 has no key.
  `planRefProblem` refuses a `relaxed` that is not a list of non-empty strings.
- The build-mode `:rerun` auto gates pass the sealed list to the intent judge, so each relaxed
  item needs its approved, backed, fail-closed deviation again (ADR-1239). An attended
  `confirm: "auto"` build of a ref with a sealed non-empty list stops before the intent judge
  (`failed_check: intent`, "re-plan relaxed: ..."), as plan mode does. For that stop (plan or
  build mode) `needs_max_section` says to build without confirm auto (the interactive Build
  confirmation) or to run unattended (`--auto`); the re-run-with-confirm-auto advice would loop. The
  list comes from the sealed ref only, never from `recover.args` or the launch args.
- A resume at the review reads the PR on the forge first (`infra:pr-view:resume-review`,
  `pr_state.py view`). A PR that is not open, a head that is not the run-state's `approved_sha`, or
  a failed read stops with `needs_human` "resume at review refused: ..." (`stop_gate: resume`,
  class safety), before the PR-body check or the review writes anything. A failed read says to
  relaunch with the same `plan_ref`; a closed PR or a moved head says to check it, then re-plan. A
  `pr_open` run-state with no PR number is a run-state mismatch (the check is never skipped).

### Changed

- `recover`: a relaxed plan built in the run (an unattended plan launch, or an in-run re-plan)
  re-runs with `confirm: "auto"` when the built ref carries the same sealed list. A ref sealed
  before 8.9.2 keeps `none` ("a relaxed re-plan whose plan ref was sealed before 8.9.2"); a sealed
  list that differs from the run's gives `none` ("a re-plan changed the relaxed list").
- The run-state holds `auto_decisions` in an attended run too (it held them only in an unattended
  run), so a resume keeps the decisions of the stopped run. A run-state whose `auto_decisions`
  is not a list of `{gate, decision, reason}` strings is a run-state mismatch. A run-state without
  the key (before 8.9.2) resumes as before.
- The engine re-run marker (`infra:run-lock:rerun`) runs in main's cleanup after the teardowns and
  before the run lock release (it ran after the release). The held lock now serializes the
  marker's read-then-replace, so two runs of one task cannot both pass it in the few seconds
  between. A stop result's `agents` count includes the marker agent. The teardowns run inside the
  same try, so the lock release runs whatever they throw. A Stop that escapes main's cleanup never
  passed the marker, so its `rerun` becomes `none` ("the stop never passed the engine marker step").
- README "Recover": the marker is not tamper-proof (a role with Bash can delete or backdate it and
  win back one re-run); the "can only take a re-run away" wording is gone.

### Not in this release (need Max's ruling)

- (d) the duplicate stats block and CI write-back of a CI-timeout re-run: open, see yaadgaar
  `#116`. (e) a run-state right after `adoptUpdate`: dropped by Max; a stop after update-branch
  keeps `recover` `none`, and the D4 check is not relaxed.

### Tests

- `v892_batch_a`: the sealed list, the `:rerun` deviation check (pass, missing, not fail-closed),
  the pre-8.9.2 ref (`none`), the attended stop, a malformed list; attended `auto_decisions` in
  every run-state and across a resume, a malformed list; the PR-head read at a review resume (same
  head, moved, failed read, closed PR) and none past the review; the README text.
- `v890_recover`: the B1 tests re-run now; the marker runs before the lock release; the cleanup
  halt tests inject into a teardown (the lock release runs after the result); a stop that escapes
  the cleanup gets `none` and the lock is still released.
- `v820_hardening`: a fake clock of 50 ms per call over 3,000 entries trips the 120 s wall-clock
  backstop (`^socket walk over its wall-clock backstop`); red with the backstop removed.

## [8.9.1] - 2026-11-24

ccpmcwf 8.9.1 (yaadgaar `#115`): a busy host no longer degrades the sandboxed gate runs (coverage, mutation, the scratch-copy runs) to `not_run`. The dist stays at 479,110 B (cap 520,000 B, ADR-1353).

### Fixed

- `sandbox.py`: the socket walk (of `/etc` and `/nix/var`, before every sandboxed run) capped
  its time in wall clock (3 s). On a loaded GitHub runner (`node --test` runs the test files in
  parallel) the walk of a few thousand entries passed 3 s, so `plan` refused with
  `socket walk over its caps (50000 entries, 3 s)` and `cover_diff` gave `not_run` (the
  `8.0.0 G2-1` CI flake). The same could happen to a real run's gates on a busy host. The time
  cap now counts this process's CPU time (`time.process_time`), which host load does not
  stretch. The entry cap (50,000) and the CPU cap (3 s) are unchanged, so the cost bound is
  the same. A 120 s wall-clock backstop remains for a hung file system.
- A cap hit names the cap and what it measured: `over its entry cap (more than 50000 entries,
after <n> s CPU)`, `over its CPU cap (3 s CPU, <n> entries)` or `over its wall-clock
backstop`.
- `cover_diff.py`, `mutants.py` and `scratch_copy.py` pin the new `sandbox.py` sha256.

### Tests

- `v820_hardening`: a plan run whose `time.monotonic` advances 2 ms per call (a loaded host,
  made exact) walks 3,000 entries over more than 3 s of that clock and is not refused (red on
  8.9.0 with the CI reason, with or without `/nix/var`); about 0.1-0.3 s idle. A cap hit names
  the entry cap. The first SIGSTOP/SIGCONT throttle version (20,000 entries, 15-84 s) was red
  on 8.9.0 only where a `/nix/var` walk added CPU.

## [8.9.0] - 2026-11-24

ccpmcwf 8.9.0 (yaadgaar `#108` step 6, ADR-1387, ADR-1397, ADR-1406): `recover` on every stop result, and the skill re-runs a transient stop once. The engine derives `recover` in script code from the stop class and its own resume facts; no reason text and no agent decides it. The dist grows from 474,907 B to 479,110 B (+4,203 B; cap 520,000 B, ADR-1353).

### Added

- Every result carries `recover` (null on `ok` and `awaiting_confirmation`): safety
  `{action: "none"}`; judgment `{action: "ask", options}` (the script options, for a human only);
  mechanical (`resume_with: "build"`) `{action: "resume_build", args: {mode: "build", plan_ref}}`;
  transient `{action: "rerun", args}` or `{action: "none", why}`.
- A transient re-run's `args` hold `mode`, the resume handle and `rerun_of` (this run's nonce). A
  plan launch stopped before its build re-runs the plan (with the parked `checkpoint` when there is
  one). A launch that reached the build re-runs the build with `plan_ref`: from the start (no
  builder wrote yet), from the freeze (`freeze_digest`, at the coder) or from the last run-state
  milestone (the step after it). A plan launch that built in the same run adds `confirm: "auto"`,
  so the intent, command and scope gates run again; so does a build that re-planned and built the
  new plan in the run (unattended `plan_wrong`). Each re-entry is at or before the failed check.
- No clean resume point gives `action: "none"`: test writers wrote before the freeze, the frozen
  tests changed after it, a coder or test writer wrote after the last milestone, an update-branch
  merge moved the worktree before its re-review's run-state, or the plan park left the draft in the
  worktree. The no-args return carries `recover` too (safety, none).
- A relaxed plan built in the run (unattended plan launch or in-run re-plan) answers `none` (review
  B1 of #116): the relaxed list is not sealed in the plan ref, and the build-mode `:rerun` gates get
  no list, so a re-run would skip the per-item deviation check. The list never goes into
  `recover.args`.
- `args.rerun_of` (any mode): a run nonce other than this run's (typeof checked before
  `NONCE_RE`). The engine records it in `auto_decisions` (gate `rerun`) and answers `none` to a
  second transient stop: at most one automatic re-run per user launch.
- The engine-side once-only guard (Max's ruling on #116): a result with `action: "rerun"` checks
  and sets `<git-common-dir>/fleet/reruns/<task id>.json` with the new `parked.py rerun` mode
  (`infra:run-lock:rerun`, after the lock release). Another run's marker under 24 h old gives
  `none` ("already re-run once (engine marker)"), so a skill that drops `rerun_of` cannot loop.
  A malformed, unreadable or future marker, a bad relay, or a stop before the run lock (no task
  id) also gives `none`. The marker only removes a re-run. A transient stop before the run lock,
  such as a null intake result, therefore no longer re-runs. A human launch within 24 h of an
  automatic re-run of the same task gets `none` on a transient stop.
- The skill (`build-task`): a new section "Recover". On `rerun` it re-launches the same Workflow
  once, in the same turn, with the stopped launch's args minus `checkpoint` and `freeze_digest`, a
  fresh `run_nonce` and every key of `recover.args`; `ask` shows the options verbatim and stops,
  never picks one; `none` means no automatic re-run (the per-gate rules, such as the `relaunch`
  stop's next-turn re-launch, still apply). It keeps `rerun_of` in every later launch of the request
  until the next human message, and reports each automatic re-run. A CI-unresolved re-run posts the
  CI write-back once more.

### Changed

- The class, gate and options ride on the `Stop` object, with its place in the run's stop order
  (review S3 of #115). A cleanup step that halts and swallows its own stop (the park, a CI
  write-back, main's teardown) no longer relabels the real stop's gate or options; when it is more
  severe (safety > judgment > transient), the result takes that class, so a swallowed relay
  mismatch blocks the re-run (ADR-1406). A stop raised before the real one does not count.
- The CI write-back after a stop takes its stop code from the real Stop's gate.
- `docs/stop-classes.md` regenerated (the `rerun_of` argument stop, safety).

## [8.8.0] - 2026-11-24

ccpmcwf 8.8.0 (yaadgaar `#108` step 5, ADR-1397): a stop class on every stop site. The class is fixed in script code at each site; no agent grades it. No stop becomes a repair (step 6 adds `recover` and the skill re-run, keyed on the class). The dist grows from 471,307 B to 474,907 B (+3,600 B; cap 520,000 B, ADR-1353).

### Added

- `halt(cls, status, msg, gate)`, `stop(cls, status, reason)` and `planFindingsStop(cls, ...)`
  take the class first: `"s"` safety, `"m"` mechanical, `"t"` transient, or a `J_<NAME>`
  judgment const that carries its 2-3 options (built in script code; symbols filtered by
  `SYMBOL_RE`). An unknown code is safety. 341 call sites: safety 310, judgment 29, transient 5
  (a site with a condition counts in both of its classes), plus the two that pass their caller's
  class on. No call site is mechanical: the hasher relay-cap stop stays safety (paging it needs a
  `hasher.py` change, and a re-run would overflow again).
- The result carries `stop_class` next to `stop_gate` (null on `ok` and `awaiting_confirmation`).
  The direct stops set it too: an auto-confirm check failure (safety), `resume_with: "build"`
  (mechanical) and the no-args return (safety).
- Every judgment stop returns `options`. New judgment options: the caller-check read limits, an
  unsupported required gate (run unattended, or edit the task), the spent test, code, review and
  CI-fix rounds, the pr-opener's title and body, a refused plan audit.
- `docs/stop-classes.md`: every site, in source order, with its function, gate, class and reason.

### Changed

- The run budget stop is safety (not its own class): it must never be repaired or re-run.
- The two local closures named `stop` (`heldOutRun`, `surfaces`) are `hoStop` and `relayStop`.
- `ciWriteBack` restores `stop_class` with `stop_gate` after its write-back.

### Fixed (review of #115)

- B1: a `hook_surface.py` error is always safety, with the confirmation text. 7.4.0 gave any
  hook-surface error that held `HTTP None` the re-run text, but `hook_surface.py` makes no GitHub
  call and its errors name repo files: a file `.github/workflows/HTTP None.yml` turned the stop
  into a re-run. Only a `ruleset_surface.py` error in its own shape (`repo <slug>`, `rules of
<slug> branch <branch>` or `org rulesets of <owner>`, then `not readable (HTTP None`; anchored,
  and no slug or branch holds a space) is transient with the re-run text.
- S1: the coverage scan refuses `halt`, `stop` or `planFindingsStop` used as a value (an alias such
  as `const h = halt` would hide a site).
- S2: `stop()` reads the class code as an own key of `STOP_CLASS`: `constructor` and the other
  prototype keys are safety.
- `docs/stop-classes.md` is generated by `tests/stop_classes_doc.mjs` (`--check` mode; the test runs
  it), and its tables carry `<!-- prettier-ignore -->`, so the hook leaves them as written.

### Tests

- `v880_stop_class` (new, 19 tests; the review added the alias scan, the prototype keys, the
  generated table and the two hook-surface tests): the coverage scan (every site names a class; a new
  unclassified site fails), the judgment consts, the safety categories pinned safety, the table
  matches the source, and `stop_class` in the result (null, transient, safety, judgment with
  options, mechanical, an argument stop).
- Changed on purpose: the `halt` stubs and source regexes take the class argument
  (`build_task_run`, `v4_s3`, `v840_agent_types`, `v800_gate_tools`, `v730_review_no_pr`,
  `v821_origin_relay`, `v855_judgment_routing`); `v403_schema_types` (READS entries for `J_SYMS`, `stop` and `hookReadStop`);
  `v740_review_lows` (a `hook_surface` error holding `HTTP None` keeps the confirmation text);
  `v800_coverage` G2-1 prints the program's reason when the status is not `ran` (CI flake aid; the
  assertion is unchanged).
- Version pins: 8.7.0 -> 8.8.0.

## [8.7.0] - 2026-11-24

ccpmcwf 8.7.0 (yaadgaar `#108` step 4, ADR-1397, ADR-1387): mechanical repairs and the transient gap. Each repair is fixed in script code at its site, runs once, and is recorded in `auto_decisions`; a second failure stops as before, and every safety check runs on the repaired attempt again. The dist grows from 470,417 B to 471,307 B (cap 520,000 B, ADR-1353).

### Added

- Transient: `dispatch` retries a null agent result once on the same model, agent type and label
  when the step is read-only (agent type `ccpmcwf:judge`); `auto_decisions` gate `transient`,
  decision `retry`. The runtime returns null for both a terminal API error and a skip in the UI,
  so a judge step the user skips runs once more (a second skip stops). A write step (any other agent type) keeps
  the stop: its first attempt may have written. The role path (`callRole`, `retryOnDrift`) is
  unchanged: `roleAgent` already retries a null once on the role's fallback tier, and every role
  has one, so its stop is already the second null.
- Mechanical, PR body: a refused test block (`prTestsStep`: `claims` shape, program `error`, block
  sha256) or stats block (`statsStep`: program `error`, block sha256) is written once more as
  `<label>:regen` (`pr-body`, `regenerate`). The blocks are written between their markers, so a
  second write is the same write. The safety checks stay first: program identity, a relay digest
  or args mismatch (both blocks; Max, review of #114), the `### Unattended run` header, and (moved
  ahead of the rewrite) a truncated claims list.
- Mechanical, relay size: one symbol whose inline caller output is over the 65536-byte relay cap
  goes on the on-disk caller path (`relay-size`, `page`) instead of stopping. Left as stops: one
  symbol over the on-disk summary cap (no smaller unit), and the hasher relay cap (gate
  `relay-size`; no paged hasher relay exists, and adding one changes `hasher.py`).
- Budget: `budgetStop` also runs before each later code round until the first build commit,
  before each test-writer round after the freeze (fix_tests and augmentation rounds, before the
  writers write) and before each review (after the `pr_open` run-state). Each stop returns
  `freeze_digest` and `plan_ref`; the code and test stops resume at the coder (frozen resume),
  the review stop from the run-state at the review. Not checked: the test rounds before the
  first freeze (no saved state resumes them; the workspace step refuses the writers' uncommitted
  files) and the code rounds after the first commit (the run-state resume refuses the coder's
  uncommitted edits; the review check bounds each fix cycle).

### Changed

- `autoDecide` logs `auto: ...` in an attended run (was `unattended: ...` in every run), and an
  attended result carries `auto_decisions` when it holds an entry (the run-state keeps them only
  in an unattended run, as before).
- A build resumed from a run-state keeps this run's own decisions after the resumed ones (was: the
  resumed list was dropped when this run had any).
- `args.checkpoint`: `run` and `sha256` must be strings (`NONCE_RE.test(undefined)` matched
  "undefined", and an array of one 64-hex string passed the sha256 test).
- The build-task skill relays the `auto_decisions` of an attended run too.

### Tests

- `v870_mechanical` (new, 15 tests): the null retry (read-only step, a second null, a write
  step), the test and stats block rewrites (once, a second refusal, a relay mismatch and a truncated
  claims list stop first),
  the on-disk handoff of one symbol over the relay cap, the budget stops before a code re-round,
  a fix_tests writer round and a review (each with its resume), no check before the freeze or
  after the first commit, and the `args.checkpoint` shape.
- Changed on purpose: `v710_block_flow` (ex8, ex9, ex10; ex12 and ex14 assert no rewrite), `v740_error_routing`,
  `v600_s3` (the stop now names `<label>:regen`); `v630_flow` (one symbol over the relay cap goes
  on the disk path); `v600_s4` (`statsStep(tag, again)`); `v403_schema_types` (the READS counts
  of the new reads).
- Version pins: 8.6.0 -> 8.7.0.

## [8.6.0] - 2026-11-24

ccpmcwf 8.6.0 (ADR-1403, yaadgaar `#113`; part of `#108`): the build collapses the whitespace inside the lines of the dist workflow. The dist shrinks from 511,254 B to 470,417 B (40,837 B freed) under the unchanged 520,000 B cap (ADR-1353). The source stays readable. No behaviour change: the esbuild `--minify-whitespace` check passes, and an acorn AST of the old and the new dist is the same.

### Changed

- `scripts/build-workflow.mjs`: `buildWorkflow` is now `stripLines` (the old line cut) and then
  `collapse`, a dependency-free tokenizer. It drops each space or tab run outside string, template
  (with nested `${}`), regex and comment text. It keeps one space where two tokens could join: two
  word characters, `+ +`, `- -`, `/ /`, `/ *`, `- >`, `< !`, a digit and `.`, `? .`, and a regex
  literal followed by a word. Newlines stay, so line numbers and the column-0 definitions do not
  change. The lines from a `// <NAME>_BEGIN` marker to the next `// <NAME>_END` marker stay as they
  are (gen.mjs and the test harness rewrite those tables in the dist). A string, template or regex
  that does not close fails the build.
- `scripts/changed_defs.py`: `gen_build` ports the collapse byte for byte (`gen_collapse`). A
  literal that does not close gives no build, so the dist is scanned. The PROGRAM_SHA256 table
  changes with it.
- The size citations move from ADR-1316 as amended to ADR-1353 (build-workflow.mjs header, README,
  size tests).
- Transition: an 8.5.7 fleet sees an 8.6.0 dist as not fresh, and an 8.6.0 fleet sees an 8.5.7
  base dist as not fresh. Then the dist is scanned (the L2190 callers-gate stop can come back)
  until the plugin and both ends of the diff are 8.6.0.

### Tests

- `v860_dist_collapse` (new): the collapse rules, the kept literals and marker tables, the build
  failure on an open literal, the line count, a committed-dist check with its own literal
  stripper (no droppable space), at least 35,000 B freed against `stripLines`, the same column-0
  definitions for changed_defs.py, and `--check` exits non-zero (never skips) when npx fails.
- `v701_build_parity`: new parity fixtures for each collapse branch and an open-literal case; the
  "trailing whitespace inside lines is kept" fixture is now "trailing whitespace is dropped"; the
  deviation variants use the collapsed `const a=1;` and add two collapse deviations.
- `v631_dist`: the line check compares the non-whitespace characters of each line; the
  `FLEET_VERSION` checks read `const FLEET_VERSION="`.
- `v730_review_minors`, `v853_caller_budget_doclock`: the agent-cap fault injection replaces
  `MAX_AGENTS=100` and asserts that the replace changed the dist.
- `v701_generated_mismatch`: the dist hand edits replace `a+1` and `b*2` and assert that the
  replace changed the dist.
- `size_guard`, `v503_dsn_precheck`, `v504_pycache`, `v631_dist`: cite ADR-1353 (and ADR-1403).

## [8.5.7] - 2026-11-24

ccpmcwf 8.5.7: the dist workflow shrinks from 519,132 B to 511,254 B (7,878 B freed) under the 520,000 B cap (ADR-1353), to make room for yaadgaar `#108` step 4. No behaviour change: each split string concatenates back to the same text, the v5010 prompt snapshots pass unchanged (no pin re-pinned, no prompt text shortened), the full suite passes, and no safety check's condition or order changed.

### Changed

- Prompt fragments built once (3,737 B): eleven more shared strings (`AS_WRITTEN`, `RECOMPUTES`,
  `COPY_ALL`, `EXIT_STDERR`, `PRINTS_ONE`, `READ_ONLY_NO`, `ONE_CMD`, `NOT_DIGEST`, `RELAY_MISMATCH`,
  `OTHER_ARGS`, `SAME_PLAN_REF`) join the 5.0.10 fragments; the text each prompt builds is the same.
- Shared schema types (3,016 B): `STRS`, `BOOL` and `INT` move into the schemas section, and
  `INT_OR_NULL`, `BOOL_OR_NULL`, `STRS_OR_NULL` and `STATUS_PROP` join them; the schemas and
  `PROGRAM_OUT` use them, and seven inline copies of `PROGRAM_OUTPUT` use the constant. The JSON of
  every schema is the same.
- Trailing comments move to their own line (664 B): the build drops comment lines, not
  comments after code.

### Removed

- `planRefEntryProblem` (461 B): no caller since 2.x (`2f17da3` dropped its last one).

### Tests

- `v403_schema_types`, `v502_relay_keys`, `build_task_run` (PATH re-check rig) and `v800_gate_tools`
  (gate rig) load the moved and the new constants; the `planRefEntryProblem` row of the v403 READS
  table goes with the function. `v4_s2` and `v740_role_text` match the source by the constant names
  (`STRS`, `BOOL`) instead of the inline schema text.

## [8.5.6] - 2026-11-24

ccpmcwf 8.5.6: a plan that plan-audit approved is not planned and audited again after a later stop, the re-plan round count survives a re-run, and a run has a budget of output tokens (yaadgaar `#108` step 3 + item 8, ADR-1397). Before 8.5.6 a re-run repeated the planner and the audit and reset the round count to 0.

### Added

- Plan checkpoint (P1). After an approving plan-audit, a stop parks a checkpoint in the parked
  findings: the planner's raw plan (held-out examples stripped), the audited doc's sha256 and path,
  the round, the prior round, the findings fingerprint, base HEAD, a sha256 of the task source
  (the input and each intake source's kind, ref and body) and `FLEET_VERSION`. The held-out
  examples go to their store (`held_out.py write`), never to the park; the checkpoint keeps only
  the store's sha256 and counts, and a resumed seal uses them. The stop result carries
  `checkpoint: {run, sha256}`; the build-task skill passes it back on the re-run. A plan-findings
  stop (including a plan sweep weakening verdict) parks no checkpoint, and neither does a stop
  after the plan commit took the doc (for example in `verify-plan-commit`; its `plan_ref` is
  returned unverified as before; a resume from there is open work).
- Resume. A plan run with `args.checkpoint` resumes only when the parked checkpoint hashes to that
  sha256 (the caller-held value is the trust anchor: the park sits in scratch), the task source
  hash (source bodies with whitespace collapsed; the bodies are intake's copy, so a copy that differs
  otherwise falls back to a full plan), base HEAD (the same commit; a base that moved by unrelated commits is not accepted) and
  `FLEET_VERSION` are the same, and the parked draft hashes to the audited sha256. Then
  `infra:unpark-plan` (new `parked.py unpark <worktree> <plan path> <scratch> <run> <sha256>`:
  clean worktree only, the bytes must hash to the sha256) copies the draft back, and every plan
  check runs on the parked plan: command allowlists, contract and criteria checks, secret-like
  paths, hook gate, both DSN checks, npm walk-up, caller check, format-plan, plan sweep. The
  planner and plan-audit do not run. A formatted doc with another sha256 stops at gate `scope`.
  Any other mismatch logs `checkpoint of run <run> not used (<why>): full plan`. A relaxed
  audited plan stays relaxed. The park is consumed once (moved to `parked/used` at the commit).
  The resumed seal's history counts the audit (`audits` 1) and names the run (`resumed_from`).
  `args.checkpoint` must be `{run, sha256}` (the run-nonce shape, 64 hex) and only in plan mode;
  anything else stops `needs_human`, as a malformed `freeze_digest` does.
- Round carry (P3). The park holds the round count and the last findings fingerprint. A re-run
  of the same task source continues the round count, and a first round whose findings repeat the
  parked fingerprint stops at once ("no progress") with options. A changed task source starts at
  round 0.
- Run budget (item 8). The measure is output tokens: the growth of the runtime's `budget.spent()`
  around each agent call (the counter the PR stats already use). The runtime reports output
  tokens only, for the turn's shared pool, so the count also holds the main loop's output while
  the run is busy, and no input tokens. With no runtime `budget`, no budget applies (the
  100-agent cap still does). Default `RUN_BUDGET` 600000 output tokens (the smoke-repo full
  plan+build runs spent 120-135k); the policy key `run_budget` (an integer 10000-100000000, in a
  profile or a `repos` override) replaces it. The check runs between steps only: before a re-plan
  round, after the approving audit (before the plan commit), and in build mode after the freeze
  (before the coder). Over it the run stops `needs_human` at the new gate `budget` (30 names) with
  options; the plan stop parks its checkpoint, the build stop returns `freeze_digest`.

### Changed

- `parked.py` gains `unpark`; `policy.py` accepts `run_budget`; the policy caps schema types it.
- Tests: `v856_plan_checkpoint` (a resumed run dispatches no `role:scope-and-plan` and no
  `role:plan-audit` and reaches `awaiting_confirmation`; 21 agents against 23 for today's re-run of
  the same parked plan in the harness, the two removed being the planner and plan-audit; fail-safe
  fallbacks; the hook gate, the command allowlist and the sweep fire on a resumed plan; P3 carry and
  reset; the budget stops and resumes in plan and build mode; the policy override; `parked.py unpark`
  and `policy.py` `run_budget` on the shipped programs; no checkpoint after the plan commit took the
  doc; a whitespace-only body difference still resumes; a checkpoint edited in scratch with the
  original `args.checkpoint`, or a changed draft file, is refused; a malformed or build-mode
  `args.checkpoint` stops; the resumed seal's history). Updated:
  `v801_run_lock` (a post-audit stop now writes the held-out store for its checkpoint; no chunk
  writer or commit runs), `v402_file_sha`, `v403_schema_types`, `v5010_prompt_snapshot` (the policy
  schema moves the three plan/build pins), `v740_readme` (30 gates), the version pins.

## [8.5.5] - 2026-11-24

ccpmcwf 8.5.5: a re-plan round that cannot help is not spent, and a plan-findings stop offers options (yaadgaar `#108` step 2, ADR-1397). Plan run wf_a5e02d51-28c used 45 agents and 3.7M tokens, spent 2 re-plan rounds on a finding the planner could not fix, then stopped with no stop gate and a raw list of findings.

### Changed

- The planner-contract problems that the script's own checks find after the role schema are re-plan
  findings (`planFindingsStop`, inside `MAX_AUDIT_ROUNDS`), at stop gate `contract`: an empty `plan_diff`
  or a non-string entry, a blank `tldr`, a `test_cmd` with no command, a bad `repo_obligations` entry,
  and `changed_symbols` not an array. A wrong JSON type or a
  missing key is role-schema drift as before (one planner retry, then a stop). In plan mode a bad criterion id, a duplicate id
  and overlapping `test_files` are re-plan findings too (`criteria refused`). Build mode (a sealed ref)
  still halts on them. Still a halt at once: the `test_cmd` and criterion `test_args` allowlists (gate
  `commands`), a missing `plan_path` or `criteria`, an unusable `plan_path`, and a plan path other than
  the ingested plan's (a draft at another path stays in the worktree, so a re-plan round cannot recover).
  The two allowlists run before any re-plan return, so a refused command halts at gate `commands` in
  every round, also when the same round has a re-plan finding.
- `human_only`: a finding that needs a human is tagged in script code at its producer. One producer has
  the tag: the caller check's "too common a name to check by grep" (more than 100 call-shaped hits). A
  `human_only` finding stops at once, with no re-plan round. The plan-audit findings come from an LLM;
  any `human_only` key in them is dropped.
- Progress fingerprint: each plan-findings round logs `plan findings fingerprint round <n>: <hex>` (the
  stop reason, symbol or criterion, and the finding text, normalised and sorted). When a round's
  fingerprint equals the round before it, the run stops at once: "<reason>: no progress (round n repeats
  round n-1)". The plan-audit refusal goes through the same function. The fingerprint covers the plan
  rounds of one run only: not the test and code rounds, the build-mode `plan_wrong` re-plan, or a parked
  prior from an earlier run (later steps of `#108`).
- Every plan-findings stop now has a stop gate (`plan` unless the site names one: `contract`, `audit`,
  `db`, `intent`) and an `options` list in the result: 2-3 choices the script writes. The build-task
  skill shows them as numbered choices. The first option names at most 5 findings by symbol or criterion
  id; a name that is not identifier-shaped (a plan-audit finding is LLM text) is left out.
- Plan mode stops before the planner when push access is a definite no (gate `push`); an unknown answer
  still goes on (ADR-1201). Before 8.5.5 plan mode only warned and the build stopped at its start.
- The plan surfaces step runs `plan_dsn` on the planner's draft, and the step, the hook gate and the
  secret-like path check now run before the caller check. The hook gate stops first; then a DSN in the
  draft is a re-plan finding, before any caller or format agent runs. The post-format `plan_dsn` check stays: it hashes the bytes the audit
  reads and the plan commit holds.
- Stop gates `plan`, `push` and `refs` (29 names). `push`: no push access (plan mode, the push probe,
  build start, the PR step, the test-block step). `refs`: a refs/replace ref exists (hasher, verify).
  Still on `role`: the PR-body phrase overflow and the pr-opener mismatches. Still on `hash`: hook config
  differs from HEAD, an augmentation original touched.
- Tests: `v855_judgment_routing` (also: a re-plan finding plus a refused `test_cmd` or `test_args` halts
  at gate `commands` in round 0; the plan-path mismatch halts at once; the DSN check reads after the hook
  gate; options drop names that are not identifier-shaped). Updated pins: `build_task_run` (each contract-drift shape pinned to its
  path: role-schema retry or re-plan round with the no-progress stop, the confusable and plan-audit round stops after round 1, the version, ARRAY_SITES), `v4_s4`
  (changing caller findings take 2 rounds, identical ones 1; the pre-round park uses a refused
  `test_cmd`), `v503_dsn_precheck` (the repeated DSN stops after round 1, gate `db`), `v508_gh_identity`
  and `v600_s1` (no push stops plan mode; gate `push`), `v600_s2`, `v622_fixes`, `v630_unattended` (gate
  `refs`), `v800_surfaces` (scripted plan surfaces relays carry the `plan_dsn` slot), `v507_digest_relays`
  (`plan_dsn` is a read-only retrying program), `v403_schema_types` (READS for the new reads),
  `v5010_prompt_snapshot` (the plan surfaces prompt), `v740_readme` (29 gates), and the version pins.

## [8.5.4] - 2026-11-24

ccpmcwf 8.5.4: `cap`, `rounds`, `audit` and `relay-size` each mean one thing (`role` and `hash` still cover other cases, which a later step classifies), and the plan_ref checks for fleet 2.1.3 and earlier give one plain refusal (yaadgaar `#108` step 1, ADR-1397).

### Changed

- New gates `audit`, `rounds` and `relay-size` in `STOP_GATES` (26 names). The plan-audit verdict stop
  after the re-plan rounds is `audit` (was `role`). The test-round and code-round exhaustion stops, and
  the `pre_freeze_hooks` stop after the last test round, are `rounds` (were `cap`); `cap` is now the agent
  cap only. The hasher relay-size overflow (`FLEET_HASHER_RELAY_CAP`) is `relay-size` (was `hash`).
  `role` and `hash` still cover other cases (`role`: no push access, PR-body phrase overflow, pr-opener
  mismatches; `hash`: refs/replace exists, hook config differs from HEAD, augmentation original touched),
  which a later step classifies. Stop texts and stop behaviour are unchanged. `ciStopCode` maps only
  `merge` and `review`, so the CI write-back codes do not change.
- The build-mode checks "plan_ref predates 2.1.4" (a `ref_path` ref), "plan_ref predates 2.0.3" (no
  `plan_facts.test_cmd`/`repo_obligations`/`commands`) and "plan_ref predates 2.1.0" (no `plan_diff` under
  confirm auto) now give one refusal, "plan_ref from an unsupported fleet version; re-run plan"
  (`LEGACY_REF`). Each check keeps its condition and its site, so an old ref still fails closed.
- Kept: the 6.0.0 checks ("sealed before 6.0.0" in build mode, "carries a plan commit of fleet 5.x" in plan
  mode). A scan of every `refs/fleet/` ref under `~/git` and `~/quinyx` found a live plan ref sealed by
  fleet 5.0.10 (`quinyx/actions`, `refs/fleet/t27794f97/plan`, its `fleet/` branch still on the remote);
  every other ref was sealed by 6.3.0 or later.
- Tests: `v854_gate_names` (the new names at each site, `"cap"` only in `reserve`, the plain refusal for
  each old ref shape). Updated pins: `build_task_run` (2.1.4 and 2.0.3 refusals, three code-round stops, the parked plan-audit stop),
  `v4_s4` (audit), `v4_s5` (test rounds), `v600_s1`, `v622_fixes`, `v740_hook_dir_allow`, `v800_augment`
  (rounds), `v505_hasher_relay` (relay-size), `v740_readme` (26 gates). README and the build-task skill name
  the new gates and the refusal text; the `hasher.py` marker comment names `relay-size`.

## [8.5.3] - 2026-11-24

ccpmcwf 8.5.3: doc and lock hits that the caller check auto-maps to dont_care no longer use the caller read budget (yaadgaar `#111`).

### Fixed

- yaadgaar `#111`: plan run wf_a5e02d51-28c (task `#108`) stopped `needs_human` with "changed_symbols misses
  or misplaces occurrences: FLEET_VERSION: 19 doc or lock hit(s) left to auto dont_care are over the caller
  read budget (4 reads of 50 entries)". A plan that bumps the version changes 16 or more pin symbols, so
  the caller check splits them into batches on the disk path. All batches share one budget of 4 reads,
  and each batch reads its `auto` lists before its `all` lists, so the first batch spent the budget and
  the last batch could not read its auto lists. The re-planner cannot fix that stop.
- The `auto` part (hits in doc and lock files, by the script's own list, never a doctest doc) is now
  always read and never draws on `CALLER_READ_BUDGET`. Each auto read gets a gate line. Every check on
  an auto read stays: the page shape, the digest and args checks, the count against `auto_count`, and the
  sha256 of the planner's map plus the auto list against the summary (a mismatch goes to the `all` read).
- Code hits keep the budget and the stop exactly as before: the `all` and `paths` reads still draw on the
  4 reads, and a list over them still gives "re-grep and map every hit" (or the update-merge refusal).
- Cost: one judge read dispatch per 50 doc or lock hits per caller check. These auto reads (and their
  digest and args retries) sit outside the 100-agent run cap, like path checks (`state.autoReads`,
  subtracted in `capped()`): plan and build share one cap in a same-run build, and the incident's re-plan
  round alone would add 11 agents. Their own bound is `CALLER_AUTO_PAGES_MAX` = 20 pages (1000 hits) per
  caller check; over it the run stops `needs_human` at the `callers` gate, naming the symbols and the hit
  count (map those hits in changed_symbols, which needs no read, or split the change). The finding "N doc
  or lock hit(s) left to auto dont_care are over the caller read budget" is gone.
- Tests: `v853_caller_budget_doclock` replays the real hit list of the stopped batch, also as a same-run
  plan+build under a lowered agent cap, and checks the 20-page auto bound
  (`tests/fixtures/v853_callers_b3.json`); three `v720`/`v740` tests that asserted the old finding now
  assert the reads and no finding.

## [8.5.2] - 2026-11-23

ccpmcwf 8.5.2: the intake check for a required gate that the census reports unsupported ignores quoted and opted-out text (yaadgaar `#107`).

### Fixed

- yaadgaar `#107`: `unsupportedRequired` (the `#94` intake stop, stop gate `gates`) fired on text that
  only describes a gate, for example a quoted earlier stop reason or "a real requirement such as
  'coverage must be 100%' still stops".
- A quoted requirement is ignored: a span in `"…"`, `'…'`, `` `…` ``, `“…”` or `‘…’` that holds both a gate
  term and a requirement word is cut down to the gate terms it names, so a requirement word outside the
  span still binds ("The rule "coverage must be 100%" must hold." stops). A span with only one of them
  stays in the text, so "The `coverage` gate is required." and "Mutation gate: `required`." still stop.
  The text is split into sentences first and spans are matched inside one sentence, so a span never
  joins two sentences. Every quote needs a non-word char (or the line start or end) outside it, so an
  apostrophe (`don't`, `task's`) or an inch mark (`5"`) never opens or closes a span, and a span never
  holds a quote char of its own kind, so the patterns are linear. Two stray quote chars of one kind
  that each sit next to a non-word char can still pair up inside one sentence; the span is cut only
  when it holds a gate term and a requirement word, and its gate terms stay. A quoted contraction keeps
  its span in the text (fail closed).
- An explicit opt-out sentence for a gate (it names that one gate and holds an opt-out phrase:
  "does/do/is/are not require(d)/need(ed)", "not required", "no need for", "optional"; for example
  "This build does not require the coverage gate.") is no requirement source for that gate. A sentence
  that names two gates and holds an opt-out phrase still requires each gate it names.
- Any other negation now states a requirement: "The coverage gate must not be skipped.", "Coverage must
  never drop below 90%." stop (before 8.5.2 a sentence with any negation word was ignored).
- An opt-out and a real requirement for the same gate conflict: the run stops (fail closed). An opt-out
  never cancels a requirement in another sentence. A sentence that describes a gate without quotes
  ("Intake stops every task that requires the coverage gate.") reads as a requirement; quote it.
- A real requirement ("Coverage must be 100%.", "This change requires the mutation gate.") still stops
  with the same reason.
- Under `--auto` (`args.unattended: true`) the run does not stop: it records the auto decision
  `gates: continue` (the gate is unsupported and will not run) and goes on; the gate's own program
  reports `not_run`, so the gate is in `gates_not_run`. Attended runs and policy-only unattended runs
  keep the stop (the policy is read after intake).

## [8.5.1] - 2026-11-23

ccpmcwf 8.5.1: the gate tool census reads the repo's `uv.lock` for the python coverage tool (yaadgaar `#106`).

### Fixed

- yaadgaar `#106`: the python coverage row of `gate_tools.py` now has tiers. When `<repo>/uv.lock`
  lists a `[[package]]` named exactly `coverage` from the PyPI registry and `uv` is on the
  cleaned PATH, the row is
  `uv run --frozen coverage`. Else it is PATH `coverage` when found, else `unsupported`. The
  census reads the lock and never runs `uv` or `coverage`.
- PR #106 review (S1): the uv tier credits `coverage` only from the PyPI registry. Every
  `[[package]]` named `coverage` must have exactly `source = { registry = "https://pypi.org/simple" }`.
  A `directory`, `editable`, `path`, `git`, `url` or `virtual` source, another registry, extra
  source keys or no source falls through to the PATH tier, so a coverage package from inside the
  repo is never reported (Max's ruling, 2026-11-23).
- Known limit (S2): the census does not know test_cmd. `cover_diff.py` runs `uv run ... coverage`
  only for a `uv run` pytest test_cmd, so the census row can say `uv run --frozen coverage` while
  the gate probes plain `coverage`.
- The lock is read only when it is a regular file of at most 16 MiB (16777216 bytes). A symlink,
  a FIFO, a directory, a file that is not UTF-8 and any parse or shape error fall through to the
  PATH tier; the program still exits 0.
- The venv tier (`.venv/bin/coverage`) is not built. The coverage gate run (`cover_diff.py`) is
  unchanged: it keeps the `--frozen` flags of a `uv run` test command.

## [8.5.0] - 2026-11-23

ccpmcwf 8.5.0: the intake relaunch gate passes a general delegation on a delegated launch (yaadgaar `#105`).

### Changed

- yaadgaar `#105` (Max's ruling A): the intake prompt classifies the launching turn's relayed human
  message and every answer carries a required `relay: {kind, text}` (`none`, `names_input`,
  `delegation`, `request`); `INTAKE_SCHEMA` requires it. The script decides in the new
  `relayDecision`, in plan mode and in the `intake:rulings` re-read: a missing or malformed relay
  halts with `relaunch` in every mode and on every status; a `request` halts in every mode; a
  `delegation` passes when `args.unattended` is true or `confirm` is auto or default (the re-read
  always), with a gate line and, in an unattended run, an `auto_decisions` entry (gate `relaunch`,
  decision `pass`); an attended launch (confirm ask, no `unattended`) still halts. The text is
  sanitised and cut to 200 characters. The `RELAUNCH_REASON` answer still halts first.
- PR #105 review R1, R2: the `intake:rulings` re-read halts with `relaunch` first on a
  `RELAUNCH_REASON` answer (as plan mode does) and on a `request` relay on any status; a
  `delegation` relay whose text is empty after trim is malformed; the relay text sanitiser also
  replaces C1 controls and U+2028/U+2029 with a space.

### Deploy

- Update the plugin to 8.5.0 and start a new session.

### Tests

- Nine new files `v850_relay_*` (prompt, pass, attended, missing, malformed, request, absent,
  hijack, rulings).
- The harness `fillPrograms` gives an `intake` or `intake:rulings` stub with no own `relay` key
  `{kind: "none", text: ""}`.
- v5010 prompt snapshot: PINS re-printed (plan and build pins move, probe unchanged). Checked:
  with the prompt and schema edits reverted every pin is 8.4.0's.
- v403 READS gains a `relayDecision` block; the version mirrors move to 8.5.0.
- `v850_relay_rulings` and `v850_relay_malformed` gain the review R1, R2 and sanitiser cases; v403
  READS gains a `rereadBrief` block (`it.reason`).

## [8.4.0] - 2026-11-20

ccpmcwf 8.4.0: every agent under a ccpmcwf agent type with omitClaudeMd; the safety rules in the agent bodies (yaadgaar `#25`, steps 2-5).

### Added

- yaadgaar `#25` (ADR-1348; the 8.3.5 canary showed `omitClaudeMd` works for `ccpmcwf:judge`
  under Workflow `agent()`): three agent types beside `ccpmcwf:judge`, each with
  `omitClaudeMd: true`, `model: inherit` and the judge's deny list of mutating yadgar and
  yaadgaar MCP tools:
  - `ccpmcwf:builder` for `scope-and-plan` (with its audit fix), `fleet-test-writer` and
    `fleet-coder`: Write and Edit, no NotebookEdit;
  - `ccpmcwf:infra-writer` for `fleet-pr-opener` (gh and its body file) and every infra write
    step (workspace, run lock, build dirs, format, plan commit, chunk writers, state and freeze
    refs, held-out store, park, stop save, commit, push, PR state changes, PR stats and tests,
    review cleanup, re-plan, test DB, comment post): Write for the chunk and body files, no Edit;
  - `ccpmcwf:yaadgaar-writer` for `infra:yaadgaar-writeback`: `mcp__yaadgaar__edit_task` only,
    no Bash, Write or Edit.
- Each agent file's body (its system prompt) carries the user's safety HARD RULES word for
  word from `~/.claude/agent-instructions.md`: No Terraform (with the CI auto-plan and
  pre-commit exemptions), No `tf-local-*` Container Exec, Apply / Import (Shared Infra),
  1Password MCP Is Read-Only, Branch First, Merging by Repo Owner, No Hook Bypass, No
  Co-Author Attribution. The body, not a shared role file, because it reaches every agent (the
  infra steps run no role file), costs no dist bytes and no role-file reads, and changes no
  role file, so no role hash pin and no prompt text moves.

### Changed

- Every `agent()` call runs under a ccpmcwf agent type. `agentT` (the one `agent()` call) stops
  the run (`stop_gate: "contract"`) on a call with no type or an unknown one; `roleAgent` takes
  each role's type from the new `ROLE_AGENT` table and stops on a caller that names another.
- `plan-audit` and the plan-mode `gate-change-nonweakening-sweep` run as `ccpmcwf:judge` (both
  only read and report); `pr_state` view and logs (`infra:pr-view`, `infra:ci-logs`) too.
- README: the threat model names the closed CLAUDE.md channel, the agent types and their tools,
  and what stays open (managed policy files, the target repo's own CLAUDE.md: untested).

### Notes

- Test v840_agent_types: the four agent files, `omitClaudeMd` on each, the safety block (same in
  every file, sha256 pinned, byte-equal to the live source where it exists), each type's deny
  list, `ROLE_AGENT`, the tools each role file asks for, the type of every agent of the happy
  plan and build run, and the `agentT` refusal. The test harness (`WANT_AGENT`) now throws on any
  agent call whose type is not the expected one for its label, so every scenario of the suite
  checks the mapping.
- v5010 prompt snapshot: the three plan/build pins move only because `opts.agentType` is in the
  digest (probe unchanged). Checked: with `agentType` mapped back to 8.3.5's (`ccpmcwf:judge`
  where it was, else absent) every pin is 8.3.5's.
- The live-source byte check of the safety block fails on purpose on a machine whose
  `~/.claude/agent-instructions.md` changed (copy the sections again and re-pin); CI has no such
  file and skips it.
- Dist 506570 bytes (8.3.5: 504678); role files unchanged.
- The new types need `/reload-plugins` (or a new session) after the update.

## [8.3.5] - 2026-11-20

ccpmcwf 8.3.5: canary for yaadgaar `#25`: omitClaudeMd on the ccpmcwf:judge agent.

### Changed

- yaadgaar `#25` (step 1 of Max's ruling A, 2026-11-19): `agents/judge.md` sets
  `omitClaudeMd: true` (Claude Code v2.1.271 or later). Every probe-mode agent (preflight and the
  role read) runs under `ccpmcwf:judge`, so a probe run shows whether the user, project and local
  CLAUDE.md files (and AGENTS.md) still reach a Workflow agent. The other steps (every agent()
  call under a ccpmcwf agent type, the safety rules in the role files, the README threat model)
  wait for the canary result.

### Notes

- Test v835_omit_claude_md pins the field and that the probe-mode agents run under
  `ccpmcwf:judge`.
- Only the version and the field change; the dist is 504678 bytes.

## [8.3.4] - 2026-11-20

ccpmcwf 8.3.4: placebo mutant control and code-judge tamper signatures (yaadgaar `#79`).

### Added

- yaadgaar `#79`: the mutation gate runs a placebo mutant. After the green baseline, `mutants.py`
  appends one comment line with a random token to every file it will mutate and runs the suite
  once, with the bound and the deadline of a mutant run. Every file is put back in a `finally`
  block before any result is printed. A red placebo run (or one past the bound) gives `not_run`
  "placebo mutant killed: the suite fails on a comment-only change (exit N); no mutant run", and
  no mutant runs. This catches a source that hashes its own file (every mutant would count as
  killed) and a flaky or byte-sensitive suite. Max ruled flag-only (2026-11-20): the result flags
  the PR through `gates_not_run` and is no new stop; the ADR-1318 rule (a later round that gives
  `not_run` after findings stops at `gates`) is unchanged. A deadline hit in the placebo run is
  `partial` ("N of M not run"); a placebo run that cannot start the test_cmd (exit 4, 5, 126
  or 127) exits non-zero, as a mutant run does. The output keys are unchanged; one extra test
  run per gate run.
- yaadgaar `#79`: the code judge's step 9 "Dodges" lists gate-tampering signatures as advisory
  findings: `os._exit` or `sys.exit` outside an entry point, the `coverage` API,
  `sys.settrace`, `sys.setprofile` or `sys.monitoring`, a module that reads or hashes its own
  `__file__` or source, and an `atexit` handler that sets an exit status.

### Notes

- The held-out and coverage verdicts stay in-process limits by design (ADR-1152, ADR-1325); the
  README threat model says so and names the residual of the placebo (a source that hashes its
  AST or `__code__`, not its bytes).
- The dist is 504678 bytes (only the version and two sha256 pins change).

## [8.3.3] - 2026-11-19

ccpmcwf 8.3.3: role fact notes and relay robustness (yaadgaar `#102` and `#97`).

### Fixed

- yaadgaar `#102`: the memory line of the ten roles that may consult memory says a recalled note
  that states a measurable repo fact (tool scope, CI checks, config, versions) is a lead, not
  evidence: measure it in this run from the config and CI files and cite file:line. The test
  writer, intent judge, PR opener and gate sweep gain the observed-state-wins clause.
- yaadgaar `#102`: the `memory_notes` field line of those roles asks a note that states a repo
  fact to end with "(observed at <short sha>, <file:line>)".
- yaadgaar `#102`: `/build-task` offers to store only the `memory_notes` that carry that tag, and
  keeps the tag in the stored memory text; the other notes are shown only.
- yaadgaar `#97`: a preflight `path_check` relay that does not check out (run wf_b025a832-dc0
  stopped on a digest mismatch with no retry) gets one standalone PATH check on a fresh agent one
  model tier up (opus). A second unusable relay still stops at `iac`; a relay that checks out
  and names a real tool still stops at once, with no retry.
- yaadgaar `#97`: the sealed plan ref is cut into chunks of at most 2000 characters
  (`PLAN_CHUNK_CHARS`, was 4000), so each plan-chunk writer copies half as much and a bad chunk
  is cheaper to rewrite. The per-chunk sha256 and the whole-payload seal are unchanged. The
  run-state, park and held-out chunks keep 4000 (the held-out store's chunk cap counts chunks).
  A writer still takes at most 8 chunks, so a plan ref over 16000 base64 characters now needs
  one more writer per 16000 characters.
- The dist is 504678 bytes.

### Notes

- yaadgaar `#97` next step 3: `infra:callers` and `infra:read-state` already run on sonnet
  (8.2.1, `#82`) and their retries on opus; the haiku data in `#97` came from older runs. No
  model changes; a test now pins both rows.

## [8.3.2] - 2026-11-19

ccpmcwf 8.3.2: follow-ups to 8.3.0 (yaadgaar `#101` and `#103`).

### Fixed

- yaadgaar `#101`: a re-plan round that relaxes round 0 (for example a criterion text shortened
  with no finding naming it) is now a `warnings` entry in the run result (`gate`
  `re-plan-relaxed`, the criterion, the round and the reason), not only a gate-log line. Under
  confirm "ask" (and an unattended run that asks) the `confirm_reason` names it too. Max's
  ruling: a warning, not a stop; every existing stop and the intent judge's check stay.
- yaadgaar `#103`: the run lock's heartbeat is refreshed at each build-mode gate. Every
  build-mode hasher step (one before and one after each judge) passes the lock's task id and
  nonce to `hasher.py`, which runs the new `parked.py beat`. A beat rewrites only the heartbeat
  of a lock that holds this nonce and never creates, moves or claims one. No agent is added.
- yaadgaar `#103`: the header of `v830_ruleset_checks.test.mjs` no longer says the planner gets
  the required checks before its first round; they reach re-plan rounds, plan-audit and the PR
  opener (Max kept the ruleset read where it is).
- The dist is 504246 bytes.

## [8.3.1] - 2026-11-19

ccpmcwf 8.3.1: yaadgaar `#99` option (a), approved by Max on 2026-11-19.

### Changed

- yaadgaar `#99` (a): the secret-like path check refuses real secret-file shapes only. A source
  file whose name holds "secret" (for example `secrets.py`, `test_output_scan_secrets.py`,
  `secret_store.go`) is no longer refused, unless it sits under a `secret/` or `secrets/` dir. A
  `*secret*` name that is not a source file (`secrets.yaml`, `client_secret.json`, `secret.txt`)
  still stops. New refusals: a `secret/` or `secrets/` dir, `*.p12`, `*.pfx`, `id_dsa*`,
  `id_ecdsa*`, `id_ed25519*`, `kubeconfig*`, `.netrc`, `.npmrc`, `.pypirc`, and a name after a
  backslash. The dist is 503587 bytes.

## [8.3.0] - 2026-11-19

ccpmcwf 8.3.0: a batch of relay, gate and PR-text fixes (yaadgaar #84, #87, #90 to #96, #98 to #100).

### Fixed

- #91: load-ref and load-parked read the plan and parked messages in parts of 8000 code points
  (was 32000), so each part relay stays under the Bash inline limit. A bad part is read again
  one model step up, and a bad part 0 is checked against q0's content.
- #92: the hasher relay may wrap the hex in quotes or whitespace; the compare stays exact. A
  mis-copied `file_sha256` of the shipped program is retried as a digest miss.
- #90: the PR stats block says "Built with ccpmcwf". A block with the old "Built with ccpm
  fleet" prefix is still found and replaced.
- #87: the PR title comes from the plan tldr (first line, no absolute path tokens), not from the
  intake slug.
- #93: an intent judge answer that files a plan_diff entry neither as a deviation nor as
  bookkept gets one re-ask that names the unfiled entries. The second answer is checked again.
- #96: the lock-held message names /workflows and the run nonce, and no longer says that a dead
  session means a dead run. The lock carries a heartbeat that a re-claim refreshes; a lock is
  stale when its heartbeat (else its start) is over 12 h old.
- #98: a uv test_cmd carries its uv env in the command, so a run without the prefix does not
  create a `.venv` in the worktree. The build env note says a nested `$(...)` needs its own
  prefix. An ownership stop after the test writers saves their output under a ref, then cleans
  the worktree, so a rerun needs no manual stash.
- #84: the sandbox forge test writes its file aside and renames it over, so a reader never sees
  an empty file (the CI flake).
- #100: a symbol of an earlier round no longer counts as dropped while the new plan's interface
  or the latest plan-audit finding still names it.

### Added

- #94: a task that requires a gate the preflight census reports unsupported stops at intake,
  before scope-and-plan, with needs_human. A task that only mentions the gate goes on.
- #95: the ruleset read collects the required checks of the branch rules (required workflows
  and status checks). The plan ref seals them; the planner (re-plan rounds), plan-audit and the
  PR opener get them as `required_checks`.
- #99: the secret-like path check also runs at plan time, before the surface reads and
  plan-audit.

### Changed

- The dist size guard is 520000 bytes (ADR-1316, amended 2026-11-19 by Max; was 495000). The
  dist is 502943 bytes.

## [8.2.5] - 2026-11-19

ccpmcwf 8.2.5: yaadgaar #89, found in the 8.2.4 smoke runs wf_c6778ab7-68e, wf_66c5a236-9f2 and
wf_ae59597d-2f6.

### Fixed

- #89: a role no longer runs its commands through a `$E` shell variable. The Bash tool shell is
  zsh, and zsh does not split an unquoted `$E`: `$E cmd` exited 127 ("no such file or directory:
  env PYTHONDONTWRITEBYTECODE=1 ..."), and one coder read the 127 as its red baseline. The build
  env note (`test_env_note`) now ends with "Paste it literally, never in a shell variable (zsh:
  exit 127, not a red test)." `test_env_prefix` keeps its shape (`env K='v' ... `).
- #89: the repo's hooks in the commit step and the push now get `PYTHONDONTWRITEBYTECODE=1` from
  `hookEnv()`, ahead of the build vars and the DSN. The commit step named it by hand in its
  `<git>` prefix, and the push hooks did not get it. The commit prefix now names it once, from
  the hook env. Ruling D1: `PYTEST_ADDOPTS` stays out of the hook env (5.0.4: it would replace
  the repo's own value). A commit hook that runs pytest can still leave `.pytest_cache`;
  `infra:purge-bytecode` deletes it before every hash check.
- #89: role Bash calls ran with the tool default of 120 s. Every role prompt now holds the line
  "Give every Bash call timeout 600000 ms." right before the StructuredOutput rule. The
  held-out runner role file, step 4, now treats a `sandbox-run` call that the Bash tool itself
  stops (a timeout, no JSON printed) as `timed_out` true, so the runner returns
  `store: "timeout"`. Ruling D2: that is a stop for the human, as for the sandbox's own 540 s
  deadline, never `not_run` (a coder whose code hangs must not turn the held-out gate off). The
  engine is unchanged.

### Notes

- The dist has about 60 bytes left under the 495000-byte cap (ADR-1316). The next engine change
  with new prompt text needs a trim or an ADR that moves the cap.

## [8.2.4] - 2026-11-18

ccpmcwf 8.2.4: yaadgaar #86, found in the build run wf_ae59597d-2f6.

### Fixed

- #86: the held-out runner no longer relays the wrong hash as `store_digest`. The run stopped at
  `role:fleet-held-out-runner:r1: store_digest off the seal`. `held_out.py show` printed `sha256`
  (the sealed store hash) and `digest` (the relay digest of the output), and a sonnet runner
  copied `digest`, because the names look alike. `show` now also prints `store_digest`, equal to
  `sha256`, and `digest` covers it like every other key. The role file tells the runner to set
  `store_digest` to the printed `store_digest` and never to `digest`. The engine check is
  unchanged and strict: `store_digest` must equal the sealed `held_out.sha256`.

## [8.2.3] - 2026-11-18

ccpmcwf 8.2.3: yaadgaar #85, found in the smoke run wf_3d096689-009.

### Fixed

- #85: a whole-tree hook that is red at the plan base no longer stops the plan at `hooks`. The
  smoke repo's `node --test` hook (`always_run`, `pass_filenames: false`) fails at HEAD on the
  seeded bug the task fixes, and plan mode blamed the plan doc. When the last fixer run on the
  settled plan doc still exits non-zero, `format_files.py` plan mode now runs each
  pre-commit-stage hook id alone on the doc. A failing file-scoped id stops the plan as before,
  and `hook_failures` now names it. A failing id whose config says `pass_filenames: false` runs
  again in a clean HEAD checkout without the doc (`--all-files`): red there too (exit codes
  only) goes into the new output field `base_red`, and the engine writes a warning gate line and
  goes on; green there stops the plan. A timeout, a scratch change during the per-hook runs,
  or a failure no single id explains keeps the 7.3.0 stop (every hook, id `''`). An unstable
  fixer, a fixer timeout, refused paths and changes outside the doc stop as before. No hook is
  skipped. `base_red` is a digested `format_files` key: a tampered or non-list relay is a
  contract stop. A remote hook's own manifest is not read: unless the config sets
  `pass_filenames: false`, the hook counts as file-scoped.

## [8.2.2] - 2026-11-18

ccpmcwf 8.2.2: yaadgaar #83, found in the smoke run wf_cfc159c2-800.

### Fixed

- #83: a private repo on a free GitHub plan no longer stops every plan at `hooks`. Its
  `rules/branches/<b>` read answers HTTP 403 "Upgrade to GitHub Pro ...": rulesets are off on
  that plan, so none can exist. `ruleset_surface.py` now reports exactly that case (status 403
  and the API `message` contains "Upgrade to GitHub Pro") in `unreadable`, keeps the local
  floor, and leaves `error` null; the engine writes a warning gate line and adds `org-rulesets`
  to `gates_not_run`, as for a repo with no GitHub host. The program decides from the real
  status and body, and its digest covers the result. Every other 403, a 404, any other status
  and the upgrade text anywhere else still set `error` (fail closed).

## [8.2.1] - 2026-11-18

ccpmcwf 8.2.1: yaadgaar #81 and #82, found in the smoke run wf_9e6c3325-fc0.

### Fixed

- #81: a plan whose origin URL is not an https or `git@host:` URL (a local path, `file://`, no
  origin, or an unusable `remote_url_check` relay) halts `needs_human` in Workspace, right after
  the workspace step: no push probe, no scope agent, no plan ref. The reason shows the URL through
  the log-safe path helper (control characters replaced, 200 code points, userinfo hidden). A
  build from a plan ref with no sealed origin URL halts at load-ref, before any role runs. The
  push-time halt no longer says "re-run plan" (re-planning sealed null again); all three name the
  fix: set a GitHub or https origin. The plan and load-ref halts carry no stop gate (`iac` means
  an IaC tool on PATH to the skill); the build-task skill says how to relay them. Network git
  still uses only the sealed URL (74377f1).
- #82: every infra relay whose output a program digest checks runs on sonnet first (was haiku):
  preflight, the PATH checks, branch-scan, stage-plan, verify-plan, read-state, policy, ci-logs,
  pr-view, orch-scan, ci-watch, callers, check-scripts, review-paths, remote-head, load-parked,
  fleet-branch, run-lock, db-up, db-down, the build dirs and gh-identity. The single digest retry
  stays and runs one tier up (opus; ADR-1290); the preflight relay retry is opus. The PATH re-check
  retry stays on sonnet. The probe's role read (a role-file pin, not a program digest) stays on
  haiku.

## [8.2.0] - 2026-11-18

ccpmcwf 8.2.0: yaadgaar #80 (gate sandbox hardening) and #78 (documented, Max ruling: accept the
residual). #79 (gate verdicts from outside the process) is parked.

### Fixed

- #80: `sandbox.py` runs `bwrap` only when its real path is under `/nix/store`, or the file and
  every dir above it are root-owned and not group- or other-writable; otherwise "sandbox
  unavailable" and nothing runs.
- #80: the whole roots `/var`, `/srv`, `/opt`, `/mnt`, `/media`, `/root` and `/home` are a tmpfs;
  only an approved PATH or toolchain dir comes back. The sockets left visible (a bounded walk of
  `/etc` and `/nix/var`, joined with `/proc/net/unix`) are masked by their real path. A walk error, a
  cap hit or an unreadable list refuses the run. Earlier designs in this release walked `/var` and
  `/opt` (its cap refused every run on the CI runner) and then trusted `/proc/net/unix` alone (it
  misses a renamed or hard-linked socket file).
- #80 residual (Max accepted it on 2026-11-18): sockets in visible top-level dirs that are not walked
  (`/usr`, `/boot`, `/lib*`, `/bin`) and sockets created after the walk stay reachable; an allowlist
  root (hide every top-level dir not on an explicit list) would close it and is not built.
- #80: with the git dir bound, `refs/fleet`, `logs/refs/fleet` and the other worktrees' admin dirs
  are a tmpfs. The DB relay dir is mode 0700.
- #80: the README documents the remaining git dir view and that the terraform PATH guard is not in
  the sandbox.
- #80 review (MED): `sandbox.py` resolves the bwrap path once; the trust check, the self-check and
  the run use that one real path (the result names it). A listed socket in a dir that cannot be
  listed gets `/dev/null` over it, never a skip; one in a dir the child cannot enter needs nothing.

### Documented

- #78: the held-out examples are not secret from the role agents. Each has Bash as the same uid
  and can read the store, and the text is also in the Workflow journals (mode 0644) and the
  transcripts under `~/.claude/projects`. The held-out gate stops only an agent that does not go
  looking (ADR-1152). A sandbox around each role agent's own Bash would close this; it is not done.

## [8.1.0] - 2026-11-18

ccpmcwf 8.1.0: yaadgaar #75 (ADR-1319). The held-out runner, coverage and mutation test runs run in
a bubblewrap sandbox. This closes the three same-uid bypasses that the 8.0.0 reviews found.

### Added

- `scripts/sandbox.py` (program 50): the one bwrap sandbox for the gate test runs. No network, `/`
  read-only, a new `/dev`, `/proc` and `/tmp`. HOME, the held-out store, the cache, data and
  runtime dirs, `~/.ssh`, the worktree, its fleet root and the main checkout are hidden. The copy
  and the env's private dirs are fresh overlays per run. A `*_TEST_DSN` port on 127.0.0.1 is
  relayed through a unix-socket pair, that port only. `cover_diff.py`, `mutants.py` and
  `scratch_copy.py` pin its sha256.
- Review fixes before release: the nix daemon and gc socket dirs and a real `/var/tmp` are hidden,
  and `NIX_REMOTE=local` is set, so a child cannot add to the host store or fetch through the
  daemon. The base re-run's reset also drops each database that was not there before the tree run
  (a list taken before the gate's first test run), so a `test_db_prefix` database the tree run
  made is gone; one that was there before stays.
- Review fixes before release: `/run` (and a real `/var/run`) is hidden, so a child cannot reach
  a host unix socket (podman, docker, D-Bus, agents); only `/run/current-system` and
  `/run/wrappers` come back. A PATH dir comes back only when its real path is outside every hidden
  dir and holds none: `$HOME`, a parent of the held-out store or a dir under HOME is dropped.
- `scratch_copy.py sandbox-run`: `run` in the sandbox. The held-out runner role runs every example
  with it. A refusal ("sandbox unavailable: ...") is the new runner `store: "sandbox"`, and held_out
  is `not_run` "sandbox unavailable: ...".

### Changed

- `cover_diff.py` and `mutants.py` run every test process in the sandbox. No `bwrap`, a failed
  self-check or a helper off its pin gives `not_run` "sandbox unavailable: ..." before any test runs.
- Bypass 1 (ADR-1318): the base re-run runs in a fresh sandbox after the test database is dropped
  and created again: the DSN's own database and its `<db>_*` databases only, never another role's
  or run's. A reset that cannot run, or a DSN with no database, gives "tree red, base not re-run",
  a stop at `gates`.
- Bypass 2: the `python -m pytest` coverage launcher is an inline `python3 -I -c` string (no
  `cov.py`). The rcfile is read-only. The data dir is writable in the run step only, and the report
  dir in the json step only.
- Bypass 3: the mutation runs cannot see the worktree or the git dir, and each one gets a fresh
  overlay of the copy.
- The gate logic tests (v800) run behind a pass-through `bwrap` stub; `v810_sandbox` runs the real
  `bwrap` and skips when it is absent or fails its self-check (CI).
- README threat model: the gate sandbox, what it closes, and what is left.
- Version 8.1.0. The role file and the version move the prompt snapshot pins.

## [8.0.2] - 2026-11-18

ccpmcwf 8.0.2: yaadgaar #77. A haiku preflight relay dropped the probe's `home=` line (and swapped
one hash line), and the run stopped with "install ccpmcwf" instead of the relay retry (wf_bc8a2ad4-ae1).

### Fixed

- The scripts probe prints `probe_sha=<sha256>` last: the sha256 of every other line it printed
  (stdout and stderr), each with a trailing newline. `scriptsProbeOf` checks it first. A missing, doubled or invalid
  `probe_sha=` line, lines that do not hash to it, or no single `home=` line is a relay drop: one
  retry (`preflight:relay-retry`, sonnet), then a stop that says "re-run", with no install text.
- Once the digest holds, the lines are the probe's own: a changed file stops with "changed" and the
  install text, and a file with no hash line stops with "is absent from the installed plugin" on the
  first relay, with no retry.

### Changed

- The probe no longer prints `hash_lines=`. The digest covers the count check, the "no hash lines"
  drop and the two-relay agreement for absent files, so those checks are removed.
- Version 8.0.2. The preflight prompt (the probe command) moves the prompt snapshot pins.

## [8.0.1] - 2026-11-18

ccpmcwf 8.0.1: yaadgaar #76. Two runs on one task shared a worktree and scratch, and a seal took
the other run's plan doc (daneel y41). A per-task run lock and two seal checks.

### Added

- Run lock: `parked.py claim <repo> <task_id> <nonce> <plan|build>` creates
  `<git-common-dir>/fleet/locks/<task_id>.json` (O_CREAT|O_EXCL|O_NOFOLLOW, 0600) with nonce, mode,
  started, pid and host. The same nonce holds it again (one claim under `confirm: "auto"`). A lock
  over 12 h old moves to `.stale-<old>-<new>` and is claimed once more. `parked.py release` unlinks
  only its own lock. A symlink on the lock path is refused.
- Plan mode claims (`infra:run-lock`) after intake and before the branch slug; build mode claims
  after preflight and before the workspace step. A held lock stops `needs_human` with the holder's
  nonce, mode, start time and the lock path. A relay off its digest or args stops `failed`.
- main's `finally` releases the lock (`infra:run-lock:release`) on ok, halt and throw, after the
  build dir and database teardown, and only when this run holds it. A failed release is a warning.
  The claim sits outside the agent cap.
- The first narrator line names the mode and the task input (`plan #76`), so two live runs differ
  in the progress view (`meta.name` must be a literal).

### Fixed

- Seal 1: `plan_ref_write.py` exits non-zero before any write (blob, tag, update-ref, plan-N
  rotation, unlink) when sha256(doc) is not the message's `plan_sha256`.
- Seal 2: `plan_dsn.py` prints `plan_sha256`, the doc plan-audit reads. `infra:stage-plan` must
  hash the same doc, or the run stops `needs_human` "plan doc changed after audit" before the
  held-out write and the commit.

### Changed

- Version 8.0.1. Each plan and build run makes 2 more calls (claim, release) and 1 more agent in
  `agents` (the release runs after the result); capped counts are unchanged.

## [8.0.0] - 2026-11-18

Fleet 8.0.0: one major release, built in cars on one branch. Car A: yaadgaar #74 and #71. The
version bump. Cars B1 and B2: #62 (fewer agents). Cars G1 to G8: the v1.1 gates (#1, #6, #7):
coverage, held-out, mutation and security, then the release docs. Car R: #56 (`--auto`), then
#38 (the plugin is renamed from fleet to ccpmcwf; see "Upgrade notes").

#62 acceptance, from the happy two-criterion harness runs: calls and agents from the `v4_s3`
pins; capped measured on the same runs (the count the 100-agent cap checks at the result). Real
token counts come from the smoke run, after this entry.

| Run          | 7.4.0 (931e844) calls / agents / capped | 8.0.0 calls / agents / capped |
| ------------ | --------------------------------------- | ----------------------------- |
| plan (ask)   | 22 / 22 / 17                            | 21 / 21 / 17                  |
| build, happy | 68 / 67 / 41                            | 64 / 63 / 42                  |

#62 alone (derived from the per-car deltas): plan 20 / 20 / 16, build 60 / 59 / 40. The gates then add 1 plan call
(`infra:held-out:write`) and 4 build calls per code round (2 capped).

### Changed

- Version 8.0.0: FLEET_VERSION, the marketplace entry, the root README line and the test pins
  (the harness `SCRIPTS_DIR` among them) move from 7.4.0 to 8.0.0. The plugin keeps the name
  `fleet` until the rename car.
- Car B1, #62 (first cut, fewer agents): a build-dir reset and its PATH re-check run in one agent.
  `resetBuild` runs `build_dir.py reset` and then `path_check.py` (the guarded step's token) in
  `infra:build-reset:<step>` and relays the check in a `path_check` slot; the paired
  `infra:path-check:<step>` is gone at the 8 sites (test writers, test judge, coder, code judge,
  commit, push, pr-review, sweep) and at a drift retry with build keys. A happy build makes 61
  calls, not 68; `capped()` is unchanged (it counted neither agent). Non-weakening: a valid relay
  with an unshimmed tool stops at `iac` before the step; a missing, null or foreign slot gets one
  standalone check on sonnet, then stops; a failed or off-digest reset still stops with "the build
  dirs were not emptied"; every 7.4.0 check site still has a check (site-set test against the
  7.4.0 baseline). The coder's role_file re-ask reset gains a check. The check now runs in the
  reset agent, not the read-only judge agent (`v800_reset_path.test.mjs`).
- Car B2, #62 (fewer capped agents): the read-only surface steps run in one agent each.
  M3: plan mode's `infra:hook-surface:plan`, `infra:ruleset-surface:plan` and
  `infra:pr-convention:plan` become `infra:surfaces:plan` (sonnet, `fleet:judge`), one slot per
  program. M4: after a code-judge approve, `infra:hook-surface:r<n>`, the first approving round's
  `infra:ruleset-surface:r<n>` (a ref that seals no ruleset surface) and `infra:changed-defs:r<n>`
  become `infra:surfaces:r<n>`. The script checks each slot where it checked that step, in the same
  order (the obligations route still wins over a ruleset error, a broken changed_defs relay or a
  callers stop of the same round). A plan run makes 20 calls, not 22, and 16 capped agents, not 17
  (`infra:pr-convention:plan` matched the PR-tail pattern `infra:pr-` and was never capped); a happy
  build 60 calls, not 61 (40 capped, not 41); the 7.4.0 #61 Q4 (b) run reaches the cap at 87
  agents, not 91. An ok step with a null slot reaches that program's own stop; a not-ok status no
  slot explains halts before a route that skips the later slots (the obligations route, an npm or
  npx walk-up finding) and after the last check. Non-weakening: every hook-surface,
  ruleset and callers stop test passes with label or count changes only (some source-lint tests
  learn the surfaces step: v402, v502, v507, v4_s1); a `hook_surface` or
  `ruleset_surface` error in its slot reaches its own `hooks` stop under an ok and under a failed
  status (`programErrorRelay` per slot); an error relay off its digest gets the one retry, then the
  generic halt; a slot with no relay, or a failed status no slot explains, halts as the step did;
  `changed_defs` still has no retry. `changedDefsPrompt`, `prConventionPrompt` and their
  `PROGRAM_SLOTS`/`INFRA_TIER` rows are gone; the update-branch reads keep their own steps
  (`v800_surfaces.test.mjs`).
- Car G1 (gate plumbing, ADR-1315, ADR-1316): a 45th program, `gate_tools.py <repo> <image>`,
  runs as a third slot of the preflight agent (no new agent) and prints the gate tool census:
  the repo's languages (marker files) and, per language, the coverage tool (`which()` on a PATH
  with no entry inside the repo, or `unsupported`), the mutation entry (`builtin` for python,
  node, go and rust) and the security entry (`container` only when the pinned audit-lab image
  is present). The container part names the runtime (podman, else docker) and runs only the
  runtime's read-only image check, and only for an image pinned by a 64-hex digest; the src
  constant `AUDIT_IMAGE` is `openfantasy/audit-lab@sha256:PENDING` until G7, so the security
  entry reads `image digest not pinned`. Nothing is pulled; host semgrep and gitleaks are never
  reported; the program names no IaC binary. Preflight logs one `gate census` line per language
  and one for the container before intake, and probe mode returns `probe.gate_tools`. An unusable
  census never stops the run and marks no gate tool available. New plumbing for the later cars:
  `gatePrompt`, `runGate` (one retry, then `needs_human` at the new stop gate `gates`),
  `unruled` and `state.gates`; `gatesNotRun()` is derived from `state.gates` (a gate leaves the
  list only with a digest-checked `ran` result of the same code round), and with no gate result
  it is exactly today's four entries in today's order. The size guard is 495000 bytes (was
  480000; still under Claude Code's 524288 cap) (`v800_gate_tools.test.mjs`).
- Car G2 (the coverage gate, #6 half, gate 5, ADR-1316): a 46th program, `cover_diff.py <worktree>
  <base> <tree> <test_cmd> <env json> <exclude json>`. Each code round, after its own build-dir
  reset (`infra:build-reset:gates:r<n>`, with the PATH check) and before the code judge's, one
  read-only agent `infra:gates:r<n>` (sonnet, `fleet:judge`, capped) runs it through `runGate`.
  The program makes a detached worktree under `<dirname(worktree)>/scratch` at the plan base (the
  update-branch base in a round after update-branch), reads the judged tree in (`read-tree -u
  --reset`) and removes it again; the main worktree is never touched. It runs the sealed pytest
  test_cmd (`pytest`, `python[3] -m pytest`, `uv run [...] pytest`; `<paths>` dropped) once plain
  and once under the coverage module (`coverage`, `python -m coverage` or `uv run ... coverage`)
  with its own rcfile (no repo omit list, no pragma exclusion; excluded lines count as uncovered),
  all within one 540 s deadline, the children with the caps lifted, in their own process group,
  behind the PATH guard of `scratch_copy.py run`. It prints the added lines of the changed
  production `.py` files (the frozen tests excluded) that no test ran; a changed file the report
  lacks counts every added line that is not blank or a comment. No coverage tool, a non-pytest
  test_cmd or a red baseline: `not_run` with the reason; the deadline or more than 400 lines:
  `partial`; a tool that errs after a green baseline: a non-zero exit, so `runGate` retries once
  and then stops at gate `gates`. The code judge gets `script_findings.coverage` and a new
  optional `exemptions: [{gate, path, lines, reason}]` (a blank reason exempts nothing; the
  script checks it, the schema has no pattern keyword); an approve with an unexempted uncovered line becomes
  `fix_code`, routed like the obligations gate. No numeric stop: the judge rules each line. A
  `ran` result removes coverage from `gates_not_run`. Roles: the code judge's coverage section
  and output, and the pr-opener no longer says the list always holds four gates. A happy build
  makes 62 calls, not 60 (61 agents; the gate is one more capped agent per code round, so a code
  round reserves 9, not 8) (`v800_coverage.test.mjs`).
  Security review fixes: no `COVERAGE_*` variable reaches the child (the build env's
  `COVERAGE_FILE` included); `--rcfile` and `--data-file` go on argv only, and the data file and
  the report sit in a random temp dir outside the scratch dir and the copy. A changed file with
  no executed line has no records of its own and counts as wholly uncovered. A red baseline is
  `not_run` "baseline red in scratch copy". Every git diff runs with `--text --no-textconv
  --no-ext-diff`, `core.attributesFile=/dev/null` and `GIT_ATTR_NOSYSTEM=1`, with
  `--diff-filter=AMT`; a changed `.py` file with no hunk to parse counts as wholly added. A
  changed non-python source file (`.js`, `.go`, `.rs`, `.sh` and others) makes the result
  `partial` ("not measured (not python)"), never a clean `ran`. Limit: code under test runs in
  the same process as the tracer and can still tamper with it; the gate is advisory to the judge
  and does not stand against a hostile coder.
- Car G3 (the held-out store, plan side, #6 half, gate 3, ADR-1152): a 47th program,
  `held_out.py write|show`. In plan mode, after `infra:stage-plan` and before the plan-ref chunk writers, one
  agent `infra:held-out:write` (sonnet, a write step, capped; no digest retry) writes the
  planner's top-level `held_out_examples` and each criterion's visible examples as base64 chunks
  under the run's scratch dir and runs `held_out.py write`. The program removes the chunk dir on
  every exit, checks that the plan doc hashes to the staged `plan_sha256`, drops an example whose
  `when` and `then` both appear verbatim in the plan doc or whose given, when and then equal a
  visible example (and a malformed one), and stores the rest in
  `$XDG_CONFIG_HOME/fleet/held-out/<task_id>/<plan_sha256>.json` (`~/.config` when unset; a
  relative value is refused, as policy_init does): dirs 0700, file 0600 (O_EXCL temp file, then
  rename), a random 16-byte salt. It prints `{sha256, count, per_criterion, dropped, args}`;
  `sha256` is the hash of the file bytes, salt included, so a guessed example cannot be tested
  against the ref. `dropped` holds criterion, index and a fixed reason only; no stdout or stderr
  text carries an example. The plan ref seals only `held_out: {sha256, count, per_criterion}`.
  One attempt: a failed or off-digest relay, nothing kept, more than 8 chunks, no example at all,
  or a re-plan during a build seals `held_out: null` with a gate line; the build logs
  `held_out: none sealed` (or `held_out: <n> example(s) sealed`) and still lists `held_out` in
  `gates_not_run` (G4 runs the examples). `planRefProblem` accepts a ref with no `held_out` key
  (sealed before 8.0.0) and refuses a malformed one (keys other than the three, a non-hex sha256,
  a count that is not the per-criterion sum, a zero count). `held_out.py show`
  (args: task id, plan sha256, sealed sha256) prints the examples only when the file hashes to the sealed
  sha256 (G4's runner role). An example nested in a criterion is still dropped and never stored.
  The planner role says the examples are stored, not dropped. A plan run with held-out examples
  makes one more call and one more capped agent; the harness planner now returns one example, so
  the happy plan pins move by one. Sentinel test: a unique string in an example reaches no
  dispatched prompt (raw, or decoded from any chunk but the write step's own), no plan ref, no
  run-state chunk, no result and no gate log line (`v800_held_out.test.mjs`).
- Car G4 (the held-out runner, build side, #6 half, gate 3, ADR-1152): a twelfth role,
  `roles/fleet-held-out-runner.md` (sonnet, fallback opus, `fleet:judge`, read-only on the
  worktree; `ROLE_COUNT` 12). Each code round, after `infra:gates:r<n>` and before the code judge's
  reset, `infra:build-reset:held-out:r<n>` (its own build dir and PATH check, B1-5) and
  `role:fleet-held-out-runner:r<n>` run when the plan ref seals a store. The role runs
  `held_out.py show` itself (`held_out_cmd` input; the program is pinned and its slot is the write
  step's), makes a scratch copy of the judged tree with `scratch_copy.py`, appends one throwaway
  test per example to the criterion's frozen test file in the copy (`patch`, then a patch back),
  runs it with the sealed `test_cmd`, and returns
  `{store, store_digest, results}` (each result `{criterion, index, pass}`) with no example text.
  The script: store `missing` gives `not_run` "store file missing on this machine"; `mismatch` or
  `error`, a
  `store_digest` off the seal, or results that do not match the sealed `per_criterion`
  counts (each 0-based index once, `pass` a boolean, no other criterion) stop with `needs_human`
  at gate `gates`. The runner's `reason`, `memory_notes` and other text are never logged,
  forwarded or collected; its stops use fixed text, and the results are rebuilt from the checked
  fields. The code judge gets `held_out_results: {status: "ran", reason: null, results}` (or the
  not_run object); an approve with a failing example becomes `fix_code` with the coder finding
  "criterion X fails a hidden example" (`lastRoundGate` `held_out`). `held_out` leaves
  `gates_not_run` only when every example of the current round passes (`state.gates.held_out`
  status `failed` otherwise). A null seal ("no held-out example sealed"), a ref with no key ("a
  pre-8.0.0 plan ref") and a re-planned ref ("not stored on a re-plan") dispatch no
  runner. `HELD_OUT_NOT_RUN` (the default before a round's result) now reads "runs in the code
  rounds only". `heldOutProblem` refuses a non-string sha256 (an array of one hex
  string passed the RE test by coercion). Cap: one capped agent per code round with a seal;
  `reserve(9 + ...)` becomes `reserve(10 + ...)`. The runner has no fingerprint hasher of its own:
  the code judge's post-hasher (pre = the post-coder state) stops a runner that changes the
  worktree at `fingerprint`, and the message names the code judge. The code-judge role rules on
  `held_out_results` and lists `held_out` only when it did not run. A happy build makes 64 calls,
  not 62 (63 agents); the 7.4.0 #61 Q4 (b) run reaches the cap at 91, not 90. Sentinel test: a
  hostile runner (the sentinel in reason, memory_notes and an extra result key) leaks it into no
  prompt, gate log, result, PR body input or code-judge input (`v800_held_out_runner.test.mjs`).
  Security review: the code under test sees the examples, so the runner gets its own test
  database (`fleet_hrun`, a user no other role has; never the code judge's DSN) and a private
  `HOME`, `TMPDIR` and XDG dirs (`XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME`,
  `XDG_STATE_HOME`) under its own build dir `held-out-r<n>`; the role runs `held_out.py show` without that env. The next build-dir reset
  (the code judge's, right after the runner on every path that goes on) deletes the whole build
  root, and a stop's teardown (`infra:build-clean`) does too: no new agent. The role text also
  asks for evidence that the new test ran (a name filter in `test_args` must still select it) and
  never appends to a runner-config file. Limit (ADR-1152): code under test can still write
  anywhere the user can write, and the coder has a shell that can read the store file directly,
  so these measures block casual leaks only.
  Tests changed on purpose: the call and agent counts (v4_s3, v5_roles, v800_reset_path,
  v800_surfaces, v740_test_conflict), the build-env site counts (v4_s5, v506), the twelve-role
  pins (build_task_run, v5_roles, v740_readme), the copy-role list (v730_scratch_copy), the
  held_out reason (build_task_run, v800_gate_tools), the G2 label order and reserve pin
  (v800_coverage), the role-run program exemption (v4_s1), a READS entry (v403) and the v5010
  snapshot. Three stale dist guards at 480000 (v503, v504, v631) move to the 495000 limit that G1
  set in the size guard (Max's Q7); the dist is now over 480000.
- Car G5 step 0 (security review of G4, finding 1: fail-open drift): the held-out result no longer
  fails open across rounds. `state.gates.held_out` carries `seen` once a round's store matched the
  seal; a later round of the same build whose runner reports `store: missing` stops with
  `needs_human` at gate `gates` ("store file missing after an earlier round of this build read
  it"). A later `not_run` never replaces an earlier `failed` result: it stays failed until a round
  passes every example. The mark is saved in the run state (`held_out_seen`) and read back on a
  resume, so a review-fix round after a resume keeps it. A re-plan build starts with no gate
  state (a new build).
- Car G5 (the mutation gate, #7, gate 2, ADR-1316): a 48th program, `mutants.py` (the args of
  `cover_diff.py`), a built-in diff-scoped mutator with no external tool. It runs as the second
  slot (`mutation`) of the existing `infra:gates:r<n>` agent, one Bash call per slot (timeout
  600000 ms each, one after the other, never in the background), so there is no new agent, no new
  reset and no cap change (`reserve(10 + ...)` stays). The program makes a detached worktree under
  `<dirname(worktree)>/scratch/mut-*` at the plan base, reads the judged tree in and mutates the
  tokens of the added lines of the changed production `.py` files (the frozen tests excluded):
  comparison flip (`==`/`!=`, `<`/`>=`, `>`/`<=`), boolean swap (`True`/`False`, `and`/`or`),
  boundary (`<`/`<=`, `>`/`>=`, an integer literal +1 and -1) and dropped `not`; never a string
  or a comment. At most 200 mutants, spread evenly over the changed lines (round-robin; with more
  lines than room, evenly spaced lines). The sealed pytest `test_cmd` (plus `-x` and
  `-p no:cacheprovider`) runs once plain and once per mutant within one 540 s deadline counted
  from the start; a mutant run is bounded by 4x the baseline plus 5 s (at least 10 s), and a
  timeout counts as killed. It prints `{status, reason, killed, survived, not_run, budget_hit}`,
  each survivor `{id, path, line, op}`. A red baseline: `not_run` "baseline red in scratch copy";
  a non-pytest `test_cmd` or no python source: `not_run` "unsupported"; changed non-python source
  beside python lines: `partial`; the deadline: `partial` "N of M not run" (mutation stays in
  `gates_not_run` with that reason). After each run the file is put back from its in-memory
  backup as a fresh file (never written through a link), read back byte for byte, and a final
  `git diff --quiet` against the tree checks the mutated files; a restore that does not hold
  exits non-zero (one retry, then `gates`). A TERM unwinds and restores; a copy a killed run left
  behind is removed by the next run. No result cache (security review, HIGH): code under test
  runs as the same uid and can write the scratch dir, so a cached entry could forge a clean
  result; a digest retry runs the gate again, and a `mutants-cache.json` an earlier build left is
  deleted unread. A mutant run that cannot start the test command (exit 126 or 127, a runner gone
  after the baseline) or a runner usage error (pytest exit 4 or 5) exits non-zero (one retry,
  then `gates`), never a kill; a signal or the per-mutant bound is a kill. The child: caps
  lifted, its own process group, the PATH guard of `scratch_copy.py run`, no COVERAGE or FLEET
  variable (by prefix), `PYTHONDONTWRITEBYTECODE=1` and a fresh pycache prefix outside the
  scratch dir (a stale `.pyc` of a same-length mutant would survive falsely). Every git diff runs
  with G2's flags (`--text --no-textconv --no-ext-diff`, `core.attributesFile=/dev/null`,
  `GIT_ATTR_NOSYSTEM=1`, `--diff-filter=AMT`; a `.py` file with no hunk counts as wholly added).
  The code judge gets `script_findings.mutation` (`{status, reason, survived}`) and a new
  optional `mutant_rulings` list, each `{id, target, reason}` with target `tests`, `code` or
  `equivalent`. On an approve, `mutantsLeft` turns a survivor with no ruling (or a blank reason,
  or another target) and every survivor ruled `code` or `tests` into `fix_code` findings for the
  coder (`lastRoundGate` `mutation`); `equivalent` passes; `tests` carries a note until G6 adds
  the augmentation round. No kill-rate stop. A `ran` result removes mutation from
  `gates_not_run`. The code-judge role gains "Mutation survivors" (`v800_mutation.test.mjs`).
  Limit: `FLEET_MUTANTS_DEADLINE` (tests) can only lower the deadline (partial). Like G2, the
  gate is advisory to the judge: code under test runs as the user and can tamper with the copy or
  the runner's exit code. Tests changed on purpose: the program count (v4_s1), the stdlib list
  (`tokenize`), the default mutation reason in the gates_not_run tests (build_task_run,
  v800_gate_tools), the G2 gates stub (a mutation slot), v502 (`mutants` prints through
  `gatePrompt`), v5_prompts (`mutant_rulings` is live), v403 READS, the 5.0.7 state keys (v508:
  `held_out_seen`) and the v5010 snapshot.
- Car G6 (the augmentation round, #7, ADR-1316): a survivor of the mutation gate that the code
  judge rules `tests` now goes into the fix_tests detour, once per run, in place of G5's note to
  the coder. It runs only when every survivor has a ruling (an unruled one sends all of them to the
  coder, as in G5); survivors ruled `code` go to the next coder round with it. The script assigns
  one new file: the first test-named file of the first testable criterion (never a conftest or a
  config file) with `_mut<m>` before its suffix (`tests/test_a.py` becomes `tests/test_a_mut1.py`,
  `x_test.go` becomes `x_mut1_test.go`, `FooTest.java` becomes `FooTest_mut1.java`).
  That criterion's writer (or the short path's one writer) runs first, with `test_files` set to the
  new file, `surviving_mutants: [{id, path, line, op}]`, `frozen_tests` (the list before the round)
  and the judge's reasons as `routed_findings`. Every reported test must carry
  `red_kind: "kills_mutant"`, and each survivor id must appear in some `covers`, else needs_human
  at `role`.
  A writer change to an original frozen test stops at `hash` (it was `ownership`). The test judge
  gets `surviving_mutants`; a revise keeps the round's criterion. The re-freeze allows only the new
  file, as an added key ("re-freeze after augmentation"); every original frozen key must be
  unchanged. The new file then joins `frozen_tests`, the hashed files and the gates' exclude list.
  Red and green: the next code round is the check. Its coder must find the frozen tests green at
  the start (else needs_human at `gates`), and its mutation run must kill the survivor: a second
  `tests` ruling stops with needs_human at `gates`, and a `tests` ruling after update-branch stops
  at `review` (ADR-1220 R6). `mutants.py` has no one-mutant mode, so the script does not apply the
  mutant itself; the test judge checks it in its throwaway copy. The round counts against
  MAX_CODE_ROUNDS as a fix_tests detour does. The run state carries `aug_files` after the round
  (only then); a resumed build hashes them as frozen (a malformed list or an already frozen path
  stops at `resume`) and runs no second round (v508 state keys). Cap: the round costs 13 agents, 10 of them capped,
  inside the test round's `reserve` and the re-freeze's `reserve(3)`. The writer's
  mutation-augmentation section is active; the test judge gains "Mutation-augmentation round"; the
  code judge's `tests` ruling text changes (`v800_augment.test.mjs`). Tests changed on purpose:
  G5-3 (v800_mutation: `tests` goes to the round) and v5_prompts (the section is active).
- Car G7 (the security gate, gate 10, yaadgaar #1, ADR-1315, ADR-1316): a 49th program,
  `sec_scan.py <worktree> <base> <tree> <exclude json> <est_diff_lines> <image>`, runs as the 3rd
  slot (`security_scan`) of the existing `infra:gates:r<n>` agent, one Bash call after mutation (no
  new agent, no cap change). Findings `[{path, lines, rule, kind: code|secret}]` are on the added
  lines of the changed production files only (the frozen tests aside), from G2's attribute-safe diff.
  Always on, with no container: a risky-API grep (shell=True, eval/exec, yaml.load without
  SafeLoader, pickle/marshal load, SQL built from strings, TLS checks off, os.system/popen, and the
  `nosemgrep` and `gitleaks:allow` markers, the second a secret), a size check (added production
  lines over 1.5 x `est_diff_lines`: path `<diff>`, line 0; null skips it with a note) and the
  string literals of the frozen tests found in added production lines. The container part: semgrep
  and gitleaks only in `AUDIT_IMAGE`, now the real index digest
  `docker.io/openfantasy/audit-lab@sha256:cc0d88ec...` (read with `skopeo inspect` of `:latest` on
  2026-11-18; it equals the sha256 of the raw index; revision e3c3ec2, audit-lab 6.0.1: semgrep
  1.175.0, gitleaks 8.30.1, Dockerfile unchanged since). Podman, else docker, with
  `run --rm --pull=never --network none --read-only --tmpfs /tmp`,
  `--user <uid>:<gid> --security-opt no-new-privileges --cap-drop ALL -e HOME=/tmp -w /tmp`,
  a read-only mount of a scan dir that holds
  only the judged blobs of the changed production files (no `.git`, no ignore or scanner config file
  of the judged tree) and a read-only mount of a rules dir: the plugin's pinned rule file
  `skills/build-task/sec-rules.yml` (its sha256 is in `sec_scan.py`; a changed file is an error)
  plus the repo's `.semgrep.yml` / `.semgrep/` read from the base. The image's entrypoint is
  `sleep infinity`, so each run sets `--entrypoint semgrep` / `--entrypoint gitleaks`. semgrep
  `scan --metrics=off --disable-version-check --disable-nosem --config /rules --json /src`: exit 0
  with a results list, any other exit an error, reported errors `partial`. gitleaks
  `dir --no-banner --redact=100 --exit-code 99 -f json -r - /src`: 0 clean, 99 findings, any other
  exit an error. A
  tool error or output that does not parse exits non-zero: one retry, then needs_human at `gates`.
  No runtime, no image or no pinned digest: `partial`, "container scan not run: <why>; always-on
  checks only", and security_scan stays in gates_not_run. Host scanners are never used, and the
  program runs only podman, docker and git (`EXE`). The code judge gets `script_findings.security`;
  every code finding line needs an `exemptions` entry `{gate: "security_scan", ...}` with a reason,
  and a secret is never exempted: either turns an approve into `fix_code`. Preflight pull: when the
  pinned digest is missing, `gate_tools.py` pulls it once (540 s, the caps lifted) and checks again,
  so the census shows the result; a failed pull is not fatal. The preflight runs it with timeout
  600000 ms. The census says mutation `builtin` for python only (the mutator needs pytest). Step 0
  (security review of G6): a resumed `aug_files` must be exactly one entry, `normPath`-equal,
  relative, with no `..`, and the generated name of a round (`augName`, shared with the round); else
  the resume stops. Security review of G7 (4 fail-opens, fixed): a changed scanner config or ignore
  file (`.gitignore`, `.semgrepignore`, `.gitleaks*`, `.semgrep*`) is scanned under a renamed path
  (a fleet prefix on the name) and its findings are mapped back; the scan dir's own `.semgrepignore` is empty
  and semgrep runs with `--max-target-bytes=0`, so its default ignore list and size limit are off; a
  rule-language file missing from semgrep's `paths.scanned` gives `partial` with the file named (no
  `paths.scanned` is an error); a truncated list keeps every secret finding first and cuts only the
  others at 200 (superseded by G7b: over 200 is a non-zero exit); a semgrep or gitleaks result counts when any line of its span (start to end) is
  added, with the added lines it covers. Tests: `v800_security.test.mjs`; v800_augment gains the forged lists. Changed on
  purpose: the program count (v4_s1), the gate census rows and the image (v800_gate_tools, harness),
  the security reason in the gates_not_run tests (build_task_run, v800_gate_tools), the gates slot
  list (v800_mutation), v502 (`sec_scan` prints through `gatePrompt`), v403 READS and the v5010 pins.
- Car G7b (security review of G7, 2 fixes; same pattern fixed in G2 and G5): `sec_scan.py`,
  `cover_diff.py` and `mutants.py` diffed each changed file with `-- <name>`, so git read the name
  as a pathspec (`:(glob)*.py` matched every top-level `.py` file, `a[1].py` also matched `a1.py`),
  and a name that is not UTF-8 was decoded with `replace` and matched nothing (sec_scan dropped the
  file: a fail-open; the other two stopped on a git error). Now every git call runs with
  `GIT_LITERAL_PATHSPECS=1` (the test child of cover_diff and mutants gets the old value), names
  round-trip through `os.fsdecode`, the output shows such a name with `\xNN` escapes
  (backslashreplace, so the digest holds), and a listed name that yields no diff section is a
  non-zero exit, never skipped. A section with no hunk (an empty file, a mode change) keeps G2's
  wholly-added rule. The mutants restore check (`git diff --quiet <tree> -- <files>`) is literal too.
  sec_scan: more than 200 non-secret findings is now a non-zero exit (the workflow retries once,
  then stops at gate `gates`: needs_human), never `partial` with a cut list; `partial` keeps only
  "not every file scanned" and "only the always-on part ran". Tests: `v800_pathspec.test.mjs`;
  the G7 review fix 3 test now asserts the exit at 201 and the full list at 200. Dist size unchanged
  (program sha256 only).
  Live check of the real container path (G7b): gitleaks (Go) prints a name that is not UTF-8 with
  U+FFFD, so a secret in such a file did not map back and was dropped (a fail-open, status `ran`
  for a non-language file). sec_scan now gives such a name an ASCII scan name (`_fleet_x<hex>`, the
  extension kept for semgrep's language pick) and maps the result back.
- Car G8, the scan dir (Max ruling 2026-11-18): the agent podman shim refuses a mount source under
  `/tmp`, `/var/tmp` or `/dev/shm`, so a repo cloned under `/tmp` errored twice on security_scan
  and stopped at `gates`. `sec_scan.py` now builds its scan dir in a per-run dir
  `$XDG_CACHE_HOME/fleet/sec-scan/run-<16 hex>` (`~/.cache` when unset; a relative value is
  refused, as policy_init does). The parents are the user's, mode 0700 (a symlink, a non-dir or
  another owner is refused); the per-run dir stays 755/644 for the rootless mapped uid. It is
  removed on every exit (success, a tool error, the deadline and TERM), and per-run dirs older
  than a day are swept before each run (a symlink is never followed). A scan dir that resolves
  under a temp dir is a non-zero exit before any runtime call; no runtime or an unpinned image
  stays `partial`. Test knob `FLEET_SEC_SCAN_DEADLINE` lowers the deadline only. Live re-check
  from a repo under `/tmp` with the real podman: `ran`, with the semgrep, grep and gitleaks
  findings. Tests: `v800_security.test.mjs` (G8 block); the tests use a temp `XDG_CACHE_HOME`
  under `~/.cache` (harness `cacheHome()`), so v800_pathspec's runner and the G7 argv and
  leftover checks change on purpose. Dist size unchanged (program sha256 only).
- Car G8, stale judge text: since G7 the code judge's `script_findings` carries each gate's own
  result, but its top level still said "mutation/coverage/scan gates are not run yet". The top
  level now says it is no gate and points to `coverage`, `mutation` and `security` (status stays
  `not_run`; the role reads only the three keys). The test judge and the `gates_not_run` defaults
  keep the old text: no gate runs before a code round. Dist +134 B; only the v5010 pins move.
- Car G8, release docs: the README gains "Gates" (the four gates, where they run, the support
  matrix, the census, stop gate `gates`, the agent counts after #62), a gates row in the build
  table, the gate requirements, and threat-model lines for the held-out store (ADR-1152), the
  advisory coverage and mutation results and the container scan (ADR-1315; the 9.5 GB image and
  the 540 s pull). Stale lines fixed: "no scanner gate", the happy-run agent count, the 480000-byte
  limit. `agents/judge.md` lists the surface, gates and PATH-check steps. The G5 entry above is
  re-worded where Prettier had broken its code spans. Docs only.
- Car R, #56 (L2191, Max ruling 2026-11-16): the `/build-task` flag `--unattended` is now
  `--auto`. The old flag is dropped at once, with no alias: 8.0.0 is a major release. The skill
  stops on a leading `--unattended` and says "the flag is now --auto", so the old word is never
  built as part of the input. Only the
  flag changes: the workflow arg `unattended`, the policy key `unattended`, the result fields
  (`unattended_source`, `auto_decisions`) and the PR body's `### Unattended run` section keep their
  names. The build-task skill says how `--auto` differs from `confirm: "auto"`: the flag turns on
  unattended mode and keeps the confirm mode; `confirm: "auto"` only skips the Build confirmation.
  The flag names no confirm mode and never sets `confirm` or `user_confirm` (skill step 4 and the
  README say so).
- Car R, #38 (L2146, Max rulings 2026-11-14 and 2026-11-16): the plugin is renamed from `fleet` to
  `ccpmcwf` (ccpm coding workflow), so no name collides with Claude Code's built-in Fleet. The dir
  moves to `plugins/ccpmcwf` (`git mv`, history kept); the marketplace entry, the manifest and the
  root README section are `ccpmcwf`; the commands are `/ccpmcwf:build-task`, `/ccpmcwf:plan-task`
  and `/ccpmcwf:fleet-policy`. The workflow `fleet:build-task-run` is now `ccpmcwf:build-engine`
  (`workflows/build-engine.js`, built from `src/build-engine.js`; the design notes move to
  `docs/build-engine-notes.md`); its description starts "Internal engine of /ccpmcwf:build-task. Do
  not invoke directly." and has one line per mode (plan, build, probe). The read-only agent
  `fleet:judge` is `ccpmcwf:judge`. The preflight globs `$HOME/.claude/plugins/cache/*/ccpmcwf/<version>/scripts`
  (a new `PLUGIN_NAME` constant feeds the glob, the shape check and the install hints, which now say
  "install ccpmcwf 8.0.0", and the build-task skill says "reinstall the ccpmcwf plugin"). `changed_defs.py` and the caller check name the new src and dist paths.
  Kept under their old names (the rename moves none of them): `refs/fleet/*`, the `fleet/` branch and
  `fleet-` worktree prefixes, `~/.config/fleet` (policy file and held-out store), `~/.cache/fleet`,
  the `fleet_*` test DB names, the `fleet-*` role file names, the skill name `fleet-policy`, the
  write-back markers, the `ccpm-fleet-stats` PR block and `FLEET_VERSION`. The four prompt pins move
  by the two names only (checked by mapping them back to the G8 pins). Dist 489,904 B
  (`v800_rename.test.mjs`).
  The coder role no longer says that the coverage, mutation and security-scan gates are not run
  (`v800_auto_flag.test.mjs`). Dist unchanged in size (the flag is skill text; the role file's
  sha256 moves).
- Car A, #74 (run reliability): `pr_test_block.py` `claims_of` drops three false-positive forms,
  and only these: a claim wholly inside an inline code span (a backtick run, text on one line, a
  run of the same length), a claim wholly inside a closed fenced code block (3+ backticks or
  tildes; an unclosed fence exempts nothing), and a claim right after the word `timeout`
  (`timeout 1800 npm test`). A claim that only partly lies in a code span stays a claim
  (`` `12` tests ``). Quoted prose is no named form: PR 74's "133 unit tests" stays a claim.
  Corpus test over the bodies of merged PRs 73-78 (`tests/fixtures/pr<n>.body.txt`): every real
  count claim is still caught; the only claim dropped is PR 76's `1800 npm test`. A frozen copy of
  the 7.4.0 program (`tests/fixtures/pr_test_block_740.py`) proves new claims = old claims minus
  the named forms (`v800_claims.test.mjs`).
- Car A, #71: the remaining R4 (update-branch refusal) hook-input gaps. Each one only tightens:
  - G1: an `npm:<name>` entry whose script texts run jest or vitest also lists the files that the
    package.json `jest` key and the root `jest|vitest|vite.config.*` files name (read as text,
    tracked files only, `<rootDir>/` and a missing extension resolved) and those config files. An
    npm test_cmd also refuses a jest/vitest setup or config file by basename.
  - G2: an npm, pnpm or yarn call with `--prefix`, `--workspace(s)`, `-w`, `-C`, `--dir`,
    `--filter`, `-F`, `-r`, `--recursive` or `--cwd` anywhere in its command segment, or
    `yarn workspace(s)`, drops the entry (another package's script runs).
  - G3: a bare nested `yarn <script>` or `pnpm <script>` is followed when the word is a key of
    `scripts`.
  - G4: a sourced shell path built from a variable that resolves to no tracked file drops the
    entry (fail closed) for `sh:` and `npm:` targets. A make entry is never dropped: it keeps every
    path it resolved (a superset of the 7.4.0 list, which the obligations gate reads) and adds the
    mark `/:incomplete`, which R4 reads as every file. The workflow now maps every target the
    program did not list to null (before: `[]` for a make target), and both R4 and the obligations
    gate read a null make entry as every file (security review: no fail-open path).
  - G5: new `py:<path>` target: the tracked modules a `python|python3 <file>` (or
    `uv run [--extra x] python <file>`) test_cmd or check_cmd script imports, transitively, read
    at the update head. A Python file a script or a make recipe names adds its imports too. A file
    that does not parse, or an unreadable script, drops a `py:` or `npm:` entry and marks a make
    entry `/:incomplete`. G5 bites for check_cmd only: `python3 <file>` is not an allowed test_cmd.
  - Non-weakening: `v800_r4_gaps.test.mjs` runs the 7.4.0 `hook_surface.py`
    (`tests/fixtures/hook_surface_740.py`) beside the new one on the same repos, and the 7.4.0
    `testCmdRuns`/`cmdRuns` (`tests/fixtures/r4_fns_740.js`) beside the new ones over a cross
    product: every old refusal stays, and `cmdRuns` without the R4 flag is unchanged. Two
    `v740_r4_gaps` assertions that a python check script reads no entry now expect the `py:` read.

### Review fixes (car F: reviews A and B)

- B-L1: the G3-3 held-out test cut every 64-hex value out of stdout before it checks that no
  example text (`25"`) is there; a sha256 or digest that ended in 25 failed the test at random.
- A-H1: a gate result of an earlier code round is no longer lost. `runGate` keeps `seen` per gate
  (1 ran, 2 ran with findings, 4 partial with findings). A `not_run` after any earlier mark, or a
  `partial` after earlier findings (`ran` or `partial`), stops with `needs_human` at `gates`. A
  `partial` after a clean `ran` does not stop (a `.js` file beside the python one). The run state carries
  `gates_seen`; a resume restores it (round 0, so it never counts in `gates_not_run`).
- G2 ruling (red baseline): `cover_diff.py` and `mutants.py` run the suite once more in the copy at
  the plan base when the judged tree is red, after `git clean -ffdxq` in the copy (security review:
  no untracked or ignored file the tree's run left can make the base red). Base green: `not_run` "tree red, base green: ...",
  and the workflow stops at `gates` in that round. Base red too: `not_run` "baseline red in
  scratch copy at the tree and at the base (exit a, b): the environment", and the PR lists it.
- A-H2: gitleaks runs with `--config /rules/gitleaks.toml`, the plugin's
  `skills/build-task/gitleaks.toml`: the gitleaks 8.30.1 default rules with the global path
  allowlist removed (pinned as `GITLEAKS_SHA256` in `sec_scan.py`). The default config skips lock
  files, `node_modules/`, `go.sum`, `vendor/`, `site-packages` and binary extensions, and
  `[extend] useDefault = true` inherits that list (checked live). The global regexes and
  stopwords and the per-rule allowlists stay. Live check with the pinned image: a secret in
  `package-lock.json`, `yarn.lock`, `go.sum` and `node_modules/x.js` is found (`ran`).
- A-M3: `cover_diff.py` runs `coverage` through a launcher in its private work dir
  (`runpy.run_module('coverage')`), so the first `sys.path` entry is that dir, not the copy: a
  tree-local `coverage/` package cannot fake the report. Not `PYTHONSAFEPATH`: coverage honors
  `sys.flags.safe_path` and would then drop the cwd that `python -m pytest` gives the tests.
- A-M4: `mutants.py` builds its mutation copy with `git read-tree` and `checkout-index` into the
  private work dir: no `.git`, so code under test cannot `git diff` the mutation. The base re-run
  refills the copy the same way. The restore check compares blob hashes with the judged tree.
- A-M5: `infra:gates:r<n>` runs `security_scan` first, then `coverage` and `mutation`: the scan dir
  is read before any code under test runs.
- A-M6: the planner's `memory_notes` entries that hold a held-out example (its `when` and `then`
  together) are dropped; `tldr`, `plan_diff` lines and criterion text that hold one are redacted.
  The scope-and-plan role bans the values in every other output field, and no longer says a
  later release runs them.
- A-M7: an unattended re-plan after the held-out gate ran in this build asks (`awaiting_confirmation`,
  the re-plan ready): the re-plan resets `state.gates`, so its auto build would lose that result.
- A-M8: the gates get their own test database (`fleet_gates`, in the verify-plan list), not the
  code judge's.
- B-M1: `scratch_copy.py run` kills the child's process group at 540 s and prints
  `timed_out`; the held-out runner role asks for one Bash call with timeout 600000 ms and returns
  `store: "timeout"`, which the script turns into `not_run` (a stop after an earlier round read the
  store). A slow test is no longer a failing example.
- B-M2: `gate_tools.py` bounds its image pull at 480 s and the check, the pull and the check
  again at 560 s (inside the preflight's 600 s call). The first probe pulls the image once.
- B-M3: `db_up.py` bounds `podman run` (a cold image pull) at 480 s and the whole run at 560 s; the
  prompt asks for timeout 600000 ms (was 900000, over the Bash cap). A bound hit removes the
  container.
- Security review of the MEDIUM fixes:
  - A-M6: the held-out filter walks every string of the planner's result but the held-out list
    (criteria examples, `dont_care`, `property`, `spec_quote` and the rest), case and spacing
    ignored; a match is redacted, never a stop (the planner wrote the examples).
  - B-M1: a held-out test run that hits its deadline stops the run (`needs_human`, gate `gates`) in
    every round: never `not_run` (code under test could hang on purpose) and never `fix_code`.
  - A-M4: the mutation copy is `<private work dir>/copy`, not beside the worktree; the restore check
    lstats each file and needs a regular file (no symlink) before it hashes it. Code under test runs
    as the same uid and can still read the worktree: the README threat model says so (task #75).
- A-L9: `held_out.py write` drops an example whose criterion id is not one of the plan's (the
  payload's `ids`): `why: "unknown criterion"`. The runner role says every stored id is a criterion.
- A-L10: `held_out.py` proves the chunk dir is under the run's scratch dir first, then removes it
  on every exit, the early refusals (task id, plan_sha256) included.
- A-L11: `build_dir.py reset` and `clean` remove leftover `scratch/copy-*` and `scratch/guard-*`
  dirs (a step that died before its remove).
- A-L12: a coder-written path in a gate line, the coder's gate finding and the PR's gate text has
  control characters replaced and is cut at 200 characters (coverage, mutation, security).
  The cut is display only: exemption matching and the security gate's unexempted check use the
  raw `path:line` id, so a long or escaped path can never drop a finding (security review).
- A-L13: `sec_scan.py` skips a base `.semgrep` YAML file with no top-level `rules:`; parses
  `est_diff_lines` with an exponent or a fraction as an int and skips the size check when it is not
  positive; is `partial` when the scan dir path holds `:`; and removes the container on TERM.
- A-L14: the README and the notes say the dependency audit and the ruff unused-code check of the
  gates plan are not implemented.
- A-L16: the README threat model says a user-level `PostToolUse` hook with no matcher (checked
  read-only in `~/.claude/settings.json`: yadgar's `post-tool-capture`) fires for the workflow's
  agents too, so held-out text can reach that hook's store.
- B-L2: the held-out runner reserves its agent (`reserve(1)`) before it counts it.
- B-L3: the code-round reserve counts `infra:state:committed` (11, was 10).
- B-L4: `sec_scan.py`'s deadline is 520 s (was 540), so the container removal and the cleanup fit
  in the 600 s call.
- B-L5: `db_sweep.py` stops at 150 s (`FLEET_DB_SWEEP_DEADLINE` lowers it) and still prints; the
  prompt runs it with timeout 180000 ms. The push probe's one 120 s dry run fits `RUN_180S`.
- B-L6: this heading's date; `/plugin marketplace update` in the README upgrade steps; the
  `build-workflow.mjs` header says 495000.

### Tests changed on purpose (car F)

- A-H1: the round-2 scripts of the G2, G5, G6 and G7 workflow tests add an `infra:gates:r2` stub
  (round 2 reports the gate again; the default not_run or partial after round 1's findings now
  stops). `runGate`'s stored entry has `seen`; the run-state key list has `gates_seen`.
- G2 ruling: the red-baseline tests of `cover_diff.py` and `mutants.py` expect the base run and the
  new reason.
- A-H2: the sec_scan argv test expects `--config /rules/gitleaks.toml`, and the rules mount holds
  `gitleaks.toml`.
- A-M5: the gate slot order tests expect security_scan, coverage, mutation; the prompt snapshot
  pins move (car F line).
- A-M8: the gates' DSN ends in `/fleet_gates`; the db-up list adds it.
- B-M2: the G1-5 and G7 pull tests expect 480 s.
- B-M1 (security review): the held-out timeout test expects a stop at `gates` in round 1.
- B-L4: the G8 deadline test expects 520 s and a container removal on TERM.
- B-L3: the G2, G4, G5 and G7 reserve checks expect `reserve(11 + ...)`.

### Upgrade notes

- The plugin name changes, so the old install is not updated in place. Uninstall it first:
  `/plugin uninstall fleet@maxagahi-marketplace`. Then `/plugin marketplace update maxagahi-marketplace`,
  `/plugin install ccpmcwf@maxagahi-marketplace` and `/reload-plugins`. Check the install with
  `/ccpmcwf:build-task probe`.
- `/build-task --unattended` is now `/build-task --auto`.
- Run `/ccpmcwf:build-task probe` once after the install: its preflight pulls the pinned gate image
  (`AUDIT_IMAGE`, about 10 GB; car F, B-M2) once. A later probe or run only checks it.
- The rename leaves the plan and run-state refs, the branches and worktrees, the policy file and the
  held-out store where they are, under their old names.

## [7.4.0] - 2026-11-17

Fleet 7.4.0: the combined step-3 batch (plan `docs/plans/fleet-step3-batch-7.4.0-2026-11-17.md`).
One release for every remaining step-3 fleet task the plan puts IN, built in six cars on one branch.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 7.4.0), then start a NEW session: the workflow
  looks for its own `fleet/7.4.0/scripts` dir.

### Changed

- Car 1, #34 (L2141, Max ruling 2026-11-14 "Lift caps on git network calls"): a git child that
  talks to a remote, and the credential helper it starts, runs without the program's 1 GiB memory
  and CPU caps (`preexec_fn=lift`): `remote_head.py` ls-remote, `tf_gate.py` ls-remote and fetch,
  `pr_state.py fetch` (`run(..., net=True)`), and every network call of the new `push.py`. Local
  git commands keep the caps. No cap value changes.
- Car 1, #9 push (L2008): the push and the plan-mode push-access probe run in one program,
  `push.py` (`push` and `probe` modes). In push mode it checks the branch (not the default),
  HEAD (the approved sha) and a clean worktree, pushes once, retries a network failure after 5,
  15 and 45 s while the 540 s deadline leaves room for one more attempt and a 60 s head read
  (each head read is bounded by what is left of the deadline), classifies git's output
  (the `push_classify.py` rules) and reads origin's head (gh api, else ls-remote) itself. It prints
  `{push_result, exit_code, hook_tail, tail, attempts, remote_head, args, program, digest}`; the
  workflow checks the digest and that `args` are the ones it sent for every result. The target
  repo's pre-push hooks run on purpose (the one fleet git call without `core.hooksPath=/dev/null`)
  with the push's hook env, passed as a JSON argument. Probe mode runs the 120 s dry run and
  prints the push-probe keys (the `push_probe.py` rules). The prompts hold no `$?`, no redirect and
  no shell loop. `non_ff`, `remote_rejected` and `ambiguous` stop for a human; `network` after the
  ladder, or any other result, fails.
- Car 1, #36 B1 (L2143): a hook-surface or ruleset-surface read that failed with no HTTP status
  (`HTTP None`: gh crashed or timed out) stops with "transient GitHub read failure; re-run", not
  "hook change needs Max's confirmation". Any other read error keeps the old text.
- Car 1, #36 B6: the gh stderr redaction of `ruleset_surface.py`, `pr_convention.py` and
  `gh_identity.py` turns `Bearer <token>` of any length into `Bearer ***`.

- Car 2, #13 (L2015): the porcelain tree diffs of `hasher.py`, `review_paths.py`, `fleet_scan.py`,
  `verify_since.py` and `format_files.py` (`differs()`) pass `--ignore-submodules=none`, so a repo's
  `diff.ignoreSubmodules=all` no longer hides a gitlink change. `hook_surface.py` runs git with
  `GIT_CONFIG_NOSYSTEM=1` and `-c core.fsmonitor=false` (a system or repo fsmonitor program ran on
  its `ls-files`); its two `core.hooksPath` reads keep the system config, so a system hooksPath
  inside the repo stays hook surface. The hook gate's stop text and the writer-round and
  re-freeze halts map C0, DEL, C1 and U+2028/U+2029 in a path to `?` (`logPath`), so a path with
  a newline cannot forge a log line.
- Car 2, #15 (L2017, Max ruling "Allow, hooks run at commit"): `format_files.py` no longer refuses
  a selected file under a directory hook path (a writer's new `scripts/tests/test_x.py` under
  `pytest scripts/tests/`); the hooks run on it at the commit step. In dirty mode (format-code)
  only a selected path that is also frozen is exempt: the post-coder hash check refuses any change
  to it (F3). The plan exempted every dirty path; an unfrozen dirty path under a hook dir stays
  refused, because a dir only a remote hook's args or a lenient hook names is never frozen by
  `hook_refs`, and no later gate would see it. The ruling covers plain files only (security
  review): a selected file that loads on import or configures a tool (`conftest.py`,
  `__init__.py`, `*.pth`, `*.ini`, `*.cfg`, `*.toml`, `setup.py`, `package.json`, dotfiles,
  `jest.config*`, `vitest.config*` and similar) stays refused in both modes. Still refused: a symlinked or replaced hook dir, a
  gitlink, a non-selected untracked or ignored file, a non-selected tracked edit. #12 closes with
  this ruling (a comment at `isHookPath` names it).
- Car 2, #16 (a) (L2021): `hasher.py` `hook_refs` freezes the repo file of a `--opt=value` token
  (`--config=ruff.toml`), and with it that file's dir tree, as for every referenced file. A pure
  tightening.
- Car 2, #20 (L2026, Max ruling Q1 (a)): in a non-lenient local hook, a token of digits only, and a
  read-only subcommand right after its PATH command (`cargo` metadata, tree; `go mod`, then
  verify or graph; `git` diff, status, log, ls-files), are arguments. Subcommands that build or
  run repo code (cargo build, check, clippy, test, doc, fmt; go test, build, vet, generate) stay
  refused (security review). A cargo pass freezes `.cargo/config`, `.cargo/config.toml`,
  `rust-toolchain` and `rust-toolchain.toml` (absent ones as MISSING): they choose the binary
  cargo runs. The command token stays strict, a repo script named `cargo` gives no pass, and
  every other plain token stays "unresolvable local hook".
- Car 2, #18 (L2024): a contract-drift retry empties the role's own build dir first
  (`infra:build-reset:<role label>:drift`): test writers (short and full path), the test judge,
  the code judge, pr-review and the sweep; and the coder's one role_file re-ask (its steps 1 and
  2 run the frozen tests again).
- Car 2, #22 (cap part, L2029): `hash_diff.py` takes `--allow <JSON list of "<map>:<key>">` right
  after `<scratch>`. `changed` and `total` cover only the keys outside the list (capped at 50);
  the new keys `allowed` (at most 50 rows) and `allowed_changed` cover the listed ones. The writer
  round passes its own test files and the re-freeze its criteria's test files, so 50+ owned test
  files no longer halt the run with a mangled name ("files: (10 more)"). Past 50 keys outside the
  list the writer round stops with "writer touched more than 50 changed files outside the round's
  test files (<n> more)" and the re-freeze with the same text; the writer-round halt now names
  every unowned changed path, not only the first. The workflow checks the relay's split (an
  allowed row must be a listed test file, a changed row must not), so a forged split fails closed.
  A re-freeze with no changed map logs 0 changed files (an early return had left NaN).
- Car 2, #11 (L2012): tests only; the three `test_db_prefix` checks already refuse `"iam_db_\n"`
  and accept `f_` and `fl_`.
- Car 2 dist: 453,981 bytes (+2,216; the plan estimated ~700).

- Car 3, #4 (L1995): the README Role contract lists all 22 `STOP_GATES` in src order.
- Car 3, #28 (L2056): the README says eleven role prompts and names `fleet-ci-classifier`; so
  does the root README's fleet section.
- Car 3, #17 (L2023, Max ruling Q7 "keep strict, document"): a README Known limits line: Node build
  leftovers (`.next/`, `tsconfig.tsbuildinfo`, the coverage dir, `.eslintcache`) in the worktree
  stop the hash check; the `TURBO_CACHE_DIR`, `MYPY_CACHE_DIR` and `COVERAGE_FILE` rows are not
  verified on real tools. #18: one fleet run per worktree at a time (a second run's build reset
  deletes the first run's build dirs).
- Car 3, #69 (Max ruling Q11 "decline the HMAC"): the README Threat model lists a forged sealed
  plan ref under Not defended: the ref is self-hashed, any role with a shell can forge one, roles
  are inside the trust boundary (ADR-1152), and the sealed `kind:ref` check blocks only accidental
  cross-task branch adoption.
- Car 3, #23 (L2035): when the digest-checked `session_project` ran in a worktree under the repo
  (`<repo>/.claude/worktrees/`; car 4 Y1 took the repo root out), the gate log has "WARN
  session_project ran in <cwd> ..."; the run goes on. The no-proof texts name the next step: intake's stop says "start the session in a directory
  under the repo (a .yadgar/project-id or an origin remote)", and the write-back reason with no
  project at all adds "pass args.project, or ...". `session_project.py`'s header lists where its
  derive differs from yadgar-client c2200bb `src/project.rs` (64 vs 16 insteadOf passes; a 4096-byte
  strict-UTF-8 project-id read that ends the program on error where the client falls through to
  the origin remote; a 60 s timeout and core.fsmonitor off on every git call).
- Car 3, #30 N1 (L2098): plan mode stops (needs_human) when a source body holds
  `<!-- fleet-brief:v1 -->` and the caller's confirm is not `ask` ("re-run with confirm ask (a
  briefed task is confirmed by Max)"), before the planner runs. Under unattended the marker stays
  a ruling, as in 6.3.0. #30 L3: `brief_check.py` cuts a `:<line>[:<col>]` and a possessive
  `'s`/`’s` suffix off a token before the IaC and hook checks.
- Car 3, #31 (L2103, the leak part): `policy_init.py` `temp_copy` removes its temp file when the
  fchmod, write or fsync raises, then raises again. P7, P8, T5 and T6 stay manual.
- Car 3, X1 (car-2 report): `tf_gate.py` (its three tree diffs) and `changed_defs.py` (the
  name-status and the per-path diff) pass `--ignore-submodules=none`. `tf_gate.py` reads through a
  scratch repo, so only the user's global `diff.ignoreSubmodules=all` could hide a gitlink bump
  there; `changed_defs.py` read the repo's own. `changed_defs.py` lists a gitlink at either end as
  unclassified (it has no blob; the flag alone would have crashed the program on `cat-file blob`),
  so the callers gate checks it against the plan's files.
- Car 3, X2 (car-2 report): `logPath` maps control characters in every remaining halt and gate
  line that carries a path from a program relay: format-tests and format-plan (refused, frozen,
  outside, reformatted, purged), the judge fingerprint keys, changed_defs (skipped, unclassified,
  the callers findings), the plan commit (dirty, files, DSN paths, park dirty), the scope fence,
  the frozen-resume and freeze suspicious paths, tf_gate (problems, hints, IaC files), the fleet
  scan, the update-branch overlap, the orchestrator scan reasons, the short-path writer, the
  pre-freeze hook failures, the code-round hash violations, the review sweep triggers, and the
  session cwd.
- Car 3 dist: 455,022 bytes (+1,041; the plan estimated ~700; X2 is outside the estimate).

- Car 4, #29 (L2084): the five R4 gaps the 6.1.0 entry listed as known are closed. Each one only
  adds refusals to the update-branch rule R4; none accepts more. `hook_surface.py`: N1, an npm
  script follows a nested `npm|pnpm|yarn run X` (and `npm test`/`npm t`) with its pre and post
  scripts, depth 3, with a visited set; a nested run of a missing script (with no `--if-present` in
  that call) or a deeper chain drops the `npm:<name>` entry (R4 then refuses every moved file, and
  plan mode gives the #39 finding). N2, a tracked dir named in an npm script
  or a make recipe is listed as `dir/` (for example `node --test test/`), and R4 matches every
  path under it. N3, `-p mod` and `-m mod` in a script or a recipe resolve to `mod.py`,
  `mod/__init__.py`, `mod/__main__.py` and the parent `__init__.py` files (tracked only). N5, a
  tracked shell script a script or a recipe names adds the tracked files it sources (one level,
  read at the rev; a `$(dirname "$0")/x`, `${BASH_SOURCE%/*}/x` or `$DIR/x` path by its tail), and
  the new target `sh:<path>` lists them for a script test_cmd or check_cmd; R4 reads it at d, and
  an unread script refuses every moved file. N4, test_cmd `npx jest|vitest` also runs
  `jest|vitest.setup.*`, `jest|vitest.config.*`, `setupTests.*` and `*.setup.{js,ts,...}`. The
  obligations gate (`cmdRuns` without the R4 flag) keeps its exact-path match: a `dir/` entry there
  would refuse every test file the fleet writes under `tests/`. It does get the new file paths of
  a make target: the `-m`/`-p` module files and the libs a recipe's script sources. A coder edit
  of such a file is now refused unless the obligation lists it (stricter). Still not checked: an
  npm test_cmd whose script runs jest (the setup files are not named in the script), a nested npm
  run with `--prefix`/`--workspace`, a bare nested `yarn <script>` or `pnpm <script>` (no `run`),
  and a sourced path whose variable tail does not resolve to a tracked file.
- Car 4, #39 part 2 (L2162): plan mode passes the npm target of an npm, pnpm or yarn test_cmd to
  the plan hook-surface read. When `package.json` with `scripts.<name>` is not tracked at the
  worktree root at HEAD (or the script cannot be read), it is a plan finding through
  `planFindingsStop` ("... npm would walk up into the main checkout"): a re-plan while audit rounds
  are left, then needs_human. The finding also fires on the N1 fail-closed cases (a nested run of
  a missing script, a chain deeper than 3). npm 11.19.0 checked again: `npm_config_prefix` and
  `npm_config_local_prefix` do not stop the walk-up to a parent `package.json`; only `--prefix`
  does. Not guarded: `npx jest|vitest` (`npm prefix` in a dir with no `package.json` also prints
  the parent's dir, so npx resolves the main checkout's local prefix).
- Car 4, Y1 (car-3 report): the #23 WARN fires only when `session_project` ran under
  `<repo>/.claude/worktrees/` (a fleet or agent worktree, where a cd is ignored). The repo root is
  the normal start and no longer warns.
- Car 4 dist: 456,305 bytes (+1,283; the plan estimated ~1,600).

- Car 5, Z2 (security fix, car-4 review): the N1 `--if-present` skip in `hook_surface.py` was
  fail-open. It now holds only for the exact forms `npm|pnpm|yarn run --if-present X` and
  `... run X --if-present`, alone in their `;`/`&`/`|`/newline segment, with no `cd`, `pushd`,
  `popd`, `export`, `npm_config`, `(`, backtick or `--prefix` earlier in the script text. A nested
  run of a missing script with `-w`/`--workspace(s)`, `--prefix`, `-C`, `--filter`, `-r`/`--recursive`,
  `--if-present` after `--`, an env prefix, `env -C` or an earlier cd/subshell drops the
  `npm:<name>` entry (fail closed). New skip = old skip AND the exact form.
- Car 5, Z1 (#39 extension): plan mode guards `npx jest|vitest`. The plan hook-surface read asks
  for the new target `pkg:package.json` (an entry only when `package.json` at HEAD is a JSON
  object); no entry is a plan finding through `planFindingsStop` ("... npx would resolve the main
  checkout's prefix"), as for the J1 npm guard. `npm exec` is not guarded: it is no allowed test
  runner.
- Car 5, #64 (pr_test_block follow-ups): the claim check reads more count forms, each only adding
  claims: markdown around the number (`**147** passed`), `n+`, one word before the noun
  (`147 unit tests`), `pass`/`fail` after a number, `passing: 5`, NBSP or one newline between
  number and word, and `n/m` or `n of m` with a whole test word within 40 characters on its line
  (not after `#`, no bare dash as the word, no blank line inside). The workflow's own stats and
  test blocks give no claim (a test runs the real templates through the program). The stats row
  skip (`<n> test rounds)`) holds only on a line that starts with `| tests written |` inside the
  stats region. `ownClaims` exempts a claim only as a whole phrase with word bounds ("13 tests"
  supplied no longer exempts "3 tests"). The test block says "errors not reported" for a judge
  with no `errors` count (was "0 errors"), and the total is passed + failed. `pr_body_block.py`
  refuses (error, no write) a stats region that holds the test block marker (an opener-written
  `<details><summary>Built with ccpm fleet` above the block). Deviation from plan item 2 (brief
  rule "all gate edits only tighten"): the shipped P1/P2 matches stay, so "test 2 of AC3" and
  "Step 2 tests the parser" are still claims; Max to rule if the false positives should go.
- Car 5, #66: `pr_test_block` and `pr_body_block` are in `ERROR_BRANCH_PROGRAMS`. A relay the agent
  marked failed for the program's own `error` (valid digest and args) reaches the caller's stop
  (stop_gate `stats`) instead of "returned failed". The pr-stats step routes through a new `route`
  argument of `infra()`, with no digest retry (a write step). `hash_diff` stays out (it runs
  through `softDispatch`). The failed-relay digest retry re-runs `format_files` and
  `pr_test_block`; both are idempotent (the block is replaced in place, an equal body is not
  edited).
- Car 5, #68: `callers.py` lets the summary of one symbol reach 16384 bytes (`SUMMARY_CAP_ONE`;
  `doctest_md` can list many docs); two or more symbols keep 4096. This is a transport cap, not a
  gate: the content is still checked by count and sha256. The finding for auto hits over the
  caller read budget names the callers file. The on-disk callers path adds up to 18 plan-mode
  agents (36 with retries), so a heavy run can reach "agent cap 100 reached" (fails closed); no
  memo in this release. The 7.2.0 entry's "every joined list is checked against the summary count
  and hash" is reworded (the auto part is checked by count).
- Car 5, #70 items 1, 2, 4 (item 3 parked, Q12): `scratch_copy.py run` scans a shell's whole argv
  (sh, bash, dash, zsh, ksh), so `+O`/`+o` and value options no longer end the inline-code scan,
  and a script's own `-c` arg is refused too. Value-taking options skip their value: ruby and perl
  `-I`, `-r`; node `-C`, `--conditions`, `--title`, `--input-type`; python
  `--check-hash-based-pycs`. The scan with the old table runs as well, and either one refuses. The
  agent PATH shim stays the primary guard. `commandShapeProblems` refuses a `test_cmd` whose argv
  has an inline-code form (`inlineCodeArgv`, the same forms and tables as `scratch_copy.py`):
  "test_cmd runs inline code ...".
- Car 5 dist: 459,113 bytes (+2,808; the plan estimated ~500 for #64, #66, #68, #70; Z1, Z2 and
  the JS port of the scratch_copy form list are outside the estimate).
- Car 6, #64 item 2 (Max ruling): `pr_test_block.py` drops a claim only when it lies wholly inside
  one of two exact ordinal forms: "test N of AC<k>", and "Step N tests" / "step N tests" followed
  by a word. Real counts ("2 tests pass", "tests: 5 passed", "12/12 tests") stay claims, also on
  the same line as an ordinal form.
- Car 6, #26 (L2054): plan-audit writes a two-sentence paraphrase of the brief's outcome before it
  reads the plan. A gap is a routed `advisory: paraphrase gap` finding. It never changes the verdict.
- Car 6, #45 (L2179): a Non-goal covers a brief requirement only when the brief puts it out of
  scope, or an Open decision cites the brief line. Else plan-audit returns `plan_defect`. The
  planner puts every narrowing in Open decisions.
- Car 6, #46 (L2180): plan-audit traces each example through the loader, schema or validator its
  test uses; an example that path rejects or changes is `untestable_criteria`. A test writer that
  cannot reach an example returns `needs_human` naming the criterion.
- Car 6, #60 step 3 (Max Q3 (a)+(c)): after plan-audit approves and before the plan is sealed, the
  gate sweep runs on the plan (`role:gate-change-nonweakening-sweep:plan`, `mode: "plan"`) when a
  planned path matches `GATE_PATH_RE` or the planner sets `touches_gate`. A `weakening` verdict
  routes each loosened unit to a re-plan; at the last round it stops (`intent`). An unmeasured unit
  stops. The sweep role gets a "Plan mode" section. Deviations: the plan-mode call gets no build
  env (plan mode has no build scratch, as plan-audit), and `touches_gate` is a plain optional
  planner output, not sealed (no build step reads it).
- Car 6, #61: the coder may return `needs_human` with `test_conflict: {test, findings, why}`. A
  well-formed one goes to the code judge in the same round (input `test_conflict`); `plan_wrong`
  re-plans, `fix_tests` re-opens the test round, any other verdict stops on the coder's own
  needs_human. A pr-review blocking finding with `target: "plan"` re-plans instead of a coder
  round (after update-branch it stops, as a judge plan_wrong does).
- Car 6, #61 Q4 (Max ruling (b), not the plan's default): unattended, a re-plan while the PR is
  open is built in the same run. The first rebuilt commit is made on the PR's old head (the commit
  step gets `parent`, checks `merge-base --is-ancestor`, runs `reset --soft <parent>` and commits
  the same tree). The workflow stops (`commit`) when the reported parent is not that head. The push
  is a fast-forward; nothing is force-pushed; the superseded ref stays. Every auto gate still runs.
  An interactive run still asks; a second re-plan in one run asks. New tightening: an unattended
  re-plan that touches an IaC path asks (with or without a PR), and a coder test conflict in an
  update round stops as before (no judge).
- Car 6, #61 Q4 limit (needs Max's ruling): before the rebuilt commit the run reserves 21 agents
  (`OPEN_PR_SHIP_AGENTS`: commit, push, PR update and one review), so the PR is never changed
  unless its re-review fits the 100-agent cap. A re-plan found by the review of a run that built
  the PR (a whole build, a re-plan and a second whole build) does not fit: that run stops `cap`
  before the commit, with the PR untouched. In practice Q4 (b) pushes only from a resumed run (for
  example a resume at `pr_open`). The cap is not raised here.
- Car 6, #72: the supported route for a greenfield repo's first `pyproject.toml`: the plan lists it
  in one criterion's `test_files`, the writer creates it before the freeze, and the writer-round
  check accepts a section change of a config file the round owns (the section's own file decides).
  The freeze covers the whole file, so the coder cannot change it later. Planner rule, README text,
  and a `<paths>` rule in the writer, both judges and the coder.
- Car 6, #73: `UV_PROJECT_ENVIRONMENT` and `UV_CACHE_DIR` are per-role build env rows (`uv-venv`,
  `uv-cache` under the role's build dir), so `uv run` writes no `.venv` in the worktree. Cost: the
  uv cache is cold in every role (5.0.6: no role reads another role's output).
- Car 6 dist: 463,963 bytes (+4,850).

### Removed

- Car 1, #9: `push_classify.py` and `push_probe.py`. Their rules moved into `push.py`; no prompt
  ran them any more, and every shipped program must be run by some prompt (4.0.2 1997). The
  program count is 44 (`PROGRAM_COUNT`). The plan expected both kept (46); its "resume check"
  use of `push_classify` does not exist in the code.

### Review fixes

Two reviews of cars 1 to 6 (A: gate weakening and security; B: correctness and run reliability),
fixed before the PR.

- A-M1 (`push.py`): the push goes to the origin URL sealed at plan time (`remote_head.py`'s form
  and its hard `-c` overrides, minus `core.hooksPath`: the pre-push hooks still run), with the
  explicit refspec `refs/heads/<branch>:refs/heads/<branch>` and no `+`, so no repo config forces
  it or sends it to another ref. Before it pushes, the program refuses any local, worktree or
  command-scope `url.*` key, any `remote.*.push|pushurl|receivepack|mirror` key, and a remote
  section named by the sealed URL (includes expanded). The upstream (`branch.<b>.remote`,
  `branch.<b>.merge`, `refs/remotes/origin/<b>`) is set in separate local calls after the push.
  The head read after the push uses gh, else `ls-remote` of the sealed URL with no repo (never the
  repo's origin or `uploadpack`). The push args gain `<sealed_url> <parent|-> <tree|->` (12
  args). A pre-push hook now gets the sealed URL as its remote name and URL (before: `origin`).
  `tfGate`, which runs before every push, already stops on a missing sealed URL or an origin URL
  that changed since the plan.
- A-M2: the open PR's head of a re-plan is the script's expected head (the approved sha the push
  checked on origin), never the replan-reset agent's `superseded_head`; a `superseded_head` that
  differs stops the run. The push after the rebuilt commit passes `[parent, tree]`; `push.py`
  then checks `approved^ == parent`, `approved^{tree} == tree` and origin's head at the sealed URL
  == parent before it pushes.
- A-M3: a writer may change a `[tool.pytest]` table of a `pyproject.toml` it owns only when the
  file is new in the round. The hasher lists a section key for every existing `pyproject.toml`
  (`ABSENT` with no table), so the workflow accepts only a section key that `hash_diff` lists as
  `added` (the review asked for `pre.hashes.files[file] === "MISSING"`; the workflow holds map
  summaries, not values, and the key kind is the same fact). The hasher flags a `pyproject.toml`
  that is not in HEAD whose pytest table has an addopts token `-p`, `-k`, `-m`, `--deselect`,
  `--ignore` or `--ignore-glob` (or unparseable addopts), sets `python_files`, `python_classes`,
  `python_functions` or `norecursedirs`, or has `testpaths` that leave out a frozen test file in
  its directory; the freeze stops on a flagged path. An existing (committed) file is not flagged.
- A-M4: the coder's `test_conflict` is capped (test, why and each finding at 2000 characters, at
  most 20 findings) and its gate line goes through `logPath`. Unattended, a `plan_wrong` that a
  coder test conflict started asks (`plan_wrong: ask`, the re-plan ready), never an automatic
  re-plan build: Max's Q4 covers review and sweep findings.
- A-m1: the push tail in a stop reason and the IaC list of an unattended re-plan go through
  `logPath`; the tail splits on CR and LF.
- B-M2 (`push.py`): each push attempt's timeout is `max(1, left() - READ_RESERVE)`, so the head
  read keeps its 60 s.
- Security follow-up to A-M1 (an allowlist, option B): `push.py` also refuses any `http.*`,
  `credential.*`, `ssh.*`, `core.sshCommand` or `core.gitProxy` key, and any `remote.*` key but
  `<name>.url` and `<name>.fetch`, from the repo's config (local, worktree) or an inherited
  `GIT_CONFIG_*` (command). The hard `-c` values cannot reset a URL-scoped key such as
  `credential.<url>.helper` or `http.<url>.proxy`, so such a key is refused, not overridden. The
  user's global and the system config (root-owned; Homebrew, Xcode and Git for Windows put
  `credential.helper` there) are used as before: `push.py` no longer sets `GIT_CONFIG_NOSYSTEM`,
  and a system `url.*` or remote push key is refused like a local one. The plan-mode probe is a dry run
  before any role ran, so it reads the human's repo config unchanged. The `ls-remote` head reads
  run with no repo and read no repo config.
- Security follow-up to A-M3 (an allowlist): in a new `pyproject.toml` the pytest table may hold
  only `addopts`, `testpaths`, `python_files`, `norecursedirs`, `markers`, `minversion` and
  `xfail_strict`; an unknown key or `[tool.pytest.*]` subtable (other than `ini_options`) is
  flagged. An addopts token passes only as `-q`, `-v`, `-x` or `-r<report chars>` (short clusters
  read char by char, for example `-qx`, `-vv`, `-rfEs`) or exactly `--strict-markers`,
  `--strict-config`, `--tb=<style>`, `--maxfail=N`, `--durations=N`, `--color=yes|no|auto`; every
  other token is flagged, an abbreviated long option included (`-W` and `--import-mode` are not
  allowed). `testpaths`, `python_files` and `norecursedirs` must keep every frozen test file in
  the file's directory collected; `python_classes` and `python_functions` are flagged.
- B-M1: the #39 walk-up guard reads only the new hook-surface target `pkg:scripts.<name>` (`[]`
  when the root `package.json` at HEAD is a JSON object with a string `scripts.<name>`). The
  nested `npm:<name>` entry is R4's only: a root `scripts.test` of `npm run -w packages/web test`
  or `cd web && npm run build && jest` plans with no finding; no root script still stops. In the
  nested reader a valued flag (`-w`, `--workspace`, `--prefix`, `-C`, `--dir`, `--filter`, `-F`) is
  never the script name, and a run with such a flag (or `--workspaces`, `-r`, `--recursive`) has no
  R4 entry (another package's script).
- B-m8: `yarn test:unit` (and pnpm's bare `name:x` form) names that script, not `test`.
- A-m4: yarn never takes the `--if-present` skip (`yarn run X` runs a package binary when the
  script is missing); a missing script under yarn drops the entry.
- B-m2: `hook_surface.py` passes `maxsplit=1` by keyword.
- A-m2: every `git diff-tree` in `fleet_scan.py`, `branch_scan.py`, `plan_files.py`,
  `scratch_copy.py` and `format_files.py` passes `--ignore-submodules=none` (a `.gitmodules`
  `ignore = all` hid a gitlink change from diff-tree). `fleet_scan.py` exits non-zero when the PR
  adds or changes a `submodule.*.ignore` key (merge base against the head), so the push and PR
  steps stop.
- A-m3: `format_files.py` `config_like` compares names lower-cased and covers `jest.setup.*`,
  `setupTests.*`, `vitest.workspace.*` and any path under `__mocks__/`.
- B-M1 deviation: the brief's empty `npm:` target for a flag-first `npm run -w X test` is not
  needed. The test_cmd shape check refuses that form before the guard, so the guard reads
  `pkg:scripts.<name>` only.
- B-M3: the plan sweep runs only for a planned path on a gate path (planned files, criterion test
  files, changed-symbol occurrences with a criterion) or `touches_gate`; a caller occurrence alone
  (no criterion, or only an `infra:callers` hit) no longer triggers it. A sweep that did not finish (not `ok`, no units) and a unit not measured are gate
  warnings (the post-PR sweep decides), not plan stops; a weakening verdict still stops the plan.
  The role's plan mode: a planned gate with no shipped side gives no unit (`not_applicable`,
  `units: []` when none is left).
- B-M4: `UV_CACHE_DIR` is per run and per tier, outside `build/` (a build reset deletes `build/`,
  never these dirs): `<scratch>/uv-cache/<nonce>/write` for the test writers and the coder,
  `<scratch>/uv-cache/<nonce>/gate` for every other role and hook env (judges, sweeps, pr-review,
  commit hooks). The cache is split so that a role that writes code can never put a wheel or build
  in the cache a gate installs from. This relaxes the 5.0.6 rule (no role reads what another role
  left) for this one variable, within a tier only. `UV_PROJECT_ENVIRONMENT` stays per role.
  `build_dir.py clean` deletes `<scratch>/uv-cache` with `build/` (never through a link).
- B-m1: the push-access probe prompt asks for a 180000 ms Bash timeout (`RUN_180S`); its git runs
  up to 120 s.
- B-m3: the push slug check uses `PUSH_SLUG_RE`, the same pattern as `push.py` `SLUG` (a test
  compares the two sources).
- B-m5: `OPEN_PR_SHIP_AGENTS` is 14, counted from the code: commit 1, push 3 (fleet scan, tf gate,
  push), PR update 2 (fleet scan, pr-opener), the review's own reserve `REVIEW_AGENTS` (7), margin 1. Build
  resets, path checks, the PR tail and the run-state writers after the PR is open sit outside the
  cap. A test counts the capped agents of a resumed Q4 run (11) against it.
- B-m7: a fleet-brief marker under confirm `default` or `auto` (not unattended) makes the run ask
  (`confirm ask`, with a gate line) in place of a needs_human stop.
- B-m9: the plan doc says 44 programs (`push.py` in, `push_classify.py` and `push_probe.py` out).
- Review fixes dist: 465,052 bytes (+1,089 over car 6).

### Tests changed on purpose (review fixes)

- New: `v740_review_push` (A-M1 R1-R3 on real git with local bare repos, A-M2 R4, B-M2 R5, B-m6
  R6), `v740_review_gates` (A-M2, A-M3, A-M4, A-m1).
- `v740_push_program`: push args carry the sealed URL and `- -`; a wrapper git maps the URL to the
  bare origin; P2 finds the push line by `'push', '--receive-pack=git-receive-pack', url`.
- `build_task_run` push prompt test: args end `["gh", "o/r", "540", "git@github.com:o/r.git",
"-", "-"]`; the head-read fallback is `tip(url, ...)`, never `ls-remote origin`. Harness
  `pushOn` passes the 12 args.
- The `infra:replan-reset` stubs (`v630_unattended`, `v4_s3`, `v630_flow`, `build_task_run`,
  `v740_test_conflict`) echo the prompt's `expected_head` as `superseded_head`; `build_task_run`
  and the `v740_test_conflict` Q4 test read the expected head, not `5555555`. The Q4 resume test
  pins the push's parent and tree args.
- `v5010_prompt_snapshot`: the three build pins move (push args); calls unchanged.
- New: `v740_review_lows2` (B-M1, B-m2, B-m8, A-m2, A-m3, A-m4); the A-M3 allowlist test in
  `v740_review_gates`; the transport keys in `v740_review_push` R1 (R3 no longer sets an
  `uploadpack`: R1 refuses it).
- `v740_if_present_npx` Z2: `yarn run lint --if-present` left the exact forms (A-m4).
- `v503_dsn_precheck` backstop: the `plan_files` sha pin moves (A-m2 flag only).
- `v740_npm_walkup` J1: the plan targets are `[npm:<name>, pkg:scripts.<name>]`; a tracked script
  is the `pkg:scripts.test` entry (B-M1).
- New: `v740_review_b` (B-M3, B-M4 tiers and cleanup, B-m1, B-m3, B-m7); the B-m5 count test in
  `v740_test_conflict`; `v740_review_push` R3b (system config kept, command-env keys refused).
- `v506_build_env` table test: `UV_CACHE_DIR` is the one value outside the role's dir (B-M4).
  `build_task_run` ARRAY_SITES and `v403_schema_types` READS map the plan sweep's `sw.units`
  (B-M3).
- `v740_plan_sweep` Z4: an unmeasured unit is a warning and the plan goes on (B-M3).
- `v740_uv_env` U1: `UV_CACHE_DIR` is `<scratch>/uv-cache/<nonce>`; harness `BUILD_ROWS` gives it a
  `null` sub-dir (B-M4).
- `v740_brief_marker` M1, M2 (body_slug): the marked brief asks (`awaiting_confirmation`) in place
  of `needs_human` (B-m7).

### Tests changed on purpose (car 1)

- New: `v740_git_net_lift` (B1-B3), `v740_push_program` (P1-P4), `v740_review_lows` (H1-H5).
- `v632_gh_rlimit`: the lift tests skip at a hard `RLIMIT_AS` of 1 GiB or less (#36 B5,
  `harness.liftSkip`, `FLEET_TEST_HARD_AS` forces the value); the source check pins
  `preexec_fn=lift if (not cmd or net) else None` (#34); the HTTP None relay test pins the
  re-run text (#36 B1).
- `v610_update_coder` 6.1.0 review 5: `g` passes `net` through.
- `build_task_run`: the push prompt, classifier and relay tests read `push.py` (the classifier
  fixtures run through `harness.pushOn`, a stub git); the 1959, caps and PATH prelude tests read
  `push.py`; ARRAY_SITES drops the probe's `r.args` read. `v403_schema_types`: READS for
  `prog:push`, no `pa` reads, no `pushProbe` args reads.
- `v4_s3` 1985: the probe relays echo `push.py probe` args; the real-python classifier test runs
  through `harness.pushOn`. `v4_s1`: 44 programs; the probe's wrong-program gate line names
  `push`. `v4_s5` AC-1981-1: the push's hook env is the JSON argument. Harness: push and probe
  relay keys, `pushArgsOf`, the hook-env check of `infra:push`.
- Version pins 7.3.0 -> 7.4.0 (`harness`, `v4_s1`, `v4_s3`, `v5_roles`, `v600_s3`,
  `build_task_run`, `v403_schema_types`, `v622_fixes`).
- `v5010_prompt_snapshot` pins: the push and probe prompts and the hook stop text.

### Tests changed on purpose (car 2)

- New: `v740_db_prefix` (T1), `v740_hook_git` (G1-G3), `v740_hook_dir_allow` (F1-F3, Max ruling
  L2017), `v740_hasher_hook_refs` (K1-K3), `v740_drift_reset` (R1), `v740_hash_diff_allow` (W1, W2).
- `v503_db_prefix`: BAD adds `"iam_db_\n"`, GOOD adds `f_` and `fl_` (#11).
- `v504_pycache` (#15, Max ruling L2017): the selected-file case (~:125) now expects no refusal;
  the dirty-mode "frozen untracked test" case (~:250) moved to `v740_hook_dir_allow` as accepted.
  The other v504 refusals (non-selected, ignored, untracked, hidden edits, symlinks, gitlinks) are
  unchanged.
- `v507_digest_relays` (#22): the hash-diff args carry `--allow` and the round's test files; the
  past-the-cap writer halts read "more than 50 changed files outside the round's test files"; the
  SF2 writer halt names both unavailable maps; scripted relays add `allowed` and `allowed_changed`.
- `build_task_run`: the verify_since diff pin has `--ignore-submodules=none` (#13); ARRAY_SITES
  maps `r.allowed @ expandKeys`. `v740_hook_dir_allow` F3 uses a plain `helpers.py` under the
  hook dir (a `conftest.py` edit is now refused at format-code). `v403_schema_types`: READS for `prog:hash_diff:allowed` and
  `allowed_changed`. Harness: `hashDiffOut` reads `--allow` and prints the two new keys.

### Tests changed on purpose (car 3)

- New: `v740_readme` (D1-D4), `v740_session_project` (S1-S3), `v740_brief_marker` (M1-M3),
  `v740_policy_init` (L1), `v740_submodule_gates` (X1), `v740_logpath_sweep` (X2).
- S2 deviates from the AC wording: with no args.project intake never checks the session project
  (`yaadgaarScope` runs only with args.project), so S2 pins the intake stop with args.project and
  no proof, and the write-back reason with neither.
- Harness: the role list comment says eleven (#28). No existing test changed.

### Tests changed on purpose (car 4)

- New: `v740_r4_gaps` (N1-N5 and N1 `--if-present` on the real program and in the workflow, and the non-weakening
  checks: the bc8998b `testCmdRuns`/`cmdRuns` and the 6.1.0 make_paths rule run beside the new
  code; every old refusal stays, and an old missing entry stays missing), `v740_npm_walkup` (J1).
- `v740_session_project` S1 (Y1): the repo root `/r` moved from the warning case to the no-warning
  case; a second worktree path (`/r/.claude/worktrees/step3`) and `/r/.claude` were added.
- `v610_update_coder` 6.1.0 review S2: `scripts/test.sh <paths>` with no `sh:` entry now refuses
  every file (fail closed); the old "false" case passes `{"sh:scripts/test.sh": []}`.
- `v403_schema_types`: READS for `sp array` and `b string-re` in `testCmdRuns` and
  `makePaths[st] array` in `cmdRuns`.
- Harness: an unscripted hook-surface read gives `[]` for a `sh:<path>` target, and at plan time
  (`infra:hook-surface:plan*`) for an `npm:<name>` target. Other labels keep `{}` (the R4
  refuse-all tests depend on it).

### Tests changed on purpose (car 5)

- New: `v740_if_present_npx` (Z2 bypass forms, exact forms, and the non-weakening check against
  the frozen aaed9b1 skip; Z1 on the real program and in the workflow), `v740_pr_test_block`
  (V1-V7, with the frozen shipped `ownClaims` beside the new one), `v740_error_routing` (E1 with
  its mutation, E2 on the real program and in the workflow), `v740_callers_followups` (C1, C2),
  `v740_scratch_copy_guard` (U1, U2, and a corpus where the JS check and `scratch_copy.py` agree),
  `v740_state_chunks_resume` (U3 with its mutation).
- `v710_block_text` AC3 ex3 and the AC3 property: errors null reads "errors not reported" (#64
  item 5).
- `v720_callers_summary_cap` AC10: one symbol over the cap names 16384 bytes (#68 item 2).
- `v720_callers_read_budget` AC11: the auto finding ends with the callers file (#68 item 3).
- `v730_review_scratch_guard` M1: `["sh", "probe.sh", "-c"]` moved from "runs" to "refused" (#70
  item 1, a shell's whole argv).
- Harness: at plan time an unscripted hook-surface read gives `[]` for `pkg:package.json` too.

### Tests changed on purpose (car 6)

- New: `v740_ordinal_claims` (with the frozen 1565a52 claim patterns), `v740_uv_env` (U1, U2 on
  real uv), `v740_pyproject_route` (P1-P5), `v740_role_text`, `v740_plan_sweep` (Z1-Z4),
  `v740_test_conflict` (Y1-Y3, Q4 both modes in one run and on a resume at `pr_open`, the real-git
  recipe).
- `v740_pr_test_block` V1: "test 2 of AC3" and "Step 2 tests the parser." are no claims now
  (#64 item 2).
- `v610_update_coder`: new Y4 (a u1 plan-target finding stops; no coder round, no re-plan) and an
  update-round coder test conflict (stops at `role`, no code judge r2).
- `v5010_prompt_snapshot`: the three build pins move (role shas, uv build vars, the new schema
  keys); calls unchanged; probe unchanged.
- `v403_schema_types` READS and `build_task_run` ARRAY_SITES: the plan-sweep reads in
  `planAndAudit` and `testConflictOf`.
- Harness: `BUILD_ROWS` mirrors the two uv rows; `commitStepStub` echoes `parent`; an unscripted
  `role:gate-change-nonweakening-sweep:plan*` measures one unit and returns `non_weakening`
  (existing fixtures whose caller map names `chart/guards.py` now trigger the plan sweep).
- `v740_test_conflict` Q4 fixtures carry the freeze and post-coder maps forward (the harness
  adds run-state refs to a stub's own git map on its first call only).
- `v740_error_routing` E2 (pr_state merge, branch delete raises): the spawned `PATH` is the stub
  dir only, no `/usr/bin:/bin`. A runner with a real `gh` in `/usr/bin` answered the delete call
  and `error` stayed null; the fake `gh` needs no other program.

## [7.3.0] - 2026-11-17

Fleet 7.3.0: the combined workflow-reliability batch (plan
`docs/plans/fleet-reliability-batch-7.3.0-2026-11-17.md`). One release for every open fleet
workflow-reliability task that the plan puts IN.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 7.3.0), then start a NEW session: the workflow
  looks for its own `fleet/7.3.0/scripts` dir.

### Changed

- Relay core (car 1, #67): a digest or args retry of an infra relay (`<label>:digest-retry`,
  `<label>:args-retry`) runs one model step up from its `INFRA_TIER` model (`RETRY_UP`: haiku ->
  sonnet, sonnet -> opus; opus and fable stay). The gate line names the retry model
  (`... (<label>:digest-retry) on <model>`). Advisory (Q5, plan default taken): a sonnet relay's
  retry now runs on opus, which costs more per retry; retries are rare. The PATH re-check's
  `:relay-retry` keeps `RELAY_RETRY_MODEL` (sonnet).
- Relay core (car 1, #59): the chunk writers of a rewrite round (`infra:plan-chunks:r<k>w<b>`,
  `k >= 1`, and the new state and park writers) run one model step up (sonnet -> opus). The
  rewrite gate line names the model. No refusal detection is added.
- Relay core (car 1, #47a): a run-state payload over one writer's bound (`CHUNKS_PER_WRITER` = 8
  chunks of 4000 base64 characters, ADR-1267) is written by parallel writers
  (`infra:state-chunks:<state label>:r<k>w<b>`); the `infra:state:<label>` step then runs
  `state_write.py` only, with no chunk text in its prompt, and its exit-3 `bad_chunks` list sends
  only those chunks to fresh writers (at most `MAX_CHUNK_RETRIES` rounds, then `failed`). Park
  findings over the bound go to parallel writers too (`infra:park-chunks:r0w<b>`), on the soft
  agent cap: a skipped or failed park writer logs a gate line and never halts. The park step has
  no rewrite rounds: a bad chunk leaves `findings_write` null, as a failed findings write did
  before (a re-run of the park step would move the draft a second time). A payload within the
  bound stays inline, as before. The writer and rewrite loop is one shared helper
  (`writeChunksParallel`, `chunkRounds`) that commit-plan uses too.
- Relay core (car 1, #47b): load-ref of an intact ref (every relay's metadata check passed) whose
  parts still do not join to `ref_sha256` after the re-reads stops `failed` with "load-ref: the
  relayed parts do not join to ref_sha256 <sha> after the re-reads; the plan ref <name> is intact;
  re-run build with the same plan_ref". "plan ref missing or changed" stays for a metadata, parse,
  shape or part-count problem.
- Relay core (car 1, #47c): the part-0 count re-read runs once in every path, also after a first
  part-0 re-read, with its own prompt text so it is never the same call as the first re-read; a
  part 0 with no part at all is read once more before it stops. The part reader
  (`partOk`, `countOf`, `readParts`) is one top-level helper (`partReader`).

- Plan intake, parked, workspace (car 2, #42): the parked prior is read in parts. `parked.py read`
  prints the meta only (`parked: {run, plan_path, payload_sha256, part_count}`), with digest id
  `parked:read` and the args, so a mis-copied meta relay gets the digest retry. The new
  `parked.py read-part <scratch> <run> <k>` prints part k of the payload (canonical JSON
  `{draft, findings}`, parts of 32000 code points, `{part: {index, count, sha256}, chunks}`); the
  part reads (`infra:load-parked:p<k>`, sonnet) use the shared `partReader`, a bad part is read
  once more, and the joined parts must hash to `payload_sha256`, else the prior is ignored (fail
  closed, the unreadable blocker as before). The on-disk park layout is 7.2.0's: a draft parked by
  7.2.0 loads. Covers #22 (L2029).
- Car 2 (#63): a brief `plan_path` with a segment that starts with `.`, or a `scratch` or `parked`
  segment, stops at intake (needs_human, "is not a tracked repo path") before the planner runs.
  The intake prompt asks for a plan path that git tracks (`ls-files --error-unmatch`) and that is
  not under `.claude/` or a `scratch/` dir.
- Car 2 (#43): plan mode reads the local branches `fleet/<task id>-*` with the new read-only
  program `fleet_branch.py` (`infra:fleet-branch`, haiku, digest id `fleet_branch`) before the
  layout. One slug: it is adopted (gate "branch slug <s> adopted from existing ..."). None, or the
  derived slug among them: the derived slug. Several without the derived one: needs_human with the
  branch list. A text input (`t...` id) reads none. 42 shipped programs (`PROGRAM_COUNT`).
- Car 2 (#39 part 1): in plan mode only, the workspace step fast-forwards a reused (or added
  existing) fleet branch with no own commits to `origin/<default_branch>`
  (`merge-base --is-ancestor`, a clean status, `merge --ff-only` with hooks off) and returns
  `fast_forwarded`; the run logs "fast-forwarded to origin/<default>". Build mode never does.
- Car 2 (#53, Max ruled "Decide + log"): under unattended an unreadable parked prior is a decided
  default blocker (`auto_decisions`: `default-blocker: decided (parked prior unreadable (fail
closed): <why>; plan-audit passed; the auto gates run)`); the auto gates then run, and
  a refusing intent judge still stops. Without unattended nothing changes.
- Car 2 (#52, Max ruled Q2 (b)): a frozen resume (`freeze_digest`) checks the digest over the
  freeze ref's tree, so a worktree the coder left dirty resumes at the coder when every frozen map
  (tests, frozen config) still matches; the coder gets `freeze_tree` = the freeze tree. A
  frozen-map change, HEAD off `plan_base`, no freeze ref or suspicious paths still refuse.
- Car 2 (car-1 follow-up, Max ruled "Exempt writers"): the chunk writers of a run-state that
  `saveState` writes after the PR is open (`pr` with a `pr_number`, also on a resume; a review-fix
  round's `committed` and `pushed` states included) sit outside the agent cap, as
  `infra:state:shipped` does: no reserve, counted as tail in `softDispatch` (`state.tailWriters`,
  `tailWriter`). The pre-PR writers keep the cap; the `infra:state:<label>` program steps keep
  their own rule.
- Car 3 (#50): the code-judge guard counts any non-null `failed` or `errors` other than 0 (of any
  type, `"2"` too) and any `exit_code` other than the integer 0 as a failing suite. `driftOf`
  checks the typed properties of a required object one level down (present keys only), so
  `suite_result.failed: "2"` is contract drift (`suite_result.failed type: got string`), retried
  once.
- Car 3 (#49): a pr-opener result `ok` with a null `pr_url` or `pr_number` stops the run
  (needs_human, stop gate `role`, "pr-opener returned ok with no PR ..."), on every pr-opener
  call (`:p<k>`, `:again`, `:counts`, `:body-v<k>`, `:notes`). A review step with no PR stops
  (stop gate `review`); "review skipped: no PR" and its `gates_not_run` entry are gone.
- Car 3 (#41): after an update-branch, a blocking re-review routes `pr_body_claim` findings as the
  main path does: the code findings go to the update round's coder, the body findings to the next
  pr-opener call (`body_findings`); a body-only re-review runs one pr-opener body update and a
  re-review, no code round and no R1-R5 check (also for an update record from an earlier run).
  The review text of the update merge still never reaches the body. The code-judge guard is on in
  update rounds too.
- Car 3 (#32): an `orch_scan` error gets one retry (`infra:orch-scan[:<tag>]:retry`); the second
  result counts. An error on any scan's retry too (ready, merge, after update-branch): a warning
  `{gate: "orch_scan", error}` (once per error text) in the new result key `warnings` (always
  present, `[]` when none). On the ready step's scan the script-written test block in the PR body
  also gets the line "Orchestrator/IaC scan error: <error>. Next step: ..."
  (`infra:pr-tests:scan-warning`; later test-block writes keep it). The error still blocks the
  merge and the CI rerun.
- Car 3 (#33, Max added it to 7.3.0): the fleet opens its PR ready for review, also on
  orchestrator and IaC repos. It opens a draft only when the plan names a `merge_after` condition
  (new optional planner output, sealed in `plan_facts.merge_after`; the pr-opener writes
  `Merge after: <condition>` in the body, and the run result reason names it) or the policy sets
  `pr_ready: false`. The pr-opener gets `draft` and `merge_after` and creates with `--draft` only
  when `draft` is true. The ready step keeps `pr_state.py ready` as the check that the PR is ready
  at the approved sha. Orchestrator, IaC and scan-error signs no longer keep a draft; the merge and
  CI-rerun rules do not change. A branch Max pushed himself (ADR-1175) still stops at the ready
  step, now with "IaC PR: needs Max; the fleet watches no CI and merges nothing". The pr-opener
  and scope-and-plan role files, the build-task skill and the README say so (role sha pins move).
  The decision record that supersedes the draft-first part of ADR-1215 is for the orchestrator to
  file.
- Car 3 (car-2 follow-up, Max: "a run is never halted for the cap after its PR is open"): the
  `infra:state:{pr_open,reviewed,written_back,committed,pushed}` program steps (inline, rewrite
  and retry labels) that `saveState` runs after the PR is open sit outside the agent cap too
  (`tailWriter`, counted once in `dispatch`). The flag now covers the inline writer as well.
  Pre-PR state writes keep the cap.

- Car 4, intent judge (#65, A24): a `plan_diff` item that only records bookkeeping (a plan
  round, a reworded line, a moved section, a re-plan note) is no deviation; the G1 check of every
  real change stays. Role sha pin moves.
- Car 4, gate differential (#60 steps 1-2, A25): a boundary example that makes a gate accept an
  input the shipped gate refuses must be an Open decision that cites the brief; plan-audit builds
  a shipped-vs-planned table (criteria examples plus 2-3 known-bad inputs) and refuses an uncited
  widening as `plan_defect`. Step 3 stays split out.
- Car 4, throwaway copies (#54, A23): new program `scratch_copy.py` (`make`, `run`, `remove`).
  The seven copy roles (test judge, code judge, test writer, plan-audit, nonweakening sweep,
  scope-and-plan, pr-review) get `scratch_copy_cmd` and no longer build copies with `mktemp -d`,
  `worktree add` and copy loops. It relays nothing, so it has no `PROGRAM_SLOTS` entry.
- Car 4, shell forms into programs (#9 IN part, A20-A22): new programs `exclude_add.py` (the
  workspace `info/exclude` append, relayed as `exclude`; a bad relay is a warning line) and
  `purge.py` (the bytecode purge, was a `find | xargs` line); new mode `parked.py retire` (the
  commit-plan retire, was `mkdir -p && mv -n`; relayed as `retire`; a bad relay is a warning
  line, a wrong program stops); format-plan runs `format_files.py` with select `{"mode": "plan"}`
  (was `cd && pre-commit run`), and stops on a fixer timeout, an unstable run or a hook that
  still fails on the settled plan. 45 shipped programs.
- Car 4, chunk writers (Max ruled Q4 (a)): plan-ref, park and findings chunk files are written
  with the Write tool, not `printf`. `settingsFor` adds `Write(/<scratch>/**)`; the workspace step
  rewrites a `settings.local.json` whose content differs. The push output redirect stays split out.
- Car 4, caller cap (#40, #58, Max ruling): `callers.py` counts only call-shaped hits (the name,
  optional spaces or tabs, then `(`) toward the 100-hit cap; the cap stays 100. Every `git grep -w`
  hit is still listed and must be mapped. A common name with many bare hits now meets the caller
  read budget instead of the cap.
- Car 4 leftovers: no "draft PR" text left in the plugin description, the README files, the
  pr-review role and the notes; `docs/build-task-run-notes.md` has a 7.3.0 section
  (`fleet_branch.py`, `scratch_copy.py`, `exclude_add.py`, `purge.py`, `parked.py retire`, the
  caller cap); the orch_scan warning is saved in the run-state as `scan_warn` and restored on
  resume (#32 leftover).

### Review fixes

Two adversarial reviews of cars 1 to 4, fixed before the PR.

- B1 (judges and the Edit tool): the code judge, the test judge and the gate sweep run as
  `fleet:judge`, which has no Edit or Write tool, and the test writer's Edit rule covers the
  worktree only. 7.3.0 car 4 told them to edit the scratch copy "with the Edit tool" (7.2.0's roles
  had no such line). The line is gone; `scratch_copy.py patch <worktree> <tmp> <file> <old b64>
<new b64>` replaces exactly one occurrence in a regular file inside the copy.
- M1 (`scratch_copy.py`): the program derives the scratch dir from the worktree
  (`<dirname(worktree)>/scratch`); every mode names the worktree and no mode takes a scratch dir:
  `make <worktree> [<rev>]`, `run <worktree> <tmp> ...`, `patch ...`, `remove <worktree> <tmp>`.
  `run`, `patch` and `remove` act only on a direct child `copy-*` of that dir that `git worktree
list` registers. `run` refuses a terraform-family program (terraform, tofu, tfp, terragrunt,
  digger, atlantis) anywhere in argv or as the resolved program, and a shell given a `-c` flag. An
  env `PATH` no longer crashes `run`: its entries (absolute only) go first, then the program's
  PATH, so a `test_cmd.env` venv path keeps working. The copy loop checks `<tmp>/` with a separator.
- M1 addendum (security review of the M1 fix): the argv denylist is bypassable (wrapper
  scripts, interpreters) and is defense in depth only. The primary guard is the agent PATH: in
  `run`, a PATH lookup of a terraform-family name resolves exactly as the agent PATH resolves
  it, that is to the nix shim the PATH-check gate verified, or to nothing. An env `PATH` dir that
  holds such a name is refused, and so is any PATH that would resolve one differently. The
  denylist also refuses `env -S`/`--split-string`, `git -c alias.*` (and `--config-env` alias
  keys), and inline program strings: `python* -c`, `node -e`/`-p`/`--eval`/`--print`,
  `perl -e`/`-E`, `ruby -e`, and a shell with `-c`. It is not a sandbox: a child can still run a
  binary by its absolute path; the agent's own hard rules and settings denies cover that.
- M1 follow-up: the env `PATH` check runs once, before exec, so a child could write a
  terraform-family file into an env PATH dir (a venv bin) and then call it by name. `run` now puts
  a per-call guard dir first on the child's PATH: one link per terraform-family name to what the
  agent PATH resolves it to (the shim), else to `false`. The env PATH dirs keep their order
  after it. The inline-code scan now reads only the options before the program's first operand
  (a script, or python `-m <module>`), so `python3 a.py -c x` and `node app.js -p 3000` run.
- M2 (scratch Write rule): `settingsFor` allows `Write(/<scratch>/chunks/*/*.b64)` only (no nonce,
  so the settings sha holds across a resume), not `Write(/<scratch>/**)`. The plan-ref, park and
  run-state chunk dirs moved to `<scratch>/chunks/`. No Write rule covers `ci-*.json`, `parked/`,
  `hashes/` or `callers/`. A worktree with the car-4 settings gets the new file from the workspace
  step (it rewrites a differing file); chunk dirs are per run, so a resume reads none.
- #43 (cross-task branch adoption, major): `fleet_branch.py <repo> <task id> <source>` prints
  `owned` beside `slugs`, digest-covered: a slug is owned when the sealed `refs/fleet/<task id>/plan`
  names its branch and lists `<source>` (`kind:ref`) in its brief. Plan mode adopts an owned slug
  only. A parked `findings.json` is no proof (security review: another task's coder can write one
  in its own scratch dir), so a run stopped before its plan was sealed keeps the derived slug (a
  new branch); slug drift only matters once a plan is sealed. The prefix match alone also found another task's branch (`acme/api#2`, task id
  `acme-api-2`, adopted `fleet/acme-api-2-7-fix-x` of `acme/api-2#7`); unowned slugs are listed in
  a gate line and never adopted, and several of them no longer stop the run. The seal is a hash
  of the message, so it proves integrity, not who wrote the ref (no independent `ref_sha256`
  exists in plan mode). A task id that a 24-character cut would shorten keeps 15 characters plus `-` and
  8 hex of the sha256 of the full ref (`yadgarhq/yadgar-backend#45` and `#46` shared one id); a
  short id is unchanged, so its branches and refs still resolve. A task in flight with such a
  long ref gets the new id: its old branch and refs are not found (re-run plan, or delete them).
  The text-input skip reads the source kind, not a task id starting with `t` (a ref such as
  `team/tools#12` was skipped).
- M3 (#65 bookkeeping backstop): the intent judge keeps only an `est_diff_lines` change and a
  verified process item as bookkeeping; a `changed_symbols` addition and a test-example change
  that flips an accept or refuse outcome are deviations (the wider carve-out is deleted). The
  judge returns `bookkept: [<plan_diff entry>]`, and `intentProblems` refuses the plan when a
  `plan_diff` entry (except `"new plan"`) is, copied exactly, neither a deviation `item` nor in
  `bookkept`. A missing `bookkept` counts as `[]`, so it fails closed without being contract drift
  (`bookkept` is in the schema, not in `REQUIRED_ON_OK`).
- m1 (#33): IaC PRs stay ready like every PR (Max's ruling; `prDraft` unchanged). A PR that is a
  draft for another reason (`merge_after`, policy `pr_ready: false`) and carries an orchestrator or
  IaC sign keeps the read-only CI watch again, as 7.2.0 did for its kept drafts (ADR-1199);
  `judge()` still bars merge and rerun. A draft with no sign is "CI not run on draft" as before.
- m2: the run's `warnings` are saved in the run-state and restored on resume. A rescan that comes
  back clean clears `scan_warn` and rewrites the PR test block without the warning
  (`infra:pr-tests:scan-clear`).
- m3: `parked.py retire` moves only `<x>/scratch/parked/<run>` (a run name, not `used`) into
  `<x>/scratch/parked/used`; any other pair is refused.
- Parked part reads are soft on the agent cap: `partReader` skips its hard `reserve` for
  `loadParked` (`softCap`), so a part over the cap is not run (`softDispatch` returns null) and the
  parked draft is ignored instead of the run stopping.
- #63: the intake `TRACKED` text now says what `briefProblem` checks: no path part that starts
  with a dot, or is `scratch` or `parked`.
- #39 (stop text when HEAD is past plan_base with no build commit): not changed. `verify_since`
  lists every commit in plan_base..HEAD, and a commit that is not a fleet commit stops earlier
  ("branch moved by a non-fleet commit"), so the unresumable stop is reached only with build commits.
- Nits: the #53 decision text reads "plan-audit passed; the auto gates run" (the intent judge gets
  no `parked_unreadable` input, so it did not rule on it); the run-state chunk rewrite rounds stop
  with stop gate `resume`; the `ws` shadow in `orchScan` is renamed `warns`; a policy draft
  finishes "draft PR (policy pr_ready false)", not "draft PR ready for review". Not changed: a
  part 0 with no part count keeps "plan ref missing or changed; re-run plan" because
  `build_task_run` ("a load step that copies the right sha256 but changed content stops") pins it,
  and such a relay does not show the ref is intact.

### Tests changed on purpose (review fixes)

- New: `v730_review_scratch_copy`, `v730_review_judge_tools`, `v730_review_chunk_dirs`.
- `v730_scratch_copy`: the new `scratch_copy.py` signatures; the env probe runs `printenv`, not
  `sh -c`. `v730_shell_programs`, `v4_s3`: the narrowed Write rule. `v502_relay_keys`, `v4_s4`,
  `build_task_run` (plan-ref chunk dir): the chunk dirs under `scratch/chunks/`.
- New: `v730_review_bookkept`. `v403_schema_types` READS and `build_task_run` ARRAY_SITES: `r.bookkept`
  in `intentProblems`.
- New: `v730_review_minors`; `v730_review_scratch_guard` adds the mid-run guard dir and the
  operand-scan cases. `v730_parked_unattended` A26: the #53 decision text. `v600_s3`
  2045: the policy-draft finish reason. `v700_inputs_unchanged`: the intake TRACKED text.
  `v730_frozen_dirty` A27: the refusal pins "freeze_digest does not match".
- `v730_shell_programs` #9 retire: the fixture is `<x>/scratch/parked/<run>`. `v730_intake_parked_path`
  #63: the new TRACKED text. `v508_gh_identity`: the run-state keys add `warnings`. `v403_schema_types`
  READS and `build_task_run` ARRAY_SITES: `state.warnings`, `resume.warnings`, the second
  `state.scanWarn` read.
- `v730_role_text` #65 A24: the bookkeeping sentence pinned is the narrowed one.
- `v5010_prompt_snapshot` pins: the role, schema and prompt changes above.
- New: `v730_review_scratch_guard` (the shim guard and the denylist additions). The test names the fake tool literally; every such file is a temp-dir shell stub.
- New: `v730_review_branch_owner`. `v730_branch_slug`: the fixtures own their slugs, the program
  takes the source; the harness default relay adds `owned: []`.

### Tests changed on purpose (car 4)

- `v4_s1`: 45 programs (count and the hasher reason); `scratch_copy_cmd` role inputs are not
  program steps; the commit-plan `retire` slot runs only with a parked prior (covered in
  `v730_shell_programs`).
- `v402_file_sha`: `scratch_copy` is run by roles, not by a slotted step; `infra:purge-bytecode`
  sampled. `v502_relay_keys`: `scratch_copy` has no key table; the park chunk step is a Write-tool
  step.
- `v403_schema_types` READS and `build_task_run` ARRAY_SITES: the plan-mode `format_files` relay,
  `rt.moved`, `scan_warn`.
- `build_task_run`: the purge test runs `purge.py` (same fixture and result); format-plan inputs
  add `scratch_dir` and run `format_files.py` plan mode; the caller grep fixture uses call-shaped
  hits for the capped symbol; the capped reasons read "call-shaped occurrences". So do
  `v610_update_coder` T9 and `v630_flow` A1.
- `v610_update_coder` review 4: the code judge's read-tree runs in `<tmp>` (scratch_copy).
- `v4_s3`: the fleet's own settings file adds the scratch Write rule. `v4_s4` AC-1: the retire is
  `parked.py retire`. `v504_pycache`: format-plan's no-bytecode env is in `format_files.py`.
- `v508_gh_identity`: the run-state keys add `scan_warn`.
- `v5010_prompt_snapshot` pins: all of the above prompts, schemas and role files (probe unchanged).

### Tests changed on purpose (car 3)

- `build_task_run` "2.1.0 review skipped when no PR exists" and `v710_block_flow` "AC4 ex7": no PR
  is now a stop (#49).
- `build_task_run` "2.1.0 agent cap 100": the work-call filter also leaves out the post-PR
  `infra:state:*` steps and the soft `:ci` tail; with those off the cap the CI write-back now runs
  where the cap skipped it before.
- `build_task_run` (two ADR-1175 cases): the reason reads "IaC PR: needs Max; ...".
- `v600_s3` (orchestrator, IaC and scan-error cases), `v711_orch_scan_error` AC6: `infra:pr-ready`
  runs (#33); the scan-error stubs also script `infra:orch-scan:retry` (#32). So do `v600_s4`
  "review M7" and `v630_unattended` "6.3.0 B".
- `v633_judge_fence` "tagged-only fix_code ... stays fix_code (L2174)": now becomes approve (#41).
- `v403_schema_types` READS: the guard reads, `driftOf`, `merge_after`.
- `v5010_prompt_snapshot` pins: the pr-opener inputs `draft` and `merge_after`, the planner
  schema, the role files.

### Tests changed on purpose (car 2)

- One more plan-mode call (`infra:fleet-branch`): `build_task_run` (plan-mode label list),
  `v4_s3` and `v5_roles` (plan call count 21 -> 22), the `v5010_prompt_snapshot` pins (also the
  intake, workspace and parked prompt changes).
- 42 programs: `v4_s1` (the count and the "table of 42" text).
- `v4_s5`: the frozen-resume case "coder edits in the worktree (tree != freeze tree)" now resumes
  (#52); it moved to `v730_frozen_dirty`.
- `v4_s4`: the parked "chunk" case (a meta chunk over 1000 characters) became a "count" case (a
  part count of 65); the real-python parked test reads the meta and `read-part`.
- `v700_inputs_unchanged`: the intake plan rule text (#63).
- `v730_state_chunks`: the soft-cap pin reads `if (!soft && !tailWriter(prefix))`.
- Tables: `v402_file_sha` SAMPLES, `v403_schema_types` READS, `v507_digest_relays` RO list,
  `v4_s3` tier table. The harness turns a 7.2.0-shaped `infra:load-parked` stub into the meta relay
  and serves the part reads.

### Tests changed on purpose (car 1)

- `v507_digest_relays`: two pinned retry gate lines end with " on opus".
- `v634_plan_ref_relay` ("a part that is bad twice") and `build_task_run` ("2.1.5 load-ref: a
  truncated chunk ..."): an intact ref with bad parts now stops `failed` with the relay text.
- `build_task_run` ("a load step that copies the right sha256 but changed content stops"): one
  part-0 re-read runs before the stop.
- `build_task_run` ARRAY_SITES and `v403_schema_types` READS: the reads moved to `chunkRounds`,
  `partReader` and `relayModel`.
- Version pins: the plan's list, plus the regex forms (`7\.2\.0`) in `build_task_run`,
  `v403_schema_types`, `v4_s1`, `v4_s3` and `v622_fixes`, which the plan's grep did not match.

## [7.2.0] - 2026-11-16

Fleet 7.2.0: the caller check no longer copies a large occurrence list through a model relay
(yaadgaar #44, L2178). In run wf_c04c41b0-5ee a haiku relay of a 25,915-byte callers output
missed the program digest, and its digest retry missed it the same way, so the run failed.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 7.2.0), then start a NEW session: the workflow
  looks for its own `fleet/7.2.0/scripts` dir.

### Changed

- `callers.py` inline mode prints its output only up to 8192 bytes (`INLINE_CAP`). Over it, the
  program prints nothing and exits with `FLEET_CALLERS_ON_DISK: ...`; the workflow then takes the
  on-disk handoff for that batch. The 65536-byte `FLEET_CALLERS_RELAY_CAP` inline branch stays,
  and is now reached only by a stubbed or old relay.
- The update-merge grep (R5, `infra:callers:u1`) compares path sets on the disk path: a line
  shift with the same files needs no read; a changed path set reads part `paths` only.

### Added

- `callers.py file <worktree> <plan_path> <symbols json> <cap> <scratch_dir>`: writes the full
  inline JSON to `<scratch_dir>/callers/callers-<sha256>.json` (temp file, then rename) and prints
  a summary per symbol (`count`, `sha256`, `auto_count`, `path_count`, `paths_sha256`). A summary
  over 4096 bytes (`SUMMARY_CAP`) exits with the relay-cap marker, and the workflow splits the
  batch in halves that go straight to the disk path.
- `callers.py read <file> <part> <symbols json> <page>`: 50-entry pages over all listed symbols
  for part `all`, `auto` or `paths`. It refuses a file whose bytes do not hash to its name, a bad
  part, symbol list or page.
- The workflow's disk path: a symbol whose mapped set hashes to the summary needs no read; a
  symbol whose only gap is its doc or lock hits reads part `auto`; any other reads part `all` and
  gets the usual findings. Every relay is digest- and args-checked (also after the args retry);
  the auto part is checked by count; completeness comes from the union hash and the per-entry
  re-check (7.4.0 #68 wording fix); the part-`all` auto hits are derived by the script's own doc
  and lock list and checked against `auto_count`.
- Read budget: at most 4 read pages per caller check (`CALLER_READ_BUDGET`). A list over it is
  one plan finding per symbol, or an R5 refusal at the update merge.

## [7.1.1] - 2026-11-16

Fleet 7.1.1: a relay that the agent marks failed no longer loses the digest retry or the program's
own error branch (yaadgaar #35, L2142).

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 7.1.1), then start a NEW session: the workflow
  looks for its own `fleet/7.1.1/scripts` dir.

### Fixed

- A relay marked failed whose only defect is a mis-copied 64-hex digest gets the one digest retry
  that an ok relay gets (`<label>:digest-retry`, on the agent cap). A second wrong digest still
  halts "returned failed". A failed relay with no digest gets no retry (a real non-zero exit prints
  none), and the args retry stays for ok relays only.
- `pr_state`, `ci_watch`, `orch_scan`, `policy` and `precommit_ids` join `ruleset_surface` and
  `hook_surface`: a relay marked failed with a non-empty `error`, a valid digest and the sent args
  reaches the caller's own error branch, which stops or reports exactly as for an ok relay with that
  error. A failed relay on other args, or with a null or empty error, still halts "returned failed".
  `pr_state` routes the same way with no digest retry (a write step: a retried merge or rerun could
  act twice). `db_down` needs no change: its teardown already reports the error for every status.

## [7.1.0] - 2026-11-16

Fleet 7.1.0: the test counts of a fleet PR body come only from a measured suite run, never from the
pr-opener's own text (yaadgaar #37, L2145). A fleet PR body claimed "147 passed" where the suite
gave 133.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 7.1.0), then start a NEW session: the workflow
  looks for its own `fleet/7.1.0/scripts` dir.

### Added

- New program `pr_test_block.py` (labels `infra:pr-tests*`, sonnet, digest id `pr_test_block` with
  the digest and args retry). After every accepted pr-opener call, on every policy, it writes one
  block between `<!-- ccpm-fleet-tests -->` and `<!-- /ccpm-fleet-tests -->`: passed, failed,
  errors and total from the code judge's `suite_result`, and the plan's full-suite `test_cmd`
  (never the judge's own command text, which can carry a DSN). Without valid counts the block says
  "not reported". The first block is replaced and any other block is removed; an unpaired or forged
  marker stops with no edit.
- The same program lists the test-count phrases of the body outside every test block, the stats
  block included (only its `<n> test rounds)` cell is dropped), up to 16384 bytes
  (`claims_truncated` past that: the run stops, fail closed). A phrase that the workflow supplied to
  the opener (tldr, criterion text, `[manual]` examples, review notes, intent reason and deviations,
  unattended section, gates_not_run) is ignored. Any other phrase gets one checked pr-opener
  rewrite (`role:fleet-pr-opener<sfx>:counts`, then `infra:pr-tests<sfx>:counts`); a phrase that
  stays stops the run `needs_human` (stop gate `role`) and quotes it.
- A run that resumes at the review, write-back or stats step with a PR runs the check once
  (`infra:pr-tests:resume`) before that step, with no rewrite.
- `JUDGE_SUITE` types `passed` as integer or null.
- `fleet-pr-opener` role: no test counts anywhere in the body; "Test evidence" names the test
  command and says the workflow adds the counts.

## [7.0.1] - 2026-11-16

### Fixed

- The build callers gate no longer counts the generated fleet dist `plugins/fleet/workflows/build-task-run.js`
  as definitions (yaadgaar #55, L2190). `changed_defs.py` compares the dist blob at the approved tree
  with the build of `plugins/fleet/src/build-task-run.js` at the same tree (a byte port of
  `buildWorkflow`). The dist is skipped only when it is that fresh build at both the base and the
  approved tree; then every changed dist line comes from a changed src line, which is scanned. A stale
  base dist (a hand edit in the dist only) is scanned, so its dropped definitions still reach the gate
  (review S1). On a skip the dist is printed in the new `generated` list and the workflow logs
  `skipped <path> (generated from src)`. Any difference scans the dist as before.
  The src stays scanned. The workflow refuses a relay with no `generated` array, a non-string entry,
  or an entry other than the fleet dist.

## [7.0.0] - 2026-11-15

Fleet 7.0.0: every project's tasks live in yaadgaar; the yadgar ledger path is retired (yaadgaar
#699, ADR-1269). The open yadgar ledger rows outside `yadgarhq/*` were migrated to yaadgaar with
the title prefix `L<id>: ` and `legacy_ref` `urn:yadgar:ledger:<project>:<id>`. Jira, GitHub,
Codeberg, plan and text inputs are unchanged. MAJOR: an `L<N>` id no longer builds, and no write
reaches the yadgar ledger.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 7.0.0), then start a NEW session: the workflow
  looks for its own `fleet/7.0.0/scripts` dir.
- Build a task by its yaadgaar number (`#622`, `622`, `yaadgaar #622`). For a migrated task, find
  the yaadgaar task whose title starts `L<N>: `.
- A plan ref sealed before 7.0.0 with a `ledger` source still builds. Its write-back entry is
  `unavailable` and carries the `section_text` to paste into the migrated yaadgaar task.

### Changed

- Intake: `ledger` is `yaadgaar` for every `args.project`, and for none. The prompt keeps one
  ledger branch, `mcp__yaadgaar__read_task(number=...)`. An `L<N>` input stops `needs_human` and
  names the migrated task's title prefix `L<N>: `. The prompt names no yadgar tool, `wiki_read` or
  `body_slug`.
- A yaadgaar source on a project outside `yadgarhq/` plans, builds and is written back through
  `infra:yaadgaar-read` / `infra:yaadgaar-writeback`, with the same id, number, project and
  session-project checks. The write-back needs an `<owner>/<repo>` `args.project`.
- `ledgerAdapter`: `yaadgaar` for a yaadgaar source on any project, `tracker`, else `none`; never
  `yadgar`. `LEDGER_TOOLS` and the preflight census hold `mcp__yaadgaar__read_task` only; the
  no-ledger stop names only that tool.
- A legacy `ledger` source (old sealed plan ref) is inert: no ledger step; one entry
  `unavailable` with `section_text`; `ledger_reason` says the
  yadgar ledger is retired. Under confirm auto it is not re-read for rulings (the yadgar ledger is
  frozen): the sealed brief is used and the intent judge gets `ledger_task: null`.
- The no-project task-id blocker (confirm default) and the confirm-auto stop key on a missing
  `args.project`. In build mode, `ledgerProblem` still refuses a legacy `ledger` source when
  `args.project` is a `yadgarhq/` project.
- The yaadgaar read and write-back prompts say "call no other task, memory or wiki tool" instead
  of naming the yadgar ledger tools.
- Skills: `build-task` and `plan-task` describe one ledger, yaadgaar, for every project.
  `plan-task` writes the brief with `edit_task` (patch append, `expect_version`), files a new task
  with `create_task`, and checks duplicates with `find_tasks` only.

### Review round 1 (PR #72)

- F1: the retired ledger is refused in script code, not prompt text. Plan mode stops
  `needs_human` on an `L<N>` input (`/^L\s*\d+$/i`) before any agent runs, naming the title
  prefix `L<N>: `. After intake, and after the confirm-auto re-read, a brief that names a `ledger`
  source stops on every project (`legacySourceProblem`); nothing is sealed. Build mode still
  accepts a legacy source from a ref sealed before 7.0.0. `fleet:judge` cannot call
  `mcp__yadgar__task_get` or `mcp__yadgar__task_list`.
- F3: the build-start stop "needs args.project (the yadgar ledger scope)" is gone: a legacy source
  is inert, so an old ref with no project resumes to its `unavailable` write-back entry.
- F4: the unreachable `failed` branch of the legacy write-back is removed (a `yadgarhq/`
  `args.project` stops at build start, and the write-back `project` is `args.project`). The unread
  `title`, `body_slug`, `page_project` and `page_tags` leave the infra results schema, and
  `body_slug` leaves the intake source schema.
- F5: `args.project` is a guard, not a selector. With no `args.project` the yaadgaar write-back
  uses the digest-checked session project. Project keys compare case-insensitively
  (`session_project.py` lowercases). `build-task` step 4 says to build a task from a session
  started in its own project.
- Tests: the harness default task is yaadgaar `#42` (task id `y42`), with default stubs for the
  yaadgaar read and write-back (and `:ci`) and the confirm-auto re-read. Legacy tests build from a
  re-sealed pre-7.0.0 ref (`sealLegacyLedger`).

### Removed

- The yadgar ledger write-back: `infra:ledger-read:pre|post`, `infra:ledger-writeback` and
  `infra:ledger-body`, with `ledgerReadPrompt`, `ledgerWritebackPrompt`, `ledgerBodyPrompt`,
  `writeBodies`, `ledgerRead`, `ledgerFor`, `ledgerToolNeeded`, `WRITER_AGENT`, `TASK_DATA` and
  `TITLE_MAX`.
- The 6.2.0 body-page intake check (`bodyPageProblem`, `BODY_PAGE_REASON`).
- The `fleet:ledger-writer` agent (`agents/ledger-writer.md`).

## [6.3.4] - 2026-11-15

Fleet 6.3.4: a large plan ref commits and loads without one agent copying all of it (ledger 2176).
Runs wf_5461ef31-9cc and wf_b8ee1e8f-73d lost an audited plan when one commit-plan agent mis-copied
chunks of a 90 KB ref and stopped writing at chunk 19 of 31; runs wf_4b5e908e-939 and
wf_1924a450-af2 failed or re-read load-ref on an intact 87 KB ref. The workflow script has no
filesystem, so the ref still travels through agents: each agent now copies a bounded piece, and only
a piece that fails its sha256 goes to a fresh agent. The seal does not change.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.3.4), then start a NEW session: the workflow
  looks for its own `fleet/6.3.4/scripts` dir.
- A 6.3.3 plan ref stays valid: its tag message and `ref_sha256` are read the same way.

### Changed

- Plan mode, commit: writer steps `infra:plan-chunks[<sfx>]:r<round>w<k>` (sonnet, run in
  parallel) each write at most `CHUNKS_PER_WRITER = 8` base64 chunks (4000 characters each) to the
  chunk dir. `infra:commit-plan` carries no chunk text: it runs `plan_ref_write.py` (unchanged: the
  per-chunk sha256 list and the whole-message sha256) and, on its exit 3, relays `bad_chunks`.
  Only those chunks go to fresh writers, then `infra:commit-plan:rewrite-<n>` runs; after
  `MAX_CHUNK_RETRIES = 2` rewrite rounds the run stops `failed` at the commit gate with nothing
  sealed. A `bad_chunks` entry that is not a chunk number stops the run.
- The sealed `history.agents` counts the first-round writers (the count is solved with the
  message length that holds it); rewrite rounds are not counted, as digest retries are not.
- Build mode, load-ref: `plan_ref.py` mode `part:<ref>:<k>` (replaces `chunks:<ref>`) prints part k (32000
  code points) of the message as chunks of at most 1000, with `part: {index, count, sha256}`.
  `infra:load-ref` reads part 0; parts 1.. run in parallel as `infra:load-ref:p<k>` (at most
  `MAX_REF_PARTS = 64`). A part whose chunks do not match its sha256, or that failed, is read once
  more (`:retry`); the ref metadata of every relay is checked, so a changed ref stops at once. The
  part sha256 only picks what to read again: the joined parts must match `ref_sha256`, as before.
  The confirm-auto path (metadata only) does not change.
- Only a commit relay with status `failed` (the program's exit 3) steers a rewrite; any other status
  that carries `bad_chunks` stops the run `failed` at the commit gate, with no rewrite.
- A part count is checked against the part lengths: every part but the last holds exactly 32000
  code points, the last 1 to 32000. A count too high is a relay error and part 0 is read again. A
  count too low passes that rule, so when the joined parts miss `ref_sha256`, part 0 is read once
  more (if it was not already) and, with another count, the parts are read again
  (`infra:load-ref:p<k>:c<count>`) before the run calls the ref changed.

### Not changed

- `state_write` and `parked write` still copy all their chunks in one agent (`chunkSteps`).

## [6.3.3] - 2026-11-14

Fleet 6.3.3: a PR review finding of category `pr_body_claim` goes to a pr-opener body update, not
to the coder (ledger 2144). Run wf_4ed1ca74-595 sent a false "147 passed" claim in the PR body to
the coder as `fix_code`; the coder cannot change the body, so the run stopped at the code-round
cap. Narrowed by Max: the update-branch re-review path keeps its routing (ledger 2174).

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.3.3), then start a NEW session: the workflow
  looks for its own `fleet/6.3.3/scripts` dir.
- A 6.3.2 plan ref and run-state stay valid: the seal covers the ref's content only. The body-fix
  state is not in the run-state: a resumed run loses it (allowed by Max).

### Changed

- Review step, normal path: a review whose blocking findings are all `pr_body_claim` gets one
  pr-opener body update (`role:fleet-pr-opener:body-v<k>`, new input `body_findings`), then the
  review runs again. No coder, code judge, commit or push runs, the code-round count does not
  change, and that re-review uses no `MAX_REVIEWS` slot.
- A mixed review sends only the other findings to the coder; the next PR-step pr-opener call
  carries the `pr_body_claim` findings as `body_findings`.
- The fixed findings go with every later pr-opener call of the run (`:notes`, `p<k>`).
- One body update per run (`MAX_BODY_FIXES = 1`): a later blocking `pr_body_claim` stops the run
  `needs_human` at the review gate with the finding text. Brief B4 said "per review round"; this
  is a declared deviation.
- `judged()`: a code-judge `fix_code` drops findings in the exact review shape
  `review <id> [pr_body_claim] ...` with no criterion; with no other finding left and a measured
  passing suite (`exit_code` exactly 0, `failed` and `errors` absent, null or 0) the verdict
  becomes `approve`. Every later gate still runs.
- The code judge's `suite_result` schema is `JUDGE_SUITE`: `exit_code`, `failed` and `errors` are
  integer or null. The coder's `suite_result` stays untyped.
- `roles/fleet-pr-opener.md`: the `body_findings` input and the Sources rule.
- Not changed: the update-branch re-review still sends every blocking finding, `pr_body_claim`
  included, to the coder, and the `judged()` guard is off in the code rounds after update-branch
  (`state.update` set): a code-judge `fix_code` there stays `fix_code` (ledger 2174).

### Tests

- `tests/v633_body_only`, `v633_body_mixed`, `v633_judge_body`, `v633_body_cap`,
  `v633_body_rounds`, `v633_opener_role`, `v633_judge_fence`, `v633_judge_suite` and
  `v633_body_slot` (36 examples), plus a security-review example: a code finding whose summary
  quotes `[pr_body_claim]` stays `fix_code` (the tag counts only right after `review <id> `).
  Review follow-ups: a `failed` above 0 with `exit_code` 0 stays `fix_code`; in an update-branch
  code round a tagged-only `fix_code` stays `fix_code`.
- `tests/v403_schema_types.test.mjs`: READS entries for the five typed reads of the guard.
- `tests/v5010_prompt_snapshot.test.mjs`: the build-scenario pins.

## [6.3.2] - 2026-11-13

Fleet 6.3.2: gh runs without the program's own memory cap (ledger 2130), plus 6.3.1 review
follow-ups.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.3.2), then start a NEW session: the workflow
  looks for its own `fleet/6.3.2/scripts` dir.
- A 6.3.1 plan ref and run-state stay valid: the sealed preflight record differs, and resume only
  logs that. (Reworded in 7.4.0, #36 B7.)

### Fixed

- Every fleet program caps its address space at 1 GiB (ADR-1174). gh (a Go binary) inherited the
  cap and crashed at startup in about 10-16% of calls (exit 2, `runtime: out of memory: cannot
allocate 4194304-byte block` or `runtime/cgo: pthread_create failed`), with no HTTP status. The
  ruleset surface then read `HTTP None` and the plan stopped at the hooks gate (runs
  wf_68c4970e-061, wf_57d9869b-814). Each gh child of `ruleset_surface`, `pr_convention`,
  `gh_identity`, `ci_watch`, `orch_scan`, `pr_state` and `pr_body_block` now runs with
  `preexec_fn=lift` (db_sweep's shape): the AS and CPU soft limits rise to the hard limits for
  that child only. The programs keep their caps; git and ssh children keep them too.
- `ruleset_surface` and `pr_convention` `api()`: a call that ran and gave no HTTP status is tried
  once more after 3 s. A second miss names gh's stderr (first 200 characters, tokens redacted)
  after `HTTP None` in the error or unreadable text. A timeout is not retried.
- `gh_identity`: a Go runtime crash (`runtime: out of memory`, `runtime/cgo`,
  `pthread_create failed`, `fatal error: runtime`) is transient: one more try after 3 s.
- `infra()`: a `ruleset_surface` or `hook_surface` relay that the agent returned as `failed` only
  because the program's `error` was set (program and file sha256, digest and arguments all hold)
  reaches the caller's own error branch: the needs_human stop at the `hooks` gate, not the
  generic "returned failed" halt. The two prompts now say that a non-null error with exit 0 is
  still status ok. `pr_convention` prints no `error` key: no change there.

### Changed

- `build-workflow.mjs`: esbuild runs as `npx --yes --prefer-offline esbuild@0.28.2` with
  `npm_config_ignore_scripts=true` (checked with a cold npx cache: the platform binary comes as
  an optional dependency, no install script needed).
- Comments: `tests/v631_dist.test.mjs` (the build is a line stripper; esbuild is an equivalence
  check) and `skills/plan-task/brief_check.py` (the rules are copied from
  `src/build-task-run.js`).

### Added

- `tests/v632_gh_rlimit.test.mjs`: each of the seven programs runs a stub gh that crashes the Go
  way when its RLIMIT_AS soft limit is below the hard limit; a source check that every gh spawn
  lifts and no git or ssh spawn does; retry and stderr in `api()`; gh_identity's retry on a Go
  crash; the failed-relay routing to the hooks gate (and no routing for a bad digest or a null
  error).

## [6.3.1] - 2026-11-13

Fleet 6.3.1: size headroom (ledger 2129, option E ruled by Max). The workflow ships as a build
output of a commented source; no change in behaviour.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.3.1), then start a NEW session: the workflow
  looks for its own `fleet/6.3.1/scripts` dir.
- A 6.3.0 plan ref and run-state stay valid: nothing sealed changed.

### Changed

- The commented source moves to `src/build-task-run.js` (outside `workflows/`, so the plugin loader
  does not register it). `scripts/build-workflow.mjs` writes the shipped
  `workflows/build-task-run.js`: the `export const meta` block byte for byte, then each other line
  with its indentation cut, minus empty lines and lines that are only a `//` comment (the
  `*_BEGIN` / `*_END` table markers stay). Nothing inside a line changes. 478123 -> 422259 bytes:
  57741 bytes under the 480000-byte budget (ADR-1189), 102029 under Claude Code's 524288 cap.
- Proof of no code change: the build fails unless esbuild `--minify-whitespace` (pinned 0.28.2,
  run as `npx --yes esbuild@0.28.2`) gives the same bytes for the source and the workflow. An acorn
  parse of the 6.3.0 file and the 6.3.1 workflow (positions dropped, `raw` text kept) is identical
  apart from `FLEET_VERSION`. esbuild's own output is not shipped: it renames identifiers that
  shadow an outer name (`args` -> `args2`, `input` -> `input2`, `main` -> `main2`) and rewrites
  `undefined` to `void 0`.
- `gen.mjs` writes its tables into the source; `build-workflow.mjs` runs it, then builds.
- The test harness runs every scenario on the shipped workflow; text-matching and fault-injection
  tests read the source (`SOURCE`), and the size guards check the shipped file.
- The cap on all role files together is 200000 characters (was 150000; 149976 in 6.3.0). The
  per-role cap (35000) and `gen.mjs`'s Read limits stay.

### Added

- `tests/v631_dist.test.mjs`: the shipped workflow is the build of the source (stale -> fail); the
  esbuild check passes and catches a change inside a line (it fails, never skips, when esbuild
  cannot run); only the table markers stay as comments; `gen.mjs` reads the same tables from both
  files; no control or invisible format character; at most 480000 bytes.

## [6.3.0] - 2026-11-13

Fleet 6.3.0: fewer stops for unattended runs, ruled by Max (ledger 2108; ADR-1238, ADR-1239,
ADR-1233; wiki fleet-auto-flow-review-2026-11-13). Every safety stop stays.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.3.0), then start a NEW session: the workflow
  looks for its own `fleet/6.3.0/scripts` dir.
- A 6.2.2 plan ref and run-state stay valid. Unattended mode is off until a policy key or the
  `--unattended` argument turns it on.

### Added

- ADR-1239: an opt-in `unattended` mode, off by default. On by `unattended: true` as a
  `policy.json` profile or `repos` key (`policy.py` validates it as a bool; unset, the caps carry
  no key) or by `/build-task --unattended` (`args.unattended: true`). The result records the
  source (`unattended_source`: `policy`, `arg` or `both`). Plan mode now reads the policy too
  (`infra:policy:plan`, read only; it never starts the build's wall time). In unattended mode the
  fleet decides, without asking: the Build confirmation (as confirm `auto`: the auto gates, then
  the build in the same run), the default-mode blockers `change_kind`, `new_behaviour` and a task
  id with no project that exactly one ledger answered (the result keeps `ledger_source`), a
  relaxed re-plan (passed to the intent judge as `relaxed`; the judge rules), the fleet-brief
  marker (`args.brief_marker: true`, treated as a ruling), and a code-judge or test-judge
  `plan_wrong` re-plan before any PR (the auto gates on the new plan, then the build, in the same
  run). A `confirm: "ask"` the user named without a marker still asks. It never bypasses: hook
  surface, IaC paths (they still ask) or terraform, work-owner merge, orchestrator PR, intent-judge
  refusal, scope fence, command allowlist, hash, freeze, fingerprint, ownership, commit, plan-ref,
  run-state, contract drift, DSN or relaunch stops (one test per stop).
- The plan ref seals the policy plan mode read (`policy: {profile, policy_sha256, caps}`). A build
  is never looser than that seal nor than the current file (security review): it reads the file
  (or a resume's run-state seal) and takes per cap the stricter value: `unattended` only when both
  say true; `merge`, `update_branch`, `ci_trigger` and `review_post` toward the default;
  `pr_ready`, `ci_watch` and `stats` on when either is; `pre_freeze_hooks` and
  `ci_watch_minutes` from the file (or run-state). A gate line names each cap the seal tightened.
  A malformed sealed policy refuses the plan ref (`planRefProblem`). A plan ref without the key
  (6.2.2) reads the file as before.
- A relaxed re-plan passes the intent gate only when each relaxed item has a deviation that quotes
  it, with verdict `approve`, a non-empty `allowed_by` and `fails_closed: true`; anything else is
  the intent stop (fail closed, checked by the script).
- Review H1: a `plan_wrong` re-plan seals the build's policy (already never looser than the plan
  ref's seal) in the new plan ref, so neither the same-run unattended build nor a later build runs
  looser. Review L2: `ci_watch_minutes` takes the smaller of the two values; `pre_freeze_hooks`
  always follows the current file (or run-state).
- Review M2: a pr-opener retry that names another PR (url or number) stops (`stop_gate: role`).
- Review L3: the skill passes `user_confirm` (the mode the user named) apart from the marker's
  ask; unattended never overrides the user's own `confirm: "ask"`, with or without the marker.
- At most one automatic `plan_wrong` build per run: a second `plan_wrong`, or one after the PR
  opened, asks as before and records `plan_wrong: ask`.
- Audit trail: `state.autoDecisions` (`{gate, decision, reason}`, written by `autoDecide()` next
  to `gate()`) goes into the result (`auto_decisions`), the run-state (next to `auto_confirmed`)
  and the pr-opener input (`unattended_section`): the PR body gets a `### Unattended run` section
  under Risks, "Unattended run (policy sha <sha> / arg): automatic decisions: ...". The pr-opener
  checks it in its own body check; the stats step requires the header in the real PR body
  (`pr_body_block.py` headers) and stops at `stats` when it is missing.
- The skill documents `--unattended` and `resume_with`; the fleet-policy skill and the README
  document the key. The default confirm mode stays `default`.
- Prompt pins: `infra:policy:plan` (a new plan call) and `unattended` in the policy caps schema
  moved the three scenario pins; with both reverted every pin is 6.2.2's. The probe pin is
  unchanged.

- ADR-1233: `.fleet-test-db.json` takes an optional `grants` list. `"PROCESS"` is the only
  accepted value; any other value (another privilege, `process`, a duplicate, a non-list) refuses
  the declaration in `test_db_decl.py`, the workflow and `db_up.py` alike. With `["PROCESS"]`,
  `db_up.py` (argument `grant:PROCESS`) runs `GRANT PROCESS ON *.* TO '<role user>'@'%'` for each
  role user in the run's own throwaway container only (no tf-local or other server is touched).
  Without the key the SQL and the arguments are as before, byte for byte.

### Changed

- ADR-1238 (supersedes ADR-1232): the caller check runs in dispatches of at most 30 symbols, with
  no planner weights (`infra:callers`, then `infra:callers:b2`, ...). `callers.py` refuses to print
  an output over the 65536-byte relay cap and exits with the `FLEET_CALLERS_RELAY_CAP:` marker; the
  workflow splits that batch in halves and retries until each part fits, so every relay is bounded
  whatever the plan maps. One symbol alone over the cap stops (`needs_human`, `stop_gate: callers`,
  naming the symbol and the relay size). (Re-review: a 4-symbol batch, tried first, cost up to 8
  times the agents and could stop a run at `cap` that 6.2.2 finished; the marker and the halving
  make the relay size strict without it.) The plan has no `changed_symbols` count cap and no "split
  the task" finding. The per-symbol hit cap (100) and the build-time definition check stay. The
  update-merge grep (`infra:callers:u1`) runs in the same batches. Measured: `callers.py` prints
  about 61 bytes per occurrence for 50-character paths (4 symbols x 100 hits: about 24 KB; 30 x 100:
  about 182 KB, over the cap, so such a batch splits).
  Known (L4, not changed): there is no ceiling on the number of changed symbols; `MAX_AGENTS`
  bounds the dispatches.
- A symbol a re-plan round drops is a re-plan finding (`changed_symbols dropped a symbol of an
earlier round`), not an immediate stop. The round cap still stops.
- An invalid `policy.json` is the strict default (`policy.py` `DEFAULT`, no `pre_freeze_hooks`
  list) plus a gate line, not a stop. `policy.py` prints the default caps with the error. A sealed
  `pre_freeze_hooks` that is not a list of hook ids is no list (a gate line).
- Plan mode on a branch that has build commits and its sealed plan ref
  (`refs/fleet/<task id>/plan`) returns `resume_with: "build"` and that `plan_ref`
  (`stop_gate: resume`); the build-task skill then runs build mode with it. With no usable plan
  ref the stop is as before.
- One scripted retry before these stops: push access still unknown at the PR step
  (`infra:gh-identity:pr-2`), a pr-opener title other than the convention's, a pr-opener that did
  not state `gates_not_run` (`role:fleet-pr-opener:again`, on the same PR, with `retry_reason`),
  and a test-judge `revise` that routes no finding to a known criterion
  (`role:fleet-test-judge:r<n>:again`, with `retry_reason`).
- A test-judge plan finding takes the plan_wrong re-plan path (re-plan, save the old head, ask
  for confirmation), as a code-judge `plan_wrong` does.

### Fixed (6.2.2 carry-over lows)

- `format_files.py` (one clock read decides the cut): a pre-freeze check-phase timeout now names the fixer time and whether the
  570 s step ceiling cut the 240 s check budget ("the fixer runs took N s, so the check phase had
  M s (cut by the 570 s step ceiling)", in `note`; the workflow's stop reason quotes it). No
  isolated `git worktree add` starts once the check budget is spent.
- Preflight: "absent from the installed plugin" is given only when the hash-line count agrees on
  both relays; the first such relay is retried like any drop (a relay that dropped lines and
  counted only those it kept no longer reads as a missing file).
- `tests/v507_digest_relays.test.mjs`: the write-step check parses every `infra(...)` call by its
  top-level arguments, so `infra(..., null, "x")` and an agent variable as the 4th argument are
  caught too.

## [6.2.2] - 2026-11-12

Fleet 6.2.2: three bug fixes, ruled by Max (ledger 2104, 2106, 2107; ADR-1235, ADR-1237).

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.2.2), then start a NEW session: the workflow
  looks for its own `fleet/6.2.2/scripts` dir.
- A 6.2.1 plan ref and run-state stay valid.

### Fixed

- 2106 (ADR-1235): the ownership gate blamed another run's refs on this run. Two builds in one
  repo share the git dir, so run B's `refs/fleet/<B>/freeze` stopped run A ("run-state ref touched
  by role"). The workflow now keeps only the run's own refs, `refs/fleet/<task id>/*` and
  `refs/fleet/<task id>-<slug>/*` (a re-plan's superseded tree), when it reads a hasher result.
  The filter is in the workflow's `hasher()` view, after the digest check, so every gate (writer
  rounds, judge fingerprints, re-freeze, code rounds) reads the same filtered map; `hasher.py`
  and its relay are unchanged. Writes to the run's own refs and every `refs/replace/*` ref still
  stop the run.
- 2107 (ADR-1237, which supersedes ADR-1234 and ADR-1236): the freeze locked writer test files
  that a check-only hook (`cargo fmt --check`) rejects, and the coder could not edit them. A repo
  now lists the hooks to judge before the freeze in its policy `repos` override, key
  `pre_freeze_hooks`, for example `"yadgarhq/iam-db": {"pre_freeze_hooks": ["cargo-fmt"]}`. With
  no list, no hook is judged before the freeze, as in 6.2.1. With a list, `format_files.py` (on
  `infra:format-tests:r<n>`, through `select.check_hooks`) runs each listed hook once more, alone,
  after the fixer runs settle: `pre-commit run <id> --files <paths>` in the same scratch checkout.
  It reports `hook_failed`, `hook_failures`, `hook_head`, `hook_sha256`, `hook_timeout` and
  `unknown_hooks`, all digest keys (see the review entry below). A failure skips the test judge and
  sends a fix_tests round to the round's writers with the hook output; it counts against the test
  rounds. A hook still failing in the last round stops with `needs_human` (`stop_gate: cap`); the
  run never freezes then. A listed id that the config at HEAD lacks, or listed hooks that cannot
  run (no `pre-commit`), stop with `needs_human` (`stop_gate: policy`). The list comes from the
  sealed policy (`state.policy`). Every hook still runs at the commit step, unchanged. No remote
  hook manifest is read. `infra:format-code` is unchanged.
- `scripts/policy.py`: `pre_freeze_hooks` is valid only in a `repos` override, as a list of
  non-empty strings with no whitespace and no leading `-`, at most 128 characters each; anything
  else makes the policy invalid. It is not a default cap: with no list, the caps carry no key.
  The policy drift gate line compares caps by value, so a list compares by content.
- 2104: a preflight agent that relayed a prose summary in place of the sha256sum lines made every
  script "missing" and asked for a reinstall. The probe now prints `hash_lines=<n>` before its hash
  lines. No hash line, fewer lines than the workflow's own tables expect, or no single matching
  count line: one retry (`preflight:relay-retry`, on sonnet), then a distinct stop (see review
  M1 below). Kept as a line list with a count, not a file the agent writes or a `{file, sha256}` array:
  the script cannot read files itself, so a file still needs an agent relay, and the count line is
  the smallest change that lets the script tell a dropped relay from a missing file.

- Review of 6.2.2 (PR #64):

  - M1 (2104): the hash-line check trusted the count the agent relayed, and ran only with one
    count line. A dropped, forged or doubled `hash_lines=` with 10 of the lines gave no retry and
    "is missing; install". The workflow now counts against its own tables (`programTable()`,
    `ROLE_SHA256`, `SHARED_SHA256`). Any shortfall, no single count line, or a count that differs
    from the lines relayed is a relay drop: one retry, then "preflight agent relayed <k> of <n>
    expected hash lines (after one retry); no line for: ...", with the reinstall hint for files
    absent on disk. A file absent on disk is now retried once too.
  - M2 (2107): `hook_output` (2000 free-text characters) made a miscopied relay a dead end. The
    relay is now `hook_head` (at most 300 printable characters) and `hook_sha256` (the whole
    output), and `infra:format-*` carries the `format_files` digest id, so a miscopied relay gets
    the one digest retry. format_files is the one write step with the retry: a second run finds
    the files settled.
  - L1: a listed id whose `stages` (or the config's `default_stages`) exclude the pre-commit stage
    is reported in `unknown_hooks` with its reason; so is pre-commit's own "No hook with id ... in
    stage" refusal. The loader now returns each hook's `stages` and the config's `default_stages`.
  - L2: one 480 s deadline for every hook run of the step (each at most 180 s), under the 600 s
    Bash limit. A listed hook that times out is `hook_timeout`, a `needs_human` stop
    (`stop_gate: hooks`), never a failure sent to the writers.
  - L3: each listed hook runs per file (`hook_failures` holds `[file, id]` pairs). Only the writers
    that own a failing file get a round, each with only its own failures, the command to
    reproduce them and "edit only your own test files".
  - N1: the test file header names ADR-1237.
  - N2 (2106): a change to another run's ref between hasher reads gets one gate line naming it,
    never a stop.

- Re-review of 6.2.2 (PR #64):
  - D-M1 (2107): the per-file runs blamed clean files when a listed hook checks the whole tree
    (the scratch checkout held all the round's files). Each listed hook now runs once on all the
    files; only when it fails is each file re-run alone in a scratch checkout of HEAD plus that
    one file. The files that fail alone are blamed; none failing alone is a whole-tree failure
    (file `""`), sent to every writer of the round. No hook flag is read.
  - D-L1: the fixer runs keep their 5.x budget (3 runs of at most 180 s); the listed checks get
    their own 240 s, inside a 570 s ceiling from the program's start. `fix_timeout` (a new digest
    key) names a fixer timeout; the stop names the phase that ran out of time and never says
    "still rewrite after 3 runs".
  - D-L2 (2104): one `hash_lines=` line equal to the lines relayed, short of the tables, means
    the files are absent on disk: no retry, "<file> is absent from the installed plugin" and the
    install text. Every other shortfall keeps the retry and the relay message.
  - D-N1: the v507 write-step regex matches `infra(..., undefined, "<id>")` too, with an explicit
    allowlist of write steps with the retry: `format_files` only.

### Changed

- `tests/v622_fixes.test.mjs`: 33 tests (foreign, own, prefix-sharing and replacement refs; no
  list, a listed failing hook, its last round, a listed passing hook, an unknown id, hooks that
  cannot run, a bad sealed list, a broken relay, `policy.py` and `format_files.py` run for real
  (unlisted `pass_filenames: false` and `always_run` hooks never run alone); prose-only, prose then
  full, partial and real probe relays).
- `skills/fleet-policy/SKILL.md` and the README document `pre_freeze_hooks`.
- Harness: the probe stub prints `hash_lines=`, the format stub carries the hook keys, and
  `preflight:relay-retry` replays the preflight script. Prompt snapshot pins updated (the probe
  text, checked with it reverted; the format_files and policy schema keys).
- Version 6.2.2 (`FLEET_VERSION`, `marketplace.json`, the test pins, the root README).

## [6.2.1] - 2026-11-12

Fleet 6.2.1 (ledger 2097): create `policy.json` on first use. Max's ruling, verbatim: "yes it
should create on first use". The workflow changes only in its version; a missing file still
means the strict default (PR ready, CI watch, stats; merge never, update_branch never).

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.2.1), then start a NEW session: the workflow
  looks for its own `fleet/6.2.1/scripts` dir, and the new skill loads only in a new session.
- A 6.2.0 plan ref and run-state stay valid.
- Manual tests, not run by CI. Status: pending, not passed.
  - P7 (question order): on a machine with no policy file, run `/build-task` on a scratch repo
    with `confirm: "ask"`. The policy question comes after the plan result, then the Build
    question; record that the build launched on "Build" did not stop with `relaunch`.
  - P8 (smoke): `/fleet-policy` on a machine with no file, then with a file; record the backup
    path of one change.

### Added

- `skills/fleet-policy/policy_init.py` (stdlib, `python3 -I`): `status`, `create shown|never`,
  `marker`, `set-merge-never`, `recreate shown|never`. It takes the path from
  `scripts/policy.py` (its `file` field). Every new text must pass `scripts/policy.py` in a
  staging dir before it lands (the template too, so a duplicate key cannot vanish in a re-dump);
  the staging dir is removed on every path. `create` links the file into place (mode 0600) and
  refuses any entry at the path, a symlink included. The `fleet` dir is mode 0700 only when the
  helper creates it; an existing dir keeps its mode. A relative `XDG_CONFIG_HOME` is refused
  (the helper and the workflow would resolve it from different dirs), and `status` on a file
  that is not UTF-8 exits 1 with a clear error. A change writes a mode 0600 backup `policy.json.bak-<UTC time>` first, then
  replaces the file atomically. The helper is outside `scripts/` and `roles/`, so preflight,
  `gen.mjs` and `PROGRAM_COUNT` do not change.
- `skills/fleet-policy/SKILL.md` (`/fleet-policy`): shows the file and its path, or the
  missing-file state; on Max's answer to one AskUserQuestion it switches merge to never or
  re-creates the file from the template.
- `tests/v621_policy_init.test.mjs`: status on a missing file, `create shown` byte for
  byte, `create never` with every merge `never`, refuse overwrite (a file, a symlink, a file that
  appears during the check), the parser gate (4 templates `policy.py` refuses write nothing), the
  don't-ask marker, `set-merge-never` and `recreate` with backups (a symlink and a file
  `policy.py` refuses are kept), and the skill text pins (the question and its four options, the
  peer-message rule, the never-at-install rule, the unattended rule, `allowed-tools`). Review
  (M1, N1, L1): the build-task question order (policy section referenced from step 7, before the
  separate Build question, not before step 5, no "same turn" or relaunch line), plan-task keeps
  its step 2 check, an existing dir keeps its mode, a non-UTF-8 file, a relative
  `XDG_CONFIG_HOME`, no staging dir left. 28 tests in all.
- Mutant sweep on `policy_init.py`: 26 hand-made mutants (link replaced by an overwrite, each
  check dropped, each merge flip dropped, modes, backup, marker, path, argument checks, and for
  the review: relative `XDG_CONFIG_HOME` allowed, decode error made quiet, staging dir kept, an
  existing dir chmodded), 26 killed.

### Changed

- `/build-task` and `/plan-task` (skill text only) run `policy_init.py status`: build-task in
  step 7, after the plan result and before the Build question (the workflow reads the policy only
  in build mode; probe skips it), plan-task after its repo and date step. File missing and no
  marker: show `policy.example.json` and ask ONE question: "Create as shown", "Create with merge
  never everywhere", "Not now", "Not now, don't ask again" (writes `policy.json.dont-ask` next to
  the policy path). Show the path written. In build-task the Build question follows as a
  separate AskUserQuestion, so "Build" is the latest human message when the build launches (a
  policy answer before the plan launch would make intake stop with `relaunch`). Only Max's
  answer counts; a run that skips steps 7 and 8 (`confirm: "auto"`, a `default` run that built
  in the same run, a goal or loop) does not ask and creates nothing. Never at install or from a
  hook. Both skills pre-approve only `status`; writes get the normal permission prompt.
- `tests/v620_plan_task.test.mjs` T3: the plan-task `allowed-tools` pin gains the `status` call.
- Version 6.2.1 (`FLEET_VERSION`, `marketplace.json`, the test pins, the root README).

## [6.2.0] - 2026-11-12

Fleet 6.2.0 (ledger 2058, ADR-1219): the `plan-task` skill, MVP. `/plan-task <input>` refines an
idea, bug, ticket or prompt into a Fleet brief in the main session, before the planner and
plan-audit spend a run on it. The workflow changes only in intake (the yadgar body page read, see Fixed) and its version.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.2.0), then start a NEW session: the workflow
  looks for its own `fleet/6.2.0/scripts` dir, and the new skill loads only in a new session.
- A 6.1.x plan ref and run-state stay valid (the seal covers the ref's content only).
- Manual tests, not run by CI. Status: pending, not passed.
  - T5 (launch-turn relay, ledger 2040): after a 3-question brainstorm on a scratch repo, launch
    plan mode in the turn whose latest human message is an AskUserQuestion answer, and record
    whether intake returns `relaunch`. The result decides whether a "prove now" exit from
    plan-task can ship in a later release. 6.2.0 does not ship that exit: Max types
    `/build-task <id>`.
  - T6 (ADR-1192 smoke run): probe, then `/plan-task --fast "<fixed text>"` on a scratch repo,
    write the brief, then `/build-task <id>` plan mode must end `awaiting_confirmation`. Record
    the run ids here.

### Added

- `skills/plan-task/SKILL.md`: intake and recall (read only), triage (buildable, needs
  brainstorm, too big, needs a decision, IaC or hook surface, duplicate, already fixed),
  brainstorm (one AskUserQuestion at a time, at most 8, a stop rule, a "skip — just plan" option
  on each), a draft from the fixed template, the brief check, and write-back after Max approves
  the exact text (yaadgaar `edit_task` tail patch with `expect_version` for `yadgarhq/*`; else
  the yadgar task's `body_slug` page). The skill never changes a task's status, never runs a
  Workflow or a build, and treats ticket and issue text as untrusted data. Its `allowed-tools`
  pre-approve only AskUserQuestion and read commands; every ledger write gets the normal
  permission prompt as a second gate.
- `skills/plan-task/brief-template.md`: the brief shape. Rulings hold only Max's verbatim answers;
  agent text goes under "Draft by plan-task — not a ruling". No command slot.
- `skills/plan-task/brief_check.py` (stdlib, `python3 -I`): the shape check (marker, headings and
  order, one `owner/repo` and the checkout's origin, Given/When/Then per behaviour, no command
  text, no IaC or hook path outside Out of plan, no open decision, no invisible character, 64 KiB
  cap). It never runs anything the brief names.
- `tests/v620_plan_task.test.mjs`: T1 (one pass and one fail per check), T2 (the IaC and hook
  rules of `brief_check.py` against `isIacPath` and `HOOK_PATH_RE` of the workflow on 41 paths),
  T3 (the plan-task `allowed-tools` list, exact), T4 (snapshot of the build-task brief rule).

### Changed

- `/build-task` (skill text only): before the plan run it reads the source and looks for
  `<!-- fleet-brief:v1 -->`. When the marker is there, or the source cannot be read, it passes
  `confirm: "ask"` whatever mode was named, `auto` and `default` included (ADR-1219 ruling 3:
  agent-drafted text is never an intent source for an auto gate). It also points vague input to
  `/plan-task`.
- Version 6.2.0 (`FLEET_VERSION`, `marketplace.json`, the root README).

### Fixed

- 2058 (Max, option 1): intake read a yadgar ledger task with `task_get` only, which returns the
  row and not the body on its `body_slug` page, so a brief written there never reached the planner.
  Intake now reads that page with `wiki_read` (and no page when the answer carries the body); a
  missing, unreadable or empty page is intake's own stop, with `needs_human` and the reason code
  `task body page unreadable`. The script gate checks what intake reports: a `body_slug` source
  needs a successful `wiki_read(slug=<body_slug>, project=<project>)` in `tried`, in exactly that
  format, else the run stops with the same code, in plan mode and in the rulings re-read. The
  script cannot see a `body_slug` that intake dropped; the prompt rule ("MUST carry body_slug") and
  its pins are the guard there (prompt pins re-pinned; `body_slug` is not sealed).
- `brief_check.py`: a CRLF brief and a tab pass; `--classify-paths` with bad JSON exits 2 with a
  message.

## [6.1.0] - 2026-11-12

Fleet 6.1.0 (ledger 2049, 2051, 2052): code rounds after the update-branch re-review requests
changes, in the strict form Max chose (option b of the 6.1 design). The reach is narrow: code
rounds on the update merge start only when every refusal rule R1-R5 passes and the budget allows
it. In every other case the run stops as in 6.0.1, with the refusal reason added.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.1.0), then start a NEW session: the workflow
  looks for its own `fleet/6.1.0/scripts` dir.
- A 6.0.x plan ref and run-state stay valid (the seal covers the ref's content only).
- Before any other session is told to update, run the ADR-1192 smoke run (probe, then plan with
  confirm ask on a scratch repo) and record its run ids here. Status: pending.

### Added

- 2049: when the re-review of the forge's update merge d (u1) requests changes, the fleet goes back
  to the coder on d only when none of these hold (each is a stop with gate `review`, the 6.0.1 text
  plus "no coder round: <reason>", and one CI write-back with stop code `review`):
  - the budget: a second post-update review (u2) requested changes, or the code rounds
    (`MAX_CODE_ROUNDS`, 3, counted over the whole run) are used up, or the run has no freeze maps
    (a resumed run);
  - R1: a hashed map or a non-fleet `git` inline key of `hasher:update:u1` differs from the freeze
    maps, or the hasher lists a suspicious path;
  - R2: a moved file (old head..d, plus the overlap) is on the hook surface at the base tip or at
    the plan base, on the ruleset surface (the sealed one, else a fresh read), or matches the CI
    and hook-manager path list;
  - R3: a moved file is a fenced path or an IaC path;
  - R4: a moved file is run by a `check_cmd` (its script, a Makefile, a `.mk` file, a make recipe
    file, the pre-commit config) or by `test_cmd`. For `test_cmd` the `<paths>` token is dropped;
    `bash`/`sh`/`python <script>` and a direct script path give the script; `make test` gives the
    Makefiles and its recipe files; pytest, jest/vitest, cargo and go give their manifest and
    lock files (by basename); npm/pnpm/yarn give their manifest and lock files plus every repo
    path that `scripts.<name>`, `scripts.pre<name>` or `scripts.post<name>` of `package.json` at d
    names (`hook_surface.py` target `npm:<name>`, read as `infra:hook-surface:u1:d`; npm and yarn
    v1 run the pre and post scripts, so pnpm and yarn berry may over-refuse). R4 refuses every
    moved file when the `test_cmd` shape cannot be parsed, when it is empty, and when
    `package.json` or one of those script entries cannot be read. Known gaps, not checked:
    jest/vitest setup files, pytest `-p` plugins, an npm script that calls another script, shell
    libraries a script sources, and a directory named in a script or a make recipe (for example
    `node --test test/`), which gives no path;
  - R5: with `changed_symbols`, a moved file holds a sealed occurrence or an occurrence that a
    callers grep at d (`infra:callers:u1`) lists, or that grep caps a symbol.
- The refusal reads (`infra:hook-surface:u1:pb`, `infra:ruleset-surface:u1` when no surface is
  sealed, `infra:callers:u1`) run only after a blocking re-review; an approving re-review goes on
  as in 6.0.1. A failed refusal read stops with its own gate (`hooks` or `failed`), still with one
  CI write-back.
- The code rounds on d are the normal coder and code-judge loop: a `fix_code` verdict, an
  obligations, hash or contract finding, or a commit-hook or push-hook rejection goes back to the
  coder, within `MAX_CODE_ROUNDS` for the whole run. When the cap runs out in these rounds the
  stop has gate `review` (CI stop code `review`), not `cap`.
- R6: in a code round after the update, a code-judge `fix_tests` or `plan_wrong` stops with gate
  `review` (no test writer, no re-freeze, no re-plan on the merge).
- The rounds on d: the frozen maps and the freeze ref stay as they are. HEAD, `freeze_ref` and
  `code_base_ref` are d. `freeze_tree` is tree(d). The post-coder hasher, the hook surface and the
  commit's `expected_head` use d. `plan_commit` for the coder and the code judge is the base tip,
  so base hunks are not part of the change they judge. The build caller check and the review diff
  use the base tip. The obligations gate sees the u1 review's paths (listed with `--no-renames`)
  plus the coder delta. The commit is a normal commit on d; the push is the usual
  `git push -u origin <branch>` (a fast-forward, never a force push); the merge keeps
  `--match-head-commit` on the new commit.
- A stop inside these code rounds writes the CI outcome back once (enum stop code). From the
  update on, the CI line says `not_run` until CI is watched on the new head.
- On the update path no review text goes to the PR body: the u1 nits are not handed to the
  pr-opener, and an approving u2 with nits makes no notes call. After the pr-opener rewrites the
  body for the new commit, the stats block is written again before the re-review u2.

### Fixed

- 2051 (D6): `fleet_scan.py` takes an optional fourth argument, a base tip. It must be 40 lowercase
  hex and resolve to that commit in the repo, else the program exits non-zero. With it, the
  program diffs `<tip>...<head>` and lists the commits `<tip>..<head>` instead of using the local
  `refs/remotes/origin/<default>`, and it prints `base` inside its digest. After an update the
  workflow passes the base tip the forge merged; the prompt then lists `base` in the printed and
  returned keys, and the relayed `base` must equal it. Other scans run the 6.0.1 command.
  Before, a stale local `origin/<default>` added the base change to the scan.
- Review B3: `pr_state.py fetch` ran `git fetch` and `git merge --ff-only` with the repo's hooks, so
  a hook the base added under an in-tree `core.hooksPath` (for example `.husky/post-merge`) ran
  before any gate. `pr_state.py` (fetch and cleanup), the temporary-index calls of `hasher.py`,
  `read_state.py`, `parked.py` and `format_files.py` now run git with
  `-c core.hooksPath=/dev/null` (the fetch and merge also with `-c core.fsmonitor=false`). A
  real-git test runs each of them after a base adds `.husky` hooks and finds no hook ran. The
  other programs run only git commands that write no index and no ref. `state_write.py`,
  `plan_ref_write.py`, `tf_gate.py` and `remote_head.py` already set it.
- Hooks off in prompts too (this predates 6.1.0): the temporary-index tree command (`treeCmd`, a
  measurement in the commit step and the re-plan reset), the re-plan reset's `branch` and
  `update-ref` calls, and the code judge's scratch `read-tree -u --reset` (`fleet-code-judge.md`)
  now pass `-c core.hooksPath=/dev/null`. The commit itself and the push still run the repo's
  hooks on purpose; R2 makes sure the base changed no hook before such a step on the update path.
- 2052 (N1): a resumed run-state with `pr_updated` true and an update record whose head or base is
  not 40 hex, or with no update record, stops with gate `resume`. No 6.0.1 writer produces such a
  state; it is a corrupt or hand-edited run-state.

### Changed

- The 6.0.1 stop "re-review after update-branch requested changes" now names the refusal reason.
  A clean base change no longer stops there: it goes to the code rounds above.
- `review_paths.py` lists with `--no-renames` (both paths of a rename).
- The v5010 prompt pins move only by `base` in the `fleet_scan` output schema and by the hooks-off
  changes in `treeCmd`, the re-plan reset and the code-judge role (each checked by reverting it).
- Version 6.1.0 (`FLEET_VERSION`, `marketplace.json`, the root README).

## [6.0.1] - 2026-11-11

Fleet 6.0.1 (ledger 2050): five defects on the path after update-branch (ADR-1203), found in a
read-only design review of 6.0.0. D1 was reproduced on the test harness; D2 to D5 were found by
reading the code.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.0.1), then start a NEW session: the workflow
  looks for its own `fleet/6.0.1/scripts` dir.
- A 6.0.0 plan ref and run-state stay valid: the seal covers the ref's content only, and a ref
  sealed by another fleet version gets a gate note, not a stop. A 6.0.0 run-state has no
  `pr_updated` or `update` key; it resumes as "not updated".
- Before any other session is told to update, run the ADR-1192 smoke run (probe, then plan with
  confirm ask on a scratch repo) and record its run ids here. Status: pending.

### Fixed

- D1 (blocker): a CI red caused by the diff after an overlap update ran a CI-fix coder round on
  the forge's merge commit. The round stopped as `ownership` ("coder committed: HEAD moved") and
  no CI write-back ran. The guard "CI red after update-branch" compared the watched head with
  `approvedSha`, which an overlap update also moves. It now checks `state.prUpdated`: after any
  update-branch, a CI red caused by the diff stops with gate `ci` and CI stop code `ci_red`. The
  CI write-back runs once. No CI-fix coder round runs.
- D2: the re-review after an overlap update diffed against the plan base, so files that only the
  base changed were listed as PR changes (`review-paths`, pr-review `base_ref`, the sweep trigger).
  The re-review now uses the base tip that the update relayed (`f.base`), which gives the PR's net
  diff against the new base. The sweep gets the same `base_ref`, because it shares the review
  inputs. The CI classifier's `base_ref` follows the same rule (the base tip only while the
  approved sha is the update merge). The stats block takes no base ref.
- D3: `adoptUpdate` set `code_tree` but not `maps_digest`. The run-state after the update now
  records the digest of the merge's hashed maps (`hasher:update:u1`).
- D4: a resume after an overlap update stopped with "plan changed since approval: branch moved by
  a non-fleet commit". `verify_since.py` now lists the parents of each commit since the plan base
  (`commits_since[].parents`, optional in the schemas). When a commit has two parents, the first
  being plan_base or a fleet commit and the second not, verify stops with "a merge commit
  (possibly update-branch) is on the branch; this plan ref cannot be resumed or re-built — finish
  the PR by hand or re-plan on the new base". verify runs on every build, so a re-run of the same
  plan ref stops the same way. The run still stops (fail closed); only the message changed.
- D5: `pr_updated`/`update` are recorded for a later version; a resume after an overlap update
  stops in verify (D4). On resume, `update` is restored only when `pr_updated` is true and both
  shas are 40 hex; an update record whose base is not 40 hex, or whose head and base both equal
  the approved sha, stops the resume (gate `resume`, fail closed).

### Changed

- A re-review after update-branch that requests changes stops at once with gate `review`:
  "re-review after update-branch requested changes: <ids> (<n> blocking, <n> nits); findings are
  in the run result; re-plan on the new base or fix by hand". The findings stay in the run result
  (`review`); nothing is written to the PR body. Before, it stopped with "review round 2 requested
  changes again" and the finding text in the stop reason.
- Version 6.0.1 (`FLEET_VERSION`, `marketplace.json`, the root README). The prompt snapshot pins
  change only by the `parents` field in the schemas.

## [6.0.0] - unreleased

Fleet 6.0.0: one major release in three build streams. Stream 1 fixes the PR-step push probe,
nested digest relays and relayed mid-turn requests, resumes a shipped run into a coder round, and
adds org and repo rulesets to the hook surface. Stream 2 adds the per-owner policy (2033) and
takes the plan doc off the pushed branch with repo title and body conventions (2042). Stream 3
adds the PR tail: a stats block (2044), ready for review (2045), and CI watch, CI-fix rounds and
policy-gated merge (2034). All items are done; the ADR-1192 smoke run is pending.

Upgrade notes: a run-state at `written_back` (the last state before 6.0.0) now resumes at the
stats block, ready and CI watch instead of returning the recorded result; `shipped` is the new
last state. With no policy file, a fleet PR is marked ready and its CI is watched (merge never).

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 6.0.0), then start a NEW session: the workflow
  looks for its own `fleet/6.0.0/scripts` dir.
- Before any other session is told to update, run the ADR-1192 smoke run (probe, then plan with
  confirm ask on a scratch repo) and record its run ids here. Status: pending.

### Done (stream 1)

- Version 6.0.0 (`FLEET_VERSION`, `marketplace.json`, the root README). Role files carry no
  contract marker since 5.0.0 (`CONTRACT` / `fleet-vN` text was removed), so the major bump
  changes no role prompt and no wiki page; the role sha256 pins stay the integrity check.
- 2038: the PR step no longer reads an unknown push answer as "no push access". When the
  workspace probe answered null (unknown) and not every installed command answered false, the
  PR step clears the cached answer and probes once more (`infra:gh-identity:pr`). It stops only
  on a definite no ("no GitHub command with push access") or on a second unknown, with its own
  text ("push access ... still not known after a second probe"). `gh_identity.py` records
  `exit_code` and a short stderr (200 characters, token-shaped text redacted) on each unknown
  answer, and the stop text shows them. A definite no still stops at build start.
- 2039: a nested program relay (`test_db` at `infra:branch-scan` and `infra:verify-plan`, and
  every other nested program slot) must carry the program's keys and `digest`: `programSchema`
  requires the keys of the program's `PROGRAM_KEYS` entry (for a program with modes, the keys
  every mode prints) plus `digest`, where it prints one. A nested relay from the shipped program
  whose digest is missing or wrong gets one `:digest-retry` (the dispatch layer checks each
  nested slot of a digest-checked step); a second miss stops as before. A missing top-level
  digest also counts as a digest miss.
- 2040: intake treats a relayed `[Workflow harness — user request]` block that does not refer
  to `args.input` as a mid-turn message: it returns needs_human with the reason code
  `relayed user request does not reference args.input: ...`, and the run stops with
  `stop_gate: "relaunch"` and `relaunch: "intake"`. The `/build-task` skill launches the
  Workflow only in a turn whose latest human message is the build request or its confirmation,
  and on `relaunch: "intake"` re-launches once on the next such turn.
- 2043: a build resumed from its run-state (at `committed`, `pushed` or `pr_open`) whose push
  hook or review asks for changes no longer stops with "cannot start (no freeze)". It seeds the
  frozen state from the run: the frozen maps are the `hasher:resume` maps (their digest equals
  the run-state's `maps_digest`), the freeze tree is `refs/fleet/<task>/freeze`, HEAD is the
  approved commit and the code tree is the run-state's. It then enters the code loop with the
  findings: coder, code judge, a new commit, push, PR update, review again and write-back, under
  the same round caps (the code-round count comes from the run-state). Without the freeze ref
  it stops as before. The result says `resumed_at` (the step it resumed at).
- 2041: org and repo rulesets, and workflow self-references, are hook surface. New program
  `ruleset_surface.py <worktree> <gh_cmd|-> <owner/repo|-> <default_branch>` (34 programs) runs
  at the plan gate (`infra:ruleset-surface:plan`, with the gh command the workspace step
  checked). It reads `rules/branches/<default>` (org and repo rulesets that apply to the repo):
  a required workflow hosted in this repo is surface, and one in another repo is read for
  `uses:` references into this repo. For an Organization owner it reads `orgs/<owner>/rulesets`
  and each ruleset (cap 50): a required workflow hosted here is surface. The floor, computed
  locally on every run: each directory a tracked `.github/workflows/*` file names by
  self-reference (`uses: ./<dir>`, `uses: <owner>/<repo>/<dir>@...`). Ruling 1 (report and
  floor): org rulesets that are not readable (404, or 403 / 5xx without the `admin:org` scope)
  give a gate warning and a `gates_not_run` line (`org-rulesets`) that the PR body states; a
  403 / 5xx with `admin:org`, or an unreadable repo or rule list, stops with "hook surface
  cannot be computed". The hook-gate stop names the ruleset ("run by Organization ruleset
  "PR Title Convention" 18773609 via ..."), and its pass line names what was read. The list is
  sealed in `plan_facts.ruleset_surface`; the build checks the approved tree against it and
  calls the program only for a plan ref sealed before 6.0.0.
  Fail closed (security review): a root self-reference (`./`, `.`, `<owner>/<repo>@ref`,
  `<owner>/<repo>/@ref`) makes the whole repo surface (`./`); the rule list and the org ruleset
  list follow `link: rel="next"` up to 10 pages. A failed or capped rule page is an error; a
  failed or capped org page is an `unreadable` entry with the count read. A partial list never
  reads as complete.
  A self-reference is normalised first (backslashes to `/`, leading `/` stripped); one that
  normalises to the root or escapes the repo (`/./`, `..`, `a/../../b`) is the whole repo
  (`./`), never skipped.
- README: the PR-step re-probe, the shipped-run resume and the ruleset surface; the
  `docs/build-task-run-notes.md` "6.0.0 notes" section holds the long comments.

### Done (stream 2)

- 2033: per-owner policy. New program `policy.py <host> <owner/repo>` (35 programs) reads
  `$XDG_CONFIG_HOME/fleet/policy.json` (default `~/.config/fleet/policy.json`; strict JSON,
  `policy.example.json`): first profile matching host and owner, then the first `repos` glob
  override. Caps: `pr_ready`, `ci_watch` (+ `ci_watch_minutes`, default 60), `stats`, `merge`
  (`never` | `auto`), `update_branch` (`never` | `once`), `ci_trigger`, `review_post` (`none` |
  `own_pr`). No file or no match: the default (ready, CI watch and stats on, merge never, the rest
  off). A bad file (duplicate or unknown key, wrong type) stops the build (stop gate `policy`).
  The build reads it once after the run-state (`infra:policy`) and seals the profile, the
  `policy_sha256` and the caps in every run-state write and in the result (`state.policy`).
  Ruling 5.4: `WORK_OWNERS` (`quinyx`, `concrete-media`, any host) force `merge` and
  `update_branch` to `never` in the script. Ruling 5.6: a resumed run whose policy changed logs
  the changed caps and keeps the sealed profile. Policy load, match and seal only: stream 3 acts on
  the caps.

- 2042a: the plan doc never lands on the pushed branch or in the PR (ADR-1213; ruling 3).
  `plan_ref_write.py <wt> <task> <plan_base> <plan_path> <chunks...>` writes the plan commit with
  no `git commit`: a temporary index on `plan_base` (the branch HEAD `branch_scan.py` now prints),
  `commit-tree`, the tag at `refs/fleet/<task>/plan`. It moves the plan doc to
  `<fleet root>/plan/<plan_path>` (a tracked plan file is restored), reuses an identical plan commit
  and prints `{plan_commit, plan_base, tag_sha, reused, plan_file, dirty}`. Stage-plan hashes the
  worktree file (no `git add`); format-plan still runs the hooks on it.
  `plan_files.py <wt> <commit>` checks the commit against its parent (= `plan_base`). The sealed
  ref holds `plan_base`;
  the build verifies HEAD against it (`verify_since` base), gives roles `plan_blob`
  (`<plan_commit>:<plan_path>`, read with `git show`), and diffs from `plan_base`
  (judges, coder, hasher base tree, hook surface, caller check, review). `branch_scan`'s
  `plan_tip_time` is the plan ref's commit time. A re-plan seals on the same `plan_base` and resets
  the branch to it. Fleet-scan stops when `plan_path` is in the PR diff or a commit. Write-back
  drops the plan blob link. The PR opener gets `tldr` and writes the TL;DR and the criteria into
  the body (ruling 2). Refs and branches from 5.x are refused, not migrated: a ref without
  `plan_base` stops the build, and a branch with a 5.x plan commit stops plan mode, both with
  "delete branch ..., then re-run plan".
- Security review of 2042a: roles read the plan only from the sealed plan commit (`plan_blob`), so
  a role cannot rewrite the plan another role or the PR opener reads; the copy of the plan doc lives
  outside the scratch dir. `plan_ref_write.py` and `plan_hash.py` (rev `""`) refuse a plan path
  with `..`, a backslash or a symlinked component, or one that resolves outside the worktree,
  before any read or delete.
- Security review (replacement objects): every program runs git with `GIT_NO_REPLACE_OBJECTS=1`.
  `plan_hash.py` prints the plan's own `blob` id and reads it by id; roles get that id as
  `plan_blob` and read it with `git --no-replace-objects cat-file blob`. `verify_since.py` prints
  `replace_refs`, and the hasher's git map lists `refs/replace/*`: any replacement ref stops verify
  and every hasher run (stop gate `hash`), which covers the freeze tree and `plan_base` too.
  `plan_hash.py` prints `args` and a `digest` over `{plan_sha256, blob, args}`; stage-plan,
  verify-plan-commit and verify-plan recompute it and check the args, and verify requires a full
  40- or 64-hex blob id, so a relaying agent cannot substitute another blob.

- 2042b: commit subjects and PR titles follow the repo's convention. New program
  `pr_convention.py <wt> <gh_cmd|-> <owner/repo|-> <default_branch>` (36 programs) at
  `infra:pr-convention:plan`: a required pr-title workflow (types from its checker), else a
  commitlint or semantic config, else 80 % of the last 20 merged titles, else the fallback
  `type(component): summary` (ruling 4). The body convention: the repo or org PR template and a
  required pr-body checker's sections and minimum length, passed to the PR opener as
  `body_convention` (the template rule still applies). The planner gains `component` (the repo
  name when unusable). `plan_facts.conventions` and `component` are sealed. Subjects (`subjectsOf`)
  never carry the internal task id. Fleet commits are recognised by the two exact subject forms;
  a resumed run also checks that HEAD is the run-state's `approved_sha`, so no trailer and no
  task id are needed. The PR opener gets `title`, must report it, and the script stops on any
  other title.
- Security review of 2042b: convention types and the scope must match `^[a-z][a-z0-9-]{0,19}$`
  in `pr_convention.py` and again in the workflow (no type left: the Conventional Commits list);
  required sections must look like a markdown heading (cap 20) and `min_chars` at most 100000.
  The program follows a checker only in the required workflow's own repo or the target repo,
  never through `..`. The build checks both subject forms against a strict pattern before any
  role runs and stops on anything else. The PR opener passes the title in single quotes; the
  commit step already single-quotes the subject.
  The summary drops the task id and every source ref (a title such as `L42: add thing (ABC-9)`
  gives `feat(thing): add thing`; nothing left: `update`). The intent judge reads the plan with
  `git --no-replace-objects`.

### Done (stream 3)

- 2044: after the write-back the build writes a stats block into its own PR body (step
  `infra:pr-stats`, new program `pr_body_block.py`, 37 programs). The block is a `<details>`
  table built from script counters only: acceptance criteria, tests written and test rounds,
  code rounds, plan-audit rounds (sealed in the plan ref's `history.audits`), agents, the build's
  wall time (from `now`, which `policy.py` now prints, to the edit), gates passed, the
  independent review verdict and output tokens per model, labelled "output tokens (approx.)".
  The tokens come from `budget.spent()`: each agent call books the growth since the previous
  return to its model; the row is left out when the runtime has no `budget.spent`. Input tokens
  are not available to the workflow and are not shown. No path, run id, ledger id or session name
  goes in. The block links https://github.com/m-agahi/ccpm (public). The program replaces only
  the text between `<details><summary>Built with ccpm fleet` and `<!-- ccpm-fleet-stats -->`
  (or appends it), re-reads the body, and reports an error when the body is not the one written
  or when a header of the sealed body convention or of the old body is gone; the script also
  checks the block's sha256. Any mismatch stops the run (`stop_gate: "stats"`). Policy
  `stats: false` skips the step. A new last run-state `shipped` follows it; a run-state at
  `written_back` (any earlier fleet's last state) now resumes at the stats step.

- 2045: after review approve, write-back and the stats block, the build marks its PR ready for
  review (step `infra:pr-ready`, new program `pr_state.py` mode `ready`, 38 programs). The
  program calls `gh pr ready` only on an open draft whose head is the approved sha, re-reads it,
  and the script requires `is_draft: false` and head == approved sha; anything else stops
  (`stop_gate: "ci"`). A stop earlier in the run ends it before this step, so a needs_human run
  never marks ready. Policy `pr_ready: false` keeps the draft. A branch Max pushed himself
  (ADR-1175 IaC diff) is recorded as `iac_touched` in the run-state, and the run stops before
  ready with "IaC PR: Max marks it ready" (`stop_gate: "iac"`). The result reason reads "PR
  ready for review" (a kept draft: "draft PR ready for review"). The PR tail (stats, ready, CI
  watch, merge and their run-state write) counts in `agents` but, like path checks and build-dir
  resets, not against the 100-agent cap; CI-fix coder rounds still count.
- 2034: after ready, step `ci` in the PR tail (ADR-1198, ADR-1199, ADR-1203; rulings 2034). New
  programs `orch_scan.py` and `ci_watch.py`, `pr_state.py` modes `merge`, `update`, `rerun` and
  `cleanup` (40 programs), and the read-only role `fleet-ci-classifier` (11 roles,
  `DISPATCH: model=sonnet (fallback=opus)`).
  - Scan (`infra:orch-scan`, read only, fails closed, before ready; an orchestrator, IaC or
    apply-on-merge sign keeps the PR a draft, and its CI is still watched read-only): a tracked orchestrator config or an
    orchestrator check, status or comment on the PR (`orchestrator`); a tracked IaC file or one
    the PR changes (`iac_repo`); a tracked CI file that names an IaC tool or orchestrator
    (`apply_on_merge`); a PR file on the hook surface (`hook_surface_pr`). Any read error sets
    every flag.
  - Watch (`infra:ci-watch:w<n>`, one read-only agent per watch): the agent re-runs one
    program command while it prints `pending`; each run waits at most 480 s with
    `gh pr checks --watch --required` (all checks when the PR has no required check), and the
    program keeps its own start time in a scratch file, so the whole watch ends at
    `ci_watch_minutes` (default 60). States: green, red, timeout, head_moved, no_checks, error.
    Policy `ci_watch: false` and a draft (`pr_ready: false`) skip the watch ("CI watch off",
    "CI not run on draft").
  - Red: the classifier gets each failing check with the tail of its failed job log (at most
    3000 characters, control characters removed) as quoted data, and may only answer one of
    `diff`, `pre_existing`, `flaky`, `infra` per check; any other answer leaves the check
    unclassified (report only). Caused by the diff (and no IaC or orchestrator sign): a CI-fix
    round through the code loop (coder with the log tail as quoted untrusted data, code judge,
    commit, push to the PR branch, review, write-back, stats, ready, watch), at most 2 rounds,
    then needs_human. Otherwise: one rerun of the failed Actions runs where policy
    `ci_trigger` allows it and no IaC or orchestrator sign exists, then a report with no code
    change; needs_human when a merge was expected.
  - Security review: a failing check's log is read, and its run can be rerun, only when its url
    is exactly `https://github.com/<this repo>/actions/runs/<id>/job/<job>` (any case) and
    `gh run view <id> --repo <this repo> --json headSha,...,jobs` shows the watched head sha
    with that job in it. Any other check (another repo or PR, a third-party app's url, a failed
    read) is report-only as "unverified run": no classifier, no rerun, no fix round.
  - `ci_watch.py` reads a JSON list on stdout whatever gh's exit code (gh exits non-zero on a
    failed check), and starts no run read in the last 120 s of a 540 s call, so one call stays
    under the 600 s Bash cap. The run-state carries `ci`, so a resume at `shipped` returns it.
    "gates passed" leaves out warnings and model and fallback lines.
  - Timeout or a forge error: "CI unresolved" with each check's state; never a merge; needs_human
    only when a merge was expected. A moved head stops (`stop_gate: "ci"`).
  - Green: a merge only when policy `merge: "auto"`, not a work repo (checked again here, and
    `pr_state.py` refuses quinyx and concrete-media itself), no orchestrator, IaC or
    apply-on-merge sign and no hook-surface file. `pr_state.py merge` uses native auto-merge
    where the repo allows it (a refusal falls back to a direct merge), the repo's method and
    `--match-head-commit <reviewed sha>`; it never merges a PR that is behind or in conflict.
    Behind with `update_branch: once`: the forge's update-branch once with
    `expected_head_sha`, then the watch again on the new head; a base change that touches a
    PR file stops for a new review (needs_human), which differs from ADR-1203's automatic
    re-review. Otherwise: "CI green, ready for human merge" with the reason.
  - After a confirmed merge: the remote `fleet/*` branch is deleted, the run-state `shipped`
    is written, then `pr_state.py cleanup` removes the fleet's own worktree
    (`<repo>/.claude/worktrees/fleet-<key>/main`) and local branch; a failure becomes a
    follow-up.
  - An orchestrator PR is watched read-only and reported; the run then stops with
    "orchestrator PR: needs Max" (`stop_gate: "merge"`): no rerun, no fix push, no merge.
  - `result.ci = {verdict, checks: [{name, state, url}], fix_rounds, merged, merge_sha}` on every
    result once the CI step ran; the result reason ends with the CI outcome.
  - Write-back runs before CI (ruling 2045 order); the CI outcome follows in its own write
    (review S6 below).

### Done (review of the PR tail: REQUEST CHANGES)

- B1 (green too early): `ci_watch.py` treats an empty check list as no check, and an empty
  required list falls back to all checks. It returns green only when no check is pending or
  failed, at least one check ran, and the read is at least 90 s after the first call and 60 s
  after the first read (the state file keeps `first_read`). Checks that register late (a
  `ready_for_review` workflow, a draft-skipped one) get time to appear. Each checks read sits
  between two head reads; a head that moves during the read is `head_moved`. `gh pr checks`
  has no per-check sha, so the bracket is how the checks are tied to the head. Each watch has
  its own state file (`ci-<nonce>-p<push>-w<watch>.json`), so the head after update-branch
  and a rerun settle again. `ciStep` never merges when the check list is empty (verdict
  `not_run`).
- S1 (the merge is decided in script): `pr_state.py merge` re-reads the checks itself
  (`--required`, all checks when none is required) right before `gh pr merge`. It refuses
  unless the list is non-empty, every check passed or was skipped, and one passed; the head is
  read again after the checks read. A relayed `green` alone never merges. CI log tails moved
  out of `ci_watch.py`: the new read-only `pr_state.py logs` re-reads the failed checks,
  verifies each run (this repo, this head, this job) and returns the tails for the classifier
  (`infra:ci-logs:w<n>`). The watch agent never sees CI log text.
- S2: the digest-checked gh check's origin is the repo slug; the workspace step stops
  (needs_human) when the relayed `remote_slug` differs from it beyond case or a `.git` suffix
  (it used the probe and went on before). `pr_state.py`
  merge and update read `gh repo view --json owner,nameWithOwner` and refuse a repo that
  resolves to another name (a transfer or rename redirect) or to a work owner, any case.
- S3: a direct merge first (`--<method> --match-head-commit <sha> --delete-branch`); native
  auto-merge with the same flags plus `--auto` only when the direct merge is refused. Then the
  result is `merged: false`, `auto_enabled: true` (`ci.auto_merge_enabled`), and the reason
  says the forge merges later, without the fleet (no cleanup). `merged` is true only when the
  PR is MERGED with its head at the expected sha and a merge commit (a squash makes a new
  commit, so the merge commit is never the head itself).
- S4: the orchestrator scan runs again on the head right before the merge
  (`infra:orch-scan:merge`) and after update-branch (`:u1`); a sign then blocks the merge.
  `orch_scan.py <worktree> <gh> <owner/repo> <pr> <head_sha> <default_branch>` also reads the
  forge's trees of the head and of the default branch (CI file text through the blob API),
  checks that the PR head is `<head_sha>`, and fails closed on a truncated tree, more than 60 CI
  files, or a PR of 100 files or more (`gh pr view --json files` stops at 100).
- S5: tests for the surviving mutants M8 (no IaC halt in ready) and M9 (no head check at the
  merge) in the PR-tail test set (`v600_s4`).
- S6 (ruling 2034.5): one follow-up write-back per run on the final CI outcome (green, merged,
  auto-merge, red report, timeout, not_run and CI needs_human stops), with its own marker
  `fleet:<task>:ci`, heading "Fleet build CI" and labels ending `:ci` (outside the agent cap).
  Same targets and rules as the write-back. It is soft: it never gates the merge and never
  stops the run, and a stop inside it keeps the run's stop gate. A CI-fix round is not final.
  The result carries `ci_write_back`. After an update-branch with overlap, a stop in the
  re-review, stats, ready or CI step also writes it, once (stop code `review` for a review stop).
  Before that point a stop outside the CI step (review, stats, ready) writes no CI line, since
  CI has not run.
- Security review of S6 (MEDIUM): the CI write-back line is built only from fixed, validated
  fields, in this order: verdict, merged (with the merge sha only when it is 40 hex),
  auto-merge, CI-fix rounds, the counts of passed, failed and pending checks, and on a stop
  `stopped: <code>`. A stop is an enum code
  (`ci_timeout`, `ci_red`, `ci_red_cap`, `head_moved`, `merge_blocked`, `orchestrator`, `iac`,
  `review`, `relay`, `other`), never halt text. Check names, urls and error strings from CI
  never reach ledger sections, tracker comments, the PR body or the ledger and comment writers'
  prompts. CI log tails reach the classifier and, JSON-quoted and labelled untrusted with the
  check name and url, the CI-fix coder.
  The `pr_state.py logs` test now also names a real run of this head behind another repo's url
  (the url's repo alone keeps that log out; mutant M5b).
- Mutation tests: M5 (ci_watch.py run url not bound to the repo) and M7 (a scan error alone not
  counted as an IaC sign) survived the PR-tail tests; each now has a test in `v600_s4`.
- S7a (ADR-1215): the stats block is written again at run end (`infra:pr-stats:final`) with a CI
  row (verdict, CI-fix rounds, total CI wait), only when the PR is not merged; on a merged PR
  the gate log says "stats block not refreshed".
- S7b (ADR-1203 close and reopen once to retrigger a missing required check): not built. It
  needs a new mode and detection of a missing required check; left for a later release.
- S8: `ciStep`, `readyStep`, `statsStep` and `orchScan` stop with the no-push text when the repo
  has no checked gh command.
- ADR-1203 addendum (Max): a base change from update-branch that touches PR files no longer
  stops. `pr_state.py update` checks on the forge that the new head's parents are exactly
  [reviewed head, base tip], and that against the base tip it changes only files of the PR
  (`compare <tip>...<new head>`, fail closed); this content check also covers the update with
  no overlap, which is not fetched. The PR file set is the forge's diff `compare
  <base>...<reviewed sha>`, read before the update-branch PUT (a list read after it can already
  hold injected files; 100 files or more, or none, fail closed). A renamed or copied entry
  counts its `previous_filename` too: a source outside the PR set is refused. `pr_state.py fetch` (`infra:pr-fetch:u1`) fetches the new head
  into the fleet worktree, checks the parents again and that its tree is
  `git merge-tree --write-tree <old> <base>` (a forge merge with no extra content), and
  fast-forwards. Then the hasher (`hasher:update:u1`), the hook-surface check on the merged-in
  files (`infra:hook-surface:u1`), the independent review (`role:pr-review:v<n>`), stats,
  ready, the orchestrator scan and the CI watch run on the new head, which becomes the approved
  sha. Any failed check or a parent or tree mismatch stops (needs_human). Update-branch still
  runs once per run. Not as asked: review changes on the update-branch head do not reach the
  coder loop. In a normal run that re-review is round 2, so `MAX_REVIEWS` (2) stops the run
  ("review round 2 requested changes again", `stop_gate: "review"`). A coder round on a forge
  merge commit would run against freeze maps and a scope fence from the old base; it needs its
  own design and tests (Max decides).
- NITs: the resume-at-done gate says `shipped`; check names and urls of unverified checks are
  quoted in gate and stop text; a resume at `written_back` whose PR is MERGED at the approved
  sha (a crash between the merge and the `shipped` run-state; `pr_state.py view`,
  `infra:pr-view:resume`) records `shipped`, runs the cleanup and returns. README: `orch_scan`
  is a heuristic, and `review_post` is reserved (nothing reads it yet). `policy.example.json` is
  strict JSON and cannot carry that note.

## [5.0.10] - 2026-11-11

Fleet 5.0.10 (ledger 2031): the workflow file shrinks from 476186 to under 400000 bytes with no
change in behaviour, so 5.1.0 has room to grow under the 480000-byte budget (ADR-1189).

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.10), then start a NEW session: the workflow
  looks for its own `fleet/5.0.10/scripts` dir.
- A 5.0.9 plan ref and run-state stay valid: nothing sealed changed.

### Changed

- Comments: the per-release history and review-round notes of `build-task-run.js` move, verbatim,
  to `docs/build-task-run-notes.md` (one entry per comment block, keyed by declaration and 5.0.9
  line): 476187 -> 385151 bytes. The workflow keeps a one-line comment where a block's first
  sentence states a rule, plus every section divider and `*_BEGIN` / `*_END` marker. Proof of no
  code change: the old and new workflow minify (esbuild `--minify-whitespace`) to the same bytes,
  and every prompt, schema and model the test suite makes the workflow send is byte-identical.
- Prompt fragments that several prompts repeat are built once: `inputsLine`, `planWorktreeSteps`
  and the constants `INFRA_STEP`, `RUN_EXACT`, `RUN_ONLY`, `RUN_600S`, `COPY_DIGEST`,
  `FAIL_STDERR`, `TASK_DATA` and `BODY_DATA`: 385151 -> 381940 bytes. Every rendered prompt stays
  byte-identical (the snapshot test and a dump of all the suite's agent calls). `pathRecheckPrompt`
  keeps its text inline: a test evaluates that function on its own.

### Added

- `tests/v5010_prompt_snapshot.test.mjs`: for four main scenarios (plan then build, confirm auto,
  the short path, probe) it pins the sha256 of every agent call the workflow makes (label, prompt,
  schema, model, agent type) and the final status. It masks the fleet version, every sha256 and
  every base64 run of 100 or more characters (the sealed plan ref and run-state carry the version),
  so the pins are the same on 5.0.9 and 5.0.10. A change to any prompt the workflow sends now fails a test.

## [5.0.9] - 2026-11-11

Fleet 5.0.9 (ledger 2032): a yaadgaar task with no project in the answer is the session's own,
and the script proves which project that is before it trusts it.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.9), then start a NEW session: the workflow
  looks for its own `fleet/5.0.9/scripts` dir.
- A 5.0.8 plan ref and run-state stay valid: the session project is not sealed. Every run derives
  it again in preflight. A 5.0.8 build that recorded its failed write-back returns that recorded
  result on a re-run; add the entry's `section_text` to the task by hand.

### Fixed

- 2032: run wf_ed820f22-b98 (yadgarhq/iam-db, ledger yadgarhq/docs, 5.0.8) opened the PR and the
  review approved it. The write-back to yaadgaar task #671 then failed with
  `is in project "", not args.project yadgarhq/docs`. A `read_task` answer has no project field
  for a task in the client's own project. The gateway's task view carries no project, and a
  `find_tasks` index row names one only for another project. The read step relayed the absent
  field as `""`, and the script read `""` as a named project.
- An empty or absent project now names no project. That is not a match by itself: no yaadgaar
  tool names the session's project (`list_projects` lists every reachable project and marks none).
- New program `session_project.py` (no args). Preflight runs it in the directory the agent shell
  starts in, which is the session's start directory. It derives the project by the yaadgaar
  client's own rule (yadgar-client `project.rs`): the first `.yadgar/project-id` walking up
  (an empty file falls through), else `remote.origin.url` of the repository root with `insteadOf`
  applied, scheme and host stripped, trailing slashes and one `.git` stripped, lowercased. It
  prints `{project, source, cwd, args, program, digest}`; the script accepts only a
  digest-checked relay and logs the result.
- One rule at every site (intake, the confirm-auto re-read, the write-back read): a named project
  must equal the expected one, as before. No named project: the proven session project must equal
  it. A different proven project is refused and both are named. No proof: intake and the re-read
  stop (needs_human); the write-back entry is `unavailable` and nothing is edited.
- The read, edit and intake prompts say that only a non-empty `project_id` or `project` field
  names a project.

## [5.0.8] - 2026-11-11

Fleet 5.0.8 (ledger 2030): one GitHub identity rule, decided by a program. Every gh call of a run
uses the command that program picked for the repo.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.8), then start a NEW session: the workflow
  looks for its own `fleet/5.0.8/scripts` dir.
- A 5.0.7 plan ref, run-state and `freeze_digest` stay valid: the GitHub command is not sealed and
  is in no digest. Every run computes it again in its workspace step, a resume too. A 5.0.7 build
  stopped at the PR step resumes at the PR when you re-run it with the same `plan_ref`.

### Fixed

- 2030: run wf_aea3186a-4e1 (yadgarhq/iam-db, 5.0.7) passed every gate, committed and pushed,
  then stopped at the PR step (`role`, needs_human). `fleet-pr-opener` used `gh` (the work login)
  and got "GraphQL: must be a collaborator". Each prompt asked the agent to use `gh-personal` only
  when `gh-personal api user --jq .login` equals the repo owner. For an org repo (`yadgarhq/*`)
  the owner is an org, not a login, so the rule picked `gh`.
- New program `gh_identity.py <repo|-> [<owner>/<name> ...]`. For each repo (the checkout's origin,
  read with `git remote get-url origin` as the workspace step reads `remote_slug`, then each slug),
  `gh` runs `gh api repos/<o>/<n> --jq .permissions.push`. Only when `gh` has no push does
  `gh-personal` (if installed) run the same, so a work repo never touches `gh-personal`. The first
  with push is `gh_cmd`. Else `gh` when it can read, else `gh-personal` when it can read (push
  false). Else `gh_cmd` is null. Only exit 0 with stdout exactly `true` or `false` counts; anything
  else is unknown. A command that is absent or cannot start is "not installed" and is not
  retried. Each call has 15 s. Only a clearly transient error (connection, 5xx, timeout text) is
  tried once more.
- The origin is probed only when it is GitHub-hosted: an https URL on github.com, or an ssh URL
  whose host is `github.com` or resolves to it through `ssh -G <host>` (its `hostname` line). A
  path, another host or an unparseable URL gives origin null and no probe.
- The program prints `{origin, repos: {<slug>: {gh_cmd, push, tried}}, args, program, digest}`.
  No token is read, passed or printed. The script checks the digest, the args and an answer for
  every repo asked, and computes the pick again from `tried`.
- The workspace step runs it first (`gh_check`, args `[<repo>]`, Bash timeout 600000 ms) and uses
  its `gh_cmd` for `repo view` and `pr list`. An unusable or missing `gh_check`, or no
  GitHub-hosted origin, never stops the run: it logs a gate line and leaves `gh_cmd` null. When
  the program's origin differs from `remote_slug`, a gate line names both and the probe of the
  program's origin is used.
- A build whose workspace check shows a definite no-push for its repo (every installed candidate
  answered false, none unknown) stops at its start (`role`), before any build step. Plan mode only
  logs a warning. An unknown answer (null, a timeout) logs a gate line and goes on; the PR step
  checks again.
- `gh_cmd` goes to every step that calls GitHub: the push step's `remote_head` read, the
  `fleet-pr-opener` and `pr-review` roles (input `gh_cmd`, used as `<gh>`), intake of a GitHub URL
  (it runs the program on `["-", <o>/<r>]`), and the comment write-back (the list step runs the
  program on the GitHub sources' repos; each post entry carries its `gh_cmd`).
- The PR step stops before any agent (`role`, needs_human) when no command has push access to the
  repo. The stop names what each candidate answered. The review stops before any agent (`review`)
  when no command can read the repo. A GitHub comment with no push-capable command is not posted;
  write-back records it as failed with the reason and makes no agent call (write-back stays soft).
- No prompt or role holds the login-equals-owner rule or a hard-coded `gh-personal` any more.

## [5.0.7] - 2026-11-10

Fleet 5.0.7 (ledger 2020): no relayed program output carries a per-file hash. Every hasher map
goes to disk, and a relay that fails only on its digest is dispatched once more.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.7), then start a NEW session: the workflow
  looks for its own `fleet/5.0.7/scripts` dir.
- Resume digests from 5.0.6 do not match: a `freeze_digest` a 5.0.6 stop returned, and a 5.0.6
  run-state's `maps_digest`, are over the 5.0.6 maps. A 5.0.6 frozen resume is refused ("does not
  match"); a 5.0.6 run-state stops at `resume` ("frozen maps changed"). Re-run the build from the
  plan ref (`/build-task <plan_ref>`).

### Fixed

- 2020: run wf_108c5076-e06 (yadgarhq/iam-db, 5.0.6) failed at `hasher:fp-post:test-judge:r1`:
  the relay agent copied the 19-entry `files` map and the `git` map of 64-hex values and
  mis-copied one, so the digest check failed. 5.0.5 (ADR-1195) had moved only the ignored map to
  disk. Models do not copy many 64-hex values exactly, even few of them.
- `hasher.py` writes every map (`files`, `sections`, `git`, `symlinks`, `ignored`) to
  `<scratch>/hashes/<map>-<sha256 of the file>.json`, with the 5.0.5 symlink anchoring, and relays
  `{count, sha256, file}` per map. `ignored` keeps `settings`. `git` relays `inline`: the values
  the script reads or moves itself (`core.hooksPath`, the run-state refs `fleetref:refs/fleet/*`).
  The shipped programs' sha256 map is relayed as `{count, sha256}` and compared with the
  workflow's own `PROGRAM_SHA256` table; a change stops at `hash` as before, but the stop names the
  scripts dir, not the file (the preflight probe still names files). On the 19-file fixture the
  relay went from 6615 bytes and 71 64-hex values to 1944 bytes and 13 (the summaries, the map
  files' names, the program's self-hash, the programs' map digest and the output digest).
- The script keeps each map as `{"*": "<sha256>/<count>"}` plus the inline keys, so every equality
  use (judge fingerprints, freeze, `mapsDigest`, `freeze_digest`, resume) compares summaries.
  Where a step routes by key, `hash_diff.py` (new, replaces `ignored_diff.py`; 31 programs) runs
  as `infra:hash-diff:<step>`: it reads both states' files for the changed maps only, checks each
  file's bytes against the sha256 in its name, and prints the changed `[map, key, kind]` rows (at
  most 50, with the total and per-map counts), never a map value. The script checks the counts
  against the relayed ones.
- Non-weakening: the writers' ownership check, the judges' fingerprints, the re-freeze and the
  post-coder check route each changed key as 5.0.6 did; tests record the 5.0.6 outcome of one
  changed file, section, git config value and ignored file at each site. A comparison that fails
  (missing or forged file, wrong count, no result) or lists fewer rows than changed is never
  routed: the writers stop at `ownership`, the re-freeze at `hash` (an unrouted key), the
  post-coder check stops at `hash` instead of routing to the coder.
- Roles get names, not hashes: `frozen_tests` is the list of test files; `frozen_config_sections`
  names each frozen map's file, which the coder and the code judge read; `hash_recheck` has one
  row per map summary. The fixers' frozen list is the files map's handle `@<12 hex>`: `format_files.py` reads the keys
  from the file and prints `frozen_changed`. `refreeze_log` entries are `{path, change}`.
- A program relay that fails ONLY on the digest check (status ok, the shipped program, a digest
  the relayed keys do not hash to) is dispatched once more to a fresh agent
  (`<label>:digest-retry`), counted on the agent cap and named in the gate log. Read-only
  programs only (hasher, hash_diff, read_state, verify_since, branch_scan, fleet_scan,
  review_paths, callers, hook_surface, tf_gate, remote_head, precommit_ids, script_check); a
  second miss, or any other contract failure, fails as in 5.0.6.

- 2027: run wf_5cc06208-e0b stopped at test-judge check 4. Criteria with `guards_existing: false`
  mixed new-behaviour examples with refusal or guard examples that already pass on the current
  code (unknown id, soft-deleted record, expired token), and the test judge refuses a test that
  already passes unless `guards_existing` is true. `scope-and-plan` now puts an example that
  already holds in its OWN criterion with `guards_existing: true` and a `spec_quote`;
  `plan-audit` verifies each example of a `guards_existing: false` criterion against the code and
  returns `untestable_criteria` with the finding "split guard examples into a guards_existing=true
  criterion" when one already holds. An example that already holds with no spec line to quote
  is dropped from the criteria and listed under the plan's non-goals or in `dont_care` with a
  one-line reason; the audit accepts that. `ROLE_SHA256` regenerated.

- Review of #55: a comparison that lists no row for a changed map (and no overflow) fails
  closed like any other expansion failure; a hash-diff the agent cap cannot fit stops at `cap`;
  a `format_files` relay whose `frozen_map` is not the frozen map held stops at `hash` (tested).
  The non-weakening table also covers a symlink change and an added and a deleted frozen file.

### Known limits

- No agent types a 64-hex value. `hash_diff.py` takes `<scratch>` and, per map,
  `<map> <old> <new>`: the first 12 hex of each map file's sha256. It resolves each handle to exactly one
  `<scratch>/hashes/<map>-<handle>*.json` (none or two: exit non-zero), checks the file's bytes
  against its name, and prints the full shas (`resolved`) and its `args` inside its digest; the
  script checks both against what it holds ("the program read other map files than the
  summaries name" fails closed). The fixers' frozen map is `@<handle>` the same way;
  `format_files.py` prints the full sha as `frozen_map`, checked by the script (stop_gate
  `hash`). The coder and the code judge still get the map files' full paths, to read; they relay
  nothing from them.
- A read-only program relay whose only fault is that its program ran on other args than the step
  sent (a value mis-typed) is dispatched once more as `<label>:args-retry` (hash_diff, tf_gate,
  remote_head, hook_surface, precommit_ids), on the agent cap and gate-logged; a second one fails
  as before. Writes are never retried. hash-diff runs on the hasher's tier (sonnet), once per
  writer round in real runs (the test files change the `files` map) and on the re-freeze.
- A step that routes by key lists at most 50 changed keys. A writer round or a re-freeze with
  more than 50 changed keys stops (5.0.6 let an all-owned round through).
- The script's own `opts.digest` never reaches the runtime's agent options.

### Follow-ups

- `hashes.git.inline` holds every `refs/fleet/*` ref of the repo (40-hex ids); it grows with the
  number of fleet tasks in the repo. Keep only this task's refs inline and hash the rest.
- Path lists that grow with the diff stay relayed: the hasher's `changed`, `review_paths`,
  `fleet_scan.diff`, `verify_since`, `branch_scan`, `tf_gate.iac_files`, `changed_defs`,
  `format_files` `files`/`changed`/`refused`, `callers`. They carry no 64-hex value; the workflow
  routes on them path by path, so moving them needs a program per check.

## [5.0.6] - 2026-11-10

Fleet 5.0.6 (ledger 2019): build output and caches go to a per-role dir outside the worktree, so
a Rust, Python or Node run no longer stops at the next hasher because a test run rebuilt
`target/` or wrote a cache.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.6), then start a NEW session: the workflow
  looks for its own `fleet/5.0.6/scripts` dir.

### Fixed

- 2019: fleet 5.0.5 compares every ignored file of the worktree at each hasher point. A Rust role
  that runs `cargo test` rebuilds `target/` in the worktree, so every Rust run stopped at the next
  hasher (stop_gate `ownership`, "ignored path written: target/..."). Node build output outside
  `node_modules` (`.turbo/`, `.next/`, `tsconfig.tsbuildinfo`, jest's `coverage/`) hits the same
  class. Python's caches (`__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`) and a
  top-level `.coverage` never did: the hasher leaves them out of the ignored map
  (`IGNORED_CACHE`, `OUTPUT_FILES`); the new vars keep them out of the worktree all the same.
- Max's ruling: the check stays exactly as strict (no exemption, no allowance for `target/`);
  the build output moves out of the worktree. One table, `BUILD_ENV_ROWS` in the workflow, gives
  each tool's env var and its path under the role's own dir
  `<scratch>/build/<nonce>/<key>/`: `CARGO_TARGET_DIR`, `PYTHONPYCACHEPREFIX`, `MYPY_CACHE_DIR`,
  `RUFF_CACHE_DIR`, `COVERAGE_FILE` and `TURBO_CACHE_DIR`. Adding a tool is one row. `TMPDIR` is
  not set: the scratch dir is inside the user's checkout, so git, cargo, pytest and node would find
  that checkout from a temp dir there; `/tmp` is outside the worktree already.
- Every role that builds or tests in the worktree gets these vars in its `test_env`, and the
  same vars as `test_env_prefix`, the exact shell prefix (`env K='v' ... `) it puts in front of
  every build, test or hook command: the test writers (key `w-<criterion>-r<round>`, or
  `w-short-r<round>`; parallel writers never share a dir), the test judge (`tjudge-r<n>`), the
  coder (`coder-r<m>`), the code judge (`cjudge-r<m>`), pr-review (`review-v<k>`) and the sweep
  (`sweep-v<k>`). pr-review and the sweep now get `test_env` with or without a test database.
  The repo's hooks in the commit step (`commit-r<m>`) and the push (`push`, `push-p<n>`) get them
  in their hook env by script (never `PYTEST_ADDOPTS`, as in 5.0.4). The role files that run
  commands say: run every build, test or hook command with exactly that prefix.
- New program `build_dir.py` (31 programs). `reset` deletes `<scratch>/build` (every earlier
  step's dirs, and any a killed run left) and creates each role's dir empty, right before the role
  runs, so a run holds one step's build output at a time (`infra:build-reset:<step>`, counted in the
  agents but not against the cap, like the PATH re-checks; each comes before its role's PATH
  re-check). The paths are predictable, so this is what keeps a role from reading output another
  role or an earlier run left there, such as a planted pyc under the bytecode prefix
  (CPython reads bytecode from `PYTHONPYCACHEPREFIX` when it is set). A symlinked component or
  any failure exits non-zero and stops the run. `clean` deletes `<scratch>/build` at the end of
  every build run that reset a dir (`infra:build-clean`, soft: a failure is logged), and logs the
  bytes it freed.
- The hasher comparison is unchanged. A command run without the prefix writes in the worktree
  and stops the run where 5.0.5 stopped it; the stop text now names the likely cause after the
  last ignored path ("likely cause: a build or test command ran without the fleet build env,
  test_env_prefix, ...").

### Not covered (left in the worktree)

- Tools with no env var for their in-repo output: `.pytest_cache` in a hook run (roles already
  run pytest with `-p no:cacheprovider`; `PYTEST_ADDOPTS` stays unset for hooks, see 5.0.4, and
  `-o cache_dir=` would clobber the repo's own setting), Next.js `.next/`, `tsconfig.tsbuildinfo`,
  jest's `coverageDirectory`, `.eslintcache`, Hypothesis's `.hypothesis/`. Vite's default cache is
  under `node_modules/`, which the hasher skips.
- `GOCACHE` and the npm cache are outside the repo by default and are not set: per role they would
  only cost a cold build or download each time.
- `infra:format-plan` (plan mode) runs the hooks in the worktree without the build vars: it runs
  before the build's first hasher, so its output is part of the baseline and cannot stop a run.
  `infra:format-tests` / `format-code` run the hooks in a scratch checkout outside the worktree.

## [5.0.5] - 2026-11-10

Fleet 5.0.5 (ledger 2018): the hasher relays a digest of the ignored map, never the map, and a
local hook that names a directory freezes that directory instead of stopping every freeze.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.5), then start a NEW session: the workflow
  looks for its own `fleet/5.0.5/scripts` dir.
- A `freeze_digest` or run-state `maps_digest` from 5.0.4 or earlier does not match a 5.0.5 run
  (the ignored map is digested differently); such a resume stops at its digest check. Start the
  build again from its plan ref.

### Fixed

- 2018: build run wf_651d74ec-b3b (yadgarhq/iam-db, fleet 5.0.4) failed at
  `hasher:pre-writers:r1`: `hasher.py` exited 0 with 472 KB of JSON, `hashes.ignored` alone 3157
  entries (Rust's `target/` and `.claude/settings.local.json`). The relay agent cannot copy that
  through StructuredOutput, so the digest check failed. No relayed field may grow with the repo's
  file count now:
  - `hasher.py` takes the run's scratch dir as a fourth argument (absolute, outside the worktree,
    else it exits non-zero), writes the full ignored map to
    `<scratch>/hashes/ignored-<sha256 of the file>.json` and prints
    `ignored: {count, sha256, settings, file}`: the number and the digest of every entry but
    `.claude/settings.local.json`, that file's hash (or null), and the file path. The summary is in
    the program's digest. The workflow checks its shape and that the file is in the run's scratch
    dir (else the step fails), and keeps two keys of the map: `*` (`<sha256>/<count>`) and the
    settings file. Every comparison is the same as in 5.0.4: any change of an ignored entry stops
    the run where it stopped before (writer round: `ownership`; judge: `fingerprint`; post-coder:
    a hash violation; re-freeze: `hash`), and the settings file keeps its 4.0.0 exemption.
  - New program `ignored_diff.py` (30 programs): on such a stop only, it reads the two files,
    checks each against its relayed digest and count, and prints the changed paths (at most 20)
    and their total; the stop text names them ("ignored path written: <path>"). A missing or
    forged file, or a comparison that fails, never reads as "no change": the stop happens anyway
    and its text says the path list is unavailable.
  - The coder's `frozen_config_sections` and the code judge's `hash_recheck` carry `ignored:*`
    instead of one key per ignored file.
  - `hasher.py` exits non-zero when its output is over 64 KiB, naming the largest maps: a clear
    stop instead of a digest mismatch after a cut copy. The `files` and `sections` maps grow with
    the repo's runner-config files and hook directories, not with every file; this cap bounds them.
- 2018: a local hook token that names a directory inside the worktree (`pytest scripts/tests/ -q`,
  with or without the slash) was "unresolvable" (only regular files resolved), a suspicious entry
  that stops every freeze. The hasher now freezes that directory's tree (tracked and
  untracked-not-ignored files), as it freezes the directory of a script a hook names. A directory
  that does not exist, the worktree itself (`.`) or one outside it stays unresolvable. In a
  non-lenient hook the PATH-binary exemption applies to the command token only: an argument
  that names a repo directory is frozen even when a PATH binary has its name (`pytest tests`
  with a `tests` binary). An argument that names no repo path keeps passing as before.
- Lenient hooks (an npm script, an `npx`/`uvx` tool, a Python entry point) keep the 5.0.4
  behaviour exactly: a regular repo file they name is frozen, a directory or any other token
  passes. `npx eslint src` does not freeze `src/`, so a coder change there is no hash violation.
  Known gap, tracked in ledger task 2022: a lenient tool that executes a directory's code is not
  guarded by the freeze.
- Review fixes: the relay-cap exit prints a fixed marker (`FLEET_HASHER_RELAY_CAP:`); the workflow
  maps it to its own stop text with stop_gate `hash` (the sizes only when they have the
  program's exact form). `hasher.py` canonicalises the repo root once (a symlink above or at
  it, such as a symlinked `~/git` or macOS `/tmp`, is allowed), lstats every component from
  `<realpath repo>/.claude` down to the map file (`.claude`, `worktrees`, `fleet-<key>`,
  `scratch`, `hashes`, the file) and exits non-zero on a symlink there; the path the workflow
  expects must resolve to the file written.

### Not changed (decision for Max)

- 5.0.4 sanctions no churn in ignored build output: `target/`, unlike the top-level `build`,
  `dist`, `htmlcov` and `.eggs`, is frozen. A Rust run whose writers or judges run `cargo test`
  rebuilds `target/` and stops at the first hasher after it
  (`ignored path written: target/...`, stop_gate `ownership`). 5.0.5 keeps that; an allowance
  is a separate decision.

## [5.0.4] - 2026-11-10

Fleet 5.0.4 (ledger 2013): a hook entry that names a directory no longer stops every format step,
and Python caches under a hook path are purged before the hook-surface comparison.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.4), then start a NEW session: the workflow
  looks for its own `fleet/5.0.4/scripts` dir.

### Fixed

- 2013: build run wf_839d4753-594 (yadgarhq/iam-db, fleet 5.0.3) stopped at
  `infra:format-tests:r1` with stop_gate `hash`: "hook config, a hook entry or a symlinked path
  differs from HEAD: scripts/tests; no hook was run". The repo's local hook runs
  `pytest scripts/tests/ -q`. `format_files.py` built its tracked set from blob paths only, so a
  directory a hook names was never in it and `differs()` returned "exists": every existing hook
  directory was refused, with or without a cache in it.
- A directory hook path now differs from HEAD when a path under it differs between HEAD and a
  snapshot of the worktree in a temporary index (`git diff-tree HEAD^{tree} <snapshot>`, so no
  `assume-unchanged` or `skip-worktree` bit hides an edit), or any untracked or ignored path is
  under it (`git ls-files --others`, no exclude rules), or a gitlink (mode 160000) is under it at
  HEAD or in the snapshot (git cannot see untracked content inside it). Selected paths are not exempt: a `conftest.py`, a module or a test file under a
  hook directory runs inside the hook, so a writer or coder file there stops the run (stop_gate
  `hash`). A symlinked directory (itself or a parent), or a directory that is now a file,
  differs.
- Before the comparison, `format_files.py` deletes under the directory hook paths only the
  untracked or ignored files under a `__pycache__` or `.pytest_cache` directory and the `*.pyc` /
  `*.pyo` files, then the emptied cache directories. It never deletes a tracked file (git lists
  only untracked ones; a tracked `.pyc` is compared as before), a selected path, or anything
  through a symlink (every path component is lstat'ed; a link is left in place and the
  comparison refuses it), and nothing outside the worktree. Its output adds `purged` (the count)
  and `purged_paths` (the first 50); both are in its digest, and the workflow fails closed when
  either is missing, mistyped or larger than the count allows.
- `infra:format-plan` and the commit step, the two steps that run the hooks in the real worktree,
  run them with `PYTHONDONTWRITEBYTECODE=1`. `PYTEST_ADDOPTS` is not set for hooks: it would
  replace the repo's own value and break a hook that passes `--lf`, `--ff` or `-p cacheprovider`.

## [5.0.3] - 2026-11-10

Fleet 5.0.3 (ledger 2010): a plan doc that holds `mysql://` gets a re-plan finding before the plan
commit. Ledger 2011: an optional `test_db_prefix` in `.fleet-test-db.json`.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.3), then start a NEW session: the workflow
  looks for its own `fleet/5.0.3/scripts` dir.

### Fixed

- 2010: plan run wf_9b66f476-b14 (yadgarhq/iam-db) passed plan-audit after 2 re-plans (53 minutes,
  33 agents), then stopped at `infra:verify-plan-commit` with stop_gate `db`. The committed plan
  held two placeholder DSNs (`mysql://<db>:<pw>@127.0.0.1:<port>/<db>`). The gate (4.0.0) refuses
  any `mysql://` text, any case, placeholders included. No role told the planner.
- The planner role (`scope-and-plan.md`) names the ban and the sanctioned wording: "the
  YADGAR_TEST_DSN URL", or the DSN described in words.
- New program `plan_dsn.py <worktree> <plan path>` (29 programs). The `infra:format-plan` step
  runs it after the repo's hooks, on the bytes the plan commit holds, and relays its output as
  `dsn_check`. It applies the same test as the gate (`plan_files.py`): the lowered bytes hold
  `mysql://`, and a file over 8 MiB holds it unread. A symlink, an absolute path or a path outside
  the worktree exits non-zero (the step fails).
- A hit is a re-plan finding through the existing re-plan rounds, before the plan-audit runs. The
  finding names the lines and never quotes the scheme. With the rounds spent, the run stops
  `needs_human` with stop_gate `db`, before any commit.
- The post-commit gate at `infra:verify-plan-commit` is unchanged (`plan_files.py` is
  byte-identical) and stays the backstop.
- Review nit: the planner role quotes only the scheme name; the inline DSN shape is gone, so a
  planner cannot copy it into the plan.

### Added

- 2011: yadgarhq/iam-db's tests run `DROP DATABASE IF EXISTS iam_db_<x>` and
  `CREATE DATABASE iam_db_<x>`. Each role user had ALL on its own `fleet_*` database only, so they failed with
  ERROR 1044. New optional key `test_db_prefix` in `.fleet-test-db.json` (for example
  `"test_db_prefix":"iam_db_"`). With it, `db_up.py` also grants each role user
  ``ALL PRIVILEGES ON `iam\_db\_%`.*`` (each `_` escaped as `\_`, so the LIKE pattern matches the
  literal prefix only), in the up and the add step. The own-database grant stays.
- The value must match `^[a-z][a-z0-9_]{0,30}_$`, must not start with `fleet_`, and must not be,
  start with, start or LIKE-match `mysql`, `sys`, `information_schema` or `performance_schema`.
  `test_db_decl.py`, the workflow (`dbPrefixProblem`) and `db_up.py` each refuse a bad value; the
  declaration is then refused as a whole (`stop_gate: "db"`). It is the only optional key.
- `db_up.py` takes the prefix as an optional last argument. Without the key the argv, the
  printed keys and the SQL are the same as 5.0.2, byte for byte. A prefix that changes during a
  run stops it. The roles' `test_env` note names the prefix.
- Scope: the grant exists only in the run's own container, published on 127.0.0.1, removed at
  the end of the run (or by its self-expiry). It reaches no other server.

### Tests

- `v503_dsn_precheck.test.mjs`: `plan_dsn.py` in real repos (placeholder and uppercase hits, a
  clean plan, symlink and path escapes refused; its digest equals the workflow's recompute),
  parity with `plan_files.py` on the same bytes, a
  hit routed to a re-plan round with no audit and no commit before it, the spent budget stopping
  at stop_gate `db`, relay and argument mismatches failing closed, the role text, the unchanged
  backstop and the workflow size.
- `v503_db_prefix.test.mjs`: `db_up.py` against a podman stub (the exact SQL for `iam_db_` in
  the up and the add mode, the 5.0.2 SQL without the key, every bad value exits 2 with no podman
  call, every good value accepted), `test_db_decl.py` in a real repo (good and bad values), and the workflow (the prefix in
  both db_up commands and the roles' note, the commands unchanged without it, each bad value
  halting before any role, a prefix change during the run halting).

## [5.0.2] - 2026-11-10

Fleet 5.0.2 (ledgers 2004, 2005, 2006, 2007): four findings of the 5.0.1 release smoke run.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.2), then start a NEW session: the workflow
  looks for its own `fleet/5.0.2/scripts` dir.

### Fixed

- 2006: release smoke plan run wf_00e4b130-011 stopped at `infra:callers` with "the relayed
  occurrences do not match the program's digest". `callers.py` prints `auto_dont_care` and
  `doctest_md`, and the digest check reads them, but the prompt named only `occurrences` and
  `capped`. The agent followed the prompt; the two missing lists read as null. Latent since 4.0.0.
  The build-mode hasher had the same defect: its prompt did not name `scripts`.
- One table, `PROGRAM_KEYS`, now holds the keys of each program (and of each mode of `parked`,
  `hasher` and `plan_ref`). Every digest check reads its keys there (`progKeys`). Every prompt
  builds its "prints {...}" and "Return {...}" lists from the same entry (`printsKeys`,
  `returnKeys`). The verify-plan prompt now names `args` in its printed list too.
- 2005: `format_files.py` prints its own text as `note`, not `reason`. The agent's `reason` no
  longer collides with a digested key.
- 2004: the `infra:park-plan` agent ran a compound Bash call (`mkdir`, `cp`, `if git cat-file ...
then git restore else git rm --cached ...; rm -f ...; fi`), which defeats the allow rules and
  asked Max for permission. `parked.py park <worktree> <plan path> <scratch> <run>` now does the
  status check, the copy, the restore or `rm --cached` and the unlink in Python, with fixed git
  arguments. It follows no symlink and writes only under `<scratch>/parked/<run>/` (a re-park of
  the same run replaces the regular file it left). The prompt forbids any command its steps do not
  give; the findings chunk files are still written with `printf` (see Known). The script reads the
  park outcome from the program's digest-checked output.

### Known

- Other prompts still ask for shell forms that an allow rule may not cover: the findings and
  plan-ref chunk files (`printf ... > <dir>/<i>.b64`), the workspace exclude append
  (`$(git ... rev-parse ...)`), the plan format step (`cd <worktree> && pre-commit run ...`), the
  commit-plan housekeeping (`mkdir -p ... && mv -n ...`), the bytecode purge loop, and the push and
  push-probe output redirect.

### Tests

- `v502_relay_keys.test.mjs`: the real `callers.py` output, cut to the keys the callers prompt
  names, runs through the plan (red on 5.0.1 with the smoke run's stop text); a full plan and
  build whose every program relay holds only the keys its prompt names; a lint that every printed
  and Return list matches a `PROGRAM_KEYS` entry; `format_files` prints `note`; `parked.py park`
  in real git repos (tracked, staged, untracked, another dirty path, clean).
- The harness reads its digest key lists from the workflow's `PROGRAM_KEYS`.

## [5.0.1] - 2026-11-10

Fleet 5.0.1 (ledger 2003): a PATH check relay with `file_sha256` copied into `program` no longer
stops the run.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.1), then start a NEW session: the workflow
  looks for its own `fleet/5.0.1/scripts` dir.

### Fixed

- Run wf_6b4383d3-b45 (plan mode) stopped at preflight with "the PATH check could not complete:
  preflight returned no usable path_check". The relay was the program's output. The agent put
  `file_sha256` next to `program` and also inside `program`. `relayDigestOk` hashed the relayed
  `program` with that extra key, so the digest did not match. Plan and probe mode run the same
  check; the probe that passed got a relay without the extra key.
- `relayDigestOk`, the hasher digest and the changed-definitions digest now read `program` as the
  program printed it (`{name, sha256}`) when its one extra key is `file_sha256` and that value is
  the sibling `file_sha256`. `programProblem` checks the sibling against the shipped program. Any
  other extra key, or another value, still fails the digest.
- The `file_sha256` rule and `relayAs` say that `file_sha256` is a sibling of `program`, never a
  key inside it.
- A PATH check that cannot complete names the failed check (tools, args, path_problems or digest).

### Tests

- `v501_path_relay.test.mjs` runs the real `path_check.py` with a test PATH and feeds its output
  through preflight and every PATH re-check of a plan-mode and a probe-mode run, in both relay
  shapes. It also covers the negative cases: a non-shim tool, a relative PATH entry, a tampered or
  missing tool, other args, another digest, and another key or value inside `program`.

## [5.0.0] - 2026-11-10

Fleet 5.0.0 (ledger 1999): the role prompts ship in the plugin (R1), yadgar and yaadgaar are
never required (R2), and the role prompts are revised (R3). Held-out examples and coverage
follow in 5.1.0, mutation testing in 5.2.0.

### Deploy

- Update the plugin (`/plugin`, update `fleet` to 5.0.0), then start a NEW session: a session
  keeps the workflow it started with, and a 4.x workflow looks for its own `fleet/4.x/scripts`
  dir. Then run the probe mode (`/build-task probe`) once: it checks the scripts, the role files,
  the shared file and the PATH without building.
- No deploy order and no yadgar page writes: the release is the plugin.
- A plan ref sealed by 4.x still builds, with the 5.0.0 role files (its role record is log only).
  Its plan doc has no "Non-goals" section and its criteria no failure-path cases: to get the
  5.0.0 planner and audit rules, re-plan instead of building the old ref.

### Changed (part 3 of 3, R3: the role prompt revision)

- The role files are rewritten for a runtime with no memory server. Removed: the `op read` PAT
  instruction in `pr-review.md` (roles use the `gh` already authenticated and never read a
  secret), every required `recall`/`memorize` call and the `## Yadgar findings` footer, the
  trailing fenced-json output rule (the StructuredOutput tool is the only output channel, with
  `role_file` in it), `CONTRACT` / `fleet-vN` / page-version text, per-version annotations, wiki
  links and decision-record numbers, and the `yadgar/_shared` repo section in `plan-audit.md`
  (which prettier escaped). A memory tool is optional: a role may consult one when present and
  never writes one; roles emit optional `memory_notes`.
- `yadgar_findings` is gone from the role schemas and from `collect`.
- Truthful gates: held-out examples, coverage, mutation and the security scan do not run in
  this release. The coder's "gates that run on your diff (by script)" list, the planner's "the
  workflow runs them against the finished code" and the code judge's coverage/mutant/held-out
  checks are reworded: the code judge lists them under `gates_not_run` by their gate ids and runs
  its fallback checks. The planner still emits `held_out_examples` (5.1 consumes them), and the
  no-special-casing rule stays. The test writer's mutation-augmentation section is marked
  inactive until mutation testing ships.
- Dead output keys removed from the prose: the code judge's `hunk_rulings`, `mutant_rulings`
  and `exemptions` (the script never read them). The writer keeps `red_kind` and
  `failure_excerpt`: the test judge receives them in `writer_outputs`.
- Real inputs documented: the code judge's `hash_recheck`; the coder's `frozen_tests_note` and
  `code_tree`; the intent judge's `brief` and `ledger_task` (not `task_body`/`rulings`).
- One test_cmd/check_cmd allowlist: `roles/_shared/test-cmd-allowlist.md`, pinned by a new
  `SHARED_SHA256` table (`gen.mjs` writes and checks it; `SHARED_COUNT` 1; the Read-tool size
  limits apply). The planner and the plan audit hash and read it as steps 3 and 4 of their prompt
  and return `shared_file: {name, sha256}`, which the script checks (one retry, then a contract
  stop). Preflight pins `roles/_shared` (a real dir, exactly the shared files). The grammar matches
  the script's validators: `-n auto` is refused (the old prose allowed it), `uv run` takes any
  number of `--frozen`, `--no-sync` and `--extra <x>`, and its examples are run through the
  validators by a test.
- Writers and the coder no longer run branch-state checks or `git fetch --prune` (the workspace
  step owns them; parallel writers risked ref-lock collisions).
- Non-fleet modes are split out: the planner's `commit=true`, `advisor`, `measure_first` and
  `perf-lever`, the audit's `writeback=true`, and pr-review's non-fleet modes and k8s/Flux
  essays. `roles/pr-review.md` is fleet mode only (the yadgar page keeps every mode). Sizes
  (characters, before → after): scope-and-plan 34750 → 25119, plan-audit 19636 → 17368,
  pr-review 23540 → 13486, code-judge 17923 → 16293, coder 15954 → 16035, test-writer 13464 →
  12772, test-judge 10787 → 11538, intent-judge 9437 → 9345, pr-opener 8994 → 9168, sweep 7485
  → 7432.
- pr-review: no "≤40 lines / Task list"; no confidence threshold that could hide a `security` or
  `fail_open` finding (an unreproduced one is reported as an `unverified:` nit); CI counts as
  evidence only from `gh api repos/<repo>/commits/<head_sha>/check-runs` (conclusion
  `success`), so a lagging PR head is never read; a fix that needs a file, symbol or dependency
  outside `allowed_additions` is a `nit` marked `needs plan change:`, never blocking.
- Write-back: a ledger write step that finds no tool reports every entry `unavailable` (was
  `failed`), like the read steps.
- `meta.whenToUse` names confirm `"default"`.

- Review of #48 (Max's rulings): every 5.0.0 field the script does not require is optional and
  nullable: `memory_notes` (every role), `follow_ups` (coder) and the preflight's advisory
  `ledger_tools` census (was required, non-null). A model's null there never stops a build.
  `role_file` and `shared_file` stay required (null fits the schema; the script's check refuses
  it on an ok result).
- Review of #48: plan-audit's new 5.0.0 rules are advisory: a missing "Non-goals" section, a
  missing I/O failure path, a missing STRIDE refusal criterion and a `source_quote` that is not
  verbatim are routed findings the planner fixes in the next re-plan round; none changes the
  verdict on its own. An approving audit's advisory findings are written to the gate log
  (`plan-audit advisory finding (approve): ...`); before, the script dropped them. The
  existing gating rules are unchanged.
- Review of #48 (fail closed): a `non_weakening` sweep with a unit whose `shipped_refuses` or
  `new_refuses` is null or missing stops the run `needs_human` at review: "sweep unit <unit> not
  measured (<mutation>)", which closes a gap present since 4.0.3: an unmeasured unit passed as
  proven non-weakening.
- Review of #48: plan-audit gets `brief` (every source body) as an input, the text its
  silent-omission and `source_quote` checks read.
- Review of #48: the code judge's `prior_findings` keep the last judge, review, obligations or
  hook findings across a contract-drift or hash-rejection round (no judge ran) and append that
  round's message, instead of replacing them.
- Review of #48: the allowlist states the pre-commit option order (`--all-files` before
  `--hook-stage`), which the auto command gate requires; cargo and go criteria skip the
  reverse-order run (writer and test judge); the sweep's `shipped_refuses` / `new_refuses` may
  be null when the instrument is broken.
- Review of #48: the probe mode's role-read (`plan-audit`) also hashes and reads
  `_shared/test-cmd-allowlist.md` and returns `shared_file`, which the script checks;
  `probe.role_read.shared_file` reports it.
- The prior-finding rulings are documented in the README: the code judge's `prior still_present:`
  and `prior regressed:` routed findings, pr-review's `checked` entries.

### Added (part 3 of 3)

- `prior_findings` input: the code judge gets the findings that round's coder was sent (`[]` in
  round 1); pr-review gets the previous review round's blocking findings. Both rule each one
  `resolved`, `still_present` or `regressed` with evidence; a finding resolved only by the
  coder's claim is still present. pr-review also gets `allowed_additions`. The sweep gets
  neither.
- The coder's optional `follow_ups: [{summary, path}]`, passed through to the run result's
  `follow_ups` (the last accepted coder result; `[]` when none). Nothing files them.
- Prompt additions: secret redaction in evidence (type, file:line, first 4 characters) in
  pr-review, the code judge and the pr-opener; tests own their data (temp dirs, no fixed ports,
  no shared files or order reliance); flaky/retry markers flagged by both judges; the test judge
  runs each file once in reverse order; the planner's optional per-criterion `source_quote`, a
  "Non-goals" section, failure-path cases (timeout, partial, concurrent) for I/O criteria or a
  `dont_care` reason, and STRIDE refusal criteria at trust boundaries (advisory in the audit); the
  audit rejects silent omission; the code judge's duplicate-helper check.

### Changed (part 2 of 3, R2: yadgar and yaadgaar are never required)

- No MCP server is required. Preflight ends with a ledger tool census: one `ToolSearch` select
  of `mcp__yaadgaar__read_task` and `mcp__yadgar__task_get`, relayed as `ledger_tools` (a list of
  strings). An absent MCP server (not configured or not connected) has none of its names. The
  read tools stand for their servers, because `fleet:judge` cannot see the write tools.
- The census is advisory (review of #47): a relay of `ToolSearch` can miss a tool, so it never
  blocks a ledger path. A malformed census counts as `[]` and is logged.
- New pure `ledgerAdapter(project, sources, tools)`: `yaadgaar`, `yadgar` (never for a
  `yadgarhq/` project), `tracker` (a GitHub, Codeberg or Jira source: the existing marked comment
  is the whole write-back, Max's ruling; no second comment) or `none`. A ledger source keeps its
  ledger path whatever the census says; the census only adds a note to the reason. The result
  carries `ledger_adapter` and `ledger_reason` (also on a resumed build).
- Intake gets `ledger_tools` as a hint and tries the ledger tool itself. Only when `ToolSearch`
  finds none does it record `error: "absent"` in `tried`. A task-id input whose every ledger call
  is `absent` stops: "no task ledger available; give a URL, Jira key or text", with the census
  and the tool this project's ledger needs.
- Write-back always runs the ledger or yaadgaar read step for a sealed ledger source. A read that
  finds no tool returns `unavailable`: nothing written, the entry hands back its `section_text`,
  `ledger_status` is `unavailable`, and the adapter falls back to `tracker` or `none`. A present
  tool that fails at call time stays `failed`. Neither stops the run.
- A legacy ledger source on a `yadgarhq/` project is `failed` in the write-back (as before 5.0.0;
  intake already refuses it).
- The intent judge gets `ledger_task` only through a ledger adapter and never reads tracker
  comments as rulings.
- Max's ruling on #47: a `confirm: "auto"` build whose rulings re-read reports the ledger tool
  absent stops with the no-ledger sentence (fails closed: the current rulings are unknown). Only
  plans that used a ledger can reach this stop; `confirm: "ask"` builds on.
- The result key `yadgar_findings` is renamed `memory_notes` (`[{role, notes}]`, optional, never
  required). Role results may carry `memory_notes` (part 2 still read the old `yadgar_findings`
  too; part 3 removed it). The skill offers to store the notes when the session has a memory
  tool, and shows them otherwise.
- Docs and metadata: README requirements and the ledger adapter section; SKILL.md ledger and
  project wording; `plugin.json` and the marketplace entry drop the `yadgar` keyword and "Role
  prompts load from yadgar". `agents/judge.md` keeps its denylist of yadgar tool names: the
  Claude Code docs document no error for a `disallowedTools` name of an absent server, and do not
  say it is ignored either.

### Changed

- The ten role prompts ship in the plugin as `roles/<role>.md`, pinned by a new `ROLE_SHA256`
  table in the workflow (`gen.mjs` writes it and `--check` checks it, next to
  `PROGRAM_SHA256`). Part 1 copied them from the yadgar pages `agent-prompt-<role>` as of 4.0.3,
  with the `CONTRACT:` line removed; part 3 revised them (see above).
- Same trust model as the shipped programs (Max's ruling on #46): each role prompt is a short
  wrapper with no role text. The role agent first runs `sha256sum -- <roles dir>/<role>.md`,
  then reads the whole file with the Read tool (never `cat`, which the Bash tool cuts near
  30000 characters), and follows it. The prompt ends with a reminder to return `role_file`.
  Every role result carries `role_file: {name, sha256}`; the script checks both against the
  dispatched role and `ROLE_SHA256`. A wrong or missing value is a contract stop (after the
  one contract retry on an ok result; an ok coder whose only problem is `role_file` is asked
  once more; a not-ok coder with no `role_file` stops at `role`).
- `gen.mjs` refuses a role file over 2000 lines, with a line over 2000 characters or over
  40000 characters (what the Read tool returns by default), or whose DISPATCH line is missing
  or names a tier outside `TIERS`.
- A sealed `role_sha256` that differs from the install's pins is logged; the build goes on.
- The role tiers come from a new `ROLE_DISPATCH` table, which `gen.mjs` writes from each file's
  first `DISPATCH:` line.
- The preflight probe also pins the sibling `roles` dir: its own realpath, no symlink, exactly
  the ten regular files, each at its `ROLE_SHA256` pin. No new program and no new agent: a happy
  run dispatches what 4.0.3 dispatched (plan 17, build 50).
- No prompt calls `agent_prompt_get`.
- Removed: `ROLE_PROJECT`, `EXPECTED_VERSIONS`, `CONTRACT` and its checks, the role-table cache
  in the plan ref and `preflight:roles`, and `role_version` / `role_contract` in the role
  schemas. There is no deploy order: a release is the plugin.
- The plan ref's `history.preflight` is `{fleet_version, role_sha256}`, log only. A 4.x plan
  ref still builds (its record's maps are ignored; `branch_scan.py` accepts it too).
  `fresh_preflight` is accepted and changes nothing. The result has `role_sha256` in place of
  `role_versions`.

### Added

- `mode: "probe"` (`/build-task probe`): the preflight only on a given repo (scripts and roles
  dirs and the sha256 of every file in them, PATH check), then one haiku role-read agent that
  hashes and reads `plan-audit.md` as a role does and returns `role_file`, checked by the
  script. It returns the table and stops.

## [4.0.3] - 2026-11-10

### Fixed

- Plan runs stopped at preflight (ledger 1998, run wf_d6901710-32d) with:
  `role scope-and-plan version missing in preflight (frozen minimum 29)`.
  The preflight agent returned `versions` as strings (`"29"`). `roleTableProblem` reads
  `typeof got === "number"`, and `PREFLIGHT_SCHEMA` typed `versions` as a bare object, so the
  schema let the strings through. 4.0.1 returned numbers for the same step: model variance.
- The same class was open in other places: a value the script checks by type (`typeof`,
  `Array.isArray`, `Number.isInteger`, `=== true`, a regex test, a digest over the relayed
  value) that comes through a schema path with no type. Each one is now typed:
  - `PREFLIGHT_SCHEMA`: `versions`, `dispatch` and `contract` require every role as a key
    (built from `ROLES`), with `integer|null` and `string|null` values. The prompt names the
    keys and asks for JSON integers.
  - New `PROGRAM_OUT` table: the type of every key each shipped program prints, at every
    depth. `programSchema` adds it at each slot of the per-call schema (top level: null
    allowed for a failed step). Before, many relayed keys had no type, such
    as `path_check.tools`, `branch_scan.commits/refs`, `callers.occurrences`,
    `changed_defs.defs`, `script_check.checks`, `db_up.port/users/expiry` and the nested
    `plan_files`, `plan_ref`, `remote_url_check`, `sweep`, `up`, `down` slots.
  - `scope-and-plan` `test_cmd.env`: values typed string.
  - `fleet-test-writer` `tests[]`: still a string or an object; an object's `covers`
    (the short-path split key) and its other page keys are typed.
  - `gate-change-nonweakening-sweep` `units[]`: the page's keys typed
    (`shipped_refuses`, `new_refuses` boolean).
  - At each slot, the program's type is merged into the base schema's property. The base
    keeps its typed keys and item requirements (`commits_since[]` sha and subject, `defs[]`
    name, at and end, `commits[].ref_content`). A base requirement for a key the program does
    not print is dropped (`fleet_scan` commits have no subject).
- The `remote_head` `head` field now accepts null (origin has no such branch). 4.0.2 refused
  it: the shared schema typed `head` as a string.
- Fields the script never reads accept null where the role page allows no value:
  `fleet-test-writer` `tests[].red_kind` and `failure_excerpt` (a `guards_existing` test has
  no failure), and the sweep's `units[].shipped_refuses` and `new_refuses` (a broken
  instrument has no measured verdict). `covers` stays a string.
- No check is loosened: a string version that reaches the script still stops the run.

### Changed

- New test `v403_schema_types.test.mjs`: it discovers every type-sensitive read in the
  workflow and requires an entry for each in a table, either the schema path the value comes
  through (which must have the read's type) or "parsed" with the reason. A new read with no
  entry fails the test, and so does a new read that repeats an existing key (each entry
  holds its number of occurrences). It also checks `PROGRAM_OUT` against the programs' digest keys, the
  per-call schemas, and every happy-run result against its schema with a small validator.
- The test `test_db_decl` `decl` stays an untyped object: it is the repo's own file, and
  `testDbDeclProblem` gives the stop text for a wrong one.

## [4.0.2] - 2026-11-09

### Fixed

- Plan runs stopped at `infra:branch-scan` (ledger 1997, run wf_87a99806-757) with:
  `did not run the shipped program branch_scan (its file's sha256sum line reads null, ...)`.
  The agent ran the program correctly but returned no `file_sha256`. The prompt ended with an explicit
  `Return {...}` list that did not name `file_sha256`, and the agent followed that list instead of
  the appended rule. The same conflict was in every prompt that runs a shipped program, top level
  and nested (`test_db`, `plan_hash`, `plan_hash_head`, `plan_files`, `plan_ref`, `path_check`,
  `remote_url_check`, `findings_write`, `sweep`, `up`, `down`). 4.0.0 had the same bug.

### Changed

- New `PROGRAM_SLOTS` table: for each program-running step label, where each shipped program's
  output goes in the result (top level or a key). One table feeds both:
  - the schema the agent gets: a per-call copy that requires `program` and `file_sha256` at every
    slot (`file_sha256` a string; nullable at the top level only, for a failed step);
  - the rule text appended to the prompt, which now names each slot.
- Every explicit `Return {...}` list and every nested relay sentence names `file_sha256`. Word
  counts that a third key contradicts ("both values", "all four", "all six") are gone.
- A prompt counts as running a program only when it holds a command that `progCmd` (or the
  preflight builder) recorded through `emitProg`. Text that merely quotes such a command (the
  task input, a tldr) adds no slot. A step with no `PROGRAM_SLOTS` entry runs no program. A
  program step whose prompt runs a program its entry does not place stops the run (`contract`).
  The PATH re-check and db-down calls, which call `agent()` directly, go through the same path.
- The check does not change: a missing or wrong `file_sha256` still stops the step.
- The preflight prompt names the scripts directory version from `FLEET_VERSION` (it said 4.0.0).

## [4.0.1] - 2026-11-09

### Fixed

- The workflow did not register (ledger 1996). `/build-task` failed with
  `Workflow "fleet:build-task-run" not found`. Claude Code skips a plugin workflow file over
  524288 bytes and logs only a warning. The 4.0.0 `workflows/build-task-run.js` was 573925 bytes.
  It is now 395711 bytes.

### Changed

- `scripts/*.py` are the source of truth for the 28 shipped programs. The workflow no longer
  embeds the program text (the 28 `*_PY` constants and their markers are gone). It holds a
  `PROGRAM_SHA256` table with the sha256 of each file's exact bytes. The runtime check does not
  change: the relayed `program.sha256` and the `sha256sum` line of the file must both equal the
  table entry.
- `scripts/gen.mjs` now reads `scripts/*.py` and writes the table between the
  `PROGRAM_SHA256_BEGIN` and `PROGRAM_SHA256_END` markers. `gen.mjs --check` fails when the table
  and the files differ, or when the count is not 28. `--scripts <dir>` and `--workflow <file>`
  replace `--out <dir>`.
- `scripts_dir` is now `$HOME/.claude/plugins/cache/<marketplace>/fleet/4.0.1/scripts`
  (`FLEET_VERSION`).
- A new test keeps every `plugins/*/workflows/*.js` at 480000 bytes or less.
- The contract marker stays `fleet-v4`. No role page changes.

## [4.0.0] - 2026-11-09

Fleet 4.0.0 (ledger 1980–1993), built in streams on the integration branch `feat/fleet-4.0.0`. The
contract marker moves to `fleet-v4`; see "Deploy order" below before installing. Each stream adds
its notes to this entry.

### S1: test harness

- The shared scenario-test harness moves to `tests/harness.mjs`. Test files import it. No test
  behaviour changes.

### S1: programs ship as files (ledger 1993)

- Every embedded Python program ships as `scripts/<name>.py`, 28 in all in 4.0.0 (22 from S1; S3,
  S4 and S5 add the rest). The bytes are the JS
  constant plus a newline. The constants stay the source of truth. `scripts/gen.mjs` writes the
  files, and `gen.mjs --check` fails on a changed, missing or extra file.
- Agents run `python3 -I <scripts_dir>/<name>.py <args>`. No prompt pastes a program with
  `python3 -I -c` or a `<<'FLEET_` heredoc.
- Each program prints `program: {name, sha256}` inside its digest. The sha256 is of its own file.
  The script compares both with the constant it holds. A re-typed program, a stale plugin or a
  wrong directory stops the step with "did not run the shipped program <name>".
- The first agent of every run (preflight) finds `scripts_dir` with
  `ls -d "$HOME"/.claude/plugins/cache/*/fleet/4.0.0/scripts`. The script needs exactly one hit of
  the shape `<...>/fleet/4.0.0/scripts`, with no `.`, `..` or empty segment. The same agent then
  runs `path_check.py` from it, and the self-hash proves the directory. It is never cached and
  never sealed.
- The plan ref and the run-state travel as base64 chunks of at most 4000 characters, each with its
  sha256. `plan_ref_write.py` and `state_write.py` check every chunk, exit 3 with
  `{"bad_chunks": [...]}` and write nothing on a bad one. The agent rewrites only those chunks, at
  most 2 times.
- `infra:commit-plan` commits and writes the ref, and is never retried. The new read-only step
  `infra:verify-plan-commit` runs `plan_files.py`, `plan_hash.py` and `plan_ref.py`. It retries
  once on a relay or digest problem. Two failures stop the run with `stop_gate: "commit"` and
  return the plan_ref marked `plan_ref_verified: false`. A wrong file set, plan hash or ref stops
  at once.
- `plan_hash.py` prints JSON `{plan_sha256, program}`.

### S1: shipped programs are a tamper surface, so it is watched (security review)

- `scripts_dir` must be exactly `$HOME/.claude/plugins/cache/<marketplace>/fleet/4.0.0/scripts`.
  Its `realpath -e` must be itself, so no path component is a symlink, and `[ -L ]` must be false.
  The preflight probe also runs `sha256sum` on every `scripts/*.py`. Each must be its constant's
  sha256, and no other program may be there.
- Every hasher run (each fingerprint before and after the writers, the coder and every judge, and
  the freeze) prints the sha256 of every program in its own directory inside its digest. A
  mismatch stops the run with `needs_human` and `stop_gate: "hash"`, naming the file. The hasher
  filters to `.py` files before it caps the count at 200, so other files cannot push a program out.
  More than 200 programs give a sentinel that the script refuses. Every program must be present,
  and an extra `.py` file is refused.
- Every program step runs `sha256sum -- <file> && python3 -I <file> ...` in one Bash call. The
  script requires the relayed `file_sha256` and the program's self-hash to both equal the
  constant's sha256.
- Residual: all three observations are relayed by an agent. Per step, the trust level equals the
  old inline `python3 -I -c` relay, which ADR-1152 accepts: it catches relay loss and a stale or
  re-typed program, not a forging agent. Across steps it adds tamper detection: a file that any
  role changes in the plugin cache shows up at the next fingerprint, in a step separate from the
  program that ran.

### S2: new role output keys (ledger 1980, 1989, 1991)

- `scope-and-plan` returns `change_kind` (`bug_fix`, `feature`, `refactor` or `chore`). It is
  required on `ok`. A missing key or an unknown value is contract drift.
- `criteria[].test_args` is an optional string in the planner schema.
- `fleet-intent-judge` returns `classification: {change_kind, new_behaviour, quote}`. Each verdict
  is `approve` or `refuse`. The key is required on `ok`.
- The caller grep relay schema carries `auto_dont_care` and `doctest_md`.

### S2: role output contract at the schema; one retry on drift (ledger 1984)

- Each role schema lists every `REQUIRED_ON_OK` key in `required`, on every status. The schema
  widens the type (and the enum) of each such key with `null`. A `needs_human` or `failed` result
  sets each key it has no value for to null. The shared type constants stay unchanged.
- On `ok`, the script checks each required value against the frozen type. `null` passes only where
  the frozen type allows it. Every JSON type is checked now, so `est_diff_lines: null`,
  `change_kind: null` or `plan_path: null` is contract drift. Before, only array, object and
  boolean were checked.
- An `ok` result with drift (a missing key, a wrong type or value, an unknown verdict) is sent
  back to the same role once, after a fresh PATH re-check. The prompt quotes the drift: "Your
  previous result was refused: <drift>. Return the whole object again." The retry counts toward
  the agent cap, and the gate log reads "<role>: contract drift (<detail>); retried once". A
  second drift stops the run with `stop_gate: "contract"`, as before.
- A judge retries inside its fingerprint bracket, so a judge that changes the worktree is still
  reported before its drift. Only a drifting test writer retries, after the parallel round.
- A version or contract marker mismatch never retries.
- `fleet-coder` is never re-run. Its drift on `ok` becomes the one `fix_code` finding of the next
  code round, bounded by `MAX_CODE_ROUNDS`. A hash violation is still reported first.
- Not probed: no workflow probe ran in this stream. The workflow docs say the StructuredOutput
  tool validates the schema and the model retries on a mismatch. The script-side retry and the
  strict type check work either way.

### S2: the plan ref seals project (ledger 1992)

- The sealed plan ref holds `project`: `args.project` of the plan run, or null. A re-plan seals
  the build's project.
- A build without `args.project` uses the sealed project for the ledger checks, the brief re-read
  and the write-back. The gate log says "project <p> from the sealed plan ref".
- A build whose `args.project` differs from the sealed one stops with "project mismatch".
- A ref sealed before 4.0.0 has no `project`. Such a build uses `args.project` alone, as in 3.1.3.
- `plan_facts` also seals `change_kind` and `new_behaviour`, null in an older ref.
- `history.preflight` is optional. When present it is an object with a string `fleet_version` and
  the maps `versions`, `dispatch` and `contract`, each keyed by role. Any other shape is a changed
  ref.
- `branch_scan.py` makes the same two checks (the `project` shape and the `history.preflight`
  shape), so its `ref_ok` still agrees with `planRefProblem`.

### S2: contract marker fleet-v4 and the deploy order (D1)

- `CONTRACT` is `fleet-v4`. All ten role pages bump once. The minimum versions are scope-and-plan
  29, plan-audit 17, fleet-test-writer 11, fleet-test-judge 11, fleet-coder 18, fleet-code-judge 16,
  fleet-pr-opener 11, fleet-intent-judge 3, pr-review 19 and gate-change-nonweakening-sweep 6.
- Why a marker bump and not additive keys: 3.1.3 keeps unknown criterion keys and its role schemas
  allow extra properties. A 3.1.3 role would run a v29 planner's `criteria[].test_args` unvalidated.
- A page below its pin stops preflight with "see CHANGELOG 4.0.0 deploy order".
- Tests use `CONTRACT_LINE` from `tests/harness.mjs`, never a literal marker.

#### Deploy order

1. Write the ten role pages (project m-agahi/yadgar) in place, one write each, with
   `CONTRACT: fleet-v4`. From then until step 2, a 3.1.3 install stops every run in preflight with
   `role <r> contract fleet-v4 != fleet-v3` and the reload hint. No 3.1.3 role runs against a v4
   page.
2. Release fleet 4.0.0. A 4.0.0 install with v3 pages stops the same way.
3. Plan refs sealed by 3.1.3 stay loadable: the seal does not hold the marker. They have no
   `project` and no `test_args`, so the 3.1.3 behaviour applies.

### S2: brief schema in the docs (ledger 1982)

- The README states the brief source shape as `{kind, ref, url, body, id, project}`, with `kind`
  `yaadgaar` included. The intake schema already had these keys in 3.1.3; the role pages carry the
  same text.

### S4: cargo and go targeting with test_args (ledger 1980)

- The cargo allowlist gains `--test <name>`, `-p <crate>` and `--package <crate>` (names
  `[A-Za-z][A-Za-z0-9_-]{0,63}`), and `--exact` after `--`. `--manifest-path`, `--config`, `-Z`,
  `--target-dir`, any path and `<paths>` stay refused.
- `go test` refuses `<paths>`: cargo and go target a criterion with `test_args`.
- New optional `criteria[].test_args`, for cargo and go only, and only when `test_cmd.command` has
  no `<paths>`. `command + " " + test_args` must pass the whole test_cmd allowlist, at plan time
  and again when build mode loads the sealed ref. A refused value stops the run with
  `stop_gate: "commands"`. `make test` takes no `test_args`.
- `commands` lists one more `test_cmd` entry per criterion with `test_args`, holding the whole
  command verbatim (`id` is the criterion id).
- New constant `FENCED_FILES` (empty): a repo path in it is outside the scope fence. Stream S5
  fills it.

### S4: caller-grep noise (ledger 1989, ADR-1185)

- `callers.py` also prints `auto_dont_care` (per symbol, the hits in doc and lock files) and
  `doctest_md` (doc files collected as doctests), both inside its digest.
- Auto `dont_care` covers only `.md`, `.rst`, `.adoc`, `CHANGELOG*` and `LICENSE*` notes (by a
  fixed name pattern: `changelog_gen.py` is code), and the lock files `Cargo.lock`, `uv.lock`,
  `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Gemfile.lock`, `go.sum`.
  `.txt`, `.csv`, `.svg` and every config or manifest file stay planner-mapped.
- A doc stays mapped when a pytest config or `conftest.py` names `--doctest-glob` or
  `doctest_optionflags` (then every doc stays mapped), or when a tracked `.rs` file
  `include_str!`s a file of its basename. Detection is by grep, so it is best effort.
- A hit is auto-mapped only when the program lists it AND the script's own file list agrees. A
  program list the script refuses stops the run. The auto-mapped hits join the sealed
  `changed_symbols` as `dont_care: "auto: non-code file"`, and plan-audit gets them as
  `caller_check.auto_dont_care`.

### S4: re-plan rounds in every confirm mode (ledger 1983)

- Every confirm mode gets up to 2 re-plan rounds (`MAX_AUDIT_ROUNDS`), labelled `:audit-fix` and
  `:audit-fix-2`. The script-side refusals (a confusable character, the caller map, the grep
  diff) and the plan-audit refusals count toward the same 2 rounds. After the last round the run
  stops with "(after 2 re-plan rounds)". A code-judge `plan_wrong` re-plan gets no extra rounds.
- `prior_round` accumulates over all earlier rounds: every finding, tagged with its `round`; the
  union of the symbols; the last map; `round0` (`change_kind`, `new_behaviour` and the criteria of
  round 0, unchanged); and `criteria_by_round`. The planner and plan-audit both get it. It is
  never sealed and never reaches a judge.
- A round is `relaxed` when, against round 0, `change_kind` moved to `bug_fix`,
  `new_behaviour` moved from true to false, a criterion is gone, or a criterion text got shorter
  with no finding naming it. A `prior_round` without `round0` counts as relaxed (fail closed). A
  relaxed run never reaches the auto gates: under `default` it asks with
  `confirm_reason: "re-plan relaxed: ..."`; under `auto` it stops `needs_human` with
  `failed_check: "intent"` after the plan commit, so Max can rule on the plan.

### S4: confirm `default` (ledger 1991, ADR-1186)

- `confirm` takes `ask`, `auto` or `default`. With no value the workflow still asks.
- Under `default`, after plan-audit approves, the auto gates (G1 intent judge, G2 commands, G3
  scope fence) run only when the planner declared `change_kind: bug_fix` and
  `new_behaviour: false`, no planned path is an IaC path, no re-plan relaxed round 0, no parked
  prior was unreadable (review fix), and a task id input carries `project`. Otherwise the result is `awaiting_confirmation` with
  `confirm_reason`. A failed gate is `needs_human`, as under `auto`; the run never falls back to
  asking. Build mode with `default` re-runs no gate (the human confirmed).
- The two declared values are claims from untrusted task text, not a boundary. The boundary stays
  G2, G3, the IaC push stop, the hook-surface gate and the draft PR with review.
- `plan_facts` seals `change_kind` and `new_behaviour`. The intent judge gets both and must return
  `classification` with both values `approve` and a non-empty `quote`. G1 fails on a missing
  object, a missing or non-`approve` value, or an empty quote, in every confirm mode.
- `isShortPath(plan_facts)` (`est_diff_lines` < 20 and `new_behaviour` false) and
  `MAX_SHORT_TEST_ROUNDS = 2` select the short path, which S5 turns on (see "S5: the short path
  is on").
- SKILL.md passes `confirm: "default"` unless the user named a mode, shows `confirm_reason`, and
  explains `ledger_source`.

### S4: parked draft and findings as planner inputs (ledger 1986)

- New shipped program `parked.py` (23 in all). `write` puts `parked/<run>/findings.json` from
  checked base64 chunks (exit 3 with `bad_chunks`, nothing written). `read` prints the newest
  `parked/<run>/` folder newer than the last plan commit, in chunks of at most 1000 characters,
  inside its digest; `parked/used/` and symlinks are skipped.
- `branch_scan.py` prints `plan_tip_time`, the committer time of HEAD (the newest plan commit:
  plan mode stops on any build commit first), inside its digest. The script passes that value to
  the reader, never an agent-typed one.
- The park step also writes `findings.json`: the stop reason, every refused round
  (`{round, findings, criteria, change_kind, new_behaviour}`) and the carried symbols.
- New read-only step `infra:load-parked` after the branch scan. The draft goes to the planner as
  `prior_draft: {run, plan_path, text}`, the findings as `prior_round` (round 0 from the parked
  run, so the relax check spans runs; no round 0 counts as relaxed). Neither is a brief source,
  neither is sealed, and no judge gets them; plan-audit gets `prior_round`. A digest, program,
  argument or shape problem ignores the parked data with the gate line "parked draft ignored".
  The review made that fail closed outside `ask`; see "Whole-branch review fixes" below.
- After a plan commit that used a parked folder, the commit step moves it to `parked/used/`.
- Mutant tests: every S4 check was hand-mutated; each mutant fails a test, except one equivalent
  mutant (the symbol union across rounds is implied by the per-round keep-every-symbol stop).
- A contract-drift retry (`<label>:retry`) is not a re-plan round: a test proves round 2 is still
  reached after a retry in round 0 or in a round. The test harness repeats the round-0 stub for
  an unscripted round step, also for an unscripted retry inside a round.

### S3: infra model tiers (ledger 1990)

- `INFRA_TIER` maps each infra agent label prefix to a model. The first matching prefix wins. A
  label with no entry stops the run with `failed`; there is no default tier.
- haiku: every `infra:path-check:*`, `preflight`, `infra:branch-scan`,
  `infra:stage-plan`, `infra:verify-plan*`, `infra:read-state`, `infra:callers*`,
  `infra:check-scripts*`, `infra:review-paths*`, `infra:remote-head*`,
  `infra:load-parked`, and the plan's test-DB steps `infra:db-up`, `infra:db-down`,
  `infra:db-sweep`. These are read-only steps that a program digest checks, plus the DB setup.
- sonnet: `workspace` and `infra:precommit-ids*` (moved from haiku by the review, see below),
  `intake*`, `hasher:*`, `infra:load-ref*`, `infra:commit-plan*`, `infra:park-plan`
  (base64 chunks), `infra:format-*`, `infra:commit:*`, `infra:push*` (the push and its classifier),
  `infra:tf-gate*`, `infra:hook-surface*`, `infra:changed-defs*`, `infra:replan-*`,
  `infra:state:*`, and the labels the plan did not name: `infra:fleet-scan*`,
  `infra:purge-bytecode*`, `infra:review-cleanup*`, ledger, yaadgaar and comment steps.
- Every PATH re-check is still its own agent, right before each step that runs repo code, with a
  token per check. Only the model changes. A haiku check with no result, a not-ok status, or an
  output that is not the program's own for its token (program, shape, args or digest) runs once
  more as `infra:path-check:<site>:relay-retry` on sonnet, with a new token. A second failure
  stops at `iac` as before. A finding in a sound output (a tool that is not a shim, a PATH
  problem) stops at once, with no retry.
- The other haiku steps have no sonnet retry: a relay problem there stops the run as before.

### S3: the fleet's own settings.local.json in the fingerprint (ledger 1988)

- `fleetOwnFile(k, after, wt)` exempts one change only: the key `.claude/settings.local.json`,
  exactly, in the `ignored` map, when its hash after the step is the sha256 of the exact bytes the
  workspace step writes for that worktree (`settingsFor(wt)`). Any other path, any other map,
  other bytes (one added newline is enough), another worktree's bytes, or the file removed still
  stop the run. The maps and the digests keep the key.
- It applies to the judge fingerprint (`judged`), the writer-round ownership check, the
  test-approval-to-freeze compare, the re-freeze check and the code-round hash check. The code
  judge's `hash_recheck` does not list the exempt change either.
- Diagnostic: a stop on that file now says
  `(not the fleet's own settings: before <sha|absent>, after <sha|absent>, the fleet's own <sha>; the harness or a role rewrote it)`.
  If the harness rewrote the file, the exemption does not fire; the stop names the cause.

### S3: push-access probe in plan mode (ledger 1985)

- Plan mode only, right after the workspace step and before the planner: a PATH re-check
  `infra:path-check:push-probe`, then `infra:push-probe` (sonnet) runs
  `timeout 120 git -C <main_worktree> push --dry-run --porcelain origin <base_ref>:refs/heads/<branch>`.
  The dry run sends nothing and creates no ref, but it runs the repo's pre-push hook. The prompt
  adds no option, sets no config and never skips a hook.
- New shipped program `push_probe.py` (24 in all) classifies the output. `ok`, `hook_rejected`
  (git reached the remote before the hook declined), `non_ff` and `fetch_first` (a porcelain
  `[rejected]` line: the remote branch exists) are access ok.
- An auth line is `denied`: the run stops with `needs_human` before any role runs, and the reason
  quotes the line. The auth lines match one of these:
  - `Permission to .* denied`
  - `Authentication failed`
  - `Could not read from remote repository`
  - `Repository not found`
- A timeout (exit 124) or anything else logs "push access unknown" and the run goes on; the real
  push is still gated later.
- The probe is advisory: a relay that is not the program's own (program, digest, or args not
  equal to its exit code) is "push access unknown", never a stop and never an access verdict.
- Build mode runs no probe.

### S3: preflight cache (ledger 1990)

- Plan mode seals the role table it loaded in the plan ref as
  `history.preflight = {fleet_version, versions, dispatch, contract}` (the raw DISPATCH and
  CONTRACT lines, by role). `scripts_dir` and the PATH check are never sealed. The caller's
  `cumulative` keeps the counts only.
- A build's first agent is still `preflight` (haiku). It runs the full scripts directory probe
  (`scripts_probe`, `scripts_dir`, the `path_check.py` run with its `file_sha256`) through the same
  checks, and the PATH check, every time. It loads no role page.
- After `infra:load-ref`, before any role: a record that this fleet version sealed and that passes
  the same frozen checks as a page load (EXPECTED_VERSIONS minimum, the `fleet-v4` marker, a
  usable DISPATCH line for every role) is the run's role table. No role page is loaded.
- A record of another fleet version (3.1.3), no record, or a record that fails a check: the gate
  line "the sealed role table is not usable", and `preflight:roles` (haiku) loads the pages, with
  every check of a fresh preflight (reachable, none missing, frozen checks).
- `fresh_preflight: true` (build mode, a boolean; anything else stops before any agent): the first
  agent loads the pages as in 3.1.3.
- A page bumped after the plan shows at the first role call (the runner's version or marker
  differs). The stop then says "re-run build with fresh_preflight: true", and the skill does that
  once.
- A confirm-auto plan run builds with the table it loaded: no second load.
- A build-mode re-plan (`plan_wrong`) seals no record. That fails safe: the next build loads the
  pages.
- Agent counts on the happy path (confirm ask): plan 15 -> 17 (the push probe and its PATH
  re-check), build 49 -> 49 (the first agent no longer loads pages). A build with no usable record
  dispatches 50. The saving is in model cost and page loads, not in agent count.

### S5: the short path is on (ledger 1991)

- A plan with `est_diff_lines` < 20 and `new_behaviour: false` (from the sealed plan facts) takes
  the short path: `path: "short"`. One test writer, `role:fleet-test-writer:short:r<n>`, gets every
  pending criterion with its own test files. Every gate still runs: plan-audit, the test judge,
  the freeze, the code judge, the IaC push stop, the hook gate and the review.
- The writer starts each `tests[].covers` with `<criterion id>:`. The script splits the tests per
  criterion by that exact prefix. A prefix that names no pending criterion (`AC10:` is not `AC1:`),
  a test with no `covers` string, or a reported file outside every pending criterion's test
  files stops the run with `stop_gate: "ownership"`. Each criterion's writer output holds only its
  own tests and the reported files among its own test files; the test judge gets them per
  criterion. The per-file ownership check after the writers is unchanged.
- At most `MAX_SHORT_TEST_ROUNDS` (2) test rounds. A revise round rewrites only the routed
  criteria, again with one writer.
- A drifting short-path writer retries once as `role:fleet-test-writer:short:r<n>:retry`, after the
  round, as on the full path.

### S5: frozen resume with a caller-held digest (ledger 1987)

- Each freeze writes `refs/fleet/<task id>/freeze`, a local ref to the freeze tree object
  (`update-ref` with hooks off, step `infra:freeze-ref:f<n>`). No commit object is made. The
  script checks the ref lands on the freeze tree and keeps it in the frozen maps, so a role that
  moves it is a hash violation.
- `freeze_digest` = sha256 of canonical `{ref_sha256, tree, mapsDigest}`: the plan ref's sha256,
  the freeze tree and the digest of the frozen hasher maps. After a fix_tests re-freeze the object
  also holds `refrozen: true` (review fix). Every `needs_human` or `failed` result after a freeze
  returns it, with the `plan_ref`.
- New build arg `freeze_digest` (64 hex; build mode only; another shape stops before any agent).
  The skill passes it back unchanged. With it, the workspace step lets the frozen worktree's
  uncommitted paths through, the bytecode is purged, and `hasher:resume-frozen` reads the
  worktree. The script recomputes the digest from that hasher output and requires HEAD = the plan
  commit, the freeze ref present, the worktree tree = the freeze ref's tree, and the digest equal
  to the arg. The build then resumes at the coder with `resumed_at: "frozen"`: no test writer and
  no test judge runs again. Any mismatch stops with `stop_gate: "resume"`.
- A build that stopped after the first freeze and before the coder changed anything resumes at
  the coder with `freeze_digest`. A coder stop with edits in the worktree still halts with
  needs_human: its tree is not the freeze tree, so a human cleans or stashes the worktree.
- A build that stopped after a fix_tests re-freeze does not resume, even on an untouched
  re-freeze tree: the resume halts with `stop_gate: "resume"` ("re-frozen after fix_tests"). A
  resume would restart the round and re-freeze counts. A human cleans or stashes the worktree,
  then the build runs again without `freeze_digest`.
- A run-state ref (a build that got past its commit) wins: `freeze_digest` is then not used.
- The red tests are still committed only with the green code, by the one hook-run commit after
  the code judge approves.
- Agent count: every build dispatches one more infra agent, `infra:freeze-ref:f1` (sonnet), so the
  confirm-ask happy build is 50, not 49 (51 with no usable preflight record).

### S5: a throwaway test database per run (ledger 1981)

- Opt-in: a repo commits `.fleet-test-db.json`, for example
  `{"version":1,"engine":"mariadb","major":"11.4","env":"YADGAR_TEST_DSN"}`. New shipped program
  `test_db_decl.py` reads it at `origin/<default branch>` (never the worktree), checks it and
  prints `{decl, error, args}` inside its digest. The plan run reads it in `infra:branch-scan`, the
  build in `infra:verify-plan`: no extra agent when a repo has no declaration. The script checks
  the digest, the arguments and the shape again: exactly the four keys, version 1, engine
  `mariadb`, `env` matching `^[A-Z][A-Z0-9_]{0,40}_TEST_DSN$`. Any problem stops the run with
  `stop_gate: "db"` (a new stop gate).
- `.fleet-test-db.json` is in `FENCED_FILES`: a diff that touches it stops with
  `stop_gate: "scope"`.
- The image is pinned by digest: `mariadb:11.4` is
  `docker.io/library/mariadb@sha256:d1891ede5a559f1086f55053bb8cc1569b0298338c4d72d71725a7f74f6ba620`
  (the index digest of 11.4.13, read with `skopeo inspect`; `skopeo inspect --raw | sha256sum`
  agrees). An engine and major with no pinned image stops the run.
- `infra:db-up` (after a fresh PATH re-check) runs `db_sweep.py`, then `db_up.py`. The container
  is `fleet-db-<task>-<nonce tail>`; every program refuses any other name and any name holding
  `tf-local` itself, because on a host whose podman has no shim the program is the only guard.
  `podman run -d --rm` with `-p 127.0.0.1::3306`, `--tmpfs /var/lib/mysql:size=1g`, `--memory 1g
--cpus 2 --pids-limit 512`, the labels `fleet.db=1`, `fleet.nonce`, `fleet.expires`, and
  self-expiry after 6 h: `podman run --timeout` first, else a `systemd-run --user --on-active`
  timer; with neither it exits non-zero, starts no container, and the run stops. The program
  checks that the port is published on 127.0.0.1 only, waits up to 60 s for the server over TCP,
  and creates one database per consumer, each with its own MariaDB user granted on that database
  only (`GRANT ALL PRIVILEGES ON fleet_<consumer>.*`). On any failure it removes the container.
- Passwords (security review): the workflow runtime has no randomness (`Math.random` throws and
  there is no `crypto`), so `db_up.py` makes them with Python's `secrets` module: a random root
  password, which it passes only to the container and never prints, and one random 32-hex
  password per user, which it prints inside its digest. The add step reads the root password
  from the container. No role and no prompt ever gets root or the root password.
- One database per consumer: the planner, plan-audit, each test writer (one per criterion, or
  one for the short path's writer), the test judge, the coder, the code judge, pr-review, and the
  repo's hooks in the commit step and the push. The script builds
  `mysql://fleet_<consumer>:<password>@127.0.0.1:<port>/fleet_<consumer>` and puts it under the
  declared `env` name into that role's `test_env` only, never into `test_cmd.env`. A role cannot
  reach another role's database. `TEST_ENV` itself is frozen; a role gets a copy. The script
  itself never seals the DSN in the plan ref and never writes it to the run-state. A role that
  gets a DSN can still copy it into what it writes; see the review fix below for exactly what
  is checked.
- Plan mode starts the database after the branch scan, before the planner. Build mode starts it
  after the verify step. A plan run under `confirm: "auto"` (or `default`) that goes on into the
  build adds the build's databases to the same container (`infra:db-up:add`).
- The container name is the teardown target from the moment `infra:db-up` is dispatched, so a
  stop on a bad db-up relay still removes a container the program started.
- `main` removes the database in a `try/finally` (`infra:db-down`, `db_down.py`), whatever the
  result. The step runs outside the agent cap and never throws: a failed teardown is a gate line
  that names the self-expiry, and the run's own result stays. `db_down.py` removes the container
  only when its labels carry `fleet.db=1` and this run's nonce.
- `db_sweep.py` removes only containers that carry the label `fleet.db=1`, a name matching
  `^fleet-db-[a-z0-9-]+$` (no `tf-local`) AND a `fleet.expires` time in the past. A live database
  of a concurrent run is never touched. It runs in `infra:db-up`, not in preflight: preflight
  belongs to another stream, and only hosts that start test databases can hold one.
- Accepted residual: each user password is visible in the transcripts (the db-up relay holds all
  of them; a role prompt holds its own). It guards one database on 127.0.0.1 that lives for one
  run.
- Four new shipped programs: `test_db_decl`, `db_sweep`, `db_up`, `db_down` (28 in all, with S3's `push_probe`). Each
  follows the 4.0.0 program rules: resource caps (lifted for the podman child), a clean PATH, the
  self-hash inside the digest, and the `sha256sum && python3 -I` command form.

### S4 follow-up: `go test <paths>` is refused

- Since S4, `go test` refuses the `<paths>` token (cargo and go target a criterion with
  `test_args`). A plan ref sealed by 3.1.3 with a `go test ... <paths>` command now stops when build
  mode loads it (`stop_gate: "commands"`). Re-plan to get a 4.0.0 command.

### Whole-branch review fixes

- `precommit_ids.py` prints `{present, ids, parser, error, args, program, digest}` on every path.
  The hook ids feed G2, so the auto gates check the digest and the args (`[main worktree, plan
commit]`) before G2. A mismatch stops the run with `failed` and `stop_gate: "contract"`.
  `infra:precommit-ids*` runs on sonnet.
- `workspace` runs on sonnet. Its `default_branch` and `base_ref` are not digest-checked, and they
  set the diff base of the IaC gate and the fleet scan.
- The short-path writer is called directly, not through a one-item `parallel()`. `parallel()`
  turned a halt in the role call into "returned no result" (`failed`, no `stop_gate`); the halt now
  keeps its own status and `stop_gate`.
- An unusable parked read fails closed. That is a read step that crashed, died or was not ok, a
  program, digest or argument mismatch, an unusable shape or `plan_path`, or findings that do not
  parse. The read cannot prove that no parked prior exists, so round 0 may be lost. Under
  `default` the auto-eligibility blocker "parked prior unreadable (fail closed)" ends the run at
  `awaiting_confirmation`. Under `auto` the run stops `needs_human` with `failed_check: "intent"`
  after the plan commit, as a relaxed re-plan does. Under `ask` the parked data is still ignored
  with a gate line. A draft whose findings do not parse is still a planner input.
- A frozen resume is refused after a fix_tests re-freeze. `freeze_digest` binds `refrozen: true`
  once the build re-froze, and the resume halts with `stop_gate: "resume"` when the caller's digest
  is the re-frozen form. The S5 notes above are corrected.
- 3.1.3 refs under build `confirm: "auto"` need a re-plan. A ref sealed before 4.0.0 has no
  `plan_facts.change_kind` or `new_behaviour`, so it cannot pass the G1 classification of the
  `:rerun` gates. This stays fail closed, and the script now enforces it before the intent judge
  runs: the build stops `needs_human` with `failed_check: "intent"` and "re-plan to build under
  confirm auto". Before this fix, a judge that approved the null claims let such a ref through.
  Build mode with `ask` or `default` re-runs no gate and still takes such a ref.
- Test DSN in what roles write. The planner, plan-audit and pr-review still get their DSN (the
  planner may probe the database). Every role that gets a DSN also gets this script text in
  `test_env_note`: never write a test_env value into the plan doc, a finding, a commit message or
  a PR. One script check backs it: `plan_files.py` lists the files of the plan commit whose
  blob holds `mysql://` (any case; a blob over 8 MiB is listed unread) as `dsn_paths`, inside its
  digest. `infra:verify-plan-commit` stops with `needs_human`, `stop_gate: "db"` and no
  `plan_ref` when that list is not empty. What is guaranteed: each plan commit is checked at its
  own verify step, and a plan commit whose plan doc holds `mysql://` returns no `plan_ref`. The
  refused commit stays on the local fleet branch until a human resets the branch past it (the
  stop says so). A later plan run does not re-check earlier plan commits, and a build pushes the
  whole branch. Findings, the PR body, review comments and commit messages are covered by the
  prompt text only, not by a script check.
- Docs: the README describes `default`, the short path, `INFRA_TIER`, the re-plan rounds, the
  push probe, `freeze_digest`, the preflight cache and the test database. SKILL.md step 9 relays
  `freeze_digest` and `plan_ref` of a build that stopped after the freeze, also in the same run
  as the plan. The marketplace entry names `default`. The S1 program count reads 28.

## [3.1.3] - 2026-11-09

Ledger task 1979. No role page changes; install 3.1.3, then `/reload-plugins`. The contract marker
stays `fleet-v3`.

### Intake resolves a task id through the ledger tool

- The fault was in the workflow's own intake prompt, not in a role page. It told intake to check
  the yaadgaar project from the repo's `.yadgar/project-id` or origin. A docs session that built
  `yaadgaar #671` in repo iam-db stopped there, never called `read_task`, and advised writing
  `yadgarhq/docs` into iam-db.
- Intake now resolves a task id only by calling the ledger tool and takes the answer as the truth.
  `args.project` is the ledger scope, independent of `repo`. `yadgarhq/` projects use yaadgaar,
  others yadgar `task_get(project_id=<project>)`; no project gives `ledger: "either"` (try both).
- A yaadgaar source carries the `id` (URN) of the `read_task` answer, in the form
  `yadgar:task:<uuid>`, and `tried` must hold a `read_task` call with `error: null`. Otherwise plan
  mode stops with `needs_human`: intake did not call the tool. The intent re-read must return the
  same id.
- `confirm: "auto"` with no `args.project` and a task-id input stops before intake: the id would
  resolve in whatever project the session is bound to, and nobody confirms it. Under `confirm:
"ask"` the result carries `ledger_source` (`ledger`, `ref`, `id`, `project`) and the reason names
  the ledger, task and project, so Max sees what the id resolved to.
- Intake returns `tried` (ledger, project, call, error). On a task-id input that stops, the script
  appends the ledgers tried and the error text intake reports for each call to the reason, or
  "ledgers tried: none". That error text is relayed unfiltered as `error (as reported by intake
agent): ...`, cut to 4 KiB, and never dropped: it carries clues such as "unknown project_id",
  but the script cannot prove it is the tool's own text. The other agent-written parts (the reason, a call) are dropped
  when they mention `.yadgar` or a project id. Only a quoted ledger tool call (`task_get`, `task_list`, `read_task` or
  `find_tasks` with plain `key=value` arguments and no `.yadgar` path) is exempt, so
  `task_get(project_id=o/r, id=42)` passes and a bare "set project_id=..." is dropped. Each part is
  cut to 4 KiB before the test, and the call grammar is unambiguous (no `=` in a value, a comma
  between arguments), so hostile text fails the match in linear time. Reasons for other inputs
  (Jira, issues, plans, text) are relayed as they are.
- Build mode checks the sealed sources against `args.project`, not the origin slug. With no
  `args.project`, a legacy yadgar ledger source stops the build ("re-run plan with project").

### yaadgaar write-back reads by the sealed id

- `infra:yaadgaar-read` reads each task by the sealed URN. It no longer resolves a project from the
  repo (`read_task` answers carry no project). The script requires the sealed id and number before
  any edit, and a project the answer names (a `project_id` or `project` field) must be
  `args.project`. No `args.project`, or a non-`yadgarhq/` one, writes nothing. A ref sealed before
  3.1.3 has no id: write-back edits nothing, hands the section back and says "re-run plan".
- Intake and the intent re-read stop when a yaadgaar answer names a project other than
  `args.project`, with both projects in the reason. The named project is checked, never sealed.
- Scope: the yaadgaar client is bound to the session's project. A `read_task` answer has the keys
  `body, id, links, number, status, tags, title, version` and never names a project. A
  well-formed URN outside the session's scope is refused with "no such task in this scope" (gRPC
  NOT_FOUND), the same answer as for a missing task. So a sealed URN resolves only in that scope,
  and the write-back cannot edit another project's task. The project checks above are defensive
  and do not fire today. `args.project` must be the session's project (the skill takes it from the
  session banner).

## [3.1.2] - 2026-11-09

Ledger task 1974. No role page changes; install 3.1.2, then `/reload-plugins`. The contract marker
stays `fleet-v3`.

### More PATH re-check sites

- `infra:path-check:<site>` now also runs right before the plan audit (`plan-audit`, with the
  `:replan` and `:audit-fix` forms; the audit runs the planner's `test_cmd` in a scratch
  worktree), the intent judge under `confirm: "auto"` (`intent`, `intent:rerun`), and each review
  round's `pr-review:v<k>` and gate sweep `sweep:v<k>` (both run repo tests after the push). A
  tool planted right before one of them stops the run at `iac`; the guarded step never runs.
  Tests cover `plan-audit`, `intent`, `intent:rerun`, `pr-review:v1` and `sweep:v1`.
- The plan ref's cumulative agent count with `confirm: "auto"` includes the intent re-check. The
  agent cap is unchanged: re-checks do not count against it.

### Mutant tests

- R6: a re-check that returns `failed` or `needs_human` together with a digest-valid, well-shaped
  program output. The 3.1.1 code already stopped the run; no test killed the mutant that drops the
  status check. A test now does. No code change.
- R7: the token without the counter. A test calls the workflow's `pathRecheck` twice at the same
  site: the tokens differ, and the first result replayed at the second check is refused. No code
  change.

### Docs

- README and SKILL.md: a `resumeFromRunId` call with the same args replays the earlier re-check
  results, the same as every infra check. Never resume with the same args; call the workflow
  again with a new `run_nonce` and let build mode continue from its run-state ref.

## [3.1.1] - 2026-11-09

Ledger tasks 1969 and 1970. No role page changes; install 3.1.1, then `/reload-plugins`. The
contract marker stays `fleet-v3`.

### PATH re-checks (task 1969)

- The preflight PATH check (`PATH_CHECK_PY`, unchanged) now runs again as
  `infra:path-check:<site>` right before every step that runs repo code: `format-plan` and
  `commit-plan` (and their `:replan` forms), the test writers, test fixers and test judge of each
  test round, and the coder, code fixers, code judge and commit of each code round, and each push.
  A tool planted after preflight (for example in a writable `~/.local/bin`) stops the run there
  with `needs_human`, `stop_gate: "iac"`, before the guarded step.
- Each re-check passes the program a token of its own (a counter, the run nonce and the site),
  which it echoes in `args`; the script accepts only `[repo, token]`. The preflight's result,
  another site's result or a result recorded in an earlier run never passes. A failed, missing or
  tampered re-check stops at `iac` as well.
- **Agent cap:** the re-checks count in `agents` (and in the plan ref's cumulative history) but
  not against the 100-agent cap. The cap counts the same agents as in 3.1.0, so it refuses
  exactly the runs it refused before (checked against 3.1.0 on the 15-criteria cap run: same
  stop, same reason, same non-re-check steps).
- Not re-checked: the `check_cmd` scripts and the review probes.

### Smaller fixes (task 1970)

- IaC push gate hints: `atlantis.y*ml` and `.spacelift/` files get "orchestrator config change",
  the version files (`.terraform-version`, `.opentofu-version`, `.tofu-version`) get "IaC tool
  version file change". Before, a `version:` line in an orchestrator file was hinted as a
  "provider source or version change". Hints only: `touched`, `iac_files` and `problems` are
  unchanged.
- Origin URL: the workspace step runs `REMOTE_URL_PY` (`python3 -I`, caps,
  `git config --get remote.origin.url`) and relays `remote_url_check` `{url, args, digest}`. The script recomputes
  the digest and checks the args, at plan time for the seal and at build time for the
  comparison; a free-text `remote_url` is no longer read. An unusable relay leaves the URL empty,
  which the IaC push gate refuses as before.
- Mutants P7 (remote-head args check dropped), P8 (remote-head digest check dropped) and P10
  (`isIacPath` without the provider lock file) were applied and run: the 3.1.0 suite kills each
  one. No test was added for them.

## [3.1.0] - 2026-11-09

Ledger tasks 1959, 1958, 1935 and 1941, the review rounds of PR #38, and Max's ruling of
2026-11-09 on IaC tooling (task 1960 is moot: the IaC text scan it tuned is removed).

**Deploy order:**

1. Install the nix agent PATH shims for terraform, tofu, tfp, terragrunt, digger and atlantis (and the
   docker/podman exec shims for tf-local-plan) FIRST. Each shim must live under `/nix/store/` and
   hold the marker `fleet-agent-shim: hard-rules`. Without them, any of these tools that is on the
   agent PATH stops every 3.1.0 run at preflight ("terraform tooling on PATH is not shimmed;
   install the agent PATH shims (nix) before using the fleet").
2. Update the role page `fleet-code-judge` in place to version 15. Version 15 makes the
   `check_cmd` run required and adds the optional `check_exit` key to `obligations_check` entries;
   no key is renamed or removed, so 3.0.0 keeps running on it and logs "prose-only changes
   assumed". 3.1.0 pins `fleet-code-judge` 15: an older page stops the run in preflight ("... must
   be >= 15; update that page in place; see CHANGELOG 3.1.0 deploy order").
3. Optionally write `scope-and-plan` v28 (the hook-rule sentence; the pin stays 27).
4. Install 3.1.0, then `/reload-plugins`.

The contract marker stays `fleet-v3`.

### IaC tooling: a new trust model (Max, 2026-11-09)

The fleet may work on terraform and other IaC code like any other code. **Removed:** the IaC
refusal scan of 2.1.2–3.0.0 (`IAC_SCAN_PY`, `iacRefuse`, `infra:iac-scan:plan`,
`infra:iac-scan:verify`, the `IAC_RE` text match over hooks, task runners and the files they name)
and everything this release had added to it (the remote hook manifest read from the pre-commit
cache, the shallow fetch with its host allowlist and caps, the follow and leaf rules). A repo with
IaC files or IaC tooling in its hooks no longer stops the run.

What keeps IaC tooling from running now:

- Max's hard rules (no terraform by any mechanism, no tf-local-plan container exec), which every
  role inherits, and the settings.json denies on those commands;
- the agent PATH shims nix installs: on the agent PATH, terraform, tofu, tfp, terragrunt, digger
  and atlantis reach a shim that refuses (each shim holds the line
  `# fleet-agent-shim: hard-rules`; the check matches the substring, comment prefix optional);
- the hook gate (below): a change to anything the repo's hooks or CI run needs its own PR and
  Max's confirmation;
- ADR-1152 still frames the gates: they defend against reward hacking, not a hostile agent.

**New: the PATH check (preflight, plan and build mode).** Preflight runs `PATH_CHECK_PY`
(`python3 -I`, resource caps), which resolves terraform, tofu, tfp, terragrunt, digger and atlantis on the
agent PATH. A name that resolves passes only when its real path is under `/nix/store/` (which no
role can write) and its first 64 KiB hold `FLEET_SHIM_MARKER` = `fleet-agent-shim: hard-rules`.
Anything else stops the run before any other step: `needs_human`, `stop_gate: "iac"`, "terraform
tooling on PATH is not shimmed; install the agent PATH shims (nix) before using the fleet". No name
resolving at all passes. The program gets the repo as its argument and reads the raw agent PATH:
an empty or relative entry (the agent's shell resolves it against the worktree, the program would
against `/`) or an entry inside the repo (the worktree, the scratch dir) stops the run as well
("PATH has entries the agent shell resolves differently"). A missing or tampered result stops the
same way: no `path_check`, a wrong digest, tool keys other than exactly the six names, an entry
whose `path` is not absolute or whose `shim` is not a boolean, or a program argument other than
the repo; a found entry passes only with `shim` exactly `true`. The relay trust model stays
ADR-1152 (an unkeyed digest). Every embedded program gives its children a PATH without empty or
relative entries, and the fixer gives pre-commit and its hooks one without the worktree's and the
scratch dir's entries.

**Accepted residual (ADR-1172):** a hook's or a test's call by absolute path to a real binary,
and a container image built to run terraform. Max's hard rules and the settings.json denies are the
controls there; no content scan stands in for them.

**IaC paths are fleet work (ADR-1172).** The scope fence no longer refuses IaC paths (`*.tf`,
`*.tfvars`, `terraform/`, Kubernetes and Helm manifests), at plan time or in a coder's changes. It
still refuses `.github/`, the hook-manager and CI paths, rulesets and secret-like paths.

**New: the IaC push gate (ADR-1172 and ADR-1175).** Terraform diffs never
push automatically; the fleet stops and hands the push to Max. Content checks are hints only.
Before every push, `infra:tf-gate:push` (`TF_GATE_PY`, read only, `python3 -I`, caps, digest and
argument checked) reads the PR diff (`merge-base..<approved sha>`). The base comes from origin
itself: the program reads `refs/heads/<default>` with `git ls-remote` (never the local
`refs/remotes/origin/<default>`, which a role's shell can move) and fetches that one sha when the
repo lacks it (a full fetch: `--depth` would mark a full clone shallow once origin is further
ahead). Either failing stops the run.

The network reads never go through the repo's own config, which a role can edit (`core.sshCommand`,
`remote.origin.uploadpack`, `insteadOf`, credential helpers). The plan seals origin's configured URL
(`plan_facts.remote_url`, https or `git@host:` form only) before any role runs; the programs pass
that URL straight to `ls-remote` and `fetch`, read in a fresh bare scratch repo that borrows the
repo's objects (alternates), and override `core.sshCommand` (`ssh -o BatchMode=yes`),
`core.askPass`, `core.fsmonitor`, `core.hooksPath`, the upload-pack and the allowed protocols (https
and ssh only) on the command line, with `GIT_TERMINAL_PROMPT=0` and `GIT_CONFIG_NOSYSTEM=1`. A plan
ref without a sealed URL, a URL in another form (a local path, an ssh alias without `git@`), or a
configured URL that changed since the plan stops the push gate (`stop_gate: "iac"`; re-run plan).
Residual (ADR-1152): a role that edits the user's global git config or environment stays outside
the threat model. When it touches any IaC file
(`*.tf`, `*.tofu`, `*.tf.json`, `*.tofu.json`, `*.tfvars`, `*.tfvars.json`, `*.tofuvars`,
`*.tofuvars.json`, any `*.hcl` or `*.hcl.json` (the lock file and the grunt configs included), `*.tfbackend`,
`.terraform-version`, `.opentofu-version`, `.tofu-version`, `atlantis.y*ml`, `digger.y*ml`, a
terraform CLI config file, anything under `.spacelift/`, or a path with a `.terraform`, `terraform.d` or
`.terraform.d` segment; names match in any case), the run stops before the push in every confirm mode, `auto` included:
`needs_human`, `stop_gate: "iac-push"`. The message names the branch, the commit sha, the IaC files
and the exact push command (`git -C <worktree> push -u origin <branch>`) for Max to run himself.
The fleet never pushes an IaC diff, in any path. After Max pushes it himself, a build run of the
same `plan_ref` reads the remote branch head (`REMOTE_HEAD_PY`, `git ls-remote`, read only,
digest and argument checked) and goes on to the draft PR, the review and the write-back without a
push, only when that head is exactly the approved sha. A missing branch, another sha, or a head
ahead of or behind the approved sha stops at `iac-push` as before. No argument opts into a push:
an agent could pass one, so it would not prove that Max confirmed.
The workflow also checks the relay against the fleet scan's digest-checked PR diff: an IaC path
there that the relay does not list stops the run (`stop_gate: "iac"`).

The content checks stay only as hints in that message, under "hints (not a security check)": an
external data source, a provisioner, `local-exec` or `remote-exec`, `dev_overrides` or
`provider_installation`, a CLI config, provider `source`/`version` or lock file change, the
external, local or null provider or a `local_*`/`null_*` resource, a `digger.y*ml` change, a CI
file in the same diff, and a `.tf.json` that does not parse. They decide nothing.

Three checks still stop the run (`stop_gate: "iac"`), fail-closed:

1. a path with a `.terraform`, `terraform.d` or `.terraform.d` segment, the final segment included
   (provider plugin directories; the scope fence refuses them too, `stop_gate: "scope"`);
2. a symlink (mode 120000 in `git diff --raw`) at an IaC path, or whose target lies in such a
   directory;
3. a change to code that existing IaC runs at plan time: at the base, every directory with a
   `.tf`, `.tofu`, `.tf.json` or `.tofu.json` file that holds `data "external"`, a provisioner,
   `local-exec`, `remote-exec` or the local, null or external provider is an exec stack; a changed
   non-IaC file under such a directory, or a repo file an exec stack names as a literal in
   `program = [...]`, `command = "..."` or `file(...)`, stops ("changes code that existing IaC runs
   at plan time"). Accepted over-reach: an exec stack at the repo root stops every non-IaC change,
   and a base IaC file over 1 MiB stops every push. Accepted residual: an exec reference that is not
   a literal (a variable, a `local`, an interpolation) and points outside the stack directory.

### New stops (fail-closed additions; no key renamed or removed)

- **The PATH check** above.
- **Hook changes are their own PR, and need Max (Max's rule).** The hook surface is every
  hook-manager and CI path, in any case: `.pre-commit-config.yaml`, `.pre-commit-hooks.yaml`,
  `.github/**`, `.gitea/**`, `.forgejo/**`, `.woodpecker*`, `.circleci/**`, `.gitlab-ci.yml`,
  `.gitlab/**`, `Jenkinsfile`, `.buildkite/**`, `azure-pipelines.yml`, `bitbucket-pipelines.yml`,
  `.husky/**`, `.githooks/**`, `lefthook*.yml`, `.lefthook*`, `atlantis.y*ml` (the scope fence refuses the same set
  in a coder's changes). The read-only program `HOOK_SURFACE_PY` (the fixer's isolated PyYAML
  loader, at the base and in the worktree) adds every file a hook `entry` or `args` names (a
  `--flag=value` only when the value is an executable script, so `--config=pyproject.toml` is not
  surface), `-m pkg.mod` as `pkg/mod.py` and `pkg/mod/__main__.py` (any `-m` form, `-Im`
  included), every Makefile and `*.mk` for a hook that runs `make`, the in-repo target of every
  surface symlink, one level of what the hook scripts load (repo-local Python imports, from the
  repo root and the script's directory; shell `source`/`.`; scripts they run directly with
  `bash`/`sh`/`python`/`node` or `./X`; a Python script that does not parse puts its directory in
  the surface), the scripts CI and hook-manager files name (`.github/actions`, husky, githooks,
  lefthook, the hooks dir, `package.json` scripts; one that does not parse or is over 1 MiB
  refuses), and the `core.hooksPath` directory. `Makefile`, `package.json` and `pyproject.toml`
  alone are not surface: they are task runners every version bump touches. The plan scope
  (`allowed_additions.files`, obligation files, criterion test files, caller occurrences mapped to
  a criterion) is checked before the audit (`infra:hook-surface:plan`), and the approved tree's
  diff from the plan commit right before the commit (`infra:hook-surface:r<n>`). Surface and
  anything else stop with "hook changes must be a separate PR (Max's rule)"; surface only stops
  with "hook change needs Max's confirmation". Both are `needs_human`, `stop_gate: "hooks"`, in
  every confirm mode. A surface that cannot be computed (no PyYAML, a parse error, a capped value)
  refuses. The `scope-and-plan` page gets one sentence telling the planner so (prepared, not
  written; the pin stays 27, because the rule lives in script code).
- The fixer step refuses a hook config over 256 KiB, a non-string `entry` or `language`, or `args`
  that is not a list of strings (pre-commit's own schema requires a list).
- A code-judge `approve` becomes a `fix_code` round when an allowlisted `check_cmd` exited with
  anything but the integer 0, has no `check_exit` and no `gates_not_run` entry `check_cmd:<id>`,
  or when the change edits what that `check_cmd` runs and the obligation does not list the file.
- A push whose output mixes the hook's lines with git's (`ambiguous`) stops for a human.
- A verify, commit-plan or `hook_rejected` push relay that does not match its program's digest,
  or whose program ran on other arguments, fails the run.

### Changed

- **Role-page pins at the live versions** (ledger 1941a). `fleet-test-writer` 10,
  `fleet-test-judge` 10, `pr-review` 18 and `gate-change-nonweakening-sweep` 5 (each read with
  `agent_prompt_get(<role>, project="m-agahi/yadgar")` on 2026-11-07), and `fleet-code-judge` 15
  (the 3.1.0 page write). `scope-and-plan` 27, `plan-audit` 16, `fleet-coder` 17, `fleet-pr-opener`
  10 and `fleet-intent-judge` 2 are unchanged.
- **verify-plan and commit-plan relay programs, not git output** (ledger 1959). `infra:verify-plan`
  runs `VERIFY_SINCE_PY`, which prints
  `{head, is_ancestor, commits_since, plan_touched, changed_since, args, digest}`;
  `infra:commit-plan` runs `PLAN_FILES_PY`, which prints `{head, files, args, digest}`. `args`
  echoes the program's arguments. The script recomputes each digest, compares `args` with what it
  passed, and stops the run (`failed`) on any difference or a missing list. Both programs run with
  `python3 -I`, take the worktree as an argument and change to `/` before they run git.
- **The push classifier is a program** (ledger 1935c). `infra:push` runs `PUSH_CLASSIFY_PY` on the
  first attempt's output (its last 1 MiB) and exit code; it prints
  `{push_result, exit_code, hook_tail, args, digest}`. It reads line-start prefixes only, and a
  pre-push hook can print the same prefixes, so no rule retries what may be a hook's verdict (a
  retry re-runs the hook): `error: failed to push some refs` (git's line for a declined pre-push
  hook) with exit 1 and no ` ! [` is `hook_rejected`; with another exit code, or with a `fatal:`,
  `error: RPC failed` or git-lfs line (`batch request:`, `batch response:`, `LFS:`), it is the new
  `ambiguous` (a stop for a human). Only an output with no hook verdict is `network` and retried.
  The script accepts `hook_rejected` only with exit code 1, the program's digest and `args` that
  name a file outside the worktree and that exit code.
- **CI-only obligations are checked before the push** (ledger 1935b). The code judge (page 15)
  runs every allowlisted `check_cmd` in a scratch worktree loaded with the judged tree and reports
  `check_exit`. On `approve`, the obligations gate converts the verdict to `fix_code` for an
  obligation whose `check_cmd` exited with anything but the integer 0 (disclosed or not), or that
  has neither `check_exit: 0` nor a `gates_not_run` entry `check_cmd:<id>` (stated in the PR
  body). An obligation whose `check_cmd` the script check demoted that round needs no exit. The
  workflow script still runs no planner command. In `commands`, a check_cmd shows
  `code-judge (required)` as its `run_by`.
- **The coder may not edit what a check_cmd runs** (review F2). On `approve`, a change from the
  plan commit to the judged tree that touches the check_cmd's script, a Makefile or `*.mk` or a
  repo path the `make <target>` recipe names (for `make`), or `.pre-commit-config.yaml` (for
  `pre-commit run <id>`) is a `fix_code` round, unless the obligation's `files` list that path. A
  local hook's entry file was already refused by the fixer step. Limit: a module that a check
  script imports is not traced.
- **`gates_not_run` is a union** (review). The PR states every gate the code judge lists plus every
  gate the script knows did not run.
- **Write-back to a yadgar ledger task without a body page** (ledger 1958). A read-only judge step
  (`infra:ledger-read:pre`, `fleet:judge`) reads every ledger task first. A task with a body page
  goes to the append step (`infra:ledger-writeback`, as in 3.0.0). For a task with none,
  `infra:ledger-body` runs on the new `fleet:ledger-writer` agent: it re-reads the task (title byte
  for byte, else it writes nothing), creates the page with `wiki_add` at the slug the script
  computes, `{project with / as _}_task-<id>` (`upsert=False`, `wait=True`; it never overwrites an
  existing page and appends to one only when it lacks the marker), and links it with
  `task_write(project_id, id, title=<the title the judge read>, body_slug=<slug>)`. Any status
  other than `written` fails the entry before any further read. A second judge read
  (`infra:ledger-read:post`) must show the same title, the computed `body_slug`, the marker, and the
  page's `page_project` and `page_tags` must be this project and include `ledger-<id>` (a slug
  collision check in code: `a_b/c` and `a/b_c` share a slug); otherwise the entry fails and hands
  `section_text` back, and a changed title is named ("restore the title by hand"). The title must
  have 1 to 200 code points. **The title check works at the relay level only:** `task_write`
  requires a title on every update, so the write itself can change it; the reads before and after
  detect that, they cannot prevent it. A project that is not `<owner>/<repo>` writes nothing. The
  yaadgaar path is unchanged.
- **Agent tools** (review F1). `fleet:ledger-writer` has a `tools:` allowlist: `ToolSearch`,
  `StructuredOutput` and `mcp__yadgar__task_get`, `wiki_read`, `wiki_add`, `wiki_append_section`
  and `task_write`; nothing else. Not verified: whether the allowlist also governs MCP tools loaded
  later through ToolSearch. `fleet:judge` keeps its denylist (it needs `Bash` and many read
  tools), extended to every yadgar writer; for the judge this is hygiene only, because it has
  `Bash`.
- **Resource caps on every embedded program** (security review). Every embedded Python program
  (and both YAML loaders) sets `RLIMIT_AS` (1 GiB) and `RLIMIT_CPU` (300 s; the loaders 60 s)
  before it does anything, and tunes git's children to stay inside them (`core.packedGitWindowSize`,
  `core.packedGitLimit`, `core.bigFileThreshold`, `pack.threads`, `MALLOC_ARENA_MAX`, through
  `GIT_CONFIG_COUNT`). The repo's own hooks, which the fixer program runs through pre-commit, get
  the soft limits lifted back. Both YAML loaders read at most 256 KiB, emit only string values
  (`entry`, `language`; `args` must be a list of strings), have no `default=str`, and stop past
  1 MiB of output; a timeout, a non-string value or an oversized config is a refusal. The hasher
  reads only strings from the config too, and hashes files 1 MiB at a time. A 2026-11-07 test of a
  billion-laughs config against a draft loader without these caps grew without bound on the
  development machine (`json.dumps` walked the shared alias references); the same test now refuses
  in about a second.
- **Writers and the test judge get the plan's env** (ledger 1935a): already true in 3.0.0 (they get
  the whole `test_cmd`, `env` included, plus `test_env`); a regression test now pins it.

### Tests

- Push fixtures captured from git 2.55.0: `[remote rejected]` from a pre-receive hook, a declined
  local pre-push hook, a non-fast-forward, HTTP 500 and 502 on the receive-pack POST, and HTTP 500
  and 503 on `info/refs`. Derived (not observed): an RPC failure without its `fatal:` line, a hook
  that prints a line-start `fatal:`, a git-lfs pre-push network failure, and a gh 5xx error string
  in `remote_head`.
- Every `python3` a test starts is bounded by a timeout and an output cap; the suite is run under
  `systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=0`.
- Survivor tests M11c (exit code other than 1 is never `hook_rejected`), M20 (a ledger-writer
  status other than `written` fails before the post-read) and N7 (a script a hook's args name is
  hook surface).

## [3.0.0] - 2026-11-07

Ledger tasks 1926, 1957, 1956, 1952, 1951 and 1928.

**Deploy order:** update the role pages `scope-and-plan` (to version 27 or later), `plan-audit`
(16 or later) and `fleet-coder` (17 or later) BEFORE installing 3.0.0. The page changes are
additive, so 2.1.6 keeps running on them (it logs "prose-only changes assumed"). 3.0.0 pins those
minimums: an older page stops the run in preflight with "the agent_prompt_get(<role>, project
m-agahi/yadgar) wiki version <N> must be >= <M>; update that page in place; see CHANGELOG 3.0.0
deploy order". The contract marker stays `fleet-v3`: no key was renamed or removed and no meaning
changed; the new page text and the optional `symbol` key are additions, guarded by the pins.

### Breaking changes

- **Higher role-page pins:** scope-and-plan 27, plan-audit 16, fleet-coder 17 (see the deploy
  order above).

- **Build-time caller check** (ledger 1956). After the code judge approves a tree and before
  every commit, the run stops (`needs_human`, new `stop_gate: "callers"`) on a modified existing
  definition that `changed_symbols` does not map in the same file and line range, and on a change
  in an unclassified file or at module level in a file the plan does not name. Builds that 2.1.6
  committed can now stop here.
- **yaadgaar write-back writes** (ledger 1928). A build of a yaadgaar task now edits that task's
  body; 2.1.6 only returned the section text.
- **Branch-scan output shape** (ledger 1952). `infra:branch-scan` returns `{commits, refs, digest}`;
  each ref entry carries `task_id`, `plan_path` and `ref_ok` instead of `content`. The plan-ref
  reader has no full-content mode any more (`meta` or `chunks:<ref>` only).

### Added

- **CI runs the node suite** (ledger 1926). `validate.yaml` sets up Node 24 (`actions/setup-node`
  pinned by SHA) and runs every `plugins/*/tests/*.test.mjs`, with the file list expanded by the
  shell. `node --test <dir>` runs a directory as one file on Node 22 and later and fails; the test
  header and the README now name the file form.
- **`infra:changed-defs:r<n>`** (ledger 1956), a read-only step (`fleet:judge`) that runs a program
  over `git diff <plan_commit> <approved tree>` for the files that existed at the plan commit and
  lists every existing definition the tree modifies (`{name, at, end}`, every definition of a
  name): removed or re-added definition lines, and the innermost enclosing definition of every
  other change, read from the base blob (git's hunk header names the nearest column-0 line without
  a `diff=` attribute, the class rather than its method). It also lists `excluded` (criterion test
  files, the plan doc), `unclassified` (no definition pattern, binary) and `unattributed`
  (module-level changes); path names are printed with non-printable characters escaped. Makefile
  targets and variables, shell functions and shebang scripts are classified. Every added line is
  attributed on its own (a line inside a new definition to it, a decorator to the definition after
  it, any other line to its enclosing base definition). A definition counts as mapped only when
  its symbol has an occurrence in the same file inside its lines; an unclassified file, an
  unattributed change or a definition whose name is no identifier passes only in a file the plan
  lists explicitly (`allowed_additions.files` or a repo obligation's `files`; an occurrence of a
  mapped symbol there does not count). Every excluded or unclassified path
  gets a gate line. The relayed lists are checked against the program's digest. A ref sealed before
  2.1.6 skips the check with a gate line. Tests: the actions#211 B1 PoC (the coder changes
  `prestop_sleep`, which the plan never mapped) stops before the commit; a same-named function in
  another file is not covered by the mapped one (security review).
- **Caller-check attribution (PR #36 review 3).** A definition nested in an existing function (a
  shadowing `def`, a decorated nested def, `class _K: z = sabotage()`, `def _h(a=sabotage())`, a
  JS one-line arrow, a Rust `fn _h() {}`) and its decorators now name the enclosing function; only
  a new column-0 definition that opens a block is an addition. Multi-line signatures (black-style
  Python, Go, TS methods) count from their opening line. JS `X.y = function` and `X.y = (...) =>`
  are definitions. Lines that only close a block, appended brace-language functions and renamed
  files give no needless stop. **Known limit:** a new method in an existing class records nothing,
  even when it overrides an inherited method.
- **Caller-check attribution (PR #36 review 4).** An Allman brace on its own line is stepped over
  to the signature above it (C, Java, C#). A decorated new member, and a new nested class or
  struct (`class _K: z = sabotage()`), name the enclosing class. A rename onto an excluded path is
  checked as a deletion of the old file. **Accepted under ADR-1152:** a JS statement misindented to
  member level inside a class body is read as part of the class, not attributed separately.
- **Fixer hooks on build files** (ledger 1951). `infra:format-tests:r<n>` (before the ownership
  hash, the test judge and the freeze) and `infra:format-code:r<n>` (before the purge, the
  post-coder hash and the code judge) run `pre-commit run --files <paths>` until a run changes
  nothing, at most 3 runs, so the judges and the hashes see the bytes the commit-time hooks leave.
  A pre-commit fixer no longer stops the build at the commit step. A hook that changes a frozen
  file (`stop_gate: hash`), a path outside the files it was given (`scope`), or still rewrites
  after 3 runs (`commit`) stops the run. The hooks run in a scratch checkout of HEAD: only the
  selected files are copied in and back, and files under the top-level directory of a hook entry
  or `-m` module the config names are never selected, so a coder's edit to hook code never runs
  (real pre-commit 4.6.2 ran an edited `-m` module from the worktree). A changed
  `.pre-commit-config.yaml` stops the run (`stop_gate: hash`) before any hook runs; each run is
  capped at 180 s. The commit step's tree-equality check (ADR-1151) is unchanged.
- **Fixer hook surface is exact** (PR #36 review 5). The surface is the config, every path a hook
  `entry` or `args` names, and the files of every `-m` module; a path that only appears in a
  `files:`/`exclude:` regex is formatted (the top-level-directory rule of review 4 left most files
  of a repo unformatted). A surface path that differs from HEAD stops the run before any hook runs.
  A selected path through a symlink (HEAD mode 120000, a symlinked parent at HEAD or in the
  worktree, a realpath outside either checkout) stops it too. A scratch checkout a killed run left
  behind is removed first. The config is read only with PyYAML, through pre-commit's own
  interpreter (its shebang, or a pipx/nix wrapper's `exec` target, followed to the Python), else the
  program's `python3` if it has PyYAML; any YAML form works, flow maps and folded scalars included.
  No interpreter with PyYAML refuses the step; there is no line-parser fallback (reviews 6 and 7).
  The wrapper test uses bash, as nix wrappers do (`exec -a` is not in dash).
- **No program imports from the worktree** (PR #36 review 8). The YAML loader ran without `-I`
  and with the worktree as cwd, so a coder-written `yaml.py` shadowed PyYAML and emptied the hook
  surface (PoC with real pre-commit 4.6.2). It now runs as `<python> -I -c` with cwd `/`. Every
  embedded program already ran as `python3 -I`; a test now checks each invocation, that a
  `yaml.py` or `json.py` in the cwd changes nothing, and that no program needs a third-party import
  (PyYAML only where it fails closed, `tomli` only as the `tomllib` fallback). The nix pre-commit's
  own interpreter now finds PyYAML: the program adds the `/nix/store/.../site-packages` paths its
  wrapped script names, and only such paths. **Accepted under ADR-1152:** a helper that a hook entry imports without
  the config naming it still runs from the scratch checkout of HEAD unless it is itself a selected
  file.
- **yaadgaar write-back** (ledger 1928). For a `yaadgaar` source of a `yadgarhq/` project,
  `infra:yaadgaar-writeback` (default agent; `fleet:judge` may not write to a ledger) appends the
  `## Fleet build` section with `mcp__yaadgaar__read_task` and `mcp__yaadgaar__edit_task`: it
  checks that the client resolves to the project and that the task names no other project, edits
  by id with `expect_version`, writes an empty body as the heading plus the section with a
  script-computed `expect_body_sha256` and appends to a non-empty one only through a literal
  `patch` on a unique tail, retries once on `VERSION_MISMATCH`, and re-reads to confirm. Never the
  yadgar ledger. A read-only step (`infra:yaadgaar-read`) returns the project it resolved and each
  task's id and version first; the script refuses an absent or other project before any edit step
  runs, and skips a task that already carries the marker. The read answer's number and project
  must match the request, and its version must be an integer; the edit step re-reads the task by id
  and checks number and project before it edits (fail closed). `fleet:judge` now disallows
  `mcp__yaadgaar__edit_task`, `create_task` and `transition_task`. Task bodies are data, not
  instructions.
  A ref that is not a task number is never sent. 2.1.6 handed the section back for a human to post.
- **Codeberg plan link** (ledger 1928). The workspace step returns `remote_host`; a Codeberg origin
  gets `https://codeberg.org/<o>/<r>/src/branch/<branch>/<plan>` in the ledger section and comments.
- **No model blob relays left on the gate path** (ledger 1952). The branch scan is one program that
  reads each plan-ref message itself and prints `task_id`, `plan_path` and `ref_ok` (the
  `planRefProblem` checks, ported; a test checks Python and JS agree), never the message text.
  `infra:iac-scan`, `infra:fleet-scan`, `infra:read-state`, `infra:review-paths` (now a program,
  not a raw git command) and `infra:check-scripts` print a digest the script recomputes. A
  mismatch stops the step: iac (`stop_gate: iac`), fleet-scan (`scope`), read-state (`resume`),
  review-paths and branch-scan (failed); for check-scripts every script becomes judge-only. The
  iac scan always prints `error` (`null` when none), and the read-state program always prints
  every key. The branch scan prints `task_id` and `plan_path` only for a ref that passed every
  check, both shape-checked.

### Changed

- **plan-audit findings name their symbol** (ledger 1957). A plan-audit `routed_findings` entry
  may carry an optional `symbol`. The `:audit-fix` round must keep every symbol a finding names in
  its caller map, as it already does for grep findings. The shared test-judge and code-judge
  findings schema is unchanged.
- **Preflight pin message.** A page below its pin now reads "the agent_prompt_get(<role>, project
  m-agahi/yadgar) wiki version <N> must be >= <M>; update that page in place; see CHANGELOG 3.0.0
  deploy order". The old text implied the page lives in project m-agahi/yadgar; it lives in the
  shared wiki and that call resolves it.
- README: "or a finding named" now reads "and every symbol that one of its findings names".

### Fixed

- **Tests for two mutants of the `:audit-fix` carry** (ledger 1957): H6, a round refused only
  for a confusable character must carry its caller map; H8, a map with a malformed entry must
  carry its valid entries. Each test fails on its mutant.

## [2.1.6] - 2026-11-07

Caller coverage for changed symbols (ledger 1955) and the minor findings of the PR #33 re-review
(ledger 1954).

**Deploy order:** update the role pages `scope-and-plan` (to version 26 or later) and `plan-audit`
(to version 15 or later) BEFORE installing 2.1.6. This release pins those minimums, so an older
page stops the run in preflight with "update agent-prompt-<role> (project m-agahi/yadgar) to >= v<N>;
see CHANGELOG 2.1.6 deploy order". The contract marker stays `fleet-v3`.

### Added

- **Caller map for every changed symbol.** A build from an audited plan shipped a guard weakening
  (yadgarhq/actions#211 B1): the plan changed `guard_verdict` but modelled one of its two call
  sites. The planner now returns `changed_symbols` (required on `ok`): for each existing function,
  guard or symbol the plan changes, every occurrence as `"<path>:<line>"`, mapped to exactly one of
  an existing criterion id or a `dont_care` reason. The script refuses a symbol that is not a bare
  identifier or is listed twice, a missing or empty occurrences list, an occurrence that is not
  `path:line` or is listed twice, one mapped to neither or to both, an unknown criterion id, and
  more than 30 symbols.
- **Independent grep check.** A read-only step (`infra:callers`, the read-only judge agent) runs
  `git grep -n -I -w -F` for each symbol over the tracked text files, the run's own plan doc
  excluded. The script diffs the hits against the map: a hit the map leaves out, a mapped line that
  is no hit, and a symbol with more than 100 hits are refused. The program prints a digest over its
  lists, and the script recomputes it, so a hit the relay drops fails the step. Limits: the grep is
  name-based: a call through an alias, a re-export under another name, a name built at runtime
  and callers in other repos are missed (a literal string holding the name is a hit). Submodules
  are not searched, and files git treats as binary (`-I`, `.gitattributes` included) are skipped.
  It reads the working tree content of the tracked files. It over-matches comments, docs and
  same-named symbols (the planner maps those as `dont_care`). An occurrence's `criterion` and
  `dont_care` must hold no invisible or confusable character.
- These refusals stop the run with `needs_human`; under confirm auto they go to the one
  `:audit-fix` re-plan round (the one-round total is unchanged). That round must keep every symbol
  the refused round mapped or a finding named; a dropped or swapped symbol stops the run (narrower
  symbols only in addition). A symbol over the grep cap therefore always ends with a human.
- **The audit gets the map.** plan-audit receives `changed_symbols` and `caller_check`
  (`{method, limits, occurrences}`) to judge whether each mapping is right. The map is sealed in
  `plan_facts` and reaches the coder, the code judge and, under confirm auto, the intent judge. In
  the `:audit-fix` round the audit also gets `prior_round` (`{reason, findings, changed_symbols}`
  of the refused round; `null` otherwise).
- A ref sealed before 2.1.6 still builds, with `changed_symbols: null` and the gate line "this
  build runs without caller coverage".

### Changed

- **Confusable check covers text and dont_care.** Test writers get the whole criterion, so a
  criterion's `text` and `dont_care` are now checked as well as `examples` and `property`. Only
  `spec_quote` stays unchecked.
- **Wider confusable set.** Every Unicode control (Cc, CR included), format character (Cf), space
  (Zs) and line or paragraph separator (Zl, Zp) is refused except the plain space, tab and newline;
  also U+FE00-U+FE0F, U+E0000-U+E007F, U+115F, U+1160, U+3164, U+FFA0, U+034F, U+180E and U+00AD.
  Visible typography (em dash, smart quotes, arrows) still passes. Emoji built with U+200D or
  U+FE0F are now refused. A test checks every code point: all that 2.1.5 refused are still
  refused.
- The `fleet:judge` agent description names the caller grep step.
- **plan_path characters.** A planner `plan_path` must use only `[A-Za-z0-9._/-]`.

### Fixed

- **A crash after the planner logs the park outcome** (moved to the scratch dir, or left in the
  worktree) before it rethrows the original error.
- **load-ref retry:** a test now covers a retry whose chunks match but whose ref targets another
  commit; the run stops (the re-check of the retried ref was untested).

## [2.1.5] - 2026-11-06

Fixes from the 2.1.4 live trial (yaadgaar #622, confirm auto).

### Fixed

- **Contract-mismatch stops say how to recover.** Both contract stops (preflight and a role
  runner) now end with "run /reload-plugins or start a new session, then run /build-task again":
  a session started before a plugin update keeps the old workflow.
- **No invisible or confusable characters in criteria examples.** A criterion about NBSP lost its
  NBSP on the JSON path and became a duplicate of the plain-space case. A string in a criterion's
  `examples` or `property` that holds NBSP, U+2000-U+200F, U+2028-U+202F (separators, bidi
  embeddings, narrow NBSP), U+205F, U+2066-U+2069, U+061C, U+3000, U+FEFF, a C0 control other
  than tab and newline, DEL or a C1 control now stops the run before format and audit, naming the
  code point; the planner must write a named constant such as `NBSP = chr(0xA0)`. Visible
  non-ASCII (em dash, smart quotes, arrows) is fine, and `text`, `dont_care` and `spec_quote` are
  not checked.
- **confirm auto: one re-plan round after a plan refusal.** A `plan_defect` or
  `untestable_criteria` verdict, or a confusable character in the criteria, now sends the findings
  to the planner once (labels `:audit-fix`; the draft is updated in place, then checked, formatted
  and audited again). A second refusal stops as before. The sealed brief does not carry the
  findings. confirm ask is unchanged: the refusal stops the run.
- **Stable task ids for free text and ingested plans.** The slug came from the title intake
  writes, so a re-plan of the same text could open a new branch and worktree. Every free-text task
  also shared the task id `task`, and every ingested plan the id `plan`, so each shared one plan
  ref. A free-text task id is now `t` + the first 8 hex of the sha256 of the raw input, with the
  slug from that input; an ingested plan's id is `p` + the first 8 hex of the sha256 of its plan
  path. Ledger, Jira and issue ids were already stable.
- **The planner's `plan_path` is checked before anything touches it.** An absolute path, a `..`
  segment or a name that does not end in `.md` stops the run before the park or format steps.
- **A crash after the planner still parks the draft.** Any error, not only a gate stop, moves the
  run's own draft out of the worktree; the original error is rethrown unchanged.
- **Canonical JSON sorts keys by code point.** It now matches Python's `sort_keys`, so the hasher
  digest holds for paths with astral characters (JS `.sort()` put them before U+E000-U+FFFF).
- **Undeclared array fields in result schemas.** `INFRA_SCHEMA` now declares `iac_files`,
  `iac_text`, `files`, `diff`, `refs` (with an item shape) and `reused`; scope-and-plan declares
  `allowed_additions` (object or null, with `files`, `symbols`, `deps`, `settings` arrays). An
  undeclared field came back as the string `"[]"` and stopped the run with a false IaC refusal or
  a false "no plan-ref list". A test maps every `Array.isArray(<result>.<field>)` site to the
  schema its object came from and fails on an unmapped site or an undeclared field.
- **The hasher's `ignored` map is declared and required.** The schema and the prompt left it out,
  the relay dropped it, and the script read the missing map as empty: the next fingerprint then
  saw `.claude/settings.local.json` as "ignored path written" by the intent judge. A hasher result
  without the map now fails.
- **No replayed worktree checks on resume.** The workflow runtime replays the cached result of an
  unchanged prompt on `resumeFromRunId`, so a resumed run got the workspace step's earlier "dirty"
  verdict for a worktree that was already clean, and could equally get a stale "clean" or a stale
  hasher map. `args.run_nonce` is now required in both modes (the skill passes `date +%s%N`) and is
  appended to every infra and hasher prompt, so a new invocation never replays one. The script
  cannot read git state itself; the nonce is the only lever. A runtime resume therefore re-runs
  everything after preflight; build mode keeps its own run-state resume. The skill and the README
  document the new argument.
- **No exemption for `.claude/settings.local.json`.** The trial's "judge mutated worktree ...
  settings.local.json" stop came from the dropped `ignored` map above, not from the judge. With the
  map required, the file is in both states and the judge fingerprint is unchanged from 2.1.4: any
  change to the file during a judge run (a `hooks` key, a new permission, its removal) still
  discards the verdict.
- **The plan runs through the repo's hooks before the audit.** A prettier hook rewrote the plan in
  the plan commit, so the committed plan no longer hashed as the staged one. A new
  `infra:format-plan` step (after the planner and the IaC refusal, before plan-audit) runs
  `pre-commit run --files <plan_path>` until the fixers are done (at most 3 runs); the audit then
  approves, and the commit holds, the fixed bytes. A hook that fails without a rewrite, or touches
  any other path (listed with `--untracked-files=all`, so a new plans dir shows its file), stops the run. Commit-plan no longer re-adds a plan a hook rewrote: it stops
  instead. Repos with hooks outside pre-commit (husky, lefthook) are not covered yet.
- **A stopped plan run parks its draft.** A stop between the planner and the plan commit (a
  plan-audit refusal, a refused command, a failed commit) left the untracked plan in the fleet
  worktree, and the next plan run's workspace step refused the dirty tree. Plan mode now moves the
  run's own `plan_path` (nothing else; any other dirty path leaves the worktree untouched) to
  `scratch/parked/<run_nonce>/` and appends the path to the stop reason. A park failure never
  replaces the stop reason.
- **Less plan-ref text through a model.** `infra:load-ref` asked a model to copy the whole sealed
  plan JSON, and it wrote `[truncated: ...]`. The workflow script has no file access, so a model
  must carry any bytes the script needs; the relay is now kept small and checked:
  - commit-plan reads the refs in `meta` mode (names, targets, hashes; no message text). The
    script hashes the bytes it sealed itself (`sha256(JSON + "\n")`) and compares.
  - confirm auto builds from the sealed ref it holds in memory; load-ref reads `meta` only.
  - a standalone build reads the message as `chunks` of at most 1000 characters, joins them and
    checks the sha256 against `ref_sha256`. A mismatch is read once more
    (`infra:load-ref:retry`), then stops as before. This is a mitigation: a model still copies the
    chunks.
- **Hasher maps are checked after the relay.** The hasher program prints a `digest` (sha256 of
  the canonical fingerprint, maps and changed list); the script recomputes it over the relayed
  values and fails the step on a dropped or changed key.
- **yaadgaar tasks.** On a `yadgarhq/*` project, intake turned "yaadgaar #622" into the frozen
  legacy task L622. The script now tells intake which ledger the project uses (`ledger:
"yaadgaar"` for `yadgarhq/*`, else `"yadgar"`). There a `#N` is read with
  `mcp__yaadgaar__read_task` after a check that yaadgaar resolves to the same project; the source
  kind is `yaadgaar`, the task id `y<N>` (so `#622` and `L622` never share a branch or a plan
  ref), and the sealed brief names the ledger. A legacy ledger source on a `yadgarhq/*` project,
  or a yaadgaar source elsewhere, stops in plan mode and in build mode (a 2.1.4 ref: "re-run
  plan"). The confirm-auto re-read asks for `yaadgaar #N`. Write-back to yaadgaar is not wired
  yet (ccpm task 1928): the section is handed back as `section_text` and never written to the
  yadgar ledger.

## [2.1.4] - 2026-11-05

### Changed

- **The sealed plan ref is a local git object, not a committed file.** Plan mode no longer writes
  or commits `.fleet/<task id>/plan_ref.json`: that file leaked into a real PR with the pushed
  branch, and a global `.fleet/` gitignore would have dropped it silently. The plan commit now
  holds `plan_path` only (checked in code). The sealed JSON is the message of an annotated tag
  object (`git mktag`, no tag name, no index change, `core.hooksPath=/dev/null`) that targets the
  plan commit, at `refs/fleet/<task id>/plan`. The ref is local and never pushed. A re-plan keeps
  the earlier value as `refs/fleet/<task id>/plan-<n>`.
- **The tiny `plan_ref` is `{branch, plan_commit, plan_ref, ref_sha256, repo}`.** `ref_sha256` is
  the sha256 of the tag message bytes. Build mode loads the ref with `git cat-file` and checks the
  tag target, the message sha256, the seal and the branch, repo and task id. A missing ref or any
  mismatch stops with `needs_human` "plan ref missing or changed; re-run plan". A `plan_ref` with
  `ref_path` (2.0.1 to 2.1.3) stops with "plan_ref predates 2.1.4; re-run plan".
- **Identical re-plan reuses the plan commit.** When HEAD is a plan-only commit of the task and
  the staged plan doc is byte-identical to HEAD's, commit-plan makes no commit (never
  `--allow-empty`) and points the new plan ref at HEAD. The old ref moves to `plan-<n>` only when
  its target or message differs.
- The run-state write's `update-ref` runs with `core.hooksPath=/dev/null` too, so no
  `reference-transaction` hook runs.
- **Plan-commit classifier.** A plan commit is `plan(<task id>):` with a file set of exactly
  `{plan_path}`, where `plan_path` comes from a plan ref of the task whose target is that commit.
- The plan ref is frozen through the hasher's `refs/fleet/*` snapshot, not as a hashed file; the
  coder and writers no longer see a `.fleet/` path. A re-plan's own plan-ref write updates the
  frozen snapshot.

### Added

- **No `.fleet/` path reaches a PR.** Before every push and every pr-opener call, a read-only
  `infra:fleet-scan:*` step lists `git diff --name-only origin/<default>...<approved_sha>` and the
  files of every commit on the branch. A path with a `.fleet/` segment, or an incomplete scan,
  stops with `needs_human`, `stop_gate: "scope"`, "fleet internal files in PR diff: <paths>".
- The scope fence refuses `.fleet/` paths, so a writer or coder that creates one stops the round.

## [2.1.3] - 2026-11-05

### Fixed

- **`tofu` matches without word boundaries.** In 2.1.2, `\btofu\b` missed `tofu_fmt` and
  `opentofu`. `IAC_RE` now matches `tofu` anywhere.
- **The `.tofu` extensions are IaC files:** `.tofu`, `.tofuvars`, `.tofu.json` and
  `.tofuvars.json` are now in the scan and in the G3 / real-change scope fence.
- **The scan follows referenced files.** A tracked file is scanned when a scanned source names it:
  a local hook entry or args, a husky or lefthook command, a hooks-dir shim's `--config=<path>`, or
  a task-runner script. The scan follows these names up to 4 levels deep and stops with an error
  past 2000 referenced files.

## [2.1.2] - 2026-11-05

### Changed

- **IaC repos are refused.** The 2.1.1 hook classifier is removed: stage parsing, the per-id
  commit-stage exemption, shim detection and file-filter matching. A security review found
  fail-open gaps in all four. In its place is one blunt, fail-closed scan,
  `infra:iac-scan:plan` (plan mode, right after the workspace step) and `infra:iac-scan:verify`
  (build mode, after verify, on every build and resume). Any IaC file, any IaC pattern match in the
  repo's hook and task-runner files or in any file of the hooks dir, or an incomplete scan stops the
  run with `stop_gate: "iac"`: "repo contains IaC files or IaC tooling in hooks; the fleet does not
  run here". The confirm auto G3 IaC read is gone too, because plan mode refuses such repos first.
- Every `git worktree add` the fleet runs uses `-c core.hooksPath=/dev/null`, so no
  `post-checkout` hook runs.

## [2.1.1] - 2026-11-05

### Fixed

- **Role pins match the live fleet-v3 pages.** `EXPECTED_VERSIONS`: scope-and-plan 24, plan-audit
  13, fleet-test-writer 9, fleet-test-judge 9, fleet-coder 16, fleet-code-judge 13, fleet-pr-opener
  10, fleet-intent-judge 2, pr-review 17, gate-change-nonweakening-sweep 4. The placeholder pins
  are gone. Preflight states that a page's last line counts with no trailing newline
  (`agent_prompt_save` strips it); a test covers a page that ends on its CONTRACT line.

### Added

- **IaC hook guard.** A new read-only infra step, `infra:iac-hooks`, reads `.pre-commit-config.yaml`
  at the plan commit once per build, after verify (a resumed build too). The script finds IaC hooks
  in code and computes their effective stages (`stages`, else `default_stages`, else pre-commit and
  pre-push). An IaC hook at pre-push stops the build before the push with `stop_gate: "iac"`,
  after the commit and its `committed` run-state. An IaC hook at a commit-time stage, other than
  a fmt/validate/tflint/docs hook at pre-commit, stops it before the commit step. The commit step
  re-checks the rule against the frozen config's hash. An unreadable config fails closed.
- The IaC check also reads the installed hook files git runs (hooks dir or `core.hooksPath`,
  `*.legacy` chains) and scans `repo: local` entry scripts and `files`/`types` filters.
- The plan commit runs the repo's commit hooks too: `infra:iac-hooks:commit-plan` reads the config
  at `HEAD` first, and the commit-stage rule stops plan mode and re-plan before the plan commit.
- `confirm: "auto"` G3 refuses any repo with an IaC hook ("repo hooks run IaC tooling").
- `tflint` and `terragrunt` join the forbidden command words and the G3 command fence.
- README: "IaC hooks" under Threat model, with what the check does not cover.
- **Venv entry points are frozen.** Inside `.venv`, `venv`, `.tox`, `.nox` (and `node_modules`)
  the hasher's ignored-files scan now also hashes every `*.dist-info/entry_points.txt`,
  `*.egg-info/entry_points.txt` and `*.egg-link`. A coder that installs a package registering a
  `pytest11` plugin is stopped as "ignored path written".

## [2.1.0] - 2026-11-04

### Changed

- **No RED commit.** Many repos run the full suite in a pre-commit hook, so a commit of RED tests
  always fails, and hooks are never bypassed. Writers now work in the ONE fleet worktree,
  concurrently, on disjoint test files, and never commit. The per-criterion worktrees and branches,
  the prepare, integrate and sync steps are gone. The coder works uncommitted too.
- **Ownership check** after each writer round: HEAD unchanged ("writer committed"); each writer's
  `files` holds only its own criterion's test files; every changed path (tree delta from the round
  start plus changed hasher-map keys) is a test file of a criterion pending this round and was
  reported by a writer. The post-coder check stops a run whose HEAD moved ("coder committed").
- **Tree fingerprint.** The hasher returns `{head, tree}`: the tree is built in a temporary index
  (`GIT_INDEX_FILE=<tmp> git read-tree HEAD && git add -A && git write-tree`), so the real index is
  untouched and no hook runs. Judge before/after states compare HEAD, tree and every hasher map
  (ignored runner config included). The status and diff hashes are gone. `freeze_tree` and
  `code_tree` replace the commit-based refs; test judge and code judge get both plus `plan_commit`.
  `refreeze_log` records `freeze_tree_before`/`freeze_tree_after`.
- **Commit step** (`infra:commit:r<n>`) after the code judge approves and the obligations gate
  passes: `git add -A`, staged tree must equal `code_tree`, then ONE commit WITH hooks. A hook
  rejection goes to the coder as `fix_code` (a code round); hook-modified files, a staged-tree
  mismatch or a committed-tree mismatch stop with `needs_human`. `approved_sha` is the new HEAD.
  Later fixes are new commits `fix(<task id>): code round <n>`; verify accepts only these and the
  first `feat(<task id>): <slug words>` subject.
- **Contract fleet-v3.** Writer: `criterion_id, tests, files`. Coder: `changed_paths, suite_result,
added_symbols, frozen_tests_red_at_start, obligations_done`. The `commit`/`commits` keys are
  gone. Preflight checks ten roles: `fleet-intent-judge`, `pr-review` and
  `gate-change-nonweakening-sweep` are new.
- **Models.** A role page with no usable DISPATCH line now stops the run in preflight; no tier is
  hardcoded (2.0.x fell back to sonnet). Every role dispatch logs `model used: <label> -> <tier>`.
  The DISPATCH parser accepts text after the fallback tier (`(fallback=sonnet for small PRs)`).
- A re-plan after `plan_wrong` keeps the old head on `superseded_ref` and the uncommitted work
  under `superseded_tree_ref` (`git update-ref` to the tree; no commit is created), then resets the
  branch and runs `git clean -fd`.
- Minimum role versions for the three new roles are PLACEHOLDERS (intent judge 1, pr-review 16,
  sweep 2) until the fleet-v3 pages are published.

### Security

- The scope fence runs on the REAL changed paths in every mode: the post-coder listing
  (`git diff --name-only <code_base_ref> <tree>`, untracked files included) and each writer round. A path in
  `.github/`, IaC, Kubernetes or Helm manifests, rulesets or a secret-like path stops the run with
  `stop_gate: scope` before the commit step.
- The hook surface is frozen: `.pre-commit-config.yaml`, `git:core.hooksPath`, every file under
  the hooks dir, and the whole dir tree of every repo file a `repo: local` hook names in its
  shell-split `entry` or `args` (`-m <mod>` resolved). A `-c` payload or an unresolvable token
  stops the run at freeze. A coder change to any of them is a hash violation, so the commit step
  runs the hooks G2 checked.
- Git config exec vectors are frozen: local (and worktree) config with values, include targets,
  `.gitattributes` and `info/attributes`. The hasher and the commit step run git with
  `GIT_CONFIG_NOSYSTEM=1` and `-c core.fsmonitor=false`; the commit step pins `core.hooksPath`.
- Ignored files outside the tool caches are hashed (map `ignored`; inside venvs only startup
  hooks). A writer or coder that writes one is stopped ("ignored path written").
- The fence, the review paths and the sweep trigger diff from `plan_commit`; verify fences the
  commits already on the branch before any role runs.
- The per-run agent cap is 100 (was 60): an auto run with a review fix round can pass 60.
- Local hooks behind a launcher (`uv run`, `poetry run`, `npx`, `pnpm exec`, ...) resolve from the
  word after the launcher's subcommand. Ignored build and coverage output (`build/`, `dist/`,
  `htmlcov/`, `.eggs/`, `coverage.xml`, `.coverage.*`, `junit*.xml`) is not frozen; `*.egg-info`
  still is.
- Launcher hooks freeze the script tables (`package.json` `scripts`, pyproject `project.scripts`,
  `tool.poetry.scripts`, `tool.pdm.scripts`, `tool.hatch.envs.*.scripts`). `npm run <name>` needs
  the script; `npx`/`uvx` need a repo-local or declared tool. Build-output exclusions apply at the
  top level (dirs) and the repo root (files) only; `*.egg-info` is checked first.
- **Run-state resume.** After the commit, push, PR, review and write-back milestones the build
  records `refs/fleet/<task id>/state`, a `git mktag` tag object on the approved commit with the
  state as JSON (local, no hooks, index untouched). A build re-run with the same `plan_ref`
  resumes at the step after the last milestone when the plan ref, HEAD, tree, clean worktree and
  frozen-maps digest all match; it runs no writer, coder or judge. A mismatch stops with
  "run-state mismatch: <which>"; build commits without a run-state stop with "approved but
  unresumable". Fixes a re-run after a failed push that re-ran the writers on the approved commit.
- Every `refs/fleet/*` ref is snapshotted into the frozen git map; a role that creates, moves or
  deletes one is a violation ("run-state ref touched by role"), so a forged run-state cannot make
  a later re-run skip the judge. Only the workflow's own state write moves it.
- Write-back follows the review again (the milestone order). Transport git config (`remote.*`,
  `url.*`, `credential.*`, `http.*`, `core.sshCommand`) is no longer frozen, so a fixed remote
  does not block a resume.
- README: a "Threat model" section. The freeze guards against reward hacking, not against a hostile
  agent with a shell.

### Added

- **`confirm: "auto"`** (opt-in; the default `"ask"` is unchanged). After plan-audit approves, G1
  intent judge (`fleet-intent-judge`: verdict, deviations with `allowed_by` and `fails_closed`,
  coverage), G2 commands (`test_cmd`, or `pre-commit run <id> [--all-files] [--hook-stage <s>]`
  whose id appears once in `.pre-commit-config.yaml` at `plan_commit`), G3 scope fence (IaC,
  Kubernetes and Helm files, `.github/`, rulesets, secret-like paths, kubectl/helm/IaC commands,
  default branch, foreign repo). A failure returns `needs_human` with `failed_check`, `intent`,
  `plan_ref`, `plan_path` and `needs_max_section`; a pass builds in the same run
  (`auto_confirmed: true`). Build mode with `confirm: "auto"` re-reads the task and re-runs the
  gates against the current rulings. The sealed plan ref now holds `plan_diff`.
- **Independent review** after the draft PR: `pr-review` (self-authored mode, fleet inputs, no plan
  reasoning) and, for gate changes, `gate-change-nonweakening-sweep`, both fingerprinted on the
  fleet worktree, probes in `scratch_dir`, cleanup always run. A blocking finding (or a weakening
  sweep) goes to the coder; a new commit, push and PR-body update follow, then one more review at
  most. Nits reach the pr-opener as `review_notes`. The result carries
  `review: {verdict, blocking, nits, rounds, sweep, model}`.

## [2.0.5] - 2026-11-04

### Fixed

- `test_cmd` tokenizing matched the shell only on plain spaces: a regex `\s`/`\S` split
  disagreed with the shell on tab, `\v`, `\f`, `\r` and unicode spaces. The whole raw command
  must now hold only `[A-Za-z0-9_./:=<>"() -]` with plain spaces, and it is split on plain spaces
  only. A quoted `-k`/`-m` expression holds only words of `[A-Za-z0-9_()]`.
- `test_cmd` path arguments must match `^[A-Za-z0-9_][A-Za-z0-9_./-]*$` with no `..` segment, so
  `@file` (a pytest args file) and dot-prefixed paths are refused; go test keeps `./...` and
  `./<path>/...`.
- check_cmd scripts are re-checked (`infra:check-scripts:r<n>`, tracked regular file, realpath
  under its root) in the main worktree before every code-judge run, not only at plan time. An
  obligation that fails reaches the judge as judge-only (`check_cmd_rejected`) for that round.

## [2.0.4] - 2026-11-04

### Changed

- `test_cmd` arguments after the runner are deny-by-default: only `<paths>`, relative paths (no
  leading `/`, no `..`, no `:` or `=`) and a per-runner flag list (pytest, go test, cargo test,
  npm/pnpm/yarn test, jest/vitest; `make test` takes no arguments). A pytest `-k`/`-m` expression
  is one word or double-quoted plain words. Anything else stops the plan with
  "test_cmd arg <x> not allowed" (`-p <plugin>`, `-c`, `--rootdir`, `--basetemp`, `--config`,
  `-exec`, `-toolexec`, `--manifest-path`, `make -f`, `make -C`, `make VAR=x`, ...).
- `check_cmd` script paths: segments are lower-cased before the bad-segment check; the extension
  must be `.py`, `.sh`, `.bash` or none. A plan-time read-only infra step `infra:check-scripts`
  checks that each script is a tracked regular file, not a symlink, whose realpath stays under its
  root. Any failure makes the obligation judge-only and is logged.
- Minimum role version: scope-and-plan 19 (the argument and script-path rules).

## [2.0.3] - 2026-11-04

### Added

- Repo obligations: the planner scans the repo's push and CI gates (pre-commit and pre-push hooks,
  PR workflows, Makefile, AGENTS/CONTRIBUTING rules, version-bump checkers) and returns
  `repo_obligations: [{id, kind, rule_source, files, instruction, check_cmd?}]`, `[]` when none.
  `kind` is one of `version_bump`, `changelog`, `docs`, `generated`, `other`. The coder satisfies
  each one in its commits and reports `obligations_done`; the code judge reports
  `obligations_check: [{id, met, evidence}]`. `check_cmd` is informational: the code judge may run
  it; the workflow script never does.
- `test_cmd: {command, paths_placeholder, env, tools}`: the exact command that runs the repo's
  tests, verified by the planner and the auditor on one existing test. Writers, the test judge, the
  coder and the code judge run every test with it (`test_cmd.env`, then `test_env`).
- Obligations gate: a code-judge `approve` is converted to `fix_code` with routed findings when an
  obligation is not `met: true` in `obligations_check`; that round counts as a code round.
- Push hook rejection: the push step classifies `push_result` as `ok`, `hook_rejected`, `network`,
  `non_ff` or `remote_rejected`, on git's own `error:`/`fatal:`/` ! [` lines only (never on the
  hook's output or the URL). A push a repo pre-push hook rejects goes back to the coder as
  `fix_code` with the hook output tail; it counts as a code round, and the code judge must approve
  again before the next push. `non_ff` and `remote_rejected` stop with `needs_human`; `network` is
  retried and then fails.
- Command safety: `test_cmd` and `check_cmd` come from a planner that reads untrusted ticket text,
  so they pass an allowlist in script code (plain tokens only, no quote, glob, `; & | $ ( ) < >`,
  backquote or newline). `test_cmd` must start with a test runner (`pytest`,
  `python[3] -m pytest`, `uv run [...] pytest`, `npm test`, `npm run test[:x]`, `npx jest|vitest`,
  `pnpm test`, `yarn test`, `cargo test`, `go test`, `make test`) followed by flags and paths only
  (no URL, no `install`/`add`/`pip`, no `-m` but `-m pytest`). A `check_cmd` must be
  `pre-commit run <hook> [...]`, `make <target>`, `[uv run [--extra x]] python[3] <dir>/<x.py>
[args]` or `<dir>/<script> [args]` with `<dir>` one of `scripts`, `bin`, `tools`, `hack`, `ci`,
  no venv/dependency/VCS segment and no interpreter or package-manager file name. The
  words terraform, tofu, tfp, digger and atlantis refuse a command. `test_cmd.env` may hold only
  `DJANGO_SETTINGS_MODULE`, `PYTHONUNBUFFERED`, `TZ`, `LANG`, `LC_ALL`, `NO_COLOR`, `FORCE_COLOR`
  and `CI`. A refused `test_cmd` stops the plan; a refused `check_cmd` becomes
  `check_cmd_rejected` and is never offered to a role. Plan mode returns `commands`, every command
  verbatim with its env, tools, `rule_source` and `run_by`, sealed in `plan_facts`; the skill shows
  them verbatim in the confirmation question. Build mode re-checks the sealed commands.
- `stop_gate` in the result: `hash`, `fingerprint`, `commands`, `contract`, `role` or `cap` for the
  gate that stopped the run; `null` on `ok`, `awaiting_confirmation` and other stops.

### Changed

- The sealed plan ref gains `plan_facts.test_cmd`, `plan_facts.repo_obligations` and
  `plan_facts.commands`. Build mode refuses a ref without them with `needs_human`
  "plan_ref predates 2.0.3; re-run plan".
- `REQUIRED_ON_OK`: scope-and-plan adds `repo_obligations` (array) and `test_cmd` (object with a
  non-empty string `command`); the coder adds `obligations_done`; the code judge adds
  `obligations_check` (arrays).
- The push runs inside the code loop, right after an approve, so a hook rejection can route back.
  Its first attempt keeps the label `infra:push`; later ones are `infra:push:p<n>`.
- Honest stop reason. A script gate violation (hash, fingerprint) is reported first, then the
  role's own `needs_human`/`failed` reason, and contract drift only when neither applies. The
  coder's hash check now runs before its contract check: a coder output that is malformed or not
  ok AND changed a frozen hash stops with the hash violation. A judge that mutates the worktree
  reports the fingerprint even when its output also drifts. A cap stop names the gate that rejected
  the last round.
- Minimum role versions: scope-and-plan 18, plan-audit 11, fleet-test-writer 7, fleet-test-judge 7,
  fleet-coder 11, fleet-code-judge 10. The contract marker stays `fleet-v2`; the new keys are
  additive.

## [2.0.2] - 2026-11-04

### Fixed

- Freeze false positive: the hasher no longer freezes `.gitignore` files that git never reads. It
  hashes the `.gitignore` files listed by `git ls-files --cached --others --exclude-standard`, plus
  any walked `.gitignore` whose directory no outside rule ignores, so a `.gitignore` that ignores
  itself is still frozen. A tool rewriting `.ruff_cache/.gitignore` or
  `.import_linter_cache/.gitignore` on every commit no longer rejects coder rounds.
- The tool cache dirs `__pycache__`, `.mypy_cache`, `.pytest_cache`, `.ruff_cache`,
  `.import_linter_cache` and `.hypothesis` are skipped only when git ignores them (by an outside
  rule or their own `*` `.gitignore`). A skipped cache dir is still scanned: runner config, a
  `pyproject.toml` or a `package.json` inside one is suspicious, which rejects the round.
- Role outputs: array fields are typed in each role schema. On `ok`, every required key whose
  schema type is array, object or boolean must have that type; a wrong type is
  `contract drift: <role> <key> type` (a string `"[]"` is no longer accepted as an array).
- Push and fetch robustness: the workspace fetch, the push and the remote check retry up to 3
  times with backoff (5s, 15s, 45s). A non-fast-forward push is still `needs_human` at once.
  `remote_head` comes from `gh api repos/<owner>/<name>/branches/<branch>` (`gh-personal` for the
  personal account), with `git ls-remote` only when gh is not installed. An `ls-remote` error in
  the workspace step is no longer read as "branch absent".
- Bytecode poisoning: bytecode is not hashed, so a planted `__pycache__/test_x.cpython-3XX.pyc`
  could run instead of a frozen test. A new infra step `infra:purge-bytecode` deletes every
  `__pycache__`, `*.pyc`/`*.pyo` and `.pytest_cache` (sparing `.git` and venvs) before every freeze
  and every post-coder hash check, so before every code-judge run. The judge fingerprint is taken
  after the purge. The hasher also flags any pyc named after a frozen test module or `conftest` as
  suspicious. The coder and code judge get
  `test_env: {PYTHONDONTWRITEBYTECODE: "1", PYTEST_ADDOPTS: "-p no:cacheprovider"}`.
- Retry loops tell the infra agent to run them as one Bash call with a 600000 ms timeout.

### Changed

- Minimum role versions: `fleet-coder` 9 and `fleet-code-judge` 8 (both honour `test_env` and
  treat compiled bytecode as frozen-adjacent).

## [2.0.1] - 2026-11-04

### Changed

- The caller now carries a tiny `plan_ref`: `{branch, plan_commit, ref_path, ref_sha256, repo}`.
  The full sealed ref is written to `.fleet/<task id>/plan_ref.json` and committed in the same local
  plan commit. Build mode loads it from the plan commit, checks its sha256 and its inner seal, and
  stops with `needs_human` on any mismatch before any role runs. The ref file is frozen with the
  tests, so editing it rejects a coder round.
- Plan commits use the subject `plan(<task id>): <slug>`. The plan is staged and hashed before the
  ref is sealed; the committed plan must hash the same.

### Fixed

- Plan mode no longer commits a plan on top of code. A fleet branch with any commit beyond
  `origin/<default>` other than earlier plan commits of the task stops with "branch has build
  commits; run build, or delete branch".
  A plan commit must have the subject `plan(<task id>):` and touch only exactly the plan path
  named by the sealed ref file at that commit and `.fleet/<task id>/plan_ref.json`; any other file
  (another `.md`, an extra file under `.fleet/<task id>/`) makes it a build commit.

## [2.0.0] - 2026-11-04

### Changed (breaking)

- `fleet:build-task-run` takes `args.mode`: `"plan"` or `"build"`. A missing or other value returns
  `needs_human`. The v1 args `task` and `title` are gone.
- Role contract bumped to `CONTRACT: fleet-v2`. A page with the v1 marker halts the run. Minimum role
  versions: scope-and-plan 13, plan-audit 10, fleet-test-writer 6, fleet-test-judge 6, fleet-coder 7,
  fleet-code-judge 7, fleet-pr-opener 5. scope-and-plan now takes `brief` and `date`, and must return
  `tldr` and `plan_diff` (an array of strings); plan-audit gets `plan_diff`.
- `/build-task <anything>` is model-invocable. It triggers on non-trivial code changes and tells the
  model to skip the fleet for one-line or mechanical edits. It runs plan mode, asks the user to
  confirm, then runs build mode.

### Added

- Intake (read only): resolves a ledger id, Jira key, GitHub or Codeberg issue or PR URL, plan path
  or free text into a brief. An ambiguous repo or ticket stops before any other step.
- Plan mode: preflight, intake, workspace, scope-and-plan, plan-audit, local plan commit. Returns
  `awaiting_confirmation` with `tldr`, `plan_diff`, `fleet_size`, `plan_path` and a sealed
  `plan_ref`. No push, PR, ledger write or comment.
- Build mode: checks the `plan_ref` seal, re-hashes the plan at `plan_commit` and checks the branch
  position ("plan changed since approval"), then runs the test, freeze, code and judge pipeline,
  pushes the approved sha and opens the draft PR. Criterion branches are named by the plan commit.
  The verify step quotes the `<sha>^{commit}` ref, so a zsh agent shell does not glob it.
- `plan_wrong` re-plan: re-plans in a detached worktree at the approved plan, saves the old head as
  `--superseded-<n>`, resets the fleet branch to the new plan commit and returns
  `awaiting_confirmation` with `proposed_plan_change`. Caps reset per run; `cumulative` counts runs,
  re-plans and agents.
- Write-back after the PR: a section on each ledger task body, and one comment with a hidden
  `fleet:<task id>` marker on each Jira, GitHub and Codeberg source. Existing marked comments are
  skipped; comments with a line starting with `digger` or `atlantis` are refused in code; failures are
  reported as `comment_status: failed` with `comment_text` and never change the run status.

## [1.0.0] - 2026-11-04

### Added

- `/build-task <ledger id | plan path>` skill that runs the `fleet:build-task-run` workflow.
- `build-task-run` workflow: preflight, workspace, scope-and-plan, risk tier, plan-audit, one test
  writer per acceptance criterion, test judge with revise rounds, hash freeze, coder, code judge with
  fix rounds, draft PR. Role prompts load from yadgar at run time; the script embeds no role text.
- Script-side gates: disjoint test files, frozen-test and test-runner-config hashing (config found
  by filesystem walk, symlinks frozen by target, ignore-rule files frozen, `pyproject.toml#tool.pytest` and `package.json`
  jest/vitest/mocha/`scripts.test` sections), judge
  worktree fingerprint before and after every judge run, round caps, 60-agent cap.
- Held-out examples from the planner are withheld from every other role. Judges get explicit
  `not_run` markers for held-out, mutation, coverage and scanner gates; `gates_not_run` reaches the
  PR opener and the result.
- Per-role model tier from each role page's DISPATCH line (fallback tier retried once when an agent
  dies); infra agents on sonnet.
- Hasher returns separate files/sections/git/symlinks maps plus a suspicious-name list; the code
  judge gets a `hash_recheck` report.
- Role contract pinning: minimum role versions, `CONTRACT: fleet-v1` marker, required keys and
  verdict enums checked in code. The short path is disabled in v1.
- Guarded re-freeze after an approved `fix_tests` round, recorded in `refreeze_log`.
- `fleet:judge` read-only agent for judges, preflight and hasher.
- `node --test` scenario suite for the workflow logic and the hasher program.
