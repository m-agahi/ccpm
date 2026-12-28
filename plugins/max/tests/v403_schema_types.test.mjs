// fleet 4.0.3 (ledger 1998): every value the script checks by type comes
// through a schema that types it. Run wf_d6901710-32d (4.0.2) stopped at
// preflight: `role scope-and-plan version missing in preflight (frozen
// minimum 29)`. The preflight agent relayed versions as strings ("29");
// roleTableProblem reads `typeof got === "number"`, and PREFLIGHT_SCHEMA had
// `versions: {type: "object"}` with no value type. The same model-variance
// class (a typed read through an untyped schema path) was open at the
// relayed program outputs (PROGRAM_OUT), test_cmd.env, the test writer's
// tests[].covers and the sweep's units.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { SOURCE, ARGS, happy, run, PROGRAM_LABELS } from "./harness.mjs";

// ---------------------------------------------------------------- schemas

const constBlock = (name, end) => {
  const i = SOURCE.indexOf("\nconst " + name + " = ");
  assert.ok(i >= 0, "const " + name + " in the workflow");
  return SOURCE.slice(i, SOURCE.indexOf(end, i) + end.length);
};
// the workflow's constants and schemas section (STRICT-widened role schemas
// included), plus the program output table and the PATH re-check schema
function loadSchemas() {
  const a = SOURCE.indexOf("// ---------------------------------------------------------------- constants");
  const b = SOURCE.indexOf("// ---------------------------------------------------------------- pure helpers");
  assert.ok(a >= 0 && b > a, "the constants and schemas section");
  const body =
    SOURCE.slice(a, b) +
    constBlock("STR_LISTS", ";\n") +
    constBlock("PROGRAM_OUT", "\n};") +
    constBlock("PATH_RECHECK_SCHEMA", "\n};") +
    // 8.9.20 (#142): the census step's schema (one line, after the census code)
    constBlock("GATE_TOOLS_SCHEMA", ";\n");
  return new Function(
    body +
      "\nreturn { SCHEMAS, INFRA_SCHEMA, INTAKE_SCHEMA, HASHER_SCHEMA, PREFLIGHT_SCHEMA, PUSH_PROBE_SCHEMA, PATH_RECHECK_SCHEMA, GATE_TOOLS_SCHEMA, UV_WARM_SCHEMA, PROGRAM_OUT, ROLES };",
  )();
}
const S = loadSchemas();

function schemaOf(id) {
  if (id.startsWith("role:")) return S.SCHEMAS[id.slice(5)];
  if (id.startsWith("prog:")) {
    const p = S.PROGRAM_OUT[id.slice(5)];
    return p ? { type: "object", properties: p } : null;
  }
  return {
    infra: S.INFRA_SCHEMA,
    intake: S.INTAKE_SCHEMA,
    hasher: S.HASHER_SCHEMA,
    preflight: S.PREFLIGHT_SCHEMA,
    push_probe: S.PUSH_PROBE_SCHEMA,
    path_recheck: S.PATH_RECHECK_SCHEMA,
    census: S.GATE_TOOLS_SCHEMA,
    // 8.10.17 (#191.7): the uv cache warm step
    uv_warm: S.UV_WARM_SCHEMA,
  }[id];
}

// The nodes at a path: "a.b" properties, "[]" items, "*" every value of a map
// (additionalProperties and every declared property). [] when a step is untyped.
function nodesAt(root, path) {
  let nodes = [root];
  for (const seg of path ? path.split(".") : []) {
    const next = [];
    for (const n0 of nodes) {
      let name = seg;
      let items = false;
      if (name.endsWith("[]")) {
        items = true;
        name = name.slice(0, -2);
      }
      let ns;
      if (name === "*") {
        ns = [];
        const ap = n0 && n0.additionalProperties;
        if (!ap || typeof ap !== "object") return [];
        ns.push(ap);
        for (const v of Object.values((n0 && n0.properties) || {})) ns.push(v);
      } else if (name === "") ns = [n0];
      else ns = [n0 && n0.properties ? n0.properties[name] : undefined];
      for (let n of ns) {
        if (items) n = n && n.items;
        if (!n || typeof n !== "object") return [];
        next.push(n);
      }
    }
    nodes = next;
  }
  return nodes;
}

const ALLOWED = {
  string: ["string"],
  "string-re": ["string"],
  number: ["number", "integer"],
  "number-literal": ["number", "integer"],
  integer: ["integer"],
  boolean: ["boolean"],
  array: ["array"],
  object: ["object"],
};

// spec: "<schema id>:<path>" (the read needs exactly that type there, null
// aside), "!<id>:<path>" (a guard that refuses the type: the path is typed
// and never that type), "~<id>:<path>" (a filter over a role-owned union
// that includes the type), or "parsed: <why>" (not an agent result).
function specProblem(spec, kind) {
  if (spec.startsWith("parsed:")) return null;
  const mode = spec[0] === "!" || spec[0] === "~" ? spec[0] : "=";
  const s = mode === "=" ? spec : spec.slice(1);
  const i = s.indexOf(":", s.startsWith("role:") || s.startsWith("prog:") ? 5 : 0);
  const root = schemaOf(s.slice(0, i));
  if (!root) return "no schema " + s.slice(0, i);
  const nodes = nodesAt(root, s.slice(i + 1));
  if (!nodes.length) return "untyped path (a step has no schema)";
  const allowed = ALLOWED[kind];
  for (const n of nodes) {
    if (n.type === undefined) return "untyped node";
    const t = [].concat(n.type).filter((x) => x !== "null");
    if (!t.length) return "typed null only";
    if (mode === "=" && !t.every((x) => allowed.includes(x))) return "typed " + JSON.stringify(n.type) + ", read as " + kind;
    if (mode === "!" && t.some((x) => allowed.includes(x))) return "typed " + JSON.stringify(n.type) + ", guarded against " + kind;
    if (mode === "~" && !t.some((x) => allowed.includes(x))) return "typed " + JSON.stringify(n.type) + ", filtered for " + kind;
  }
  return null;
}

// ---------------------------------------------------------------- the reads

// Every type-sensitive read in the workflow, discovered from the source:
// typeof, Number.isInteger/isFinite, Array.isArray, === true/false, === an
// integer literal and <NAME>_RE.test(...). Key: "<expr> <kind> @ <function>"
// (the enclosing top-level function or const).
const E = String.raw`([A-Za-z_$][\w$]*(?:\??\.[\w$]+|\[[^\]]+\])*)`;
const PATTERNS = [
  [new RegExp(String.raw`typeof\s+` + E + String.raw`\s*[!=]==?\s*"(\w+)"`, "g"), (m) => m[2]],
  [new RegExp(String.raw`Number\.is(?:Integer|Finite|SafeInteger)\(\s*` + E + String.raw`\s*\)`, "g"), () => "integer"],
  [new RegExp(String.raw`Array\.isArray\(\s*` + E + String.raw`\s*\)`, "g"), () => "array"],
  [new RegExp(E + String.raw`\s*[!=]==\s*(?:true|false)\b`, "g"), () => "boolean"],
  [new RegExp(E + String.raw`\s*[!=]==\s*-?\d+\b`, "g"), () => "number-literal"],
  [new RegExp(String.raw`[A-Z_0-9]+_RE\.test\(\s*` + E + String.raw`\s*\)`, "g"), () => "string-re"],
];
// Each key maps to its number of occurrences: a READS entry is a spec (one
// occurrence) or [spec, n], so a new read that repeats an existing key (a
// nested function shares its parent's name) changes the count and fails.
function typedReads() {
  const out = new Map();
  let fn = "(top)";
  for (const line of SOURCE.split("\n")) {
    const f = /^(?:async\s+)?function\s+(\w+)/.exec(line) || /^const\s+(\w+)\s*=/.exec(line);
    if (f) fn = f[1];
    for (const [re, kind] of PATTERNS)
      for (const m of line.matchAll(re)) {
        const k = m[1] + " " + kind(m) + " @ " + fn;
        out.set(k, (out.get(k) || 0) + 1);
      }
  }
  return out;
}

const SP = "role:scope-and-plan:";
const OB = SP + "repo_obligations[]";
const CJ = "role:fleet-code-judge:";
const IJ = "role:fleet-intent-judge:";
const PARSED_REF = "parsed: the sealed plan ref (sha256-checked tag message, JSON.parse)";
// 7.3.0 (#42)
const PARSED_PAYLOAD = "parsed: the parked payload {draft, findings} (JSON.parse of parts that join to the digest-checked payload_sha256)";
const PARSED_PARK = "parsed: a parked findings.json (JSON.parse of digest-checked chunks)";
const PARSED_ROUND = "parsed: the script's round snapshot (or a parked findings.json)";
const PARSED_ARGS = "parsed: the workflow args";
const PARSED_LOCAL = "parsed: a script-built value";
const TC = "parsed: scratch_copy.py which output, read only after relayDigestOk, the program pin and the exact args";
// 9.0.28 (#263)
const SEAL_P = "parsed: scratch_copy.py seal output, read only after the program pin and relayDigestOk";
const CMP_P = "parsed: scratch_copy.py compare output, read only after relayDigestOk, the exact args and the seal";
const PARSED_LOOP = "parsed: a loop record (run-state, plan checkpoint or sealed ref history), checked by its codec";
// 8.10.0 (#113): the engine split seam
const PARSED_SEAM = "parsed: the other workflow file's envelope or answer (a JSON clone of script-built values)";
const PARSED_TOKEN = "parsed: a token the script split from a typed string";
const PD = "parsed: a fix round's planner delta (the delta schema at the tool layer); applyPlannerDelta refuses any other shape (a full re-emission)";
const SM = "parsed: a schema of SCHEMAS, or the value checked against it (the merged planner delta)";

