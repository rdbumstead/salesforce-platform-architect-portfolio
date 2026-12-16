/**
 * @description       : The numbers panel for the Delivery page. Reads
 *                      PortfolioStatsController.getStats once through the wire service and
 *                      shows each count as text: production deploys recorded, with how many of
 *                      them went through GlassOps (that total comes from
 *                      ProjectCardController.getBuildCounts and is left out when it cannot be
 *                      read), a line under the heading on what kind of figures these are, the newest
 *                      deploy's Apex and Jest tests each with one plain line on what they
 *                      prove with the line coverage of that deploy folded into each detail line (a missing
 *                      figure leaves its part of the line out), evaluator tokens issued since the month the first was issued,
 *                      cover letters written and API Lab requests sent since the month
 *                      counting began, a closed "What the tests
 *                      cover" disclosure, and a table of approved testimonials by vibe once
 *                      one is approved. The server returns counts only, so nothing here can
 *                      show a record.
 *
 *                      Each number is in the text from the start, so a screen reader reads it
 *                      once. When the counts scroll into view after the visitor has scrolled,
 *                      a copy that hides from assistive technology counts up from 0 over about
 *                      600 ms on top of the real number, which fades out for those frames.
 *                      Nothing counts when the counts are already on screen at the top of the
 *                      page, when the system asks for reduced motion, or when the browser has
 *                      no IntersectionObserver.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/24/2026
 **/
import { LightningElement, wire } from "lwc";
import { onSectionJump, revealSection } from "c/sectionJump";
import getStats from "@salesforce/apex/PortfolioStatsController.getStats";
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";
import { isReduced } from "c/motionPreference";
import { APEX_GROUPS, JEST_GROUPS, COUNTED_ON } from "./testGroups";

/** How long the count up runs, in milliseconds. */
export const COUNT_UP_MS = 600;

/** One plain line on what the Apex tests prove. */
export const APEX_LINE =
  "Every API contract, guest access rule, rate limit and data path, run in production after each deploy.";

/** Under the heading: what kind of figures these are and what "last successful deploy" means. */
export const NUMBERS_INTRO =
  "These are figures from this site, not from client work. Apex tests run in my Salesforce org each time a change deploys, and Jest tests run on the site's components on every change. The last successful deploy is the one in the checklist below, with its commit and time.";

/** Opens the note under the test groups. */
export const COVERS_LEAD =
  "These groups are counted from the test files in the repository on";

/** Added to that note only while a run's count differs from the repository's. */
export const COVERS_DIFFER =
  "The totals above are what Salesforce and Jest reported after the last successful deploy, and they differ from the repository counts. Each tile above says how far they differ.";

/** The day GlassOps took over production deploys, as the GlassOps page tells it. */
const GLASSOPS_LIVE = "November 18, 2026";

/** One plain line on what the Jest tests prove. */
export const JEST_LINE =
  "Every site component's rendering, wiring and accessibility rules, run on each change.";

/**
 * Stand in counts for the hidden tiles drawn while the real counts load. Every tile then has
 * its value, label, detail and line, so the space they hold matches the loaded tiles and the
 * sections below do not jump when the numbers arrive.
 */
const PLACEHOLDER_STATS = Object.freeze({
  deployRuns: 2,
  latestTestsRun: 0,
  latestTestsPassed: 0,
  latestCoverage: 99,
  latestJestRun: 0,
  latestJestPassed: 0,
  latestJestCoverage: 99,
  tokensIssued: 0,
  tokensSince: "2026-01-01",
  governedDeploys: 1,
  coverLettersWritten: 0,
  apiLabRequests: 0,
  countingSince: "2026-01-01"
});

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

/**
 * A count as text, with a thousands separator. A missing count reads as 0.
 * @param {number} value the count
 * @returns {string} the text
 */
export function formatCount(value) {
  const number = Number.isFinite(value) ? value : 0;
  return number.toLocaleString("en-US");
}

/**
 * A coverage percentage as text to one decimal place, such as "98.0%" or "97.5%". Empty when
 * missing.
 * @param {number} value the coverage from 0 to 100
 * @returns {string} the text
 */
