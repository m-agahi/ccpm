// 8.9.40 (yaadgaar #113, ADR-1627, docs/engine-split.md sections 4.3 and 5.1): the top-level
// declaration graph of a workflow body, for v8100_split_closed.
//
// Run it as `node --expose-internals tests/split_graph.mjs` with a JSON array
// of workflow texts on stdin; it prints one graph per text. The parser is the
// acorn that Node itself ships (internal/deps/acorn; Node 24 carries 8.18.0):
// no npm fetch and no node_modules, and the version is the one Node pins. It
// fails, never skips, when that module is missing.
//
// A text is `export const meta = {...};` (optional) and a body with top-level
// return and await, so the body is parsed inside one async function, the way
// build-workflow.mjs wraps it for esbuild. The scope analysis is a plain
// one: var and function scopes (with Annex B function-in-block hoisting),
// block scopes for let, const and class, catch, for heads, class and named
// function expressions. A name bound anywhere in the chain is not free.
//
// One graph: {items: [{names, type, bytes, refs, free}], free}. items are the
// body's top-level statements in order; names are the top-level names each
// declares; refs are the top-level names each statement references; free are
// the names that resolve nowhere (workflow globals and JS built-ins).

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let acorn;
try {
  acorn = require("internal/deps/acorn/acorn/dist/acorn");
} catch (e) {
  process.stderr.write("split_graph.mjs needs `node --expose-internals` and Node's bundled acorn: " + e.message + "\n");
  process.exit(2);
}

const WRAP = "async function __fleet_workflow_body__(){\n";
const META_HEAD = "export const meta = {\n";
const META_TAIL = "\n};\n";

const FUNCS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

// the identifiers a binding pattern binds
function patNames(p, out = []) {
  if (!p) return out;
  if (p.type === "Identifier") out.push(p.name);
  else if (p.type === "ObjectPattern") for (const q of p.properties) patNames(q.type === "RestElement" ? q.argument : q.value, out);
  else if (p.type === "ArrayPattern") for (const q of p.elements) patNames(q, out);
  else if (p.type === "AssignmentPattern") patNames(p.left, out);
  else if (p.type === "RestElement") patNames(p.argument, out);
  return out;
}

// the var-scoped names of a function body (var anywhere, function declarations in nested blocks), not crossing functions
function varNames(node, out, top) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const n of node) varNames(n, out, false);
    return out;
  }
  if (FUNCS.has(node.type) || node.type === "ClassBody") {
    if (node.type === "FunctionDeclaration" && !top) out.push(node.id.name);
    return out;
  }
  if (node.type === "VariableDeclaration" && node.kind === "var") for (const d of node.declarations) patNames(d.id, out);
  for (const k of Object.keys(node)) if (k !== "type" && k !== "start" && k !== "end") varNames(node[k], out, false);
  return out;
}

// the lexical names a statement list declares directly (let, const, class, function)
function lexNames(list) {
  const out = [];
  for (const s of list) {
    if (s.type === "VariableDeclaration" && s.kind !== "var") for (const d of s.declarations) patNames(d.id, out);
    else if (s.type === "ClassDeclaration" || s.type === "FunctionDeclaration") out.push(s.id.name);
  }
  return out;
}

