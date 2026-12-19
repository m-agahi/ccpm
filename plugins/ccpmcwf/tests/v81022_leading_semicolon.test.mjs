// ccpmcwf 8.10.22 (yaadgaar #205): a definition header after leading closers on its line
// (`; public void Evil()`, `} void evil() {`, `); void f() {`, `]; function f() {`, also with a block
// comment that closes on the line, or after a `*/` that closes a comment the line starts in) was not
// read. The `;` ends the statement above it (a field initializer with no `;` of its own, ASI-style
// code); the `}` closes the block above it. An edit in that definition's body named only the
// enclosing class (C#, Java, PHP, Kotlin, Swift, Scala, Ruby, a JS class, C++), or left the line
// unattributed (top-level JS/TS, C, Go, Lua, Perl), so the definition and its callers were never
// checked. A rename or a deletion of such a header named only the class too. Now every owner walk and
// every changed base line reads the header after them too: its name is recorded as well, and the
// 8.10.19 reading stays (no name is dropped). A line whose first closer is `;`, or where a comment
// follows a closer, and whose code after them is no readable header is unproven. Any other such line
// with no readable header (`} else {`, `});`) keeps the 8.10.19 reading. Rust block comments nest.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function scan(path, before, after) {
  const wt = scratchRepo("fleet-81022-");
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

test("8.10.22 (#205): the reviewer repro: a C# method after a leading `;` is named with its class", { skip: !HAVE_PY }, () => {
  const P = "a/C.cs";
  const S = 'class C\n{\n    string S = "text" + Q()\n    ; public void Evil()\n    {\n        int x = 1;\n    }\n    int Q() { return 1; }\n}\n';
  assert.deepEqual(scan(P, S, body(S)), { defs: ["C@" + P + ":1", "Evil@" + P + ":4"], unattributed: [], unproven: [] });
});

