#!/usr/bin/env node
/* eslint-disable no-console */

// API reading at the end of a job. Reads how many daily API requests the org has left, the same
// way the reserve check does, and says how many the job used since its start reading. It only
// reports. It never stops or fails a job, so it cannot change what the reserve check blocks.
//
//   node scripts/api-reading.js --target-org <alias> [--since <remaining>] [--label <text>]
//   SF_TARGET_ORG=<alias> node scripts/api-reading.js [--since <remaining>]
//   SF_ACCESS_TOKEN=... SF_INSTANCE_URL=... node scripts/api-reading.js [--since <remaining>]
//
//   --target-org <alias>   read the limits through `sf org list limits` for that org. Default
//                          SF_TARGET_ORG, which a GlassOps exec step with a target sets to its
//                          own login
//   --since <remaining>    the count left at the job's start reading. The line then says how
//                          many requests were used since
//   --api-version <v>      the REST version for the token read. Default 62.0
//   --label <text>         a short name for the job, put in front of the line
//
// The read is one GET of the limits resource, which Salesforce counts as one API request.
// DailyApiRequests is a rolling 24 hour count, so requests made a day ago drop out while a job
// runs. The used figure is the job's own requests minus those, and can read low, or below zero
// in a quiet job.
//
// It prints one plain line and always exits 0. When GITHUB_STEP_SUMMARY is set it adds the line
// to the job summary, and when GITHUB_OUTPUT is set it writes remaining, max and used.

const fs = require("fs");
const { spawnSync } = require("child_process");
const {
  ReadError,
  readWithCli,
  readWithToken,
  defaultRun
} = require("./api-reserve.js");

const DEFAULT_API_VERSION = "62.0";
// The sf read may take this long before it is given up, so a reading never holds a job up.
const READ_TIMEOUT_MS = 60 * 1000;

/** Runs sf with a time limit on Linux, where CI runs it, and through the reserve's runner elsewhere. */
function timedRun(file, args) {
  if (process.platform === "win32") return defaultRun(file, args);
  return spawnSync(file, args, {
    encoding: "utf8",
    timeout: READ_TIMEOUT_MS,
    maxBuffer: 10 * 1024 * 1024
  });
}

class UsageError extends Error {}

/** Reads the command line. Throws UsageError on anything it does not know. */
function parseArgs(argv) {
  const options = {
    targetOrg: null,
    since: null,
    apiVersion: DEFAULT_API_VERSION,
    label: ""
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
    else if (arg === "--since") options.since = parseSince(value());
    else if (arg === "--api-version") options.apiVersion = value();
    else if (arg === "--label") options.label = value();
    else throw new UsageError(`Unknown argument ${arg}.`);
  }
  if (!/^\d+\.\d$/.test(options.apiVersion))
    throw new UsageError("--api-version must look like 62.0.");
  return options;
}

/** A whole number of requests, 0 or more. An empty value means no start reading. */
function parseSince(text) {
  if (text === "") return null;
  const number = Number(text);
  if (!Number.isInteger(number) || number < 0)
    throw new UsageError("--since must be a whole number of requests.");
  return number;
}

/** The line and the outputs for a reading, with no I/O. */
function describe(limits, options) {
  const prefix = options.label ? `${options.label}: ` : "";
  const api = limits && limits.api;
  if (!api) {
    return {
      line: `${prefix}API reading not taken: the answer had no DailyApiRequests figure.`
    };
  }
  const outputs = { remaining: api.remaining, max: api.max };
  let line = `${prefix}API reading: ${api.remaining} of ${api.max} left.`;
  if (options.since !== null) {
    const used = options.since - api.remaining;
    outputs.used = used;
    line +=
      used >= 0
        ? ` ${used} used since the start reading of ${options.since}.`
        : ` ${-used} more left than the start reading of ${options.since}, as requests from a day ago dropped out.`;
  }
  return { line, outputs };
}

function writeFiles(env, result, appendFile) {
  if (env.GITHUB_STEP_SUMMARY) {
    appendFile(env.GITHUB_STEP_SUMMARY, `${result.line}\n`);
  }
  if (env.GITHUB_OUTPUT && result.outputs) {
    const lines = Object.entries(result.outputs).map(
      ([name, value]) => `${name}=${value}`
    );
    appendFile(env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  }
}

/**
 * The whole run. Every seam is injectable so the tests need no network and no sf.
 * @returns {Promise<number>} always 0
 */
async function main(argv, deps = {}) {
  const env = deps.env || process.env;
  const log = deps.log || console.log;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const run = deps.run || timedRun;
  const appendFile = deps.appendFile || fs.appendFileSync;

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    log(`API reading not taken: ${error.message}`);
    return 0;
  }
  const prefix = options.label ? `${options.label}: ` : "";

  let result;
  try {
    const targetOrg = options.targetOrg || env.SF_TARGET_ORG;
    let limits;
    if (targetOrg) {
      limits = readWithCli({ targetOrg, run });
    } else if (env.SF_ACCESS_TOKEN && env.SF_INSTANCE_URL) {
      limits = await readWithToken({
        token: env.SF_ACCESS_TOKEN,
        instanceUrl: env.SF_INSTANCE_URL,
        apiVersion: options.apiVersion,
        fetchImpl
      });
    } else {
      result = {
        line: `${prefix}API reading not taken: give --target-org, or set SF_ACCESS_TOKEN and SF_INSTANCE_URL.`
      };
    }
    if (!result) result = describe(limits, options);
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;
    result = { line: `${prefix}API reading not taken: ${error.message}.` };
  }
  log(result.line);
  writeFiles(env, result, appendFile);
  return 0;
}

/**
 * A reading another script takes at its end. It never throws, so the caller keeps its own exit
 * code whatever happens here.
 */
async function reading(argv, deps = {}) {
  try {
    await main(argv, deps);
  } catch (error) {
    (deps.log || console.log)(`API reading not taken: ${error.message}`);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    () => {
      process.exitCode = 0;
    },
    (error) => {
      console.log(`API reading not taken: ${error.message}`);
      process.exitCode = 0;
    }
  );
}

module.exports = {
  UsageError,
  READ_TIMEOUT_MS,
  parseArgs,
  parseSince,
  describe,
  main,
  reading
};
