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

test("deploy.yml gates and runs publish-event in the events job, one of the four that may sign", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const start = deploy.indexOf("\n  events:\n");
  assert.ok(start > 0, "deploy.yml has an events job");
  const next = deploy.slice(start + 1).search(/\n {2}[a-z_-]+:\n/);
  const job = deploy.slice(start, next < 0 ? undefined : start + 1 + next);
  assert.match(job, /gate --ops publish-event --config "\$GLASSOPS_CONFIG"/);
  assert.match(job, /op publish-event --config "\$GLASSOPS_CONFIG"/);
  assert.match(job, /id-token: write/);
  // Only the glassops job, the events job and the two cache jobs sign under deploy.yml's
  // identity. scripts/refresh-cache.test.js checks the cache jobs.
  const signers = deploy.match(/id-token: write/g) || [];
  assert.strictEqual(signers.length, 4);
});
