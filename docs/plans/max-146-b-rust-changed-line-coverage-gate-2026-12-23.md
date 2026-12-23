# max #146-B: Rust changed-line coverage gate in cover_diff.py

Status: planned (scope-and-plan, 2026-12-23). Source: yaadgaar #249 (child B of #146), its Fleet brief
and Max's rulings of 2026-12-23. Base: master `c411295`.

## Outcome

When the plan's `test_cmd` is a `cargo test` command and the judged tree has `Cargo.toml` at its root,
`cover_diff.py` measures the added lines of changed production `.rs` files with `cargo llvm-cov` in the
bwrap sandbox and reports `{status, reason, findings: [{path, lines}]}` exactly like the pytest gate.
Dependencies come from a locked `cargo fetch` of the plan base, run once outside the sandbox into a
per-run cargo home. The Python and uv paths do not change.

## Re-mapped references (HEAD `c411295`)

- `plugins/max/scripts/cover_diff.py` is 584 lines (as the task says). The argv parse is at 282-306
  (task: 277-300; 277-281 validate the worktree, base, tree, env and exclude). The unsupported
  `not_run` is at 304 and the `.py` filter at 448 (both as the task says). The `UV_PREFILL` block is
  331-415; `mutants.py:148` pins its sha256 (`UV_PREFILL_SHA256`).
- `sandbox.py` `--unshare-all` is at 314 (as the task says); its header (37-72) says HOME, the worktree,
  the main checkout and `/tmp` are hidden or fresh, and `TOOLS` (79) brings back `~/.rustup` and
  `~/.cargo/registry` read-only.
- The Rust precedent is `clippy_check.py:236-285` (strip every `.cargo`, parse the toolchain file with
  `tomllib`, refuse a `path` toolchain, private HOME and CARGO_HOME, `CARGO_NET_OFFLINE`) and its
  sandbox spec at 303-304 (`rw: [cargo home]`).
- Engine: the cover_diff pin is `src/build-engine.js:1947` (as the task says). `runGate` is at
  5600-5619 (the ADR-1318 rule "a later not_run after a result stops" is 5616-5618); its gate call is
  11234 (as the task says). The task's "~11364" points into the mutation augment code, not runGate.
- `testRunnerPrefix` (`src/build-engine.js:1406-1426`) already returns `{kind: "cargo"}` for
  `cargo test` (1424), and the gate passes `tc0.command` unchanged for every runner (11230-11234). No
  coverage-path code reads `kind === "pytest"` (the only one, 1470, is the test_cmd validator).
  So **no engine logic changes**: only the generated tables (`PROGRAM_SHA256`, `FLEET_VERSION`,
  `RUN_SHA256`) and the two dists move. The dist size does not grow (a sha is the same length).
- The census already reports a rust coverage row from `cargo-llvm-cov` (`gate_tools.py:62`).
- `workflows/build-run.js` is 431,088 B of the 520,000 B cap (`build-workflow.mjs:7`), as the task says.

## Host facts measured in this run

- `cargo-llvm-cov 0.9.4`, `cargo`, `rustc`, `rustup 1.29.3` and `bwrap` are on PATH.
- Only the `stable` toolchain has `llvm-tools` (`llvm-cov`, `llvm-profdata` under
  `<sysroot>/lib/rustlib/x86_64-unknown-linux-gnu/bin`); `1.85` lists no such component;
  `RUSTUP_TOOLCHAIN=1.77 rustc --print sysroot` with `RUSTUP_AUTO_INSTALL=0` exits 1 ("not installed").
- A probe crate: `cargo llvm-cov --no-report test` then `cargo llvm-cov report --lcov --output-path F`
  works; the lcov has absolute `SF:` paths, `DA:<line>,<count>` for executable lines only (no DA for
  blank or `//` comment lines), and it leaves out `tests/` and `examples/` files by default.

## Design (recommended; one option per fork)

