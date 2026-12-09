// Tests for scripts/verify-release.js. Run: node --test scripts/verify-release.test.js
// No network, no gh and no sf: every outside read comes from responses saved in
// scripts/fixtures/verify-release, with the org Id replaced by a placeholder.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const {
  parseArgs,
  parsePushPaths,
  globToRegExp,
  classify,
  verify,
  fixtureReader,
  createReader,
  sanitise,
  main
} = require("./verify-release.js");

const DIR = path.join(__dirname, "fixtures", "verify-release");
const PLACEHOLDER_ORG = "00D000000000000EAA";

function load(name) {
  return JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8"));
}

function options(args) {
  return { ...parseArgs(args), expectOrgId: PLACEHOLDER_ORG };
}

async function run(fixture, args) {
  return verify(options(args), fixtureReader(fixture), () =>
    Date.parse("2026-12-04T00:00:00Z")
  );
}

const by = (result, id) => {
  const found = result.lines.find((l) => l.id === id);
  assert.ok(found, `no line ${id}`);
  return found;
};

/** The key of the one saved call whose key contains every fragment. */
function keyOf(fixture, ...fragments) {
  const keys = Object.keys(fixture.calls).filter((k) =>
    fragments.every((f) => k.includes(f))
  );
  assert.strictEqual(
    keys.length,
    1,
    `expected one key for ${fragments.join(" + ")}, got ${keys.length}`
  );
  return keys[0];
}

function evidenceKey(fixture, part) {
  return keyOf(fixture, "fetch:https://github.com/", `-${part}.json`);
}

function editEvidence(fixture, part, edit) {
  const key = evidenceKey(fixture, part);
  const body = JSON.parse(fixture.calls[key].value.text);
  edit(body);
  fixture.calls[key].value.text = JSON.stringify(body);
}

function editRow(fixture, edit) {
  const key = keyOf(
    fixture,
    "query:data:",
    "FROM Pipeline_Run__c WHERE Run_Key__c"
  );
  edit(fixture.calls[key].value[0]);
}

const FILES = {
  clean: "run-44983332293.json",
  partial: "run-44971680225-attempt-1.json",
  noDeploy: "pr-224-no-deploy.json"
};
const RUN_CLEAN = ["44983332293"];
const RUN_PARTIAL = ["44971680225", "--attempt", "1"];

test("run 44971680225 attempt 1 reads the org half as pass and the site as fail", async () => {
  const result = await run(load(FILES.partial), RUN_PARTIAL);
  for (const id of [
    "evidence",
    "org.deploy",
    "org.components",
    "org.row.status",
    "org.row.permit",
    "org.row.approver",
    "org.row.checks",
    "org.row.tests",
    "org.total"
  ]) {
    assert.strictEqual(
      by(result, id).status,
      "pass",
      `${id}: ${by(result, id).evidence}`
    );
  }
  assert.strictEqual(by(result, "site.build").status, "fail");
  assert.match(by(result, "site.build").evidence, /build failure/);
  assert.strictEqual(by(result, "deploy.jobs").status, "fail");
  assert.strictEqual(result.verdict, "fail");
});

test("run 44983332293 reads pass on every line", async () => {
  const result = await run(load(FILES.clean), RUN_CLEAN);
  for (const l of result.lines)
    assert.strictEqual(l.status, "pass", `${l.id}: ${l.evidence}`);
  assert.strictEqual(result.lines.length, 14);
  assert.strictEqual(result.verdict, "pass");
});

test("the merge of PR 224 started no deploy, so the deploy lines are not applicable", async () => {
  const result = await run(load(FILES.noDeploy), [
    "fa9a1f5decbb5252be3b10cc912dd1fe7d1be054"
  ]);
  for (const id of [
    "deploy.jobs",
    "evidence",
    "org.deploy",
    "org.components",
    "org.row.status",
    "org.total",
    "site.build",
    "site.live"
  ]) {
    assert.strictEqual(by(result, id).status, "not applicable", id);
  }
  assert.match(by(result, "org.deploy").evidence, /push filter/);
  assert.strictEqual(by(result, "runs").status, "pass");
  assert.strictEqual(result.verdict, "pass");
});

test("an unrecognised check outcome reads unknown, never pass", async () => {
  const f = load(FILES.clean);
  editRow(f, (row) => {
    const checks = JSON.parse(row.Gate_Checks__c);
    checks[0].outcome = "maybe";
    row.Gate_Checks__c = JSON.stringify(checks);
  });
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "org.row.checks").status, "unknown");
  assert.strictEqual(result.verdict, "unknown");
});