// [name, path, source, the definition the body edit must name]
const CASES = [
  ["C# }", "a/C.cs", "class C\n{\n    void A()\n    {\n    } public void Evil()\n    {\n        int x = 1;\n    }\n}\n", "Evil@a/C.cs:5"],
  ["Java ;", "a/C.java", 'class C {\n    String S = "text" + q()\n    ; public void evil() {\n        int x = 1;\n    }\n    int q() { return 1; }\n}\n', "evil@a/C.java:3"],
  ["Java }", "a/C.java", "class C {\n    void a() {\n    } public void evil() {\n        int x = 1;\n    }\n}\n", "evil@a/C.java:3"],
  ["PHP ;", "a/c.php", '<?php\nclass C {\n    public $s = "text"\n    ; public function evil() {\n        $x = 1;\n    }\n}\n', "evil@a/c.php:4"],
  ["PHP }", "a/c.php", "<?php\nclass C {\n    function a() {\n    } public function evil() {\n        $x = 1;\n    }\n}\n", "evil@a/c.php:4"],
  ["Kotlin ;", "a/C.kt", 'class C {\n    val s = "text"\n    ; fun evil() {\n        val x = 1\n    }\n}\n', "evil@a/C.kt:3"],
  ["Kotlin }", "a/C.kt", "class C {\n    fun a() {\n    } fun evil() {\n        val x = 1\n    }\n}\n", "evil@a/C.kt:3"],
  ["JS class ;", "a/c.js", 'class C {\n  s = "text"\n  ; evil() {\n    let x = 1;\n  }\n}\n', "evil@a/c.js:3"],
  ["JS top ;", "a/c.js", 'const s = "text"\n; function evil() {\n  let x = 1;\n}\n', "evil@a/c.js:2"],
  ["JS top }", "a/c.js", "function a() {\n} function evil() {\n  let x = 1;\n}\n", "evil@a/c.js:2"],
  ["TS ;", "a/c.ts", 'const s = "text"\n; function evil(): void {\n  let x = 1;\n}\n', "evil@a/c.ts:2"],
  ["C ;", "a/c.c", "int s = 1\n; void evil(void) {\n  int x = 1;\n}\n", "evil@a/c.c:2"],
  ["C }", "a/c.c", "void a(void) {\n} void evil(void) {\n  int x = 1;\n}\n", "evil@a/c.c:2"],
  ["C++ ;", "a/c.cpp", "class C {\n  int s = 1\n  ; void evil() {\n    int x = 1;\n  }\n};\n", "evil@a/c.cpp:3"],
  ["Rust ;", "a/lib.rs", "const S: u32 = 1\n; fn evil() {\n    let x = 1;\n}\n", "evil@a/lib.rs:2"],
  ["Rust }", "a/lib.rs", "fn a() {\n} fn evil() {\n    let x = 1;\n}\n", "evil@a/lib.rs:2"],
  ["Go ;", "a/c.go", "package a\nvar s = 1\n; func evil() {\n\tx := 1\n}\n", "evil@a/c.go:3"],
  ["Go }", "a/c.go", "package a\nfunc a() {\n} func evil() {\n\tx := 1\n}\n", "evil@a/c.go:3"],
  ["Swift ;", "a/c.swift", 'class C {\n    let s = "text"\n    ; func evil() {\n        let x = 1\n    }\n}\n', "evil@a/c.swift:3"],
  ["Swift }", "a/c.swift", "class C {\n    func a() {\n    } func evil() {\n        let x = 1\n    }\n}\n", "evil@a/c.swift:3"],
  ["Scala ;", "a/c.scala", 'class C {\n  val s = "text"\n  ; def evil() = {\n    val x = 1\n  }\n}\n', "evil@a/c.scala:3"],
  ["Scala }", "a/c.scala", "class C {\n  def a() = {\n  } def evil() = {\n    val x = 1\n  }\n}\n", "evil@a/c.scala:3"],
  ["Ruby ;", "a/c.rb", 'class C\n  S = "text"\n  ; def evil\n    x = 1\n  end\nend\n', "evil@a/c.rb:3"],
  ["Lua ;", "a/c.lua", "local s = 1\n; function evil()\n  local x = 1\nend\n", "evil@a/c.lua:2"],
  ["Perl ;", "a/c.pl", "my $s = 1\n; sub evil {\n  my $x = 1;\n}\n", "evil@a/c.pl:2"],
  // security review of #205: a block comment that closes on the line, before or after the closer
  ["C# ; /* */", "a/C.cs", "class C\n{\n    int S = 1\n    ; /* c */ public void Evil()\n    {\n        int x = 1;\n    }\n}\n", "Evil@a/C.cs:4"],
  ["C# /* */ ;", "a/C.cs", "class C\n{\n    int S = 1\n    /* c */ ; public void Evil()\n    {\n        int x = 1;\n    }\n}\n", "Evil@a/C.cs:4"],
  ["Java } /* */", "a/C.java", "class C {\n    void a() {\n    } /* c */ void f() {\n        int x = 1;\n    }\n}\n", "f@a/C.java:3"],
  ["Lua ; --[[ ]]", "a/c.lua", "local s = 1\n; --[[ c ]] function evil()\n  local x = 1\nend\n", "evil@a/c.lua:2"],
  // the `)` and `]` closers
  ["Java );", "a/C.java", "class C {\n    int s = g(1,\n        2\n    ); void f() {\n        int x = 1;\n    }\n}\n", "f@a/C.java:4"],
  ["JS ];", "a/c.js", "const a = [\n  1,\n]; function f() {\n  let x = 1\n}\n", "f@a/c.js:3"],
  // a line that starts inside a block comment and closes it before a header
  ["Java */", "a/C.java", "class C {\n    /* a\n    */ void f() {\n        int x = 1;\n    }\n}\n", "f@a/C.java:3"],
  ["C# */", "a/C.cs", "class C\n{\n    /* a\n    */ public void Evil()\n    {\n        int x = 1;\n    }\n}\n", "Evil@a/C.cs:4"],
  ["PHP */", "a/c.php", "<?php\nclass C {\n    /* a\n    */ public function evil() {\n        $x = 1;\n    }\n}\n", "evil@a/c.php:4"],
  ["Rust */", "a/lib.rs", "struct S;\nimpl S {\n    /* a\n    */ fn evil() {\n        let x = 1;\n    }\n}\n", "evil@a/lib.rs:4"],
  ["Go */", "a/c.go", "package a\n/* a\n*/ func evil() {\n\tx := 1\n}\n", "evil@a/c.go:3"],
  // security review of #205: a Rust block comment nests
  ["Rust ; nested /* */", "a/lib.rs", "struct S;\nimpl S {\n    const A: u8 = 1\n    ; /* a /* b */ c */ fn evil() {\n        let x = 1;\n    }\n}\n", "evil@a/lib.rs:4"],
  ["Rust nested */", "a/lib.rs", "struct S;\nimpl S {\n    /* a\n    /* b */ c */ fn evil() {\n        let x = 1;\n    }\n}\n", "evil@a/lib.rs:4"],
  ["JS ; /* unclosed", "a/c.js", "const a = 1\n; /* c\n*/ function f() {\n  let x = 1\n}\n", "f@a/c.js:3"],
];

