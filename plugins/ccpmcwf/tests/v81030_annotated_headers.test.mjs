// ccpmcwf 8.10.30 (yaadgaar #217): a line led by `}` (or another leading closer) whose code goes on
// past the first header place was read at that place only. Two gaps stayed after 8.10.24 (#205):
// 1. A header after leading annotations or attributes (`} @Override public void f() {`,
//    `} #[inline] fn f() {`, `} [Obsolete] public void F()`, `} #[Pure] public function f() {`) was not
//    read. Now the annotations are stripped (per language: `@Name(...)` for Java, Kotlin, Scala, Swift,
//    JS/TS; `#[...]` and `#![...]` for Rust and PHP; `[...]` for C#) and the header after them is named.
// 2. A second block opener on the line (`} else if (a > 1) { function f() {`), or code after a `;` at
//    the line's top level (`} const t = "}"; function f() {`), hid a header. Now the code after each
//    `{` and each top-level `;` is read too: a header there is named, and code there that is no
//    readable header makes the line unproven. A line with one `{` and no code after a top-level `;`
//    (`} else {`, `} catch (e) {`, `} finally {`, `} else if (x) {`, `} while (x);`, `});`, `}, {`,
//    `}).then(() => {`, `} else { return x; }`) keeps the 8.10.24 reading.
// No name is dropped: the 8.10.24 reading stays, and the new names are recorded as well.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function scan(path, before, after) {
  const wt = scratchRepo("fleet-81030-");
  try {
    mkdirSync(dirname(join(wt, path)), { recursive: true });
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

const body = (s) => s.replace("x = 1", "x = 2").replace("x := 1", "x := 2");

// [name, path, source, the definition the body edit must name]
const CASES = [
  ["Java } @Override", "a/C.java", "class C {\n    void a() {\n    } @Override public void f() {\n        int x = 1;\n    }\n}\n", "f@a/C.java:3"],
  ["Java } @A @B(...)", "a/C.java", 'class C {\n    void a() {\n    } @A @B(v = "a)", w = g(1)) public void f() {\n        int x = 1;\n    }\n}\n', "f@a/C.java:3"],
  ["Java } @a.b.C", "a/C.java", "class C {\n    void a() {\n    } @javax.annotation.Nonnull public String f() {\n        int x = 1;\n        return null;\n    }\n}\n", "f@a/C.java:3"],
  ["Kotlin } @JvmStatic", "a/C.kt", "class C {\n    fun a() {\n    } @JvmStatic fun f() {\n        val x = 1\n    }\n}\n", "f@a/C.kt:3"],
  ["Scala } @inline", "a/c.scala", "class C {\n  def a() = {\n  } @inline def f() = {\n    val x = 1\n  }\n}\n", "f@a/c.scala:3"],
  ["Swift } @objc", "a/c.swift", "class C {\n    func a() {\n    } @objc func f() {\n        let x = 1\n    }\n}\n", "f@a/c.swift:3"],
  ["TS } @dec() member", "a/c.ts", "class C {\n  a() {\n  } @dec() f() {\n    let x = 1\n  }\n}\n", "f@a/c.ts:3"],
  ["Rust } #[inline]", "a/lib.rs", "fn a() {\n} #[inline] fn f() {\n    let x = 1;\n}\n", "f@a/lib.rs:2"],
  ["Rust } two attributes", "a/lib.rs", 'fn a() {\n} #[cfg(feature = "x]")] #[inline(always)] pub fn f() {\n    let x = 1;\n}\n', "f@a/lib.rs:2"],
  ["Rust } #![...]", "a/lib.rs", "fn a() {\n} #![allow(dead_code)] fn f() {\n    let x = 1;\n}\n", "f@a/lib.rs:2"],
  ["C# } [Attr]", "a/C.cs", 'class C\n{\n    void A()\n    {\n    } [Obsolete("x]")] public void F()\n    {\n        int x = 1;\n    }\n}\n', "F@a/C.cs:5"],
  ["C# } [A][B]", "a/C.cs", "class C\n{\n    void A()\n    {\n    } [A] [B(1)] public void F()\n    {\n        int x = 1;\n    }\n}\n", "F@a/C.cs:5"],
  ["PHP } #[Attr]", "a/c.php", "<?php\nclass C {\n    function a() {\n    } #[Pure] public function f() {\n        $x = 1;\n    }\n}\n", "f@a/c.php:4"],
  ["Java ; @Override", "a/C.java", 'class C {\n    String S = "t"\n    ; @Override public void f() {\n        int x = 1;\n    }\n}\n', "f@a/C.java:3"],
  ["JS } else if { function", "a/c.js", "function g(a) {\n  if (a) {\n    h()\n  } else if (a > 1) { function f() {\n    let x = 1\n  }}\n}\n", "f@a/c.js:4"],
  ["JS } const t; function", "a/c.js", 'function a() {\n} const t = "}"; function f() {\n  let x = 1\n}\n', "f@a/c.js:2"],
  ["Java } int; void", "a/C.java", "class C {\n    void a() {\n    } int n = 1; void f() {\n        int x = 1;\n    }\n}\n", "f@a/C.java:3"],
];

for (const [name, path, src, want] of CASES) {
  test(`8.10.30 (#217): ${name}: a body edit names the hidden definition`, { skip: !HAVE_PY }, () => {
    const o = scan(path, src, body(src));
    assert.ok(o.defs.includes(want), JSON.stringify(o));
  });
}

test("8.10.30 (#217): a signature change on an annotated header line names that definition", { skip: !HAVE_PY }, () => {
  const J = "class C {\n    void a() {\n    } @Override public void f() {\n        int y = 1;\n    }\n}\n";
  assert.ok(scan("a/C.java", J, J.replace("void f()", "void f(int z)")).defs.includes("f@a/C.java:3"));
  const R = "fn a() {\n} #[inline] fn f() {\n    let y = 1;\n}\n";
  assert.ok(scan("a/lib.rs", R, R.replace("fn f()", "fn f(z: u8)")).defs.includes("f@a/lib.rs:2"));
});

test("8.10.30 (#217): no name is dropped: the outer owner is still named", { skip: !HAVE_PY }, () => {
  const J = "class C {\n    void a() {\n    } @Override public void f() {\n        int x = 1;\n    }\n}\n";
  assert.ok(scan("a/C.java", J, body(J)).defs.includes("C@a/C.java:1"));
  const E = "function g(a) {\n  if (a) {\n    h()\n  } else if (a > 1) { function f() {\n    let x = 1\n  }}\n}\n";
  assert.ok(scan("a/c.js", E, body(E)).defs.includes("g@a/c.js:1"));
});

test("8.10.30 (#217): a header shape after a second `{` or a top-level `;` that cannot be read is unproven", { skip: !HAVE_PY }, () => {
  // review of PR #187 (F2): only a header shape that is not read adds an unproven line
  const K = "class C {\n    fun a() {\n    } val n = 1; fun <T> T.f() {\n        val x = 1\n    }\n}\n";
  assert.deepEqual(scan("a/C.kt", K, body(K)).unproven, ["a/C.kt:3"]);
  const J = "function g(a) {\n  if (a) {\n    h()\n  } else if (a > 1) { function (b) {\n    let x = 1\n  }}\n}\n";
  assert.deepEqual(scan("a/c.js", J, body(J)).unproven, ["a/c.js:4"]);
});

test("8.10.30 (#217): review of PR #187 (F2): a call or expression in a segment keeps the old reading: no name, nothing unproven", { skip: !HAVE_PY }, () => {
  // JS_METHOD and other call-shaped matches are not used in a segment: `k(function () {` names no `k`
  const K = "function g(a) {\n  if (a) {\n    h()\n  } n = 1; k(function () {\n    let x = 1\n  })\n}\n";
  assert.deepEqual(scan("a/c.js", K, body(K)), { defs: ["g@a/c.js:1"], unattributed: [], unproven: [] });
  // in a describe block (module level) the 8.10.24 reading is unattributed: it stays so (no `k`, and the
  // `}); it("x", () => { foo(() => {` line is not unproven)
  const M = 'describe("a", () => {\n  it("b", () => {\n    h()\n  }); n = 1; k(function () {\n    let x = 1\n  })\n  it("c", () => {\n    h()\n  }); it("x", () => { foo(() => {\n    let x = 1\n  })})\n})\n';
  assert.deepEqual(scan("a/c.js", M, M.replaceAll("x = 1", "x = 2")), { defs: [], unattributed: ["a/c.js:10", "a/c.js:5"], unproven: [] });
});

test("8.10.30 (#217): review of PR #187 (F3): a line of 300k annotations is read in linear time (first cut: 23 s, now 4 s)", { skip: !HAVE_PY }, () => {
  const S = "class C {\n    void a() {\n    } " + "@a() ".repeat(300000) + "public void f() {\n        int x = 1;\n    }\n}\n";
  // CPU seconds of the program (not wall time), so a loaded runner does not make the bound flaky
  const wt = scratchRepo("fleet-81030-");
  try {
    mkdirSync(join(wt, "a"), { recursive: true });
    writeFileSync(join(wt, "a/C.java"), S);
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    const base = sh(wt, "git", "rev-parse", "HEAD").trim();
    writeFileSync(join(wt, "a/C.java"), body(S));
    sh(wt, "git", "add", "-A");
    const tree = sh(wt, "git", "write-tree").trim();
    const W = "import resource, subprocess, sys\nr = subprocess.run(sys.argv[1:], capture_output=True, text=True)\nu = resource.getrusage(resource.RUSAGE_CHILDREN)\nsys.stdout.write(r.stdout + '\\n' + str(u.ru_utime + u.ru_stime) + '\\n')\nsys.exit(r.returncode)\n";
    const r = spawnSync("python3", ["-I", "-c", W, "python3", "-I", PROG, wt, base, tree, "[]"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const [out, cpu] = r.stdout.trimEnd().split("\n");
    const o = JSON.parse(out);
    assert.ok(o.defs.some((d) => d.name + "@" + d.at === "f@a/C.java:3"), out.slice(0, 300));
    assert.ok(Number(cpu) < 12, "took " + cpu + " s of CPU");
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
});

// the keep-list: a line that leaves at most one `{` open and has no code after a top-level `;` keeps the
// 8.10.24 reading
const KEEP = [
  ["} else {", "a/c.js", "function g(a) {\n  if (a) {\n    h()\n  } else {\n    let x = 1\n  }\n}\n", "g@a/c.js:1"],
  ["} else if (x) {", "a/c.js", "function g(a) {\n  if (a) {\n    h()\n  } else if (a > 1) {\n    let x = 1\n  }\n}\n", "g@a/c.js:1"],
  ["} catch (e) {", "a/C.java", "class C {\n    void g() {\n        try {\n            h();\n        } catch (Exception e) {\n            int x = 1;\n        }\n    }\n}\n", "g@a/C.java:2"],
  ["} finally {", "a/c.js", "function g() {\n  try {\n    h()\n  } finally {\n    let x = 1\n  }\n}\n", "g@a/c.js:1"],
  ["} while (x); do-while", "a/C.java", "class C {\n    void g() {\n        do {\n            h();\n        } while (b);\n        if (c) {\n            int x = 1;\n        }\n    }\n}\n", "g@a/C.java:2"],
  ["}).then(() => {", "a/c.js", "function g() {\n  p(() => {\n    h()\n  }).then(() => {\n    let x = 1\n  })\n}\n", "g@a/c.js:1"],
  ["}, function () {", "a/c.js", "function g() {\n  p(function () {\n    h()\n  }, function () {\n    let x = 1\n  })\n}\n", "g@a/c.js:1"],
  ["}, {", "a/c.js", "function g() {\n  p({\n    a: 1\n  }, {\n    x = 1\n  })\n}\n", "g@a/c.js:1"],
  ["} else { return y; } then a block", "a/C.java", "class C {\n    int g() {\n        if (b) {\n            h();\n        } else { return 0; }\n        if (c) {\n            int x = 1;\n        }\n        return 1;\n    }\n}\n", "g@a/C.java:2"],
  ["Go } else if err != nil {", "a/c.go", "package a\nfunc g() {\n\tif a {\n\t\th()\n\t} else if err != nil {\n\t\tx := 1\n\t}\n}\n", "g@a/c.go:2"],
  ["Rust } else {", "a/lib.rs", "fn g() {\n    if a {\n        h();\n    } else {\n        let x = 1;\n    }\n}\n", "g@a/lib.rs:1"],
  // from the sweep: a `{` that closes on the line opens no block; a `;` after a `)` of a line above is
  // in an if header (Go), not a statement of its own
  ["TS }: { a: T }) => {", "a/c.ts", "export const F = ({\n  a,\n}: { a: string }) => {\n  let x = 1\n}\n", "unattributed a/c.ts:4"],
  ["TS }: P<{ a; b }>) => {", "a/c.ts", "export const F = ({\n  a,\n}: P<{ a: string; b: number }>) => {\n  let x = 1\n}\n", "unattributed a/c.ts:4"],
  ["Go }, d); err != nil {", "a/c.go", "package a\nfunc g() {\n\tif err := h(ctx, &In{\n\t\tA: 1,\n\t}, 30*time.Minute); err != nil {\n\t\tx := 1\n\t}\n}\n", "g@a/c.go:2"],
  // review of PR #187 (F1): a `;` after a top-level if/for/switch is an init statement, not a boundary;
  // a segment led by a control keyword holds no hidden header
  ["Go } else if err := f(); err != nil {", "a/c.go", "package a\nfunc g() {\n\tif a {\n\t\th()\n\t} else if err := s.g(); err != nil {\n\t\tx := 1\n\t}\n}\n", "g@a/c.go:2"],
  ["Go } else if v, ok := m[k]; ok {", "a/c.go", "package a\nfunc g() {\n\tif a {\n\t\th()\n\t} else if v, ok := m[k]; ok {\n\t\tx := 1\n\t}\n}\n", "g@a/c.go:2"],
  ["Go } else if t, ok := x.(int); ok {", "a/c.go", "package a\nfunc g() {\n\tif a {\n\t\th()\n\t} else if t, ok := x.(int); ok {\n\t\tx := 1\n\t}\n}\n", "g@a/c.go:2"],
  ["Go } for i := 0; i < n; i++ {", "a/c.go", "package a\nfunc g() {\n\tif a {\n\t\th()\n\t}; for i := 0; i < n; i++ {\n\t\tx := 1\n\t}\n}\n", "g@a/c.go:2"],
  ["Go } else { switch y := f(); y {", "a/c.go", "package a\nfunc g() {\n\tif a {\n\t\th()\n\t} else { switch y := f(); y {\n\t\tcase 1:\n\t\t\tx := 1\n\t}}\n}\n", "g@a/c.go:2"],
  ["} else if (x) { if (y) {", "a/c.js", "function g(a) {\n  if (a) {\n    h()\n  } else if (a > 1) { if (b) {\n    let x = 1\n  }}\n}\n", "g@a/c.js:1"],
  ["} n = 1; if (y) {", "a/c.js", "function g(a) {\n  if (a) {\n    h()\n  } n = 1; if (b) {\n    let x = 1\n  }\n}\n", "g@a/c.js:1"],
  ["} else { for (;;) {", "a/C.java", "class C {\n    void g() {\n        if (b) {\n        } else { for (;;) {\n            int x = 1;\n        }}\n    }\n}\n", "g@a/C.java:2"],
  ["} else if (c) { while (d) {", "a/C.java", "class C {\n    void a() {\n        if (b) {\n        } else if (c) { while (d) {\n            int x = 1;\n        }}\n    }\n}\n", "a@a/C.java:2"],
  ["} else { try {", "a/C.java", "class C {\n    void g() {\n        if (b) {\n        } else { try {\n            int x = 1;\n        } finally { } }\n    }\n}\n", "g@a/C.java:2"],
  ["} else { do {", "a/c.js", "function g(a) {\n  if (a) {\n    h()\n  } else { do {\n    let x = 1\n  } while (a) }\n}\n", "g@a/c.js:1"],
  ["Ruby } @x", "a/c.rb", "class C\n  def g\n    a.each { |y|\n      h\n    } @z = 1\n    x = 1\n  end\nend\n", "g@a/c.rb:2"],
];

for (const [name, path, src, want] of KEEP) {
  test(`8.10.30 (#217): keep-list ${name}: the reading is unchanged (owner named, nothing unproven)`, { skip: !HAVE_PY }, () => {
    const o = scan(path, src, body(src));
    if (want.startsWith("unattributed ")) assert.deepEqual(o, { defs: [], unattributed: [want.slice(13)], unproven: [] });
    else assert.ok(o.defs.includes(want), JSON.stringify(o));
    assert.deepEqual(o.unproven, [], JSON.stringify(o));
  });
}

test("8.10.30 (#217): a language without the form keeps the line: JS `[a] =`, PHP `@f()`", { skip: !HAVE_PY }, () => {
  const J = "function g() {\n  if (a) {\n    h()\n  } [y] = k()\n  if (c) {\n    let x = 1\n  }\n}\n";
  const o = scan("a/c.js", J, body(J));
  assert.ok(o.defs.includes("g@a/c.js:1"), JSON.stringify(o));
  assert.deepEqual(o.unproven, []);
  const P = "<?php\nfunction g() {\n    if ($a) {\n        h();\n    } @unlink($f);\n    if ($c) {\n        $x = 1;\n    }\n}\n";
  const q = scan("a/c.php", P, body(P));
  assert.ok(q.defs.includes("g@a/c.php:2"), JSON.stringify(q));
  assert.deepEqual(q.unproven, []);
});
