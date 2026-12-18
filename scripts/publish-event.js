#!/usr/bin/env node
/* eslint-disable no-console */

// Publishes one Governance_Event__e, the record of a Deploy to Production run.
//
//   node scripts/publish-event.js [--target-org <alias>] [--api-version 62.0]
//
//   --target-org <alias>   the org to publish to. Default SF_TARGET_ORG, which a GlassOps
//                          operation sets to its own login
//   --api-version <v>      the REST version for the publish call. Default 62.0
//
// The production deploy runs it as the publish-event operation in prod.yaml, under an
// operations PERMIT that binds its run text. So the values travel in the environment, never on
// the command line:
//
//   EVENT_STATUS          Success or Failure. Required
//   EVENT_RUN_ID          the GitHub run id. Required
//   EVENT_RUN_URL         the run's page. Required
//   EVENT_SHA             the commit the run is for. Required
//   EVENT_WORKFLOW        the workflow's short name. Default deploy
//   EVENT_TESTS_RUN       Apex tests run, passed and the org wide coverage, all three or none
//   EVENT_TESTS_PASSED
//   EVENT_COVERAGE
//   EVENT_TESTS_RUN_ID    the Id of the Apex test run (an AsyncApexJob Id). Optional. With it, the
//                         script makes one read only query for that run's test setup methods
//                         and takes them out of the run and passed counts, because a test
//                         setup method is a result row and not a test. If the query fails or
//                         its answer is not usable, it prints one line and publishes the
//                         counts as they came. It never stops the event.
//   EVENT_JEST_RUN        Jest tests run and passed, both or neither, and the line coverage
//   EVENT_JEST_PASSED
//   EVENT_JEST_COVERAGE
//   EVENT_PERMIT_ID       the PERMIT a governed deploy ran under. The org counts a Success with
//                         one as a governed deploy
//   EVENT_APPROVER        who approved that deploy, kept only with a PERMIT
//   EVENT_GATE_CHECKS     the PERMIT's rule and outcome pairs as a JSON array, kept only with a
//                         PERMIT
//
// An approver or gate checks in a bad shape are left out with a warning, and the event is still
// published. Any other bad value stops it. An empty value counts as not set, because a GitHub
// expression with no value gives "". It POSTs the event with `sf api request rest`, the JSON
// body passed as the --body value with no shell on Linux, as the old inline step did. A file
// path given there is sent as the body text itself, not read. It prints one plain line and
// exits:
//   0  the event was published
//   2  the publish call failed or its answer could not be read
//   4  an argument or a value is wrong, and nothing was sent

const { spawnSync } = require("child_process");

const EXIT = Object.freeze({ OK: 0, READ_FAILED: 2, USAGE: 4 });
const PLAIN = /^[A-Za-z0-9_.@:-]+$/;
const PATTERNS = Object.freeze({
  status: /^(Success|Failure)$/,
  runId: /^\d{1,20}$/,
  runUrl:
    /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d{1,20}$/,
  sha: /^[0-9a-f]{40}$/,
  workflow: /^[a-z][a-z0-9-]{0,39}$/,
  count: /^\d{1,7}$/,
  // An AsyncApexJob Id, 15 or 18 characters, which starts with the 707 key prefix.
  testRunId: /^707[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/,
  // Any number of decimals, because a coverage figure can come back unrounded.
  percent: /^\d{1,3}(\.\d+)?$/,
  permitId: /^[A-Za-z0-9_.:-]{1,100}$/,
  approver: /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/
});

class UsageError extends Error {}
class ReadError extends Error {}

/** Reads the command line. Throws UsageError on anything it does not know. */
function parseArgs(argv, env = process.env) {
  const options = { targetOrg: env.SF_TARGET_ORG || null, apiVersion: "62.0" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--"))
        throw new UsageError(`${arg} needs a value.`);
      index += 1;
      return next;
    };
    if (arg === "--target-org") options.targetOrg = value();
    else if (arg === "--api-version") options.apiVersion = value();
    else throw new UsageError(`Unknown argument ${arg}.`);
  }
  if (!options.targetOrg)
    throw new UsageError("No org: pass --target-org or set SF_TARGET_ORG.");
  if (!PLAIN.test(options.targetOrg))
    throw new UsageError(
      "--target-org may hold only letters, digits and _ . @ : -"
    );
  if (!/^\d{2,3}\.0$/.test(options.apiVersion))
    throw new UsageError("--api-version looks like 62.0.");
  return options;
}

/** A value from the environment, "" read as not set. Checked against its pattern when set. */
function read(env, name, pattern, required = false) {
  const text = (env[name] || "").trim();
  if (!text) {
    if (required) throw new UsageError(`${name} is not set.`);
    return null;
  }
  if (!pattern.test(text))
    throw new UsageError(`${name} has a value of the wrong shape.`);
  return text;
}

/**
 * The event's fields from the environment. Throws UsageError on a missing or bad value, apart
 * from the approver and the gate checks: one of those in a bad shape is left out with a warning,
 * so the event itself is still recorded.
 */
