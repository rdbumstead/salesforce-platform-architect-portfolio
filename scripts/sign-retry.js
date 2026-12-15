#!/usr/bin/env node
/* eslint-disable no-console */

// Runs one GlassOps gate call. When the call fails only because it could not sign the PERMIT
// (the Sigstore log or the signing service did not answer), it waits and tries the same call
// again, for about an hour in all, and fails closed when the wait runs out.
//
//   node scripts/sign-retry.js --label <name> --gate-json <file> [--permit <file>]
//        [--total 3600] [--gaps 30,60,120,240,480,600] [--evidence-dir <dir>]
//        [--after-deploy] -- <command> [arguments...]
//
//   --label <name>         what is being signed, for the log lines and the saved files
//   --gate-json <file>     the gate result file the command writes, read to tell a signing
//                          failure from a deny or any other error
//   --permit <file>        the PERMIT file a good gate writes. When given, a command that exits 0
//                          without writing a fresh one still fails
//   --total <seconds>      how long to keep trying, counted from the first try. Default 3600
//   --gaps <list>          seconds to wait before each next try, growing. The last one repeats.
//                          Default 30,60,120,240,480,600
//   --evidence-dir <dir>   where each failed try is saved. Default $RUNNER_TEMP/signing-tries,
//                          else ./signing-tries
//   --after-deploy         the call site runs after the deploy job, so production may already have
//                          changed. When the wait runs out the alert says the live site may be
//                          behind Salesforce and which job to rerun, and it does not say that
//                          nothing was changed. A call with no flag keeps the "nothing was
//                          changed" wording, so use the flag at every step that runs after a deploy
//
// What counts as a signing failure: the command exited 2 and its gate result has a permit
// check that ended in error with a sign message, or, when that file is missing or stale, the
// command output names cosign, Rekor or Fulcio. Nothing else is tried again. A deny (exit 1),
// a guard or login error, or any other failure ends at once with the command's own exit code.
//
// On each failed try it saves one JSON file with the exit code, the full permit message, the
// end of the command output and the answer (status and body) of three read only checks of the
// Sigstore services made from this runner, because the gate itself keeps only the last line
// cosign printed. It never sends a token, a key or an environment value in those checks.
//
// Exit codes:
//   0  the command passed (and wrote a fresh PERMIT when --permit was given)
//   2  the wait ran out, or the command passed but left no fresh PERMIT. Without
//      --after-deploy nothing was changed in production, and with it the live site may be behind
//   N the command's own exit code, when the failure was not a signing failure
//   4  the arguments are wrong
// This script never turns a failure into a pass, so a caller that stops on a non zero exit
// stays closed.

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const EXIT = Object.freeze({ OK: 0, GAVE_UP: 2, USAGE: 4 });
const DEFAULT_TOTAL_SECONDS = 3600;
const DEFAULT_GAPS = Object.freeze([30, 60, 120, 240, 480, 600]);
const OUTPUT_KEPT = 64 * 1024;
const OUTPUT_SAVED = 4000;
const BODY_SAVED = 1500;
const PROBE_TIMEOUT_MS = 15000;
const SIGNING_TEXT =
  /cosign|rekor\.sigstore\.dev|fulcio\.sigstore\.dev|sigstore/i;
const SECRET_NAMES = [
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_URL",
  "GITHUB_TOKEN",
  "GLASSOPS_PERMIT_KEY",
  "SFDX_JWT_KEY"
];

const PROBES = Object.freeze([
  {
    name: "rekor log info",
    method: "GET",
    url: "https://rekor.sigstore.dev/api/v1/log"
  },
  {
    // An empty entry is refused with 422 when the write path is up, so 422 means "answers".
    name: "rekor entry write",
    method: "POST",
    url: "https://rekor.sigstore.dev/api/v1/log/entries",
    body: "{}"
  },
  {
    name: "fulcio configuration",
    method: "GET",
    url: "https://fulcio.sigstore.dev/api/v2/configuration"
  }
]);

class UsageError extends Error {}

