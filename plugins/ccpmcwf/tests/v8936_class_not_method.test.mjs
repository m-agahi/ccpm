// ccpmcwf 8.9.36 (yaadgaar #179): the callers gate greps -w for each recorded name. A class record
// covers the sites that spell the class, not `obj.method()` callers. So every outcome where
// changed_defs.py records the class and not the changed member fails open for that member's callers.
// Shapes fixed here:
// 1. Python: a column-0 statement added inside a class tail (def, class, if, try, with) takes the base
//    methods after it out of the class (`C().m()` raises AttributeError). Each base definition that
//    moved is now named itself; a moved non-definition statement (a class attribute) is unproven.
//    A nested def in a function body is local and is not named.
// 2. Java / C / C++ / C#: a member whose header starts with `void` (no modifier), and a Java generic
//    method (`<T> T m(`), are read as definitions.
// 3. C#: properties (`{ get; set; }`, a block body, an Allman body), expression-bodied properties and
//    methods (`=> x;`) are read as definitions; a switch-expression arm (`Circle c => c.R,`) is not.
// 4. TypeScript: a generic method (`foo<T>(x: T): T {`) is read as a definition.
// These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8936-");
  try {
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
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: o.unattributed, unproven: o.unproven };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const rep = (s, a, b) => {
  assert.ok(s.includes(a), a);
  return s.replace(a, b);
};
const has = (o, d, msg) => assert.ok(o.defs.includes(d), msg + ": " + JSON.stringify(o));
const hasNot = (o, d, msg) => assert.ok(!o.defs.includes(d), msg + ": " + JSON.stringify(o));
const none = { defs: [], unattributed: [], unproven: [] };

const P = "class C:\n    def a(self):\n        return 1\n\n    def m(self):\n        return 2\n";
const P2 = "class C:\n    def a(self):\n        return 1\n\n    def m(self):\n        return 2\n\n    @dec\n    def n(self):\n        return 3\n";

test("8.9.36 (#179): a column-0 Python statement added in a class tail names each base method it takes", { skip: !HAVE_PY }, () => {
  for (const [k, ins] of [
    ["def", "def zz():\n    return 1\n\n"],
    ["def, no blank line", "def zz():\n    return 1\n"],
    ["class", "class Z:\n    pass\n\n"],
    ["if", "if X:\n    pass\n"],
    ["try", "try:\n    pass\nexcept E:\n    pass\n"],
    ["with", "with X:\n    pass\n"],
  ]) {
    has(defsOf("a.py", P, rep(P, "    def m", ins + "    def m")), "m@a.py:5", k);
  }
  const o = defsOf("a.py", P2, rep(P2, "    def m", "def zz():\n    return 1\n\n    def m"));
  has(o, "m@a.py:5", "two-method tail: m");
  has(o, "n@a.py:9", "two-method tail: the decorated n");
  const PD = "class C:\n    def a(self):\n        return 1\n\n    @dec\n    def m(self):\n        return 2\n";
  has(defsOf("a.py", PD, rep(PD, "    @dec", "def zz():\n    return 1\n\n    @dec")), "m@a.py:6", "a decorated tail method");
  const PN = "class O:\n    class C:\n        def a(self):\n            return 1\n\n        def m(self):\n            return 2\n";
  has(defsOf("a.py", PN, rep(PN, "        def m", "    def zz(self):\n        return 1\n\n        def m")), "m@a.py:6", "nested class, a column-4 def");
  // the class header rewritten into a class C that ends early and a new class D that takes the tail
  const PK = "class C:\n    def a(self):\n        return 1\n\n    def m(self):\n        return 2\n";
  const ok = defsOf("a.py", PK, rep(PK, "class C:\n", "class C:\n    pass\n\n\nclass D:\n"));
  has(ok, "a@a.py:2", "the tail moved to a new class D while C stays");
  // a module-level block (conditional defs) is callable from outside too
  const PM = "if X:\n    def a():\n        return 1\n\n    def m():\n        return 2\n";
  has(defsOf("a.py", PM, rep(PM, "    def m", "def zz():\n    return 1\n\n    def m")), "m@a.py:5", "module-level if block");
  // a moved class attribute has no name the gate can grep: unproven
  const PA = "class C:\n    def a(self):\n        return 1\n\n    x = 1\n";
  const oa = defsOf("a.py", PA, rep(PA, "    x = 1", "def zz():\n    return 1\n\n    x = 1"));
  assert.ok(oa.unproven.length > 0, "moved class attribute: " + JSON.stringify(oa));
});