1. **Entry.** After `<paths>` is dropped, a `test_cmd` whose tokens start with `cargo test` takes the
   Rust branch when the judged tree has a `Cargo.toml` blob at its root. Every other case is unchanged:
   a pytest shape keeps today's path (also in a repo with `Cargo.toml`); `cargo test`, `make test`,
   `npm test` and the rest with no root `Cargo.toml` keep today's exact reason
   `unsupported: the coverage gate runs a pytest test_cmd only (got <cmd>)`. A repo with a root
   `Cargo.toml` and a non-pytest, non-cargo-test command gets
   `unsupported: the coverage gate runs only a cargo test test_cmd in a Rust repo (Cargo.toml at the root) (got <cmd>)`.
2. **Arguments.** The Rust branch passes only the allowlist forms (`--lib`, `--tests`,
   `--all-features`, `--workspace`, `-q`, `--test <name>`, `-p <name>`, `--package <name>`, then
   `--` and test names and `--exact`). Any other token: `not_run`
   `unsupported: cargo test argument <token> (...)`, before any tool runs.
3. **Checks before any tool runs, in this order:** base `Cargo.lock` (B3), then `cargo`,
   `cargo-llvm-cov` and `rustc` on the cleaned PATH. Then the changed-line list; no added production
   `.rs` line: `ran`, reason `no added line in a production .rs file` (plus any not-measured note).
4. **Toolchain (B4, installs nothing).** The judged tree's `rust-toolchain.toml` / `rust-toolchain` is
   read as `clippy_check.py` reads it (a symlink, a `path` key or no plain channel is refused). Then
   one host call `rustc --print sysroot`, cwd `/`, with `RUSTUP_AUTO_INSTALL=0`, `RUSTUP_HOME` (and
   `RUSTUP_TOOLCHAIN=<channel>` when the file names one). The program lists the dirs
   `<sysroot>/lib/rustlib/*/bin` in sorted order and takes the first that holds both `llvm-cov` and
   `llvm-profdata` as executable regular files. A non-zero exit, or no such dir, is `not_run` with the
   channel name ("default" when no file names one). No `rustup` call is ever made. Every later
   rustup-proxied call (`cargo`) also gets `RUSTUP_AUTO_INSTALL=0`, and the sandbox env sets `LLVM_COV`
   and `LLVM_PROFDATA` to those two binaries, so cargo-llvm-cov never looks for or adds a component.
5. **Prefill (B2), outside the sandbox, once per gate run.** The plan base tree is written with
   `git archive` to `<work>/base-src` (never the judged tree, never the worktree). Every `.cargo` entry
   at any depth and the root toolchain files are deleted there. Every host-side cargo and rustc call
   runs with cwd `/` and names the manifest with `--manifest-path <base-src>/Cargo.toml`: probe of
   this run, rustup reads a `rust-toolchain.toml` in an ancestor of the cwd (a planted
   `/tmp/rust-toolchain.toml` would pick the toolchain, or name a path one), and cargo reads every
   `.cargo/config.toml` above the cwd. `RUSTUP_HOME` follows the one rule of design step 8 (the
   program's own `RUSTUP_HOME`, else `<process HOME>/.rustup`; set only when that value is an absolute
   dir, left out otherwise): with the private HOME, a rustup proxy otherwise finds no default toolchain
   (probe of this run). With the prefill env (below):
   `cargo locate-project --workspace --message-format plain --manifest-path <base-src>/Cargo.toml` must
   print `<base-src>/Cargo.toml` (realpath compare; an ancestor `Cargo.toml` with `[workspace]` above
   the work dir would otherwise make cargo read that root's lock: the class of uv's `ws_refusal`), then
   `cargo fetch --locked --manifest-path <base-src>/Cargo.toml`, at most `min(300, time left - 60)` s.
   `--locked` makes cargo refuse to change `Cargo.lock`. Refused or failed: `not_run`. The CARGO_HOME
   it filled is the one the sandbox runs use.