// 8.10.0 (yaadgaar #113, v8100_split_globals): the write sites inside function bodies. MUT.depth counts the
// functions the walk is in; MUT.on(identifier node, scope) is called for the root identifier of each target
const MUT = { depth: 0, on: null };
const MUTATORS = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete", "clear"]);
function rootOf(e) {
  while (e && (e.type === "MemberExpression" || e.type === "ChainExpression")) e = e.type === "ChainExpression" ? e.expression : e.object;
  return e && e.type === "Identifier" ? e : null;
}
function mutSite(node, scope) {
  if (!MUT.on || !MUT.depth) return;
  const hit = (e) => {
    const r = rootOf(e);
    if (r) MUT.on(r, scope);
  };
  if (node.type === "AssignmentExpression") {
    // a destructuring target writes each identifier and member expression in it
    const targets = (t) =>
      !t ? [] : t.type === "Identifier" || t.type === "MemberExpression" ? [t] : t.type === "ObjectPattern" ? t.properties.flatMap((q) => targets(q.type === "RestElement" ? q.argument : q.value))
        : t.type === "ArrayPattern" ? t.elements.flatMap(targets) : t.type === "AssignmentPattern" ? targets(t.left) : t.type === "RestElement" ? targets(t.argument) : [];
    for (const t of targets(node.left)) hit(t);
  } else if (node.type === "UpdateExpression") hit(node.argument);
  else if (node.type === "UnaryExpression" && node.operator === "delete") hit(node.argument);
  else if (node.type === "CallExpression") {
    const c = node.callee.type === "ChainExpression" ? node.callee.expression : node.callee;
    if (c.type === "MemberExpression" && !c.computed && MUTATORS.has(c.property.name) && c.object.type === "MemberExpression") hit(c.object);
    else if (c.type === "MemberExpression" && !c.computed && MUTATORS.has(c.property.name)) hit(c.object);
    if (c.type === "MemberExpression" && c.object.type === "Identifier" && c.object.name === "Object" && !c.computed && ["assign", "defineProperty", "defineProperties", "setPrototypeOf"].includes(c.property.name) && node.arguments[0])
      hit(node.arguments[0]);
  } else if ((node.type === "ForInStatement" || node.type === "ForOfStatement") && node.left.type !== "VariableDeclaration") hit(node.left);
}

class Scope {
  constructor(parent, names) {
    this.parent = parent;
    this.names = new Set(names);
  }
  has(n) {
    for (let s = this; s; s = s.parent) if (s.names.has(n)) return s;
    return null;
  }
}

// walk node in scope, calling ref(name, scopeFound) for each identifier reference
function walk(node, scope, ref) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const n of node) walk(n, scope, ref);
    return;
  }
  const w = (n, s = scope) => walk(n, s, ref);
  mutSite(node, scope);
  switch (node.type) {
    case "Identifier":
      ref(node.name, scope.has(node.name));
      return;
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression": {
      let s = scope;
      if (node.type === "FunctionExpression" && node.id) s = new Scope(s, [node.id.name]);
      const params = [];
      for (const p of node.params) patNames(p, params);
      const names = params.concat(node.type === "ArrowFunctionExpression" ? [] : ["arguments"]);
      if (node.body.type === "BlockStatement") names.push(...varNames(node.body.body, [], false), ...lexNames(node.body.body));
      const fs = new Scope(s, names);
      MUT.depth++;
      for (const p of node.params) pattern(p, fs, ref);
      if (node.body.type === "BlockStatement") w(node.body.body, fs);
      else w(node.body, fs);
      MUT.depth--;
      return;
    }
    case "ClassDeclaration":
    case "ClassExpression": {
      const s = node.id ? new Scope(scope, [node.id.name]) : scope;
      w(node.superClass, s);
      w(node.body, s);
      return;
    }
    case "MethodDefinition":
    case "PropertyDefinition":
      if (node.computed) w(node.key);
      w(node.value);
      return;
    case "Property":
      if (node.computed) w(node.key);
      w(node.value);
      return;
    case "MemberExpression":
      w(node.object);
      if (node.computed) w(node.property);
      return;
    case "LabeledStatement":
      w(node.body);
      return;
    case "BreakStatement":
    case "ContinueStatement":
    case "MetaProperty":
      return;
    case "BlockStatement":
    case "StaticBlock":
      w(node.body, new Scope(scope, lexNames(node.body)));
      return;
    case "SwitchStatement": {
      w(node.discriminant);
      const s = new Scope(scope, lexNames(node.cases.flatMap((c) => c.consequent)));
      for (const c of node.cases) {
        w(c.test, s);
        w(c.consequent, s);
      }
      return;
    }
    case "ForStatement":
    case "ForInStatement":
    case "ForOfStatement": {
      const head = node.type === "ForStatement" ? node.init : node.left;
      const s = head && head.type === "VariableDeclaration" && head.kind !== "var" ? new Scope(scope, head.declarations.flatMap((d) => patNames(d.id))) : scope;
      for (const k of ["init", "left", "right", "test", "update", "body"]) if (node[k]) w(node[k], s);
      return;
    }
    case "CatchClause": {
      const s = new Scope(scope, node.param ? patNames(node.param) : []);
      if (node.param) pattern(node.param, s, ref);
      w(node.body, s);
      return;
    }
    case "VariableDeclarator":
      pattern(node.id, scope, ref);
      w(node.init);
      return;
    case "AssignmentExpression":
      w(node.left);
      w(node.right);
      return;
    case "ObjectPattern":
    case "ArrayPattern":
    case "AssignmentPattern":
    case "RestElement":
      // a pattern in an assignment target: its identifiers are references
      if (node.type === "ObjectPattern")
        for (const p of node.properties) {
          if (p.type === "RestElement") w(p.argument);
          else {
            if (p.computed) w(p.key);
            w(p.value);
          }
        }
      else if (node.type === "ArrayPattern") w(node.elements);
      else if (node.type === "AssignmentPattern") {
        w(node.left);
        w(node.right);
      } else w(node.argument);
      return;
    default:
      for (const k of Object.keys(node)) if (k !== "type" && k !== "start" && k !== "end") w(node[k]);
  }
}

