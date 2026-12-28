# Stop classes of build-engine.js (max 9.0.29)

yaadgaar #108 step 5, ADR-1397. Every stop site of `src/build-engine.js` names its stop class in
script code, as the first argument of `halt`, `stop` or `planFindingsStop`. No LLM sets or
changes a class at run time. The run result carries the class as `stop_class`, next to
`stop_gate` (null on `ok` and `awaiting_confirmation`).

This file is generated: run `node plugins/max/tests/stop_classes_doc.mjs` after a change to a
stop site. `tests/v880_stop_class.test.mjs` fails when the file is not the source's table.

<!-- prettier-ignore -->
| Code | Class | Meaning (ADR-1397) |
| --- | --- | --- |
| `"s"` | safety | Always stops. Never repaired or re-run automatically. |
| `"m"` | mechanical | A deterministic script repair with no judgment. No call site uses it in 8.8.0; `resume_with` is mechanical. |
| `"t"` | transient | One retry is reasonable. |
| `J_<NAME>` | judgment | One bounded repair round, then needs_human with the 2-3 options the const carries. |

Rules:

- When a site is not clearly mechanical, judgment or transient, it is safety.
- Safety covers: the hook surface, IaC, hash, freeze, fingerprint and ownership, the scope fence, the
  command allowlist, the DSN rule, secret paths, the work-owner merge rule, intent refusals, role,
  contract and program identity, relay digest or args mismatches, run-state, plan-ref and checkpoint
  trust, version and legacy refs, push access, the agent cap and the run budget.
- The run budget is safety, not its own class: safety is the only class that is never repaired or
  re-run, which is what a spent budget needs. Its stop still returns its options.
- A null agent result is transient only for a read-only (judge) step; a write step's null is safety
  (its first attempt may have written).
- A hook-surface stop is transient only for ruleset_surface.py's own error shape with no HTTP
  status; hook_surface.py makes no GitHub call, and its errors name repo files.
- 8.8.0 changes no behaviour except the hook_surface text above: no stop becomes a repair. Step 6
  (8.9.0: `recover` on every stop result and the skill re-run) keys on this class only.

Counts of the call sites (a two-class site counts in both): safety 370, judgment 35, transient 5, mechanical 0, per caller 3; 408 sites. The
three stops that return without `halt` are listed after the table.

