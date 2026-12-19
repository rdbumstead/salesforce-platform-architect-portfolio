#!/usr/bin/env node
/* eslint-disable no-console */

// Publishes the Experience Cloud site and waits until the publish job ends.
//
//   node scripts/publish-site.js [--target-org <alias>] [--name Portfolio] [--api-version 65.0]
//                                [--timeout 300] [--interval 10]
//
//   --target-org <alias>   the org to publish. Default SF_TARGET_ORG, which a GlassOps exec step
//                          with a target sets to its own login
//   --name <site>          the site's Network name. Default Portfolio
//   --api-version <v>      the REST version for the publish call. Default 65.0
//   --timeout <seconds>    how long to wait for the publish job. Default 300
//   --interval <seconds>   how long to wait between reads of the job. Default 10
//
// It finds the site's Network Id, POSTs to the Connect publish resource with
// `sf api request rest`, and reads the BackgroundOperation the answer names until it is
// Complete. The production deploy runs it as a GlassOps exec step under the deploy's PERMIT,
// and the GlassOps image has no community plugin, so it does not use `sf community publish`.
//
// It prints one plain line per step and exits:
//   0  the publish job ended Complete
//   1  the publish job ended Error, Failed or Canceled, or did not end in time
//   2  the site, the publish call or the job could not be read
//   4  the arguments are wrong

const { spawnSync } = require("child_process");

const EXIT = Object.freeze({ OK: 0, FAILED: 1, READ_FAILED: 2, USAGE: 4 });
const DONE_BAD = new Set(["Error", "Failed", "Canceled"]);
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const PLAIN = /^[A-Za-z0-9_.@:-]+$/;

class UsageError extends Error {}
class ReadError extends Error {}

/** Reads the command line. Throws UsageError on anything it does not know. */
function parseArgs(argv, env = process.env) {
  const options = {
    targetOrg: env.SF_TARGET_ORG || null,
    name: "Portfolio",
    apiVersion: "65.0",
    timeout: 300,
    interval: 10
  };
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
    else if (arg === "--name") options.name = value();
    else if (arg === "--api-version") options.apiVersion = value();
    else if (arg === "--timeout") options.timeout = seconds(arg, value());
    else if (arg === "--interval") options.interval = seconds(arg, value());
    else throw new UsageError(`Unknown argument ${arg}.`);
  }
  if (!options.targetOrg)
    throw new UsageError("No org: pass --target-org or set SF_TARGET_ORG.");
  // These go into a SOQL string, a URL and a command line, so only plain characters pass.
  for (const [flag, text] of [
    ["--target-org", options.targetOrg],
    ["--name", options.name]
  ]) {
    if (!PLAIN.test(text))
      throw new UsageError(
        `${flag} may hold only letters, digits and _ . @ : -`
      );
  }
  if (!/^\d{2,3}\.0$/.test(options.apiVersion))
    throw new UsageError("--api-version looks like 65.0.");
  return options;
}

function seconds(flag, text) {
  const number = Number(text);
  if (!Number.isInteger(number) || number < 0)
    throw new UsageError(`${flag} needs a whole number of seconds.`);
  return number;
}

/** Runs sf with plain arguments and no shell. Returns { status, stdout, stderr }. */
function runSf(args) {
  const windows = process.platform === "win32";
  // On Windows sf is a .cmd file, which Node runs only through a shell. Every argument here is
  // checked plain or built from checked parts and never holds a double quote, so wrapping one
  // that has a space or a brace in double quotes is enough for cmd. CI runs on Linux, no shell.
  const quoted = args.map((arg) =>
    /^[A-Za-z0-9_./@:=-]+$/.test(arg) ? arg : `"${arg}"`
  );
  const result = spawnSync(
    windows ? `sf ${quoted.join(" ")}` : "sf",
    windows ? [] : args,
    {
      encoding: "utf8",
      shell: windows,
      maxBuffer: 10 * 1024 * 1024
    }
  );
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

/**
 * The JSON object in a command's output. sf can print a notice before it, such as a beta
 * warning, so this reads from the first "{" to the last "}".
 */
function jsonFrom(text, what) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new ReadError(`${what} printed no JSON.`);
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ReadError(`${what} printed JSON that does not parse.`);
  }
}