// fn -> {"<expr> <kind>": spec}. A read with no entry fails; so does an
// entry the source no longer has, and an agent path not typed for the read.
const READS = {
  // 9.0.17 (#258, option e): the planner delta merge and the schema check of the merged object
  applyPlannerDelta: {
    "d object": PD, "d array": PD, "set object": PD, "set array": PD, "ops object": PD, "ops array": PD, "up array": PD, "rm array": PD,
    "out[k] array": "parsed: a clone of the last validated planner output", "e object": [PD, 2], "e array": [PD, 2], "x string": [PD, 2], "e[idk] string": PD,
  },
  schemaMiss: { "sc object": SM, "v array": SM, "sc.maxItems number": SM, "v object": SM, "sub boolean": SM },
  // 9.0.18 (#257): a slim relay's answer is checked against the call's own schema (schemaMiss) before it is used; the
  // fallback label is the call's own (a script-built string)
  slimMiss: { "r object": "parsed: an agent answer checked against its call's schema (schemaMiss) before any read", "r array": "parsed: an agent answer checked against its call's schema (schemaMiss) before any read" },
  slimAgain: { "label string-re": [PARSED_LOCAL, 2] },
  // review of #257: a spent token budget keeps a slim throw a throw (no fallback)
  relayT: { "budget object": "parsed: the runtime's budget global", "budget.remaining function": "parsed: the runtime's budget global" },
  // 8.10.17 (#191.7): the exit code of the warm step's `uv lock --check` (1: a stale or missing lock stops)
  // 8.10.32 (#206): the lock check program's slot
  uvWarm: { "lc.exit_code number-literal": "prog:uv_lock_check:exit_code" },
  // 8.9.15 review of d9ae4c6 (B1): a run-state's body-route keys, checked here
  bodyKeyBad: {
    "v integer": "parsed: JSON.parse of the run-state message (digest-checked read_state), body_fixes or body_reviews",
    "v array": "parsed: JSON.parse of the run-state message (digest-checked read_state), a body-route list",
    "x string": "parsed: JSON.parse of the run-state message (digest-checked read_state), body_demoted[]",
    "x object": ["parsed: JSON.parse of the run-state message (digest-checked read_state), a body-route entry", 2],
    "x.id string": "parsed: JSON.parse of the run-state message (digest-checked read_state), body_check[].id",
    "x.value string": "parsed: JSON.parse of the run-state message (digest-checked read_state), body_check[].value",
    "x array": "parsed: JSON.parse of the run-state message (digest-checked read_state), body_fixed[] or body_pending[]",
  },
  // 7.1.0 (L2145): the script-written test block of the PR body
  testsBlock: {
    "suite object": CJ + "suite_result",
    "suite array": "parsed: suite_result, the code judge's (or the run-state's) object; an array is refused here",
    "n integer": "parsed: a suite_result count, checked as an integer >= 0 here",
  },
  // 8.9.17 (#133): the code judge's advisories; review of 9824547: only the array is drift, each entry is checked
  // at the commit (advisoriesIn), and a resumed run-state's copy as advisoriesIn wrote it (advisoriesStored)
  advisoriesBad: { "a array": CJ + "advisories" },
  // review of 0ee2bba: the run result's rows and memory notes, rendered
  advHunk: { "h string": CJ + "advisories[].hunk" },
  advRow: {
    "x object": CJ + "advisories[]",
    "x array": "!" + CJ + "advisories[]",
    "o.path string": CJ + "advisories[].path",
  },
  noteText: {
    "v string": "parsed: a memory note (memory_notes is an untyped array; strings are rendered here)",
    "v array": "parsed: a memory note (memory_notes is an untyped array; arrays are walked here)",
    "v object": "parsed: a memory note (memory_notes is an untyped array; objects are walked here)",
  },
  advisoriesIn: {
    "x object": CJ + "advisories[]",
    "x array": "!" + CJ + "advisories[]",
    "x.path string": CJ + "advisories[].path",
    "x.hunk string": CJ + "advisories[].hunk",
  },
  advisoriesStored: {
    "a array": "parsed: JSON.parse of the run-state message (digest-checked read_state), advisories",
    "x object": "parsed: JSON.parse of the run-state message (digest-checked read_state), advisories[]",
    "x array": "parsed: JSON.parse of the run-state message (digest-checked read_state), advisories[] (refused)",
    "x.path string": "parsed: JSON.parse of the run-state message (digest-checked read_state), advisories[].path",
    "x.hunk string": "parsed: JSON.parse of the run-state message (digest-checked read_state), advisories[].hunk",
  },
  suppliedTexts: { "o object": "parsed: a review note or intent deviation, filtered to its string fields here", "x string": ["parsed: the strings the workflow supplies to the pr-opener, filtered here", 2] },
  prTestsStep: { "x string": "prog:pr_test_block:claims[]", "r.claims array": "prog:pr_test_block:claims", "r.claims_truncated boolean": "prog:pr_test_block:claims_truncated", "r.edited boolean": "prog:pr_test_block:edited" },
  STRICT: { "p.enum array": "parsed: a schema property, not an agent result" },
  stripHeldOut: { "v array": PARSED_LOCAL, "v object": PARSED_LOCAL },
  gatesNotRun: { "g object": CJ + "gates_not_run[]", "judgeList array": CJ + "gates_not_run" },
  // 6.3.3 (2144): the code-judge guard for review-shaped [pr_body_claim] findings (JUDGE_SUITE types the suite)
  judged: {
    "f.finding string": CJ + "routed_findings[].finding",
    // 7.3.0 (#50): any non-null value but 0 fails; a string is drift first (driftOf, one level down)
    "sr.exit_code integer": CJ + "suite_result.exit_code",
    "sr.exit_code number-literal": CJ + "suite_result.exit_code",
    "sr.failed number-literal": CJ + "suite_result.failed",
    "sr.errors number-literal": CJ + "suite_result.errors",
    // 9.0.16 (#256): the judge's own suite_result, read before a suite record replaces it (a failing one is kept)
    "r.suite_result object": CJ + "suite_result",
    "own.exit_code integer": CJ + "suite_result.exit_code",
    "own.exit_code number-literal": [CJ + "suite_result.exit_code", 2],
    "own.failed integer": CJ + "suite_result.failed",
    "own.errors integer": CJ + "suite_result.errors",
    // 9.0.19 (#259 item 1): the judge's own green claim over a red suite record (only ever a reason to stop)
    "own.passed integer": CJ + "suite_result.passed",
    "own.failed number-literal": CJ + "suite_result.failed",
    // 9.0.19 (#259 item 1): set by script code (suiteRecord), never an agent value
    "opts.suiteRecord.red boolean": PARSED_LOCAL,
  },
  // 9.0.19 (#259 item 1): the judge's own suite_result (an optional, Array.isArray-guarded key; each entry string-checked)
  suitePreFail: {
    "x object": CJ + "suite_result",
    "x.preexisting_failures array": "parsed: an optional key of the judge's suite_result, read only through Array.isArray and a per-entry string check",
    "t string": "parsed: an entry of preexisting_failures, string-checked here",
  },
  // 9.0.19 (review of #217): a suite record built by suiteRecord (script code)
  suiteRedText: { "r.passed integer": PARSED_LOCAL, "r.failed integer": PARSED_LOCAL },
  // 9.0.16 (#256): the suite record of the gates step's suite slot (digest- and args-checked by runGate)
  suiteRecord: {
    "x.passed integer": "prog:suite_run:passed",
    "x.failed integer": "prog:suite_run:failed",
    "x.errors integer": "prog:suite_run:errors",
    "x.timed_out boolean": "prog:suite_run:timed_out",
    "x.exit_code integer": "prog:suite_run:exit_code",
    "x.exit_code number-literal": ["prog:suite_run:exit_code", 2],
    "tree string": PARSED_LOCAL,
    // 9.0.26 (#260): the read-only dep mounts of the run
    "x.deps object": "prog:suite_run:deps",
    "x.deps.digest string": "prog:suite_run:deps.digest",
    "x.deps.mounted array": "prog:suite_run:deps.mounted",
  },
  // 9.0.26 (#260): the dep dir baseline relay (digest-, args- and tree-checked before these reads)
  suiteBaseRelay: {
    "x.dirs array": "prog:suite_run:dirs",
    "d.path string": "prog:suite_run:dirs[].path",
    "d.digest string": "prog:suite_run:dirs[].digest",
    "d.digest string-re": "prog:suite_run:dirs[].digest",
    // security review of 951abcd (2): each dir's base manifests
    "d.manifests array": "prog:suite_run:dirs[].manifests",
    "e.path string": "prog:suite_run:dirs[].manifests[].path",
    "e.sha256 string": "prog:suite_run:dirs[].manifests[].sha256",
    "e.sha256 string-re": "prog:suite_run:dirs[].manifests[].sha256",
  },
  // 9.0.24 (#261): the retry pass's post-coder tree against the held red record's (suiteHeld: script-built)
  // 9.0.26 (#260): the held record's dep mount count (suiteRecord: script-built)
  suiteRetrySame: { "tree string": PARSED_LOCAL, "held.tree string": PARSED_LOCAL, "held.rec.red boolean": PARSED_LOCAL, "held.rec.dep_mounts number-literal": PARSED_LOCAL },
  // 9.0.16: the PR test block's command text (testsBlock before)
  testCmdText: { "testCmd.env object": PARSED_REF },
  // 7.3.0 (#50): a required role key, checked here against its STRICT schema one level down
  driftOf: { "r[k] object": "parsed: a role result key, type-checked here against STRICT", "r[k] array": "parsed: a role result key, type-checked here against STRICT" },
  // 5.0.0 (R1): the DISPATCH line comes from ROLE_DISPATCH (gen.mjs, from the pinned files)
  parseDispatch: { "line string": "parsed: ROLE_DISPATCH, generated from the role files (gen.mjs --check)" },
  sameState: { "length number-literal": PARSED_LOCAL },
  planFactsProblem: {
    "testCmd object": SP + "test_cmd",
    "testCmd array": "!" + SP + "test_cmd",
    "testCmd.command string": SP + "test_cmd.command",
    "obligations array": SP + "repo_obligations",
    "o object": OB,
    "o array": "!" + OB,
    "o.id string": OB + ".id",
    "o.instruction string": OB + ".instruction",
    "f string": OB + ".files[]",
    "o.files array": OB + ".files",
    "o.check_cmd string": OB + ".check_cmd",
  },
  relPath: { "p string": PARSED_LOCAL },
  parseCheckCmd: {
    "cmd string": OB + ".check_cmd",
    "cmd string-re": OB + ".check_cmd",
    "x string-re": PARSED_TOKEN,
    "t.length number-literal": PARSED_TOKEN,
    "t[1] string-re": PARSED_TOKEN,
    "i number-literal": PARSED_LOCAL,
  },
  testPathArg: { "x string-re": PARSED_TOKEN },
  testArgsProblem: { "x string-re": PARSED_TOKEN },
  splitTestCmd: { "cmd string-re": SP + "test_cmd.command", "expr string-re": PARSED_TOKEN },
  // 9.0.20 (#252): the planner's wraps_tools (also the sealed plan_facts copy, the same shape)
  wrapsToolsProblem: { "w array": SP + "wraps_tools", "e object": SP + "wraps_tools[]", "e array": "parsed: a guard that refuses an array entry (the schema types it object)", "e.tool string": SP + "wraps_tools[].tool", "e.tool string-re": SP + "wraps_tools[].tool", "e.program string": SP + "wraps_tools[].program" },
  wrapsToolsOf: { "w array": SP + "wraps_tools" },
  // 9.0.27 (#264 N4): each old entry by tool, and its program against the kept entry's
  wrapsDropped: { "before array": "parsed: a sealed plan_facts.wraps_tools or a round snapshot (wrapsToolsOf output)", "after array": "parsed: wrapsToolsOf output", "e object": "parsed: wrapsToolsOf output", "e.tool string": "parsed: a sealed plan_facts.wraps_tools or a round snapshot (wrapsToolsOf output)" },
  // 9.0.27 (#264 N2): the plan's own criterion ids, the only text a withheld stop names
  // 9.0.27 (security review of #223): a role reply as it arrives, and its role_file / shared_file refs
  withheldReply: { "r object": "parsed: a role reply as the agent tool returned it", "r array": "parsed: a role reply as the agent tool returned it", "f object": "parsed: the reply's role_file or shared_file", "f array": "parsed: the reply's role_file or shared_file" },
  // 9.0.27 (third security review of #223): the re-plan reset's claimed heads, quoted only when they are shas
  replan: { "x string": "parsed: infra:replan-reset head or superseded_head (an agent claim), checked here", "x string-re": "parsed: infra:replan-reset head or superseded_head (an agent claim), checked here" },
  // 9.0.27 (fourth security review of #223): every agent reply in the withheld window, as agent() returned it
  withheldAgentReply: { "r object": "parsed: an agent reply as agent() returned it", "r array": "parsed: an agent reply as agent() returned it", "r.reason string": "parsed: an agent reply's reason, only searched for the engine's own markers" },
  // 9.0.27 (sixth security review of #223): the sink rule's redaction of a run result value (any shape)
  sinkValue: { "v array": "parsed: a run result value", "v boolean": "parsed: a run result value", "v number": "parsed: a run result value", "v object": "parsed: a run result value", "v string-re": ["parsed: a run result value", 2], "v string": "parsed: a run result value" },
  sinkOut: { "out object": "parsed: the run result (finish, awaiting, autoFailResult)", "out.recover.options array": "parsed: the run result's recover (recoverOf)", "out.warnings array": "parsed: the run result's warnings (state.warnings)", "out.gates_not_run array": "parsed: the run result's gates_not_run (gatesNotRun)", "w.reason string": "parsed: a warning's reason, kept only as a wrapsDropped string", "w.reason string-re": "parsed: a warning's reason, kept only as a wrapsDropped string", "w.round integer": "parsed: a warning's round" },
  // 9.0.27 (review of the sink rule): a gate id kept as an engine word; a relaxed gate line kept as wrapsDropped strings
  sinkGateId: { "g string": "parsed: a gate id of a warning or a gates_not_run entry" },
  sinkLine: { "x string-re": "parsed: one item of a re-plan relaxed gate line" },
  withheldText: { "plan.criteria array": SP + "criteria", "x string": "parsed: a plan criterion id, checked here", "x string-re": "parsed: a plan criterion id, checked here" },
  // 9.0.20 (#252): the real-tool probe's answer; tool_check.tools is read only after its digest, pin and args check
  toolProbe: {
    "n string-re": PARSED_LOCAL,
    "tc object": "role:fleet-tool-probe:tool_check", "tc array": "parsed: a guard that refuses an array tool_check (the schema types it object)",
    "tc.tools object": TC, "tc.tools array": TC, "tc.tools[n] boolean": [TC, 2],
    "fx array": "role:fleet-tool-probe:fixtures", "f object": "role:fleet-tool-probe:fixtures[]", "f.id string": "role:fleet-tool-probe:fixtures[].id", "f.finding string": "role:fleet-tool-probe:fixtures[].finding",
    // 9.0.28 (#263): the seal (scratch_copy.py seal output); its fields are read only after its digest and pin check
    "sl object": "role:fleet-tool-probe:seal", "sl array": "parsed: a guard that refuses an array seal (the schema types it object)",
    "sl.seal string": SEAL_P, "sl.seal string-re": SEAL_P, "sl.args array": SEAL_P, "sl.args.length number-literal": SEAL_P, "sl.count integer": SEAL_P,
  },
  // 9.0.28 (#263): the program compare relay; read only after its digest, args and seal checks (the && chain)
  probeCompare: {
    "x object": "parsed: a guard (the compare relay slot; its digest, args and seal are checked next)", "x array": "parsed: a guard that refuses an array compare relay",
    "x.results array": CMP_P, "x.results.length number-literal": CMP_P, "e object": CMP_P, "e.failed array": CMP_P, "f object": CMP_P, "f.index integer": CMP_P, "f.expected integer": CMP_P,
  },
  // 9.0.28 (#263): the backstop scan slot; read only after its digest and args checks
  probeScanGate: {
    "x object": "parsed: a guard (the probe_scan slot; its pin, digest and args are checked next)", "x array": "parsed: a guard that refuses an array probe_scan slot",
    "x.error string": "parsed: probe_scan error, after its digest and args checks", "v integer": "parsed: probe_scan hits, scanned and oversize, after its digest and args checks",
  },
  testCmdProblem: {
    "cmd string": SP + "test_cmd.command",
    "cmd string-re": SP + "test_cmd.command",
    "x string-re": [SP + "test_cmd.tools[]", 2],
    "x string": SP + "test_cmd.tools[]",
    "env object": SP + "test_cmd.env",
    "env array": "!" + SP + "test_cmd.env",
    "env[k] string": SP + "test_cmd.env.*",
    "env[k] string-re": [SP + "test_cmd.env.*", 2],
    "tc.tools array": SP + "test_cmd.tools",
  },
  criterionTestArgsProblem: { "ta string": SP + "criteria[].test_args", "testCmd.command string": SP + "test_cmd.command" },
  criterionCommand: { "c.test_args string": SP + "criteria[].test_args" },
  commandsOf: { "o.check_cmd string": OB + ".check_cmd", "o.check_cmd_rejected string": "parsed: the script's own demoted obligation" },
  obligationFailures: {
    "check array": CJ + "obligations_check",
    "e.met boolean": [CJ + "obligations_check[].met", 2],
    "notRun array": CJ + "gates_not_run",
    "o.check_cmd string": [OB + ".check_cmd", 2],
    "e.check_exit integer": CJ + "obligations_check[].check_exit",
    "e.check_exit number-literal": CJ + "obligations_check[].check_exit",
    "o.files array": OB + ".files",
  },
  canonical: { "v array": PARSED_LOCAL, "v object": PARSED_LOCAL },
  namesFor: { "raw string": PARSED_ARGS },
  planRefMetaProblem: { "e object": "prog:plan_ref:refs[]" },
  relayDigestOk: {
    "r object": "parsed: any program relay (each slot is typed by PROGRAM_OUT, tested below)",
    "r.digest string": "parsed: every digest key is typed string in PROGRAM_OUT (tested below)",
    "r.digest string-re": "parsed: every digest key is typed string in PROGRAM_OUT (tested below)",
  },
  // 8.10.27 (#201): only a failed program step's reason, and the mark only picks the gate of a safety stop
  gitdirStop: {
    "r object": "parsed: any agent result (a non-object stops nothing here)",
    "r.reason string": "parsed: a failed program step's reason, read only for the fixed gitdir mark; it picks the integrity gate of a safety stop and is never shown",
  },
  // 6.3.2 (ledger 2130), 7.1.1 (L2142)
  programErrorRelay: {
    "r.error string": "parsed: the error key of an ERROR_BRANCH_PROGRAMS program (ruleset_surface, hook_surface, pr_state, ci_watch, orch_scan, policy, precommit_ids; typed string|null in PROGRAM_OUT), used only with a valid digest",
    "digest string": "parsed: the script's own PROGRAM_KEYS id, never an agent value",
    "args array": PARSED_LOCAL,
  },
  programProblem: {
    "r object": "parsed: any program relay",
    "r.program object": "infra:program",
    "r.program array": "!infra:program",
    "p.sha256 string": "infra:program.sha256",
    // 8.3.0 (#92)
    "r.file_sha256 string": "parsed: trimmed of quotes and whitespace, then compared exactly with the table's sha256",
  },
  // 5.0.1 (ledger 2003)
  printedProgram: {
    "p object": "infra:program",
    "p array": "!infra:program",
    "r.file_sha256 string": "parsed: only compared for equality with program.file_sha256; programProblem checks it against the table",
    "extra.length number-literal": PARSED_LOCAL,
  },
  nullable: { "p.enum array": "parsed: a schema property, not an agent result" },
  mergeProp: { "base object": "parsed: a schema property, not an agent result" },
  scriptsProbeOf: {
    "x string": "preflight:scripts_probe[]",
    "probe array": "preflight:scripts_probe",
    "homes.length number-literal": PARSED_LOCAL,
    "hits.length number-literal": PARSED_LOCAL,
    "hit string-re": PARSED_TOKEN,
    "reals.length number-literal": [PARSED_LOCAL, 2],
    "links.length number-literal": PARSED_LOCAL,
    // 5.0.0 (R1): the roles dir lines
    "rreals.length number-literal": [PARSED_LOCAL, 2],
    "rlinks.length number-literal": PARSED_LOCAL,
    // 8.0.2 (#77): the probe's own probe_sha= line (was the 6.2.2 hash_lines= count)
    "shas.length number-literal": PARSED_LOCAL,
    "dir string": "preflight:scripts_dir",
  },
  scriptsMapProblem: { "map object": "hasher:scripts", "map array": "!hasher:scripts" },
  // 8.5.6 (#108 step 3): the checkpoint (JSON.parse of the parked string whose sha256 args.checkpoint names)
  resumeOf: { "c.plan string": PARSED_PARK },
  loadParked: {
    // 7.3.0 (#42): the meta; the payload's draft and findings (parsed), and the parked findings' symbols filter (parsed)
    "x string": [PARSED_PAYLOAD, 2],
    "k object": "prog:parked:parked",
    "k.run string": "prog:parked:parked.run",
    "k.run string-re": "prog:parked:parked.run",
    "k.plan_path string": ["prog:parked:parked.plan_path", 2],
    "k.payload_sha256 string": "prog:parked:parked.payload_sha256",
    "k.payload_sha256 string-re": "prog:parked:parked.payload_sha256",
    "n integer": "prog:parked:parked.part_count",
    "pl object": PARSED_PAYLOAD,
    "f object": [PARSED_PARK, 3],
    "f array": PARSED_PARK,
    // 8.5.6 (#108 step 3): the carried round and the checkpoint string
    "f.round integer": PARSED_PARK,
    "f.ckpt string": PARSED_PARK,
    "f.rounds array": [PARSED_PARK, 2],
    "x object": [PARSED_PARK, 2],
    "x array": PARSED_PARK,
    "c array": PARSED_PARK,
    "x.round number-literal": PARSED_PARK,
    "f.reason string": PARSED_PARK,
    "y object": PARSED_PARK,
    "x.findings array": PARSED_PARK,
    "f.symbols array": PARSED_PARK,
    "x string-re": PARSED_PARK,
    "r0.new_behaviour boolean": PARSED_PARK,
  },
  formatFiles: {
    "r.ran boolean": "prog:format_files:ran",
    "r.stable boolean": "prog:format_files:stable",
    "r.files array": "prog:format_files:files",
    "r.changed array": "prog:format_files:changed",
    "r.refused array": "prog:format_files:refused",
    // 5.0.4 (ledger 2013)
    "r.purged integer": "prog:format_files:purged",
    "x string": ["prog:format_files:purged_paths[]", 2],
    "r.purged_paths array": "prog:format_files:purged_paths",
    // 5.0.7 (ledger 2020)
    "r.frozen_changed array": "prog:format_files:frozen_changed",
    // 6.2.2 (2107)
    "r.hook_failed boolean": "prog:format_files:hook_failed",
    "r.hook_head string": "prog:format_files:hook_head",
    "r.hook_sha256 string": "prog:format_files:hook_sha256",
    "r.fix_timeout boolean": "prog:format_files:fix_timeout",
    "r.hook_failures array": "prog:format_files:hook_failures",
    "f.length number-literal": "parsed: a [file, id] pair of prog:format_files:hook_failures, typed STRS by strsOf",
    "frozenList array": [PARSED_LOCAL, 3],
  },
  formatFilesPrompt: { "inputs.frozen string": PARSED_LOCAL },
  // 5.0.7 (ledger 2020): the hasher's scripts summary
  scriptsSummaryProblem: { "sum object": "hasher:scripts", "sum array": "!hasher:scripts" },
  digestRetry: {
    "label string-re": PARSED_LOCAL,
    "opts.args array": PARSED_LOCAL,
  },
  digestOnlyMiss: {
    "r object": "parsed: any digest-checked program result (read by relayDigestOk)",
    "r.digest string": "parsed: any digest-checked program result (read by relayDigestOk)",
    "r.digest string-re": "parsed: any digest-checked program result (read by relayDigestOk)",
  },
  // 6.0.0 (2039): a nested program relay's digest
  nestedMiss: {
    "r object": "parsed: any digest-checked program result (read by relayDigestOk)",
    "x object": "parsed: a nested program slot (read by relayDigestOk)",
  },
  purgeBytecode: { "r.purged number": "infra:purged" },
  pathRelayProblem: {
    "pc.tools object": "prog:path_check:tools",
    "pc.tools array": "!prog:path_check:tools",
    "t object": "prog:path_check:tools.*",
    "t array": "!prog:path_check:tools.*",
    "t.path string": "prog:path_check:tools.*.path",
    "t.shim boolean": "prog:path_check:tools.*.shim",
    "pc.path_problems array": "prog:path_check:path_problems",
  },
  pathCheck: { "t.shim boolean": "prog:path_check:tools.*.shim" },
  // 5.0.0 (R2, R3): memory_notes only (yadgar_findings is gone)
  // review of 9824547 (R2): + every code-judge round's advisories into the run result
  collect: { "r.memory_notes array": SP + "memory_notes", "r.advisories array": CJ + "advisories" },
  // 5.0.0 (R3): the coder's optional follow_ups
  followUpsOf: {
    "r.follow_ups array": "role:fleet-coder:follow_ups",
    "x object": "role:fleet-coder:follow_ups[]",
    "x.summary string": "role:fleet-coder:follow_ups[].summary",
    "x.path string": "role:fleet-coder:follow_ups[].path",
  },
  // 5.0.0 (R3): the shared_file the planner and the audit carry
  sharedFileProblem: {
    "r.shared_file object": "role:scope-and-plan:shared_file",
    "r.shared_file array": "!role:scope-and-plan:shared_file",
    "f.sha256 string": "role:scope-and-plan:shared_file.sha256",
  },
  // 8.0.0 (G1): the census relay, digest- and args-checked first; advisory (never a stop)
  gateCensus: {
    // 8.9.20 (#142): the census step's relay (infra:gate-tools:preflight and its retry), no longer preflight's
    "g object": "census:gate_tools",
    "g.matrix object": "prog:gate_tools:matrix",
    "g.matrix[l] object": "parsed: a gate_tools matrix row (PROGRAM_OUT types each row an object), digest-checked first",
    "g.container object": "prog:gate_tools:container",
    "g.container.present boolean": "prog:gate_tools:container.present",
  },
  // 8.9.11 (#125): the census retry's result (null with no result), and an agent's reason for the gate line only
  // 8.9.20 (#142): and the census step's own result
  censusStep: {
    "r0 object": "parsed: the census step's result; a non-object (no result) relays no census",
    "r object": "parsed: the census retry's result; a non-object relays no census",
    // Max ruled: the retry decision reads the relay's shape (a script fact), never its reason text
    "g object": "census:gate_tools",
    "pg object": "census:gate_tools.program",
    "g.digest string-re": "prog:gate_tools:digest",
  },
  agentReason: {
    "r object": "parsed: the census step or census retry result; a non-object gives no reason",
    "r.reason string": "parsed: an agent's reason (census:reason, the retry's reason), log text only; a non-string gives no reason",
  },
  // 8.9.7 (#110): the census python coverage tier for cover_diff's 7th arg (state.gateTools is set by gateCensus only)
  censusCoverTier: {
    "row object": "prog:gate_tools:matrix.*",
    "row.coverage string": "prog:gate_tools:matrix.*.coverage",
  },
  // 8.0.0 (G1, ADR-1316): a gate program's findings and the judge's rulings; a non-list or an unnamed ruling counts as none
  unruled: {
    "findings array": "parsed: a gate program's findings (digest-checked by runGate), or none",
    "rulings array": "parsed: the code judge's rulings list; any other value rules nothing",
    "x.id string": "parsed: a ruling's id; a non-string rules nothing",
    "x.reason string": "parsed: a ruling's reason; a non-string or blank reason rules nothing",
  },
  // 8.0.0 (G3): the sealed held-out object (the plan ref, or the digest-checked held_out relay)
  heldOutProblem: {
    "pc array": "parsed: the sealed or relayed per_criterion; an array is refused",
    "v integer": "parsed: a per_criterion count; a non-integer is refused",
    "h.sha256 string-re": "parsed: the sealed or relayed sha256; a non-hex value is refused",
    // 8.0.0 (G4): a non-string (an array of one hex string) would pass the RE test by coercion
    "h.sha256 string": "parsed: the sealed or relayed sha256; a non-string is refused",
  },
  // 8.0.0 (G3): the planner's top-level held-out list (absent or empty: no write step)
  heldOutWrite: { "ex array": SP + "held_out_examples" },
  // 8.0.0 (G2): the code judge's exemptions; a non-list (or an item with non-list lines) exempts nothing
  gateLeft: {
    "ex array": CJ + "exemptions",
    "e.lines array": CJ + "exemptions[].lines",
  },
  // 8.0.0 (G5): the code judge's mutant rulings; a non-list rules nothing
  mutantsLeft: { "rul array": CJ + "mutant_rulings" },
  // 8.10.6 (#185 items 3, 7): the same rulings, for the augmented mutants
  augEquivalent: { "rul array": CJ + "mutant_rulings", "v.site string": "prog:mutants:survived[].site" },
  // 8.10.6 (#182): the hasher's rc_none (a freeze, or a resume's frozen maps)
  pytestPinOf: { "h.rc_none boolean": "hasher:rc_none" },
  preflightStep: { "pre.ledger_tools array": "preflight:ledger_tools", "pre.ledger_tools string": "parsed: a census that is not a list (off schema), shown in the gate line only", "x string": ["preflight:ledger_tools[]", 2], "sj object": "preflight:session_project", "sj.project string": "prog:session_project:project" },
  // 5.0.9 (ledger 2032)
  // 7.0.0 review F5: a case-insensitive project key compare (typeof-guarded)
  sameProject: { "a string": "parsed: a project key, typeof-checked here", "b string": "parsed: a project key, typeof-checked here" },
  yaadgaarScope: { "named string": "parsed: a yaadgaar answer's project (intake:brief.sources[].project or a yaadgaar-read results[].project), any JSON value" },
  ledgerAdapter: {
    "sources array": "parsed: a cleanBrief source list (intake:brief.sources or the sealed plan ref)",
    "tools array": "parsed: state.ledgerTools (LEDGER_TOOLS filtered by preflight:ledger_tools)",
  },
  jsType: { "v array": "parsed: the drift check's own type helper" },
  typeMatches: { "v integer": "parsed: the drift check's own type helper" },
  hasher: {
    "h[m] object": "hasher:hashes.files",
    // 5.0.2 (ledger 2006): the digest is read by relayDigestOk
    // 5.0.7 (ledger 2020): every map's summary (5.0.5: the ignored one)
    "g.count integer": "hasher:hashes.files.count",
    "g.sha256 string-re": "hasher:hashes.files.sha256",
    "g.file string": "hasher:hashes.files.file",
    "g.settings string": "hasher:hashes.ignored.settings",
    "g.inline object": "hasher:hashes.git.inline",
    "g.inline[k] string": "hasher:hashes.git.inline.*",
    // 9.0.10 (#21): another run's refs as one summary
    "fr.count integer": "hasher:foreign_refs.count",
    "fr.sha256 string-re": "hasher:foreign_refs.sha256",
    "fr.sample array": "hasher:foreign_refs.sample",
    "n string": "hasher:foreign_refs.sample[]",
    // review S2: the relay-cap marker in a failed hasher's reason
    "r.reason string": "hasher:reason",
  },
  expandKeys: {
    "r.total integer": "prog:hash_diff:total",
    "r.total number-literal": "prog:hash_diff:total",
    "r.changed array": "prog:hash_diff:changed",
    "w array": "prog:hash_diff:changed[]",
    "w.length number-literal": "parsed: a hash_diff row (prog:hash_diff:changed[], typed array of strings)",
    "w[1] string": "parsed: a hash_diff row (prog:hash_diff:changed[], typed array of strings)",
    "r.error string": "prog:hash_diff:error",
    // 7.4.0 (#22)
    "r.allowed array": "prog:hash_diff:allowed",
    "r.allowed_changed integer": "prog:hash_diff:allowed_changed",
    "r.allowed_changed number-literal": "prog:hash_diff:allowed_changed",
  },
  // 5.0.6 (ledger 2019): the bytes the build-dir teardown freed (its log line)
  buildTeardown: { "r.bytes integer": "prog:build_dir:bytes" },
  cleanRepo: { "r string": "intake:brief.repo" },
  // 5.0.0 (R1): the role_file every role result carries (roleTableProblem and rolesFromRef are gone)
  roleFileProblem: {
    "r object": "role:scope-and-plan:",
    "r.role_file object": "role:scope-and-plan:role_file",
    "r.role_file array": "!role:scope-and-plan:role_file",
    "f.sha256 string": "role:scope-and-plan:role_file.sha256",
  },
  // 5.0.8 (ledger 2030)
  ghPick: { "x.push boolean": ["prog:gh_identity:repos.*.tried[].push", 2], "t.push boolean": "prog:gh_identity:repos.*.tried[].push" },
  ghNoPush: { "x.push boolean": "prog:gh_identity:repos.*.tried[].push" },
  ghCheckProblem: {
    "gc object": "parsed: a gh_identity relay (the workspace gh_check or a gh-identity step's result), typed by PROGRAM_OUT",
    "gc.repos object": "prog:gh_identity:repos",
    "gc.repos array": "!prog:gh_identity:repos",
    "e.tried array": "prog:gh_identity:repos.*.tried",
    "tr[0].push boolean": "prog:gh_identity:repos.*.tried[].push",
  },
  workspaceStep: { "uc object": "infra:remote_url_check", "uc.url string": ["prog:remote_url:url", 2], "ws.remote_host string": "infra:remote_host", "ws.fast_forwarded boolean": "infra:fast_forwarded" },
  briefProblem: {
    "b object": "intake:brief",
    "b.title string": "intake:brief.title",
    "b.sources array": "intake:brief.sources",
    "src.ref string": "intake:brief.sources[].ref",
    "b.plan_path string": "intake:brief.plan_path",
  },
  // 7.0.0 (yaadgaar #699): ledgerFor is gone; the legacy-source check tests the project prefix itself
  ledgerProblem: { "project string": PARSED_ARGS, "project string-re": PARSED_ARGS },
  // 5.0.0 (R2, review of 88eb9b0): intake's all-absent stop
  noLedgerStop: { "t object": "intake:tried[]", "it.tried array": "intake:tried" },
  intakeHaltReason: {
    "it.reason string": "intake:reason",
    "t object": "intake:tried[]",
    "it.tried array": "intake:tried",
    "v string": "intake:tried[].ledger",
    "t.project string": "intake:tried[].project",
    "t.error string": "intake:tried[].error",
  },
  yaadgaarProjectProblem: { "sources array": "intake:brief.sources", "s.project string": "intake:brief.sources[].project" },

  yaadgaarIdProblem: {
    "t.call string": "intake:tried[].call",
    "tried array": "intake:tried",
    "s.id string": "intake:brief.sources[].id",
    "s.id string-re": "intake:brief.sources[].id",
  },
  cleanBrief: {
    "b.description string": "intake:brief.description",
    "src.url string": "intake:brief.sources[].url",
    "src.body string": "intake:brief.sources[].body",
    "src.id string": "intake:brief.sources[].id",
  },
  confusableCp: { "c number-literal": [PARSED_LOCAL, 2] },
  confusableIn: { "v string": "parsed: walks any plan text value", "v array": "parsed: walks any plan text value", "v object": "parsed: walks any plan text value" },
  screenCheckCmds: { "o.check_cmd string": OB + ".check_cmd" },
  scriptPathsOf: { "o.check_cmd string": OB + ".check_cmd" },
  checkScripts: { "r.checks object": "prog:script_check:checks", "o.check_cmd string": OB + ".check_cmd", "c.ok boolean": "prog:script_check:checks.*.ok" },
  planPathProblem: { "s string-re": "parsed: a path the caller type-checked" },
  roundSuffix: { "n number-literal": [PARSED_LOCAL, 2] },
  roundSnapshot: {
    "plan.criteria array": SP + "criteria",
    "plan.new_behaviour boolean": SP + "new_behaviour",
    "c object": SP + "criteria[]",
    "c array": "!" + SP + "criteria[]",
  },
  relaxedReasons: {
    "r0 object": PARSED_ROUND,
    "r0 array": PARSED_ROUND,
    "r0.criteria array": PARSED_ROUND,
    "r0.new_behaviour boolean": PARSED_ROUND,
    "now.new_behaviour boolean": PARSED_ROUND,
    "f.criterion string": PARSED_ROUND,
    "prior.findings array": PARSED_ROUND,
    "c0 object": PARSED_ROUND,
  },
  // 8.5.5: only a script producer sets human_only (the plan-audit findings lose the key before this read)
  // 8.8.0 (#108 step 5): only an identifier-shaped name reaches the judgment options
  J_SYMS: { "x string-re": "parsed: a symbol the script holds (changed_symbols or a caller part), named in the options text only" },
  // 8.8.0 (review of #115): S2, a class code is a script literal; a non-string or a prototype key is safety
  stop: { "cls string": "parsed: a class code literal of the call site (typeof-checked, own key of STOP_CLASS)" },
  // B1: gh is the literal true of the rulesetSurface caller; err is a program's error string, anchored
  hookReadStop: {
    "gh boolean": "parsed: the literal true of the rulesetSurface caller (=== true)",
    "err string-re": "prog:ruleset_surface:error",
  },
  planFindingsStop: {
    "f.human_only boolean": PARSED_LOCAL,
    "x string": "parsed: a finding's symbol or criterion, named in the options text only",
    // PR #110 review M3: only an identifier-shaped name reaches the options
    "x string-re": ["parsed: a finding's symbol or criterion, named in the options text only", 2],
  },
  // PR #110 review M3: the criterion id regex is a named constant now (the id is String() of the agent value)
  normCriteria: { "id string-re": PARSED_LOCAL },
  replanWithFindings: {
    "e object": SP + "changed_symbols[]",
    "rawMap array": SP + "changed_symbols",
    "e array": "!" + SP + "changed_symbols[]",
    "prior.symbols array": PARSED_ROUND,
    "x string": PARSED_ROUND,
    "x string-re": PARSED_ROUND,
    "prior.findings array": PARSED_ROUND,
    "prior.criteria_by_round array": PARSED_ROUND,
  },
  // 8.3.0 (#100)
  keptSymbols: {
    "plan.allowed_additions.symbols array": SP + "allowed_additions.symbols",
    "e string": "~" + SP + "allowed_additions.symbols[]",
    "p string-re": PARSED_TOKEN,
    "f object": PARSED_ROUND,
    "prior.findings array": PARSED_ROUND,
    "f.round number": PARSED_ROUND,
    "t string": PARSED_ROUND,
    "prior.symbols array": PARSED_ROUND,
    "prior.changed_symbols array": PARSED_ROUND,
  },
  occurrenceKey: { "at string": SP + "changed_symbols[].occurrences[].at" },
  changedSymbolFindings: {
    "e object": SP + "changed_symbols[]",
    "e array": "!" + SP + "changed_symbols[]",
    "sym string": SP + "changed_symbols[].symbol",
    "sym string-re": SP + "changed_symbols[].symbol",
    "e.occurrences array": SP + "changed_symbols[].occurrences",
    "o object": SP + "changed_symbols[].occurrences[]",
    "o.criterion string": SP + "changed_symbols[].occurrences[].criterion",
    "o.dont_care string": SP + "changed_symbols[].occurrences[].dont_care",
  },
  // 8.9.14 (yaadgaar #119): the run's runtime-doc list, built and checked by runtimeDocsStep
  docOrLockFile: { "b string-re": [PARSED_TOKEN, 2], "rd array": "parsed: the run's runtime-doc list (runtimeDocsStep)" },
  // the repo's .fleet-runtime-docs.json globs at origin: these checks ARE the refusal of a wrong list
  runtimeDocsProblem: {
    "rd array": "parsed: the repo's runtime-doc file (runtime_docs docs)",
    "g string": "parsed: the repo's runtime-doc file (runtime_docs docs[])",
    "g string-re": "parsed: the repo's runtime-doc file (runtime_docs docs[])",
  },
  rdSeg: { "parts.length number-literal": PARSED_LOCAL },
  // review of 3d945e5 (4): and the config cap
  runtimeDocsStep: { "t object": "infra:runtime_docs", "cfg array": ["prog:runtime_docs:docs", 2] },
  // 6.1.0 review: an npm:<name> entry of hookSurface's make_paths (the script maps a missing one to null)
  testCmdRuns: {
    "np array": "parsed: hookSurface make_paths, rebuilt by the script from prog:hook_surface:make_paths",
    // 7.4.0 (#29 N5, N4): a sh:<path> entry (null when unread); the jest setup basename of a path
    "sp array": "parsed: hookSurface make_paths, rebuilt by the script from prog:hook_surface:make_paths",
    // 8.0.0 (#71 G5, G1): a py:<path> entry (null when unread); the npm branch also tests the jest setup basename
    "pp array": "parsed: hookSurface make_paths, rebuilt by the script from prog:hook_surface:make_paths",
    "b string-re": [PARSED_TOKEN, 2],
  },
  // 7.4.0 (#29 N5): the R4 read of a check script's sh:<path> entry; 8.0.0 (#71 G5): and its py:<path> entry
  cmdRuns: {
    "makePaths[st] array": "parsed: hookSurface make_paths, rebuilt by the script from prog:hook_surface:make_paths",
    "makePaths[pt] array": "parsed: hookSurface make_paths, rebuilt by the script from prog:hook_surface:make_paths",
  },
  // 6.1.0: the grep's checks moved from callerCheck to callerGrep
  callerGrep: {
    // 8.9.14 (yaadgaar #119): the run's runtime-doc list, built and checked by runtimeDocsStep
    "rd array": "parsed: the run's runtime-doc list (runtimeDocsStep)",
    "occ object": "prog:callers:occurrences",
    "occ array": "!prog:callers:occurrences",
    "r.capped array": "prog:callers:capped",
    "x string": "prog:callers:occurrences.*[]",
    "occ[n] array": "prog:callers:occurrences.*",
    // 6.3.0 (ADR-1238): the batches merge
    "r.auto_dont_care object": "prog:callers:auto_dont_care",
    "r.auto_dont_care array": "!prog:callers:auto_dont_care",
    // review M1: a batch over the relay cap splits until one symbol is left
    "part.length number-literal": PARSED_LOCAL,
    // 7.2.0 (L2178): the plan's map or the sealed paths, compared by hash on the disk path
    "expected object": PARSED_LOCAL,
  },
  // 7.2.0 (L2178): the on-disk handoff
  isStrList: { "v string": "parsed: a relayed list the caller check types here (prog:callers:capped, doctest_md, hits.*)", "x array": "parsed: a relayed list the caller check types here (prog:callers:capped, doctest_md, hits.*)" },
  callerMerge: { "doctest array": "prog:callers:doctest_md" },
  callerDisk: {
    "part.length number-literal": PARSED_LOCAL,
    "r.file string": "prog:callers:file",
    "r.symbols object": "prog:callers:symbols",
    "r.symbols array": "!prog:callers:symbols",
    "e object": "prog:callers:symbols.*",
    "x integer": "prog:callers:symbols.*.count",
    "x string": "prog:callers:symbols.*.sha256",
    // 8.9.5 (yaadgaar #112): the code hashes
    "x string-re": "prog:callers:symbols.*.code_paths_sha256",
    "disk.expected[s] array": PARSED_LOCAL,
  },
  callerReadParts: { "pg object": "prog:callers:page", "hits object": "prog:callers:hits", "hits array": "!prog:callers:hits" },
  unattendedOn: { "p.caps.unattended boolean": "prog:policy:caps.unattended", "input.unattended boolean": PARSED_ARGS },
  callerCheck: {
    "x string": "prog:callers:occurrences.*[]",
    "r.doctest_md array": "prog:callers:doctest_md",
    "r.auto_dont_care object": "prog:callers:auto_dont_care",
    "r.auto_dont_care array": "!prog:callers:auto_dont_care",
    "adc[n] array": "prog:callers:auto_dont_care.*",
    "h string": ["prog:callers:auto_dont_care.*[]", 2],
  },
  buildCallerFindings: { "d.end number": "prog:changed_defs:defs[].end", "d.name string-re": "prog:changed_defs:defs[].name" },
  // 9.0.29 (#273): the src_new entries a whole allowed_additions.symbols entry names
  srcNewCleared: {
    "allowed array": SP + "allowed_additions.symbols",
    "e string": "~" + SP + "allowed_additions.symbols[]",
    "e string-re": "~" + SP + "allowed_additions.symbols[]",
    "relayed.src_new array": "prog:changed_defs:src_new",
  },
  buildCallerCheck: {
    "r.defs array": "prog:changed_defs:defs",
    "x string": "prog:changed_defs:excluded[]",
    // 9.0.11 (#118): each path list inline or page 0 (strList), then relayPaged
    "v array": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it",
    "d.name string": "prog:changed_defs:defs[].name",
    "d.at string": "prog:changed_defs:defs[].at",
    "d.end number": "prog:changed_defs:defs[].end",
    "r.src_new array": "prog:changed_defs:src_new",
    "n.name string": "prog:changed_defs:src_new[].name",
    "n.at string": "prog:changed_defs:src_new[].at",
    "r.digest string": "prog:changed_defs:digest",
  },
  hookSurface: { "r.surface array": "prog:hook_surface:surface" },
  // 6.0.0 (ledger 2041)
  // 8.0.0 (#62 B2): the gh args of rulesetSurface and prConvention, built once for the surfaces step
  ghArgs: { "slug string-re": PARSED_LOCAL },
  rulesetSurface: {
    "r.surface array": "prog:ruleset_surface:surface",
    "r.sources array": "prog:ruleset_surface:sources",
    "r.read array": "prog:ruleset_surface:read",
    "r.unreadable array": "prog:ruleset_surface:unreadable",
    // #95
    "r.checks array": "prog:ruleset_surface:checks",
    "c object": "prog:ruleset_surface:checks[]",
    "x string": PARSED_TOKEN,
  },
  // #94: a sentence the script split from the brief
  unsupportedRequired: { "x string-re": [PARSED_TOKEN, 2] },
  // 8.5.2 (#107): a quoted span the script cut from one of those sentences
  quotedReq: { "q string-re": PARSED_TOKEN },
  sealedRs: { "x object": PARSED_REF, "x[k] array": PARSED_REF },
  // 6.0.0 (ledger 2042)
  prConvention: {
    "t.types array": "prog:pr_convention:title.types",
    "r.source array": "prog:pr_convention:source",
    "r.unreadable array": "prog:pr_convention:unreadable",
    "r.body.required_sections array": "prog:pr_convention:body.required_sections",
  },
  subjectsOf: { "c.types array": PARSED_REF },
  isHookPath: { "p string-re": PARSED_LOCAL },
  planScopePaths: {
    // review of #135 (N1): every test_files entry is read as String(x), as normCriteria keeps it (no typed read)
    "c.test_files array": SP + "criteria[].test_files",
    "pf.changed_symbols array": SP + "changed_symbols",
    "e.occurrences array": SP + "changed_symbols[].occurrences",
    "o.at string": SP + "changed_symbols[].occurrences[].at",
  },
  makeTargets: { "o.check_cmd string": OB + ".check_cmd" },
  planScopeFiles: {
    "pf.allowed_additions.files array": SP + "allowed_additions.files",
    "f string": [SP + "allowed_additions.files[]", 2],
    "o.files array": OB + ".files",
  },
  afterRounds: { "n number-literal": PARSED_LOCAL },
  // 8.0.1 (#76): the run lock claim relay
  lockClaim: {
    "r.claimed boolean": ["prog:parked:claimed", 2],
    // 9.0.7 (yaadgaar #126 car 7): the claimed lock's started, for the wall time
    "r.claimed_at string": "prog:parked:claimed_at",
  },
  // 8.9.0 (#108 step 6): the engine re-run marker relay
  // 8.9.3 (#117 i)
  lateDecided: {
    "b integer": "parsed: state.bodyDecided, a script count (or the run-state's checked body_decided)",
  },
  rerunGuard: {
    "r.marked boolean": ["prog:parked:marked", 2],
  },
  planAndAudit: {
    // 8.9.19 review of #135 (N1): a non-string allowed_additions.files entry is checked as its string
    "plan.allowed_additions.files array": SP + "allowed_additions.files",
    "f string": SP + "allowed_additions.files[]",
    // PR #110 review B1: the command allowlists run before any re-plan return
    "plan.test_cmd object": SP + "test_cmd",
    "plan.test_cmd.command string": SP + "test_cmd.command",
    // 6.0.0 (ledger 2042): the component fallback, a slug of the remote name
    "fb string-re": PARSED_LOCAL,
    // release review of #48: an approving audit's advisory findings go to the gate log
    "f.finding string": ["role:plan-audit:routed_findings[].finding", 2],
    "plan.plan_path string": SP + "plan_path",
    // 7.3.0 (#33)
    "plan.merge_after string": SP + "merge_after",
    // 7.4.0 (#60 step 3): the plan-mode sweep trigger, the gate path test and the unmeasured-unit stop
    "plan.touches_gate boolean": [SP + "touches_gate", 2],
    "p string-re": PARSED_LOCAL,
    "u.shipped_refuses boolean": "role:gate-change-nonweakening-sweep:units[].shipped_refuses",
    "u.new_refuses boolean": "role:gate-change-nonweakening-sweep:units[].new_refuses",
    "u object": "role:gate-change-nonweakening-sweep:units[]",
    // 7.4.0 review B-M3: a sweep with no units array is a warning
    "sw.units array": ["role:gate-change-nonweakening-sweep:units", 2],
    "plan.criteria array": SP + "criteria",
    "x string": SP + "plan_diff[]",
    "plan.plan_diff array": SP + "plan_diff",
    "plan.tldr string": SP + "tldr",
    "plan.changed_symbols array": SP + "changed_symbols",
    "plan.est_diff_lines number": SP + "est_diff_lines",
    "plan.new_behaviour boolean": SP + "new_behaviour",
    "fmt.changed_paths array": "infra:changed_paths",
    // 7.3.0 (#9): the plan-mode format_files relay (digest-checked)
    "ff.hook_failures array": "prog:format_files:hook_failures",
    // 8.5.5 (#108 step 2): the early DSN check in the plan surfaces step
    "ed.holds boolean": "prog:plan_dsn:holds",
    "ed.lines array": "prog:plan_dsn:lines",
    // 5.0.3 (ledger 2010)
    "dc.holds boolean": "prog:plan_dsn:holds",
    "dc.lines array": "prog:plan_dsn:lines",
    // 8.0.1 (#76): the doc the audit reads
    "dc.plan_sha256 string-re": "prog:plan_dsn:plan_sha256",
    "plan.fleet_estimate object": SP + "fleet_estimate",
    "est.criteria number": SP + "fleet_estimate.criteria",
    "est.agents number": SP + "fleet_estimate.agents",
    // 9.0.27 (#264 N8): also the probe's agents per code round
    "est.rounds number": [SP + "fleet_estimate.rounds", 2],
  },
  isShortPath: { "pf.est_diff_lines number": SP + "est_diff_lines", "pf.new_behaviour boolean": SP + "new_behaviour" },
  commitPlanAndRef: {
    "stagedSha string": "prog:plan_hash:plan_sha256",
    "stagedSha string-re": "prog:plan_hash:plan_sha256",
    // 6.0.0 (ledger 2042): the dangling plan commit
    "r.plan_commit string": "prog:plan_ref_write:plan_commit",
    "r.tag_sha string": "prog:plan_ref_write:tag_sha",
    "r.plan_commit string-re": "prog:plan_ref_write:plan_commit",
    "r.tag_sha string-re": "prog:plan_ref_write:tag_sha",
    "r.dirty array": "prog:plan_ref_write:dirty",
    "r.reused boolean": "infra:reused",
    // 7.3.0 (#9): parked.py retire
    "rt.moved boolean": "prog:parked:moved",
  },
  // 8.10.21 (review of #178): a digest-retry key pick only; odForces reads the typed count
  slotKeyId: { "x.args array": "parsed: a guard (the caller checks the plan_hash args and digest)" },
  odForces: { "sec.open_decisions_count number-literal": "prog:plan_hash:open_decisions_count" },
  // 9.0.23 (yaadgaar #265): the sealed sections (plan_hash) and the sealed obligations
  versionBumpOnly: {
    "sec.open_decisions_count number-literal": "prog:plan_hash:open_decisions_count",
    "sec.open_decisions string": "prog:plan_hash:open_decisions",
    "sec.truncated boolean": "prog:plan_hash:truncated",
    "obligations array": SP + "repo_obligations",
    "sec.open_decisions_mention boolean": "prog:plan_hash:open_decisions_mention",
    "sec.open_decisions_headings number-literal": "prog:plan_hash:open_decisions_headings",
    "sec.version_bump_only_eligible boolean": "prog:plan_hash:version_bump_only_eligible",
    "o object": OB,
    "vbs.length number-literal": PARSED_LOCAL,
    "vbs[0].instruction string": OB + ".instruction",
  },
  // 8.10.21 (yaadgaar #207, ADR-1761): plan_hash.py sections mode (k: open_decisions, then non_goals, both STR_OR_NULL)
  planSectionsProblem: {
    "n integer": "prog:plan_hash:open_decisions_count",
    // k: open_decisions, then non_goals; 9.0.23: version_bump_from, then version_bump_to (STR_OR_NULL)
    "ph[k] string": ["prog:plan_hash:open_decisions", 2],
    "ph.truncated boolean": "prog:plan_hash:truncated",
    "ph.open_decisions_mention boolean": "prog:plan_hash:open_decisions_mention",
    "ph.open_decisions_headings integer": "prog:plan_hash:open_decisions_headings",
    "ph.version_bump_only_eligible boolean": "prog:plan_hash:version_bump_only_eligible",
  },
  // 7.3.0 (#47a): the shared rewrite loop; a program's exit-3 list (it only picks chunks to write again)
  chunkRounds: { "r.bad_chunks array": "infra:bad_chunks", "i integer": "infra:bad_chunks[]" },
  // 7.3.0 (#67, #59)
  relayModel: { "label string-re": ["parsed: the script's own step label", 3] },
  // 7.3.0 car 2 (Max: "Exempt writers"): the script's own flag
  tailWriter: { "state.tailWriters boolean": "parsed: the script's own flag (saveState sets it from the PR state)" },
  // 7.3.0 (#47, #42): the shared part reader (a part only picks what to read again; the whole-payload sha256 decides)
  partReader: {
    "c string": "prog:plan_ref:chunks[]",
    "r.chunks array": "prog:plan_ref:chunks",
    "p object": "prog:plan_ref:part",
    "p.sha256 string": "prog:plan_ref:part.sha256",
    "p0.part.count integer": "prog:plan_ref:part.count",
    // F2: the part count partOk checks the lengths against (the caller's, else the relay's own)
    "n integer": "prog:plan_ref:part.count",
  },
  verifyPlanCommit: {
    "pf.head string": "prog:plan_files:head",
    "pf.files array": "prog:plan_files:files",
    "pf.head string-re": "prog:plan_files:head",
    "pf.dsn_paths array": "prog:plan_files:dsn_paths",
    "ph.plan_sha256 string": "prog:plan_hash:plan_sha256",
    "ph.plan_sha256 string-re": "prog:plan_hash:plan_sha256",
    "pr.refs array": "prog:plan_ref:refs",
    "files.length number-literal": PARSED_LOCAL,
  },
  // 6.3.0 (security review): the plan ref's policy seal; this check IS its refusal (pre_freeze_hooks follows the current file)
  sealedPolicyProblem: {
    "p object": PARSED_REF,
    "p array": PARSED_REF,
    "p.profile string": PARSED_REF,
    "c object": PARSED_REF,
    "c array": PARSED_REF,
    "c[k] boolean": PARSED_REF,
    "c.ci_watch_minutes integer": PARSED_REF,
    "c.unattended boolean": PARSED_REF,
  },
  // 8.9.2 (#118 review): the script flag of the attended relaxed refusal
  autoFailResult: { "g.relaxedAsk boolean": PARSED_LOCAL },
  stricterPolicy: { "b[k] boolean": "parsed: the policyStep result (policy.py caps or the run-state seal)", "s[k] boolean": PARSED_REF, "s.ci_watch_minutes integer": PARSED_REF },
  makePlanRef: { "f.project string": PARSED_ARGS, "f.policy object": "parsed: the policyStep result (digest-checked policy.py)", "f.relaxed array": "parsed: the plan run's own relaxed list (relaxedReasons, script-built)" },
  preflightRecordProblem: {
    "p object": PARSED_REF,
    "p array": PARSED_REF,
    "p.fleet_version string": PARSED_REF,
    // 5.0.0 (R1): {fleet_version, role_sha256}; a 4.x record's maps are not read
    "p.role_sha256 object": PARSED_REF,
    "p.role_sha256 array": PARSED_REF,
  },
  isPlanCommit: {
    "c.files array": "prog:branch_scan:commits[].files",
    "e.sha256 string": "prog:branch_scan:refs[].sha256",
    "e.sha256 string-re": "prog:branch_scan:refs[].sha256",
    "e.plan_path string": "prog:branch_scan:refs[].plan_path",
    "e.ref_ok boolean": "prog:branch_scan:refs[].ref_ok",
    "files.length number-literal": PARSED_LOCAL,
  },
  validRemoteUrl: { "u string": "prog:remote_url:url" },
  fencePathProblem: { "q string-re": PARSED_LOCAL },
  scopeProblems: { "f string": [SP + "allowed_additions.files[]", 2], "aa.files array": SP + "allowed_additions.files" },
  hookIdProblems: { "cfg.present boolean": "prog:precommit_ids:present", "cfg.ids array": "prog:precommit_ids:ids" },
  intentProblems: {
    "d.allowed_by string": IJ + "deviations[].allowed_by",
    "d.fails_closed boolean": IJ + "deviations[].fails_closed",
    "r.coverage.covered boolean": IJ + "coverage.covered",
    "cl object": IJ + "classification",
    "cl array": "!" + IJ + "classification",
    "cl.quote string": IJ + "classification.quote",
    // 7.3.0 review (M3)
    "r.bookkept array": IJ + "bookkept",
  },
  autoGates: {
    "r.deviations array": IJ + "deviations",
    "r.classification object": IJ + "classification",
    // 6.3.0 (ADR-1239): a relaxed item's deviation
    "d.allowed_by string": IJ + "deviations[].allowed_by",
    "d.fails_closed boolean": IJ + "deviations[].fails_closed",
  },
  defaultBlockers: { "pf.new_behaviour boolean": SP + "new_behaviour", "raw string-re": PARSED_ARGS },
  // 8.5.0 (#105): the relay check of an intake answer (the schema's relay object) and the launch args
  relayDecision: {
    "r object": "intake:relay",
    "r array": "parsed: the relay object; an array is refused here",
    "r.text string": "intake:relay.text",
    "input.unattended boolean": [PARSED_ARGS, 2],
  },
  // PR #105 review R1: the rulings re-read checks the RELAUNCH_REASON prefix first, as plan mode does
  rereadBrief: { "it.reason string": "intake:reason" },
  planMode: {
    // 6.3.0 (ADR-1239); 8.5.2 (#107): + --auto goes on past an unsupported required gate
    "input.unattended boolean": [PARSED_ARGS, 2],
    "size number-literal": PARSED_LOCAL,
    // 6.3.0: the sealed plan ref a branch with build commits resumes with
    "e.ref_ok boolean": "prog:branch_scan:refs[].ref_ok",
    "input.input string": PARSED_ARGS,
    // 5.0.0 (R2): + the no-ledger stop before intake
    "raw string-re": [PARSED_ARGS, 2],
    "scan.commits array": "prog:branch_scan:commits",
    // 6.0.0 (ledger 2042)
    "scan.head string": "prog:branch_scan:head",
    "scan.head string-re": "prog:branch_scan:head",
    "scan.refs array": "prog:branch_scan:refs",
    "tip integer": "prog:branch_scan:plan_tip_time",
    // 5.0.2 (ledger 2004): the park program's relay
    "pr object": "infra:park",
    "pr.clean boolean": ["prog:parked:clean", 2],
    "pr.dirty array": "prog:parked:dirty",
    // 6.0.0 (2040): intake's relaunch reason code (7.0.0: the body-page reason code is retired)
    "it.reason string": "intake:reason",
  },
  tinyRefProblem: {
    "t object": PARSED_ARGS,
    "t.branch string": PARSED_ARGS,
    "t.branch string-re": PARSED_ARGS,
    "t.plan_commit string": PARSED_ARGS,
    "t.plan_commit string-re": PARSED_ARGS,
    "t.plan_ref string": PARSED_ARGS,
    "t.ref_sha256 string": PARSED_ARGS,
    "t.ref_sha256 string-re": PARSED_ARGS,
  },
  planRefProblem: {
    "r object": PARSED_REF,
    "r.seal string": PARSED_REF,
    "r[k] string": PARSED_REF,
    "r.plan_sha256 string-re": PARSED_REF,
    "r.criteria array": PARSED_REF,
    "r.history object": PARSED_REF,
    "r.project string": PARSED_REF,
    // 8.9.2 (#116 a): the sealed relaxed list
    "r.relaxed array": PARSED_REF,
    "x string": "parsed: an entry of the sealed ref's relaxed list (checked as an array first)",
    // 9.0.4 (yaadgaar #126 car 5): a re-plan's history.loop names the superseded ref (loopProblem checks the rest)
    "hl.plan_ref_sha string-re": PARSED_REF,
  },
  // 9.0.4 (yaadgaar #126 car 5): the loop codec reads a record from the run-state, the plan checkpoint or a sealed
  // ref's history (each digest- or sha-checked first); every read is the codec's own key, type and range check
  // 9.0.8 (yaadgaar #126 car 8, round 3 of #205): a repair's sealed history.repaired (the ref's sha256 checked first)
  repairedProblem: {
    "x object": PARSED_REF,
    "x array": PARSED_REF,
    "x.options array": PARSED_REF,
    "v string": PARSED_REF,
  },
  loopProblem: {
    "o object": PARSED_LOOP,
    "o array": PARSED_LOOP,
    "x.v number-literal": PARSED_LOOP,
    "n integer": PARSED_LOOP,
    // 9.0.6 (yaadgaar #126 car 6): seen, the round fingerprints: each list and entry, its round and its 16-hex values
    "v string": PARSED_LOOP,
    "l array": [PARSED_LOOP, 2],
    "y array": PARSED_LOOP,
    "y.length number-literal": PARSED_LOOP,
    "y[0] integer": PARSED_LOOP,
  },
  // 9.0.6 (car 6): the fingerprint a site passes: a findingsFp value (planFindingsStop's) or a findings list
  edge: { "fp.findings string": "parsed: a site's own argument to edge(), never relayed (a findingsFp value or a findings list)" },
  // 5.0.0 (R1): buildMode no longer reads fresh_preflight (main still type-checks it)
  buildMode: { "input.plan_ref object": PARSED_ARGS, "input.freeze_digest string": PARSED_ARGS },
  // 6.0.0 (ledger 2044): the token counter reads the runtime's budget; the wall time comes from policy.py
  tokOn: { "budget object": "parsed: the runtime's budget global", "budget.spent function": "parsed: the runtime's budget global" },
  policyStep: { "r.now integer": "prog:policy:now" },
  // 6.2.2 (2107, ADR-1237): the sealed policy's pre_freeze_hooks (policy.py caps, or the run-state seal)
  // 6.2.2 (2107): every caller passes a field typed STRS in PROGRAM_OUT
  strsOf: { "v array": "parsed: a helper; each caller's field is typed STRS in PROGRAM_OUT", "s string": "parsed: a helper; each caller's field is typed STRS in PROGRAM_OUT" },
  preFreezeHooks: { "v array": "parsed: state.policy, the sealed policy (policy.py caps or the run-state)", "x string": "parsed: state.policy, the sealed policy (policy.py caps or the run-state)" },
  // 6.0.0 security review (S6): the CI write-back line reads the script's own CI record
  ciLine: {
    "c.auto_merge_enabled boolean": "parsed: state.ci, the script's own CI record",
    "c.merged boolean": ["parsed: state.ci, the script's own CI record", 2],
    "c.merge_sha string": "parsed: state.ci, the script's own CI record (merge_sha checked as 40 hex)",
    "counts array": "parsed: state.ciCounts, bucket counts the script computed",
    "x integer": "parsed: a count or fix_rounds the script computed",
  },
  // 8.7.0: and the null retry's TAIL_RE count; 8.9.5 (yaadgaar #112): AUTO_READ_RE is gone (no auto reads)
  // 9.0.11 (#118): + PAGE_RE, the page reads outside the cap
  dispatch: { "label string-re": ["parsed: the script's own step label", 4] },
  readRetry: { "label string-re": "parsed: the script's own step label" },
  listOr0: { "v array": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it", "v object": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it" },
  relayPaged: {
    "v array": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it",
    "v object": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it",
    "v.count integer": "parsed: page 0 of a path list (PATHS count), under the program digest",
    "v.pages integer": "parsed: page 0 of a path list (PATHS pages), under the program digest",
    "v.sha256 string-re": "parsed: page 0 of a path list (PATHS sha256), under the program digest",
    "r.text string": "parsed: the page relay (PAGE_SCHEMA text; hasher:page digest-checked)",
    "xs array": "parsed: JSON.parse of the joined pages (checked against page 0's sha256)",
    "x string": "parsed: an entry of the joined pages",
  },
  callRole: { "label string-re": "parsed: the script's own step label" },
  // 9.0.8 (yaadgaar #126 car 8): retry.read of a judge-type role: the TAIL_RE count of its retry
  roleRetry: { "label string-re": "parsed: the script's own step label" },
  fmtDur: { "s number": "prog:pr_body_block:wall_s" },
  buildFromRef: {
    // 8.10.21 (review of #178): the open-decisions ask of a confirm auto build
    "ref.plan_facts.commands array": PARSED_REF,
    // 8.10.5 (#176): the sealed runner config declaration, an object or absent
    "rc object": PARSED_REF,
    "rc array": PARSED_REF,
    // 8.9.22 (#150, PR #138 review B1): a clippy finding routes only with an integer line
    "f.line integer": "prog:clippy_check:findings[].line",
    // 9.0.15 (yaadgaar #253): the test-only pass needs a coder that reports green frozen tests at its start
    "coder.frozen_tests_red_at_start boolean": "role:fleet-coder:frozen_tests_red_at_start",
    // 8.3.0 (#98): the writers' save step
    "r.clean boolean": "infra:clean",
    // 7.1.0 (L2145): the resume check of the test block
    "state.testsResumed boolean": PARSED_LOCAL,
    "state.review.nits array": "parsed: state.review, the review step's result or JSON.parse of the run-state message (digest-checked read_state)",
    // 6.3.0 (ADR-1239)
    // 8.9.3 (#117 i): + the body_decided default of a run-state before 8.9.3
    "resume.auto_decisions array": ["parsed: JSON.parse of the run-state message (digest-checked read_state)", 2],
    // 9.0.4 (yaadgaar #126 car 5): the body review count, against the loop record's review count
    "st.body_reviews integer": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    "r.headers_missing array": "prog:pr_body_block:headers_missing",
    // 8.9.15 (yaadgaar #131, #130): the PR body facts (pr_state.py body), the sealed body convention and checks
    "c.check string": "prog:ruleset_surface:checks[].check",
    "h string": "prog:pr_convention:body.required_sections[]",
    // 8.9.15 review of d9ae4c6 (B1, B2, R8): the body checker, the checker relay, the template read, the run-state body keys
    "c string": "prog:pr_convention:body.checker",
    "x.template_read boolean": "prog:pr_state:template_read",
    "k.exit integer": ["prog:pr_state:checker.exit", 2],
    "k.exit number-literal": "prog:pr_state:checker.exit",
    "k.ran boolean": ["prog:pr_state:checker.ran", 2],
    "k.excerpt string": "prog:pr_state:checker.excerpt",
    "state[s] array": PARSED_LOCAL,
    "bc.required_sections array": "prog:pr_convention:body.required_sections",
    "bc.template string": "prog:pr_convention:body.template",
    "bc.min_chars integer": "prog:pr_convention:body.min_chars",
    "x.headers_missing array": "prog:pr_state:headers_missing",
    "x.quotes array": "prog:pr_state:quotes",
    "x.checks array": "prog:pr_state:checks",
    "q string": "role:pr-review:findings[].body_quote",
    "r.quotes[quotes.indexOf(q)] boolean": "prog:pr_state:quotes[]",
    "r.quotes[spec.quotes.indexOf(x.value)] boolean": "prog:pr_state:quotes[]",
    "x.short boolean": "prog:pr_state:short",
    // 8.9.5 (yaadgaar #112): R5 leaves out an inline grep's auto hit only with a doctest list
    "g.doctest_md array": "prog:callers:doctest_md",
    "g.auto_dont_care[n] array": "prog:callers:auto_dont_care.*",
    // 6.0.0 (ledger 2044)
    "ref.history.audits number": PARSED_REF,
    // 6.0.0 (ledger 2045)
    "r.is_draft boolean": "prog:pr_state:is_draft",
    "resume.iac_touched boolean": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    // 8.0.0 (G5 step 0)
    "resume.held_out_seen boolean": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    // 8.0.0 (G6)
    "af array": "parsed: JSON.parse of the run-state message (digest-checked read_state), aug_files",
    // 8.10.6 (#185 item 3): the run-state's aug_mut, a non-empty list of {path, line, op}
    "am array": "parsed: JSON.parse of the run-state message (digest-checked read_state), aug_mut",
    "u object": "parsed: an entry of the run-state's aug_mut (checked as an array first)",
    "u.path string": "parsed: a field of an aug_mut entry of the run-state",
    "u.line integer": "parsed: a field of an aug_mut entry of the run-state",
    "u.op string": "parsed: a field of an aug_mut entry of the run-state",
    "u.site string": "parsed: a field of an aug_mut entry of the run-state",
    // security review of the #165 fix round: an augmented survivor's site
    "f.mutant.site string": "prog:mutants:survived[].site",
    // review of #165: the frozen resume's added list (hasher:resume-left, base mode)
    "hl.added array": "parsed: hasher()'s added list, joined by relayPaged when the program paged it",
    // 8.10.6 (#185 item 2): a renamed test of an augmentation round names its old name
    "x.renamed_from string": "role:fleet-test-writer:tests[].renamed_from",
    "f string": "parsed: an entry of the run-state's aug_files (checked as an array first)",
    // 8.0.0 (G7 step 0): exactly one entry
    "af.length number-literal": "parsed: the run-state's aug_files (checked as an array first)",
    // 8.9.2 (#116 a): the relaxed list of the sealed plan ref (planRefProblem checked its shape)
    "loaded.relaxed array": PARSED_REF,
    // 8.9.2 (#118 review): the resumed PR record (from the run-state) a review resume needs
    "pr.pr_url string": "parsed: JSON.parse of the run-state message (digest-checked read_state), pr_url",
    // 8.9.2 (#116 b): the run-state's auto_decisions
    // 8.9.3 (#117 i): + the bound of body_decided
    "ad array": ["parsed: JSON.parse of the run-state message (digest-checked read_state), auto_decisions", 2],
    "d object": "parsed: an entry of the run-state's auto_decisions (checked as an array first)",
    "d array": "parsed: an entry of the run-state's auto_decisions (checked as an array first)",
    "d[k] string": "parsed: a field of an auto_decisions entry of the run-state",
    // 8.9.3 (#117 d): the ready milestone's pr_ready and the recorded CI write-back
    "st.pr_ready boolean": ["parsed: JSON.parse of the run-state message (digest-checked read_state), pr_ready", 2],
    "state.prReady boolean": PARSED_LOCAL,
    "cw object": "parsed: JSON.parse of the run-state message (digest-checked read_state), ci_write_back",
    "cw array": "parsed: the run-state's ci_write_back; an array is refused here",
    // 8.9.3 (#117 i): the count of decisions the PR body holds
    "bd integer": "parsed: JSON.parse of the run-state message (digest-checked read_state), body_decided",
    "state.bodyDecided integer": PARSED_LOCAL,
    // 6.0.1 (ledger 2050)
    "c.parents array": "prog:verify_since:commits_since[].parents",
    "c.parents.length number-literal": "parsed: the length of prog:verify_since:commits_since[].parents (checked as an array first)",
    "state.prUpdated boolean": PARSED_LOCAL,
    "resume.pr_updated boolean": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    // 7.3.0 (#32 leftover)
    "resume.scan_warn string": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    "state.scanWarn string": ["parsed: the script's own warning text", 2],
    // 7.3.0 review (m2)
    "state.warnings array": "parsed: the script's own warning list (or the run-state's, filtered to objects with a string gate)",
    "resume.warnings array": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    "x object": "parsed: a resume.warnings entry (JSON.parse of the run-state message)",
    "x array": "parsed: a resume.warnings entry (JSON.parse of the run-state message); an array is refused here",
    "x.gate string": "parsed: a resume.warnings entry's gate (JSON.parse of the run-state message)",
    "ru object": "parsed: resume.update, JSON.parse of the run-state message (digest-checked read_state)",
    "rv.nits.length number-literal": "parsed: the length of reviewStep's nits, an array the script built",
    // 6.0.0 (ledger 2034)
    "c.removed boolean": "prog:pr_state:removed",
    "c.deleted boolean": "prog:pr_state:deleted",
    "m.merge_sha string": "prog:pr_state:merge_sha",
    "m.merged boolean": "prog:pr_state:merged",
    "m.auto_enabled boolean": "prog:pr_state:auto_enabled",
    "u.head string": "prog:pr_state:head",
    "u.updated boolean": "prog:pr_state:updated",
    "cl.checks array": "role:fleet-ci-classifier:checks",
    "id string": "prog:ci_watch:failed[].run_id",
    "f.run_id string": "prog:ci_watch:failed[].run_id",
    "f.verified boolean": "prog:ci_watch:failed[].verified",
    // 6.0.0 review fixes
    "w.elapsed_s integer": "prog:ci_watch:elapsed_s",
    "u.base string": "prog:pr_state:base",
    "lg.logs array": "prog:pr_state:logs",
    "x.verified boolean": "prog:pr_state:logs[].verified",
    "l.excerpt string": "prog:pr_state:logs[].excerpt",
    "v.merge_sha string": "prog:pr_state:merge_sha",
    "resume.ci object": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    // 6.0.0 (ledger 2043): the freeze ref in the hasher:resume git map
    "ft string": "parsed: the hasher:resume git map, read from its sha256-checked file",
    // 5.0.0 (R3): the previous review round's blocking list (reviewStep's own)
    "state.review.blocking array": PARSED_LOCAL,
    "r.refs array": "prog:plan_ref:refs",
    "loaded.project string": PARSED_REF,
    // 6.0.0 (ledger 2042)
    "loaded.plan_base string": PARSED_REF,
    "loaded.plan_base string-re": PARSED_REF,
    // 6.0.0 security review: the built subjects
    "x string-re": PARSED_LOCAL,
    // 6.0.0 security review
    "v.replace_refs array": "prog:verify_since:replace_refs",
    "pf object": PARSED_REF,
    "pf.commands array": PARSED_REF,
    "o.check_cmd string": PARSED_REF,
    "pf.remote_url string": PARSED_REF,
    "pf.merge_after string": PARSED_REF,
    "input.freeze_digest string": [PARSED_ARGS, 3],
    "v.head string": "prog:verify_since:head",
    "v.head string-re": "prog:verify_since:head",
    "v.is_ancestor boolean": ["prog:verify_since:is_ancestor", 2],
    "v.commits_since array": "prog:verify_since:commits_since",
    "v.plan_touched array": "prog:verify_since:plan_touched",
    "ref.plan_facts.est_diff_lines number": PARSED_REF,
    "pf.new_behaviour boolean": PARSED_REF,
    "pf.changed_symbols array": PARSED_REF,
    "rs.exists boolean": "prog:read_state:exists",
    "st object": ["parsed: JSON.parse of the run-state message (digest-checked read_state)", 2],
    "st.approved_sha string": "parsed: JSON.parse of the run-state message (digest-checked read_state)",
    "rs.clean boolean": "prog:read_state:clean",
    "refTree string": "hasher:hashes.git.inline.*",
    "ref.plan_diff array": PARSED_REF,
    "x string": "prog:tf_gate:iac_files[]",
    "a array": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it",
    "r.iac_files array": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it",
    "r.touched boolean": "prog:tf_gate:touched",
    "rh.head string": "prog:remote_head:head",
    "r.commits array": "parsed: a relayed path list, inline (an array) or page 0 (PATHS); relayPaged reads it",
    "c.files array": "prog:fleet_scan:commits[].files",
    "x.gates_not_run_stated boolean": "role:fleet-pr-opener:gates_not_run_stated",
    "r.state_sha string": "prog:state_write:state_sha",
    // 9.0.7 (yaadgaar #126 car 7): the run's wall time (r.elapsed_s, null when not read)
    "es integer": "prog:state_write:elapsed_s",
    // 7.4.0 (#9): push.py; the args are compared whole (canonical), not read by shape
    "push.hook_tail string": "prog:push:hook_tail",
    "push.exit_code number-literal": "prog:push:exit_code",
    "t object": "~role:fleet-test-writer:tests[]",
    "t.covers string": "role:fleet-test-writer:tests[].covers",
    "i number-literal": PARSED_LOCAL,
    "e.name string": "prog:plan_ref:refs[].name",
    "cs.head string": "infra:head",
    "cs.head string-re": "infra:head",
  },
  // 7.4.0 (#61): the coder's test conflict
  testConflictOf: {
    "x object": "role:fleet-coder:test_conflict",
    "x.findings array": "role:fleet-coder:test_conflict.findings",
    "v string": ["parsed: test_conflict.test, .why or a findings[] entry, each checked as a non-empty string here", 1],
  },
  reviewStep: {
    "p string-re": PARSED_LOCAL,
    "r.touches_gate boolean": ["role:pr-review:touches_gate", 2],
    "u.shipped_refuses boolean": "role:gate-change-nonweakening-sweep:units[].shipped_refuses",
    "u.new_refuses boolean": "role:gate-change-nonweakening-sweep:units[].new_refuses",
    // release review of #48: the unmeasured-unit stop
    "u object": "role:gate-change-nonweakening-sweep:units[]",
  },

  writeBack: {
    // 7.0.0 review F5: the yaadgaar scope, args.project or else the digest-checked session_project (the <owner>/<repo> check)
    "yp string-re": "parsed: the workflow args (project) or preflight:session_project.project (digest-checked)",
    "r.results array": "infra:results",
    "s.id string": "parsed: a cleanBrief source of the sealed plan ref",
    "rd.results array": "infra:results",
    "h.id string": "infra:results[].id",
    "h.version integer": "infra:results[].version",
    "h.has_marker boolean": "infra:results[].has_marker",
    "s.text string-re": PARSED_LOCAL,
    "l.results array": "infra:results",
    "hit.has_marker boolean": "infra:results[].has_marker",
    "p.results array": "infra:results",
  },
  testDbDeclProblem: {
    // the repo's own .fleet-test-db.json: these checks ARE the refusal of a wrong file
    "d object": "parsed: the repo's declaration file (test_db_decl decl)",
    "d array": "parsed: the repo's declaration file (test_db_decl decl)",
    "d.version number-literal": "parsed: the repo's declaration file (test_db_decl decl)",
    "d.major string": "parsed: the repo's declaration file (test_db_decl decl)",
    "d.env string": "parsed: the repo's declaration file (test_db_decl decl)",
    "d.env string-re": "parsed: the repo's declaration file (test_db_decl decl)",
    // 6.3.0 (ADR-1233): the optional grants list; this check IS its refusal
    "g array": "parsed: the repo's declaration file (test_db_decl decl.grants)",
    "x string": "parsed: the repo's declaration file (test_db_decl decl.grants[])",
  },
  // 5.0.3 (2011): the optional test_db_prefix of the same file; this check IS its refusal
  dbPrefixProblem: { "p string": "parsed: the repo's declaration file (test_db_decl decl.test_db_prefix)" },
  // 8.10.23 (yaadgaar #196): the relayed CI database images (typed by the program schema; this check is the refusal)
  ciDbShapeOk: {
    "c object": "prog:test_db_decl:ci_db",
    "c array": "!prog:test_db_decl:ci_db",
    "c.files array": "prog:test_db_decl:ci_db.files",
    "x string": ["prog:test_db_decl:ci_db.files[]", 2],
    "c.unparsed array": "prog:test_db_decl:ci_db.unparsed",
    "a array": "prog:test_db_decl:ci_db.images",
    "x object": "prog:test_db_decl:ci_db.images[]",
    "x[k] string": "prog:test_db_decl:ci_db.images[].file",
  },
  // 8.10.36 (yaadgaar #199): the relayed CI test steps (typed by the program schema; this check is the refusal)
  ciTestsShapeOk: {
    "c object": "prog:test_db_decl:ci_tests",
    "c array": "!prog:test_db_decl:ci_tests",
    "c.files array": "prog:test_db_decl:ci_tests.files",
    "x string": "prog:test_db_decl:ci_tests.files[]",
    "a array": "prog:test_db_decl:ci_tests.runs",
    "x object": "prog:test_db_decl:ci_tests.runs[]",
    "x[k] string": "prog:test_db_decl:ci_tests.runs[].cmd",
    "c.truncated boolean": "prog:test_db_decl:ci_tests.truncated",
  },
  dbUsersOk: { "users object": "prog:db_up:users", "users array": "!prog:db_up:users", "users[d] string": "prog:db_up:users.*" },
  testDbStep: {
    "t object": "infra:test_db",
    "t.decl.grants array": "parsed: the repo's declaration file, checked by testDbDeclProblem",
    "name string-re": PARSED_LOCAL,
    "sw.removed array": "prog:db_sweep:removed",
    "sw.errors array": "prog:db_sweep:errors",
    "u.port integer": "prog:db_up:port",
    "ex object": "prog:db_up:expiry",
    "ex.expires integer": "prog:db_up:expiry.expires",
  },
  dbTeardown: {
    "r object": "parsed: any agent result (a null or non-object is refused)",
    "d.removed boolean": "prog:db_down:removed",
    "d.absent boolean": "prog:db_down:absent",
    "d.error string": "prog:db_down:error",
  },
  main: {
    "input.unattended boolean": [PARSED_ARGS, 2],
    "input.brief_marker boolean": PARSED_ARGS,
    "input.fresh_preflight boolean": PARSED_ARGS,
    "input.slim_relays boolean": [PARSED_ARGS, 2],
    "input.date string": PARSED_ARGS,
    "input.date string-re": PARSED_ARGS,
    "ck.run string-re": PARSED_ARGS,
    "ck.run string": PARSED_ARGS,
    "ck.sha256 string": PARSED_ARGS,
    // 8.9.0 (#108 step 6): args.rerun_of, typeof before NONCE_RE
    "ro string": PARSED_ARGS,
    "ro string-re": PARSED_ARGS,
    "input.run_nonce string": PARSED_ARGS,
    "input.run_nonce string-re": PARSED_ARGS,
    "input.freeze_digest string": PARSED_ARGS,
    "input string": PARSED_ARGS,
    "input object": PARSED_ARGS,
    "length number-literal": PARSED_LOCAL,
  },
  // 8.10.0 (yaadgaar #113): the engine split seam reads the other file's envelope or answer (a JSON clone of a
  // script-built value; no agent result crosses it)
  seamStrip: {
    "x array": [PARSED_SEAM, 3],
    "x object": PARSED_SEAM,
  },
  seamLinks: {
    "v object": PARSED_SEAM,
  },
  seamLinksOk: {
    "links array": PARSED_SEAM,
    "l array": PARSED_SEAM,
    "l.length number-literal": PARSED_SEAM,
    "q array": PARSED_SEAM,
    "k string": PARSED_SEAM,
  },
  seamRelink: {
    "o object": PARSED_SEAM,
    "parent object": PARSED_SEAM,
    "v object": PARSED_SEAM,
  },
  seamGOk: {
    "g object": PARSED_SEAM,
    "g.state object": PARSED_SEAM,
    "g.TOK object": PARSED_SEAM,
    "g.tokAt number": PARSED_SEAM,
    "g.HASH_FILES object": PARSED_SEAM,
    "g.EMITTED_CMDS array": PARSED_SEAM,
    "e array": PARSED_SEAM,
    "e.length number-literal": PARSED_SEAM,
  },
  seamAnswerProblem: {
    "r object": PARSED_SEAM,
    "r array": [PARSED_SEAM, 2],
    "r.refused string": PARSED_SEAM,
    "res.length number-literal": PARSED_LOCAL,
    "s object": PARSED_SEAM,
    "s.status string": PARSED_SEAM,
    "s.reason string": PARSED_SEAM,
    "s.cls string": PARSED_SEAM,
    "c object": PARSED_SEAM,
    "c.name string": PARSED_SEAM,
    "c.message string": PARSED_SEAM,
    "r.replan object": PARSED_SEAM,
  },
  // 8.10.2 (yaadgaar #113 PR4): the teardown targets of a failed build call (the child's answer, or the parent's lay)
  seamSalvage: {
    "r object": PARSED_SEAM,
    "o.refused string": PARSED_SEAM,
    "o.td object": PARSED_SEAM,
    "o.g object": PARSED_SEAM,
    "o.g.state object": PARSED_SEAM,
    "lay.scratch string": "parsed: the parent's own layout (layoutKey), never the child's",
    "t object": PARSED_SEAM,
    "t.name string": PARSED_SEAM,
    "t.name string-re": PARSED_SEAM,
    "st.agents integer": PARSED_SEAM,
  },
  // 8.10.2 (yaadgaar #187): workflow_shadow.py's relay, digest-checked in the same condition
  workflowShadowCheck: {
    "w object": "preflight:workflow_shadow",
    "w.cwd string": "prog:workflow_shadow:cwd",
    "l array": "parsed: shadows, undecided, dirs or candidates (each typed an array of strings by PROGRAM_OUT)",
    "x string": "parsed: an item of shadows, undecided, dirs or candidates (each typed an array of strings by PROGRAM_OUT)",
  },
  seamProbe: {
    "r object": PARSED_SEAM,
    "r.refused string": PARSED_SEAM,
    "r.probe boolean": PARSED_SEAM,
  },
  runChild: {
    "env object": PARSED_SEAM,
    "env.probe boolean": PARSED_SEAM,
    "env.a object": PARSED_SEAM,
    "out object": PARSED_LOCAL,
  },
};

