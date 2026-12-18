# ccpmcwf engine split (yaadgaar #113): buildable design

Date 2026-12-12. Base: master 0c52583 (FLEET_VERSION 8.9.38). Claude Code 2.1.330.
Decision: ADR-1627. The design was written in a session scratch directory (`an/` analysis scripts, `out/` prototype dists, `spike/` probe plugin); those files are not in the repo.
Committed in 8.9.40 (PR1 and PR2 of the train, combined). Section 8 records where the build differs from this design. The split itself shipped in 8.10.0 (PR3); section 9 records it.

## 0. Result in five lines

1. Split into two workflow files: the parent `build-engine.js` (entry for every mode; plan, probe, re-plan, preflight, lock, workspace, teardown) and the child `build-run.js` (`buildFromRef` only).
2. Measured: parent 321,523 B, child 388,579 B, before about 3.5 KB of seam code each. Today: 515,338 B.
3. The parent calls the child with `workflow("ccpmcwf:build-run", envelope)`. This is one run. No model relays anything between the files.
4. The seam is additive. No existing declaration changes. `buildFromRef` in the child is AST-identical to master's.
5. Four PRs. PR1 and PR2 leave the dist byte-identical. PR3 is the split. PR4 refuses cross-version plan refs.

## 1. Feasibility spike (verified)

Sources: the 2.1.330 binary (`/nix/store/7bhxy9pajd0116rjma7gc23vx8v1dkfz-claude-code-2.1.330/bin/.claude-wrapped`), the built-in `workflow-authoring` reference, and one live headless probe (`claude -p --plugin-dir spike/pp`, cwd `spike/cwd`, run `wf_4a7031f5-128`, 0 agents, $0.015).

| Question                                | Answer                                                                                                                                                                                              | Evidence                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Several `workflows/*.js` in one plugin? | Yes. The loader reads every `*.js` file in `workflows/`.                                                                                                                                            | binary: plugin loader `readdir` + `.endsWith(".js")`; probe listed both             |
| Names                                   | `<plugin>:<meta.name>`. The file name does not matter.                                                                                                                                              | binary: `` `${a}:${u.meta.name}` ``; probe: `splitprobe:parent`, `splitprobe:child` |
| Size limit                              | 524,288 B per file (`zO`). A larger file is skipped with a warning.                                                                                                                                 | binary                                                                              |
| `workflow(name, args)` exists?          | Yes. `workflow(nameOrRef, args)` returns what the child returns.                                                                                                                                    | probe                                                                               |
| Name form inside `workflow()`           | The plugin-qualified name is required. The bare name `child` fails with "no workflow with that name".                                                                                               | probe                                                                               |
| Depth                                   | One level. `workflow()` inside a child rejects: "workflow() cannot be called from within a child workflow — nesting is limited to one level…". The parent can call children many times in sequence. | probe + binary (`mi()`)                                                             |
| Args and return                         | Each is a deep clone (JSON-like). A mutation in the child does not reach the parent. An `undefined` property is dropped. Functions cannot cross.                                                    | probe (`sent_after` unchanged, `undef` missing)                                     |
| Realm                                   | The child has its own VM context. It sees no parent global. Shared code must be duplicated in each file.                                                                                            | probe (`sees_parent_marker: undefined`)                                             |
| Child throw                             | The parent gets a new `Error` with the same `name` and `message`. `instanceof` fails and custom fields are lost. The run records a failure line.                                                    | probe (`isStop:false`, keys `name,message,stack,toString`)                          |
| Agent cap, concurrency, budget, abort   | Shared with the parent run. Runtime cap 1000 agents. `budget` is the same object.                                                                                                                   | binary (`hooks.agent`, `budget:e.budget`), reference text                           |
| Permissions                             | No new Workflow permission prompt. The child runs inside the parent's tool call. Child agents go through the same `hooks.agent`.                                                                    | binary (`ss()` has no permission check). Not probed with agents.                    |
| Display                                 | `phase()` is a no-op in a child. Every child agent is forced into one group `▸ <name>`. Child `log()` lines get the prefix `[<name>] `.                                                             | binary (`phase:d2e(()=>{})`, `{...opts, phase: r}`)                                 |
| Name resolution                         | At call time, from the session registry. A user or project workflow file with the same name replaces the plugin one if it parses.                                                                   | binary (`M()`: `E(i,d)` over plugin entries)                                        |

Not verified: whether a project file may set a `meta.name` that contains `:`. Treat it as possible (risk R4). The same exposure exists today for `ccpmcwf:build-engine`. 8.10.2: verified, it may (section 10).

## 2. The cut

### 2.1 Why a child is the only option

- `planMode` ends with `return buildFromRef(...)` for confirm auto, default and unattended (src:7454). Max's constraint keeps this in one run.
- So any file that runs plan mode must reach the build code. With no child, that file is today's 515 KB file.
- A build file with an inline re-plan and no child is 481,359 B (38.6 KB under the cap). This matches the 2026-11-24 result.
- A skill hop between files is two runs. It breaks the constraint.
- `workflow()` is the only mechanism that crosses files inside one run.

