// Tests for scripts/publish-event.js. Run: node --test scripts/publish-event.test.js
// No network and no sf: the sf runner is a fake. The last tests read prod.yaml and deploy.yml,
// because the operations PERMIT binds the operation's run text exactly.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const {
  EXIT,
  parseArgs,
  eventFields,
  gateChecks,
  jsonFrom,
  main
} = require("./publish-event.js");

const SHA = "0e011cda0e011cda0e011cda0e011cda0e011cda";
const RUN_URL = "https://github.com/owner/repo/actions/runs/123456";
const NOW = new Date("2026-12-06T13:00:00.123Z");
const BASE = {
  SF_TARGET_ORG: "glassops-session",
  EVENT_STATUS: "Success",
  EVENT_RUN_ID: "123456",
  EVENT_RUN_URL: RUN_URL,
  EVENT_SHA: SHA
};

/**
 * A fake sf that keeps each call and parses its --body value. The body must be the JSON text
 * itself: sf api request rest sends a file path given there as the body, it does not read it.
 */
function fakeSf(
  stdout = JSON.stringify({
    id: "e00fj0000000001AAA",
    success: true,
    errors: []
  })
) {
  const calls = [];
  const run = (args) => {
    const text = args[args.indexOf("--body") + 1];
    calls.push({ args, body: JSON.parse(text) });
    return { status: 1, stdout, stderr: "" };
  };
  return { run, calls };
}

function runMain(env, sf = fakeSf(), argv = []) {
  const lines = [];
  const code = main(argv, {
    env,
    run: sf.run,
    log: (l) => lines.push(l),
    now: NOW
  });
  return { code, lines, calls: sf.calls };
}

test("parseArgs takes SF_TARGET_ORG, lets --target-org win and refuses the rest", () => {
  assert.strictEqual(parseArgs([], { SF_TARGET_ORG: "a" }).targetOrg, "a");
  assert.strictEqual(
    parseArgs(["--target-org", "b"], { SF_TARGET_ORG: "a" }).targetOrg,
    "b"
  );
  assert.strictEqual(parseArgs([], { SF_TARGET_ORG: "a" }).apiVersion, "62.0");
  assert.throws(() => parseArgs([], {}), /No org/);
  assert.throws(() => parseArgs(["--target-org", "a b"], {}), /only letters/);
  assert.throws(
    () => parseArgs(["--bogus"], { SF_TARGET_ORG: "a" }),
    /Unknown argument/
  );
  assert.throws(
    () => parseArgs(["--api-version", "62"], { SF_TARGET_ORG: "a" }),
    /62.0/
  );
});

test("a governed Success carries the tests, Jest, PERMIT, approver and checks", () => {
  const fields = eventFields(
    {
      ...BASE,
      EVENT_TESTS_RUN: "1771",
      EVENT_TESTS_PASSED: "1771",
      EVENT_COVERAGE: "91.5",
      EVENT_JEST_RUN: "1881",
      EVENT_JEST_PASSED: "1880",
      EVENT_JEST_COVERAGE: "88.12",
      EVENT_PERMIT_ID: "permit-01J9:abc",
      EVENT_APPROVER: "rdbumstead",
      EVENT_GATE_CHECKS: '[ {"rule":"coverage_min","outcome":"pass"} ]'
    },
    NOW
  );
  assert.deepStrictEqual(fields, {
    Workflow__c: "deploy",
    Status__c: "Success",
    Run_Id__c: "123456",
    Run_Url__c: RUN_URL,
    Commit_Sha__c: SHA,
    Completed_At__c: "2026-12-06T13:00:00Z",
    Tests_Run__c: 1771,
    Tests_Passed__c: 1771,
    Org_Coverage__c: 91.5,
    Jest_Tests_Run__c: 1881,
    Jest_Tests_Passed__c: 1880,
    Jest_Coverage__c: 88.12,
    Permit_Id__c: "permit-01J9:abc",
    Approver__c: "rdbumstead",
    Gate_Checks__c: '[{"rule":"coverage_min","outcome":"pass"}]'
  });
});