test("a failed read reads unknown, and the other lines still read", async () => {
  const f = load(FILES.clean);
  delete f.calls[
    keyOf(f, "query:data:", "FROM Pipeline_Run__c WHERE Run_Key__c")
  ];
  const result = await run(f, RUN_CLEAN);
  for (const id of [
    "org.row.status",
    "org.row.permit",
    "org.row.approver",
    "org.row.checks",
    "org.row.tests"
  ]) {
    assert.strictEqual(by(result, id).status, "unknown", id);
  }
  assert.strictEqual(by(result, "org.deploy").status, "pass");
  assert.strictEqual(result.verdict, "unknown");
});

test("an unreadable evidence file reads unknown", async () => {
  const f = load(FILES.clean);
  f.calls[evidenceKey(f, "verify")].value = { status: 404, text: "Not Found" };
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "evidence").status, "unknown");
  assert.strictEqual(by(result, "org.deploy").status, "unknown");
  assert.notStrictEqual(result.verdict, "pass");
});

test("near miss: a check only deploy never passes", async () => {
  const inProduction = load(FILES.clean);
  inProduction.calls[
    keyOf(inProduction, "query:tooling:", "FROM DeployRequest")
  ].value[0].CheckOnly = true;
  const a = await run(inProduction, RUN_CLEAN);
  assert.strictEqual(by(a, "org.deploy").status, "fail");

  const inEvidence = load(FILES.clean);
  editEvidence(inEvidence, "verify", (v) => {
    v.facts["verify.check_only"] = true;
  });
  const b = await run(inEvidence, RUN_CLEAN);
  assert.strictEqual(by(b, "org.deploy").status, "fail");
  assert.strictEqual(b.verdict, "fail");
});

test("near miss: a green run on the wrong commit never passes", async () => {
  const runList = load(FILES.clean);
  const key = keyOf(runList, "actions/runs?head_sha");
  const deploy = runList.calls[key].value.workflow_runs.find(
    (r) => r.name === "Deploy to Production"
  );
  // A second green push run that reports another commit.
  runList.calls[key].value.workflow_runs.push({
    ...deploy,
    id: 1,
    head_sha: "f".repeat(40)
  });
  const a = await run(runList, RUN_CLEAN);
  assert.strictEqual(by(a, "runs").status, "fail");
  assert.strictEqual(a.verdict, "fail");

  const permit = load(FILES.clean);
  editEvidence(permit, "permit", (p) => {
    p.commit = "e".repeat(40);
  });
  const b = await run(permit, RUN_CLEAN);
  assert.strictEqual(by(b, "evidence").status, "fail");
  assert.match(by(b, "evidence").evidence, /PERMIT commit/);

  const row = load(FILES.clean);
  editRow(row, (r) => {
    r.Commit_Sha__c = "d".repeat(40);
  });
  assert.strictEqual(
    by(await run(row, RUN_CLEAN), "org.row.status").status,
    "fail"
  );

  const verifyFile = load(FILES.clean);
  editEvidence(verifyFile, "verify", (v) => {
    v.facts["verify.commit"] = "c".repeat(40);
  });
  assert.strictEqual(
    by(await run(verifyFile, RUN_CLEAN), "org.deploy").status,
    "fail"
  );
});

/**
 * The clean fixture with its Pages run cancelled on branch main. sameList holds extra runs on
 * the release commit's own run list, each a copy of the Pages run with the fields given.
 * newer, when given, is the answer to the read of newer Pages runs on the branch, built the
 * same way. compare maps a newer commit to the compare status saved for it, or to an Error
 * for a compare read that fails.
 */
function cancelledPages({ sameList = [], newer, compare = {} } = {}) {
  const f = load(FILES.clean);
  const list = f.calls[keyOf(f, "actions/runs?head_sha")].value.workflow_runs;
  const pages = list.find(
    (r) => r.path === "dynamic/pages/pages-build-deployment"
  );
  pages.conclusion = "cancelled";
  pages.head_branch = "main";
  const copy = (extra) => ({ ...pages, conclusion: "success", ...extra });
  for (const extra of sameList) list.push(copy(extra));
  const repo = "rdbumstead/salesforce-platform-architect-portfolio";
  if (newer) {
    const created = encodeURIComponent(`>=${pages.created_at}`);
    f.calls[
      `gh:repos/${repo}/actions/runs?branch=main&event=dynamic&created=${created}&per_page=100`
    ] = { value: { workflow_runs: newer.map(copy) } };
  }
  for (const [sha, status] of Object.entries(compare)) {
    f.calls[`gh:repos/${repo}/compare/${pages.head_sha}...${sha}`] =
      status instanceof Error
        ? { error: status.message }
        : { value: { status } };
  }
  return { f, pages };
}