6. **Sandboxed runs (offline).** In the copy (the judged tree read into a worktree at the base, as
   today), every `.cargo` entry and the root toolchain files are deleted first. Then, through
   `sandbox.py run` (pinned, unchanged): `cargo llvm-cov --version` (exit not 0: `not_run`); the test
   step `cargo llvm-cov --no-report test <args> [-- <names>]` with `rw` = the cargo home and the target
   dir; the report step `cargo llvm-cov report --lcov --output-path <rep dir>/cov.lcov` with `rw` = the
   target dir and the report dir only. This mirrors the pytest split: the report dir is writable only in
   the step that runs no test code. The instrumented test step is also the baseline: Rust runs no
   separate plain `cargo test` (it would compile the crate twice inside the 540 s deadline).
7. **Red tree.** Test step not 0: when the base and tree `Cargo.lock` blobs differ, or a changed path's
   basename is `Cargo.toml`, `not_run` with a reason that starts `tree red with ` (the #190 rule:
   it still stops at gates). Otherwise as pytest: `read-tree -u --reset <base>`, `clean -ffdxq`, the
   database reset, the copy stripped again (`.cargo`, toolchain files) and a fresh target dir, the same
   test step again; then the existing `tree red, base green: ...` or `baseline red ...` reasons. The
   report step not 0 after a green test step: a non-zero program exit (the workflow retries once, then
   stops at gates), as a red `coverage json` today.
8. **Env.** Sandbox env, built from nothing (not `os.environ`): `PATH` (guard + cleaned PATH, the env
   PATH rule unchanged), `HOME=<work>/home`, `CARGO_HOME=<work>/cargo-home`,
   `CARGO_TARGET_DIR=<work>/target` (emptied before each test step), `CARGO_NET_OFFLINE=true`,
   `CARGO_TERM_COLOR=never`, `RUSTUP_AUTO_INSTALL=0`, `RUSTUP_HOME` (see below),
   `RUSTUP_TOOLCHAIN` (when a file names one), `LLVM_COV`, `LLVM_PROFDATA`, `LANG=C.UTF-8`, plus from
   the plan env only the allowlisted names (`DJANGO_SETTINGS_MODULE`, `PYTHONUNBUFFERED`, `TZ`, `LANG`,
   `LC_ALL`, `NO_COLOR`, `FORCE_COLOR`, `CI`) and `*_TEST_DSN` names. Everything else (`RUSTFLAGS`,
   `RUSTC_WRAPPER`, `CARGO_*` such as a registry token or the engine's `CARGO_TARGET_DIR`,
   `LLVM_PROFILE_FILE`, `UV_*`, `COVERAGE_*`, `PYTEST_ADDOPTS`, ...) is dropped. Prefill env: the same
   `HOME`, `CARGO_HOME`, `RUSTUP_*` and `LANG`, `PATH` = the cleaned host PATH, no
   `CARGO_NET_OFFLINE`, nothing else. **The `RUSTUP_HOME` rule (one rule for every call, host and
   sandbox), as `clippy_check.py:281-283`:** the value is the program's own process env
   `RUSTUP_HOME` when it is non-empty, else `<process HOME>/.rustup`; the variable is set to that value
   only when it is an absolute path to a dir, and left out of the env otherwise (no `not_run`: a
   toolchain that is not a rustup proxy needs no `RUSTUP_HOME`, and a rustup proxy without it fails in
   the `rustc --print sysroot` check with the "not installed or not usable" reason). A relative value
   is left out and does not fall back to `~/.rustup`.
