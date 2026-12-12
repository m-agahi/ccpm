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
    // 8.9.33 (yaadgaar #174): unattributed here is the pre-8.9.33 list, unattributed plus unproven (which
    // list each line goes to: v8933_unproven.test.mjs)
    return { defs: o.defs.map((d) => d.name + "@" + d.at), unattributed: [...new Set(o.unattributed.concat(o.unproven))].sort() };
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
  assert.deepEqual(defsOf("a.rs", RB, inFn("impl Foo {\n    fn q() {}\n    }\n    let v = v + 100;\n    {\n}\n")), { defs: ["Foo@a.rs:1", "Foo@a.rs:2", "a@a.rs:3"], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", RB, inFn("impl Foo {\n    fn q() {} } let v = v + 100; {\n}\n")), { defs: ["Foo@a.rs:1", "Foo@a.rs:2", "a@a.rs:3"], unattributed: [] });
  // an unrelated header name: 8.9.25 and 8.9.26 recorded nothing (the column-0 body hole, #159);
  // 8.9.27 reads the header as a body line of a, the method it is inside
  assert.deepEqual(defsOf("a.rs", RB, inFn("impl Bar {\n    fn q() {}\n    }\n    let v = v + 100;\n    {\n}\n")), { defs: ["Foo@a.rs:2", "a@a.rs:3"], unattributed: [] });
});