const LATER = "2026-11-22T04:03:50Z";
const DESCENDANT = "a".repeat(40);
const ELSEWHERE = "b".repeat(40);

test("a cancelled Pages run reads superseded when a newer Pages run on the same commit succeeded", async () => {
  const { f, pages } = cancelledPages({
    sameList: [{ id: 2, created_at: LATER }]
  });
  const result = await run(f, RUN_CLEAN);
  const runs = by(result, "runs");
  assert.strictEqual(runs.status, "pass", runs.evidence);
  assert.match(
    runs.evidence,
    new RegExp(
      `${pages.id} attempt 1: cancelled, superseded by 2 on 32493142 which succeeded`
    )
  );
  assert.strictEqual(result.verdict, "pass");
});

test("a cancelled Pages run reads superseded when a newer Pages run on a later commit that contains it succeeded", async () => {
  const { f, pages } = cancelledPages({
    newer: [{ id: 3, created_at: LATER, head_sha: DESCENDANT }],
    compare: { [DESCENDANT]: "ahead" }
  });
  const result = await run(f, RUN_CLEAN);
  const runs = by(result, "runs");
  assert.strictEqual(runs.status, "pass", runs.evidence);
  assert.match(
    runs.evidence,
    new RegExp(
      `${pages.id} attempt 1: cancelled, superseded by 3 on aaaaaaaa which succeeded`
    )
  );
  assert.strictEqual(result.verdict, "pass");
});

test("near miss: a cancelled Pages run with no newer run still fails", async () => {
  const { f } = cancelledPages({ newer: [] });
  const result = await run(f, RUN_CLEAN);
  const runs = by(result, "runs");
  assert.strictEqual(runs.status, "fail");
  assert.match(
    runs.evidence,
    /cancelled, not superseded: no newer Pages run succeeded/
  );
  assert.strictEqual(result.verdict, "fail");
});

test("near miss: a cancelled Pages run followed by a newer failure still fails", async () => {
  const { f } = cancelledPages({
    newer: [
      { id: 3, created_at: LATER, head_sha: DESCENDANT, conclusion: "failure" }
    ],
    compare: { [DESCENDANT]: "ahead" }
  });
  const result = await run(f, RUN_CLEAN);
  const runs = by(result, "runs");
  assert.strictEqual(runs.status, "fail");
  assert.match(runs.evidence, /not superseded: no newer Pages run succeeded/);
});

test("near miss: a newer Pages success on a commit that does not contain the release never supersedes", async () => {
  const statuses = ["diverged", "behind"];
  const results = await Promise.all(
    statuses.map((status) =>
      run(
        cancelledPages({
          newer: [{ id: 3, created_at: LATER, head_sha: ELSEWHERE }],
          compare: { [ELSEWHERE]: status }
        }).f,
        RUN_CLEAN
      )
    )
  );
  for (const [i, result] of results.entries()) {
    const status = statuses[i];
    const runs = by(result, "runs");
    assert.strictEqual(runs.status, "fail", status);
    assert.match(
      runs.evidence,
      /not superseded: no newer successful Pages run is on a commit that contains this one/
    );
    assert.strictEqual(result.verdict, "fail");
  }
});

test("near miss: a newer Pages success on another branch, at the same moment, or still running does not supersede", async () => {
  const otherBranch = cancelledPages({
    newer: [
      { id: 3, created_at: LATER, head_sha: DESCENDANT, head_branch: "feature" }
    ],
    compare: { [DESCENDANT]: "ahead" }
  });
  assert.strictEqual(
    by(await run(otherBranch.f, RUN_CLEAN), "runs").status,
    "fail"
  );

  const sameMoment = cancelledPages({
    sameList: [{ id: 2 }],
    newer: [{ id: 3, head_sha: DESCENDANT }],
    compare: { [DESCENDANT]: "ahead" }
  });
  assert.strictEqual(
    by(await run(sameMoment.f, RUN_CLEAN), "runs").status,
    "fail"
  );

  const running = cancelledPages({
    newer: [
      {
        id: 3,
        created_at: LATER,
        head_sha: DESCENDANT,
        status: "in_progress",
        conclusion: null
      }
    ],
    compare: { [DESCENDANT]: "ahead" }
  });
  const result = await run(running.f, RUN_CLEAN);
  assert.strictEqual(by(result, "runs").status, "fail");
  assert.doesNotMatch(by(result, "runs").evidence, /superseded by/);
});

