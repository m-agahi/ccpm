// ccpmcwf 8.9.26 (yaadgaar #134, #135, #158): Max ruled (2026-12-02, after the old/new sweep) that
// changed_defs.py names a Rust trait impl `impl Trait for X` by BOTH the trait and its self type X
// (each its last path segment, without generics), and that a WHOLE new impl block records nothing for
// base definitions of the same names. Before, a new `impl Display for B` re-added the name Display and
// named every base `impl Display for A` in the file (#134); a plain `impl a::B for X` was named by its
// first path segment `a` (#135). Plain and generic headers now go through one Rust impl pattern.
// These tests run the shipped program on git trees.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function defsOf(path, before, after) {
  const wt = scratchRepo("fleet-8926-");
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
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: o.unattributed };
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}

const A = "    fn a(&self) -> i32 {\n        1\n    }\n";
// an item line added directly in the impl names the impl: the names it gets are the rule under test
function implName(header) {
  const base = "use x;\n\n" + header + A + "}\n";
  const o = defsOf("a.rs", base, "use x;\n\n" + header + A + "    const Z: i32 = evil();\n}\n");
  assert.deepEqual(o.unattributed, [], header);
  return o.defs;
}
const T = (n, s) => [n + "@a.rs:3", s + "@a.rs:3"].sort();

test("8.9.26 (#134): a trait impl is named by the trait and by its self type, each its last path segment without generics", { skip: !HAVE_PY }, () => {
  const cases = {
    "impl Trait for X {\n": ["Trait", "X"],
    "impl fmt::Display for X {\n": ["Display", "X"],
    "impl a::B for c::D {\n": ["B", "D"],
    "impl<T> Trait for Wrapper<T> {\n": ["Trait", "Wrapper"],
    "impl<T: Into<Vec<u8>>> a::b::Trait for X<T> {\n": ["Trait", "X"],
    "impl<T> From<Vec<T>> for X<T> {\n": ["From", "X"],
    "impl<T> Trait for X<T> where T: Clone {\n": ["Trait", "X"],
    "unsafe impl Send for X {\n": ["Send", "X"],
    "impl !Sync for X {\n": ["Sync", "X"],
    "impl<'a> Trait<'a> for X<'a> {\n": ["Trait", "X"],
  };
  for (const [h, [n, x]] of Object.entries(cases)) assert.deepEqual(implName(h), T(n, x), h);
});