test("8.9.26 review B1: the context and the body of a new block must prove it whole, else the re-add rule applies", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  const add = (pre, blk) => defsOf("a.rs", pre, pre + blk).defs;
  // a raw string that holds item-shaped lines on both sides of the insertion (quote parity is odd)
  const S = 'const S: &str = r#"\nuse x;\nfn f() {}\n"#;\nimpl Display for A {\n}\n';
  // (8.9.33, yaadgaar #174: the changed lines inside the string are lines of the const S, so S is named too)
  assert.deepEqual(defsOf("a.rs", S, S.replace("use x;\n", "use x;\nimpl Display for B {\n    fn g() {}\n}\n")).defs, ["S@a.rs:1", "A@a.rs:5", "Display@a.rs:5"]);
  // after a column-0 attribute (it would attach to the new block) or a column-0 comment
  assert.ok(add(base + "#[cfg(test)]\n", B("impl Display for B", 2)).includes("Display@a.rs:1"));
  assert.ok(add(base + "// tail\n", B("impl Display for B", 2)).includes("Display@a.rs:1"));
  // review B2: the lexer reads a string, a comment or a macro body inside the new block; its braces
  // count only where they are code, so such a whole block is proven
  assert.deepEqual(add(base, 'impl Display for B {\n    fn g() -> &\'static str {\n        "}"\n    }\n}\n'), []);
  assert.deepEqual(add(base, "impl Display for B {\n    // }\n    fn g() {}\n}\n"), []);
  assert.deepEqual(add(base, "impl Display for B {\n    fn g() {\n        m!{ x }\n    }\n}\n"), []);
  // a block that a string, a comment or a char leaves open at its last line is unproven
  assert.ok(add(base, 'impl Display for B {\n    fn g() -> &\'static str {\n        "\n    }\n}\n').includes("Display@a.rs:1"));
  assert.ok(add(base, "impl Display for B {\n    fn g() {}\n    /* x\n}\n").includes("Display@a.rs:1"));
  assert.ok(add(base, "impl Display for B {\n    fn g() { 'ab' }\n}\n").includes("Display@a.rs:1"));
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

// review B2 of PR #142 (rustc-proven): character counts over the base were fooled by strings, comments
// and chars. These are the reviewer's cases verbatim; each records what 8.9.25 records
const BLK = "impl Foo {\n    fn q() {}\n}\n";
const B2 = {
  // S1: inside a top-level multi-line string ("\\" fixes the quote parity); TEMPLATE.len() 18 -> 45
  // (8.9.33, yaadgaar #174: the lines inside the string are lines of the const TEMPLATE: it is named)
  S1: ["pub struct Foo;\nimpl Foo {\n    pub fn n() -> i32 { 1 }\n}\npub const SEP: &str = \"\\\\\";\npub const TEMPLATE: &str = \"\nuse x;\n", "fn z() {}\n\";\n", ["Foo@a.rs:1", "Foo@a.rs:2", "TEMPLATE@a.rs:6"]],
  // S2: inside a string in a method, '}' chars fool the depth
  // (8.9.33, yaadgaar #174: the lines inside the string are lines of the method a: it is named)
  S2: ["pub struct Foo;\nimpl Foo {\n    pub fn a(&self) -> &'static str {\n        let _c = '}';\n        let _d = '}';\n        \"\nuse x;\n", "fn z() {}\n\"\n    }\n}\n", ["Foo@a.rs:1", "Foo@a.rs:2", "a@a.rs:3"]],
  // S3: inside a macro_rules body, // } fools the depth; mk!() would define Foo::q (8.9.27: the
  // lexer stack also names mk, the macro that owns the arm)
  S3: ["pub struct Foo;\n// }\nmacro_rules! mk {\n    () => {\n        // }\nuse x;\n", "fn z() {}\n    };\n}\n", ["Foo@a.rs:1", "mk@a.rs:3"]],
  // S4: inside a fn body, two '}' chars fool the depth (8.9.27: the lexer stack also names a)
  S4: ["pub struct Foo;\nimpl Foo {\n    pub fn a(&self) -> i32 {\n        let _c = '}';\n        let _d = '}';\nuse x;\n", "// c\n        1\n    }\n}\n", ["Foo@a.rs:1", "Foo@a.rs:2", "a@a.rs:3"]],
};

test("8.9.26 review B2: a string, a comment or a char in the base cannot hide the insertion point", { skip: !HAVE_PY }, () => {
  // 8.9.27 (#160): the new block is inside a string or a body of the NEW file, so it is also unattributed
  for (const [k, [b, a, want]] of Object.entries(B2)) {
    const o = defsOf("a.rs", b + a, b + BLK + a);
    assert.deepEqual(o.defs, want, k);
    assert.notDeepEqual(o.unattributed, [], k);
  }
  // an open block comment before the insertion holds item-shaped lines on both sides
  const C = "impl Display for A {\n}\n/*\nuse x;\nfn f() {}\n*/\n";
  assert.ok(defsOf("a.rs", C, C.replace("use x;\n", "use x;\n" + B("impl Display for B", 2))).defs.includes("Display@a.rs:1"));
});

test("8.9.26 review B2: honest new blocks with a string, an attribute or a doc comment are proven", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  const W = "impl Display for B {\n    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {\n        write!(f, \"{}\", self.0)\n    }\n}\n";
  assert.deepEqual(defsOf("a.rs", base, base + "\n" + W), { defs: [], unattributed: [] });
  assert.deepEqual(defsOf("a.rs", base, base + "\n#[cfg(test)]\n" + W), { defs: [], unattributed: [] });
  // a column-0 comment always counts as a changed line (8.9.13); the block itself names nothing
  assert.deepEqual(defsOf("a.rs", base, base + "\n/// B shows.\n" + W), { defs: [], unattributed: ["a.rs:5"] });
  // an attribute the lexer cannot close, or code before the header, is no part of a proven block
  assert.ok(defsOf("a.rs", base, base + "\n#[cfg(test\n" + W).defs.includes("Display@a.rs:1"));
  assert.ok(defsOf("a.rs", base, base + "\nuse y;\n" + W).defs.includes("Display@a.rs:1"));
  // security review of 9ac3bad: a pre-header line must be exactly one closed attribute (or a /// line).
  // Code after an attribute, two attributes on a line, or an inner #![..] gets no exemption; the
  // base names are recorded, and the lines are attributed as in 8.9.25
  const pre = (l) => defsOf("a.rs", base, base + "\n" + l + "\n" + W);
  // 8.9.27 (#160): such a line above a column-0 item also leaves the hunk unattributed, and the
  // item's lines are attributed on their own
  const U8927 = { defs: ["A@a.rs:1", "Display@a.rs:1", "fmt@a.rs:2"], unattributed: ["a.rs:5"] };
  assert.deepEqual(pre("#[cfg(x)] let v = v + 100;"), U8927);
  assert.deepEqual(pre("#[a] #[b]"), U8927);
  assert.deepEqual(pre("#![allow(x)]"), { defs: ["A@a.rs:1", "Display@a.rs:1"], unattributed: ["a.rs:5"] });
  // a ] inside a string does not close the attribute; one attribute and a // comment are proven
  assert.deepEqual(pre('#[doc = "]"]'), { defs: [], unattributed: [] });
  assert.deepEqual(pre("#[cfg(test)] // only in tests"), { defs: [], unattributed: [] });
  assert.ok(pre('#[doc = "]"] x').defs.includes("Display@a.rs:1"));
});

test("8.9.26 review B2: the shape of a proven block (mutants R5b, R7, M13)", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  const add = (blk) => defsOf("a.rs", base, base + blk).defs;
  // R5b: a column-0 line between the header and the close
  assert.ok(add("impl Display for B {\n    fn g() {}\nfn h() {}\n}\n").includes("Display@a.rs:1"));
  // R7: the header leaves more than its own { open
  assert.ok(add("impl Display for B { fn g() {\n    }\n}\n").includes("Display@a.rs:1"));
  // M13: the header line does not end with {
  assert.ok(add("impl Display for B { // open\n    fn g() {}\n}\n").includes("Display@a.rs:1"));
});