9. **Changed lines.** Added lines of changed (`AMT`) `.rs` files, minus `<exclude>`. A `.rs` path with a
   `tests`, `examples` or `benches` dir segment, or named `build.rs`, is not measured (cargo-llvm-cov
   leaves them out by default): listed in the reason, status unchanged. Changed `.py` and other `CODE`
   files are listed `not measured (not rust)` and make the status `partial`, as non-python files do on
   the pytest path. Reason: the parts below that apply, joined by `; `, in this order, each path
   list sorted and joined by `, `: `<n> uncovered added line(s) in <m> file(s)` (when n > 0), or
   `no added line in a production .rs file` (when no production `.rs` line was added);
   `not measured (tests, examples, benches or build.rs): <paths>`; `not measured (not rust): <paths>`
   (changed `.py` files and `CODE` files other than `.rs`). No part applies: reason `null`, as the
   pytest path.
10. **lcov mapping.** `SF:` paths are made relative to the copy; a path outside the copy is ignored.
    Records of one file are merged. A line is uncovered when it has DA entries and every count is 0. A
    line with no DA entry is not executable and never a finding. A changed file with no record:
    every added line that is not blank and does not start with `//` is a finding (fail closed; `#[...]`
    attribute lines count). The 400-line cap and the reason text are the pytest ones.
11. **Code layout.** The only change to existing module-level code is the `else:` branch at
    `cover_diff.py:303-304`: it calls one new top-level function (the Rust gate, defined above line
    282 with its helpers), which emits today's exact unsupported reason when the tree has no root
    `Cargo.toml`, and otherwise always ends in `emit()` or `sys.exit()` with its own `try`/`finally`
    cleanup (the copy worktree, the work dir, the guard dir, `worktree prune`). It reads git blobs with
    its own helper (`blob` is defined later, inside the `UV_PREFILL` block) and applies the same guards
    as lines 305-319 itself (no terraform-family basename in argv, the env `PATH` rule, the
    terraform-family resolution check, the guard dir first on PATH). The bytes between
    `# UV_PREFILL_BEGIN` and `# UV_PREFILL_END` do not change, no existing function body changes
    (`emit`, `git`, `run`, `helper`, `dbsnap`, `lock_moved`, ...), and `sandbox.py` does not change
    (three programs pin it). The header comment gains a 9.0.14 paragraph. So the pytest path (B6) is
    unchanged by construction.
12. **Exact calls** (argv[0] is the binary `shutil.which` finds on the cleaned PATH; the checks are
    `which('cargo')`, `which('cargo-llvm-cov')`, `which('rustc')`):
    host `rustc --print sysroot` (cwd `/`); host
    `cargo locate-project --workspace --message-format plain --manifest-path <base-src>/Cargo.toml`
    (cwd `/`); host `cargo fetch --locked --manifest-path <base-src>/Cargo.toml` (cwd `/`); sandbox
    `cargo llvm-cov --version`, `cargo llvm-cov --no-report test <args>` and
    `cargo llvm-cov report --lcov --output-path <work>/rep/cov.lcov` (cwd: the copy). The first failing
    check wins, in this order: arguments, base `Cargo.lock`, `cargo`, `cargo-llvm-cov`, `rustc` on
    PATH, changed lines, toolchain file, sysroot and llvm-tools, locate-project, fetch, `--version`,
    test step, report step.

## STRIDE at the trust boundaries

The judged tree (coder-written) and the plan base tree reach host commands.

- Tampering / elevation: a `.cargo/config(.toml)` (`rustc-wrapper`, `runner`, source replacement) or a
  `path` toolchain would run coder code on the host or swap the compiler: AC7 (strip in both copies,
  refuse a path toolchain). Build scripts and tests run only in the offline sandbox (existing).
- Information disclosure: HOME, registry tokens and host env: AC8 (scrubbed env, private HOME and
  CARGO_HOME, no token in the prefill env).
- Spoofing: an ancestor `Cargo.toml` workspace, `rust-toolchain.toml` or `.cargo/config.toml` above
  a host call's cwd hijacks the prefill or the sysroot probe: AC11 (cwd `/`, `--manifest-path`, the
  workspace-root check). Inside the sandbox the cwd is the copy; an ancestor file there can only
  steer the offline sandboxed run (accepted).