// a binding pattern: the names are bindings (not references), defaults and computed keys are references
function pattern(p, scope, ref) {
  if (!p) return;
  if (p.type === "Identifier") return;
  if (p.type === "ObjectPattern")
    for (const q of p.properties) {
      if (q.type === "RestElement") pattern(q.argument, scope, ref);
      else {
        if (q.computed) walk(q.key, scope, ref);
        pattern(q.value, scope, ref);
      }
    }
  else if (p.type === "ArrayPattern") for (const q of p.elements) pattern(q, scope, ref);
  else if (p.type === "AssignmentPattern") {
    pattern(p.left, scope, ref);
    walk(p.right, scope, ref);
  } else if (p.type === "RestElement") pattern(p.argument, scope, ref);
  else walk(p, scope, ref);
}

export function graph(text) {
  let body = text;
  if (text.startsWith(META_HEAD)) {
    const i = text.indexOf(META_TAIL);
    if (i < 0) throw new Error("no `};` line closes the meta block");
    body = text.slice(i + META_TAIL.length);
  }
  const code = WRAP + body + "\n}\n";
  const ast = acorn.parse(code, { ecmaVersion: "latest", sourceType: "script" });
  const fn = ast.body[0];
  const stmts = fn.body.body;
  const topNames = [...varNames(stmts, [], false), ...lexNames(stmts)];
  const root = new Scope(null, []);
  const top = new Scope(root, topNames.concat(["arguments"]));
  const free = new Set();
  // 8.10.0: the top-level names a function body writes (assigns, updates, deletes from, or mutates in place)
  const mutated = new Set();
  MUT.on = (id, scope) => {
    if (scope.has(id.name) === top) mutated.add(id.name);
  };
  const items = stmts.map((st) => {
    const names = [];
    if (st.type === "FunctionDeclaration" || st.type === "ClassDeclaration") names.push(st.id.name);
    else if (st.type === "VariableDeclaration") for (const d of st.declarations) patNames(d.id, names);
    const refs = new Set();
    const mine = new Set();
    walk(st, top, (name, found) => {
      if (found === top) refs.add(name);
      else if (!found) {
        free.add(name);
        mine.add(name);
      }
    });
    for (const n of names) refs.delete(n);
    return { names, type: st.type, bytes: Buffer.byteLength(code.slice(st.start, st.end)) + 1, refs: [...refs].sort(), free: [...mine].sort() };
  });
  MUT.on = null;
  return { items, free: [...free].sort(), mutated: [...mutated].sort(), acorn: acorn.version };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    try {
      process.stdout.write(JSON.stringify(JSON.parse(input).map(graph)));
    } catch (e) {
      process.stderr.write(String(e && e.stack) + "\n");
      process.exit(1);
    }
  });
}
