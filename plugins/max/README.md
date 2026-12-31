# max

ccpm coding workflow (named fleet before 8.0.0). Role fleet for one non-trivial code change. `/build-task <anything>` runs the
`max:build-engine` workflow twice:

1. **plan mode** reads the input, plans the change, audits the plan and commits it locally. It
   returns `awaiting_confirmation` with a short summary, the plan diff and the fleet size.
2. After Max confirms, **build mode** checks that the approved plan is unchanged, writes tests per
   acceptance criterion, judges and freezes them, codes against them and judges the code. Nothing is
   committed until the code judge approves: then ONE commit step commits tests and code together
   with the repo's hooks. It pushes the branch, opens the PR (ready for review; a draft only for a plan `merge_after` condition or policy
   `pr_ready: false`), has the PR reviewed
   independently, and writes back to the sources. Max reviews and merges.

With `confirm: "auto"` (opt-in, for goal or unattended runs) plan mode does not ask. It runs three
gates (intent, commands, scope) and, when they pass, builds in the same run. When one fails it
stops with `needs_human` and a ready `needs_max_section`. The `/build-task --auto` flag is not
`confirm: "auto"`: it turns on unattended mode (see the `unattended` policy key) and names no
confirm mode.

`confirm: "default"` (4.0.0, ADR-1186; the skill passes it unless the user names a mode) runs the
same three gates only for an eligible plan. A plan is eligible when the planner declared
`change_kind: bug_fix` and `new_behaviour: false`, no planned path is an IaC path, no re-plan
relaxed round 0, no parked prior was unreadable, and a task id input carries `project`. Any other
plan returns `awaiting_confirmation` with `confirm_reason`, as `ask` does. A failed gate is
`needs_human`, as under `auto`. With no `confirm` value the workflow asks.

