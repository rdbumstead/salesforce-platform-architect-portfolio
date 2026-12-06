#!/usr/bin/env node
/* eslint-disable no-console */

// Refreshes the docs cache or the code cache in an org and checks that every configured file
// was read fresh from GitHub.
//
//   node scripts/refresh-cache.js --kind docs|code [--target-org <alias>]
//
//   --kind <docs|code>     docs refreshes what the docs page lists, code what View source shows
//   --target-org <alias>   the org to refresh. Default SF_TARGET_ORG, which a GlassOps
//                          operation sets to its own login
//
// The production deploy runs it as the refresh-docs-cache and refresh-code-cache operations in
// prod.yaml, after a push to main that changes docs/ or packages/. It runs the matching Apex
// script (scripts/refresh-<kind>-cache.apex), which queues one SourceCacheRefreshJob and prints
// its Id, waits for that job to finish, and then counts the cache rows read with status 200
// since it started against the files configured in Source_File__mdt.
//
// REFRESH_CACHE_REHEARSAL=1 is for the scratch org rehearsal in pr.yml. A scratch org has no
// GitHub token, so its job finishes with every read failed, and its admin has no access to the
// cache fields. A rehearsal runs the script and waits for the job, reads the expected count,
// and stops there without reading the fresh count. A rehearsal is refused on an org with no
// trial expiry date, which production never has, so the switch cannot weaken a production run.
//
// Each sf call runs with plain arguments and no shell, on Linux only. It prints plain lines and
// exits:
//   0  every file was read fresh, or a rehearsal ran the job to the end
//   2  the Apex script, the job, a query or the fresh count failed
//   4  an argument is wrong, and nothing was run

const { spawnSync } = require("child_process");

const EXIT = Object.freeze({ OK: 0, FAILED: 2, USAGE: 4 });
const PLAIN = /^[A-Za-z0-9_.@:-]+$/;
const KINDS = Object.freeze(["docs", "code"]);
const JOB_LINE =
  /USER_DEBUG\|\[\d+\]\|ERROR\|REFRESH_JOB_ID=([A-Za-z0-9]{15,18})/;
const POLLS = 30;
const POLL_MS = 10 * 1000;

class UsageError extends Error {}
class RefreshError extends Error {}

/** Reads the command line. Throws UsageError on anything it does not know. */
function parseArgs(argv, env = process.env) {
  const options = {
    kind: null,
    targetOrg: env.SF_TARGET_ORG || null,
    rehearsal: (env.REFRESH_CACHE_REHEARSAL || "").trim() === "1"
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
    if (arg === "--kind") options.kind = value();
    else if (arg === "--target-org") options.targetOrg = value();
    else throw new UsageError(`Unknown argument ${arg}.`);
  }
  if (!KINDS.includes(options.kind))
    throw new UsageError("--kind is docs or code.");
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
    throw new RefreshError(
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

/** Waits without a timer loop, so the process stays a plain synchronous script. */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The JSON object in sf's output. sf can print a notice first. */
function jsonFrom(text, what) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new RefreshError(`${what} printed no JSON.`);
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new RefreshError(`${what} printed JSON that does not parse.`);
  }
}

/** Runs one SOQL query and returns its result. */
function query(options, soql, run, what) {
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
    throw new RefreshError(`${what} failed: ${body.message || "no detail"}`);
  return body.result;
}

/** Runs the kind's Apex script and returns the Id of the job it queued. */
function queueJob(options, run) {
  const body = jsonFrom(
    run([
      "apex",
      "run",
      "--target-org",
      options.targetOrg,
      "--file",
      `scripts/refresh-${options.kind}-cache.apex`,
      "--json"
    ]).stdout,
    "The refresh script"
  );
  const result = body.result || {};
  if (result.success !== true)
    throw new RefreshError(
      `The refresh script failed: ${result.exceptionMessage || result.compileProblem || body.message || "no detail"}`
    );
  const match = String(result.logs || "").match(JOB_LINE);
  if (!match) throw new RefreshError("The refresh script printed no job Id.");
  return match[1];
}

