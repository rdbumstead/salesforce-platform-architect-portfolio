// Tests for scripts/assign-guest-permset.js. Run: node --test scripts/assign-guest-permset.test.js
// No network and no sf: the sf runner is a fake that answers by command and query.
const test = require("node:test");
const assert = require("node:assert");
const {
  EXIT,
  parseArgs,
  jsonFrom,
  main
} = require("./assign-guest-permset.js");

const GUEST_ID = "005fj00000AbCdEAAV";
const GUEST = "portfolio1@example.force.com";
const ok = (result) => JSON.stringify({ status: 0, result });

/**
 * A fake sf. expiry is the org's trial expiry date, guestId the site's guest, username the
 * guest's username, held whether the assignment is already there, and assignOut the answer to
 * the assign call. Every call is kept.
 */
function fakeSf({
  expiry = "2026-12-09T00:00:00.000+0000",
  guestId = GUEST_ID,
  username = GUEST,
  held = false,
  assignOut = ok({ successes: [{ name: GUEST, value: "Portfolio_Guest" }] }),
  failQuery = null
} = {}) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    if (args[0] === "org") return { status: 0, stdout: assignOut, stderr: "" };
    const soql = args[args.indexOf("--query") + 1];
    if (failQuery && soql.includes(failQuery))
      return {
        status: 1,
        stdout: JSON.stringify({ status: 1, message: "INVALID_FIELD" }),
        stderr: ""
      };
    const records = (record) => ({
      status: 0,
      stdout: ok({ records: record ? [record] : [] }),
      stderr: ""
    });
    if (soql.startsWith("SELECT TrialExpirationDate"))
      return records({ TrialExpirationDate: expiry });
    if (soql.startsWith("SELECT GuestUserId FROM Site"))
      return records(guestId ? { GuestUserId: guestId } : null);
    if (soql.startsWith("SELECT Username FROM User"))
      return records({ Username: username });
    if (soql.startsWith("SELECT Id FROM PermissionSetAssignment"))
      return records(held ? { Id: "0Pafj00000AbCdEAAV" } : null);
    throw new Error(`Unexpected query ${soql}`);
  };
  return { run, calls };
}

function runMain(argv, sf, env = {}) {
  const lines = [];
  const errors = [];
  const code = main(argv, {
    run: sf.run,
    env,
    log: (line) => lines.push(line),
    error: (line) => errors.push(line)
  });
  return { code, lines, errors };
}

const assigned = (sf) => sf.calls.filter((args) => args[0] === "org");

test("the org comes from --target-org, else from SF_TARGET_ORG", () => {
  assert.strictEqual(parseArgs(["--target-org", "a"], {}).targetOrg, "a");
  assert.strictEqual(parseArgs([], { SF_TARGET_ORG: "b" }).targetOrg, "b");
  assert.strictEqual(
    parseArgs(["--target-org", "a"], { SF_TARGET_ORG: "b" }).targetOrg,
    "a"
  );
});

test("a missing org, an unknown argument and an unsafe alias are refused", () => {
  for (const argv of [
    [],
    ["--target-org"],
    ["--site", "Other"],
    ["--target-org", "a b"],
    ["--target-org", "a;b"]
  ]) {
    const sf = fakeSf();
    const { code, errors } = runMain(argv, sf);
    assert.strictEqual(code, EXIT.USAGE, JSON.stringify(argv));
    assert.strictEqual(sf.calls.length, 0);
    assert.strictEqual(errors.length, 1);
  }
});

test("it assigns Portfolio_Guest to the site's guest by username", () => {
  const sf = fakeSf();
  const { code, lines } = runMain([], sf, { SF_TARGET_ORG: "glassops-target" });
  assert.strictEqual(code, EXIT.OK);
  assert.deepStrictEqual(assigned(sf), [
    [
      "org",
      "assign",
      "permset",
      "--name",
      "Portfolio_Guest",
      "--on-behalf-of",
      GUEST,
      "--target-org",
      "glassops-target",
      "--json"
    ]
  ]);
  assert.deepStrictEqual(lines, [
    "assign-guest-permset: the Portfolio1 guest now holds Portfolio_Guest."
  ]);
});

test("an org with no trial expiry date is refused before anything else is read", () => {
  const sf = fakeSf({ expiry: null });
  const { code, errors } = runMain(["--target-org", "p"], sf);
  assert.strictEqual(code, EXIT.USAGE);
  assert.strictEqual(sf.calls.length, 1);
  assert.match(errors[0], /not a scratch org\. Nothing was changed\./);
});

test("a guest that already holds the permission set is a pass with no assign call", () => {
  const sf = fakeSf({ held: true });
  const { code, lines } = runMain(["--target-org", "p"], sf);
  assert.strictEqual(code, EXIT.OK);
  assert.strictEqual(assigned(sf).length, 0);
  assert.match(lines[0], /already holds Portfolio_Guest/);
});

test("a site with no guest user fails and assigns nothing", () => {
  for (const guestId of [null, "not-an-id", "001fj00000AbCdEAAV"]) {
    const sf = fakeSf({ guestId });
    const { code, errors } = runMain(["--target-org", "p"], sf);
    assert.strictEqual(code, EXIT.FAILED, String(guestId));
    assert.strictEqual(assigned(sf).length, 0);
    assert.match(errors[0], /No guest user found for the Portfolio1 site/);
  }
});

test("a failed query fails with what sf said", () => {
  for (const failQuery of ["FROM Organization", "FROM Site", "FROM User"]) {
    const sf = fakeSf({ failQuery });
    const { code, errors } = runMain(["--target-org", "p"], sf);
    assert.strictEqual(code, EXIT.FAILED, failQuery);
    assert.strictEqual(assigned(sf).length, 0);
    assert.match(errors[0], /failed: INVALID_FIELD/);
  }
});

test("an assignment sf reports as failed, or that names no success, fails", () => {
  const outs = [
    JSON.stringify({ status: 1, message: "no such permission set" }),
    ok({ successes: [], failures: [{ name: GUEST, message: "not allowed" }] }),
    ok({ successes: [] }),
    "sf printed a notice and nothing else"
  ];
  for (const assignOut of outs) {
    const { code, errors } = runMain(
      ["--target-org", "p"],
      fakeSf({ assignOut })
    );
    assert.strictEqual(code, EXIT.FAILED, assignOut);
    assert.strictEqual(errors.length, 1);
  }
});

test("jsonFrom reads the object after a notice line", () => {
  assert.deepStrictEqual(jsonFrom('Warning: update\n{"status":0}\n', "x"), {
    status: 0
  });
  assert.throws(
    () => jsonFrom("nothing", "The call"),
    /The call printed no JSON/
  );
});