test("empty values count as not set, and with no PERMIT the approver and checks are dropped", () => {
  const fields = eventFields(
    {
      ...BASE,
      EVENT_STATUS: "Failure",
      EVENT_TESTS_RUN: "",
      EVENT_TESTS_PASSED: "",
      EVENT_COVERAGE: "",
      EVENT_JEST_RUN: "",
      EVENT_JEST_PASSED: "",
      EVENT_PERMIT_ID: "",
      EVENT_APPROVER: "rdbumstead",
      EVENT_GATE_CHECKS: "not even JSON"
    },
    NOW
  );
  assert.deepStrictEqual(Object.keys(fields), [
    "Workflow__c",
    "Status__c",
    "Run_Id__c",
    "Run_Url__c",
    "Commit_Sha__c",
    "Completed_At__c"
  ]);
  assert.strictEqual(fields.Status__c, "Failure");
});

test("a missing or badly shaped value is refused before anything is sent", () => {
  const cases = [
    [{ EVENT_STATUS: "" }, /EVENT_STATUS is not set/],
    [{ EVENT_STATUS: "Maybe" }, /EVENT_STATUS has a value/],
    [{ EVENT_RUN_ID: "12a" }, /EVENT_RUN_ID/],
    [{ EVENT_RUN_URL: "https://example.com/x" }, /EVENT_RUN_URL/],
    [
      { EVENT_RUN_URL: "https://github.com/owner/repo/actions/runs/999" },
      /not the page/
    ],
    [{ EVENT_SHA: "abc" }, /EVENT_SHA/],
    [{ EVENT_WORKFLOW: "Deploy Now" }, /EVENT_WORKFLOW/],
    [{ EVENT_TESTS_RUN: "5" }, /go together/],
    [
      { EVENT_TESTS_RUN: "5", EVENT_TESTS_PASSED: "5", EVENT_COVERAGE: "lots" },
      /EVENT_COVERAGE/
    ],
    [{ EVENT_JEST_RUN: "5" }, /go together/],
    [{ EVENT_PERMIT_ID: "a b" }, /EVENT_PERMIT_ID/]
  ];
  for (const [change, message] of cases) {
    const sf = fakeSf();
    const { code, lines, calls } = runMain({ ...BASE, ...change }, sf);
    assert.strictEqual(code, EXIT.USAGE, JSON.stringify(change));
    assert.match(lines[0], message);
    assert.match(lines[0], /Nothing was sent\.$/);
    assert.strictEqual(calls.length, 0);
  }
  assert.strictEqual(gateChecks("  "), null);
});

test("a bad approver or bad gate checks are left out with a warning, and the event still goes", () => {
  const cases = [
    [{ EVENT_APPROVER: "x y" }, /EVENT_APPROVER has a value/, "Approver__c"],
    [{ EVENT_GATE_CHECKS: "{" }, /not JSON/, "Gate_Checks__c"],
    [{ EVENT_GATE_CHECKS: '{"rule":"x"}' }, /not a list/, "Gate_Checks__c"]
  ];
  for (const [change, message, dropped] of cases) {
    const sf = fakeSf();
    const { code, lines, calls } = runMain(
      {
        ...BASE,
        EVENT_PERMIT_ID: "p1",
        EVENT_APPROVER: "rdbumstead",
        EVENT_GATE_CHECKS: '[{"rule":"r","outcome":"pass"}]',
        ...change
      },
      sf
    );
    assert.strictEqual(code, EXIT.OK, JSON.stringify(change));
    assert.match(lines[0], message);
    assert.match(lines[0], /left out of the event\.$/);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].body.Permit_Id__c, "p1");
    assert.strictEqual(dropped in calls[0].body, false);
    assert.match(lines[1], /^Published a Success event/);
  }
});

test("an unrounded coverage figure is kept as it came", () => {
  const fields = eventFields(
    {
      ...BASE,
      EVENT_TESTS_RUN: "7",
      EVENT_TESTS_PASSED: "7",
      EVENT_COVERAGE: "91.42857142857143",
      EVENT_JEST_RUN: "3",
      EVENT_JEST_PASSED: "3",
      EVENT_JEST_COVERAGE: "88.123456"
    },
    NOW
  );
  assert.strictEqual(fields.Org_Coverage__c, 91.42857142857143);
  assert.strictEqual(fields.Jest_Coverage__c, 88.123456);
});