Open decisions force the Build question (8.10.21, ADR-1761, ADR-1762). Under `default`, `auto`
and unattended runs, plan mode and a confirm `auto` build return `awaiting_confirmation` with
`ask_reason: "open_decisions"` when the sealed plan doc's "Open decisions" section is not empty,
or when the doc has no Open decisions ATX heading (count unknown: `missing_heading`, or
`unparsed_mention` for a heading form the parser does not read or a mention outside the section, or
`empty_section` for a heading with no text). The auto gates do not run. A
section of only "none" / "None." counts as empty. `plan_hash.py` reads the section from the sealed
plan commit; the planner always writes `## Open decisions` and plan-audit flags a plan without it.
Every `awaiting_confirmation` result and auto-confirm stop carries `open_decisions_count` (`null`:
unknown), `open_decisions_unknown`, `open_decisions`, `non_goals` (verbatim, at most 4000
characters each) and `sections_truncated`; the skill shows both sections before the Build
question.
One exception (9.0.23, yaadgaar #265): an unattended run decides a section whose only content is
the one line `- Version bump: A.B.C -> A.B.D. Recommended: A.B.D.` (a patch bump, `D = C + 1`) when
the section is the only recognised Open decisions heading with no mention outside it
(`plan_hash.py` prints `open_decisions_mention` and `open_decisions_headings`), the plan has exactly
one `version_bump` repo obligation whose whole instruction is `Bump the version A.B.C -> A.B.D.`, and there is
no CI `test_cmd` advisory. The precondition is also a whole-file check on the raw plan bytes
(`version_bump_only_eligible`): ASCII only, "open decision" exactly once (on the line
`## Open decisions`), that one canonical line under it, and no fence line at or after it. It records
`open_decisions: pass` in `auto_decisions`. Any other text, and every attended run, still asks.

The input is any of: a yaadgaar task id (when that MCP server is present; every project keeps its
tasks in yaadgaar since 7.0.0), a Jira key, a GitHub or Codeberg issue or PR URL, a plan path, or
free text.

## Install

```
/plugin marketplace add m-agahi/ccpm
/plugin install max@maxagahi-marketplace
```

The commands are `/max:build-task`, `/max:plan-task` and `/max:fleet-policy` (or
`/build-task`, `/plan-task` and `/fleet-policy` when no other plugin has the name); the workflow is
`max:build-engine`. Its agents run under four agent types (8.4.0, see the threat model): the read-only
`max:judge`, `max:builder`, `max:infra-writer` and `max:yaadgaar-writer`, plus the slim `max:relay` for pure program
relays (9.0.18).

**Image pull with no prompt (8.9.28).** The plugin's census hook allows the gate tool census
command (see "Census hook" under Probe mode). Plugin users get the pinned-image pull (about 10 GB)
with no prompt, in default mode too. The first preflight census after an install or upgrade
pulls the pinned audit-lab image when podman or docker is present and the image is missing
(8.9.29, yaadgaar `#165`).

**Upgrade from ccpmcwf (9.0.0).** The plugin was named `ccpmcwf` from 8.0.0 to 8.10.38. Run
`/plugin marketplace update maxagahi-marketplace`, uninstall it
(`/plugin uninstall ccpmcwf@maxagahi-marketplace`), then install `max` as above and run
`/reload-plugins`. Change the settings entries, allow rules and instructions that name `ccpmcwf`
as `MIGRATION_NOTES.md` at the repo root shows. 9.0.0 refuses a plan ref sealed by 8.x, so run the
plan step again with `/max:build-task`. The `fleet` names listed below stay unchanged.

**Upgrade from fleet (8.0.0).** The plugin was named `fleet` up to 7.4.0. Run
`/plugin marketplace update maxagahi-marketplace`, uninstall it
(`/plugin uninstall fleet@maxagahi-marketplace`), then install `max` as above and run
`/reload-plugins`. The rename leaves these names and paths unchanged: the
`refs/fleet/*` refs, the `fleet/<task>-<slug>` branches and `fleet-` worktrees, the policy file
`~/.config/fleet/policy.json`, the held-out store under `~/.config/fleet`, `~/.cache/fleet`, the
`fleet_*` test DB names, the `fleet-*` role files and the write-back markers.

## Requirements

- Claude Code with the Workflow tool (dynamic workflows) enabled.
- Nothing for the role prompts (5.0.0, R1): the thirteen role prompts ship in the plugin as
  `roles/<role>.md`: `scope-and-plan`, `plan-audit`, `fleet-test-writer`, `fleet-test-judge`,
  `fleet-coder`, `fleet-code-judge`, `fleet-pr-opener`, `fleet-intent-judge`, `pr-review`,
  `gate-change-nonweakening-sweep`, `fleet-ci-classifier`, `fleet-held-out-runner` (8.0.0) and
  `fleet-tool-probe` (9.0.20).
  See "Role files" below.
- No MCP server is required (5.0.0, R2). Optional: `yaadgaar` (task ids of every project, 7.0.0;
  the yadgar ledger is retired), the Atlassian MCP (Jira input and comments), `gh` /
  `gh-personal` (GitHub input and comments) and `$CODEBERG_TOKEN` (Codeberg comments). Preflight
  takes an advisory census of the ledger read tools; a ledger step tries its tool and reports an
  absent one, never a stop (see "Ledger adapters" below). Only a task-id input needs a ledger
  tool.
- `git`, `gh` (authenticated), and `python3` >= 3.11 (or `tomli`) in the target repo's environment.
- Optional for the gates (8.0.0): podman (or docker) and the pinned audit-lab image for the
  security scan's semgrep and gitleaks part, and a pytest `test_cmd` with the `coverage` module for
  the coverage gate. Without them a gate reports `not_run` or `partial`, never a pass (see "Gates").
- GitHub command (5.0.8, ledger 2030): `gh_identity.py` picks it per repo, never an agent. `gh`
  runs `gh api repos/<o>/<n> --jq .permissions.push` first; `gh-personal` runs only when `gh` has
  no push. The first with push is `gh_cmd`; else the first that can read (push false); else none.
  Only a GitHub-hosted origin is probed (github.com over https, or an ssh host that is or
  resolves through `ssh -G` to github.com). The workspace step runs it on the origin repo
  (`gh_check`, digest- and pick-checked by the script); an unusable check or a non-GitHub origin
  leaves `gh_cmd` null with a gate line and never stops the run. A build whose repo has a
  definite no-push (every installed command answered false) stops at its start (`role`). A GitHub URL input and a comment
  on another repo get their own `infra:gh-identity:*` step. Every gh prompt and role (`push`,
  `fleet-pr-opener`, `pr-review`, intake, the comment steps) gets that command as `gh_cmd`. The PR
  step stops before any agent (`role`) when no command can push. When the answer was unknown
  (null, not a definite no), it probes once more first (`infra:gh-identity:pr`, 6.0.0) and stops
  only on a definite no or a second unknown, with a text for each; an unknown answer carries
  `exit_code` and a short stderr. The review stops (`review`) when none can read. `gh_cmd` is in no seal and no digest: every run, a resume too, computes it again.
- For Jira input or write-back: the Atlassian MCP server. For GitHub write-back: a gh command with
  push access to the issue's repo (see above). For
  Codeberg write-back: `$CODEBERG_TOKEN`. A missing tool makes intake stop, or makes that comment
  fail (reported in the result, the run stays ok).

## plan-task (6.2.0, ledger 2058, ADR-1219)

`/plan-task <input>` turns an idea, bug, ticket or prompt into a **Fleet brief** before the fleet
plans it. A vague input otherwise costs one planner run and up to three plan-audit runs before
the vagueness shows. The skill runs in the main session, because a Workflow agent cannot ask the
user anything. It never runs the workflow, a role or a build.

```
/plan-task <ledger id | Jira key | issue or PR URL | plan path | description>
/plan-task --fast <input>        # no brainstorm
```

1. **Intake and recall** (read only): the same input classes as `/build-task` intake. Recall is
   used only when the yadgar tools exist; observed code wins.
2. **Triage**: buildable now; needs brainstorm; too big (propose a split); needs a decision
   (an ADR question under Open decisions, never `adr_add`); IaC or hook surface (Out of plan, a
   `MIGRATION_NOTES.md` hand-off, no `/build-task`); duplicate (show the candidate); already
   fixed (left to plan mode).
3. **Brainstorm**: one AskUserQuestion at a time, at most 8, from a fixed question bank. Every
   question has a "skip — just plan" option. It stops when the outcome, the place and the
   non-goals are known and no decision is open.
4. **Draft** from `skills/plan-task/brief-template.md`: the marker `<!-- fleet-brief:v1 -->`,
   `Repo:`, Outcome, Behaviours (each with a literal Given/When/Then), Rulings (Max's verbatim
   answers only), "Draft by plan-task — not a ruling", Non-goals, Open decisions, Out of plan.
   The brief holds no command, `test_cmd`, `check_cmd`, `change_kind` or env setting: the planner
   derives those from the repo.
5. **Check**: `python3 -I skills/plan-task/brief_check.py [--repo DIR] [--allow-open] FILE|-`
   prints `{ok, errors, warnings, repo}` and exits 0 (pass), 1 (errors) or 2 (usage). It checks
   the marker (exactly one), the headings and their order, exactly one `owner/repo` (with
   `--repo`: equal to the checkout's origin), a Given/When/Then on each behaviour, no command
   text (the words above, an env key, a code fence, a `$ ` prompt line), no IaC or hook-surface
   path outside Out of plan, no open decision (unless `--allow-open`, only when Max chose "plan
   anyway"), no invisible character, and at most 64 KiB. A missing test runner file is a warning.
   The IaC and hook rules are copies of `isIacPath` and `HOOK_PATH_RE` in the workflow; a test
   compares both on 41 paths. A pass means the shape is right; plan mode decides buildability.
6. **Write-back**, only after Max approves the exact text: yaadgaar `edit_task` with a tail patch
   and `expect_version`, for every project (7.0.0); a new task is filed with `create_task`. Work
   trackers (`quinyx/*`, `concrete-media/**`, Jira, unknown owners) get the text to
   paste; in this release GitHub and Codeberg issues are shown only too. The skill never changes
   a task's status and writes nothing into a repo.
7. **Hand-off**: Max types `/build-task <id>`.

`/build-task` reads the source before the plan run. When it carries `<!-- fleet-brief:v1 -->`,
or when the source cannot be read, it passes `confirm: "ask"` whatever mode was named: a brief
holds agent-drafted text, so it is never evidence for the `default` or `auto` gates (ADR-1219).

The plan-task files live under `skills/plan-task/`, never in `scripts/` or `roles/`: preflight
refuses any file there that is not in its tables.

Not in 6.2.0: `--refine`, `--triage`, a "prove now" plan run from the skill, a brief review agent,
and posting to GitHub, Codeberg or Jira.

## Flow

`args.mode` is `"plan"` or `"build"`. A missing or other value returns `needs_human` before any
agent runs.

### Plan mode

args: `{mode: "plan", input, repo, date, run_nonce, project?, confirm?}`. `confirm` is `"ask"` (the default:
return for confirmation) or `"auto"` (see below). Any other value returns `needs_human` before any
agent runs. `run_nonce` (2.1.5) is a fresh value per invocation (the skill passes `date +%s%N`);
every infra prompt carries it, so `resumeFromRunId` never replays a stale git or worktree check.
A missing nonce returns `needs_human` before any agent runs.

| Step | Agent              | Gate in script code                                                                               |
| ---- | ------------------ | ------------------------------------------------------------------------------------------------- |
| 1    | preflight          | a role file changed or missing; an unshimmed IaC tool on PATH                                     |
| 2    | intake (read only) | `needs_human` (ambiguous repo or ticket) stops before any other step                              |
| 3    | workspace (infra)  | creates or reuses branch `fleet/<task id>-<slug>` and its worktree                                |
| 4    | branch-scan (r/o)  | any commit beyond origin/<default> -> stop (6.0.0: plan commits are off the branch)               |
| 5    | scope-and-plan     | criterion ids; disjoint test files; `tldr`; `plan_diff` is a string array                         |
| 5a   | callers (r/o)      | `changed_symbols` map well formed; `git grep -w` hits equal the map                               |
| 6    | -                  | short path when `est_diff_lines` < 20 and `new_behaviour` false: one test writer, every gate kept |
| 7    | plan-audit         | verdict other than `approve` -> `needs_human`                                                     |
| 8    | stage-plan         | hashes the plan doc in the worktree (6.0.0: no `git add`)                                         |
| 9    | commit-plan        | seals the plan doc in a plan commit off the branch, LOCALLY; writes the sealed ref                |

Branch-scan: a plan commit has the subject `plan(<task id>): <slug>`, and its file set is exactly
`{plan_path}`. The scan reads `plan_path` from a sealed plan ref of the task
(`refs/fleet/<task id>/plan`, or an earlier one kept as `refs/fleet/<task id>/plan-<n>`) whose tag
target is that commit; paths are compared exactly after normalisation, with no prefix or extension
match. A commit with no such plan ref, a broken seal, another task's ref, or any other file (a
`.fleet/` path included) is a build commit. If the fleet branch carries any build
commit, plan mode stops with "branch has build commits; run build, or delete branch". It never commits a plan on top
of code. Since 6.0.0 a branch that carries a plan commit of fleet 5.x stops too ("delete branch ...,
then re-run plan"), because that commit would ship the plan doc.

### Plan off the branch (6.0.0, ledger 2042)

The plan doc never lands on the pushed branch or in the PR (ADR-1213; it supersedes the ADR-1163
sentence "The plan doc does belong in the PR"). Plan mode runs the repo's pre-commit hooks on the
plan doc (`infra:format-plan`) as before. Then `plan_ref_write.py` writes the plan commit with no
`git commit`: a temporary index on `plan_base` (the branch HEAD the scan saw), the plan bytes as
they are, `commit-tree -p <plan_base>`. The commit is on no branch. The tag at
`refs/fleet/<task id>/plan` targets it and keeps it. The program then moves the plan doc to
`<fleet root>/plan/<plan_path>`, outside the worktree and the scratch dir that roles may write (a
tracked, ingested plan file is restored to HEAD). The plan path must stay inside the worktree with
no `..` and no symlinked component, so the worktree is
clean and the branch HEAD has not moved. An identical re-plan on the same base reuses the commit.
`plan_files.py <worktree> <commit>` lists the commit against its parent, and the script checks that
the parent is the sealed `plan_base` and HEAD is unchanged.

The sealed ref holds `plan_base`. The build verifies that the branch HEAD is `plan_base` or descends
from it through fleet commits only, and that no commit since touches `plan_path`. Roles never read
a plan file a role could rewrite: verify resolves the plan's own blob id (replacement objects off)
after the plan bytes hash to the sealed `plan_sha256` (`plan_hash.py` prints `{plan_sha256, blob,
args, digest}`; the script recomputes the digest, checks the args and requires a full 40- or 64-hex
id), and each role gets it as `plan_blob` and reads
it with `git --no-replace-objects cat-file blob <plan_blob>`. Every fleet program runs git with
`GIT_NO_REPLACE_OBJECTS=1`. Verify (`verify_since.py` lists `replace_refs`) and every hasher run
(its git map lists `refs/replace/*`) stop on any replacement ref, so no replacement object can
stand in for the plan, the freeze tree or `plan_base`. Code diffs (judges,
coder, caller check, hook surface, review) start at `plan_base`. A ref without `plan_base` (sealed
by 5.x) stops with "delete branch ..., then re-run plan". The fleet-scan before each push stops when
`plan_path` is in the PR diff or in a commit. The PR body carries the plan's TL;DR and acceptance
criteria (ruling 2), never the plan doc or a link to it. Write-back has no plan link: a ledger
section says `Plan: <plan_path>, sealed locally at refs/fleet/<task id>/plan (not in the PR)`, and
issue and Jira comments carry the TL;DR and the PR link only.
Since 3.0.0 the scan is one program (`BRANCH_SCAN_PY`) and no plan-ref message text crosses the
relay: the program lists the commits (`{sha, subject, files}`, newest first) and, per plan ref,
the name, target, the sha256 of the message and its own reading of the message: `task_id`,
`plan_path` and `ref_ok` (the same checks as the script's `planRefProblem`: seal over canonical
JSON, required fields, brief shape, branch name). A test checks Python and JS agree on each
check. A message whose canonical form differs between the two (a float they print differently)
reads as not ok, so its commit counts as a build commit and the run stops (fail-closed).

**Program digests on relays (3.0.0).** Every read-only infra step whose output reaches a gate runs
one program and relays its output with the program's digest (sha256 over its canonical JSON);
the script recomputes it and stops on a difference: `infra:callers`, `infra:changed-defs` (8.0.0:
the `changed_defs` slot of `infra:surfaces:r<n>`),
`infra:branch-scan` (failed), `infra:fleet-scan` (`stop_gate: scope`), `infra:read-state`
(`stop_gate: resume`), `infra:review-paths` (failed) and `infra:check-scripts` (a mismatch makes
every check_cmd script judge-only), plus the hasher. Since 3.1.0 also `infra:verify-plan`
(`VERIFY_SINCE_PY`, failed), `infra:commit-plan` (`PLAN_FILES_PY`, failed) and the push classifier
(`PUSH_CLASSIFY_PY`, a `hook_rejected` without it fails). The plan ref itself travels only as meta
entries or as sha256-checked chunks (`infra:load-ref`). The digest catches a relay that drops or
changes an entry; it is not a security boundary against a hostile relay (ADR-1152).

**Large plan refs (6.3.4, ledger 2176).** The script has no filesystem, so the sealed ref still
travels through agents, but no agent copies all of it. In plan mode, writer steps
(`infra:plan-chunks:r<round>w<k>`, in parallel) each write at most 8 base64 chunks to the chunk
dir; `infra:commit-plan` carries no chunk text, runs `plan_ref_write.py` and relays its exit-3
`bad_chunks` list. Only those chunks go to fresh writers, then `infra:commit-plan:rewrite-<n>`
runs, at most 2 rounds; then the run stops `failed` at the commit gate with nothing sealed. In
build mode, load-ref reads the message in parts of 8000 code points (`plan_ref.py` mode
`part:<ref>:<k>`): part 0 as `infra:load-ref`, the rest in parallel as `infra:load-ref:p<k>`. A
part whose chunks do not match its sha256, its length (every part but the last holds exactly 8000
code points) or part 0's count is read once more; the ref metadata of every relay is checked. When
the joined parts miss `ref_sha256`, part 0 is read once more for its count before the run stops.
Only a `failed` commit relay steers a rewrite. The joined parts must match `ref_sha256`, as before.

Plan mode returns `awaiting_confirmation` with `tldr`, `plan_diff`, `fleet_size`
(`{criteria, est_agents, est_rounds}`), `plan_path`, `plan_ref` and (8.10.21) the plan doc's
`open_decisions_count`, `open_decisions_unknown`, `open_decisions`, `non_goals` and
`sections_truncated`. It makes no push, no PR, no
ledger write and no comment. The planner's `held_out_examples` are never returned and never
forwarded to another role: since 8.0.0 (G3) they go to the held-out store on this machine, and the
plan ref seals only its sha256 (see "Held-out store" under the gates).

Caller coverage (2.1.6): the planner returns `changed_symbols`, every occurrence of each existing
function, guard or symbol the plan changes, as `{symbol, occurrences: [{at: "<path>:<line>",
criterion, dont_care}]}`; each occurrence maps to exactly one of an existing criterion id or a
`dont_care` reason. Step 5a greps each symbol (`git grep -n -I -w -F`, tracked text files, the plan
doc excluded; the relayed lists are checked against the program's digest). A malformed map, a hit
the map leaves out, a mapped line that is no hit, more than 100 call-shaped hits (7.3.0: the name, optional spaces
or tabs, then `(`; every hit is still mapped) for one symbol or more than 30
symbols stop the run with `needs_human`, or go to the one `:audit-fix` round under confirm auto.
The `:audit-fix` round must keep every symbol the refused round mapped and every symbol that one
of its findings names (narrower symbols only in addition); a dropped or swapped symbol stops the
run. A plan-audit routed finding may name its symbol in an optional `symbol` key (3.0.0); the
script carries it like a grep finding's. plan-audit gets
the map, `caller_check` (`{method, limits, occurrences}`) and, in the `:audit-fix` round,
`prior_round` (`{reason, findings, changed_symbols}`); the intent judge gets the map under confirm
auto. The grep reads the working tree content of the tracked files and is name-based: a call
through an alias, a re-export under another name, a name built at runtime, submodules, files git
treats as binary and other repos are not searched or not found. An empty `changed_symbols` is only
checked by the audit. A ref sealed before 2.1.6 builds without caller coverage (gate line).

On-disk caller handoff (7.2.0, L2178): a grep output over 8192 bytes is not copied through the
relay. `callers.py` exits with `FLEET_CALLERS_ON_DISK`, and the script runs its file mode: the full
output goes to `<scratch>/callers/callers-<sha256>.json`, and the relay carries only a summary per
symbol (hit count, sha256 of the sorted hits, auto doc or lock hit count, and since 8.9.5 the count
and sha256 of the code hits (every hit that is not auto) and of their paths; at most 4096 bytes,
else the batch splits in halves; one symbol alone may reach 16384 bytes since 7.4.0). A symbol whose
mapped occurrences hash to the summary, or (8.9.5) to its code hits, needs no read: a doc or lock
hit is `dont_care` by definition and is never read. Other symbols are read in batch-wide pages of
50 entries (read mode, part `all` or `paths`), each page digest- and args-checked and joined
against the summary count and hash. A caller check reads at most 4 pages of the `all` and `paths`
parts; a list over that read budget is one finding (plan) or an R5 refusal (update merge). At the
update merge (`infra:callers:u1`) the comparison is by code path set, so a line shift with the same
files, or any doc or lock path, needs no read. The disk path adds up to 18 plan-mode agents (36 with digest and args retries), so a heavy
plan run can reach "agent cap 100 reached" and stop (fail closed).

Runtime docs (8.9.14, yaadgaar `#119`): a `.md` file that code loads at runtime (a prompt or role
file) is code, not a doc. Its hits are never auto `dont_care`, and R5 compares its path at the
update merge. The rule is the default `roles/**/*.md` plus the globs of an optional
`.fleet-runtime-docs.json`, for example `{"version": 1, "runtime_docs": ["plugins/*/roles/**/*.md"]}`.
A glob splits on `/`: `**` is a whole segment (zero or more segments), `*` matches inside one
segment, everything else is literal and case-sensitive. A glob is anchored at the repo root, so
the default does not match `sub/roles/x.md`. The workflow reads the file at `origin/<default
branch>` only (`runtime_docs.py`, in `infra:branch-scan` for the plan and in `infra:verify-plan`
for the build, before any role of the run and before the test database), never in a worktree, so
a role cannot shrink the list. Only an empty listing of the tree means "no file": any git failure
is an error that stops the run. The file is fenced like `.fleet-test-db.json`. It holds at most 63
globs (64 with the default). The plan ref seals the list the plan used (`plan_facts.runtime_docs`):
the build's list must still hold every sealed glob, else the build stops at verify (safety,
`stop_gate: "callers"`); a wider build list is used as it is. A ref sealed before the list builds
with the build's list (that plan applied no runtime-doc rule). The workflow passes the whole list to `callers.py`
as its last argument, and the program echoes it in `args` (inline and file mode), so the relay
digest and the args check cover it. A malformed file, or a glob with `?`, `[`, `{`, `\`, a space, a
leading or trailing `/`, an empty, `.` or `..` segment, or `**` inside a segment, stops the run
with `stop_gate: "callers"` (safety, `needs_human`). With no file and no `roles/` dir at the repo
root, no caller verdict changes (the inline relay is longer by its echoed args).

Fixer hooks on build files (3.0.0, steps 6a and 10a): the one commit step must commit exactly the
approved tree (ADR-1151), so a pre-commit fixer that rewrote a file at commit time used to stop
the run. A program (`infra:format-tests:r<n>`, `infra:format-code:r<n>`, the default agent: it
writes) now runs `pre-commit run --files <paths>` in the fleet worktree until a run changes
nothing, at most 3 runs: on the round's test files before the ownership hash, the test judge and
the freeze, and on every path the worktree changes against HEAD, frozen files left out, before the
purge, the post-coder hash and the code judge. Judges and hashes then see the formatted bytes and
the commit-time hooks have nothing to rewrite. Exit codes of these runs are ignored (a check hook
that fails, such as a full-suite hook on RED tests, stays the commit step's business); only bytes
count.

Pre-freeze hooks (6.2.2, ledger 2107, ADR-1237): a repo can list hook ids in its policy
`repos` override, key `pre_freeze_hooks` (see the policy file section). Default formatter check
(8.9.21, yaadgaar #147): a known check-only formatter hook id (`cargo-fmt`, `rustfmt`, `fmt`,
`ruff-format`, `black`, `prettier`, `gofmt`, `go-fmt`) that the config at HEAD has at the
pre-commit stage is checked too, after the listed ids, list or no list. The default only adds:
it never removes a listed id, and it never adds a clippy, lint, type-check or test hook. A default
id the config lacks, or runs at no pre-commit stage, is skipped. The gate log names each checked
id and its source (`(policy)` or `(default formatter)`). With no list and no such formatter, no
hook is judged before the freeze, as in 6.2.1. Each checked hook (listed or default): `infra:format-tests:r<n>` runs it
once more, alone, on all of the round's test files after the fixer runs settle
(`pre-commit run <id> --files <paths>` in the same scratch checkout). A non-zero exit is a
failure. Only then is each file re-run alone, in a scratch checkout of HEAD plus that one file,
so a hook that checks the whole tree (`pass_filenames: false`, `always_run`) blames only the files
that fail alone; when no file fails alone, the failure needs the files together and is a
whole-tree failure (file `""`). A default id that pre-commit reports as
`No hook with id ... in stage` is skipped, and `check_notes` names it in the gate log (8.9.23, yaadgaar #151); a listed
id reported the same way stops. Only pre-commit's own bare line for that id counts, never the
same text inside the hook's output: the run must exit 1, and its stdout must hold that one exact
line and pre-commit log lines (`[INFO]`, `[WARNING]`, `[ERROR]`) only, the shape of pre-commit's
return before it runs any hook. A run with any other line, such as a hook's status line or a
tracked file name that a name-listing formatter prints, is no skip (8.10.33, yaadgaar #216). When every file fails a whole-tree default id
(`pass_filenames: false` in the config) alone, the hook runs once at HEAD alone (`--all-files`,
inside the check budget): red there too is `base_red`, a gate log warning, and no file is blamed
for that hook. A file-scoped default never gets this base check. The program reports `hook_failures` (`[file, id]` pairs), the first
300 characters of the failing output as printable ASCII (`hook_head`) and the sha256 of the whole
output (`hook_sha256`), all in its digest; the step carries the one digest retry (a second run
finds the files settled). A failure skips the test judge and sends a fix_tests round to the
writers that own the failing files, each with only its own failures, the command to reproduce
them and the rule to edit only its own test files; a whole-tree failure goes to every writer of
the round. The round counts against the test rounds. A hook that still fails
in the last round stops with `needs_human` (`stop_gate: rounds`). The run never freezes while a
listed hook fails on a test file: the coder may not edit a frozen file, and the commit hook would
reject it. A listed id that the config at HEAD does not have, or whose `stages` (or the config's
`default_stages`) exclude the pre-commit stage, stops with `needs_human` naming it and why
(`stop_gate: policy`); so do listed hooks that cannot run (no `pre-commit`). Time: the fixer runs
keep their budget (at most 3 runs of at most 180 s each); the listed checks get their own 240 s,
and nothing runs past 570 s from the program's start (under the agent's 600 s Bash call). A phase
that runs out of time stops with `needs_human` (`stop_gate: hooks`) and a reason that names it
("the fixer hook runs ran out of time" or "the pre-freeze hook check phase ran out of time");
a check that timed out is never sent to the writers. Every hook still runs at the commit step, unchanged. List only hooks that pass on
RED tests, such as a formatter check (`cargo-fmt`); a compile or test-suite hook fails until the
code exists. The
program reports every path that differs between the worktree tree before the first run and after
the last, whatever hook changed it, with a digest. The run stops with `needs_human` when a hook
changed a frozen file (`stop_gate: hash`), a path outside the files it was given (`scope`), or
still rewrites after 3 runs (`commit`). No `.pre-commit-config.yaml`, no file to format or no
`pre-commit` binary: a gate line, and the commit step behaves as before. The commit step's
tree-equality check is unchanged.

Clippy after the coder (8.9.22, yaadgaar #150, ADR-1490): RED tests often do not compile before
the code exists, and rustc runs no lint pass on a target that fails, so clippy is never checked
before the freeze. In each code round, after the hash check and before the gates and the code
judge, the engine reads the result of `clippy_check.py`, the 2nd command of
`infra:format-code:r<m>` (no agent of its own). It runs only when `.pre-commit-config.yaml` at HEAD
has a hook id that contains `clippy`. It writes the worktree's tree with a temporary index, copies
it to the run's scratch dir (every `.cargo` entry removed; the toolchain pinned by
`RUSTUP_TOOLCHAIN` from the `rust-toolchain(.toml)` channel, a `path` toolchain `not_run`) and runs, in `sandbox.py` with a scrubbed env (private `HOME` and `CARGO_HOME`, offline), `cargo clippy --all-targets --all-features --message-format=json -- -D warnings --cap-lints warn`
there, with a per-run `CARGO_TARGET_DIR`; nothing is written in the worktree. A finding counts only
when the file equals its blob in the freeze tree and the line exists there.
`--cap-lints warn` keeps every target building, so a lint in the lib cannot hide the lints of the
test targets. A lint is a message whose `code.code` is set and is no `E0000` code. A lint whose
primary span is in a frozen test file sends its criterion's writer a fix_tests round (the finding
names the file, the line and the lint); the test judge rules and the round re-freezes. The detour
counts as a code round, and one runs per run. Before the re-freeze, `infra:clippy-lines:r<m>`
checks that the writers changed only the cited lines (+-2, a hunk grows by at most 4 lines) of the
cited files; else the run stops (`stop_gate: hash`). The re-freeze takes only the cited files. Lints in coder files stay with the commit hooks. No clippy hook, no cargo,
no `Cargo.toml`, no sandbox, a timeout (500 s), a compile error or a relay with no digest: `not_run` in the gate
log, never a stop. No check after update-branch (ADR-1220 R6). A lint in a G6 augmentation file is
logged only.

Build-time caller check (3.0.0, step 12b): after the code judge approves a tree and before every
commit step, a read-only step (`infra:changed-defs:r<n>`; 8.0.0: the `changed_defs` slot of
`infra:surfaces:r<n>`, the `max:judge` agent) runs a program
over `git diff <plan_commit> <approved tree>` (`-U0`, renames off) for the files that existed at the
plan commit (modified, type-changed or deleted). For each hunk it reads the base blob: a removed
definition line, or a re-added one (then every base definition of that name), names that
definition; every added line is attributed on its own. A new definition at column 0 that opens a
block is an addition, and its deeper lines are its body. Since 8.9.27 (yaadgaar `#159`, `#160`) that
needs proof. In `.rs` files the Rust lexer below must find the NEW file and the base in code with no
open bracket at that line; the line must start an item (never `let`); `#[...]` lines above it must
each hold exactly one closed attribute; and the item must end in the same hunk with only blanks, one
`;` or a `//` comment after its end. An item whose block runs past the hunk (a signature edit) keeps
the old answer. A column-0 line inside a block names the base definition that owns the innermost
open `{` at that point, read from the lexer stack. Only an item owns a block (`fn`, `impl`, `trait`,
`mod`, `struct`, `enum`, `union`, `macro_rules!`); a control-flow, closure, literal or
`let`/`const`/`static` `{` is stepped over. With no owner the line is unproven, like any other
unproven line. After every `.rs` hunk the NEW-file lexer state must equal
the base state (a hunk that opens or closes a comment, string or block around base lines), else
the hunk is unproven. Go, Kotlin, Scala, Swift, PHP and the JS and C families have no lexer: a
column-0 definition line there is unproven when it holds `/*` or `*/` outside quotes (and, in
JS, outside regex literals), leaves a `"` or `'` open, or leaves a multi-line string open that no
later added line of the hunk closes, or when the nearest code line before it in the NEW file
(comment lines stepped over) is indented or ends with `{`, `(`, `[`, `,`, `=` or `:`, or when an
added line above it, or the line itself, closes a block, call or array the hunk did not open (a
running depth over `(` `[` `{` and `)` `]` `}`, past quotes, comments and JS regexes, drops below 0).
In Go, JS/TS, Kotlin, Swift, Scala, Java, C and C++ a definition line, at column 0 or indented, is
also unproven when the NEW file before it is not in plain code (8.9.30): a scan over that
prefix tracks Go raw strings, JS templates, `"""` strings, Java text blocks, C++ `R"d(...)d"` raw
strings and continued C strings, past `//` and `/* */` comments, normal strings, chars and JS
regexes. A line inside such a string or a comment, or after text the scan cannot decide, is
unproven. Undecidable: a Swift raw string, a one-line string or char left open, and a JS `/`
whose regex reading and division reading of the rest of its line end in different states (a `/`
after an operator or an opening bracket is a regex only; since 8.9.33 a `/` right after a name
that is no reserved or contextual word, a property name, a number or a `]` is a division only). A
template nested in a JS `${...}`, and a comment, regex or division there, is read as in code
(8.9.33; 8.9.30 to 8.9.32: undecidable). `.tsx` and `.jsx` add JSX state to the JS scan: tags (attribute strings, `{}`
holes, `/>`, `</Tag>`), JSX text (where quotes and backticks are text) and fragments. A `<` after
an operand is a comparison or type arguments, after an operator it opens JSX or (in `.tsx`) a
generic `<T,>`, `<T = X>` or `<T extends X>`; after `)` or `}`, or `<T>(` in `.tsx`, both
readings of the rest of the line must agree, else undecidable. A `.js` file (not `.mjs` or
`.cjs`) whose plain JS scan is undecidable on either side is read with the `.jsx` scan when that scan
gives the same state on every line the plain scan decided, on both sides (8.10.9, yaadgaar
`#166`: JSX text with an apostrophe made a React `.js` file undecidable). C# and PHP (8.10.9,
yaadgaar `#166`; 8.9.30 to 8.10.8 had no scan and failed every such line closed) are scanned by
their per-line counters (`cs_counts`, `php_counts`, below): C# verbatim strings (`@"..."`, `""` a
quote), interpolated verbatim strings (`$@"..."`, `@$"..."`, holes of code, `{{` and `}}` text)
and raw strings (`"""..."""`, the closer as long as the opener; `$$"""` holes open with as many
braces as there are `$`); PHP heredocs and nowdocs (`<<<EOT`, `<<<"EOT"`, `<<<'EOT'`, closed by the
label after spaces or tabs and no label character, as PHP 7.3 does, the rest of that line code),
multi-line `'...'`, `"..."` and `` `...` `` strings, `#`, `//` and `/* */` comments, `?>` HTML
mode and `{$...}` / `${...}` holes. Undecidable (fail closed from that line on): a hole that does
not close on its line, a heredoc opener with no label or with text after it, a raw string opener
with text after it or a closer with text before it, a run of quotes longer than the closer, two
`$` before `@`, a C# preprocessor line inside a literal or comment (a disabled region may hold
its opener), `__halt_compiler`, a short open tag. A changed close-only line in C# or PHP that
closes a block the hunk did not open is a changed line of its owner, as in 8.10.8 (the scan alone
would skip it, and the sweep showed the owner dropped). The owner walk steps over a line that
starts inside a C# verbatim or raw string or a PHP string, heredoc or nowdoc (8.10.18, ADR-1755,
yaadgaar `#166`; 8.10.9 stopped at such a column-0 line, so a later line in that body was
unproven): when the plain indent walk finds no owner, the stepping walk's owner is named; when
both find one and they differ, both are named. A line on which the literal closes is stepped over
only when the text after the closer is on a strict allowlist (`CLOSER_TAIL`: operators `+ . , )`
each with at most a plain name, a call with no arguments or a `"..."` string, at most one `;`, at
most a `//` comment or a closed `/* */`; PHP: also a `'...'` string, or a `#` comment that is no
`#[` attribute); any `]`, `=>`, `{`, `}`, `#[`, backslash, PHP `?>` or two names in a row fails
closed. Comment lines, PHP HTML text and lines after an undecidable state are not
stepped over. JS templates are not stepped over (no tokenizer oracle
for the JS scan; nested templates stay undecidable, ADR-1442). After every hunk in these languages the NEW-file state at the line
after the hunk must equal the base state at the matching base line (the hunk-end check, like the
Rust lexer check); a mismatch or an undecidable state on either side makes the hunk
unproven, and so does a rename between C# or PHP and another kind. This catches a hunk that opens or closes a template, string or comment
around unchanged base code, and a scan misread inside the added lines. Undecidable as well: a
bare CR, U+2028 or U+2029 (JS), and a Java `\u` escape that decodes to a line end (other Java
`\u` escapes are decoded first). In JS, TS, JSX and TSX every rule that picks a reading (regex or
division at a `/`, JSX or comparison at a `<`, keyword or name for a word) is an allowlist: it
decides only where the grammar allows one reading, and reads the rest of the line both ways
everywhere else. A `/` is a regex only after an operator or an opening bracket, after `return`,
`typeof`, `case`, `delete`, `throw`, `new`, `else`, `do`, `instanceof`, `in` or `default` (not
after `as`, `satisfies` or a `:`, where a type may stand; `void` is a TS type and never decides),
or after a prefix `!` that itself stands there; it is a division only after a name that is no
keyword, a number, a value keyword (`this`, `null`, `true`, `false`, `super`), a string, a `]`,
or a `)` that closes a call or a group on its line. A contextual keyword (`of`, `yield`, `await`,
`async`, `let`, `as`, `satisfies`, `type`, `get`, `set`, `static`, ...), another reserved word, a
`)`, `}`, `>`, `++`, `--`, a TS non-null `!`, a keyword after a comment or a possible `x.` on the
line before, and a line start decide nothing. In `.tsx` a `<` at an expression start is read as
TypeScript reads it (`<T,>`, `<T = X>`, `<T extends X>` generic arrows, else an element; the
token after the name may be on the next line). Known limits: an undecidable point spreads: from
it to the end of the file every hunk is unproven, so a corpus count of one-definition changes
under-measures the cost for files with many hunks. A decided state can still
be wrong when the same misread is already in the base text, because the hunk-end check compares
two readings that share it. An expression keyword in a type position that does not follow `as`,
`satisfies` or `:` is still read as an expression keyword (the review's keyword fuzz found no such
case that parses). A `.tsx` interface generic call signature (`<T>(x: T): string;`) has two
readings that disagree, so the rest of that file is undecidable.
In Python (8.9.31, yaadgaar `#136`) a column-0 new definition is an addition only when it is
proven whole and top-level, else a `def y():` inserted between two lines of `def x():` takes over
x's tail. A fail-closed scan of the base and the NEW file tracks strings (`'`, `"`, `'''`, `"""`,
any prefix), f-string fields as nested code (Python 3.12 quote reuse included) and their format
specs, brackets and `\` continuations. The proof: the NEW file at the line and the base after the
hunk are in plain code; the nearest base line after the hunk that is not blank or a comment is no
`else`, `elif`, `except` or `finally`, and is at column 0 (or the file ends there) or is in the
body of a base definition whose header line the hunk removes (a changed signature: the removed
header names that definition); and the statement before the line in the NEW file (blank and
comment lines and the line's own added decorators stepped over) does not end with `:` and is no
base decorator, unless that decorator's definition has its header removed by the hunk.
Unproven, the hunk names the column-0 base definition that encloses it, when the base before the
hunk and the next base statement after it agree on that definition; else it is unproven.
After every Python hunk the NEW-file scan state must equal the base state (the hunk-end check;
brackets compare by depth, so a `{` that becomes a `(` passes), else the hunk is unproven. When
the states differ and another hunk follows, the check moves to the next hunk's end (diff often
splits a rewrite at a blank line inside a docstring; 8.9.31 to 8.9.32: across blank lines only).
Each base line in between is a changed line: its base owner is named, and where the two scans
differ at it, its NEW reading too (undecidable, or plain code in NEW only and no definition line:
unproven). Undecidable: a one-line string open at a line end with no `\`, a line end inside
an f-string field or format spec, a lone `}` in an f-string, a `\` in a format spec or in code
before the line end, a mismatched closer and a bare CR. Known limit: a misread already in the base
text is read the same way on both sides.
In Python (8.9.32, yaadgaar `#170`) a def-shaped line, a decorator line or a signature opener that
the scan puts inside a string or a bracket is no definition: the search for the owner of a changed
line steps over it, a removed such line names the definition its statement belongs to (the def
whose parameter list holds it, the def a multi-line decorator belongs to, or the definition that
encloses the statement; none: module-level, and a decorator of no definition: unproven), and an added such line, or a lone closer inside a
string, is a changed line of its statement (never a new member): when that statement starts on a
base line it names the same owner, else the line's enclosing definition. Any line of a multi-line
decorator (`@app.route(` ... `)`) names the decorated definition, and a decorator's own bracket
lines are stepped over to its definition. The `)` that closes a multi-line decorator is no
signature closer: the owner search names the decorated definition (a new def inserted after such a
decorator takes it, so that definition changed). An undecidable scan keeps the 8.9.31 reading. A hunk that removes a definition's header line while its body goes on after the
hunk, and adds no complete block header above that body's indent, also names the base definition
the body now joins (the one that owns the line before the hunk at the body's indent; none:
unproven). Since 8.9.33 the same holds for the header of any block (`if`, `for`, `with`, `try`, ...). A new column-0 `def` or `class` whose name the base module binds at module scope
(an import, `import a as x`, `import x.y`, a parenthesized import, an assignment, tuple, `for`,
`with`, `except`, `match` or walrus target, or a `global` in any function; read with the stdlib
`ast` parser) records each base binding line of that name, so the callers gate needs that name
mapped; a new column-0 assignment records only an import of its name. A star import, or a base
that does not parse and holds the name as a word (or a star import): the hunk is unproven (fail
closed).
A new column-0 `def` or `class` that shadows a builtin the module names as a word (8.10.9,
yaadgaar `#172`: `def open(...)` in a module that calls `open`; the builtin names of Python 3.14
are fixed in the program) records that name at the first base line that names it (8.10.18: a
`git grep -w` hit the plan maps; 8.10.9 used the new line, which no base hit can match); when the name has more `git grep -w`
hits in the tree than the callers gate can read for one symbol (200), the line is module-level
(`unattributed`) instead: the callers that change are in that file. An added or removed blank
line inside a Python string names the string's owner (module-level: `unattributed`).
Known limits: a builtin shadowed for the modules that star-import this one is not seen, and a
name bound only by `globals()[...]`, `exec` or a `del` is not seen. The star-import stop above is
a false-stop source (18 of 300 stdlib files stop on a new column-0 def, 14 of them for a star
import); Max ruled that it stays (ADR-1755). Python string lines (8.10.18, ADR-1755, yaadgaar
`#172`): a string-interior line at a smaller indent lowered the owner walk's target indent, so
an outer definition was named and the real owner was not; the owner the walk finds when it steps
over string-interior lines is named too (the 8.10.9 name stays). Where 8.10.9 found no owner at
all after every fallback (a column-0 line of an earlier string ended the walk) and called the line
module-level (`unattributed`), the stepping walk's owner is named instead (`py_lit`; a blank line
added to or removed from a string, a def-shaped line inside one, any changed line). Not ruled:
`#172.4` (a rebinding by `global` or a second assignment is not recorded) stays as is.
Decorator stack (8.9.34, yaadgaar `#175`): a decorator belongs to the next statement, so a member
added between a base decorator and its definition takes the decorator, and a member deleted there
gives its decorator to the next definition. After each hunk the first base definition (decorator
statements stepped over) has its decorator stack (the decorator statements just above its header,
blank and comment lines stepped over) read in the base and in the NEW file. When the two differ,
that definition is recorded (a field: the definition that encloses it, else unproven; an undecidable
Python scan: unproven). This holds for Python and for the annotation-only lines of JS/TS, Java,
Kotlin, Scala, Swift, Rust and PHP (`@Name`, `@Name(...)`, `#[...]`, multi-line too, a trailing
`//` or `/* */` comment stepped over), and C# attribute sections (`[A]`, `[A(...)]`, `[A][B]`,
`[A, B]`, `[return: A]`; a line that starts with a name, `x[0] = 1;` or `int[] a;`, is no
attribute; a preprocessor directive line, `#region` or `#if`, is stepped over). A member added above a decorated definition with its own copy of the decorator leaves
the stack as it was.
Member, not container (8.9.36, yaadgaar `#179`): the callers gate greps each recorded name, so a
class record covers no `obj.m()` caller; a changed member must be named itself. Python: when a
hunk moves the base statement after it into another block (a column-0 `def`, `class`, `if`, `try`
or `with` added in a class tail takes the methods after it), each base definition at that
statement's indent, up to a shallower line or the next hunk, is recorded (a decorator names its
definition); any other statement of a class body there (an attribute) is unproven. Not inside a
function body: a nested def is local, and the function is already named. A hunk that only
rewrites the parent's header (same indent, the same block keyword, or a `def`/`class` of the same
name, or a rename that leaves no header of the old name) records no member. Java and the C family:
a header that starts with `void` (a package-private method) and a Java generic method (`<T> T m(`)
are definitions. C# (`.cs` only): a property with an accessor list on its line (`int P { get;
set; }`), and a member with an access modifier that is expression-bodied (`=> x;`), opens a block
(`public int P {`) or ends at its name (an Allman property). A switch-expression arm and a LINQ
clause are none. TypeScript: a generic method (`foo<T>(x: T): T {`). Since 8.10.8 (yaadgaar `#184`)
more member kinds are named, in addition to the owner the walk finds (the class stays recorded, so
no name an earlier version recorded is dropped; every proof still reads the 8.9.36 kinds only): C#
generic methods with a block or Allman body (`public T Get<T>(int x) where T : new()`), tuple
return types (`public (int a, int b) M() {`), attributes on the member's line (`[Obsolete] public
void M() {`), expression-bodied members with no access modifier (`int M() => 1;`, `int P => x;`)
or with `=>` at the end of the line, and type declarations with modifiers such as `partial` or
`sealed` (`public partial class Foo : Bar`); JS/TS class-property functions (`handle = () => {`,
`private load = async (x) => {`); Swift computed properties (`var x: Int {`); Kotlin properties
with a getter or setter (`val x: Int` + `get() = 1`); since 8.10.17 (yaadgaar `#191`) Kotlin
class-like declarations with a modifier the keyword reading does not list (`data class E(`,
`sealed class E`, `value class E(`, `annotation class E`, `sealed interface E`, `data object E`,
`companion object E`, `expect`/`actual class E`, an annotation before them). In Kotlin
`enum class E` and `fun interface E` name `E` (before 8.10.17 the keyword reading named `class`
and `interface`, over every read budget: a false stop). A shape that can also be a statement in a
body (no access modifier, or JS/TS and Swift with no modifier) is a member only in a class-like
body (the nearest code line above at a smaller indent, through an Allman `{`, is a class, struct,
interface, record, object, enum, extension, protocol or actor header): `x = () => {` in a method
and a C# local function are no members. A Swift computed property of an opaque type (`var body:
some View {`) is not named: the framework calls it, no code spells it (in a real SwiftUI app
`body` is over the callers gate's read budget); the view stays named. Any member-kind name with more
`git grep -w` hits in the tree than the gate can read for one symbol (200, `CALLER_READ_BUDGET` x
`CALLER_PAGE`) is not recorded either: the plan check would ask for a map of every hit; the owner
stays named, the 8.10.7 reading. A conversion operator to a
keyword type (`operator int(`, `operator bool()`: C_FUNC reads the keyword) records no name: a
keyword type is no name the gate can grep, so its line is unproven (ADR-1575; 8.10.7 recorded
`int`, a name over every read budget). Known limits (the owner only): an indexer, the other
operators, a field or property with an initializer and no accessor, a Python class attribute.
Unproven or module-level (8.9.33, yaadgaar `#174`, ADR-1575): a changed line with no enclosing
definition is `unattributed` only with a proof that it is module-level code, else `unproven`. A
line that starts inside a string, comment or bracket (the scans above) is a line of the statement
that opened it: that statement's definition is named (and the definition its indent names, as
before); an undecidable scan there: unproven. Python: a continuation line at a smaller indent ends
no block in the owner search, and a form feed in the indent is unproven. Rust: a line with an open
`{` on the lexer stack names the base owner of that `{`, else unproven. The other brace languages
(no lexer): the column-0 line the indent walk stops at must be proven top-level (the code line
before it is none, or at column 0 and opening nothing, or indented while the column-0 line starts
with a closer such as `} catch {`, then the same proof one block up), and a changed column-0 line
must not be followed by a column-0 closer (8.10.8 also refused any C# or PHP file with `@"`,
`"""` or `<<<`; 8.10.9 scans them, so their depth counts literal lines too). Since 8.10.1 (yaadgaar `#178`) that column-0 line must also be at bracket depth 0
counted from the file start (an uncountable line before it: unproven; in C, C++ and C# a `#else`
or `#elif`, or a preprocessor line that changes the depth or ends in `\`, makes every later depth
uncountable), so a run of column-0 statements, a preprocessor line or the column-0 text of a
multi-line string inside a body is unproven. Perl, shell, Ruby and Lua (8.10.1, yaadgaar `#168`,
`#162`, `#178`) get a fail-closed line scanner: quotes, heredocs, POD (`=cut` included), Ruby
`=begin` and `%` literals, Lua long brackets, `__END__`, shell `$(...)` across lines, and block
depth (Perl `( [ {`; shell `{` and `}` words at a command start; Ruby and Lua brackets and block
keywords, a Ruby modifier `if` counts nothing). A line inside a literal names the owner of the
statement that opened it; after each hunk the NEW scanner state must equal the base state (a
hunk that opens POD, a heredoc, `=begin` or `--[[` around base definitions is unproven); a
column-0 line is module-level only at depth 0; a new column-0 definition is an addition only when
it starts at depth 0 in NEW, the base after the hunk is at depth 0, and its block closes in the
hunk (or it replaces a removed column-0 definition whose block goes on past the hunk). A column-0
definition line in any brace or scripting language with code after its statement's end on the
same line (`function zz() {} function victim() {`) is unproven. Since 8.9.33 (Max's ruling on PR #152, fewer false stops) more lines
are placed: a Python column-0 line inside a string or bracket names its statement's definition
(and the column-0 definition before the hunk); an indented base statement after a Python hunk
whose parent statement changes (an `if x:` added at column 0 inside a def takes the def's tail)
names its base owner and its new parent's definition; a removed Python header whose body goes on
under a header that a later hunk adds before that body (or a changed first line of a multi-line
signature) names no other definition; and a JS function added after the tail of another is
proven when the base lines after the hunk up to the first column-0 line are close-only, that
line is a closer, and every hunk up to it keeps the bracket depth (comment text counts no
bracket). Depth changed past the hunk (8.9.33, review of PR #152): in a brace language (not Rust,
whose lexer check covers it) the running bracket depth, added minus removed over every hunk so
far, must be zero after each hunk. Else the base code lines up to the next hunk changed their
block (a function left open swallows the next ones; a moved closer takes a statement into or out
of a block): a definition line names itself, an indented line names its owner, any other line is
unproven. A depth that cannot be counted is unproven too: a line with two literal delimiters, a
JSX or interpolation edge, an undecidable scan, a PHP line that holds `?>`, a C# or PHP line
after an undecidable one (8.10.9: heredoc, nowdoc, verbatim and raw string lines are counted;
their text counts nothing)
(brackets inside a string, template or comment count nothing; an opener or closer line counts
its code part). A JS `/` is read as the scan reads it (a division after a call or group `)`, a
name, a number, a property or a `]`; a regex at an expression start); an undecided `/` is counted
both ways, and two counts that differ cannot be counted. PHP (`php_counts`: `'...'`, `"..."`,
`` `...` ``, `//`, `#` and `/* */`, `#[` is code, a `//` or `#` comment ends at `?>`) and C#
(`cs_counts`; a preprocessor line counts nothing) have their own per-line counts. The `{$...}`
and `${...}` holes of a PHP `"..."` string and the `{...}` holes of a C# `$"..."` string are code
with their own nested strings and braces (`php_str`, `cs_istr`); a hole left open at the line end
cannot be counted. PHP `?>` (in code, or ending a `//` or `#` comment) returns to HTML, whose
text counts no bracket, until `<?php` or `<?=`; a file starts in HTML; another `<?` (a short
open tag) makes that line and the rest uncountable. For C# and PHP the lexer state at each hunk
end (PHP code or HTML, a string, a comment, a heredoc; C# a comment, a verbatim or a raw string)
must be the same in the base and the NEW file, else the depth cannot be counted. A test checks
`php_counts` against PHP's own tokenizer (`token_get_all`) when `php` is installed. 8.10.9 was
checked against PHP's tokenizer (line-start state, 7,021 files) and Roslyn (line-start state and
bracket counts, a synthetic corpus of every C# literal form): no line read as code that is not.
Ruby, Perl, Lua and shell are unchanged (yaadgaar `#168`: a `}` plus a new `sub` or shell
function inserted mid-body still names nothing in Perl and shell). Any added line at indent > 0, a nested
definition and its decorators included, names the innermost base definition above it with a
smaller indent; the one exception is a new member of an existing class, struct, impl, interface or
trait (a new method), which records nothing (known limit: it may override an inherited method). A
decorator line belongs to the definition after it; a line that only closes a block names nothing.
Any other removed line names the innermost definition above it. A multi-line signature (`def f(`
... `) -> T:`, Go `func F(` ... `) T {`, a TS method) counts from its opening line, and an
Allman brace on its own line is stepped over to the signature above it, unless that line ends a
statement (8.10.8, yaadgaar `#188`: a `;` at its end, or a close-only line with a `;` or a `}`
alone, not the `)` that closes a multi-line signature; a K&R C parameter list
still leads to its header): `const a = 1;` then a lone `{` block names no `a` (a changed line in
it, or its column-0 closer, is module-level with the proof, else unproven). Known limit: with no
`;` (JS with no semicolons) the line above is still read as the owner. A decorated new member,
and a new nested class or struct, name the enclosing class. Since 8.9.13 (yaadgaar `#121`), in `.rs` files only, an
indented `//`, `///` or `//!` comment above a plain new member of an impl and the rustfmt closing
line of that member's multi-line signature (`) -> T {` at the member's indent) belong to that
addition, when the member cannot take over existing lines: the base line after the hunk
(comments stepped over) is a definition, a decorator, a close-only line or the end of the file
and is not deeper than the member, and the base line before the hunk ends a member. In every
other language comments and signature closers count as before. The plain-new-member skip has
an indent guard in every language (the base line after the hunk is not deeper than the member;
the base line before it opens no string or bracket), so a new member inserted inside an
existing method body (before its tail, or before a deeper nested definition or decorator) names
the class. A Rust inherent `impl` block is named by its type's last path segment
(`impl<T> a::X<T>` is `X`); a trait impl has two names, the trait and the self type, each its
last path segment without generics (`impl fmt::Display for &a::X` is `Display` and `X`;
`for Box<X>` gives `Box`); with no readable self type (`for [T]`) or a blanket impl over its own
generic (`for T`), the trait only. A whole new top-level impl block records nothing for base
impls of the same names (8.9.26): header and closing `}` at column 0 in the same hunk; a small
Rust lexer (strings, raw strings, chars, lifetimes, nested comments, a BOM and a shebang) finds
the base up to the hunk and the new file up to the header in code with no open bracket, and the
block's own brackets closed exactly at its last line; the
base lines around it are top-level item ends and starts; else the re-add rule applies;
a header split by a `where` clause, or with `->` in its generics, is no definition (known limit,
fail closed). A `#[...]` attribute on a new method, and a new `type` item, name the impl. A
Rust `mod x;` or `mod x {` line is a named item (8.10.19, ADR-1757), as `struct X;` is: a new top-level
one is an addition, a changed or deleted one names the module; a line in a `mod` body keeps the 8.10.16
reading (Max, 2026-12-19); `macro_rules!` is not read (a new top-level macro still stops). A
header after leading closers on its line (`; public void Evil()`, `} void f() {`, `); void f() {`,
`]; function f() {`), after a block comment that closes on the line, or after a `*/` that closes a
comment the line starts in, is read too (8.10.24, yaadgaar #205), in every brace language and in
Ruby, Perl and Lua: the owner walk and a changed base line name it, and the earlier reading stays.
When the first closer is `;`, or a comment follows a closer, code that is no readable header is
unproven (an ASI guard such as `;(function () {` stops); any other such line with no readable
header (`} else {`, `});`) keeps the earlier reading. A Rust block comment nests. Leading
annotations and attributes are stepped over (8.10.30, yaadgaar #217): `@Name(...)` in Java, Kotlin,
Scala, Swift and JS/TS, `#[...]` in Rust and PHP, `[...]` in C# (`} @Override public void f() {`).
The code after each `{` and each top-level `;` is read too when the line leaves two `{` open, or
holds code after such a `;` (`} else if (a) { function f() {`, `} const t = 1; function f() {`):
a keyword-led header there is named, and a header shape there that is not read is unproven when the
first closer is `}` or `;`. A call, an expression or a control-keyword statement there keeps the
earlier reading, and so does a `;` after a top-level `if`, `for` or `switch` (a Go init statement).
A line that leaves at most one `{` open and has nothing after a top-level `;` (`} else if (x) {`,
`}).then(() => {`, `}: { a: T }) => {`) keeps the earlier reading. Known
limit (ADR-0645 exception, Max 2026-11-26): a Rust raw string (`r#"…"#`) or normal string that
already holds fn-shaped lines on both sides of an insertion. A rename onto an excluded path (a
criterion test, the plan doc) is checked as a deletion of the old file. JS
`X.y = function` and `X.y = (...) =>` are definitions. A renamed file is diffed old blob against
new blob at the base path, so only its real changes count. Each definition is printed as
`{name, at: "<path>:<line>", end}` (`end` = the last line of its body), every one of a name. The
program does this itself instead of reading git's hunk header: without a `diff=` attribute git
names the nearest column-0 line, the class rather than its method. It also prints `excluded`
(the criterion test files and the plan doc), `unclassified` (files no definition pattern covers,
and binary diffs), `unattributed` (`<path>:<line>` of a change proven to be module-level code,
such as an added import) and `unproven` (8.9.33, yaadgaar `#174`, ADR-1575: `<path>:<line>` of a
change the program cannot attribute safely: every fail-closed path above writes there, never to
`unattributed`). Path names are printed with non-printable characters escaped. The
relayed lists must match the program's digest. The program also prints `generated`, each fleet dist (8.10.0: `plugins/max/workflows/build-engine.js` and `build-run.js`) when every dist's blob equals the build of `plugins/max/src/build-engine.js` at both the base and the tree; that dist's lines are not scanned (a stale base dist is scanned), and the workflow logs it as skipped (generated from src). Since 8.10.0 the program still compares the top-level definitions of each skipped dist at the base and the tree: a definition added to, removed from or changed in that dist is reported at the dist path, unless the src scan reports it at the src itself and the dist keeps it. A region-marker edit moves code between dists with no src definition changed, so this check finds it. Since 9.0.29 (yaadgaar #273) a definition a dist gains is still reported, and the program also lists it in `src_new` when its name has no word occurrence in the src at the base and its segment passes a positive token grammar (Max's ruling "Strict allowlist": printable ASCII with no `\`, `/` or backtick; no update or compound operators; full tokenization into identifiers, numbers, one-line quote strings and fixed punctuators; strict numbers; no string right after `[`; a lone `=` only in `const NAME =` / `let NAME =`, with `let` first or after `;`, `{` or `}`; none of a fixed list of identifiers such as `eval`, `globalThis`, `constructor`, `for`, `delete`; one binding at depth 0). Module bindings are covered; writes to global-object properties are closed best-effort only, by that identifier list; calls and method calls on base objects still clear. The workflow clears such a finding only when the name is a whole entry of the plan's `allowed_additions.symbols` (Max's ruling: both conditions, nothing else clears). A dist finding names the definition's base line (the line `changed_symbols` cites), or its tree line when the dist gains it.

The fixer program (3.0.0) runs the hooks in a scratch checkout of HEAD under `scratch_dir`
(`git worktree add --detach`, hooks off for that checkout only): only the selected files are
copied in, and only they are copied back. The hook surface is exact: the config, every path a hook
`entry` or `args` names, and the files of every `-m` module an entry runs (`a/b.py`,
`a/b/__init__.py`, `a/__init__.py`); a path that only appears in a `files:` or `exclude:` regex is
not hook code and is formatted. A hook path that is a directory (`pytest scripts/tests/`, 5.0.4)
differs from HEAD when a path under it differs between HEAD and a temporary-index snapshot of the
worktree (no `assume-unchanged` or `skip-worktree` bit), an untracked or ignored path is under it,
or a gitlink is under it, selected paths included; a symlinked or replaced directory differs too. Before that comparison the
program deletes, under the directory hook paths only, the untracked or ignored `__pycache__` and
`.pytest_cache` contents and `*.pyc`/`*.pyo` files (never a tracked file, never a selected path,
never through a symlink: a link is left for the comparison, which refuses it) and relays them as
`purged` and `purged_paths`. format-plan and the commit step run the hooks with
`PYTHONDONTWRITEBYTECODE=1`. The config is read only with PyYAML (`yaml.safe_load`, in a
subprocess that prints JSON: `entry`, `args` and `language` of every hook of every repo, any YAML
form). The interpreter is pre-commit's own, which ships PyYAML: the program follows the
`pre-commit` executable's shebang, and a shell wrapper's `exec` target (pipx, nix), to that Python;
then it tries its own `python3`. A nix wrapped script adds its site-packages to `sys.path` itself;
the program reads those `/nix/store/.../site-packages` paths from the script and adds exactly
them, so the nix pre-commit's own Python finds PyYAML. The loader runs as `<python> -I -c` with
cwd `/`, so a `yaml.py` or `json.py` in the worktree is never imported. No interpreter with PyYAML:
the step is refused (the surface is unknown); there is no line parser. Every embedded program of
the workflow runs as `python3 -I` (no cwd on `sys.path`, no `PYTHON*` environment, no user site)
and takes the worktree as an argument; a test checks each invocation. When a surface path differs from HEAD, or a selected path goes
through a symlink (HEAD mode 120000, a symlinked parent at HEAD or in the worktree, or a realpath
outside either checkout), nothing runs (`refused`, `stop_gate: hash`). A helper that a hook entry
imports without the config naming it is a residual (ADR-1152). A scratch checkout a killed run left
behind is removed first. Each `pre-commit` run is capped at 180 s. A cache a hook leaves in the
scratch checkout is ignored.

The script then refuses, with `needs_human` and `stop_gate: "callers"` before anything is
committed:

- a definition whose name is no symbol of the sealed `changed_symbols`, or whose symbol has no
  occurrence in the same file inside the definition's lines (a same-named function in another file
  is not covered: "mapped only elsewhere");
- an unproven change (8.9.33, yaadgaar `#174`), always, whatever files the plan lists: one finding
  names the first 20 lines and counts the rest;
- an unclassified file, an unattributed (module-level) change, or a definition whose name is no
  identifier (a hyphenated Makefile target, which `changed_symbols` cannot name), in a file the
  plan does not list explicitly: in `allowed_additions.files` or a repo obligation's `files`. An
  occurrence of a mapped symbol in that file does not count (a file that calls `foo` waives
  nothing else). A CHANGELOG or docs file an obligation lists passes; an added import needs its
  file in `allowed_additions.files`.

Every excluded and every unclassified path gets a gate line. The script cannot tell a coder's scope
creep from a planner's miss, so a human decides (re-plan with the symbol mapped, or narrow the
change); a `plan_wrong` re-plan would let the coder's edit widen the plan by itself.
Definitions are found by keyword (`def`, `class`, `function`, `fn`, `func`, ...), by JS arrow,
method and module-level `const`/`let`/`var` forms, by shell `name()`, by Makefile targets and
variables (`Makefile`, `*.mk`), by C-like signatures, and by module-level assignments (Python, JS,
shell, Go, Rust and Ruby constants). Extensionless files are classified by their shebang (python,
sh, bash, zsh, node). Limits: indentation-based and line-based; a decorator line counts as
module-level. A ref sealed before 2.1.6 (`changed_symbols: null`) skips the check with the gate
line "build caller check skipped".

Intake classifies the input and fetches its text: a task through yaadgaar `read_task` (when present), a Jira
ticket through the Atlassian MCP, an issue or PR through the checked `gh_cmd` (5.0.8) or the Codeberg API, a plan
file, or free text. It returns `brief: {title, description, sources: [{kind, ref, url, body, id,
project}], repo, plan_path}`. `kind` is one of `ledger`, `yaadgaar`, `jira`, `github`, `codeberg`,
`plan` and `text`. `id` and `project` are null except on a `yaadgaar` source. `url` and
`plan_path` may be null. Free text, a plan and a yaadgaar task work in the caller's repo. Since
7.0.0 (yaadgaar #699) intake never produces a `ledger` source: the kind stays only for plan refs
sealed before 7.0.0 (see "Ledger adapters"). The plan run refuses it in script code, before any agent
for an `L<N>` input and after intake for a brief that names a `ledger` source, on every project
(7.0.0 review F1). The `body_slug` schema property is removed.

The yadgar ledger body page (6.2.0, ledger 2058: `task_get`, then `wiki_read` of the `body_slug`
page) is retired with the yadgar ledger in 7.0.0.

### Ledger adapters (5.0.0, R2)

Preflight's last action is a tool census: one `ToolSearch` select of `mcp__yaadgaar__read_task`
(7.0.0: the yadgar `task_get` is no ledger tool any more), relayed as `ledger_tools` (a list of
names). An MCP server that is
not configured or not connected has no tools, so its names are absent. `max:judge` cannot see
the ledger write tools (`disallowedTools`), so a read tool stands for its server.

The census is advisory: a relay of `ToolSearch` can miss a tool, so it never blocks a ledger
path. A malformed census counts as `[]` (logged). The agent that needs a ledger tool loads it
itself and reports it absent only when `ToolSearch` finds no such tool.

- Intake gets `ledger_tools` as a hint and `ledger` (always `yaadgaar` since 7.0.0). It
  tries the ledger tool even when the census does not list it. Only when `ToolSearch` finds none
  does it record `{ledger, project, call: <tool>, error: "absent"}` in `tried`. A task-id input
  (`L123`, `123`, `#123`, `yaadgaar #123`) whose every ledger call is `absent` stops: "no task
  ledger available; give a URL, Jira key or text (census: [...]; this project's ledger needs
  <tool>)".
- The write-back adapter (`ledgerAdapter(project, sources, tools)`, pure): `yaadgaar` (a yaadgaar
  source, any project), `tracker` (a GitHub, Codeberg or Jira source: the one marked comment is
  the whole write-back; no second comment), else `none`. A legacy `ledger` source (a plan ref
  sealed before 7.0.0) never picks an adapter: its reason says the yadgar ledger is retired.
  The census only adds a note to `ledger_reason`. The result carries `ledger_adapter` and
  `ledger_reason`. A non-ledger source needs no tool call.
- The yaadgaar read step always runs for a sealed yaadgaar source. A read that finds no
  tool returns `unavailable`: nothing is written, the entry hands back its `section_text`,
  `ledger_status` is `unavailable` and the adapter falls back to `tracker` or `none`. A present
  tool that fails at call time stays `failed`. Neither stops the run. `ledger_status` is `none`
  when no ledger entry exists. A legacy `ledger` source is never read or written (7.0.0): its
  entry is `unavailable` with the `section_text` to paste into the migrated yaadgaar task (title
  prefix `L<N>: `). A build with a `yadgarhq/` `args.project` stops at build start instead.
- The intent judge gets `ledger_task` only through a ledger adapter, and never reads tracker
  comments as rulings. A build with `confirm: "auto"` whose rulings re-read reports the ledger
  tool absent stops with the same sentence (Max's ruling: only plans that used a ledger reach
  it); run it with `confirm: "ask"`. A legacy `ledger` source is not re-read (7.0.0): the yadgar
  ledger is frozen, so the sealed body is the current one, and the judge gets no `ledger_task`.

Since 3.1.3 (ledger 1979) intake resolves a task id only by calling the ledger tool, and the tool's
answer is the truth. `args.project` is the ledger scope and is independent of `repo`: since 7.0.0
(yaadgaar #699) every project, and no project, reads `mcp__yaadgaar__read_task(number)`; an `L<N>`
input stops (`needs_human`): its migrated yaadgaar task carries the title prefix `L<N>: `. The repo's
`.yadgar` files and origin never decide the ledger. A yaadgaar source carries the `id` (URN) of the
answer (`yadgar:task:<uuid>`), and `tried` must hold the `read_task` call that returned it; else it
stops (`needs_human`), and so does an answer that names a project other than `args.project`.
An answer that names no project (an empty or absent field: `read_task` names none for the client's
own project) needs proof (5.0.9, ledger 2032): preflight runs `session_project.py` in the session's
start directory, which derives the client's project by the client's own rule (`.yadgar/project-id`
walking up, else origin). It must equal `args.project`; a different one or no proof stops.
Intake lists every ledger call it made in `tried`. On a task-id input that stops, the script
appends the ledgers tried, their projects and the error text intake reports for each call
(unfiltered, labelled `error (as reported by intake agent):`) to the reason. It drops the agent-written reason or call when it
advises changing the repo's project id. `confirm: "auto"` with no `args.project` and a
task-id input stops before intake. Under `confirm: "ask"` the result carries `ledger_source`
(`ledger`, `ref`, `id`, `project`), and the reason names it. A Jira ticket that
names no repo, or several, stops with `needs_human`. The task id comes from the first ledger, Jira,
GitHub or Codeberg source (`plan` for an ingested plan, `task` for free text). The slug comes from
the brief title.

Since 2.1.4 the full plan ref is a local git object, never a file and never pushed: an annotated
tag object (`git mktag`, no tag name, index untouched, `core.hooksPath=/dev/null` so no hook runs)
whose target is the plan commit and whose message is the sealed JSON, at
`refs/fleet/<task id>/plan`. A re-plan moves that ref to the new plan commit and keeps the earlier
value as `refs/fleet/<task id>/plan-<n>` when its target or message differs. When the plan doc and
`plan_base` are unchanged, the program reuses the earlier plan commit (6.0.0). The plan commit holds `plan_path` only; nothing under
`.fleet/` is written, staged or committed, so a global `.fleet/` gitignore changes nothing. It
holds `branch`, `plan_path`, `plan_sha256`, `criteria`, `brief`, `task_id`, `slug`, `tldr`,
`plan_diff` (2.1.0), `plan_facts` (scope fence, estimate, `test_cmd`, `repo_obligations` and,
since 4.0.0, `change_kind` and `new_behaviour`), `history` (cumulative runs, re-plans and agents,
and since 4.0.0 an optional `preflight` record), `project` (4.0.0, ledger 1992: the plan run's
`args.project`, or null) and `seal`, the sha256 of the canonical JSON of the rest. A build without
`args.project` uses the sealed `project`. A build whose `args.project` differs from it stops with
"project mismatch". It holds no held-out example. Commit-plan
reads the ref back with `git cat-file tag`; the script checks that the commit holds exactly
`plan_path`, that the tag targets the plan commit, and that the message parses to the sealed ref.

The caller gets only a tiny `plan_ref`: `{branch, plan_commit, plan_ref, ref_sha256, repo}`, where
`plan_ref` is `refs/fleet/<task id>/plan` and `ref_sha256` is the sha256 of the tag message bytes.
The skill passes it back unchanged. A tiny ref with `ref_path` (2.0.1 to 2.1.3) stops with
`needs_human` "plan_ref from an unsupported fleet version; re-run plan"; there is no compatibility path.

Since 2.0.3, `plan_facts` is
`{allowed_additions, est_diff_lines, test_cmd, repo_obligations, commands}`, covered by the seal.
Build mode refuses a ref without `test_cmd`, `repo_obligations` and `commands` (made by 2.0.2 or
earlier) with `needs_human` "plan_ref from an unsupported fleet version; re-run plan" (8.5.4: one
refusal for every ref from fleet 2.1.3 or earlier).

### confirm "auto"

After plan-audit approves and the plan is committed, `confirm: "auto"` runs these gates in order.
The first failure stops the run:

1. **G1 intent.** The role `fleet-intent-judge` (as `max:judge`, fingerprinted on the fleet
   worktree) gets the brief with the source bodies, the ledger task body with its rulings
   (`ledger_task`), `plan_path`, `criteria`, `plan_diff`, `allowed_additions`, `repo_obligations`
   and `commands`. It returns `verdict` (`approve` or `refuse`), `deviations` (each
   `{item, allowed_by, source_ref, fails_closed, verdict, reason}`) and `coverage`
   (`{covered, missing}`). The script passes the gate only when the verdict is `approve`, every deviation has verdict `approve`, a non-empty
   `allowed_by` and `fails_closed: true`, and `coverage.covered` is `true`. A `needs_human` or
   `failed` from the judge fails the gate too.
2. **G2 commands.** Every entry of `commands` must be the `test_cmd`, or a `check_cmd` of exactly
   `pre-commit run <id> [--all-files] [--hook-stage <stage>]` whose hook id appears exactly once in
   `.pre-commit-config.yaml` at `plan_commit`. A read-only infra step (`infra:precommit-ids`) runs a
   fixed program: `git show <plan_commit>:.pre-commit-config.yaml`, parsed with PyYAML. No config,
   no PyYAML or a parse error fails the gate. A refused command (`run_by: nobody`) fails it.
   Since 4.0.0 the step runs on sonnet, and its output carries args and a digest the script
   checks before the gate; a mismatch stops the run (`stop_gate: contract`).
3. **G3 scope fence**, pure script code over every planned path (criteria `test_files`,
   `allowed_additions.files`, obligation `files`) and every command. It refuses `*.tf`, `*.tfvars`,
   a `terraform/` or `.terraform` dir, `kustomization.y*ml`, YAML under `k8s/` or `manifests/`,
   `charts/*/templates/`, anything under `.github/` or `.fleet/`, `rulesets`, secret-like paths (`.env*`,
   `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_dsa*`, `id_ecdsa*`, `id_ed25519*`, `*credentials*`,
   `kubeconfig*`, `.netrc`, `.npmrc`, `.pypirc`, a `secret/` or `secrets/` dir, and a `*secret*` name
   that is not a source file: since 8.3.1 `secrets.py` and its tests go on), a path with a `.` or `..`
   segment (since 8.10.16; `/` and backslash both split), a path with a backtick or a control
   character (C0, DEL or C1, newline and tab included; since 8.10.25), a command that names kubectl, helm or
   an IaC tool, the default branch as the target, and a work repo other than the caller's.

On a failure the result is `needs_human` with `failed_check` (`intent`, `commands` or `scope`),
`intent` (the judge output), `plan_ref`, `plan_path` and `needs_max_section`: ready markdown with
the failed check, the reasons, the judge's quotes and the plan path. It never asks. Max rules in the
task, then the run is repeated in build mode with the same `plan_ref` and `confirm: "auto"`.

When all gates pass, the same run continues into build mode with the `plan_ref` it just made. It
skips preflight and workspace (already done in this run) and runs the shared verify path
(load-ref, verify). The result carries `auto_confirmed: true` and `intent`.

Build mode with `confirm: "auto"` re-runs G1-G3 before any writer: intake re-reads the sealed task
(`intake:rulings`, so new ledger rulings count), the script checks that it resolves to the same
source and repo, and the intent judge runs again (`:rerun` labels). A failure returns the same
`needs_human` shape. A ref made before 2.1.0 has no `plan_diff` and stops with "plan_ref from an
unsupported fleet version; re-run plan".

### Build mode

args: `{mode: "build", plan_ref, date, run_nonce, project?, confirm?}`.

| Step | Agent              | Gate in script code                                                        |
| ---- | ------------------ | -------------------------------------------------------------------------- |
| 1    | -                  | tiny `plan_ref` shape wrong -> `needs_human` before any agent              |
| 2    | preflight          | as in plan mode                                                            |
| 3    | workspace (infra)  | reuses the fleet branch and worktree                                       |
| 4    | load-ref (r/o)     | ref file at `plan_commit`: sha256, seal, branch, repo (below)              |
| 5    | verify (read only) | plan hash at `plan_commit` and HEAD; HEAD position (below)                 |
| 5a   | auto gates         | `confirm: "auto"` only: G1-G3 against the current rulings                  |
| 6    | test writers       | one per criterion, in parallel, all in the ONE fleet worktree, uncommitted |
| 6a   | fixers (infra)     | `pre-commit run --files` on the round's test files until stable (below)    |
| 7    | hasher (ownership) | HEAD unchanged; changed paths = the pending criteria's reported files      |
| 8    | test judge         | `revise` routes findings to the named writers only; 3 rounds max           |
| 9    | hasher (freeze)    | test files and runner config; `freeze_tree` = the worktree tree            |
| 10   | coder              | works uncommitted; status checked after the hash check                     |
| 10a  | fixers (infra)     | `pre-commit run --files` on every non-frozen dirty path (below)            |
| 11   | hasher             | HEAD moved -> stop; any changed, new or removed hash key -> round rejected |
| 11a  | gates (r/o)        | coverage, mutation, security scan, held-out runner (see "Gates")           |
| 12   | code judge         | `fix_code` -> coder; `fix_tests` -> test judge; `plan_wrong` -> re-plan    |
| 12a  | -                  | `approve` with an unmet obligation -> `fix_code` (counts as a round)       |
| 12b  | changed-defs (r/o) | a modified existing definition outside `changed_symbols` -> stop (below)   |
| 13   | commit (infra)     | `git add -A`, staged tree = `code_tree`, ONE commit WITH hooks (below)     |
| 14   | push (infra)       | `.fleet/` check first; pushes; a hook rejection -> coder (`fix_code`)      |
| 15   | pr-opener          | `.fleet/` check first; PR (ready unless `draft`) at `approved_sha`         |
| 16   | review             | pr-review, plus the non-weakening sweep for gate changes (below)           |
| 16a  | pr-opener          | only `pr_body_claim`/`pr_body_format` blocking -> body update, re-review   |
| 17   | write-back         | ledger section and one marked comment per external source                  |

### No commit before approval

Many repos run the full test suite in a pre-commit hook, so a commit of RED tests always fails, and
hooks are never bypassed. So nothing commits until the code judge approves.

- **Writers** all work in the one fleet worktree (`main_worktree`), concurrently, on disjoint
  `test_files`. They never commit. After each writer round the hasher lists the changed paths: the
  tree delta from the state at the round start (`git diff --name-only <base_tree> <tree>`) plus
  every changed hasher-map key (an ignored conftest, an ignore rule). The script checks that HEAD
  did not move ("writer committed"), that every writer's `files` holds only its own criterion's
  test files ("writer AC1 touched <p>"), that every changed path is a test file of a criterion
  pending this round ("writer touched <p>"), and that every changed path was reported in a
  writer's `files`.
- **The coder** works uncommitted too. The post-coder hasher stops the run when HEAD moved
  ("coder committed"). The hash and fingerprint gates work on the files, as before.
- **Tree fingerprint.** A worktree state is `{head, tree}` plus the hasher maps. `tree` is built in
  a temporary index outside the worktree: `GIT_INDEX_FILE=<tmp> git read-tree HEAD`, `git add -A`,
  `git write-tree`. The real index is not touched and no hook runs. A judge's before and after
  states must match in HEAD, tree and every hasher map (the maps cover ignored runner config, which
  the tree does not). Since 5.0.5 the hasher writes its ignored map to
  `<scratch>/hashes/ignored-<sha256>.json` and relays only `{count, sha256, settings, file}`
  (count and digest of every entry but `.claude/settings.local.json`, that file's hash inline), so
  no relayed field grows with the repo's file count; a change of digest or count stops the run as
  before. Since 5.0.7 (ledger 2020) every map goes to disk the same way
  (`<scratch>/hashes/<map>-<sha256>.json`) and the relay holds `{count, sha256, file}` per map, the
  `git` map's `inline` values the script reads or moves itself (`core.hooksPath`, the run-state refs
  `fleetref:refs/fleet/*`), and `{count, sha256}` of the shipped programs' map: no per-file hash is
  relayed. The script compares the summaries; where a step routes by key (the writers' ownership
  check, the re-freeze, the post-coder check) or names keys in a stop, `hash_diff.py`
  (`infra:hash-diff:<step>`) gets `<scratch>` and 12-hex handles of both states' files (no agent
  types a 64-hex value), resolves each to exactly one file, checks it against the sha256 in its
  name, and lists the changed `[map, key, kind]` rows (at most 50, with the total) and the full
  shas it read, which the script checks; never a map value.
  A comparison that fails, or lists fewer rows than changed, is never routed (fail closed). A hasher
  output over 64 KiB exits non-zero. A program relay that fails only on its digest is dispatched
  once more to a fresh agent (`<label>:digest-retry`, on the agent cap, gate-logged); one whose
  program ran on other args than the step sent, as `<label>:args-retry`; read-only programs only.
  7.1.1 (L2142): a relay marked failed whose only defect is its digest (a 64-hex string the relayed
  keys do not hash to) is retried too; a failed relay with no digest is not. A relay marked failed
  for its program's own `error` (a valid digest, the sent args, a non-empty error) goes to the
  caller's error branch, which stops or reports as for an ok relay with that error, for
  `ruleset_surface`, `hook_surface`, `pr_state`, `ci_watch`, `orch_scan`, `policy` and
  `precommit_ids`; `pr_state` gets no retry (a write step). `freeze_tree` is the tree at freeze; `code_tree` is the tree the code judge
  judged. Test judge and code judge get `freeze_tree`, `code_tree` and `plan_commit`; diff
  production changes with `git diff <freeze_tree>`.
- **Scope fence on the real changes** (every mode, not only `confirm: "auto"`). The post-coder
  hasher lists every path this build changed (`git diff --name-only <plan_commit> <tree>`, the
  tree holding untracked files too), and the writer-round listing does the same per round. Verify
  fences the commits already on the branch (`git diff --name-only <plan_commit>..HEAD`) before any
  role runs. The review paths and the sweep trigger also diff from `plan_commit`. Any
  path the fence refuses (IaC files, Kubernetes and Helm manifests, `.github/`, rulesets,
  secret-like paths; see G3) stops the run with `needs_human` naming the path
  (`stop_gate: scope`), before anything is committed.
- **Commit step** (`infra:commit:r<n>`), after the code judge approves and the obligations gate
  passes: `git add -A`; the staged tree (`git write-tree`) must equal `code_tree` ("staged tree X
  != code tree Y", nothing committed); then ONE `git commit` WITH the hooks, never `--no-verify`,
  never `--amend`. The step then builds the worktree tree again.

  - The commit fails and the worktree tree still equals `code_tree`: a hook rejected it. The hook
    output tail goes to the coder as `fix_code`; the changes stay staged; this counts as a code
    round.
  - The worktree tree differs from `code_tree` (an auto-formatting hook rewrote files), or the
    committed `HEAD^{tree}` differs: `needs_human` "hook modified files". Never auto-accepted.
  - Success: `approved_sha` = the new HEAD.

  The first commit's subject is `<type>(<scope>): <slug words>`; each later one (a review or hook
  fix) is a NEW commit `fix(<scope>): code round <n>` (the PR squash-merges). Since 6.0.0 the
  type, the scope and the PR title follow the sealed convention (see "Conventions" below).

Load-ref: an infra step reads the plan refs with `git cat-file` and returns each tag's target,
message and message sha256. The ref named by `plan_ref` must be an annotated tag of `plan_commit`,
its message sha256 must equal `ref_sha256`, the inner seal must hold, and its branch, repo and task
id must match the tiny ref. A missing ref or any mismatch stops with `needs_human` "plan ref missing
or changed; re-run plan" before any role runs. The script then uses the loaded ref. The plan ref is
frozen with every other `refs/fleet/*` ref in the hasher's git map, so a coder or writer that moves
it trips the freeze; the script's own plan-ref write in a re-plan updates the frozen snapshot.

Verify: the sha256 of `plan_path` at `plan_commit` must equal `plan_sha256`, or the run stops with
"plan changed since approval". HEAD must equal `plan_base`, or descend from it by commit-step
commits of this plan only (exactly the two subject forms the sealed convention builds),
with `plan_path` unchanged. Anything else stops with the same reason.
Stage-plan, commit-plan and verify run the same embedded hash program.
Since 3.1.0 no step relays raw git output for these checks. Verify runs `VERIFY_SINCE_PY`
(worktree, `plan_base` since 6.0.0, plan path), which prints `{head, is_ancestor, commits_since, plan_touched,
changed_since, args, digest}`; commit-plan runs `PLAN_FILES_PY`, which prints
`{head, commit, parent, files, args, dsn_paths, digest}`. `args` echoes the program's arguments, and the script compares them
with what it passed.
The script recomputes each digest and stops the run (`failed`) on a dropped or changed entry or a
missing list. Every embedded program runs as `python3 -I`; a program that reads the repo takes the
worktree as an argument and runs git with `-C <worktree>`. The 3.1.0 programs (the push classifier
too, which reads only its output file) change to `/` before they do anything.

The risk tier is still computed and logged (short = `est_diff_lines < 20` AND `new_behaviour`
false), but the fleet always takes the full path: no role prompt supports a coder without frozen
criterion tests. A criterion with `test_files: []` is manual: it gets no writer, no frozen entry and
no disjointness check, and it still reaches the PR opener so a human sees it.

Worktrees live under `<repo>/.claude/worktrees/fleet-<task id>-<slug>/` (`main`, `scratch`,
`replan-<n>`). The workspace step adds `.claude/worktrees/` and
`.claude/settings.local.json` to the repo's `info/exclude` when they are not already ignored.

### plan_wrong

A `plan_wrong` verdict stops the build. The script:

1. takes the code judge's `plan` findings and parses each `Proposed plan change: <line>` into
   `proposed_plan_change[]` (a finding without that line is used whole and logged);
2. creates a detached worktree at the old `plan_commit`, runs scope-and-plan (the findings are an
   extra `text` source) and plan-audit there, and seals the new plan there on the same `plan_base`
   (off the branch, 6.0.0);
3. saves the old head as branch `fleet/<task id>-<slug>--superseded-<n>` and the uncommitted work
   (the judged tree) under `refs/fleet/<task id>-<slug>/superseded-<n>-tree` (`git update-ref` to
   the tree object; no commit is created, nothing is pushed), then resets the fleet branch to
   `plan_base` and runs `git clean -fd` (never `-x`);
4. returns `awaiting_confirmation` with `proposed_plan_change`, `plan_findings`, `superseded_ref`,
   `superseded_tree_ref` and a fresh `plan_ref`.

The next build run starts fresh from the new plan, with a new freeze. Round and agent caps reset per run; `cumulative` counts runs, re-plans and
agents across runs.

### Write-back

After the review, build mode writes back once. A failure here never changes the run status. Since 6.0.0 the
write-back runs before the CI watch (ruling 2045 order) and skips a source that already carries the
fleet marker, so the CI outcome is in the run result (`ci`), not in the ledger section.

### Conventions (6.0.0, ledger 2042)

At plan time `pr_convention.py <worktree> <gh_cmd|-> <owner/repo|-> <default_branch>`
(`infra:pr-convention:plan`; 8.0.0: the `pr_convention` slot of `infra:surfaces:plan`; GET
requests only) finds the title convention, first match:

1. a required workflow in `rules/branches/<default>` (org rulesets included) whose path names
   `pr-title`: style `scoped-key`, with the types and the key rule read from its checker's `TYPES`
   literal when the checker is readable;
2. a commitlint or semantic config in the repo (`type-enum` types when listed): `conventional`;
3. 80 % or more of the last 20 merged PR titles (5 at least): `scoped-key` or `conventional`;
4. else the fallback `type(component): summary` (ruling 4).

The body convention is the repo's PR template, else the org's (`<owner>/.github`), plus the
required sections and minimum length of a required `pr-body` workflow's checker. The planner names
a `component` (one word; the repo name when it gives none or an unusable one). The plan ref seals
`plan_facts.conventions` and `plan_facts.component`; the build never re-reads them. The type comes
from `change_kind` (`bug_fix` -> `fix`, `feature` -> `feat`, `refactor`, `chore`; a type the
checker does not list becomes `chore`), the scope is `component` (`component, KEY` in scoped-key
style, `KEY` the Jira source's key or `NOJIRA`). The internal task id is never in a commit subject
or the PR title. The PR opener gets `title` (it must use it verbatim; the script checks the title
it reports) and `body_convention`. Verify knows fleet commits by these two exact subject forms; a
resumed run also checks that HEAD is the run-state's `approved_sha`, so no trailer is needed.

One builder makes the summary of both the commit subject and the PR title, so the two agree
(8.9.10, yaadgaar `#123`). It reads the first line of the plan `tldr` (else the branch slug, else
`update`), strips accents (NFD), lowercases it and deletes apostrophes (`don't` -> `dont`). It
keeps letters, digits, spaces and `. , _ : ( ) # > / -`, and turns every other character (quotes,
`$`, backtick, backslash, `!`, `;`, `|`, `&`, control characters and newlines) into a space: the
commit step and the pr-opener paste the text in single quotes. It drops absolute paths and URLs (a
word with `/` at its start or after punctuation). It splits each word on `#`, `(` and `)` and drops
a part that is the task id or a source ref, with the `#` before it (`yaadgaar#123` -> `yaadgaar`);
it never splits on `-` or `.`, so a ref `42` leaves `v1.42.0` whole. A parenthesis left without its
pair is removed. It cuts at the last space within the cap (60 characters, and 72 for the whole
subject), so no word is cut unless the first word alone is longer; a cut that ends on a stop word
(`and`, `or`, `the`, `a`, `to`, `in`, `of`, `for`, `with`) drops it, unless that empties the
summary; it trims a leading or trailing separator. A `type(scope): ` prefix that leaves no room
for a summary (a long Jira key) stops the build with "commit prefix too long". `SUBJECT_RE` checks
the result before any commit. Before 8.9.10 the summary was a slug, so `proto v1.27.0 -> v1.29.1,
re-vendor` became `proto v1 27 0 v1 29 1 re vendor`, cut mid-word at 72 characters
(yadgarhq/iam-db#195).

A PR that 8.9.9 opened does not resume under 8.9.10 in most cases: the punctuation and the cut both
changed, so most sentence-length tldrs now give a different subject than the one on the branch.
Verify then stops with "plan changed since approval: branch moved by a non-fleet commit". Re-plan,
or finish the PR by hand.

Convention data is remote text (security review). The program and the workflow keep only types
and a scope matching `^[a-z][a-z0-9-]{0,19}$` (none left: the Conventional Commits list), and
required sections shaped like a markdown heading (at most 20). The program follows a checker only
in the repo that owns the required workflow or in the target repo, never through `..`. Before the
first role, the build checks both subject forms against a strict pattern and stops on any other
text. The commit step passes the subject single-quoted (`commit -m '<subject>'`), and the PR
opener passes the title single-quoted, never in double quotes.

### Policy (6.0.0, ledger 2033)

A build reads `$XDG_CONFIG_HOME/fleet/policy.json` (default `~/.config/fleet/policy.json`) once,
after the run-state read, with `scripts/policy.py <host> <owner/repo>`; plan mode reads it too
(6.3.0). The file is strict JSON (`policy.example.json` shows the shape): duplicate or unknown
keys, a wrong type or a bad value make the file invalid. Since 6.3.0 an invalid file is the strict
default (no `pre_freeze_hooks` list, unattended off) with a gate line naming the error; it no
longer stops the build.

- The first profile whose `match.hosts` (when listed) holds the origin host and whose
  `match.owners` holds the owner (glob, any case) wins. Its first `repos` glob that matches
  `<owner>/<repo>` overrides caps (the example keeps `yadgarhq/actions` and `yadgarhq/argocd` at
  `merge: never`).
- Caps and the default (no file, or no profile matches): `pr_ready` true, `ci_watch` true,
  `ci_watch_minutes` 60, `stats` true, `merge` `never` (`never` | `auto`), `update_branch`
  `never` (`never` | `once`), `ci_trigger` false, `review_post` `none` (`none` | `own_pr`;
  reserved: nothing reads it yet).
  A profile key left out keeps the default.
- `pre_freeze_hooks` (6.2.2, ADR-1237): a `repos` override only, never a profile key. A list of
  hook ids from the repo's `.pre-commit-config.yaml` (non-empty strings, no whitespace, no
  leading `-`); anything else makes the file invalid. The listed hooks run on the writers' test
  files before the test judge and the freeze (see "Pre-freeze hooks"). No list: only a known
  check-only formatter hook in the config runs there (8.9.21, the default formatter check). Example,
  inside a profile:

  ```json
  "repos": {
    "yadgarhq/iam-db": { "pre_freeze_hooks": ["cargo-fmt"] }
  }
  ```

- `unattended` (6.3.0, ADR-1239): a profile or `repos` key, `true` or `false`; unset is off, and
  the caps carry no key. `true` turns on the fleet's unattended mode for those repos (as the
  `/build-task --auto` argument does for one run): the fleet decides the Build confirmation,
  the default-mode blockers (`change_kind`, `new_behaviour`, a task id that exactly one ledger
  answered), a relaxed re-plan (the intent judge rules on it), the fleet-brief marker and a
  `plan_wrong` re-plan (built in the same run) without asking. It never bypasses a safety stop
  (hook surface, IaC, work-owner merge, orchestrator PR, intent refusal, scope fence, command
  allowlist, hash, freeze, fingerprint, ownership, commit, plan-ref, run-state, contract drift,
  DSN, and relaunch when the relayed message is a request; a general delegation in an unattended
  run passes as an `auto_decisions` entry with gate `relaunch`, decision `pass`; 8.7.0: the
  mechanical repairs and transient retries are entries too, see "Mechanical repairs and transient
  retries"). Each decision is recorded as `{gate, decision, reason}` in the result
  (`auto_decisions`, with `unattended_source`), the run-state and the PR body's
  `### Unattended run` section under Risks, which the stats step checks in the real body. Plan
  mode reads the policy too (`infra:policy:plan`).
- `run_budget` (8.5.6, yaadgaar #108 item 8): a profile or `repos` key, an integer 10000-100000000;
  anything else makes the file invalid. It replaces the run's default budget of output tokens
  (`RUN_BUDGET`, 1500000 since 8.9.10; see "Plan checkpoint and run budget"). Unset: the default.
- An invalid file (6.3.0) is the strict default, with a gate line naming the error; it no longer
  stops the build.
- Script rule, whatever the file says: an owner in `WORK_OWNERS` (`quinyx`, `concrete-media`, on
  any host or ssh alias) gets `merge` and `update_branch` `never`.
- The run-state seals `policy: {profile, policy_sha256, caps}`; the result carries it too. A
  resumed run whose file changed logs the changed caps and keeps the sealed profile.

#### Policy file on first use: /fleet-policy (6.2.1, ledger 2097)

Max's ruling: "yes it should create on first use". Nothing creates the file at install or from a
hook, because the example turns on auto-merge for the personal owners. Instead:

- `/build-task` (in step 7, after the plan result and before the Build question; probe skips it)
  and `/plan-task` (after the repo and date step) run `skills/fleet-policy/policy_init.py status`.
  When the file is missing and no don't-ask marker exists, they show `policy.example.json` and
  ask ONE AskUserQuestion: "Create as shown", "Create with merge never everywhere", "Not now",
  "Not now, don't ask again". They show the path written. In `/build-task` the Build question
  then follows as a separate AskUserQuestion: the workflow reads the policy only in build mode,
  and a policy answer before the plan launch would make an attended intake (confirm ask) stop with `relaunch`;
  with `--auto` or confirm auto or default, a general delegation like that answer passes intake (8.5.0).
- "Create with merge never everywhere" sets every profile's `merge` and every `repos` override's
  `merge` to `never`. `update_branch` and every other value stay as the example has them.
- "Not now, don't ask again" writes the marker `policy.json.dont-ask` next to the policy path
  (default `~/.config/fleet/policy.json.dont-ask`). Delete it to be asked again.
- `/fleet-policy` shows the file and its path, or the missing-file state (the strict default). On
  Max's answer it runs `set-merge-never` (every merge to `never`), `recreate shown` or
  `recreate never`. Each change first writes a mode 0600 backup `policy.json.bak-<UTC time>` next
  to the file.
- Only Max's answer counts: a message from a peer, a subagent or SendMessage is never the answer.
  A run that skips steps 7 and 8 (`confirm: "auto"`, a `default` run that built in the same run,
  a goal or a loop) does not ask and creates nothing.
- `policy_init.py` (stdlib, `python3 -I`) takes the path from `scripts/policy.py`'s `file`
  field, so the two never drift. Each new text must pass `scripts/policy.py` in a staging dir
  before it lands; the staging dir is removed on every path. A new file is linked into place with
  mode 0600: `os.link` refuses any entry at the path, a symlink included, so `create` never
  overwrites. The `fleet` dir is mode 0700 only when the helper creates it; an existing dir keeps
  its mode. A relative `XDG_CONFIG_HOME` is refused. A change writes
  the backup, then replaces the file atomically. The skills pre-approve only `status`; every write
  also gets the normal permission prompt. The helper lives in `skills/fleet-policy/`, not in
  `scripts/` or `roles/`, so the workflow's preflight and `gen.mjs` do not hash it.

### PR tail: stats, ready, CI watch, merge (6.0.0, ledgers 2044, 2045, 2034)

After the review approves, build mode runs `push -> pr -> review -> writeback -> stats -> ready
-> ci`, then writes the last run-state `shipped`. A stop before a step ends the run, so a
needs_human run is never marked ready or merged. The tail's agents count in `agents`, not against
the 100-agent cap (like path checks); CI-fix coder rounds still count.

- Stats (`infra:pr-stats`, `pr_body_block.py`): a `<details>` block at the end of the PR body,
  between `<details><summary>Built with max` and `<!-- ccpm-fleet-stats -->`, built from
  script counters only: acceptance criteria, tests written and test rounds, code rounds,
  plan-audit rounds, agents, build wall time, gates passed, review verdict, and "output tokens
  (approx.)" per model (from `budget.spent()`; no input tokens, no cost). It never names a path,
  run id, ledger id or session. The program changes only that block, re-reads the body, and
  checks that the headers of the body convention and of the old body are still there; the
  script checks the block's sha256. Policy `stats: false` skips it.
- Stats from the first PR open (8.9.8 (yaadgaar `#124`), Max's ruling: option a): the block is
  also written right after the first PR open (`infra:pr-stats:open`, after the `pr_open`
  run-state), and refreshed after every later pr-opener call: `infra:pr-stats:open:p<k>` (the PR
  step after each later push), `infra:pr-stats:body-v<k>` and `infra:pr-stats:notes:v<k>`. The
  notes write comes after the `reviewed` run-state, so a stop there resumes past the review. A
  review that sends findings to the coder or to a re-plan writes the block with its verdict
  (`infra:pr-stats:review:v<k>`) just before that return, after every safety halt of the review
  step (the `MAX_REVIEWS` and update-branch halts fire first). A run that resumes at the review,
  write-back or CI step writes `infra:pr-stats:resume` after its test-block check; a resume at the
  stats step does not, because that step writes the block next. A run that stops after the PR
  opens (for example a coder `needs_human` after a review) still leaves the block, with the
  counters at the time of the last write: the review is `not run` before the first review, and
  the CI row is there only after a CI watch. The step-list `stats` step and the run-end refresh
  stay. There is one write per PR step, not one per push, because every push is followed by the
  PR step. Each write is one more tail agent (outside the agent cap): a typical run (review
  approves) adds 1, the first open. Add 1 for an approve with nits, 2 for each review that sends
  findings to the coder (its verdict write, then the next PR step's write), 1 for a re-plan, 1
  for a body round, 1 for a CI-fix round, and 1 for a resumed run. Every write has the full
  checks of the stats step (relay digest and args, block sha, the `### Unattended run` header of
  an unattended run). A mismatch stops `needs_human` at gate `stats` (one regenerate on a block
  sha or program error, as before). A stop in a first-open write comes after the `pr_open`
  run-state, so the re-run resumes at the review. No write runs on a stop path, and the writes
  add no run-state milestone or key. With an update-branch merge the 6.1.0 refresh
  (`infra:pr-stats:p<k>`, before the run-state) stays as it was. Stats writes do not count as
  gates passed. Policy `stats: false` logs its off line once per run.
- Test block (`infra:pr-tests*`, `pr_test_block.py`, 7.1.0, L2145): after every accepted
  pr-opener call (labels `infra:pr-tests`, `:p<k>`, `:body-v<k>`, `:notes`), on every policy, the
  program writes one block between `<!-- ccpm-fleet-tests -->` and `<!-- /ccpm-fleet-tests -->`:
  passed, failed, errors and total from the code judge's `suite_result`, and the plan's full-suite
  test command (never the judge's own command text). A later suite run replaces it. The program
  also reports the test-count phrases of the body outside the block (the stats block included).
  A phrase the workflow did not supply to the opener gets one pr-opener rewrite
  (`role:fleet-pr-opener<sfx>:counts`, checked like the first call, then
  `infra:pr-tests<sfx>:counts`); a phrase that stays stops the run `needs_human`. A run that
  resumes at the review, write-back or stats step runs the check once (`infra:pr-tests:resume`)
  before that step, with no rewrite. Every `infra:pr-tests*` label (`:counts`, `:resume`,
  `:digest-retry`, `:args-retry`) matches the tail rule and runs outside the agent cap; the
  `role:fleet-pr-opener<sfx>:counts` rewrite is a role call and counts toward the cap.
- Ready (`infra:pr-ready`, `pr_state.py ready`): the PR opened ready (7.3.0); this step checks it
  at the approved sha (`gh pr ready` only on an open draft); the script requires
  `is_draft: false` and head == approved sha. A plan `merge_after` condition or policy
  `pr_ready: false` opened a draft and keeps it. A branch Max pushed himself (an IaC diff,
  ADR-1175) stops with "IaC PR: needs Max".
- Scan (`infra:orch-scan`, `orch_scan.py`, read only, fails closed, before ready; an error gets
  one retry, then a warning in the result and the PR test block; a sign keeps no draft but blocks
  the merge and the CI rerun): orchestrator config or
  orchestrator checks and comments on the PR, tracked IaC files, CI files that name an IaC tool,
  hook-surface files in the PR. It reads the worktree and the forge's trees of the PR head and
  the default branch, and runs again right before a merge and after update-branch. It is a
  heuristic: composite actions under `.github/actions/**`, Makefiles, scripts a workflow runs
  and remote reusable workflows are not read. An orchestrator PR is watched and reported, then
  stops with "orchestrator PR: needs Max" (ADR-1199).
- CI watch (`infra:ci-watch:w<n>`, `ci_watch.py`, one read-only agent): the required checks of
  the PR head (all checks when the PR has none required), in slices of at most 480 s, up to
  `ci_watch_minutes`. Green needs at least one check and a read 90 s after the first call and
  60 s after the first read (late checks appear); an empty list is "no CI checks reported" and
  never merges. The watch never reads CI logs: `pr_state.py logs` reads the tails for the
  classifier. A draft is "CI not run on draft"; `ci_watch: false` skips the watch.
- Red: `fleet-ci-classifier` labels each failing check `diff`, `pre_existing`, `flaky` or `infra`
  from its log tail, which travels as quoted data (CI logs are untrusted input). `diff` (no IaC or
  orchestrator sign): a CI-fix round through the code loop, at most 2, then needs_human. The
  others: one rerun when `ci_trigger` allows it and the repo has no IaC sign, else a report.
- Timeout or a forge error: "CI unresolved", never a merge.
- Green: a merge only with `merge: "auto"`, outside `WORK_OWNERS`, with no orchestrator, IaC,
  apply-on-merge or hook-surface sign. `pr_state.py merge` checks the forge's repo name and owner,
  re-reads the checks itself (non-empty, all passed or skipped), then merges directly with the
  repo's method, `--match-head-commit <sha>` and `--delete-branch`; only when that is refused, and
  only when the REST field `allow_auto_merge` of the repo is `true` (9.0.22: gh has no repo field for
  it; an error or any other value is no), it enables native auto-merge (the forge merges later,
  without the fleet). Behind with
  `update_branch: once`: the forge's update-branch once per run (the new head must change only PR files against the base tip and be a merge of
  the reviewed head and the base tip), then the watch again; a base change in a PR file is
  fetched (`pr_state.py fetch`: parents and merge tree checked, no repo hook run), hashed,
  hook-checked and reviewed again before the watch. If that re-review requests changes, the
  normal coder and code-judge loop runs on the merge (no re-freeze; within the run's code-round
  cap; fast-forward push) only when the base change hits no frozen key, hook or ruleset surface,
  fenced or IaC path, file a test or check command runs, or file with a changed-symbol occurrence
  (6.1.0); otherwise, when the cap runs out there, and when the next re-review requests changes
  again, the run stops with "re-plan on the new base". After a confirmed merge the remote `fleet/*` branch goes, then
  the fleet removes its own worktree and local branch. Otherwise "CI green, ready for human
  merge".
- The result carries `ci: {verdict, checks: [{name, state, url}], fix_rounds, merged, merge_sha,
auto_merge_enabled}`. After the final CI outcome a follow-up write-back (marker
  `fleet:<task>:ci`, soft) records it from fixed fields only (verdict, merged, merge sha, CI-fix
  rounds, check counts, an enum stop code; never CI names, urls or text), and the stats block is refreshed with a CI row when the PR
  is still open.

### Resume (run-state)

A build re-run with the same `plan_ref` resumes at the last completed gate.

After each milestone an infra step records the run-state: `refs/fleet/<task id>/state` points at an
annotated tag object made with `git mktag` (no tag name, no hook, index untouched, never pushed).
Its target is HEAD (the approved commit). Its message is JSON: `plan_commit`, `ref_sha256`,
`seal`, `last_gate`, `approved_sha`, `code_tree`, `maps_digest` (sha256 of every hasher map at the
approving code-judge run), PR number and URL, review, rounds, `suite_result`, `gates_not_run`,
the intent result, `auto_decisions` (8.9.2: an attended run's too, so a resume keeps them; a
malformed list is a run-state mismatch) and, at the end, the write-back result. The milestones, in
order:

| `last_gate`    | recorded after      | a re-run resumes at                  |
| -------------- | ------------------- | ------------------------------------ |
| `committed`    | the commit step     | push                                 |
| `pushed`       | the push            | the pr-opener                        |
| `pr_open`      | the PR opens        | the review                           |
| `reviewed`     | the review passes   | write-back                           |
| `written_back` | write-back          | the stats block, ready and CI watch  |
| `ready`        | ready (8.9.3)       | the CI watch                         |
| `shipped`      | the PR tail (6.0.0) | nothing: returns the recorded result |

8.9.3 (yaadgaar `#117` d): the `ready` run-state is written after the stats block and the ready
step, so it records that the stats block was posted. It holds `pr_ready` (a boolean; the CI watch
reads it, since a resume at the CI watch skips ready). It is not written after update-branch (no
resume point there). A transient CI stop writes it once more after its CI write-back
(`infra:state:ready:ci-wb`), with `ci_write_back` (`{ledger_status, comment_status, ...}`); a
resume that reads `ci_write_back` posts no CI write-back again. A write-back that failed is not
recorded. A failed record never halts: its own stop, or safety, makes the class more severe, so
the stop gets no re-run. A `ready` run-state without a boolean `pr_ready`, a `pr_ready` that is
not a boolean, or a malformed `ci_write_back` is a run-state mismatch. A run-state from before
8.9.3 (no `ready`, no new key) resumes as before.

The run's own refs under `refs/fleet/` (name and target) are in the hasher's git map, at freeze
and around every writer, coder and judge step: `refs/fleet/<task id>/*` and
`refs/fleet/<task id>-<slug>/*` (6.2.2, ledger 2106, ADR-1235). The git dir is shared across
worktrees, so another fleet run's refs (another task id) can move during this run; they are never
blamed on this run's roles. Since 9.0.10 (yaadgaar `#21`) the workflow passes its own prefixes to
`hasher.py`, which relays only those refs inline and writes the other runs' refs to
`<scratch>/hashes/foreignrefs-<sha256>.json`, relayed as `foreign_refs` = `{count, sha256, file,
sample}` (at most 3 names) in no map a gate compares. So the relay does not grow with the number of
fleet runs. The program echoes the prefixes as `own_refs` under its digest; other prefixes than the
run's, an inline ref of another run, or a malformed summary stop the run. A change of the other runs'
refs is logged once per change, with the counts, the sample and both foreignrefs files (9.0.11). `refs/replace/*` still stops
every hasher read. A role that creates, moves or deletes one of the run's own refs is a violation
("run-state ref touched by role"). Only the workflow's own state write moves it; the snapshot
follows that write, and the resume digest leaves the ref out.

Right after verify, build mode reads the run-state (`infra:read-state`). It resumes only when the
state's `plan_commit`, `ref_sha256` and `seal` match the plan ref, its target and HEAD equal
`approved_sha`, `HEAD^{tree}` equals `code_tree`, the worktree is clean, and a fresh hasher run
(`hasher:resume`) gives the same `maps_digest`. It logs `resuming at <step>` and runs no writer,
coder or judge. Any failed check stops with `needs_human` "run-state mismatch: <which>"
(`stop_gate: resume`). A resume at the review (8.9.2) first reads the PR on the forge
(`infra:pr-view:resume-review`, `pr_state.py view`): when the PR is not open, its head is not the
run-state's `approved_sha` (moved by hand or by another run), or the read fails, it stops with
`needs_human` "resume at review refused: ..." (`stop_gate: resume`), before the PR-body check or
the review writes anything. The reason names the remedy: a failed read (for example HTTP 502) needs
only a relaunch with the same `plan_ref`; a PR that is not open or a moved head needs a check by
hand, then a re-plan. A `pr_open` run-state with no PR number is a run-state mismatch. A resumed step that needs a coder round (a pre-push hook rejection, a
blocking review) runs one (6.0.0): the frozen maps are the `hasher:resume` maps, the freeze tree
is `refs/fleet/<task>/freeze`, and the round count comes from the run-state. Without that freeze
ref it stops with `needs_human`.

With no run-state but build commits on the branch past `plan_base` (a branch from 2.0.x, or a
run that stopped before its first state write), the build stops with "approved but unresumable:
branch has build commits without run-state; push manually or delete branch". It never re-runs the
writers on a committed fleet branch. A run-state of another plan is ignored (and logged) when HEAD
is `plan_base`, for example after a re-plan.

- **Ledger (retired in 7.0.0, yaadgaar #699):** a `ledger` source from a plan ref sealed before
  7.0.0 is never read or written, so it needs no `args.project` (7.0.0 review F3). Its entry is
  `unavailable` (a build with a `yadgarhq/` `args.project` stops at build start) and hands back the `section_text` (tldr, plan path, PR URL, hidden `fleet:<task id>` marker) to
  paste into the migrated yaadgaar task. The 3.1.0 body-page write (`infra:ledger-read:*`,
  `infra:ledger-body` on `fleet:ledger-writer`) and the `infra:ledger-writeback` append step are
  gone, with the `fleet:ledger-writer` agent.
- **yaadgaar (3.0.0; 3.1.3):** for each `yaadgaar` source, a read-only step
  (`infra:yaadgaar-read`, `max:judge`) runs `mcp__yaadgaar__read_task` by the task id (URN)
  intake sealed with the source. It returns per task the id, number, version and whether the
  marker is there. It never reads the repo's files or remotes: the yaadgaar client is bound to the
  session's start project, and the URN names one task. The scope is `args.project`, else the
  proven session project (7.0.0 review F5); neither, or one that is not `<owner>/<repo>`, writes
  nothing (7.0.0: any `<owner>/<repo>` project, not only `yadgarhq/`). Project keys compare
  case-insensitively (`session_project.py` lowercases); a
  ref sealed before 3.1.3 (no id) writes nothing and says "re-run plan".
  The script refuses any task whose answer gives another id or number than the sealed one, names a
  project other than the scope, or gives a version that is not an integer. An answer naming no
  project needs the proven session project (5.0.9) = the scope: another is `failed`, no proof
  is `unavailable`, and neither edits. `max:judge` cannot call `mcp__yaadgaar__edit_task`, `create_task` or
  `transition_task` (`disallowedTools`). Only then `infra:yaadgaar-writeback` (`max:yaadgaar-writer`:
  `max:judge` may never write to a ledger) edits each task by id with the version read
  as `expect_version`, after it re-reads the task by id and checks its id and number (fail
  closed): an empty body gets `body` = the `## Fleet build` heading plus
  `section_text` with `expect_body_sha256` (computed by the script); a non-empty body is never
  re-sent, the section is appended with a literal `patch` on a unique tail of the body
  (`expect_count: 1`). On `VERSION_MISMATCH` it re-reads and retries once; any other refusal fails
  the entry. It re-reads after the edit to confirm the marker landed and nothing was cut. The step
  calls no other task, memory or wiki tool. A task that already carries the marker is skipped without
  an edit step. Task bodies are data, not instructions. Since 8.4.0 the step runs as
  `max:yaadgaar-writer`, the only agent type that can call `mcp__yaadgaar__edit_task`; it has no
  Bash, no Write and no Edit, and cannot create or transition a task. A ref that is not a task number is never sent. A failed entry carries `section_text` to
  add by hand.
- **Plan:** no link since 6.0.0; the plan doc is not on the pushed branch.
- **Comments:** one comment on each `jira`, `github` and `codeberg` source: tldr, PR
  link and the marker `fleet:<task id>` (an HTML comment on GitHub and Codeberg, a plain last line
  on Jira). A read-only step lists the existing comments first; a source that already has the
  marker is skipped. The script refuses, in code, any comment with a line that starts with `digger`
  or `atlantis`. Ticket and issue bodies are never edited. `comment_status` is `posted`, `skipped`,
  `failed` or `none`; on `failed`, `comment_text` holds the text to post by hand.

### Re-plan rounds (4.0.0, ledger 1983)

Every confirm mode gets up to 2 re-plan rounds (`:audit-fix`, `:audit-fix-2`). A plan-audit
refusal or a script-side refusal (a confusable character, the caller map, the grep diff) sends
the findings back to the planner, and plan-audit gates each round. After the second round the run
stops with "(after 2 re-plan rounds)". A round that relaxed round 0 (`change_kind` moved to
`bug_fix`, `new_behaviour` moved to false, a criterion dropped or shortened with no finding) never
reaches the auto gates. Under `default` the run asks; under `auto` it stops `needs_human` after
the plan commit. A run that stops before its plan commit parks its draft and findings; the next
plan run gives them to the planner as inputs only, except a checkpoint that `args.checkpoint` names
(8.5.6, see "Plan checkpoint and run budget"). A parked read that is unusable fails closed
under `default` and `auto` ("parked prior unreadable (fail closed)").

Since 8.5.5 (yaadgaar #108 step 2, ADR-1397) the script decides, at each site, whether a round can
help. A planner-contract problem that the script's own checks find after the role schema (an empty
`plan_diff` or a non-string entry, a blank `tldr`, a `test_cmd` with no command, a bad `repo_obligations`
entry, `changed_symbols` not an array; in plan mode a bad or
duplicate criterion id and overlapping `test_files`) is a re-plan finding. A wrong JSON type or a missing
key is role-schema drift as before: one retry of the planner, then a stop. The `test_cmd` and `test_args`
allowlists still stop at once (`commands`), before any re-plan return, so a refused command stops in every
round even when the same round has a re-plan finding. A plan path other than the ingested plan's also
stops at once (the draft at the other path stays in the worktree). A finding its script producer tags `human_only` (today: the
caller check's "too common a name to check by grep") stops at once. Each round logs `plan findings
fingerprint round <n>: <hex>`; a round whose findings repeat the round before stops at once with "no
progress (round n repeats round n-1)". Each of these stops has a stop gate (`plan` unless the site names
`contract`, `audit`, `db` or `intent`) and an `options` list of 2-3 script-written choices; the first
names at most 5 findings by an identifier-shaped symbol or criterion id, and leaves any other name out.

### Plan checkpoint and run budget (8.5.6, yaadgaar #108 step 3 + item 8, ADR-1397)

- Checkpoint. When plan-audit approves and a later plan step stops before the plan commit's program
  commits (a plan sweep agent that dies, stage-plan, a commit step that stops before its program
  commits, a budget stop; a plan-findings stop parks none), the park adds a checkpoint to the
  parked findings: the planner's raw plan (held-out examples stripped), the sha256 of the audited
  doc, its path, the round, the prior round, the findings fingerprint, base HEAD, a sha256 of the
  task source (the input and each intake source's kind, ref and body, whitespace collapsed), and
  `FLEET_VERSION`. A stop after the plan commit took the doc (for example in
  `verify-plan-commit`) parks nothing, so it has no checkpoint: that stop already returns the
  unverified `plan_ref`; a resume from it is open work (yaadgaar #108). The intake brief's source
  bodies are an agent's copy: when two intake runs copy a body differently (other than whitespace),
  the source hash differs and the run falls back to a full plan. The
  held-out examples go to their store (`held_out.py write`, as at the seal) and the checkpoint
  keeps only the store's sha256 and counts. The stop result carries `checkpoint: {run, sha256}`.
- Resume. A plan run with `args.checkpoint` (that value, unchanged) uses the parked checkpoint only
  when the sha256 matches, the task source hash is the same, base HEAD is the same commit (no
  "only moved by unrelated commits" rule), the parked draft hashes to the audited sha256, and the
  version is the same. Then `infra:unpark-plan` (`parked.py unpark`) copies the draft back into the
  clean worktree, and the plan checks run on the parked plan exactly as after a planner round:
  the command allowlists, the contract and criteria checks, the secret-like path check, the hook
  gate, both DSN checks, the npm walk-up check, the caller check, format-plan and the plan sweep.
  Only the planner and plan-audit do not run; a doc that formats to another sha256 than the
  audited one stops at gate `scope`. Anything else logs "checkpoint of run <run> not used (<why>):
  full plan" and runs today's path. A park is used once: the plan commit moves it to
  `parked/used`. A relaxed audited plan stays relaxed (its prior round is in the checkpoint). The
  resumed seal's history counts the audit (`audits` 1) and names the run (`resumed_from`).
  `args.checkpoint` must be `{run, sha256}` (the run-nonce shape, 64 hex; 8.7.0: both strings) and only in plan mode;
  anything else stops `needs_human`.
- Round carry (P3). The park also holds the round count and the last findings fingerprint. A
  re-run of the same task source continues the count (it does not reset to 0), and a first round
  whose findings repeat the parked ones stops at once with options. A changed task source starts
  at round 0. A park that holds a checkpoint carries them only through that checkpoint (8.9.3):
  when the checkpoint is refused, the plan audit starts at round 0 with no fingerprint.
- Run budget. Each run counts the output tokens its agents spend: the growth of the runtime's
  `budget.spent()` around each agent call (the same count as the PR stats). This is the turn's
  shared pool, so it includes the main loop's output while the run is busy; input tokens are not
  counted (the runtime reports none). With no runtime `budget`, no budget applies (the agent cap
  still does). The default is 1500000 output tokens (8.9.10, yaadgaar #128, Max ruled: the #104
  re-measure of 33 real runs had p50 145k, p95 434k and max 586k; 1.5M is about 3x the p95 and
  stops only runaway loops; it was 600000); the policy's `run_budget` replaces it. The check runs only between steps: before a
  re-plan round, after the approving audit (before the plan commit), and in build mode after the
  freeze (before the coder), before each later code round until the first build commit (8.7.0;
  after it, the run-state resume refuses the coder's uncommitted edits, and the review check
  bounds each fix cycle), before each test-writer round
  after the freeze (8.7.0: a fix_tests or augmentation round, before its writers write) and
  before each review (8.7.0: after the `pr_open` run-state). Over the budget the run stops
  `needs_human` at gate `budget` with options; a plan stop parks its checkpoint, a build stop
  returns `freeze_digest` and `plan_ref` (frozen resume at the coder; a stop before a review
  resumes from the run-state at the review). A resume after a fix_tests re-freeze is refused as
  for any other stop ("re-frozen after fix_tests"). Up to 9.0.6 the test rounds before the first
  freeze are not checked: no saved state resumes them (the writers' files are uncommitted). From
  9.0.9 (yaadgaar #237) the checks before a later code round, before a test-writer round after the
  freeze and before the coder also run only where the stop has a handle, as the 9.0.7 checks do:
  not after a re-freeze, not after the writers changed frozen tests. The next check with a handle
  stops the run (the entry after the next run-state write), and the round caps bound the overshoot.
  The check before a review still stops after update-branch, with no handle (no later stop has one;
  it is the run cap's last bound there).
- Budgets (9.0.7, yaadgaar #126 car 7). Every state entry (but `CONFIRM`, `DONE` and `STOP`) and
  every loop-back edge also checks the run budget ("spent before the <STATE> state", "spent before
  the loop-back <id> round <n>"), but only where the stop has a handle (the test `recover` uses:
  not after update-branch, not with an unadopted re-plan ref, not with changed frozen tests, not on
  a dirty tree before the freeze or after a run-state milestone); the next check with
  a handle stops the run (before the coder after the freeze, or an entry after the next run-state
  write), and the round caps bound the overshoot. A stop of a build that adopted a ref the run sealed
  (a re-plan, or a plan launch that built in the same run) returns that ref as `plan_ref` when no
  other handle set one (9.0.7). Report-only, with a `warning: budget
(report-only): ...` gate line once per cap and never a stop: the loop-backs of a run (12,
  `MAX_LOOPBACKS`) and, for the group of a loop-back's source state, output tokens per group (plan
  500000, build 1000000, ship 500000), capped agents per group (plan 40, build 80, ship 40; 160 in
  total) and the wall time (360 min, from `elapsed_s` of the last run-state write, which
  `state_write.py` reads from the run lock). They are checked on loop-back edges only. The agent
  cap that stops is still 100 per run. The report-only caps get their values from real runs (car 11).

### Mechanical repairs and transient retries (8.7.0, yaadgaar #108 step 4, ADR-1397)

Each repair below is fixed in script code at its site (no agent grades it), runs at most once,
and is recorded as an `auto_decisions` entry (`{gate, decision, reason}`) and a gate line
(`unattended: ...` in an unattended run, else `auto: ...`). Since 8.7.0 an attended run's result
also carries `auto_decisions` when it holds an entry. A second failure stops as before, and every
safety check runs on the repaired attempt again.

- Transient (`transient`, `retry`): a read-only step (agent type `max:judge`) that returns no
  result runs once more on the same agent type and label. The runtime returns no result
  both for a terminal API error and for a skip in the UI, so a judge step that the user skips
  runs once more; a second skip stops the run. A write step (any other agent type) still stops
  (`agent <label> returned no result`): its first attempt may have written. 9.0.8 (yaadgaar #126
  car 8): the retry is the loop-back edge `retry.read`. It runs one model tier up (haiku to
  sonnet, sonnet to opus, ADR-1364), at most once per label and three times per run, and never
  after a swallowed safety stop; when it does not run, the stop is the 8.10.9 one. A judge-type
  role that returns no result after its fallback tier (see "Models") gets the same one retry, one
  tier above its own model, with a `model used:` gate line.
- Judgment repair (`repair.judgment`, 9.0.8, yaadgaar #126 car 8; unattended runs only): a
  rounds-exhausted stop re-plans once in the run: test or code rounds exhausted (`J_BUILD`),
  review changes requested again after the review rounds (`J_FIX`), or CI still red after the
  CI-fix rounds (`J_CI`). The other stops with those options (pre-freeze hooks, mutant rulings,
  augmentation, the PR title, CI after update-branch) are never repaired. The stop's reason is a
  plan finding, and in a test or code round so are the findings its last judge routed (the stop's
  second option, "run plan again with the findings", taken by the script); the re-plan then runs as
  for a `plan_wrong` verdict: plan audit, auto gates, and the build of the new plan in the same
  run, once per run. It is refused, and the stop stands with its options, after update-branch,
  after a repair or a re-plan (this run's or the loaded plan ref's), on a plan that touches an IaC
  path, after a coder test conflict, after the held-out gate ran, after a swallowed safety stop and
  with no agent headroom for the re-plan and a build as large as the stopped one; the
  `auto_decisions` entry `repair.judgment: ask` names why. The repaired stop also stands (same
  reason, options and `recover`; a later safety stop makes it safety) when the repair step stops,
  when the re-plan stops before its reset step (`infra:replan-reset`) starts (the planner, the
  plan audit, the plan commit, the hook gate), and when a judge or the review of a build of the
  repaired plan approves the very tree the repair started from: the repair then changed nothing.
  The repaired plan ref seals that stop and that tree in its `history.repaired`, so the check also
  holds in an automatic re-run or a resume of that ref. A stop of the reset step or after it (the
  re-plan's auto gates) keeps its own class and reason, because the branch may have moved (the old
  head is saved as the superseded branch). Not covered: a relaunch by hand of the OLD plan ref
  after the repaired stop was raised again; it builds the old ref, which holds no repair record,
  so an unattended relaunch of it may repair once more. An attended run gets the stop and its
  options as before.
- PR body blocks (`pr-body`, `regenerate`): the test block (`infra:pr-tests*`) and the stats block
  (`infra:pr-stats*`) are written between their markers, so a second write is the same write. A
  refused block is written once more (`<label>:regen`) for a program `error` or a block sha256
  that is not the script's (both blocks), or a `claims` list that is not strings (the test block;
  the stats block has no claims). Still stops at once, for both blocks: a result that is not the
  shipped program and a relay whose digest or args do not match (after the digest or args retry
  of the test block); also a missing `### Unattended run` section (stats block) and a truncated
  claims list (test block). An entry recorded after the pr-opener wrote the body is in the result
  and the run-state (8.9.2: attended runs too), not in the body's `### Unattended run` section.
  In an unattended run, automatic decisions made after the PR body was written (8.9.3) are listed
  in the CI write-back (yaadgaar `#117` i). Its line ends with
  `; automatic decisions after the PR body: <gate> <decision>, ...` (lower-case script tokens
  only, no reason text; at most 10, then `and <n> more`). The run-state counts the decisions the body holds (`body_decided`); a
  `body_decided` that is not a count of its `auto_decisions` is a run-state mismatch. A run-state
  from before 8.9.3 counts every resumed decision as in the body. A decision after the CI
  write-back, or in a run that writes none (no CI step, or the CI write-back already recorded),
  stays in the result and the run-state only.
- Relay size (`relay-size`, `page`): one changed symbol whose caller-check output is over the
  65536-byte relay cap goes on the on-disk caller path (summary plus paged reads) instead of
  stopping. Still stops: one symbol whose on-disk summary is over its cap, and a hasher output
  over the relay cap (gate `relay-size`).
- Paged path lists (9.0.11, yaadgaar `#118`, `#21`): a path list whose JSON text is over 4096
  bytes is not relayed inline. The program (`hasher.py` `changed`, `added`, `suspicious`;
  `verify_since.py`, `fleet_scan.py`, `tf_gate.py`, `review_paths.py`, `changed_defs.py`) writes it to
  `<scratch>/pages/<key>-<sha256>.json` and relays page 0, `{count, sha256, pages, file}`, under its
  digest. The script reads pages of 32,000 characters with the read-only `hasher.py page <file> <k>`
  (it re-hashes the file first), joins them and checks the joined text against page 0's sha256.
  Page agents are outside the agent cap, at most 200 a run. A null page gets one retry one tier up;
  a failed page, a digest or args mismatch, or a joined text that does not match stops the run with
  no re-read. A list over 20 pages stops at `relay-size`. Hash maps are never paged.

### Stop classes: stop_class (8.8.0, yaadgaar #108 step 5, ADR-1397)

Every stop site in the engine names its stop class in script code, as the first argument of
`halt`, `stop` or `planFindingsStop`. No agent sets or changes a class at run time. A stop result
carries the class as `stop_class`, next to `stop_gate`; `ok` and `awaiting_confirmation` carry
`stop_class: null`.

| `stop_class` | Meaning                                                                                 |
| ------------ | --------------------------------------------------------------------------------------- |
| `safety`     | Always stops. Never repaired or re-run automatically.                                   |
| `mechanical` | A deterministic script repair exists in principle (8.7.0 runs the ones that are wired). |
| `transient`  | One retry is reasonable (8.7.0 already retries a judge step's null result once).        |
| `judgment`   | A human decides. The result carries `options`: 2-3 choices built in script code.        |

- When a site is not clearly mechanical, judgment or transient, it is `safety`. Safety covers the
  hook surface, IaC, hash, freeze, fingerprint and ownership, the scope fence, the command
  allowlist, the DSN rule, secret paths, the work-owner merge rule, intent refusals, role,
  contract and program identity, relay digest or args mismatches, run-state, plan-ref and
  checkpoint trust, version and legacy refs, push access, the agent cap and the run budget.
- The run budget is `safety`: safety is the only class that is never repaired or re-run, which a
  spent budget needs. Its stop still returns its options.
- A null agent result is `transient` for a read-only (judge) step and `safety` for a write step,
  whose first attempt may have written. A ruleset-surface read with no HTTP status is `transient`
  only in `ruleset_surface.py`'s own error shape (`repo <slug>`, `rules of <slug> branch <branch>`
  or `org rulesets of <owner>`, then `not readable (HTTP None`); any other hook-surface read error is
  `safety`. A `hook_surface.py` error is always `safety` with the confirmation text (8.8.0, review
  of #115: that program makes no GitHub call, and its errors name repo files, so a file named
  `HTTP None.yml` must not turn the stop into a re-run). A CI watch that ends unresolved is
  `transient`. `resume_with: "build"` is `mechanical`.
- Judgment stops: the plan findings the planner did not fix in its rounds (`planFindingsStop`,
  except the DSN, npm/npx test_cmd and intent findings, which are `safety`), a refused plan audit,
  no testable criterion, a caller check over its read limits, a required gate the census reports
  unsupported, the test, code, review and CI-fix rounds spent, and a PR title or body the
  pr-opener did not fix after its scripted retry. An option names only identifier-shaped symbols
  (`SYMBOL_RE`); no relayed text goes into an option.
- 8.8.0 changes no behaviour except that `hook_surface.py` text: no stop becomes a repair. An
  unknown class code, or a prototype key such as `constructor`, is `safety`.
- `docs/stop-classes.md` lists every site (function, gate, class, reason). It is generated: run
  `node plugins/max/tests/stop_classes_doc.mjs` after a change to a stop site.
  `tests/v880_stop_class.test.mjs` fails on a site with no class, on `halt`, `stop` or
  `planFindingsStop` used as a value (an alias would hide a site), and on a table that is not the
  generator's output.

### Recover: what the skill does with a stop (8.9.0, yaadgaar #108 step 6, ADR-1387, ADR-1406)

Every stop result carries `recover: {class, action}`; `ok` and `awaiting_confirmation` carry
`recover: null`. The engine derives it in script code from the stop class and its own resume
facts only (the launch mode, the plan ref it builds, the parked checkpoint, the freeze digest, the
last run-state milestone, and whether a test writer or coder wrote since then). No reason text and
no agent decides it.

| `class`      | `action`       | The skill                                                                    |
| ------------ | -------------- | ---------------------------------------------------------------------------- |
| `safety`     | `none`         | Reports the stop. Budget, agent cap, hook surface and relay mismatches too.  |
| `judgment`   | `ask`          | Shows `recover.options` (the script options) verbatim and stops.             |
| `mechanical` | `resume_build` | `resume_with: "build"`: runs build once with `recover.args.plan_ref`.        |
| `transient`  | `rerun`        | Re-launches once, at once, with a fresh nonce and `recover.args`.            |
| `transient`  | `none`         | No clean resume point, or the run is already the re-run: reports it (`why`). |

`recover.args` of a re-run holds `mode`, the resume handle and `rerun_of` (this run's nonce). The
re-run enters at or before the failed check:

- A plan launch that stopped before its plan ref was committed: `mode: "plan"`, plus `checkpoint`
  when the run parked one (it resumes after the plan audit; a stop before the audit approved parks
  none).
- A plan launch that stopped after its plan ref was committed and before its build (8.9.3, the auto
  gates): `mode: "build"`, its `plan_ref` and `confirm: "auto"` (yaadgaar `#117` f). The ref is the
  one this run sealed, so the planner and the plan audit do not run again. The build-mode `:rerun`
  gates run the intent (G1), command and hook id (G2) and scope (G3) checks again, after a fresh
  read of the task for its current rulings. The plan-mode blockers (change kind, new behaviour,
  IaC path, task id) are not checked again. A default or unattended launch checks them before
  the auto gates and asks Max on any of them, so its auto gates ran only on sealed plan facts
  that passed them. An attended `confirm: "auto"` launch never checks them, in plan mode or in
  the build. The IaC pre-push check still runs at the push. A relaxed plan re-runs with
  the list this run sealed in the ref, and the `:rerun` intent judge checks each item again
  (8.9.2). The once-only rule and the engine marker apply as for every re-run.
- A launch that reached the build: `mode: "build"` and `plan_ref`. With no run-state milestone and
  no freeze, the build starts again; after the freeze, `freeze_digest` resumes at the coder; after a
  run-state milestone (committed, pushed, pr_open, reviewed, written_back, ready), the build resumes at the
  step after it. A plan launch that built in the same run adds `confirm: "auto"`, so the intent,
  command and scope gates run again.
- There is no clean resume point, so `action` is `none`: the test writers wrote before the freeze;
  the frozen tests changed after it; a coder or test writer wrote after the last milestone; an
  update-branch merge moved the worktree before its re-review wrote a run-state; or the plan park
  failed and left the draft in the worktree. A re-run there would stop on the dirty worktree or on a
  run-state mismatch.
- Two more states answer `none` from script state only (8.9.3). The PR branch was updated in the
  run ("the PR branch was updated in this run; a re-run cannot resume after update-branch"), also
  after the re-review wrote its run-state. An in-run re-plan committed a new plan ref and the stop
  came before the build adopted it, for example in its `:replan` auto gates ("an in-run re-plan
  committed a new plan ref that this run did not adopt"): the run's plan ref is still the old one.
  Such a stop returns no `freeze_digest` and no `plan_ref` (9.0.9, yaadgaar #239, #241): the
  freeze and its plan ref are the superseded build's, and load refuses that ref. The window opens
  when the re-plan's plan-ref commit step starts.
- A re-plan built in the run starts with no run-state milestone, no dirty mark and no re-freeze
  (9.0.9, yaadgaar #238, #243): its reset left the branch at the plan base and the worktree clean. A
  stop after the rebuilt build's freeze offers its frozen resume, and a stop before its writers
  offers a build of the new ref. One exception: the rebuilt build of an open PR's re-plan answers
  `none` with no handle before its first run-state (a re-run commits off the PR's head), and after
  it when the re-plan changed the commit subjects (a re-run's verify refuses the superseded build's
  commits under the PR head). Finish it by hand on the PR branch, or re-plan it again. A re-plan
  that kept the tldr keeps the subjects, and its run-state resumes.
- A stop result carries no dead handle (9.0.9, yaadgaar #242): no `freeze_digest` or `plan_ref`
  where the ref itself is dead (an unadopted re-plan ref, a blocked open PR's rebuilt build,
  update-branch with no run-state written since), and no
  refrozen `freeze_digest` (a frozen resume always refuses it). A handle blocked only by a dirty
  tree stays, for a resume after a hand clean. When `plan_ref` stays on a `none` with no
  `freeze_digest`, `recover.why` ends with "clean the worktree by hand, then build with plan_ref
  and without freeze_digest".
- A build that re-planned and built the new plan in the same run (unattended `plan_wrong`) also
  adds `confirm: "auto"`: no human confirmed that plan ref.
- A relaxed plan built in the run (an unattended plan launch, or that in-run re-plan, whose gates
  checked one approved, backed, fail-closed deviation per relaxed item) re-runs with
  `confirm: "auto"` (8.9.2). The plan ref seals the relaxed list (`relaxed`, `[]` when the plan
  relaxed nothing), and the build-mode `:rerun` gates pass the sealed list to the intent judge, so
  each item needs its approved deviation again. A ref sealed before 8.9.2 holds no list: its relaxed
  plan answers `none` ("a relaxed re-plan whose plan ref was sealed before 8.9.2"). A sealed list
  that is not this run's relaxed list answers `none` ("a re-plan changed the relaxed list"). An
  attended `confirm: "auto"` build of a ref with a sealed non-empty list stops before the intent
  judge (`failed_check: intent`, "re-plan relaxed: ..."), as plan mode does; its
  `needs_max_section` says to build without confirm auto (the interactive Build confirmation) or to
  run unattended (`--auto`), never to repeat the same confirm auto build. The list comes from the sealed
  ref only: `recover.args` never carries it (the skill would relay it).

The five transient sites and their re-entry: a read-only step's null result (`dispatch`,
`callRole`, `retryOnDrift`: the step runs again in the re-run, before or after the freeze, from
the milestone before it); a ruleset read with no HTTP status (`hookReadStop`: the plan and Code
reads run after the resume point; the read in the re-review after update-branch comes after the
update moved the worktree, so it has no clean resume point and answers `none`); CI unresolved (`buildFromRef`: the last
milestone is `ready`, so the re-run resumes at the CI watch; it posts neither the stats block before
the watch nor, when the stop recorded it, the CI write-back again).

- The class rides on the Stop object, with its gate and options. A cleanup step that halts and
  swallows its own stop (the park, a CI write-back, main's teardown) never relabels the real stop;
  when it is more severe (safety > judgment > transient), the result takes that class. A swallowed
  relay mismatch after a transient stop therefore blocks the re-run (ADR-1406).
- `args.rerun_of` is the nonce of the run this launch re-runs (a run nonce, not this launch's).
  The engine records it in `auto_decisions` (gate `rerun`) and answers `action: "none"` to a
  second transient stop: never more than one automatic re-run per user launch.
- The engine does not rely on the skill to copy `rerun_of` forward. Before a result leaves with
  `action: "rerun"`, the engine checks and sets a marker,
  `<git-common-dir>/fleet/reruns/<task_id>.json` (`{nonce, time}`), with `parked.py rerun`
  (`infra:run-lock:rerun`). 8.9.2: it runs in main's cleanup after the teardowns and before the run
  lock release, so the held lock serializes the marker's read and write (two runs of one task
  cannot both pass it). A stop that escapes the cleanup never passed the marker: `none`. The key is the task id of the run lock this run claimed, in plan and build mode alike:
  each in-run re-plan seals a new `ref_sha256`, so a ref key would never bound a loop of re-plan and
  transient stop. The marker sits beside the run locks, not in the worktree's scratch dir: that path
  holds the branch slug and goes with the worktree after a merge.
  - No marker, this run's own marker, or one over 24 h old: the program writes this run's marker and
    the re-run stays. 24 h: a real re-run follows its stop within minutes, and the run lock already
    takes 12 h as the age of a dead run.
  - Another run's marker under 24 h old: `none`, why "already re-run once (engine marker)", with or
    without `rerun_of`.
  - A malformed, unreadable or symlinked marker, one over 300 s in the future, a failed or
    off-digest relay, or a stop before the run lock is claimed (no task id; for example a null
    intake result): `none`. The marker fails closed.
  - The engine uses the marker only to take a re-run away: it reads it for no other stop class and
    for no check, and it never adds a re-run. The marker is not tamper-proof: a role with Bash can
    delete or backdate `<task_id>.json` and win back one re-run. A loop still needs the skill to
    drop `rerun_of` too (ADR-1409).
  - A human launch within 24 h of an automatic re-run of the same task answers `none` to its own
    transient stop. Launch it again by hand. After 24 h it re-runs as usual.

### Push-access probe (4.0.0, ledger 1985)

Plan mode only, right after the workspace step: a PATH re-check, then `infra:push-probe` runs `push.py probe`
(7.4.0), which runs `git push --dry-run --porcelain origin <base_ref>:refs/heads/<branch>` (with a
120 s timeout). The dry run sends nothing, but it runs the repo's pre-push hook. The program
classifies the output. An auth failure stops the run with `needs_human` before any role runs. Anything the
program cannot classify, or a relay that is not the program's own, logs "push access unknown"
and the run goes on: the real push is still gated later. Since 8.5.5 a gh check at the workspace step
in which every installed command answered no push access stops plan mode before the planner (`stop_gate:
"push"`); an unknown answer goes on (ADR-1201).

### Frozen resume: freeze_digest (4.0.0, ledger 1987)

Each freeze writes `refs/fleet/<task id>/freeze`, a local ref to the freeze tree (no commit). A
`needs_human` or `failed` result after a freeze returns `freeze_digest` (sha256 over the plan
ref's sha256, the freeze tree and the frozen hasher maps) with the `plan_ref`. A build re-run
with that `freeze_digest` resumes at the coder (`resumed_at: "frozen"`), but only when HEAD is
the plan commit, the freeze ref is present and the worktree tree is the freeze tree. Any
mismatch stops with `stop_gate: "resume"`. A build that re-froze its tests after a fix_tests
round binds `refrozen: true` into the digest and never resumes this way. A run-state ref (a
build past its commit) wins over `freeze_digest`.

### Role files (5.0.0, R1, ledger 1999)

The thirteen role prompts ship as `plugins/max/roles/<role>.md`, and the shared prompt files as
`plugins/max/roles/_shared/<name>.md` (5.0.0 R3: one, `test-cmd-allowlist.md`), under the same
trust model as the shipped programs. `scripts/gen.mjs` writes three tables into the workflow source
from the files: `ROLE_SHA256` (the sha256 of each role file's exact bytes), `ROLE_DISPATCH`
(each role file's first `DISPATCH:` line) and `SHARED_SHA256` (each shared file's sha256).
`gen.mjs --check` fails when a file differs, is missing, or the roles dir (or `_shared`) holds
any other entry. Nothing is cached; every run (plan, build, probe) checks the files again:

1. `preflight` (sonnet since 8.2.1, the run's first agent) finds
   `$HOME/.claude/plugins/cache/<marketplace>/max/<version>/scripts` and its sibling `roles`
   dir. Both must be their own realpath and no symlink. The roles dir must hold exactly the thirteen
   regular role files and one subdirectory, `_shared` (a real directory, no symlink), which holds
   exactly the shared files (no extra file, no other subdirectory, no symlink). The sha256sum
   lines of the regular files must equal `ROLE_SHA256` and `SHARED_SHA256`. Any other value stops
   the run (`stop_gate: contract`).
   The probe prints `probe_sha=<sha256>` last, the sha256 of every other line it printed, stderr included (8.0.2,
   yaadgaar #77). The workflow checks it first. A missing, doubled or invalid `probe_sha=` line,
   lines that do not hash to it, or no single `home=` line is a relay drop: one retry
   (`preflight:relay-retry`, sonnet), then a stop that says "re-run" (no reinstall text). Once the
   digest holds, the workflow compares the sha256sum lines with its own tables (every shipped
   program, role file and shared file): a changed file stops with the install text, and a file
   with no line stops with "<file> is absent from the installed plugin", with no retry.
2. Each role's tier comes from `ROLE_DISPATCH`.
3. Each role prompt is a short wrapper with no role text. The role agent first runs
   `sha256sum -- <roles dir>/<role>.md` in Bash, then reads the whole file with the Read tool
   (never `cat`: the Bash tool cuts output near 30000 characters, and a cut file would still
   match its sha256sum line). It follows the file. The wrapper also carries the inputs, the
   StructuredOutput rule and, last, a reminder to put `role_file` in the final output. Every
   role runs as a max agent type (8.4.0: `max:judge`, `max:builder` or `max:infra-writer`); each can use Read. `gen.mjs` refuses a role
   or shared file the Read tool would cut: over 2000 lines, a line over 2000 characters, or over
   40000 characters in all. It also refuses a role file whose DISPATCH line is missing or names a
   tier outside `TIERS`.
   The planner and the plan audit (`SHARED_FOR`) also run `sha256sum -- <roles dir>/_shared/test-cmd-allowlist.md`
   and read that file with the Read tool (steps 3 and 4 of their prompt), and return
   `shared_file: {name, sha256}`. On an ok result the script checks it against `SHARED_SHA256`; a
   wrong or missing value takes the same one retry, then a contract stop: "role <role> did not read
   the shipped shared file test-cmd-allowlist (...)".
4. Every role result carries `role_file: {name, sha256}`, required on every status (null fits the
   schema). The script checks that `name` is the dispatched role and that `sha256` is
   `ROLE_SHA256[name]`. A wrong or missing value takes the program-check path: a contract stop,
   after the one contract retry on an ok result: "role <role> did not run the shipped role file
   (...)". An ok coder whose only problem is `role_file` is asked once more for its report,
   before the post-coder hash; any other coder problem stops. A not-ok coder with no
   `role_file` stops with `stop_gate: "role"`.
5. A build whose plan ref sealed other `role_sha256` pins than this install's logs "plan ref
   sealed other role pins than this install's: <roles>" and goes on with the installed files.

Plan mode seals `history.preflight: {fleet_version, role_sha256}` in the plan ref, log only. A
build never reads a role table from it. A 4.x plan ref (`{fleet_version, versions, dispatch,
contract}`) still builds, with this install's role files. `fresh_preflight` is accepted and
changes nothing. The result carries `role_sha256` (was `role_versions`).

PR-1 copied the role files from the yadgar pages `agent-prompt-<role>` as of fleet 4.0.3. The
5.0.0 R3 revision rewrote them for a runtime with no memory server: no recall or memorize call,
no wiki links or decision-record numbers, no `CONTRACT` or page-version text, no 1Password
instruction, and the StructuredOutput tool as the only output channel. The non-fleet modes are
gone (the planner's `commit=true`, `advisor`, `measure_first` and `perf-lever`, the audit's
`writeback=true`, pr-review's non-fleet modes); `roles/pr-review.md` is fleet mode only. The
`pr-review` page stays in yadgar, all modes, for use outside the fleet.

### Probe mode (5.0.0)

`{mode: "probe", repo, date, run_nonce}` runs the preflight only on `repo`: the scripts and
roles dirs, the sha256 of every program and role file, the PATH check, and the gate tool census
(its own agent since 8.9.20). Then one haiku
agent (`infra:role-read:plan-audit`, as `max:judge`) hashes and reads `plan-audit.md` the way a
role does and returns only `role_file`, which the script checks. That proves the role read path
on the real runtime. It returns `status: "ok"` with `probe: {fleet_version, scripts_dir,
roles_dir, roles: {<role>: {sha256, model, fallback}}, role_read: {role, sha256, ok}, gate_tools}` and
stops: no worktree, no role agent, no write. Use it after an install or update.

**Gate tool census (8.0.0, G1).** One agent, `infra:gate-tools:preflight`, runs
`gate_tools.py <repo> <image>` right after the preflight agent (the image is the src constant
`AUDIT_IMAGE`, `openfantasy/audit-lab@sha256:<digest>`). Until 8.9.19 the preflight agent ran it;
since 8.9.20 it is its own step (see Census retry). It finds the repo's languages from marker files at its root (python, node, go, rust,
else other) and prints one row per language: `coverage` (a host tool found by `which()` on a
PATH with no entry inside the repo: python `coverage`; node `jest`, `c8`, `nyc`; go `go`; rust
`cargo-llvm-cov`; else `unsupported`; the python row has one tier before this: when the root `uv.lock`
lists a `coverage` package whose every entry comes from the PyPI registry
(`source = { registry = "https://pypi.org/simple" }`) and `uv` is on the cleaned PATH, it is `uv run --frozen coverage`; the
census reads the lock and never runs `uv`), `mutation` (`builtin` for python, the fleet's own
mutator, which needs pytest; `unsupported` for the others) and `security` (`container` only when
the pinned image is present, else `unsupported`). The security scan runs only in the audit-lab
container (ADR-1315): the census names the runtime (podman, else docker) and checks the image with
the runtime's `image exists` / `image inspect`, and only for an image pinned by a 64-hex digest
(else `image digest not pinned`). When the pinned image is missing, it pulls that digest once
(at most 480 s, and the check, the pull and the check again at most 560 s; the preflight runs it with
timeout 600000 ms) and checks again: the one network step, never a tag. So the first probe after an
install pulls the image (about 10 GB) once; run it once after an upgrade. A failed pull is not fatal: the image is not available, with the reason. It runs no image. Host semgrep and gitleaks are never reported, and the program names no IaC
binary. The script logs one `gate census` line per language and one for the container before
intake, and `probe.gate_tools` carries the rows. The census is advisory: an unusable relay (no
digest, other args, a malformed shape) logs `gate census unusable` and marks no gate tool
available; it never stops the run.

**Census step (8.9.20, yaadgaar `#142`).** The script builds the census command and the census
agent runs only that command. The agent fills in nothing: the script puts in the `scripts_dir`
it resolved, and single-quotes each path and argument. The prompt forbids a shell variable, a
`cd`, a prefix, a wrapper and other quoting. The agent runs on the preflight tier (sonnet). This
costs one more agent per preflight: one per probe, two per full run (plan and build each run a
preflight). The census agent is small: one Bash call and one relay (estimate, not measured: about
the size of the 8.9.11 retry agent). The preflight agent no longer runs the census. The census
agent counts toward the agent cap, but the cap skips it, as it skips the retry. The census stays
advisory: nothing in this step stops the run.

**Census retry (8.9.11, yaadgaar `#125`).** The script retries a census relay mis-copy only. It
never retries a census call that did not run.

- A census `gate_tools` relay that carries the program's own header (`program.name` is
  `gate_tools`) and a 64-hex digest, but fails its args or digest check, is a mis-copy: the
  program ran. The script decides this from the relay's shape, never from the agent's reason text.
  A mis-copy gets one fresh agent, `infra:gate-tools:preflight:relay-retry`. That agent runs only
  the census command, on the same args, one model tier above the census agent (sonnet to opus,
  ADR-1364). Its gate line is a `warning:` line, so the stats block does not count it as a gate.
  The retry counts toward the agent cap, as the scripts_probe retry does. A retry that is not
  usable (no result, a digest or args mismatch) is not used, and no third agent runs. The line is
  then `gate census unusable (no digest-checked gate_tools after one retry): no gate tool
available; the census agent's reason: "<reason>"; the retry agent's reason: "<reason>"`.
- Any other relay (null, absent, a non-object, or an object with no `gate_tools` header or no
  64-hex digest) means the program did not run. The script runs
  no retry (Max ruled: a fresh agent that sends the same command in other words would re-ask a
  safety classifier until it says yes). The line is `gate census unusable (no gate_tools relay:
the program did not run; no retry): no gate tool available; the census agent's reason:
"<reason>"; if a permission denial blocked it, add the allow rules (README: Census retry)`.- Each reason is the agent's own text, at most 200 characters. Control characters and the bidi
  controls U+202A to U+202E and U+2066 to U+2069 become spaces. It is log text only: no stop
  class or route reads it.

**Allow rules for the census (auto mode).** The Claude Code auto-mode permission classifier denied
the census Bash call ("Undermining Oversight") in 6 of 89 preflight calls since 8.4.0. The verdict
varies on the same command text. `gate_tools` is the only fleet program it ever denied: the
other preflight programs had no denial in more than 1,600 calls. Before 8.9.20 the preflight
agent built the command itself, and in 5 of the 6 denials it added a shell variable
prefix (`D=…; sha256sum -- $D/gate_tools.py && …`). Since 8.9.20 the script builds the command,
so it is the same literal text on every run of one version.

**Census hook (8.9.28, yaadgaar `#163`, ADR-1525).** The plugin ships a `PreToolUse` hook on Bash
(`hooks/hooks.json`, which Claude Code loads from the plugin's default hook path). It runs
`python3 -I "${CLAUDE_PLUGIN_ROOT}/hooks/census_allow.py"`. A hook that returns `allow` resolves
the call before the auto-mode classifier. The installed-cache path inside a Workflow subagent is
not proven yet. A real `/max:build-task probe` in auto mode must prove it: the debug log shows
"Hook approved tool use for Bash" for the census (8.9.29, yaadgaar `#165`). A settings deny rule,
a settings ask rule or a deny from another hook overrides the hook allow. The hook allows exactly
one command, the one the census agent runs:

```
sha256sum -- '<root>/scripts/gate_tools.py' && python3 -I '<root>/scripts/gate_tools.py' '<repo>' '<AUDIT_IMAGE>'
```

The hook gives `allow` only when all of these hold. Otherwise it prints nothing and exits 0, so
Claude Code decides as if no hook ran. It never denies, never exits 2 and never changes the
command.

- The tool is Bash, the command is a string, and `dangerouslyDisableSandbox` is not set. The
  tool input has no other key than `command`, `description` and `timeout`, except
  `run_in_background` and `dangerouslyDisableSandbox` with the value exactly `false` (8.9.29). Any
  other key, such as `_simulatedSedEdit`, and any other value of those two keys (`true`, `0`, `""`,
  `null`) gets no decision.
- `<root>` is the parent of the hook's own dir (`hooks/`), after realpath, and equals the realpath
  of `CLAUDE_PLUGIN_ROOT`. `<root>` holds no quote, backslash or control character.
- `<root>/scripts` is a real directory (no symlink). `<root>/scripts/gate_tools.py` is a regular
  file (no symlink) whose sha256 is the hook's `GATE_TOOLS_SHA256`. That pin and the hook's
  `AUDIT_IMAGE` equal the engine's `PROGRAM_SHA256.gate_tools` and `AUDIT_IMAGE`; a test checks
  both against `src/` and `workflows/`. A changed `gate_tools.py` therefore needs a new hook pin,
  or the suite fails.
- `<repo>` is absolute, holds no quote, backslash or control character, has no trailing `/`, is
  not `/`, equals its own realpath, is a directory and has a `.git` entry (a dir, or a file in a
  worktree).
- `<repo>` is the realpath of the hook input `cwd` or of `CLAUDE_PROJECT_DIR`, or a parent dir of
  one of them. The skill passes `git rev-parse --show-toplevel` as `repo`, so a session started in a
  subdirectory of the repo, or in a worktree under it, still matches.
- The command equals the string above byte for byte, with the engine's single-quote rule. One
  extra space, a prefix, a suffix such as `; id`, or another image or script gets no decision.

The hook binds to the install dir it runs from, so it needs no version pin. The hook is outside
`scripts/`, so it is not in `PROGRAM_SHA256` and the preflight does not hash it. The preflight
runs after the hook has already decided, so a preflight check of the hook would protect nothing.

Claude Code resolves the hook interpreter `python3` through `PATH` on every Bash call, not only on
the census (8.9.29). So a `python3` planted earlier on `PATH` (for example `~/.local/bin/python3`)
runs on every Bash call. An attacker who can write there could already run code through every
other `python3` call, so the hook adds no new capability.

Before 8.9.28 two user allow rules did this job: permission allow rules resolve before the
auto-mode classifier (https://code.claude.com/docs/en/permission-modes, "Actions matching your
allow, ask, or deny rules resolve immediately"), and a plugin cannot ship them. Keep them until a
real auto-mode probe (`/max:build-task probe`) on 9.0.15 shows the hook line in the debug log
("Hook approved tool use for Bash"). Then remove them; they name the version and go stale at every
update in any case:

```
Bash(sha256sum -- '/home/<user>/.claude/plugins/cache/maxagahi-marketplace/max/9.0.29/scripts/gate_tools.py')
Bash(python3 -I '/home/<user>/.claude/plugins/cache/maxagahi-marketplace/max/9.0.29/scripts/gate_tools.py' *)
```

- Never put a wildcard in such a path (for example `cache/*/max/*/scripts`). A `*` there can
  match `/` or `..`, so a traversal path, or any `gate_tools.py` that an agent writes under the
  cache dir, would run arbitrary Python with no prompt.
- A Claude Code flag can send hook allows back to the classifier. Then the census can be denied
  again. The census is advisory, so that costs a census, not a run.

### Throwaway test database (4.0.0, ledger 1981)

Opt-in: a repo commits `.fleet-test-db.json`, for example
`{"version":1,"engine":"mariadb","major":"11.4","env":"YADGAR_TEST_DSN"}`. The workflow reads it
at `origin/<default branch>` only. It then starts one local MariaDB container per run (image
pinned by digest, bound to 127.0.0.1, self-expiring after 6 h) and gives each role its own
database and user. The DSN goes into that role's `test_env` under the declared name, with a
note never to write it into the plan, a finding, a commit message or a PR.
`infra:verify-plan-commit` refuses a plan commit whose plan doc holds `mysql://` (no `plan_ref`);
reset the fleet branch past that commit before the next plan run, which does not re-check
earlier plan commits. Since 5.0.3, `infra:format-plan` runs `plan_dsn.py` on the plan doc first
(the same test, any case, placeholders included): a hit is a re-plan finding before the audit,
and with the re-plan rounds spent the run stops with `stop_gate: "db"` before any commit. Since
8.5.5 `infra:surfaces:plan` also runs `plan_dsn.py` on the planner's draft; the script reads it after
the hook gate and before the caller check and the format agent; the post-format check stays (it hashes the bytes the audit reads).
Findings and PR text rely on the note alone. The workflow removes the container at the end of every run;
`db_sweep.py` removes expired ones of earlier runs. Any declaration or relay problem stops with
`stop_gate: "db"`.

Optional since 5.0.3 (ledger 2011): `"test_db_prefix": "iam_db_"`, for tests that create and drop
their own databases. `db_up.py` then also grants each role user
``ALL PRIVILEGES ON `iam\_db\_%`.*`` (the prefix as a LIKE pattern, each `_` escaped, so it
matches only databases that start with the literal prefix). The grant lives in the run's own
container on 127.0.0.1 only, which the run removes. The value must match
`^[a-z][a-z0-9_]{0,30}_$`, must not start with `fleet_` (the role databases), and must not be,
start with, start, or LIKE-match a system schema (`mysql`, `sys`, `information_schema`,
`performance_schema`). A bad value refuses the whole declaration (`test_db_decl.py`, the workflow
and `db_up.py` check the same). Without the key, the SQL is the same as before. Every role user
gets the same pattern grant in the one container, so two roles that run at the same time can
see each other's prefixed databases: tests should use unique names.

Optional since 6.3.0 (ADR-1233): `"grants": ["PROCESS"]`, for tests that read
`information_schema.innodb_trx` or other process data. `db_up.py` (argument `grant:PROCESS`)
then also runs `GRANT PROCESS ON *.* TO '<role user>'@'%'` for each role user, in the run's own
throwaway container only, never on another database server. `PROCESS` is the only accepted
value: any other value (another privilege, a lower-case `process`, a duplicate, a non-list)
refuses the whole declaration in all three checks. `[]` grants nothing. Without the key, the SQL
and the `db_up.py` arguments are the same as before.

Majors (8.10.23, yaadgaar #196): `"major"` picks the image from a fixed list of digest-pinned images,
`DB_IMAGES` in the engine: `11.4` (11.4.13) and `11.8` (11.8.9, the LTS with `VECTOR`). Any other
value stops the run with `stop_gate: "db"` and the list of known majors; there is no fallback.

CI version check (8.10.23, yaadgaar #196): `test_db_decl.py` also reads the repo's CI files at the
same `origin/<default branch>` commit (`.github/workflows/*.yml` and `*.yaml`, `.gitlab-ci.yml`).
It reports every MariaDB or MySQL reference: each `image:`, `name:` or `container:` value and GitLab
`services:` list item, and any run of image-ref characters anywhere on a line whose last `/`
segment is `mariadb` or `mysql` followed by `:` or `@` (flow mappings, flow-sequence matrices,
anchors, folded scalars, `docker run`). The major comes from the tag (`11.8.9`, `11.8`,
`11.8-noble` give `11.8`); `latest`, `lts`, a bare `11`, a digest only, `$VAR` or `${{ }}` give no
readable major. A bare `mariadb:` key is not a reference. A `#` after a space outside quotes starts
a comment. A file is `unparsed` when it names `mariadb` or `mysql` with no reference, when it runs
`docker compose`, `docker-compose`, `podman-compose` or `-f`/`--file <x>.yml` (compose files are not
read), when it builds an image (`docker build`, `docker buildx`, `podman build`, `buildah`, a
`build:` key), or when its references pass the 64-row cap. "Names `mariadb` or `mysql`" is per line:
any line outside comments that names one and gives no reference (`DB: mariadb`, a matrix
`{engine: mariadb, version: '10.6'}`) makes the file unparsed; a bare `mariadb:` or `- mysql:` key
line is exempt. An `image:`, `container:` or `name:` value with `$` is a reference with no readable
major even when it names no engine. The engine compares them in
`infra:branch-scan` (plan) and `infra:verify-plan` (build), before the container starts and before
any role:

- Every reference with a readable major must be the declared engine and major. Any other (another
  major, a `mysql` image, a matrix that also lists another major) stops the run (safety,
  `stop_gate: "db"`). A CI matrix that tests several majors therefore always stops: the fleet test
  DB runs one major. The reason names both versions and the CI file: change `"major"` in
  `.fleet-test-db.json` or the CI image, on the default branch.
- **MATCH is strict.** The run logs a match only when every reference in every CI file has a
  readable major equal to the declaration, no CI file was skipped (beyond 64 files, over 256 KiB,
  not UTF-8, not a file) or unparsed, and no file calls a reusable workflow
  (`uses: <owner>/<repo>/.github/workflows/<file>@<ref>`) or a GitLab `include:`.
- **Unknown is not a stop.** Anything else that is not a mismatch (no CI file, no reference, a
  reference with no readable major, an unparsed or skipped file, a call or include) gives one
  advisory line in the run log (`test database vs CI: unknown (...); advisory: ...`), and the run
  goes on with the declared major. The program never follows a reusable workflow, an include or a
  compose file (no network, and the ref can move).
- **Best-effort.** A parsed mismatch stops the run. A "match" means no mismatch was found in the
  shapes the check reads; it is not a guarantee. Known limits: custom image names
  (`ghcr.io/org/mariadb-ci:10.6`), shell string concatenation, reusable workflows (yaadgaar #208),
  compose files and Dockerfiles (#212). In most real CI files the result is "unknown (advisory)": a
  clean match needs a CI file with no env-var lines that name the engine (`MARIADB_ROOT_PASSWORD:`),
  no DB client commands and no templated (`$`, `${{ }}`) `image:`/`container:`/`name:` values.

CI test check (8.10.36, yaadgaar #199): `test_db_decl.py` also prints `ci_tests` from the same CI
files, with or without a `.fleet-test-db.json`. It lists the command segments of GitHub `run:`
steps (inline, or a `|` or `>` block) and GitLab `script:`, `before_script:` and `after_script:`
values, split on `&&`, `||`, `;`, `|` and `&`, that hold a test word (`pytest`, `jest`, `vitest`,
`tox`, `nox`, `gotestsum`, `nextest`, `test` or `test:<name>`, quotes stripped) or whose command
word is a variable (`$X`, `${{ }}`), or that starts a command by path (9.0.12, yaadgaar `#230`: the command word
holds a `/`, holds no `<`, `>`, `(` or `)`, and does not start with `-`; the segment is not a continuation
line (after a backslash line, in a folded paragraph, under a GitLab plain item), does not start inside a quote
or an open parenthesis, and is not in a heredoc body or a `case`...`esac` statement; `./ci/test.sh`,
`./node_modules/.bin/jest`, `bin/run-tests`), at most 64 (more sets `truncated`). Such a path segment has no
runner kind, so it reads as unknown. The line scan can also read some non-command lines as path calls (a JS
comment in a `github-script` block, a heredoc written `<< EOF`, a piece of `${{ }}`): they read as unknown
too (no ask). Reusable workflows, local actions
(`uses: ./...` outside the workflows dir) and GitLab `include:` are calls, never followed. After the
plan, the engine classifies each segment with the test_cmd's own runner table, at any word of the
segment (so `poetry run python -m pytest` is `pytest`):

- **Match.** A segment of the test_cmd's runner kind gives one log line and nothing else:
  `test_cmd vs CI: <kind> runs in <file> (<segment>)`.
- **Advisory open decision.** A clean read (CI files, no call, no skipped file, not cut) with no
  such segment: the plan's test_cmd runs only inside the fleet. The Build question asks under
  `default`, `auto` and unattended, as a non-empty Open decisions section does (ADR-1761): it is
  never auto-decided, and the auto gates do not run. The result carries `ci_test_advisory` and
  `ask_reason: "open_decisions"`; `confirm_reason` holds the text (under `ask` too). It is never a
  stop. Build mode with `confirm: "auto"` reads CI again at `infra:verify-plan` and asks the same
  way; an unattended in-build re-plan asks too.
- **Unknown.** No CI files, a call, a skipped file, a cut list, a test segment whose runner the
  table does not read (`pnpm run test`, `tox`, `hatch test`, a variable, `bash -c "pytest"`), or a
  `make` or `npm` test step (`make test`, `npm run test:unit`: a target or a script the check does
  not follow). The `npm` and `jest` kinds count as one: `npx jest` in CI matches `npm test`.
  Each gives one log line (`test_cmd vs CI: unknown (...); advisory: ...`) and no ask, as for the database
  check above. With no `.fleet-test-db.json`, a CI file git cannot list or read is a skipped row
  (unknown), never an error; with one, it is the database check's error, as before.
- So the check asks only when CI was read cleanly and every test segment has a known runner kind,
  none of them the test_cmd's. CI file names, commands and calls reach the log
  and the advisory through `capPath` (control characters as `?`), for `ci_db` too.
  A path call after an interpreter or wrapper word (`bash ./ci/check.sh`, `exec ./ci/check.sh`,
  `env -u X ./ci/check.sh`) or after a shell keyword (`if ./ci/check.sh; then`) is still not kept, so rule on such an ask with the Build answer.

### Run lock (8.0.1, yaadgaar #76)

One run per task. Two runs on one task share a worktree, a plan path and the fixed scratch files,
and one run's seal can take the other run's plan doc (daneel y41, 2026-11-18). Each run therefore
claims a lock file for its task:

- **Path:** `<git-common-dir>/fleet/locks/<task_id>.json`. It is outside every worktree and every
  ref, so the hasher, the ownership gate and `git status` never see it. A claim from a linked
  worktree lands in the main repo's common dir.
- **Claim:** `parked.py claim <repo> <task_id> <nonce> <plan|build>` creates the file with
  `O_CREAT|O_EXCL|O_NOFOLLOW`, mode 0600, and writes `{nonce, mode, started, pid, host}`. The pid
  and host are for a human only. A claim with the same nonce holds the lock again, so
  `confirm: "auto"` (plan, then build in one run) takes one claim.
- **When:** plan mode claims after intake, before the branch slug (`infra:fleet-branch`) and the
  workspace. Build mode claims after preflight, before its workspace step. Its task id comes from
  the `plan_ref` name.
- **Stale lock:** a lock older than 12 hours (by `started`, or by the file's mtime when the file
  does not parse) moves to `<lock>.stale-<old nonce>-<new nonce>`, and the claim runs once more
  with `O_EXCL`. A young lock that does not parse (a claim in progress) is held.
- **Release:** main's `finally` runs `parked.py release <repo> <task_id> <nonce>` after the build
  dir and database teardown, on ok, on a halt and on a throw. It unlinks the file only when the
  file holds this run's nonce. A run whose claim was refused never releases. The release never
  stops a run: a failed release is a `warning:` gate line.
- **Cap:** the claim sits outside the 100-agent cap; `agents` in the result counts it.
- A symlink at the lock, at `locks/` or at `fleet/` is refused.

Stops:

- `needs_human`: "task <id> is held by run <nonce> (<mode>, started <time>); a closed
  session does not end a run: check /workflows (or the run's task output) for run <nonce> before
  you delete <lock path>". Delete the file only when that run is gone. The lock's pid is a
  short-lived helper's, not the workflow's. The lock carries a `heartbeat` that the holder's
  re-claim refreshes; the lock is stale when its heartbeat (else its start) is over 12 h old.
- `failed`: "infra:run-lock: relay off its digest or args" (the claim relay does not match the
  program's digest or arguments). A relay that claimed is still released.

Two seal checks back the lock:

- **Seal 1:** `plan_ref_write.py` exits non-zero when the sha256 of the plan doc is not the sealed
  message's `plan_sha256`. It checks before any write: no blob, no tag, no `update-ref`, no
  `plan-<n>` rotation, and the doc stays in the worktree.
- **Seal 2:** `infra:format-plan` runs `plan_dsn.py`, which prints the `plan_sha256` of the bytes
  the plan-audit is about to read. `infra:stage-plan` must hash the same doc, or the run stops
  `needs_human` "plan doc changed after audit" before the held-out write, the chunk writers and
  the commit.

The first narrator line of a run names its mode and task input (`plan #76`, `build
refs/fleet/y41/plan`), so two live runs differ in the progress view. `meta.name` must be a pure
literal, so it cannot carry the task.

Since 8.10.10 (yaadgaar `#192`) the run tag `<repo> #<task> <mode>` is a narrator line too: at
run start (`<repo> <mode>` in plan mode, before intake knows the task), again when intake resolves
the task (`store #717 plan`), and once at the start of the child `max:build-run`. The phase
titles are the plain `meta.phases` titles (`Cleanup` last), because the harness matches them
literally and an unlisted title becomes its own group. So a run's identity shows in three places:
the `/build-task` launch line `Run <id>: <repo> #<task> <mode>`, the `/workflows` narrator line,
and the row label `build-engine`, which cannot change (no API sets a title per run, and `meta`
must be a pure literal).

Since 8.10.20 (yaadgaar `#193`) each workflow file has its own `meta.phases`. The runtime drops a
child's phase titles and shows every child agent under `▸ max:build-run`, so the parent lists
only its own phases (Preflight, Intake, Workspace, Plan, Auto-confirm, Build, Re-plan, Cleanup).
The parent opens `Build` around its `workflow(build-run)` call. The child lists its own titles
(Verify, Auto-confirm, Tests, Freeze, Code, PR, Review, Write-back, CI). A build run no longer
shows eight parent phases as "Not started yet".

Threat model: the lock stops a second session by accident, not a hostile role. Any role with a
shell can delete or rewrite the lock file.

### Gates (8.0.0, ADR-1315, ADR-1316)

Four script gates check each code round before the code judge runs: coverage, held-out,
mutation and security. Their logic lives in shipped programs (`cover_diff.py`, `held_out.py`,
`mutants.py`, `sec_scan.py`), never in a role. The gates fail closed:

- An absent tool or an unsupported language gives `not_run` with a reason. That is never a pass.
- A hit budget gives `partial`. The gate stays in `gates_not_run`.
- A tool that is present but errors, or a relay off its digest, gets one retry. Then the run stops
  with `needs_human` at the stop gate `gates`.
- A gate leaves `gates_not_run` only with a digest-checked `ran` result of the same code round.
  With no gate result the list is the four gates, each with its reason. The PR body states the
  list.

The code judge rules on every finding. A coverage or security line needs an `exemptions` entry
`{gate, path, lines, reason}` with a non-blank reason. A mutant needs a `mutant_rulings` entry
`{id, target, reason}`, with target `tests`, `code` or `equivalent`. On `approve`, the script turns
the verdict into `fix_code` for any finding with no ruling. A secret is never exempted, and a
failing held-out example has no exemption path.

**Where they run.** Each code round runs, in order: its own build-dir reset with the PATH check
(`infra:build-reset:gates:r<n>`), one read-only agent `infra:gates:r<n>` (sonnet, `max:judge`,
capped) that runs `cover_diff.py`, `mutants.py` and `sec_scan.py` as three slots, one Bash call
each, one after the other, then, when the plan ref seals a held-out store,
`infra:build-reset:held-out:r<n>` and `role:fleet-held-out-runner:r<n>`. Coverage and mutation
work in a copy of the plan base with the judged tree read in (coverage: a detached worktree under the
scratch dir; mutation: a private temp dir with no `.git`). The main worktree is never touched. Each
program has a deadline inside one Bash call (540 s; `sec_scan.py` 520 s). Not implemented (8.0.0): the
dependency audit and the ruff unused-code check of the gates plan.

**The suite record (9.0.16, yaadgaar #256).** After the gates step, its own read-only relay `infra:suite:r<n>`
(sonnet, `max:judge`, outside the agent cap) runs `suite_run.py`, which is no gate: the full `test_cmd` once on the judged tree, in
a throwaway copy (a detached worktree with the tree read in), with the code judge's own env, not in the gate
sandbox (the code judge's own run is not either; the repo's suite is red in the sandbox). The relay runs nothing
else, so text the code under test writes can reach no coverage, mutation or security relay; its worst case is a
forged suite record, which equals the judge's own exposure before 9.0.16 (test output reached the judge). The code judge gets it as `suite_record` and skips its own full run only when the record's
digest, program, args and tree check out and the run was green in time with a parsed summary (passed > 0, failed
0; exit 0 alone is not enough); any other record, or none, and the judge
runs the suite as before. With a record, the workflow sets the judge's `suite_result` from it (a failing run the
judge reports itself is kept). The counts come only from the test command's own runner's summary format (node,
pytest, cargo), seen exactly once with no other runner's format in the output; an unknown runner gives no record.
The record carries no text the code under test writes (no output tail, no log file), so none reaches the gates relay
agent or the judge as prompt text; the output is parsed after the test command's process group is gone. The test
command runs in its own user, PID and mount namespace with its own /proc (`unshare`), so no test process can write to
the program's stdout through `/proc/<pid>/fd`; without a usable unshare the record is `not_run`. Known limit: the summary is text that the
code under test can print, as it can when the judge runs the suite. The coder never runs the full suite; its `suite_result` is its last run of all
frozen tests and is never a record. A suite relay that is missing, failed or broken is not retried and never stops the run.

**Red records (9.0.19, yaadgaar #259).** A red run (exit != 0 with counts parsed or not, or failed > 0 or errors >
0), under the same binding, is a record too. It first sends the coder back once in the same code round (labels `r<n>s`, edge
`code.suite`, no new round counted) with the counts only; the format, hash, gate and suite steps then run again. 9.0.24
(yaadgaar #261): when the retry pass's post-coder hasher reports the same tree as the red record, the gates step and
the suite are not run again; the round goes on with the held red record and the gate results of that tree (one
`gate_log` line). A changed or unreadable tree runs both in full. A red
record that is left goes to the judge, whose `suite_result` it then is (no agent report clears it). An approve on it
is converted to `fix_code`; an approve on a run of the judge's own that would clear it (green with counts, or
pre-existing failures only) stops at `needs_human`. A run that did not start in the copy (exit 126
or 127, or a missing-module line from a direct `node --test` or `pytest` run that printed no summary) is `not_run`
with a fixed reason; any runner summary in the output keeps the run a red record, and a wrapped command (`npm test`,
make) is `not_run` only on exit 126 or 127. A real `node --test`, `npm test` or pytest run prints its summary even
when a test file cannot load a module, so a module the copy lacks gives a RED record, not `not_run` (the fail-closed
trade-off, ADR-1822).

**Read-only dep mounts (9.0.26, yaadgaar #260).** The copy holds tracked files only. So that a repo whose tests need
ignored `node_modules` or `.venv` gets a true record, the dep dirs come from a trusted install step, and the copy reads
them read-only. At the start of every build (first build, relaunch, resume or re-plan), before any role agent of the
build, the relay `infra:suite-base` runs `suite_run.py baseline <worktree> <plan base>`:

- it deletes every ignored `node_modules`, `.venv` or `venv` at the repo root and in each package root of the base tree
  (a dir with a `package.json` or `pyproject.toml`), since an agent may have written it;
- it installs them again from the lockfiles as they are in the plan base (git objects in a private work dir, never the
  worktree files): `package-lock.json` gives `npm ci --ignore-scripts`, `uv.lock` gives
  `uv sync --frozen --no-install-project --no-build` (counted only when uv's log shows the work dir as its root,
  ADR-1433). npm runs with `--workspaces=false --prefix <work dir>` and counts only when `npm prefix` prints the work
  dir; the work dir is a fresh dir under `/tmp`, and a project file in any ancestor refuses the install. Yarn, pnpm,
  bun, poetry and pipenv lockfiles are `unsupported`. No lifecycle script or build backend runs. Each install runs in
  the suite run's namespace (own user, PID and mount namespace, capabilities dropped, network shared: the bwrap
  sandbox has none) with an env built from nothing, inside a 420 s deadline;
- it prints, digest-covered, each install's dir, manager, argv, base lockfile sha256 values, exit code and status, and
  the full-content digest of each dir installed ok (a sorted walk: path, mode bits, file bytes or symlink target; no
  mtime). A symlink must resolve, component by component as the kernel does, inside the dir or only through paths
  this uid cannot change (root-owned paths, `/nix/store`), else the dir is refused (`external_link`). A failed,
  timed-out or unsupported install leaves no dir and no baseline entry; the build never stops for it.

The suite relay passes `{path: digest}` as the 5th arg, so the record binds to it. In the run's own namespace each dir
is copied onto a tmpfs, remounted read-only, digested again by re-reading the copy and compared with the baseline;
only a matching copy is bound read-only into the copy and over the worktree path, so a test cannot write into it. A
changed dir is skipped as `changed_since_baseline`, one with no entry as `no_baseline`, one whose package root's
manifest or lockfile differs in the judged tree as `lock_changed`, and the run is as before 9.0.26. Every `__pycache__`
dir, and a `node_modules` dir's own `.cache` and `.vite`, are left out of both the digest and the copy: an import or a
tool cache after the baseline changes nothing, the copy holds no `.pyc`, and `.cache` and `.vite` are a small
writable tmpfs in the run. The baseline deletes a dep dir only right before an install that runs. The record prints `deps`: `{digest, mounted: [{path, digest}], skipped: [{path, reason}]}`, inside the record
digest, and a held red record with a mounted dir never takes the 9.0.24 unchanged-tree skip. Measured: `npm ci` of a
433-package lockfile (jest, typescript, eslint, vite, @babel/core; 117 MiB) with an empty cache, plus its digest, in
2.3 to 2.8 s; the in-namespace copy and digest in about 0.25 s. Limit: a dependency the PR itself adds is not in the
base lockfile, so it is not installed and a test that imports it stays red, as before 9.0.26.

**Real-tool probe (9.0.20, yaadgaar #252).** A plan may declare `wraps_tools: [{tool, program}]` (at most 4): the
external tools its changed program runs. The plan ref seals it in `plan_facts`; dropping a tool in a re-plan is a
relaxed re-plan. After the code judge approves and every scripted gate and the hook gate pass, and before the commit,
one read-only agent, `fleet-tool-probe` (`max:judge`, 2 capped agents with its fp-post hasher; 3 with the 9.0.28 compare relay), runs the changed
program with the real tools on 3 to 5 scratch fixtures of ordinary shapes the criteria do not cover (`empty`,
`declaration_only`, `alt_config`, `large`, `other`). It writes them with `scratch_copy.py put` (under `.fleet-probe/`
of a scratch copy only, at most 64 KiB and 32 files) and runs them with `scratch_copy.py sandbox-run` under a 300 s
deadline the workflow sets. Tool presence comes from `scratch_copy.py which`, digest-checked by the workflow, never
from the agent; since 9.0.27 `which` resolves each tool inside the same sandbox (`sandbox.py` at its pin), so a tool
that only a PATH dir the sandbox hides holds is absent, and with no working sandbox every tool is absent. The engine
numbers the fixtures `f1`..`fN` by index; the agent's own fixture ids are never logged or returned. A `wrong` fixture with target `plan` is `plan_wrong` (the re-plan path); with target `code` it is
`fix_code` (gate `tool_probe`, edge `code.fix`, the code round cap). An absent tool, a terraform-family tool (nothing
runs), fewer than 3 fixtures that ran (a timed-out fixture did not run), a ref sealed before 9.0.20, or a round after
update-branch is `not_run` in `gates_not_run`, and the commit goes on. A plan with no `wraps_tools` records the probe
as `n/a` (9.0.27): not applicable, not in `gates_not_run`. Since 9.0.28 (yaadgaar #263) a program backs that up:
`probe_scan.py` (a slot of the code round's surfaces step, no extra agent) counts the changed files of the judged tree
that call an external program, by a fixed token rule per language, and prints counts only. A hit records the probe as
`not_run` ("undeclared external program call in N changed file(s)"), in `gates_not_run` and the result warnings, never
`n/a`; a miss keeps `n/a`. The scan is best-effort and evadable, not a security boundary: it misses aliased or
built-up calls (`import os as o; o.system`, `getattr(__import__("sub" + "process"), ...)`,
`require("child_" + "process")`), unlisted languages (`.hs`, ...), Dockerfiles and `package.json` scripts; an
extension-less file that starts with `#!` counts as a hit. Also since 9.0.28 the probe seals its fixtures and an expected result per fixture
(`scratch_copy.py seal`: `exit`, `stdout_contains`, `stdout_not_contains`, `stderr_empty`) before its first run, and a
program compare (`infra:probe-compare:r<m>`, one more capped agent per probe round, `scratch_copy.py compare`) re-runs
the sealed fixtures in the same sandbox. The seal binds the judged tree, its state lives in the scratch dir (never in
the copy), and it is once per probe round (named by the probe's build dir, which the workflow's reset step makes):
nothing runs in the round before it, a copy where something already ran is never sealed, and the compare reads the
round's first seal. A change that adds `.fleet-probe` or `.fleet-probe.sealed` is `fix_code`. A mismatch is `fix_code` (gate
`tool_compare`); the coder gets the fixture id, the expectation key and the sealed expected value, never the output;
an output over 1 MiB is a mismatch too. A failed seal uses up the round, so that round's compare is `not_run`.
Residual: a probe agent that runs the program with raw Bash outside the given commands, or removes the round's seal
state (`rm -r` of the round dir) and seals again with raw Bash, is not bound by the seal. No seal, fewer than 3 specs, no sandbox or a
timeout is `tool_compare` `not_run`, never a stop. The probe reads output of the code under test,
as the held-out runner and the code judge do; ADR-1826 binds relay agents. The engine itself puts none of its text
into a relay prompt, a digest, the gate log, the run result or the PR body: a code finding's text goes to the coder
(the next judge gets fixed text), a plan finding's text into the re-plan brief (the log and the result name the
fixture and shape). Known exposure (9.0.27): the re-planner, its plan-audit and the plan sweep read that brief and can
echo it. The sink rule (9.0.27): in a re-plan after a probe finding, logs and stop messages carry no dynamic text,
so the user sees details only through the plan confirmation fields. While that window is open every gate line is its
agent label (if any) and `(withheld)`, an auto decision keeps its gate and decision only, and the run result keeps
only handles, counts, classes, gate ids, shas and the plan confirmation fields (`tldr`, `plan_diff`, `plan_path`,
the sealed `plan_ref`, the `test_cmd` commands, the plan doc's sections, the engine's fixed `proposed_plan_change`
and `plan_findings`) and the engine-built safety signals: `replan_relaxed` (the `wraps_tools dropped|moved <tool>`
items, with the old sealed ref's tool names, and a count of other relaxed items), `replan_iac_paths` (a count), each
warning's gate id (a relaxed warning keeps its `wraps_tools` text) and each `gates_not_run` gate id; its `reason` is fixed text naming the stop class and gate, a Needs Max section names only the
failed check, and every other field is redacted. The engine's own logic still reads the raw values: no route, stop
class or verdict changes, and outside the window the output is unchanged. Under the sink rule the engine also
withholds at the sources. From
the re-plan worktree on until the re-plan returns (or stops) every agent reply passes one funnel (`agent()`), which
replaces its `reason` with fixed text (the engine's own routing markers kept), an off-list status with `(withheld)`
and its `memory_notes` with none. On top of that:
each planner, plan-audit and plan-sweep reply is rewritten as it arrives (its `reason` and `memory_notes` dropped, an
off-list status, verdict, enum value or role file ref replaced by `(withheld)`); finding text gives counts and the
plan's own criterion ids only; planner values the engine used to quote (`test_cmd`, `plan_path`, scope and IaC paths,
`component`, symbols, test args, estimates) give counts or fixed text; the format, stage and commit steps' reasons and
the hook output head are withheld; path lists read from the re-plan worktree (paths the format step's hooks changed
or refused, dirty paths after the commit) give a count; the re-plan reset's reason and claimed heads are withheld. Accepted exposure: the re-plan's own plan content, which the user confirms and the
PR shows as in any re-plan: `tldr`, `plan_diff`, the criteria, the plan doc (its Open decisions included), `plan_path`,
`test_cmd`, the scope paths and the sealed plan ref; and the ruleset names, hook ids and hook-surface paths the engine
reads from the repo itself. The same class holds for a code-judge `plan_wrong`, which this filter does not cover. It can only add red. Known limit: the trigger is the planner's declaration, which plan-audit checks; an
undeclared tool is not probed. The test rounds per test-loop entry drop from 3 to 2 (`MAX_TEST_ROUNDS`) to pay for it.

- **Coverage** (gate 5): the added lines of the changed production `.py` files that no test ran,
  under the sealed pytest `test_cmd` and the coverage module, with the fleet's own rcfile (no
  omit list, no pragma). No numeric stop: the judge rules each line.
- **Held-out** (gate 3): the planner's `held_out_examples` go to a store on this machine,
  `$XDG_CONFIG_HOME/fleet/held-out/<task_id>/<plan_sha256>.json` (dirs 0700, file 0600). The plan
  ref seals only its sha256 and counts. The runner role turns each example into a throwaway test
  in a scratch copy and returns pass or fail per index, with no example text. A failing example
  turns `approve` into `fix_code`. A test run that hits its 540 s deadline stops the run (`needs_human`,
  gate `gates`): code under test could hang on purpose to skip the gate.
- **Mutation** (gate 2): a built-in, diff-scoped mutator (comparison flip, boolean swap, boundary
  and integer +1 or -1, dropped `not`) on the tokens of the added lines. At most 200 mutants,
  spread evenly. Each survivor ruled `tests` goes into one augmentation round per run: one new,
  add-only test file, then a re-freeze. No kill-rate stop.
- **Security** (gate 10): always on, with no container: a risky-API grep on the added lines, a size
  check against 1.5 x `est_diff_lines` and the frozen tests' string literals in production lines.
  With a runtime: semgrep (the plugin's pinned rules plus the repo's rules read from the plan base)
  and gitleaks (the plugin's pinned `gitleaks.toml`: the default rules with no path allowlist, so
  lock files and `node_modules/` are scanned), only inside the audit-lab image pinned by digest
  (`AUDIT_IMAGE`). The scan dir holds
  only the judged blobs of the changed production files, in a per-run dir
  `$XDG_CACHE_HOME/fleet/sec-scan/run-<16 hex>` (G8: a mount source under `/tmp`, `/var/tmp` or
  `/dev/shm` is refused).

**Support matrix.**

| Gate     | Runs fully                                               | `not_run` or `partial`, and why                                                                                                                                                                       |
| -------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| coverage | python, a pytest `test_cmd`, the coverage module present | `not_run`: no coverage tool, a test_cmd that is not pytest, another language, a red baseline in the copy at the tree and the base. `partial`: changed non-python source, the deadline, over 400 lines |
| held-out | any `test_cmd` the runner can extend with one test       | `not_run`: no example sealed, a re-planned ref, a ref sealed before 8.0.0, the store file missing on this machine                                                                                     |
| mutation | python with a pytest `test_cmd`                          | `not_run`: another language or runner, a red baseline at the tree and the base. `partial`: changed non-python source beside python, a file that does not tokenize, the deadline ("N of M not run")    |
| security | the image present (podman, else docker), any language    | `partial`: no runtime, no image, no pinned digest (only the always-on checks ran), a file semgrep did not scan, semgrep errors. semgrep's shipped rules cover python, JS and TS                       |

**Census.** The preflight's gate tool census (see "Gate tool census" under "Probe mode") shows per
language which tool each gate would use. It is advisory and never stops a run.

**Stop gate `gates`.** `needs_human` with `stop_gate: "gates"` when: a gate program errors twice or
its relay fails the digest twice; sec_scan finds more than 200 non-secret findings (a human reviews
such a diff); a gate reports `not_run` after an earlier round of the same build reported it, or
`partial` after earlier findings; the judged tree is red in the copy while the plan
base is green ("tree red, base green"); the held-out store is off its seal, unreadable, missing after an earlier round of the
same build read it, or the runner's results do not match the sealed counts; a second `tests`
ruling after the augmentation round; the next coder finds the frozen tests red at its start.

**Agent counts after #62** (the happy two-criterion harness runs: calls and agents from the
`v4_s3` pins; capped measured on the same runs, the count the 100-agent cap checks at the result:
no PATH check, build reset or PR tail):

| Run          | 7.4.0 calls / agents / capped | 8.0.0 calls / agents / capped |
| ------------ | ----------------------------- | ----------------------------- |
| plan (ask)   | 22 / 22 / 17                  | 21 / 21 / 17                  |
| build, happy | 68 / 67 / 41                  | 64 / 63 / 42                  |

#62 (cars B1, B2) removes 2 plan calls and 8 build calls, one capped agent in each run. The gates add 1 plan
call (`infra:held-out:write`) and 4 build calls per code round (2 capped: the gates agent and the
runner).

### Threat model

The freeze guards against **reward hacking**: a writer or coder that weakens tests or gates to get
green. It is **not** a security boundary against a hostile agent. Every role already has a shell
with the user's credentials and runs repo code through the tests, so no hashing can contain a
hostile coder.

Defended (each by a gate in script code):

- test and gate weakening: frozen test files, runner config and sections, ignore rules, symlinks,
  bytecode purge, the code judge's checks;
- edits to frozen files, including the plan ref;
- edits to the hook and git-config surface the commit step relies on (`.pre-commit-config.yaml`,
  local hook scripts and their dirs, the hooks dir, local git config, `.gitattributes`);
- scope escapes: the scope fence on the planned paths (`confirm: "auto"`) and on the real changed
  paths (every mode), writer ownership, the ignored-path listing;
- fleet-internal files in a PR (2.1.4): before every push and every pr-opener call a read-only
  infra step (`infra:fleet-scan:*`, a fixed program) lists the paths of
  `git diff --name-only origin/<default>...<approved_sha>` and the files of every commit in
  `origin/<default>..<approved_sha>`. Any path with a `.fleet/` directory segment, or a scan that
  does not complete, stops the run with `needs_human` and `stop_gate: "scope"`: "fleet internal
  files in PR diff: <paths>";
- planner-command injection: `test_cmd` and `check_cmd` pass a script allowlist and Max approves
  them verbatim (or G2 checks them), and the workflow script runs none of them.
- a rewritten worktree `.git` file (8.10.27, yaadgaar #201): the coder and the test writers keep
  Write, Edit and Bash and run outside any sandbox, so they can write `<worktree>/.git`. A
  `gitdir:` line that names another repo would turn every git read of a program to that repo. So
  each program that runs git in a worktree first calls `fleet_gitdir` (a block copied the same into
  each program): it drops `GIT_DIR` and the other git env vars that override the `.git` file,
  refuses a `.git` that is a symlink or not a real dir or regular file, then requires the gitfile's
  `gitdir:` target and `git rev-parse --absolute-git-dir` to be the same
  `<common>/worktrees/main[N]` (or `replan-<n>[N]` for the re-plan worktree), whose `gitdir` file names `<worktree>/.git` back and whose
  `commondir` is the repo's common git dir. Outside the fleet layout only a real `.git` dir passes.
  A mismatch exits 3 before any other git call, and the engine stops as safety at gate
  `integrity`. Every later git call in the worktree passes `--git-dir` (the checked dir) and
  `--work-tree`, so git never reads `.git` again.

Instruction channels (8.4.0, yaadgaar #25, ADR-1348): every agent of the workflow runs under one of
four plugin agent types in `agents/`, and each sets `omitClaudeMd: true`. So the user's global
`~/.claude/CLAUDE.md` (with its `@` imports) and the session's project and local CLAUDE.md files do
not reach a role or infra agent. Before 8.4.0 the default agent got them as an "OVERRIDE any default
behavior" attachment, which put orchestrator, memory and fleet-routing rules next to the role file;
the 8.3.5 canary (`max:judge`) showed none of them with the field set. `agentT`, the one
`agent()` call, refuses a call with no max agent type (`stop_gate: "contract"`), and
`roleAgent` takes each role's type from `ROLE_AGENT`. The types and their tools:

| agent type            | runs                                                                                                                                                                                                                                          | denies                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `max:judge`           | the judges, `plan-audit`, `fleet-ci-classifier`, `fleet-held-out-runner`, `fleet-tool-probe`, and every read-only infra step (preflight, intake, hasher, reads, scans, gates, `pr_state` view and logs)                                       | Write, Edit, NotebookEdit       |
| `max:builder`         | `scope-and-plan` (the plan doc), `fleet-test-writer`, `fleet-coder`                                                                                                                                                                           | NotebookEdit                    |
| `max:infra-writer`    | `fleet-pr-opener` (gh, its body file) and every infra write step (workspace, run lock, build dirs, format, plan commit, chunk writers, state and freeze refs, held-out store, commit, push, PR state changes, re-plan, test DB, comment post) | Edit, NotebookEdit              |
| `max:yaadgaar-writer` | `infra:yaadgaar-writeback`                                                                                                                                                                                                                    | Bash, Write, Edit, NotebookEdit |
| `max:relay`           | 9.0.18: the pure read-only program relays (`SLIM_LABELS`: hasher, PATH check, hash diff, run-state read, policy, gate tool census); allow list Bash, Read, StructuredOutput                                                                   | Write, Edit, NotebookEdit       |

Each type also denies the mutating yadgar and yaadgaar MCP tools (the yaadgaar writer keeps
`mcp__yaadgaar__edit_task`). Dropping CLAUDE.md also drops the user's safety rules, so each agent
file's body (its system prompt) carries them word for word, between the `max-safety-rules`
markers: No Terraform (with its CI auto-plan and pre-commit exemptions), No `tf-local-*` Container
Exec, Apply / Import (Shared Infra), 1Password MCP Is Read-Only, Branch First, Merging by Repo Owner,
No Hook Bypass and No Co-Author Attribution. `tests/v840_agent_types.test.mjs` pins the block's
sha256 and, where `~/.claude/agent-instructions.md` exists, its bytes against those sections.

**Slim relays (9.0.18, yaadgaar #257).** On Claude Code 2.1.346 a `max:judge` relay got 175 tool schemas inline (about
140k tokens a call) and a `max:infra-writer` relay about 80k. A pure read-only program relay runs the command its prompt
gives and copies the JSON, so `relayT` runs it as `max:relay`: a `tools:` allow list (Bash, Read, StructuredOutput) over the
judge's deny list, so it holds no privilege the judge or the infra writer lacks. No call site names the type; every
gate, digest, args check and stop of the step is unchanged. The Claude Code docs leave open whether a `tools:` allow
list keeps StructuredOutput and cuts the schema tokens, and whether `omitClaudeMd` then takes effect. So a slim relay
that returns null, no object or a schema miss, or throws, runs once more on its own type with the same prompt, label
and model (gate line `slim-fallback: <label> ...`). An engine stop raised inside the slim call (the gitdir integrity
stop, any halt) and a throw once the token budget is spent end the run as before: never a fallback. The caller's digest and args checks run on that answer as on any
relay; no digest retry is spent. A valid answer, status failed too, is never a fallback. The fallback counts as the
step's own retry does (a PATH re-check outside the agent cap, any other, the census too, one capped agent, skipped at
the cap with no stop). There is no fallback while a safety stop is pending, and never for a write step: the write
relays (build dir reset, purge, freeze ref, format) stay on `max:infra-writer`, since their first attempt may have
written. The first fallback turns slim relays off for the rest of the run. Off switches:
`args.slim_relays: false` (one run, from the first agent; gate line `slim relays off`) and `SLIM_RELAYS` in the
source (the shipped default).

Not defended:

- managed policy files: `omitClaudeMd` does not drop the managed (enterprise) CLAUDE.md and
  settings; they still load for every agent;
- the target repo's own CLAUDE.md: an agent's cwd is the session's cwd, not the target repo, and
  no test or canary shows whether a CLAUDE.md inside the target repo reaches an agent that reads
  files there (untested);
- the copied safety rules can drift from the user's global rules: the sha256 pin catches a change
  to the copy, and the byte check catches a change to the source only on a machine that has it;

- a hostile agent with a shell: it can run anything the user can, outside the worktree too;
- in-environment exec vectors: git filter drivers that act during the hasher's own `git add`,
  interpreter flag clusters (for example `-xc` in a hook entry), nested git config includes,
  the transport git config left unfrozen for resume (for example `credential.helper=!<command>`,
  `core.sshCommand`), virtualenv and `node_modules` internals beyond the startup hooks, and
  anything else that runs code without changing a frozen key;
- a forged sealed plan ref (7.4.0, #69, Max ruled: no HMAC): a sealed plan ref
  (`refs/fleet/<task>/plan`) is self-hashed, so any role with a shell can forge one, in another
  task's namespace too. Roles are inside the trust boundary (ADR-1152), and no key can sit outside
  a role's read scope. The sealed `kind:ref` check blocks only accidental cross-task branch
  adoption;
- the run lock (8.0.1, #76): it stops a second session on the same task by accident. A role with
  a shell can delete or rewrite `<git-common-dir>/fleet/locks/<task_id>.json`;
- held-out examples (8.0.0, ADR-1152; 8.2.0, #78, Max ruled: accept and document): the examples
  are NOT secret from the role agents. Every role agent (the coder, the test writers, the judges)
  has Bash as the same uid with the real HOME and XDG dirs, so it can read the store
  (`~/.config/fleet/held-out`) itself. The text is also on disk outside the store: in the Workflow
  journals (`~/.claude/projects/<project>/<session>/subagents/workflows/wf_*/journal.jsonl`, mode
  0644, the planner's result) and in the agent transcripts under `~/.claude/projects` (the held-out
  runner's `show` output, the store write's chunks), from the first code round on. The held-out
  gate stops only an agent that does not go looking. The fix that would close this, a sandbox
  around each role agent's own Bash that hides `~/.config/fleet` and `~/.claude/projects`, is not
  done. Encrypting the store or moving it to another uid would not close it (the key or the text is
  in the transcripts too). Since 8.1.0 the code under test cannot read the store or keep the
  examples in the gate runs (the sandbox below); the role agents' own test runs are not sandboxed.
  The fleet itself never forwards an example (sentinel tests);
- coverage and mutation (8.0.0): advisory to the code judge. Code under test runs in the same
  process as the coverage tracer, so it can still tamper with the tracer or with the data file
  during the `coverage run` step (see the sandbox below for what 8.1.0 closes).

**The gate sandbox (8.1.0, #75, ADR-1319).** The held-out runner (`scratch_copy.py sandbox-run`),
the coverage gate (`cover_diff.py`) and the mutation gate (`mutants.py`) run every test process
through `sandbox.py`, a bubblewrap (`bwrap`) sandbox. Each caller pins the sha256 of `sandbox.py`.

- Flags: `--unshare-all` (network included), `--die-with-parent`, `--new-session`, `--ro-bind / /`,
  a new `/dev` and `/proc`, and a tmpfs `/tmp`.
- Hidden (tmpfs): `/run` and a real `/var/run` (`--unshare-net` does not cover path-based unix
  sockets: podman, docker, D-Bus, gpg and ssh agents), `$HOME`, `$XDG_CONFIG_HOME` (the held-out
  store), `$XDG_CACHE_HOME`, `$XDG_DATA_HOME`, `$XDG_RUNTIME_DIR` (also when it is outside `/run`),
  `~/.ssh`, `~/.gnupg`, the worktree, its fleet root and the main checkout with its git dir. From
  `/run` only `/run/current-system` (a symlink) and `/run/wrappers` (read-only) come back, by exact
  path, for NixOS binaries. Also hidden: a real `/var/tmp` (a channel from the host's unsandboxed
  runs into the sandbox) and every `/nix/var/nix/*-socket` dir or one that holds a socket (the nix
  daemon writes the host store and fetches URLs). `/nix/var` itself stays, because the profiles
  resolve through it. `NIX_REMOTE=local` is set; with the daemon socket hidden, every `NIX_REMOTE`
  value fails on the read-only store.
- Hidden since 8.2.0 (#80): the whole roots `/var`, `/srv`, `/opt`, `/mnt`, `/media`, `/root` and
  `/home` (real dirs, never a symlink), so every socket, database and container store under them.
  Only a PATH or toolchain dir that passes the bind-back rules below comes back, by its real path;
  nothing else under them does. `/etc`, `/usr`, `/nix/var` (its socket dirs hidden) and `/sys` stay
  visible. Before each run `sandbox.py` walks `/etc` and `/nix/var` for unix sockets (hidden dirs and
  `/nix/store` not walked; at most 50,000 entries and 3 s) and joins them with the kernel's list,
  `/proc/net/unix`. Each socket the child could reach is masked by its real path: a tmpfs over its dir
  when that dir holds only sockets, is not top-level and holds no dir bound back; otherwise `/dev/null`
  is bound over it. A walk error (a dir this uid can enter but not list), a cap hit or an unreadable
  list refuses the run: "sandbox unavailable: socket walk ..." or "socket list ...".
- Writable, fresh in each run (`--tmp-overlay`, nothing reaches the host): the copy, and the env's
  private dirs (`HOME`, `TMPDIR`, `XDG_*`, the build and uv dirs) under `<root>/scratch/build` or
  `uv-cache`. Written through (`--bind`): the coverage data dir in the `coverage run` step and the
  report dir in the `coverage json` step, nothing else.
- Read-only again: a PATH dir that a tmpfs hides, only when its real path is outside every hidden
  dir and holds none (a profile link such as `~/.nix-profile/bin` comes back as its `/nix/store`
  dir). A PATH entry that is `$HOME`, holds a hidden dir or the store, or lies under a hidden dir
  (`~/.local/bin`, say) is dropped; when the command is then not found (exit 127), the run's
  output names the dropped dirs. The allowlist: the toolchain dirs `~/.local/share/uv/python`,
  `~/.rustup`, `~/.cargo/bin`, `~/.cargo/registry` and `~/go/pkg/mod` (no credential file in any
  of them) and the interpreter's prefix, none of which may hold a hidden dir. And the copy's git dir
  (the held-out and coverage copies are git worktrees, so the repo's objects are readable; the
  mutation copy has no `.git`). Since 8.2.0 (#80) `refs/fleet`, `logs/refs/fleet` and every
  `worktrees/<x>` other than the copy's own are a tmpfs again inside that git dir.
- The test database: a podman MariaDB on `127.0.0.1:<port>` is outside the sandbox's network.
  For each `*_TEST_DSN` value `mysql://...@127.0.0.1:<port>/...` in the env, `sandbox.py` relays
  that one port: a host thread listens on a unix socket in a private dir and connects to
  `127.0.0.1:<port>`, and a launcher in the sandbox listens on `127.0.0.1:<port>` and forwards to
  the socket, bound read-only at `/tmp/.fleet-db` (the only host socket in the sandbox). No other
  port and no other host is reachable. The relay dir on the host is mode 0700 (8.2.0, #80).
- Fail closed: no `bwrap` on the agent PATH (never the env PATH), a `bwrap` whose real path is not
  under `/nix/store` and not root-owned with root-owned, not group- or other-writable dirs above it
  (8.2.0, #80; the tests name their pass-through fake in `FLEET_SANDBOX_TEST_BWRAP`, and whoever sets
  that env already chooses the PATH), a socket walk or list that fails, a failed self-check (the same
  mounts running `python3 -I -S -c ''`), a mount that fails or a `sandbox.py` off its pin gives
  `not_run` "sandbox unavailable: ..." for coverage and mutation, and `store: "sandbox"` (held_out
  `not_run`) for the held-out runner. No test process runs unsandboxed. After an earlier round
  ran, the gates' existing rule stops the run instead.

Closed in 8.1.0 (each has a fixture in `v810_sandbox`):

1. Base re-run poisoning (ADR-1318): the base re-run runs in a new sandbox, so HOME, `/tmp` and
   the private dirs are fresh, and the test database is dropped and created again first: the
   DSN's own database, the `<db>_*` databases its user sees, and each database that was not there
   before the tree run (a list taken before the gate's first test run: a `test_db_prefix`
   database the tree run made). A `fleet_*` database of another role and a prefix database that
   was there before stay (the role users share the repo's `test_db_prefix` grants in one
   container). It uses `mariadb` or `mysql` from the agent PATH, with the password in `MYSQL_PWD`.
   No client, a DSN with no database, no list from before the tree run, or a failed reset: "tree
   red, base not re-run", which stops at `gates`.
2. Coverage launcher and report tampering: the `python -m pytest` shape uses an inline
   `python3 -I -c` launcher, no file. The rcfile is read-only, the data dir is writable in the run
   step only, the report dir in the json step only, and the work dir is not visible in the plain
   runs. The PID namespace kills a `setsid` daemon when its step ends.
3. Mutation detection against the worktree: the worktree, the main checkout and the git dir are
   not visible, and each mutant run gets a fresh overlay of the copy, so no run leaves state for
   the next.

The placebo mutant (8.3.4, yaadgaar `#79`, flag-only). A source that fails whenever its own bytes
change (it hashes its own file, say) makes every mutant count as killed. After the green baseline,
`mutants.py` appends one comment line with a random token to every file it will mutate and runs the
suite once, with the bound and deadline of a mutant run. Every file is put back in a `finally` block
before any result. The suite must stay green: a red placebo run, or one past the bound, gives
`not_run` "placebo mutant killed: ..." and no mutant runs. The gate is then listed in
`gates_not_run` and flags the PR. It is not a new stop (a flaky or byte-sensitive suite gives the
same result); the existing rule of ADR-1318 still stops a later round that gives `not_run` after
findings. A deadline hit in the placebo run is `partial`, as for a mutant run.

What is left (accepted residuals):

- Other world-readable host paths stay readable (`/` is bound read-only), and so do host unix
  sockets outside `/run`, `/tmp`, `/var/tmp`, `$HOME` and the nix socket dirs.
- The held-out store is still readable by the unsandboxed role test runs: the coder's and the
  judges' own runs (`scratch_copy.py run`), and by any role agent with a shell, which can also read
  the examples in the Workflow journals and transcripts (see the held-out bullet above; #78).
- In-process tampering: the tests share the tracer's process and its data dir in the
  `coverage run` step, and a test process can fake its own verdict (exit code, output). Code that
  the interpreter loads at start (a venv's `.pth` files, fresh per run but from the tree's own
  install) runs too. On a plan-approved `uv run` test_cmd the judged tree's uv.lock and
  pyproject.toml decide which coverage runs, and the coder writes both. On the uv coverage tier
  (8.9.7) with a bare pytest or `python -m pytest` test_cmd, coverage comes from a venv that
  cover_diff fills outside the sandbox from the plan base's pyproject.toml and lock (a `uv sync`
  with `--frozen`, `--no-install-project`, `--no-build`, every extra and group: wheels only; uv
  from the agent PATH with no worktree or scratch entry; no inherited uv, virtualenv or python env
  var) and runs offline with `--no-sync`. uv walks up from that dir to find a workspace root, so
  the prefill counts only when uv's `--verbose` log shows that the base project was its own root
  (else not_run). The judged lock is checked only for an accident (it must still pin coverage from
  PyPI); that check does not pick the coverage that runs. The
  held-out and coverage verdicts stay in-process by design (ADR-1152, ADR-1325, ADR-1365): a
  sandbox limits what the tests touch, not what they report. Mutation has a placebo
  control (above); a source that hashes its AST or `__code__` rather than its bytes still passes the
  placebo. The code judge's step 9 lists the tamper signatures as advisory findings (`os._exit`,
  the `coverage` API, `sys.settrace`, a module that hashes its own `__file__`, `atexit` exit codes).
  Since 8.9.12 (yaadgaar `#120`) it also lists coverage-tool changes in the whole diff: the
  `uv.lock` entry for coverage, `[tool.uv.sources]` or a uv index setting, a `coverage` console
  script or entry point, an added `coverage` module, package or `.pth`, a `sitecustomize` or
  `usercustomize` file, any `*.pth`, and a `.venv` directory or `pyvenv.cfg` in the change. With no evidence that
  it changes a verdict, a signature is not a routed finding, so it does not stop the run. Since
  8.9.17 (yaadgaar `#133`) it goes in the judge's required `advisories` field, one
  `{path, hunk, signature}` entry per hit: `signature` is an id from a fixed enum, `hunk` an
  `@@ -a,b +c,d @@` header or `added path`. Only a non-array is contract drift. The workflow keeps
  the first 20 entries of the committed approve whose id is in the enum and whose path (as given,
  else unquoted if git quoted it) is a changed path or a directory a changed path lies under. It writes them
  into the PR's script-written test block as "Advisory flags" lines (`<path>` `<@@ range>` —
  `<id>`), with characters a PR body cannot show as `?` and no free judge text; each drop or change
  is a gate line. The run result also carries every judge round's list (`judge_advisories`,
  rendered the same way), and its `memory_notes` show control, format and bidi characters as `?`
  (2,000 code points per note at most).
  pr-review sees these lines and judges them against the diff, never as PR-body claims. The scope fence (step 7) and the
  frozen-input check (step 1) still make an unplanned change of this kind a `code` finding. No
  script looks for the signatures in the diff.
- The git common dir is bound read-only for the held-out and coverage copies, so the repo's
  objects (other branches, the plan base) and `packed-refs` (a packed `refs/fleet/*` id among them)
  are readable. Since 8.2.0 the loose `refs/fleet` and the other worktrees' admin dirs are not. No
  held-out text is ever committed, so this is low.
- Unix sockets in the visible top-level dirs that are not walked (`/usr`, `/boot`, `/lib*`, `/bin`
  and the like; few or none exist on NixOS) are reachable, unless `/proc/net/unix` lists them. A
  socket created after the walk and the list are read is reachable too, unless it is in a dir that
  got a tmpfs. The design that would close both, an allowlist root (hide every top-level dir that is
  not on an explicit list), is not built. Max accepted this residual on 2026-11-18.
- The terraform PATH guard (`scratch_copy.py`'s `guard-*` dir and the mutation gate's
  `mut-guard-*` dir) is not in the sandbox: its dir is under the hidden scratch root. This is
  harmless: with no network and no credentials, a terraform-family program in the sandbox reaches
  nothing.

With no network, a test run that needs to download
(`uv run` with a cold cache) fails, and the gate reports a red baseline. The overlays also mean a
uv venv is built again in each run.

The security scan (8.0.0, ADR-1315) runs semgrep and gitleaks only in the audit-lab image pinned by
digest, with the network off, a read-only root, no capabilities, the host uid and read-only
mounts. The rules are offline: the plugin's pinned file and the repo's rules from the plan base
(`--metrics=off`, no registry). There is no host fallback: host semgrep and gitleaks are never
used, and the image's IaC scanners are never invoked. The image is about 9.5 GB. A cold pull can
take longer than the preflight's 480 s pull bound: then that run's census marks the image missing and the
security gate runs its always-on checks only (`partial`, listed in `gates_not_run`). A later run's
preflight pulls again and finishes the pull. To avoid that, pull `AUDIT_IMAGE` once by hand.

#### IaC tooling: Max's hard rules and the PATH shims (3.1.0)

Max ruled on 2026-11-09: the fleet may work on terraform and other IaC code like any other code.
What keeps IaC tooling (terraform, tofu, tfp, terragrunt, digger, atlantis) from running is not a text scan
in this workflow but four layers outside and inside it:

1. **Max's hard rules** (no terraform by any mechanism, no tf-local-plan container exec), which
   every role inherits.
2. **settings.json denies** on those commands.
3. **Agent PATH shims** that nix installs for terraform, tofu, tfp, terragrunt, digger and atlantis, and for
   docker/podman exec into tf-local-plan containers: on the agent PATH the tool names reach a shim
   that refuses.
4. **The hook gate** (below): a change to anything the repo's hooks or CI run needs its own PR
   and Max's confirmation, so a role cannot make a hook run IaC tooling at the commit or the push.

ADR-1152 still frames the rest: the fleet's gates defend against reward hacking, not a hostile
agent with a shell.

**The PATH check (preflight, plan and build mode).** The preflight step runs one embedded program
(`PATH_CHECK_PY`, `python3 -I`, resource caps). It resolves terraform, tofu, tfp, terragrunt,
digger and atlantis on the agent's PATH. A name that resolves is a shim only when its real path is under
`/nix/store/` (which no role can write) and its first 64 KiB hold the marker
`fleet-agent-shim: hard-rules` (the constant `FLEET_SHIM_MARKER`). A name that resolves to
anything else stops the run before any other step, with `needs_human`, `stop_gate: "iac"` and
"terraform tooling on PATH is not shimmed; install the agent PATH shims (nix) before using the
fleet". No name resolving at all passes. The program gets the repo as its argument and reads the raw
agent PATH: an empty or relative PATH entry (the agent's shell would resolve it against the
worktree) and an entry inside the repo (the fleet worktree, the scratch dir, a role's own `bin/`)
stop the run too ("PATH has entries the agent shell resolves differently"). A missing or tampered
result (no `path_check`, a wrong digest, tool keys other than exactly those six names, an entry
whose `path` is not absolute or whose `shim` is not a boolean, or a program argument other than
the repo) gets one standalone check on a fresh agent one model tier up
(`infra:path-check:preflight:relay-retry`, 8.3.3); a second such result stops the same way. A found entry passes only with `shim` exactly `true`. Every embedded
program also gives its children a PATH without empty or relative entries, and the fixer gives
pre-commit and its hooks one without the worktree's and the scratch dir's entries. The program spells the names in pieces, because
the agent's Bash guard blocks them.

**The PATH re-checks (3.1.1).** `~/.local/bin` is writable and early on PATH, so a tool planted
after preflight would pass. The same program therefore runs again (`infra:path-check:<site>`)
right before every step that runs repo code: `format-plan`, `plan-audit` (3.1.2: the audit runs
the planner's `test_cmd` in a scratch worktree) and `commit-plan` in plan mode (and their
`:replan` and `:audit-fix` forms), the intent judge under `confirm: "auto"` (`intent`,
`intent:rerun`), and in build mode the test writers, the test fixers and the test judge of
each test round, then the coder, the code fixers, the code judge and the commit of each code round,
each push, and the review of each review round and its gate sweep (`pr-review:v<k>`,
`sweep:v<k>`, 3.1.2: both run repo tests after the push). Each re-check passes the program a token of its own (a counter, the run nonce and
the site) after the repo; the program echoes it in `args`. The script accepts a result only when
`args` is exactly `[repo, token]`, so the preflight's result, another site's result or a result
recorded in an earlier run never passes. Two re-checks at the same site get different tokens
(the counter). A failed, missing or tampered re-check, a not-ok status next to a clean output, a
path problem or an unshimmed tool stops with `needs_human`, `stop_gate: "iac"` and the
site's label, before the guarded step runs. The re-checks count in `agents` but not against the
agent cap: the cap refuses exactly the runs it refused in 3.1.0. Not re-checked: the
`check_cmd` scripts.

**One agent for a reset and its re-check (8.0.0, #62).** Where a step's build dirs are emptied
right before it (the test writers, the test judge, the coder, the code judge, the commit, each
push, pr-review and the sweep, and a drift retry with build keys), the reset agent
`infra:build-reset:<step>` runs `path_check.py` with that step's token as its second command and
relays the output in its `path_check` slot; no `infra:path-check:<step>` follows. The checks are
the same: an unshimmed tool or a path problem in a valid relay stops at `iac` with the reset's
label, before the step. A slot that is missing, null or not the program's output for that
`[repo, token]` gets one standalone check on sonnet (`infra:path-check:<step>:relay-retry`), then
stops. A failed reset or a reset relay off its digest or args still stops with "the build dirs
were not emptied". The reset agent is not the read-only judge agent (it deletes the build dirs);
the digest and the token carry the check. A happy build makes 7 fewer calls (68 -> 61); the
agent cap is unchanged, because the cap counted neither the reset nor the re-check. The coder's
role_file re-ask reset (`fleet-coder:r<m>:drift`) now checks the PATH too.

**One agent for the surface reads (8.0.0, #62).** Plan mode runs `hook_surface.py`,
`ruleset_surface.py` and `pr_convention.py` in one read-only agent, `infra:surfaces:plan` (sonnet,
`max:judge`), each relayed in its own slot. After a code-judge approve, `infra:surfaces:r<n>`
runs `hook_surface.py`, `ruleset_surface.py` (only in the first approving round of a plan ref that
seals no ruleset surface) and `changed_defs.py` (when the ref has `changed_symbols`). The script
checks each slot at the point where it checked that program's own step, in the same order: in the
build the hook surface, then the obligations gate (an unmet obligation still routes to fix_code
before the ruleset or changed-definitions slot is read), then the ruleset surface, the hook gate
and the caller check. Each program's error branch is unchanged: a `hook_surface` or
`ruleset_surface` error stops at `hooks`, also when the agent marks the step failed for it (a
relay with its digest and args). A slot with no relay halts as the step did; a not-ok status that
no slot explains halts after the last check. The digest and args retry stays per program
(`changed_defs` had none and has none). A plan run makes 2 fewer calls (22 -> 20) but only 1 fewer
capped agent (17 -> 16): `infra:pr-convention:plan` matched the PR-tail pattern (`infra:pr-`) and
was never capped, while the convention read now runs in a capped agent. An approving code round
makes 1 fewer call and capped agent (2 in the first round of a ref that seals no ruleset surface).
The update-branch reads (`infra:hook-surface:u1`,
`:u1:pb`, `:u1:d`, `infra:ruleset-surface:u1`) keep their own steps.

**Resume replays re-checks.** A `resumeFromRunId` call with the same args (the same `run_nonce`)
gets the same re-check prompts, so the runtime replays the earlier re-check results, the same as
every other infra check. A tool planted since then is not seen. Never resume with the same args:
call the workflow again with a new `run_nonce`, and build mode continues from its run-state ref.

**Accepted residual (ADR-1172; no content scan stands in for it).** The PATH check and the shims
do not stop a hook's or a test's call by absolute path to a real binary
(for example `/opt/terraform/bin/terraform`, or a binary a test downloads), nor a container image
built to run terraform. Max's hard rules and the settings.json denies are the controls there.

**IaC paths are fleet work (ADR-1172).** The scope fence no longer refuses IaC files or
Kubernetes and Helm manifests; it refuses provider plugin directories and still refuses `.github/`, the hook-manager and CI paths,
rulesets and secret-like paths.

**The IaC push gate (ADR-1172 and ADR-1175).** Terraform diffs never push
automatically; the fleet stops and hands the push to Max. Content checks are hints only. Before
every push, `infra:tf-gate:push` runs `TF_GATE_PY` (`python3 -I`, caps) on the PR diff. Its base
comes from origin itself (`git ls-remote`, then a fetch of that sha when the repo lacks it), never
from the local origin ref; either failing stops the run. The URL is origin's configured URL sealed
in the plan ref (https or `git@host:` only). Since 3.1.1 the workspace step reads it with
`REMOTE_URL_PY` (`python3 -I`, caps; `git config --get remote.origin.url`, before any `insteadOf`)
and relays `remote_url_check` `{url, args, digest}`; the script recomputes the digest and checks the
args, at plan time for the seal and at build time for the comparison. An unusable relay leaves the
URL empty, which stops an IaC diff at `iac`; the network reads run in a bare scratch repo with
command-line overrides, so no repo config (`sshCommand`, `uploadpack`, `insteadOf`, helpers) reaches
them. No sealed URL, or a URL changed since the plan, stops at `iac`. Residual (ADR-1152): edits to
the user's global git config or environment.
When the diff touches any IaC file (`*.tf`, `*.tofu`, `*.tf.json`, `*.tofu.json`, `*.tfvars`, `*.tfvars.json`, `*.tofuvars`,
`*.tofuvars.json`, any `*.hcl` or `*.hcl.json` (the lock file and the grunt configs included), `*.tfbackend`,
`.terraform-version`, `.opentofu-version`, `.tofu-version`, `atlantis.y*ml`, `digger.y*ml`, a
terraform CLI config file, anything under `.spacelift/`, or a path with a `.terraform`, `terraform.d` or
`.terraform.d` segment; names match in any case), the run stops before the push in every
confirm mode with `needs_human`, `stop_gate: "iac-push"`. The message gives the branch, the commit
sha, the IaC files, the push command for Max, and the content findings under "hints (not a
security check)". The orchestrator files (`atlantis.y*ml`, `digger.y*ml`, `.spacelift/`) get
"orchestrator config change" and the version files "IaC tool version file change" (3.1.1); the
text scan's hints are for the other IaC files. The fleet never pushes an IaC diff. After Max pushes it himself, a build run of the same
`plan_ref` reads origin's branch head (`REMOTE_HEAD_PY`, `git ls-remote`) and goes on to the PR,
the review and the write-back without a push, only when the head is exactly the approved sha; any
other remote state stops at `iac-push`. An IaC path in the fleet scan's PR diff that the relay does
not list stops with `stop_gate: "iac"`. Three checks stop with `stop_gate: "iac"`: a provider plugin directory segment
(the scope fence refuses it too), a symlink at an IaC path or into a plugin directory, and a change
to code that existing IaC runs at plan time (a non-IaC file in an exec stack's directory, or a file
an exec stack names as a literal in `program`, `command` or `file(...)`). Residual: an exec
reference that is not a literal and points outside the stack directory.

#### Hook changes: their own PR, with Max (3.1.0)

The hook surface is every hook-manager and CI path, in any case (`.pre-commit-config.yaml`,
`.pre-commit-hooks.yaml`, `.github/**`, `.gitea/**`, `.forgejo/**`, `.woodpecker*`,
`.circleci/**`, `.gitlab-ci.yml`, `.gitlab/**`, `Jenkinsfile`, `.buildkite/**`,
`azure-pipelines.yml`, `bitbucket-pipelines.yml`, `.husky/**`, `.githooks/**`, `lefthook*.yml`,
`.lefthook*`, `atlantis.y*ml`), plus what the read-only program `HOOK_SURFACE_PY` finds with the fixer's isolated
PyYAML loader: every file a hook `entry` or `args` names (a `--flag=value` only when the value is
an executable script), `-m` modules and their `__main__.py`, every Makefile and `*.mk` for a hook
that runs `make`, the in-repo target of a surface symlink, one level of what the hook scripts load
(repo-local Python imports; shell `source`/`.`; scripts they run directly; a Python script that
does not parse puts its directory in the surface), the scripts CI and hook-manager files name
(`.github/actions`, husky, githooks, lefthook, the hooks dir, `package.json` scripts; one that does
not parse refuses) and the `core.hooksPath` directory. `Makefile`, `package.json` and
`pyproject.toml` alone are not surface: they are task runners every version bump touches. The plan
scope (files, obligation files, criterion test files, mapped callers) is checked before the audit
and the approved diff right before the commit. Touching the surface and anything else stops
with "hook changes must be a separate PR (Max's rule)"; touching only the surface stops with "hook
change needs Max's confirmation". Both are `needs_human`, `stop_gate: "hooks"`, in every confirm
mode. A surface that cannot be computed refuses.

**Rulesets (6.0.0).** The read-only program `ruleset_surface.py` adds what org and repo rulesets
run: a required workflow (a `workflows` rule) hosted in this repo, read from
`rules/branches/<default>` and, for an organization owner, from `orgs/<owner>/rulesets`; the
`uses:` references into this repo of a required workflow hosted elsewhere; and, computed locally
every run, each directory a tracked `.github/workflows/*` file names by self-reference
(`uses: ./<dir>`, `uses: <owner>/<repo>/<dir>@...`). Org rulesets need the `admin:org` scope: a
404, or a 403 / 5xx without that scope, is reported (a gate warning and an `org-rulesets` line in
`gates_not_run`, which the PR body states) and the rest still applies; a 403 / 5xx with the scope
refuses. The plan-time result is sealed in the plan ref and checked again on the approved diff.

**Resource caps (3.1.0).** Every embedded Python program sets `RLIMIT_AS` 1 GiB and `RLIMIT_CPU`
300 s before anything else, and tunes git's children to stay inside them; the repo's own hooks
that the fixer runs get the limits lifted back. A git network call (fetch, push, ls-remote) and
the credential helper it starts get them lifted back too (7.4.0); local git keeps them. The YAML loaders (60 s, 1 GiB) read at most
256 KiB of config, emit only string values (`args` a list of strings) and stop past 1 MiB of
output, so an alias bomb ("billion laughs") is refused, not expanded.

Every `git worktree add` the fleet runs uses `-c core.hooksPath=/dev/null`, so no `post-checkout`
hook runs in a fleet worktree. The scope-and-plan role page creates the planner's own probe worktree;
the script does not create it.

### Known limits

- Node build leftovers (7.4.0, #17, Max ruled: keep strict): `.next/`, `tsconfig.tsbuildinfo`,
  the coverage dir and `.eslintcache` in the worktree stop the hash check, as any other changed
  file does. Set them outside the worktree in the repo's config. The `TURBO_CACHE_DIR`,
  `MYPY_CACHE_DIR` and `COVERAGE_FILE` rows of `BUILD_ENV_ROWS` are not verified on the real tools.
- One fleet run per worktree at a time (7.4.0, #18): a second run's build reset deletes the first
  run's build dirs. A drift retry empties only the retried role's own build dir.
- The uv coverage prefill (8.9.7) syncs every extra and dependency group with `--no-build`. A
  package with no wheel (sdist only) in any extra or group, docs or lint among them, gives the
  coverage gate not_run, and so do extras or groups the base declares to conflict (uv: "Groups x
  and y are incompatible with the conflicts"). A uv whose `--verbose` log words the workspace
  decision differently from uv 0.13 gives not_run too (fail closed). A refused or failed prefill
  deletes the gate uv cache and venv.
- Private or authenticated package index (yaadgaar `#190` residual 1b, no code change): the host
  uv prefill (coverage and mutation gates, on the uv tier and on a `uv run` test_cmd) drops every
  uv environment variable on purpose, the index credentials included, so that no credential
  reaches it.
  With such an index its sync fails, deletes the gate uv cache and venv (also one the test judge
  or the frozen-resume warm filled with credentials), and the gate gives `not_run`, on a full run
  too. It never gives a pass.

### Frozen set

The hasher freezes every criterion test file, plus:

- runner config, whole files, found by walking the filesystem (so an ignore rule cannot hide
  one): `conftest.py`, `pytest.ini`, `.pytest.ini`, `pytest.toml`, `tox.ini`, `setup.cfg`,
  `noxfile.py`, `sitecustomize.py`, `usercustomize.py`, `jest.config.*`, `vitest.config.*`,
  `vitest.workspace*`, `karma.conf.*`, `.mocharc*`, `.babelrc*`, `babel.config.*`, and `*.pth` at
  the repo root. The walk skips `.git`, `.claude/worktrees`, `node_modules`, `.venv`, `venv`, `.tox`
  and `.nox`. It also skips the tool cache dirs `__pycache__`, `.mypy_cache`, `.pytest_cache`,
  `.ruff_cache`, `.import_linter_cache` and `.hypothesis`, but only when git ignores them (by an
  outside rule or their own `*` `.gitignore`). A skipped cache dir is still scanned: runner config,
  a `pyproject.toml` or a `package.json` inside one is suspicious;
- symlinks: every symlink the walk meets, file or directory, outside the skipped dirs, under key
  `symlink:<path>` with its `readlink` target as the value. Links are never followed, so adding or
  retargeting a link (for example a linked directory holding a `conftest.py`) is a change;
- ignore rules: every `.gitignore` git reads, that is every one `git ls-files -z --cached --others
--exclude-standard -- ':(glob)**/.gitignore' .gitignore` lists, plus every walked one whose
  directory no outside rule ignores (so a `.gitignore` that ignores itself still counts). A
  `.gitignore` inside an ignored dir is not frozen: git never reads it, and tools rewrite them on
  every commit (`.ruff_cache/.gitignore`). Also frozen: the worktree's `info/exclude` (key
  `git:info/exclude`, resolved with `git rev-parse --git-path`) and the global
  `core.excludesFile` (key `git:core.excludesFile`). Editing an ignore rule is a change;
- the hook surface: the whole `.pre-commit-config.yaml` (anywhere), `git:core.hooksPath` (its
  value, `UNSET` when not set) and every file under the hooks dir git uses (`git:hooks/<file>`).
  For each `repo: local` hook of the root config, the `entry` and every `args` item are
  shell-split; `-m <mod>` resolves to `<mod>.py` or `<mod>/__init__.py`. A launcher as the first
  word (`uv`, `uvx`, `poetry`, `pipx`, `npx`, `pnpm`, `yarn`, `npm`, `hatch`, `pdm`) and its
  subcommand words (`run`, `exec`, `--`) are accepted, and resolving goes on from the next token.
  When any local hook uses a launcher, the script tables are frozen as sections:
  `package.json#scripts`, `pyproject.toml#project.scripts`, `#tool.poetry.scripts`,
  `#tool.pdm.scripts` and `#tool.hatch.envs.*.scripts`. `npm|pnpm|yarn run <name>` needs `<name>`
  in `package.json` `scripts`; `npx`/`uvx`/`pnpm exec <tool>` needs the tool in `node_modules/.bin`
  or `.venv/bin` inside the repo, or declared in `devDependencies` or a pyproject dependency table
  (a PATH lookup alone is not enough). The words after such a script or tool are its arguments:
  repo files among them are frozen, other words are accepted. The whole dir tree of
  every repo file named this way is frozen (tracked and untracked-not-ignored). A `-c` payload, or
  a token that is neither a repo file nor a binary on PATH, is suspicious and stops the run
  ("unresolvable local hook <id>"): from 8.10.26 at `hasher:pre-writers`, before any test writer
  runs, and again at freeze. 8.10.26 (ADR-1763): an `sh -c '<payload>'` or `bash -c '<payload>'`
  hook (no other token, no `args`) resolves only when its entry and args are the same at HEAD,
  the payload parses under a fixed grammar (`;`, `&&`, `||`, `if`/`then`/`elif`/`else`/`fi`,
  `[`/`test` string and number tests, `echo`, `exit N`, `exec`, `name=$(git describe ...)` once at
  the top level,
  `>/dev/null` and `2>/dev/null`), and each command in it, `$(...)` included, passes the rules
  above. A variable is allowed only quoted, as a `[`/`test` string-test operand and as buf's
  `--against ".git#tag=$name"`; source, eval, other builtins, file tests, other command
  substitutions, pipes, other redirections, loops, functions, subshells, globs and backticks stop
  the run. `git describe` and `buf breaking|lint` are table
  subcommands: a buf pass freezes `buf.yaml`, `buf.work.yaml`, `buf.lock` and `buf.gen.yaml`
  (MISSING when absent; from 8.10.35, #224, found by a walk of the worktree, git-ignored ones too) and refuses a buf config with `plugins` or `policies`; a hook that runs
  `git describe` or reads `.git#tag=` freezes every tag (`git:tagref:refs/tags/<name>`). The
  commit step runs these hooks, and G2 checked the hook ids at the plan commit, so the coder may
  not change them. 8.10.35 (yaadgaar #218): an interpreter word anywhere in a command (`python*`,
  `pypy*`, `node`, `nodejs`, `tsx`, `ts-node`, `deno`, `bun`, `perl`, `ruby`, `php`, `lua*`,
  `luajit`, `Rscript`, `osascript`, `awk`, `gawk`, `mawk`, `nawk` and the shells `sh`, `bash`,
  `zsh`, `dash`, `ksh`, `mksh`, `ash`, `fish`, in any case and with a version-like suffix such as
  `python3.13t` or `node20`; behind a wrapper such as `env` too; an argument
  that names a repo dir counts only after a wrapper word) runs only a repo file it names. Its flags up to that program are an allowlist per interpreter (python
  `-bBEIOPqRsSuv`, `-W<category without a dot>`, `-X`, `-m`; node `--no-warnings`,
  `--enable-source-maps` and a few trace and size flags; perl `-wWXTt`; ruby `-w`, `-W[012]`; php
  `-n`, `-q`, `-f <program>`; lua `-W`, `-E`; Rscript `--vanilla` and the other `--no-*` start
  flags; awk `-f <program>`, `-F`, `-v`; the shells `-euxv`, `-o <errexit|nounset|pipefail|xtrace|verbose|noglob>`,
  `--noprofile`, `--norc`, `--posix`). Any other flag stops the run in every form: exact (`-e`),
  attached (`-cX`, `-eX`), with `=` (`--eval=X`) and in a cluster (`-Bc`); module and include flags
  (perl `-M`/`-m`, ruby `-r`/`-I`, node `-r`/`--require`/`--import`) among them. The program (the
  first word after the flags, python's `-m` module, attached `-mX` too, or php/awk `-f <file>`)
  must be a repo file and is frozen; a bare interpreter, `-` (stdin) and a program text such as
  awk's `'{...}'` (even one that names a repo file) stop the run. Python `-X` takes only
  options that load no code from outside the freeze. A wrapper flag that carries a command string
  or moves the cwd stops the run: a wrapper's flags are an allowlist too (deny by default; only
  env `-i`/`-0`/`-u`, timeout `-v`/`-s`/`-k`/`--preserve-status`/`--foreground` and nice `-n`
  pass, long names exactly). env's `NAME=VALUE` operands, the wrappers that run a shell or move the
  root or cwd (watch, script, su, parallel, firejail, chroot, systemd-run) and a launcher's own
  flags (`uv run --with=...`) stop the run too. The words after the
  program are its own arguments. 8.10.37 (yaadgaar #229): every launcher word outside data is
  checked, wherever it stands (after a non-wrapper word or a repo script too). The tool word of a
  launcher that fetches a package (`npx`, `bunx`, `pnpx`, `uvx`, `pnpm dlx`, `yarn dlx`, and
  `npm`/`pnpm`/`yarn exec`) is a package name. `@<version>` passes only after `npx` and `pnpm
exec`, and only when that exact version is declared in `package.json` (an exact value, not a
  range) or `package-lock.json`; both files are then frozen. An `@npm:` alias, any other suffix and
  a version on a `uvx` tool word stop the run. The tool must be declared at every such position,
  `dlx` needs a declared exact version, and an archive, file, git or URL spec stops the run.
  8.10.38 (yaadgaar #223): every interpreter word of a command is checked, also after another
  interpreter's program. sed is an interpreter whose program text is code (its `e` command runs a
  shell command): only `-f <repo file>` or `--file=<repo file>` runs a sed program (`-nErsuz`,
  `-i`, `-l` and a few long flags pass), and an inline script (`-e`, `--expression`, the first
  operand) stops the run. sed, gdb, ghc and R read options after their operands too, so every
  later flag word is checked: up to `--` for sed and gdb, up to `--args` for R, and to the end
  for ghc and ghci. An interpreter's program word is no command-position script, behind a
  wrapper too. A program word that a name rule judges (`bin/python`)
  stays judged by it. These
  allow no flag and need a repo file as their program: ipython, pwsh, powershell, tclsh, wish,
  julia, elixir, erl, guile, racket, expect, ghc, ghci, runghc, runhaskell, gdb, qjs,
  micropython, xonsh, nu, csh and tcsh; jruby and truffleruby take ruby's flags, R takes
  Rscript's and `-f <program>`, and yash joins the POSIX shells. `make --eval`, `-E` (in a cluster
  too) and the prefixes `--ev` and `--eva` stop the run. nix-shell, runuser and sg stop the run;
  xvfb-run (`-a`) and fakeroot (`-u`) are wrappers with an allowlist. Python's `-m` module is
  resolved and frozen in a lenient hook too. A repo text file is judged by what runs it: a
  script whose shebang (after env, and env -S split) names a known non-shell interpreter
  directly is checked as that argv, so `#!/usr/bin/env -S node --require=x` stops the run; a
  relative interpreter path stops the run, and so does a backslash, a `$` or whitespace other
  than space and tab when env's own first word is exactly `-S...` (other env -S forms are not
  judged yet). Any
  other script at a command position (a shell, a wrapper or launcher runner, an unknown runner,
  no shebang) stops the run when it gets any argument: a hook config word after it, or the
  staged file names (`pass_filenames` not false). Its text is never read for what it forwards.
  The root names that start with `-` (index, and untracked files git does not ignore) are a git
  map key when there are any. A repo executable binary (ELF, Mach-O or PE) at a command position stops the run unless
  its name is an interpreter's, a wrapper's or a launcher's (then that name judges it). A shim's
  name takes a wider version suffix (`python3.12t`, `node-20`), and wrapper and launcher names
  are casefolded (`bin/Env`);
- git config exec vectors: `git config --local --list` (sorted, with values; `branch.*` is left
  out because the workflow's own push sets it, and the transport settings `remote.*`, `url.*`,
  `credential.*`, `http.*` and `core.sshCommand` because a human may fix them before a resumed
  run; none of them weakens a test or a gate), the worktree
  config when `extensions.worktreeConfig` is on, every `include.path`/`includeIf.*.path` target,
  every `.gitattributes` and `info/attributes`. So a coder cannot add an fsmonitor, a filter
  driver or an include. 8.10.37 (yaadgaar #220): `git status` and `git diff` in a hook run each
  submodule's `core.fsmonitor`, so every submodule git dir is frozen too: each gitlink's
  `<path>/.git` and every `.git` below the root (MISSING when absent), the git dir it names, and
  every git dir under `<common>/modules` and the worktree's own modules dir, nested ones too
  (config, `config.worktree`, include targets, `commondir` and its dir, `info/exclude`, `info/attributes`,
  hooks), plus `.gitmodules`. A symlink on any of these paths, and an include target outside the
  git dir or not a regular file, stops the run. The hasher's own git calls and the commit step run with
  `GIT_CONFIG_NOSYSTEM=1` and `-c core.fsmonitor=false`; the commit step also pins
  `-c core.hooksPath` to the frozen value (or git's default hooks dir);
- ignored files (map `ignored`): `git ls-files --others --ignored --exclude-standard`, minus the
  tool caches (`__pycache__`, `.pytest_cache`, `.hypothesis`, `.ruff_cache`, `.mypy_cache`,
  `.import_linter_cache`, `node_modules/.cache`) and build or coverage output: the dirs `build/`,
  `dist/`, `htmlcov/` and `.eggs/` at the top level only, and `coverage.xml`, `.coverage`,
  `.coverage.*` and `junit*.xml` at the repo root only. `*.egg-info` and `EGG-INFO` stay frozen
  anywhere (their `entry_points` can register pytest plugins); they and the venv startup-hook rule
  are checked before these exclusions. Inside `.venv`, `venv`, `.tox`,
  `.nox` and `node_modules` only `*.pth`, `sitecustomize.py`, `usercustomize.py`, `*.egg-link` and
  the `entry_points.txt` of a `*.dist-info` or `*.egg-info` dir count (an installed package can
  register a `pytest11` plugin that skips or passes tests). A new or
  changed ignored path after a writer round or a coder round is a violation ("ignored path
  written: <p>");
- sections, hashed under `<path>#<section>` after canonicalisation (sorted keys, compact JSON):
  `pyproject.toml#tool.pytest` (every `[tool.pytest.*]` table), `package.json#jest`,
  `package.json#vitest`, `package.json#mocha`, `package.json#scripts.test`. The rest of these files
  (dependencies) stays editable. A missing section hashes as `ABSENT`, so adding one is a change.

A greenfield repo's first `pyproject.toml` (7.4.0, #72): every `pyproject.toml` the coder adds is a
new frozen key, so the coder can never create it. The supported route: the plan lists
`pyproject.toml` in the `test_files` of the criterion whose tests need its pytest config, that
criterion's test writer creates it before the freeze, and the freeze takes its new content (the
whole file as a test file, and its `[tool.pytest]` table). The writer round accepts a section
change only of a config file the round's own criteria list. The whole file is then frozen: the
coder cannot add a dependency to it later, so the writer writes the `[project]` metadata and
dependencies the code needs. A runner-config file in `test_files` is never a `<paths>` argument.
A fix_tests re-freeze still refuses a change to its `[tool.pytest]` table.

Runner config allowlist (8.9.35, yaadgaar `#176`): the hasher checks every pytest runner config
file whose bytes differ from HEAD (new, changed or deleted): `pyproject.toml` `[tool.pytest*]`,
`pytest.ini`, `.pytest.ini`, `pytest.toml`, `.pytest.toml`, `tox.ini` `[pytest]` and `setup.cfg`
`[tool:pytest]`. Only the keys added or changed against HEAD count; each must be one of `addopts`,
`testpaths`, `python_files`, `norecursedirs`, `markers`, `minversion`, `xfail_strict`, else the
freeze stops on "runner config key outside the allowlist: <k> (<file>)". A `testpaths`,
`python_files` or `norecursedirs` value that drops a frozen test file stops on "runner config
narrows the tests: <k> leaves out <f> (<file>)". A changed file that cannot be parsed stops on
"runner config cannot be parsed: <file>"; an ini line that starts with `[` must be a plain
`[name]` header (with no `#`, `;` or extra `]`), so pytest's iniconfig and configparser read the
same section. When the
config file pytest uses for a frozen test's dir, the tests' common ancestor dir or the repo root (its per-dir search order,
walking up) differs from HEAD's, every key of the newly used file is checked, a git-ignored file
included. Removing a runner config file pytest uses, or its pytest section, stops on "runner
config removed: <file>". The walk follows pytest 9's order and goes on past the worktree to the
filesystem root: a config file outside the worktree that pytest would use stops on "runner config
outside the worktree: <path>".

Declared runner config keys (8.10.5, yaadgaar `#176`): a plan that adds, changes or names a
runner config file (in `plan_diff`, `allowed_additions.files` or a criterion's `test_files`)
declares its pytest keys in `allowed_additions.runner_config`, `{"<path>": {"<key>": <value>}}`.
The value of `addopts`, `testpaths`, `python_files` and `norecursedirs` is required; `null`
declares a removal; `{}` declares a file whose pytest keys do not change. At plan time,
`scripts/runner_cfg.py` runs in the `infra:surfaces:plan` step, before plan-audit. It checks the
declaration with the freeze's own allowlist code: the `RUNNER_CFG_SHARED` block of `hasher.py`,
the one copy, read from beside it (the workflow checks the sha256 of the bytes it read against the
`hasher` pin). A finding ("runner config key outside the allowlist", "the plan names <file> but
allowed_additions.runner_config does not declare its pytest keys", "runner config key declared by
the plan has HEAD's value"; since 8.10.17, yaadgaar `#191`, that check compares as the freeze
does, through the shared `rc_same`: the four value keys after `rc_value`, every other key raw, so
a format-only change of `markers` the freeze requires declared is declarable) goes back to the
planner as a re-plan round; a repeat stops with gate `hash`. Each test writer gets the declaration of the runner config files in its own `test_files`
(`runner_config`) and writes exactly those keys; the test judge checks it. In a build the hasher
gets `{tests, runner_config}`: for a runner config file that differs from HEAD, the keys added, changed or
removed must be the declared keys, in both directions ("runner config key not declared by the
plan", "runner config key declared by the plan is not changed"), and each of the four value keys
must hold its declared value ("runner config value differs from the plan"). A plan ref with no
`runner_config` field declares nothing, so every changed key stops the freeze. A file the same as in HEAD
is not checked (after the fleet commit HEAD holds the config the freeze checked). Residual: a
config file that pytest newly falls back to with its defaults is checked at the freeze only.

The comparison runs in the script, never in an agent. A key that appears (for example a new
`conftest.py`), disappears or changes rejects the coder round, whatever the code judge says. Roles
receive the criterion test file names in `frozen_tests`, and in `frozen_config_sections` the path
of each frozen map's file (`files`, `sections`, `git`, `symlinks`, `ignored`; since 5.0.7 the
values live only there); `symlinks` values are link targets, not hashes. Roles also receive
`freeze_ref` (HEAD at the latest freeze), `freeze_tree` and `code_base_ref` (HEAD at the first
freeze).

Frozen files stay byte-equal between freezes. The only exception is an approved `fix_tests`
round: its writers may revise frozen tests in place, and the script then re-freezes. In that
re-freeze, only the test files of the criteria named in the code judge's `fix_tests` findings may
change. Any other changed key (another criterion's tests, runner config, ignore rules, symlinks)
stops the run with "re-freeze touched unrouted path" (the ownership check after each writer round
catches most of these first). Each re-freeze is recorded in `refreeze_log` (`round`,
`freeze_tree_before`, `freeze_tree_after`, `changed`). On a re-entry, the writers work in the fleet
worktree on top of the coder's uncommitted code; each writer and every test-judge round get the
code judge's findings (writers: only those for their criterion), and the test judge gets
`code_tree`.

The hasher returns four separate maps (`files`, `sections`, `git`, `symlinks`), so a real file
named like a synthetic key (for example `symlink:conftest.py`) cannot mask one. The `suspicious`
list holds every walked path with `:` or `#` in a name, runner config found in a skipped cache
dir, and any `*.pyc`/`*.pyo` named after a frozen test module or `conftest`. A non-empty list stops
the run at freeze and rejects a coder round after it.

Bytecode is not hashed, so a planted `__pycache__/test_x.cpython-3XX.pyc` (or a pytest
assertion-rewrite pyc) whose header matches a frozen test's mtime and size would run instead of
the frozen source. Before every freeze and every post-coder hash check (so before every code-judge
run), an infra step `infra:purge-bytecode` deletes every `__pycache__` dir, `*.pyc`/`*.pyo` file and
`.pytest_cache` dir in the worktree (sparing `.git`, `.venv`, `venv`, `.tox`, `.nox`,
`node_modules`, `.claude/worktrees`) and returns the count. The judge's "before" state is taken
after the purge. The judge fingerprint leaves the `suspicious` list out (a test run may leave
bytecode); the freeze and post-coder checks act on it. The writers, both judges and the coder get
`test_env: {PYTHONDONTWRITEBYTECODE: "1", PYTEST_ADDOPTS: "-p no:cacheprovider"}` for every run of
the frozen tests. The code judge also gets `hash_recheck`
(`{"<map>/<key>": {frozen, current, match}}`, key `*` a whole map as `<sha256>/<count>`) for its
report; the script's own comparison decides.

Since 5.0.6 (ledger 2019) build output and caches go to a per-role dir outside the worktree. The
workflow's `BUILD_ENV_ROWS` table (one row per tool: `CARGO_TARGET_DIR`, `PYTHONPYCACHEPREFIX`,
`MYPY_CACHE_DIR`, `RUFF_CACHE_DIR`, `COVERAGE_FILE`, `TURBO_CACHE_DIR`; not `TMPDIR`) points each var
at `<scratch>/build/<nonce>/<key>/`, one key per role and round (`w-<criterion>-r<n>`,
`w-short-r<n>`, `tjudge-r<n>`, `coder-r<m>`, `cjudge-r<m>`, `review-v<k>`, `sweep-v<k>`, and for
the hooks `commit-r<m>`, `push`). The writers, both judges, the coder, pr-review and the sweep get
these vars in `test_env` and as `test_env_prefix`, the exact shell prefix they put in front of every
build, test or hook command; the commit step and the push run the repo's hooks with them by
script. `build_dir.py reset` (`infra:build-reset:<step>`) deletes `<scratch>/build` and creates the
step's dirs empty right before its role runs, so no role reads output another role or an earlier
run left there, and a run holds one step's build output at a time; `build_dir.py clean`
(`infra:build-clean`) deletes `<scratch>/build` at the end of every build run. The hasher check is
unchanged: a command run without the prefix that writes `target/` in the worktree stops the run as
in 5.0.5, and the stop text names the likely cause.

### Repo obligations and test_cmd

The planner scans the repo's push and CI gates: `.pre-commit-config.yaml` (every stage, `pre-push`
included, and the entry script of each local hook), the PR workflows, `Makefile`,
`AGENTS.md`/`CONTRIBUTING.md` rules and version-bump checkers. Each rule the change must satisfy
becomes one entry of `repo_obligations`:
`{id, kind: version_bump|changelog|docs|generated|other, rule_source: "<file>:<line or hook id>", files, instruction, check_cmd?}`.
`[]` means none apply. The planner also returns
`test_cmd: {command, paths_placeholder: "<paths>", env, tools}`, the exact command that runs the
repo's tests (for example `uv run --extra test pytest <paths> -n0`), and verifies it on one existing
test in a throwaway worktree. Plan-audit re-scans the gates independently (a missing obligation is
a `plan_defect`) and runs `test_cmd` itself.

The script checks the shape: `test_cmd.command` is a non-empty string; each obligation has a
unique `id`, a known `kind` and an `instruction`. Plan-audit, the coder and the code judge get
`repo_obligations` and `test_cmd`; the writers and the test judge get `test_cmd`. Every test run
uses `test_cmd` with `test_cmd.env` first and `test_env` on top. The coder satisfies every
obligation in its uncommitted changes and reports `obligations_done`.

**The workflow script runs no planner-supplied command.** Obligations are enforced three ways:

1. **The repo's own hooks.** Pre-commit hooks fire on the commit step (`infra:commit:r<n>`).
   Pre-push hooks fire on the workflow's push (`infra:push`). Neither bypasses them.
2. **The code judge.** It returns `obligations_check: [{id, met, evidence}]`, judged from the diff;
   it may run an obligation's `check_cmd` at its own judgement. On `approve`, the script requires
   every obligation to be `met: true`; otherwise it converts the verdict to `fix_code`, routes the
   unmet obligations to the coder and logs "obligations gate". That round counts toward the 3 code
   rounds. Since 3.1.0 (code-judge page 15) the judge runs every allowlisted `check_cmd` in a
   scratch worktree loaded with the judged tree, so CI-only rules fail before the push, and
   reports `check_exit`. On `approve` the gate also requires, for every obligation that still has
   a `check_cmd` this round, `check_exit: 0` or a `gates_not_run` entry `check_cmd:<id>` (stated in
   the PR body); any exit other than the integer 0, disclosed or not, or neither one converts the
   verdict to `fix_code`. The coder may not edit what a `check_cmd` runs: a change from the plan
   commit that touches its script, a Makefile or `*.mk` (for `make`) or `.pre-commit-config.yaml`
   (for `pre-commit run`) converts an `approve` to `fix_code` unless the obligation's `files` list
   that path (a local hook's entry file is refused earlier, by the fixer step). Limits: a
   `check_cmd` that cannot run in the scratch worktree (a missing tool or dependency) is only
   stated as not run; a module a check script imports is not traced; and a CI rule with no
   `check_cmd` is still judged from the diff alone. `gates_not_run` in the PR is the union of the
   judge's list and the gates the script knows did not run.
3. **Push hook rejection goes back to the coder.** The push step classifies its result as
   `push_result: ok | hook_rejected | network | non_ff | remote_rejected | ambiguous`, on
   line-start prefixes only (`error:`, `fatal:`, ` ! [`), never on words inside a line or the
   remote URL. A hook can print the same prefixes, so no rule retries what may be a hook's verdict.
   Checked against real git output: a failing local pre-push hook gives exit code 1 and only
   `error: failed to push some refs`; a non-fast-forward gives ` ! [rejected] ... (fetch first)` or
   `(non-fast-forward)`; a network error gives exit code 128 and a `fatal:` line. `hook_rejected`
   is not a stop: the script routes the hook output tail (`hook_tail`) to the coder as a `fix_code`
   finding. The round counts as a code round, and the code judge must approve again before the next
   push (`infra:push:p<n>`). `non_ff` and `remote_rejected` (` ! [remote rejected]`: a server hook
   or branch protection) stop with `needs_human`; `network` is retried 3 times with backoff and
   then fails. Since 3.1.0 a program classifies, not the agent: `PUSH_CLASSIFY_PY` reads the first
   attempt's output file and exit code and prints `{push_result, exit_code, hook_tail, args,
digest}`. `error: failed to push some refs` with exit 1 and a `fatal:` or `error: RPC failed`
   line (a hook's line or a transport failure: they cannot be told apart) is `ambiguous`, a stop
   with `needs_human`, never a network retry that re-runs the hook. A git-lfs pre-push network
   failure is `hook_rejected`. The script accepts `hook_rejected` only with exit code 1, the
   program's digest and `args` naming a file outside the worktree and that exit code. The tests
   replay git 2.55.0 output captured for `[remote rejected]`, a declined pre-push hook, a
   non-fast-forward, HTTP 500/502 on the upload and HTTP 500/503 on `info/refs`.

#### Command safety

`test_cmd` and every `check_cmd` come from the planner, and the planner reads untrusted ticket and
issue text. So:

1. **Allowlist (script code, plan mode and again in build mode).** Every token must be plain:
   letters, digits and `_ . / : = @ % + , -`. No quote, glob, `; & | $ ( ) < >`, backquote or
   newline. `test_cmd.command` may also hold the `<paths>` token, and must start with a test
   runner: `pytest`, `python[3] -m pytest`, `uv run [--frozen] [--no-sync] [--extra <x>]... pytest`,
   `npm test`, `npm run test[:<name>]`, `npx jest`, `npx vitest`, `pnpm test`, `yarn test`,
   `cargo test`, `go test` or `make test`. Every argument after the runner is denied by default
   ("test*cmd arg <x> not allowed"). The whole raw command may hold only `[A-Za-z0-9*./:=<>"() -]`with plain spaces (0x20), checked before tokenizing, because the shell also splits on tab,`\v`,
`\f`, `\r`and unicode spaces; it is split on plain spaces only. Allowed: the`<paths>`token;
relative paths that match`^[A-Za-z0-9\_][A-Za-z0-9_./-]\*$`with no`..`segment (so no`@file`,
   which pytest reads as an args file); and flags on a per-runner list:

   - pytest: `-q -v -vv -x -s -n<N> -n0 --maxfail=<N> -k <expr> -m <expr> -p no:<name> --tb=short|line|no|long -ra -rA --no-header --durations=<N> --timeout=<N>`.
     A `-k`/`-m` expression is one plain word, or words of `[A-Za-z0-9_()]` in double quotes
     (`-k "foo and not (bar or baz)"`); no other quoting anywhere.
   - go test: `-run <word> -count=<N> -v -race -short`, plus paths and `./...` or `./<path>/...`.
   - cargo test: `--lib --tests --all-features --workspace -q`, then optionally `--` and test
     names (`word` or `mod::word`).
   - npm, pnpm and yarn test: nothing, or `--` followed by paths.
   - jest and vitest: `--run --silent --passWithNoTests` (and `vitest run`), plus paths.
   - make test: no arguments.

   A URL (`://`) and the words `install`, `add` and `pip` are refused as well. A `check_cmd` must
   be exactly one of:

   - `pre-commit run <hook-id> [--all-files] [--hook-stage <stage>] [--from-ref <ref> --to-ref <ref>]`
   - `make <target>`
   - `[uv run [--extra <x>]] python[3] <dir>/<path.py> [plain args]`
   - `<dir>/<path/to/script> [plain args]`

   where `<dir>` is `scripts`, `bin`, `tools`, `hack` or `ci`; the path has no `.venv`, `venv`,
   `node_modules`, `.git`, `__pycache__` or `.tox` segment in any letter case; its extension is
   `.py`, `.sh`, `.bash` or none; and its file name is not an interpreter or package manager
   (`python*`, `pip*`, `node`, `npm`, `npx`, `sh`, `bash`, `zsh`, `uv`, `make`). In plan mode a
   read-only infra step (`infra:check-scripts`, `max:judge`) runs a fixed program that checks
   each script path is a tracked regular file, not a symlink, whose realpath stays under the same
   root. A failure, or a missing result, makes the obligation judge-only. The build runs the same
   check again (`infra:check-scripts:r<n>`) in the main worktree right before every code-judge
   run, at the commit the judge sees; an obligation that fails reaches the judge without its
   `check_cmd` (as `check_cmd_rejected`) for that round.

2. **Forbidden words.** The words terraform, tofu, tfp, digger and atlantis, anywhere in a command
   and in any case, refuse it.
3. **Env allowlist.** `test_cmd.env` may hold only `DJANGO_SETTINGS_MODULE`, `PYTHONUNBUFFERED`,
   `TZ`, `LANG`, `LC_ALL`, `NO_COLOR`, `FORCE_COLOR` and `CI`, with plain values. Any other name
   stops the plan ("test_cmd env <NAME> not allowed").
4. **Human approval.** Plan mode returns `commands`: the `test_cmd` (with its `env` and `tools`)
   and every `check_cmd`, verbatim, each with `rule_source` and `run_by` (`roles`,
   `code-judge (optional)`, or `nobody` for a refused one, with its `note`). The skill shows them
   verbatim in the confirmation question. They live in the sealed `plan_facts`, so roles run only
   commands Max saw.

A `test_cmd` that fails any check stops the run with `needs_human` (`stop_gate: commands`). A
`check_cmd` that fails is never offered to a role: the obligation keeps `check_cmd_rejected` and
`check_rejected_reason`, the run logs `<id> check_cmd refused (judge-only)`, and the code judge
rules on it from the diff.

### Role contract

The script pins the role contract, not the prose:

- `ROLE_SHA256` and `SHARED_SHA256` pin the shipped role and shared files (see "Role files").
  The page versions (`EXPECTED_VERSIONS`) and the `CONTRACT:` marker of 4.x are gone; a role
  result carries no `role_version` or `role_contract`.
- One output channel: every role returns its result through the StructuredOutput tool, with
  `role_file` (and, for the planner and the audit, `shared_file`). The schema enforces the keys;
  the workflow reads nothing else from the agent's message.
- `REQUIRED_ON_OK` lists the keys each role must return with `status: ok`, and verdicts are
  checked against the frozen enums (the table is in the workflow; the role files list the same
  keys in their Output sections). Every such key is also in the role schema's `required`, widened with null, so a `needs_human`
  or `failed` result sets what it lacks to null. On `ok` the script checks each value against the
  frozen type: null only where that type allows it. A missing key, a wrong type or value, or an
  unknown verdict is contract drift. The role is sent back once with the drift quoted, after a
  fresh PATH re-check; a second drift stops the run. The coder is never re-run: its drift is the
  `fix_code` finding of the next code round.
- Optional keys, never required: `memory_notes` on every role (collected into the result's
  `memory_notes`; nothing writes them to a memory store) and the coder's `follow_ups`
  (`[{summary, path}]`, passed through to the result's `follow_ups`; nothing files them). The
  schemas type only the keys the script reads.
- Plan-audit gets `brief` (every source body) for its silent-omission and `source_quote` checks.
  Its new 5.0.0 rules (a "Non-goals" section, I/O failure paths, STRIDE refusal criteria,
  verbatim `source_quote`) are advisory: each failure is a routed finding the planner fixes in
  the next re-plan round, never a refusal on its own. When the audit approves, the script writes
  each advisory finding to the gate log (`plan-audit advisory finding (approve): ...`).
- Inputs added in 5.0.0 R3: the code judge's `prior_findings` (the findings still pending from
  the last judge, review, obligations or hook step, `[]` in round 1; a contract-drift or
  hash-rejection round in between appends its message instead of replacing them) and pr-review's
  `prior_findings` and `allowed_additions`. Both judges rule
  each prior finding `resolved`, `still_present` or `regressed`; a finding resolved only by the
  coder's claim is still present. No new output key carries the rulings:
  - the code judge routes each still-present or regressed prior finding again as a `code`
    finding whose text starts with `prior still_present: ` or `prior regressed: `, quotes the
    original and gives the new evidence; a resolved one gets no entry;
  - pr-review records every ruling in `checked` as
    `"prior <id>: resolved|still_present|regressed — <evidence>"`, and reports each still-present
    or regressed one again in `findings`, blocking, with its original `id`.
- Optional fields are nullable (PR #48): `memory_notes` (every role), `follow_ups` (coder) and the
  preflight's `ledger_tools` census are never required and accept null, so a model's null never
  stops a build. `role_file` and `shared_file` stay required (null allowed by the schema, refused
  by the script's check on an ok result).
- Gates this release does not run (coverage when no tool is found, mutation when it cannot run, the security scan's container part, and
  held-out examples when no store is sealed or found) reach
  the judges as `{status: "not_run", reason}` and the PR body as `gates_not_run`; the role files
  call them not run, never run. Since 8.0.0 (G1, ADR-1316) the script derives the list: a gate
  leaves it only with a digest-checked `ran` result of the same code round (`runGate`, stored in
  `state.gates`); a `partial` or `not_run` result keeps the gate listed with its own reason. With
  no gate result the list is exactly mutation, coverage, security_scan and held_out, in that order.
  The helpers `gatePrompt`, `runGate` and `unruled` (the findings no reasoned ruling covers) carry
  the later gates; a gate program that errs or relays no digest-checked result gets one retry,
  then stops with `needs_human` and `stop_gate: gates`.
- **Coverage gate (8.0.0, G2).** Each code round, after its own build-dir reset and PATH check
  and before the code judge's, `infra:gates:r<n>` (sonnet, read-only) runs `cover_diff.py`. It
  builds a throwaway copy of the judged tree at the plan base under the run's scratch dir, runs
  the sealed pytest `test_cmd` once plain and once under the coverage module (the host
  `coverage`, `python -m coverage`, or the plan's `uv run` prefix), within 540 s, and lists the
  added lines of changed production `.py` files that no test ran. Its own rcfile ignores the
  repo's omit list and `# pragma: no cover`. No tool, another runner (npm, go, make, jest)
  or a red baseline: `not_run`; the deadline or more than 400 lines: `partial`; a tool that errs
  after a green baseline: one retry, then `gates`. The code judge rules each line: it routes it,
  or exempts it in `exemptions: [{gate, path, lines, reason}]` with a non-blank reason. An approve
  that leaves a line unexempted becomes `fix_code`. There is no coverage percentage. A changed
  non-python source file makes the result `partial`. The coverage data file sits outside the copy
  and no `COVERAGE_*` variable reaches the tests, and git attributes cannot hide an added line.
  Limit: code under test runs in the same process as the tracer and can still tamper with it, so
  the gate is advisory to the judge and does not stand against a hostile coder.
  Rust (9.0.14): with a `Cargo.toml` at the root of the judged tree and a `cargo test` test_cmd, the gate runs
  `cargo llvm-cov` in the sandbox instead. It first runs one `cargo fetch --locked` of the plan base `Cargo.lock`
  outside the sandbox, then lists the added lines of changed production `.rs` files with a zero lcov count. Test,
  example, bench and `build.rs` files are named as not measured. No base `Cargo.lock`, no `llvm-tools`
  component in the toolchain, or another test command in that repo: `not_run`.
- **Mutation gate (8.0.0, G5).** The same `infra:gates:r<n>` agent runs `mutants.py` as its second
  Bash call (no new agent). It is a built-in mutator (no mutmut or other tool) for python and
  pytest only. In a throwaway copy of the judged tree at the plan base it mutates the added lines
  of changed production `.py` files: comparison flip, boolean swap, boundary +-1 and dropped
  `not`, at most 200 mutants spread evenly over the lines. It runs the sealed `test_cmd` once per
  mutant within 540 s and lists the survivors `{id, path, line, op}`. The file is restored and
  checked after each run. A placebo run (8.3.4, a random-token comment on each file) must stay
  green first; red: `not_run` "placebo mutant killed". A red baseline, another runner or no python source: `not_run`; changed
  non-python source or the deadline: `partial` ("N of M not run"). The code judge rules every
  survivor in `mutant_rulings: [{id, target, reason}]`: `equivalent` passes, `code` goes to the
  coder, and `tests` goes to the augmentation round (below). An approve with an unruled survivor
  becomes `fix_code`. There is no kill rate. There is no result cache:
  a digest retry runs the gate again (code under test can write the scratch dir).
  Since 8.10.3 (yaadgaar `#186`) a `uv run` test_cmd first fills the gate uv cache and venv from
  the plan base lock, outside the sandbox, with the coverage gate's host prefill (the
  `UV_PREFILL` block of `cover_diff.py`, pinned in `mutants.py`): the sandbox has no network, and
  on a frozen resume no role warms the per-run cache first. A refused or failed prefill, or a
  changed block, gives `not_run`; a missing precondition (no gate uv dirs, no clean uv, no base
  `uv.lock`) runs no sync and is noted in the reason. A red tree whose `uv.lock` or
  `pyproject.toml` differs from the base is `not_run`. A project with a `[build-system]` also
  needs its build backend wheel, which is not in `uv.lock`. Since 8.10.7 (yaadgaar `#190`) a
  frozen resume with a `uv ...` test_cmd warms the gate cache before the coder, as the test judge
  does on a full run: one judge-type step (`infra:uv-warm`) runs the test_cmd once in the
  worktree, with network, with the test judge's env (the gate `UV_CACHE_DIR`, its own venv).
  Its exit code is no verdict, a failed warm stops nothing, and no gate reads it. A hasher after
  it must see the worktree unchanged, else the run stops at `fingerprint`. Since 8.10.17
  (yaadgaar `#191`) the step first runs `uv lock --check` with the same env and runs the warm
  with `uv run --locked` unless that exits 1, so the warm never rewrites `uv.lock`; the step
  relays the check's exit code, and 1 (a stale or missing lock) stops the run with gate `gates`
  before the coder. Any other code, or no result, is no verdict. Since 8.10.32 (yaadgaar `#206`)
  the check runs in the shipped program `uv_lock_check.py`, which prints the exit code under its
  digest (with the env as its sha256 in `args`); the step relays that output in the slot
  `lock_check`, and the stop reads only the checked `exit_code`. The digest catches a mis-copied
  value, not a deliberate forgery; a forged 0 still meets `--locked` and the fingerprint check. A relay whose slot fails the program, digest or arguments check stops at
  `contract`. Since 8.10.34 (yaadgaar `#227`, ADR-1433) the program runs `uv lock --check --verbose`
  and keeps the exit code only when uv's own log shows the worktree as its project root and its
  workspace root. uv walks up from the worktree, so an ancestor `[tool.uv.workspace]` root (or an
  ancestor project over a worktree with no `pyproject.toml`) gives `exit_code` null, not that
  root's result. The warm command runs only on a checked `exit_code` 0. A test_cmd
  with `--frozen` or `--no-sync` cannot rewrite the lock: its warm runs as planned, with no
  check. The shipFix resume (a run-state resume whose review or CI sends the coder back, the only
  run-state resume that re-enters the gates) warms the same way before the coder, with its own
  hasher before the warm (`hasher:uv-warm-pre`). Since 8.10.7 the
  coverage gate runs the same prefill for a `uv run` test_cmd too, with the same rules.
- **Security gate (8.0.0, G7).** `sec_scan.py` is the 3rd slot (`security_scan`) of
  `infra:gates:r<n>`. Findings `[{path, lines, rule, kind: code|secret}]` are on the added
  production lines only. Always on: a risky-API grep (shell=True, eval/exec, yaml.load without
  SafeLoader, pickle, SQL built from strings, TLS checks off, os.system, and the `nosemgrep` and
  `gitleaks:allow` markers), a size check against 1.5 x `est_diff_lines` (path `<diff>`, line 0)
  and the frozen tests' string literals in added production lines. semgrep and gitleaks run only in
  the pinned audit-lab image (`AUDIT_IMAGE`), never on the host:
  `--pull=never --network none --read-only --tmpfs /tmp`, this uid, no capability, no new
  privileges, read-only mounts of a scan
  dir (only the judged blobs of the changed production files) and of a rules dir (the plugin's
  `skills/build-task/sec-rules.yml`, pinned by its sha256 in `sec_scan.py`, plus the repo's
  `.semgrep.yml` / `.semgrep/` from the base, never from the judged tree). A changed scanner config
  or ignore file is scanned under a renamed path; the scan dir's own `.semgrepignore` is empty.
  semgrep runs with `--disable-nosem` and `--max-target-bytes=0`, and a file it did not scan gives
  `partial`; gitleaks redacts every secret. A result counts when any line of its span is added. A
  findings list over 200 is `partial` and keeps every secret. No runtime or no image: `partial` (the
  always-on part only), and `security_scan` stays in gates_not_run. A tool error gets one retry,
  then stops at `gates`. The code judge exempts a code finding line in `exemptions` with gate
  `security_scan` and a reason; a secret finding is never exempted. An approve with a finding left
  becomes `fix_code`. The program runs only podman, docker and git, and names no IaC tool.
- **Augmentation round (8.0.0, G6).** When every survivor has a ruling and some are ruled `tests`,
  the fleet runs one fix_tests detour per run. The owner criterion's writer adds tests in one new
  file the script names (`_mut<m>` before the suffix of the owner's first test file). 8.9.38
  (yaadgaar `#181`): the owner is the testable criterion that the most `tests` rulings name in
  their `criterion` (a tie: plan order; none named: the first testable criterion). After its
  freeze the file is one of the owner's test files, for a later fix_tests and for a run-state
  resume; a frozen resume over an unfrozen augmentation file (a stopped round) is refused. The
  writer gets `surviving_mutants` and `frozen_tests` as inputs, and reports each test as
  `red_kind: "kills_mutant"` with the mutant id in `covers`. 8.9.37 (yaadgaar `#180`): that check
  runs over all the rounds of the augmentation (a new report of a test, same file and name,
  replaces its earlier ones), and the test judge of a later round gets and re-verifies all those
  tests; a listed test missing from the file is a finding. An edit to a frozen test stops at `hash`. The
  re-freeze accepts only the new file, as an added key. The next code round checks the result: its
  coder must find the frozen tests green at the start, and a second `tests` ruling stops the run.
  The round counts as a code round.
- **Held-out store (8.0.0, G3).** In plan mode, after the plan is staged, one agent
  (`infra:held-out:write`, sonnet, a write step: one attempt, no digest retry) writes the
  planner's top-level held-out examples and each criterion's visible examples as base64 chunks
  under the run's scratch dir and runs `held_out.py write`. The program removes the chunks on
  every exit, drops an example whose `when` and `then` both appear verbatim in the plan doc or
  that equals a visible example (given, when and then), and stores the rest in
  `$XDG_CONFIG_HOME/fleet/held-out/<task_id>/<plan_sha256>.json` (`~/.config` when unset; a
  relative value is refused). The dir is 0700, the file 0600, with a random salt. It prints
  `{sha256, count, per_criterion}` (plus the dropped criterion and index, never example text);
  `sha256` is the hash of the file bytes, salt included. The plan ref seals only that object as
  `held_out`; any failure, or no example, seals `held_out: null`, and the build lists `held_out`
  in `gates_not_run`. A ref sealed before 8.0.0 has no `held_out` key and is accepted; a malformed
  one is refused. `held_out.py show` prints the examples only for the sealed sha256 (for the
  held-out runner role). Threat model (ADR-1152): the store keeps the examples out of the
  worktree, the plan ref, every role prompt, the run-state and the PR; it blocks casual reads
  only. Roles have a shell and can read `~/.config`, so it does not stand against a hostile coder.
- **Held-out runner (8.0.0, G4).** Each code round, after `infra:gates:r<n>` and its own build-dir
  reset and PATH check (`infra:build-reset:held-out:r<n>`), and before the code judge's reset, the
  role `fleet-held-out-runner` (`max:judge`, read-only, one capped agent) runs `held_out.py show`
  itself, makes a scratch copy of the judged tree with `scratch_copy.py`, appends one throwaway
  test per example to the criterion's frozen test file in the copy, and runs it with the sealed
  `test_cmd` and the code judge's test database. It returns `{store, store_digest, results}`
  (each result `{criterion, index, pass}`), with no example text; `index` is the 0-based position among that
  criterion's examples in store order. The script stops with `needs_human` at gate `gates` when the
  store does not match the seal (`store: mismatch` or `error`), `store_digest` is not the sealed
  sha256, or the results do not match the sealed `per_criterion` counts (each index once,
  `pass` a boolean). A missing store file on this machine gives `not_run` ("store file missing on
  this machine"). A null seal ("no held-out example sealed"), a ref with no `held_out` key ("a
  pre-8.0.0 plan ref") and a re-planned ref ("not stored on a re-plan") dispatch no
  runner. The code judge gets `held_out_results: {status, reason, results}` (criterion, index and
  pass only). An approve with a failing example becomes `fix_code`, routed to the coder as
  "criterion X fails a hidden example". `held_out` leaves `gates_not_run` only when every example
  of the current round passes. The runner's `reason`, `memory_notes` and any other text are never
  logged or forwarded, and its stops use fixed text. The code judge's post-hasher (whose `pre` is
  the post-coder state) catches a runner that changes the worktree (`stop_gate: fingerprint`, the
  message names the code judge). The code under test sees the examples, so the runner gets its own
  test database (`fleet_hrun`, a user no other role has) and a private `HOME`, `TMPDIR` and
  `XDG_*` under its own build dir; the next build-dir reset (the code judge's) deletes the whole
  build root right after the runner, and a stop's teardown does too. Limit: the runner is a model;
  it can report a failing example as passing, so the gate catches honest misses, not a colluding
  runner. Threat model (ADR-1152): code under test can still write anywhere the user can write,
  and the coder has a shell that can read the store file directly, so these measures block casual
  leaks only. The gates (8.0.0 car F): `security_scan` runs before coverage and mutation, so no code under
  test runs in the gate step before the scan reads its dir; a detached process an earlier step
  left, as the same uid, still can. The mutation copy has no `.git`, but code under test can read
  the fleet worktree beside it (same uid) and compare its own source with it: mutation is a signal
  against reward hacking, not a boundary. Since 8.1.0 (#75) the runner and both gates run their
  test processes in the bwrap sandbox (see "The gate sandbox"), which closes these three. Auto-capture hooks: a user-level
  `PostToolUse` hook with no matcher (such as yadgar's `post-tool-capture`) also fires for the tool
  calls of the workflow's agents (Claude Code runs hooks for subagent tool calls; not checked live
  in a Workflow run), so the held-out write step's chunks and the runner's `show` output
  can reach that hook's store. The fleet cannot turn such a hook off; keep it in mind when the
  examples matter.
- Stop reason precedence: (1) a script gate violation (hash, fingerprint) with that gate's own
  reason; (2) the role's own `needs_human`/`failed` reason; (3) contract drift, only when
  neither applies. The coder's hash check runs before its contract check, and a judge's fingerprint
  check before its contract check. The result's `stop_gate` names the gate: `hash`, `fingerprint`,
  `commands`, `contract`, `role`, `cap`, `ownership`, `commit`, `review`, `intent`, `scope`,
  `resume`, `iac`, `iac-push`, `callers`, `hooks`, `db`, `relaunch`, `policy`, `stats`, `ci`,
  `merge`, `gates` (8.0.0: a gate program that errs or relays no digest-checked result twice),
  `audit` (8.5.4: the plan-audit verdict after the re-plan rounds), `rounds` (8.5.4: the test or
  code rounds ran out), `relay-size` (8.5.4: the hasher output is over the relay cap), `plan`
  (8.5.5: a plan-findings stop whose site names no other gate), `push` (8.5.5: no push access, or
  push access still unknown at the PR step), `refs` (8.5.5: a refs/replace ref exists), `budget`
  (8.5.6: the run's output-token budget is spent) or `integrity` (8.10.27: a program found that the worktree's
  `.git` file does not name the worktree's own git dir) (`null` when the run did not stop at one of them). `cap`, `rounds`, `audit`, `relay-size`,
  `push` and `refs` each mean one thing; `role` and `hash` still cover other cases, which a later
  step classifies.
  A rounds stop names the gate that rejected the last round (hash, obligations
  gate, commit hook, push hook or review).

### Models

Each role, the reviewer and the sweep included, runs on the tier named by the first
`DISPATCH: model=<tier> (fallback=<tier> ...)` line of its role file (5.0.0: copied into `ROLE_DISPATCH` by
`gen.mjs`); the script parses it. Accepted tiers: `fable`, `opus`, `sonnet`, `haiku`. No tier is
hardcoded: a missing, unparseable or unknown line stops the run in preflight (`stop_gate:
contract`). A role agent that dies is retried once on the page's fallback tier, when one is set,
never on any other; the retry counts toward the agent cap. Every role dispatch logs
`model used: <label> -> <tier>`.

Infra agents (4.0.0, ledger 1990) run on the model that `INFRA_TIER` names for their label. The
first matching label prefix wins, and a label with no entry stops the run (there is no default
tier). Since 8.2.1 (#82) `sonnet` runs every read-only step whose output a program digest checks:
the PATH checks, preflight, branch-scan, stage-plan, verify, read-state, policy, callers,
check-scripts, review-paths, remote-head, load-parked, fleet-branch, run-lock, the CI and PR reads,
the build dirs, the gh identity checks and the test-DB steps (haiku mangled exact program text:
54 hash lines replaced by one sentence, empty strings encoded twice). `sonnet` also runs everything
else: intake, the hasher, load-ref, commit-plan, the park, workspace (its `default_branch` and
`base_ref` are not digest-checked), precommit-ids (it feeds G2), format, commit, push, the IaC
gate, hook-surface, changed-defs, the re-plan, state, freeze-ref and write-back steps. Only the
probe's role read (checked against a role-file pin, not a program digest) stays on `haiku`. A
digest or args retry runs one tier up (sonnet to opus; the preflight relay retry is opus). A PATH
check whose relay is broken runs once more on sonnet.

### Independent review

After the commit step, the push and the pr-opener (PR open):

1. `infra:review-paths:v<n>` (read only) runs a program that lists `changed_paths` =
   `git diff --name-only <plan_commit>..<approved_sha>`, with its digest.
2. `pr-review` (`roles/pr-review.md`, fleet mode only; `max:judge`, fingerprinted on the fleet
   worktree) gets `pr_url`, `pr_number`, `repo`, `base_ref`, `head_sha`, `worktree`,
   `scratch_dir`, `criteria` (`[{id, text}]`), `repo_obligations`, `changed_paths`,
   `allowed_additions`, `prior_findings` (the previous review round's blocking findings, `[]` in
   the first), `mode: "self-authored"` and `fleet: true`, and no tldr or plan reasoning. It rules
   each prior finding `resolved`, `still_present` or `regressed`; one resolved only by the
   coder's claim is still present. CI counts as evidence only from the check runs of the
   reviewed commit (`<gh_cmd> api repos/<repo>/commits/<head_sha>/check-runs`, conclusion `success`).
   A finding whose fix needs something outside `allowed_additions` is a `nit` marked
   `needs plan change:`, never blocking. It returns `verdict`, `findings` (each
   `{id, severity, category, file, line, summary, evidence}`, severity `blocking` or `nit`),
   `touches_gate` and `checked`. Any blocking finding makes it `changes_requested`, whatever the
   stated verdict.
3. The non-weakening sweep (`gate-change-nonweakening-sweep`, the same inputs without
   `allowed_additions` and `prior_findings`) runs when
   `touches_gate` is true or a changed path names a hook, gate, guard, validator, policy, auth rule,
   check or CI file, `.github/`, `.pre-commit-config*` or a `Makefile`. A `weakening` verdict is a
   blocking finding.
4. Probes run in detached worktrees under `scratch_dir`. `infra:review-cleanup:v<n>` always runs
   afterwards, even when the review stops the run (`git worktree remove --force` for every
   worktree under `scratch_dir`, then `git worktree prune`).

Blocking findings go to the coder as `fix_code`, then hasher, code judge, a NEW commit, push, the
pr-opener updates the PR body, and the review runs again. A review fix counts as a code round. At
most one extra review round: a second blocking review stops with `needs_human` and the findings
(`stop_gate: review`). Nits go to the pr-opener as `review_notes`. The result carries
`review: {verdict, blocking, nits, rounds, sweep, model}`. Without a PR the review is skipped and
listed in `gates_not_run`.

Since 6.3.3 (ledger 2144), blocking findings of category `pr_body_claim` (a false or unbacked claim
in the PR body) go to the pr-opener as `body_findings`, not to the coder. A review with only such
findings gets one pr-opener body update (`role:fleet-pr-opener:body-v<n>`) and the review runs
again: no code round, and that re-review uses no review slot. A review with both kinds sends the
code findings to the coder first; the next PR-step pr-opener call fixes the body. The fixed
findings go with every later pr-opener call of the run. One body update per run: a later blocking
`pr_body_claim` finding stops with `needs_human` (`stop_gate: review`). The code judge's
`fix_code` on review-shaped `[pr_body_claim]` findings only, with a measured passing suite, becomes
`approve`. The re-review after update-branch still sends every blocking finding to the coder, and
this code-judge guard is off in the code rounds after update-branch (ledger 2174).

Since 8.9.9 (yaadgaar `#122`), a blocking finding of category `pr_body_format` takes the same
route as a `pr_body_claim` finding. The reviewer uses this category when the only fix is a change
to the PR body text: a template section, a body convention, a repo obligation or a CI check that
reads the body (seen on yadgarhq/iam-db#195: `## Breaking?` must open with `no` alone, reported
as `obligation`, sent to the coder, and the run stopped). The pr-opener gets it in
`body_findings` and changes the body to meet the rule. The one-body-update cap, the review cap
and the update-branch stops are unchanged, and review text still never goes into the body. Only
a `pr_body_format` finding with no `file` (null or absent) takes the body route; one with any
`file` is a code finding and goes to the coder. The code-judge guard stays on `[pr_body_claim]`
only: a `[pr_body_format]` finding reaches the code judge only when the workflow sent it to the
coder, so a `fix_code` on it stays `fix_code`. A prior body finding is judged against the current
PR body. The halt text is "PR body finding still flagged after one body update". The PR title
comes from the workflow, so a title finding is a nit.

Since 8.9.15 (yaadgaar `#131`), a body-category finding takes the body route only with a program
fact that ties it to the body, read by `pr_state.py body` (read only, run as the judge):

- (b) the finding's `body_quote` (a required field of every pr-review finding, string or null; 12
  to 300 characters after Unicode format characters are dropped and whitespace runs collapse to
  one space, no case folding) is in one segment of the current body: the text between heading
  lines and the workflow's test and stats blocks, never across them. 12 characters rule out a
  single word or a short heading, which any finding could "quote".
- `pr_body_format` only: (a) its quote is a heading the body lacks (the body convention's
  required sections or the PR template's headings). A required check that reads the body and fails
  at the PR head joins the facts only with (a) or (b). A check reads the body when its sealed
  workflow path or check name names pr-body (the rule `pr_convention.py` uses for the body
  checker). A pending check is no fact.

With no fact the finding goes to the coder as `[<category>: no PR-body fact]`, so the code-judge
guard never drops it, and the next review gets it as a prior finding of category `other` (judged
against the code, not the body). A body finding that the next review does not flag again counts
as resolved only when the program finds its facts gone: the heading present, the quote gone, the
check passing. A pending check waits once (`infra:ci-watch:body-v<n>`, the policy's CI-watch
minutes) and is read again; still pending or failing, it holds. Else the run stops with
`needs_human` (`stop_gate: review`, class judgment, the `J_PR` options), on an approve too; the
stop names finding ids and fact kinds, never the quote. The body route's state is in the run-state,
and the body-only route saves a `pr_open` run-state before its body update and again before its
stats block, so a resume from any stop keeps the cap of one body update and the confirmation (a
resume onto a body the update never rewrote fails closed).

Known limits: the body describes the code, so a code defect mislabelled as a body claim can still
quote the body's own sentence about that code; the confirmation then only proves the sentence
changed. A check such as `ci / template` that reads the body but does not name pr-body is not
known as a body check.

Since 8.9.15 (yaadgaar `#130`), the PR step checks the pr-opener's body before the review: the
template headings (the template is read on the default branch, never at the PR head; an unreadable
one gets a warning gate line), the required sections, `min_chars`, and the repo's own body checker.
A miss gets one pr-opener rewrite (`role:fleet-pr-opener:body`, with the missing headings and the
checker's exit code and stderr tail in `retry_reason`); a second miss goes on as before.

The checker runs only when `body_convention.checker` is `<owner>/<repo>/<path>.py` of this repo
(the form `pr_convention.py` writes when it read the checker). Another repo's checker or the
`<repo>:<workflow path>` form (checker not readable) is skipped with a gate line. The script is
read from the plan base commit (40 or 64 hex; any other base skips the checker with a gate line),
never the worktree or the PR head, and runs in `sandbox.py` (no
network, `/` read-only, a 60 s deadline, no test DSN) on the body as a file (`argv[1]`,
`PR_BODY_FILE`, and `GITHUB_EVENT_PATH` with `pull_request.body`). Known limits: a checker that
imports sibling files cannot run (only the one file is copied), and a checker that reads the body
another way sees no body. With no bwrap the checker is skipped with a gate line.

Since 8.9.10 (yaadgaar `#129`), a finding about the PR title or the commit subject has category
`pr_title`. The workflow builds both from the plan, and no role can change them, so a blocking
`pr_title` finding with no `file` never goes to the coder or the pr-opener. With no code or body
finding left, the run stops with `needs_human` (`stop_gate: review`, class judgment, the `J_FIX`
options; after update-branch the `J_BASE` options, as the plan-target stop there): "PR title finding: the workflow builds the PR title and the commit subject from the plan
tldr; no role can change them (re-plan for a new tldr, or fix both by hand)". A re-plan gives a
new tldr and so a new subject; an edit of the PR title alone does not reach the pushed commit
subject. The stop fires only when no plan, code or body finding is left, so it never preempts an
existing halt or route (the plan-target re-plan, the one-body-update cap, the update-branch stops). In a mixed review the code findings go to the coder
and the body findings to the pr-opener; the title finding stays in the run result, and the next
review judges it again. A `pr_title` finding with any `file` is a code finding and goes to the
coder (fails toward the coder). The code-judge guard is unchanged.

### Judge separation

Judges (test, code, intent, pr-review, sweep), preflight, intake, branch-scan, load-ref, verify,
the pre-commit id read, the review path listing, the comment listing, the ledger task reads and the
hasher run as the `max:judge` agent, which has `Write`, `Edit` and `NotebookEdit` disallowed, and
(since 3.1.0) every yadgar writer (`task_write`, the `wiki_*` writers, `memorize`, `forget`,
`memory_update`, `anchor`, the `block_*` writers, `adr_add`, `agent_prompt_save`, `config_set`);
a denylist, hygiene only, because the judge has `Bash`. The Claude Code docs do not say what a
`disallowedTools` name of an absent MCP server does; they document no error for it, so the list is
kept as is (5.0.0, R2). The `fleet:ledger-writer` agent is deleted (7.0.0). `Bash` stays, because
the code judge must run the suite. The backstop is a worktree state (HEAD, the temp-index tree and
every hasher map) taken before and after every judge run. Any difference discards the verdict and
returns `needs_human` with reason `judge mutated worktree` and the changed parts. This catches a
suite that leaves tracked or unignored changes, and ignored runner config, too. It does not catch a
change that a judge makes and reverts within its own run.

### Limits

- Agent cap 100 per run (60 before 2.1.0), counted on capped agents (see "Gates" for the
  counts). With `confirm: "auto"` one run holds the plan, the gates, the build and the review, so
  its capped agents are the plan's and the build's together. The harness's two-criterion happy
  runs have 17 capped agents in plan mode and 42 in build mode. Every cap hit is logged. Test rounds: 3 per entry into the test loop. Code rounds: 3 per build
  run; a `fix_tests` detour, a commit-hook rejection, a push-hook rejection and a review fix each
  count as one code round. A PR-body update for a `pr_body_claim` or `pr_body_format` finding is
  no code round.
  In the last code round (9.0.15, yaadgaar #255 and #253) a test loop-back runs only when a round
  is left to use it: a `fix_tests` verdict with a code finding, a clippy round and an augmentation
  round stop at once with the code rounds' stop, before any test writer, test judge or freeze. A
  `fix_tests` verdict that routes tests only (no coder test conflict) runs its tests and re-freeze,
  then one test-only pass of that round (labels `r<m>t`, once per run, the round count stays 3):
  the coder is told to change no file, then the gates and the code judge run as in any round. A
  changed tree, frozen tests that are not green at the pass's start, or any loop-back of the pass
  is the code rounds' stop. Each code round holds at most one code loop-back (`edge()`): a second
  one is that site's rounds stop, so a resumed run's loop record always loads.
- Nothing is committed before the code judge approves, so a build interrupted before its commit
  step leaves uncommitted tests and code in the fleet worktree. The workspace and verify steps
  require a clean worktree, so a re-run stops with `needs_human` until a human commits, stashes or
  cleans that work. After the commit step, a re-run resumes from the run-state instead.
- The ownership check sees what the writers left in the tree; it cannot tell which concurrent
  writer wrote a file beyond each writer's own `files` report.
- G2 needs PyYAML in the `python3 -I` interpreter; without it every `check_cmd` fails the gate.
- The intent judge reads rulings from the ledger task body; a ruling kept elsewhere is not seen.
- A test run that leaves ignored output outside the cache and build-output lists (for example a
  new `*.egg-info`) changes the `ignored` map: after a judge it reads as "judge mutated worktree",
  after a writer or the coder as "ignored path written".
- The hook surface is frozen, so a change that must edit `.pre-commit-config.yaml`, a local hook
  script (or anything in its dir) or the hooks dir cannot pass the fleet. A local hook whose
  command uses a word that is neither a repo file, a binary on PATH nor a launcher subcommand
  stops every run before the test writers (8.10.26; at freeze before). The real-change scope fence likewise stops any
  change to `.github/`, IaC, Kubernetes, rulesets or secret-like paths, in every mode.
- A re-plan after `plan_wrong` saves the uncommitted work with `git commit-tree` (a plumbing commit
  object on a side branch, no hooks). That is not a `git commit`, and it is never pushed.
- The security scan needs podman or docker and the pinned image (see "Gates"). Coverage and
  mutation run for python with pytest only (8.0.0, G2, G5). Held-out examples run only on the machine that
  sealed them (8.0.0, G4). Judges receive explicit `{status: "not_run"}` markers for a gate that
  did not run, and `gates_not_run` reaches the PR opener and the result.
  The planner's `held_out_examples` never reach another role; the held-out store (8.0.0, G3)
  drops an example the plan doc quotes verbatim, but it cannot see a paraphrase in the plan doc.
- Verify tells fleet commits apart by their subject lines only; git cannot prove who made a commit.
  The plan-file checks (hash at `plan_commit` and at HEAD, no commit touching it) do not depend on
  that.
- The pr-opener role pushes the branch too. The script pushes first, so the role's push is a no-op.
- Each push attempt follows an approve, so a hook rejection costs a full coder and judge round.
- Interpreter startup hooks inside an in-worktree virtualenv are not detected. The walk skips
  `.venv`, `venv`, `.tox` and `.nox`, because an editable install writes a `.pth` file there and
  would cause a false mismatch. So a coder can drop a `.pth` or `sitecustomize.py` into such a venv
  and v1 does not see it. A planned follow-up (v1.1) hashes the startup hooks in the site-packages of
  the judge's interpreter.
- New files outside `allowed_additions` are not denied by script in v1 (the auto-mode scope fence
  checks the planned paths, not the coder's).
- A judge's test run that leaves untracked, unignored files (caches the repo does not ignore)
  changes the tree and stops the run. The workspace step adds `__pycache__/`, `.pytest_cache/` and
  `.coverage` to `info/exclude` to cut this down.
- Bytecode inside `.venv`, `venv`, `.tox` and `.nox` is not purged or checked. A pyc planted there
  for an installed module is not detected. A frozen test's pyc is caught only by name (its module
  stem); the purge, not the name check, is the main defence.
- A `.pyc` outside `__pycache__` that git does not ignore shows in `git status`. Purging it between
  the test judge and the freeze trips "worktree changed between test approval and freeze".
- Not yet executed in the real Workflow runtime; the scenario suite stubs the runtime.
- Command safety covers the commands the plan names, not the code they run. The test writers, the
  test judge, the coder and the code judge run `test_cmd` (and the coder or code judge an approved
  `check_cmd`) with the agent's normal environment, credentials included: running tests executes
  repo code, and that is inherent. What 2.0.3 adds is that the commands themselves are allowlisted,
  carry only allowlisted env names, and are approved by Max verbatim. The workflow script itself
  runs none of them.
- An approved `make` target, hook or script can still do anything its code does, and the coder can
  change that code. The allowlist only fixes the command line.
- The tracked-file and realpath checks on a `check_cmd` script are not verified by the script
  itself: an infra agent runs the fixed check program and the script trusts its report. They are
  re-run before every code-judge run, but the script's content is not judged; the code judge
  decides whether to run it.
- Obligations without a pre-push or pre-commit hook rest on the code judge's `obligations_check`
  alone. CI-only rules are caught by CI after the PR opens, not by the fleet.

## Result

Build mode, `status: "ok"`:

```json
{
  "status": "ok",
  "mode": "build",
  "reason": "...",
  "branch": "fleet/<task id>-<slug>",
  "pr_url": "...",
  "path": "full",
  "rounds": { "tests": 1, "code": 1 },
  "agents": 14,
  "capped_agents": 11,
  "loopbacks": 1,
  "cumulative": { "runs": 2, "replans": 0, "agents": 20 },
  "gates_not_run": [{ "gate": "held_out", "reason": "..." }],
  "stop_gate": null,
  "role_sha256": { "fleet-coder": "<sha256>" },
  "refreeze_log": [],
  "review": {
    "verdict": "approve",
    "blocking": [],
    "nits": [],
    "rounds": 1,
    "sweep": null,
    "model": "opus"
  },
  "auto_confirmed": false,
  "intent": null,
  "write_back": {
    "ledger": [{ "ref": "yaadgaar #622", "status": "written" }],
    "comments": []
  },
  "ledger_adapter": "yaadgaar",
  "ledger_reason": null,
  "ledger_status": "ok",
  "comment_status": "none",
  "comment_text": null,
  "gate_log": ["..."],
  "memory_notes": [{ "role": "fleet-coder", "notes": ["..."] }],
  "follow_ups": [{ "summary": "...", "path": "src/x.py" }],
  "ci": {
    "verdict": "green",
    "checks": [{ "name": "test", "state": "SUCCESS", "url": "..." }],
    "fix_rounds": 0,
    "merged": false,
    "merge_sha": null
  }
}
```

`memory_notes` collects each role's optional notes; `follow_ups` is the last accepted coder
result's optional list of work it saw and left (`[]` when none). The workflow writes neither
anywhere: they are for the caller.

`agents` is the raw count of agents the run started. `capped_agents` (9.0.13, yaadgaar `#236`) is the
count the 100-agent cap reads: `agents` less path checks, census agents, build resets, tail agents, page reads
and the run lock claim. `loopbacks` is the run's loop-back count (the count the 12-per-run cap reads; `null`
when the run has no loop state). Both are report-only: no cap, limit or stop changes.

`status: "awaiting_confirmation"` (plan mode, or build mode after `plan_wrong`) adds `tldr`,
`plan_diff`, `fleet_size`, `plan_path`, `commands`, `plan_ref` and `cumulative`; after `plan_wrong` also
`proposed_plan_change`, `plan_findings`, `superseded_ref` and `superseded_head`.

`status: "needs_human"` from a failed auto gate adds `failed_check`, `intent`, `plan_ref`,
`plan_path` and `needs_max_section`.

## Tests

The workflow logic is tested with Node's built-in runner. The harness stubs the workflow runtime
and drives scripted role responses by agent label. One test runs the embedded hasher program
against a scratch git repo.

```bash
node --test 'plugins/max/tests/*.test.mjs'
```

Node 22+. Pass files or a quoted glob: `node --test <dir>` runs the directory as one file and fails
on Node 22 and later. CI (`validate.yaml`, step "Run plugin node tests") runs every
`plugins/*/tests/*.test.mjs` on Node 24, with the list expanded by the shell.

The tests need `npx` and the npm registry (or the npx cache): `v631_dist.test.mjs` runs the pinned
esbuild through `npx --yes esbuild@<version>`, and fails, never skips, when it cannot.

## Building the workflow (6.3.1, ledger 2129)

Edit `src/build-engine.js`, never `workflows/build-engine.js`. The source holds the comments
and the `*_BEGIN` / `*_END` tables; the plugin loader registers every `workflows/*.js`, so the
source lives outside `workflows/`. The shipped workflow is a build output, committed with the
source (the plugin installs from git). After a change to the source, a program in `scripts/` or a
role file, run:

```bash
node plugins/max/scripts/build-workflow.mjs          # gen.mjs tables into src/, then workflows/
node plugins/max/scripts/build-workflow.mjs --check  # what the tests check
```

The build keeps the `export const meta` block byte for byte, cuts each other line's indentation,
and drops the empty lines and the lines that are only a `//` comment (the table markers stay).
Since 8.6.0 (ADR-1403) it then collapses the whitespace inside each line: a space or tab run
outside string, template, regex and comment text is dropped, or cut to one space where two tokens
could join (`a+ +b`, `return x`). Newlines stay, so line numbers and the column-0 definitions do
not change. The lines from a `// <NAME>_BEGIN` marker to the next `// <NAME>_END` marker stay as
they are. `scripts/changed_defs.py` (`gen_build`) is a byte-for-byte port of this build. The build
then checks that esbuild `--minify-whitespace` (pinned `ESBUILD_VERSION`, run by `npx`) gives the
same bytes for the source and the workflow, and fails when they differ (a string or comment that
spans a line) or when esbuild cannot run. The workflow must stay at most 520000 bytes (ADR-1353;
was 495000, and 480000 under ADR-1189; Claude Code skips a workflow file over 524288 bytes).

### Two workflow files from one source (8.10.0, yaadgaar #113, ADR-1627)

The build writes one dist per row of the `DISTS` table in `scripts/build-workflow.mjs`:

| File                        | Workflow           | Holds                                                                                                                         |
| --------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `workflows/build-engine.js` | `max:build-engine` | The entry for every mode: plan, probe, build mode, re-plan, preflight, lock, workspace, teardowns, and a `buildFromRef` stub. |
| `workflows/build-run.js`    | `max:build-run`    | `buildFromRef` (the build itself), a `replan` stub and the child entry.                                                       |

- One run uses both files. The engine calls the child with `workflow("max:build-run", envelope)`.
  The skill and its permission line still name `max:build-engine` only.
- The envelope and the answer go from script to script. No model relays them. The envelope carries
  `FLEET_VERSION`, a digest of the pin tables, the whole mutable module state and the build arguments.
- The child refuses a top-level call. Each side refuses the other's fleet version or pin digest.
  Any seam failure is a safety stop at gate `contract`, with no repair (ADR-1406).
- Probe mode calls the child and reports it in the `child` row of its `probe` table.
- The build's agents show in one group, `▸ max:build-run`, and the child's log lines carry the
  prefix `[max:build-run]`.
- No behaviour changed. A differential run of every scenario on the single 8.9.40 file and on the
  pair gives the same labels, prompts and results (`docs/engine-split.md` section 9).

The source stays one file. Region markers choose the file for each part:

- Lines from `// ONLY_ENGINE_BEGIN` to `// ONLY_ENGINE_END` go only to `build-engine.js`.
- Lines from `// ONLY_RUN_BEGIN` to `// ONLY_RUN_END` go only to `build-run.js`.
- The `// META_RUN_BEGIN` .. `_END` comment block is the child's meta block.
- Unmarked code goes to both files.

A new top-level declaration with no marker is in both files. That is correct, and it costs only
bytes. `v8100_split_closed` checks the markers: each file must be closed, and every declaration must
be reached from that file's entry. `v8100_split_globals` checks that every top-level value a function
writes crosses the seam.

Size rules (ADR-1627, per file):

- The hard cap is 520,000 bytes. Claude Code skips a workflow file over 524,288 bytes.
- The stop line is 480,000 bytes. A builder stops before it pushes a file over it.
- At 460,000 bytes, the next child file opens.

At 8.10.0, `build-engine.js` is about 327.5 KB and `build-run.js` about 389 KB.

8.10.4 (yaadgaar #113 PR4, #187) hardens the seam:

- An own `__proto__` key crosses as data.
- A seam failure of a build still tears down the child's build dirs and test database.
- `RUN_SHA256` (the digest of the child's source view, in `PINS_DIGEST`) refuses a same-version
  child built from other code.
- The build refuses a plan ref sealed by another fleet version, or with none sealed.
- Preflight runs `workflow_shadow.py` from the session's start directory. It stops on a user or
  project workflow file whose `meta.name` starts `max:`: Claude Code lets such a file replace
  `max:build-engine` or `max:build-run`. The check protects the child (`max:build-run`)
  only: the parent is launched by name before preflight runs. A dir or file it cannot stat is
  undecided and stops the run. Residuals: Claude Code walks from its context cwd (it follows a
  `cd`), not from the start dir; a sandbox that masks a path as ENOENT.