/** Reads the command line. Everything after a lone -- is the command. Throws UsageError. */
function parseArgs(argv, env = process.env) {
  const options = {
    label: null,
    gateJson: null,
    permit: null,
    total: DEFAULT_TOTAL_SECONDS,
    gaps: [...DEFAULT_GAPS],
    evidenceDir: path.join(env.RUNNER_TEMP || process.cwd(), "signing-tries"),
    afterDeploy: false,
    command: []
  };
  const split = argv.indexOf("--");
  if (split < 0 || split === argv.length - 1) {
    throw new UsageError("Give the command after a lone --.");
  }
  options.command = argv.slice(split + 1);
  const head = argv.slice(0, split);
  for (let index = 0; index < head.length; index += 2) {
    const flag = head[index];
    if (flag === "--after-deploy") {
      // The one flag with no value, so the next token is the next flag.
      options.afterDeploy = true;
      index -= 1;
      continue;
    }
    const value = head[index + 1];
    if (value === undefined) throw new UsageError(`${flag} needs a value.`);
    if (flag === "--label") options.label = value;
    else if (flag === "--gate-json") options.gateJson = value;
    else if (flag === "--permit") options.permit = value;
    else if (flag === "--evidence-dir") options.evidenceDir = value;
    else if (flag === "--total") options.total = Number(value);
    else if (flag === "--gaps") options.gaps = value.split(",").map(Number);
    else throw new UsageError(`Unknown option ${flag}.`);
  }
  if (!options.label || !/^[A-Za-z0-9_.-]+$/.test(options.label)) {
    throw new UsageError("--label is required and must be plain.");
  }
  if (!options.gateJson) throw new UsageError("--gate-json is required.");
  if (!Number.isFinite(options.total) || options.total < 0) {
    throw new UsageError("--total must be a number of seconds.");
  }
  if (
    options.gaps.length === 0 ||
    options.gaps.some((gap) => !Number.isFinite(gap) || gap < 0)
  ) {
    throw new UsageError("--gaps must be a comma list of seconds.");
  }
  return options;
}

/** The seconds to wait after failed try number `tryNumber` (1 based). The last gap repeats. */
function gapAfter(tryNumber, gaps) {
  return gaps[Math.min(tryNumber - 1, gaps.length - 1)];
}

/** Reads a gate result file, or null when it is missing, stale or not JSON. */
function readGateResult(file, notBefore) {
  try {
    if (fs.statSync(file).mtimeMs < notBefore) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return null;
  }
}

/** The permit check of a gate result, as { status, detail }, or null. */
function permitCheck(result) {
  const checks = result && Array.isArray(result.checks) ? result.checks : [];
  const found = checks.find(
    (check) => check && (check.name === "permit" || check.rule === "permit")
  );
  if (!found) return null;
  return {
    status: String(found.status || found.outcome || ""),
    detail: String(found.detail || found.message || "")
  };
}

/**
 * True when a failed try was only a signing failure. Only exit 2 can be one. The gate result
 * decides when it is fresh, and the command output decides when it is not.
 */
function isSigningFailure(exitCode, gateResult, output) {
  if (exitCode !== 2) return false;
  const check = permitCheck(gateResult);
  if (check) {
    return check.status === "error" && /sign/i.test(check.detail);
  }
  return SIGNING_TEXT.test(output || "");
}

/** Replaces the value of each secret variable with *** and cuts the text to its last `limit`. */
function redact(text, env, limit = OUTPUT_SAVED) {
  let out = String(text || "");
  for (const name of SECRET_NAMES) {
    const value = env[name];
    if (value && value.length >= 8) out = out.split(value).join("***");
  }
  return out.length > limit ? out.slice(-limit) : out;
}

/** One read only check of a Sigstore service. Never throws. */
async function probeOne(probe, fetchImpl = fetch) {
  const started = Date.now();
  try {
    const response = await fetchImpl(probe.url, {
      method: probe.method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      ...(probe.body ? { body: probe.body } : {}),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
    });
    const text = await response.text();
    return {
      name: probe.name,
      method: probe.method,
      url: probe.url,
      status: response.status,
      ms: Date.now() - started,
      body: text.slice(0, BODY_SAVED)
    };
  } catch (error) {
    return {
      name: probe.name,
      method: probe.method,
      url: probe.url,
      status: 0,
      ms: Date.now() - started,
      error: String((error && error.message) || error)
    };
  }
}

async function probeAll(fetchImpl) {
  return Promise.all(PROBES.map((probe) => probeOne(probe, fetchImpl)));
}