export function formatPercent(value) {
  if (!Number.isFinite(value)) {
    return "";
  }
  return `${value.toFixed(1)}%`;
}

/**
 * The month and year of a date such as "2026-10-26", for example "October 2026". Empty when
 * the value is missing or not a date.
 * @param {string} isoDate the date as year, month and day
 * @returns {string} the text
 */
export function formatMonth(isoDate) {
  const match = /^(\d{4})-(\d{2})-\d{2}/.exec(isoDate || "");
  if (!match) {
    return "";
  }
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : "";
}

/**
 * A date such as "2026-10-26" as a date only stamp, "Oct 26, 2026" A calendar date has no
 * time, so it has no zone. Empty when it is not a date.
 * @param {string} isoDate the date as year, month and day
 * @returns {string} the text
 */
export function formatDay(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate || "");
  const month = match ? MONTHS[Number(match[2]) - 1] : null;
  return month ? `${month.slice(0, 3)} ${Number(match[3])}, ${match[1]}` : "";
}

/**
 * What the deploy total counts and how many of those deploys went through GlassOps. The
 * governed part is left out when its count is missing or does not fit under the total, so the
 * line never states a number it cannot back.
 * @param {number} total every production deploy run recorded, passed or failed
 * @param {number} governed the runs that went through GlassOps
 * @returns {string} the text, empty when there is no total
 */
export function deployDetail(total, governed) {
  if (!Number.isFinite(total) || total <= 0) {
    return "";
  }
  const base = "Every production deploy run recorded, passed or failed.";
  if (!Number.isFinite(governed) || governed <= 0 || governed > total) {
    return base;
  }
  const governedPart = `${formatCount(governed)} of them went through GlassOps, with a signed permit and a check of the result.`;
  if (governed === total) {
    return `${base} ${governedPart}`;
  }
  return `${base} ${governedPart} The rest ran before GlassOps took over on ${GLASSOPS_LIVE}, apart from one run on December 11 that failed at the gate before a permit was signed.`;
}

/**
 * The tests Salesforce adds to every org that has an Experience Cloud site. They live in the
 * org and not in the repository, so a run that leaves out test setup methods reports exactly
 * this many more tests than the repository files hold.
 */
const EXPERIENCE_CLOUD_TESTS = 9;

/**
 * Says why the Apex run reports more than the repository holds. When the gap is exactly the
 * tests Salesforce adds, it gives the sum. Any other gap, such as a run that still counts test
 * setup methods, gets the reasons and no numbers.
 * @param {number} run the tests the latest run reports
 * @param {number} repository the tests counted in the repository files
 * @returns {string} the explanation
 */
function apexGap(run, repository) {
  if (run - repository === EXPERIENCE_CLOUD_TESTS) {
    return `The latest run reports ${formatCount(run)} tests. That is the ${formatCount(repository)} in the repository plus ${EXPERIENCE_CLOUD_TESTS} tests Salesforce adds to every org with an Experience Cloud site.`;
  }
  return `The run count can include test setup methods, which are not tests, and ${EXPERIENCE_CLOUD_TESTS} tests Salesforce adds to every org with an Experience Cloud site, so it can be higher than the repository count.`;
}

/**
 * Sets the run's count beside the repository's count, so a reader sees why two figures exist.
 * @param {string} kind what the tests are, for example "Apex" or "Jest"
 * @param {number} run the tests that passed in the newest deploy
 * @param {number} repository the tests counted in the repository files
 * @param {string} day the day the repository was counted, as text
 * @returns {string} the text, empty when either count or the day is missing
 */
export function repositoryNote(kind, run, repository, day) {
  if (!Number.isFinite(run) || !Number.isFinite(repository) || !day) {
    return "";
  }
  const base = `The repository files hold ${formatCount(repository)} ${kind} tests, counted on ${day}.`;
  if (run === repository) {
    return `${base} The two figures match.`;
  }
  if (kind === "Apex") {
    return `${base} ${apexGap(run, repository)}`;
  }
  return `${base} The run counts what Jest reported and the files count what is written, so the two can differ.`;
}