test("near miss: when ancestry cannot be read the cancelled Pages run is not superseded, and the line says so", async () => {
  const unreadCompare = cancelledPages({
    newer: [{ id: 3, created_at: LATER, head_sha: DESCENDANT }],
    compare: { [DESCENDANT]: new Error("compare read failed") }
  });
  const a = by(await run(unreadCompare.f, RUN_CLEAN), "runs");
  assert.strictEqual(a.status, "fail");
  assert.match(
    a.evidence,
    /not superseded: could not tell whether newer Pages run\(s\) 3 \(compare read failed\) contain this commit/
  );

  const oddCompare = cancelledPages({
    newer: [{ id: 3, created_at: LATER, head_sha: DESCENDANT }],
    compare: { [DESCENDANT]: "sideways" }
  });
  const b = by(await run(oddCompare.f, RUN_CLEAN), "runs");
  assert.strictEqual(b.status, "fail");
  assert.match(b.evidence, /unrecognised compare status sideways/);

  // No saved answer for the list of newer runs, so the read throws.
  const unreadList = cancelledPages();
  const c = by(await run(unreadList.f, RUN_CLEAN), "runs");
  assert.strictEqual(c.status, "fail");
  assert.match(c.evidence, /not superseded: could not list newer Pages runs/);
});

test("a compare status of identical counts as superseded", async () => {
  const { f, pages } = cancelledPages({
    newer: [{ id: 3, created_at: LATER, head_sha: DESCENDANT }],
    compare: { [DESCENDANT]: "identical" }
  });
  const runs = by(await run(f, RUN_CLEAN), "runs");
  assert.strictEqual(runs.status, "pass", runs.evidence);
  assert.match(
    runs.evidence,
    new RegExp(`${pages.id} attempt 1: cancelled, superseded by 3 on aaaaaaaa`)
  );
});

test("near miss: a cancelled Pages run that names no branch stays a fail and says why", async () => {
  const { f, pages } = cancelledPages({
    sameList: [{ id: 2, created_at: LATER }]
  });
  delete pages.head_branch;
  const runs = by(await run(f, RUN_CLEAN), "runs");
  assert.strictEqual(runs.status, "fail");
  assert.match(
    runs.evidence,
    /cancelled, not superseded: the run names no branch/
  );
});

test("near miss: a cancelled Pages run with no created time stays a fail and says why", async () => {
  const { f, pages } = cancelledPages({
    sameList: [{ id: 2, created_at: LATER }]
  });
  delete pages.created_at;
  const runs = by(await run(f, RUN_CLEAN), "runs");
  assert.strictEqual(runs.status, "fail");
  assert.match(
    runs.evidence,
    /cancelled, not superseded: the run has no created time to compare against/
  );
});

test("near miss: a newer Pages run that reads success but is not completed stays a fail", async () => {
  const sameCommit = cancelledPages({
    sameList: [{ id: 2, created_at: LATER, status: "in_progress" }],
    newer: []
  });
  const a = by(await run(sameCommit.f, RUN_CLEAN), "runs");
  assert.notStrictEqual(a.status, "pass");
  assert.doesNotMatch(a.evidence, /superseded by/);

  const descendant = cancelledPages({
    newer: [
      { id: 3, created_at: LATER, head_sha: DESCENDANT, status: "queued" }
    ],
    compare: { [DESCENDANT]: "ahead" }
  });
  const b = by(await run(descendant.f, RUN_CLEAN), "runs");
  assert.strictEqual(b.status, "fail");
  assert.match(b.evidence, /not superseded: no newer Pages run succeeded/);
});

test("near miss: a newer Pages success on the release commit but another branch never supersedes", async () => {
  const { f } = cancelledPages({
    sameList: [{ id: 2, created_at: LATER, head_branch: "gh-pages" }],
    newer: []
  });
  const runs = by(await run(f, RUN_CLEAN), "runs");
  assert.strictEqual(runs.status, "fail");
  assert.doesNotMatch(runs.evidence, /superseded by/);
  assert.match(runs.evidence, /not superseded: no newer Pages run succeeded/);
});

test("the runs line names every extra read the supersede check made", async () => {
  const same = cancelledPages({ sameList: [{ id: 2, created_at: LATER }] });
  assert.strictEqual(
    by(await run(same.f, RUN_CLEAN), "runs").source,
    "gh api actions/runs?head_sha"
  );

  const listed = cancelledPages({ newer: [] });
  assert.strictEqual(
    by(await run(listed.f, RUN_CLEAN), "runs").source,
    "gh api actions/runs?head_sha, actions/runs?branch"
  );

  const compared = cancelledPages({
    newer: [{ id: 3, created_at: LATER, head_sha: DESCENDANT }],
    compare: { [DESCENDANT]: "ahead" }
  });
  assert.strictEqual(
    by(await run(compared.f, RUN_CLEAN), "runs").source,
    "gh api actions/runs?head_sha, actions/runs?branch, compare"
  );

  const clean = await run(load(FILES.clean), RUN_CLEAN);
  assert.strictEqual(by(clean, "runs").source, "gh api actions/runs?head_sha");
});

