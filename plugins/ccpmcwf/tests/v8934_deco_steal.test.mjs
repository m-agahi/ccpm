// ccpmcwf 8.9.34 (yaadgaar #175): a decorator or annotation belongs to the next statement. A new
// member inserted between a base decorator and its definition takes the decorator, and the base
// definition loses it (`A().m1()` changes from 99 to 5), but changed_defs.py recorded nothing, even
// in a file the plan does not name. The mirror shape (a member deleted between a decorator and the
// next definition) gives that definition a decorator it did not have. Now the decorator stack of the
// first base definition after each hunk (the decorator or annotation statements just above its
// header) is read in the base and in the NEW file; when the two differ, that definition is recorded.
// A new member inserted above a decorated base definition, with its own copy of the decorator, leaves
// the stack as it was and records nothing new. These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8934-");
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

const P1 = "class A:\n    def m0(self):\n        return 0\n\n    @dec\n    def m1(self):\n        return 5\n";
const P2 = "class A:\n    def m0(self):\n        return 0\n\n    @dec(\n        1,\n    )\n    def m1(self):\n        return 5\n";
const MZ = "    def mz(self):\n        return 7\n\n";

test("8.9.34 (#175): a Python member inserted after a method decorator names the decorated method", { skip: !HAVE_PY }, () => {
  has(defsOf("m.py", P1, rep(P1, "    @dec\n", "    @dec\n" + MZ)), "m1@m.py:6", "single-line decorator");
  has(defsOf("m.py", P2, rep(P2, "    )\n", "    )\n" + MZ)), "m1@m.py:8", "multi-line decorator");
  const P3 = "class A:\n    def m0(self):\n        return 0\n\n    @dec\n    @dec2\n    def m1(self):\n        return 5\n";
  has(defsOf("m.py", P3, rep(P3, "    @dec\n", "    @dec\n" + MZ)), "m1@m.py:7", "between two decorators");
  const P4 = "class A:\n    @dec\n    # note\n    def m1(self):\n        return 5\n";
  has(defsOf("m.py", P4, rep(P4, "    # note\n", "    # note\n" + MZ)), "m1@m.py:4", "a comment between");
  const P5 = "class A:\n    class B:\n        @dec\n        def m1(self):\n            return 5\n";
  has(defsOf("m.py", P5, rep(P5, "        @dec\n", "        @dec\n        def mz(self):\n            return 7\n\n")), "m1@m.py:4", "nested class");
});

test("8.9.34 (#175): a Python member deleted between a decorator and the next method names that method", { skip: !HAVE_PY }, () => {
  const B = "class A:\n    @dec\n    def mz(self):\n        return 7\n\n    def m1(self):\n        return 5\n";
  has(defsOf("m.py", B, rep(B, MZ, "")), "m1@m.py:6", "mirror delete");
});