test("8.9.36 (#179): Python hunks that keep each method in its class record no method", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("a.py", P, P + "\n\ndef zz():\n    return 1\n"), none, "column-0 def at the end");
  assert.deepEqual(defsOf("a.py", P, rep(P, "    def m", "    def zz(self):\n        return 1\n\n    def m")), none, "a member in the class");
  const PB = "class C(B):\n    def a(self):\n        return 1\n\n    def m(self):\n        return 2\n";
  assert.deepEqual(defsOf("a.py", PB, rep(PB, "class C(B):", "class C(B2):")).defs, ["C@a.py:1"], "a class header edit");
  // a renamed class: every caller spells the recorded base name
  assert.deepEqual(defsOf("a.py", PB, rep(PB, "class C(B):", "class D(B):")).defs, ["C@a.py:1"], "a class rename");
  const PE = "try:\n    import x\nexcept ImportError:\n\n    def f():\n        return 1\n";
  assert.deepEqual(defsOf("a.py", PE, rep(PE, "except ImportError:", "except Exception:")).defs, [], "an edited except clause");
  // a nested def is local to its function: a member added mid-body that takes it names the function only
  const PL = "class A:\n    def x(self):\n        a = 1\n        def inner():\n            return 2\n        return inner()\n";
  hasNot(defsOf("a.py", PL, rep(PL, "        a = 1\n", "        a = 1\n    def y(self):\n")), "inner@a.py:4", "a nested local def");
  const PF = "def f(x):\n    def g():\n        return 1\n    return g()\n";
  assert.deepEqual(defsOf("a.py", PF, rep(PF, "def f(x):", "def f(x, y=0):")).defs, ["f@a.py:1"], "a def header edit");
});

test("8.9.36 (#179): Java and C-family members that start with void, and Java generic methods, are definitions", { skip: !HAVE_PY }, () => {
  const J = "class A {\n    void a() {\n    }\n\n    void m() {\n        int x = 1;\n    }\n}\n";
  assert.deepEqual(defsOf("A.java", J, rep(J, "int x = 1", "int x = 2")).defs, ["m@A.java:5"], "package-private void");
  const J2 = "class A {\n    void m()\n        throws Exception {\n        int x = 1;\n    }\n}\n";
  assert.deepEqual(defsOf("A.java", J2, rep(J2, "int x = 1", "int x = 2")).defs, ["m@A.java:2"], "void with throws");
  const J3 = "class A {\n    @Override\n    void m() {\n        x = 1;\n    }\n}\n";
  assert.deepEqual(defsOf("A.java", J3, rep(J3, "x = 1", "x = 2")).defs, ["m@A.java:3"], "annotated void");
  const J4 = "class A {\n    <T> T m(T x) {\n        return x;\n    }\n\n    public static <K, V> Map<K, V> n(K k) {\n        return null;\n    }\n}\n";
  assert.deepEqual(defsOf("A.java", J4, rep(J4, "return x", "return null")).defs, ["m@A.java:2"], "generic method");
  assert.deepEqual(defsOf("A.java", J4, rep(J4, "return null;\n    }\n}", "return Map.of();\n    }\n}")).defs, ["n@A.java:6"], "public static generic method");
  const C = "class A {\npublic:\n    void m() {\n        x = 1;\n    }\n};\n";
  assert.deepEqual(defsOf("a.cpp", C, rep(C, "x = 1", "x = 2")).defs, ["m@a.cpp:3"], "C++ void method");
  // statements in a body are never headers
  const S = "class A {\n    void m() {\n        foo(1);\n        if (x) {\n            bar(2);\n        } else if (y) {\n            baz(3);\n        }\n        throw new E(\n            4);\n    }\n\n    int n() {\n        return foo(\n            5);\n    }\n}\n";
  assert.deepEqual(defsOf("A.java", S, rep(S, "baz(3)", "baz(4)")).defs, ["m@A.java:2"], "else if");
  assert.deepEqual(defsOf("A.java", S, rep(S, "    4);", "    5);")).defs, ["m@A.java:2"], "throw new E(");
  assert.deepEqual(defsOf("A.java", S, rep(S, "    5);", "    6);")).defs, ["n@A.java:13"], "return foo(");
  const V = "void f(void) {\n    g();\n}\n";
  assert.deepEqual(defsOf("a.c", V, rep(V, "g();", "h();")).defs, ["f@a.c:1"], "C void function");
});

