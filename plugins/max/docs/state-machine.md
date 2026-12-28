# The state machine of build-engine.js

yaadgaar #126 (the bounded-loop engine), car 3. The engine is not a state interpreter: its existing loops
are an explicit machine. `STATES` and `EDGES` are tables in `src/build-engine.js`; `enter(state)` marks
where a state starts, and every loop-back site calls `edge(id, round)` before it loops back.

This file is generated: run `node --expose-internals plugins/max/tests/state_machine_doc.mjs` after a
change to a table or to an edge or enter site. `tests/v902_state_machine.test.mjs` fails when the file
is stale, and when a loop-back site has no `edge()` call.

## Guard order of edge()

1. A pending safety stop: when the run's stop log holds a safety stop that a catch swallowed, `edge()`
   throws it again, before any other check. No retry, repair or loop-back is evaluated (ADR-1406).
2. The round cap: the site passes the round it is in, as the site counts it. A round over the cap of
   the table is an internal safety stop. The site's own check stops first, with its own class and
   text, so this stop never fires while the table and the site agree (a test pins each cap to its
   constant).
3. The progress fingerprint (car 6, 9.0.6), on the edges of `FP_EDGES` only: the site passes the
   round's script facts (fpState: trees, program values, enums) and its findings (fpFindings, the
   findings hash of ADR-1397). Either one equal to that value of any earlier round of the same edge
   under the current plan ref is no progress: the site's own "exhausted" stop (same class, gate and
   options), with "no progress: round N repeats round M" in its reason. The stop keeps the site's
   own class (judgment at every build site; a plan-findings site keeps the class it passes): the
   fingerprint adds no class. A repeat never takes the edge. Else the round joins the list
   (`state.seen`, persisted in the `loop` record; a re-plan resets it).
4. The budgets (car 7, 9.0.7): the run cap of output tokens (`RUN_BUDGET`, policy `run_budget`; `enter()`
   checks it too, at every state entry but `CONFIRM`, `DONE` and `STOP`), a safety stop at gate `budget`,
   only where the stop has a handle (`budgetHandle`: `resumeBlock`, the resumability test `recoverOf`
   uses too: no update-branch, no unadopted re-plan ref, no dirty tree after a run-state milestone, no
   changed frozen tests, no dirty tree before the freeze). Then the report-only caps: the loop-backs of the run
   (`MAX_LOOPBACKS`, 12) and, for the source state's group (`GROUP`), output tokens (`GROUP_TOKENS`),
   capped agents (`GROUP_AGENTS`) and the wall time (`RUN_WALL_MINUTES`, from the last checked run-state
   write): a `warning:` gate line once per cap and run (the PR stats gates row counts none), never a stop.
   A forward state entry checks no report-only cap.
5. The edge is taken: one `edge <id> round <n>: <from> -> <to>` log line. The line is a `log()` line
   only, never a `gate()` line, so the gate log and the PR stats block do not change.

Car 3 adds one behaviour: a safety stop that a catch swallowed, followed by a loop-back, now stops at
that `edge()` (step 1; before, the run looped back). No scenario of the suite reaches it.

## The parent loop drive()

Car 4 (9.0.3): `replan` no longer calls `buildFromRef`; `drive()` loops. `drive()` is the `while (true)`
loop of the parent's `buildFromRef` (the seam; the name stays, so the 8.10.x seam tests run unchanged).
Each round runs one child build. A plan_wrong answer runs `replan` in the parent; `replan` returns the
run's result (the ask, or an auto-gate stop) or the next build's arguments, and the loop takes
`replan.build` at the end of the round and builds again. The child is still called from the parent only,
so `workflow()` nests one level. No behaviour change: the same agent calls, logs and results, in the same
order.

## States