/**
 * The detail under a test count: how many ran in the newest deploy, and the share of lines
 * covered when that figure exists. A missing or zero figure leaves its part out, never 0%.
 * @param {number} run how many tests ran
 * @param {number} coverage the line coverage from 0 to 100
 * @param {string} [day] the day that deploy completed, as text, left out when empty
 * @returns {string} the text, empty when there is no result
 */
export function testDetail(run, coverage, day = "") {
  if (!Number.isFinite(run)) {
    return "";
  }
  const base = `of ${formatCount(run)} run in the last successful deploy${day ? ` on ${day}` : ""}`;
  if (!Number.isFinite(coverage) || coverage <= 0) {
    return `${base}.`;
  }
  return `${base}, ${formatPercent(coverage)} of lines covered.`;
}

/**
 * The detail under the Apex count.
 * @param {object} stats the server's counts
 * @returns {string} the text, empty when there is no result
 */
export function apexDetail(stats) {
  return stats
    ? testDetail(
        stats.latestTestsRun,
        stats.latestCoverage,
        formatDay(stats.latestTestsAt)
      )
    : "";
}

/**
 * The sum of the tests in a list of groups.
 * @param {Array<{tests: number}>} groups the groups
 * @returns {number} the total
 */
export function totalOf(groups) {
  return groups.reduce((sum, group) => sum + group.tests, 0);
}

export default class ByTheNumbers extends LightningElement {
  stats;
  governedDeploys;
  hasError = false;
  progress = 1;
  counting = false;

  observer;
  frame;
  _offSectionJump;
  watching = false;

  @wire(getStats)
  wiredStats({ data, error }) {
    if (data) {
      this.stats = data;
      this.hasError = false;
    } else if (error) {
      this.stats = undefined;
      this.hasError = true;
    }
  }

  // The running total of deploys that went through GlassOps. A failed read leaves it out.
  @wire(getBuildCounts)
  wiredBuildCounts({ data }) {
    this.governedDeploys =
      data && Number.isFinite(data.governedDeploys)
        ? data.governedDeploys
        : undefined;
  }

  renderedCallback() {
    if (this.hasStats && !this.watching) {
      this.watching = true;
      this.watchForView();
    }
  }

  connectedCallback() {
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
  }

  disconnectedCallback() {
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
    this.stopWatching();
    if (this.frame && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(this.frame);
    }
    this.frame = null;
  }

