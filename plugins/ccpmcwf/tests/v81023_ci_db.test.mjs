// ccpmcwf 8.10.23 (yaadgaar #196): the fleet test DB version against the repo's CI.
// (a) The run's test DB uses the major the repo declares in .fleet-test-db.json, from a fixed list of
//     pinned images (DB_IMAGES: mariadb 11.4 and 11.8). An unknown major stops the run (never a fallback).
// (d) test_db_decl.py also reads the MariaDB/MySQL service images of the repo's CI files at
//     origin/<default> (.github/workflows/*.yml|*.yaml, .gitlab-ci.yml) into ci_db. The engine compares
//     each parseable major with the declared one in infra:branch-scan (plan) and infra:verify-plan
//     (build), before db-up and before any role: a mismatch is a safety stop. No DB image, or only
//     unparseable tags (latest, a bare major, a variable), or a reusable workflow, is "unknown": an
//     advisory line in the run log, never a stop.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { ARGS, happy, run, call, inputsOf, SCRIPTS_SRC, SOURCE, scratchRepo, sh, spawnSync } from "./harness.mjs";

const READER = join(SCRIPTS_SRC, "test_db_decl.py");
const DECL = { version: 1, engine: "mariadb", major: "11.4", env: "YADGAR_TEST_DSN" };
const IMG_114 = "docker.io/library/mariadb@sha256:d1891ede5a559f1086f55053bb8cc1569b0298338c4d72d71725a7f74f6ba620";
const IMG_118 = "docker.io/library/mariadb@sha256:f16d7a344413e519dff518f27bdb221388f84b0d274c97c4fb5f2cb0dc1b34fa";

// ---------------------------------------------------------------- the program