function eventFields(env, now = new Date(), warn = () => {}) {
  const fields = {
    Workflow__c: read(env, "EVENT_WORKFLOW", PATTERNS.workflow) || "deploy",
    Status__c: read(env, "EVENT_STATUS", PATTERNS.status, true),
    Run_Id__c: read(env, "EVENT_RUN_ID", PATTERNS.runId, true),
    Run_Url__c: read(env, "EVENT_RUN_URL", PATTERNS.runUrl, true),
    Commit_Sha__c: read(env, "EVENT_SHA", PATTERNS.sha, true),
    Completed_At__c: now.toISOString().replace(/\.\d{3}Z$/, "Z")
  };
  if (!fields.Run_Url__c.endsWith(`/actions/runs/${fields.Run_Id__c}`))
    throw new UsageError("EVENT_RUN_URL is not the page of EVENT_RUN_ID.");

  const apex = [
    ["Tests_Run__c", read(env, "EVENT_TESTS_RUN", PATTERNS.count)],
    ["Tests_Passed__c", read(env, "EVENT_TESTS_PASSED", PATTERNS.count)],
    ["Org_Coverage__c", read(env, "EVENT_COVERAGE", PATTERNS.percent)]
  ];
  const apexSet = apex.filter(([, value]) => value !== null).length;
  if (apexSet !== 0 && apexSet !== apex.length)
    throw new UsageError(
      "EVENT_TESTS_RUN, EVENT_TESTS_PASSED and EVENT_COVERAGE go together."
    );
  for (const [field, value] of apex)
    if (value !== null) fields[field] = Number(value);

  const jestRun = read(env, "EVENT_JEST_RUN", PATTERNS.count);
  const jestPassed = read(env, "EVENT_JEST_PASSED", PATTERNS.count);
  if ((jestRun === null) !== (jestPassed === null))
    throw new UsageError("EVENT_JEST_RUN and EVENT_JEST_PASSED go together.");
  if (jestRun !== null) {
    fields.Jest_Tests_Run__c = Number(jestRun);
    fields.Jest_Tests_Passed__c = Number(jestPassed);
    const jestCoverage = read(env, "EVENT_JEST_COVERAGE", PATTERNS.percent);
    if (jestCoverage !== null) fields.Jest_Coverage__c = Number(jestCoverage);
  }

  // A run by hand in full or destructive mode has no PERMIT, so it never counts as governed,
  // and an approver or checks without one are dropped, as the old inline step did.
  const permitId = read(env, "EVENT_PERMIT_ID", PATTERNS.permitId);
  if (permitId !== null) {
    fields.Permit_Id__c = permitId;
    const approver = optional(
      () => read(env, "EVENT_APPROVER", PATTERNS.approver),
      warn
    );
    if (approver !== null) fields.Approver__c = approver;
    const checks = optional(() => gateChecks(env.EVENT_GATE_CHECKS), warn);
    if (checks !== null) fields.Gate_Checks__c = checks;
  }
  return fields;
}

/** Reads an extra the event can do without. A bad shape is warned about and read as not set. */
function optional(readValue, warn) {
  try {
    return readValue();
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    warn(`${error.message} It is left out of the event.`);
    return null;
  }
}

/** The gate checks as compact JSON text, or null. They must be an array of objects. */
function gateChecks(text) {
  const trimmed = (text || "").trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new UsageError("EVENT_GATE_CHECKS is not JSON.");
  }
  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (item) => item && typeof item === "object" && !Array.isArray(item)
    )
  )
    throw new UsageError("EVENT_GATE_CHECKS is not a list of checks.");
  return JSON.stringify(parsed);
}

/**
 * Runs sf with plain arguments and no shell. Returns { status, stdout, stderr }. It runs on
 * Linux only, in CI and in the GlassOps container. On Windows sf is a .cmd file that Node runs
 * only through a shell, and the JSON body cannot pass through cmd safely, so it refuses there
 * rather than quote it.
 */
function runSf(args) {
  if (process.platform === "win32")
    throw new ReadError(
      "this script runs on Linux only, because the JSON body cannot pass through cmd safely."
    );
  const result = spawnSync("sf", args, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024
  });
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

/**
 * The JSON in a command's output. sf can print a notice first, so this reads from the first
 * "{" or "[" to the last "}" or "]". The REST answer is an object on success and a list of
 * errors on failure.
 */
function jsonFrom(text, what) {
  const starts = [text.indexOf("{"), text.indexOf("[")].filter((i) => i >= 0);
  const start = starts.length ? Math.min(...starts) : -1;
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0 || end < start) throw new ReadError(`${what} printed no JSON.`);
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ReadError(`${what} printed JSON that does not parse.`);
  }
}

/**
 * Counts the test setup methods in one Apex test run, with one read only query, grouped by
 * outcome. Returns { total, passed }. Throws ReadError when the query fails or the answer is
 * not a list of counts. The run Id is checked against its pattern before it goes into the query.
 */
