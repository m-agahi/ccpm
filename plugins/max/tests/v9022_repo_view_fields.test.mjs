// max 9.0.22 (yaadgaar #266): pr_state.py asks `gh repo view --json` only for fields gh 2.107.0 knows. gh has no
// autoMergeAllowed repo field, so the merge step stopped on every run. The repo's auto-merge setting is read from the
// REST field allow_auto_merge, only when the direct merge is refused, and only a JSON true enables --auto. A gh error
// puts only gh's first line in the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCRIPTS_SRC, spawnSync } from "./harness.mjs";

const PY = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
const SHA1 = "a".repeat(40);
const MC = "e".repeat(40);
// the repo fields of gh 2.107.0 (`gh repo view --json` with no field list)
const GH_REPO_FIELDS = "archivedAt,assignableUsers,codeOfConduct,contactLinks,createdAt,defaultBranchRef,deleteBranchOnMerge,description,diskUsage,forkCount,fundingLinks,hasDiscussionsEnabled,hasIssuesEnabled,hasProjectsEnabled,hasWikiEnabled,homepageUrl,id,isArchived,isBlankIssuesEnabled,isEmpty,isFork,isInOrganization,isMirror,isPrivate,isSecurityPolicyEnabled,isTemplate,isUserConfigurationRepository,issueTemplates,issues,labels,languages,latestRelease,licenseInfo,mentionableUsers,mergeCommitAllowed,milestones,mirrorUrl,name,nameWithOwner,openGraphImageUrl,owner,parent,primaryLanguage,projects,projectsV2,pullRequestTemplates,pullRequests,pushedAt,rebaseMergeAllowed,repositoryTopics,securityPolicyUrl,squashMergeAllowed,sshUrl,stargazerCount,templateRepository,updatedAt,url,usesCustomOpenGraphImage,viewerCanAdminister,viewerDefaultCommitEmail,viewerDefaultMergeMethod,viewerHasStarred,viewerPermission,viewerPossibleCommitEmails,viewerSubscription,visibility,watchers".split(",");