- Denial of service: the 540 s deadline and the 300 s prefill bound (existing pattern), the 400-line cap.
- Repudiation: not applicable; the result is digest-checked by the existing relay.
- Accepted residual (README threat model, ADR-1152): test code in the test step can write the shared
  target dir and so forge profile data; the gate stays advisory to the code judge.

## Acceptance criteria (summary; the full literal examples are in the workflow's criteria)

- AC1 [unit] B1: uncovered added `.rs` lines are findings; covered and non-executable lines are not.
- AC2 [unit] B2: one locked `cargo fetch` of the base before the sandboxed runs; the runs are offline.
- AC3 [unit] B3: no base `Cargo.lock`: `not_run` naming `Cargo.lock`, no tool call.
- AC4 [unit] B4: a toolchain without llvm-tools, or not installed: `not_run` naming it; nothing installed.
- AC5 [unit] B5: a non-cargo-test command, or a cargo test argument outside the allowlist, in a Rust repo.
- AC6 [unit] B6 (guards existing): Python results and the no-`Cargo.toml` reasons are unchanged.
- AC7 [unit] `.cargo` configs stripped in both copies; a path toolchain refused.
- AC8 [unit] the scrubbed env: private HOME and CARGO_HOME, a fresh target dir, dropped variables.
- AC9 [unit] a missing tool (`cargo`, `cargo-llvm-cov`, `rustc`, a failing `--version`): `not_run`.
- AC10 [unit] red tree: base re-run, `tree red, base green`, `baseline red`, `tree red with` a moved lock.
- AC11 [unit] host calls run from cwd `/` with `--manifest-path`; prefill workspace-root refusal; a
  failing locate-project.
- AC12 [unit] not-measured files and lcov edge cases.

The tests run `cover_diff.py` with stub `cargo`, `cargo-llvm-cov`, `rustc` and `rustup` scripts on a
stub-only PATH and the harness's pass-through bwrap (`passBwrap`, `bwrapOk`), as
`v800_coverage.test.mjs` and `v8107_cover_uv_prefill.test.mjs` do. A real-tool test may be added only
as an extra that skips without `cargo-llvm-cov`.

### The standard Rust stub fixture (every criterion's tests build their own copy)

- A git repo `<d>/wt`. Base commit: `Cargo.toml` = `[package]` / `name = "p"` / `version = "0.1.0"`
  (three lines), `Cargo.lock` = `# base lock` (one line), `src/lib.rs` = `pub fn a() -> i32 {` /
  `    1` / `}` (three lines). The judged tree is the worktree's files written with a throwaway index
  (`read-tree HEAD`, `add -A`, `write-tree`), as `v800_coverage.test.mjs` does.
- Run: `python3 -I cover_diff.py <d>/wt <base> <tree> <cmd> <env json> <exclude json>` with defaults
  cmd `cargo test`, env `{"TZ":"UTC"}`, exclude `[]`, and the process env `PATH=<d>/bin`,
  `HOME=<d>/home` (an existing dir with no `.rustup` in it), `RUSTUP_HOME=<d>/rustup` (an existing
  dir), plus the harness's `bwrapOk(<d>/bin)`. So every expected `RUSTUP_HOME` is the literal
  `<d>/rustup` and never depends on the host. A criterion that tests the left-out case sets its own
  process env (no `RUSTUP_HOME`, `HOME=<d>/home`) and expects no `RUSTUP_HOME` on any call.
- `<d>/bin` holds only: a link to git, the pass-through bwrap, and stub shell scripts `cargo`,
  `cargo-llvm-cov`, `rustc`, `rustup`. Each stub appends one line `<name> <argv joined by spaces>`
  to a calls log, and one line `<name> <argv> | pwd=<pwd>` followed by the output of the absolute-path
  `env` binary to an env log, so a test reads every variable of every call.