test("8.9.26 (#134): an inherent impl keeps its name; a path type is named by its last segment", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl X {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl<T> X<T> {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl a::X {\n"), ["X@a.rs:3"]);
});

test("8.9.26 (#134): &X, &'a mut X and dyn T name the type after the markers; Box<X> names Box", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl Trait for &X {\n"), T("Trait", "X"));
  assert.deepEqual(implName("impl<'a> Trait for &'a mut X {\n"), T("Trait", "X"));
  assert.deepEqual(implName("impl Trait for dyn Other {\n"), T("Trait", "Other"));
  assert.deepEqual(implName("impl<T> Trait for Box<T> {\n"), T("Trait", "Box"));
});

test("8.9.26 (#134): no readable self type, or a blanket impl over a generic: the trait name only", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl<T> Trait for [T] {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<A, B> Trait for (A, B) {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl Trait for fn(i32) {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T> Trait for *const T {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T: Clone> Trait for T {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T> Trait for &T {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T> fmt::Display for <T as Tr>::Out {\n"), ["Display@a.rs:3"]);
});

const B = (h, v) => h + " {\n    fn fmt(&self) -> i32 {\n        " + v + "\n    }\n}\n";

test("8.9.26 (#134, #158): a whole new impl block records nothing for base impls of the same names", { skip: !HAVE_PY }, () => {
  // the 8.9.13 fixture of #134: the old program recorded Display@a.rs:1
  const base = B("impl Display for A", 1);
  assert.deepEqual(defsOf("a.rs", base, base + "\n" + B("impl Display for B", 2)), { defs: [], unattributed: [] });
  // #158: a new trait impl beside an impl of the same type, and an inherent impl beside a trait impl
  assert.deepEqual(defsOf("a.rs", base, base + "\n" + B("impl Debug for A", 2)), { defs: [], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", B("impl A", 1), B("impl A", 1) + "\n" + B("impl Default for A", 2)), { defs: [], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", base, base + "\n" + B("impl A", 2)), { defs: [], unattributed: [] });
  // the same trait and the same type (another generic argument)
  const f = B("impl From<u16> for A", 1);
  assert.deepEqual(defsOf("a.rs", f, f + "\n" + B("impl From<u8> for A", 2)), { defs: [], unattributed: [] });
  // the new block's own item lines are part of the addition
  assert.deepEqual(defsOf("a.rs", base, base + "\n" + B("impl Display for B", 2).replace("    }\n}\n", "    }\n    const Z: i32 = 1;\n}\n")).defs, []);
});

test("8.9.26 (#134): an impl header whose close is not proven new keeps the re-add rule (fail closed)", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  // a new header wrapped around base lines: its close is a base line
  const W = "impl Display for A {\n    fn fmt(&self) -> i32 {\n        1\n    }\n}\n    fn g(&self) {}\n}\n";
  const o = defsOf("a.rs", W, W.replace("}\n    fn g", "}\nimpl Display for B {\n    fn g"));
  assert.ok(o.defs.includes("Display@a.rs:1"), JSON.stringify(o));
  // a one-line block is no proven whole block
  assert.ok(defsOf("a.rs", base, base + "impl Display for B {}\n").defs.includes("Display@a.rs:1"));
  // a close at another indent than the header
  assert.ok(defsOf("a.rs", base, base + "impl Display for B {\n    fn fmt(&self) -> i32 { 2 }\n  }\n").defs.includes("Display@a.rs:1"));
  // a header edit is no new block: the base header names both its names
  assert.deepEqual(defsOf("a.rs", base, base.replace("for A", "for C")).defs, ["A@a.rs:1", "Display@a.rs:1"]);
  assert.deepEqual(defsOf("a.rs", base, base.replace("Display for", "Debug for")).defs, ["A@a.rs:1", "Display@a.rs:1"]);
});

test("8.9.26 (#134): deleting a trait impl, or editing an item in it, names the trait and the self type", { skip: !HAVE_PY }, () => {
  const a = B("impl Display for A", 1);
  const b = B("impl Display for B", 2);
  // sweep row 22: the trait's users (&dyn Display = &a) are hits of Display again
  assert.deepEqual(defsOf("a.rs", a + "\n" + b, b).defs, ["A@a.rs:1", "Display@a.rs:1", "fmt@a.rs:2"]);
  // a member body edit names the member; an item line in the impl names both names of the impl
  assert.deepEqual(defsOf("a.rs", a, a.replace("        1", "        3")).defs, ["fmt@a.rs:2"]);
  assert.deepEqual(defsOf("a.rs", a, a.replace("    }\n}\n", "    }\n    const Z: i32 = 1;\n}\n")).defs, ["A@a.rs:1", "Display@a.rs:1"]);
});

test("8.9.26 (#135): a plain and a generic impl of a path trait get the same names, never the module", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl fmt::Display for X {\n"), T("Display", "X"));
  assert.deepEqual(implName("impl<T> fmt::Display for X<T> {\n"), T("Display", "X"));
  assert.deepEqual(implName("impl<T> fmt::Display for [T] {\n"), ["Display@a.rs:3"]);
  assert.deepEqual(implName("impl a::b::Tr for (A, B) {\n"), ["Tr@a.rs:3"]);
});

// review B1 of PR #142 (rustc-proven): a column-0 header inserted INSIDE a fn body, whose deeper `}`
// closes the impl early; statements follow; a `{` and a lone `}` at column 0 re-balance. Foo.a()
// returns 101. 8.9.25 recorded Foo@a.rs:1 and Foo@a.rs:2 (the re-add rule); 8.9.26 must too
const RB = "pub struct Foo;\nimpl Foo {\n    pub fn a(&self) -> i32 {\n        let v = 1;\n        v\n    }\n}\n";
const inFn = (ins) => RB.replace("        let v = 1;\n", "        let v = 1;\n" + ins);

test("8.9.26 review B1: an impl header inserted inside a fn body is no new block (the re-add rule applies, as in 8.9.25)", { skip: !HAVE_PY }, () => {
  assert.deepEqual(defsOf("a.rs", RB, inFn("impl Foo {\n    fn q() {}\n    }\n    let v = v + 100;\n    {\n}\n")), { defs: ["Foo@a.rs:1", "Foo@a.rs:2"], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", RB, inFn("impl Foo {\n    fn q() {} } let v = v + 100; {\n}\n")), { defs: ["Foo@a.rs:1", "Foo@a.rs:2"], unattributed: [] });
  // an unrelated header name: 8.9.25 recorded nothing either (the pre-existing column-0 body hole,
  // filed apart); 8.9.26 records exactly what 8.9.25 does
  assert.deepEqual(defsOf("a.rs", RB, inFn("impl Bar {\n    fn q() {}\n    }\n    let v = v + 100;\n    {\n}\n")), { defs: [], unattributed: [] });
});

test("8.9.26 review B1: the context and the body of a new block must prove it whole, else the re-add rule applies", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  const add = (pre, blk) => defsOf("a.rs", pre, pre + blk).defs;
  // a raw string that holds item-shaped lines on both sides of the insertion (quote parity is odd)
  const S = 'const S: &str = r#"\nuse x;\nfn f() {}\n"#;\nimpl Display for A {\n}\n';
  assert.deepEqual(defsOf("a.rs", S, S.replace("use x;\n", "use x;\nimpl Display for B {\n    fn g() {}\n}\n")).defs, ["A@a.rs:5", "Display@a.rs:5"]);
  // after a column-0 attribute (it would attach to the new block) or a column-0 comment
  assert.ok(add(base + "#[cfg(test)]\n", B("impl Display for B", 2)).includes("Display@a.rs:1"));
  assert.ok(add(base + "// tail\n", B("impl Display for B", 2)).includes("Display@a.rs:1"));
  // a string, a comment or a macro body inside the new block can hide a brace
  assert.ok(add(base, 'impl Display for B {\n    fn g() -> &\'static str {\n        "}"\n    }\n}\n').includes("Display@a.rs:1"));
  assert.ok(add(base, "impl Display for B {\n    // }\n    fn g() {}\n}\n").includes("Display@a.rs:1"));
  assert.ok(add(base, "impl Display for B {\n    fn g() {\n        m!{ x }\n    }\n}\n").includes("Display@a.rs:1"));
  // a lifetime is no char literal: a whole new block with lifetimes is still proven
  assert.deepEqual(add(base, "impl<'a> Display for B<'a> {\n    fn g(&'a self) {}\n}\n"), []);
  // the base lines before the insertion leave a block open (an unformatted mod body)
  const U = "impl Display for A {\n}\nmod m {\nuse x;\nfn f() {}\n}\n";
  assert.ok(defsOf("a.rs", U, U.replace("use x;\n", "use x;\nimpl Display for B {\n    fn g() {}\n}\n")).defs.includes("Display@a.rs:1"));
  // an added line before the header in the same hunk
  assert.ok(add(base, "fn h() {\nimpl Display for B {\n    fn g() {}\n}\n}\n").includes("Display@a.rs:1"));
  // the base line after the insertion is no item start
  const N = "impl Display for A {\n}\nfoo\n";
  assert.ok(defsOf("a.rs", N, N.replace("}\n", "}\nimpl Display for B {\n    fn g() {}\n}\n")).defs.includes("Display@a.rs:1"));
  // an indented header whose close is at column 0
  assert.ok(add(base + "use y;\n", "    impl Display for B {\n        fn g() {}\n}\n").includes("Display@a.rs:1"));
  // a header at indent > 0 (inside a mod) is no proven top-level block
  const M = "mod m {\n    impl Display for A {\n        fn f() {}\n    }\n}\n";
  assert.ok(defsOf("a.rs", M, M.replace("    }\n}\n", "    }\n    impl Display for B {\n        fn g() {}\n    }\n}\n")).defs.includes("Display@a.rs:2"));
});

test("8.9.26 review N1: the self type takes part in the base index and in the fail-closed re-add", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  // an unproven (one-line) new trait impl for A: its self type A names the base impl of A
  assert.deepEqual(defsOf("a.rs", base, base + "impl Debug for A {}\n").defs, ["A@a.rs:1", "Display@a.rs:1"]);
  // an unproven new inherent impl of A: the base trait impl is indexed under its self type A
  assert.deepEqual(defsOf("a.rs", base, base + "impl A {}\n").defs, ["A@a.rs:1", "Display@a.rs:1"]);
});

test("8.9.26 review N3: default impl and a negative impl are named", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("default impl<T> Tr for Vec<T> {\n"), T("Tr", "Vec"));
  assert.deepEqual(implName("impl !Send for X {\n"), T("Send", "X"));
});

test("8.9.26: a word that only starts with impl is no impl header", { skip: !HAVE_PY }, () => {
  // Go: an assignment to a variable named implementation stays module-level code
  const G = "package x\n\nfunc a() int {\n\treturn 1\n}\n";
  assert.deepEqual(defsOf("a.go", G, G + "\nimplementation := 2\n").unattributed, ["a.go:5"]);
});

test("8.9.26 (#134): the planner and plan-audit roles and the README state the two-name rule", () => {
  const plan = readFileSync(join(HERE, "..", "roles", "scope-and-plan.md"), "utf8");
  const audit = readFileSync(join(HERE, "..", "roles", "plan-audit.md"), "utf8");
  const readme = readFileSync(join(HERE, "..", "README.md"), "utf8");
  assert.ok(plan.includes("A Rust `impl` block counts as the class. A trait impl `impl Trait for X` has two names, the trait and its self type"), "scope-and-plan");
  assert.ok(plan.includes("A whole new `impl` block (its header and its closing brace both new) is an addition"), "scope-and-plan: new block");
  assert.ok(!plan.includes("the trait in `impl Trait for X`"), "scope-and-plan: the old rule is gone");
  assert.ok(audit.includes("the class (for `impl Trait for X`, both `Trait` and `X`) missing from the map"), "plan-audit");
  assert.ok(readme.includes("a trait impl has two names"), "README");
});