// a fake gh 2.107.0: `repo view --json` refuses an unknown field with gh's own multi-line text, exit 1.
// opts.api: the `gh api repos/o/r` answer ({out} or {err}); opts.direct: the direct merge is refused
function fakeGh(opts) {
  const dir = mkdtempSync(join(tmpdir(), "max-9022-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "pr.json"), JSON.stringify({ state: "OPEN", headRefOid: SHA1, headRefName: "feature/x", mergeStateStatus: "CLEAN" }));
  writeFileSync(join(dir, "opts.json"), JSON.stringify(opts));
  const gh =
    "#!" + PY + "\nimport json, sys\nD = " + JSON.stringify(dir) + "\na = sys.argv[1:]\nopen(D + '/calls', 'a').write(json.dumps(a) + '\\n')\n" +
    "o = json.load(open(D + '/opts.json'))\npr = json.load(open(D + '/pr.json'))\n" +
    "F = " + JSON.stringify(GH_REPO_FIELDS) + "\n" +
    "if a[:2] == ['repo', 'view']:\n" +
    "    fs = a[a.index('--json') + 1].split(',')\n" +
    "    for f in fs:\n" +
    "        if f not in F:\n" +
    "            sys.stderr.write('Unknown JSON field: \"' + f + '\"\\nAvailable fields:\\n' + ''.join('  ' + x + '\\n' for x in F))\n" +
    "            sys.exit(1)\n" +
    "    rv = {'nameWithOwner': 'o/r', 'owner': {'login': 'o'}, 'squashMergeAllowed': True, 'mergeCommitAllowed': False, 'rebaseMergeAllowed': False}\n" +
    "    print(json.dumps({k: rv.get(k) for k in fs}))\n    sys.exit(0)\n" +
    "if a[:2] == ['api', 'repos/o/r']:\n" +
    "    api = o.get('api') or {}\n" +
    "    if 'err' in api:\n        sys.stderr.write(api['err'])\n        sys.exit(1)\n" +
    "    sys.stdout.write(api.get('out', ''))\n    sys.exit(0)\n" +
    "if a[:2] == ['pr', 'checks']:\n    print(json.dumps([{'name': 'test', 'state': 'SUCCESS', 'bucket': 'pass', 'link': None}]))\n    sys.exit(0)\n" +
    "if a[:2] == ['pr', 'merge']:\n" +
    "    if '--auto' in a:\n        pr['autoMergeRequest'] = {'enabledAt': 't'}\n" +
    "    elif o.get('direct'):\n        sys.stderr.write(o['direct'])\n        sys.exit(1)\n" +
    "    else:\n        pr.update(state='MERGED', mergeCommit={'oid': " + JSON.stringify(MC) + "})\n" +
    "    json.dump(pr, open(D + '/pr.json', 'w'))\n    sys.exit(0)\n" +
    "if a[:2] == ['pr', 'view'] and '--json' in a:\n    print(json.dumps({k: pr.get(k) for k in a[a.index('--json') + 1].split(',')}))\n    sys.exit(0)\n" +
    "sys.exit('unexpected ' + json.dumps(a))\n";
  writeFileSync(join(dir, "bin", "gh"), gh);
  chmodSync(join(dir, "bin", "gh"), 0o755);
  return dir;
}
function callsOf(dir) {
  let t = "";
  try {
    t = readFileSync(join(dir, "calls"), "utf8");
  } catch (e) {
    t = "";
  }
  return t.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
function prState(dir, mode) {
  const r = spawnSync(PY, ["-I", join(SCRIPTS_SRC, "pr_state.py"), mode, "gh", "o/r", "7", SHA1], { encoding: "utf8", env: { PATH: join(dir, "bin") + ":/usr/bin:/bin", HOME: dir } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const REFUSED = "GraphQL: the base branch policy prohibits the merge (mergePullRequest)\nsecond line of detail";

test("9.0.22 #266: pr_state.py merge asks gh 2.107.0 only for repo fields it knows and merges", () => {
  const dir = fakeGh({});
  try {
    const o = prState(dir, "merge");
    assert.equal(o.error, null);
    assert.deepEqual([o.merged, o.merge_sha, o.method, o.auto_enabled], [true, MC, "squash", false]);
    const rv = callsOf(dir).find((c) => c[0] === "repo");
    for (const f of rv[rv.indexOf("--json") + 1].split(",")) assert.ok(GH_REPO_FIELDS.includes(f), f);
    // a direct merge that lands needs no auto-merge read
    assert.ok(!callsOf(dir).some((c) => c[0] === "api" && c[1] === "repos/o/r"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("9.0.22 #266: pr_state.py update asks gh 2.107.0 only for repo fields it knows", () => {
  const dir = fakeGh({});
  try {
    const o = prState(dir, "update");
    assert.doesNotMatch(String(o.error), /Unknown JSON field/);
    const rv = callsOf(dir).find((c) => c[0] === "repo");
    for (const f of rv[rv.indexOf("--json") + 1].split(",")) assert.ok(GH_REPO_FIELDS.includes(f), f);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("9.0.22 #266: a refused direct merge enables --auto only when allow_auto_merge is JSON true", () => {
  const dir = fakeGh({ direct: REFUSED, api: { out: JSON.stringify({ full_name: "o/r", allow_auto_merge: true }) } });
  try {
    const o = prState(dir, "merge");
    assert.deepEqual([o.error, o.merged, o.auto_enabled, o.blocked], [null, false, true, null]);
    const ms = callsOf(dir).filter((c) => c[1] === "merge");
    assert.deepEqual(ms.map((c) => c.slice(5)), [["--squash", "--match-head-commit", SHA1, "--delete-branch"], ["--squash", "--match-head-commit", SHA1, "--delete-branch", "--auto"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("9.0.22 #266: an unknown, missing or unreadable auto-merge setting never enables --auto (fail closed)", () => {
  const apis = [
    { out: JSON.stringify({ allow_auto_merge: false }) },
    { out: JSON.stringify({ full_name: "o/r" }) },
    { out: JSON.stringify({ allow_auto_merge: null }) },
    { out: JSON.stringify({ allow_auto_merge: "true" }) },
    { out: JSON.stringify({ allow_auto_merge: 1 }) },
    { out: "[true]" },
    { out: "not json" },
    { out: "" },
    { err: "HTTP 403: Resource not accessible" },
  ];
  for (const api of apis) {
    const dir = fakeGh({ direct: REFUSED, api });
    try {
      const o = prState(dir, "merge");
      assert.deepEqual([o.merged, o.auto_enabled], [false, false], JSON.stringify(api));
      assert.ok(!callsOf(dir).some((c) => c[1] === "merge" && c.includes("--auto")), JSON.stringify(api));
      // the refusal is the blocked reason, gh's first line only
      assert.equal(o.blocked, "gh pr merge: GraphQL: the base branch policy prohibits the merge (mergePullRequest)", JSON.stringify(api));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("9.0.22 #266: a gh error puts only gh's first line in the stop reason, not the field list", () => {
  // the fake refuses every repo view field list that names one field it does not know: make it refuse all
  const dir = fakeGh({});
  const ghPath = join(dir, "bin", "gh");
  writeFileSync(ghPath, readFileSync(ghPath, "utf8").replace("        if f not in F:\n", "        if True:\n"));
  try {
    const o = prState(dir, "merge");
    assert.equal(o.merged, false);
    assert.match(String(o.error), /^gh repo view: Unknown JSON field: "[A-Za-z]+"$/);
    assert.doesNotMatch(String(o.error), /Available fields|archivedAt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
