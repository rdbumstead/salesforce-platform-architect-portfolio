/**
 * @description       : The evidence list on the Governance page (Pillar F). Reads
 *                      GovernanceController.getGovernanceEvidence and draws the running total of
 *                      governed deploys as a number tile, then each governed deploy as its own
 *                      chain of approval, permit, validate, deploy and verify (each step carries
 *                      that deploy's record and a link to its proof, and a step with no proof
 *                      says so, with the commit linked to GitHub, the tests and coverage of the
 *                      validation I ran in production before the deploy, and the run link), then
 *                      each check with its outcome, then the drill runs the gate denied with the check that
 *                      failed. A drill's id is a deny id, never a permit. A read that fails, a
 *                      total that cannot be read and a list with no rows are each said plainly,
 *                      and none of them draws a zero. The test figures come from the run's public validation
 *                      file and are drawn only when the read carries them, so the Salesforce site,
 *                      which gets none, shows no tests and no coverage. A link is drawn only for a GitHub address,
 *                      a commit that looks like a commit and an approver that looks like a
 *                      GitHub login. The first run link is the tour's anchor for stop F. On the
 *                      static site the list is as of the last build, and the page says so. A run
 *                      I have written an exception note for shows that note under its checks.
 *                      Every deploy and every drill is a native details row. Its summary holds
 *                      the date, the result, the short commit, the run id, the approver, the
 *                      tests and coverage and a marker for an exception note, all as plain text,
 *                      and it opens to the chain. The newest deploy is open. The newest five
 *                      deploys and the newest three drills are drawn in the list. The rest sit
 *                      inside one native details element each, with a summary such as Show 20
 *                      older deploys, so the fold works with no script. The read carries up
 *                      to 200 deploys, and when the total is larger the page says it shows the
 *                      newest N of the total and links the evidence release. An address ending
 *                      in #governed-deploys scrolls to the record heading and focuses it. The
 *                      passage on checking a permit yourself now lives in c/governanceStory,
 *                      which imports its text constants from here. The section is marked
 *                      data-section="record" and answers the contents pills through
 *                      c/sectionJump.
 *                      The two tile numbers count up once through c/countUp, the first time the
 *                      tiles scroll into view after a scroll, unless the system asks for reduced
 *                      motion. The real numbers are in the markup from the start.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/21/2026
 **/
import { LightningElement, wire } from "lwc";
import getGovernanceEvidence from "@salesforce/apex/GovernanceController.getGovernanceEvidence";
import getBuildCounts from "@salesforce/apex/ProjectCardController.getBuildCounts";
import { REPO_URL } from "c/footer";
import { IS_STATIC } from "c/siteHost";
import { onShowMe, revealAnchor } from "c/tourShowMe";
import { onSectionJump, revealSection } from "c/sectionJump";
import { timeView, shortSha } from "c/smartChecklist";
import { watchCountUp, figureAt, canCount } from "c/countUp";

/** The tour stop whose control is the first run link. */
export const TOUR_STOP = "F";

const GITHUB_HOST = "https://github.com/";
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i;
const LOGIN_PATTERN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const RUN_ID_PATTERN = /^\d+$/;
const REPO_PATH = "rdbumstead/salesforce-platform-architect-portfolio";
const EVIDENCE_BASE = `${GITHUB_HOST}${REPO_PATH}/releases/download/governance-evidence/`;
const APPROVALS_BASE = `https://api.github.com/repos/${REPO_PATH}/actions/runs/`;