### 2.2 Measured options

Method: `an/graph.mjs` parses the real dist with acorn. It gives the exact dist bytes of each of the 745 top-level statements and a scope-aware reference graph. `an/final.mjs` sums the statements each file needs. `an/emit.mjs` wrote the two files of option T; both compile and the only dropped names they reference are the seam names.

| Option                                                 | Parent (B)  | Child (B)   | Growing file under 520,000 | Verdict                                                   |
| ------------------------------------------------------ | ----------- | ----------- | -------------------------- | --------------------------------------------------------- |
| A: build file, inline re-plan, no child                | 481,359     | -           | 38,641                     | rejected: no headroom, and plan mode still needs all code |
| W: child = `planAndAudit` only                         | 479,660     | 161,820     | 40,340                     | rejected: too little                                      |
| Z: child = plan mode + `planAndAudit`                  | 447,484     | 302,942     | 72,516                     | rejected: growing file stays large                        |
| **T: child = `buildFromRef`; re-plan stays in parent** | **321,523** | **388,579** | **131,421**                | **chosen**                                                |

T detail: 191,838 B is in both files. 126,987 B is parent-only. 194,043 B is child-only (`buildFromRef` alone is 112,841 B).
Expected after seam code and the child's own meta block: parent about 325,000 B, child about 392,000 B.

### 2.3 Decision D1: topology T

- Parent `workflows/build-engine.js`, `meta.name` `build-engine` (unchanged). It holds the entry, `main`, `planMode`, `probeMode`, `buildMode`, `replan`, `planAndAudit`, preflight, lock, workspace, the teardowns, `finishStop`, `rerunGuard`.
- Child `workflows/build-run.js`, `meta.name` `build-run`, so `ccpmcwf:build-run`. It holds `buildFromRef` and what it reaches, minus `replan`.
- Reason: most headroom on the file that grows (the build). The skill, the permission line `Workflow(ccpmcwf:build-engine)` and the run label do not change. The re-plan loop stays in the parent, so nesting never exceeds one level.
- Risk: the build's display phases collapse into one group (R2). The whole mutable state crosses the seam twice per build (R1).

### 2.4 Room for 9.0.0 (#126)

- The loop driver, the plan checkpoint and the plan-side edges go in the parent: about 195 KB free.
- Build rounds, gates and #146 go in the child: about 128 KB free (108 KB under 500,000).
- The envelope of section 3 is the serializable state that a state machine needs. 9.0.0 can add a child per state group (review, write-back and CI are the next candidates) with the same seam, the same build table and the same harness support. Nothing in this train must be rebuilt.
- The split does not wait for any 9.0.0 design point.

## 3. The trust seam

### 3.1 Decision D2: what crosses, and how

No model is on the path. `workflow()` passes a clone from script to script in one process. So there is nothing to seal against a relay. The seam protects against three other things: version skew, a direct call of the child, and state that does not survive the clone.

Parent to child (one object, the envelope):

```
{ v: FLEET_VERSION, pins: PINS_DIGEST, g: <mutable globals>, a: { input, date, tiny, lay, ws, opt } }
```

Child to parent:

```
{ v, pins, g: <mutable globals>, and exactly one of:
  out: <buildFromRef result> | stop: {status, reason, cls, gate, options, seq} | replan: <replan ctx, no function> | crash: {name, message, stack} }
```

- `g` is the full set of mutable module globals: `state` (every key, the dynamic ones too), `TOK`, `tokAt`, and any other that the inventory test of section 4.4 finds. `STRICT`, `HASH_FILES` and `EMITTED_CMDS` look init-time only; the PR3 author must confirm each.
- `PINS_DIGEST` is `sha256Hex(JSON.stringify([PROGRAM_SHA256, ROLE_SHA256, SHARED_SHA256]))`, computed in script in both files.
- The plan ref: `tiny` crosses in `a`. The child's `buildFromRef` loads and verifies the sealed ref against `tiny.ref_sha256` and `tiny.plan_commit`, as it does today in every path. `opt.full` only saves relay reads when its hash matches (src:7900). No change.
- The program and role sha pins: preflight runs once, in the parent, as today. Its results travel in `state`. The handshake proves that both files carry the same pin tables.
- The relaxed seal (`state.sealedRelaxed`, `state.relaxed`), the auto decisions (`state.autoDecisions`), the agent count (`state.agents`, `opt.agentsBase`), the lock (`state.lock`, `state.rerunKey`) and the policy travel in `state`. They are the same values the same code reads today.

### 3.2 Decision D3: checks at the seam (all are integrity checks: stop for a human, no repair, ADR-1406)

1. Child, first statement: it must be a child. `await workflow({scriptPath: ""})` must reject with the nesting text. At top level the call rejects with another text, and the child returns `needs_human`, class safety, "run /build-task". Reason: the model sees `ccpmcwf:build-run` in the workflow list; a direct call with made-up state must not build.
2. Child: `v === FLEET_VERSION` and `pins === PINS_DIGEST`, else it returns a refusal. Reason: the child is resolved at call time; a plugin update or `/reload-plugins` in mid-run can load a newer child (`FORCE_AUTOUPDATE_PLUGINS=1` is set on this machine).
3. Parent: the answer has `v`, `pins` equal to its own, a `g`, and exactly one result key, else `halt("s", "needs_human", ..., "contract")`.
4. Both: the stop class comes from the fields `cls`, `gate`, `seq` that script code set in the child. No text is parsed.

