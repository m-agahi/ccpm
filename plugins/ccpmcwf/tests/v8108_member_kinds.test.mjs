// ccpmcwf 8.10.8 (yaadgaar #184, #188): changed_defs.py member kinds and the Allman step.
// #184: the callers gate greps -w each recorded name, so a class record covers no `obj.member` caller.
// These member kinds were recorded as their class only; now the member's own name is recorded too. The
// class record stays (the member is recorded in addition, so no name the 8.10.7 program recorded is
// dropped: ADR-0645):
// 1. C# block-bodied generic methods (`public T Get<T>(int x) {`, a `where` clause with an Allman `{`,
//    no modifier: `T Get<T>(int x) {` in a class body).
// 2. C# expression-bodied members with no access modifier (`int M() => 1;`, `int P => x;`), in a
//    class body only (a local function in a method body is no member).
// 3. C# tuple return types (`public (int a, int b) M() {`).
// 4. C# attributes on the member's line (`[Obsolete] public void M() {`).
// 5. C# expression-bodied properties with `=>` at the end of the line.
// 6. C# type declarations with modifiers KEYWORD_DEF does not list (`public partial class Foo : Bar`).
// 7. C# and C++ conversion operators to a keyword type (`operator int(`): C_FUNC read the name `int`.
//    A type keyword is no name the callers gate can grep: the line is unproven (ADR-1575).
// 8. TS/JS class-property arrow functions (`handle = () => {`) in a class body; a plain assignment
//    `x = () => {` in a method body is no definition.
// 9. Swift computed properties (`var x: Int {`; not an opaque `some` type: `var body: some View`) and
//    Kotlin properties with a getter.
// #188: in brace languages enclosing() stepped over a line holding only `{` and took the line above as
// the block header, so `const a = 1;\n{\n  x();\n}` named `a`. A line above that ends a statement (a
// `;` at its end, or a close-only line) owns no Allman block; a K&R C parameter list does. Known limit:
// with no `;` (JS with no semicolons) the 8.10.7 reading stays.
// Review of PR #167: a `)` alone (the close of a multi-line signature) ends no statement, so its lone
// `{` still leads to the header; a member-kind name over the callers gate's read budget for one symbol
// (200 git grep -w hits) is not recorded, its owner is (the 8.10.7 reading).
// These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { SCRIPTS_SRC, SRC_PATH, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after, extra = {}) {
  const wt = scratchRepo("fleet-8108-");
  try {
    for (const [p, t] of Object.entries(extra)) writeFileSync(join(wt, p), t);
    writeFileSync(join(wt, path), before);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD").trim();
    writeFileSync(join(wt, path), after);
    sh(wt, "git", "add", "-A");
    const tree = sh(wt, "git", "write-tree").trim();
    const r = spawnSync("python3", ["-I", PROG, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout);
    return { defs: o.defs.map((d) => d.name + "@" + d.at).sort(), unattributed: o.unattributed, unproven: o.unproven };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const rep = (s, a, b) => {
  assert.ok(s.includes(a), a);
  return s.replace(a, b);
};
const edit = (path, s, a, b) => defsOf(path, s, rep(s, a, b));

test("8.10.8 (#184.1): C# block-bodied generic methods are named, the class stays", { skip: !HAVE_PY }, () => {
  const W = "class A {\n    public T Get<T>(int x) where T : new()\n    {\n        return Make<T>(x);\n    }\n}\n";
  assert.deepEqual(edit("A.cs", W, "Make<T>(x)", "Make<T>(x + 1)").defs, ["A@A.cs:1", "Get@A.cs:2"], "where clause, Allman");
  const B = "class A {\n    public T Get<T>(int x) {\n        return Make<T>(x);\n    }\n}\n";
  assert.deepEqual(edit("A.cs", B, "Make<T>(x)", "Make<T>(x + 1)").defs, ["A@A.cs:1", "Get@A.cs:2"], "block body");
  const N = "class A {\n    T Get<T>(int x) {\n        return Make<T>(x);\n    }\n}\n";
  assert.deepEqual(edit("A.cs", N, "Make<T>(x)", "Make<T>(x + 1)").defs, ["A@A.cs:1", "Get@A.cs:2"], "no modifier");
  const H = "class A {\n    public async Task<T> Get<T, U>(U x) where T : class {\n        return await Make<T>(x);\n    }\n}\n";
  assert.deepEqual(edit("A.cs", H, "Make<T>(x)", "Make<T>(null)").defs, ["A@A.cs:1", "Get@A.cs:2"], "async, two type parameters");
  // the header line itself changed
  assert.deepEqual(edit("A.cs", B, "Get<T>(int x)", "Get<T>(long x)").defs, ["A@A.cs:1", "Get@A.cs:2"], "header edit");
});

test("8.10.8 (#184.2, #184.5): C# expression-bodied members with no access modifier or with => at the end of the line", { skip: !HAVE_PY }, () => {
  const S = "class A {\n    int M() => 1;\n    int P => x;\n    static int S() => 2;\n    void Q() {\n    }\n}\n";
  assert.deepEqual(edit("A.cs", S, "M() => 1", "M() => 3").defs, ["A@A.cs:1", "M@A.cs:2"], "method");
  assert.deepEqual(edit("A.cs", S, "P => x", "P => y").defs, ["A@A.cs:1", "P@A.cs:3"], "property");
  assert.deepEqual(edit("A.cs", S, "S() => 2", "S() => 4").defs, ["A@A.cs:1", "S@A.cs:4"], "static method");
  const E = "class A {\n    public string P =>\n        Compute();\n}\n";
  assert.deepEqual(edit("A.cs", E, "Compute()", "Compute2()").defs, ["A@A.cs:1", "P@A.cs:2"], "=> at the end of the line");
  // a local function in a method body is no member: the method only
  const L = "class A {\n    public int M() {\n        int Add(int a) => a + 1;\n        return Add(1);\n    }\n}\n";
  assert.deepEqual(edit("A.cs", L, "a + 1;", "a + 2;").defs, ["M@A.cs:2"], "local function");
  // a switch-expression arm is no member
  const W = "class A {\n    public double Area(Shape s) {\n        return s switch {\n            Circle c => c.R,\n            _ => 0,\n        };\n    }\n}\n";
  assert.deepEqual(edit("A.cs", W, "c.R,", "c.R * 2,").defs, ["Area@A.cs:2"], "switch arm");
});

test("8.10.8 (#184.3, #184.4): C# tuple return types and attributes on the member's line", { skip: !HAVE_PY }, () => {
  const T = "class A {\n    public (int a, int b) M() {\n        return (1, 2);\n    }\n}\n";
  assert.deepEqual(edit("A.cs", T, "(1, 2)", "(2, 1)").defs, ["A@A.cs:1", "M@A.cs:2"], "tuple return");
  const T2 = "class A {\n    (int, string)? N(int x) => (x, \"\");\n}\n";
  assert.deepEqual(edit("A.cs", T2, "(x, \"\")", "(x, \"a\")").defs, ["A@A.cs:1", "N@A.cs:2"], "nullable tuple, expression body");
  const At = "class A {\n    [Obsolete] public void M() {\n        x = 1;\n    }\n}\n";
  assert.deepEqual(edit("A.cs", At, "x = 1", "x = 2").defs, ["A@A.cs:1", "M@A.cs:2"], "attribute");
  const At2 = "class A {\n    [Foo(\"]\"), Bar] [Baz] public int P { get; set; }\n}\n";
  assert.deepEqual(edit("A.cs", At2, "get; set;", "get; init;").defs, ["A@A.cs:1", "P@A.cs:2"], "attributes, accessor list");
});

test("8.10.8 (#184.6): C# type declarations with partial, sealed or other modifiers are named", { skip: !HAVE_PY }, () => {
  const P = "namespace N\n{\n    public partial class Foo : Bar\n    {\n        private int x = 1;\n    }\n}\n";
  const o = edit("A.cs", P, "x = 1", "x = 2");
  assert.ok(o.defs.includes("Foo@A.cs:3"), JSON.stringify(o));
  const S = "namespace N;\n\npublic sealed partial record Foo(int X) : Bar\n{\n    private int x = 1;\n}\n";
  const o2 = edit("A.cs", S, "x = 1", "x = 2");
  assert.ok(o2.defs.includes("Foo@A.cs:3"), JSON.stringify(o2));
});

test("8.10.8 (#184.7): a conversion operator to a keyword type records no type keyword; its change is unproven", { skip: !HAVE_PY }, () => {
  const C = "class Foo {\n    public static implicit operator int(Foo f) {\n        return f.v;\n    }\n}\n";
  const o = edit("A.cs", C, "return f.v", "return f.w");
  assert.ok(!o.defs.some((d) => d.startsWith("int@")), JSON.stringify(o));
  assert.ok(o.unproven.length > 0, JSON.stringify(o));
  const X = "struct S {\n    explicit operator bool() const {\n        return v;\n    }\n};\n";
  const o2 = edit("a.cpp", X, "return v", "return !v");
  assert.ok(!o2.defs.some((d) => d.startsWith("bool@")), JSON.stringify(o2));
  assert.ok(o2.unproven.length > 0, JSON.stringify(o2));
  // a conversion to a named type keeps its 8.10.7 reading (the target type name)
  const U = "class Foo {\n    public static explicit operator Bar(Foo f) {\n        return f.b;\n    }\n}\n";
  assert.deepEqual(edit("A.cs", U, "return f.b", "return null").defs, ["Bar@A.cs:2"], "a named target type");
});

test("8.10.8 (#184.8): a TS/JS class-property arrow function is named; an assignment in a method body is not", { skip: !HAVE_PY }, () => {
  const T = "class A {\n  handle = () => {\n    x();\n  };\n\n  private load = async (y: number): Promise<void> => {\n    z(y);\n  };\n}\n";
  assert.deepEqual(edit("a.ts", T, "x();", "x(1);").defs, ["A@a.ts:1", "handle@a.ts:2"], "property arrow");
  assert.deepEqual(edit("a.ts", T, "z(y);", "z(y + 1);").defs, ["A@a.ts:1", "load@a.ts:6"], "private async property arrow");
  const J = "export class A extends B {\n  static #run = function () {\n    x();\n  };\n}\n";
  assert.deepEqual(edit("a.js", J, "x();", "x(1);").defs, ["A@a.js:1", "run@a.js:2"], "static private function property");
  // a plain assignment inside a method body is no definition: the method stays named
  const M = "class A {\n  m() {\n    x = () => {\n      y();\n    };\n  }\n}\n";
  assert.deepEqual(edit("a.ts", M, "y();", "y(1);").defs, ["m@a.ts:2"], "assignment in a method");
  const F = "function f() {\n  cb = () => {\n    y();\n  };\n}\n";
  assert.deepEqual(edit("a.js", F, "y();", "y(1);").defs, ["f@a.js:1"], "assignment in a function");
});

test("8.10.8 (#184.9): Swift computed properties and Kotlin property getters are named", { skip: !HAVE_PY }, () => {
  const S = "class A {\n    var x: Int {\n        return 1\n    }\n\n    public static var y: [String: Int] {\n        get { return [:] }\n    }\n}\n";
  assert.deepEqual(edit("a.swift", S, "return 1", "return 2").defs, ["A@a.swift:1", "x@a.swift:2"], "computed var");
  assert.deepEqual(edit("a.swift", S, "return [:]", "return [\"a\": 1]").defs, ["A@a.swift:1", "y@a.swift:6"], "public static var, get block");
  // an opaque-type requirement (`var body: some View {`) is not named: the framework calls it, no code
  const V = "struct V: View {\n    var body: some View {\n        Text(\"a\")\n    }\n}\n";
  assert.deepEqual(edit("a.swift", V, "Text(\"a\")", "Text(\"b\")").defs, ["V@a.swift:1"], "SwiftUI body");
  // a local computed var in a function body is no member
  const L = "func f() -> Int {\n    var x: Int {\n        return 1\n    }\n    return x\n}\n";
  assert.deepEqual(edit("a.swift", L, "return 1", "return 2").defs, ["f@a.swift:1"], "local computed var");
  const K = "class A {\n    val x: Int\n        get() = 1\n\n    override var y: String = \"\"\n        set(v) {\n            field = v\n        }\n}\n";
  assert.deepEqual(edit("a.kt", K, "get() = 1", "get() = 2").defs, ["A@a.kt:1", "x@a.kt:2"], "val with a getter");
  assert.deepEqual(edit("a.kt", K, "field = v", "field = v.trim()").defs, ["A@a.kt:1", "y@a.kt:5"], "var with a setter");
});

test("8.10.8 (#188): a lone { after a line that ends a statement is no Allman body of that line", { skip: !HAVE_PY }, () => {
  const B = "const a = 1;\n{\n  x();\n}\n";
  const o = edit("a.js", B, "x();", "x(1);");
  assert.deepEqual(o.defs, [], JSON.stringify(o));
  assert.ok(o.unattributed.length > 0 || o.unproven.length > 0, JSON.stringify(o));
  // its closer is a changed line of its own (module-level with the proof), not nothing; the closer of
  // a module-level `if` keeps the 8.10.7 reading (nothing named)
  const oc = defsOf("a.js", B + "if (q) {\n  y();\n}\n", (B + "if (q) {\n  y();\n}\n").replace(/^}$/gm, "} "));
  assert.deepEqual(oc, { defs: [], unattributed: ["a.js:4"], unproven: [] }, "closers");
  const C = "static int a = 1;\n{\n    x();\n}\n";
  assert.deepEqual(edit("a.c", C, "x();", "x(1);").defs, [], "C");
  // a header above the lone { still owns it: a definition, a control header, a multi-line signature,
  // a C# constructor initializer
  const F = "void f()\n{\n    g();\n}\n";
  assert.deepEqual(edit("a.c", F, "g();", "h();").defs, ["f@a.c:1"], "Allman function");
  const I = "class Foo {\n    public Foo(int x)\n        : base(x)\n    {\n        g();\n    }\n}\n";
  assert.deepEqual(edit("A.cs", I, "g();", "h();").defs, ["Foo@A.cs:2"], "constructor initializer");
  const P = "int f(int a,\n      int b)\n{\n    g();\n}\n";
  assert.deepEqual(edit("a.c", P, "g();", "h();").defs, ["f@a.c:1"], "multi-line signature");
  const K = "class A\n{\n    void m()\n    {\n        if (x)\n        {\n            g();\n        }\n    }\n}\n";
  assert.deepEqual(edit("A.java", K, "g();", "h();").defs, ["m@A.java:3"], "control header");
  // review of PR #167: a multi-line signature whose ) closes alone on its line still owns the lone {
  const MC = "int helper(\n    int a,\n    int b\n)\n{\n    int x = a + 1;\n    return x + b;\n}\n";
  assert.deepEqual(edit("a.c", MC, "a + 1", "a + 2").defs, ["helper@a.c:1"], "C, ) alone");
  const MS = "namespace N\n{\n    public class C\n    {\n        public int Get(\n            int a,\n            int b\n        )\n        {\n            var x = a + 1;\n            return x + b;\n        }\n    }\n}\n";
  assert.deepEqual(edit("B.cs", MS, "a + 1", "a + 2").defs, ["Get@B.cs:5"], "C#, ) alone");
  const MJ = "function load(\n  a,\n  b,\n)\n{\n  const x = a + 1;\n  return x + b;\n}\n";
  assert.deepEqual(edit("a.js", MJ, "a + 1", "a + 2").defs, ["load@a.js:1"], "JS, ) alone");
  // a K&R C parameter declaration list ends in ; but its header owns the block
  const KR = "int f(a)\n  int a;\n{\n  g();\n}\n";
  assert.deepEqual(edit("a.c", KR, "g();", "h();").defs, ["f@a.c:1"], "K&R C");
  // known limit: with no ; (JS with no semicolons) the line above still reads as the owner (as 8.10.7)
  const NS = "const a = 1\n{\n  x()\n}\n";
  assert.deepEqual(edit("a.js", NS, "x()", "x(1)").defs, ["a@a.js:1"], "no semicolon: the 8.10.7 reading");
});

// review of PR #167 (R5): a member-kind name over the callers gate's read budget for one symbol is not
// recorded (the plan check would ask for a map of every hit); its owner stays recorded and checked:
// the 8.10.7 reading. A name at the budget is recorded and goes through the normal caller map.
test("8.10.8 (#184, R5): a member-kind name over the caller read budget falls back to its owner", { skip: !HAVE_PY }, () => {
  const K = "class A {\n    val shift: Int\n        get() = 1\n}\n";
  const uses = (n) => Array.from({ length: n }, (_, i) => "val v" + i + " = a.shift\n").join("");
  const over = defsOf("a.kt", K, rep(K, "get() = 1", "get() = 2"), { "u.kt": uses(200) });
  // 200 uses + the declaration line: 201 hits, over 200
  assert.deepEqual(over.defs, ["A@a.kt:1"], "over budget: the owner only");
  assert.deepEqual(over.unproven, [], "over budget: no unproven line");
  const at = defsOf("a.kt", K, rep(K, "get() = 1", "get() = 2"), { "u.kt": uses(199) });
  assert.deepEqual(at.defs, ["A@a.kt:1", "shift@a.kt:2"], "at the budget: the member is named");
  // a plain method keeps its 8.10.7 reading whatever its hit count (only member kinds fall back)
  const F = "class A {\n    fun shift(): Int {\n        return 1\n    }\n}\n";
  const callers = Array.from({ length: 250 }, (_, i) => "val v" + i + " = a.shift()\n").join("");
  assert.deepEqual(defsOf("a.kt", F, rep(F, "return 1", "return 2"), { "u.kt": callers }).defs, ["shift@a.kt:2"], "a method");
});

test("8.10.8 (R5): changed_defs' member hit budget is the engine's read budget for one symbol", () => {
  const py = readFileSync(join(SCRIPTS_SRC, "changed_defs.py"), "utf8");
  const src = readFileSync(SRC_PATH, "utf8");
  const n = (re, t) => Number((t.match(re) || [])[1]);
  assert.equal(n(/^MEMBER_HIT_BUDGET = (\d+)$/m, py), n(/^const CALLER_READ_BUDGET = (\d+);$/m, src) * n(/^const CALLER_PAGE = (\d+);$/m, src));
});