test("it POSTs the JSON body itself to the event resource with the session's org", () => {
  const sf = fakeSf();
  const { code, lines, calls } = runMain(
    { ...BASE, EVENT_PERMIT_ID: "p1" },
    sf
  );
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(calls.length, 1);
  const { args, body } = calls[0];
  assert.strictEqual(args[6], "--body");
  assert.match(args[7], /^\{"Workflow__c":"deploy","Status__c":"Success",/);
  assert.deepStrictEqual(args.slice(0, 6), [
    "api",
    "request",
    "rest",
    "/services/data/v62.0/sobjects/Governance_Event__e",
    "--method",
    "POST"
  ]);
  assert.deepStrictEqual(args.slice(-2), ["--target-org", "glassops-session"]);
  assert.strictEqual(body.Permit_Id__c, "p1");
  assert.match(
    lines[0],
    /^Published a Success event for run 123456 under PERMIT p1 \(e00fj0000000001AAA\)\.$/
  );
});

test("an error list, an unsuccessful answer or no JSON exits 2", () => {
  const errorList = JSON.stringify([
    { message: "No such column", errorCode: "INVALID_FIELD" }
  ]);
  const r1 = runMain(BASE, fakeSf(errorList));
  assert.strictEqual(r1.code, EXIT.READ_FAILED);
  assert.match(r1.lines[0], /No such column/);
  const r2 = runMain(
    BASE,
    fakeSf(JSON.stringify({ success: false, errors: ["x"] }))
  );
  assert.strictEqual(r2.code, EXIT.READ_FAILED);
  const r3 = runMain(BASE, fakeSf("sf: command not found"));
  assert.strictEqual(r3.code, EXIT.READ_FAILED);
});

test("reads the JSON after a notice sf prints first", () => {
  assert.deepStrictEqual(jsonFrom('Warning: beta\n{"success":true}\n', "x"), {
    success: true
  });
  assert.deepStrictEqual(jsonFrom('Note\n[{"message":"m"}]', "x"), [
    { message: "m" }
  ]);
});

// The operations PERMIT binds the SHA-256 of the operation's run text, and deploy.yml names the
// operation in gate --ops and op, so the names and the text must match.
const ROOT = path.join(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

test("prod.yaml declares publish-event as a scheduled-ok write on prod with this script", () => {
  const prod = read(".github/glassops/prod.yaml");
  const block = prod.match(
    /\noperations:\n {2}publish-event:\n((?: {4}.+\n)+)/
  );
  assert.ok(block, "prod.yaml declares operations.publish-event");
  const fields = Object.fromEntries(
    block[1]
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/:\s+/))
  );
  assert.deepStrictEqual(fields, {
    target: "prod",
    run: "node scripts/publish-event.js",
    writes: "true",
    schedule_ok: "true"
  });
});

test("deploy.yml gates and runs publish-event in the events job, and grants id-token only where needed", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const start = deploy.indexOf("\n  events:\n");
  assert.ok(start > 0, "deploy.yml has an events job");
  const next = deploy.slice(start + 1).search(/\n {2}[a-z_-]+:\n/);
  const job = deploy.slice(start, next < 0 ? undefined : start + 1 + next);
  assert.match(job, /gate --ops publish-event --config "\$GLASSOPS_CONFIG"/);
  assert.match(job, /op publish-event --config "\$GLASSOPS_CONFIG"/);
  assert.match(job, /id-token: write/);
  // Only the glassops job, the events job and the two cache jobs sign under deploy.yml's
  // identity. The smoke and site jobs grant it to smoke.yml and site.yml, which sign as
  // themselves. scripts/refresh-cache.test.js checks the cache jobs.
  const signers = deploy.match(/id-token: write/g) || [];
  assert.strictEqual(signers.length, 6);
});

// The heartbeat, the smoke Failure event and the site event run this script as operations in
// configs of their own, each signed as its own workflow on main, because one config takes one
// signing identity.
const REPO = "rdbumstead/salesforce-platform-architect-portfolio";
const OWN_CONFIGS = [
  {
    config: ".github/glassops/heartbeat.yaml",
    workflow: ".github/workflows/keep-alive.yml",
    job: "heartbeat",
    operation: "heartbeat",
    username: "SFDX_INTEGRATION_USERNAME",
    eventWorkflow: "heartbeat",
    status: "Success"
  },
  {
    config: ".github/glassops/smoke-report.yaml",
    workflow: ".github/workflows/smoke.yml",
    job: "report-failure",
    operation: "publish-event",
    username: "SFDX_USERNAME",
    eventWorkflow: "smoke",
    status: "Failure"
  },
  {
    config: ".github/glassops/site-event.yaml",
    workflow: ".github/workflows/site.yml",
    job: "report",
    operation: "publish-event",
    username: "SFDX_INTEGRATION_USERNAME",
    eventWorkflow: "site",
    status: "${{ env.STATUS }}",
    // The read job signs its own read PERMIT, for its own operation and login.
    alsoSigns: ["read"]
  }
];