The nesting-text check is fail-closed. If a later Claude Code changes the text, every build stops with a clear reason. Probe mode calls the child with `{probe: true}` and adds a table row, so `/build-task probe` finds this before a real run.

### 3.3 Decision D4: the seam is additive (same-name stubs)

- Parent-only stub `buildFromRef(input, date, tiny, lay, ws, opt)`: build the envelope, call the child, check, adopt `g`, then: `stop` -> `throw new Stop(status, reason, from)` (the constructor already takes `from`); `crash` -> throw an `Error` with that name and message; `replan` -> `return replan(ctx)`; else `return out`.
- Child-only stub `replan(ctx)`: `return {__replan: ctx without onPlanRefs}`. Every call of `planWrong` in `buildFromRef` is a `return` (src:9350, 9771, 9945, 10004, 10016, 10082, 10211), so the value flows out as the function's result. The child entry turns it into `{replan}`.
- Child-only entry: the guard, the handshake, adopt `g`, `try { buildFromRef(...) }`, catch `Stop` and any other error, return the answer with a fresh `g`.
- Result: `planMode`, `buildMode`, `replan`, `main` and `buildFromRef` keep their text. The three call sites of `buildFromRef` and the call of `replan` do not change. Recursion (re-plan, then build again) stays in the parent.
- `onPlanRefs` only updates `frozen.git`, a local of the `buildFromRef` call that has ended. It is dead after a tail return. PR3 must prove this with the AST (no reader of `frozen` after a `planWrong` return).
- A crash in the child returns `crash` plus `g`, so the parent's `finally` still tears down the database and build dirs that the child made.

### 3.4 Decision D5: refuse a plan ref from another fleet version

- Today src:7965 only logs it. Change it to `halt("s", "needs_human", "plan ref sealed by fleet X; this is Y: re-run plan")`.
- Reason: Max's rule "no cross-version plan refs"; precedent: the plan checkpoint (`c.v !== FLEET_VERSION`, src:7165) and ADR-1216. The role prompts and schemas that sealed the ref are not the ones that build it.
- Risk: a plan that waits for confirmation across a plugin update needs a new plan run. A frozen or run-state resume across an update is refused too. This is an honest extra stop (ADR-1615 point 5).
- It is its own PR (PR4), because it changes behaviour. It is not needed for the seam: the handshake already covers skew inside one run.

### 3.5 Open questions of #113, decided

| Question                                       | Decision                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------ |
| Collapse first?                                | Done in 8.6.0.                                                                 |
| 100-agent cap per run or per task?             | Per run, unchanged. `state.agents` travels, so `MAX_AGENTS` counts both files. |
| Model relay between plan and build under auto? | None. In-process `workflow()` args.                                            |
| Double preflight cost?                         | None. Preflight, lock and workspace run once, in the parent.                   |
| Refuse cross-version refs?                     | Yes (D5, PR4).                                                                 |
| Dist names?                                    | `build-engine.js` (parent), `build-run.js` (child).                            |
| Is 49 KB enough?                               | Moot. T gives about 128 KB on the growing file.                                |

## 4. Build and test changes

### 4.1 Source and build script

- The source stays one file, `src/build-engine.js`. Decision D6: region markers, no code move.
  - `// ONLY_ENGINE_BEGIN` ... `// ONLY_ENGINE_END` and `// ONLY_RUN_BEGIN` ... `// ONLY_RUN_END`, at column 0, never nested.
  - A region is kept in its own dist and cut from the other. The marker lines are cut from every dist. Unmarked code goes to both.
  - Reason: pure line ranges. The Python twin needs no statement parser. A new unmarked function is in both files, which is correct and only costs bytes.
  - Note: `MARKER_RE` matches these names. Handle `ONLY_` markers before the table logic, in JS and in Python.