test("8.9.26 review B2: the lexer classifies strings, raw strings, chars, lifetimes and comments", { skip: !HAVE_PY }, () => {
  const code =
    "import json,sys\ns=open(sys.argv[1]).read()\nexec('import re\\n'+s[s.index('RS_RAW ='):s.index('# a column-0 line that starts a Rust item')])\n" +
    "print(json.dumps([[''.join(x[0]), x[1] if x[1] in (None, 'err') else list(x[1]), x[2]] for x in (rs_lex(t) for t in json.loads(sys.argv[2]))]))";
  const cases = [
    ['"\\\\" {', ["{", null, 0]],
    ['"\\"}" {', ["{", null, 0]],
    ['r#"a"b"# {', ["{", null, 0]],
    ["'\"' {", ["{", null, 0]],
    ["'\\'' {", ["{", null, 0]],
    ["'\\u{1F600}' '}' {", ["{", null, 0]],
    ["fn f<'a>(x: &'a str) -> &'static str {", ["{", null, 0]],
    ["/* /* } */ } */ {", ["{", null, 0]],
    ["// } \n{", ["{", null, 0]],
    ['br##"x"#"## b"}" c"}" {', ["{", null, 0]],
    ['"open', ["", ["s"], 0]],
    ['r#"open', ["", ["r", 1], 0]],
    ["/* /* */", ["", ["c", 1], 0]],
    ["'ab'", ["", "err", 0]],
    ["{ ) }", ["", "err", 0]],
    ["} {", ["", "err", 0]],
    ["{ } {", ["{", null, 0]],
  ];
  const r = spawnSync("python3", ["-I", "-c", code, PROG, JSON.stringify(cases.map((c) => c[0]))], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  cases.forEach(([t, want], k) => assert.deepEqual(got[k], want, t));
});

// review B3/B4/N6 of PR #142: the reviewer's cases verbatim; each records what 8.9.25 records
test("8.9.26 review B3: an earlier hunk that opens a string in the NEW file hides the insertion point", { skip: !HAVE_PY }, () => {
  const Bs = "pub struct Foo;\nimpl Foo {\n    pub fn n() -> i32 { 1 }\n}\n\nuse std::fmt;\n\nfn tail() {}\n";
  const Ns = "pub struct Foo;\nimpl Foo {\n    pub fn n() -> i32 { 1 }\n}\nfn zz() {} pub const T: &str = \"\n\nuse std::fmt;\nimpl Foo {\n    fn q() {}\n}\n\nfn tail() {}\nfn yy() {} \"; use std::fmt;\n";
  assert.deepEqual(defsOf("a.rs", Bs, Ns).defs, ["Foo@a.rs:1", "Foo@a.rs:2"]);
});

test("8.9.26 review B4: a first-line shebang is a comment to the lexer, so its quote opens nothing", { skip: !HAVE_PY }, () => {
  const SBb = "#!/usr/bin/env -S run-it \"--flag\n" + "pub struct Foo;\nimpl Foo {\n    pub fn n() -> i32 { 1 }\n}\npub const TEMPLATE: &str = \"\nuse x;\n";
  const SBa = "fn z() {}\n\";\nfn main() { print!(\"{}\", TEMPLATE.len()); let _ = Foo::n(); }\n";
  // 8.10.1 (yaadgaar #162.1): #!/usr/bin/env is a shebang (a / that starts no comment), so the new block sits in
  // TEMPLATE's string and names it too (the unproven line stays)
  assert.deepEqual(defsOf("a.rs", SBb + SBa, SBb + BLK + SBa).defs, ["Foo@a.rs:2", "Foo@a.rs:3", "TEMPLATE@a.rs:6"]);
  const code =
    "import json,sys\ns=open(sys.argv[1]).read()\nexec('import re\\n'+s[s.index('RS_RAW ='):s.index('# a column-0 line that starts a Rust item')])\n" +
    "r=[rs_lex('#! run \"\\n{', top=True), rs_lex('#! run \"\\n{'), rs_lex('#![allow(x)] {', top=True), rs_lex('#! [a] {', top=True), rs_lex('{', ['{'], 'err'),\n" +
    "   rs_lex('#!/x \"\\n{', top=True), rs_lex('#!\\n{', top=True), rs_lex('\\ufeff#! run \"\\n{', top=True), rs_lex('\\ufeff#![a] {', top=True),\n" +
    "   rs_lex('#!\\u00a0[allow(x)] {', top=True), rs_lex('#!\\u200e[allow(x)] {', top=True), rs_lex('#! x\\n{', top=True), rs_lex('#!\\u3000x\\n{', top=True)]\n" +
    "print(json.dumps([[''.join(x[0]), x[1] if x[1] in (None, 'err') else list(x[1])] for x in r]))";
  const r = spawnSync("python3", ["-I", "-c", code, PROG], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // a shebang only on line 1 (top); #![..] and #! [..] are inner attributes; an err state stays err.
  // Reviews B5/B6: after #!, an empty rest or one that starts with // or /* (8.10.1, #162.1; rustc may skip a comment there,
  // across lines) is err; one leading BOM is stripped first
  // Security review: after #! only rustc's Pattern_White_Space is skipped (U+200E is in it); any other
  // non-ASCII or control first character (U+00A0, U+3000) is err
  assert.deepEqual(JSON.parse(r.stdout), [["{", null], ["", ["s"]], ["{", null], ["{", null], ["{", "err"], ["{", null], ["", "err"], ["{", null], ["{", null], ["", "err"], ["{", null], ["{", null], ["", "err"]]);
  // end to end: #!<U+00A0>[allow(x)] on line 1 makes a new block unprovable (the re-add rule applies)
  const nb = "#! [allow(x)]\n" + B("impl Display for A", 1);
  // 8.9.27: an err state leaves the new lines unattributed and attributed on their own
  assert.deepEqual(defsOf("a.rs", nb, nb + "\n" + B("impl Display for B", 2)), { defs: ["A@a.rs:2", "Display@a.rs:2", "fmt@a.rs:3"], unattributed: ["a.rs:6"] });
});

// reviews B5/B6 of PR #142: the reviewer's cases verbatim (rustc compiles both); each records what 8.9.25 records
const SH_BODY = "pub struct Foo;\nimpl Foo {\n    pub fn n() -> i32 { 1 }\n}\npub const TEMPLATE: &str = \"\nuse x;\n";
const SH_TAIL = "fn z() {}\n\";\nfn main() { print!(\"{}\", TEMPLATE.len()); let _ = Foo::n(); }\n";

test("8.9.26 review B5: a BOM before a shebang is stripped first, as rustc does", { skip: !HAVE_PY }, () => {
  const H1 = "﻿#!/usr/bin/env -S run-it \"--flag\n";
  assert.deepEqual(defsOf("a.rs", H1 + SH_BODY + SH_TAIL, H1 + SH_BODY + BLK + SH_TAIL).defs, ["Foo@a.rs:2", "Foo@a.rs:3", "TEMPLATE@a.rs:6"]); // 8.10.1 (#162.1): TEMPLATE too
});

test("8.9.26 review B6: #! then a comment that leads to [ is an inner attribute, not a shebang (fail closed)", { skip: !HAVE_PY }, () => {
  const H2 = "#! /*\n \" \n*/ [allow(unused)]\n";
  assert.deepEqual(defsOf("a.rs", H2 + SH_BODY + SH_TAIL, H2 + SH_BODY + BLK + SH_TAIL).defs, ["Foo@a.rs:4", "Foo@a.rs:5"]);
});

test("8.9.26 review: a shebang only in the NEW file pins the new-file lex to line 1 (top)", { skip: !HAVE_PY }, () => {
  // a hunk adds line 1 `#! run "` and an honest whole new block at the end. The base has no shebang;
  // the new file's line 1 is a shebang, so its quote opens nothing and the block is proven
  const base = B("impl Display for A", 1);
  assert.deepEqual(defsOf("a.rs", base, "#! run \"\n" + base + "\n" + B("impl Display for B", 2)).defs, []);
  // a shebang only in the BASE (a hunk deletes it): the base lex is pinned to line 1
  const sb = "#! run \"\n" + base;
  assert.deepEqual(defsOf("a.rs", sb, base + "\n" + B("impl Display for B", 2)).defs, []);
  // both keep it
  assert.deepEqual(defsOf("a.rs", sb, sb + "\n" + B("impl Display for B", 2)).defs, []);
});

test("8.9.26 review N6: a stray ' inside a new block falls back to the re-add rule, with no exception", { skip: !HAVE_PY }, () => {
  const base = B("impl Display for A", 1);
  assert.deepEqual(defsOf("a.rs", base, base + "\nimpl Display for B {\n    fn g() { let _ = 'ab'; }\n    fn h() {}\n}\n"), { defs: ["A@a.rs:1", "Display@a.rs:1"], unattributed: ["a.rs:5"] });
});

test("8.9.26 review M8/M10: a self type the lookahead refuses (dyn Fn(u8)) names the trait only", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl Tr for dyn Fn(u8) {\n"), ["Tr@a.rs:3"]);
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