<!-- prettier-ignore -->
| State | Covers | enter() in |
| --- | --- | --- |
| `INTAKE` | args checks, preflight, run lock, workspace, intake, branch scan | `main` |
| `PLAN` | planAndAudit: planner, plan audit, plan-time checks | `planAndAudit` |
| `SEAL` | commitPlanAndRef: the plan commit and the sealed plan ref (the auto gates follow it) | `commitPlanAndRef` |
| `CONFIRM` | awaiting_confirmation (terminal for the run) | `awaiting` |
| `LOAD` | buildFromRef: load and verify the ref, resume decode | `buildFromRef` |
| `TESTS` | testLoop: writers, format-tests, pre-freeze hooks, test judge | `testLoop` |
| `FREEZE` | freeze: the hash freeze (a re-freeze too) | `freeze` |
| `CODE` | a code round: coder, format-code, hasher, hash diff, gates, suite record, code judge | `buildFromRef` |
| `COMMIT` | the commit step and the committed run-state | `buildFromRef` |
| `PUSH` | fleet scan, tf gate, push | `shipSteps` |
| `PR` | PR open, PR body blocks | `shipSteps` |
| `REVIEW` | PR review, finding routing | `shipSteps` |
| `WRITEBACK` | ledger write-back | `shipSteps` |
| `STATS` | the stats block | `shipSteps` |
| `READY` | mark ready | `shipSteps` |
| `CI` | CI watch, classifier, merge, update-branch | `shipSteps` |
| `REPLAN` | replan: the re-plan up to its new sealed ref | `replan`, `buildFromRef` |
| `DONE` | finishOk | `finishOk` |
| `STOP` | finishStop | `finishStop` |

## Loop-back edges

The round cap is the bound of the site that takes the edge; `edge()` checks it again.