function repo(files, fn) {
  const wt = scratchRepo("fleet-81020-ci-");
  try {
    writeFileSync(join(wt, "a.txt"), "a\n");
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(wt, p)), { recursive: true });
      if (c && typeof c === "object" && c.link) symlinkSync(c.link, join(wt, p));
      else writeFileSync(join(wt, p), c);
    }
    sh(wt, "git", "add", "-A");
    sh(wt, "git", "commit", "-qm", "base");
    sh(wt, "git", "update-ref", "refs/remotes/origin/master", "HEAD");
    // the worktree is never read: a CI file only on disk does not count
    mkdirSync(join(wt, ".github", "workflows"), { recursive: true });
    writeFileSync(join(wt, ".github", "workflows", "disk-only.yml"), "    image: mariadb:10.6\n");
    return fn(wt);
  } finally {
    rmSync(wt, { recursive: true, force: true });
  }
}
const read = (wt) => {
  const r = spawnSync("python3", ["-I", READER, wt, "master"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const withDecl = (files, decl = DECL) => Object.assign({ ".fleet-test-db.json": JSON.stringify(decl) }, files);
const GH = (img) => "jobs:\n  test:\n    runs-on: ubuntu-latest\n    services:\n      mariadb:\n        image: " + img + "\n        ports: ['3306:3306']\n";

test("8.10.23 (#196): the program reads a GitHub service image (.yaml and .yml) at origin/<default>", () => {
  repo(withDecl({ ".github/workflows/ci.yaml": GH("mariadb:11.8.9"), ".github/workflows/lint.yml": GH('"docker.io/library/mysql:8.0" # comment') }), (wt) => {
    const o = read(wt);
    assert.equal(o.error, null);
    assert.deepEqual(o.ci_db.files, [".github/workflows/ci.yaml", ".github/workflows/lint.yml"]);
    assert.deepEqual(o.ci_db.images, [
      { file: ".github/workflows/ci.yaml", image: "mariadb:11.8.9", engine: "mariadb", major: "11.8" },
      { file: ".github/workflows/lint.yml", image: "docker.io/library/mysql:8.0", engine: "mysql", major: "8.0" },
    ]);
    assert.deepEqual(o.ci_db.calls, []);
    assert.deepEqual(o.ci_db.skipped, []);
  });
});

test("8.10.23 (#196): unparseable tags give major null (latest, bare major, variable, digest only, no tag)", () => {
  const tags = ["mariadb:latest", "mariadb:11", "mariadb:${{ matrix.db }}", "mariadb@sha256:" + "a".repeat(64), "mariadb", "mariadb:lts"];
  const files = {};
  tags.forEach((t, i) => (files[".github/workflows/w" + i + ".yml"] = GH(t)));
  repo(withDecl(files), (wt) => {
    const o = read(wt);
    assert.equal(o.error, null);
    assert.equal(o.ci_db.images.length, tags.length);
    for (const im of o.ci_db.images) {
      assert.equal(im.engine, "mariadb");
      assert.equal(im.major, null, im.image);
    }
  });
});

test("8.10.23 (#196): tags with a patch or a suffix give the major; a digest after the tag is ignored", () => {
  const files = {
    ".github/workflows/a.yml": GH("mariadb:11.8-noble"),
    ".github/workflows/b.yml": GH("quay.io/x/mariadb:10.11.9@sha256:" + "b".repeat(64)),
    ".github/workflows/c.yml": "jobs:\n  t:\n    container: 'mariadb:11.4.13'\n",
  };
  repo(withDecl(files), (wt) => {
    const o = read(wt);
    assert.deepEqual(o.ci_db.images.map((i) => i.major), ["11.8", "10.11", "11.4"]);
  });
});

test("8.10.23 (#196): GitLab services (list and name forms) and image are read; $VAR is unknown", () => {
  const gl = "image: rust:1.80\nservices:\n  - mariadb:11.8\n  - name: mysql:8.4\n    alias: db\n  - name: mariadb:$MARIADB_VERSION\ntest:\n  script:\n    - cargo test\n";
  repo(withDecl({ ".gitlab-ci.yml": gl }), (wt) => {
    const o = read(wt);
    assert.equal(o.error, null);
    assert.deepEqual(o.ci_db.files, [".gitlab-ci.yml"]);
    assert.deepEqual(o.ci_db.images, [
      { file: ".gitlab-ci.yml", image: "mariadb:11.8", engine: "mariadb", major: "11.8" },
      { file: ".gitlab-ci.yml", image: "mysql:8.4", engine: "mysql", major: "8.4" },
      { file: ".gitlab-ci.yml", image: "mariadb:$MARIADB_VERSION", engine: "mariadb", major: null },
    ]);
  });
});

test("8.10.23 (#196): a reusable workflow call and a GitLab include are recorded, never followed", () => {
  const gh = "jobs:\n  ci:\n    uses: yadgarhq/actions/.github/workflows/ci-pr.yaml@main\n  local:\n    uses: ./.github/workflows/other.yml\n";
  repo(withDecl({ ".github/workflows/ci.yaml": gh, ".gitlab-ci.yml": "include:\n  - project: g/ci\n    file: db.yml\n" }), (wt) => {
    const o = read(wt);
    assert.deepEqual(o.ci_db.images, []);
    assert.deepEqual(o.ci_db.calls, [
      { file: ".github/workflows/ci.yaml", uses: "yadgarhq/actions/.github/workflows/ci-pr.yaml@main" },
      { file: ".gitlab-ci.yml", uses: "include" },
    ]);
  });
});

test("8.10.23 (#196): other images, apt package lines and step names are not DB images", () => {
  const gh = "jobs:\n  t:\n    container: rust:1.80\n    steps:\n      - name: install mysql-client\n      - run: apt-get install -y mariadb-client\n";
  repo(withDecl({ ".github/workflows/ci.yml": gh }), (wt) => {
    assert.deepEqual(read(wt).ci_db.images, []);
  });
});

test("8.10.23 (#196): a symlink or a non-YAML file in the workflows dir is skipped, not read", () => {
  repo(withDecl({ ".github/workflows/real.txt": GH("mariadb:10.6"), ".github/workflows/ci.yml": { link: "real.txt" } }), (wt) => {
    const o = read(wt);
    assert.deepEqual(o.ci_db.images, []);
    assert.deepEqual(o.ci_db.skipped, [{ file: ".github/workflows/ci.yml", why: "not a file" }]);
  });
});

test("8.10.23 (#196): no declaration reads no CI (ci_db null); no CI files is an empty read", () => {
  repo({ ".github/workflows/ci.yml": GH("mariadb:11.8") }, (wt) => {
    const o = read(wt);
    assert.equal(o.decl, null);
    assert.equal(o.ci_db, null);
  });
  repo(withDecl({}), (wt) => {
    const o = read(wt);
    assert.deepEqual(o.ci_db, { files: [], images: [], calls: [], skipped: [], unparsed: [] });
  });
});

// ---------------------------------------------------------------- the workflow

const CI = (images, calls = []) => ({ files: [...new Set(images.map((i) => i.file))], images, calls, skipped: [], unparsed: [] });
function withTestDb(s, decl, ci) {
  const td = (prompt) => ({ decl, error: null, args: [inputsOf(prompt).main_worktree, inputsOf(prompt).default_branch], ci_db: ci });
  const bs = s["infra:branch-scan"];
  const vp = s["infra:verify-plan"];
  s["infra:branch-scan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(bs)), { test_db: td(prompt) });
  s["infra:verify-plan"] = (prompt) => Object.assign(JSON.parse(JSON.stringify(vp)), { test_db: td(prompt) });
  return s;
}
const F = ".github/workflows/ci.yaml";

test("8.10.23 (#196) (a): DB_IMAGES pins mariadb 11.4 and 11.8 by digest, nothing else", () => {
  const m = /\nconst DB_IMAGES = (\{[\s\S]*?\n\});/.exec(SOURCE);
  assert.ok(m);
  assert.deepEqual(Function("return " + m[1])(), { "mariadb:11.4": IMG_114, "mariadb:11.8": IMG_118 });
});

test("8.10.23 (#196) (a): a repo that declares 11.8 gets the pinned 11.8 image at db-up", async () => {
  const out = await run(withTestDb(happy(), Object.assign({}, DECL, { major: "11.8" }), CI([{ file: F, image: "mariadb:11.8.9", engine: "mariadb", major: "11.8" }])), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.equal(inputsOf(call(out.plan, "infra:db-up").prompt).image, IMG_118);
});

for (const major of ["10.6", "11.6", "12.0"])
  test("8.10.23 (#196) (a): an unknown major " + major + " stops before any role or container", async () => {
    const out = await run(withTestDb(happy(), Object.assign({}, DECL, { major }), CI([])), ARGS);
    assert.equal(out.result.status, "needs_human");
    assert.equal(out.result.stop_gate, "db");
    assert.match(out.result.reason, new RegExp("no pinned image for mariadb " + major.replace(".", "\\.") + " \\(known: mariadb:11\\.4, mariadb:11\\.8\\)"));
    assert.ok(!out.labels.some((l) => /^role:|db-up/.test(l)), out.labels.join(", "));
  });

test("8.10.23 (#196) (d): CI 11.8 against a declared 11.4 is a safety stop naming both versions and the files", async () => {
  const out = await run(withTestDb(happy(), DECL, CI([{ file: F, image: "mariadb:11.8.9", engine: "mariadb", major: "11.8" }])), ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "db");
  assert.match(out.result.reason, /\.fleet-test-db\.json at origin\/\S+ declares mariadb 11\.4/);
  assert.match(out.result.reason, /\.github\/workflows\/ci\.yaml runs mariadb:11\.8\.9 \(mariadb 11\.8\)/);
  assert.match(out.result.reason, /change "major" in \.fleet-test-db\.json/);
  assert.ok(!out.labels.some((l) => /^role:|db-up/.test(l)), out.labels.join(", "));
});

test("8.10.23 (#196) (d): a mysql CI image against the mariadb declaration stops (another engine)", async () => {
  const out = await run(withTestDb(happy(), DECL, CI([{ file: F, image: "mysql:8.0", engine: "mysql", major: "8.0" }])), ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "db");
  assert.match(out.result.reason, /runs mysql:8\.0 \(mysql 8\.0\)/);
});

test("8.10.23 (#196) (d): a CI matrix with the declared major and another major stops", async () => {
  const imgs = [
    { file: F, image: "mariadb:11.4", engine: "mariadb", major: "11.4" },
    { file: F, image: "mariadb:11.8", engine: "mariadb", major: "11.8" },
  ];
  const out = await run(withTestDb(happy(), DECL, CI(imgs)), ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.match(out.result.reason, /runs mariadb:11\.8 \(mariadb 11\.8\)/);
});

test("8.10.23 (#196) (d): a matching CI image goes on and logs the match", async () => {
  // review of 3643727: a null-major image next to it would make this unknown (see the strict MATCH tests below)
  const out = await run(withTestDb(happy(), DECL, CI([{ file: F, image: "mariadb:11.4.13", engine: "mariadb", major: "11.4" }])), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => /test database vs CI: mariadb 11\.4 matches \.github\/workflows\/ci\.yaml \(mariadb:11\.4\.13\)/.test(l)), out.logs.join("\n"));
  assert.equal(inputsOf(call(out.plan, "infra:db-up").prompt).image, IMG_114);
});

for (const [name, ci, re] of [
  ["no CI file", CI([]), /no MariaDB or MySQL service image in the CI files/],
  ["an unparseable tag", CI([{ file: F, image: "mariadb:latest", engine: "mariadb", major: null }]), /mariadb:latest/],
  ["a reusable workflow", CI([], [{ file: F, uses: "yadgarhq/actions/.github/workflows/ci-pr.yaml@main" }]), /calls yadgarhq\/actions\/\.github\/workflows\/ci-pr\.yaml@main \(not read\)/],
])
  test("8.10.23 (#196) (d): " + name + " is unknown: an advisory, never a stop", async () => {
    const out = await run(withTestDb(happy(), DECL, ci), ARGS);
    assert.equal(out.result.status, "ok", out.result.reason);
    const adv = out.logs.filter((l) => /test database vs CI: unknown/.test(l) && /advisory/.test(l));
    assert.ok(adv.length >= 1, out.logs.join("\n"));
    assert.ok(adv.some((l) => re.test(l)), adv.join("\n"));
  });

test("8.10.23 (#196) (d): a declaration relay with no CI read halts (failed); the program always prints one", async () => {
  for (const bad of [null, "x", { files: [], images: "x", calls: [], skipped: [], unparsed: [] }]) {
    const out = await run(withTestDb(happy(), DECL, bad), ARGS);
    assert.equal(out.result.status, "failed", JSON.stringify(bad));
    assert.equal(out.result.stop_gate, "db");
    assert.match(out.result.reason, /ci_db/);
  }
});

test("8.10.23 (#196) (d): CI that moved to another major after the plan stops the build at verify-plan, before the test writers", async () => {
  const s = withTestDb(happy(), DECL, CI([{ file: F, image: "mariadb:11.4", engine: "mariadb", major: "11.4" }]));
  const vp = s["infra:verify-plan"];
  s["infra:verify-plan"] = (prompt) => {
    const r = vp(prompt);
    r.test_db.ci_db = CI([{ file: F, image: "mariadb:11.8.9", engine: "mariadb", major: "11.8" }]);
    return r;
  };
  const out = await run(s, ARGS);
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "db");
  assert.match(out.result.reason, /declares mariadb 11\.4, but CI .*mariadb 11\.8/);
  assert.ok(out.labels.includes("infra:verify-plan"), out.labels.join(", "));
  assert.ok(!out.labels.some((l) => /^role:fleet-test-writer/.test(l)), out.labels.join(", "));
});

test("8.10.23 (#196): more than 64 skipped CI files are capped (63 rows and one summary row), so unknown never turns into a relay stop", () => {
  const files = { ".github/workflows/real.txt": "x\n" };
  for (let i = 0; i < 70; i++) files[".github/workflows/l" + String(i).padStart(2, "0") + ".yml"] = { link: "real.txt" };
  repo(withDecl(files), (wt) => {
    const o = read(wt);
    assert.equal(o.error, null);
    assert.equal(o.ci_db.skipped.length, 64);
    assert.deepEqual(o.ci_db.skipped[63], { file: "(7 more)", why: "not listed" });
  });
});

test("8.10.23 (#196) (d): a match next to a reusable workflow call is unknown (the call may hold a database), never a clean match", async () => {
  const ci = CI([{ file: F, image: "mariadb:11.4", engine: "mariadb", major: "11.4" }], [{ file: F, uses: "o/r/.github/workflows/db.yml@main" }]);
  const out = await run(withTestDb(happy(), DECL, ci), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.logs.some((l) => /test database vs CI: mariadb 11\.4 matches/.test(l)), out.logs.join("\n"));
  assert.ok(out.logs.some((l) => /test database vs CI: unknown \(.*\.github\/workflows\/ci\.yaml calls o\/r\/\.github\/workflows\/db\.yml@main \(not read\).*\); advisory/.test(l)), out.logs.join("\n"));
});

// ---------------------------------------------------------------- review of #179 (head 02cd6a0)

const DECL_118 = Object.assign({}, DECL, { major: "11.8" });
const SHAPES = {
  "flow mapping": "jobs:\n  t:\n    services:\n      db: {image: \"mariadb:11.4\", ports: ['3306:3306']}\n",
  "anchor and alias": "x-db: &dbsvc\n  image: &db mariadb:11.4\njobs:\n  t:\n    services:\n      db:\n        image: *db\n",
  "folded scalar": "jobs:\n  t:\n    services:\n      db:\n        image: >-\n          mariadb:11.4\n",
  "flow-sequence matrix": "jobs:\n  t:\n    strategy:\n      matrix:\n        img: [mariadb:11.4, mariadb:11.8]\n    services:\n      db:\n        image: ${{ matrix.img }}\n",
};
for (const [shape, yml] of Object.entries(SHAPES))
  test("review #179 (1): a " + shape + " image is read (major 11.4)", () => {
    repo(withDecl({ ".github/workflows/ci.yml": yml }, DECL_118), (wt) => {
      const o = read(wt);
      assert.equal(o.error, null);
      assert.ok(o.ci_db.images.some((i) => i.engine === "mariadb" && i.major === "11.4"), JSON.stringify(o.ci_db.images));
    });
  });

test("review #179 (1): the image token is read anywhere on a line, once per line, with a registry prefix", () => {
  const yml = "jobs:\n  t:\n    steps:\n      - run: docker run -d ghcr.io/x/mariadb:11.8.9 && echo ok\n    services:\n      db:\n        image: mariadb:11.8.9\n";
  repo(withDecl({ ".github/workflows/ci.yml": yml }, DECL_118), (wt) => {
    assert.deepEqual(read(wt).ci_db.images, [
      { file: ".github/workflows/ci.yml", image: "ghcr.io/x/mariadb:11.8.9", engine: "mariadb", major: "11.8" },
      { file: ".github/workflows/ci.yml", image: "mariadb:11.8.9", engine: "mariadb", major: "11.8" },
    ]);
  });
});

test("review #179 (1): a file that names mariadb or mysql with no image parsed is an unparsed reference, not 'no image'", () => {
  const yml = "jobs:\n  t:\n    services:\n      db:\n        image: ${{ vars.DB_IMAGE }}  # MariaDB\n    env:\n      DB: MySQL\n";
  repo(withDecl({ ".github/workflows/ci.yml": yml, ".github/workflows/other.yml": "jobs: {}\n" }), (wt) => {
    const o = read(wt);
    // review of 28d745d: the ${{ }} image value is a null-major reference with no engine named
    assert.deepEqual(o.ci_db.images, [{ file: ".github/workflows/ci.yml", image: "${{ vars.DB_IMAGE }}", engine: "unknown", major: null }]);
    assert.deepEqual(o.ci_db.unparsed, [".github/workflows/ci.yml"]);
  });
});

test("review #179 (2): a 256 KiB line with internal spaces parses in linear time", () => {
  const N = 262000;
  const lines = [
    "    image: mariadb" + " ".repeat(N) + "b",
    "  - mariadb" + " ".repeat(N) + "b",
    "    image: a" + " ".repeat(N) + "mariadb",
    "a/".repeat(N / 2) + "mariadb:11.4",
    "x ".repeat(N / 2) + "mariadb",
    // review of 3643727: the TOKEN look-behind omitted ":", so a:1/a:1/... went quadratic
    "a:1/".repeat(65000) + " mysql",
    "a:1/".repeat(65000) + "mariadb:11.4",
    "mysql:1/".repeat(32000) + "x",
    "x 'y #".repeat(43000) + " mariadb:11.4",
    " -f " + "a.y".repeat(80000) + " mysql:8.0",
    "\"#'".repeat(80000) + " mariadb:11.4",
    "mysql:".repeat(40000) + "8.0",
  ];
  // CPU time (user + sys of the program and its git children), not wall time, so a loaded host does not flake it.
  // The bound is the same program on a one-line file plus 1 s; the quadratic form took about 140 s.
  const CPU = "import resource, subprocess, sys\nr = subprocess.run([sys.executable, '-I'] + sys.argv[1:], capture_output=True, timeout=20)\n" +
    "u = resource.getrusage(resource.RUSAGE_CHILDREN)\nprint(r.returncode, int((u.ru_utime + u.ru_stime) * 1000))\n";
  const timed = (wt) => {
    const r = spawnSync("python3", ["-I", "-c", CPU, READER, wt, "master"], { encoding: "utf8", timeout: 30000 });
    assert.equal(r.status, 0, "timed out or failed: " + r.stderr);
    const [rc, ms] = r.stdout.trim().split(" ").map(Number);
    assert.equal(rc, 0);
    return ms;
  };
  for (const l of lines) {
    const base = repo(withDecl({ ".github/workflows/ci.yml": "image: mariadb:11.4\n" }), timed);
    const ms = repo(withDecl({ ".github/workflows/ci.yml": l.slice(0, (1 << 18) - 16) + "\n" }), timed);
    assert.ok(ms < base + 1000, JSON.stringify(l.slice(0, 12)) + ": " + ms + " ms CPU (one-line file: " + base + " ms)");
  }
});

const CIU = (images, skipped = [], unparsed = []) => Object.assign(CI(images), { skipped, unparsed });
for (const [shape, yml] of Object.entries(SHAPES))
  test("review #179 (1): a mismatch through a " + shape + " stops (declared 11.8, the shape holds 11.4)", async () => {
    let ci;
    repo(withDecl({ ".github/workflows/ci.yml": yml }, DECL_118), (wt) => (ci = read(wt).ci_db));
    const out = await run(withTestDb(happy(), DECL_118, ci), ARGS);
    assert.equal(out.result.status, "needs_human");
    assert.equal(out.result.stop_gate, "db");
    assert.match(out.result.reason, /declares mariadb 11\.8, but CI .*\(mariadb 11\.4\)/);
  });

test("review #179 (3): a match with a skipped file is unknown (advisory naming the file), never a clean match", async () => {
  const out = await run(withTestDb(happy(), DECL, CIU([{ file: F, image: "mariadb:11.4", engine: "mariadb", major: "11.4" }], [{ file: ".github/workflows/big.yml", why: "larger than 262144 bytes" }])), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.logs.some((l) => /test database vs CI: mariadb 11\.4 matches/.test(l)), out.logs.join("\n"));
  assert.ok(out.logs.some((l) => /test database vs CI: unknown \(.*\.github\/workflows\/big\.yml skipped: larger than 262144 bytes.*\); advisory/.test(l)), out.logs.join("\n"));
});

test("review #179 (1): an unparsed reference is named in the unknown advisory", async () => {
  const out = await run(withTestDb(happy(), DECL, CIU([], [], [F])), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => /test database vs CI: unknown \(.*unparsed reference in \.github\/workflows\/ci\.yaml.*\); advisory/.test(l)), out.logs.join("\n"));
  assert.ok(!out.logs.some((l) => /no MariaDB or MySQL service image/.test(l)), out.logs.join("\n"));
});

test("review #179 (1b): a parsed 11.8 match with an unparsed mariadb reference in another file is unknown, never a clean match", async () => {
  const ci = CIU([{ file: F, image: "mariadb:11.8.9", engine: "mariadb", major: "11.8" }], [], [".github/workflows/nightly.yml"]);
  const out = await run(withTestDb(happy(), DECL_118, ci), ARGS);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.logs.some((l) => /test database vs CI: mariadb 11\.8 matches/.test(l)), out.logs.join("\n"));
  assert.ok(out.logs.some((l) => /test database vs CI: unknown \(.*unparsed reference in \.github\/workflows\/nightly\.yml.*\); advisory/.test(l)), out.logs.join("\n"));
});

// ---------------------------------------------------------------- review of #179 (head 3643727): a strict MATCH

// the program's read of the files, then the engine's verdict on it
async function e2e(files, decl) {
  let ci;
  repo(withDecl(files, decl), (wt) => {
    const o = read(wt);
    assert.equal(o.error, null);
    ci = o.ci_db;
  });
  return { ci, out: await run(withTestDb(happy(), decl, ci), ARGS) };
}
const isUnknown = (out, re) => {
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(!out.logs.some((l) => /test database vs CI: \S+ \S+ matches/.test(l)), out.logs.join("\n"));
  assert.ok(out.logs.some((l) => /test database vs CI: unknown \(/.test(l) && /advisory/.test(l) && (!re || re.test(l))), out.logs.join("\n"));
};
const GH114 = GH("mariadb:11.4");

for (const v of ["mariadb:${{ env.X }}", "mariadb:${{ matrix.v }}", "mariadb:latest"])
  test("review 3643727 (1): a known 11.4 image next to " + v + " is unknown", async () => {
    const { out } = await e2e({ ".github/workflows/ci.yml": GH114 + "  other:\n    container: " + v + "\n" }, DECL);
    isUnknown(out, /no readable major/);
  });

test("review 3643727 (2): docker run mariadb:$V next to a parsed 11.4 in the same file is unknown", async () => {
  const { ci, out } = await e2e({ ".github/workflows/ci.yml": GH114 + "    steps:\n      - run: docker run -d mariadb:$V\n" }, DECL);
  assert.ok(ci.images.some((i) => i.major === null && /mariadb:\$V/.test(i.image)), JSON.stringify(ci.images));
  isUnknown(out);
});

test("review 3643727 (2): a bare YAML key mariadb: is not a reference (a lone 11.4 image is a clean match)", async () => {
  const yml = "jobs:\n  t:\n    services:\n      mariadb:\n        image: mariadb:11.4\n      mysql: {image: \"mariadb:11.4\"}\n";
  const { ci, out } = await e2e({ ".github/workflows/ci.yml": yml }, DECL);
  assert.deepEqual(ci.unparsed, []);
  assert.ok(ci.images.every((i) => i.major === "11.4"), JSON.stringify(ci.images));
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => /test database vs CI: mariadb 11\.4 matches/.test(l)), out.logs.join("\n"));
});

test("review 3643727 (3): a quoted ' #' in a run line does not hide the image after it (10.6 against 11.4 stops)", async () => {
  const yml = GH114 + "    steps:\n      - run: docker run --name 'db #1' mariadb:10.6\n      - run: echo \"a #b\" mysql:8.0\n";
  const { ci, out } = await e2e({ ".github/workflows/ci.yml": yml }, DECL);
  assert.ok(ci.images.some((i) => i.major === "10.6"), JSON.stringify(ci.images));
  assert.ok(ci.images.some((i) => i.engine === "mysql" && i.major === "8.0"), JSON.stringify(ci.images));
  assert.equal(out.result.status, "needs_human");
  assert.equal(out.result.stop_gate, "db");
  assert.match(out.result.reason, /mariadb:10\.6 \(mariadb 10\.6\)/);
});

test("review 3643727 (3): a real comment still hides an image (no false stop)", async () => {
  const { ci } = await e2e({ ".github/workflows/ci.yml": GH114 + "    # was: image: mariadb:10.6\n    env: {A: 1} # mariadb:10.6\n" }, DECL);
  assert.ok(ci.images.every((i) => i.major === "11.4"), JSON.stringify(ci.images));
});

for (const run_ of ["docker compose -f ci/compose.yml up -d", "docker-compose up -d", "make up -f ci/db.yaml"])
  test("review 3643727 (4): a compose invocation (" + run_ + ") marks the file unparsed: unknown", async () => {
    const { ci, out } = await e2e({ ".github/workflows/ci.yml": GH114 + "    steps:\n      - run: " + run_ + "\n" }, DECL);
    assert.deepEqual(ci.unparsed, [".github/workflows/ci.yml"]);
    isUnknown(out, /unparsed reference in \.github\/workflows\/ci\.yml/);
  });

test("review 3643727: a clean match needs every reference known and equal, and nothing skipped, unparsed or called", async () => {
  const { out } = await e2e({ ".github/workflows/ci.yml": GH114, ".github/workflows/lint.yml": "jobs:\n  l:\n    runs-on: x\n" }, DECL);
  assert.equal(out.result.status, "ok", out.result.reason);
  assert.ok(out.logs.some((l) => /test database vs CI: mariadb 11\.4 matches \.github\/workflows\/ci\.yml \(mariadb:11\.4\)$/.test(l)), out.logs.join("\n"));
});

// ---------------------------------------------------------------- review of 28d745d (Max's ruling 2026-12-19: fail-safe)

const MATRIX_INCLUDE = "jobs:\n  t:\n    strategy:\n      matrix:\n        include:\n          - {engine: mariadb, version: '10.6'}\n    services:\n      db:\n        image: ${{ matrix.engine }}:${{ matrix.version }}\n";
for (const [name, extra] of [
  ["image: ${{ matrix.db }}:10.6", "  m:\n    services:\n      db:\n        image: ${{ matrix.db }}:10.6\n"],
  ["a matrix include naming the engine", MATRIX_INCLUDE.replace("jobs:\n", "")],
  ["env DB: mariadb with docker run \"$DB:10.6\"", "  e:\n    env:\n      DB: mariadb\n    steps:\n      - run: docker run -d \"$DB:10.6\"\n"],
])
  test("review 28d745d (1, 2): " + name + " next to a parsed 11.4 is unknown, never a match", async () => {
    const { out } = await e2e({ ".github/workflows/ci.yml": GH114 + extra }, DECL);
    isUnknown(out);
  });

test("review 28d745d (1): an image/container/name value with $ is a null-major reference even when it names no engine", () => {
  const yml = "jobs:\n  t:\n    container: ${{ matrix.c }}\n    services:\n      db:\n        image: $DB_IMAGE\n";
  repo(withDecl({ ".github/workflows/ci.yml": yml }), (wt) => {
    const o = read(wt);
    assert.equal(o.ci_db.images.length, 2, JSON.stringify(o.ci_db.images));
    assert.ok(o.ci_db.images.every((i) => i.major === null), JSON.stringify(o.ci_db.images));
  });
});

test("review 28d745d (2): a line that names mariadb with no reference marks the file unparsed; a bare key line does not", () => {
  repo(withDecl({ ".github/workflows/a.yml": GH114 + "    env:\n      DB: mariadb\n", ".github/workflows/b.yml": "jobs:\n  t:\n    services:\n      mariadb:\n        image: mariadb:11.4\n      - mysql :\n" }), (wt) => {
    assert.deepEqual(read(wt).ci_db.unparsed, [".github/workflows/a.yml"]);
  });
});

for (const run_ of ["docker build -t testdb ci/db", "podman build -t db .", "buildah bud -t db .", "docker buildx build -t db ."])
  test("review 28d745d (3): a CI-built image (" + run_ + ") marks the file unparsed: unknown", async () => {
    const { ci, out } = await e2e({ ".github/workflows/ci.yml": GH114 + "    steps:\n      - run: " + run_ + "\n", "ci/db/Dockerfile": "FROM mariadb:10.6\n" }, DECL);
    assert.deepEqual(ci.unparsed, [".github/workflows/ci.yml"]);
    isUnknown(out, /unparsed reference in \.github\/workflows\/ci\.yml/);
  });

test("review 28d745d (3): a build: key marks the file unparsed", () => {
  repo(withDecl({ ".gitlab-ci.yml": "services:\n  - mariadb:11.4\ndb:\n  build: ci/db\n" }), (wt) => {
    assert.deepEqual(read(wt).ci_db.unparsed, [".gitlab-ci.yml"]);
  });
});