test("a cancelled run of another workflow still fails and reads nothing more, even beside a newer success of it", async () => {
  const f = load(FILES.clean);
  const list = f.calls[keyOf(f, "actions/runs?head_sha")].value.workflow_runs;
  const codeql = list.find(
    (r) => r.path === "dynamic/github-code-scanning/codeql"
  );
  codeql.conclusion = "cancelled";
  list.push({ ...codeql, id: 2, conclusion: "success", created_at: LATER });
  // No list of newer runs is saved, so any extra read would throw and show in the line.
  const result = await run(f, RUN_CLEAN);
  const runs = by(result, "runs");
  assert.strictEqual(runs.status, "fail");
  assert.doesNotMatch(runs.evidence, /superseded/);
  assert.match(runs.evidence, new RegExp(`${codeql.id} attempt 1: cancelled;`));
});

test("near miss: a skipped deploy or smoke job after a governed deploy never passes", async () => {
  for (const name of ["deploy", "smoke / smoke"]) {
    const f = load(FILES.clean);
    const key = keyOf(f, "/jobs?", "attempts/1");
    f.calls[key].value.jobs.find((j) => j.name === name).conclusion = "skipped";
    const result = await run(f, RUN_CLEAN);
    assert.strictEqual(by(result, "deploy.jobs").status, "fail", name);
    assert.match(by(result, "deploy.jobs").evidence, /Required after a deploy/);
    assert.strictEqual(result.verdict, "fail");
  }

  const missing = load(FILES.clean);
  const key = keyOf(missing, "/jobs?", "attempts/1");
  missing.calls[key].value.jobs = missing.calls[key].value.jobs.filter(
    (j) => j.name !== "smoke / smoke"
  );
  assert.strictEqual(
    by(await run(missing, RUN_CLEAN), "deploy.jobs").status,
    "unknown"
  );
});

test("near miss: evidence files that disagree with the PERMIT never pass", async () => {
  const edits = [
    ["permit", (p) => (p.target.id = "00D999999999999EAA"), /targets org/],
    [
      "gate",
      (g) => (g.facts["gate.permit_id"] = "0".repeat(32)),
      /gate file's PERMIT id/
    ],
    [
      "verify",
      (v) => (v.facts["verify.permit_id"] = "0".repeat(32)),
      /verify file's PERMIT id/
    ],
    [
      "verify",
      (v) => (v.facts["verify.plan_sha256"] = "0".repeat(64)),
      /verify file's plan hash/
    ],
    [
      "validate",
      (v) => (v.facts["validate.plan_sha256"] = "0".repeat(64)),
      /validate file's plan hash/
    ],
    ["gate", (g) => (g.status = "fail"), /gate step is fail/],
    ["validate", (v) => (v.status = "fail"), /validate step is fail/]
  ];
  for (const [part, edit, why] of edits) {
    const f = load(FILES.clean);
    editEvidence(f, part, edit);
    const result = await run(f, RUN_CLEAN);
    assert.strictEqual(by(result, "evidence").status, "fail", String(why));
    assert.match(by(result, "evidence").evidence, why);
  }
});

test("near miss: an org deploy whose site did not publish never passes", async () => {
  const f = load(FILES.clean);
  const key = keyOf(f, "/jobs?", "attempts/1");
  for (const j of f.calls[key].value.jobs.filter((x) =>
    /^site \//.test(x.name)
  )) {
    j.conclusion = j.name.endsWith("Build and deploy") ? "failure" : "skipped";
    for (const s of j.steps)
      if (s.name === "Deploy to Cloudflare Pages") s.conclusion = "skipped";
  }
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "site.build").status, "fail");
  assert.strictEqual(result.verdict, "fail");

  const skipped = load(FILES.clean);
  const jobsKey = keyOf(skipped, "/jobs?", "attempts/1");
  skipped.calls[jobsKey].value.jobs = skipped.calls[jobsKey].value.jobs.filter(
    (x) => !/^site \//.test(x.name)
  );
  assert.strictEqual(
    by(await run(skipped, RUN_CLEAN), "site.build").status,
    "fail"
  );
});