  watchForView() {
    if (
      isReduced() ||
      typeof window.IntersectionObserver !== "function" ||
      typeof window.requestAnimationFrame !== "function"
    ) {
      return;
    }
    const target = this.template.querySelector(".stats");
    if (!target) {
      return;
    }
    this.observer = new window.IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) {
        return;
      }
      this.stopWatching();
      // On screen at the top of the page, before any scroll: leave the numbers as they are.
      if (!window.scrollY) {
        return;
      }
      this.startCount();
    });
    this.observer.observe(target);
  }

  stopWatching() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  startCount() {
    this.progress = 0;
    this.counting = true;
    let started = null;
    const step = (now) => {
      if (started === null) {
        started = now;
      }
      const share = Math.min(1, (now - started) / COUNT_UP_MS);
      this.progress = 1 - Math.pow(1 - share, 3);
      if (share < 1) {
        this.frame = window.requestAnimationFrame(step);
      } else {
        this.progress = 1;
        this.counting = false;
        this.frame = null;
      }
    };
    this.frame = window.requestAnimationFrame(step);
  }

  get isLoading() {
    return !this.stats && !this.hasError;
  }

  get hasStats() {
    return !!this.stats;
  }

  get isCounting() {
    return this.counting;
  }

  get finalClass() {
    return this.counting ? "value-final value-hidden" : "value-final";
  }

  get tiles() {
    return this.tilesFor({
      ...this.stats,
      governedDeploys: this.governedDeploys
    });
  }

  get numbersIntro() {
    return NUMBERS_INTRO;
  }

  /** The same tiles from stand in counts, drawn hidden while the real counts load. */
  get placeholderTiles() {
    return this.tilesFor(PLACEHOLDER_STATS);
  }

  tilesFor(stats) {
    const since = formatMonth(stats.countingSince);
    const sinceText = since ? `since ${since}` : "";
    // Tokens are counted from their own records, so they carry their own month.
    const tokensMonth = formatMonth(stats.tokensSince);
    const tokensSinceText = tokensMonth ? `since ${tokensMonth}` : "";
    const tiles = [
      this.tile(
        "deploys",
        stats.deployRuns,
        "Production deploys recorded",
        deployDetail(stats.deployRuns, stats.governedDeploys)
      ),
      this.testTile(
        "apex",
        stats.latestTestsRun,
        stats.latestTestsPassed,
        "Apex tests passed",
        apexDetail(stats),
        "No deploy has a test result yet.",
        APEX_LINE,
        repositoryNote(
          "Apex",
          stats.latestTestsPassed,
          totalOf(APEX_GROUPS),
          formatDay(COUNTED_ON)
        )
      ),
      this.testTile(
        "jest",
        stats.latestJestRun,
        stats.latestJestPassed,
        "Jest tests passed",
        testDetail(
          stats.latestJestRun,
          stats.latestJestCoverage,
          formatDay(stats.latestTestsAt)
        ),
        "No deploy has a Jest result yet.",
        JEST_LINE,
        repositoryNote(
          "Jest",
          stats.latestJestPassed,
          totalOf(JEST_GROUPS),
          formatDay(COUNTED_ON)
        )
      ),
      // Cover letters come before the two API Lab counts, so those two sit side by side.
      this.tile(
        "letters",
        stats.coverLettersWritten,
        "Cover letters written",
        sinceText
      ),
      this.tile(
        "tokens",
        stats.tokensIssued,
        "API Lab evaluator tokens issued",
        tokensSinceText
      ),
      this.tile(
        "requests",
        stats.apiLabRequests,
        "API Lab requests sent",
        sinceText
      )
    ];
    return tiles.filter(Boolean);
  }

  tile(key, count, label, detail = "", line = "", note = "") {
    const target = Number.isFinite(count) ? count : 0;
    return {
      key,
      hasValue: true,
      valueText: formatCount(target),
      liveText: formatCount(Math.floor(target * this.progress)),
      label,
      detail,
      line,
      note,
      hasDetail: !!detail,
      hasLine: !!line,
      hasNote: !!note
    };
  }

  testTile(key, run, passed, label, detail, missing, line, note) {
    if (!Number.isFinite(run)) {
      return {
        key,
        hasValue: false,
        message: missing,
        label,
        line,
        note,
        hasDetail: false,
        hasLine: true,
        hasNote: !!note
      };
    }
    return this.tile(
      key,
      Number.isFinite(passed) ? passed : 0,
      label,
      detail,
      line,
      note
    );
  }

  get vibeRows() {
    return (this.stats.testimonialsByVibe || []).map((row) => ({
      key: row.vibe,
      vibe: row.vibe,
      approved: formatCount(row.approved)
    }));
  }

  get hasApproved() {
    return (this.stats.testimonialsApproved || 0) > 0;
  }

  get approvedTotal() {
    return formatCount(this.stats.testimonialsApproved);
  }

  get apexGroups() {
    return APEX_GROUPS.map((group) => ({
      key: group.name,
      name: group.name,
      tests: formatCount(group.tests)
    }));
  }

  get jestGroups() {
    return JEST_GROUPS.map((group) => ({
      key: group.name,
      name: group.name,
      tests: formatCount(group.tests)
    }));
  }

  get apexGroupsTotal() {
    return formatCount(totalOf(APEX_GROUPS));
  }

  get jestGroupsTotal() {
    return formatCount(totalOf(JEST_GROUPS));
  }

  get countedOn() {
    return formatDay(COUNTED_ON);
  }

  /**
   * The note under the test groups. It says the run totals differ from the repository counts
   * only while one of them does, so a reader is never told about a gap that is not there.
   */
  get coversIntro() {
    const lead = `${COVERS_LEAD} ${this.countedOn}.`;
    const stats = this.stats || {};
    const differs =
      (Number.isFinite(stats.latestTestsPassed) &&
        stats.latestTestsPassed !== totalOf(APEX_GROUPS)) ||
      (Number.isFinite(stats.latestJestPassed) &&
        stats.latestJestPassed !== totalOf(JEST_GROUPS));
    return differs ? `${lead} ${COVERS_DIFFER}` : lead;
  }
}