test("8.9.36 (#179): C# properties and expression-bodied members are definitions", { skip: !HAVE_PY }, () => {
  const S = "class A {\n    public int P { get; set; }\n    public int M() {\n        return 1;\n    }\n}\n";
  assert.deepEqual(defsOf("A.cs", S, rep(S, "{ get; set; }", "{ get; private set; }")).defs, ["P@A.cs:2"], "auto property");
  const S0 = "class A {\n    int P { get; set; }\n}\n";
  assert.deepEqual(defsOf("A.cs", S0, rep(S0, "{ get; set; }", "{ get; }")).defs, ["P@A.cs:2"], "auto property, no modifier");
  const S2 = "class A {\n    public int P => x;\n    public int Q { get; }\n}\n";
  assert.deepEqual(defsOf("A.cs", S2, rep(S2, "=> x", "=> y")).defs, ["P@A.cs:2"], "expression-bodied property");
  const S3 = "class A {\n    public int M() => 1;\n    public T N<T>(T t) => t;\n}\n";
  assert.deepEqual(defsOf("A.cs", S3, rep(S3, "=> 1", "=> 2")).defs, ["M@A.cs:2"], "expression-bodied method");
  assert.deepEqual(defsOf("A.cs", S3, rep(S3, "=> t", "=> default")).defs, ["N@A.cs:3"], "expression-bodied generic method");
  const S4 = "class A {\n    public int P\n    {\n        get { return 1; }\n    }\n}\n";
  assert.deepEqual(defsOf("A.cs", S4, rep(S4, "return 1", "return 2")).defs, ["P@A.cs:2"], "Allman property");
  const S5 = "class A {\n    public Dictionary<string, int> P {\n        get { return d; }\n        private set { d = value; }\n    }\n}\n";
  assert.deepEqual(defsOf("A.cs", S5, rep(S5, "d = value", "d = null")).defs, ["P@A.cs:2"], "block property, generic type, private set");
  // a switch-expression arm is no definition
  const W = "class A {\n    public double Area(Shape s) {\n        return s switch {\n            Circle c => c.R,\n            _ => 0,\n        };\n    }\n}\n";
  assert.deepEqual(defsOf("A.cs", W, rep(W, "c.R,", "c.R * 2,")).defs, ["Area@A.cs:2"], "switch arm");
  const L = "class A {\n    public void M() {\n        var q = from x in xs\n            select x;\n    }\n}\n";
  assert.deepEqual(defsOf("A.cs", L, rep(L, "select x", "select x + 1")).defs, ["M@A.cs:2"], "LINQ select");
});

test("8.9.36 (#179): a TypeScript generic method is a definition", { skip: !HAVE_PY }, () => {
  const T = "class A {\n    foo<T>(x: T): T {\n        return x;\n    }\n}\n";
  assert.deepEqual(defsOf("a.ts", T, rep(T, "return x", "return x!")).defs, ["foo@a.ts:2"]);
  const T2 = "class A {\n    private async bar<K extends string, V>(k: K): Promise<V> {\n        return f(k);\n    }\n}\n";
  assert.deepEqual(defsOf("a.ts", T2, rep(T2, "f(k)", "g(k)")).defs, ["bar@a.ts:2"]);
});