test("4.0.3 1998: every type-sensitive read in the workflow has a READS entry, and every agent path it names is typed for that read", () => {
  const found = typedReads();
  assert.ok(found.size >= 380, "reads discovered: " + found.size);
  const table = new Map();
  for (const [fn, m] of Object.entries(READS)) for (const [k, e] of Object.entries(m)) table.set(k + " @ " + fn, Array.isArray(e) ? e : [e, 1]);
  const problems = [];
  for (const [key, count] of found) {
    const entry = table.get(key);
    if (entry === undefined) {
      problems.push(key + ": no READS entry (map it to the schema path the value comes through, or mark it parsed)");
      continue;
    }
    const [spec, n] = entry;
    if (count !== n) problems.push(key + ": " + count + " occurrence(s), READS says " + n + " (map the new read, then set the count)");
    const kind = key.split(" @ ")[0].split(" ").pop();
    const p = specProblem(spec, kind);
    if (p) problems.push(key + " -> " + spec + ": " + p);
  }
  for (const key of table.keys()) if (!found.has(key)) problems.push(key + ": stale READS entry");
  assert.deepEqual(problems, []);
  const agent = [...table.values()].filter(([s]) => !s.startsWith("parsed:")).length;
  assert.ok(agent >= 200, "agent-path reads checked: " + agent);
});