/** One job of a workflow, from its key to the next job key. */
function jobText(text, name) {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.ok(start > 0, `a ${name} job`);
  const next = text.slice(start + 1).search(/\n {2}[a-z_-]+:\n/);
  return text.slice(start, next < 0 ? undefined : start + 1 + next);
}

for (const own of OWN_CONFIGS) {
  test(`${own.config} signs as ${own.workflow} and runs this script as ${own.operation}`, () => {
    const config = read(own.config);
    assert.ok(
      config.includes(`\n      username: $${own.username}\n`),
      `the target logs in as $${own.username}`
    );
    assert.match(config, /\n {2}permit:\n {4}signing: sigstore\n/);
    assert.ok(
      config.includes(
        `identity: https://github.com/${REPO}/${own.workflow}@refs/heads/main\n`
      ),
      "the identity is the workflow that runs the gate, on main"
    );
    assert.ok(config.includes(`repository: ${REPO}\n`));
    // permit_ttl sets only a deploy PERMIT's lifetime, so an operations config leaves it out.
    assert.doesNotMatch(config, /permit_ttl/);
    const block = config.match(
      new RegExp(`\\noperations:\\n {2}${own.operation}:\\n((?: {4}.+\\n)+)`)
    );
    assert.ok(block, `${own.config} declares operations.${own.operation}`);
    const fields = Object.fromEntries(
      block[1]
        .trim()
        .split("\n")
        .map((line) => line.trim().split(/:\s+/))
    );
    assert.deepStrictEqual(fields, {
      target: "prod",
      run: "node scripts/publish-event.js",
      writes: "true",
      schedule_ok: "true"
    });
  });

  test(`${own.workflow} gates and runs ${own.operation} with no runner login`, () => {
    const workflow = read(own.workflow);
    assert.ok(
      workflow.includes(`\n  GLASSOPS_CONFIG: ${own.config}\n`),
      "the workflow points GLASSOPS_CONFIG at its own config"
    );
    const job = jobText(workflow, own.job);
    assert.doesNotMatch(
      workflow,
      /setup-salesforce-action|sf org login|sf data create/
    );
    assert.match(job, /id-token: write/);
    assert.match(job, new RegExp(`OPERATION: ${own.operation}\\n`));
    assert.match(job, new RegExp(`EVENT_WORKFLOW: ${own.eventWorkflow}\\n`));
    assert.ok(job.includes(`EVENT_STATUS: ${own.status}\n`));
    assert.match(job, /gate --ops "\$OPERATION" --config "\$GLASSOPS_CONFIG"/);
    assert.match(
      job,
      /"\$\{OP\[@\]\}" op "\$OPERATION" --config "\$GLASSOPS_CONFIG"/
    );
    // The op's docker command alone carries the event's values, and the gate's alone the
    // sign in token.
    assert.ok(
      job.includes(
        'OP=("${G[@]:0:3}" -e EVENT_WORKFLOW -e EVENT_STATUS -e EVENT_RUN_ID -e EVENT_RUN_URL -e EVENT_SHA "${G[@]:3}")'
      )
    );
    // Only a job that runs a gate may sign.
    const signers = [own.job, ...(own.alsoSigns || [])];
    for (const name of signers) {
      const signer = jobText(workflow, name);
      assert.match(signer, /id-token: write/, name);
      assert.match(signer, / gate --(?:ops|read) /, name);
    }
    assert.strictEqual(
      (workflow.match(/id-token: write/g) || []).length,
      signers.length
    );
  });
}

test("deploy.yml's smoke job grants smoke.yml every scope its jobs need", () => {
  const job = jobText(read(".github/workflows/deploy.yml"), "smoke");
  assert.match(job, /uses: \.\/\.github\/workflows\/smoke\.yml/);
  for (const scope of ["contents: read", "actions: read", "id-token: write"])
    assert.ok(job.includes(scope), scope);
});

test("the site event checks out the run's own commit and names the commit that was built", () => {
  const job = jobText(read(".github/workflows/site.yml"), "report");
  // GlassOps signs only for the run's own commit. A held rebuild builds an older one, and the
  // row must name that one.
  assert.doesNotMatch(job, /use-commit\.mjs|\n {10}ref:/);
  assert.ok(
    job.includes("EVENT_SHA: ${{ needs.build.outputs.commit || github.sha }}\n")
  );
  // An event that cannot be recorded never fails a site run.
  assert.match(job, /continue-on-error: true/);
  // The user that reads production for the build is not the one that writes the event.
  assert.doesNotMatch(job, /\$\{\{ secrets\.SFDX_SITE_BUILD_USERNAME \}\}/);
});