- `rustc --print sysroot` prints `<d>/sysroot`; `<d>/sysroot/lib/rustlib/x86_64-unknown-linux-gnu/bin`
  holds executable files `llvm-cov` and `llvm-profdata`.
- `cargo locate-project ...` prints the realpath of its `--manifest-path` value; `cargo fetch ...`
  exits 0; `cargo llvm-cov --version` exits 0; `cargo llvm-cov --no-report test ...` exits 0;
  `cargo llvm-cov report --lcov --output-path F` writes a canned lcov to F whose `SF:` lines are
  `<its pwd>/<relative path>`.
- **The main AC1 tree** (the judged tree of most criteria): `src/lib.rs` becomes twelve lines,
  `pub fn a() -> i32 {` / `    1` / `}` / (an empty line) / `// covered helper` /
  `pub fn covered() -> i32 {` / `    2` / `}` / (an empty line) / `pub fn uncovered() -> i32 {` /
  `    3` / `}` (lines 4-12 added). Its canned
  lcov is one record `SF:<pwd>/src/lib.rs` with `DA:1,1`, `DA:2,1`, `DA:3,1`, `DA:6,1`, `DA:7,1`,
  `DA:8,1`, `DA:10,0`, `DA:11,0`, `DA:12,0`, `end_of_record`. Expected: status `ran`, findings
  `[{"path": "src/lib.rs", "lines": [10, 11, 12]}]`, reason `3 uncovered added line(s) in 1 file(s)`.

## Repo obligations (coder steps)

- OB1 version bump 9.0.13 -> 9.0.14 (rule: `tests/v4_s2.test.mjs:423` requires FLEET_VERSION, the
  marketplace entry, the root README and the newest CHANGELOG entry to agree; CONTRIBUTING.md
  "Versioning Guidelines"). Sites, as in commit `37aa074` (every `9.0.13` and `9\.0\.13` hit of
  `git grep` except history text): `src/build-engine.js:171`, `.claude-plugin/marketplace.json:134`,
  `README.md:160`, `plugins/max/docs/stop-classes.md:1`, `plugins/max/README.md:2010` (the prose
  "on 9.0.13"), `:2015` and `:2016` (the two allow rules; rule source
  `tests/v8920_census_literal.test.mjs:86`, which reads the version from `FLEET_VERSION`), and the
  test pins `harness.mjs:1571`, `stop_classes_doc.mjs:321`,
  `build_task_run.test.mjs:215, 6393, 7106, 8820`, `v403_schema_types.test.mjs:1631`,
  `v4_s1.test.mjs:137, 379-396, 417, 426, 737, 751-753`, `v4_s3.test.mjs:591, 658, 708`,
  `v5_roles.test.mjs:25, 264`, `v600_s3.test.mjs:36, 78, 146`,
  `v800_rename.test.mjs:24, 33, 92, 98-100, 110`, `v8102_cross_version.test.mjs:11`. History text
  stays: `plugins/max/README.md:3629` ("capped_agents (9.0.13, ...)"), the `src/build-engine.js:5260`
  comment and `tests/v9013_budget_report.test.mjs`.
- OB2 changelog: a `## [9.0.14] - 2026-12-23` entry at the top of `plugins/max/CHANGELOG.md` (hook
  `check-changelog`; CI "Check CHANGELOG for modified plugins").
- OB3 generated: `node plugins/max/scripts/gen.mjs`, then `node plugins/max/scripts/build-workflow.mjs`;
  both `--check` must pass (tests `v4_s1` gen check, `v631_dist`). Files: `src/build-engine.js`,
  `workflows/build-engine.js`, `workflows/build-run.js`.
