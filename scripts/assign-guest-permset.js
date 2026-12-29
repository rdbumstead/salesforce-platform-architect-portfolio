#!/usr/bin/env node
/* eslint-disable no-console */

// Gives the site's guest user the Portfolio_Guest permission set in a scratch org.
//
//   node scripts/assign-guest-permset.js [--target-org <alias>]
//
//   --target-org <alias>   the org to work in. Default SF_TARGET_ORG, which a GlassOps exec
//                          step sets to its own login
//
// Production's site guest already holds Portfolio_Guest. A new scratch org's guest does not, and
// the guest test classes would each try to assign it while they run in parallel. The pull
// request check runs this once after the deploy and before the tests (the guest pipeline in
// .github/glassops/ci-scratch.yaml), so no test has to.
//
// It refuses any org with no trial expiry date, which every production org is, so it can only
// ever change a scratch org. It asks first whether the guest already holds the permission set,
// so a second run on the same org is a pass. Each sf call
// runs with plain arguments and no shell, on Linux only. It prints one plain line and exits:
//   0  the guest holds the permission set
//   2  a query or the assignment failed
//   4  an argument is wrong or the org is not a scratch org, and nothing was changed

const { spawnSync } = require("child_process");

const EXIT = Object.freeze({ OK: 0, FAILED: 2, USAGE: 4 });
const PLAIN = /^[A-Za-z0-9_.@:-]+$/;
const USER_ID = /^005[A-Za-z0-9]{12,15}$/;
const SITE = "Portfolio1";
const PERMISSION_SET = "Portfolio_Guest";

class UsageError extends Error {}
class AssignError extends Error {}

/** Reads the command line. Throws UsageError on anything it does not know. */
function parseArgs(argv, env = process.env) {
  const options = { targetOrg: env.SF_TARGET_ORG || null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg !== "--target-org")
      throw new UsageError(`Unknown argument ${arg}.`);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--"))
      throw new UsageError(`${arg} needs a value.`);
    index += 1;
    options.targetOrg = next;
  }
  if (!options.targetOrg)
    throw new UsageError("No org: pass --target-org or set SF_TARGET_ORG.");
  if (!PLAIN.test(options.targetOrg))
    throw new UsageError(
      "--target-org may hold only letters, digits and _ . @ : -"
    );
  return options;
}

/**
 * Runs sf with plain arguments and no shell. Returns { status, stdout, stderr }. It runs on
 * Linux only, in CI and in the GlassOps container. On Windows sf is a .cmd file that Node runs
 * only through a shell, and the queries cannot pass through cmd safely.
 */
function runSf(args) {
  if (process.platform === "win32")
    throw new AssignError(
      "this script runs on Linux only, because the queries cannot pass through cmd safely."
    );
  const result = spawnSync("sf", args, {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024
  });
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

/** The JSON object in sf's output. sf can print a notice first. */
function jsonFrom(text, what) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new AssignError(`${what} printed no JSON.`);
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AssignError(`${what} printed JSON that does not parse.`);
  }
}

/** Runs one SOQL query and returns its first record, or an empty object. */
function firstRecord(options, soql, run, what) {
  const body = jsonFrom(
    run([
      "data",
      "query",
      "--target-org",
      options.targetOrg,
      "--query",
      soql,
      "--json"
    ]).stdout,
    what
  );
  if (body.status !== 0 || !body.result)
    throw new AssignError(`${what} failed: ${body.message || "no detail"}`);
  return (body.result.records || [])[0] || {};
}

function assign(options, deps = {}) {
  const run = deps.run || runSf;
  const log = deps.log || console.log;

  const org = firstRecord(
    options,
    "SELECT TrialExpirationDate FROM Organization",
    run,
    "The org query"
  );
  if (!org.TrialExpirationDate)
    throw new UsageError(
      "This org has no trial expiry date, so it is not a scratch org. Nothing was changed."
    );

  const guestId = firstRecord(
    options,
    `SELECT GuestUserId FROM Site WHERE Name = '${SITE}'`,
    run,
    "The site query"
  ).GuestUserId;
  if (!USER_ID.test(String(guestId || "")))
    throw new AssignError(`No guest user found for the ${SITE} site.`);

  const username = firstRecord(
    options,
    `SELECT Username FROM User WHERE Id = '${guestId}'`,
    run,
    "The guest user query"
  ).Username;
  if (!username) throw new AssignError("The guest user has no username.");

  // Asked first, so a rerun on a kept org is a pass and any failure below is a real one.
  const held = firstRecord(
    options,
    `SELECT Id FROM PermissionSetAssignment WHERE AssigneeId = '${guestId}' AND PermissionSet.Name = '${PERMISSION_SET}'`,
    run,
    "The assignment query"
  ).Id;
  if (held) {
    log(
      `assign-guest-permset: the ${SITE} guest already holds ${PERMISSION_SET}.`
    );
    return;
  }

  const body = jsonFrom(
    run([
      "org",
      "assign",
      "permset",
      "--name",
      PERMISSION_SET,
      "--on-behalf-of",
      username,
      "--target-org",
      options.targetOrg,
      "--json"
    ]).stdout,
    "The assignment"
  );
  const result = body.result || {};
  const failure = (result.failures || [])[0];
  if (body.status !== 0 || failure || (result.successes || []).length === 0)
    throw new AssignError(
      `The assignment failed: ${(failure && failure.message) || body.message || "no detail"}`
    );
  log(`assign-guest-permset: the ${SITE} guest now holds ${PERMISSION_SET}.`);
}

function main(argv, deps = {}) {
  const error = deps.error || console.error;
  try {
    assign(parseArgs(argv, deps.env), deps);
    return EXIT.OK;
  } catch (problem) {
    error(`assign-guest-permset: ${problem.message}`);
    return problem instanceof UsageError ? EXIT.USAGE : EXIT.FAILED;
  }
}

module.exports = { EXIT, parseArgs, jsonFrom, main };

if (require.main === module) process.exit(main(process.argv.slice(2)));