// The Apex count leaves out test setup methods. The run Id travels from the test step to the
// events job, where one read only query counts the run's setup methods before the event goes out.
const RUN_ID = "707fj00001SyhD7AAJ";
const APEX = {
  EVENT_TESTS_RUN: "1805",
  EVENT_TESTS_PASSED: "1805",
  EVENT_COVERAGE: "98",
  EVENT_TESTS_RUN_ID: RUN_ID
};

/** A fake sf that answers the setup query with the given stdout and the publish call as usual. */
function fakeSfWithQuery(queryStdout) {
  const queries = [];
  const publishes = [];
  const run = (args) => {
    if (args[0] === "data") {
      queries.push(args);
      if (queryStdout instanceof Error) throw queryStdout;
      return { status: 0, stdout: queryStdout, stderr: "" };
    }
    publishes.push(JSON.parse(args[args.indexOf("--body") + 1]));
    return {
      status: 0,
      stdout: JSON.stringify({ id: "e00", success: true, errors: [] }),
      stderr: ""
    };
  };
  return { run, queries, publishes };
}

const setupRows = (...rows) =>
  JSON.stringify({
    status: 0,
    result: {
      records: rows.map(([Outcome, n]) => ({
        attributes: { type: "AggregateResult" },
        Outcome,
        n
      })),
      totalSize: rows.length,
      done: true
    },
    warnings: []
  });

test("the 41 setup methods of a 1,805 result run are taken out of the run and passed counts", () => {
  const sf = fakeSfWithQuery(setupRows(["Pass", 41]));
  const { code, lines } = runMain(
    { ...BASE, ...APEX, EVENT_PERMIT_ID: "p1" },
    sf
  );
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(sf.publishes.length, 1);
  assert.strictEqual(sf.publishes[0].Tests_Run__c, 1764);
  assert.strictEqual(sf.publishes[0].Tests_Passed__c, 1764);
  assert.strictEqual(sf.publishes[0].Org_Coverage__c, 98);
  assert.match(
    lines[0],
    /41 of the 1805 results are test setup methods, so the run counts 1764 tests\./
  );
});

test("the query is one read only SOQL call for that run's setup methods in the session's org", () => {
  const sf = fakeSfWithQuery(setupRows(["Pass", 41]));
  runMain({ ...BASE, ...APEX }, sf);
  assert.strictEqual(sf.queries.length, 1);
  const args = sf.queries[0];
  assert.deepStrictEqual(args.slice(0, 2), ["data", "query"]);
  const soql = args[args.indexOf("--query") + 1];
  assert.match(soql, /^SELECT Outcome, COUNT\(Id\) n FROM ApexTestResult /);
  assert.ok(soql.includes(`AsyncApexJobId = '${RUN_ID}'`));
  assert.ok(soql.includes("IsTestSetup = true"));
  assert.doesNotMatch(soql, /\b(INSERT|UPDATE|DELETE|UPSERT)\b/i);
  assert.deepStrictEqual(args.slice(-2), ["--target-org", "glassops-session"]);
  assert.ok(args.includes("--json"));
});

test("passed drops only by the setup methods that passed, so a failed setup row leaves run and passed equal", () => {
  const sf = fakeSfWithQuery(setupRows(["Pass", 40], ["Fail", 1]));
  runMain({ ...BASE, ...APEX, EVENT_TESTS_PASSED: "1804" }, sf);
  assert.strictEqual(sf.publishes[0].Tests_Run__c, 1764);
  assert.strictEqual(sf.publishes[0].Tests_Passed__c, 1764);
});

test("a run with no setup methods keeps its counts", () => {
  const sf = fakeSfWithQuery(setupRows());
  const { lines } = runMain({ ...BASE, ...APEX }, sf);
  assert.strictEqual(sf.publishes[0].Tests_Run__c, 1805);
  assert.strictEqual(sf.publishes[0].Tests_Passed__c, 1805);
  assert.match(lines[0], /0 of the 1805 results are test setup methods/);
});

const FALLBACKS = [
  ["sf printed no JSON", "sf: command not found"],
  [
    "the query errored",
    JSON.stringify({ status: 1, message: "INVALID_FIELD" })
  ],
  ["the answer has no records", JSON.stringify({ status: 0, result: {} })],
  ["a count is not a number", setupRows(["Pass", "many"])],
  ["a count is negative", setupRows(["Pass", -3])],
  ["the setup methods would be the whole run", setupRows(["Pass", 1805])],
  ["more setup methods passed than the run passed", setupRows(["Pass", 2000])],
  ["sf could not start", new Error("spawn sf ENOENT")]
];