/** The document event the record sends once it is drawn, so a passage below it can scroll again. */
export const RECORD_DRAWN_EVENT = "portfolio-governance-record-drawn";
/** The address that opens this page at the record heading. */
export const RECORD_HASH = "#governed-deploys";
/** The address that opens this page at the passage on checking a permit. */
export const PERMIT_CHECK_HASH = "#check-a-permit";
/** The public release that holds every run's evidence files. */
export const EVIDENCE_RELEASE_URL = `${GITHUB_HOST}${REPO_PATH}/releases/tag/governance-evidence`;
/** The Maintenance Guide section with the full steps for checking a permit. */
export const PERMIT_GUIDE_URL = `${REPO_URL}/blob/main/docs/guides/05-Maintenance-Guide.md#313-operating-the-glassops-production-deploy`;
/** The two files a check needs, named as the Maintenance Guide names them. */
export const PERMIT_PAYLOAD_FILE = "<run>-permit.payload.json";
export const PERMIT_BUNDLE_FILE = "<run>-permit.sigstore.json";
/**
 * The check, copied exactly from "Checking a PERMIT with cosign" in the Maintenance Guide. A test
 * reads the guide and fails if the two drift apart.
 */
export const PERMIT_CHECK_COMMAND =
  "cosign verify-blob --bundle <run>-permit.sigstore.json --certificate-identity https://github.com/rdbumstead/salesforce-platform-architect-portfolio/.github/workflows/deploy.yml@refs/heads/main --certificate-oidc-issuer https://token.actions.githubusercontent.com <run>-permit.payload.json";

/** The evidence files I publish for each kind of run, in the order they are listed. */
const DEPLOY_PARTS = [
  { part: "permit", label: "Permit" },
  { part: "gate", label: "Gate checks" },
  { part: "validate", label: "Validation result" },
  { part: "verify", label: "Verify result" }
];
const DRILL_PARTS = [
  { part: "permit", label: "Deny" },
  { part: "gate", label: "Gate checks" },
  { part: "env-create", label: "Scratch org created" },
  { part: "env-delete", label: "Scratch org deleted" }
];

/**
 * The rules whose drills need no scratch org, because the rule reads only the change itself: the
 * plan or the Code Analyzer's counts (drill.yml). Such a drill has no scratch org files.
 */
const NO_ORG_RULES = ["analyzer_max_severity", "destructive_needs_label"];

const OUTCOMES = {
  pass: { text: "Passed", className: "pill outcome outcome-pass" },
  fail: { text: "Failed", className: "pill outcome outcome-fail" },
  skipped: { text: "Skipped", className: "pill outcome outcome-skipped" },
  satisfied_by_approval: {
    text: "Approved",
    className: "pill outcome outcome-pass"
  },
  waived_by_config: {
    text: "Waived",
    className: "pill outcome outcome-skipped"
  }
};

/**
 * My notes on governed deploys that did not go the way the gate intends, keyed by run id. Each
 * says what I found, what it did to production, how I fixed it and how I retested the fix. The
 * production record of the run stays as it is.
 */
export const EXCEPTION_NOTES = {
  44860971341: {
    finding:
      "This deploy went ahead after its validation failed. One test, which checks a per minute rate limit, failed when its posts crossed a minute boundary. GlassOps 1.0.1 had no rule that tied the permit to the validation result, so it signed a permit and the deploy ran.",
    impact:
      "The deploy ran every local test, and 1,651 of 1,651 passed, so production took tested code. The run then ended as a failure, so this record says Failure. It still counts in the total, because its changes reached production.",
    fix: "I pinned the test's clock in PR 212. GlassOps 1.0.2 added the validate_passed check, which signs a deny when the validation fails. Every deploy from PR 215 on ran with it.",
    retest:
      "Later I ran a drill with a test that fails on purpose. The validation failed, the gate denied it and nothing deployed. It is listed under the drills below."
  },
  44971680225: {
    finding:
      "This deploy from PR 221 shows Success, but its run page is red. The deploy itself succeeded. Then the live smoke test checked the /governance page before the site build had published the new version of that page, so the smoke test failed.",
    impact:
      "The deploy had already put the change in production, so this record says Success and counts it in the total. Only the smoke test step failed, and it checked the site and not the deploy.",
    fix: "I ran the site build again as run 44971680273. It published the page and passed with its own smoke test.",
    retest:
      "The rerun's smoke test checked /governance on the live site after the new page was published, and it passed."
  }
};