- OB4 docs: `plugins/max/README.md` coverage-gate paragraph (3178-3191) and the runner list in it
  ("another runner (npm, go, cargo, make, jest)") describe the Rust branch; the root `README.md`
  version heading (hook `update-plugin-versions`); and a short `### 9.0.14 (yaadgaar #249)` note at
  the end of `plugins/max/docs/build-engine-notes.md` that says the sentence at its line 4528 ("The
  program re-checks the pytest shape itself and runs nothing else") now holds only for a repo with
  no root `Cargo.toml`, and names the Rust branch. Line 4528 itself stays as history.
- OB5 formatting: every changed `.md` and `.json` passes prettier 3.1.0 (hook `prettier`, CI "Check
  formatting"), and the end-of-file and trailing-whitespace hooks.

test_cmd: `npm test -- <paths>` (root `package.json`: `"test": "node --test"`; CI runs
`node --test plugins/*/tests/*.test.mjs`). Probe: `npm test -- plugins/max/tests/v800_coverage.test.mjs`
in a scratch copy at HEAD: exit 0, 25 pass.

## Non-goals

- Rust mutation testing (#251) and the census Rust mutation row with its hook hash pin (#250); no edit
  to `gate_tools.py`, `mutants.py`, `sandbox.py` or any hook.
- Any change to the Python or uv coverage path, and coverage for other languages.
- Doc-test and bench coverage: only what `cargo llvm-cov test` runs by default is counted.
- Installing a toolchain or a rustup component from the gate.
- A private registry or a `.cargo` source replacement in the target repo: the stripped config means
  such a repo's prefill fails and the gate is `not_run` (with the reason).
- Engine logic changes: none are needed (see the re-mapped references).

## Risks and notes

- Compile time: an instrumented build of a large workspace can pass the 540 s deadline, which gives
  `partial`, as for a slow pytest suite.
- The per-run CARGO_HOME downloads every crate on every gate run (no host cache reuse); this keeps the
  host cache free of coder input, at the cost of time and network.
- **A dependency-adding Rust change stops at gates.** The prefill fetches the BASE lock only, as the
  uv prefill does (`cover_diff.py:520-523`, Max's prefill ruling). A Rust change that adds or moves a
  dependency changes `Cargo.lock` or a `Cargo.toml`, so the offline test step fails and the gate gives
  `not_run` `tree red with ...`; `runGate` halts the run on `/^tree red/`
  (`src/build-engine.js:5617`) with `needs_human`. Today such a change gets `not_run` `unsupported` and
  the build goes on. So after this change every Rust task that adds a crate stops at gates for Max.
  Accepted (the same cost as the uv path); a tree-lock prefill would fetch coder-chosen crates with
  network and is out of scope.
- `RUSTUP_HOME` outside `~/.rustup`: `sandbox.py` brings back only `~/.rustup` (`TOOLS`, line 79). A
  host whose `RUSTUP_HOME` is elsewhere passes the host checks, but the sandboxed cargo proxy cannot
  read it, so the test step fails at the tree and the base and gives `not_run` with the
  `baseline red ...` reason (never a pass). `sandbox.py` does not change in this plan.
- The sandbox hides the main checkout, so cargo inside cannot walk up to the target repo's own root
  `Cargo.toml`; the prefill runs outside the sandbox and so has its own root check (design step 5).

## Open decisions

- The version: this plan bumps to 9.0.14, as `37aa074` (a feature, 9.0.13) did. CONTRIBUTING.md asks
  for a MINOR bump (9.1.0) for a new feature. Recommended: 9.0.14, the repo's practice.
- `.rs` files under `tests/`, `examples/`, `benches/` and `build.rs` are listed as not measured and do
  not change the status (design step 9). The brief does not name them ("reports line coverage of
  changed .rs lines"); counting them as findings would flag test code that cargo-llvm-cov never
  reports. Recommended: as planned.
- The instrumented test step is the baseline (no separate plain `cargo test` run, design step 6). The
  brief asks for a gate "like the pytest gate", which runs a plain baseline first. Recommended: as
  planned, to stay inside the deadline.
