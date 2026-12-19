// ccpmcwf 8.10.19: a Rust `mod` line was a false stop. The definition patterns did not read `mod`
// (KEYWORD_DEF has `module`), so brace_top saw an item keyword it could not read (RS_OWNER_WORD) and
// left the line unproven. A real build that added `pub mod idem;` to a crate
// root stopped at the callers gate (class safety). Rust already has a literal lexer (rs_lex, 8.9.26), so
// the cause was the pattern gap, not a missing scanner. Now a .rs file reads `mod x;` and `mod x {` as
// named items, the way `struct X;`, `type X = ..;` and a Ruby `module` are read: the column-0 item proof
// (rs_item_end) applies to them unchanged. Max's ruling 2026-12-19: only the header line names the module;
// a line in a mod body keeps the 8.10.16 reading. A `mod` line inside a string, a comment or after a lexer
// error still fails closed.
//
// Run: node --test plugins/*/tests/*.test.mjs (under the memory cap, see CI)

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { SCRIPTS_SRC, HAVE_PY, scratchRepo, sh, spawnSync } from "./harness.mjs";

const PROG = join(SCRIPTS_SRC, "changed_defs.py");

function scan(path, before, after) {
  const wt = scratchRepo("fleet-81019-");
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

const P = "src/lib.rs";
const BASE = "//! Crate doc.\n\npub mod a;\n\nuse std::fmt;\n\npub fn foo() -> u32 {\n    1\n}\n";
const TESTS = BASE + "\n#[cfg(test)]\nmod tests {\n    use super::*;\n\n    #[test]\n    fn t1() {\n        assert_eq!(foo(), 1);\n    }\n}\n";
const NONE = { defs: [], unattributed: [], unproven: [] };

test("8.10.19: a crate-root `pub mod x;` added is a new item, no stop", { skip: !HAVE_PY }, () => {
  assert.deepEqual(scan(P, BASE, BASE.replace("pub mod a;\n", "pub mod a;\npub mod idem;\n")), NONE);
  assert.deepEqual(scan(P, BASE, BASE.replace("use std::fmt;\n", "use std::fmt;\npub mod idem;\n")), NONE);
  assert.deepEqual(scan(P, BASE, BASE.replace("pub mod a;\n", "pub mod a;\npub(crate) mod x;\n")), NONE);
  assert.deepEqual(scan(P, BASE, BASE.replace("pub mod a;\n", "pub mod a;\n#[path = \"x.rs\"]\nmod y;\n")), NONE);
  // the #717 shape: a crate doc line changed and a module added
  const o = scan(P, BASE, BASE.replace("Crate doc.", "Crate doc, with idem.").replace("pub mod a;\n", "pub mod a;\npub mod idem;\n"));
  assert.deepEqual(o, { defs: [], unattributed: [P + ":1"], unproven: [] });
});

test("8.10.19: a changed or deleted `mod` line names the module", { skip: !HAVE_PY }, () => {
  assert.deepEqual(scan(P, BASE, BASE.replace("pub mod a;\n", "pub(crate) mod a;\n")), { defs: ["a@" + P + ":3"], unattributed: [], unproven: [] });
  assert.deepEqual(scan(P, BASE, BASE.replace("pub mod a;\n", "")), { defs: ["a@" + P + ":3"], unattributed: [], unproven: [] });
  assert.deepEqual(scan(P, BASE, BASE.replace("pub mod a;\n", "pub mod b;\n")).defs, ["a@" + P + ":3"]);
});

test("8.10.19: an inline `mod tests` block: added (no stop); a line in its body keeps the 8.10.16 reading", { skip: !HAVE_PY }, () => {
  assert.deepEqual(scan(P, BASE, TESTS), NONE);
  // Max's ruling 2026-12-19: a line of the mod body outside any fn keeps the 8.10.16 reading (unproven)
  const u = scan(P, TESTS, TESTS.replace("    use super::*;\n", "    use super::*;\n    use std::io;\n"));
  assert.deepEqual(u, { defs: [], unattributed: [], unproven: [P + ":13"] });
  // a fn body edit still names the fn
  assert.deepEqual(scan(P, TESTS, TESTS.replace("foo(), 1", "foo(), 2")).defs, ["t1@" + P + ":16"]);
  // a new fn in the mod body: the 8.10.16 reading too (unproven)
  assert.deepEqual(scan(P, TESTS, TESTS.replace("    #[test]\n", "    #[test]\n    fn t0() {}\n\n    #[test]\n")).unproven, [P + ":14"]);
});

test("8.10.19: `macro_rules!` stays unread (known limit: a top-level macro added is still a stop)", { skip: !HAVE_PY }, () => {
  // reading it moved a changed line of a macro body from its fn-shaped line to the macro (a name dropped in the sweep)
  const M = BASE + "\nmacro_rules! m {\n    () => {};\n}\n";
  assert.deepEqual(scan(P, BASE, M).unproven, [P + ":9"]);
});

test("8.10.19: unchanged readings: //!, use, const, static", { skip: !HAVE_PY }, () => {
  assert.deepEqual(scan(P, BASE, BASE.replace("Crate doc.", "Crate doc 2.")), { defs: [], unattributed: [P + ":1"], unproven: [] });
  assert.deepEqual(scan(P, BASE, BASE.replace("use std::fmt;\n", "use std::fmt;\nuse std::io;\n")), { defs: [], unattributed: [P + ":5"], unproven: [] });
  assert.deepEqual(scan(P, BASE, BASE.replace("use std::fmt;\n", "use std::fmt;\nconst X: u32 = 1;\nstatic Y: u32 = 2;\n")), NONE);
});

test("8.10.19: a `mod` line in a literal, a comment, a fn body or after a lexer error is no item", { skip: !HAVE_PY }, () => {
  // inside a raw string: read as `struct Q;` there is read (an item-shaped line in a literal fails closed)
  const RB = BASE.replace("use std::fmt;\n", "const S: &str = r#\"\nx\n\"#;\n");
  assert.deepEqual(scan(P, RB, RB.replace("x\n", "x\nmod q;\n")), scan(P, RB, RB.replace("x\n", "x\nstruct Q;\n")));
  assert.deepEqual(scan(P, RB, RB.replace("x\n", "x\nmod q;\n")).unproven, [P + ":6"]);
  // inside a nested block comment: never an item
  const CB = BASE.replace("use std::fmt;\n", "/* /*\n*/\nx\n*/\n");
  const c = scan(P, CB, CB.replace("x\n", "mod q;\nx\n"));
  assert.deepEqual(c.defs, [], JSON.stringify(c));
  // after a char the lexer cannot classify: unproven
  assert.notDeepEqual(scan(P, BASE, BASE.replace("use std::fmt;\n", "const C: char = '\\q';\nmod q;\n")).unproven, []);
  // a column-0 mod line inside a fn body: the fn is named, or the line is unproven
  const f = scan(P, BASE, BASE.replace("    1\n", "mod q;\n    1\n"));
  assert.ok(f.defs.includes("foo@" + P + ":7") || f.unproven.length > 0, JSON.stringify(f));
});

test("8.10.19: `mod` is read in .rs files only", { skip: !HAVE_PY }, () => {
  // a Ruby line `mod x` is a call, not a definition: no name
  const R = "def a\n  1\nend\n";
  const o = scan("a.rb", R, R.replace("  1\n", "  1\nmod x\n"));
  assert.ok(!o.defs.some((d) => d.startsWith("x@")), JSON.stringify(o));
});

test("8.10.19: in a `mod` body the lexer owner of an inner item wins over the module (no 8.10.10 name dropped)", { skip: !HAVE_PY }, () => {
  // a fn closer at the fn's own indent, under a where-split impl header: 8.10.10 named the fn (rs_owner)
  const B = "mod inner {\n    use super::*;\n\n    impl<T> Tr for Vec<T>\n    where\n        T: Copy,\n    {\n        fn f(&self) -> u8 {\n            1\n        }\n    }\n}\n";
  const o = scan(P, B, B.replace("            1\n        }\n", "            1\n        } \n"));
  assert.deepEqual(o, { defs: ["f@" + P + ":8"], unattributed: [], unproven: [] });
  // a line of a macro_rules! body inside a mod names the macro (rs_owner), not the module
  const M = "#[cfg(test)]\nmod tests {\n    macro_rules! tt {\n        ($a:expr) => {\n            assert!($a);\n        };\n    }\n}\n";
  assert.deepEqual(scan(P, M, M.replace("assert!($a);", "assert!(!$a);")).defs, ["tt@" + P + ":3"]);
});

test("8.10.19: a changed `mod` line inside a block keeps the 8.10.10 reading too (its owner, and the stop)", { skip: !HAVE_PY }, () => {
  const B = "macro_rules! root {\n    () => {\n        mod lib {\n            pub use core::*;\n        }\n    };\n}\n";
  const o = scan(P, B, B.replace("        mod lib {\n", "        mod lib { \n"));
  assert.deepEqual(o.defs, ["lib@" + P + ":3", "root@" + P + ":1"]);
  assert.deepEqual(o.unproven, [P + ":3"]);
});

test("8.10.19: an item moved into or out of a `mod` body (a moved `}`) still stops", { skip: !HAVE_PY }, () => {
  const B = "mod m {\n    fn a() {}\n}\n\npub fn b() {}\n";
  // the `}` of m moved below b: b is now m::b
  assert.deepEqual(scan(P, B, "mod m {\n    fn a() {}\n\npub fn b() {}\n}\n").unproven, [P + ":3"]);
  assert.ok(scan(P, B, "mod m {\n    fn a() {}\n\n    pub fn b() {}\n}\n").unproven.includes(P + ":3"));
  // m closed early: a is now crate::a
  assert.deepEqual(scan(P, B, "mod m {\n}\n    fn a() {}\n\npub fn b() {}\n").unproven, [P + ":3"]);
});

// review of #177 (FIX-FIRST): the module is named only when its own `{` is the TOP lexer stack entry and
// the `mod` line opens only that `{`. One-line shapes and bracket continuations stay unproven, as in 8.10.16
const SHAPES = {
  "mod x { fn f() {": ["mod x { fn f() {\n        let v = 1;\n        v\n    }\n}\n", "        let v = 1;\n", "f"],
  "mod m { const D: u8 = {": ["mod m { const D: u8 = {\n    let v = 1;\n    v\n}; }\n", "    let v = 1;\n", "D"],
  "mod a { mod b {": ["mod a { mod b {\n    pub fn g() {}\n    pub const Q: u8 = 1;\n} }\n", "    pub const Q: u8 = 1;\n", "b"],
  "a static array element": ["mod m {\n    pub static S: [u8; 2] = [\n        1,\n        2,\n    ];\n}\n", "        1,\n", "S"],
  "a const continuation in ( )": ["mod m {\n    pub const X: u32 = (\n        1\n        + 2\n    );\n}\n", "        + 2\n", "X"],
};
const onlyMod = (o) => o.unproven.length === 0 && o.defs.every((d) => /^(x|m|a)@/.test(d));
for (const [name, [B, line]] of Object.entries(SHAPES)) {
  test("8.10.19 review of #177: " + name + ": a body edit never names only the module (base and NEW side)", { skip: !HAVE_PY }, () => {
    const edits = {
      change: B.replace(line, line.replace(/\n$/, " \n")),
      delete: B.replace(line, ""),
      add: B.replace(line, line + line),
    };
    for (const [k, N] of Object.entries(edits)) {
      const o = scan(P, B, N);
      assert.ok(!onlyMod(o), k + ": " + JSON.stringify(o));
    }
  });
}

// Max's ruling 2026-12-19 (second review of #177): only `mod` HEADER lines name the module; a body line inside
// a mod keeps the 8.10.16 reading. A continuation line of an item in a mod body is unproven, as in 8.10.16
const CONT = {
  "a const continuation (= 1 / + 2;)": ["mod m {\n    pub const X: u32 = 1\n        + 2;\n}\n", "        + 2;\n"],
  "a const continuation (= / 5;)": ["mod m {\n    pub const X: u32 =\n        5;\n}\n", "        5;\n"],
  "a static continuation (= / 3;)": ["mod m {\n    static Y: u32 =\n        3;\n}\n", "        3;\n"],
};
for (const [name, [B, line]] of Object.entries(CONT)) {
  test("8.10.19 ruling: " + name + " inside a mod: change and delete stay unproven", { skip: !HAVE_PY }, () => {
    for (const N of [B.replace(line, line.replace(/\n$/, " \n")), B.replace(line, "")]) {
      const o = scan(P, B, N);
      assert.ok(o.unproven.length > 0 && !o.defs.some((d) => d.startsWith("m@")), JSON.stringify(o));
    }
  });
}