/**
 * The phrases in a note that link to GitHub, keyed by run id and then by note part. Each phrase
 * is found in the part's text, so the text reads the same sentence with or without the links.
 */
export const EXCEPTION_LINKS = {
  44860971341: {
    impact: [
      {
        phrase: "The run then ended as a failure",
        href: `${GITHUB_HOST}${REPO_PATH}/actions/runs/44860971341/attempts/1`
      }
    ],
    fix: [
      { phrase: "PR 212", href: `${GITHUB_HOST}${REPO_PATH}/pull/212` },
      {
        phrase: "GlassOps 1.0.2",
        href: "https://github.com/glassops-platform/glassops/releases/tag/v1.0.2"
      },
      { phrase: "PR 215", href: `${GITHUB_HOST}${REPO_PATH}/pull/215` }
    ],
    retest: [
      {
        phrase: "a drill",
        href: `${GITHUB_HOST}${REPO_PATH}/actions/runs/44977656725`
      }
    ]
  },
  44971680225: {
    finding: [
      { phrase: "PR 221", href: `${GITHUB_HOST}${REPO_PATH}/pull/221` }
    ],
    fix: [
      {
        phrase: "run 44971680273",
        href: `${GITHUB_HOST}${REPO_PATH}/actions/runs/44971680273`
      }
    ]
  }
};

/**
 * Runs whose own run link would open a later attempt that passed. Each opens the attempt that
 * the record is about. The record's run url is used for every other run.
 */
export const RUN_LINK_OVERRIDES = {
  44860971341: `${GITHUB_HOST}${REPO_PATH}/actions/runs/44860971341/attempts/1`
};

/**
 * Splits a sentence into plain and linked segments, one link for the first match of each phrase.
 * A phrase that is not in the text is skipped. The segments joined back are the original text.
 * @param {string} value the sentence
 * @param {object[]} links items of { phrase, href }
 * @returns {object[]} segments of { key, text, href, isLink }
 */
export function linkSegments(value, links) {
  const found = (links || [])
    .map((link) => ({ link, at: value.indexOf(link.phrase) }))
    .filter((item) => item.at >= 0)
    .sort((a, b) => a.at - b.at);
  const segments = [];
  let cursor = 0;
  found.forEach(({ link, at }) => {
    if (at < cursor) {
      return;
    }
    if (at > cursor) {
      segments.push({ text: value.slice(cursor, at), href: null });
    }
    segments.push({ text: link.phrase, href: link.href });
    cursor = at + link.phrase.length;
  });
  if (cursor < value.length) {
    segments.push({ text: value.slice(cursor), href: null });
  }
  return segments.map((segment, index) => ({
    key: `seg-${index + 1}`,
    text: segment.text,
    href: segment.href,
    isLink: segment.href !== null
  }));
}

/**
 * The exception note for a run as labelled parts, or null when I have written none.
 * @param {*} runId the run id
 * @returns {object[]|null} parts of { key, label, text }
 */
export function exceptionParts(runId) {
  const note = Object.prototype.hasOwnProperty.call(
    EXCEPTION_NOTES,
    text(runId)
  )
    ? EXCEPTION_NOTES[text(runId)]
    : null;
  if (!note) {
    return null;
  }
  const links = Object.prototype.hasOwnProperty.call(
    EXCEPTION_LINKS,
    text(runId)
  )
    ? EXCEPTION_LINKS[text(runId)]
    : {};
  return [
    { key: "finding", label: "What I found" },
    { key: "impact", label: "What it did" },
    { key: "fix", label: "How I fixed it" },
    { key: "retest", label: "How I retested it" }
  ].map((part) => ({
    ...part,
    text: note[part.key],
    segments: linkSegments(note[part.key], links[part.key])
  }));
}

