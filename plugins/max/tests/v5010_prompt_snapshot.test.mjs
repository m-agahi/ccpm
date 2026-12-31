// fleet 5.0.10 (ledger 2031): the prompts the workflow sends are pinned.
//
// 5.0.10 shrank build-engine.js (comments moved to docs/, repeated prompt
// fragments built once) with no change in what any agent receives. This test
// keeps it that way: for each main scenario it hashes every agent call the
// workflow makes (label, prompt and opts: schema, model, agent type) plus the
// run's final status. A refactor that changes one byte of one prompt fails
// here; a deliberate prompt change updates the pin in the same commit.
//
// The fleet version is masked (<V>), so a version bump alone keeps the pins
// (with it every sha256 and long base64 run: see mask).
// Print fresh pins: FLEET_SNAPSHOT_PRINT=1 node --test plugins/max/tests/v5010_prompt_snapshot.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SOURCE, ARGS, PC, PB, happy, run, runOne } from "./harness.mjs";

const VERSION = /^const FLEET_VERSION = "(\d+\.\d+\.\d+)";$/m.exec(SOURCE)[1];
// The version also reaches the sealed plan ref and run-state, so the chunked
// base64 of their JSON and every sha256 over it differ per version: those are
// data, not prompt text, and are masked too.
const mask = (s) => s.split(VERSION).join("<V>").replace(/[0-9a-f]{64}/g, "<SHA>").replace(/[A-Za-z0-9+/]{100,}={0,2}/g, "<B64>");

function digest(out) {
  const h = createHash("sha256");
  for (const c of out.calls) h.update(mask(JSON.stringify([c.label, c.prompt, c.opts])) + "\n");
  h.update(mask(JSON.stringify(out.result && out.result.status)));
  return { calls: out.calls.length, sha256: h.digest("hex") };
}

// confirm "auto": the gates pass and the same run builds (build_task_run.test.mjs autoHappy)
function autoHappy() {
  return Object.assign(happy(), {
    "hasher:pre-intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "role:fleet-intent-judge": {
      status: "ok",
      reason: "matches the task",
      verdict: "approve",
      deviations: [{ item: "adds f()", allowed_by: "task body: 'add f'", source_ref: "L42", fails_closed: true, verdict: "approve", reason: "asked for" }],
      coverage: { covered: true, missing: [] },
    },
    "hasher:fp-post:intent": { status: "ok", fingerprint: { head: PB, tree: "P0" } },
    "infra:precommit-ids": { status: "ok", reason: "read", present: true, ids: ["prettier", "check-json"], parser: "yaml" },
  });
}

function shortPath() {
  const s = happy();
  s["role:scope-and-plan"].est_diff_lines = 10;
  s["role:scope-and-plan"].new_behaviour = false;
  delete s["role:fleet-test-writer:AC1:r1"];
  delete s["role:fleet-test-writer:AC2:r1"];
  s["role:fleet-test-writer:short:r1"] = {
    status: "ok",
    reason: "red",
    criterion_id: "short",
    tests: [{ name: "test_a1", covers: "AC1: x" }, { name: "test_b1", covers: "AC2: y" }],
    files: ["tests/test_a.py", "tests/test_b.py"],
  };
  return s;
}

const SCENARIOS = {
  "plan then build (confirm ask)": () => run(happy(), ARGS),
  "confirm auto (gates, then build in one run)": () => runOne(autoHappy(), { ...ARGS, confirm: "auto" }),
  "short path (one test writer)": () => run(shortPath(), ARGS),
  "probe": () => {
    const s = happy();
    delete s.__dispatch;
    return runOne(s, { mode: "probe", repo: "/r", date: ARGS.date });
  },
};

