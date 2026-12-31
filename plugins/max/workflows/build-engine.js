export const meta = {
  name: "build-engine",
  description:
    "Internal engine of /max:build-task. Do not invoke directly.\nplan: /max:build-task runs it first, for a new task: intake, plan, audit, local plan commit, then it returns for confirmation (confirm \"auto\" or an eligible \"default\" plan: the intent, command and scope gates, then the build in the same run).\nbuild: /max:build-task runs it after the user confirms the plan: test writers, test judge, freeze, coder, code judge, gates, one commit, push, PR, independent review, write-back. Every gate runs in script code.\nprobe: /max:build-task probe runs it to check the install: scripts and role files hashed, PATH check, nothing written; a first probe pulls the gate image (about 10 GB) once.",
  whenToUse:
    "Run by the /build-task skill. args: {mode: \"plan\", input, repo, date, run_nonce, project?, confirm?} or {mode: \"build\", plan_ref, date, run_nonce, project?, confirm?} or {mode: \"probe\", repo, date, run_nonce} (preflight only: scripts and role files hashed, PATH check; returns the table); confirm is \"ask\" (when omitted), \"default\" (the auto gates for an eligible bug-fix plan, else ask) or \"auto\". If invoked with no args, do not call Workflow again: tell the user to run /max:build-task <task>.",
  phases: [
    { title: "Preflight", detail: "find the plugin scripts and roles, check every file's sha256, PATH check" },
    { title: "Intake", detail: "resolve the input into a brief (plan mode)" },
    { title: "Workspace", detail: "create or reuse the fleet branch and worktree" },
    { title: "Plan", detail: "scope-and-plan, risk tier, plan-audit, local plan commit (plan mode)" },
    { title: "Auto-confirm", detail: "confirm auto: intent judge, command and scope gates" },
    { title: "Build", detail: "the child workflow max:build-run: verify, tests, freeze, code, PR, review, write-back, CI (its agents show under it)" },
    { title: "Re-plan", detail: "on plan_wrong: re-plan, save the superseded head, return for confirmation" },
    { title: "Cleanup", detail: "release the run lock, remove the build dirs, drop the test database" },
  ],
};
const ROLES=[
"scope-and-plan",
"plan-audit",
"fleet-test-writer",
"fleet-test-judge",
"fleet-coder",
"fleet-code-judge",
"fleet-pr-opener",
"fleet-intent-judge",
"pr-review",
"gate-change-nonweakening-sweep",
"fleet-ci-classifier",
"fleet-held-out-runner",
"fleet-tool-probe",
];
const TIERS=["fable","opus","sonnet","haiku"];
// INFRA_TIER_BEGIN
const INFRA_TIER = [
["infra:role-read:", "haiku"],
["infra:path-check:", "sonnet"],
["infra:gate-tools:", "sonnet"],
["preflight:relay-retry", "opus"],
["preflight", "sonnet"],
["workspace", "sonnet"],
["infra:branch-scan", "sonnet"],
["infra:stage-plan", "sonnet"],
["infra:verify-plan", "sonnet"],
["infra:read-state", "sonnet"],
["infra:policy", "sonnet"],
["infra:pr-stats", "sonnet"],
["infra:pr-tests", "sonnet"],
["infra:pr-ready", "sonnet"],
["infra:pr-merge", "sonnet"],
["infra:pr-update", "sonnet"],
["infra:ci-rerun", "sonnet"],
["infra:ci-logs", "sonnet"],
["infra:pr-view", "sonnet"],
["infra:pr-body", "sonnet"],
["infra:pr-fetch", "sonnet"],
["infra:fleet-cleanup", "sonnet"],
["infra:orch-scan", "sonnet"],
["infra:ci-watch", "sonnet"],
["infra:callers", "sonnet"],
["infra:page:", "sonnet"],
["infra:check-scripts", "sonnet"],
["infra:precommit-ids", "sonnet"],
["infra:review-paths", "sonnet"],
["infra:remote-head", "sonnet"],
["infra:load-parked:p", "sonnet"],
["infra:load-parked", "sonnet"],
["infra:fleet-branch", "sonnet"],
["infra:run-lock", "sonnet"],
["infra:db-up", "sonnet"],
["infra:db-down", "sonnet"],
["infra:db-sweep", "haiku"],
["intake", "sonnet"],
["hasher:", "sonnet"],
["infra:load-ref", "sonnet"],
["infra:commit-plan", "sonnet"],
["infra:plan-chunks", "sonnet"],
["infra:held-out", "sonnet"],
["infra:state-chunks", "sonnet"],
["infra:park-chunks", "sonnet"],
["infra:park-plan", "sonnet"],
["infra:unpark-plan", "sonnet"],
["infra:format-", "sonnet"],
["infra:commit:", "sonnet"],
["infra:push", "sonnet"],
["infra:tf-gate", "sonnet"],
["infra:hook-surface", "sonnet"],
["infra:ruleset-surface", "sonnet"],
["infra:surfaces:", "sonnet"],
["infra:gates:", "sonnet"],
["infra:suite:", "sonnet"],
["infra:probe-compare:", "sonnet"],
["infra:suite-base", "sonnet"],
["infra:uv-warm", "sonnet"],
["infra:clippy-lines:", "sonnet"],
["infra:replan-", "sonnet"],
["infra:state:", "sonnet"],
["infra:fleet-scan", "sonnet"],
["infra:purge-bytecode", "sonnet"],
["infra:review-cleanup", "sonnet"],
["infra:ledger-", "sonnet"],
["infra:yaadgaar-", "sonnet"],
["infra:comments-", "sonnet"],
["infra:freeze-ref", "sonnet"],
["infra:stop-save", "sonnet"],
["infra:hash-diff:", "sonnet"],
["infra:build-", "sonnet"],
["infra:gh-identity:", "sonnet"],
];
// INFRA_TIER_END
const RELAY_RETRY_MODEL="sonnet";
const RETRY_UP={haiku:"sonnet",sonnet:"opus",opus:"opus",fable:"fable"};
const DISPATCH_RE=/DISPATCH:\s*model=([a-z]+)(?:\s*\(fallback=([a-z]+)\b[^)]*\))?/;
const HASH_MAPS=["files","sections","git","symlinks","ignored"];
const FLEET_VERSION="9.0.29";
const PLUGIN_NAME="max";
const SCRIPTS_DIR_RE=new RegExp("^/[A-Za-z0-9._/-]+/"+PLUGIN_NAME+"/"+FLEET_VERSION.replace(/\./g,"\\.")+"/scripts$");
const RELOAD_HINT=
" (this workflow is "+PLUGIN_NAME+" "+FLEET_VERSION+"; if the plugin was updated after this session started, run /reload-plugins or start a new session, then run /build-task again)";
const REQUIRED_ON_OK={
"scope-and-plan":["plan_path","criteria","est_diff_lines","new_behaviour","allowed_additions","held_out_examples","tldr","plan_diff","repo_obligations","test_cmd","changed_symbols","change_kind"],
"plan-audit":["verdict","routed_findings"],
"fleet-test-writer":["criterion_id","tests","files"],
"fleet-test-judge":["verdict","routed_findings","checked"],
"fleet-coder":["changed_paths","suite_result","added_symbols","frozen_tests_red_at_start","obligations_done"],
"fleet-code-judge":["verdict","routed_findings","suite_result","hash_check","gates_not_run","obligations_check","advisories"],
"fleet-pr-opener":["pr_url","pr_number","created","template_used","gates_not_run_stated","title"],
"fleet-intent-judge":["verdict","deviations","coverage","classification"],
"pr-review":["verdict","findings","touches_gate","checked"],
"gate-change-nonweakening-sweep":["verdict","units","findings"],
"fleet-ci-classifier":["checks"],
"fleet-held-out-runner":["store","store_digest","results"],
"fleet-tool-probe":["tool_check","fixtures"],
};
const CI_CAUSES="diff pre_existing flaky infra".split(" ");
const CHANGE_KINDS=["bug_fix","feature","refactor","chore"];
const CLASSIFICATION_VERDICTS=["approve","refuse"];
const VERDICTS={
"plan-audit":["approve","untestable_criteria","plan_defect"],
"fleet-test-judge":["approve","revise"],
"fleet-code-judge":["approve","fix_code","fix_tests","plan_wrong"],
"fleet-intent-judge":["approve","refuse"],
"pr-review":["approve","changes_requested"],
"gate-change-nonweakening-sweep":["non_weakening","weakening","not_applicable"],
};
const OBLIGATION_KINDS=["version_bump","changelog","docs","generated","other"];
const CMD_TOKEN_RE=/^[A-Za-z0-9_.\/:=@%+,-]+$/;
const PATHS_TOKEN="<paths>";
const FORBIDDEN_WORD_RE=/terraform|tofu|tfp|tflint|terragrunt|digger|atlantis/i;
const TEST_ENV_ALLOWED=["DJANGO_SETTINGS_MODULE","PYTHONUNBUFFERED","TZ","LANG","LC_ALL","NO_COLOR","FORCE_COLOR","CI"];
const ENV_VALUE_RE=/^[A-Za-z0-9_.\/:=@%+, -]*$/;
const MAKE_TARGET_RE=/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const SCRIPT_ROOTS=["scripts","bin","tools","hack","ci"];
const SCRIPT_BAD_SEGMENTS=[".venv","venv","node_modules",".git","__pycache__",".tox"];
const SCRIPT_BAD_BASENAME_RE=/^(python[0-9.]*|pip[0-9.]*|node|npm|npx|sh|bash|zsh|uv|make)$/;
const SCRIPT_EXTENSIONS=[".py",".sh",".bash"];
const WORD_RE=/^[A-Za-z0-9_]+$/;
const TEST_CMD_CHARS_RE=/^[A-Za-z0-9_./:=<>"() -]*$/;
const QUOTED_EXPR_RE=/^[A-Za-z0-9_()]+( [A-Za-z0-9_()]+)*$/;
const PATH_ARG_RE=/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const TEST_CMD_BAD_WORDS=["install","add","pip"];
const SYMBOL_RE=/^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const OCCURRENCE_RE=/^(.+):([1-9][0-9]*)$/;
const MAX_SYMBOL_HITS=100;
const CALLER_BATCH_SYMBOLS=30;
const CALLERS_CAP_MARK="FLEET_CALLERS_RELAY_CAP:";
const CALLERS_DISK_MARK="FLEET_CALLERS_ON_DISK:";
const CALLER_INLINE_CAP=8192;
const CALLER_SUMMARY_CAP_ONE=16384;
const CALLER_PAGE=50;
const CALLER_READ_BUDGET=4;
const CALLER_METHOD=
"git grep -n -I -w -F --full-name -e <symbol>: the working tree content of the tracked files in the fleet worktree, the run's own plan doc excluded; every hit must be mapped and every mapped line must be a hit (checked by the script)";
const CALLER_LIMITS=[
"name-based: a call through an alias (import x as y), a re-export under another name, a name built at runtime (string concatenation, formatted lookups) and callers in other repos are not found; a literal string that holds the name is a hit",
"submodules are not searched (no --recurse-submodules), and files git treats as binary (-I, including files .gitattributes marks binary) are skipped",
"over-matches: comments, docs, strings and another symbol with the same name are hits; the planner maps them as dont_care",
"word boundary is [A-Za-z0-9_]: a symbol inside a longer identifier is not a hit",
"a symbol is a bare identifier: a method is grepped by its last name only",
"the 100-hit cap counts call-shaped hits only (the name, optional spaces or tabs, then `(`); every hit is still listed and mapped",
];
const PLAN_PATH_CHARS_RE=/^[A-Za-z0-9._\/-]+$/;
const STOP_GATES=["hash","fingerprint","commands","contract","role","cap","ownership","commit","review","intent","scope","resume","iac","iac-push","callers","hooks","db","relaunch","policy","stats","ci","merge","gates","audit","rounds","relay-size","plan","push","refs","budget","integrity"];
const LEGACY_REF="plan_ref from an unsupported fleet version; re-run plan";
const CONFIRMS=["ask","auto","default"];
const BRIEF_MARKER="<!-- fleet-brief:v1 -->";
const BODY_TAG="[pr_body_claim]";
const FINDING_SEVERITIES=["blocking","nit"];
const FINDING_CATEGORIES=["correctness","security","fail_open","pr_body_claim","pr_body_format","pr_title","test_quality","obligation","other"];
const GATE_PATH_RE=/(^|\/)(hooks?|gates?|guards?|validat\w*|polic(y|ies)|auth\w*|checks?|ci)(\/|\.|_|$)|^\.github\/|\.pre-commit-config|(^|\/)Makefile$/i;
const PRECOMMIT_CMD_RE=/^pre-commit run ([A-Za-z0-9_.:-]+)( --all-files)?( --hook-stage ([A-Za-z0-9_-]+))?$/;
const FENCE_COMMAND_RE=/\b(kubectl|helm|terraform|tofu|tfp|tflint|terragrunt)\b/i;
const JUDGE_AGENT="max:judge";
const BUILDER_AGENT="max:builder";
const INFRA_AGENT="max:infra-writer";
const YAADGAAR_AGENT="max:yaadgaar-writer";
const RELAY_AGENT="max:relay";
const AGENT_TYPES=[JUDGE_AGENT,BUILDER_AGENT,INFRA_AGENT,YAADGAAR_AGENT,RELAY_AGENT];
const SLIM_RELAYS=true;
const SLIM_LABELS=["hasher:","infra:path-check:","infra:hash-diff:","infra:read-state:","infra:policy:","infra:gate-tools:"];
const ROLE_AGENT={
"scope-and-plan":BUILDER_AGENT,
"fleet-test-writer":BUILDER_AGENT,
"fleet-coder":BUILDER_AGENT,
"fleet-pr-opener":INFRA_AGENT,
"plan-audit":JUDGE_AGENT,
"fleet-test-judge":JUDGE_AGENT,
"fleet-code-judge":JUDGE_AGENT,
"fleet-intent-judge":JUDGE_AGENT,
"pr-review":JUDGE_AGENT,
"gate-change-nonweakening-sweep":JUDGE_AGENT,
"fleet-ci-classifier":JUDGE_AGENT,
"fleet-held-out-runner":JUDGE_AGENT,
"fleet-tool-probe":JUDGE_AGENT,
};
const LEDGER_PROJECT_RE=/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const MAX_AGENTS=100;
const SHORT_PATH_MAX_DIFF=20;
const MODES=["plan","build","probe"];
const PROBE_READ_ROLE="plan-audit";
const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
const NONCE_RE=/^[A-Za-z0-9_.:-]{6,64}$/;
const SHA_RE=/^[0-9a-f]{7,40}$/;
const COMPONENT_RE=/^[a-z][a-z0-9-]{0,19}$/;
const CC_TYPES=["feat","fix","perf","revert","chore","refactor","docs","style","test","build","ci"];
const SHA256_RE=/^[0-9a-f]{64}$/;
const BRANCH_RE=/^fleet\/[a-z0-9][a-z0-9-]*$/;
const PLAN_REF_NAME_RE=/^refs\/fleet\/([a-z0-9][a-z0-9-]*)\/plan$/;
const SOURCE_KINDS=["ledger","yaadgaar","jira","github","codeberg","plan","text"];
const EXTERNAL_KINDS=["jira","github","codeberg"];
const ID_KINDS=["ledger","yaadgaar","jira","github","codeberg"];
const LEDGER_KINDS=["ledger","yaadgaar"];
const PROPOSED_RE=/Proposed plan change:\s*(.+?)\s*$/m;
const MUTANT_TARGETS=["tests","code","equivalent"];
const PROBE_SHAPES=["empty","declaration_only","alt_config","large","other"];
const PROBE_RESULTS=["ok","wrong","not_run"];
const ADVISORY_IDS="os_exit coverage_api settrace setprofile monitoring self_hash atexit_status coverage_lock uv_sources uv_index coverage_entry_point coverage_path sitecustomize usercustomize pth venv pyvenv_cfg".split(" ");
const HUNK_RE=/^@@ -\d{1,9}(?:,\d{1,9})? \+\d{1,9}(?:,\d{1,9})? @@/;
const ADV_CHAR_RE=/(?! )[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Zs}\x60<>]/u;
const advText=(s,n)=>Array.from(String(s).replaceAll(new RegExp(ADV_CHAR_RE.source,"gu"),"?")).slice(0,n).join("");
const advHunk=(h)=>(h==="added path"?h:(HUNK_RE.exec(typeof h==="string"?h:"")||["?"])[0]);
function advRow(x){
const o=x&&typeof x==="object"&&!Array.isArray(x)?x:{};
return{path:advText(typeof o.path==="string"?o.path:"",255)||"?",hunk:advHunk(o.hunk),signature:ADVISORY_IDS.indexOf(o.signature)>=0?o.signature:"?"};
}
const NOTE_CHAR_RE=/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
function noteText(v){
if(typeof v==="string")return Array.from(v.replaceAll(new RegExp(NOTE_CHAR_RE.source,"gu"),"?")).slice(0,2000).join("");
if(Array.isArray(v))return v.map(noteText);
if(v&&typeof v==="object")return Object.fromEntries(Object.entries(v).map(([k,x])=>[noteText(k),noteText(x)]));
return v;
}
function advisoriesBad(a){
return Array.isArray(a)?null:"not an array";
}
const AUDIT_IMAGE="docker.io/openfantasy/audit-lab@sha256:cc0d88ecfa9c70ab81be01331f05ca822db0f197d212de63c571add7aaceb66b";
const HELD_OUT_KEY="held_out_examples";
const RUNNER_CONFIG_FILES=[
"conftest.py",
"pytest.ini",
".pytest.ini",
"pytest.toml",
"tox.ini",
"setup.cfg",
"noxfile.py",
"sitecustomize.py",
"usercustomize.py",
"jest.config.*",
"vitest.config.*",
"vitest.workspace*",
"karma.conf.*",
".mocharc*",
".babelrc*",
"babel.config.*",
"*.pth (repo root only)",
".pre-commit-config.yaml",
"every repo file named in the entry of a repo: local hook of the root .pre-commit-config.yaml",
];
const WALK_SKIP_DIRS=[".git","node_modules",".venv","venv",".tox",".nox"];
const CACHE_SKIP_DIRS=["__pycache__",".mypy_cache",".pytest_cache",".ruff_cache",".import_linter_cache",".hypothesis"];
const SYMLINK_RULE="every symlink outside the skipped dirs -> symlinks[<path>] = readlink target (never followed)";
const IGNORE_RULE_FILES=[
".gitignore listed by `git ls-files -z --cached --others --exclude-standard -- ':(glob)**/.gitignore' .gitignore`, plus any walked .gitignore whose directory is not ignored from outside",
"git:info/exclude",
"git:core.excludesFile",
"git:core.hooksPath (its config value, UNSET when not set)",
"git:hooks/<file> for every file under core.hooksPath, else under `git rev-parse --git-path hooks`",
];
const RUNNER_CONFIG_SECTIONS=[
{
file:"pyproject.toml",
section:"tool.pytest",
rule:"the whole [tool.pytest] table, including every [tool.pytest.*] subtable (ini_options: addopts, markers, deselect, ...)",
},
{file:"package.json",section:"jest",rule:'the top-level "jest" key'},
{file:"package.json",section:"vitest",rule:'the top-level "vitest" key'},
{file:"package.json",section:"mocha",rule:'the top-level "mocha" key'},
{
file:"package.json",
section:"scripts.test",
rule:'the "test" entry of the top-level "scripts" object',
},
];
const STR={type:"string"};
const STR_OR_NULL={type:["string","null"]};
const STRS={type:"array",items:STR};
const BOOL={type:"boolean"};
const INT={type:"integer"};
const INT_OR_NULL={type:["integer","null"]};
const BOOL_OR_NULL={type:["boolean","null"]};
const STRS_OR_NULL={type:["array","null"],items:STR};
const STATUS_PROP={type:"string",enum:["ok","needs_human","failed"]};
const ANY_ARRAY={type:"array"};
const ANY_ITEM={type:["string","object"]};
const FINDINGS={
type:"array",
items:{
type:"object",
properties:{target:STR,criterion:STR_OR_NULL,finding:STR},
required:["target","finding"],
},
};
const AUDIT_FINDINGS={
type:"array",
items:{
type:"object",
properties:{target:STR,criterion:STR_OR_NULL,symbol:STR,finding:STR},
required:["target","finding"],
},
};
const SUITE={type:"object"};
const JUDGE_SUITE={type:"object",properties:{exit_code:INT_OR_NULL,failed:INT_OR_NULL,errors:INT_OR_NULL,passed:INT_OR_NULL}};
const REVIEW_FINDINGS={
type:"array",
items:{
type:"object",
properties:{
id:STR,
severity:{type:"string",enum:FINDING_SEVERITIES},
category:{type:"string",enum:FINDING_CATEGORIES},
file:STR_OR_NULL,
line:INT_OR_NULL,
summary:STR,
evidence:STR,
target:{type:"string",enum:["code","plan"]},
},
required:["severity","summary"],
},
};
const PR_REVIEW_FINDINGS={type:"array",items:Object.assign({},REVIEW_FINDINGS.items,{properties:Object.assign({body_quote:STR_OR_NULL},REVIEW_FINDINGS.items.properties),required:["severity","summary","body_quote"]})};
const ROLE_FILE_PROP={type:["object","null"],properties:{name:STR,sha256:STR}};
function withShared(schema){
return Object.assign({},schema,{required:schema.required.concat(["shared_file"]),properties:Object.assign({},schema.properties,{shared_file:ROLE_FILE_PROP})});
}
const ROLE_READ_SCHEMA={
type:"object",
required:["status","reason","role_file"],
properties:{status:STATUS_PROP,reason:STR,role_file:ROLE_FILE_PROP},
};
function roleSchema(extra){
return{
type:"object",
additionalProperties:true,
required:["status","reason","role_file"],
properties:Object.assign(
{
status:STATUS_PROP,
reason:STR,
role_file:ROLE_FILE_PROP,
artefacts:ANY_ARRAY,
memory_notes:{type:["array","null"]},
},
extra,
),
};
}
const SCHEMAS={
"scope-and-plan":withShared(roleSchema({
plan_path:STR,
criteria:{
type:"array",
items:{
type:"object",
properties:{id:STR,text:STR,test_files:STRS,test_args:STR_OR_NULL},
required:["id","text","test_files"],
},
},
est_diff_lines:{type:"number"},
new_behaviour:BOOL,
change_kind:{type:"string",enum:CHANGE_KINDS},
component:STR_OR_NULL,
merge_after:STR_OR_NULL,
touches_gate:BOOL,
allowed_additions:{
type:["object","null"],
properties:{
files:STRS,
symbols:{type:"array",items:ANY_ITEM},
deps:{type:"array",items:ANY_ITEM},
settings:{type:"array",items:ANY_ITEM},
runner_config:{type:"object"},
},
},
repo_obligations:{
type:"array",
items:{
type:"object",
properties:{
id:STR,
kind:{type:"string",enum:OBLIGATION_KINDS},
rule_source:STR,
files:STRS,
instruction:STR,
check_cmd:STR_OR_NULL,
},
required:["id","kind","instruction"],
},
},
test_cmd:{
type:"object",
properties:{command:STR,paths_placeholder:STR,env:{type:"object",additionalProperties:STR},tools:STRS},
required:["command"],
},
wraps_tools:{type:["array","null"],items:{type:"object",properties:{tool:STR,program:STR},required:["tool","program"]}},
held_out_examples:ANY_ARRAY,
tldr:STR,
plan_diff:STRS,
changed_symbols:{
type:"array",
items:{
type:"object",
properties:{
symbol:STR,
occurrences:{
type:"array",
items:{
type:"object",
properties:{at:STR,criterion:STR_OR_NULL,dont_care:STR_OR_NULL},
required:["at"],
},
},
},
required:["symbol","occurrences"],
},
},
fleet_estimate:{
type:"object",
properties:{criteria:{type:"number"},agents:{type:"number"},rounds:{type:"number"}},
},
})),
"plan-audit":withShared(roleSchema({
verdict:{type:"string",enum:["approve","untestable_criteria","plan_defect"]},
routed_findings:AUDIT_FINDINGS,
})),
"fleet-test-writer":roleSchema({
criterion_id:STR,
tests:{type:"array",items:{type:["string","object"],properties:{file:STR,name:STR,covers:STR,red_kind:STR_OR_NULL,failure_excerpt:STR_OR_NULL,renamed_from:STR_OR_NULL}}},
files:STRS,
addressed_findings:{type:"array",items:ANY_ITEM},
}),
"fleet-test-judge":roleSchema({
verdict:{type:"string",enum:["approve","revise"]},
routed_findings:FINDINGS,
checked:{type:"array",items:ANY_ITEM},
}),
"fleet-coder":roleSchema({
changed_paths:STRS,
added_symbols:{type:"array",items:ANY_ITEM},
frozen_tests_red_at_start:BOOL,
suite_result:SUITE,
addressed_findings:{type:"array",items:ANY_ITEM},
obligations_done:{type:"array",items:ANY_ITEM},
follow_ups:{type:["array","null"],items:{type:"object",properties:{summary:STR,path:STR_OR_NULL},required:["summary"]}},
test_conflict:{type:["object","null"],properties:{test:STR,findings:STRS,why:STR}},
}),
"fleet-code-judge":roleSchema({
verdict:{type:"string",enum:["approve","fix_code","fix_tests","plan_wrong"]},
routed_findings:FINDINGS,
hash_check:{type:"object"},
suite_result:JUDGE_SUITE,
gates_not_run:{
type:"array",
items:{type:"object",properties:{gate:STR,reason:STR},required:["gate"]},
},
obligations_check:{
type:"array",
items:{type:"object",properties:{id:STR,met:BOOL,evidence:STR,check_exit:INT_OR_NULL},required:["id","met"]},
},
advisories:{
type:"array",
maxItems:20,
items:{type:"object",properties:{path:STR,hunk:STR,signature:{type:"string",enum:ADVISORY_IDS}},required:["path","hunk","signature"]},
},
exemptions:{
type:["array","null"],
items:{type:"object",properties:{gate:STR,path:STR,lines:{type:"array",items:INT},reason:STR},required:["gate","path","lines","reason"]},
},
mutant_rulings:{
type:["array","null"],
items:{type:"object",properties:{id:STR,target:{type:"string",enum:MUTANT_TARGETS},reason:STR,criterion:STR_OR_NULL},required:["id","target","reason"]},
},
}),
"fleet-pr-opener":roleSchema({
pr_url:STR_OR_NULL,
pr_number:INT_OR_NULL,
created:BOOL,
template_used:STR_OR_NULL,
gates_not_run_stated:BOOL,
title:STR_OR_NULL,
}),
"fleet-intent-judge":roleSchema({
verdict:{type:"string",enum:VERDICTS["fleet-intent-judge"]},
deviations:{
type:"array",
items:{
type:"object",
properties:{
item:STR,
allowed_by:STR_OR_NULL,
source_ref:STR_OR_NULL,
fails_closed:BOOL,
verdict:{type:"string",enum:["approve","refuse"]},
reason:STR,
},
required:["item","verdict"],
},
},
coverage:{
type:"object",
properties:{covered:BOOL,missing:STRS},
required:["covered"],
},
classification:{
type:"object",
properties:{
change_kind:{type:"string",enum:CLASSIFICATION_VERDICTS},
new_behaviour:{type:"string",enum:CLASSIFICATION_VERDICTS},
quote:STR,
},
required:["change_kind","new_behaviour","quote"],
},
bookkept:STRS,
}),
"pr-review":roleSchema({
verdict:{type:"string",enum:VERDICTS["pr-review"]},
findings:PR_REVIEW_FINDINGS,
touches_gate:BOOL,
checked:{type:"array",items:ANY_ITEM},
}),
"gate-change-nonweakening-sweep":roleSchema({
verdict:{type:"string",enum:VERDICTS["gate-change-nonweakening-sweep"]},
units:{type:"array",items:{type:"object",properties:{unit:STR,mutation:STR,shipped_refuses:BOOL_OR_NULL,new_refuses:BOOL_OR_NULL}}},
findings:REVIEW_FINDINGS,
}),
"fleet-ci-classifier":roleSchema({checks:{type:"array",items:{type:"object",properties:{name:STR,cause:{type:"string",enum:CI_CAUSES}},required:["name","cause"]}}}),
"fleet-held-out-runner":roleSchema({
store:{type:"string",enum:["ok","missing","mismatch","error","timeout","sandbox"]},
store_digest:STR_OR_NULL,
results:{type:["array","null"],items:{type:"object",properties:{criterion:STR,index:INT,pass:BOOL}}},
}),
"fleet-tool-probe":roleSchema({
tool_check:{type:["object","null"]},
seal:{type:["object","null"]},
fixtures:{
type:"array",
items:{
type:"object",
properties:{id:STR,shape:{type:"string",enum:PROBE_SHAPES},result:{type:"string",enum:PROBE_RESULTS},target:{type:["string","null"],enum:["code","plan",null]},finding:STR_OR_NULL},
required:["id","shape","result","target","finding"],
},
},
}),
};
const STRICT={};
for(const role of Object.keys(SCHEMAS)){
const sch=SCHEMAS[role];
const props=Object.assign({},sch.properties);
STRICT[role]={};
for(const k of REQUIRED_ON_OK[role]||[]){
const p=props[k];
if(!p||p.type===undefined)throw new Error("schema "+role+" has no typed property for required key "+k);
STRICT[role][k]=p;
const types=[].concat(p.type);
const w=Object.assign({},p,{type:types.indexOf("null")>=0?types:types.concat("null")});
if(Array.isArray(p.enum)&&p.enum.indexOf(null)<0)w.enum=p.enum.concat(null);
props[k]=w;
if(sch.required.indexOf(k)<0)sch.required=sch.required.concat(k);
}
sch.properties=props;
}
const PROGRAM_PROP={type:["object","null"],properties:{name:STR_OR_NULL,sha256:STR_OR_NULL}};
const PROGRAM_OUTPUT={type:["object","null"],properties:{program:PROGRAM_PROP,file_sha256:STR}};
const PREFLIGHT_SCHEMA={
type:"object",
required:[],
properties:{
ledger_tools:STRS_OR_NULL,
scripts_probe:STRS,
scripts_dir:STR_OR_NULL,
path_check:PROGRAM_OUTPUT,
session_project:PROGRAM_OUTPUT,
workflow_shadow:PROGRAM_OUTPUT,
reason:STR,
},
};
const PUSH_PROBE_SCHEMA={
type:"object",
additionalProperties:true,
required:["status","reason"],
properties:{
status:STATUS_PROP,
reason:STR,
access:STR_OR_NULL,
result:STR_OR_NULL,
exit_code:INT_OR_NULL,
auth_line:STR_OR_NULL,
args:STRS_OR_NULL,
program:PROGRAM_PROP,
file_sha256:STR,
digest:STR,
},
};
const INFRA_SCHEMA={
type:"object",
additionalProperties:true,
required:["status","reason"],
properties:{
status:STATUS_PROP,
reason:STR,
head:STR,
default_branch:STR,
base_ref:STR,
remote_slug:STR,
remote_host:STR,
remote_url:STR,
remote_url_check:PROGRAM_OUTPUT,
ref_target:STR,
test_db:PROGRAM_OUTPUT,
runtime_docs:PROGRAM_OUTPUT,
sweep:PROGRAM_OUTPUT,
up:PROGRAM_OUTPUT,
down:PROGRAM_OUTPUT,
park:PROGRAM_OUTPUT,
project:STR,
created:BOOL,
fast_forwarded:BOOL,
reused:BOOL,
merged:ANY_ARRAY,
files:STRS,
frozen_changed:STRS,
unknown_hooks:STRS,
hook_failures:{type:"array",items:STRS},
hook_timeout:STRS,
diff:STRS,
chunks:STRS,
bad_chunks:{type:"array",items:INT},
written:{type:"array",items:INT},
part:{type:["object","null"],properties:{index:INT,count:INT,sha256:STR}},
refs:{
type:"array",
items:{
type:"object",
properties:{
name:STR,
tag_sha:STR,
type:STR,
target:STR,
target_type:STR,
sha256:STR_OR_NULL,
content:STR_OR_NULL,
task_id:STR_OR_NULL,
plan_path:STR_OR_NULL,
ref_ok:BOOL,
},
required:["name"],
},
},
plan_sha256:STR,
is_ancestor:BOOL,
commits_since:{
type:"array",
items:{type:"object",properties:{sha:STR,subject:STR,parents:STRS},required:["sha","subject"]},
},
plan_touched:STRS,
changed_since:STRS,
remote_head:STR,
push_result:{type:"string",enum:["ok","hook_rejected","network","non_ff","remote_rejected","ambiguous"]},
exit_code:INT,
args:STRS,
surface:STRS,
touched:BOOL,
iac_files:STRS,
hints:STRS,
problems:STRS,
make_paths:{type:"object"},
hook_tail:STR,
checks:{type:"object"},
purged:{type:"number"},
superseded_head:STR,
ref_sha256:STR,
ref_content:STR,
sha256:STR,
content:STR,
commits:{
type:"array",
items:{
type:"object",
properties:{sha:STR,subject:STR,files:STRS,ref_content:STR_OR_NULL},
required:["sha","subject"],
},
},
commit_result:{type:"string",enum:["committed","hook_rejected","tree_mismatch"]},
staged_tree:STR,
worktree_tree:STR,
head_tree:STR,
changed_paths:STRS,
present:BOOL,
ids:STRS,
parser:STR_OR_NULL,
error:STR_OR_NULL,
removed:STRS,
ran:BOOL,
changed:STRS,
refused:STRS,
purged_paths:STRS,
runs:{type:"number"},
stable:BOOL,
state_sha:STR,
exists:BOOL,
occurrences:{type:"object",additionalProperties:STRS},
capped:STRS,
auto_dont_care:{type:"object",additionalProperties:STRS},
doctest_md:STRS,
plan_tip_time:INT_OR_NULL,
parked:{type:["object","null"]},
defs:{
type:"array",
items:{type:"object",properties:{name:STR,at:STR,end:INT},required:["name","at","end"]},
},
excluded:STRS,
unclassified:STRS,
unattributed:STRS,
unproven:STRS,
src_new:{type:"array",items:{type:"object",properties:{name:STR,at:STR},required:["name","at"]}},
digest:STR,
program:PROGRAM_PROP,
file_sha256:STR,
tag_sha:STR,
plan_hash:PROGRAM_OUTPUT,
plan_files:{type:["object","null"],properties:{head:STR,commit:STR,parent:STR,files:STRS,args:STRS,dsn_paths:STRS,program:PROGRAM_PROP,file_sha256:STR,digest:STR}},
plan_ref:{type:["object","null"],properties:{refs:{type:"array",items:{type:"object"}},program:PROGRAM_PROP,file_sha256:STR}},
dsn_check:{type:["object","null"],properties:{holds:BOOL,lines:{type:"array",items:INT},args:STRS,program:PROGRAM_PROP,file_sha256:STR,digest:STR}},
target:STR,
message:STR,
clean:BOOL,
results:{
type:"array",
items:{
type:"object",
properties:{key:STR,status:STR,has_marker:BOOL,reason:STR,url:STR_OR_NULL,id:STR,version:INT,number:INT,project:STR},
required:["key"],
},
},
},
};
const SOURCE_SCHEMA={
type:"object",
required:["kind","ref","body"],
properties:{kind:{type:"string",enum:SOURCE_KINDS},ref:STR,url:STR_OR_NULL,body:STR,id:STR_OR_NULL,project:STR_OR_NULL},
};
const INTAKE_SCHEMA={
type:"object",
required:["status","reason","relay"],
properties:{
status:STATUS_PROP,
reason:STR,
relay:{type:"object",required:["kind","text"],properties:{kind:{type:"string",enum:["none","names_input","delegation","request"]},text:STR}},
tried:{
type:"array",
items:{type:"object",properties:{ledger:STR,project:STR_OR_NULL,call:STR,error:STR_OR_NULL}},
},
brief:{
type:"object",
required:["title","description","sources","repo"],
properties:{
title:STR,
description:STR,
sources:{type:"array",items:SOURCE_SCHEMA},
repo:STR,
plan_path:STR_OR_NULL,
},
},
},
};
const FINGERPRINT={
type:"object",
required:["head","tree"],
properties:{head:STR,tree:STR},
};
const MAP_SUMMARY={type:"object",required:["count","sha256","file"],properties:{count:INT,sha256:STR,file:STR}};
const PATHS={type:["array","object"],items:STR,properties:{count:INT,sha256:STR,pages:INT,file:STR}};
const HASHER_SCHEMA={
type:"object",
required:["status","fingerprint"],
properties:{
status:{type:"string",enum:["ok","failed"]},
reason:STR,
fingerprint:FINGERPRINT,
changed:PATHS,
added:PATHS,
rc_none:BOOL,
program:PROGRAM_PROP,
file_sha256:STR,
scripts:{type:["object","null"],required:["count","sha256"],properties:{count:INT,sha256:STR}},
own_refs:{type:["array","null"],items:STR},
foreign_refs:{type:"object",required:["count","sha256","file","sample"],properties:{count:INT,sha256:STR,file:STR,sample:STRS}},
digest:STR,
hashes:{
type:"object",
required:["files","sections","git","symlinks","ignored","suspicious"],
properties:{
files:MAP_SUMMARY,
sections:MAP_SUMMARY,
git:{
type:"object",
required:["count","sha256","file","inline"],
properties:{count:INT,sha256:STR,file:STR,inline:{type:"object",additionalProperties:STR}},
},
symlinks:MAP_SUMMARY,
ignored:{
type:"object",
required:["count","sha256","settings","file"],
properties:{count:INT,sha256:STR,settings:STR_OR_NULL,file:STR},
},
suspicious:PATHS,
},
},
},
};
function slugify(s,max){
return String(s==null?"":s)
.toLowerCase()
.replace(/[^a-z0-9]+/g,"-")
.replace(/^-+|-+$/g,"")
.slice(0,max||40)
.replace(/-+$/g,"");
}
function stripHeldOut(v){
if(Array.isArray(v))return v.map(stripHeldOut);
if(v&&typeof v==="object"){
const o={};
for(const k of Object.keys(v))if(k!==HELD_OUT_KEY)o[k]=stripHeldOut(v[k]);
return o;
}
return v;
}
function parseDispatch(line){
if(typeof line!=="string")return null;
const m=DISPATCH_RE.exec(line);
if(!m||TIERS.indexOf(m[1])<0)return null;
return{model:m[1],fallback:m[2]&&TIERS.indexOf(m[2])>=0?m[2]:null};
}
function keyName(map,k){
if(map==="git")return"git:"+k;
if(map==="symlinks")return"symlink:"+k;
if(map==="ignored")return"ignored:"+k;
return k;
}
function normPath(p){
let s=String(p).trim();
while(s.indexOf("./")===0)s=s.slice(2);
return s.replace(/\/+$/,"");
}
function findOverlaps(criteria){
const owner={};
const overlaps=[];
for(const c of criteria){
for(const f of c.test_files){
if(owner[f]&&owner[f]!==c.id)overlaps.push(f+" ("+owner[f]+", "+c.id+")");
else owner[f]=c.id;
}
}
return overlaps;
}
function changedKeys(a0,b0,wt){
const out=[];
for(const m of HASH_MAPS){
const a=(a0&&a0[m])||{};
const b=(b0&&b0[m])||{};
const keys={};
for(const k of Object.keys(a))keys[k]=true;
for(const k of Object.keys(b))keys[k]=true;
for(const k of Object.keys(keys).sort()){
const va=k in a?a[k]:"<new>";
const vb=k in b?b[k]:"<removed>";
if(va===vb)continue;
const x={map:m,key:k,name:keyName(m,k)};
if(wt&&fleetOwnFile(x,b0,wt))continue;
if(wt&&m==="ignored"&&k===SETTINGS_LOCAL)x.settings={before:k in a?a[k]:null,after:k in b?b[k]:null,own:sha256Hex(settingsFor(wt))};
out.push(x);
}
}
return out;
}
const SETTINGS_LOCAL=".claude/settings.local.json";
function fleetOwnFile(k,after,wt){
return(
k.map==="ignored"&&
k.key===SETTINGS_LOCAL&&
!!after&&
!!after.ignored&&
Object.prototype.hasOwnProperty.call(after.ignored,k.key)&&
after.ignored[k.key]===sha256Hex(settingsFor(wt))
);
}
const FLEETREF="fleetref:";
const MAP_ALL="*";
const IGNORED_CHANGED="ignored files changed";
const HASH_FILES={};
const KEY_KINDS=["added","removed","changed"];
const RELAY_CAP_MARK="FLEET_HASHER_RELAY_CAP:";
function violationName(x){
if(x.map==="ignored"&&x.settings)
return(
"ignored path written: "+x.key+" (not the fleet's own settings: before "+(x.settings.before===null?"absent":x.settings.before)+
", after "+(x.settings.after===null?"absent":x.settings.after)+", the fleet's own "+x.settings.own+"; the harness or a role rewrote it)"
);
if(x.key===MAP_ALL){
const what=x.map==="ignored"?IGNORED_CHANGED:"frozen "+x.map+" map changed";
if(x.more)return(x.map==="ignored"?"ignored path written: ":x.map+": ")+"("+x.more+" more)";
if(!x.unavailable)return what;
const n=countOf(x.before)+" -> "+countOf(x.after);
return x.map==="ignored"?"ignored path written: (the ignored files changed: "+n+" files; the path list is unavailable: "+x.unavailable+")":what+" ("+n+" entries; the key list is unavailable: "+x.unavailable+")";
}
if(x.map==="ignored")return"ignored path written: "+x.key;
if(x.map==="git"&&x.key.indexOf(FLEETREF)===0)return"run-state ref touched by role: "+x.key.slice(FLEETREF.length);
return x.name;
}
function fileHex(f){
return String(f).slice(-69,-5);
}
function countOf(pm){
return Number(String((pm&&pm[MAP_ALL])||"").split("/")[1]);
}
function sameState(a,b,wt){
return(
!!a&&
!!b&&
!!a.fingerprint&&
!!b.fingerprint&&
a.fingerprint.head===b.fingerprint.head&&
a.fingerprint.tree===b.fingerprint.tree&&
changedKeys(a.hashes,b.hashes,wt).length===0
);
}
function planFactsProblem(testCmd,obligations){
const drift=(m)=>({msg:"role scope-and-plan contract drift: scope-and-plan "+m,gate:"contract"});
if(!testCmd||typeof testCmd!=="object"||Array.isArray(testCmd))return drift("test_cmd type: got "+jsType(testCmd));
if(typeof testCmd.command!=="string"||!testCmd.command.trim())
return drift("test_cmd.command must be a non-empty string");
if(!Array.isArray(obligations))return drift("repo_obligations type: got "+jsType(obligations));
const seen={};
for(const o of obligations){
if(!o||typeof o!=="object"||Array.isArray(o))return drift("repo_obligations: an entry is not an object");
if(typeof o.id!=="string"||!o.id.trim())return drift("repo_obligations: an entry has no id");
if(seen[o.id])return drift("repo_obligations: duplicate id "+o.id);
seen[o.id]=true;
if(OBLIGATION_KINDS.indexOf(o.kind)<0)return drift("repo_obligations: "+o.id+" kind "+JSON.stringify(o.kind));
if(typeof o.instruction!=="string")return drift("repo_obligations: "+o.id+" has no instruction");
if(o.files!==undefined&&(!Array.isArray(o.files)||!o.files.every((f)=>typeof f==="string")))
return drift("repo_obligations: "+o.id+" files must be an array of strings");
if(o.check_cmd!==undefined&&o.check_cmd!==null&&typeof o.check_cmd!=="string")
return drift("repo_obligations: "+o.id+" check_cmd must be a string");
}
return null;
}
function scriptPathProblem(path){
const segs=path.split("/");
if(segs.length<2||SCRIPT_ROOTS.indexOf(segs[0])<0)return"script path must be under "+SCRIPT_ROOTS.join("/, ")+"/";
const bad=segs.find((x)=>SCRIPT_BAD_SEGMENTS.indexOf(x.toLowerCase())>=0);
if(bad)return"script path has a "+bad+" segment";
const base=segs[segs.length-1];
if(SCRIPT_BAD_BASENAME_RE.test(base.toLowerCase()))return"script path names an interpreter or package manager";
const dot=base.lastIndexOf(".");
if(dot>0&&SCRIPT_EXTENSIONS.indexOf(base.slice(dot))<0)return"script extension must be "+SCRIPT_EXTENSIONS.join(", ")+" or none";
return null;
}
function relPath(p){
if(typeof p!=="string"||!p||p.charAt(0)==="/"||p.charAt(0)==="-")return null;
const q=p.indexOf("./")===0?p.slice(2):p;
if(!q||q.split("/").some((seg)=>seg===""||seg==="."||seg===".."))return null;
return q;
}
function parseCheckCmd(cmd){
const bad=(reason)=>({ok:false,reason});
if(typeof cmd!=="string"||!cmd.trim())return bad("empty command");
if(FORBIDDEN_WORD_RE.test(cmd))return bad("names a forbidden tool");
const t=cmd.trim().split(/[ \t]+/);
for(const x of t)
if(!CMD_TOKEN_RE.test(x))return bad("token "+JSON.stringify(x)+" is not plain (shell metacharacter, quote or glob)");
const opt=(x)=>x===undefined||x.charAt(0)==="-";
if(t[0]==="pre-commit"){
if(t[1]!=="run"||opt(t[2]))return bad("pre-commit: only `pre-commit run <hook-id> ...`");
let i=3;
const seen={};
while(i<t.length){
const f=t[i];
if(seen[f])return bad("pre-commit: repeated "+f);
seen[f]=true;
if(f==="--all-files")i+=1;
else if(f==="--hook-stage"&&!opt(t[i+1]))i+=2;
else if(f==="--from-ref"&&!opt(t[i+1])&&t[i+2]==="--to-ref"&&!opt(t[i+3]))i+=4;
else return bad("pre-commit: option "+JSON.stringify(f)+" not allowed here");
}
return{ok:true};
}
if(t[0]==="make"){
if(t.length!==2||!MAKE_TARGET_RE.test(t[1]))return bad("make: only `make <target>`");
return{ok:true};
}
let i=0;
if(t[0]==="uv"){
if(t[1]!=="run")return bad("uv: only `uv run [--extra <x>] python <file.py>`");
i=2;
if(t[i]==="--extra"){
if(opt(t[i+1]))return bad("uv run --extra needs a name");
i+=2;
}
if(t[i]!=="python"&&t[i]!=="python3")return bad("uv run: only a python script");
}
if(t[i]==="python"||t[i]==="python3"){
const path=relPath(t[i+1]);
if(!path||!/\.py$/.test(path))return bad("python: only `python[3] <relative/path.py> [args]`");
const why=scriptPathProblem(path);
return why?bad(why):{ok:true,script:path};
}
if(i===0&&t[0].indexOf("/")>=0&&relPath(t[0])){
const why=scriptPathProblem(relPath(t[0]));
return why?bad(why):{ok:true,script:relPath(t[0])};
}
return bad("not an allowed command shape");
}
function testRunnerPrefix(t){
const is=(i,...w)=>w.indexOf(t[i])>=0;
if(is(0,"pytest"))return{n:1,kind:"pytest"};
if(is(0,"python","python3")&&t[1]==="-m"&&t[2]==="pytest")return{n:3,kind:"pytest"};
if(t[0]==="uv"&&t[1]==="run"){
let i=2;
for(;;){
if(is(i,"--frozen","--no-sync"))i+=1;
else if(t[i]==="--extra"&&t[i+1]&&t[i+1].charAt(0)!=="-"&&t[i+1]!==PATHS_TOKEN)i+=2;
else break;
}
return t[i]==="pytest"?{n:i+1,kind:"pytest"}:null;
}
if(t[0]==="npm"&&t[1]==="test")return{n:2,kind:"npm"};
if(t[0]==="npm"&&t[1]==="run"&&/^test(:[A-Za-z0-9_.-]+)?$/.test(t[2]||""))return{n:3,kind:"npm"};
if(t[0]==="npx"&&is(1,"jest","vitest"))return{n:2,kind:"jest"};
if(is(0,"pnpm","yarn")&&t[1]==="test")return{n:2,kind:"npm"};
if(is(0,"cargo","go","make")&&t[1]==="test")return{n:2,kind:t[0]};
return null;
}
function testPathArg(x){
if(x===PATHS_TOKEN)return true;
return PATH_ARG_RE.test(x)&&x.split("/").every((seg)=>seg!=="..");
}
function goPackageArg(x){
if(x==="./...")return true;
const m=/^\.\/(.+)\/\.\.\.$/.exec(x);
return!!m&&testPathArg(m[1]);
}
const CARGO_NAME_RE=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const PYTEST_FLAGS=["-q","-v","-vv","-x","-s","-n0","-ra","-rA","--no-header"];
const PYTEST_FLAG_RE=/^(-n[0-9]+|--maxfail=[0-9]+|--tb=(short|line|no|long)|--durations=[0-9]+|--timeout=[0-9]+)$/;
function testArgsProblem(kind,a){
if(kind==="make")return a.length?a[0]:null;
if(kind==="npm"){
if(!a.length)return null;
if(a[0]!=="--")return a[0];
return a.slice(1).find((x)=>!testPathArg(x))||null;
}
if(kind==="cargo"){
let i=0;
for(;i<a.length&&a[i]!=="--";i++){
if(["--lib","--tests","--all-features","--workspace","-q"].indexOf(a[i])>=0)continue;
if(["--test","-p","--package"].indexOf(a[i])>=0){
if(!CARGO_NAME_RE.test(a[i+1]||""))return a[i]+" "+(a[i+1]||"");
i++;
continue;
}
return a[i];
}
for(i+=1;i<a.length;i++)if(a[i]!=="--exact"&&!/^[A-Za-z0-9_]+(::[A-Za-z0-9_]+)*$/.test(a[i]))return a[i];
return null;
}
for(let i=0;i<a.length;i++){
const x=a[i];
if(kind==="go"&&x===PATHS_TOKEN)return x;
if(kind==="pytest"){
if(PYTEST_FLAGS.indexOf(x)>=0||PYTEST_FLAG_RE.test(x))continue;
if(x==="-k"||x==="-m"){
if(!WORD_RE.test(a[i+1]||""))return x+" "+(a[i+1]||"");
i++;
continue;
}
if(x==="-p"){
if(!/^no:[A-Za-z0-9_.-]+$/.test(a[i+1]||""))return x+" "+(a[i+1]||"");
i++;
continue;
}
}else if(kind==="go"){
if(["-v","-race","-short"].indexOf(x)>=0||/^-count=[0-9]+$/.test(x)||goPackageArg(x))continue;
if(x==="-run"){
if(!WORD_RE.test(a[i+1]||""))return x+" "+(a[i+1]||"");
i++;
continue;
}
}else if(kind==="jest"){
if(["--run","--silent","--passWithNoTests","run"].indexOf(x)>=0)continue;
}
if(testPathArg(x))continue;
return x;
}
return null;
}
function splitTestCmd(cmd){
if(!TEST_CMD_CHARS_RE.test(cmd))return{problem:"a character outside [A-Za-z0-9_./:=<>\"() -]"};
const tokens=[];
let i=0;
while(i<cmd.length){
if(cmd.charAt(i)===" "){
i++;
continue;
}
if(cmd.charAt(i)!=='"'){
const j=cmd.indexOf(" ",i);
const end=j<0?cmd.length:j;
tokens.push(cmd.slice(i,end));
i=end;
continue;
}
const close=cmd.indexOf('"',i+1);
const prev=tokens[tokens.length-1];
if(close<0||(close+1<cmd.length&&cmd.charAt(close+1)!==" ")||(prev!=="-k"&&prev!=="-m"))
return{problem:"a quoted argument is allowed only as the expression after -k or -m"};
const expr=cmd.slice(i+1,close);
if(!QUOTED_EXPR_RE.test(expr))
return{problem:"test_cmd arg "+JSON.stringify(cmd.slice(i,close+1))+" not allowed: a -k/-m expression is plain words"};
tokens.push("expr");
i=close+1;
}
return{tokens};
}
const WRAPS_TOOL_RE=/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/;
function wrapsToolsProblem(w){
if(w===undefined||w===null)return null;
if(!Array.isArray(w)||w.length>4)return"at most 4 entries in a list";
const seen=[];
for(let i=0;i<w.length;i++){
const e=w[i];
if(!e||typeof e!=="object"||Array.isArray(e))return"entry "+i+" is not an object";
if(typeof e.tool!=="string"||!WRAPS_TOOL_RE.test(e.tool))return"entry "+i+": tool must be a plain name ([A-Za-z0-9_.+-], at most 64)";
if(typeof e.program!=="string"||!e.program||e.program.length>200||e.program.startsWith("/")||e.program.split("/").some((x)=>x===""||x==="."||x==="..")||fencePathProblem(e.program))
return"entry "+i+": program must be a relative repo path with no empty or dot segment";
if(seen.indexOf(e.tool)>=0)return"tool "+e.tool+" is listed twice";
seen.push(e.tool);
}
return null;
}
function wrapsToolsOf(w){
return Array.isArray(w)&&w.length&&!wrapsToolsProblem(w)?w.map((e)=>({tool:e.tool,program:e.program})):null;
}
function wrapsDropped(before,after){
const now=(Array.isArray(after)?after:[]).filter((e)=>e&&typeof e==="object");
const out=[];
for(const e of Array.isArray(before)?before:[]){
if(!e||typeof e.tool!=="string")continue;
const k=now.find((x)=>x.tool===e.tool);
if(!k)out.push("wraps_tools dropped "+e.tool);
else if(k.program!==e.program)out.push("wraps_tools moved "+e.tool);
}
return out;
}
function testCmdProblem(tc){
const cmd=tc&&tc.command;
if(typeof cmd!=="string"||!cmd.trim())return"no command";
if(FORBIDDEN_WORD_RE.test(cmd))return"names a forbidden tool";
const split=splitTestCmd(cmd);
if(split.problem)return"test_cmd shape not allowed: "+split.problem;
const t=split.tokens;
for(const x of t)
if(x!==PATHS_TOKEN&&!CMD_TOKEN_RE.test(x))return"token "+JSON.stringify(x)+" is not plain (shell metacharacter, quote or glob)";
const pre=testRunnerPrefix(t);
if(!pre)return"test_cmd shape not allowed: it must start with an allowed test runner";
const n=pre.n;
for(let i=n;i<t.length;i++){
const x=t[i];
if(x.indexOf("://")>=0)return"test_cmd shape not allowed: "+JSON.stringify(x)+" is a URL";
if(TEST_CMD_BAD_WORDS.indexOf(x)>=0)return"test_cmd shape not allowed: "+JSON.stringify(x)+" subcommand";
}
const badArg=testArgsProblem(pre.kind,t.slice(n));
if(badArg!==null)return"test_cmd shape not allowed: test_cmd arg "+JSON.stringify(badArg)+" not allowed";
const env=tc.env===undefined||tc.env===null?{}:tc.env;
if(typeof env!=="object"||Array.isArray(env))return"env must be an object";
for(const k of Object.keys(env)){
if(TEST_ENV_ALLOWED.indexOf(k)<0)return"test_cmd env "+k+" not allowed";
if(typeof env[k]!=="string"||!ENV_VALUE_RE.test(env[k])||FORBIDDEN_WORD_RE.test(env[k]))
return"env "+k+" value is not plain";
}
if(tc.tools!==undefined&&(!Array.isArray(tc.tools)||!tc.tools.every((x)=>typeof x==="string"&&CMD_TOKEN_RE.test(x))))
return"tools must be plain names";
return null;
}
function criterionTestArgsProblem(testCmd,c){
if(!c||c.test_args===undefined||c.test_args===null)return null;
const ta=c.test_args;
if(typeof ta!=="string"||!ta.trim())return"test_args must be a non-empty string, got "+JSON.stringify(ta);
const cmd=testCmd&&typeof testCmd.command==="string"?testCmd.command:"";
const split=splitTestCmd(cmd);
const t=split.tokens||[];
if(t.indexOf(PATHS_TOKEN)>=0)return"test_args is not allowed when test_cmd holds "+PATHS_TOKEN+" (the paths target the run)";
const pre=testRunnerPrefix(t);
if(!pre||(pre.kind!=="cargo"&&pre.kind!=="go"))
return"test_args is allowed only for cargo test and go test"+(pre&&pre.kind==="make"?" (make test is full-suite only)":"");
const why=testCmdProblem(Object.assign({},testCmd,{command:cmd+" "+ta}));
return why?"test_args "+JSON.stringify(ta)+" refused: "+why:null;
}
function criterionCommand(testCmd,c){
return c&&typeof c.test_args==="string"?testCmd.command+" "+c.test_args:null;
}
function commandsOf(testCmd,obligations,criteria){
const out=[
{
kind:"test_cmd",
id:null,
command:testCmd.command,
env:testCmd.env||{},
tools:testCmd.tools||[],
rule_source:"test_cmd",
run_by:"roles",
},
];
for(const c of criteria||[]){
const cmd=criterionCommand(testCmd,c);
if(cmd!==null)
out.push({kind:"test_cmd",id:c.id,command:cmd,env:testCmd.env||{},tools:testCmd.tools||[],rule_source:"test_cmd + criteria "+c.id+" test_args",run_by:"roles"});
}
for(const o of obligations){
if(typeof o.check_cmd==="string")
out.push({kind:"check_cmd",id:o.id,command:o.check_cmd,rule_source:o.rule_source||null,run_by:"code-judge (required)"});
else if(typeof o.check_cmd_rejected==="string")
out.push({
kind:"check_cmd",
id:o.id,
command:o.check_cmd_rejected,
rule_source:o.rule_source||null,
run_by:"nobody",
note:"refused: "+(o.check_rejected_reason||""),
});
}
return out;
}
function demote(o,reason){
const d=Object.assign({},o);
delete d.check_cmd;
d.check_cmd_rejected=o.check_cmd;
d.check_rejected_reason=reason;
return d;
}
function npmTargetOf(cmd){
const t=String(cmd||"").trim().split(/[ \t]+/);
if((t[0]==="npm"||t[0]==="pnpm"||t[0]==="yarn")&&t[1]==="test")return"npm:test";
if(t[0]==="npm"&&t[1]==="run"&&t[2])return"npm:"+t[2];
return null;
}
function shQuote(s){
return"'"+String(s).replace(/'/g,"'\\''")+"'";
}
function settingsFor(worktree){
return JSON.stringify({
permissions:{allow:["Edit(/"+worktree+"/**)","Write(/"+worktree+"/**)","Write(/"+scratchOf(worktree)+"/chunks/*/*.b64)"]},
});
}
function codePointCompare(a,b){
const x=Array.from(a);
const y=Array.from(b);
for(let i=0;i<x.length&&i<y.length;i++){
const d=x[i].codePointAt(0)-y[i].codePointAt(0);
if(d)return d;
}
return x.length-y.length;
}
function canonical(v){
if(Array.isArray(v))return"["+v.map(canonical).join(",")+"]";
if(v&&typeof v==="object")
return(
"{"+
Object.keys(v)
.sort(codePointCompare)
.filter((k)=>v[k]!==undefined)
.map((k)=>JSON.stringify(k)+":"+canonical(v[k]))
.join(",")+
"}"
);
return JSON.stringify(v===undefined?null:v);
}
const K256=[
0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];
function utf8Bytes(str){
const out=[];
for(const ch of String(str)){
const c=ch.codePointAt(0);
if(c<0x80)out.push(c);
else if(c<0x800)out.push(0xc0|(c>>6),0x80|(c&63));
else if(c<0x10000)out.push(0xe0|(c>>12),0x80|((c>>6)&63),0x80|(c&63));
else out.push(0xf0|(c>>18),0x80|((c>>12)&63),0x80|((c>>6)&63),0x80|(c&63));
}
return out;
}
function rotr(x,n){
return(x>>>n)|(x<<(32-n));
}
function sha256Hex(str){
const bytes=utf8Bytes(str);
const bitLen=bytes.length*8;
bytes.push(0x80);
while(bytes.length%64!==56)bytes.push(0);
const hi=Math.floor(bitLen/0x100000000);
const lo=bitLen>>>0;
for(const x of[hi,lo])bytes.push((x>>>24)&255,(x>>>16)&255,(x>>>8)&255,x&255);
const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const w=new Array(64);
for(let i=0;i<bytes.length;i+=64){
for(let t=0;t<16;t++)
w[t]=(bytes[i+4*t]<<24)|(bytes[i+4*t+1]<<16)|(bytes[i+4*t+2]<<8)|bytes[i+4*t+3];
for(let t=16;t<64;t++){
const s0=rotr(w[t-15],7)^rotr(w[t-15],18)^(w[t-15]>>>3);
const s1=rotr(w[t-2],17)^rotr(w[t-2],19)^(w[t-2]>>>10);
w[t]=(w[t-16]+s0+w[t-7]+s1)|0;
}
let a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],k=h[7];
for(let t=0;t<64;t++){
const t1=(k+(rotr(e,6)^rotr(e,11)^rotr(e,25))+((e&f)^(~e&g))+K256[t]+w[t])|0;
const t2=((rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&b)^(a&c)^(b&c)))|0;
k=g;
g=f;
f=e;
e=(d+t1)|0;
d=c;
c=b;
b=a;
a=(t1+t2)|0;
}
h[0]=(h[0]+a)|0;
h[1]=(h[1]+b)|0;
h[2]=(h[2]+c)|0;
h[3]=(h[3]+d)|0;
h[4]=(h[4]+e)|0;
h[5]=(h[5]+f)|0;
h[6]=(h[6]+g)|0;
h[7]=(h[7]+k)|0;
}
return h.map((x)=>(x>>>0).toString(16).padStart(8,"0")).join("");
}
function sealOf(ref){
const o=Object.assign({},ref);
delete o.seal;
return sha256Hex(canonical(o));
}
function escapeRe(s){
return String(s).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
}
function idSlug(s,ref){
const full=slugify(s,1e4);
return full.length<=24?full:slugify(s,15)+"-"+sha256Hex(String(ref)).slice(0,8);
}
function namesFor(brief,raw){
let taskId=null;
let source=null;
for(const kind of ID_KINDS){
const src=brief.sources.find((x)=>x.kind===kind);
if(!src)continue;
taskId=
kind==="ledger"
?"l"+idSlug(String(src.ref).replace(/^l/i,""),src.ref)
:kind==="yaadgaar"
?"y"+idSlug(String(src.ref).replace(/^#/,""),src.ref)
:idSlug(src.ref,src.ref);
source=kind+":"+src.ref;
break;
}
const planSrc=brief.sources.find((x)=>x.kind==="plan");
if(taskId===null&&planSrc){
taskId="p"+sha256Hex(normPath(brief.plan_path||planSrc.ref)).slice(0,8);
source="plan:"+planSrc.ref;
}
const text=taskId===null?brief.sources.find((x)=>x.kind==="text"):null;
if(text){
const src=typeof raw==="string"&&raw.trim()?raw.trim():text.body.trim();
return{taskId:"t"+sha256Hex(src).slice(0,8),slug:slugify(src)||"task",text:true,source:null};
}
if(taskId===null)taskId="task";
return{taskId,slug:slugify(brief.title)||"task",text:false,source};
}
function proposedChanges(findings,note){
return findings.map((f)=>{
const text=String(f.finding||"");
const m=PROPOSED_RE.exec(text);
if(m&&m[1])return m[1];
note("code-judge plan finding has no 'Proposed plan change:' line; using the full finding: "+text);
return text;
});
}
function planRefName(taskId){
return"refs/fleet/"+taskId+"/plan";
}
function planRefsCmd(worktree,taskId,mode){
return progCmd("plan_ref",[worktree,taskId])+(mode?" "+shQuote(mode):"");
}
function planRefMetaProblem(e,target,sha){
if(!e||typeof e!=="object")return"is missing";
if(e.type!=="tag"||e.target_type!=="commit")return"is not an annotated tag of a commit";
if(e.target!==target)return"targets "+e.target+", not "+target;
if(e.sha256!==sha)return"message sha256 "+e.sha256+" is not "+sha;
return null;
}
function refMessage(full){
return JSON.stringify(full)+"\n";
}
function relayDigestOk(r,keys,name){
if(!r||typeof r!=="object"||programProblem(r,name))return false;
const o={program:printedProgram(r)};
for(const k of keys)o[k]=r[k]===undefined?null:r[k];
return typeof r.digest==="string"&&SHA256_RE.test(r.digest)&&sha256Hex(canonical(o))===r.digest;
}
// PROGRAM_SHA256_BEGIN
const PROGRAM_SHA256 = {
"branch_scan": "29d00c3e5e9b932a7f4e576dd1684d35b5dc86cc406fea30ed30e76c3a6a4697",
"build_dir": "ed37b63a41c2cebb3821cabf723330464da4ccf6711bbc83e833c509309a4f6a",
"callers": "efd6cff376b81dcb30e31ca827d9b5972d244d5bada72fc73ab5a58d1ddaf83b",
"changed_defs": "37c1d9c9c05659ad43c4b8d06a671fa532167420e36c473516030c1266e9a557",
"ci_watch": "23838fa468ec93a14c1ef094f9ab82388780ca903cab26c826faf4cd5663ac1b",
"clippy_check": "c97b84796656b69c930474539297fc5320a3163ee77f9910ed4f4a93506ebb91",
"cover_diff": "39c4786c462b4ecefcb6beb8e4a5a9a5a21dc2a0529024caa91b41f3511a11b5",
"db_down": "ededfa1ee5ca70cdf5e12dae831fb46a4f0b27ee246ff19cb81924f5480d092b",
"db_sweep": "f557b6d5d55d0139b0340a5d6653847566e6d105ab476e017c7f1bc2213a3f80",
"db_up": "02675bec7b81431aebca49fb129baed379ff3b1f53f2bb6ba5fba26678e17c3c",
"exclude_add": "77f29df10785700e08ce5e9e43559692d5ad78dd8da3122e65fc00e5312f1964",
"fleet_branch": "a9392280579db55c5cdb771344493c29b2d99901bb520c638bee72f078dd495c",
"fleet_scan": "a84a14d9d79f82c5b58abd22be1d99f38d9a25a0304bfec6f3bf0c752a0de8ec",
"format_files": "12bed5e5951c4cc949df5e8b7fa9e9ead71886ddbb86d2e65602708e15d327ea",
"gate_tools": "3f492577b49ecbebe80130029573b66faa9f137f717a0e933f0f26a71ee4cee6",
"gh_identity": "76bd8c02e9d514abfa605585923e7b294405e71f9062cfe4d841b9c4562ffd7a",
"hash_diff": "c2316c9d945dfdde8f085458f814fc3c7731f39db7e9df9d5b88d84b71702859",
"hasher": "805ef44944b8550eb344132856812e0efc367841fcd2b20381578fe0d40675a4",
"held_out": "bf0a828f8463a1029b29430e2e27c1d55b1df0cdb06bf193051a7d018103c8f0",
"hook_surface": "d8a28270a5602a764355064efd169de1a5c7770ad3c335eb515b45073c139698",
"mutants": "af3727818f66758e3996b527c5af76746149f99b701da8b53bdd3dadd5ee51c0",
"orch_scan": "09da0a5988627c196df125a8e4f8a3c2b573158ca3d12a85165f564d129b87b8",
"parked": "329345958e649d589ae16416be2c0ad0efaaca5ce61151749e2592fabf526af6",
"path_check": "6a4b0802e16d87850763935068826f1c9c4671ca458a93165c997721921658d7",
"plan_dsn": "33394c10417545129c5c056cd2a4dd075198f3c786b123c8b3ad8226cf37d11b",
"plan_files": "0a2a09d284dbecea8b92b08c6118eb332008b234cc6299dd1740fba063659d58",
"plan_hash": "971f56763ae46ea413fd7311e2f8222f42349fecf10d521d927df0bc14f90d3f",
"plan_ref": "b6ad6a9261ec5aab23ec8ca6f9a1d5a512c0754139a1ad9bc8b2d98b58d4ff7f",
"plan_ref_write": "60d8101f7a0d2da42822c2a18a6735f70343c0bd030e6a5f8cbc98a2fa4bda1d",
"policy": "cc6e2915dfb969338e46d0dc114c870739727db275e513d63b2c0e71c49dae43",
"pr_body_block": "f1825b370fb62f6c630a505f22c7b4f799e8b5fb697fd57326eb4f9069cbdd93",
"pr_convention": "45e8df7b25854f6f0dc92edad9128572d6c056fb4a2761a91478109b6824d600",
"pr_state": "5d25129e1129ac33a5e1e211af5b2a75e71037e7af2e7f5de4035907733e8ed2",
"pr_test_block": "f730c6c6eb3daaafcae5e245d2d11d244b17ce743a2d31698a6965503c94ba81",
"precommit_ids": "2246975462db6e010d2d137249c7123223b233dd4d4cb4ae28a6a250adbaef4e",
"probe_scan": "75f8ef6c64f5501bf54dd96c93f7c5379fe24f3e2d32d8ad5675898d5d17d9b6",
"purge": "6b5c7741f6dcb5732e337ab18cb3a8d7028de06802a878418ba4a2166e248dc9",
"push": "685c69df4d734dc32594b19b8457a7bcb9623ea9a93c2a42ce9d0bceeb77b07a",
"read_state": "ef0535331dcd9061429a10559dc8d38ba06be5a92d851b9814b09075154d5f35",
"remote_head": "b5ad5f009c9ca166fefd68fb54a33211465827fe7a78d7fc2e5e6c8afa612f58",
"remote_url": "d517d6bd1a652378825e115db0ecd01bfe562ca5355a460285327fd7d3b47dfb",
"review_paths": "35b481072cb9f2725fe374c776c9008c26cf857bb76ff548e4c20b9835a6a781",
"ruleset_surface": "5a0070dcc9558453d7d0350fb5609a60dadac116e693b55ec0b2143cd70c4e8f",
"runner_cfg": "b93b83358a0b701eb365a3123f1538477eed10e55187cf9f770da12b0a7d5657",
"runtime_docs": "b92a6e5a65ecfce2bb791ac7c72123fc1fab30241e2e2b3808ffb96c0b052708",
"sandbox": "4482a811650c97dd3f20f486329e2397893054324110fcdf75ac4a4c064d223b",
"scratch_copy": "cecd26ade564b3c2acfe44f6488f26ed7bccec6b535b6973c6e9246eff1e09f7",
"script_check": "fcb8a72d52a3c68084052b33ebd39f05843ab71d3490568e471b112eb09c6227",
"sec_scan": "6efd651a683650357c51ba32be76fbfa44069e77d97a8e960754fad40d363808",
"session_project": "e7717c909c388674396ac6e81692866ce78b031fc9c403b2f71a5dc092d67534",
"state_write": "16a7acb9755f646396e0d4d3646a3bb82e65a2d3d6b82da67d540f3298aad637",
"suite_run": "ca2ae29d6268e51a0ac02e363c9bcc06907c7ed6059fcb7fd2262a0571f48abd",
"test_db_decl": "ef9f162cdef75a138e7e7b38d72162cac7eaae245d3e1a4c296c6fc9a96696d9",
"tf_gate": "247b64e4a6232cad1547e5a3e59d3c93239ad95f639d53926ef66191c779c431",
"uv_lock_check": "755194affa110386e872b14e3e0d4793b50c5f9fd0839d50b5bb9a0973f7de38",
"verify_since": "41857bebc2787bfff6778a3249efc98427946a91497b23ec4d314f5d34a6ba77",
"workflow_shadow": "c6aa3aeba765a012511b4308cc6d580d93c5cffd7d5340bf99d0e96ae68af1e8"
};
// PROGRAM_SHA256_END
function programTable(){
return PROGRAM_SHA256;
}
// ROLE_SHA256_BEGIN
const ROLE_SHA256 = {
"fleet-ci-classifier": "362eec412ce0ee49a76a24c39053a5114f66ab94853cfa37d54a5510fbd24a1a",
"fleet-code-judge": "8e43c9f20d465f2307f8da2701588cb3fe77dce7c744ebc732e58841da65b24b",
"fleet-coder": "002a1629afbf42304d377cc8262d18d5b2f9742a0125c7d25a6d823e1e621fd5",
"fleet-held-out-runner": "ad20c17b87e8fc9842c4f4e0ae355c1e84cd4c475409288a18000a1317f0da69",
"fleet-intent-judge": "8359606da781c47ef9e21866c4a5cc7e833857ea68d6f15d71220638dcea65ca",
"fleet-pr-opener": "3d091d4e2093f5b58c511bd4ebcb3806e24a00569e53967a30806d811dcbe054",
"fleet-test-judge": "98db5cc93ce660810f9a4d59fb54c7abeab8e35cc1b66e82a9a1b6fb624d49a2",
"fleet-test-writer": "0b5c7b55d736e5886467726c38114e12b1162770575cad9152e29b99eebbb32f",
"fleet-tool-probe": "096e8e34b23c347025cfa91019b856a7ceb1e266e5575a0eae4655be08f80c4a",
"gate-change-nonweakening-sweep": "76ecc2b3ac29d56fd5da6806b8cdbeb4c87622c8c1094eb5b137a0a52d20cc3c",
"plan-audit": "c6a8eb0d332ee24ac6c72d0f6d2e20eceac7ace36bdf79f4e23ba1edab6e104b",
"pr-review": "36e4bc242c94800771cbfbd5f7fac5daf92bf8ce662cb7c6b2c624d68d2702ca",
"scope-and-plan": "bc5476227389c0a8f1ec187ba97267f952529559f949cc5f195e67ad7dc61b2c"
};
// ROLE_SHA256_END
// ROLE_DISPATCH_BEGIN
const ROLE_DISPATCH = {
"fleet-ci-classifier": "DISPATCH: model=sonnet (fallback=opus)",
"fleet-code-judge": "DISPATCH: model=opus (fallback=sonnet)",
"fleet-coder": "DISPATCH: model=sonnet (fallback=opus)",
"fleet-held-out-runner": "DISPATCH: model=sonnet (fallback=opus)",
"fleet-intent-judge": "DISPATCH: model=opus (fallback=sonnet)",
"fleet-pr-opener": "DISPATCH: model=sonnet (fallback=opus)",
"fleet-test-judge": "DISPATCH: model=opus (fallback=sonnet)",
"fleet-test-writer": "DISPATCH: model=sonnet (fallback=opus)",
"fleet-tool-probe": "DISPATCH: model=opus (fallback=sonnet)",
"gate-change-nonweakening-sweep": "DISPATCH: model=opus (fallback=sonnet)",
"plan-audit": "DISPATCH: model=fable (fallback=opus)",
"pr-review": "DISPATCH: model=opus (fallback=sonnet)",
"scope-and-plan": "DISPATCH: model=opus (fallback=sonnet)"
};
// ROLE_DISPATCH_END
// SHARED_SHA256_BEGIN
const SHARED_SHA256 = {
"test-cmd-allowlist": "95e52c973c5a86a1e484bbad657951643dca17b10841b4d6df5055efab4333ae"
};
// SHARED_SHA256_END
const SHARED_FOR={"scope-and-plan":"test-cmd-allowlist","plan-audit":"test-cmd-allowlist"};
function programSha(name){
if(!Object.prototype.hasOwnProperty.call(programTable(),name))throw new Error("unknown program "+name);
return programTable()[name];
}
function programProblem(r,name){
const p=r&&typeof r==="object"&&r.program&&typeof r.program==="object"&&!Array.isArray(r.program)?r.program:null;
const got=p&&typeof p.sha256==="string"?p.sha256:null;
const want=programSha(name);
if(!p||p.name!==name||got!==want)
return"did not run the shipped program "+name+" (got "+(p?JSON.stringify(p.name===undefined?null:p.name)+" "+(got||"no sha256"):"no program key")+")";
const fs=typeof r.file_sha256==="string"?r.file_sha256.replace(/^[\s"'\\]+|[\s"'\\]+$/g,""):r.file_sha256;
if(fs!==want)return"did not run the shipped program "+name+" (its file's sha256sum line reads "+JSON.stringify(fs===undefined?null:fs)+", not "+want+")";
return null;
}
function printedProgram(r){
const p=r.program;
if(!p||typeof p!=="object"||Array.isArray(p))return p;
const extra=Object.keys(p).filter((k)=>k!=="name"&&k!=="sha256");
if(extra.length===1&&extra[0]==="file_sha256"&&typeof r.file_sha256==="string"&&p.file_sha256===r.file_sha256)return{name:p.name,sha256:p.sha256};
return p;
}
function requireProgram(r,name,label,status,stopGate){
const p=programProblem(r,name);
if(p)halt("s",status||"failed",label+": "+p,stopGate||"contract");
}
function progCmd(name,args){
if(!state.scriptsDir)throw new Error("scripts_dir is not resolved; program "+name+" cannot run");
programSha(name);
const f=shQuote(state.scriptsDir+"/"+name+".py");
return emitProg(name,"sha256sum -- "+f+" && python3 -I "+f+(args||[]).map((a)=>" "+shQuote(a)).join(""));
}
const EMITTED_CMDS=new Map();
function emitProg(name,cmd){
EMITTED_CMDS.set(cmd,name);
return cmd;
}
const PROGRAM_SLOTS=[
[/^preflight(:relay-retry)?$/,[["path_check","path_check"],["session_project","session_project"],["workflow_shadow","workflow_shadow"]]],
[/^infra:path-check:/,[[null,"path_check"]]],
[/^infra:gate-tools:/,[["gate_tools","gate_tools"]]],
[/^workspace$/,[["remote_url_check","remote_url"],["gh_check","gh_identity"],["exclude","exclude_add"]]],
[/^infra:gh-identity:/,[[null,"gh_identity"]]],
[/^hasher:/,[[null,"hasher"]]],
[/^infra:branch-scan$/,[[null,"branch_scan"],["test_db","test_db_decl"],["runtime_docs","runtime_docs"]]],
[/^infra:load-parked(:|$)/,[[null,"parked"]]],
[/^infra:fleet-branch/,[[null,"fleet_branch"]]],
[/^infra:run-lock/,[[null,"parked"]]],
[/^infra:park-plan/,[["park","parked"],["findings_write","parked"]]],
[/^infra:unpark-plan$/,[[null,"parked"]]],
[/^infra:stage-plan/,[["plan_hash","plan_hash"]]],
[/^infra:format-tests:/,[[null,"format_files"]]],
[/^infra:format-code:/,[[null,"format_files"],["clippy","clippy_check"]]],
[/^infra:clippy-lines:/,[["lines","clippy_check"]]],
[/^infra:format-plan/,[["format","format_files"],["dsn_check","plan_dsn"]]],
[/^infra:commit-plan/,[[null,"plan_ref_write"],["retire","parked"]]],
[/^infra:verify-plan-commit/,[["plan_files","plan_files"],["plan_hash","plan_hash"],["plan_ref","plan_ref"]]],
[/^infra:load-ref/,[[null,"plan_ref"]]],
[/^infra:verify-plan(?!-commit)/,[[null,"verify_since"],["plan_hash","plan_hash"],["test_db","test_db_decl"],["runtime_docs","runtime_docs"]]],
[/^infra:read-state$/,[[null,"read_state"]]],
[/^infra:policy(:plan)?$/,[[null,"policy"]]],
[/^infra:pr-stats/,[[null,"pr_body_block"]]],
[/^infra:pr-tests/,[[null,"pr_test_block"]]],
[/^infra:(pr-ready|pr-merge|pr-update|ci-rerun|ci-logs|pr-view|pr-body|pr-fetch|fleet-cleanup)/,[[null,"pr_state"]]],
[/^infra:orch-scan/,[[null,"orch_scan"]]],
[/^infra:ci-watch/,[[null,"ci_watch"]]],
[/^infra:state:/,[[null,"state_write"]]],
[/^infra:tf-gate:/,[[null,"tf_gate"]]],
[/^infra:remote-head:/,[[null,"remote_head"]]],
[/^infra:fleet-scan:/,[[null,"fleet_scan"]]],
[/^infra:callers/,[[null,"callers"]]],
[/^infra:page:/,[[null,"hasher"]]],
[/^infra:push(?!-probe)/,[[null,"push"]]],
[/^infra:push-probe$/,[[null,"push"]]],
[/^infra:hook-surface:/,[[null,"hook_surface"]]],
[/^infra:ruleset-surface:/,[[null,"ruleset_surface"]]],
[/^infra:uv-warm$/,[["lock_check","uv_lock_check"]]],
[/^infra:surfaces:/,[["hook_surface","hook_surface"],["ruleset_surface","ruleset_surface"],["pr_convention","pr_convention"],["changed_defs","changed_defs"],["plan_dsn","plan_dsn"],["runner_cfg","runner_cfg"],["probe_scan","probe_scan"]]],
[/^infra:gates:/,[["coverage","cover_diff"],["mutation","mutants"],["security_scan","sec_scan"]]],
[/^infra:suite:/,[["suite","suite_run"]]],
[/^infra:probe-compare:/,[["compare","scratch_copy"]]],
[/^infra:suite-base$/,[["base","suite_run"]]],
[/^infra:held-out:write/,[[null,"held_out"]]],
[/^infra:review-paths:/,[[null,"review_paths"]]],
[/^infra:precommit-ids/,[[null,"precommit_ids"]]],
[/^infra:check-scripts/,[[null,"script_check"]]],
[/^infra:db-up/,[["sweep","db_sweep"],["up","db_up"]]],
[/^infra:db-down$/,[["down","db_down"]]],
[/^infra:hash-diff:/,[[null,"hash_diff"]]],
[/^infra:build-reset:/,[[null,"build_dir"],["path_check","path_check"]]],
[/^infra:build-/,[[null,"build_dir"]]],
[/^infra:purge-bytecode:/,[[null,"purge"]]],
];
const PROGRAM_KEYS={
"path_check":["tools","args","path_problems"],
"remote_url":["url","args"],
"session_project":["project","source","cwd","args"],
"workflow_shadow":["shadows","undecided","dirs","candidates","cwd","args"],
"gate_tools":["languages","matrix","container","args"],
"cover_diff":["status","reason","findings","args"],
"mutants":["status","reason","killed","survived","not_run","budget_hit","args"],
"sec_scan":["status","reason","findings","args"],
"clippy_check":["status","reason","findings","args"],
"suite_run":["status","reason","tree","exit_code","timed_out","passed","failed","errors","deps","args"],
"suite_run:baseline":["status","reason","tree","dirs","skipped","installs","removed","args"],
"held_out:write":["sha256","count","per_criterion","dropped","args"],
"held_out:show":["examples","sha256","store_digest","args"],
"scratch_copy:which":["tools","args"],
"scratch_copy:seal":["seal","fixtures","count","args"],
"scratch_copy:compare":["status","reason","seal","results","args"],
"probe_scan":["hits","scanned","oversize","langs","error","args"],
"gh_identity":["origin","repos","args"],
"hasher":["fingerprint","hashes","scripts","rc_none","own_refs","foreign_refs"],
"hasher:base":["fingerprint","hashes","changed","added","scripts","rc_none","own_refs","foreign_refs"],
"hasher:page":["page","text","args"],
"branch_scan":["head","commits","refs","plan_tip_time"],
"test_db_decl":["decl","error","args","ci_db","ci_tests"],
"runtime_docs":["docs","error","args"],
"parked:read":["parked","args"],
"parked:part":["part","chunks","args"],
"fleet_branch":["slugs","owned","args"],
"parked:write":["written","sha256","args"],
"parked:park":["target","clean","dirty","args"],
"parked:retire":["moved","args"],
"parked:unpark":["sha256","args"],
"parked:claim":["claimed","again","stale","held_by","lock","claimed_at","args"],
"parked:release":["released","absent","held_by","lock","args"],
"parked:rerun":["marked","blocked","held_by","marker","args"],
"exclude_add":["added","exclude","args"],
"purge":["purged","args"],
"plan_hash":["plan_sha256","blob","args"],
"plan_hash:sections":["plan_sha256","blob","args","open_decisions_count","open_decisions_unknown","open_decisions","non_goals","truncated","open_decisions_mention","open_decisions_headings","version_bump_only_eligible","version_bump_from","version_bump_to"],
"format_files":["ran","note","runs","stable","files","changed","refused","purged","purged_paths","frozen_changed","frozen_map","hook_failed","hook_failures","hook_head","hook_sha256","hook_timeout","fix_timeout","unknown_hooks","base_red","checked_hooks","default_hooks","check_notes"],
"plan_ref_write":["plan_commit","plan_base","tag_sha","reused","plan_file","dirty"],
"plan_files":["head","commit","parent","files","args","dsn_paths"],
"plan_dsn":["holds","lines","plan_sha256","args"],
"runner_cfg":["findings","shared_sha256","args"],
"uv_lock_check":["exit_code","args"],
"plan_ref":["refs"],
"plan_ref:part":["refs","part","chunks"],
"verify_since":["head","is_ancestor","commits_since","plan_touched","changed_since","replace_refs","args"],
"read_state":["exists","target","message","head","head_tree","clean"],
"state_write":["head","state_sha","claimed_at","elapsed_s"],
"tf_gate":["touched","iac_files","problems","hints","args"],
"remote_head":["head","args"],
"fleet_scan":["diff","commits"],
"fleet_scan:base":["diff","commits","base"],
"callers":["occurrences","capped","auto_dont_care","doctest_md","args"],
"callers:file":["symbols","capped","doctest_md","file","args"],
"callers:read":["part","page","hits","args"],
"changed_defs":["defs","excluded","unclassified","unattributed","unproven","generated","src_new"],
"push:push":["push_result","exit_code","hook_tail","tail","attempts","remote_head","args"],
"push:probe":["access","result","exit_code","auth_line","args"],
"hook_surface":["surface","make_paths","error","args"],
"ruleset_surface":["surface","sources","read","unreadable","checks","error","args"],
"policy":["profile","file","policy_sha256","caps","matched","error","now","args"],
"pr_state:ready":["mode","was_draft","is_draft","head","state","error","args"],
"pr_state:merge":["mode","merged","auto_enabled","method","merge_sha","blocked","merge_state","head","branch_deleted","error","args"],
"pr_state:update":["mode","updated","head","base","overlap","error","args"],
"pr_state:view":["mode","state","head","merge_sha","error","args"],
"pr_state:logs":["mode","head","logs","error","args"],
"pr_state:body":["mode","head","body_sha256","headers_missing","short","quotes","checks","template_read","checker","error","args"],
"pr_state:fetch":["mode","head","tree","error","args"],
"pr_state:rerun":["mode","rerun","error","args"],
"pr_state:cleanup":["mode","removed","deleted","error","args"],
"orch_scan":["orchestrator","iac_repo","apply_on_merge","hook_surface_pr","reasons","error","args"],
"ci_watch":["state","checks","failed","required","head","elapsed_s","error","args"],
"pr_body_block":["replaced","wall_s","block_sha256","body_sha256_before","body_sha256_after","headers_missing","error","args"],
"pr_test_block":["replaced","edited","block_sha256","claims","claims_truncated","body_sha256_before","body_sha256_after","headers_missing","error","args"],
"pr_convention":["title","body","source","unreadable","args"],
"review_paths":["changed_paths"],
"precommit_ids":["present","ids","parser","error","args"],
"script_check":["checks"],
"db_sweep":["podman","removed","kept","errors"],
"db_up":["name","port","dbs","users","expiry","args"],
"db_down":["removed","absent","error","args"],
"hash_diff":["changed","total","allowed","allowed_changed","counts","resolved","error","args"],
"build_dir:reset":["dirs","args"],
"build_dir:clean":["removed","bytes","args"],
};
const NO_DIGEST_PROGRAMS=["plan_ref"];
function progKeys(id){
const k=PROGRAM_KEYS[id];
if(!k)throw new Error("no PROGRAM_KEYS entry "+id);
return k;
}
const progTail=(id)=>(NO_DIGEST_PROGRAMS.indexOf(id.split(":")[0])>=0?[]:["digest"]);
function printsKeys(id){
return"{"+progKeys(id).concat("program",progTail(id)).join(", ")+"}";
}
function returnKeys(id){
return progKeys(id).concat("program","file_sha256",progTail(id)).join(", ");
}
const STR_LISTS={type:"object",additionalProperties:STRS};
const PROGRAM_OUT={
path_check:{
tools:{type:"object",additionalProperties:{type:["object","null"],properties:{path:STR,real:STR,shim:BOOL}}},
args:STRS,
path_problems:STRS,
digest:STR,
},
remote_url:{url:STR_OR_NULL,args:STRS,digest:STR},
session_project:{project:STR_OR_NULL,source:STR_OR_NULL,cwd:STR,args:STRS,digest:STR},
workflow_shadow:{shadows:STRS,undecided:STRS,dirs:STRS,candidates:STRS,cwd:STR,args:STRS,digest:STR},
gate_tools:{
languages:STRS,
matrix:{type:"object",additionalProperties:{type:"object",properties:{coverage:STR,mutation:STR,security:STR}}},
container:{type:"object",properties:{runtime:STR_OR_NULL,image:STR,present:BOOL,reason:STR_OR_NULL}},
args:STRS,
digest:STR,
},
held_out:{store_digest:STR,sha256:STR_OR_NULL,count:INT,per_criterion:{type:"object",additionalProperties:INT},dropped:{type:"array",items:{type:"object",properties:{criterion:STR_OR_NULL,index:INT,why:STR}}},examples:{type:"array",items:{type:"object",properties:{criterion_id:STR,given:STR,when:STR,then:STR}}},args:STRS,digest:STR},
cover_diff:{status:STR,reason:STR_OR_NULL,findings:{type:"array",items:{type:"object",properties:{path:STR,lines:{type:"array",items:INT}}}},args:STRS,digest:STR},
suite_run:{status:STR,reason:STR,tree:STR_OR_NULL,exit_code:INT_OR_NULL,timed_out:BOOL,passed:INT_OR_NULL,failed:INT_OR_NULL,errors:INT_OR_NULL,deps:{type:["object","null"],properties:{digest:STR_OR_NULL,mounted:{type:"array",items:{type:"object",properties:{path:STR,digest:STR},required:["path","digest"]}},skipped:{type:"array",items:{type:"object",properties:{path:STR,reason:STR},required:["path","reason"]}}}},dirs:{type:"array",items:{type:"object",properties:{path:STR,digest:STR,manifests:{type:"array",items:{type:"object",properties:{path:STR,sha256:STR},required:["path","sha256"]}}},required:["path","digest"]}},skipped:{type:"array",items:{type:"object",properties:{path:STR,reason:STR},required:["path","reason"]}},installs:{type:"array",items:{type:"object",properties:{path:STR,manager:STR,argv:STRS,locks:{type:"array",items:{type:"object",properties:{path:STR,sha256:STR},required:["path","sha256"]}},exit_code:INT_OR_NULL,status:STR},required:["path","manager","status"]}},removed:STRS,args:STRS,digest:STR},
probe_scan:{hits:INT,scanned:INT,oversize:INT,langs:{type:"object",additionalProperties:INT},error:STR_OR_NULL,args:STRS,digest:STR},
scratch_copy:{status:STR,reason:STR_OR_NULL,seal:STR,results:{type:"array",items:{type:"object",properties:{fixture:STR,result:STR,failed:{type:"array",items:{type:"object",properties:{key:STR,index:INT_OR_NULL}}}}}},args:STRS,digest:STR},
clippy_check:{status:STR,reason:STR,findings:{type:"array",items:{type:"object",properties:{path:STR,line:INT,lint:STR}}},args:STRS,digest:STR},
sec_scan:{status:STR,reason:STR_OR_NULL,findings:{type:"array",items:{type:"object",properties:{path:STR,lines:{type:"array",items:INT},rule:STR,kind:STR}}},args:STRS,digest:STR},
mutants:{status:STR,reason:STR_OR_NULL,killed:INT,survived:{type:"array",items:{type:"object",properties:{id:STR,path:STR,line:INT,op:STR,site:STR}}},not_run:INT,budget_hit:BOOL,args:STRS,digest:STR},
branch_scan:{
head:STR,
commits:{type:"array",items:{type:"object",properties:{sha:STR,subject:STR,files:STRS}}},
refs:{
type:"array",
items:{
type:"object",
properties:{name:STR,tag_sha:STR,type:STR,target:STR,target_type:STR,sha256:STR_OR_NULL,task_id:STR_OR_NULL,plan_path:STR_OR_NULL,ref_ok:BOOL},
},
},
plan_tip_time:INT_OR_NULL,
digest:STR,
},
test_db_decl:{
decl:{type:["object","null"]},
error:STR_OR_NULL,
args:STRS,
ci_db:{
type:["object","null"],
properties:{
files:STRS,
images:{type:"array",items:{type:"object",properties:{file:STR,image:STR,engine:STR,major:STR_OR_NULL}}},
calls:{type:"array",items:{type:"object",properties:{file:STR,uses:STR}}},
skipped:{type:"array",items:{type:"object",properties:{file:STR,why:STR}}},
unparsed:STRS,
},
},
ci_tests:{
type:"object",
properties:{
files:STRS,
runs:{type:"array",items:{type:"object",properties:{file:STR,cmd:STR}}},
calls:{type:"array",items:{type:"object",properties:{file:STR,uses:STR}}},
skipped:{type:"array",items:{type:"object",properties:{file:STR,why:STR}}},
truncated:BOOL,
},
},
digest:STR,
},
runtime_docs:{docs:STRS_OR_NULL,error:STR_OR_NULL,args:STRS,digest:STR},
parked:{
parked:{type:["object","null"],properties:{run:STR,plan_path:STR_OR_NULL,payload_sha256:STR,part_count:INT}},
part:{type:"object",properties:{index:INT,count:INT,sha256:STR}},
chunks:STRS,
written:STR,
sha256:STR,
target:STR_OR_NULL,
clean:BOOL,
dirty:STRS,
moved:BOOL,
claimed:BOOL,
again:BOOL,
stale:{type:["object","null"],additionalProperties:STR_OR_NULL},
held_by:{type:["object","null"],additionalProperties:STR_OR_NULL},
lock:STR,
claimed_at:STR_OR_NULL,
released:BOOL,
absent:BOOL,
marked:BOOL,
blocked:STR_OR_NULL,
marker:STR,
args:STRS,
digest:STR,
},
plan_hash:{plan_sha256:STR,blob:STR_OR_NULL,args:STRS,open_decisions_count:INT_OR_NULL,open_decisions_unknown:STR_OR_NULL,open_decisions:STR_OR_NULL,non_goals:STR_OR_NULL,truncated:BOOL,open_decisions_mention:BOOL,open_decisions_headings:INT,version_bump_only_eligible:BOOL,version_bump_from:STR_OR_NULL,version_bump_to:STR_OR_NULL,digest:STR},
fleet_branch:{slugs:STRS,owned:STRS,args:STRS,digest:STR},
exclude_add:{added:STRS,exclude:STR,args:STRS,digest:STR},
purge:{purged:INT,args:STRS,digest:STR},
format_files:{ran:BOOL,note:STR,runs:INT,stable:BOOL,files:STRS,changed:STRS,refused:STRS,purged:INT,purged_paths:STRS,frozen_changed:STRS,frozen_map:STR_OR_NULL,hook_failed:BOOL,hook_failures:{type:"array",items:STRS},hook_head:STR,hook_sha256:STR,hook_timeout:STRS,fix_timeout:BOOL,unknown_hooks:STRS,base_red:STRS,checked_hooks:STRS,default_hooks:STRS,check_notes:STRS,digest:STR},
plan_ref_write:{plan_commit:STR,plan_base:STR,tag_sha:STR,reused:BOOL,plan_file:STR,dirty:STRS,digest:STR},
plan_files:{head:STR,commit:STR,parent:STR,files:STRS,args:STRS,dsn_paths:STRS,digest:STR},
plan_dsn:{holds:BOOL,lines:{type:"array",items:INT},plan_sha256:STR_OR_NULL,args:STRS,digest:STR},
runner_cfg:{findings:STRS,shared_sha256:STR,args:STRS,digest:STR},
uv_lock_check:{exit_code:INT_OR_NULL,args:STRS,digest:STR},
plan_ref:{
refs:{type:"array",items:{type:"object",properties:{name:STR,tag_sha:STR,type:STR,target:STR,target_type:STR,sha256:STR_OR_NULL}}},
chunks:STRS,
part:{type:"object",properties:{index:INT,count:INT,sha256:STR}},
},
verify_since:{
head:STR,
is_ancestor:BOOL,
commits_since:{type:"array",items:{type:"object",properties:{sha:STR,subject:STR,parents:STRS}}},
plan_touched:STRS,
changed_since:PATHS,
replace_refs:STRS,
args:STRS,
digest:STR,
},
read_state:{exists:BOOL,target:STR,message:STR,head:STR,head_tree:STR,clean:BOOL,digest:STR},
state_write:{head:STR,state_sha:STR,claimed_at:STR_OR_NULL,elapsed_s:INT_OR_NULL,digest:STR},
tf_gate:{touched:BOOL,iac_files:PATHS,problems:STRS,hints:STRS,args:STRS,digest:STR},
remote_head:{head:STR_OR_NULL,args:STRS,digest:STR},
gh_identity:{
origin:STR_OR_NULL,
repos:{type:"object",additionalProperties:{type:"object",properties:{gh_cmd:STR_OR_NULL,push:BOOL,tried:{type:"array",items:{type:"object",properties:{cmd:STR,installed:BOOL,push:BOOL_OR_NULL,exit_code:INT_OR_NULL,stderr:STR}}}}}},
args:STRS,
digest:STR,
},
fleet_scan:{diff:PATHS,commits:Object.assign({},PATHS,{items:{type:"object",properties:{sha:STR,files:STRS}}}),base:STR,digest:STR},
callers:{
occurrences:STR_LISTS,
capped:STRS,
auto_dont_care:STR_LISTS,
doctest_md:STRS,
digest:STR,
symbols:{type:"object",additionalProperties:{type:"object",properties:{count:INT,sha256:STR,auto_count:INT,code_count:INT,code_sha256:STR,code_path_count:INT,code_paths_sha256:STR}}},
file:STR,
args:STRS,
part:STR,
page:{type:"object",properties:{index:INT,count:INT}},
hits:STR_LISTS,
},
changed_defs:{
defs:{type:"array",items:{type:"object",properties:{name:STR,at:STR,end:INT}}},
excluded:PATHS,
unclassified:PATHS,
unattributed:PATHS,
unproven:PATHS,
generated:PATHS,
src_new:{type:"array",items:{type:"object",properties:{name:STR,at:STR}}},
digest:STR,
},
push:{
push_result:{type:"string",enum:["ok","hook_rejected","network","non_ff","remote_rejected","ambiguous"]},
exit_code:INT,
hook_tail:STR,
tail:STR,
attempts:INT,
remote_head:STR_OR_NULL,
access:STR,
result:STR,
auth_line:STR_OR_NULL,
args:STRS,
digest:STR,
},
hook_surface:{surface:STRS,make_paths:STR_LISTS,error:STR_OR_NULL,args:STRS,digest:STR},
ruleset_surface:{
surface:STRS,
sources:{type:"array",items:{type:"object",properties:{ruleset_id:INT_OR_NULL,name:STR_OR_NULL,source_type:STR_OR_NULL,path:STR,via:STR}}},
read:STRS,
unreadable:STRS,
checks:{type:"array",items:{type:"object",properties:{type:STR,ruleset_id:INT_OR_NULL,workflow:STR_OR_NULL,check:STR_OR_NULL}}},
error:STR_OR_NULL,
args:STRS,
digest:STR,
},
policy:{
profile:STR_OR_NULL,
file:STR,
policy_sha256:STR_OR_NULL,
caps:{type:["object","null"],properties:{pr_ready:BOOL,ci_watch:BOOL,ci_watch_minutes:INT,stats:BOOL,merge:{type:"string",enum:["never","auto"]},update_branch:{type:"string",enum:["never","once"]},ci_trigger:BOOL,review_post:{type:"string",enum:["none","own_pr"]},pre_freeze_hooks:STRS,unattended:BOOL,run_budget:INT}},
matched:STR_OR_NULL,
error:STR_OR_NULL,
now:INT,
args:STRS,
digest:STR,
},
pr_state:{
mode:STR,
was_draft:BOOL_OR_NULL,
is_draft:BOOL_OR_NULL,
head:STR_OR_NULL,
state:STR_OR_NULL,
merged:BOOL_OR_NULL,
auto_enabled:BOOL_OR_NULL,
method:STR_OR_NULL,
merge_sha:STR_OR_NULL,
blocked:STR_OR_NULL,
merge_state:STR_OR_NULL,
branch_deleted:BOOL_OR_NULL,
updated:BOOL_OR_NULL,
overlap:STRS_OR_NULL,
base:STR_OR_NULL,
tree:STR_OR_NULL,
logs:{type:["array","null"],items:{type:"object",properties:{name:STR,url:STR_OR_NULL,run_id:STR_OR_NULL,excerpt:STR_OR_NULL,verified:BOOL}}},
rerun:STRS_OR_NULL,
body_sha256:STR_OR_NULL,
headers_missing:STRS_OR_NULL,
short:BOOL_OR_NULL,
quotes:{type:["array","null"],items:BOOL},
checks:{type:["array","null"],items:{type:"object",properties:{name:STR,bucket:STR}}},
template_read:BOOL_OR_NULL,
checker:{type:["object","null"],properties:{ran:BOOL,exit:INT_OR_NULL,timed_out:BOOL,excerpt:STR_OR_NULL,reason:STR_OR_NULL}},
removed:BOOL_OR_NULL,
deleted:BOOL_OR_NULL,
error:STR_OR_NULL,
args:STRS,
digest:STR,
},
orch_scan:{orchestrator:BOOL,iac_repo:BOOL,apply_on_merge:BOOL,hook_surface_pr:BOOL,reasons:STRS,error:STR_OR_NULL,args:STRS,digest:STR},
ci_watch:{
state:{type:"string",enum:["green","red","pending","timeout","head_moved","no_checks","error"]},
checks:{type:"array",items:{type:"object",properties:{name:STR,state:STR,bucket:STR,url:STR_OR_NULL}}},
failed:{type:"array",items:{type:"object",properties:{name:STR,url:STR_OR_NULL,run_id:STR_OR_NULL,verified:BOOL}}},
required:BOOL_OR_NULL,
head:STR_OR_NULL,
elapsed_s:INT,
error:STR_OR_NULL,
args:STRS,
digest:STR,
},
pr_body_block:{
replaced:BOOL_OR_NULL,
wall_s:INT_OR_NULL,
block_sha256:STR,
body_sha256_before:STR_OR_NULL,
body_sha256_after:STR_OR_NULL,
headers_missing:STRS,
error:STR_OR_NULL,
args:STRS,
digest:STR,
},
pr_test_block:{
replaced:BOOL_OR_NULL,
edited:BOOL,
block_sha256:STR,
claims:STRS,
claims_truncated:BOOL,
body_sha256_before:STR_OR_NULL,
body_sha256_after:STR_OR_NULL,
headers_missing:STRS,
error:STR_OR_NULL,
args:STRS,
digest:STR,
},
pr_convention:{
title:{type:"object",properties:{style:{type:"string",enum:["scoped-key","conventional"]},types:STRS,key_required:BOOL}},
body:{type:"object",properties:{template:STR_OR_NULL,template_repo:STR_OR_NULL,required_sections:STRS_OR_NULL,min_chars:INT_OR_NULL,checker:STR_OR_NULL}},
source:STRS,
unreadable:STRS,
args:STRS,
digest:STR,
},
review_paths:{changed_paths:PATHS,digest:STR},
precommit_ids:{present:BOOL,ids:STRS,parser:STR_OR_NULL,error:STR_OR_NULL,args:STRS,digest:STR},
script_check:{checks:{type:"object",additionalProperties:{type:"object",properties:{ok:BOOL,reason:STR}}},digest:STR},
db_sweep:{podman:BOOL,removed:STRS,kept:STRS,errors:STRS,digest:STR},
db_up:{
name:STR,
port:INT_OR_NULL,
dbs:STRS,
users:{type:["object","null"],additionalProperties:STR},
expiry:{type:["object","null"],properties:{mechanism:STR,expires:INT}},
args:STRS,
digest:STR,
},
db_down:{removed:BOOL,absent:BOOL,error:STR_OR_NULL,args:STRS,digest:STR},
hash_diff:{
changed:{type:"array",items:STRS},
total:INT_OR_NULL,
allowed:{type:"array",items:STRS},
allowed_changed:INT_OR_NULL,
counts:{type:"object",additionalProperties:{type:"array",items:INT}},
resolved:{type:"object",additionalProperties:STRS},
error:STR_OR_NULL,
args:STRS,
digest:STR,
},
build_dir:{dirs:STRS,removed:BOOL,bytes:INT,args:STRS,digest:STR},
hasher:{},
};
function programSlots(label,prompt,emitted){
const hit=PROGRAM_SLOTS.find((e)=>e[0].test(label.replace(/:(digest|args)-retry$/,"")));
if(!hit)return{used:[],missing:[]};
const names=[];
for(const[cmd,name]of emitted)if(names.indexOf(name)<0&&String(prompt).indexOf(cmd)>=0)names.push(name);
const pairs=hit[1];
return{used:pairs.filter((p)=>names.indexOf(p[1])>=0),missing:names.filter((n)=>!pairs.some((p)=>p[1]===n))};
}
const FILE_SHA_HEX={type:"string"};
function nullable(p){
const t=[].concat(p.type);
const w=Object.assign({},p,{type:t.indexOf("null")>=0?t:t.concat("null")});
if(Array.isArray(p.enum)&&p.enum.indexOf(null)<0)w.enum=p.enum.concat(null);
return w;
}
function mergeProp(base,add){
if(!base||typeof base!=="object")return add;
const m=Object.assign({},base,add);
if(base.properties||add.properties){
m.properties=Object.assign({},base.properties);
for(const k of Object.keys(add.properties||{}))m.properties[k]=mergeProp(m.properties[k],add.properties[k]);
}
if(base.items&&add.items)m.items=mergeProp(base.items,add.items);
if(base.required||add.required){
const req=(base.required||[]).filter((k)=>!add.properties||k in add.properties).concat(add.required||[]);
m.required=req.filter((k,i)=>req.indexOf(k)===i);
}
return m;
}
function slotKeys(name){
const ids=Object.keys(PROGRAM_KEYS).filter((k)=>k===name||k.indexOf(name+":")===0);
const ks=ids.length?ids.map((k)=>PROGRAM_KEYS[k]).reduce((a,b)=>a.filter((x)=>b.indexOf(x)>=0)):[];
return ks.concat(NO_DIGEST_PROGRAMS.indexOf(name)>=0?[]:["digest"]);
}
function programSchema(schema,slots){
const s=JSON.parse(JSON.stringify(schema));
s.properties=s.properties||{};
const req=(o,ks)=>{
o.required=(o.required||[]).concat(ks.filter((k)=>(o.required||[]).indexOf(k)<0));
};
for(const[slot,name]of slots){
const out=PROGRAM_OUT[name]||{};
if(slot===null){
for(const k of Object.keys(out))s.properties[k]=nullable(mergeProp(s.properties[k],out[k]));
s.properties.program=PROGRAM_PROP;
s.properties.file_sha256={type:["string","null"]};
req(s,["program","file_sha256"]);
continue;
}
const o=Object.assign({type:["object","null"]},s.properties[slot]||{});
o.properties=Object.assign({},o.properties);
for(const k of Object.keys(out))o.properties[k]=mergeProp(o.properties[k],out[k]);
Object.assign(o.properties,{program:PROGRAM_PROP,file_sha256:FILE_SHA_HEX});
req(o,["program","file_sha256"].concat(slotKeys(name)));
s.properties[slot]=o;
req(s,[slot]);
}
return s;
}
function fileShaRule(slots){
return(
"Shipped programs: each command that starts with `sha256sum -- <file> && python3 -I <file>` prints one sha256sum line (`<hex>  <file>`) before the program's JSON. Put that <hex> into the program's JSON object you return as `file_sha256`, a sibling of its `program` key: never a key inside `program`, which stays exactly as printed; change nothing else in the object. Where: "+
slots.map(([slot,name])=>"`"+name+".py` -> "+(slot===null?"the top level of your result":"inside `"+slot+"`")).join("; ")+
". `file_sha256` is a required key there; never omit it, even where a Return line above does not list it. The script checks both against the shipped program."
);
}
function relayAs(slot){
return"return it as "+slot+" with `file_sha256` added as a sibling of its `program` key (never inside `program`), every other value copied unchanged";
}
function scriptsProbeOf(probe,dir){
const bad=(m)=>({problem:m});
const drop=(what)=>({problem:"preflight agent "+what,relay:what});
if(!Array.isArray(probe)||probe.some((x)=>typeof x!=="string"))return bad("the scripts directory probe returned no list of lines");
const all=probe.map((x)=>x.replace(/\r$/,"")).filter((x)=>x!=="");
const lines=all.filter((x)=>!x.startsWith("probe_sha="));
const shas=all.filter((x)=>x.startsWith("probe_sha="));
if(shas.length!==1||!/^probe_sha=[0-9a-f]{64}$/.test(shas[0]))return drop("relayed no single valid probe_sha= line");
if(sha256Hex(lines.join("\n")+"\n")!==shas[0].slice(10))return drop("relayed lines that do not hash to their probe_sha= line");
const homes=lines.filter((x)=>x.startsWith("home=")).map((x)=>x.slice(5));
const hits=lines.filter((x)=>x.startsWith("hit=")).map((x)=>x.slice(4));
const reals=lines.filter((x)=>x.startsWith("real=")).map((x)=>x.slice(5));
const links=lines.filter((x)=>x.startsWith("symlink=")).map((x)=>x.slice(8));
const rreals=lines.filter((x)=>x.startsWith("roles_real=")).map((x)=>x.slice(11));
const rlinks=lines.filter((x)=>x.startsWith("roles_symlink=")).map((x)=>x.slice(14));
const rodd=lines.filter((x)=>x.startsWith("roles_odd=")).map((x)=>x.slice(10));
if(homes.length!==1)return drop("relayed "+homes.length+" home= lines (the probe prints one)");
const home=homes[0];
if(!/^\/[A-Za-z0-9._\/-]+$/.test(home)||home.split("/").slice(1).some((x)=>x===""||x==="."||x===".."))
return bad("HOME "+JSON.stringify(home)+" is not a plain absolute path");
if(hits.length!==1)return bad("the scripts directory search found "+hits.length+" copies of "+PLUGIN_NAME+" "+FLEET_VERSION+" ("+hits.slice(0,4).join(", ")+"); exactly one is needed");
const hit=hits[0];
const pre=home+"/.claude/plugins/cache/";
const tail="/"+PLUGIN_NAME+"/"+FLEET_VERSION+"/scripts";
const mkt=hit.startsWith(pre)&&hit.endsWith(tail)?hit.slice(pre.length,hit.length-tail.length):null;
if(mkt===null||!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(mkt))
return bad("scripts_dir "+JSON.stringify(hit)+" is not "+pre+"<marketplace>"+tail);
if(!SCRIPTS_DIR_RE.test(hit))return bad("scripts_dir "+JSON.stringify(hit)+" is not a plugin cache directory of "+PLUGIN_NAME+" "+FLEET_VERSION);
if(reals.length!==1||reals[0]!==hit)return bad("scripts_dir "+hit+" resolves to "+JSON.stringify(reals.length===1?reals[0]:null)+" (a symlink in its path)");
if(links.length!==1||links[0]!=="no")return bad("scripts_dir "+hit+" is a symlink");
if(typeof dir!=="string"||dir!==hit)return bad("scripts_dir "+JSON.stringify(dir===undefined?null:dir)+" is not the one directory found ("+hit+")");
const rolesDir=hit.slice(0,-"/scripts".length)+"/roles";
if(rreals.length!==1||rreals[0]!==rolesDir)
return bad("roles dir "+rolesDir+" resolves to "+JSON.stringify(rreals.length===1?rreals[0]:null)+" (missing, or a symlink in its path)");
if(rlinks.length!==1||rlinks[0]!=="no")return bad("roles dir "+rolesDir+" is a symlink");
if(rodd.length)return bad("roles dir "+rolesDir+" holds entries that are not regular files: "+rodd.join(", "));
const sums={};
const rsums={};
for(const x of lines){
const m=/^([0-9a-f]{64}) [ *](.+)$/.exec(x);
if(!m)continue;
if(m[2].slice(0,rolesDir.length+1)===rolesDir+"/"){
const f=m[2].slice(rolesDir.length+1);
if(!/^(_shared\/)?[A-Za-z0-9_.-]+$/.test(f))return bad("the probe hashed "+m[2]+", outside "+rolesDir);
rsums[f]=m[1];
continue;
}
if(m[2].slice(0,hit.length+1)!==hit+"/"||!/^[A-Za-z0-9_.-]+\.py$/.test(m[2].slice(hit.length+1)))return bad("the probe hashed "+m[2]+", outside "+hit);
sums[m[2].slice(hit.length+1,-3)]=m[1];
}
const want=Object.keys(programTable()).map((n)=>n+".py").filter((f)=>!Object.prototype.hasOwnProperty.call(sums,f.slice(0,-3)));
for(const n of Object.keys(ROLE_SHA256))if(!Object.prototype.hasOwnProperty.call(rsums,n+".md"))want.push("roles/"+n+".md");
for(const n of Object.keys(SHARED_SHA256))if(!Object.prototype.hasOwnProperty.call(rsums,"_shared/"+n+".md"))want.push("roles/_shared/"+n+".md");
if(want.length)
return bad(want.slice(0,10).map((f)=>f+" is absent from the installed plugin").join("; ")+(want.length>10?" ("+(want.length-10)+" more)":""));
const p=scriptsMapProblem(sums,hit)||rolesMapProblem(rsums,rolesDir);
return p?bad(p):{dir:hit,rolesDir};
}
function scriptsMapProblem(map,dir){
if(!map||typeof map!=="object"||Array.isArray(map))return"no sha256 map of the scripts in "+dir;
const out=[];
for(const n of Object.keys(programTable()).sort())
if(map[n]!==programSha(n))out.push(dir+"/"+n+".py "+(map[n]===undefined?"is missing":"hashes "+map[n]+", not "+programSha(n)));
for(const n of Object.keys(map).sort())if(!Object.prototype.hasOwnProperty.call(programTable(),n))out.push(dir+"/"+n+".py is not a shipped program");
return out.length?"the shipped fleet programs were changed: "+out.join("; "):null;
}
function scriptsSummaryProblem(sum,dir){
const t=programTable();
if(!sum||typeof sum!=="object"||Array.isArray(sum))return"no sha256 of the scripts in "+dir;
if(sum.count===Object.keys(t).length&&sum.sha256===sha256Hex(canonical(t)))return null;
return"the shipped fleet programs were changed: the "+sum.count+" program(s) in "+dir+" do not hash to this fleet's table of "+Object.keys(t).length;
}
function rolesMapProblem(map,dir){
const out=[];
const want={};
for(const n of Object.keys(ROLE_SHA256))want[n+".md"]=ROLE_SHA256[n];
for(const n of Object.keys(SHARED_SHA256))want["_shared/"+n+".md"]=SHARED_SHA256[n];
for(const f of Object.keys(want).sort()){
const got=map[f];
if(got!==want[f])out.push(dir+"/"+f+" "+(got===undefined?"is missing":"hashes "+got+", not "+want[f]));
}
for(const f of Object.keys(map).sort())if(!Object.prototype.hasOwnProperty.call(want,f))out.push(dir+"/"+f+" is not a shipped role file");
return out.length?"the shipped fleet role files were changed: "+out.join("; "):null;
}
const B64_CHARS="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64Of(str){
const b=utf8Bytes(str);
let out="";
for(let i=0;i<b.length;i+=3){
const n=(b[i]<<16)|((i+1<b.length?b[i+1]:0)<<8)|(i+2<b.length?b[i+2]:0);
out+=B64_CHARS[(n>>18)&63]+B64_CHARS[(n>>12)&63];
out+=i+1<b.length?B64_CHARS[(n>>6)&63]:"=";
out+=i+2<b.length?B64_CHARS[n&63]:"=";
}
return out;
}
const CHUNK_CHARS=4000;
const PLAN_CHUNK_CHARS=2000;
const MAX_REF_PARTS=64;
const REF_PART_CHARS=8000;
const MAX_CHUNK_RETRIES=2;
function chunked(message,size){
const n=size||CHUNK_CHARS;
const b64=base64Of(message);
const chunks=[];
for(let i=0;i<b64.length;i+=n)chunks.push(b64.slice(i,i+n));
return{expected:sha256Hex(message),chunks,shas:chunks.map((c,i)=>({i,sha256:sha256Hex(c)})),size:n};
}
function CHUNK_WRITE(dir){
return"For each chunk below, write the file "+dir+"/<i>.b64 with the Write tool, its content the chunk text copied exactly, byte for byte, with no newline added. If the file already exists, Read it first (the Write tool refuses to replace a file it has not read). Never shorten, merge, reflow or skip a chunk.";
}
function chunkSteps(dir,c,cmd){
return(
"a. "+CHUNK_WRITE(dir)+"\n"+
"b. Run this"+AS_WRITTEN+":\n"+
cmd+
"\n"+
"   Exit 3 prints {\"bad_chunks\": [<i>, ...]}: the files of those chunks do not hash to their sha256 and nothing was written. Rewrite only those chunks as in step a, then run the command again; at most "+MAX_CHUNK_RETRIES+" such retries, then return failed with the last output. Any other non-zero exit -> failed with its stderr.\n"+
"The "+c.chunks.length+" chunk(s) ("+c.size+" characters each at most):\n"+
c.chunks.map((x,i)=>"chunk "+i+" sha256 "+c.shas[i].sha256+":\n"+x+"\n").join("")
);
}
function planHashCmd(worktree,rev,planPath,mode){
return progCmd("plan_hash",[worktree,rev,planPath].concat(mode?[mode]:[]));
}
const SCRIPTS_GLOB='"$HOME"/.claude/plugins/cache/*/'+PLUGIN_NAME+"/"+FLEET_VERSION+"/scripts";
const SCRIPTS_PROBE=
"bash -c 'shopt -s nullglob dotglob; o=$(exec 2>&1; printf \"home=%s\\n\" \"$HOME\"; for d in "+SCRIPTS_GLOB+"; do printf \"hit=%s\\n\" \"$d\"; printf \"real=%s\\n\" \"$(realpath -e -- \"$d\")\"; "+
"if [ -L \"$d\" ]; then echo symlink=yes; else echo symlink=no; fi; r=\"${d%/scripts}/roles\"; printf \"roles_real=%s\\n\" \"$(realpath -e -- \"$r\")\"; "+
"if [ -L \"$r\" ]; then echo roles_symlink=yes; else echo roles_symlink=no; fi; for f in \"$r\"/*; do if [ \"${f##*/}\" = _shared ] && [ -d \"$f\" ] && [ ! -L \"$f\" ]; then "+
"for g in \"$f\"/*; do if [ -L \"$g\" ] || [ ! -f \"$g\" ]; then printf \"roles_odd=_shared/%s\\n\" \"${g##*/}\"; fi; done; elif [ -L \"$f\" ] || [ ! -f \"$f\" ]; then printf \"roles_odd=%s\\n\" \"${f##*/}\"; fi; done; done; "+
"for d in "+SCRIPTS_GLOB+"; do sha256sum -- \"$d\"/*.py; for f in \"${d%/scripts}/roles\"/* \"${d%/scripts}/roles\"/_shared/*; do if [ -f \"$f\" ] && [ ! -L \"$f\" ]; then sha256sum -- \"$f\"; fi; done; done); "+
"printf \"%s\\n\" \"$o\"; printf \"probe_sha=%s\\n\" \"$(printf \"%s\\n\" \"$o\" | sha256sum | cut -c1-64)\"'";
const AS_WRITTEN=" command exactly as written, unmodified";
const RECOMPUTES=" (the script recomputes the digest)";
const COPY_ALL="Copy every value unchanged";
const EXIT_STDERR="Non-zero exit -> failed with its stderr";
const PRINTS_ONE="It prints one JSON object ";
const READ_ONLY_NO=". Read only: no edits, no commits, no checkout, no ";
const ONE_CMD="; run nothing but the one command below";
const NOT_DIGEST=" does not match the program's digest";
const RELAY_MISMATCH=": the relayed result"+NOT_DIGEST+" or arguments";
const OTHER_ARGS="the program ran on other arguments";
const SAME_PLAN_REF="re-run the build with the same plan_ref";
const INFRA_STEP="Infra step of the fleet build workflow: ";
const RUN_EXACT="Run this one"+AS_WRITTEN+":\n";
const RUN_ONLY="Run this one"+AS_WRITTEN+"; run nothing else:\n";
const RUN_600S="Run this one"+AS_WRITTEN+", as one Bash call with timeout 600000 ms:\n";
const RUN_180S="Run this one"+AS_WRITTEN+", as one Bash call with timeout 180000 ms:\n";
const COPY_DIGEST=". "+COPY_ALL+RECOMPUTES+". "+EXIT_STDERR+".\n";
const FAIL_STDERR=". "+EXIT_STDERR+".\n";
function inputsLine(inputs){
return"Inputs: "+JSON.stringify(inputs)+"\n";
}
function planWorktreeSteps(inputs){
return(
(inputs.branch
?"`git -C <worktree> branch --show-current` must equal <branch>; mismatch -> needs_human."
:"The worktree must be on a detached HEAD (`git -C <worktree> symbolic-ref -q HEAD` fails); else needs_human.")+
"\n"+
"2. `git -C <worktree> status --porcelain`: any dirty path other than <plan_path> -> needs_human with the paths.\n"
);
}
function roleFilePath(role){
if(!state.rolesDir)throw new Error("roles_dir is not resolved; role "+role+" cannot run");
return state.rolesDir+"/"+role+".md";
}
function roleReadCmd(role){
return"sha256sum -- "+shQuote(roleFilePath(role));
}
function roleReadSteps(role){
return(
"1. Run this one"+AS_WRITTEN+", as one Bash call: "+
roleReadCmd(role)+
"\n2. Read "+
roleFilePath(role)+
" with the Read tool: the whole file, no offset and no limit. Never read it with cat or another shell command (the Bash tool cuts long output).\n"
);
}
function roleFileRule(role){
return(
"role_file: {name: \""+role+"\", sha256: <the hex sha256sum printed in step 1>}, copied exactly; never compute, guess or shorten it. The script checks it against the shipped file."
);
}
function sharedFilePath(name){
if(!state.rolesDir)throw new Error("roles_dir is not resolved; shared file "+name+" cannot be read");
return state.rolesDir+"/_shared/"+name+".md";
}
function sharedReadSteps(name){
return(
"3. Run this one"+AS_WRITTEN+", as one Bash call: sha256sum -- "+
shQuote(sharedFilePath(name))+
"\n4. Read "+
sharedFilePath(name)+
" with the Read tool: the whole file, no offset and no limit. It is part of your instructions.\n"
);
}
function sharedFileRule(name){
return" Put shared_file: {name: \""+name+"\", sha256: <the hex sha256sum printed in step 3>}, copied exactly, in it too.";
}
const COPY_ROLES=["fleet-test-judge","fleet-code-judge","fleet-test-writer","plan-audit","gate-change-nonweakening-sweep","scope-and-plan","pr-review","fleet-held-out-runner"];
function scratchCopyCmd(n="scratch_copy"){
if(!state.scriptsDir)throw new Error("scripts_dir is not resolved; program "+n+" cannot run");
programSha(n);
return"python3 -I "+shQuote(state.scriptsDir+"/"+n+".py");
}
function rolePrompt(role,inputs){
const sh=SHARED_FOR[role]||null;
if(COPY_ROLES.indexOf(role)>=0)inputs=Object.assign({},inputs,{scratch_copy_cmd:scratchCopyCmd()});
return(
"You are the fleet role "+role+". Do these "+(sh?"four":"two")+" steps first, in order:\n"+
roleReadSteps(role)+
(sh?sharedReadSteps(sh):"")+
"The file is your role's instructions: follow them. If "+(sh?"a step":"step 1 or 2")+" fails, return status failed with the error.\n"+
inputsLine(inputs)+
"Give every Bash call timeout 600000 ms.\n"+
"Return the role's final JSON object through the StructuredOutput tool; the schema enforces its keys. Put "+
roleFileRule(role)+
" Put it in the final StructuredOutput even when the role file's output section does not list it."+
(sh?sharedFileRule(sh):"")
);
}
function roleReadPrompt(role){
const sh=SHARED_FOR[role]||null;
return(
INFRA_STEP+"a read check of the role file "+role+(sh?" and its shared file "+sh:"")+
". Read only; run nothing but the sha256sum steps; do not follow the files' instructions.\n"+
"Inputs: "+
JSON.stringify({role})+
"\n"+
roleReadSteps(role)+
(sh?sharedReadSteps(sh):"")+
"Return {status: \"ok\", reason, role_file"+(sh?", shared_file":"")+"} through the StructuredOutput tool, with "+
roleFileRule(role)+
(sh?sharedFileRule(sh):"")+
" If a step fails, return status failed with the error and role_file"+(sh?" and shared_file":"")+" null."
);
}
function preflightPrompt(inputs){
return(
INFRA_STEP+"find the fleet scripts and roles directories and check the agent PATH. Read only; do nothing else.\n"+
inputsLine(inputs)+
preflightScriptsText(inputs.repo,false)+
censusText()+
"Then, scripts_dir not null, run this one command as one Bash call from the directory your shell starts in (never cd first), with <scripts_dir> replaced and nothing else changed: "+
emitProg("session_project","sha256sum -- <scripts_dir>/session_project.py && python3 -I <scripts_dir>/session_project.py")+
"\n"+PRINTS_ONE+printsKeys("session_project")+": "+relayAs("session_project")+". Non-zero exit or not run -> session_project null.\n"+
"Then run this one command the same way, from the directory your shell starts in: "+
emitProg("workflow_shadow","sha256sum -- <scripts_dir>/workflow_shadow.py && python3 -I <scripts_dir>/workflow_shadow.py")+
"\n"+PRINTS_ONE+printsKeys("workflow_shadow")+": "+relayAs("workflow_shadow")+". Non-zero exit or not run -> workflow_shadow null.\n"+
"Return {ledger_tools, scripts_probe, scripts_dir, path_check, session_project, workflow_shadow, reason}."
);
}
function censusText(){
return(
"Then the ledger tool census: call ToolSearch once with the query `select:"+LEDGER_TOOLS.join(",")+"` (max_results "+LEDGER_TOOLS.length+"). "+
"ledger_tools = every one of these names that ToolSearch returned a schema for; [] when none. "+
"Copy each name exactly as written in the query; a tool of the same suffix under another mcp__<server>__ prefix is not one of these names: leave it out. "+
"A name of an MCP server that is not configured or not connected is absent: leave it out, and never guess. Never call any of these tools.\n"
);
}
function preflightScriptsText(repo,after){
return(
(after?"Then find":"Find")+" the fleet scripts and roles directories ("+FLEET_VERSION+"): run this one"+AS_WRITTEN+", as one Bash call: "+
SCRIPTS_PROBE+
"\nscripts_probe = its output lines, every line in order, copied unchanged. "+
"When exactly one line starts with `hit=`, scripts_dir = the rest of that line; otherwise scripts_dir = null, path_check = null, and skip the next command. "+
"Then run this one command as one Bash call, with <scripts_dir> replaced by scripts_dir and nothing else changed: "+
emitProg("path_check","sha256sum -- <scripts_dir>/path_check.py && python3 -I <scripts_dir>/path_check.py "+shQuote(repo))+
"\n"+PRINTS_ONE+printsKeys("path_check")+": "+relayAs("path_check")+RECOMPUTES+". Non-zero exit -> path_check null and the stderr in reason.\n"
);
}
const EXCLUDE_LINES=[".claude/worktrees/",".claude/settings.local.json","__pycache__/",".pytest_cache/",".coverage",".hypothesis/"];
function workspacePrompt(inputs){
return(
INFRA_STEP+"mechanical git setup only. No code, no commits, no push. Never delete, reset or recreate an existing branch or worktree.\n"+
inputsLine(inputs)+
"Steps (use `git -C`):\n"+
"0. "+ghRun(inputs.gh_args)+
"   <gh> below = its repos[<its origin>].gh_cmd; origin or that gh_cmd null -> skip each <gh> command below and say so in reason.\n"+
"1. `git -C <repo> fetch origin --prune`, retry up to 3 times with backoff 5 15 45 (seconds): "+
RETRY_SHELL("git -C <repo> fetch origin --prune")+
" Still failing after the 3 retries -> failed with the last error.\n"+
"2. default_branch = `git -C <repo> symbolic-ref --short refs/remotes/origin/HEAD` without the `origin/` prefix; if that fails, `<gh> repo view --json defaultBranchRef -q .defaultBranchRef.name` run in <repo>.\n"+
"3. Keep fleet files and test caches out of git status (a judge's test run must not leave untracked noise; never edit a tracked .gitignore). Run this one"+AS_WRITTEN+", as one Bash call: "+
progCmd("exclude_add",[inputs.repo].concat(EXCLUDE_LINES))+
"\n   "+PRINTS_ONE+printsKeys("exclude_add")+": "+relayAs("exclude")+RECOMPUTES+". Non-zero exit -> exclude null and the stderr in reason; go on.\n"+
"4. Branch state: `<gh> pr list --head <branch> --state all --json number,state` in <repo>. MERGED or CLOSED -> status needs_human.\n"+
"5. main_worktree: if it exists and `git -C <main_worktree> branch --show-current` equals <branch>, reuse it (created=false). If the path exists otherwise -> needs_human. If absent: local branch <branch> exists -> `git -C <repo> -c core.hooksPath=/dev/null worktree add <main_worktree> <branch>`; else remote branch exists (`git -C <repo> ls-remote --exit-code --heads origin <branch>`: exit code 0 = exists, exit code 2 = absent; any other exit code is a network/auth error -> retry with the same 5 15 45 backoff, and still erroring after the 3 retries -> failed; never treat an error as absent) -> `git -C <repo> -c core.hooksPath=/dev/null worktree add -b <branch> <main_worktree> origin/<branch>`; else `git -C <repo> -c core.hooksPath=/dev/null worktree add --no-track -b <branch> <main_worktree> origin/<default_branch>` (created=true).\n"+
(inputs.ff_reused?"   A reused or added existing branch (not created=true): when `git -C <main_worktree> merge-base --is-ancestor HEAD origin/<default_branch>` exits 0 and `git -C <main_worktree> status --porcelain` is empty, run `git -C <main_worktree> -c core.hooksPath=/dev/null merge --ff-only origin/<default_branch>`. fast_forwarded = true when that merge moved HEAD, else false.\n":"")+
"6. If `<main_worktree>/.claude/settings.local.json` is absent or its content differs from `settings_local_json`, write it with exactly the content of `settings_local_json`. Then `git -C <main_worktree> status --porcelain` must be empty; if not -> needs_human with the listed paths."+
(inputs.frozen_resume?" Exception (frozen_resume is true): the uncommitted paths of a frozen build are expected; list them in reason and go on (the workflow checks the worktree tree itself). Never stash, reset, clean or change them.":"")+
"\n"+
"7. `mkdir -p <scratch_dir>`.\n"+
"8. base_ref = `git -C <main_worktree> merge-base HEAD origin/<default_branch>`.\n"+
"9. remote_slug = <owner>/<name> parsed from `git -C <repo> remote get-url origin`. remote_host = the host part of `git -C <repo> config --get remote.origin.url` (the configured URL, before any insteadOf rewrite; for an ssh alias such as `github-personal:o/r.git`, the alias).\n"+
"10. Run this one"+AS_WRITTEN+", as one Bash call:\n"+
progCmd("remote_url",[inputs.repo])+
"\n"+PRINTS_ONE+printsKeys("remote_url")+": "+relayAs("remote_url_check")+RECOMPUTES+". Non-zero exit -> remote_url_check null.\n"+
"Return {status, reason, default_branch, base_ref, remote_slug, remote_host, remote_url_check, gh_check, exclude, created"+(inputs.ff_reused?", fast_forwarded":"")+"}."
);
}
function hasherPrompt(inputs){
const hid=inputs.base_tree?"hasher:base":"hasher";
const beat=state.mode==="build"&&state.lock?state.lock.a.slice(1,3):[];
const tf=state.mode==="build"?{tests:inputs.test_files,runner_config:state.rc||null}:inputs.test_files;
const cmd=progCmd("hasher",[inputs.worktree,JSON.stringify(tf),inputs.base_tree||"",inputs.scratch_dir,inputs.own_refs?JSON.stringify(inputs.own_refs):""].concat(beat));
const rules=
"runner-config files hashed whole: "+
RUNNER_CONFIG_FILES.join(", ")+
". Symlinks: "+
SYMLINK_RULE+
". Ignore-rule files hashed whole: "+
IGNORE_RULE_FILES.join(", ")+
". Walk skips: "+
WALK_SKIP_DIRS.join(", ")+
", .claude/worktrees, and these cache dirs when git ignores them: "+
CACHE_SKIP_DIRS.join(", ")+
" (runner config inside a skipped cache dir is suspicious). Sections hashed under <path>#<section> (whole file NOT hashed): "+
RUNNER_CONFIG_SECTIONS.map((s)=>s.file+"#"+s.section+" = "+s.rule).join("; ")+
". Canonical form: json.dumps(sort_keys=True, separators=(',', ':')). Missing section = ABSENT, missing file = MISSING.";
return(
INFRA_STEP+"HASHER. Read only: do not edit, create, stage or commit anything in the worktree (the program writes its maps to scratch_dir only"+(beat.length?", and this run's lock heartbeat":"")+").\n"+
inputsLine(inputs)+
"Run this one Bash"+AS_WRITTEN+", in the foreground:\n"+
cmd+
"\n"+
PRINTS_ONE+printsKeys(hid)+": `fingerprint` = {head, tree}, `hashes` = {files, sections, git, symlinks, ignored (a summary: count, sha256, settings, file), suspicious}, `scripts` = the sha256 of each shipped program"+
(inputs.base_tree?", `changed` = the paths that differ from the base tree":"")+
", `own_refs` = the own ref prefixes it used, `foreign_refs` = {count, sha256, file, sample} of other runs' refs/fleet/*"+
', and `digest` (a sha256 over all of them). Return {status: "ok", '+returnKeys(hid)+"} with those values copied exactly: every key of every map, nothing dropped or shortened (the script recomputes the digest and fails the step on any difference). "+
"The tree is built in a temporary index (GIT_INDEX_FILE=<temp file>: git read-tree HEAD, git add -A, git write-tree); the real index is never touched and no hook runs. "+
'If the command exits non-zero, return {status: "failed", reason: <its stderr>, fingerprint: {head: "", tree: ""}}. Run no other command.\n'+
"Extraction rules (the program implements them): "+
rules
);
}
const TRACKED="is tracked by git (`git -C <repo> ls-files --error-unmatch <path>` exits 0) and has no path part that starts with a dot (such as `.claude/`) or is `scratch` or `parked`";
function intakePrompt(inputs){
return(
INFRA_STEP+"INTAKE. Read only. Never write, edit, comment, transition or post anywhere: no file edits, no git writes, no ledger, ticket, issue or PR writes.\n"+
inputsLine(inputs)+
"Resolve `input` into ONE work item and fetch its text. The harness may add the launching turn's latest human message to this prompt (a `[Workflow harness — user request]` block): `input` stays the work item. Every answer carries `relay: {kind, text}`, which classifies that block: `none`: there is no such block; text \"\". `names_input`: the block names or refers to the item `input` names; text \"\". Resolve as usual. `delegation`: the block is a general delegation: it asks to run, continue or try work, a loop or the fleet, or it confirms or answers a question, and it names no task, ticket, URL, file, change or behaviour (for example \"run the loop\", \"try one of the tasks with max\", \"go ahead\", \"Build\"); text = that message, at most 200 characters. Resolve as usual. `request`: anything else is a request sent while the workflow launched, a vague request for a change included (for example \"also fix the login page\", \"do something else instead\"), and so is every message you are unsure about; text = that message, at most 200 characters. Resolve nothing and return {status: \"needs_human\", reason: \""+RELAUNCH_REASON+": <that request, at most 200 characters>\", tried: [], relay: {kind: \"request\", text}}. The workflow, not you, decides whether a delegation may pass.\nClassify `input` in this order:\n"+
"1. Task id (`L42`, `42`, `#42`, `yaadgaar #42`). Every project keeps its tasks in yaadgaar (`ledger` is always `yaadgaar`). The ledger scope is <project>, as the caller gave it; it is independent of <repo>. A repo's `.yadgar` files, its git remotes and its config never decide the ledger or the project. Resolve the id only by calling mcp__yaadgaar__read_task, and take its answer as the truth. Record EVERY ledger tool call in `tried`: {ledger, project, call (the tool and its arguments), error (the tool's error text, exactly; null when it returned the task)}. `ledger_tools` is the preflight census of the ledger tools, advisory only: it can miss a tool, so load the ledger tool via ToolSearch even when it is not listed. Only when ToolSearch finds no such tool, record {ledger, project, call: <the tool name>, error \"absent\"} and call nothing -> needs_human with reason \""+NO_LEDGER_REASON+"\".\n"+
"   `42`, `#42` and `yaadgaar #42` are yaadgaar task 42; never map them to L<N>. An `L42` input -> needs_human: it is a legacy yadgar ledger id, and its migrated yaadgaar task carries the title prefix `L42: `; ask for that task's yaadgaar number. Load mcp__yaadgaar__read_task via ToolSearch and call it with number=<the number>. The yaadgaar client is bound to the session's project and takes no project argument; never check or guess which project it is bound to. A refusal or no task -> needs_human. kind yaadgaar; ref = the number; id = the `id` (URN) of the answer, copied exactly; project = the project the answer names (a non-empty `project_id` or `project` field), copied exactly, else null (read_task names none for the client's own project). An answer that names a project other than <project> -> needs_human naming both.\n"+
"   Never advise creating, editing or changing a repo's `.yadgar` file, project id or origin: the ledger scope is <project>, not the repo.\n"+
"   body = the title, status and full body. If the task names a plan path that "+TRACKED+", also set plan_path and add a `plan` source for it.\n"+
"2. Jira key (`ABC-123`): kind jira. Load the Atlassian MCP tools via ToolSearch: getAccessibleAtlassianResources for the cloudId, then getJiraIssue(issueIdOrKey, responseContentFormat=\"markdown\"). Tools absent -> needs_human. ref = the key; url = the browse URL; body = summary + description.\n"+
"3. GitHub issue or PR URL (`https://github.com/<o>/<r>/issues/<n>` or `/pull/<n>`): kind github. "+
("gh_cmd"in inputs?"`<gh_cmd> issue view <url> --json title,body,url` (or `pr view`), with exactly <gh_cmd>, the command the workflow checked for <o>/<r>; gh_cmd null -> needs_human. ":"The workflow found no GitHub issue or PR URL in `input` -> needs_human. ")+
"ref = `<o>/<r>#<n>`.\n"+
"4. Codeberg issue or PR URL (`https://codeberg.org/<o>/<r>/issues/<n>` or `/pulls/<n>`): kind codeberg. `curl -sf https://codeberg.org/api/v1/repos/<o>/<r>/issues/<n>`. ref = `<o>/<r>#<n>`.\n"+
"5. A path to a `.md` file that "+TRACKED+": kind plan. ref and plan_path = the path relative to <repo>; body = the file text.\n"+
"6. Anything else: kind text; ref = \"text\"; body = `input` verbatim.\n"+
"Repo (brief.repo is the ABSOLUTE path of the local checkout to work in):\n"+
"- text, plan, yaadgaar: <repo>.\n"+
"- github or codeberg: the item's own repo. If `git -C <repo> remote get-url origin` names it -> <repo>. Else look for exactly one sibling checkout (`dirname <repo>`/*) whose origin names it; none or several -> needs_human.\n"+
"- jira: the ticket must name exactly one repo (in its text, components or links); none or several -> needs_human listing what you found. Map that repo to a checkout as for github.\n"+
"Any ambiguity (several matching tickets, an unclear id, several repos, a reference you cannot read) -> status needs_human with the candidates in reason. Do not guess.\n"+
"brief.title: the item's title; for free text, a short title (at most 8 words) that names the change. brief.description: one paragraph that states the requested change.\n"+
"Return {status, reason, tried, relay: {kind, text}, brief: {title, description, sources: [{kind, ref, url, body, id, project}], repo, plan_path}}. tried is [] when no ledger tool was called. id and project are null except on a yaadgaar source. plan_path is null when no plan was ingested."
);
}
const RUNTIME_DOCS_CMD=(inputs)=>
progCmd("runtime_docs",[inputs.main_worktree,inputs.default_branch])+"\n"+PRINTS_ONE+printsKeys("runtime_docs")+": "+relayAs("runtime_docs")+FAIL_STDERR;
function branchScanPrompt(inputs){
return(
INFRA_STEP+"list the commits the fleet branch carries"+READ_ONLY_NO+"reset, no push.\n"+
inputsLine(inputs)+
RUN_ONLY+
progCmd("branch_scan",[inputs.main_worktree,inputs.default_branch,inputs.task_id,JSON.stringify(SOURCE_KINDS)])+
"\n"+
PRINTS_ONE+printsKeys("branch_scan")+' (names, hashes and checks only; no message text). Copy those values exactly: every entry in order, nothing dropped or shortened (the script recomputes the digest and fails the step on any difference). '+EXIT_STDERR+'.\n'+
"Then run this one"+AS_WRITTEN+":\n"+
progCmd("test_db_decl",[inputs.main_worktree,inputs.default_branch])+
"\n"+PRINTS_ONE+printsKeys("test_db_decl")+": "+relayAs("test_db")+FAIL_STDERR+
"Then run this one"+AS_WRITTEN+":\n"+RUNTIME_DOCS_CMD(inputs)+
'Return {status: "ok", reason, '+returnKeys("branch_scan")+', test_db, runtime_docs}.'
);
}
function stagePlanPrompt(inputs){
return(
INFRA_STEP+"hash the plan doc. No edits, no staging, no commit, no push.\n"+
inputsLine(inputs)+
"1. "+
planWorktreeSteps(inputs)+
"3. Run this one"+AS_WRITTEN+" (it hashes the worktree file):\n"+
planHashCmd(inputs.worktree,"",inputs.plan_path,"sections")+
"\n"+
PRINTS_ONE+printsKeys("plan_hash:sections")+": "+relayAs("plan_hash")+", every text byte for byte"+FAIL_STDERR+
"Return {status, reason, plan_hash}."
);
}
function parkPlanPrompt(inputs,findings){
return(
INFRA_STEP+"move this run's draft plan doc out of the worktree. Run only the commands given in the steps below, each as its own Bash call, exactly as written: no other command (no git, cp, mv or rm of your own), and never join commands with &&, ; or if.\n"+
inputsLine(inputs)+
"1. Run this one"+AS_WRITTEN+":\n"+
progCmd("parked",["park",inputs.worktree,inputs.plan_path,inputs.scratch,inputs.run])+
"\n"+PRINTS_ONE+printsKeys("parked:park")+": "+relayAs("park")+RECOMPUTES+". Non-zero exit -> park null and the stderr in reason.\n"+
(findings
?(findings.written
?"2. Write this run's findings: they are already in base64 chunk files under "+findings.chunk_dir+" (earlier steps wrote them); the program checks every chunk and writes "+findings.scratch+"/parked/"+findings.run+"/findings.json. Write, change or delete no file yourself. Run this"+AS_WRITTEN+":\n"+
progCmd("parked",["write",findings.scratch,findings.run,findings.chunk_dir,String(findings.c.chunks.length),findings.c.expected,JSON.stringify(findings.c.shas)])+
"\nExit 3 (bad chunks) or any other non-zero exit: findings_write null.\n"
:"2. Write this run's findings (4.0.0): they travel as base64 chunks you write to files under "+findings.chunk_dir+"; the program checks every chunk and writes "+findings.scratch+"/parked/"+findings.run+"/findings.json. Write no other file.\n"+
chunkSteps(findings.chunk_dir,findings.c,progCmd("parked",["write",findings.scratch,findings.run,findings.chunk_dir,String(findings.c.chunks.length),findings.c.expected,JSON.stringify(findings.c.shas)])))+
"On success it prints one JSON object "+printsKeys("parked:write")+": "+relayAs("findings_write")+". A failure here does not undo step 1: return findings_write null.\n"
:"")+
"Return {status, reason, park"+(findings?", findings_write":"")+"}."
);
}
function loadParkedPrompt(inputs){
const pt="part"in inputs;
const id=pt?"parked:part":"parked:read";
return(
INFRA_STEP+"read the parked draft plan of an earlier stopped run"+(pt?" (part "+inputs.part+")":"")+". READ ONLY: no edits, no moves, no commits"+ONE_CMD+".\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("parked",pt?["read-part",inputs.scratch,inputs.run,String(inputs.part)]:["read",inputs.scratch,inputs.plan_tip_time===null?"null":String(inputs.plan_tip_time)])+
"\n"+
PRINTS_ONE+printsKeys(id)+'. Return {status: "ok", reason, '+returnKeys(id)+'} with those values copied exactly'+(pt?": every chunk in full and in order, byte for byte; NEVER shorten, summarise, merge or drop a chunk (the script checks the joined chunks against the sha256)":RECOMPUTES)+'. '+EXIT_STDERR+'.'
);
}
const PARKED_UNREADABLE="parked prior unreadable (fail closed)";
async function loadParked(scratch,tip){
const label="infra:load-parked";
const ignore=(why)=>{
gate("parked draft ignored ("+why+")");
return{run:null,priorDraft:null,priorRound:null,unreadable:why};
};
const args=[scratch,tip===null?"null":String(tip)];
const opts={schema:INFRA_SCHEMA,agentType:JUDGE_AGENT,phase:"Workspace"};
let r=null;
try{
r=await softDispatch(label,loadParkedPrompt({scratch,plan_tip_time:tip}),Object.assign({digest:"parked:read",args},opts));
}catch(e){
if(e instanceof Stop)throw e;
return ignore("the read step crashed");
}
if(!r||r.status!=="ok")return ignore(label+" returned "+(r?r.status:"nothing"));
const pp=programProblem(r,"parked");
if(pp)return ignore(pp);
if(!relayDigestOk(r,progKeys("parked:read"),"parked"))return ignore("the relay"+NOT_DIGEST);
if(canonical(r.args)!==canonical(args))return ignore(OTHER_ARGS);
const k=r.parked;
if(k===null){
gate("no parked draft newer than the last plan commit");
return null;
}
const n=k&&k.part_count;
if(!k||typeof k!=="object"||typeof k.run!=="string"||!NONCE_RE.test(k.run)||typeof k.payload_sha256!=="string"||!SHA256_RE.test(k.payload_sha256)||!Number.isInteger(n)||n<1||n>MAX_REF_PARTS)
return ignore("unusable shape");
if(k.plan_path!==null&&(typeof k.plan_path!=="string"||planPathProblem(k.plan_path)))return ignore("plan_path "+JSON.stringify(k.plan_path));
const one=async(lbl,i)=>{
const x=await softDispatch(lbl,loadParkedPrompt({scratch,run:k.run,part:i}),opts);
return x&&x.status==="ok"&&!programProblem(x,"parked")&&canonical(x.args)===canonical([scratch,k.run,String(i)])?x:null;
};
const{partOk,readParts}=partReader({prefix:label,what:"the parked draft parts",load:one,checked:(x)=>x,soft:one,softCap:true});
let p0=await one(label+":p0",0);
if(!partOk(p0,0,n)){
gate(label+":p0: unusable; reading once more");
p0=await one(label+":p0:retry",0);
}
const got=partOk(p0,0,n)?await readParts(p0,""):{content:null};
if(got.content===null||sha256Hex(got.content)!==k.payload_sha256)return ignore("the relayed parts do not join to payload_sha256");
let pl=null;
try{
pl=JSON.parse(got.content);
}catch(e){
pl=null;
}
const sn=(x)=>x===null||typeof x==="string";
if(!pl||typeof pl!=="object"||!sn(pl.draft)||!sn(pl.findings))return ignore("unusable payload");
const out={run:k.run,priorDraft:null,priorRound:null};
if(pl.draft){
if(typeof k.plan_path!=="string")return ignore("plan_path null");
out.priorDraft={run:k.run,plan_path:normPath(k.plan_path),text:pl.draft};
}
if(pl.findings){
let f=null;
try{
f=JSON.parse(pl.findings);
}catch(e){
f=null;
}
if(!f||typeof f!=="object"||Array.isArray(f)||!Array.isArray(f.rounds)){
out.unreadable="findings of run "+k.run+" unparseable";
gate("parked findings ignored ("+out.unreadable+")");
}
if(f&&typeof f==="object")Object.assign(out,{round:Number.isInteger(f.round)&&f.round>0?Math.min(f.round,MAX_AUDIT_ROUNDS):0,fp:/^[0-9a-f]{16}$/.test(f.fp)?f.fp:null,src:f.src,ckpt:typeof f.ckpt==="string"?f.ckpt:null});
const rounds=f&&typeof f==="object"&&Array.isArray(f.rounds)?f.rounds.filter((x)=>x&&typeof x==="object"&&!Array.isArray(x)):[];
if(rounds.length){
const crit=(c)=>(Array.isArray(c)?c.filter((x)=>x&&typeof x==="object").map((x)=>({id:String(x.id||""),text:String(x.text||"")})):[]);
const r0=rounds.find((x)=>x.round===0);
out.priorRound={
reason:"parked run "+k.run+": "+(typeof f.reason==="string"?f.reason:"stopped"),
findings:rounds.reduce((a,x)=>a.concat((Array.isArray(x.findings)?x.findings:[]).filter((y)=>y&&typeof y==="object").map((y)=>Object.assign({},y,{round:x.round}))),[]),
symbols:(Array.isArray(f.symbols)?f.symbols:[]).filter((x)=>typeof x==="string"&&SYMBOL_RE.test(x)),
changed_symbols:null,
round0:r0?{change_kind:CHANGE_KINDS.indexOf(r0.change_kind)>=0?r0.change_kind:null,new_behaviour:typeof r0.new_behaviour==="boolean"?r0.new_behaviour:null,criteria:crit(r0.criteria)}:null,
criteria_by_round:rounds.map((x)=>crit(x.criteria)),
relaxed:[],
};
}
}
gate("parked draft of run "+k.run+" loaded"+(out.priorDraft?" ("+out.priorDraft.plan_path+")":"")+(out.priorRound?", "+out.priorRound.findings.length+" finding(s)":"")+": planner inputs only");
return out.priorDraft||out.priorRound||out.unreadable?out:null;
}
const FIX_RUN_TIMEOUT=180;
function strsOf(v){
return Array.isArray(v)&&v.every((s)=>typeof s==="string");
}
function formatPlanPrompt(inputs){
return(
INFRA_STEP+"run the repo's pre-commit hooks on the plan doc ONLY, so the later plan commit has nothing left to rewrite. Change no other path. No staging, no commit, no push. Never bypass or skip a hook, never edit a hook or its config, never edit the plan by hand.\n"+
inputsLine(inputs)+
"1. "+RUN_600S+
progCmd("format_files",[inputs.worktree,JSON.stringify({mode:"plan",paths:[inputs.plan_path]}),"[]",inputs.scratch_dir,String(FIX_RUN_TIMEOUT)])+
"\n   "+PRINTS_ONE+printsKeys("format_files")+": "+relayAs("format")+" (the script recomputes the digest and reads the hook result). "+EXIT_STDERR+".\n"+
"2. changed_paths = the paths of `git -C <worktree> status --porcelain --untracked-files=all` (the plan doc itself is expected there).\n"+
"3. Run this one"+AS_WRITTEN+" (it reads the plan doc, never changes it):\n"+
progCmd("plan_dsn",[inputs.worktree,inputs.plan_path])+
"\n"+
PRINTS_ONE+printsKeys("plan_dsn")+": "+relayAs("dsn_check")+FAIL_STDERR+
"Return {status, reason, format, changed_paths, dsn_check}."
);
}
const CHUNKS_PER_WRITER=8;
function planChunksPrompt(inputs,c,ids,what){
return(
INFRA_STEP+"write some chunks of "+(what||"the sealed plan ref")+" to scratch files with the Write tool. Write no other file. No git, no Bash command, no ledger, ticket or comment writes, no push.\n"+
inputsLine(Object.assign({},inputs,{chunks:ids}))+
"1. "+CHUNK_WRITE(inputs.chunk_dir)+"\n"+
'Return {status: "ok", reason, written: [<i>, ...]}: the chunk numbers you wrote. A later step checks every file against its sha256 and sends a bad one to a fresh writer.\n'+
"The "+ids.length+" chunk(s) ("+c.size+" characters each at most):\n"+
ids.map((i)=>"chunk "+i+" sha256 "+c.shas[i].sha256+":\n"+c.chunks[i]+"\n").join("")
);
}
function commitPlanPrompt(inputs,c){
return(
INFRA_STEP+"seal the plan doc LOCALLY: the program writes a plan commit that is on no branch (parent <plan_base>), records the sealed plan ref as a local git object and moves the plan doc out of the worktree. Never git add, commit, checkout or reset yourself. Never push. No ledger, ticket or comment writes.\n"+
inputsLine(inputs)+
"1. "+
planWorktreeSteps(inputs)+
"3. Write the plan ref: its tag message is already in base64 chunk files under <chunk_dir> (earlier steps wrote them); the program checks every chunk against its sha256 (no hook runs, the branch and its index are not touched). Write, change or delete no file yourself. Run this"+AS_WRITTEN+":\n"+
progCmd("plan_ref_write",[inputs.worktree,inputs.task_id,inputs.plan_base,inputs.plan_path,inputs.chunk_dir,String(c.chunks.length),c.expected,JSON.stringify(c.shas)])+
"\n"+
"On success it prints one JSON object "+printsKeys("plan_ref_write")+": copy every value unchanged and add `file_sha256`"+RECOMPUTES+".\n"+
'   Exit 3 prints {"bad_chunks": [<i>, ...]}: the files of those chunks do not hash to their sha256 and nothing was written. Then return {status: "failed", reason: "bad chunks", bad_chunks: <that list, exactly>} at once and do nothing else. Any other non-zero exit -> failed with its stderr.\n'+
(inputs.retire
?"4. Housekeeping (4.0.0): run this one"+AS_WRITTEN+": "+progCmd("parked",["retire",inputs.retire.dir,inputs.retire.used])+"\n   "+PRINTS_ONE+printsKeys("parked:retire")+": "+relayAs("retire")+". A non-zero exit here changes nothing above and does not fail the step: retire null.\n"
:"")+
"Return {status, reason, "+returnKeys("plan_ref_write")+(inputs.retire?", retire":"")+"}. The script verifies the commit and the ref in a separate read-only step."
);
}
async function writeChunksParallel(prefix,chunkDir,c,ids,phaseName,round,what,soft){
const groups=[];
for(let i=0;i<ids.length;i+=CHUNKS_PER_WRITER)groups.push(ids.slice(i,i+CHUNKS_PER_WRITER));
if(!soft&&!tailWriter(prefix))reserve(groups.length,"the "+what+" chunk writers");
const res=await parallel(groups.map((g,b)=>()=>softDispatch(prefix+":r"+round+"w"+b,planChunksPrompt({chunk_dir:chunkDir},c,g,what==="plan ref"?null:"the "+what),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:phaseName})));
res.forEach((w,b)=>{
if(!w||w.status!=="ok")gate(prefix+":r"+round+"w"+b+" returned "+(w?w.status+": "+(w.reason||"no reason"):"no result")+"; the program step checks every chunk file");
});
}
async function chunkRounds(label,prefix,chunkDir,c,phaseName,step,what,none,stopGate){
for(let round=0;;round++){
const lbl=label+(round?":rewrite-"+round:"");
const r=await step(lbl,round);
const bad=r&&Array.isArray(r.bad_chunks)&&r.bad_chunks.length?r.bad_chunks:null;
if(!bad)return r;
if(r.status!=="failed")
halt("s","failed",lbl+": the relay has status "+r.status+" and bad_chunks "+JSON.stringify(bad)+" (status ok and bad_chunks cannot both be true); no rewrite runs, and the "+what+" may already be written",stopGate);
if(!bad.every((i)=>Number.isInteger(i)&&i>=0&&i<c.chunks.length))
halt("s","failed",lbl+": the relayed bad_chunks "+JSON.stringify(bad)+" are not chunk numbers of the "+what+" (0.."+(c.chunks.length-1)+")",stopGate);
const ids=bad.filter((i,k)=>bad.indexOf(i)===k).sort((a,b)=>a-b);
if(round>=MAX_CHUNK_RETRIES)halt("s","failed",lbl+": chunk(s) "+ids.join(", ")+" still do not match their sha256 after "+MAX_CHUNK_RETRIES+" rewrite rounds; "+none,stopGate);
gate(lbl+": chunk(s) "+ids.join(", ")+" do not match their sha256; each goes to a fresh writer (round "+(round+1)+") on "+relayModel(prefix+":r"+(round+1)+"w0"));
await writeChunksParallel(prefix,chunkDir,c,ids,phaseName,round+1,what);
}
}
function verifyPlanCommitPrompt(inputs){
return(
INFRA_STEP+"VERIFY the plan commit and the plan ref"+READ_ONLY_NO+"reset, no push; run nothing but the three commands below.\n"+
inputsLine(inputs)+
"1. Run this"+AS_WRITTEN+":\n"+
progCmd("plan_files",[inputs.worktree,inputs.plan_commit])+
"\n"+
PRINTS_ONE+printsKeys("plan_files")+": "+relayAs("plan_files")+", every path in order"+RECOMPUTES+". Never list the files with git yourself.\n"+
"2. Run this"+AS_WRITTEN+":\n"+
planHashCmd(inputs.worktree,inputs.plan_commit,inputs.plan_path,"sections")+
"\n"+
PRINTS_ONE+printsKeys("plan_hash:sections")+": "+relayAs("plan_hash")+", every text byte for byte.\n"+
"3. Run this"+AS_WRITTEN+":\n"+
planRefsCmd(inputs.worktree,inputs.task_id,"meta")+
"\n"+
PRINTS_ONE+printsKeys("plan_ref")+" (names, targets and hashes; no message text): "+relayAs("plan_ref")+", byte for byte.\n"+
"Any non-zero exit -> failed with its stderr.\n"+
'Return {status: "ok", reason, plan_files, plan_hash, plan_ref}.'
);
}
const GH_CMDS=["gh","gh-personal"];
function ghPick(tried){
const t=(tried||[]).find((x)=>x.push===true)||(tried||[]).find((x)=>x.push===false);
return{gh_cmd:t?t.cmd:null,push:!!t&&t.push===true};
}
function ghCheckProblem(gc,args){
if(!gc||typeof gc!=="object"||!gc.repos||typeof gc.repos!=="object"||Array.isArray(gc.repos))return"no gh_check";
if(!relayDigestOk(gc,progKeys("gh_identity"),"gh_identity"))return programProblem(gc,"gh_identity")||"the relay"+NOT_DIGEST;
if(canonical(gc.args)!==canonical(args))return OTHER_ARGS+" ("+JSON.stringify(gc.args===undefined?null:gc.args)+")";
for(const[k,e]of Object.entries(gc.repos)){
const tr=e&&Array.isArray(e.tried)?e.tried:null;
const want=tr&&tr[0]&&tr[0].push===true?GH_CMDS.slice(0,1):GH_CMDS;
if(!tr||canonical(tr.map((x)=>x&&x.cmd))!==canonical(want)||canonical(ghPick(tr))!==canonical({gh_cmd:e.gh_cmd,push:e.push}))
return"repo "+k+": gh_cmd and push are not the pick of its tried list";
}
for(const x of args.slice(1).concat(gc.origin===null?[]:[gc.origin]))if(!gc.repos[x])return"no answer for "+x;
return null;
}
function ghRun(args,how){
return(
RUN_600S+progCmd("gh_identity",args)+
"\n"+PRINTS_ONE+printsKeys("gh_identity")+": "+(how||relayAs("gh_check"))+". Never pick a GitHub command yourself (never compare logins with owners): use the gh_cmd it names for that repo.\n"
);
}
function ghUrlSlug(raw){
const m=/^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+)\/(?:issues|pull)\/[0-9]+\/?$/.exec(String(raw||"").trim());
return m&&!/\.git$/.test(m[1])?m[1]:null;
}
async function intakeGh(raw,sfx,phaseName){
const slug=ghUrlSlug(raw);
if(!slug)return{};
await ghEnsure([slug],"infra:gh-identity:"+sfx,phaseName,false);
return{gh_cmd:ghFor(slug).gh_cmd};
}
function ghIdentityPrompt(inputs){
return"Infra step of the fleet workflow: check which GitHub command can read and push each repo. Read only; run nothing else.\nInputs: "+JSON.stringify(inputs)+"\n"+ghRun(inputs.args,"copy every value unchanged"+RECOMPUTES+"; non-zero exit -> failed with its stderr")+"Return {status, reason, "+returnKeys("gh_identity")+"}.";
}
async function ghEnsure(slugs,label,phaseName,soft){
const todo=slugs.filter((x,i)=>slugs.indexOf(x)===i&&!ghFor(x));
if(todo.length){
const args=["-"].concat(todo);
const opts={schema:INFRA_SCHEMA,agentType:JUDGE_AGENT,phase:phaseName,digest:"gh_identity",args};
const r=soft?await softDispatch(label,ghIdentityPrompt({args}),opts):await infra(label,ghIdentityPrompt({args}),phaseName,JUDGE_AGENT,"gh_identity",args);
const gp=r&&r.status==="ok"?ghCheckProblem(r,args):"the step returned "+(r?r.status+": "+(r.reason||"no reason"):"no result");
if(gp&&!soft)halt("s","failed",label+": gh check unusable: "+gp,"contract");
if(gp)gate(label+": gh check unusable: "+gp);
else{
state.gh=state.gh||{origin:null,repos:{}};
state.gh.repos=Object.assign({},state.gh.repos,r.repos);
for(const x of todo)gate(label+": GitHub command for "+x+": "+(ghFor(x)&&ghFor(x).gh_cmd||"none")+"; tried "+ghTried(x));
}
}
return slugs.filter((x)=>ghFor(x));
}
function ghFor(slug){
return(state.gh&&state.gh.repos&&state.gh.repos[slug])||null;
}
function ghNoPush(slug){
const t=ghFor(slug)?ghFor(slug).tried.filter((x)=>x.installed):[];
return t.length>0&&t.every((x)=>x.push===false);
}
function noPushText(slug){
return"no GitHub command with push access to "+slug+" ("+ghTried(slug)+"); authorise gh or gh-personal for it, then "+SAME_PLAN_REF;
}
function ghTried(slug){
const g=ghFor(slug);
const w=(t)=>(t.push===null&&(t.exit_code!==undefined||t.stderr)?" [exit "+JSON.stringify(t.exit_code===undefined?null:t.exit_code)+": "+String(t.stderr||"").slice(0,200)+"]":"");
return g?g.tried.map((t)=>t.cmd+"="+(t.installed?JSON.stringify(t.push)+w(t):"not installed")).join(", "):"no gh check";
}
function callersPrompt(inputs){
return(
INFRA_STEP+"list every occurrence of the changed symbols"+READ_ONLY_NO+"fetch, no push"+ONE_CMD+".\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("callers",[inputs.worktree,inputs.plan_path,JSON.stringify(inputs.symbols),String(inputs.cap),JSON.stringify(inputs.runtime_docs)])+
"\n"+
PRINTS_ONE+printsKeys("callers")+'. Return {status: "ok", reason, '+returnKeys("callers")+'} with those values copied exactly: every key, every list entry in order, nothing dropped or shortened (the script recomputes the digest and fails the step on any difference). '+
'If the command exits non-zero, return {status: "failed", reason: <its stderr>}.'
);
}
function callersFilePrompt(inputs){
return(
INFRA_STEP+"write the occurrences of the changed symbols to a file in the run scratch and relay its summary. Read only in the worktree: no edits, no commits, no checkout, no fetch, no push; the program writes only under the scratch dir"+ONE_CMD+".\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("callers",["file",inputs.worktree,inputs.plan_path,JSON.stringify(inputs.symbols),String(inputs.cap),inputs.scratch_dir,JSON.stringify(inputs.runtime_docs)])+
"\n"+
PRINTS_ONE+printsKeys("callers:file")+'. Return {status: "ok", reason, '+returnKeys("callers:file")+'} with those values copied exactly: every key and every value, nothing dropped or shortened (the script recomputes the digest and fails the step on any difference). '+
'If the command exits non-zero, return {status: "failed", reason: <its stderr>}.'
);
}
function callersReadPrompt(inputs){
return(
INFRA_STEP+"read one page of the occurrences file of the caller check"+READ_ONLY_NO+"fetch, no push"+ONE_CMD+".\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("callers",["read",inputs.file,inputs.part,JSON.stringify(inputs.symbols),String(inputs.page)])+
"\n"+
PRINTS_ONE+printsKeys("callers:read")+'. Return {status: "ok", reason, '+returnKeys("callers:read")+'} with those values copied exactly: every key, every list entry in order, nothing dropped or shortened (the script recomputes the digest and fails the step on any difference). '+
'If the command exits non-zero, return {status: "failed", reason: <its stderr>}.'
);
}
function replanWorktreePrompt(inputs){
return(
INFRA_STEP+"create a throwaway worktree for a re-plan. No edits in any other worktree. Never push.\n"+
inputsLine(inputs)+
"1. If <worktree> exists: reuse it only when `git -C <worktree> rev-parse HEAD` equals <plan_commit>, it is on a detached HEAD and `git -C <worktree> status --porcelain` is empty; else needs_human.\n"+
"2. Else `git -C <main_worktree> -c core.hooksPath=/dev/null worktree add --detach <worktree> <plan_commit>`, then write `<worktree>/.claude/settings.local.json` with exactly `settings_local_json`.\n"+
"3. head = `git -C <worktree> rev-parse HEAD`.\n"+
"Return {status, reason, head}."
);
}
function replanResetPrompt(inputs){
return(
INFRA_STEP+"move the fleet branch to the re-approved plan. This is the ONLY step that may reset a branch or clean the worktree, and only as written here. Never push, never delete a branch, never `git commit`.\n"+
inputsLine(inputs)+
"1. `git -C <main_worktree> branch --show-current` must equal <branch> and `git -C <main_worktree> rev-parse HEAD` must equal <expected_head>; else needs_human. The tests and code are uncommitted: the worktree tree, the output of this command run exactly as written, must equal <expected_tree>; else needs_human:\n"+
treeCmd(inputs.main_worktree)+
"\n"+
"2. Save the old head and the uncommitted work, creating no commit: if branch <superseded_branch> exists it must point at <expected_head> (else needs_human); else `git -C <main_worktree> -c core.hooksPath=/dev/null branch <superseded_branch> <expected_head>`. If ref <superseded_tree_ref> exists it must equal <expected_tree> (else needs_human); else `git -C <main_worktree> -c core.hooksPath=/dev/null update-ref <superseded_tree_ref> <expected_tree>` (a ref to the judged tree object; never pushed). superseded_head = `git -C <main_worktree> rev-parse <superseded_branch>`.\n"+
"3. Only after step 2 succeeded: `git -C <main_worktree> reset --hard <plan_base>`, then `git -C <main_worktree> clean -fd` (never -x: ignored files stay).\n"+
"4. `git -C <main_worktree> worktree remove <replan_worktree>` (it must be clean; never --force).\n"+
"5. head = `git -C <main_worktree> rev-parse HEAD`.\n"+
"Return {status, reason, head, superseded_head}."
);
}
function RETRY_SHELL(cmd,fatalRe){
const fatal=fatalRe?" grep -Eq "+shQuote(fatalRe)+' "$e" && break;':"";
return(
'`e=$(mktemp); rc=1; for d in 0 5 15 45; do sleep $d; if '+
cmd+
' 2>"$e"; then rc=0; break; fi;'+
fatal+
' done; cat "$e"; echo rc=$rc` (run it as one Bash call with timeout 600000 ms; the waits alone take 65s)'
);
}
const TEST_ENV=Object.freeze({PYTHONDONTWRITEBYTECODE:"1",PYTEST_ADDOPTS:"-p no:cacheprovider"});
const TEST_ENV_NOTE=
"test_env: set these environment variables for every run of the frozen tests and the suite (frozen-test red check included), so no bytecode or pytest cache is written or read. The workflow deletes all bytecode before every hash check and code-judge run.";
const BUILD_ENV_ROWS=Object.freeze([
["CARGO_TARGET_DIR","cargo-target"],
["PYTHONPYCACHEPREFIX","pycache"],
["MYPY_CACHE_DIR","mypy-cache"],
["RUFF_CACHE_DIR","ruff-cache"],
["COVERAGE_FILE","coverage"],
["TURBO_CACHE_DIR","turbo-cache"],
["UV_PROJECT_ENVIRONMENT","uv-venv"],
["UV_CACHE_DIR",null],
]);
function buildDirOf(key){
return state.buildScratch+"/build/"+safeName(state.nonce)+"/"+key;
}
function buildEnv(key){
const o={};
for(const[k,sub]of BUILD_ENV_ROWS)o[k]=sub?buildDirOf(key)+"/"+sub:state.buildScratch+"/uv-cache/"+safeName(state.nonce)+(/^(w|coder)-/.test(key)?"/write":"/gate");
return o;
}
function buildDirPrompt(inputs){
const mode=inputs.args[0];
const pc=mode==="reset"&&"token"in inputs;
return(
INFRA_STEP+(mode==="reset"?"empty this run's per-role build dirs (outside the worktree) before the role runs"+(pc?", then check the agent PATH":""):"delete this run's build dirs (outside the worktree)")+
". No other change: never touch the worktree, never commit.\n"+
"Inputs: "+JSON.stringify(inputs)+"\n"+
(pc?"Run these two commands exactly as written, unmodified, each as one Bash call, in this order; run nothing else:\n1. ":RUN_ONLY)+
progCmd("build_dir",inputs.args)+"\n"+
PRINTS_ONE+printsKeys("build_dir:"+mode)+COPY_DIGEST+
(pc
?"2. "+progCmd("path_check",[inputs.repo,inputs.token])+"\n"+
PRINTS_ONE+printsKeys("path_check")+": "+relayAs("path_check")+RECOMPUTES+". Non-zero exit -> path_check null and its stderr in reason.\n"
:"")+
"Return {status, reason, "+returnKeys("build_dir:"+mode)+(pc?", path_check":"")+"}."
);
}
async function resetBuild(tag,keys,phaseName,site){
const label="infra:build-reset:"+tag;
const args=["reset",state.buildScratch,safeName(state.nonce)].concat(keys);
const chk=site===undefined?tag:site;
state.buildResets++;
const token="reset-"+state.buildResets+":"+state.nonce+":"+chk;
state.agents++;
const ic=infraCall(label,buildDirPrompt({args,repo:state.repo,token}),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:phaseName});
const r=await relayT(ic.prompt,Object.assign({},ic.opts,{label,model:infraModel(label)}));
if(!r||r.status!=="ok")halt("s","failed",label+" returned "+(r?r.status+": "+(r.reason||"no reason"):"no result")+"; the build dirs were not emptied");
requireProgram(r,"build_dir",label);
if(!relayDigestOk(r,progKeys("build_dir:reset"),"build_dir")||canonical(r.args)!==canonical(args)||canonical(r.dirs)!==canonical(keys.map(buildDirOf)))
halt("s","failed",label+": the relayed result"+NOT_DIGEST+" or its arguments; the build dirs were not emptied");
const pc=r.path_check;
if(pathRelayProblem(pc,[state.repo,token])){
gate(label+": no usable path_check; checking once more on "+RELAY_RETRY_MODEL);
return pathRecheckRetry(chk,phaseName);
}
pathCheck(pc,state.repo,{label,args:[state.repo,token]});
}
async function buildTeardown(){
const sc=state.buildScratch;
state.buildScratch=null;
if(!sc||!state.buildResets)return;
const label="infra:build-clean";
const args=["clean",sc];
try{
state.agents++;
const ic=infraCall(label,buildDirPrompt({args}),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:"Cleanup"});
const r=await agentT(ic.prompt,Object.assign({},ic.opts,{label,model:infraModel(label)}));
if(r&&r.status==="ok"&&relayDigestOk(r,progKeys("build_dir:clean"),"build_dir")&&canonical(r.args)===canonical(args)&&Number.isInteger(r.bytes))
gate("build dirs "+sc+"/build "+(r.removed?"removed ("+r.bytes+" bytes)":"already gone"));
else gate("build dirs "+sc+"/build not confirmed removed"+(r&&r.reason?" ("+r.reason+")":""));
}catch(e){
gate("build dirs "+sc+"/build: cleanup failed ("+String((e&&e.message)||e)+")");
}
}
function checkScriptsPrompt(inputs){
return(
INFRA_STEP+"check check_cmd script paths. READ ONLY: no edits, no commits"+ONE_CMD+". Never run a script.\n"+
inputsLine(inputs)+
"Run `run` exactly as written, unmodified, as one Bash call in the foreground. "+PRINTS_ONE+printsKeys("script_check")+" (checks = {<path>: {ok, reason}}). "+COPY_ALL+RECOMPUTES+". "+EXIT_STDERR+".\n"+
"Return {status, reason, "+returnKeys("script_check")+"}."
);
}
function pushProbePrompt(inputs){
return(
INFRA_STEP+"probe push access with a dry run. No edits, no commits, no real push.\n"+
inputsLine(inputs)+
RUN_180S+
progCmd("push",inputs.args)+
"\nIt runs git push --dry-run (120 s); the repo's pre-push hook runs there; let it. Add no option, change no git config and no hook, never run a real push, never retry, never classify the output yourself. "+
PRINTS_ONE+printsKeys("push:probe")+COPY_DIGEST+
"Return {status, reason, "+returnKeys("push:probe")+"}; status ok whenever the program printed, whatever it printed."
);
}
function treeCmd(worktree){
const g="GIT_CONFIG_NOSYSTEM=1 GIT_INDEX_FILE=\"$tmp\" git -c core.fsmonitor=false -c core.hooksPath=/dev/null -C "+shQuote(worktree);
return"tmp=$(mktemp) && "+g+" read-tree HEAD && "+g+" add -A && "+g+" write-tree; rm -f \"$tmp\"";
}
function hashDiffPrompt(inputs){
return(
INFRA_STEP+"list the keys that differ between two hasher states. Read only: no edits.\n"+
"Inputs: "+JSON.stringify(inputs)+"\n"+
RUN_ONLY+
progCmd("hash_diff",inputs.args)+"\n"+
PRINTS_ONE+printsKeys("hash_diff")+COPY_DIGEST+
"Return {status, reason, "+returnKeys("hash_diff")+"}."
);
}
function precommitIdsPrompt(inputs){
return(
INFRA_STEP+"read the hook ids of .pre-commit-config.yaml at the plan commit. READ ONLY: no edits, no commits"+ONE_CMD+". Never run pre-commit or a hook.\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("precommit_ids",[inputs.main_worktree,inputs.plan_commit])+
"\n"+
PRINTS_ONE+printsKeys("precommit_ids")+". "+COPY_ALL+", every id in order"+RECOMPUTES+". "+EXIT_STDERR+".\n"+
"Return {status, reason, "+returnKeys("precommit_ids")+"}."
);
}
const FLEET_SHIM_MARKER="fleet-agent-shim: hard-rules";
const PATH_TOOLS=["terra"+"form","to"+"fu","t"+"fp","terra"+"grunt","dig"+"ger","atlan"+"tis"];
const NOT_SHIMMED="terraform tooling on PATH is not shimmed; install the agent PATH shims (nix) before using the fleet";
function pathRelayProblem(pc,args){
const tools=pc&&typeof pc.tools==="object"&&pc.tools&&!Array.isArray(pc.tools)?pc.tools:null;
const keys=tools?Object.keys(tools).sort():[];
const shapeOk=
tools&&
canonical(keys)===canonical(PATH_TOOLS.slice().sort())&&
keys.every((k)=>{
const t=tools[k];
return t===null||(t&&typeof t==="object"&&!Array.isArray(t)&&typeof t.path==="string"&&t.path.charAt(0)==="/"&&typeof t.shim==="boolean");
});
const pp=programProblem(pc,"path_check");
if(pp)return": "+pp;
if(!shapeOk)return": its tools are not one null or {path, shim} entry per IaC tool";
if(canonical(pc.args)!==canonical(args))return": its args are not "+canonical(args);
if(!Array.isArray(pc.path_problems))return": it has no path_problems list";
if(!relayDigestOk(pc,progKeys("path_check"),"path_check"))return": the relayed output"+NOT_DIGEST;
return"";
}
function pathCheck(pc,repo,recheck){
const what=recheck?"the PATH re-check "+recheck.label+" could not complete: it returned no usable result":"the PATH check could not complete: preflight returned no usable path_check";
const rp=pathRelayProblem(pc,recheck?recheck.args:[repo]);
if(rp)halt("s","needs_human",NOT_SHIMMED+" ("+what+rp+")","iac");
const tools=pc.tools;
const keys=Object.keys(tools).sort();
const at=recheck?recheck.label+": ":"";
if(pc.path_problems.length)
halt("s","needs_human",NOT_SHIMMED+" ("+at+"PATH has entries the agent shell resolves differently: "+pc.path_problems.map(String).join("; ")+")","iac");
const real=[];
for(const k of keys){
const t=tools[k];
if(t===null)continue;
if(t.shim!==true)real.push(k+" at "+t.path);
}
if(real.length)halt("s","needs_human",NOT_SHIMMED+" ("+at+real.join(", ")+")","iac");
gate((recheck?recheck.label:"PATH check")+": every IaC tool on the agent PATH is a nix shim, or absent");
}
const PATH_RECHECK_SCHEMA={
type:"object",
additionalProperties:true,
required:["status","reason"],
properties:{
status:{type:"string",enum:["ok","needs_human","failed"]},
reason:STR,
tools:{type:["object","null"]},
args:{type:["array","null"],items:STR},
path_problems:{type:["array","null"],items:STR},
program:PROGRAM_PROP,
file_sha256:STR,
digest:STR,
},
};
function pathRecheckPrompt(inputs){
return(
"Infra step of the fleet build workflow: the PATH check, again. Read only; no edits, no commits"+ONE_CMD+".\n"+
"Inputs: "+
JSON.stringify(inputs)+
"\n"+
"Run this one"+AS_WRITTEN+", as one Bash call:\n"+
progCmd("path_check",[inputs.repo,inputs.token])+
"\n"+
PRINTS_ONE+printsKeys("path_check")+". "+COPY_ALL+RECOMPUTES+". "+EXIT_STDERR+".\n"+
"Return {status, reason, "+returnKeys("path_check")+"}."
);
}
async function pathRecheckOne(site,label,model,phaseName,repo){
state.pathChecks++;
const token="recheck-"+state.pathChecks+":"+state.nonce+":"+site;
state.agents++;
const ic=infraCall(label,pathRecheckPrompt({repo:repo||state.repo,token}),{schema:PATH_RECHECK_SCHEMA,agentType:JUDGE_AGENT,phase:phaseName});
const r=await relayT(ic.prompt,Object.assign({},ic.opts,{label,model}));
return{r,label,token,repo:repo||state.repo};
}
function pathRecheckEnd(x){
const{r,label,token,repo}=x;
if(r==null)halt("s","needs_human",NOT_SHIMMED+" (the PATH re-check "+label+" could not complete: it returned no result)","iac");
if(r.status!=="ok")
halt("s","needs_human",NOT_SHIMMED+" (the PATH re-check "+label+" could not complete: it returned "+r.status+": "+(r.reason||"no reason")+")","iac");
pathCheck(r,repo,{label,args:[repo,token]});
}
async function pathRecheckRetry(site,phaseName){
pathRecheckEnd(await pathRecheckOne(site,"infra:path-check:"+site+":relay-retry",RELAY_RETRY_MODEL,phaseName));
}
async function pathRecheck(site,phaseName){
const x=await pathRecheckOne(site,"infra:path-check:"+site,infraModel("infra:path-check:"+site),phaseName);
if(x.r==null||x.r.status!=="ok"||pathRelayProblem(x.r,[state.repo,x.token])){
gate("infra:path-check:"+site+": no usable result on "+infraModel("infra:path-check:"+site)+"; checking once more on "+RELAY_RETRY_MODEL);
return pathRecheckRetry(site,phaseName);
}
pathRecheckEnd(x);
}
class Stop extends Error{
constructor(status,reason,from){
super(reason);
this.status=status;
this.reason=reason;
const f=from||{cls:state.stopClass,gate:state.stopGate,options:state.options||null,seq:state.stopLog.length-1};
this.cls=f.cls;
this.gate=f.gate;
this.options=f.options;
this.seq=f.seq;
}
}
const STOP_CLASS={s:"safety",m:"mechanical",t:"transient",j:"judgment"};
function stop(cls,status,reason){
state.stopClass=cls&&cls.j?"judgment":(typeof cls==="string"&&Object.prototype.hasOwnProperty.call(STOP_CLASS,cls)&&STOP_CLASS[cls])||"safety";
if(cls&&cls.j)state.options=cls.j;
if(cls&&cls.r)state.repairSeq=state.stopLog.length;
state.stopLog.push(state.stopClass);
if(state.stopClass==="safety"&&!state.safety)state.safety={status,reason,gate:state.stopGate};
throw new Stop(status,reason);
}
const SEVERITY=["mechanical","transient","judgment","safety"];
const worse=(a,b)=>(SEVERITY.indexOf(b)>SEVERITY.indexOf(a)?b:a);
const state={
mode:null,
nonce:null,
agents:0,
slimOff:null,
gateLog:[],
findings:[],
followUps:[],
rounds:{tests:0,code:0},
loop:{replans:0,loopbacks:0,tok:{plan:0,build:0,ship:0},agents:{plan:0,build:0,ship:0},capAt:0,elapsed:null,warned:[],retries:0,read:[]},
seen:{},
path:null,
branch:null,
pr:null,
gatesNotRun:null,
advisories:null,
judgeAdvisories:[],
gates:{},
gateTools:null,
models:{},
roleSha:null,
refreezeLog:[],
refreezeBase:0,
stopGate:null,
stopClass:null,
stopLog:[],
launch:null,
launchRef:null,
buildRef:null,
pendingReplanRef:null,
prHead:null,
subjects:null,
prHeadSame:false,
updUnsaved:false,
milestone:null,
dirty:null,
parkDirty:false,
rerunOf:null,
rerunKey:null,
relaxed:null,
sealedRelaxed:null,
review:null,
repo:null,
pathChecks:0,
census:0,
suites:0,
buildResets:0,
buildScratch:null,
testCmd:null,
pytestPin:false,
scriptsDir:null,
rolesDir:null,
ledgerTools:[],
sessionProject:null,
unverifiedPlanRef:null,
rolesLoaded:false,
preflightRecord:null,
freezeDigest:null,
ownRefs:null,
foreignRefs:null,
gh:null,
freezePlanRef:null,
freezeRefrozen:false,
db:null,
dbTarget:null,
tail:0,
pages:0,
unattended:null,
autoDecisions:[],
at:null,
safety:null,
repairSeq:null,
repaired:null,
};
const SINK_TOKEN="(withheld)";
function sinkLabel(msg){
const m=/^((?:infra|role|hasher)(?::[A-Za-z0-9_.-]+)+)/.exec(String(msg));
return m?m[1]:null;
}
const SINK_RELAXED_RE=/^wraps_tools (dropped|moved) [A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/;
function sinkLine(msg){
const rx=/^re-plan relaxed: (.*)$/.exec(String(msg));
if(rx&&rx[1].split("; ").every((x)=>SINK_RELAXED_RE.test(x)))return String(msg);
const l=sinkLabel(msg);
return(l?l+": ":"")+SINK_TOKEN;
}
const SINK_NOTE="text withheld (a re-plan after a real-tool probe finding)";
const SINK_WORDS=["ok","failed","needs_human","awaiting_confirmation","safety","mechanical","transient","judgment"];
function sinkValue(v){
if(v===null||typeof v==="number"||typeof v==="boolean")return v;
if(typeof v==="string")return SHA_RE.test(v)||SHA256_RE.test(v)||SINK_WORDS.indexOf(v)>=0?v:SINK_TOKEN;
if(Array.isArray(v))return v.map(sinkValue);
if(typeof v==="object"){
const o={};
for(const k of Object.keys(v))if(/^[a-z_][a-z0-9_]{0,40}$/.test(k))o[k]=sinkValue(v[k]);
return o;
}
return SINK_TOKEN;
}
const SINK_KEEP=["status","mode","branch","pr_url","pr_number","path","rounds","agents","capped_agents","loopbacks","stop_gate","stop_class","role_sha256","plan_ref","plan_ref_verified","freeze_digest","checkpoint","relaunch","unattended","unattended_source","tldr","plan_diff","fleet_size","plan_path","commands","cumulative","proposed_plan_change","plan_findings","superseded_ref","superseded_tree_ref","superseded_head","ci_test_advisory","failed_check","gate_log","auto_decisions","open_decisions_count","open_decisions_unknown","open_decisions","non_goals","sections_truncated","replan_relaxed","replan_iac_paths"];
const sinkGateId=(g)=>(typeof g==="string"&&/^[a-z][a-z0-9_-]{0,40}$/.test(g)?g:SINK_TOKEN);
function sinkOut(out){
if(!state.withheld||!out||typeof out!=="object")return out;
const o={};
for(const k of Object.keys(out)){
if(SINK_KEEP.indexOf(k)>=0)o[k]=out[k];
else if(k==="reason")
o.reason=
out.status==="awaiting_confirmation"
?"re-planned after a real-tool probe finding; confirm the proposed plan change, then run mode build with the new plan_ref; details withheld ("+SINK_NOTE+")"
:(sinkLabel(out.reason)||"re-plan")+": stopped ("+(out.stop_class||"safety")+", gate "+(out.stop_gate||"none")+") in a probe re-plan; details withheld ("+SINK_NOTE+")";
else if(k==="needs_max_section")o.needs_max_section="## Needs Max: auto-confirm stopped at the "+(out.failed_check||"?")+" check\n\nDetails withheld ("+SINK_NOTE+").";
else if(k==="warnings"&&Array.isArray(out.warnings))
o.warnings=out.warnings.map((w)=>({gate:sinkGateId(w&&w.gate),criterion:null,round:w&&Number.isInteger(w.round)?w.round:null,reason:w&&w.gate==="re-plan-relaxed"&&typeof w.reason==="string"&&SINK_RELAXED_RE.test(w.reason)?w.reason:SINK_TOKEN}));
else if(k==="gates_not_run"&&Array.isArray(out.gates_not_run))o.gates_not_run=out.gates_not_run.map((g)=>({gate:sinkGateId(g&&g.gate),reason:SINK_TOKEN}));
else if(k==="recover")o.recover=out.recover&&Array.isArray(out.recover.options)?Object.assign({},out.recover,{options:out.recover.options.map(()=>SINK_TOKEN)}):out.recover;
else o[k]=sinkValue(out[k]);
}
return o;
}
function gate(msg){
if(state.withheld)msg=sinkLine(msg);
state.gateLog.push(msg);
log(msg);
}
function autoDecide(g,decision,reason){
if(state.withheld)reason=SINK_TOKEN;
state.autoDecisions.push({gate:g,decision,reason});
gate((state.unattended?"unattended: ":"auto: ")+g+": "+decision+" ("+reason+")");
}
function unattendedOn(p,input){
const a=!!(p&&p.caps&&p.caps.unattended===true);
const b=input.unattended===true;
state.unattended=a&&b?"both":a?"policy":b?"arg":null;
state.unattendedSha=p?p.policy_sha256:null;
state.runBudget=p&&p.caps&&p.caps.run_budget;
if(state.unattended)gate("unattended mode on ("+state.unattended+")");
}
function halt(cls,status,msg,stopGate){
state.stopGate=STOP_GATES.indexOf(stopGate)>=0?stopGate:null;
gate(msg);
stop(cls,status,msg);
}
const STATES=[
"INTAKE",
"PLAN",
"SEAL",
"CONFIRM",
"LOAD",
"TESTS",
"FREEZE",
"CODE",
"COMMIT",
"PUSH",
"PR",
"REVIEW",
"WRITEBACK",
"STATS",
"READY",
"CI",
"REPLAN",
"DONE",
"STOP",
];
const EDGES={
"plan.audit":["PLAN","PLAN",2],
"plan.secret":["PLAN","PLAN",1],
"tests.fix":["TESTS","TESTS",2],
"code.fix":["CODE","CODE",3],
"code.tests":["CODE","TESTS",3],
"code.suite":["CODE","CODE",3],
"code.aug":["CODE","TESTS",1],
"code.clippy":["CODE","TESTS",1],
"commit.hook":["COMMIT","CODE",3],
"push.hook":["PUSH","CODE",3],
"review.code":["REVIEW","CODE",2],
"review.update":["REVIEW","CODE",2],
"review.body":["REVIEW","REVIEW",1],
"ci.fix":["CI","CODE",2],
"ci.update":["CI","REVIEW",1],
"ci.rewatch":["CI","CI",1],
"ci.rerun":["CI","CI",1],
"replan.judge":["TESTS CODE REVIEW","REPLAN",1],
"replan.build":["REPLAN","LOAD",1],
"repair.judgment":["TESTS CODE COMMIT PUSH REVIEW CI","REPLAN",1],
"retry.read":["*","*",3],
};
const MAX_READ_RETRIES=3;
const GROUP={
INTAKE:"plan",PLAN:"plan",SEAL:"plan",CONFIRM:"plan",REPLAN:"plan",
LOAD:"build",TESTS:"build",FREEZE:"build",CODE:"build",COMMIT:"build",
PUSH:"ship",PR:"ship",REVIEW:"ship",WRITEBACK:"ship",STATS:"ship",READY:"ship",CI:"ship",
};
const GROUP_TOKENS={plan:500000,build:1000000,ship:500000};
const GROUP_AGENTS={plan:40,build:80,ship:40};
const RUN_WALL_MINUTES=360;
const MAX_LOOPBACKS=12;
const PR_UPDATED_WHY="the PR branch was updated in this run; a re-run cannot resume after update-branch";
function resumeBlock(mid,refOnly){
if(!refOnly&&state.prUpdated)return PR_UPDATED_WHY;
if(state.pendingReplanRef)return"an in-run re-plan committed a new plan ref that this run did not adopt";
if(state.prUpdated&&state.updUnsaved)return"the PR branch was updated in this run and no run-state was written since; no handle resumes it";
if(state.prHead&&!state.milestone)return"the rebuilt build of an open PR's re-plan has no run-state yet: a re-run commits off the PR's head, and its push is no fast-forward; finish it by hand on the PR branch, or re-plan it again";
if(state.prHead&&!state.prHeadSame)return"the rebuilt build of an open PR's re-plan cannot be resumed: the superseded build's commits under the PR head carry the old plan's subjects, which this plan ref's verify refuses; finish it by hand on the PR branch, or re-plan it again";
if(refOnly)return null;
if(state.launch==="plan"&&!state.buildRef&&!state.planRef)return state.parkDirty?"the draft plan is still in the worktree (the park failed)":null;
if(state.launch==="probe")return null;
const m=mid?mid():null;
if(m)return m;
if(state.milestone)return state.dirty?"a coder or test writer ran after the run-state "+state.milestone:null;
if(state.freezeDigest)return state.dirty==="tests"||state.refreezeLog.length>(state.refreezeBase||0)?"the frozen tests changed after the freeze":null;
return state.dirty?"the test writers wrote before the freeze":null;
}
const budgetHandle=()=>!resumeBlock();
function enter(s){
state.at=STATES.indexOf(s)>=0?s:null;
if(GROUP[s]&&s!=="CONFIRM"&&budgetHandle())budgetStop("the "+s+" state");
}
function findingsFp(what,findings){
const n=(x)=>String(x==null?"":x).toLowerCase().replace(/\s+/g," ").trim();
return sha256Hex(JSON.stringify(findings.map((f)=>JSON.stringify([n(what),n(f.symbol||f.criterion),n(f.finding)])).sort())).slice(0,16);
}
const FP_EDGES=["plan.audit","tests.fix","code.fix","code.tests","commit.hook","push.hook","ci.fix"];
function edge(id,n,fp){
const i=state.stopLog.indexOf("safety");
if(i>=0){
const s=state.safety||{};
throw new Stop(s.status||"failed",s.reason||"a safety stop is pending",{cls:"safety",gate:s.gate||null,options:null,seq:i});
}
const e=Object.prototype.hasOwnProperty.call(EDGES,id)?EDGES[id]:null;
if(!e||!(n>=1&&n<=e[2]))halt("s","failed","internal: edge "+id+" round "+n+" is outside its cap "+(e?e[2]:"(no such edge)"));
let join=null;
if(fp){
if(FP_EDGES.indexOf(id)<0)halt("s","failed","internal: edge "+id+" is not in FP_EDGES");
const s=fp.seen||(state.seen[id]=state.seen[id]||[]);
const x=[fp.at===undefined?n:fp.at,fp.hard?sha256Hex(canonical([id,fp.hard])).slice(0,16):null,typeof fp.findings==="string"?fp.findings:fp.findings&&fp.findings.length?findingsFp(id,fp.findings):null];
const k=s.find((y)=>(x[1]&&y[1]===x[1])||(x[2]&&y[2]===x[2]));
if(k)fp.stop("no progress: round "+x[0]+" repeats round "+k[0]+" ("+(x[1]&&k[1]===x[1]?"the same script facts":"the same findings")+")");
const cc=(c)=>FP_COUNTER[c]==="code";
if(cc(id)&&Object.keys(FP_COUNTER).some((c)=>cc(c)&&(state.seen[c]||[]).some((y)=>y[0]===x[0])))fp.stop(String(x[0]));
join=()=>s.push(x);
}
if(budgetHandle())budgetStop("the loop-back "+id+" round "+n);
state.loop.loopbacks++;
if(join)join();
budgetWarn(GROUP[state.at],"the loop-back "+id+" round "+n);
const to=e[1]==="*"?state.at:e[1];
log("edge "+id+" round "+n+": "+(state.at||"?")+" -> "+(to||"?"));
state.at=to;
}
function repairedSeal(o){
return{status:o.status,reason:o.reason,gate:o.gate,options:o.options,tree:o.tree};
}
function repairedStop(o){
return new Stop(o.status,o.reason,{cls:"judgment",gate:o.gate,options:o.options,seq:o.seq});
}
function readRetry(label){
const l=state.loop;
if(state.stopLog.indexOf("safety")>=0||l.retries>=MAX_READ_RETRIES||l.read.indexOf(label)>=0||(capped()+1>MAX_AGENTS&&!PAGE_RE.test(label)))return false;
l.read.push(label);
edge("retry.read",++l.retries);
return true;
}
function budgetWarn(g,what){
const l=state.loop;
const w=(k,msg)=>l.warned.indexOf(k)<0&&(l.warned.push(k),gate("warning: budget (report-only): "+msg));
if(l.loopbacks>MAX_LOOPBACKS)w("loopbacks",what+" is this run's "+l.loopbacks+"th, over its cap of "+MAX_LOOPBACKS);
if(g&&l.tok[g]>GROUP_TOKENS[g])w("tok:"+g,"the "+g+" group spent "+l.tok[g]+" output tokens, over its cap of "+GROUP_TOKENS[g]);
if(g&&l.agents[g]>GROUP_AGENTS[g])w("agents:"+g,"the "+g+" group ran "+l.agents[g]+" capped agents, over its cap of "+GROUP_AGENTS[g]);
if(l.elapsed!==null&&l.elapsed>=RUN_WALL_MINUTES*60)w("wall","the run is "+Math.floor(l.elapsed/60)+" min old at its last run-state write, at or over its wall time cap of "+RUN_WALL_MINUTES+" min");
}
function spend(t){
const l=state.loop;
const g=state.at===null?"plan":GROUP[state.at];
const c=capped();
if(g){
l.tok[g]+=t;
l.agents[g]+=c-l.capAt;
}
l.capAt=c;
}
function loopRecord(sha,r,reviews,seen){
return{v:1,plan_ref_sha:sha,rounds:{audit:r.audit||0,tests:r.tests||0,code:r.code||0,ci:r.ci||0},reviews:reviews||0,seen:seen||{}};
}
const FP_COUNTER={"plan.audit":"audit","tests.fix":"tests","code.fix":"code","code.tests":"code","commit.hook":"code","push.hook":"code","ci.fix":"ci"};
function loopProblem(x,sha,hi,lo,ids){
const keys=(o,k)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join()===k;
if(!keys(x,"plan_ref_sha,reviews,rounds,seen,v"))return"not a loop record";
if(x.v!==1)return"v "+JSON.stringify(x.v);
if(x.plan_ref_sha!==sha)return"plan_ref_sha "+JSON.stringify(x.plan_ref_sha)+" is not "+JSON.stringify(sha);
if(!keys(x.rounds,"audit,ci,code,tests"))return"rounds "+JSON.stringify(x.rounds);
const bad=(k,n)=>!Number.isSafeInteger(n)||n<((lo||{})[k]||0)||n>(k in hi?hi[k]:n);
for(const k of["audit","tests","code","ci"])if(bad(k,x.rounds[k]))return"rounds."+k+" "+JSON.stringify(x.rounds[k])+" is out of range";
if(bad("reviews",x.reviews))return"reviews "+JSON.stringify(x.reviews)+" is out of range";
const sn=x.seen;
if(!keys(sn,Object.keys(Object(sn)).sort().join())||Object.keys(sn).some((k)=>(ids||[]).indexOf(k)<0))return"seen "+JSON.stringify(sn===undefined?null:sn);
const used={};
const h=(v)=>v===null||(typeof v==="string"&&/^[0-9a-f]{16}$/.test(v));
for(const k of Object.keys(sn)){
const c=FP_COUNTER[k];
const l=sn[k];
used[c]=(used[c]||0)+(Array.isArray(l)?l.length:0);
const no=(y,j)=>!Array.isArray(y)||y.length!==3||!Number.isSafeInteger(y[0])||y[0]<(j?l[j-1][0]+1:0)||y[0]>x.rounds[c]||!h(y[1])||!h(y[2])||(y[1]===null&&y[2]===null)||l.slice(0,j).some((z)=>(y[1]&&z[1]===y[1])||(y[2]&&z[2]===y[2]));
if(!Array.isArray(l)||l.some(no)||used[c]>x.rounds[c])return"seen."+k+" "+JSON.stringify(l);
}
return null;
}
const J=(...o)=>({j:o});
const O_DIRECT="make the change outside the fleet, as a direct reviewed PR";
const O_DROP="drop the task";
const O_REPLAN="edit the task text to settle this, then run plan again";
const J_TASK=J(O_REPLAN,O_DIRECT,O_DROP);
const J_SYMS=(s)=>J("edit the task so the plan does not change "+([].concat(s).filter((x)=>SYMBOL_RE.test(x)).slice(0,5).join(", ")||"these symbols")+" (narrower names or a smaller scope), then run plan again",O_DIRECT,O_DROP);
const J_GATE=(g)=>J("run again with unattended: the "+g+" gate is then listed in gates_not_run","edit the task text so it does not require the "+g+" gate, then run plan again",O_DROP);
function capped(){
return state.agents-state.pathChecks-state.census-(state.suites||0)-state.buildResets-state.tail-(state.pages||0)-!!state.lock;
}
const TAIL_RE=/^(infra:(pr-|orch-scan|ci-|fleet-cleanup|state:shipped)|role:fleet-ci-classifier)|^infra:[a-z:-]+:ci$/;
function tailWriter(l){
return state.tailWriters===true&&(l.indexOf("infra:state-chunks:")===0||/^infra:state:(pr_open|reviewed|written_back|ready|committed|pushed)(:|$)/.test(l));
}
const RUN_BUDGET=1500000;
function budgetStop(at){
const n=Object.values(TOK).reduce((a,b)=>a+b,0);
const cap=state.runBudget||RUN_BUDGET;
if(n<cap)return;
state.options=["run again with the result's checkpoint, freeze_digest or plan_ref (when it has one): it resumes there","raise run_budget in the policy file","drop the task"];
halt("s","needs_human","run budget: "+n+" output tokens of "+cap+" spent before "+at,"budget");
}
function reserve(n,what){
if(capped()+n>MAX_AGENTS)
halt("s",
"needs_human",
"agent cap "+MAX_AGENTS+" reached: "+capped()+" dispatched, "+n+" more needed for "+what,
"cap",
);
}
function nonced(prompt,rule){
return prompt+(rule?"\n"+rule:"")+"\nRun nonce: "+state.nonce+" (keys the workflow cache to this invocation; ignore it).";
}
function infraCall(label,prompt,opts){
const ps=programSlots(label,prompt,EMITTED_CMDS);
if(ps.missing.length)halt("s","failed",label+": the prompt runs shipped program(s) "+ps.missing.join(", ")+" that PROGRAM_SLOTS does not place for this label","contract");
if(!ps.used.length)return{prompt:nonced(prompt),opts};
return{prompt:nonced(prompt,fileShaRule(ps.used)),opts:Object.assign({},opts,{schema:programSchema(opts.schema||{type:"object"},ps.used)})};
}
function infraModel(label){
const hit=INFRA_TIER.find((e)=>label.indexOf(e[0])===0);
if(!hit)halt("s","failed","no INFRA_TIER entry for agent label "+label);
return hit[1];
}
const REWRITE_RE=/^infra:(plan|state|park)-chunks.*:r[1-9][0-9]*w[0-9]+$/;
const LOAD_RETRY_RE=/^infra:load-(ref|parked)\b.*:retry$/;
function relayModel(label){
const m=infraModel(label);
return RETRY_RE.test(label)||REWRITE_RE.test(label)||LOAD_RETRY_RE.test(label)?RETRY_UP[m]:m;
}
const TOK={};
let tokAt=null;
const tokOn=()=>typeof budget==="object"&&!!budget&&typeof budget.spent==="function";
const tagPart=(s,n)=>String(s||"").replace(/[^A-Za-z0-9._/#-]/g,"").slice(0,n);
function runTag(){
return(tagPart(String(state.tagRepo).split("/").pop(),20)+(state.tagTask?" #"+tagPart(String(state.tagTask).replace(/^y(?=\d+$)/,""),99).slice(-12):"")+" "+state.mode).slice(0,40);
}
const logPart=(s,n)=>String(s||"").replace(/\s+/g," ").replace(/[^A-Za-z0-9._/#\- ]/g,"").replace(/ {2,}/g," ").trim().slice(0,n).trimEnd();
function tagLog(){
const t=runTag();
if(t!==state.tag)log((state.tag=t));
}
async function agentT(prompt,opts){
if(!opts||AGENT_TYPES.indexOf(opts.agentType)<0)halt("s","failed","agent "+(opts&&opts.label)+" has no max agent type ("+JSON.stringify(opts&&opts.agentType)+")","contract");
if(tokOn()&&tokAt===null)tokAt=budget.spent();
const r=await agent(prompt,opts);
let t=0;
if(tokOn()){
const s=budget.spent();
const m=(opts&&opts.model)||"default";
t=Math.max(0,s-tokAt);
TOK[m]=(TOK[m]||0)+t;
tokAt=s;
}
spend(t);
gitdirStop(opts.label,r);
return withheldAgentReply(r);
}
function withheldAgentReply(r){
const note=state.withheld;
if(!note||!r||typeof r!=="object"||Array.isArray(r))return r;
const o=Object.assign({},r);
if("reason"in r)o.reason=note+[GITDIR_MARK,RELAY_CAP_MARK,CALLERS_CAP_MARK,CALLERS_DISK_MARK].filter((m)=>typeof r.reason==="string"&&r.reason.indexOf(m)>=0).map((m)=>" "+m).join("");
if("status"in r&&["ok","failed","needs_human"].indexOf(r.status)<0)o.status="(withheld)";
if("memory_notes"in r)o.memory_notes=[];
return o;
}
function slimType(opts){
if(!SLIM_RELAYS||state.slimOff||!opts||(opts.agentType!==JUDGE_AGENT&&opts.agentType!==INFRA_AGENT))return null;
const l=String(opts.label);
return SLIM_LABELS.some((p)=>l.indexOf(p)===0||l===p.slice(0,-1))?RELAY_AGENT:null;
}
function slimMiss(schema,r){
if(r==null)return"no result";
if(typeof r!=="object"||Array.isArray(r))return"no object";
return schemaMiss(schema,r,"")?"a schema miss":null;
}
function slimAgain(opts){
const label=String(opts.label);
if(opts.agentType===INFRA_AGENT)return"a write step (its first attempt may have written)";
if(state.stopLog.indexOf("safety")>=0)return"a safety stop is pending";
const ex=label.indexOf("infra:path-check:")===0?"pathChecks":PAGE_RE.test(label)?"pages":TAIL_RE.test(label)||tailWriter(label)?"tail":null;
if(!ex&&capped()+1>MAX_AGENTS)return"agent cap "+MAX_AGENTS+" reached";
if(ex)state[ex]=(state[ex]||0)+1;
state.agents++;
return null;
}
async function relayT(prompt,opts){
const slim=slimType(opts);
if(!slim)return agentT(prompt,opts);
let r=null;
let why=null;
try{
r=await agentT(prompt,Object.assign({},opts,{agentType:slim}));
}catch(e){
if(e instanceof Stop||(typeof budget==="object"&&!!budget&&!!budget.total&&typeof budget.remaining==="function"&&budget.remaining()<=0))throw e;
why="an error";
}
why=why||slimMiss(opts.schema,r);
if(!why)return r;
state.slimOff="fallback";
const no=slimAgain(opts);
if(no){
gate("slim-fallback: "+opts.label+" ("+why+") not run: "+no+"; slim relays off for the rest of the run");
return r;
}
gate("slim-fallback: "+opts.label+" ("+why+"); once more on "+opts.agentType+"; slim relays off for the rest of the run");
return agentT(prompt,opts);
}
const GITDIR_MARK="fleet gitdir check:";
function gitdirStop(label,r){
if(!r||typeof r!=="object"||r.status==="ok"||typeof r.reason!=="string"||r.reason.indexOf(GITDIR_MARK)<0)return;
if(!PROGRAM_SLOTS.some((e)=>e[0].test(String(label))))return;
halt("s","failed",label+": a program's gitdir check refused the worktree: its .git file does not name the worktree's own git dir (a role agent may have rewritten it); check <worktree>/.git before any re-run","integrity");
}
async function dispatch(label,prompt,opts){
const model=relayModel(label);
const ic=infraCall(label,prompt,opts);
if(PAGE_RE.test(label))state.pages++;
if(TAIL_RE.test(label)||tailWriter(label))state.tail++;
reserve(1,label);
state.agents++;
let r=await relayT(ic.prompt,agentOpts(ic.opts,label,model));
if(r==null&&ic.opts.agentType===JUDGE_AGENT&&readRetry(label)){
autoDecide("transient","retry",label+" returned no result; once more on "+RETRY_UP[model]);
if(PAGE_RE.test(label))state.pages++;
if(TAIL_RE.test(label))state.tail++;
state.agents++;
r=await relayT(ic.prompt+READ_AGAIN,agentOpts(ic.opts,label,RETRY_UP[model]));
}
if(r==null)halt(ic.opts.agentType===JUDGE_AGENT?"t":"s","failed","agent "+label+" returned no result");
return digestRetry(label,prompt,opts,r,dispatch);
}
const READ_AGAIN="\nA first dispatch of this step returned no result: run it again.";
async function roleRetry(role,label,prompt,opts){
if(ROLE_AGENT[role]!==JUDGE_AGENT||!readRetry(label))return null;
const up=RETRY_UP[state.models[role].model];
autoDecide("transient","retry",label+" returned no result; once more on "+up);
if(TAIL_RE.test(label))state.tail++;
state.agents++;
gate("model used: "+label+" -> "+up);
return agentT(prompt+READ_AGAIN,Object.assign({},opts,{agentType:JUDGE_AGENT,label,model:up}));
}
function agentOpts(opts,label,model){
const o=Object.assign({},opts,{label,model});
delete o.digest;
delete o.args;
delete o.nested;
return o;
}
const DIGEST_RETRY=":digest-retry";
function digestOnlyMiss(r,id){
const name=id.split(":")[0];
if(!r||typeof r!=="object")return false;
const hex=typeof r.digest==="string"&&SHA256_RE.test(r.digest);
return(r.status==="ok"?r.digest===undefined||hex:r.status==="failed"&&hex)&&!programProblem(r,name)&&!relayDigestOk(r,progKeys(id),name);
}
const ARGS_RETRY=":args-retry";
const RETRY_RE=/:(digest|args)-retry$/;
function nestedMiss(label,r,nested){
if(nested){
for(const[slot,name]of nested)if(r&&r[slot]&&digestOnlyMiss(Object.assign({},r[slot],{status:r.status}),name))return slot;
return null;
}
const hit=r&&typeof r==="object"&&r.status==="ok"?PROGRAM_SLOTS.find((e)=>e[0].test(label)):null;
for(const[slot,name]of hit?hit[1]:[]){
const x=slot===null?null:r[slot];
if(x&&typeof x==="object"&&PROGRAM_KEYS[name]&&NO_DIGEST_PROGRAMS.indexOf(name)<0&&!programProblem(x,name)&&!relayDigestOk(x,progKeys(slotKeyId(name,x)),name))return slot;
}
return null;
}
function slotKeyId(name,x){
return name==="plan_hash"&&Array.isArray(x.args)&&x.args[3]==="sections"?"plan_hash:sections":name;
}
async function digestRetry(label,prompt,opts,r,again){
if(!opts||!(opts.digest||opts.nested)||RETRY_RE.test(label))return r;
const dm=!!opts.digest&&digestOnlyMiss(r,opts.digest);
const am=!dm&&((Array.isArray(opts.args)&&!!r&&r.status==="ok"&&relayDigestOk(r,progKeys(opts.digest),opts.digest.split(":")[0])&&canonical(r.args)!==canonical(opts.args))||nestedArgsMiss(r,opts.nested));
const nm=!dm&&!am?nestedMiss(label,r,opts.nested):null;
const pg=r&&r.program;
const pm=!dm&&!am&&!nm&&/^hasher(:base)?$/.test(opts.digest)&&!!pg&&r.status==="ok"&&pg.name==="hasher"&&pg.sha256===programSha("hasher")&&programProblem(r,"hasher");
if(!dm&&!am&&!nm&&!pm)return r;
if(again===softDispatch&&capped()+1>MAX_AGENTS)return r;
const sfx=dm||nm||pm?DIGEST_RETRY:ARGS_RETRY;
gate(label+": "+(pm?pm:dm?"the relay"+NOT_DIGEST:nm?"the "+nm+" relay"+NOT_DIGEST:OTHER_ARGS+" than the workflow sent")+"; dispatched once more to a fresh agent ("+label+sfx+") on "+relayModel(label+sfx));
return again(label+sfx,prompt+(dm||pm?"\nA first relay of this step did not match the program's digest: run the command again and copy every value exactly.":"\nA first run of this step used other arguments: run the command again exactly as written."),opts);
}
function nestedArgsMiss(r,nested){
return!!nested&&!!r&&r.status==="ok"&&nested.some(([slot,name,args])=>r[slot]&&relayDigestOk(r[slot],progKeys(name),name)&&canonical(r[slot].args)!==canonical(args));
}
async function softDispatch(label,prompt,opts){
const model=relayModel(label);
const ic=infraCall(label,prompt,opts);
if(tailWriter(label))state.tail++;
else if(capped()+1>MAX_AGENTS){
gate("agent cap "+MAX_AGENTS+" reached: "+label+" not run");
return null;
}
state.agents++;
const r=await relayT(ic.prompt,agentOpts(ic.opts,label,model));
if(r==null)gate(label+" returned no result");
return digestRetry(label,prompt,opts,r,softDispatch);
}
async function roleAgent(role,label,prompt,opts){
const at=ROLE_AGENT[role];
if(!at||(opts.agentType&&opts.agentType!==at))halt("s","failed","role "+role+" ("+label+"): agent type "+opts.agentType+" is not its ROLE_AGENT type "+at,"contract");
opts=Object.assign({},opts,{agentType:at});
const tier=state.models[role];
if(!tier)halt("s","needs_human","role "+role+" has no DISPATCH tier from preflight","contract");
gate("model used: "+label+" -> "+tier.model);
if(at===BUILDER_AGENT&&role!=="scope-and-plan")state.dirty=role==="fleet-test-writer"||state.dirty==="tests"?"tests":"code";
const r=await agentT(prompt,Object.assign({},opts,{label,model:tier.model}));
if(r!=null||!tier.fallback)return r;
if(capped()+1>MAX_AGENTS){
gate("agent cap "+MAX_AGENTS+" reached: no fallback retry for "+label);
return null;
}
state.agents++;
gate("fallback: "+role+" ("+label+") died on "+tier.model+"; retrying once on "+tier.fallback);
gate("model used: "+label+":fallback -> "+tier.fallback);
return agentT(prompt,Object.assign({},opts,{label:label+":fallback",model:tier.fallback}));
}
function collect(role,r){
if(!r)return;
if(Array.isArray(r.memory_notes)&&r.memory_notes.length)state.findings.push({role,notes:noteText(stripHeldOut(r.memory_notes))});
if(role==="fleet-code-judge"&&Array.isArray(r.advisories)&&r.advisories.length)(state.judgeAdvisories=state.judgeAdvisories||[]).push(stripHeldOut(r.advisories.slice(0,20)).map(advRow));
}
const WITHHELD_TOKEN="(withheld)";
function withheldReply(role,r,note){
if(!note||!r||typeof r!=="object"||Array.isArray(r))return r;
const o=Object.assign({},r,{reason:note});
if("memory_notes"in r)o.memory_notes=[];
if(["ok","failed","needs_human"].indexOf(r.status)<0)o.status=WITHHELD_TOKEN;
if(VERDICTS[role]&&"verdict"in r&&VERDICTS[role].indexOf(r.verdict)<0)o.verdict=WITHHELD_TOKEN;
const strict=STRICT[role]||{};
for(const k of REQUIRED_ON_OK[role]||[]){
const en=strict[k]&&strict[k].enum;
if(en&&k!=="verdict"&&k in r&&r[k]!==null&&en.indexOf(r[k])<0)o[k]=WITHHELD_TOKEN;
}
const ref=(f,name,sha)=>(f&&typeof f==="object"&&!Array.isArray(f)?{name:f.name===name?name:WITHHELD_TOKEN,sha256:f.sha256===sha?sha:WITHHELD_TOKEN}:f===undefined?undefined:null);
if("role_file"in r)o.role_file=ref(r.role_file,role,ROLE_SHA256[role]);
if("shared_file"in r)o.shared_file=ref(r.shared_file,SHARED_FOR[role],SHARED_SHA256[SHARED_FOR[role]]);
return o;
}
async function callRole(role,label,inputs,phaseName,agentType,deferCheck,noRetry,buildKeys,schema,note){
const opts={schema:schema||SCHEMAS[role],phase:phaseName};
if(agentType)opts.agentType=agentType;
if(TAIL_RE.test(label))state.tail++;
reserve(1,label);
state.agents++;
const prompt=rolePrompt(role,inputs);
let r=await roleAgent(role,label,prompt,opts);
if(r==null)r=await roleRetry(role,label,prompt,opts);
if(r==null)halt(ROLE_AGENT[role]===JUDGE_AGENT?"t":"s","failed","agent "+label+" returned no result");
r=withheldReply(role,r,note);
if(!noRetry)r=await retryOnDrift(role,label,prompt,opts,r,buildKeys,note);
if(deferCheck)return r;
checkRole(role,r);
collect(role,r);
return r;
}
function contractProblem(role,r){
const f=roleFileProblem(role,r)||sharedFileProblem(role,r);
if(f)return f;
const d=driftOf(role,r);
return d?d.msg:null;
}
function roleFileProblem(role,r){
const f=r&&typeof r==="object"&&r.role_file&&typeof r.role_file==="object"&&!Array.isArray(r.role_file)?r.role_file:null;
const why=!f
?"no role_file"
:f.name!==role
?"role_file name "+JSON.stringify(f.name===undefined?null:f.name)
:f.sha256!==ROLE_SHA256[role]
?"role_file sha256 "+(typeof f.sha256==="string"?f.sha256:JSON.stringify(f.sha256===undefined?null:f.sha256))+", not "+ROLE_SHA256[role]
:null;
if(!why)return null;
return"role "+role+" did not run the shipped role file ("+why+")"+(r&&r.status&&r.status!=="ok"?"; its result was "+r.status+": "+(r.reason||"no reason"):"")+"; reinstall "+PLUGIN_NAME+" "+FLEET_VERSION+" if it repeats";
}
function sharedFileProblem(role,r){
const name=SHARED_FOR[role];
if(!name||!r||r.status!=="ok")return null;
const f=r.shared_file&&typeof r.shared_file==="object"&&!Array.isArray(r.shared_file)?r.shared_file:null;
const why=!f
?"no shared_file"
:f.name!==name
?"shared_file name "+JSON.stringify(f.name===undefined?null:f.name)
:f.sha256!==SHARED_SHA256[name]
?"shared_file sha256 "+(typeof f.sha256==="string"?f.sha256:JSON.stringify(f.sha256===undefined?null:f.sha256))+", not "+SHARED_SHA256[name]
:null;
return why?"role "+role+" did not read the shipped shared file "+name+" ("+why+"); reinstall "+PLUGIN_NAME+" "+FLEET_VERSION+" if it repeats":null;
}
function driftOf(role,r){
if(r.status!=="ok")return null;
const strict=STRICT[role]||{};
for(const k of REQUIRED_ON_OK[role]||[]){
if(!(k in r))return{msg:"role "+role+" contract drift: missing "+k,detail:"missing "+k};
if(!typeMatches(strict[k],r[k]))
return{msg:"contract drift: "+role+" "+k+" type: got "+jsType(r[k]),detail:k+" type: got "+jsType(r[k])};
const sub=strict[k]&&strict[k].properties;
if(sub&&r[k]&&typeof r[k]==="object"&&!Array.isArray(r[k]))
for(const j of Object.keys(sub))if(r[k][j]!=null&&!typeMatches(sub[j],r[k][j]))return{msg:"contract drift: "+role+" "+k+"."+j+" type: got "+jsType(r[k][j]),detail:k+"."+j+" type: got "+jsType(r[k][j])};
const en=strict[k]&&strict[k].enum;
if(en&&k!=="verdict"&&r[k]!==null&&en.indexOf(r[k])<0)
return{msg:"contract drift: "+role+" "+k+" value "+JSON.stringify(r[k]),detail:k+" value "+JSON.stringify(r[k])};
}
if(VERDICTS[role]&&VERDICTS[role].indexOf(r.verdict)<0)
return{msg:"contract drift: "+role+" verdict "+r.verdict,detail:"verdict "+r.verdict};
const ab=role==="fleet-code-judge"?advisoriesBad(r.advisories):null;
if(ab)return{msg:"contract drift: "+role+" advisories "+ab,detail:"advisories "+ab};
return null;
}
async function retryOnDrift(role,label,prompt,opts,r,buildKeys,note){
if(r==null||r.status!=="ok")return r;
const fp=roleFileProblem(role,r);
const sp=fp?null:sharedFileProblem(role,r);
const d=fp?{msg:fp,detail:"role_file"}:sp?{msg:sp,detail:"shared_file"}:driftOf(role,r);
if(!d)return r;
const rl=label+":retry";
reserve(1,rl);
if(buildKeys&&buildKeys.length)await resetBuild(label.replace(/^role:/,"")+":drift",buildKeys,opts.phase,rl.replace(/^role:/,""));
else await pathRecheck(rl.replace(/^role:/,""),opts.phase);
state.agents++;
const p2=prompt+"\nYour previous result was refused: "+d.msg+". Return the whole object again.";
let r2=await roleAgent(role,rl,p2,opts);
if(r2==null)r2=await roleRetry(role,rl,p2,opts);
if(r2==null)halt(ROLE_AGENT[role]===JUDGE_AGENT?"t":"s","failed","agent "+rl+" returned no result");
gate(role+": contract drift ("+d.detail+"); retried once");
return withheldReply(role,r2,note);
}
function roleStatusText(role,r){
return role+" returned "+r.status+": "+(r.reason||"no reason");
}
function checkRole(role,r){
const drift=contractProblem(role,r);
if(!drift)return r;
if(r.status==="failed"||r.status==="needs_human")
halt("s",r.status,roleStatusText(role,r)+" (also: "+drift+")","role");
halt("s","needs_human",drift,"contract");
}
function jsType(v){
return v===null?"null":Array.isArray(v)?"array":typeof v;
}
function typeMatches(prop,v){
if(!prop||prop.type===undefined)return true;
const types=[].concat(prop.type);
if(v===null)return types.indexOf("null")>=0;
const t=jsType(v);
return types.some((x)=>x===t||(x==="integer"&&t==="number"&&Number.isInteger(v)));
}
function schemaMiss(sc,v,at){
if(!sc||typeof sc!=="object")return null;
if(sc.type!==undefined&&!typeMatches(sc,v))return at+": type "+jsType(v);
if(sc.enum&&v!==null&&sc.enum.indexOf(v)<0)return at+": value "+JSON.stringify(v);
if(Array.isArray(v)){
if(typeof sc.maxItems==="number"&&v.length>sc.maxItems)return at+": over "+sc.maxItems+" entries";
if(sc.items)for(let i=0;i<v.length;i++){
const m=schemaMiss(sc.items,v[i],at+"["+i+"]");
if(m)return m;
}
}else if(v&&typeof v==="object"){
for(const k of sc.required||[])if(!(k in v))return at+": missing "+k;
const props=sc.properties||{};
for(const k of Object.keys(v)){
const sub=Object.prototype.hasOwnProperty.call(props,k)?props[k]:sc.additionalProperties;
if(sub===false)return at+": unknown key "+k;
const m=schemaMiss(sub,v[k],at?at+"."+k:k);
if(m)return m;
}
}
return null;
}
function requireOk(who,r,note){
if(r.status==="ok")return r;
halt("s",r.status==="failed"?"failed":"needs_human",who+" returned "+r.status+": "+(note||r.reason||"no reason"),"role");
}
async function hasher(label,worktree,testFiles,phaseName,baseTree){
const inputs={worktree,test_files:testFiles,scratch_dir:scratchOf(worktree),own_refs:state.ownRefs||null};
if(baseTree)inputs.base_tree=baseTree;
const r=await dispatch(label,hasherPrompt(inputs),{
schema:HASHER_SCHEMA,
agentType:JUDGE_AGENT,
phase:phaseName,
digest:baseTree?"hasher:base":"hasher",
});
const h=r.hashes;
const mapsOk=
!!h&&HASH_MAPS.every((m)=>h[m]&&typeof h[m]==="object")&&listOr0(h.suspicious);
const fp=r.fingerprint;
if(r.status!=="ok"&&typeof r.reason==="string"&&r.reason.indexOf(RELAY_CAP_MARK)>=0){
const m=/^FLEET_HASHER_RELAY_CAP: the hasher output is over the 65536-byte relay cap \(\d+ bytes; largest: ([a-z]+ \d+ keys(?:, [a-z]+ \d+ keys){0,2})\)$/.exec(r.reason.trim());
halt("s","needs_human","hasher "+label+": the hasher output is over the 65536-byte relay cap"+(m?" (largest: "+m[1]+")":"")+"; a relayed field grows with this repo (run-state refs under refs/fleet/, suspicious or changed paths), so the run cannot relay it","relay-size");
}
if(r.status!=="ok"||!fp||!fp.head||!fp.tree||!mapsOk||(baseTree&&!listOr0(r.changed)))
halt("s","failed","hasher "+label+" failed: "+(r.reason||"incomplete output"));
requireProgram(r,"hasher","hasher "+label);
if(!relayDigestOk(r,progKeys(baseTree?"hasher:base":"hasher"),"hasher"))
halt("s","failed","hasher "+label+" failed: the relayed maps do not match the program's digest (a key was dropped or changed in the copy)");
const sm=scriptsSummaryProblem(r.scripts,state.scriptsDir);
if(sm)halt("s","needs_human","hasher "+label+": "+sm,"hash");
const dir=scratchOf(worktree)+"/hashes/";
const view={};
for(const m of HASH_MAPS){
const g=h[m];
const fileOk=typeof g.file==="string"&&(m==="ignored"?new RegExp("^"+escapeRe(dir+"ignored-")+"[0-9a-f]{64}\\.json$").test(g.file):g.file===dir+m+"-"+g.sha256+".json");
const extraOk=m==="ignored"?g.settings===null||typeof g.settings==="string":m==="git"?!!g.inline&&typeof g.inline==="object"&&Object.keys(g.inline).every((k)=>(k==="core.hooksPath"||k.indexOf(FLEETREF)===0)&&typeof g.inline[k]==="string"):true;
if(!Number.isInteger(g.count)||g.count<0||!SHA256_RE.test(g.sha256)||!fileOk||!extraOk)
halt("s","failed","hasher "+label+" failed: the "+m+" summary "+JSON.stringify(g)+" is not {count, sha256, file"+(m==="ignored"?", settings":m==="git"?", inline":"")+"} under "+dir);
HASH_FILES[m+":"+g.sha256+"/"+g.count]=g.file;
view[m]=Object.assign({[MAP_ALL]:g.sha256+"/"+g.count},m==="git"?g.inline:{});
if(m==="ignored"&&g.settings!==null)view[m][SETTINGS_LOCAL]=g.settings;
}
const rr=Object.keys(view.git).filter((k)=>k.indexOf(FLEETREF+"refs/replace/")===0);
if(rr.length)halt("s","needs_human","hasher "+label+": "+rr[0].slice(FLEETREF.length)+" exists; replacement objects could change what a sealed object id reads as","refs");
const own=state.ownRefs||null;
const fr=r.foreign_refs;
const mine=(n)=>!!own&&own.some((p)=>n.indexOf(p)===0);
if(canonical(r.own_refs===undefined?null:r.own_refs)!==canonical(own))
halt("s","failed","hasher "+label+" failed: the relayed own ref prefixes "+JSON.stringify(r.own_refs)+" are not this run's "+JSON.stringify(own));
if(!fr||!Number.isInteger(fr.count)||(!own&&fr.count)||!SHA256_RE.test(fr.sha256)||fr.file!==dir+"foreignrefs-"+fr.sha256+".json"||
!Array.isArray(fr.sample)||fr.sample.length!==Math.min(3,fr.count)||!fr.sample.every((n)=>typeof n==="string"&&n.indexOf("refs/fleet/")===0&&!mine(n)))
halt("s","failed","hasher "+label+" failed: the foreign_refs summary "+JSON.stringify(fr)+" is not {count, sha256, file, sample} under "+dir);
const stray=own&&Object.keys(view.git).find((k)=>k.indexOf(FLEETREF+"refs/fleet/")===0&&!mine(k.slice(FLEETREF.length)));
if(stray)halt("s","failed","hasher "+label+" failed: the inline git map holds another run's ref "+stray.slice(FLEETREF.length));
if(own){
const seen=state.foreignRefs;
const now=fr.sha256+"/"+fr.count;
if(seen&&seen.at!==now&&!seen.logged[seen.at+">"+now]){
seen.logged[seen.at+">"+now]=true;
gate("another fleet run's refs changed: "+seen.at.split("/")[1]+" -> "+fr.count+" refs ("+seen.at.slice(0,12)+" -> "+fr.sha256.slice(0,12)+"; sample: "+(fr.sample.join(", ")||"none")+"; files: "+seen.file+" -> "+fr.file+"); not this run's, ignored (ADR-1235)");
}
state.foreignRefs={at:now,file:fr.file,logged:seen?seen.logged:{}};
}
const out=Object.assign({},r,{hashes:Object.assign({},h,view,{suspicious:await relayPaged(label,h.suspicious,"suspicious",worktree,phaseName)})});
if(baseTree){
out.changed=await relayPaged(label,r.changed,"changed",worktree,phaseName);
if(r.added!=null)out.added=await relayPaged(label,r.added,"added",worktree,phaseName);
}
return out;
}
const PAGE_CP=32000;
const PAGES_MAX=20;
const MAX_PAGE_READS=200;
const PAGE_RE=/^infra:page:/;
const PAGE_SCHEMA={type:"object",required:["status","reason"],properties:{status:STATUS_PROP,reason:STR,page:{type:"object",properties:{index:INT,count:INT}},text:STR,args:STRS,digest:STR}};
const listOr0=(v)=>Array.isArray(v)||(!!v&&typeof v==="object");
function pagePrompt(inputs){
return(
INFRA_STEP+"read one page of a path list file"+READ_ONLY_NO+"fetch, no push"+ONE_CMD+".\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("hasher",["page",inputs.file,String(inputs.page)])+
"\n"+
PRINTS_ONE+printsKeys("hasher:page")+'. Return {status: "ok", reason, '+returnKeys("hasher:page")+'} with those values copied exactly: every key, the text character for character, nothing dropped or shortened (the script recomputes the digest and fails the step on any difference). '+
'If the command exits non-zero, return {status: "failed", reason: <its stderr>}.'
);
}
async function relayPaged(label,v,key,worktree,phaseName,item,sg){
const bad=(msg)=>halt("s",sg?"needs_human":"failed",msg,sg);
if(Array.isArray(v))return v;
const file=scratchOf(worktree)+"/pages/"+key+"-"+(v&&v.sha256)+".json";
if(!v||typeof v!=="object"||Object.keys(v).sort().join()!=="count,file,pages,sha256"||!Number.isSafeInteger(v.count)||v.count<0||!SHA256_RE.test(v.sha256)||!Number.isSafeInteger(v.pages)||v.pages<1||v.file!==file)
bad(label+": the "+key+" list "+String(JSON.stringify(v)).slice(0,300)+" is not a list nor {count, sha256, pages, file} under "+scratchOf(worktree)+"/pages/");
if(v.pages>PAGES_MAX)
halt("s","needs_human",label+": the "+key+" list ("+v.count+" entries) is "+v.pages+" pages of "+PAGE_CP+" characters, over the cap of "+PAGES_MAX+"; the run cannot relay it","relay-size");
let text="";
for(let k=1;k<=v.pages;k++){
const pl="infra:page:"+label+":"+key+":"+k;
if(state.pages+1>MAX_PAGE_READS)halt("s","needs_human","page read cap "+MAX_PAGE_READS+" reached: "+state.pages+" page reads in this run; "+pl+" not run","cap");
const args=[file,String(k)];
const r=await dispatch(pl,pagePrompt({file,page:k}),{schema:PAGE_SCHEMA,agentType:JUDGE_AGENT,phase:phaseName});
const pg=r.page;
const why=
r.status!=="ok"?"returned "+r.status+": "+String(r.reason||"no reason").slice(0,300)
:(!relayDigestOk(r,progKeys("hasher:page"),"hasher")?"the relayed page"+NOT_DIGEST
:canonical(r.args)!==canonical(args)?OTHER_ARGS+" ("+String(JSON.stringify(r.args)).slice(0,300)+")"
:!pg||pg.index!==k||pg.count!==v.pages||typeof r.text!=="string"?"the page is not page "+k+" of "+v.pages:null);
if(why)bad(pl+": "+why);
text+=r.text;
}
let xs=null;
try{
xs=sha256Hex(text)===v.sha256?JSON.parse(text):null;
}catch(e){
xs=null;
}
if(!Array.isArray(xs)||xs.length!==v.count||!xs.every(item||((x)=>typeof x==="string")))
bad(label+": the joined pages of the "+key+" list do not hash to page 0's sha256 "+v.sha256.slice(0,12)+" or do not hold its "+v.count+" entries; no re-read");
gate(label+": the "+key+" list read in "+v.pages+" page(s) ("+v.count+" entries, sha256 "+v.sha256.slice(0,12)+")");
return xs;
}
const BUILD_ENV_HINT=
" (likely cause: a build or test command ran without the fleet build env, test_env_prefix, so build output or a cache such as target/ or __pycache__ changed in the worktree)";
async function expandKeys(keys,a,b,tag,phaseName,errGate,allow){
const maps=keys.filter((x)=>x.key===MAP_ALL).map((x)=>x.map);
if(!maps.length)return keys;
const args=[];
const full={};
let why=null;
for(const m of maps){
const f=[HASH_FILES[m+":"+a[m][MAP_ALL]],HASH_FILES[m+":"+b[m][MAP_ALL]]];
if(!f[0]||!f[1])why="no file for a state of the "+m+" map";
else{
full[m]=f.map(fileHex);
if(!args.length)args.push(f[0].replace(/\/hashes\/[^/]+$/,""));
args.push(m,full[m][0].slice(0,12),full[m][1].slice(0,12));
}
}
const ok={};
for(const k of allow||[])ok[k]=true;
if(allow&&allow.length&&args.length)args.splice(1,0,"--allow",JSON.stringify(allow.map((k)=>"files:"+k)));
let r=null;
if(!why){
reserve(1,"infra:hash-diff:"+tag);
r=await softDispatch("infra:hash-diff:"+tag,hashDiffPrompt({args}),{schema:INFRA_SCHEMA,agentType:JUDGE_AGENT,phase:phaseName,digest:"hash_diff",args});
const digestOk=!!r&&r.status==="ok"&&relayDigestOk(r,progKeys("hash_diff"),"hash_diff");
const argsOk=digestOk&&canonical(r.args)===canonical(args);
const relayed=argsOk&&canonical(r.resolved)===canonical(full);
const rowOk=(w)=>Array.isArray(w)&&w.length===3&&maps.indexOf(w[0])>=0&&typeof w[1]==="string"&&KEY_KINDS.indexOf(w[2])>=0;
const isOk=(w)=>w[0]==="files"&&ok[w[1]]===true;
const rowsOk=
relayed&&Number.isInteger(r.total)&&Array.isArray(r.changed)&&r.changed.length<=r.total&&r.changed.every((w)=>rowOk(w)&&!isOk(w))&&
Number.isInteger(r.allowed_changed)&&Array.isArray(r.allowed)&&r.allowed.length<=r.allowed_changed&&r.allowed.every((w)=>rowOk(w)&&isOk(w));
const listed=rowsOk?r.changed.concat(r.allowed):[];
why=!r?"no result":r.status!=="ok"?"the step returned "+r.status+": "+String(r.reason||"no reason").slice(0,300):!digestOk?"the relay"+NOT_DIGEST:!argsOk?OTHER_ARGS+" than the workflow sent":!relayed?"the program read other map files than the summaries name":typeof r.error==="string"&&r.error?r.error
:!rowsOk?"no usable key list"
:!maps.every((m)=>canonical(r.counts&&r.counts[m])===canonical([countOf(a[m]),countOf(b[m])]))?"a map file does not hold its relayed count"
:r.total===0&&r.allowed_changed===0?"no key listed although the digests differ"
:r.total===r.changed.length&&r.allowed_changed===r.allowed.length&&maps.find((m)=>!listed.some((w)=>w[0]===m))?"the "+maps.find((m)=>!listed.some((w)=>w[0]===m))+" map changed but no key of it is listed":null;
}
if(why&&errGate)halt("s","needs_human","hasher maps "+tag+": the "+maps.join(", ")+" map(s) changed and the key list is unavailable: "+why+"; a key is never routed unseen",errGate);
const out=[];
for(const x of keys){
if(x.key!==MAP_ALL)out.push(x);
else if(why)out.push(Object.assign({},x,{unavailable:why,before:a[x.map],after:b[x.map]}));
else{
const rows=r.changed.concat(r.allowed).filter((w)=>w[0]===x.map);
for(const w of rows)out.push({map:w[0],key:w[1],name:keyName(w[0],w[1]),kind:w[2],expanded:true});
if(x.map===maps[maps.length-1]&&r.total>r.changed.length)out.push({map:x.map,key:MAP_ALL,more:r.total-r.changed.length,expanded:true});
}
}
out.allowedMore=!why&&r?r.allowed_changed-r.allowed.length:0;
return out;
}
function keyNames(keys){
const names=keys.map(violationName);
let last=-1;
keys.forEach((x,i)=>{
if(x.map==="ignored"&&(x.expanded||x.unavailable))last=i;
});
if(last>=0)names[last]+=BUILD_ENV_HINT;
return names;
}
async function infra(label,prompt,phaseName,agentType,digest,args,route,note){
const opts={schema:INFRA_SCHEMA,phase:phaseName};
if(agentType)opts.agentType=agentType;
if(digest)opts.digest=digest;
if(args)opts.args=args;
const r=await dispatch(label,prompt,opts);
if(r.status!=="ok"&&!programErrorRelay(r,digest||route,args))halt("s",r.status==="failed"?"failed":"needs_human",label+" returned "+(note&&["failed","needs_human"].indexOf(r.status)<0?"(withheld)":r.status)+": "+(note||r.reason||"no reason"));
if(r.status!=="ok"){
gate(label+": the agent returned "+r.status+" for the program's own error; its error branch decides");
return Object.assign({},r,{status:"ok"});
}
return r;
}
const ERROR_BRANCH_PROGRAMS=["ruleset_surface","hook_surface","pr_state","ci_watch","orch_scan","policy","precommit_ids","pr_body_block","pr_test_block"];
function programErrorRelay(r,digest,args){
const name=typeof digest==="string"?digest.split(":")[0]:null;
if(!r||r.status!=="failed"||ERROR_BRANCH_PROGRAMS.indexOf(name)<0||progKeys(digest).indexOf("error")<0)return false;
if(typeof r.error!=="string"||!r.error)return false;
return relayDigestOk(r,progKeys(digest),name)&&Array.isArray(args)&&canonical(r.args)===canonical(args);
}
async function judged(role,label,roundTag,inputs,worktree,phaseName,pre,files,opts){
const before=pre||(await hasher(opts&&opts.preLabel?opts.preLabel:"hasher:fp-pre:"+roundTag,worktree,files,phaseName));
const r=await callRole(role,label,inputs,phaseName,JUDGE_AGENT,true,false,opts&&opts.buildKeys);
const after=await hasher("hasher:fp-post:"+roundTag,worktree,files,phaseName);
if(!sameState(before,after,worktree)){
let what=[];
if(before.fingerprint.head!==after.fingerprint.head)what.push("HEAD");
if(before.fingerprint.tree!==after.fingerprint.tree)what.push("tree");
what=what.concat(keyNames(await expandKeys(changedKeys(before.hashes,after.hashes,worktree),before.hashes,after.hashes,roundTag,phaseName)));
halt("s","needs_human","judge mutated worktree: "+role+" ("+label+") changed "+logPath(what.join(", "))+"; verdict discarded","fingerprint");
}
checkRole(role,r);
collect(role,r);
if(!(opts&&opts.allowNotOk))requireOk(role,r);
let claimGreen=false;
if(role==="fleet-code-judge"&&opts&&opts.suiteRecord&&r.status==="ok"){
const own=r.suite_result&&typeof r.suite_result==="object"?r.suite_result:{};
const red=(Number.isInteger(own.exit_code)&&own.exit_code!==0)||(Number.isInteger(own.failed)&&own.failed>0)||(Number.isInteger(own.errors)&&own.errors>0);
const recRed=opts.suiteRecord.red===true;
claimGreen=recRed&&!red&&own.exit_code===0&&Number.isInteger(own.passed)&&own.passed>0&&own.failed===0;
const rec=Object.assign({},opts.suiteRecord);
delete rec.red;
if(!red)r.suite_result=rec;
gate(label+": suite_result "+(red?"kept (the judge reports a failing run of its own)":recRed?"from the red suite record"+(claimGreen?" (the judge claims a green run of its own)":""):"from the suite record"));
}
if(role==="fleet-code-judge"&&r.verdict==="fix_code"){
const isTag=(f)=>
!!f&&f.target==="code"&&f.criterion==null&&typeof f.finding==="string"&&f.finding.startsWith("review ")&&
f.finding.indexOf(" ",7)>7&&f.finding.slice(7,f.finding.indexOf(" ",7)).indexOf("[")<0&&f.finding.slice(f.finding.indexOf(" ",7)+1).startsWith(BODY_TAG+" ");
const rest=(r.routed_findings||[]).filter((f)=>!isTag(f));
const sr=r.suite_result||{};
const failing=!(Number.isInteger(sr.exit_code)&&sr.exit_code===0)||(sr.failed!=null&&sr.failed!==0)||(sr.errors!=null&&sr.errors!==0);
if(rest.length<(r.routed_findings||[]).length&&(rest.length||!failing)){
gate(label+": "+((r.routed_findings||[]).length-rest.length)+" "+BODY_TAG+" review finding(s) dropped (a PR-body fix, not a code fix)"+(!rest.length?"; fix_code -> approve (suite passed)":""));
r.routed_findings=rest;
if(!rest.length)r.verdict="approve";
}
}
return{r,state:after,claimGreen};
}
function finish(status,reason){
return{
status,
reason,
mode:state.mode,
branch:state.branch,
pr_url:state.pr?state.pr.pr_url:null,
pr_number:state.pr?state.pr.pr_number:null,
path:state.path,
rounds:{tests:state.rounds.tests,code:state.rounds.code},
agents:state.agents,
capped_agents:capped(),
loopbacks:state.loop?state.loop.loopbacks:null,
gates_not_run:state.gatesNotRun,
...(state.advisories&&state.advisories.length?{advisories:state.advisories}:{}),
...(state.judgeAdvisories&&state.judgeAdvisories.length?{judge_advisories:state.judgeAdvisories}:{}),
stop_gate:status==="ok"||status==="awaiting_confirmation"?null:state.stopGate,
stop_class:status==="ok"||status==="awaiting_confirmation"?null:state.stopClass||"safety",
review:state.review,
role_sha256:state.roleSha,
refreeze_log:state.refreezeLog,
gate_log:state.gateLog,
memory_notes:state.findings,
follow_ups:state.followUps||[],
warnings:state.warnings||[],
...(state.ci?{ci:state.ci}:{}),
...(state.ciWriteBack?{ci_write_back:state.ciWriteBack}:{}),
...(state.unattended?{unattended:true,unattended_source:state.unattended,auto_decisions:state.autoDecisions}:state.autoDecisions.length?{auto_decisions:state.autoDecisions}:{}),
...(state.options&&status==="needs_human"?{options:state.options}:{}),
recover:recoverOf(status),
};
}
function recoverOf(status){
if(status==="ok"||status==="awaiting_confirmation")return null;
const c=state.stopClass||"safety";
if(c==="judgment")return{class:c,action:"ask",options:state.options||[]};
if(c==="mechanical"&&state.buildRef)return{class:c,action:"resume_build",args:{mode:"build",plan_ref:state.buildRef}};
if(c!=="transient")return{class:c==="mechanical"?c:"safety",action:"none"};
const no=(why)=>({class:c,action:"none",why});
if(state.rerunOf)return no("this run is already the automatic re-run of run "+state.rerunOf);
const plan=state.launch==="plan"&&!state.buildRef&&!state.planRef;
const auto=state.launch==="plan"||state.buildRef!==state.launchRef;
const why=resumeBlock(()=>{
if(!auto||!state.relaxed||!state.relaxed.length)return null;
if(!state.sealedRelaxed)return"a relaxed re-plan whose plan ref was sealed before 8.9.2 (no sealed relaxed list): build mode cannot re-check its deviations";
if(canonical(state.sealedRelaxed)!==canonical(state.relaxed))return"a re-plan changed the relaxed list; build mode cannot re-check it";
return null;
});
if(why)return no(why);
const a={mode:state.launch};
if(plan){
if(state.checkpoint)a.checkpoint=state.checkpoint;
}else if(state.launch!=="probe"){
a.mode="build";
a.plan_ref=state.buildRef||state.planRef;
if(auto)a.confirm="auto";
if(!state.milestone&&state.freezeDigest)a.freeze_digest=state.freezeDigest;
}
a.rerun_of=state.nonce;
return{class:c,action:"rerun",args:a};
}
const BY_HAND="clean the worktree by hand, then build with plan_ref and without freeze_digest";
function finishStop(e){
enter("STOP");
state.stopClass=state.stopLog.slice(e.seq+1).reduce(worse,e.cls||"safety");
state.stopGate=e.gate;
state.options=e.options;
const status=e.status;
const reason=e.reason;
const out=finish(status,reason);
if(state.relaunch)out.relaunch=state.relaunch;
if(state.checkpoint)out.checkpoint=state.checkpoint;
if(state.unverifiedPlanRef&&status!=="ok"&&status!=="awaiting_confirmation"){
out.plan_ref=state.unverifiedPlanRef;
out.plan_ref_verified=false;
out.reason=reason+" (plan_ref "+state.unverifiedPlanRef.plan_ref+" at "+state.unverifiedPlanRef.plan_commit+" returned unverified)";
}
const usable=!resumeBlock();
const refLive=!resumeBlock(null,true);
if(state.freezeDigest&&status!=="ok"&&status!=="awaiting_confirmation"){
if(refLive&&!state.freezeRefrozen)out.freeze_digest=state.freezeDigest;
if(!out.plan_ref&&state.freezePlanRef&&refLive)out.plan_ref=state.freezePlanRef;
}
if(!out.plan_ref&&state.buildRef&&state.buildRef!==state.launchRef&&refLive&&!reason.startsWith("plan ref missing or changed; ")&&status!=="ok"&&status!=="awaiting_confirmation")out.plan_ref=state.buildRef;
if(out.plan_ref&&!out.freeze_digest&&!usable&&resumeBlock()!==PR_UPDATED_WHY&&out.recover&&out.recover.action==="none"&&out.recover.why)out.recover.why+="; "+BY_HAND;
return sinkOut(out);
}
function cleanRepo(r){
const s=typeof r==="string"?r.replace(/\/+$/,""):"";
return s&&s.charAt(0)==="/"?s:"";
}
function layout(names,repo){
return layoutKey(names.taskId+"-"+names.slug,repo);
}
function ownRefPrefixes(names,lay){
return["refs/fleet/"+names.taskId+"/","refs/fleet/"+lay.key+"/"];
}
function layoutKey(key,repo){
const root=repo+"/.claude/worktrees/fleet-"+key;
return{key,branch:"fleet/"+key,root,mainWt:root+"/main",scratch:root+"/scratch"};
}
function workflowShadowCheck(w,sjCwd){
const ok=!!w&&typeof w==="object"&&canonical(w.args)==="[]"&&typeof w.cwd==="string"&&[w.shadows,w.undecided,w.dirs,w.candidates].every((l)=>Array.isArray(l)&&l.every((x)=>typeof x==="string"))&&
relayDigestOk(w,progKeys("workflow_shadow"),"workflow_shadow");
if(!ok)halt("s","needs_human","preflight: no digest-checked workflow_shadow relay, so a user or project workflow that replaces "+PLUGIN_NAME+":build-engine or "+RUN_WORKFLOW+" is not ruled out; run /build-task again","contract");
const list=(l)=>l.slice(0,5).map((x)=>JSON.stringify(advText(x,200))).join(", ")+(l.length>5?" (+"+(l.length-5)+" more)":"");
if(sjCwd===null||w.cwd!==sjCwd)
halt("s","needs_human","preflight: workflow_shadow ran in "+list([w.cwd])+", not in the session's start directory ("+(sjCwd===null?"unknown: no digest-checked session_project":list([sjCwd]))+"); run /build-task again","contract");
const want=[];
for(let d=w.cwd;;d=d.slice(0,d.lastIndexOf("/"))||"/"){
want.push((d==="/"?"":d)+"/.claude/workflows");
if(d==="/"||d.charAt(0)!=="/")break;
}
const missing=want.filter((d)=>w.candidates.indexOf(d)<0);
if(missing.length||!/^\/.+\/workflows$/.test(w.candidates[0]||""))
halt("s","needs_human","preflight: workflow_shadow did not list every workflow dir of the start-dir walk: "+(missing.length?list(missing)+" is missing":"no user workflow dir first")+"; run /build-task again","contract");
const extra=w.dirs.filter((d)=>w.candidates.indexOf(d)<0);
if(extra.length)halt("s","needs_human","preflight: workflow_shadow read "+list(extra)+", which it did not list; run /build-task again","contract");
if(w.shadows.length)
halt("s","needs_human","preflight: a user or project workflow file has a meta.name that starts "+PLUGIN_NAME+": and would run in place of the fleet's own workflow: "+list(w.shadows)+"; rename its meta.name or move the file, then run /build-task again","contract");
if(w.undecided.length)
halt("s","needs_human","preflight: workflow_shadow could not read the meta.name of these user or project workflow files (fail closed): "+list(w.undecided)+"; check that none names "+PLUGIN_NAME+":*, fix or move them, then run /build-task again","contract");
gate("workflow shadow check: no user or project workflow in the start-dir walk names "+PLUGIN_NAME+":* ("+w.dirs.length+" workflow dir(s) read from "+logPath(w.cwd)+")");
}
async function preflightStep(repo){
phase("Preflight");
const preOpts={schema:PREFLIGHT_SCHEMA,agentType:JUDGE_AGENT,phase:"Preflight"};
let pre=await dispatch("preflight",preflightPrompt({repo}),preOpts);
let sp=scriptsProbeOf(pre.scripts_probe,pre.scripts_dir);
if(sp.relay){
gate("preflight: the agent "+sp.relay+"; retried once");
pre=await dispatch("preflight:relay-retry",preflightPrompt({repo})+"\nRetry: the workflow found that the "+sp.problem+". Copy every output line of the probe command into scripts_probe, one array item per line, in order, every sha256sum line included; never a summary or a sentence in place of lines.",preOpts);
sp=scriptsProbeOf(pre.scripts_probe,pre.scripts_dir);
if(sp.relay)halt("s","needs_human","preflight: "+sp.problem+" (after one retry); the scripts on disk were not checked, so re-run /build-task","contract");
}
if(sp.problem)halt("s","needs_human","preflight: scripts_dir unusable: "+sp.problem+"; install "+PLUGIN_NAME+" "+FLEET_VERSION+" from the marketplace, then run /reload-plugins"+RELOAD_HINT,"contract");
state.scriptsDir=sp.dir;
state.rolesDir=sp.rolesDir;
gate("scripts_dir: "+state.scriptsDir);
gate("roles_dir: "+state.rolesDir);
const prp=pathRelayProblem(pre.path_check,[repo]);
if(prp){
const up=RETRY_UP[infraModel("preflight")];
gate("preflight: no usable path_check"+prp+"; checking once more on "+up);
pathRecheckEnd(await pathRecheckOne("preflight","infra:path-check:preflight:relay-retry",up,"Preflight",repo));
}else pathCheck(pre.path_check,repo);
const census=Array.isArray(pre.ledger_tools)?pre.ledger_tools.filter((x)=>typeof x==="string"):null;
state.ledgerTools=census?LEDGER_TOOLS.filter((n)=>census.indexOf(n)>=0):[];
const semiFree=(s,n)=>Array.from(advText(s,n),(ch)=>(ch.normalize("NFKC").includes(";")?"?":ch)).join("");
const drops=census?[...new Set(pre.ledger_tools.filter((x)=>LEDGER_TOOLS.indexOf(x)<0))]:[];
const dropped=drops.slice(0,5).map((x)=>(typeof x==="string"&&semiFree(x,100))||"?");
const odd=census?"":typeof pre.ledger_tools==="string"?pre.ledger_tools:JSON.stringify(pre.ledger_tools===undefined?null:pre.ledger_tools);
gate("ledger tools: "+(state.ledgerTools.length?state.ledgerTools.join(", "):"none")+"; advisory"+(drops.length?"; dropped: "+JSON.stringify(dropped)+(drops.length>5?" (+"+(drops.length-5)+" more)":""):"")+(census?"":"; census not a list: "+JSON.stringify(semiFree(odd,200))));
const sj=pre.session_project;
const sjOk=!!sj&&typeof sj==="object"&&canonical(sj.args)==="[]"&&(sj.project===null||typeof sj.project==="string")&&relayDigestOk(sj,progKeys("session_project"),"session_project");
state.sessionProject=sjOk&&sj.project?sj.project:null;
gate("session yaadgaar project: "+(sjOk?JSON.stringify(state.sessionProject)+" ("+sj.source+" of "+logPath(sj.cwd)+")":"unknown (no digest-checked session_project)"));
if(sjOk&&String(sj.cwd).indexOf(repo+"/.claude/worktrees/")===0)
gate("WARN session_project ran in "+logPath(sj.cwd)+" (a worktree under the repo): a cd there is ignored; start the session in the directory you mean");
workflowShadowCheck(pre.workflow_shadow,sjOk?sj.cwd:null);
await censusStep(repo);
state.repo=repo;
for(const role of ROLES){
const line=ROLE_DISPATCH[role];
const t=parseDispatch(line);
if(!t)halt("s","needs_human","role "+role+" has no usable DISPATCH line ("+JSON.stringify(line||null)+"); no tier is hardcoded","contract");
state.models[role]=t;
gate("model: "+role+" -> "+t.model+(t.fallback?" (fallback "+t.fallback+")":""));
}
state.roleSha=Object.assign({},ROLE_SHA256);
state.preflightRecord={fleet_version:FLEET_VERSION,role_sha256:Object.assign({},ROLE_SHA256)};
state.rolesLoaded=true;
gate("preflight: all "+ROLES.length+" role files at their ROLE_SHA256 pins ("+PLUGIN_NAME+" "+FLEET_VERSION+")");
}
function gateCensus(g,repo){
const ok=!!g&&typeof g==="object"&&canonical(g.args)===canonical([repo,AUDIT_IMAGE])&&relayDigestOk(g,progKeys("gate_tools"),"gate_tools")&&
strsOf(g.languages)&&!!g.matrix&&typeof g.matrix==="object"&&g.languages.every((l)=>!!g.matrix[l]&&typeof g.matrix[l]==="object")&&!!g.container&&typeof g.container==="object";
state.gateTools=ok?g:null;
if(!ok)return false;
for(const l of g.languages)gate(censusLine(g,l));
gate("gate census security: "+(g.container.present===true?g.container.runtime+" "+AUDIT_IMAGE:"not available: "+g.container.reason));
return true;
}
const GATE_TOOLS_SCHEMA={type:"object",required:["status","reason"],properties:{status:STATUS_PROP,reason:STR,gate_tools:PROGRAM_OUTPUT}};
function agentReason(r){
const t=r&&typeof r==="object"&&typeof r.reason==="string"&&r.reason?r.reason:"no reason";
return JSON.stringify(Array.from(t).map((c)=>(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(c)?" ":c)).slice(0,200).join(""));
}
const CENSUS_RULE="; run it exactly as written: no shell variable, no cd, no prefix, no wrapper, no other quoting";
function censusAgent(label,model,repo,again){
state.agents++;
const ic=infraCall(label,INFRA_STEP+"the gate tool census"+again+". Read only; no edits"+ONE_CMD+CENSUS_RULE+".\n"+inputsLine({repo})+RUN_600S+progCmd("gate_tools",[repo,AUDIT_IMAGE])+"\n"+PRINTS_ONE+printsKeys("gate_tools")+": "+relayAs("gate_tools")+". Non-zero exit or not run -> status failed, gate_tools null, the error or refusal in reason.\nReturn {status, reason, gate_tools}.",{schema:GATE_TOOLS_SCHEMA,agentType:JUDGE_AGENT,phase:"Preflight"});
return relayT(ic.prompt,agentOpts(ic.opts,label,model));
}
async function censusStep(repo){
const first="infra:gate-tools:preflight";
state.census++;
const r0=await censusAgent(first,infraModel(first),repo,"");
const g=r0&&typeof r0==="object"?r0.gate_tools:null;
if(gateCensus(g,repo))return;
const own="; the census agent's reason: "+agentReason(r0);
const pg=g&&typeof g==="object"?g.program:null;
if(!pg||typeof pg!=="object"||pg.name!=="gate_tools"||!SHA256_RE.test(g.digest))
return gate("gate census unusable (no gate_tools relay: the program did not run; no retry): no gate tool available"+own+"; if a permission denial blocked it, add the allow rules (README: Census retry)");
const label=first+":relay-retry";
const up=RETRY_UP[infraModel(first)];
if(capped()+1>MAX_AGENTS)return gate("gate census unusable (no digest-checked gate_tools, no retry: agent cap "+MAX_AGENTS+"): no gate tool available"+own);
gate("warning: preflight: the gate_tools relay does not check out (args or digest); running the census once more on "+up+" ("+label+")");
const r=await censusAgent(label,up,repo,", again");
if(gateCensus(r&&typeof r==="object"?r.gate_tools:null,repo))return;
gate("gate census unusable (no digest-checked gate_tools after one retry): no gate tool available"+own+"; the retry agent's reason: "+agentReason(r));
}
function censusLine(g,l){
return"gate census "+l+": "+["coverage","mutation","security"].map((k)=>k+" "+g.matrix[l][k]).join(", ");
}
const REQ_GATES=[["coverage",/\bcoverage\b/i],["mutation",/\bmutation\b|\bmutants?\b/i],["security",/\bsec(?:urity)?[ _-]?scan|\bsecurity gate\b/i]];
const REQ_WORD_RE=/\b(?:enforce[sd]?|enforcing|requires?|required|requiring|must|mandatory)\b|\b100 ?%/i;
const REQ_OPTOUT_RE=/\b(?:does|do|is|are)\s*(?:not|n't)\s+(?:require|required|need|needed)\b|\bnot\s+required\b|\bno\s+need\s+for\b|\boptional\b/i;
const REQ_QUOTE_RES=[/(?<!\w)"[^"\n]*"(?!\w)/g,/(?<!\w)“[^“”\n]*”(?!\w)/g,/(?<!\w)`[^`\n]*`(?!\w)/g,/(?<!\w)‘[^‘’\n]*’(?!\w)/g,/(?<!\w)'[^'\n]*'(?!\w)/g];
const quotedReq=(q)=>(REQ_WORD_RE.test(q)&&REQ_GATES.some((r)=>r[1].test(q))?" "+REQ_GATES.filter((r)=>r[1].test(q)).map((r)=>r[1].exec(q)[0]).join(" ")+" ":q);
function unsupportedRequired(text){
const g=state.gateTools;
if(!g||!g.languages.length)return null;
const sents=String(text)
.split(/(?<=[.!?;])\s+|\n+/)
.map((x)=>REQ_QUOTE_RES.reduce((t,q)=>t.replace(q,quotedReq),x))
.filter((x)=>REQ_WORD_RE.test(x)&&(!REQ_OPTOUT_RE.test(x)||REQ_GATES.filter((r)=>r[1].test(x)).length>1));
for(const[k,re]of REQ_GATES){
if(sents.some((x)=>re.test(x))&&g.languages.every((l)=>g.matrix[l][k]==="unsupported"))
return{gate:k,reason:"the task requires the "+k+" gate, but the gate census reports it unsupported ("+g.languages.map((l)=>censusLine(g,l)).join("; ")+"); drop the requirement or install a "+k+" tool, then re-run"};
}
return null;
}
async function pushProbe(lay,ws){
await pathRecheck("push-probe","Workspace");
const label="infra:push-probe";
const args=["probe",lay.mainWt,ws.baseRef,lay.branch];
const r=await softDispatch(label,pushProbePrompt({main_worktree:lay.mainWt,branch:lay.branch,base_ref:ws.baseRef,args}),{
schema:PUSH_PROBE_SCHEMA,
agentType:JUDGE_AGENT,
phase:"Workspace",
});
const unknown=(why)=>gate("push access unknown: "+why+"; the real push is still gated");
if(!r)return unknown("the probe returned no result");
if(r.status!=="ok")return unknown("the probe returned "+r.status+": "+(r.reason||"no reason"));
const pp=programProblem(r,"push");
if(pp)return unknown(label+": "+pp);
if(!relayDigestOk(r,progKeys("push:probe"),"push")||canonical(r.args)!==canonical(args))
return unknown(label+": the relayed result"+NOT_DIGEST+" or args");
if(r.access==="denied")
halt("s","needs_human","no push access to origin for "+lay.branch+": "+JSON.stringify(r.auth_line||r.result)+" (git push --dry-run); fix the credentials or the remote, then run plan again","push");
if(r.access!=="ok")return unknown("dry run "+r.result+" (exit "+r.exit_code+")");
gate("push access ok: dry run "+r.result+" (exit "+r.exit_code+")");
}
async function workspaceStep(repo,lay,wopt){
phase("Workspace");
const ws=await infra(
"workspace",
workspacePrompt(Object.assign({
repo,
branch:lay.branch,
main_worktree:lay.mainWt,
scratch_dir:lay.scratch,
settings_local_json:settingsFor(lay.mainWt),
gh_args:[repo],
},wopt&&wopt.frozenResume?{frozen_resume:true}:{},wopt&&wopt.ffReused?{ff_reused:true}:{})),
"Workspace",
INFRA_AGENT,
);
if(!ws.default_branch||!ws.base_ref)halt("s","failed","workspace returned no default_branch/base_ref");
if(!ws.remote_slug)halt("s","needs_human","workspace found no origin remote owner/name (remote_slug)");
if(ws.default_branch===lay.branch)halt("s","needs_human","fleet branch equals the default branch "+ws.default_branch);
gate("workspace: "+(ws.created?"created ":"reused ")+lay.mainWt+" off "+ws.default_branch+" @ "+ws.base_ref);
if(ws.fast_forwarded===true)gate("workspace: fast-forwarded to origin/"+ws.default_branch);
const ex=ws.exclude;
if(ex)requireProgram(ex,"exclude_add","workspace");
if(ex&&strsOf(ex.added)&&canonical(ex.args)===canonical([repo].concat(EXCLUDE_LINES))&&relayDigestOk(ex,progKeys("exclude_add"),"exclude_add"))
gate("workspace: info/exclude "+(ex.added.length?"added "+ex.added.join(", "):"unchanged"));
else gate("warning: workspace: the info/exclude relay is unusable (no digest-checked exclude); git status may list fleet files");
const uc=ws.remote_url_check;
const urlOk=
!!uc&&typeof uc==="object"&&(uc.url===null||typeof uc.url==="string")&&canonical(uc.args)===canonical([repo])&&relayDigestOk(uc,progKeys("remote_url"),"remote_url");
if(!urlOk)gate("workspace: origin URL relay unusable (no digest-checked remote_url_check); no URL sealed or compared");
const gc=ws.gh_check;
const gp=ghCheckProblem(gc,[repo]);
const o=gp?null:gc.origin;
if(gp)gate("workspace: gh check unusable: "+gp+"; gh_cmd null");
else if(o===null)gate("workspace: no GitHub-hosted origin; gh_cmd null (no probe)");
state.gh={origin:o,repos:Object.assign({},state.gh&&state.gh.repos,gp?{}:gc.repos)};
const sameSlug=(a,b)=>String(a).toLowerCase().replace(/\.git$/,"")===String(b).toLowerCase().replace(/\.git$/,"");
if(o!==null&&!sameSlug(o,ws.remote_slug))
halt("s","needs_human","workspace: the digest-checked gh check read origin "+o+", but the workspace relayed remote_slug "+ws.remote_slug+"; check the origin remote of "+repo);
const slug=o!==null?o:ws.remote_slug;
if(o!==null)gate("workspace: GitHub command for "+slug+": "+(ghFor(slug).gh_cmd||"none")+(ghFor(slug).push?" (push)":" (no push)")+"; tried "+ghTried(slug));
return{defaultBranch:ws.default_branch,baseRef:ws.base_ref,remoteSlug:slug,remoteHost:typeof ws.remote_host==="string"?ws.remote_host:"",remoteUrl:urlOk&&typeof uc.url==="string"?uc.url:"",urlRead:urlOk};
}
const lockStep=(m,a)=>INFRA_STEP+m+" the run lock.\n"+inputsLine({task_id:a[1]})+RUN_EXACT+progCmd("parked",[m].concat(a))+"\n"+PRINTS_ONE+printsKeys("parked:"+m)+'. Return {status: "ok", reason, '+returnKeys("parked:"+m)+"}"+COPY_DIGEST;
const lockOk=(r,m,a)=>relayDigestOk(r,progKeys("parked:"+m),"parked")&&canonical(r.args)===canonical(a);
async function lockClaim(repo,task,ph){
if(state.lock)return;
const a=[repo,task,state.nonce,state.mode];
const r=await infra("infra:run-lock",lockStep("claim",a),ph,INFRA_AGENT);
requireProgram(r,"parked","infra:run-lock");
if(r.claimed===true)(state.lock={a:a.slice(0,3),path:r.lock,claimedAt:typeof r.claimed_at==="string"?r.claimed_at:null}),(state.rerunKey=[repo,task]);
if(!lockOk(r,"claim",a)||typeof r.claimed!=="boolean")halt("s","failed","infra:run-lock: relay off its digest or args");
const h=r.held_by||{};
if(!r.claimed)halt("s","needs_human","task "+task+" is held by run "+h.nonce+" ("+h.mode+", started "+h.started+"); a closed session does not end a run: check /workflows (or the run's task output) for run "+h.nonce+" before you delete "+r.lock);
gate("run lock "+r.lock+" claimed"+(r.stale?", stale one moved":""));
}
async function lockRelease(){
const l=state.lock;
state.lock=null;
if(!l)return;
const label="infra:run-lock:release";
let r=null;
try{
state.agents++;
const ic=infraCall(label,lockStep("release",l.a),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:"Cleanup"});
r=await agentT(ic.prompt,Object.assign({},ic.opts,{label,model:infraModel(label)}));
}catch(e){}
gate((r&&r.status==="ok"&&lockOk(r,"release",l.a)&&(r.released||r.absent)?"":"warning: not confirmed: ")+"run lock "+l.path+" released");
}
async function rerunGuard(out){
const rc=out&&out.recover;
if(!rc||rc.action!=="rerun")return out;
const no=(why)=>{
out.recover={class:rc.class,action:"none",why};
return out;
};
const k=state.rerunKey;
if(!k)return no("no task run lock was claimed, so the engine marker has no key");
const a=[k[0],k[1],state.nonce];
const label="infra:run-lock:rerun";
let r=null;
try{
state.agents++;
const ic=infraCall(label,lockStep("rerun",a),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:"Cleanup"});
r=await agentT(ic.prompt,Object.assign({},ic.opts,{label,model:infraModel(label)}));
}catch(e){
r=null;
}
if(!r||r.status!=="ok"||programProblem(r,"parked")||!lockOk(r,"rerun",a)||typeof r.marked!=="boolean")return no("the engine marker step failed (no digest-checked relay)");
if(r.marked===true&&r.blocked===null)return out;
if(r.blocked==="recent")return no("already re-run once (engine marker)");
return no("the engine marker is "+(r.blocked==="future"?"from the future":"unreadable or malformed")+" (engine marker)");
}
async function branchSlug(repo,names){
const args=[repo,names.taskId,names.source];
const r=await infra("infra:fleet-branch",INFRA_STEP+"list the local fleet branches of this task. Read only.\n"+inputsLine({repo,task_id:names.taskId,source:names.source})+RUN_EXACT+progCmd("fleet_branch",args)+"\n"+PRINTS_ONE+printsKeys("fleet_branch")+'. Return {status: "ok", reason, '+returnKeys("fleet_branch")+"}"+COPY_DIGEST,"Intake",JUDGE_AGENT,"fleet_branch",args);
requireProgram(r,"fleet_branch","infra:fleet-branch");
if(!relayDigestOk(r,progKeys("fleet_branch"),"fleet_branch")||canonical(r.args)!==canonical(args)||!strsOf(r.slugs)||!strsOf(r.owned)||r.owned.some((x)=>r.slugs.indexOf(x)<0))
halt("s","failed","infra:fleet-branch: the relay"+NOT_DIGEST+" or arguments");
const d=names.slug;
const s=r.owned.filter((x)=>x&&x===slugify(x));
if(r.slugs.some((x)=>x!==d&&s.indexOf(x)<0))gate("branch slug: fleet branches with no proof they are task "+names.taskId+"'s are not adopted: "+r.slugs.filter((x)=>x!==d&&s.indexOf(x)<0).join(", "));
const br=(x)=>"fleet/"+names.taskId+"-"+x;
if(!s.length||s.indexOf(d)>=0)return d;
if(s.length>1)halt("s","needs_human","several fleet branches of task "+names.taskId+" and none is "+br(d)+": "+s.map(br).join(", ")+"; delete the stale ones, then re-run plan");
gate("branch slug "+s[0]+" adopted from existing "+br(s[0])+" (intake gave "+d+")");
return s[0];
}
function briefProblem(b){
if(!b||typeof b!=="object")return"no brief";
if(typeof b.title!=="string"||!b.title.trim())return"brief has no title";
if(!Array.isArray(b.sources)||!b.sources.length)return"brief has no sources";
for(const src of b.sources){
if(!src||SOURCE_KINDS.indexOf(src.kind)<0)return"brief source kind "+JSON.stringify(src&&src.kind)+" is unknown";
if(typeof src.ref!=="string"||!src.ref)return"brief source has no ref";
}
if(!cleanRepo(b.repo))return"brief.repo must be an absolute path";
if(b.plan_path!=null){
if(typeof b.plan_path!=="string"||!normPath(b.plan_path))return"brief.plan_path is not a path";
if(b.plan_path.charAt(0)==="/"||normPath(b.plan_path).split("/").indexOf("..")>=0)
return"brief.plan_path must be relative to the repo";
if(normPath(b.plan_path).split("/").some((x)=>x.charAt(0)==="."||x==="scratch"||x==="parked"))
return"brief.plan_path "+b.plan_path+" is not a tracked repo path (under a dot dir, scratch or parked)";
}
return null;
}
const LEDGER="yaadgaar";
const RETIRED_REASON="the yadgar ledger is retired (every project's tasks live in yaadgaar)";
// LEDGER_ADAPTER_BEGIN
const LEDGER_TOOLS = ["mcp__yaadgaar__read_task"];
function ledgerAdapter(project, sources, tools) {
const kinds = (Array.isArray(sources) ? sources : []).map((s) => (s && s.kind) || "?");
const has = (n) => Array.isArray(tools) && tools.indexOf(n) >= 0;
const note = (n) => (has(n) ? null : "the preflight census did not list " + n + "; the steps try it");
if (kinds.indexOf("yaadgaar") >= 0) return { adapter: "yaadgaar", reason: note(LEDGER_TOOLS[0]) };
const why = [];
if (kinds.indexOf("ledger") >= 0) why.push("legacy ledger task: the yadgar ledger is retired (every project's tasks live in yaadgaar)");
if (kinds.some((k) => EXTERNAL_KINDS.indexOf(k) >= 0)) return { adapter: "tracker", reason: ["the marked tracker comment is the write-back"].concat(why).join("; ") };
return { adapter: "none", reason: why.length ? why.join("; ") : "no ledger task and no tracker source (" + kinds.join(", ") + "): nothing to write back" };
}
// LEDGER_ADAPTER_END
const NO_LEDGER_REASON="no task ledger available; give a URL, Jira key or text";
const RELAUNCH_REASON="relayed user request does not reference args.input";
function noLedgerStop(it,project){
const tried=Array.isArray(it.tried)?it.tried.filter((t)=>t&&typeof t==="object"):[];
if(it.status==="ok"||!tried.length||!tried.every((t)=>t.error==="absent"))return null;
return NO_LEDGER_REASON+" (census: "+JSON.stringify(state.ledgerTools)+"; this project's ledger needs "+LEDGER_TOOLS.join(" or ")+")";
}
const LEGACY_ID_RE=/^L\s*([0-9]+)$/i;
function legacySourceProblem(brief){
const s=brief.sources.find((x)=>x.kind==="ledger");
if(!s)return null;
return"source ledger:"+s.ref+" is a legacy yadgar ledger task: "+RETIRED_REASON+"; its migrated yaadgaar task carries the title prefix `L"+String(s.ref).replace(/^l\s*/i,"")+": `; pass that task's yaadgaar number";
}
const TASK_ID_INPUT_RE=/^(?:L|#|yaadgaar\s*#)?\s*[0-9]+$/i;
const PROJECT_ADVICE_RE=/\.yadgar\b|project[-_ ]?id/i;
const ADVICE_DROPPED="(dropped: it advised changing the repo's project identity; the ledger scope is args.project, never the repo)";
const LEDGER_CALL_RE=/\b(?:mcp__\w+__)?(?:task_get|task_list|read_task|find_tasks)\((?:\s*\w+=(?![^,()\s]*\.yadgar)[^,()\s=]*\s*(?:,(?=\s*\w+=)|(?=\))))*\)/g;
const ADVICE_MAX=4096;
function cutText(text){
return text.length>ADVICE_MAX?text.slice(0,ADVICE_MAX)+" (cut)":text;
}
function noAdvice(text){
const t=cutText(text);
return PROJECT_ADVICE_RE.test(t.replace(LEDGER_CALL_RE,""))?ADVICE_DROPPED:t;
}
function intakeHaltReason(it,raw){
const why=typeof it.reason==="string"&&it.reason?it.reason:"no reason";
if(!TASK_ID_INPUT_RE.test(String(raw).trim()))return why;
const tried=(Array.isArray(it.tried)?it.tried:[]).filter((t)=>t&&typeof t==="object");
if(!tried.length)return noAdvice(why)+"; ledgers tried: none (intake made no ledger tool call)";
const show=(v)=>(typeof v==="string"&&v?v:"?");
return(
noAdvice(why)+
"; ledgers tried: "+
tried
.map(
(t)=>
show(t.ledger)+
" (project "+
(typeof t.project==="string"&&t.project?t.project:"none")+
") "+
noAdvice(show(t.call))+
": "+
(typeof t.error==="string"&&t.error?"error (as reported by intake agent): "+cutText(t.error):"returned no task"),
)
.join("; ")
);
}
function sameProject(a,b){
return typeof a==="string"&&typeof b==="string"&&a.toLowerCase()===b.toLowerCase();
}
const START_HINT="start the session in a directory under the repo (a .yadgar/project-id or an origin remote)";
function yaadgaarScope(named,want){
if(typeof named==="string"&&named)return sameProject(named,want)?null:{why:"is in project "+JSON.stringify(named)+", not args.project "+want};
if(!state.sessionProject)return{soft:true,why:"no proof of the session's yaadgaar project (session_project.py resolved none; "+START_HINT+")"};
return sameProject(state.sessionProject,want)?null:{why:"the session's yaadgaar project is "+state.sessionProject+", not "+want};
}
function yaadgaarProjectProblem(sources,project){
for(const s of Array.isArray(sources)?sources:[])
if(s&&s.kind==="yaadgaar"&&typeof s.project==="string"&&s.project&&!sameProject(s.project,project))
return"source yaadgaar:"+s.ref+" is task "+JSON.stringify(s.id||null)+" of project "+s.project+", not args.project "+(project||"(none)")+": nothing sealed";
else if(s&&s.kind==="yaadgaar"&&project&&yaadgaarScope(s.project,project))
return"source yaadgaar:"+s.ref+": "+yaadgaarScope(s.project,project).why+": nothing sealed";
return null;
}
const YAADGAAR_URN_RE=/^yadgar:task:[0-9a-f-]+$/i;
function yaadgaarIdProblem(brief,tried){
const calls=(Array.isArray(tried)?tried:[]).filter((t)=>t&&typeof t.call==="string"&&/read_task/.test(t.call)&&t.error===null);
for(const s of brief.sources){
if(s.kind!=="yaadgaar")continue;
if(typeof s.id!=="string"||!YAADGAAR_URN_RE.test(s.id))
return"source yaadgaar:"+s.ref+" has no task id of the form yadgar:task:<uuid> ("+JSON.stringify(s.id)+"): intake must call mcp__yaadgaar__read_task and copy the id (URN) of its answer";
if(!calls.length)return"source yaadgaar:"+s.ref+": intake reports no mcp__yaadgaar__read_task call that returned the task (tried)";
}
return null;
}
function ledgerSourceOf(brief,project){
const s=brief.sources.find((x)=>LEDGER_KINDS.indexOf(x.kind)>=0);
if(!s)return null;
const y=s.kind==="yaadgaar";
return{ledger:y?"yaadgaar":"yadgar",ref:s.ref,id:y?s.id||null:null,project:project||null};
}
function ledgerSourceText(ls){
if(!ls)return"";
const name=ls.ledger==="yaadgaar"?"yaadgaar #"+ls.ref+(ls.id?" ("+ls.id+")":""):"yadgar L"+ls.ref;
return"; task "+name+" of "+(ls.project?"project "+ls.project:ls.ledger==="yaadgaar"?"the session's yaadgaar project (no args.project)":"no project (no args.project)");
}
function cleanBrief(b){
return{
title:b.title.trim(),
description:typeof b.description==="string"?b.description:"",
sources:b.sources.map((src)=>({
kind:src.kind,
ref:src.ref,
url:typeof src.url==="string"?src.url:null,
body:typeof src.body==="string"?src.body:"",
...(src.kind==="yaadgaar"?{id:typeof src.id==="string"&&src.id?src.id:null}:{}),
})),
repo:cleanRepo(b.repo),
plan_path:b.plan_path?normPath(b.plan_path):null,
};
}
const CONFUSABLE_CAT_RE=/[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}]/u;
const CONFUSABLE_EXTRA=[0x115f,0x1160,0x3164,0xffa0,0x034f,0x180e,0x00ad];
function confusableCp(c){
if(c===0x20||c===9||c===10)return false;
return(
CONFUSABLE_CAT_RE.test(String.fromCodePoint(c))||
(c>=0xfe00&&c<=0xfe0f)||
(c>=0xe0000&&c<=0xe007f)||
CONFUSABLE_EXTRA.indexOf(c)>=0
);
}
function confusableIn(v,at){
if(typeof v==="string"){
for(const ch of v){
const c=ch.codePointAt(0);
if(confusableCp(c))return"U+"+c.toString(16).toUpperCase().padStart(4,"0")+" at "+at;
}
return null;
}
if(Array.isArray(v)){
for(let i=0;i<v.length;i++){
const r=confusableIn(v[i],at+"["+i+"]");
if(r)return r;
}
return null;
}
if(v&&typeof v==="object")
for(const k of Object.keys(v)){
if(k===HELD_OUT_KEY)continue;
const r=confusableIn(v[k],at+"."+k);
if(r)return r;
}
return null;
}
function confusableFindings(criteria){
const out=[];
for(const c of criteria){
const bad=
confusableIn(c.text,"text")||
confusableIn(c.examples,"examples")||
confusableIn(c.dont_care,"dont_care")||
confusableIn(c.property,"property");
if(bad)
out.push({
criterion:c.id,
finding:
"invisible or confusable character "+bad+"; the JSON path can turn it into another character (2.1.4: NBSP became a space). Write a named constant instead, e.g. NBSP = chr(0xA0), and build the example from it",
});
}
return out;
}
const CRIT_ID_RE=/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
function normCriteria(raw,testCmd,out){
const seen={};
const bad=(m)=>(out?out.push({criterion:null,finding:m}):halt("s","needs_human",m));
const criteria=raw.map((c)=>{
const id=String((c&&c.id)||"");
if(!CRIT_ID_RE.test(id))bad("criterion id not usable in a branch name: "+JSON.stringify(id));
if(seen[id])bad("duplicate criterion id "+id);
seen[id]=true;
const ta=criterionTestArgsProblem(testCmd,c);
if(ta)halt("s","needs_human","criterion "+id+" "+ta,"commands");
const kept=stripHeldOut(c);
if(kept.test_args===null)delete kept.test_args;
return Object.assign(kept,{
id,
text:String(c.text||""),
test_files:(c.test_files||[]).map(normPath).filter(Boolean),
});
});
const overlaps=findOverlaps(criteria);
if(overlaps.length)bad("test_files overlap across criteria: "+overlaps.join("; "));
return criteria;
}
function testableOf(criteria){
const testable=criteria.filter((c)=>c.test_files.length);
for(const c of criteria)
if(!c.test_files.length)gate("criterion "+c.id+" has no test_files ([manual]): no writer");
if(!testable.length)halt(J_TASK,"needs_human","full path but no testable criteria (all [manual])");
return testable;
}
async function screenCheckCmds(obligations,worktree,phaseName,sfx){
const out=obligations.map((o)=>{
if(typeof o.check_cmd!=="string"||!o.check_cmd.trim()){
const d=Object.assign({},o);
if(d.check_cmd!==undefined)delete d.check_cmd;
return d;
}
const pc=parseCheckCmd(o.check_cmd);
if(pc.ok)return o;
gate(o.id+" check_cmd refused (judge-only): "+pc.reason+": "+JSON.stringify(o.check_cmd));
return demote(o,pc.reason);
});
return checkScripts("infra:check-scripts"+(sfx||""),out,worktree,phaseName);
}
function scriptPathsOf(obligations){
const paths=[];
for(const o of obligations){
const sp=typeof o.check_cmd==="string"?parseCheckCmd(o.check_cmd).script:null;
if(sp&&paths.indexOf(sp)<0)paths.push(sp);
}
return paths;
}
async function checkScripts(label,obligations,worktree,phaseName){
const paths=scriptPathsOf(obligations);
if(!paths.length)return obligations;
const r=await infra(
label,
checkScriptsPrompt({worktree,paths,run:progCmd("script_check",[worktree,JSON.stringify(paths)])}),
phaseName,
JUDGE_AGENT,
"script_check",
);
const checks=r.checks&&typeof r.checks==="object"&&relayDigestOk(r,progKeys("script_check"),"script_check")?r.checks:{};
if(r.checks&&!relayDigestOk(r,progKeys("script_check"),"script_check"))
gate(label+": the relayed checks do not match the program's digest"+(programProblem(r,"script_check")?" ("+programProblem(r,"script_check")+")":"")+"; every check_cmd script is judge-only");
return obligations.map((o)=>{
const sp=typeof o.check_cmd==="string"?parseCheckCmd(o.check_cmd).script:null;
if(!sp)return o;
const c=checks[sp];
if(c&&c.ok===true)return o;
const why="script check failed: "+(c&&c.reason?c.reason:"no result for "+sp);
gate(o.id+" check_cmd refused (judge-only): "+why+": "+JSON.stringify(o.check_cmd));
return demote(o,why);
});
}
function planPathProblem(p){
const s=String(p).trim();
if(!PLAN_PATH_CHARS_RE.test(s))return"holds a character outside [A-Za-z0-9._/-]";
if(s.charAt(0)==="/")return"is absolute";
if(normPath(s).split("/").indexOf("..")>=0)return"has a .. segment";
if(!/\.md$/.test(normPath(s)))return"is not a .md file";
return null;
}
const MAX_AUDIT_ROUNDS=2;
function roundSuffix(base,n){
return(base||"")+(n===0?"":n===1?":audit-fix":":audit-fix-"+n);
}
const DELTA_LISTS={criteria:"id",changed_symbols:"symbol",repo_obligations:"id"};
const DELTA_OWN=["status","reason","role_file","shared_file","artefacts","memory_notes"];
const DELTA_SET=["est_diff_lines","new_behaviour","change_kind","component","merge_after","touches_gate","allowed_additions","test_cmd","wraps_tools",HELD_OUT_KEY,"tldr","plan_diff","fleet_estimate"];
const DELTA_REQUIRED=[HELD_OUT_KEY,"tldr","plan_diff"];
const DELTA_MAX=500;
function jclone(v){
return v===undefined?undefined:JSON.parse(JSON.stringify(v));
}
function deltaBaseView(base){
const o=stripHeldOut(base);
for(const k of DELTA_OWN)delete o[k];
return o;
}
const PLANNER_SELF_CHECK=
"Run the workflow's own caller grep on your draft, one Bash call per batch of at most "+CALLER_BATCH_SYMBOLS+" symbols: <callers_cmd> <worktree> <plan_path> '<symbols json>' <callers_cap> '<runtime_docs json>' "+
"(<plan_path>: the plan doc you write; <symbols json>: a JSON list of your symbol names; <runtime_docs json>: runtime_docs as JSON). "+
"It prints one JSON object: occurrences (per symbol, every hit as <path>:<line>), capped, auto_dont_care (per symbol, the doc and lock hits the workflow maps itself) and doctest_md. "+
"Map every hit in occurrences that is not in auto_dont_care, remove every mapped `at` that is no hit, and run it again until nothing is left. Keep a capped symbol and name it in the plan's risks. "+
"An exit that starts with FLEET_CALLERS_ON_DISK or FLEET_CALLERS_RELAY_CAP: run smaller batches, one symbol at the least. Any other non-zero exit: note it in reason and go on. "+
"The workflow runs its own check after you; this run only lets you fix a miss before it costs a round.";
const PLANNER_DELTA_RULES=
"Edit the plan doc on disk as usual. Then return status, reason, role_file, shared_file and one delta object in place of the full keys (artefacts and memory_notes stay optional); never a full-output key beside delta. "+
"The workflow applies the delta to delta_base and runs every check on the result, as on a full object. "+
"delta.set: whole fields to replace, any of "+DELTA_SET.join(", ")+"; a field left out keeps its delta_base value; plan_path never changes. "+
"Every delta must set "+DELTA_REQUIRED.join(", ")+": "+HELD_OUT_KEY+" as the whole list for the criteria as they now stand (delta_base does not show the earlier list), tldr and plan_diff as the plan doc now reads. "+
'delta.criteria and delta.repo_obligations (by id), delta.changed_symbols (by symbol): {"upsert": [<whole entry>], "remove": ["<id>"]}. '+
"An upsert entry replaces the entry with its id, or is appended when the id is new; send whole entries, never part of one. Remove only ids delta_base holds; never name one id twice. "+
'Example: {"set": {"plan_diff": ["..."]}, "criteria": {"upsert": [{"id": "AC2", "text": "...", "test_files": ["..."]}]}}. '+
"A delta that does not apply cleanly (an unknown key, an id collision, a schema miss) costs one more full run in the same round.";
const PLANNER_DELTA_SCHEMA=(()=>{
const full=SCHEMAS["scope-and-plan"];
const P=full.properties;
const list=(k)=>({type:"object",additionalProperties:false,properties:{upsert:{type:"array",maxItems:DELTA_MAX,items:P[k].items},remove:{type:"array",maxItems:DELTA_MAX,items:STR}}});
const set={};
for(const k of DELTA_SET)set[k]=P[k];
const delta={type:"object",additionalProperties:false,properties:{set:{type:"object",additionalProperties:false,properties:set}}};
for(const k of Object.keys(DELTA_LISTS))delta.properties[k]=list(k);
return Object.assign({},full,{properties:Object.assign({},P,{delta})});
})();
function applyPlannerDelta(base,r){
const d=r.delta;
const why=(w)=>({why:w});
if(!d||typeof d!=="object"||Array.isArray(d))return why("delta is not an object");
for(const k of Object.keys(r))if(k!=="delta"&&DELTA_OWN.indexOf(k)<0)return why("full-output key "+k+" beside the delta");
for(const k of Object.keys(d))if(k!=="set"&&!(k in DELTA_LISTS))return why("unknown delta key "+JSON.stringify(k));
const out=jclone(base);
const set=d.set==null?{}:d.set;
if(typeof set!=="object"||Array.isArray(set))return why("set is not an object");
for(const k of DELTA_REQUIRED)if(!(k in set))return why("set."+k+" is required in every delta");
for(const k of Object.keys(set)){
if(DELTA_SET.indexOf(k)<0)return why("unknown set key "+JSON.stringify(k));
out[k]=jclone(set[k]);
}
for(const k of Object.keys(DELTA_LISTS)){
const ops=d[k];
if(ops==null)continue;
const idk=DELTA_LISTS[k];
if(typeof ops!=="object"||Array.isArray(ops)||Object.keys(ops).some((x)=>x!=="upsert"&&x!=="remove"))return why(k+": only upsert and remove");
const up=ops.upsert==null?[]:ops.upsert;
const rm=ops.remove==null?[]:ops.remove;
if(!Array.isArray(up)||!Array.isArray(rm)||up.length>DELTA_MAX||rm.length>DELTA_MAX)return why(k+": upsert and remove are lists of at most "+DELTA_MAX);
const cur=Array.isArray(out[k])?out[k]:null;
const ids=cur?cur.map((e)=>(e&&typeof e==="object"&&!Array.isArray(e)?e[idk]:undefined)):[];
if(!cur||ids.some((x)=>typeof x!=="string")||new Set(ids).size!==ids.length)return why(k+": the base has no list of unique "+idk+" keys");
const seen={};
for(const x of rm){
if(typeof x!=="string"||ids.indexOf(x)<0)return why(k+": remove names "+JSON.stringify(x)+", which the base does not hold");
if(seen[x])return why(k+": "+idk+" "+JSON.stringify(x)+" twice");
seen[x]=true;
}
for(const e of up){
if(!e||typeof e!=="object"||Array.isArray(e)||typeof e[idk]!=="string")return why(k+": an upsert entry has no string "+idk);
if(seen[e[idk]])return why(k+": "+idk+" "+JSON.stringify(e[idk])+" collides (twice, or in upsert and remove)");
seen[e[idk]]=true;
}
const merged=cur.filter((e)=>rm.indexOf(e[idk])<0);
for(const e of up){
const i=merged.findIndex((x)=>x[idk]===e[idk]);
if(i>=0)merged[i]=jclone(e);
else merged.push(jclone(e));
}
out[k]=merged;
}
for(const k of DELTA_OWN){
if(k in r)out[k]=jclone(r[k]);
else delete out[k];
}
const miss=schemaMiss(SCHEMAS["scope-and-plan"],out,"");
if(miss)return why("the merged object misses the schema at "+(miss.replace(/^: /,"")||"the root"));
return{plan:out};
}
async function plannerOut(ctx,plannerIn,sfx){
const role="scope-and-plan";
const label="role:"+role+sfx;
const hide=ctx.withheld?WITHHELD_NOTE:undefined;
if(!plannerIn.output_mode)return requireOk(role,await callRole(role,label,plannerIn,"Plan",null,false,false,null,null,hide),hide);
const r=await callRole(role,label,plannerIn,"Plan",null,true,true,null,PLANNER_DELTA_SCHEMA,hide);
if(r.status!=="ok")return requireOk(role,checkRole(role,r),hide);
if(!("delta"in r)){
const r2=await retryOnDrift(role,label,rolePrompt(role,plannerIn),{schema:SCHEMAS[role],phase:"Plan"},r,null,hide);
checkRole(role,r2);
collect(role,r2);
return requireOk(role,r2,hide);
}
const m=applyPlannerDelta(ctx.deltaBase,r);
const why=m.why||contractProblem(role,m.plan);
if(!why){
gate(label+": delta merged onto the last validated output ("+Object.keys(r.delta).sort().join(", ")+")");
collect(role,m.plan);
return m.plan;
}
gate(label+": delta refused ("+(hide||why)+"); one full re-emission");
const full=Object.assign({},plannerIn,{delta_refused:String(why).slice(0,500)});
delete full.output_mode;
delete full.delta_base;
delete full.delta_rules;
return requireOk(role,await callRole(role,label+":full",full,"Plan",null,false,true,null,null,hide),hide);
}
function roundSnapshot(plan){
const crit=plan&&Array.isArray(plan.criteria)?plan.criteria:[];
return{
change_kind:plan&&CHANGE_KINDS.indexOf(plan.change_kind)>=0?plan.change_kind:null,
new_behaviour:plan&&typeof plan.new_behaviour==="boolean"?plan.new_behaviour:null,
criteria:crit.filter((c)=>c&&typeof c==="object"&&!Array.isArray(c)).map((c)=>({id:String(c.id||""),text:String(c.text||"")})),
...(wrapsToolsOf(plan&&plan.wraps_tools)?{wraps_tools:wrapsToolsOf(plan.wraps_tools)}:{}),
};
}
function relaxedReasons(prior,now){
const r0=prior?prior.round0:null;
if(!r0||typeof r0!=="object"||Array.isArray(r0)||!Array.isArray(r0.criteria))return["no round0 (fail closed)"];
const out=[];
if(now.change_kind==="bug_fix"&&r0.change_kind!=="bug_fix")out.push("change_kind "+r0.change_kind+"\u2192bug_fix");
if(r0.new_behaviour!==false&&now.new_behaviour===false)out.push("new_behaviour "+r0.new_behaviour+"\u2192false");
out.push(...wrapsDropped(r0.wraps_tools,now.wraps_tools));
const named={};
for(const f of Array.isArray(prior.findings)?prior.findings:[])if(f&&typeof f.criterion==="string")named[f.criterion.trim()]=true;
for(const c0 of r0.criteria){
if(!c0||typeof c0!=="object")continue;
const c=now.criteria.find((x)=>x.id===c0.id);
if(!c)out.push("criterion "+c0.id+" dropped");
else if(c.text.length<String(c0.text||"").length&&!named[c0.id])out.push("criterion "+c0.id+" text shortened with no finding naming it");
}
return out;
}
function keptSymbols(prior,plan){
const raw=plan.changed_symbols;
const aa=plan.allowed_additions&&Array.isArray(plan.allowed_additions.symbols)?plan.allowed_additions.symbols:[];
const iface=[].concat(...aa.map((e)=>(typeof e==="string"&&e.split(".").every((p)=>SYMBOL_RE.test(p))?e.split("."):[])));
const fs=Array.isArray(prior.findings)?prior.findings.filter((f)=>f&&typeof f==="object"):[];
const top=Math.max(-1,...fs.map((f)=>(typeof f.round==="number"?f.round:-1)));
const last=/(^|: )plan-audit verdict /.test(String(prior.reason))?fs.filter((f)=>f.round===top):[];
const word=(x,t)=>typeof t==="string"&&new RegExp("(^|[^A-Za-z0-9_])"+x+"(?![A-Za-z0-9_])").test(t);
const kept=[];
for(const x of Array.isArray(prior.symbols)?prior.symbols:[]){
if(raw.some((e)=>e&&e.symbol===x))continue;
const e=(Array.isArray(prior.changed_symbols)?prior.changed_symbols:[]).find((m)=>m&&m.symbol===x);
const inIface=iface.indexOf(x)>=0;
if(!inIface&&!(e&&last.some((f)=>f.symbol===x||word(x,f.finding))))continue;
if(e)raw.push(e);
kept.push(x);
gate("changed_symbols kept "+x+": "+(inIface?"the plan interface":"a latest plan-audit finding")+" names it; "+(e?"its earlier map entry is put back":"no earlier map entry (a new symbol), not counted as dropped"));
}
return kept;
}
function priorRoundView(prior){
if(!prior)return null;
return{
reason:prior.reason,
findings:prior.findings,
symbols:prior.symbols,
changed_symbols:prior.changed_symbols,
round0:prior.round0||null,
criteria_by_round:prior.criteria_by_round||[],
};
}
function replanWithFindings(ctx,planPath,what,findings,fallback,rawMap,plan){
const round=ctx.auditRound||0;
const body=findings.map((f)=>(f.criterion?f.criterion+": ":"")+f.finding).join("\n")||fallback;
gate(what+": re-plan round "+(round+1)+" of "+ctx.maxRounds+" with the findings");
const map=Array.isArray(rawMap)?stripHeldOut(rawMap).filter((e)=>e&&typeof e==="object"&&!Array.isArray(e)):null;
const prior=ctx.priorRound||null;
const symbols=prior&&Array.isArray(prior.symbols)?prior.symbols.slice():[];
const carry=(x)=>{
if(typeof x==="string"&&SYMBOL_RE.test(x)&&symbols.indexOf(x)<0)symbols.push(x);
};
for(const e of map||[])carry(e.symbol);
for(const f of findings)carry(f.symbol);
const snap=roundSnapshot(plan);
const tagged=stripHeldOut(findings).map((f)=>Object.assign({},f,{round}));
const next={
reason:what,
findings:(prior&&Array.isArray(prior.findings)?prior.findings:[]).concat(tagged),
changed_symbols:map,
symbols,
round0:prior?prior.round0||null:snap,
criteria_by_round:(prior&&Array.isArray(prior.criteria_by_round)?prior.criteria_by_round:[]).concat([snap.criteria]),
relaxed:ctx.relaxed||[],
};
noteRound(round,what,tagged,snap,symbols);
budgetStop("re-plan round "+(round+1));
return planAndAudit(
Object.assign({},ctx,{
resume:null,
deltaBase:ctx.validatedOut||null,
validatedOut:null,
auditRound:round+1,
priorRound:next,
suffix:roundSuffix(ctx.baseSuffix,round+1),
brief:Object.assign({},ctx.brief,{
plan_path:planPath,
sources:ctx.brief.sources.concat([{kind:"text",ref:"plan findings ("+what+")",url:null,body}]),
}),
}),
);
}
function noteRound(round,what,findings,snap,symbols){
const rounds=state.planRounds||(state.planRounds=[]);
rounds.push({round,findings,criteria:snap.criteria,change_kind:snap.change_kind,new_behaviour:snap.new_behaviour});
state.lastPlanStop={reason:what,rounds:rounds.slice(),symbols:symbols.slice()};
}
function occurrenceKey(at){
if(typeof at!=="string")return null;
const m=OCCURRENCE_RE.exec(at.trim());
if(!m)return null;
const segs=normPath(m[1]).split("/").filter((x)=>x&&x!==".");
if(!segs.length||m[1].trim().charAt(0)==="/"||segs.indexOf("..")>=0)return null;
return segs.join("/")+":"+m[2];
}
function changedSymbolFindings(raw,criteria){
const ids=criteria.map((c)=>c.id);
const findings=[];
const clean=[];
const bad=(f)=>findings.push({criterion:null,finding:f});
const seen={};
raw.forEach((e,i)=>{
if(!e||typeof e!=="object"||Array.isArray(e))return bad("entry "+i+" is not an object");
const sym=e.symbol;
if(typeof sym!=="string"||!SYMBOL_RE.test(sym))
return bad("entry "+i+" symbol "+JSON.stringify(sym)+" is not a bare identifier ([A-Za-z_][A-Za-z0-9_]*, at most 128)");
const badSym=(f)=>findings.push({criterion:null,symbol:sym,finding:f});
if(seen[sym])return badSym(sym+": symbol listed twice");
seen[sym]=true;
if(!Array.isArray(e.occurrences)||!e.occurrences.length)
return badSym(sym+": no occurrences list (list every occurrence, the definition included)");
const at={};
const occ=[];
e.occurrences.forEach((o,j)=>{
const k=o&&typeof o==="object"?occurrenceKey(o.at):null;
if(!k)return badSym(sym+": occurrence "+j+" "+JSON.stringify(o&&o.at)+" is not path:line (a relative path in the repo, line >= 1)");
if(at[k])return badSym(sym+": "+k+" listed twice");
at[k]=true;
const crit=typeof o.criterion==="string"&&o.criterion.trim()?o.criterion.trim():null;
const dc=typeof o.dont_care==="string"&&o.dont_care.trim()?o.dont_care.trim():null;
const conf=confusableIn(o.criterion,"criterion")||confusableIn(o.dont_care,"dont_care");
if(conf)return badSym(sym+": "+k+" invisible or confusable character "+conf+"; write plain text");
if(!crit&&!dc)return badSym(sym+": "+k+" is mapped to neither a criterion nor dont_care with a reason");
if(crit&&dc)return badSym(sym+": "+k+" is mapped to both a criterion and dont_care; pick one");
if(crit&&ids.indexOf(crit)<0)return badSym(sym+": "+k+" criterion "+crit+" does not exist");
if(dc===AUTO_DONT_CARE)return badSym(sym+": "+k+" dont_care "+JSON.stringify(AUTO_DONT_CARE)+" is reserved for the script; leave the hit unmapped or give your own reason");
occ.push({at:o.at,criterion:crit,dont_care:dc});
});
clean.push({symbol:sym,occurrences:occ});
});
return{findings,clean};
}
const AUTO_DONT_CARE="auto: non-code file";
const DOC_FILE_RE=/^.*\.(md|rst|adoc)$/i;
const NOTE_FILE_RE=/^(CHANGELOG|LICENSE)([-_][A-Za-z0-9-]+)*(\.[0-9]+)*(\.(md|rst|adoc|txt))?$/i;
const LOCK_FILES=["Cargo.lock","uv.lock","package-lock.json","yarn.lock","pnpm-lock.yaml","poetry.lock","Gemfile.lock","go.sum"];
const RUNTIME_DOCS_FILE=".fleet-runtime-docs.json";
const RUNTIME_DOCS_DEFAULT=["roles/**/*.md"];
const RD_ENTRY_RE=/^[A-Za-z0-9._+@*\/-]{1,200}$/;
function runtimeDocsProblem(rd){
if(!Array.isArray(rd)||rd.length>64)return"runtime_docs must be a list of at most 64 globs";
for(let i=0;i<rd.length;i++){
const g=rd[i];
const segs=typeof g==="string"&&RD_ENTRY_RE.test(g)?g.split("/"):[""];
if(segs.some((x)=>x===""||x==="."||x===".."))return"runtime_docs entry "+i+" must be a relative path of segments [A-Za-z0-9._+@-] and *, with no leading or trailing /";
if(segs.some((x,k)=>(x.indexOf("**")>=0&&x!=="**")||(x==="**"&&segs[k+1]==="**"))||segs.filter((x)=>x==="**").length>4)
return"runtime_docs entry "+i+": ** is a whole segment, at most 4 of them and never two in a row";
}
if(new Set(rd).size!==rd.length)return"runtime_docs lists an entry twice";
return null;
}
function rdSeg(g,s){
const parts=g.split("*");
if(parts.length===1)return g===s;
const end=s.length-parts[parts.length-1].length;
if(end<parts[0].length||!s.startsWith(parts[0])||!s.endsWith(parts[parts.length-1]))return false;
let i=parts[0].length;
for(const m of parts.slice(1,-1)){
const j=s.indexOf(m,i);
if(j<0||j+m.length>end)return false;
i=j+m.length;
}
return true;
}
function rdMatch(ps,xs){
if(!ps.length)return!xs.length;
if(ps[0]==="**"){
for(let k=0;k<=xs.length;k++)if(rdMatch(ps.slice(1),xs.slice(k)))return true;
return false;
}
return xs.length>0&&rdSeg(ps[0],xs[0])&&rdMatch(ps.slice(1),xs.slice(1));
}
function runtimeDoc(p,rd){
const xs=String(p).split("/");
return rd.some((g)=>rdMatch(g.split("/"),xs));
}
function docOrLockFile(p,rd){
if(!Array.isArray(rd))throw new Error("docOrLockFile: no runtime-doc list");
const b=String(p).split("/").pop();
return!runtimeDoc(p,rd)&&(DOC_FILE_RE.test(b)||NOTE_FILE_RE.test(b)||LOCK_FILES.indexOf(b)>=0);
}
function runtimeDocsStep(t,label,wt,defaultBranch){
if(!t||typeof t!=="object")halt("s","failed",label+": no runtime_docs relay (the "+RUNTIME_DOCS_FILE+" read)","callers");
requireProgram(t,"runtime_docs",label+" (runtime_docs)","failed","callers");
if(!relayDigestOk(t,progKeys("runtime_docs"),"runtime_docs")||canonical(t.args)!==canonical([wt,defaultBranch]))
halt("s","failed",label+": the relayed "+RUNTIME_DOCS_FILE+" read"+NOT_DIGEST+" or arguments","callers");
const at=RUNTIME_DOCS_FILE+" at origin/"+defaultBranch;
if(t.error!==null)halt("s","needs_human",at+" refused: "+t.error,"callers");
const cfg=t.docs===null?[]:t.docs;
const room=64-RUNTIME_DOCS_DEFAULT.length;
if(Array.isArray(cfg)&&cfg.length>room)
halt("s","needs_human",at+" refused: it lists "+cfg.length+" globs; at most "+room+" (64 with the default "+RUNTIME_DOCS_DEFAULT.join(", ")+")","callers");
const rd=Array.isArray(cfg)?RUNTIME_DOCS_DEFAULT.concat(cfg.filter((g)=>RUNTIME_DOCS_DEFAULT.indexOf(g)<0)):null;
const p=runtimeDocsProblem(cfg)||runtimeDocsProblem(rd);
if(p)halt("s","needs_human",at+" refused: "+p,"callers");
if(cfg.length)gate(at+": "+cfg.length+" runtime-doc glob(s) (code, not docs): "+cfg.join(", "));
return rd;
}
function uniqSorted(xs){
return Array.from(new Set(xs)).sort(codePointCompare);
}
const isStrList=(x)=>Array.isArray(x)&&x.every((v)=>typeof v==="string");
async function callerGrep(label,names,worktree,planPath,phaseName,expected,level,rd){
if(!Array.isArray(rd))throw new Error(label+": no runtime-doc list");
const all={occurrences:{},capped:[],auto_dont_care:{},doctest_md:[],unread:{},paths:{},auto_unlisted:{}};
const disk={expected:expected&&typeof expected==="object"?expected:{},pathLevel:level==="path",left:CALLER_READ_BUDGET,worktree,planPath,phaseName,rd};
const per=CALLER_BATCH_SYMBOLS;
const queue=[];
for(let i=0;i<names.length;i+=per)queue.push({part:names.slice(i,i+per),disk:false});
if(queue.length>1)gate(label+": "+names.length+" symbols in "+queue.length+" caller-check dispatches (at most "+per+" symbols each)");
for(let b=0;queue.length;b++){
const lb=label+(b?":b"+(b+1):"");
const q=queue.shift();
const part=q.part;
if(q.disk){
queue.unshift(...(await callerDisk(lb,part,disk,all)));
continue;
}
const args=[worktree,planPath,JSON.stringify(part),String(MAX_SYMBOL_HITS),JSON.stringify(rd)];
const r=await dispatch(lb,callersPrompt({worktree,plan_path:planPath,symbols:part,cap:MAX_SYMBOL_HITS,runtime_docs:rd}),{schema:INFRA_SCHEMA,phase:phaseName,agentType:JUDGE_AGENT,digest:"callers",args});
if(r.status!=="ok"&&String(r.reason).indexOf(CALLERS_CAP_MARK)>=0){
if(part.length===1){
autoDecide("relay-size","page",lb+": the occurrences of "+part[0]+" are over the 65536-byte relay cap; on-disk handoff");
queue.unshift(...(await callerDisk(lb,part,disk,all)));
continue;
}
gate(lb+": "+part.length+" symbols are over the relay cap; split in two");
queue.unshift({part:part.slice(0,part.length>>1),disk:false},{part:part.slice(part.length>>1),disk:false});
continue;
}
if(r.status!=="ok"&&String(r.reason).indexOf(CALLERS_DISK_MARK)>=0){
gate(lb+": the caller output is over the "+CALLER_INLINE_CAP+"-byte inline cap; on-disk handoff ("+part.length+" symbols)");
queue.unshift(...(await callerDisk(lb,part,disk,all)));
continue;
}
if(r.status!=="ok")halt("s",r.status==="failed"?"failed":"needs_human",lb+" returned "+r.status+": "+(r.reason||"no reason"));
const occ=r.occurrences;
if(!occ||typeof occ!=="object"||Array.isArray(occ)||!Array.isArray(r.capped))
halt("s","failed",lb+" returned no occurrences map or capped list");
for(const n of part)
if(!Array.isArray(occ[n])||!occ[n].every((x)=>typeof x==="string"))
halt("s","failed",lb+" returned no occurrence list for "+n);
requireProgram(r,"callers",lb);
if(!relayDigestOk(r,progKeys("callers"),"callers"))
halt("s","failed",lb+": the relayed occurrences do not match the program's digest (a hit was dropped or changed in the copy)");
if(canonical(r.args)!==canonical(args))halt("s","failed",lb+": "+OTHER_ARGS+" ("+JSON.stringify(r.args===undefined?null:r.args)+")");
const adc=r.auto_dont_care&&typeof r.auto_dont_care==="object"&&!Array.isArray(r.auto_dont_care)?r.auto_dont_care:{};
for(const n of part){
all.occurrences[n]=occ[n];
if(n in adc)all.auto_dont_care[n]=adc[n];
}
callerMerge(all,r.capped,r.doctest_md);
}
all.capped.sort();
if(all.doctest_md)all.doctest_md.sort();
return all;
}
function callerMerge(all,capped,doctest){
for(const c of capped)if(all.capped.indexOf(c)<0)all.capped.push(c);
if(!Array.isArray(doctest))all.doctest_md=null;
else if(all.doctest_md)for(const d of doctest)if(all.doctest_md.indexOf(d)<0)all.doctest_md.push(d);
}
async function callerDisk(lb,part,disk,all){
const fl=lb+":file";
const scratch=scratchOf(disk.worktree);
const args=[disk.worktree,disk.planPath,JSON.stringify(part),String(MAX_SYMBOL_HITS),scratch,JSON.stringify(disk.rd)];
const r=await dispatch(fl,callersFilePrompt({worktree:disk.worktree,plan_path:disk.planPath,symbols:part,cap:MAX_SYMBOL_HITS,scratch_dir:scratch,runtime_docs:disk.rd}),{schema:INFRA_SCHEMA,phase:disk.phaseName,agentType:JUDGE_AGENT,digest:"callers:file",args});
if(r.status!=="ok"&&String(r.reason).indexOf(CALLERS_CAP_MARK)>=0){
if(part.length===1)halt(J_SYMS(part[0]),"needs_human",fl+": the caller summary of "+part[0]+" is over the "+CALLER_SUMMARY_CAP_ONE+"-byte summary cap; the caller check cannot relay it","callers");
gate(fl+": "+part.length+" symbols are over the summary cap; split in two");
return[{part:part.slice(0,part.length>>1),disk:true},{part:part.slice(part.length>>1),disk:true}];
}
if(r.status!=="ok")halt("s",r.status==="failed"?"failed":"needs_human",fl+" returned "+r.status+": "+(r.reason||"no reason"));
requireProgram(r,"callers",fl);
if(!relayDigestOk(r,progKeys("callers:file"),"callers"))halt("s","failed",fl+": the relayed summary"+NOT_DIGEST);
if(canonical(r.args)!==canonical(args))halt("s","failed",fl+": "+OTHER_ARGS+" ("+JSON.stringify(r.args===undefined?null:r.args)+")");
const pre=scratch+"/callers/callers-";
if(typeof r.file!=="string"||r.file.slice(0,pre.length)!==pre||!/^[0-9a-f]{64}\.json$/.test(r.file.slice(pre.length)))
halt("s","failed",fl+": the callers file "+JSON.stringify(r.file===undefined?null:r.file)+" is not "+pre+"<64 lowercase hex>.json");
const sm=r.symbols&&typeof r.symbols==="object"&&!Array.isArray(r.symbols)?r.symbols:{};
const cnt=(x)=>Number.isInteger(x)&&x>=0;
const hex=(x)=>typeof x==="string"&&SHA256_RE.test(x);
for(const s of part){
const e=Object.prototype.hasOwnProperty.call(sm,s)?sm[s]:null;
if(!e||typeof e!=="object"||!cnt(e.count)||!hex(e.sha256)||!cnt(e.auto_count)||e.auto_count>e.count||!cnt(e.code_count)||e.code_count!==e.count-e.auto_count||!hex(e.code_sha256)||!cnt(e.code_path_count)||e.code_path_count>e.code_count||!hex(e.code_paths_sha256))
halt("s","failed",fl+": the summary has no valid entry for "+s);
}
if(!isStrList(r.capped)||!isStrList(r.doctest_md))halt("s","failed",fl+": the summary has no capped or doctest_md string list");
callerMerge(all,r.capped,r.doctest_md);
const live=part.filter((s)=>r.capped.indexOf(s)<0);
const want=(s)=>(Array.isArray(disk.expected[s])?disk.expected[s]:[]);
const sumOf=(xs,k)=>xs.reduce((a,s)=>a+sm[s][k],0);
const unread=(xs,p)=>{
for(const s of xs)all.unread[s]={part:p,count:sm[s].count};
};
if(disk.pathLevel){
const doctest=r.doctest_md.map(normPath);
const P={};
const differ=[];
for(const s of live){
P[s]=uniqSorted(want(s).map((x)=>normPath(String(x))).filter((p)=>p&&!(docOrLockFile(p,disk.rd)&&doctest.indexOf(p)<0)));
if(P[s].length===sm[s].code_path_count&&sha256Hex(canonical(P[s]))===sm[s].code_paths_sha256)all.paths[s]=P[s];
else differ.push(s);
}
if(!differ.length)return[];
const got=await callerReadParts(lb,r.file,"paths",differ,sumOf(differ,"code_path_count"),disk);
if(!got)return unread(differ,"paths"),[];
for(const s of differ){
const Q=got[s]||[];
if(Q.length!==sm[s].code_path_count||sha256Hex(canonical(Q))!==sm[s].code_paths_sha256)
halt("s","failed",lb+":read:paths: the read occurrences of "+s+" do not match the summary count or sha256");
all.paths[s]=Q;
}
return[];
}
for(const s of part)if(r.capped.indexOf(s)>=0){
all.occurrences[s]=[];
all.auto_dont_care[s]=[];
}
const E={};
let allSet=[];
for(const s of live){
E[s]=uniqSorted(want(s).map(occurrenceKey).filter(Boolean));
if(E[s].length===sm[s].count&&sha256Hex(canonical(E[s]))===sm[s].sha256){
all.occurrences[s]=E[s];
all.auto_dont_care[s]=[];
}else if(E[s].length===sm[s].code_count&&sha256Hex(canonical(E[s]))===sm[s].code_sha256){
all.occurrences[s]=E[s];
all.auto_dont_care[s]=[];
all.auto_unlisted[s]=sm[s].auto_count;
}else allSet.push(s);
}
allSet=allSet.sort(codePointCompare);
if(allSet.length){
const got=await callerReadParts(lb,r.file,"all",allSet,sumOf(allSet,"count"),disk);
if(!got)unread(allSet,"all");
else{
const doctest=r.doctest_md.map(normPath);
for(const s of allSet){
const H=got[s]||[];
if(H.length!==sm[s].count||sha256Hex(canonical(H))!==sm[s].sha256)
halt("s","failed",lb+":read:all: the read occurrences of "+s+" do not match the summary count or sha256");
const auto=H.filter((h)=>{
const p=h.slice(0,h.lastIndexOf(":"));
return docOrLockFile(p,disk.rd)&&doctest.indexOf(normPath(p))<0;
});
if(auto.length!==sm[s].auto_count)halt("s","failed",lb+":read:all: the auto hits of "+s+" do not match the summary auto_count");
all.occurrences[s]=H;
all.auto_dont_care[s]=auto;
}
}
}
return[];
}
async function callerReadParts(lb,file,part,syms,total,disk){
const sorted=syms.slice().sort(codePointCompare);
const pages=Math.max(1,Math.ceil(total/CALLER_PAGE));
if(pages>disk.left){
gate(lb+": the "+part+" lists of "+sorted.join(", ")+" need "+pages+" read(s); "+disk.left+" of the caller read budget ("+CALLER_READ_BUDGET+") left; not read");
return null;
}else disk.left-=pages;
const sj=JSON.stringify(sorted);
const out={};
for(let k=0;k<pages;k++){
const rl=lb+":read:"+part+":"+k;
const args=[file,part,sj,String(k)];
const r=await dispatch(rl,callersReadPrompt({file,part,symbols:sorted,page:k}),{schema:INFRA_SCHEMA,phase:disk.phaseName,agentType:JUDGE_AGENT,digest:"callers:read",args});
if(r.status!=="ok")halt("s",r.status==="failed"?"failed":"needs_human",rl+" returned "+r.status+": "+(r.reason||"no reason"));
requireProgram(r,"callers",rl);
if(!relayDigestOk(r,progKeys("callers:read"),"callers"))halt("s","failed",rl+": the relayed page"+NOT_DIGEST);
if(canonical(r.args)!==canonical(args))halt("s","failed",rl+": "+OTHER_ARGS+" ("+JSON.stringify(r.args===undefined?null:r.args)+")");
const pg=r.page;
const hits=r.hits;
if(
r.part!==part||
!pg||typeof pg!=="object"||pg.index!==k||pg.count!==pages||
!hits||typeof hits!=="object"||Array.isArray(hits)||
Object.keys(hits).some((s)=>sorted.indexOf(s)<0||!isStrList(hits[s]))
)
halt("s","failed",rl+": the read page does not match the request (part "+part+", page "+k+" of "+pages+", symbols "+sorted.join(", ")+")");
for(const s of sorted)if(hits[s])out[s]=(out[s]||[]).concat(hits[s]);
}
return out;
}
async function callerCheck(label,symbols,worktree,planPath,rd){
const names=symbols.map((s)=>s.symbol);
const expected={};
for(const s of symbols)expected[s.symbol]=s.occurrences.map((o)=>o.at);
const r=await callerGrep(label,names,worktree,planPath,"Plan",expected,"line",rd);
const occ=r.occurrences;
const doctest=Array.isArray(r.doctest_md)?r.doctest_md.filter((x)=>typeof x==="string").map(normPath):null;
const adc=doctest&&r.auto_dont_care&&typeof r.auto_dont_care==="object"&&!Array.isArray(r.auto_dont_care)?r.auto_dont_care:{};
const auto={};
for(const n of names){
auto[n]=[];
if(r.unread[n])continue;
for(const h of Array.isArray(adc[n])?adc[n]:[]){
const p=typeof h==="string"?h.slice(0,h.lastIndexOf(":")):"";
if(typeof h!=="string"||occ[n].indexOf(h)<0||!docOrLockFile(p,rd)||doctest.indexOf(normPath(p))>=0)
halt("s","failed",label+": the program listed "+JSON.stringify(h)+" as auto dont_care for "+n+", which the script's doc and lock file list refuses");
auto[n].push(h);
}
}
const findings=[];
for(const s of symbols){
if(r.capped.indexOf(s.symbol)>=0){
findings.push({
criterion:null,
symbol:s.symbol,
finding:
s.symbol+": more than "+MAX_SYMBOL_HITS+" call-shaped occurrences (git grep -w hits followed by `(`); too common a name to check by grep. It stays in changed_symbols: narrower symbols may be added in addition, never in its place; a human decides",
human_only:true,
});
continue;
}
const un=r.unread[s.symbol];
if(un){
findings.push({
criterion:null,
symbol:s.symbol,
finding:s.symbol+": the mapped occurrences differ from git grep -w ("+un.count+" hits, "+s.occurrences.length+" mapped) and the hit list is over the caller read budget ("+CALLER_READ_BUDGET+" reads of "+CALLER_PAGE+" entries); map exactly the code hits (doc and lock hits are auto dont_care), or every hit",
});
continue;
}
const hits=occ[s.symbol];
const mapped=s.occurrences.map((o)=>occurrenceKey(o.at));
for(const h of hits)
if(mapped.indexOf(h)<0&&auto[s.symbol].indexOf(h)<0)
findings.push({criterion:null,symbol:s.symbol,finding:s.symbol+": "+h+" is an occurrence (git grep -w) not mapped in changed_symbols; map it to a criterion or to dont_care with a reason"});
for(const k of mapped)
if(hits.indexOf(k)<0)
findings.push({criterion:null,symbol:s.symbol,finding:s.symbol+": "+k+" is mapped but git grep -w finds no occurrence there (stale line or wrong path; cite lines at the worktree HEAD)"});
}
return{findings,occurrences:occ,auto,unlisted:r.auto_unlisted};
}
const HOOK_PATH_RE=/^(\.pre-commit-config\.yaml|\.pre-commit-hooks\.yaml|\.gitlab-ci\.yml|jenkinsfile|azure-pipelines\.ya?ml|bitbucket-pipelines\.ya?ml|\.woodpecker[^/]*|(\.github|\.gitea|\.forgejo|\.circleci|\.gitlab|\.buildkite|\.husky|\.githooks|\.woodpecker)\/.*|(.*\/)?lefthook[^/]*\.ya?ml|\.lefthook[^/]*(\/.*)?|(.*\/)?atlantis\.ya?ml)$/i;
function hookSurfacePrompt(inputs){
return(
"Infra step of the fleet workflow: list the hook surface. READ ONLY: no edits, no commits"+ONE_CMD+". Never run a hook.\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("hook_surface",[inputs.worktree,inputs.rev,JSON.stringify(inputs.targets)])+
"\n"+
PRINTS_ONE+printsKeys("hook_surface")+". "+COPY_ALL+", error null included"+RECOMPUTES+". A non-null error with exit 0 is still status ok: copy it, the workflow decides. "+EXIT_STDERR+".\n"+
"Return {status, reason, "+returnKeys("hook_surface")+"}."
);
}
const HTTP_NONE_RE=/^(repo \S+|rules of \S+ branch \S+|org rulesets of \S+) not readable \((page \d+: )?HTTP None(: |\))/;
function hookReadStop(err,gh){
const t=gh===true&&HTTP_NONE_RE.test(err);
halt(t?"t":"s","needs_human","hook surface cannot be computed ("+err+"); "+(t?"transient GitHub read failure; re-run":"hook change needs Max's confirmation"),"hooks");
}
async function hookSurface(label,worktree,rev,targets,phaseName,got){
const r=got?got("hook_surface"):await infra(label,hookSurfacePrompt({worktree,rev,targets}),phaseName,JUDGE_AGENT,"hook_surface",[worktree,rev,JSON.stringify(targets)]);
requireProgram(r,"hook_surface",label,"needs_human","hooks");
if(!Array.isArray(r.surface)||!relayDigestOk(r,progKeys("hook_surface"),"hook_surface"))
halt("s","failed",label+": the relayed surface"+NOT_DIGEST);
if(canonical(r.args)!==canonical([worktree,rev,JSON.stringify(targets)]))halt("s","failed",label+": "+OTHER_ARGS);
if(r.error!==null)
hookReadStop(r.error);
const mp={};
for(const t of targets)mp[t]=Array.isArray((r.make_paths||{})[t])?r.make_paths[t].map((x)=>normPath(String(x))+(/\/$/.test(String(x))?"/":"")):null;
return{surface:r.surface.map((x)=>(/\/$/.test(String(x))?(String(x)==="./"?"./":normPath(String(x))+"/"):normPath(String(x)))),make_paths:mp};
}
function surfacesPrompt(inputs,progs){
return(
INFRA_STEP+"read the hook surface"+(progs.length>1?" and the other read-only facts below":"")+". READ ONLY: no edits, no commits, no checkout, no fetch, no push; the programs only read (GitHub: GET requests); never run a hook.\n"+
inputsLine(inputs)+
"Run these "+progs.length+" command(s) exactly as written, unmodified, each as one Bash call, in this order; run nothing else:\n"+
progs.map((p,i)=>(i+1)+". "+progCmd(p.name,p.args)+"\n"+PRINTS_ONE+printsKeys(p.name)+": "+relayAs(p.name)+", every list entry in order"+RECOMPUTES+". Non-zero exit -> "+p.name+" null and its stderr in reason.\n").join("")+
"A non-null error with exit 0 is still a run: copy it, the workflow decides. Status ok when every command exited 0, else failed.\n"+
"Return {status, reason, "+progs.map((p)=>p.name).join(", ")+"}."
);
}
async function surfaces(label,inputs,progs,phaseName){
const nested=progs.filter((p)=>p.retry).map((p)=>[p.name,p.name,p.args]);
const r=await dispatch(label,surfacesPrompt(inputs,progs),{schema:INFRA_SCHEMA,agentType:JUDGE_AGENT,phase:phaseName,nested});
const relayStop=()=>halt("s",r.status==="failed"?"failed":"needs_human",label+" returned "+r.status+": "+(r.reason||"no reason"));
const errRelay=(p)=>r[p.name]!=null&&programErrorRelay(Object.assign({},r[p.name],{status:r.status}),p.name,p.args);
const softOnly=()=>progs.some((p)=>p.soft&&r[p.name]==null)&&progs.every((p)=>p.soft||r[p.name]!=null);
const got=(slot)=>{
const p=progs.find((x)=>x.name===slot);
const x=r[slot];
if(p&&p.soft&&r.status!=="ok")return x;
if(r.status==="ok")return x==null?{}:x;
if(errRelay(p)){
gate(label+": the agent returned "+r.status+" for "+slot+"'s own error; its error branch decides");
return x;
}
if(x==null||("error"in Object(x)&&x.error!=null))relayStop();
return x;
};
got.settle=()=>{
if(r.status!=="ok"&&!progs.some((p)=>r[p.name]==null||errRelay(p)))relayStop();
};
got.end=()=>{
if(r.status!=="ok"&&!softOnly())relayStop();
};
return got;
}
function logPath(p){
return String(p).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g,"?");
}
const capPath=(p)=>logPath(p).slice(0,200);
function isHookPath(p,surface){
if(HOOK_PATH_RE.test(p))return true;
for(const s of surface){
if(s==="./")return true;
if(/\/$/.test(s)?p.indexOf(s)===0:p===s)return true;
}
return false;
}
function hookGate(what,paths,surface,rs,counts){
const all=surface.concat(rs?rs.surface:[]);
const ps=Array.from(new Set(paths.map((x)=>normPath(String(x))).filter(Boolean)));
const why=(p)=>{
const hit=(rs?rs.sources:[]).filter((x)=>(/\/$/.test(x.path)?p.indexOf(x.path)===0:p===x.path));
return logPath(p)+hit.slice(0,2).map((x)=>" ("+(x.ruleset_id===null?"named by "+x.via:"run by "+(x.source_type||"")+" ruleset "+(x.name===null?"":JSON.stringify(x.name)+" ")+x.ruleset_id+" via "+x.via)+")").join("");
};
const hooks=ps.filter((p)=>isHookPath(p,all));
const other=ps.filter((p)=>!isHookPath(p,all));
if(hooks.length&&other.length)
halt("s","needs_human","hook changes must be a separate PR (Max's rule): "+what+" touches "+hooks.map(why).join(", ")+" and "+(counts?other.length+" other path(s)":other.map(logPath).join(", ")),"hooks");
if(hooks.length)halt("s","needs_human","hook change needs Max's confirmation: "+what+" touches "+hooks.map(why).join(", "),"hooks");
gate(what+": no hook-surface path (read: hook config, CI and hook-manager files"+(rs?"; "+rs.read.concat(rs.unreadable).join("; "):"")+")");
}
function rulesetSurfacePrompt(inputs){
return(
"Infra step of the fleet workflow: list the hook surface org and repo rulesets add. READ ONLY: the program sends GET requests only"+ONE_CMD+".\n"+
inputsLine(inputs)+
RUN_EXACT+
progCmd("ruleset_surface",inputs.args)+
"\n"+
PRINTS_ONE+printsKeys("ruleset_surface")+". "+COPY_ALL+", error null included"+RECOMPUTES+". A non-null error with exit 0 is still status ok: copy it, the workflow decides. "+EXIT_STDERR+".\n"+
"Return {status, reason, "+returnKeys("ruleset_surface")+"}."
);
}
function ghArgs(worktree,slug,defaultBranch){
const g=slug?ghFor(slug):null;
return[worktree,(g&&g.gh_cmd)||"-",slug&&LEDGER_PROJECT_RE.test(slug)?slug:"-",defaultBranch];
}
async function rulesetSurface(label,worktree,slug,defaultBranch,phaseName,got){
const args=ghArgs(worktree,slug,defaultBranch);
const r=got?got("ruleset_surface"):await infra(label,rulesetSurfacePrompt({args}),phaseName,JUDGE_AGENT,"ruleset_surface",args);
requireProgram(r,"ruleset_surface",label,"needs_human","hooks");
if(!Array.isArray(r.surface)||!Array.isArray(r.sources)||!Array.isArray(r.read)||!Array.isArray(r.unreadable)||!relayDigestOk(r,progKeys("ruleset_surface"),"ruleset_surface"))
halt("s","failed",label+": the relayed surface"+NOT_DIGEST);
if(canonical(r.args)!==canonical(args))halt("s","failed",label+": "+OTHER_ARGS);
if(r.error!==null)hookReadStop(r.error,true);
for(const u of r.unreadable)gate("warning: "+u);
const np=(x)=>(String(x)==="./"?"./":/\/$/.test(String(x))?normPath(String(x))+"/":normPath(String(x)));
const str=(x)=>(typeof x==="string"?logPath(x).slice(0,200):null);
const checks=(Array.isArray(r.checks)?r.checks:[]).filter((c)=>c&&typeof c==="object").map((c)=>({workflow:str(c.workflow),check:str(c.check)}));
if(checks.length)gate("ruleset required checks: "+checks.map((c)=>(c.check||"(check name not read)")+(c.workflow?" ("+c.workflow+")":"")).join(", "));
return{surface:r.surface.map(np),sources:r.sources.map((x)=>Object.assign({},x,{path:np(x.path)})),read:r.read.map(String),unreadable:r.unreadable.map(String),checks};
}
async function prConvention(label,worktree,slug,defaultBranch,got){
const args=ghArgs(worktree,slug,defaultBranch);
const r=got("pr_convention");
requireProgram(r,"pr_convention",label);
const t=r.title;
if(!t||["scoped-key","conventional"].indexOf(t.style)<0||!Array.isArray(t.types)||!t.types.length||!r.body||!Array.isArray(r.source)||!Array.isArray(r.unreadable)||!relayDigestOk(r,progKeys("pr_convention"),"pr_convention")||canonical(r.args)!==canonical(args))
halt("s","failed",label+": the relayed convention"+NOT_DIGEST+" or arguments");
for(const u of r.unreadable)gate("warning: "+u);
gate("conventions: "+r.source.join("; "));
const types=t.types.filter((x)=>COMPONENT_RE.test(String(x)));
const rs=Array.isArray(r.body.required_sections)?r.body.required_sections.filter((x)=>/^#{1,6} [^\n`$]{1,80}$/.test(String(x))).slice(0,20):[];
return{title:Object.assign({},t,{types:types.length?types:CC_TYPES}),body:Object.assign({},r.body,{required_sections:rs.length?rs:null})};
}
function sealedFacts(p){
return Object.assign({},p.planFacts,{ruleset_surface:p.rulesetSurface,conventions:p.conventions,component:p.component});
}
function planScopePaths(pf,criteria){
const out=planScopeFiles(pf);
for(const c of criteria||[])for(const f of(c&&Array.isArray(c.test_files)?c.test_files:[]))out.push(String(f));
for(const e of(pf&&Array.isArray(pf.changed_symbols)?pf.changed_symbols:[]))
for(const o of(e&&Array.isArray(e.occurrences)?e.occurrences:[]))
if(o&&o.criterion&&typeof o.at==="string"){
const m=OCCURRENCE_RE.exec(o.at);
if(m)out.push(m[1]);
}
return out;
}
function planScopeFiles(pf){
const out=[];
const aa=pf&&pf.allowed_additions&&Array.isArray(pf.allowed_additions.files)?pf.allowed_additions.files:[];
for(const f of aa)if(typeof f==="string")out.push(f);
for(const o of(pf&&pf.repo_obligations)||[])for(const f of(o&&Array.isArray(o.files)?o.files:[]))if(typeof f==="string")out.push(f);
return out;
}
function afterRounds(ctx){
const n=ctx.auditRound||0;
return n?" (after "+n+" re-plan round"+(n===1?"":"s")+")":"";
}
const WITHHELD_NOTE=SINK_NOTE;
function withheldText(findings,plan){
const ids=(plan&&Array.isArray(plan.criteria)?plan.criteria:[]).map((c)=>c&&c.id).filter((x)=>typeof x==="string"&&CRIT_ID_RE.test(x));
const named=Array.from(new Set(findings.map((f)=>f&&f.criterion).filter((x)=>ids.indexOf(x)>=0)));
return findings.length+" finding(s)"+(named.length?" ("+named.join(", ")+")":"")+"; "+WITHHELD_NOTE;
}
function planFindingsStop(cls,ctx,planPath,what,findings,rawMap,plan,stopGate,fallback,eid){
const r=ctx.auditRound||0;
const fp=(state.planFp=findingsFp(what,findings.length?findings:[{finding:fallback||what}]));
state.audited=null;
gate("plan findings fingerprint round "+r+": "+fp);
const human=findings.filter((f)=>f.human_only===true);
const same=ctx.lastFp===fp;
const end=(why)=>{
noteRound(r,what,stripHeldOut(findings),roundSnapshot(plan),(ctx.priorRound&&ctx.priorRound.symbols)||[]);
const shown=findings.slice(0,10).map((f)=>(f.criterion?f.criterion+": ":"")+f.finding);
const syms=Array.from(new Set(human.map((f)=>f.symbol).filter(Boolean)));
const named=ctx.withheld?[]:Array.from(new Set(findings.map((f)=>f.symbol||f.criterion).filter((x)=>typeof x==="string"&&(SYMBOL_RE.test(x)||CRIT_ID_RE.test(x))))).slice(0,5);
state.options=[
human.length?"edit the task so the plan does not change "+(syms.join(", ")||"what the findings name")+" (narrower names or a smaller scope), then run plan again":"edit the task text to settle these findings"+(named.length?" ("+named.join(", ")+")":"")+", then run plan again",
"make the change outside the fleet, as a direct reviewed PR",
"drop the task",
];
if(ctx.withheld)halt(cls,"needs_human",what+why+": "+withheldText(findings,plan)+afterRounds(ctx),stopGate||"plan");
halt(cls,"needs_human",what+why+": "+(shown.join("; ")||fallback||what)+(findings.length>shown.length?"; and "+(findings.length-shown.length)+" more":"")+afterRounds(ctx),stopGate||"plan");
};
if(!human.length&&!same&&r<ctx.maxRounds){
edge(eid?"plan.secret":"plan.audit",eid?1:r+1,eid?null:{at:r,hard:state.planDoc?[sha256Hex(canonical(stripHeldOut(plan))),state.planDoc]:null,findings:fp,seen:ctx.seen,stop:(w)=>end(": "+w)});
return replanWithFindings(Object.assign({},ctx,{lastFp:fp}),planPath,what,findings,fallback||what,rawMap,plan);
}
end(same?": no progress (round "+r+" repeats round "+(r-1)+")":"");
}
function dsnFinding(planPath,lines){
const at=lines.length?" at line "+lines.join(", "):" (unread: over 8 MiB)";
return"the plan doc "+planPath+" holds a URL with the mysql scheme"+at+"; placeholders count too, and the plan commit is refused. Name it as \"the YADGAR_TEST_DSN URL\" (or the URL of the repo's declared *_TEST_DSN variable) or describe the DSN in words; never write the scheme, a colon and two slashes";
}
async function planAndAudit(ctx0){
enter("PLAN");
let ctx=Object.assign({maxRounds:MAX_AUDIT_ROUNDS,auditRound:0,seen:[]},ctx0);
if(ctx.baseSuffix===undefined)ctx.baseSuffix=ctx.suffix||"";
const sfx=ctx.suffix||"";
const plannerIn=Object.assign({},ctx.common,{
brief:ctx.brief,
date:ctx.date,
repo:ctx.remoteSlug,
base_ref:ctx.baseRef,
mode:"commit=false",
},dbInputs("plan"));
if(ctx.priorDraft)plannerIn.prior_draft=ctx.priorDraft;
if(ctx.priorRound)plannerIn.prior_round=priorRoundView(ctx.priorRound);
Object.assign(plannerIn,{callers_cmd:scratchCopyCmd("callers"),callers_cap:MAX_SYMBOL_HITS,self_check_rules:PLANNER_SELF_CHECK,runtime_docs:ctx.runtimeDocs});
if(ctx.deltaBase&&!ctx.resume)Object.assign(plannerIn,{output_mode:"delta",delta_base:deltaBaseView(ctx.deltaBase),delta_rules:PLANNER_DELTA_RULES});
if(ctx.planRs&&ctx.planRs.checks.length)plannerIn.required_checks=ctx.planRs.checks;
const rs=ctx.resume;
state.audited=null;
state.planDoc=null;
state.planRound=ctx.auditRound;
state.planFp=ctx.lastFp||null;
if(rs){
const a=[ctx.common.worktree,rs.path,ctx.common.scratch_dir,rs.run,rs.sha];
const u=await infra("infra:unpark-plan",INFRA_STEP+"copy the audited draft plan back into the worktree.\n"+RUN_EXACT+progCmd("parked",["unpark"].concat(a))+"\n"+PRINTS_ONE+printsKeys("parked:unpark")+'. Return {status: "ok", reason, '+returnKeys("parked:unpark")+"}"+COPY_DIGEST,"Plan",INFRA_AGENT);
requireProgram(u,"parked","infra:unpark-plan");
if(!relayDigestOk(u,progKeys("parked:unpark"),"parked")||canonical(u.args)!==canonical(a))halt("s","failed","infra:unpark-plan: the relay"+NOT_DIGEST+" or arguments","contract");
}
const plan=rs?JSON.parse(rs.plan):await plannerOut(ctx,plannerIn,sfx);
const outSnap=rs?null:jclone(plan);
if(typeof plan.plan_path!=="string"||!normPath(plan.plan_path)||!Array.isArray(plan.criteria))
halt("s","failed","scope-and-plan returned no plan_path/criteria");
const wh=ctx.withheld?WITHHELD_NOTE:null;
const ppBad=planPathProblem(plan.plan_path);
if(ppBad)halt("s","needs_human","scope-and-plan plan_path "+(wh?"("+wh+")":JSON.stringify(plan.plan_path))+" "+ppBad);
if(ctx.onPlanPath)ctx.onPlanPath(normPath(plan.plan_path));
const drift=[];
const dr=(m)=>drift.push({criterion:null,finding:m});
if(!Array.isArray(plan.plan_diff)||!plan.plan_diff.length||!plan.plan_diff.every((x)=>typeof x==="string"))dr("plan_diff must be a non-empty array of strings");
if(typeof plan.tldr!=="string"||!plan.tldr.trim())dr("tldr must be a non-empty string");
const nz=(x)=>(x===Object(x)?JSON.stringify(x):String(x)).toLowerCase().replace(/\s+/g," ");
const hos=[].concat(plan[HELD_OUT_KEY]||[]).filter((e)=>e&&e.when&&e.then).map((e)=>[nz(e.when).trim(),nz(e.then).trim()]).filter((e)=>e[0]&&e[1]);
const hoHit=(x)=>hos.some(([w,t])=>(x=nz(x)).includes(w)&&x.includes(t));
const red=(x)=>(x===Object(x)?(Object.keys(x).forEach((k)=>k===HELD_OUT_KEY||(x[k]=red(x[k]))),x):String(x)===x&&hoHit(x)?"(held-out text redacted)":x);
for(const f of state.findings)f.notes=f.notes.filter((n)=>!hoHit(n));
red(plan);
const raw=JSON.stringify(stripHeldOut(plan));
const factsProblem=planFactsProblem(plan.test_cmd,plan.repo_obligations);
if(factsProblem)dr(factsProblem.msg.replace(/^role scope-and-plan contract drift: /,""));
const planPath=normPath(plan.plan_path);
if(ctx.brief.plan_path&&planPath!==ctx.brief.plan_path&&wh)halt("s","needs_human","planner wrote another path than the ingested plan "+ctx.brief.plan_path+" ("+wh+")");
if(ctx.brief.plan_path&&planPath!==ctx.brief.plan_path)
halt("s","needs_human","planner wrote "+planPath+" but the ingested plan is "+ctx.brief.plan_path+" (an existing plan is updated in place)");
if(!Array.isArray(plan.changed_symbols))dr("changed_symbols must be an array");
const prior=ctx.priorRound||null;
if(prior){
const rx=(prior.relaxed||[]).slice();
for(const x of relaxedReasons(prior,roundSnapshot(plan)))if(rx.indexOf(x)<0)rx.push(x);
if(rx.length)gate("re-plan relaxed round 0: "+rx.join("; "));
const ws=(state.warnings=state.warnings||[]);
for(const x of rx)if(!ws.some((w)=>w.gate==="re-plan-relaxed"&&w.reason===x))ws.push({gate:"re-plan-relaxed",criterion:(/^criterion (\S+) /.exec(x)||[])[1]||null,round:ctx.auditRound||0,reason:x});
ctx=Object.assign({},ctx,{relaxed:rx});
}
ctx=Object.assign({},ctx,{validatedOut:drift.length?null:outSnap});
const tc0=plan.test_cmd&&typeof plan.test_cmd==="object"&&typeof plan.test_cmd.command==="string"&&plan.test_cmd.command.trim()?plan.test_cmd:null;
const tcProblem=tc0?testCmdProblem(tc0):null;
if(tcProblem)halt("s","needs_human","test_cmd refused: "+(wh?wh:tcProblem+": "+JSON.stringify(tc0.command)),"commands");
const wtProblem=wrapsToolsProblem(plan.wraps_tools);
if(wtProblem)halt("s","needs_human","wraps_tools refused: "+wtProblem,"commands");
for(const c of plan.criteria){
const ta=criterionTestArgsProblem(tc0,c);
if(ta)halt("s","needs_human",wh?"a criterion's test args refused: "+wh:"criterion "+String((c&&c.id)||"")+" "+ta,"commands");
}
const aaX=plan.allowed_additions&&Array.isArray(plan.allowed_additions.files)?plan.allowed_additions.files.filter((f)=>typeof f!=="string").map(String):[];
const SEC_W={"secret-like path":["secret-like path","drop it or pick a path outside the secret-like shapes of your role"],"has a . or .. segment":["dot segment","drop it or name the path with no . or .. segment"],"has a backtick or a control character":["backtick or control character","drop it or name the path with no backtick or control character"]};
const secWhy=(p)=>[fencePathProblem(p)].filter((w)=>w in SEC_W)[0];
const secP=planScopePaths(plan,plan.criteria).concat(aaX).filter(secWhy);
const sec=secP.map((p)=>"path "+JSON.stringify(p)+": "+secWhy(p));
if(sec.length){
if(ctx.secretRound||(ctx.auditRound||0)>=ctx.maxRounds)halt("s","needs_human",wh?"scope check failed: "+sec.length+" path(s); "+wh:"scope check failed: "+sec.join("; "),"scope");
const secK=Object.keys(SEC_W).filter((w)=>secP.some((p)=>secWhy(p)===w))[0];
return planFindingsStop("s",Object.assign({},ctx,{secretRound:true}),planPath,SEC_W[secK][0]+" in the plan scope",secP.map((p,i)=>({criterion:null,finding:sec[i]+"; the scope gate refuses it: "+SEC_W[secWhy(p)][1]})),plan.changed_symbols,plan,"scope",null,"plan.secret");
}
if(drift.length)return planFindingsStop("j",ctx,planPath,"role scope-and-plan contract drift",drift,plan.changed_symbols,plan,"contract");
const obligations=await screenCheckCmds(plan.repo_obligations,ctx.common.worktree,"Plan",sfx);
const critF=[];
const criteria=normCriteria(plan.criteria,plan.test_cmd,critF);
if(critF.length)return planFindingsStop("j",ctx,planPath,"criteria refused",critF,plan.changed_symbols,plan);
const conf=confusableFindings(criteria);
if(conf.length)return planFindingsStop("j",ctx,planPath,"criteria hold an invisible or confusable character",conf,plan.changed_symbols,plan);
const kept=prior?keptSymbols(prior,plan):[];
const cs=changedSymbolFindings(stripHeldOut(plan.changed_symbols),criteria);
if(cs.findings.length)return planFindingsStop("j",ctx,planPath,"changed_symbols caller map refused",cs.findings,plan.changed_symbols,plan);
if(prior){
const now=cs.clean.map((x)=>x.symbol);
const dropped=prior.symbols.filter((x)=>now.indexOf(x)<0&&kept.indexOf(x)<0);
if(dropped.length)
return planFindingsStop("j",ctx,planPath,"changed_symbols dropped a symbol of an earlier round",dropped.map((x)=>({criterion:null,symbol:x,finding:"changed_symbols dropped "+x+" after the "+prior.reason+" round; a mapped or flagged symbol stays in the map (narrower symbols only in addition)"})),plan.changed_symbols,plan);
}
const planFacts={
allowed_additions:plan.allowed_additions?stripHeldOut(plan.allowed_additions):null,
est_diff_lines:typeof plan.est_diff_lines==="number"?plan.est_diff_lines:null,
change_kind:CHANGE_KINDS.indexOf(plan.change_kind)>=0?plan.change_kind:null,
new_behaviour:typeof plan.new_behaviour==="boolean"?plan.new_behaviour:null,
test_cmd:stripHeldOut(plan.test_cmd),
repo_obligations:stripHeldOut(obligations),
commands:commandsOf(plan.test_cmd,obligations,criteria),
changed_symbols:cs.clean,
remote_url:validRemoteUrl(ctx.remoteUrl)?ctx.remoteUrl:null,
runtime_docs:ctx.runtimeDocs,
merge_after:typeof plan.merge_after==="string"&&plan.merge_after.trim()?plan.merge_after.trim():null,
wraps_tools:wrapsToolsOf(plan.wraps_tools),
};
gate(
"plan: test_cmd "+(wh?"("+wh+")":JSON.stringify(plan.test_cmd.command))+", "+obligations.length+" repo obligation(s)"+
(obligations.length&&!wh?" ("+obligations.map((o)=>o.id+":"+o.kind).join(", ")+")":""),
);
if(plan.criteria.some((c)=>c&&c[HELD_OUT_KEY]))gate("held-out: a criterion's own list is dropped");
gate("plan: "+(wh?"("+wh+")":planPath)+", "+criteria.length+" criteria, test files disjoint");
const wouldBeShort=isShortPath(planFacts);
state.path=wouldBeShort?"short":"full";
gate(
"risk tier (short = est_diff_lines < 20 AND new_behaviour false): est_diff_lines="+
(wh?planFacts.est_diff_lines:plan.est_diff_lines)+
", new_behaviour="+
(wh?planFacts.new_behaviour:plan.new_behaviour)+
" -> "+
(wouldBeShort?"short (one test writer for every criterion, at most "+MAX_SHORT_TEST_ROUNDS+" test rounds; every gate runs)":"full"),
);
const pnt=npmTargetOf(plan.test_cmd.command);
const pxt=/^npx$/.test(String(plan.test_cmd.command||"").trim().split(/[ \t]+/)[0])?"pkg:package.json":null;
const pst=pnt?"pkg:scripts."+pnt.slice(4):null;
const surfL="infra:surfaces:plan"+sfx;
const planT=[pnt,pst,pxt].filter((x,i,a)=>x&&a.indexOf(x)===i);
const ghA=ghArgs(ctx.common.worktree,ctx.remoteSlug,ctx.common.default_branch);
const rcA=[JSON.stringify([plan.allowed_additions===undefined?null:plan.allowed_additions,plan.plan_diff,criteria.map((c)=>c.test_files)]),ctx.common.worktree];
const planGot=await surfaces(
surfL,
{worktree:ctx.common.worktree,rev:"HEAD",targets:planT,args:ghA},
[{name:"plan_dsn",args:[ctx.common.worktree,planPath],retry:true},{name:"runner_cfg",args:rcA,retry:true},{name:"hook_surface",args:[ctx.common.worktree,"HEAD",JSON.stringify(planT)],retry:true},{name:"ruleset_surface",args:ghA,retry:true},{name:"pr_convention",args:ghA,retry:true}],
"Plan",
);
const planHs=await hookSurface(surfL+" hook_surface",ctx.common.worktree,"HEAD",planT,"Plan",planGot);
const planRs=await rulesetSurface(surfL+" ruleset_surface",ctx.common.worktree,ctx.remoteSlug,ctx.common.default_branch,"Plan",planGot);
ctx.planRs=planRs;
hookGate("the plan scope",planScopePaths(planFacts,criteria),planHs.surface,planRs,!!wh);
const ed=planGot("plan_dsn");
requireProgram(ed,"plan_dsn",surfL);
if(typeof ed.holds!=="boolean"||!Array.isArray(ed.lines)||!relayDigestOk(ed,progKeys("plan_dsn"),"plan_dsn")||canonical(ed.args)!==canonical([ctx.common.worktree,planPath]))
halt("s","failed",surfL+": the relayed plan_dsn"+NOT_DIGEST+" or arguments","contract");
if(ed.holds){
planGot.settle();
return planFindingsStop("s",ctx,planPath,"plan doc holds a test DSN URL",[{criterion:null,finding:dsnFinding(planPath,ed.lines)}],plan.changed_symbols,plan,"db");
}
const rf=planGot("runner_cfg");
requireProgram(rf,"runner_cfg",surfL);
if(!strsOf(rf.findings)||rf.shared_sha256!==programSha("hasher")||!relayDigestOk(rf,progKeys("runner_cfg"),"runner_cfg")||canonical(rf.args)!==canonical(rcA))
halt("s","failed",surfL+": the relayed runner_cfg"+NOT_DIGEST+", hasher sha256 or arguments","contract");
if(rf.findings.length)return planGot.settle(),planFindingsStop("s",ctx,planPath,"runner config refused",rf.findings.map((f)=>({criterion:null,finding:f})),plan.changed_symbols,plan,"hash");
if((pnt&&!planHs.make_paths[pst])||(pxt&&!planHs.make_paths[pxt]))planGot.settle();
if(pnt&&!planHs.make_paths[pst])
return planFindingsStop("s",ctx,planPath,"npm test_cmd",[{criterion:null,finding:"package.json (a JSON object with a string scripts."+pnt.slice(4)+") is not tracked at the worktree root at HEAD; npm would walk up into the main checkout"}],plan.changed_symbols,plan);
if(pxt&&!planHs.make_paths[pxt])
return planFindingsStop("s",ctx,planPath,"npx test_cmd",[{criterion:null,finding:"package.json is not tracked at the worktree root at HEAD (or is not a JSON object); npx would resolve the main checkout's prefix"}],plan.changed_symbols,plan);
const conventions=await prConvention(surfL+" pr_convention",ctx.common.worktree,ctx.remoteSlug,ctx.common.default_branch,planGot);
planGot.end();
let callerOcc=null;
let autoDontCare=null;
let autoUnlisted=null;
let symbolMap=cs.clean;
if(cs.clean.length){
const cc=await callerCheck("infra:callers"+sfx,cs.clean,ctx.common.worktree,planPath,ctx.runtimeDocs);
if(cc.findings.length)return planFindingsStop("j",ctx,planPath,"changed_symbols misses or misplaces occurrences",cc.findings,plan.changed_symbols,plan);
callerOcc=cc.occurrences;
autoDontCare=cc.auto;
autoUnlisted=Object.assign({},cc.unlisted);
symbolMap=cs.clean.map((s)=>{
const have=s.occurrences.map((o)=>occurrenceKey(o.at));
const add=cc.auto[s.symbol].filter((h)=>have.indexOf(h)<0).map((h)=>({at:h,criterion:null,dont_care:AUTO_DONT_CARE}));
return add.length?{symbol:s.symbol,occurrences:s.occurrences.concat(add)}:s;
});
const nAuto=symbolMap.reduce((a,s,i)=>a+s.occurrences.length-cs.clean[i].occurrences.length,0);
const nUnl=Object.keys(cc.unlisted).reduce((a,k)=>a+cc.unlisted[k],0);
gate("callers: "+(wh?cs.clean.length+" symbol(s) ("+wh+")":cs.clean.map((s)=>s.symbol+" "+s.occurrences.length).join(", "))+" occurrence(s) mapped; git grep -w agrees"+(nAuto?"; "+nAuto+" doc or lock hit(s) mapped "+JSON.stringify(AUTO_DONT_CARE):"")+(nUnl?"; "+nUnl+" doc or lock hit(s) left to auto dont_care by count and hash (not listed)":""));
}
planFacts.changed_symbols=symbolMap;
const fb=slugify(String(ctx.remoteSlug||"").split("/").pop(),20);
const component=COMPONENT_RE.test(String(plan.component))?plan.component:COMPONENT_RE.test(fb)?fb:"repo";
if(component!==plan.component)gate("planner component "+(wh?"("+wh+")":JSON.stringify(plan.component===undefined?null:plan.component))+" unusable; component "+component);
const fmtLabel="infra:format-plan"+sfx;
await pathRecheck("format-plan"+sfx,"Plan");
const fmt=await infra(fmtLabel,formatPlanPrompt({worktree:ctx.common.worktree,plan_path:planPath,scratch_dir:ctx.common.scratch_dir}),"Plan",INFRA_AGENT,undefined,undefined,undefined,wh||undefined);
if(!Array.isArray(fmt.changed_paths))halt("s","failed",fmtLabel+" returned no changed_paths list");
const ff=fmt.format;
requireProgram(ff,"format_files",fmtLabel);
if(!relayDigestOk(ff,progKeys("format_files"),"format_files")||!strsOf(ff.files)||!Array.isArray(ff.hook_failures)||!strsOf(ff.base_red))
halt("s","failed",fmtLabel+": the relayed format result"+NOT_DIGEST,"contract");
if(ff.refused.length)halt("s","needs_human",fmtLabel+": hook config, a hook entry or a symlinked path differs from HEAD: "+(wh?ff.refused.length+" path(s)":logPath(ff.refused.join(", ")))+" ("+(wh||ff.note)+")","hooks");
if(ff.note==="pre-commit is not installed")halt("s","needs_human",fmtLabel+": pre-commit is not installed; the plan doc cannot run the repo's hooks","hooks");
if(ff.fix_timeout||!ff.stable||ff.hook_failed)
halt("s","needs_human",fmtLabel+": the repo's hooks "+(ff.fix_timeout?"ran out of time":!ff.stable?"still rewrite the plan after 3 runs":"fail on the plan doc")+" ("+ff.runs+" run(s)): "+(wh||ff.hook_head),"hooks");
if(ff.base_red.length)gate("warning: hooks red at the plan base, not caused by the plan doc: "+ff.base_red.join(", "));
const fmtOther=fmt.changed_paths.map((x)=>normPath(String(x))).filter((x)=>x!==planPath);
if(fmtOther.length)
halt("s","needs_human",fmtLabel+": the hooks changed paths other than the plan: "+(wh?fmtOther.length+" path(s) ("+wh+")":logPath(fmtOther.join(", ")))+" (never committed; clean the worktree)","scope");
gate(fmtLabel+": "+(ctx.withheld?WITHHELD_NOTE:fmt.reason||"hooks run on "+planPath));
const dc=fmt.dsn_check;
requireProgram(dc,"plan_dsn",fmtLabel);
if(typeof dc.holds!=="boolean"||!Array.isArray(dc.lines)||!(dc.holds||SHA256_RE.test(dc.plan_sha256))||!relayDigestOk(dc,progKeys("plan_dsn"),"plan_dsn"))
halt("s","failed",fmtLabel+": the relayed dsn_check"+NOT_DIGEST,"contract");
if(canonical(dc.args)!==canonical([ctx.common.worktree,planPath]))
halt("s","failed",fmtLabel+": plan_dsn ran on other arguments ("+JSON.stringify(dc.args===undefined?null:dc.args)+")","contract");
if(dc.holds)return planFindingsStop("s",ctx,planPath,"plan doc holds a test DSN URL",[{criterion:null,finding:dsnFinding(planPath,dc.lines)}],plan.changed_symbols,plan,"db");
state.planDoc=dc.plan_sha256;
const aEnv=dbInputs("audit");
await pathRecheck("plan-audit"+sfx,"Plan");
if(rs&&dc.plan_sha256!==rs.sha)halt("s","needs_human",fmtLabel+": the resumed plan doc hashes "+dc.plan_sha256+", audited "+rs.sha,"scope");
state.audits=(state.audits||0)+1;
const audit=rs?{verdict:"approve"}:requireOk(
"plan-audit",
await callRole(
"plan-audit",
"role:plan-audit"+sfx,
Object.assign({},ctx.common,planFacts,{
brief:ctx.brief,
plan_path:planPath,
criteria,
plan_diff:plan.plan_diff.slice(),
base_ref:ctx.baseRef,
mode:"writeback=false",
caller_check:{method:CALLER_METHOD,limits:CALLER_LIMITS,occurrences:callerOcc,auto_dont_care:autoDontCare,auto_unlisted:autoUnlisted},
prior_round:priorRoundView(prior),
},planRs.checks.length?{required_checks:planRs.checks}:{},aEnv),
"Plan",
null,
false,
false,
null,
null,
ctx.withheld?WITHHELD_NOTE:undefined,
),
ctx.withheld?WITHHELD_NOTE:undefined,
);
const refusal=audit.verdict==="plan_defect"||audit.verdict==="untestable_criteria";
if(refusal)
return planFindingsStop("j",ctx,planPath,"plan-audit verdict "+audit.verdict,(audit.routed_findings||[]).map(({human_only,...f})=>f),plan.changed_symbols,plan,"audit",audit.reason||audit.verdict);
if(audit.verdict!=="approve"){
const first=(audit.routed_findings||[]).slice(0,3).map((f)=>(f.criterion||"-")+": "+f.finding);
const vtext=ctx.withheld?(VERDICTS["plan-audit"].indexOf(audit.verdict)>=0?audit.verdict:"off the schema")+": "+withheldText(audit.routed_findings||[],plan):(audit.verdict||"missing")+(first.length?": "+first.join("; "):"");
halt(audit.verdict?J_TASK:"s",
audit.verdict?"needs_human":"failed",
"plan-audit verdict "+vtext+afterRounds(ctx),
"audit",
);
}
gate("plan-audit: approve"+(rs?" (checkpoint of run "+rs.run+")":""));
state.audited={plan:raw,sha:dc.plan_sha256,path:planPath,round:ctx.auditRound||0,prior:ctx.priorRound||null,fp:ctx.lastFp||null,seen:ctx.seen,ex:plan[HELD_OUT_KEY]||[],criteria,held:rs?rs.held:undefined};
const adv=(audit.routed_findings||[]).filter((f)=>f&&typeof f.finding==="string");
if(ctx.withheld&&adv.length)gate("plan-audit advisory finding (approve): "+withheldText(adv,plan));
for(const f of audit.routed_findings||[])
if(!ctx.withheld&&f&&typeof f.finding==="string")gate("plan-audit advisory finding (approve): "+(f.criterion||"-")+": "+f.finding);
const gt=planScopePaths(planFacts,criteria).filter((p)=>GATE_PATH_RE.test(p));
if(plan.touches_gate===true||gt.length){
gate("plan sweep triggered ("+(plan.touches_gate===true?"touches_gate":"")+(gt.length?" paths "+(wh?gt.length+" ("+wh+")":logPath(gt.join(", "))):"")+")");
await pathRecheck("sweep:plan"+sfx,"Plan");
const sw=await callRole("gate-change-nonweakening-sweep","role:gate-change-nonweakening-sweep:plan"+sfx,Object.assign({},ctx.common,{mode:"plan",base_ref:ctx.baseRef,criteria,plan_path:planPath,brief:ctx.brief},aEnv),"Plan",null,false,false,null,null,ctx.withheld?WITHHELD_NOTE:undefined);
const um=sw&&sw.status==="ok"&&Array.isArray(sw.units)?sw.units.find((u)=>!u||typeof u!=="object"||u.shipped_refuses==null||u.new_refuses==null):null;
if(!sw||sw.status!=="ok"||!Array.isArray(sw.units))gate("warning: plan sweep did not finish ("+(ctx.withheld?WITHHELD_NOTE:logPath((sw&&sw.reason)||"no result"))+"); the post-PR sweep decides");
else if(sw.verdict==="weakening"){
const loose=sw.units.filter((u)=>u&&u.shipped_refuses===true&&u.new_refuses===false);
const fs=(loose.length?loose:[{unit:"(see the sweep units)",mutation:sw.reason}]).map((u)=>({criterion:null,finding:"planned gate accepts "+u.unit+" ("+u.mutation+") that the shipped gate refuses; make it an Open decision citing the brief, or keep the refusal"}));
return planFindingsStop("s",ctx,planPath,"plan sweep verdict weakening",fs,plan.changed_symbols,plan,"intent");
}else if(um!==undefined)gate("warning: plan sweep unit "+(ctx.withheld?"("+WITHHELD_NOTE+")":logPath(um&&um.unit!=null?um.unit:"?")+" not measured ("+logPath(um&&um.mutation!=null?um.mutation:"no reason given")+")")+"; the post-PR sweep decides");
else gate("plan sweep: "+sw.verdict+" ("+sw.units.length+" unit(s))");
}
const testable=testableOf(criteria);
const est=plan.fleet_estimate&&typeof plan.fleet_estimate==="object"?plan.fleet_estimate:{};
if(typeof est.criteria==="number"&&est.criteria!==testable.length)
gate("planner fleet_estimate.criteria "+est.criteria+" != "+testable.length+" testable criteria");
return{
planPath,
auditedSha:dc.plan_sha256,
criteria,
testable,
planFacts,
rulesetSurface:planRs,
conventions,
component,
planDiff:plan.plan_diff.slice(),
tldr:plan.tldr.trim(),
fleetSize:{
criteria:testable.length,
est_agents:typeof est.agents==="number"?est.agents+(planFacts.wraps_tools?3*((typeof est.rounds==="number"&&est.rounds>=0?Math.floor(est.rounds):0)+1):0):null,
est_rounds:typeof est.rounds==="number"?est.rounds:null,
},
relaxed:ctx.relaxed||[],
[HELD_OUT_KEY]:plan[HELD_OUT_KEY],
};
}
const MAX_SHORT_TEST_ROUNDS=2;
function isShortPath(pf){
return!!pf&&typeof pf.est_diff_lines==="number"&&pf.est_diff_lines<SHORT_PATH_MAX_DIFF&&pf.new_behaviour===false;
}
async function commitPlanAndRef(ctx){
enter("SEAL");
const sfx=ctx.suffix||"";
const refName=planRefName(ctx.fields.taskId);
const base={worktree:ctx.worktree,branch:ctx.branch,plan_path:ctx.fields.planPath};
const stLabel="infra:stage-plan"+sfx;
const st=await infra(stLabel,stagePlanPrompt(base),ctx.phaseName,INFRA_AGENT,undefined,undefined,undefined,ctx.withheld?WITHHELD_NOTE:undefined);
requireProgram(st.plan_hash,"plan_hash",stLabel);
const stagedSha=st.plan_hash.plan_sha256;
if(!relayDigestOk(st.plan_hash,progKeys("plan_hash:sections"),"plan_hash")||canonical(st.plan_hash.args)!==canonical([ctx.worktree,"",ctx.fields.planPath,"sections"]))
halt("s","failed",stLabel+": the relayed plan hash"+NOT_DIGEST+" or arguments");
if(typeof stagedSha!=="string"||!SHA256_RE.test(stagedSha))halt("s","failed",stLabel+" returned no usable plan_sha256");
if(planSectionsProblem(st.plan_hash))halt("s","failed",stLabel+": "+planSectionsProblem(st.plan_hash));
const stagedOd=sectionsOf(st.plan_hash);
if(stagedSha!==ctx.auditedSha)halt("s","needs_human",stLabel+": plan doc changed after audit: "+stagedSha+", audited "+ctx.auditedSha,"scope");
const heldOut=(state.heldMeta=ctx.held!==undefined?ctx.held:await heldOutWrite(ctx,stagedSha));
const sealAt=(writers)=>{
const gates=odForces(stagedOd)&&!(ctx.decideBump&&versionBumpOnly(stagedOd,ctx.fields.planFacts.repo_obligations))?0:ctx.gates||0;
const history=Object.assign({},ctx.fields.history,{agents:ctx.fields.history.agents+state.agents+ctx.after+gates+2+writers,audits:(ctx.fields.history.audits||0)+(state.audits||0)},ctx.from&&{resumed_from:ctx.from});
return makePlanRef(Object.assign({},ctx.fields,{planSha:stagedSha,history,planBase:ctx.planBase,heldOut}));
};
let writers=1;
let full=sealAt(writers);
for(let k=0;k<4;k++){
const n=Math.ceil(chunked(refMessage(full),PLAN_CHUNK_CHARS).chunks.length/CHUNKS_PER_WRITER);
if(n===writers)break;
writers=n;
full=sealAt(writers);
}
const c=chunked(refMessage(full),PLAN_CHUNK_CHARS);
const msgSha=c.expected;
const label="infra:commit-plan"+sfx;
const chunkDir=scratchOf(ctx.worktree)+"/chunks/plan-ref-"+safeName(state.nonce+sfx);
const cpInputs=Object.assign({},base,{task_id:full.task_id,plan_base:ctx.planBase,chunk_dir:chunkDir},ctx.retire?{retire:ctx.retire}:{});
const pfx="infra:plan-chunks"+sfx;
await writeChunksParallel(pfx,chunkDir,c,c.chunks.map((x,i)=>i),ctx.phaseName,0,"plan ref");
const r=await chunkRounds(
label,pfx,chunkDir,c,ctx.phaseName,
async(lbl,round)=>{
await pathRecheck("commit-plan"+sfx+(round?":rewrite-"+round:""),ctx.phaseName);
return dispatch(lbl,commitPlanPrompt(cpInputs,c),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:ctx.phaseName});
},
"plan ref","nothing was sealed","commit",
);
if(ctx.onRefWrite&&r&&r.status==="ok")ctx.onRefWrite();
if(r.status!=="ok")halt("s",r.status==="failed"?"failed":"needs_human",label+" returned "+r.status+": "+((ctx.withheld&&WITHHELD_NOTE)||r.reason||"no reason"));
requireProgram(r,"plan_ref_write",label,"failed","commit");
if(typeof r.plan_commit!=="string"||!SHA_RE.test(r.plan_commit)||r.plan_base!==ctx.planBase||typeof r.tag_sha!=="string"||!SHA_RE.test(r.tag_sha)||!Array.isArray(r.dirty)||!relayDigestOk(r,progKeys("plan_ref_write"),"plan_ref_write"))
halt("s","failed",label+": the relayed plan commit, base and tag object do not match the program's digest ("+(ctx.withheld?WITHHELD_TOKEN:JSON.stringify(r.plan_commit===undefined?null:r.plan_commit))+")","commit");
if(r.dirty.length)halt("s","needs_human",label+": the worktree is not clean after the plan doc left it: "+(ctx.withheld?r.dirty.length+" path(s) ("+WITHHELD_NOTE+")":logPath(r.dirty.join(", "))),"scope");
if(r.reused===true)gate("reused plan commit "+r.plan_commit+": the plan doc is unchanged; no new commit");
if(ctx.retire){
const rt=r.retire;
if(rt)requireProgram(rt,"parked",label,"failed","commit");
const rtOk=!!rt&&typeof rt.moved==="boolean"&&canonical(rt.args)===canonical([ctx.retire.dir,ctx.retire.used])&&relayDigestOk(rt,progKeys("parked:retire"),"parked");
gate(rtOk?"parked folder "+ctx.retire.dir+(rt.moved?" moved to "+ctx.retire.used:" not moved (gone, or taken in "+ctx.retire.used+")"):"warning: "+label+": the parked retire relay is unusable; "+ctx.retire.dir+" may stay");
}
const tiny={branch:full.branch,plan_commit:r.plan_commit,plan_ref:refName,ref_sha256:msgSha,repo:full.brief.repo};
const v=await verifyPlanCommit(ctx,sfx,r,full,stagedSha,msgSha,tiny);
const sections=sectionsOf(v.plan_hash);
if(odState(sections)!==odState(stagedOd))
halt("s","failed","infra:verify-plan-commit"+sfx+": the sealed plan's open decisions are "+odState(sections)+", the staged plan's "+odState(stagedOd));
if(ctx.onRefs)ctx.onRefs(v.plan_ref.refs);
gate("plan sealed locally at "+r.plan_commit+" on "+r.plan_base+", off the branch ("+(ctx.withheld?"("+WITHHELD_NOTE+")":full.plan_path)+" sha256 "+full.plan_sha256+"); sealed ref at "+refName+" (sha256 "+msgSha+"); not pushed");
return{full,tiny,sections};
}
async function verifyPlanCommit(ctx,sfx,w,full,stagedSha,msgSha,tiny){
const label="infra:verify-plan-commit"+sfx;
const refName=tiny.plan_ref;
const relayProblem=(v)=>{
if(v&&v.status!=="ok"&&ctx.withheld)return"returned "+(["ok","failed","needs_human"].indexOf(v.status)>=0?v.status:"(withheld)")+": "+WITHHELD_NOTE;
if(!v||v.status!=="ok")return"returned "+(v?v.status:"nothing")+": "+((v&&v.reason)||"no reason");
const pf=v.plan_files;
const ph=v.plan_hash;
const pr=v.plan_ref;
for(const[o,n]of[[pf,"plan_files"],[ph,"plan_hash"],[pr,"plan_ref"]]){
const pp=programProblem(o,n);
if(pp)return pp;
}
if(typeof pf.head!=="string"||!SHA_RE.test(pf.head)||!Array.isArray(pf.files)||!relayDigestOk(pf,progKeys("plan_files"),"plan_files"))
return"the relayed head and files do not match the program's digest (a path was dropped or changed in the copy)";
if(!Array.isArray(pf.dsn_paths))return"no dsn_paths list in the plan_files output";
if(canonical(pf.args)!==canonical([ctx.worktree,w.plan_commit]))return OTHER_ARGS+" ("+JSON.stringify(pf.args===undefined?null:pf.args)+")";
if(typeof ph.plan_sha256!=="string"||!SHA256_RE.test(ph.plan_sha256)||!relayDigestOk(ph,progKeys("plan_hash:sections"),"plan_hash")||canonical(ph.args)!==canonical([ctx.worktree,w.plan_commit,full.plan_path,"sections"]))return"no usable plan_sha256 (digest or arguments)";
if(planSectionsProblem(ph))return planSectionsProblem(ph);
if(!Array.isArray(pr.refs))return"no plan ref list";
return null;
};
const inputs={worktree:ctx.worktree,plan_commit:w.plan_commit,plan_path:full.plan_path,task_id:full.task_id};
let v=null;
let problem=null;
for(let attempt=0;attempt<2;attempt++){
v=await dispatch(label,verifyPlanCommitPrompt(inputs),{schema:INFRA_SCHEMA,agentType:JUDGE_AGENT,phase:ctx.phaseName});
problem=relayProblem(v);
if(!problem){
if(attempt)gate("verify-plan-commit: retried once ("+label+")");
break;
}
gate(label+": "+problem+(attempt?"":"; asking once more"));
}
if(problem){
state.unverifiedPlanRef=tiny;
halt("s","failed",label+": "+problem+"; the plan commit "+w.plan_commit+" and ref "+refName+" stay unverified (build mode re-verifies them at load-ref)","commit");
}
const pf=v.plan_files;
if(pf.commit!==w.plan_commit||pf.parent!==full.plan_base||pf.head!==ctx.expectHead)
halt("s","failed",label+": plan commit "+pf.commit+" on "+pf.parent+" with HEAD "+pf.head+", not "+w.plan_commit+" on "+full.plan_base+" with HEAD "+ctx.expectHead,"commit");
if(v.plan_hash.plan_sha256!==stagedSha)
halt("s","failed",label+": the committed plan hashes "+v.plan_hash.plan_sha256+", the staged plan "+stagedSha);
const files=Array.from(new Set(pf.files.map((f)=>normPath(String(f)))));
if(files.length!==1||files[0]!==normPath(full.plan_path))
halt("s","needs_human",label+": the plan commit holds "+logPath(JSON.stringify(pf.files))+", not exactly "+full.plan_path+" (nothing else may be committed, .fleet/ least of all)","scope");
if(pf.dsn_paths.length)
halt("s","needs_human",label+": the committed plan "+logPath(JSON.stringify(pf.dsn_paths))+" holds mysql:// (a test DSN); fix the plan doc, then re-run plan","db");
const e=v.plan_ref.refs.find((x)=>x&&x.name===refName);
const ep=planRefMetaProblem(e,w.plan_commit,msgSha)||(e.tag_sha!==w.tag_sha?"tag object "+e.tag_sha+" is not the one written ("+w.tag_sha+")":null);
if(ep)halt("s","failed",label+": the plan ref "+refName+" differs from the sealed ref ("+ep+")");
return v;
}
function heldOutProblem(h){
const pc=(h&&h.per_criterion)||0;
const n=Array.isArray(pc)?0:Object.values(Object(pc)).reduce((a,v)=>a+(Number.isInteger(v)&&v>0?v:NaN),0);
return Object.keys(h||0).sort()+""!=="count,per_criterion,sha256"||typeof h.sha256!=="string"||!SHA256_RE.test(h.sha256)||h.count!==n||!n;
}
async function heldOutWrite(ctx,sha){
const ex=ctx.heldOut;
const none=(why)=>(gate("held-out: "+why+"; held_out null"),null);
if(!Array.isArray(ex)||!ex.length)return none(ex?"no example":"not stored on a re-plan");
const c=chunked(JSON.stringify({examples:ex,visible:ctx.fields.criteria.map((k)=>k.examples),ids:ctx.fields.criteria.map((k)=>k.id)}));
if(c.chunks.length>CHUNKS_PER_WRITER)return none("too many chunks");
const dir=scratchOf(ctx.worktree)+"/chunks/held-out-"+safeName(state.nonce);
const args=[ctx.worktree,ctx.fields.taskId,ctx.fields.planPath,sha,dir,String(c.chunks.length),c.expected,JSON.stringify(c.shas)];
const r=await softDispatch(
"infra:held-out:write",
INFRA_STEP+"store the held-out examples; never decode the chunks.\n"+
inputsLine({task_id:args[1],chunk_dir:dir})+"a. "+CHUNK_WRITE(dir)+"\nb. "+RUN_EXACT+progCmd("held_out",["write"].concat(args))+
"\n"+PRINTS_ONE+printsKeys("held_out:write")+COPY_DIGEST+"Return {status, reason, "+returnKeys("held_out:write")+"}.\n"+
c.chunks.map((x,i)=>"chunk "+i+" sha256 "+c.shas[i].sha256+":\n"+x+"\n").join(""),
{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:ctx.phaseName},
);
const ok=r&&r.status==="ok"&&relayDigestOk(r,progKeys("held_out:write"),"held_out")&&canonical(r.args)===canonical(args);
if(ok&&r.dropped.length)gate("held-out: dropped "+JSON.stringify(r.dropped));
const h=ok&&{sha256:r.sha256,count:r.count,per_criterion:r.per_criterion};
if(!h||heldOutProblem(h))return none(ok?"nothing kept":"the store write failed");
gate("held-out: "+h.count+" example(s) stored "+JSON.stringify(h.per_criterion));
return h;
}
function scratchOf(worktree){
return String(worktree).replace(/\/+[^/]+\/*$/,"")+"/scratch";
}
function safeName(s){
return String(s).replace(/[^A-Za-z0-9_.-]/g,"-");
}
function makePlanRef(f){
const ref=stripHeldOut({
branch:f.branch,
plan_base:f.planBase,
plan_path:f.planPath,
plan_sha256:f.planSha,
criteria:f.criteria,
brief:f.brief,
task_id:f.taskId,
slug:f.slug,
tldr:f.tldr,
plan_diff:f.planDiff,
plan_facts:f.planFacts,
history:f.history,
project:typeof f.project==="string"&&f.project?f.project:null,
held_out:f.heldOut||null,
relaxed:Array.isArray(f.relaxed)?f.relaxed.slice():[],
});
if(f.policy&&typeof f.policy==="object")ref.policy=stripHeldOut(f.policy);
ref.seal=sealOf(ref);
return ref;
}
function countsOf(h){
const o=Object.assign({},h);
delete o.preflight;
delete o.loop;
return o;
}
function awaiting(reason,p,pc,extra){
enter("CONFIRM");
const sec=pc.sections;
return stripHeldOut(
Object.assign(finish("awaiting_confirmation",reason),{
tldr:p.tldr,
plan_diff:p.planDiff,
fleet_size:p.fleetSize,
plan_path:p.planPath,
commands:p.planFacts.commands,
plan_ref:pc.tiny,
cumulative:countsOf(pc.full.history),
},sectionsFields(sec),extra||{}),
);
}
function isPlanCommit(c,taskId,refs){
if(!c||!new RegExp("^plan\\("+escapeRe(taskId)+"\\): ").test(String(c.subject||"")))return false;
if(!Array.isArray(c.files)||!c.files.length)return false;
const files=Array.from(new Set(c.files.map((f)=>normPath(String(f)))));
const nameRe=new RegExp("^refs/fleet/"+escapeRe(taskId)+"/plan(-[0-9]+)?$");
for(const e of refs||[]){
if(!e||!nameRe.test(String(e.name)))continue;
if(e.type!=="tag"||e.target_type!=="commit"||e.target!==c.sha||typeof e.sha256!=="string"||!SHA256_RE.test(e.sha256))continue;
if(e.ref_ok!==true||e.task_id!==taskId||typeof e.plan_path!=="string")continue;
if(files.length===1&&files[0]===normPath(e.plan_path))return true;
}
return false;
}
function buildCommitsOf(commits,taskId,refs){
return commits.filter((c)=>!isPlanCommit(c,taskId,refs));
}
const ORIGIN_FIX="the build cannot push; set a GitHub or https origin";
function originHalt(ws){
const u=ws.remoteUrl;
if(validRemoteUrl(u))return null;
return(!ws.urlRead?"origin URL not read (no digest-checked remote_url_check)":!u?"origin has no URL":"origin URL "+capPath(u.replace(/^([^:\/]*:\/\/)[^\/]*@/,"$1***@"))+" is not an https or git@host: URL")+"; "+ORIGIN_FIX;
}
function validRemoteUrl(u){
return typeof u==="string"&&/^(https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/[A-Za-z0-9._~\/-]+|git@[A-Za-z0-9.-]+:[A-Za-z0-9._~\/-]+)$/.test(u);
}
const IAC_TF="terra"+"form";
function isIacPath(p){
const segs=normPath(String(p)).toLowerCase().split("/");
const b=segs[segs.length-1];
if(segs.some((x)=>x==="."+IAC_TF||x===IAC_TF+".d"||x==="."+IAC_TF+".d"))return true;
if(segs.slice(0,-1).indexOf(".spacelift")>=0)return true;
if(/\.(tf|tofu|tf\.json|tofu\.json|tfvars|tfvars\.json|tofuvars|tofuvars\.json|hcl|hcl\.json|tfbackend)$/.test(b))return true;
const names=["."+IAC_TF+"rc","."+IAC_TF+"-version",".open"+"to"+"fu-version","."+"to"+"fu-version","atlan"+"tis.yaml","atlan"+"tis.yml"];
if(names.indexOf(b)>=0||/\.tfrc$/.test(b))return true;
return new RegExp("^"+"dig"+"ger\\.ya?ml$").test(b);
}
const FENCED_FILES=[".fleet-test-db.json",".fleet-runtime-docs.json"];
const SCOPE_PATH_CHARS_BAD_RE=/[`\u0000-\u001f\u007f-\u009f]/;
function fencePathProblem(p){
const q=normPath(p);
const segs=q.split("/");
const dirs=segs.slice(0,-1).map((x)=>x.toLowerCase());
const base=segs[segs.length-1].toLowerCase();
if(dirs.indexOf(".fleet")>=0)return"fleet internal path (.fleet/)";
if(FENCED_FILES.some((f)=>f.toLowerCase()===q.toLowerCase()))return"fleet-fenced file "+q;
if(segs.some((x)=>["."+"terra"+"form","terra"+"form.d","."+"terra"+"form.d"].indexOf(x.toLowerCase())>=0))return"provider plugin directory";
if(segs.some((x)=>x.toLowerCase()===".github"))return".github/ (CI, settings, rulesets)";
if(HOOK_PATH_RE.test(q))return"hook surface (a CI or hook-manager path)";
if(q.toLowerCase().indexOf("rulesets")>=0)return"rulesets";
if(secretLikePath(q,String(p)))return"secret-like path";
if(q.split(/[\/\\]/).some((x)=>x==="."||x===".."))return"has a . or .. segment";
if(SCOPE_PATH_CHARS_BAD_RE.test(String(p)))return"has a backtick or a control character";
return null;
}
const SECRET_SOURCE_EXT=/\.(py|pyi|js|mjs|cjs|jsx|ts|tsx|mts|cts|go|rs|java|kt|kts|scala|groovy|rb|php|cs|fs|c|h|cc|cpp|cxx|hpp|hh|m|mm|swift|dart|ex|exs|erl|hs|clj|lua|r|jl|vue|svelte)$/;
function secretLikePath(q,raw){
const segs=q.split(/[\/\\]/).map((x)=>x.toLowerCase());
const base=segs[segs.length-1];
if(segs.slice(0,-1).some((x)=>x==="secret"||x==="secrets"))return true;
const sn=q.split("/").pop().toLowerCase();
for(const b of[sn,base]){
if(b.indexOf(".env")===0||/\.(pem|key|p12|pfx)$/.test(b)||/^id_(rsa|dsa|ecdsa|ed25519)/.test(b))return true;
if(b.indexOf("kubeconfig")===0||[".netrc",".npmrc",".pypirc"].indexOf(b)>=0)return true;
}
return/secret|credentials/.test(sn)&&!(sn===base&&SECRET_SOURCE_EXT.test(base)&&SECRET_SOURCE_EXT.test(String(raw==null?q:raw).toLowerCase()));
}
function pathFenceProblems(paths){
const out=[];
for(const p of paths){
const why=fencePathProblem(p);
if(why)out.push("path "+JSON.stringify(p)+": "+why);
}
return out;
}
function scopeProblems(ctx){
const out=[];
const paths=[];
for(const c of ctx.criteria)for(const f of c.test_files)paths.push(f);
const aa=ctx.planFacts.allowed_additions;
if(aa&&Array.isArray(aa.files))for(const f of aa.files)if(typeof f==="string")paths.push(f);
for(const o of ctx.planFacts.repo_obligations||[])for(const f of o.files||[])if(typeof f==="string")paths.push(f);
out.push(...pathFenceProblems(paths));
for(const c of ctx.planFacts.commands||[])
if(FENCE_COMMAND_RE.test(String(c.command||"")))out.push("command "+JSON.stringify(c.command)+" names kubectl, helm or an IaC tool");
if(!ctx.branch||ctx.branch===ctx.defaultBranch)out.push("target branch "+JSON.stringify(ctx.branch)+" is the default branch");
if(ctx.brief.repo!==ctx.callerRepo)out.push("work repo "+ctx.brief.repo+" is not the caller's repo "+ctx.callerRepo);
return out;
}
function inlineCodeArgv(t){
const V0={python:["-W","-X","-Q"],node:["-r","--require","--import","--loader"],git:["-c","-C","--config-env","--git-dir","--work-tree","--namespace"],env:["-u","--unset","-C","--chdir"],perl:[],ruby:[]};
const V=Object.assign({},V0,{python:V0.python.concat("--check-hash-based-pycs"),node:V0.node.concat("-C","--conditions","--title","--input-type"),perl:["-I","-r"],ruby:["-I","-r"]});
const cl=(x,l)=>new RegExp("^-[A-Za-z]*["+l+"][A-Za-z]*$").test(x);
const lead=(rest,kind,val)=>{
const out=[];
for(let k=0;k<rest.length&&rest[k].charAt(0)==="-"&&rest[k]!=="--";k++){
if(kind==="python"&&rest[k]==="-m")break;
const v=val.indexOf(rest[k])>=0&&k+1<rest.length?rest[k+1]:null;
out.push([rest[k],v]);
if(v!==null)k++;
}
return out;
};
for(let i=0;i<t.length;i++){
const b=t[i].split("/").pop();
const rest=t.slice(i+1);
const kind=/^(sh|bash|zsh|dash|ksh)$/.test(b)?"sh":/^python[0-9.]*$/.test(b)?"python":b==="nodejs"?"node":b;
const opts=kind==="sh"?rest.map((x)=>[x,null]):V0[kind]?lead(rest,kind,V0[kind]).concat(lead(rest,kind,V[kind])):[];
const lo=(o,v)=>(v||o).toLowerCase();
const hit={
sh:(o)=>cl(o,"c"),
python:(o)=>cl(o,"c"),
node:(o)=>cl(o,"ep")||["--eval","--print"].indexOf(o.split("=")[0])>=0,
perl:(o)=>cl(o,"eE"),
ruby:(o)=>cl(o,"e"),
env:(o)=>cl(o,"S")||o.indexOf("--split-string")===0,
git:(o,v)=>/^(-c)?alias\./.test(lo(o,v))||(o.indexOf("--config-env")===0&&lo(o,v).indexOf("alias.")>=0),
}[kind];
if(hit&&opts.some(([o,v])=>hit(o,v)))return true;
}
return false;
}
function commandShapeProblems(commands){
const problems=[];
const hookIds=[];
for(const c of commands||[]){
if(c.run_by==="nobody"){
problems.push((c.id||c.kind)+": refused command "+JSON.stringify(c.command)+" (run_by nobody)");
continue;
}
if(c.kind==="test_cmd"){
if(inlineCodeArgv(String(c.command||"").trim().split(/[ \t]+/)))
problems.push((c.id||c.kind)+": test_cmd runs inline code "+JSON.stringify(c.command)+"; scratch_copy run refuses it, so the judges' copy check cannot run");
continue;
}
const m=c.kind==="check_cmd"?PRECOMMIT_CMD_RE.exec(String(c.command||"")):null;
if(!m){
problems.push((c.id||c.kind)+": "+JSON.stringify(c.command)+" is not `pre-commit run <id> [--all-files] [--hook-stage <s>]`");
continue;
}
hookIds.push({id:c.id,hook:m[1]});
}
return{problems,hookIds};
}
function hookIdProblems(hookIds,cfg){
if(!cfg||cfg.present!==true)return["no .pre-commit-config.yaml at the plan commit"];
if(cfg.error||cfg.parser!=="yaml"||!Array.isArray(cfg.ids))
return[".pre-commit-config.yaml unreadable: "+(cfg.error||"no parser")];
const out=[];
const count={};
for(const id of cfg.ids)count[id]=(count[id]||0)+1;
for(const h of hookIds){
if(!count[h.hook])out.push(h.id+": hook id "+h.hook+" not in .pre-commit-config.yaml at the plan commit");
else if(count[h.hook]>1)out.push(h.id+": hook id "+h.hook+" appears "+count[h.hook]+" times in .pre-commit-config.yaml");
}
return out;
}
function intentProblems(r,planDiff){
if(r.status!=="ok")return["intent judge returned "+r.status+": "+(r.reason||"no reason")];
const out=[];
const filed=r.deviations.map((d)=>d&&d.item).concat(Array.isArray(r.bookkept)?r.bookkept:[]);
for(const x of planDiff||[])if(x!=="new plan"&&filed.indexOf(x)<0)out.push("plan_diff entry "+JSON.stringify(x)+" is neither a deviation nor bookkept");
if(r.verdict!=="approve")out.push("intent verdict "+r.verdict+": "+(r.reason||""));
for(const d of r.deviations){
const tag=JSON.stringify((d&&d.item)||"?");
if(!d||d.verdict!=="approve")out.push("deviation "+tag+" refused: "+((d&&d.reason)||""));
else if(typeof d.allowed_by!=="string"||!d.allowed_by.trim())out.push("deviation "+tag+" has no allowed_by");
else if(d.fails_closed!==true)out.push("deviation "+tag+" does not fail closed");
}
if(!r.coverage||r.coverage.covered!==true)
out.push("coverage incomplete: "+((r.coverage&&(r.coverage.missing||[]).join("; "))||"covered is not true"));
const cl=r.classification;
if(!cl||typeof cl!=="object"||Array.isArray(cl))out.push("no classification of change_kind and new_behaviour");
else{
for(const k of["change_kind","new_behaviour"])
if(cl[k]!=="approve")out.push("classification "+k+" "+JSON.stringify(cl[k]===undefined?null:cl[k])+" (needs approve)");
if(typeof cl.quote!=="string"||!cl.quote.trim())out.push("classification quote is empty (needs a verbatim quote from the task)");
}
return out;
}
function needsMaxSection(check,reasons,intent,planPath,tiny,relaxedAsk){
const lines=["## Needs Max: auto-confirm stopped at the "+check+" check","","Failed check: `"+check+"`","","Reasons:"];
for(const r of reasons)lines.push("- "+r);
if(intent){
lines.push("","Intent judge: "+(intent.verdict||intent.status)+" -- "+(intent.reason||""));
for(const d of intent.deviations||[])
lines.push("- "+JSON.stringify(d.item)+": "+d.verdict+", allowed_by "+JSON.stringify(d.allowed_by||null)+" ("+(d.source_ref||"no source")+"), fails_closed "+d.fails_closed);
if(intent.coverage&&(intent.coverage.missing||[]).length)lines.push("- missing coverage: "+intent.coverage.missing.join("; "));
}
lines.push(
"",
"Plan: `"+planPath+"` on `"+tiny.branch+"` at `"+tiny.plan_commit+"` (committed locally, not pushed).",
"",
relaxedAsk
?"A relaxed re-plan never passes the auto gates in an attended run. Build the same plan_ref without confirm auto (the interactive Build confirmation), or run it unattended (--auto) so the intent judge rules on each relaxed item."
:"Rule on it in the task, then re-run with the same plan_ref after a ruling (build mode, confirm auto).",
);
return lines.join("\n");
}
async function autoGates(ctx){
const sfx=ctx.sfx||"";
const ad=ledgerAdapter(null,ctx.brief.sources,state.ledgerTools).adapter;
const ledger=ad==="yaadgaar"?ctx.brief.sources.find((x)=>LEDGER_KINDS.indexOf(x.kind)>=0):null;
await pathRecheck("intent"+sfx,"Auto-confirm");
const ask=(tag,extra)=>judged(
"fleet-intent-judge",
"role:fleet-intent-judge"+sfx+tag,
"intent"+sfx+tag,
Object.assign({},ctx.common,{
brief:ctx.brief,
ledger_task:ledger?{ref:ledger.ref,body:ledger.body}:null,
plan_path:ctx.planPath,
plan_commit:ctx.planCommit,
criteria:ctx.criteria,
plan_diff:ctx.planDiff,
allowed_additions:ctx.planFacts.allowed_additions,
repo_obligations:ctx.planFacts.repo_obligations,
commands:ctx.planFacts.commands,
changed_symbols:ctx.planFacts.changed_symbols,
change_kind:ctx.planFacts.change_kind===undefined?null:ctx.planFacts.change_kind,
new_behaviour:ctx.planFacts.new_behaviour===undefined?null:ctx.planFacts.new_behaviour,
},ctx.relaxed&&ctx.relaxed.length?{relaxed:ctx.relaxed}:{},extra),
ctx.mainWt,
"Auto-confirm",
null,
ctx.files,
{allowNotOk:true,preLabel:"hasher:pre-intent"+sfx+tag},
);
const check=(r)=>{
const intent=stripHeldOut({
status:r.status,
verdict:r.verdict||null,
reason:r.reason||null,
deviations:Array.isArray(r.deviations)?r.deviations:[],
coverage:r.coverage||null,
classification:r.classification&&typeof r.classification==="object"?r.classification:null,
});
const g1=intentProblems(r,ctx.planDiff);
for(const x of ctx.relaxed||[])if(!intent.deviations.some((d)=>d&&String(d.item).indexOf(x)>=0&&d.verdict==="approve"&&typeof d.allowed_by==="string"&&d.allowed_by.trim()&&d.fails_closed===true))g1.push("relaxed re-plan item "+JSON.stringify(x)+" has no approved deviation");
return{intent,g1};
};
let{intent,g1}=check((await ask("",{})).r);
const unfiled=g1.filter((p)=>/^plan_diff entry ".* is neither a deviation nor bookkept$/.test(p));
if(unfiled.length&&unfiled.length===g1.length){
gate("auto-confirm: re-asking the intent judge: "+unfiled.length+" unfiled plan_diff entry(s)");
reserve(3,"the intent re-ask");
({intent,g1}=check((await ask(":reask",{
unfiled_plan_diff:unfiled.map((p)=>JSON.parse(p.slice(16,-36))),
reask:"Your answer left each unfiled_plan_diff entry out of deviations[].item and bookkept, or changed its text. Answer again in full, each plan_diff entry copied exactly.",
})).r));
}
const fail=(failedCheck,reasons)=>{
gate("auto-confirm: "+failedCheck+" check failed: "+reasons.join("; "));
return{ok:false,failedCheck,reasons,intent};
};
if(g1.length)return fail("intent",g1);
gate("auto-confirm: intent approve ("+intent.deviations.length+" deviation(s), all allowed and fail-closed)");
const shape=commandShapeProblems(ctx.planFacts.commands);
if(shape.problems.length)return fail("commands",shape.problems);
if(shape.hookIds.length){
const cfg=await infra(
"infra:precommit-ids"+sfx,
precommitIdsPrompt({main_worktree:ctx.mainWt,plan_commit:ctx.planCommit}),
"Auto-confirm",
JUDGE_AGENT,
"precommit_ids",
[ctx.mainWt,ctx.planCommit],
);
requireProgram(cfg,"precommit_ids","infra:precommit-ids"+sfx);
if(!relayDigestOk(cfg,progKeys("precommit_ids"),"precommit_ids"))
halt("s","failed","infra:precommit-ids"+sfx+": the relayed hook ids do not match the program's digest","contract");
if(canonical(cfg.args)!==canonical([ctx.mainWt,ctx.planCommit]))
halt("s","failed","infra:precommit-ids"+sfx+": "+OTHER_ARGS+" ("+JSON.stringify(cfg.args===undefined?null:cfg.args)+")","contract");
const g2=hookIdProblems(shape.hookIds,cfg);
if(g2.length)return fail("commands",g2);
}
gate("auto-confirm: commands ok ("+(ctx.planFacts.commands||[]).length+")");
const g3=scopeProblems(ctx);
if(g3.length)return fail("scope",g3);
gate("auto-confirm: scope fence ok");
return{ok:true,intent};
}
function autoGateAgents(commands){
return 4+(commandShapeProblems(commands).hookIds.length?1:0);
}
function autoFailResult(g,planPath,tiny,sec){
state.stopGate=g.failedCheck;
state.stopClass="safety";
return Object.assign(finish("needs_human","auto-confirm: "+g.failedCheck+" check failed: "+g.reasons.join("; ")),{
failed_check:g.failedCheck,
intent:g.intent,
plan_ref:tiny,
plan_path:planPath,
needs_max_section:needsMaxSection(g.failedCheck,g.reasons,g.intent,planPath,tiny,g.relaxedAsk===true),
},sec?sectionsFields(sec):{});
}
const OD_UNKNOWN=["missing_heading","unparsed_mention","empty_section"];
function planSectionsProblem(ph){
const n=ph.open_decisions_count;
const u=ph.open_decisions_unknown;
if(n===null?OD_UNKNOWN.indexOf(u)<0:!Number.isInteger(n)||n<0||u!==null)
return"no usable open_decisions_count and open_decisions_unknown ("+JSON.stringify([n===undefined?null:n,u===undefined?null:u])+")";
for(const k of["open_decisions","non_goals"])if(ph[k]!==null&&typeof ph[k]!=="string")return"no usable "+k;
if(typeof ph.truncated!=="boolean")return"no usable truncated";
if(typeof ph.open_decisions_mention!=="boolean")return"no usable open_decisions_mention";
if(!Number.isInteger(ph.open_decisions_headings)||ph.open_decisions_headings<0)return"no usable open_decisions_headings";
if(typeof ph.version_bump_only_eligible!=="boolean")return"no usable version_bump_only_eligible";
for(const k of["version_bump_from","version_bump_to"])if(ph[k]!==null&&typeof ph[k]!=="string")return"no usable "+k;
return null;
}
function sectionsOf(ph){
return{open_decisions_count:ph.open_decisions_count,open_decisions_unknown:ph.open_decisions_unknown,open_decisions:ph.open_decisions,non_goals:ph.non_goals,truncated:ph.truncated,open_decisions_mention:ph.open_decisions_mention,open_decisions_headings:ph.open_decisions_headings,version_bump_only_eligible:ph.version_bump_only_eligible,version_bump_from:ph.version_bump_from,version_bump_to:ph.version_bump_to};
}
function sectionsFields(sec){
return{open_decisions_count:sec.open_decisions_count,open_decisions_unknown:sec.open_decisions_unknown,open_decisions:sec.open_decisions,non_goals:sec.non_goals,sections_truncated:sec.truncated};
}
function odForces(sec){
return sec.open_decisions_count!==0;
}
const OD_BUILD_NOTE="; choosing Build relaunches with no confirm, so the auto gates will not run";
function openDecisionsText(sec,note=true){
return sec.open_decisions_count===null
?"the plan's Open decisions section is unknown ("+sec.open_decisions_unknown+") (ADR-1762: a plan whose Open decisions section cannot be read, with no heading, an empty section or a mention outside the recognised sections, asks under every confirm mode)"+(note?OD_BUILD_NOTE:"")
:"the plan has "+sec.open_decisions_count+" open decision(s) (ADR-1761: a non-empty Open decisions section asks under every confirm mode)"+(note?OD_BUILD_NOTE:"");
}
function versionBumpOnly(sec,obligations){
if(!sec||sec.open_decisions_count!==1||sec.open_decisions_unknown!==null||sec.truncated!==false||typeof sec.open_decisions!=="string")return null;
if(sec.open_decisions_mention!==false||sec.open_decisions_headings!==1)return null;
const N="(0|[1-9][0-9]{0,5})";
const m=new RegExp("^- Version bump: "+N+"\\."+N+"\\."+N+" -> "+N+"\\."+N+"\\."+N+"\\. Recommended: "+N+"\\."+N+"\\."+N+"\\.$").exec(sec.open_decisions);
if(!m||m[1]!==m[4]||m[2]!==m[5]||Number(m[6])!==Number(m[3])+1||m[4]!==m[7]||m[5]!==m[8]||m[6]!==m[9])return null;
const from=m[1]+"."+m[2]+"."+m[3];
const to=m[4]+"."+m[5]+"."+m[6];
if(sec.version_bump_only_eligible!==true||sec.version_bump_from!==from||sec.version_bump_to!==to)return null;
if(!Array.isArray(obligations))return null;
const vbs=obligations.filter((o)=>o&&typeof o==="object"&&o.kind==="version_bump");
if(vbs.length!==1||typeof vbs[0].instruction!=="string")return null;
const V="((?:0|[1-9][0-9]{0,5})\\.(?:0|[1-9][0-9]{0,5})\\.(?:0|[1-9][0-9]{0,5}))";
const im=new RegExp("^[Bb]ump the version "+V+" -> "+V+"\\.?$").exec(vbs[0].instruction);
if(!im||im[1]!==from||im[2]!==to)return null;
return{from,to};
}
function versionBumpReason(vb){
return"the only open decision is the patch version bump "+vb.from+" -> "+vb.to+", with one version_bump obligation (yaadgaar #265)";
}
function odState(sec){
return sec.open_decisions_count===null?"unknown ("+sec.open_decisions_unknown+")":sec.open_decisions_count+" open decision(s)";
}
function defaultBlockers(p,input,raw){
const pf=p.planFacts;
const out=[];
if(pf.change_kind!=="bug_fix")out.push("change_kind "+pf.change_kind+" (only bug_fix skips the confirmation)");
if(pf.new_behaviour!==false)out.push("new_behaviour "+pf.new_behaviour+" (only false skips the confirmation)");
for(const x of Array.from(new Set(planScopePaths(pf,p.criteria).map((q)=>normPath(String(q))))))if(isIacPath(x))out.push("plan touches IaC path "+x);
if(p.relaxed.length)out.push("re-plan relaxed: "+p.relaxed.join("; "));
if(!input.project&&TASK_ID_INPUT_RE.test(raw))out.push("task id "+JSON.stringify(raw)+" with no args.project");
return out;
}
function relayDecision(it,tag,input,phase){
const r=it.relay;
const again="; re-launch the workflow once in a turn whose latest human message is the build request";
if(phase==="valid"){
if(!Object.prototype.hasOwnProperty.call(it,"relay")||!r||typeof r!=="object"||Array.isArray(r)||["none","names_input","delegation","request"].indexOf(r.kind)<0||typeof r.text!=="string"||(r.kind==="delegation"&&!r.text.trim())){
state.relaunch="intake";
halt("s","needs_human",tag+": missing or malformed relay field (want {kind: none | names_input | delegation | request, text: <string>})"+again,"relaunch");
}
return null;
}
if(r.kind!=="delegation"&&r.kind!=="request")return null;
const t=Array.from(r.text)
.map((c)=>(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(c)?" ":c))
.slice(0,200)
.join("");
if(r.kind==="request"){
state.relaunch="intake";
halt("s","needs_human",tag+": relayed message is a request, not the build input: "+t+again,"relaunch");
}
if(!input){
gate(tag+": relayed message passes as a general delegation (confirm auto): "+t);
return t;
}
const c=input.confirm===undefined?"ask":input.confirm;
if(input.unattended!==true&&c!=="auto"&&c!=="default"){
state.relaunch="intake";
halt("s","needs_human",tag+": relayed message is a general delegation, but this launch is attended (confirm ask, no unattended): "+t+again,"relaunch");
}
gate(tag+": relayed message passes as a general delegation (confirm "+c+", unattended "+(input.unattended===true)+"): "+t);
return t;
}
function resumeOf(pk,want,head,src){
const c0=pk&&pk.ckpt;
if(!c0&&!want)return null;
let c=null;
try{
c=JSON.parse(c0);
}catch(e){}
const why=!c0
?"no parked checkpoint"
:!want||want.run!==pk.run||want.sha256!==sha256Hex(c0)
?"args.checkpoint does not name it"
:!c||typeof c.plan!=="string"||(c.held!==null&&heldOutProblem(c.held))||(c.v===FLEET_VERSION&&(loopProblem(c.loop,null,{audit:MAX_AUDIT_ROUNDS,tests:0,code:0,ci:0,reviews:0},null,["plan.audit"])||c.loop.rounds.audit!==c.round))
?"unusable"
:c.v!==FLEET_VERSION
?"parked by fleet "+c.v
:c.src!==src
?"the task source changed"
:c.base!==head
?"base HEAD "+c.base+" is now "+head
:!pk.priorDraft||pk.priorDraft.plan_path!==c.path||sha256Hex(pk.priorDraft.text)!==c.sha
?"the parked draft is not the audited one"
:null;
gate("checkpoint"+(pk?" of run "+pk.run:"")+(why?" not used ("+why+"): full plan":": resumed after plan-audit (no planner, no audit)"));
return why?null:Object.assign(c,{run:pk.run});
}
async function planMode(input,date){
const raw=typeof input.input==="string"?input.input.trim():"";
const repo=cleanRepo(input.repo);
if(!raw)stop("s","needs_human","args.input missing: run /build-task <ledger id | Jira key | issue or PR URL | plan path | text>");
if(!repo)stop("s","needs_human","args.repo must be the absolute path of the caller's git toplevel");
const legacyId=LEGACY_ID_RE.exec(raw);
if(legacyId)
stop("s","needs_human","task id "+JSON.stringify(raw)+" is a legacy yadgar ledger id: "+RETIRED_REASON+"; its migrated yaadgaar task carries the title prefix `L"+legacyId[1]+": `; run /build-task with that task's yaadgaar number");
if(input.confirm==="auto"&&input.unattended!==true&&!input.project&&TASK_ID_INPUT_RE.test(raw))
stop("s","needs_human","task id "+JSON.stringify(raw)+" with no args.project under confirm \"auto\": pass project, or run with confirm \"ask\" so Max sees which ledger and project it resolved to");
await preflightStep(repo);
phase("Intake");
const it=await dispatch("intake",intakePrompt(Object.assign({input:raw,repo,project:input.project||null,ledger:LEDGER,ledger_tools:state.ledgerTools},await intakeGh(raw,"intake","Intake"))),{
schema:INTAKE_SCHEMA,
agentType:JUDGE_AGENT,
phase:"Intake",
});
if(typeof it.reason==="string"&&it.reason.indexOf(RELAUNCH_REASON+":")===0){
state.relaunch="intake";
halt("s","needs_human","intake: "+cutText(it.reason).slice(0,300)+"; re-launch the workflow once in a turn whose latest human message is the build request","relaunch");
}
relayDecision(it,"intake",input,"valid");
if(it.relay.kind==="request")relayDecision(it,"intake",input,"kind");
const nl=TASK_ID_INPUT_RE.test(raw)?noLedgerStop(it,input.project):null;
if(nl)halt("s","needs_human","intake: task id "+JSON.stringify(raw)+": "+nl);
if(it.status!=="ok")halt("s",it.status==="failed"?"failed":"needs_human","intake "+it.status+": "+intakeHaltReason(it,raw));
const relayText=relayDecision(it,"intake",input,"kind");
const problem=briefProblem(it.brief)||yaadgaarProjectProblem(it.brief.sources,input.project||null);
if(problem)halt("s","needs_human","intake: "+problem);
const brief=cleanBrief(it.brief);
const lp=legacySourceProblem(brief)||yaadgaarIdProblem(brief,it.tried);
if(lp)halt("s","needs_human","intake: "+lp);
const ug=unsupportedRequired([brief.title,brief.description].concat(brief.sources.map((x)=>x.body)).join("\n"));
if(ug&&input.unattended!==true)halt(J_GATE(ug.gate),"needs_human","intake: "+ug.reason,"gates");
if(ug)autoDecide("gates","continue","the task requires the "+ug.gate+" gate, but the gate census reports it unsupported; the "+ug.gate+" gate will not run (gates_not_run lists it)");
const names=namesFor(brief,raw);
if(!names.taskId)halt("s","needs_human","task id derives to an empty slug from "+JSON.stringify(brief.sources[0].ref));
state.tagRepo=brief.repo;
state.tagTask=names.taskId;
tagLog();
await lockClaim(brief.repo,names.taskId,"Intake");
if(!names.text)names.slug=await branchSlug(brief.repo,names);
const lay=layout(names,brief.repo);
state.branch=lay.branch;
state.ownRefs=ownRefPrefixes(names,lay);
if(brief.repo!==repo)gate("intake: work repo "+brief.repo+" differs from the caller's "+repo);
gate(
"intake: "+brief.sources.map((x)=>x.kind+":"+x.ref).join(", ")+" -> branch "+lay.branch+", worktree "+lay.mainWt,
);
const ws=await workspaceStep(brief.repo,lay,{ffReused:true});
const oh=originHalt(ws);
if(oh)halt("s","needs_human",oh);
if(ghNoPush(ws.remoteSlug))halt("s","needs_human",noPushText(ws.remoteSlug).replace(SAME_PLAN_REF,"run plan again"),"push");
await pushProbe(lay,ws);
const planPolicy=await policyStep(ws.remoteHost,ws.remoteSlug,null,true);
unattendedOn(planPolicy,input);
if(relayText!==null&&state.unattended)autoDecide("relaunch","pass","general delegation: "+relayText);
const un=!!state.unattended;
const markerAsk=!un&&(input.confirm===undefined?"ask":input.confirm)!=="ask"&&brief.sources.some((x)=>x.body.indexOf(BRIEF_MARKER)>=0);
if(markerAsk)gate("the brief holds the fleet-brief marker: confirm ask (a briefed task is confirmed by Max)");
const project=input.project||ws.remoteSlug;
const common={project,worktree:lay.mainWt,branch:lay.branch,default_branch:ws.defaultBranch,scratch_dir:lay.scratch};
const scan=await infra(
"infra:branch-scan",
branchScanPrompt({main_worktree:lay.mainWt,default_branch:ws.defaultBranch,task_id:names.taskId}),
"Workspace",
JUDGE_AGENT,
"branch_scan",
);
if(!Array.isArray(scan.commits)||!Array.isArray(scan.refs))halt("s","failed","infra:branch-scan returned no commit or plan-ref list");
requireProgram(scan,"branch_scan","infra:branch-scan");
if(!relayDigestOk(scan,progKeys("branch_scan"),"branch_scan"))
halt("s","failed","infra:branch-scan: the relayed lists do not match the program's digest (an entry was dropped or changed in the copy)");
if(typeof scan.head!=="string"||!SHA_RE.test(scan.head))halt("s","failed","infra:branch-scan returned no usable head");
const built=buildCommitsOf(scan.commits,names.taskId,scan.refs);
const sref=built.length?scan.refs.find((e)=>e&&e.name==="refs/fleet/"+names.taskId+"/plan"&&e.type==="tag"&&e.target_type==="commit"&&e.ref_ok===true&&e.task_id===names.taskId):null;
const rtiny=sref?{branch:lay.branch,plan_commit:sref.target,plan_ref:sref.name,ref_sha256:sref.sha256,repo}:null;
if(rtiny&&!tinyRefProblem(rtiny)){
state.stopGate="resume";
state.stopClass="mechanical";
state.buildRef=rtiny;
gate("branch has build commits (first: "+built[0].sha+"); resume_with build: plan_ref "+sref.name+" at "+sref.target);
return Object.assign(finish("needs_human","branch has build commits; resume_with build: run build with plan_ref "+sref.name+" (it resumes at the last completed gate)"),{resume_with:"build",plan_ref:rtiny});
}
if(built.length)
halt("s",
"needs_human",
"branch has build commits; run build, or delete branch "+lay.branch+" (first: "+built[0].sha+" "+JSON.stringify(built[0].subject)+")",
);
if(scan.commits.length)
halt("s","needs_human","branch "+lay.branch+" carries a plan commit of fleet 5.x ("+scan.commits[0].sha+"); since 6.0.0 the plan doc never ships: delete branch "+lay.branch+", then re-run plan");
const tip=scan.plan_tip_time===null||scan.plan_tip_time===undefined?null:scan.plan_tip_time;
const parked=await loadParked(lay.scratch,Number.isInteger(tip)&&tip>=0?tip:null);
const parkedBad=!!(parked&&parked.unreadable);
const src=sha256Hex(canonical([raw,brief.sources.map((x)=>[x.kind,x.ref,String(x.body).replace(/\s+/g," ").trim()])]));
const ck=parkedBad?null:resumeOf(parked,input.checkpoint,scan.head,src);
const carry=ck||(parked&&parked.src===src&&!parked.ckpt?parked:null);
if(carry&&(carry.round||carry.fp))gate("parked round "+carry.round+" and findings fingerprint "+carry.fp+" carried");
const runtimeDocs=runtimeDocsStep(scan.runtime_docs,"infra:branch-scan",lay.mainWt,ws.defaultBranch);
await testDbStep(scan.test_db,"infra:branch-scan",lay.mainWt,ws.defaultBranch,"Workspace",["plan","audit"],names.taskId);
ciTestsStep(scan.test_db,"infra:branch-scan");
phase("Plan");
let draft=null;
const parkOnStop=async(e)=>{
if(!draft)throw e;
const dest=lay.scratch+"/parked/"+state.nonce+"/"+draft;
const ls=state.lastPlanStop||{rounds:[],symbols:[]};
const au=state.audited;
let ckpt=null;
if(au){
const h=au.held!==undefined?au.held:au.ex.length?state.heldMeta||(await heldOutWrite({heldOut:au.ex,worktree:lay.mainWt,fields:{taskId:names.taskId,planPath:au.path,criteria:au.criteria},phaseName:"Plan"},au.sha).catch(()=>null)):null;
if(h||!au.ex.length||au.held!==undefined)ckpt=JSON.stringify({plan:au.plan,sha:au.sha,path:au.path,round:au.round,prior:au.prior,fp:au.fp,held:h,base:scan.head,src,v:FLEET_VERSION,loop:loopRecord(null,{audit:au.round},0,{"plan.audit":au.seen})});
}
const findings={
scratch:lay.scratch,
run:state.nonce,
chunk_dir:lay.scratch+"/chunks/park-chunks-"+safeName(state.nonce),
c:chunked(JSON.stringify(stripHeldOut({reason:e instanceof Stop?e.reason:"stopped",rounds:ls.rounds,symbols:ls.symbols,plan_path:draft,round:state.planRound,fp:state.planFp,src,ckpt}))),
};
let pk=null;
try{
if(findings.c.chunks.length>CHUNKS_PER_WRITER){
findings.written=true;
await writeChunksParallel("infra:park-chunks",findings.chunk_dir,findings.c,findings.c.chunks.map((x,i)=>i),"Plan",0,"park findings",true);
}
pk=await softDispatch("infra:park-plan",parkPlanPrompt({worktree:lay.mainWt,plan_path:draft,scratch:lay.scratch,run:state.nonce},findings),{
schema:INFRA_SCHEMA,
agentType:INFRA_AGENT,
phase:"Plan",
});
}catch(err){
pk=null;
}
const pr=pk&&pk.status==="ok"?pk.park:null;
const parkOk=!!pr&&typeof pr==="object"&&relayDigestOk(pr,progKeys("parked:park"),"parked")&&canonical(pr.args)===canonical([lay.mainWt,draft,lay.scratch,state.nonce]);
const fw=pk&&pk.status==="ok"&&pk.findings_write;
if(ckpt&&parkOk&&pr.target===dest&&fw&&relayDigestOk(fw,progKeys("parked:write"),"parked")&&fw.sha256===findings.c.expected){
state.checkpoint={run:state.nonce,sha256:sha256Hex(ckpt)};
gate("checkpoint parked: run "+state.nonce+", sha256 "+state.checkpoint.sha256);
}
const note=
parkOk&&pr.clean===true
?pr.target===dest
?"; draft plan moved to "+dest+" (the worktree is clean for a re-run)"
:"; no draft plan to park (the worktree is clean)"
:"; draft plan left in the worktree (park failed: "+
(parkOk&&Array.isArray(pr.dirty)&&pr.dirty.length?"other dirty paths "+logPath(pr.dirty.join(", ")):pk&&pk.status==="ok"&&!parkOk?"the park relay"+NOT_DIGEST:(pk&&pk.reason)||"no result")+
")";
if(!(e instanceof Stop)){
log("park-plan"+note);
throw e;
}
gate("park-plan"+note);
state.parkDirty=!(parkOk&&pr.clean===true);
throw new Stop(e.status,e.reason+note,e);
};
const confirm0=input.confirm===undefined||markerAsk?"ask":input.confirm;
const confirm=un&&input.user_confirm!=="ask"&&!(input.confirm==="ask"&&!input.brief_marker)?"auto":confirm0;
const auto=confirm==="auto";
const ua=un&&auto;
const one=new Set((it.tried||[]).filter((t)=>t&&t.error===null).map((t)=>t.ledger)).size===1;
let p,pc,blockers,runGates,decided;
let ciAdv=null;
try{
p=await planAndAudit({
common,brief,date,baseRef:ws.baseRef,remoteSlug:ws.remoteSlug,remoteUrl:ws.remoteUrl,runtimeDocs,onPlanPath:(x)=>(draft=x),
priorDraft:parked&&!ck?parked.priorDraft:null,
priorRound:ck?ck.prior:parked?parked.priorRound:null,
resume:ck,
auditRound:carry?carry.round:0,
lastFp:carry?carry.fp:null,
seen:ck?(ck.loop.seen["plan.audit"]||[]).slice():[],
});
budgetStop("the plan commit");
ciAdv=ciTestAdvice(state.ciTests,p.planFacts.test_cmd,ws.defaultBranch);
blockers=confirm==="default"||ua?defaultBlockers(p,input,raw):[];
if(parkedBad&&(confirm==="default"||ua))blockers.push(PARKED_UNREADABLE);
decided=ua?blockers.filter((b)=>!/^plan touches IaC path/.test(b)&&!(/^task id /.test(b)&&!one)):[];
if(ua)blockers=blockers.filter((b)=>decided.indexOf(b)<0);
runGates=ua?!blockers.length:auto?!p.relaxed.length&&!parkedBad:confirm==="default"&&!blockers.length;
if(ciAdv&&confirm!=="ask")runGates=false;
pc=await commitPlanAndRef({
worktree:lay.mainWt,
branch:lay.branch,
phaseName:"Plan",
after:1,
gates:runGates?autoGateAgents(p.planFacts.commands):0,
decideBump:ua,
planBase:scan.head,
expectHead:scan.head,
auditedSha:p.auditedSha,
held:ck?ck.held:undefined,
from:ck?ck.run:undefined,
retire:parked&&parked.run?{dir:lay.scratch+"/parked/"+parked.run,used:lay.scratch+"/parked/used"}:null,
heldOut:p[HELD_OUT_KEY]||[],
fields:{
branch:lay.branch,
planPath:p.planPath,
criteria:p.criteria,
brief,
taskId:names.taskId,
slug:names.slug,
tldr:p.tldr,
planDiff:p.planDiff,
planFacts:sealedFacts(p),
relaxed:p.relaxed,
history:{runs:1,replans:0,agents:0,preflight:state.preflightRecord},
project:input.project||null,
policy:planPolicy,
},
});
state.planRef=pc.tiny;
state.sealedRelaxed=p.relaxed.slice();
}catch(e){
await parkOnStop(e);
}
const ls=ledgerSourceOf(brief,input.project);
const vb=ua&&!ciAdv?versionBumpOnly(pc.sections,p.planFacts.repo_obligations):null;
const odWhy=(odForces(pc.sections)&&!vb?[openDecisionsText(pc.sections)]:[]).concat(ciAdv?[ciAdv]:[]);
if(vb)autoDecide("open_decisions","pass",versionBumpReason(vb));
const od=!!odWhy.length&&confirm!=="ask";
const ciX=ciAdv?{ci_test_advisory:ciAdv}:{};
if(od){
if(confirm==="default"||ua)blockers.push(...odWhy);
runGates=false;
}
if(ua&&confirm!==confirm0)autoDecide("confirm","auto","the Build confirmation (confirm "+confirm0+(input.brief_marker?"; the fleet-brief marker is treated as a ruling":"")+")");
for(const b of decided)autoDecide("default-blocker","decided",b+(/^re-plan relaxed/.test(b)?"; the intent judge rules on it":b===PARKED_UNREADABLE?": "+parked.unreadable+"; plan-audit passed; the auto gates run":/^task id /.test(b)&&ls?"; ledger_source "+ls.ledger+" "+ls.ref:""));
if(ua&&blockers.length){
gate("unattended: asking Max ("+blockers.join("; ")+")");
return awaiting("plan ready: confirm, then run mode build with plan_ref"+ledgerSourceText(ls),p,pc,Object.assign(od?{ask_reason:"open_decisions"}:{},ciX,{ledger_source:ls,confirm_reason:blockers.concat(p.relaxed.length&&!blockers.some((b)=>/^re-plan relaxed/.test(b))?["re-plan relaxed: "+p.relaxed.join("; ")]:[]).join("; ")}));
}
if(auto&&!ua&&p.relaxed.length&&!od)
return autoFailResult({failedCheck:"intent",reasons:["re-plan relaxed: "+p.relaxed.join("; ")],intent:null,relaxedAsk:true},p.planPath,pc.tiny,pc.sections);
if(auto&&!ua&&parkedBad&&!od)
return autoFailResult({failedCheck:"intent",reasons:[PARKED_UNREADABLE+": "+parked.unreadable],intent:null},p.planPath,pc.tiny,pc.sections);
if(!runGates){
const extra=Object.assign({ledger_source:ls},ciX);
if(od)extra.ask_reason="open_decisions";
if(confirm==="default"){
extra.confirm_reason=blockers.join("; ");
gate("confirm default: asking Max ("+extra.confirm_reason+")");
}else if(od){
extra.confirm_reason=odWhy.concat(p.relaxed.length?["re-plan relaxed: "+p.relaxed.join("; ")]:[],parkedBad?[PARKED_UNREADABLE+": "+parked.unreadable]:[]).join("; ");
gate("confirm auto: asking Max ("+extra.confirm_reason+")");
}else if(p.relaxed.length)extra.confirm_reason="re-plan relaxed: "+p.relaxed.join("; ");
if(ciAdv&&!extra.confirm_reason)extra.confirm_reason=ciAdv;
else if(ciAdv&&extra.confirm_reason.indexOf(ciAdv)<0)extra.confirm_reason+="; "+ciAdv;
return awaiting("plan ready: confirm, then run mode build with plan_ref"+ledgerSourceText(ls),p,pc,extra);
}
if(confirm==="default")gate("confirm default: eligible (bug_fix, new_behaviour false, no IaC path, no relaxed re-plan, no unreadable parked prior); running the auto gates");
phase("Auto-confirm");
if(ua&&p.relaxed.length)state.relaxed=p.relaxed;
const g=await autoGates({
sfx:"",
common,
mainWt:lay.mainWt,
planCommit:pc.tiny.plan_commit,
brief,
callerRepo:repo,
branch:lay.branch,
defaultBranch:ws.defaultBranch,
criteria:p.criteria,
planPath:p.planPath,
planDiff:p.planDiff,
planFacts:p.planFacts,
files:p.testable.reduce((a,c)=>a.concat(c.test_files),[]),
relaxed:ua?p.relaxed:[],
});
if(!g.ok)return autoFailResult(g,p.planPath,pc.tiny,pc.sections);
gate("auto-confirm: all gates pass; building "+pc.tiny.branch+" from "+pc.tiny.plan_commit+" in this run");
return buildFromRef(input,date,pc.tiny,lay,ws,{rerunGates:false,intent:g.intent,agentsBase:state.agents,full:pc.full});
}
function tinyRefProblem(t){
if(!t||typeof t!=="object")return"missing";
if(typeof t.branch!=="string"||!BRANCH_RE.test(t.branch))return"branch is not a fleet branch";
if(typeof t.plan_commit!=="string"||!SHA_RE.test(t.plan_commit))return"plan_commit is not a commit sha";
const m=typeof t.plan_ref==="string"?PLAN_REF_NAME_RE.exec(t.plan_ref):null;
if(!m)return"plan_ref is not refs/fleet/<task id>/plan";
if(t.branch.indexOf("fleet/"+m[1]+"-")!==0)return"plan_ref does not belong to the branch";
if(typeof t.ref_sha256!=="string"||!SHA256_RE.test(t.ref_sha256))return"ref_sha256 is not a sha256";
if(!cleanRepo(t.repo))return"repo must be an absolute path";
return null;
}
const WORK_OWNERS=["quinyx","concrete-media"];
function policyPrompt(inputs){
return INFRA_STEP+"read the fleet policy file. READ ONLY: run nothing but the one command below.\n"+inputsLine(inputs)+RUN_ONLY+progCmd("policy",inputs.args)+"\n"+PRINTS_ONE+printsKeys("policy")+COPY_DIGEST+'Return {status: "ok", reason, '+returnKeys("policy")+"}.";
}
const capsText=(c)=>Object.keys(c).map((k)=>k+" "+c[k]+(k==="ci_watch"?" "+c.ci_watch_minutes+" min":"")).filter((x)=>x.indexOf("ci_watch_minutes")!==0).join(", ");
async function policyStep(host,slug,sealed,plan){
const args=[host||"-",slug];
const lb="infra:policy"+(plan?":plan":"");
const r=await infra(lb,policyPrompt({args}),plan?"Workspace":"Verify",JUDGE_AGENT,"policy",args);
requireProgram(r,"policy",lb,"needs_human","policy");
if(!relayDigestOk(r,progKeys("policy"),"policy")||canonical(r.args)!==canonical(args))halt("s","needs_human",lb+RELAY_MISMATCH,"policy");
let p={profile:r.profile,policy_sha256:r.policy_sha256,caps:r.caps};
if(!plan)state.t0=Number.isInteger(r.now)?r.now:null;
if(sealed&&sealed.policy_sha256!==r.policy_sha256){
const d=r.caps?Object.keys(Object.assign({},sealed.caps,r.caps)).filter((k)=>canonical(sealed.caps[k])!==canonical(r.caps[k])).map((k)=>k+" "+sealed.caps[k]+" -> "+r.caps[k]):[r.error];
gate("policy changed since this run started ("+(d.join(", ")||"no cap changed")+"); keeping the sealed profile "+(sealed.profile||"default"));
p=sealed;
}else if(!r.caps)halt("s","needs_human","policy: "+r.error+"; fix or remove the file, then re-run the build","policy");
else if(r.error)gate("policy: "+r.error+"; the strict default applies ("+capsText(p.caps)+"); fix or remove the file");
else gate("policy: "+r.matched+" ("+capsText(p.caps)+")");
if(WORK_OWNERS.indexOf(slug.split("/")[0].toLowerCase())>=0&&(p.caps.merge!=="never"||p.caps.update_branch!=="never")){
gate("work repo "+slug+": merge and update_branch never (script rule; the policy said merge "+p.caps.merge+", update_branch "+p.caps.update_branch+")");
p=Object.assign({},p,{caps:Object.assign({},p.caps,{merge:"never",update_branch:"never"})});
}
return p;
}
async function buildMode(input,date){
if(input.plan_ref&&typeof input.plan_ref==="object"&&"ref_path"in input.plan_ref)stop("s","needs_human",LEGACY_REF);
const tp=tinyRefProblem(input.plan_ref);
if(tp)stop("s","needs_human","args.plan_ref "+tp+": run /build-task again to re-plan");
const tiny=input.plan_ref;
state.buildRef=state.launchRef=tiny;
const repo=cleanRepo(tiny.repo);
const lay=layoutKey(tiny.branch.slice("fleet/".length),repo);
state.tagRepo=repo;
state.tagTask=PLAN_REF_NAME_RE.exec(tiny.plan_ref)[1];
tagLog();
state.branch=lay.branch;
await preflightStep(repo);
await lockClaim(repo,PLAN_REF_NAME_RE.exec(tiny.plan_ref)[1],"Preflight");
const ws=await workspaceStep(repo,lay,{frozenResume:typeof input.freeze_digest==="string"});
if(ghNoPush(ws.remoteSlug))halt("s","needs_human","build start: "+noPushText(ws.remoteSlug),"push");
if(ghFor(ws.remoteSlug)&&!ghFor(ws.remoteSlug).push)gate("build start: push access to "+ws.remoteSlug+" not known ("+ghTried(ws.remoteSlug)+"); the PR step checks again");
return buildFromRef(input,date,tiny,lay,ws,{rerunGates:input.confirm==="auto",intent:null,agentsBase:0});
}
function partReader(o){
const joined=(r)=>(r&&Array.isArray(r.chunks)&&r.chunks.length&&r.chunks.every((c)=>typeof c==="string")?r.chunks.join(""):null);
const partOk=(r,k,count)=>{
const p=r&&r.part;
const j=joined(r);
if(!p||typeof p!=="object"||p.index!==k||j===null||typeof p.sha256!=="string"||sha256Hex(j)!==p.sha256)return false;
const n=count===undefined?p.count:count;
if(p.count!==n||!Number.isInteger(n)||n<1)return false;
const cps=Array.from(j).length;
return k<n-1?cps===REF_PART_CHARS:cps>=1&&cps<=REF_PART_CHARS;
};
const countOf=(p0)=>(p0.part&&Number.isInteger(p0.part.count)&&p0.part.count>=1&&p0.part.count<=MAX_REF_PARTS?p0.part.count:null);
const readParts=async(p0,tag)=>{
const count=countOf(p0);
if(count===null)return null;
const parts=[p0];
if(count>1){
if(!o.softCap)reserve(count-1,o.what);
const ks=Array.from({length:count-1},(_,i)=>i+1);
const rest=await parallel(ks.map((k)=>()=>o.soft(o.prefix+":p"+k+tag,k)));
for(const k of ks){
const lbl=o.prefix+":p"+k+tag;
let r=rest[k-1];
if(r&&r.status==="ok")o.checked(r,lbl);
if(!r||r.status!=="ok"||!partOk(r,k,count)){
gate(lbl+": "+(r?(r.status==="ok"?"the copied chunks do not match the part's sha256, length or count":"returned "+r.status):"returned no result")+"; reading once more");
r=o.checked(await o.load(lbl+":retry",k),lbl+":retry");
}
parts.push(r);
}
}
const js=parts.map(joined);
return{count,parts,content:js.every((x)=>x!==null)?js.join(""):null};
};
return{joined,partOk,countOf,readParts};
}
async function replan(ctx){
enter("REPLAN");
const{ref,brief,names,lay,common,date,history,remoteSlug,remoteUrl,runtimeDocs}=ctx;
const who=ctx.source||"code-judge";
if(!ctx.findings.length)halt("s","needs_human",who+" verdict plan_wrong without a plan finding");
const probeText=(f)=>"real-tool probe: fixture "+f.fixture+" ("+f.shape+"): finding text withheld (it may quote output of the code under test); the re-plan's plan_diff says what changed";
const proposed=who==="tool-probe"?ctx.findings.map(probeText):proposedChanges(ctx.findings,gate);
gate(who+" verdict plan_wrong: "+proposed.join("; "));
const n=history.replans+1;
const superseded=lay.branch+"--superseded-"+n;
const supersededTree="refs/fleet/"+lay.key+"/superseded-"+n+"-tree";
const replanWt=lay.root+"/replan-"+n;
reserve(5,"re-plan "+n);
phase("Re-plan");
const rw=await infra(
"infra:replan-worktree",
replanWorktreePrompt({
main_worktree:lay.mainWt,
worktree:replanWt,
plan_commit:ref.plan_commit,
settings_local_json:settingsFor(replanWt),
}),
"Re-plan",
INFRA_AGENT,
);
if(rw.head!==ref.plan_commit)halt("s","failed","infra:replan-worktree is at "+rw.head+", not "+ref.plan_commit);
if(who==="tool-probe")state.withheld=WITHHELD_NOTE;
const findingsText=ctx.findings.map((f)=>(f.criterion?f.criterion+": ":"")+f.finding).join("\n");
const replanBrief=Object.assign({},brief,{
plan_path:ref.plan_path,
sources:brief.sources.concat([{kind:"text",ref:who+" plan findings",url:null,body:findingsText}]),
});
const p=await planAndAudit({
common:Object.assign({},common,{worktree:replanWt}),
brief:replanBrief,
date,
baseRef:ref.plan_commit,
remoteSlug,
remoteUrl,
runtimeDocs,
suffix:":replan",
withheld:who==="tool-probe",
maxRounds:0,
});
const wdr=wrapsDropped(ref.plan_facts.wraps_tools,p.planFacts.wraps_tools);
if(wdr.length){
p.relaxed=p.relaxed.concat(wdr.filter((x)=>p.relaxed.indexOf(x)<0));
gate("re-plan relaxed: "+wdr.join("; "));
const ws=(state.warnings=state.warnings||[]);
ws.push(...wdr.map((x)=>({gate:"re-plan-relaxed",criterion:null,round:0,reason:x})));
}
const pc=await commitPlanAndRef({
worktree:replanWt,
branch:null,
phaseName:"Re-plan",
suffix:":replan",
withheld:who==="tool-probe",
after:2,
onRefs:ctx.onPlanRefs,
onRefWrite:()=>(state.pendingReplanRef=state.pendingReplanRef||{plan_ref:planRefName(names.taskId)}),
planBase:ref.plan_base,
expectHead:ref.plan_commit,
auditedSha:p.auditedSha,
fields:{
branch:lay.branch,
planPath:p.planPath,
criteria:p.criteria,
brief,
taskId:names.taskId,
slug:names.slug,
tldr:p.tldr,
planDiff:p.planDiff,
planFacts:sealedFacts(p),
relaxed:p.relaxed,
history:Object.assign(
{runs:history.runs,replans:n,agents:history.agents,audits:history.audits,preflight:state.preflightRecord,loop:loopRecord(state.buildRef.ref_sha256,state.rounds,state.review?state.review.rounds:0)},
ctx.source==="repair"&&state.repaired?{repaired:repairedSeal(state.repaired)}:{},
),
project:ctx.project,
policy:state.policy,
},
});
state.pendingReplanRef=pc.tiny;
const newHead=pc.tiny.plan_commit;
if(state.repaired)state.repaired.reset=true;
const rs=await infra(
"infra:replan-reset",
replanResetPrompt({
main_worktree:lay.mainWt,
branch:lay.branch,
expected_head:ctx.expectedHead,
expected_tree:ctx.expectedTree,
superseded_branch:superseded,
superseded_tree_ref:supersededTree,
plan_base:ref.plan_base,
replan_worktree:replanWt,
}),
"Re-plan",
INFRA_AGENT,
undefined,
undefined,
undefined,
who==="tool-probe"?WITHHELD_NOTE:undefined,
);
const hv=(x)=>(who!=="tool-probe"||(typeof x==="string"&&SHA_RE.test(x))?x:"(withheld)");
if(rs.head!==ref.plan_base)halt("s","failed","infra:replan-reset left "+lay.branch+" at "+hv(rs.head)+", not "+ref.plan_base);
if(rs.superseded_head!==ctx.expectedHead)halt("s","needs_human","infra:replan-reset: superseded_head "+logPath(hv(rs.superseded_head))+" is not "+ctx.expectedHead);
gate("re-plan "+n+": old head "+ctx.expectedHead+" saved as "+superseded+"; "+lay.branch+" reset to "+ref.plan_base+"; new plan "+newHead+" off the branch");
const hist=pc.full.history;
gate("cumulative: run "+hist.runs+", re-plans "+hist.replans+", agents "+hist.agents);
const prHead=state.pr?ctx.expectedHead:null;
const iac=Array.from(new Set(planScopePaths(p.planFacts,p.criteria).map((q)=>normPath(String(q))))).filter(isIacPath);
const ciAdv=ciTestAdvice(state.ciTests,p.planFacts.test_cmd,common.default_branch);
if(state.unattended&&ctx.testConflict)autoDecide("plan_wrong","ask",who+" re-plan "+n+": the plan_wrong started from a coder test conflict");
else if(state.unattended&&state.autoReplanned)autoDecide("plan_wrong","ask",who+" re-plan "+n+": the run already built one re-plan");
else if(state.unattended&&(state.gates.held_out||{}).seen)autoDecide("plan_wrong","ask",who+" re-plan "+n+": this build already ran the held-out gate");
else if(state.unattended&&iac.length)autoDecide("plan_wrong","ask",who+" re-plan "+n+": plan touches IaC path "+(who==="tool-probe"?iac.length+" path(s) ("+WITHHELD_NOTE+")":logPath(iac.join(", "))));
else if(state.unattended&&odForces(pc.sections)&&(ciAdv||!versionBumpOnly(pc.sections,p.planFacts.repo_obligations)))autoDecide("plan_wrong","ask",who+" re-plan "+n+": "+openDecisionsText(pc.sections,false));
else if(state.unattended&&ciAdv)autoDecide("plan_wrong","ask",who+" re-plan "+n+": the CI test_cmd advisory (yaadgaar #199)");
else if(state.unattended){
if(odForces(pc.sections))autoDecide("open_decisions","pass",versionBumpReason(versionBumpOnly(pc.sections,p.planFacts.repo_obligations)));
state.autoReplanned=true;
autoDecide("plan_wrong","build",who+" re-plan "+n+": the auto gates, then the build in this run"+(prHead?"; the PR is open: the new commits go on its head "+prHead+", never force-pushed":""));
reserve(autoGateAgents(p.planFacts.commands),"the re-plan's auto gates");
if(p.relaxed.length)state.relaxed=p.relaxed;
const g=await autoGates({sfx:":replan",common,mainWt:lay.mainWt,planCommit:newHead,brief,callerRepo:brief.repo,branch:lay.branch,defaultBranch:common.default_branch,criteria:p.criteria,planPath:p.planPath,planDiff:p.planDiff,planFacts:p.planFacts,files:p.testable.reduce((a,c)=>a.concat(c.test_files),[]),relaxed:p.relaxed});
if(!g.ok)return{out:autoFailResult(g,p.planPath,pc.tiny,pc.sections)};
Object.assign(state,{rounds:{tests:0,code:0},seen:{},freezeDigest:null,gatesNotRun:null,advisories:null,gates:{},review:null,bodyReviews:0,milestone:null,dirty:null,refreezeBase:state.refreezeLog.length});
state.withheld=null;
return{build:[ctx.input,date,pc.tiny,lay,ctx.ws,{rerunGates:false,intent:g.intent,agentsBase:state.agents,full:pc.full,prHead}]};
}
return{out:awaiting(who+" plan_wrong: re-planned; confirm the proposed plan change, then run mode build with the new plan_ref",p,pc,Object.assign({
proposed_plan_change:proposed,
plan_findings:who==="tool-probe"?ctx.findings.map((f)=>({target:f.target,criterion:f.criterion,finding:probeText(f)})):ctx.findings,
superseded_ref:superseded,
superseded_tree_ref:supersededTree,
superseded_head:ctx.expectedHead,
replan_relaxed:{wraps_tools:wdr.slice(),other_count:p.relaxed.filter((x)=>wdr.indexOf(x)<0).length},
replan_iac_paths:iac.length,
},ciAdv?{ci_test_advisory:ciAdv}:{}))};
}
const DB_IMAGES={
"mariadb:11.4":"docker.io/library/mariadb@sha256:d1891ede5a559f1086f55053bb8cc1569b0298338c4d72d71725a7f74f6ba620",
"mariadb:11.8":"docker.io/library/mariadb@sha256:f16d7a344413e519dff518f27bdb221388f84b0d274c97c4fb5f2cb0dc1b34fa",
};
const DB_DECL_FILE=".fleet-test-db.json";
const DB_TTL_SECONDS=6*3600;
const DB_NAME_RE=/^fleet-db-[a-z0-9-]{1,80}$/;
const DB_ENV_RE=/^[A-Z][A-Z0-9_]{0,40}_TEST_DSN$/;
const DB_DSN_NOTE=
"is this run's throwaway MariaDB on 127.0.0.1: a user of its own, granted on one database for this role only. Use it for the database-backed tests and never point a test at any other database. The workflow removes it at the end of the run. Never write a test_env value (a DSN, its user or its password) into the plan doc, a finding, a commit message or a PR: name the variable only. The workflow refuses a committed plan doc that holds mysql://.";
function testDbDeclProblem(d){
if(!d||typeof d!=="object"||Array.isArray(d))return"not a JSON object";
if(canonical(Object.keys(d).filter((k)=>k!=="test_db_prefix"&&k!=="grants").sort())!==canonical(["engine","env","major","version"]))return"keys must be exactly version, engine, major, env (and optionally test_db_prefix, grants)";
if(d.version!==1)return"version must be 1";
if(d.engine!=="mariadb")return"engine must be mariadb";
if(typeof d.major!=="string"||!/^[0-9]{1,3}\.[0-9]{1,3}$/.test(d.major))return"major must be a string like 11.4";
if(typeof d.env!=="string"||!DB_ENV_RE.test(d.env))return"env "+JSON.stringify(d.env)+" must match "+String(DB_ENV_RE);
const g=d.grants;
if("grants"in d&&(!Array.isArray(g)||g.some((x)=>typeof x!=="string")))return"grants must be a list of strings";
const bad="grants"in d?g.find((x)=>x!=="PROCESS"):undefined;
if(bad!==undefined)return"grants may hold only \"PROCESS\" (ADR-1233), not "+JSON.stringify(bad).slice(0,80);
if("grants"in d&&g.length>1)return"grants lists \"PROCESS\" twice";
if("test_db_prefix"in d)return dbPrefixProblem(d.test_db_prefix);
return null;
}
const DB_SYSTEM_SCHEMAS=["mysql","sys","information_schema","performance_schema"];
function dbPrefixProblem(p){
if(typeof p!=="string"||!/^[a-z][a-z0-9_]{0,30}_$/.test(p))return"test_db_prefix must be a string matching ^[a-z][a-z0-9_]{0,30}_$";
if(p.startsWith("fleet_"))return"test_db_prefix must not start with fleet_ (the role databases)";
const like=new RegExp("^"+p.replace(/_/g,".")+".*$");
if(DB_SYSTEM_SCHEMAS.some((s)=>s.startsWith(p)||p.startsWith(s)||like.test(s)))return"test_db_prefix must not match or start a system schema ("+DB_SYSTEM_SCHEMAS.join(", ")+")";
return null;
}
function dbContainerName(taskId,nonce){
const t=String(taskId).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,40)||"task";
const n=String(nonce).toLowerCase().replace(/[^a-z0-9]+/g,"").slice(-12)||"0";
return"fleet-db-"+t+"-"+n;
}
function dbOf(consumer){
return"fleet_"+String(consumer).toLowerCase().replace(/[^a-z0-9_]+/g,"_").slice(0,40);
}
function dbDsn(consumer){
const db=dbOf(consumer);
if(state.db.dbs.indexOf(db)<0||!state.db.users[db])halt("s","failed","internal: no test database "+db+" in "+state.db.name,"db");
return"mysql://"+db+":"+state.db.users[db]+"@127.0.0.1:"+state.db.port+"/"+db;
}
function dbUsersOk(users,dbs){
if(!users||typeof users!=="object"||Array.isArray(users))return false;
if(canonical(Object.keys(users).sort())!==canonical(dbs.slice().sort()))return false;
return dbs.every((d)=>typeof users[d]==="string"&&/^[0-9a-f]{32}$/.test(users[d]));
}
const PYTEST_PIN="-c /dev/null --rootdir=. --confcutdir=.";
function testEnvFor(consumer,key){
const te=state.pytestPin?Object.assign({},TEST_ENV,{PYTEST_ADDOPTS:TEST_ENV.PYTEST_ADDOPTS+" "+PYTEST_PIN}):TEST_ENV;
if(!state.db&&!key)return te;
const o=Object.assign({},te,key?buildEnv(key):{});
if(state.db)o[state.db.env]=dbDsn(consumer);
return o;
}
function testEnvNote(){
if(!state.db)return TEST_ENV_NOTE;
const p=state.db.prefix?" The user may also create and drop databases named "+state.db.prefix+"* there (the repo's test_db_prefix).":"";
return TEST_ENV_NOTE+" "+state.db.env+" "+DB_DSN_NOTE+p;
}
function dbInputs(consumer){
return state.db?{test_env:testEnvFor(consumer),test_env_note:testEnvNote()}:{};
}
function dbUpPrompt(inputs,cmdArgs){
return(
INFRA_STEP+(inputs.mode==="up"?"start this run's throwaway test database (a local podman container bound to 127.0.0.1)":"add databases to this run's throwaway test database")+
". Run only the command(s) below, each exactly as written. Never start, stop, exec into or remove any other container; never run anything named tf-local*; no git command; change no repo file.\n"+
inputsLine(inputs)+
(inputs.mode==="up"
?"1. "+RUN_180S+progCmd("db_sweep",[])+"\n"+PRINTS_ONE+printsKeys("db_sweep")+": "+relayAs("sweep")+RECOMPUTES+". Non-zero exit -> sweep null; go on.\n2. "
:"")+
"Run this one command as one Bash call with timeout 600000 ms:\n"+
progCmd("db_up",cmdArgs)+
"\n"+PRINTS_ONE+printsKeys("db_up")+": "+relayAs("up")+RECOMPUTES+". Non-zero exit -> status needs_human with its stderr (the program left no container running).\n"+
"Return {status, reason, "+(inputs.mode==="up"?"sweep, ":"")+"up}."
);
}
function dbDownPrompt(inputs){
return(
INFRA_STEP+"remove this run's throwaway test database container. Run only this one command, exactly as written; touch no other container and run nothing named tf-local*:\n"+
progCmd("db_down",[inputs.name,inputs.nonce])+
"\n"+PRINTS_ONE+printsKeys("db_down")+": "+relayAs("down")+RECOMPUTES+". Non-zero exit -> down null and the stderr in reason.\n"+
"Inputs: "+
JSON.stringify(inputs)+
"\nReturn {status, reason, down}."
);
}
async function dbDispatch(label,prompt,phaseName){
const r=await dispatch(label,prompt,{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:phaseName});
if(r.status!=="ok")halt("s",r.status==="failed"?"failed":"needs_human",label+" returned "+r.status+": "+(r.reason||"no reason"),"db");
return r;
}
function ciDbShapeOk(c){
if(!c||typeof c!=="object"||Array.isArray(c))return false;
const rows=(a,keys)=>Array.isArray(a)&&a.length<=64&&a.every((x)=>x&&typeof x==="object"&&keys.every((k)=>typeof x[k]==="string"));
return(
Array.isArray(c.files)&&c.files.every((x)=>typeof x==="string")&&
rows(c.images,["file","image","engine"])&&c.images.every((x)=>x.major===null||/^[0-9]{1,3}\.[0-9]{1,3}$/.test(x.major))&&
rows(c.calls,["file","uses"])&&rows(c.skipped,["file","why"])&&
Array.isArray(c.unparsed)&&c.unparsed.length<=64&&c.unparsed.every((x)=>typeof x==="string")
);
}
function testDbCiCheck(decl,c,label,defaultBranch){
if(!ciDbShapeOk(c))halt("s","failed",label+": the relayed "+DB_DECL_FILE+" read has no usable ci_db (the CI database images)","db");
const known=c.images.filter((x)=>x.major!==null);
const bad=known.filter((x)=>x.engine!==decl.engine||x.major!==decl.major);
if(bad.length)
halt(
"s",
"needs_human",
DB_DECL_FILE+" at origin/"+defaultBranch+" declares "+decl.engine+" "+decl.major+", but CI "+
bad.slice(0,5).map((x)=>capPath(x.file)+" runs "+capPath(x.image)+" ("+capPath(x.engine)+" "+x.major+")").join("; ")+
": the fleet's tests would pass on a database version CI does not run. Make them one version: change \"major\" in "+DB_DECL_FILE+
" (known: "+Object.keys(DB_IMAGES).join(", ")+") or the CI image, on "+defaultBranch+", then run again",
"db"
);
const nulls=c.images.filter((x)=>x.major===null);
if(known.length&&!nulls.length&&!c.skipped.length&&!c.unparsed.length&&!c.calls.length){
gate("test database vs CI: "+decl.engine+" "+decl.major+" matches "+known.slice(0,5).map((x)=>capPath(x.file)+" ("+capPath(x.image)+")").join(", ")+(known.length>5?" (+"+(known.length-5)+" more)":""));
return;
}
const why=[];
if(known.length)why.push(decl.engine+" "+decl.major+" matches "+known.slice(0,5).map((x)=>capPath(x.file)+" ("+capPath(x.image)+")").join(", ")+", but not every CI database reference could be read");
if(nulls.length)why.push("no readable major in "+nulls.slice(0,5).map((x)=>capPath(x.file)+": "+capPath(x.image)).join(", "));
if(!c.images.length&&!c.unparsed.length)why.push("no MariaDB or MySQL service image in the CI files"+(c.files.length?" ("+c.files.slice(0,5).map(capPath).join(", ")+")":" (none read)"));
for(const x of c.unparsed.slice(0,5))why.push("unparsed reference in "+capPath(x));
for(const x of c.calls.slice(0,5))why.push(capPath(x.file)+" calls "+capPath(x.uses)+" (not read)");
for(const x of c.skipped.slice(0,5))why.push(capPath(x.file)+" skipped: "+capPath(x.why));
gate("test database vs CI: unknown ("+why.join("; ")+"); advisory: the run goes on with "+decl.engine+" "+decl.major+" as "+DB_DECL_FILE+" declares, so check that CI runs the same major");
}
function ciTestsShapeOk(c){
if(!c||typeof c!=="object"||Array.isArray(c))return false;
const rows=(a,keys)=>Array.isArray(a)&&a.length<=64&&a.every((x)=>x&&typeof x==="object"&&keys.every((k)=>typeof x[k]==="string"));
return Array.isArray(c.files)&&c.files.every((x)=>typeof x==="string")&&rows(c.runs,["file","cmd"])&&rows(c.calls,["file","uses"])&&rows(c.skipped,["file","why"])&&typeof c.truncated==="boolean";
}
function ciTestsStep(t,label){
if(!ciTestsShapeOk(t.ci_tests))halt("s","failed",label+": the relayed "+DB_DECL_FILE+" read has no usable ci_tests (the CI test steps)","db");
state.ciTests=t.ci_tests;
}
function ciTestAdvice(c,testCmd,defaultBranch){
const words=(x)=>String(x).trim().split(/\s+/).filter(Boolean);
const kindAt=(w)=>{
for(let i=0;i<w.length;i++){
const r=testRunnerPrefix(w.slice(i));
if(r)return r.kind;
}
return null;
};
const r0=testRunnerPrefix(words(testCmd&&testCmd.command));
if(!r0||!c)return null;
const NODE=["npm","jest"];
const same=(k)=>k===r0.kind||(NODE.indexOf(r0.kind)>=0&&NODE.indexOf(k)>=0);
const runs=c.runs.map((x)=>({file:capPath(x.file),cmd:capPath(x.cmd).slice(0,80),kind:kindAt(words(x.cmd))}));
const hits=runs.filter((x)=>same(x.kind));
if(hits.length){
gate("test_cmd vs CI: "+r0.kind+" runs in "+hits.slice(0,3).map((x)=>x.file+" ("+x.cmd+")").join(", ")+(hits.length>3?" (+"+(hits.length-3)+" more)":""));
return null;
}
const why=[];
for(const x of runs.filter((y)=>y.kind===null).slice(0,5))why.push(x.file+" runs "+x.cmd+" (runner not read)");
for(const x of runs.filter((y)=>y.kind==="make"||y.kind==="npm").slice(0,5))why.push(x.file+" runs "+x.cmd+" (not followed)");
if(!c.files.length)why.push("no CI files at origin/"+defaultBranch+" (.github/workflows/*.yml|*.yaml, .gitlab-ci.yml)");
for(const x of c.calls.slice(0,5))why.push(capPath(x.file)+" calls "+capPath(x.uses)+" (not read)");
for(const x of c.skipped.slice(0,5))why.push(capPath(x.file)+" skipped: "+capPath(x.why));
if(c.truncated)why.push("more than 64 CI test segments (the list is cut)");
if(why.length){
gate("test_cmd vs CI: unknown ("+why.join("; ")+"); advisory: no CI run step of "+r0.kind+" was found, check that CI runs the fleet's tests");
return null;
}
const adv=
"CI never runs the plan's test_cmd runner "+r0.kind+": no run step in "+c.files.slice(0,5).map(capPath).join(", ")+(c.files.length>5?" (+"+(c.files.length-5)+" more)":"")+
" at origin/"+defaultBranch+" starts it, so the fleet's tests would hold only inside the fleet (advisory open decision, yaadgaar #199: decide whether CI should run them)";
gate("test_cmd vs CI: "+adv);
return adv;
}
async function testDbStep(t,label,wt,defaultBranch,phaseName,consumers,taskId){
if(!t||typeof t!=="object")halt("s","failed",label+": no test_db relay (the "+DB_DECL_FILE+" read)","db");
requireProgram(t,"test_db_decl",label+" (test_db)","failed","db");
if(!relayDigestOk(t,progKeys("test_db_decl"),"test_db_decl")||canonical(t.args)!==canonical([wt,defaultBranch]))
halt("s","failed",label+": the relayed "+DB_DECL_FILE+" read"+NOT_DIGEST+" or arguments","db");
if(t.error!==null)halt("s","needs_human",DB_DECL_FILE+" at origin/"+defaultBranch+" refused: "+t.error,"db");
if(t.decl===null){
if(state.db)halt("s","needs_human",DB_DECL_FILE+" at origin/"+defaultBranch+" is gone, but this run started a test database","db");
return;
}
const dp=testDbDeclProblem(t.decl);
if(dp)halt("s","needs_human",DB_DECL_FILE+" at origin/"+defaultBranch+" refused: "+dp,"db");
testDbCiCheck(t.decl,t.ci_db,label,defaultBranch);
const image=DB_IMAGES[t.decl.engine+":"+t.decl.major];
const prefix=t.decl.test_db_prefix===undefined?null:t.decl.test_db_prefix;
const proc=Array.isArray(t.decl.grants)&&t.decl.grants.indexOf("PROCESS")>=0;
const pa=(prefix?[prefix]:[]).concat(proc?["grant:PROCESS"]:[]);
const pi=Object.assign(prefix?{test_db_prefix:prefix}:{},proc?{grants:["PROCESS"]}:{});
if(!image)halt("s","needs_human",DB_DECL_FILE+": no pinned image for "+t.decl.engine+" "+t.decl.major+" (known: "+Object.keys(DB_IMAGES).join(", ")+")","db");
const want=[];
for(const c of consumers)if(want.indexOf(dbOf(c))<0)want.push(dbOf(c));
if(state.db){
if(state.db.env!==t.decl.env||state.db.image!==image||state.db.prefix!==prefix||!!state.db.process!==proc)halt("s","needs_human",DB_DECL_FILE+" changed during the run","db");
const missing=want.filter((d)=>state.db.dbs.indexOf(d)<0);
if(!missing.length)return;
const al="infra:db-up:add";
await pathRecheck("db-up:add",phaseName);
const aa=["add",state.db.name,JSON.stringify(missing)].concat(pa);
const ra=await dbDispatch(al,dbUpPrompt(Object.assign({mode:"add",name:state.db.name,dbs:missing},pi),aa),phaseName);
const ua=ra.up;
requireProgram(ua,"db_up",al,"failed","db");
if(!relayDigestOk(ua,progKeys("db_up"),"db_up")||ua.name!==state.db.name||canonical(ua.dbs)!==canonical(missing)||canonical(ua.args)!==canonical(aa)||!dbUsersOk(ua.users,missing))
halt("s","failed",al+RELAY_MISMATCH,"db");
state.db.dbs=state.db.dbs.concat(missing);
Object.assign(state.db.users,ua.users);
gate("test database "+state.db.name+": added "+missing.join(", "));
return;
}
const name=dbContainerName(taskId,state.nonce);
if(!DB_NAME_RE.test(name)||/tf-local/.test(name))halt("s","failed","internal: test database name "+JSON.stringify(name)+" refused","db");
const args=["up",name,image,String(DB_TTL_SECONDS),state.nonce,JSON.stringify(want)].concat(pa);
await pathRecheck("db-up",phaseName);
state.dbTarget={name,mechanism:"podman --timeout or systemd-run",expires:"in "+DB_TTL_SECONDS+" s"};
const r=await dbDispatch("infra:db-up",dbUpPrompt(Object.assign({mode:"up",name,image,ttl:DB_TTL_SECONDS,nonce:state.nonce,dbs:want},pi),args),phaseName);
const sw=r.sweep;
if(sw&&relayDigestOk(sw,progKeys("db_sweep"),"db_sweep"))
gate("test database sweep: removed "+(Array.isArray(sw.removed)&&sw.removed.length?sw.removed.join(", "):"none")+(Array.isArray(sw.errors)&&sw.errors.length?"; errors: "+sw.errors.join("; "):""));
else gate("test database sweep: no usable result (it removes expired fleet-db-* containers only; the next run sweeps again)");
const u=r.up;
requireProgram(u,"db_up","infra:db-up","failed","db");
if(!relayDigestOk(u,progKeys("db_up"),"db_up")||canonical(u.args)!==canonical(args))
halt("s","failed","infra:db-up"+RELAY_MISMATCH,"db");
if(!dbUsersOk(u.users,want))halt("s","failed","infra:db-up: the program did not return one user per database","db");
if(u.name!==name||canonical(u.dbs)!==canonical(want))halt("s","failed","infra:db-up: the program started "+JSON.stringify(u.name)+", not "+name,"db");
if(!Number.isInteger(u.port)||u.port<1||u.port>65535)halt("s","failed","infra:db-up: no usable port "+JSON.stringify(u.port===undefined?null:u.port),"db");
const ex=u.expiry;
if(!ex||typeof ex!=="object"||["podman-timeout","systemd-run"].indexOf(ex.mechanism)<0||!Number.isInteger(ex.expires))
halt("s","failed","infra:db-up: no self-expiry recorded","db");
state.db={name,users:Object.assign({},u.users),port:u.port,env:t.decl.env,image,prefix,process:proc,dbs:want.slice(),expires:ex.expires,mechanism:ex.mechanism};
state.dbTarget={name,mechanism:ex.mechanism,expires:ex.expires};
gate("test database "+name+" up on 127.0.0.1:"+u.port+" ("+image+"), expiry "+ex.mechanism+" in "+DB_TTL_SECONDS+" s; databases "+want.join(", ")+(prefix?" (each user also on "+prefix+"*)":"")+(proc?" (each user also has PROCESS, ADR-1233)":"")+"; "+t.decl.env+" goes to each role's test_env");
}
async function dbTeardown(){
const db=state.dbTarget;
state.db=null;
state.dbTarget=null;
if(!db)return;
const later="; it ends by itself ("+db.mechanism+", fleet.expires "+db.expires+")";
try{
state.agents++;
const ic=infraCall("infra:db-down",dbDownPrompt({name:db.name,nonce:state.nonce}),{schema:INFRA_SCHEMA,agentType:INFRA_AGENT,phase:"Cleanup"});
const r=await agentT(ic.prompt,Object.assign({},ic.opts,{label:"infra:db-down",model:infraModel("infra:db-down")}));
const d=r&&typeof r==="object"?r.down:null;
if(r&&r.status==="ok"&&d&&relayDigestOk(d,progKeys("db_down"),"db_down")&&canonical(d.args)===canonical([db.name,state.nonce])&&(d.removed===true||d.absent===true))
gate("test database "+db.name+(d.removed?" removed":" already gone"));
else gate("test database "+db.name+" not confirmed removed"+(d&&typeof d.error==="string"?" ("+d.error+")":"")+later);
}catch(e){
gate("test database "+db.name+" teardown failed ("+String((e&&e.message)||e)+")"+later);
}
}
async function probeMode(input){
const repo=cleanRepo(input.repo);
if(!repo)stop("s","needs_human","args.repo must be the absolute path of a git toplevel (probe runs the PATH check there)");
await preflightStep(repo);
const role=PROBE_READ_ROLE;
const label="infra:role-read:"+role;
reserve(1,label);
state.agents++;
const sh=SHARED_FOR[role]||null;
const ic=infraCall(label,roleReadPrompt(role),{schema:sh?withShared(ROLE_READ_SCHEMA):ROLE_READ_SCHEMA,agentType:JUDGE_AGENT,phase:"Preflight"});
const rr=await agentT(ic.prompt,Object.assign({},ic.opts,{label,model:infraModel(label)}));
const rp=rr==null?"returned no result":rr.status!=="ok"?"returned "+rr.status+": "+(rr.reason||"no reason"):roleFileProblem(role,rr)||sharedFileProblem(role,rr);
if(rp)halt("s","needs_human","probe: the role-read agent ("+label+") "+rp,"contract");
gate("probe: "+label+" read "+role+".md"+(sh?" and _shared/"+sh+".md":"")+" at their pins");
const roles={};
for(const r of ROLES)roles[r]={sha256:state.roleSha[r],model:state.models[r].model,fallback:state.models[r].fallback};
const child=await seamProbe();
return Object.assign(finish("ok","probe: "+PLUGIN_NAME+" "+FLEET_VERSION+" scripts and roles found, "+ROLES.length+" role files at their pins, a role read checked, PATH check clean"),{
probe:{fleet_version:FLEET_VERSION,scripts_dir:state.scriptsDir,roles_dir:state.rolesDir,roles,gate_tools:state.gateTools&&{languages:state.gateTools.languages,matrix:state.gateTools.matrix,container:state.gateTools.container},role_read:Object.assign({role,sha256:rr.role_file.sha256,ok:true},sh?{shared_file:{name:sh,sha256:rr.shared_file.sha256,ok:true}}:{}),child},
});
}
const RUN_WORKFLOW="max:build-run";
// RUN_SHA256_BEGIN
const RUN_SHA256 = "758c38dba123aacb3d39dbd5d9b655eed8a907db620c4a78620377594f86766d";
// RUN_SHA256_END
const PINS_DIGEST=sha256Hex(JSON.stringify([PROGRAM_SHA256,ROLE_SHA256,SHARED_SHA256,RUN_SHA256]));
function seamPut(o,k,v){
Object.defineProperty(o,k,{value:v,enumerable:true,writable:true,configurable:true});
}
function seamStrip(x,memo=new Map()){
if(!x||typeof x!=="object"||(!Array.isArray(x)&&Object.getPrototypeOf(x)!==Object.prototype))return x;
if(memo.has(x))return memo.get(x);
const o=Array.isArray(x)?[]:{};
memo.set(x,o);
if(Array.isArray(x))x.forEach((v,i)=>(o[i]=seamStrip(v,memo)));
else for(const k of Object.keys(x))if(x[k]!==undefined)seamPut(o,k,seamStrip(x[k],memo));
return o;
}
function seamLinks(x){
const first=new Map();
const links=[];
const walk=(v,path)=>{
if(!v||typeof v!=="object")return;
if(first.has(v))return links.push([path,first.get(v)]);
first.set(v,path);
for(const k of Object.keys(v))walk(v[k],path.concat([k]));
};
walk(x,[]);
return links;
}
function seamLinksOk(links){
const p=(q)=>Array.isArray(q)&&q.length>0&&q.every((k)=>typeof k==="string");
return Array.isArray(links)&&links.every((l)=>Array.isArray(l)&&l.length===2&&p(l[0])&&p(l[1]));
}
function seamRelink(x,links){
const at=(path)=>path.reduce((o,k)=>(o&&typeof o==="object"&&Object.prototype.hasOwnProperty.call(o,k)?o[k]:undefined),x);
for(const[p,q]of links){
const parent=at(p.slice(0,-1));
const v=at(q);
if(!parent||typeof parent!=="object"||!v||typeof v!=="object")return false;
seamPut(parent,p[p.length-1],v);
}
return true;
}
function seamPack(m){
const x=seamStrip(m);
x.links=seamLinks(x);
return x;
}
function seamG(){
return{state,TOK,tokAt,HASH_FILES,EMITTED_CMDS:Array.from(EMITTED_CMDS.entries())};
}
function seamGOk(g){
return!!g&&typeof g==="object"&&!!g.state&&typeof g.state==="object"&&!!g.TOK&&typeof g.TOK==="object"&&(g.tokAt===null||g.tokAt===undefined||typeof g.tokAt==="number")&&
!!g.HASH_FILES&&typeof g.HASH_FILES==="object"&&Array.isArray(g.EMITTED_CMDS)&&g.EMITTED_CMDS.every((e)=>Array.isArray(e)&&e.length===2);
}
function seamAdopt(g){
for(const[o,from]of[[state,g.state],[TOK,g.TOK],[HASH_FILES,g.HASH_FILES]]){
for(const k of Object.keys(o))delete o[k];
for(const k of Object.keys(from))seamPut(o,k,from[k]);
}
tokAt=g.tokAt===undefined?null:g.tokAt;
EMITTED_CMDS.clear();
for(const[k,v]of g.EMITTED_CMDS)EMITTED_CMDS.set(k,v);
}
function seamStop(msg){
halt("s","needs_human","engine split seam: "+msg+"; no repair: check that max:build-engine and "+RUN_WORKFLOW+" come from the same install (/reload-plugins), then run /build-task again","contract");
}
const SEAM_RESULTS=["out","stop","replan","crash"];
function seamSalvage(r,lay){
const o=r&&typeof r==="object"?r:{};
if(typeof o.refused==="string"&&!o.td)return;
const st=o.td&&typeof o.td==="object"?o.td:o.g&&typeof o.g==="object"&&o.g.state&&typeof o.g.state==="object"?o.g.state:{};
const took=[];
if(lay&&typeof lay.scratch==="string"&&lay.scratch){
if(!state.buildScratch)state.buildScratch=lay.scratch;
state.buildResets=Math.max(state.buildResets||0,1);
took.push("build dirs "+state.buildScratch);
}
const t=st.dbTarget;
const tail="-"+(String(state.nonce).toLowerCase().replace(/[^a-z0-9]+/g,"").slice(-12)||"0");
if(!state.dbTarget&&t&&typeof t==="object"&&typeof t.name==="string"&&DB_NAME_RE.test(t.name)&&!/tf-local/.test(t.name)&&t.name.slice(-tail.length)===tail){
state.dbTarget={name:t.name,mechanism:String(t.mechanism),expires:String(t.expires)};
took.push("test database "+t.name);
}
if(Number.isInteger(st.agents)&&st.agents>state.agents)state.agents=st.agents;
if(took.length)gate("engine split seam: the teardowns take "+took.join(" and ")+" from the failed build call");
}
function seamAnswerProblem(r){
if(!r||typeof r!=="object"||Array.isArray(r))return"the child answered "+(r===null?"null":Array.isArray(r)?"an array":typeof r)+", not an object";
if(typeof r.refused==="string")return"the child refused: "+r.refused.slice(0,300);
if(r.v!==FLEET_VERSION)return"the child is fleet "+JSON.stringify(r.v)+", this file is "+FLEET_VERSION;
if(r.pins!==PINS_DIGEST)return"the child's pin tables (with the child code digest) (digest "+String(r.pins).slice(0,16)+") are not this file's ("+PINS_DIGEST.slice(0,16)+")";
if(!seamGOk(r.g))return"the child's answer has no module state (g)";
if(!seamLinksOk(r.links))return"the child's answer has no links list";
const res=SEAM_RESULTS.filter((k)=>Object.prototype.hasOwnProperty.call(r,k));
const extra=Object.keys(r).filter((k)=>["v","pins","g","links"].indexOf(k)<0&&SEAM_RESULTS.indexOf(k)<0);
if(res.length!==1||extra.length)return"the child's answer has "+(res.length?res.join(", "):"no result")+(extra.length?" and the unknown key(s) "+extra.join(", "):"")+", not exactly one of "+SEAM_RESULTS.join(", ");
const s=r.stop;
if(res[0]==="stop"&&(!s||typeof s!=="object"||typeof s.status!=="string"||typeof s.reason!=="string"||typeof s.cls!=="string"))
return"the child's stop has no status, reason or class";
const c=r.crash;
if(res[0]==="crash"&&(!c||typeof c!=="object"||typeof c.name!=="string"||typeof c.message!=="string"))return"the child's crash has no name or message";
if(res[0]==="replan"&&(!r.replan||typeof r.replan!=="object"))return"the child's re-plan has no context";
if(!seamRelink(r,r.links))return"a link of the child's answer leads nowhere";
return null;
}
async function buildFromRef(input,date,tiny,lay,ws,opt){
while(true){
let r;
try{
phase("Build");
r=await workflow(RUN_WORKFLOW,seamPack({v:FLEET_VERSION,pins:PINS_DIGEST,g:seamG(),a:{input,date,tiny,lay,ws,opt}}));
}catch(e){
seamSalvage(null,lay);
seamStop("the child workflow "+RUN_WORKFLOW+" did not run: "+String((e&&e.message)||e).slice(0,300));
}
const bad=seamAnswerProblem(r);
if(bad){
seamSalvage(r,lay);
seamStop(bad);
}
seamAdopt(r.g);
if(r.stop)throw new Stop(r.stop.status,r.stop.reason,{cls:r.stop.cls,gate:r.stop.gate===undefined?null:r.stop.gate,options:r.stop.options===undefined?null:r.stop.options,seq:r.stop.seq});
if(r.crash){
const e=new Error(r.crash.message);
e.name=r.crash.name;
throw e;
}
if(!r.replan)return r.out;
let p;
try{
p=await replan(r.replan);
}catch(x){
const o=state.repaired;
if(!(x instanceof Stop)||r.replan.source!=="repair"||!o||o.reset)throw x;
autoDecide("repair.judgment","ask","the re-plan stopped before its reset: "+x.reason);
throw repairedStop(o);
}
if(!p.build)return p.out;
[input,date,tiny,lay,ws,opt]=p.build;
enter("REPLAN");
edge("replan.build",++state.loop.replans);
}
}
async function seamProbe(){
let r;
try{
r=await workflow(RUN_WORKFLOW,{v:FLEET_VERSION,pins:PINS_DIGEST,probe:true});
}catch(e){
seamStop("probe: the child workflow "+RUN_WORKFLOW+" did not run: "+String((e&&e.message)||e).slice(0,300));
}
if(!r||typeof r!=="object")seamStop("probe: the child answered no object");
if(typeof r.refused==="string")seamStop("probe: the child refused: "+r.refused.slice(0,300));
if(r.v!==FLEET_VERSION||r.pins!==PINS_DIGEST||r.probe!==true)
seamStop("probe: the child is fleet "+JSON.stringify(r.v)+" with pin digest "+String(r.pins).slice(0,16)+"; this file is "+FLEET_VERSION+" with "+PINS_DIGEST.slice(0,16));
gate("probe: the child workflow "+RUN_WORKFLOW+" answered at fleet "+FLEET_VERSION+" with the same pin tables");
return{name:RUN_WORKFLOW,fleet_version:r.v,ok:true};
}
async function main(input){
const mode=input.mode;
if(MODES.indexOf(mode)<0)
stop("s","needs_human","args.mode must be \"plan\", \"build\" or \"probe\", got "+JSON.stringify(mode===undefined?null:mode)+": run /build-task <task>");
state.mode=mode;
state.launch=mode;
enter("INTAKE");
state.tagRepo=cleanRepo(input.repo);
log(mode+" "+logPart(input.input||(input.plan_ref||{}).plan_ref||input.repo,60));
if(mode!=="build")tagLog();
if(input.confirm!==undefined&&CONFIRMS.indexOf(input.confirm)<0)
stop("s","needs_human","args.confirm must be \"ask\", \"auto\" or \"default\", got "+JSON.stringify(input.confirm));
if(input.unattended!==undefined&&input.unattended!==true)stop("s","needs_human","args.unattended must be true or absent, got "+JSON.stringify(input.unattended));
if(input.unattended===true)state.unattended="arg";
if(input.slim_relays!==undefined&&typeof input.slim_relays!=="boolean")stop("s","needs_human","args.slim_relays must be true or false, got "+JSON.stringify(input.slim_relays));
if(input.slim_relays===false){
state.slimOff="arg";
gate("slim relays off (args.slim_relays false): every program relay runs on its own agent type");
}
if(input.user_confirm!==undefined&&CONFIRMS.indexOf(input.user_confirm)<0)stop("s","needs_human","args.user_confirm must be the mode the user named, got "+JSON.stringify(input.user_confirm));
if(input.brief_marker!==undefined&&typeof input.brief_marker!=="boolean")stop("s","needs_human","args.brief_marker must be true or false, got "+JSON.stringify(input.brief_marker));
if(input.fresh_preflight!==undefined&&typeof input.fresh_preflight!=="boolean")
stop("s","needs_human","args.fresh_preflight must be true or false, got "+JSON.stringify(input.fresh_preflight));
if(typeof input.date!=="string"||!DATE_RE.test(input.date))
stop("s","needs_human","args.date must be YYYY-MM-DD (the skill supplies it; workflows cannot read the clock)");
if(typeof input.run_nonce!=="string"||!NONCE_RE.test(input.run_nonce))
stop("s",
"needs_human",
"args.run_nonce missing or malformed: the skill passes a fresh value (date +%s%N) on every invocation; run /build-task again, never resumeFromRunId (it would replay stale worktree checks)",
);
state.nonce=input.run_nonce;
if(input.freeze_digest!==undefined&&(mode!=="build"||typeof input.freeze_digest!=="string"||!/^[0-9a-f]{64}$/.test(input.freeze_digest)))
stop("s","needs_human","args.freeze_digest must be the 64-hex freeze_digest a build stop returned, and only in build mode; got "+JSON.stringify(input.freeze_digest));
const ck=input.checkpoint;
if(ck!==undefined&&(mode!=="plan"||!ck||typeof ck.run!=="string"||!NONCE_RE.test(ck.run)||typeof ck.sha256!=="string"||!/^[0-9a-f]{64}$/.test(ck.sha256)))
stop("s","needs_human","args.checkpoint must be the {run, sha256} a plan stop returned, and only in plan mode; got "+JSON.stringify(ck));
const ro=input.rerun_of;
if(ro!==undefined&&(typeof ro!=="string"||!NONCE_RE.test(ro)||ro===input.run_nonce))
stop("s","needs_human","args.rerun_of must be the run_nonce of the stopped run that recover.args names (not this run's); got "+JSON.stringify(ro));
if(ro!==undefined){
state.rerunOf=ro;
autoDecide("rerun","rerun","the automatic re-run of run "+ro+" after a transient stop");
}
let out=null;
let stopped=null;
let done=false;
try{
out=await(mode==="plan"?planMode(input,input.date):mode==="probe"?probeMode(input):buildMode(input,input.date));
done=true;
}catch(e){
if(!(e instanceof Stop))throw e;
stopped=e;
done=true;
}finally{
try{
await buildTeardown();
await dbTeardown();
if(done)out=await rerunGuard(stopped?finishStop(stopped):out);
}finally{
await lockRelease();
}
if(stopped&&out)out.agents=state.agents;
}
return sinkOut(out);
}
let input=args;
let badArgs=false;
if(typeof input==="string"){
try{
input=JSON.parse(input);
}catch(e){
badArgs=true;
}
}
if(badArgs||input==null||typeof input!=="object"||Object.keys(input).length===0){
log("build-engine started without args: nothing to do; use /build-task");
return{
status:"needs_human",
stop_class:"safety",
reason:
"build-engine was started without args. Run /build-task <task>; the skill supplies mode, input, repo and date. Do not re-invoke this workflow by hand.",
recover:{class:"safety",action:"none"},
};
}
let out;
try{
out=await main(input);
}catch(e){
if(!(e instanceof Stop))throw e;
out=finishStop(e);
if(out.recover&&out.recover.action==="rerun")out.recover={class:out.recover.class,action:"none",why:"the stop never passed the engine marker step"};
}
return out;