const STATUSES = {
  Success: { text: "Success", className: "pill outcome outcome-pass" },
  Failure: { text: "Failure", className: "pill outcome outcome-fail" },
  Denied: { text: "Denied", className: "pill outcome outcome-fail" }
};

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function count(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * The whole number with thousands separators, or null for anything but a whole number.
 * @param {*} value the number
 * @returns {string|null} the text
 */
export function countText(value) {
  const whole = count(value);
  return whole === null ? null : whole.toLocaleString("en-US");
}

/**
 * The coverage of the validation as "99.1% coverage", or an empty string for anything but a
 * number from 0 to 100. Nothing stands in for a missing figure.
 * @param {*} value the coverage percent
 * @returns {string} the text
 */
export function coverageText(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "";
  }
  if (value < 0 || value > 100) {
    return "";
  }
  return `${value.toFixed(1)}% coverage`;
}

/**
 * The tests of the validation as "1687 run, 0 failed", or an empty string when the run count is
 * missing. A missing failed count leaves it out. Nothing stands in for a missing figure.
 * @param {*} run tests run
 * @param {*} failed tests that failed
 * @returns {string} the text
 */
export function testsText(run, failed) {
  const ran = count(run);
  if (ran === null) {
    return "";
  }
  const bad = count(failed);
  const ranText = ran.toLocaleString("en-US");
  return bad === null
    ? `${ranText} run`
    : `${ranText} run, ${bad.toLocaleString("en-US")} failed`;
}

/**
 * The newest deploy that carries a validation figure, tests or coverage, or null when none does.
 * @param {Array} runs the runs of the read, in any order
 * @returns {object|null} the run
 */
export function newestValidatedDeploy(runs) {
  const validated = (Array.isArray(runs) ? runs : []).filter(
    (run) =>
      run &&
      run.workflow === "deploy" &&
      (count(run.validateTestsRun) !== null ||
        coverageText(run.validateCoverage) !== "")
  );
  validated.sort(
    (a, b) =>
      (Date.parse(b.completedAt) || 0) - (Date.parse(a.completedAt) || 0)
  );
  return validated.length ? validated[0] : null;
}

/**
 * The sentence that says why the home page shows other Apex figures than a validation: it
 * reads the test run after the last successful deploy, which reports org coverage to the whole
 * percent. It is said only when the tests or the coverage differ, comparing the validation's
 * coverage to one decimal place with the home page's whole percent, so 99.0 and 99 count as the
 * same. Empty while the home figures are not read.
 * @param {object} run a run with validateTestsRun and validateCoverage
 * @param {{apexPassed: number, coverage: number}} home the figures the home page shows
 * @returns {string} the sentence, or an empty string
 */
export function homeDiffersText(run, home) {
  const tests = home ? count(home.apexPassed) : null;
  if (!run || tests === null) {
    return "";
  }
  const homeCoverage =
    coverageText(home.coverage) === "" ? null : Math.round(home.coverage);
  const runCoverage =
    coverageText(run.validateCoverage) === ""
      ? null
      : Number(run.validateCoverage.toFixed(1));
  const runTests = count(run.validateTestsRun);
  const testsDiffer = runTests !== null && runTests !== tests;
  const coverageDiffers =
    homeCoverage !== null &&
    runCoverage !== null &&
    homeCoverage !== runCoverage;
  if (!testsDiffer && !coverageDiffers) {
    return "";
  }
  if (homeCoverage === null) {
    return `The home page shows ${countText(tests)} Apex tests, because it reads the test run after the last successful deploy.`;
  }
  return `The home page shows ${countText(tests)} Apex tests at ${homeCoverage}% coverage, because it reads the test run after the last successful deploy, which reports coverage to the whole percent.`;
}

/**
 * A link to a run only when it is a GitHub address.
 * @param {*} value the run url
 * @returns {string|null} the address, or null
 */