<!-- prettier-ignore -->
| Edge | From | To | Round cap | Fingerprint | Trigger and bound |
| --- | --- | --- | --- | --- | --- |
| `plan.audit` | PLAN | PLAN | 2 (`MAX_AUDIT_ROUNDS`) | yes | a plan finding (none human_only, not a repeat of the round before) re-plans: planFindingsStop, round < ctx.maxRounds |
| `plan.secret` | PLAN | PLAN | 1 | no | a secret-like path in the plan scope re-plans once (ADR-1482): a second one is the scope stop |
| `tests.fix` | TESTS | TESTS | 2 (`MAX_TEST_ROUNDS`) | yes | test judge revise, or a pre-freeze hook failure: the next test round of this testLoop (9.0.20: 2 rounds, short path too) |
| `code.fix` | CODE | CODE | 3 (`MAX_CODE_ROUNDS`) | yes | code judge fix_code, or a gate finding (contract, hash, held_out, coverage, security, mutation, obligations, tool_probe): the next code round (the shared code counter state.rounds.code) |
| `code.tests` | CODE | TESTS | 3 (`MAX_CODE_ROUNDS`) | yes | code judge fix_tests: a testLoop, then a re-freeze, then the next code round |
| `code.suite` | CODE | CODE | 3 (`MAX_CODE_ROUNDS`) | no | 9.0.19 (#259 item 2): a red suite record: the coder once more in the same code round (r<m>s), once per round, its round number the round's; no fingerprint (the round's fingerprint entry is the one its later loop-back writes) |
| `code.aug` | CODE | TESTS | 1 | no | surviving mutants ruled tests: the augmentation round, once per run (augAt) |
| `code.clippy` | CODE | TESTS | 1 | no | a clippy lint on a frozen test line (ADR-1490): one clippy round per run (clippyAt) |
| `commit.hook` | COMMIT | CODE | 3 (`MAX_CODE_ROUNDS`) | yes | the commit was rejected by a repo commit hook: the next code round (shared code counter) |
| `push.hook` | PUSH | CODE | 3 (`MAX_CODE_ROUNDS`) | yes | the push was rejected by a repo pre-push hook: back to the coder (shared code counter) |
| `review.code` | REVIEW | CODE | 2 (`MAX_REVIEWS`) | no | review findings routed to the coder: MAX_REVIEWS reviews (body-only reviews not counted) |
| `review.update` | REVIEW | CODE | 2 (`MAX_UPDATE_REVIEWS`) | no | the re-review of an update-branch merge routed findings to the coder (R1-R5 pass): MAX_UPDATE_REVIEWS |
| `review.body` | REVIEW | REVIEW | 1 (`MAX_BODY_FIXES`) | no | PR body findings only (ADR-1438, ADR-1447): one pr-opener body update and a re-review (MAX_BODY_FIXES) |
| `ci.fix` | CI | CODE | 2 (`MAX_CI_FIX`) | yes | CI red, caused by the diff, no update-branch yet: a CI-fix coder round (MAX_CI_FIX) |
| `ci.update` | CI | REVIEW | 1 | no | update-branch, the base change overlaps PR files: the new head goes through the review again (once per run) |
| `ci.rewatch` | CI | CI | 1 | no | update-branch, no overlap: CI is watched again on the new head (once per run) |
| `ci.rerun` | CI | CI | 1 | no | CI red, not caused by the diff, every failure an Actions run: one rerun of the failed jobs per CI step |
| `replan.judge` | TESTS, CODE, REVIEW | REPLAN | 1 | no | a plan_wrong verdict or a plan-target finding: the re-plan; drive() (the parent's buildFromRef) builds at most one re-plan per run (unattended, state.autoReplanned), else it returns awaiting_confirmation |
| `replan.build` | REPLAN | LOAD | 1 | no | unattended: the re-plan passed its auto gates and builds in this run, once per run (state.autoReplanned); 9.0.3: taken in drive(), the parent's buildFromRef loop (replan no longer calls buildFromRef; drive() loops); 9.0.4: its round is the run's count of re-plan builds (state.loop.replans), so edge() caps the loop itself |
| `repair.judgment` | TESTS, CODE, COMMIT, PUSH, REVIEW, CI | REPLAN | 1 | no | 9.0.8 (car 8, design 4): unattended, a rounds-exhausted J_BUILD, J_FIX or J_CI stop (J_BUILD_R, J_FIX_R, J_CI_R) re-plans once per run, its reason the plan finding (the consts' second option, taken by the script); refused after update-branch, after a re-plan (this run or the loaded ref's), on IaC, after a coder test conflict, after the held-out gate, with no agent headroom. Taken in the child's repairJ (runChild calls it with the stop); drive() then runs replan as for plan_wrong |
| `retry.read` | any | the same state | 3 (`MAX_READ_RETRIES`) | no | 9.0.8 (car 8, design 4): a null result of a read-only step (judge agent type: dispatch, callRole, retryOnDrift) runs once more in place, one model tier up (ADR-1364): once per label, MAX_READ_RETRIES per run (readRetry). Any state, back to the same state (*). A second null stops as before (transient); a write step's null stays safety |

## Edge sites

Every `edge()` call, in source order, with the round the site passes.

<!-- prettier-ignore -->
| # | Function | Edge | Round | Fingerprint |
| --- | --- | --- | --- | --- |
| 1 | `readRetry` | `retry.read` | `++l.retries` | no |
| 2 | `planFindingsStop` | `plan.secret|plan.audit` | `eid ? 1 : r + 1` | yes |
| 3 | `shipSteps` | `push.hook` | `state.rounds.code` | yes |
| 4 | `shipSteps` | `replan.judge` | `1` | no |
| 5 | `shipSteps` | `review.update` | `upd.reviews` | no |
| 6 | `shipSteps` | `review.body` | `state.bodyFixes` | no |
| 7 | `shipSteps` | `review.code` | `reviews - (state.bodyReviews \|\| 0)` | no |
| 8 | `shipSteps` | `ci.update` | `1` | no |
| 9 | `ciStep` | `ci.rewatch` | `1` | no |
| 10 | `ciStep` | `ci.fix` | `nci` | yes |
| 11 | `ciStep` | `ci.rerun` | `1` | no |
| 12 | `repairJ` | `repair.judgment` | `1` | no |
| 13 | `testLoop` | `tests.fix` | `i + 1` | yes |
| 14 | `testLoop` | `replan.judge` | `1` | no |
| 15 | `testLoop` | `tests.fix` | `i + 1` | yes |
| 16 | `buildFromRef` | `code.fix` | `m` | yes |
| 17 | `buildFromRef` | `code.fix` | `m` | yes |
| 18 | `buildFromRef` | `code.clippy` | `1` | no |
| 19 | `buildFromRef` | `code.suite` | `m` | no |
| 20 | `buildFromRef` | `replan.judge` | `1` | no |
| 21 | `buildFromRef` | `code.fix` | `m` | yes |
| 22 | `buildFromRef` | `code.tests` | `m` | yes |
| 23 | `buildFromRef` | `code.fix` | `m` | yes |
| 24 | `buildFromRef` | `code.fix` | `m` | yes |
| 25 | `buildFromRef` | `code.fix` | `m` | yes |
| 26 | `buildFromRef` | `code.fix` | `m` | yes |
| 27 | `buildFromRef` | `code.aug` | `1` | no |
| 28 | `buildFromRef` | `code.aug` | `1` | no |
| 29 | `buildFromRef` | `code.fix` | `m` | yes |
| 30 | `buildFromRef` | `code.fix` | `m` | yes |
| 31 | `buildFromRef` | `code.fix` | `m` | yes |
| 32 | `buildFromRef` | `replan.judge` | `1` | no |
| 33 | `buildFromRef` | `code.fix` | `m` | yes |
| 34 | `buildFromRef` | `commit.hook` | `m` | yes |
| 35 | `buildFromRef` | `replan.build` | `++state.loop.replans` | no |

## Round loops and what is not an edge

The scan covers `planFindingsStop`, `replanWithFindings`, `planAndAudit`, `buildFromRef`, `replan`, with every closure inside them. Every loop there,
and every loop with an `await` anywhere in the file, is in exactly one list below. A `continue` of a round loop and a return inside one of an object with a
`findings`, `update` or `plan` key each need an earlier `edge()` call in the same block. A call of
`planAndAudit()`, `buildFromRef()`, `replan()`, `planWrong()`, `replanWithFindings()` needs an earlier `edge()` call in the block of its
statement, unless it is listed below.

<!-- prettier-ignore -->
| Round loop | In | End of the body |
| --- | --- | --- |
| `for (let i = 0; i < maxTestRounds; i++)` | `testLoop` | an `edge()` call (the body falls through to the next round) |
| `for (;;)` | `buildFromRef` | the code round after ship(): its edge was taken where shipSteps or ciStep returned the findings (push.hook, review.code, review.update, ci.fix) |
| `for (let i = steps.indexOf(from); i < steps.length; i++)` | `shipSteps` | a forward step: push, pr, review, writeback, stats, ready, ci |
| `for (;;)` | `ciStep` | none: the body ends with a return |
| `while (true)` | `buildFromRef` | an `edge()` call (the body falls through to the next round) |

Loops inside a round loop that are not round loops:

- `testLoop`: `for (const p of pending)`: the pre-freeze hook failures of each pending writer.
- `testLoop`: `for (let k = 0; ; k++)`: one scripted retry of the test judge in place (`if (k) halt`); an in-place retry, not a round. Not retry.read (car 8): a content retry (revise with no routable finding; the second stops safety), not a null.
- `testLoop`: `for (const f of routed)`: the routed findings by criterion.
- `buildFromRef`: `for (const f of x.status === "ran" ? x.findings : [])`: the clippy findings of one round.
- `ciStep`: `for (const c of cl.checks)`: the classified causes of the failed checks.

Loops with no loop-back (PLAIN):

- `chunkRounds`: `for (let round = 0; ; round++)`: a chunk-rewrite retry of a program step: only the program's bad_chunks steer a round, at most MAX_CHUNK_RETRIES (a halt), never back to a role. Not retry.read (car 8): it retries a content check (the program's bad_chunks), not a null result.
- `callerGrep`: `for (let b = 0; queue.length; b++)`: the caller-check dispatches of a symbol queue; an over-cap part is split or moves to the disk path, bounded by the symbol count and the caller read budget.
- `callerReadParts`: `for (let k = 0; k < pages; k++)`: the pages of one on-disk caller list, at most the read budget left (checked before the loop).
- `relayPaged`: `for (let k = 1; k <= v.pages; k++)`: the pages of one paged path list, at most PAGES_MAX (checked before the loop) and MAX_PAGE_READS a run.
- `buildCallerCheck`: `for (const k of PAGED_DEFS)`: the five path lists of the changed_defs relay, each read once (relayPaged).
- `verifyPlanCommit`: `for (let attempt = 0; attempt < 2; attempt++)`: one in-place retry of the read-only plan-commit check (2 attempts) on a relay problem. Not retry.read (car 8): a relay check, not a null (a null of its dispatch takes retry.read inside dispatch).
- `readParts`: `for (const k of ks)`: the parts of a parted relay, in order; a part that fails its check is read once more or stops.
- `replanWithFindings`: `for (const e of map || [])`: the symbols of the caller map: a pass over a list: it calls no role and goes back to no earlier step.
- `replanWithFindings`: `for (const f of findings)`: the symbols the findings name: a pass over a list: it calls no role and goes back to no earlier step.
- `planAndAudit`: `for (const f of state.findings)`: drops the held-out notes: a pass over a list: it calls no role and goes back to no earlier step.
- `planAndAudit`: `for (const x of relaxedReasons(prior, roundSnapshot(plan)))`: the relaxed reasons of this round: a pass over a list: it calls no role and goes back to no earlier step.
- `planAndAudit`: `for (const x of rx)`: the relaxed warnings: a pass over a list: it calls no role and goes back to no earlier step.
- `planAndAudit`: `for (const c of plan.criteria)`: the command allowlist of each criterion: a pass over a list: it calls no role and goes back to no earlier step.
- `planAndAudit`: `for (const f of audit.routed_findings || [])`: the audit's findings into the memory notes: a pass over a list: it calls no role and goes back to no earlier step.
- `buildFromRef`: `for (let i = 1; i <= MAX_CHUNK_RETRIES && got.parts.some((r, k) => !partOk(r, k, got.count)); i++)`: an in-place re-read of the plan-ref parts that failed their check, at most MAX_CHUNK_RETRIES times; a re-read, not a round. Not retry.read (car 8): a part check, not a null (a null part takes retry.read inside its dispatch).
- `buildFromRef`: `for (let k = 0; k < got.count; k++)`: the parts of one re-read pass.
- `buildFromRef`: `for (const o of pf.repo_obligations)`: the sealed obligations: a pass over a list: it calls no role and goes back to no earlier step.
- `buildFromRef`: `for (const x of [subj.main, subj.fix(1)])`: the two commit subjects: a pass over a list: it calls no role and goes back to no earlier step.
- `buildFromRef`: `for (const c of v.commits_since || [])`: the commits since the plan: a pass over a list: it calls no role and goes back to no earlier step.
- `buildFromRef`: `for (const c of testable)`: the test files of each criterion: a pass over a list: it calls no role and goes back to no earlier step.
- `buildFromRef`: `for (const f of c.test_files)`: the test files of one criterion.
- `buildFromRef`: `for (const [g, n] of Object.entries(Object(resume.gates_seen)))`: the resumed gate records: a pass over a list: it calls no role and goes back to no earlier step.
- `buildFromRef`: `for (const [k, s, n] of BODY_KEYS)`: the resumed body-route keys: a pass over a list: it calls no role and goes back to no earlier step.
- `fleetScan`: `for (const c of r.commits)`: the scanned commits: a pass over a list: it calls no role and goes back to no earlier step.
- `fleetScan`: `for (const q of fleetInternalPaths(c.files))`: the fleet-internal paths of one commit.
- `routeFacts`: `for (const c of r.checks)`: the body-fact checks: a pass over a list: it calls no role and goes back to no earlier step.
- `updRefusal`: `for (const x of [npmTargetOf(tc)].concat([tc].concat(cmds).map(shTargetOf), [tc].concat(cmds).map(pyTargetOf)))`: the script targets of the test and check commands: a pass over a list: it calls no role and goes back to no earlier step.
- `updRefusal`: `for (const x of syms)` (3 loops): the sealed symbols (R5 checks): a pass over a list: it calls no role and goes back to no earlier step.
- `updRefusal`: `for (const p of sealedPaths[x.symbol])`: the sealed paths of one symbol.
- `updRefusal`: `for (const n of Object.keys(g.occurrences))`: the occurrences of the base change: a pass over a list: it calls no role and goes back to no earlier step.
- `updRefusal`: `for (const k of g.occurrences[n])`: the occurrences in one file.
- `updRefusal`: `for (const n of Object.keys(g.paths))`: the paths of the base change: a pass over a list: it calls no role and goes back to no earlier step.
- `updRefusal`: `for (const p of g.paths[n])`: the paths of one name.
- `orchScan`: `for (let k = 2; orchLabels.indexOf(ol) >= 0; k++)`: finds a label not used yet; no agent call in the loop.
- `writerRc`: `for (const k of Object.keys(state.rc || {}))`: the runner-config keys: a pass over a list: it calls no role and goes back to no earlier step.
- `shortWriter`: `for (const p of pending)` (3 loops): the pending criteria of one writer call: a pass over a list: it calls no role and goes back to no earlier step.
- `shortWriter`: `for (const f of p.criterion.test_files)` (2 loops): the test files of one criterion.
- `shortWriter`: `for (const f of out.files)`: the files the writer reports.
- `shortWriter`: `for (const id of ids)`: the criterion ids of the writer's result.
- `shortWriter`: `for (const t of out.tests)`: the tests the writer reports.
- `fullWriters`: `for (let idx = 0; idx < results.length; idx++)`: the results of the parallel writers of one round, in order; each null result stops, and retryOnDrift re-asks at most once.
- `afterWriters`: `for (const p of pending)` (3 loops): the pending writers of one round: a pass over a list: it calls no role and goes back to no earlier step.
- `afterWriters`: `for (const f of writerOut[p.criterion.id].files)`: the files one writer reports.
- `afterWriters`: `for (const x of fmt.check_notes)`: the format notes.
- `afterWriters`: `for (const f of p.criterion.test_files)`: the test files of one criterion.
- `afterWriters`: `for (const f of writerOut[cid].files)`: the files of one writer.
- `afterWriters`: `for (const k of keys)`: the changed hash keys: each stops or is recorded.
- `afterWriters`: `for (const p of uniq)`: the unreported paths: each stops.
- `onPlanRefs`: `for (const e of refs)`: the new plan refs into the frozen git map: a pass over a list: it calls no role and goes back to no earlier step.
- `freeze`: `for (const c of testable)`: the test files of each criterion: a pass over a list: it calls no role and goes back to no earlier step.
- `freeze`: `for (const f of c.test_files)`: the test files of one criterion.
- `freeze`: `for (const f of refreeze.files || refreeze.only || [])`: the files a re-freeze may change.
- `freeze`: `for (const k of keys)`: the changed hash keys of a re-freeze: each stops or is recorded.

Continues of a round loop that go forward:

- `shipSteps`, `if (await tfGate("infra:tf-gate:push" + (pushes > 1 ? ":p" + pushes : ""), scanDiff))`: PUSH -> PR: Max pushed the IaC diff himself (ADR-1175).
- `shipSteps`, `if (skipWb)`: WRITEBACK -> STATS: the update-branch re-review keeps the run's write-back.

Not `retry.read` (car 8): `orchScan` retries itself once by recursion (`return orchScan(head, ..., true)`
on a program error, `again` bounds it); the second result counts, an error is a warning, never a stop.
The coder-file retry (the coder ran a role file that is not the shipped one) re-asks a write step once,
then stops safety. Neither is a null result of a read-only step. The scan sees no loop in either.
`retry.read` itself has no loop: `readRetry()` bounds it (once per label, `MAX_READ_RETRIES` per run).

Re-entries whose edge was taken before, and the entries (the callers of each re-entry are pinned with
their counts; a call of `planAndAudit`, `buildFromRef`, `replan`, `planWrong` or `replanWithFindings`
anywhere else in the file needs an `edge()` before it):

- `buildFromRef`: `planWrong("pr-review", ...)` (2 calls): replan.judge was taken at the {plan} return of shipSteps (a resumed run's ship() too).
- `testJudgeReplan`: `planWrong("test-judge", ...)`: replan.judge was taken at the {plan} return of testLoop.
- `planWrong`: `replan(...)`: every caller of planWrong took replan.judge (or is listed here).
- `replanWithFindings`: `planAndAudit(...)`: planFindingsStop took plan.audit or plan.secret before its only call of replanWithFindings.
- `buildFromRef`: `replan(r.replan)`: drive(), the engine's seam loop of buildFromRef: the child took replan.judge before it answered {replan}; replan returns the next build's arguments, and the loop takes replan.build before it builds them.
- `planMode`: `planAndAudit(...)`: an entry: plan mode's first plan (PLAN).
- `planMode`: `buildFromRef(...)`: an entry: plan mode builds in the same run (confirm auto or default): LOAD after SEAL.
- `buildMode`: `buildFromRef(...)`: an entry: build mode (LOAD).
- `runChild`: `buildFromRef(...)`: an entry: the child workflow's build (LOAD).
- `replan`: `planAndAudit(...)`: the re-plan's own plan (maxRounds 0, no audit round): the REPLAN state, entered by replan.judge.