function query(run, targetOrg, soql, what) {
  const result = run([
    "data",
    "query",
    "--query",
    soql,
    "--target-org",
    targetOrg,
    "--json"
  ]);
  const body = jsonFrom(result.stdout, what);
  if (body.status !== 0 || !body.result)
    throw new ReadError(`${what} failed: ${body.message || "no result"}`);
  return body.result.records || [];
}

function networkId(run, options) {
  const records = query(
    run,
    options.targetOrg,
    `SELECT Id FROM Network WHERE Name = '${options.name}'`,
    "The site lookup"
  );
  const id = records[0] && records[0].Id;
  if (!id || !SALESFORCE_ID.test(id))
    throw new ReadError(`No site named ${options.name} in the org.`);
  return id;
}

function startPublish(run, options, id) {
  const url = `/services/data/v${options.apiVersion}/connect/communities/${id}/publish`;
  const result = run([
    "api",
    "request",
    "rest",
    url,
    "--method",
    "POST",
    "--body",
    "{}",
    "--target-org",
    options.targetOrg
  ]);
  const body = jsonFrom(result.stdout, "The publish call");
  // The Connect API answers an error as an array or an object with errorCode and message.
  if (body.errorCode)
    throw new ReadError(
      `The publish call failed: ${body.message || body.errorCode}`
    );
  const job = body.jobId;
  if (!job || !SALESFORCE_ID.test(job))
    throw new ReadError("The publish call returned no job id.");
  return job;
}

function jobStatus(run, options, job) {
  const records = query(
    run,
    options.targetOrg,
    `SELECT Status FROM BackgroundOperation WHERE Id = '${job}'`,
    "The publish job read"
  );
  return (records[0] && records[0].Status) || "";
}

function sleep(secondsToWait) {
  Atomics.wait(
    new Int32Array(new SharedArrayBuffer(4)),
    0,
    0,
    secondsToWait * 1000
  );
}

/** Publishes and waits. Returns an exit code. The runner and the clock can be swapped in tests. */
function publish(
  options,
  { run = runSf, wait = sleep, log = console.log } = {}
) {
  const id = networkId(run, options);
  const job = startPublish(run, options, id);
  log(`Publish job ${job} for site ${options.name} (${id})`);
  const tries = Math.max(
    1,
    Math.floor(options.timeout / Math.max(1, options.interval))
  );
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    const status = jobStatus(run, options, job);
    log(`Publish status: ${status || "unknown"}`);
    if (status === "Complete") return EXIT.OK;
    if (DONE_BAD.has(status)) {
      log(`The publish ended ${status}.`);
      return EXIT.FAILED;
    }
    if (attempt < tries) wait(options.interval);
  }
  log(`The publish did not finish within ${options.timeout} seconds.`);
  return EXIT.FAILED;
}

function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || console.log;
  try {
    return publish(parseArgs(argv, deps.env || process.env), deps);
  } catch (error) {
    if (error instanceof UsageError) {
      log(`publish-site: ${error.message}`);
      return EXIT.USAGE;
    }
    if (error instanceof ReadError) {
      log(`publish-site: ${error.message}`);
      return EXIT.READ_FAILED;
    }
    throw error;
  }
}

// From the command line, one reading of the daily API count follows, logged in as the same
// GlassOps step, so the deploy's summary shows what the deploy, the drawings and the publish used (SPAP-215).
// It only reports, and the exit code stays this script's own.
if (require.main === module) {
  const code = main();
  require("./api-reading.js")
    .reading(["--label", "Deploy, after the site publish"])
    .finally(() => process.exit(code));
}

module.exports = { EXIT, parseArgs, jsonFrom, publish, main };
