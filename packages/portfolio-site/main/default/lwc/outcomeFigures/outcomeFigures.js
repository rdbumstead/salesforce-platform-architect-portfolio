/**
 * @description       : Fills the business outcome lines that can carry a live figure. Each line
 *                      keeps its approved base text and may hold a template with {tokens}. The
 *                      template is drawn only when every token resolves to a usable figure, and
 *                      otherwise the base text is drawn, so a failed read, a null, a zero or a
 *                      malformed value never shows a placeholder or a made up number. No
 *                      number is typed in a template. Numbers come from the wire only.
 *                      Used by c/glassopsStory and by the docs renderer in c/docsViewer.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/17/2026
 **/

import { countText } from "c/governanceEvidence";

/** The tokens a template may name. */
export const TOKENS = Object.freeze([
  "governedTotal",
  "testsPassed",
  "coverage",
  "testsDate",
  "checks",
  "canDeny",
  "goLines",
  "goTestLines",
  "testFunctions",
  "countsDate"
]);

/** The template for the permit checks on the GlassOps page, read from the tool's source. */
export const PERMIT_CHECKS_TEMPLATE =
  "Every deploy permit draws on {checks} checks, from the org Id guard to a passed validation, and {canDeny} of them can deny it, as of {countsDate}.";

/** The template for the size of the tool on the GlassOps page, read from the tool's source. */
export const TOOL_SIZE_TEMPLATE =
  "The tool is {goLines} lines of Go with {goTestLines} lines of tests across {testFunctions} test functions, as of {countsDate}.";

/** The template for the governed deploys line on the GlassOps page. */
export const GOVERNED_OUTCOME_TEMPLATE =
  "Each of the {governedTotal} governed deploys so far waited for my approval, and the record that the change was allowed is a signed permit that names the commit, not a CI log, a chat thread or somebody's memory.";

const TOKEN_PATTERN = /\{(\w+)\}/g;

/**
 * A whole number of 1 or more with thousands separators, or null.
 * @param {*} value the number
 * @returns {string|null} the text
 */
function positiveCount(value) {
  return Number.isInteger(value) && value > 0 ? countText(value) : null;
}

/**
 * A number from 0 to 100 with one decimal, or null.
 * @param {*} value the percent
 * @returns {string|null} the text
 */
function percentText(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return value >= 0 && value <= 100 ? value.toFixed(1) : null;
}

/**
 * The long UTC date of a timestamp, such as "December 11, 2026", or null.
 * @param {*} value the timestamp text
 * @returns {string|null} the text
 */
function dateText(value) {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) {
    return null;
  }
  return when.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC"
  });
}

const FORMATTERS = {
  governedTotal: positiveCount,
  testsPassed: positiveCount,
  coverage: percentText,
  testsDate: dateText,
  checks: positiveCount,
  canDeny: positiveCount,
  goLines: positiveCount,
  goTestLines: positiveCount,
  testFunctions: positiveCount,
  countsDate: dateText
};

/**
 * Fills each {token} of a template, or returns null when any token has no usable value.
 * @param {string} template the template text
 * @param {object} figures the raw figures by token name
 * @returns {string|null} the filled text
 */
export function fillFigures(template, figures) {
  if (typeof template !== "string" || !figures || typeof figures !== "object") {
    return null;
  }
  let failed = false;
  const filled = template.replace(TOKEN_PATTERN, (match, name) => {
    const format = Object.prototype.hasOwnProperty.call(FORMATTERS, name)
      ? FORMATTERS[name]
      : null;
    const text = format ? format(figures[name]) : null;
    if (text === null) {
      failed = true;
      return match;
    }
    return text;
  });
  return failed ? null : filled;
}

/**
 * The governed total from an evidence read, or an empty object.
 * @param {object} evidence the getGovernanceEvidence result
 * @returns {object} the figures
 */
export function governedFigure(evidence) {
  if (!evidence || typeof evidence !== "object") {
    return {};
  }
  return { governedTotal: evidence.governedTotal };
}

/**
 * The tool's counts from the build's product facts, with the day they were read, or an empty
 * object. The Salesforce site has no facts, so it gets the empty object. A deny count above the
 * check count cannot be true, so it is refused as a whole.
 * @param {object|null} facts the release facts, as c/productFacts gives them
 * @returns {object} the figures
 */
export function toolFigures(facts) {
  const counts =
    facts && facts.products && facts.products.glassops
      ? facts.products.glassops.counts
      : null;
  if (!counts || typeof counts !== "object" || !facts.readAt) {
    return {};
  }
  if (!(counts.canDeny <= counts.checks)) {
    return {};
  }
  return {
    checks: counts.checks,
    canDeny: counts.canDeny,
    goLines: counts.goLines,
    goTestLines: counts.goTestLines,
    testFunctions: counts.testFunctions,
    countsDate: facts.readAt
  };
}

/**
 * The last deploy's test figures from a getStats read, or an empty object.
 * @param {object} stats the getStats result
 * @returns {object} the figures
 */
export function testFigures(stats) {
  if (!stats || typeof stats !== "object") {
    return {};
  }
  return {
    testsPassed: stats.latestTestsPassed,
    coverage: stats.latestCoverage,
    testsDate: stats.latestTestsAt
  };
}

/**
 * The filled template when every figure resolves, and the base text otherwise.
 * @param {string} base the approved base text
 * @param {string} template the template text
 * @param {object} figures the raw figures
 * @returns {string} the line to draw
 */
export function outcomeText(base, template, figures) {
  const filled = fillFigures(template, figures);
  return filled === null ? base : filled;
}