- `build-workflow.mjs`: a table `DISTS = [{name: "engine", file: "build-engine.js"}, {name: "run", file: "build-run.js"}]`; `viewFor(source, dist)` (the region filter and that dist's meta block); `buildWorkflow(source, dist)`; `buildAll(source)`; the esbuild equivalence check runs per dist on `viewFor(source, dist)`; `--check` checks every file; a dist with two top-level declarations of one name fails the build.
- Meta: the source carries two meta blocks. The parent's is first (as today). The child's sits in a `// META_RUN_BEGIN/END` comment block that `viewFor` swaps in. The child's description starts "Internal child of ccpmcwf:build-engine. Never invoke directly."
- `gen.mjs`: no change. The tables are unmarked and go to both files.
- `changed_defs.py`: `GEN_DISTS = {dist path: dist name}`; `gen_build(src, dist)` ports `viewFor` + `buildWorkflow`; `gen_fresh(rev)` needs every dist fresh; the skip at line 1764 applies to each dist path. ADR-1281 holds: a file is skipped only when fresh at base and tree. On the split PR itself the base has no second dist, so both are scanned (the safe direction).
- `changed_defs.py` is a pinned program: `PROGRAM_SHA256` regenerates. The hook pin in `hooks/census_allow.py` names `gate_tools.py` only, so no hook-surface edit is needed. No CI file changes (`validate.yaml` runs `node --test` on every test file).

### 4.2 Harness (`tests/harness.mjs`)

- `DISTS` (name -> text), `DIST` stays the parent text, `DIST_RUN` is new. `compile(src, dist)` takes a dist choice; the default is the parent.
- `runOne` gets a real `workflow` stub: a string name `ccpmcwf:build-run` compiles the child dist as a new function (own scope), passes `JSON.parse(JSON.stringify(args))`, returns a JSON clone, gives the child a `workflow` that rejects with the exact nesting text, and rejects `{scriptPath: ""}` at top level with another text. A child throw becomes a plain `Error` with name and message only.
- Child `agent`, `parallel`, `pipeline`, `log` go to the same recorders, so `calls`, `labels` and `logs` keep their order. Child `phase()` calls are recorded in `phases` too (the runtime drops them; `v8925_run_labels` gets one new case for that).
- At every crossing the stub asserts that the value is a JSON fixed point (`deepEqual(x, JSON.parse(JSON.stringify(x)))`). This runs in all 240 harness test files.
- `script.__source` (14 files): the harness runs `buildAll(__source)` and uses both results. Role-table rewrites (`GEN.withRoleTable`) apply to both texts.

### 4.3 Affected test files: 33 of 250 (32 test files and the harness), up to 38 with the five path-only files

- Build and twin (8): `v631_dist`, `size_guard`, `v860_dist_collapse`, `v701_build_parity`, `v701_generated_skip`, `v701_generated_mismatch`, `v701_other_layouts`, `v701_src_scanned`.
- Dist path in fixtures or text (3): `v701_gate_log`, `v634_plan_ref_relay`, `build_task_run`. Five more files name the path but did not match the wider grep of `an/affected.txt` and are outside the 33: `v830_ruleset_checks`, `v800_auto_flag`, `v822_upgrade_403`, `v8915_body_facts`, `v600_s1` (check each; likely a comment or fixture, no edit).
- 520,000 pins (2 more): `v503_dsn_precheck`, `v504_pycache`.
- Text greps on `DIST` (9): `v700_retired`, `v730_review_minors`, `v840_agent_types`, `v853_caller_budget_doclock`, `v890_recover`, `v8914_runtime_docs`, `v8928_census_hook`, `v892_batch_a`, `v893_batch_b` (each must name the dist that holds the text, or both).
- Direct `compile()` (7): `v600_s2`, `v610_update_coder`, `v740_ordinal_claims`, `v740_r4_gaps`, `v800_r4_gaps`, `v820_hardening`, `v8933_unproven`.
- Name and label (3): `v800_rename`, `v801_run_lock`, `v8925_run_labels`.
- The list with the reason per file: `an/affected.txt` and the grep in this session. The other 217 files run unchanged through the harness.
- New test files (5): `v8100_split_build` (two dists, regions, no duplicate names, per-dist equivalence), `v8100_split_closed` (each dist is closed; markers match reachability; pinned `acorn` through npx like esbuild, fails and never skips), `v8100_split_seam` (guard, handshake, each result kind, crash teardown), `v8100_split_globals` (inventory of mutable globals equals the envelope list), `v8100_split_twin` (Python parity for both dists).

### 4.4 Skill and docs

- `skills/build-task/SKILL.md`: no routing change. It still runs `ccpmcwf:build-engine` for plan, build and probe. One sentence: build agents show under `▸ ccpmcwf:build-run`.
- `agents/*.md` descriptions, README, `docs/build-engine-notes.md`, `docs/stop-classes.md` (two new safety stops), CHANGELOG.
- ADR to file by the orchestrator: supersede ADR-1353/1403/1494 size rules. Hard cap 520,000 B per file stays. New stop line per file: 480,000 B. New trigger: a file over 460,000 B opens the next child.

## 5. PR train

Each PR: one direct Agent dispatch (ADR-1394 style: no fleet run), own worktree, test-first, independent Opus review, CI green.

| PR  | Content                                                                                                                                                                                                                    | Dist change                                      | Proof                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| 1   | Build emits N files, N = 1. `DISTS` table, `viewFor`, per-dist equivalence, `gen_build(src, dist)`, harness `compile(src, dist)` and `DISTS`, size guard per file.                                                         | none: `workflows/build-engine.js` byte-identical | `git diff --stat` shows no dist change; `v701` parity; full suite |
| 2   | Region markers in the source, still one dist. Harness `workflow` stub with child emulation, tested with toy scripts. `v8100_split_closed` in "plan" mode: it checks the markers against reachability for the future roots. | none: markers are comments                       | dist byte-identical; closure test; full suite                     |
| 3   | The split: two stubs, child entry, envelope, guard, handshake, probe row, second dist in `DISTS`, child meta, docs. Version 8.10.0.                                                                                        | parent about 325 KB, child about 392 KB          | see 5.1                                                           |
| 4   | Refuse a plan ref sealed by another fleet version (D5).                                                                                                                                                                    | child + about 200 B                              | new scenario tests; full suite                                    |

PR #157 (+542 B, 515,880 B) fits before PR1. PR1 and PR2 add 0 dist bytes, so the 516,000 B stop line holds until PR3 removes the problem.

### 5.1 Proofs for PR3

1. Per-declaration AST equivalence (acorn, positions dropped): every top-level declaration of master's dist is identical in each new dist that carries it. Expected allowlist: empty. New declarations: the two stubs, the envelope helpers, the child entry.
2. Coverage: parent declarations ∪ child declarations = master's declarations ∪ the new ones. Nothing is dropped.
3. Closure: in each dist every free identifier resolves to a top-level name of that dist or a workflow global (`v8100_split_closed`).
4. Per-dist esbuild equivalence of `viewFor(source, dist)` and the dist (the existing check, once per file).
5. Differential run, one-off script in the PR evidence: every scenario runs on master's dist and on the split dists; `result`, `labels` and every prompt text must be equal. Allowed difference: none expected except delta 5.2.
6. The full suite on the new dists, with the JSON fixed-point assertion at every crossing.
7. Python twin parity for both dists.
8. One real smoke run after merge (probe, then a small task): it shows the child's agents, permissions and display in the real runtime. ADR-1615 already ends with a smoke run.

### 5.2 Known behaviour delta in PR3

- Correction (8.10.7, yaadgaar #189): the first bullet below was wrong. The delta does not exist. Section 7 ("D7 is not a delta") gives the proof, and `v8100_split_delta` pins it.
- Master (assumed, wrong): a `Stop` thrown inside an in-run re-plan, after `update-branch` (`state.prUpdated`), passes the catch at src:10223 and writes the CI stop code back (`ciWriteBack`, a closure of `buildFromRef`).
- Master (observed, 8.9.40): every plan_wrong site in that `try` is `return planWrong(...)` (or `return testJudgeReplan(tl)`) in an async function. A `try` does not catch the rejection of a promise that it returns, so the catch never sees that `Stop`, and `ciWriteBack` never ran for it.
- Split: the re-plan runs in the parent after the child returned. The write-back does not run, as in master. The stop itself is unchanged.
- Decision D7 (ruling, ADR-1627): accept it. A stop inside an in-run re-plan after update-branch does not run `ciWriteBack`. The path is rare (plan_wrong in a CI-fix round after update-branch), the stop outcome is still reported, and the write-back is a report, not a gate, so there is no safety cost. No seam change.

## 6. Risks

| #   | Risk                                                                                                                                                                      | Mitigation                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | A state value does not survive the clone (an `undefined` key, a function, a Map), and a check then reads a wrong value. ADR-0645: a lost field must not make a gate pass. | JSON fixed-point assertion at every crossing in all scenario tests; inventory test of mutable globals; only two `in`/`Object.keys` checks on args exist (src:7789, 10983), none on `state`. |
| R2  | Display: build phases collapse into one group; child log lines get a prefix. The dynamic phase title of #143 does not show in the child.                                  | Accept. `gate()` lines still narrate. State it in the skill. Check in the smoke run.                                                                                                        |
| R3  | The nesting text changes in a later Claude Code.                                                                                                                          | Fail-closed stop; probe row; one test pins the text.                                                                                                                                        |
| R4  | A user or project workflow file named `ccpmcwf:build-run` replaces the child.                                                                                             | Exists today for the parent. In-band proof is impossible. Follow-up task: a preflight program that refuses a `.claude/workflows/*.js` whose `meta.name` starts with `ccpmcwf:`.             |
| R5  | Child agent permissions or agent types behave differently in a child.                                                                                                     | Binary shows the same `hooks.agent` path. Not probed with agents. The smoke run decides; the train stops there if it fails.                                                                 |
| R6  | A marker is wrong: code is missing in one file.                                                                                                                           | Closure test (acorn), compile check, duplicate-name check, full suite.                                                                                                                      |
| R7  | The seam code is larger than the 3.5 KB estimate.                                                                                                                         | Even at 10 KB each the files are 332 KB and 399 KB.                                                                                                                                         |
| R8  | The fleet builds ccpm itself across the split commit: the generated-file skip sees a stale base.                                                                          | Both dists are scanned (safe). The train uses direct PRs.                                                                                                                                   |
| R9  | PR3 is large (about 100 marker pairs come in PR2; PR3 is about 250 source lines plus two regenerated dists).                                                              | Proofs 1 to 5 are mechanical; the review reads only new declarations.                                                                                                                       |

## 7. Unverified, stated plainly

- Child agents were not run in the probe (0 agents). Grouping and permissions come from the binary only.
- Whether a project `meta.name` may contain `:` (R4). 8.10.4: verified, it may; preflight checks for it (section 10). The check covers the child (`ccpmcwf:build-run`) only.
- JSON-safety of `lay`, `ws`, `opt`, the re-plan `ctx` and every `state` field: read as plain data, not proven. PR3's harness assertion proves it.
- `STRICT`, `HASH_FILES`, `EMITTED_CMDS` as init-time only.
- Seam byte counts are estimates. The 321,523 B and 388,579 B figures are exact for the statement sets, without seam code and with the parent's meta block in both.

## 8. As built in 8.9.40 (PR1 and PR2 combined)

PR3 work list (found in the review of PR #158):

- The region markers of the real source (design R9) come in PR3, with the `run` row of `DISTS`.
- `src/build-engine.js` `GENERATED_DIST` (about line 5962, checked at about line 5989) is one path. The engine halts "s" on any other `generated` entry from `changed_defs`. PR3 must make it a set that mirrors `GEN_DISTS`, or every fleet build on ccpm that changes both dists halts.
- If the census command moves to the child dist, PR3 must update the `v8928` census test.
- Code inside a `META_<TAG>` comment block becomes dist code (the child's meta block), and `changed_defs` reports it as unattributed.
- Done in 8.10.0 (security review of PR3): the generated-dist skip of `changed_defs.py` became a compare of each skipped dist's top-level definitions at base and tree (the preferred option; the minimum option, any marker edit as `unproven`, was not taken). Section 9 has the details.

- `scripts/build-workflow.mjs`: `DISTS` (one row, `engine`), `distPath`, `viewFor(source, dist, dists)`, `buildWorkflow(source, dist, dists)`, `buildAll`, `buildLines` (the old line build), `duplicateNames`. `--check` and the esbuild check run per dist, on the dist's view.
- `scripts/changed_defs.py`: `GEN_DISTS = {path: (name, meta tag)}`, `gen_view`, `gen_build(src, name, dists)`; `gen_fresh` needs every dist fresh; the skip applies to every path in `GEN_DISTS`.
- Region names: a tag is a dist name in upper case (`ONLY_ENGINE`, `ONLY_RUN`, `META_RUN`). A tag that names no row of `DISTS` fails the build. So the `ONLY_RUN` and `META_RUN` markers come in PR3, with the `run` row. This release has no marker in the source; the machinery is tested on toy sources.
- `tests/harness.mjs`: `DISTS`, `compile(src, dist)`, `makeWorkflow` (the `workflow()` emulation), `NESTING_TEXT`, `isJsonFixed`, `childDists`. A value that crosses the seam and is not a JSON fixed point fails the run, even when the script catches the error.
- Corrections to this design:
  - "PR1 and PR2 leave the dist byte-identical" holds for the build: the new build of master's source is master's dist, byte for byte. The committed dist still changes in two lines: `changed_defs.py` is a pinned program, so its `PROGRAM_SHA256` entry changes, and `FLEET_VERSION` moves to 8.9.40.
  - `v8100_split_closed` parses with the acorn that Node ships (`node --expose-internals`, `internal/deps/acorn`; Node 24 carries 8.18.0), not with an npx fetch. It fails, never skips, when that module is missing.
  - The parent's roots for the planned cut are the entry statements and `replan`: the entry reaches `replan` only through `buildFromRef`.
  - The runtime error for a child throw has own `name`, `message` and `stack` keys (the spike's `keys`), not none. The harness gives a plain `Error` with the name and the message.

## 9. As built in 8.10.0 (PR3, the split)

Sizes: `workflows/build-engine.js` 327,536 B, `workflows/build-run.js` 389,162 B (stop line 480,000 B per file).

The region markers were placed by a script, not by hand:

- It parses the source with Node's acorn and gives each top-level statement a class.
- A statement that both entries reach stays unmarked. A statement that only one entry reaches gets that file's marker.
- The parent's entry is its entry statements. The child's entry is `return await runChild(args)`.
- The parse is repeated until it reaches a fixed point: no statement changes class.
- Result: 119 marker pairs.
- One dead declaration, `FLEET_SHIM_MARKER`, is not reached by any code. Only a test reads it, from the source. It went to `ONLY_ENGINE`.

Where this release differs from sections 3 to 5:

- **The mutable state is larger than D2 says.** `v8100_split_globals` makes an inventory of every top-level name that a function body writes. The list is `state`, `TOK`, `tokAt`, `HASH_FILES` and `EMITTED_CMDS`. The last two did not appear in the design.
  - `HASH_FILES` caches the file of each hasher summary.
  - `EMITTED_CMDS` holds the program commands a prompt emitted.
  - Both now cross the seam as part of `g`. A Map crosses as its list of entries.
- **Object identity crosses the seam (`links`).** A JSON clone splits an object that two places hold into two copies. The engine depends on identity in two places:
  - `recoverOf` compares `state.buildRef !== state.launchRef`.
  - `finish()` returns `state.gateLog` itself, and the parent's teardowns then add their lines to it.
  - Without identity, a re-run got `confirm: "auto"` and teardown lines were lost. The suite found both.
  - Fix: each message lists `links`, the pairs `[path, path of first place]` of every object it holds twice. The receiver relinks them before it uses the message. A link that leads nowhere is a seam stop.
- **A refusal has its own answer shape.**
  - The child answers `{v, pins, refused}` when the version or the pin digest differs, or when the envelope is malformed.
  - At top level, the child answers like the engine's no-args return, a `needs_human` safety result, with `refused` added.
- **Two existing declarations changed. The brief asked for both.**
  - `probeMode` calls `seamProbe` and adds the `child` row.
  - `GENERATED_DIST` became `GENERATED_DISTS`, with both dist paths. Its check in `buildCallerCheck` changed to match.
  - Every other declaration of master is AST-identical in each dist that carries it.
  - The two pins `FLEET_VERSION` and `PROGRAM_SHA256` changed, as in every release.
- **`ROLE_DISPATCH` is engine-only.** The child never reads it.
  - The harness swaps a scenario's role table into a child text only when that text has the table.
  - It swaps the dispatch table into a child only when that table is present.
- **Harness changes:**
  - `logs` holds each line as the engine wrote it, with no prefix.
  - `rawLogs` holds what the runtime shows, with the `[ccpmcwf:build-run] ` prefix on child lines.
  - A fault-injected copy of the real source (it has markers) runs as its two views.
  - `onDists(s, f)` injects a fault into every dist.
  - `script.__children` replaces the shipped child.
- **The generated-dist skip in `changed_defs.py` became a definition compare (security review of this PR).**
  - The skip was the same before 8.10.0. The split made it unsafe: a marker edit moves code between dists, and no src definition changes.
  - The program still lists every skipped dist in `generated`, and it still does not scan the dist line by line.
  - It now builds the `gen_view` of the src at the base and at the tree for each skipped dist.
  - It compares the dist's top-level statements. A statement starts at a column-0 code line. The meta block counts as the definition `meta`.
  - It reports each definition whose presence or body changed in that dist, at the dist path.
  - One exception: the src scan already reports that definition at `src/build-engine.js` (path and name both match), and the dist keeps it.
  - A changed statement that declares nothing is `unattributed` at the dist. A view that does not build is `unproven`.
  - This is the preferred option of the review. The minimum option (any marker edit is `unproven`) was not taken, because it would stop every split-train change.
  - Tests: `v8100_split_gen_scan`. A same-named definition in another file no longer hides a dist move (second review).
- **D7 is not a delta.**
  - Section 5.2 expected `ciWriteBack` to stop running for a stop inside an in-run re-plan after update-branch. In master it never ran.
  - Each `planWrong` site is `return planWrong(...)` in an async function. A `try` does not catch the rejection of a promise that it returns; only `return await` is caught.
  - The differential run gave equal labels, prompts and results for that scenario on master's single dist and on the pair.
  - `v8100_split_delta` pins this result.
  - Whether master's catch was meant to write back is a separate question. It is filed as a follow-up and does not change here.

Proofs (PR3 evidence; the scripts stay in `/tmp`, as the brief says):

- Per-declaration acorn AST equality against master, with positions dropped: 1,183 declaration copies are identical to master. The differences are: the two pins every release moves (`FLEET_VERSION`, `PROGRAM_SHA256`); `probeMode` and `buildCallerCheck` with `GENERATED_DISTS` (the probe row, and the `GENERATED_DIST` item of the section 8 work list); and the two seam stubs (the engine's `buildFromRef`, the child's `replan`). The child's `buildFromRef` and the engine's `replan` are identical to master's. The engine's statements that declare nothing are master's, in order. Every master declaration is in at least one dist (`GENERATED_DIST` became `GENERATED_DISTS`).
- Closure for each dist: `v8100_split_closed`.
- esbuild equivalence for each dist: `build-workflow.mjs --check` and `v631_dist`.
- Twin parity for both dists: `v8100_split_twin`.
- A differential run of every scenario: the whole suite ran twice, each run in a copy of the branch whose harness records every `runOne` (labels, every prompt, logs, phases and result). One copy has the new pair. The other has master's source and single dist, with the two moved pins (`FLEET_VERSION`, the `changed_defs` sha), so fault-injected copies of the source run there as they did in 8.9.40. The runs of each test file were paired by their args (LCS), with temp paths normalized. 5,979 runs were paired; 5,945 are identical (57 of them on a fault-injected source); 29 differ only by the new probe row; 5 differ: 2 in the `GENERATED_DISTS` stop text (expected), and 3 in `v506_build_env` hash-diff ids that also differ between two runs of the same copy (noise). 40 runs exist only on the pair: the real-seam tests and `v8100_split_delta`. 0 runs exist only on master's file. The D7 scenario, run separately on master's file, gives equal labels, prompts and results.

## 10. As built in 8.10.4 (PR4: seam hardening, D5, yaadgaar #187)

From the review nits of PR #160:

- **`__proto__`.** `seamStrip`, `seamRelink` and `seamAdopt` write each key with `seamPut` (`Object.defineProperty`). An own `__proto__` key is data, so it crosses the seam. Before, the prototype setter dropped a string value, and an object value became the prototype. Test: `v8102_seam_hardening`.
- **Teardown after a seam failure.** Before the seam stop of a build call, `seamSalvage` gives main's teardowns what the child may have made. The stop stands (ADR-1406).
  - The build dirs: the parent's own `lay.scratch`, cleaned once. A clean of nothing reports "already gone".
  - The test database: the child's `dbTarget` from its answer (`td`, else `g.state`). It is taken only when it is a `fleet-db-*` name of this run's nonce and not `tf-local`.
  - A plain refusal (the child adopted nothing) adds nothing.
  - The child makes its answer inside a `try` and checks that it serializes. When it cannot make one, it refuses with `td`.
  - When `workflow()` rejects with no answer, no database name is known. The database ends by its own expiry.
- **The dist-compare suppression of `changed_defs.py`.** A dist finding is suppressed only for a name with exactly one column-0 declaration in the src, at base and at tree. A same-named pair (the seam stubs) can be swapped between the dists, so its dist findings always stand. A line-range or body match was not built: the uniqueness rule is the minimal sound form, and it fails closed. Test: `v8100_split_gen_scan`.
- **`isJsonFixed`** calls `assert.deepStrictEqual` by name. The `node:assert/strict` import had already made it strict, so this was no fix. A test pins it.
- **The child's code is pinned.**
  - The source carries `RUN_SHA256`, the sha256 of `viewFor(source, "run")` with that digest zeroed. `build-workflow.mjs` writes it after `gen.mjs`, and `--check` refuses a stale one.
  - `PINS_DIGEST` covers it. A child of this fleet version that was built from other code is refused.
  - This proves build skew only. A file that shadows the child can echo the digest. The #187 preflight check below is that defence.
- **D5: no cross-version plan refs.**
  - The build refuses a ref sealed by another fleet version. It also refuses a ref with no `history.preflight` record: a safety stop, "re-run plan".
  - A re-planned ref now seals the run's preflight record. Before, it sealed none, so the "missing" rule would have stopped every build of a re-planned ref.
- **R4 / #187 (a user or project workflow shadows `ccpmcwf:*`): reachable, and now checked.**
  - Evidence from the 2.1.330 binary:
    - The meta check `L()` needs only a non-empty string `meta.name`, so a `:` is allowed.
    - The user and project loader names an entry by its bare `meta.name`. The plugin loader uses `` `${plugin}:${meta.name}` ``.
    - `M()` lets a user or project entry replace a plugin entry of the same name when the script parses (`y()`, `J3a`).
    - The project dirs are each `<dir>/.claude/workflows` from Claude Code's context cwd upward (`pie("workflows")`, to home or the repo root). That context cwd follows a `cd` and `projectConfigRoot`; it is not always the session's start dir. The user dir is `<config dir>/workflows`.
  - The check protects the child (`ccpmcwf:build-run`) only (review of #161, B2). The parent `ccpmcwf:build-engine` is launched by name before preflight runs, so a file that shadows the parent has already run in its place.
  - Preflight runs `scripts/workflow_shadow.py` from the session's start directory. It reads each `*.js` meta block as Claude Code does: a pure literal, with JS string escapes decoded. It reports every top-level `name` that starts `ccpmcwf:`.
  - Tokens split at JS whitespace (Zs, NBSP, ZWNBSP) and at line terminators (CR, LF, U+2028, U+2029). Comments and the hashbang end at a line terminator. Identifiers follow the Unicode ID_Start and ID_Continue rules. A file is safe only when it is positively parsed (review of #161). That means: the meta statement comes first, and every top-level `name` holds a plain string literal. Each escape is decoded as JS decodes it; `\u{...}` takes any number of hex digits. The name does not start `ccpmcwf:`. Every other `*.js` file in a workflow dir is undecided. That covers no meta, no name, a numeric, template or expression name, and a refused escape.
  - The engine stops for a human, at gate `contract`, on any of these:
    - a shadow;
    - a file the program cannot decide (fail closed);
    - a relay whose `cwd` is not the digest-checked `session_project` cwd;
    - a relay whose `candidates` lack a `<dir>/.claude/workflows` on the walk from that cwd up to `/`;
    - a relay that read a dir it did not list.
  - A dir or a listed `*.js` that cannot be stat'ed is undecided (8.10.4, B1). Only ENOENT, ENOTDIR and a path of another type are skipped; `os.path.isdir` and `isfile` had read EACCES and EPERM as absent.
  - No digest-checked relay is a safety stop, as every relay digest or args mismatch is (8.10.4, N1). It comes before the run lock, so it is not re-run automatically.
  - Residuals:
    - a file written after preflight (the name resolves when the workflow runs);
    - a user workflow dir that lives in a remote storage backend;
    - a session whose context cwd moved (a `cd`, `projectConfigRoot`): Claude Code walks from there, preflight walks from the start dir. A scan of the start dir's subtree was not built (not cheap on a large repo, and more false stops);
    - a sandbox that masks a path as ENOENT: the program sees it as absent too.