test("8.9.34 (#175): a member inserted between an annotation and its member in a brace language names that member", { skip: !HAVE_PY }, () => {
  const T = "class A {\n    m0() {\n        return 0;\n    }\n\n    @dec()\n    m1() {\n        return 5;\n    }\n}\n";
  const TZ = "    mz() {\n        return 7;\n    }\n\n";
  has(defsOf("a.ts", T, rep(T, "    @dec()\n", "    @dec()\n" + TZ)), "m1@a.ts:7", "TypeScript @dec()");
  const T2 = "class A {\n    m0() {\n        return 0;\n    }\n\n    @dec(\n        1,\n    )\n    m1() {\n        return 5;\n    }\n}\n";
  has(defsOf("a.ts", T2, rep(T2, "    )\n", "    )\n" + TZ)), "m1@a.ts:9", "TypeScript multi-line decorator");
  const TC = "function a() {\n    return 0;\n}\n\n@dec\nclass B {\n}\n";
  has(defsOf("a.ts", TC, rep(TC, "@dec\n", "@dec\nclass Z {\n}\n\n")), "B@a.ts:6", "TypeScript column-0 class");
  const AN = 'class A {\n}\n\n@Component({\n    selector: "x",\n})\nexport class B {\n}\n';
  has(defsOf("a.ts", AN, rep(AN, "})\n", "})\nexport class Z {\n}\n\n")), "B@a.ts:7", "TypeScript multi-line object decorator");
  const TF = "class A {\n    m0() {\n        return 0;\n    }\n\n    @Input()\n    name: string;\n}\n";
  has(defsOf("a.ts", TF, rep(TF, "    @Input()\n", "    @Input()\n" + TZ)), "A@a.ts:1", "TypeScript field: its class");
  const K = 'class A {\n    fun m0() {\n    }\n\n    @Deprecated("x")\n    fun m1(): Int {\n        return 5\n    }\n}\n';
  has(defsOf("A.kt", K, rep(K, '    @Deprecated("x")\n', '    @Deprecated("x")\n    fun mz() {\n    }\n\n')), "m1@A.kt:6", "Kotlin annotation");
  const KC = 'fun a() {\n}\n\n@Deprecated("x")\nclass B {\n}\n';
  has(defsOf("a.kt", KC, rep(KC, '@Deprecated("x")\n', '@Deprecated("x")\nclass Z {\n}\n\n')), "B@a.kt:5", "Kotlin column-0 class");
  const J = 'class A {\n    void m0() {\n    }\n\n    @Override\n    public String toString() {\n        return "a";\n    }\n}\n';
  has(defsOf("A.java", J, rep(J, "    @Override\n", "    @Override\n    void mz() {\n    }\n\n")), "toString@A.java:6", "Java @Override");
  const R = "struct S;\n\nimpl S {\n    fn m0(&self) -> i32 {\n        0\n    }\n\n    #[inline(never)]\n    fn m1(&self) -> i32 {\n        5\n    }\n}\n";
  has(defsOf("a.rs", R, rep(R, "    #[inline(never)]\n", "    #[inline(never)]\n    fn mz(&self) -> i32 {\n        7\n    }\n\n")), "m1@a.rs:9", "Rust attribute in an impl");
  // a trailing // or /* */ comment on an annotation line is stepped over
  const TC2 = "class A {\n    @dec() // why\n    m1() {\n        return 5;\n    }\n}\n";
  has(defsOf("a.ts", TC2, rep(TC2, "// why\n", "// why\n" + TZ)), "m1@a.ts:3", "TypeScript @dec() // comment");
  const TM = "class A {\n    @dec( // a\n        1, /* b */\n    ) // c\n    m1() {\n        return 5;\n    }\n}\n";
  has(defsOf("a.ts", TM, rep(TM, "// c\n", "// c\n" + TZ)), "m1@a.ts:5", "TypeScript multi-line decorator with comments");
  const RC = "struct S;\n\nimpl S {\n    #[inline] // hot\n    fn m1(&self) -> i32 {\n        5\n    }\n}\n";
  has(defsOf("a.rs", RC, rep(RC, "// hot\n", "// hot\n    fn mz(&self) -> i32 {\n        7\n    }\n\n")), "m1@a.rs:5", "Rust #[inline] // comment");
  const R2 = "fn m0() -> i32 {\n    0\n}\n\n#[cfg(test)]\nfn m1() -> i32 {\n    5\n}\n";
  has(defsOf("a.rs", R2, rep(R2, "#[cfg(test)]\n", "#[cfg(test)]\nfn mz() -> i32 {\n    7\n}\n\n")), "m1@a.rs:6", "Rust column-0 attribute");
});