// 6.0.0 stream 1: nested program slots require digest and keys (schemas of preflight, workspace,
// branch-scan, stage-plan, format-plan, verify-plan-commit, verify-plan), gh_identity's tried
// diagnostics (workspace schema), intake's relaunch rule (prompt), infra:ruleset-surface:plan (new call)
// 6.0.0 stream 2: infra:policy (new build call)
// 6.0.0 stream 2: plan doc off the branch (stage-plan, commit-plan, verify-plan-commit, verify-plan prompts; pr-opener tldr; branch-scan head)
// 6.0.0 stream 2 (security review): roles read the plan at plan_blob; verify no longer writes a copy
// 6.0.0 stream 2: infra:pr-convention:plan (new plan call); convention subjects; pr-opener title and body_convention; planner component
// 6.0.0 stream 2 (security review): plan_blob is the blob id; verify-plan reads replace_refs
// 6.0.0 stream 2 (security review): plan_hash prints args and a digest
// 6.0.0 stream 3 (2044): infra:pr-stats and infra:state:shipped (new build calls)
// 6.0.0 stream 3 (2045): infra:pr-ready (new build call)
// 6.0.0 stream 3 (2034): infra:orch-scan and infra:ci-watch:w1 (new build calls)
// 6.0.0 security review (2034): ci_watch failed[].verified in the schema
// 6.0.0 (2034, advisor): the orchestrator scan before ready; ci in the run-state
// 6.0.0 security review (S6): the CI write-back line has fixed fields only
// 6.0.0 review (REQUEST CHANGES): ci_watch prints no log text; orch_scan args; pr_state modes; the CI write-back (:ci) and infra:pr-stats:final (new build calls)
// 6.0.1 (2050): verify_since commits_since[].parents in the schema
// 6.1.0 review B2 (2051): fleet_scan base in the schema (the only change: checked with base removed)
// 6.1.0 delta review: treeCmd, the re-plan reset branch/update-ref and the code-judge role's scratch read-tree run git with hooks off (the only changes: checked with the three reverted)
// 6.2.0 (2058): the intake prompt's body_slug page read and body_slug in the source schema (the only changes: checked with both reverted)
// 6.2.0 review (M1, L2): body_slug in the intake return shape, the MUST-carry rule and the exact wiki_read call format (the only changes: checked with both prompt edits reverted)
// 6.2.2 (2104, 2107): the preflight probe prints hash_lines= before its hash lines (probe: the only change, checked with it reverted); format_files hook_failed, hook_output and unknown_hooks, and the policy caps pre_freeze_hooks, in the schemas (ADR-1237)
// 6.2.2 review (M2, L1-L3): the format_files pre-freeze keys (hook_failures, hook_head, hook_sha256, hook_timeout) in the schemas (the probe pin is unchanged)
// 6.2.2 re-review (D-L1): format_files fix_timeout in the schema (the probe pin is unchanged)
// 6.3.0 (ADR-1239): infra:policy:plan (new plan call) and unattended in the policy caps schema (the only changes: with both reverted every pin is 6.2.2's; probe unchanged)
// 6.3.2 (2130): the ruleset-surface and hook-surface prompts say a non-null error with exit 0 is still status ok (the only change: with that sentence removed every pin is 6.3.1's; probe unchanged)
// 6.3.3 (2144): the code judge's suite_result schema is JUDGE_SUITE (the only change: with the judge entry put back to SUITE every pin is 6.3.2's; probe unchanged)
// 6.3.4 (2176): infra:plan-chunks:r0w0 (new plan call) carries the chunks; commit-plan carries none and relays bad_chunks; load-ref reads in part mode; bad_chunks, written and part in INFRA_SCHEMA (probe unchanged)
// 7.0.0 (yaadgaar #699): the intake prompt has one ledger branch (yaadgaar) and no body page read; the preflight census asks for mcp__yaadgaar__read_task only (the probe pin moves); the reworded yaadgaar read and write-back prompts; no infra:ledger-read:pre, infra:ledger-writeback or their :ci calls (4 fewer build calls on the default legacy ledger fixture)
// 7.0.0 review F2, F4: the default fixture is yaadgaar task #42 (input #42; + infra:yaadgaar-read, infra:yaadgaar-writeback and their :ci calls: 4 more build calls), and title, body_slug, page_project and page_tags leave INFRA_SCHEMA results and body_slug leaves SOURCE_SCHEMA (both move the pins: with the schema fields put back the plan-then-build pin is 9b97deb7..., not the one below; probe unchanged)
// 7.1.0 (L2145): + infra:pr-tests after the pr-opener (one more build call), the code judge suite_result types passed, the pr-opener role sha moves (probe unchanged)
// 7.3.0 car 2: + infra:fleet-branch in plan mode (#43, one more call each), the intake plan-path rule (#63), the plan-mode workspace fast-forward rule (#39), the parked meta prompt and its digest/args opts (#42), fast_forwarded and the parked part keys in the schemas (probe unchanged)
// 7.3.0 car 4: the workspace exclude_add program and settings rewrite (#9), format-plan via format_files plan mode (#9), commit-plan retire via parked.py (#9), purge.py (#9), the chunk Write-tool steps (Q4 (a)), scratch_copy_cmd role inputs and role shas (#54, #60, #65), the call-shaped caller cap text (#40) (probe unchanged)
// 7.4.0 car 1: the push and push-probe prompts run push.py (#9), the hook stop text (#36 B1) (probe unchanged)
// 7.4.0 car 6: the role shas (#26, #45, #46, #60, #61, #72), the uv build vars (#73), touches_gate, test_conflict, target and parent in the schemas (no new call; probe unchanged)
// 8.0.0 car B1 (#62): each build-dir reset runs the PATH check of its step (repo, token, the path_check command and slot): 7 fewer build calls, no standalone infra:path-check at the paired sites (probe unchanged)
// 8.0.0 car B2 (#62): infra:surfaces:plan runs the hook_surface, ruleset_surface and pr_convention programs (one slot each) and infra:surfaces:r<n> the hook_surface and changed_defs programs: 2 fewer plan calls, 1 fewer build call (probe unchanged)
// 8.0.0 car G1: the preflight prompt and schema run gate_tools.py <repo> <AUDIT_IMAGE> in a gate_tools slot (no new call; the probe pin moves with the preflight prompt)
// 8.0.0 car G2: each code round runs infra:build-reset:gates:r<n> and infra:gates:r<n> (cover_diff.py) before the code judge's reset: 2 more build calls; the code judge's script_findings carries coverage, its schema exemptions, the code-judge and pr-opener role shas move (probe unchanged)
// 8.0.0 car G3: plan mode runs infra:held-out:write (held_out.py write, the examples as base64 chunks) after infra:stage-plan: 1 more plan call (the harness planner returns one held-out example); the sealed plan ref carries held_out; the scope-and-plan role sha moves (probe unchanged)
// 8.0.0 car G4: each code round with a sealed store runs infra:build-reset:held-out:r<n> and role:fleet-held-out-runner:r<n> (held_out_cmd, scratch_copy_cmd, the sealed held_out) before the code judge's reset: 2 more build calls; the code judge's held_out_results carries the runner's result, the role table gains fleet-held-out-runner, the code-judge role sha moves; the runner has its own database (fleet_hrun, in the verify-plan list) and a private HOME, TMPDIR and XDG_* (probe unchanged)
// 8.0.0 car G5: infra:gates:r<n> runs mutants.py as its 2nd slot (mutation), one Bash call per slot, one after the other (no new call); the code judge's script_findings carries mutation, its schema mutant_rulings, the code-judge role sha moves; the run state carries held_out_seen (step 0) (probe unchanged)
// 8.0.0 car G7: infra:gates:r<n> runs sec_scan.py as its 3rd slot (security_scan; no new call); the code judge's script_findings carries security, the code-judge role sha moves; AUDIT_IMAGE is the real digest and the preflight runs gate_tools.py with timeout 600000 ms (the preflight pull; the probe pin moves)
// 8.0.0 car G8: the code judge's script_findings top-level reason no longer says the gates are not run yet (SCRIPT_FINDINGS_GATES; no new call; probe unchanged)
// 8.0.0 car R (#38): the plugin is max: the preflight globs cache/*/max/<V>/scripts and every judge-type call runs on agent max:judge (was fleet:judge). Checked: with those two names mapped back to fleet the 8.0.0 G8 pins match, so the change is the name only (all four pins move)
// 8.0.0 car F (MEDIUM): infra:gates:r<n> runs security_scan first, then coverage, then mutation (A-M5; no new call); the gates have their own database (fleet_gates, A-M8); db_up asks for timeout 600000 ms (B-M3); the held-out runner's result schema allows store timeout and the scope-and-plan and held-out-runner role shas move (A-M6, B-M1); the program pins of cover_diff, mutants, scratch_copy, gate_tools and db_up move (probe unchanged)
// 8.0.1 (#76): each plan and build run claims the task lock (infra:run-lock, parked.py claim) and releases it in main's finally (infra:run-lock:release): 2 more calls per run, 2 under confirm auto (one claim, one release); format-plan's plan_dsn prints plan_sha256 (its keys move); the parked, plan_dsn and plan_ref_write program pins move (probe unchanged)
// 8.0.2 (#77): the preflight probe captures its stdout and stderr and prints probe_sha= last, and drops hash_lines= (the only change besides the version: checked with the probe command and FLEET_VERSION put back, every pin is 8.0.1's)
// 8.1.0 (#75): the held-out runner role file (sandbox-run, store sandbox) and its schema enum move, the cover_diff, mutants and scratch_copy program pins move, the program table gains sandbox, and the version moves (probe unchanged)
// 8.2.1 (#82): every relay checked against a program digest runs on sonnet first (the model is in the pin) and the version moves: all four pins move, no prompt text or call count changes
// 8.2.3 (#85): format_files gains the digested key base_red (the format prompts name it, the program-output schema types it): the three build pins move, probe unchanged
// 8.2.4 (#86): the held-out runner role file names the printed store_digest (not digest) and held_out.py show prints store_digest (the held_out schema and the show key list gain it); the version moves: the three build pins move, probe unchanged
// 8.2.5 (#89): the build env note ends with the paste-literally rule, the hook env starts with PYTHONDONTWRITEBYTECODE (the commit <git> prefix drops its own copy), every role prompt asks for timeout 600000 ms, the held-out runner role sha moves, and the version moves: the three build pins move, probe unchanged
// 8.3.0 (#87, #95, #98): infra:surfaces:plan's ruleset_surface prompt and schema gain checks (#95); the build env note says a nested $(...) needs its own prefix (#98), in all 7 build role prompts; the harness fixture tldr is "add thing" (#87, the PR title comes from the tldr), seen in the pr-opener and yaadgaar write-back inputs; the scope-and-plan, plan-audit and pr-opener role shas move (masked); same call counts: the three build pins move, probe unchanged
// 8.3.2 (#103): every build-mode hasher prompt passes the lock's task id and nonce to hasher.py (the per-gate heartbeat) and its read-only line names the lock heartbeat; #101 changes no prompt. Checked: with those two hasher edits stripped every pin is 8.3.1's; same call counts: the three build pins move, probe unchanged
// 8.3.3 (yaadgaar #97): the plan-ref chunks are PLAN_CHUNK_CHARS (2000) long, so the infra:plan-chunks writer prompt says "(2000 characters each at most)" and carries more, shorter chunks (each with its sha256), and commit-plan's plan_ref_write command carries a longer chunk sha256 list. Checked: with PLAN_CHUNK_CHARS put back to 4000 every pin is 8.3.2's (the #102 role-file edits only move masked role shas; the preflight PATH-check retry runs only on a bad relay); same call counts: the three build pins move, probe unchanged
// 8.3.4 (yaadgaar #79): the mutants program pin, the code-judge role sha and the version move; all three are masked, so no pin moves (probe unchanged)
// 8.4.0 (yaadgaar #25): no prompt changes; opts.agentType does: every call names a max type, and plan-audit, the plan-mode sweep, pr-view and ci-logs run as max:judge. Checked: with agentType put back to 8.3.5's (max:judge where it was, else absent) every pin is 8.3.5's; same call counts: the three plan/build pins move, probe unchanged
// 8.5.0 (yaadgaar #105): the intake prompt gains the relay rule and its return shape names relay, and INTAKE_SCHEMA requires the relay property; same call counts: the plan and build pins move, probe unchanged. Checked: with the prompt and schema edits reverted every pin is 8.4.0's
// 8.5.1 (yaadgaar #106): no prompt change; the gate_tools program pin and the version move, both masked; same call counts.
// 8.5.2 (yaadgaar #107): no prompt change; the intake requirement check and the version move (masked); same call counts, no pin moves.
// 8.5.3 (yaadgaar #111): no prompt change; the caller check reads auto (doc and lock) pages outside the read budget and the version moves (masked); same call counts, no pin moves.
// 8.5.4 (yaadgaar #108 step 1): no prompt change; stop_gate names, the legacy plan_ref refusal text, the hasher pin and the version move (masked); same call counts, no pin moves.
// 8.5.5 (yaadgaar #108 step 2): infra:surfaces:plan runs plan_dsn first (its prompt lists the command and its schema gains the plan_dsn slot); same call counts: the three plan/build pins move, probe unchanged.
// 8.5.6 (yaadgaar #108 step 3 + item 8): the policy program's caps schema types run_budget (the policy prompt's schema); same call counts: the three plan/build pins move, probe unchanged. Checked: with run_budget dropped from the caps schema every pin is 8.5.5's
// 8.9.0 (#108 step 6, the engine once-only guard): the parked program's typed keys gain marked, blocked and marker (the run-lock schemas); same call counts: the three plan/build pins move, probe unchanged. Checked: with those three PROGRAM_OUT keys dropped every pin is 8.9.0's earlier one
// 8.9.3 (#117 d): + infra:state:ready (the run-state after ready, before the CI watch) in every build: one more call, the three plan/build pins move, probe unchanged. Checked: with the ready save dropped every pin is 8.9.2's
// 8.9.5 (yaadgaar #112, review of #121): plan-audit's caller_check gains auto_unlisted (the doc and lock hit count per symbol checked by code hash; {} in these scenarios) and the plan-audit role sha moves (masked); same call counts: the three plan/build pins move, probe unchanged. Checked: with auto_unlisted dropped from caller_check every pin is 8.9.4's
// 8.9.7 (yaadgaar #110): the infra:gates:r<n> prompt passes cover_diff.py a 7th arg, the census python coverage tier ("unsupported" here; mutants keeps 6), and the cover_diff program pin moves; same call counts: the three plan/build pins move, probe unchanged
// 8.9.8 (yaadgaar #124): + infra:pr-stats:open (the stats block after the first PR open) in every build: one more call, the three plan/build pins move, probe unchanged. Checked: with that call dropped every pin is 8.9.7's
// 8.9.9 (yaadgaar #122): the pr-review schema's category enum gains pr_body_format (the pr-review and the pr-opener role shas move, masked); same call counts: the three plan/build pins move, probe unchanged. Checked: with that enum entry dropped every pin is 8.9.8's
// 8.9.10 (yaadgaar #129): the pr-review schema's category enum gains pr_title (the pr-review role sha moves, masked); same call counts: the three plan/build pins move, probe unchanged. Checked: with that enum entry dropped every pin is 8.9.9's (the #123 subject builder gives the fixture tldr the same subject)
// 8.9.14 (yaadgaar #119): infra:branch-scan and infra:verify-plan run runtime_docs.py after test_db_decl.py (their prompts list the command and return runtime_docs, the schema gains the runtime_docs slot), and every callers prompt passes the runtime-doc list as its last argument (callers prompts name args); same call counts: the three plan/build pins move, probe unchanged. Checked: with src/build-engine.js, roles/scope-and-plan.md and scripts/callers.py at 8.9.13 (the version and the tests of this commit kept) the three old pins come back.
// 8.9.14 review of 3d945e5: the plan ref seals plan_facts.runtime_docs (the plan-ref chunks the commit-plan prompt carries hold it); same call counts: the three plan/build pins move, probe unchanged. Checked: with only that plan_facts line dropped from src the 3d945e5 pins come back.
// 8.9.15 (yaadgaar #131, #130): the pr-review schema's findings require body_quote (string or null), and the pr_state relay schema (every pr_state step: infra:pr-ready here) gains the body mode's typed keys; the pr-review and pr-opener role shas, the pr_state program pin and the version move (masked); no infra:pr-body call runs here (no body convention, no body finding); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only the body_quote schema reverted, or only the pr_state keys reverted, the pins still move; with both reverted every pin is 8.9.14's.
// 8.9.15 review of d9ae4c6: the pr_state relay schema gains the body mode's checker key (B2); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only that schema key reverted every pin is d9ae4c6's.
// 8.9.17 (yaadgaar #133): the code-judge schema gains the required advisories array (items {path, hunk, signature}, signature an id enum) and the code-judge role sha moves (masked); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only the advisories schema property and its REQUIRED_ON_OK entry reverted every pin is 8.9.16's.
// 8.9.18 (yaadgaar #132): the preflight census prompt gains one sentence (copy each name exactly as written; another mcp__<server>__ prefix is not one of these names); same call counts: all four pins move (every scenario runs preflight). Checked: with only that sentence dropped from src every pin is 8.9.17's
// 8.9.18 review of #134 (Max): the census drops "or that is already in your tool list" (ToolSearch's answer is the only source); same call counts: all four pins move. Checked: with only that clause put back in src every pin is 099d08b's
// 8.9.20 (yaadgaar #142): the census leaves the preflight agent (its prompt, return list, schema and program slots drop gate_tools) and runs as its own agent, infra:gate-tools:preflight, right after it, with the literal command the script builds: + 1 call per preflight (plan then build 91 -> 93, confirm auto 91 -> 92, short path 90 -> 92, probe 2 -> 3); all four pins move. Checked: with the infra:gate-tools:* calls left out and the preflight call hashed by its label only, the four digests are the same on master f365bc0 (src and harness) and on this commit
// 8.9.21 (yaadgaar #147): format_files gains the digested keys checked_hooks and default_hooks (the format-plan, format-tests and format-code prompts name them, the program-output schemas type them) and format-tests sends select.default_checks; same call counts: the three plan/build pins move, probe unchanged. Checked: with only those two keys and that select flag stripped from the serialized calls (3 calls per scenario), every pin is 8.9.20's
// 8.9.22 (yaadgaar #150): infra:format-code:r<m> runs clippy_check.py as its 2nd command (its prompt names the command and returns clippy, its schema gains the clippy slot); the coder role sha and the version move too (masked); same call counts: the three plan/build pins move, probe unchanged. Checked: with the 8.9.21 test file and only the clippy text, the clippy schema property and its required entry stripped from the format-code calls, every pin is 8.9.21's
// 8.9.23 (yaadgaar #151): format_files gains the digested key check_notes (the format-plan, format-tests and format-code prompts name it, the program-output schema types it); same call counts: the three plan/build pins move, probe unchanged. Checked: with only that key stripped from the src PROGRAM_KEYS and PROGRAM_OUT, every pin is 8.9.22's
// 8.9.25 (yaadgaar #143): each agent's opts.phase gains the run tag "<repo> #<task> <mode>: " (prompts and labels unchanged); same call counts: all four pins move. Checked: with only that tag stripped from opts.phase in a scratch copy of this test, every pin is 8.9.24's
// 8.9.33 (yaadgaar #174): changed_defs prints and relays the digested key unproven (the surfaces prompt names it, both changed_defs schemas type it); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only that key removed from PROGRAM_KEYS, the two schemas and the harness relay (and the engine's list check) every pin is 8.9.32's.
// 8.9.38 (yaadgaar #181): the code-judge schema's mutant_rulings items gain the optional criterion (string or null), and the code-judge role sha moves (masked); same call counts: the three plan/build pins move, probe unchanged. Checked: with only that schema property dropped from src every pin is 8.9.37's
// 8.10.2 (yaadgaar #187): the preflight prompt runs workflow_shadow.py and returns workflow_shadow {shadows, undecided, dirs, candidates, cwd, args} (its return list and schema gain the slot); same call counts: all four pins move. Checked in a scratch copy: with only the preflight prompt sentence, the return-list key and the schema property reverted, every scenario gives the old pins.
// 8.10.5 (yaadgaar #176): infra:surfaces:plan runs runner_cfg.py as a 2nd slot (its prompt command and the slot's schema), the scope-and-plan schema's allowed_additions gains runner_config, and every build hasher command passes {tests, runner_config} (null here); the scope-and-plan role sha and the version move (masked); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only the slot, its check, the schema property and the hasher argument reverted, every scenario gives the 8.10.4 pins.
// 8.10.5 review of #164: runner_cfg.py also gets the plan worktree (a 2nd argument in the plan surfaces command); the test-writer, test-judge and scope-and-plan role shas move (masked); a writer gets runner_config only when a declared file is in its test_files (none here); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only the worktree argument dropped, every scenario gives the first 8.10.5 pins (f44d3b8b, 021b1f7a, 1bcc44cd).
// 8.10.6 (yaadgaar #182, #185): the hasher relays the digested key rc_none (every hasher prompt names it, the hasher schema types it) and the test-writer schema's tests items gain the optional renamed_from; the test-writer role sha and the version move (masked); same call counts: the three plan/build pins move, probe unchanged. Review of #165: the hasher base mode also relays the digested key added (hasher:base prompts name it, the hasher schema types it) and the mutants program's survived items gain site; same call counts. Checked in a scratch copy: with only rc_none and added (PROGRAM_KEYS, the hasher schema, the harness relay digest), the renamed_from property and the site property reverted, every scenario gives the 8.10.5 pins.
// 8.10.10 (yaadgaar #192): each agent's opts.phase drops the 8.9.25 run tag (it is the plain meta.phases title again; prompts and labels unchanged); same call counts: all four pins move. Checked: on master 860cec0 (8.10.9), with only that tag stripped from opts.phase in a scratch copy of this test, every pin is the new one
// 8.10.21 (yaadgaar #207, ADR-1761): infra:stage-plan and infra:verify-plan-commit run plan_hash.py with "sections" and name the digested keys of plan_hash:sections (open_decisions_count, open_decisions, non_goals, truncated); the plan_hash program-output schema types them; same call counts: the three plan/build pins move, probe unchanged. Review of #178 and ADR-1762: build mode's infra:verify-plan runs it with "sections" too, the keys gain open_decisions_unknown, and the scope-and-plan and plan-audit role shas move (masked). Checked in a scratch copy: with only the three prompt edits and the schema property reverted (the engine logic, the roles, the new plan_hash.py and version 8.10.21 kept), every scenario gives the 8.10.17 pins
// 8.10.23 (yaadgaar #196): test_db_decl gains the digested key ci_db (the branch-scan and verify-plan prompts name it, the program-output schema types it, with unparsed since the review of #179); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with that key removed from PROGRAM_KEYS and PROGRAM_OUT and from the harness stub (its ci_db: null default and the ci_db fill), then build-workflow.mjs run (the tests run the built files), every pin is 8.10.21's
// 8.10.36 (yaadgaar #199): test_db_decl gains the digested key ci_tests (the branch-scan and verify-plan prompts name it, the program-output schema types it); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with that key removed from PROGRAM_KEYS and PROGRAM_OUT (and its shape check skipped), then build-workflow.mjs run, every pin is 8.10.35's
// 9.0.0 (yaadgaar #126 car 1, ADR-1754): the plugin rename moves every agent type, workflow name and cache path to max (and the intake example "try one of the tasks with" + the plugin name); same call counts: all four pins move. Checked: with "max:", "/max/" and that example mapped back to the 8.10.38 names in the mask, all four pins are 8.10.38's.
// 9.0.7 (yaadgaar #126 car 7): parked.py claim prints the digested key claimed_at and state_write.py the digested keys claimed_at and elapsed_s (the run-lock and run-state prompts name them, the program-output schemas type them; both program shas move); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with only the two programs, their PROGRAM_KEYS entries and the two schema properties reverted (the engine's budgets and version 9.0.7 kept), every scenario gives the 9.0.6 pins
// 9.0.10 (yaadgaar #126 car 9, #21): every hasher prompt passes the run's own ref prefixes as argv 5 (its Inputs line names own_refs) and names the digested keys own_refs and foreign_refs (printed and returned key lists, one sentence), and the hasher schema types them; hasher.py's sha moves (masked); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy of this test: with only that sentence, the two keys in the key lists, the argv 5 word, the own_refs input and the two schema properties stripped from the serialized calls, every scenario gives the 9.0.9 pins
// 9.0.11 (yaadgaar #118, car 10): the path-list schema type PATHS (an array or page 0) in the hasher, verify_since,
// fleet_scan, tf_gate, review_paths and changed_defs schemas; with PATHS = STRS the 9.0.10 pins come back
// 9.0.16 (yaadgaar #256): infra:gates:r<m> runs a 4th slot, suite (suite_run.py: its command, printed and returned key
// lists, the gates input list) and its schema gains the suite slot; the coder and code-judge role shas and the program
// table move (masked); same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with
// only the suite slot dropped from the runGate call (extra []), every pin is 9.0.15's. The second security review adds
// the digested key log to suite_run (its printed and returned key lists and its schema): the three pins move again.
// The third review adds log_sha256 and log_bytes (the same lists), and the build-reset schema gains the suite_log slot
// type: the three pins move again; no default run carries a record, so no reset prompt gains the check command.
// The fourth review replaces log, log_sha256 and log_bytes by the digested key tail and drops the reset's suite_log
// slot: the three pins move again. The fifth review removes tail: the key list is the first 9.0.16 commit's again,
// and so are the three pins. The delta review's design change moves suite_run out of the gates step into its own relay
// infra:suite:r<m> (one more call per code round: calls + 1 in each build scenario; the gates prompt and schema lose
// the suite slot, suite_run.py's sha moves): the three pins move
// 9.0.17 (yaadgaar #258, options b and e): every scope-and-plan prompt gains the inputs callers_cmd, callers_cap,
// self_check_rules and runtime_docs (the planner's callers self-check); the scope-and-plan role sha moves (masked); no
// default scenario has a fix round, so no delta input or delta schema is sent; same call counts: the three plan/build
// pins move, probe unchanged. Checked in a scratch copy of this test: with only those four keys deleted from the Inputs
// line of the role:scope-and-plan calls, every scenario gives the 9.0.16 pins
// 9.0.18 (yaadgaar #257): every SLIM_LABELS call runs as max:relay (opts.agentType); no prompt, schema or model
// changes, same call counts: all four pins move. Checked in a scratch copy of this test: with each max:relay call's
// agentType mapped back to its WANT_AGENT type, every scenario gives the 9.0.17 pins. Review of #216: the write
// relays leave SLIM_LABELS (they run as max:infra-writer again): the three plan/build pins move, probe unchanged; the
// same mapping check still gives the 9.0.17 pins
// 9.0.20 (yaadgaar #252): the scope-and-plan schema gains the optional wraps_tools; the plan ref seals
// plan_facts.wraps_tools (null here: the commit-plan chunks and the plan-audit inputs carry it); gates_not_run gains
// tool_probe (the code judge's script_findings stay, the pr-opener and result lists grow); the plan-audit and
// scope-and-plan role shas and the scratch_copy program pin move (masked). No default scenario declares wraps_tools,
// so no probe agent runs: same call counts: the three plan/build pins move, probe unchanged
// 9.0.23 (security review of #265): plan_hash sections mode prints open_decisions_mention and open_decisions_headings;
// the plan_hash keys the stage-plan, verify-plan-commit and verify-plan prompts name and their schema grow by both.
// Same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with the two keys out of
// PROGRAM_KEYS "plan_hash:sections" and the plan_hash schema, every scenario gives the 9.0.22 pins. Third review:
// version_bump_only_eligible, version_bump_from and version_bump_to join both; the three plan/build pins move again
// (checked the same way: without the three keys, the pins of the second review come back)
// 9.0.26 (#260): suite_run prints deps; the suite relay's printed keys and its schema grow by it. Same call counts:
// the three plan/build pins move, probe unchanged (checked the same way: without deps in PROGRAM_KEYS "suite_run" and
// PROGRAM_OUT, every scenario gives the 9.0.24 pins). Security review of that commit: the dep dir baseline relay
// (infra:suite-base) runs once before the first test writer, and the suite relay gets its result as a 5th arg: one
// more call in each of the three plan/build scenarios (its schema requires file_sha256 at the base slot, PROGRAM_SLOTS),
// and the three pins move again; probe unchanged. The trusted install step (Max's approval): the relay moves to right
// after the build's policy step, its prompt says the program installs, and installs and removed join its keys: same
// call counts, the three pins move again; probe unchanged. Security review of 951abcd: the baseline's dirs entries
// gain manifests (its schema): the three pins move again, same call counts; probe unchanged
// 9.0.27 (yaadgaar #264 N6): tool_probe is n/a with no wraps_tools, so the PR opener's gates_not_run lost that entry.
// Same call counts: the three plan/build pins move, probe unchanged. Checked in a scratch copy: with probeNa false
// (every other 9.0.27 change kept, scratch_copy.py included), every scenario gives the 9.0.26 pins.
// 9.0.28 (yaadgaar #263): with no wraps_tools, the code round's surfaces step runs probe_scan.py as one more slot (its
// command, its printed keys and its schema slot); the probe role sha, the scratch_copy and new probe_scan program pins
// and the version move (masked). Same call counts: the three plan/build pins move, probe unchanged. Checked in place:
// with scanA null and the plain 9.0.27 n/a branch restored (every other 9.0.28 change kept), every scenario gives the
// 9.0.27 pins.
// 9.0.29 (yaadgaar #273): changed_defs prints src_new; its printed keys, its schema slot and INFRA_SCHEMA grow by it. Same call
// counts: the three plan/build pins move, probe unchanged.
const PINS = {
  "plan then build (confirm ask)": { calls: 95, sha256: "f159fb7657f5cd31970c29b7690c21a715af365fdf533251fd4386fcece7502d" },
  "confirm auto (gates, then build in one run)": { calls: 94, sha256: "6fef7564bfdbc11dce8f166d6987d294d95adb8861450a0fbfb1e364ed0bcc6f" },
  "short path (one test writer)": { calls: 94, sha256: "0e6a49ba63caf730092aa40cac6bd80ac0de344f616b6b3de362b581fbd72acb" },
  "probe": { calls: 3, sha256: "f83cb896b9e18f141129dca80c61a22bae6351910e410a9b1757227316868249" },
};

for (const [name, fn] of Object.entries(SCENARIOS)) {
  test("5.0.10 2031: the prompts of scenario '" + name + "' are unchanged", async () => {
    const out = await fn();
    const got = digest(out);
    if (process.env.FLEET_SNAPSHOT_PRINT) console.log("PIN " + JSON.stringify(name) + ": " + JSON.stringify(got) + ",");
    assert.ok(out.result && out.result.status === "ok", name + ": " + JSON.stringify(out.result && out.result.reason));
    assert.deepEqual(got, PINS[name], name + ": a prompt, schema or model the workflow sends changed");
  });
}
