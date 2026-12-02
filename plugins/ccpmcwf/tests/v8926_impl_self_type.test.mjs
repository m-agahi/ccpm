// ccpmcwf 8.9.26 (yaadgaar #134, #135): Max ruled (2026-12-02) that changed_defs.py names a Rust trait
// impl `impl Trait for X` by its SELF TYPE X: the last path segment of the type, without its generics.
// Before, the trait was the name, so a new `impl Display for B` re-added the name Display and named
// every base `impl Display for A` in the file (#134), and a plain `impl a::B for X` was named by its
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
// an item line added directly in the impl names the impl: the name it gets is the rule under test
function implName(header) {
  const base = "use x;\n\n" + header + A + "}\n";
  const o = defsOf("a.rs", base, "use x;\n\n" + header + A + "    const Z: i32 = evil();\n}\n");
  assert.deepEqual(o.unattributed, [], header);
  return o.defs;
}

test("8.9.26 (#134): a trait impl is named by its self type, the last path segment without its generics", { skip: !HAVE_PY }, () => {
  const cases = {
    "impl Trait for X {\n": "X",
    "impl fmt::Display for X {\n": "X",
    "impl a::B for c::D {\n": "D",
    "impl<T> Trait for Wrapper<T> {\n": "Wrapper",
    "impl<T: Into<Vec<u8>>> a::b::Trait for X<T> {\n": "X",
    "impl<T> From<Vec<T>> for X<T> {\n": "X",
    "impl<T> Trait for X<T> where T: Clone {\n": "X",
    "unsafe impl Send for X {\n": "X",
    "impl !Sync for X {\n": "X",
    "impl<'a> Trait<'a> for X<'a> {\n": "X",
  };
  for (const [h, n] of Object.entries(cases)) assert.deepEqual(implName(h), [n + "@a.rs:3"], h);
});

test("8.9.26 (#134): an inherent impl keeps its name; a path type is named by its last segment", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl X {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl<T> X<T> {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl a::X {\n"), ["X@a.rs:3"]);
});

test("8.9.26 (#134): &X, &'a mut X and dyn T name the type after the markers; Box<X> names Box", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl Trait for &X {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl<'a> Trait for &'a mut X {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl Trait for dyn Other {\n"), ["Other@a.rs:3"]);
  assert.deepEqual(implName("impl<T> Trait for Box<T> {\n"), ["Box@a.rs:3"]);
});

test("8.9.26 (#134): no readable self type, or a blanket impl over a generic, fails closed to the trait", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl<T> Trait for [T] {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<A, B> Trait for (A, B) {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl Trait for fn(i32) {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T> Trait for *const T {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T: Clone> Trait for T {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T> Trait for &T {\n"), ["Trait@a.rs:3"]);
  assert.deepEqual(implName("impl<T> fmt::Display for <T as Tr>::Out {\n"), ["Display@a.rs:3"]);
});

test("8.9.26 (#134): a new trait impl for another type no longer names the base impls of that trait", { skip: !HAVE_PY }, () => {
  // the 8.9.13 fixture of #134: the old program recorded Display@a.rs:1
  const base = "impl Display for A {\n    fn fmt(&self) -> i32 {\n        1\n    }\n}\n";
  const o = defsOf("a.rs", base, base + "\nimpl Display for B {\n    fn fmt(&self) -> i32 {\n        2\n    }\n}\n");
  assert.deepEqual(o, { defs: [], unattributed: [] });
  // a new impl of another trait for a type the file already implements names that type's base impls
  const o2 = defsOf("a.rs", base, base + "\nimpl Debug for A {\n    fn fmt(&self) -> i32 {\n        2\n    }\n}\n");
  assert.deepEqual(o2.defs, ["A@a.rs:1"]);
});

test("8.9.26 (#135): a plain and a generic impl of a path trait get the same name", { skip: !HAVE_PY }, () => {
  assert.deepEqual(implName("impl fmt::Display for X {\n"), ["X@a.rs:3"]);
  assert.deepEqual(implName("impl<T> fmt::Display for X<T> {\n"), ["X@a.rs:3"]);
  // the fail-closed trait name is the last path segment too, never the module
  assert.deepEqual(implName("impl<T> fmt::Display for [T] {\n"), ["Display@a.rs:3"]);
  assert.deepEqual(implName("impl a::b::Tr for (A, B) {\n"), ["Tr@a.rs:3"]);
});

test("8.9.26: a word that only starts with impl is no impl header", { skip: !HAVE_PY }, () => {
  // Go: an assignment to a variable named impl stays module-level code
  const G = "package x\n\nfunc a() int {\n\treturn 1\n}\n";
  assert.deepEqual(defsOf("a.go", G, G + "\nimplementation := 2\n").unattributed, ["a.go:5"]);
});

test("8.9.26 (#134): the planner and plan-audit roles and the README state the self-type rule", () => {
  const plan = readFileSync(join(HERE, "..", "roles", "scope-and-plan.md"), "utf8");
  const audit = readFileSync(join(HERE, "..", "roles", "plan-audit.md"), "utf8");
  const readme = readFileSync(join(HERE, "..", "README.md"), "utf8");
  assert.ok(plan.includes("A Rust `impl` block counts as the class, named by its self type"), "scope-and-plan");
  assert.ok(!plan.includes("the trait in `impl Trait for X`"), "scope-and-plan: the old rule is gone");
  assert.ok(audit.includes("the class (for `impl Trait for X`, the self type `X`) missing from the map"), "plan-audit");
  assert.ok(!audit.includes("for `impl Trait for X`, the trait)"), "plan-audit: the old rule is gone");
  assert.ok(!readme.includes("name the trait);"), "README: the old rule is gone");
});