test("8.9.34 (#175): a C# member inserted after an attribute, or deleted from under it, names the attributed member", { skip: !HAVE_PY }, () => {
  const H = "using System;\n\npublic class C\n{\n    public int a = 1;\n\n";
  const T = "    public void M()\n    {\n    }\n}\n";
  const Z = "    public int z = 2;\n";
  for (const [k, attr, at] of [
    ["[Obsolete(\"x\")]", '    [Obsolete("x")]\n', 8],
    ["[A][B]", "    [A][B]\n", 8],
    ["[A, B]", "    [A, B]\n", 8],
    ["[return: X]", "    [return: X]\n", 8],
    ["multi-line args", '    [Obsolete(\n        "x",\n        true)]\n', 10],
    ["// comment", "    [Obsolete] // why\n", 8],
    ["/* */ comment", "    [Obsolete] /* c */\n", 8],
    ["two attribute lines", "    [A]\n    [B]\n", 9],
  ]) {
    has(defsOf("a.cs", H + attr + T, H + attr + Z + T), "M@a.cs:" + at, "field steal " + k);
  }
  has(defsOf("a.cs", H + '    [Obsolete("x")]\n' + Z + T, H + '    [Obsolete("x")]\n' + T), "M@a.cs:9", "field-delete mirror");
  has(defsOf("a.cs", H + "    [A]\n    [B]\n" + T, H + "    [B]\n    [A]\n" + T), "M@a.cs:9", "stacked attribute order swap");
  // a preprocessor directive line between an attribute and its member is stepped over
  const R = H + '    [Obsolete("x")]\n    #region R\n' + T.replace("}\n", "    #endregion\n}\n");
  has(defsOf("a.cs", R, rep(R, '    [Obsolete("x")]\n', '    [Obsolete("x")]\n' + Z)), "M@a.cs:9", "#region: a field before the directive");
  has(defsOf("a.cs", R, rep(R, "    #region R\n", "    #region R\n" + Z)), "M@a.cs:9", "#region: a field after the directive");
  const I = H + "#if DEBUG\n    [Conditional(\"DEBUG\")]\n#endif\n" + T;
  has(defsOf("a.cs", I, rep(I, "#endif\n", "#endif\n" + Z)), "M@a.cs:10", "#if: a field after #endif");
  // an array or indexer line is no attribute
  assert.deepEqual(defsOf("a.cs", H + "    int[] arr = new int[2];\n" + T, H + "    int[] arr = new int[2];\n" + Z + T).defs, ["C@a.cs:3"], "array line above a method");
  const N = H.replace("public int a = 1;", "public int[] a = new int[1];") + "    public void N()\n    {\n        a[0] = 1;\n    }\n\n" + T;
  assert.deepEqual(defsOf("a.cs", N, N.replace("        a[0] = 1;\n", "        a[0] = 1;\n        a[0] = 2;\n")).defs, ["N@a.cs:7"], "indexer line in a body");
  assert.deepEqual(defsOf("a.cs", H + '    [Obsolete("x")]\n' + T, H + Z + '    [Obsolete("x")]\n' + T).defs, ["C@a.cs:3"], "a field before the attribute");
});

test("8.9.34 (#175): a member inserted before the decorator, or one that keeps the stack, records nothing new", { skip: !HAVE_PY }, () => {
  const none = { defs: [], unattributed: [], unproven: [] };
  assert.deepEqual(defsOf("m.py", P1, rep(P1, "    @dec\n", MZ + "    @dec\n")), none, "Python: before the decorator");
  assert.deepEqual(defsOf("m.py", P1, P1 + "\n" + MZ.replace(/\n\n$/, "\n")), none, "Python: after the method");
  const SL = "class A:\n    @tool\n    def b(self):\n        return 5\n";
  assert.deepEqual(defsOf("m.py", SL, rep(SL, "    @tool\n", "    @tool\n    def nw(self):\n        return 7\n\n    @tool\n")).defs, ["A@m.py:1"], "Python: a decorated member above a decorated member");
  // git aligns this hunk after the base @tool; the added @tool keeps b's stack, which the hunk-end
  // decorator rule names as in 8.9.33
  assert.deepEqual(defsOf("m.py", SL, rep(SL, "    @tool\n", "    @tool\n    def nw(self):\n        return 7\n    @tool\n")).defs, ["b@m.py:3"], "Python: the same, aligned after the decorator");
  const T = "class A {\n    m0() {\n        return 0;\n    }\n\n    @dec()\n    m1() {\n        return 5;\n    }\n}\n";
  assert.deepEqual(defsOf("a.ts", T, rep(T, "    @dec()\n", "    mz() {\n        return 7;\n    }\n\n    @dec()\n")), none, "TypeScript: before the decorator");
  const TO = "class A {\n    m0() {\n        return 0;\n    }\n\n    @Input() name: string;\n}\n";
  assert.deepEqual(defsOf("a.ts", TO, rep(TO, "    @Input() name: string;\n", "    @Input() name: string;\n    mz() {\n        return 7;\n    }\n")), none, "TypeScript: a decorator on its member's line");
  const R = "struct S;\n\nimpl S {\n    #[inline(never)]\n    fn m1(&self) -> i32 {\n        5\n    }\n}\n";
  assert.deepEqual(defsOf("a.rs", R, rep(R, "    #[inline(never)]\n", "    fn mz(&self) -> i32 {\n        7\n    }\n\n    #[inline(never)]\n")), none, "Rust: before the attribute");
});

test("8.9.34 (#175): a hunk that removes the decorated definition's header keeps the 8.9.33 answer", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("m.py", P1, rep(P1, "    def m1(self):\n", "    def mz(self):\n")).defs, ["A@m.py:1", "m1@m.py:6"]);
});