// 5.0.0 (R1): the 4.0.2 preflight versions map is gone; the same check on the
// role_file every role result carries (untyped sha256 fails a string read)
test("4.0.3 1998: the READS check catches an untyped path (5.0.0: role_file.sha256 with no type fails it)", () => {
  const rf = S.SCHEMAS["plan-audit"].properties.role_file;
  const old = rf.properties.sha256;
  rf.properties.sha256 = {};
  try {
    assert.equal(specProblem("role:plan-audit:role_file.sha256", "string"), "untyped node");
  } finally {
    rf.properties.sha256 = old;
  }
  assert.equal(specProblem("role:plan-audit:role_file.sha256", "string"), null);
  // a string-typed path read as a number fails; a guard and a union pass
  assert.match(specProblem("preflight:scripts_dir", "number"), /typed \["string","null"\], read as number/);
  assert.equal(specProblem("!prog:callers:auto_dont_care", "array"), null);
  assert.equal(specProblem("~role:fleet-test-writer:tests[]", "object"), null);
});

// ---------------------------------------------------------------- program outputs

// the keys each program prints (PROGRAM_LABELS' digest keys; the hasher's are
// HASHER_SCHEMA's), plus the keys the script reads from a digest-less program
const UNDIGESTED = { plan_hash: ["plan_sha256"], plan_ref: ["refs", "chunks"] };