/** Adds a direct push run of site.yml that left its build to the deploy run (the order job). */
function addDeferredSiteRun(fixture, runId) {
  const runsKey = keyOf(fixture, "runs?head_sha");
  const list = fixture.calls[runsKey].value.workflow_runs;
  list.push({
    id: runId,
    name: "Static Site (Cloudflare Pages)",
    path: ".github/workflows/site.yml",
    event: "push",
    status: "completed",
    conclusion: "success",
    head_sha: list[0].head_sha,
    run_attempt: 1,
    created_at: list[0].created_at
  });
  fixture.calls[
    `gh:repos/rdbumstead/salesforce-platform-architect-portfolio/actions/runs/${runId}/attempts/1/jobs?per_page=100`
  ] = {
    value: {
      jobs: [
        {
          name: "Build now or after the deploy",
          status: "completed",
          conclusion: "success",
          steps: []
        },
        {
          name: "Build and deploy",
          status: "completed",
          conclusion: "skipped",
          steps: []
        },
        {
          name: "Smoke the deployed site",
          status: "completed",
          conclusion: "skipped",
          steps: []
        },
        {
          name: "Publish the site event",
          status: "completed",
          conclusion: "success",
          steps: []
        }
      ]
    }
  };
}

test("a direct site run that left its build to the deploy gives no verdict, and the deploy's site jobs carry the line", async () => {
  const f = load(FILES.clean);
  addDeferredSiteRun(f, 990000000001);
  const result = await run(f, RUN_CLEAN);
  const site = by(result, "site.build");
  assert.strictEqual(site.status, "pass", site.evidence);
  assert.match(
    site.evidence,
    /site run 990000000001 attempt 1 left the build to the deploy run/
  );
  assert.doesNotMatch(site.evidence, /site run 990000000001 attempt 1: build/);
  assert.strictEqual(by(result, "runs").status, "pass");
  assert.strictEqual(result.verdict, "pass");
});

test("near miss: a deferred site run never passes when the deploy run published nothing", async () => {
  const f = load(FILES.clean);
  addDeferredSiteRun(f, 990000000002);
  const jobsKey = keyOf(f, "/jobs?", "44983332293", "attempts/1");
  f.calls[jobsKey].value.jobs = f.calls[jobsKey].value.jobs.filter(
    (x) => !/^site \//.test(x.name)
  );
  const site = by(await run(f, RUN_CLEAN), "site.build");
  assert.strictEqual(site.status, "fail", site.evidence);
  assert.match(site.evidence, /left the build to the deploy run/);
});

test("near miss: a missing approver never passes", async () => {
  const f = load(FILES.clean);
  editRow(f, (row) => {
    row.Approver__c = null;
  });
  editEvidence(f, "permit", (p) => {
    delete p.separation_of_duties.approver;
  });
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "org.row.approver").status, "fail");
  assert.strictEqual(by(result, "evidence").status, "fail");
  assert.strictEqual(result.verdict, "fail");

  const rowOnly = load(FILES.clean);
  editRow(rowOnly, (row) => {
    row.Approver__c = "";
  });
  assert.strictEqual(
    by(await run(rowOnly, RUN_CLEAN), "org.row.approver").status,
    "fail"
  );
});

test("a component that differs from production fails", async () => {
  const f = load(FILES.clean);
  const key = keyOf(f, "query:tooling:", "LightningComponentResource");
  const changed = f.calls[key].value.find(
    (r) => r.FilePath === "lwc/glassopsStory/glassopsStory.html"
  );
  assert.ok(changed, "the fixture holds the changed file");
  changed.Source = "<!-- something nobody committed -->";
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "org.components").status, "fail");
});

test("a row with failing or absent gate checks fails", async () => {
  const f = load(FILES.clean);
  editRow(f, (row) => {
    const checks = JSON.parse(row.Gate_Checks__c);
    checks[0].outcome = "fail";
    row.Gate_Checks__c = JSON.stringify(checks);
  });
  assert.strictEqual(
    by(await run(f, RUN_CLEAN), "org.row.checks").status,
    "fail"
  );
  const none = load(FILES.clean);
  editRow(none, (row) => {
    row.Gate_Checks__c = null;
  });
  assert.strictEqual(
    by(await run(none, RUN_CLEAN), "org.row.checks").status,
    "fail"
  );
});