function countSetupMethods(options, runId, { run = runSf } = {}) {
  if (!PATTERNS.testRunId.test(runId))
    throw new ReadError("the test run Id has the wrong shape.");
  const result = run([
    "data",
    "query",
    "--query",
    `SELECT Outcome, COUNT(Id) n FROM ApexTestResult WHERE AsyncApexJobId = '${runId}' AND IsTestSetup = true GROUP BY Outcome`,
    "--json",
    "--target-org",
    options.targetOrg
  ]);
  const body = jsonFrom(result.stdout, "The setup count query");
  const records = body && body.result && body.result.records;
  if (body.status !== 0 || !Array.isArray(records))
    throw new ReadError(
      "the setup count query did not return a list of counts."
    );
  let total = 0;
  let passed = 0;
  for (const record of records) {
    const count = Number(record && record.n);
    if (!Number.isInteger(count) || count < 0)
      throw new ReadError(
        "the setup count query returned a count that is not a number."
      );
    total += count;
    if (record.Outcome === "Pass") passed += count;
  }
  return { total, passed };
}

/**
 * Takes the test setup methods out of the Apex counts, when the run's Id is known. The query
 * stays read only and is never allowed to stop the event: any failure or answer that does not
 * add up leaves the counts as they came and logs one line saying so. Returns the fields.
 */
function withoutSetupMethods(fields, env, options, deps = {}) {
  const log = deps.log || (() => {});
  const raw = (env.EVENT_TESTS_RUN_ID || "").trim();
  if (raw === "" || fields.Tests_Run__c === undefined) return fields;
  try {
    const runId = read(env, "EVENT_TESTS_RUN_ID", PATTERNS.testRunId);
    const setup = countSetupMethods(options, runId, deps);
    if (
      setup.total >= fields.Tests_Run__c ||
      setup.passed > fields.Tests_Passed__c
    )
      throw new ReadError(
        `${setup.total} setup methods do not fit in a run of ${fields.Tests_Run__c}.`
      );
    log(
      `publish-event: ${setup.total} of the ${fields.Tests_Run__c} results are test setup methods, so the run counts ${fields.Tests_Run__c - setup.total} tests.`
    );
    return {
      ...fields,
      Tests_Run__c: fields.Tests_Run__c - setup.total,
      Tests_Passed__c: fields.Tests_Passed__c - setup.passed
    };
  } catch (error) {
    // Any failure at all, because this query must never stop the event.
    log(
      `publish-event: the test setup methods could not be counted (${error.message}) so the event carries the run total, setup methods included.`
    );
    return fields;
  }
}

/** POSTs the event with its JSON body as the --body value. */
function publish(options, fields, { run = runSf } = {}) {
  const result = run([
    "api",
    "request",
    "rest",
    `/services/data/v${options.apiVersion}/sobjects/Governance_Event__e`,
    "--method",
    "POST",
    "--body",
    JSON.stringify(fields),
    "--target-org",
    options.targetOrg
  ]);
  const body = jsonFrom(result.stdout, "The publish call");
  if (Array.isArray(body)) {
    const first = body[0] || {};
    throw new ReadError(
      `The publish call failed: ${first.message || first.errorCode || "no detail"}`
    );
  }
  if (body.success !== true)
    throw new ReadError(
      `The publish call did not succeed: ${JSON.stringify(body.errors || []).slice(0, 200)}`
    );
  return body.id || "";
}

function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || console.log;
  const env = deps.env || process.env;
  try {
    const options = parseArgs(argv, env);
    const fields = withoutSetupMethods(
      eventFields(env, deps.now, (line) => log(`publish-event: ${line}`)),
      env,
      options,
      { ...deps, log }
    );
    const id = publish(options, fields, deps);
    log(
      `Published a ${fields.Status__c} event for run ${fields.Run_Id__c}${fields.Permit_Id__c ? ` under PERMIT ${fields.Permit_Id__c}` : ""} (${id || "no id returned"}).`
    );
    return EXIT.OK;
  } catch (error) {
    if (error instanceof UsageError) {
      log(`publish-event: ${error.message} Nothing was sent.`);
      return EXIT.USAGE;
    }
    if (error instanceof ReadError) {
      log(`publish-event: ${error.message}`);
      return EXIT.READ_FAILED;
    }
    throw error;
  }
}

// From the command line, one reading of the daily API count follows, logged in as the same
// GlassOps step, so the deploy's summary shows what the Apex tests in production and this event used (SPAP-215).
// It only reports, and the exit code stays this script's own.
if (require.main === module) {
  const code = main();
  require("./api-reading.js")
    .reading(["--label", "Deploy, after the Apex tests and the event"])
    .finally(() => process.exit(code));
}

module.exports = {
  EXIT,
  parseArgs,
  eventFields,
  gateChecks,
  jsonFrom,
  countSetupMethods,
  withoutSetupMethods,
  main
};
