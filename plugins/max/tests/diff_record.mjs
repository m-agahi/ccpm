// 9.0.1 (yaadgaar #126 car 2): the recorder half of the differential harness (diff_harness.mjs is the other half).
//
// harness.mjs calls diffRecorder only when the env var MAX_DIFF_RECORD names a directory. Unset, nothing here
// runs and runOne is the run it always was. Set, every runOne appends one JSON line to
// <dir>/<test file>.<pid>.jsonl: the test file, the scenario (the test's full name), the runOne index in that
// scenario, the args, each agent call (label, prompt, phase, agent type, child workflow, model, the sha256 of the
// canonical schema, and the other opts), the logs, the phases, the unscripted labels, and the result or the thrown error. A prompt or log text is stored once per process
// ({"text": sha256, "v": text}) and each use names its sha256, so a run of the whole suite stays small.

import { appendFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";

const sha = (s) => createHash("sha256").update(s).digest("hex");

// A JSON copy that never throws: a cycle becomes "[Circular]", a Map its entry list, a Set its value list,
// a function "[Function]", undefined (in a list) null, a bigint its decimal string, an Error {name, message}.
// A value two places share is copied at each place (only a cycle is cut).
export function plain(x, stack = []) {
  if (x === null || typeof x === "boolean" || typeof x === "string") return x;
  if (typeof x === "number") return Number.isFinite(x) ? x : String(x);
  if (typeof x === "undefined") return null;
  if (typeof x === "bigint") return x.toString();
  if (typeof x === "function" || typeof x === "symbol") return "[" + (typeof x === "function" ? "Function" : "Symbol") + "]";
  if (stack.includes(x)) return "[Circular]";
  stack.push(x);
  try {
    if (x instanceof Error) return { name: x.name, message: x.message };
    if (x instanceof Map) return { "[Map]": [...x.entries()].map((e) => plain(e, stack)) };
    if (x instanceof Set) return { "[Set]": [...x.values()].map((v) => plain(v, stack)) };
    if (Array.isArray(x)) return x.map((v) => plain(v, stack));
    const o = {};
    for (const k of Object.keys(x)) if (typeof x[k] !== "undefined") o[k] = plain(x[k], stack);
    return o;
  } finally {
    stack.pop();
  }
}

// A JSON value with every object's keys sorted, so two equal values serialize the same.
export function canon(x) {
  if (Array.isArray(x)) return x.map(canon);
  if (x && typeof x === "object") return Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])]));
  return x;
}

// The opts of an agent call without the keys recorded on their own (label, phase, agentType, model, schema) and
// without the harness's own keys (realLabel, and the __ keys).
const OWN = new Set(["label", "phase", "agentType", "model", "schema", "realLabel"]);
function restOpts(o) {
  const out = {};
  for (const k of Object.keys(o || {})) if (!OWN.has(k) && !k.startsWith("__")) out[k] = o[k];
  return out;
}

export async function diffRecorder(dir) {
  mkdirSync(dir, { recursive: true });
  const file = basename(process.argv[1] || "unknown");
  const out = join(dir, file + "." + process.pid + ".jsonl");
  const seen = new Set();
  const ref = (s) => {
    if (typeof s !== "string") return { v: plain(s) };
    const h = sha(s);
    if (!seen.has(h)) {
      seen.add(h);
      appendFileSync(out, JSON.stringify({ text: h, v: s }) + "\n");
    }
    return h;
  };
  // the running test: a stack, so a run in a parent test after a subtest is the parent's again; a name used twice
  // in one file gets " #2", " #3"
  const stack = [];
  const used = new Map();
  const idx = new Map();
  const { beforeEach, afterEach } = await import("node:test");
  beforeEach((t) => {
    const n = t.fullName || t.name;
    const k = (used.get(n) || 0) + 1;
    used.set(n, k);
    stack.push(k > 1 ? n + " #" + k : n);
  });
  afterEach(() => {
    stack.pop();
  });
  return {
    record(args, sink, outcome) {
      const scenario = stack.length ? stack[stack.length - 1] : "(module)";
      const i = idx.get(scenario) || 0;
      idx.set(scenario, i + 1);
      const line = {
        file,
        scenario,
        idx: i,
        args: plain(args),
        calls: (sink.calls || []).map((c) => ({
          label: c.label,
          prompt: ref(c.prompt),
          phase: plain(c.opts && c.opts.phase),
          agentType: plain(c.opts && c.opts.agentType),
          child: c.child || null,
          model: plain(c.opts && c.opts.model),
          schema: c.opts && c.opts.schema !== undefined ? sha(JSON.stringify(canon(plain(c.opts.schema)))) : null,
          opts: canon(plain(restOpts(c.opts))),
        })),
        logs: (sink.logs || []).map(ref),
        phases: plain(sink.phases || []),
        childPhases: plain(sink.childPhases || []),
        unscripted: plain(sink.unscripted || []),
      };
      if (outcome.error !== undefined) {
        const e = outcome.error;
        line.error = e && typeof e === "object" ? { name: String(e.name), message: String(e.message) } : { name: "thrown", message: String(e) };
      } else line.result = plain(outcome.result);
      appendFileSync(out, JSON.stringify(line) + "\n");
    },
  };
}