test("an alias that reports another org is never read", async () => {
  const f = load(FILES.clean);
  f.calls[keyOf(f, "orgid:")].value = "00D999999999999EAA";
  const result = await run(f, RUN_CLEAN);
  for (const id of [
    "org.deploy",
    "org.components",
    "org.row.status",
    "org.total"
  ]) {
    assert.strictEqual(by(result, id).status, "unknown", id);
    assert.match(by(result, id).evidence, /not the expected/);
  }
  assert.strictEqual(result.verdict, "unknown");
});

test("a reserve that is not intact stops the org reads", async () => {
  const f = load(FILES.clean);
  f.calls[keyOf(f, "reserve:")].value = {
    ok: false,
    line: "API reserve reached"
  };
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "org.row.status").status, "unknown");
  assert.match(by(result, "org.row.status").evidence, /reserve/);
});

test("--no-org leaves every org line unknown", async () => {
  const result = await run(load(FILES.clean), ["44983332293", "--no-org"]);
  assert.strictEqual(by(result, "org.deploy").status, "unknown");
  assert.strictEqual(by(result, "evidence").status, "pass");
});

test("a live page built before the merge fails", async () => {
  const f = load(FILES.clean);
  const key = keyOf(f, "fetch:https://ryanbumstead.com/");
  f.calls[key].value.text = f.calls[key].value.text.replace(
    /"commit":"[0-9a-f]{40}"/,
    `"commit":"${"a".repeat(40)}"`
  );
  const cmp = keyOf(f, "/compare/");
  const behindKey = cmp.replace(/\.\.\.[0-9a-f]{40}$/, `...${"a".repeat(40)}`);
  f.calls[behindKey] = { value: { status: "behind" } };
  delete f.calls[cmp];
  const result = await run(f, RUN_CLEAN);
  assert.strictEqual(by(result, "site.live").status, "fail");
});

test("a live page that cannot be read is unknown", async () => {
  const f = load(FILES.clean);
  f.calls[keyOf(f, "fetch:https://ryanbumstead.com/")].value = {
    status: 503,
    text: ""
  };
  assert.strictEqual(
    by(await run(f, RUN_CLEAN), "site.live").status,
    "unknown"
  );
});

test("a merge that should start a deploy but did not fails once it is old enough", async () => {
  const f = load(FILES.clean);
  const key = keyOf(f, "actions/runs?head_sha");
  f.calls[key].value.workflow_runs = f.calls[key].value.workflow_runs.filter(
    (r) => r.name !== "Deploy to Production"
  );
  const old = await verify(
    options(["324931420b942f2a18cf176a722b381e9d69c9a5"]),
    fixtureReader(f),
    () => Date.parse("2026-12-04T00:00:00Z")
  );
  assert.strictEqual(by(old, "deploy.jobs").status, "fail");
  const fresh = await verify(
    options(["324931420b942f2a18cf176a722b381e9d69c9a5"]),
    fixtureReader(f),
    () => Date.parse("2026-11-22T04:10:00Z")
  );
  assert.strictEqual(by(fresh, "deploy.jobs").status, "unknown");
});

test("parseArgs separates a run id from a sha and refuses nonsense", () => {
  assert.strictEqual(parseArgs(["44983332293"]).kind, "run");
  assert.strictEqual(parseArgs(["32493142"]).kind, "sha");
  assert.strictEqual(
    parseArgs(["324931420b942f2a18cf176a722b381e9d69c9a5", "--json"]).json,
    true
  );
  assert.strictEqual(parseArgs(["44971680225", "--attempt", "1"]).attempt, 1);
  assert.throws(() => parseArgs([]), /merge sha/);
  assert.throws(() => parseArgs(["zzz"]), /neither/);
  assert.throws(() => parseArgs(["44983332293", "--bogus"]), /unknown option/);
  assert.throws(
    () => parseArgs(["44983332293", "--attempt", "0"]),
    /whole number/
  );
  assert.throws(
    () => parseArgs(["44983332293", "--repo", "no spaces/please now"]),
    /owner\/name/
  );
});

test("parsePushPaths reads the push filter and ignores comments", () => {
  const yaml = [
    "on:",
    "  push:",
    "    branches: [main]",
    "    paths:",
    '      - "a/**"',
    "      # note",
    "      - b.json",
    "  pull_request:",
    "    paths:",
    '      - "x/**"',
    "  workflow_dispatch:"
  ].join("\n");
  assert.deepStrictEqual(parsePushPaths(yaml), ["a/**", "b.json"]);
  assert.strictEqual(parsePushPaths("on:\n  workflow_dispatch:\n"), null);
  assert.ok(globToRegExp("packages/**").test("packages/a/b.cls"));
  assert.ok(!globToRegExp("web/*").test("web/a/b"));
});