function fullyTyped(n, at, out) {
  if (!n || typeof n !== "object" || n.type === undefined) return out.push(at + ": untyped");
  const t = [].concat(n.type);
  if (t.includes("array")) fullyTyped(n.items, at + "[]", out);
  if (t.includes("object") && !n.properties && !n.additionalProperties && !/\.decl$/.test(at)) out.push(at + ": object with no typed keys");
  for (const [k, v] of Object.entries(n.properties || {})) fullyTyped(v, at + "." + k, out);
  if (n.additionalProperties && typeof n.additionalProperties === "object") fullyTyped(n.additionalProperties, at + ".*", out);
  return out;
}

test("4.0.3 1998: PROGRAM_OUT types every key each shipped program prints, at every depth (the decl file aside)", () => {
  const progs = new Map();
  for (const [, slots] of PROGRAM_LABELS) for (const [, name, keys] of slots) if (name !== "hasher") progs.set(name, keys || UNDIGESTED[name]);
  const problems = [];
  for (const [name, keys] of progs) {
    const out = S.PROGRAM_OUT[name];
    if (!out) {
      problems.push(name + ": no PROGRAM_OUT entry");
      continue;
    }
    for (const k of keys) if (!out[k]) problems.push(name + "." + k + ": not in PROGRAM_OUT");
    if (keys !== UNDIGESTED[name] && !(out.digest && out.digest.type === "string")) problems.push(name + ".digest: not typed string");
    for (const [k, v] of Object.entries(out)) fullyTyped(v, name + "." + k, problems);
  }
  // the hasher's keys live in HASHER_SCHEMA
  fullyTyped(S.HASHER_SCHEMA.properties.hashes, "hasher.hashes", problems);
  fullyTyped(S.HASHER_SCHEMA.properties.fingerprint, "hasher.fingerprint", problems);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(S.PROGRAM_OUT).sort(), [...progs.keys(), "hasher"].sort(), "one entry per shipped program");
});