export function safeRunUrl(value) {
  const url = text(value);
  return url.startsWith(GITHUB_HOST) && !/[\s"'<>]/.test(url) ? url : null;
}

/**
 * The commit's page on GitHub, or null when the value is not a commit hash.
 * @param {*} sha the commit
 * @returns {string|null} the address
 */
export function commitUrl(sha) {
  const value = text(sha);
  return COMMIT_PATTERN.test(value) ? `${REPO_URL}/commit/${value}` : null;
}

/**
 * The approver's GitHub page, or null when the value is not a GitHub login.
 * @param {*} login the approver
 * @returns {string|null} the address
 */
export function approverUrl(login) {
  const value = text(login);
  return LOGIN_PATTERN.test(value) ? `${GITHUB_HOST}${value}` : null;
}

/**
 * The run id when it is all digits, or null. No link is built from anything else.
 * @param {*} value the run id
 * @returns {string|null} the digits
 */
export function validRunId(value) {
  const id = text(value);
  return RUN_ID_PATTERN.test(id) ? id : null;
}

/**
 * The address of one published evidence file, or null when the run id is not all digits.
 * @param {*} runId the run id
 * @param {string} part the part of the run, such as permit or gate
 * @returns {string|null} the address
 */
export function evidenceUrl(runId, part) {
  const id = validRunId(runId);
  return id ? `${EVIDENCE_BASE}${id}-${part}.json` : null;
}

/**
 * The address of the public list of approvals for a run, or null when the run id is not all
 * digits.
 * @param {*} runId the run id
 * @returns {string|null} the address
 */
export function approvalsUrl(runId) {
  const id = validRunId(runId);
  return id ? `${APPROVALS_BASE}${id}/approvals` : null;
}

/**
 * The links under a run's facts, or none when the run id is not all digits. A deploy with a
 * permit id gets its permit, gate and verify files. A drill with a deny id gets its deny, gate
 * and scratch org files. A deploy gets the approval record for its run, with or without a
 * permit id. A drill gets none, because a drill is not an approved run.
 * @param {*} runId the run id
 * @param {*} permitId the permit or deny id
 * @param {*} workflow deploy or drill
 * @param {boolean} usesScratch false for a drill that made no scratch org, which has no files for it
 * @returns {object[]} links of { key, label, href, hint }
 */
export function evidenceLinks(runId, permitId, workflow, usesScratch = true) {
  if (!validRunId(runId)) {
    return [];
  }
  const isDrill = workflow === "drill";
  const links = text(permitId)
    ? (isDrill ? DRILL_PARTS : DEPLOY_PARTS)
        .filter((item) => usesScratch || !item.part.startsWith("env-"))
        .map((item) => ({
          key: `evidence-${item.part}`,
          label: item.label,
          href: evidenceUrl(runId, item.part),
          hint: ", on GitHub, opens in a new tab"
        }))
    : [];
  if (!isDrill) {
    links.push({
      key: "evidence-approval",
      label: "Approval record",
      href: approvalsUrl(runId),
      hint: ", GitHub API, opens in a new tab"
    });
  }
  return links;
}

const FILE_KEYS = {
  "evidence-approval": "approval",
  "evidence-permit": "permit",
  "evidence-gate": "gate",
  "evidence-validate": "validate",
  "evidence-verify": "verify",
  "evidence-env-create": "envCreate",
  "evidence-env-delete": "envDelete"
};

/**
 * The links of a run keyed by the step that owns them, so a step draws its own proof and a step
 * whose proof is missing can say so. A key with no link is left out and never filled in.
 * @param {object[]} links the links from evidenceLinks
 * @returns {object} links by approval, permit, gate, validate, verify, envCreate and envDelete
 */
export function evidenceFiles(links) {
  const files = {};
  (links || []).forEach((link) => {
    if (FILE_KEYS[link.key]) {
      files[FILE_KEYS[link.key]] = link;
    }
  });
  return files;
}

/**
 * The checks of a run as rows, keeping only a rule with a known outcome.
 * @param {*} checks the list from the read
 * @returns {object[]} rows of { key, rule, outcome, text, className, failed }
 */
export function checkRows(checks) {
  if (!Array.isArray(checks)) {
    return [];
  }
  return checks
    .filter((check) => check && text(check.rule) && OUTCOMES[check.outcome])
    .map((check, index) => ({
      key: `check-${index + 1}`,
      rule: text(check.rule),
      outcome: check.outcome,
      text: OUTCOMES[check.outcome].text,
      className: OUTCOMES[check.outcome].className,
      failed: check.outcome === "fail"
    }));
}

/**
 * Whether a drill created a scratch org. A drill whose only failed checks are rules that read the
 * change itself did not. A drill with no recorded failed check is taken to have made one, as every
 * drill did before those rules had one.
 * @param {object[]} failed the failed rows from checkRows
 * @returns {boolean} true when the drill ran against a scratch org
 */
export function drillUsedScratchOrg(failed) {
  return (
    failed.length === 0 ||
    failed.some((check) => !NO_ORG_RULES.includes(check.rule))
  );
}

/**
 * One run of the read as the view the template draws.
 * @param {object} run an item of the read
 * @param {number} index its place in the list
 * @returns {object} the view
 */
export function runView(run, index) {
  const time = timeView(run.completedAt);
  const checks = checkRows(run.checks);
  const sha = text(run.commitSha);
  const approver = text(run.approver);
  const id = text(run.permitId);
  const status = STATUSES[run.status] || {
    text: text(run.status) || "Unknown",
    className: "pill outcome outcome-skipped"
  };
  const override = Object.prototype.hasOwnProperty.call(
    RUN_LINK_OVERRIDES,
    text(run.runId)
  )
    ? RUN_LINK_OVERRIDES[text(run.runId)]
    : null;
  const url = safeRunUrl(override || run.runUrl);
  const short = shortSha(sha);
  const failed = checks.filter((check) => check.failed);
  const exception = exceptionParts(run.runId);
  const usesScratch = drillUsedScratchOrg(failed);
  const evidence = evidenceLinks(
    run.runId,
    run.permitId,
    run.workflow,
    run.workflow !== "drill" || usesScratch
  );
  return {
    key: text(run.runId) || `run-${index + 1}`,
    time: time ? time.text : "Date not recorded",
    timeTitle: time ? time.title : "",
    iso: time ? time.iso : "",
    hasTime: Boolean(time),
    statusText: status.text,
    statusClass: status.className,
    sha: short || "not recorded",
    shaTitle: sha,
    commitHref: commitUrl(sha),
    hasCommitLink: commitUrl(sha) !== null,
    id: id || "not recorded",
    runIdText: text(run.runId) || "not recorded",
    isOpen: false,
    approver: approver || "not recorded",
    approverHref: approverUrl(approver),
    hasApproverLink: approverUrl(approver) !== null,
    checks,
    hasChecks: checks.length > 0,
    failedRules: failed.map((check) => check.rule).join(", "),
    failedText: failed.length
      ? failed.map((check) => check.rule).join(", ")
      : "not recorded",
    hasFailed: failed.length > 0,
    testsRun: count(run.validateTestsRun),
    tests: testsText(run.validateTestsRun, run.validateTestsFailed),
    hasTests: testsText(run.validateTestsRun, run.validateTestsFailed) !== "",
    coverage: coverageText(run.validateCoverage),
    hasCoverage: coverageText(run.validateCoverage) !== "",
    runHref: url,
    hasRunLink: url !== null,
    runLabel: `Open the run for commit ${short || "unknown"} on GitHub`,
    evidence,
    files: evidenceFiles(evidence),
    usesScratch,
    scratchText: usesScratch
      ? "Created for the drill, then deleted"
      : "None. This check reads only the change, so the drill needed no org",
    hasEvidence: evidence.length > 0,
    exception: exception || [],
    hasException: exception !== null,
    exceptionHeadingId: `exception-${text(run.runId) || index + 1}`,
    tourAnchor: undefined
  };
}

/** How many deploys and drills are drawn before the fold. The rest sit inside one details element. */
export const VISIBLE_DEPLOYS = 5;
export const VISIBLE_DRILLS = 3;

/**
 * The summary text of a fold of older rows.
 * @param {number} number how many rows the fold holds
 * @param {string} noun deploy or drill
 * @returns {string} for example Show 20 older deploys, or Show 1 older drill
 */
export function foldLabel(number, noun) {
  return `Show ${number} older ${noun}${number === 1 ? "" : "s"}`;
}

export default class GovernanceEvidence extends LightningElement {
  evidence;
  hasError = false;
  stopShowMe;
  pendingReveal = false;
  boundHashChange = () => this.revealRecord();
  deployViews = [];
  drillViews = [];
  // The count up of the tile numbers: progress from 0 to 1 and whether it is running.
  countProgress = 1;
  counting = false;
  stopCount;

  // The Apex tests and coverage the home page shows, from the same cacheable read the home hero
  // makes. Undefined until the read returns.
  homeCounts;
  @wire(getBuildCounts)
  wiredBuildCounts({ data }) {
    this.homeCounts =
      data && Number.isFinite(data.apexPassed)
        ? { apexPassed: data.apexPassed, coverage: data.coverage }
        : undefined;
  }

  @wire(getGovernanceEvidence)
  wiredEvidence({ data, error }) {
    if (data) {
      this.evidence = data;
      this.hasError = false;
      this.buildViews();
    } else if (error) {
      this.evidence = undefined;
      this.hasError = true;
      this.deployViews = [];
      this.drillViews = [];
    }
  }

  /** The rows are worked out once per read, because the page can carry 200 of them. */
  buildViews() {
    const runs = this.runs;
    this.deployViews = runs
      .filter((run) => run && run.workflow === "deploy")
      .map((run, index) => runView(run, index));
    this.drillViews = runs
      .filter((run) => run && run.workflow === "drill")
      .map((run, index) => runView(run, index));
    const first = this.deployViews.find((view) => view.hasRunLink);
    if (first) {
      first.tourAnchor = "true";
    }
    if (this.deployViews.length > 0) {
      this.deployViews[0].isOpen = true;
    }
  }

  connectedCallback() {
    this.stopShowMe = onShowMe(TOUR_STOP, () => {
      this.openAnchorRow();
      revealAnchor(this.template);
    });
    window.addEventListener("hashchange", this.boundHashChange);
    this.pendingReveal = true;
    this._offSectionJump = onSectionJump((section) =>
      revealSection(this.template, section)
    );
  }

  disconnectedCallback() {
    if (this.stopShowMe) {
      this.stopShowMe();
      this.stopShowMe = undefined;
    }
    window.removeEventListener("hashchange", this.boundHashChange);
    if (this._offSectionJump) {
      this._offSectionJump();
      this._offSectionJump = undefined;
    }
    if (this.stopCount) {
      this.stopCount();
      this.stopCount = undefined;
    }
  }

  // I wait until the record is drawn, because the tiles above it move it down.
  renderedCallback() {
    if (this.pendingReveal && !this.isLoading) {
      this.pendingReveal = false;
      this.revealRecord();
      document.dispatchEvent(new CustomEvent(RECORD_DRAWN_EVENT));
    }
    this.watchCount();
  }

  // Counts the tile numbers up once, the first time the tiles scroll into view after a scroll.
  watchCount() {
    if (this.stopCount) {
      return;
    }
    const tiles = this.template.querySelector('[data-id="stat-tiles"]');
    if (!tiles) {
      return;
    }
    this.stopCount = watchCountUp(tiles, (progress, counting) => {
      this.countProgress = progress;
      this.counting = counting;
    });
  }

  /**
   * The count up parts of one tile number: the real number hides while its copy counts.
   * @param {string|null} figure the number as shown
   * @returns {object} cellClass, finalClass, isCounting and live
   */
  countParts(figure) {
    const isCounting = Boolean(this.counting && canCount(figure));
    return {
      cellClass: isCounting ? "count-cell" : "count-plain",
      finalClass: isCounting ? "count-final count-hidden" : "count-final",
      isCounting,
      live: isCounting ? figureAt(figure, this.countProgress) : null
    };
  }

  get totalCount() {
    return this.countParts(this.totalText);
  }

  get drillCountUp() {
    return this.countParts(this.drillCount);
  }

  /** Scrolls to the record heading and focuses it when the address names it. */
  revealRecord() {
    if (window.location.hash !== RECORD_HASH) {
      return;
    }
    const heading = this.template.querySelector('[data-id="record-heading"]');
    if (!heading) {
      return;
    }
    if (typeof heading.scrollIntoView === "function") {
      heading.scrollIntoView({ block: "start" });
    }
    heading.focus();
  }

  /**
   * Opens the row that holds the tour's run link, so the link is visible when it is shown. The
   * fold of older deploys is opened from here, and the row opens its own details element.
   */
  openAnchorRow() {
    const anchor = this.template.querySelector("[data-tour-anchor]");
    let node = anchor ? anchor.parentElement : null;
    while (node) {
      if (node.tagName === "DETAILS") {
        node.open = true;
      }
      node = node.parentElement;
    }
    if (anchor && typeof anchor.open === "function") {
      anchor.open();
    }
  }

  get evidenceReleaseUrl() {
    return EVIDENCE_RELEASE_URL;
  }

  get isLoading() {
    return !this.evidence && !this.hasError;
  }

  get isStatic() {
    return IS_STATIC;
  }

  get runs() {
    return this.evidence && Array.isArray(this.evidence.runs)
      ? this.evidence.runs
      : [];
  }

  get totalText() {
    return this.evidence ? countText(this.evidence.governedTotal) : null;
  }

  get hasTotal() {
    return this.totalText !== null;
  }

  get deploys() {
    return this.deployViews;
  }

  /** True when the total is larger than the deploys the read carries. */
  get isPartial() {
    const total = this.evidence ? count(this.evidence.governedTotal) : null;
    return total !== null && total > this.deployViews.length;
  }

  get deployCountText() {
    return countText(this.deployViews.length);
  }

  /** True when any deploy carries the figures of its validation, so the note says where they come from. */
  get hasValidateFigures() {
    return this.deploys.some((view) => view.hasTests || view.hasCoverage);
  }

  /**
   * Why the home page shows other figures than the newest validation, or an empty string when
   * the newest validation's tests and coverage match the home page or the home figures are not
   * read. Older deploys are not compared, because the home page shows only the newest.
   */
  get homeDiffersSentence() {
    return homeDiffersText(newestValidatedDeploy(this.runs), this.homeCounts);
  }

  get validateDiffers() {
    return this.homeDiffersSentence !== "";
  }

  get hasDeploys() {
    return this.deploys.length > 0;
  }

  /** The newest deploys, drawn in the open list. */
  get visibleDeploys() {
    return this.deploys.slice(0, VISIBLE_DEPLOYS);
  }

  /** The deploys behind the fold. Every one is still in the markup, so no script is needed. */
  get olderDeploys() {
    return this.deploys.slice(VISIBLE_DEPLOYS);
  }

  get hasOlderDeploys() {
    return this.deploys.length > VISIBLE_DEPLOYS;
  }

  get olderDeploysLabel() {
    return foldLabel(this.olderDeploys.length, "deploy");
  }

  get drills() {
    return this.drillViews;
  }

  /** The newest drills, drawn in the open list. */
  get visibleDrills() {
    return this.drills.slice(0, VISIBLE_DRILLS);
  }

  get olderDrills() {
    return this.drills.slice(VISIBLE_DRILLS);
  }

  get hasOlderDrills() {
    return this.drills.length > VISIBLE_DRILLS;
  }

  get olderDrillsLabel() {
    return foldLabel(this.olderDrills.length, "drill");
  }

  /** The drills the read carries as a count for the tile, or null when there are none. */
  get drillCount() {
    return this.drills.length > 0 ? countText(this.drills.length) : null;
  }

  get hasDrills() {
    return this.drills.length > 0;
  }

  /** The tour has no run link to point at, so the empty note takes the focus. */
  get noDeployAnchorValue() {
    return this.deploys.some((view) => view.hasRunLink) ? undefined : "true";
  }
}