/** Runs the command once, copying its output through as it arrives. */
function runOnce(command, env, io = process) {
  return new Promise((resolve) => {
    const startedReal = Date.now();
    let kept = "";
    const keep = (chunk) => {
      kept = (kept + chunk).slice(-OUTPUT_KEPT);
    };
    const child = spawn(command[0], command.slice(1), {
      env,
      stdio: ["inherit", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => {
      io.stdout.write(chunk);
      keep(chunk.toString());
    });
    child.stderr.on("data", (chunk) => {
      io.stderr.write(chunk);
      keep(chunk.toString());
    });
    child.on("error", (error) => {
      keep(String(error.message));
      resolve({ code: 127, output: kept, startedReal });
    });
    child.on("close", (code, signal) => {
      resolve({
        code: code === null ? 128 : code,
        signal,
        output: kept,
        startedReal
      });
    });
  });
}

function statusLine(probes) {
  return probes
    .map((probe) => `${probe.name} ${probe.status || "no answer"}`)
    .join(", ");
}

/**
 * What to say about production when the wait runs out. Before a deploy nothing was changed.
 * After a deploy Salesforce may already have the new deploy, so the live site may be behind it
 * until the job is run again. `env.GITHUB_JOB` names the job to rerun when GitHub sets it.
 */
function productionSentence(options, env = process.env) {
  if (!options.afterDeploy) return "Nothing was changed in production.";
  const job = env.GITHUB_JOB ? `the job ${env.GITHUB_JOB}` : "this job";
  return `This step runs after the deploy, so Salesforce may already have the new deploy and the live site may be behind Salesforce. Rerun ${job} (Re-run failed jobs on this run) once signing is back, so the live site catches up.`;
}

function appendSummary(env, markdown) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  try {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  } catch (error) {
    // The summary is a convenience. The annotations and saved files still carry the news.
  }
}

/**
 * The whole loop. `deps` lets a test supply the clock, the sleep, the command runner and the
 * network checks. Returns the exit code.
 */
async function main(argv, env = process.env, deps = {}) {
  const run = deps.runOnce || ((command) => runOnce(command, env, deps.io));
  const probe = deps.probeAll || (() => probeAll());
  const sleep =
    deps.sleep || ((ms) => new Promise((done) => setTimeout(done, ms)));
  const now = deps.now || (() => Date.now());
  let options;
  try {
    options = parseArgs(argv, env);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`::error::${error.message}`);
    return EXIT.USAGE;
  }

  fs.mkdirSync(options.evidenceDir, { recursive: true });
  const first = now();
  const history = [];
  let tryNumber = 0;
  for (;;) {
    tryNumber += 1;
    const result = await run(options.command);
    const gateResult = readGateResult(
      options.gateJson,
      result.startedReal - 2000
    );

    if (result.code === 0) {
      if (
        options.permit &&
        !readFresh(options.permit, result.startedReal - 2000)
      ) {
        console.error(
          `::error title=No fresh PERMIT for ${options.label}::The command exited 0 but wrote no new PERMIT at ${options.permit}, so this stays closed.`
        );
        return EXIT.GAVE_UP;
      }
      if (tryNumber > 1) {
        console.log(
          `Signing for ${options.label} worked on try ${tryNumber}, ${Math.round((now() - first) / 1000)} s after the first.`
        );
      }
      return EXIT.OK;
    }

    if (!isSigningFailure(result.code, gateResult, result.output)) {
      return result.code;
    }

    const elapsed = Math.round((now() - first) / 1000);
    const probes = await probe();
    const check = permitCheck(gateResult);
    const record = {
      label: options.label,
      try: tryNumber,
      secondsSinceFirstTry: elapsed,
      exit: result.code,
      permitMessage: redact(check ? check.detail : "", env, 8000),
      outputEnd: redact(result.output, env),
      probes
    };
    history.push({ try: tryNumber, elapsed, probes });
    fs.writeFileSync(
      path.join(options.evidenceDir, `${options.label}-try-${tryNumber}.json`),
      `${JSON.stringify(record, null, 2)}\n`
    );

    const remaining = options.total - (now() - first) / 1000;
    if (remaining <= 0) {
      const minutes = Math.round(elapsed / 60);
      const last = statusLine(probes);
      const production = productionSentence(options, env);
      console.error(
        `::error title=Signing is down for ${options.label}::The PERMIT for ${options.label} could not be signed after ${tryNumber} tries over ${minutes} minutes. ${production} Last check from this runner: ${last}. The full answers are in the signing-tries files.`
      );
      appendSummary(
        env,
        [
          `## Signing is down for ${options.label}`,
          "",
          `The PERMIT could not be signed after ${tryNumber} tries over ${minutes} minutes, so the run stopped. ${production}`,
          "",
          "| Try | Seconds in | Checks from this runner |",
          "| --- | --- | --- |",
          ...history.map(
            (entry) =>
              `| ${entry.try} | ${entry.elapsed} | ${statusLine(entry.probes)} |`
          )
        ].join("\n")
      );
      return EXIT.GAVE_UP;
    }

    const wait = Math.min(gapAfter(tryNumber, options.gaps), remaining);
    console.warn(
      `::warning title=Signing try ${tryNumber} failed for ${options.label}::Exit ${result.code}. Checks from this runner: ${statusLine(probes)}. Waiting ${Math.round(wait)} s, then trying again.`
    );
    await sleep(wait * 1000);
  }
}

function readFresh(file, notBefore) {
  try {
    const stat = fs.statSync(file);
    return stat.size > 0 && stat.mtimeMs >= notBefore;
  } catch (error) {
    return false;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`::error::sign-retry failed: ${error && error.stack}`);
      process.exit(EXIT.GAVE_UP);
    }
  );
}

module.exports = {
  EXIT,
  DEFAULT_GAPS,
  DEFAULT_TOTAL_SECONDS,
  PROBES,
  parseArgs,
  gapAfter,
  permitCheck,
  isSigningFailure,
  productionSentence,
  redact,
  probeOne,
  main
};