test("classify groups files by how production can be read back", () => {
  const base = "packages/p/main/default";
  const groups = classify([
    { filename: `${base}/classes/A.cls`, status: "modified" },
    { filename: `${base}/classes/A.cls-meta.xml`, status: "modified" },
    { filename: `${base}/lwc/x/x.js`, status: "modified" },
    { filename: `${base}/lwc/x/__tests__/x.test.js`, status: "modified" },
    { filename: `${base}/flexipages/F.flexipage-meta.xml`, status: "added" },
    { filename: `${base}/classes/Gone.cls`, status: "removed" },
    { filename: "docs/readme.md", status: "modified" }
  ]);
  assert.strictEqual(groups.classes.length, 1);
  assert.strictEqual(groups.lwc.length, 1);
  assert.strictEqual(groups.other.length, 2);
});

test("sanitise removes the org Id, emails and tokens", () => {
  const out = sanitise(
    "org 00Dfj00000FSoCXEA1 other 00Dab00000AAAAAEAA mail a.b@corp.com Bearer abcdefghijklmnopqrstuvwxyz",
    "00Dfj00000FSoCXEA1"
  );
  assert.ok(!out.includes("00Dfj00000FSoCXEA1"));
  assert.ok(!out.includes("00Dab00000AAAAAEAA"));
  assert.doesNotMatch(out, /a.b@corp.com/);
  assert.match(out, /someone@example.invalid/);
  assert.ok(!out.includes("abcdefghijklmnop"));
});

test("the saved fixtures hold no real org Id, email or the unseen releases", () => {
  for (const name of fs.readdirSync(DIR)) {
    const text = fs.readFileSync(path.join(DIR, name), "utf8");
    assert.ok(!/00Dfj00000FSoCXEA1/.test(text), `${name} has the org Id`);
    assert.ok(
      !/[A-Za-z0-9._%+-]+@(?!example\.invalid)[A-Za-z0-9-]+\.(com|net|org)\b/.test(
        text.replace(/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+@v?\d+/g, "")
      ),
      `${name} has an email`
    );
    assert.ok(
      !new RegExp(
        "\\b(the(?:\\s|\\\\n|\\*)+)" +
          "own" +
          "er|" +
          ["owner", "decision"].join(" "),
        "i"
      ).test(text),
      `${name} has third person wording`
    );
    assert.ok(
      !/47120963337|47132219873/.test(text),
      `${name} names a release held back for review`
    );
  }
});

test("the real reader only ever runs read commands", async () => {
  const seen = [];
  const reader = createReader({
    targetOrg: "spap-portfolio",
    run: (file, args) => {
      seen.push([file, ...args].join(" "));
      const body =
        file === "gh"
          ? "{}"
          : JSON.stringify({ status: 0, result: { id: "x", records: [] } });
      return { status: 0, stdout: body, stderr: "" };
    },
    fetch: async () => ({ status: 200, text: async () => "ok" })
  });
  await reader.ghJson("repos/a/b/commits/abc");
  await reader.sfOrgId("spap-portfolio");
  await reader.sfQuery("SELECT Id FROM Account", false);
  await reader.sfQuery("SELECT Id FROM ApexClass", true);
  const joined = seen.join("\n");
  assert.match(joined, /org display/);
  assert.match(joined, /data query/);
  assert.ok(
    !/deploy|create|update|upsert|delete|approve|reject|--method/i.test(
      joined.replace(/data query/g, "")
    ),
    joined
  );
  assert.ok(
    seen.every((s) => /^(gh api|sf|sf\.cmd)/.test(s) || /^sf /.test(s))
  );
});

test("main prints a JSON document and exits by verdict", async () => {
  const f = load(FILES.clean);
  const out = [];
  const code = await main(
    ["44983332293", "--json", "--expect-org-id", PLACEHOLDER_ORG],
    {
      reader: fixtureReader(f),
      log: (t) => out.push(t),
      now: () => Date.parse("2026-12-04T00:00:00Z")
    }
  );
  assert.strictEqual(code, 0);
  const doc = JSON.parse(out.join("\n"));
  assert.strictEqual(doc.verdict, "pass");
  assert.strictEqual(doc.lines.length, 14);
  const bad = await main(["nonsense"], { log: () => {} });
  assert.strictEqual(bad, 3);
  const g = load(FILES.partial);
  const failCode = await main(
    [...RUN_PARTIAL, "--expect-org-id", PLACEHOLDER_ORG],
    {
      reader: fixtureReader(g),
      log: () => {},
      now: () => Date.parse("2026-12-04T00:00:00Z")
    }
  );
  assert.strictEqual(failCode, 1);
});