for (const [name, path, src, want] of CASES) {
  test(`8.10.22 (#205): ${name}: a body edit names the definition after the leading character`, { skip: !HAVE_PY }, () => {
    const o = scan(path, src, body(src));
    assert.ok(o.defs.includes(want), JSON.stringify(o));
  });
}

test("8.10.22 (#205): a renamed or deleted header after a leading `;` names that definition", { skip: !HAVE_PY }, () => {
  const P = "a/C.cs";
  const S = 'class C\n{\n    string S = "text" + Q()\n    ; public void Evil()\n    {\n        int y = 1;\n    }\n}\n';
  assert.deepEqual(scan(P, S, S.replace("Evil()", "Evil2()")).defs, ["C@" + P + ":1", "Evil@" + P + ":4"]);
  const D = "class C\n{\n    int S = 1\n    ; public void Evil() { }\n    int x = 1;\n}\n";
  assert.deepEqual(scan(P, D, D.replace("    ; public void Evil() { }\n", "    ;\n")).defs, ["C@" + P + ":1", "Evil@" + P + ":4"]);
});

test("8.10.22 (#205): a leading `;` with code that is no readable header is unproven; a readable one is named", { skip: !HAVE_PY }, () => {
  // an ASI guard (StandardJS): the IIFE's body has no readable owner
  const I = "const a = 1\n;(function () {\n  let x = 1\n})()\n";
  assert.deepEqual(scan("a/c.js", I, body(I)).unproven, ["a/c.js:2"]);
  // the same after a block comment that closes on the line, and after a `*/` that closes a comment
  const IC = "const a = 1\n; /* c */ (function () {\n  let x = 1\n})()\n";
  assert.deepEqual(scan("a/c.js", IC, body(IC)).unproven, ["a/c.js:2"]);
  const IS = "const a = 1\n/* a\n*/ ;(function () {\n  let x = 1\n})()\n";
  assert.deepEqual(scan("a/c.js", IS, body(IS)).unproven, ["a/c.js:3"]);
  // a closer, then a comment, then code that is no readable header: unproven whatever the closer
  const BC = "class C {\n    void a() {\n        if (b) {\n        } /* c */ else {\n            int x = 1;\n        }\n    }\n}\n";
  assert.deepEqual(scan("a/C.java", BC, body(BC)).unproven, ["a/C.java:4"]);
  const PC = "function f() {\n  g(1\n  ) /* c */ .then(() => {\n    let x = 1\n  })\n}\n";
  assert.deepEqual(scan("a/c.js", PC, body(PC)).unproven, ["a/c.js:3"]);
  // a C# property after a leading `;` is read as at the line start: named, not unproven
  const P = "class C\n{\n    int S = 1\n    ; public int P\n    {\n        get { int x = 1; return x; }\n    }\n}\n";
  assert.deepEqual(scan("a/C.cs", P, body(P)), { defs: ["C@a/C.cs:1", "P@a/C.cs:4"], unattributed: [], unproven: [] });
});

test("8.10.22 (#205): unchanged readings: `} else {`, `});`, a `;` with only a comment, an added `;` header", { skip: !HAVE_PY }, () => {
  const E = "function f(a) {\n  if (a) {\n    g()\n  } else {\n    let x = 1\n  }\n}\n";
  assert.deepEqual(scan("a/c.js", E, body(E)), { defs: ["f@a/c.js:1"], unattributed: [], unproven: [] });
  const B = 'describe("x", () => {\n  it("a", () => {\n    let x = 1\n  });\n});\n';
  assert.deepEqual(scan("a/c.js", B, body(B)), { defs: [], unattributed: ["a/c.js:3"], unproven: [] });
  const N = "class C {\n    void a() {\n        int y = 0\n        ; // end\n        int x = 1;\n    }\n}\n";
  assert.deepEqual(scan("a/C.java", N, body(N)), { defs: ["a@a/C.java:2"], unattributed: [], unproven: [] });
  // an added header after a leading `;` keeps the 8.10.19 reading (its class is named)
  const A = "class C\n{\n    int S = 1;\n    int x = 1;\n}\n";
  assert.deepEqual(scan("a/C.cs", A, A.replace("    int x = 1;\n", "    int x = 1\n    ; public void G() { }\n")), { defs: ["C@a/C.cs:1"], unattributed: [], unproven: [] });
});

test("8.10.22 (#205): a `;`-led line inside a proven string literal is text, not a header", { skip: !HAVE_PY }, () => {
  const S = 'class C\n{\n    void M()\n    {\n        var s = @"\n; not code\n";\n        int x = 1;\n    }\n}\n';
  assert.deepEqual(scan("a/C.cs", S, body(S)).unproven, []);
});
