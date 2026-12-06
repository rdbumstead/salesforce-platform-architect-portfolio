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
// published. Any other bad value stops it. An empty value counts as not set, because a GitHub expression with no value gives "". It
// POSTs the event with `sf api request rest`, the body in a file, and prints one plain line.
// It exits:
//   0  the event was published
//   2  the publish call failed or its answer could not be read
//   4  an argument or a value is wrong, and nothing was sent

const fs = require("fs");
const os = require("os");
const path = require("path");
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

/** Runs sf with plain arguments and no shell. Returns { status, stdout, stderr }. */
function runSf(args) {
  const windows = process.platform === "win32";
  // On Windows sf is a .cmd file, which Node runs only through a shell. Every argument here is
  // checked plain or is a temp file path, so double quotes around one with a space are enough.
  const quoted = args.map((arg) =>
    /^[A-Za-z0-9_./\\@:=-]+$/.test(arg) ? arg : `"${arg}"`
  );
  const result = spawnSync(
    windows ? `sf ${quoted.join(" ")}` : "sf",
    windows ? [] : args,
    { encoding: "utf8", shell: windows, maxBuffer: 10 * 1024 * 1024 }
  );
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

/** POSTs the event. The body goes in a temp file, so no shell or quoting ever touches it. */
function publish(options, fields, { run = runSf, writeBody, removeBody } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "governance-event-"));
  const file = path.join(dir, "body.json");
  (writeBody || ((f, text) => fs.writeFileSync(f, text)))(
    file,
    JSON.stringify(fields)
  );
  let result;
  try {
    result = run([
      "api",
      "request",
      "rest",
      `/services/data/v${options.apiVersion}/sobjects/Governance_Event__e`,
      "--method",
      "POST",
      "--body",
      file,
      "--target-org",
      options.targetOrg
    ]);
  } finally {
    (removeBody || ((d) => fs.rmSync(d, { recursive: true, force: true })))(
      dir
    );
  }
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
    const fields = eventFields(env, deps.now, (line) =>
      log(`publish-event: ${line}`)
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

if (require.main === module) process.exit(main());

module.exports = { EXIT, parseArgs, eventFields, gateChecks, jsonFrom, main };