test("4.0.3 1998: every program-running dispatch gets the program's typed keys at each slot (per-call schema)", async () => {
  const out = await run(happy(), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  let n = 0;
  for (const c of out.calls) {
    const hit = PROGRAM_LABELS.find(([re]) => re.test(c.label));
    if (!hit || !c.opts.schema) continue;
    for (const [slot, name] of hit[1]) {
      const base = slot === null ? c.opts.schema : c.opts.schema.properties[slot];
      if (!base || !base.properties || !base.properties.program) continue;
      for (const [k, want] of Object.entries(S.PROGRAM_OUT[name] || {})) {
        n++;
        const got = base.properties[k];
        assert.ok(got, c.label + ": " + (slot || "top") + "." + k + " missing");
        const strip = (t) => [].concat(t).filter((x) => x !== "null").sort();
        assert.deepEqual(strip(got.type), strip(want.type), c.label + ": " + (slot || "top") + "." + k);
        // merged into the base property (4.0.3 review): every PROGRAM_OUT type is there, the base may add keys
        const holds = (g, w, at) => {
          if (!w) return;
          assert.ok(g, c.label + ": " + at + " missing");
          assert.deepEqual(strip(g.type), strip(w.type), c.label + ": " + at);
          holds(g.items, w.items, at + "[]");
          holds(g.additionalProperties, w.additionalProperties, at + ".*");
          for (const [q, v] of Object.entries(w.properties || {})) holds((g.properties || {})[q], v, at + "." + q);
        };
        holds(got, want, (slot || "top") + "." + k);
      }
    }
  }
  assert.ok(n >= 100, "typed slot keys checked: " + n);
});

// ---------------------------------------------------------------- validation

// A minimal JSON-schema validator: type (incl. integer), properties,
// required, additionalProperties (schema or bool), items, enum.
function validate(s, v, at = "$", out = []) {
  if (!s || typeof s !== "object") return out;
  if (s.type !== undefined) {
    const t = [].concat(s.type);
    const js = v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
    const ok = t.some((x) => x === js || (x === "integer" && js === "number" && Number.isInteger(v)));
    if (!ok) {
      out.push(at + ": " + JSON.stringify(v) + " is not " + t.join("|"));
      return out;
    }
  }
  if (Array.isArray(s.enum) && !s.enum.some((e) => e === v)) out.push(at + ": " + JSON.stringify(v) + " not in enum");
  if (Array.isArray(v)) {
    if (s.items) v.forEach((x, i) => validate(s.items, x, at + "[" + i + "]", out));
  } else if (v && typeof v === "object") {
    for (const k of s.required || []) if (!(k in v)) out.push(at + "." + k + ": required");
    for (const [k, x] of Object.entries(v)) {
      if (s.properties && k in s.properties) validate(s.properties[k], x, at + "." + k, out);
      else if (s.additionalProperties === false) out.push(at + "." + k + ": not allowed");
      else if (s.additionalProperties && typeof s.additionalProperties === "object") validate(s.additionalProperties, x, at + "." + k, out);
    }
  }
  return out;
}

const ints = (n) => Object.fromEntries(S.ROLES.map((r, i) => [r, n + i]));

// 5.0.0 (R1): was "a preflight with string versions fails its schema; integer
// versions pass". The preflight carries no role table now; the typed value is
// role_file on every role result: {name, sha256} strings, or null.
test("5.0.0 R1 (was 4.0.3 1998 repro wf_d6901710-32d): the preflight and role schemas refuse mistyped values", async () => {
  const out = await run(happy(), ARGS);
  const pre = out.calls.find((c) => c.label === "preflight").opts.schema;
  // 5.0.0 (R2): the census ledger_tools is a list of strings; PR #48 ruling 1:
  // advisory, so optional and nullable (was: required)
  assert.deepEqual(validate(pre, { ledger_tools: [], scripts_probe: ["home=/h"], scripts_dir: null, path_check: null, session_project: null, workflow_shadow: null, reason: "ok" }), []);
  assert.ok(validate(pre, { ledger_tools: [], scripts_probe: [1], scripts_dir: null, path_check: null, session_project: null, workflow_shadow: null, reason: "ok" }).length);
  assert.deepEqual(validate(pre, { scripts_probe: ["home=/h"], scripts_dir: null, path_check: null, session_project: null, workflow_shadow: null, reason: "ok" }), [], "no census");
  assert.deepEqual(validate(pre, { ledger_tools: null, scripts_probe: ["home=/h"], scripts_dir: null, path_check: null, session_project: null, workflow_shadow: null, reason: "ok" }), [], "a null census");
  // PR #48 ruling 1: a null memory_notes / follow_ups fits the coder schema
  const coderSch = out.calls.find((c) => c.label === "role:fleet-coder:r1").opts.schema;
  const coderOk = { status: "ok", reason: "x", role_file: { name: "fleet-coder", sha256: "a".repeat(64) }, changed_paths: [], suite_result: {}, added_symbols: [], frozen_tests_red_at_start: true, obligations_done: [] };
  assert.deepEqual(validate(coderSch, Object.assign({}, coderOk, { memory_notes: null, follow_ups: null })), []);
  assert.deepEqual(validate(coderSch, coderOk), [], "both absent");
  assert.ok(validate(pre, { ledger_tools: [7], scripts_probe: [], scripts_dir: null, path_check: null, session_project: null, workflow_shadow: null, reason: "ok" }).length, "a numeric tool name");
  const sch = out.calls.find((c) => c.label === "role:plan-audit").opts.schema;
  // 5.0.0 R3: plan-audit also carries the shared_file it read
  const good = { status: "ok", reason: "x", verdict: "approve", routed_findings: [], role_file: { name: "plan-audit", sha256: "a".repeat(64) }, shared_file: { name: "test-cmd-allowlist", sha256: "b".repeat(64) } };
  assert.deepEqual(validate(sch, good), []);
  assert.ok(validate(sch, Object.assign({}, good, { role_file: "plan-audit" })).length, "role_file as a string");
  assert.ok(validate(sch, Object.assign({}, good, { role_file: { name: "plan-audit", sha256: 7 } })).length, "a numeric sha256");
  const { role_file, ...none } = good;
  assert.deepEqual(validate(sch, none), ["$.role_file: required"]);
  // a failed role may give null (it fails the script's check)
  assert.deepEqual(validate(sch, { status: "failed", reason: "cat failed", verdict: null, routed_findings: null, role_file: null, shared_file: null }), []);
});

// 5.0.0 (R1): was "the run still stops on a string version that reaches the
// script". A mistyped role_file that reaches the script still stops the run.
test("5.0.0 R1 (was 4.0.3 1998 string version reaches the script): a mistyped role_file that reaches the script stops the run (the check is not loosened)", async () => {
  for (const rf of [{ name: "scope-and-plan", sha256: 29 }, ["scope-and-plan"], "scope-and-plan"]) {
    const s = happy();
    s.__mutate = { label: /^role:scope-and-plan/, fn: (r) => Object.assign(r, { role_file: rf }) };
    const out = await run(s, ARGS);
    assert.equal(out.result.status, "needs_human", JSON.stringify(rf));
    assert.equal(out.result.stop_gate, "contract");
    assert.match(out.result.reason, /role scope-and-plan did not run the shipped role file/);
  }
});

test("4.0.3 1998: every result the happy run's agents return fits the schema they were given", async () => {
  const s = happy();
  const got = [];
  s.__mutate = { label: /./, fn: (r, prompt) => (got.push([prompt, r]), r) };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  const used = new Set();
  const problems = [];
  for (const [prompt, r] of got) {
    const i = out.calls.findIndex((c, j) => !used.has(j) && c.prompt === prompt);
    assert.ok(i >= 0, "a call for each result");
    used.add(i);
    const c = out.calls[i];
    if (c.opts.schema) for (const e of validate(c.opts.schema, JSON.parse(JSON.stringify(r)))) problems.push(c.label + " " + e);
  }
  assert.ok(got.length >= 40, "results checked: " + got.length);
  assert.deepEqual(problems, []);
});

// 5.0.0 (R1): was "the preflight prompt asks for every role key and integer
// versions". The role prompt asks for role_file, copied from the sha256sum line.
test("5.0.0 R1 (was 4.0.3 1998 preflight prompt): the role prompt asks for role_file copied from the sha256sum line; preflight asks for no role table", async () => {
  const out = await run(happy(), ARGS);
  const p = out.calls.find((c) => c.label === "role:plan-audit").prompt;
  assert.match(p, /as one Bash call: sha256sum -- '\/home\/u\/\.claude\/plugins\/cache\/mkt\/max\/9\.0\.29\/roles\/plan-audit\.md'\n2\. Read \/home\/u\/\.claude\/plugins\/cache\/mkt\/max\/9\.0\.29\/roles\/plan-audit\.md with the Read tool/);
  assert.match(p, /role_file: \{name: "plan-audit", sha256: <the hex sha256sum printed in step 1>\}, copied exactly/);
  const pre = out.calls.find((c) => c.label === "preflight").prompt;
  assert.doesNotMatch(pre, /versions|contract|agent_prompt_get/);
  // 5.0.0 (R2): plus the ledger tool census
  assert.match(pre, /Return \{ledger_tools, scripts_probe, scripts_dir, path_check, session_project, workflow_shadow, reason\}\./);
});

// ---------------------------------------------------------------- 4.0.3 review

// the workflow's programSchema (and its helpers) over the loaded schemas
function loadProgramSchema() {
  const grab = (name) => {
    const i = SOURCE.indexOf("\nfunction " + name + "(");
    assert.ok(i >= 0, "function " + name);
    return SOURCE.slice(i, SOURCE.indexOf("\n}\n", i) + 3);
  };
  const fns = ["nullable", "mergeProp", "slotKeys", "programSchema"].map(grab).join("");
  // 6.0.0 (2039): nested slots require the program's keys (PROGRAM_KEYS) and digest
  const keys = constBlock("PROGRAM_KEYS", "\n};") + constBlock("NO_DIGEST_PROGRAMS", ";\n");
  return new Function("PROGRAM_OUT", "PROGRAM_PROP", constBlock("FILE_SHA_HEX", ";\n") + keys + fns + "\nreturn programSchema;")(
    S.PROGRAM_OUT,
    S.INFRA_SCHEMA.properties.program,
  );
}

test("4.0.3 review: fields the script never reads accept null where the role page allows no value", () => {
  const tw = S.SCHEMAS["fleet-test-writer"].properties.tests;
  // a guards_existing test passes on current code: no red_kind, no failure excerpt
  assert.deepEqual(validate(tw, [{ file: "t.py", name: "t1", covers: "AC1: x", red_kind: null, failure_excerpt: null }]), []);
  // covers is the short-path split key: still a string
  assert.ok(validate(tw, [{ file: "t.py", name: "t1", covers: null }]).length);
  const units = S.SCHEMAS["gate-change-nonweakening-sweep"].properties.units;
  // a broken instrument: no measured verdict
  assert.deepEqual(validate(units, [{ unit: "u", mutation: "m", shipped_refuses: null, new_refuses: null }]), []);
  assert.ok(validate(units, [{ unit: "u", mutation: "m", shipped_refuses: "true", new_refuses: false }]).length);
});

test("4.0.3 review: PROGRAM_OUT merges into the base schema; no item requirement or typed key of INFRA_SCHEMA is lost", () => {
  const ps = loadProgramSchema();
  const at = (name) => ps(S.INFRA_SCHEMA, [[null, name]]).properties;
  const vs = at("verify_since");
  assert.deepEqual(vs.commits_since.items.required, ["sha", "subject"]);
  assert.ok(validate(vs.commits_since, [{ sha: "a" }]).length, "commits_since[] still requires subject");
  const cd = at("changed_defs");
  assert.deepEqual(cd.defs.items.required, ["name", "at", "end"]);
  assert.deepEqual(cd.defs.items.properties.end, { type: "integer" });
  const bs = at("branch_scan");
  assert.deepEqual(bs.commits.items.properties.ref_content, { type: ["string", "null"] });
  assert.deepEqual(bs.commits.items.required, ["sha", "subject"]);
  assert.deepEqual(bs.commits.items.properties.files, { type: "array", items: { type: "string" } });
  // fleet_scan prints commits without a subject: a base requirement the program never fills is not kept
  const fs = at("fleet_scan");
  assert.deepEqual(fs.commits.items.required, ["sha"]);
  assert.deepEqual(validate(fs.commits, [{ sha: "a", files: ["x"] }]), []);
  // remote_head prints head null when origin has no branch; 4.0.2 refused it (INFRA head: string)
  const rh = at("remote_head");
  assert.deepEqual(validate(rh.head, null), []);
  assert.deepEqual(validate(rh.head, "abc"), []);
  // a nested slot keeps the base slot's typed keys too
  const pf = ps(S.INFRA_SCHEMA, [["plan_files", "plan_files"]]).properties.plan_files;
  assert.deepEqual(pf.properties.head, { type: "string" });
  // 6.0.0 (2039): plus the program's keys and digest
  // 6.0.0 (ledger 2042): + commit and parent
  assert.deepEqual(pf.required.slice().sort(), ["args", "commit", "digest", "dsn_paths", "file_sha256", "files", "head", "parent", "program"]);
  // the shared schema is never changed
  assert.deepEqual(S.INFRA_SCHEMA.properties.commits_since.items.required, ["sha", "subject"]);
  assert.equal(S.INFRA_SCHEMA.properties.head.type, "string");
});