for (const [name, stdout] of FALLBACKS) {
  test(`when ${name}, the total is published, one line says so, and the event still goes out`, () => {
    const sf = fakeSfWithQuery(stdout);
    const { code, lines } = runMain({ ...BASE, ...APEX }, sf);
    assert.strictEqual(code, EXIT.OK);
    assert.strictEqual(sf.publishes.length, 1);
    assert.strictEqual(sf.publishes[0].Tests_Run__c, 1805);
    assert.strictEqual(sf.publishes[0].Tests_Passed__c, 1805);
    const notes = lines.filter((l) => /could not be counted/.test(l));
    assert.strictEqual(notes.length, 1);
    assert.match(
      notes[0],
      /the event carries the run total, setup methods included\.$/
    );
    assert.match(lines[lines.length - 1], /^Published a Success event/);
  });
}

test("a run Id that is not an Apex job Id is never put in a query", () => {
  for (const id of ["707fj00001SyhD7' OR Id != '", "001fj00001SyhD7AAJ", "x"]) {
    const sf = fakeSfWithQuery(setupRows(["Pass", 41]));
    const { code, lines } = runMain(
      { ...BASE, ...APEX, EVENT_TESTS_RUN_ID: id },
      sf
    );
    assert.strictEqual(code, EXIT.OK, id);
    assert.strictEqual(sf.queries.length, 0, id);
    assert.strictEqual(sf.publishes[0].Tests_Run__c, 1805);
    assert.ok(
      lines.some((l) => /could not be counted/.test(l)),
      id
    );
  }
});

test("no run Id, an empty one, or no Apex counts at all means no query and no note", () => {
  const cases = [
    {
      ...BASE,
      EVENT_TESTS_RUN: "5",
      EVENT_TESTS_PASSED: "5",
      EVENT_COVERAGE: "90"
    },
    { ...BASE, ...APEX, EVENT_TESTS_RUN_ID: "" },
    { ...BASE, EVENT_STATUS: "Failure", EVENT_TESTS_RUN_ID: RUN_ID }
  ];
  for (const env of cases) {
    const sf = fakeSfWithQuery(setupRows(["Pass", 41]));
    const { code, lines } = runMain(env, sf);
    assert.strictEqual(code, EXIT.OK);
    assert.strictEqual(sf.queries.length, 0);
    assert.strictEqual(lines.filter((l) => /setup/.test(l)).length, 0);
  }
});

test("a failed publish still exits 2 after a good setup count, so only the query is forgiving", () => {
  const errorList = JSON.stringify([{ message: "No such column" }]);
  const run = (args) => {
    if (args[0] === "data")
      return { status: 0, stdout: setupRows(["Pass", 41]), stderr: "" };
    return { status: 1, stdout: errorList, stderr: "" };
  };
  const lines = [];
  const code = main([], {
    env: { ...BASE, ...APEX },
    run,
    log: (l) => lines.push(l),
    now: NOW
  });
  assert.strictEqual(code, EXIT.READ_FAILED);
});

test("deploy.yml passes the test run Id from the test step to the events job and into the op container", () => {
  const deploy = read(".github/workflows/deploy.yml");
  assert.match(
    deploy,
    /tests_run_id: \$\{\{ steps\.tests\.outputs\.tests_run_id \}\}/
  );
  const testStep = deploy.slice(
    deploy.indexOf("      - name: Run Apex Tests"),
    deploy.indexOf("      - name: Run Jest Tests")
  );
  assert.match(testStep, /continue-on-error: true/);
  assert.match(testStep, /facts\["test\.run_id"\]/);
  assert.match(testStep, /\^707\[A-Za-z0-9\]\{12\}/);
  assert.match(testStep, /echo "tests_run_id=\$RUN_ID" >> "\$GITHUB_OUTPUT"/);
  // The test step makes no query and no login of its own, so it cannot fail the deploy for one.
  assert.doesNotMatch(testStep, /sf data query|sf org login/);
  const start = deploy.indexOf("\n  events:\n");
  const events = deploy.slice(start);
  assert.match(
    events,
    /EVENT_TESTS_RUN_ID: \$\{\{ needs\.apex-tests\.outputs\.tests_run_id \}\}/
  );
  assert.match(events, /-e EVENT_COVERAGE -e EVENT_TESTS_RUN_ID/);
});