<!-- prettier-ignore -->
| # | Function | Gate | Class | Site | Reason |
| --- | --- | --- | --- | --- | --- |
| 1 | `requireProgram` | stopGate \|\| contract | safety | label + ": " + p | the program relay is missing or reports an error (program identity) |
| 2 | `formatFiles` | - | safety | label + " returned no ran/stable/files/changed/refused" | relay contract: a required field is missing or malformed |
| 3 | `formatFiles` | - | safety | label + " returned no hook_failed/hook_failures/hook_head/hook_sha256/hook_timeout/fix_timeout/unknown_hooks/c | relay contract: a required field is missing or malformed |
| 4 | `formatFiles` | - | safety | label + ": the relayed result" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 5 | `formatFiles` | policy | safety | label + ": the policy's pre_freeze_hooks id(s) cannot run at the pre-commit stage: " + r.unknown_hooks.join("; | policy file error |
| 6 | `formatFiles` | hooks | safety | label + ": the fixer hook runs ran out of time (each run at most " + FIX_RUN_TIMEOUT + " s, at most 3 runs); n | hook surface or hook run (hook rule) |
| 7 | `formatFiles` | hooks | safety | label + ": the pre-freeze hook check phase ran out of time: " + r.hook_timeout.join(", ") + " (each run at mos | hook surface or hook run (hook rule) |
| 8 | `formatFiles` | hash | safety | label + ": the program read the frozen map " + JSON.stringify(r.frozen_map) + ", not " + frozenList.sha | a hash, freeze or refs check (hash rule) |
| 9 | `formatFiles` | contract | safety | label + " returned no purged/purged_paths" | a role, program or agent identity or contract mismatch |
| 10 | `formatFiles` | hash | safety | label + ": hook config, a hook entry or a symlinked path differs from HEAD: " + logPath(r.refused.join(", "))  | a hash, freeze or refs check (hash rule) |
| 11 | `formatFiles` | contract | safety | label + " returned no frozen_changed list" | a role, program or agent identity or contract mismatch |
| 12 | `formatFiles` | hash | safety | label + ": a fixer hook changed frozen path(s) " + logPath(frozenHit.join(", ")) + " after freeze; never accep | a hash, freeze or refs check (hash rule) |
| 13 | `formatFiles` | scope | safety | label + ": the fixer hooks changed path(s) outside the files they were given (" + logPath(allow.join(", ")) +  | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 14 | `formatFiles` | commit | safety | label + ": the fixer hooks still rewrite files after 3 runs: " + logPath(changed.join(", ")) | the commit or its tree is not the checked one |
| 15 | `chunkRounds` | stopGate | safety | lbl + ": the relay has status " + r.status + " and bad_chunks " + JSON.stringify(bad) + " (status ok and bad_c | chunk files do not hash to their sha256 (hash rule) |
| 16 | `chunkRounds` | stopGate | safety | lbl + ": the relayed bad_chunks " + JSON.stringify(bad) + " are not chunk numbers of the " + what + " (0.." +  | chunk files do not hash to their sha256 (hash rule) |
| 17 | `chunkRounds` | stopGate | safety | lbl + ": chunk(s) " + ids.join(", ") + " still do not match their sha256 after " + MAX_CHUNK_RETRIES + " rewri | chunk files do not hash to their sha256 (hash rule) |
| 18 | `ghEnsure` | contract | safety | label + ": gh check unusable: " + gp | a role, program or agent identity or contract mismatch |
| 19 | `resetBuild` | - | safety | label + " returned " + (r ? r.status + ": " + (r.reason \|\| "no reason") : "no result") + "; the build dirs w | not clearly mechanical, judgment or transient (conservative default) |
| 20 | `resetBuild` | - | safety | label + ": the relayed result" + NOT_DIGEST + " or its arguments; the build dirs were not emptied" | relay digest or args mismatch: the copy may be altered |
| 21 | `purgeBytecode` | - | safety | label + " returned no purged count" | relay contract: a required field is missing or malformed |
| 22 | `purgeBytecode` | contract | safety | label + ": the relayed purge result" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 23 | `pathCheck` | iac | safety | NOT_SHIMMED + " (" + what + rp + ")" | IaC rule: an IaC change or an unshimmed IaC tool |
| 24 | `pathCheck` | iac | safety | NOT_SHIMMED + " (" + at + "PATH has entries the agent shell resolves differently: " + pc.path_problems.map(Str | IaC rule: an IaC change or an unshimmed IaC tool |
| 25 | `pathCheck` | iac | safety | NOT_SHIMMED + " (" + at + real.join(", ") + ")" | IaC rule: an IaC change or an unshimmed IaC tool |
| 26 | `pathRecheckEnd` | iac | safety | NOT_SHIMMED + " (the PATH re-check " + label + " could not complete: it returned no result)" | IaC rule: an IaC change or an unshimmed IaC tool |
| 27 | `pathRecheckEnd` | iac | safety | NOT_SHIMMED + " (the PATH re-check " + label + " could not complete: it returned " + r.status + ": " + (r.reas | IaC rule: an IaC change or an unshimmed IaC tool |
| 28 | `halt` | (stop) | per caller | msg | passes its caller's class on (each caller names one) |
| 29 | `edge` | - | safety | "internal: edge " + id + " round " + n + " is outside its cap " + (e ? e[2] : "(no such edge)") | internal invariant |
| 30 | `edge` | - | safety | "internal: edge " + id + " is not in FP_EDGES" | internal invariant |
| 31 | `budgetStop` | budget | safety | "run budget: " + n + " output tokens of " + cap + " spent before " + at | run budget: never auto-repaired (ADR-1397 budget next to the cap) |
| 32 | `reserve` | cap | safety | "agent cap " + MAX_AGENTS + " reached: " + capped() + " dispatched, " + n + " more needed for " + what | agent cap |
| 33 | `infraCall` | contract | safety | label + ": the prompt runs shipped program(s) " + ps.missing.join(", ") + " that PROGRAM_SLOTS does not place  | a role, program or agent identity or contract mismatch |
| 34 | `infraModel` | - | safety | "no INFRA_TIER entry for agent label " + label | install or preflight identity |
| 35 | `agentT` | contract | safety | "agent " + (opts && opts.label) + " has no max agent type (" + JSON.stringify(opts && opts.agentType) + ")" | a role, program or agent identity or contract mismatch |
| 36 | `gitdirStop` | integrity | safety | label + ": a program's gitdir check refused the worktree: its .git file does not name the worktree's own git d | a worktree's .git file does not name the worktree's own git dir (git reads would follow another repo) |
| 37 | `dispatch` | - | transient / safety | "agent " + label + " returned no result" | a null result: transient for a read-only (judge) step, after its one retry.read (9.0.8: one tier up; 8.7.0 retried on the same tier); safety for a write step, whose first attempt may have written |
| 38 | `roleAgent` | contract | safety | "role " + role + " (" + label + "): agent type " + opts.agentType + " is not its ROLE_AGENT type " + at | a role, program or agent identity or contract mismatch |
| 39 | `roleAgent` | contract | safety | "role " + role + " has no DISPATCH tier from preflight" | a role, program or agent identity or contract mismatch |
| 40 | `callRole` | - | transient / safety | "agent " + label + " returned no result" | a null role result: transient for a judge-type role (read only), after its one retry.read (9.0.8, one tier up); safety for a writer or coder (its attempt may have written) |
| 41 | `retryOnDrift` | - | transient / safety | "agent " + rl + " returned no result" | a null role result: transient for a judge-type role (read only), after its one retry.read (9.0.8, one tier up); safety for a writer or coder (its attempt may have written) |
| 42 | `checkRole` | role | safety | roleStatusText(role, r) + " (also: " + drift + ")" | a role or step reported a stop, or its output is unusable; cause unknown |
| 43 | `checkRole` | contract | safety | drift | a role, program or agent identity or contract mismatch |
| 44 | `requireOk` | role | safety | who + " returned " + r.status + ": " + (note \|\| r.reason \|\| "no reason") | a role or step reported a stop, or its output is unusable; cause unknown |
| 45 | `hasher` | relay-size | safety | "hasher " + label + ": the hasher output is over the 65536-byte relay cap" + (m ? " (largest: " + m[1] + ")" : | the hasher output is over the relay cap: paging needs a hasher.py change, and a re-run would overflow again |
| 46 | `hasher` | - | safety | "hasher " + label + " failed: " + (r.reason \|\| "incomplete output") | the hasher view is unusable (hash rule) |
| 47 | `hasher` | - | safety | "hasher " + label + " failed: the relayed maps do not match the program's digest (a key was dropped or changed | the hasher view is unusable (hash rule) |
| 48 | `hasher` | hash | safety | "hasher " + label + ": " + sm | the hasher view is unusable (hash rule) |
| 49 | `hasher` | - | safety | "hasher " + label + " failed: the " + m + " summary " + JSON.stringify(g) + " is not {count, sha256, file" + ( | the hasher view is unusable (hash rule) |
| 50 | `hasher` | refs | safety | "hasher " + label + ": " + rr[0].slice(FLEETREF.length) + " exists; replacement objects could change what a se | the hasher view is unusable (hash rule) |
| 51 | `hasher` | - | safety | "hasher " + label + " failed: the relayed own ref prefixes " + JSON.stringify(r.own_refs) + " are not this run | the hasher view is unusable (hash rule) |
| 52 | `hasher` | - | safety | "hasher " + label + " failed: the foreign_refs summary " + JSON.stringify(fr) + " is not {count, sha256, file, | the hasher view is unusable (hash rule) |
| 53 | `hasher` | - | safety | "hasher " + label + " failed: the inline git map holds another run's ref " + stray.slice(FLEETREF.length) | the hasher view is unusable (hash rule) |
| 54 | `relayPaged` | sg | safety | msg | not clearly mechanical, judgment or transient (conservative default) |
| 55 | `relayPaged` | relay-size | safety | label + ": the " + key + " list (" + v.count + " entries) is " + v.pages + " pages of " + PAGE_CP + " characte | not clearly mechanical, judgment or transient (conservative default) |
| 56 | `relayPaged` | cap | safety | "page read cap " + MAX_PAGE_READS + " reached: " + state.pages + " page reads in this run; " + pl + " not run" | agent cap |
| 57 | `expandKeys` | errGate | safety | "hasher maps " + tag + ": the " + maps.join(", ") + " map(s) changed and the key list is unavailable: " + why  | the hasher view is unusable (hash rule) |
| 58 | `infra` | - | safety | label + " returned " + (note && ["failed", "needs_human"].indexOf(r.status) < 0 ? "(withheld)" : r.status) + " | not clearly mechanical, judgment or transient (conservative default) |
| 59 | `judged` | fingerprint | safety | "judge mutated worktree: " + role + " (" + label + ") changed " + logPath(what.join(", ")) + "; verdict discar | the worktree changed under a step (fingerprint rule) |
| 60 | `workflowShadowCheck` | contract | safety | "preflight: no digest-checked workflow_shadow relay, so a user or project workflow that replaces " + PLUGIN_NA | a role, program or agent identity or contract mismatch |
| 61 | `workflowShadowCheck` | contract | safety | "preflight: workflow_shadow ran in " + list([w.cwd]) + ", not in the session's start directory (" + (sjCwd === | a role, program or agent identity or contract mismatch |
| 62 | `workflowShadowCheck` | contract | safety | "preflight: workflow_shadow did not list every workflow dir of the start-dir walk: " + (missing.length ? list( | a role, program or agent identity or contract mismatch |
| 63 | `workflowShadowCheck` | contract | safety | "preflight: workflow_shadow read " + list(extra) + ", which it did not list; run /build-task again" | a role, program or agent identity or contract mismatch |
| 64 | `workflowShadowCheck` | contract | safety | "preflight: a user or project workflow file has a meta.name that starts " + PLUGIN_NAME + ": and would run in  | a role, program or agent identity or contract mismatch |
| 65 | `workflowShadowCheck` | contract | safety | "preflight: workflow_shadow could not read the meta.name of these user or project workflow files (fail closed) | a role, program or agent identity or contract mismatch |
| 66 | `preflightStep` | contract | safety | "preflight: " + sp.problem + " (after one retry); the scripts on disk were not checked, so re-run /build-task" | a role, program or agent identity or contract mismatch |
| 67 | `preflightStep` | contract | safety | "preflight: scripts_dir unusable: " + sp.problem + "; install " + PLUGIN_NAME + " " + FLEET_VERSION + " from t | a role, program or agent identity or contract mismatch |
| 68 | `preflightStep` | contract | safety | "role " + role + " has no usable DISPATCH line (" + JSON.stringify(line \|\| null) + "); no tier is hardcoded" | a role, program or agent identity or contract mismatch |
| 69 | `runGate` | gates | safety | label + ": gate " + bad().join(", ") + " erred or relayed no digest-checked result twice" | a gate result is missing or refused |
| 70 | `runGate` | gates | safety | label + ": gate " + g + " " + x.status + " (" + x.reason + ")" + (p ? " after an earlier round's result" : "") | a gate result is missing or refused |
| 71 | `uvWarm` | fingerprint | safety | "the uv cache warm changed the worktree (" + label + "); the build stops before the coder" | the worktree changed under a step (fingerprint rule) |
| 72 | `uvWarm` | contract | safety | label + ": the relayed lock_check" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 73 | `uvWarm` | gates | safety | "uv.lock is stale or missing for the worktree's pyproject.toml (uv lock --check exit 1, " + label + "); the wa | the worktree's uv.lock is stale or missing (uv lock --check exit 1): a warm would rewrite it, and the gates would run on a lock nobody made; a human re-locks |
| 74 | `heldOutRun` | role | safety | label + " returned " + st | a role or step reported a stop, or its output is unusable; cause unknown |
| 75 | `heldOutRun` | contract | safety | label + ": contract drift" | a role, program or agent identity or contract mismatch |
| 76 | `heldOutRun` | gates | safety | label + ": " + why | a gate result is missing or refused |
| 77 | `toolProbe` | fingerprint | safety | "judge mutated worktree: " + PROBE_ROLE + " (" + label + ") changed " + logPath(what.join(", ")) + "; verdict  | the worktree changed under a step (fingerprint rule) |
| 78 | `toolProbe` | role | safety | label + " returned " + st | a role or step reported a stop, or its output is unusable; cause unknown |
| 79 | `toolProbe` | contract | safety | label + ": contract drift" | a role, program or agent identity or contract mismatch |
| 80 | `toolProbe` | contract | safety | label + ": " + why | a role, program or agent identity or contract mismatch |
| 81 | `pushProbe` | push | safety | "no push access to origin for " + lay.branch + ": " + JSON.stringify(r.auth_line \|\| r.result) + " (git push  | push access is not known or is refused |
| 82 | `workspaceStep` | - | safety | "workspace returned no default_branch/base_ref" | relay contract: a required field is missing or malformed |
| 83 | `workspaceStep` | - | safety | "workspace found no origin remote owner/name (remote_slug)" | repo or branch identity |
| 84 | `workspaceStep` | - | safety | "fleet branch equals the default branch " + ws.default_branch | repo or branch identity |
| 85 | `workspaceStep` | - | safety | "workspace: the digest-checked gh check read origin " + o + ", but the workspace relayed remote_slug " + ws.re | repo or branch identity |
| 86 | `lockClaim` | - | safety | "infra:run-lock: relay off its digest or args" | relay digest or args mismatch: the copy may be altered |
| 87 | `lockClaim` | - | safety | "task " + task + " is held by run " + h.nonce + " (" + h.mode + ", started " + h.started + "); a closed sessio | another run holds this task (ownership) |
| 88 | `branchSlug` | - | safety | "infra:fleet-branch: the relay" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 89 | `branchSlug` | - | safety | "several fleet branches of task " + names.taskId + " and none is " + br(d) + ": " + s.map(br).join(", ") + ";  | repo or branch identity |
| 90 | `normCriteria` | - | safety | m | a sealed plan's criteria break the contract (build mode; plan mode routes these to the planner) |
| 91 | `normCriteria` | commands | safety | "criterion " + id + " " + ta | a sealed plan's criteria break the contract (build mode; plan mode routes these to the planner) |
| 92 | `testableOf` | - | judgment | "full path but no testable criteria (all [manual])" | no criterion names a test file: the task or plan needs a human edit |
| 93 | `runtimeDocsSealed` | callers | safety | "plan ref " + refName + ": the sealed runtime-doc list is refused: " + p | plan-ref trust: the runtime-doc list sealed in the plan ref is not a valid list |
| 94 | `runtimeDocsSealed` | callers | safety | "plan ref " + refName + ": " + RUNTIME_DOCS_FILE + " at origin/" + defaultBranch + " no longer lists the seale | the default branch dropped a runtime-doc glob the plan sealed: the build would treat those files as docs (a human restores the glob or re-plans) |
| 95 | `runtimeDocsStep` | callers | safety | label + ": no runtime_docs relay (the " + RUNTIME_DOCS_FILE + " read)" | relay contract: the runtime-doc read (runtime_docs.py) is missing from the relay |
| 96 | `runtimeDocsStep` | callers | safety | label + ": the relayed " + RUNTIME_DOCS_FILE + " read" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 97 | `runtimeDocsStep` | callers | safety | at + " refused: " + t.error | the repo's .fleet-runtime-docs.json at origin is malformed or git cannot read it (the program's error): a human fixes the file or the repo |
| 98 | `runtimeDocsStep` | callers | safety | at + " refused: it lists " + cfg.length + " globs; at most " + room + " (64 with the default " + RUNTIME_DOCS_ | the repo's .fleet-runtime-docs.json lists more globs than callers.py takes with the default: a human trims the file |
| 99 | `runtimeDocsStep` | callers | safety | at + " refused: " + p | a glob in the repo's .fleet-runtime-docs.json breaks the glob rules: a human fixes the file |
| 100 | `callerGrep` | - | safety | lb + " returned " + r.status + ": " + (r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 101 | `callerGrep` | - | safety | lb + " returned no occurrences map or capped list" | relay contract: a required field is missing or malformed |
| 102 | `callerGrep` | - | safety | lb + " returned no occurrence list for " + n | relay contract: a required field is missing or malformed |
| 103 | `callerGrep` | - | safety | lb + ": the relayed occurrences do not match the program's digest (a hit was dropped or changed in the copy)" | relay digest or args mismatch: the copy may be altered |
| 104 | `callerGrep` | - | safety | lb + ": " + OTHER_ARGS + " (" + JSON.stringify(r.args === undefined ? null : r.args) + ")" | relay digest or args mismatch: the copy may be altered |
| 105 | `callerDisk` | callers | judgment | fl + ": the caller summary of " + part[0] + " is over the " + CALLER_SUMMARY_CAP_ONE + "-byte summary cap; the | one symbol has too many callers to relay: a narrower name or scope is a human choice |
| 106 | `callerDisk` | - | safety | fl + " returned " + r.status + ": " + (r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 107 | `callerDisk` | - | safety | fl + ": the relayed summary" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 108 | `callerDisk` | - | safety | fl + ": " + OTHER_ARGS + " (" + JSON.stringify(r.args === undefined ? null : r.args) + ")" | relay digest or args mismatch: the copy may be altered |
| 109 | `callerDisk` | - | safety | fl + ": the callers file " + JSON.stringify(r.file === undefined ? null : r.file) + " is not " + pre + "<64 lo | relay contract: a required field is missing or malformed |
| 110 | `callerDisk` | - | safety | fl + ": the summary has no valid entry for " + s | relay contract: a required field is missing or malformed |
| 111 | `callerDisk` | - | safety | fl + ": the summary has no capped or doctest_md string list" | relay contract: a required field is missing or malformed |
| 112 | `callerDisk` | - | safety | lb + ":read:paths: the read occurrences of " + s + " do not match the summary count or sha256" | relay digest or args mismatch: the copy may be altered |
| 113 | `callerDisk` | - | safety | lb + ":read:all: the read occurrences of " + s + " do not match the summary count or sha256" | relay digest or args mismatch: the copy may be altered |
| 114 | `callerDisk` | - | safety | lb + ":read:all: the auto hits of " + s + " do not match the summary auto_count" | relay digest or args mismatch: the copy may be altered |
| 115 | `callerReadParts` | - | safety | rl + " returned " + r.status + ": " + (r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 116 | `callerReadParts` | - | safety | rl + ": the relayed page" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 117 | `callerReadParts` | - | safety | rl + ": " + OTHER_ARGS + " (" + JSON.stringify(r.args === undefined ? null : r.args) + ")" | relay digest or args mismatch: the copy may be altered |
| 118 | `callerReadParts` | - | safety | rl + ": the read page does not match the request (part " + part + ", page " + k + " of " + pages + ", symbols  | relay digest or args mismatch: the copy may be altered |
| 119 | `callerCheck` | - | safety | label + ": the program listed " + JSON.stringify(h) + " as auto dont_care for " + n + ", which the script's do | a program's output breaks the script's own rules (program contract) |
| 120 | `buildCallerCheck` | - | safety | label + " returned no defs, excluded, unclassified, unattributed or unproven list" | a program's output breaks the script's own rules (program contract) |
| 121 | `buildCallerCheck` | - | safety | label + " returned no generated list (an array of path strings)" | a program's output breaks the script's own rules (program contract) |
| 122 | `buildCallerCheck` | - | safety | label + " returned no src_new list (an array of {name, at})" | a program's output breaks the script's own rules (program contract) |
| 123 | `buildCallerCheck` | - | safety | label + ": the relayed lists do not match the program's digest (a definition was dropped or changed in the cop | a program's output breaks the script's own rules (program contract) |
| 124 | `buildCallerCheck` | - | safety | label + ": generated names " + p + ", not a fleet dist " + GENERATED_DISTS.join(" or ") | a program's output breaks the script's own rules (program contract) |
| 125 | `buildCallerCheck` | callers | safety | "build caller check " + label + ": the approved tree " + tree + " changes code the sealed changed_symbols does | a program's output breaks the script's own rules (program contract) |
| 126 | `hookReadStop` | hooks | transient / safety | "hook surface cannot be computed (" + err + "); " + (t ? "transient GitHub read failure; re-run" : "hook chang | only ruleset_surface.py reads GitHub: its own error shape with no HTTP status (gh crashed or timed out) is transient; a hook_surface error (it names repo files) and any other error are safety |
| 127 | `hookSurface` | - | safety | label + ": the relayed surface" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 128 | `hookSurface` | - | safety | label + ": " + OTHER_ARGS | relay digest or args mismatch: the copy may be altered |
| 129 | `surfaces` | - | safety | label + " returned " + r.status + ": " + (r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 130 | `hookGate` | hooks | safety | "hook changes must be a separate PR (Max's rule): " + what + " touches " + hooks.map(why).join(", ") + " and " | hook surface or hook run (hook rule) |
| 131 | `hookGate` | hooks | safety | "hook change needs Max's confirmation: " + what + " touches " + hooks.map(why).join(", ") | hook surface or hook run (hook rule) |
| 132 | `rulesetSurface` | - | safety | label + ": the relayed surface" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 133 | `rulesetSurface` | - | safety | label + ": " + OTHER_ARGS | relay digest or args mismatch: the copy may be altered |
| 134 | `prConvention` | - | safety | label + ": the relayed convention" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 135 | `planFindingsStop` | stopGate \|\| plan | per caller | what + why + ": " + withheldText(findings, plan) + afterRounds(ctx) | passes its caller's class on (each caller names one) |
| 136 | `planFindingsStop` | stopGate \|\| plan | per caller | what + why + ": " + (shown.join("; ") \|\| fallback \|\| what) + (findings.length > shown.length ? "; and " +  | passes its caller's class on (each caller names one) |
| 137 | `planAndAudit` | contract | safety | "infra:unpark-plan: the relay" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 138 | `planAndAudit` | - | safety | "scope-and-plan returned no plan_path/criteria" | relay contract: a required field is missing or malformed |
| 139 | `planAndAudit` | - | safety | "scope-and-plan plan_path " + (wh ? "(" + wh + ")" : JSON.stringify(plan.plan_path)) + " " + ppBad | plan path mismatch (contract) |
| 140 | `planAndAudit` | - | safety | "planner wrote another path than the ingested plan " + ctx.brief.plan_path + " (" + wh + ")" | plan path mismatch (contract) |
| 141 | `planAndAudit` | - | safety | "planner wrote " + planPath + " but the ingested plan is " + ctx.brief.plan_path + " (an existing plan is upda | plan path mismatch (contract) |
| 142 | `planAndAudit` | commands | safety | "test_cmd refused: " + (wh ? wh : tcProblem + ": " + JSON.stringify(tc0.command)) | command allowlist |
| 143 | `planAndAudit` | commands | safety | "wraps_tools refused: " + wtProblem | command allowlist |
| 144 | `planAndAudit` | commands | safety | wh ? "a criterion's test args refused: " + wh : "criterion " + String((c && c.id) \|\| "") + " " + ta | command allowlist |
| 145 | `planAndAudit` | scope | safety | wh ? "scope check failed: " + sec.length + " path(s); " + wh : "scope check failed: " + sec.join("; ") | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 146 | `planAndAudit` | scope | safety | SEC_W[secK][0] + " in the plan scope" | a secret-like, dot-segment, backtick or control-character path in the plan scope; the planner gets one re-plan round (scope rule) |
| 147 | `planAndAudit` | contract | judgment | "role scope-and-plan contract drift" | the planner's output breaks its contract after the re-plan rounds (8.5.5 routes these to the planner first) |
| 148 | `planAndAudit` | - | judgment | "criteria refused" | criterion ids or test_files the planner did not fix in its rounds |
| 149 | `planAndAudit` | - | judgment | "criteria hold an invisible or confusable character" | a criterion holds a confusable character the planner did not fix |
| 150 | `planAndAudit` | - | judgment | "changed_symbols caller map refused" | the caller map is incomplete after the re-plan rounds (a narrower scope is a human choice) |
| 151 | `planAndAudit` | - | judgment | "changed_symbols dropped a symbol of an earlier round" | the caller map is incomplete after the re-plan rounds (a narrower scope is a human choice) |
| 152 | `planAndAudit` | contract | safety | surfL + ": the relayed plan_dsn" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 153 | `planAndAudit` | db | safety | "plan doc holds a test DSN URL" | a DSN in the plan doc (DSN rule) |
| 154 | `planAndAudit` | contract | safety | surfL + ": the relayed runner_cfg" + NOT_DIGEST + ", hasher sha256 or arguments" | relay digest or args mismatch: the copy may be altered |
| 155 | `planAndAudit` | hash | safety | "runner config refused" | a planned runner config the freeze would refuse (hash rule); the planner gets re-plan rounds |
| 156 | `planAndAudit` | - | safety | "npm test_cmd" | the test command would resolve outside the worktree (command rule) |
| 157 | `planAndAudit` | - | safety | "npx test_cmd" | the test command would resolve outside the worktree (command rule) |
| 158 | `planAndAudit` | - | judgment | "changed_symbols misses or misplaces occurrences" | the caller map is incomplete after the re-plan rounds (a narrower scope is a human choice) |
| 159 | `planAndAudit` | - | safety | fmtLabel + " returned no changed_paths list" | relay contract: a required field is missing or malformed |
| 160 | `planAndAudit` | contract | safety | fmtLabel + ": the relayed format result" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 161 | `planAndAudit` | hooks | safety | fmtLabel + ": hook config, a hook entry or a symlinked path differs from HEAD: " + (wh ? ff.refused.length + " | hook surface or hook run (hook rule) |
| 162 | `planAndAudit` | hooks | safety | fmtLabel + ": pre-commit is not installed; the plan doc cannot run the repo's hooks" | hook surface or hook run (hook rule) |
| 163 | `planAndAudit` | hooks | safety | fmtLabel + ": the repo's hooks " + (ff.fix_timeout ? "ran out of time" : !ff.stable ? "still rewrite the plan  | hook surface or hook run (hook rule) |
| 164 | `planAndAudit` | scope | safety | fmtLabel + ": the hooks changed paths other than the plan: " + (wh ? fmtOther.length + " path(s) (" + wh + ")" | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 165 | `planAndAudit` | contract | safety | fmtLabel + ": the relayed dsn_check" + NOT_DIGEST | relay digest or args mismatch: the copy may be altered |
| 166 | `planAndAudit` | contract | safety | fmtLabel + ": plan_dsn ran on other arguments (" + JSON.stringify(dc.args === undefined ? null : dc.args) + ") | a role, program or agent identity or contract mismatch |
| 167 | `planAndAudit` | db | safety | "plan doc holds a test DSN URL" | a DSN in the plan doc (DSN rule) |
| 168 | `planAndAudit` | scope | safety | fmtLabel + ": the resumed plan doc hashes " + dc.plan_sha256 + ", audited " + rs.sha | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 169 | `planAndAudit` | audit | judgment | "plan-audit verdict " + audit.verdict | the plan audit refused the plan after the re-plan rounds |
| 170 | `planAndAudit` | audit | judgment / safety | "plan-audit verdict " + vtext + afterRounds(ctx) | the plan audit did not approve (a human reads its findings); a missing verdict is a relay contract break (safety) |
| 171 | `planAndAudit` | intent | safety | "plan sweep verdict weakening" | the plan sweep found a weakening (intent rule) |
| 172 | `commitPlanAndRef` | - | safety | stLabel + ": the relayed plan hash" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 173 | `commitPlanAndRef` | - | safety | stLabel + " returned no usable plan_sha256" | relay contract: a required field is missing or malformed |
| 174 | `commitPlanAndRef` | - | safety | stLabel + ": " + planSectionsProblem(st.plan_hash) | not clearly mechanical, judgment or transient (conservative default) |
| 175 | `commitPlanAndRef` | scope | safety | stLabel + ": plan doc changed after audit: " + stagedSha + ", audited " + ctx.auditedSha | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 176 | `commitPlanAndRef` | - | safety | label + " returned " + r.status + ": " + ((ctx.withheld && WITHHELD_NOTE) \|\| r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 177 | `commitPlanAndRef` | commit | safety | label + ": the relayed plan commit, base and tag object do not match the program's digest (" + (ctx.withheld ? | relay digest or args mismatch: the copy may be altered |
| 178 | `commitPlanAndRef` | scope | safety | label + ": the worktree is not clean after the plan doc left it: " + (ctx.withheld ? r.dirty.length + " path(s | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 179 | `commitPlanAndRef` | - | safety | "infra:verify-plan-commit" + sfx + ": the sealed plan's open decisions are " + odState(sections) + ", the stag | not clearly mechanical, judgment or transient (conservative default) |
| 180 | `verifyPlanCommit` | commit | safety | label + ": " + problem + "; the plan commit " + w.plan_commit + " and ref " + refName + " stay unverified (bui | plan-ref trust: the plan commit or ref is not the sealed one |
| 181 | `verifyPlanCommit` | commit | safety | label + ": plan commit " + pf.commit + " on " + pf.parent + " with HEAD " + pf.head + ", not " + w.plan_commit | plan-ref trust: the plan commit or ref is not the sealed one |
| 182 | `verifyPlanCommit` | - | safety | label + ": the committed plan hashes " + v.plan_hash.plan_sha256 + ", the staged plan " + stagedSha | plan-ref trust: the plan commit or ref is not the sealed one |
| 183 | `verifyPlanCommit` | scope | safety | label + ": the plan commit holds " + logPath(JSON.stringify(pf.files)) + ", not exactly " + full.plan_path + " | plan-ref trust: the plan commit or ref is not the sealed one |
| 184 | `verifyPlanCommit` | db | safety | label + ": the committed plan " + logPath(JSON.stringify(pf.dsn_paths)) + " holds mysql:// (a test DSN); fix t | plan-ref trust: the plan commit or ref is not the sealed one |
| 185 | `verifyPlanCommit` | - | safety | label + ": the plan ref " + refName + " differs from the sealed ref (" + ep + ")" | plan-ref trust: the plan commit or ref is not the sealed one |
| 186 | `autoGates` | contract | safety | "infra:precommit-ids" + sfx + ": the relayed hook ids do not match the program's digest" | relay digest or args mismatch: the copy may be altered |
| 187 | `autoGates` | contract | safety | "infra:precommit-ids" + sfx + ": " + OTHER_ARGS + " (" + JSON.stringify(cfg.args === undefined ? null : cfg.ar | relay digest or args mismatch: the copy may be altered |
| 188 | `relayDecision` | relaunch | safety | tag + ": missing or malformed relay field (want {kind: none \| names_input \| delegation \| request, text: <st | relay rulings: the relayed launch is not the build request |
| 189 | `relayDecision` | relaunch | safety | tag + ": relayed message is a request, not the build input: " + t + again | relay rulings: the relayed launch is not the build request |
| 190 | `relayDecision` | relaunch | safety | tag + ": relayed message is a general delegation, but this launch is attended (confirm ask, no unattended): "  | relay rulings: the relayed launch is not the build request |
| 191 | `planMode` | (stop) | safety | "args.input missing: run /build-task <ledger id \| Jira key \| issue or PR URL \| plan path \| text>" | an argument check (run-state, plan-ref or checkpoint trust) |
| 192 | `planMode` | (stop) | safety | "args.repo must be the absolute path of the caller's git toplevel" | an argument check (run-state, plan-ref or checkpoint trust) |
| 193 | `planMode` | (stop) | safety | "task id " + JSON.stringify(raw) + " is a legacy yadgar ledger id: " + RETIRED_REASON + "; its migrated yaadga | version or legacy ref |
| 194 | `planMode` | (stop) | safety | "task id " + JSON.stringify(raw) + " with no args.project under confirm \"auto\": pass project, or run with co | an argument check (run-state, plan-ref or checkpoint trust) |
| 195 | `planMode` | relaunch | safety | "intake: " + cutText(it.reason).slice(0, 300) + "; re-launch the workflow once in a turn whose latest human me | relay rulings: the relayed launch is not the build request |
| 196 | `planMode` | - | safety | "intake: task id " + JSON.stringify(raw) + ": " + nl | intake or ruling re-read: source, ledger or project identity |
| 197 | `planMode` | - | safety | "intake " + it.status + ": " + intakeHaltReason(it, raw) | a step reported failed or needs_human; cause unknown |
| 198 | `planMode` | - | safety | "intake: " + problem | intake or ruling re-read: source, ledger or project identity |
| 199 | `planMode` | - | safety | "intake: " + lp | intake or ruling re-read: source, ledger or project identity |
| 200 | `planMode` | gates | judgment | "intake: " + ug.reason | the task requires a gate the census reports unsupported: run unattended, or edit the task |
| 201 | `planMode` | - | safety | "task id derives to an empty slug from " + JSON.stringify(brief.sources[0].ref) | repo or branch identity |
| 202 | `planMode` | - | safety | oh | repo or branch identity |
| 203 | `planMode` | push | safety | noPushText(ws.remoteSlug).replace(SAME_PLAN_REF, "run plan again") | push access is not known or is refused |
| 204 | `planMode` | - | safety | "infra:branch-scan returned no commit or plan-ref list" | relay contract: a required field is missing or malformed |
| 205 | `planMode` | - | safety | "infra:branch-scan: the relayed lists do not match the program's digest (an entry was dropped or changed in th | relay digest or args mismatch: the copy may be altered |
| 206 | `planMode` | - | safety | "infra:branch-scan returned no usable head" | relay contract: a required field is missing or malformed |
| 207 | `planMode` | - | safety | "branch has build commits; run build, or delete branch " + lay.branch + " (first: " + built[0].sha + " " + JSO | a branch with build commits and no usable plan ref |
| 208 | `planMode` | - | safety | "branch " + lay.branch + " carries a plan commit of fleet 5.x (" + scan.commits[0].sha + "); since 6.0.0 the p | version or legacy ref |
| 209 | `fenceChanged` | scope | safety | where + ": changed path outside the scope fence: " + logPath(bad.join(", ")) | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 210 | `policyStep` | policy | safety | lb + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 211 | `policyStep` | policy | safety | "policy: " + r.error + "; fix or remove the file, then re-run the build" | policy file error |
| 212 | `prTestsStep` | stats | safety | label + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 213 | `prTestsStep` | role | safety | label + ": the PR body holds more test-count phrases than the program reports (16384 bytes); remove them from  | a truncated claims list fails closed (8.7.0 keeps it a stop) |
| 214 | `prTestsStep` | stats | safety | label + bad | PR body block or unattended disclosure check |
| 215 | `prState` | - | safety | label + " returned " + r.status + ": " + (r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 216 | `prState` | stopGate | safety | label + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 217 | `buildMode` | (stop) | safety | LEGACY_REF | version or legacy ref |
| 218 | `buildMode` | (stop) | safety | "args.plan_ref " + tp + ": run /build-task again to re-plan" | an argument check (run-state, plan-ref or checkpoint trust) |
| 219 | `buildMode` | push | safety | "build start: " + noPushText(ws.remoteSlug) | push access is not known or is refused |
| 220 | `rereadBrief` | relaunch | safety | "intake:rulings: " + cutText(it.reason).slice(0, 300) + "; re-launch the workflow once in a turn whose latest  | relay rulings: the relayed launch is not the build request |
| 221 | `rereadBrief` | - | safety | "re-read of " + src.kind + ":" + src.ref + " for current rulings: " + nl + "; run build with confirm \"ask\"" | intake or ruling re-read: source, ledger or project identity |
| 222 | `rereadBrief` | - | safety | "re-read of " + src.kind + ":" + src.ref + " " + it.status + ": " + intakeHaltReason(it, input) | a step reported failed or needs_human; cause unknown |
| 223 | `rereadBrief` | - | safety | "re-read of " + src.kind + ":" + src.ref + ": " + problem | intake or ruling re-read: source, ledger or project identity |
| 224 | `rereadBrief` | - | safety | "re-read of " + src.kind + ":" + src.ref + ": " + legacy | version or legacy ref |
| 225 | `rereadBrief` | - | safety | "re-read of " + src.kind + ":" + src.ref + " resolved to " + fresh.sources.map((x) => x.kind + ":" + x.ref).jo | intake or ruling re-read: source, ledger or project identity |
| 226 | `buildFromRef` | - | safety | "plan ref missing or changed; re-run plan (" + tiny.plan_ref + " " + why + ")" | plan-ref trust: the approved plan is not what the branch holds |
| 227 | `buildFromRef` | - | safety | "load-ref: the relayed parts do not join to ref_sha256 " + tiny.ref_sha256 + " after the re-reads; the plan re | relay digest or args mismatch: the copy may be altered |
| 228 | `buildFromRef` | - | safety | "plan ref " + tiny.plan_ref + " was sealed by fleet " + (sealedVersion \|\| "(no fleet version sealed)") + ";  | not clearly mechanical, judgment or transient (conservative default) |
| 229 | `buildFromRef` | - | safety | "project mismatch: args.project " + JSON.stringify(input.project) + " but plan ref " + tiny.plan_ref + " seale | plan-ref trust: the approved plan is not what the branch holds |
| 230 | `buildFromRef` | - | safety | LEGACY_REF | version or legacy ref |
| 231 | `buildFromRef` | refFacts.gate | safety | "plan ref " + tiny.plan_ref + ": " + refFacts.msg | plan-ref trust: the sealed ref facts are refused |
| 232 | `buildFromRef` | commands | safety | "plan ref " + tiny.plan_ref + ": test_cmd refused: " + refTc | command allowlist |
| 233 | `buildFromRef` | commands | safety | "plan ref " + tiny.plan_ref + ": " + o.id + " check_cmd refused: " + pc.reason | command allowlist |
| 234 | `buildFromRef` | - | safety | "plan ref " + tiny.plan_ref + " was sealed before 6.0.0 (its plan commit is on the branch, so the plan doc wou | version or legacy ref |
| 235 | `buildFromRef` | - | safety | "plan ref " + tiny.plan_ref + ": commit prefix too long (" + subj.prefix.length + " characters; a subject is a | the sealed type(scope) prefix leaves no room for a summary under the subject cap (a long Jira key) |
| 236 | `buildFromRef` | - | safety | "plan ref " + tiny.plan_ref + ": unsafe commit subject " + JSON.stringify(x) + "; re-run plan" | plan-ref trust: the sealed ref facts are refused |
| 237 | `buildFromRef` | - | safety | "plan ref " + tiny.plan_ref + ": " + lpb + "; re-run plan" | plan-ref trust: the sealed ref facts are refused |
| 238 | `buildFromRef` | - | safety | "plan ref " + tiny.plan_ref + " holds no sealed origin URL (https or git@host: form); " + ORIGIN_FIX + ", then | repo or branch identity |
| 239 | `buildFromRef` | - | safety | "infra:verify-plan returned no usable head" | relay contract: a required field is missing or malformed |
| 240 | `buildFromRef` | - | safety | "infra:verify-plan: the relayed result has no is_ancestor, commits_since, plan_touched or changed_since list" | relay contract: a required field is missing or malformed |
| 241 | `buildFromRef` | - | safety | "infra:verify-plan: the relayed lists do not match the program's digest (an entry was dropped or changed in th | relay digest or args mismatch: the copy may be altered |
| 242 | `buildFromRef` | - | safety | "infra:verify-plan: " + OTHER_ARGS + " (" + JSON.stringify(v.args === undefined ? null : v.args) + ")" | relay digest or args mismatch: the copy may be altered |
| 243 | `buildFromRef` | - | safety | "infra:verify-plan: the relayed plan hash" + NOT_DIGEST + ", arguments or a full blob id" | relay digest or args mismatch: the copy may be altered |
| 244 | `buildFromRef` | - | safety | "infra:verify-plan: " + planSectionsProblem(ph) | not clearly mechanical, judgment or transient (conservative default) |
| 245 | `buildFromRef` | - | safety | "infra:verify-plan: no replace_refs list" | relay contract: a required field is missing or malformed |
| 246 | `buildFromRef` | refs | safety | "verify: " + v.replace_refs[0] + " exists; replacement objects could change what a sealed object id reads as;  | refs/replace could change what a sealed object id reads as |
| 247 | `buildFromRef` | - | safety | "plan changed since approval: " + ref.plan_path + " at " + ref.plan_commit + " hashes " + v.plan_sha256 + ", a | plan-ref trust: the approved plan is not what the branch holds |
| 248 | `buildFromRef` | - | safety | "plan changed since approval: branch HEAD " + v.head + " does not descend from plan_base " + planBase | plan-ref trust: the approved plan is not what the branch holds |
| 249 | `buildFromRef` | - | safety | "plan changed since approval: a commit after " + planBase + " changed " + ref.plan_path + " (the plan doc neve | plan-ref trust: the approved plan is not what the branch holds |
| 250 | `buildFromRef` | - | safety | "a merge commit (possibly update-branch) is on the branch; this plan ref cannot be resumed or re-built — finis | plan-ref trust: the approved plan is not what the branch holds |
| 251 | `buildFromRef` | - | safety | "plan changed since approval: branch moved by a non-fleet commit " + c.sha + " " + JSON.stringify(c.subject) | plan-ref trust: the approved plan is not what the branch holds |
| 252 | `buildFromRef` | contract | safety | "plan ref: allowed_additions.runner_config is not an object" | a role, program or agent identity or contract mismatch |
| 253 | `buildFromRef` | commands | safety | "plan ref wraps_tools refused: " + wrapsToolsProblem(pf.wraps_tools) | command allowlist |
| 254 | `buildFromRef` | resume | safety | "run-state read did not complete: the relayed state" + NOT_DIGEST + " (" + stateRef + ")" | relay digest or args mismatch: the copy may be altered |
| 255 | `buildFromRef` | resume | safety | "run-state mismatch: " + what + " (" + stateRef + "); a committed fleet branch is never rebuilt from the write | run-state or resume trust |
| 256 | `buildFromRef` | resume | safety | "approved but unresumable: branch has build commits without run-state; push manually or delete branch" | run-state or resume trust |
| 257 | `buildFromRef` | resume | safety | "frozen resume refused: " + what + " (" + freezeRefName + "); clean or stash the worktree by hand and build wi | run-state or resume trust |
| 258 | `buildFromRef` | - | safety | LEGACY_REF | version or legacy ref |
| 259 | `buildFromRef` | iac | safety | "IaC pre-push check could not complete: the plan ref holds no sealed origin URL (https or git@host: form); " + | IaC rule: an IaC change or an unshimmed IaC tool |
| 260 | `buildFromRef` | iac | safety | "IaC pre-push check could not complete: origin's configured URL changed since the plan was sealed (" + remoteU | IaC rule: an IaC change or an unshimmed IaC tool |
| 261 | `buildFromRef` | iac | safety | "IaC pre-push check could not complete: " + label + " returned no usable result (the relayed result" + NOT_DIG | relay digest or args mismatch: the copy may be altered |
| 262 | `buildFromRef` | iac | safety | "IaC pre-push check stops: " + logPath(r.problems.join("; ")) + ". " + hints | IaC rule: an IaC change or an unshimmed IaC tool |
| 263 | `buildFromRef` | iac-push | safety | "IaC diffs never push automatically; the fleet hands the push to Max. Branch " + branch + ", commit " + approv | IaC diffs never push automatically |
| 264 | `buildFromRef` | scope | safety | "fleet internal files check did not complete: " + label + " returned no diff/commits lists" | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 265 | `buildFromRef` | scope | safety | "fleet internal files check did not complete: " + label + ": the relayed lists do not match the program's dige | relay digest or args mismatch: the copy may be altered |
| 266 | `buildFromRef` | scope | safety | "fleet internal files in PR diff: " + logPath(bad.join(", ")) | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 267 | `buildFromRef` | scope | safety | "the plan doc " + pp + " is in the PR diff or its commits; the plan doc never ships" | a path outside the scope fence, or the plan doc in the diff (scope rule) |
| 268 | `buildFromRef` | review | safety | wl + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 269 | `buildFromRef` | review | judgment | "review v" + k + ": PR body finding(s) " + [...new Set(holds.map((x) => x.id))].join(", ") + " count as resolv | the review counts a PR body finding resolved but the program finds its fact still holds after the one body update: a human edits the body |
| 270 | `buildFromRef` | role | safety | "pr-opener retry named " + r2.pr_url + " (#" + r2.pr_number + "), not " + r.pr_url + " (#" + r.pr_number + "); | the pr-opener's PR is not the expected one (identity) |
| 271 | `buildFromRef` | role | judgment | w2 | the pr-opener set a wrong title or left out gates_not_run after one scripted retry: a human edits the PR |
| 272 | `buildFromRef` | push | safety | "PR step: push access to " + remoteSlug + " still not known after a second probe (" + ghTried(remoteSlug) + ") | push access is not known or is refused |
| 273 | `buildFromRef` | push | safety | "PR step: " + noPushText(remoteSlug) + " (it resumes at the PR)" | push access is not known or is refused |
| 274 | `buildFromRef` | role | safety | "pr-opener returned ok with no PR (pr_url " + x.pr_url + ", pr_number " + x.pr_number + "); check the branch o | the pr-opener's PR is not the expected one (identity) |
| 275 | `buildFromRef` | role | safety | "pr-opener retry named " + r.pr_url + " (#" + r.pr_number + "), not " + first.pr_url + " (#" + first.pr_number | the pr-opener's PR is not the expected one (identity) |
| 276 | `buildFromRef` | role | judgment | w | the pr-opener set a wrong title or left out gates_not_run after one scripted retry: a human edits the PR |
| 277 | `buildFromRef` | - | judgment | w | the pr-opener set a wrong title or left out gates_not_run after one scripted retry: a human edits the PR |
| 278 | `buildFromRef` | role | safety | "pr-opener retry named " + r2.pr_url + " (#" + r2.pr_number + "), not " + first.pr_url + " (#" + first.pr_numb | the pr-opener's PR is not the expected one (identity) |
| 279 | `buildFromRef` | role | judgment | w2 | the pr-opener set a wrong title or left out gates_not_run after one scripted retry: a human edits the PR |
| 280 | `buildFromRef` | role | judgment | stillClaims(tl + ":counts", left, r.pr_url) | the PR body still states test counts after one scripted rewrite: a human edits the body |
| 281 | `buildFromRef` | - | safety | label + " returned " + r.status + ": " + (r.reason \|\| "no reason") | a step reported failed or needs_human; cause unknown |
| 282 | `buildFromRef` | - | safety | label + ": the relayed head and state object do not match the program's digest" | relay digest or args mismatch: the copy may be altered |
| 283 | `buildFromRef` | - | safety | label + ": the run-state landed on " + r.head + ", not " + approvedSha | run-state landed on another head (run-state trust) |
| 284 | `buildFromRef` | - | safety | label + " returned no usable state_sha" | relay contract: a required field is missing or malformed |
| 285 | `buildFromRef` | - | safety | label + ": the program's elapsed_s " + JSON.stringify(es) + " is not a whole number of seconds" | not clearly mechanical, judgment or transient (conservative default) |
| 286 | `buildFromRef` | role | judgment | stillClaims("infra:pr-tests:resume", own, pr.pr_url) | the PR body still states test counts after one scripted rewrite: a human edits the body |
| 287 | `buildFromRef` | - | safety | pushLabel + ": the relayed push result" + NOT_DIGEST + " or arguments (push_result " + JSON.stringify(push.pus | relay digest or args mismatch: the copy may be altered |
| 288 | `buildFromRef` | - | safety | pushLabel + ": the relayed hook_rejected result is not the program's (exit_code " + JSON.stringify(push.exit_c | relay digest or args mismatch: the copy may be altered |
| 289 | `buildFromRef` | u ? review : rounds | judgment | "code rounds exhausted (" + why + ") without code-judge approval" + (u ? " in the code rounds after update-bra | the code rounds are spent without code-judge approval |
| 290 | `buildFromRef` | - | safety | pushLabel + ": push_result " + JSON.stringify(push.push_result \|\| null) + " after " + push.attempts + " atte | push did not land the approved commit |
| 291 | `buildFromRef` | - | safety | "push: origin/" + branch + " is at " + push.remote_head + ", not the approved " + approvedSha | repo or branch identity |
| 292 | `buildFromRef` | review | safety | "review: no PR to review (pr-opener returned no pr_url/pr_number)" | the review state does not match the pushed head, or a review role broke its contract |
| 293 | `buildFromRef` | review | judgment | "review v" + reviews + ": a finding targets the plan after update-branch: no re-plan runs on the forge's merge | a review finding targets the plan on the forge's merge: re-plan on the new base or fix by hand |
| 294 | `buildFromRef` | review | judgment | "review v" + reviews + ": PR body finding still flagged after one body update: " + bodyF.map((f) => (f.id \|\| | a PR body finding is still flagged after one body update: a human edits the body |
| 295 | `buildFromRef` | review | judgment | "re-review after update-branch requested changes: " + rv.blocking.map((f) => String(f.id \|\| "-")).join(", ") | the re-review after update-branch requests changes: no coder round runs on the forge's merge |
| 296 | `buildFromRef` | review | judgment | "review v" + reviews + ": PR title finding: the workflow builds the PR title and the commit subject from the p | a blocking review finding on the PR title or commit subject the workflow builds from the tldr: re-plan or a human edits both |
| 297 | `buildFromRef` | review | judgment | "review round " + reviews + " requested changes again: " + rv.blocking.map((f) => (f.id \|\| "-") + " " + (f.f | the review rounds are spent: a human fixes or re-plans |
| 298 | `buildFromRef` | stopGate | safety | where + ": " + noPushText(remoteSlug) | push access is not known or is refused |
| 299 | `buildFromRef` | merge | safety | "orchestrator PR: needs Max (" + pr.pr_url + "; CI " + ci.verdict + (ci.checks.length ? ": " + ci.checks.map(( | work-owner merge rule: a merge is Max's |
| 300 | `buildFromRef` | ci | safety | wl + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 301 | `buildFromRef` | ci | safety | wl + ": the head of " + pr.pr_url + " moved to " + w.head + " during the CI watch; nothing merged" | CI head or state is not the approved one |
| 302 | `buildFromRef` | ci | transient | t + "; nothing merged: " + pr.pr_url | CI checks still pending or unresolved at the watch deadline: the same watch later can resolve it |
| 303 | `buildFromRef` | merge | safety | "green, merge blocked: update-branch failed (" + (u.error \|\| "no new head") + "): " + pr.pr_url | work-owner merge rule: a merge is Max's |
| 304 | `buildFromRef` | merge | safety | "green, merge blocked: update-branch moved a head the review has not seen: " + pr.pr_url | work-owner merge rule: a merge is Max's |
| 305 | `buildFromRef` | merge | safety | "green, merge blocked: " + (m.error \|\| m.blocked \|\| "not merged") + " (" + pr.pr_url + ")" | work-owner merge rule: a merge is Max's |
| 306 | `buildFromRef` | ci | judgment | "CI red after update-branch, caused by the diff: " + rep + "; fix by hand: " + pr.pr_url | CI red caused by the diff after update-branch: no CI-fix round runs then |
| 307 | `buildFromRef` | ci | judgment | "CI still red after " + MAX_CI_FIX + " CI-fix rounds: " + rep | CI red caused by the diff after the CI-fix rounds |
| 308 | `buildFromRef` | ci | judgment | "CI still red after " + (nci - 1) + " CI-fix round(s) (" + why + "): " + rep | CI red caused by the diff after the CI-fix rounds |
| 309 | `buildFromRef` | ci | safety | "CI red, nothing merged: " + rep | CI head or state is not the approved one |
| 310 | `buildFromRef` | merge | safety | "green, merge blocked: the update-branch head " + f.head + " is not a plain forge merge of " + approvedSha + " | work-owner merge rule: a merge is Max's |
| 311 | `buildFromRef` | merge | safety | "update-branch: worktree HEAD " + h.fingerprint.head + " is not the fetched " + f.head | work-owner merge rule: a merge is Max's |
| 312 | `buildFromRef` | ci | safety | ol + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 313 | `buildFromRef` | iac | safety | "IaC PR: needs Max; the fleet watches no CI and merges nothing (" + pr.pr_url + ")" | IaC rule: an IaC change or an unshimmed IaC tool |
| 314 | `buildFromRef` | ci | safety | label + ": " + pr.pr_url + " is not ready at the approved " + approvedSha + " (" + (r.error \|\| "is_draft " + | CI head or state is not the approved one |
| 315 | `buildFromRef` | stats | safety | label + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 316 | `buildFromRef` | stats | safety | label + ": the PR body has no " + UNATT_HEAD + " section (the unattended run's automatic decisions); fix the b | PR body block or unattended disclosure check |
| 317 | `buildFromRef` | stats | safety | label + bad | PR body block or unattended disclosure check |
| 318 | `buildFromRef` | resume | safety | "run-state mismatch: update record " + JSON.stringify(o ? { head: uh, base: ub } : null) + " at " + approvedSh | run-state or resume trust |
| 319 | `buildFromRef` | resume | safety | "run-state mismatch: pr_number at " + resume.last_gate + " (" + stateRef + ")" | run-state or resume trust |
| 320 | `buildFromRef` | resume | safety | "resume at review refused: " + no | run-state or resume trust |
| 321 | `buildFromRef` | shipFix.gate === review ? review : resume | safety | "resumed run at " + next + ": the " + shipFix.gate + " gate needs a coder round, which a resumed run cannot st | a resumed run cannot start a coder round (run-state trust) |
| 322 | `buildFromRef` | hash | safety | "hasher:pre-writers:r" + n + ": local hook findings before any test writer runs (the freeze would refuse them) | a hash, freeze or refs check (hash rule) |
| 323 | `buildFromRef` | - | safety | "test writer short r" + n + " returned no result" | a write step returned no result; its attempt may have written |
| 324 | `buildFromRef` | ownership | safety | "short-path writer touched " + logPath(nf) + " in test round " + n + " (not a test file of " + ids.join(", ")  | a role touched a path it does not own (ownership rule) |
| 325 | `buildFromRef` | ownership | safety | "short-path writer test " + JSON.stringify(t && t.name !== undefined ? t.name : null) + " in test round " + n  | a role touched a path it does not own (ownership rule) |
| 326 | `buildFromRef` | - | safety | "test writer " + cid + " r" + n + " returned no result" | a write step returned no result; its attempt may have written |
| 327 | `buildFromRef` | sg | safety | msg | per caller gate: ownership or hash (ownership rule) |
| 328 | `buildFromRef` | sg | safety | msg + (ok ? "; writers' output saved as " + ref + ", worktree reset to " + fp.head : "; save to " + ref + " an | per caller gate: ownership or hash (ownership rule) |
| 329 | `buildFromRef` | policy | safety | lb + ": the policy's pre_freeze_hooks (" + pfh.join(", ") + ") did not run (" + fmt.note + "); a test file is  | policy file error |
| 330 | `buildFromRef` | contract | safety | lb + ": the checked pre-freeze hooks " + JSON.stringify(ch) + " (default " + JSON.stringify(dh) + ") are not t | a role, program or agent identity or contract mismatch |
| 331 | `buildFromRef` | ownership | safety | "writer committed: HEAD moved from " + pre.fingerprint.head + " to " + post.fingerprint.head + " in test round | a role touched a path it does not own (ownership rule) |
| 332 | `buildFromRef` | ownership | safety | logPath(violationName(k)) + " in test round " + n | a role touched a path it does not own (ownership rule) |
| 333 | `buildFromRef` | role | safety | "augmentation round (test round " + n + "): renamed_from names no test reported before in the same file: " + b | a test writer broke the augmentation contract (role contract) |
| 334 | `buildFromRef` | role | safety | "augmentation round (test round " + n + "): every test must report red_kind kills_mutant and the tests must na | a test writer broke the augmentation contract (role contract) |
| 335 | `buildFromRef` | rounds | judgment | "infra:format-tests:r" + n + ": pre-freeze checks still fail after " + (why ? n + " test round(s) (" + why + " | the writers' tests still fail the pre-freeze checks (the policy's pre_freeze_hooks or a default formatter) after the test rounds |
| 336 | `buildFromRef` | ownership | safety | "infra:format-tests:r" + n + ": pre-freeze checks fail on " + listed + ", which no pending writer owns" | a role touched a path it does not own (ownership rule) |
| 337 | `buildFromRef` | - | safety | "test-judge returned no verdict" | relay contract: a required field is missing or malformed |
| 338 | `buildFromRef` | - | safety | w | the test judge broke its routing contract after one scripted retry |
| 339 | `buildFromRef` | rounds | judgment | "test rounds exhausted (" + (why \|\| maxTestRounds) + ") without test-judge approval" | the test rounds are spent without test-judge approval |
| 340 | `buildFromRef` | fingerprint | safety | "worktree changed between test approval and freeze" | the worktree changed under a step (fingerprint rule) |
| 341 | `buildFromRef` | hash | safety | "suspicious paths or runner config findings at freeze (':' or '#' in a name, runner config in a skipped cache  | a hash, freeze or refs check (hash rule) |
| 342 | `buildFromRef` | hash | safety | "re-freeze: " + MORE_OUTSIDE + " (" + k.more + " more)" | a hash, freeze or refs check (hash rule) |
| 343 | `buildFromRef` | hash | safety | "re-freeze touched unrouted path " + logPath(k.map === "ignored" && (k.expanded \|\| k.unavailable) ? keyNames | a hash, freeze or refs check (hash rule) |
| 344 | `buildFromRef` | - | safety | "infra:freeze-ref:f" + freezes + ": the freeze ref " + freezeRefName + " is at " + JSON.stringify(fr.ref_targe | a ref or head is not the expected one |
| 345 | `buildFromRef` | updRound ? review : rounds | judgment | "code rounds exhausted (" + (why \|\| MAX_CODE_ROUNDS) + ") without code-judge approval" + (updRound ? " in th | the code judge approves on a run of its own over a verified red suite record (the copy and the worktree disagree, or pre-existing failures): no agent report clears the record; a human runs the suite |
| 346 | `buildFromRef` | - | safety | "agent " + rl + " returned no result" | a write step returned no result; its attempt may have written |
| 347 | `buildFromRef` | ownership | safety | "coder committed: HEAD moved from " + expectedHead + " to " + h.fingerprint.head + " in code round " + m + ";  | a role touched a path it does not own (ownership rule) |
| 348 | `buildFromRef` | hash | safety | "code round " + m + ": hash violation on " + logPath(viol.join(", ")) + " (frozen paths changed since freeze t | a hash, freeze or refs check (hash rule) |
| 349 | `buildFromRef` | coder.status !== ok && !coder.role_file ? role : contract | safety | "code round " + m + ": " + coderFile | the coder's result breaks its role contract |
| 350 | `buildFromRef` | gates | judgment | "code round " + m + ": the frozen tests are red at the start of the round after the augmentation round; its ne | the augmentation round's new tests fail on the approved tree |
| 351 | `buildFromRef` | contract | safety | ll + ": no digest-checked lines relay" | a role, program or agent identity or contract mismatch |
| 352 | `buildFromRef` | hash | safety | ll + ": the clippy round changed frozen test lines no finding cited: " + logPath(lr.reason) | a hash, freeze or refs check (hash rule) |
| 353 | `buildFromRef` | gates | judgment | "code round " + m + ": the code judge ruled mutant " + eqA.map((v) => v.id + " (" + capPath(v.path) + ":" + v. | the code judge rules equivalent a mutant an earlier round ruled tests and the augmentation round added tests for: the two rulings conflict |
| 354 | `buildFromRef` | review | judgment | "code judge returned " + cj.verdict + " in a code round after update-branch: no test writer, re-freeze or re-p | the code judge rejects after update-branch: no writer or re-plan runs on the forge's merge |
| 355 | `buildFromRef` | - | safety | "code-judge returned no verdict" | relay contract: a required field is missing or malformed |
| 356 | `buildFromRef` | gates | judgment | "code round " + m + ": the suite record of tree " + sRec.tree + " is red (" + suiteRedText(sRec) + ") and the  | the code judge approves on a run of its own over a verified red suite record (the copy and the worktree disagree, or pre-existing failures): no agent report clears the record; a human runs the suite |
| 357 | `buildFromRef` | updRound ? review : gates | judgment | "code round " + m + ": the code judge ruled surviving mutant(s) " + mutT.map((f) => f.mutant.id).join(", ") +  | the code judge ruled surviving mutants target tests after the one round a run may take |
| 358 | `buildFromRef` | gates | safety | "code round " + m + ": surviving mutant(s) ruled tests, but no criterion has a test file" | a gate result is missing or refused |
| 359 | `buildFromRef` | contract | safety | "code round " + m + ": the mutation gate relayed surviving mutant(s) " + ns.map((f) => f.mutant.id).join(", ") | a role, program or agent identity or contract mismatch |
| 360 | `buildFromRef` | gates | safety | "code round " + m + ": the augmentation file " + logPath(files[0]) + " of " + c0.id + " is already a frozen te | the augmentation file's generated name is a frozen test file of the plan: the writer would overwrite it |
| 361 | `buildFromRef` | commit | safety | "commit step r" + rk + ": staged tree " + cs.staged_tree + " != code tree " + codeTree + "; nothing committed" | the commit or its tree is not the checked one |
| 362 | `buildFromRef` | commit | safety | "commit step r" + rk + ": hook modified files (worktree tree " + cs.worktree_tree + " != code tree " + codeTre | the commit or its tree is not the checked one |
| 363 | `buildFromRef` | - | safety | "commit step r" + rk + " returned commit_result " + JSON.stringify(cs.commit_result \|\| null) + " and head "  | not clearly mechanical, judgment or transient (conservative default) |
| 364 | `buildFromRef` | commit | safety | "commit step r" + rk + ": hook modified files (committed tree " + cs.head_tree + " != code tree " + codeTree + | the commit or its tree is not the checked one |
| 365 | `buildFromRef` | commit | safety | "commit step r" + rk + ": the commit's parent " + cs.parent + " is not the open PR's head " + prParent + "; th | the commit or its tree is not the checked one |
| 366 | `reviewStep` | review | safety | "review v" + k + ": no GitHub command can read " + ctx.remoteSlug + " (" + ghTried(ctx.remoteSlug) + ")" | the review state does not match the pushed head, or a review role broke its contract |
| 367 | `reviewStep` | - | safety | rpLabel + " returned no changed_paths" | relay contract: a required field is missing or malformed |
| 368 | `reviewStep` | - | safety | rpLabel + ": the relayed paths do not match the program's digest (a path was dropped or changed in the copy)" | relay digest or args mismatch: the copy may be altered |
| 369 | `reviewStep` | review | safety | "review v" + k + ": worktree HEAD " + pre.fingerprint.head + " is not the pushed " + ctx.approvedSha | the review state does not match the pushed head, or a review role broke its contract |
| 370 | `reviewStep` | review | safety | "sweep unit " + (um && um.unit != null ? um.unit : "?") + " not measured (" + (um && um.mutation != null ? um. | the review state does not match the pushed head, or a review role broke its contract |
| 371 | `replan` | - | safety | who + " verdict plan_wrong without a plan finding" | a judge broke its verdict contract |
| 372 | `replan` | - | safety | "infra:replan-worktree is at " + rw.head + ", not " + ref.plan_commit | a ref or head is not the expected one |
| 373 | `replan` | - | safety | "infra:replan-reset left " + lay.branch + " at " + hv(rs.head) + ", not " + ref.plan_base | a ref or head is not the expected one |
| 374 | `replan` | - | safety | "infra:replan-reset: superseded_head " + logPath(hv(rs.superseded_head)) + " is not " + ctx.expectedHead | a ref or head is not the expected one |
| 375 | `dbDsn` | db | safety | "internal: no test database " + db + " in " + state.db.name | test database or DSN rule |
| 376 | `dbDispatch` | db | safety | label + " returned " + r.status + ": " + (r.reason \|\| "no reason") | test database or DSN rule |
| 377 | `testDbCiCheck` | db | safety | label + ": the relayed " + DB_DECL_FILE + " read has no usable ci_db (the CI database images)" | test database or DSN rule |
| 378 | `testDbCiCheck` | db | safety | DB_DECL_FILE + " at origin/" + defaultBranch + " declares " + decl.engine + " " + decl.major + ", but CI " + b | test database or DSN rule |
| 379 | `ciTestsStep` | db | safety | label + ": the relayed " + DB_DECL_FILE + " read has no usable ci_tests (the CI test steps)" | test database or DSN rule |
| 380 | `testDbStep` | db | safety | label + ": no test_db relay (the " + DB_DECL_FILE + " read)" | test database or DSN rule |
| 381 | `testDbStep` | db | safety | label + ": the relayed " + DB_DECL_FILE + " read" + NOT_DIGEST + " or arguments" | relay digest or args mismatch: the copy may be altered |
| 382 | `testDbStep` | db | safety | DB_DECL_FILE + " at origin/" + defaultBranch + " refused: " + t.error | test database or DSN rule |
| 383 | `testDbStep` | db | safety | DB_DECL_FILE + " at origin/" + defaultBranch + " is gone, but this run started a test database" | test database or DSN rule |
| 384 | `testDbStep` | db | safety | DB_DECL_FILE + " at origin/" + defaultBranch + " refused: " + dp | test database or DSN rule |
| 385 | `testDbStep` | db | safety | DB_DECL_FILE + ": no pinned image for " + t.decl.engine + " " + t.decl.major + " (known: " + Object.keys(DB_IM | test database or DSN rule |
| 386 | `testDbStep` | db | safety | DB_DECL_FILE + " changed during the run" | test database or DSN rule |
| 387 | `testDbStep` | db | safety | al + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 388 | `testDbStep` | db | safety | "internal: test database name " + JSON.stringify(name) + " refused" | test database or DSN rule |
| 389 | `testDbStep` | db | safety | "infra:db-up" + RELAY_MISMATCH | relay digest or args mismatch: the copy may be altered |
| 390 | `testDbStep` | db | safety | "infra:db-up: the program did not return one user per database" | test database or DSN rule |
| 391 | `testDbStep` | db | safety | "infra:db-up: the program started " + JSON.stringify(u.name) + ", not " + name | test database or DSN rule |
| 392 | `testDbStep` | db | safety | "infra:db-up: no usable port " + JSON.stringify(u.port === undefined ? null : u.port) | test database or DSN rule |
| 393 | `testDbStep` | db | safety | "infra:db-up: no self-expiry recorded" | test database or DSN rule |
| 394 | `probeMode` | (stop) | safety | "args.repo must be the absolute path of a git toplevel (probe runs the PATH check there)" | an argument check (run-state, plan-ref or checkpoint trust) |
| 395 | `probeMode` | contract | safety | "probe: the role-read agent (" + label + ") " + rp | a role, program or agent identity or contract mismatch |
| 396 | `seamStop` | contract | safety | "engine split seam: " + msg + "; no repair: check that max:build-engine and " + RUN_WORKFLOW + " come from the | a role, program or agent identity or contract mismatch |
| 397 | `main` | (stop) | safety | "args.mode must be \"plan\", \"build\" or \"probe\", got " + JSON.stringify(mode === undefined ? null : mode)  | an argument check (run-state, plan-ref or checkpoint trust) |
| 398 | `main` | (stop) | safety | "args.confirm must be \"ask\", \"auto\" or \"default\", got " + JSON.stringify(input.confirm) | an argument check (run-state, plan-ref or checkpoint trust) |
| 399 | `main` | (stop) | safety | "args.unattended must be true or absent, got " + JSON.stringify(input.unattended) | an argument check (run-state, plan-ref or checkpoint trust) |
| 400 | `main` | (stop) | safety | "args.slim_relays must be true or false, got " + JSON.stringify(input.slim_relays) | an argument check (run-state, plan-ref or checkpoint trust) |
| 401 | `main` | (stop) | safety | "args.user_confirm must be the mode the user named, got " + JSON.stringify(input.user_confirm) | an argument check (run-state, plan-ref or checkpoint trust) |
| 402 | `main` | (stop) | safety | "args.brief_marker must be true or false, got " + JSON.stringify(input.brief_marker) | an argument check (run-state, plan-ref or checkpoint trust) |
| 403 | `main` | (stop) | safety | "args.fresh_preflight must be true or false, got " + JSON.stringify(input.fresh_preflight) | an argument check (run-state, plan-ref or checkpoint trust) |
| 404 | `main` | (stop) | safety | "args.date must be YYYY-MM-DD (the skill supplies it; workflows cannot read the clock)" | an argument check (run-state, plan-ref or checkpoint trust) |
| 405 | `main` | (stop) | safety | "args.run_nonce missing or malformed: the skill passes a fresh value (date +%s%N) on every invocation; run /bu | an argument check (run-state, plan-ref or checkpoint trust) |
| 406 | `main` | (stop) | safety | "args.freeze_digest must be the 64-hex freeze_digest a build stop returned, and only in build mode; got " + JS | an argument check (run-state, plan-ref or checkpoint trust) |
| 407 | `main` | (stop) | safety | "args.checkpoint must be the {run, sha256} a plan stop returned, and only in plan mode; got " + JSON.stringify | an argument check (run-state, plan-ref or checkpoint trust) |
| 408 | `main` | (stop) | safety | "args.rerun_of must be the run_nonce of the stopped run that recover.args names (not this run's); got " + JSON | an argument check (run-state, plan-ref or checkpoint trust) |

## Stops that return without halt

These three stops return a result directly; each sets its class next to its stop gate.

<!-- prettier-ignore -->
| Function | Stop | Class | Reason |
| --- | --- | --- | --- |
| `autoFailResult` | auto-confirm: a check failed | safety | an auto-confirm gate (intent, scope, commands, hooks) failed: Max confirms the plan |
| `planMode` | branch has build commits; resume_with build | mechanical | the skill runs build with the sealed plan_ref: a deterministic hop with no judgment |
| `(top)` | build-engine was started without args | safety | an argument check |
