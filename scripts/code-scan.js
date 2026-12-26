#!/usr/bin/env node
/* eslint-disable no-console */

// Runs the Salesforce Code Analyzer for a pull request, the way the production gate does.
//
//   GLASSOPS_ANALYZER_IMAGE=<image@digest> node scripts/code-scan.js
//
// It runs `glassops analyze` in the glassops-analyzer image with prod.yaml, so the rules, the
// rule file, the folder and the severity that fails are the production gate's own and cannot
// drift from them. The container gets no secret and signs in to nothing. analyze exits 0
// whatever it found and leaves the decision to the reader of its counts. In production that is
// the gate, and here it is this script. A scan that did not finish is never read as a clean one.
//
// It needs Docker. On a machine without it, npm run scan runs the same rules through a local sf.
//
// Exit codes:
//   0  the scan finished and found nothing at the severity prod.yaml stops at, or worse
//   1  the scan finished and found something, listed one per line
//   2  the scan did not finish, or its result could not be read
//   4  GLASSOPS_ANALYZER_IMAGE is missing or is not pinned by digest

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const yaml = require("js-yaml");

const ROOT = path.resolve(__dirname, "..");
const CONFIG = ".github/glassops/prod.yaml";
const RESULT = ".glassops/results/analyze.json";
const FINDINGS = ".glassops/analyze/code-analyzer.json";
const EXIT = Object.freeze({ OK: 0, FOUND: 1, UNFINISHED: 2, USAGE: 4 });
const PINNED = /^[a-z0-9./-]+:[A-Za-z0-9_.-]+@sha256:[0-9a-f]{64}$/;
const MOST_LINES = 100;

/** The severity the production gate stops at, 1 (Critical) to 5. Throws when it is not set. */
function severityLimit(config) {
  const limit = config?.policy?.rules?.analyzer_max_severity;
  if (!Number.isInteger(limit) || limit < 1 || limit > 5)
    throw new Error(`${CONFIG} sets no policy.rules.analyzer_max_severity.`);
  if (config.analyze?.enabled !== true)
    throw new Error(`${CONFIG} does not turn analyze on.`);
  return limit;
}

/** The docker arguments. The same call deploy.yml makes before its gate. */
function dockerArgs(image, root = ROOT) {
  return [
    "run",
    "--rm",
    "-v",
    `${root}:/work`,
    "-w",
    "/work",
    image,
    "analyze",
    "--config",
    CONFIG,
    "--ci",
    "local"
  ];
}

/**
 * Reads the counts in the analyze result. Returns { finished, counts, reason }. Only a pass with
 * all five counts is a finished scan, so a skipped or partial one can never look clean.
 */
function readCounts(result) {
  if (!result || result.status !== "pass") {
    const detail = (result?.checks || [])
      .map((check) => check.detail)
      .filter(Boolean)
      .join(" ");
    return {
      finished: false,
      reason:
        `analyze ended with status ${result?.status || "none"}. ${detail}`.trim()
    };
  }
  const counts = [1, 2, 3, 4, 5].map((n) => result.facts?.[`analyze.sev${n}`]);
  if (!counts.every((count) => Number.isInteger(count) && count >= 0))
    return { finished: false, reason: "the result has no violation counts." };
  return { finished: true, counts };
}

/** One line for each finding at the limit or worse: the severity, where it is, the rule, why. */
function findingLines(output, limit) {
  return (output?.violations || [])
    .filter((violation) => violation.severity <= limit)
    .map((violation) => {
      const at = violation.locations?.[violation.primaryLocationIndex || 0];
      const where = at?.file ? `${at.file}:${at.startLine || 1}` : "no file";
      const why = String(violation.message || "").replace(/\s+/g, " ");
      return `  severity ${violation.severity}  ${where}  ${violation.engine}/${violation.rule}  ${why}`;
    });
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function main(deps = {}) {
  const root = deps.root || ROOT;
  const env = deps.env || process.env;
  const log = deps.log || console.log;
  const run =
    deps.run ||
    ((command, args) => spawnSync(command, args, { stdio: "inherit" }));

  const image = env.GLASSOPS_ANALYZER_IMAGE || "";
  if (!PINNED.test(image)) {
    log(
      "::error::GLASSOPS_ANALYZER_IMAGE is missing or is not pinned by digest, so nothing was scanned."
    );
    return EXIT.USAGE;
  }

  let limit;
  try {
    limit = severityLimit(
      yaml.load(fs.readFileSync(path.join(root, CONFIG), "utf8"))
    );
    // An older result must not be read as this run's.
    fs.rmSync(path.join(root, RESULT), { force: true });
  } catch (error) {
    log(`::error::The code scan could not start: ${error.message}`);
    return EXIT.UNFINISHED;
  }

  const scan = run("docker", dockerArgs(image, root));
  if (scan.status !== 0) {
    log(
      `::error::The code scan did not finish (exit ${scan.status ?? "none"}${scan.error ? `, ${scan.error.message}` : ""}).`
    );
    return EXIT.UNFINISHED;
  }
  const { finished, counts, reason } = readCounts(
    readJson(path.join(root, RESULT))
  );
  if (!finished) {
    log(`::error::The code scan did not finish: ${reason}`);
    return EXIT.UNFINISHED;
  }

  const shown = counts
    .map((count, index) => `severity ${index + 1}: ${count}`)
    .join(", ");
  const bad = counts.slice(0, limit).reduce((sum, count) => sum + count, 0);
  if (bad === 0) {
    log(`Code scan passed. Nothing at severity ${limit} or worse. ${shown}.`);
    return EXIT.OK;
  }
  const lines = findingLines(readJson(path.join(root, FINDINGS)), limit);
  lines.slice(0, MOST_LINES).forEach((line) => log(line));
  if (lines.length > MOST_LINES)
    log(`  and ${lines.length - MOST_LINES} more.`);
  if (lines.length === 0)
    log("  The list of findings could not be read. The counts still stand.");
  log(
    `::error::The code scan found ${bad} at severity ${limit} or worse. ${shown}.`
  );
  return EXIT.FOUND;
}

if (require.main === module) process.exit(main());

module.exports = {
  EXIT,
  CONFIG,
  RESULT,
  FINDINGS,
  severityLimit,
  dockerArgs,
  readCounts,
  findingLines,
  main
};