/** Waits for the job to end. Returns its last status, empty when it was never read. */
function waitForJob(options, jobId, run, wait) {
  let status = "";
  for (let poll = 0; poll < POLLS; poll += 1) {
    wait(POLL_MS);
    const result = query(
      options,
      `SELECT Status FROM AsyncApexJob WHERE Id = '${jobId}'`,
      run,
      "The job query"
    );
    status = ((result.records || [])[0] || {}).Status || "";
    if (["Completed", "Failed", "Aborted"].includes(status)) break;
  }
  return status;
}

/** How many files the kind should have. */
function expectedCount(options, run) {
  let expected;
  if (options.kind === "docs") {
    expected = query(
      options,
      "SELECT Id FROM Source_File__mdt WHERE Source_Key__c = 'docs'",
      run,
      "The docs file query"
    ).totalSize;
  } else {
    // Several source keys can name one file, so the code count is of distinct paths.
    const records = query(
      options,
      "SELECT Path__c FROM Source_File__mdt WHERE Source_Key__c != 'docs'",
      run,
      "The code file query"
    ).records;
    expected = new Set(
      (records || []).map((record) => String(record.Path__c || "").trim())
    ).size;
  }
  return expected;
}

/** How many of the kind's files were read with status 200 since started. */
function freshCount(options, started, run) {
  const scope =
    options.kind === "docs"
      ? "Path__c LIKE 'docs/%'"
      : "(NOT Path__c LIKE 'docs/%')";
  return query(
    options,
    `SELECT COUNT() FROM Source_Cache__c WHERE ${scope} AND (NOT Path__c LIKE '%#part-%') AND Last_Status__c = '200' AND Checked_At__c >= ${started}`,
    run,
    "The fresh row count"
  ).totalSize;
}

/** Refuses a rehearsal on an org with no trial expiry date, which every production org is. */
function checkRehearsalOrg(options, run) {
  const record =
    (query(
      options,
      "SELECT TrialExpirationDate FROM Organization",
      run,
      "The org query"
    ).records || [])[0] || {};
  if (!record.TrialExpirationDate)
    throw new UsageError(
      "REFRESH_CACHE_REHEARSAL is set, but this org has no trial expiry date, so it is not a scratch org."
    );
}

function refresh(options, deps = {}) {
  const run = deps.run || runSf;
  const wait = deps.sleep || sleep;
  const log = deps.log || console.log;
  const now = deps.now || (() => new Date());

  if (options.rehearsal) checkRehearsalOrg(options, run);
  const started = now()
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
  const jobId = queueJob(options, run);
  log(`refresh-cache: queued job ${jobId} for the ${options.kind} cache.`);

  const status = waitForJob(options, jobId, run, wait);
  log(`refresh-cache: job status ${status || "unknown"}.`);
  if (status !== "Completed")
    throw new RefreshError("The refresh job did not complete.");

  const expected = expectedCount(options, run);
  // A scratch org has no GitHub token, so every read fails there, and its admin has no access
  // to the cache fields, so the fresh count cannot even be read. A rehearsal stops here.
  if (options.rehearsal) {
    log(
      `refresh-cache: a rehearsal, ${expected} ${options.kind} files configured. A scratch org has no GitHub token, so the fresh count is not read.`
    );
    return;
  }
  const fresh = freshCount(options, started, run);
  log(
    `refresh-cache: ${options.kind} files read with status 200 since ${started}: ${fresh} of ${expected}.`
  );
  if (fresh === expected) return;
  throw new RefreshError(
    `Not every ${options.kind} file was refreshed. The circuit breaker may be open or GitHub may have failed. The cache keeps its last good content.`
  );
}

function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || console.log;
  const env = deps.env || process.env;
  try {
    const options = parseArgs(argv, env);
    refresh(options, { ...deps, log });
    return EXIT.OK;
  } catch (error) {
    if (error instanceof UsageError) {
      log(`refresh-cache: ${error.message} Nothing was run.`);
      return EXIT.USAGE;
    }
    if (error instanceof RefreshError) {
      log(`refresh-cache: ${error.message}`);
      return EXIT.FAILED;
    }
    throw error;
  }
}

if (require.main === module) process.exit(main());

module.exports = { EXIT, parseArgs, jsonFrom, main };
